/**
 * Filtro puro per il Registro Preventivi (/admin/preventivi):
 * esclude gli snapshot storici delle opzioni scadute/convertite (es. gcal-opt-hist-* €0)
 * e i segnaposto €0 importati da Google Calendar finché non diventano proposte economiche o contratti.
 */
export function isVisibleInPreventiviOverview(q: any): boolean {
  if (!q) return false;
  const idLower = String(q.id || "").toLowerCase();
  const sourceLower = String(q.source || "").toLowerCase();
  const faseLower = String(q.fase_contratto || "").toLowerCase();

  if (
    idLower.startsWith("gcal-opt-hist-") ||
    sourceLower === "option_history_snapshot" ||
    faseLower === "opzione_storico" ||
    q.is_option_deadline === true
  ) {
    return false;
  }

  const isGcalOnly = Boolean(
    q?.is_gcal_projected || idLower.startsWith("gcal-ev-") || sourceLower === "google_calendar"
  );
  if (!isGcalOnly) return true;

  return (
    Number(q?.totale_calcolato ?? q?.prezzo ?? 0) > 0 ||
    Boolean(q?.data_firma) ||
    (Array.isArray(q?.items) && q.items.length > 0)
  );
}
