import { NextRequest, NextResponse } from "next/server";
import { getClientsFast, getQuotesFast } from "@/lib/dataHelper";
import { getStore } from "@/lib/localDb";
import { formatClientCode, isUnknownOrDirtyClientName } from "@/lib/gcalSmartParser";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { isSupabasePrimaryEnabled, searchClientsFromSupabase } from "@/lib/supabaseDb";

export const dynamic = "force-dynamic";

export interface ClientSearchItem {
  id: string;
  codice_cliente: string;
  nome: string;
  cognome: string;
  partner?: string;
  telefono: string;
  telefoni_secondari: string[];
  email: string;
  tags: string[];
  eventsCount: number;
  crmVerified: boolean;
}

/**
 * Ricerca leggera clienti CRM (protetta da middleware admin):
 * interroga solo Postgres mirato quando Supabase è attivo (0 full scan / 0 hydrateStoreFromCloud).
 */
export async function GET(req: NextRequest) {
  try {
    const q = String(req.nextUrl.searchParams.get("q") || "").trim().toLowerCase();
    const excludeId = String(req.nextUrl.searchParams.get("excludeId") || "").trim();
    const limitParam = Number(req.nextUrl.searchParams.get("limit") || 25);
    const limit = Number.isFinite(limitParam) ? Math.min(50, Math.max(5, limitParam)) : 25;

    const poolMap = new Map<string, any>();
    const eventsCountByClient = new Map<string, number>();

    if (isSupabasePrimaryEnabled()) {
      const sbSearch = await searchClientsFromSupabase(q, limit).catch(() => null);
      if (sbSearch) {
        for (const c of sbSearch.clients) {
          if (c?.id) poolMap.set(String(c.id), c);
        }
        for (const [cid, count] of sbSearch.eventsCountByClient.entries()) {
          eventsCountByClient.set(cid, count);
        }
      }
    }

    if (poolMap.size === 0 && !isSupabasePrimaryEnabled()) {
      await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
      const [sbClients, quotes] = await Promise.all([
        getClientsFast().catch(() => []),
        getQuotesFast().catch(() => []),
      ]);

      const store = getStore();
      for (const c of sbClients || []) {
        if (c?.id) poolMap.set(String(c.id), c);
      }
      for (const c of store.clients || []) {
        if (c?.id && !poolMap.has(String(c.id))) poolMap.set(String(c.id), c);
      }
      for (const qt of quotes || []) {
        const cid = String(qt?.client_id || "").trim();
        if (cid) eventsCountByClient.set(cid, (eventsCountByClient.get(cid) || 0) + 1);
      }
    }

    const results: ClientSearchItem[] = [];
    const tokens = q.split(/\s+/).filter(Boolean);

    for (const c of poolMap.values()) {
      const cid = String(c?.id || "").trim();
      if (!cid || (excludeId && cid === excludeId)) continue;

      const tags = Array.isArray(c.tags) ? c.tags.map(String) : [];
      const isMerged = tags.includes("Unito in altro profilo");
      if (isMerged && !q) continue;

      const nome = String(c.nome || "").trim();
      const cognome = String(c.cognome || "").trim();
      const partner = String(c.partner || c.sposera_nome || "").trim();
      const telefono = String(c.telefono || "").trim();
      const secPhones = Array.isArray(c.telefoni_secondari) ? c.telefoni_secondari.map(String) : [];
      const email = String(c.email || "").trim();
      const secEmails = Array.isArray(c.email_secondarie) ? c.email_secondarie.map(String) : [];
      const codice = String(c.codice_cliente || formatClientCode(cid));

      if (tokens.length > 0) {
        const hay = [
          cid,
          codice,
          nome,
          cognome,
          partner,
          telefono,
          ...secPhones,
          email,
          ...secEmails,
          ...tags,
        ]
          .join(" ")
          .toLowerCase();
        const matchesAll = tokens.every((tok) => hay.includes(tok));
        if (!matchesAll) continue;
      } else {
        // Senza query mostra prima i profili nominativi reali
        if (isUnknownOrDirtyClientName(`${nome} ${cognome}`)) continue;
      }

      results.push({
        id: cid,
        codice_cliente: codice,
        nome,
        cognome,
        ...(partner ? { partner } : {}),
        telefono,
        telefoni_secondari: secPhones,
        email,
        tags,
        eventsCount: eventsCountByClient.get(cid) || 0,
        crmVerified: Boolean(c.crm_verified),
      });
    }

    // Ordina dando priorità a clienti verificati, con nome reale e più eventi collegati
    results.sort((a, b) => {
      const aUnknown = isUnknownOrDirtyClientName(`${a.nome} ${a.cognome}`) ? 1 : 0;
      const bUnknown = isUnknownOrDirtyClientName(`${b.nome} ${b.cognome}`) ? 1 : 0;
      if (aUnknown !== bUnknown) return aUnknown - bUnknown;
      if (a.crmVerified !== b.crmVerified) return a.crmVerified ? -1 : 1;
      if (a.eventsCount !== b.eventsCount) return b.eventsCount - a.eventsCount;
      return `${a.nome} ${a.cognome}`.localeCompare(`${b.nome} ${b.cognome}`, "it");
    });

    return NextResponse.json({ clients: results.slice(0, limit), totalMatches: results.length });
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "Errore ricerca clienti" },
      { status: 500 }
    );
  }
}
