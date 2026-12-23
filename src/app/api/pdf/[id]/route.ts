import { NextRequest, NextResponse } from "next/server";
import React from "react";
import { renderToStream } from "@react-pdf/renderer";
import { ContractPdfTemplate } from "@/lib/pdf/ContractPdfTemplate";
import { getQuotesFast, invalidateDataCache } from "@/lib/dataHelper";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { listPdfsInR2 } from "@/lib/r2";
import { readEncryptedDocumentFromVault, readRawR2ObjectBuffer } from "@/lib/documentVault";
import { getSignedContractLocal } from "@/lib/localDb";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { verifyClientSessionToken } from "@/lib/magicLinkAuth";
import { findUniqueQuoteByIdOrPrefix, isDemoRoleAuthorizedForTarget } from "@/lib/demoRolePlay";
import path from "path";
import fs from "fs";

const getBase64Image = (filePath: string) => {
  try {
    const bitmap = fs.readFileSync(filePath);
    const base64 = Buffer.from(bitmap).toString("base64");
    const ext = path.extname(filePath).substring(1);
    return `data:image/${ext};base64,${base64}`;
  } catch (err) {
    return null;
  }
};

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;

    // Verifica autorizzazione sessione staff/admin o cliente
    const staffCookie = req.cookies.get(SESSION_COOKIE_NAME)?.value;
    const staffSession = staffCookie ? await verifySessionToken(staffCookie) : null;
    const clientCookie = req.cookies.get("tda_client_session")?.value;
    const clientSession = clientCookie ? verifyClientSessionToken(clientCookie) : null;
    const isAdmin = staffSession?.role === "admin";

    // Streaming protetto per PDF legacy su R2 (solo Admin, mai redirect verso URL pubblici)
    const legacyKey = req.nextUrl.searchParams.get("legacyKey")?.trim();
    if (legacyKey) {
      if (!isAdmin) {
        return NextResponse.json({ error: "Accesso non autorizzato" }, { status: 403 });
      }
      if (!legacyKey.startsWith("contratti/") || legacyKey.includes("..") || legacyKey.includes("\\")) {
        return NextResponse.json({ error: "Chiave documento non valida" }, { status: 400 });
      }
      const legacyBuf = await readRawR2ObjectBuffer(legacyKey);
      if (!legacyBuf) {
        return NextResponse.json({ error: "Documento legacy non trovato" }, { status: 404 });
      }
      return new NextResponse(new Uint8Array(legacyBuf), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="contratto_archiviato.pdf"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const quotes = await getQuotesFast();

    // Cerca il preventivo corrispondente (match esatto prioritario, evita collisioni prefisso 'quote-de')
    let matchingQuote =
      findUniqueQuoteByIdOrPrefix(quotes, id) ||
      quotes.find((q) => String(q?.client_id || "").toLowerCase() === id.toLowerCase());

    if (!matchingQuote) {
      await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
      invalidateDataCache("quotes");
      const refreshedQuotes = await getQuotesFast();
      matchingQuote =
        findUniqueQuoteByIdOrPrefix(refreshedQuotes, id) ||
        refreshedQuotes.find((q) => String(q?.client_id || "").toLowerCase() === id.toLowerCase());
    }

    if (!matchingQuote) {
      return NextResponse.json({ error: "Preventivo non trovato" }, { status: 404 });
    }

    const isOwner =
      clientSession?.clientId === matchingQuote.client_id ||
      (matchingQuote.clients?.email &&
        clientSession?.email?.toLowerCase() === matchingQuote.clients.email.toLowerCase());
    const isDemoAuthorized =
      !clientSession &&
      isDemoRoleAuthorizedForTarget({
        role: staffSession?.role,
        sessionClientId: staffSession?.clientId,
        quoteOrClient: matchingQuote,
      });

    if (!isAdmin && !isOwner && !isDemoAuthorized) {
      return NextResponse.json({ error: "Accesso non autorizzato" }, { status: 403 });
    }

    const client = matchingQuote.clients || { nome: "Cliente", cognome: "TDA" };

    // Streaming Addendum B cifrato su R2
    const addendumId = req.nextUrl.searchParams.get("addendum")?.trim();
    if (addendumId) {
      const addRes = await readEncryptedDocumentFromVault({
        kind: "addendum_pdf",
        id: addendumId,
      });
      if (!addRes.found || !addRes.buffer) {
        return NextResponse.json({ error: "Addendum non trovato" }, { status: 404 });
      }
      return new NextResponse(new Uint8Array(addRes.buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="addendum_${client.cognome || "tda"}.pdf"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    // 1. Legge il PDF contrattuale cifrato AES-256-GCM da R2 (o auto-recupero da outbox Supabase)
    const quoteFullId = String(matchingQuote.id);
    let vaultPdf = await readEncryptedDocumentFromVault({
      kind: "contract_pdf",
      id: quoteFullId,
    });
    if (!vaultPdf.found && id !== quoteFullId) {
      vaultPdf = await readEncryptedDocumentFromVault({
        kind: "contract_pdf",
        id,
      });
    }
    if (vaultPdf.found && vaultPdf.buffer) {
      return new NextResponse(new Uint8Array(vaultPdf.buffer), {
        status: 200,
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `inline; filename="contratto_firmato_${client.cognome || "tda"}.pdf"`,
          "Cache-Control": "private, no-store",
        },
      });
    }

    const nomeRaw = (client.nome || "").toLowerCase().replace(/[^a-z0-9]/g, "");
    const cognomeRaw = (client.cognome || "").toLowerCase().replace(/[^a-z0-9]/g, "");

    // 2. Retrocompatibilità: streaming server-side di eventuali vecchi PDF già su R2 (senza redirect pubblico)
    const signedPdfs = await Promise.all([
      listPdfsInR2("contratti/wedding/"),
      listPdfsInR2("contratti/eventi/")
    ]).then(([w, e]) => [...(w || []), ...(e || [])]).catch(() => []);

    const idClean = id.toLowerCase().replace(/[^a-z0-9]/g, "");
    const matchedPdf = signedPdfs.find(pdf => {
      const keyLower = pdf.key.toLowerCase().replace(/[^a-z0-9]/g, "");
      if (idClean && keyLower.includes(idClean)) return true;
      return Boolean(nomeRaw && cognomeRaw && keyLower.includes(nomeRaw) && keyLower.includes(cognomeRaw));
    });

    if (matchedPdf?.key) {
      const rawBuf = await readRawR2ObjectBuffer(matchedPdf.key);
      if (rawBuf) {
        return new NextResponse(new Uint8Array(rawBuf), {
          status: 200,
          headers: {
            "Content-Type": "application/pdf",
            "Content-Disposition": `inline; filename="contratto_firmato_${client.cognome || "tda"}.pdf"`,
            "Cache-Control": "private, no-store",
          },
        });
      }
    }

    // 3. Fallback rigenerazione PDF dal JSON firmato cifrato su R2 (contract_raw) o dallo store locale
    const vaultRaw = await readEncryptedDocumentFromVault<any>({
      kind: "contract_raw",
      id: quoteFullId,
    }).catch(() => ({ found: false as const }));
    const savedContract = (vaultRaw.found && vaultRaw.json ? vaultRaw.json : null) || getSignedContractLocal(id);
    const contractData = savedContract?.datiCliente || {
      tipo_cliente: 'privato',
      nome: client.nome || 'Sposo',
      cognome: client.cognome || 'TDA',
      codice_fiscale: client.codice_fiscale || 'PPEMRA83L15F205G',
      email: client.email || 'sposi@laterradegliaranci.it',
      telefono: client.telefono || '+39 081 1234567',
      data_evento: matchingQuote.data_evento || '2027-06-18',
      citta_di_residenza: 'Napoli',
      indirizzo: 'Piazzetta Santo Stefano',
      numero_civico: '7',
      accetto: true,
      comunicazione_terzi: true,
      marketing: 'SI'
    };

    const logoSimboloPath = getBase64Image(path.join(process.cwd(), "public", "tda-simbolo.png"));
    const logoRightPath = getBase64Image(path.join(process.cwd(), "public", "logo-testo.png"));
    const firmaRobertoPath = getBase64Image(path.join(process.cwd(), "public", "firma-roberto.png"));
    const firmaRosariaPath = getBase64Image(path.join(process.cwd(), "public", "firma-rosaria.png"));

    const stream = await renderToStream(
      React.createElement(ContractPdfTemplate, {
        tipoContratto: savedContract?.tipoContratto || (matchingQuote.tipo_evento === 'eventi' ? 'eventi' : 'wedding'),
        lang: savedContract?.lingua || 'it',
        data: contractData,
        preventivo: matchingQuote.id ? matchingQuote.id.slice(0, 8) : 'demo',
        prezzo: savedContract?.prezzo || (matchingQuote.totale_calcolato || 15200).toString(),
        firmaContratto: savedContract?.firma_disegnata || '',
        firmaClausole: savedContract?.firma_disegnata_clausole || '',
        logoPath: logoSimboloPath,
        logoRightPath: logoRightPath,
        firmaRobertoPath: firmaRobertoPath,
        firmaRosariaPath: firmaRosariaPath
      })
    );

    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.from(chunk));
    }
    const pdfBuffer = Buffer.concat(chunks);

    return new NextResponse(pdfBuffer, {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `inline; filename="contratto_firmato_${client.cognome || 'tda'}.pdf"`,
      },
    });
  } catch (error: any) {
    console.error("Errore streaming PDF:", error);
    return new NextResponse("Errore durante il caricamento del documento PDF: " + error.message, { status: 500 });
  }
}
