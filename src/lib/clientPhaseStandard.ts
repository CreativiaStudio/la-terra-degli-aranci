/**
 * clientPhaseStandard.ts — "Bibbia Fasi 1–5" dell'Ecosistema La Terra degli Aranci.
 * Unica fonte di verità isomorfa (client + server) per l'attivazione progressiva
 * di moduli e funzionalità nel Portale Cliente e negli scenari multiutente.
 */

export type ClientPhaseNumber = 1 | 2 | 3 | 4 | 5;

export interface ClientPhaseDefinition {
  phase: ClientPhaseNumber;
  key: "lead_visita" | "opzione_firma" | "firmato_pre6m" | "regia_attiva" | "freeze_storico";
  shortLabel: string;
  titleIt: string;
  titleEn: string;
  descriptionIt: string;
  badgeBg: string;
  badgeColor: string;
  badgeBorder: string;
  permissions: {
    showGuida: boolean;
    showDocumenti: boolean;
    showEstrattoConto: boolean;
    showDiary: boolean;
    diaryEditable: boolean;
    showTavoli: boolean;
    tavoliEditable: boolean;
    showConciergeTickets: boolean;
    ticketsEditable: boolean;
    showClubStorico: boolean;
    readOnlyFreeze: boolean;
  };
}

export const CLIENT_PHASE_DEFINITIONS: Record<ClientPhaseNumber, ClientPhaseDefinition> = {
  1: {
    phase: 1,
    key: "lead_visita",
    shortLabel: "1 · Visita",
    titleIt: "Primo Incontro & Visita in Villa",
    titleEn: "First Visit & Venue Tour",
    descriptionIt: "Benvenuto, guida spazi ed esperienze. Prezzi, contratto, diario e tavoli si sbloccano nei passaggi successivi.",
    badgeBg: "#fff7ed",
    badgeColor: "#c2410c",
    badgeBorder: "#fdba74",
    permissions: {
      showGuida: true,
      showDocumenti: true,
      showEstrattoConto: false,
      showDiary: false,
      diaryEditable: false,
      showTavoli: false,
      tavoliEditable: false,
      showConciergeTickets: false,
      ticketsEditable: false,
      showClubStorico: false,
      readOnlyFreeze: false,
    },
  },
  2: {
    phase: 2,
    key: "opzione_firma",
    shortLabel: "2 · Firma",
    titleIt: "Proposta & Firma del Contratto",
    titleEn: "Proposal & Contract Signature",
    descriptionIt: "Proposta, contratto da firmare e anteprima pagamenti disponibili. Diario, tavoli e richieste si aprono dopo la firma.",
    badgeBg: "#ede9fe",
    badgeColor: "#5b21b6",
    badgeBorder: "#c4b5fd",
    permissions: {
      showGuida: true,
      showDocumenti: true,
      showEstrattoConto: true,
      showDiary: true,
      diaryEditable: false,
      showTavoli: true,
      tavoliEditable: false,
      showConciergeTickets: false,
      ticketsEditable: false,
      showClubStorico: false,
      readOnlyFreeze: false,
    },
  },
  3: {
    phase: 3,
    key: "firmato_pre6m",
    shortLabel: "3 · Confermato",
    titleIt: "Evento Confermato",
    titleEn: "Event Confirmed",
    descriptionIt: "Contratto firmato e ricevute disponibili, piano pagamenti aggiornato, prime scelte nel Diario e richieste aperte.",
    badgeBg: "#dcfce7",
    badgeColor: "#15803d",
    badgeBorder: "#86efac",
    permissions: {
      showGuida: true,
      showDocumenti: true,
      showEstrattoConto: true,
      showDiary: true,
      diaryEditable: true,
      showTavoli: true,
      tavoliEditable: true,
      showConciergeTickets: true,
      ticketsEditable: true,
      showClubStorico: false,
      readOnlyFreeze: false,
    },
  },
  4: {
    phase: 4,
    key: "regia_attiva",
    shortLabel: "4 · Preparazione",
    titleIt: "Preparazione & Dettagli del Vostro Evento",
    titleEn: "Planning & Event Details",
    descriptionIt: "Scegliete ogni dettaglio insieme al nostro team: Diario completo, disposizione invitati e tavoli, e personalizzazioni.",
    badgeBg: "#f3e8ff",
    badgeColor: "#6d28d9",
    badgeBorder: "#d8b4fe",
    permissions: {
      showGuida: true,
      showDocumenti: true,
      showEstrattoConto: true,
      showDiary: true,
      diaryEditable: true,
      showTavoli: true,
      tavoliEditable: true,
      showConciergeTickets: true,
      ticketsEditable: true,
      showClubStorico: false,
      readOnlyFreeze: false,
    },
  },
  5: {
    phase: 5,
    key: "freeze_storico",
    shortLabel: "5 · Grande Giorno",
    titleIt: "Pronti per il Grande Giorno & Club TDA",
    titleEn: "Ready for the Big Day & Club TDA",
    descriptionIt: "Tutti i dettagli sono confermati e pronti per l'accoglienza. Restano consultabili riepilogo finale, ricevute e vantaggi Club TDA.",
    badgeBg: "#f0fdfa",
    badgeColor: "#0f766e",
    badgeBorder: "#99f6e4",
    permissions: {
      showGuida: true,
      showDocumenti: true,
      showEstrattoConto: true,
      showDiary: true,
      diaryEditable: false,
      showTavoli: true,
      tavoliEditable: false,
      showConciergeTickets: true,
      ticketsEditable: false,
      showClubStorico: true,
      readOnlyFreeze: true,
    },
  },
};

export function resolveClientPhase(input: {
  demoPhase?: number | null;
  status?: string | null;
  isHistorical?: boolean;
  isFrozen?: boolean;
  daysLeft?: number | null;
}): ClientPhaseDefinition {
  const dp = Number(input.demoPhase);
  if (dp >= 1 && dp <= 5) {
    return CLIENT_PHASE_DEFINITIONS[Math.round(dp) as ClientPhaseNumber];
  }
  if (input.isHistorical || input.isFrozen) {
    return CLIENT_PHASE_DEFINITIONS[5];
  }
  const st = String(input.status || "").toLowerCase();
  if (st === "lead_visita" || st === "bozza_visita" || st === "visita") {
    return CLIENT_PHASE_DEFINITIONS[1];
  }
  if (st === "opzione" || st === "convertito" || st === "in_attesa_controfirma" || st === "inviato") {
    return CLIENT_PHASE_DEFINITIONS[2];
  }
  if (st === "firmato") {
    if (typeof input.daysLeft === "number" && input.daysLeft <= 180) {
      return CLIENT_PHASE_DEFINITIONS[4];
    }
    return CLIENT_PHASE_DEFINITIONS[3];
  }
  return CLIENT_PHASE_DEFINITIONS[1];
}
