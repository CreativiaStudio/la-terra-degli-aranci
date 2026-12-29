import { cookies } from "next/headers";
import { loadCalendarioPageData } from "@/lib/calendarioLoader";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import CalendarioClient from "./CalendarioClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function CalendarioPage({
  searchParams,
}: {
  searchParams?: Promise<{ month?: string; view?: string; date?: string; gcal_error?: string; gcal_connected?: string }>;
}) {
  const params = searchParams ? await searchParams : {};
  const initialDate =
    params?.date && /^\d{4}-\d{2}-\d{2}$/.test(String(params.date).trim())
      ? String(params.date).trim()
      : undefined;
  const initialView =
    params?.view === "giorno" || params?.view === "griglia"
      ? params.view
      : undefined;
  const initialMonth = params?.month || (initialDate ? initialDate.slice(0, 7) : undefined);

  let gcalBannerMessage: string | undefined = undefined;
  if (params?.gcal_connected === "1") {
    gcalBannerMessage =
      "✅ Connessione con Google Calendar (segreteriatda@gmail.com) stabilita con successo! Sincronizzazione attiva.";
  } else if (params?.gcal_error) {
    if (params.gcal_error === "missing_client_id" || params.gcal_error === "missing_credentials") {
      gcalBannerMessage =
        "ℹ️ Configurazione OAuth Google lato server non ancora completata: impostare GOOGLE_CLIENT_ID e GOOGLE_CLIENT_SECRET nelle variabili d'ambiente. Il sistema opera con gli eventi locali salvati.";
    } else if (params.gcal_error === "invalid_oauth_state") {
      gcalBannerMessage =
        "⚠️ Sessione di autorizzazione Google scaduta o non valida. Riprova cliccando su Connetti Google Calendar.";
    } else if (params.gcal_error === "missing_refresh_token") {
      gcalBannerMessage =
        "⚠️ Google non ha rilasciato il token permanente. Rimuovi l'accesso precedente su Google Account e riconnetti.";
    } else {
      gcalBannerMessage = `⚠️ Connessione Google Calendar non completata (${params.gcal_error}).`;
    }
  }

  const data = await loadCalendarioPageData({
    includeFinancials: true,
    centerMonth: initialMonth,
  });

  let currentStaffName = "Roberto Sola";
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
    <CalendarioClient
      quotes={data.quotes}
      signedPdfs={data.signedPdfs}
      pendingContracts={data.pendingContracts}
      quickOptions={data.quickOptions}
      initialMonth={initialMonth}
      initialView={initialView}
      initialDate={initialDate}
      localAppointments={data.localAppointments}
      gcalEvents={data.gcalEvents}
      gcalAuth={data.gcalAuth}
      gcalAnomalies={data.gcalAnomalies}
      gcalWriteEnabled={data.gcalWriteEnabled}
      initialBannerMessage={gcalBannerMessage}
      registeredClients={data.registeredClients}
      paidQuoteIds={data.paidQuoteIds}
      loadedWindow={data.loadedWindow}
      calendarRev={data.calendarRev}
      schedaOverrides={data.schedaOverrides}
      currentStaffName={currentStaffName}
    />
  );
}
