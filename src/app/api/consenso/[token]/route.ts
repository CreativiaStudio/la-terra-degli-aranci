import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import {
  getGCalSyncStateCloud,
  mutateGCalSyncStateCloud,
  patchGCalStateMirrorLocalAndR2,
  type CalendarSchedaUnica,
  type PrivacyConsentProof,
} from "@/lib/gcalCloudStore";
import {
  PRIVACY_POLICY_VERSION,
  getPrivacyPolicyTextHash,
  hashClientIp,
  verifyPrivacyConsentToken,
  type PrivacyConsentChannel,
} from "@/lib/privacyConsent";
import { loadConsentPublicViewData } from "@/lib/privacyConsentServer";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { getStore, saveStore } from "@/lib/localDb";
import { invalidateDataCache } from "@/lib/dataHelper";
import { invalidateGCalProjectionCache } from "@/lib/gcalProjection";
import {
  isSupabasePrimaryEnabled,
  readManualEventOverridesFromSupabase,
  saveManualEventOverridesToSupabase,
  upsertClientsToSupabase,
} from "@/lib/supabaseDb";
import { logActivity } from "@/lib/blackbox";
import { isDemoEntity } from "@/lib/demoRolePlay";

export const dynamic = "force-dynamic";

function sanitizeStr(v: unknown, max = 160): string {
  return String(v ?? "").trim().slice(0, max);
}

function buildDisplayName(scheda: Partial<CalendarSchedaUnica>, fallback: string): string {
  if (scheda.tipoCliente === "azienda") {
    return (
      sanitizeStr(scheda.ragioneSociale, 160) ||
      [scheda.nome, scheda.cognome].filter(Boolean).join(" ").trim() ||
      fallback
    );
  }
  const primary = [scheda.nome, scheda.cognome].filter(Boolean).join(" ").trim();
  if (primary && scheda.partner) return `${primary} & ${scheda.partner}`;
  return primary || fallback;
}

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const loaded = await loadConsentPublicViewData(token);
  if (!loaded.ok) {
    return NextResponse.json({ ok: false, error: loaded.error }, { status: loaded.status });
  }
  return NextResponse.json({ ok: true, ...loaded.data });
}

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ token: string }> }
) {
  const { token } = await context.params;
  const verified = verifyPrivacyConsentToken(token);
  if (!verified.valid) {
    return NextResponse.json(
      { ok: false, error: verified.error },
      { status: verified.error.includes("scaduto") ? 410 : 400 }
    );
  }
  const { payload } = verified;

  let body: any;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Formato richiesta non valido." }, { status: 400 });
  }

  const emailRaw = body?.contact?.email !== undefined ? sanitizeStr(body.contact.email, 160) : undefined;
  if (emailRaw && !/^\S+@\S+\.\S+$/.test(emailRaw)) {
    return NextResponse.json({ ok: false, error: "L'indirizzo email inserito non è valido." }, { status: 400 });
  }

  const sbPrimary = isSupabasePrimaryEnabled();
  await hydrateStoreFromCloud({ scopes: sbPrimary ? ["r2"] : undefined }).catch(() => undefined);

  const [cloudState, sbOverrides] = await Promise.all([
    getGCalSyncStateCloud().catch(() => null),
    sbPrimary ? readManualEventOverridesFromSupabase().catch(() => null) : Promise.resolve(null),
  ]);
  const store = getStore();
  if (!Array.isArray(store.clients)) store.clients = [];

  const allOverrides = {
    ...(cloudState?.manualOverrides || {}),
    ...(sbOverrides || {}),
  };
  const existingOverride = allOverrides[payload.ok];
  const prevScheda: CalendarSchedaUnica = existingOverride?.schedaUnica || {};

  const tipoCliente: "privato" | "azienda" = prevScheda.tipoCliente === "azienda" ? "azienda" : "privato";
  const nowIso = new Date().toISOString();

  const updatedScheda: CalendarSchedaUnica = {
    ...prevScheda,
    tipoCliente,
    ...(body?.contact
      ? tipoCliente === "azienda"
        ? {
            ragioneSociale:
              body.contact.ragioneSociale !== undefined
                ? sanitizeStr(body.contact.ragioneSociale, 160)
                : prevScheda.ragioneSociale,
            referenteAziendale:
              body.contact.referenteAziendale !== undefined
                ? sanitizeStr(body.contact.referenteAziendale, 140)
                : prevScheda.referenteAziendale,
            email: emailRaw !== undefined ? emailRaw : prevScheda.email,
            telefono:
              body.contact.telefono !== undefined
                ? sanitizeStr(body.contact.telefono, 60)
                : prevScheda.telefono,
          }
        : {
            nome: body.contact.nome !== undefined ? sanitizeStr(body.contact.nome, 120) : prevScheda.nome,
            cognome:
              body.contact.cognome !== undefined ? sanitizeStr(body.contact.cognome, 120) : prevScheda.cognome,
            partner:
              body.contact.partner !== undefined ? sanitizeStr(body.contact.partner, 140) : prevScheda.partner,
            email: emailRaw !== undefined ? emailRaw : prevScheda.email,
            telefono:
              body.contact.telefono !== undefined
                ? sanitizeStr(body.contact.telefono, 60)
                : prevScheda.telefono,
          }
      : {}),
    updatedAt: nowIso,
  };

  let proof: PrivacyConsentProof | undefined = prevScheda.privacyConsent;
  const hasConsentToggle =
    typeof body?.coreAccepted === "boolean" || typeof body?.ecosystemRetention === "boolean";

  if (hasConsentToggle) {
    const nextCore =
      typeof body.coreAccepted === "boolean"
        ? body.coreAccepted
        : Boolean(prevScheda.privacyConsent?.coreAccepted);
    const nextEco = nextCore
      ? typeof body.ecosystemRetention === "boolean"
        ? body.ecosystemRetention
        : Boolean(prevScheda.privacyConsent?.ecosystemRetention)
      : false;
    const rawCh = sanitizeStr(body.channel, 16);
    const channel: PrivacyConsentChannel =
      rawCh === "qr" || rawCh === "whatsapp" || rawCh === "email" || rawCh === "link"
        ? rawCh
        : payload.ch;
    const forwardedIp = req.headers.get("x-forwarded-for")?.split(",")[0] || req.headers.get("x-real-ip");
    const displayName = buildDisplayName(updatedScheda, "Cliente");
    proof = {
      tokenId: payload.tid,
      policyVersion: PRIVACY_POLICY_VERSION,
      policyTextHash: getPrivacyPolicyTextHash(),
      coreAccepted: nextCore,
      ecosystemRetention: nextEco,
      acceptedAt: nowIso,
      channel,
      ipHash: hashClientIp(forwardedIp),
      userAgent: sanitizeStr(req.headers.get("user-agent"), 220) || undefined,
      clientSnapshot: {
        tipoCliente,
        displayName,
        email: updatedScheda.email || undefined,
        telefono: updatedScheda.telefono || undefined,
      },
    };
    updatedScheda.privacyConsent = proof;
    updatedScheda.consensoEcosistema = Boolean(proof.coreAccepted && proof.ecosystemRetention);
  }

  // Sync CRM cliente (incluso diary_answers.privacy_consent & scheda_unica_snapshot)
  const requestedClientId = String(existingOverride?.clientId || payload.cid || "").trim();
  const phoneDigits = String(updatedScheda.telefono || "").replace(/\D/g, "");
  const emailLower = String(updatedScheda.email || "").trim().toLowerCase();

  let matchedClient =
    (requestedClientId
      ? store.clients.find((c: any) => c && String(c.id) === requestedClientId)
      : undefined) ||
    (emailLower
      ? store.clients.find((c: any) => String(c?.email || "").trim().toLowerCase() === emailLower)
      : undefined) ||
    (phoneDigits.length >= 8
      ? store.clients.find(
          (c: any) => String(c?.telefono || "").replace(/\D/g, "").slice(-9) === phoneDigits.slice(-9)
        )
      : undefined);

  let resolvedClientId = requestedClientId || (matchedClient?.id ? String(matchedClient.id) : "");
  const schedaSnapshot = {
    sottoTipoEvento: updatedScheda.sottoTipoEvento || "",
    dataEvento: updatedScheda.dataEvento || "",
    periodoIndicativo: updatedScheda.periodoIndicativo || "",
    adulti: updatedScheda.adulti,
    bambini: updatedScheda.bambini,
    preferenzaSalaTurno: updatedScheda.preferenzaSalaTurno || "",
    esitoVisita: updatedScheda.esitoVisita || "",
    referenteInterno: updatedScheda.referenteInterno || "",
    noteLibere: updatedScheda.noteLibere || "",
    questionarioNote: updatedScheda.questionarioNote || "",
    updatedAt: nowIso,
  };

  if (matchedClient) {
    if (tipoCliente === "azienda") {
      matchedClient.tipo_cliente = "azienda";
      if (updatedScheda.ragioneSociale) {
        matchedClient.ragione_sociale = updatedScheda.ragioneSociale;
        matchedClient.nome = updatedScheda.ragioneSociale;
      }
      if (updatedScheda.referenteAziendale !== undefined) {
        matchedClient.cognome = updatedScheda.referenteAziendale || "";
      }
    } else {
      matchedClient.tipo_cliente = "privato";
      if (updatedScheda.nome || updatedScheda.cognome) {
        matchedClient.nome = updatedScheda.nome || "";
        matchedClient.cognome = updatedScheda.cognome || "";
      }
      if (updatedScheda.partner) {
        matchedClient.partner = updatedScheda.partner;
        matchedClient.sposera_nome = updatedScheda.partner;
      }
    }
    if (updatedScheda.email) matchedClient.email = updatedScheda.email;
    if (updatedScheda.telefono) matchedClient.telefono = updatedScheda.telefono;
    const prevDiary =
      matchedClient.diary_answers && typeof matchedClient.diary_answers === "object" && !Array.isArray(matchedClient.diary_answers)
        ? matchedClient.diary_answers
        : {};
    matchedClient.diary_answers = {
      ...prevDiary,
      ...(proof ? { privacy_consent: proof } : {}),
      scheda_unica_snapshot: schedaSnapshot,
    };
    matchedClient.updated_at = nowIso;
    resolvedClientId = String(matchedClient.id);
  } else if (
    updatedScheda.ragioneSociale ||
    updatedScheda.nome ||
    updatedScheda.cognome ||
    updatedScheda.email ||
    updatedScheda.telefono
  ) {
    resolvedClientId = requestedClientId || `cli-cal-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    matchedClient = {
      id: resolvedClientId,
      nome: tipoCliente === "azienda" ? updatedScheda.ragioneSociale || "Azienda" : updatedScheda.nome || "",
      cognome: tipoCliente === "azienda" ? updatedScheda.referenteAziendale || "" : updatedScheda.cognome || "",
      ragione_sociale: tipoCliente === "azienda" ? updatedScheda.ragioneSociale || undefined : undefined,
      partner: tipoCliente !== "azienda" ? updatedScheda.partner || undefined : undefined,
      sposera_nome: tipoCliente !== "azienda" ? updatedScheda.partner || undefined : undefined,
      email: updatedScheda.email || "",
      telefono: updatedScheda.telefono || "",
      tipo_cliente: tipoCliente,
      provenienza: "Calendario · Consenso Privacy 1-Tap",
      tags: [],
      note: updatedScheda.noteLibere || "",
      diary_answers: {
        ...(proof ? { privacy_consent: proof } : {}),
        scheda_unica_snapshot: schedaSnapshot,
      },
      created_at: nowIso,
      updated_at: nowIso,
    };
    store.clients.push(matchedClient);
  }

  saveStore(store);

  const nextOverride = {
    ...(existingOverride || {}),
    entityId: payload.ok,
    gcalId: payload.ok.startsWith("gcal-ev-") ? payload.ok.replace(/^gcal-ev-/i, "") : existingOverride?.gcalId,
    clientId: resolvedClientId || existingOverride?.clientId,
    schedaUnica: updatedScheda,
    updatedAt: nowIso,
    updatedBy: "Cliente (Consenso Privacy 1-Tap)",
  };

  const isDemoTarget = isDemoEntity(matchedClient);
  if (sbPrimary && !isDemoTarget) {
    if (matchedClient) {
      await upsertClientsToSupabase([matchedClient]).catch(() => undefined);
    }
    await saveManualEventOverridesToSupabase({
      ...allOverrides,
      [payload.ok]: nextOverride,
    }).catch(() => undefined);
    await patchGCalStateMirrorLocalAndR2({
      upsertedEvents: [],
      upsertedClients: matchedClient ? [matchedClient] : [],
      deletedGcalIds: [],
    }).catch(() => undefined);
  }

  await mutateGCalSyncStateCloud((state) => {
    state.manualOverrides = {
      ...(state.manualOverrides || {}),
      [payload.ok]: {
        ...(state.manualOverrides?.[payload.ok] || {}),
        ...nextOverride,
      },
    };
    if (matchedClient) {
      const cIdx = state.clients.findIndex((c) => c?.id === matchedClient.id);
      if (cIdx >= 0) state.clients[cIdx] = { ...state.clients[cIdx], ...matchedClient };
      else state.clients.push(matchedClient);
    }
  }).catch(() => undefined);

  await persistStoreToCloud(undefined, { skipSupabase: isDemoTarget }).catch(() => undefined);
  invalidateDataCache();
  invalidateGCalProjectionCache();

  if (hasConsentToggle && proof) {
    const actorLabel = buildDisplayName(updatedScheda, "Cliente");
    logActivity({
      category: "CLIENTI",
      actor: actorLabel,
      action: "PRIVACY_CONSENT_CLIENTE_REGISTRATO",
      message: `Consenso privacy GDPR registrato dal cliente ${actorLabel} (base: ${proof.coreAccepted ? "Sì" : "No"}, ecosistema >3 mesi: ${proof.ecosystemRetention ? "Sì" : "No"}, canale: ${proof.channel})`,
      metadata: {
        overrideKey: payload.ok,
        clientId: resolvedClientId || null,
        tokenId: proof.tokenId,
        policyVersion: proof.policyVersion,
        policyTextHash: proof.policyTextHash,
        coreAccepted: proof.coreAccepted,
        ecosystemRetention: proof.ecosystemRetention,
        channel: proof.channel,
      },
    });
  }

  revalidatePath("/admin/calendario");
  revalidatePath("/segreteria");
  revalidatePath("/admin/clienti");
  if (resolvedClientId) revalidatePath(`/admin/clienti/${resolvedClientId}`);

  return NextResponse.json({
    ok: true,
    privacyConsent: proof || null,
    contact: {
      tipoCliente,
      nome: tipoCliente === "azienda" ? "" : (updatedScheda.nome || ""),
      cognome: tipoCliente === "azienda" ? "" : (updatedScheda.cognome || ""),
      ragioneSociale: tipoCliente === "azienda" ? (updatedScheda.ragioneSociale || "") : "",
      referenteAziendale: tipoCliente === "azienda" ? (updatedScheda.referenteAziendale || "") : "",
      partner: tipoCliente === "azienda" ? "" : (updatedScheda.partner || ""),
      email: updatedScheda.email || "",
      telefono: updatedScheda.telefono || "",
    },
    savedAt: nowIso,
  });
}
