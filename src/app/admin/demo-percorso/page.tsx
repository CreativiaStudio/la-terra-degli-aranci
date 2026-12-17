import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/session";
import { hydrateStoreFromCloud } from "@/lib/cloudStoreSync";
import { getStore } from "@/lib/localDb";
import { describeRolePlayScenarios } from "@/lib/demoRolePlay";
import DemoPercorsoClient from "./DemoPercorsoClient";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const fetchCache = "force-no-store";

export default async function DemoPercorsoPage() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const session = token ? await verifySessionToken(token).catch(() => null) : null;

  if (!session || session.role !== "admin") {
    redirect("/login");
  }

  await hydrateStoreFromCloud({ scopes: ["r2"] }).catch(() => undefined);
  const store = getStore();
  const scenarios = describeRolePlayScenarios(store);

  return <DemoPercorsoClient initialScenarios={scenarios} />;
}
