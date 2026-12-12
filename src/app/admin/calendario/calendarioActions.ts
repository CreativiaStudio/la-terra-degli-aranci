"use server";

import { revalidatePath } from "next/cache";
import {
  saveQuickCalendarOptionLocal,
  getQuickCalendarOptionsLocal,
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

/**
 * Fissa un'opzione veloce di 7 giorni dal calendario: solo contatto, data, turno e spazio,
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
}) {
  try {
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
      });
      gcalSynced = Boolean(gcalRes.synced);
    } catch {
      // Sync outbound non bloccante
    }

    revalidatePath("/admin/calendario");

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

/** Rilascia (elimina) un'opzione rapida liberando lo slot in calendario. */
export async function releaseQuickCalendarOptionAction(quoteId: string) {
  await hydrateStoreFromCloud();
  const deleted = deletePendingContractLocal(quoteId);
  await persistStoreToCloud();
  invalidateDataCache();
  try {
    await deleteEntityFromGCal("option", quoteId);
  } catch {
    // Non bloccante
  }
  revalidatePath("/admin/calendario");
  revalidatePath("/admin/contratti");
  revalidatePath("/admin");
  return { success: deleted };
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
    const quoteId = String(input?.quoteId || "").trim();
    if (!quoteId) return { success: false as const, error: "Identificativo evento mancante." };

    await hydrateStoreFromCloud();
    const cancelled = input.isQuickOption
      ? deletePendingContractLocal(quoteId) || cancelCalendarEventLocal(quoteId, input.reason)
      : cancelCalendarEventLocal(quoteId, input.reason);

    if (!cancelled) {
      return { success: false as const, error: "Evento non trovato nello store gestionale." };
    }

    await persistStoreToCloud();
    invalidateDataCache();

    try {
      await deleteEntityFromGCal(input.isQuickOption ? "option" : "contract", quoteId);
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
