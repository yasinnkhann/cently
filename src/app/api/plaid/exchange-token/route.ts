import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getPlaidClient, isPlaidConfigured, syncPlaidItem } from "@/lib/plaid";
import { findDuplicatePlaidItem, type PlaidAccountSignatureInput } from "@/lib/plaidDuplicates";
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
      accounts?: Array<{
        mask?: string | null;
        type?: string | null;
        subtype?: string | null;
      }>;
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
      // Guard against linking a second Plaid Item for the exact same institution & accounts
      // (which double-counts balances, holdings, transactions, and Roth contributions).
      let incomingAccounts: PlaidAccountSignatureInput[] = Array.isArray(body.accounts)
        ? body.accounts.map((a) => ({
            mask: a?.mask ?? null,
            type: a?.type ?? null,
            subtype: a?.subtype ?? null,
          }))
        : [];
      try {
        const accRes = await client.accountsGet({ access_token: accessToken });
        incomingAccounts = accRes.data.accounts.map((a) => ({
          mask: a.mask ?? null,
          type: String(a.type),
          subtype: a.subtype ? String(a.subtype) : null,
        }));
      } catch {
        // Fall back to Plaid Link metadata accounts if accountsGet isn't ready yet
      }

      if (incomingAccounts.length > 0) {
        const [itemsRes, accountsRes] = await Promise.all([
          db.execute(
            "SELECT id, item_id, institution_id, institution_name, is_demo FROM plaid_items WHERE is_demo = 0"
          ),
          db.execute("SELECT item_id, mask, type, subtype FROM accounts"),
        ]);

        const duplicate = findDuplicatePlaidItem({
          existingItems: itemsRes.rows.map((r) => ({
            id: String(r.id),
            itemId: String(r.item_id),
            institutionId: r.institution_id ? String(r.institution_id) : null,
            institutionName: String(r.institution_name),
            isDemo: Number(r.is_demo) === 1,
          })),
          existingAccounts: accountsRes.rows.map((r) => ({
            itemId: String(r.item_id),
            mask: r.mask ? String(r.mask) : null,
            type: String(r.type),
            subtype: r.subtype ? String(r.subtype) : null,
          })),
          incomingPlaidItemId: plaidItemId,
          incomingInstitutionId: institutionId,
          incomingInstitutionName: institutionName,
          incomingAccounts,
        });

        if (duplicate) {
          // Best-effort revoke the freshly issued duplicate Plaid item so it doesn't linger remotely
          try {
            await client.itemRemove({ access_token: accessToken });
          } catch {
            // Non-fatal
          }
          const maskList = duplicate.matchedMasks.map((m) => `••${m}`).join(", ");
          return NextResponse.json(
            {
              error: `${duplicate.institutionName} (${maskList}) is already connected. Use Sync or Reconnect on the existing bank card instead.`,
              code: "DUPLICATE_PLAID_ITEM",
              existingItemId: duplicate.existingItemId,
            },
            { status: 409 }
          );
        }
      }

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
