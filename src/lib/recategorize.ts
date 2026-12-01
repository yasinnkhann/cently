import { getDb } from "@/lib/db";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";
import type { CategoryName, CategoryRule } from "@/types/finance";

export interface RecategorizeSummary {
  scanned: number;
  updated: number;
}

/**
 * Re-runs merchant normalization and auto-categorization across all transactions
 * that have NOT been manually categorized by the user (`user_category IS NULL`),
 * while honoring all saved `category_rules`.
 */
export async function recategorizeAutoTransactions(): Promise<RecategorizeSummary> {
  const db = await getDb();

  const [rulesRes, txRes] = await Promise.all([
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"),
    db.execute(`
      SELECT id, name, merchant_name, normalized_merchant, amount, category,
             plaid_primary_category, plaid_detailed_category, is_transfer, user_category
      FROM transactions
      WHERE user_category IS NULL
    `),
  ]);

  const rules: CategoryRule[] = rulesRes.rows.map((r) => ({
    id: String(r.id),
    pattern: String(r.pattern),
    category: String(r.category) as CategoryName,
    isTransfer: Number(r.is_transfer) === 1,
    createdAt: Number(r.created_at),
  }));

  const now = Date.now();
  let updated = 0;

  for (const row of txRes.rows) {
    const id = String(row.id);
    const name = String(row.name);
    const existingMerchantName = row.merchant_name ? String(row.merchant_name) : null;
    const existingNormKey = String(row.normalized_merchant);
    const existingCategory = String(row.category);
    const existingIsTransfer = Number(row.is_transfer) === 1;

    const norm = normalizeMerchant(name, existingMerchantName);
    const nextMerchantName = norm.display;

    const cat = categorizeTransaction({
      name,
      merchantName: existingMerchantName,
      amount: Number(row.amount),
      plaidPrimary: row.plaid_primary_category ? String(row.plaid_primary_category) : null,
      plaidDetailed: row.plaid_detailed_category ? String(row.plaid_detailed_category) : null,
      rules,
    });

    const changed =
      nextMerchantName !== existingMerchantName ||
      norm.key !== existingNormKey ||
      cat.category !== existingCategory ||
      cat.isTransfer !== existingIsTransfer;

    if (changed) {
      await db.execute({
        sql: `
          UPDATE transactions
          SET merchant_name = ?, normalized_merchant = ?, category = ?, is_transfer = ?, updated_at = ?
          WHERE id = ? AND user_category IS NULL
        `,
        args: [
          nextMerchantName,
          norm.key,
          cat.category,
          cat.isTransfer ? 1 : 0,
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
