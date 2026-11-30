import { getDb } from "@/lib/db";
import { getPlaidStatus } from "@/lib/plaid";
import { detectRecurringStreams } from "@/lib/recurring";
import {
  CATEGORY_COLORS,
  type AccountRecord,
  type BudgetRecord,
  type CategoryBreakdown,
  type CategoryName,
  type CategoryRule,
  type DailyPacePoint,
  type DashboardPayload,
  type MonthlySummary,
  type NetWorthSummary,
  type PlaidItemRecord,
  type TransactionRecord,
} from "@/types/finance";

const MONTH_SHORT = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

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

/**
 * Pure computation of monthly Gain/Loss, Savings Rate, Daily Pace, Category Breakdown, and Net Worth.
 */
export function computeAnalytics(input: {
  transactions: TransactionRecord[];
  accounts: AccountRecord[];
  budgets: BudgetRecord[];
  requestedMonth?: string | null;
  referenceDateIso?: string;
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

  // 1. Aggregate every month present in transactions
  const monthMap = new Map<
    string,
    { income: number; spending: number; count: number }
  >();

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    const ym = tx.date.slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(ym)) continue;

    const bucket = monthMap.get(ym) ?? { income: 0, spending: 0, count: 0 };
    if (tx.amount < 0) {
      bucket.income += Math.abs(tx.amount);
    } else if (tx.amount > 0) {
      bucket.spending += tx.amount;
    }
    bucket.count += 1;
    monthMap.set(ym, bucket);
  }

  const todayYm = input.referenceDateIso
    ? input.referenceDateIso.slice(0, 7)
    : getCurrentMonthKey();

  if (!monthMap.has(todayYm) && transactions.length === 0) {
    monthMap.set(todayYm, { income: 0, spending: 0, count: 0 });
  }

  const availableMonths = Array.from(monthMap.keys()).sort((a, b) => b.localeCompare(a));
  const selectedMonth =
    input.requestedMonth && monthMap.has(input.requestedMonth)
      ? input.requestedMonth
      : availableMonths[0] ?? todayYm;

  const buildSummary = (ym: string): MonthlySummary => {
    const b = monthMap.get(ym) ?? { income: 0, spending: 0, count: 0 };
    const income = Number(b.income.toFixed(2));
    const spending = Number(b.spending.toFixed(2));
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

  // Build chronological history (last 12 months ending at the latest available month)
  const sortedAsc = [...availableMonths].sort((a, b) => a.localeCompare(b));
  const recentMonths = sortedAsc.slice(-12);
  const monthlyHistory = recentMonths.map(buildSummary);

  // 2. Daily Cumulative Spending Pace (Selected Month vs Previous Month)
  const currentDaily = new Array<number>(32).fill(0);
  const prevDaily = new Array<number>(32).fill(0);

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded || tx.amount <= 0) continue;
    const ym = tx.date.slice(0, 7);
    const day = Number(tx.date.slice(8, 10));
    if (day < 1 || day > 31) continue;
    if (ym === selectedMonth) currentDaily[day] += tx.amount;
    else if (ym === prevKey) prevDaily[day] += tx.amount;
  }

  const refDate = input.referenceDateIso ? new Date(`${input.referenceDateIso}T12:00:00Z`) : new Date();
  const isOngoingCalendarMonth = selectedMonth === todayYm;
  const [selY, selM] = selectedMonth.split("-").map(Number);
  const daysInSelectedMonth = new Date(Date.UTC(selY, selM, 0)).getUTCDate();
  const cutoffDay = isOngoingCalendarMonth ? Math.min(refDate.getUTCDate(), daysInSelectedMonth) : daysInSelectedMonth;

  const dailyPace: DailyPacePoint[] = [];
  let runningCurr = 0;
  let runningPrev = 0;
  for (let d = 1; d <= daysInSelectedMonth; d++) {
    runningPrev += prevDaily[d];
    if (d <= cutoffDay) {
      runningCurr += currentDaily[d];
      dailyPace.push({
        day: d,
        currentCumulative: Number(runningCurr.toFixed(2)),
        previousCumulative: Number(runningPrev.toFixed(2)),
      });
    } else {
      dailyPace.push({
        day: d,
        currentCumulative: null,
        previousCumulative: Number(runningPrev.toFixed(2)),
      });
    }
  }

  // 3. Category Breakdown for selected month (with previous month comparison + budgets)
  const budgetMap = new Map<CategoryName, number>();
  for (const b of budgets) {
    budgetMap.set(b.category, b.monthlyLimit);
  }

  const catTotals = new Map<CategoryName, { spent: number; prevSpent: number; count: number }>();
  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded || tx.amount <= 0) continue;
    const ym = tx.date.slice(0, 7);
    if (ym !== selectedMonth && ym !== prevKey) continue;
    const cat = (tx.userCategory ?? tx.category) as CategoryName;
    const rec = catTotals.get(cat) ?? { spent: 0, prevSpent: 0, count: 0 };
    if (ym === selectedMonth) {
      rec.spent += tx.amount;
      rec.count += 1;
    } else {
      rec.prevSpent += tx.amount;
    }
    catTotals.set(cat, rec);
  }

  // Include budgeted categories even if $0 spent this month
  for (const [cat] of budgetMap) {
    if (!catTotals.has(cat)) {
      catTotals.set(cat, { spent: 0, prevSpent: 0, count: 0 });
    }
  }

  const totalSpent = currentMonth.spending;
  const categoryBreakdown: CategoryBreakdown[] = Array.from(catTotals.entries())
    .map(([category, data]) => ({
      category,
      spent: Number(data.spent.toFixed(2)),
      previousSpent: Number(data.prevSpent.toFixed(2)),
      pctOfSpending: totalSpent > 0 ? Number(((data.spent / totalSpent) * 100).toFixed(1)) : 0,
      budgetLimit: budgetMap.get(category) ?? null,
      transactionCount: data.count,
      color: CATEGORY_COLORS[category] ?? "#94a3b8",
    }))
    .filter((c) => c.spent > 0 || c.budgetLimit !== null)
    .sort((a, b) => b.spent - a.spent);

  // 4. Net Worth Breakdown across visible accounts
  let liquidCash = 0;
  let investments = 0;
  let creditDebt = 0;
  let loans = 0;

  for (const acc of accounts) {
    if (acc.hidden) continue;
    if (acc.type === "depository") liquidCash += acc.currentBalance;
    else if (acc.type === "investment") investments += acc.currentBalance;
    else if (acc.type === "credit") creditDebt += Math.abs(acc.currentBalance);
    else if (acc.type === "loan") loans += Math.abs(acc.currentBalance);
  }

  const totalAssets = Number((liquidCash + investments).toFixed(2));
  const totalLiabilities = Number((creditDebt + loans).toFixed(2));
  const netWorth: NetWorthSummary = {
    liquidCash: Number(liquidCash.toFixed(2)),
    investments: Number(investments.toFixed(2)),
    creditDebt: Number(creditDebt.toFixed(2)),
    loans: Number(loans.toFixed(2)),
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
 * Loads the complete Pocketwatch dashboard payload from SQLite/Turso.
 */
export async function loadDashboardPayload(requestedMonth?: string | null): Promise<DashboardPayload> {
  const db = await getDb();

  const [itemsRes, accountsRes, txRes, budgetsRes, rulesRes, overridesRes] = await Promise.all([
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
             t.pending, t.is_transfer, t.is_excluded, t.user_category, t.notes, t.source
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      JOIN plaid_items p ON p.id = a.item_id
      ORDER BY t.date DESC, t.created_at DESC
    `),
    db.execute("SELECT category, monthly_limit, updated_at FROM budgets ORDER BY category ASC"),
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"),
    db.execute("SELECT merchant_key, status, custom_name FROM recurring_overrides"),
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

  const transactions: TransactionRecord[] = txRes.rows.map((r) => ({
    id: String(r.id),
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
    category: (r.user_category ? String(r.user_category) : String(r.category)) as CategoryName,
    plaidPrimaryCategory: r.plaid_primary_category ? String(r.plaid_primary_category) : null,
    plaidDetailedCategory: r.plaid_detailed_category ? String(r.plaid_detailed_category) : null,
    pending: Number(r.pending) === 1,
    isTransfer: Number(r.is_transfer) === 1,
    isExcluded: Number(r.is_excluded) === 1,
    userCategory: r.user_category ? (String(r.user_category) as CategoryName) : null,
    notes: r.notes ? String(r.notes) : null,
    source: String(r.source) as TransactionRecord["source"],
  }));

  const budgets: BudgetRecord[] = budgetsRes.rows.map((r) => ({
    category: String(r.category) as CategoryName,
    monthlyLimit: Number(r.monthly_limit),
    updatedAt: Number(r.updated_at),
  }));

  const rules: CategoryRule[] = rulesRes.rows.map((r) => ({
    id: String(r.id),
    pattern: String(r.pattern),
    category: String(r.category) as CategoryName,
    isTransfer: Number(r.is_transfer) === 1,
    createdAt: Number(r.created_at),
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

  const analytics = computeAnalytics({
    transactions,
    accounts,
    budgets,
    requestedMonth,
  });

  const recurring = detectRecurringStreams(transactions, overrides);

  return {
    plaidStatus: getPlaidStatus(),
    hasDemoData: items.some((i) => i.isDemo),
    ...analytics,
    items,
    accounts,
    transactions,
    recurringExpenses: recurring.expenses,
    recurringIncome: recurring.income,
    upcomingBills: recurring.upcomingBills,
    monthlyRecurringTotal: recurring.monthlyRecurringTotal,
    annualRecurringTotal: recurring.annualRecurringTotal,
    priceHikes: recurring.priceHikes,
    budgets,
    rules,
  };
}
