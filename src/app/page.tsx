import CentlyApp from "@/components/CentlyApp";
import { loadDashboardPayload } from "@/lib/analytics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialData = await loadDashboardPayload();
  return <CentlyApp initialData={initialData} />;
}
