import { NextRequest, NextResponse } from "next/server";
import { buildAccountStatementData } from "@/lib/accountStatement";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { findProjectedGCalQuoteById } from "@/lib/gcalProjection";
import {
  collectPaymentsForEvent,
  mergePaymentsDeduplicated,
} from "@/lib/gcalSmartParser";
import {
  getAllPaymentsLocal,
  getLocalStore,
  getQuoteLocal,
} from "@/lib/localDb";
import { verifyClientSessionToken } from "@/lib/magicLinkAuth";
import { generateAccountStatementPdfBuffer } from "@/lib/pdf/generateAccountStatementPdf";
import {
  resolveStaffRoleFromRequest,
  SESSION_COOKIE_NAME,
  verifySessionToken,
} from "@/lib/session";
import {
  fetchPaymentsForQuoteIdsFromSupabase,
  getQuoteByIdFromSupabase,
  isSupabasePrimaryEnabled,
} from "@/lib/supabaseDb";
import { getQuoteChangesHistory } from "@/app/preventivi/modifica/actions";
import { isDemoEntity, isDemoRoleAuthorizedForTarget } from "@/lib/demoRolePlay";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function buildDemoQuoteFallback(quoteId: string): Record<string, any> | null {
  const key = String(quoteId || "").trim().toLowerCase();
  if (
    key === "demo1" ||
    key === "demo-pre-firma" ||
    key === "client-demo-pre-firma" ||
    key === "quote-demo-pre-firma" ||
    key === "demo-firmato" ||
    key === "client-demo-firmato" ||
    key === "quote-demo-firmato"
  ) {
    return {
      id: "quote-demo-firmato",
      client_id: "client-demo-firmato",
      codice_evento: "DEMO-WED-01",
      tipo_evento: "wedding",
      sotto_tipo_evento: "Matrimonio (Demo)",
      data_evento: "2027-07-18",
      numero_ospiti: 120,
      turno: "pranzo",
      status: "firmato",
      items: [
        {
          id: "demo-w-1",
          descrizione: "Affitto Villa in Esclusiva & Menu Ricevimento",
          quantita: 1,
          prezzo_unitario: 15000,
          totale: 15000,
        },
        {
          id: "demo-w-2",
          descrizione: "Open Bar & After Party in Sala Tufo",
          quantita: 1,
          prezzo_unitario: 1800,
          totale: 1800,
        },
      ],
      sconto_fisso: 0,
      totale_calcolato: 16800,
      clients: {
        id: "client-demo-firmato",
        nome: "Marco",
        cognome: "e Giulia",
        email: "demo-wedding@laterradegliaranci.it",
      },
    };
  }
  if (key === "demo-ai" || key === "client-demo-ai" || key === "quote-demo-ai") {
    return {
      id: "quote-demo-ai",
      client_id: "client-demo-ai",
      codice_evento: "DEMO-WED-AI",
      tipo_evento: "wedding",
      sotto_tipo_evento: "Matrimonio (Demo)",
      data_evento: "2027-09-15",
      numero_ospiti: 110,
      turno: "pranzo",
      status: "firmato",
      items: [
        {
          id: "demo-ai-1",
          descrizione: "Ricevimento Nuziale Base in Esclusiva",
          quantita: 1,
          prezzo_unitario: 14000,
          totale: 14000,
        },
        {
          id: "demo-ai-2",
          descrizione: "Angolo Degustazione Dolci",
          quantita: 1,
          prezzo_unitario: 2500,
          totale: 2500,
        },
      ],
      sconto_fisso: 0,
      totale_calcolato: 16500,
      clients: {
        id: "client-demo-ai",
        nome: "Marco & Sofia",
        cognome: "(Demo)",
        email: "sposi@laterradegliaranci.it",
      },
    };
  }
  if (key === "demo2" || key === "client-demo-privato" || key === "quote-demo-privato") {
    return {
      id: "quote-demo-privato",
      client_id: "client-demo-privato",
      codice_evento: "DEMO-EVT-02",
      tipo_evento: "eventi",
      sotto_tipo_evento: "Evento Privato (Demo)",
      data_evento: "2027-05-10",
      numero_ospiti: 60,
      turno: "cena",
      status: "firmato",
      importo_caparra: 1000,
      importo_secondo_acconto: 0,
      items: [
        {
          id: "demo-e-1",
          descrizione: "Concessione Location & Menu Evento Privato",
          quantita: 1,
          prezzo_unitario: 4200,
          totale: 4200,
        },
      ],
      sconto_fisso: 0,
      totale_calcolato: 4200,
      clients: {
        id: "client-demo-privato",
        nome: "Famiglia",
        cognome: "De Luca",
        email: "demo-privato@laterradegliaranci.it",
      },
    };
  }
  if (key === "demo4" || key === "client-demo4" || key === "quote-demo-storico") {
    return {
      id: "quote-demo-storico",
      client_id: "client-demo4",
      codice_evento: "DEMO-ARC-04",
      tipo_evento: "wedding",
      sotto_tipo_evento: "Matrimonio (Storico)",
      data_evento: "2024-06-15",
      numero_ospiti: 120,
      turno: "pranzo",
      status: "firmato",
      items: [
        {
          id: "demo-s-1",
          descrizione: "Ricevimento Nuziale in Agrumeto & Villa",
          quantita: 1,
          prezzo_unitario: 14000,
          totale: 14000,
        },
        {
          id: "demo-s-2",
          descrizione: "Open Bar & Show Cooking in Sala Tufo",
          quantita: 1,
          prezzo_unitario: 3500,
          totale: 3500,
        },
      ],
      sconto_fisso: 0,
      totale_calcolato: 17500,
      clients: {
        id: "client-demo4",
        nome: "Elena & Ferdinando",
        cognome: "(Archivio Club TDA)",
        email: "storico.demo@laterradegliaranci.it",
      },
    };
  }
  return null;
}

function mergeLocalNonSqlQuoteFields(quote: any): any {
  if (!quote?.id) return quote;
  const local = getQuoteLocal(String(quote.id));
  if (!local) return quote;
  return {
    ...quote,
    canone: quote.canone ?? local.canone,
    canone_cents: quote.canone_cents ?? local.canone_cents,
    sconto_cents: quote.sconto_cents ?? local.sconto_cents,
    sconto_fisso: quote.sconto_fisso ?? local.sconto_fisso,
  };
}

async function resolveQuoteTargeted(quoteId: string): Promise<any | null> {
  const cleanId = String(quoteId || "").trim();
  if (!cleanId) return null;

  if (isSupabasePrimaryEnabled() && !isDemoEntity({ id: cleanId })) {
    const sbQuote = await getQuoteByIdFromSupabase(cleanId).catch(() => null);
    if (sbQuote) {
      if (String(sbQuote.id || "").startsWith("gcal-ev-") || sbQuote.gcal_id) {
        const gcalMeta = await findProjectedGCalQuoteById(String(sbQuote.id)).catch(() => null);
        if (gcalMeta) {
          return mergeLocalNonSqlQuoteFields({
            ...gcalMeta,
            ...sbQuote,
            codice_evento: sbQuote.codice_evento || gcalMeta.codice_evento,
            contract_code: sbQuote.contract_code || gcalMeta.contract_code,
            sotto_tipo_evento: sbQuote.sotto_tipo_evento || gcalMeta.sotto_tipo_evento,
            clients: sbQuote.clients || gcalMeta.clients,
          });
        }
      }
      return mergeLocalNonSqlQuoteFields(sbQuote);
    }
  }

  const exactLocal = getQuoteLocal(cleanId);
  if (exactLocal) return exactLocal;

  const store = getLocalStore();
  const lower = cleanId.toLowerCase();
  if (lower.length >= 8) {
    const prefixMatches = (store.quotes || []).filter(
      (q: any) => q?.id && String(q.id).toLowerCase().startsWith(lower)
    );
    if (prefixMatches.length === 1) {
      const matched = prefixMatches[0];
      const client =
        (store.clients || []).find((c: any) => c?.id === matched.client_id) || null;
      return { ...matched, clients: matched.clients || client };
    }
  }

  const gcalProjected = await findProjectedGCalQuoteById(cleanId).catch(() => null);
  if (gcalProjected) return gcalProjected;

  return buildDemoQuoteFallback(cleanId);
}

function normalizeIdVariants(raw: string): string[] {
  const clean = String(raw || "").trim().toLowerCase();
  if (!clean) return [];
  const stripped = clean.replace(/^(?:gcal-ev-|gcal-)/, "");
  return stripped && stripped !== clean ? [clean, stripped, `gcal-ev-${stripped}`] : [clean];
}

function isClientAuthorizedForQuote(
  quote: Record<string, any>,
  opts: {
    role: string | null;
    sessionClientId?: string;
    magicClient?: { email: string; clientId?: string } | null;
  }
): boolean {
  const targetVariants = new Set<string>([
    ...normalizeIdVariants(quote.id),
    ...normalizeIdVariants(quote.client_id),
    ...normalizeIdVariants(quote.clients?.id),
    ...normalizeIdVariants(quote.tda_entity_id),
  ]);

  const callerIds = [opts.sessionClientId, opts.magicClient?.clientId]
    .map((v) => String(v || "").trim().toLowerCase())
    .filter(Boolean);

  for (const cid of callerIds) {
    for (const v of normalizeIdVariants(cid)) {
      if (targetVariants.has(v)) {
        return true;
      }
    }
  }

  const magicEmail = String(opts.magicClient?.email || "").trim().toLowerCase();
  if (magicEmail) {
    const quoteEmails = [
      quote.clients?.email,
      quote.client_email,
      ...(Array.isArray(quote.clients?.email_secondarie) ? quote.clients.email_secondarie : []),
      ...(Array.isArray(quote.clients?.all_emails) ? quote.clients.all_emails : []),
    ]
      .map((e) => String(e || "").trim().toLowerCase())
      .filter(Boolean);
    if (quoteEmails.includes(magicEmail)) {
      return true;
    }
  }

  // Supporto esplicito esclusivamente per le utenze demo autenticate verso i corrispondenti record demo
  if (
    !opts.magicClient &&
    isDemoRoleAuthorizedForTarget({
      role: opts.role,
      sessionClientId: opts.sessionClientId,
      quoteOrClient: quote,
    })
  ) {
    return true;
  }

  return false;
}

export async function GET(req: NextRequest) {
  try {
    const staffRole = await resolveStaffRoleFromRequest(req);
    const sessionToken = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const staffOrClientSession = sessionToken ? await verifySessionToken(sessionToken) : null;
    const role = staffRole || staffOrClientSession?.role || null;

    const clientCookie = req.cookies.get("tda_client_session")?.value;
    const magicClient = clientCookie ? verifyClientSessionToken(clientCookie) : null;

    if (role === "segreteria" || role === "planner") {
      return NextResponse.json(
        { error: "Accesso negato: Estratto Conto riservato a Direzione e Clienti intestatari." },
        { status: 403 }
      );
    }

    const isAdmin = role === "admin";
    const isClientRole = role === "wedding" || role === "privato" || role === "storico";
    if (!isAdmin && !isClientRole && !magicClient) {
      return NextResponse.json(
        { error: "Accesso negato: sessione autenticata richiesta." },
        { status: 401 }
      );
    }

    const quoteId = String(
      req.nextUrl.searchParams.get("quoteId") || req.nextUrl.searchParams.get("id") || ""
    ).trim();
    if (!quoteId) {
      return NextResponse.json(
        { error: "Parametro quoteId obbligatorio." },
        { status: 400 }
      );
    }

    await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);

    const quote = await resolveQuoteTargeted(quoteId);
    if (!quote) {
      return NextResponse.json(
        { error: "Evento o contratto non trovato." },
        { status: 404 }
      );
    }

    if (
      !isAdmin &&
      !isClientAuthorizedForQuote(quote, {
        role,
        sessionClientId: staffOrClientSession?.clientId,
        magicClient,
      })
    ) {
      return NextResponse.json(
        { error: "Accesso negato: non risulti intestatario di questo evento." },
        { status: 403 }
      );
    }

    const candidateIds = [
      quote.id,
      quote.gcal_id,
      quote.gcal_id ? `gcal-ev-${quote.gcal_id}` : null,
      quote.tda_entity_id,
    ];
    const isDemoTarget = isDemoEntity(quote);
    const sbPayments =
      isSupabasePrimaryEnabled() && !isDemoTarget
        ? await fetchPaymentsForQuoteIdsFromSupabase(
            candidateIds.filter((v): v is string => Boolean(v))
          ).catch(() => null)
        : null;
    const allMergedPayments = mergePaymentsDeduplicated(getAllPaymentsLocal(), sbPayments);
    const eventPayments = collectPaymentsForEvent(allMergedPayments, candidateIds);

    const changes = await getQuoteChangesHistory(String(quote.id || quoteId)).catch(() => []);

    const statementData = buildAccountStatementData({
      quote,
      payments: eventPayments,
      changes,
    });

    const pdfBuffer = await generateAccountStatementPdfBuffer(statementData);
    const asAttachment = req.nextUrl.searchParams.get("download") === "1";

    return new NextResponse(new Uint8Array(pdfBuffer), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `${asAttachment ? "attachment" : "inline"}; filename="EstrattoConto-${statementData.statementNumber}.pdf"`,
        "Cache-Control": "no-store, private",
        "X-Content-Type-Options": "nosniff",
        "X-Statement-Status": statementData.freezeStatus.statusLabel,
      },
    });
  } catch (error) {
    console.error("Errore generazione PDF Estratto Conto:", error);
    return NextResponse.json(
      { error: "Errore interno durante la generazione dell'Estratto Conto PDF." },
      { status: 500 }
    );
  }
}
