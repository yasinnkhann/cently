import { getDb } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { categorizeTransaction, normalizeMerchant } from "@/lib/categorizer";

function formatDate(year: number, monthIndex0: number, day: number): string {
  const maxDay = new Date(Date.UTC(year, monthIndex0 + 1, 0)).getUTCDate();
  const safeDay = Math.max(1, Math.min(day, maxDay));
  const dt = new Date(Date.UTC(year, monthIndex0, safeDay));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(
    dt.getUTCDate()
  ).padStart(2, "0")}`;
}

/**
 * Seeds a realistic 6-month financial profile (Checking, HYSA Savings, Chase Sapphire Credit Card)
 * so the user can test every Rocket Money feature before pasting their Plaid credentials.
 * 1 click clears all demo data cleanly.
 */
export async function seedDemoData(): Promise<{ accounts: number; transactions: number }> {
  const db = await getDb();
  const now = Date.now();

  // Remove any existing demo item first
  await clearDemoData();

  const itemId = "item_demo_cently";
  await db.execute({
    sql: `
      INSERT INTO plaid_items (
        id, item_id, institution_id, institution_name, access_token_enc,
        cursor, status, error_message, is_demo, last_synced_at, created_at
      )
      VALUES (?, ?, 'ins_demo', 'Chase + Ally (Demo)', ?, NULL, 'active', NULL, 1, ?, ?)
    `,
    args: [itemId, "plaid_item_demo", encryptSecret("demo-access-token"), now, now],
  });

  const checkingId = "acc_demo_checking";
  const savingsId = "acc_demo_savings";
  const creditId = "acc_demo_credit";

  const demoAccounts = [
    {
      id: checkingId,
      plaidId: "demo_acc_chk",
      name: "Chase Total Checking",
      official: "CHASE TOTAL CHECKING",
      mask: "4821",
      type: "depository",
      subtype: "checking",
      current: 6840.5,
      available: 6690.5,
      limit: null,
    },
    {
      id: savingsId,
      plaidId: "demo_acc_sav",
      name: "Ally High-Yield Savings",
      official: "ALLY ONLINE SAVINGS (4.25% APY)",
      mask: "9104",
      type: "depository",
      subtype: "savings",
      current: 24500.0,
      available: 24500.0,
      limit: null,
    },
    {
      id: creditId,
      plaidId: "demo_acc_cc",
      name: "Chase Sapphire Preferred",
      official: "CHASE SAPPHIRE PREFERRED VISA",
      mask: "7732",
      type: "credit",
      subtype: "credit card",
      current: 1642.85,
      available: null,
      limit: 18000,
    },
  ];

  for (const acc of demoAccounts) {
    await db.execute({
      sql: `
        INSERT INTO accounts (
          id, item_id, plaid_account_id, name, official_name, mask,
          type, subtype, current_balance, available_balance, limit_amount,
          iso_currency_code, hidden, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'USD', 0, ?)
      `,
      args: [
        acc.id,
        itemId,
        acc.plaidId,
        acc.name,
        acc.official,
        acc.mask,
        acc.type,
        acc.subtype,
        acc.current,
        acc.available,
        acc.limit,
        now,
      ],
    });
  }

  // Generate 6 months of realistic transactions up to today
  const today = new Date();
  const todayYear = today.getFullYear();
  const todayMonth = today.getMonth();
  const todayDay = today.getDate();

  interface SeedTx {
    accountId: string;
    date: string;
    name: string;
    merchant: string;
    amount: number; // Plaid sign: >0 expense, <0 income
  }

  const rows: SeedTx[] = [];

  for (let offset = 5; offset >= 0; offset--) {
    const dt = new Date(Date.UTC(todayYear, todayMonth - offset, 1));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth();
    const isCurrentMonth = offset === 0;
    const maxDay = isCurrentMonth ? todayDay : 28;

    const pushIfReached = (day: number, tx: Omit<SeedTx, "date">) => {
      if (isCurrentMonth && day > maxDay) return;
      rows.push({ ...tx, date: formatDate(y, m, day) });
    };

    // Biweekly / Semi-monthly Paychecks (Income = negative in Plaid)
    pushIfReached(1, {
      accountId: checkingId,
      name: "ACME TECH INC DIRECT DEP PAYROLL",
      merchant: "Acme Tech Payroll",
      amount: -3250.0,
    });
    pushIfReached(15, {
      accountId: checkingId,
      name: "ACME TECH INC DIRECT DEP PAYROLL",
      merchant: "Acme Tech Payroll",
      amount: -3250.0,
    });

    // HYSA Interest Income
    pushIfReached(27, {
      accountId: savingsId,
      name: "ALLY BANK INTEREST PAID",
      merchant: "Ally Bank Interest",
      amount: -84.2,
    });

    // Rent
    pushIfReached(1, {
      accountId: checkingId,
      name: "AVALON BAY COMMUNITIES RENT",
      merchant: "Avalon Bay Apartments",
      amount: 2150.0,
    });

    // Recurring Subscriptions (ensure price hike shows even on days 1-3 of a new month)
    const isLatestNetflixCycle = todayDay >= 4 ? offset === 0 : offset <= 1;
    pushIfReached(4, {
      accountId: creditId,
      name: "NETFLIX.COM *882910 CA",
      merchant: "Netflix",
      amount: isLatestNetflixCycle ? 22.99 : 17.99,
    });
    const isLatestSpotifyCycle = todayDay >= 7 ? offset === 0 : offset <= 1;
    pushIfReached(7, {
      accountId: creditId,
      name: "SPOTIFY USA",
      merchant: "Spotify",
      amount: isLatestSpotifyCycle ? 11.99 : 10.99,
    });
    pushIfReached(10, {
      accountId: creditId,
      name: "OPENAI *CHATGPT PLUS",
      merchant: "ChatGPT Plus",
      amount: 20.0,
    });
    pushIfReached(12, {
      accountId: creditId,
      name: "APPLE.COM/BILL ICLOUD+",
      merchant: "Apple iCloud+",
      amount: 9.99,
    });
    pushIfReached(16, {
      accountId: creditId,
      name: "EQUINOX FITNESS CLUB",
      merchant: "Equinox",
      amount: 145.0,
    });

    // Utilities
    pushIfReached(8, {
      accountId: checkingId,
      name: "COMCAST XFINITY INTERNET",
      merchant: "Xfinity",
      amount: 79.99,
    });
    pushIfReached(19, {
      accountId: checkingId,
      name: "PG&E ELECTRIC UTILITY",
      merchant: "PG&E",
      amount: Number((98 + (offset % 3) * 14.5).toFixed(2)),
    });
    pushIfReached(22, {
      accountId: creditId,
      name: "T-MOBILE AUTOPAY",
      merchant: "T-Mobile",
      amount: 70.0,
    });

    // Groceries (4x/month)
    const groceryDays = [3, 10, 17, 24];
    const groceryAmounts = [118.4, 94.25, 132.8, 106.5];
    groceryDays.forEach((d, idx) => {
      const jitter = ((offset * 7 + idx * 13) % 19) - 8;
      pushIfReached(d, {
        accountId: creditId,
        name: idx % 2 === 0 ? "TRADER JOE'S #142" : "WHOLE FOODS MARKET",
        merchant: idx % 2 === 0 ? "Trader Joe's" : "Whole Foods",
        amount: Number((groceryAmounts[idx] + jitter).toFixed(2)),
      });
    });

    // Dining Out
    const diningItems = [
      { day: 2, name: "BLUE BOTTLE COFFEE", merchant: "Blue Bottle Coffee", amt: 7.85 },
      { day: 5, name: "CHIPOTLE MEXICAN GRILL", merchant: "Chipotle", amt: 18.4 },
      { day: 9, name: "SWEETGREEN SALADS", merchant: "Sweetgreen", amt: 21.15 },
      { day: 13, name: "SUSHI RAN BISTRO", merchant: "Sushi Ran", amt: 86.5 },
      { day: 18, name: "STARBUCKS STORE 0421", merchant: "Starbucks", amt: 6.95 },
      { day: 21, name: "DOORDASH*THAI BASIL", merchant: "DoorDash", amt: 44.2 },
      { day: 26, name: "CAVA MEDITERRANEAN", merchant: "Cava", amt: 19.8 },
    ];
    for (const item of diningItems) {
      const factor = offset === 1 ? 1.18 : offset === 2 ? 0.92 : 1.0;
      pushIfReached(item.day, {
        accountId: creditId,
        name: item.name,
        merchant: item.merchant,
        amount: Number((item.amt * factor).toFixed(2)),
      });
    }

    // Transportation
    pushIfReached(6, {
      accountId: creditId,
      name: "SHELL OIL 57442",
      merchant: "Shell",
      amount: 54.3,
    });
    pushIfReached(14, {
      accountId: creditId,
      name: "UBER *TRIP",
      merchant: "Uber",
      amount: 28.65,
    });
    pushIfReached(23, {
      accountId: creditId,
      name: "CHEVRON STATION 0912",
      merchant: "Chevron",
      amount: 51.8,
    });

    // Shopping & Discretionary (varies by month to show realistic net gain/loss swings!)
    pushIfReached(11, {
      accountId: creditId,
      name: "AMZN MKTP US*2R48K",
      merchant: "Amazon",
      amount: offset === 3 ? 412.0 : Number((68.5 + offset * 24).toFixed(2)),
    });
    if (offset === 2) {
      pushIfReached(15, {
        accountId: creditId,
        name: "DELTA AIR LINES",
        merchant: "Delta Air Lines",
        amount: 468.0,
      });
    }
    if (offset === 4) {
      pushIfReached(20, {
        accountId: creditId,
        name: "APPLE STORE #R184",
        merchant: "Apple Store",
        amount: 249.0,
      });
    }
    pushIfReached(25, {
      accountId: creditId,
      name: "TARGET 0002145",
      merchant: "Target",
      amount: 64.3,
    });

    // Internal Credit Card Payment (MUST be auto-flagged as Transfer and excluded from spending/income!)
    pushIfReached(20, {
      accountId: checkingId,
      name: "CHASE CREDIT CRD EPAY AUTOPAY",
      merchant: "Chase Credit Card Payment",
      amount: 1450.0,
    });
    pushIfReached(20, {
      accountId: creditId,
      name: "PAYMENT THANK YOU - WEB",
      merchant: "Chase Credit Card Payment",
      amount: -1450.0,
    });
  }

  let idx = 0;
  for (const tx of rows) {
    idx++;
    const norm = normalizeMerchant(tx.name, tx.merchant);
    const cat = categorizeTransaction({
      name: tx.name,
      merchantName: tx.merchant,
      amount: tx.amount,
    });

    await db.execute({
      sql: `
        INSERT INTO transactions (
          id, account_id, plaid_transaction_id, date, authorized_date,
          name, merchant_name, normalized_merchant, amount, iso_currency_code,
          category, plaid_primary_category, plaid_detailed_category,
          pending, is_transfer, is_excluded, user_category, notes, source,
          created_at, updated_at
        )
        VALUES (?, ?, NULL, ?, ?, ?, ?, ?, ?, 'USD', ?, NULL, NULL, 0, ?, 0, NULL, NULL, 'demo', ?, ?)
      `,
      args: [
        `tx_demo_${idx}`,
        tx.accountId,
        tx.date,
        tx.date,
        tx.name,
        tx.merchant,
        norm.key,
        tx.amount,
        cat.category,
        cat.isTransfer ? 1 : 0,
        now,
        now,
      ],
    });
  }

  // Seed sensible starter budgets if empty
  const existingBudgets = await db.execute("SELECT COUNT(*) AS c FROM budgets");
  if (Number(existingBudgets.rows[0]?.c ?? 0) === 0) {
    const starterBudgets: Array<[string, number]> = [
      ["Housing", 2200],
      ["Groceries", 500],
      ["Dining", 250],
      ["Subscriptions", 220],
      ["Transportation", 180],
      ["Utilities", 260],
      ["Shopping", 250],
    ];
    for (const [category, limit] of starterBudgets) {
      await db.execute({
        sql: "INSERT OR IGNORE INTO budgets (category, monthly_limit, updated_at) VALUES (?, ?, ?)",
        args: [category, limit, now],
      });
    }
  }

  return { accounts: demoAccounts.length, transactions: rows.length };
}

export async function clearDemoData(): Promise<void> {
  const db = await getDb();
  await db.execute("DELETE FROM plaid_items WHERE is_demo = 1");
  await db.execute("DELETE FROM financial_goals WHERE id LIKE 'goal_demo_%'");
  await db.execute("DELETE FROM manual_assets WHERE id LIKE 'masset_demo_%'");
  await db.execute("DELETE FROM manual_recurring WHERE id LIKE 'mrec_demo_%'");
}
