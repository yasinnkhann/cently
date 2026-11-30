import FinPulseApp from "@/components/FinPulseApp";
import { loadDashboardPayload } from "@/lib/analytics";

export const dynamic = "force-dynamic";

export default async function HomePage() {
  const initialData = await loadDashboardPayload();
  return <FinPulseApp initialData={initialData} />;
}
