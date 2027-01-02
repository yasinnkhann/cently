import fs from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";

let clientInstance: Client | null = null;
let initializedPromise: Promise<void> | null = null;

export function getStorageMode(): "cloud" | "local" | "ephemeral" {
  if (process.env.DATABASE_URL?.trim()) return "cloud";
  if (process.env.VERCEL) return "ephemeral";
  return "local";
}

function resolveDatabaseConfig(): { url: string; authToken?: string } {
  const envUrl = process.env.DATABASE_URL?.trim();
  if (envUrl) {
    return {
      url: envUrl,
      authToken: process.env.DATABASE_AUTH_TOKEN?.trim() || undefined,
    };
  }

  // On Vercel / serverless without remote DATABASE_URL, use /tmp to prevent read-only filesystem crash
  const baseDir = process.env.VERCEL ? "/tmp" : process.cwd();
  const dataDir = path.join(baseDir, ".cently-data");

  try {
    fs.mkdirSync(dataDir, { recursive: true });
  } catch {
    // Ignore read-only filesystem errors in build environments
  }

  return {
    url: `file:${path.join(dataDir, "cently.db")}`,
  };
}

export function resetDbForTests(customClient?: Client): void {
  clientInstance = customClient ?? null;
  initializedPromise = null;
}

export async function getDb(): Promise<Client> {
  if (!clientInstance) {
    const cfg = resolveDatabaseConfig();
    clientInstance = createClient(cfg);
  }
  if (!initializedPromise) {
    initializedPromise = initSchema(clientInstance).catch((err) => {
      initializedPromise = null;
      throw err;
    });
  }
  await initializedPromise;
  return clientInstance;
}

async function initSchema(db: Client): Promise<void> {
  await db.executeMultiple(`
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS plaid_items (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL UNIQUE,
      institution_id TEXT,
      institution_name TEXT NOT NULL,
      access_token_enc TEXT NOT NULL,
      cursor TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      error_message TEXT,
      is_demo INTEGER NOT NULL DEFAULT 0,
      last_synced_at INTEGER,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY,
      item_id TEXT NOT NULL REFERENCES plaid_items(id) ON DELETE CASCADE,
      plaid_account_id TEXT UNIQUE,
      name TEXT NOT NULL,
      custom_name TEXT,
      official_name TEXT,
      mask TEXT,
      type TEXT NOT NULL DEFAULT 'depository',
      subtype TEXT,
      current_balance REAL NOT NULL DEFAULT 0,
      available_balance REAL,
      limit_amount REAL,
      iso_currency_code TEXT NOT NULL DEFAULT 'USD',
      apy REAL,
      hidden INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transactions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      plaid_transaction_id TEXT UNIQUE,
      date TEXT NOT NULL,
      authorized_date TEXT,
      name TEXT NOT NULL,
      merchant_name TEXT,
      normalized_merchant TEXT NOT NULL,
      amount REAL NOT NULL,
      iso_currency_code TEXT NOT NULL DEFAULT 'USD',
      category TEXT NOT NULL DEFAULT 'Other',
      plaid_primary_category TEXT,
      plaid_detailed_category TEXT,
      pending INTEGER NOT NULL DEFAULT 0,
      is_transfer INTEGER NOT NULL DEFAULT 0,
      is_excluded INTEGER NOT NULL DEFAULT 0,
      user_category TEXT,
      notes TEXT,
      source TEXT NOT NULL DEFAULT 'plaid',
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_tx_date ON transactions(date DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_account ON transactions(account_id);
    CREATE INDEX IF NOT EXISTS idx_tx_merchant ON transactions(normalized_merchant);
    CREATE INDEX IF NOT EXISTS idx_tx_active_date ON transactions(is_transfer, is_excluded, date DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_category_date ON transactions(category, date DESC);
    CREATE INDEX IF NOT EXISTS idx_tx_user_category_date ON transactions(user_category, date DESC);

    CREATE TABLE IF NOT EXISTS category_rules (
      id TEXT PRIMARY KEY,
      pattern TEXT NOT NULL UNIQUE,
      category TEXT NOT NULL,
      is_transfer INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS budgets (
      category TEXT PRIMARY KEY,
      monthly_limit REAL NOT NULL,
      rollover INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS allocation_overrides (
      scope TEXT NOT NULL,
      target_key TEXT NOT NULL,
      display_label TEXT,
      bucket TEXT NOT NULL,
      updated_at INTEGER NOT NULL,
      PRIMARY KEY (scope, target_key)
    );

    CREATE TABLE IF NOT EXISTS recurring_overrides (
      merchant_key TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'active',
      custom_name TEXT,
      custom_amount REAL,
      custom_cadence TEXT,
      custom_next_due_date TEXT,
      custom_category TEXT,
      acknowledged_hike_amount REAL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS custom_categories (
      name TEXT PRIMARY KEY,
      color TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS transaction_splits (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL REFERENCES transactions(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      amount REAL NOT NULL,
      notes TEXT,
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_splits_tx ON transaction_splits(transaction_id);

    CREATE TABLE IF NOT EXISTS manual_assets (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'asset',
      subtype TEXT NOT NULL DEFAULT 'other',
      balance REAL NOT NULL DEFAULT 0,
      payment_match TEXT,
      balance_as_of_date TEXT,
      notes TEXT,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS net_worth_snapshots (
      date TEXT PRIMARY KEY,
      liquid_cash REAL NOT NULL DEFAULT 0,
      investments REAL NOT NULL DEFAULT 0,
      manual_assets REAL NOT NULL DEFAULT 0,
      credit_debt REAL NOT NULL DEFAULT 0,
      loans REAL NOT NULL DEFAULT 0,
      manual_liabilities REAL NOT NULL DEFAULT 0,
      total_assets REAL NOT NULL DEFAULT 0,
      total_liabilities REAL NOT NULL DEFAULT 0,
      net_worth REAL NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS manual_recurring (
      id TEXT PRIMARY KEY,
      merchant_key TEXT NOT NULL,
      name TEXT NOT NULL,
      category TEXT NOT NULL,
      direction TEXT NOT NULL DEFAULT 'expense',
      amount REAL NOT NULL,
      cadence TEXT NOT NULL DEFAULT 'monthly',
      next_due_date TEXT NOT NULL,
      account_name TEXT NOT NULL DEFAULT 'Manual',
      cancel_url TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS financial_goals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      type TEXT NOT NULL DEFAULT 'savings',
      target_amount REAL NOT NULL,
      current_amount REAL NOT NULL DEFAULT 0,
      monthly_contribution REAL NOT NULL DEFAULT 0,
      target_date TEXT,
      linked_account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      linked_manual_asset_id TEXT REFERENCES manual_assets(id) ON DELETE SET NULL,
      color TEXT NOT NULL DEFAULT '#10b981',
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS investment_holdings (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      security_id TEXT NOT NULL,
      ticker TEXT,
      name TEXT NOT NULL,
      type TEXT,
      quantity REAL NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0,
      value REAL NOT NULL DEFAULT 0,
      cost_basis REAL,
      iso_currency_code TEXT NOT NULL DEFAULT 'USD',
      updated_at INTEGER NOT NULL,
      UNIQUE(account_id, security_id)
    );

    CREATE TABLE IF NOT EXISTS account_liabilities (
      account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
      kind TEXT NOT NULL DEFAULT 'credit',
      apr REAL,
      minimum_payment REAL,
      next_due_date TEXT,
      last_statement_balance REAL,
      origination_principal REAL,
      user_overridden INTEGER NOT NULL DEFAULT 0,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS schedule_runs (
      execution_id TEXT PRIMARY KEY,
      schedule_name TEXT NOT NULL,
      status TEXT NOT NULL,
      summary TEXT,
      ran_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS notification_settings (
      id TEXT PRIMARY KEY,
      webhook_url TEXT,
      email_to TEXT,
      notify_price_hikes INTEGER NOT NULL DEFAULT 1,
      notify_bills_due INTEGER NOT NULL DEFAULT 1,
      notify_over_budget INTEGER NOT NULL DEFAULT 1,
      notify_large_tx INTEGER NOT NULL DEFAULT 1,
      large_tx_threshold REAL NOT NULL DEFAULT 500,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS investment_transactions (
      id TEXT PRIMARY KEY,
      account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
      plaid_investment_transaction_id TEXT UNIQUE,
      security_id TEXT,
      ticker TEXT,
      name TEXT NOT NULL,
      date TEXT NOT NULL,
      type TEXT NOT NULL,
      subtype TEXT,
      quantity REAL NOT NULL DEFAULT 0,
      price REAL NOT NULL DEFAULT 0,
      amount REAL NOT NULL DEFAULT 0,
      fees REAL,
      iso_currency_code TEXT NOT NULL DEFAULT 'USD',
      tax_year INTEGER,
      source TEXT NOT NULL DEFAULT 'plaid',
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_inv_tx_account_date
      ON investment_transactions(account_id, date DESC);

    CREATE TABLE IF NOT EXISTS roth_settings (
      id TEXT PRIMARY KEY,
      is_catch_up_50 INTEGER NOT NULL DEFAULT 0,
      prior_contributions_basis REAL NOT NULL DEFAULT 0,
      expected_return_pct REAL NOT NULL DEFAULT 8,
      years_to_retirement INTEGER NOT NULL DEFAULT 25,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS shared_ious (
      id TEXT PRIMARY KEY,
      transaction_id TEXT NOT NULL UNIQUE REFERENCES transactions(id) ON DELETE CASCADE,
      owed_amount REAL NOT NULL,
      person_name TEXT,
      status TEXT NOT NULL DEFAULT 'open',
      settled_tx_id TEXT REFERENCES transactions(id) ON DELETE SET NULL,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_ious_status ON shared_ious(status);

    CREATE TABLE IF NOT EXISTS planned_events (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'expense',
      cadence TEXT NOT NULL DEFAULT 'one_time',
      amount REAL NOT NULL,
      effective_date TEXT NOT NULL,
      end_date TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS card_trackers (
      id TEXT PRIMARY KEY,
      account_id TEXT REFERENCES accounts(id) ON DELETE SET NULL,
      card_name TEXT NOT NULL,
      issuer TEXT,
      mask TEXT,
      status TEXT NOT NULL DEFAULT 'active',
      opened_date TEXT,
      canceled_date TEXT,
      bonus_received_date TEXT,
      renewal_date TEXT,
      annual_fee REAL NOT NULL DEFAULT 0,
      bonus_spend_target REAL,
      bonus_window_months INTEGER,
      bonus_deadline TEXT,
      bonus_manual_spend REAL NOT NULL DEFAULT 0,
      bonus_label TEXT,
      bonus_value REAL,
      bonus_earned INTEGER NOT NULL DEFAULT 0,
      inactivity_threshold_days INTEGER NOT NULL DEFAULT 90,
      mute_inactivity_alert INTEGER NOT NULL DEFAULT 0,
      perks_json TEXT,
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS dismissed_alerts (
      alert_id TEXT PRIMARY KEY,
      dismissed_at INTEGER NOT NULL
    );
  `);

  // Idempotent column migrations for existing SQLite/Turso databases
  const budgetCols = await db.execute("PRAGMA table_info(budgets)");
  if (!budgetCols.rows.some((r) => String(r.name) === "rollover")) {
    await db.execute("ALTER TABLE budgets ADD COLUMN rollover INTEGER NOT NULL DEFAULT 0");
  }

  const txCols = await db.execute("PRAGMA table_info(transactions)");
  if (!txCols.rows.some((r) => String(r.name) === "offset_category")) {
    await db.execute("ALTER TABLE transactions ADD COLUMN offset_category TEXT");
  }
  if (!txCols.rows.some((r) => String(r.name) === "tags")) {
    await db.execute("ALTER TABLE transactions ADD COLUMN tags TEXT");
  }

  const accCols = await db.execute("PRAGMA table_info(accounts)");
  if (!accCols.rows.some((r) => String(r.name) === "custom_name")) {
    await db.execute("ALTER TABLE accounts ADD COLUMN custom_name TEXT");
  }
  if (!accCols.rows.some((r) => String(r.name) === "apy")) {
    await db.execute("ALTER TABLE accounts ADD COLUMN apy REAL");
  }

  const recOverrideCols = await db.execute("PRAGMA table_info(recurring_overrides)");
  if (!recOverrideCols.rows.some((r) => String(r.name) === "custom_amount")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN custom_amount REAL");
  }
  if (!recOverrideCols.rows.some((r) => String(r.name) === "custom_cadence")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN custom_cadence TEXT");
  }
  if (!recOverrideCols.rows.some((r) => String(r.name) === "custom_next_due_date")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN custom_next_due_date TEXT");
  }
  if (!recOverrideCols.rows.some((r) => String(r.name) === "custom_category")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN custom_category TEXT");
  }
  if (!recOverrideCols.rows.some((r) => String(r.name) === "acknowledged_hike_amount")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN acknowledged_hike_amount REAL");
  }
  if (!recOverrideCols.rows.some((r) => String(r.name) === "end_date")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN end_date TEXT");
  }
  if (!recOverrideCols.rows.some((r) => String(r.name) === "payments_remaining")) {
    await db.execute("ALTER TABLE recurring_overrides ADD COLUMN payments_remaining INTEGER");
  }

  const manualRecCols = await db.execute("PRAGMA table_info(manual_recurring)");
  if (!manualRecCols.rows.some((r) => String(r.name) === "end_date")) {
    await db.execute("ALTER TABLE manual_recurring ADD COLUMN end_date TEXT");
  }
  if (!manualRecCols.rows.some((r) => String(r.name) === "payments_remaining")) {
    await db.execute("ALTER TABLE manual_recurring ADD COLUMN payments_remaining INTEGER");
  }

  const liabCols = await db.execute("PRAGMA table_info(account_liabilities)");
  if (!liabCols.rows.some((r) => String(r.name) === "user_overridden")) {
    await db.execute("ALTER TABLE account_liabilities ADD COLUMN user_overridden INTEGER NOT NULL DEFAULT 0");
  }

  const manualAssetCols = await db.execute("PRAGMA table_info(manual_assets)");
  if (!manualAssetCols.rows.some((r) => String(r.name) === "payment_match")) {
    await db.execute("ALTER TABLE manual_assets ADD COLUMN payment_match TEXT");
  }
  if (!manualAssetCols.rows.some((r) => String(r.name) === "balance_as_of_date")) {
    await db.execute("ALTER TABLE manual_assets ADD COLUMN balance_as_of_date TEXT");
  }

  const goalCols = await db.execute("PRAGMA table_info(financial_goals)");
  if (!goalCols.rows.some((r) => String(r.name) === "linked_manual_asset_id")) {
    await db.execute(
      "ALTER TABLE financial_goals ADD COLUMN linked_manual_asset_id TEXT REFERENCES manual_assets(id) ON DELETE SET NULL"
    );
  }
}
