import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { syncPlaidItem } from "@/lib/plaid";

export const dynamic = "force-dynamic";

/**
 * Optional webhook endpoint for automatic background syncs when deployed
 * (Plaid sends webhook_type: "TRANSACTIONS", webhook_code: "SYNC_UPDATES_AVAILABLE").
 */
export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      webhook_type?: string;
      webhook_code?: string;
      item_id?: string;
    };

    if (
      body.webhook_type === "TRANSACTIONS" &&
      body.webhook_code === "SYNC_UPDATES_AVAILABLE" &&
      body.item_id
    ) {
      const db = await getDb();
      const res = await db.execute({
        sql: "SELECT id FROM plaid_items WHERE item_id = ? AND is_demo = 0",
        args: [body.item_id],
      });
      if (res.rows.length > 0) {
        await syncPlaidItem(String(res.rows[0].id));
      }
    }

    return NextResponse.json({ received: true });
  } catch (err) {
    console.error("Plaid webhook error:", err);
    return NextResponse.json({ received: false }, { status: 500 });
  }
}
