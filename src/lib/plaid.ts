import crypto from "node:crypto";
import {
  Configuration,
  CountryCode,
  PlaidApi,
  PlaidEnvironments,
  Products,
  type AccountBase,
  type RemovedTransaction,
  type Transaction,
} from "plaid";
import { getDb } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { getLocalIsoDate } from "@/lib/format";
import {
  categorizeTransaction,
  isLikelyTrueIncomeDescriptor,
  normalizeMerchant,
} from "@/lib/categorizer";
import {
  isConsumerP2PText,
  matchSameMerchantRefundCategory,
  type ExpenseMatchCandidate,
} from "@/lib/refundMatcher";
import type { CategoryName, CategoryRule, PlaidStatusInfo } from "@/types/finance";

export function getPlaidEnv(): "sandbox" | "production" {
  const raw = (process.env.PLAID_ENV ?? "sandbox").trim().toLowerCase();
  return raw === "production" ? "production" : "sandbox";
}

/**
 * Returns the environment-specific secret:
 * - When PLAID_ENV=production: PLAID_PRODUCTION_SECRET (or PLAID_SECRET fallback)
 * - When PLAID_ENV=sandbox:    PLAID_SANDBOX_SECRET (or PLAID_SECRET fallback)
 */
export function getPlaidSecret(env: "sandbox" | "production" = getPlaidEnv()): string | undefined {
  if (env === "production") {
    return (
      process.env.PLAID_PRODUCTION_SECRET?.trim() ||
      process.env.PLAID_SECRET?.trim() ||
      undefined
    );
  }
  return (
    process.env.PLAID_SANDBOX_SECRET?.trim() ||
    process.env.PLAID_SECRET?.trim() ||
    undefined
  );
}

export function isPlaidConfigured(): boolean {
  const env = getPlaidEnv();
  const clientId = process.env.PLAID_CLIENT_ID?.trim();
  const secret = getPlaidSecret(env);
  return Boolean(clientId && secret);
}

export function getPlaidWebhookUrl(): string | undefined {
  const explicit = process.env.PLAID_WEBHOOK_URL?.trim();
  if (explicit && explicit.startsWith("https://")) return explicit;

  const redirectUri = process.env.PLAID_REDIRECT_URI?.trim();
  if (redirectUri && redirectUri.startsWith("https://")) {
    try {
      return `${new URL(redirectUri).origin}/api/plaid/webhook`;
    } catch {
      // Ignore malformed URI
    }
  }

  const prodHost = process.env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
  if (prodHost) {
    return `https://${prodHost}/api/plaid/webhook`;
  }

  return undefined;
}

export function getPlaidStatus(): PlaidStatusInfo {
  return {
    configured: isPlaidConfigured(),
    env: getPlaidEnv(),
    hasRedirectUri: Boolean(process.env.PLAID_REDIRECT_URI?.trim()),
  };
}

let plaidClientCache: { env: string; clientId: string; secret: string; client: PlaidApi } | null = null;

export function getPlaidClient(): PlaidApi {
  const clientId = process.env.PLAID_CLIENT_ID?.trim();
  const env = getPlaidEnv();
  const secret = getPlaidSecret(env);

  if (!clientId || !secret) {
    const varName = env === "production" ? "PLAID_PRODUCTION_SECRET" : "PLAID_SANDBOX_SECRET";
    throw new Error(
      `Plaid is not configured for ${env} mode. Set PLAID_CLIENT_ID and ${varName} (or PLAID_SECRET) in your .env.local file.`
    );
  }

  if (
    plaidClientCache &&
    plaidClientCache.env === env &&
    plaidClientCache.clientId === clientId &&
    plaidClientCache.secret === secret
  ) {
    return plaidClientCache.client;
  }

  const basePath =
    env === "production" ? PlaidEnvironments.production : PlaidEnvironments.sandbox;

  const configuration = new Configuration({
    basePath,
    baseOptions: {
      headers: {
        "PLAID-CLIENT-ID": clientId,
        "PLAID-SECRET": secret,
      },
    },
  });

  const client = new PlaidApi(configuration);
  plaidClientCache = { env, clientId, secret, client };
  return client;
}

export async function createPlaidLinkToken(options?: {
  accessToken?: string;
}): Promise<{ linkToken: string; expiration: string }> {
  const client = getPlaidClient();
  const env = getPlaidEnv();
  let redirectUri = process.env.PLAID_REDIRECT_URI?.trim() || undefined;

  // Plaid Production strictly requires https:// for redirect_uri.
  if (redirectUri && env === "production" && !redirectUri.startsWith("https://")) {
    redirectUri = undefined;
  }

  const webhookUrl = getPlaidWebhookUrl();

  const response = await client.linkTokenCreate({
    user: { client_user_id: "cently-owner" },
    client_name: "Cently",
    products: options?.accessToken ? undefined : [Products.Transactions],
    optional_products: options?.accessToken
      ? undefined
      : [Products.Investments, Products.Liabilities],
    country_codes: [CountryCode.Us],
    language: "en",
    access_token: options?.accessToken,
    redirect_uri: redirectUri,
    webhook: webhookUrl,
    ...(options?.accessToken
      ? {
          update: {
            account_selection_enabled: true,
            reauthorization_enabled: true,
          },
        }
      : {
          transactions: {
            days_requested: 730, // Pull up to 24 months of history on first connect
          },
        }),
  });

  return {
    linkToken: response.data.link_token,
    expiration: response.data.expiration,
  };
}

function mapAccountType(type: string): "depository" | "credit" | "loan" | "investment" | "other" {
  switch (type) {
    case "depository":
    case "credit":
    case "loan":
    case "investment":
      return type;
    default:
      return "other";
  }
}

export async function execBatchChunked(
  db: Awaited<ReturnType<typeof getDb>>,
  statements: Array<{ sql: string; args: Array<string | number | null> }>,
  chunkSize = 100
): Promise<void> {
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize), "write");
  }
}

async function queryRowsInChunks(
  db: Awaited<ReturnType<typeof getDb>>,
  values: string[],
  buildSql: (placeholders: string) => string,
  chunkSize = 200
) {
  const unique = Array.from(new Set(values.filter(Boolean)));
  const rows: Awaited<ReturnType<typeof db.execute>>["rows"] = [];
  for (let i = 0; i < unique.length; i += chunkSize) {
    const chunk = unique.slice(i, i + chunkSize);
    const placeholders = chunk.map(() => "?").join(", ");
    const res = await db.execute({ sql: buildSql(placeholders), args: chunk });
    rows.push(...res.rows);
  }
  return rows;
}

async function upsertPlaidAccounts(internalItemId: string, plaidAccounts: AccountBase[]): Promise<Map<string, string>> {
  const db = await getDb();
  const now = Date.now();
  const accountIdMap = new Map<string, string>(); // plaid_account_id -> internal account id

  const existingRows = await queryRowsInChunks(
    db,
    plaidAccounts.map((a) => a.account_id),
    (placeholders) => `SELECT id, plaid_account_id FROM accounts WHERE plaid_account_id IN (${placeholders})`
  );
  const existingIdMap = new Map<string, string>();
  for (const r of existingRows) {
    existingIdMap.set(String(r.plaid_account_id), String(r.id));
  }

  const stmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
  for (const acc of plaidAccounts) {
    const internalId =
      existingIdMap.get(acc.account_id) ?? `acc_${crypto.randomUUID().slice(0, 12)}`;

    accountIdMap.set(acc.account_id, internalId);

    const currentBalance = acc.balances.current ?? acc.balances.available ?? 0;
    const availableBalance = acc.balances.available ?? null;
    const limitAmount = acc.balances.limit ?? null;
    const currency = acc.balances.iso_currency_code ?? acc.balances.unofficial_currency_code ?? "USD";

    stmts.push({
      sql: `
        INSERT INTO accounts (
          id, item_id, plaid_account_id, name, official_name, mask,
          type, subtype, current_balance, available_balance, limit_amount,
          iso_currency_code, hidden, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
        ON CONFLICT(plaid_account_id) DO UPDATE SET
          name = excluded.name,
          official_name = excluded.official_name,
          mask = excluded.mask,
          type = excluded.type,
          subtype = excluded.subtype,
          current_balance = excluded.current_balance,
          available_balance = excluded.available_balance,
          limit_amount = excluded.limit_amount,
          iso_currency_code = excluded.iso_currency_code,
          updated_at = excluded.updated_at
      `,
      args: [
        internalId,
        internalItemId,
        acc.account_id,
        acc.name,
        acc.official_name ?? null,
        acc.mask ?? null,
        mapAccountType(acc.type),
        acc.subtype ?? null,
        currentBalance,
        availableBalance,
        limitAmount,
        currency,
        now,
      ],
    });
  }

  await execBatchChunked(db, stmts);
  return accountIdMap;
}

async function loadCategoryRules(): Promise<CategoryRule[]> {
  const db = await getDb();
  const res = await db.execute(
    "SELECT id, pattern, category, is_transfer, created_at FROM category_rules ORDER BY created_at DESC"
  );
  return res.rows.map((r) => ({
    id: String(r.id),
    pattern: String(r.pattern),
    category: String(r.category) as CategoryName,
    isTransfer: Number(r.is_transfer) === 1,
    createdAt: Number(r.created_at),
  }));
}

const REAUTH_ERROR_CODES = new Set([
  "ITEM_LOGIN_REQUIRED",
  "PENDING_EXPIRATION",
  "USER_PERMISSION_REVOKED",
  "INVALID_ACCESS_TOKEN",
  "ITEM_LOCKED",
]);

const EXPECTED_OPTIONAL_PRODUCT_ERRORS = new Set([
  "PRODUCTS_NOT_SUPPORTED",
  "PRODUCT_NOT_READY",
  "INVALID_PRODUCT",
  "NO_INVESTMENT_ACCOUNTS",
  "NO_LIABILITY_ACCOUNTS",
  "ADDITIONAL_CONSENT_REQUIRED",
]);

function extractPlaidErrorCode(err: unknown): string | undefined {
  return (err as { response?: { data?: { error_code?: string } } })?.response?.data?.error_code;
}

export interface SyncItemResult {
  itemId: string;
  institutionName: string;
  added: number;
  modified: number;
  removed: number;
  accountsUpdated: number;
}

/**
 * Runs a full account balance refresh + cursor-based `/transactions/sync` for one connected Plaid item.
 */
export async function syncPlaidItem(internalItemId: string): Promise<SyncItemResult> {
  const db = await getDb();
  const itemRes = await db.execute({
    sql: "SELECT id, item_id, institution_name, access_token_enc, cursor, is_demo FROM plaid_items WHERE id = ?",
    args: [internalItemId],
  });

  if (itemRes.rows.length === 0) {
    throw new Error("Connected bank item not found.");
  }

  const row = itemRes.rows[0];
  const tokenMarker = String(row.access_token_enc);
  const rawItemId = String(row.item_id);
  if (
    Number(row.is_demo) === 1 ||
    tokenMarker === "manual" ||
    tokenMarker === "local" ||
    rawItemId === "manual_item" ||
    rawItemId === "csv_imports_item"
  ) {
    return {
      itemId: internalItemId,
      institutionName: String(row.institution_name),
      added: 0,
      modified: 0,
      removed: 0,
      accountsUpdated: 0,
    };
  }

  const accessToken = decryptSecret(tokenMarker);
  const initialCursor = row.cursor ? String(row.cursor) : null;
  const institutionName = String(row.institution_name);
  const client = getPlaidClient();

  try {
    // 1. Refresh accounts & live balances
    const accountsRes = await client.accountsGet({ access_token: accessToken });
    const returnedSummary = accountsRes.data.accounts
      .map((a) => `${a.type}/${a.subtype ?? "-"}:${a.mask ?? "nomask"}`)
      .join(", ");
    console.info(
      `[plaid] accountsGet ${institutionName}: ${accountsRes.data.accounts.length} account(s) [${returnedSummary}]`
    );
    const accountIdMap = await upsertPlaidAccounts(internalItemId, accountsRes.data.accounts);

    // 2. Pull incremental transaction updates using cursor pagination (with mutation retry)
    let cursor = initialCursor;
    let added: Transaction[] = [];
    let modified: Transaction[] = [];
    let removed: RemovedTransaction[] = [];

    for (let attempt = 1; attempt <= 3; attempt++) {
      cursor = initialCursor;
      added = [];
      modified = [];
      removed = [];
      let hasMore = true;
      try {
        while (hasMore) {
          const syncRes = await client.transactionsSync({
            access_token: accessToken,
            cursor: cursor ?? undefined,
            count: 500,
          });
          const data = syncRes.data;
          added.push(...data.added);
          modified.push(...data.modified);
          removed.push(...data.removed);
          cursor = data.next_cursor;
          hasMore = data.has_more;
        }
        break;
      } catch (syncErr) {
        if (extractPlaidErrorCode(syncErr) === "TRANSACTIONS_SYNC_MUTATION_DURING_PAGINATION" && attempt < 3) {
          continue;
        }
        throw syncErr;
      }
    }

    const rules = await loadCategoryRules();
    const cutoffDt = new Date(`${getLocalIsoDate()}T12:00:00Z`);
    cutoffDt.setUTCDate(cutoffDt.getUTCDate() - 90);
    const refundCutoffDate = cutoffDt.toISOString().slice(0, 10);

    const expRes = await db.execute({
      sql: `
        SELECT id, date, merchant_name, name, normalized_merchant, amount, category, user_category, is_transfer, is_excluded
        FROM transactions
        WHERE amount > 0 AND is_transfer = 0 AND is_excluded = 0 AND date >= ?
        ORDER BY date DESC
      `,
      args: [refundCutoffDate],
    });
    const recentExpenses: ExpenseMatchCandidate[] = expRes.rows.map((r) => ({
      id: String(r.id),
      date: String(r.date),
      merchantName: r.merchant_name ? String(r.merchant_name) : null,
      name: String(r.name),
      normalizedMerchant: String(r.normalized_merchant),
      amount: Number(r.amount),
      category: String(r.category) as CategoryName,
      userCategory: r.user_category ? (String(r.user_category) as CategoryName) : null,
      isTransfer: Number(r.is_transfer) === 1,
      isExcluded: Number(r.is_excluded) === 1,
    }));

    // Pre-index positive non-transfer transactions from this batch so refunds appearing
    // before their purchase in `added`/`modified` still match the same-batch expense.
    for (const tx of [...added, ...modified]) {
      if (tx.amount <= 0) continue;
      const internalAccountId = accountIdMap.get(tx.account_id);
      if (!internalAccountId) continue;
      const merchant = normalizeMerchant(tx.name, tx.merchant_name);
      const catResult = categorizeTransaction({
        name: tx.name,
        merchantName: tx.merchant_name,
        amount: tx.amount,
        plaidPrimary: tx.personal_finance_category?.primary ?? null,
        plaidDetailed: tx.personal_finance_category?.detailed ?? null,
        rules,
      });
      if (catResult.isTransfer) continue;
      const txInternalId = `tx_${crypto.createHash("sha256").update(tx.transaction_id).digest("hex").slice(0, 16)}`;
      recentExpenses.push({
        id: txInternalId,
        date: tx.date,
        merchantName: tx.merchant_name || merchant.display,
        name: tx.name,
        normalizedMerchant: merchant.key,
        amount: tx.amount,
        category: catResult.category,
        userCategory: null,
        isTransfer: false,
        isExcluded: false,
      });
    }

    const now = Date.now();
    const allChangedTxs = [...added, ...modified];

    // Preload any pending rows referenced by posted transactions so metadata & split/IOU
    // migrations preserve user edits without N+1 queries.
    const pendingIdsToLookup = allChangedTxs
      .map((tx) => tx.pending_transaction_id)
      .filter((id): id is string => Boolean(id));
    const pendingRowMap = new Map<
      string,
      {
        id: string;
        category: string;
        user_category: string | null;
        offset_category: string | null;
        tags: string | null;
        notes: string | null;
        is_transfer: number;
        is_excluded: number;
      }
    >();
    if (pendingIdsToLookup.length > 0) {
      const pendingRows = await queryRowsInChunks(
        db,
        pendingIdsToLookup,
        (placeholders) => `
          SELECT id, plaid_transaction_id, category, user_category, offset_category, tags, notes, is_transfer, is_excluded
          FROM transactions
          WHERE plaid_transaction_id IN (${placeholders})
        `
      );
      for (const r of pendingRows) {
        pendingRowMap.set(String(r.plaid_transaction_id), {
          id: String(r.id),
          category: String(r.category),
          user_category: r.user_category ? String(r.user_category) : null,
          offset_category: r.offset_category ? String(r.offset_category) : null,
          tags: r.tags ? String(r.tags) : null,
          notes: r.notes ? String(r.notes) : null,
          is_transfer: Number(r.is_transfer) === 1 ? 1 : 0,
          is_excluded: Number(r.is_excluded) === 1 ? 1 : 0,
        });
      }
    }

    const postedIdsNeedingLookup = allChangedTxs
      .filter((tx) => tx.pending_transaction_id && pendingRowMap.has(tx.pending_transaction_id))
      .map((tx) => tx.transaction_id);
    const existingPostedIdMap = new Map<string, string>();
    if (postedIdsNeedingLookup.length > 0) {
      const postedRows = await queryRowsInChunks(
        db,
        postedIdsNeedingLookup,
        (placeholders) =>
          `SELECT id, plaid_transaction_id FROM transactions WHERE plaid_transaction_id IN (${placeholders})`
      );
      for (const r of postedRows) {
        existingPostedIdMap.set(String(r.plaid_transaction_id), String(r.id));
      }
    }

    const txUpsertStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
    const migrationStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];

    for (const tx of allChangedTxs) {
      const internalAccountId = accountIdMap.get(tx.account_id);
      if (!internalAccountId) continue;

      const merchant = normalizeMerchant(tx.name, tx.merchant_name);
      const pfcPrimary = tx.personal_finance_category?.primary ?? null;
      const pfcDetailed = tx.personal_finance_category?.detailed ?? null;
      const text = `${tx.merchant_name ?? ""} ${tx.name}`.trim();

      const catResult = categorizeTransaction({
        name: tx.name,
        merchantName: tx.merchant_name,
        amount: tx.amount,
        plaidPrimary: pfcPrimary,
        plaidDetailed: pfcDetailed,
        rules,
      });

      const txInternalId = `tx_${crypto.createHash("sha256").update(tx.transaction_id).digest("hex").slice(0, 16)}`;

      let autoOffsetCategory: CategoryName | null = null;
      if (tx.amount < 0 && !catResult.isTransfer) {
        autoOffsetCategory = catResult.suggestedOffsetCategory ?? null;
        if (
          !autoOffsetCategory &&
          (pfcPrimary ?? "").toUpperCase() !== "INCOME" &&
          !isLikelyTrueIncomeDescriptor(text) &&
          !isConsumerP2PText(text)
        ) {
          autoOffsetCategory = matchSameMerchantRefundCategory(
            { normalizedMerchant: merchant.key, date: tx.date, amount: tx.amount },
            recentExpenses
          );
        }
      }

      // Preserve user metadata (category override, offset, tags, notes, splits, IOUs)
      // when Plaid transitions a pending transaction to a new posted transaction_id.
      let inheritedUserCategory: string | null = null;
      let inheritedOffsetCategory: string | null = autoOffsetCategory;
      let inheritedTags: string | null = null;
      let inheritedNotes: string | null = null;
      let inheritedIsTransfer: number = catResult.isTransfer ? 1 : 0;
      let inheritedIsExcluded = 0;
      let inheritedCategory: string = catResult.category;
      let pendingRowIdToMigrate: string | null = null;

      if (tx.pending_transaction_id) {
        const pendingRow = pendingRowMap.get(tx.pending_transaction_id);
        if (pendingRow) {
          pendingRowIdToMigrate = pendingRow.id;
          if (pendingRow.user_category) {
            inheritedUserCategory = pendingRow.user_category;
            inheritedCategory = pendingRow.user_category;
            inheritedIsTransfer = pendingRow.is_transfer;
          }
          if (pendingRow.offset_category) {
            inheritedOffsetCategory = pendingRow.offset_category;
          }
          if (pendingRow.tags) {
            inheritedTags = pendingRow.tags;
          }
          if (pendingRow.notes) {
            inheritedNotes = pendingRow.notes;
          }
          if (pendingRow.is_excluded === 1) {
            inheritedIsExcluded = 1;
          }
        }
      }

      txUpsertStmts.push({
        sql: `
          INSERT INTO transactions (
            id, account_id, plaid_transaction_id, date, authorized_date,
            name, merchant_name, normalized_merchant, amount, iso_currency_code,
            category, plaid_primary_category, plaid_detailed_category,
            pending, is_transfer, is_excluded, user_category, offset_category, tags, notes, source,
            created_at, updated_at
          )
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'plaid', ?, ?)
          ON CONFLICT(plaid_transaction_id) DO UPDATE SET
            date = excluded.date,
            authorized_date = excluded.authorized_date,
            name = excluded.name,
            merchant_name = excluded.merchant_name,
            normalized_merchant = excluded.normalized_merchant,
            amount = excluded.amount,
            plaid_primary_category = excluded.plaid_primary_category,
            plaid_detailed_category = excluded.plaid_detailed_category,
            pending = excluded.pending,
            category = CASE WHEN transactions.user_category IS NOT NULL THEN transactions.user_category ELSE excluded.category END,
            is_transfer = CASE WHEN transactions.user_category IS NOT NULL THEN transactions.is_transfer ELSE excluded.is_transfer END,
            is_excluded = CASE WHEN transactions.is_excluded = 1 THEN 1 ELSE excluded.is_excluded END,
            user_category = COALESCE(transactions.user_category, excluded.user_category),
            offset_category = CASE WHEN transactions.user_category IS NOT NULL OR transactions.offset_category IS NOT NULL THEN transactions.offset_category ELSE excluded.offset_category END,
            tags = COALESCE(transactions.tags, excluded.tags),
            notes = COALESCE(transactions.notes, excluded.notes),
            updated_at = excluded.updated_at
        `,
        args: [
          txInternalId,
          internalAccountId,
          tx.transaction_id,
          tx.date,
          tx.authorized_date ?? null,
          tx.name,
          tx.merchant_name || merchant.display,
          merchant.key,
          tx.amount,
          tx.iso_currency_code ?? tx.unofficial_currency_code ?? "USD",
          inheritedCategory,
          pfcPrimary,
          pfcDetailed,
          tx.pending ? 1 : 0,
          inheritedIsTransfer,
          inheritedIsExcluded,
          inheritedUserCategory,
          inheritedOffsetCategory,
          inheritedTags,
          inheritedNotes,
          now,
          now,
        ],
      });

      if (pendingRowIdToMigrate && pendingRowIdToMigrate !== txInternalId) {
        const postedRowId = existingPostedIdMap.get(tx.transaction_id) ?? txInternalId;
        if (postedRowId !== pendingRowIdToMigrate) {
          migrationStmts.push(
            {
              sql: "UPDATE transaction_splits SET transaction_id = ? WHERE transaction_id = ?",
              args: [postedRowId, pendingRowIdToMigrate],
            },
            {
              sql: "UPDATE shared_ious SET transaction_id = ? WHERE transaction_id = ? AND NOT EXISTS (SELECT 1 FROM shared_ious WHERE transaction_id = ?)",
              args: [postedRowId, pendingRowIdToMigrate, postedRowId],
            },
            {
              sql: "UPDATE shared_ious SET settled_tx_id = ? WHERE settled_tx_id = ?",
              args: [postedRowId, pendingRowIdToMigrate],
            }
          );
        }
      }
    }

    // Run all upserts, then pending→posted migrations, strictly before deleting removed rows.
    await execBatchChunked(db, txUpsertStmts);
    await execBatchChunked(db, migrationStmts);

    const removedStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
    for (const rem of removed) {
      if (rem.transaction_id) {
        removedStmts.push({
          sql: "DELETE FROM transactions WHERE plaid_transaction_id = ?",
          args: [rem.transaction_id],
        });
      }
    }
    await execBatchChunked(db, removedStmts);

    // 3. Optional Plaid Investments Holdings sync (silently skipped if item doesn't support Investments)
    const hasInvestmentAcc = accountsRes.data.accounts.some((a) => a.type === "investment");
    if (hasInvestmentAcc) {
      try {
        const invRes = await client.investmentsHoldingsGet({ access_token: accessToken });
        const secMap = new Map(invRes.data.securities.map((s) => [s.security_id, s]));
        const seenSecurityByAcc = new Map<string, Set<string>>();

        for (const a of invRes.data.accounts) {
          const internalAccId = accountIdMap.get(a.account_id);
          if (internalAccId && !seenSecurityByAcc.has(internalAccId)) {
            seenSecurityByAcc.set(internalAccId, new Set<string>());
          }
        }

        const holdingStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
        for (const h of invRes.data.holdings) {
          const internalAccId = accountIdMap.get(h.account_id);
          if (!internalAccId) continue;
          const accSeen = seenSecurityByAcc.get(internalAccId) ?? new Set<string>();
          accSeen.add(h.security_id);
          seenSecurityByAcc.set(internalAccId, accSeen);

          const sec = secMap.get(h.security_id);
          const holdingId = `hold_${crypto
            .createHash("sha256")
            .update(`${internalAccId}:${h.security_id}`)
            .digest("hex")
            .slice(0, 14)}`;
          holdingStmts.push({
            sql: `
              INSERT INTO investment_holdings (
                id, account_id, security_id, ticker, name, type,
                quantity, price, value, cost_basis, iso_currency_code, updated_at
              )
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
              ON CONFLICT(account_id, security_id) DO UPDATE SET
                ticker = excluded.ticker,
                name = excluded.name,
                type = excluded.type,
                quantity = excluded.quantity,
                price = excluded.price,
                value = excluded.value,
                cost_basis = excluded.cost_basis,
                updated_at = excluded.updated_at
            `,
            args: [
              holdingId,
              internalAccId,
              h.security_id,
              sec?.ticker_symbol ?? null,
              sec?.name ?? "Unknown Security",
              sec?.type ?? null,
              h.quantity,
              h.institution_price,
              h.institution_value,
              h.cost_basis ?? null,
              h.iso_currency_code ?? "USD",
              now,
            ],
          });
        }
        await execBatchChunked(db, holdingStmts);

        // Prune fully sold positions so closed holdings don't linger in Allocation / Settlement checks
        const pruneHoldingStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
        for (const [internalAccId, seenSecs] of seenSecurityByAcc.entries()) {
          if (seenSecs.size === 0) {
            pruneHoldingStmts.push({
              sql: "DELETE FROM investment_holdings WHERE account_id = ?",
              args: [internalAccId],
            });
          } else {
            const placeholders = Array.from(seenSecs).map(() => "?").join(", ");
            pruneHoldingStmts.push({
              sql: `DELETE FROM investment_holdings WHERE account_id = ? AND security_id NOT IN (${placeholders})`,
              args: [internalAccId, ...seenSecs],
            });
          }
        }
        await execBatchChunked(db, pruneHoldingStmts);
      } catch (err) {
        const code = extractPlaidErrorCode(err);
        if (!code || !EXPECTED_OPTIONAL_PRODUCT_ERRORS.has(code)) {
          console.warn(`Plaid holdings sync warning for ${institutionName}:`, code || err);
        }
      }

      // 3b. Optional Plaid Investment Transactions sync (contributions, buys, sells, dividends)
      try {
        const endDate = getLocalIsoDate();
        const startDt = new Date(`${endDate}T12:00:00Z`);
        startDt.setUTCDate(startDt.getUTCDate() - 730);
        const startDate = startDt.toISOString().slice(0, 10);

        let offset = 0;
        let totalAvailable = Infinity;
        const pageSize = 250;
        const maxRows = 5000;
        const seenInvTxByAcc = new Map<string, Set<string>>();
        let truncated = false;

        for (const a of accountsRes.data.accounts) {
          if (a.type !== "investment") continue;
          const internalAccId = accountIdMap.get(a.account_id);
          if (internalAccId) seenInvTxByAcc.set(internalAccId, new Set<string>());
        }

        while (offset < totalAvailable && offset < maxRows) {
          const invTxRes = await client.investmentsTransactionsGet({
            access_token: accessToken,
            start_date: startDate,
            end_date: endDate,
            options: {
              count: pageSize,
              offset,
            },
          });

          totalAvailable = invTxRes.data.total_investment_transactions;
          const txSecMap = new Map(invTxRes.data.securities.map((s) => [s.security_id, s]));
          const batch = invTxRes.data.investment_transactions ?? [];

          const invTxStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
          for (const itx of batch) {
            const internalAccId = accountIdMap.get(itx.account_id);
            if (!internalAccId) continue;
            const accSeen = seenInvTxByAcc.get(internalAccId) ?? new Set<string>();
            accSeen.add(itx.investment_transaction_id);
            seenInvTxByAcc.set(internalAccId, accSeen);

            const sec = itx.security_id ? txSecMap.get(itx.security_id) : undefined;
            const rowId = `itx_${crypto
              .createHash("sha256")
              .update(itx.investment_transaction_id)
              .digest("hex")
              .slice(0, 16)}`;

            invTxStmts.push({
              sql: `
                INSERT INTO investment_transactions (
                  id, account_id, plaid_investment_transaction_id, security_id, ticker, name,
                  date, type, subtype, quantity, price, amount, fees, iso_currency_code,
                  tax_year, source, created_at
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'plaid', ?)
                ON CONFLICT(plaid_investment_transaction_id) DO UPDATE SET
                  account_id = excluded.account_id,
                  security_id = excluded.security_id,
                  ticker = excluded.ticker,
                  name = excluded.name,
                  date = excluded.date,
                  type = excluded.type,
                  subtype = excluded.subtype,
                  quantity = excluded.quantity,
                  price = excluded.price,
                  amount = excluded.amount,
                  fees = excluded.fees,
                  iso_currency_code = excluded.iso_currency_code
              `,
              args: [
                rowId,
                internalAccId,
                itx.investment_transaction_id,
                itx.security_id ?? null,
                sec?.ticker_symbol ?? null,
                itx.name,
                itx.date,
                itx.type,
                itx.subtype ?? null,
                itx.quantity,
                itx.price,
                itx.amount,
                itx.fees ?? null,
                itx.iso_currency_code ?? itx.unofficial_currency_code ?? "USD",
                now,
              ],
            });
          }
          await execBatchChunked(db, invTxStmts);

          if (batch.length < pageSize) break;
          offset += batch.length;
        }

        if (totalAvailable > maxRows) {
          truncated = true;
          console.warn(
            `Plaid investment transactions truncated at ${maxRows} of ${totalAvailable} rows for ${institutionName}.`
          );
        }

        if (!truncated) {
          const pruneInvTxStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
          for (const [internalAccId, seenIds] of seenInvTxByAcc.entries()) {
            if (seenIds.size === 0) {
              pruneInvTxStmts.push({
                sql: "DELETE FROM investment_transactions WHERE account_id = ? AND source = 'plaid' AND date >= ? AND date <= ?",
                args: [internalAccId, startDate, endDate],
              });
            } else {
              const placeholders = Array.from(seenIds).map(() => "?").join(", ");
              pruneInvTxStmts.push({
                sql: `DELETE FROM investment_transactions WHERE account_id = ? AND source = 'plaid' AND date >= ? AND date <= ? AND plaid_investment_transaction_id NOT IN (${placeholders})`,
                args: [internalAccId, startDate, endDate, ...seenIds],
              });
            }
          }
          await execBatchChunked(db, pruneInvTxStmts);
        }
      } catch (err) {
        const code = extractPlaidErrorCode(err);
        if (!code || !EXPECTED_OPTIONAL_PRODUCT_ERRORS.has(code)) {
          console.warn(`Plaid investment transactions sync warning for ${institutionName}:`, code || err);
        }
      }
    }

    // 4. Optional Plaid Liabilities sync (APRs, minimum payments, due dates for credit cards & loans)
    const hasLiabilityAcc = accountsRes.data.accounts.some(
      (a) => a.type === "credit" || a.type === "loan"
    );
    if (hasLiabilityAcc) {
      try {
        const liabRes = await client.liabilitiesGet({ access_token: accessToken });
        const liab = liabRes.data.liabilities;

        const liabStmts: Array<{ sql: string; args: Array<string | number | null> }> = [];
        for (const cc of liab.credit ?? []) {
          if (!cc.account_id) continue;
          const internalAccId = accountIdMap.get(cc.account_id);
          if (!internalAccId) continue;
          const purchaseApr =
            cc.aprs?.find((a) => a.apr_type === "purchase_apr")?.apr_percentage ??
            cc.aprs?.[0]?.apr_percentage ??
            null;
          liabStmts.push({
            sql: `
              INSERT INTO account_liabilities (
                account_id, kind, apr, minimum_payment, next_due_date,
                last_statement_balance, origination_principal, updated_at
              )
              VALUES (?, 'credit', ?, ?, ?, ?, NULL, ?)
              ON CONFLICT(account_id) DO UPDATE SET
                apr = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.apr ELSE excluded.apr END,
                minimum_payment = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.minimum_payment ELSE excluded.minimum_payment END,
                next_due_date = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.next_due_date ELSE excluded.next_due_date END,
                last_statement_balance = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.last_statement_balance ELSE excluded.last_statement_balance END,
                updated_at = excluded.updated_at
            `,
            args: [
              internalAccId,
              purchaseApr,
              cc.minimum_payment_amount ?? null,
              cc.next_payment_due_date ?? null,
              cc.last_statement_balance ?? null,
              now,
            ],
          });
        }

        for (const sl of liab.student ?? []) {
          if (!sl.account_id) continue;
          const internalAccId = accountIdMap.get(sl.account_id);
          if (!internalAccId) continue;
          liabStmts.push({
            sql: `
              INSERT INTO account_liabilities (
                account_id, kind, apr, minimum_payment, next_due_date,
                last_statement_balance, origination_principal, updated_at
              )
              VALUES (?, 'student', ?, ?, ?, NULL, ?, ?)
              ON CONFLICT(account_id) DO UPDATE SET
                apr = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.apr ELSE excluded.apr END,
                minimum_payment = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.minimum_payment ELSE excluded.minimum_payment END,
                next_due_date = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.next_due_date ELSE excluded.next_due_date END,
                origination_principal = excluded.origination_principal,
                updated_at = excluded.updated_at
            `,
            args: [
              internalAccId,
              sl.interest_rate_percentage ?? null,
              sl.minimum_payment_amount ?? null,
              sl.next_payment_due_date ?? null,
              sl.origination_principal_amount ?? null,
              now,
            ],
          });
        }

        for (const mtg of liab.mortgage ?? []) {
          if (!mtg.account_id) continue;
          const internalAccId = accountIdMap.get(mtg.account_id);
          if (!internalAccId) continue;
          liabStmts.push({
            sql: `
              INSERT INTO account_liabilities (
                account_id, kind, apr, minimum_payment, next_due_date,
                last_statement_balance, origination_principal, updated_at
              )
              VALUES (?, 'mortgage', ?, ?, ?, NULL, ?, ?)
              ON CONFLICT(account_id) DO UPDATE SET
                apr = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.apr ELSE excluded.apr END,
                minimum_payment = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.minimum_payment ELSE excluded.minimum_payment END,
                next_due_date = CASE WHEN account_liabilities.user_overridden = 1 THEN account_liabilities.next_due_date ELSE excluded.next_due_date END,
                origination_principal = excluded.origination_principal,
                updated_at = excluded.updated_at
            `,
            args: [
              internalAccId,
              mtg.interest_rate?.percentage ?? null,
              mtg.next_monthly_payment ?? null,
              mtg.next_payment_due_date ?? null,
              mtg.origination_principal_amount ?? null,
              now,
            ],
          });
        }
        await execBatchChunked(db, liabStmts);
      } catch (err) {
        const code = extractPlaidErrorCode(err);
        if (!code || !EXPECTED_OPTIONAL_PRODUCT_ERRORS.has(code)) {
          console.warn(`Plaid liabilities sync warning for ${institutionName}:`, code || err);
        }
      }
    }

    await db.execute({
      sql: `
        UPDATE plaid_items
        SET cursor = ?, status = 'active', error_message = NULL, last_synced_at = ?
        WHERE id = ?
      `,
      args: [cursor, now, internalItemId],
    });

    return {
      itemId: internalItemId,
      institutionName,
      added: added.length,
      modified: modified.length,
      removed: removed.length,
      accountsUpdated: accountsRes.data.accounts.length,
    };
  } catch (err: unknown) {
    const plaidErr = err as { response?: { data?: { error_code?: string; error_message?: string } }; message?: string };
    const errorCode = plaidErr.response?.data?.error_code;
    const errorMessage = plaidErr.response?.data?.error_message || plaidErr.message || "Plaid sync failed";
    const status = errorCode && REAUTH_ERROR_CODES.has(errorCode) ? "needs_reauth" : "error";

    await db.execute({
      sql: "UPDATE plaid_items SET status = ?, error_message = ? WHERE id = ?",
      args: [status, errorMessage, internalItemId],
    });

    throw new Error(`${institutionName}: ${errorMessage}`);
  }
}

export async function removePlaidItemRemote(accessTokenEnc: string): Promise<void> {
  if (!isPlaidConfigured()) return;
  try {
    const client = getPlaidClient();
    const accessToken = decryptSecret(accessTokenEnc);
    await client.itemRemove({ access_token: accessToken });
  } catch {
    // Even if Plaid item was already revoked remotely, proceed with local deletion
  }
}
