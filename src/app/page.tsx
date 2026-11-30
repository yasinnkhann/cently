import PocketwatchApp from "@/components/PocketwatchApp";
import { loadDashboardPayload } from "@/lib/analytics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialData = await loadDashboardPayload();
  return <PocketwatchApp initialData={initialData} />;
}
