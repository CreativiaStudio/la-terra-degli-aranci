/**
 * Motore intelligente di parsing e normalizzazione Google Calendar (TDA + Villa Pagodina).
 *
 * Estrae in modo deterministico da titoli/descrizioni scritti liberamente dalla segreteria:
 * - Classificazione precisa (`appuntamento` | `opzione` | `evento` | `amici` | `interno`)
 * - Tipologia e sottotipo evento (`Matrimonio`, `Battesimo`, `Comunione`, `18 Anni`, `Laurea`, ecc.)
 * - Location/spazio (`laterradegliaranci`, `villa_pagodina`, `sala_bianca`, `sala_tufo`, `giardino`)
 * - Telefoni (italiani e internazionali, anche multipli o incollati al testo) ed email
 * - Nome pulito del cliente / coppia (zero date, orari, sale, causali o telefoni nel nome)
 * - Fallback pulito `"Cliente da definire"` quando il nome manca completamente
 * - Codici leggibili univoci e distinti per Cliente (`CLI-...`) ed Evento (`TDA-...` / `EV-...`)
 */

export const DEFAULT_UNKNOWN_CLIENT_NAME = "Cliente da definire";

export type SmartEventKind = "evento" | "opzione" | "appuntamento" | "amici" | "interno";
export type SmartLocation =
  | "laterradegliaranci"
  | "villa_pagodina"
  | "sala_bianca"
  | "sala_tufo"
  | "giardino";
export type SmartTipoEvento = "wedding" | "privato" | "villa_pagodina";
export type HallSigla = "SBC" | "SBP" | "SB" | "STC" | "STP" | "ST" | "ESCL" | "SEMI" | "GIARD" | "VP" | "";

export interface HallCoverageBadge {
  sigla: HallSigla;
  fullLabel: string;
  location: SmartLocation;
  turnoHint?: "pranzo" | "cena" | "intera_giornata";
  isFullLocation: boolean;
  isSemiExclusive: boolean;
}

export interface SmartGCalParseInput {
  summary: string;
  description?: string;
  start?: string;
  end?: string;
  location?: string;
  email?: string;
  calendarName?: string;
  calendarRole?: "tda" | "villa_pagodina" | "other";
  attendees?: Array<{ email?: string; displayName?: string }>;
}

export interface SmartGCalParseResult {
  event_kind: SmartEventKind;
  tipo_evento: SmartTipoEvento;
  sotto_tipo_evento: string;
  location: SmartLocation;
  /** true se il titolo inizia con `?` (Conferma senza acconto — evento reale, NON opzione). */
  is_verbal_confirmation: boolean;
  /** Alias esplicito per conferma senza acconto (`?`). */
  is_unpaid_confirmation: boolean;
  is_option_deadline: boolean;
  is_amici: boolean;
  is_internal_memo: boolean;
  /** Nome pulito completo per display (es. "Lorena", "Elisa Buffone", "Ilenya Amato & Marco Lombardi"). */
  client_display_name: string;
  client_nome: string;
  client_cognome: string;
  client_partner?: string;
  /** 0 = anonimo/fallback, 32-45 = estratto con certezza da email, 50 = singola parola titolo, 80 = nome+cognome, 90 = coppia, 100 = form booking strutturato. */
  name_quality: number;
  /** Fonte da cui è stato estratto il nome pulito per massima trasparenza. */
  name_source: "booking_form" | "title" | "email" | "fallback" | "internal";
  is_anonymous_fallback: boolean;
  client_telefono?: string;
  all_phones: string[];
  client_email?: string;
  all_emails: string[];
  contract_code?: string;
  ospiti_previsti?: number;
  turno_hint?: "pranzo" | "cena" | "intera_giornata";
  /** Data o periodo desiderato per l'evento (es. "23 aprile 2027", "Maggio 2028"). */
  data_evento_presunta?: string;
  /** Modalità appuntamento ("In presenza" | "Video Call" | "Call"). */
  modalita_appuntamento?: "In presenza" | "Video Call" | "Call";
  /** Segnalazione acconto presente tra parentesi nel titolo (es. "acc Rob", "acc Anto", "ACC SSN"). */
  acconto_nota?: string;
  /** Indicazione rito (es. "Rito in villa", "Unione civile · Rito in villa", "Solo ricevimento (no rito)"). */
  rito_nota?: string;
  /** Note relazionali/operative pulite (senza tag HTML), es. "Aurora festeggiata · accompagnati dalla wedding". */
  note_pulite?: string;
  /** Flag CRM extra (es. già cliente o Open Day). */
  is_returning_client?: boolean;
  is_open_day_lead?: boolean;
  /** true se l'evento ha la sigla operativa `X` (conteggio/ripartizioni chiuse tra Roberto e Rosaria). */
  is_conteggio_chiuso?: boolean;
  /** Sigla compatta di sala/turno/copertura (SBC, SBP, SB, STC, STP, ST, ESCL, SEMI, GIARD, VP). */
  hall_sigla?: HallSigla;
  is_semiesclusiva?: boolean;
  is_esclusiva_esplicita?: boolean;
}

const INTERNAL_EMAIL_DOMAINS = ["calendar.google.com", "laterradegliaranci.it"];
const INTERNAL_EMAILS = new Set(["segreteriatda@gmail.com"]);

/**
 * Determina se un record (evento GCal o quote) rappresenta una "Conferma senza acconto" (`?`),
 * cioè una DATA CERTA fissata su Google Calendar in attesa del versamento acconto (NON un'opzione).
 *
 * Client-safe (zero dipendenze Node), usabile in componenti server e client.
 */
export function isQuestionMarkUnpaidEvent(
  record:
    | {
        is_verbal_confirmation?: boolean | null;
        is_unpaid_confirmation?: boolean | null;
        is_option_deadline?: boolean | null;
        is_amici?: boolean | null;
        summary?: string | null;
        gcal_raw_summary?: string | null;
        titolo?: string | null;
        event_kind?: string | null;
        status?: string | null;
        fase_contratto?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!record) return false;
  if (Boolean(record.is_option_deadline) || Boolean(record.is_amici)) return false;
  const eventKind = String(record.event_kind || "").trim().toLowerCase();
  if (eventKind === "interno" || eventKind === "appuntamento" || eventKind === "amici") return false;
  const statusLower = String(record.status || "").trim().toLowerCase();
  if (
    statusLower === "annullato" ||
    statusLower === "archiviato" ||
    statusLower === "rifiutato" ||
    statusLower === "opzione_convertita"
  ) {
    return false;
  }
  if (String(record.fase_contratto || "").toLowerCase() === "opzione_rapida") return false;

  const fields = [record.summary, record.gcal_raw_summary, record.titolo]
    .map((v) => String(v || "").trim())
    .filter(Boolean);

  if (fields.some((f) => /\bscad(?:enza|ednza|enxa|\.)?\s+op[zt]ion[ei]?/i.test(f))) return false;
  if (fields.some((f) => /^\??\s*op[zt]ion[ei]\b/i.test(f))) return false;
  if (fields.some((f) => /^\s*\?+/.test(f))) return true;
  if (Boolean(record.is_unpaid_confirmation)) return true;
  // Retrocompatibilità con record `?` già salvati su Supabase/R2 prima della rettifica:
  // is_verbal_confirmation=true senza is_option_deadline e senza dicitura esplicita "opzione verbale" indica un evento `?`.
  if (Boolean(record.is_verbal_confirmation) && !fields.some((f) => /opzione\s+verbale/i.test(f))) {
    return true;
  }
  return false;
}

const REAL_CUSTOMER_EVENT_GUARD_RE =
  /\b(?:matrimoni[oa]|matr\.?|nozze|wedding|battesim[oi]|batt\.?|comunion[ei]|cresim[ae]|laure[ae]|compleann[oi]|compl\.?|18\s*(?:°|º|mo|esimo|anni)|anniversari[oi]|evento\s+aziendal[ei]|riceviment[oi]|burraco|concerto|aperitivo)\b/i;

const PRIVATE_OR_PERSONAL_EXTRA_RE =
  /\b(?:energy\s+flows|chiusura\s+segreteria|prove\s+stefania|visite\s+mediche)\b/i;

const CONDOMINIO_ALONE_RE = /^\s*[?xX]?\s*riunione\s+(?:di\s+)?cond(?:ominio|\.)?\b/i;

/**
 * Rileva se un evento Google Calendar porta la sigla operativa `X` (conteggio/ripartizioni
 * amministrative chiuse tra Santo Stefano S.r.l. e Iovino Banqueting S.r.l. — Call 23/12/2026).
 * Supporta sia il formato 2024–2026 (`X ...` / `? X ...`) sia il formato storico 2023 (`... X`).
 * Esclude sempre note interne (es. `X Bni`), appuntamenti e scadenze opzione.
 */
export function isConteggioChiusoEvent(
  record:
    | {
        event_kind?: string | null;
        tipo?: string | null;
        isInternalMemo?: boolean | null;
        is_option_deadline?: boolean | null;
        isOptionDeadline?: boolean | null;
        summary?: string | null;
        gcal_raw_summary?: string | null;
        gcalRawSummary?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!record) return false;
  if (record.isInternalMemo) return false;
  if (record.is_option_deadline || record.isOptionDeadline) return false;
  const kind = String(record.event_kind || "").trim().toLowerCase();
  const tipo = String(record.tipo || "").trim().toLowerCase();
  if (kind === "interno" || kind === "appuntamento" || tipo === "visita") return false;
  const summary = String(record.gcalRawSummary || record.gcal_raw_summary || record.summary || "").trim();
  if (!summary) return false;
  if (/\bscad(?:enza|\.)?\s+op[zt]ion/i.test(summary)) return false;
  // Evita falsi positivi su note interne che iniziano con X (es. "X Bni", "X Riunione di cond")
  if (/^\s*(?:\?\s*)?x\s+(?:bni\b|riunione\s+(?:di\s+)?cond)/i.test(summary)) return false;
  // Formato 2024-2026: "X ..." oppure "? X ..." oppure formato storico 2023: "... X"
  return /^\s*(?:\?\s*)?x(?:\s+|[-–—:])/i.test(summary) || /\s+x\s*$/i.test(summary);
}

/**
 * Determina in modo deterministico se un record è un evento privato/personale o promemoria interno
 * dello staff che NON deve essere mostrato nel Calendario condiviso (es. `X Bni`, `Visite mediche`,
 * `Energy flows where attention goes`, `App dentista`, `No simona`, `Metti macchina in carica`).
 * Protegge sempre gli eventi cliente reali (es. `"Sala Tufo riunione condominio con aperitivo"`,
 * `"Sala Bianca Compleanno Dott.ssa Salerno-Sicoli"`).
 */
export function isPrivateOrPersonalGCalEvent(
  record:
    | {
        event_kind?: string | null;
        isInternalMemo?: boolean | null;
        contract_code?: string | null;
        contractCode?: string | null;
        is_option_deadline?: boolean | null;
        isOptionDeadline?: boolean | null;
        summary?: string | null;
        gcal_raw_summary?: string | null;
        gcalRawSummary?: string | null;
        description?: string | null;
      }
    | null
    | undefined
): boolean {
  if (!record) return false;
  if (record.isInternalMemo) return true;
  if (String(record.event_kind || "").trim().toLowerCase() === "interno") return true;

  const summary = String(record.gcalRawSummary || record.gcal_raw_summary || record.summary || "").trim();
  if (!summary) return false;
  const description = String(record.description || "").trim();

  // Protegge contratti, scadenze opzione e veri eventi cliente (anche se nominano "riunione condominio con aperitivo" o "Dott.ssa")
  if (record.contract_code || record.contractCode) return false;
  if (record.is_option_deadline || record.isOptionDeadline) return false;
  if (/\bscad(?:enza|\.)?\s+op[zt]ion/i.test(summary)) return false;
  if (REAL_CUSTOMER_EVENT_GUARD_RE.test(summary)) return false;

  const cleanSummary = summary.replace(/^\?+\s*/, "").trim();
  if (isInternalStaffMemo(cleanSummary, description)) return true;
  if (PRIVATE_OR_PERSONAL_EXTRA_RE.test(cleanSummary)) return true;
  if (CONDOMINIO_ALONE_RE.test(summary) && !/\b(?:sala\s+(?:bianca|tufo)|aperitivo|pax|persone)\b/i.test(summary)) {
    return true;
  }
  return false;
}

/**
 * Risolve in modo deterministico sigla sala/turno/copertura (nuove sigle `SBC`/`STC`/`SBP`/`STP`
 * unite a tutte le espressioni storiche `Sala Bianca`, `Sala Tufo`, `(ST sera)`, `(SB sera)`, `VP`,
 * `Pagodina`, `Giardino`, `Semiesclusiva`, `Esclusiva`/`tutta la struttura`).
 */
export function resolveHallAndCoverageBadge(
  record:
    | {
        summary?: string | null;
        gcal_raw_summary?: string | null;
        gcalRawSummary?: string | null;
        note_pulite?: string | null;
        note?: string | null;
        description?: string | null;
        location?: string | null;
        sala?: string | null;
        turno?: string | null;
        ora?: string | null;
        start?: string | null;
        start_at?: string | null;
        event_kind?: string | null;
        tipo?: string | null;
        tipo_evento?: string | null;
        tipoEsclusiva?: string | null;
        tipo_esclusiva?: string | null;
        is_option_deadline?: boolean | null;
        isOptionDeadline?: boolean | null;
      }
    | null
    | undefined
): HallCoverageBadge {
  const defaultLoc: SmartLocation = "laterradegliaranci";
  if (!record) {
    return { sigla: "", fullLabel: "La Terra degli Aranci", location: defaultLoc, isFullLocation: false, isSemiExclusive: false };
  }

  const titleText = String(record.gcalRawSummary || record.gcal_raw_summary || record.summary || "").trim();
  const combined = `${titleText} ${record.note_pulite || record.note || ""} ${record.description || ""}`;
  const kind = String(record.event_kind || "").trim().toLowerCase();
  const tipo = String(record.tipo || "").trim().toLowerCase();
  const locProp = String(record.location || "").trim().toLowerCase();
  const salaProp = String(record.sala || "").trim().toLowerCase();

  // Riconoscimento Villa Pagodina
  const isVP =
    locProp === "villa_pagodina" ||
    salaProp === "villa_pagodina" ||
    tipo === "villa_pagodina" ||
    /\b(?:villa\s+pagodina|pagodina)\b/i.test(titleText) ||
    /^\s*(?:\?\s*|x\s+)?VP\b/i.test(titleText) ||
    /\bVP\b/.test(titleText);

  if (kind === "appuntamento" || tipo === "visita") {
    return isVP
      ? { sigla: "VP", fullLabel: "Villa Pagodina", location: "villa_pagodina", isFullLocation: false, isSemiExclusive: false }
      : { sigla: "", fullLabel: "La Terra degli Aranci", location: "laterradegliaranci", isFullLocation: false, isSemiExclusive: false };
  }

  // Nuove sigle compatte Call 23/12/2026 (priorità massima, case-insensitive)
  const hasSBC = /\bsbc\b/i.test(titleText);
  const hasSBP = /\bsbp\b/i.test(titleText);
  const hasSTC = /\bstc\b/i.test(titleText);
  const hasSTP = /\bstp\b/i.test(titleText);

  // Espressioni storiche (mantenute integralmente senza rimozioni)
  const hasSalaBianca =
    hasSBC ||
    hasSBP ||
    locProp === "sala_bianca" ||
    salaProp === "sala_bianca" ||
    /\bsala\s+bianca\b/i.test(titleText) ||
    /\(\s*s\.?b\.?\b/i.test(titleText) ||
    /\bS\.B\./.test(titleText) ||
    /\bSB\b/.test(titleText);

  const hasSalaTufo =
    hasSTC ||
    hasSTP ||
    locProp === "sala_tufo" ||
    salaProp === "sala_tufo" ||
    /\bsala\s+tufo\b/i.test(titleText) ||
    /\(\s*s\.?t\.?\b/i.test(titleText) ||
    /\bS\.T\./.test(titleText) ||
    /\bST\b/.test(titleText);

  const hasGiardino =
    locProp === "giardino" ||
    salaProp === "evento_in_giardino" ||
    /\bevento\s+in\s+giardino\b/i.test(combined);

  const isSemiExclusive =
    /\bsemi[-\s]?esclusiv[aoe]?\b/i.test(combined) ||
    String(record.tipoEsclusiva || record.tipo_esclusiva || "").toLowerCase() === "semi_esclusiva";

  // "esclusiva" solo se NON preceduta da "semi-"
  const cleanedForExcl = combined.replace(/\bsemi[-\s]?esclusiv[aoe]?\b/gi, " ");
  const isEsclusivaExplicit = /\b(?:tutta\s+la\s+(?:struttura|villa|location)|intera\s+(?:struttura|villa|location)|esclusiva(?:\s+villa|\s+location)?)\b/i.test(
    cleanedForExcl
  );

  // Turno (priorità: sigla compatta -> parole chiave titolo -> prop turno -> orario start)
  let turnoHint: "pranzo" | "cena" | "intera_giornata" | undefined;
  if (hasSBC || hasSTC) {
    turnoHint = "cena";
  } else if (hasSBP || hasSTP) {
    turnoHint = "pranzo";
  } else if (/\b(?:sera|serale|serali|cena|vigilia)\b/i.test(titleText)) {
    turnoHint = "cena";
  } else if (/\b(?:pranzo|mattina|brunch)\b/i.test(titleText)) {
    turnoHint = "pranzo";
  } else {
    const startStr = String(record.start || record.start_at || "");
    const oraStr = String(record.ora || "");
    const timeMatch = /T(\d{2}):/.exec(startStr) || /^(\d{2}):/.exec(oraStr);
    if (timeMatch) {
      turnoHint = Number(timeMatch[1]) >= 16 ? "cena" : "pranzo";
    } else if (record.turno === "cena" || record.turno === "pranzo" || record.turno === "intera_giornata") {
      turnoHint = record.turno;
    }
  }

  const turnoSuffix = turnoHint === "cena" ? " · Cena" : turnoHint === "pranzo" ? " · Pranzo" : "";
  const semiSuffix = isSemiExclusive ? " (Semiesclusiva)" : "";

  if (isVP) {
    return {
      sigla: "VP",
      fullLabel: `Villa Pagodina${turnoSuffix}`,
      location: "villa_pagodina",
      turnoHint,
      isFullLocation: false,
      isSemiExclusive,
    };
  }

  // Se compaiono entrambe le sale nel titolo, privilegia l'indicazione esplicita della location prop se presente
  const preferBianca =
    hasSalaBianca && (!hasSalaTufo || locProp === "sala_bianca" || salaProp === "sala_bianca" || hasSBC || hasSBP);
  if (preferBianca) {
    const sigla: HallSigla =
      hasSBC ? "SBC" : hasSBP ? "SBP" : turnoHint === "cena" ? "SBC" : turnoHint === "pranzo" ? "SBP" : "SB";
    return {
      sigla,
      fullLabel: `Sala Bianca${turnoSuffix}${semiSuffix}`,
      location: "sala_bianca",
      turnoHint,
      isFullLocation: false,
      isSemiExclusive: true,
    };
  }

  if (hasSalaTufo) {
    const sigla: HallSigla =
      hasSTC ? "STC" : hasSTP ? "STP" : turnoHint === "cena" ? "STC" : turnoHint === "pranzo" ? "STP" : "ST";
    return {
      sigla,
      fullLabel: `Sala Tufo${turnoSuffix}${semiSuffix}`,
      location: "sala_tufo",
      turnoHint,
      isFullLocation: false,
      isSemiExclusive: true,
    };
  }

  if (hasGiardino && !isEsclusivaExplicit) {
    return {
      sigla: "GIARD",
      fullLabel: `Evento in Giardino${turnoSuffix}`,
      location: "giardino",
      turnoHint,
      isFullLocation: false,
      isSemiExclusive: true,
    };
  }

  if (isSemiExclusive && !isEsclusivaExplicit) {
    return {
      sigla: "SEMI",
      fullLabel: `Semiesclusiva${turnoSuffix}`,
      location: "laterradegliaranci",
      turnoHint,
      isFullLocation: false,
      isSemiExclusive: true,
    };
  }

  const isWedding =
    tipo === "wedding" ||
    String(record.tipo_evento || "").toLowerCase() === "wedding" ||
    /\b(?:matrimonio|sposi|nozze|wedding|ricevimento(?:\s+di\s+matrimonio)?\s+prenotato)\b/i.test(combined);
  const isOptDeadline = Boolean(record.is_option_deadline || record.isOptionDeadline);
  const isFullVilla =
    isEsclusivaExplicit ||
    salaProp === "esclusiva_villa" ||
    String(record.tipoEsclusiva || record.tipo_esclusiva || "").toLowerCase() === "esclusiva" ||
    (!isOptDeadline && isWedding && !isSemiExclusive);

  if (isFullVilla) {
    return {
      sigla: "ESCL",
      fullLabel: `Esclusiva Intera Location${turnoSuffix}`,
      location: "laterradegliaranci",
      turnoHint,
      isFullLocation: true,
      isSemiExclusive: false,
    };
  }

  return {
    sigla: "",
    fullLabel: `La Terra degli Aranci${turnoSuffix}`,
    location: "laterradegliaranci",
    turnoHint,
    isFullLocation: false,
    isSemiExclusive: false,
  };
}

/**
 * Unisce pagamenti locali e Supabase deduplicando per `p.id`.
 * Se lo stesso `id` risulta `"annullato"` in una delle due fonti (soft delete append-only),
 * prevale sempre la copia `"annullato"` rispetto a una eventuale cache locale/cloud stantia `"valido"`;
 * negli altri casi prevale la copia Supabase quando disponibile.
 */
export function mergePaymentsDeduplicated<
  T extends { id?: string | null; quote_id?: string | null; stato?: string | null; importo_cents?: number | null },
>(localPayments?: T[] | null, supabasePayments?: T[] | null): T[] {
  const byId = new Map<string, T>();
  let fallbackIdx = 0;

  const upsert = (p: T, preferIncoming: boolean) => {
    if (!p) return;
    const rawId = String(p.id || "").trim();
    const key = rawId || `__anon_${fallbackIdx++}`;
    const existing = byId.get(key);
    if (!existing) {
      byId.set(key, p);
      return;
    }
    const existingAnnulled = String(existing.stato || "").trim().toLowerCase() === "annullato";
    const incomingAnnulled = String(p.stato || "").trim().toLowerCase() === "annullato";
    if (incomingAnnulled && !existingAnnulled) {
      byId.set(key, p);
    } else if (existingAnnulled && !incomingAnnulled) {
      return;
    } else if (preferIncoming) {
      byId.set(key, p);
    }
  };

  for (const p of localPayments || []) upsert(p, false);
  for (const p of supabasePayments || []) upsert(p, true);
  return Array.from(byId.values());
}

/**
 * Costruisce il Set normalizzato degli ID quote/eventi con almeno un pagamento valido (> 0 e non annullato),
 * includendo anche gli alias con e senza prefisso `gcal-ev-` / `gcal-`.
 */
export function buildPaidQuoteIdsSet(
  payments: Array<{ quote_id?: string | null; stato?: string | null; importo_cents?: number | null }>
): Set<string> {
  const paidIds = new Set<string>();
  for (const p of payments || []) {
    if (!p || p.stato === "annullato" || !(Number(p.importo_cents) > 0)) continue;
    const qid = String(p.quote_id || "").trim().toLowerCase();
    if (!qid) continue;
    paidIds.add(qid);
    const stripped = qid.replace(/^(?:gcal-ev-|gcal-)/, "");
    if (stripped) {
      paidIds.add(stripped);
      paidIds.add(`gcal-ev-${stripped}`);
    }
  }
  return paidIds;
}

/**
 * Filtra i pagamenti associati a un evento confrontando tutti gli ID candidati
 * (`quote.id`, `gcal_id`, `gcal-ev-<gcal_id>`, `tda_entity_id`) e rispettando le varianti di prefisso.
 */
export function collectPaymentsForEvent<T extends { id?: string | null; quote_id?: string | null }>(
  payments: T[],
  candidateIds: Array<string | null | undefined>
): T[] {
  const keys = new Set<string>();
  for (const raw of candidateIds) {
    const clean = String(raw || "").trim().toLowerCase();
    if (!clean) continue;
    keys.add(clean);
    const stripped = clean.replace(/^(?:gcal-ev-|gcal-)/, "");
    if (stripped) {
      keys.add(stripped);
      keys.add(`gcal-ev-${stripped}`);
    }
  }
  if (keys.size === 0) return [];
  const seen = new Set<string>();
  const matched: T[] = [];
  for (const p of payments || []) {
    if (!p) continue;
    const qid = String(p.quote_id || "").trim().toLowerCase();
    if (!qid) continue;
    const stripped = qid.replace(/^(?:gcal-ev-|gcal-)/, "");
    if (keys.has(qid) || (stripped && (keys.has(stripped) || keys.has(`gcal-ev-${stripped}`)))) {
      const pid = String(p.id || "");
      if (pid) {
        if (seen.has(pid)) continue;
        seen.add(pid);
      }
      matched.push(p);
    }
  }
  return matched;
}

/**
 * Verifica se un evento ha almeno un pagamento registrato confrontando gli ID candidati
 * (con o senza prefisso `gcal-ev-` / `gcal-`) rispetto al set normalizzato lowercase di quote_id pagati.
 */
export function hasRecordedPaymentForEvent(
  paidIdsSet: ReadonlySet<string>,
  ids: Array<string | null | undefined>
): boolean {
  if (!paidIdsSet || paidIdsSet.size === 0) return false;
  for (const raw of ids) {
    const clean = String(raw || "").trim().toLowerCase();
    if (!clean) continue;
    if (paidIdsSet.has(clean)) return true;
    const stripped = clean.replace(/^(?:gcal-ev-|gcal-)/, "");
    if (stripped && (paidIdsSet.has(stripped) || paidIdsSet.has(`gcal-ev-${stripped}`))) {
      return true;
    }
  }
  return false;
}

/** Normalizza un numero di telefono (italiano o internazionale) in chiave di confronto. */
export function normalizePhoneKey(raw?: string): string {
  let digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0039")) {
    digits = digits.slice(4);
  } else if (digits.startsWith("00")) {
    digits = digits.slice(2);
  } else if (digits.length >= 11 && digits.startsWith("39")) {
    digits = digits.slice(2);
  }
  return digits.length >= 8 ? digits : "";
}

/** Formatta un codice evento leggibile e sempre univoco (mai 'TDA-GCAL-EV-'). */
export function formatEventCode(id?: string | null, contractCode?: string | null): string {
  const cc = String(contractCode || "").trim();
  if (cc && /^\d{1,3}\.\d{2}$/.test(cc)) {
    return `TDA-${cc}`;
  }
  const raw = String(id || "").trim();
  if (!raw) return "EV-00000000";
  const isGcalAppt = /^gcal-appt-/i.test(raw);
  const isGcalEv = /^gcal(?:-ev)?-/i.test(raw);
  const stripped = raw
    .replace(/^(?:gcal-ev-|gcal-appt-|gcal-|quote-|quick-)/i, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toUpperCase();
  const suffix = stripped || raw.replace(/[^a-zA-Z0-9]/g, "").slice(-8).toUpperCase() || "00000000";
  if (isGcalAppt) return `APP-${suffix}`;
  if (isGcalEv) return `EV-${suffix}`;
  return `TDA-${suffix}`;
}

/** Formatta un codice cliente leggibile e sempre univoco (`CLI-...`). */
export function formatClientCode(clientId?: string | null): string {
  const raw = String(clientId || "").trim();
  if (!raw) return "CLI-00000000";
  const stripped = raw
    .replace(/^(?:gcal-client-anon-|gcal-client-|client-od-|client-|cli-)/i, "")
    .replace(/[^a-zA-Z0-9]/g, "")
    .slice(0, 8)
    .toUpperCase();
  return `CLI-${stripped || "00000000"}`;
}

/** Decodifica le entità HTML comuni e rimuove i tag HTML delle descrizioni Google Appointment Schedule. */
function decodeHtmlToText(raw?: string): string {
  return String(raw || "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&#39;|&apos;|&#x27;/gi, "'")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/[ \t]+/g, " ")
    .trim();
}

/** Verifica se un nome è assente, generico o frutto di un vecchio parsing sporco. */
export function isUnknownOrDirtyClientName(name?: string | null): boolean {
  const s = String(name || "").trim().toLowerCase();
  if (!s) return true;
  if (
    s === "cliente" ||
    s === "cliente da definire" ||
    s === "cliente google calendar" ||
    s === "a la terra degli aranci." ||
    s === "a la terra degli aranci" ||
    s === "definizione ricevimento matrimonio" ||
    s === "meeting" ||
    s === "app matr"
  ) {
    return true;
  }
  if (/^(?:app\.?|scadenza|ricevimento|icevimento|x\s+|sala\s+(?:bianca|tufo)|\?)/i.test(s)) {
    return true;
  }
  if (/\d{6,}/.test(s)) return true;
  if (/\b\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?\b/.test(s)) return true;
  return false;
}

const COMPOUND_SURNAME_PREFIXES = new Set([
  "di",
  "de",
  "del",
  "della",
  "delle",
  "dello",
  "degli",
  "dei",
  "da",
  "la",
  "lo",
  "li",
  "le",
  "san",
  "santa",
  "van",
  "von",
  "ter",
]);

function smartTitleCaseToken(token: string, isFirst: boolean): string {
  const clean = token.trim();
  if (!clean) return "";
  if (clean === "&") return "&";
  if (clean.toLowerCase() === "e" && !isFirst) return "e";
  // Conserva sigle brevi aziendali (es. Srl, Srls, Sas, CFA)
  if (/^(?:srl|srls|sas|spa|snc)$/i.test(clean)) return clean.toLowerCase();
  if (/^(?:cfa|tim|acem|atis)$/i.test(clean)) return clean.toUpperCase();
  // Gestisce apostrofi italiani (D'Anna, Dell'Aversana, D'Alterio, D'Iorio)
  if (clean.includes("'")) {
    return clean
      .split("'")
      .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ""))
      .join("'");
  }
  // Gestisce cognomi composti con trattino (Salerno-Sicoli)
  if (clean.includes("-")) {
    return clean
      .split("-")
      .map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1).toLowerCase() : ""))
      .join("-");
  }
  const lower = clean.toLowerCase();
  if (!isFirst && (lower === "ter" || lower === "van" || lower === "von")) {
    return lower;
  }
  return lower.charAt(0).toUpperCase() + lower.slice(1);
}

function smartTitleCase(text: string): string {
  const tokens = text
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return tokens.map((tok, i) => smartTitleCaseToken(tok, i === 0)).join(" ");
}

/** Divide un nome pulito in { nome, cognome, partner } preservando cognomi composti italiani (Di Palo, De Rosa, ecc.). */
export function splitCleanClientName(fullName?: string | null): {
  nome: string;
  cognome: string;
  partner?: string;
  displayName: string;
} {
  const clean = String(fullName || "").replace(/\s+/g, " ").trim();
  if (!clean || clean.toLowerCase() === DEFAULT_UNKNOWN_CLIENT_NAME.toLowerCase()) {
    return {
      nome: DEFAULT_UNKNOWN_CLIENT_NAME,
      cognome: "",
      displayName: DEFAULT_UNKNOWN_CLIENT_NAME,
    };
  }

  // Coppie tipo "Ilenya Amato e Marco Lombardi", "Marco & Giulia", "Coppola & Romano"
  if (/\s+(?:&|e)\s+/i.test(clean)) {
    const parts = clean
      .split(/\s+(?:&|e)\s+/i)
      .map((p) => smartTitleCase(p))
      .filter(Boolean);
    if (parts.length >= 2) {
      const firstPart = parts[0];
      const secondPart = parts.slice(1).join(" & ");
      const firstTokens = firstPart.split(/\s+/).filter(Boolean);
      const isCompoundOnly =
        firstTokens.length === 2 && COMPOUND_SURNAME_PREFIXES.has(firstTokens[0].toLowerCase());
      const nome = isCompoundOnly || firstTokens.length === 1 ? firstPart : firstTokens[0];
      const cognome = isCompoundOnly || firstTokens.length === 1 ? "" : firstTokens.slice(1).join(" ");
      return {
        nome,
        cognome,
        partner: secondPart,
        displayName: `${firstPart} & ${secondPart}`,
      };
    }
  }

  const titled = smartTitleCase(clean);
  const tokens = titled.split(/\s+/).filter(Boolean);
  if (tokens.length === 1) {
    return { nome: tokens[0], cognome: "", displayName: tokens[0] };
  }
  // Se è un cognome composto a 2 parole (es. "Di Palo", "De Luca", "Del Sorbo", "La Marca")
  if (tokens.length === 2 && COMPOUND_SURNAME_PREFIXES.has(tokens[0].toLowerCase())) {
    return { nome: titled, cognome: "", displayName: titled };
  }
  return {
    nome: tokens[0],
    cognome: tokens.slice(1).join(" "),
    displayName: titled,
  };
}

export interface ClassifiedClientIdentity {
  tipoCliente: "privato" | "azienda";
  ragioneSociale: string;
  referenteAziendale: string;
  nome: string;
  cognome: string;
  partner: string;
}

/**
 * Dizionario rigoroso di nomi di battesimo italiani e internazionali NON ambigui.
 * Esclude volutamente parole che in Italia sono cognomi frequenti (es. Romano, Marino,
 * Bruno, Natale, Franco, Orlando, Donato, Gallo, Leone, Testa, Conte, Vitale, Pellegrino,
 * Gentile, Martino, Roberti, Moschini, Esposito, Russo, Lombardi, Borrelli, ecc.).
 */
const UNAMBIGUOUS_SINGLE_GIVEN_NAMES: ReadonlySet<string> = new Set([
  // Femminili italiani & internazionali non ambigui
  "ada", "adele", "adriana", "agata", "agnese", "alessandra", "alessia", "alice",
  "alysha", "amalia", "amelia", "angela", "angelica", "anna", "annachiara", "annalisa",
  "annamaria", "annapaola", "annarita", "annunziata", "antonella", "antonia", "arianna",
  "assunta", "aurora", "azzurra", "barbara", "beatrice", "benedetta", "camilla", "carla",
  "carlotta", "carmela", "carolina", "caterina", "cecilia", "chiara", "cinzia", "claire",
  "clara", "claudia", "clelia", "concetta", "costanza", "cristiana", "cristina", "daniela",
  "debora", "deborah", "denise", "desiree", "diana", "domenica", "donatella", "elena",
  "eleonora", "elisa", "elisabetta", "emanuela", "emily", "emma", "enrica", "erica",
  "erika", "ester", "eva", "fabiana", "fabiola", "federica", "filomena", "fiorella",
  "flavia", "francesca", "gaia", "gelsomina", "giada", "ginevra", "giorgia", "giovanna",
  "gisela", "giulia", "giuliana", "giuseppina", "giusy", "grazia", "graziella", "greta",
  "hannah", "ida", "ilaria", "ilenia", "ilenya", "immacolata", "irene", "isabella", "jessica", "katia",
  "laura", "lauren", "letizia", "lidia", "liliana", "loredana", "lorena", "luana",
  "lucia", "luciana", "lucrezia", "ludovica", "luisa", "maddalena", "manuela", "marcella",
  "margherita", "maria", "mariaantonietta", "mariacristina", "mariagrazia", "marianna",
  "marilena", "marina", "marta", "martina", "marzia", "mathilde", "matilde", "melania",
  "michela", "milena", "miriam", "miriana", "monica", "nadia", "naike", "nicole",
  "nicoletta", "noemi", "nunzia", "olga", "ornella", "pamela", "paola", "patrizia",
  "rachel", "raffaella", "rebecca", "renata", "rita", "roberta", "rosalba", "rosanna",
  "rosaria", "rossella", "sabrina", "sara", "sarah", "serena", "silvana", "silvia",
  "simona", "sofia", "sonia", "sophie", "stefania", "susanna", "tamara", "teresa",
  "tiziana", "valentina", "valeria", "vanessa", "veronica", "viola", "vittoria",
  "viviana", "weronika", "zaira", "zoe", "mia",
  // Maschili italiani & internazionali non ambigui
  "achille", "adriano", "alberto", "alessandro", "alessio", "alex", "alfonso", "alfredo",
  "amedeo", "andrea", "andrew", "angelo", "antonio", "armando", "arturo", "aurelio",
  "biagio", "brian", "carmine", "cesare", "christian", "ciro", "claudio", "corrado",
  "cristian", "daniele", "dario", "david", "davide", "diego", "domenico", "edoardo",
  "emanuele", "emilio", "enrico", "enzo", "ernesto", "ettore", "ezio", "fabio",
  "fabrizio", "fausto", "federico", "ferdinando", "filippo", "flavio", "francesco",
  "gabriele", "gaetano", "gennaro", "giacomo", "giampiero", "giancarlo", "gianluca",
  "gianmarco", "gianpaolo", "giovanni", "giulio", "giuseppe", "guido", "hiten", "ivan",
  "ivano", "jacopo", "john", "kevin", "lorenzo", "luca", "luigi", "manuel", "marcello",
  "marco", "mario", "mark", "massimiliano", "massimo", "matteo", "mattia", "maurizio",
  "michael", "michele", "mirko", "nicola", "nicolo", "omar", "oscar", "paolo", "pasquale",
  "paul", "peter", "pierluigi", "piero", "pietro", "raffaele", "renato", "riccardo",
  "roberto", "rodolfo", "ruggero", "salvatore", "samuele", "sandro", "sebastiano",
  "sergio", "silvio", "simone", "stefano", "tim", "tommaso", "umberto", "valerio",
  "vincenzo", "vittorio", "walter", "yuri",
]);

const CORPORATE_LEGAL_FORM_RE =
  /\b(?:s\.?r\.?l\.?s?\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?|coop(?:erativa)?|onlus|a\.?s\.?d\.?)\b/i;

const CORPORATE_STRONG_EVENT_RE =
  /\b(?:evento\s+aziendal[ei]|aziendal[ei]|corporate|b2b)\b/i;

const CORPORATE_ORG_NAME_RE =
  /\b(?:agritalia|cisalpina|tim\s+motorola|progetto\s+acque|napoli\s+woman|memodo|first\s+class|nuove\s+frontiere|partner[-\s]?graf|micron|medical\s+net|atis|cfa|cipe|bottega\s+noce|aaroi|emac|sacs|cariparma|iniziativa|studio\s+notarile|studio\s+legale|studio\s+medico|assicurazioni|banca|confindustria|fondazione|associazione|comune\s+di|camera\s+di\s+commercio|universit[àa]|scuola|ospedale|farmacia|clinica|hotel|gruppo\s+[a-z]{3,})\b/i;

const PERSONAL_EVENT_GUARD_FOR_CORP_RE =
  /\b(?:matrimoni[oa]|matr\.?|nozze|wedding|battesim[oi]|batt\.?|comunion[ei]|cresim[ae]|laure[ae]|18\s*(?:°|º|mo|esimo|anni)|anniversari[oi])\b/i;

const PAREN_OPERATIONAL_NOISE_RE =
  /\b(?:acc|rob|anto|ssn|rosaria|roberto|pax|sala|tufo|bianca|pagodina|wedding|open|wapp|chiedere|preventivo|cliente|amici|amica|zia|figlia|cugina|festeggiata|germania|marano|ruesch|unione|nov|mar|lug|serali|st\b|sb\b|sbc|sbp|stc|stp|scad|opzione)\b/i;

function normalizeNameToken(token?: string | null): string {
  return String(token || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z]/g, "")
    .toLowerCase();
}

function isUnambiguousGivenNameToken(token?: string | null): boolean {
  const norm = normalizeNameToken(token);
  return norm.length >= 2 && UNAMBIGUOUS_SINGLE_GIVEN_NAMES.has(norm);
}

/**
 * Riconosce in modo deterministico se un evento/nominativo appartiene a un'Azienda o Ente
 * (es. Agritalia, Cisalpina, TIM Motorola, Progetto Acque, Memodo srl, Partner-Graf Srl),
 * proteggendo eventi personali che citano nomi brevi (es. "App conferma matr Tim").
 */
export function isCorporateEntityName(input: {
  name?: string | null;
  sottoTipo?: string | null;
  gcalRawSummary?: string | null;
  email?: string | null;
}): boolean {
  const name = String(input?.name || "").trim();
  const sottoTipo = String(input?.sottoTipo || "").trim();
  const summary = String(input?.gcalRawSummary || "").trim();
  const combined = `${name} ${sottoTipo} ${summary}`.trim();
  if (!combined) return false;

  const hasLegalForm = CORPORATE_LEGAL_FORM_RE.test(combined);
  const hasStrongCorpLabel = CORPORATE_STRONG_EVENT_RE.test(combined);
  const hasPersonalGuard = PERSONAL_EVENT_GUARD_FOR_CORP_RE.test(`${sottoTipo} ${summary}`);

  if (hasPersonalGuard && !hasLegalForm && !hasStrongCorpLabel) {
    return false;
  }

  if (hasLegalForm || hasStrongCorpLabel) return true;
  if (CORPORATE_ORG_NAME_RE.test(`${name} ${summary}`)) return true;
  return false;
}

function stripSchedaNoiseFromName(input?: string | null): string {
  let s = String(input || "").replace(/\s+/g, " ").trim();
  if (!s) return "";
  // Rimuove badge demo/test tra parentesi quadre o a fine stringa (es. "[DEMO]", "[DEMO LIVE]", "Demo")
  s = s
    .replace(/\[\s*demo(?:\s+live)?\s*\]/gi, " ")
    .replace(/\s*\(\s*demo(?:\s+live)?\s*\)\s*/gi, " ")
    .replace(/\s+demo(?:\s+live)?$/i, " ")
    .trim();
  // Rimuove suffissi evento dopo trattino lungo/medio/corto (es. "— Battesimo Sara", "- Comunione Giulia")
  s = s
    .replace(
      /\s*[—–-]\s*(?:battesimo|comunione|cresima|compleanno|18\s*(?:°|º|mo|esimo|anni)|laurea|matrimonio|anniversario|evento\s+(?:aziendale|privato)|festa\s+privata)\b.*$/i,
      " "
    )
    .trim();
  // Rimuove anche suffissi evento inline senza trattino (es. "Famiglia Ferretti Battesimo Sara")
  s = s
    .replace(/^(.{2,}?)\s+(?:battesimo|comunione|cresima)\s+[A-Za-zÀ-ÿ']+$/i, "$1")
    .trim();
  // Rimuove prefissi "Famiglia " / "Fam. " (non sono mai un nome di battesimo)
  s = s.replace(/^\s*(?:famiglia|fam\.)\s+/i, "");
  return s.replace(/^[-—–\s]+|[-—–\s]+$/g, "").replace(/\s+/g, " ").trim();
}

/**
 * Classifica l'identità per la Scheda Unica del Calendario secondo la regola italiana di Roberto:
 * - Aziende / Enti -> `tipoCliente: "azienda"`, `ragioneSociale` (+ eventuale `referenteAziendale`), mai Nome/Cognome.
 * - Rimuove sempre rumore da nome (`Famiglia`, `[DEMO]`, `— Battesimo Sara`, ecc.) prima di dividere.
 * - Privato a 1 sola parola -> se è un nome proprio certo va in `nome`, altrimenti va in `cognome` (es. Roberti, Moschini, Ferretti).
 * - Cognomi composti italiani (De Peppo, Di Palo, De Rosa) e coppie di cognomi (Borrelli Esposito) -> `cognome`.
 * - Nome + Cognome/i (Erica Rampini Borghese, Maria Giulia) -> `nome` + `cognome` (con inversione automatica se Cognome Nome).
 */
export function classifyClientIdentityForScheda(input: {
  fullName?: string | null;
  sottoTipo?: string | null;
  gcalRawSummary?: string | null;
  email?: string | null;
  savedTipoCliente?: "privato" | "azienda";
  ragioneSocialeHint?: string | null;
}): ClassifiedClientIdentity {
  const rawOriginal = String(input?.fullName || "").replace(/\s+/g, " ").trim();
  const raw = stripSchedaNoiseFromName(rawOriginal);
  const isUnknown = !raw || raw.toLowerCase() === DEFAULT_UNKNOWN_CLIENT_NAME.toLowerCase();
  const summary = String(input?.gcalRawSummary || "").trim();
  const ragioneHint = stripSchedaNoiseFromName(input?.ragioneSocialeHint);

  const isAzienda =
    input?.savedTipoCliente === "azienda" ||
    Boolean(ragioneHint) ||
    isCorporateEntityName({
      name: isUnknown ? "" : raw,
      sottoTipo: input?.sottoTipo,
      gcalRawSummary: summary,
      email: input?.email,
    });

  if (isAzienda) {
    const parens = [...summary.matchAll(/\(([^()]+)\)/g)]
      .map((m) => m[1].trim())
      .filter((p) => p.length >= 2 && /[a-zA-ZÀ-ÿ]{2,}/.test(p) && !/\d{4,}/.test(p));

    const corpParen = parens.find(
      (p) => CORPORATE_LEGAL_FORM_RE.test(p) || CORPORATE_ORG_NAME_RE.test(p)
    );
    const personParen = parens.find(
      (p) =>
        p !== corpParen &&
        !PAREN_OPERATIONAL_NOISE_RE.test(p) &&
        !CORPORATE_LEGAL_FORM_RE.test(p) &&
        !CORPORATE_ORG_NAME_RE.test(p)
    );

    const rawClean = isUnknown ? "" : raw;
    if (ragioneHint) {
      const refFromRaw =
        rawClean && rawClean.toLowerCase() !== ragioneHint.toLowerCase() ? rawClean : "";
      return {
        tipoCliente: "azienda",
        ragioneSociale: ragioneHint,
        referenteAziendale: refFromRaw || (personParen ? smartTitleCase(personParen) : ""),
        nome: "",
        cognome: "",
        partner: "",
      };
    }

    const rawTokens = rawClean.split(/\s+/).filter(Boolean);
    const rawLooksLikePerson =
      rawTokens.length >= 2 &&
      !CORPORATE_LEGAL_FORM_RE.test(rawClean) &&
      !CORPORATE_ORG_NAME_RE.test(rawClean) &&
      isUnambiguousGivenNameToken(rawTokens[0]);

    if (corpParen && rawLooksLikePerson) {
      return {
        tipoCliente: "azienda",
        ragioneSociale: smartTitleCase(corpParen),
        referenteAziendale: smartTitleCase(rawClean),
        nome: "",
        cognome: "",
        partner: "",
      };
    }

    return {
      tipoCliente: "azienda",
      ragioneSociale: rawClean || (corpParen ? smartTitleCase(corpParen) : ""),
      referenteAziendale: personParen ? smartTitleCase(personParen) : "",
      nome: "",
      cognome: "",
      partner: "",
    };
  }

  if (isUnknown) {
    return {
      tipoCliente: "privato",
      ragioneSociale: "",
      referenteAziendale: "",
      nome: "",
      cognome: "",
      partner: "",
    };
  }

  const ampParts = raw
    .split(/\s+&\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const first = ampParts[0] || "";
  const partner = ampParts.slice(1).join(" & ");
  const tokens = first.split(/\s+/).filter(Boolean);

  if (tokens.length === 1) {
    if (isUnambiguousGivenNameToken(tokens[0])) {
      return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: tokens[0], cognome: "", partner };
    }
    return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: "", cognome: tokens[0], partner };
  }

  if (tokens.length === 2) {
    if (COMPOUND_SURNAME_PREFIXES.has(tokens[0].toLowerCase())) {
      return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: "", cognome: first, partner };
    }
    const firstIsGiven = isUnambiguousGivenNameToken(tokens[0]);
    const secondIsGiven = isUnambiguousGivenNameToken(tokens[1]);
    if (firstIsGiven) {
      return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: tokens[0], cognome: tokens[1], partner };
    }
    if (secondIsGiven) {
      return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: tokens[1], cognome: tokens[0], partner };
    }
    // Se è presente un partner con Nome + Cognome espliciti (es. "... & Marco Lombardi"), il lato sinistro a 2 parole è Nome + Cognome
    const partnerToks = partner.split(/\s+/).filter(Boolean);
    if (partnerToks.length >= 2 && isUnambiguousGivenNameToken(partnerToks[0])) {
      return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: tokens[0], cognome: tokens[1], partner };
    }
    // Due cognomi affiancati (es. "Borrelli Esposito", "Ciccarelli Arpaia", "Zollo Fantasia")
    return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: "", cognome: first, partner };
  }

  // 3+ parole
  if (COMPOUND_SURNAME_PREFIXES.has(tokens[0].toLowerCase())) {
    if (tokens.length === 3 && isUnambiguousGivenNameToken(tokens[2])) {
      return {
        tipoCliente: "privato",
        ragioneSociale: "",
        referenteAziendale: "",
        nome: tokens[2],
        cognome: `${tokens[0]} ${tokens[1]}`,
        partner,
      };
    }
    return { tipoCliente: "privato", ragioneSociale: "", referenteAziendale: "", nome: "", cognome: first, partner };
  }

  return {
    tipoCliente: "privato",
    ragioneSociale: "",
    referenteAziendale: "",
    nome: tokens[0],
    cognome: tokens.slice(1).join(" "),
    partner,
  };
}

/** Estrae tutte le email valide (escludendo segreteria / Google Calendar) da testo + attendees. */
function extractEmails(
  haystack: string,
  explicitEmail?: string,
  attendees?: Array<{ email?: string; displayName?: string }>
): string[] {
  const found: string[] = [];
  const seen = new Set<string>();
  const add = (raw?: string) => {
    const e = String(raw || "").trim().replace(/[,;.)]+$/, "");
    if (!e || !e.includes("@")) return;
    const lower = e.toLowerCase();
    if (INTERNAL_EMAILS.has(lower)) return;
    if (INTERNAL_EMAIL_DOMAINS.some((d) => lower.endsWith(`@${d}`) || lower.endsWith(`.${d}`))) return;
    if (!seen.has(lower)) {
      seen.add(lower);
      found.push(e);
    }
  };

  add(explicitEmail);
  // Separa eventuali numeri di telefono incollati prima dell'email (es. 3475111213alberto.colletto@outlook.it)
  const separated = haystack.replace(/(\d{8,12})([a-zA-Z][a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, "$1 $2");
  const matches = separated.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi) || [];
  for (const m of matches) add(m);

  for (const att of attendees || []) {
    add(att?.email);
  }
  return found;
}

/** Estrae tutti i numeri di telefono (italiani e internazionali, anche incollati al testo). */
function extractPhones(text: string): { primary?: string; allNormalized: string[]; strippedText: string } {
  // Separa telefono incollato prima di un'email o subito dopo una parola
  let working = text
    .replace(/(\d{8,12})([a-zA-Z][a-zA-Z0-9._%+-]*@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/g, "$1 $2")
    .replace(/([a-zA-Z])((?:\+|00)?3\d{8,10})(?!\d)/g, "$1 $2");

  // Protegge temporaneamente codici contratto (es. "45.27", "70.26") e date numeriche ("12.12.26")
  // così un telefono che li precede (es. "+39 340 512 3208 45.27") non può mai inglobarne le cifre!
  const protectedTokens: string[] = [];
  const protect = (re: RegExp) => {
    working = working.replace(re, (m) => {
      const idx = protectedTokens.push(m) - 1;
      return ` __PROT${idx}__ `;
    });
  };
  protect(/\b\d{1,2}\s*[./-]\s*\d{1,2}\s*[./-]\s*\d{2,4}\b/g);
  protect(/(?<![\d.])\b\d{1,3}\.(?:25|26|27|28|29)\b(?!\.\d)/g);
  protect(/\b202[4-9]\b/g);

  const rawMatches: string[] = [];

  // 1a. Numeri italiani con prefisso esplicito +39 / 0039 (massimo 10-11 cifre nazionali)
  const itIntlRegex = /(?<!\d)(?:\+|00)39[\s-]?(?:3\d{2}(?:[\s-]?\d){6,8}|0\d{1,3}(?:[\s-]?\d){5,8})(?!\d)/g;
  working = working.replace(itIntlRegex, (m) => {
    const trimmed = m.trim();
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length >= 11 && digits.length <= 15) {
      rawMatches.push(trimmed);
      return " ";
    }
    return m;
  });

  // 1b. Altri numeri internazionali con + o 00 (es. +44 7988 694695, +33 6 62 84 93 36, 00491771893253)
  const intlRegex = /(?<!\d)(?:\+|00)\d{1,3}(?:[\s-]?\d){7,13}(?!\d)/g;
  working = working.replace(intlRegex, (m) => {
    const trimmed = m.trim();
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length >= 9 && digits.length <= 16) {
      rawMatches.push(trimmed);
      return " ";
    }
    return m;
  });

  // 2. Cellulari italiani 3xx (anche 9 cifre per refuso o spaziati in 4 blocchi tipo 338 86 15 278)
  const itMobileRegex = /(?<!\d)3\d{2}(?:[\s-]?\d{2,4}){2,3}(?!\d)|(?<!\d)3\d{8,10}(?!\d)/g;
  working = working.replace(itMobileRegex, (m) => {
    const trimmed = m.trim();
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length >= 9 && digits.length <= 11) {
      rawMatches.push(trimmed);
      return " ";
    }
    return m;
  });

  // 3. Fissi italiani / UK / US (081 7148768, 07923197366, 7273593143)
  const landlineOrForeignRegex = /(?<!\d)0\d{1,3}[\s-]?\d{5,8}(?!\d)|(?<!\d)[1-9]\d{9,10}(?!\d)/g;
  working = working.replace(landlineOrForeignRegex, (m) => {
    const trimmed = m.trim();
    const digits = trimmed.replace(/\D/g, "");
    if (digits.length >= 9 && digits.length <= 12) {
      rawMatches.push(trimmed);
      return " ";
    }
    return m;
  });

  // Ripristina i token protetti nel testo residuo
  working = working.replace(/__PROT(\d+)__/g, (_, i) => protectedTokens[Number(i)] || "");

  const allNormalized: string[] = [];
  const seen = new Set<string>();
  for (const r of rawMatches) {
    const norm = normalizePhoneKey(r);
    if (norm && !seen.has(norm)) {
      seen.add(norm);
      allNormalized.push(norm);
    }
  }

  return {
    primary: rawMatches[0] || undefined,
    allNormalized,
    strippedText: working,
  };
}

/** Rileva promemoria operativi interni dello staff che NON rappresentano clienti CRM. */
function isInternalStaffMemo(cleanSummary: string, descText: string): boolean {
  const s = cleanSummary.replace(/^x\s+/i, "").trim();
  if (!s) return false;
  // Salvaguarda veri eventi cliente (es. "Sala Tufo riunione condominio con aperitivo")
  if (REAL_CUSTOMER_EVENT_GUARD_RE.test(s)) return false;
  if (/^bni\b/i.test(s)) return true;
  if (/^no\s+(?:eventi|app(?:untament[oi]|\.)?|simona|antonio|rosaria|roberto)\b/i.test(s)) return true;
  if (/^rosaria\s+(?:app\.?\s*dentista|assente)\b/i.test(s)) return true;
  if (
    /\b(?:app\.?\s*dentista|visite\s+mediche|metti\s+macchina\s+in\s+carica|sistema\s+nuovi\s+link|riunione\s+di\s+cond(?:ominio)?|app\.?\s*commercialista|app\.?\s*rappresentante|app\.?\s*agenzia\s+musicale|lezione\s+dominic|20\s+anni\s+de\s+la\s+terra\s+degli\s+aranci|energy\s+flows|chiusura\s+segreteria|prove\s+stefania)\b/i.test(
      s
    )
  ) {
    return true;
  }
  if (CONDOMINIO_ALONE_RE.test(s) && !/\b(?:sala\s+(?:bianca|tufo)|aperitivo|pax|persone)\b/i.test(s)) {
    return true;
  }
  if (/^open\s*day$/i.test(s) && !descText) return true;
  return false;
}

/** Estrae dati strutturati da Google Appointment Schedule (`Prenotato da`, `Tipologia`, `Data/periodo`, `Presenza o Call`). */
function extractFromBookingSchedule(
  summary: string,
  descText: string
): {
  name?: string;
  eventTypeHint?: string;
  dataEventoPresunta?: string;
  modalita?: "In presenza" | "Video Call" | "Call";
} {
  let name: string | undefined;
  let eventTypeHint: string | undefined;
  let dataEventoPresunta: string | undefined;
  let modalita: "In presenza" | "Video Call" | "Call" | undefined;

  const typeMatch = /Tipologia di evento\s*[:\-]?\s*([^\n]+)/i.exec(descText);
  if (typeMatch) {
    eventTypeHint = typeMatch[1]
      .replace(/Data(?:\s+ricevimento|\/periodo).*$/i, "")
      .trim()
      .slice(0, 80);
  }

  const dateMatch =
    /(?:Data\/periodo dell['’]?evento|Data ricevimento)\s*[:\-]?\s*([^\n]+)/i.exec(descText);
  if (dateMatch) {
    const cleaned = dateMatch[1]
      .replace(/Specificare modalit.*$/i, "")
      .replace(/Presenza o Call.*$/i, "")
      .trim()
      .slice(0, 60);
    if (cleaned) dataEventoPresunta = cleaned;
  }

  const modMatch =
    /(?:infrasettimanali\.|Presenza o Call)\s*[:\-]?\s*([^\n]+)/i.exec(descText);
  if (modMatch) {
    const rawMod = modMatch[1].replace(/Un nostro responsabile.*$/i, "").trim().toLowerCase();
    if (/video\s*call|meet|zoom/.test(rawMod)) modalita = "Video Call";
    else if (/\bcall\b|telefon/.test(rawMod)) modalita = "Call";
    else if (/presenza|villa|sede/.test(rawMod)) modalita = "In presenza";
  }

  // Pattern 1: "Prenotato da <Nome Cognome> <email> <tel>"
  const bookedByMatch = /Prenotato da\s+([^\n]+)/i.exec(descText);
  if (bookedByMatch) {
    let line = bookedByMatch[1];
    line = line
      .replace(/Tipologia di evento.*$/i, "")
      .replace(/Data(?:\s+ricevimento|\/periodo).*$/i, "")
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}.*$/i, "")
      .replace(/(?:\+|00)?\d[\d\s.-]{7,}.*$/i, "")
      .trim();
    // "Pasquale - per conto di Cristina Di Girolamo Evangelista" -> "Cristina Di Girolamo Evangelista"
    const perConto = /per\s+conto\s+di\s+(.+)$/i.exec(line);
    if (perConto && perConto[1].trim().length >= 3) {
      line = perConto[1].trim();
    }
    line = line.replace(/^[-–—:,\s]+|[-–—:,\s]+$/g, "").trim();
    if (line.length >= 2 && /[a-zA-ZÀ-ÿ]{2,}/.test(line)) {
      name = line;
    }
  }

  // Pattern 2: parentesi finale su titoli booking standard
  if (
    !name &&
    /(?:Appuntamento a La Terra degli Aranci|Definizione ricevimento matrimonio)/i.test(summary)
  ) {
    const parens = [...summary.matchAll(/\(([^()]+)\)/g)];
    if (parens.length > 0) {
      const last = parens[parens.length - 1][1].trim();
      const perConto = /per\s+conto\s+di\s+(.+)$/i.exec(last);
      const candidate = (perConto ? perConto[1] : last).trim();
      if (
        candidate.length >= 2 &&
        !/^(?:mar-lug|ago-dic|gen-feb|\d)/i.test(candidate) &&
        /[a-zA-ZÀ-ÿ]{2,}/.test(candidate)
      ) {
        name = candidate;
      }
    }
  }

  return { name, eventTypeHint, dataEventoPresunta, modalita };
}

const IT_MONTHS_PATTERN =
  "(?:gennaio|genn?\\.?|febbraio|febb?\\.?|marzo|mar\\.?|aprile|apr\\.?|maggio|magg?\\.?|giugno|giu\\.?|luglio|lug\\.?|agosto|ago\\.?|settembre|sett?\\.?|ottobre|otto?\\.?|novembre|novebrr|nov\\.?|dicembre|dic\\.?)";

const NOISE_ONLY_TOKENS = new Set([
  "cliente",
  "clienti",
  "app",
  "appuntamento",
  "visita",
  "sopralluogo",
  "call",
  "videocall",
  "meeting",
  "def",
  "definizione",
  "conferma",
  "conf",
  "opzione",
  "optione",
  "scadenza",
  "scad",
  "matr",
  "matri",
  "matrimonio",
  "ricevimento",
  "prenotato",
  "batt",
  "batte",
  "battesimo",
  "com",
  "comun",
  "comunione",
  "compl",
  "comp",
  "compleanno",
  "laurea",
  "festa",
  "evento",
  "privato",
  "aziendale",
  "sala",
  "bianca",
  "tufo",
  "giardino",
  "pagodina",
  "vp",
  "tda",
  "st",
  "sb",
  "sbc",
  "sbp",
  "stc",
  "stp",
  "ore",
  "sera",
  "serale",
  "pranzo",
  "cena",
  "location",
  "esclusiva",
  "semiesclusiva",
  "pax",
  "persone",
  "adulti",
  "bambini",
  "assaggio",
  "assaggi",
  "sposi",
  "amici",
  "amica",
  "amico",
  "ok",
  "si",
  "no",
  "x",
  "e",
  "o",
  "di",
  "del",
  "della",
  "dei",
  "per",
  "con",
  "a",
  "al",
  "da",
  "in",
  "il",
  "la",
  "lo",
  "le",
  "i",
  "gli",
  "un",
  "una",
  "dettagli",
  "ultimi",
  "menu",
  "buffet",
  "rito",
  "villa",
]);

/** Estrae il nome pulito da un titolo libero di Google Calendar scartando date, turni, sale, causali e telefoni. */
function cleanFreeformSummaryToName(summaryAfterPhones: string): string {
  let s = summaryAfterPhones;

  // 1. Rimuovi email ed eventuali residui di dominio (es. "outlook.it")
  s = s
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, " ")
    .replace(/\b(?:gmail|outlook|hotmail|libero|yahoo|icloud|virgilio|alice|pec)\.(?:com|it|eu|de)\b/gi, " ");

  // 2. Salva eventuali parentesi come fallback estremo solo se fuori non resta nulla, poi rimuovi (...) e parentesi aperte troncate
  const parenContents = [...s.matchAll(/\(([^()]*)\)/g)].map((m) => m[1].trim());
  s = s.replace(/\([^()]*\)/g, " ").replace(/\([^()]*$/g, " ");

  // 3. Rimuovi marcatori iniziali (?, X, VP), `X` finale storico 2023, numeri contratto incollati (es. "20.27Cilio") e causali incollate a cifre (es. "batte13")
  s = s
    .replace(/^\?+\s*/g, "")
    .replace(/^x\s+/i, "")
    .replace(/\s+x\s*$/i, "")
    .replace(/^VP\s*[-:]?\s*/i, "")
    .replace(/(?<![\d.])\b\d{1,3}\.(?:25|26|27|28|29)(?=[A-Za-zÀ-ÿ])/g, " ")
    .replace(/(?<![\d.])\b\d{1,3}\.(?:25|26|27|28|29)\b(?!\.\d)/g, " ")
    .replace(/\b(batte|batt|matr|comun|compl)(\d{1,2})\b/gi, "$1 $2");

  // 4. Rimuovi PRIMA le frasi operative lunghe e i nomi location/spazi (prima dei singoli token "app"/"appuntamento")
  s = s
    .replace(/\bsecondo\s+app\.?\s+bloccare\s+e\s+organizzare\s+menu\b/gi, " ")
    .replace(/\bbloccare\s+e\s+organizzare\s+menu\b/gi, " ")
    .replace(/\brichiama\s+per\s+un\s+nuovo\s+appuntamento\b/gi, " ")
    .replace(/\bchiamare\s+al\s+tel\.?\b/gi, " ")
    .replace(/\bfare\s+sapere\s+ai\s+sigg\.?\s+([A-ZÀ-Ÿ][a-zà-ÿ']+).*$/i, "$1")
    .replace(/\bdel\s+gruppo\s+di\b.*$/i, " ")
    .replace(/\bamica\s+di\s+([A-Za-zÀ-ÿ'\s]+)$/i, "$1")
    .replace(/\bamica\s+(?:roberto|rosaria)\b/gi, " ")
    .replace(/\bper\s+ultimi\s+dettagli\b/gi, " ")
    .replace(/\bseconda\s+visita\b/gi, " ")
    .replace(/\b2\s+app\.?\b/gi, " ")
    .replace(/\bsec\.?\s+app\.?\b/gi, " ")
    .replace(/\b(?:a\s+)?la\s+terra\s+degli\s+aranci\b\.?/gi, " ")
    .replace(/\bvilla\s+pagodina\b/gi, " ")
    .replace(/\bsala\s+bianca\b/gi, " ")
    .replace(/\bsala\s+tufo(?:\s*\d)?\b/gi, " ")
    .replace(/\bevento\s+in\s+giardino\b/gi, " ")
    .replace(/\bgiardino\s+degli\s+agrumi\b/gi, " ")
    .replace(/\b(?:tutta|intera)\s+la\s+(?:struttura|villa|location)\b/gi, " ")
    .replace(/\bchiesa\s+san\s*benedetto\b/gi, " ")
    .replace(/\besclusiva\s+location\b/gi, " ")
    .replace(/\bsemi\s*-?\s*esclusiv[aoe]?\b/gi, " ")
    .replace(/\besclusiva\b/gi, " ")
    .replace(/\b(?:sbc|sbp|stc|stp)\b/gi, " ")
    .replace(/\b(?:S\.B\.|S\.T\.|SB|ST)\b/g, " ")
    .replace(/\b(?:no\s+)?rito\s+in\s+villa\b/gi, " ")
    .replace(/\bno\s+rito\b/gi, " ")
    .replace(/\bscadenza\s+op[zt]ione\b/gi, " ")
    .replace(/\bscad\.?\s+op[zt]ione\b/gi, " ")
    .replace(/\bopzione\s+verbale\b/gi, " ")
    .replace(/\bacconto\s+e\s+definizione\b/gi, " ")
    .replace(/\b(?:ricevimento|icevimento)(?:\s+di\s+matrimonio)?(?:\s+prenotato)?\b/gi, " ")
    .replace(/\bpromessa\s+di\s+matrimonio\b/gi, " ")
    .replace(/\bprima\s+comunione\b/gi, " ")
    .replace(/\bunione\s+civile\b/gi, " ")
    .replace(/\bgender\s+rev(?:eal|ail)\b/gi, " ")
    .replace(/\bfesta\s+di\s+pensionamento\b/gi, " ")
    .replace(/\bfesta\s+di\s+laurea\b/gi, " ")
    .replace(/\bcena\s+di\s+famiglia\b/gi, " ")
    .replace(/\bcena\s+della\s+vigilia\b/gi, " ")
    .replace(/\bcompl(?:eanno|enno|\.)?\s+(?:adulti|di\s+un\s+anno|1\s+anno)\b/gi, " ")
    .replace(/\bcomp\.?\s+di\s+un\s+anno\b/gi, " ")
    .replace(/\b\d+\s+anni\s+di\s+matri?(?:monio)?\b/gi, " ")
    .replace(/\bann\.?\s*\.?\s*di\s+matrimonio\b/gi, " ")
    .replace(/\bdi\s+matrimonio\b/gi, " ")
    .replace(/\bevento\s+(?:aziendale|privato|bambini|pop\s*up)\b/gi, " ")
    .replace(/\bfesta\s+(?:bambini|\d+\s+anni)\b/gi, " ")
    .replace(/\b(?:i|1[°º]?)\s+(?:comun\.?|com\.?|compl\.?)\b/gi, " ")
    .replace(/\b(?:app\.?\s*)?rosaria\s+call\.?\b/gi, " ")
    .replace(/\bassaggio\s+sposi(?:\s+di\s+wedding)?\b/gi, " ")
    .replace(/\b\d*\s*assaggi?\s+matr\.?\b/gi, " ")
    .replace(/\bfratello\s+e\s+sorella\b/gi, " ");

  // 5. Rimuovi prefissi di appuntamento anche se incollati al cognome (es. "App.alfani", "App.grasso", "App.d Agostino", "App.I com", "app,to")
  s = s
    .replace(/^(?:secondo|2[°º]?|sec\.?)\s+app+\b\.?/gi, " ")
    .replace(/(?:^|\s)app+\s*[.,]\s*(?:to|cliente)\b\.?/gi, " ")
    .replace(/(?:^|\s)app+\s*\.\s*(?=[a-zA-ZÀ-ÿ])/gi, " ")
    .replace(/\b(?:appuntamento|appp|app\.?to|app,to|app)\b\.?/gi, " ");

  // 6. Rimuovi date numeriche, giorni/mesi (solo anni veri 2024-2029 o 25-29, mai '18' o '100'!), orari e conteggi ospiti
  const yearSuffix = "(?:\\s+(?:202[4-9]|2[5-9]))?";
  const dayMonthRe = new RegExp(
    `\\b\\d{1,2}\\s*(?:(?:o|e|/)\\s*\\d{1,2}\\s*)?${IT_MONTHS_PATTERN}${yearSuffix}\\b`,
    "gi"
  );
  const gluedDayMonthRe = new RegExp(`\\b\\d{1,2}${IT_MONTHS_PATTERN}\\b`, "gi");
  const monthOnlyRe = new RegExp(
    `\\b(?:(?:di|del|a|per)\\s+)?${IT_MONTHS_PATTERN}(?:\\s*/\\s*${IT_MONTHS_PATTERN})?${yearSuffix}\\b`,
    "gi"
  );

  s = s
    .replace(/\b\d{1,2}\s*[./-]\s*\d{1,2}(?:\s*[./-]\s*\d{2,4})?\b\.?/g, " ")
    .replace(/\b\d{1,2}\.\d{3}\b/g, " ") // refusi tipo 2.628 (2.6.28)
    .replace(/\b(?:circa\s+)?\d{1,3}\s*(?:pax|persone|invitati|ospiti|adulti|bambini|bamb\.?|pp)\b/gi, " ")
    .replace(/\bpax\s*\d{1,3}\b/gi, " ")
    .replace(/\b(?:pi[uù]|\+)\s*bambini\b/gi, " ")
    .replace(dayMonthRe, " ")
    .replace(gluedDayMonthRe, " ")
    .replace(monthOnlyRe, " ")
    .replace(/\b(?:primavera|estate|autunno|inverno)\b/gi, " ")
    .replace(/\b(?:luned[iì]|marted[iì]|mercoled[iì]|gioved[iì]|venerd[iì]|sabato|domenica)\b/gi, " ")
    .replace(/\b(?:ore|h\.?)\s*\d{1,2}(?:[:.,]\d{2})?\b/gi, " ")
    .replace(/\bore\b/gi, " ")
    .replace(/\b\d{1,2}:\d{2}\b/g, " ")
    .replace(/\b(?:202[4-9])\b/g, " ");

  // 7. Rimuovi singole parole di causale, turno, sala, età/ordinali e residui ospiti
  s = s
    .replace(/\b(?:1|7|18|20|25|30|40|50|60|70|80|90)\s*(?:°|º|mo|esimo|esi|anni)\b/gi, " ")
    .replace(/\b\d{1,2}[°º]\b/g, " ")
    .replace(/\b(?:pax|esimo|esi|adulti|bambini|bamb\.?|persone|invitati|ospiti)\b\.?/gi, " ")
    .replace(/\b(?:visita|sopralluogo|incontro|video\s*call|videocall|call|meeting|colloquio)\b\.?/gi, " ")
    .replace(/\b(?:definizione|definiz\.?|def\.?|conferma|conf\.?|contratto|scadenza|scad\.?|opzione|optione)\b\.?/gi, " ")
    .replace(/\b(?:matrimonio|matrimono|matrim\.?|matri\.?|matr\.?|mart(?=\s|$)|nozze|wedding|sposi)\b\.?/gi, " ")
    .replace(/\b(?:battesimo|battesim|batte(?=\s|\d|$)|batt\.?|comunione|comun\.?|com\.?|cresima|laurea|lauerea)\b\.?/gi, " ")
    .replace(/\b(?:compleanno|complenno|compl\.?|comp\.?|anniversario|anniv\.?|ann\.?|promessa|festa|party|evento|aziendale|privato|burraco|brunch|buffet|amici|amico|tel\.?)\b\.?/gi, " ")
    .replace(/\b(?:sera|serale|serali|pranzo|cena|mattina|pomeriggio|giorno|intera\s+giornata|tufo|bianca|giardino|pagodina)\b\.?/gi, " ")
    .replace(/\b(?:sig\.?a?|sigg\.?|dott\.?ssa?|dott\.?)\b\.?/gi, " ");

  // 8. Normalizza separatori: underscore = coppia, rimuovi numeri residui isolati e punteggiatura ai bordi
  s = s
    .replace(/_/g, " & ")
    .replace(/\b\d+\b/g, " ")
    .replace(/[|•?!+:,;/\\]+/g, " ")
    .replace(/\s+-\s+/g, " - ")
    .replace(/\s+/g, " ")
    .trim();

  // Rimuovi connettivi orfani ai bordi (preservando Di/De/Del/Della/La/Lo all'inizio se seguiti da un cognome)
  let prev = "";
  while (s !== prev) {
    prev = s;
    s = s
      .replace(/^[-–—.\s]+|[-–—.\s]+$/g, "")
      .replace(/^(?:per|con|a|al|ai|in|o|e|&|su)\s+/i, "")
      .replace(/\s+(?:per|con|a|al|ai|in|o|e|&|di|del|della|dei|su|da)$/i, "")
      .trim();
  }

  // Corregge "d Agostino" -> "D'Agostino"
  s = s.replace(/\b([dD])\s+([A-ZÀ-Ÿ][a-zà-ÿ]{2,})/g, "$1'$2");

  // Filtra eventuali singoli token di solo rumore
  const meaningfulTokens = s
    .split(/\s+/)
    .filter((tok) => {
      const bare = tok.replace(/[^a-zA-ZÀ-ÿ]/g, "").toLowerCase();
      return bare.length >= 2 && !NOISE_ONLY_TOKENS.has(bare);
    });

  if (meaningfulTokens.length === 0) {
    // Prova eventuale parentesi non operativa (es. "(Sabrina)" o "(Vitale)")
    for (const p of parenContents) {
      const pClean = p.trim();
      if (
        pClean.length >= 2 &&
        !/\b(?:acc|rob|anto|ssn|rosaria|roberto|pax|sala|tufo|bianca|pagodina|wedding|open|wapp|chiedere|preventivo|cliente|amici|amica|zia|figlia|cugina|festeggiata|germania|marano|ruesch|unione|nov|mar|lug|serali|st\b|sb\b)\b/i.test(
          pClean
        ) &&
        !/\d{4,}/.test(pClean) &&
        /[a-zA-ZÀ-ÿ]{2,}/.test(pClean)
      ) {
        return pClean;
      }
    }
    return "";
  }

  return s;
}

const GENERIC_EMAIL_LOCAL_PARTS = new Set([
  "info",
  "admin",
  "segreteria",
  "prenotazioni",
  "ufficio",
  "amministrazione",
  "contatti",
  "contact",
  "support",
  "staff",
  "hello",
  "ciao",
  "noreply",
  "no-reply",
  "booking",
  "eventi",
  "events",
  "marketing",
  "commerciale",
  "vendite",
  "direzione",
  "pec",
  "studio",
  "team",
  "wedding",
  "matrimonio",
  "mail",
  "email",
  "postmaster",
]);

/** Nomi propri italiani e internazionali comuni per riconoscere email attaccate tipo `silviagrieco02@` o `iovanegelsomina@`. */
const COMMON_GIVEN_NAMES = [
  "mariacristina",
  "mariaantonietta",
  "mariagrazia",
  "annachiara",
  "annamaria",
  "annapaola",
  "gianmarco",
  "gianluca",
  "pierluigi",
  "giampiero",
  "francesca",
  "alessandra",
  "alessandro",
  "gelsomina",
  "valentina",
  "raffaele",
  "raffaella",
  "stefania",
  "federica",
  "federico",
  "eleonora",
  "giuliana",
  "giovanna",
  "giovanni",
  "salvatore",
  "pasquale",
  "domenico",
  "emanuela",
  "emanuele",
  "cristina",
  "patrizia",
  "veronica",
  "beatrice",
  "lucrezia",
  "mathilde",
  "marianna",
  "giuseppe",
  "vincenzo",
  "roberto",
  "roberta",
  "claudia",
  "claudio",
  "daniela",
  "daniele",
  "antonia",
  "antonio",
  "martina",
  "martino",
  "martina",
  "alberto",
  "adriano",
  "carmine",
  "riccardo",
  "filippo",
  "michela",
  "michele",
  "gaetano",
  "andrea",
  "alessia",
  "alessio",
  "silvia",
  "silvio",
  "chiara",
  "serena",
  "simona",
  "simone",
  "matteo",
  "davide",
  "giulia",
  "giulio",
  "marina",
  "marino",
  "lorena",
  "monica",
  "sabrina",
  "vanessa",
  "viviana",
  "assunta",
  "aurelio",
  "rebecca",
  "stefano",
  "biagio",
  "fausto",
  "paola",
  "paolo",
  "laura",
  "elena",
  "elisa",
  "alice",
  "erika",
  "erica",
  "giada",
  "marco",
  "mario",
  "luigi",
  "bruno",
  "luca",
  "sara",
  "anna",
  "rita",
  "rosa",
  "rosa",
  "luca",
  "enzo",
  "ciro",
  "olga",
  "zaira",
  "naike",
  "denise",
  "alysha",
  "gisela",
  "hiten",
  "weronika",
].sort((a, b) => b.length - a.length);

/**
 * Estrae nome e cognome da un indirizzo email SOLO quando è riconoscibile con alta certezza:
 * 1. Formato esplicito separato (`erika.rampini@`, `alice.bellinilucini@`, `vio.sansone@`) -> quality 45
 * 2. Iniziale + cognome (`c.rastelli@`, `b.coco@`) -> quality 40
 * 3. Nome proprio riconoscibile + cognome uniti (`silviagrieco02@`, `iovanegelsomina@`, `paolabiancospino96@`) -> quality 38
 * Rifiuta email generiche (`info@`, `admin@`) e nickname ambigui (`lazlo0708@`, `kmemccabe@`) restituendo `null`.
 */
export function extractNameFromEmail(email?: string | null): {
  nome: string;
  cognome: string;
  displayName: string;
  quality: number;
} | null {
  const raw = String(email || "").trim().toLowerCase();
  if (!raw || !raw.includes("@")) return null;
  const [localRaw] = raw.split("@");
  if (!localRaw) return null;
  if (GENERIC_EMAIL_LOCAL_PARTS.has(localRaw)) return null;

  // Caso 1 & 2: parti separate da punto, underscore o trattino (es. erika.rampini, c.rastelli, chiara-danna)
  if (/[._-]/.test(localRaw)) {
    const parts = localRaw
      .split(/[._-]+/)
      .map((p) => p.replace(/\d+/g, "").trim())
      .filter(Boolean);

    if (parts.length >= 2) {
      const first = parts[0];
      const rest = parts.slice(1).filter((p) => /^[a-z]{2,}$/i.test(p));
      if (rest.length >= 1) {
        // Caso 2: iniziale + cognome (es. c.rastelli -> C. Rastelli, b.coco -> B. Coco)
        if (/^[a-z]$/i.test(first) && rest[0].length >= 4 && !GENERIC_EMAIL_LOCAL_PARTS.has(rest[0])) {
          const initial = `${first.toUpperCase()}.`;
          const surname = rest.map((r) => smartTitleCase(r)).join(" ");
          return {
            nome: initial,
            cognome: surname,
            displayName: `${initial} ${surname}`,
            quality: 40,
          };
        }
        // Caso 1: nome + cognome chiari (es. erika.rampini, alice.bellinilucini, vio.sansone)
        if (
          /^[a-z]{3,}$/i.test(first) &&
          rest[0].length >= 3 &&
          !GENERIC_EMAIL_LOCAL_PARTS.has(first) &&
          !GENERIC_EMAIL_LOCAL_PARTS.has(rest[0]) &&
          !/^(?:avv|dott|ing|arch|prof|sig|dr)$/i.test(first)
        ) {
          const nome = smartTitleCase(first);
          const cognome = rest.map((r) => smartTitleCase(r)).join(" ");
          return {
            nome,
            cognome,
            displayName: `${nome} ${cognome}`,
            quality: 45,
          };
        }
        // Gestisce prefisso professionale tipo avv.andreacesareo@...
        if (/^(?:avv|dott|ing|arch|prof|sig|dr)$/i.test(first) && rest.length >= 1) {
          const inner = extractNameFromEmail(`${rest.join("")}@example.com`);
          if (inner) return inner;
        }
      }
    }
  }

  // Caso 3: nome proprio noto + cognome uniti senza separatore (es. silviagrieco02 -> Silvia Grieco, iovanegelsomina -> Gelsomina Iovane)
  const alphaOnly = localRaw.replace(/[^a-z]/g, "");
  if (alphaOnly.length >= 8 && alphaOnly.length <= 28) {
    for (const given of COMMON_GIVEN_NAMES) {
      if (given.length < 4) continue;
      // Nome all'inizio + cognome (>= 4 lettere)
      if (alphaOnly.startsWith(given)) {
        const tail = alphaOnly.slice(given.length);
        if (tail.length >= 4 && /[aeiouy]/.test(tail)) {
          const nome = smartTitleCase(given);
          const cognome = smartTitleCase(tail);
          return {
            nome,
            cognome,
            displayName: `${nome} ${cognome}`,
            quality: 38,
          };
        }
      }
      // Cognome (>= 4 lettere) + Nome alla fine (es. iovanegelsomina -> Gelsomina Iovane)
      if (alphaOnly.endsWith(given)) {
        const head = alphaOnly.slice(0, alphaOnly.length - given.length);
        if (head.length >= 4 && /[aeiouy]/.test(head)) {
          const nome = smartTitleCase(given);
          const cognome = smartTitleCase(head);
          return {
            nome,
            cognome,
            displayName: `${nome} ${cognome}`,
            quality: 38,
          };
        }
      }
    }
  }

  return null;
}

/** Parsing intelligente completo di un evento Google Calendar. */
export function parseSmartGCalEvent(input: SmartGCalParseInput): SmartGCalParseResult {
  const summary = String(input.summary || "").replace(/\s+/g, " ").trim();
  const descRaw = String(input.description || "").trim();
  const descText = decodeHtmlToText(descRaw);
  const rawLoc = `${input.location || ""} ${input.calendarName || ""} ${summary} ${descText}`.toLowerCase();
  const cleanSummary = summary.replace(/^\?+\s*/, "").trim();

  // 1. Estrazione email e telefoni (da summary + descrizione + attendees)
  const haystack = `${summary}\n${descText}`;
  const allEmails = extractEmails(haystack, input.email, input.attendees);
  const phonesInSummary = extractPhones(summary);
  const phonesInDesc = extractPhones(descText);

  const allPhonesSet = new Set<string>([...phonesInSummary.allNormalized, ...phonesInDesc.allNormalized]);
  const allPhones = Array.from(allPhonesSet);
  const primaryPhone = phonesInSummary.primary || phonesInDesc.primary;

  // 2. Estrazione dati strutturati dal booking widget Google ("Prenotato da")
  const bookingInfo = extractFromBookingSchedule(summary, descText);

  // 3. Classificazione event_kind
  // Regola operativa (Call 15/12/2026): il prefisso `?` su Google Calendar NON è un'opzione,
  // ma una "Conferma senza acconto" (data certa fissata in attesa di versamento).
  const isInternal = isInternalStaffMemo(cleanSummary, descText);
  const isAmici = !isInternal && /\bAMIC[OI]\b/i.test(`${summary} ${descText}`);
  const isOptionDeadline =
    /\b(?:scad(?:enza|ednza|enxa|\.)?\s+op[zt]ion[ei]?)\b/i.test(summary) ||
    /^scad(?:enza|ednza|enxa)\b/i.test(cleanSummary);
  const isExplicitOptionPrefix = /^\??\s*op[zt]ion[ei]\b/i.test(summary);
  const isQuestionMarkUnpaid =
    !isInternal && !isAmici && !isOptionDeadline && !isExplicitOptionPrefix && /^\?+/.test(summary);
  const isTrueOption =
    !isInternal &&
    (isOptionDeadline || isExplicitOptionPrefix || (!isQuestionMarkUnpaid && rawLoc.includes("opzione verbale")));

  const isBookingWidgetApp =
    /(?:Appuntamento a La Terra degli Aranci|Definizione ricevimento matrimonio)/i.test(cleanSummary);

  const isAppuntamentoSummary =
    isBookingWidgetApp ||
    /\b(?:appuntamento|visita|seconda\s+visita|sopralluogo|video\s*call|videocall|call|meeting|colloquio)\b/i.test(
      cleanSummary
    ) ||
    /^(?:x\s+)?(?:secondo\s+|2[°º]?\s+|sec\.?\s+)?app+(?:\s|$|\.|,|to\b|cliente\b)/i.test(cleanSummary) ||
    /\b(?:definizione|definiz\.?|def\.)\b/i.test(cleanSummary) ||
    /^(?:conferma|assaggio|\d+\s+assaggi|chiamare\s+al\s+tel|richiama|fare\s+sapere|acconto\s+e\s+definizione|contratto\s+matr)\b/i.test(
      cleanSummary
    );

  const isAppuntamento =
    !isInternal && !isTrueOption && !isAmici && !isQuestionMarkUnpaid && isAppuntamentoSummary;

  const eventKind: SmartEventKind = isInternal
    ? "interno"
    : isAmici
      ? "amici"
      : isTrueOption
        ? "opzione"
        : isAppuntamento
          ? "appuntamento"
          : "evento";

  // 4. Riconoscimento Location / Spazio (nuove sigle SBC/SBP/STC/STP + espressioni storiche)
  let location: SmartLocation = "laterradegliaranci";
  if (
    input.calendarRole === "villa_pagodina" ||
    rawLoc.includes("villa pagodina") ||
    rawLoc.includes("pagodina") ||
    /^VP\b/i.test(cleanSummary)
  ) {
    location = "villa_pagodina";
  } else if (
    /\b(?:stc|stp)\b|\bsala\s+tufo\b|\btufo\b|\(\s*s\.?t\.?\b/i.test(rawLoc) ||
    /\b(?:S\.T\.|ST)\b/.test(cleanSummary)
  ) {
    location = "sala_tufo";
  } else if (
    /\b(?:sbc|sbp)\b|\bsala\s+bianca\b|\bbianca\b|\(\s*s\.?b\.?\b/i.test(rawLoc) ||
    /\b(?:S\.B\.|SB)\b/.test(cleanSummary)
  ) {
    location = "sala_bianca";
  } else if (
    (rawLoc.includes("evento in giardino") || rawLoc.includes("giardino degli agrumi")) &&
    !/\b(?:matrimonio|nozze|wedding)\b/i.test(rawLoc)
  ) {
    location = "giardino";
  }

  // 5. Riconoscimento Sotto-tipo evento e tipo_evento
  const typeHaystack = `${summary} ${bookingInfo.eventTypeHint || ""} ${descText}`;
  let sottoTipo = "Evento Privato";
  let isWeddingType = false;

  if (isInternal) {
    sottoTipo = "Nota Interna";
  } else if (/\bpromessa(?:\s+di\s+matrimonio)?\b/i.test(typeHaystack)) {
    sottoTipo = "Promessa";
  } else if (
    /\b(?:anniversario|anniv\.?|ann\.\s*\.?\s*(?:di\s+)?matrimonio|\d+\s+anni\s+di\s+matri?)\b/i.test(typeHaystack)
  ) {
    sottoTipo = "Anniversario";
  } else if (/\b(?:battesimo|battesim|batte(?=\s|\d|$)|batt\.?)\b/i.test(typeHaystack)) {
    sottoTipo = "Battesimo";
  } else if (
    /\b(?:prima\s+comunione|i\s+comun\.?|i\s+com\.?|comunione|comun\.?|per\s+com\.?|app\.?\s*com\b)\b/i.test(
      typeHaystack
    )
  ) {
    sottoTipo = "Comunione";
  } else if (/\bcresima\b/i.test(typeHaystack)) {
    sottoTipo = "Cresima";
  } else if (/\b(?:laurea|lauerea)\b/i.test(typeHaystack)) {
    sottoTipo = "Laurea";
  } else if (/\b(?:diciottesimo|18\s*(?:esimo|esi|°|º|mo|anni)|18mo|18°|18\s+compl)\b/i.test(typeHaystack)) {
    sottoTipo = "18 Anni";
  } else if (
    /\b(?:compleanno|complenno|compl\.?|comp\.?(?=\s+di|\s+\d)|(?:1|7|30|40|50|60|70|80)\s*(?:mo|°|º|esimo|anni))\b/i.test(
      typeHaystack
    )
  ) {
    sottoTipo = "Compleanno";
  } else if (
    /\b(?:evento\s+aziendale|aziendale|corporate|pop\s*up|cisalpina|tim\s+motorola|agritalia|medical\s+net|progetto\s+acque|memodo|atis\s+srls|micron|first\s+class|nuove\s+frontiere|napoli\s+woman|aaroi|emac|bottega\s+noce|cipe|sacs|cariparma|iniziativa|partner[-\s]?graf)\b/i.test(
      typeHaystack
    )
  ) {
    sottoTipo = "Evento Aziendale";
  } else if (
    /\b(?:matrimonio|matrimono|matrim\.?|matri\.?|matr\.?|mart(?=\s+\d)|nozze|wedding|sposi|unione\s+civile)\b/i.test(
      typeHaystack
    ) ||
    /wedding/i.test(allEmails.join(" ")) ||
    (!isAppuntamento &&
      /\b(?:ricevimento|icevimento)(?:\s+rito\s+in\s+villa)?(?:\s+prenotato)?\b/i.test(summary))
  ) {
    sottoTipo = "Matrimonio";
    isWeddingType = true;
  } else if (
    /\b(?:festa|gender\s+rev|burraco|brunch|cena\s+di\s+famiglia|cena\s+della\s+vigilia|pensionamento|evento\s+bambini|evento\s+privato)\b/i.test(
      typeHaystack
    )
  ) {
    sottoTipo = "Festa Privata";
  } else if (eventKind === "appuntamento") {
    sottoTipo = "Visita / Appuntamento";
  }

  const tipoEvento: SmartTipoEvento =
    location === "villa_pagodina"
      ? "villa_pagodina"
      : isWeddingType
        ? "wedding"
        : "privato";

  // 6. Estrazione codice contratto progressivo TDA (es. "26.27", "74.26", "1.18") e numero ospiti
  const contractMatch = /(?<![\d.])\b(\d{1,3}\.(?:1[3-9]|2[0-9]|3[0-5]))\b(?!\.\d)/.exec(summary);
  const contractCode = !isOptionDeadline && contractMatch ? contractMatch[1] : undefined;

  const paxMatch =
    /\b(\d{2,3})\s*(?:pax|persone|invitati|ospiti|adulti)\b/i.exec(haystack) ||
    /\bpax\s*(\d{2,3})\b/i.exec(haystack);
  const ospitiPrevisti = paxMatch ? Number(paxMatch[1]) : undefined;

  // 7. Suggerimento turno (nuove sigle SBC/STC/SBP/STP + parole chiave + orario start)
  let turnoHint: "pranzo" | "cena" | "intera_giornata" | undefined;
  if (/\b(?:sbc|stc)\b/i.test(summary)) {
    turnoHint = "cena";
  } else if (/\b(?:sbp|stp)\b/i.test(summary)) {
    turnoHint = "pranzo";
  } else if (/\b(?:sera|serale|cena)\b/i.test(summary)) {
    turnoHint = "cena";
  } else if (/\b(?:pranzo|mattina|brunch)\b/i.test(summary)) {
    turnoHint = "pranzo";
  } else if (input.start) {
    const m = /T(\d{2}):/.exec(input.start);
    if (!m) turnoHint = "intera_giornata";
    else turnoHint = Number(m[1]) >= 16 ? "cena" : "pranzo";
  }

  const badge = resolveHallAndCoverageBadge({
    summary,
    description: descText,
    location,
    turno: turnoHint,
    start: input.start,
    event_kind: eventKind,
    tipo_evento: tipoEvento,
    is_option_deadline: isOptionDeadline,
  });
  const isConteggioChiuso = isConteggioChiusoEvent({
    summary,
    event_kind: eventKind,
    is_option_deadline: isOptionDeadline,
    isInternalMemo: isInternal,
  });

  // 7b. Estrazione campi operativi extra dalle nomenclature della segreteria (acconto, rito, data presunta, modalità, note)
  let accontoNota: string | undefined;
  const accMatch = /\(?\bacc\.?\s*(rob(?:erto)?|anto(?:nio)?|ssn|r)\b\)?/i.exec(summary);
  if (accMatch) {
    const who = accMatch[1].toLowerCase();
    if (who === "ssn") accontoNota = "Acconto versato (Santo Stefano S.r.l.)";
    else if (who.startsWith("anto")) accontoNota = "Acconto versato (Amministrazione)";
    else accontoNota = "Acconto versato (Direzione)";
  }

  let ritoNota: string | undefined;
  const hasUnioneCivile = /\bunione\s+civile\b/i.test(haystack);
  const hasRitoVilla = /\brito\s+in\s+villa\b/i.test(haystack) && !/\bno\s+rito\b/i.test(haystack);
  const hasNoRito = /\bno\s+rito\b/i.test(haystack);
  const chiesaMatch = /\bchiesa\s+([a-zà-ÿ'\s]{3,25})/i.exec(summary);
  if (hasUnioneCivile && hasRitoVilla) ritoNota = "Unione civile · Rito in villa";
  else if (hasUnioneCivile) ritoNota = "Unione civile";
  else if (hasRitoVilla) ritoNota = "Rito in villa";
  else if (hasNoRito) ritoNota = "Solo ricevimento (no rito in villa)";
  else if (chiesaMatch) ritoNota = `Rito religioso (Chiesa ${smartTitleCase(chiesaMatch[1].trim())})`;

  let modalitaAppuntamento = bookingInfo.modalita;
  if (!modalitaAppuntamento && eventKind === "appuntamento") {
    if (/\bvideo\s*call|videocall\b/i.test(summary)) modalitaAppuntamento = "Video Call";
    else if (/\bcall\b/i.test(summary)) modalitaAppuntamento = "Call";
    else if (/\bvisita|sopralluogo\b/i.test(summary)) modalitaAppuntamento = "In presenza";
  }

  let dataEventoPresunta = bookingInfo.dataEventoPresunta;
  if (!dataEventoPresunta && (eventKind === "appuntamento" || isOptionDeadline)) {
    const numericDateInTitle = /\b(\d{1,2}[./-]\d{1,2}(?:[./-]\d{2,4})?)\b/.exec(summary);
    const monthDateRe = new RegExp(
      `\\b((?:\\d{1,2}\\s+)?${IT_MONTHS_PATTERN}(?:\\s+(?:20(?:1[3-9]|2[0-9]|3[0-5])|(?:1[3-9]|2[0-9]|3[0-5])))?)\\b`,
      "i"
    );
    const monthInTitle = monthDateRe.exec(summary);
    const yearOnlyInTitle = /\b(20(?:1[3-9]|2[0-9]|3[0-5]))\b/.exec(summary);
    dataEventoPresunta = numericDateInTitle?.[1] || monthInTitle?.[1] || yearOnlyInTitle?.[1] || undefined;
  }

  const isReturningClient = /\bgi[àa]\s+nostr[ao]\s+cliente\b/i.test(haystack);
  const isOpenDayLead = /\bopen\s*day\b/i.test(haystack);

  // Raccoglie note relazionali pulite dalle parentesi non-booking (es. "Aurora festeggiata", "accompagnati dalla wedding", "zia Lella")
  const notePieces: string[] = [];
  if (!isBookingWidgetApp) {
    for (const m of summary.matchAll(/\(([^()]+)\)/g)) {
      const val = m[1].trim();
      if (!val) continue;
      if (/^acc\.?\s*(?:rob|anto|ssn|r)/i.test(val)) continue;
      if (/^(?:sala\s+(?:tufo|bianca)|villa\s+pagodina|st\s+sera|sb\s+sera|serali|\d+\s*pax|\+?\d[\d\s-]{6,})$/i.test(val)) {
        continue;
      }
      notePieces.push(val);
    }
  }
  if (accontoNota) notePieces.push(accontoNota);
  if (ritoNota) notePieces.push(ritoNota);
  if (modalitaAppuntamento) notePieces.push(`Modalità: ${modalitaAppuntamento}`);
  if (dataEventoPresunta && eventKind === "appuntamento") {
    notePieces.push(`Data/periodo evento: ${dataEventoPresunta}`);
  }
  if (!isBookingWidgetApp && descText && descText.length > 0) {
    notePieces.push(descText);
  }
  const notePulite = notePieces.length > 0 ? Array.from(new Set(notePieces)).join(" · ") : undefined;

  // 8. Estrazione nome cliente pulito + punteggio qualità (Cascata: Form Booking -> Titolo GCal -> Email sicura -> Fallback)
  let rawClientName = "";
  let nameQuality = 0;
  let nameSource: SmartGCalParseResult["name_source"] = "fallback";
  let emailFallbackSplit: { nome: string; cognome: string; displayName: string; quality: number } | null = null;

  if (isInternal) {
    rawClientName = "";
    nameQuality = 0;
    nameSource = "internal";
  } else if (bookingInfo.name) {
    rawClientName = bookingInfo.name;
    nameQuality = 100;
    nameSource = "booking_form";
  } else {
    const cleaned = cleanFreeformSummaryToName(phonesInSummary.strippedText);
    if (cleaned && !isUnknownOrDirtyClientName(cleaned)) {
      rawClientName = cleaned;
      nameSource = "title";
      if (/\s+(?:&|e)\s+/i.test(cleaned)) {
        nameQuality = 90;
      } else {
        const toks = cleaned.split(/\s+/).filter(Boolean);
        const isSingleCompoundSurname =
          toks.length === 2 && COMPOUND_SURNAME_PREFIXES.has(toks[0].toLowerCase());
        nameQuality = toks.length >= 2 && !isSingleCompoundSurname ? 80 : 50;
      }
    } else {
      // Se il titolo non ha un nome pulito, tenta l'estrazione ad alta certezza dalle email trovate
      for (const em of allEmails) {
        const fromMail = extractNameFromEmail(em);
        if (fromMail) {
          emailFallbackSplit = fromMail;
          rawClientName = fromMail.displayName;
          nameQuality = fromMail.quality;
          nameSource = "email";
          break;
        }
      }
    }
  }

  const isAnonymousFallback = !isInternal && (!rawClientName || isUnknownOrDirtyClientName(rawClientName));
  const split = isInternal
    ? { nome: "", cognome: "", displayName: "" }
    : isAnonymousFallback
      ? {
          nome: DEFAULT_UNKNOWN_CLIENT_NAME,
          cognome: "",
          displayName: DEFAULT_UNKNOWN_CLIENT_NAME,
        }
      : emailFallbackSplit
        ? {
            nome: emailFallbackSplit.nome,
            cognome: emailFallbackSplit.cognome,
            partner: undefined,
            displayName: emailFallbackSplit.displayName,
          }
        : splitCleanClientName(rawClientName);

  return {
    event_kind: eventKind,
    tipo_evento: tipoEvento,
    sotto_tipo_evento: sottoTipo,
    location,
    is_verbal_confirmation: isQuestionMarkUnpaid,
    is_unpaid_confirmation: isQuestionMarkUnpaid,
    is_option_deadline: isOptionDeadline,
    is_amici: isAmici,
    is_internal_memo: isInternal,
    client_display_name: split.displayName,
    client_nome: split.nome,
    client_cognome: split.cognome,
    client_partner: split.partner,
    name_quality: isAnonymousFallback ? 0 : nameQuality,
    name_source: isAnonymousFallback ? "fallback" : nameSource,
    is_anonymous_fallback: isAnonymousFallback,
    client_telefono: primaryPhone,
    all_phones: allPhones,
    client_email: allEmails[0],
    all_emails: allEmails,
    contract_code: contractCode,
    ospiti_previsti: ospitiPrevisti,
    turno_hint: turnoHint,
    data_evento_presunta: dataEventoPresunta,
    modalita_appuntamento: modalitaAppuntamento,
    acconto_nota: accontoNota,
    rito_nota: ritoNota,
    note_pulite: notePulite,
    is_returning_client: isReturningClient,
    is_open_day_lead: isOpenDayLead,
    is_conteggio_chiuso: isConteggioChiuso,
    hall_sigla: badge.sigla,
    is_semiesclusiva: badge.isSemiExclusive,
    is_esclusiva_esplicita: badge.isFullLocation,
  };
}
