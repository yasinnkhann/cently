import fs from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";

let clientInstance: Client | null = null;
let initializedPromise: Promise<void> | null = null;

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
      official_name TEXT,
      mask TEXT,
      type TEXT NOT NULL DEFAULT 'depository',
      subtype TEXT,
      current_balance REAL NOT NULL DEFAULT 0,
      available_balance REAL,
      limit_amount REAL,
      iso_currency_code TEXT NOT NULL DEFAULT 'USD',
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

    CREATE TABLE IF NOT EXISTS recurring_overrides (
      merchant_key TEXT PRIMARY KEY,
      status TEXT NOT NULL DEFAULT 'active',
      custom_name TEXT,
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
      color TEXT NOT NULL DEFAULT '#10b981',
      notes TEXT,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
  `);

  // Idempotent migration for existing databases created before budgets.rollover existed
  const budgetCols = await db.execute("PRAGMA table_info(budgets)");
  const hasRollover = budgetCols.rows.some((r) => String(r.name) === "rollover");
  if (!hasRollover) {
    await db.execute("ALTER TABLE budgets ADD COLUMN rollover INTEGER NOT NULL DEFAULT 0");
  }
}
