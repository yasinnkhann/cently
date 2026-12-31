import type { Client, InStatement } from "@libsql/client";
import { getLocalIsoDate } from "@/lib/format";
import { parseTagsJson } from "@/lib/analyticsCore";
import { validateWebhookUrl } from "@/lib/security";

export interface CentlyBackupPayload {
  version: 1;
  exportedAt: string;
  budgets: Array<{
    category: string;
    monthlyLimit: number;
    rollover: boolean;
    updatedAt: number;
  }>;
  allocationOverrides?: Array<{
    scope: "category" | "merchant";
    targetKey: string;
    displayLabel: string | null;
    bucket: "needs" | "wants" | "savings";
    updatedAt: number;
  }>;
  categoryRules: Array<{
    id: string;
    pattern: string;
    category: string;
    isTransfer: boolean;
    createdAt: number;
  }>;
  customCategories: Array<{
    name: string;
    color: string;
    createdAt: number;
  }>;
  manualAssets: Array<{
    id: string;
    name: string;
    kind: string;
    subtype: string;
    balance: number;
    paymentMatch?: string | null;
    balanceAsOfDate?: string | null;
    notes: string | null;
    updatedAt: number;
  }>;
  manualRecurring: Array<{
    id: string;
    merchantKey: string;
    name: string;
    category: string;
    direction: string;
    amount: number;
    cadence: string;
    nextDueDate: string;
    endDate?: string | null;
    paymentsRemaining?: number | null;
    accountName: string;
    cancelUrl: string | null;
    status: string;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
  recurringOverrides: Array<{
    merchantKey: string;
    status: string;
    customName: string | null;
    customAmount: number | null;
    customCadence: string | null;
    customNextDueDate: string | null;
    customCategory: string | null;
    acknowledgedHikeAmount?: number | null;
    endDate?: string | null;
    paymentsRemaining?: number | null;
    updatedAt: number;
  }>;
  plannedEvents?: Array<{
    id: string;
    name: string;
    kind: string;
    cadence: string;
    amount: number;
    effectiveDate: string;
    endDate: string | null;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
  cardTrackers?: Array<{
    id: string;
    accountId: string | null;
    plaidAccountId?: string | null;
    cardName: string;
    issuer: string | null;
    mask: string | null;
    status: string;
    openedDate: string | null;
    canceledDate: string | null;
    bonusReceivedDate: string | null;
    renewalDate: string | null;
    annualFee: number;
    bonusSpendTarget: number | null;
    bonusWindowMonths: number | null;
    bonusDeadline: string | null;
    bonusManualSpend: number;
    bonusLabel: string | null;
    bonusValue: number | null;
    bonusEarned: boolean;
    inactivityThresholdDays: number;
    muteInactivityAlert: boolean;
    perksJson: string | null;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
  goals: Array<{
    id: string;
    name: string;
    type: string;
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
  }>;
  netWorthSnapshots: Array<{
    date: string;
    liquidCash: number;
    investments: number;
    manualAssets: number;
    creditDebt: number;
    loans: number;
    manualLiabilities: number;
    totalAssets: number;
    totalLiabilities: number;
    netWorth: number;
    createdAt: number;
  }>;
  notificationSettings: {
    webhookUrl: string | null;
    emailTo: string | null;
    notifyPriceHikes: boolean;
    notifyBillsDue: boolean;
    notifyOverBudget: boolean;
    notifyLargeTx: boolean;
    largeTxThreshold: number;
    updatedAt: number;
  } | null;
  accountCustomizations: Array<{
    id: string;
    plaidAccountId: string | null;
    name: string;
    customName: string | null;
    apy: number | null;
    hidden: boolean;
  }>;
  transactionOverrides: Array<{
    id: string;
    plaidTransactionId: string | null;
    date: string;
    normalizedMerchant: string;
    amount: number;
    userCategory: string | null;
    offsetCategory: string | null;
    tags: string[];
    notes: string | null;
    isTransfer: boolean;
    isExcluded: boolean;
    splits: Array<{
      id: string;
      category: string;
      amount: number;
      notes: string | null;
    }>;
  }>;
  manualTransactions: Array<{
    id: string;
    accountId: string;
    accountName: string;
    accountType: string;
    date: string;
    name: string;
    merchantName: string | null;
    normalizedMerchant: string;
    amount: number;
    isoCurrencyCode: string;
    category: string;
    isTransfer: boolean;
    isExcluded: boolean;
    userCategory: string | null;
    offsetCategory: string | null;
    tags: string[];
    notes: string | null;
    source: string;
    createdAt: number;
    updatedAt: number;
  }>;
  rothSettings?: {
    isCatchUp50: boolean;
    priorContributionsBasis: number;
    expectedReturnPct: number;
    yearsToRetirement: number;
    updatedAt: number;
  } | null;
  manualInvestmentTransactions?: Array<{
    id: string;
    accountId: string;
    plaidAccountId?: string | null;
    accountName: string;
    date: string;
    name: string;
    ticker: string | null;
    type: string;
    subtype: string | null;
    quantity: number;
    price: number;
    amount: number;
    taxYear: number | null;
    createdAt: number;
  }>;
  investmentTaxYearOverrides?: Array<{
    plaidInvestmentTransactionId: string;
    taxYear: number;
  }>;
  accountLiabilities?: Array<{
    accountId: string;
    plaidAccountId?: string | null;
    kind: string;
    apr: number | null;
    minimumPayment: number | null;
    nextDueDate: string | null;
    lastStatementBalance: number | null;
    originationPrincipal: number | null;
    userOverridden?: boolean;
    updatedAt: number;
  }>;
  sharedIous?: Array<{
    id: string;
    transactionId: string;
    plaidTransactionId: string | null;
    date: string;
    normalizedMerchant: string;
    amount: number;
    owedAmount: number;
    personName: string | null;
    status: string;
    settledTxId: string | null;
    settledPlaidTransactionId?: string | null;
    settledDate?: string | null;
    settledNormalizedMerchant?: string | null;
    settledAmount?: number | null;
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
}

export interface RestoreBackupResult {
  budgets: number;
  allocationOverrides?: number;
  plannedEvents?: number;
  cardTrackers?: number;
  categoryRules: number;
  customCategories: number;
  manualAssets: number;
  manualRecurring: number;
  recurringOverrides: number;
  goals: number;
  snapshots: number;
  accountsUpdated: number;
  transactionOverridesApplied: number;
  manualTransactionsRestored: number;
}

export async function exportCentlyBackup(db: Client): Promise<CentlyBackupPayload> {
  const [
    budgetsRes,
    allocationOverridesRes,
    rulesRes,
    customCatsRes,
    manualAssetsRes,
    manualRecRes,
    overridesRes,
    goalsRes,
    snapsRes,
    notifRes,
    accountsRes,
    txRes,
    splitsRes,
    rothSettingsRes,
    invTxRes,
    liabilitiesRes,
    iousRes,
    plannedEventsRes,
    cardTrackersRes,
  ] = await Promise.all([
    db.execute("SELECT category, monthly_limit, rollover, updated_at FROM budgets"),
    db.execute("SELECT scope, target_key, display_label, bucket, updated_at FROM allocation_overrides ORDER BY scope ASC, target_key ASC"),
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules"),
    db.execute("SELECT name, color, created_at FROM custom_categories"),
    db.execute("SELECT id, name, kind, subtype, balance, payment_match, balance_as_of_date, notes, updated_at FROM manual_assets"),
    db.execute(`
      SELECT id, merchant_key, name, category, direction, amount, cadence, next_due_date,
             end_date, payments_remaining, account_name, cancel_url, status, notes, created_at, updated_at
      FROM manual_recurring
    `),
    db.execute(`
      SELECT merchant_key, status, custom_name, custom_amount, custom_cadence,
             custom_next_due_date, custom_category, acknowledged_hike_amount,
             end_date, payments_remaining, updated_at
      FROM recurring_overrides
    `),
    db.execute(`
      SELECT id, name, type, target_amount, current_amount, monthly_contribution,
             target_date, linked_account_id, linked_manual_asset_id, color, notes, created_at, updated_at
      FROM financial_goals
    `),
    db.execute(`
      SELECT date, liquid_cash, investments, manual_assets, credit_debt, loans,
             manual_liabilities, total_assets, total_liabilities, net_worth, created_at
      FROM net_worth_snapshots
    `),
    db.execute(`
      SELECT webhook_url, email_to, notify_price_hikes, notify_bills_due,
             notify_over_budget, notify_large_tx, large_tx_threshold, updated_at
      FROM notification_settings WHERE id = 'default'
    `),
    db.execute("SELECT id, plaid_account_id, name, custom_name, apy, hidden FROM accounts"),
    db.execute(`
      SELECT t.id, t.account_id, a.name AS account_name, a.type AS account_type,
             t.plaid_transaction_id, t.date, t.name, t.merchant_name, t.normalized_merchant,
             t.amount, t.iso_currency_code, t.category, t.is_transfer, t.is_excluded,
             t.user_category, t.offset_category, t.tags, t.notes, t.source, t.created_at, t.updated_at
      FROM transactions t
      JOIN accounts a ON a.id = t.account_id
      ORDER BY t.date DESC
    `),
    db.execute("SELECT id, transaction_id, category, amount, notes FROM transaction_splits"),
    db.execute(`
      SELECT is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement, updated_at
      FROM roth_settings WHERE id = 'default'
    `),
    db.execute(`
      SELECT it.id, it.account_id, a.plaid_account_id, a.name AS account_name, it.plaid_investment_transaction_id,
             it.date, it.name, it.ticker, it.type, it.subtype, it.quantity, it.price,
             it.amount, it.tax_year, it.source, it.created_at
      FROM investment_transactions it
      JOIN accounts a ON a.id = it.account_id
      ORDER BY it.date DESC
    `),
    db.execute(`
      SELECT l.account_id, a.plaid_account_id, l.kind, l.apr, l.minimum_payment,
             l.next_due_date, l.last_statement_balance, l.origination_principal, l.user_overridden, l.updated_at
      FROM account_liabilities l
      JOIN accounts a ON a.id = l.account_id
    `),
    db.execute(`
      SELECT s.id, s.transaction_id, t.plaid_transaction_id, t.date, t.normalized_merchant,
             t.amount, s.owed_amount, s.person_name, s.status, s.settled_tx_id,
             st.plaid_transaction_id AS settled_plaid_transaction_id,
             st.date AS settled_date,
             st.normalized_merchant AS settled_normalized_merchant,
             st.amount AS settled_amount,
             s.notes, s.created_at, s.updated_at
      FROM shared_ious s
      JOIN transactions t ON t.id = s.transaction_id
      LEFT JOIN transactions st ON st.id = s.settled_tx_id
    `),
    db.execute(`
      SELECT id, name, kind, cadence, amount, effective_date, end_date, notes, created_at, updated_at
      FROM planned_events
    `),
    db.execute(`
      SELECT ct.id, ct.account_id, a.plaid_account_id, ct.card_name, ct.issuer, ct.mask, ct.status,
             ct.opened_date, ct.canceled_date, ct.bonus_received_date, ct.renewal_date,
             ct.annual_fee, ct.bonus_spend_target, ct.bonus_window_months, ct.bonus_deadline,
             ct.bonus_manual_spend, ct.bonus_label, ct.bonus_value, ct.bonus_earned,
             ct.inactivity_threshold_days, ct.mute_inactivity_alert, ct.perks_json, ct.notes,
             ct.created_at, ct.updated_at
      FROM card_trackers ct
      LEFT JOIN accounts a ON a.id = ct.account_id
    `),
  ]);

  const splitsByTx = new Map<
    string,
    Array<{ id: string; category: string; amount: number; notes: string | null }>
  >();
  for (const s of splitsRes.rows) {
    const tid = String(s.transaction_id);
    const list = splitsByTx.get(tid) ?? [];
    list.push({
      id: String(s.id),
      category: String(s.category),
      amount: Number(s.amount),
      notes: s.notes ? String(s.notes) : null,
    });
    splitsByTx.set(tid, list);
  }

  const transactionOverrides: CentlyBackupPayload["transactionOverrides"] = [];
  const manualTransactions: CentlyBackupPayload["manualTransactions"] = [];

  for (const r of txRes.rows) {
    const id = String(r.id);
    const tags = parseTagsJson(r.tags);
    const splits = splitsByTx.get(id) ?? [];
    const userCategory = r.user_category ? String(r.user_category) : null;
    const offsetCategory = r.offset_category ? String(r.offset_category) : null;
    const notes = r.notes ? String(r.notes) : null;
    const isTransfer = Number(r.is_transfer) === 1;
    const isExcluded = Number(r.is_excluded) === 1;
    const source = String(r.source);

    if (
      userCategory ||
      offsetCategory ||
      tags.length > 0 ||
      notes ||
      isTransfer ||
      isExcluded ||
      splits.length > 0
    ) {
      transactionOverrides.push({
        id,
        plaidTransactionId: r.plaid_transaction_id ? String(r.plaid_transaction_id) : null,
        date: String(r.date),
        normalizedMerchant: String(r.normalized_merchant),
        amount: Number(r.amount),
        userCategory,
        offsetCategory,
        tags,
        notes,
        isTransfer,
        isExcluded,
        splits,
      });
    }

    if (source === "manual" || source === "csv") {
      manualTransactions.push({
        id,
        accountId: String(r.account_id),
        accountName: String(r.account_name),
        accountType: String(r.account_type),
        date: String(r.date),
        name: String(r.name),
        merchantName: r.merchant_name ? String(r.merchant_name) : null,
        normalizedMerchant: String(r.normalized_merchant),
        amount: Number(r.amount),
        isoCurrencyCode: String(r.iso_currency_code),
        category: String(r.category),
        isTransfer,
        isExcluded,
        userCategory,
        offsetCategory,
        tags,
        notes,
        source,
        createdAt: Number(r.created_at),
        updatedAt: Number(r.updated_at),
      });
    }
  }

  const notifRow = notifRes.rows[0];
  const rothRow = rothSettingsRes.rows[0];

  const manualInvestmentTransactions: NonNullable<CentlyBackupPayload["manualInvestmentTransactions"]> = [];
  const investmentTaxYearOverrides: NonNullable<CentlyBackupPayload["investmentTaxYearOverrides"]> = [];

  for (const r of invTxRes.rows) {
    if (String(r.source) === "manual") {
      manualInvestmentTransactions.push({
        id: String(r.id),
        accountId: String(r.account_id),
        plaidAccountId: r.plaid_account_id ? String(r.plaid_account_id) : null,
        accountName: String(r.account_name),
        date: String(r.date),
        name: String(r.name),
        ticker: r.ticker ? String(r.ticker) : null,
        type: String(r.type),
        subtype: r.subtype ? String(r.subtype) : null,
        quantity: Number(r.quantity),
        price: Number(r.price),
        amount: Number(r.amount),
        taxYear: r.tax_year !== null && r.tax_year !== undefined ? Number(r.tax_year) : null,
        createdAt: Number(r.created_at),
      });
    } else if (
      r.plaid_investment_transaction_id &&
      r.tax_year !== null &&
      r.tax_year !== undefined
    ) {
      investmentTaxYearOverrides.push({
        plaidInvestmentTransactionId: String(r.plaid_investment_transaction_id),
        taxYear: Number(r.tax_year),
      });
    }
  }

  return {
    version: 1,
    exportedAt: `${getLocalIsoDate()}T${new Date().toISOString().slice(11)}`,
    budgets: budgetsRes.rows.map((r) => ({
      category: String(r.category),
      monthlyLimit: Number(r.monthly_limit),
      rollover: Number(r.rollover) === 1,
      updatedAt: Number(r.updated_at),
    })),
    allocationOverrides: allocationOverridesRes.rows.map((r) => ({
      scope: String(r.scope) === "merchant" ? "merchant" : "category",
      targetKey: String(r.target_key),
      displayLabel: r.display_label ? String(r.display_label) : null,
      bucket:
        String(r.bucket) === "needs" || String(r.bucket) === "savings"
          ? (String(r.bucket) as "needs" | "savings")
          : "wants",
      updatedAt: Number(r.updated_at),
    })),
    categoryRules: rulesRes.rows.map((r) => ({
      id: String(r.id),
      pattern: String(r.pattern),
      category: String(r.category),
      isTransfer: Number(r.is_transfer) === 1,
      createdAt: Number(r.created_at),
    })),
    customCategories: customCatsRes.rows.map((r) => ({
      name: String(r.name),
      color: String(r.color),
      createdAt: Number(r.created_at),
    })),
    manualAssets: manualAssetsRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      kind: String(r.kind),
      subtype: String(r.subtype),
      balance: Number(r.balance),
      paymentMatch: r.payment_match ? String(r.payment_match) : null,
      balanceAsOfDate: r.balance_as_of_date ? String(r.balance_as_of_date) : null,
      notes: r.notes ? String(r.notes) : null,
      updatedAt: Number(r.updated_at),
    })),
    manualRecurring: manualRecRes.rows.map((r) => ({
      id: String(r.id),
      merchantKey: String(r.merchant_key),
      name: String(r.name),
      category: String(r.category),
      direction: String(r.direction),
      amount: Number(r.amount),
      cadence: String(r.cadence),
      nextDueDate: String(r.next_due_date),
      endDate: r.end_date ? String(r.end_date) : null,
      paymentsRemaining:
        r.payments_remaining !== null && r.payments_remaining !== undefined
          ? Number(r.payments_remaining)
          : null,
      accountName: String(r.account_name),
      cancelUrl: r.cancel_url ? String(r.cancel_url) : null,
      status: String(r.status),
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    recurringOverrides: overridesRes.rows.map((r) => ({
      merchantKey: String(r.merchant_key),
      status: String(r.status),
      customName: r.custom_name ? String(r.custom_name) : null,
      customAmount: r.custom_amount !== null && r.custom_amount !== undefined ? Number(r.custom_amount) : null,
      customCadence: r.custom_cadence ? String(r.custom_cadence) : null,
      customNextDueDate: r.custom_next_due_date ? String(r.custom_next_due_date) : null,
      customCategory: r.custom_category ? String(r.custom_category) : null,
      acknowledgedHikeAmount:
        r.acknowledged_hike_amount !== null && r.acknowledged_hike_amount !== undefined
          ? Number(r.acknowledged_hike_amount)
          : null,
      endDate: r.end_date ? String(r.end_date) : null,
      paymentsRemaining:
        r.payments_remaining !== null && r.payments_remaining !== undefined
          ? Number(r.payments_remaining)
          : null,
      updatedAt: Number(r.updated_at),
    })),
    plannedEvents: plannedEventsRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      kind: String(r.kind) === "income" ? "income" : "expense",
      cadence: String(r.cadence) === "monthly" ? "monthly" : "one_time",
      amount: Number(r.amount),
      effectiveDate: String(r.effective_date),
      endDate: r.end_date ? String(r.end_date) : null,
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    cardTrackers: cardTrackersRes.rows.map((r) => ({
      id: String(r.id),
      accountId: r.account_id ? String(r.account_id) : null,
      plaidAccountId: r.plaid_account_id ? String(r.plaid_account_id) : null,
      cardName: String(r.card_name),
      issuer: r.issuer ? String(r.issuer) : null,
      mask: r.mask ? String(r.mask) : null,
      status: String(r.status || "active"),
      openedDate: r.opened_date ? String(r.opened_date) : null,
      canceledDate: r.canceled_date ? String(r.canceled_date) : null,
      bonusReceivedDate: r.bonus_received_date ? String(r.bonus_received_date) : null,
      renewalDate: r.renewal_date ? String(r.renewal_date) : null,
      annualFee: Number(r.annual_fee) || 0,
      bonusSpendTarget:
        r.bonus_spend_target !== null && r.bonus_spend_target !== undefined
          ? Number(r.bonus_spend_target)
          : null,
      bonusWindowMonths:
        r.bonus_window_months !== null && r.bonus_window_months !== undefined
          ? Number(r.bonus_window_months)
          : null,
      bonusDeadline: r.bonus_deadline ? String(r.bonus_deadline) : null,
      bonusManualSpend: Number(r.bonus_manual_spend) || 0,
      bonusLabel: r.bonus_label ? String(r.bonus_label) : null,
      bonusValue:
        r.bonus_value !== null && r.bonus_value !== undefined ? Number(r.bonus_value) : null,
      bonusEarned: Number(r.bonus_earned) === 1,
      inactivityThresholdDays:
        r.inactivity_threshold_days !== null && r.inactivity_threshold_days !== undefined
          ? Number(r.inactivity_threshold_days)
          : 90,
      muteInactivityAlert: Number(r.mute_inactivity_alert) === 1,
      perksJson: r.perks_json ? String(r.perks_json) : null,
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    goals: goalsRes.rows.map((r) => ({
      id: String(r.id),
      name: String(r.name),
      type: String(r.type),
      targetAmount: Number(r.target_amount),
      currentAmount: Number(r.current_amount),
      monthlyContribution: Number(r.monthly_contribution),
      targetDate: r.target_date ? String(r.target_date) : null,
      linkedAccountId: r.linked_account_id ? String(r.linked_account_id) : null,
      linkedManualAssetId: r.linked_manual_asset_id ? String(r.linked_manual_asset_id) : null,
      color: String(r.color),
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    netWorthSnapshots: snapsRes.rows.map((r) => ({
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
      createdAt: Number(r.created_at),
    })),
    notificationSettings: notifRow
      ? {
          webhookUrl: notifRow.webhook_url ? String(notifRow.webhook_url) : null,
          emailTo: notifRow.email_to ? String(notifRow.email_to) : null,
          notifyPriceHikes: Number(notifRow.notify_price_hikes) === 1,
          notifyBillsDue: Number(notifRow.notify_bills_due) === 1,
          notifyOverBudget: Number(notifRow.notify_over_budget) === 1,
          notifyLargeTx: Number(notifRow.notify_large_tx) === 1,
          largeTxThreshold: Number(notifRow.large_tx_threshold),
          updatedAt: Number(notifRow.updated_at),
        }
      : null,
    accountCustomizations: accountsRes.rows
      .filter(
        (r) =>
          (r.custom_name && String(r.custom_name).trim().length > 0) ||
          r.apy !== null ||
          Number(r.hidden) === 1
      )
      .map((r) => ({
        id: String(r.id),
        plaidAccountId: r.plaid_account_id ? String(r.plaid_account_id) : null,
        name: String(r.name),
        customName: r.custom_name ? String(r.custom_name) : null,
        apy: r.apy !== null && r.apy !== undefined ? Number(r.apy) : null,
        hidden: Number(r.hidden) === 1,
      })),
    transactionOverrides,
    manualTransactions,
    rothSettings: rothRow
      ? {
          isCatchUp50: Number(rothRow.is_catch_up_50) === 1,
          priorContributionsBasis: Number.isFinite(Number(rothRow.prior_contributions_basis))
            ? Number(rothRow.prior_contributions_basis)
            : 0,
          expectedReturnPct:
            rothRow.expected_return_pct !== null &&
            rothRow.expected_return_pct !== undefined &&
            Number.isFinite(Number(rothRow.expected_return_pct))
              ? Number(rothRow.expected_return_pct)
              : 8,
          yearsToRetirement:
            rothRow.years_to_retirement !== null &&
            rothRow.years_to_retirement !== undefined &&
            Number.isFinite(Number(rothRow.years_to_retirement))
              ? Number(rothRow.years_to_retirement)
              : 25,
          updatedAt: Number(rothRow.updated_at),
        }
      : null,
    manualInvestmentTransactions,
    investmentTaxYearOverrides,
    accountLiabilities: liabilitiesRes.rows.map((r) => ({
      accountId: String(r.account_id),
      plaidAccountId: r.plaid_account_id ? String(r.plaid_account_id) : null,
      kind: String(r.kind),
      apr: r.apr !== null && r.apr !== undefined ? Number(r.apr) : null,
      minimumPayment:
        r.minimum_payment !== null && r.minimum_payment !== undefined
          ? Number(r.minimum_payment)
          : null,
      nextDueDate: r.next_due_date ? String(r.next_due_date) : null,
      lastStatementBalance:
        r.last_statement_balance !== null && r.last_statement_balance !== undefined
          ? Number(r.last_statement_balance)
          : null,
      originationPrincipal:
        r.origination_principal !== null && r.origination_principal !== undefined
          ? Number(r.origination_principal)
          : null,
      userOverridden: Number(r.user_overridden) === 1,
      updatedAt: Number(r.updated_at),
    })),
    sharedIous: iousRes.rows.map((r) => ({
      id: String(r.id),
      transactionId: String(r.transaction_id),
      plaidTransactionId: r.plaid_transaction_id ? String(r.plaid_transaction_id) : null,
      date: String(r.date),
      normalizedMerchant: String(r.normalized_merchant),
      amount: Number(r.amount),
      owedAmount: Number(r.owed_amount),
      personName: r.person_name ? String(r.person_name) : null,
      status: String(r.status),
      settledTxId: r.settled_tx_id ? String(r.settled_tx_id) : null,
      settledPlaidTransactionId: r.settled_plaid_transaction_id
        ? String(r.settled_plaid_transaction_id)
        : null,
      settledDate: r.settled_date ? String(r.settled_date) : null,
      settledNormalizedMerchant: r.settled_normalized_merchant
        ? String(r.settled_normalized_merchant)
        : null,
      settledAmount:
        r.settled_amount !== null && r.settled_amount !== undefined
          ? Number(r.settled_amount)
          : null,
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
  };
}

export async function restoreCentlyBackup(
  db: Client,
  raw: unknown
): Promise<RestoreBackupResult> {
  if (!raw || typeof raw !== "object" || (raw as { version?: unknown }).version !== 1) {
    throw new Error("Invalid backup file format (expected Cently backup version 1).");
  }
  const data = raw as Partial<CentlyBackupPayload>;
  const now = Date.now();

  const counts: RestoreBackupResult = {
    budgets: 0,
    allocationOverrides: 0,
    plannedEvents: 0,
    cardTrackers: 0,
    categoryRules: 0,
    customCategories: 0,
    manualAssets: 0,
    manualRecurring: 0,
    recurringOverrides: 0,
    goals: 0,
    snapshots: 0,
    accountsUpdated: 0,
    transactionOverridesApplied: 0,
    manualTransactionsRestored: 0,
  };

  // Validate external URLs before writing anything
  let validatedWebhook: string | null = null;
  if (data.notificationSettings?.webhookUrl?.trim()) {
    const check = validateWebhookUrl(data.notificationSettings.webhookUrl);
    if (!check.ok) {
      throw new Error(`Invalid backup notificationSettings.webhookUrl: ${check.reason}`);
    }
    validatedWebhook = check.url;
  }

  // Preload current keys so the entire restore commits in one atomic write batch
  // (also avoids libsql's sqlite3 transaction() detaching :memory: connections).
  const [itemsRows, accRows, txRows, existingManualRows] = await Promise.all([
    db.execute("SELECT id, item_id FROM plaid_items"),
    db.execute("SELECT id, plaid_account_id FROM accounts"),
    db.execute("SELECT id, plaid_transaction_id, date, normalized_merchant, amount FROM transactions"),
    db.execute("SELECT id FROM manual_assets"),
  ]);

  const validManualIds = new Set<string>(existingManualRows.rows.map((r) => String(r.id)));

  const virtualItemByKey = new Map<string, string>();
  for (const r of itemsRows.rows) {
    virtualItemByKey.set(String(r.item_id), String(r.id));
  }

  const validAccIds = new Set<string>(accRows.rows.map((r) => String(r.id)));
  const accByPlaidId = new Map<string, string>();
  for (const r of accRows.rows) {
    if (r.plaid_account_id) accByPlaidId.set(String(r.plaid_account_id), String(r.id));
  }

  const txById = new Set<string>();
  const txByPlaidId = new Map<string, string>();
  const txsBySig = new Map<string, Array<{ id: string; amount: number }>>();
  const addTxIndex = (
    id: string,
    plaidTxId: string | null,
    date: string,
    normalizedMerchant: string,
    amount: number
  ) => {
    txById.add(id);
    if (plaidTxId) txByPlaidId.set(plaidTxId, id);
    const sigKey = `${date}\0${normalizedMerchant}`;
    const list = txsBySig.get(sigKey) ?? [];
    list.push({ id, amount });
    txsBySig.set(sigKey, list);
  };
  for (const r of txRows.rows) {
    addTxIndex(
      String(r.id),
      r.plaid_transaction_id ? String(r.plaid_transaction_id) : null,
      String(r.date),
      String(r.normalized_merchant),
      Number(r.amount)
    );
  }

  const stmts: InStatement[] = [];
  const manualTxStmtIndices: number[] = [];

  for (const c of data.customCategories ?? []) {
    if (!c?.name || !c?.color) continue;
    stmts.push({
      sql: `
        INSERT INTO custom_categories (name, color, created_at)
        VALUES (?, ?, ?)
        ON CONFLICT(name) DO UPDATE SET color = excluded.color
      `,
      args: [String(c.name).trim(), String(c.color), Number(c.createdAt) || now],
    });
    counts.customCategories += 1;
  }

  for (const b of data.budgets ?? []) {
    if (!b?.category || !Number.isFinite(Number(b.monthlyLimit))) continue;
    stmts.push({
      sql: `
        INSERT INTO budgets (category, monthly_limit, rollover, updated_at)
        VALUES (?, ?, ?, ?)
        ON CONFLICT(category) DO UPDATE SET
          monthly_limit = excluded.monthly_limit,
          rollover = excluded.rollover,
          updated_at = excluded.updated_at
      `,
      args: [String(b.category), Number(b.monthlyLimit), b.rollover ? 1 : 0, Number(b.updatedAt) || now],
    });
    counts.budgets += 1;
  }

  for (const ao of data.allocationOverrides ?? []) {
    const scope = String(ao?.scope || "").trim().toLowerCase();
    const targetKey = String(ao?.targetKey || "").trim().toLowerCase();
    const bucket = String(ao?.bucket || "").trim().toLowerCase();
    if (
      (scope !== "category" && scope !== "merchant") ||
      !targetKey ||
      targetKey.length > 120 ||
      (bucket !== "needs" && bucket !== "wants" && bucket !== "savings")
    ) {
      continue;
    }
    stmts.push({
      sql: `
        INSERT INTO allocation_overrides (scope, target_key, display_label, bucket, updated_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(scope, target_key) DO UPDATE SET
          display_label = excluded.display_label,
          bucket = excluded.bucket,
          updated_at = excluded.updated_at
      `,
      args: [
        scope,
        targetKey,
        ao.displayLabel ? String(ao.displayLabel).trim().slice(0, 120) : null,
        bucket,
        Number(ao.updatedAt) || now,
      ],
    });
    counts.allocationOverrides = (counts.allocationOverrides ?? 0) + 1;
  }

  for (const r of data.categoryRules ?? []) {
    if (!r?.id || !r?.pattern || !r?.category) continue;
    stmts.push({
      sql: `
        INSERT INTO category_rules (id, pattern, category, is_transfer, created_at)
        VALUES (?, ?, ?, ?, ?)
        ON CONFLICT(pattern) DO UPDATE SET
          category = excluded.category,
          is_transfer = excluded.is_transfer
      `,
      args: [
        String(r.id),
        String(r.pattern).trim().toLowerCase(),
        String(r.category),
        r.isTransfer ? 1 : 0,
        Number(r.createdAt) || now,
      ],
    });
    counts.categoryRules += 1;
  }

  for (const a of data.manualAssets ?? []) {
    if (!a?.id || !a?.name) continue;
    validManualIds.add(String(a.id));
    stmts.push({
      sql: `
        INSERT INTO manual_assets (id, name, kind, subtype, balance, payment_match, balance_as_of_date, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          kind = excluded.kind,
          subtype = excluded.subtype,
          balance = excluded.balance,
          payment_match = excluded.payment_match,
          balance_as_of_date = excluded.balance_as_of_date,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(a.id),
        String(a.name),
        String(a.kind || "asset"),
        String(a.subtype || "other"),
        Number(a.balance) || 0,
        a.paymentMatch ?? null,
        a.balanceAsOfDate ?? null,
        a.notes ?? null,
        Number(a.updatedAt) || now,
      ],
    });
    counts.manualAssets += 1;
  }

  for (const m of data.manualRecurring ?? []) {
    if (!m?.id || !m?.name || !m?.nextDueDate) continue;
    stmts.push({
      sql: `
        INSERT INTO manual_recurring (
          id, merchant_key, name, category, direction, amount, cadence, next_due_date,
          end_date, payments_remaining, account_name, cancel_url, status, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          merchant_key = excluded.merchant_key,
          name = excluded.name,
          category = excluded.category,
          direction = excluded.direction,
          amount = excluded.amount,
          cadence = excluded.cadence,
          next_due_date = excluded.next_due_date,
          end_date = excluded.end_date,
          payments_remaining = excluded.payments_remaining,
          account_name = excluded.account_name,
          cancel_url = excluded.cancel_url,
          status = excluded.status,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(m.id),
        String(m.merchantKey),
        String(m.name),
        String(m.category),
        String(m.direction || "expense"),
        Number(m.amount) || 0,
        String(m.cadence || "monthly"),
        String(m.nextDueDate),
        m.endDate ?? null,
        m.paymentsRemaining !== null && m.paymentsRemaining !== undefined
          ? Math.max(0, Math.round(Number(m.paymentsRemaining)))
          : null,
        String(m.accountName || "Manual"),
        m.cancelUrl ?? null,
        String(m.status || "active"),
        m.notes ?? null,
        Number(m.createdAt) || now,
        Number(m.updatedAt) || now,
      ],
    });
    counts.manualRecurring += 1;
  }

  for (const o of data.recurringOverrides ?? []) {
    if (!o?.merchantKey) continue;
    stmts.push({
      sql: `
        INSERT INTO recurring_overrides (
          merchant_key, status, custom_name, custom_amount, custom_cadence,
          custom_next_due_date, custom_category, acknowledged_hike_amount,
          end_date, payments_remaining, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(merchant_key) DO UPDATE SET
          status = excluded.status,
          custom_name = excluded.custom_name,
          custom_amount = excluded.custom_amount,
          custom_cadence = excluded.custom_cadence,
          custom_next_due_date = excluded.custom_next_due_date,
          custom_category = excluded.custom_category,
          acknowledged_hike_amount = excluded.acknowledged_hike_amount,
          end_date = excluded.end_date,
          payments_remaining = excluded.payments_remaining,
          updated_at = excluded.updated_at
      `,
      args: [
        String(o.merchantKey),
        String(o.status || "active"),
        o.customName ?? null,
        o.customAmount ?? null,
        o.customCadence ?? null,
        o.customNextDueDate ?? null,
        o.customCategory ?? null,
        o.acknowledgedHikeAmount ?? null,
        o.endDate ?? null,
        o.paymentsRemaining !== null && o.paymentsRemaining !== undefined
          ? Math.max(0, Math.round(Number(o.paymentsRemaining)))
          : null,
        Number(o.updatedAt) || now,
      ],
    });
    counts.recurringOverrides += 1;
  }

  for (const pe of data.plannedEvents ?? []) {
    if (!pe?.id || !pe?.name || !pe?.effectiveDate || !Number.isFinite(Number(pe.amount))) continue;
    stmts.push({
      sql: `
        INSERT INTO planned_events (
          id, name, kind, cadence, amount, effective_date, end_date, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          kind = excluded.kind,
          cadence = excluded.cadence,
          amount = excluded.amount,
          effective_date = excluded.effective_date,
          end_date = excluded.end_date,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(pe.id),
        String(pe.name),
        String(pe.kind) === "income" ? "income" : "expense",
        String(pe.cadence) === "monthly" ? "monthly" : "one_time",
        Number(pe.amount),
        String(pe.effectiveDate),
        pe.endDate ?? null,
        pe.notes ?? null,
        Number(pe.createdAt) || now,
        Number(pe.updatedAt) || now,
      ],
    });
    counts.plannedEvents = (counts.plannedEvents ?? 0) + 1;
  }

  for (const ct of data.cardTrackers ?? []) {
    if (!ct?.id || !ct?.cardName) continue;
    const validLinkedAcc =
      ct.accountId && validAccIds.has(ct.accountId)
        ? ct.accountId
        : ct.plaidAccountId
          ? accByPlaidId.get(ct.plaidAccountId) ?? null
          : null;
    const status =
      ct.status === "bonus_earned" || ct.status === "keep" || ct.status === "canceled"
        ? ct.status
        : "active";
    stmts.push({
      sql: `
        INSERT INTO card_trackers (
          id, account_id, card_name, issuer, mask, status, opened_date, canceled_date,
          bonus_received_date, renewal_date, annual_fee, bonus_spend_target, bonus_window_months,
          bonus_deadline, bonus_manual_spend, bonus_label, bonus_value, bonus_earned,
          inactivity_threshold_days, mute_inactivity_alert, perks_json, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          account_id = excluded.account_id,
          card_name = excluded.card_name,
          issuer = excluded.issuer,
          mask = excluded.mask,
          status = excluded.status,
          opened_date = excluded.opened_date,
          canceled_date = excluded.canceled_date,
          bonus_received_date = excluded.bonus_received_date,
          renewal_date = excluded.renewal_date,
          annual_fee = excluded.annual_fee,
          bonus_spend_target = excluded.bonus_spend_target,
          bonus_window_months = excluded.bonus_window_months,
          bonus_deadline = excluded.bonus_deadline,
          bonus_manual_spend = excluded.bonus_manual_spend,
          bonus_label = excluded.bonus_label,
          bonus_value = excluded.bonus_value,
          bonus_earned = excluded.bonus_earned,
          inactivity_threshold_days = excluded.inactivity_threshold_days,
          mute_inactivity_alert = excluded.mute_inactivity_alert,
          perks_json = excluded.perks_json,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(ct.id),
        validLinkedAcc,
        String(ct.cardName),
        ct.issuer ?? null,
        ct.mask ?? null,
        status,
        ct.openedDate ?? null,
        ct.canceledDate ?? null,
        ct.bonusReceivedDate ?? null,
        ct.renewalDate ?? null,
        Number(ct.annualFee) || 0,
        ct.bonusSpendTarget !== null && ct.bonusSpendTarget !== undefined
          ? Number(ct.bonusSpendTarget)
          : null,
        ct.bonusWindowMonths !== null && ct.bonusWindowMonths !== undefined
          ? Math.max(1, Math.round(Number(ct.bonusWindowMonths)))
          : null,
        ct.bonusDeadline ?? null,
        Number(ct.bonusManualSpend) || 0,
        ct.bonusLabel ?? null,
        ct.bonusValue !== null && ct.bonusValue !== undefined ? Number(ct.bonusValue) : null,
        ct.bonusEarned ? 1 : 0,
        Number.isFinite(Number(ct.inactivityThresholdDays))
          ? Math.max(15, Math.round(Number(ct.inactivityThresholdDays)))
          : 90,
        ct.muteInactivityAlert ? 1 : 0,
        ct.perksJson ?? null,
        ct.notes ?? null,
        Number(ct.createdAt) || now,
        Number(ct.updatedAt) || now,
      ],
    });
    counts.cardTrackers = (counts.cardTrackers ?? 0) + 1;
  }

  const ensureVirtualItem = (isCsv: boolean): string => {
    const itemKey = isCsv ? "csv_imports_item" : "manual_item";
    const existing = virtualItemByKey.get(itemKey);
    if (existing) return existing;

    const itemName = isCsv ? "CSV Statement Imports" : "Manual & CSV Imports";
    const defaultRowId = isCsv ? "item_csv_imports" : "item_manual_default";
    stmts.push({
      sql: `
        INSERT OR IGNORE INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at)
        VALUES (?, ?, ?, 'manual', 'active', 0, ?)
      `,
      args: [defaultRowId, itemKey, itemName, now],
    });
    virtualItemByKey.set(itemKey, defaultRowId);
    return defaultRowId;
  };

  for (const mt of data.manualTransactions ?? []) {
    if (!mt?.id || !mt?.date || !mt?.name) continue;
    const itemRowId = ensureVirtualItem(mt.source === "csv");

    const accId = mt.accountId || "acc_manual_default";
    if (!validAccIds.has(accId)) {
      stmts.push({
        sql: `
          INSERT OR IGNORE INTO accounts (id, item_id, name, type, current_balance, iso_currency_code, hidden, updated_at)
          VALUES (?, ?, ?, ?, 0, ?, 0, ?)
        `,
        args: [accId, itemRowId, mt.accountName || "Manual Cash", mt.accountType || "depository", mt.isoCurrencyCode || "USD", now],
      });
      validAccIds.add(accId);
    }

    manualTxStmtIndices.push(stmts.length);
    stmts.push({
      sql: `
        INSERT OR IGNORE INTO transactions (
          id, account_id, date, name, merchant_name, normalized_merchant, amount,
          iso_currency_code, category, pending, is_transfer, is_excluded,
          user_category, offset_category, tags, notes, source, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `,
      args: [
        String(mt.id),
        accId,
        String(mt.date),
        String(mt.name),
        mt.merchantName ?? null,
        String(mt.normalizedMerchant),
        Number(mt.amount),
        String(mt.isoCurrencyCode || "USD"),
        String(mt.category || "Other"),
        mt.isTransfer ? 1 : 0,
        mt.isExcluded ? 1 : 0,
        mt.userCategory ?? null,
        mt.offsetCategory ?? null,
        mt.tags && mt.tags.length > 0 ? JSON.stringify(mt.tags) : null,
        mt.notes ?? null,
        String(mt.source || "manual"),
        Number(mt.createdAt) || now,
        Number(mt.updatedAt) || now,
      ],
    });
    if (!txById.has(String(mt.id))) {
      addTxIndex(String(mt.id), null, String(mt.date), String(mt.normalizedMerchant), Number(mt.amount));
    }
  }

  for (const g of data.goals ?? []) {
    if (!g?.id || !g?.name) continue;
    const explicitUnlink = g.linkedAccountId === null;
    const linkedAcc =
      g.linkedAccountId && validAccIds.has(g.linkedAccountId) ? g.linkedAccountId : null;
    const explicitManualUnlink = g.linkedManualAssetId === null;
    const linkedManual =
      !linkedAcc && g.linkedManualAssetId && validManualIds.has(g.linkedManualAssetId)
        ? g.linkedManualAssetId
        : null;
    stmts.push({
      sql: `
        INSERT INTO financial_goals (
          id, name, type, target_amount, current_amount, monthly_contribution,
          target_date, linked_account_id, linked_manual_asset_id, color, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          target_amount = excluded.target_amount,
          current_amount = excluded.current_amount,
          monthly_contribution = excluded.monthly_contribution,
          target_date = excluded.target_date,
          linked_account_id = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(excluded.linked_account_id, financial_goals.linked_account_id) END,
          linked_manual_asset_id = CASE WHEN ? = 1 THEN NULL ELSE COALESCE(excluded.linked_manual_asset_id, financial_goals.linked_manual_asset_id) END,
          color = excluded.color,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(g.id),
        String(g.name),
        String(g.type || "savings"),
        Number(g.targetAmount) || 0,
        Number(g.currentAmount) || 0,
        Number(g.monthlyContribution) || 0,
        g.targetDate ?? null,
        linkedAcc,
        linkedManual,
        String(g.color || "#10b981"),
        g.notes ?? null,
        Number(g.createdAt) || now,
        Number(g.updatedAt) || now,
        explicitUnlink ? 1 : 0,
        explicitManualUnlink || Boolean(linkedAcc) ? 1 : 0,
      ],
    });
    counts.goals += 1;
  }

  for (const s of data.netWorthSnapshots ?? []) {
    if (!s?.date) continue;
    stmts.push({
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
        String(s.date),
        Number(s.liquidCash) || 0,
        Number(s.investments) || 0,
        Number(s.manualAssets) || 0,
        Number(s.creditDebt) || 0,
        Number(s.loans) || 0,
        Number(s.manualLiabilities) || 0,
        Number(s.totalAssets) || 0,
        Number(s.totalLiabilities) || 0,
        Number(s.netWorth) || 0,
        Number(s.createdAt) || now,
      ],
    });
    counts.snapshots += 1;
  }

  if (data.notificationSettings) {
    const ns = data.notificationSettings;
    const emailTo = ns.emailTo?.trim() || null;
    const rawThreshold = Number(ns.largeTxThreshold);
    const threshold = Number.isFinite(rawThreshold) ? Math.max(50, rawThreshold) : 500;
    stmts.push({
      sql: `
        INSERT INTO notification_settings (
          id, webhook_url, email_to, notify_price_hikes, notify_bills_due,
          notify_over_budget, notify_large_tx, large_tx_threshold, updated_at
        )
        VALUES ('default', ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          webhook_url = excluded.webhook_url,
          email_to = excluded.email_to,
          notify_price_hikes = excluded.notify_price_hikes,
          notify_bills_due = excluded.notify_bills_due,
          notify_over_budget = excluded.notify_over_budget,
          notify_large_tx = excluded.notify_large_tx,
          large_tx_threshold = excluded.large_tx_threshold,
          updated_at = excluded.updated_at
      `,
      args: [
        validatedWebhook,
        emailTo,
        ns.notifyPriceHikes ? 1 : 0,
        ns.notifyBillsDue ? 1 : 0,
        ns.notifyOverBudget ? 1 : 0,
        ns.notifyLargeTx ? 1 : 0,
        Number(threshold.toFixed(2)),
        Number(ns.updatedAt) || now,
      ],
    });
  }

  for (const ac of data.accountCustomizations ?? []) {
    const targetAccId = validAccIds.has(ac.id)
      ? ac.id
      : ac.plaidAccountId
        ? accByPlaidId.get(ac.plaidAccountId)
        : undefined;
    if (!targetAccId) continue;
    stmts.push({
      sql: "UPDATE accounts SET custom_name = ?, apy = ?, hidden = ?, updated_at = ? WHERE id = ?",
      args: [ac.customName ?? null, ac.apy ?? null, ac.hidden ? 1 : 0, now, targetAccId],
    });
    counts.accountsUpdated += 1;
  }

  for (const liab of data.accountLiabilities ?? []) {
    const targetAccId = validAccIds.has(liab.accountId)
      ? liab.accountId
      : liab.plaidAccountId
        ? accByPlaidId.get(liab.plaidAccountId)
        : undefined;
    if (!targetAccId) continue;
    stmts.push({
      sql: `
        INSERT INTO account_liabilities (
          account_id, kind, apr, minimum_payment, next_due_date,
          last_statement_balance, origination_principal, user_overridden, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(account_id) DO UPDATE SET
          kind = excluded.kind,
          apr = excluded.apr,
          minimum_payment = excluded.minimum_payment,
          next_due_date = excluded.next_due_date,
          last_statement_balance = excluded.last_statement_balance,
          origination_principal = excluded.origination_principal,
          user_overridden = excluded.user_overridden,
          updated_at = excluded.updated_at
      `,
      args: [
        targetAccId,
        String(liab.kind || "credit"),
        liab.apr ?? null,
        liab.minimumPayment ?? null,
        liab.nextDueDate ?? null,
        liab.lastStatementBalance ?? null,
        liab.originationPrincipal ?? null,
        liab.userOverridden ? 1 : 0,
        Number(liab.updatedAt) || now,
      ],
    });
  }

  const findTxBySig = (
    date: string,
    normalizedMerchant: string,
    amount: number,
    excludeSet?: Set<string>
  ): string | null => {
    const candidates = txsBySig.get(`${date}\0${normalizedMerchant}`);
    if (!candidates) return null;
    const match = candidates.find(
      (c) => Math.abs(c.amount - amount) < 0.01 && (!excludeSet || !excludeSet.has(c.id))
    );
    return match ? match.id : null;
  };

  // Restore transaction user overrides & splits by ID, plaid_transaction_id, or date+merchant+amount
  const matchedOverrideTxIds = new Set<string>();
  for (const ov of data.transactionOverrides ?? []) {
    let targetTxId: string | null = null;
    if (txById.has(ov.id)) {
      targetTxId = ov.id;
    } else if (ov.plaidTransactionId && txByPlaidId.has(ov.plaidTransactionId)) {
      targetTxId = txByPlaidId.get(ov.plaidTransactionId) ?? null;
    } else {
      targetTxId = findTxBySig(ov.date, ov.normalizedMerchant, Number(ov.amount), matchedOverrideTxIds);
    }

    if (!targetTxId) continue;
    matchedOverrideTxIds.add(targetTxId);

    const nextUserCategory = ov.userCategory ?? null;
    stmts.push({
      sql: `
        UPDATE transactions
        SET category = CASE WHEN ? IS NOT NULL THEN ? ELSE category END,
            user_category = CASE WHEN ? IS NOT NULL THEN ? ELSE user_category END,
            offset_category = ?,
            tags = ?,
            notes = ?,
            is_transfer = ?,
            is_excluded = ?,
            updated_at = ?
        WHERE id = ?
      `,
      args: [
        nextUserCategory,
        nextUserCategory,
        nextUserCategory,
        nextUserCategory,
        ov.offsetCategory ?? null,
        ov.tags && ov.tags.length > 0 ? JSON.stringify(ov.tags) : null,
        ov.notes ?? null,
        ov.isTransfer ? 1 : 0,
        ov.isExcluded ? 1 : 0,
        now,
        targetTxId,
      ],
    });

    if (ov.splits && ov.splits.length > 0) {
      stmts.push({
        sql: "DELETE FROM transaction_splits WHERE transaction_id = ?",
        args: [targetTxId],
      });
      for (const s of ov.splits) {
        stmts.push({
          sql: `
            INSERT OR REPLACE INTO transaction_splits (id, transaction_id, category, amount, notes, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
          `,
          args: [String(s.id), targetTxId, String(s.category), Number(s.amount), s.notes ?? null, now],
        });
      }
    }

    counts.transactionOverridesApplied += 1;
  }

  if (data.rothSettings) {
    const rs = data.rothSettings;
    const expectedReturnPct =
      rs.expectedReturnPct !== null &&
      rs.expectedReturnPct !== undefined &&
      Number.isFinite(Number(rs.expectedReturnPct))
        ? Number(rs.expectedReturnPct)
        : 8;
    const yearsToRetirement =
      rs.yearsToRetirement !== null &&
      rs.yearsToRetirement !== undefined &&
      Number.isFinite(Number(rs.yearsToRetirement))
        ? Number(rs.yearsToRetirement)
        : 25;
    stmts.push({
      sql: `
        INSERT INTO roth_settings (
          id, is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement, updated_at
        )
        VALUES ('default', ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          is_catch_up_50 = excluded.is_catch_up_50,
          prior_contributions_basis = excluded.prior_contributions_basis,
          expected_return_pct = excluded.expected_return_pct,
          years_to_retirement = excluded.years_to_retirement,
          updated_at = excluded.updated_at
      `,
      args: [
        rs.isCatchUp50 ? 1 : 0,
        Number.isFinite(Number(rs.priorContributionsBasis)) ? Number(rs.priorContributionsBasis) : 0,
        expectedReturnPct,
        yearsToRetirement,
        Number(rs.updatedAt) || now,
      ],
    });
  }

  for (const ov of data.investmentTaxYearOverrides ?? []) {
    if (!ov?.plaidInvestmentTransactionId || !Number.isFinite(Number(ov.taxYear))) continue;
    stmts.push({
      sql: "UPDATE investment_transactions SET tax_year = ? WHERE plaid_investment_transaction_id = ?",
      args: [Math.round(Number(ov.taxYear)), String(ov.plaidInvestmentTransactionId)],
    });
  }

  for (const mit of data.manualInvestmentTransactions ?? []) {
    if (!mit?.id || !mit?.date || !mit?.name) continue;
    const accId = validAccIds.has(mit.accountId)
      ? mit.accountId
      : mit.plaidAccountId
        ? accByPlaidId.get(mit.plaidAccountId) ?? null
        : null;
    if (!accId) continue;
    stmts.push({
      sql: `
        INSERT OR IGNORE INTO investment_transactions (
          id, account_id, plaid_investment_transaction_id, security_id, ticker, name,
          date, type, subtype, quantity, price, amount, fees, iso_currency_code,
          tax_year, source, created_at
        )
        VALUES (?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'USD', ?, 'manual', ?)
      `,
      args: [
        String(mit.id),
        accId,
        mit.ticker ?? null,
        String(mit.name),
        String(mit.date),
        String(mit.type || "cash"),
        mit.subtype ?? null,
        Number(mit.quantity) || 0,
        Number(mit.price) || 0,
        Number(mit.amount) || 0,
        mit.taxYear ?? null,
        Number(mit.createdAt) || now,
      ],
    });
  }

  for (const iou of data.sharedIous ?? []) {
    if (!iou?.id || !Number.isFinite(Number(iou.owedAmount))) continue;
    let targetTxId: string | null = null;
    if (txById.has(iou.transactionId)) {
      targetTxId = iou.transactionId;
    } else if (iou.plaidTransactionId && txByPlaidId.has(iou.plaidTransactionId)) {
      targetTxId = txByPlaidId.get(iou.plaidTransactionId) ?? null;
    } else if (iou.date && iou.normalizedMerchant) {
      targetTxId = findTxBySig(iou.date, iou.normalizedMerchant, Number(iou.amount));
    }
    if (!targetTxId) continue;

    let validSettledId: string | null = null;
    if (iou.settledTxId && txById.has(iou.settledTxId)) {
      validSettledId = iou.settledTxId;
    } else if (iou.settledPlaidTransactionId && txByPlaidId.has(iou.settledPlaidTransactionId)) {
      validSettledId = txByPlaidId.get(iou.settledPlaidTransactionId) ?? null;
    } else if (
      iou.settledDate &&
      iou.settledNormalizedMerchant &&
      iou.settledAmount !== null &&
      iou.settledAmount !== undefined
    ) {
      validSettledId = findTxBySig(
        iou.settledDate,
        iou.settledNormalizedMerchant,
        Number(iou.settledAmount)
      );
    }

    stmts.push({
      sql: `
        INSERT INTO shared_ious (
          id, transaction_id, owed_amount, person_name, status, settled_tx_id, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(transaction_id) DO UPDATE SET
          owed_amount = excluded.owed_amount,
          person_name = excluded.person_name,
          status = excluded.status,
          settled_tx_id = excluded.settled_tx_id,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(iou.id),
        targetTxId,
        Number(iou.owedAmount),
        iou.personName ?? null,
        iou.status === "settled" ? "settled" : "open",
        validSettledId,
        iou.notes ?? null,
        Number(iou.createdAt) || now,
        Number(iou.updatedAt) || now,
      ],
    });
  }

  if (stmts.length > 0) {
    const results = await db.batch(stmts, "write");
    for (const idx of manualTxStmtIndices) {
      if ((results[idx]?.rowsAffected ?? 0) > 0) {
        counts.manualTransactionsRestored += 1;
      }
    }
  }

  return counts;
}
