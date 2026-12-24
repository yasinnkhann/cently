import { getEffectiveExpenseAmount, isBankInterestTransaction } from "@/lib/analyticsCore";
import {
  getCategoryColor,
  type CategoryContributorItem,
  type CategoryName,
  type CustomCategoryRecord,
  type TransactionRecord,
} from "@/types/finance";

export interface CashFlowBreakdownGroup {
  label: string;
  amount: number;
  count: number;
  percentage: number;
  color: string;
}

export interface CashFlowBreakdownItem extends CategoryContributorItem {
  group: string;
  itemKind: "income" | "charge" | "split" | "reimbursement";
}

export interface MonthCashFlowBreakdown {
  kind: "income" | "spending";
  month: string;
  total: number;
  itemCount: number;
  groups: CashFlowBreakdownGroup[];
  items: CashFlowBreakdownItem[];
}

const INCOME_GROUP_COLORS: Record<string, string> = {
  "Payroll & Salary": "#10b981",
  "Interest & Dividends": "#0ea5e9",
  "Zelle / P2P Received": "#8b5cf6",
  "Refunds & Credits": "#14b8a6",
  "Other Deposits": "#64748b",
};

function classifyIncomeSourceBucket(tx: TransactionRecord): string {
  const detailed = (tx.plaidDetailedCategory ?? "").toUpperCase();
  const text = `${tx.merchantName ?? ""} ${tx.name}`.trim();

  if (
    detailed.includes("WAGES") ||
    detailed.includes("PAYROLL") ||
    /\b(payroll|direct\s*dep|salary|wages|gusto|adp|paychex|workday)\b/i.test(text)
  ) {
    return "Payroll & Salary";
  }
  if (
    isBankInterestTransaction(tx) ||
    detailed.includes("INTEREST") ||
    detailed.includes("DIVIDEND") ||
    /\b(interest|dividend|yield)\b/i.test(text)
  ) {
    return "Interest & Dividends";
  }
  if (/\b(zelle|venmo|cash\s*app|apple\s*cash)\b/i.test(text)) {
    return "Zelle / P2P Received";
  }
  if (
    detailed.includes("TAX_REFUND") ||
    /\b(refund|rebate|cashback|reward|irs\s*treas|tax\s*refund)\b/i.test(text)
  ) {
    return "Refunds & Credits";
  }
  return "Other Deposits";
}

function extractMonthSpendingItems(
  transactions: TransactionRecord[],
  month: string,
  categoryFilter?: CategoryName
): CashFlowBreakdownItem[] {
  const items: CashFlowBreakdownItem[] = [];

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    if (!tx.date.startsWith(month)) continue;

    if (tx.amount < 0 && tx.offsetCategory) {
      if (!categoryFilter || tx.offsetCategory === categoryFilter) {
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
          itemKind: "reimbursement",
          group: tx.offsetCategory,
          notes: tx.notes,
        });
      }
      continue;
    }

    if (tx.amount <= 0) continue;

    const netAmt = getEffectiveExpenseAmount(tx);
    const netScale = tx.amount > 0 ? netAmt / tx.amount : 1;
    if (netScale <= 0) continue;

    if (tx.splits && tx.splits.length > 0) {
      for (const split of tx.splits) {
        if (Math.abs(split.amount) <= 0) continue;
        if (categoryFilter && split.category !== categoryFilter) continue;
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
          itemKind: "split",
          group: split.category,
          notes: split.notes ?? tx.notes,
        });
      }
      continue;
    }

    const effectiveCat = (tx.userCategory ?? tx.category) as CategoryName;
    if (categoryFilter && effectiveCat !== categoryFilter) continue;
    items.push({
      key: tx.id,
      transactionId: tx.id,
      date: tx.date,
      merchant: tx.merchantName || tx.name,
      normalizedMerchant: tx.normalizedMerchant,
      rawName: tx.name,
      accountName: tx.accountName,
      amount: netAmt,
      kind: "charge",
      itemKind: "charge",
      group: effectiveCat,
      notes: tx.iou
        ? `${tx.notes ? `${tx.notes} • ` : ""}Net after $${tx.iou.owedAmount.toFixed(0)} IOU`
        : tx.notes,
    });
  }

  return items.sort(
    (a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date)
  );
}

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
  return extractMonthSpendingItems(transactions, month, category).map(
    ({ group: _group, itemKind: _itemKind, ...rest }) => rest
  );
}

/**
 * Builds the exact itemized + grouped breakdown behind the Overview
 * "Money In (Income)" and "Money Out (Spent)" cards for a given month.
 */
export function getMonthCashFlowBreakdown(
  transactions: TransactionRecord[],
  month: string,
  kind: "income" | "spending",
  customCategories?: CustomCategoryRecord[]
): MonthCashFlowBreakdown {
  let items: CashFlowBreakdownItem[];

  if (kind === "income") {
    items = [];
    for (const tx of transactions) {
      if (tx.isTransfer || tx.isExcluded) continue;
      if (!tx.date.startsWith(month)) continue;
      if (tx.amount >= 0 || tx.offsetCategory) continue;

      items.push({
        key: tx.id,
        transactionId: tx.id,
        date: tx.date,
        merchant: tx.merchantName || tx.name,
        normalizedMerchant: tx.normalizedMerchant,
        rawName: tx.name,
        accountName: tx.accountName,
        amount: Number(Math.abs(tx.amount).toFixed(2)),
        kind: "charge",
        itemKind: "income",
        group: classifyIncomeSourceBucket(tx),
        notes: tx.notes,
      });
    }
    items.sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date));
  } else {
    items = extractMonthSpendingItems(transactions, month);
  }

  const groupMap = new Map<string, { amount: number; count: number }>();
  let rawSum = 0;

  for (const item of items) {
    rawSum += item.amount;
    const prev = groupMap.get(item.group) ?? { amount: 0, count: 0 };
    prev.amount += item.amount;
    if (item.amount > 0) prev.count += 1;
    groupMap.set(item.group, prev);
  }

  const total = Number(Math.max(0, rawSum).toFixed(2));
  const denom = total > 0 ? total : 1;

  const groups: CashFlowBreakdownGroup[] = Array.from(groupMap.entries())
    .map(([label, rec]) => {
      const amount = Number(rec.amount.toFixed(2));
      return {
        label,
        amount,
        count: rec.count,
        percentage:
          total > 0 && amount > 0 ? Math.round((amount / denom) * 1000) / 10 : 0,
        color:
          kind === "income"
            ? INCOME_GROUP_COLORS[label] ?? "#64748b"
            : getCategoryColor(label, customCategories),
      };
    })
    .filter((g) => g.amount !== 0 || g.count > 0)
    .sort((a, b) => b.amount - a.amount || a.label.localeCompare(b.label));

  return {
    kind,
    month,
    total,
    itemCount: items.length,
    groups,
    items,
  };
}
