export const CATEGORIES = [
  "Income",
  "Housing",
  "Groceries",
  "Dining",
  "Subscriptions",
  "Transportation",
  "Utilities",
  "Shopping",
  "Health",
  "Entertainment",
  "Travel",
  "Personal",
  "Loans & Debt",
  "P2P & Sent",
  "Fees & Interest",
  "Investments",
  "Transfer",
  "Other",
] as const;

export type DefaultCategoryName = (typeof CATEGORIES)[number];
export type CategoryName = DefaultCategoryName | (string & {});

export const EXPENSE_CATEGORIES: CategoryName[] = CATEGORIES.filter(
  (c) => c !== "Income" && c !== "Transfer"
);

export const CATEGORY_COLORS: Record<string, string> = {
  Income: "#10b981",
  Housing: "#6366f1",
  Groceries: "#22c55e",
  Dining: "#f97316",
  Subscriptions: "#ec4899",
  Transportation: "#38bdf8",
  Utilities: "#eab308",
  Shopping: "#a855f7",
  Health: "#14b8a6",
  Entertainment: "#f43f5e",
  Travel: "#06b6d4",
  Personal: "#fb7185",
  "Loans & Debt": "#f59e0b",
  "P2P & Sent": "#8b5cf6",
  "Fees & Interest": "#ef4444",
  Investments: "#3b82f6",
  Transfer: "#64748b",
  Other: "#94a3b8",
};

export interface CustomCategoryRecord {
  name: string;
  color: string;
  createdAt: number;
}

export function getCategoryColor(
  category: string,
  customCategories?: CustomCategoryRecord[]
): string {
  if (customCategories) {
    const found = customCategories.find(
      (c) => c.name.toLowerCase() === category.toLowerCase()
    );
    if (found) return found.color;
  }
  return CATEGORY_COLORS[category] ?? "#94a3b8";
}

export interface PlaidItemRecord {
  id: string;
  itemId: string;
  institutionId: string | null;
  institutionName: string;
  status: "active" | "needs_reauth" | "error";
  errorMessage: string | null;
  isDemo: boolean;
  lastSyncedAt: number | null;
  createdAt: number;
}

export interface AccountRecord {
  id: string;
  itemId: string;
  institutionName: string;
  plaidAccountId: string | null;
  name: string;
  originalName?: string;
  customName?: string | null;
  officialName: string | null;
  mask: string | null;
  type: "depository" | "credit" | "loan" | "investment" | "other";
  subtype: string | null;
  currentBalance: number;
  availableBalance: number | null;
  limitAmount: number | null;
  isoCurrencyCode: string;
  apy?: number | null;
  hidden: boolean;
  updatedAt: number;
}

export interface TransactionSplitRecord {
  id: string;
  transactionId: string;
  category: CategoryName;
  amount: number;
  notes: string | null;
}

export interface TransactionRecord {
  id: string;
  accountId: string;
  accountName: string;
  accountMask: string | null;
  institutionName: string;
  plaidTransactionId: string | null;
  date: string; // YYYY-MM-DD
  authorizedDate: string | null;
  name: string;
  merchantName: string | null;
  normalizedMerchant: string;
  /**
   * Plaid sign convention:
   *  > 0  = money leaving account (expense/outflow)
   *  < 0  = money entering account (income/refund/inflow)
   */
  amount: number;
  isoCurrencyCode: string;
  category: CategoryName;
  plaidPrimaryCategory: string | null;
  plaidDetailedCategory: string | null;
  pending: boolean;
  isTransfer: boolean;
  isExcluded: boolean;
  userCategory: CategoryName | null;
  offsetCategory?: CategoryName | null;
  tags?: string[];
  notes: string | null;
  source: "plaid" | "csv" | "manual" | "demo";
  splits?: TransactionSplitRecord[];
  iou?: {
    id: string;
    owedAmount: number;
    personName: string | null;
    status: "open" | "settled";
    settledTxId: string | null;
    notes: string | null;
  } | null;
}

export interface CategoryRule {
  id: string;
  pattern: string;
  category: CategoryName;
  isTransfer: boolean;
  createdAt: number;
}

export type BudgetBucket = "needs" | "wants" | "savings";

export interface AllocationOverrideRecord {
  scope: "category" | "merchant";
  targetKey: string; // lowercased category name or normalized merchant key
  displayLabel: string | null;
  bucket: BudgetBucket;
  updatedAt: number;
}

export interface BudgetRecord {
  category: CategoryName;
  monthlyLimit: number;
  rollover?: boolean;
  updatedAt: number;
}

export type RecurringCadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "annual";

export interface ManualRecurringRecord {
  id: string;
  merchantKey: string;
  name: string;
  category: CategoryName;
  direction: "expense" | "income";
  amount: number;
  cadence: RecurringCadence;
  nextDueDate: string; // YYYY-MM-DD
  endDate?: string | null; // Optional YYYY-MM-DD last payment date
  paymentsRemaining?: number | null; // Optional countdown of remaining payments
  accountName: string;
  cancelUrl: string | null;
  status: "active" | "canceled" | "dismissed";
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface RecurringOverride {
  merchantKey: string;
  status: "active" | "canceled" | "dismissed";
  customName: string | null;
  customAmount?: number | null;
  customCadence?: RecurringCadence | null;
  customNextDueDate?: string | null;
  customCategory?: CategoryName | null;
  acknowledgedHikeAmount?: number | null;
  endDate?: string | null;
  paymentsRemaining?: number | null;
  updatedAt?: number;
}

export interface RecurringStream {
  merchantKey: string;
  merchantName: string;
  category: CategoryName;
  direction: "expense" | "income";
  cadence: RecurringCadence;
  averageAmount: number;
  lastAmount: number;
  previousAmount: number | null;
  monthlyEquivalent: number;
  annualEquivalent: number;
  lastDate: string;
  nextExpectedDate: string;
  endDate?: string | null;
  paymentsRemaining?: number | null;
  effectiveEndDate?: string | null; // Computed final payment date YYYY-MM-DD when endDate or paymentsRemaining is set
  daysUntilNext: number;
  occurrences: number;
  priceChangeAmount: number; // > 0 means price hike
  priceChangePct: number;
  status: "active" | "canceled" | "dismissed";
  accountName: string;
  isManual?: boolean;
  manualId?: string;
  isCustomized?: boolean;
  detectedName?: string;
  detectedAmount?: number;
  detectedCadence?: RecurringCadence;
  detectedNextExpectedDate?: string;
  detectedCategory?: CategoryName;
  cancelUrl?: string | null;
  cancelUrlIsDirect?: boolean;
}

export interface MonthlySummary {
  month: string; // YYYY-MM
  label: string; // e.g. "Nov 2026"
  shortLabel: string; // e.g. "Nov"
  income: number;
  spending: number;
  net: number; // income - spending (gain/loss)
  savingsRate: number; // 0-100 (can be negative if spending > income)
  transactionCount: number;
}

export interface DailyPacePoint {
  day: number; // 1..31
  currentCumulative: number | null;
  previousCumulative: number;
}

export interface CategoryBreakdown {
  category: CategoryName;
  spent: number;
  previousSpent: number;
  pctOfSpending: number;
  budgetLimit: number | null;
  rolloverEnabled?: boolean;
  rolloverAmount?: number;
  effectiveBudgetLimit?: number | null;
  suggestedLimit?: number | null;
  transactionCount: number;
  color: string;
}

export type ManualAssetKind = "asset" | "liability";
export type ManualAssetSubtype =
  | "real_estate"
  | "vehicle"
  | "retirement"
  | "crypto"
  | "cash"
  | "mortgage"
  | "student_loan"
  | "auto_loan"
  | "other";

export interface ManualAssetRecord {
  id: string;
  name: string;
  kind: ManualAssetKind;
  subtype: ManualAssetSubtype;
  balance: number;
  baseBalance?: number;
  paymentMatch?: string | null;
  balanceAsOfDate?: string | null;
  autoSyncedPaid?: number;
  autoSyncedCount?: number;
  lastAutoPaymentDate?: string | null;
  notes: string | null;
  updatedAt: number;
}

export interface NetWorthSummary {
  liquidCash: number;
  investments: number;
  manualAssets: number;
  creditDebt: number;
  loans: number;
  manualLiabilities: number;
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
}

export interface NetWorthSnapshotRecord {
  date: string; // YYYY-MM-DD
  liquidCash: number;
  investments: number;
  manualAssets: number;
  creditDebt: number;
  loans: number;
  manualLiabilities: number;
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
  isEstimated?: boolean;
}

export interface NetWorthInsightsSummary {
  inFlightTransferAmount: number;
  inFlightKind: "unmatched_transfer" | "pending_balance_drop" | null;
  inFlightLabel: string | null;
  inFlightDetail: string | null;
  addedManualDebtSinceStart: number;
  addedManualDebtBaselineDate: string | null;
}

export interface SafeToSpendSummary {
  liquidCash: number;
  checkingCash: number;
  savingsCash: number;
  creditCardDebt: number;
  upcomingBills30d: number;
  monthlyGoalSavings: number;
  remainingBudgets: number;
  safeToSpend: number;
  checkingSafeToSpend: number;
}

export interface CashRunwayPoint {
  date: string;
  label: string;
  checkingBalance: number;
  allCashBalance: number;
  delta: number;
  events: Array<{
    name: string;
    amount: number; // >0 inflow, <0 bill/card due
    kind: "income" | "bill" | "card_due";
  }>;
}

export interface DebtPayoffAccountResult {
  accountId: string;
  name: string;
  balance: number;
  apr: number;
  aprIsEstimated?: boolean;
  minimumPayment: number;
  paymentSource?: "synced" | "goal" | "recurring" | "estimated";
  payoffMonth: number;
  totalInterest: number;
  neverPaidOff?: boolean;
}

export interface DebtPayoffPlan {
  strategy: "avalanche" | "snowball";
  extraMonthly: number;
  totalBalance: number;
  totalMinimumPayment: number;
  blendedApr: number;
  monthsToDebtFree: number;
  baselineMonthsToDebtFree: number;
  totalInterest: number;
  baselineInterest: number;
  baselineNeverPaidOff?: boolean;
  interestSaved: number;
  monthsSaved: number;
  neverPaidOff?: boolean;
  accounts: DebtPayoffAccountResult[];
}

export type GoalType = "savings" | "debt_payoff";

export interface FinancialGoalRecord {
  id: string;
  name: string;
  type: GoalType;
  targetAmount: number;
  currentAmount: number;
  effectiveCurrentAmount: number;
  monthlyContribution: number;
  targetDate: string | null;
  linkedAccountId: string | null;
  linkedAccountName: string | null;
  linkedManualAssetId?: string | null;
  linkedManualAssetName?: string | null;
  syncSourceLabel?: string | null;
  color: string;
  notes: string | null;
  progressPct: number;
  remainingAmount: number;
  monthsToGoal: number | null;
  projectedDate: string | null;
  onTrack: boolean | null;
  createdAt: number;
  updatedAt: number;
}

export type AlertSeverity = "danger" | "warning" | "info";
export type AlertKind =
  | "price_hike"
  | "over_budget"
  | "budget_warn"
  | "bill_due"
  | "duplicate"
  | "large_tx"
  | "low_safe_to_spend"
  | "low_yield_cash"
  | "apy_dip"
  | "uninvested_roth_cash"
  | "roth_limit"
  | "credit_util"
  | "statement_shortfall"
  | "spending_anomaly"
  | "card_bonus_deadline"
  | "card_renewal"
  | "card_inactive"
  | "transfer_in_transit"
  | "bank_sync_error";

export interface SmartAlertRecord {
  id: string;
  severity: AlertSeverity;
  kind: AlertKind;
  title: string;
  detail: string;
  targetTab: "overview" | "transactions" | "recurring" | "budgets" | "goals" | "reports" | "accounts";
  targetCategory?: CategoryName;
  targetTxId?: string;
  targetSearch?: string;
  targetMerchantKey?: string;
  dismissible?: boolean;
}

export interface CategoryContributorItem {
  key: string;
  transactionId: string;
  date: string;
  merchant: string;
  normalizedMerchant: string;
  rawName: string;
  accountName: string;
  amount: number;
  kind: "charge" | "split" | "reimbursement";
  notes: string | null;
}

export interface PlaidStatusInfo {
  configured: boolean;
  env: "sandbox" | "production";
  hasRedirectUri: boolean;
}

export interface ScheduleRunSummary {
  syncedItems?: number;
  totalAdded?: number;
  alertsDispatched?: number;
  sentWebhook?: boolean;
  sentEmail?: boolean;
  errors?: string[];
}

export interface ScheduleRunRecord {
  executionId: string;
  scheduleName: string;
  status: string;
  ranAt: number;
  summary: ScheduleRunSummary | null;
}

export type ApyMonitorStatus = "dipped" | "ok" | "pending_payout" | "untracked";

export interface CashYieldAccountItem {
  accountId: string;
  name: string;
  subtype: string | null;
  balance: number;
  apy: number | null;
  annualInterest: number;
  potentialAnnualInterest: number;
  isIdleSavings: boolean;
  impliedApy: number | null;
  lastInterestAmount: number | null;
  lastInterestDate: string | null;
  lastInterestMonth: string | null;
  apyDelta: number | null;
  apyStatus: ApyMonitorStatus;
  interestEarnedYtd: number;
}

export interface CashYieldSummary {
  totalCash: number;
  trackedYieldCash: number;
  weightedAvgApy: number;
  projectedAnnualInterest: number;
  idleSavingsBalance: number;
  idleAccountNames: string[];
  potentialExtraAnnualInterest: number;
  benchmarkApy: number;
  totalInterestEarnedYtd: number;
  dippedAccountCount: number;
  accounts: CashYieldAccountItem[];
}

export interface HysaSweepPlan {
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
}

export interface EmergencyFundSummary {
  liquidCash: number;
  avgMonthlySpend: number;
  avgMonthlyNeeds: number;
  monthsTotalRunway: number;
  monthsEssentialsRunway: number;
  targetMonths: number;
  targetAmount6Mo: number;
  surplusOrGap6Mo: number;
  monthsSampled: number;
  tier: "strong" | "solid" | "building" | "low";
}

export interface NeedsWantsSavingsSummary {
  income: number;
  needsAmount: number;
  wantsAmount: number;
  investedAmount: number;
  cashSavedAmount: number;
  savingsAmount: number;
  rothSavedAmount?: number;
  brokerageSavedAmount?: number;
  rothContributedPeriod?: number;
  brokerageContributedPeriod?: number;
  needsPct: number;
  wantsPct: number;
  savingsPct: number;
  needsCategories: Array<{ category: CategoryName; spent: number }>;
  wantsCategories: Array<{ category: CategoryName; spent: number }>;
}

export interface SystemStatusInfo {
  authEnabled: boolean;
  authMode: "google" | "password" | "both" | "none";
  storageMode: "cloud" | "local" | "ephemeral";
  isVercel: boolean;
  hasWebhookUrl: boolean;
  hasAlertChannel: boolean;
  lastScheduledSyncAt: number | null;
  scheduleRuns?: ScheduleRunRecord[];
}

export interface InvestmentHoldingRecord {
  id: string;
  accountId: string;
  accountName: string;
  accountSubtype?: string | null;
  securityId: string;
  ticker: string | null;
  name: string;
  type: string | null;
  quantity: number;
  price: number;
  value: number;
  costBasis: number | null;
  gainLoss: number | null;
  isoCurrencyCode: string;
  updatedAt: number;
}

export interface InvestmentTransactionRecord {
  id: string;
  accountId: string;
  accountName: string;
  accountSubtype: string | null;
  plaidInvestmentTransactionId: string | null;
  securityId: string | null;
  ticker: string | null;
  name: string;
  date: string; // YYYY-MM-DD
  type: string; // buy | sell | cancel | cash | fee | transfer
  subtype: string | null; // contribution | dividend | dividend reinvestment | interest | etc.
  quantity: number;
  price: number;
  amount: number; // Plaid sign: >0 debit/buy, <0 credit/dividend/contribution
  fees: number | null;
  isoCurrencyCode: string;
  taxYear: number | null; // Optional IRS tax-year override for Jan–Apr Roth contributions
  source: "plaid" | "manual" | "demo";
}

export interface RothSettingsRecord {
  isCatchUp50: boolean;
  priorContributionsBasis: number;
  expectedReturnPct: number;
  yearsToRetirement: number;
  updatedAt: number;
}

export type TaxBucketKind = "tax_free" | "tax_deferred" | "taxable";

export interface TaxBucketSummary {
  bucket: TaxBucketKind;
  label: string;
  balance: number;
  pctOfInvestments: number;
  costBasis: number | null;
  gainLoss: number | null;
  accounts: Array<{
    accountId: string;
    name: string;
    mask: string | null;
    subtype: string | null;
    balance: number;
    holdingCount: number;
    gainLoss: number | null;
  }>;
}

export interface AssetClassSlice {
  assetClass: string;
  value: number;
  pct: number;
  holdingCount: number;
}

export interface RothTaxYearSummary {
  taxYear: number;
  annualLimit: number;
  standardLimit: number;
  catchUpAllowance: number;
  isCatchUp50: boolean;
  contributedYtd: number;
  remainingRoom: number;
  overContributionAmount: number;
  pctOfLimit: number;
  monthsLeftInYear: number;
  suggestedMonthlyPace: number;
  suggestedBiweeklyPace: number;
  taxDayDeadline: string; // YYYY-MM-DD (April 15 of taxYear + 1)
  isPriorYearWindowOpen: boolean;
  contributionCount: number;
}

export interface UninvestedCashHoldingItem {
  holdingId: string;
  accountId: string;
  accountName: string;
  ticker: string | null;
  name: string;
  value: number;
}

export interface CompoundGrowthPoint {
  yearOffset: number;
  year: number;
  balance: number;
  principal: number;
  earnings: number;
}

export interface InvestmentInsightsSummary {
  totalInvestments: number;
  totalHoldingsValue: number;
  totalCostBasis: number | null;
  totalGainLoss: number | null;
  taxBuckets: TaxBucketSummary[];
  assetMix: AssetClassSlice[];
  hasRothAccount: boolean;
  rothBalance: number;
  rothPrincipalBasis: number;
  rothTrackedContributions: number;
  rothPriorContributionsBasis: number;
  rothEstimatedEarnings: number;
  rothUninvestedCash: number;
  rothUninvestedItems: UninvestedCashHoldingItem[];
  rothTaxYears: RothTaxYearSummary[];
  activeRothTaxYear: number;
  dividendsYtd: number;
  dividendsAllTime: number;
  rothGrowthProjection: CompoundGrowthPoint[];
}

export interface AccountLiabilityRecord {
  accountId: string;
  kind: string;
  apr: number | null;
  minimumPayment: number | null;
  nextDueDate: string | null;
  lastStatementBalance: number | null;
  originationPrincipal: number | null;
  userOverridden?: boolean;
  updatedAt: number;
}

export interface NotificationSettingsRecord {
  webhookUrl: string | null;
  emailTo: string | null;
  notifyPriceHikes: boolean;
  notifyBillsDue: boolean;
  notifyOverBudget: boolean;
  notifyLargeTx: boolean;
  largeTxThreshold: number;
  updatedAt: number;
}

export interface TagSummaryRecord {
  tag: string;
  totalSpent: number;
  transactionCount: number;
}

export interface MerchantInsightRecord {
  merchantKey: string;
  merchantName: string;
  category: CategoryName;
  totalSpent: number;
  transactionCount: number;
  averageAmount: number;
  firstDate: string;
  lastDate: string;
  monthlySeries: Array<{ month: string; spent: number }>;
}

export interface AnnualReportSummary {
  year: string;
  totalIncome: number;
  totalSpending: number;
  netSaved: number;
  savingsRate: number;
  avgMonthlySpend: number;
  monthsActive: number;
  bestSavingsMonth: { label: string; net: number } | null;
  highestSpendMonth: { label: string; spending: number } | null;
  categoryTotals: Array<{
    category: CategoryName;
    spent: number;
    monthlyAvg: number;
    pct: number;
    color: string;
  }>;
  topMerchants: Array<{
    merchantKey: string;
    merchantName: string;
    category: CategoryName;
    spent: number;
    count: number;
    avgTicket: number;
    pct: number;
  }>;
  topTags: TagSummaryRecord[];
}

export interface CreditCardHealthItem {
  accountId: string;
  name: string;
  institutionName: string;
  mask: string | null;
  balance: number;
  limit: number | null;
  utilizationPct: number | null;
  payDownTo30: number;
  payDownTo10: number;
  lastStatementBalance: number | null;
  effectiveStatementDue?: number;
  minimumPayment: number | null;
  nextDueDate: string | null;
  apr: number | null;
  annualFees12m: number;
  annualSpend12m: number;
}

export interface CreditHealthSummary {
  totalCreditBalance: number;
  totalCreditLimit: number;
  overallUtilizationPct: number | null;
  utilizationTier: "excellent" | "good" | "high" | "maxed" | "no_limit";
  payDownTo30Pct: number;
  payDownTo10Pct: number;
  checkingAvailable: number;
  totalStatementsDue: number;
  statementShortfall: number;
  trailingAnnualFeesTotal: number;
  cards: CreditCardHealthItem[];
}

export interface TaxTagBucketSummary {
  tag: string;
  totalAmount: number;
  transactionCount: number;
  transactions: Array<{
    id: string;
    date: string;
    merchant: string;
    category: CategoryName;
    accountName: string;
    amount: number;
    notes: string | null;
  }>;
}

export interface TaxPrepSummary {
  taxYear: number;
  taxableInterestYtd?: number;
  interestByAccount?: Array<{ accountName: string; amount: number }>;
  taxableDividendsYtd: number;
  taxFreeDividendsYtd: number;
  taxableRealizedProceedsYtd: number;
  rothContributionsYtd: number;
  totalTaggedDeductibles: number;
  taxTags: TaxTagBucketSummary[];
}

export interface SpendingAnomalyRecord {
  category: CategoryName;
  selectedMonthSpent: number;
  trailing3MoAvg: number;
  deltaAmount: number;
  pctAboveAvg: number;
  transactionCount: number;
}

export interface FireProgressSummary {
  currentPortfolio: number; // investments + liquid cash
  investedAssets: number;
  liquidCash: number;
  avgMonthlySpend: number;
  avgMonthlyNeeds: number;
  annualSpend: number;
  annualNeeds: number;
  leanFiTarget: number;
  fullFiTarget: number;
  leanFiPct: number;
  fullFiPct: number;
  estimatedYearsToFullFi: number | null;
}

export interface SharedIouMatchCandidate {
  transactionId: string;
  date: string;
  merchant: string;
  amount: number;
  accountName: string;
  score: number;
}

export interface SharedIouRecord {
  id: string;
  transactionId: string;
  date: string;
  merchant: string;
  category: CategoryName;
  accountName: string;
  originalAmount: number;
  owedAmount: number;
  netUserCost: number;
  personName: string | null;
  status: "open" | "settled";
  settledTxId: string | null;
  notes: string | null;
  createdAt: number;
  updatedAt: number;
  suggestedMatches: SharedIouMatchCandidate[];
}

export interface ForecastDebtItem {
  id: string;
  name: string;
  source: "goal" | "loan_account" | "manual_liability" | "custom";
  balance: number;
  apr: number;
  monthlyPayment: number;
  includedInBaseline: boolean;
  payoffMonthIndex: number | null;
  payoffMonth: string | null;
  payoffLabel: string | null;
  totalInterestPaid: number;
  neverPaidOff?: boolean;
}

export interface PlannedEventRecord {
  id: string;
  name: string;
  kind: "income" | "expense";
  cadence: "one_time" | "monthly";
  amount: number;
  effectiveDate: string; // YYYY-MM-DD
  endDate: string | null; // Optional YYYY-MM-DD for monthly changes
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface ForecastMilestone {
  monthIndex: number;
  month: string; // YYYY-MM
  label: string; // e.g. "Oct 2027"
  debtId: string;
  debtName: string;
  freedMonthly: number;
  totalInterestPaid: number;
  kind?: "debt_payoff" | "recurring_end" | "income_end";
}

export interface ForecastMonthPoint {
  monthIndex: number;
  month: string; // YYYY-MM
  label: string; // e.g. "Jan '27"
  projectedIncome: number;
  projectedSpending: number;
  loanPaymentsPaid: number;
  freedFromPaidOffLoans: number;
  monthlyNet: number;
  endingCash: number;
  endingDebt: number;
  endingNetWorth: number;
  paidOffDebtNames: string[];
}

export interface FutureCashFlowForecast {
  startDateIso: string;
  targetMonth: string; // YYYY-MM
  horizonMonths: number;
  monthsSampled: number;
  baselineMonthlyIncome: number;
  baselineMonthlySpending: number;
  baselineMonthlyNet: number;
  projectedEndingMonthlyNet: number;
  startingCash: number;
  endingCash: number;
  cashDelta: number;
  startingDebt: number;
  endingDebt: number;
  debtPaidDown: number;
  startingNetWorth: number;
  endingNetWorth: number;
  netWorthDelta: number;
  totalFreedMonthlyAfterPayoffs: number;
  debts: ForecastDebtItem[];
  milestones: ForecastMilestone[];
  points: ForecastMonthPoint[];
  unmodeledDebts: Array<{ name: string; balance: number; reason: string }>;
  notes: string[];
}

export type CardPerkCadence = "one_time" | "monthly" | "quarterly" | "annual";
export type CardTrackerStatus = "active" | "bonus_earned" | "keep" | "canceled";

export interface CardPerkItem {
  id: string;
  label: string;
  value: number;
  cadence: CardPerkCadence;
  usedPeriods: string[]; // "once" | "YYYY-MM" | "YYYY-Q#" | "YYYY"
}

export interface CardTrackerRecord {
  id: string;
  accountId: string | null;
  cardName: string;
  issuer: string | null;
  mask: string | null;
  status: CardTrackerStatus;
  openedDate: string | null; // YYYY-MM-DD
  canceledDate: string | null; // YYYY-MM-DD
  bonusReceivedDate: string | null; // YYYY-MM-DD
  renewalDate: string | null; // YYYY-MM-DD
  annualFee: number;
  bonusSpendTarget: number | null;
  bonusWindowMonths: number | null;
  bonusDeadline: string | null; // YYYY-MM-DD
  bonusManualSpend: number;
  bonusLabel: string | null;
  bonusValue: number | null;
  bonusEarned: boolean;
  inactivityThresholdDays: number;
  muteInactivityAlert: boolean;
  perks: CardPerkItem[];
  notes: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface CardTrackerInsightRecord extends CardTrackerRecord {
  syncedBonusSpend: number;
  totalBonusSpend: number;
  bonusRemaining: number | null;
  bonusProgressPct: number | null;
  effectiveBonusDeadline: string | null;
  daysLeftForBonus: number | null;
  dailyPaceNeeded: number | null;
  lastActivityDate: string | null;
  daysSinceLastActivity: number | null;
  isInactive: boolean;
  effectiveRenewalDate: string | null;
  daysUntilRenewal: number | null;
  isRenewalSoon: boolean;
  perksValueEarned: number;
  perksCurrentUsedCount: number;
  netValue: number;
  monthsSinceBonus: number | null;
  monthsSinceCanceled: number | null;
}

export interface CardTrackersSummary {
  cards: CardTrackerInsightRecord[];
  activeCount: number;
  canceledCount: number;
  openedLast24MoCount: number;
  inactiveCount: number;
  renewalsSoonCount: number;
  totalNetValue: number;
  currentMonthPeriod: string; // YYYY-MM
  currentQuarterPeriod: string; // YYYY-Q#
  currentYearPeriod: string; // YYYY
}

export interface DashboardPayload {
  plaidStatus: PlaidStatusInfo;
  systemStatus: SystemStatusInfo;
  hasDemoData: boolean;
  selectedMonth: string; // YYYY-MM
  availableMonths: string[];
  currentMonth: MonthlySummary;
  previousMonth: MonthlySummary | null;
  monthlyHistory: MonthlySummary[];
  dailyPace: DailyPacePoint[];
  categoryBreakdown: CategoryBreakdown[];
  netWorth: NetWorthSummary;
  netWorthHistory: NetWorthSnapshotRecord[];
  netWorthInsights?: NetWorthInsightsSummary;
  safeToSpend: SafeToSpendSummary;
  futureForecast?: FutureCashFlowForecast;
  plannedEvents?: PlannedEventRecord[];
  cashYield?: CashYieldSummary;
  emergencyRunway?: EmergencyFundSummary;
  needsWantsSavings?: NeedsWantsSavingsSummary;
  items: PlaidItemRecord[];
  accounts: AccountRecord[];
  manualAssets: ManualAssetRecord[];
  holdings: InvestmentHoldingRecord[];
  investmentTransactions?: InvestmentTransactionRecord[];
  rothSettings?: RothSettingsRecord;
  investmentInsights?: InvestmentInsightsSummary;
  creditHealth?: CreditHealthSummary;
  cardTrackers?: CardTrackersSummary;
  taxPrep?: TaxPrepSummary[];
  spendingAnomalies?: SpendingAnomalyRecord[];
  fireProgress?: FireProgressSummary;
  sharedIous?: SharedIouRecord[];
  liabilities: AccountLiabilityRecord[];
  transactions: TransactionRecord[];
  recurringExpenses: RecurringStream[];
  recurringIncome: RecurringStream[];
  upcomingBills: RecurringStream[];
  monthlyRecurringTotal: number;
  annualRecurringTotal: number;
  priceHikes: RecurringStream[];
  budgets: BudgetRecord[];
  allocationOverrides?: AllocationOverrideRecord[];
  rules: CategoryRule[];
  customCategories: CustomCategoryRecord[];
  allCategories: CategoryName[];
  expenseCategories: CategoryName[];
  goals: FinancialGoalRecord[];
  alerts: SmartAlertRecord[];
  dismissedAlertIds?: string[];
  tagSummaries: TagSummaryRecord[];
  annualReports: AnnualReportSummary[];
  merchantInsights: MerchantInsightRecord[];
  notificationSettings: NotificationSettingsRecord;
}
