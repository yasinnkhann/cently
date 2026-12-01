import { getDb, getStorageMode } from "@/lib/db";
import { getAuthMode, isAuthEnabled } from "@/lib/auth";
import { getPlaidStatus, getPlaidWebhookUrl } from "@/lib/plaid";
import { detectRecurringStreams } from "@/lib/recurring";
import { getLocalIsoDate } from "@/lib/format";
import {
  CATEGORIES,
  getCategoryColor,
  type AccountLiabilityRecord,
  type AccountRecord,
  type AnnualReportSummary,
  type BudgetRecord,
  type CategoryBreakdown,
  type CategoryContributorItem,
  type CategoryName,
  type CategoryRule,
  type CustomCategoryRecord,
  type DailyPacePoint,
  type DashboardPayload,
  type FinancialGoalRecord,
  type GoalType,
  type InvestmentHoldingRecord,
  type ManualAssetKind,
  type ManualAssetRecord,
  type ManualAssetSubtype,
  type ManualRecurringRecord,
  type MerchantInsightRecord,
  type MonthlySummary,
  type NetWorthSnapshotRecord,
  type NetWorthSummary,
  type NotificationSettingsRecord,
  type PlaidItemRecord,
  type RecurringCadence,
  type RecurringStream,
  type SafeToSpendSummary,
  type SmartAlertRecord,
  type SystemStatusInfo,
  type TagSummaryRecord,
  type TransactionRecord,
  type TransactionSplitRecord,
} from "@/types/finance";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function parseTagsJson(raw: unknown): string[] {
  if (!raw || typeof raw !== "string") return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .map((t) => String(t).replace(/^#/, "").trim().toLowerCase())
          .filter((t) => t.length > 0 && t.length <= 32)
      )
    );
  } catch {
    return [];
  }
}

export function normalizeTagsList(tags: unknown): string[] {
  if (!Array.isArray(tags)) return [];
  return Array.from(
    new Set(
      tags
        .map((t) => String(t).replace(/^#/, "").trim().toLowerCase())
        .filter((t) => t.length > 0 && t.length <= 32)
    )
  ).slice(0, 12);
}

export function formatMonthLabel(ym: string): { label: string; shortLabel: string } {
  const [y, m] = ym.split("-").map(Number);
  const short = MONTH_SHORT[(m || 1) - 1] ?? "Jan";
  return { label: `${short} ${y}`, shortLabel: short };
}

export function getPreviousMonthKey(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 2, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getCurrentMonthKey(now = new Date()): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
}

export function getNextMonthKey(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m || 1, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

function buildContinuousMonths(earliestYm: string, latestYm: string, maxMonths = 12): string[] {
  const all: string[] = [];
  let cursor = earliestYm;
  let guard = 0;
  while (cursor <= latestYm && guard < 120) {
    all.push(cursor);
    cursor = getNextMonthKey(cursor);
    guard += 1;
  }
  return all.slice(-maxMonths);
}

function roundSuggestedBudget(rawAvg: number): number {
  if (rawAvg <= 0) return 0;
  if (rawAvg < 100) return Math.max(20, Math.ceil(rawAvg / 10) * 10);
  if (rawAvg < 500) return Math.ceil(rawAvg / 25) * 25;
  return Math.ceil(rawAvg / 50) * 50;
}

function addMonthsToDateIso(baseIso: string, months: number): string {
  const [y, m, d] = baseIso.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + months, 1));
  const maxDay = new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + 1, 0)).getUTCDate();
  const safeDay = Math.min(d || 1, maxDay);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(safeDay).padStart(2, "0")}`;
}

/**
 * Pure computation of monthly Gain/Loss, Savings Rate, Daily Pace,
 * Split-aware + Reimbursement-netted + Rollover-aware Category Breakdown, and Net Worth.
 */
export function computeAnalytics(input: {
  transactions: TransactionRecord[];
  accounts: AccountRecord[];
  budgets: BudgetRecord[];
  manualAssets?: ManualAssetRecord[];
  customCategories?: CustomCategoryRecord[];
  requestedMonth?: string | null;
  referenceDateIso?: string;
  now?: Date;
}): {
  selectedMonth: string;
  availableMonths: string[];
  currentMonth: MonthlySummary;
  previousMonth: MonthlySummary | null;
  monthlyHistory: MonthlySummary[];
  dailyPace: DailyPacePoint[];
  categoryBreakdown: CategoryBreakdown[];
  netWorth: NetWorthSummary;
} {
  const { transactions, accounts, budgets } = input;
  const manualAssets = input.manualAssets ?? [];
  const customCategories = input.customCategories ?? [];

  // 1. Aggregate every month present in transactions (with Reimbursement/Refund netting!)
  const monthMap = new Map<string, { income: number; spending: number; count: number }>();

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const ym = tx.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;

    const bucket = monthMap.get(ym) ?? { income: 0, spending: 0, count: 0 };
    if (tx.amount < 0) {
      if (tx.offsetCategory) {
        // Reimbursement / refund nets directly against spending rather than inflating income
        bucket.spending -= Math.abs(tx.amount);
      } else {
        bucket.income += Math.abs(tx.amount);
      }
    } else if (tx.amount > 0) {
      bucket.spending += tx.amount;
    }
    bucket.count += 1;
    monthMap.set(ym, bucket);
  }

  let todayYm: string;
  let refDay: number;
  if (input.referenceDateIso && /^\d{4}-\d{2}-\d{2}$/.test(input.referenceDateIso)) {
    todayYm = input.referenceDateIso.slice(0, 7);
    refDay = Number(input.referenceDateIso.slice(8, 10));
  } else {
    const now = input.now ?? new Date();
    todayYm = getCurrentMonthKey(now);
    refDay = now.getDate();
  }

  if (!monthMap.has(todayYm) && transactions.length === 0) {
    monthMap.set(todayYm, { income: 0, spending: 0, count: 0 });
  }

  const rawMonthsAsc = Array.from(monthMap.keys()).sort((a, b) => a.localeCompare(b));
  const recentMonths =
    rawMonthsAsc.length > 0
      ? buildContinuousMonths(rawMonthsAsc[0], rawMonthsAsc[rawMonthsAsc.length - 1], 12)
      : [todayYm];

  const availableSet = new Set<string>([...rawMonthsAsc, ...recentMonths]);
  const availableMonths = Array.from(availableSet).sort((a, b) => b.localeCompare(a));
  const selectedMonth =
    input.requestedMonth && availableSet.has(input.requestedMonth)
      ? input.requestedMonth
      : availableMonths[0] ?? todayYm;

  const buildSummary = (ym: string): MonthlySummary => {
    const b = monthMap.get(ym) ?? { income: 0, spending: 0, count: 0 };
    const income = Number(b.income.toFixed(2));
    const spending = Number(Math.max(0, b.spending).toFixed(2));
    const net = Number((income - spending).toFixed(2));
    const savingsRate = income > 0 ? Number((((income - spending) / income) * 100).toFixed(1)) : 0;
    const { label, shortLabel } = formatMonthLabel(ym);
    return {
      month: ym,
      label,
      shortLabel,
      income,
      spending,
      net,
      savingsRate,
      transactionCount: b.count,
    };
  };

  const currentMonth = buildSummary(selectedMonth);
  const prevKey = getPreviousMonthKey(selectedMonth);
  const previousMonth = monthMap.has(prevKey) ? buildSummary(prevKey) : null;
  const monthlyHistory = recentMonths.map(buildSummary);

  // 2. Daily Cumulative Spending Pace (netted for reimbursements!)
  const currentDaily = new Array<number>(32).fill(0);
  const prevDaily = new Array<number>(32).fill(0);
  let maxCurrentTxDay = 0;

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const isNetExpense = tx.amount > 0;
    const isReimbursement = tx.amount < 0 && Boolean(tx.offsetCategory);
    if (!isNetExpense && !isReimbursement) continue;

    const ym = tx.date.slice(0, 7);
    const day = Number(tx.date.slice(8, 10));
    if (day < 1 || day > 31) continue;

    const signedSpendDelta = isNetExpense ? tx.amount : -Math.abs(tx.amount);
    if (ym === selectedMonth) {
      currentDaily[day] += signedSpendDelta;
      if (day > maxCurrentTxDay) maxCurrentTxDay = day;
    } else if (ym === prevKey) {
      prevDaily[day] += signedSpendDelta;
    }
  }

  const isOngoingCalendarMonth = selectedMonth === todayYm;
  const [selY, selM] = selectedMonth.split("-").map(Number);
  const daysInSelectedMonth = new Date(Date.UTC(selY, selM, 0)).getUTCDate();
  const cutoffDay = isOngoingCalendarMonth
    ? Math.min(daysInSelectedMonth, Math.max(refDay, maxCurrentTxDay))
    : daysInSelectedMonth;

  const dailyPace: DailyPacePoint[] = [];
  let runningCurr = 0;
  let runningPrev = 0;
  for (let d = 1; d <= daysInSelectedMonth; d++) {
    runningPrev += prevDaily[d];
    const clampedPrev = Number(Math.max(0, runningPrev).toFixed(2));
    if (d <= cutoffDay) {
      runningCurr += currentDaily[d];
      dailyPace.push({
        day: d,
        currentCumulative: Number(Math.max(0, runningCurr).toFixed(2)),
        previousCumulative: clampedPrev,
      });
    } else {
      dailyPace.push({
        day: d,
        currentCumulative: null,
        previousCumulative: clampedPrev,
      });
    }
  }

  // 3. Split-aware + Reimbursement-netted + Rollover-aware Category Breakdown
  const budgetMap = new Map<CategoryName, BudgetRecord>();
  for (const b of budgets) {
    budgetMap.set(b.category, b);
  }

  const trailing3Months = new Set<string>([
    selectedMonth,
    prevKey,
    getPreviousMonthKey(prevKey),
  ]);
  const trailingMonthsWithSpend = new Set<string>();
  const trailingCatSum = new Map<CategoryName, number>();

  const catTotals = new Map<CategoryName, { spent: number; prevSpent: number; count: number }>();

  const applyCategoryDelta = (ym: string, cat: CategoryName, delta: number, incrementCount: boolean) => {
    if (delta === 0) return;
    if (trailing3Months.has(ym)) {
      if (delta > 0) trailingMonthsWithSpend.add(ym);
      trailingCatSum.set(cat, (trailingCatSum.get(cat) ?? 0) + delta);
    }
    if (ym !== selectedMonth && ym !== prevKey) return;
    const rec = catTotals.get(cat) ?? { spent: 0, prevSpent: 0, count: 0 };
    if (ym === selectedMonth) {
      rec.spent += delta;
      if (incrementCount) rec.count += 1;
    } else {
      rec.prevSpent += delta;
    }
    catTotals.set(cat, rec);
  };

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const ym = tx.date.slice(0, 7);

    if (tx.amount < 0 && tx.offsetCategory) {
      applyCategoryDelta(ym, tx.offsetCategory, -Math.abs(tx.amount), false);
      continue;
    }
    if (tx.amount <= 0) continue;

    if (tx.splits && tx.splits.length > 0) {
      for (const split of tx.splits) {
        applyCategoryDelta(ym, split.category, Math.abs(split.amount), true);
      }
    } else {
      const cat = (tx.userCategory ?? tx.category) as CategoryName;
      applyCategoryDelta(ym, cat, tx.amount, true);
    }
  }

  for (const [cat] of budgetMap) {
    if (!catTotals.has(cat)) {
      catTotals.set(cat, { spent: 0, prevSpent: 0, count: 0 });
    }
  }

  const trailingMonthDivisor = Math.max(1, trailingMonthsWithSpend.size);
  const totalSpent = currentMonth.spending;

  const categoryBreakdown: CategoryBreakdown[] = Array.from(catTotals.entries())
    .map(([category, data]) => {
      const clampedSpent = Number(Math.max(0, data.spent).toFixed(2));
      const clampedPrev = Number(Math.max(0, data.prevSpent).toFixed(2));
      const budget = budgetMap.get(category) ?? null;
      const budgetLimit = budget ? budget.monthlyLimit : null;
      const rolloverEnabled = Boolean(budget?.rollover);
      const rolloverAmount =
        rolloverEnabled && budgetLimit !== null && previousMonth !== null
          ? Number(Math.max(0, budgetLimit - clampedPrev).toFixed(2))
          : 0;
      const effectiveBudgetLimit =
        budgetLimit !== null ? Number((budgetLimit + rolloverAmount).toFixed(2)) : null;

      const avg3 = Math.max(0, trailingCatSum.get(category) ?? 0) / trailingMonthDivisor;
      const suggestedLimit = avg3 >= 10 ? roundSuggestedBudget(avg3) : null;

      return {
        category,
        spent: clampedSpent,
        previousSpent: clampedPrev,
        pctOfSpending: totalSpent > 0 ? Number(((clampedSpent / totalSpent) * 100).toFixed(1)) : 0,
        budgetLimit,
        rolloverEnabled,
        rolloverAmount,
        effectiveBudgetLimit,
        suggestedLimit,
        transactionCount: data.count,
        color: getCategoryColor(category, customCategories),
      };
    })
    .filter((c) => c.spent > 0 || c.budgetLimit !== null)
    .sort((a, b) => b.spent - a.spent);

  // 4. Net Worth Breakdown across visible accounts + manual assets & liabilities
  let liquidCash = 0;
  let investments = 0;
  let creditDebt = 0;
  let loans = 0;
  let manualAssetTotal = 0;
  let manualLiabilityTotal = 0;

  for (const acc of accounts) {
    if (acc.hidden) continue;
    if (acc.type === "depository") liquidCash += acc.currentBalance;
    else if (acc.type === "investment") investments += acc.currentBalance;
    else if (acc.type === "credit") creditDebt += Math.abs(acc.currentBalance);
    else if (acc.type === "loan") loans += Math.abs(acc.currentBalance);
  }

  for (const m of manualAssets) {
    if (m.kind === "asset") manualAssetTotal += Math.max(0, m.balance);
    else manualLiabilityTotal += Math.max(0, m.balance);
  }

  const totalAssets = Number((liquidCash + investments + manualAssetTotal).toFixed(2));
  const totalLiabilities = Number((creditDebt + loans + manualLiabilityTotal).toFixed(2));
  const netWorth: NetWorthSummary = {
    liquidCash: Number(liquidCash.toFixed(2)),
    investments: Number(investments.toFixed(2)),
    manualAssets: Number(manualAssetTotal.toFixed(2)),
    creditDebt: Number(creditDebt.toFixed(2)),
    loans: Number(loans.toFixed(2)),
    manualLiabilities: Number(manualLiabilityTotal.toFixed(2)),
    totalAssets,
    totalLiabilities,
    netWorth: Number((totalAssets - totalLiabilities).toFixed(2)),
  };

  return {
    selectedMonth,
    availableMonths,
    currentMonth,
    previousMonth,
    monthlyHistory,
    dailyPace,
    categoryBreakdown,
    netWorth,
  };
}

/**
 * Computes spending totals per custom `#tag` across transactions (netting reimbursements).
 */
export function computeTagSummaries(
  transactions: TransactionRecord[],
  yearFilter?: string
): TagSummaryRecord[] {
  const map = new Map<string, { spent: number; count: number }>();

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    if (yearFilter && !tx.date.startsWith(yearFilter)) continue;
    if (!tx.tags || tx.tags.length === 0) continue;

    const delta =
      tx.amount > 0
        ? tx.amount
        : tx.offsetCategory
          ? -Math.abs(tx.amount)
          : 0;

    for (const tag of tx.tags) {
      const cur = map.get(tag) ?? { spent: 0, count: 0 };
      cur.spent += delta;
      cur.count += 1;
      map.set(tag, cur);
    }
  }

  return Array.from(map.entries())
    .map(([tag, v]) => ({
      tag,
      totalSpent: Number(Math.max(0, v.spent).toFixed(2)),
      transactionCount: v.count,
    }))
    .sort((a, b) => b.totalSpent - a.totalSpent || b.transactionCount - a.transactionCount);
}

/**
 * Computes lifetime per-merchant spend analytics for clickable merchant drill-downs.
 */
export function computeMerchantInsights(
  transactions: TransactionRecord[]
): MerchantInsightRecord[] {
  const map = new Map<
    string,
    {
      merchantName: string;
      category: CategoryName;
      totalSpent: number;
      count: number;
      firstDate: string;
      lastDate: string;
      monthly: Map<string, number>;
    }
  >();

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded || tx.amount <= 0) continue;
    const key = tx.normalizedMerchant || "unknown";
    const ym = tx.date.slice(0, 7);
    const cur = map.get(key) ?? {
      merchantName: tx.merchantName || tx.name,
      category: (tx.userCategory ?? tx.category) as CategoryName,
      totalSpent: 0,
      count: 0,
      firstDate: tx.date,
      lastDate: tx.date,
      monthly: new Map<string, number>(),
    };

    cur.totalSpent += tx.amount;
    cur.count += 1;
    if (tx.date < cur.firstDate) cur.firstDate = tx.date;
    if (tx.date > cur.lastDate) {
      cur.lastDate = tx.date;
      cur.merchantName = tx.merchantName || tx.name;
      cur.category = (tx.userCategory ?? tx.category) as CategoryName;
    }
    cur.monthly.set(ym, (cur.monthly.get(ym) ?? 0) + tx.amount);
    map.set(key, cur);
  }

  return Array.from(map.entries())
    .map(([merchantKey, v]) => ({
      merchantKey,
      merchantName: v.merchantName,
      category: v.category,
      totalSpent: Number(v.totalSpent.toFixed(2)),
      transactionCount: v.count,
      averageAmount: Number((v.totalSpent / Math.max(1, v.count)).toFixed(2)),
      firstDate: v.firstDate,
      lastDate: v.lastDate,
      monthlySeries: Array.from(v.monthly.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([month, spent]) => ({ month, spent: Number(spent.toFixed(2)) })),
    }))
    .sort((a, b) => b.totalSpent - a.totalSpent)
    .slice(0, 60);
}

/**
 * Computes Annual / Year-to-Date financial reports across all years present in transaction history.
 */
export function computeAnnualReports(
  transactions: TransactionRecord[],
  customCategories: CustomCategoryRecord[] = []
): AnnualReportSummary[] {
  const yearsSet = new Set<string>();
  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const y = tx.date.slice(0, 4);
    if (/^\d{4}$/.test(y)) yearsSet.add(y);
  }

  const years = Array.from(yearsSet).sort((a, b) => b.localeCompare(a));

  return years.map((year) => {
    let totalIncome = 0;
    let totalSpending = 0;
    const monthBuckets = new Map<string, { income: number; spending: number }>();
    const catTotals = new Map<CategoryName, number>();
    const merchTotals = new Map<
      string,
      { name: string; category: CategoryName; spent: number; count: number }
    >();

    for (const tx of transactions) {
      if (tx.isTransfer || tx.isExcluded) continue;
      if (!tx.date.startsWith(`${year}-`)) continue;

      const ym = tx.date.slice(0, 7);
      const mb = monthBuckets.get(ym) ?? { income: 0, spending: 0 };

      if (tx.amount < 0) {
        if (tx.offsetCategory) {
          totalSpending -= Math.abs(tx.amount);
          mb.spending -= Math.abs(tx.amount);
          catTotals.set(
            tx.offsetCategory,
            (catTotals.get(tx.offsetCategory) ?? 0) - Math.abs(tx.amount)
          );
        } else {
          totalIncome += Math.abs(tx.amount);
          mb.income += Math.abs(tx.amount);
        }
      } else if (tx.amount > 0) {
        totalSpending += tx.amount;
        mb.spending += tx.amount;

        if (tx.splits && tx.splits.length > 0) {
          for (const s of tx.splits) {
            catTotals.set(s.category, (catTotals.get(s.category) ?? 0) + Math.abs(s.amount));
          }
        } else {
          const cat = (tx.userCategory ?? tx.category) as CategoryName;
          catTotals.set(cat, (catTotals.get(cat) ?? 0) + tx.amount);
        }

        const mk = tx.normalizedMerchant || "unknown";
        const mrec = merchTotals.get(mk) ?? {
          name: tx.merchantName || tx.name,
          category: (tx.userCategory ?? tx.category) as CategoryName,
          spent: 0,
          count: 0,
        };
        mrec.spent += tx.amount;
        mrec.count += 1;
        merchTotals.set(mk, mrec);
      }

      monthBuckets.set(ym, mb);
    }

    const clampedSpend = Number(Math.max(0, totalSpending).toFixed(2));
    const roundedInc = Number(totalIncome.toFixed(2));
    const netSaved = Number((roundedInc - clampedSpend).toFixed(2));
    const savingsRate =
      roundedInc > 0 ? Number((((roundedInc - clampedSpend) / roundedInc) * 100).toFixed(1)) : 0;
    const monthsActive = Math.max(1, monthBuckets.size);
    const avgMonthlySpend = Number((clampedSpend / monthsActive).toFixed(2));

    let bestSavingsMonth: { label: string; net: number } | null = null;
    let highestSpendMonth: { label: string; spending: number } | null = null;

    for (const [ym, b] of monthBuckets) {
      const mSpend = Math.max(0, b.spending);
      const mNet = Number((b.income - mSpend).toFixed(2));
      const { label } = formatMonthLabel(ym);
      if (!bestSavingsMonth || mNet > bestSavingsMonth.net) {
        bestSavingsMonth = { label, net: mNet };
      }
      if (!highestSpendMonth || mSpend > highestSpendMonth.spending) {
        highestSpendMonth = { label, spending: Number(mSpend.toFixed(2)) };
      }
    }

    const categoryTotals = Array.from(catTotals.entries())
      .map(([category, raw]) => {
        const spent = Number(Math.max(0, raw).toFixed(2));
        return {
          category,
          spent,
          monthlyAvg: Number((spent / monthsActive).toFixed(2)),
          pct: clampedSpend > 0 ? Number(((spent / clampedSpend) * 100).toFixed(1)) : 0,
          color: getCategoryColor(category, customCategories),
        };
      })
      .filter((c) => c.spent > 0)
      .sort((a, b) => b.spent - a.spent);

    const topMerchants = Array.from(merchTotals.entries())
      .map(([merchantKey, m]) => ({
        merchantKey,
        merchantName: m.name,
        category: m.category,
        spent: Number(m.spent.toFixed(2)),
        count: m.count,
        avgTicket: Number((m.spent / Math.max(1, m.count)).toFixed(2)),
        pct: clampedSpend > 0 ? Number(((m.spent / clampedSpend) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.spent - a.spent)
      .slice(0, 15);

    const topTags = computeTagSummaries(transactions, `${year}-`).slice(0, 10);

    return {
      year,
      totalIncome: roundedInc,
      totalSpending: clampedSpend,
      netSaved,
      savingsRate,
      avgMonthlySpend,
      monthsActive,
      bestSavingsMonth,
      highestSpendMonth,
      categoryTotals,
      topMerchants,
      topTags,
    };
  });
}

/**
 * Computes Rocket Money-style "Safe to Spend":
 * Liquid Cash minus Credit Card Balances, Upcoming Bills (next 30 days), and Monthly Goal Savings.
 */
export function computeSafeToSpend(input: {
  netWorth: NetWorthSummary;
  upcomingBills: RecurringStream[];
  categoryBreakdown: CategoryBreakdown[];
  goals: FinancialGoalRecord[];
}): SafeToSpendSummary {
  const upcomingBills30d = Number(
    input.upcomingBills.reduce((sum, b) => sum + b.lastAmount, 0).toFixed(2)
  );
  const monthlyGoalSavings = Number(
    input.goals
      .filter((g) => g.remainingAmount > 0 && g.monthlyContribution > 0)
      .reduce((sum, g) => sum + g.monthlyContribution, 0)
      .toFixed(2)
  );
  const remainingBudgets = Number(
    input.categoryBreakdown
      .reduce((sum, c) => {
        const limit = c.effectiveBudgetLimit ?? c.budgetLimit;
        if (limit === null) return sum;
        return sum + Math.max(0, limit - c.spent);
      }, 0)
      .toFixed(2)
  );

  const safeToSpend = Number(
    (
      input.netWorth.liquidCash -
      input.netWorth.creditDebt -
      upcomingBills30d -
      monthlyGoalSavings
    ).toFixed(2)
  );

  return {
    liquidCash: input.netWorth.liquidCash,
    creditCardDebt: input.netWorth.creditDebt,
    upcomingBills30d,
    monthlyGoalSavings,
    remainingBudgets,
    safeToSpend,
  };
}

export function computeGoalsProgress(
  rawGoals: Array<{
    id: string;
    name: string;
    type: GoalType;
    targetAmount: number;
    currentAmount: number;
    monthlyContribution: number;
    targetDate: string | null;
    linkedAccountId: string | null;
    color: string;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>,
  accounts: AccountRecord[],
  todayIso: string
): FinancialGoalRecord[] {
  const accMap = new Map(accounts.map((a) => [a.id, a]));

  return rawGoals.map((g) => {
    const linked = g.linkedAccountId ? accMap.get(g.linkedAccountId) ?? null : null;
    let effectiveCurrent = g.currentAmount;

    if (linked) {
      if (g.type === "savings") {
        effectiveCurrent = Math.max(0, linked.currentBalance);
      } else {
        effectiveCurrent = Math.max(0, g.targetAmount - Math.abs(linked.currentBalance));
      }
    }

    const remainingAmount = Number(Math.max(0, g.targetAmount - effectiveCurrent).toFixed(2));
    const progressPct =
      g.targetAmount > 0
        ? Number(Math.min(100, (effectiveCurrent / g.targetAmount) * 100).toFixed(1))
        : 0;

    let monthsToGoal: number | null = null;
    let projectedDate: string | null = null;
    let onTrack: boolean | null = null;

    if (remainingAmount <= 0.01) {
      monthsToGoal = 0;
      projectedDate = todayIso;
      onTrack = true;
    } else if (g.monthlyContribution > 0) {
      monthsToGoal = Math.ceil(remainingAmount / g.monthlyContribution);
      projectedDate = addMonthsToDateIso(todayIso, monthsToGoal);
      if (g.targetDate) {
        onTrack = projectedDate <= g.targetDate;
      }
    }

    return {
      ...g,
      effectiveCurrentAmount: Number(effectiveCurrent.toFixed(2)),
      linkedAccountName: linked ? linked.name : null,
      progressPct,
      remainingAmount,
      monthsToGoal,
      projectedDate,
      onTrack,
    };
  });
}

export function buildNetWorthHistory(input: {
  snapshots: NetWorthSnapshotRecord[];
  currentNetWorth: NetWorthSummary;
  monthlyHistory: MonthlySummary[];
  todayIso: string;
}): NetWorthSnapshotRecord[] {
  const { snapshots, currentNetWorth, monthlyHistory, todayIso } = input;
  const hasAnyBalance =
    currentNetWorth.totalAssets > 0 || currentNetWorth.totalLiabilities > 0;

  if (snapshots.length >= 2) {
    return snapshots.slice(-90);
  }

  if (!hasAnyBalance) {
    return snapshots;
  }

  const todayPoint: NetWorthSnapshotRecord = {
    date: todayIso,
    ...currentNetWorth,
    isEstimated: false,
  };

  const monthsWithData = monthlyHistory.filter((m) => m.transactionCount > 0);
  if (monthsWithData.length < 2) {
    return snapshots.length === 1 ? snapshots : [todayPoint];
  }

  const estimated: NetWorthSnapshotRecord[] = [todayPoint];
  let runningNetWorth = currentNetWorth.netWorth;
  let runningAssets = currentNetWorth.totalAssets;

  const historyDesc = [...monthlyHistory].reverse();
  for (let i = 0; i < Math.min(6, historyDesc.length - 1); i++) {
    const monthFlow = historyDesc[i];
    const priorMonth = historyDesc[i + 1];
    runningNetWorth = Number((runningNetWorth - monthFlow.net).toFixed(2));
    runningAssets = Number(Math.max(0, runningAssets - monthFlow.net).toFixed(2));
    const [py, pm] = priorMonth.month.split("-").map(Number);
    const lastDay = new Date(Date.UTC(py, pm, 0)).getUTCDate();
    const dateStr = `${priorMonth.month}-${String(lastDay).padStart(2, "0")}`;
    if (dateStr < todayIso) {
      estimated.push({
        date: dateStr,
        liquidCash: Math.max(0, runningAssets - currentNetWorth.investments - currentNetWorth.manualAssets),
        investments: currentNetWorth.investments,
        manualAssets: currentNetWorth.manualAssets,
        creditDebt: currentNetWorth.creditDebt,
        loans: currentNetWorth.loans,
        manualLiabilities: currentNetWorth.manualLiabilities,
        totalAssets: runningAssets,
        totalLiabilities: currentNetWorth.totalLiabilities,
        netWorth: runningNetWorth,
        isEstimated: true,
      });
    }
  }

  return estimated.sort((a, b) => a.date.localeCompare(b.date));
}

export function computeSmartAlerts(input: {
  transactions: TransactionRecord[];
  selectedMonth: string;
  categoryBreakdown: CategoryBreakdown[];
  upcomingBills: RecurringStream[];
  priceHikes: RecurringStream[];
  safeToSpend: SafeToSpendSummary;
  hasAccounts: boolean;
  largeTxThreshold?: number;
}): SmartAlertRecord[] {
  const alerts: SmartAlertRecord[] = [];

  for (const hike of input.priceHikes.slice(0, 2)) {
    alerts.push({
      id: `hike-${hike.merchantKey}`,
      severity: "warning",
      kind: "price_hike",
      title: `${hike.merchantName} increased by +$${hike.priceChangeAmount.toFixed(2)}`,
      detail: `Now $${hike.lastAmount.toFixed(2)}/${hike.cadence === "monthly" ? "mo" : hike.cadence} (+${hike.priceChangePct}%).`,
      targetTab: "recurring",
      targetMerchantKey: hike.merchantKey,
    });
  }

  for (const cat of input.categoryBreakdown) {
    const limit = cat.effectiveBudgetLimit ?? cat.budgetLimit;
    if (!limit || limit <= 0) continue;
    const pct = (cat.spent / limit) * 100;
    if (cat.spent > limit) {
      alerts.push({
        id: `over-${cat.category}`,
        severity: "danger",
        kind: "over_budget",
        title: `${cat.category} is over budget by $${Math.round(cat.spent - limit)}`,
        detail: `Spent $${Math.round(cat.spent)} of $${Math.round(limit)} limit.`,
        targetTab: "budgets",
        targetCategory: cat.category,
      });
    } else if (pct >= 85) {
      alerts.push({
        id: `warn-${cat.category}`,
        severity: "warning",
        kind: "budget_warn",
        title: `${cat.category} is at ${Math.round(pct)}% of budget`,
        detail: `$${Math.round(limit - cat.spent)} remaining for the month.`,
        targetTab: "budgets",
        targetCategory: cat.category,
      });
    }
  }

  const soonBills = input.upcomingBills.filter((b) => b.daysUntilNext >= 0 && b.daysUntilNext <= 3);
  if (soonBills.length > 0) {
    const totalSoon = soonBills.reduce((s, b) => s + b.lastAmount, 0);
    alerts.push({
      id: "bills-due-soon",
      severity: "info",
      kind: "bill_due",
      title: `${soonBills.length} bill${soonBills.length === 1 ? "" : "s"} due within 3 days ($${Math.round(totalSoon)})`,
      detail: soonBills.map((b) => b.merchantName).slice(0, 3).join(", "),
      targetTab: "recurring",
    });
  }

  const POOLED_P2P = new Set(["apple cash", "apple cash sent", "venmo", "cash app", "paypal"]);
  const monthExpenses = input.transactions
    .filter((t) => t.date.startsWith(input.selectedMonth) && !t.isTransfer && !t.isExcluded && t.amount >= 5)
    .sort((a, b) => a.date.localeCompare(b.date));

  const seenDup = new Set<string>();
  for (let i = 0; i < monthExpenses.length; i++) {
    const a = monthExpenses[i];
    if (POOLED_P2P.has(a.normalizedMerchant)) continue;
    for (let j = i + 1; j < monthExpenses.length; j++) {
      const b = monthExpenses[j];
      const dayDiff = Math.abs(Number(b.date.slice(8, 10)) - Number(a.date.slice(8, 10)));
      if (dayDiff > 2) break;
      if (
        a.normalizedMerchant === b.normalizedMerchant &&
        Math.abs(a.amount - b.amount) < 0.01 &&
        !seenDup.has(a.normalizedMerchant)
      ) {
        seenDup.add(a.normalizedMerchant);
        alerts.push({
          id: `dup-${a.id}`,
          severity: "warning",
          kind: "duplicate",
          title: `Possible duplicate charge: ${a.merchantName || a.name}`,
          detail: `Two identical $${a.amount.toFixed(2)} charges on ${a.date} and ${b.date}.`,
          targetTab: "transactions",
          targetSearch: a.merchantName || a.name,
        });
      }
    }
  }

  // Unusually large single discretionary charge
  const threshold = input.largeTxThreshold ?? 500;
  const largeDiscretionary = monthExpenses.find(
    (t) =>
      t.amount >= threshold &&
      t.category !== "Housing" &&
      t.category !== "Loans & Debt" &&
      t.category !== "P2P & Sent" &&
      t.category !== "Utilities"
  );
  if (largeDiscretionary) {
    alerts.push({
      id: `large-${largeDiscretionary.id}`,
      severity: "info",
      kind: "large_tx",
      title: `Large expense: ${largeDiscretionary.merchantName || largeDiscretionary.name} ($${Math.round(largeDiscretionary.amount)})`,
      detail: `${largeDiscretionary.category} charge on ${largeDiscretionary.date}.`,
      targetTab: "transactions",
      targetTxId: largeDiscretionary.id,
    });
  }

  if (input.hasAccounts && input.safeToSpend.safeToSpend < 0) {
    alerts.push({
      id: "low-safe-to-spend",
      severity: "danger",
      kind: "low_safe_to_spend",
      title: `Safe to Spend is negative (-$${Math.abs(Math.round(input.safeToSpend.safeToSpend))})`,
      detail: "Credit card balances, upcoming bills, and goal contributions exceed liquid cash.",
      targetTab: "accounts",
    });
  }

  return alerts.slice(0, 6);
}

export async function recordNetWorthSnapshot(netWorth: NetWorthSummary, dateIso = getLocalIsoDate()): Promise<void> {
  if (netWorth.totalAssets === 0 && netWorth.totalLiabilities === 0) return;
  const db = await getDb();
  await db.execute({
    sql: `
      INSERT INTO net_worth_snapshots (
        date, liquid_cash, investments, manual_assets, credit_debt, loans,
        manual_liabilities, total_assets, total_liabilities, net_worth, created_at
      )
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(date) DO UPDATE SET
        liquid_cash = excluded.liquid_cash,
        investments = excluded.investments,
        manual_assets = excluded.manual_assets,
        credit_debt = excluded.credit_debt,
        loans = excluded.loans,
        manual_liabilities = excluded.manual_liabilities,
        total_assets = excluded.total_assets,
        total_liabilities = excluded.total_liabilities,
        net_worth = excluded.net_worth
    `,
    args: [
      dateIso,
      netWorth.liquidCash,
      netWorth.investments,
      netWorth.manualAssets,
      netWorth.creditDebt,
      netWorth.loans,
      netWorth.manualLiabilities,
      netWorth.totalAssets,
      netWorth.totalLiabilities,
      netWorth.netWorth,
      Date.now(),
    ],
  });
}

export async function loadDashboardPayload(requestedMonth?: string | null): Promise<DashboardPayload> {
  const db = await getDb();

  const [
    itemsRes,
    accountsRes,
    txRes,
    budgetsRes,
    rulesRes,
    overridesRes,
    customCatsRes,
    splitsRes,
    manualAssetsRes,
    snapshotsRes,
    manualRecRes,
    goalsRes,
    holdingsRes,
    liabilitiesRes,
    notifRes,
    schedRes,
  ] = await Promise.all([
    db.execute(`
      SELECT id, item_id, institution_id, institution_name, status, error_message, is_demo, last_synced_at, created_at
      FROM plaid_items
      ORDER BY created_at DESC
    `),
    db.execute(`
      SELECT a.id, a.item_id, p.institution_name, a.plaid_account_id, a.name, a.official_name,
             a.mask, a.type, a.subtype, a.current_balance, a.available_balance, a.limit_amount,
             a.iso_currency_code, a.hidden, a.updated_at
      FROM accounts a
      JOIN plaid_items p ON p.id = a.item_id
      ORDER BY a.type ASC, a.current_balance DESC
    `),
    db.execute(`
      SELECT t.id, t.account_id, a.name AS account_name, a.mask AS account_mask,
             p.institution_name, t.plaid_transaction_id, t.date, t.authorized_date,
             t.name, t.merchant_name, t.normalized_merchant, t.amount, t.iso_currency_code,
             t.category, t.plaid_primary_category, t.plaid_detailed_category,
             t.pending, t.is_transfer, t.is_excluded, t.user_category, t.offset_category,
             t.tags, t.notes, t.source
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN plaid_items p ON p.id = a.item_id
      ORDER BY t.date DESC, t.created_at DESC
    `),
    db.execute("SELECT category, monthly_limit, rollover, updated_at FROM budgets ORDER BY category ASC"),
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"),
    db.execute("SELECT merchant_key, status, custom_name FROM recurring_overrides"),
    db.execute("SELECT name, color, created_at FROM custom_categories ORDER BY name ASC"),
    db.execute("SELECT id, transaction_id, category, amount, notes FROM transaction_splits ORDER BY created_at ASC"),
    db.execute("SELECT id, name, kind, subtype, balance, notes, updated_at FROM manual_assets ORDER BY kind ASC, balance DESC"),
    db.execute(`
      SELECT date, liquid_cash, investments, manual_assets, credit_debt, loans,
             manual_liabilities, total_assets, total_liabilities, net_worth
      FROM net_worth_snapshots
      ORDER BY date ASC
    `),
    db.execute(`
      SELECT id, merchant_key, name, category, direction, amount, cadence, next_due_date,
             account_name, cancel_url, status, notes, created_at, updated_at
      FROM manual_recurring
      ORDER BY amount DESC
    `),
    db.execute(`
      SELECT id, name, type, target_amount, current_amount, monthly_contribution,
             target_date, linked_account_id, color, notes, created_at, updated_at
      FROM financial_goals
      ORDER BY created_at DESC
    `),
    db.execute(`
      SELECT h.id, h.account_id, a.name AS account_name, h.security_id, h.ticker, h.name,
             h.type, h.quantity, h.price, h.value, h.cost_basis, h.iso_currency_code, h.updated_at
      FROM investment_holdings h
      JOIN accounts a ON a.id = h.account_id
      ORDER BY h.value DESC
    `),
    db.execute(`
      SELECT account_id, kind, apr, minimum_payment, next_due_date,
             last_statement_balance, origination_principal, updated_at
      FROM account_liabilities
    `),
    db.execute(`
      SELECT webhook_url, email_to, notify_price_hikes, notify_bills_due,
             notify_over_budget, notify_large_tx, large_tx_threshold, updated_at
      FROM notification_settings WHERE id = 'default'
    `),
    db.execute(`
      SELECT ran_at FROM schedule_runs ORDER BY ran_at DESC LIMIT 1
    `),
  ]);

  const items: PlaidItemRecord[] = itemsRes.rows.map((r) => ({
    id: String(r.id),
    itemId: String(r.item_id),
    institutionId: r.institution_id ? String(r.institution_id) : null,
    institutionName: String(r.institution_name),
    status: String(r.status) as PlaidItemRecord["status"],
    errorMessage: r.error_message ? String(r.error_message) : null,
    isDemo: Number(r.is_demo) === 1,
    lastSyncedAt: r.last_synced_at ? Number(r.last_synced_at) : null,
    createdAt: Number(r.created_at),
  }));

  const accounts: AccountRecord[] = accountsRes.rows.map((r) => ({
    id: String(r.id),
    itemId: String(r.item_id),
    institutionName: String(r.institution_name),
    plaidAccountId: r.plaid_account_id ? String(r.plaid_account_id) : null,
    name: String(r.name),
    officialName: r.official_name ? String(r.official_name) : null,
    mask: r.mask ? String(r.mask) : null,
    type: String(r.type) as AccountRecord["type"],
    subtype: r.subtype ? String(r.subtype) : null,
    currentBalance: Number(r.current_balance),
    availableBalance: r.available_balance !== null ? Number(r.available_balance) : null,
    limitAmount: r.limit_amount !== null ? Number(r.limit_amount) : null,
    isoCurrencyCode: String(r.iso_currency_code),
    hidden: Number(r.hidden) === 1,
    updatedAt: Number(r.updated_at),
  }));

  const splitsByTx = new Map<string, TransactionSplitRecord[]>();
  for (const r of splitsRes.rows) {
    const txId = String(r.transaction_id);
    const list = splitsByTx.get(txId) ?? [];
    list.push({
      id: String(r.id),
      transactionId: txId,
      category: String(r.category),
      amount: Number(r.amount),
      notes: r.notes ? String(r.notes) : null,
    });
    splitsByTx.set(txId, list);
  }

  const transactions: TransactionRecord[] = txRes.rows.map((r) => {
    const id = String(r.id);
    const splits = splitsByTx.get(id);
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
    };
  });

  const budgets: BudgetRecord[] = budgetsRes.rows.map((r) => ({
    category: String(r.category),
    monthlyLimit: Number(r.monthly_limit),
    rollover: Number(r.rollover) === 1,
    updatedAt: Number(r.updated_at),
  }));

  const rules: CategoryRule[] = rulesRes.rows.map((r) => ({
    id: String(r.id),
    pattern: String(r.pattern),
    category: String(r.category),
    isTransfer: Number(r.is_transfer) === 1,
    createdAt: Number(r.created_at),
  }));

  const customCategories: CustomCategoryRecord[] = customCatsRes.rows.map((r) => ({
    name: String(r.name),
    color: String(r.color),
    createdAt: Number(r.created_at),
  }));

  const manualAssets: ManualAssetRecord[] = manualAssetsRes.rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    kind: String(r.kind) as ManualAssetKind,
    subtype: String(r.subtype) as ManualAssetSubtype,
    balance: Number(r.balance),
    notes: r.notes ? String(r.notes) : null,
    updatedAt: Number(r.updated_at),
  }));

  const holdings: InvestmentHoldingRecord[] = holdingsRes.rows.map((r) => {
    const value = Number(r.value);
    const costBasis = r.cost_basis !== null ? Number(r.cost_basis) : null;
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      accountName: String(r.account_name),
      securityId: String(r.security_id),
      ticker: r.ticker ? String(r.ticker) : null,
      name: String(r.name),
      type: r.type ? String(r.type) : null,
      quantity: Number(r.quantity),
      price: Number(r.price),
      value,
      costBasis,
      gainLoss: costBasis !== null ? Number((value - costBasis).toFixed(2)) : null,
      isoCurrencyCode: String(r.iso_currency_code),
      updatedAt: Number(r.updated_at),
    };
  });

  const liabilities: AccountLiabilityRecord[] = liabilitiesRes.rows.map((r) => ({
    accountId: String(r.account_id),
    kind: String(r.kind),
    apr: r.apr !== null ? Number(r.apr) : null,
    minimumPayment: r.minimum_payment !== null ? Number(r.minimum_payment) : null,
    nextDueDate: r.next_due_date ? String(r.next_due_date) : null,
    lastStatementBalance: r.last_statement_balance !== null ? Number(r.last_statement_balance) : null,
    originationPrincipal: r.origination_principal !== null ? Number(r.origination_principal) : null,
    updatedAt: Number(r.updated_at),
  }));

  const notifRow = notifRes.rows[0];
  const notificationSettings: NotificationSettingsRecord = {
    webhookUrl: notifRow?.webhook_url
      ? String(notifRow.webhook_url)
      : process.env.ALERT_WEBHOOK_URL?.trim() || null,
    emailTo: notifRow?.email_to
      ? String(notifRow.email_to)
      : process.env.ALERT_EMAIL_TO?.trim() || null,
    notifyPriceHikes: notifRow ? Number(notifRow.notify_price_hikes) === 1 : true,
    notifyBillsDue: notifRow ? Number(notifRow.notify_bills_due) === 1 : true,
    notifyOverBudget: notifRow ? Number(notifRow.notify_over_budget) === 1 : true,
    notifyLargeTx: notifRow ? Number(notifRow.notify_large_tx) === 1 : true,
    largeTxThreshold: notifRow ? Number(notifRow.large_tx_threshold) : 500,
    updatedAt: notifRow ? Number(notifRow.updated_at) : 0,
  };

  const recordedSnapshots: NetWorthSnapshotRecord[] = snapshotsRes.rows.map((r) => ({
    date: String(r.date),
    liquidCash: Number(r.liquid_cash),
    investments: Number(r.investments),
    manualAssets: Number(r.manual_assets),
    creditDebt: Number(r.credit_debt),
    loans: Number(r.loans),
    manualLiabilities: Number(r.manual_liabilities),
    totalAssets: Number(r.total_assets),
    totalLiabilities: Number(r.total_liabilities),
    netWorth: Number(r.net_worth),
    isEstimated: false,
  }));

  const manualRecurring: ManualRecurringRecord[] = manualRecRes.rows.map((r) => ({
    id: String(r.id),
    merchantKey: String(r.merchant_key),
    name: String(r.name),
    category: String(r.category),
    direction: String(r.direction) as "expense" | "income",
    amount: Number(r.amount),
    cadence: String(r.cadence) as RecurringCadence,
    nextDueDate: String(r.next_due_date),
    accountName: String(r.account_name),
    cancelUrl: r.cancel_url ? String(r.cancel_url) : null,
    status: String(r.status) as "active" | "canceled" | "dismissed",
    notes: r.notes ? String(r.notes) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));

  const overrides = new Map<
    string,
    { merchantKey: string; status: "active" | "canceled" | "dismissed"; customName: string | null }
  >();
  for (const r of overridesRes.rows) {
    overrides.set(String(r.merchant_key), {
      merchantKey: String(r.merchant_key),
      status: String(r.status) as "active" | "canceled" | "dismissed",
      customName: r.custom_name ? String(r.custom_name) : null,
    });
  }

  const todayIso = getLocalIsoDate();

  const analytics = computeAnalytics({
    transactions,
    accounts,
    budgets,
    manualAssets,
    customCategories,
    requestedMonth,
  });

  if (accounts.length > 0 || manualAssets.length > 0) {
    await recordNetWorthSnapshot(analytics.netWorth, todayIso);
    const existingIdx = recordedSnapshots.findIndex((s) => s.date === todayIso);
    const todaySnap: NetWorthSnapshotRecord = {
      date: todayIso,
      ...analytics.netWorth,
      isEstimated: false,
    };
    if (existingIdx >= 0) recordedSnapshots[existingIdx] = todaySnap;
    else recordedSnapshots.push(todaySnap);
  }

  const netWorthHistory = buildNetWorthHistory({
    snapshots: recordedSnapshots,
    currentNetWorth: analytics.netWorth,
    monthlyHistory: analytics.monthlyHistory,
    todayIso,
  });

  const recurring = detectRecurringStreams(transactions, overrides, todayIso, manualRecurring);

  const goals = computeGoalsProgress(
    goalsRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      type: String(r.type) as GoalType,
      targetAmount: Number(r.target_amount),
      currentAmount: Number(r.current_amount),
      monthlyContribution: Number(r.monthly_contribution),
      targetDate: r.target_date ? String(r.target_date) : null,
      linkedAccountId: r.linked_account_id ? String(r.linked_account_id) : null,
      color: String(r.color),
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    accounts,
    todayIso
  );

  const safeToSpend = computeSafeToSpend({
    netWorth: analytics.netWorth,
    upcomingBills: recurring.upcomingBills,
    categoryBreakdown: analytics.categoryBreakdown,
    goals,
  });

  const alerts = computeSmartAlerts({
    transactions,
    selectedMonth: analytics.selectedMonth,
    categoryBreakdown: analytics.categoryBreakdown,
    upcomingBills: recurring.upcomingBills,
    priceHikes: recurring.priceHikes,
    safeToSpend,
    hasAccounts: accounts.some((a) => !a.hidden),
    largeTxThreshold: notificationSettings.largeTxThreshold,
  });

  const tagSummaries = computeTagSummaries(transactions);
  const annualReports = computeAnnualReports(transactions, customCategories);
  const merchantInsights = computeMerchantInsights(transactions);

  const allCategorySet = new Set<string>([
    ...CATEGORIES,
    ...customCategories.map((c) => c.name),
  ]);
  const allCategories = Array.from(allCategorySet);
  const expenseCategories = allCategories.filter((c) => c !== "Income" && c !== "Transfer");

  const systemStatus: SystemStatusInfo = {
    authEnabled: isAuthEnabled(),
    authMode: getAuthMode(),
    storageMode: getStorageMode(),
    isVercel: Boolean(process.env.VERCEL),
    hasWebhookUrl: Boolean(getPlaidWebhookUrl()),
    hasAlertChannel: Boolean(
      notificationSettings.webhookUrl ||
        (process.env.RESEND_API_KEY?.trim() && notificationSettings.emailTo)
    ),
    lastScheduledSyncAt: schedRes.rows[0]?.ran_at ? Number(schedRes.rows[0].ran_at) : null,
  };

  return {
    plaidStatus: getPlaidStatus(),
    systemStatus,
    hasDemoData: items.some((i) => i.isDemo),
    ...analytics,
    netWorthHistory,
    safeToSpend,
    items,
    accounts,
    manualAssets,
    holdings,
    liabilities,
    transactions,
    recurringExpenses: recurring.expenses,
    recurringIncome: recurring.income,
    upcomingBills: recurring.upcomingBills,
    monthlyRecurringTotal: recurring.monthlyRecurringTotal,
    annualRecurringTotal: recurring.annualRecurringTotal,
    priceHikes: recurring.priceHikes,
    budgets,
    rules,
    customCategories,
    allCategories,
    expenseCategories,
    goals,
    alerts,
    tagSummaries,
    annualReports,
    merchantInsights,
    notificationSettings,
  };
}
