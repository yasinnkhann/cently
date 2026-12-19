import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { isPlaidConfigured, syncPlaidItem, type SyncItemResult } from "@/lib/plaid";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isPlaidConfigured()) {
      return NextResponse.json(
        { error: "Plaid credentials are not configured in .env.local" },
        { status: 400 }
      );
    }

    let targetItemId: string | null = null;
    try {
      const body = (await request.json()) as { itemId?: string };
      if (body?.itemId) targetItemId = body.itemId;
    } catch {
      // Sync all connected banks
    }

    const db = await getDb();
    const res = targetItemId
      ? await db.execute({
          sql: "SELECT id FROM plaid_items WHERE id = ? AND is_demo = 0 AND access_token_enc NOT IN ('manual', 'local') AND item_id NOT IN ('manual_item', 'csv_imports_item')",
          args: [targetItemId],
        })
      : await db.execute("SELECT id FROM plaid_items WHERE is_demo = 0 AND access_token_enc NOT IN ('manual', 'local') AND item_id NOT IN ('manual_item', 'csv_imports_item')");

    if (res.rows.length === 0) {
      return NextResponse.json({
        ok: true,
        results: [],
        errors: [],
        message: "No live Plaid banks connected yet.",
      });
    }

    const results: SyncItemResult[] = [];
    const errors: string[] = [];

    for (const row of res.rows) {
      try {
        const synced = await syncPlaidItem(String(row.id));
        results.push(synced);
      } catch (err) {
        errors.push(err instanceof Error ? err.message : "Sync failed");
      }
    }

    return NextResponse.json({
      ok: errors.length === 0,
      results,
      errors,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to sync Plaid items" },
      { status: 500 }
    );
  }
}
