import { getDb } from "@/lib/db";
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

export interface RecategorizeSummary {
  scanned: number;
  updated: number;
}

/**
 * Re-runs merchant normalization, auto-categorization, and automatic refund offset
 * detection across all transactions that have NOT been manually confirmed by the user
 * (`user_category IS NULL`), while honoring all saved `category_rules`.
 */
export async function recategorizeAutoTransactions(): Promise<RecategorizeSummary> {
  const db = await getDb();

  const [rulesRes, txRes, expRes] = await Promise.all([
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"),
    db.execute(`
      SELECT id, date, name, merchant_name, normalized_merchant, amount, category,
             plaid_primary_category, plaid_detailed_category, is_transfer, user_category, offset_category
      FROM transactions
      WHERE user_category IS NULL
    `),
    db.execute(`
      SELECT id, date, name, merchant_name, normalized_merchant, amount, category,
             user_category, is_transfer, is_excluded
      FROM transactions
      WHERE amount > 0 AND is_transfer = 0 AND is_excluded = 0
      ORDER BY date DESC
      LIMIT 1200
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

  const now = Date.now();
  let updated = 0;

  for (const row of txRes.rows) {
    const id = String(row.id);
    const date = String(row.date);
    const name = String(row.name);
    const amount = Number(row.amount);
    const existingMerchantName = row.merchant_name ? String(row.merchant_name) : null;
    const existingNormKey = String(row.normalized_merchant);
    const existingCategory = String(row.category);
    const existingIsTransfer = Number(row.is_transfer) === 1;
    const existingOffsetCategory = row.offset_category ? String(row.offset_category) : null;
    const plaidPrimary = row.plaid_primary_category ? String(row.plaid_primary_category) : null;
    const plaidDetailed = row.plaid_detailed_category ? String(row.plaid_detailed_category) : null;

    const norm = normalizeMerchant(name, existingMerchantName);
    const nextMerchantName = norm.display;

    const cat = categorizeTransaction({
      name,
      merchantName: existingMerchantName,
      amount,
      plaidPrimary,
      plaidDetailed,
      rules,
    });

    let nextOffsetCategory: string | null = existingOffsetCategory;
    if (existingOffsetCategory === null && amount < 0 && !cat.isTransfer) {
      const text = `${existingMerchantName ?? ""} ${name}`.trim();
      let candidateOffset = cat.suggestedOffsetCategory ?? null;
      if (
        !candidateOffset &&
        (plaidPrimary ?? "").toUpperCase() !== "INCOME" &&
        !isLikelyTrueIncomeDescriptor(text) &&
        !isConsumerP2PText(text)
      ) {
        candidateOffset = matchSameMerchantRefundCategory(
          { normalizedMerchant: norm.key, date, amount },
          recentExpenses
        );
      }
      if (candidateOffset) {
        nextOffsetCategory = candidateOffset;
      }
    }

    const changed =
      nextMerchantName !== existingMerchantName ||
      norm.key !== existingNormKey ||
      cat.category !== existingCategory ||
      cat.isTransfer !== existingIsTransfer ||
      nextOffsetCategory !== existingOffsetCategory;

    if (changed) {
      await db.execute({
        sql: `
          UPDATE transactions
          SET merchant_name = ?, normalized_merchant = ?, category = ?, is_transfer = ?,
              offset_category = ?, updated_at = ?
          WHERE id = ? AND user_category IS NULL
        `,
        args: [
          nextMerchantName,
          norm.key,
          cat.category,
          cat.isTransfer ? 1 : 0,
          nextOffsetCategory,
          now,
          id,
        ],
      });
      updated += 1;
    }
  }

  return {
    scanned: txRes.rows.length,
    updated,
  };
}
