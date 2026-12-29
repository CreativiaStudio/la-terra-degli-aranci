import { cookies } from "next/headers";
import { getAllAppointmentsLocal } from "@/lib/localDb";
import { getActiveReservations } from "@/lib/slotAvailability";
import { loadCalendarioPageData } from "@/lib/calendarioLoader";
import { getMergedRealAppointments } from "@/lib/gcalProjection";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import SegreteriaClient from "./SegreteriaClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function SegreteriaPage({
  searchParams,
}: {
  searchParams?: Promise<{
    tab?: string;
    appointmentId?: string;
    clientId?: string;
    date?: string;
  }>;
}) {
  const params = searchParams ? await searchParams : {};
  const appointmentId = params?.appointmentId ? String(params.appointmentId).trim() : undefined;
  const clientId = params?.clientId ? String(params.clientId).trim() : undefined;
  const rawTab = params?.tab ? String(params.tab).trim().toLowerCase() : "";
  const validTab: "calendar" | "agenda" | "tour" | undefined =
    rawTab === "calendar" || rawTab === "agenda" || rawTab === "tour"
      ? rawTab
      : appointmentId || clientId
        ? "agenda"
        : undefined;
  const rawDate = params?.date ? String(params.date).trim() : "";
  const initialCalendarDate = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : undefined;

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

  let currentStaffName = "Simona";
  try {
    const cookieStore = await cookies();
    const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
    if (token) {
      const sess = await verifySessionToken(token).catch(() => null);
      if (sess?.displayName) currentStaffName = sess.displayName;
    }
  } catch {
    // fallback sicuro
  }

  return (
    <SegreteriaClient
      initialAppointments={appointments}
      initialReservations={[...localReservations, ...gcalReservations]}
      calendarData={calendarData}
      initialTab={validTab}
      initialFocusAppointmentId={appointmentId}
      initialFocusClientId={clientId}
      initialCalendarDate={initialCalendarDate}
      currentStaffName={currentStaffName}
    />
  );
}
