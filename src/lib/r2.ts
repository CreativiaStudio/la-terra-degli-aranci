import { S3Client, PutObjectCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

const DEFAULT_ACCOUNT_ID = "cdc3d1bfef17f23cb453fe2737b2ede8";

// Pulisce le variabili d'ambiente: rimuove spazi, newline e virgolette accidentali
// (spesso incollate per errore nelle impostazioni di Vercel).
function sanitizeEnv(value: string | undefined | null): string {
  if (!value) return "";
  return value.trim().replace(/^["']|["']$/g, "").trim();
}

export function getR2Client(): S3Client {
  const accountId = sanitizeEnv(process.env.R2_ACCOUNT_ID) || DEFAULT_ACCOUNT_ID;
  const accessKeyId = sanitizeEnv(process.env.R2_ACCESS_KEY_ID);
  const secretAccessKey = sanitizeEnv(process.env.R2_SECRET_ACCESS_KEY);

  if (!accessKeyId || !secretAccessKey) {
    const isTestHarness =
      process.env.NODE_ENV === "test" ||
      Boolean((globalThis as Record<string, unknown>).__tda_mock_cookie_jar);
    if (!isTestHarness) {
      throw new Error(
        "[r2] Variabili d'ambiente mancanti: R2_ACCESS_KEY_ID o R2_SECRET_ACCESS_KEY. " +
          "Configurarle nell'ambiente di deploy prima di usare il client R2."
      );
    }
    return new S3Client({
      region: "auto",
      endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
      forcePathStyle: true,
      requestChecksumCalculation: "WHEN_REQUIRED",
      responseChecksumValidation: "WHEN_REQUIRED",
      credentials: { accessKeyId: "test-key", secretAccessKey: "test-secret" },
    });
  }

  return new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    forcePathStyle: true,
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId,
      secretAccessKey,
    },
  });
}

// Client lazy compatibile con tutti i caller e mock di test.
export const r2Client = new Proxy({} as S3Client, {
  get(_target, prop) {
    const client = getR2Client();
    const val = (client as unknown as Record<string | symbol, unknown>)[prop];
    return typeof val === "function" ? (val as (...args: unknown[]) => unknown).bind(client) : val;
  },
});

export const BUCKET_NAME = sanitizeEnv(process.env.R2_BUCKET_NAME) || "la-terra-degli-aranci";
export const PUBLIC_R2_URL = "https://pub-ace85c0d97114c1a980199bf8afb379b.r2.dev";

// Esegue un comando R2 sul client configurato via env (nessuna chiave hardcoded).
export async function executeR2Command<T = any>(command: any): Promise<T> {
  return (await r2Client.send(command)) as T;
}

// Cache in memoria (60 secondi) per evitare chiamate ripetute su R2 durante i click nel menu
let r2Cache: { [key: string]: { data: any[], timestamp: number } } = {};

export async function uploadPdfToR2(buffer: Buffer, fileName: string) {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: fileName,
    Body: buffer,
    ContentType: "application/pdf",
  });

  await executeR2Command(command);
  // Invalida cache R2 dopo un nuovo upload
  r2Cache = {};
  return `${PUBLIC_R2_URL}/${fileName}`;
}

export async function uploadImageToR2(buffer: Buffer, fileName: string, contentType: string = "image/jpeg") {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: fileName,
    Body: buffer,
    ContentType: contentType,
  });

  await executeR2Command(command);
  r2Cache = {};
  return `${PUBLIC_R2_URL}/${fileName}`;
}

export async function uploadJsonToR2(jsonObject: any, fileName: string) {
  const command = new PutObjectCommand({
    Bucket: BUCKET_NAME,
    Key: fileName,
    Body: JSON.stringify(jsonObject, null, 2),
    ContentType: "application/json",
  });

  await executeR2Command(command);
  r2Cache = {};
  return `${PUBLIC_R2_URL}/${fileName}`;
}

export async function listPdfsInR2(prefix: string) {
  const now = Date.now();
  if (r2Cache[prefix] && (now - r2Cache[prefix].timestamp < 60000)) {
    return r2Cache[prefix].data;
  }

  const fetchPromise = (async () => {
    try {
      const command = new ListObjectsV2Command({
        Bucket: BUCKET_NAME,
        Prefix: prefix,
      });

      const response = await executeR2Command<any>(command);
      const items = response.Contents?.map((item: any) => ({
        key: item.Key,
        lastModified: item.LastModified,
        size: item.Size,
        url: `${PUBLIC_R2_URL}/${item.Key}`
      })) || [];

      const sorted = items.sort((a: any, b: any) => {
        if (!a.lastModified || !b.lastModified) return 0;
        return b.lastModified.getTime() - a.lastModified.getTime();
      });

      r2Cache[prefix] = { data: sorted, timestamp: now };
      return sorted;
    } catch (e) {
      console.warn("Avviso lettura R2:", e);
      return r2Cache[prefix] ? r2Cache[prefix].data : [];
    }
  })();

  // Timeout ultra-veloce (150ms): se R2 è in ritardo di rete, risponde con la cache locale o [] senza bloccare il render
  const timeoutPromise = new Promise<any[]>((resolve) => {
    setTimeout(() => {
      resolve(r2Cache[prefix] ? r2Cache[prefix].data : []);
    }, 150);
  });

  return Promise.race([fetchPromise, timeoutPromise]);
}
