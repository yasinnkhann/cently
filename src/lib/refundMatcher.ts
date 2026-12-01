import { isLikelyTrueIncomeDescriptor } from "@/lib/categorizer";
import type { CategoryName, TransactionRecord } from "@/types/finance";

export interface ExpenseMatchCandidate {
  id: string;
  date: string;
  merchantName: string | null;
  name: string;
  normalizedMerchant: string;
  amount: number;
  category: CategoryName;
  userCategory?: CategoryName | null;
  isTransfer: boolean;
  isExcluded: boolean;
}

export interface ReviewItem {
  id: string;
  transaction: TransactionRecord;
  kind: "refund_match" | "uncategorized";
  suggestedOffsetCategory?: CategoryName;
  matchedExpense?: {
    id: string;
    merchant: string;
    date: string;
    amount: number;
    category: CategoryName;
  };
  reason: string;
}

const EXCLUDED_OFFSET_TARGETS = new Set<CategoryName>([
  "Income",
  "Transfer",
  "Other",
  "Investments",
]);

function parseDayMs(dateIso: string): number {
  const ms = Date.parse(`${dateIso.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : 0;
}

function daysBetween(laterIso: string, earlierIso: string): number {
  return Math.round((parseDayMs(laterIso) - parseDayMs(earlierIso)) / (24 * 60 * 60 * 1000));
}

export function isConsumerP2PText(text: string): boolean {
  const isBankOrBrokerage =
    /\b(schwab|fidelity|fid\s*bkg|vanguard|chase|bank\s*of\s*america|wells\s*fargo|capital\s*one|citi\s*bank|ally\s*bank|marcus|wealthfront|betterment|robinhood|coinbase|etrade|merrill|savings|checking)\b/i.test(
      text
    );
  if (isBankOrBrokerage) return false;
  return (
    /\b(venmo|zelle|cash\s*app|apple\s*cash)\b/i.test(text) &&
    !/\b(cashout|cash\s*out|standard\s*transfer|instant\s*transfer|bank\s*transfer|add\s*money|reload)\b/i.test(
      text
    )
  );
}

/**
 * Matches a non-income merchant refund against historical purchases from the SAME merchant
 * within [-60 days, +7 days] so returns at niche merchants (even without Plaid PFC metadata)
 * still net against the exact category you spent in.
 */
export function matchSameMerchantRefundCategory(
  inflow: {
    normalizedMerchant: string;
    date: string;
    amount: number;
  },
  recentExpenses: ExpenseMatchCandidate[]
): CategoryName | null {
  if (inflow.amount >= 0) return null;
  if (!inflow.normalizedMerchant || inflow.normalizedMerchant === "unknown") return null;

  const absAmt = Math.abs(inflow.amount);
  let best: { score: number; category: CategoryName } | null = null;

  for (const exp of recentExpenses) {
    if (exp.isTransfer || exp.isExcluded || exp.amount <= 0) continue;
    if (exp.normalizedMerchant !== inflow.normalizedMerchant) continue;

    const effCat = (exp.userCategory ?? exp.category) as CategoryName;
    if (EXCLUDED_OFFSET_TARGETS.has(effCat)) continue;

    const deltaDays = daysBetween(inflow.date, exp.date);
    if (deltaDays < -7 || deltaDays > 60) continue;
    if (exp.amount < absAmt * 0.4) continue;

    let score = 50;
    if (Math.abs(exp.amount - absAmt) < 0.05) score += 40;
    if (deltaDays >= 0 && deltaDays <= 14) score += 20;
    else if (deltaDays >= 0 && deltaDays <= 30) score += 10;

    if (!best || score > best.score) {
      best = { score, category: effCat };
    }
  }

  return best ? best.category : null;
}

const P2P_MATCH_PRIORITY_CATS = new Set<CategoryName>([
  "Dining",
  "Travel",
  "Entertainment",
  "Groceries",
  "Shopping",
  "Transportation",
]);

/**
 * Computes un-reviewed items that need quick user confirmation:
 * 1) P2P paybacks or ambiguous inflows likely reimbursing a recent shared expense (1-click Net vs Income)
 * 2) Uncategorized ("Other") charges >= $5 lacking any user confirmation (`userCategory IS NULL`)
 */
export function computeReviewQueue(transactions: TransactionRecord[], limit = 25): ReviewItem[] {
  const expenses = transactions.filter(
    (t) =>
      !t.isTransfer &&
      !t.isExcluded &&
      t.amount > 0 &&
      !EXCLUDED_OFFSET_TARGETS.has(t.category) &&
      t.category !== "Housing" &&
      t.category !== "Loans & Debt"
  );

  const items: ReviewItem[] = [];

  for (const tx of transactions) {
    if (tx.isTransfer || tx.isExcluded) continue;
    // Skip anything already confirmed/categorized by the user or split
    if (tx.userCategory !== null) continue;
    if (tx.splits && tx.splits.length > 0) continue;

    const text = `${tx.merchantName ?? ""} ${tx.name}`.trim();

    // Case 1: Inflow without offsetCategory yet that isn't obvious payroll/deposit/dividend
    if (
      tx.amount < 0 &&
      !tx.offsetCategory &&
      (tx.plaidPrimaryCategory ?? "").toUpperCase() !== "INCOME" &&
      !isLikelyTrueIncomeDescriptor(text)
    ) {
      const absAmt = Math.abs(tx.amount);
      let bestMatch: { score: number; exp: TransactionRecord; splitLabel?: string } | null = null;

      for (const exp of expenses) {
        if (exp.amount < absAmt * 0.45) continue;
        const deltaDays = daysBetween(tx.date, exp.date);
        if (deltaDays < -3 || deltaDays > 21) continue;

        let score = 0;
        let splitLabel: string | undefined;

        if (
          tx.normalizedMerchant !== "unknown" &&
          exp.normalizedMerchant === tx.normalizedMerchant
        ) {
          score += 100;
        }

        if (Math.abs(exp.amount - absAmt) <= 0.05) {
          score += 80;
          splitLabel = "Exact amount";
        } else {
          // Check clean 1/2, 1/3, or 1/4 split ratios (common for Venmo/Zelle paybacks)
          for (const div of [2, 3, 4]) {
            if (Math.abs(exp.amount / div - absAmt) <= 0.25) {
              score += 65;
              splitLabel = `1/${div} split`;
              break;
            }
          }
        }

        if (deltaDays >= 0 && deltaDays <= 3) score += 30;
        else if (deltaDays >= 0 && deltaDays <= 10) score += 15;
        else if (deltaDays < 0) score += 10;

        if (P2P_MATCH_PRIORITY_CATS.has(exp.category)) score += 15;

        if (score >= 60 && (!bestMatch || score > bestMatch.score)) {
          bestMatch = { score, exp, splitLabel };
        }
      }

      if (bestMatch) {
        const exp = bestMatch.exp;
        const merchant = exp.merchantName || exp.name;
        const reasonPrefix = bestMatch.splitLabel ? `${bestMatch.splitLabel} of` : "Near";
        items.push({
          id: tx.id,
          transaction: tx,
          kind: "refund_match",
          suggestedOffsetCategory: exp.category,
          matchedExpense: {
            id: exp.id,
            merchant,
            date: exp.date,
            amount: exp.amount,
            category: exp.category,
          },
          reason: `${reasonPrefix} ${merchant} ($${exp.amount.toFixed(2)} on ${exp.date})`,
        });
      }
      continue;
    }

    // Case 2: Expense >= $5 stuck in "Other"
    if (tx.amount >= 5 && tx.category === "Other") {
      items.push({
        id: tx.id,
        transaction: tx,
        kind: "uncategorized",
        reason: isConsumerP2PText(text)
          ? "Unclassified transfer/payment — assign a category or confirm Other"
          : "Uncategorized charge — pick a category & save rule",
      });
    }
  }

  return items.slice(0, limit);
}
