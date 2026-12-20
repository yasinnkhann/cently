export function formatCurrency(amount: number, opts?: { signed?: boolean; decimals?: number }): string {
  const decimals = opts?.decimals ?? 2;
  const abs = Math.abs(amount);
  const formatted = abs.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  if (opts?.signed) {
    if (amount > 0.004) return `+${formatted}`;
    if (amount < -0.004) return `-${formatted}`;
    return formatted;
  }

  return amount < -0.004 ? `-${formatted}` : formatted;
}

export function formatCompactCurrency(amount: number): string {
  const abs = Math.abs(amount);
  const sign = amount < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}$${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}$${(abs / 1_000).toFixed(1)}k`;
  return `${sign}$${Math.round(abs)}`;
}

export function formatShortDate(isoDate: string): string {
  const [y, m, d] = isoDate.split("-").map(Number);
  if (!y || !m || !d) return isoDate;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

export function getLocalIsoDate(now = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, "0");
  const d = String(now.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function isValidIsoDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split("-").map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function escapeCsvCell(value: string | number | null | undefined): string {
  const s = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function formatRelativeTime(timestampMs: number | null): string {
  if (!timestampMs) return "Never";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSec < 60) return "Just now";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr}h ago`;
  const diffDay = Math.floor(diffHr / 24);
  return `${diffDay}d ago`;
}

/**
 * Cleans verbose bank/card descriptor prefixes and trailing reference noise for display
 * without mutating the stored raw description or merchant matching key.
 */
export function cleanTransactionDisplay(rawName: string, merchantName?: string | null): string {
  const base = (merchantName && merchantName.trim()) || rawName.trim();
  let s = base
    .replace(/^(PURCHASE\s+AUTHORIZED\s+ON\s+\d{1,2}\/\d{1,2}(?:\/\d{2,4})?\s+)/i, "")
    .replace(/^(POS\s+(?:DEBIT|PURCHASE)\s+|DEBIT\s+CARD\s+PURCHASE\s+|CHECKCARD\s+\d*\s*|RECURRING\s+PAYMENT\s+|ACH\s+(?:DEBIT|CREDIT)\s+)/i, "")
    .replace(/^(SQ\s*\*|TST\s*\*|SP\s*\*|PY\s*\*|PAYPAL\s*\*|APLPAY\s+)/i, "")
    .replace(/\s+(?:CARD\s+\d{4}|POS\s+\d+|REF\s*#?\w+|S\d{6,})\s*$/i, "")
    .replace(/\s+#\d{3,}\b/g, "")
    .replace(/\s+/g, " ")
    .trim();

  // Collapse duplicated leading/adjacent words like "Cabi Cabi Payroll" -> "Cabi Payroll"
  s = s.replace(/\b([A-Za-z][A-Za-z0-9&']{2,})\s+\1\b/gi, "$1");

  if (!s) return base;
  if (s === s.toUpperCase() && s.length > 4) {
    s = s
      .toLowerCase()
      .replace(/(^|[\s\-/(&])[a-z]/g, (m) => m.toUpperCase())
      .replace(/\b(Llc|Inc|Corp|Usa)\b/g, (m) => m.toUpperCase());
  }
  return s;
}

/**
 * Formats an account name with its last-4 mask without duplicating digits
 * when the bank name already includes them (e.g. "Platinum Savings ...0199").
 */
export function formatAccountDisplayName(name: string, mask?: string | null): string {
  const cleanName = name.trim();
  const cleanMask = mask?.trim();
  if (!cleanMask) return cleanName;
  const escaped = cleanMask.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(?:\\.{2,}|••|x+|\\*+|-|\\s)${escaped}$`, "i").test(cleanName)) {
    return cleanName.replace(new RegExp(`\\s*(?:\\.{2,}|••|\\*+)${escaped}$`, "i"), ` ••${cleanMask}`);
  }
  if (cleanName.endsWith(cleanMask) && cleanName.length > cleanMask.length) {
    return cleanName;
  }
  return `${cleanName} ••${cleanMask}`;
}

export function formatAccountMaskSuffix(name: string, mask?: string | null): string | null {
  const cleanMask = mask?.trim();
  if (!cleanMask) return null;
  const escaped = cleanMask.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  if (new RegExp(`(?:\\.{2,}|••|x+|\\*+|-|\\s)${escaped}$`, "i").test(name.trim())) {
    return null;
  }
  if (name.trim().endsWith(cleanMask) && name.trim().length > cleanMask.length) {
    return null;
  }
  return `••${cleanMask}`;
}

export function formatSecurityTypeLabel(rawType?: string | null): string {
  const t = (rawType ?? "").trim().toLowerCase();
  if (!t) return "";
  if (t === "etf") return "ETF";
  if (t === "mutual fund" || t === "mutual_fund") return "Mutual Fund";
  if (t === "cash") return "Cash & Money Market";
  if (t === "equity") return "Stock";
  if (t === "fixed income" || t === "fixed_income") return "Bond / Fixed Income";
  if (t === "cryptocurrency" || t === "crypto") return "Crypto";
  return t.replace(/(^|[\s_-])[a-z]/g, (m) => m.toUpperCase()).replace(/_/g, " ");
}
