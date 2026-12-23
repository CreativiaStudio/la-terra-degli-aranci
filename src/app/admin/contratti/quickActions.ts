"use server";

import { revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { generateSignature } from "@/lib/crypto";
import { checkSlotAvailability, normalizeEventDate } from "@/lib/slotAvailability";
import { saveAdminQuickQuoteLocal, markQuickOptionConvertedLocal, getStore, saveStore } from "@/lib/localDb";
import { saveContractToVault } from "@/lib/contractVault";
import { isoToItalian } from "@/lib/dateInput";
import {
  DEFAULT_SEVERE_ALLERGY_CLAUSE_IT,
  detectSemiFormula,
  SEMI_ESCLUSIVA_FORMULE,
} from "@/lib/contractMeta";
import { logActivity, logError } from "@/lib/blackbox";
import { pushContractToGCal } from "@/lib/calendarSyncEngine";
import {
  upsertClientsToSupabase,
  getClientByIdFromSupabase,
  upsertQuotesToSupabase,
  writeMetaPayloadToSupabase,
} from "@/lib/supabaseDb";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { invalidateDataCache } from "@/lib/dataHelper";
import { getSafeQuoteUrlRef, isDemoEntity } from "@/lib/demoRolePlay";

interface QuickContractInput {
  clientId?: string;
  nome: string;
  cognome: string;
  telefono: string;
  email: string;
  partnerNome?: string;
  partnerCognome?: string;
  tipoEvento: "wedding" | "eventi";
  /** Sottotipo libero per Contratto Eventi Elastico (Comunione, Battesimo, Aziendale, ecc.). */
  sottoTipoEvento?: string;
  dataEvento: string;
  turno: "pranzo" | "cena";
  orarioInizio?: string;
  orarioFine?: string;
  numeroOspiti?: number;
  tipoEsclusiva: "esclusiva" | "semi_esclusiva";
  spaziRiservati?: string[];
  prezzo: number;
  note?: string;
  /** Clausole particolari concordate per Contratto Eventi Elastico. */
  clausolePersonalizzate?: string;
  /** Testo editabile della clausola allergie alimentari gravi (Art. 4-ter). */
  clausolaAllergie?: string;
  tipoCliente?: "privato" | "azienda";
  ragioneSociale?: string;
  partitaIva?: string;
  codiceFiscale?: string;
  sdi?: string;
  pec?: string;
  caparraPersonalizzata?: number;
  secondoAccontoPersonalizzato?: number;
  /** Id dell'opzione rapida da calendario che viene formalizzata con questo contratto. */
  opzioneDaConvertireId?: string;
}

/** Importi standard degli acconti TDA. */
const CAPARRA_STANDARD = 1500;
const SECONDO_ACCONTO_STANDARD = 3000;

function formatEuro(value: number): string {
  return new Intl.NumberFormat("it-IT", { minimumFractionDigits: 0, maximumFractionDigits: 0 }).format(
    Math.max(0, Math.round(value))
  );
}

function formatEventDate(value: string): string {
  const iso = normalizeEventDate(value);
  if (iso) return isoToItalian(iso) || iso;
  return String(value || "").trim();
}

function buildWhatsAppText(params: {
  nome: string;
  dataEvento: string;
  turno: string;
  tipoEsclusiva: string;
  spaziRiservati?: string[];
  prezzo: number;
  caparra: number;
  secondoAcconto: number;
  saldo: number;
  absoluteUrl: string;
}): string {
  const semiKey = detectSemiFormula(params.spaziRiservati);
  const formula =
    params.tipoEsclusiva === "esclusiva"
      ? "Esclusiva (intera giornata)"
      : semiKey
        ? `Semi-esclusiva · ${SEMI_ESCLUSIVA_FORMULE[semiKey].label} (turno ${params.turno})`
        : `Semi-esclusiva (turno ${params.turno})`;

  const righe = [
    `Ciao ${params.nome}, ecco il riepilogo del contratto presso La Terra degli Aranci:`,
    "",
    `📅 Data evento: ${params.dataEvento}`,
    `⏰ Turno: ${params.turno}`,
    `🏛️ Formula: ${formula}`,
  ];

  if (params.spaziRiservati && params.spaziRiservati.length > 0) {
    righe.push(`📍 Spazi riservati: ${params.spaziRiservati.join(", ")}`);
  }

  if (params.prezzo > 0) {
    righe.push(
      `💶 Canone fitto location: € ${formatEuro(params.prezzo)} (100% Santo Stefano Srl)`,
      `🔒 Caparra confirmatoria (alla firma): € ${formatEuro(params.caparra)}`
    );
  } else {
    righe.push(
      `💶 Tariffa banqueting: Tariffa scalare base (€ 130/ospite per 100+ ospiti, +10€ per 70–99 ospiti)`,
      `🔒 Caparra confirmatoria (per bloccare la data): € ${formatEuro(params.caparra)} (Santo Stefano Srl)`
    );
  }

  if (params.secondoAcconto > 0) {
    righe.push(`📆 2° acconto (a -6 mesi dall'evento): € ${formatEuro(params.secondoAcconto)} (Iovino Banqueting Srl)`);
  }

  if (params.prezzo > 0) {
    righe.push(`💳 Saldo (all'evento): € ${formatEuro(params.saldo)}`);
  } else {
    righe.push(`💳 Saldo: il giorno dell'evento in base al numero definitivo ospiti (comunicato a 10 gg)`);
  }

  righe.push(
    "",
    "Compila e firma il contratto digitale qui:",
    params.absoluteUrl
  );

  return righe.join("\n");
}

function getBaseUrl(): string {
  const configured =
    process.env.NEXT_PUBLIC_APP_URL ||
    process.env.NEXT_PUBLIC_BASE_URL ||
    process.env.APP_URL ||
    "https://ecosistema.laterradegliaranci.it";
  return String(configured).replace(/\/+$/, "");
}

/**
 * Crea in un click un preventivo formale + contratto digitale per un accordo diretto
 * preso in sede dall'admin (canale "accordo_diretto").
 *
 * Restituisce il link crittografato firmato, il QR code pronto per la stampa e il
 * testo WhatsApp da inviare alla coppia.
 */
export async function createQuickContract(data: QuickContractInput) {
  try {
    // 1. Verifica disponibilità di data/turno/spazi
    const availability = checkSlotAvailability(
      data.dataEvento,
      data.turno,
      data.tipoEsclusiva,
      data.spaziRiservati,
      data.opzioneDaConvertireId
    );

    if (!availability.available) {
      return {
        success: false as const,
        error: availability.conflictReason || "Slot non disponibile per la data selezionata.",
      };
    }

    const isAzienda = data.tipoCliente === "azienda";
    if (isAzienda && !String(data.ragioneSociale || "").trim()) {
      return { success: false as const, error: "Inserisci la Ragione Sociale dell'azienda." };
    }

    const prezzo = Number(data.prezzo) || 0;
    const prezzoStr = String(prezzo);

    // Acconti: valori personalizzati da Roberto oppure standard TDA.
    // Se prezzo === 0 (tariffa scalare), la caparra blocca comunque la data.
    const caparra =
      typeof data.caparraPersonalizzata === "number" && Number.isFinite(data.caparraPersonalizzata)
        ? Math.max(0, data.caparraPersonalizzata)
        : (prezzo > 0 ? Math.min(CAPARRA_STANDARD, prezzo) : CAPARRA_STANDARD);
    const secondoAcconto =
      typeof data.secondoAccontoPersonalizzato === "number" && Number.isFinite(data.secondoAccontoPersonalizzato)
        ? Math.max(0, data.secondoAccontoPersonalizzato)
        : data.tipoEvento === "wedding"
          ? (prezzo > 0 ? Math.min(SECONDO_ACCONTO_STANDARD, Math.max(0, prezzo - caparra)) : SECONDO_ACCONTO_STANDARD)
          : 0;

    if (prezzo > 0 && caparra + secondoAcconto > prezzo) {
      return {
        success: false as const,
        error: "La somma di caparra e 2° acconto supera il prezzo concordato: correggi gli importi.",
      };
    }
    const saldo = prezzo > 0 ? Math.max(0, prezzo - caparra - secondoAcconto) : 0;

    // Opzione tecnica di 7 giorni: mantiene la data bloccata fino alla firma.
    const now = new Date();
    const scadenza = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
    const opzione = {
      attiva: true,
      tipo: data.tipoEsclusiva,
      data_inizio: now.toISOString(),
      scadenza: scadenza.toISOString(),
      turno: data.turno,
      spazi: data.spaziRiservati || [],
      canale: "accordo_diretto",
    };

    // Voce di contratto: Canone Fitto Struttura o Tariffa Scalare
    const items = [
      {
        id: Date.now(),
        descrizione: prezzo > 0 ? "Canone Fitto Struttura" : "Tariffa Base Scalare Wedding (€ 130/ospite 100+, +10€ 70–99)",
        quantita: 1,
        prezzo_unitario: prezzo,
        splitKey: "ss100",
        totale: prezzo,
      },
    ];

    const normalizedDate = normalizeEventDate(data.dataEvento) || data.dataEvento;
    const clausolaAllergieFinal =
      String(data.clausolaAllergie ?? "").trim() || DEFAULT_SEVERE_ALLERGY_CLAUSE_IT;
    const clausolePersonalizzateFinal = String(data.clausolePersonalizzate ?? "").trim();
    const sottoTipoFinal =
      String(data.sottoTipoEvento || "").trim() ||
      (data.tipoEvento === "wedding" ? "Matrimonio" : "Evento Privato");

    const noteComposte = [
      data.note || "",
      data.orarioInizio || data.orarioFine
        ? `Orario concordato: ${data.orarioInizio || "—"} – ${data.orarioFine || "—"}`
        : "",
      clausolePersonalizzateFinal ? `Clausole particolari: ${clausolePersonalizzateFinal}` : "",
    ]
      .filter(Boolean)
      .join("\n");

    // 2. Cliente + preventivo formale (collega il profilo CRM esistente quando selezionato)
    await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
    const explicitClientId = String(data.clientId || "").trim() || undefined;
    const isDemoClientSelection = isDemoEntity({ id: explicitClientId });
    const existingClient =
      explicitClientId && !isDemoClientSelection
        ? await getClientByIdFromSupabase(explicitClientId).catch(() => null)
        : explicitClientId
          ? ((getStore().clients || []).find((c: any) => String(c?.id || "") === explicitClientId) || null)
          : null;

    const savedQuick = saveAdminQuickQuoteLocal({
      client_id: explicitClientId,
      existing_client: existingClient,
      cliente: {
        nome: data.nome,
        cognome: data.cognome,
        email: data.email,
        telefono: data.telefono,
        partnerNome: data.partnerNome,
        partnerCognome: data.partnerCognome,
        codice_fiscale: data.codiceFiscale,
      },
      tipo_cliente: isAzienda ? "azienda" : "privato",
      ragione_sociale: data.ragioneSociale,
      partita_iva: data.partitaIva,
      sdi: data.sdi,
      pec: data.pec,
      tipo_evento: data.tipoEvento,
      data_evento: normalizedDate,
      turno: data.turno,
      tipo_esclusiva: data.tipoEsclusiva,
      spazi_riservati: data.spaziRiservati || [],
      canale_contratto: "accordo_diretto",
      source: "admin_rapido",
      fase_contratto: "accordo_diretto",
      prezzo,
      items,
      note: noteComposte,
      opzione,
      importo_caparra: caparra,
      importo_secondo_acconto: secondoAcconto,
    });

    const isDemoQuick =
      isDemoClientSelection ||
      isDemoEntity(existingClient) ||
      isDemoEntity(savedQuick.client) ||
      isDemoEntity(savedQuick.quote);

    const quote = savedQuick.quote;
    const client = savedQuick.client;
    let quoteId = savedQuick.quoteId;

    if (isDemoQuick) {
      if (!String(quoteId).startsWith("quote-demo-")) {
        quoteId = `quote-demo-${quoteId}`;
        (quote as any).id = quoteId;
      }
      (quote as any).is_demo = true;
      (client as any).is_demo = true;
    }

    // Arricchisce l'oggetto quote salvato con i campi elastici e la clausola allergie
    Object.assign(quote as any, {
      sotto_tipo_evento: sottoTipoFinal,
      orario_inizio: data.orarioInizio || "",
      orario_fine: data.orarioFine || "",
      numero_ospiti: Number(data.numeroOspiti) || 0,
      clausole_personalizzate: clausolePersonalizzateFinal,
      clausola_allergie: clausolaAllergieFinal,
      note_pulite: clausolePersonalizzateFinal || data.note || "",
      note_visita_segreteria: noteComposte,
    });

    if (Array.isArray((client as any).tags)) {
      (client as any).tags = (client as any).tags.filter(
        (t: unknown) => !/^preventivo(\s*2026)?$/i.test(String(t ?? "").trim())
      );
    }

    // Salva lo store locale aggiornato con i campi elastici prima del backup cloud
    try {
      const st = getStore();
      const idx = (st.quotes || []).findIndex(
        (q: any) => q?.id === savedQuick.quoteId || q?.id === quoteId
      );
      if (idx >= 0) {
        st.quotes[idx] = { ...st.quotes[idx], ...(quote as any), id: quoteId };
      }
      const cIdx = (st.clients || []).findIndex((c: any) => c?.id === client.id);
      if (cIdx >= 0 && (isDemoQuick || Array.isArray((client as any).tags))) {
        st.clients[cIdx] = { ...st.clients[cIdx], ...(client as any) };
      }
      saveStore(st);
    } catch {
      // ignore
    }

    // Scrittura primaria ACID su Supabase EU (clients -> quotes + metadati elastici) + backup cifrato R2
    try {
      if (!isDemoQuick) {
        await upsertClientsToSupabase([client]);
        await upsertQuotesToSupabase([quote]);
        await writeMetaPayloadToSupabase(`quote_meta:${quoteId}`, {
          sotto_tipo_evento: sottoTipoFinal,
          orario_inizio: data.orarioInizio || "",
          orario_fine: data.orarioFine || "",
          clausole_personalizzate: clausolePersonalizzateFinal,
          clausola_allergie: clausolaAllergieFinal,
          numero_ospiti: Number(data.numeroOspiti) || 0,
        }).catch(() => undefined);
      }
      await persistStoreToCloud(undefined, { skipSupabase: isDemoQuick });
      invalidateDataCache();
    } catch (sbErr: any) {
      console.warn("Avviso persistenza Supabase quickContract:", sbErr?.message || sbErr);
    }

    // Se il contratto formalizza un'opzione rapida da calendario, la chiude collegandola al nuovo preventivo.
    if (data.opzioneDaConvertireId) {
      markQuickOptionConvertedLocal(data.opzioneDaConvertireId, quoteId);
      revalidatePath("/admin/calendario");
    }

    // Blindatura multi-posizione: snapshot atomico del contratto appena generato.
    saveContractToVault(quoteId, {
      quote,
      client,
      canale: "accordo_diretto",
      tipoEvento: data.tipoEvento,
      generated_at: new Date().toISOString(),
    }, "quick_action");

    // Sync outbound su Google Calendar (aggiorna eventuale opzione convertita o crea evento ?, mai su entità demo)
    if (!isDemoQuick) {
      try {
        await pushContractToGCal({
          quoteId,
          nome: data.nome,
          cognome: data.cognome,
          telefono: data.telefono,
          email: data.email,
          tipoEvento: data.tipoEvento,
          dataEvento: normalizedDate,
          turno: data.turno,
          tipoEsclusiva: data.tipoEsclusiva,
          spaziRiservati: data.spaziRiservati,
          status: "pending",
          opzioneDaConvertireId: data.opzioneDaConvertireId,
          note: data.note,
        });
      } catch {
        // Sync outbound non bloccante
      }
    }

    // Invariante 2: riferimento preventivo sicuro (8 char per UUID reali, ID completo per entità demo/composite).
    const preventivo = getSafeQuoteUrlRef(quote.id);

    // Invariante 1: la firma del link è calcolata sui dati contrattuali.
    const sig = generateSignature(prezzoStr, preventivo);

    const url = `/contratti/${data.tipoEvento}?prezzo=${prezzoStr}&preventivo=${preventivo}&sig=${sig}`;
    const absoluteUrl = `${getBaseUrl()}${url}`;

    // 3. QR code come data URL base64
    const qrCodeDataUrl = await QRCode.toDataURL(absoluteUrl, {
      width: 512,
      margin: 2,
      errorCorrectionLevel: "M",
    });

    // 4. Messaggio WhatsApp pronto per l'invio
    const whatsappText = buildWhatsAppText({
      nome: data.nome,
      dataEvento: formatEventDate(data.dataEvento),
      turno: data.turno,
      tipoEsclusiva: data.tipoEsclusiva,
      spaziRiservati: data.spaziRiservati,
      prezzo,
      caparra,
      secondoAcconto,
      saldo,
      absoluteUrl,
    });

    logActivity({
      level: "INFO",
      category: "CONTRATTI",
      actor: "Direzione Roberto",
      action: "CONTRATTO_EMESSO",
      message: `Emissione contratto ${data.tipoEvento} per ${data.nome} ${data.cognome || ""}${data.partnerNome ? ` & ${data.partnerNome}` : ""}: data ${data.dataEvento}, totale €${prezzo} (Opzione 7gg)`,
      metadata: {
        quoteId,
        preventivo,
        dataEvento: data.dataEvento,
        prezzo,
        tipoEsclusiva: data.tipoEsclusiva,
      },
    });

    revalidatePath("/admin/contratti");
    revalidatePath("/admin/clienti");

    return {
      success: true as const,
      url,
      absoluteUrl,
      qrCodeDataUrl,
      preventivo,
      sig,
      whatsappText,
      caparra,
      secondoAcconto,
      saldo,
      quoteId,
    };
  } catch (error) {
    console.error("Errore createQuickContract:", error);
    logError("CONTRATTI", "Direzione Roberto", "ERRORE_CREAZIONE_CONTRATTO", error, {
      nome: data.nome,
      dataEvento: data.dataEvento,
    });
    return {
      success: false as const,
      error:
        error instanceof Error
          ? error.message
          : "Errore durante la creazione del contratto rapido.",
    };
  }
}
