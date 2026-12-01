import { getLocalIsoDate } from "@/lib/format";
import {
  getCategoryColor,
  type AccountRecord,
  type AnnualReportSummary,
  type BudgetRecord,
  type CashYieldAccountItem,
  type CashYieldSummary,
  type CategoryBreakdown,
  type CategoryName,
  type CustomCategoryRecord,
  type DailyPacePoint,
  type EmergencyFundSummary,
  type FinancialGoalRecord,
  type GoalType,
  type ManualAssetRecord,
  type MerchantInsightRecord,
  type MonthlySummary,
  type NeedsWantsSavingsSummary,
  type NetWorthSnapshotRecord,
  type NetWorthSummary,
  type RecurringStream,
  type SafeToSpendSummary,
  type SmartAlertRecord,
  type TagSummaryRecord,
  type TransactionRecord,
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

export function computeLiquidCashSplit(accounts: AccountRecord[]): {
  checkingCash: number;
  savingsCash: number;
} {
  let checkingCash = 0;
  let savingsCash = 0;

  for (const acc of accounts) {
    if (acc.hidden || acc.type !== "depository") continue;
    const sub = (acc.subtype ?? "").toLowerCase();
    const isSavingsLike =
      sub === "savings" ||
      sub === "money market" ||
      sub === "cd" ||
      sub === "hsa" ||
      (!sub && /\b(savings|hysa|money market)\b/i.test(acc.name));
    if (isSavingsLike) {
      savingsCash += acc.currentBalance;
    } else {
      checkingCash += acc.currentBalance;
    }
  }

  return {
    checkingCash: Number(checkingCash.toFixed(2)),
    savingsCash: Number(savingsCash.toFixed(2)),
  };
}

/**
 * Pure computation of monthly Gain/Loss, Savings Rate, Daily Pace,
 * Split-aware + Reimbursement-netted + Rollover-aware Category Breakdown, and Net Worth.
 * Zero server dependencies — safe to run identically on both server and client!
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
  const availableMonths = [...recentMonths].reverse();

  const selectedMonth =
    input.requestedMonth && availableMonths.includes(input.requestedMonth)
      ? input.requestedMonth
      : availableMonths[0];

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
 * Computes "Safe to Spend" for both All Liquid Cash and Checking-Only Cash:
 * Cash minus Credit Card Balances, Upcoming Bills (next 30 days), and Monthly Goal Savings.
 */
export function computeSafeToSpend(input: {
  netWorth: NetWorthSummary;
  accounts?: AccountRecord[];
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

  const split = input.accounts
    ? computeLiquidCashSplit(input.accounts)
    : { checkingCash: input.netWorth.liquidCash, savingsCash: 0 };

  const obligations = input.netWorth.creditDebt + upcomingBills30d + monthlyGoalSavings;
  const safeToSpend = Number((input.netWorth.liquidCash - obligations).toFixed(2));
  const checkingSafeToSpend = Number((split.checkingCash - obligations).toFixed(2));

  return {
    liquidCash: input.netWorth.liquidCash,
    checkingCash: split.checkingCash,
    savingsCash: split.savingsCash,
    creditCardDebt: input.netWorth.creditDebt,
    upcomingBills30d,
    monthlyGoalSavings,
    remainingBudgets,
    safeToSpend,
    checkingSafeToSpend,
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

const NON_EMERGENCY_HISTORY_SKIP_MIN_SPEND = 10;

export const NEED_CATEGORY_SET = new Set<string>([
  "Housing",
  "Utilities",
  "Groceries",
  "Transportation",
  "Health",
  "Loans & Debt",
  "Fees & Interest",
]);

export function classifyBudgetBucket(category: string): "needs" | "savings" | "wants" {
  if (NEED_CATEGORY_SET.has(category)) return "needs";
  if (category === "Investments") return "savings";
  return "wants";
}

/**
 * Computes classic 50 / 30 / 20 breakdown (Needs <=50%, Wants <=30%, Savings & Investing >=20%)
 * cleanly across a single month or full annual totals.
 */
export function computeNeedsWantsSavings(input: {
  income: number;
  categoryTotals: Array<{ category: CategoryName; spent: number }>;
}): NeedsWantsSavingsSummary {
  let needsAmount = 0;
  let wantsAmount = 0;
  let investedAmount = 0;
  const needsCategories: Array<{ category: CategoryName; spent: number }> = [];
  const wantsCategories: Array<{ category: CategoryName; spent: number }> = [];

  for (const row of input.categoryTotals) {
    const amt = Math.max(0, Number(row.spent) || 0);
    if (amt <= 0) continue;
    const bucket = classifyBudgetBucket(row.category);
    if (bucket === "needs") {
      needsAmount += amt;
      needsCategories.push({ category: row.category, spent: Number(amt.toFixed(2)) });
    } else if (bucket === "savings") {
      investedAmount += amt;
    } else {
      wantsAmount += amt;
      wantsCategories.push({ category: row.category, spent: Number(amt.toFixed(2)) });
    }
  }

  needsCategories.sort((a, b) => b.spent - a.spent);
  wantsCategories.sort((a, b) => b.spent - a.spent);

  const totalTrackedOut = needsAmount + wantsAmount + investedAmount;
  const cashSavedAmount = Math.max(0, input.income - totalTrackedOut);
  const savingsAmount = cashSavedAmount + investedAmount;
  const denom = input.income > 0 ? input.income : Math.max(1, needsAmount + wantsAmount + savingsAmount);

  const hasAny = input.income > 0 || totalTrackedOut > 0;

  return {
    income: Number(input.income.toFixed(2)),
    needsAmount: Number(needsAmount.toFixed(2)),
    wantsAmount: Number(wantsAmount.toFixed(2)),
    investedAmount: Number(investedAmount.toFixed(2)),
    cashSavedAmount: Number(cashSavedAmount.toFixed(2)),
    savingsAmount: Number(savingsAmount.toFixed(2)),
    needsPct: hasAny ? Number(((needsAmount / denom) * 100).toFixed(1)) : 0,
    wantsPct: hasAny ? Number(((wantsAmount / denom) * 100).toFixed(1)) : 0,
    savingsPct: hasAny ? Number(((savingsAmount / denom) * 100).toFixed(1)) : 0,
    needsCategories,
    wantsCategories,
  };
}

/**
 * Computes Emergency Fund Runway ("months of living expenses covered by liquid cash"),
 * excluding incomplete current month whenever completed prior months exist.
 */
export function computeEmergencyRunway(input: {
  liquidCash: number;
  monthlyHistory: MonthlySummary[];
  transactions: TransactionRecord[];
  todayYm: string;
  targetMonths?: number;
}): EmergencyFundSummary {
  const targetMonths = input.targetMonths ?? 6;
  const completedWithSpend = input.monthlyHistory.filter(
    (m) => m.month < input.todayYm && m.spending >= NON_EMERGENCY_HISTORY_SKIP_MIN_SPEND
  );
  const sampled =
    completedWithSpend.length > 0
      ? completedWithSpend.slice(-6)
      : input.monthlyHistory.filter((m) => m.spending > 0).slice(-6);

  const sampledMonthsSet = new Set(sampled.map((m) => m.month));
  const monthsSampled = sampled.length;
  const totalSampledSpend = sampled.reduce((s, m) => s + m.spending, 0);

  let totalSampledNeeds = 0;
  if (sampledMonthsSet.size > 0) {
    for (const tx of input.transactions) {
      if (tx.isTransfer || tx.isExcluded) continue;
      const ym = tx.date.slice(0, 7);
      if (!sampledMonthsSet.has(ym)) continue;

      if (tx.amount < 0) {
        if (tx.offsetCategory && classifyBudgetBucket(tx.offsetCategory) === "needs") {
          totalSampledNeeds -= Math.abs(tx.amount);
        }
        continue;
      }

      if (tx.splits && tx.splits.length > 0) {
        for (const s of tx.splits) {
          if (classifyBudgetBucket(s.category) === "needs") {
            totalSampledNeeds += Math.abs(s.amount);
          }
        }
      } else {
        const cat = (tx.userCategory ?? tx.category) as CategoryName;
        if (classifyBudgetBucket(cat) === "needs") {
          totalSampledNeeds += tx.amount;
        }
      }
    }
  }

  const avgMonthlySpend =
    monthsSampled > 0 ? Number((totalSampledSpend / monthsSampled).toFixed(2)) : 0;
  const avgMonthlyNeeds =
    monthsSampled > 0
      ? Number((Math.max(0, totalSampledNeeds) / monthsSampled).toFixed(2))
      : 0;

  const liquidCash = Number(Math.max(0, input.liquidCash).toFixed(2));
  const monthsTotalRunway =
    avgMonthlySpend > 0 ? Number(Math.min(999, liquidCash / avgMonthlySpend).toFixed(1)) : 0;
  const monthsEssentialsRunway =
    avgMonthlyNeeds > 0 ? Number(Math.min(999, liquidCash / avgMonthlyNeeds).toFixed(1)) : 0;

  const targetAmount6Mo = Number((avgMonthlySpend * targetMonths).toFixed(0));
  const surplusOrGap6Mo = Number((liquidCash - targetAmount6Mo).toFixed(0));

  const tier: EmergencyFundSummary["tier"] =
    monthsTotalRunway >= targetMonths
      ? "strong"
      : monthsTotalRunway >= 3
        ? "solid"
        : monthsTotalRunway >= 1
          ? "building"
          : "low";

  return {
    liquidCash,
    avgMonthlySpend,
    avgMonthlyNeeds,
    monthsTotalRunway,
    monthsEssentialsRunway,
    targetMonths,
    targetAmount6Mo,
    surplusOrGap6Mo,
    monthsSampled,
    tier,
  };
}

export function computeCashYieldSummary(
  accounts: AccountRecord[],
  benchmarkApy = 4.2
): CashYieldSummary {
  const depository = accounts.filter(
    (a) => !a.hidden && a.type === "depository" && a.currentBalance > 0
  );

  let totalCash = 0;
  let trackedYieldCash = 0;
  let projectedAnnualInterest = 0;
  let idleSavingsBalance = 0;
  let potentialExtraAnnualInterest = 0;
  const idleAccountNames: string[] = [];

  const items: CashYieldAccountItem[] = depository.map((acc) => {
    const bal = acc.currentBalance;
    const apy = acc.apy !== undefined && acc.apy !== null && Number.isFinite(acc.apy) ? acc.apy : null;
    const annualInterest = apy !== null ? Number((bal * (apy / 100)).toFixed(2)) : 0;
    const potentialAnnualInterest = Number((bal * (benchmarkApy / 100)).toFixed(2));

    totalCash += bal;
    if (apy !== null) {
      trackedYieldCash += bal;
      projectedAnnualInterest += annualInterest;
    }

    const sub = (acc.subtype ?? "").toLowerCase();
    const isSavingsLike = sub === "savings" || sub === "money market" || sub === "cd";
    const assumedBaseline = apy ?? 0.05;
    const isIdleSavings = isSavingsLike && bal >= 5000 && (apy === null || apy < 2.0);
    if (isIdleSavings) {
      idleSavingsBalance += bal;
      idleAccountNames.push(acc.name);
      potentialExtraAnnualInterest += Math.max(
        0,
        bal * ((benchmarkApy - assumedBaseline) / 100)
      );
    }

    return {
      accountId: acc.id,
      name: acc.name,
      subtype: acc.subtype,
      balance: Number(bal.toFixed(2)),
      apy,
      annualInterest,
      potentialAnnualInterest,
      isIdleSavings,
    };
  });

  const weightedAvgApy =
    totalCash > 0 ? Number(((projectedAnnualInterest / totalCash) * 100).toFixed(2)) : 0;

  return {
    totalCash: Number(totalCash.toFixed(2)),
    trackedYieldCash: Number(trackedYieldCash.toFixed(2)),
    weightedAvgApy,
    projectedAnnualInterest: Number(projectedAnnualInterest.toFixed(2)),
    idleSavingsBalance: Number(idleSavingsBalance.toFixed(2)),
    idleAccountNames,
    potentialExtraAnnualInterest: Number(potentialExtraAnnualInterest.toFixed(2)),
    benchmarkApy,
    accounts: items,
  };
}

export function computeSmartAlerts(input: {
  transactions: TransactionRecord[];
  selectedMonth: string;
  categoryBreakdown: CategoryBreakdown[];
  upcomingBills: RecurringStream[];
  priceHikes: RecurringStream[];
  safeToSpend: SafeToSpendSummary;
  cashYield?: CashYieldSummary;
  hasAccounts: boolean;
  largeTxThreshold?: number;
}): SmartAlertRecord[] {
  const alerts: SmartAlertRecord[] = [];

  const currentCalMonth = getLocalIsoDate().slice(0, 7);
  for (const hike of input.priceHikes.slice(0, 2)) {
    if (
      hike.lastDate.slice(0, 7) !== input.selectedMonth &&
      input.selectedMonth !== currentCalMonth
    ) {
      continue;
    }
    alerts.push({
      id: `hike-${hike.merchantKey}`,
      severity: "warning",
      kind: "price_hike",
      title: `${hike.merchantName} increased by +$${hike.priceChangeAmount.toFixed(2)}`,
      detail: `Now $${hike.lastAmount.toFixed(2)}/${hike.cadence === "monthly" ? "mo" : hike.cadence} (+${hike.priceChangePct}% vs. prior charge).`,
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

  if (
    input.cashYield &&
    input.cashYield.idleSavingsBalance >= 5000 &&
    input.cashYield.potentialExtraAnnualInterest >= 100
  ) {
    alerts.push({
      id: "low-yield-cash",
      severity: "info",
      kind: "low_yield_cash",
      title: `~$${Math.round(input.cashYield.potentialExtraAnnualInterest).toLocaleString()}/yr idle savings opportunity`,
      detail: `${input.cashYield.idleAccountNames.join(", ")} ($${Math.round(
        input.cashYield.idleSavingsBalance
      ).toLocaleString()}): set your APY in Accounts or consider a ~${input.cashYield.benchmarkApy.toFixed(
        1
      )}% HYSA.`,
      targetTab: "accounts",
    });
  }

  return alerts.slice(0, 6);
}

export { getLocalIsoDate };
