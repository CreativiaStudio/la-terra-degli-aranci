import { getQuotesFast } from "@/lib/dataHelper";
import AccontiClient from "./AccontiClient";

export const revalidate = 0;

export default async function AccontiPage() {
  const rawQuotes = await getQuotesFast();
  const quotes = (rawQuotes || []).filter((q: any) => {
    const isGcalOnly =
      Boolean(q?.is_gcal_projected || String(q?.id || "").startsWith("gcal-ev-") || q?.source === "google_calendar");
    if (!isGcalOnly) return true;
    return Number(q?.totale_calcolato ?? q?.prezzo ?? 0) > 0 || Boolean(q?.data_firma);
  });
  return <AccontiClient quotes={quotes} />;
}
