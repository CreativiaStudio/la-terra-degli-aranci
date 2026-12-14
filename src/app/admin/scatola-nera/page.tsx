import { getBlackboxEntriesUnified, getBlackboxStatsUnified } from "@/lib/blackbox";
import { listPermanentR2Archives } from "@/lib/r2Archive";
import BlackboxClient from "./BlackboxClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

/**
 * 📟 Scatola Nera — Registro Attività & Errori.
 * Unifica in tempo reale il ledger locale (con rotazione 30gg), il ring-buffer
 * cloud su Cloudflare R2 (`blackbox/recent_feed.json`, max 500 eventi) e
 * l'indice della cartella di archiviazione permanente `archivio/` su R2.
 */
export default async function ScatolaNeraPage() {
  const [entries, stats, archiveSummary] = await Promise.all([
    getBlackboxEntriesUnified({ days: 60, limit: 300 }),
    getBlackboxStatsUnified(),
    listPermanentR2Archives().catch(() => null),
  ]);

  return <BlackboxClient entries={entries} stats={stats} archiveSummary={archiveSummary} />;
}
