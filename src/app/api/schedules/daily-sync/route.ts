import { handleSchedule } from "@vercel/schedules";
import { getDb } from "@/lib/db";
import { isPlaidConfigured, syncPlaidItem } from "@/lib/plaid";
import { loadDashboardPayload } from "@/lib/analytics";
import { dispatchAlertsDigest } from "@/lib/notifications";

export const dynamic = "force-dynamic";

/**
 * Private Vercel Schedule target (`daily-sync` in vercel.json).
 * Idempotently syncs all connected live Plaid items, records today's Net Worth snapshot,
 * and dispatches proactive alert digests (price hikes, upcoming bills, over-budget alerts).
 */
export const POST = handleSchedule(async (metadata) => {
  const db = await getDb();

  // Idempotency guard per Vercel Schedules guidance
  const existing = await db.execute({
    sql: "SELECT execution_id FROM schedule_runs WHERE execution_id = ?",
    args: [metadata.executionId],
  });
  if (existing.rows.length > 0) {
    return;
  }

  let syncedItems = 0;
  let totalAdded = 0;
  const errors: string[] = [];

  if (isPlaidConfigured()) {
    const itemsRes = await db.execute(`
      SELECT id FROM plaid_items
      WHERE is_demo = 0 AND item_id NOT IN ('manual_item', 'csv_imports_item')
    `);
    for (const row of itemsRes.rows) {
      try {
        const res = await syncPlaidItem(String(row.id));
        syncedItems += 1;
        totalAdded += res.added;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "Sync error");
      }
    }
  }

  // Computes fresh alerts and captures today's Net Worth snapshot automatically
  const payload = await loadDashboardPayload();
  const dispatch = await dispatchAlertsDigest(payload.alerts, payload.notificationSettings);

  const summary = JSON.stringify({
    syncedItems,
    totalAdded,
    alertsDispatched: dispatch.filteredCount,
    sentWebhook: dispatch.sentWebhook,
    sentEmail: dispatch.sentEmail,
    errors: [...errors, ...dispatch.errors],
  });

  await db.execute({
    sql: `
      INSERT OR IGNORE INTO schedule_runs (execution_id, schedule_name, status, summary, ran_at)
      VALUES (?, ?, ?, ?, ?)
    `,
    args: [
      metadata.executionId,
      metadata.name,
      errors.length > 0 || dispatch.errors.length > 0 ? "partial" : "ok",
      summary,
      Date.now(),
    ],
  });
});
