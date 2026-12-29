import { getGCalSyncStateCloud, type CalendarSchedaUnica, type PrivacyConsentProof } from "@/lib/gcalCloudStore";
import {
  PRIVACY_NOTICE_CORE_TEXT,
  PRIVACY_NOTICE_ECOSYSTEM_TEXT,
  PRIVACY_POLICY_VERSION,
  getPrivacyPolicyTextHash,
  verifyPrivacyConsentToken,
  type PrivacyConsentChannel,
} from "@/lib/privacyConsent";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getStore } from "@/lib/localDb";
import { formatClientCode, classifyClientIdentityForScheda } from "@/lib/gcalSmartParser";
import {
  isSupabasePrimaryEnabled,
  readManualEventOverridesFromSupabase,
} from "@/lib/supabaseDb";

export interface ConsentPublicViewData {
  clientCode: string;
  eventSummary: {
    sottoTipoEvento: string;
    dataEvento: string;
    periodoIndicativo: string;
    ospitiTotali: number;
    preferenzaSalaTurno: string;
  };
  contact: {
    tipoCliente: "privato" | "azienda";
    nome: string;
    cognome: string;
    ragioneSociale: string;
    referenteAziendale: string;
    partner: string;
    email: string;
    telefono: string;
  };
  privacyConsent: PrivacyConsentProof | null;
  policy: {
    version: string;
    textHash: string;
    coreText: string;
    ecosystemText: string;
  };
  channel: PrivacyConsentChannel;
}

const SALA_LABEL_MAP: Record<string, string> = {
  esclusiva: "Esclusiva Intera Location",
  sbp: "Sala Bianca · Pranzo",
  sbc: "Sala Bianca · Cena",
  stp: "Sala Tufo · Pranzo",
  stc: "Sala Tufo · Cena",
  giardino: "Evento in Giardino",
  villa_pagodina: "Villa Pagodina",
};

export async function loadConsentPublicViewData(
  token: string
): Promise<
  | { ok: true; data: ConsentPublicViewData; overrideKey: string; clientId: string; eventId: string }
  | { ok: false; status: number; error: string }
> {
  const verified = verifyPrivacyConsentToken(token);
  if (!verified.valid) {
    return {
      ok: false,
      status: verified.error.includes("scaduto") ? 410 : 400,
      error: verified.error,
    };
  }
  const { payload } = verified;
  const sbPrimary = isSupabasePrimaryEnabled();
  await hydrateStoreFromCloud({ scopes: sbPrimary ? ["r2"] : undefined }).catch(() => undefined);

  const [cloudState, sbOverrides] = await Promise.all([
    getGCalSyncStateCloud().catch(() => null),
    sbPrimary ? readManualEventOverridesFromSupabase().catch(() => null) : Promise.resolve(null),
  ]);
  const store = getStore();
  const overrides = {
    ...(cloudState?.manualOverrides || {}),
    ...(sbOverrides || {}),
  };
  const overrideEntry = overrides[payload.ok];
  const scheda: CalendarSchedaUnica = overrideEntry?.schedaUnica || {};

  const resolvedClientId = String(overrideEntry?.clientId || payload.cid || "").trim();
  const matchedClient =
    (resolvedClientId
      ? (store.clients || []).find((c: any) => c && String(c.id) === resolvedClientId) ||
        (cloudState?.clients || []).find((c: any) => c && String(c.id) === resolvedClientId)
      : undefined) || undefined;

  const cleanGid = payload.ok.replace(/^gcal-ev-/i, "");
  const matchedGcal = (cloudState?.events || []).find(
    (e: any) => e && (String(e.gcal_id || "") === cleanGid || String(e.id || "") === payload.eid)
  );

  const classifiedFallback = classifyClientIdentityForScheda({
    fullName:
      [matchedClient?.nome, matchedClient?.cognome].filter(Boolean).join(" ").trim() ||
      matchedGcal?.client_nome ||
      "",
    sottoTipo: scheda.sottoTipoEvento || matchedGcal?.sotto_tipo_evento,
    gcalRawSummary: matchedGcal?.summary,
    email: scheda.email || matchedClient?.email || matchedGcal?.client_email,
    savedTipoCliente:
      scheda.tipoCliente || (matchedClient?.tipo_cliente === "azienda" ? "azienda" : undefined),
    ragioneSocialeHint: scheda.ragioneSociale || matchedClient?.ragione_sociale,
  });

  const tipoCliente: "privato" | "azienda" = scheda.tipoCliente || classifiedFallback.tipoCliente;
  const existingProof =
    scheda.privacyConsent ||
    (matchedClient?.diary_answers && typeof matchedClient.diary_answers === "object"
      ? (matchedClient.diary_answers as any).privacy_consent
      : null) ||
    null;

  const totalOspiti =
    (Number(scheda.adulti) || 0) + (Number(scheda.bambini) || 0) ||
    Number(matchedGcal?.ospiti_previsti || 0);

  return {
    ok: true,
    overrideKey: payload.ok,
    clientId: resolvedClientId,
    eventId: payload.eid,
    data: {
      clientCode: formatClientCode(resolvedClientId || payload.ok),
      eventSummary: {
        sottoTipoEvento: scheda.sottoTipoEvento || matchedGcal?.sotto_tipo_evento || "Evento",
        dataEvento: scheda.dataEvento || "",
        periodoIndicativo: scheda.periodoIndicativo || matchedGcal?.data_evento_presunta || "",
        ospitiTotali: totalOspiti,
        preferenzaSalaTurno:
          SALA_LABEL_MAP[String(scheda.preferenzaSalaTurno || "").toLowerCase()] || "",
      },
      contact: {
        tipoCliente,
        nome: tipoCliente === "azienda" ? "" : (scheda.nome ?? classifiedFallback.nome ?? ""),
        cognome: tipoCliente === "azienda" ? "" : (scheda.cognome ?? classifiedFallback.cognome ?? ""),
        ragioneSociale:
          tipoCliente === "azienda"
            ? (scheda.ragioneSociale ?? classifiedFallback.ragioneSociale ?? "")
            : "",
        referenteAziendale:
          tipoCliente === "azienda"
            ? (scheda.referenteAziendale ?? classifiedFallback.referenteAziendale ?? "")
            : "",
        partner:
          tipoCliente === "azienda"
            ? ""
            : (scheda.partner ?? matchedClient?.partner ?? classifiedFallback.partner ?? ""),
        email: scheda.email ?? matchedClient?.email ?? matchedGcal?.client_email ?? "",
        telefono: scheda.telefono ?? matchedClient?.telefono ?? matchedGcal?.client_telefono ?? "",
      },
      privacyConsent: existingProof,
      policy: {
        version: PRIVACY_POLICY_VERSION,
        textHash: getPrivacyPolicyTextHash(),
        coreText: PRIVACY_NOTICE_CORE_TEXT,
        ecosystemText: PRIVACY_NOTICE_ECOSYSTEM_TEXT,
      },
      channel: payload.ch,
    },
  };
}
