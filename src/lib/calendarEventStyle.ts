export type EventCategoryKey =
  | "matrimonio"
  | "battesimo"
  | "comunione"
  | "laurea"
  | "festa_compleanno"
  | "aziendale"
  | "altro_privato";

export interface EventCategoryStyle {
  key: EventCategoryKey;
  label: string;
  icon: string;
  borderColor: string;
}

export const EVENT_TYPE_LEGEND: readonly EventCategoryStyle[] = [
  {
    key: "matrimonio",
    label: "Matrimonio",
    icon: "💍",
    borderColor: "#facc15",
  },
  {
    key: "battesimo",
    label: "Battesimo",
    icon: "🕊️",
    borderColor: "#38bdf8",
  },
  {
    key: "comunione",
    label: "Comunione / Cresima",
    icon: "✨",
    borderColor: "#ec4899",
  },
  {
    key: "laurea",
    label: "Laurea",
    icon: "🎓",
    borderColor: "#22c55e",
  },
  {
    key: "festa_compleanno",
    label: "18 Anni / Compleanno / Festa",
    icon: "🎂",
    borderColor: "#7e22ce",
  },
  {
    key: "aziendale",
    label: "Aziendale / Corporate",
    icon: "💼",
    borderColor: "#0f172a",
  },
  {
    key: "altro_privato",
    label: "Altro Evento Privato",
    icon: "🎉",
    borderColor: "#9a3412",
  },
] as const;

const BY_KEY: Record<EventCategoryKey, EventCategoryStyle> = Object.fromEntries(
  EVENT_TYPE_LEGEND.map((item) => [item.key, item])
) as Record<EventCategoryKey, EventCategoryStyle>;

function matchTextCategory(text: string): EventCategoryKey | null {
  if (!text) return null;
  if (/\bbattesim/i.test(text)) return "battesimo";
  if (/\b(?:comunione|comun\.|prima\s+com\.?|cresima)\b/i.test(text)) return "comunione";
  if (/\blaurea\b/i.test(text)) return "laurea";
  if (/\b(?:aziendal\w*|corporate|meeting|congresso|convegno|gala)\b/i.test(text)) return "aziendale";
  if (
    /\b(?:18\s*anni|diciottesim\w*|compleann\w*|anniversari\w*|pensionament\w*|festa|party)\b/i.test(
      text
    )
  ) {
    return "festa_compleanno";
  }
  if (/\b(?:matrimoni\w*|wedding|nozze|sposi|promessa)\b/i.test(text)) return "matrimonio";
  return null;
}

/**
 * Risolve stile bordo e nome categoria evento a partire da sottotipo, titolo o tipologia macro.
 * Usato per distinguere a colpo d'occhio Matrimoni, Battesimi, Comunioni, Lauree e altre feste
 * mantenendo lo sfondo legato alla location (La Terra degli Aranci vs Villa Pagodina).
 */
export function resolveEventCategoryStyle(evt: {
  tipo?: string;
  sottoTipo?: string;
  title?: string;
  gcalRawSummary?: string;
}): EventCategoryStyle {
  const fromSubtype = matchTextCategory(String(evt.sottoTipo || "").trim());
  if (fromSubtype) return BY_KEY[fromSubtype];

  const haystack = [evt.title, evt.gcalRawSummary].filter(Boolean).join(" ").trim();
  const fromTitle = matchTextCategory(haystack);
  if (fromTitle) return BY_KEY[fromTitle];

  if (String(evt.tipo || "").toLowerCase() === "wedding") {
    return BY_KEY.matrimonio;
  }
  return BY_KEY.altro_privato;
}
