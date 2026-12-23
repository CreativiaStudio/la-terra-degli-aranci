/**
 * statsRetention.ts — Cristallizzazione permanente degli appuntamenti storici per le Statistiche.
 *
 * Scopo: consentire in futuro a Roberto di rimuovere i vecchi appuntamenti dal calendario attivo
 * e da Google Calendar SENZA mai perdere i dati statistici e il Tasso di Conversione (visite -> eventi).
 *
 * Archiviazione: `gcal_sync_meta` (`key: "stats_appointments_snapshot"`) su Supabase EU.
 */

import { isDemoEntity } from "./demoRolePlay";
import {
  isSupabasePrimaryEnabled,
  readMetaPayloadFromSupabase,
  writeMetaPayloadToSupabase,
} from "./supabaseDb";

export const STATS_APPOINTMENTS_SNAPSHOT_KEY = "stats_appointments_snapshot";

export interface CrystallizedAppointmentRecord {
  id: string;
  gcal_id?: string | null;
  client_id?: string | null;
  dataAppuntamento: string; // YYYY-MM-DD
  tipo?: string;
  sotto_tipo_evento?: string;
  telefono?: string;
  email?: string;
  stato?: string;
  nome?: string;
  cognome?: string;
  crystallized_at: string;
}

function cleanIsoDate(raw: unknown): string {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(String(raw ?? "").trim());
  return m ? m[1] : "";
}

function normalizePhone(raw: unknown): string {
  return String(raw ?? "").replace(/\D/g, "");
}

function normalizeEmail(raw: unknown): string {
  return String(raw ?? "").trim().toLowerCase();
}

export function extractCrystallizedRecord(
  appt: any,
  nowIso: string = new Date().toISOString()
): CrystallizedAppointmentRecord | null {
  if (!appt || typeof appt !== "object") return null;
  if (isDemoEntity(appt)) return null;

  const id = String(appt.id || "").trim();
  if (!id || /^appt-demo-/i.test(id)) return null;

  const dataAppuntamento = cleanIsoDate(
    appt.dataAppuntamento || appt.data_appuntamento || appt.data_ora || appt.start_at || appt.created_at
  );
  if (!dataAppuntamento) return null;

  const rawGcal = String(appt.gcal_id || "").trim();
  const rawClient = String(appt.client_id || "").trim();
  const rawTel = normalizePhone(appt.telefono);
  const rawMail = normalizeEmail(appt.email);

  return {
    id,
    gcal_id: rawGcal || null,
    client_id: rawClient || null,
    dataAppuntamento,
    tipo: appt.tipo ? String(appt.tipo) : undefined,
    sotto_tipo_evento: appt.sotto_tipo_evento ? String(appt.sotto_tipo_evento) : undefined,
    telefono: rawTel || undefined,
    email: rawMail || undefined,
    stato: appt.stato ? String(appt.stato) : undefined,
    nome: appt.nome ? String(appt.nome).trim() : undefined,
    cognome: appt.cognome ? String(appt.cognome).trim() : undefined,
    crystallized_at: String(appt.crystallized_at || nowIso),
  };
}

/**
 * Unisce gli appuntamenti live con lo snapshot cristallizzato permanente:
 * - Tutti gli appuntamenti live restano la fonte primaria.
 * - Ogni appuntamento presente nello snapshot ma non più presente in live (es. ripulito dal calendario)
 *   viene preservato con `stato: rec.stato || "archiviato"` e `_fromCrystallizedSnapshot: true`.
 */
export function mergeAppointmentsWithSnapshot(
  liveAppointments: any[] = [],
  snapshotRecords: CrystallizedAppointmentRecord[] = []
): any[] {
  const live = Array.isArray(liveAppointments) ? liveAppointments : [];
  const snap = Array.isArray(snapshotRecords) ? snapshotRecords : [];

  const liveIds = new Set<string>();
  const liveGcalIds = new Set<string>();

  for (const a of live) {
    if (!a) continue;
    const id = String(a.id || "").trim();
    const gid = String(a.gcal_id || "").trim();
    if (id) liveIds.add(id);
    if (gid) liveGcalIds.add(gid);
  }

  const merged = [...live];
  for (const rec of snap) {
    if (!rec || !rec.id) continue;
    if (liveIds.has(rec.id)) continue;
    if (rec.gcal_id && liveGcalIds.has(String(rec.gcal_id))) continue;
    merged.push({
      id: rec.id,
      gcal_id: rec.gcal_id || null,
      client_id: rec.client_id || null,
      dataAppuntamento: rec.dataAppuntamento,
      data_appuntamento: rec.dataAppuntamento,
      tipo: rec.tipo || "wedding",
      sotto_tipo_evento: rec.sotto_tipo_evento || "",
      telefono: rec.telefono || "",
      email: rec.email || "",
      nome: rec.nome || "",
      cognome: rec.cognome || "",
      stato: rec.stato && rec.stato.toLowerCase() !== "annullato" ? rec.stato : "archiviato",
      _fromCrystallizedSnapshot: true,
    });
  }

  return merged;
}

export async function loadCrystallizedAppointmentsSnapshot(): Promise<CrystallizedAppointmentRecord[]> {
  if (!isSupabasePrimaryEnabled()) return [];
  try {
    const payload = await readMetaPayloadFromSupabase<any>(STATS_APPOINTMENTS_SNAPSHOT_KEY);
    if (Array.isArray(payload)) return payload;
    if (Array.isArray(payload?.records)) return payload.records;
    return [];
  } catch {
    return [];
  }
}

export async function crystallizeAppointmentsSnapshot(
  liveAppointments: any[]
): Promise<{ total: number; added: number }> {
  if (!isSupabasePrimaryEnabled()) {
    return { total: 0, added: 0 };
  }

  const nowIso = new Date().toISOString();
  const existing = await loadCrystallizedAppointmentsSnapshot().catch(() => []);
  const byId = new Map<string, CrystallizedAppointmentRecord>();
  const gcalToId = new Map<string, string>();

  for (const rec of existing) {
    if (!rec || !rec.id) continue;
    byId.set(rec.id, rec);
    if (rec.gcal_id) gcalToId.set(String(rec.gcal_id), rec.id);
  }

  let added = 0;
  let enriched = 0;
  for (const appt of Array.isArray(liveAppointments) ? liveAppointments : []) {
    const next = extractCrystallizedRecord(appt, nowIso);
    if (!next) continue;

    const existingId = byId.has(next.id)
      ? next.id
      : next.gcal_id && gcalToId.has(String(next.gcal_id))
      ? gcalToId.get(String(next.gcal_id))!
      : null;

    if (!existingId) {
      byId.set(next.id, next);
      if (next.gcal_id) gcalToId.set(String(next.gcal_id), next.id);
      added++;
      continue;
    }

    const prev = byId.get(existingId)!;
    const mergedRec: CrystallizedAppointmentRecord = {
      ...prev,
      client_id: next.client_id || prev.client_id || null,
      tipo: next.tipo || prev.tipo,
      sotto_tipo_evento: next.sotto_tipo_evento || prev.sotto_tipo_evento,
      telefono: next.telefono || prev.telefono,
      email: next.email || prev.email,
      nome: next.nome || prev.nome,
      cognome: next.cognome || prev.cognome,
      stato: next.stato || prev.stato,
      dataAppuntamento: next.dataAppuntamento || prev.dataAppuntamento,
      crystallized_at: prev.crystallized_at || next.crystallized_at,
    };

    if (
      mergedRec.client_id !== prev.client_id ||
      mergedRec.telefono !== prev.telefono ||
      mergedRec.email !== prev.email ||
      mergedRec.sotto_tipo_evento !== prev.sotto_tipo_evento
    ) {
      byId.set(existingId, mergedRec);
      enriched++;
    }
  }

  const records = Array.from(byId.values()).sort((a, b) =>
    a.dataAppuntamento.localeCompare(b.dataAppuntamento)
  );

  if (added > 0 || enriched > 0 || existing.length === 0) {
    await writeMetaPayloadToSupabase(STATS_APPOINTMENTS_SNAPSHOT_KEY, {
      version: 1,
      updatedAt: nowIso,
      total: records.length,
      records,
    }).catch(() => undefined);
  }

  return { total: records.length, added };
}
