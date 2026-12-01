import type { TransactionRecord } from "@/types/finance";

export interface RuleMatchSummary {
  totalMatches: number;
  distinctMerchants: string[];
  samples: TransactionRecord[];
}

/**
 * Mirrors `POST /api/rules` SQL matching semantics:
 * `lower(name) LIKE %pat% OR lower(merchant_name) LIKE %pat% OR lower(normalized_merchant) LIKE %pat%`.
 */
export function findMatchingTransactionsForRule(
  transactions: TransactionRecord[],
  rawPattern: string,
  sampleLimit = 4
): RuleMatchSummary {
  const pat = rawPattern.trim().toLowerCase();
  if (pat.length < 2) {
    return { totalMatches: 0, distinctMerchants: [], samples: [] };
  }

  const matched: TransactionRecord[] = [];
  const merchantSet = new Set<string>();

  for (const tx of transactions) {
    const nameMatch = tx.name.toLowerCase().includes(pat);
    const merchantMatch = (tx.merchantName ?? "").toLowerCase().includes(pat);
    const keyMatch = tx.normalizedMerchant.toLowerCase().includes(pat);
    if (nameMatch || merchantMatch || keyMatch) {
      matched.push(tx);
      merchantSet.add(tx.merchantName || tx.name);
    }
  }

  return {
    totalMatches: matched.length,
    distinctMerchants: Array.from(merchantSet),
    samples: matched.slice(0, sampleLimit),
  };
}

/**
 * Mirrors `PATCH /api/transactions/[id]` merchant rule backfill:
 * `WHERE normalized_merchant = ?`.
 */
export function findMatchingTransactionsForMerchantKey(
  transactions: TransactionRecord[],
  normalizedMerchant: string,
  sampleLimit = 3
): RuleMatchSummary {
  if (!normalizedMerchant || normalizedMerchant === "unknown") {
    return { totalMatches: 0, distinctMerchants: [], samples: [] };
  }

  const matched: TransactionRecord[] = [];
  const merchantSet = new Set<string>();

  for (const tx of transactions) {
    if (tx.normalizedMerchant === normalizedMerchant) {
      matched.push(tx);
      merchantSet.add(tx.merchantName || tx.name);
    }
  }

  return {
    totalMatches: matched.length,
    distinctMerchants: Array.from(merchantSet),
    samples: matched.slice(0, sampleLimit),
  };
}
