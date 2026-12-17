/**
 * clientIdentityMerge.ts — Motore puro (client + server) per gestione Dual-Contact CRM:
 *  - Affiancamento automatico doppi cognomi / doppio nome coniuge (caso Erika Rampini / Borghese)
 *  - Unione e deduplicazione multi-telefono e multi-email senza perdita di numeri alternativi
 *  - Classificazione automatica cliente 'azienda' vs 'privato' da Google Calendar
 *
 * Modulo puro: zero I/O, zero import circolari.
 */

import { isUnknownOrDirtyClientName, normalizePhoneKey } from "./gcalSmartParser";

const STOP_IDENTITY_WORDS = new Set([
  "matrimonio",
  "matr",
  "sposi",
  "nozze",
  "wedding",
  "battesimo",
  "comunione",
  "cresima",
  "laurea",
  "festa",
  "compleanno",
  "anniversario",
  "promessa",
  "sala",
  "bianca",
  "tufo",
  "pranzo",
  "cena",
  "sera",
  "mattina",
  "pomeriggio",
  "giardino",
  "giardini",
  "villa",
  "pagodina",
  "tda",
  "evento",
  "eventi",
  "aziendale",
  "azienda",
  "corporate",
  "privato",
  "privata",
  "visita",
  "appuntamento",
  "app",
  "sopralluogo",
  "definizione",
  "definire",
  "cliente",
  "amici",
  "amico",
  "opzione",
  "optione",
  "scadenza",
  "scad",
  "ricevimento",
  "esclusiva",
  "semi",
  "semiesclusiva",
  "acc",
  "acconto",
  "conferma",
  "sig",
  "signora",
  "signore",
  "dott",
  "ing",
]);

const AZIENDA_GCAL_RE = /\b(?:azienda|aziendale|corporate|s\.?r\.?l\.?s?\.?|s\.?p\.?a\.?|s\.?n\.?c\.?|s\.?a\.?s\.?)\b/i;

function foldToken(raw?: string | null): string {
  return String(raw || "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
}

function cleanPart(raw?: string | null): string {
  return String(raw || "").replace(/\s+/g, " ").trim();
}

function isUsefulIdentityText(raw?: string | null): boolean {
  const s = cleanPart(raw);
  if (!s || isUnknownOrDirtyClientName(s)) return false;
  const tokens = s.split(/[\s/&,+]+/).map(foldToken).filter(Boolean);
  if (tokens.length === 0) return false;
  return tokens.some((t) => t.length >= 2 && !/^\d+$/.test(t) && !STOP_IDENTITY_WORDS.has(t));
}

function extractIdentityTokens(text?: string | null): string[] {
  return String(text || "")
    .split(/[\s/&,+]+/)
    .map(foldToken)
    .filter((t) => t.length >= 2 && !/^\d+$/.test(t) && !STOP_IDENTITY_WORDS.has(t));
}

function splitSurnameParts(cognome?: string | null): string[] {
  return String(cognome || "")
    .split(/\s*\/\s*/)
    .map((p) => cleanPart(p))
    .filter((p) => isUsefulIdentityText(p));
}

function appendUniqueSurname(existingCognome: string, incomingSurname: string): string {
  const cleanIncoming = cleanPart(incomingSurname);
  if (!isUsefulIdentityText(cleanIncoming)) return cleanPart(existingCognome);

  const parts = splitSurnameParts(existingCognome);
  const existingTokenSet = new Set<string>();
  for (const p of parts) {
    for (const tok of extractIdentityTokens(p)) existingTokenSet.add(tok);
  }

  const incomingTokens = extractIdentityTokens(cleanIncoming);
  if (incomingTokens.length === 0) return parts.join(" / ");

  const hasNewToken = incomingTokens.some((tok) => !existingTokenSet.has(tok));
  if (!hasNewToken) return parts.join(" / ");

  if (parts.length >= 3) return parts.join(" / ");
  return [...parts, cleanIncoming].join(" / ");
}

/** Rileva automaticamente se un evento Google Calendar appartiene a una 'azienda' o 'privato'. */
export function detectClientTipoFromGCal(
  summary?: string | null,
  description?: string | null
): "azienda" | "privato" {
  const haystack = `${String(summary || "")} ${String(description || "")}`;
  return AZIENDA_GCAL_RE.test(haystack) ? "azienda" : "privato";
}

/** Unisce numero primario, numeri secondari esistenti ed eventuali numeri in ingresso deduplicando per chiave telefonica. */
export function mergeUniquePhones(
  primary?: string | null,
  secondary?: Array<string | null | undefined> | null,
  incoming?: Array<string | null | undefined> | null
): {
  telefono: string;
  telefoni_secondari: string[];
  all_phones: string[];
} {
  const seenKeys = new Set<string>();
  const ordered: string[] = [];

  const push = (raw?: string | null) => {
    const cleaned = cleanPart(raw);
    if (!cleaned) return;
    const key = normalizePhoneKey(cleaned) || cleaned.replace(/\D/g, "").slice(-10);
    if (!key || key.length < 7) return;
    const dedup = key.slice(-10);
    if (seenKeys.has(dedup)) return;
    seenKeys.add(dedup);
    ordered.push(cleaned);
  };

  push(primary);
  for (const p of secondary || []) push(p);
  for (const p of incoming || []) push(p);

  const telefono = ordered[0] || "";
  const telefoni_secondari = ordered.slice(1);
  return {
    telefono,
    telefoni_secondari,
    all_phones: ordered,
  };
}

/** Unisce email primaria, email secondarie esistenti ed eventuali email in ingresso deduplicando case-insensitive. */
export function mergeUniqueEmails(
  primary?: string | null,
  secondary?: Array<string | null | undefined> | null,
  incoming?: Array<string | null | undefined> | null
): {
  email: string;
  email_secondarie: string[];
  all_emails: string[];
} {
  const seen = new Set<string>();
  const ordered: string[] = [];

  const push = (raw?: string | null) => {
    const cleaned = cleanPart(raw).toLowerCase();
    if (!cleaned || !cleaned.includes("@")) return;
    if (seen.has(cleaned)) return;
    seen.add(cleaned);
    ordered.push(cleaned);
  };

  push(primary);
  for (const e of secondary || []) push(e);
  for (const e of incoming || []) push(e);

  return {
    email: ordered[0] || "",
    email_secondarie: ordered.slice(1),
    all_emails: ordered,
  };
}

export interface CoContactClientInput {
  nome?: string | null;
  cognome?: string | null;
  partner?: string | null;
  sposera_nome?: string | null;
  name_quality?: number | null;
  crm_verified?: boolean | null;
}

export interface CoContactIncomingInput {
  nome?: string | null;
  cognome?: string | null;
  partner?: string | null;
  nameQuality?: number | null;
}

export interface CoContactMergeResult {
  changed: boolean;
  nome: string;
  cognome: string;
  partner: string;
  nameQuality: number;
}

/**
 * Affianca in modo idempotente un secondo cognome e/o nome partner su una scheda cliente esistente
 * quando arrivano eventi/appuntamenti diversi dello stesso nucleo familiare sullo stesso telefono/email
 * (es. "Erika Rampini" -> evento successivo "Battesimo Borghese" => cognome "Rampini / Borghese").
 */
export function mergeCoContactIdentity(
  client: CoContactClientInput,
  incoming: CoContactIncomingInput
): CoContactMergeResult {
  const curNome = cleanPart(client?.nome);
  const curCognome = cleanPart(client?.cognome);
  const curPartner = cleanPart(client?.partner || client?.sposera_nome);
  const curQuality = Number(client?.name_quality || 0);

  if (client?.crm_verified) {
    return {
      changed: false,
      nome: curNome,
      cognome: curCognome,
      partner: curPartner,
      nameQuality: curQuality,
    };
  }

  const inNome = cleanPart(incoming?.nome);
  const inCognome = cleanPart(incoming?.cognome);
  const inPartner = cleanPart(incoming?.partner);
  const inQuality = Number(incoming?.nameQuality || 0);

  const incomingCombined = [inNome, inCognome].filter(Boolean).join(" ").trim();
  const incomingValid =
    inQuality > 0 &&
    (isUsefulIdentityText(incomingCombined) || isUsefulIdentityText(inPartner));

  if (!incomingValid) {
    return {
      changed: false,
      nome: curNome,
      cognome: curCognome,
      partner: curPartner,
      nameQuality: curQuality,
    };
  }

  const curFull = [curNome, curCognome].filter(Boolean).join(" ").trim();
  if (!curFull || isUnknownOrDirtyClientName(curFull)) {
    const nextNome = inNome || curNome;
    const nextCognome = inCognome;
    const nextPartner = inPartner || curPartner;
    const nextQuality = Math.max(curQuality, inQuality);
    return {
      changed:
        nextNome !== curNome ||
        nextCognome !== curCognome ||
        nextPartner !== curPartner ||
        nextQuality !== curQuality,
      nome: nextNome,
      cognome: nextCognome,
      partner: nextPartner,
      nameQuality: nextQuality,
    };
  }

  let nextNome = curNome;
  let nextCognome = curCognome;
  let nextPartner = curPartner;

  const curTokens = new Set<string>([
    ...extractIdentityTokens(curNome),
    ...extractIdentityTokens(curCognome),
    ...extractIdentityTokens(curPartner),
  ]);

  if (!inCognome) {
    // Caso 1: voce GCal con un solo cognome (es. "Borghese" da "Battesimo Borghese")
    if (isUsefulIdentityText(inNome)) {
      const inToks = extractIdentityTokens(inNome);
      const hasNew = inToks.some((t) => !curTokens.has(t));
      if (hasNew) {
        if (!curCognome) {
          // Cliente attuale ha solo un nome/cognome (es. "Rampini") -> imposta cognome = "Borghese"
          nextCognome = inNome;
        } else {
          // Cliente ha già nome + cognome (es. "Erika Rampini") -> affianca in cognome ("Rampini / Borghese")
          nextCognome = appendUniqueSurname(curCognome, inNome);
        }
      }
    }
  } else {
    // Incoming ha nome + cognome (es. "Marco Borghese" o "Erika Rampini")
    if (!curCognome && curNome) {
      // Prima c'era un solo token (probabile cognome, es. "Borghese"), ora arriva persona completa ("Erika Rampini")
      const curToks = extractIdentityTokens(curNome);
      const inNomeToks = extractIdentityTokens(inNome);
      const curAlreadyInIncomingNome = curToks.every((t) => inNomeToks.includes(t));
      if (!curAlreadyInIncomingNome && isUsefulIdentityText(curNome)) {
        nextNome = inNome || curNome;
        nextCognome = appendUniqueSurname(curNome, inCognome);
      } else {
        nextCognome = inCognome;
      }
    } else {
      // Caso 2 & Caso 3: entrambi hanno nome e cognome
      nextCognome = appendUniqueSurname(curCognome, inCognome);
      const existingFirstAndPartner = new Set<string>([
        ...extractIdentityTokens(nextNome),
        ...extractIdentityTokens(nextCognome),
        ...extractIdentityTokens(nextPartner),
      ]);
      const inNomeToks = extractIdentityTokens(inNome);
      if (
        isUsefulIdentityText(inNome) &&
        inNomeToks.some((t) => !existingFirstAndPartner.has(t)) &&
        !nextPartner
      ) {
        nextPartner = inNome;
      }
    }
  }

  // Caso 4: partner esplicito in ingresso (es. coppia "Erika & Marco")
  if (inPartner && isUsefulIdentityText(inPartner) && !nextPartner) {
    const baseToks = new Set<string>([
      ...extractIdentityTokens(nextNome),
      ...extractIdentityTokens(nextCognome),
    ]);
    const partToks = extractIdentityTokens(inPartner);
    if (partToks.some((t) => !baseToks.has(t))) {
      nextPartner = inPartner;
    }
  }

  const identityUpdated =
    nextNome !== curNome || nextCognome !== curCognome || nextPartner !== curPartner;
  const nextQuality = identityUpdated ? Math.max(curQuality, inQuality, 80) : curQuality;

  return {
    changed: identityUpdated || nextQuality !== curQuality,
    nome: nextNome,
    cognome: nextCognome,
    partner: nextPartner,
    nameQuality: nextQuality,
  };
}
