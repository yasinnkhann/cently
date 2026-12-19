/**
 * Ask Cently — free, private, instant natural-language questions over your own data.
 *
 * Two layers:
 *  1. `parseAskQuestion` turns plain English ("uber since august", "why was november higher?")
 *     into a structured `AskQuery` using deterministic rules (no AI, no network).
 *  2. `runAskQuery` answers a structured query with exact math from your transactions,
 *     recurring streams, budgets, and balances. The optional AI fallback calls this same
 *     function as a tool, so numbers always come from code, never from the model.
 */
import type {
  AccountLiabilityRecord,
  AccountRecord,
  BudgetRecord,
  CategoryName,
  FinancialGoalRecord,
  ManualAssetRecord,
  MonthlySummary,
  NetWorthSnapshotRecord,
  NetWorthSummary,
  PlannedEventRecord,
  RecurringStream,
  SafeToSpendSummary,
  TransactionRecord,
} from "@/types/finance";
import { projectFutureCashFlow } from "@/lib/futureForecast";
import { formatCurrency } from "@/lib/format";

export const ASK_INTENTS = [
  "spend_total",
  "income_total",
  "top_merchants",
  "top_categories",
  "largest_purchases",
  "compare_months",
  "subscriptions",
  "price_hikes",
  "upcoming_bills",
  "safe_to_spend",
  "net_worth",
  "budget_status",
  "afford",
  "cashflow_forecast",
] as const;

export type AskIntent = (typeof ASK_INTENTS)[number];

export interface AskQuery {
  intent: AskIntent;
  /** Inclusive YYYY-MM-DD bounds. */
  from?: string | null;
  to?: string | null;
  merchant?: string | null;
  category?: CategoryName | null;
  amount?: number | null;
  /** YYYY-MM months for compare_months (A = focus month, B = baseline). */
  monthA?: string | null;
  monthB?: string | null;
  /** Target future month YYYY-MM for cashflow_forecast. */
  targetMonth?: string | null;
  /** Optional months ahead for cashflow_forecast. */
  monthsAhead?: number | null;
  limit?: number | null;
}

export interface AskContext {
  todayIso: string;
  transactions: TransactionRecord[];
  recurringExpenses: RecurringStream[];
  recurringIncome?: RecurringStream[];
  priceHikes: RecurringStream[];
  safeToSpend: SafeToSpendSummary;
  netWorth: NetWorthSummary;
  netWorthHistory?: NetWorthSnapshotRecord[];
  budgets: BudgetRecord[];
  allCategories: CategoryName[];
  categoryBreakdown?: Array<{ category: CategoryName; effectiveBudgetLimit: number | null }>;
  accounts?: AccountRecord[];
  liabilities?: AccountLiabilityRecord[];
  manualAssets?: ManualAssetRecord[];
  goals?: FinancialGoalRecord[];
  monthlyHistory?: MonthlySummary[];
  plannedEvents?: PlannedEventRecord[];
}

export interface AskStat {
  label: string;
  value: number;
  kind: "money" | "count" | "percent" | "months";
  tone?: "good" | "bad" | "neutral";
}

export interface AskRow {
  label: string;
  sublabel?: string;
  amount: number;
  /** Optional signed change (for comparisons). */
  delta?: number;
}

export interface AskTxLite {
  id: string;
  date: string;
  name: string;
  amount: number;
  category: CategoryName;
  accountName: string;
}

export interface AskJump {
  search?: string;
  category?: CategoryName;
  dateFrom?: string;
  dateTo?: string;
}

export interface AskAnswer {
  handled: boolean;
  intent: AskIntent | null;
  title: string;
  summary: string;
  periodLabel: string | null;
  stats: AskStat[];
  rows: AskRow[];
  rowsTitle?: string;
  transactions: AskTxLite[];
  jump: AskJump | null;
  openWhatIfAmount: number | null;
  followUps: string[];
}

export interface AskApiResponse {
  answer: AskAnswer;
  source: "local" | "ai";
  model?: string;
  aiNotice?: string;
}

export interface ParsedAsk {
  query: AskQuery | null;
  periodLabel: string | null;
  periodIsDefault: boolean;
  /** Raw subject term the user typed (merchant or category words). */
  term: string | null;
}

/* ------------------------------------------------------------------ */
/* Date helpers                                                         */
/* ------------------------------------------------------------------ */

const MONTHS: Record<string, number> = {
  january: 1, jan: 1,
  february: 2, feb: 2,
  march: 3, mar: 3,
  april: 4, apr: 4,
  may: 5,
  june: 6, jun: 6,
  july: 7, jul: 7,
  august: 8, aug: 8,
  september: 9, sept: 9, sep: 9,
  october: 10, oct: 10,
  november: 11, nov: 11,
  december: 12, dec: 12,
};

const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
const MONTH_RE =
  "(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept|sep|oct|nov|dec)";

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function isoFromParts(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function addDays(iso: string, delta: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  return isoFromParts(y, m, d + delta);
}

function lastDayOfMonth(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return isoFromParts(y, m + 1, 0);
}

function prevMonthKey(ym: string): string {
  const [y, m] = ym.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${pad(m - 1)}`;
}

function shiftMonthKey(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}`;
}

function parseFutureTarget(
  q: string,
  todayIso: string
): { targetMonth: string; label: string } | null {
  const ty = Number(todayIso.slice(0, 4));
  const curYm = todayIso.slice(0, 7);

  if (/\b(?:end of|by the end of|by)\s+next year\b|\bnext year\b/.test(q)) {
    const ym = `${ty + 1}-12`;
    return { targetMonth: ym, label: `Through Dec ${ty + 1}` };
  }
  if (/\b(?:end of this year|by the end of this year|by year[- ]end|year[- ]end)\b/.test(q)) {
    const ym = `${ty}-12`;
    return { targetMonth: ym, label: `Through Dec ${ty}` };
  }
  const inMonths = /\b(?:in|over the next|next|for the next)\s+(\d{1,2})\s+months?\b|\b(\d{1,2})\s+months?\s+from\s+now\b/.exec(q);
  if (inMonths) {
    const n = Math.max(1, Math.min(60, Number(inMonths[1] ?? inMonths[2])));
    const ym = shiftMonthKey(curYm, n);
    return { targetMonth: ym, label: `Next ${n} month${n === 1 ? "" : "s"} (to ${monthLabel(ym, true).slice(0, 3)} ${ym.slice(0, 4)})` };
  }
  const inYears = /\b(?:in|over the next|next)\s+(\d{1})\s+years?\b|\b(\d{1})\s+years?\s+from\s+now\b/.exec(q);
  if (inYears) {
    const n = Math.max(1, Math.min(5, Number(inYears[1] ?? inYears[2])));
    const ym = shiftMonthKey(curYm, n * 12);
    return { targetMonth: ym, label: `Next ${n} year${n === 1 ? "" : "s"} (to ${monthLabel(ym, true).slice(0, 3)} ${ym.slice(0, 4)})` };
  }
  const byMonthYear = new RegExp(`\\b(?:by|end of|through|until|in)\\s+${MONTH_RE}\\s+(20\\d{2})\\b`).exec(q);
  if (byMonthYear) {
    const mNum = MONTHS[byMonthYear[1]];
    const yr = Number(byMonthYear[2]);
    if (mNum) {
      const ym = `${yr}-${pad(mNum)}`;
      if (ym > curYm) {
        return { targetMonth: ym, label: `Through ${monthLabel(ym, true).slice(0, 3)} ${yr}` };
      }
    }
  }
  const byFutureYear = /\b(?:end of|by|through|until|in)\s+(20\d{2})\b/.exec(q);
  if (byFutureYear) {
    const yr = Number(byFutureYear[1]);
    if (yr > ty) {
      const ym = `${yr}-12`;
      return { targetMonth: ym, label: `Through Dec ${yr}` };
    }
  }
  return null;
}

function monthLabel(ym: string, includeYear = false): string {
  const [y, m] = ym.split("-").map(Number);
  return includeYear ? `${MONTH_NAMES[m - 1]} ${y}` : MONTH_NAMES[m - 1];
}

function shortDate(iso: string): string {
  const [, m, d] = iso.split("-").map(Number);
  return `${MONTH_NAMES[m - 1].slice(0, 3)} ${d}`;
}

function minIso(a: string, b: string): string {
  return a < b ? a : b;
}

/** Most recent occurrence of a month (<= current month) when no year is given. */
function resolveMonth(monthNum: number, year: number | null, todayIso: string): string {
  const ty = Number(todayIso.slice(0, 4));
  const tm = Number(todayIso.slice(5, 7));
  const y = year ?? (monthNum > tm ? ty - 1 : ty);
  return `${y}-${pad(monthNum)}`;
}

function daysBetween(a: string, b: string): number {
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  return Math.round((tb - ta) / 86_400_000);
}

/* ------------------------------------------------------------------ */
/* Period parsing                                                       */
/* ------------------------------------------------------------------ */

interface PeriodMatch {
  from: string;
  to: string;
  label: string;
  span: [number, number];
}

function parsePeriod(q: string, todayIso: string): PeriodMatch | null {
  const ty = Number(todayIso.slice(0, 4));
  const curYm = todayIso.slice(0, 7);

  const tryRe = (
    re: RegExp,
    build: (m: RegExpExecArray) => Omit<PeriodMatch, "span"> | null
  ): PeriodMatch | null => {
    const m = re.exec(q);
    if (!m) return null;
    const built = build(m);
    if (!built) return null;
    return { ...built, span: [m.index, m.index + m[0].length] };
  };

  const monthToken = (word: string, yearStr?: string): string | null => {
    const n = MONTHS[word];
    if (!n) return null;
    return resolveMonth(n, yearStr ? Number(yearStr) : null, todayIso);
  };

  const rules: Array<() => PeriodMatch | null> = [
    () =>
      tryRe(/\b(all[- ]time|ever|overall|since (?:the )?beginning|in total)\b/, () => ({
        from: "1900-01-01",
        to: todayIso,
        label: "All time",
      })),
    () =>
      tryRe(
        new RegExp(`\\b(?:between|from)\\s+${MONTH_RE}(?:\\s+(\\d{4}))?\\s+(?:and|to|through|thru|-)\\s+${MONTH_RE}(?:\\s+(\\d{4}))?\\b`),
        (m) => {
          let a = monthToken(m[1], m[2]);
          const bMonth = MONTHS[m[3]];
          if (!a || !bMonth) return null;
          let b = m[4] ? `${m[4]}-${pad(bMonth)}` : `${a.slice(0, 4)}-${pad(bMonth)}`;
          if (b < a) {
            if (!m[2] && !m[4] && `${Number(a.slice(0, 4)) + 1}-${pad(bMonth)}` > todayIso.slice(0, 7)) {
              a = `${Number(b.slice(0, 4)) - 1}-${a.slice(5, 7)}`;
            } else {
              b = `${Number(a.slice(0, 4)) + 1}-${pad(bMonth)}`;
            }
          }
          const includeYear = a.slice(0, 4) !== b.slice(0, 4);
          return {
            from: `${a}-01`,
            to: minIso(lastDayOfMonth(b), todayIso),
            label: `${monthLabel(a, includeYear)} – ${monthLabel(b, includeYear)}`,
          };
        }
      ),
    () => tryRe(/\btoday\b/, () => ({ from: todayIso, to: todayIso, label: "Today" })),
    () =>
      tryRe(/\byesterday\b/, () => {
        const y = addDays(todayIso, -1);
        return { from: y, to: y, label: "Yesterday" };
      }),
    () =>
      tryRe(/\bthis week\b/, () => {
        const dow = new Date(`${todayIso}T00:00:00Z`).getUTCDay();
        const monday = addDays(todayIso, -((dow + 6) % 7));
        return { from: monday, to: todayIso, label: "This week" };
      }),
    () =>
      tryRe(/\blast week\b/, () => {
        const dow = new Date(`${todayIso}T00:00:00Z`).getUTCDay();
        const monday = addDays(todayIso, -((dow + 6) % 7) - 7);
        return { from: monday, to: addDays(monday, 6), label: "Last week" };
      }),
    () =>
      tryRe(/\b(this month|month to date|mtd|so far this month)\b/, () => ({
        from: `${curYm}-01`,
        to: todayIso,
        label: `${monthLabel(curYm)} (so far)`,
      })),
    () =>
      tryRe(/\b(last|previous|prior) month\b/, () => {
        const pm = prevMonthKey(curYm);
        return { from: `${pm}-01`, to: lastDayOfMonth(pm), label: monthLabel(pm) };
      }),
    () =>
      tryRe(/\b(this year|year to date|ytd|so far this year)\b/, () => ({
        from: `${ty}-01-01`,
        to: todayIso,
        label: `${ty} (so far)`,
      })),
    () =>
      tryRe(/\b(last|previous|prior) year\b/, () => ({
        from: `${ty - 1}-01-01`,
        to: `${ty - 1}-12-31`,
        label: String(ty - 1),
      })),
    () =>
      tryRe(/\b(?:last|past|previous|over the last|in the last)\s+(\d{1,3})\s+(day|week|month|year)s?\b/, (m) => {
        const n = Number(m[1]);
        const unit = m[2];
        const days = unit === "day" ? n : unit === "week" ? n * 7 : unit === "month" ? n * 30 : n * 365;
        return { from: addDays(todayIso, -(days - 1)), to: todayIso, label: `Last ${n} ${unit}${n === 1 ? "" : "s"}` };
      }),
    () =>
      tryRe(/\b(?:past|last)\s+(30|60|90)\b/, (m) => {
        const n = Number(m[1]);
        return { from: addDays(todayIso, -(n - 1)), to: todayIso, label: `Last ${n} days` };
      }),
    () =>
      tryRe(new RegExp(`\\bsince\\s+${MONTH_RE}(?:\\s+(\\d{4}))?\\b`), (m) => {
        const ym = monthToken(m[1], m[2]);
        if (!ym) return null;
        return { from: `${ym}-01`, to: todayIso, label: `Since ${monthLabel(ym, ym.slice(0, 4) !== String(ty))}` };
      }),
    () =>
      tryRe(/\bsince\s+(20\d{2})\b/, (m) => ({ from: `${m[1]}-01-01`, to: todayIso, label: `Since ${m[1]}` })),
    () =>
      tryRe(new RegExp(`\\b(?:(in|during|for|of|over)\\s+)?${MONTH_RE}(?:\\s+(\\d{4}))?\\b`), (m) => {
        // "may" is too ambiguous on its own ("may I…"); require a preposition or a year.
        if (m[2] === "may" && !m[1] && !m[3]) return null;
        // "mar"/"dec"/"jun" etc. need to be standalone words, which \b handles.
        const ym = monthToken(m[2], m[3]);
        if (!ym) return null;
        const isCurrent = ym === curYm;
        return {
          from: `${ym}-01`,
          to: minIso(lastDayOfMonth(ym), todayIso),
          label: `${monthLabel(ym, Number(ym.slice(0, 4)) !== ty)}${isCurrent ? " (so far)" : ""}`,
        };
      }),
    () =>
      tryRe(/\b(?:in|during|for)?\s*(20\d{2})\b/, (m) => {
        const y = Number(m[1]);
        if (y > ty) return null;
        return {
          from: `${y}-01-01`,
          to: y === ty ? todayIso : `${y}-12-31`,
          label: y === ty ? `${y} (so far)` : String(y),
        };
      }),
  ];

  for (const rule of rules) {
    const hit = rule();
    if (hit) return hit;
  }
  return null;
}

/** All explicit month mentions in order, for comparisons ("november vs october"). */
function findMonthMentions(q: string, todayIso: string): string[] {
  const re = new RegExp(`\\b${MONTH_RE}(?:\\s+(\\d{4}))?\\b`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(q))) {
    if (m[1] === "may" && !m[2] && !/\b(in|during|for|of|vs|versus|and|than|to)\s+$/.test(q.slice(0, m.index))) {
      continue;
    }
    const n = MONTHS[m[1]];
    if (n) out.push(resolveMonth(n, m[2] ? Number(m[2]) : null, todayIso));
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Category + merchant resolution                                       */
/* ------------------------------------------------------------------ */

const CATEGORY_SYNONYMS: Array<[RegExp, CategoryName]> = [
  [/\b(dining|restaurants?|eating out|eat out|takeout|take-out|food delivery|fast food|dinners?|lunch(es)?)\b/, "Dining"],
  [/\b(groceries|grocery|supermarkets?)\b/, "Groceries"],
  [/\b(subscriptions?|streaming)\b/, "Subscriptions"],
  [/\b(transportation|transport|gas|fuel|parking|tolls?|rideshare|rides)\b/, "Transportation"],
  [/\b(rent|mortgage|housing|hoa)\b/, "Housing"],
  [/\b(utilities|utility|electric(ity)?|water bill|internet|phone bill|cell phone)\b/, "Utilities"],
  [/\b(shopping|clothes|clothing|retail)\b/, "Shopping"],
  [/\b(health|medical|doctors?|pharmacy|dental|dentist|gym|fitness)\b/, "Health"],
  [/\b(entertainment|movies?|concerts?|games?|gaming)\b/, "Entertainment"],
  [/\b(travel|flights?|hotels?|airbnb|vacations?|trips?)\b/, "Travel"],
  [/\b(personal care|haircuts?|personal)\b/, "Personal"],
  [/\b(loans?|debt|car payment|auto loan|lease)\b/, "Loans & Debt"],
  [/\b(p2p|venmo|zelle|sent money)\b/, "P2P & Sent"],
  [/\b(fees?|interest charges?|interest)\b/, "Fees & Interest"],
  [/\b(investments?|investing|brokerage)\b/, "Investments"],
];

function resolveCategory(term: string, allCategories: CategoryName[], strict = false): CategoryName | null {
  const t = term.trim().toLowerCase();
  if (!t) return null;
  for (const c of allCategories) {
    if (c.toLowerCase() === t) return c;
  }
  for (const [re, cat] of CATEGORY_SYNONYMS) {
    if (!allCategories.includes(cat) || !re.test(t)) continue;
    // Strict: the synonym must cover the whole term ("dining", "eating out"), not just one word ("uber trips").
    if (strict && t.replace(new RegExp(re.source, "g"), "").trim() !== "") continue;
    return cat;
  }
  if (strict) return null;
  for (const c of allCategories) {
    const cl = c.toLowerCase();
    if (cl.length >= 4 && (t.includes(cl) || cl.startsWith(t))) return c;
  }
  return null;
}

function txHaystack(tx: TransactionRecord): string {
  return `${tx.name} ${tx.merchantName ?? ""} ${tx.normalizedMerchant ?? ""}`.toLowerCase();
}

function matchesMerchant(tx: TransactionRecord, term: string): boolean {
  const t = term.toLowerCase().trim();
  if (!t) return false;
  const hay = txHaystack(tx);
  if (hay.includes(t)) return true;
  const squashed = t.replace(/[\s'.&-]+/g, "");
  return squashed.length >= 3 && hay.replace(/[\s'.&-]+/g, "").includes(squashed);
}

function displayMerchant(tx: TransactionRecord): string {
  return (tx.merchantName && tx.merchantName.trim()) || tx.name;
}

const STOP_WORDS = new Set([
  "how", "much", "many", "did", "do", "does", "i", "i've", "ive", "my", "me", "we", "our", "spend", "spent",
  "spending", "pay", "paid", "the", "a", "an", "on", "at", "for", "to", "from", "with", "in", "of", "total",
  "what", "whats", "what's", "is", "was", "are", "were", "have", "has", "been", "so", "far", "money", "cost",
  "costs", "show", "list", "tell", "give", "times", "time", "go", "went", "buy", "bought", "purchases",
  "purchase", "charges", "transactions", "expenses", "all", "and", "or", "it", "this", "that", "there", "you",
  "please", "can", "could", "would", "average", "avg", "per", "month", "monthly", "week", "weekly", "year",
  "yearly", "since", "during", "last", "past", "about", "roughly", "approximately", "dollars", "usd",
  "should", "would", "will", "i'm", "im", "am", "get", "got", "any", "some", "really", "ever", "up",
]);

function extractSubjectTerm(qNoPeriod: string): string | null {
  const cleaned = qNoPeriod.replace(/\$?\d[\d,]*(\.\d+)?\s*(k|dollars?)?/g, " ").replace(/[?!.,"]/g, " ");
  const prep = /\b(?:on|at|for|from|with|to|into)\s+([a-z0-9][a-z0-9&'.\- ]*?)\s*(?:\b(?:in|during|over|so|vs|versus|compared|and|this|last|since|before|after|per|each|every)\b|$)/.exec(
    cleaned
  );
  let candidate = prep?.[1] ?? null;
  const suffix = /\b([a-z0-9][a-z0-9&'.\- ]*?)\s+(?:spending|spend|spent|expenses|costs|bills?|purchases|charges|transactions|orders?)\b/.exec(
    cleaned
  );
  const toTerm = (source: string | null | undefined): string | null => {
    if (!source) return null;
    const words = source
      .split(/\s+/)
      .map((w) => w.trim())
      .filter((w) => w && !STOP_WORDS.has(w));
    const term = words.join(" ").trim();
    return term.length >= 2 ? term : null;
  };
  candidate = toTerm(candidate) ?? toTerm(suffix?.[1]) ?? toTerm(cleaned);
  return candidate;
}

function extractAmount(q: string): number | null {
  const m = /\$\s?(\d[\d,]*(?:\.\d{1,2})?)\s*(k)?\b|\b(\d[\d,]*(?:\.\d{1,2})?)\s*(k|dollars|bucks)\b/.exec(q);
  if (!m) {
    const bare = /\bafford\b[^0-9]*(\d[\d,]{2,}(?:\.\d{1,2})?)/.exec(q);
    return bare ? Number(bare[1].replace(/,/g, "")) : null;
  }
  const raw = (m[1] ?? m[3] ?? "").replace(/,/g, "");
  const k = (m[2] ?? m[4]) === "k";
  const n = Number(raw);
  if (!Number.isFinite(n)) return null;
  return k ? n * 1000 : n;
}

/* ------------------------------------------------------------------ */
/* Question parser                                                      */
/* ------------------------------------------------------------------ */

export function parseAskQuestion(
  question: string,
  ctx: Pick<AskContext, "todayIso" | "allCategories" | "transactions">
): ParsedAsk {
  const q = ` ${question.toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim()} `;
  const todayIso = ctx.todayIso;
  const curYm = todayIso.slice(0, 7);
  const period = parsePeriod(q, todayIso);
  const qNoPeriod = period ? `${q.slice(0, period.span[0])} ${q.slice(period.span[1])}` : q;
  const amount = extractAmount(q);
  const has = (re: RegExp) => re.test(q);

  const base = (intent: AskIntent, extra: Partial<AskQuery> = {}, defaultPeriod?: { from: string; to: string; label: string }): ParsedAsk => {
    const p = period ?? defaultPeriod ?? null;
    return {
      query: { intent, from: p?.from ?? null, to: p?.to ?? null, ...extra },
      periodLabel: p?.label ?? null,
      periodIsDefault: !period && Boolean(defaultPeriod),
      term: null,
    };
  };

  const thisMonth = { from: `${curYm}-01`, to: todayIso, label: `${monthLabel(curYm)} (so far)` };
  const thisYear = { from: `${todayIso.slice(0, 4)}-01-01`, to: todayIso, label: `${todayIso.slice(0, 4)} (so far)` };

  // 1. Affordability → hand off to the simulator with the amount.
  if (has(/\bafford\b|\bshould i (buy|get|spend)\b|\bcan i (buy|spend|get)\b/) && amount && amount > 0) {
    return base("afford", { amount });
  }

  // 1b. Future cash flow & loan payoff outlook ("by end of next year", "when will my loan be paid off")
  const futureTarget = parseFutureTarget(q, todayIso);
  const asksForecastWord = has(
    /\b(make|making|save|saved|saving|savings|have|left|keep|keeping|net|net worth|cash|forecast|project|projected|outlook|finish|finished|pay ?off|paid off|payoff|debt[- ]free|free up|freed|expect)\b/
  );
  const asksLoanPayoffDirect = has(
    /\b(when (?:will|is|am)|how long until)\b.*\b(loans?|debts?|paid off|pay ?off|debt[- ]free|finished)\b/
  );
  if (
    (futureTarget && asksForecastWord && !has(/\b(upcoming|due|bills?)\b/)) ||
    asksLoanPayoffDirect
  ) {
    const targetMonth = futureTarget?.targetMonth ?? shiftMonthKey(curYm, 24);
    const label = futureTarget?.label ?? "Next 24 months";
    return {
      query: { intent: "cashflow_forecast", targetMonth },
      periodLabel: label,
      periodIsDefault: !futureTarget,
      term: null,
    };
  }

  // 2. Comparisons / "why was X higher"
  if (
    has(/\b(compare|comparison|vs\.?|versus|what changed|why (was|is|did)|higher|lower|more than|less than|went up|go up|increase[ds]?|jump(ed)?)\b/) &&
    !has(/\b(subscriptions?|price|bills?|recurring)\b/)
  ) {
    const months = findMonthMentions(q, todayIso);
    let a: string;
    let b: string;
    if (months.length >= 2) {
      // Focus on the later month, using the earlier one as the baseline.
      [a, b] = months[0] >= months[1] ? [months[0], months[1]] : [months[1], months[0]];
    } else if (months.length === 1) {
      a = months[0];
      b = prevMonthKey(a);
    } else if (has(/\blast month\b/) && !has(/\bthis month\b/)) {
      a = prevMonthKey(curYm);
      b = prevMonthKey(a);
    } else {
      a = curYm;
      b = prevMonthKey(curYm);
    }
    const subjectRaw = extractSubjectTerm(
      qNoPeriod.replace(
        /\b(compare|comparison|vs\.?|versus|what|changed|why|was|is|did|higher|lower|more|less|than|went|up|go|increase[ds]?|jump(?:ed)?|my|spending|spend|spent)\b/g,
        " "
      )
    );
    const scopedCategory = subjectRaw ? resolveCategory(subjectRaw, ctx.allCategories, true) : null;
    const scopedMerchant =
      !scopedCategory &&
      subjectRaw &&
      subjectRaw.length >= 3 &&
      ctx.transactions.some((tx) => matchesMerchant(tx, subjectRaw))
        ? subjectRaw
        : null;
    return {
      query: {
        intent: "compare_months",
        monthA: a,
        monthB: b,
        ...(scopedCategory ? { category: scopedCategory } : {}),
        ...(scopedMerchant ? { merchant: scopedMerchant } : {}),
      },
      periodLabel: null,
      periodIsDefault: false,
      term: scopedMerchant,
    };
  }

  // 3. Recurring
  if (has(/\b(price (hike|increase)s?|went up|raised|more expensive|increased)\b/) && has(/\b(subscriptions?|bills?|recurring|price)\b/)) {
    return base("price_hikes");
  }
  if (has(/\b(upcoming|coming up|due|next) (bills?|payments?|charges?)\b|\bbills?\b.*\b(due|coming|upcoming)\b|\bwhat('s| is) due\b/)) {
    const days = has(/\bthis week\b|\b7 days\b/) ? 7 : has(/\bnext week\b|\b14 days\b|\btwo weeks\b/) ? 14 : 30;
    return {
      query: { intent: "upcoming_bills", from: todayIso, to: addDays(todayIso, days) },
      periodLabel: `Next ${days} days`,
      periodIsDefault: days === 30,
      term: null,
    };
  }
  if (has(/\b(subscriptions?|recurring (charges?|expenses?|payments?)|memberships?)\b/) && !has(/\bon subscriptions?\b.*\b(in|since|last)\b/)) {
    return base("subscriptions");
  }

  // 4. Balances & plans
  if (has(/\bsafe to spend\b|\bhow much (can|could) i (spend|use)\b|\bleft to spend\b|\bspending money\b|\bfree cash\b/)) {
    return base("safe_to_spend");
  }
  if (has(/\bnet ?worth\b|\bhow much am i worth\b|\btotal assets\b/)) {
    return base("net_worth");
  }
  if (has(/\bbudgets?\b|\bover budget\b|\bon track\b/)) {
    const term = extractSubjectTerm(qNoPeriod.replace(/\b(budgets?|over|under|on track|left|remaining)\b/g, " "));
    const category = term ? resolveCategory(term, ctx.allCategories) : null;
    return base("budget_status", { category }, thisMonth);
  }

  // 5. Lists
  const topN = /\btop\s+(\d{1,2})\b/.exec(q);
  const listLimit = topN ? Math.max(1, Math.min(25, Number(topN[1]))) : 10;
  if (has(/\b(largest|biggest|most expensive|large|big|top)\s+(\d{1,2}\s+)?(purchases?|transactions?|expenses?|charges?|spends?)\b/)) {
    return base("largest_purchases", { limit: listLimit }, thisMonth);
  }
  if (has(/\b(top|most|biggest|favorite|where do i)\b.*\b(merchants?|stores?|places?|shops?|companies|vendors?)\b|\bwho do i (pay|spend) the most\b/)) {
    return base("top_merchants", { limit: listLimit }, thisMonth);
  }
  if (has(/\b(categor(y|ies)|breakdown|where (does|did|is) (all )?my money (go|going)|where am i spending|(spend|spent|spending) (the )?most (money )?on)\b/)) {
    return base("top_categories", { limit: listLimit }, thisMonth);
  }

  // 6. Income
  if (has(/\b(income|earn(ed|ings)?|salary|paychecks?|got paid|make|made)\b/) && !has(/\b(spend|spent|spending)\b/)) {
    return base("income_total", {}, thisMonth);
  }

  // 7. Spend totals for a merchant/category ("how much on uber", "dining last month", "starbucks")
  const term = extractSubjectTerm(qNoPeriod);
  const looksLikeSpend = has(/\b(how much|spend|spent|spending|pay|paid|cost|total|times|how many|average)\b/);
  if (term) {
    const strictCategory = resolveCategory(term, ctx.allCategories, true);
    if (strictCategory) {
      return { ...base("spend_total", { category: strictCategory }, thisMonth), term };
    }
    // Try the full phrase, then shorter prefixes ("uber trips" → "uber").
    const words = term.split(" ");
    let merchantTerm: string | null = null;
    for (let n = words.length; n >= 1 && !merchantTerm; n -= 1) {
      const candidate = words.slice(0, n).join(" ");
      if (candidate.length < 3) continue;
      if (ctx.transactions.some((tx) => matchesMerchant(tx, candidate))) merchantTerm = candidate;
    }
    if (merchantTerm) {
      return { ...base("spend_total", { merchant: merchantTerm }, thisYear), term: merchantTerm };
    }
    const looseCategory = resolveCategory(term, ctx.allCategories);
    if (looseCategory) {
      return { ...base("spend_total", { category: looseCategory }, thisMonth), term };
    }
    if (looksLikeSpend) {
      // Unknown subject: still answer (likely "no matches") but let the caller decide on AI fallback.
      return { ...base("spend_total", { merchant: term }, thisYear), term };
    }
  } else if (looksLikeSpend) {
    return base("spend_total", {}, thisMonth);
  }

  return { query: null, periodLabel: period?.label ?? null, periodIsDefault: false, term };
}

/* ------------------------------------------------------------------ */
/* Money math (mirrors analyticsCore netting rules)                     */
/* ------------------------------------------------------------------ */

function effectiveExpense(tx: TransactionRecord): number {
  if (tx.amount <= 0) return 0;
  const owed = tx.iou && tx.iou.owedAmount > 0 ? Math.min(tx.amount, tx.iou.owedAmount) : 0;
  return Math.max(0, tx.amount - owed);
}

function splitScale(tx: TransactionRecord): number {
  if (tx.amount <= 0 || !tx.iou || tx.iou.owedAmount <= 0) return 1;
  return Math.max(0, tx.amount - Math.min(tx.amount, tx.iou.owedAmount)) / tx.amount;
}

function inRange(tx: TransactionRecord, from?: string | null, to?: string | null): boolean {
  if (from && tx.date < from) return false;
  if (to && tx.date > to) return false;
  return true;
}

function isCounted(tx: TransactionRecord): boolean {
  return !tx.isTransfer && !tx.isExcluded;
}

/** Signed spend contribution of a transaction to a category (refunds subtract). */
function categoryDeltas(tx: TransactionRecord): Array<[CategoryName, number]> {
  if (!isCounted(tx)) return [];
  if (tx.amount < 0) {
    return tx.offsetCategory ? [[tx.offsetCategory, -Math.abs(tx.amount)]] : [];
  }
  if (tx.amount === 0) return [];
  if (tx.splits && tx.splits.length > 0) {
    const scale = splitScale(tx);
    return tx.splits.map((s) => [s.category, Math.abs(s.amount) * scale] as [CategoryName, number]);
  }
  return [[(tx.userCategory ?? tx.category) as CategoryName, effectiveExpense(tx)]];
}

/** Net spend for a merchant match: purchases minus refunds (offset or non-Income credit) from the same merchant. */
function merchantSpendDelta(tx: TransactionRecord): number {
  if (!isCounted(tx)) return 0;
  if (tx.amount > 0) return effectiveExpense(tx);
  if (tx.amount < 0 && (tx.offsetCategory || tx.category !== "Income")) return -Math.abs(tx.amount);
  return 0;
}

function totalSpend(txs: TransactionRecord[], from: string, to: string): number {
  let sum = 0;
  for (const tx of txs) {
    if (!inRange(tx, from, to)) continue;
    for (const [, d] of categoryDeltas(tx)) sum += d;
  }
  return round2(Math.max(0, sum));
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function toLite(tx: TransactionRecord): AskTxLite {
  return {
    id: tx.id,
    date: tx.date,
    name: displayMerchant(tx),
    amount: tx.amount,
    category: (tx.userCategory ?? tx.category) as CategoryName,
    accountName: tx.accountName,
  };
}

function money(n: number): string {
  return formatCurrency(n, { decimals: Math.abs(n) >= 1000 ? 0 : 2 });
}

function pct(n: number): string {
  return `${n >= 0 ? "+" : ""}${Math.round(n)}%`;
}

function periodMonths(from: string, to: string): number {
  return Math.max(1, (daysBetween(from, to) + 1) / 30.44);
}

function emptyAnswer(partial: Partial<AskAnswer>): AskAnswer {
  return {
    handled: true,
    intent: null,
    title: "",
    summary: "",
    periodLabel: null,
    stats: [],
    rows: [],
    transactions: [],
    jump: null,
    openWhatIfAmount: null,
    followUps: [],
    ...partial,
  };
}

function labelForRange(from: string, to: string, todayIso: string): string {
  if (from === "1900-01-01") return "All time";
  const fy = from.slice(0, 4);
  const ty = to.slice(0, 4);
  if (from.slice(8) === "01" && from.slice(0, 7) === to.slice(0, 7)) {
    const ym = from.slice(0, 7);
    const sameYear = fy === todayIso.slice(0, 4);
    return `${monthLabel(ym, !sameYear)}${to === todayIso && ym === todayIso.slice(0, 7) ? " (so far)" : ""}`;
  }
  if (from.endsWith("-01-01") && (to.endsWith("-12-31") || to === todayIso) && fy === ty) {
    return to === todayIso ? `${fy} (so far)` : fy;
  }
  return `${shortDate(from)}${fy !== ty ? `, ${fy}` : ""} – ${shortDate(to)}${fy !== ty ? `, ${ty}` : ""}`;
}

/* ------------------------------------------------------------------ */
/* Answering                                                            */
/* ------------------------------------------------------------------ */

export function runAskQuery(query: AskQuery, ctx: AskContext, periodLabelOverride?: string | null): AskAnswer {
  const todayIso = ctx.todayIso;
  const curYm = todayIso.slice(0, 7);
  const from = query.from || `${curYm}-01`;
  const to = query.to || todayIso;
  const periodLabel = periodLabelOverride ?? labelForRange(from, to, todayIso);
  const limit = Math.max(1, Math.min(25, query.limit ?? 10));
  const txs = ctx.transactions;

  switch (query.intent) {
    case "spend_total": {
      if (query.category) {
        const cat = query.category;
        let sum = 0;
        const matched: TransactionRecord[] = [];
        for (const tx of txs) {
          if (!inRange(tx, from, to)) continue;
          let hit = false;
          for (const [c, d] of categoryDeltas(tx)) {
            if (c === cat) {
              sum += d;
              hit = true;
            }
          }
          if (hit) matched.push(tx);
        }
        sum = Math.max(0, sum);
        const purchases = matched.filter((t) => t.amount > 0);
        const months = periodMonths(from, to);
        const byMerchant = new Map<string, number>();
        for (const tx of purchases) {
          const catAmount = categoryDeltas(tx)
            .filter(([c]) => c === cat)
            .reduce((s, [, d]) => s + d, 0);
          if (catAmount <= 0) continue;
          const k = displayMerchant(tx);
          byMerchant.set(k, (byMerchant.get(k) ?? 0) + catAmount);
        }
        const rows = [...byMerchant.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 5)
          .map(([label, amount]) => ({ label, amount: round2(amount) }));
        const budget = ctx.budgets.find((b) => b.category === cat);
        const ymFocus = from.slice(0, 7);
        let effectiveLimit: number | null = budget?.monthlyLimit ?? null;
        if (budget && from.slice(0, 7) === to.slice(0, 7)) {
          if (budget.rollover) {
            const pYm = prevMonthKey(ymFocus);
            const pFrom = `${pYm}-01`;
            const pTo = lastDayOfMonth(pYm);
            const prevHasData = txs.some((tx) => inRange(tx, pFrom, pTo));
            if (prevHasData) {
              let prevSpent = 0;
              for (const tx of txs) {
                if (!inRange(tx, pFrom, pTo)) continue;
                for (const [c, d] of categoryDeltas(tx)) {
                  if (c === cat) prevSpent += d;
                }
              }
              effectiveLimit = round2(budget.monthlyLimit + Math.max(0, budget.monthlyLimit - Math.max(0, prevSpent)));
            }
          } else {
            const breakdownCat = ctx.categoryBreakdown?.find((c) => c.category === cat);
            effectiveLimit = breakdownCat?.effectiveBudgetLimit ?? budget.monthlyLimit;
          }
        }
        const stats: AskStat[] = [
          { label: "Total", value: round2(sum), kind: "money" },
          { label: "Purchases", value: purchases.length, kind: "count" },
        ];
        if (months >= 1.9) stats.push({ label: "Avg / month", value: round2(sum / months), kind: "money" });
        if (effectiveLimit !== null && from.slice(0, 7) === to.slice(0, 7)) {
          stats.push({
            label: "Budget left",
            value: round2(effectiveLimit - sum),
            kind: "money",
            tone: effectiveLimit - sum >= 0 ? "good" : "bad",
          });
        }
        return emptyAnswer({
          intent: "spend_total",
          title: `${cat} spending`,
          summary:
            purchases.length === 0
              ? `No ${cat} spending in ${periodLabel}.`
              : `You spent ${money(sum)} on ${cat} in ${periodLabel} across ${purchases.length} purchase${purchases.length === 1 ? "" : "s"}${rows[0] ? `, mostly at ${rows[0].label} (${money(rows[0].amount)})` : ""}.`,
          periodLabel,
          stats,
          rows,
          rowsTitle: "Top merchants",
          transactions: purchases.slice(0, 6).map(toLite),
          jump: { category: cat, dateFrom: from, dateTo: to },
          followUps: [`${cat} last month`, `${cat} this year`, `Why was ${monthLabel(curYm)} higher?`],
        });
      }

      if (query.merchant) {
        const term = query.merchant;
        const allMatches = txs.filter((tx) => isCounted(tx) && matchesMerchant(tx, term));
        const matched = allMatches.filter((tx) => inRange(tx, from, to));
        const purchases = matched.filter((t) => t.amount > 0);
        const net = Math.max(0, matched.reduce((s, tx) => s + merchantSpendDelta(tx), 0));
        const nameCounts = new Map<string, number>();
        for (const tx of allMatches) {
          const n = displayMerchant(tx);
          nameCounts.set(n, (nameCounts.get(n) ?? 0) + 1);
        }
        const prettyName =
          [...nameCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
          term.replace(/\b\w/g, (c) => c.toUpperCase());

        if (allMatches.length === 0) {
          return emptyAnswer({
            handled: false,
            intent: "spend_total",
            title: `No matches for "${term}"`,
            summary: `I couldn't find any transactions matching "${term}".`,
            periodLabel,
          });
        }
        if (matched.length === 0) {
          const last = [...allMatches].sort((a, b) => b.date.localeCompare(a.date))[0];
          return emptyAnswer({
            intent: "spend_total",
            title: `${prettyName}`,
            summary: `No ${prettyName} charges in ${periodLabel}. Your last one was ${money(Math.abs(last.amount))} on ${shortDate(last.date)}, ${last.date.slice(0, 4)}.`,
            periodLabel,
            transactions: [toLite(last)],
            jump: { search: term },
            followUps: [`${prettyName} all time`, `${prettyName} last year`],
          });
        }

        const months = periodMonths(from, to);
        const avgTicket = purchases.length ? net / purchases.length : 0;
        const stats: AskStat[] = [
          { label: "Total", value: round2(net), kind: "money" },
          { label: "Purchases", value: purchases.length, kind: "count" },
          { label: "Avg purchase", value: round2(avgTicket), kind: "money" },
        ];
        if (months >= 1.9) stats.push({ label: "Avg / month", value: round2(net / months), kind: "money" });

        const byMonth = new Map<string, number>();
        for (const tx of matched) {
          const ym = tx.date.slice(0, 7);
          byMonth.set(ym, (byMonth.get(ym) ?? 0) + merchantSpendDelta(tx));
        }
        const rows =
          byMonth.size > 1
            ? [...byMonth.entries()]
                .sort((a, b) => b[0].localeCompare(a[0]))
                .slice(0, 12)
                .map(([ym, amount]) => ({ label: monthLabel(ym, ym.slice(0, 4) !== todayIso.slice(0, 4)), amount: round2(Math.max(0, amount)) }))
            : [];

        return emptyAnswer({
          intent: "spend_total",
          title: `${prettyName} spending`,
          summary: `You spent ${money(net)} at ${prettyName} in ${periodLabel} across ${purchases.length} purchase${purchases.length === 1 ? "" : "s"}${purchases.length > 1 ? ` (about ${money(avgTicket)} each)` : ""}.`,
          periodLabel,
          stats,
          rows,
          rowsTitle: "By month",
          transactions: [...matched].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6).map(toLite),
          jump: { search: term, dateFrom: from, dateTo: to },
          followUps: [`${prettyName} last month`, `${prettyName} all time`, `Top merchants this month`],
        });
      }

      // Plain "how much did I spend"
      const total = totalSpend(txs, from, to);
      return emptyAnswer({
        intent: "spend_total",
        title: "Total spending",
        summary: `You spent ${money(total)} in ${periodLabel}.`,
        periodLabel,
        stats: [{ label: "Total spent", value: total, kind: "money" }],
        jump: { dateFrom: from, dateTo: to },
        followUps: ["Where does my money go?", "Biggest purchases this month", `Why was ${monthLabel(curYm)} higher?`],
      });
    }

    case "income_total": {
      const matched = txs.filter(
        (tx) => isCounted(tx) && inRange(tx, from, to) && tx.amount < 0 && !tx.offsetCategory
      );
      const total = round2(matched.reduce((s, tx) => s + Math.abs(tx.amount), 0));
      const spent = totalSpend(txs, from, to);
      const bySource = new Map<string, number>();
      for (const tx of matched) {
        const k = displayMerchant(tx);
        bySource.set(k, (bySource.get(k) ?? 0) + Math.abs(tx.amount));
      }
      const rows = [...bySource.entries()]
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([label, amount]) => ({ label, amount: round2(amount) }));
      const saved = total - spent;
      return emptyAnswer({
        intent: "income_total",
        title: "Income",
        summary: `You brought in ${money(total)} in ${periodLabel} and spent ${money(spent)}, so you ${saved >= 0 ? `kept ${money(saved)}` : `overspent by ${money(Math.abs(saved))}`}.`,
        periodLabel,
        stats: [
          { label: "Income", value: total, kind: "money", tone: "good" },
          { label: "Spent", value: spent, kind: "money" },
          { label: saved >= 0 ? "Kept" : "Overspent", value: round2(Math.abs(saved)), kind: "money", tone: saved >= 0 ? "good" : "bad" },
          ...(total > 0 ? [{ label: "Savings rate", value: Math.round((saved / total) * 100), kind: "percent" as const }] : []),
        ],
        rows,
        rowsTitle: "Sources",
        jump: { dateFrom: from, dateTo: to },
        followUps: ["Income last month", "Income this year", "Where does my money go?"],
      });
    }

    case "top_merchants": {
      const byMerchant = new Map<string, { amount: number; count: number }>();
      for (const tx of txs) {
        if (!inRange(tx, from, to) || !isCounted(tx)) continue;
        const d = merchantSpendDelta(tx);
        if (d === 0) continue;
        const k = displayMerchant(tx);
        const cur = byMerchant.get(k) ?? { amount: 0, count: 0 };
        cur.amount += d;
        if (tx.amount > 0) cur.count += 1;
        byMerchant.set(k, cur);
      }
      const rows = [...byMerchant.entries()]
        .filter(([, v]) => v.amount > 0)
        .sort((a, b) => b[1].amount - a[1].amount)
        .slice(0, limit)
        .map(([label, v]) => ({ label, sublabel: `${v.count} purchase${v.count === 1 ? "" : "s"}`, amount: round2(v.amount) }));
      return emptyAnswer({
        intent: "top_merchants",
        title: "Top merchants",
        summary: rows[0]
          ? `Your top merchant in ${periodLabel} was ${rows[0].label} at ${money(rows[0].amount)}${rows[1] ? `, then ${rows[1].label} (${money(rows[1].amount)})` : ""}.`
          : `No spending found in ${periodLabel}.`,
        periodLabel,
        rows,
        rowsTitle: "Merchants",
        jump: { dateFrom: from, dateTo: to },
        followUps: ["Top merchants this year", "Where does my money go?", "Biggest purchases this month"],
      });
    }

    case "top_categories": {
      const byCat = new Map<CategoryName, number>();
      for (const tx of txs) {
        if (!inRange(tx, from, to)) continue;
        for (const [c, d] of categoryDeltas(tx)) byCat.set(c, (byCat.get(c) ?? 0) + d);
      }
      const total = [...byCat.values()].reduce((s, v) => s + Math.max(0, v), 0);
      const rows = [...byCat.entries()]
        .filter(([, v]) => v > 0.5)
        .sort((a, b) => b[1] - a[1])
        .slice(0, limit)
        .map(([label, amount]) => ({
          label,
          sublabel: total > 0 ? `${Math.round((amount / total) * 100)}% of spending` : undefined,
          amount: round2(amount),
        }));
      return emptyAnswer({
        intent: "top_categories",
        title: "Where your money went",
        summary: rows[0]
          ? `You spent ${money(total)} in ${periodLabel}. ${rows[0].label} was the biggest at ${money(rows[0].amount)}${rows[1] ? `, then ${rows[1].label} (${money(rows[1].amount)})` : ""}.`
          : `No spending found in ${periodLabel}.`,
        periodLabel,
        stats: [{ label: "Total spent", value: round2(total), kind: "money" }],
        rows,
        rowsTitle: "Categories",
        jump: { dateFrom: from, dateTo: to },
        followUps: ["Top merchants this month", `Why was ${monthLabel(curYm)} higher?`, "Am I on budget?"],
      });
    }

    case "largest_purchases": {
      const list = txs
        .filter((tx) => isCounted(tx) && inRange(tx, from, to) && tx.amount > 0)
        .sort((a, b) => b.amount - a.amount)
        .slice(0, limit);
      return emptyAnswer({
        intent: "largest_purchases",
        title: "Biggest purchases",
        summary: list[0]
          ? `Your biggest purchase in ${periodLabel} was ${money(list[0].amount)} at ${displayMerchant(list[0])} on ${shortDate(list[0].date)}.`
          : `No purchases found in ${periodLabel}.`,
        periodLabel,
        transactions: list.map(toLite),
        jump: { dateFrom: from, dateTo: to },
        followUps: ["Biggest purchases this year", "Top merchants this month", "Where does my money go?"],
      });
    }

    case "compare_months": {
      const a = query.monthA || curYm;
      const b = query.monthB || prevMonthKey(a);
      // When the focus month is still in progress, compare the same number of days.
      const aIsPartial = a === curYm;
      const dayCut = aIsPartial ? Number(todayIso.slice(8, 10)) : 31;
      const aFrom = `${a}-01`;
      const aTo = aIsPartial ? todayIso : lastDayOfMonth(a);
      const bFrom = `${b}-01`;
      const bLast = lastDayOfMonth(b);
      const bTo = aIsPartial ? minIso(`${b}-${pad(dayCut)}`, bLast) : bLast;

      const sumByCat = (f: string, t: string) => {
        const m = new Map<CategoryName, number>();
        for (const tx of txs) {
          if (!inRange(tx, f, t)) continue;
          if (query.merchant && !matchesMerchant(tx, query.merchant)) continue;
          for (const [c, d] of categoryDeltas(tx)) {
            if (query.category && c !== query.category) continue;
            m.set(c, (m.get(c) ?? 0) + d);
          }
        }
        return m;
      };
      const catA = sumByCat(aFrom, aTo);
      const catB = sumByCat(bFrom, bTo);
      const totalA = round2(Math.max(0, [...catA.values()].reduce((s, v) => s + v, 0)));
      const totalB = round2(Math.max(0, [...catB.values()].reduce((s, v) => s + v, 0)));
      const diff = round2(totalA - totalB);
      const diffPct = totalB > 0 ? (diff / totalB) * 100 : 0;

      const cats = new Set<CategoryName>([...catA.keys(), ...catB.keys()]);
      const rows = [...cats]
        .map((c) => {
          const va = catA.get(c) ?? 0;
          const vb = catB.get(c) ?? 0;
          return { label: c, amount: round2(va), delta: round2(va - vb), sublabel: `was ${money(vb)}` };
        })
        .filter((r) => Math.abs(r.delta) >= 1)
        .sort((x, y) => (diff >= 0 ? y.delta - x.delta : x.delta - y.delta))
        .slice(0, 6);

      // Biggest single purchases driving the change in the focus month
      const drivers = txs
        .filter((tx) => {
          if (!isCounted(tx) || !inRange(tx, aFrom, aTo) || tx.amount <= 0) return false;
          if (query.merchant && !matchesMerchant(tx, query.merchant)) return false;
          if (query.category && !categoryDeltas(tx).some(([c]) => c === query.category)) return false;
          return true;
        })
        .sort((x, y) => y.amount - x.amount)
        .slice(0, 4);

      const scopeLabel = query.merchant || query.category || null;
      const aName = monthLabel(a, a.slice(0, 4) !== todayIso.slice(0, 4));
      const bName = monthLabel(b, b.slice(0, 4) !== todayIso.slice(0, 4));
      const rangeNote = aIsPartial ? ` (comparing ${shortDate(aFrom)}–${shortDate(aTo)} with ${shortDate(bFrom)}–${shortDate(bTo)})` : "";
      const up = rows.filter((r) => r.delta > 0).slice(0, 2);
      const down = rows.filter((r) => r.delta < 0).slice(0, 2);
      const driverText = scopeLabel
        ? ""
        : diff >= 0
          ? up.length
            ? ` The biggest increases were ${up.map((r) => `${r.label} (+${money(r.delta)})`).join(" and ")}.`
            : ""
          : down.length
            ? ` The biggest drops were ${down.map((r) => `${r.label} (−${money(Math.abs(r.delta))})`).join(" and ")}.`
            : "";

      return emptyAnswer({
        intent: "compare_months",
        title: scopeLabel ? `${scopeLabel}: ${aName} vs ${bName}` : `${aName} vs ${bName}`,
        summary:
          Math.abs(diff) < 1
            ? `${scopeLabel ? `${scopeLabel} spend` : "You spent"} about the same in ${aName} (${money(totalA)}) as in ${bName}${rangeNote}.`
            : `${scopeLabel ? `${scopeLabel}: ` : "You spent "}${money(totalA)} in ${aName}${aIsPartial ? " so far" : ""}, ${money(Math.abs(diff))} ${diff > 0 ? "more" : "less"} (${pct(diffPct)}) than ${bName}${rangeNote}.${driverText}`,
        periodLabel: `${aName} vs ${bName}`,
        stats: [
          { label: aName, value: totalA, kind: "money" },
          { label: bName, value: totalB, kind: "money" },
          { label: "Change", value: diff, kind: "money", tone: diff > 0 ? "bad" : "good" },
        ],
        rows,
        rowsTitle: "Biggest changes by category",
        transactions: drivers.map(toLite),
        jump: { dateFrom: aFrom, dateTo: aTo },
        followUps: [`Top merchants in ${aName}`, `Biggest purchases in ${aName}`, "Where does my money go?"],
      });
    }

    case "subscriptions": {
      const active = ctx.recurringExpenses
        .filter((s) => s.status === "active" && s.direction === "expense")
        .sort((x, y) => y.monthlyEquivalent - x.monthlyEquivalent);
      const subsOnly = active.filter((s) => s.category === "Subscriptions");
      const list = subsOnly.length >= 3 ? subsOnly : active;
      const monthly = round2(list.reduce((s, x) => s + x.monthlyEquivalent, 0));
      return emptyAnswer({
        intent: "subscriptions",
        title: subsOnly.length >= 3 ? "Your subscriptions" : "Your recurring charges",
        summary: `You have ${list.length} active ${subsOnly.length >= 3 ? "subscriptions" : "recurring charges"} costing about ${money(monthly)}/mo (${money(monthly * 12)}/yr).${list[0] ? ` The priciest is ${list[0].merchantName} at ${money(list[0].monthlyEquivalent)}/mo.` : ""}`,
        stats: [
          { label: "Per month", value: monthly, kind: "money" },
          { label: "Per year", value: round2(monthly * 12), kind: "money" },
          { label: "Active", value: list.length, kind: "count" },
        ],
        rows: list.slice(0, limit).map((s) => ({
          label: s.merchantName,
          sublabel: `${s.cadence} · next ${shortDate(s.nextExpectedDate)}`,
          amount: round2(s.monthlyEquivalent),
        })),
        rowsTitle: "Monthly cost",
        followUps: ["Which subscriptions went up?", "Upcoming bills", "What can I cut?"],
      });
    }

    case "price_hikes": {
      const hikes = ctx.priceHikes.filter((s) => s.priceChangeAmount > 0);
      const extraMonthly = hikes.reduce((s, h) => {
        const factor = h.lastAmount > 0 ? h.monthlyEquivalent / h.lastAmount : 1;
        return s + h.priceChangeAmount * factor;
      }, 0);
      return emptyAnswer({
        intent: "price_hikes",
        title: "Price increases",
        summary: hikes.length
          ? `${hikes.length} recurring charge${hikes.length === 1 ? "" : "s"} went up, adding about ${money(extraMonthly)}/mo. ${hikes[0].merchantName} rose ${money(hikes[0].priceChangeAmount)} (${pct(hikes[0].priceChangePct)}).`
          : "Good news: none of your recurring charges have gone up recently.",
        stats: hikes.length ? [{ label: "Extra / month", value: round2(extraMonthly), kind: "money", tone: "bad" }] : [],
        rows: hikes.slice(0, limit).map((h) => ({
          label: h.merchantName,
          sublabel: `${money(h.previousAmount ?? h.lastAmount - h.priceChangeAmount)} → ${money(h.lastAmount)}`,
          amount: round2(h.lastAmount),
          delta: round2(h.priceChangeAmount),
        })),
        rowsTitle: "Increases",
        followUps: ["My subscriptions", "Upcoming bills"],
      });
    }

    case "upcoming_bills": {
      const start = addDays(todayIso, -1);
      const end = query.to || addDays(todayIso, 30);
      const expanded: Array<{ stream: (typeof ctx.recurringExpenses)[number]; date: string }> = [];
      for (const s of ctx.recurringExpenses) {
        if (s.status !== "active" || s.direction !== "expense") continue;
        let d = s.nextExpectedDate;
        const stepDays = s.cadence === "weekly" ? 7 : s.cadence === "biweekly" ? 14 : 0;
        if (d >= start && d <= end) expanded.push({ stream: s, date: d });
        if (stepDays > 0) {
          let nextD = addDays(d, stepDays);
          let guard = 0;
          while (nextD <= end && guard < 12) {
            if (nextD >= start) expanded.push({ stream: s, date: nextD });
            nextD = addDays(nextD, stepDays);
            guard += 1;
          }
        }
      }
      expanded.sort((x, y) => x.date.localeCompare(y.date));
      const total = round2(expanded.reduce((s, item) => s + item.stream.lastAmount, 0));
      const days = daysBetween(todayIso, end);
      return emptyAnswer({
        intent: "upcoming_bills",
        title: "Upcoming bills",
        summary: expanded.length
          ? `${expanded.length} bill${expanded.length === 1 ? "" : "s"} totaling ${money(total)} are due in the next ${days} days. Next up: ${expanded[0].stream.merchantName} (${money(expanded[0].stream.lastAmount)}) on ${shortDate(expanded[0].date)}.`
          : `No bills expected in the next ${days} days.`,
        periodLabel: `Next ${days} days`,
        stats: [
          { label: "Total due", value: total, kind: "money" },
          { label: "Bills", value: expanded.length, kind: "count" },
        ],
        rows: expanded.slice(0, limit).map(({ stream: b, date }) => ({
          label: b.merchantName,
          sublabel: `${shortDate(date)} · ${b.accountName}`,
          amount: round2(b.lastAmount),
        })),
        rowsTitle: "Due soon",
        followUps: ["Bills due this week", "How much is safe to spend?", "My subscriptions"],
      });
    }

    case "safe_to_spend": {
      const s = ctx.safeToSpend;
      return emptyAnswer({
        intent: "safe_to_spend",
        title: "Safe to spend",
        summary: `After upcoming bills, card balances, and goals, you have ${money(s.safeToSpend)} free across all cash (${money(s.checkingSafeToSpend)} in Checking alone).`,
        stats: [
          { label: "All cash free", value: round2(s.safeToSpend), kind: "money", tone: s.safeToSpend >= 0 ? "good" : "bad" },
          { label: "Checking free", value: round2(s.checkingSafeToSpend), kind: "money", tone: s.checkingSafeToSpend >= 0 ? "good" : "bad" },
          { label: "Bills (30d)", value: round2(s.upcomingBills30d), kind: "money" },
          { label: "Card balances", value: round2(s.creditCardDebt), kind: "money" },
        ],
        followUps: ["Can I afford $1,000?", "Upcoming bills", "Net worth"],
      });
    }

    case "net_worth": {
      const nw = ctx.netWorth;
      const hist = (ctx.netWorthHistory ?? []).filter((h) => h.date <= todayIso).sort((x, y) => x.date.localeCompare(y.date));
      const target = addDays(todayIso, -30);
      const past = [...hist].reverse().find((h) => h.date <= target) ?? hist[0];
      const change = past ? round2(nw.netWorth - past.netWorth) : null;
      const spanDays = past ? daysBetween(past.date, todayIso) : 0;
      const changeLabel =
        past && (spanDays >= 25 && spanDays <= 35)
          ? "30-day change"
          : past
            ? `Since ${shortDate(past.date)}`
            : "Change";
      return emptyAnswer({
        intent: "net_worth",
        title: "Net worth",
        summary: `Your net worth is ${money(nw.netWorth)}: ${money(nw.totalAssets)} in assets minus ${money(nw.totalLiabilities)} in debts.${change !== null && past ? ` That's ${change >= 0 ? "up" : "down"} ${money(Math.abs(change))} since ${shortDate(past.date)}.` : ""}`,
        stats: [
          { label: "Net worth", value: round2(nw.netWorth), kind: "money" },
          { label: "Cash", value: round2(nw.liquidCash), kind: "money" },
          { label: "Investments", value: round2(nw.investments), kind: "money" },
          { label: "Debts", value: round2(nw.totalLiabilities), kind: "money" },
          ...(change !== null ? [{ label: changeLabel, value: change, kind: "money" as const, tone: (change >= 0 ? "good" : "bad") as "good" | "bad" }] : []),
        ],
        followUps: ["How much is safe to spend?", "Income this month", "Where does my money go?"],
      });
    }

    case "budget_status": {
      const ym = from.slice(0, 7);
      const mFrom = `${ym}-01`;
      const mTo = minIso(lastDayOfMonth(ym), todayIso);
      const spentBy = new Map<CategoryName, number>();
      for (const tx of txs) {
        if (!inRange(tx, mFrom, mTo)) continue;
        for (const [c, d] of categoryDeltas(tx)) spentBy.set(c, (spentBy.get(c) ?? 0) + d);
      }
      const budgets = ctx.budgets.filter((b) => b.monthlyLimit > 0 && (!query.category || b.category === query.category));
      if (budgets.length === 0) {
        return emptyAnswer({
          intent: "budget_status",
          title: "Budgets",
          summary: query.category ? `You don't have a ${query.category} budget yet.` : "You haven't set any budgets yet. Add some on the Budgets tab.",
          followUps: ["Where does my money go?"],
        });
      }
      const pYm = prevMonthKey(ym);
      const pFrom = `${pYm}-01`;
      const pTo = lastDayOfMonth(pYm);
      const prevHasData = txs.some((tx) => inRange(tx, pFrom, pTo));
      const prevSpentBy = new Map<CategoryName, number>();
      if (prevHasData) {
        for (const tx of txs) {
          if (!inRange(tx, pFrom, pTo)) continue;
          for (const [c, d] of categoryDeltas(tx)) prevSpentBy.set(c, (prevSpentBy.get(c) ?? 0) + d);
        }
      }
      const rows = budgets
        .map((b) => {
          const spent = Math.max(0, spentBy.get(b.category) ?? 0);
          const rolloverAmt =
            b.rollover && prevHasData
              ? Math.max(0, b.monthlyLimit - Math.max(0, prevSpentBy.get(b.category) ?? 0))
              : 0;
          const limitVal = round2(b.monthlyLimit + rolloverAmt);
          return {
            label: b.category,
            amount: round2(spent),
            delta: round2(limitVal - spent),
            limitVal,
            sublabel: `of ${money(limitVal)}`,
          };
        })
        .sort((x, y) => x.delta - y.delta);
      const over = rows.filter((r) => r.delta < 0);
      const totalLimit = rows.reduce((s, r) => s + r.limitVal, 0);
      const totalSpent = rows.reduce((s, r) => s + r.amount, 0);
      const monthName = monthLabel(ym);
      return emptyAnswer({
        intent: "budget_status",
        title: query.category ? `${query.category} budget` : `${monthName} budgets`,
        summary: query.category
          ? `${rows[0].delta >= 0 ? `You have ${money(rows[0].delta)} left` : `You're ${money(Math.abs(rows[0].delta))} over`} on ${query.category} in ${monthName} (${money(rows[0].amount)} ${rows[0].sublabel}).`
          : over.length
            ? `You're over budget in ${over.length} categor${over.length === 1 ? "y" : "ies"}: ${over.slice(0, 3).map((r) => `${r.label} (−${money(Math.abs(r.delta))})`).join(", ")}. Overall you've used ${money(totalSpent)} of ${money(totalLimit)}.`
            : `You're within every budget in ${monthName}, using ${money(totalSpent)} of ${money(totalLimit)}.`,
        periodLabel: monthName,
        stats: [
          { label: "Budgeted", value: round2(totalLimit), kind: "money" },
          { label: "Spent", value: round2(totalSpent), kind: "money" },
          { label: "Left", value: round2(totalLimit - totalSpent), kind: "money", tone: totalLimit - totalSpent >= 0 ? "good" : "bad" },
        ],
        rows,
        rowsTitle: "Left in each budget",
        followUps: ["Where does my money go?", "Dining this month", "How much is safe to spend?"],
      });
    }

    case "afford": {
      const amt = Math.max(0, query.amount ?? 0);
      const free = ctx.safeToSpend.safeToSpend;
      const share = free > 0 ? (amt / free) * 100 : null;
      return emptyAnswer({
        intent: "afford",
        title: `Can I afford ${money(amt)}?`,
        summary:
          free > 0
            ? `${money(amt)} is about ${Math.round(share ?? 0)}% of your ${money(free)} free cash after bills and cards. Open the full check to see payday timing, emergency runway, and the best way to pay.`
            : `Your free cash after bills and cards is ${money(free)}. Open the full check to see payday timing and the best way to pay.`,
        stats: [
          { label: "Purchase", value: amt, kind: "money" },
          { label: "Free cash", value: round2(free), kind: "money" },
        ],
        openWhatIfAmount: amt,
        followUps: ["How much is safe to spend?", "Upcoming bills"],
      });
    }

    case "cashflow_forecast": {
      const requestedYm = query.targetMonth || shiftMonthKey(curYm, query.monthsAhead ?? 12);
      if (requestedYm <= curYm) {
        const monthlyBase =
          (ctx.monthlyHistory ?? [])
            .filter((m) => m.month < curYm && (m.income > 0 || m.spending > 0))
            .slice(-6);
        const avgNet =
          monthlyBase.length > 0
            ? round2(monthlyBase.reduce((s, m) => s + m.net, 0) / monthlyBase.length)
            : 0;
        return emptyAnswer({
          intent: "cashflow_forecast",
          title: `Cash flow outlook (${monthLabel(curYm, true)})`,
          summary: `This year ends this month, so there are no future months left to project in ${curYm.slice(0, 4)}. Your recent average net cash flow is ${money(avgNet)}/mo — ask about the end of next year to see upcoming loan payoffs and freed cash.`,
          periodLabel: monthLabel(curYm, true),
          stats: [
            { label: "Avg net / mo", value: avgNet, kind: "money", tone: avgNet >= 0 ? "good" : "bad" },
            { label: "Cash now", value: round2(ctx.netWorth.liquidCash), kind: "money" },
          ],
          followUps: ["How much will I save by the end of next year?", "When will my loans be paid off?"],
        });
      }

      const forecast = projectFutureCashFlow({
        todayIso,
        targetMonth: requestedYm,
        netWorth: ctx.netWorth,
        monthlyHistory: ctx.monthlyHistory ?? [],
        recurringExpenses: ctx.recurringExpenses,
        recurringIncome: ctx.recurringIncome,
        accounts: ctx.accounts,
        liabilities: ctx.liabilities,
        manualAssets: ctx.manualAssets,
        goals: ctx.goals,
        plannedEvents: ctx.plannedEvents,
      });
      const endLabel = `${monthLabel(forecast.targetMonth).slice(0, 3)} ${forecast.targetMonth.slice(0, 4)}`;
      const payoffSentence =
        forecast.milestones.length > 0
          ? ` Payoff/end milestones: ${forecast.milestones
              .slice(0, 3)
              .map((ms) =>
                ms.freedMonthly >= 0
                  ? `${ms.debtName} in ${ms.label} (+${money(ms.freedMonthly)}/mo freed)`
                  : `${ms.debtName} ends in ${ms.label} (−${money(Math.abs(ms.freedMonthly))}/mo)`
              )
              .join(", ")}.`
          : forecast.debts.length > 0
            ? ` None of your tracked loans finish before ${endLabel}.`
            : "";
      const unmodeledSentence =
        forecast.unmodeledDebts.length > 0
          ? ` Add a monthly payment for ${forecast.unmodeledDebts.map((u) => u.name).join(", ")} (via Debt Payoff goal or recurring bill) to include its payoff date.`
          : "";
      const netShiftSentence =
        forecast.totalFreedMonthlyAfterPayoffs > 0
          ? `your monthly net cash flow rises from ${money(forecast.baselineMonthlyNet)}/mo to ${money(forecast.projectedEndingMonthlyNet)}/mo`
          : `your projected monthly net cash flow moves toward ${money(forecast.projectedEndingMonthlyNet)}/mo`;

      const milestoneRows: AskRow[] = forecast.milestones.map((ms) => ({
        label: ms.freedMonthly >= 0 ? `${ms.debtName} paid off / ends` : `${ms.debtName} ends`,
        sublabel: ms.label,
        amount: Math.abs(ms.freedMonthly),
        delta: ms.freedMonthly,
      }));
      const checkpointIndices = [
        Math.floor(forecast.points.length / 4),
        Math.floor(forecast.points.length / 2),
        Math.floor((forecast.points.length * 3) / 4),
        forecast.points.length - 1,
      ].filter((idx, i, arr) => idx >= 0 && idx < forecast.points.length && arr.indexOf(idx) === i);
      const rows =
        milestoneRows.length > 0
          ? milestoneRows
          : checkpointIndices.map((idx) => {
              const p = forecast.points[idx];
              return {
                label: p.label,
                sublabel: `Net ${money(p.monthlyNet)}/mo`,
                amount: p.endingCash,
              };
            });

      return emptyAnswer({
        intent: "cashflow_forecast",
        title: `Cash flow outlook through ${endLabel}`,
        summary: `Based on your last ${forecast.monthsSampled || 0} full month(s), ${netShiftSentence} (note: paying off loans increases leftover cash, not gross pay). By ${endLabel}, projected cash changes by ${forecast.cashDelta >= 0 ? "+" : "−"}${money(Math.abs(forecast.cashDelta))} to ${money(forecast.endingCash)}.${payoffSentence}${unmodeledSentence}`,
        periodLabel: `Through ${endLabel}`,
        stats: [
          { label: "Net / mo then", value: forecast.projectedEndingMonthlyNet, kind: "money", tone: forecast.projectedEndingMonthlyNet >= 0 ? "good" : "bad" },
          { label: "Cash delta", value: forecast.cashDelta, kind: "money", tone: forecast.cashDelta >= 0 ? "good" : "bad" },
          ...(forecast.startingDebt > 0
            ? [{ label: "Debt paid down", value: forecast.debtPaidDown, kind: "money" as const, tone: "good" as const }]
            : [{ label: "Ending NW", value: forecast.endingNetWorth, kind: "money" as const }]),
          { label: "Ending cash", value: forecast.endingCash, kind: "money" },
        ],
        rows,
        rowsTitle: milestoneRows.length > 0 ? "Loan payoff milestones (+freed/mo)" : "Projected cash checkpoints",
        followUps: ["Net worth", "How much is safe to spend?", "Upcoming bills"],
      });
    }
  }
}

/** Parse + answer in one call. Returns `handled: false` when the rules can't understand the question. */
export function askCently(question: string, ctx: AskContext): AskAnswer {
  const parsed = parseAskQuestion(question, ctx);
  if (!parsed.query) {
    return emptyAnswer({
      handled: false,
      title: "Let me think about that",
      summary: "",
    });
  }
  return runAskQuery(parsed.query, ctx, parsed.periodLabel);
}

export const ASK_SUGGESTIONS = [
  "What changed this month?",
  "How much will I save by the end of next year?",
  "Where does my money go?",
  "How much on dining last month?",
  "Upcoming bills",
  "Can I afford $1,500?",
];
