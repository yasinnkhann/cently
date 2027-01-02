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

  // Clean P2P strings like "ZELLE TO ALIYA KHAN ON 11/05 REF # WFCT22VGWW5J"
  const zelleMatch = source.match(
    /^\s*zelle\s+(?:payment\s+)?(to|from)\s+(.+?)(?:\s+on\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|\s+ref\s*#?|\s+conf\s*#?|\s+id[:\s]|$)/i
  );
  if (zelleMatch) {
    const direction = zelleMatch[1].toLowerCase();
    const recipientRaw = zelleMatch[2]
      .replace(/[^a-zA-Z0-9&'.\-\s]/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    if (recipientRaw) {
      const recipientDisplay = toTitleCase(recipientRaw);
      const display = `Zelle ${direction} ${recipientDisplay}`;
      const key = `zelle ${direction} ${recipientRaw.toLowerCase()}`
        .replace(/[^a-z0-9]+/g, " ")
        .trim()
        .split(" ")
        .slice(0, 5)
        .join(" ");
      return { key, display };
    }
  }

  // Clean Apple Cash strings like "MONEY TRANSFER AUTHORIZED ON 11/19 APPLE CASH SENT MO 1INFINITELOOP CA ..."
  if (/\bapple\s*cash\b/i.test(source)) {
    const isSent = /\bsent\b/i.test(source);
    return {
      key: isSent ? "apple cash sent" : "apple cash",
      display: isSent ? "Apple Cash (Sent)" : "Apple Cash",
    };
  }

  // Canonicalize Launch Servicing ACH variants (with/without "Acct Paymt ... Xxxxx3000 Borrower")
  if (/\blaunch\s+servicing\b/i.test(source)) {
    return {
      key: "launch servicing",
      display: "Launch Servicing",
    };
  }

  // Canonicalize doubled Wells Fargo IFI transfer strings ("WELLS FARGO IFI|WELLS FARGO I...")
  if (/\bwells\s*fargo\s*ifi\b/i.test(source)) {
    return {
      key: "wells fargo transfer",
      display: "Wells Fargo Transfer",
    };
  }

  const cleaned = source
    .replace(/\b(MONEY\s+TRANSFER\s+AUTHORIZED|POS|ACH|DEBIT|CREDIT|PURCHASE|CHECKCARD|WEB PMTS|RECURRING|AUTOPAY|ONLINE PMT)\b/gi, " ")
    .replace(/\b(?:ACCT|ACCOUNT)\s*(?:PAYMT|PMT|PAYMENT)\b/gi, " ")
    .replace(/\b(?:REF|CONF)\s*#?\s*[A-Z0-9-]+\b/gi, " ")
    .replace(/\b(?:DES|ID|INDN|CO\s*ID):[A-Z0-9-]+\b/gi, " ")
    .replace(/\bON\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\b/gi, " ")
    .replace(/[*#][A-Z0-9-]+/gi, " ")
    .replace(/\bX{2,}\d+\b/gi, " ")
    .replace(/\b[A-Z]?\d{5,}\b/g, " ")
    .replace(/\bCARD\s+\d{4}\b/gi, " ")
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

const TRUE_INCOME_PATTERN =
  /\b(payroll|direct\s*dep|salary|wages|gusto|adp|paychex|workday|dividend|interest\s*(?:paid|earned|payment)|stripe\s*transfer|payout|tax\s*refund|irs\s*treas|ssa\s*treas|bonus)\b/i;

export function isLikelyTrueIncomeDescriptor(text: string): boolean {
  return TRUE_INCOME_PATTERN.test(text);
}

const KNOWN_SUBSCRIPTION_PATTERNS = [
  /\bnetflix\b/i,
  /\bspotify\b/i,
  /\bhulu\b/i,
  /\bdisney\s*\+?/i,
  /\bmax\.com\b|\bhbo\b|\bpeacock\b|\bparamount\+?/i,
  /\bapple\.com\/bill\b|\bicloud\b|\bapple\s+(one|tv|music|news|fitness|arcade)\b/i,
  /\byoutube\s*(premium|tv|music)\b/i,
  /\bopenai\b|\bchatgpt\b|\banthropic\b|\bclaude\b|\bcursor\b|\bgithub\b|\bvercel\b|\bcloudflare\b|\blinear\b/i,
  /\bamazon\s*prime\b|\baudible\b|\bkindle\s*unlimited\b/i,
  /\bnyt\b|\bnew york times\b|\bwsj\b|\bsubstack\b|\bpatreon\b|\bmedium\b/i,
  /\bequinox\b|\bplanet fitness\b|\b24 hour fitness\b|\bla fitness\b|\bpeloton\b|\borangetheory\b|\bclasspass\b|\bcrunch\s*fitness\b/i,
  /\bdropbox\b|\bgoogle\s*(one|storage|workspace)\b|\badobe\b|\bnotion\b|\bfigma\b|\b1password\b|\bbitwarden\b|\bduolingo\b|\bheadspace\b|\bcalm\b/i,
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
  /bilt\s*(?:card|mastercard|wf)\s*(?:payment|autopay)/i,
  /fid\s*bkg\s*svc/i,
  /\b(moneyline|moneylink|ext(?:ernal)?\s*trnsfr|external\s*transfer)\b/i,
  /online\s*transfer\s*(to|from)/i,
  /internal\s*transfer/i,
  /transfer\s*(to|from)\s*(savings|checking|chk|sav)/i,
  /venmo\s*(cashout|standard\s*transfer)/i,
];

const KEYWORD_CATEGORY_MAP: Array<{ pattern: RegExp; category: CategoryName }> = [
  { pattern: TRUE_INCOME_PATTERN, category: "Income" },
  { pattern: /\b(rent|mortgage|avalon|equity\s*residential|greystar|bilt\s*rent|apartments|hoa|property\s*mgmt)\b/i, category: "Housing" },
  {
    pattern:
      /\b(sallie\s*mae|nelnet|mohela|aidvantage|navient|edfinancial|student\s*loan|sofi\s*loan|dept\s*of\s*ed|honda\s*(?:pmt|financial)|toyota\s*financial|lexus\s*financial|ally\s*auto|ford\s*credit|gm\s*financial|chase\s*auto|tesla\s*finance|subaru\s*motors|bmw\s*(?:fs|financial)|mercedes\s*benz\s*financial|hyundai\s*motor\s*finance|kia\s*motors\s*finance|auto\s*loan|car\s*lease|lease\s*pmt)\b/i,
    category: "Loans & Debt",
  },
  { pattern: /\b(trader\s*joe|whole\s*foods|kroger|safeway|publix|aldi|wegmans|costco(?!\s*gas)|sprouts|ralphs|vons|heb|instacart|grocery|groceries|supermarket|farmers\s*market)\b/i, category: "Groceries" },
  { pattern: /\b(chipotle|sweetgreen|starbucks|blue\s*bottle|philz|mcdonald|chick-fil-a|in-n-out|shake\s*shack|dunkin|wendy'?s|taco\s*bell|panda\s*express|doordash|uber\s*eats|grubhub|cava|panera|boston\s*market|cafe|coffee|bakery|pizza|sushi|taco|burger|restaurant|bistro|bar|grill|diner|dinner|lunch)\b/i, category: "Dining" },
  { pattern: /\b(uber(?!\s*eats)|lyft|waymo|shell|chevron|exxon|mobil|arco|bp\b|costco\s*gas|gas\s*station|fuel|parking|parkmobile|spothero|mta|bart|caltrain|clipper|metro|toll|fastrak|ezpass|autozone|jiffy\s*lube|geico|progressive|state\s*farm|aaa\b)\b/i, category: "Transportation" },
  { pattern: /\b(pg&e|coned|edison|water\s*district|electric|gas\s*co|sewer|trash|waste\s*mgmt|xfinity|comcast|spectrum|att|at&t|verizon|t-mobile|mint\s*mobile|sonic\s*fiber|lemonade\s*ins|insurance)\b/i, category: "Utilities" },
  { pattern: /\b(amazon(?!\s*prime)|amzn|target|walmart|best\s*buy|apple\s*store|ikea|home\s*depot|lowe'?s|nike|uniqlo|zara|nordstrom|sephora|etsy|ebay|rei\b|lululemon|world\s*market)\b/i, category: "Shopping" },
  { pattern: /\b(cvs|walgreens|rite\s*aid|pharmacy|kaiser|one\s*medical|dental|dentist|optometry|hospital|clinic|quest\s*diag|labcorp|therapy|doctor)\b/i, category: "Health" },
  { pattern: /\b(amc\b|regal\b|ticketmaster|stubhub|steam\b|playstation|nintendo|xbox|bowling|concert|museum|cinema|golf)\b/i, category: "Entertainment" },
  { pattern: /\b(united|delta|american\s*air|southwest|jetblue|alaska\s*air|airbnb|marriott|hilton|hyatt|expedia|booking\.com|hotel|hertz|avis|turo|flight|travel)\b/i, category: "Travel" },
  { pattern: /\b(vanguard|fidelity|schwab|robinhood|wealthfront|betterment|coinbase|etrade|merrill)\b/i, category: "Investments" },
  { pattern: /\b(interest\s*charge|late\s*fee|overdraft|monthly\s*service\s*fee|atm\s*fee|foreign\s*transaction\s*fee|annual\s*membership\s*fee)\b/i, category: "Fees & Interest" },
];

const NON_REFUND_OFFSET_CATEGORIES = new Set<CategoryName>([
  "Income",
  "Transfer",
  "Other",
  "Investments",
]);

export interface CategorizationResult {
  category: CategoryName;
  isTransfer: boolean;
  /** Populated automatically when a merchant inflow (e.g. retail/travel return) should net against an expense category instead of inflating Income. */
  suggestedOffsetCategory?: CategoryName | null;
}

function mapPlaidPfcCategory(primary: string, detailed: string): CategoryName | null {
  switch (primary) {
    case "RENT_AND_UTILITIES":
      return detailed.includes("RENT") ? "Housing" : "Utilities";
    case "HOME_IMPROVEMENT":
      return "Housing";
    case "FOOD_AND_DRINK":
      return detailed.includes("GROCERIES") ? "Groceries" : "Dining";
    case "TRANSPORTATION":
      return "Transportation";
    case "TRAVEL":
      return "Travel";
    case "GENERAL_MERCHANDISE":
      return "Shopping";
    case "MEDICAL":
      return "Health";
    case "ENTERTAINMENT":
      return detailed.includes("TV_AND_MOVIES") || detailed.includes("MUSIC_AND_AUDIO")
        ? "Subscriptions"
        : "Entertainment";
    case "PERSONAL_CARE":
      return detailed.includes("GYMS_AND_FITNESS") ? "Subscriptions" : "Personal";
    case "BANK_FEES":
      return "Fees & Interest";
    case "LOAN_PAYMENTS":
      return detailed.includes("MORTGAGE") ? "Housing" : "Loans & Debt";
    case "GENERAL_SERVICES":
      if (detailed.includes("INSURANCE")) return "Utilities";
      if (detailed.includes("AUTOMOTIVE")) return "Transportation";
      return "Personal";
    case "GOVERNMENT_AND_NON_PROFIT":
      return detailed.includes("FINES") ? "Fees & Interest" : "Personal";
    default:
      return null;
  }
}

/**
 * Maps Plaid's Personal Finance Category (PFC v2) + merchant keywords + user custom rules
 * into clean Rocket Money-style categories, flags internal transfers/CC payments,
 * and identifies retail/service refunds so they net against spending instead of inflating Income.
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
  const normalizedKey = normalizeMerchant(input.name, input.merchantName).key;
  const primary = (input.plaidPrimary ?? "").toUpperCase();
  const detailed = (input.plaidDetailed ?? "").toUpperCase();

  // 1. User-defined rules always win first
  if (input.rules && input.rules.length > 0) {
    const lowerText = text.toLowerCase();
    for (const rule of input.rules) {
      const pat = rule.pattern.toLowerCase();
      if (lowerText.includes(pat) || normalizedKey.includes(pat)) {
        if (rule.isTransfer || rule.category === "Transfer") {
          return { category: "Transfer", isTransfer: true };
        }
        // If money comes IN (<0) from a merchant ruled under an expense category (e.g. a Zara return),
        // treat it as a refund offset against that category unless explicitly payroll/income.
        if (
          input.amount < 0 &&
          !NON_REFUND_OFFSET_CATEGORIES.has(rule.category) &&
          !isLikelyTrueIncomeDescriptor(text) &&
          primary !== "INCOME"
        ) {
          return {
            category: "Income",
            isTransfer: false,
            suggestedOffsetCategory: rule.category,
          };
        }
        return {
          category: rule.category,
          isTransfer: false,
        };
      }
    }
  }

  // 2. Detect internal transfers & credit card bill payments (critical for accurate Gain/Loss!)
  const isExplicitP2pApp =
    /\b(venmo|zelle|cash\s*app|apple\s*cash)\b/i.test(text) &&
    !/\b(cashout|cash\s*out|standard\s*transfer|instant\s*transfer|bank\s*transfer|add\s*money|reload)\b/i.test(
      text
    );

  const isBankOrBrokerageTransfer =
    !isExplicitP2pApp &&
    /\b(schwab|fidelity|fid\s*bkg|vanguard|everbank|chase|bank\s*of\s*america|wells\s*fargo|capital\s*one|citi\s*bank|ally\s*bank|marcus|wealthfront|betterment|robinhood|coinbase|etrade|merrill|savings|checking)\b/i.test(
      text
    );

  const isP2P = !isBankOrBrokerageTransfer && isExplicitP2pApp;

  const hasInterestOrDividendSignal =
    detailed.includes("INTEREST") ||
    detailed.includes("DIVIDEND") ||
    /\b(interest|dividend|yield)\b/i.test(text);

  if (
    primary === "TRANSFER_IN" ||
    primary === "TRANSFER_OUT" ||
    detailed.includes("CREDIT_CARD_PAYMENT") ||
    (TRANSFER_KEYWORDS.some((rx) => rx.test(text)) &&
      !(input.amount < 0 && (hasInterestOrDividendSignal || isLikelyTrueIncomeDescriptor(text))))
  ) {
    if (!isP2P) {
      return { category: "Transfer", isTransfer: true };
    }
  }

  // 3. Explicit Income detection (payroll, direct deposit, interest, dividend, P2P inflows)
  const isSpecificIncomeType =
    detailed.includes("WAGES") ||
    detailed.includes("DIVIDEND") ||
    detailed.includes("INTEREST") ||
    detailed.includes("TAX_REFUND") ||
    detailed.includes("RETIREMENT");

  if (
    primary === "INCOME" &&
    (isSpecificIncomeType ||
      !isBankOrBrokerageTransfer ||
      isLikelyTrueIncomeDescriptor(text) ||
      hasInterestOrDividendSignal)
  ) {
    return { category: "Income", isTransfer: false };
  }

  const resolvedFromSub = KNOWN_SUBSCRIPTION_PATTERNS.some((rx) => rx.test(text))
    ? /\b(verizon|t-mobile|at&t|comcast|xfinity|spectrum|starlink)\b/i.test(text)
      ? ("Utilities" as CategoryName)
      : ("Subscriptions" as CategoryName)
    : null;

  const resolvedFromPfc = primary ? mapPlaidPfcCategory(primary, detailed) : null;

  let resolvedFromKeyword: CategoryName | null = null;
  for (const entry of KEYWORD_CATEGORY_MAP) {
    if (entry.pattern.test(text)) {
      resolvedFromKeyword = entry.category;
      break;
    }
  }

  const candidateExpenseCategory = resolvedFromSub ?? resolvedFromPfc ?? resolvedFromKeyword;

  // Non-P2P inflows (amount < 0)
  if (input.amount < 0) {
    if (isLikelyTrueIncomeDescriptor(text) || hasInterestOrDividendSignal) {
      return { category: "Income", isTransfer: false };
    }
    // Consumer P2P inflows stay "Income" by default; `reviewQueue` can offer a 1-click split/payback match
    if (isP2P) {
      return { category: "Income", isTransfer: false };
    }
    // Retail/travel/dining merchant returns or statement credits automatically suggest refund netting
    if (candidateExpenseCategory && !NON_REFUND_OFFSET_CATEGORIES.has(candidateExpenseCategory)) {
      return {
        category: "Income",
        isTransfer: false,
        suggestedOffsetCategory: candidateExpenseCategory,
      };
    }
    // Unlabeled deposits from your own banks or brokerages (without interest/dividend/income keywords) are transfers
    if (isBankOrBrokerageTransfer) {
      return { category: "Transfer", isTransfer: true };
    }
    return { category: "Income", isTransfer: false };
  }

  // Outflows / expenses (amount >= 0)
  if (resolvedFromSub) {
    return { category: resolvedFromSub, isTransfer: false };
  }
  if (resolvedFromPfc) {
    return { category: resolvedFromPfc, isTransfer: false };
  }
  if (resolvedFromKeyword) {
    return { category: resolvedFromKeyword, isTransfer: false };
  }

  // 7. P2P person-to-person outflows without a specific memo keyword
  if (isP2P && input.amount > 0) {
    return { category: "P2P & Sent", isTransfer: false };
  }

  return { category: "Other", isTransfer: false };
}
