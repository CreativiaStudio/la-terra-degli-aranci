export interface CrmSearchableClient {
  id?: string;
  nome?: string;
  cognome?: string;
  partner?: string;
  partnerNome?: string;
  partnerCognome?: string;
  ragioneSociale?: string;
  telefono?: string;
  email?: string;
}

export interface CatalogSearchableItem {
  nome?: string;
  descrizione?: string;
  categoria?: string;
  code?: string;
  fase_evento?: string;
}

export interface PricedServiceLine {
  pricing_mode?: "corpo" | "persona";
  tariffa_persona?: number;
  persone_calcolo?: number;
  prezzo_unitario?: number;
  totale?: number;
}

/**
 * Normalizza un numero telefonico rimuovendo spazi, simboli e prefisso internazionale IT (+39 / 0039)
 * così una ricerca parziale ("338349") intercetta formati salvati come "+39 338 349 1829".
 */
export function normalizePhoneSearch(raw: string): string {
  const digits = String(raw || "").replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("0039") && digits.length > 10) {
    return digits.slice(4);
  }
  if (digits.startsWith("39") && digits.length > 10) {
    return digits.slice(2);
  }
  return digits;
}

/**
 * Filtra i contatti CRM per nome, cognome, partner, ragione sociale, email o numero di telefono.
 */
export function filterCrmContacts<T extends CrmSearchableClient>(
  clients: T[],
  query: string,
  limit = 15
): { matches: T[]; totalMatches: number } {
  const list = Array.isArray(clients) ? clients : [];
  const trimmed = String(query || "").trim();
  const safeLimit = Math.max(1, Number(limit) || 15);

  if (!trimmed) {
    return {
      matches: list.slice(0, safeLimit),
      totalMatches: list.length,
    };
  }

  const qLower = trimmed.toLowerCase();
  const tokens = qLower.split(/\s+/).filter(Boolean);
  const qDigits = normalizePhoneSearch(trimmed);
  const qRawDigits = trimmed.replace(/\D/g, "");

  const matched = list.filter((c) => {
    const phoneNorm = normalizePhoneSearch(c.telefono || "");
    const phoneRawDigits = String(c.telefono || "").replace(/\D/g, "");

    if (
      qDigits.length >= 3 &&
      (phoneNorm.includes(qDigits) || (qRawDigits.length >= 3 && phoneRawDigits.includes(qRawDigits)))
    ) {
      return true;
    }

    const haystack = [
      c.nome,
      c.cognome,
      c.partner,
      c.partnerNome,
      c.partnerCognome,
      c.ragioneSociale,
      c.email,
      c.telefono,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();

    return tokens.every((tok) => {
      if (haystack.includes(tok)) return true;
      const tokDigits = normalizePhoneSearch(tok);
      return tokDigits.length >= 3 && (phoneNorm.includes(tokDigits) || phoneRawDigits.includes(tokDigits));
    });
  });

  return {
    matches: matched.slice(0, safeLimit),
    totalMatches: matched.length,
  };
}

/**
 * Calcola il totale economico di una riga servizio:
 * - "persona": tariffa_persona * persone_calcolo
 * - "corpo": prezzo_unitario (o totale di fallback)
 */
export function computeServiceLineTotal(item: PricedServiceLine): number {
  if (item.pricing_mode === "persona") {
    const tariffa = Math.max(0, Number(item.tariffa_persona) || 0);
    const persone = Math.max(0, Math.round(Number(item.persone_calcolo) || 0));
    return Math.round(tariffa * persone * 100) / 100;
  }
  const fixed = Math.max(0, Number(item.prezzo_unitario ?? item.totale) || 0);
  return Math.round(fixed * 100) / 100;
}

/**
 * Filtra il catalogo servizi per categoria e testo libero (nome, descrizione, codice, fase, categoria).
 */
export function filterCatalogServices<T extends CatalogSearchableItem>(
  catalog: T[],
  query: string,
  category = "Tutte"
): T[] {
  const list = Array.isArray(catalog) ? catalog : [];
  const catFilter = String(category || "").trim();
  const tokens = String(query || "")
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean);

  return list.filter((item) => {
    if (catFilter && catFilter !== "Tutte" && item.categoria !== catFilter) {
      return false;
    }
    if (tokens.length === 0) return true;
    const haystack = [
      item.nome,
      item.descrizione,
      item.categoria,
      item.code,
      item.fase_evento,
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return tokens.every((tok) => haystack.includes(tok));
  });
}
