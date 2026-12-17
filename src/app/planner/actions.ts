"use server";

import { revalidatePath } from "next/cache";
import { getStore, saveStore } from "@/lib/localDb";
import { hydrateStoreFromCloud, persistStoreToCloud } from "@/lib/cloudStoreSync";
import {
  readMetaPayloadFromSupabase,
  writeMetaPayloadToSupabase,
} from "@/lib/supabaseDb";
import { isDemoEntity } from "@/lib/demoRolePlay";

export interface PlannerNoteEntry {
  note: string;
  author: string;
  updatedAt: string;
}

export type PlannerNotesMap = Record<string, PlannerNoteEntry>;

/** Legge tutte le note condivise della Wedding Planner (Ilaria Pellegrino) da Supabase EU con fallback store locale/R2. */
export async function getPlannerNotesMapServer(): Promise<PlannerNotesMap> {
  const sbMap = await readMetaPayloadFromSupabase<PlannerNotesMap>("planner_notes").catch(() => null);
  const store = getStore() as any;
  const localMap: PlannerNotesMap =
    store?.planner_notes && typeof store.planner_notes === "object" ? store.planner_notes : {};
  return {
    ...localMap,
    ...(sbMap && typeof sbMap === "object" ? sbMap : {}),
  };
}

/**
 * Salva la nota operativa della Wedding Planner (Ilaria Pellegrino) o della Direzione
 * direttamente su Supabase PostgreSQL EU (+ backup cifrato R2), rendendola visibile in tempo reale
 * sia in `/planner` sia in `/admin/eventi/[id]` (Dettaglio Evento).
 */
export async function savePlannerNoteAction(input: {
  quoteId: string;
  note: string;
  author?: string;
}): Promise<{ success: boolean; entry?: PlannerNoteEntry; error?: string }> {
  try {
    const quoteId = String(input?.quoteId || "").trim();
    if (!quoteId) return { success: false, error: "Evento non specificato." };

    await hydrateStoreFromCloud().catch(() => undefined);
    const currentMap = await getPlannerNotesMapServer();
    const entry: PlannerNoteEntry = {
      note: String(input?.note ?? "").trim(),
      author: String(input?.author || "Ilaria Pellegrino (Wedding Planner)").trim(),
      updatedAt: new Date().toISOString(),
    };

    const nextMap: PlannerNotesMap = {
      ...currentMap,
      [quoteId]: entry,
    };

    const isDemoTarget = isDemoEntity({ id: quoteId });

    // 1. Scrittura primaria su Supabase PostgreSQL EU (mai su record demo)
    if (!isDemoTarget) {
      const sbSafeMap: PlannerNotesMap = Object.fromEntries(
        Object.entries(nextMap).filter(([k]) => !isDemoEntity({ id: k }))
      );
      const sbRes = await writeMetaPayloadToSupabase("planner_notes", sbSafeMap);
      if (!sbRes.ok) {
        console.warn("[planner/actions] Avviso scrittura Supabase planner_notes:", sbRes.error);
      }
    }

    // 2. Aggiorna store & backup cifrato R2
    const store = getStore() as any;
    store.planner_notes = nextMap;
    saveStore(store);
    await persistStoreToCloud(store, { skipSupabase: isDemoTarget }).catch(() => undefined);

    revalidatePath("/planner");
    revalidatePath(`/admin/eventi/${quoteId}`);
    return { success: true, entry };
  } catch (err: any) {
    console.error("Errore in savePlannerNoteAction:", err);
    return { success: false, error: err?.message || "Errore durante il salvataggio della nota." };
  }
}
