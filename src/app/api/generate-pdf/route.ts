import { NextRequest, NextResponse } from "next/server";
import React from "react";
import { renderToStream } from "@react-pdf/renderer";
import { ContractPdfTemplate } from "@/lib/pdf/ContractPdfTemplate";
import { saveEncryptedDocumentToVault } from "@/lib/documentVault";
import { getServiceSupabase } from "@/lib/supabase";
import { updateQuoteStatusLocalByPrefix, saveSignedContractLocal, freezeInstallmentsLocalByPrefix, getFinalContractByQuoteLocal, getAllQuotesLocal } from "@/lib/localDb";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { getQuotesFast, invalidateDataCache } from "@/lib/dataHelper";
import { generateSignature } from "@/lib/crypto";
import { logActivity, logError } from "@/lib/blackbox";
import { pushContractToGCal } from "@/lib/calendarSyncEngine";
import path from "path";
import fs from "fs";

// Cache in memoria delle immagini statiche (evita I/O disco sincrono ad ogni PDF)
const imageBase64Cache = new Map<string, string | null>();

const getBase64Image = (filePath: string) => {
  if (imageBase64Cache.has(filePath)) {
    return imageBase64Cache.get(filePath)!;
  }
  try {
    const bitmap = fs.readFileSync(filePath);
    const base64 = Buffer.from(bitmap).toString("base64");
    const ext = path.extname(filePath).substring(1);
    const dataUri = `data:image/${ext};base64,${base64}`;
    imageBase64Cache.set(filePath, dataUri);
    return dataUri;
  } catch (err) {
    console.error("Error reading image:", filePath, err);
    return null;
  }
};

export async function POST(req: NextRequest) {
  let body: any = null;
  try {
    body = await req.json();

    // ------------------------------------------------------------------
    // SICUREZZA ENDPOINT (S1 + S2) — PRIMA di qualsiasi effetto collaterale
    // ------------------------------------------------------------------
    await hydrateStoreFromCloud().catch(() => undefined);
    const preventivo = String(body.preventivo || "");
    const allQuotes = await getQuotesFast().catch(() => getAllQuotesLocal());
    const matchingQuote = preventivo
      ? allQuotes.find(q => String(q.id || "").toLowerCase().startsWith(preventivo.toLowerCase()))
      : undefined;

    // S1: un contratto definitivo (Fase 2) è già stato formalizzato per questo
    // preventivo. Rigenerare il PDF Fase 1 lo sovrascriverebbe: blocchiamo.
    if (preventivo && getFinalContractByQuoteLocal(preventivo)) {
      return NextResponse.json(
        { success: false, error: "Contratto definitivo già formalizzato per questo evento" },
        { status: 409 }
      );
    }

    // S2: firma HMAC del link. Con transizione morbida per le bozze preesistenti
    // già aperte nel browser (prive di `sig`), ammesse solo se il prezzo coincide
    // con quello del preventivo salvato in localDb.
    const expectedSig = generateSignature(String(body.prezzo ?? ""), preventivo);
    const providedSig = typeof body.sig === "string" ? body.sig : "";

    if (providedSig) {
      if (providedSig !== expectedSig) {
        return NextResponse.json(
          { success: false, error: "Firma di sicurezza non valida o manomessa" },
          { status: 403 }
        );
      }
    } else {
      const bodyPrice = Number(body.prezzo);
      const quotePrice = matchingQuote
        ? Number(matchingQuote.prezzo ?? matchingQuote.totale ?? matchingQuote.totale_calcolato)
        : NaN;
      const priceMatches =
        matchingQuote != null &&
        Number.isFinite(bodyPrice) &&
        Number.isFinite(quotePrice) &&
        Math.abs(quotePrice - bodyPrice) < 0.005;

      if (!priceMatches) {
        return NextResponse.json(
          { success: false, error: "Firma di sicurezza non valida o manomessa" },
          { status: 403 }
        );
      }
      console.warn(
        "[generate-pdf] Firma `sig` assente: completamento consentito per bozza preesistente con prezzo coincidente.",
        { preventivo, prezzo: bodyPrice }
      );
    }

    // Art. 2-bis: recupera dal preventivo locale i metadati di concessione
    // (tipo_esclusiva, spazi_riservati, turno) se non già presenti nel body.
    if (!body.datiCliente) body.datiCliente = {};
    if (matchingQuote) {
      if (body.datiCliente.tipo_esclusiva == null) {
        body.datiCliente.tipo_esclusiva = matchingQuote.tipo_esclusiva;
      }
      if (body.datiCliente.spazi_riservati == null) {
        body.datiCliente.spazi_riservati =
          matchingQuote.spazi_riservati ?? matchingQuote.spazi_selezionati;
      }
      if (body.datiCliente.turno == null) {
        body.datiCliente.turno = matchingQuote.turno ?? matchingQuote.turno_evento;
      }
    }

    const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const safeName = `${body.datiCliente?.nome || 'Anon'}-${body.datiCliente?.cognome || 'Anon'}`.replace(/[^a-zA-Z0-9._-]+/g, '-');
    const docId = String(matchingQuote?.id || body.preventivo || `${timestamp}_${safeName}`).trim();
    const gdriveSubfolder =
      body.tipoContratto === 'wedding' ? 'Contratti Wedding' : 'Contratti Eventi';

    // 1. Archiviazione cifrata AES-256-GCM del payload firmato (R2 + fallback outbox temporanea Supabase)
    const rawVaultRes = await saveEncryptedDocumentToVault({
      kind: 'contract_raw',
      id: docId,
      fileName: `${timestamp}_${safeName}.json`,
      contentType: 'application/json',
      jsonPayload: body,
      skipGDrive: true,
    });

    const logoSimboloPath = getBase64Image(path.join(process.cwd(), "public", "tda-simbolo.png"));
    const logoRightPath = getBase64Image(path.join(process.cwd(), "public", "logo-testo.png"));
    const firmaRobertoPath = getBase64Image(path.join(process.cwd(), "public", "firma-roberto.png"));
    const firmaRosariaPath = getBase64Image(path.join(process.cwd(), "public", "firma-rosaria.png"));
    
    // Genera il PDF stream in memoria
    const stream = await renderToStream(
      React.createElement(ContractPdfTemplate, {
        tipoContratto: body.tipoContratto,
        lang: body.lingua,
        data: body.datiCliente,
        preventivo: body.preventivo,
        prezzo: body.prezzo,
        firmaContratto: body.firma_disegnata,
        firmaClausole: body.firma_disegnata_clausole,
        logoPath: logoSimboloPath,
        logoRightPath: logoRightPath,
        firmaRobertoPath: firmaRobertoPath,
        firmaRosariaPath: firmaRosariaPath
      })
    );

    // Converti stream a buffer per rispondere con un file
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const pdfBuffer = Buffer.concat(chunks);

    // 2. Archiviazione cifrata AES-256-GCM del PDF firmato (R2 primario + doppio backup Google Drive + outbox temporanea se R2 giù)
    const pdfVaultRes = await saveEncryptedDocumentToVault({
      kind: 'contract_pdf',
      id: docId,
      fileName: `${timestamp}_${safeName}.pdf`,
      contentType: 'application/pdf',
      buffer: pdfBuffer,
      gdriveSubfolder,
    });

    if (!pdfVaultRes.ok) {
      return NextResponse.json(
        {
          success: false,
          error:
            pdfVaultRes.error ||
            "Archivio cloud temporaneamente non raggiungibile. Riprova tra qualche istante.",
        },
        { status: 503 }
      );
    }

    const fileUrl = `/api/pdf/${encodeURIComponent(docId)}`;

    // Salva l'anagrafica completa ed i dati contrattuali firmati dal cliente nel DB locale (con riferimenti cifrati R2)
    saveSignedContractLocal({
      ...body,
      pdf_url: fileUrl,
      r2_pdf_key: pdfVaultRes.r2Key,
      r2_raw_key: rawVaultRes.r2Key,
      pdf_sha256: pdfVaultRes.sha256,
      vault_storage: pdfVaultRes.storage,
      signed_at: new Date().toISOString(),
      firmato_cliente_at: new Date().toISOString(),
      status: "in_attesa_controfirma",
      in_attesa_controfirma: true,
    });

    // AGGIORNAMENTO STATO: Quando il cliente firma, passa a 'in_attesa_controfirma' per la convalida di Roberto
    if (body.preventivo) {
      const targetQuoteId = matchingQuote?.id ? String(matchingQuote.id) : "";
      try {
        const supabase = getServiceSupabase();
        const upd = supabase
          .from('quotes')
          .update({ status: 'in_attesa_controfirma', updated_at: new Date().toISOString() });
        if (targetQuoteId) {
          await upd.eq('id', targetQuoteId);
        } else {
          await upd.ilike('id', `${body.preventivo}%`);
        }
      } catch (dbErr) {
        console.warn("Supabase update error:", dbErr);
      }
      updateQuoteStatusLocalByPrefix(body.preventivo, 'in_attesa_controfirma');

      // Congelamento acconti ufficiale TDA:
      // 1° acconto fisso: €1.500 alla firma (Santo Stefano Srl)
      // 2° acconto forfettario: €3.000 a -6 mesi (Iovino Banqueting Srl)
      // Il saldo finale a 10-15 giorni prima dell'evento assorbe il residuo e le integrazioni extra.
      const totaleContratto = Number(body.prezzo) || 0;
      const caparra = Math.min(1500, totaleContratto);
      const secondoAcconto = Math.min(3000, Math.max(0, totaleContratto - caparra));
      try {
        const supabase = getServiceSupabase();
        const rateUpd = supabase
          .from('quotes')
          .update({ importo_caparra: caparra, importo_secondo_acconto: secondoAcconto });
        if (targetQuoteId) {
          await rateUpd.eq('id', targetQuoteId).is('importo_caparra', null);
        } else {
          await rateUpd.ilike('id', `${body.preventivo}%`).is('importo_caparra', null);
        }
      } catch (dbErr) {
        console.warn("Supabase update error (congelamento rate):", dbErr);
      }
      freezeInstallmentsLocalByPrefix(body.preventivo, caparra, secondoAcconto);

      await persistStoreToCloud().catch(() => undefined);
      invalidateDataCache();

      const dataEventoPdf = body.datiCliente?.data_evento || matchingQuote?.data_evento;
      if (dataEventoPdf) {
        await pushContractToGCal({
          quoteId: matchingQuote?.id || body.preventivo,
          nome: body.datiCliente?.nome || matchingQuote?.clients?.nome || "Cliente",
          cognome: body.datiCliente?.cognome || matchingQuote?.clients?.cognome || "",
          telefono: body.datiCliente?.telefono || matchingQuote?.clients?.telefono,
          email: body.datiCliente?.email || matchingQuote?.clients?.email,
          tipoEvento: body.tipoContratto || matchingQuote?.tipo_evento || "wedding",
          dataEvento: String(dataEventoPdf),
          turno: body.datiCliente?.turno || matchingQuote?.turno || "pranzo",
          tipoEsclusiva: body.datiCliente?.tipo_esclusiva || matchingQuote?.tipo_esclusiva || "esclusiva",
          spaziRiservati: body.datiCliente?.spazi_riservati || matchingQuote?.spazi_riservati,
          status: "in_attesa_controfirma",
        }).catch(() => undefined);
      }
    }

    logActivity({
      level: "INFO",
      category: "CONTRATTI",
      actor: "Cliente Sposi",
      action: "CONTRATTO_FIRMATO",
      message: `Contratto ${body.tipo || "wedding"} firmato con successo per preventivo ${body.preventivo} (Totale: €${body.prezzo})`,
      metadata: {
        preventivo: body.preventivo,
        prezzo: body.prezzo,
        fileUrl,
        sposo: body.datiCliente?.nome_sposo,
        sposa: body.datiCliente?.nome_sposa,
      },
    });

    return NextResponse.json({ 
      success: true, 
      message: "PDF generato e salvato con successo",
      url: fileUrl 
    });
  } catch (error: any) {
    console.error("ERRORE GENERALE:", error);
    logError("CONTRATTI", "Sistema", "ERRORE_GENERAZIONE_PDF_CONTRATTO", error, {
      preventivo: body?.preventivo,
    });
    return NextResponse.json({ success: false, error: "Errore interno durante la generazione del PDF" }, { status: 500 });
  }
}
