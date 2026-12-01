import { cookies } from "next/headers";
import CentlyApp from "@/components/CentlyApp";
import { loadDashboardPayload } from "@/lib/analytics";
import { AUTH_COOKIE_NAME, getSessionInfo } from "@/lib/auth";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const [initialData, cookieStore] = await Promise.all([
    loadDashboardPayload(),
    cookies(),
  ]);
  const sessionToken = cookieStore.get(AUTH_COOKIE_NAME)?.value;
  const sessionInfo = await getSessionInfo(sessionToken);

  return <CentlyApp initialData={initialData} userEmail={sessionInfo.email ?? null} />;
}
