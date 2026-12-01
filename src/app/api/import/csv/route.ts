import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { parseBankCsv } from "@/lib/csv";
import {
  categorizeTransaction,
  isLikelyTrueIncomeDescriptor,
  normalizeMerchant,
} from "@/lib/categorizer";
import {
  isConsumerP2PText,
  matchSameMerchantRefundCategory,
  type ExpenseMatchCandidate,
} from "@/lib/refundMatcher";
import type { CategoryName, CategoryRule } from "@/types/finance";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  try {
    const body = (await request.json()) as {
      csvText?: string;
      accountName?: string;
      accountType?: "depository" | "credit";
      invertSign?: "auto" | "yes" | "no";
    };

    if (!body.csvText || typeof body.csvText !== "string") {
      return NextResponse.json({ error: "Missing CSV content" }, { status: 400 });
    }

    const accountName = (body.accountName?.trim() || "CSV Imported Account").slice(0, 80);
    const accountType = body.accountType === "credit" ? "credit" : "depository";
    const db = await getDb();
    const now = Date.now();

    // Ensure CSV virtual institution item exists
    const itemId = "item_csv_imports";
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO plaid_items (
          id, item_id, institution_id, institution_name, access_token_enc,
          cursor, status, error_message, is_demo, last_synced_at, created_at
        )
        VALUES (?, 'csv_imports_item', NULL, 'CSV Statement Imports', 'manual', NULL, 'active', NULL, 0, ?, ?)
      `,
      args: [itemId, now, now],
    });

    const accSlug = crypto.createHash("sha256").update(accountName.toLowerCase()).digest("hex").slice(0, 10);
    const accountId = `acc_csv_${accSlug}`;

    await db.execute({
      sql: `
        INSERT OR IGNORE INTO accounts (
          id, item_id, plaid_account_id, name, official_name, mask,
          type, subtype, current_balance, available_balance, limit_amount,
          iso_currency_code, hidden, updated_at
        )
        VALUES (?, ?, NULL, ?, ?, NULL, ?, ?, 0, NULL, NULL, 'USD', 0, ?)
      `,
      args: [
        accountId,
        itemId,
        accountName,
        accountName,
        accountType,
        accountType === "credit" ? "credit card" : "checking",
        now,
      ],
    });

    const parsed = parseBankCsv(body.csvText, {
      invertSign: body.invertSign ?? "auto",
      accountId,
    });

    const [rulesRes, expRes] = await Promise.all([
      db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules"),
      db.execute(`
        SELECT id, date, merchant_name, name, normalized_merchant, amount, category, user_category, is_transfer, is_excluded
        FROM transactions
        WHERE amount > 0 AND is_transfer = 0 AND is_excluded = 0
        ORDER BY date DESC
        LIMIT 800
      `),
    ]);
    const rules: CategoryRule[] = rulesRes.rows.map((r) => ({
      id: String(r.id),
      pattern: String(r.pattern),
      category: String(r.category) as CategoryName,
      isTransfer: Number(r.is_transfer) === 1,
      createdAt: Number(r.created_at),
    }));
    const recentExpenses: ExpenseMatchCandidate[] = expRes.rows.map((r) => ({
      id: String(r.id),
      date: String(r.date),
      merchantName: r.merchant_name ? String(r.merchant_name) : null,
      name: String(r.name),
      normalizedMerchant: String(r.normalized_merchant),
      amount: Number(r.amount),
      category: String(r.category) as CategoryName,
      userCategory: r.user_category ? (String(r.user_category) as CategoryName) : null,
      isTransfer: Number(r.is_transfer) === 1,
      isExcluded: Number(r.is_excluded) === 1,
    }));

    let imported = 0;
    let duplicates = 0;

    for (const row of parsed.transactions) {
      const norm = normalizeMerchant(row.name);
      const cat = categorizeTransaction({
        name: row.name,
        amount: row.amount,
        rules,
      });

      let autoOffsetCategory: CategoryName | null = null;
      if (row.amount < 0 && !cat.isTransfer) {
        autoOffsetCategory = cat.suggestedOffsetCategory ?? null;
        if (
          !autoOffsetCategory &&
          !isLikelyTrueIncomeDescriptor(row.name) &&
          !isConsumerP2PText(row.name)
        ) {
          autoOffsetCategory = matchSameMerchantRefundCategory(
            { normalizedMerchant: norm.key, date: row.date, amount: row.amount },
            recentExpenses
          );
        }
      } else if (row.amount > 0 && !cat.isTransfer) {
        recentExpenses.push({
          id: row.deterministicId,
          date: row.date,
          merchantName: norm.display,
          name: row.name,
          normalizedMerchant: norm.key,
          amount: row.amount,
          category: cat.category,
          userCategory: null,
          isTransfer: false,
          isExcluded: false,
        });
      }

      const res = await db.execute({
        sql: `
          INSERT OR IGNORE INTO transactions (
            id, account_id, plaid_transaction_id, date, authorized_date,
            name, merchant_name, normalized_merchant, amount, iso_currency_code,
            category, plaid_primary_category, plaid_detailed_category,
            pending, is_transfer, is_excluded, user_category, offset_category, notes, source,
            created_at, updated_at
          )
          VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'USD', ?, NULL, NULL, 0, ?, 0, NULL, ?, NULL, 'csv', ?, ?)
        `,
        args: [
          row.deterministicId,
          accountId,
          row.date,
          row.date,
          row.name,
          norm.display,
          norm.key,
          row.amount,
          cat.category,
          cat.isTransfer ? 1 : 0,
          autoOffsetCategory,
          now,
          now,
        ],
      });

      if (res.rowsAffected > 0) imported++;
      else duplicates++;
    }

    await db.execute({
      sql: "UPDATE plaid_items SET last_synced_at = ? WHERE id = ?",
      args: [now, itemId],
    });

    return NextResponse.json({
      ok: true,
      imported,
      duplicates,
      skipped: parsed.skipped,
      accountName,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to parse CSV" },
      { status: 400 }
    );
  }
}
