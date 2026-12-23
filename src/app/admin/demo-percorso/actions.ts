"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import {
  getStore,
  purgeAllDemoData,
  upsertDemoBundleLocal,
} from "@/lib/localDb";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import { invalidateDataCache } from "@/lib/dataHelper";
import { invalidateGCalProjectionCache } from "@/lib/gcalProjection";
import {
  buildLiveRolePlayBundle,
  buildStaticRolePlayBundle,
  describeRolePlayScenarios,
  type DemoLiveTrack,
  type DemoPhaseNumber,
  type DemoScenarioSummary,
} from "@/lib/demoRolePlay";

async function assertAdminRole(): Promise<
  | { ok: true; username: string }
  | { ok: false; error: string }
> {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (!token) {
    return { ok: false, error: "Sessione non autenticata: esegui login come Admin." };
  }
  const session = await verifySessionToken(token).catch(() => null);
  if (!session || session.role !== "admin") {
    return { ok: false, error: "Accesso negato: azione consentita solo alla Direzione Admin." };
  }
  return { ok: true, username: session.username || "admin" };
}

function invalidateAndRevalidateAllDemoViews(): void {
  invalidateDataCache();
  invalidateGCalProjectionCache();

  const paths = [
    "/admin/demo-percorso",
    "/admin/preventivi",
    "/admin/calendario",
    "/admin/eventi",
    "/admin/clienti",
    "/admin/contratti",
    "/admin/cassa",
    "/admin/statistiche",
    "/segreteria",
    "/planner",
    "/cliente",
  ];
  for (const p of paths) {
    revalidatePath(p);
  }
}

export async function seedAllDemoRolePlayAction(): Promise<{
  success: boolean;
  error?: string;
  scenarios?: DemoScenarioSummary[];
}> {
  const auth = await assertAdminRole();
  if (!auth.ok) return { success: false, error: auth.error };

  try {
    await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
    const refIso = new Date().toISOString().slice(0, 10);

    const staticBundle = buildStaticRolePlayBundle(refIso);
    const liveWedding = buildLiveRolePlayBundle("wedding", 1, refIso);
    const liveEventi = buildLiveRolePlayBundle("eventi", 1, refIso);

    upsertDemoBundleLocal(staticBundle, "-rp-");
    upsertDemoBundleLocal(liveWedding, "-rp-live-w");
    upsertDemoBundleLocal(liveEventi, "-rp-live-e");

    const persistRes = await persistStoreToCloud(undefined, {
      skipSupabase: true,
      authoritativeDemoState: true,
    });
    if (!persistRes.ok) {
      return {
        success: false,
        error: persistRes.error || "Errore salvataggio snapshot cifrato su Cloudflare R2.",
      };
    }
    invalidateAndRevalidateAllDemoViews();

    return {
      success: true,
      scenarios: describeRolePlayScenarios(getStore(), refIso),
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Errore durante il caricamento degli scenari Role Play.",
    };
  }
}

export async function advanceLiveDemoPhaseAction(
  track: DemoLiveTrack,
  phase: DemoPhaseNumber
): Promise<{
  success: boolean;
  error?: string;
  track?: DemoLiveTrack;
  phase?: DemoPhaseNumber;
  scenarios?: DemoScenarioSummary[];
}> {
  const auth = await assertAdminRole();
  if (!auth.ok) return { success: false, error: auth.error };

  if (track !== "wedding" && track !== "eventi") {
    return { success: false, error: "Pista demo non valida." };
  }
  const numPhase = Number(phase) as DemoPhaseNumber;
  if (![1, 2, 3, 4, 5].includes(numPhase)) {
    return { success: false, error: "Numero fase non valido (atteso 1..5)." };
  }

  try {
    await hydrateStoreFromCloud({ force: true, scopes: ["r2"] }).catch(() => undefined);
    const refIso = new Date().toISOString().slice(0, 10);
    const liveBundle = buildLiveRolePlayBundle(track, numPhase, refIso);
    const replaceKey = track === "wedding" ? "-rp-live-w" : "-rp-live-e";

    upsertDemoBundleLocal(liveBundle, replaceKey);

    const persistRes = await persistStoreToCloud(undefined, {
      skipSupabase: true,
      authoritativeDemoState: true,
    });
    if (!persistRes.ok) {
      return {
        success: false,
        error: persistRes.error || "Errore salvataggio fase Live su Cloudflare R2.",
      };
    }
    invalidateAndRevalidateAllDemoViews();

    return {
      success: true,
      track,
      phase: numPhase,
      scenarios: describeRolePlayScenarios(getStore(), refIso),
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Errore durante l'avanzamento della fase Live.",
    };
  }
}

export async function purgeAllDemoRolePlayAction(): Promise<{
  success: boolean;
  error?: string;
  purged?: ReturnType<typeof purgeAllDemoData>;
  scenarios?: DemoScenarioSummary[];
}> {
  const auth = await assertAdminRole();
  if (!auth.ok) return { success: false, error: auth.error };

  try {
    await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
    const purged = purgeAllDemoData();
    const persistRes = await persistStoreToCloud(undefined, {
      skipSupabase: true,
      authoritativeDemoState: true,
    });
    if (!persistRes.ok) {
      return {
        success: false,
        error: persistRes.error || "Errore pulizia snapshot demo su Cloudflare R2.",
      };
    }
    invalidateAndRevalidateAllDemoViews();

    return {
      success: true,
      purged,
      scenarios: describeRolePlayScenarios(getStore()),
    };
  } catch (err: any) {
    return {
      success: false,
      error: err?.message || "Errore durante la pulizia dei dati demo.",
    };
  }
}
