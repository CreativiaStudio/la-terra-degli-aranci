import { getAllAppointmentsLocal } from "@/lib/localDb";
import { getActiveReservations } from "@/lib/slotAvailability";
import { loadCalendarioPageData } from "@/lib/calendarioLoader";
import { getMergedRealAppointments } from "@/lib/gcalProjection";
import SegreteriaClient from "./SegreteriaClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function SegreteriaPage() {
  const calendarData = await loadCalendarioPageData({ includeFinancials: false });
  const apptWindowStart = new Date(Date.now() - 90 * 86_400_000).toISOString().slice(0, 10);
  const appointments = await getMergedRealAppointments(getAllAppointmentsLocal(), {
    windowStartIso: apptWindowStart,
  });

  const localReservations = getActiveReservations(new Date());
  const gcalReservations = (calendarData.gcalEvents || [])
    .filter((ev) => ev && ev.event_kind !== "appuntamento" && ev.start)
    .map((ev) => {
      const mDate = /^(\d{4}-\d{2}-\d{2})/.exec(String(ev.start));
      if (!mDate) return null;
      const mHour = /T(\d{2}):/.exec(String(ev.start));
      const turno = mHour && Number(mHour[1]) >= 16 ? "cena" : "pranzo";
      const isSemi = ev.location === "sala_bianca" || ev.location === "sala_tufo" || ev.location === "giardino";
      const spazi =
        ev.location === "sala_bianca"
          ? ["sala bianca e relativi giardini"]
          : ev.location === "sala_tufo"
            ? ["sala tufo e relativi giardini"]
            : ev.location === "giardino"
              ? ["evento in giardino"]
              : ["intera location"];
      return {
        quoteId: `gcal-ev-${ev.gcal_id || ev.id}`,
        date: mDate[1],
        turno,
        tipo: (isSemi ? "semi_esclusiva" : "esclusiva") as "esclusiva" | "semi_esclusiva",
        spazi,
        source: "quote" as const,
      };
    })
    .filter((r): r is NonNullable<typeof r> => Boolean(r));

  return (
    <SegreteriaClient
      initialAppointments={appointments}
      initialReservations={[...localReservations, ...gcalReservations]}
      calendarData={calendarData}
    />
  );
}
