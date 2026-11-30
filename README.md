# Pocketwatch — Personal Free Rocket Money Alternative (Powered by Plaid)

A private, self-hosted personal finance tracker built with **Next.js 15**, **Plaid Transactions Sync API**, and **SQLite (`@libsql/client`)**. Zero monthly subscription fees, zero ads, zero data selling.

## What It Tracks
- **Monthly Gain / Loss & Savings Rate:** Exact Money In vs. Money Out every month, with automatic internal credit card payment & transfer deduplication so your numbers are never double-counted.
- **Spending Pace Chart:** Compare your day-by-day cumulative spending against last month.
- **Recurring Bills & Subscriptions Detector:** Automatically spots weekly, biweekly, monthly, quarterly, and annual recurring charges, forecasts upcoming bills over the next 30 days, and **flags subscription price hikes**.
- **Category Breakdown & Monthly Budgets:** Clickable spending donut, editable per-category monthly limits, and persistent merchant auto-categorization rules.
- **Net Worth & Account Balances:** Live checking, savings, investment, and credit card utilization across all linked institutions.
- **CSV Import + Manual Entries:** Works alongside Plaid for any account or historical statement.

## Quick Start

```bash
npm install
npm run dev
```

Open **[http://localhost:3001](http://localhost:3001)**.

## Connecting Plaid (Free Personal Setup)

1. Sign up free at [dashboard.plaid.com](https://dashboard.plaid.com).
2. Open **Developers → Keys** and copy your `client_id` and `secret`.
3. Paste them into `.env.local`:
   ```env
   PLAID_CLIENT_ID=your_client_id
   PLAID_SECRET=your_secret
   PLAID_ENV=sandbox
   ```
4. Restart `npm run dev` and click **Connect Bank via Plaid** (in Sandbox, test with `user_good` / `pass_good`).
5. **For your real banks (Free):** Request **Production** access in Plaid Dashboard (Plaid's free Trial plan supports up to 10 live personal bank items with zero monthly minimum), change `PLAID_ENV=production`, and set `PLAID_SECRET` to your Production secret.
   - For OAuth banks (Chase, Bank of America, Capital One), register `http://localhost:3001/oauth-return` under **Developers → API → Allowed redirect URIs** and add `PLAID_REDIRECT_URI=http://localhost:3001/oauth-return` to `.env.local`.

## Security
- Plaid `access_token` values are **AES-256-GCM encrypted** at rest in `.pocketwatch-data/pocketwatch.db` using your local `TOKEN_ENCRYPTION_KEY`.
- `.env.local` and `.pocketwatch-data/` are gitignored by default.
