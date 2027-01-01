/**
 * optionLifecycleEngine.ts — Motore completo ciclo di vita Opzioni 7gg:
 *  - Doppia presenza Google Calendar (Scadenza + Slot Evento Viola, MAI prefisso '?')
 *  - Promemoria automatico al cliente il giorno prima (-1gg) tramite Amazon SES Milano (zero WhatsApp a Roberto)
 *  - Rimozione automatica a scadenza o a conferma SOLO dietro Hard Gate anti-cancellazione (`isSafeToDeleteAsOptionOnGCal`)
 *  - Garanzia ZERO perdita dati: salvataggio snapshot storico nella Scheda Cliente PRIMA di chiudere qualsiasi opzione
 */

import {
  buildOptionGCalPairPayloads,
  formatItalianDateShort,
  getGCalOptionsCleanupMinDate,
  getGCalOptionsTargetCalendarId,
  isGCalOptionsWriteEnabled,
  isSafeToDeleteAsOptionOnGCal,
} from "./optionGuard";
import {
  getQuickCalendarOptionsLocal,
  getStore,
  markQuickOptionConvertedLocal,
  markQuickOptionExpiredLocal,
  saveExpiredOptionHistorySnapshotLocal,
  type GoogleCalendarEvent,
} from "./localDb";
import {
  classifyClientOptionQuote,
  extractTargetDateFromDeadlineSummary,
  isConfirmedRealEvent,
  isOptionDeadlineRecord,
} from "./clientJourneyHelper";
import { getGCalSyncStateCloud } from "./gcalCloudStore";
import {
  deleteEntityFromGCal,
  deleteRawGCalOptionDeadlineIfSafe,
  upsertGCalEntityEvent,
} from "./calendarSyncEngine";
import { sendSesEmail } from "./emailSes";
import { isDemoEntity } from "./demoRolePlay";
import { hydrateStoreFromCloud, persistStoreToCloud } from "./cloudStoreSync";
import { upsertQuotesToSupabase } from "./supabaseDb";
import { logActivity } from "./blackbox";

export {
  buildOptionGCalPairPayloads,
  formatItalianDateShort,
  getGCalOptionsCleanupMinDate,
  getGCalOptionsTargetCalendarId,
  isGCalOptionsWriteEnabled,
  isSafeToDeleteAsOptionOnGCal,
};

export interface OptionLifecycleSweepOptions {
  now?: Date;
  todayIso?: string;
  emailFetchImpl?: typeof fetch;
  dryRunOnly?: boolean;
}

export interface OptionLifecycleSweepReport {
  todayIso: string;
  writeEnabled: boolean;
  targetCalendarIdOverride: string | null;
  activeCrmOptions: number;
  activeGCalDeadlines: number;
  mirroredSlotsEnsured: number;
  remindersSent: number;
  remindersDeduplicated: number;
  remindersDemoSimulated: number;
  remindersSkippedNoEmail: number;
  expiredCrmClosed: number;
  expiredGCalRawSnapshotted: number;
  expiredGCalDeleted: number;
  expiredGCalDryRunSkipped: number;
  historicalCutoffProtected: number;
  confirmedOptionsConverted: number;
  blockedByHardGate: number;
  whatsappMessagesSent: 0;
  errors: string[];
}

function addDaysIsoStr(isoDate: string, days: number): string {
  const ms = Date.parse(`${isoDate.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(ms)) return isoDate.slice(0, 10);
  return new Date(ms + days * 86_400_000).toISOString().slice(0, 10);
}

function diffDaysAbs(aIso?: string | null, bIso?: string | null): number | null {
  if (!aIso || !bIso) return null;
  const aMs = Date.parse(`${aIso.slice(0, 10)}T12:00:00Z`);
  const bMs = Date.parse(`${bIso.slice(0, 10)}T12:00:00Z`);
  if (!Number.isFinite(aMs) || !Number.isFinite(bMs)) return null;
  return Math.abs(Math.round((aMs - bMs) / 86_400_000));
}

function normPhoneDigits(phone?: string | null): string {
  return String(phone || "").replace(/\D+/g, "").slice(-10);
}

function cleanNameFromDeadlineSummary(summary?: string | null): string {
  const stripped = String(summary || "")
    .replace(/^\s*scad(?:enza|\.)?\s+op[zt]ion[ei]?\b[:\s-]*/i, "")
    .replace(/\b\d{1,2}[./-]\d{1,2}[./-]\d{2,4}\b.*$/i, "")
    .replace(/(?:\bper\s+data|\bdata\s+evento|\bevento\s+del|\bevento|\bper\s+il).*$/i, "")
    .replace(/(?:\+?39[\s.-]?)?(?:3\d{2}|0\d{1,3})[\s.-]*\d{3}[\s.-]*\d{3,4}/g, "")
    .replace(/[-–·|]+$/g, "")
    .trim();
  return stripped || "Gentile Ospite";
}

function buildOptionExpiryReminderText(params: {
  clientName: string;
  targetDateIt: string;
  expiryDateIt: string;
  turno?: string;
  formula?: string;
}): string {
  const formulaLabel =
    params.formula === "sala_tufo"
      ? "Sala Tufo"
      : params.formula === "sala_bianca"
        ? "Sala Bianca"
        : params.formula === "evento_in_giardino"
          ? "Giardino"
          : "Esclusiva Villa";
  return [
    `Gentile ${params.clientName},`,
    "",
    `Le ricordiamo che la Sua opzione riservata presso La Terra degli Aranci${params.targetDateIt ? ` per la data del ${params.targetDateIt}` : ""} (${formulaLabel} · ${params.turno || "pranzo"}) scadrà domani (${params.expiryDateIt}).`,
    "",
    `Se desidera confermare definitivamente l'evento o concordare una breve proroga con la nostra Direzione, La invitiamo a contattarci rispondendo a questa email o chiamando la segreteria.`,
    "",
    `In assenza di riscontro entro la data indicata, la disponibilità in calendario tornerà automaticamente aperta per altre richieste.`,
    "",
    `Un cordiale saluto,`,
    `La Terra degli Aranci — Direzione Eventi`,
  ].join("\n");
}

function collectConfirmedQuotes(quotes: any[], gcalEvents: GoogleCalendarEvent[]): any[] {
  const out: any[] = [];
  for (const q of quotes || []) {
    if (!q || !q.data_evento) continue;
    const st = String(q.status || "").toLowerCase();
    const fase = String(q.fase_contratto || "").toLowerCase();
    if (st === "scaduto" || st === "rilasciato" || st === "annullato") continue;
    if (
      st === "firmato" ||
      st === "controfirmato" ||
      st === "confermato" ||
      fase === "firmato" ||
      q.is_unpaid_confirmation === true ||
      isConfirmedRealEvent(q, st === "firmato")
    ) {
      out.push(q);
    }
  }
  for (const ev of gcalEvents || []) {
    if (!ev || !ev.start) continue;
    if (isOptionDeadlineRecord(ev)) continue;
    if (/^\s*OPZIONE\b/i.test(String(ev.summary || ""))) continue;
    if (ev.event_kind === "evento" || ev.is_verbal_confirmation || ev.is_unpaid_confirmation) {
      out.push({
        id: ev.id,
        client_id: ev.client_id,
        data_evento: String(ev.start).slice(0, 10),
        summary: ev.summary,
        gcal_raw_summary: ev.summary,
        is_verbal_confirmation: ev.is_verbal_confirmation,
        is_unpaid_confirmation: ev.is_unpaid_confirmation,
      });
    }
  }
  return out;
}

function findMatchingClientForGCalEvent(ev: GoogleCalendarEvent, clients: any[]): any | null {
  if (ev.client_id) {
    const byId = clients.find((c) => c && c.id === ev.client_id);
    if (byId) return byId;
  }
  const evEmail = String(ev.client_email || "").trim().toLowerCase();
  if (evEmail) {
    const byEmail = clients.find((c) => String(c?.email || "").trim().toLowerCase() === evEmail);
    if (byEmail) return byEmail;
  }
  const evPhone = normPhoneDigits(ev.client_telefono);
  if (evPhone.length >= 7) {
    const byPhone = clients.find((c) => normPhoneDigits(c?.telefono) === evPhone);
    if (byPhone) return byPhone;
  }
  return null;
}

/**
 * Esegue lo sweep giornaliero delle opzioni (CRM + scadenze lette da Google Calendar):
 * 1) Garantisce la doppia presenza (Scadenza + Data Evento in Viola, senza '?')
 * 2) Invia promemoria email -1gg al cliente via AWS SES (dedupKey legato alla scadenza, riarmato su proroga)
 * 3) Salva snapshot storico nella Scheda Cliente prima di chiudere opzioni scadute/confermate
 * 4) Esegue DELETE su GCal SOLO con GCAL_OPTIONS_WRITE_ENABLED=1 + Hard Gate (`isSafeToDeleteAsOptionOnGCal`)
 */
export async function runOptionLifecycleSweep(
  options?: OptionLifecycleSweepOptions
): Promise<OptionLifecycleSweepReport> {
  const nowDate = options?.now || new Date();
  const todayIso = String(options?.todayIso || nowDate.toISOString().slice(0, 10)).slice(0, 10);
  const tomorrowIso = addDaysIsoStr(todayIso, 1);
  const writeEnabled = !options?.dryRunOnly && isGCalOptionsWriteEnabled();
  const targetOverride = String(process.env.GCAL_OPTIONS_TARGET_CALENDAR_ID || "").trim() || null;

  const report: OptionLifecycleSweepReport = {
    todayIso,
    writeEnabled,
    targetCalendarIdOverride: targetOverride,
    activeCrmOptions: 0,
    activeGCalDeadlines: 0,
    mirroredSlotsEnsured: 0,
    remindersSent: 0,
    remindersDeduplicated: 0,
    remindersDemoSimulated: 0,
    remindersSkippedNoEmail: 0,
    expiredCrmClosed: 0,
    expiredGCalRawSnapshotted: 0,
    expiredGCalDeleted: 0,
    expiredGCalDryRunSkipped: 0,
    historicalCutoffProtected: 0,
    confirmedOptionsConverted: 0,
    blockedByHardGate: 0,
    whatsappMessagesSent: 0,
    errors: [],
  };

  // Idrata sempre lo snapshot cifrato R2 su istanze serverless cold prima di leggere opzioni CRM o persistere
  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const store = getStore();
  const cloudState = await getGCalSyncStateCloud();
  const clientsById = new Map<string, any>();
  for (const c of Array.isArray(store.clients) ? store.clients : []) {
    if (c?.id) clientsById.set(String(c.id), c);
  }
  for (const c of Array.isArray(cloudState.clients) ? cloudState.clients : []) {
    if (c?.id) clientsById.set(String(c.id), c);
  }
  const clients = Array.from(clientsById.values());
  const quotes = Array.isArray(store.quotes) ? store.quotes : [];
  const gcalEvents = Array.isArray(cloudState.events) ? cloudState.events : [];
  const syncLinks = cloudState.syncLinks || {};
  const confirmedPool = collectConfirmedQuotes(quotes, gcalEvents);

  const handledGCalEventIds = new Set<string>();
  const changedQuoteIds = new Set<string>();
  let storeChanged = false;

  // FASE A — Opzioni rapide gestite nel CRM
  const crmOptions = getQuickCalendarOptionsLocal();
  for (const opt of crmOptions) {
    const deadlineLink = syncLinks[`option_deadline:${opt.quoteId}`];
    const slotLink = syncLinks[`option_slot:${opt.quoteId}`];
    if (deadlineLink?.gcalEventId) handledGCalEventIds.add(deadlineLink.gcalEventId);
    if (slotLink?.gcalEventId) handledGCalEventIds.add(slotLink.gcalEventId);

    const expiryIso = String(opt.scadenza || "").slice(0, 10);
    const targetIso = String(opt.data_evento || "").slice(0, 10);
    const client = opt.clientId ? clients.find((c) => c && c.id === opt.clientId) : undefined;
    const recipientEmail = String(opt.email || client?.email || "").trim().toLowerCase();
    const isDemo = isDemoEntity({
      id: opt.quoteId,
      client_id: opt.clientId,
      nome: opt.nome,
      email: recipientEmail,
    });

    // A.1) Opzione già confermata da un contratto o da evento reale per lo stesso cliente/data
    const explicitConversion = quotes.find(
      (q: any) =>
        q &&
        q.id !== opt.quoteId &&
        (String(q.opzione_convertita_id || "") === opt.quoteId ||
          String(q.opzione_da_convertire_id || "") === opt.quoteId)
    );
    const confirmedMatch =
      explicitConversion ||
      (slotLink?.promotedToRealEvent ? { id: slotLink.gcalEventId || opt.quoteId } : undefined) ||
      confirmedPool.find((cq: any) => {
        if (opt.clientId && cq?.client_id && cq.client_id !== opt.clientId) return false;
        if (!opt.clientId && !cq?.client_id) return false;
        const d = diffDaysAbs(String(cq.data_evento || ""), targetIso);
        return d !== null && d <= 14;
      });

    if (confirmedMatch) {
      if (markQuickOptionConvertedLocal(opt.quoteId, String(confirmedMatch.id || opt.quoteId))) {
        storeChanged = true;
        changedQuoteIds.add(opt.quoteId);
        report.confirmedOptionsConverted++;
      }
      if (!isDemo && writeEnabled) {
        const typesToClean: Array<"option_deadline" | "option_slot" | "option"> = slotLink?.promotedToRealEvent
          ? ["option_deadline", "option"]
          : ["option_deadline", "option_slot", "option"];
        for (const entityType of typesToClean) {
          const del = await deleteEntityFromGCal(entityType, opt.quoteId, {
            reason: "confirmed",
            todayIso,
          });
          if (del.deleted) report.expiredGCalDeleted++;
          if (del.blockedReason) report.blockedByHardGate++;
        }
      }
      continue;
    }

    // A.2) Opzione scaduta (mattina successiva alla data di scadenza: expiryIso < todayIso)
    if (expiryIso && expiryIso < todayIso) {
      // Prima blindiamo lo storico nel CRM (mai perdere la traccia del percorso cliente)
      if (markQuickOptionExpiredLocal(opt.quoteId)) {
        storeChanged = true;
        changedQuoteIds.add(opt.quoteId);
        report.expiredCrmClosed++;
      }
      if (!isDemo) {
        if (writeEnabled) {
          for (const entityType of ["option_deadline", "option_slot", "option"] as const) {
            const del = await deleteEntityFromGCal(entityType, opt.quoteId, {
              reason: "expired",
              todayIso,
            });
            if (del.deleted) report.expiredGCalDeleted++;
            if (del.blockedReason) report.blockedByHardGate++;
          }
        } else if (deadlineLink?.gcalEventId || slotLink?.gcalEventId) {
          report.expiredGCalDryRunSkipped++;
        }
      }
      continue;
    }

    // A.3) Opzione attiva
    report.activeCrmOptions++;

    if (!isDemo && writeEnabled && (!deadlineLink?.gcalEventId || !slotLink?.gcalEventId)) {
      const { deadlinePayload, slotPayload } = buildOptionGCalPairPayloads({
        optionId: opt.quoteId,
        clientName: opt.nome,
        telefono: opt.telefono,
        email: recipientEmail,
        targetEventDate: targetIso,
        expiryDate: expiryIso,
        turno: opt.turno,
        formula: opt.formula,
        note: opt.note,
      });
      if (!deadlineLink?.gcalEventId) {
        const resA = await upsertGCalEntityEvent({ ...deadlinePayload, useOptionsWriteFlag: true });
        if (resA.synced) report.mirroredSlotsEnsured++;
      }
      if (!slotLink?.gcalEventId) {
        const resB = await upsertGCalEntityEvent({ ...slotPayload, useOptionsWriteFlag: true });
        if (resB.synced) report.mirroredSlotsEnsured++;
      }
    }

    // A.4) Promemoria automatico -1 giorno al cliente tramite AWS SES (chiave tied a expiryIso)
    if (expiryIso === tomorrowIso) {
      if (!recipientEmail) {
        report.remindersSkippedNoEmail++;
      } else {
        const dedupKey = `option_reminder_1gg:${opt.quoteId}:${expiryIso}`;
        const emailRes = await sendSesEmail({
          to: recipientEmail,
          recipientName: opt.nome,
          subject: `Promemoria opzione La Terra degli Aranci — data ${formatItalianDateShort(targetIso) || targetIso} in scadenza domani`,
          text: buildOptionExpiryReminderText({
            clientName: opt.nome,
            targetDateIt: formatItalianDateShort(targetIso) || targetIso,
            expiryDateIt: formatItalianDateShort(expiryIso) || expiryIso,
            turno: opt.turno,
            formula: opt.formula,
          }),
          templateKey: "option_reminder_1gg",
          quoteId: opt.quoteId,
          clientId: opt.clientId,
          isDemo,
          dedupKey,
          actor: "Option Lifecycle Sweep",
          fetchImpl: options?.emailFetchImpl,
        });
        if (emailRes.simulatedDemo) report.remindersDemoSimulated++;
        else if (emailRes.deduplicated) report.remindersDeduplicated++;
        else if (emailRes.success) report.remindersSent++;
        else if (emailRes.error) report.errors.push(emailRes.error);
      }
    }
  }

  // FASE B — Scadenze grezze scritte manualmente da Roberto su Google Calendar ("Scadenza opzione ...")
  for (const ev of gcalEvents) {
    if (!ev || !isOptionDeadlineRecord(ev)) continue;
    const rawGcalId = String(ev.gcal_id || "").trim();
    if (rawGcalId && handledGCalEventIds.has(rawGcalId)) continue;
    if (ev.tda_entity_type === ("option_deadline" as any)) continue;

    const expiryIso = String(ev.start || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryIso)) continue;

    const targetIso = extractTargetDateFromDeadlineSummary(ev.summary, expiryIso);
    const client = findMatchingClientForGCalEvent(ev, clients);
    const clientName =
      [ev.client_nome || client?.nome, ev.client_cognome || client?.cognome]
        .filter(Boolean)
        .join(" ")
        .trim() || cleanNameFromDeadlineSummary(ev.summary);
    const recipientEmail = String(ev.client_email || client?.email || "").trim().toLowerCase();
    const isDemo = isDemoEntity({
      id: ev.id,
      client_id: client?.id,
      summary: ev.summary,
      email: recipientEmail,
    });
    const optionKey = `raw_${rawGcalId || ev.id}`;
    const snapshotId = `gcal-opt-hist-${String(rawGcalId || ev.id).replace(/[^a-zA-Z0-9_-]/g, "")}`;

    const confirmedForClient = confirmedPool.filter((cq: any) => {
      if (client?.id && cq?.client_id) return cq.client_id === client.id;
      return false;
    });
    const classification = classifyClientOptionQuote(
      {
        summary: ev.summary,
        gcal_raw_summary: ev.summary,
        start: ev.start,
        data_evento: expiryIso,
      },
      confirmedForClient,
      todayIso
    );

    const rawSlotLink = syncLinks[`option_slot:${optionKey}`];
    if (classification.outcome === "confirmed" || rawSlotLink?.promotedToRealEvent) {
      // Prima snapshot storico CRM, poi eventuale pulizia GCal con Hard Gate reason='confirmed'
      if (
        saveExpiredOptionHistorySnapshotLocal({
          snapshotId,
          clientId: client?.id,
          clientName,
          targetEventDate: classification.linkedEventDate || targetIso || expiryIso,
          expiryDate: expiryIso,
          summary: ev.summary,
          outcome: "opzione_convertita",
        })
      ) {
        storeChanged = true;
        changedQuoteIds.add(snapshotId);
        report.expiredGCalRawSnapshotted++;
      }
      report.confirmedOptionsConverted++;
      if (!isDemo && writeEnabled && rawGcalId) {
        const delRaw = await deleteRawGCalOptionDeadlineIfSafe({
          calendarId: ev.calendar_id || "primary",
          gcalEventId: rawGcalId,
          reason: "confirmed",
          todayIso,
        });
        if (delRaw.deleted) report.expiredGCalDeleted++;
        if (delRaw.blockedReason) report.blockedByHardGate++;
        if (!rawSlotLink?.promotedToRealEvent) {
          const delSlot = await deleteEntityFromGCal("option_slot", optionKey, {
            reason: "confirmed",
            todayIso,
          });
          if (delSlot.deleted) report.expiredGCalDeleted++;
          if (delSlot.blockedReason) report.blockedByHardGate++;
        }
      }
      continue;
    }

    if (expiryIso < todayIso) {
      // Prima salva snapshot storico nel CRM (idempotente), poi eventualmente rimuovi su GCal via Hard Gate
      if (
        saveExpiredOptionHistorySnapshotLocal({
          snapshotId,
          clientId: client?.id,
          clientName,
          targetEventDate: targetIso || expiryIso,
          expiryDate: expiryIso,
          summary: ev.summary,
          outcome: "scaduto",
        })
      ) {
        storeChanged = true;
        changedQuoteIds.add(snapshotId);
        report.expiredGCalRawSnapshotted++;
      }

      if (!isDemo && rawGcalId) {
        const minCleanupDate = getGCalOptionsCleanupMinDate();
        if (expiryIso < minCleanupDate) {
          report.historicalCutoffProtected++;
          logActivity({
            category: "EVENTI",
            actor: "Option Lifecycle Cutoff Guard",
            action: "GCAL_OPTION_HISTORICAL_CUTOFF_PROTECTED",
            message: `Scadenza storica ${expiryIso} < cutoff ${minCleanupDate} salvata in CRM ma preservata su Google Calendar (${rawGcalId})`,
            metadata: { rawGcalId, expiryIso, minCleanupDate, snapshotId },
          });
        } else if (writeEnabled) {
          const delRaw = await deleteRawGCalOptionDeadlineIfSafe({
            calendarId: ev.calendar_id || "primary",
            gcalEventId: rawGcalId,
            reason: "expired",
            todayIso,
          });
          if (delRaw.deleted) report.expiredGCalDeleted++;
          if (delRaw.blockedReason) report.blockedByHardGate++;
          const delSlot = await deleteEntityFromGCal("option_slot", optionKey, {
            reason: "expired",
            todayIso,
          });
          if (delSlot.deleted) report.expiredGCalDeleted++;
          if (delSlot.blockedReason) {
            report.blockedByHardGate++;
            // Se l'Hard Gate ha protetto lo slot perché Roberto l'ha rinominato in evento confermato (incluso prefisso '?'),
            // aggiorna lo snapshot CRM da 'scaduto' a 'opzione_convertita'
            if (
              delSlot.blockedReason === "protected_real_event_title" ||
              delSlot.blockedReason === "managed_event_renamed_protected" ||
              delSlot.blockedReason === "question_mark_confirmed_event_protected"
            ) {
              saveExpiredOptionHistorySnapshotLocal({
                snapshotId,
                clientId: client?.id,
                clientName,
                targetEventDate: targetIso || expiryIso,
                expiryDate: expiryIso,
                summary: ev.summary,
                outcome: "opzione_convertita",
              });
              storeChanged = true;
              changedQuoteIds.add(snapshotId);
            }
          }
        } else {
          report.expiredGCalDryRunSkipped++;
        }
      }
      continue;
    }

    // Scadenza GCal ancora attiva
    report.activeGCalDeadlines++;

    if (targetIso && !isDemo && writeEnabled) {
      const mappedFormula =
        ev.location === "giardino"
          ? "evento_in_giardino"
          : ev.location === "sala_bianca" || ev.location === "sala_tufo"
            ? ev.location
            : "esclusiva";
      const { slotPayload } = buildOptionGCalPairPayloads({
        optionId: optionKey,
        clientName,
        telefono: ev.client_telefono || client?.telefono,
        email: recipientEmail,
        targetEventDate: targetIso,
        expiryDate: expiryIso,
        formula: mappedFormula,
      });
      if (!rawSlotLink?.gcalEventId && !rawSlotLink?.promotedToRealEvent) {
        const resSlot = await upsertGCalEntityEvent({
          ...slotPayload,
          targetCalendarIdOverride: ev.calendar_id,
          useOptionsWriteFlag: true,
        });
        if (resSlot.synced) report.mirroredSlotsEnsured++;
      }
    }

    if (expiryIso === tomorrowIso) {
      if (!recipientEmail) {
        report.remindersSkippedNoEmail++;
      } else {
        const dedupKey = `option_reminder_1gg:${optionKey}:${expiryIso}`;
        const emailRes = await sendSesEmail({
          to: recipientEmail,
          recipientName: clientName,
          subject: `Promemoria opzione La Terra degli Aranci — data ${formatItalianDateShort(targetIso || expiryIso) || expiryIso} in scadenza domani`,
          text: buildOptionExpiryReminderText({
            clientName,
            targetDateIt: formatItalianDateShort(targetIso || expiryIso) || expiryIso,
            expiryDateIt: formatItalianDateShort(expiryIso) || expiryIso,
          }),
          templateKey: "option_reminder_1gg",
          quoteId: snapshotId,
          clientId: client?.id,
          isDemo,
          dedupKey,
          actor: "Option Lifecycle Sweep",
          fetchImpl: options?.emailFetchImpl,
        });
        if (emailRes.simulatedDemo) report.remindersDemoSimulated++;
        else if (emailRes.deduplicated) report.remindersDeduplicated++;
        else if (emailRes.success) report.remindersSent++;
        else if (emailRes.error) report.errors.push(emailRes.error);
      }
    }
  }

  if (storeChanged) {
    // Scrive su R2 senza mai sovrascrivere in blocco clients/appointments/payments su Supabase con snapshot R2 stantii;
    // aggiorna su Supabase SOLO i record quote/snapshot effettivamente modificati dallo sweep!
    const latestStore = getStore();
    const changedRealQuotes = (latestStore.quotes || []).filter(
      (q: any) => q?.id && changedQuoteIds.has(String(q.id)) && !isDemoEntity(q)
    );
    await Promise.all([
      persistStoreToCloud(undefined, { skipSupabase: true }).catch(() => undefined),
      changedRealQuotes.length > 0
        ? upsertQuotesToSupabase(changedRealQuotes).catch(() => undefined)
        : Promise.resolve(),
    ]);
  }

  logActivity({
    category: "EVENTI",
    actor: "Option Lifecycle Engine",
    action: "OPTION_LIFECYCLE_SWEEP",
    message: `Sweep opzioni ${todayIso}: attive CRM=${report.activeCrmOptions}, GCal=${report.activeGCalDeadlines}, email -1gg=${report.remindersSent}, chiuse CRM=${report.expiredCrmClosed}, snapshot GCal=${report.expiredGCalRawSnapshotted}, Hard Gate blocchi=${report.blockedByHardGate}`,
    metadata: { ...report },
  });

  return report;
}
