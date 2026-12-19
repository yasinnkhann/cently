import crypto from "node:crypto";
import { NextResponse } from "next/server";
import { getDb } from "@/lib/db";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";
import { normalizeTagsList, parseTagsJson } from "@/lib/analytics";
import { isValidIsoDate } from "@/lib/format";
import { escapeLikePattern } from "@/lib/security";
import { CATEGORIES, type CategoryName, type TransactionRecord, type TransactionSplitRecord } from "@/types/finance";

export const dynamic = "force-dynamic";

/**
 * Server-side paginated & filtered transaction search endpoint (`GET /api/transactions`).
 * Scales cleanly to thousands of transactions without sending every row over the wire.
 */
export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const page = Math.max(1, Number(searchParams.get("page") || 1));
    const pageSize = Math.min(200, Math.max(10, Number(searchParams.get("pageSize") || 50)));
    const scope = searchParams.get("scope") === "all" ? "all" : "month";
    const month = searchParams.get("month")?.trim() || "";
    const typeFilter = searchParams.get("type") || "all";
    const categoryFilter = searchParams.get("category") || "ALL";
    const accountFilter = searchParams.get("accountId") || "ALL";
    const tagFilter = searchParams.get("tag")?.replace(/^#/, "").trim().toLowerCase() || "ALL";
    const search = searchParams.get("search")?.trim().toLowerCase() || "";
    const dateFrom = searchParams.get("dateFrom")?.trim() || "";
    const dateTo = searchParams.get("dateTo")?.trim() || "";
    const minAmountRaw = searchParams.get("minAmount")?.trim() || "";
    const maxAmountRaw = searchParams.get("maxAmount")?.trim() || "";
    const minAmount = minAmountRaw !== "" && Number.isFinite(Number(minAmountRaw)) ? Number(minAmountRaw) : null;
    const maxAmount = maxAmountRaw !== "" && Number.isFinite(Number(maxAmountRaw)) ? Number(maxAmountRaw) : null;

    const db = await getDb();
    const where: string[] = [];
    const args: Array<string | number> = [];

    if (dateFrom && isValidIsoDate(dateFrom)) {
      where.push("t.date >= ?");
      args.push(dateFrom);
    }
    if (dateTo && isValidIsoDate(dateTo)) {
      where.push("t.date <= ?");
      args.push(dateTo);
    }
    if (!dateFrom && !dateTo && scope === "month" && /^\d{4}-\d{2}$/.test(month)) {
      where.push("t.date LIKE ?");
      args.push(`${month}-%`);
    }
    if (minAmount !== null && minAmount >= 0) {
      where.push("ABS(t.amount) >= ?");
      args.push(minAmount);
    }
    if (maxAmount !== null && maxAmount >= 0) {
      where.push("ABS(t.amount) <= ?");
      args.push(maxAmount);
    }
    if (accountFilter !== "ALL") {
      where.push("t.account_id = ?");
      args.push(accountFilter);
    }
    if (typeFilter === "expense") {
      where.push("t.amount > 0 AND t.is_transfer = 0 AND t.is_excluded = 0");
    } else if (typeFilter === "income") {
      where.push("t.amount < 0 AND t.is_transfer = 0 AND t.is_excluded = 0");
    } else if (typeFilter === "transfer") {
      where.push("(t.is_transfer = 1 OR t.is_excluded = 1)");
    }
    if (categoryFilter !== "ALL") {
      where.push(
        "(COALESCE(t.user_category, t.category) = ? OR t.offset_category = ? OR EXISTS (SELECT 1 FROM transaction_splits s WHERE s.transaction_id = t.id AND s.category = ?))"
      );
      args.push(categoryFilter, categoryFilter, categoryFilter);
    }
    if (tagFilter !== "ALL" && tagFilter !== "all") {
      where.push("lower(COALESCE(t.tags, '')) LIKE ? ESCAPE '\\'");
      args.push(`%"${escapeLikePattern(tagFilter)}"%`);
    }
    if (search) {
      where.push(
        "(lower(t.name) LIKE ? ESCAPE '\\' OR lower(COALESCE(t.merchant_name, '')) LIKE ? ESCAPE '\\' OR lower(COALESCE(t.user_category, t.category)) LIKE ? ESCAPE '\\' OR lower(COALESCE(t.notes, '')) LIKE ? ESCAPE '\\' OR lower(COALESCE(t.tags, '')) LIKE ? ESCAPE '\\')"
      );
      const pat = `%${escapeLikePattern(search)}%`;
      args.push(pat, pat, pat, pat, pat);
    }

    const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
    const offset = (page - 1) * pageSize;

    const [countRes, rowsRes] = await Promise.all([
      db.execute({
        sql: `
          SELECT COUNT(*) AS total,
                 SUM(CASE WHEN t.is_transfer = 0 AND t.is_excluded = 0 AND t.amount < 0 AND t.offset_category IS NULL THEN -t.amount ELSE 0 END) AS inc,
                 SUM(CASE WHEN t.is_transfer = 0 AND t.is_excluded = 0 AND t.amount > 0 THEN MAX(0, t.amount - COALESCE(iou.owed_amount, 0))
                          WHEN t.is_transfer = 0 AND t.is_excluded = 0 AND t.amount < 0 AND t.offset_category IS NOT NULL THEN t.amount
                          ELSE 0 END) AS exp
          FROM transactions t
          LEFT JOIN shared_ious iou ON iou.transaction_id = t.id
          ${whereSql}
        `,
        args,
      }),
      db.execute({
        sql: `
          SELECT t.id, t.account_id, COALESCE(NULLIF(TRIM(a.custom_name), ''), a.name) AS account_name, a.mask AS account_mask,
                 p.institution_name, t.plaid_transaction_id, t.date, t.authorized_date,
                 t.name, t.merchant_name, t.normalized_merchant, t.amount, t.iso_currency_code,
                 t.category, t.plaid_primary_category, t.plaid_detailed_category,
                 t.pending, t.is_transfer, t.is_excluded, t.user_category, t.offset_category,
                 t.tags, t.notes, t.source,
                 iou.id AS iou_id, iou.owed_amount AS iou_owed_amount, iou.person_name AS iou_person_name,
                 iou.status AS iou_status, iou.settled_tx_id AS iou_settled_tx_id, iou.notes AS iou_notes
          FROM transactions t
          JOIN accounts a ON a.id = t.account_id
          JOIN plaid_items p ON p.id = a.item_id
          LEFT JOIN shared_ious iou ON iou.transaction_id = t.id
          ${whereSql}
          ORDER BY t.date DESC, t.created_at DESC
          LIMIT ? OFFSET ?
        `,
        args: [...args, pageSize, offset],
      }),
    ]);

    const txIds = rowsRes.rows.map((r) => String(r.id));
    const splitsMap = new Map<string, TransactionSplitRecord[]>();
    if (txIds.length > 0) {
      const placeholders = txIds.map(() => "?").join(",");
      const splitsRes = await db.execute({
        sql: `SELECT id, transaction_id, category, amount, notes FROM transaction_splits WHERE transaction_id IN (${placeholders})`,
        args: txIds,
      });
      for (const s of splitsRes.rows) {
        const tid = String(s.transaction_id);
        const list = splitsMap.get(tid) ?? [];
        list.push({
          id: String(s.id),
          transactionId: tid,
          category: String(s.category),
          amount: Number(s.amount),
          notes: s.notes ? String(s.notes) : null,
        });
        splitsMap.set(tid, list);
      }
    }

    const transactions: TransactionRecord[] = rowsRes.rows.map((r) => {
      const id = String(r.id);
      const splits = splitsMap.get(id);
      return {
        id,
        accountId: String(r.account_id),
        accountName: String(r.account_name),
        accountMask: r.account_mask ? String(r.account_mask) : null,
        institutionName: String(r.institution_name),
        plaidTransactionId: r.plaid_transaction_id ? String(r.plaid_transaction_id) : null,
        date: String(r.date),
        authorizedDate: r.authorized_date ? String(r.authorized_date) : null,
        name: String(r.name),
        merchantName: r.merchant_name ? String(r.merchant_name) : null,
        normalizedMerchant: String(r.normalized_merchant),
        amount: Number(r.amount),
        isoCurrencyCode: String(r.iso_currency_code),
        category: r.user_category ? String(r.user_category) : String(r.category),
        plaidPrimaryCategory: r.plaid_primary_category ? String(r.plaid_primary_category) : null,
        plaidDetailedCategory: r.plaid_detailed_category ? String(r.plaid_detailed_category) : null,
        pending: Number(r.pending) === 1,
        isTransfer: Number(r.is_transfer) === 1,
        isExcluded: Number(r.is_excluded) === 1,
        userCategory: r.user_category ? String(r.user_category) : null,
        offsetCategory: r.offset_category ? String(r.offset_category) : null,
        tags: parseTagsJson(r.tags),
        notes: r.notes ? String(r.notes) : null,
        source: String(r.source) as TransactionRecord["source"],
        splits: splits && splits.length > 0 ? splits : undefined,
        iou: r.iou_id
          ? {
              id: String(r.iou_id),
              owedAmount: Number(r.iou_owed_amount),
              personName: r.iou_person_name ? String(r.iou_person_name) : null,
              status: String(r.iou_status) === "settled" ? "settled" : "open",
              settledTxId: r.iou_settled_tx_id ? String(r.iou_settled_tx_id) : null,
              notes: r.iou_notes ? String(r.iou_notes) : null,
            }
          : undefined,
      };
    });

    const total = Number(countRes.rows[0]?.total ?? 0);
    const income = Number(Number(countRes.rows[0]?.inc ?? 0).toFixed(2));
    const spending = Number(Math.max(0, Number(countRes.rows[0]?.exp ?? 0)).toFixed(2));

    return NextResponse.json({
      transactions,
      total,
      page,
      pageSize,
      totalPages: Math.max(1, Math.ceil(total / pageSize)),
      totals: { income, spending, net: Number((income - spending).toFixed(2)) },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Failed to query transactions" },
      { status: 500 }
    );
  }
}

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
      amount?: number;
      type?: "expense" | "income";
      category?: CategoryName;
      offsetCategory?: CategoryName | null;
      tags?: string[];
      notes?: string;
    };

    const name = body.name?.trim();
    const date = body.date?.trim();
    const rawAmount = Number(body.amount);

    if (!name || !date || !isValidIsoDate(date) || !Number.isFinite(rawAmount) || rawAmount <= 0) {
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

    const signedAmount = body.type === "income" ? -Math.abs(rawAmount) : Math.abs(rawAmount);
    const norm = normalizeMerchant(name);
    const autoCat = categorizeTransaction({ name, amount: signedAmount });
    const chosenCategory: CategoryName =
      body.category && validCategories.has(body.category)
        ? body.category
        : body.type === "income"
          ? "Income"
          : autoCat.category;

    const offsetCategory =
      body.type === "income" &&
      body.offsetCategory &&
      validCategories.has(body.offsetCategory) &&
      body.offsetCategory !== "Income" &&
      body.offsetCategory !== "Transfer"
        ? body.offsetCategory
        : null;

    const tagsClean = normalizeTagsList(body.tags);
    const tagsJson = tagsClean.length > 0 ? JSON.stringify(tagsClean) : null;
    const isTransfer = chosenCategory === "Transfer";
    const now = Date.now();
    const id = `tx_man_${crypto.randomUUID().slice(0, 12)}`;

    await db.execute({
      sql: `
        INSERT INTO transactions (
          id, account_id, plaid_transaction_id, date, authorized_date,
          name, merchant_name, normalized_merchant, amount, iso_currency_code,
          category, plaid_primary_category, plaid_detailed_category,
          pending, is_transfer, is_excluded, user_category, offset_category, tags, notes, source,
          created_at, updated_at
        )
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'USD', ?, NULL, NULL, 0, ?, 0, ?, ?, ?, ?, 'manual', ?, ?)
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
        offsetCategory,
        tagsJson,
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
