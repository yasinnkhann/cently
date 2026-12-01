import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";
import { CATEGORIES, type CategoryName } from "@/types/finance";

export const dynamic = "force-dynamic";

async function ensureManualAccount(): Promise<string> {
  const db = await getDb();
  const existing = await db.execute("SELECT id FROM accounts WHERE id = 'acc_manual_default'");
  if (existing.rows.length > 0) return "acc_manual_default";

  const now = Date.now();
  await db.execute({
    sql: `
      INSERT OR IGNORE INTO plaid_items (
        id, item_id, institution_id, institution_name, access_token_enc,
        cursor, status, error_message, is_demo, last_synced_at, created_at
      )
      VALUES ('item_manual_default', 'manual_item', NULL, 'Manual & CSV Imports', 'manual', NULL, 'active', NULL, 0, ?, ?)
    `,
    args: [now, now],
  });

  await db.execute({
    sql: `
      INSERT OR IGNORE INTO accounts (
        id, item_id, plaid_account_id, name, official_name, mask,
        type, subtype, current_balance, available_balance, limit_amount,
        iso_currency_code, hidden, updated_at
      )
      VALUES ('acc_manual_default', 'item_manual_default', NULL, 'Cash & Manual Entries', 'Manual Tracking', NULL, 'depository', 'checking', 0, NULL, NULL, 'USD', 0, ?)
    `,
    args: [now],
  });

  return "acc_manual_default";
}

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      accountId?: string;
      date?: string;
      name?: string;
      amount?: number; // positive dollar amount
      type?: "expense" | "income";
      category?: CategoryName;
      notes?: string;
    };

    const name = body.name?.trim();
    const date = body.date?.trim();
    const rawAmount = Number(body.amount);

    if (!name || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(rawAmount) || rawAmount <= 0) {
      return NextResponse.json(
        { error: "Provide valid date (YYYY-MM-DD), description, and positive amount." },
        { status: 400 }
      );
    }

    const db = await getDb();
    let accountId = body.accountId?.trim();
    if (accountId) {
      const accCheck = await db.execute({
        sql: "SELECT id FROM accounts WHERE id = ?",
        args: [accountId],
      });
      if (accCheck.rows.length === 0) accountId = undefined;
    }
    if (!accountId) {
      accountId = await ensureManualAccount();
    }

    const customRes = await db.execute("SELECT name FROM custom_categories");
    const validCategories = new Set<string>([
      ...CATEGORIES,
      ...customRes.rows.map((r) => String(r.name)),
    ]);

    // Plaid convention: expense > 0, income < 0
    const signedAmount = body.type === "income" ? -Math.abs(rawAmount) : Math.abs(rawAmount);
    const norm = normalizeMerchant(name);
    const autoCat = categorizeTransaction({ name, amount: signedAmount });
    const chosenCategory: CategoryName =
      body.category && validCategories.has(body.category)
        ? body.category
        : body.type === "income"
          ? "Income"
          : autoCat.category;

    const isTransfer = chosenCategory === "Transfer";
    const now = Date.now();
    const id = `tx_man_${crypto.randomUUID().slice(0, 12)}`;

    await db.execute({
      sql: `
        INSERT INTO transactions (
          id, account_id, plaid_transaction_id, date, authorized_date,
          name, merchant_name, normalized_merchant, amount, iso_currency_code,
          category, plaid_primary_category, plaid_detailed_category,
          pending, is_transfer, is_excluded, user_category, notes, source,
          created_at, updated_at
        )
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'USD', ?, NULL, NULL, 0, ?, 0, ?, ?, 'manual', ?, ?)
      `,
      args: [
        id,
        accountId,
        date,
        date,
        name,
        norm.display,
        norm.key,
        Number(signedAmount.toFixed(2)),
        chosenCategory,
        isTransfer ? 1 : 0,
        chosenCategory,
        body.notes?.trim() || null,
        now,
        now,
      ],
    });

    return NextResponse.json({ ok: true, id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to add transaction" },
      { status: 500 }
    );
  }
}
