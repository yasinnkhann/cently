import type { Client } from "@libsql/client";
import { getLocalIsoDate } from "@/lib/format";
import { parseTagsJson } from "@/lib/analyticsCore";

export interface CentlyBackupPayload {
  version: 1;
  exportedAt: string;
  budgets: Array<{
    category: string;
    monthlyLimit: number;
    rollover: boolean;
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
    notes: string | null;
    createdAt: number;
    updatedAt: number;
  }>;
}

export interface RestoreBackupResult {
  budgets: number;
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
    iousRes,
  ] = await Promise.all([
    db.execute("SELECT category, monthly_limit, rollover, updated_at FROM budgets"),
    db.execute("SELECT id, pattern, category, is_transfer, created_at FROM category_rules"),
    db.execute("SELECT name, color, created_at FROM custom_categories"),
    db.execute("SELECT id, name, kind, subtype, balance, notes, updated_at FROM manual_assets"),
    db.execute(`
      SELECT id, merchant_key, name, category, direction, amount, cadence, next_due_date,
             account_name, cancel_url, status, notes, created_at, updated_at
      FROM manual_recurring
    `),
    db.execute(`
      SELECT merchant_key, status, custom_name, custom_amount, custom_cadence,
             custom_next_due_date, custom_category, acknowledged_hike_amount, updated_at
      FROM recurring_overrides
    `),
    db.execute(`
      SELECT id, name, type, target_amount, current_amount, monthly_contribution,
             target_date, linked_account_id, color, notes, created_at, updated_at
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
      SELECT it.id, it.account_id, a.name AS account_name, it.plaid_investment_transaction_id,
             it.date, it.name, it.ticker, it.type, it.subtype, it.quantity, it.price,
             it.amount, it.tax_year, it.source, it.created_at
      FROM investment_transactions it
      JOIN accounts a ON a.id = it.account_id
      ORDER BY it.date DESC
    `),
    db.execute(`
      SELECT s.id, s.transaction_id, t.plaid_transaction_id, t.date, t.normalized_merchant,
             t.amount, s.owed_amount, s.person_name, s.status, s.settled_tx_id,
             s.notes, s.created_at, s.updated_at
      FROM shared_ious s
      JOIN transactions t ON t.id = s.transaction_id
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
          priorContributionsBasis: Number(rothRow.prior_contributions_basis) || 0,
          expectedReturnPct: Number(rothRow.expected_return_pct) || 8,
          yearsToRetirement: Number(rothRow.years_to_retirement) || 25,
          updatedAt: Number(rothRow.updated_at),
        }
      : null,
    manualInvestmentTransactions,
    investmentTaxYearOverrides,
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

  for (const c of data.customCategories ?? []) {
    if (!c?.name || !c?.color) continue;
    await db.execute({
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
    await db.execute({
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

  for (const r of data.categoryRules ?? []) {
    if (!r?.id || !r?.pattern || !r?.category) continue;
    await db.execute({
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
    await db.execute({
      sql: `
        INSERT INTO manual_assets (id, name, kind, subtype, balance, notes, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          kind = excluded.kind,
          subtype = excluded.subtype,
          balance = excluded.balance,
          notes = excluded.notes,
          updated_at = excluded.updated_at
      `,
      args: [
        String(a.id),
        String(a.name),
        String(a.kind || "asset"),
        String(a.subtype || "other"),
        Number(a.balance) || 0,
        a.notes ?? null,
        Number(a.updatedAt) || now,
      ],
    });
    counts.manualAssets += 1;
  }

  for (const m of data.manualRecurring ?? []) {
    if (!m?.id || !m?.name || !m?.nextDueDate) continue;
    await db.execute({
      sql: `
        INSERT INTO manual_recurring (
          id, merchant_key, name, category, direction, amount, cadence, next_due_date,
          account_name, cancel_url, status, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          merchant_key = excluded.merchant_key,
          name = excluded.name,
          category = excluded.category,
          direction = excluded.direction,
          amount = excluded.amount,
          cadence = excluded.cadence,
          next_due_date = excluded.next_due_date,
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
    await db.execute({
      sql: `
        INSERT INTO recurring_overrides (
          merchant_key, status, custom_name, custom_amount, custom_cadence,
          custom_next_due_date, custom_category, acknowledged_hike_amount, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(merchant_key) DO UPDATE SET
          status = excluded.status,
          custom_name = excluded.custom_name,
          custom_amount = excluded.custom_amount,
          custom_cadence = excluded.custom_cadence,
          custom_next_due_date = excluded.custom_next_due_date,
          custom_category = excluded.custom_category,
          acknowledged_hike_amount = excluded.acknowledged_hike_amount,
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
        Number(o.updatedAt) || now,
      ],
    });
    counts.recurringOverrides += 1;
  }

  const accRows = await db.execute("SELECT id, plaid_account_id FROM accounts");
  const validAccIds = new Set(accRows.rows.map((r) => String(r.id)));
  const accByPlaidId = new Map<string, string>();
  for (const r of accRows.rows) {
    if (r.plaid_account_id) accByPlaidId.set(String(r.plaid_account_id), String(r.id));
  }

  for (const g of data.goals ?? []) {
    if (!g?.id || !g?.name) continue;
    const linkedAcc =
      g.linkedAccountId && validAccIds.has(g.linkedAccountId) ? g.linkedAccountId : null;
    await db.execute({
      sql: `
        INSERT INTO financial_goals (
          id, name, type, target_amount, current_amount, monthly_contribution,
          target_date, linked_account_id, color, notes, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          type = excluded.type,
          target_amount = excluded.target_amount,
          current_amount = excluded.current_amount,
          monthly_contribution = excluded.monthly_contribution,
          target_date = excluded.target_date,
          linked_account_id = COALESCE(excluded.linked_account_id, financial_goals.linked_account_id),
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
        String(g.color || "#10b981"),
        g.notes ?? null,
        Number(g.createdAt) || now,
        Number(g.updatedAt) || now,
      ],
    });
    counts.goals += 1;
  }

  for (const s of data.netWorthSnapshots ?? []) {
    if (!s?.date) continue;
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
    await db.execute({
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
        ns.webhookUrl ?? null,
        ns.emailTo ?? null,
        ns.notifyPriceHikes ? 1 : 0,
        ns.notifyBillsDue ? 1 : 0,
        ns.notifyOverBudget ? 1 : 0,
        ns.notifyLargeTx ? 1 : 0,
        Number(ns.largeTxThreshold) || 500,
        Number(ns.updatedAt) || now,
      ],
    });
  }

  // Restore manual / CSV ledger items first so overrides also apply if needed
  for (const mt of data.manualTransactions ?? []) {
    if (!mt?.id || !mt?.date || !mt?.name) continue;
    const itemKey = mt.source === "csv" ? "csv_imports_item" : "manual_item";
    const itemName = mt.source === "csv" ? "CSV Statements" : "Manual Accounts";
    const itemRowId = mt.source === "csv" ? "item_csv_imports" : "item_manual";
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO plaid_items (id, item_id, institution_name, access_token_enc, status, is_demo, created_at)
        VALUES (?, ?, ?, 'local', 'active', 0, ?)
      `,
      args: [itemRowId, itemKey, itemName, now],
    });

    const accId = mt.accountId || "acc_manual_default";
    await db.execute({
      sql: `
        INSERT OR IGNORE INTO accounts (id, item_id, name, type, current_balance, iso_currency_code, hidden, updated_at)
        VALUES (?, ?, ?, ?, 0, ?, 0, ?)
      `,
      args: [accId, itemRowId, mt.accountName || "Manual Cash", mt.accountType || "depository", mt.isoCurrencyCode || "USD", now],
    });

    const insRes = await db.execute({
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
    if (insRes.rowsAffected > 0) counts.manualTransactionsRestored += 1;
  }

  for (const ac of data.accountCustomizations ?? []) {
    const targetAccId = validAccIds.has(ac.id)
      ? ac.id
      : ac.plaidAccountId
        ? accByPlaidId.get(ac.plaidAccountId)
        : undefined;
    if (!targetAccId) continue;
    await db.execute({
      sql: "UPDATE accounts SET custom_name = ?, apy = ?, hidden = ?, updated_at = ? WHERE id = ?",
      args: [ac.customName ?? null, ac.apy ?? null, ac.hidden ? 1 : 0, now, targetAccId],
    });
    counts.accountsUpdated += 1;
  }

  // Restore transaction user overrides & splits by ID, plaid_transaction_id, or date+merchant+amount
  for (const ov of data.transactionOverrides ?? []) {
    let targetTxId: string | null = null;
    const byId = await db.execute({
      sql: "SELECT id FROM transactions WHERE id = ?",
      args: [ov.id],
    });
    if (byId.rows[0]) {
      targetTxId = String(byId.rows[0].id);
    } else if (ov.plaidTransactionId) {
      const byPlaid = await db.execute({
        sql: "SELECT id FROM transactions WHERE plaid_transaction_id = ?",
        args: [ov.plaidTransactionId],
      });
      if (byPlaid.rows[0]) targetTxId = String(byPlaid.rows[0].id);
    }

    if (!targetTxId) {
      const bySig = await db.execute({
        sql: `
          SELECT id FROM transactions
          WHERE date = ? AND normalized_merchant = ? AND ABS(amount - ?) < 0.01
          LIMIT 1
        `,
        args: [ov.date, ov.normalizedMerchant, Number(ov.amount)],
      });
      if (bySig.rows[0]) targetTxId = String(bySig.rows[0].id);
    }

    if (!targetTxId) continue;

    await db.execute({
      sql: `
        UPDATE transactions
        SET user_category = ?,
            offset_category = ?,
            tags = ?,
            notes = ?,
            is_transfer = ?,
            is_excluded = ?,
            updated_at = ?
        WHERE id = ?
      `,
      args: [
        ov.userCategory ?? null,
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
      await db.execute({
        sql: "DELETE FROM transaction_splits WHERE transaction_id = ?",
        args: [targetTxId],
      });
      for (const s of ov.splits) {
        await db.execute({
          sql: `
            INSERT INTO transaction_splits (id, transaction_id, category, amount, notes, created_at)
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
    await db.execute({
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
        Number(rs.priorContributionsBasis) || 0,
        Number(rs.expectedReturnPct) || 8,
        Number(rs.yearsToRetirement) || 25,
        Number(rs.updatedAt) || now,
      ],
    });
  }

  for (const ov of data.investmentTaxYearOverrides ?? []) {
    if (!ov?.plaidInvestmentTransactionId || !Number.isFinite(Number(ov.taxYear))) continue;
    await db.execute({
      sql: "UPDATE investment_transactions SET tax_year = ? WHERE plaid_investment_transaction_id = ?",
      args: [Math.round(Number(ov.taxYear)), String(ov.plaidInvestmentTransactionId)],
    });
  }

  for (const mit of data.manualInvestmentTransactions ?? []) {
    if (!mit?.id || !mit?.date || !mit?.name) continue;
    const accId = validAccIds.has(mit.accountId) ? mit.accountId : null;
    if (!accId) continue;
    await db.execute({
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
    const byId = await db.execute({
      sql: "SELECT id FROM transactions WHERE id = ?",
      args: [iou.transactionId],
    });
    if (byId.rows[0]) {
      targetTxId = String(byId.rows[0].id);
    } else if (iou.plaidTransactionId) {
      const byPlaid = await db.execute({
        sql: "SELECT id FROM transactions WHERE plaid_transaction_id = ?",
        args: [iou.plaidTransactionId],
      });
      if (byPlaid.rows[0]) targetTxId = String(byPlaid.rows[0].id);
    } else if (iou.date && iou.normalizedMerchant) {
      const bySig = await db.execute({
        sql: `
          SELECT id FROM transactions
          WHERE date = ? AND normalized_merchant = ? AND ABS(amount - ?) < 0.01
          LIMIT 1
        `,
        args: [iou.date, iou.normalizedMerchant, Number(iou.amount)],
      });
      if (bySig.rows[0]) targetTxId = String(bySig.rows[0].id);
    }
    if (!targetTxId) continue;

    let validSettledId: string | null = null;
    if (iou.settledTxId) {
      const sCheck = await db.execute({
        sql: "SELECT id FROM transactions WHERE id = ?",
        args: [iou.settledTxId],
      });
      if (sCheck.rows[0]) validSettledId = String(sCheck.rows[0].id);
    }

    await db.execute({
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

  return counts;
}
