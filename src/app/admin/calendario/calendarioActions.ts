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
} from "@/lib/localDb";
import { logActivity } from "@/lib/blackbox";
import { checkSlotAvailability, normalizeEventDate } from "@/lib/slotAvailability";
import { SEMI_ESCLUSIVA_FORMULE } from "@/lib/contractMeta";
import {
  pushQuickOptionToGCal,
  deleteEntityFromGCal,
} from "@/lib/calendarSyncEngine";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { invalidateDataCache } from "@/lib/dataHelper";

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
