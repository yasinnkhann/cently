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
  "Fees & Interest",
  "Investments",
  "Transfer",
  "Other",
] as const;

export type CategoryName = (typeof CATEGORIES)[number];

export const EXPENSE_CATEGORIES: CategoryName[] = CATEGORIES.filter(
  (c) => c !== "Income" && c !== "Transfer"
);

export const CATEGORY_COLORS: Record<CategoryName, string> = {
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
  "Fees & Interest": "#ef4444",
  Investments: "#3b82f6",
  Transfer: "#64748b",
  Other: "#94a3b8",
};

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
  officialName: string | null;
  mask: string | null;
  type: "depository" | "credit" | "loan" | "investment" | "other";
  subtype: string | null;
  currentBalance: number;
  availableBalance: number | null;
  limitAmount: number | null;
  isoCurrencyCode: string;
  hidden: boolean;
  updatedAt: number;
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
  notes: string | null;
  source: "plaid" | "csv" | "manual" | "demo";
}

export interface CategoryRule {
  id: string;
  pattern: string;
  category: CategoryName;
  isTransfer: boolean;
  createdAt: number;
}

export interface BudgetRecord {
  category: CategoryName;
  monthlyLimit: number;
  updatedAt: number;
}

export type RecurringCadence = "weekly" | "biweekly" | "monthly" | "quarterly" | "annual";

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
  daysUntilNext: number;
  occurrences: number;
  priceChangeAmount: number; // > 0 means price hike
  priceChangePct: number;
  status: "active" | "canceled" | "dismissed";
  accountName: string;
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
  transactionCount: number;
  color: string;
}

export interface NetWorthSummary {
  liquidCash: number;
  investments: number;
  creditDebt: number;
  loans: number;
  totalAssets: number;
  totalLiabilities: number;
  netWorth: number;
}

export interface PlaidStatusInfo {
  configured: boolean;
  env: "sandbox" | "production";
  hasRedirectUri: boolean;
}

export interface DashboardPayload {
  plaidStatus: PlaidStatusInfo;
  hasDemoData: boolean;
  selectedMonth: string; // YYYY-MM
  availableMonths: string[];
  currentMonth: MonthlySummary;
  previousMonth: MonthlySummary | null;
  monthlyHistory: MonthlySummary[];
  dailyPace: DailyPacePoint[];
  categoryBreakdown: CategoryBreakdown[];
  netWorth: NetWorthSummary;
  items: PlaidItemRecord[];
  accounts: AccountRecord[];
  transactions: TransactionRecord[];
  recurringExpenses: RecurringStream[];
  recurringIncome: RecurringStream[];
  upcomingBills: RecurringStream[];
  monthlyRecurringTotal: number;
  annualRecurringTotal: number;
  priceHikes: RecurringStream[];
  budgets: BudgetRecord[];
  rules: CategoryRule[];
}
