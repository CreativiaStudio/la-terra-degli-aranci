"use server";

import crypto from "crypto";
import { revalidatePath } from "next/cache";
import { saveQuoteLocal, getStore, saveStore } from "@/lib/localDb";
import { saveEncryptedDocumentToVault } from "@/lib/documentVault";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { invalidateDataCache } from "@/lib/dataHelper";
import {
  getClientByIdFromSupabase,
  upsertClientsToSupabase,
  upsertQuotesToSupabase,
  writeMetaPayloadToSupabase,
} from "@/lib/supabaseDb";
import { formatEventCode } from "@/lib/gcalSmartParser";
import { logActivity, logError } from "@/lib/blackbox";
import { isDemoEntity } from "@/lib/demoRolePlay";

export async function createQuote(formData: any) {
  const nowIso = new Date().toISOString();
  const existingClientId = String(formData?.cliente?.id || "").trim();
  const isDemoClient = isDemoEntity({ id: existingClientId }) || isDemoEntity(formData?.cliente);
  const quoteId = isDemoClient ? `quote-demo-${crypto.randomUUID()}` : crypto.randomUUID();
  const clientId = existingClientId || (isDemoClient ? `client-demo-${crypto.randomUUID()}` : crypto.randomUUID());
  const tipoEvento: "wedding" | "eventi" = formData?.tipo_evento === "eventi" ? "eventi" : "wedding";
  const turno = formData?.turno === "cena" ? "cena" : "pranzo";
  const formula = String(formData?.formula_opzione || "esclusiva");
  const tipoEsclusiva = formula === "esclusiva" ? "esclusiva" : "semi_esclusiva";
  const spaziRiservati: string[] = Array.isArray(formData?.spazi_riservati)
    ? formData.spazi_riservati
    : formula === "sala_bianca"
      ? ["Sala Bianca e relativi giardini"]
      : formula === "sala_tufo"
        ? ["Sala Tufo e relativi giardini"]
        : formula === "evento_in_giardino"
          ? ["Evento in giardino"]
          : ["Intera Location"];

  const totaleNetto = Number(formData?.totale_calcolato) || 0;
  const scontoFisso = Number(formData?.sconto_fisso) || 0;
  const numeroOspiti = Number(formData?.numero_ospiti) || 100;
  const bambini = Number(formData?.numero_bambini) || 0;

  const metaSummaryParts = [
    formData?.menu_label ? `Menu: ${formData.menu_label}` : "",
    formData?.sotto_tipo_evento ? `Evento: ${formData.sotto_tipo_evento}` : "",
    bambini > 0 ? `Bambini 3-12 anni: ${bambini}` : "",
    formData?.is_saturday ? "Supplemento Sabato (+10€/adulto)" : "",
    formData?.predisposto_da ? `Predisposto da: ${formData.predisposto_da}` : "",
    `Validità: ${Number(formData?.validita_giorni) || 30} giorni · Opzione: ${Number(formData?.opzione_giorni) || 7} giorni`,
    "Prezzi al netto IVA (60% Iovino Banqueting S.r.l. IVA 10% · 40% Santo Stefano S.r.l. IVA 22%)",
    formData?.note_proposta ? String(formData.note_proposta).trim() : "",
  ].filter(Boolean);

  await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);

  const existingClient =
    existingClientId && !isDemoClient
      ? await getClientByIdFromSupabase(existingClientId).catch(() => null)
      : existingClientId
        ? ((getStore().clients || []).find((c: any) => String(c?.id || "") === existingClientId) || null)
        : null;

  const isDemoQuote = isDemoClient || isDemoEntity(existingClient);

  const clientPayload = {
    ...(existingClient || {}),
    ...(isDemoQuote ? { is_demo: true } : {}),
    id: clientId,
    nome: String(formData?.cliente?.nome || existingClient?.nome || "Cliente").trim(),
    cognome: String(formData?.cliente?.cognome || existingClient?.cognome || "").trim(),
    partner: String(formData?.cliente?.partner || existingClient?.partner || "").trim() || undefined,
    sposera_nome: String(formData?.cliente?.partner || existingClient?.sposera_nome || "").trim() || undefined,
    email: String(formData?.cliente?.email || existingClient?.email || "").trim(),
    telefono: String(formData?.cliente?.telefono || existingClient?.telefono || "").trim(),
    codice_fiscale: String(formData?.cliente?.codice_fiscale || existingClient?.codice_fiscale || "").trim(),
    tipo_cliente: formData?.cliente?.tipo_cliente === "azienda" ? "azienda" : existingClient?.tipo_cliente || "privato",
    ragione_sociale: String(formData?.cliente?.ragione_sociale || existingClient?.ragione_sociale || "").trim() || undefined,
    partita_iva: String(formData?.cliente?.partita_iva || existingClient?.partita_iva || "").trim() || undefined,
    provenienza: existingClient?.provenienza || "Preventivatore 2026",
    tags: Array.from(
      new Set([
        "Preventivo",
        ...(Array.isArray(existingClient?.tags) ? existingClient.tags : []),
        tipoEvento === "wedding" ? "Sposi" : "Privato",
        ...(formData?.cliente?.tipo_cliente === "azienda" ? ["Aziendale"] : []),
        ...(isDemoQuote ? ["DEMO"] : []),
      ])
    ),
    created_at: existingClient?.created_at || nowIso,
    updated_at: nowIso,
  };

  // Arricchisce gli items salvando i metadati fiscali/commerciali nell'array JSONB (senza rompere compatibilità)
  const cleanItems = Array.isArray(formData?.items) ? formData.items : [];
  const quotePayload = {
    id: quoteId,
    ...(isDemoQuote ? { is_demo: true } : {}),
    codice_evento: formatEventCode(quoteId),
    client_id: clientId,
    tipo_evento: tipoEvento,
    sotto_tipo_evento: String(formData?.sotto_tipo_evento || (tipoEvento === "wedding" ? "Matrimonio" : "Evento Privato")),
    data_evento: formData?.data_evento || null,
    turno,
    tipo_esclusiva: tipoEsclusiva,
    formula_opzione: formula,
    spazi_riservati: spaziRiservati,
    numero_ospiti: numeroOspiti,
    prezzo: totaleNetto,
    totale_calcolato: totaleNetto,
    sconto_fisso: scontoFisso,
    importo_caparra: tipoEvento === "wedding" ? Math.min(1500, totaleNetto) : Math.round(totaleNetto * 0.3),
    importo_secondo_acconto: tipoEvento === "wedding" ? Math.min(3000, Math.max(0, totaleNetto - 1500)) : 0,
    status: "inviato",
    source: "preventivatore_2026",
    note_pulite: String(formData?.note_proposta || "").trim() || undefined,
    note_visita_segreteria: metaSummaryParts.join("\n"),
    items: cleanItems,
    created_at: nowIso,
    updated_at: nowIso,
    // Metadati estesi preservati nello store/R2
    meta_preventivo: {
      menu_key: formData?.menu_key || null,
      menu_label: formData?.menu_label || null,
      numero_bambini: bambini,
      is_saturday: Boolean(formData?.is_saturday),
      after_party_enabled: Boolean(formData?.after_party_enabled),
      after_party_rate: Number(formData?.after_party_rate) || 30,
      sconto_fisso: scontoFisso,
      predisposto_da: String(formData?.predisposto_da || "Direzione — La Terra degli Aranci"),
      validita_giorni: Number(formData?.validita_giorni) || 30,
      opzione_giorni: Number(formData?.opzione_giorni) || 7,
      iva_breakdown: formData?.iva_breakdown || null,
      note_proposta: String(formData?.note_proposta || "").trim(),
    },
  };

  // 1. Scrittura Primaria ACID su Supabase PostgreSQL EU (prima clients FK parent, poi quotes)
  let savedToSupabase = false;
  if (!isDemoQuote) {
    try {
      const cRes = await upsertClientsToSupabase([clientPayload]);
      if (!cRes.ok) {
        throw new Error(cRes.errors.join(" | "));
      }
      const qRes = await upsertQuotesToSupabase([quotePayload]);
      if (!qRes.ok) {
        throw new Error(qRes.errors.join(" | "));
      }
      // Persiste i metadati estesi della proposta su Supabase EU (immune ai cold start Vercel)
      await writeMetaPayloadToSupabase(`quote_meta:${quoteId}`, {
        meta_preventivo: quotePayload.meta_preventivo,
        sconto_fisso: scontoFisso,
        sotto_tipo_evento: quotePayload.sotto_tipo_evento,
      }).catch(() => undefined);
      savedToSupabase = true;
    } catch (error: any) {
      console.warn("Supabase avviso salvataggio preventivo, fallback locale attivo:", error?.message || error);
      logError("CONTRATTI", "Preventivatore", "PREVENTIVO_SUPABASE_ERRORE", error, { quoteId, clientId });
      saveQuoteLocal({
        ...formData,
        id: quoteId,
        cliente: clientPayload,
      });
    }
  } else {
    const store = getStore();
    if (!Array.isArray(store.clients)) store.clients = [];
    const existingClientIdx = store.clients.findIndex((c: any) => String(c?.id || "") === clientId);
    if (existingClientIdx >= 0) store.clients[existingClientIdx] = { ...store.clients[existingClientIdx], ...clientPayload };
    else store.clients.push(clientPayload);
    if (!Array.isArray(store.quotes)) store.quotes = [];
    store.quotes.push({ ...quotePayload, clients: clientPayload });
    saveStore(store);
  }

  // Aggiorna anche lo store in memoria per coerenza immediata + backup cifrato R2
  try {
    if (savedToSupabase) {
      const store = getStore();
      if (!Array.isArray(store.clients)) store.clients = [];
      const existingClientIdx = store.clients.findIndex((c: any) => String(c?.id || "") === clientId);
      if (existingClientIdx >= 0) store.clients[existingClientIdx] = { ...store.clients[existingClientIdx], ...clientPayload };
      else store.clients.push(clientPayload);
      if (!Array.isArray(store.quotes)) store.quotes = [];
      store.quotes.push({ ...quotePayload, clients: clientPayload });
      saveStore(store);
    }
    await persistStoreToCloud(undefined, { skipSupabase: isDemoQuote }).catch(() => undefined);
    const quoteVaultRes = await saveEncryptedDocumentToVault({
      kind: "quote_json",
      id: quoteId,
      fileName: `preventivo_${quotePayload.codice_evento || quoteId.slice(0, 8)}.json`,
      contentType: "application/json",
      jsonPayload: {
        ...quotePayload,
        clients: clientPayload,
      },
      gdriveSubfolder: "Preventivi",
      skipGDrive: isDemoQuote,
    });
    if (!quoteVaultRes.ok) {
      console.warn("Avviso backup cifrato preventivo:", quoteVaultRes.error);
    }
  } catch (r2Error) {
    console.warn("Avviso backup R2 preventivo:", r2Error);
    logError("CONTRATTI", "Preventivatore", "PREVENTIVO_R2_ERRORE", r2Error, { quoteId });
  }

  logActivity({
    category: "CONTRATTI",
    actor: String(formData?.predisposto_da || "Direzione Roberto"),
    action: "PREVENTIVO_CREATO",
    message: `Preventivo ${quotePayload.codice_evento} creato per ${clientPayload.nome} ${clientPayload.cognome} (€ ${totaleNetto.toLocaleString("it-IT")})`.trim(),
    metadata: { quoteId, clientId, tipoEvento, totaleNetto, savedToSupabase },
  });

  invalidateDataCache();
  revalidatePath("/admin");
  revalidatePath("/admin/preventivi");
  revalidatePath("/admin/clienti");
  revalidatePath(`/preventivi/${quoteId}`);
  return { success: true, quoteId, savedToSupabase };
}
