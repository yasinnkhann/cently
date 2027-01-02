import { getLocalIsoDate } from "@/lib/format";
import { debtNamesMatch } from "@/lib/futureForecast";
import {
  getCategoryColor,
  type AccountRecord,
  type AllocationOverrideRecord,
  type AnnualReportSummary,
  type ApyMonitorStatus,
  type AssetClassSlice,
  type BudgetBucket,
  type BudgetRecord,
  type CardPerkCadence,
  type CardPerkItem,
  type CardTrackerInsightRecord,
  type CardTrackerRecord,
  type CardTrackersSummary,
  type CashYieldAccountItem,
  type CashYieldSummary,
  type CategoryBreakdown,
  type CategoryName,
  type CompoundGrowthPoint,
  type CreditCardHealthItem,
  type CreditHealthSummary,
  type CustomCategoryRecord,
  type DailyPacePoint,
  type EmergencyFundSummary,
  type FinancialGoalRecord,
  type FireProgressSummary,
  type GoalType,
  type InvestmentHoldingRecord,
  type InvestmentInsightsSummary,
  type InvestmentTransactionRecord,
  type ManualAssetRecord,
  type MerchantInsightRecord,
  type MonthlySummary,
  type NeedsWantsSavingsSummary,
  type NetWorthSnapshotRecord,
  type NetWorthSummary,
  type RecurringStream,
  type RothSettingsRecord,
  type RothTaxYearSummary,
  type SafeToSpendSummary,
  type SharedIouMatchCandidate,
  type SharedIouRecord,
  type SmartAlertRecord,
  type SpendingAnomalyRecord,
  type TagSummaryRecord,
  type TaxBucketKind,
  type TaxBucketSummary,
  type TaxPrepSummary,
  type TaxTagBucketSummary,
  type TransactionRecord,
  type UninvestedCashHoldingItem,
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
/**
 * Net out-of-pocket expense for a transaction after subtracting any attached
 * shared IOU ("owed back to me") portion, avoiding double counting on settlement.
 */
export function getEffectiveExpenseAmount(tx: Pick<TransactionRecord, "amount" | "iou">): number {
  if (tx.amount <= 0) return tx.amount;
  const owed = tx.iou && tx.iou.owedAmount > 0 ? Math.min(tx.amount, tx.iou.owedAmount) : 0;
  return Number(Math.max(0, tx.amount - owed).toFixed(2));
}

function getExpenseSplitScale(tx: Pick<TransactionRecord, "amount" | "iou">): number {
  if (tx.amount <= 0 || !tx.iou || tx.iou.owedAmount <= 0) return 1;
  return Math.max(0, tx.amount - Math.min(tx.amount, tx.iou.owedAmount)) / tx.amount;
}

export function computeAnalytics(input: {
  transactions: TransactionRecord[];
  accounts: AccountRecord[];
  budgets: BudgetRecord[];
  manualAssets?: ManualAssetRecord[];
  customCategories?: CustomCategoryRecord[];
  requestedMonth?: string | null;
  includeCurrentMonth?: boolean;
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

  // 1. Aggregate every month present in transactions (with Reimbursement/Refund & Shared IOU netting!)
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
      bucket.spending += getEffectiveExpenseAmount(tx);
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
  const extendedAvailableAsc =
    input.includeCurrentMonth &&
    rawMonthsAsc.length > 0 &&
    todayYm > rawMonthsAsc[rawMonthsAsc.length - 1]
      ? buildContinuousMonths(rawMonthsAsc[0], todayYm, 13)
      : recentMonths;
  const availableMonths = [...extendedAvailableAsc].reverse();

  const latestActiveMonth =
    availableMonths.find((ym) => (monthMap.get(ym)?.count ?? 0) > 0) ?? availableMonths[0];
  const selectedMonth =
    input.requestedMonth && availableMonths.includes(input.requestedMonth)
      ? input.requestedMonth
      : latestActiveMonth;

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

    const signedSpendDelta = isNetExpense ? getEffectiveExpenseAmount(tx) : -Math.abs(tx.amount);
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

  const currentCalMonth = getLocalIsoDate().slice(0, 7);
  const prior1 = prevKey;
  const prior2 = getPreviousMonthKey(prior1);
  const prior3 = getPreviousMonthKey(prior2);
  const hasCompletedPriorSpend =
    selectedMonth === currentCalMonth &&
    transactions.some(
      (t) =>
        !t.isTransfer &&
        !t.isExcluded &&
        t.amount > 0 &&
        (t.date.startsWith(prior1) || t.date.startsWith(prior2) || t.date.startsWith(prior3))
    );
  const trailing3Months = hasCompletedPriorSpend
    ? new Set<string>([prior1, prior2, prior3])
    : new Set<string>([selectedMonth, prior1, prior2]);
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

    const scale = getExpenseSplitScale(tx);
    if (tx.splits && tx.splits.length > 0) {
      for (const split of tx.splits) {
        applyCategoryDelta(ym, split.category, Math.abs(split.amount) * scale, true);
      }
    } else {
      const cat = (tx.userCategory ?? tx.category) as CategoryName;
      applyCategoryDelta(ym, cat, getEffectiveExpenseAmount(tx), true);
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
        ? getEffectiveExpenseAmount(tx)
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
    if (tx.isTransfer || tx.isExcluded) continue;
    const isRefund = tx.amount < 0 && Boolean(tx.offsetCategory);
    if (tx.amount <= 0 && !isRefund) continue;

    const delta = isRefund ? -Math.abs(tx.amount) : getEffectiveExpenseAmount(tx);
    const key = tx.normalizedMerchant || "unknown";
    const ym = tx.date.slice(0, 7);
    const cur = map.get(key) ?? {
      merchantName: tx.merchantName || tx.name,
      category: (tx.offsetCategory ?? tx.userCategory ?? tx.category) as CategoryName,
      totalSpent: 0,
      count: 0,
      firstDate: tx.date,
      lastDate: tx.date,
      monthly: new Map<string, number>(),
    };

    cur.totalSpent += delta;
    if (!isRefund) cur.count += 1;
    if (tx.date < cur.firstDate) cur.firstDate = tx.date;
    if (tx.date > cur.lastDate) {
      cur.lastDate = tx.date;
      cur.merchantName = tx.merchantName || tx.name;
      if (!isRefund) cur.category = (tx.userCategory ?? tx.category) as CategoryName;
    }
    cur.monthly.set(ym, (cur.monthly.get(ym) ?? 0) + delta);
    map.set(key, cur);
  }

  return Array.from(map.entries())
    .filter(([, v]) => v.totalSpent > 0.005 || v.count > 0)
    .map(([merchantKey, v]) => {
      const clampedTotal = Math.max(0, v.totalSpent);
      return {
        merchantKey,
        merchantName: v.merchantName,
        category: v.category,
        totalSpent: Number(clampedTotal.toFixed(2)),
        transactionCount: v.count,
        averageAmount: Number((clampedTotal / Math.max(1, v.count)).toFixed(2)),
        firstDate: v.firstDate,
        lastDate: v.lastDate,
        monthlySeries: Array.from(v.monthly.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([month, spent]) => ({ month, spent: Number(Math.max(0, spent).toFixed(2)) })),
      };
    })
    .sort((a, b) => b.totalSpent - a.totalSpent)
    .slice(0, 60);
}

export function computeAnnualReports(
  transactions: TransactionRecord[],
  customCategories: CustomCategoryRecord[] = [],
  options: { includeYears?: string[] } = {}
): AnnualReportSummary[] {
  const yearsSet = new Set<string>();
  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const y = tx.date.slice(0, 4);
    if (/^\d{4}$/.test(y)) yearsSet.add(y);
  }
  for (const y of options.includeYears ?? []) {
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
          const mk = tx.normalizedMerchant || "unknown";
          const mrec = merchTotals.get(mk) ?? {
            name: tx.merchantName || tx.name,
            category: tx.offsetCategory as CategoryName,
            spent: 0,
            count: 0,
          };
          mrec.spent -= Math.abs(tx.amount);
          merchTotals.set(mk, mrec);
        } else {
          totalIncome += Math.abs(tx.amount);
          mb.income += Math.abs(tx.amount);
        }
      } else if (tx.amount > 0) {
        const netAmt = getEffectiveExpenseAmount(tx);
        const scale = getExpenseSplitScale(tx);
        totalSpending += netAmt;
        mb.spending += netAmt;

        if (tx.splits && tx.splits.length > 0) {
          for (const s of tx.splits) {
            catTotals.set(
              s.category,
              (catTotals.get(s.category) ?? 0) + Math.abs(s.amount) * scale
            );
          }
        } else {
          const cat = (tx.userCategory ?? tx.category) as CategoryName;
          catTotals.set(cat, (catTotals.get(cat) ?? 0) + netAmt);
        }

        const mk = tx.normalizedMerchant || "unknown";
        const mrec = merchTotals.get(mk) ?? {
          name: tx.merchantName || tx.name,
          category: (tx.userCategory ?? tx.category) as CategoryName,
          spent: 0,
          count: 0,
        };
        mrec.spent += netAmt;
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
    const monthsActive = monthBuckets.size;
    const avgMonthlySpend = Number((clampedSpend / Math.max(1, monthsActive)).toFixed(2));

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
          monthlyAvg: Number((spent / Math.max(1, monthsActive)).toFixed(2)),
          pct: clampedSpend > 0 ? Number(((spent / clampedSpend) * 100).toFixed(1)) : 0,
          color: getCategoryColor(category, customCategories),
        };
      })
      .filter((c) => c.spent > 0)
      .sort((a, b) => b.spent - a.spent);

    const topMerchants = Array.from(merchTotals.entries())
      .map(([merchantKey, m]) => {
        const spent = Math.max(0, m.spent);
        return {
          merchantKey,
          merchantName: m.name,
          category: m.category,
          spent: Number(spent.toFixed(2)),
          count: m.count,
          avgTicket: Number((spent / Math.max(1, m.count)).toFixed(2)),
          pct: clampedSpend > 0 ? Number(((spent / clampedSpend) * 100).toFixed(1)) : 0,
        };
      })
      .filter((m) => m.spent > 0)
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
  const upcomingBillTotals30d = input.upcomingBills
    .filter((b) => Math.max(0, b.daysUntilNext) <= 30)
    .map((b) => {
      const startOffset = Math.max(0, b.daysUntilNext);
      let hits = 1;
      if (b.cadence === "weekly") {
        hits = Math.floor((30 - startOffset) / 7) + 1;
      } else if (b.cadence === "biweekly") {
        hits = Math.floor((30 - startOffset) / 14) + 1;
      }
      return { stream: b, total: b.lastAmount * hits };
    });

  const upcomingBills30d = Number(
    upcomingBillTotals30d.reduce((sum, item) => sum + item.total, 0).toFixed(2)
  );
  const creditAccIds = new Set(
    (input.accounts ?? []).filter((a) => a.type === "credit").map((a) => a.id)
  );
  const monthlyGoalSavings = Number(
    input.goals
      .reduce((sum, g) => {
        if (g.remainingAmount <= 0 || g.monthlyContribution <= 0) return sum;
        // Credit card debt balances are already subtracted in creditCardDebt
        if (g.type === "debt_payoff" && g.linkedAccountId && creditAccIds.has(g.linkedAccountId)) {
          return sum;
        }
        // Avoid double-counting debt_payoff goals whose monthly payment is already in upcomingBills30d
        if (g.type === "debt_payoff") {
          const matchedBillTotal = upcomingBillTotals30d
            .filter(({ stream }) => debtNamesMatch(g.name, stream.merchantName))
            .reduce((s, item) => s + item.total, 0);
          return sum + Math.max(0, g.monthlyContribution - matchedBillTotal);
        }
        return sum + g.monthlyContribution;
      }, 0)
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

export function getMatchingManualAssetTransactions(
  asset: { paymentMatch?: string | null; balanceAsOfDate?: string | null },
  transactions: TransactionRecord[]
): TransactionRecord[] {
  const needle = asset.paymentMatch?.trim().toLowerCase() ?? "";
  if (needle.length < 2) return [];
  const asOf = asset.balanceAsOfDate?.trim() || null;

  return transactions
    .filter((tx) => {
      if (tx.pending || tx.isExcluded || tx.amount <= 0) return false;
      if (asOf && tx.date <= asOf) return false;
      const haystack = `${tx.merchantName ?? ""} ${tx.name} ${tx.normalizedMerchant}`.toLowerCase();
      return haystack.includes(needle);
    })
    .sort((a, b) => b.date.localeCompare(a.date));
}

export function computeManualAssetsWithSync(
  rawAssets: ManualAssetRecord[],
  transactions: TransactionRecord[]
): ManualAssetRecord[] {
  return rawAssets.map((asset) => {
    const baseBalance = Number((asset.baseBalance ?? asset.balance).toFixed(2));
    const paymentMatch = asset.paymentMatch?.trim() || null;
    const balanceAsOfDate = asset.balanceAsOfDate?.trim() || null;
    if (!paymentMatch || paymentMatch.length < 2) {
      return {
        ...asset,
        baseBalance,
        balance: baseBalance,
        paymentMatch,
        balanceAsOfDate,
        autoSyncedPaid: 0,
        autoSyncedCount: 0,
        lastAutoPaymentDate: null,
      };
    }

    const matched = getMatchingManualAssetTransactions(
      { paymentMatch, balanceAsOfDate },
      transactions
    );
    const matchedTotal = Number(
      matched.reduce((s, t) => s + Math.abs(t.amount), 0).toFixed(2)
    );
    const effectiveBalance =
      asset.kind === "liability"
        ? Number(Math.max(0, baseBalance - matchedTotal).toFixed(2))
        : Number(Math.max(0, baseBalance + matchedTotal).toFixed(2));

    return {
      ...asset,
      baseBalance,
      balance: effectiveBalance,
      paymentMatch,
      balanceAsOfDate,
      autoSyncedPaid: matchedTotal,
      autoSyncedCount: matched.length,
      lastAutoPaymentDate: matched[0]?.date ?? null,
    };
  });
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
    linkedManualAssetId?: string | null;
    color: string;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>,
  accounts: AccountRecord[],
  todayIso: string,
  manualAssets: ManualAssetRecord[] = []
): FinancialGoalRecord[] {
  const accMap = new Map(accounts.map((a) => [a.id, a]));
  const manualMap = new Map(manualAssets.map((m) => [m.id, m]));

  return rawGoals.map((g) => {
    const linked = g.linkedAccountId ? accMap.get(g.linkedAccountId) ?? null : null;
    const linkedManual =
      !linked && g.linkedManualAssetId ? manualMap.get(g.linkedManualAssetId) ?? null : null;
    let effectiveCurrent = g.currentAmount;

    if (linked) {
      if (g.type === "savings") {
        effectiveCurrent = Math.max(0, linked.currentBalance);
      } else {
        effectiveCurrent = Math.max(0, g.targetAmount - Math.abs(linked.currentBalance));
      }
    } else if (linkedManual) {
      if (g.type === "savings") {
        effectiveCurrent = Math.max(0, linkedManual.balance);
      } else {
        effectiveCurrent = Math.max(0, g.targetAmount - Math.abs(linkedManual.balance));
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

    const syncSourceLabel = linked
      ? linked.name
      : linkedManual
        ? `${linkedManual.name}${linkedManual.paymentMatch ? " (Auto)" : ""}`
        : null;

    return {
      ...g,
      effectiveCurrentAmount: Number(effectiveCurrent.toFixed(2)),
      linkedAccountName: linked ? linked.name : null,
      linkedManualAssetId: linkedManual ? linkedManual.id : g.linkedManualAssetId ?? null,
      linkedManualAssetName: linkedManual ? linkedManual.name : null,
      syncSourceLabel,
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

function buildAllocationOverrideMaps(overrides?: AllocationOverrideRecord[]): {
  categoryMap: Map<string, AllocationOverrideRecord>;
  merchantMap: Map<string, AllocationOverrideRecord>;
} {
  const categoryMap = new Map<string, AllocationOverrideRecord>();
  const merchantMap = new Map<string, AllocationOverrideRecord>();
  if (!overrides || overrides.length === 0) return { categoryMap, merchantMap };
  for (const ov of overrides) {
    const key = ov.targetKey.trim().toLowerCase();
    if (!key) continue;
    if (ov.scope === "merchant") {
      merchantMap.set(key, ov);
    } else {
      categoryMap.set(key, ov);
    }
  }
  return { categoryMap, merchantMap };
}

export function classifyBudgetBucket(
  category: string,
  overrides?: AllocationOverrideRecord[],
  normalizedMerchant?: string | null
): BudgetBucket {
  if (overrides && overrides.length > 0) {
    const { categoryMap, merchantMap } = buildAllocationOverrideMaps(overrides);
    if (normalizedMerchant) {
      const mOv = merchantMap.get(normalizedMerchant.trim().toLowerCase());
      if (mOv) return mOv.bucket;
    }
    const cOv = categoryMap.get(category.trim().toLowerCase());
    if (cOv) return cOv.bucket;
  }
  if (NEED_CATEGORY_SET.has(category)) return "needs";
  if (category === "Investments") return "savings";
  return "wants";
}

/**
 * Computes classic 50 / 30 / 20 breakdown (Needs <=50%, Wants <=30%, Savings & Investing >=20%)
 * cleanly across a single month or full annual totals, respecting optional category & merchant overrides.
 */
export function computeNeedsWantsSavings(input: {
  income: number;
  categoryTotals: Array<{ category: CategoryName; spent: number }>;
  periodInvestmentFlows?: { rothAmount: number; brokerageAmount: number };
  allocationOverrides?: AllocationOverrideRecord[];
  transactions?: TransactionRecord[];
  periodPrefix?: string;
}): NeedsWantsSavingsSummary {
  const overrides = input.allocationOverrides ?? [];
  const { categoryMap, merchantMap } = buildAllocationOverrideMaps(overrides);

  let needsAmount = 0;
  let wantsAmount = 0;
  let investedAmount = 0;
  const needsCategories: Array<{ category: CategoryName; spent: number }> = [];
  const wantsCategories: Array<{ category: CategoryName; spent: number }> = [];

  if (merchantMap.size > 0 && input.transactions && input.periodPrefix) {
    const needsByLabel = new Map<string, number>();
    const wantsByLabel = new Map<string, number>();
    let investedRaw = 0;

    const addSigned = (bucket: BudgetBucket, label: string, delta: number) => {
      if (delta === 0) return;
      if (bucket === "needs") {
        needsByLabel.set(label, (needsByLabel.get(label) ?? 0) + delta);
      } else if (bucket === "savings") {
        investedRaw += delta;
      } else {
        wantsByLabel.set(label, (wantsByLabel.get(label) ?? 0) + delta);
      }
    };

    const resolveBucket = (cat: string, merchantKey?: string | null): { bucket: BudgetBucket; label: string } => {
      if (merchantKey) {
        const mOv = merchantMap.get(merchantKey.trim().toLowerCase());
        if (mOv) {
          return { bucket: mOv.bucket, label: mOv.displayLabel?.trim() || merchantKey };
        }
      }
      const cOv = categoryMap.get(cat.trim().toLowerCase());
      if (cOv) return { bucket: cOv.bucket, label: cat };
      if (NEED_CATEGORY_SET.has(cat)) return { bucket: "needs", label: cat };
      if (cat === "Investments") return { bucket: "savings", label: cat };
      return { bucket: "wants", label: cat };
    };

    for (const tx of input.transactions) {
      if (tx.isTransfer || tx.isExcluded) continue;
      if (!tx.date.startsWith(input.periodPrefix)) continue;

      if (tx.amount < 0) {
        if (tx.offsetCategory) {
          const { bucket, label } = resolveBucket(tx.offsetCategory, tx.normalizedMerchant);
          const resolvedLabel =
            merchantMap.get(tx.normalizedMerchant.trim().toLowerCase())?.displayLabel?.trim() ||
            (label === tx.normalizedMerchant ? tx.merchantName || tx.name : label);
          addSigned(bucket, resolvedLabel, -Math.abs(tx.amount));
        }
        continue;
      }
      if (tx.amount <= 0) continue;

      const scale = getExpenseSplitScale(tx);
      if (tx.splits && tx.splits.length > 0) {
        for (const s of tx.splits) {
          const { bucket, label } = resolveBucket(s.category, null);
          addSigned(bucket, label, Math.abs(s.amount) * scale);
        }
      } else {
        const cat = (tx.userCategory ?? tx.category) as CategoryName;
        const mOv = merchantMap.get(tx.normalizedMerchant.trim().toLowerCase());
        if (mOv) {
          const label = mOv.displayLabel?.trim() || tx.merchantName || tx.name;
          addSigned(mOv.bucket, label, getEffectiveExpenseAmount(tx));
        } else {
          const { bucket, label } = resolveBucket(cat, null);
          addSigned(bucket, label, getEffectiveExpenseAmount(tx));
        }
      }
    }

    for (const [label, raw] of needsByLabel) {
      const clamped = Number(Math.max(0, raw).toFixed(2));
      if (clamped > 0) {
        needsAmount += clamped;
        needsCategories.push({ category: label, spent: clamped });
      }
    }
    for (const [label, raw] of wantsByLabel) {
      const clamped = Number(Math.max(0, raw).toFixed(2));
      if (clamped > 0) {
        wantsAmount += clamped;
        wantsCategories.push({ category: label, spent: clamped });
      }
    }
    investedAmount = Math.max(0, investedRaw);
  } else {
    for (const row of input.categoryTotals) {
      const amt = Math.max(0, Number(row.spent) || 0);
      if (amt <= 0) continue;
      const bucket =
        categoryMap.get(row.category.trim().toLowerCase())?.bucket ??
        classifyBudgetBucket(row.category);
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
  }

  needsCategories.sort((a, b) => b.spent - a.spent);
  wantsCategories.sort((a, b) => b.spent - a.spent);

  const totalTrackedOut = needsAmount + wantsAmount + investedAmount;
  const cashSavedAmount = Math.max(0, input.income - totalTrackedOut);
  const savingsAmount = cashSavedAmount + investedAmount;
  const denom = input.income > 0 ? input.income : Math.max(1, needsAmount + wantsAmount + savingsAmount);

  const hasAny = input.income > 0 || totalTrackedOut > 0;

  const rothFlowRaw = Math.max(0, Number(input.periodInvestmentFlows?.rothAmount ?? 0) || 0);
  const brokerageFlowRaw = Math.max(0, Number(input.periodInvestmentFlows?.brokerageAmount ?? 0) || 0);
  const rothSavedAmount = Math.min(savingsAmount, rothFlowRaw);
  const brokerageCandidate = brokerageFlowRaw > 0 ? brokerageFlowRaw : investedAmount;
  const brokerageSavedAmount = Math.min(
    Math.max(0, savingsAmount - rothSavedAmount),
    Math.max(investedAmount, brokerageCandidate)
  );

  return {
    income: Number(input.income.toFixed(2)),
    needsAmount: Number(needsAmount.toFixed(2)),
    wantsAmount: Number(wantsAmount.toFixed(2)),
    investedAmount: Number(investedAmount.toFixed(2)),
    cashSavedAmount: Number(cashSavedAmount.toFixed(2)),
    savingsAmount: Number(savingsAmount.toFixed(2)),
    rothSavedAmount: Number(rothSavedAmount.toFixed(2)),
    brokerageSavedAmount: Number(brokerageSavedAmount.toFixed(2)),
    rothContributedPeriod: Number(rothFlowRaw.toFixed(2)),
    brokerageContributedPeriod: Number(brokerageFlowRaw.toFixed(2)),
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
  allocationOverrides?: AllocationOverrideRecord[];
}): EmergencyFundSummary {
  const targetMonths = input.targetMonths ?? 6;
  const overrides = input.allocationOverrides ?? [];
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
        if (
          tx.offsetCategory &&
          classifyBudgetBucket(tx.offsetCategory, overrides, tx.normalizedMerchant) === "needs"
        ) {
          totalSampledNeeds -= Math.abs(tx.amount);
        }
        continue;
      }

      const scale = getExpenseSplitScale(tx);
      if (tx.splits && tx.splits.length > 0) {
        for (const s of tx.splits) {
          if (classifyBudgetBucket(s.category, overrides, null) === "needs") {
            totalSampledNeeds += Math.abs(s.amount) * scale;
          }
        }
      } else {
        const cat = (tx.userCategory ?? tx.category) as CategoryName;
        if (classifyBudgetBucket(cat, overrides, tx.normalizedMerchant) === "needs") {
          totalSampledNeeds += getEffectiveExpenseAmount(tx);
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

const BANK_INTEREST_EXCLUDE_RX =
  /\b(bonus|rebate|cashback|reward|micro|verify|acctverify|trial|adjustment|fee\s*refund|refund)\b/i;
const BANK_INTEREST_NAME_RX =
  /\b(?:interest(?:\s+(?:paid|earned|payment|credit|deposit|income))?|(?:paid|earned|credit|monthly|savings|checking|bank|hysa)\s+interest|int(?:erest)?\s*cr(?:edit)?)\b/i;

export function isBankInterestTransaction(tx: TransactionRecord): boolean {
  if (
    tx.amount >= 0 ||
    tx.pending ||
    tx.isExcluded ||
    tx.isTransfer ||
    tx.category === "Transfer" ||
    Boolean(tx.offsetCategory)
  ) {
    return false;
  }
  const text = `${tx.merchantName ?? ""} ${tx.name}`.trim();
  if (BANK_INTEREST_EXCLUDE_RX.test(text)) return false;
  const detailed = (tx.plaidDetailedCategory ?? "").toUpperCase();
  return detailed.includes("INTEREST") || BANK_INTEREST_NAME_RX.test(text);
}

function isoToUtcMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y || 1970, (m || 1) - 1, d || 1);
}

function utcMsToIso(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

function daysBetweenIso(startIso: string, endIso: string): number {
  return Math.round((isoToUtcMs(endIso) - isoToUtcMs(startIso)) / 86_400_000);
}

function lastDayOfMonthIso(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  const last = new Date(Date.UTC(y || 1970, m || 1, 0));
  return last.toISOString().slice(0, 10);
}

function inferInterestMonth(dateIso: string): string | null {
  const day = Number(dateIso.slice(8, 10));
  if (day <= 5) return getPreviousMonthKey(dateIso.slice(0, 7));
  if (day >= 25) return dateIso.slice(0, 7);
  return null;
}

function computeAccountImpliedApy(
  acc: AccountRecord,
  accTxsAll: TransactionRecord[],
  todayIso: string
): {
  impliedApy: number | null;
  lastInterestAmount: number | null;
  lastInterestDate: string | null;
  lastInterestMonth: string | null;
  apyDelta: number | null;
  apyStatus: ApyMonitorStatus;
  interestEarnedYtd: number;
} {
  const apy =
    acc.apy !== undefined && acc.apy !== null && Number.isFinite(acc.apy) ? acc.apy : null;
  const isMonitoredRate = apy !== null && apy >= 0.5;
  const currentYearPrefix = `${todayIso.slice(0, 4)}-`;

  const postedTxs = accTxsAll.filter((t) => !t.pending);
  const interestTxs = postedTxs
    .filter(isBankInterestTransaction)
    .sort((a, b) => a.date.localeCompare(b.date));

  const interestEarnedYtd = Number(
    interestTxs
      .filter((t) => t.date.startsWith(currentYearPrefix))
      .reduce((s, t) => s + Math.abs(t.amount), 0)
      .toFixed(2)
  );

  if (interestTxs.length === 0) {
    return {
      impliedApy: null,
      lastInterestAmount: null,
      lastInterestDate: null,
      lastInterestMonth: null,
      apyDelta: null,
      apyStatus: isMonitoredRate && acc.currentBalance >= 500 ? "pending_payout" : "untracked",
      interestEarnedYtd,
    };
  }

  // Group interest credits by attributed calendar month (or exact date for mid-month cycles)
  const groups: Array<{
    key: string;
    attributedMonth: string | null;
    latestDate: string;
    totalInterest: number;
    txs: TransactionRecord[];
  }> = [];
  const groupByKey = new Map<string, (typeof groups)[number]>();

  for (const tx of interestTxs) {
    const attributedMonth = inferInterestMonth(tx.date);
    const key = attributedMonth ?? tx.date;
    let grp = groupByKey.get(key);
    if (!grp) {
      grp = {
        key,
        attributedMonth,
        latestDate: tx.date,
        totalInterest: 0,
        txs: [],
      };
      groupByKey.set(key, grp);
      groups.push(grp);
    }
    if (tx.date > grp.latestDate) grp.latestDate = tx.date;
    grp.totalInterest += Math.abs(tx.amount);
    grp.txs.push(tx);
  }

  const latestGroup = groups[groups.length - 1];
  const prevGroup = groups.length >= 2 ? groups[groups.length - 2] : null;
  const lastInterestAmount = Number(latestGroup.totalInterest.toFixed(2));
  const lastInterestDate = latestGroup.latestDate;
  const lastInterestMonth = latestGroup.attributedMonth ?? latestDateMonthFallback(lastInterestDate);

  function latestDateMonthFallback(dateIso: string): string {
    return dateIso.slice(0, 7);
  }

  let windowStart: string | null = null;
  let windowEnd: string | null = null;

  if (latestGroup.attributedMonth) {
    windowStart = `${latestGroup.attributedMonth}-01`;
    windowEnd = lastDayOfMonthIso(latestGroup.attributedMonth);
  } else if (prevGroup) {
    const cycleDays = daysBetweenIso(prevGroup.latestDate, latestGroup.latestDate);
    if (cycleDays >= 20 && cycleDays <= 45) {
      windowStart = utcMsToIso(isoToUtcMs(prevGroup.latestDate) + 86_400_000);
      windowEnd = latestGroup.latestDate;
    }
  }

  if (!windowStart || !windowEnd || windowStart > windowEnd) {
    return {
      impliedApy: null,
      lastInterestAmount,
      lastInterestDate,
      lastInterestMonth,
      apyDelta: null,
      apyStatus: isMonitoredRate && acc.currentBalance >= 500 ? "pending_payout" : "untracked",
      interestEarnedYtd,
    };
  }

  const dayDeltaMap = new Map<string, number>();
  let latestTxDate = todayIso;
  for (const tx of postedTxs) {
    dayDeltaMap.set(tx.date, (dayDeltaMap.get(tx.date) ?? 0) + tx.amount);
    if (tx.date > latestTxDate) latestTxDate = tx.date;
  }

  const payoutOnDay = new Map<string, number>();
  for (const tx of latestGroup.txs) {
    payoutOnDay.set(tx.date, (payoutOnDay.get(tx.date) ?? 0) + Math.abs(tx.amount));
  }

  const walkStartDate = latestTxDate > windowEnd ? latestTxDate : windowEnd;
  let cursorMs = isoToUtcMs(walkStartDate);
  const windowStartMs = isoToUtcMs(windowStart);
  const windowEndMs = isoToUtcMs(windowEnd);
  let runningBalance = acc.currentBalance;
  let dollarDays = 0;
  let activeDays = 0;

  while (cursorMs >= windowStartMs) {
    const iso = utcMsToIso(cursorMs);
    if (cursorMs <= windowEndMs) {
      const prePayoutBal = Math.max(0, runningBalance - (payoutOnDay.get(iso) ?? 0));
      dollarDays += prePayoutBal;
      if (prePayoutBal > 0) activeDays += 1;
    }
    runningBalance += dayDeltaMap.get(iso) ?? 0;
    cursorMs -= 86_400_000;
  }

  const avgActiveBalance = activeDays > 0 ? dollarDays / activeDays : 0;
  let impliedApy: number | null = null;
  if (dollarDays > 0 && activeDays >= 10 && avgActiveBalance >= 200) {
    const nominalAnnualRate = (latestGroup.totalInterest / dollarDays) * 365;
    const rawApy = (Math.pow(1 + nominalAnnualRate / 365, 365) - 1) * 100;
    if (Number.isFinite(rawApy) && rawApy >= 0 && rawApy <= 50) {
      impliedApy = Number(rawApy.toFixed(2));
    }
  }

  if (!isMonitoredRate) {
    return {
      impliedApy,
      lastInterestAmount,
      lastInterestDate,
      lastInterestMonth,
      apyDelta: null,
      apyStatus: "untracked",
      interestEarnedYtd,
    };
  }

  const apyDelta = impliedApy !== null ? Number((impliedApy - apy).toFixed(2)) : null;
  const targetDailyNominal = 365 * (Math.pow(1 + apy / 100, 1 / 365) - 1);
  const expectedInterest = dollarDays * (targetDailyNominal / 365);
  const daysSincePayout = daysBetweenIso(lastInterestDate, todayIso);

  const canEvaluateDip =
    impliedApy !== null &&
    activeDays >= 14 &&
    avgActiveBalance >= 500 &&
    Math.max(latestGroup.totalInterest, expectedInterest) >= 1.0 &&
    daysSincePayout <= 60;

  let apyStatus: ApyMonitorStatus = "pending_payout";
  if (canEvaluateDip && impliedApy !== null) {
    const dropPctPts = apy - impliedApy;
    const relDrop = apy > 0 ? dropPctPts / apy : 0;
    apyStatus = dropPctPts >= 0.35 && relDrop >= 0.1 ? "dipped" : "ok";
  } else if (acc.currentBalance < 500) {
    apyStatus = "untracked";
  }

  return {
    impliedApy,
    lastInterestAmount,
    lastInterestDate,
    lastInterestMonth,
    apyDelta,
    apyStatus,
    interestEarnedYtd,
  };
}

export function computeCashYieldSummary(
  accounts: AccountRecord[],
  benchmarkApy = 4.2,
  options?: { transactions?: TransactionRecord[]; todayIso?: string }
): CashYieldSummary {
  const todayIso = options?.todayIso ?? getLocalIsoDate();
  const txByAcc = new Map<string, TransactionRecord[]>();
  for (const tx of options?.transactions ?? []) {
    if (!tx.accountId) continue;
    const arr = txByAcc.get(tx.accountId);
    if (arr) arr.push(tx);
    else txByAcc.set(tx.accountId, [tx]);
  }

  const depository = accounts.filter(
    (a) => !a.hidden && a.type === "depository" && a.currentBalance > 0
  );

  let totalCash = 0;
  let trackedYieldCash = 0;
  let projectedAnnualInterest = 0;
  let idleSavingsBalance = 0;
  let potentialExtraAnnualInterest = 0;
  let totalInterestEarnedYtd = 0;
  let dippedAccountCount = 0;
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

    const apyStats = computeAccountImpliedApy(acc, txByAcc.get(acc.id) ?? [], todayIso);
    totalInterestEarnedYtd += apyStats.interestEarnedYtd;
    if (apyStats.apyStatus === "dipped") dippedAccountCount += 1;

    return {
      accountId: acc.id,
      name: acc.name,
      subtype: acc.subtype,
      balance: Number(bal.toFixed(2)),
      apy,
      annualInterest,
      potentialAnnualInterest,
      isIdleSavings,
      ...apyStats,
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
    totalInterestEarnedYtd: Number(totalInterestEarnedYtd.toFixed(2)),
    dippedAccountCount,
    accounts: items,
  };
}

export function computeHysaSweepPlan(input: {
  cashYield: CashYieldSummary;
  emergencyRunway?: EmergencyFundSummary;
  safeToSpend?: SafeToSpendSummary;
  reserveMonths?: number;
  inFlightTransferAmount?: number;
}): {
  idleBalance: number;
  idleAccountNames: string[];
  reserveMonths: number;
  monthlySpendBaseline: number;
  targetReserveAmount: number;
  checkingCoveredAmount: number;
  reserveNeededFromSavings: number;
  safeToMove: number;
  destinationAccountName: string | null;
  destinationApy: number;
  currentWeightedIdleApy: number;
  projectedAnnualGain: number;
  projectedMonthlyGain: number;
  inFlightTransferAmount: number;
} | null {
  const idleAccounts = input.cashYield.accounts.filter((a) => a.isIdleSavings);
  if (idleAccounts.length === 0) return null;

  const idleBalance = Number(
    idleAccounts.reduce((s, a) => s + a.balance, 0).toFixed(2)
  );
  if (idleBalance <= 0) return null;

  const weightedIdleNumerator = idleAccounts.reduce(
    (s, a) => s + a.balance * (a.apy ?? 0.05),
    0
  );
  const currentWeightedIdleApy = Number((weightedIdleNumerator / idleBalance).toFixed(2));

  const bestHysa = [...input.cashYield.accounts]
    .filter((a) => !a.isIdleSavings && a.apy !== null && a.apy >= 3.0)
    .sort((a, b) => (b.apy ?? 0) - (a.apy ?? 0))[0];

  const destinationAccountName = bestHysa?.name ?? null;
  const destinationApy = bestHysa?.apy ?? input.cashYield.benchmarkApy;

  const reserveMonths = Math.max(0, input.reserveMonths ?? 1);
  const monthlySpendBaseline = Number(
    (
      (input.emergencyRunway?.avgMonthlySpend && input.emergencyRunway.avgMonthlySpend > 0
        ? input.emergencyRunway.avgMonthlySpend
        : input.safeToSpend?.upcomingBills30d) || 0
    ).toFixed(2)
  );
  const targetReserveAmount = Number((monthlySpendBaseline * reserveMonths).toFixed(2));
  const checkingCoveredAmount = Number(
    Math.max(0, input.safeToSpend?.checkingCash ?? 0).toFixed(2)
  );
  const reserveNeededFromSavings = Number(
    Math.max(0, targetReserveAmount - checkingCoveredAmount).toFixed(2)
  );
  const safeToMove = Number(
    Math.max(0, idleBalance - reserveNeededFromSavings).toFixed(2)
  );
  const spreadPct = Math.max(0, destinationApy - currentWeightedIdleApy);
  const projectedAnnualGain = Number((safeToMove * (spreadPct / 100)).toFixed(2));
  const projectedMonthlyGain = Number((projectedAnnualGain / 12).toFixed(2));

  return {
    idleBalance,
    idleAccountNames: idleAccounts.map((a) => a.name),
    reserveMonths,
    monthlySpendBaseline,
    targetReserveAmount,
    checkingCoveredAmount,
    reserveNeededFromSavings,
    safeToMove,
    destinationAccountName,
    destinationApy,
    currentWeightedIdleApy,
    projectedAnnualGain,
    projectedMonthlyGain,
    inFlightTransferAmount: Math.max(0, input.inFlightTransferAmount ?? 0),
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
  investmentInsights?: InvestmentInsightsSummary;
  creditHealth?: CreditHealthSummary;
  cardTrackers?: CardTrackersSummary;
  spendingAnomalies?: SpendingAnomalyRecord[];
  netWorthInsights?: {
    inFlightTransferAmount: number;
    inFlightDetail: string | null;
  };
  items?: Array<{ id: string; institutionName: string; status: string }>;
  dismissedAlertIds?: Iterable<string>;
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

  const POOLED_P2P = new Set(["apple cash", "apple cash sent", "venmo", "cash app", "paypal", "zelle"]);
  const allActiveExpenses = input.transactions
    .filter((t) => !t.isTransfer && !t.isExcluded && t.amount >= 5)
    .sort((a, b) => a.date.localeCompare(b.date));
  const monthExpenses = allActiveExpenses.filter((t) => t.date.startsWith(input.selectedMonth));

  const seenDup = new Set<string>();
  for (let i = 0; i < allActiveExpenses.length; i++) {
    const a = allActiveExpenses[i];
    if (POOLED_P2P.has(a.normalizedMerchant)) continue;
    for (let j = i + 1; j < allActiveExpenses.length; j++) {
      const b = allActiveExpenses[j];
      const dayDiff = dayDistanceIso(a.date, b.date);
      if (dayDiff > 2) break;
      if (!a.date.startsWith(input.selectedMonth) && !b.date.startsWith(input.selectedMonth)) continue;
      const dupKey = `${a.normalizedMerchant}:${a.amount.toFixed(2)}`;
      if (
        a.normalizedMerchant === b.normalizedMerchant &&
        Math.abs(a.amount - b.amount) < 0.01 &&
        !seenDup.has(dupKey)
      ) {
        seenDup.add(dupKey);
        alerts.push({
          id: `dup-${a.id}`,
          severity: "warning",
          kind: "duplicate",
          title: `Possible duplicate charge: ${a.merchantName || a.name}`,
          detail: `Two identical $${a.amount.toFixed(2)} charges on ${a.date} and ${b.date}.`,
          targetTab: "transactions",
          targetSearch: a.merchantName || a.name,
          dismissible: true,
        });
      }
    }
  }

  const threshold = input.largeTxThreshold ?? 500;
  const largeDiscretionary = monthExpenses
    .filter(
      (t) =>
        t.amount >= threshold &&
        t.category !== "Housing" &&
        t.category !== "Loans & Debt" &&
        t.category !== "P2P & Sent" &&
        t.category !== "Utilities"
    )
    .sort((a, b) => b.amount - a.amount || b.date.localeCompare(a.date))[0];
  if (largeDiscretionary) {
    alerts.push({
      id: `large-${largeDiscretionary.id}`,
      severity: "info",
      kind: "large_tx",
      title: `Large expense: ${largeDiscretionary.merchantName || largeDiscretionary.name} ($${Math.round(largeDiscretionary.amount)})`,
      detail: `${largeDiscretionary.category} charge on ${largeDiscretionary.date}.`,
      targetTab: "transactions",
      targetTxId: largeDiscretionary.id,
      dismissible: true,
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

  if (input.cashYield) {
    for (const cy of input.cashYield.accounts) {
      if (cy.apyStatus !== "dipped" || cy.impliedApy === null || cy.apy === null) continue;
      const drop = cy.apy - cy.impliedApy;
      const periodLabel = cy.lastInterestMonth
        ? formatMonthLabel(cy.lastInterestMonth).label
        : cy.lastInterestDate ?? "latest payout";
      alerts.push({
        id: `apy-dip-${cy.accountId}`,
        severity: drop >= 1.5 || cy.impliedApy < cy.apy * 0.6 ? "danger" : "warning",
        kind: "apy_dip",
        title: `${cy.name} APY dipped (~${cy.impliedApy.toFixed(2)}% vs ${cy.apy.toFixed(2)}%)`,
        detail: `${periodLabel} interest of $${(cy.lastInterestAmount ?? 0).toFixed(
          2
        )} implies ~${cy.impliedApy.toFixed(2)}% APY. Review or update rate in Accounts.`,
        targetTab: "accounts",
      });
    }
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

  if (input.investmentInsights?.hasRothAccount) {
    const activeRothSummary = input.investmentInsights.rothTaxYears.find(
      (r) => r.taxYear === input.investmentInsights!.activeRothTaxYear
    );
    if (activeRothSummary && activeRothSummary.overContributionAmount > 0) {
      alerts.push({
        id: `roth-over-${activeRothSummary.taxYear}`,
        severity: "danger",
        kind: "roth_limit",
        title: `Roth IRA ${activeRothSummary.taxYear} over IRS limit by $${Math.round(
          activeRothSummary.overContributionAmount
        ).toLocaleString()}`,
        detail: `Contributed $${Math.round(
          activeRothSummary.contributedYtd
        ).toLocaleString()} vs. $${activeRothSummary.annualLimit.toLocaleString()} limit.`,
        targetTab: "accounts",
      });
    }

    if (input.investmentInsights.rothUninvestedCash >= 100) {
      const tickers = input.investmentInsights.rothUninvestedItems
        .map((i) => i.ticker || i.name)
        .slice(0, 2)
        .join(", ");
      alerts.push({
        id: "uninvested-roth-cash",
        severity: "info",
        kind: "uninvested_roth_cash",
        title: `$${Math.round(input.investmentInsights.rothUninvestedCash).toLocaleString()} uninvested cash in Roth IRA`,
        detail: `Sitting in settlement/core (${tickers || "Core Cash"}) — ready to allocate toward target funds.`,
        targetTab: "accounts",
      });
    }
  }

  if (input.creditHealth) {
    if (
      input.creditHealth.overallUtilizationPct !== null &&
      input.creditHealth.overallUtilizationPct > 30
    ) {
      alerts.push({
        id: "credit-utilization-high",
        severity: input.creditHealth.overallUtilizationPct > 50 ? "danger" : "warning",
        kind: "credit_util",
        title: `Credit utilization at ${input.creditHealth.overallUtilizationPct}%`,
        detail: `Pay $${Math.round(
          input.creditHealth.payDownTo30Pct
        ).toLocaleString()} to drop below 30% ($${Math.round(
          input.creditHealth.payDownTo10Pct
        ).toLocaleString()} for optimal <10%).`,
        targetTab: "accounts",
      });
    }
    const liquidCashShortfall = Number(
      Math.max(0, input.creditHealth.totalStatementsDue - input.safeToSpend.liquidCash).toFixed(2)
    );
    if (liquidCashShortfall >= 50) {
      alerts.push({
        id: "statement-coverage-shortfall",
        severity: "warning",
        kind: "statement_shortfall",
        title: `Liquid cash is $${Math.round(liquidCashShortfall).toLocaleString()} short for upcoming card statements`,
        detail: `Unpaid card statements/balances ($${Math.round(
          input.creditHealth.totalStatementsDue
        ).toLocaleString()}) exceed total liquid cash ($${Math.round(
          input.safeToSpend.liquidCash
        ).toLocaleString()}).`,
        targetTab: "accounts",
      });
    }
  }

  if (input.netWorthInsights && input.netWorthInsights.inFlightTransferAmount >= 500) {
    alerts.push({
      id: "transfer-in-transit",
      severity: "info",
      kind: "transfer_in_transit",
      title: `~$${Math.round(input.netWorthInsights.inFlightTransferAmount).toLocaleString()} likely in transit between accounts`,
      detail:
        input.netWorthInsights.inFlightDetail ||
        "Safe to Spend & Net Worth reflect cash that left the source bank before destination settlement.",
      targetTab: "accounts",
    });
  }

  for (const item of input.items ?? []) {
    if (item.status !== "error") continue;
    alerts.push({
      id: `bank-error-${item.id}`,
      severity: "danger",
      kind: "bank_sync_error",
      title: `${item.institutionName} needs reconnection`,
      detail: "Plaid reported a sync error. Reconnect in Accounts so balances stay current.",
      targetTab: "accounts",
    });
  }

  if (input.spendingAnomalies && input.spendingAnomalies.length > 0) {
    const budgetLimitedCats = new Set(
      input.categoryBreakdown.filter((c) => (c.effectiveBudgetLimit ?? c.budgetLimit ?? 0) > 0).map((c) => c.category)
    );
    const unbudgetedTop = input.spendingAnomalies.find((a) => !budgetLimitedCats.has(a.category));
    if (unbudgetedTop) {
      alerts.push({
        id: `anomaly-${unbudgetedTop.category}`,
        severity: "info",
        kind: "spending_anomaly",
        title: `${unbudgetedTop.category} is +${unbudgetedTop.pctAboveAvg}% above 3-mo avg`,
        detail: `Spent $${Math.round(
          unbudgetedTop.selectedMonthSpent
        ).toLocaleString()} vs. $${Math.round(unbudgetedTop.trailing3MoAvg).toLocaleString()} baseline (+$${Math.round(
          unbudgetedTop.deltaAmount
        ).toLocaleString()}).`,
        targetTab: "reports",
        targetCategory: unbudgetedTop.category,
        dismissible: true,
      });
    }
  }

  if (input.cardTrackers && input.cardTrackers.cards.length > 0) {
    for (const card of input.cardTrackers.cards) {
      if (card.status === "canceled") continue;

      if (
        !card.bonusEarned &&
        card.bonusRemaining !== null &&
        card.bonusRemaining > 0 &&
        card.daysLeftForBonus !== null &&
        card.daysLeftForBonus >= 0 &&
        card.daysLeftForBonus <= 30
      ) {
        alerts.push({
          id: `card-bonus-${card.id}`,
          severity: card.daysLeftForBonus <= 7 ? "danger" : "warning",
          kind: "card_bonus_deadline",
          title: `${card.cardName}: $${Math.round(card.bonusRemaining).toLocaleString()} left for bonus (${card.daysLeftForBonus}d)`,
          detail: card.dailyPaceNeeded
            ? `About $${Math.ceil(card.dailyPaceNeeded)}/day needed before ${card.effectiveBonusDeadline}.`
            : `Bonus deadline: ${card.effectiveBonusDeadline}.`,
          targetTab: "accounts",
        });
      }

      if (card.annualFee > 0 && card.isRenewalSoon && card.daysUntilRenewal !== null) {
        const timing =
          card.daysUntilRenewal === 0
            ? "renews today"
            : card.daysUntilRenewal > 0
              ? `renews in ${card.daysUntilRenewal}d`
              : `renewed ${Math.abs(card.daysUntilRenewal)}d ago`;
        alerts.push({
          id: `card-renewal-${card.id}`,
          severity: "warning",
          kind: "card_renewal",
          title: `${card.cardName} ($${Math.round(card.annualFee)} fee) ${timing}`,
          detail: `Decide whether to keep, downgrade, or cancel (renewal: ${card.effectiveRenewalDate}).`,
          targetTab: "accounts",
        });
      }

      if (card.isInactive) {
        const idleText =
          card.daysSinceLastActivity !== null
            ? `${card.daysSinceLastActivity} days without a purchase`
            : `No purchases tracked since ${card.openedDate ?? "opening"}`;
        alerts.push({
          id: `card-inactive-${card.id}`,
          severity: "info",
          kind: "card_inactive",
          title: `${card.cardName} may go inactive`,
          detail: `${idleText} — consider a small purchase to keep it open (or mute in Card Perks & Tracker).`,
          targetTab: "accounts",
        });
      }
    }
  }

  const dismissedSet = new Set(input.dismissedAlertIds ?? []);
  const SEVERITY_RANK: Record<SmartAlertRecord["severity"], number> = {
    danger: 0,
    warning: 1,
    info: 2,
  };
  const getAlertPriority = (a: SmartAlertRecord): number => {
    if (a.kind === "transfer_in_transit") return 1;
    if (a.kind === "over_budget") {
      const m = a.title.match(/over budget by \$([\d,]+)/i);
      if (m && Number(m[1].replace(/,/g, "")) < 10) return 2;
    }
    return SEVERITY_RANK[a.severity];
  };
  return alerts
    .filter((a) => !dismissedSet.has(a.id))
    .sort((a, b) => getAlertPriority(a) - getAlertPriority(b))
    .slice(0, 10);
}

const CASH_EQUIVALENT_TICKERS = new Set([
  "SPAXX",
  "FDRXX",
  "FDLXX",
  "FCASH",
  "FZFXX",
  "VMFXX",
  "VMMXX",
  "SWVXX",
  "SNVXX",
  "SPRXX",
  "SNOXX",
  "TTTXX",
  "USDXX",
  "CORE",
]);

const TAX_BUCKET_LABELS: Record<TaxBucketKind, string> = {
  tax_free: "Tax-Free (Roth)",
  tax_deferred: "Tax-Deferred Retirement",
  taxable: "Taxable Brokerage",
};

/**
 * Official IRS Roth IRA annual contribution caps by tax year.
 */
export function getRothAnnualLimit(
  taxYear: number,
  isCatchUp50: boolean
): { annualLimit: number; standardLimit: number; catchUpAllowance: number } {
  const standardLimit = taxYear >= 2026 ? 7500 : taxYear >= 2024 ? 7000 : taxYear === 2023 ? 6500 : 6000;
  const catchUpAllowance = taxYear >= 2026 ? 1100 : 1000;
  return {
    standardLimit,
    catchUpAllowance: isCatchUp50 ? catchUpAllowance : 0,
    annualLimit: standardLimit + (isCatchUp50 ? catchUpAllowance : 0),
  };
}

export function classifyTaxBucket(account: Pick<AccountRecord, "subtype" | "name">): TaxBucketKind {
  const combined = `${account.subtype ?? ""} ${account.name}`.toLowerCase();
  if (/\broth\b/.test(combined)) return "tax_free";
  if (
    /\b(ira|401k|403b|457b|tsp|sep|simple|pension|annuity|retirement|rollover)\b/.test(combined) ||
    /\b(401|403|457)\s*\([kb]\)/i.test(combined)
  ) {
    return "tax_deferred";
  }
  return "taxable";
}

export function isCashEquivalentHolding(
  holding: Pick<InvestmentHoldingRecord, "type" | "ticker" | "name" | "value">
): boolean {
  if (holding.value <= 0) return false;
  const type = (holding.type ?? "").toLowerCase();
  const ticker = (holding.ticker ?? "").toUpperCase().trim();
  const name = holding.name.toLowerCase();

  if (type === "cash") return true;
  if (ticker && CASH_EQUIVALENT_TICKERS.has(ticker)) return true;
  if (/\b(cash|money market|government cash reserves|treasury only money|settlement|sweep)\b/i.test(name)) {
    return true;
  }
  return false;
}

export function classifyHoldingAssetClass(
  holding: Pick<InvestmentHoldingRecord, "type" | "ticker" | "name" | "value">
): string {
  if (isCashEquivalentHolding(holding)) return "Cash & Money Market";
  const type = (holding.type ?? "").toLowerCase();
  if (type === "etf") return "ETFs";
  if (type === "mutual fund" || type === "mutual_fund") return "Mutual Funds";
  if (type === "equity") return "Stocks";
  if (type === "fixed income" || /\b(bond|treasury|fixed income)\b/i.test(holding.name)) {
    return "Bonds & Fixed Income";
  }
  if (type === "cryptocurrency" || type === "crypto") return "Crypto";
  return "Other";
}

function getInvestmentTxContributionDelta(itx: InvestmentTransactionRecord): number {
  const t = itx.type.toLowerCase();
  const sub = (itx.subtype ?? "").toLowerCase();
  const nm = itx.name.toLowerCase();

  if (t === "buy" || t === "sell" || t === "cancel" || t === "fee") return 0;
  if (
    sub.includes("dividend") ||
    sub.includes("interest") ||
    sub.includes("capital gain") ||
    sub.includes("split") ||
    sub.includes("merger") ||
    sub.includes("spin")
  ) {
    return 0;
  }

  if (sub === "withdrawal" || sub === "distribution") {
    return itx.amount >= 0 ? -Math.abs(itx.amount) : 0;
  }

  if (sub === "contribution") {
    if (/\b(reversal|withdraw|distribution|fee)\b/i.test(nm) && itx.amount > 0) {
      return -Math.abs(itx.amount);
    }
    return Math.abs(itx.amount);
  }

  if (sub === "deposit" && t === "cash") {
    return Math.abs(itx.amount);
  }

  if (
    (t === "cash" || t === "transfer") &&
    itx.amount < 0 &&
    !/\b(dividend|interest|reinvest|split|merger|journal|spin|rebate|rollover|conversion|roth\s*conv|acats|in[- ]?kind|recharacteriz\w*|internal\s*transfer|transfer\s*(?:from|in))\b/i.test(
      `${sub} ${nm}`
    )
  ) {
    return Math.abs(itx.amount);
  }

  return 0;
}

function getInvestmentTxDividendAmount(
  itx: InvestmentTransactionRecord,
  cashDividendSignatures: Set<string>
): number {
  const t = itx.type.toLowerCase();
  const sub = (itx.subtype ?? "").toLowerCase();
  const nm = itx.name.toLowerCase();

  const isDivSub =
    sub === "dividend" ||
    sub === "qualified dividend" ||
    sub === "non-qualified dividend" ||
    sub === "interest" ||
    sub === "short-term capital gain" ||
    sub === "long-term capital gain";

  if (t === "cash" && (isDivSub || /\b(dividend|interest received)\b/i.test(nm))) {
    return Math.abs(itx.amount);
  }

  // Only count reinvestment buy if no corresponding cash dividend exists in the same account/date/amount
  if (t === "buy" && (sub === "dividend reinvestment" || sub === "interest reinvestment")) {
    const key = `${itx.accountId}:${itx.date}:${Math.abs(itx.amount).toFixed(2)}`;
    if (!cashDividendSignatures.has(key)) {
      return Math.abs(itx.amount);
    }
  }

  return 0;
}

function dayDistanceIso(a: string, b: string): number {
  const ta = new Date(`${a.slice(0, 10)}T12:00:00Z`).getTime();
  const tb = new Date(`${b.slice(0, 10)}T12:00:00Z`).getTime();
  return Math.abs(ta - tb) / 86_400_000;
}

export interface NormalizedContributionEvent {
  date: string;
  taxYear: number;
  bucket: "tax_free" | "taxable_or_other";
  amount: number; // >0 inflow, <0 withdrawal
  source: "investment_tx" | "bank_transfer";
}

export function extractDeduplicatedContributions(input: {
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  investmentTransactions: InvestmentTransactionRecord[];
}): NormalizedContributionEvent[] {
  const visibleInvAccounts = input.accounts.filter((a) => !a.hidden && a.type === "investment");
  const accById = new Map(visibleInvAccounts.map((a) => [a.id, a]));
  const hasVisibleInvestmentAcc = visibleInvAccounts.length > 0;

  const events: NormalizedContributionEvent[] = [];
  const syncedBuckets: Array<{ bucket: "tax_free" | "taxable_or_other"; date: string; absAmt: number }> = [];

  for (const itx of input.investmentTransactions) {
    const acc = accById.get(itx.accountId);
    if (!acc) continue;
    const delta = getInvestmentTxContributionDelta(itx);
    if (Math.abs(delta) < 0.01) continue;

    const bucket = classifyTaxBucket(acc) === "tax_free" ? "tax_free" : "taxable_or_other";
    const resolvedTaxYear = itx.taxYear ?? Number(itx.date.slice(0, 4));
    events.push({
      date: itx.date,
      taxYear: Number.isFinite(resolvedTaxYear) ? resolvedTaxYear : Number(itx.date.slice(0, 4)),
      bucket,
      amount: Number(delta.toFixed(2)),
      source: "investment_tx",
    });

    if (delta > 0) {
      syncedBuckets.push({ bucket, date: itx.date, absAmt: Math.abs(delta) });
    }
  }

  // Fallback / attribution from bank-side outflows (checking -> Fidelity Roth/Brokerage) when not already matched
  const bankAccMap = new Map(input.accounts.map((a) => [a.id, a]));
  for (const tx of input.transactions) {
    if (tx.isExcluded || tx.amount <= 0) continue;
    const srcAcc = bankAccMap.get(tx.accountId);
    if (srcAcc && srcAcc.type === "investment") continue;

    const text = `${tx.name} ${tx.merchantName ?? ""} ${tx.notes ?? ""}`;
    const hasRothTagOrText = Boolean(tx.tags?.includes("roth")) || /\broth\b/i.test(text);
    const isBrokerageOutflow =
      tx.category === "Investments" ||
      (tx.isTransfer &&
        hasVisibleInvestmentAcc &&
        /\b(fidelity|fid\s*bkg|vanguard|schwab|robinhood|wealthfront|betterment|etrade)\b/i.test(text));

    if (!hasRothTagOrText && !isBrokerageOutflow) continue;

    const bucket: "tax_free" | "taxable_or_other" = hasRothTagOrText ? "tax_free" : "taxable_or_other";
    const matched = syncedBuckets.some(
      (s) =>
        Math.abs(s.absAmt - tx.amount) <= 1.0 &&
        dayDistanceIso(s.date, tx.date) <= 7 &&
        (bucket === "tax_free" ? s.bucket === "tax_free" : true)
    );
    if (matched) continue;

    events.push({
      date: tx.date,
      taxYear: Number(tx.date.slice(0, 4)),
      bucket,
      amount: Number(tx.amount.toFixed(2)),
      source: "bank_transfer",
    });
  }

  return events;
}

export function computePeriodInvestmentFlows(input: {
  periodPrefix: string; // YYYY-MM or YYYY
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  investmentTransactions: InvestmentTransactionRecord[];
}): { rothAmount: number; brokerageAmount: number } {
  const events = extractDeduplicatedContributions({
    accounts: input.accounts,
    transactions: input.transactions,
    investmentTransactions: input.investmentTransactions,
  });

  let rothAmount = 0;
  let brokerageAmount = 0;
  for (const ev of events) {
    if (!ev.date.startsWith(input.periodPrefix) || ev.amount <= 0) continue;
    if (ev.bucket === "tax_free") rothAmount += ev.amount;
    else brokerageAmount += ev.amount;
  }

  return {
    rothAmount: Number(rothAmount.toFixed(2)),
    brokerageAmount: Number(brokerageAmount.toFixed(2)),
  };
}

export function projectCompoundGrowth(input: {
  currentBalance: number;
  monthlyContribution: number;
  annualReturnPct: number;
  years: number;
  startYear?: number;
}): CompoundGrowthPoint[] {
  const years = Math.max(1, Math.min(60, Math.round(input.years || 25)));
  const startYear = input.startYear ?? Number(getLocalIsoDate().slice(0, 4));
  const initial = Math.max(0, Number(input.currentBalance) || 0);
  const monthly = Math.max(0, Number(input.monthlyContribution) || 0);
  const annualRate = Math.max(0, Number(input.annualReturnPct) || 0) / 100;
  const rMonth = annualRate / 12;

  const points: CompoundGrowthPoint[] = [
    {
      yearOffset: 0,
      year: startYear,
      balance: Number(initial.toFixed(2)),
      principal: Number(initial.toFixed(2)),
      earnings: 0,
    },
  ];

  let balance = initial;
  let principal = initial;

  for (let y = 1; y <= years; y++) {
    for (let m = 0; m < 12; m++) {
      balance = balance * (1 + rMonth) + monthly;
      principal += monthly;
    }
    points.push({
      yearOffset: y,
      year: startYear + y,
      balance: Number(balance.toFixed(2)),
      principal: Number(principal.toFixed(2)),
      earnings: Number(Math.max(0, balance - principal).toFixed(2)),
    });
  }

  return points;
}

export function computeInvestmentInsights(input: {
  accounts: AccountRecord[];
  holdings: InvestmentHoldingRecord[];
  transactions: TransactionRecord[];
  investmentTransactions: InvestmentTransactionRecord[];
  rothSettings?: RothSettingsRecord;
  todayIso?: string;
}): InvestmentInsightsSummary {
  const todayIso = input.todayIso ?? getLocalIsoDate();
  const currentYear = Number(todayIso.slice(0, 4));
  const currentMonthNum = Number(todayIso.slice(5, 7));
  const currentDayNum = Number(todayIso.slice(8, 10));
  const priorYearWindowOpen = currentMonthNum < 4 || (currentMonthNum === 4 && currentDayNum <= 15);

  const visibleInvAccounts = input.accounts.filter((a) => !a.hidden && a.type === "investment");
  const totalInvestments = visibleInvAccounts.reduce((s, a) => s + a.currentBalance, 0);

  const holdingsByAcc = new Map<string, InvestmentHoldingRecord[]>();
  for (const h of input.holdings) {
    const arr = holdingsByAcc.get(h.accountId) ?? [];
    arr.push(h);
    holdingsByAcc.set(h.accountId, arr);
  }

  const bucketMap = new Map<TaxBucketKind, TaxBucketSummary>([
    [
      "tax_free",
      {
        bucket: "tax_free",
        label: TAX_BUCKET_LABELS.tax_free,
        balance: 0,
        pctOfInvestments: 0,
        costBasis: null,
        gainLoss: null,
        accounts: [],
      },
    ],
    [
      "tax_deferred",
      {
        bucket: "tax_deferred",
        label: TAX_BUCKET_LABELS.tax_deferred,
        balance: 0,
        pctOfInvestments: 0,
        costBasis: null,
        gainLoss: null,
        accounts: [],
      },
    ],
    [
      "taxable",
      {
        bucket: "taxable",
        label: TAX_BUCKET_LABELS.taxable,
        balance: 0,
        pctOfInvestments: 0,
        costBasis: null,
        gainLoss: null,
        accounts: [],
      },
    ],
  ]);

  let totalCostBasisSum = 0;
  let totalGainLossValueSum = 0;
  let hasAnyCostBasis = false;
  let totalHoldingsValue = 0;
  const impliedCoreCashByAcc = new Map<string, number>();

  for (const acc of visibleInvAccounts) {
    const kind = classifyTaxBucket(acc);
    const bucket = bucketMap.get(kind)!;
    const accHoldings = holdingsByAcc.get(acc.id) ?? [];

    let accBasis = 0;
    let accGainVal = 0;
    let accHasBasis = false;
    let accHoldingsVal = 0;
    for (const h of accHoldings) {
      accHoldingsVal += h.value;
      // Cash/money-market sweep holdings (e.g. SPAXX) are par $1 cash — never treat $0/null basis as gain.
      if (
        !isCashEquivalentHolding(h) &&
        h.costBasis !== null &&
        Number.isFinite(h.costBasis) &&
        h.costBasis > 0
      ) {
        accBasis += h.costBasis;
        accGainVal += h.value;
        accHasBasis = true;
      }
    }

    if (acc.currentBalance > accHoldingsVal + 0.01) {
      impliedCoreCashByAcc.set(acc.id, Number((acc.currentBalance - accHoldingsVal).toFixed(2)));
    }

    const accGainLoss = accHasBasis ? Number((accGainVal - accBasis).toFixed(2)) : null;
    if (accHasBasis) {
      hasAnyCostBasis = true;
      totalCostBasisSum += accBasis;
      totalGainLossValueSum += accGainVal;
      bucket.costBasis = Number(((bucket.costBasis ?? 0) + accBasis).toFixed(2));
      bucket.gainLoss = Number(((bucket.gainLoss ?? 0) + (accGainLoss ?? 0)).toFixed(2));
    }

    bucket.balance = Number((bucket.balance + acc.currentBalance).toFixed(2));
    bucket.accounts.push({
      accountId: acc.id,
      name: acc.name,
      mask: acc.mask,
      subtype: acc.subtype,
      balance: Number(acc.currentBalance.toFixed(2)),
      holdingCount: accHoldings.length,
      gainLoss: accGainLoss,
    });
  }

  const taxBuckets = Array.from(bucketMap.values())
    .filter((b) => b.accounts.length > 0)
    .map((b) => ({
      ...b,
      pctOfInvestments:
        totalInvestments > 0 ? Number(((b.balance / totalInvestments) * 100).toFixed(1)) : 0,
    }))
    .sort((a, b) => b.balance - a.balance);

  // Asset Mix & Uninvested Roth Cash across holdings belonging to visible accounts (+ implied core cash)
  const visibleAccIds = new Set(visibleInvAccounts.map((a) => a.id));
  const rothAccIds = new Set(
    visibleInvAccounts.filter((a) => classifyTaxBucket(a) === "tax_free").map((a) => a.id)
  );
  const visibleHoldings = input.holdings.filter((h) => visibleAccIds.has(h.accountId));
  totalHoldingsValue = visibleHoldings.reduce((s, h) => s + Math.max(0, h.value), 0);

  const assetClassAgg = new Map<string, { value: number; count: number }>();
  const rothUninvestedItems: UninvestedCashHoldingItem[] = [];
  let rothUninvestedCash = 0;

  for (const h of visibleHoldings) {
    if (h.value > 0) {
      const cls = classifyHoldingAssetClass(h);
      const prev = assetClassAgg.get(cls) ?? { value: 0, count: 0 };
      prev.value += h.value;
      prev.count += 1;
      assetClassAgg.set(cls, prev);
    }
    if (rothAccIds.has(h.accountId) && isCashEquivalentHolding(h)) {
      rothUninvestedCash += h.value;
      rothUninvestedItems.push({
        holdingId: h.id,
        accountId: h.accountId,
        accountName: h.accountName,
        ticker: h.ticker,
        name: h.name,
        value: Number(h.value.toFixed(2)),
      });
    }
  }

  for (const acc of visibleInvAccounts) {
    const impliedCash = impliedCoreCashByAcc.get(acc.id) ?? 0;
    if (impliedCash <= 0.01) continue;
    totalHoldingsValue += impliedCash;
    const prev = assetClassAgg.get("Cash & Money Market") ?? { value: 0, count: 0 };
    prev.value += impliedCash;
    prev.count += 1;
    assetClassAgg.set("Cash & Money Market", prev);
    if (rothAccIds.has(acc.id)) {
      rothUninvestedCash += impliedCash;
      rothUninvestedItems.push({
        holdingId: `implied-core-${acc.id}`,
        accountId: acc.id,
        accountName: acc.name,
        ticker: "CASH",
        name: "Core Settlement Cash",
        value: impliedCash,
      });
    }
  }

  const assetMix: AssetClassSlice[] = Array.from(assetClassAgg.entries())
    .map(([assetClass, info]) => ({
      assetClass,
      value: Number(info.value.toFixed(2)),
      pct: totalHoldingsValue > 0 ? Number(((info.value / totalHoldingsValue) * 100).toFixed(1)) : 0,
      holdingCount: info.count,
    }))
    .sort((a, b) => b.value - a.value);

  // Roth IRA contribution & tax-year limits
  const settings: RothSettingsRecord = input.rothSettings ?? {
    isCatchUp50: false,
    priorContributionsBasis: 0,
    expectedReturnPct: 8,
    yearsToRetirement: 25,
    updatedAt: 0,
  };

  const contributionEvents = extractDeduplicatedContributions({
    accounts: input.accounts,
    transactions: input.transactions,
    investmentTransactions: input.investmentTransactions,
  });

  const rothEvents = contributionEvents.filter((e) => e.bucket === "tax_free");
  const rothByYear = new Map<number, { net: number; count: number }>();
  let rothTrackedContributions = 0;

  for (const ev of rothEvents) {
    rothTrackedContributions += ev.amount;
    const prev = rothByYear.get(ev.taxYear) ?? { net: 0, count: 0 };
    prev.net += ev.amount;
    if (ev.amount > 0) prev.count += 1;
    rothByYear.set(ev.taxYear, prev);
  }

  const yearsToBuild = new Set<number>([currentYear]);
  if (priorYearWindowOpen || rothByYear.has(currentYear - 1)) {
    yearsToBuild.add(currentYear - 1);
  }
  for (const yr of rothByYear.keys()) {
    if (yr >= currentYear - 2 && yr <= currentYear + 1) yearsToBuild.add(yr);
  }

  const rothTaxYears: RothTaxYearSummary[] = Array.from(yearsToBuild)
    .sort((a, b) => b - a)
    .map((taxYear) => {
      const limits = getRothAnnualLimit(taxYear, settings.isCatchUp50);
      const rec = rothByYear.get(taxYear) ?? { net: 0, count: 0 };
      const contributedYtd = Number(Math.max(0, rec.net).toFixed(2));
      const remainingRoom = Number(Math.max(0, limits.annualLimit - contributedYtd).toFixed(2));
      const overContributionAmount = Number(Math.max(0, contributedYtd - limits.annualLimit).toFixed(2));
      const pctOfLimit =
        limits.annualLimit > 0 ? Number(((contributedYtd / limits.annualLimit) * 100).toFixed(1)) : 0;

      const isPriorWindow = taxYear === currentYear - 1 && priorYearWindowOpen;
      const monthsLeftInYear =
        taxYear > currentYear
          ? 12
          : taxYear === currentYear
            ? Math.max(1, 13 - currentMonthNum)
            : isPriorWindow
              ? Math.max(1, 4 - currentMonthNum + (currentDayNum <= 15 ? 1 : 0))
              : 0;

      const suggestedMonthlyPace =
        monthsLeftInYear > 0 && remainingRoom > 0
          ? Number((remainingRoom / monthsLeftInYear).toFixed(2))
          : 0;
      const periodsBiweekly = Math.max(1, monthsLeftInYear * 2);
      const suggestedBiweeklyPace =
        monthsLeftInYear > 0 && remainingRoom > 0
          ? Number((remainingRoom / periodsBiweekly).toFixed(2))
          : 0;

      return {
        taxYear,
        annualLimit: limits.annualLimit,
        standardLimit: limits.standardLimit,
        catchUpAllowance: limits.catchUpAllowance,
        isCatchUp50: settings.isCatchUp50,
        contributedYtd,
        remainingRoom,
        overContributionAmount,
        pctOfLimit,
        monthsLeftInYear,
        suggestedMonthlyPace,
        suggestedBiweeklyPace,
        taxDayDeadline: `${taxYear + 1}-04-15`,
        isPriorYearWindowOpen: isPriorWindow,
        contributionCount: rec.count,
      };
    });

  // Dividends across visible investment transactions
  const cashDivSigs = buildCashDividendSignatures(input.investmentTransactions, visibleAccIds);

  let dividendsYtd = 0;
  let dividendsAllTime = 0;
  for (const itx of input.investmentTransactions) {
    if (!visibleAccIds.has(itx.accountId)) continue;
    const divAmt = getInvestmentTxDividendAmount(itx, cashDivSigs);
    if (divAmt <= 0) continue;
    dividendsAllTime += divAmt;
    if (itx.date.startsWith(String(currentYear))) {
      dividendsYtd += divAmt;
    }
  }

  const rothBucket = bucketMap.get("tax_free");
  const rothBalance = Number((rothBucket?.balance ?? 0).toFixed(2));
  const trackedClamped = Number(Math.max(0, rothTrackedContributions).toFixed(2));
  const rothPrincipalBasis = Number(
    (trackedClamped + settings.priorContributionsBasis).toFixed(2)
  );
  const rothEstimatedEarnings = Number((rothBalance - rothPrincipalBasis).toFixed(2));

  const currentYearSummary = rothTaxYears.find((y) => y.taxYear === currentYear);
  const defaultMonthlyForProjection =
    currentYearSummary && currentYearSummary.suggestedMonthlyPace > 0
      ? Math.min(currentYearSummary.annualLimit / 12, currentYearSummary.suggestedMonthlyPace)
      : getRothAnnualLimit(currentYear, settings.isCatchUp50).annualLimit / 12;

  const rothGrowthProjection = projectCompoundGrowth({
    currentBalance: rothBalance,
    monthlyContribution: defaultMonthlyForProjection,
    annualReturnPct: settings.expectedReturnPct,
    years: settings.yearsToRetirement,
    startYear: currentYear,
  });

  const totalGainLoss = hasAnyCostBasis
    ? Number((totalGainLossValueSum - totalCostBasisSum).toFixed(2))
    : null;

  return {
    totalInvestments: Number(totalInvestments.toFixed(2)),
    totalHoldingsValue: Number(totalHoldingsValue.toFixed(2)),
    totalCostBasis: hasAnyCostBasis ? Number(totalCostBasisSum.toFixed(2)) : null,
    totalGainLoss,
    taxBuckets,
    assetMix,
    hasRothAccount: rothAccIds.size > 0,
    rothBalance,
    rothPrincipalBasis,
    rothTrackedContributions: trackedClamped,
    rothPriorContributionsBasis: settings.priorContributionsBasis,
    rothEstimatedEarnings,
    rothUninvestedCash: Number(rothUninvestedCash.toFixed(2)),
    rothUninvestedItems,
    rothTaxYears,
    activeRothTaxYear: currentYear,
    dividendsYtd: Number(dividendsYtd.toFixed(2)),
    dividendsAllTime: Number(dividendsAllTime.toFixed(2)),
    rothGrowthProjection,
  };
}

function buildCashDividendSignatures(
  investmentTransactions: InvestmentTransactionRecord[],
  visibleAccIds: Set<string>
): Set<string> {
  const sigs = new Set<string>();
  for (const itx of investmentTransactions) {
    if (!visibleAccIds.has(itx.accountId)) continue;
    const t = itx.type.toLowerCase();
    const sub = (itx.subtype ?? "").toLowerCase();
    if (
      t === "cash" &&
      (sub.includes("dividend") || sub.includes("interest") || sub.includes("capital gain"))
    ) {
      sigs.add(`${itx.accountId}:${itx.date}:${Math.abs(itx.amount).toFixed(2)}`);
    }
  }
  return sigs;
}

/**
 * Computes Credit Card utilization (overall & per-card), paydown targets for <30% and <10%,
 * checking statement autopay coverage, and trailing 12-month annual card fees.
 */
export function computeCreditHealth(input: {
  accounts: AccountRecord[];
  liabilities: Array<{
    accountId: string;
    apr: number | null;
    minimumPayment: number | null;
    nextDueDate: string | null;
    lastStatementBalance: number | null;
  }>;
  transactions: TransactionRecord[];
  todayIso?: string;
}): CreditHealthSummary | undefined {
  const creditCards = input.accounts.filter((a) => !a.hidden && a.type === "credit");
  if (creditCards.length === 0) return undefined;

  const todayIso = input.todayIso ?? getLocalIsoDate();
  const cutoffDt = new Date(`${todayIso}T12:00:00Z`);
  cutoffDt.setUTCDate(cutoffDt.getUTCDate() - 365);
  const cutoffIso = cutoffDt.toISOString().slice(0, 10);

  const liabMap = new Map(input.liabilities.map((l) => [l.accountId, l]));

  let checkingAvailable = 0;
  for (const acc of input.accounts) {
    if (acc.hidden || acc.type !== "depository") continue;
    const sub = (acc.subtype ?? "").toLowerCase();
    if (sub === "checking" || acc.name.toLowerCase().includes("checking")) {
      checkingAvailable += Math.max(0, acc.availableBalance ?? acc.currentBalance);
    }
  }

  let totalCreditBalance = 0;
  let totalCreditLimit = 0;
  let totalStatementsDue = 0;
  let trailingAnnualFeesTotal = 0;

  const cards: CreditCardHealthItem[] = creditCards.map((card) => {
    const bal = Number(Math.max(0, card.currentBalance).toFixed(2));
    const lim = card.limitAmount && card.limitAmount > 0 ? Number(card.limitAmount.toFixed(2)) : null;
    const util = lim ? Number(((bal / lim) * 100).toFixed(1)) : null;
    const payDownTo30 = lim ? Number(Math.max(0, bal - lim * 0.3).toFixed(2)) : 0;
    const payDownTo10 = lim ? Number(Math.max(0, bal - lim * 0.1).toFixed(2)) : 0;
    const liab = liabMap.get(card.id);

    let annualFees12m = 0;
    let annualSpend12m = 0;
    for (const tx of input.transactions) {
      if (tx.accountId !== card.id || tx.isTransfer || tx.isExcluded || tx.amount <= 0) continue;
      if (tx.date < cutoffIso || tx.date > todayIso) continue;
      const net = getEffectiveExpenseAmount(tx);
      annualSpend12m += net;
      const isFeeDesc =
        /\b(annual\s*fee|membership\s*fee|card\s*fee|renewal\s*fee)\b/i.test(tx.name) &&
        !/\b(late|interest|finance|overlimit|atm|foreign)\b/i.test(tx.name);
      if (isFeeDesc || (tx.category === "Fees & Interest" && /\bannual|membership\b/i.test(tx.name))) {
        annualFees12m += net;
      }
    }

    totalCreditBalance += bal;
    if (lim) totalCreditLimit += lim;
    // Cap reported statement balance by current balance so already-paid statements don't trigger false shortfalls.
    const stmtDue =
      liab?.lastStatementBalance !== null && liab?.lastStatementBalance !== undefined
        ? Math.min(bal, Math.max(0, liab.lastStatementBalance))
        : bal;
    if (stmtDue > 0) totalStatementsDue += stmtDue;
    trailingAnnualFeesTotal += annualFees12m;

    return {
      accountId: card.id,
      name: card.name,
      institutionName: card.institutionName,
      mask: card.mask,
      balance: bal,
      limit: lim,
      utilizationPct: util,
      payDownTo30,
      payDownTo10,
      lastStatementBalance: liab?.lastStatementBalance ?? null,
      effectiveStatementDue: Number(stmtDue.toFixed(2)),
      minimumPayment: liab?.minimumPayment ?? null,
      nextDueDate: liab?.nextDueDate ?? null,
      apr: liab?.apr ?? null,
      annualFees12m: Number(annualFees12m.toFixed(2)),
      annualSpend12m: Number(annualSpend12m.toFixed(2)),
    };
  });

  const overallUtilizationPct =
    totalCreditLimit > 0 ? Number(((totalCreditBalance / totalCreditLimit) * 100).toFixed(1)) : null;

  const utilizationTier: CreditHealthSummary["utilizationTier"] =
    overallUtilizationPct === null
      ? "no_limit"
      : overallUtilizationPct <= 10
        ? "excellent"
        : overallUtilizationPct <= 30
          ? "good"
          : overallUtilizationPct <= 50
            ? "high"
            : "maxed";

  return {
    totalCreditBalance: Number(totalCreditBalance.toFixed(2)),
    totalCreditLimit: Number(totalCreditLimit.toFixed(2)),
    overallUtilizationPct,
    utilizationTier,
    payDownTo30Pct:
      totalCreditLimit > 0 ? Number(Math.max(0, totalCreditBalance - totalCreditLimit * 0.3).toFixed(2)) : 0,
    payDownTo10Pct:
      totalCreditLimit > 0 ? Number(Math.max(0, totalCreditBalance - totalCreditLimit * 0.1).toFixed(2)) : 0,
    checkingAvailable: Number(checkingAvailable.toFixed(2)),
    totalStatementsDue: Number(totalStatementsDue.toFixed(2)),
    statementShortfall: Number(Math.max(0, totalStatementsDue - checkingAvailable).toFixed(2)),
    trailingAnnualFeesTotal: Number(trailingAnnualFeesTotal.toFixed(2)),
    cards,
  };
}

const TAX_PREP_TAG_RX =
  /^(tax|taxes|deduct|deductible|charity|donation|donat|business|biz|work|medical|med|hsa|fsa|education|tuition|childcare|reimbursable|529|ira)$/i;

/**
 * Organizes tax-year 1099-DIV / realized proceeds (taxable brokerage vs. tax-free Roth),
 * Roth contribution totals, and tax/deductible #tag buckets per calendar year.
 */
export function computeTaxPrepSummaries(input: {
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  investmentTransactions: InvestmentTransactionRecord[];
  todayIso?: string;
}): TaxPrepSummary[] {
  const todayIso = input.todayIso ?? getLocalIsoDate();
  const currentYear = Number(todayIso.slice(0, 4));
  const yearsSet = new Set<number>([currentYear]);

  for (const tx of input.transactions) {
    const y = Number(tx.date.slice(0, 4));
    if (Number.isFinite(y) && y >= 2000 && y <= 2100) yearsSet.add(y);
  }
  for (const itx of input.investmentTransactions) {
    const y = itx.taxYear ?? Number(itx.date.slice(0, 4));
    if (Number.isFinite(y) && y >= 2000 && y <= 2100) yearsSet.add(y);
  }

  const visibleInvAccounts = input.accounts.filter((a) => !a.hidden && a.type === "investment");
  const accBucketById = new Map<string, TaxBucketKind>(
    visibleInvAccounts.map((a) => [a.id, classifyTaxBucket(a)])
  );
  const visibleAccIds = new Set(visibleInvAccounts.map((a) => a.id));
  const visibleDepositoryIds = new Set(
    input.accounts.filter((a) => !a.hidden && a.type === "depository").map((a) => a.id)
  );
  const cashDivSigs = buildCashDividendSignatures(input.investmentTransactions, visibleAccIds);
  const contributionEvents = extractDeduplicatedContributions({
    accounts: input.accounts,
    transactions: input.transactions,
    investmentTransactions: input.investmentTransactions,
  });

  const years = Array.from(yearsSet).sort((a, b) => b - a);

  return years.map((taxYear) => {
    const prefix = `${taxYear}-`;
    let taxableDividendsYtd = 0;
    let taxFreeDividendsYtd = 0;
    let taxableRealizedProceedsYtd = 0;
    let taxableInterestYtd = 0;
    const interestAccountMap = new Map<string, number>();

    for (const tx of input.transactions) {
      if (!tx.date.startsWith(prefix)) continue;
      if (!visibleDepositoryIds.has(tx.accountId)) continue;
      if (!isBankInterestTransaction(tx)) continue;
      const amt = Math.abs(tx.amount);
      taxableInterestYtd += amt;
      const accLabel = tx.accountName || "Bank Account";
      interestAccountMap.set(accLabel, (interestAccountMap.get(accLabel) ?? 0) + amt);
    }

    for (const itx of input.investmentTransactions) {
      if (!itx.date.startsWith(prefix) || !visibleAccIds.has(itx.accountId)) continue;
      const bucket = accBucketById.get(itx.accountId) ?? "taxable";

      const divAmt = getInvestmentTxDividendAmount(itx, cashDivSigs);
      if (divAmt > 0) {
        if (bucket === "tax_free") taxFreeDividendsYtd += divAmt;
        else if (bucket === "taxable") taxableDividendsYtd += divAmt;
      }

      if (bucket === "taxable" && itx.type.toLowerCase() === "sell") {
        taxableRealizedProceedsYtd += Math.abs(itx.amount);
      }
    }

    let rothContributionsYtd = 0;
    for (const ev of contributionEvents) {
      if (ev.bucket === "tax_free" && ev.taxYear === taxYear) {
        rothContributionsYtd += ev.amount;
      }
    }

    const tagMap = new Map<string, TaxTagBucketSummary>();
    let totalTaggedDeductibles = 0;
    const seenTaggedTxIds = new Set<string>();

    for (const tx of input.transactions) {
      if (!tx.date.startsWith(prefix) || tx.isTransfer || tx.isExcluded || tx.amount <= 0) continue;
      const tags = (tx.tags ?? []).filter((t) => TAX_PREP_TAG_RX.test(t));
      if (tags.length === 0) continue;

      const netAmt = getEffectiveExpenseAmount(tx);
      if (!seenTaggedTxIds.has(tx.id)) {
        seenTaggedTxIds.add(tx.id);
        totalTaggedDeductibles += netAmt;
      }

      for (const tag of tags) {
        const prev = tagMap.get(tag) ?? {
          tag,
          totalAmount: 0,
          transactionCount: 0,
          transactions: [],
        };
        prev.totalAmount += netAmt;
        prev.transactionCount += 1;
        prev.transactions.push({
          id: tx.id,
          date: tx.date,
          merchant: tx.merchantName || tx.name,
          category: (tx.userCategory ?? tx.category) as CategoryName,
          accountName: tx.accountName,
          amount: netAmt,
          notes: tx.notes,
        });
        tagMap.set(tag, prev);
      }
    }

    const taxTags = Array.from(tagMap.values())
      .map((t) => ({
        ...t,
        totalAmount: Number(t.totalAmount.toFixed(2)),
        transactions: t.transactions.sort((a, b) => b.date.localeCompare(a.date)),
      }))
      .sort((a, b) => b.totalAmount - a.totalAmount);

    const interestByAccount = Array.from(interestAccountMap.entries())
      .map(([accountName, amount]) => ({
        accountName,
        amount: Number(amount.toFixed(2)),
      }))
      .sort((a, b) => b.amount - a.amount);

    return {
      taxYear,
      taxableInterestYtd: Number(taxableInterestYtd.toFixed(2)),
      interestByAccount,
      taxableDividendsYtd: Number(taxableDividendsYtd.toFixed(2)),
      taxFreeDividendsYtd: Number(taxFreeDividendsYtd.toFixed(2)),
      taxableRealizedProceedsYtd: Number(taxableRealizedProceedsYtd.toFixed(2)),
      rothContributionsYtd: Number(Math.max(0, rothContributionsYtd).toFixed(2)),
      totalTaggedDeductibles: Number(totalTaggedDeductibles.toFixed(2)),
      taxTags,
    };
  });
}

const ANOMALY_SKIP_CATEGORIES = new Set<CategoryName>([
  "Income",
  "Transfer",
  "Investments",
  "Loans & Debt",
  "Housing",
]);

/**
 * Detects categories trending >= +35% and >= $75 above their trailing 3-prior-month baseline,
 * catching quiet lifestyle creep even on categories with no manual budget limit set.
 */
export function computeSpendingAnomalies(input: {
  transactions: TransactionRecord[];
  selectedMonth: string;
  categoryBreakdown: CategoryBreakdown[];
}): SpendingAnomalyRecord[] {
  const m1 = getPreviousMonthKey(input.selectedMonth);
  const m2 = getPreviousMonthKey(m1);
  const m3 = getPreviousMonthKey(m2);
  const priorSet = new Set([m1, m2, m3]);

  const activePriorMonths = new Set<string>();
  const priorCatSums = new Map<CategoryName, number>();

  for (const tx of input.transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const ym = tx.date.slice(0, 7);
    if (!priorSet.has(ym)) continue;

    if (tx.amount < 0 && tx.offsetCategory) {
      priorCatSums.set(
        tx.offsetCategory,
        (priorCatSums.get(tx.offsetCategory) ?? 0) - Math.abs(tx.amount)
      );
      continue;
    }
    if (tx.amount <= 0) continue;

    activePriorMonths.add(ym);
    const scale = getExpenseSplitScale(tx);
    if (tx.splits && tx.splits.length > 0) {
      for (const s of tx.splits) {
        priorCatSums.set(s.category, (priorCatSums.get(s.category) ?? 0) + Math.abs(s.amount) * scale);
      }
    } else {
      const cat = (tx.userCategory ?? tx.category) as CategoryName;
      priorCatSums.set(cat, (priorCatSums.get(cat) ?? 0) + getEffectiveExpenseAmount(tx));
    }
  }

  if (activePriorMonths.size < 2) return [];
  const divisor = activePriorMonths.size;
  const anomalies: SpendingAnomalyRecord[] = [];

  for (const row of input.categoryBreakdown) {
    if (ANOMALY_SKIP_CATEGORIES.has(row.category)) continue;
    const priorAvg = Math.max(0, priorCatSums.get(row.category) ?? 0) / divisor;
    if (priorAvg < 40) continue;

    const delta = row.spent - priorAvg;
    const pctAboveAvg = Math.round((delta / priorAvg) * 100);
    if (delta >= 75 && pctAboveAvg >= 35) {
      anomalies.push({
        category: row.category,
        selectedMonthSpent: row.spent,
        trailing3MoAvg: Number(priorAvg.toFixed(2)),
        deltaAmount: Number(delta.toFixed(2)),
        pctAboveAvg,
        transactionCount: row.transactionCount,
      });
    }
  }

  return anomalies.sort((a, b) => b.deltaAmount - a.deltaAmount);
}

/**
 * Estimates Lean FI (25x essentials) & Full FI (25x all-in spend) progress and projected years
 * to Financial Independence assuming a conservative 5% real annual portfolio return.
 */
export function computeFireProgress(input: {
  netWorth: NetWorthSummary;
  emergencyRunway?: EmergencyFundSummary;
  monthlyHistory: MonthlySummary[];
  todayYm: string;
}): FireProgressSummary | undefined {
  const avgMonthlySpend = input.emergencyRunway?.avgMonthlySpend ?? 0;
  const avgMonthlyNeeds = input.emergencyRunway?.avgMonthlyNeeds ?? 0;
  const investedAssets = Number(Math.max(0, input.netWorth.investments).toFixed(2));
  const liquidCash = Number(Math.max(0, input.netWorth.liquidCash).toFixed(2));
  const currentPortfolio = Number((investedAssets + liquidCash).toFixed(2));

  if (avgMonthlySpend <= 0 && currentPortfolio <= 0) return undefined;

  const annualSpend = Number((avgMonthlySpend * 12).toFixed(0));
  const annualNeeds = Number((avgMonthlyNeeds * 12).toFixed(0));
  const leanFiTarget = Number((annualNeeds * 25).toFixed(0));
  const fullFiTarget = Number((annualSpend * 25).toFixed(0));

  const leanFiPct =
    leanFiTarget > 0 ? Number(Math.min(100, (currentPortfolio / leanFiTarget) * 100).toFixed(1)) : 0;
  const fullFiPct =
    fullFiTarget > 0 ? Number(Math.min(100, (currentPortfolio / fullFiTarget) * 100).toFixed(1)) : 0;

  const completed = input.monthlyHistory.filter((m) => m.month < input.todayYm && (m.income > 0 || m.spending > 0));
  const sampleForNet = completed.length > 0 ? completed.slice(-6) : input.monthlyHistory.slice(-6);
  const avgMonthlyNetSaved =
    sampleForNet.length > 0
      ? sampleForNet.reduce((s, m) => s + Math.max(0, m.net), 0) / sampleForNet.length
      : 0;

  let estimatedYearsToFullFi: number | null = null;
  if (fullFiTarget > 0) {
    if (currentPortfolio >= fullFiTarget) {
      estimatedYearsToFullFi = 0;
    } else if (avgMonthlyNetSaved > 0 || currentPortfolio > 0) {
      let bal = currentPortfolio;
      const rMonth = 0.05 / 12; // 5% real inflation-adjusted return
      for (let m = 1; m <= 60 * 12; m++) {
        bal = bal * (1 + rMonth) + avgMonthlyNetSaved;
        if (bal >= fullFiTarget) {
          estimatedYearsToFullFi = Number((m / 12).toFixed(1));
          break;
        }
      }
    }
  }

  return {
    currentPortfolio,
    investedAssets,
    liquidCash,
    avgMonthlySpend,
    avgMonthlyNeeds,
    annualSpend,
    annualNeeds,
    leanFiTarget,
    fullFiTarget,
    leanFiPct,
    fullFiPct,
    estimatedYearsToFullFi,
  };
}

/**
 * Enriches Shared IOUs attached to transactions and suggests matching incoming deposits
 * (e.g. Zelle/Venmo reimbursements arriving within [-3, +45] days) to settle in 1 click.
 */
export function computeSharedIousSummary(
  transactions: TransactionRecord[],
  iouRows: Array<{
    id: string;
    transactionId: string;
    owedAmount: number;
    personName: string | null;
    status: "open" | "settled";
    settledTxId: string | null;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>
): SharedIouRecord[] {
  const txById = new Map(transactions.map((t) => [t.id, t]));
  const inflows = transactions.filter((t) => t.amount < 0 && !t.isExcluded);

  return iouRows
    .map((row) => {
      const tx = txById.get(row.transactionId);
      if (!tx) return null;

      const originalAmount = Number(tx.amount.toFixed(2));
      const owedAmount = Number(Math.min(originalAmount, Math.max(0, row.owedAmount)).toFixed(2));
      const netUserCost = Number(Math.max(0, originalAmount - owedAmount).toFixed(2));

      const suggestedMatches: SharedIouMatchCandidate[] = [];
      if (row.status === "open") {
        const personTokens = (row.personName ?? "")
          .toLowerCase()
          .split(/\s+/)
          .filter((t) => t.length >= 2);

        for (const cand of inflows) {
          if (cand.offsetCategory || cand.isTransfer) continue;
          const absCand = Math.abs(cand.amount);
          const dayDelta =
            (Date.parse(`${cand.date}T12:00:00Z`) - Date.parse(`${tx.date}T12:00:00Z`)) / 86_400_000;
          if (dayDelta < -3 || dayDelta > 45) continue;

          let score = 0;
          if (Math.abs(absCand - owedAmount) <= 1.0) score += 70;
          else if (Math.abs(absCand - owedAmount) <= 5.0) score += 40;
          else continue;

          const textLower = `${cand.name} ${cand.merchantName ?? ""}`.toLowerCase();
          if (personTokens.some((tok) => textLower.includes(tok))) score += 30;
          if (/\b(zelle|venmo|cash\s*app|apple\s*cash|paypal)\b/i.test(textLower)) score += 15;

          suggestedMatches.push({
            transactionId: cand.id,
            date: cand.date,
            merchant: cand.merchantName || cand.name,
            amount: Number(absCand.toFixed(2)),
            accountName: cand.accountName,
            score,
          });
        }

        suggestedMatches.sort((a, b) => b.score - a.score || b.date.localeCompare(a.date));
      }

      return {
        id: row.id,
        transactionId: row.transactionId,
        date: tx.date,
        merchant: tx.merchantName || tx.name,
        category: (tx.userCategory ?? tx.category) as CategoryName,
        accountName: tx.accountName,
        originalAmount,
        owedAmount,
        netUserCost,
        personName: row.personName,
        status: row.status,
        settledTxId: row.settledTxId,
        notes: row.notes,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        suggestedMatches: suggestedMatches.slice(0, 3),
      } satisfies SharedIouRecord;
    })
    .filter((x): x is SharedIouRecord => x !== null)
    .sort((a, b) => {
      if (a.status !== b.status) return a.status === "open" ? -1 : 1;
      return b.date.localeCompare(a.date);
    });
}

export function parseCardPerksJson(raw: unknown): CardPerkItem[] {
  if (!raw) return [];
  try {
    const parsed = typeof raw === "string" ? JSON.parse(raw) : raw;
    if (!Array.isArray(parsed)) return [];
    const validCadences = new Set<CardPerkCadence>(["one_time", "monthly", "quarterly", "annual"]);
    return parsed
      .map((item) => {
        if (!item || typeof item !== "object") return null;
        const obj = item as Record<string, unknown>;
        const label = String(obj.label ?? "").trim().slice(0, 80);
        const value = Number(obj.value);
        const cadence = String(obj.cadence ?? "annual") as CardPerkCadence;
        if (!label || !Number.isFinite(value) || value < 0 || !validCadences.has(cadence)) {
          return null;
        }
        const id = String(obj.id ?? "").trim() || `perk_${Math.random().toString(36).slice(2, 10)}`;
        const usedPeriods = Array.isArray(obj.usedPeriods)
          ? Array.from(new Set(obj.usedPeriods.map((p) => String(p).trim()).filter(Boolean)))
          : [];
        return {
          id,
          label,
          value: Number(value.toFixed(2)),
          cadence,
          usedPeriods,
        } satisfies CardPerkItem;
      })
      .filter((x): x is CardPerkItem => x !== null);
  } catch {
    return [];
  }
}

export function getCardPerkPeriodKey(cadence: CardPerkCadence, dateIso: string): string {
  if (cadence === "one_time") return "once";
  if (cadence === "monthly") return dateIso.slice(0, 7);
  if (cadence === "quarterly") {
    const month = Number(dateIso.slice(5, 7)) || 1;
    const q = Math.ceil(month / 3);
    return `${dateIso.slice(0, 4)}-Q${q}`;
  }
  return dateIso.slice(0, 4);
}

function diffDaysIso(fromIso: string, toIso: string): number {
  const fromMs = Date.parse(`${fromIso}T12:00:00Z`);
  const toMs = Date.parse(`${toIso}T12:00:00Z`);
  if (!Number.isFinite(fromMs) || !Number.isFinite(toMs)) return 0;
  return Math.round((toMs - fromMs) / 86_400_000);
}

function monthsElapsedSince(pastIso: string, todayIso: string): number {
  const days = diffDaysIso(pastIso, todayIso);
  return Math.max(0, Math.floor(days / 30.4375));
}

function isCardFeeLikeTx(tx: Pick<TransactionRecord, "name" | "category">): boolean {
  const isFeeDesc =
    /\b(annual\s*fee|membership\s*fee|card\s*fee|renewal\s*fee|late\s*fee|interest\s*charge|finance\s*charge)\b/i.test(
      tx.name
    );
  return (
    isFeeDesc ||
    (tx.category === "Fees & Interest" && /\b(annual|membership|renewal|interest|late)\b/i.test(tx.name))
  );
}

export function findPriorMatchingCards(
  queryName: string,
  cards: CardTrackerRecord[],
  excludeId?: string | null
): CardTrackerRecord[] {
  const clean = queryName.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  if (clean.length < 3) return [];
  const tokens = clean.split(" ").filter((t) => t.length >= 3 && !["card", "credit", "the"].includes(t));
  return cards.filter((c) => {
    if (excludeId && c.id === excludeId) return false;
    const hay = `${c.issuer ?? ""} ${c.cardName}`.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!hay) return false;
    if (hay.includes(clean) || clean.includes(hay)) return true;
    if (tokens.length >= 2) {
      const hits = tokens.filter((t) => hay.includes(t)).length;
      return hits >= Math.min(tokens.length, 2);
    }
    return false;
  });
}

/**
 * Pure calculation engine for Card Perks & Tracker:
 * - Auto-tracks eligible sign-up bonus spend from synced transactions (net of refunds, excl. fees/transfers)
 * - Tracks inactivity days from last qualifying purchase
 * - Computes 1-year renewal countdowns & lifetime perks value across monthly/quarterly/annual/one-time periods
 * - Preserves full canceled-card history even after unlinking from Plaid
 */
export function computeCardTrackerInsights(input: {
  cards: CardTrackerRecord[];
  transactions: TransactionRecord[];
  todayIso?: string;
}): CardTrackersSummary {
  const todayIso = input.todayIso ?? getLocalIsoDate();
  const currentMonthPeriod = getCardPerkPeriodKey("monthly", todayIso);
  const currentQuarterPeriod = getCardPerkPeriodKey("quarterly", todayIso);
  const currentYearPeriod = getCardPerkPeriodKey("annual", todayIso);

  const txByAccount = new Map<string, TransactionRecord[]>();
  for (const tx of input.transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const list = txByAccount.get(tx.accountId) ?? [];
    list.push(tx);
    txByAccount.set(tx.accountId, list);
  }

  let activeCount = 0;
  let canceledCount = 0;
  let openedLast24MoCount = 0;
  let inactiveCount = 0;
  let renewalsSoonCount = 0;
  let totalNetValue = 0;

  const cards: CardTrackerInsightRecord[] = input.cards.map((card) => {
    const isCanceled = card.status === "canceled";
    if (isCanceled) canceledCount += 1;
    else activeCount += 1;

    if (card.openedDate && diffDaysIso(card.openedDate, todayIso) <= 730 && diffDaysIso(card.openedDate, todayIso) >= 0) {
      openedLast24MoCount += 1;
    }

    const effectiveBonusDeadline =
      card.bonusDeadline ||
      (card.openedDate && card.bonusWindowMonths && card.bonusWindowMonths > 0
        ? addMonthsToDateIso(card.openedDate, card.bonusWindowMonths)
        : null);

    const effectiveRenewalDate =
      card.renewalDate || (card.openedDate ? addMonthsToDateIso(card.openedDate, 12) : null);

    const accTxs = card.accountId ? txByAccount.get(card.accountId) ?? [] : [];

    // Eligible SUB spend (between openedDate and bonusDeadline/today, subtracting refunds/credits)
    let syncedBonusSpend = 0;
    let lastActivityDate: string | null = null;
    const spendStart = card.openedDate ?? "0000-01-01";
    const spendEnd = effectiveBonusDeadline ?? todayIso;

    for (const tx of accTxs) {
      if (tx.date <= todayIso && tx.amount > 0 && !isCardFeeLikeTx(tx)) {
        if (!lastActivityDate || tx.date > lastActivityDate) {
          lastActivityDate = tx.date;
        }
      }

      if (tx.date < spendStart || tx.date > spendEnd) continue;
      if (tx.amount > 0) {
        if (!isCardFeeLikeTx(tx)) {
          syncedBonusSpend += getEffectiveExpenseAmount(tx);
        }
      } else if (tx.amount < 0 && tx.offsetCategory) {
        syncedBonusSpend -= Math.abs(tx.amount);
      }
    }

    syncedBonusSpend = Number(Math.max(0, syncedBonusSpend).toFixed(2));
    const totalBonusSpend = Number((syncedBonusSpend + Math.max(0, card.bonusManualSpend || 0)).toFixed(2));

    const bonusRemaining =
      card.bonusSpendTarget !== null && card.bonusSpendTarget > 0
        ? Number(Math.max(0, card.bonusSpendTarget - totalBonusSpend).toFixed(2))
        : null;
    const bonusProgressPct =
      card.bonusSpendTarget !== null && card.bonusSpendTarget > 0
        ? Number(Math.min(100, (totalBonusSpend / card.bonusSpendTarget) * 100).toFixed(1))
        : null;

    const daysLeftForBonus =
      effectiveBonusDeadline && !card.bonusEarned && !isCanceled
        ? diffDaysIso(todayIso, effectiveBonusDeadline)
        : null;
    const dailyPaceNeeded =
      bonusRemaining !== null && bonusRemaining > 0 && daysLeftForBonus !== null && daysLeftForBonus > 0
        ? Number((bonusRemaining / daysLeftForBonus).toFixed(2))
        : null;

    const daysSinceLastActivity = lastActivityDate ? diffDaysIso(lastActivityDate, todayIso) : null;
    const threshold = Math.max(15, card.inactivityThresholdDays || 90);
    const isInactive =
      !isCanceled &&
      !card.muteInactivityAlert &&
      ((daysSinceLastActivity !== null && daysSinceLastActivity >= threshold) ||
        (card.accountId !== null &&
          lastActivityDate === null &&
          card.openedDate !== null &&
          diffDaysIso(card.openedDate, todayIso) >= threshold));
    if (isInactive) inactiveCount += 1;

    const daysUntilRenewal =
      effectiveRenewalDate && !isCanceled ? diffDaysIso(todayIso, effectiveRenewalDate) : null;
    const isRenewalSoon =
      !isCanceled &&
      daysUntilRenewal !== null &&
      daysUntilRenewal >= -14 &&
      daysUntilRenewal <= 45;
    if (isRenewalSoon && card.annualFee > 0) renewalsSoonCount += 1;

    let perksValueEarned = 0;
    let perksCurrentUsedCount = 0;
    for (const perk of card.perks) {
      perksValueEarned += perk.value * perk.usedPeriods.length;
      const curKey = getCardPerkPeriodKey(perk.cadence, todayIso);
      if (perk.usedPeriods.includes(curKey)) perksCurrentUsedCount += 1;
    }
    perksValueEarned = Number(perksValueEarned.toFixed(2));

    const earnedBonusDollars = card.bonusEarned ? Math.max(0, card.bonusValue ?? 0) : 0;
    const netValue = Number((earnedBonusDollars + perksValueEarned - Math.max(0, card.annualFee || 0)).toFixed(2));
    totalNetValue += netValue;

    const monthsSinceBonus = card.bonusReceivedDate
      ? monthsElapsedSince(card.bonusReceivedDate, todayIso)
      : card.bonusEarned && effectiveBonusDeadline && effectiveBonusDeadline <= todayIso
        ? monthsElapsedSince(effectiveBonusDeadline, todayIso)
        : null;
    const monthsSinceCanceled = card.canceledDate
      ? monthsElapsedSince(card.canceledDate, todayIso)
      : null;

    return {
      ...card,
      syncedBonusSpend,
      totalBonusSpend,
      bonusRemaining,
      bonusProgressPct,
      effectiveBonusDeadline,
      daysLeftForBonus,
      dailyPaceNeeded,
      lastActivityDate,
      daysSinceLastActivity,
      isInactive,
      effectiveRenewalDate,
      daysUntilRenewal,
      isRenewalSoon,
      perksValueEarned,
      perksCurrentUsedCount,
      netValue,
      monthsSinceBonus,
      monthsSinceCanceled,
    };
  });

  // Sort active first (most urgent renewals/deadlines/inactive first), canceled newest first
  cards.sort((a, b) => {
    const aCanc = a.status === "canceled" ? 1 : 0;
    const bCanc = b.status === "canceled" ? 1 : 0;
    if (aCanc !== bCanc) return aCanc - bCanc;
    if (aCanc === 1) {
      return (b.canceledDate ?? b.openedDate ?? "").localeCompare(a.canceledDate ?? a.openedDate ?? "");
    }
    return (b.openedDate ?? "").localeCompare(a.openedDate ?? "");
  });

  return {
    cards,
    activeCount,
    canceledCount,
    openedLast24MoCount,
    inactiveCount,
    renewalsSoonCount,
    totalNetValue: Number(totalNetValue.toFixed(2)),
    currentMonthPeriod,
    currentQuarterPeriod,
    currentYearPeriod,
  };
}

function shiftIsoDaysUtc(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(y || 1970, (m || 1) - 1, (d || 1) + days));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
}

export function computeNetWorthInsights(input: {
  transactions: TransactionRecord[];
  accounts: AccountRecord[];
  manualAssets?: ManualAssetRecord[];
  netWorthHistory: NetWorthSnapshotRecord[];
  netWorth: NetWorthSummary;
  todayIso: string;
}): {
  inFlightTransferAmount: number;
  inFlightKind: "unmatched_transfer" | "pending_balance_drop" | null;
  inFlightLabel: string | null;
  inFlightDetail: string | null;
  addedManualDebtSinceStart: number;
  addedManualDebtBaselineDate: string | null;
} {
  const history = [...input.netWorthHistory].sort((a, b) => a.date.localeCompare(b.date));

  let addedManualDebtSinceStart = 0;
  let addedManualDebtBaselineDate: string | null = null;
  if (history.length >= 2 && input.netWorth.manualLiabilities > 0) {
    let highWater = history[0].manualLiabilities;
    for (let i = 1; i < history.length; i += 1) {
      const curr = history[i];
      if (curr.manualLiabilities - highWater >= 100) {
        addedManualDebtSinceStart += curr.manualLiabilities - highWater;
        if (!addedManualDebtBaselineDate) {
          addedManualDebtBaselineDate = curr.date;
        }
        highWater = curr.manualLiabilities;
      }
    }
    addedManualDebtSinceStart = Number(addedManualDebtSinceStart.toFixed(2));
  }

  const activeAccounts = input.accounts.filter((a) => !a.hidden);
  const activeAccountMap = new Map(activeAccounts.map((a) => [a.id, a]));
  const hasDepository = activeAccounts.some((a) => a.type === "depository");
  const loanMatchPatterns = (input.manualAssets ?? [])
    .filter((m) => m.kind === "liability" && Boolean(m.paymentMatch?.trim()))
    .map((m) => m.paymentMatch!.trim().toLowerCase());

  const windowStartIso = shiftIsoDaysUtc(input.todayIso, -7);
  const recentTxs = input.transactions.filter(
    (tx) =>
      !tx.isExcluded &&
      activeAccountMap.has(tx.accountId) &&
      tx.date >= windowStartIso &&
      tx.date <= input.todayIso
  );

  // 1) Detect recent depository Transfer outflows ($500+) without a matching inflow
  const usedInflowIds = new Set<string>();
  const unmatchedOutflows: TransactionRecord[] = [];
  for (const tx of recentTxs) {
    const acc = activeAccountMap.get(tx.accountId);
    if (!acc || acc.type !== "depository") continue;
    if (!(tx.isTransfer || tx.category === "Transfer") || tx.amount < 500) continue;
    const rawLower = `${tx.merchantName ?? ""} ${tx.name}`.toLowerCase();
    if (/\batm\b/i.test(rawLower)) continue;
    if (loanMatchPatterns.some((pat) => rawLower.includes(pat))) continue;

    const minDate = shiftIsoDaysUtc(tx.date, -5);
    const maxDate = shiftIsoDaysUtc(tx.date, 5);
    const tolerance = Math.max(25, tx.amount * 0.02);
    const matched = input.transactions.find((other) => {
      if (other.id === tx.id || usedInflowIds.has(other.id) || other.isExcluded) return false;
      if (other.accountId === tx.accountId || !activeAccountMap.has(other.accountId)) return false;
      if (other.amount >= 0) return false;
      if (other.date < minDate || other.date > maxDate) return false;
      const otherAcc = activeAccountMap.get(other.accountId);
      const isExpectedCounterpart =
        other.isTransfer ||
        other.category === "Transfer" ||
        otherAcc?.type === "credit" ||
        otherAcc?.type === "loan";
      if (!isExpectedCounterpart) return false;
      return Math.abs(Math.abs(other.amount) - tx.amount) <= tolerance;
    });

    if (matched) {
      usedInflowIds.add(matched.id);
    } else {
      unmatchedOutflows.push(tx);
    }
  }

  const unmatchedTransferTotal = Number(
    unmatchedOutflows.reduce((sum, tx) => sum + tx.amount, 0).toFixed(2)
  );
  const unmatchedIds = new Set(unmatchedOutflows.map((tx) => tx.id));

  // 2) Detect recent unexplained Liquid Cash drop between recorded snapshots (before ACH tx settles)
  let unexplainedCashDrop = 0;
  let peakDropDate: string | null = null;
  if (hasDepository) {
    const recordedWindow = history.filter(
      (s) => !s.isEstimated && s.date >= windowStartIso && s.date <= input.todayIso
    );
    if (recordedWindow.length >= 2) {
      const latestSnap = recordedWindow[recordedWindow.length - 1];
      let peakSnap = recordedWindow[0];
      for (let i = 1; i < recordedWindow.length - 1; i += 1) {
        if (recordedWindow[i].liquidCash > peakSnap.liquidCash) {
          peakSnap = recordedWindow[i];
        }
      }
      const rawCashDrop = peakSnap.liquidCash - latestSnap.liquidCash;
      const rawNwDrop = peakSnap.netWorth - latestSnap.netWorth;
      if (rawCashDrop >= 500 && rawNwDrop >= 300) {
        let netDepositoryOutflow = 0;
        for (const tx of input.transactions) {
          if (tx.isExcluded || unmatchedIds.has(tx.id)) continue;
          const acc = activeAccountMap.get(tx.accountId);
          if (!acc || acc.type !== "depository") continue;
          if (tx.date <= peakSnap.date || tx.date > latestSnap.date) continue;
          netDepositoryOutflow += tx.amount;
        }
        const ccPaydown = Math.max(0, peakSnap.creditDebt - latestSnap.creditDebt);
        const invGrowth = Math.max(0, latestSnap.investments - peakSnap.investments);
        const explainedDrop = Math.max(0, netDepositoryOutflow) + ccPaydown + invGrowth;
        const residual = rawCashDrop - explainedDrop;
        if (residual >= 500) {
          unexplainedCashDrop = Number(residual.toFixed(2));
          peakDropDate = peakSnap.date;
        }
      }
    }
  }

  let inFlightTransferAmount = 0;
  let inFlightKind: "unmatched_transfer" | "pending_balance_drop" | null = null;
  let inFlightLabel: string | null = null;
  let inFlightDetail: string | null = null;

  if (unmatchedTransferTotal >= 500 && unmatchedTransferTotal >= unexplainedCashDrop) {
    inFlightTransferAmount = unmatchedTransferTotal;
    inFlightKind = "unmatched_transfer";
    const lead = unmatchedOutflows[0];
    const leadAcc = activeAccountMap.get(lead.accountId)?.name ?? lead.institutionName;
    inFlightLabel =
      unmatchedOutflows.length === 1
        ? `Pending match from ${leadAcc}`
        : `${unmatchedOutflows.length} unmatched transfers`;
    inFlightDetail = `${unmatchedOutflows.length === 1 ? `${lead.merchantName || lead.name} (${lead.date}) left ${leadAcc}` : `${unmatchedOutflows.length} transfer outflows left checking/savings`} without a matching destination deposit yet — Net Worth will rebound once the receiving bank settles.`;
  } else if (unexplainedCashDrop >= 500) {
    inFlightTransferAmount = unexplainedCashDrop;
    inFlightKind = "pending_balance_drop";
    inFlightLabel = peakDropDate
      ? `Cash drop since ${peakDropDate}`
      : "Recent cash settlement lag";
    inFlightDetail = `Liquid cash dropped ${unexplainedCashDrop.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })} without matching settled spending, card payments, or investment buys — likely an in-flight bank transfer settling.`;
  }

  return {
    inFlightTransferAmount,
    inFlightKind,
    inFlightLabel,
    inFlightDetail,
    addedManualDebtSinceStart,
    addedManualDebtBaselineDate,
  };
}

export { getLocalIsoDate };
