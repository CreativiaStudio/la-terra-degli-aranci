"use server";

import { revalidatePath } from "next/cache";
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
  mutateGCalSyncStateCloud,
} from "@/lib/gcalCloudStore";
import { getStore } from "@/lib/localDb";

export async function syncGCalLiveAction() {
  const result = await syncGoogleCalendarLive({ force: true });
  revalidatePath("/admin/calendario");
  revalidatePath("/admin/clienti");
  revalidatePath("/admin/crm");
  return result;
}

export async function disconnectGCalAction() {
  try {
    await stopGCalWatchChannels();
  } catch {
    // Non bloccante se la sessione Google è già scaduta
  }
  await clearGCalAuthCloud();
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
  const result = associateGCalEventToClient(eventId, clientData);
  if (result.success && result.event) {
    const store = getStore();
    const matchedClient = (store.clients || []).find((c) => c?.id === result.clientId);
    await mutateGCalSyncStateCloud((state) => {
      const idx = state.events.findIndex(
        (e) => e.id === eventId || e.gcal_id === eventId || e.id === result.event?.id
      );
      if (idx >= 0) {
        state.events[idx] = result.event!;
      } else {
        state.events.push(result.event!);
      }
      if (matchedClient) {
        const cIdx = state.clients.findIndex((c) => c?.id === matchedClient.id);
        if (cIdx >= 0) state.clients[cIdx] = matchedClient;
        else state.clients.push(matchedClient);
      }
    }).catch(() => undefined);
  }
  revalidatePath("/admin/calendario");
  revalidatePath("/admin/clienti");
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
  await mutateGCalSyncStateCloud((state) => {
    state.anomalies = (state.anomalies || []).map((a) =>
      a.id === anomalyId ? { ...a, dismissed: true } : a
    );
  });
  revalidatePath("/admin/calendario");
  return { success: true };
}
