import fs from "node:fs";
import path from "node:path";
import React from "react";
import { renderToStream } from "@react-pdf/renderer";
import QRCode from "qrcode";
import type { AccountStatementData } from "@/lib/accountStatement";
import { AccountStatementPdfTemplate } from "./AccountStatementPdfTemplate";

let cachedLogos: { logoPath?: string; logoRightPath?: string } | null = null;

function resolveEmbeddedLogos(): { logoPath?: string; logoRightPath?: string } {
  if (cachedLogos) return cachedLogos;
  const result: { logoPath?: string; logoRightPath?: string } = {};
  try {
    const p1 = path.join(process.cwd(), "public", "tda-simbolo.png");
    if (fs.existsSync(p1)) {
      result.logoPath = `data:image/png;base64,${fs.readFileSync(p1).toString("base64")}`;
    }
  } catch {
    // non bloccante se asset assente
  }
  try {
    const p2 = path.join(process.cwd(), "public", "logo-testo.png");
    if (fs.existsSync(p2)) {
      result.logoRightPath = `data:image/png;base64,${fs.readFileSync(p2).toString("base64")}`;
    }
  } catch {
    // non bloccante se asset assente
  }
  cachedLogos = result;
  return result;
}

async function streamToBuffer(stream: NodeJS.ReadableStream): Promise<Buffer> {
  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    stream.on("data", (chunk: unknown) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    });
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

/**
 * Renderizza in memoria il PDF dell'Estratto Conto Cliente ("Conteggio").
 * Non effettua alcuna scrittura su disco né espone dati Extra o ripartizioni interne.
 */
export async function generateAccountStatementPdfBuffer(
  data: AccountStatementData
): Promise<Buffer> {
  let qrDataUrl = "";
  try {
    const verifyPayload = `TDA-EC:${data.statementNumber}:${data.verificationHash}:${data.concordatoCents}:${data.incassatoCents}`;
    qrDataUrl = await QRCode.toDataURL(verifyPayload, {
      margin: 1,
      width: 140,
      color: { dark: "#1e1b18", light: "#faf8f5" },
    });
  } catch {
    qrDataUrl = "";
  }

  const { logoPath, logoRightPath } = resolveEmbeddedLogos();

  const stream = await renderToStream(
    React.createElement(AccountStatementPdfTemplate, {
      data,
      qrDataUrl,
      logoPath,
      logoRightPath,
    }) as any
  );

  return streamToBuffer(stream);
}
