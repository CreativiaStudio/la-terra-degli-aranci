import React from "react";
import { getQuotesFast } from "@/lib/dataHelper";
import EventiCassaClient from "./EventiCassaClient";

export const revalidate = 0;

export default async function EventiCassaPage() {
  const rawQuotes = await getQuotesFast();
  const quotes = (rawQuotes || []).filter((q: any) => {
    const isGcalOnly =
      Boolean(q?.is_gcal_projected || String(q?.id || "").startsWith("gcal-ev-") || q?.source === "google_calendar");
    if (!isGcalOnly) return true;
    return Number(q?.totale_calcolato ?? q?.prezzo ?? 0) > 0 || Boolean(q?.data_firma);
  });
  return <EventiCassaClient quotes={quotes} />;
}
