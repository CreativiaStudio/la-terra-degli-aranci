import React from "react";
import { getQuotesFast, invalidateDataCache } from "@/lib/dataHelper";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { isVisibleInPreventiviOverview } from "@/lib/preventiviFilter";
import { listPdfsInR2 } from "@/lib/r2";
import PreventiviOverviewClient from "./PreventiviOverviewClient";

export const revalidate = 0;

export default async function PreventiviPage() {
  await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
  invalidateDataCache("quotes");

  const [rawQuotes, signedPdfs] = await Promise.all([
    getQuotesFast(),
    Promise.all([
      listPdfsInR2("contratti/wedding/"),
      listPdfsInR2("contratti/eventi/"),
    ])
      .then(([w, e]) => [...(w || []), ...(e || [])])
      .catch(() => []),
  ]);

  // Esclude snapshot storici opzioni (€0) e segnaposto €0 Google Calendar
  const quotes = (rawQuotes || []).filter(isVisibleInPreventiviOverview);

  return <PreventiviOverviewClient quotes={quotes} signedPdfs={signedPdfs} />;
}
