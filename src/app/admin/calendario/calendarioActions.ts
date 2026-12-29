"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import {
  saveQuickCalendarOptionLocal,
  getQuickCalendarOptionsLocal,
  extendQuickCalendarOptionLocal,
  releaseQuickCalendarOptionKeepHistoryLocal,
  deletePendingContractLocal,
  cancelCalendarEventLocal,
  getStore,
  saveStore,
  updateAppointmentLocal,
  type Appointment,
} from "@/lib/localDb";
import { logActivity } from "@/lib/blackbox";
import { checkSlotAvailability, normalizeEventDate } from "@/lib/slotAvailability";
import { SEMI_ESCLUSIVA_FORMULE } from "@/lib/contractMeta";
import {
  pushQuickOptionToGCal,
  deleteEntityFromGCal,
} from "@/lib/calendarSyncEngine";
import {
  mutateGCalSyncStateCloud,
  patchGCalStateMirrorLocalAndR2,
  type CalendarSchedaUnica,
  type PostVisitOutcome,
} from "@/lib/gcalCloudStore";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { invalidateDataCache } from "@/lib/dataHelper";
import { invalidateGCalProjectionCache } from "@/lib/gcalProjection";
import {
  isSupabasePrimaryEnabled,
  readManualEventOverridesFromSupabase,
  saveManualEventOverridesToSupabase,
  updateGCalEventFieldsInSupabase,
  upsertClientsToSupabase,
} from "@/lib/supabaseDb";
import { isDemoEntity } from "@/lib/demoRolePlay";

async function assertAdminRole(): Promise<
  | { ok: true; username: string }
  | { ok: false; error: string }
> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return { ok: false, error: "Sessione non autenticata: esegui login come Admin." };
  }
  const session = await verifySessionToken(token).catch(() => null);
  if (!session || session.role !== "admin") {
    return { ok: false, error: "Accesso negato: azione consentita solo alla Direzione Admin." };
  }
  return { ok: true, username: session.username || "admin" };
}

async function assertCalendarStaffRole(): Promise<
  | { ok: true; username: string; role: "admin" | "segreteria"; displayName: string }
  | { ok: false; error: string }
> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return { ok: false, error: "Sessione non autenticata: esegui login." };
  }
  const session = await verifySessionToken(token).catch(() => null);
  if (!session || (session.role !== "admin" && session.role !== "segreteria")) {
    return { ok: false, error: "Accesso negato: azione riservata ad Admin o Segreteria." };
  }
  return {
    ok: true,
    username: session.username || session.role,
    role: session.role,
    displayName: session.displayName || (session.role === "segreteria" ? "Simona" : "Roberto Sola"),
  };
}

const VALID_POST_VISIT_OUTCOMES = new Set<PostVisitOutcome>([
  "da_valutare",
  "opzionato",
  "confermato",
  "rimandato_hot",
  "rimandato_cold",
]);

function normalizeSchedaUnica(
  raw: Partial<CalendarSchedaUnica> | null | undefined,
  actorDisplayName: string
): { ok: true; scheda: CalendarSchedaUnica } | { ok: false; error: string } {
  const str = (v: unknown, max = 400): string => String(v ?? "").trim().slice(0, max);
  const email = str(raw?.email, 160);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) {
    return { ok: false, error: "L'indirizzo email inserito non è valido." };
  }
  const parseCount = (v: unknown): number | undefined => {
    if (v === undefined || v === null || String(v).trim() === "") return undefined;
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0 || n > 2000) return undefined;
    return Math.round(n);
  };
  const adulti = parseCount(raw?.adulti);
  const bambini = parseCount(raw?.bambini);
  const rawEsito = str(raw?.esitoVisita, 32) as PostVisitOutcome;
  const esitoVisita: PostVisitOutcome = VALID_POST_VISIT_OUTCOMES.has(rawEsito)
    ? rawEsito
    : "da_valutare";
  const ritoRaw = str(raw?.ritoInVilla, 24);
  const ritoInVilla: "si" | "no" | "da_definire" =
    ritoRaw === "si" || ritoRaw === "no" ? ritoRaw : "da_definire";
  const tipoClienteRaw = str(raw?.tipoCliente, 16);
  const tipoCliente: "privato" | "azienda" = tipoClienteRaw === "azienda" ? "azienda" : "privato";
  const dataEventoRaw = str(raw?.dataEvento, 16);
  const dataEvento = /^\d{4}-\d{2}-\d{2}$/.test(dataEventoRaw) ? dataEventoRaw : "";

  return {
    ok: true,
    scheda: {
      nome: str(raw?.nome, 120),
      cognome: str(raw?.cognome, 120),
      ragioneSociale: str(raw?.ragioneSociale, 160),
      referenteAziendale: str(raw?.referenteAziendale, 140),
      partner: str(raw?.partner, 140),
      email,
      telefono: str(raw?.telefono, 60),
      tipoEvento: str(raw?.tipoEvento, 40) || "privato",
      sottoTipoEvento: str(raw?.sottoTipoEvento, 80),
      dataEvento,
      periodoIndicativo: str(raw?.periodoIndicativo, 140),
      adulti,
      bambini,
      preferenzaSalaTurno: str(raw?.preferenzaSalaTurno, 40),
      stile: str(raw?.stile, 140),
      ritoInVilla,
      tipoCliente,
      noteLibere: str(raw?.noteLibere, 2000),
      esitoVisita,
      referenteInterno: str(raw?.referenteInterno, 80) || actorDisplayName,
      questionarioNote: str(raw?.questionarioNote, 1500),
      consensoEcosistema: Boolean(raw?.consensoEcosistema),
      updatedAt: new Date().toISOString(),
      updatedBy: actorDisplayName,
    },
  };
}

function mapPreferenzaSalaToInteresse(
  pref?: string
): Appointment["interesse"] {
  if (pref === "esclusiva") return "esclusiva";
  if (pref === "sbc" || pref === "sbp" || pref === "sala_bianca") return "sala_bianca";
  if (pref === "stc" || pref === "stp" || pref === "sala_tufo") return "sala_tufo";
  if (pref === "semi" || pref === "semi_esclusiva") return "semi_esclusiva";
  return "da_definire";
}

/**
 * Salva la Scheda Unica editabile direttamente dal modal del Calendario (Admin & Segreteria).
 * Persiste nei ManualEventOverride (Supabase + R2/locale), aggiorna/crea la scheda cliente CRM
 * e sincronizza `gcal_events` + `appointments` senza mai alterare Google Calendar in modalità Sola Lettura.
 */
export async function saveCalendarSchedaUnicaAction(input: {
  eventId: string;
  gcalId?: string;
  quoteId?: string;
  clientId?: string;
  isVisita?: boolean;
  scheda: Partial<CalendarSchedaUnica>;
}) {
  try {
    const auth = await assertCalendarStaffRole();
    if (!auth.ok) return { success: false as const, error: auth.error };

    const eventId = String(input?.eventId || "").trim();
    if (!eventId) return { success: false as const, error: "Identificativo evento mancante." };

    const norm = normalizeSchedaUnica(input?.scheda, auth.displayName);
    if (!norm.ok) return { success: false as const, error: norm.error };
    const savedScheda = norm.scheda;

    const cleanGid = String(input?.gcalId || "").replace(/^gcal-(?:ev-|appt-)?/i, "").trim();
    const overrideKey = cleanGid ? `gcal-ev-${cleanGid}` : eventId;
    const sbPrimary = isSupabasePrimaryEnabled();

    await hydrateStoreFromCloud({ scopes: sbPrimary ? ["r2"] : undefined }).catch(() => undefined);
    const store = getStore();
    if (!Array.isArray(store.clients)) store.clients = [];
    if (!Array.isArray(store.appointments)) store.appointments = [];

    // 1) Aggiorna o crea scheda cliente CRM (senza sovrascrivere campi già valorizzati con stringhe vuote)
    const phoneDigits = String(savedScheda.telefono || "").replace(/\D/g, "");
    const emailLower = String(savedScheda.email || "").trim().toLowerCase();
    const requestedClientId = String(input?.clientId || "").trim();

    let matchedClient =
      (requestedClientId
        ? store.clients.find((c: any) => c && String(c.id) === requestedClientId)
        : undefined) ||
      (emailLower
        ? store.clients.find((c: any) => String(c?.email || "").trim().toLowerCase() === emailLower)
        : undefined) ||
      (phoneDigits.length >= 8
        ? store.clients.find(
            (c: any) => String(c?.telefono || "").replace(/\D/g, "").slice(-9) === phoneDigits.slice(-9)
          )
        : undefined);

    const isAzienda = savedScheda.tipoCliente === "azienda";
    const hasIdentity = Boolean(
      savedScheda.ragioneSociale ||
        savedScheda.referenteAziendale ||
        savedScheda.nome ||
        savedScheda.cognome ||
        savedScheda.telefono ||
        savedScheda.email
    );
    let resolvedClientId = requestedClientId || (matchedClient?.id ? String(matchedClient.id) : "");

    if (matchedClient) {
      if (isAzienda) {
        matchedClient.tipo_cliente = "azienda";
        if (savedScheda.ragioneSociale) {
          matchedClient.ragione_sociale = savedScheda.ragioneSociale;
          matchedClient.nome = savedScheda.ragioneSociale;
        }
        if (savedScheda.ragioneSociale || savedScheda.referenteAziendale !== undefined) {
          matchedClient.cognome = savedScheda.referenteAziendale || "";
        }
      } else {
        matchedClient.tipo_cliente = "privato";
        matchedClient.ragione_sociale = "";
        if (savedScheda.nome || savedScheda.cognome) {
          matchedClient.nome = savedScheda.nome || "";
          matchedClient.cognome = savedScheda.cognome || "";
        }
        if (savedScheda.partner) {
          matchedClient.partner = savedScheda.partner;
          matchedClient.sposera_nome = savedScheda.partner;
        }
      }
      if (savedScheda.email) matchedClient.email = savedScheda.email;
      if (savedScheda.telefono) matchedClient.telefono = savedScheda.telefono;
      if (savedScheda.noteLibere) {
        matchedClient.note = savedScheda.noteLibere;
      }
      matchedClient.updated_at = savedScheda.updatedAt;
      resolvedClientId = String(matchedClient.id);
    } else if (hasIdentity) {
      resolvedClientId = requestedClientId || `cli-cal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      matchedClient = {
        id: resolvedClientId,
        nome: isAzienda ? savedScheda.ragioneSociale || "Azienda" : savedScheda.nome || "",
        cognome: isAzienda ? savedScheda.referenteAziendale || "" : savedScheda.cognome || "",
        ragione_sociale: isAzienda ? savedScheda.ragioneSociale || undefined : undefined,
        partner: !isAzienda ? savedScheda.partner || undefined : undefined,
        sposera_nome: !isAzienda ? savedScheda.partner || undefined : undefined,
        email: savedScheda.email || "",
        telefono: savedScheda.telefono || "",
        tipo_cliente: isAzienda ? "azienda" : "privato",
        provenienza: "Calendario · Scheda Unica",
        tags: [],
        note: savedScheda.noteLibere || "",
        created_at: savedScheda.updatedAt,
        updated_at: savedScheda.updatedAt,
      };
      store.clients.push(matchedClient);
    }

    // 2) Aggiorna eventuale appuntamento locale collegato (visita / scheda accoglienza)
    const totalOspiti = (savedScheda.adulti || 0) + (savedScheda.bambini || 0);
    const localApptId = eventId.replace(/^appt-/, "");
    const existingAppt = store.appointments.find(
      (a: Appointment) =>
        a &&
        (a.id === localApptId ||
          a.id === eventId ||
          (cleanGid && (a as any).gcal_id === cleanGid))
    );
    const isDemoTarget = isDemoEntity(matchedClient) || isDemoEntity(existingAppt);

    if (existingAppt) {
      const ritoLabel =
        savedScheda.ritoInVilla === "si"
          ? "Rito Simbolico in Location"
          : savedScheda.ritoInVilla === "no"
            ? "Solo Ricevimento"
            : existingAppt.preferenze?.tipoCerimonia || "";
      const isWeddingSaved = !isAzienda && savedScheda.tipoEvento === "wedding";
      updateAppointmentLocal(existingAppt.id, {
        client_id: resolvedClientId || existingAppt.client_id,
        nome: isAzienda
          ? savedScheda.ragioneSociale || existingAppt.nome
          : savedScheda.nome || savedScheda.cognome
            ? savedScheda.nome || ""
            : existingAppt.nome,
        cognome: isAzienda
          ? savedScheda.referenteAziendale ?? ""
          : savedScheda.nome || savedScheda.cognome
            ? savedScheda.cognome || ""
            : existingAppt.cognome,
        partnerNome: !isAzienda ? savedScheda.partner || existingAppt.partnerNome : "",
        telefono: savedScheda.telefono || existingAppt.telefono,
        email: savedScheda.email || existingAppt.email,
        tipo: isWeddingSaved ? "wedding" : "privato",
        sotto_tipo_evento: savedScheda.sottoTipoEvento || existingAppt.sotto_tipo_evento,
        dataEventoPresunta:
          savedScheda.dataEvento || savedScheda.periodoIndicativo || existingAppt.dataEventoPresunta,
        interesse: savedScheda.preferenzaSalaTurno
          ? mapPreferenzaSalaToInteresse(savedScheda.preferenzaSalaTurno)
          : existingAppt.interesse,
        ospitiPrevisti: totalOspiti > 0 ? totalOspiti : existingAppt.ospitiPrevisti,
        note: savedScheda.noteLibere || existingAppt.note,
        preferenze: {
          stileMood: savedScheda.stile ?? existingAppt.preferenze?.stileMood ?? "",
          spaziSelezionati: existingAppt.preferenze?.spaziSelezionati ?? [],
          tipoCerimonia: ritoLabel,
          serviziInteresse: existingAppt.preferenze?.serviziInteresse ?? [],
          preferenzeServizi: existingAppt.preferenze?.preferenzeServizi,
          dateCandidate: savedScheda.dataEvento
            ? [savedScheda.dataEvento]
            : existingAppt.preferenze?.dateCandidate,
          mesePreferenza:
            savedScheda.periodoIndicativo || existingAppt.preferenze?.mesePreferenza || "",
          musicaNote: existingAppt.preferenze?.musicaNote ?? "",
          celiaciNote: existingAppt.preferenze?.celiaciNote ?? "",
          noteGenerali:
            savedScheda.questionarioNote ||
            savedScheda.noteLibere ||
            existingAppt.preferenze?.noteGenerali ||
            "",
          updated_at: savedScheda.updatedAt,
        },
      });
    } else {
      saveStore(store);
    }

    // 3) Persisti override Scheda Unica su Supabase (primario) + mirror R2/locale (ZERO scritture Google Calendar)
    const overrideEntry = {
      entityId: overrideKey,
      entityType: (input.isVisita ? "appointment" : "quote") as "quote" | "appointment",
      gcalId: cleanGid || undefined,
      clientId: resolvedClientId || undefined,
      sottoTipoEvento: savedScheda.sottoTipoEvento || undefined,
      tipoEvento: (savedScheda.tipoEvento === "wedding" ? "wedding" : "privato") as "wedding" | "privato",
      schedaUnica: savedScheda,
      updatedAt: savedScheda.updatedAt!,
      updatedBy: auth.displayName,
    };

    if (sbPrimary && !isDemoTarget) {
      if (matchedClient) {
        await upsertClientsToSupabase([matchedClient]).catch(() => undefined);
      }
      if (cleanGid) {
        const ritoNota =
          savedScheda.ritoInVilla === "si"
            ? "Rito in villa"
            : savedScheda.ritoInVilla === "no"
              ? "Solo ricevimento (no rito in villa)"
              : undefined;
        const gcalPatch: Record<string, any> = {
          has_incomplete_data: false,
        };
        if (resolvedClientId) gcalPatch.client_id = resolvedClientId;
        if (isAzienda) {
          if (savedScheda.ragioneSociale) {
            gcalPatch.client_nome = savedScheda.ragioneSociale;
            gcalPatch.client_cognome = savedScheda.referenteAziendale || "";
          }
        } else {
          if (savedScheda.nome || savedScheda.cognome) {
            gcalPatch.client_nome = savedScheda.nome || "";
            gcalPatch.client_cognome = savedScheda.cognome || "";
          }
          if (savedScheda.partner) gcalPatch.client_partner = savedScheda.partner;
        }
        if (savedScheda.telefono) gcalPatch.client_telefono = savedScheda.telefono;
        if (savedScheda.email) gcalPatch.client_email = savedScheda.email;
        if (savedScheda.sottoTipoEvento) gcalPatch.sotto_tipo_evento = savedScheda.sottoTipoEvento;
        if (totalOspiti > 0) gcalPatch.ospiti_previsti = totalOspiti;
        if (savedScheda.dataEvento || savedScheda.periodoIndicativo) {
          gcalPatch.data_evento_presunta = savedScheda.dataEvento || savedScheda.periodoIndicativo;
        }
        if (ritoNota) gcalPatch.rito_nota = ritoNota;
        if (savedScheda.noteLibere) gcalPatch.note_pulite = savedScheda.noteLibere;
        await updateGCalEventFieldsInSupabase(cleanGid, gcalPatch).catch(() => undefined);
      }
      const existingOverrides = (await readManualEventOverridesFromSupabase().catch(() => null)) || {};
      await saveManualEventOverridesToSupabase({
        ...existingOverrides,
        [overrideKey]: {
          ...(existingOverrides[overrideKey] || {}),
          ...overrideEntry,
        },
      }).catch(() => undefined);
      await patchGCalStateMirrorLocalAndR2({
        upsertedEvents: [],
        upsertedClients: matchedClient ? [matchedClient] : [],
        deletedGcalIds: [],
      }).catch(() => undefined);
    }

    await mutateGCalSyncStateCloud((state) => {
      state.manualOverrides = {
        ...(state.manualOverrides || {}),
        [overrideKey]: {
          ...(state.manualOverrides?.[overrideKey] || {}),
          ...overrideEntry,
        },
      };
      if (matchedClient) {
        const cIdx = state.clients.findIndex((c) => c?.id === matchedClient.id);
        if (cIdx >= 0) state.clients[cIdx] = { ...state.clients[cIdx], ...matchedClient };
        else state.clients.push(matchedClient);
      }
    }).catch(() => undefined);

    await persistStoreToCloud(undefined, { skipSupabase: isDemoTarget }).catch(() => undefined);
    invalidateDataCache();
    invalidateGCalProjectionCache();

    const logDisplayTarget = isAzienda
      ? savedScheda.ragioneSociale || savedScheda.referenteAziendale || eventId
      : [savedScheda.nome, savedScheda.cognome].filter(Boolean).join(" ") || eventId;
    logActivity({
      category: "EVENTI",
      actor: auth.displayName,
      action: "SCHEDA_UNICA_CALENDARIO_SALVATA",
      message: `Scheda Unica salvata dal Calendario per ${logDisplayTarget} (esito: ${savedScheda.esitoVisita})`,
      metadata: {
        eventId,
        overrideKey,
        clientId: resolvedClientId || null,
        role: auth.role,
        esitoVisita: savedScheda.esitoVisita,
        referenteInterno: savedScheda.referenteInterno,
        adulti: savedScheda.adulti ?? null,
        bambini: savedScheda.bambini ?? null,
      },
    });

    revalidatePath("/admin/calendario");
    revalidatePath("/segreteria");
    revalidatePath("/admin/clienti");
    revalidatePath("/admin/eventi");

    return {
      success: true as const,
      overrideKey,
      clientId: resolvedClientId || undefined,
      scheda: savedScheda,
    };
  } catch (error) {
    console.error("Errore saveCalendarSchedaUnicaAction:", error);
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Errore durante il salvataggio della Scheda Unica.",
    };
  }
}

/**
 * Fissa un'opzione veloce (default 7 giorni) dal calendario: solo contatto, data, turno e spazio,
 * senza prezzi né preventivi. Verifica la disponibilità prima di bloccare lo slot.
 */
export async function saveQuickCalendarOptionAction(input: {
  clientId?: string;
  nome: string;
  telefono: string;
  email?: string;
  dataEvento: string;
  turno: string;
  formula: string;
  note?: string;
  scadenzaGiorni?: number;
  scadenzaData?: string;
}) {
  try {
    const auth = await assertAdminRole();
    if (!auth.ok) return { success: false as const, error: auth.error };
    const nome = String(input.nome || "").trim();
    const telefono = String(input.telefono || "").trim();
    const email = String(input.email || "").trim();
    const rawTurno = String(input.turno || "pranzo").toLowerCase();
    const turno =
      rawTurno === "cena"
        ? "cena"
        : rawTurno === "intera_giornata"
          ? "intera_giornata"
          : "pranzo";
    const formula = String(input.formula || "esclusiva");
    const dataEvento = normalizeEventDate(input.dataEvento);

    if (!nome) return { success: false as const, error: "Inserisci il nome del cliente o degli sposi." };
    if (!telefono) return { success: false as const, error: "Il telefono è obbligatorio." };
    if (email && !/^\S+@\S+\.\S+$/.test(email)) {
      return { success: false as const, error: "L'indirizzo email non è valido." };
    }
    if (!dataEvento) return { success: false as const, error: "Seleziona una data evento valida." };
    if (
      formula !== "esclusiva" &&
      formula !== "sala_bianca" &&
      formula !== "sala_tufo" &&
      formula !== "evento_in_giardino"
    ) {
      return { success: false as const, error: "Formula non riconosciuta." };
    }

    const isEsclusiva = formula === "esclusiva";
    const availability = checkSlotAvailability(
      dataEvento,
      turno,
      isEsclusiva ? "esclusiva" : "semi_esclusiva",
      isEsclusiva ? [] : SEMI_ESCLUSIVA_FORMULE[formula].spazi
    );
    if (!availability.available) {
      return {
        success: false as const,
        error: availability.conflictReason || "Slot non disponibile per la data selezionata.",
      };
    }

    const scadenzaGiorni =
      typeof input.scadenzaGiorni === "number" && Number.isFinite(input.scadenzaGiorni) && input.scadenzaGiorni > 0
        ? Math.min(90, Math.round(input.scadenzaGiorni))
        : 7;
    const scadenzaData =
      input.scadenzaData && /^\d{4}-\d{2}-\d{2}$/.test(String(input.scadenzaData).trim())
        ? String(input.scadenzaData).trim()
        : undefined;

    await hydrateStoreFromCloud();
    const { quoteId } = saveQuickCalendarOptionLocal({
      clientId: input.clientId ? String(input.clientId).trim() : undefined,
      nome,
      telefono,
      email: email || undefined,
      dataEvento,
      turno,
      formula,
      note: String(input.note || "").trim() || undefined,
      scadenzaGiorni,
      scadenzaData,
    });
    await persistStoreToCloud();
    invalidateDataCache();

    let gcalSynced = false;
    try {
      const gcalRes = await pushQuickOptionToGCal({
        quoteId,
        nome,
        telefono,
        email: email || undefined,
        dataEvento,
        turno,
        formula,
        note: String(input.note || "").trim() || undefined,
        scadenzaGiorni,
        scadenzaData,
      });
      gcalSynced = Boolean(gcalRes.synced);
    } catch {
      // Sync outbound non bloccante
    }

    revalidatePath("/admin/calendario");
    revalidatePath("/admin/clienti");
    revalidatePath("/admin/eventi");

    const option = getQuickCalendarOptionsLocal().find((o) => o.quoteId === quoteId) || null;
    return { success: true as const, quoteId, option, gcalSynced };
  } catch (error) {
    console.error("Errore saveQuickCalendarOptionAction:", error);
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Errore durante il salvataggio dell'opzione.",
    };
  }
}

/** Proroga un'opzione rapida esistente nel CRM (+7gg/+15gg o data esatta) e riallinea la coppia GCal. */
export async function extendQuickCalendarOptionAction(input: {
  quoteId: string;
  addDays?: number;
  newExpiryIso?: string;
}) {
  try {
    const auth = await assertAdminRole();
    if (!auth.ok) return { success: false as const, error: auth.error };

    const quoteId = String(input?.quoteId || "").trim();
    if (!quoteId) return { success: false as const, error: "Identificativo opzione mancante." };

    await hydrateStoreFromCloud();
    const ext = extendQuickCalendarOptionLocal(quoteId, {
      addDays: input.addDays,
      newExpiryIso: input.newExpiryIso,
      actor: auth.username,
    });
    if (!ext.ok) {
      return { success: false as const, error: "Opzione non trovata." };
    }
    await persistStoreToCloud();
    invalidateDataCache();

    const opt = getQuickCalendarOptionsLocal().find((o) => o.quoteId === quoteId) || null;
    if (opt) {
      try {
        await pushQuickOptionToGCal({
          quoteId,
          nome: opt.nome,
          telefono: opt.telefono,
          email: opt.email || undefined,
          dataEvento: opt.data_evento,
          turno: opt.turno,
          formula: opt.formula,
          note: opt.note || undefined,
          opzioneScadenza: String(opt.scadenza).slice(0, 10),
        });
      } catch {
        // Non bloccante
      }
    }

    logActivity({
      category: "EVENTI",
      actor: auth.username,
      action: "OPTION_PROROGATA",
      message: `Opzione ${quoteId.slice(0, 12)} prorogata fino al ${String(ext.newExpiryIso || "").slice(0, 10)}`,
      metadata: { quoteId, newExpiryIso: ext.newExpiryIso || null },
    });

    revalidatePath("/admin/calendario");
    revalidatePath("/admin/clienti");
    return { success: true as const, newExpiryIso: ext.newExpiryIso, option: opt };
  } catch (error) {
    console.error("Errore extendQuickCalendarOptionAction:", error);
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Errore durante la proroga dell'opzione.",
    };
  }
}

/** Rilascia manualmente un'opzione rapida liberando lo slot e conservando la storia in CRM. */
export async function releaseQuickCalendarOptionAction(quoteId: string) {
  const auth = await assertAdminRole();
  if (!auth.ok) return { success: false as const, error: auth.error };

  await hydrateStoreFromCloud();
  const released =
    releaseQuickCalendarOptionKeepHistoryLocal(quoteId, "Rilascio manuale da calendario") ||
    deletePendingContractLocal(quoteId);
  await persistStoreToCloud();
  invalidateDataCache();
  try {
    await Promise.allSettled([
      deleteEntityFromGCal("option_deadline", quoteId, { reason: "released" }),
      deleteEntityFromGCal("option_slot", quoteId, { reason: "released" }),
      deleteEntityFromGCal("option", quoteId, { reason: "released" }),
    ]);
  } catch {
    // Non bloccante
  }
  logActivity({
    category: "EVENTI",
    actor: auth.username,
    action: "OPTION_RILASCIATA",
    message: `Opzione ${quoteId.slice(0, 12)} rilasciata (storico CRM preservato).`,
    metadata: { quoteId },
  });
  revalidatePath("/admin/calendario");
  revalidatePath("/admin/contratti");
  revalidatePath("/admin/clienti");
  revalidatePath("/admin");
  return { success: released };
}

/**
 * Annulla un evento o un'opzione confermata liberando lo slot sul calendario,
 * preservando l'anagrafica del cliente nel CRM. Rispetta il blocco sola lettura Google Calendar.
 */
export async function cancelCalendarEventAction(input: {
  quoteId: string;
  reason?: string;
  isQuickOption?: boolean;
}) {
  try {
    const auth = await assertAdminRole();
    if (!auth.ok) return { success: false as const, error: auth.error };

    const quoteId = String(input?.quoteId || "").trim();
    if (!quoteId) return { success: false as const, error: "Identificativo evento mancante." };

    await hydrateStoreFromCloud();
    const cancelled = input.isQuickOption
      ? releaseQuickCalendarOptionKeepHistoryLocal(quoteId, input.reason) ||
        deletePendingContractLocal(quoteId) ||
        cancelCalendarEventLocal(quoteId, input.reason)
      : cancelCalendarEventLocal(quoteId, input.reason);

    if (!cancelled) {
      return { success: false as const, error: "Evento non trovato nello store gestionale." };
    }

    await persistStoreToCloud();
    invalidateDataCache();

    try {
      if (input.isQuickOption) {
        await Promise.allSettled([
          deleteEntityFromGCal("option_deadline", quoteId, { reason: "released" }),
          deleteEntityFromGCal("option_slot", quoteId, { reason: "released" }),
          deleteEntityFromGCal("option", quoteId, { reason: "released" }),
        ]);
      } else {
        await deleteEntityFromGCal("contract", quoteId);
      }
    } catch {
      // Non bloccante (in modalità Sola Lettura Google Calendar è comunque bloccato a monte)
    }

    logActivity({
      category: "EVENTI",
      actor: "Direzione TDA",
      action: "EVENTO_ANNULLATO",
      message: `Evento ${quoteId.slice(0, 12)} annullato da calendario.${input.reason ? ` Motivo: ${input.reason}` : ""}`,
      metadata: { quoteId, reason: input.reason || null },
    });

    revalidatePath("/admin/calendario");
    revalidatePath("/admin/eventi");
    revalidatePath("/admin/contratti");
    revalidatePath("/admin/cassa");
    revalidatePath("/admin");
    return { success: true as const };
  } catch (error) {
    console.error("Errore cancelCalendarEventAction:", error);
    return {
      success: false as const,
      error: error instanceof Error ? error.message : "Impossibile annullare l'evento.",
    };
  }
}
