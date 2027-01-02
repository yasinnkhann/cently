import { generateText, isStepCount, tool } from "ai";
import { z } from "zod";
import {
  ASK_INTENTS,
  ASK_SUGGESTIONS,
  runAskQuery,
  type AskAnswer,
  type AskApiResponse,
  type AskContext,
  type AskQuery,
  type AskTxLite,
} from "@/lib/askCently";
import {
  computeHysaSweepPlan,
  getCardPerkPeriodKey,
  getEffectiveExpenseAmount,
} from "@/lib/analyticsCore";
import { simulateWhatIfScenario } from "@/lib/cashflowPlanner";
import { projectFutureCashFlow } from "@/lib/futureForecast";
import { formatCurrency } from "@/lib/format";
import type { CategoryName, DashboardPayload, TransactionRecord } from "@/types/finance";

export const DEFAULT_ASK_MODEL = "openai/gpt-4.1-mini";
export const FALLBACK_ASK_MODELS = ["openai/gpt-4.1-nano", "alibaba/qwen3.7-flash"];

const MINUTE_MS = 60_000;
const HOUR_MS = 3_600_000;
const MAX_PER_MINUTE = 12;
const MAX_PER_HOUR = 50;

const rateBuckets = new Map<string, number[]>();

export function checkAskRateLimit(key: string, nowMs = Date.now()): { ok: boolean; retryAfterSec?: number } {
  const prev = rateBuckets.get(key) ?? [];
  const recentHour = prev.filter((t) => nowMs - t < HOUR_MS);
  const recentMin = recentHour.filter((t) => nowMs - t < MINUTE_MS);

  if (recentMin.length >= MAX_PER_MINUTE) {
    const oldestMin = recentMin[0] ?? nowMs;
    rateBuckets.set(key, recentHour);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((MINUTE_MS - (nowMs - oldestMin)) / 1000)) };
  }
  if (recentHour.length >= MAX_PER_HOUR) {
    const oldestHour = recentHour[0] ?? nowMs;
    rateBuckets.set(key, recentHour);
    return { ok: false, retryAfterSec: Math.max(1, Math.ceil((HOUR_MS - (nowMs - oldestHour)) / 1000)) };
  }

  recentHour.push(nowMs);
  rateBuckets.set(key, recentHour);
  if (rateBuckets.size > 200) {
    for (const [k, stamps] of rateBuckets.entries()) {
      if (stamps.every((t) => nowMs - t >= HOUR_MS)) rateBuckets.delete(k);
    }
  }
  return { ok: true };
}

export function buildAskContext(payload: DashboardPayload, todayIso: string): AskContext {
  return {
    todayIso,
    transactions: payload.transactions,
    recurringExpenses: payload.recurringExpenses,
    recurringIncome: payload.recurringIncome,
    priceHikes: payload.priceHikes,
    safeToSpend: payload.safeToSpend,
    netWorth: payload.netWorth,
    netWorthHistory: payload.netWorthHistory,
    budgets: payload.budgets,
    allCategories: payload.allCategories,
    accounts: payload.accounts,
    liabilities: payload.liabilities,
    manualAssets: payload.manualAssets,
    goals: payload.goals,
    monthlyHistory: payload.monthlyHistory,
    plannedEvents: payload.plannedEvents,
  };
}

function normalizeCategoryInput(raw: string | null | undefined, allCategories: CategoryName[]): CategoryName | null {
  if (!raw) return null;
  const target = raw.trim().toLowerCase();
  return allCategories.find((c) => c.toLowerCase() === target) ?? null;
}

function toTxLite(tx: TransactionRecord): AskTxLite {
  return {
    id: tx.id,
    date: tx.date,
    name: (tx.merchantName && tx.merchantName.trim()) || tx.name,
    amount: tx.amount,
    category: (tx.userCategory ?? tx.category) as CategoryName,
    accountName: tx.accountName,
  };
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export interface AskToolCollector {
  structuredCard: AskAnswer | null;
  searchCard: AskAnswer | null;
}

export function buildGatewayAskTools(
  payload: DashboardPayload,
  todayIso: string,
  collector: AskToolCollector
) {
  const ctx = buildAskContext(payload, todayIso);

  const runAnalyticsQuery = tool({
    description:
      "Compute exact totals, category breakdowns, top merchants, largest purchases, month-to-month comparisons, subscriptions, price hikes, upcoming bills, safe-to-spend, net worth, or budget status.",
    inputSchema: z.object({
      intent: z.enum(ASK_INTENTS),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe("Inclusive YYYY-MM-DD start date"),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe("Inclusive YYYY-MM-DD end date"),
      merchant: z.string().nullable().optional().describe("Merchant keyword to filter"),
      category: z.string().nullable().optional().describe("Category name"),
      amount: z.number().nullable().optional().describe("Purchase dollar amount for afford"),
      monthA: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional().describe("Focus month YYYY-MM for compare_months"),
      monthB: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional().describe("Baseline month YYYY-MM for compare_months"),
      limit: z.number().int().min(1).max(25).nullable().optional(),
    }),
    execute: async (input) => {
      const normalizedCat = normalizeCategoryInput(input.category, payload.allCategories);
      const q: AskQuery = {
        intent: input.intent,
        from: input.from ?? null,
        to: input.to ?? null,
        merchant: input.merchant ?? null,
        category: normalizedCat,
        amount: input.amount ?? null,
        monthA: input.monthA ?? null,
        monthB: input.monthB ?? null,
        limit: input.limit ?? null,
      };
      const ans = runAskQuery(q, ctx);
      if (ans.handled && (ans.stats.length > 0 || ans.rows.length > 0 || ans.transactions.length > 0 || ans.openWhatIfAmount !== null)) {
        collector.structuredCard = ans;
      }
      return {
        handled: ans.handled,
        title: ans.title,
        summary: ans.summary,
        periodLabel: ans.periodLabel,
        stats: ans.stats,
        rows: ans.rows.slice(0, 10),
        sampleTransactions: ans.transactions.slice(0, 6),
      };
    },
  });

  const searchTransactions = tool({
    description:
      "Search the user's transactions across one or more keywords (e.g. ['coffee', 'starbucks', 'peet']), optional category, type, minAmount, or date range. Returns exact counts, totals, monthly breakdown, and matching entries.",
    inputSchema: z.object({
      terms: z.array(z.string().min(1).max(60)).max(12).optional().describe("Case-insensitive keywords matched with OR across merchant/name/notes/tags"),
      category: z.string().nullable().optional().describe("Optional category filter"),
      from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional(),
      type: z.enum(["expense", "income", "all"]).optional().default("expense"),
      minAmount: z.number().nonnegative().nullable().optional(),
      limit: z.number().int().min(1).max(15).optional().default(8),
    }),
    execute: async ({ terms, category, from, to, type, minAmount, limit }) => {
      const cat = normalizeCategoryInput(category, payload.allCategories);
      const cleanTerms = (terms ?? []).map((t) => t.trim().toLowerCase()).filter(Boolean);
      const effectiveFrom = from ?? `${todayIso.slice(0, 4)}-01-01`;
      const effectiveTo = to ?? todayIso;

      const matches = payload.transactions.filter((tx) => {
        if (tx.isTransfer || tx.isExcluded) return false;
        if (tx.date < effectiveFrom || tx.date > effectiveTo) return false;
        if (type === "expense" && tx.amount <= 0) return false;
        if (type === "income" && (tx.amount >= 0 || Boolean(tx.offsetCategory))) return false;
        if (cat) {
          const txCat = (tx.userCategory ?? tx.category).toLowerCase();
          const hasSplit = tx.splits?.some((s) => s.category.toLowerCase() === cat.toLowerCase()) ?? false;
          if (txCat !== cat.toLowerCase() && tx.offsetCategory?.toLowerCase() !== cat.toLowerCase() && !hasSplit) {
            return false;
          }
        }
        if (minAmount !== null && minAmount !== undefined && Math.abs(tx.amount) < minAmount) return false;
        if (cleanTerms.length > 0) {
          const hay = `${tx.name} ${tx.merchantName ?? ""} ${tx.normalizedMerchant ?? ""} ${(tx.tags ?? []).join(" ")} ${tx.notes ?? ""}`.toLowerCase();
          if (!cleanTerms.some((term) => hay.includes(term))) return false;
        }
        return true;
      });

      let totalSpending = 0;
      let totalIncome = 0;
      const byMerchant = new Map<string, number>();
      for (const tx of matches) {
        const label = (tx.merchantName && tx.merchantName.trim()) || tx.name;
        if (tx.amount > 0) {
          const eff = getEffectiveExpenseAmount(tx);
          totalSpending += eff;
          byMerchant.set(label, (byMerchant.get(label) ?? 0) + eff);
        } else if (tx.offsetCategory) {
          totalSpending -= Math.abs(tx.amount);
          byMerchant.set(label, (byMerchant.get(label) ?? 0) - Math.abs(tx.amount));
        } else {
          totalIncome += Math.abs(tx.amount);
          if (type === "income") {
            byMerchant.set(label, (byMerchant.get(label) ?? 0) + Math.abs(tx.amount));
          }
        }
      }
      const totalNet =
        type === "income"
          ? round2(totalIncome)
          : round2(Math.max(0, totalSpending));
      const rows = [...byMerchant.entries()]
        .filter(([, amount]) => amount > 0.005)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([label, amount]) => ({ label, amount: round2(amount) }));

      const topMatches = matches.slice(0, limit).map(toTxLite);
      const searchHint = cleanTerms.length === 1 ? cleanTerms[0] : rows[0]?.label;

      if (matches.length > 0) {
        collector.searchCard = {
          handled: true,
          intent: "spend_total",
          title: cleanTerms.length ? `Search: ${cleanTerms.slice(0, 3).join(", ")}` : cat || "Matching transactions",
          summary: `Found ${matches.length} matching transactions totaling ${formatCurrency(totalNet)}.`,
          periodLabel: `${effectiveFrom} – ${effectiveTo}`,
          stats: [
            { label: "Total", value: totalNet, kind: "money" },
            { label: "Matches", value: matches.length, kind: "count" },
            ...(matches.length > 0 ? [{ label: "Average", value: round2(totalNet / matches.length), kind: "money" as const }] : []),
          ],
          rows,
          rowsTitle: "By merchant",
          transactions: topMatches,
          jump: {
            search: searchHint,
            category: cat ?? undefined,
            dateFrom: effectiveFrom,
            dateTo: effectiveTo,
          },
          openWhatIfAmount: null,
          followUps: [],
        };
      }

      return {
        from: effectiveFrom,
        to: effectiveTo,
        count: matches.length,
        total: totalNet,
        average: matches.length > 0 ? round2(totalNet / matches.length) : 0,
        topMerchants: rows,
        transactions: topMatches,
      };
    },
  });

  const getFinancialSnapshot = tool({
    description:
      "Get a safe summary of the user's finances: monthly income/spending history (up to 6 months), safe-to-spend, emergency runway, 50/30/20 allocation, credit health, goals, spending anomalies, investments/FIRE, and top recurring charges.",
    inputSchema: z.object({
      monthsHistory: z.number().int().min(1).max(12).optional().default(6),
    }),
    execute: async ({ monthsHistory }) => {
      const creditMap = new Map(payload.accounts.map((a) => [a.id, a]));
      const hysaSweepPlan = payload.cashYield
        ? computeHysaSweepPlan({
            cashYield: payload.cashYield,
            emergencyRunway: payload.emergencyRunway,
            safeToSpend: payload.safeToSpend,
            reserveMonths: 1,
            inFlightTransferAmount: payload.netWorthInsights?.inFlightTransferAmount ?? 0,
          })
        : null;
      return {
        todayIso,
        selectedMonth: payload.selectedMonth,
        safeToSpend: payload.safeToSpend,
        netWorth: payload.netWorth,
        netWorthInsights: payload.netWorthInsights ?? null,
        monthlyHistory: payload.monthlyHistory.slice(-monthsHistory).map((m) => ({
          month: m.month,
          label: m.label,
          income: m.income,
          spending: m.spending,
          net: m.net,
          savingsRate: m.savingsRate,
        })),
        emergencyRunway: payload.emergencyRunway
          ? {
              monthsTotalRunway: payload.emergencyRunway.monthsTotalRunway,
              monthsEssentialsRunway: payload.emergencyRunway.monthsEssentialsRunway,
              avgMonthlySpend: payload.emergencyRunway.avgMonthlySpend,
              avgMonthlyNeeds: payload.emergencyRunway.avgMonthlyNeeds,
              targetAmount6Mo: payload.emergencyRunway.targetAmount6Mo,
              tier: payload.emergencyRunway.tier,
            }
          : null,
        needsWantsSavings: payload.needsWantsSavings
          ? {
              needsPct: payload.needsWantsSavings.needsPct,
              wantsPct: payload.needsWantsSavings.wantsPct,
              savingsPct: payload.needsWantsSavings.savingsPct,
              topWants: payload.needsWantsSavings.wantsCategories.slice(0, 5),
              topNeeds: payload.needsWantsSavings.needsCategories.slice(0, 5),
            }
          : null,
        creditHealth: payload.creditHealth
          ? {
              totalCreditBalance: payload.creditHealth.totalCreditBalance,
              totalCreditLimit: payload.creditHealth.totalCreditLimit,
              overallUtilizationPct: payload.creditHealth.overallUtilizationPct,
              utilizationTier: payload.creditHealth.utilizationTier,
              statementShortfall: payload.creditHealth.statementShortfall,
              cards: payload.creditHealth.cards.slice(0, 6).map((c) => ({
                name: c.name,
                balance: c.balance,
                limit: c.limit,
                apr: c.apr,
                minimumPayment: c.minimumPayment,
              })),
            }
          : null,
        debtsAndLoans: payload.liabilities.slice(0, 8).map((l) => {
          const acc = creditMap.get(l.accountId);
          return {
            name: acc?.name || "Debt account",
            kind: l.kind,
            balance: acc ? round2(Math.abs(acc.currentBalance)) : null,
            apr: l.apr,
            minimumPayment: l.minimumPayment,
            nextDueDate: l.nextDueDate,
          };
        }),
        manualDebts: (payload.manualAssets ?? [])
          .filter((a) => a.kind === "liability" && a.balance > 0)
          .slice(0, 8)
          .map((a) => ({
            name: a.name,
            subtype: a.subtype,
            balance: round2(a.balance),
          })),
        spendingAnomalies: (payload.spendingAnomalies ?? []).slice(0, 5),
        goals: payload.goals.slice(0, 8).map((g) => ({
          name: g.name,
          type: g.type,
          current: g.effectiveCurrentAmount,
          target: g.targetAmount,
          progressPct: g.progressPct,
          monthlyContribution: g.monthlyContribution,
          projectedDate: g.projectedDate,
          onTrack: g.onTrack,
        })),
        fireProgress: payload.fireProgress
          ? {
              currentPortfolio: payload.fireProgress.currentPortfolio,
              investedAssets: payload.fireProgress.investedAssets,
              liquidCash: payload.fireProgress.liquidCash,
              annualSpend: payload.fireProgress.annualSpend,
              leanFiTarget: payload.fireProgress.leanFiTarget,
              fullFiTarget: payload.fireProgress.fullFiTarget,
              fullFiPct: payload.fireProgress.fullFiPct,
              estimatedYearsToFullFi: payload.fireProgress.estimatedYearsToFullFi,
            }
          : null,
        topRecurringExpenses: payload.recurringExpenses
          .filter((r) => r.status === "active" && r.direction === "expense")
          .sort((a, b) => b.monthlyEquivalent - a.monthlyEquivalent)
          .slice(0, 10)
          .map((r) => ({
            name: r.merchantName,
            category: r.category,
            cadence: r.cadence,
            monthlyEquivalent: r.monthlyEquivalent,
            lastAmount: r.lastAmount,
            nextDue: r.nextExpectedDate,
          })),
        priceHikes: payload.priceHikes.slice(0, 5).map((h) => ({
          name: h.merchantName,
          increase: h.priceChangeAmount,
          pct: h.priceChangePct,
          currentAmount: h.lastAmount,
        })),
        cashYield: payload.cashYield
          ? {
              weightedAvgApy: payload.cashYield.weightedAvgApy,
              projectedAnnualInterest: payload.cashYield.projectedAnnualInterest,
              idleSavingsBalance: payload.cashYield.idleSavingsBalance,
              potentialExtraAnnualInterest: payload.cashYield.potentialExtraAnnualInterest,
              totalInterestEarnedYtd: payload.cashYield.totalInterestEarnedYtd,
              accounts: payload.cashYield.accounts.map((a) => ({
                name: a.name,
                balance: a.balance,
                apy: a.apy,
                impliedApy: a.impliedApy,
                apyStatus: a.apyStatus,
                lastInterestAmount: a.lastInterestAmount,
                interestEarnedYtd: a.interestEarnedYtd,
              })),
              hysaSweepPlan,
            }
          : null,
        rothAndInvestments: payload.investmentInsights
          ? {
              hasRothAccount: payload.investmentInsights.hasRothAccount,
              rothBalance: payload.investmentInsights.rothBalance,
              rothPrincipalBasis: payload.investmentInsights.rothPrincipalBasis,
              rothEstimatedEarnings: payload.investmentInsights.rothEstimatedEarnings,
              rothUninvestedCash: payload.investmentInsights.rothUninvestedCash,
              activeRothTaxYear: payload.investmentInsights.activeRothTaxYear,
              rothTaxYears: payload.investmentInsights.rothTaxYears,
            }
          : null,
        cardTrackers: payload.cardTrackers
          ? {
              activeCount: payload.cardTrackers.activeCount,
              canceledCount: payload.cardTrackers.canceledCount,
              openedLast24MoCount: payload.cardTrackers.openedLast24MoCount,
              renewalsSoonCount: payload.cardTrackers.renewalsSoonCount,
              totalNetValue: payload.cardTrackers.totalNetValue,
              cards: payload.cardTrackers.cards.slice(0, 12).map((c) => {
                let unclaimedPerksCount = 0;
                let unclaimedPerksValue = 0;
                if (c.status !== "canceled") {
                  for (const perk of c.perks) {
                    if (!perk.usedPeriods.includes(getCardPerkPeriodKey(perk.cadence, todayIso))) {
                      unclaimedPerksCount += 1;
                      unclaimedPerksValue += perk.value;
                    }
                  }
                }
                return {
                  cardName: c.cardName,
                  status: c.status,
                  annualFee: c.annualFee,
                  effectiveRenewalDate: c.effectiveRenewalDate,
                  daysUntilRenewal: c.daysUntilRenewal,
                  bonusEarned: c.bonusEarned,
                  bonusRemaining: c.bonusRemaining,
                  daysSinceLastActivity: c.daysSinceLastActivity,
                  unclaimedPerksCount,
                  unclaimedPerksValue,
                };
              }),
            }
          : null,
        taxPrep: (payload.taxPrep ?? []).slice(0, 2).map((t) => ({
          taxYear: t.taxYear,
          taxableInterestYtd: t.taxableInterestYtd ?? 0,
          taxableDividendsYtd: t.taxableDividendsYtd,
          taxFreeDividendsYtd: t.taxFreeDividendsYtd,
          taxableRealizedProceedsYtd: t.taxableRealizedProceedsYtd,
          rothContributionsYtd: t.rothContributionsYtd,
          totalTaggedDeductibles: t.totalTaggedDeductibles,
        })),
        activeCategories: payload.allCategories,
      };
    },
  });

  const simulateAffordability = tool({
    description:
      "Simulate buying something one-time and/or changing monthly spending/income against the user's live Checking, Savings/HYSA, 30-day bills, paychecks, and emergency runway.",
    inputSchema: z.object({
      oneTimeExpense: z.number().nonnegative().default(0),
      monthlySpendDelta: z.number().nonnegative().optional().default(0),
      monthlyIncomeDelta: z.number().optional().default(0),
      paymentMethod: z.enum(["checking", "savings", "credit_card", "installments"]).optional().default("savings"),
      installmentMonths: z.number().int().min(2).max(84).optional().default(12),
      installmentApr: z.number().min(0).max(40).optional().default(0),
      spendBucket: z.enum(["needs", "wants"]).optional().default("wants"),
      delayUntilNextPaycheck: z.boolean().optional().default(false),
    }),
    execute: async (input) => {
      const sim = simulateWhatIfScenario({
        oneTimeExpense: input.oneTimeExpense,
        monthlySpendDelta: input.monthlySpendDelta ?? 0,
        monthlyIncomeDelta: input.monthlyIncomeDelta ?? 0,
        monthlySpendBucket: input.spendBucket ?? "wants",
        paymentMethod: input.paymentMethod ?? "savings",
        installmentMonths: input.installmentMonths,
        installmentApr: input.installmentApr,
        delayUntilNextPaycheck: input.delayUntilNextPaycheck ?? false,
        safeToSpend: payload.safeToSpend,
        emergencyRunway: payload.emergencyRunway,
        needsWantsSavings: payload.needsWantsSavings,
        monthlyHistory: payload.monthlyHistory,
        transactions: payload.transactions,
        recurringExpenses: payload.recurringExpenses,
        recurringIncome: payload.recurringIncome,
        liabilities: payload.liabilities,
        accounts: payload.accounts,
        todayIso,
      });

      if (input.oneTimeExpense > 0) {
        collector.structuredCard = {
          handled: true,
          intent: "afford",
          title: sim.verdictTitle,
          summary: sim.verdictReasons[0] ?? sim.verdictTitle,
          periodLabel: null,
          stats: [
            { label: "Total free cash after", value: round2(sim.afterSafeToSpend), kind: "money", tone: sim.afterSafeToSpend >= 0 ? "good" : "bad" },
            { label: "Emergency runway", value: Number(sim.afterEmergencyMonths.toFixed(1)), kind: "months", tone: sim.afterEmergencyMonths >= 3 ? "good" : "bad" },
            ...(sim.recoveryMonths !== null ? [{ label: "Rebuild time", value: sim.recoveryMonths, kind: "months" as const }] : []),
          ],
          rows: [],
          transactions: [],
          jump: null,
          openWhatIfAmount: input.oneTimeExpense,
          followUps: ["How much is safe to spend?", "Upcoming bills"],
        };
      }

      return {
        verdict: sim.verdict,
        verdictTitle: sim.verdictTitle,
        verdictReasons: sim.verdictReasons,
        checkingTransferNeeded: sim.checkingTransferNeeded,
        afterSafeToSpend: sim.afterSafeToSpend,
        afterRunwayMinChecking: sim.afterRunwayMinChecking,
        afterRunwayMinAllCash: sim.afterRunwayMinAllCash,
        afterEmergencyMonths: sim.afterEmergencyMonths,
        recoveryMonths: sim.recoveryMonths,
        avgMonthlyNetSurplus: sim.avgMonthlyNetSurplus,
        effectiveMonthlyPaymentAdded: sim.effectiveMonthlyPaymentAdded,
        totalInterestCost: sim.totalInterestCost,
        lostAnnualInterest: sim.lostAnnualInterest,
        nextPaycheckDate: sim.nextPaycheckDate,
        nextPaycheckAmount: sim.nextPaycheckAmount,
      };
    },
  });

  const projectCashFlowForecast = tool({
    description:
      "Project future monthly cash flow, savings, ending cash, debt balances, and net worth through a future month (e.g. end of next year). Automatically models loan payoff dates and rolls freed-up monthly payments back into leftover cash without double-counting.",
    inputSchema: z.object({
      targetMonth: z.string().regex(/^\d{4}-\d{2}$/).nullable().optional().describe("Target future month YYYY-MM"),
      monthsAhead: z.number().int().min(1).max(60).nullable().optional().default(12),
      extraMonthlyIncome: z.number().optional().default(0),
      extraMonthlySpending: z.number().optional().default(0),
      extraMonthlyDebtPayment: z.number().nonnegative().optional().default(0),
      additionalDebts: z
        .array(
          z.object({
            name: z.string().min(1).max(80),
            balance: z.number().positive(),
            monthlyPayment: z.number().positive(),
            apr: z.number().min(0).max(50).optional().default(0),
            includedInBaseline: z.boolean().optional().default(true),
          })
        )
        .max(5)
        .optional(),
    }),
    execute: async (input) => {
      const forecast = projectFutureCashFlow({
        todayIso,
        targetMonth: input.targetMonth ?? null,
        horizonMonths: input.monthsAhead ?? 12,
        netWorth: payload.netWorth,
        monthlyHistory: payload.monthlyHistory,
        recurringExpenses: payload.recurringExpenses,
        recurringIncome: payload.recurringIncome,
        accounts: payload.accounts,
        liabilities: payload.liabilities,
        manualAssets: payload.manualAssets,
        goals: payload.goals,
        extraMonthlyIncome: input.extraMonthlyIncome ?? 0,
        extraMonthlySpending: input.extraMonthlySpending ?? 0,
        extraMonthlyDebtPayment: input.extraMonthlyDebtPayment ?? 0,
        plannedEvents: payload.plannedEvents,
        additionalDebts: input.additionalDebts,
      });

      collector.structuredCard = {
        handled: true,
        intent: "cashflow_forecast",
        title: `Cash flow outlook through ${forecast.targetMonth}`,
        summary: `Projected monthly net moves from ${formatCurrency(forecast.baselineMonthlyNet, { decimals: 0 })}/mo to ${formatCurrency(forecast.projectedEndingMonthlyNet, { decimals: 0 })}/mo.`,
        periodLabel: `${forecast.horizonMonths} mo forecast`,
        stats: [
          { label: "Net / mo then", value: forecast.projectedEndingMonthlyNet, kind: "money", tone: forecast.projectedEndingMonthlyNet >= 0 ? "good" : "bad" },
          { label: "Cash delta", value: forecast.cashDelta, kind: "money", tone: forecast.cashDelta >= 0 ? "good" : "bad" },
          ...(forecast.startingDebt > 0
            ? [{ label: "Debt paid down", value: forecast.debtPaidDown, kind: "money" as const, tone: "good" as const }]
            : [{ label: "Ending NW", value: forecast.endingNetWorth, kind: "money" as const }]),
          { label: "Ending cash", value: forecast.endingCash, kind: "money" },
        ],
        rows: forecast.milestones.map((ms) => ({
          label: `${ms.debtName} paid off`,
          sublabel: ms.label,
          amount: ms.freedMonthly,
          delta: ms.freedMonthly,
        })),
        rowsTitle: forecast.milestones.length > 0 ? "Loan payoff milestones (+freed/mo)" : undefined,
        transactions: [],
        jump: null,
        openWhatIfAmount: null,
        followUps: ["Net worth", "How much is safe to spend?"],
      };

      return {
        targetMonth: forecast.targetMonth,
        horizonMonths: forecast.horizonMonths,
        monthsSampled: forecast.monthsSampled,
        baselineMonthlyIncome: forecast.baselineMonthlyIncome,
        baselineMonthlySpending: forecast.baselineMonthlySpending,
        baselineMonthlyNet: forecast.baselineMonthlyNet,
        projectedEndingMonthlyNet: forecast.projectedEndingMonthlyNet,
        startingCash: forecast.startingCash,
        endingCash: forecast.endingCash,
        cashDelta: forecast.cashDelta,
        startingDebt: forecast.startingDebt,
        endingDebt: forecast.endingDebt,
        debtPaidDown: forecast.debtPaidDown,
        startingNetWorth: forecast.startingNetWorth,
        endingNetWorth: forecast.endingNetWorth,
        totalFreedMonthlyAfterPayoffs: forecast.totalFreedMonthlyAfterPayoffs,
        debts: forecast.debts,
        milestones: forecast.milestones,
        unmodeledDebts: forecast.unmodeledDebts,
        notes: forecast.notes,
      };
    },
  });

  return {
    runAnalyticsQuery,
    searchTransactions,
    getFinancialSnapshot,
    simulateAffordability,
    projectCashFlowForecast,
  };
}

export function buildUnavailableFallbackAnswer(reason?: string): AskApiResponse {
  return {
    source: "local",
    aiNotice: reason,
    answer: {
      handled: false,
      intent: null,
      title: "Try a direct question",
      summary:
        "That open-ended question needs AI reasoning, which isn't connected right now. Try asking with a merchant, category, or timeframe — those run free and offline right away.",
      periodLabel: null,
      stats: [],
      rows: [],
      transactions: [],
      jump: null,
      openWhatIfAmount: null,
      followUps: ASK_SUGGESTIONS,
    },
  };
}

export async function answerWithGatewayAi(input: {
  question: string;
  history?: Array<{ role: "user" | "assistant"; text: string }>;
  payload: DashboardPayload;
  todayIso: string;
}): Promise<AskApiResponse> {
  const configuredModel = process.env.AI_GATEWAY_MODEL?.trim();
  const primaryModel = configuredModel || DEFAULT_ASK_MODEL;
  const fallbackModels = FALLBACK_ASK_MODELS.filter((m) => m !== primaryModel);

  const collector: AskToolCollector = { structuredCard: null, searchCard: null };
  const tools = buildGatewayAskTools(input.payload, input.todayIso, collector);

  const historyLines = (input.history ?? [])
    .slice(-4)
    .map((h) => `${h.role === "user" ? "User" : "Assistant"}: ${h.text.slice(0, 300)}`)
    .join("\n");

  const prompt = historyLines
    ? `Recent conversation:\n${historyLines}\n\nCurrent question: ${input.question}`
    : input.question;

  const system = [
    `You are Ask Cently, a helpful personal finance assistant answering questions about the user's real Cently ledger.`,
    `Today's date is ${input.todayIso}.`,
    `Always call read-only tools first to look up real numbers. Never invent or estimate dollar amounts, counts, or dates.`,
    `For future savings, year-end cash flow, or loan payoff questions (including hypothetical loans), always call projectCashFlowForecast and clarify that paying off loans increases monthly net cash flow rather than gross income.`,
    `If a merchant word might map to multiple store names (e.g. "coffee" -> Starbucks/Peet's/Blue Bottle), check top_merchants or search multiple relevant terms.`,
    `Write a concise, consumer-friendly answer in 2 to 4 plain sentences (under 90 words). Skip markdown headings or giant tables since the UI renders data cards beneath your text.`,
    `If the user has zero data or no matching records for something, say so plainly and suggest a helpful next check.`,
  ].join(" ");

  try {
    const result = await generateText({
      model: primaryModel,
      system,
      prompt,
      tools,
      stopWhen: isStepCount(5),
      maxOutputTokens: 450,
      providerOptions: {
        gateway: {
          disallowPromptTraining: true,
          models: fallbackModels,
          tags: ["ask-cently"],
        },
      },
    });

    const card = collector.structuredCard ?? collector.searchCard;
    const cleanText = result.text.trim();
    const fallbackFollowUps = card?.followUps?.length ? card.followUps : ASK_SUGGESTIONS.slice(0, 3);

    return {
      source: "ai",
      model: primaryModel,
      answer: {
        handled: Boolean(cleanText || card),
        intent: card?.intent ?? null,
        title: card?.title || "Answer",
        summary: cleanText || card?.summary || "I checked your numbers but couldn't summarize that cleanly.",
        periodLabel: card?.periodLabel ?? null,
        stats: card?.stats ?? [],
        rows: card?.rows ?? [],
        rowsTitle: card?.rowsTitle,
        transactions: card?.transactions ?? [],
        jump: card?.jump ?? null,
        openWhatIfAmount: card?.openWhatIfAmount ?? null,
        followUps: fallbackFollowUps,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    const lower = msg.toLowerCase();
    let notice = "AI fallback is temporarily unavailable.";
    if (lower.includes("429") || lower.includes("rate limit")) {
      notice = "Free AI tier rate limit reached for a moment — try again shortly or use a specific merchant/category question.";
    } else if (lower.includes("credit") || lower.includes("customer_verification")) {
      notice = "AI Gateway needs your Vercel team's free monthly credits verified to run open-ended questions.";
    } else if (lower.includes("oidc") || lower.includes("api key") || lower.includes("unauthorized") || lower.includes("401")) {
      notice = "AI Gateway credentials are not active in this environment (works on Vercel deployments with OIDC or AI_GATEWAY_API_KEY).";
    }
    console.warn("Ask Cently AI fallback failed:", msg.slice(0, 240));
    return buildUnavailableFallbackAnswer(notice);
  }
}
