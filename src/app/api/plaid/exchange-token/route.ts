import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getPlaidClient, isPlaidConfigured, syncPlaidItem } from "@/lib/plaid";
import { getDb } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    if (!isPlaidConfigured()) {
      return NextResponse.json({ error: "Plaid credentials are not configured." }, { status: 400 });
    }

    const body = (await request.json()) as {
      publicToken?: string;
      institutionId?: string | null;
      institutionName?: string | null;
    };

    if (!body.publicToken || typeof body.publicToken !== "string") {
      return NextResponse.json({ error: "Missing publicToken" }, { status: 400 });
    }

    const client = getPlaidClient();
    const exchangeRes = await client.itemPublicTokenExchange({
      public_token: body.publicToken,
    });

    const accessToken = exchangeRes.data.access_token;
    const plaidItemId = exchangeRes.data.item_id;
    const institutionName = (body.institutionName || "Connected Bank").trim();
    const institutionId = body.institutionId || null;

    const db = await getDb();
    const now = Date.now();
    const encryptedToken = encryptSecret(accessToken);

    const existing = await db.execute({
      sql: "SELECT id FROM plaid_items WHERE item_id = ?",
      args: [plaidItemId],
    });

    let internalId: string;
    if (existing.rows.length > 0) {
      internalId = String(existing.rows[0].id);
      await db.execute({
        sql: `
          UPDATE plaid_items
          SET access_token_enc = ?, institution_name = ?, institution_id = ?, status = 'active', error_message = NULL
          WHERE id = ?
        `,
        args: [encryptedToken, institutionName, institutionId, internalId],
      });
    } else {
      internalId = `item_${crypto.randomUUID().slice(0, 12)}`;
      await db.execute({
        sql: `
          INSERT INTO plaid_items (
            id, item_id, institution_id, institution_name, access_token_enc,
            cursor, status, error_message, is_demo, last_synced_at, created_at
          )
          VALUES (?, ?, ?, ?, ?, NULL, 'active', NULL, 0, NULL, ?)
        `,
        args: [internalId, plaidItemId, institutionId, institutionName, encryptedToken, now],
      });
    }

    // Immediately pull accounts, balances, and initial transaction history.
    // The bank item is already safely persisted, so don't fail the link with HTTP 500
    // if Plaid reports PRODUCT_NOT_READY or times out during initial backfill.
    try {
      const syncResult = await syncPlaidItem(internalId);
      return NextResponse.json({
        ok: true,
        itemId: internalId,
        sync: syncResult,
      });
    } catch (syncErr: unknown) {
      const syncMessage =
        syncErr instanceof Error ? syncErr.message : "Initial sync pending";
      return NextResponse.json({
        ok: true,
        itemId: internalId,
        syncPending: true,
        syncError: syncMessage,
        sync: { institutionName, added: 0 },
      });
    }
  } catch (err: unknown) {
    const plaidErr = err as { response?: { data?: { error_message?: string } }; message?: string };
    const message =
      plaidErr.response?.data?.error_message ||
      plaidErr.message ||
      "Failed to exchange Plaid token";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
