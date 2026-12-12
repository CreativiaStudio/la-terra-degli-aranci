import React from "react";
import { getQuotesFast } from "@/lib/dataHelper";
import { listPdfsInR2 } from "@/lib/r2";
import PreventiviOverviewClient from "./PreventiviOverviewClient";

export const revalidate = 0;

export default async function PreventiviPage() {
  const [rawQuotes, signedPdfs] = await Promise.all([
    getQuotesFast(),
    Promise.all([
      listPdfsInR2("contratti/wedding/"),
      listPdfsInR2("contratti/eventi/"),
    ])
      .then(([w, e]) => [...(w || []), ...(e || [])])
      .catch(() => []),
  ]);

  // Esclude dal tab Commerciale/Preventivi i segnaposto €0 importati da Google Calendar
  // finché la Direzione non apre un preventivo economico o un contratto digitale.
  const quotes = (rawQuotes || []).filter((q: any) => {
    const isGcalOnly =
      Boolean(q?.is_gcal_projected || String(q?.id || "").startsWith("gcal-ev-") || q?.source === "google_calendar");
    if (!isGcalOnly) return true;
    return (
      Number(q?.totale_calcolato ?? q?.prezzo ?? 0) > 0 ||
      Boolean(q?.data_firma) ||
      (Array.isArray(q?.items) && q.items.length > 0)
    );
  });

  return <PreventiviOverviewClient quotes={quotes} signedPdfs={signedPdfs} />;
}
