import crypto from "node:crypto";

export interface ParsedCsvTransaction {
  deterministicId: string;
  date: string; // YYYY-MM-DD
  name: string;
  /** Plaid sign convention: > 0 = expense, < 0 = income/inflow */
  amount: number;
}

/**
 * RFC-4180 aware CSV line splitter supporting quoted commas and escaped quotes.
 */
function parseCsvLine(line: string): string[] {
  const fields: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  fields.push(current.trim());
  return fields;
}

function normalizeDate(raw: string): string | null {
  const cleaned = raw.trim().replace(/^"+|"+$/g, "");
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(cleaned)) return cleaned;
  // YYYY/MM/DD
  const ymdSlash = cleaned.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})$/);
  if (ymdSlash) {
    return `${ymdSlash[1]}-${ymdSlash[2].padStart(2, "0")}-${ymdSlash[3].padStart(2, "0")}`;
  }
  // MM/DD/YYYY or MM/DD/YY (Chase, Amex, BoA, Wells Fargo, Apple Card)
  const mdy = cleaned.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})$/);
  if (mdy) {
    let year = Number(mdy[3]);
    if (year < 100) year += year >= 70 ? 1900 : 2000;
    return `${year}-${mdy[1].padStart(2, "0")}-${mdy[2].padStart(2, "0")}`;
  }
  const parsed = Date.parse(cleaned);
  if (!Number.isNaN(parsed)) {
    const dt = new Date(parsed);
    return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}-${String(dt.getUTCDate()).padStart(2, "0")}`;
  }
  return null;
}

function parseMoney(raw: string | undefined): number | null {
  if (!raw) return null;
  let s = raw.trim().replace(/[$,\s]/g, "");
  if (!s) return null;
  // Accounting negative format: (45.20) -> -45.20
  if (s.startsWith("(") && s.endsWith(")")) {
    s = `-${s.slice(1, -1)}`;
  }
  const num = Number(s);
  return Number.isFinite(num) ? num : null;
}

/**
 * Parses Chase, Amex, Bank of America, Capital One, Apple Card, or generic CSV statements.
 * @param invertSign Set true if positive numbers in the CSV represent INCOME (typical for Checking CSVs like Chase/BoA).
 *                   When false (default for auto), inspects headers/values intelligently.
 */
/**
 * Splits CSV text into logical record strings while keeping newlines inside quoted fields intact (RFC-4180).
 */
function splitCsvRecords(csvText: string): string[] {
  const normalized = csvText.replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const records: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (ch === '"') {
      current += ch;
      if (inQuotes && normalized[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === "\n" && !inQuotes) {
      if (current.trim().length > 0) records.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) records.push(current.trim());
  return records;
}

export function parseBankCsv(
  csvText: string,
  options?: { invertSign?: "auto" | "yes" | "no"; accountId?: string }
): { transactions: ParsedCsvTransaction[]; skipped: number } {
  const lines = splitCsvRecords(csvText);

  if (lines.length < 2) {
    return { transactions: [], skipped: 0 };
  }

  // Locate header row (some bank exports include 2-5 summary rows at the top)
  let headerIdx = 0;
  for (let i = 0; i < Math.min(lines.length, 10); i++) {
    const cols = parseCsvLine(lines[i]).map((c) => c.toLowerCase());
    if (
      cols.some((c) => c.includes("date")) &&
      cols.some((c) => c.includes("amount") || c.includes("debit") || c.includes("credit"))
    ) {
      headerIdx = i;
      break;
    }
  }

  const headers = parseCsvLine(lines[headerIdx]).map((h) => h.toLowerCase());
  const dateCol = headers.findIndex(
    (h) => h === "transaction date" || h === "date" || h === "posting date" || h.includes("date")
  );
  const descCol = headers.findIndex(
    (h) =>
      h === "description" ||
      h === "merchant" ||
      h === "name" ||
      h === "payee" ||
      h.includes("description") ||
      h.includes("memo")
  );
  const isMetadataHeader = (h: string) =>
    /\b(type|card|number|num|id|category|account|status|date|description|memo|payee|merchant)\b/.test(h);
  const amountCol = headers.findIndex((h) => h === "amount" || (h.includes("amount") && !isMetadataHeader(h)));
  const debitCol = headers.findIndex(
    (h) => h === "debit" || ((h.includes("withdrawal") || h.includes("debit")) && !isMetadataHeader(h))
  );
  const creditCol = headers.findIndex(
    (h) => h === "credit" || ((h.includes("deposit") || h.includes("credit")) && !isMetadataHeader(h))
  );

  if (dateCol === -1 || descCol === -1 || (amountCol === -1 && debitCol === -1 && creditCol === -1)) {
    throw new Error(
      "Could not detect Date, Description, and Amount/Debit/Credit columns in CSV."
    );
  }

  const parsedRows = lines.slice(headerIdx + 1).map((line) => parseCsvLine(line));
  const splitColsHaveNumeric =
    (debitCol !== -1 || creditCol !== -1) &&
    parsedRows.some(
      (cols) =>
        (debitCol !== -1 && parseMoney(cols[debitCol]) !== null) ||
        (creditCol !== -1 && parseMoney(cols[creditCol]) !== null)
    );
  const useSplitCols = (debitCol !== -1 || creditCol !== -1) && (amountCol === -1 || splitColsHaveNumeric);

  const rawRows: Array<{ date: string; name: string; rawAmount: number; isSplitCols: boolean }> = [];
  let skipped = 0;

  for (const cols of parsedRows) {
    const date = normalizeDate(cols[dateCol] ?? "");
    const name = (cols[descCol] ?? "").trim();
    if (!date || !name) {
      skipped++;
      continue;
    }

    if (useSplitCols) {
      const debit = debitCol !== -1 ? Math.abs(parseMoney(cols[debitCol]) ?? 0) : 0;
      const credit = creditCol !== -1 ? Math.abs(parseMoney(cols[creditCol]) ?? 0) : 0;
      if (debit === 0 && credit === 0) {
        skipped++;
        continue;
      }
      // Plaid convention: debit (spending) > 0, credit (income) < 0
      rawRows.push({ date, name, rawAmount: debit > 0 ? debit : -credit, isSplitCols: true });
    } else {
      const amt = parseMoney(cols[amountCol]);
      if (amt === null || amt === 0) {
        skipped++;
        continue;
      }
      rawRows.push({ date, name, rawAmount: amt, isSplitCols: false });
    }
  }

  // Auto-detect sign convention for single Amount column:
  // In Chase/BoA CSVs, expenses are NEGATIVE (-42.50) and deposits are POSITIVE (+3200.00).
  // In Amex/Apple Card CSVs, expenses are POSITIVE (+42.50) and payments are NEGATIVE (-1500.00).
  // Plaid convention requires: expenses POSITIVE, income NEGATIVE.
  let shouldInvert = false;
  if (options?.invertSign === "yes") {
    shouldInvert = true;
  } else if (options?.invertSign !== "no") {
    const singleColRows = rawRows.filter((r) => !r.isSplitCols);
    if (singleColRows.length > 0) {
      const negCount = singleColRows.filter((r) => r.rawAmount < 0).length;
      if (negCount > singleColRows.length * 0.5) {
        shouldInvert = true;
      } else if (negCount === singleColRows.length * 0.5) {
        // Tie-breaker (e.g., 1 paycheck + 1 rent row): invert if positive rows look like payroll/deposits
        const posLooksLikeIncome = singleColRows.some(
          (r) =>
            r.rawAmount > 0 &&
            /\b(payroll|salary|direct\s*dep|paycheck|ach\s*credit|interest\s*paid|deposit)\b/i.test(r.name)
        );
        if (posLooksLikeIncome) shouldInvert = true;
      }
    }
  }

  const seenCounter = new Map<string, number>();
  const transactions: ParsedCsvTransaction[] = rawRows.map((row) => {
    const amount = row.isSplitCols
      ? row.rawAmount
      : shouldInvert
        ? -row.rawAmount
        : row.rawAmount;

    const baseKey = `${options?.accountId ?? "csv"}|${row.date}|${row.name.toLowerCase()}|${amount.toFixed(2)}`;
    const occurrence = (seenCounter.get(baseKey) ?? 0) + 1;
    seenCounter.set(baseKey, occurrence);

    const deterministicId = `csv_${crypto
      .createHash("sha256")
      .update(`${baseKey}|#${occurrence}`)
      .digest("hex")
      .slice(0, 18)}`;

    return {
      deterministicId,
      date: row.date,
      name: row.name,
      amount: Number(amount.toFixed(2)),
    };
  });

  return { transactions, skipped };
}
