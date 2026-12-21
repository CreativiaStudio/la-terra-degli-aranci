"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import {
  saveWeddingDiaryLocal,
  getWeddingDiaryLocal,
  getQuoteLocal,
  getLocalStore,
  createServiceTicketLocal,
  getServiceTicketsForQuoteLocal,
  type ServiceTicket,
  type ServiceTicketItem,
} from "@/lib/localDb";
import { dispatchServiceTicketNotification } from "@/lib/notificationDispatcher";
import { getClientSessionFromCookie, verifyDiaryShareToken } from "@/lib/magicLinkAuth";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { saveWeddingDiaryCloud, getOpenDayLeadAndDiary } from "@/lib/openDayCloudSync";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { getEventFreezeStatus } from "@/lib/eventWindow";
import { invalidateDataCache } from "@/lib/dataHelper";
import { findProjectedGCalQuoteById } from "@/lib/gcalProjection";
import {
  getQuoteByIdFromSupabase,
  isSupabasePrimaryEnabled,
  upsertServiceTicketsToSupabase,
  writeMetaPayloadToSupabase,
} from "@/lib/supabaseDb";
import { isDemoEntity, isDemoRoleAuthorizedForTarget } from "@/lib/demoRolePlay";
import { sanitizeSeatingPlan, type SeatingPlanState } from "@/lib/seatingPlan";

/**
 * Payload del Wedding Diary.
 *
 * Nuovo formato (Area Clienti & Open Day):
 *   { client_id, quote_id, answers: { campo: valore, ... }, patch: { campo: valore }, shareToken, completion_rate: 42 }
 *
 * Formato legacy (AI Concierge / vecchie schede):
 *   { client_id, palette, style, preferred_spaces, dietary_notes, music_preferences, notes }
 *
 * I formati sono accettati contemporaneamente e la persistenza è
 * non distruttiva: le chiavi non inviate restano memorizzate.
 */
export interface SaveWeddingDiaryPayload {
  client_id: string;
  quote_id?: string;
  /** Risposte strutturate del questionario: { nome_campo: valore }. */
  answers?: Record<string, any>;
  /** Patch puntuale del/dei campi appena modificati: { [campo]: valore }. */
  patch?: Record<string, any>;
  /** Token HMAC di condivisione di coppia per accesso diretto sicuro. */
  shareToken?: string;
  /** Percentuale di completamento del Diary (0-100). */
  completion_rate?: number;
  /* --- Campi legacy (retrocompatibilità) --- */
  palette?: string;
  style?: string;
  preferred_spaces?: string[];
  dietary_notes?: string;
  music_preferences?: string;
  notes?: string;
  [key: string]: any;
}

export type SaveWeddingDiaryResult =
  | { success: true; data: any }
  | { success: false; error: string };

export async function saveWeddingDiaryAction(data: SaveWeddingDiaryPayload): Promise<SaveWeddingDiaryResult> {
  try {
    if (!data || !data.client_id) {
      return { success: false, error: "client_id mancante" };
    }

    // Blindatura sicurezza IDOR: verifica che chi scrive sia admin, il proprietario con cookie, o il partner con shareToken HMAC
    const clientSession = await getClientSessionFromCookie();
    const cookieStore = await cookies();
    const staffCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const staffSession = staffCookie ? await verifySessionToken(staffCookie) : null;
    const isAdmin = staffSession?.role === "admin";

    const isDemoDiary = isDemoEntity({ client_id: data.client_id });
    const isAuthorized =
      isAdmin ||
      Boolean(clientSession && clientSession.clientId === data.client_id) ||
      Boolean(data.shareToken && verifyDiaryShareToken(data.client_id, data.shareToken)) ||
      (!clientSession &&
        isDemoDiary &&
        isDemoRoleAuthorizedForTarget({
          role: staffSession?.role,
          sessionClientId: staffSession?.clientId,
          quoteOrClient: { id: data.client_id, client_id: data.client_id, is_demo: true },
        }));

    if (!isAuthorized) {
      return { success: false, error: "Accesso non autorizzato: sessione non valida per questo diario" };
    }

    if (isDemoDiary) {
      const updated = saveWeddingDiaryLocal({ ...data, is_demo: true });
      await persistStoreToCloud().catch(() => undefined);
      return { success: true, data: updated };
    }

    // Sincronizzazione atomica persistente su Cloudflare R2 con supporto field-level patch
    const cloudRes = await saveWeddingDiaryCloud(data.client_id, data.answers || {}, data.patch);
    const updated = cloudRes.success && cloudRes.diary ? cloudRes.diary : saveWeddingDiaryLocal(data);
    return { success: true, data: updated };
  } catch (error: any) {
    return { success: false, error: error?.message || "Errore durante il salvataggio" };
  }
}

export async function getWeddingDiaryAction(clientId: string, shareToken?: string) {
  try {
    if (!clientId) return { success: false, data: null };

    // Blindatura sicurezza IDOR: solo admin, proprietario sessione cookie o partner con shareToken valido
    const clientSession = await getClientSessionFromCookie();
    const cookieStore = await cookies();
    const staffCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    const staffSession = staffCookie ? await verifySessionToken(staffCookie) : null;
    const isAdmin = staffSession?.role === "admin";

    const isDemoDiary = isDemoEntity({ client_id: clientId });
    const isAuthorized =
      isAdmin ||
      Boolean(clientSession && clientSession.clientId === clientId) ||
      Boolean(shareToken && verifyDiaryShareToken(clientId, shareToken)) ||
      (!clientSession &&
        isDemoDiary &&
        isDemoRoleAuthorizedForTarget({
          role: staffSession?.role,
          sessionClientId: staffSession?.clientId,
          quoteOrClient: { id: clientId, client_id: clientId, is_demo: true },
        }));

    if (!isAuthorized) {
      return { success: false, data: null, error: "Non autorizzato" };
    }

    if (isDemoDiary) {
      await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
      return { success: true, data: getWeddingDiaryLocal(clientId) };
    }

    const cloud = await getOpenDayLeadAndDiary(clientId);
    const data = cloud.diary || getWeddingDiaryLocal(clientId);
    return { success: true, data };
  } catch (error: any) {
    return { success: false, data: null };
  }
}

export interface SubmitServiceTicketPayload {
  quoteId: string;
  servizi: ServiceTicketItem[];
  noteSposi?: string;
  kind?: "servizi" | "comunicazione";
}

export type SubmitServiceTicketResult =
  | { success: true; ticket: ServiceTicket }
  | { success: false; error: string };

async function resolveClientActionAuth() {
  const clientSession = await getClientSessionFromCookie();
  const cookieStore = await cookies();
  const staffCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const staffSession = staffCookie ? await verifySessionToken(staffCookie) : null;
  const role = staffSession?.role || null;
  return { clientSession, staffSession, role };
}

function isCallerAuthorizedForQuoteAction(
  quote: Record<string, any>,
  auth: {
    clientSession: { email: string; clientId?: string } | null;
    staffSession: { role: string; clientId?: string } | null;
    role: string | null;
  }
): boolean {
  if (auth.role === "admin") return true;
  if (auth.role === "segreteria" || auth.role === "planner") return false;

  const isClientRole =
    auth.role === "wedding" || auth.role === "privato" || auth.role === "storico";
  if (!isClientRole && !auth.clientSession) return false;

  const qId = String(quote.id || "").trim().toLowerCase();
  const qClientId = String(quote.client_id || quote.clients?.id || "").trim().toLowerCase();
  const qEntityId = String(quote.tda_entity_id || "").trim().toLowerCase();

  for (const cidRaw of [auth.staffSession?.clientId, auth.clientSession?.clientId]) {
    const cid = String(cidRaw || "").trim().toLowerCase();
    if (!cid) continue;
    if (cid === qId || (qClientId && cid === qClientId) || (qEntityId && cid === qEntityId)) {
      return true;
    }
  }

  const magicEmail = String(auth.clientSession?.email || "").trim().toLowerCase();
  if (magicEmail) {
    const emails = [
      quote.clients?.email,
      quote.email,
      quote.client_email,
      ...(Array.isArray(quote.clients?.email_secondarie) ? quote.clients.email_secondarie : []),
      ...(Array.isArray(quote.clients?.all_emails) ? quote.clients.all_emails : []),
    ]
      .map((e) => String(e || "").trim().toLowerCase())
      .filter(Boolean);
    if (emails.includes(magicEmail)) return true;
  }

  if (
    !auth.clientSession &&
    isDemoRoleAuthorizedForTarget({
      role: auth.role,
      sessionClientId: auth.staffSession?.clientId,
      quoteOrClient: quote,
    })
  ) {
    return true;
  }

  return false;
}

/**
 * Invia un Ticket Richiesta Servizi dall'Area Clienti: collega i servizi
 * richiesti/rimossi alla quote, notifica la Direzione in background e
 * revalida l'area cliente.
 */
export async function submitServiceTicketAction(
  payload: SubmitServiceTicketPayload
): Promise<SubmitServiceTicketResult> {
  try {
    const quoteId = String(payload?.quoteId || "").trim();
    if (!quoteId) return { success: false, error: "quoteId mancante" };

    const auth = await resolveClientActionAuth();
    if (auth.role === "segreteria" || auth.role === "planner") {
      return { success: false, error: "Accesso non autorizzato" };
    }
    const isClientRole =
      auth.role === "wedding" || auth.role === "privato" || auth.role === "storico";
    if (auth.role !== "admin" && !isClientRole && !auth.clientSession) {
      return { success: false, error: "Accesso non autorizzato: sessione richiesta" };
    }

    await hydrateStoreFromCloud({ scopes: ["r2", "tickets"] });
    const store = getLocalStore();
    const quote =
      getQuoteLocal(quoteId) ||
      (store.quotes || []).find((q: any) => String(q?.id) === quoteId) ||
      (isSupabasePrimaryEnabled() && !isDemoEntity({ id: quoteId })
        ? await getQuoteByIdFromSupabase(quoteId).catch(() => null)
        : null) ||
      (await findProjectedGCalQuoteById(quoteId).catch(() => null)) ||
      null;
    if (!quote) return { success: false, error: "Preventivo non trovato" };

    if (!isCallerAuthorizedForQuoteAction(quote, auth)) {
      return { success: false, error: "Accesso non autorizzato per questo evento" };
    }

    const requestedServices = Array.isArray(payload?.servizi) ? payload.servizi : [];
    const ticketKind =
      payload?.kind || (requestedServices.length > 0 ? "servizi" : "comunicazione");
    if (requestedServices.length > 0 || ticketKind !== "comunicazione") {
      const freeze = getEventFreezeStatus((quote as any)?.data_evento);
      if (freeze.isFrozen) {
        return {
          success: false,
          error: freeze.isPast
            ? "Questo evento si è già svolto: le richieste di modifica servizi sono chiuse."
            : "A meno di 10 giorni dall'evento l'Estratto Conto è definitivo e congelato per ordini cucina e fornitori: non è più possibile richiedere variazioni servizi. Utilizza la categoria Logistica per comunicazioni urgenti.",
        };
      }
    }

    const client =
      (quote as any)?.clients ||
      (store.clients || []).find((c: any) => c?.id === (quote as any)?.client_id) ||
      null;

    const clientName =
      [client?.nome, client?.cognome].filter(Boolean).join(" ").trim() ||
      (quote as any)?.client_name ||
      "Cliente";

    const canonicalQuoteId = String((quote as any)?.id || quoteId);
    const isDemoTarget = isDemoEntity(quote);
    const ticket = createServiceTicketLocal({
      quote_id: canonicalQuoteId,
      client_id: (quote as any)?.client_id || client?.id,
      client_name: clientName,
      client_email: client?.email || (quote as any)?.email || undefined,
      client_phone: client?.telefono || (quote as any)?.telefono || undefined,
      event_date: (quote as any)?.data_evento,
      tipo_evento: (quote as any)?.tipo_evento,
      servizi: ticketKind === "comunicazione" ? [] : requestedServices,
      note_sposi: payload?.noteSposi,
      status: "nuovo",
      ...(isDemoTarget ? { is_demo: true } : {}),
    } as any);

    if (!isDemoTarget && !isDemoEntity(ticket)) {
      await upsertServiceTicketsToSupabase([ticket]).catch(() => undefined);
    }
    await persistStoreToCloud().catch(() => undefined);
    invalidateDataCache();
    dispatchServiceTicketNotification(ticket).catch((err) =>
      console.error("Errore notifica ticket servizi:", err)
    );

    revalidatePath("/cliente");
    revalidatePath("/admin/eventi");
    revalidatePath(`/admin/eventi/${canonicalQuoteId}`);
    return { success: true, ticket };
  } catch (error: any) {
    return { success: false, error: error?.message || "Errore durante l'invio del ticket" };
  }
}

/** Ticket Richiesta Servizi collegati a una quote (solo Direzione o cliente proprietario). */
export async function getServiceTicketsForQuoteAction(quoteId: string) {
  const cleanId = String(quoteId || "").trim();
  if (!cleanId) return [];
  const auth = await resolveClientActionAuth();
  const isClientRole =
    auth.role === "wedding" || auth.role === "privato" || auth.role === "storico";
  if (auth.role !== "admin" && !isClientRole && !auth.clientSession) {
    return [];
  }
  await hydrateStoreFromCloud({ scopes: ["tickets"] }).catch(() => undefined);
  const store = getLocalStore();
  const quote =
    getQuoteLocal(cleanId) ||
    (store.quotes || []).find((q: any) => String(q?.id) === cleanId) ||
    (isSupabasePrimaryEnabled() && !isDemoEntity({ id: cleanId })
      ? await getQuoteByIdFromSupabase(cleanId).catch(() => null)
      : null) ||
    (await findProjectedGCalQuoteById(cleanId).catch(() => null)) ||
    null;
  if (!quote) return [];
  if (!isCallerAuthorizedForQuoteAction(quote, auth)) {
    return [];
  }
  return getServiceTicketsForQuoteLocal(String(quote.id || cleanId));
}

export interface SaveSeatingPlanPayload {
  clientId: string;
  quoteId?: string;
  seatingPlan: SeatingPlanState;
}

export type SaveSeatingPlanResult =
  | { success: true; data: SeatingPlanState }
  | { success: false; error: string };

/**
 * Salva la composizione Invitati & Tavoli in cloud:
 * - Demo (`is_demo`): solo store locale + R2 con `skipSupabase: true` (zero scritture DB reale).
 * - Clienti reali: patch non distruttiva su `wedding_diaries` (R2) + `seating_plan:<quoteId>` su Supabase meta.
 * - Rispetta anti-IDOR, RBAC (blocca segreteria/planner) e freeze -10gg per utenti non-admin.
 */
export async function saveSeatingPlanAction(
  payload: SaveSeatingPlanPayload
): Promise<SaveSeatingPlanResult> {
  try {
    const clientId = String(payload?.clientId || "").trim();
    const quoteId = String(payload?.quoteId || "").trim();
    if (!clientId && !quoteId) {
      return { success: false, error: "Identificativo cliente o evento mancante" };
    }

    const auth = await resolveClientActionAuth();
    if (auth.role === "segreteria" || auth.role === "planner") {
      return { success: false, error: "Accesso non autorizzato" };
    }
    const isAdmin = auth.role === "admin";
    const isDemoTarget = isDemoEntity({ id: quoteId, client_id: clientId });

    const store = getLocalStore();
    const targetQuote = quoteId
      ? getQuoteLocal(quoteId) ||
        (store.quotes || []).find((q: any) => String(q?.id || "") === quoteId) ||
        (isSupabasePrimaryEnabled() && !isDemoTarget
          ? await getQuoteByIdFromSupabase(quoteId).catch(() => null)
          : null) ||
        (await findProjectedGCalQuoteById(quoteId).catch(() => null)) ||
        null
      : null;

    const authTarget = targetQuote || {
      id: quoteId || clientId,
      client_id: clientId || quoteId,
      ...(isDemoTarget ? { is_demo: true } : {}),
    };

    if (!isCallerAuthorizedForQuoteAction(authTarget, auth)) {
      return {
        success: false,
        error: "Accesso non autorizzato: sessione non valida per questo piano tavoli",
      };
    }

    // Freeze automatico -10gg per gli utenti cliente (Admin in regia resta abilitato)
    if (!isAdmin && targetQuote?.data_evento) {
      const freeze = getEventFreezeStatus(String(targetQuote.data_evento));
      if (freeze.isFrozen) {
        return {
          success: false,
          error: freeze.isPast
            ? "Questo evento si è già svolto: il piano tavoli è consultabile in sola lettura."
            : "A meno di 10 giorni dall'evento la disposizione tavoli è congelata in sola lettura per ordini cucina e sala.",
        };
      }
    }

    const cleanPlan = sanitizeSeatingPlan(payload?.seatingPlan);
    cleanPlan.updatedAt = new Date().toISOString();

    const effectiveClientId =
      clientId || String(targetQuote?.client_id || targetQuote?.clients?.id || quoteId);
    const effectiveQuoteId = quoteId || (targetQuote?.id ? String(targetQuote.id) : "");

    if (isDemoTarget || isDemoEntity(authTarget)) {
      saveWeddingDiaryLocal({
        client_id: effectiveClientId,
        quote_id: effectiveQuoteId || undefined,
        answers: { seating_plan: cleanPlan },
        is_demo: true,
      });
      await persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined);
      revalidatePath("/cliente");
      return { success: true, data: cleanPlan };
    }

    await saveWeddingDiaryCloud(effectiveClientId, {}, { seating_plan: cleanPlan });
    if (effectiveQuoteId) {
      await writeMetaPayloadToSupabase(`seating_plan:${effectiveQuoteId}`, cleanPlan).catch(
        () => undefined
      );
    }
    revalidatePath("/cliente");
    return { success: true, data: cleanPlan };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Errore durante il salvataggio della disposizione tavoli",
    };
  }
}
