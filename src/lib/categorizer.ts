import type { CategoryName, CategoryRule } from "@/types/finance";

/**
 * Normalizes messy bank statement merchant strings into clean display names
 * and stable keys so recurring detection and auto-rules match reliably.
 * Example: "NETFLIX.COM *883219 CA" -> { key: "netflix", display: "Netflix" }
 */
export function normalizeMerchant(
  rawName: string,
  merchantName?: string | null
): { key: string; display: string } {
  const source = (merchantName && merchantName.trim()) || rawName.trim() || "Unknown";

  const cleaned = source
    .replace(/\b(POS|ACH|DEBIT|CREDIT|PURCHASE|CHECKCARD|WEB PMTS|RECURRING|AUTOPAY|ONLINE PMT)\b/gi, " ")
    .replace(/[*#][A-Z0-9-]+/gi, " ")
    .replace(/\b\d{4,}\b/g, " ")
    .replace(/\.(com|net|org|io|co)\b/gi, "")
    .replace(/\b(INC|LLC|CORP|LTD|CO|USA|US)\b\.?/gi, " ")
    .replace(/\s+[A-Z]{2}\s*$/g, "") // trailing state code like "CA"
    .replace(/[^a-zA-Z0-9&'+\-\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const finalDisplay = cleaned || source.trim();
  const isAcronym = /^[A-Z0-9&]{2,5}$/.test(finalDisplay);
  const display =
    !isAcronym && finalDisplay === finalDisplay.toUpperCase() && finalDisplay.length > 3
      ? toTitleCase(finalDisplay)
      : finalDisplay;

  const key = finalDisplay
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .slice(0, 3)
    .join(" ");

  return {
    key: key || "unknown",
    display,
  };
}

function toTitleCase(input: string): string {
  return input
    .toLowerCase()
    .replace(/\b([a-z])/g, (m) => m.toUpperCase());
}

const KNOWN_SUBSCRIPTION_PATTERNS = [
  /\bnetflix\b/i,
  /\bspotify\b/i,
  /\bhulu\b/i,
  /\bdisney\s*\+?/i,
  /\bmax\.com\b|\bhbo\b/i,
  /\bapple\.com\/bill\b|\bicloud\b|\bapple\s+(one|tv|music)\b/i,
  /\byoutube\s*(premium|tv)\b/i,
  /\bopenai\b|\bchatgpt\b|\banthropic\b|\bclaude\b|\bcursor\b|\bgithub\b|\bvercel\b/i,
  /\bamazon\s*prime\b/i,
  /\bnyt\b|\bnew york times\b|\bwsj\b|\bsubstack\b|\bpatreon\b/i,
  /\bequinox\b|\bplanet fitness\b|\b24 hour fitness\b|\bla fitness\b|\bpeloton\b|\borangetheory\b/i,
  /\bdropbox\b|\bgoogle\s*(one|storage|workspace)\b|\badobe\b|\bnotion\b|\bfigma\b|\b1password\b|\bbitwarden\b/i,
  /\bverizon\b|\bt-mobile\b|\bat&t\b|\bcomcast\b|\bxfinity\b|\bspectrum\b|\bstarlink\b/i,
];

const TRANSFER_KEYWORDS = [
  /credit\s*card\s*(payment|pmt|autopay)/i,
  /payment\s*thank\s*you/i,
  /autopay\s*payment/i,
  /chase\s*credit\s*crd\s*(epay|autopay)/i,
  /amex\s*(epayment|autopay)/i,
  /capital\s*one\s*(mobile\s*pmt|crcardpmt)/i,
  /citi\s*card\s*online/i,
  /discover\s*e-?payment/i,
  /apple\s*card\s*gsbank\s*payment/i,
  /online\s*transfer\s*(to|from)/i,
  /internal\s*transfer/i,
  /transfer\s*(to|from)\s*(savings|checking|chk|sav)/i,
  /venmo\s*(cashout|standard\s*transfer)/i,
];

const KEYWORD_CATEGORY_MAP: Array<{ pattern: RegExp; category: CategoryName }> = [
  { pattern: /\b(payroll|direct\s*dep|salary|gusto|adp|paychex|workday|dividend|interest\s*paid)\b/i, category: "Income" },
  { pattern: /\b(rent|mortgage|avalon|equity\s*residential|greystar|bilt|apartments|hoa|property\s*mgmt)\b/i, category: "Housing" },
  { pattern: /\b(trader\s*joe|whole\s*foods|kroger|safeway|publix|aldi|wegmans|costco|sprouts|ralphs|vons|heb|instacart|grocery|market)\b/i, category: "Groceries" },
  { pattern: /\b(chipotle|sweetgreen|starbucks|blue\s*bottle|philz|mcdonald|chick-fil-a|doordash|uber\s*eats|grubhub|cava|panera|cafe|coffee|bakery|pizza|sushi|taco|burger|restaurant|bistro|bar|grill|diner)\b/i, category: "Dining" },
  { pattern: /\b(uber(?!\s*eats)|lyft|shell|chevron|exxon|mobil|arco|bp\b|gas|parking|mta|bart|caltrain|clipper|metro|toll|fastrak|ezpass|autozone|jiffy\s*lube|geico|progressive|state\s*farm)\b/i, category: "Transportation" },
  { pattern: /\b(pg&e|coned|edison|water\s*district|electric|gas\s*co|sewer|trash|waste\s*mgmt|xfinity|comcast|spectrum|att|at&t|verizon|t-mobile|mint\s*mobile|sonic\s*fiber)\b/i, category: "Utilities" },
  { pattern: /\b(amazon(?!\s*prime)|amzn|target|walmart|best\s*buy|apple\s*store|ikea|home\s*depot|lowe'?s|nike|uniqlo|zara|nordstrom|sephora|etsy|ebay)\b/i, category: "Shopping" },
  { pattern: /\b(cvs|walgreens|rite\s*aid|pharmacy|kaiser|one\s*medical|dental|dentist|optometry|hospital|clinic|quest\s*diag|labcorp|therapy|doctor)\b/i, category: "Health" },
  { pattern: /\b(amc\b|regal\b|ticketmaster|stubhub|steam\b|playstation|nintendo|xbox|bowling|concert|museum|cinema)\b/i, category: "Entertainment" },
  { pattern: /\b(united|delta|american\s*air|southwest|jetblue|alaska\s*air|airbnb|marriott|hilton|hyatt|expedia|booking\.com|hotel|hertz|avis|turo)\b/i, category: "Travel" },
  { pattern: /\b(vanguard|fidelity|schwab|robinhood|wealthfront|betterment|coinbase|etrade|merrill)\b/i, category: "Investments" },
  { pattern: /\b(interest\s*charge|late\s*fee|overdraft|monthly\s*service\s*fee|atm\s*fee|foreign\s*transaction\s*fee|annual\s*membership\s*fee)\b/i, category: "Fees & Interest" },
];

export interface CategorizationResult {
  category: CategoryName;
  isTransfer: boolean;
}

/**
 * Maps Plaid's Personal Finance Category (PFC v2) + merchant keywords + user custom rules
 * into clean Rocket Money-style categories, while flagging internal transfers/CC payments
 * so monthly spending and income are never double-counted.
 */
export function categorizeTransaction(input: {
  name: string;
  merchantName?: string | null;
  amount: number; // Plaid convention: >0 expense, <0 income/inflow
  plaidPrimary?: string | null;
  plaidDetailed?: string | null;
  rules?: CategoryRule[];
}): CategorizationResult {
  const text = `${input.merchantName ?? ""} ${input.name}`.trim();

  // 1. User-defined rules always win first
  if (input.rules && input.rules.length > 0) {
    const lowerText = text.toLowerCase();
    for (const rule of input.rules) {
      if (lowerText.includes(rule.pattern.toLowerCase())) {
        return {
          category: rule.isTransfer ? "Transfer" : rule.category,
          isTransfer: rule.isTransfer || rule.category === "Transfer",
        };
      }
    }
  }

  // 2. Detect internal transfers & credit card bill payments (critical for accurate Gain/Loss!)
  const primary = (input.plaidPrimary ?? "").toUpperCase();
  const detailed = (input.plaidDetailed ?? "").toUpperCase();

  if (
    primary === "TRANSFER_IN" ||
    primary === "TRANSFER_OUT" ||
    detailed.includes("CREDIT_CARD_PAYMENT") ||
    TRANSFER_KEYWORDS.some((rx) => rx.test(text))
  ) {
    // Exception: P2P apps like Venmo/Zelle/CashApp with small amounts might be real spending,
    // unless explicitly internal transfer or credit card payment.
    const isP2P = /\b(venmo|zelle|cash\s*app)\b/i.test(text) && !/cashout|transfer/i.test(text);
    if (!isP2P) {
      return { category: "Transfer", isTransfer: true };
    }
  }

  // 3. Income detection (negative amount in Plaid = money entering account)
  if (primary === "INCOME") {
    return { category: "Income", isTransfer: false };
  }
  if (input.amount < 0) {
    // Check if it's a refund to a merchant vs real income
    if (
      /\b(payroll|direct\s*dep|salary|gusto|adp|paychex|dividend|interest|stripe\s*transfer|payout|tax\s*refund|bonus)\b/i.test(
        text
      ) ||
      Math.abs(input.amount) >= 250
    ) {
      return { category: "Income", isTransfer: false };
    }
  }

  // 4. Known subscription merchants (surfaces neatly under Subscriptions)
  if (input.amount > 0 && KNOWN_SUBSCRIPTION_PATTERNS.some((rx) => rx.test(text))) {
    // Utilities like Comcast/Verizon/AT&T can stay Utilities if preferred, but digital subs go to Subscriptions
    if (/\b(verizon|t-mobile|at&t|comcast|xfinity|spectrum|starlink)\b/i.test(text)) {
      return { category: "Utilities", isTransfer: false };
    }
    return { category: "Subscriptions", isTransfer: false };
  }

  // 5. Plaid Personal Finance Category (PFC) mapping
  if (primary) {
    switch (primary) {
      case "RENT_AND_UTILITIES":
        if (detailed.includes("RENT")) return { category: "Housing", isTransfer: false };
        return { category: "Utilities", isTransfer: false };
      case "HOME_IMPROVEMENT":
        return { category: "Housing", isTransfer: false };
      case "FOOD_AND_DRINK":
        if (detailed.includes("GROCERIES")) return { category: "Groceries", isTransfer: false };
        return { category: "Dining", isTransfer: false };
      case "TRANSPORTATION":
        return { category: "Transportation", isTransfer: false };
      case "TRAVEL":
        return { category: "Travel", isTransfer: false };
      case "GENERAL_MERCHANDISE":
        return { category: "Shopping", isTransfer: false };
      case "MEDICAL":
        return { category: "Health", isTransfer: false };
      case "ENTERTAINMENT":
        if (detailed.includes("TV_AND_MOVIES") || detailed.includes("MUSIC_AND_AUDIO")) {
          return { category: "Subscriptions", isTransfer: false };
        }
        return { category: "Entertainment", isTransfer: false };
      case "PERSONAL_CARE":
        if (detailed.includes("GYMS_AND_FITNESS")) {
          return { category: "Subscriptions", isTransfer: false };
        }
        return { category: "Personal", isTransfer: false };
      case "BANK_FEES":
        return { category: "Fees & Interest", isTransfer: false };
      case "LOAN_PAYMENTS":
        if (detailed.includes("MORTGAGE")) return { category: "Housing", isTransfer: false };
        if (detailed.includes("CAR_PAYMENT")) return { category: "Transportation", isTransfer: false };
        return { category: "Personal", isTransfer: false };
      case "GENERAL_SERVICES":
        if (detailed.includes("INSURANCE")) return { category: "Utilities", isTransfer: false };
        break;
    }
  }

  // 6. Keyword fallback (works great for CSV imports & manual entries)
  for (const entry of KEYWORD_CATEGORY_MAP) {
    if (entry.pattern.test(text)) {
      return { category: entry.category, isTransfer: false };
    }
  }

  if (input.amount < 0) {
    return { category: "Income", isTransfer: false };
  }

  return { category: "Other", isTransfer: false };
}
