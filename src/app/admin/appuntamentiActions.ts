"use server";

import { revalidatePath } from "next/cache";
import { logActivity as logBlackboxAction } from "@/lib/blackbox";
import {
  createAppointmentLocal,
  updateAppointmentLocal,
  updateAppointmentStatusLocal,
  deleteAppointmentLocal,
  getAppointmentLocal,
  type Appointment,
} from "@/lib/localDb";
import {
  pushAppointmentToGCal,
  deleteEntityFromGCal,
} from "@/lib/calendarSyncEngine";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";

/** Stati ammessi per un appuntamento. */
const VALID_STATES: Appointment["stato"][] = [
  "da_confermare",
  "confermato",
  "effettuato",
  "annullato",
];

type AppointmentInput = Partial<Record<keyof Appointment, unknown>>;

/** Converte una FormData in un oggetto semplice tipizzato per createAppointmentLocal. */
function formDataToInput(formData: FormData): AppointmentInput {
  const input: AppointmentInput = {};
  formData.forEach((value, key) => {
    if (typeof value === "string") input[key as keyof Appointment] = value;
  });
  return input;
}

function normalizeInput(raw: AppointmentInput): Partial<Appointment> {
  const str = (v: unknown): string | undefined => {
    const s = String(v ?? "").trim();
    return s || undefined;
  };
  const ospitiNum = Number(raw.ospitiPrevisti);

  return {
    tipo: raw.tipo === "privato" ? "privato" : "wedding",
    nome: str(raw.nome) || "",
    cognome: str(raw.cognome),
    partnerNome: str(raw.partnerNome),
    partnerCognome: str(raw.partnerCognome),
    telefono: str(raw.telefono) || "",
    email: str(raw.email),
    dataOra: str(raw.dataOra) || (str(raw.dataAppuntamento) && str(raw.orarioAppuntamento) ? `${raw.dataAppuntamento}T${raw.orarioAppuntamento}` : str(raw.dataAppuntamento) || ""),
    dataAppuntamento: str(raw.dataAppuntamento) || "",
    orarioAppuntamento: str(raw.orarioAppuntamento) || "",
    dataEventoPresunta: str(raw.dataEventoPresunta),
    interesse: (typeof raw.interesse === "string" ? raw.interesse : "da_definire") as Appointment["interesse"],
    ospitiPrevisti: Number.isFinite(ospitiNum) && ospitiNum > 0 ? ospitiNum : undefined,
    canale: (typeof raw.canale === "string" ? raw.canale : "telefono") as Appointment["canale"],
    stato: (typeof raw.stato === "string" && VALID_STATES.includes(raw.stato as Appointment["stato"])
      ? (raw.stato as Appointment["stato"])
      : "da_confermare"),
    note: str(raw.note),
  };
}

/**
 * Crea un nuovo appuntamento / visita in tenuta.
 * Accetta sia un oggetto payload sia una FormData.
 */
export async function createAppointmentAction(
  input: AppointmentInput | FormData
): Promise<{ success: true; appointment: Appointment } | { success: false; error: string }> {
  try {
    const raw = input instanceof FormData ? formDataToInput(input) : input;
    const data = normalizeInput(raw || {});

    if (!data.nome) {
      return { success: false, error: "Inserisci il nome del referente o degli sposi." };
    }
    if (!data.telefono) {
      return { success: false, error: "Il numero di telefono è obbligatorio." };
    }
    if (!data.dataAppuntamento) {
      return { success: false, error: "Seleziona la data dell'appuntamento." };
    }
    if (data.email && !/^\S+@\S+\.\S+$/.test(data.email)) {
      return { success: false, error: "L'indirizzo email non è valido." };
    }

    await hydrateStoreFromCloud();
    const appointment = createAppointmentLocal(data);
    await persistStoreToCloud();
    await pushAppointmentToGCal(appointment).catch(() => undefined);

    const intestatario = [appointment.nome, appointment.cognome].filter(Boolean).join(" ").trim();
    logBlackboxAction({
      category: "LEAD_VISITA",
      actor: "Segreteria TDA",
      action: "APPUNTAMENTO_CREATO",
      message: `Nuovo appuntamento per ${intestatario || "cliente"} — ${appointment.tipo === "wedding" ? "Wedding" : "Evento privato"} del ${appointment.dataAppuntamento} ${appointment.orarioAppuntamento}`,
      metadata: {
        id: appointment.id,
        tipo: appointment.tipo,
        telefono: appointment.telefono,
        canale: appointment.canale,
        interesse: appointment.interesse,
        stato: appointment.stato,
      },
    });

    revalidatePath("/admin");

    return { success: true, appointment };
  } catch (error) {
    console.error("Errore createAppointmentAction:", error);
    logBlackboxAction({ level: "ERROR", category: "LEAD_VISITA", actor: "Segreteria TDA", action: "APPUNTAMENTO_CREATO_ERRORE", message: error instanceof Error ? error.message : String(error) });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Errore durante il salvataggio dell'appuntamento.",
    };
  }
}

/** Aggiorna lo stato di un appuntamento (conferma / effettuato / annulla). */
export async function updateAppointmentStatusAction(
  id: string,
  stato: Appointment["stato"]
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!id) return { success: false, error: "Appuntamento non valido." };
    if (!VALID_STATES.includes(stato)) {
      return { success: false, error: "Stato non riconosciuto." };
    }

    await hydrateStoreFromCloud();
    const updated = updateAppointmentStatusLocal(id, stato);
    if (!updated) return { success: false, error: "Appuntamento non trovato." };
    await persistStoreToCloud();

    const refreshed = getAppointmentLocal(id);
    if (refreshed) {
      await pushAppointmentToGCal(refreshed).catch(() => undefined);
    } else if (stato === "annullato") {
      await deleteEntityFromGCal("appointment", id).catch(() => undefined);
    }

    logBlackboxAction({
      category: "LEAD_VISITA",
      actor: "Segreteria TDA",
      action: "APPUNTAMENTO_STATO_AGGIORNATO",
      message: `Appuntamento ${id.slice(0, 12)} aggiornato a "${stato}"`,
      metadata: { id, stato },
    });

    revalidatePath("/admin");
    return { success: true };
  } catch (error) {
    console.error("Errore updateAppointmentStatusAction:", error);
    logBlackboxAction({ level: "ERROR", category: "LEAD_VISITA", actor: "Segreteria TDA", action: "APPUNTAMENTO_STATO_ERRORE", message: error instanceof Error ? error.message : String(error), metadata: { id, stato } });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Errore durante l'aggiornamento dello stato.",
    };
  }
}

/**
 * Aggiorna integralmente i dati di un appuntamento (data, orario, stato, tipo,
 * contatti, interesse, ospiti e note). Usata dalla card di /admin.
 */
export async function updateAppointmentAction(
  id: string,
  input: Partial<Appointment>
): Promise<{ success: boolean; appointment?: Appointment; error?: string }> {
  try {
    if (!id) return { success: false, error: "Appuntamento non valido." };

    await hydrateStoreFromCloud();
    const updated = updateAppointmentLocal(id, input);
    if (!updated) return { success: false, error: "Appuntamento non trovato." };
    await persistStoreToCloud();

    await pushAppointmentToGCal(updated).catch(() => undefined);

    const intestatario = [updated.nome, updated.cognome].filter(Boolean).join(" ").trim();
    logBlackboxAction({
      category: "LEAD_VISITA",
      actor: "Segreteria TDA",
      action: "APPUNTAMENTO_MODIFICATO",
      message: `Appuntamento di ${intestatario || "cliente"} modificato — ${updated.dataAppuntamento} ${updated.orarioAppuntamento} (${updated.stato})`,
      metadata: {
        id,
        tipo: updated.tipo,
        stato: updated.stato,
        data: updated.dataAppuntamento,
        orario: updated.orarioAppuntamento,
        telefono: updated.telefono,
      },
    });

    revalidatePath("/admin");
    revalidatePath("/segreteria");
    return { success: true, appointment: updated };
  } catch (error) {
    console.error("Errore updateAppointmentAction:", error);
    logBlackboxAction({ level: "ERROR", category: "LEAD_VISITA", actor: "Segreteria TDA", action: "APPUNTAMENTO_MODIFICA_ERRORE", message: error instanceof Error ? error.message : String(error), metadata: { id } });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Errore durante la modifica dell'appuntamento.",
    };
  }
}

/** Elimina definitivamente un appuntamento. */
export async function deleteAppointmentAction(id: string): Promise<{ success: boolean; error?: string }> {
  try {
    if (!id) return { success: false, error: "Appuntamento non valido." };

    await hydrateStoreFromCloud();
    const deleted = deleteAppointmentLocal(id);
    if (!deleted) return { success: false, error: "Appuntamento non trovato." };
    await persistStoreToCloud();

    await deleteEntityFromGCal("appointment", id).catch(() => undefined);

    logBlackboxAction({
      category: "LEAD_VISITA",
      actor: "Segreteria TDA",
      action: "APPUNTAMENTO_ELIMINATO",
      message: `Appuntamento ${id.slice(0, 12)} eliminato`,
      metadata: { id },
    });

    revalidatePath("/admin");
    return { success: true };
  } catch (error) {
    console.error("Errore deleteAppointmentAction:", error);
    logBlackboxAction({ level: "ERROR", category: "LEAD_VISITA", actor: "Segreteria TDA", action: "APPUNTAMENTO_ELIMINA_ERRORE", message: error instanceof Error ? error.message : String(error), metadata: { id } });
    return {
      success: false,
      error: error instanceof Error ? error.message : "Errore durante l'eliminazione dell'appuntamento.",
    };
  }
}
