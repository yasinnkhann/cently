import { getDb, getStorageMode } from "@/lib/db";
import { getAuthMode, isAuthEnabled } from "@/lib/auth";
import { getPlaidStatus, getPlaidWebhookUrl } from "@/lib/plaid";
import { detectRecurringStreams } from "@/lib/recurring";
import { projectFutureCashFlow } from "@/lib/futureForecast";
import { getLocalIsoDate } from "@/lib/format";
import {
  buildNetWorthHistory,
  computeAnalytics,
  computeAnnualReports,
  computeNetWorthInsights,
  computeCardTrackerInsights,
  computeCashYieldSummary,
  computeCreditHealth,
  computeEmergencyRunway,
  computeFireProgress,
  computeGoalsProgress,
  computeInvestmentInsights,
  computeManualAssetsWithSync,
  computeMerchantInsights,
  computeNeedsWantsSavings,
  computePeriodInvestmentFlows,
  computeSafeToSpend,
  computeSharedIousSummary,
  computeSmartAlerts,
  computeSpendingAnomalies,
  computeTagSummaries,
  computeTaxPrepSummaries,
  isCashEquivalentHolding,
  normalizeTagsList,
  parseCardPerksJson,
  parseTagsJson,
} from "@/lib/analyticsCore";
import {
  CATEGORIES,
  type AccountLiabilityRecord,
  type AccountRecord,
  type AllocationOverrideRecord,
  type BudgetBucket,
  type BudgetRecord,
  type CardTrackerRecord,
  type CardTrackerStatus,
  type CategoryRule,
  type CustomCategoryRecord,
  type DashboardPayload,
  type GoalType,
  type InvestmentHoldingRecord,
  type InvestmentTransactionRecord,
  type ManualAssetKind,
  type ManualAssetRecord,
  type ManualAssetSubtype,
  type ManualRecurringRecord,
  type NetWorthSnapshotRecord,
  type NetWorthSummary,
  type NotificationSettingsRecord,
  type PlaidItemRecord,
  type PlannedEventRecord,
  type RecurringCadence,
  type RecurringOverride,
  type RothSettingsRecord,
  type ScheduleRunRecord,
  type ScheduleRunSummary,
  type SystemStatusInfo,
  type TransactionRecord,
  type TransactionSplitRecord,
} from "@/types/finance";

export * from "@/lib/analyticsCore";

export async function recordNetWorthSnapshot(
  netWorth: NetWorthSummary,
  dateIso = getLocalIsoDate()
): Promise<void> {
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

export async function loadDashboardPayload(
  requestedMonth?: string | null,
  options?: { readOnly?: boolean }
): Promise<DashboardPayload> {
  const db = await getDb();

  const [
    itemsRes,
    accountsRes,
    txRes,
    budgetsRes,
    allocationOverridesRes,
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
    invTxRes,
    rothSettingsRes,
    iousRes,
    plannedEventsRes,
    cardTrackersRes,
    dismissedAlertsRes,
  ] = await Promise.all([
    db.execute(`
      SELECT id, item_id, institution_id, institution_name, status, error_message, is_demo, last_synced_at, created_at
      FROM plaid_items
      ORDER BY created_at DESC
    `),
    db.execute(`
      SELECT a.id, a.item_id, p.institution_name, a.plaid_account_id, a.name, a.custom_name, a.official_name,
             a.mask, a.type, a.subtype, a.current_balance, a.available_balance, a.limit_amount,
             a.iso_currency_code, a.apy, a.hidden, a.updated_at
      FROM accounts a
      JOIN plaid_items p ON p.id = a.item_id
      ORDER BY a.type ASC, a.current_balance DESC
    `),
    db.execute(`
      SELECT t.id, t.account_id, COALESCE(NULLIF(TRIM(a.custom_name), ''), a.name) AS account_name, a.mask AS account_mask,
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
    db.execute("SELECT scope, target_key, display_label, bucket, updated_at FROM allocation_overrides ORDER BY scope ASC, target_key ASC"),
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"),
    db.execute("SELECT merchant_key, status, custom_name, custom_amount, custom_cadence, custom_next_due_date, custom_category, acknowledged_hike_amount, end_date, payments_remaining, updated_at FROM recurring_overrides"),
    db.execute("SELECT name, color, created_at FROM custom_categories ORDER BY name ASC"),
    db.execute("SELECT id, transaction_id, category, amount, notes FROM transaction_splits ORDER BY created_at ASC"),
    db.execute("SELECT id, name, kind, subtype, balance, payment_match, balance_as_of_date, notes, updated_at FROM manual_assets ORDER BY kind ASC, balance DESC"),
    db.execute(`
      SELECT date, liquid_cash, investments, manual_assets, credit_debt, loans,
             manual_liabilities, total_assets, total_liabilities, net_worth
      FROM net_worth_snapshots
      ORDER BY date ASC
    `),
    db.execute(`
      SELECT id, merchant_key, name, category, direction, amount, cadence, next_due_date,
             end_date, payments_remaining, account_name, cancel_url, status, notes, created_at, updated_at
      FROM manual_recurring
      ORDER BY amount DESC
    `),
    db.execute(`
      SELECT id, name, type, target_amount, current_amount, monthly_contribution,
             target_date, linked_account_id, linked_manual_asset_id, color, notes, created_at, updated_at
      FROM financial_goals
      ORDER BY created_at DESC
    `),
    db.execute(`
      SELECT h.id, h.account_id, COALESCE(NULLIF(TRIM(a.custom_name), ''), a.name) AS account_name,
             a.subtype AS account_subtype, h.security_id, h.ticker, h.name,
             h.type, h.quantity, h.price, h.value, h.cost_basis, h.iso_currency_code, h.updated_at
      FROM investment_holdings h
      JOIN accounts a ON a.id = h.account_id
      ORDER BY h.value DESC
    `),
    db.execute(`
      SELECT account_id, kind, apr, minimum_payment, next_due_date,
             last_statement_balance, origination_principal, user_overridden, updated_at
      FROM account_liabilities
    `),
    db.execute(`
      SELECT webhook_url, email_to, notify_price_hikes, notify_bills_due,
             notify_over_budget, notify_large_tx, large_tx_threshold, updated_at
      FROM notification_settings WHERE id = 'default'
    `),
    db.execute(`
      SELECT execution_id, schedule_name, status, summary, ran_at
      FROM schedule_runs
      ORDER BY ran_at DESC
      LIMIT 7
    `),
    db.execute(`
      SELECT it.id, it.account_id, COALESCE(NULLIF(TRIM(a.custom_name), ''), a.name) AS account_name,
             a.subtype AS account_subtype, it.plaid_investment_transaction_id,
             it.security_id, it.ticker, it.name, it.date, it.type, it.subtype,
             it.quantity, it.price, it.amount, it.fees, it.iso_currency_code,
             it.tax_year, it.source
      FROM investment_transactions it
      JOIN accounts a ON a.id = it.account_id
      ORDER BY it.date DESC, it.created_at DESC
    `),
    db.execute(`
      SELECT is_catch_up_50, prior_contributions_basis, expected_return_pct, years_to_retirement, updated_at
      FROM roth_settings WHERE id = 'default'
    `),
    db.execute(`
      SELECT id, transaction_id, owed_amount, person_name, status, settled_tx_id, notes, created_at, updated_at
      FROM shared_ious
      ORDER BY created_at DESC
    `),
    db.execute(`
      SELECT id, name, kind, cadence, amount, effective_date, end_date, notes, created_at, updated_at
      FROM planned_events
      ORDER BY effective_date ASC, created_at DESC
    `),
    db.execute(`
      SELECT id, account_id, card_name, issuer, mask, status, opened_date, canceled_date,
             bonus_received_date, renewal_date, annual_fee, bonus_spend_target,
             bonus_window_months, bonus_deadline, bonus_manual_spend, bonus_label,
             bonus_value, bonus_earned, inactivity_threshold_days, mute_inactivity_alert,
             perks_json, notes, created_at, updated_at
      FROM card_trackers
      ORDER BY created_at DESC
    `),
    db.execute(`
      SELECT alert_id
      FROM dismissed_alerts
      ORDER BY dismissed_at DESC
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

  const accounts: AccountRecord[] = accountsRes.rows.map((r) => {
    const rawName = String(r.name);
    const customName = r.custom_name ? String(r.custom_name).trim() || null : null;
    return {
      id: String(r.id),
      itemId: String(r.item_id),
      institutionName: String(r.institution_name),
      plaidAccountId: r.plaid_account_id ? String(r.plaid_account_id) : null,
      name: customName || rawName,
      originalName: rawName,
      customName,
      officialName: r.official_name ? String(r.official_name) : null,
      mask: r.mask ? String(r.mask) : null,
      type: String(r.type) as AccountRecord["type"],
      subtype: r.subtype ? String(r.subtype) : null,
      currentBalance: Number(r.current_balance),
      availableBalance: r.available_balance !== null ? Number(r.available_balance) : null,
      limitAmount: r.limit_amount !== null ? Number(r.limit_amount) : null,
      isoCurrencyCode: String(r.iso_currency_code),
      apy: r.apy !== null && r.apy !== undefined ? Number(r.apy) : null,
      hidden: Number(r.hidden) === 1,
      updatedAt: Number(r.updated_at),
    };
  });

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

  const iouRowsRaw = iousRes.rows.map((r) => ({
    id: String(r.id),
    transactionId: String(r.transaction_id),
    owedAmount: Number(r.owed_amount),
    personName: r.person_name ? String(r.person_name) : null,
    status: (String(r.status) === "settled" ? "settled" : "open") as "open" | "settled",
    settledTxId: r.settled_tx_id ? String(r.settled_tx_id) : null,
    notes: r.notes ? String(r.notes) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));
  const iouByTx = new Map(iouRowsRaw.map((i) => [i.transactionId, i]));

  const transactions: TransactionRecord[] = txRes.rows.map((r) => {
    const id = String(r.id);
    const splits = splitsByTx.get(id);
    const iou = iouByTx.get(id);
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
      iou: iou
        ? {
            id: iou.id,
            owedAmount: iou.owedAmount,
            personName: iou.personName,
            status: iou.status,
            settledTxId: iou.settledTxId,
            notes: iou.notes,
          }
        : null,
    };
  });

  const budgets: BudgetRecord[] = budgetsRes.rows.map((r) => ({
    category: String(r.category),
    monthlyLimit: Number(r.monthly_limit),
    rollover: Number(r.rollover) === 1,
    updatedAt: Number(r.updated_at),
  }));

  const allocationOverrides: AllocationOverrideRecord[] = allocationOverridesRes.rows.map((r) => ({
    scope: String(r.scope) === "merchant" ? "merchant" : "category",
    targetKey: String(r.target_key),
    displayLabel: r.display_label ? String(r.display_label) : null,
    bucket:
      String(r.bucket) === "needs" || String(r.bucket) === "savings"
        ? (String(r.bucket) as BudgetBucket)
        : "wants",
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

  const rawManualAssets: ManualAssetRecord[] = manualAssetsRes.rows.map((r) => ({
    id: String(r.id),
    name: String(r.name),
    kind: String(r.kind) as ManualAssetKind,
    subtype: String(r.subtype) as ManualAssetSubtype,
    balance: Number(r.balance),
    baseBalance: Number(r.balance),
    paymentMatch: r.payment_match ? String(r.payment_match) : null,
    balanceAsOfDate: r.balance_as_of_date ? String(r.balance_as_of_date) : null,
    notes: r.notes ? String(r.notes) : null,
    updatedAt: Number(r.updated_at),
  }));
  const manualAssets = computeManualAssetsWithSync(rawManualAssets, transactions);

  const holdings: InvestmentHoldingRecord[] = holdingsRes.rows.map((r) => {
    const value = Number(r.value);
    const rawBasis = r.cost_basis !== null ? Number(r.cost_basis) : null;
    const isCash = isCashEquivalentHolding({
      type: r.type ? String(r.type) : null,
      ticker: r.ticker ? String(r.ticker) : null,
      name: String(r.name),
      value,
    });
    const validBasis = !isCash && rawBasis !== null && Number.isFinite(rawBasis) && rawBasis > 0 ? rawBasis : null;
    return {
      id: String(r.id),
      accountId: String(r.account_id),
      accountName: String(r.account_name),
      accountSubtype: r.account_subtype ? String(r.account_subtype) : null,
      securityId: String(r.security_id),
      ticker: r.ticker ? String(r.ticker) : null,
      name: String(r.name),
      type: r.type ? String(r.type) : null,
      quantity: Number(r.quantity),
      price: Number(r.price),
      value,
      costBasis: isCash ? value : rawBasis,
      gainLoss: validBasis !== null ? Number((value - validBasis).toFixed(2)) : null,
      isoCurrencyCode: String(r.iso_currency_code),
      updatedAt: Number(r.updated_at),
    };
  });

  const investmentTransactions: InvestmentTransactionRecord[] = invTxRes.rows.map((r) => ({
    id: String(r.id),
    accountId: String(r.account_id),
    accountName: String(r.account_name),
    accountSubtype: r.account_subtype ? String(r.account_subtype) : null,
    plaidInvestmentTransactionId: r.plaid_investment_transaction_id
      ? String(r.plaid_investment_transaction_id)
      : null,
    securityId: r.security_id ? String(r.security_id) : null,
    ticker: r.ticker ? String(r.ticker) : null,
    name: String(r.name),
    date: String(r.date),
    type: String(r.type),
    subtype: r.subtype ? String(r.subtype) : null,
    quantity: Number(r.quantity),
    price: Number(r.price),
    amount: Number(r.amount),
    fees: r.fees !== null && r.fees !== undefined ? Number(r.fees) : null,
    isoCurrencyCode: String(r.iso_currency_code),
    taxYear: r.tax_year !== null && r.tax_year !== undefined ? Number(r.tax_year) : null,
    source: String(r.source) as "plaid" | "manual" | "demo",
  }));

  const rothRow = rothSettingsRes.rows[0];
  const rothReturnRaw = rothRow?.expected_return_pct;
  const rothYearsRaw = rothRow?.years_to_retirement;
  const rothSettings: RothSettingsRecord = {
    isCatchUp50: rothRow ? Number(rothRow.is_catch_up_50) === 1 : false,
    priorContributionsBasis: rothRow ? Number(rothRow.prior_contributions_basis) || 0 : 0,
    expectedReturnPct:
      rothReturnRaw !== null && rothReturnRaw !== undefined && Number.isFinite(Number(rothReturnRaw))
        ? Number(rothReturnRaw)
        : 8,
    yearsToRetirement:
      rothYearsRaw !== null && rothYearsRaw !== undefined && Number.isFinite(Number(rothYearsRaw)) && Number(rothYearsRaw) > 0
        ? Math.round(Number(rothYearsRaw))
        : 25,
    updatedAt: rothRow ? Number(rothRow.updated_at) || 0 : 0,
  };

  const liabilities: AccountLiabilityRecord[] = liabilitiesRes.rows.map((r) => ({
    accountId: String(r.account_id),
    kind: String(r.kind),
    apr: r.apr !== null ? Number(r.apr) : null,
    minimumPayment: r.minimum_payment !== null ? Number(r.minimum_payment) : null,
    nextDueDate: r.next_due_date ? String(r.next_due_date) : null,
    lastStatementBalance: r.last_statement_balance !== null ? Number(r.last_statement_balance) : null,
    originationPrincipal: r.origination_principal !== null ? Number(r.origination_principal) : null,
    userOverridden: Number(r.user_overridden) === 1,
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
    endDate: r.end_date ? String(r.end_date) : null,
    paymentsRemaining:
      r.payments_remaining !== null && r.payments_remaining !== undefined
        ? Number(r.payments_remaining)
        : null,
    accountName: String(r.account_name),
    cancelUrl: r.cancel_url ? String(r.cancel_url) : null,
    status: String(r.status) as "active" | "canceled" | "dismissed",
    notes: r.notes ? String(r.notes) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));

  const overrides = new Map<string, RecurringOverride>();
  for (const r of overridesRes.rows) {
    overrides.set(String(r.merchant_key), {
      merchantKey: String(r.merchant_key),
      status: String(r.status) as "active" | "canceled" | "dismissed",
      customName: r.custom_name ? String(r.custom_name) : null,
      customAmount:
        r.custom_amount !== null && r.custom_amount !== undefined
          ? Number(r.custom_amount)
          : null,
      customCadence: r.custom_cadence ? (String(r.custom_cadence) as RecurringCadence) : null,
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
      updatedAt: Number(r.updated_at) || 0,
    });
  }

  const plannedEvents: PlannedEventRecord[] = plannedEventsRes.rows.map((r) => ({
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
  }));

  const cardTrackerRows: CardTrackerRecord[] = cardTrackersRes.rows.map((r) => ({
    id: String(r.id),
    accountId: r.account_id ? String(r.account_id) : null,
    cardName: String(r.card_name),
    issuer: r.issuer ? String(r.issuer) : null,
    mask: r.mask ? String(r.mask) : null,
    status:
      r.status === "bonus_earned" || r.status === "keep" || r.status === "canceled"
        ? (String(r.status) as CardTrackerStatus)
        : "active",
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
    perks: parseCardPerksJson(r.perks_json),
    notes: r.notes ? String(r.notes) : null,
    createdAt: Number(r.created_at),
    updatedAt: Number(r.updated_at),
  }));

  const todayIso = getLocalIsoDate();

  const analytics = computeAnalytics({
    transactions,
    accounts,
    budgets,
    manualAssets,
    customCategories,
    requestedMonth,
    includeCurrentMonth: true,
  });

  if (!options?.readOnly && (accounts.length > 0 || manualAssets.length > 0)) {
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
      linkedManualAssetId: r.linked_manual_asset_id ? String(r.linked_manual_asset_id) : null,
      color: String(r.color),
      notes: r.notes ? String(r.notes) : null,
      createdAt: Number(r.created_at),
      updatedAt: Number(r.updated_at),
    })),
    accounts,
    todayIso,
    manualAssets
  );

  const safeToSpend = computeSafeToSpend({
    netWorth: analytics.netWorth,
    accounts,
    upcomingBills: recurring.upcomingBills,
    categoryBreakdown: analytics.categoryBreakdown,
    goals,
  });

  const futureForecast = projectFutureCashFlow({
    todayIso,
    horizonMonths: 24,
    netWorth: analytics.netWorth,
    monthlyHistory: analytics.monthlyHistory,
    recurringExpenses: recurring.expenses,
    recurringIncome: recurring.income,
    accounts,
    liabilities,
    manualAssets,
    goals,
    plannedEvents,
  });

  const cashYield = computeCashYieldSummary(accounts, 4.2, {
    transactions,
    todayIso,
  });
  const emergencyRunway = computeEmergencyRunway({
    liquidCash: analytics.netWorth.liquidCash,
    monthlyHistory: analytics.monthlyHistory,
    transactions,
    todayYm: todayIso.slice(0, 7),
    allocationOverrides,
  });
  const monthInvFlows = computePeriodInvestmentFlows({
    periodPrefix: analytics.selectedMonth,
    accounts,
    transactions,
    investmentTransactions,
  });
  const needsWantsSavings = computeNeedsWantsSavings({
    income: analytics.currentMonth.income,
    categoryTotals: analytics.categoryBreakdown,
    periodInvestmentFlows: monthInvFlows,
    allocationOverrides,
    transactions,
    periodPrefix: analytics.selectedMonth,
  });
  const investmentInsights = computeInvestmentInsights({
    accounts,
    holdings,
    transactions,
    investmentTransactions,
    rothSettings,
    todayIso,
  });
  const creditHealth = computeCreditHealth({
    accounts,
    liabilities,
    transactions,
    todayIso,
  });
  const taxPrep = computeTaxPrepSummaries({
    accounts,
    transactions,
    investmentTransactions,
    todayIso,
  });
  const spendingAnomalies = computeSpendingAnomalies({
    transactions,
    selectedMonth: analytics.selectedMonth,
    categoryBreakdown: analytics.categoryBreakdown,
  });
  const fireProgress = computeFireProgress({
    netWorth: analytics.netWorth,
    emergencyRunway,
    monthlyHistory: analytics.monthlyHistory,
    todayYm: todayIso.slice(0, 7),
  });
  const sharedIous = computeSharedIousSummary(transactions, iouRowsRaw);
  const cardTrackers = computeCardTrackerInsights({
    cards: cardTrackerRows,
    transactions,
    todayIso,
  });

  const netWorthInsights = computeNetWorthInsights({
    transactions,
    accounts,
    manualAssets,
    netWorthHistory,
    netWorth: analytics.netWorth,
    todayIso,
  });

  const dismissedAlertIds = dismissedAlertsRes.rows.map((r) => String(r.alert_id));

  const alerts = computeSmartAlerts({
    transactions,
    selectedMonth: analytics.selectedMonth,
    categoryBreakdown: analytics.categoryBreakdown,
    upcomingBills: recurring.upcomingBills,
    priceHikes: recurring.priceHikes,
    safeToSpend,
    cashYield,
    investmentInsights,
    creditHealth,
    cardTrackers,
    spendingAnomalies,
    netWorthInsights,
    items,
    dismissedAlertIds,
    hasAccounts: accounts.some((a) => !a.hidden),
    largeTxThreshold: notificationSettings.largeTxThreshold,
  });

  const tagSummaries = computeTagSummaries(transactions);
  const annualReports = computeAnnualReports(transactions, customCategories, {
    includeYears: [todayIso.slice(0, 4)],
  });
  const merchantInsights = computeMerchantInsights(transactions);

  const allCategorySet = new Set<string>([
    ...CATEGORIES,
    ...customCategories.map((c) => c.name),
  ]);
  const allCategories = Array.from(allCategorySet);
  const expenseCategories = allCategories.filter((c) => c !== "Income" && c !== "Transfer");

  const scheduleRuns: ScheduleRunRecord[] = schedRes.rows.map((r) => {
    let parsedSummary: ScheduleRunSummary | null = null;
    if (r.summary && typeof r.summary === "string") {
      try {
        parsedSummary = JSON.parse(r.summary) as ScheduleRunSummary;
      } catch {
        parsedSummary = null;
      }
    }
    return {
      executionId: String(r.execution_id),
      scheduleName: String(r.schedule_name),
      status: String(r.status),
      ranAt: Number(r.ran_at),
      summary: parsedSummary,
    };
  });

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
    lastScheduledSyncAt: scheduleRuns[0]?.ranAt ?? null,
    scheduleRuns,
  };

  return {
    plaidStatus: getPlaidStatus(),
    systemStatus,
    hasDemoData: items.some((i) => i.isDemo),
    ...analytics,
    netWorthHistory,
    netWorthInsights,
    safeToSpend,
    futureForecast,
    plannedEvents,
    cashYield,
    emergencyRunway,
    needsWantsSavings,
    investmentInsights,
    creditHealth,
    cardTrackers,
    taxPrep,
    spendingAnomalies,
    fireProgress,
    sharedIous,
    items,
    accounts,
    manualAssets,
    holdings,
    investmentTransactions,
    rothSettings,
    liabilities,
    transactions,
    recurringExpenses: recurring.expenses,
    recurringIncome: recurring.income,
    upcomingBills: recurring.upcomingBills,
    monthlyRecurringTotal: recurring.monthlyRecurringTotal,
    annualRecurringTotal: recurring.annualRecurringTotal,
    priceHikes: recurring.priceHikes,
    budgets,
    allocationOverrides,
    rules,
    customCategories,
    allCategories,
    expenseCategories,
    goals,
    alerts,
    dismissedAlertIds,
    tagSummaries,
    annualReports,
    merchantInsights,
    notificationSettings,
  };
}
