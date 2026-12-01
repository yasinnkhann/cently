import type { CategoryName, TransactionRecord } from "@/types/finance";

export interface TransactionFilterCriteria {
  scope: "month" | "all";
  selectedMonth: string;
  dateFrom?: string;
  dateTo?: string;
  minAmount?: number | null;
  maxAmount?: number | null;
  categoryFilter: CategoryName | "ALL";
  accountFilter: string;
  tagFilter: string;
  typeFilter: "all" | "expense" | "income" | "transfer";
  search: string;
}

/**
 * Pure client/test filter for the Transactions ledger supporting selected month vs custom date bounds
 * and absolute dollar amount ranges alongside category/split/offset, account, tag, type, and search.
 */
export function filterTransactions(
  transactions: TransactionRecord[],
  criteria: TransactionFilterCriteria
): TransactionRecord[] {
  const q = criteria.search.trim().toLowerCase();
  const dateFrom = criteria.dateFrom?.trim() || "";
  const dateTo = criteria.dateTo?.trim() || "";
  const hasExplicitDateRange = Boolean(dateFrom || dateTo);
  const minAmt =
    criteria.minAmount !== undefined &&
    criteria.minAmount !== null &&
    Number.isFinite(criteria.minAmount) &&
    criteria.minAmount >= 0
      ? criteria.minAmount
      : null;
  const maxAmt =
    criteria.maxAmount !== undefined &&
    criteria.maxAmount !== null &&
    Number.isFinite(criteria.maxAmount) &&
    criteria.maxAmount >= 0
      ? criteria.maxAmount
      : null;

  return transactions.filter((tx) => {
    if (hasExplicitDateRange) {
      if (dateFrom && tx.date < dateFrom) return false;
      if (dateTo && tx.date > dateTo) return false;
    } else if (criteria.scope === "month" && !tx.date.startsWith(criteria.selectedMonth)) {
      return false;
    }

    const absAmt = Math.abs(tx.amount);
    if (minAmt !== null && absAmt < minAmt) return false;
    if (maxAmt !== null && absAmt > maxAmt) return false;

    if (criteria.categoryFilter !== "ALL") {
      const matchesMain = tx.category === criteria.categoryFilter;
      const matchesOffset = tx.offsetCategory === criteria.categoryFilter;
      const matchesSplit =
        tx.splits?.some((s) => s.category === criteria.categoryFilter) ?? false;
      if (!matchesMain && !matchesOffset && !matchesSplit) return false;
    }

    if (criteria.accountFilter !== "ALL" && tx.accountId !== criteria.accountFilter) {
      return false;
    }
    if (criteria.tagFilter !== "ALL" && !(tx.tags ?? []).includes(criteria.tagFilter)) {
      return false;
    }
    if (
      criteria.typeFilter === "expense" &&
      (tx.amount <= 0 || tx.isTransfer || tx.isExcluded)
    ) {
      return false;
    }
    if (
      criteria.typeFilter === "income" &&
      (tx.amount >= 0 || tx.isTransfer || tx.isExcluded)
    ) {
      return false;
    }
    if (criteria.typeFilter === "transfer" && !tx.isTransfer && !tx.isExcluded) {
      return false;
    }

    if (q) {
      const splitCats = tx.splits?.map((s) => s.category).join(" ") ?? "";
      const tagStr = (tx.tags ?? []).map((t) => `#${t}`).join(" ");
      const hay =
        `${tx.name} ${tx.merchantName ?? ""} ${tx.category} ${tx.offsetCategory ?? ""} ${splitCats} ${tagStr} ${tx.accountName} ${tx.notes ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    return true;
  });
}

function addDaysIso(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + deltaDays));
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const dd = String(dt.getUTCDate()).padStart(2, "0");
  return `${yy}-${mm}-${dd}`;
}

export function getDatePresetRange(
  preset: "last_30" | "last_90" | "ytd" | "last_year",
  todayIso: string
): { dateFrom: string; dateTo: string } {
  const year = Number(todayIso.slice(0, 4)) || new Date().getUTCFullYear();
  switch (preset) {
    case "last_30":
      return { dateFrom: addDaysIso(todayIso, -29), dateTo: todayIso };
    case "last_90":
      return { dateFrom: addDaysIso(todayIso, -89), dateTo: todayIso };
    case "ytd":
      return { dateFrom: `${year}-01-01`, dateTo: todayIso };
    case "last_year":
      return { dateFrom: `${year - 1}-01-01`, dateTo: `${year - 1}-12-31` };
  }
}
