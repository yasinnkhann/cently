import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { removePlaidItemRemote } from "@/lib/plaid";

export const dynamic = "force-dynamic";

export async function DELETE(
  _request: Request,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const db = await getDb();

    const itemRes = await db.execute({
      sql: "SELECT id, item_id, access_token_enc, is_demo FROM plaid_items WHERE id = ?",
      args: [id],
    });

    if (itemRes.rows.length === 0) {
      return NextResponse.json({ error: "Bank connection not found" }, { status: 404 });
    }

    const row = itemRes.rows[0];
    const tokenMarker = String(row.access_token_enc);
    const rawItemId = String(row.item_id);
    if (
      Number(row.is_demo) === 0 &&
      tokenMarker !== "manual" &&
      tokenMarker !== "local" &&
      rawItemId !== "manual_item" &&
      rawItemId !== "csv_imports_item"
    ) {
      await removePlaidItemRemote(tokenMarker);
    }

    // Cascade deletes linked accounts and transactions cleanly
    await db.execute({
      sql: "DELETE FROM plaid_items WHERE id = ?",
      args: [id],
    });

    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to disconnect bank" },
      { status: 500 }
    );
  }
}
