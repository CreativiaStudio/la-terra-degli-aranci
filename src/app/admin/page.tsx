import { getAllAppointmentsLocal } from "@/lib/localDb";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getMergedRealAppointments } from "@/lib/gcalProjection";
import AppuntamentiClient from "./AppuntamentiClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function AdminDashboardPage() {
  await hydrateStoreFromCloud({ scopes: ["r2"] });
  const apptWindowStart = new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10);
  const appointments = await getMergedRealAppointments(getAllAppointmentsLocal(), {
    windowStartIso: apptWindowStart,
  });

  return <AppuntamentiClient appointments={appointments} />;
}
