"use server";

import { revalidatePath } from "next/cache";
import { logActivity, logError } from "@/lib/blackbox";
import {
  getOrSeedGCalEvents,
  associateGCalEventToClient,
  syncGoogleCalendarLive,
  pushAdminManualGCalEvent,
  deleteGCalEventById,
  stopGCalWatchChannels,
  ParsedGCalEventInput,
} from "@/lib/calendarSyncEngine";
import {
  clearGCalAuthCloud,
  getGCalSyncStateCloud,
  mutateGCalSyncStateCloud,
  patchGCalStateMirrorLocalAndR2,
} from "@/lib/gcalCloudStore";
import { getStore, saveGoogleCalendarEventsLocal } from "@/lib/localDb";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { invalidateDataCache } from "@/lib/dataHelper";
import { invalidateGCalProjectionCache } from "@/lib/gcalProjection";
import {
  getGCalEventByIdFromSupabase,
  isSupabasePrimaryEnabled,
  readManualEventOverridesFromSupabase,
  readMetaPayloadFromSupabase,
  saveManualEventOverridesToSupabase,
  updateGCalEventFieldsInSupabase,
  upsertClientsToSupabase,
  writeMetaPayloadToSupabase,
} from "@/lib/supabaseDb";

export async function syncGCalLiveAction(options?: { fullSync?: boolean; timeMinOverride?: string }) {
  const result = await syncGoogleCalendarLive({
    force: true,
    fullSync: Boolean(options?.fullSync),
    timeMinOverride: options?.timeMinOverride,
  });
  if (!result.success) {
    logError("EVENTI", "Direzione Roberto", "GCAL_SYNC_MANUALE_ERRORE", new Error(result.error || "Sync manuale fallita"));
  }
  invalidateDataCache();
  invalidateGCalProjectionCache();
  revalidatePath("/admin");
  revalidatePath("/admin/calendario");
  revalidatePath("/admin/clienti");
  revalidatePath("/admin/crm");
  revalidatePath("/admin/eventi");
  revalidatePath("/admin/statistiche");
  return result;
}

export async function disconnectGCalAction() {
  try {
    await stopGCalWatchChannels();
  } catch {
    // Non bloccante se la sessione Google è già scaduta
  }
  await clearGCalAuthCloud();
  logActivity({
    level: "WARN",
    category: "SISTEMA",
    actor: "Direzione Roberto",
    action: "GCAL_DISCONNESSIONE",
    message: "Account Google Calendar scollegato dal gestionale",
  });
  revalidatePath("/admin/calendario");
  return { success: true };
}

export async function syncGCalAction() {
  const events = getOrSeedGCalEvents();
  revalidatePath("/admin/calendario");
  return { success: true, count: events.length, events };
}

export async function associateGCalAction(
  eventId: string,
  clientData: {
    nome: string;
    cognome: string;
    email: string;
    telefono: string;
    note?: string;
  }
) {
  const sbPrimary = isSupabasePrimaryEnabled();
  await hydrateStoreFromCloud({ scopes: sbPrimary ? ["r2"] : undefined }).catch(() => undefined);
  let result = associateGCalEventToClient(eventId, clientData);
  if (!result.success) {
    if (sbPrimary) {
      const singleEv = await getGCalEventByIdFromSupabase(eventId).catch(() => null);
      if (singleEv) {
        const existingLocal = getOrSeedGCalEvents();
        saveGoogleCalendarEventsLocal([
          ...existingLocal.filter((e) => e.id !== singleEv.id && e.gcal_id !== singleEv.gcal_id),
          singleEv,
        ]);
        result = associateGCalEventToClient(eventId, clientData);
      }
    }
    if (!result.success) {
      const cloudState = await getGCalSyncStateCloud().catch(() => null);
      if (cloudState?.events?.length) {
        saveGoogleCalendarEventsLocal(cloudState.events);
        result = associateGCalEventToClient(eventId, clientData);
      }
    }
  }
  if (result.success && result.event) {
    const store = getStore();
    const matchedClient =
      result.client || (store.clients || []).find((c) => c?.id === result.clientId);
    const gid = String(result.event.gcal_id || eventId || "").replace(/^gcal-(?:ev-)?/i, "");
    const overrideKey = gid ? `gcal-ev-${gid}` : eventId;

    if (sbPrimary) {
      if (matchedClient) {
        await upsertClientsToSupabase([matchedClient]).catch(() => undefined);
      }
      if (gid && result.clientId) {
        await updateGCalEventFieldsInSupabase(gid, {
          client_id: result.clientId,
          client_nome: result.event.client_nome,
          client_cognome: result.event.client_cognome || null,
          client_email: result.event.client_email || null,
          client_telefono: result.event.client_telefono || null,
          has_incomplete_data: false,
        }).catch(() => undefined);

        const sbOverrides = (await readManualEventOverridesFromSupabase().catch(() => null)) || {};
        sbOverrides[overrideKey] = {
          ...(sbOverrides[overrideKey] || {}),
          entityId: overrideKey,
          gcalId: gid,
          clientId: result.clientId,
          updatedAt: new Date().toISOString(),
          updatedBy: "Direzione TDA (Associa Calendario)",
        };
        await saveManualEventOverridesToSupabase(sbOverrides).catch(() => undefined);
      }
      await patchGCalStateMirrorLocalAndR2({
        upsertedEvents: [result.event],
        upsertedClients: matchedClient ? [matchedClient] : [],
        deletedGcalIds: [],
      }).catch(() => undefined);
    } else {
      await mutateGCalSyncStateCloud((state) => {
        const idx = state.events.findIndex(
          (e) =>
            e.id === eventId ||
            e.gcal_id === eventId ||
            e.gcal_id === gid ||
            e.id === result.event?.id
        );
        if (idx >= 0) {
          state.events[idx] = result.event!;
        } else {
          state.events.push(result.event!);
        }
        if (matchedClient) {
          const cIdx = state.clients.findIndex((c) => c?.id === matchedClient.id);
          if (cIdx >= 0) state.clients[cIdx] = { ...state.clients[cIdx], ...matchedClient };
          else state.clients.push(matchedClient);
        }
        if (result.clientId) {
          state.manualOverrides = {
            ...(state.manualOverrides || {}),
            [overrideKey]: {
              ...(state.manualOverrides?.[overrideKey] || {}),
              entityId: overrideKey,
              gcalId: gid || undefined,
              clientId: result.clientId,
              updatedAt: new Date().toISOString(),
              updatedBy: "Direzione TDA (Associa Calendario)",
            },
          };
        }
      }).catch(() => undefined);
    }

    invalidateDataCache();
    invalidateGCalProjectionCache();
    logActivity({
      category: "CLIENTI",
      actor: "Direzione TDA",
      action: "GCAL_ASSOCIAZIONE_CLIENTE",
      message: `Evento Google Calendar associato al profilo ${clientData.nome} ${clientData.cognome}`.trim(),
      metadata: { eventId, clientId: result.clientId },
    });
  } else if (!result.success) {
    logError(
      "CLIENTI",
      "Direzione TDA",
      "GCAL_ASSOCIAZIONE_ERRORE",
      new Error((result as any).error || "Associazione GCal non riuscita"),
      { eventId }
    );
  }
  revalidatePath("/admin/calendario");
  revalidatePath("/admin/clienti");
  revalidatePath("/admin/eventi");
  revalidatePath("/admin");
  return result;
}

export async function addGCalEventAction(input: ParsedGCalEventInput) {
  const event = await pushAdminManualGCalEvent(input);
  revalidatePath("/admin/calendario");
  return { success: true, event };
}

export async function deleteGCalEventAction(eventId: string) {
  await deleteGCalEventById(eventId);
  revalidatePath("/admin/calendario");
  return { success: true };
}

export async function dismissGCalAnomalyAction(anomalyId: string) {
  if (isSupabasePrimaryEnabled()) {
    const existing = (await readMetaPayloadFromSupabase<any[]>("anomalies").catch(() => null)) || [];
    const nextAnomalies = existing.map((a) => (a?.id === anomalyId ? { ...a, dismissed: true } : a));
    await writeMetaPayloadToSupabase("anomalies", nextAnomalies).catch(() => undefined);
    await patchGCalStateMirrorLocalAndR2({
      upsertedEvents: [],
      upsertedClients: [],
      deletedGcalIds: [],
      anomalies: nextAnomalies,
    }).catch(() => undefined);
  } else {
    await mutateGCalSyncStateCloud((state) => {
      state.anomalies = (state.anomalies || []).map((a) =>
        a.id === anomalyId ? { ...a, dismissed: true } : a
      );
    });
  }
  revalidatePath("/admin/calendario");
  return { success: true };
}
