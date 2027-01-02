import type {
  CategoryName,
  ManualRecurringRecord,
  RecurringCadence,
  RecurringOverride,
  RecurringStream,
  TransactionRecord,
} from "@/types/finance";
import { normalizeMerchant } from "@/lib/categorizer";
import { getCancellationLink } from "@/lib/cancelLinks";
import { getLocalIsoDate } from "@/lib/format";

const MS_PER_DAY = 86_400_000;

export const CADENCE_META: Record<
  RecurringCadence,
  { intervalDays: number; monthlyMultiplier: number }
> = {
  weekly: { intervalDays: 7, monthlyMultiplier: 52 / 12 },
  biweekly: { intervalDays: 14, monthlyMultiplier: 26 / 12 },
  monthly: { intervalDays: 30, monthlyMultiplier: 1 },
  quarterly: { intervalDays: 91, monthlyMultiplier: 1 / 3 },
  annual: { intervalDays: 365, monthlyMultiplier: 1 / 12 },
};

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

function addMonthsUtc(isoDate: string, monthsToAdd: number): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  const targetFirst = new Date(Date.UTC(y, (m || 1) - 1 + monthsToAdd, 1));
  const ty = targetFirst.getUTCFullYear();
  const tm = targetFirst.getUTCMonth();
  const maxDay = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
  const safeDay = Math.min(d || 1, maxDay);
  return formatDateUtc(Date.UTC(ty, tm, safeDay));
}

function advanceDateByCadence(isoDate: string, cadence: RecurringCadence, steps = 1): string {
  if (cadence === "monthly") return addMonthsUtc(isoDate, steps);
  if (cadence === "quarterly") return addMonthsUtc(isoDate, steps * 3);
  if (cadence === "annual") return addMonthsUtc(isoDate, steps * 12);
  const delta = cadence === "weekly" ? 7 : 14;
  return formatDateUtc(parseDateUtc(isoDate) + delta * steps * MS_PER_DAY);
}

/**
 * Resolves the effective last payment date (YYYY-MM-DD) from either an explicit `endDate`
 * or a `paymentsRemaining` countdown starting at `nextDueDate`.
 */
export function computeStreamEndDate(
  nextDueDate: string,
  cadence: RecurringCadence,
  endDate?: string | null,
  paymentsRemaining?: number | null
): string | null {
  if (endDate && /^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return endDate;
  }
  if (
    paymentsRemaining !== undefined &&
    paymentsRemaining !== null &&
    Number.isFinite(paymentsRemaining) &&
    paymentsRemaining >= 1
  ) {
    const count = Math.max(1, Math.min(600, Math.round(paymentsRemaining)));
    return advanceDateByCadence(nextDueDate, cadence, count - 1);
  }
  return null;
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
    return { cadence: "weekly", ...CADENCE_META.weekly };
  }
  if (medianGapDays >= 12 && medianGapDays <= 17) {
    return { cadence: "biweekly", ...CADENCE_META.biweekly };
  }
  if (medianGapDays >= 25 && medianGapDays <= 36) {
    return { cadence: "monthly", ...CADENCE_META.monthly };
  }
  if (medianGapDays >= 82 && medianGapDays <= 100) {
    return { cadence: "quarterly", ...CADENCE_META.quarterly };
  }
  if (medianGapDays >= 350 && medianGapDays <= 380) {
    return { cadence: "annual", ...CADENCE_META.annual };
  }
  return null;
}

/**
 * Rocket Money-style recurring subscription, bill, and paycheck detector.
 * Identifies regular cadences, projects next due dates, flags subscription price hikes,
 * attaches cancellation links, and merges manually added recurring bills/income.
 */
export function detectRecurringStreams(
  transactions: TransactionRecord[],
  overrides: Map<string, RecurringOverride> = new Map(),
  referenceDateIso?: string,
  manualStreams: ManualRecurringRecord[] = []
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
  const NON_RECURRING_EXPENSE_CATEGORIES = new Set<string>([
    "Groceries",
    "Dining",
    "Shopping",
    "Travel",
  ]);
  const POOLED_P2P_MERCHANTS = new Set<string>([
    "apple cash",
    "apple cash sent",
    "venmo",
    "cash app",
    "paypal",
    "zelle",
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
    if (dir === "expense" && POOLED_P2P_MERCHANTS.has(tx.normalizedMerchant)) {
      continue;
    }

    const key = `${dir}:${tx.normalizedMerchant}`;
    const list = groups.get(key);
    if (list) list.push(tx);
    else groups.set(key, [tx]);
  }

  const expenses: RecurringStream[] = [];
  const income: RecurringStream[] = [];
  const manualKeySet = new Set<string>(
    manualStreams.map((m) => `${m.direction}:${m.merchantKey}`)
  );

  for (const [groupKey, list] of groups) {
    if (manualKeySet.has(groupKey)) continue; // Manual definition takes precedence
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

    // Verify amount stability
    const absAmounts = deduped.map((t) => Math.abs(t.amount));
    const medAmount = median(absAmounts);
    const latestTx = deduped[deduped.length - 1];
    const lastAmount = Math.abs(latestTx.amount);
    const prevAmount = deduped.length >= 2 ? Math.abs(deduped[deduped.length - 2].amount) : null;

    const effectiveLatestCat = (latestTx.userCategory ?? latestTx.category) as CategoryName;
    const isUtilityOrHousing =
      effectiveLatestCat === "Utilities" ||
      effectiveLatestCat === "Housing" ||
      effectiveLatestCat === "Income";
    const isP2PStream = effectiveLatestCat === "P2P & Sent";
    const maxRelativeSpread = isP2PStream ? 0.05 : isUtilityOrHousing ? 0.35 : 0.22;
    const minConsistentRatio = isP2PStream ? 1.0 : 0.65;

    const withinSpread = absAmounts.filter(
      (amt) => Math.abs(amt - medAmount) / Math.max(medAmount, 1) <= maxRelativeSpread
    );
    if (withinSpread.length / absAmounts.length < minConsistentRatio) continue;

    // Require at least 3 occurrences for weekly/biweekly expenses to avoid casual dining matches
    const direction: "expense" | "income" = latestTx.amount > 0 ? "expense" : "income";
    if (
      direction === "expense" &&
      (cadenceInfo.cadence === "weekly" || cadenceInfo.cadence === "biweekly") &&
      deduped.length < 3
    ) {
      continue;
    }

    // Check staleness: if last charge is > 2.2 intervals old, it's probably already ended
    const lastMs = parseDateUtc(latestTx.date);
    const daysSinceLast = (refMs - lastMs) / MS_PER_DAY;
    if (daysSinceLast > cadenceInfo.intervalDays * 2.2) continue;

    const merchantKey = latestTx.normalizedMerchant;
    // Support optional direction-prefixed overrides, and if both expense & income share the
    // same merchant key, reserve unprefixed legacy overrides for the expense stream.
    const oppositeDir = direction === "expense" ? "income" : "expense";
    const hasBothDirections = groups.has(`${oppositeDir}:${merchantKey}`);
    const override =
      overrides.get(`${direction}:${merchantKey}`) ??
      (hasBothDirections && direction === "income" ? undefined : overrides.get(merchantKey));

    const daysSinceLatest = Math.round((refMs - parseDateUtc(latestTx.date)) / MS_PER_DAY);
    const effectiveCadenceCandidate =
      override?.customCadence && CADENCE_META[override.customCadence]
        ? override.customCadence
        : cadenceInfo.cadence;
    const hasCustomAmountForHike =
      override?.customAmount !== undefined &&
      override?.customAmount !== null &&
      Number.isFinite(override.customAmount) &&
      override.customAmount > 0;

    // Recent price-hike detection:
    // 1. Only flag if the *latest* charge actually stepped up vs BOTH the immediately prior charge
    //    AND the recent prior median (prevents historical hikes from lingering forever on future bills
    //    and prevents 1-month promo dips from false-triggering).
    // 2. Skip stale hikes (>45 days old) and hikes already acknowledged by the user at >= this amount.
    let priceChangeAmount = 0;
    let priceChangePct = 0;
    if (
      !hasCustomAmountForHike &&
      direction === "expense" &&
      deduped.length >= 3 &&
      prevAmount !== null &&
      daysSinceLatest <= 45
    ) {
      const recentWindow = absAmounts.slice(Math.max(0, absAmounts.length - 6), -1);
      const recentMedian = median(recentWindow);
      const baseline = Math.max(prevAmount, recentMedian);
      const ackAmt = override?.acknowledgedHikeAmount;
      const alreadyAcknowledged =
        ackAmt !== undefined &&
        ackAmt !== null &&
        Number.isFinite(ackAmt) &&
        lastAmount <= ackAmt + 0.49;

      const diff = lastAmount - baseline;
      if (!alreadyAcknowledged && diff >= 0.5 && diff / Math.max(baseline, 1) >= 0.03) {
        priceChangeAmount = Number(diff.toFixed(2));
        priceChangePct = Number(((diff / baseline) * 100).toFixed(1));
      }
    }

    const detectedName = normalizeMerchant(latestTx.name, latestTx.merchantName).display;
    const detectedAmount = Number(lastAmount.toFixed(2));
    const detectedCadence = cadenceInfo.cadence;
    const detectedCategory = effectiveLatestCat;

    // Project detected next expected date from original anchor so month-end dates
    // (e.g. Jan 31 -> Feb 28 -> Mar 31) never permanently drift to the 28th.
    let anchorForProjection = latestTx.date;
    if (
      detectedCadence === "monthly" &&
      (latestTx.date.slice(5, 7) === "02" || Number(latestTx.date.slice(8, 10)) === 30)
    ) {
      const latestDay = Number(latestTx.date.slice(8, 10));
      const priorDays = deduped
        .slice(Math.max(0, deduped.length - 6), -1)
        .map((t) => Number(t.date.slice(8, 10)));
      const maxPriorDay = priorDays.length > 0 ? Math.max(...priorDays) : latestDay;
      if (maxPriorDay > latestDay && maxPriorDay >= 29) {
        const [ly, lm] = latestTx.date.split("-");
        anchorForProjection = `${ly}-${lm}-${String(maxPriorDay).padStart(2, "0")}`;
      }
    }
    let detectedSteps = 1;
    let detectedNextDate = advanceDateByCadence(anchorForProjection, detectedCadence, detectedSteps);
    const minNextMs = direction === "income" ? refMs : refMs - 2 * MS_PER_DAY;
    while (parseDateUtc(detectedNextDate) < minNextMs && detectedSteps < 60) {
      detectedSteps += 1;
      detectedNextDate = advanceDateByCadence(anchorForProjection, detectedCadence, detectedSteps);
    }

    const effectiveCadence: RecurringCadence = effectiveCadenceCandidate;
    const effectiveMeta = CADENCE_META[effectiveCadence];

    const hasCustomAmount = hasCustomAmountForHike;
    const effectiveAmount = hasCustomAmount ? Number(override!.customAmount) : lastAmount;

    let effectiveNextDate: string;
    if (override?.customNextDueDate && /^\d{4}-\d{2}-\d{2}$/.test(override.customNextDueDate)) {
      const anchorDate = override.customNextDueDate;
      let overrideSteps = 0;
      effectiveNextDate = anchorDate;
      while (parseDateUtc(effectiveNextDate) < refMs - 2 * MS_PER_DAY && overrideSteps < 120) {
        overrideSteps += 1;
        effectiveNextDate = advanceDateByCadence(anchorDate, effectiveCadence, overrideSteps);
      }
    } else if (effectiveCadence !== detectedCadence) {
      let cadenceSteps = 1;
      effectiveNextDate = advanceDateByCadence(latestTx.date, effectiveCadence, cadenceSteps);
      while (parseDateUtc(effectiveNextDate) < refMs - 2 * MS_PER_DAY && cadenceSteps < 120) {
        cadenceSteps += 1;
        effectiveNextDate = advanceDateByCadence(latestTx.date, effectiveCadence, cadenceSteps);
      }
    } else {
      effectiveNextDate = detectedNextDate;
    }

    const daysUntilNext = Math.round((parseDateUtc(effectiveNextDate) - refMs) / MS_PER_DAY);
    const avgAmount = absAmounts.reduce((s, v) => s + v, 0) / absAmounts.length;
    const monthlyEquivalent = effectiveAmount * effectiveMeta.monthlyMultiplier;
    const annualEquivalent = monthlyEquivalent * 12;

    const displayMerchant = override?.customName || detectedName;
    const effectiveCategory = (override?.customCategory || detectedCategory) as CategoryName;
    const status = override?.status ?? "active";
    const cancelInfo =
      direction === "expense" ? getCancellationLink(displayMerchant, merchantKey) : null;
    const hasCustomPaymentsRemaining =
      override?.paymentsRemaining !== undefined && override?.paymentsRemaining !== null;
    const savedOverrideDateIso =
      hasCustomPaymentsRemaining && override?.updatedAt && override.updatedAt > 0
        ? getLocalIsoDate(new Date(override.updatedAt))
        : null;
    const paymentsPostedAfterOverride = savedOverrideDateIso
      ? deduped.filter((t) => t.date > savedOverrideDateIso).length
      : 0;
    const effectivePaymentsRemaining = hasCustomPaymentsRemaining
      ? Math.max(0, Math.round(override!.paymentsRemaining!) - paymentsPostedAfterOverride)
      : null;

    const isCustomized = Boolean(
      override &&
        (override.customName ||
          hasCustomAmount ||
          override.customCadence ||
          override.customNextDueDate ||
          override.customCategory ||
          override.endDate ||
          hasCustomPaymentsRemaining)
    );
    const effectiveEndDate =
      effectivePaymentsRemaining === 0
        ? latestTx.date
        : computeStreamEndDate(
            effectiveNextDate,
            effectiveCadence,
            override?.endDate ?? null,
            effectivePaymentsRemaining
          );

    const stream: RecurringStream = {
      merchantKey,
      merchantName: displayMerchant,
      category: effectiveCategory,
      direction,
      cadence: effectiveCadence,
      averageAmount: Number(avgAmount.toFixed(2)),
      lastAmount: Number(effectiveAmount.toFixed(2)),
      previousAmount: prevAmount !== null ? Number(prevAmount.toFixed(2)) : null,
      monthlyEquivalent: Number(monthlyEquivalent.toFixed(2)),
      annualEquivalent: Number(annualEquivalent.toFixed(2)),
      lastDate: latestTx.date,
      nextExpectedDate: effectiveNextDate,
      endDate: override?.endDate ?? null,
      paymentsRemaining: effectivePaymentsRemaining,
      effectiveEndDate,
      daysUntilNext,
      occurrences: deduped.length,
      priceChangeAmount,
      priceChangePct,
      status,
      accountName: latestTx.accountName,
      isManual: false,
      isCustomized,
      detectedName,
      detectedAmount,
      detectedCadence,
      detectedNextExpectedDate: detectedNextDate,
      detectedCategory,
      cancelUrl: cancelInfo?.url ?? null,
      cancelUrlIsDirect: cancelInfo?.isDirect ?? false,
    };

    if (direction === "expense") expenses.push(stream);
    else income.push(stream);
  }

  // Merge user-defined manual recurring bills & income
  for (const m of manualStreams) {
    const meta = CADENCE_META[m.cadence] ?? CADENCE_META.monthly;
    const anchorDate = m.nextDueDate;
    let steps = 0;
    let nextDate = anchorDate;
    while (parseDateUtc(nextDate) < refMs - 2 * MS_PER_DAY && steps < 120) {
      steps += 1;
      nextDate = advanceDateByCadence(anchorDate, m.cadence, steps);
    }
    const daysUntilNext = Math.round((parseDateUtc(nextDate) - refMs) / MS_PER_DAY);
    const monthlyEquivalent = m.amount * meta.monthlyMultiplier;
    const annualEquivalent = monthlyEquivalent * 12;
    const cancelInfo =
      m.direction === "expense"
        ? getCancellationLink(m.name, m.merchantKey, m.cancelUrl)
        : null;

    const effectiveEndDate = computeStreamEndDate(
      nextDate,
      m.cadence,
      m.endDate ?? null,
      m.paymentsRemaining ?? null
    );

    const stream: RecurringStream = {
      merchantKey: m.merchantKey,
      merchantName: m.name,
      category: m.category,
      direction: m.direction,
      cadence: m.cadence,
      averageAmount: Number(m.amount.toFixed(2)),
      lastAmount: Number(m.amount.toFixed(2)),
      previousAmount: null,
      monthlyEquivalent: Number(monthlyEquivalent.toFixed(2)),
      annualEquivalent: Number(annualEquivalent.toFixed(2)),
      lastDate: m.nextDueDate,
      nextExpectedDate: nextDate,
      endDate: m.endDate ?? null,
      paymentsRemaining: m.paymentsRemaining ?? null,
      effectiveEndDate,
      daysUntilNext,
      occurrences: 1,
      priceChangeAmount: 0,
      priceChangePct: 0,
      status: m.status,
      accountName: m.accountName || "Manual",
      isManual: true,
      manualId: m.id,
      cancelUrl: cancelInfo?.url ?? null,
      cancelUrlIsDirect: cancelInfo?.isDirect ?? false,
    };

    if (m.direction === "expense") expenses.push(stream);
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

export interface CalendarBillEvent {
  date: string; // YYYY-MM-DD
  day: number;
  stream: RecurringStream;
}

/**
 * Projects active recurring expenses and income onto all calendar dates in `yearMonth` (YYYY-MM)
 * for the Rocket Money-style Bill Calendar view.
 */
export function projectRecurringEventsForMonth(
  streams: RecurringStream[],
  yearMonth: string
): CalendarBillEvent[] {
  const [targetY, targetM] = yearMonth.split("-").map(Number);
  if (!targetY || !targetM) return [];

  const monthStartMs = Date.UTC(targetY, targetM - 1, 1);
  const daysInMonth = new Date(Date.UTC(targetY, targetM, 0)).getUTCDate();
  const monthEndMs = Date.UTC(targetY, targetM - 1, daysInMonth);

  const events: CalendarBillEvent[] = [];

  for (const stream of streams) {
    if (stream.status !== "active") continue;
    const anchor = stream.nextExpectedDate;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(anchor)) continue;

    if (stream.cadence === "monthly" || stream.cadence === "quarterly" || stream.cadence === "annual") {
      const [ay, am, ad] = anchor.split("-").map(Number);
      const monthDiff = (targetY - ay) * 12 + (targetM - am);
      const step = stream.cadence === "monthly" ? 1 : stream.cadence === "quarterly" ? 3 : 12;
      if (monthDiff % step === 0) {
        const day = Math.min(ad, daysInMonth);
        const date = `${targetY}-${String(targetM).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
        if (!stream.effectiveEndDate || date <= stream.effectiveEndDate) {
          events.push({ date, day, stream });
        }
      }
      continue;
    }

    // Weekly or biweekly: step backwards/forwards from anchor into [monthStartMs, monthEndMs]
    const intervalMs = (stream.cadence === "weekly" ? 7 : 14) * MS_PER_DAY;
    let curMs = parseDateUtc(anchor);
    if (curMs > monthEndMs) {
      const stepsBack = Math.ceil((curMs - monthEndMs) / intervalMs);
      curMs -= stepsBack * intervalMs;
    } else if (curMs < monthStartMs) {
      const stepsFwd = Math.ceil((monthStartMs - curMs) / intervalMs);
      curMs += stepsFwd * intervalMs;
    }

    // Walk back to find the earliest occurrence inside the month
    while (curMs - intervalMs >= monthStartMs) {
      curMs -= intervalMs;
    }
    let guard = 0;
    while (curMs <= monthEndMs && guard < 10) {
      if (curMs >= monthStartMs) {
        const dt = new Date(curMs);
        const iso = formatDateUtc(curMs);
        if (!stream.effectiveEndDate || iso <= stream.effectiveEndDate) {
          events.push({
            date: iso,
            day: dt.getUTCDate(),
            stream,
          });
        }
      }
      curMs += intervalMs;
      guard += 1;
    }
  }

  return events.sort((a, b) => a.day - b.day || b.stream.lastAmount - a.stream.lastAmount);
}
