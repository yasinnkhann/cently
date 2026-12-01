import type {
  CategoryContributorItem,
  CategoryName,
  TransactionRecord,
} from "@/types/finance";

/**
 * Returns every transaction, split line, or reimbursement offset that contributed
 * to a given category's net spend during `month` ("YYYY-MM"), matching the exact
 * rules used by `computeAnalytics`. Sorted largest impact first, then newest date.
 */
export function getBudgetCategoryContributors(
  transactions: TransactionRecord[],
  month: string,
  category: CategoryName
): CategoryContributorItem[] {
  const items: CategoryContributorItem[] = [];

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    if (!tx.date.startsWith(month)) continue;

    if (tx.amount < 0 && tx.offsetCategory === category) {
      items.push({
        key: `${tx.id}:offset`,
        transactionId: tx.id,
        date: tx.date,
        merchant: tx.merchantName || tx.name,
        normalizedMerchant: tx.normalizedMerchant,
        rawName: tx.name,
        accountName: tx.accountName,
        amount: -Math.abs(tx.amount),
        kind: "reimbursement",
        notes: tx.notes,
      });
      continue;
    }

    if (tx.amount <= 0) continue;

    const netScale =
      tx.iou && tx.iou.owedAmount > 0
        ? Math.max(0, tx.amount - Math.min(tx.amount, tx.iou.owedAmount)) / tx.amount
        : 1;
    if (netScale <= 0) continue;

    if (tx.splits && tx.splits.length > 0) {
      for (const split of tx.splits) {
        if (split.category === category && Math.abs(split.amount) > 0) {
          items.push({
            key: `${tx.id}:split:${split.id}`,
            transactionId: tx.id,
            date: tx.date,
            merchant: tx.merchantName || tx.name,
            normalizedMerchant: tx.normalizedMerchant,
            rawName: tx.name,
            accountName: tx.accountName,
            amount: Number((Math.abs(split.amount) * netScale).toFixed(2)),
            kind: "split",
            notes: split.notes ?? tx.notes,
          });
        }
      }
      continue;
    }

    const effectiveCat = (tx.userCategory ?? tx.category) as CategoryName;
    if (effectiveCat === category) {
      items.push({
        key: tx.id,
        transactionId: tx.id,
        date: tx.date,
        merchant: tx.merchantName || tx.name,
        normalizedMerchant: tx.normalizedMerchant,
        rawName: tx.name,
        accountName: tx.accountName,
        amount: Number((tx.amount * netScale).toFixed(2)),
        kind: "charge",
        notes: tx.iou
          ? `${tx.notes ? `${tx.notes} • ` : ""}Net after $${tx.iou.owedAmount.toFixed(0)} IOU`
          : tx.notes,
      });
    }
  }

  return items.sort(
    (a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date)
  );
}
