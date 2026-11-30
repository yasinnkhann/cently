import type {
  CategoryName,
  RecurringCadence,
  RecurringStream,
  TransactionRecord,
} from "@/types/finance";
import { normalizeMerchant } from "@/lib/categorizer";

interface RecurringOverride {
  merchantKey: string;
  status: "active" | "canceled" | "dismissed";
  customName: string | null;
}

const MS_PER_DAY = 86_400_000;

function parseDateUtc(isoDate: string): number {
  const [y, m, d] = isoDate.split("-").map(Number);
  return Date.UTC(y, (m || 1) - 1, d || 1);
}

function formatDateUtc(ms: number): string {
  const dt = new Date(ms);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, "0");
  const d = String(dt.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

function median(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function detectCadence(medianGapDays: number): {
  cadence: RecurringCadence;
  intervalDays: number;
  monthlyMultiplier: number;
} | null {
  if (medianGapDays >= 5 && medianGapDays <= 9) {
    return { cadence: "weekly", intervalDays: 7, monthlyMultiplier: 52 / 12 };
  }
  if (medianGapDays >= 12 && medianGapDays <= 17) {
    return { cadence: "biweekly", intervalDays: 14, monthlyMultiplier: 26 / 12 };
  }
  if (medianGapDays >= 25 && medianGapDays <= 36) {
    return { cadence: "monthly", intervalDays: 30, monthlyMultiplier: 1 };
  }
  if (medianGapDays >= 82 && medianGapDays <= 100) {
    return { cadence: "quarterly", intervalDays: 91, monthlyMultiplier: 1 / 3 };
  }
  if (medianGapDays >= 350 && medianGapDays <= 380) {
    return { cadence: "annual", intervalDays: 365, monthlyMultiplier: 1 / 12 };
  }
  return null;
}

/**
 * Rocket Money-style recurring subscription, bill, and paycheck detector.
 * Identifies regular cadences, projects next due dates, and flags subscription price hikes.
 */
export function detectRecurringStreams(
  transactions: TransactionRecord[],
  overrides: Map<string, RecurringOverride> = new Map(),
  referenceDateIso?: string
): {
  expenses: RecurringStream[];
  income: RecurringStream[];
  upcomingBills: RecurringStream[];
  priceHikes: RecurringStream[];
  monthlyRecurringTotal: number;
  annualRecurringTotal: number;
} {
  const refMs = referenceDateIso
    ? parseDateUtc(referenceDateIso)
    : Date.UTC(
        new Date().getFullYear(),
        new Date().getMonth(),
        new Date().getDate()
      );

  // Group non-transfer, non-excluded transactions by merchant + direction
  const NON_RECURRING_EXPENSE_CATEGORIES = new Set<CategoryName>([
    "Groceries",
    "Dining",
    "Shopping",
    "Travel",
  ]);
  const groups = new Map<string, TransactionRecord[]>();

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    if (Math.abs(tx.amount) < 0.5) continue;

    const dir = tx.amount > 0 ? "expense" : "income";
    const effectiveCat = (tx.userCategory ?? tx.category) as CategoryName;
    if (dir === "expense" && NON_RECURRING_EXPENSE_CATEGORIES.has(effectiveCat)) {
      continue;
    }

    const key = `${dir}:${tx.normalizedMerchant}`;
    const list = groups.get(key);
    if (list) list.push(tx);
    else groups.set(key, [tx]);
  }

  const expenses: RecurringStream[] = [];
  const income: RecurringStream[] = [];

  for (const [, list] of groups) {
    if (list.length < 2) continue;

    // Sort ascending by date
    const sorted = [...list].sort((a, b) => a.date.localeCompare(b.date));

    // Deduplicate same-day or within-3-day duplicate authorizations
    const deduped: TransactionRecord[] = [];
    for (const tx of sorted) {
      const prev = deduped[deduped.length - 1];
      if (prev) {
        const gap = (parseDateUtc(tx.date) - parseDateUtc(prev.date)) / MS_PER_DAY;
        if (gap <= 3 && Math.abs(Math.abs(tx.amount) - Math.abs(prev.amount)) < 1) {
          continue;
        }
      }
      deduped.push(tx);
    }

    if (deduped.length < 2) continue;

    const gaps: number[] = [];
    for (let i = 1; i < deduped.length; i++) {
      const gap = (parseDateUtc(deduped[i].date) - parseDateUtc(deduped[i - 1].date)) / MS_PER_DAY;
      if (gap > 0) gaps.push(gap);
    }
    if (gaps.length === 0) continue;

    const medGap = median(gaps);
    const cadenceInfo = detectCadence(medGap);
    if (!cadenceInfo) continue;

    // Verify interval consistency: at least 60% of gaps should sit near the cadence interval
    const tolerance = Math.max(4, cadenceInfo.intervalDays * 0.25);
    const consistentGaps = gaps.filter((g) => Math.abs(g - cadenceInfo.intervalDays) <= tolerance);
    if (consistentGaps.length / gaps.length < 0.6) continue;

    // Verify amount stability (avoid flagging random grocery stores or coffee shops)
    const absAmounts = deduped.map((t) => Math.abs(t.amount));
    const medAmount = median(absAmounts);
    const latestTx = deduped[deduped.length - 1];
    const lastAmount = Math.abs(latestTx.amount);
    const prevAmount = deduped.length >= 2 ? Math.abs(deduped[deduped.length - 2].amount) : null;

    // Utilities & paychecks fluctuate slightly more than fixed SaaS subscriptions
    const isUtilityOrHousing =
      latestTx.category === "Utilities" ||
      latestTx.category === "Housing" ||
      latestTx.category === "Income";
    const maxRelativeSpread = isUtilityOrHousing ? 0.35 : 0.22;

    const withinSpread = absAmounts.filter(
      (amt) => Math.abs(amt - medAmount) / Math.max(medAmount, 1) <= maxRelativeSpread
    );
    if (withinSpread.length / absAmounts.length < 0.65) continue;

    // Require at least 3 occurrences for weekly/biweekly expenses to avoid casual dining matches
    const direction: "expense" | "income" = latestTx.amount > 0 ? "expense" : "income";
    if (direction === "expense" && (cadenceInfo.cadence === "weekly" || cadenceInfo.cadence === "biweekly") && deduped.length < 3) {
      continue;
    }

    // Check staleness: if last charge is > 2.2 intervals old, it's probably already ended
    const lastMs = parseDateUtc(latestTx.date);
    const daysSinceLast = (refMs - lastMs) / MS_PER_DAY;
    if (daysSinceLast > cadenceInfo.intervalDays * 2.2) continue;

    // Project next expected date forward until >= reference date (or within 2 days ago)
    let nextMs = lastMs + cadenceInfo.intervalDays * MS_PER_DAY;
    while (nextMs < refMs - 2 * MS_PER_DAY) {
      nextMs += cadenceInfo.intervalDays * MS_PER_DAY;
    }
    const daysUntilNext = Math.round((nextMs - refMs) / MS_PER_DAY);

    const avgAmount = absAmounts.reduce((s, v) => s + v, 0) / absAmounts.length;
    const monthlyEquivalent = lastAmount * cadenceInfo.monthlyMultiplier;
    const annualEquivalent = monthlyEquivalent * 12;

    // Price hike detection: compare latest charge against median of prior charges
    let priceChangeAmount = 0;
    let priceChangePct = 0;
    if (direction === "expense" && deduped.length >= 3) {
      const priorAmounts = absAmounts.slice(0, -1);
      const priorMedian = median(priorAmounts);
      const diff = lastAmount - priorMedian;
      if (diff >= 0.5 && diff / Math.max(priorMedian, 1) >= 0.03) {
        priceChangeAmount = Number(diff.toFixed(2));
        priceChangePct = Number(((diff / priorMedian) * 100).toFixed(1));
      }
    }

    const merchantKey = latestTx.normalizedMerchant;
    const override = overrides.get(merchantKey);
    const displayMerchant =
      override?.customName ||
      normalizeMerchant(latestTx.name, latestTx.merchantName).display;
    const status = override?.status ?? "active";

    const stream: RecurringStream = {
      merchantKey,
      merchantName: displayMerchant,
      category: (latestTx.userCategory ?? latestTx.category) as CategoryName,
      direction,
      cadence: cadenceInfo.cadence,
      averageAmount: Number(avgAmount.toFixed(2)),
      lastAmount: Number(lastAmount.toFixed(2)),
      previousAmount: prevAmount !== null ? Number(prevAmount.toFixed(2)) : null,
      monthlyEquivalent: Number(monthlyEquivalent.toFixed(2)),
      annualEquivalent: Number(annualEquivalent.toFixed(2)),
      lastDate: latestTx.date,
      nextExpectedDate: formatDateUtc(nextMs),
      daysUntilNext,
      occurrences: deduped.length,
      priceChangeAmount,
      priceChangePct,
      status,
      accountName: latestTx.accountName,
    };

    if (direction === "expense") expenses.push(stream);
    else income.push(stream);
  }

  expenses.sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent);
  income.sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent);

  const activeExpenses = expenses.filter((e) => e.status === "active");
  const upcomingBills = activeExpenses
    .filter((e) => e.daysUntilNext >= -1 && e.daysUntilNext <= 30)
    .sort((a, b) => a.daysUntilNext - b.daysUntilNext);

  const priceHikes = activeExpenses.filter((e) => e.priceChangeAmount > 0);
  const monthlyRecurringTotal = Number(
    activeExpenses.reduce((s, e) => s + e.monthlyEquivalent, 0).toFixed(2)
  );
  const annualRecurringTotal = Number((monthlyRecurringTotal * 12).toFixed(2));

  return {
    expenses,
    income,
    upcomingBills,
    priceHikes,
    monthlyRecurringTotal,
    annualRecurringTotal,
  };
}
