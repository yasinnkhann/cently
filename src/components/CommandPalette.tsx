"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  BarChart3,
  Download,
  Eye,
  EyeOff,
  Landmark,
  LayoutDashboard,
  ListFilter,
  PiggyBank,
  RefreshCw,
  Repeat,
  Search,
  Sparkles,
  Target,
  X,
} from "lucide-react";
import type { CategoryName, DashboardPayload } from "@/types/finance";
import { formatShortDate } from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";

export type CommandTabId =
  | "overview"
  | "transactions"
  | "recurring"
  | "budgets"
  | "goals"
  | "reports"
  | "accounts";

interface CommandItem {
  id: string;
  section: string;
  title: string;
  subtitle?: string;
  badge?: string;
  keywords?: string;
  icon: "nav" | "action" | "ask" | "account" | "category" | "merchant" | "tx" | "goal" | "bill";
  run: () => void;
}

export interface GlobalSearchProps {
  data: DashboardPayload;
  privacyMode: boolean;
  reviewCount: number;
  liveItemsCount: number;
  onTogglePrivacy: () => void;
  onSyncAll: () => void;
  onOpenWhatIf?: () => void;
  onOpenAsk?: (initialQuestion?: string) => void;
  onNavigateTab: (tab: CommandTabId) => void;
  onInspectBudget: (category: CategoryName) => void;
  onJumpTransactions: (opts: {
    category?: CategoryName;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    scope?: "month" | "all";
    openTxId?: string;
    openReview?: boolean;
  }) => void;
  onJumpRecurring: (merchantKey: string) => void;
  onNotify?: (msg: string, type?: "success" | "error" | "info") => void;
}

function useSearchIndex(props: GlobalSearchProps): CommandItem[] {
  const {
    data,
    privacyMode,
    reviewCount,
    liveItemsCount,
    onTogglePrivacy,
    onSyncAll,
    onOpenWhatIf,
    onOpenAsk,
    onNavigateTab,
    onInspectBudget,
    onJumpTransactions,
    onJumpRecurring,
    onNotify,
  } = props;
  const { formatMoney } = useMoney();

  return useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];

    if (onOpenAsk) {
      list.push({
        id: "action-ask",
        section: "Quick Actions",
        title: "Ask Cently a Financial Question",
        subtitle: "Instant answers on spending, bills, comparisons & more",
        badge: "Ask",
        keywords: "ask ai question chat spend why compare coach",
        icon: "ask",
        run: () => onOpenAsk(),
      });
    }

    list.push(
      {
        id: "action-privacy",
        section: "Quick Actions",
        title: privacyMode ? "Show Balances (Disable Privacy Mode)" : "Hide Balances (Privacy Mode)",
        subtitle: "Shortcut: Shift+P",
        badge: "Action",
        keywords: "privacy blur hide mask dollars",
        icon: "action",
        run: () => onTogglePrivacy(),
      },
      {
        id: "action-backup",
        section: "Quick Actions",
        title: "Download Full JSON Backup",
        subtitle: "Export budgets, rules, nicknames, splits, goals & snapshots",
        badge: "Export",
        keywords: "backup json export restore data",
        icon: "action",
        run: () => {
          void (async () => {
            try {
              const res = await fetch("/api/backup");
              if (!res.ok) throw new Error(`Backup failed (HTTP ${res.status})`);
              const blob = await res.blob();
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `cently-backup-${new Date().toISOString().slice(0, 10)}.json`;
              document.body.appendChild(a);
              a.click();
              a.remove();
              URL.revokeObjectURL(url);
            } catch (err) {
              console.error("Backup download failed:", err);
              onNotify?.(
                err instanceof Error ? err.message : "Could not download backup.",
                "error"
              );
            }
          })();
        },
      }
    );

    if (onOpenWhatIf) {
      list.push({
        id: "action-whatif",
        section: "Quick Actions",
        title: "Open \"Can I Afford This?\" What-If Simulator",
        subtitle: "Test a purchase, financing plan, or paycheck change",
        badge: "Planner",
        keywords: "what if afford purchase buy financing calculator simulator",
        icon: "action",
        run: () => onOpenWhatIf(),
      });
    }

    if (liveItemsCount > 0) {
      list.push({
        id: "action-sync",
        section: "Quick Actions",
        title: "Sync Connected Banks Now",
        subtitle: "Refresh balances & transactions via Plaid",
        badge: "Plaid",
        keywords: "refresh pull sync banks",
        icon: "action",
        run: () => onSyncAll(),
      });
    }

    if (reviewCount > 0) {
      list.push({
        id: "action-review",
        section: "Quick Actions",
        title: `Open Needs Review Queue (${reviewCount})`,
        subtitle: "Match P2P paybacks & categorize Other items",
        badge: "Queue",
        keywords: "needs review p2p venmo zelle refund other",
        icon: "action",
        run: () => onJumpTransactions({ openReview: true }),
      });
    }

    const tabs: Array<{ id: CommandTabId; title: string; subtitle: string }> = [
      { id: "overview", title: "Overview", subtitle: "KPIs, Net Worth, Safe to Spend, Alerts" },
      { id: "transactions", title: "Transactions", subtitle: "Search, filter date/$, rules & splits" },
      { id: "recurring", title: "Recurring & Bills", subtitle: "Cash runway, Bill Calendar, subscriptions" },
      { id: "budgets", title: "Budgets", subtitle: "Monthly limits, rollover & spend breakdown" },
      { id: "goals", title: "Goals", subtitle: "Savings & debt payoff targets" },
      { id: "reports", title: "Reports & Insights", subtitle: "Annual reports, merchants & #tags" },
      { id: "accounts", title: "Accounts & Net Worth", subtitle: "Connected banks, APY yield, Debt Simulator & Backup" },
    ];
    for (const t of tabs) {
      list.push({
        id: `nav-${t.id}`,
        section: "Views",
        title: t.title,
        subtitle: t.subtitle,
        badge: "Tab",
        icon: "nav",
        run: () => onNavigateTab(t.id),
      });
    }

    for (const acc of data.accounts) {
      list.push({
        id: `acc-${acc.id}`,
        section: "Accounts",
        title: `${acc.name}${acc.mask ? ` ••${acc.mask}` : ""}`,
        subtitle: `${acc.institutionName} • ${formatMoney(acc.currentBalance)}${
          acc.apy !== null && acc.apy !== undefined ? ` • ${acc.apy.toFixed(2)}% APY` : ""
        }`,
        badge: acc.type,
        keywords: `${acc.originalName ?? ""} ${acc.officialName ?? ""} account`,
        icon: "account",
        run: () => onNavigateTab("accounts"),
      });
    }

    for (const cat of data.categoryBreakdown) {
      list.push({
        id: `cat-${cat.category}`,
        section: "Categories",
        title: cat.category,
        subtitle: `${formatMoney(cat.spent, { decimals: 0 })} spent this month (${cat.transactionCount} items)`,
        badge: "Budget",
        keywords: "budget spend category",
        icon: "category",
        run: () => onInspectBudget(cat.category),
      });
    }

    for (const bill of [...data.recurringExpenses, ...data.recurringIncome]) {
      list.push({
        id: `rec-${bill.direction}-${bill.merchantKey}`,
        section: "Recurring",
        title: bill.merchantName,
        subtitle: `${formatMoney(bill.lastAmount)}/${bill.cadence} • Next ${formatShortDate(bill.nextExpectedDate)}`,
        badge: bill.direction,
        keywords: bill.category,
        icon: "bill",
        run: () => onJumpRecurring(bill.merchantKey),
      });
    }

    for (const g of data.goals) {
      list.push({
        id: `goal-${g.id}`,
        section: "Goals",
        title: g.name,
        subtitle: `${formatMoney(g.effectiveCurrentAmount, { decimals: 0 })} of ${formatMoney(g.targetAmount, { decimals: 0 })} (${Math.round(g.progressPct)}%)`,
        badge: "Goal",
        icon: "goal",
        run: () => onNavigateTab("goals"),
      });
    }

    for (const m of data.merchantInsights) {
      list.push({
        id: `merch-${m.merchantKey}`,
        section: "Top Merchants",
        title: m.merchantName,
        subtitle: `${formatMoney(m.totalSpent, { decimals: 0 })} across ${m.transactionCount} charges • ${m.category}`,
        badge: "Merchant",
        icon: "merchant",
        run: () => onJumpTransactions({ search: m.merchantName, scope: "all" }),
      });
    }

    for (const tx of data.transactions) {
      list.push({
        id: `tx-${tx.id}`,
        section: "Recent Transactions",
        title: tx.merchantName || tx.name,
        subtitle: `${formatShortDate(tx.date)} • ${tx.accountName} • ${tx.category} • ${formatMoney(Math.abs(tx.amount))}`,
        badge: tx.amount < 0 ? "Credit" : "Charge",
        keywords: `${tx.name} ${(tx.tags ?? []).join(" ")} ${tx.notes ?? ""}`,
        icon: "tx",
        run: () => onJumpTransactions({ openTxId: tx.id, scope: "all" }),
      });
    }

    return list;
  }, [
    data,
    privacyMode,
    reviewCount,
    liveItemsCount,
    formatMoney,
    onTogglePrivacy,
    onSyncAll,
    onOpenWhatIf,
    onOpenAsk,
    onNavigateTab,
    onInspectBudget,
    onJumpTransactions,
    onJumpRecurring,
  ]);
}

function isQuestionLike(query: string): boolean {
  const q = query.trim().toLowerCase();
  if (q.endsWith("?")) return true;
  return /^(how|what|why|when|where|who|which|can i|could i|should i|am i|do i|did i|is my|are my|compare|biggest|largest|top \d|upcoming bills)\b/.test(
    q
  );
}

function filterSearchItems(
  allItems: CommandItem[],
  query: string,
  onOpenAsk?: (initialQuestion?: string) => void
): CommandItem[] {
  const trimmed = query.trim();
  const q = trimmed.toLowerCase();
  if (!q) {
    return allItems
      .filter((i) => i.section === "Quick Actions" || i.section === "Views")
      .slice(0, 10);
  }
  const tokens = q.split(/\s+/).filter(Boolean);
  const matches = allItems
    .filter((item) => {
      const hay = `${item.section} ${item.title} ${item.subtitle ?? ""} ${item.keywords ?? ""}`.toLowerCase();
      return tokens.every((tok) => hay.includes(tok));
    })
    .slice(0, 11);

  if (onOpenAsk && trimmed.length >= 2) {
    const askItem: CommandItem = {
      id: "ask-cently-query",
      section: "Ask Cently",
      title: `Ask Cently: "${trimmed}"`,
      subtitle: "Get an instant answer from your transactions & balances",
      badge: "Ask",
      icon: "ask",
      run: () => onOpenAsk(trimmed),
    };
    if (isQuestionLike(q) || matches.length === 0) {
      return [askItem, ...matches];
    }
    return [...matches, askItem];
  }
  return matches;
}

function SearchItemIcon({ item, privacyMode }: { item: CommandItem; privacyMode: boolean }) {
  if (item.id === "action-privacy") {
    return privacyMode ? (
      <Eye className="w-3.5 h-3.5 text-emerald-600" />
    ) : (
      <EyeOff className="w-3.5 h-3.5 text-slate-500" />
    );
  }
  if (item.id === "action-sync") return <RefreshCw className="w-3.5 h-3.5 text-sky-600" />;
  if (item.id === "action-backup") return <Download className="w-3.5 h-3.5 text-indigo-600" />;
  if (item.id === "action-review") return <Sparkles className="w-3.5 h-3.5 text-amber-600" />;
  switch (item.icon) {
    case "ask":
      return <Sparkles className="w-3.5 h-3.5 text-emerald-600" />;
    case "nav":
      return <LayoutDashboard className="w-3.5 h-3.5 text-emerald-600" />;
    case "account":
      return <Landmark className="w-3.5 h-3.5 text-sky-600" />;
    case "category":
      return <PiggyBank className="w-3.5 h-3.5 text-indigo-600" />;
    case "bill":
      return <Repeat className="w-3.5 h-3.5 text-pink-600" />;
    case "goal":
      return <Target className="w-3.5 h-3.5 text-emerald-600" />;
    case "merchant":
      return <BarChart3 className="w-3.5 h-3.5 text-violet-600" />;
    default:
      return <ListFilter className="w-3.5 h-3.5 text-slate-500" />;
  }
}

function SearchResultsList({
  items,
  selectedIdx,
  query,
  privacyMode,
  onHover,
  onSelect,
}: {
  items: CommandItem[];
  selectedIdx: number;
  query: string;
  privacyMode: boolean;
  onHover: (idx: number) => void;
  onSelect: (item: CommandItem) => void;
}) {
  return (
    <>
      <div
        role="listbox"
        aria-label="Search results"
        className="max-h-96 overflow-y-auto divide-y divide-slate-100"
      >
        {items.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">
            No matches for &ldquo;{query}&rdquo;.
          </div>
        ) : (
          items.map((item, idx) => {
            const selected = idx === selectedIdx;
            return (
              <button
                key={item.id}
                type="button"
                role="option"
                aria-selected={selected}
                ref={(el) => {
                  if (selected && el) el.scrollIntoView({ block: "nearest" });
                }}
                onMouseDown={(e) => e.preventDefault()}
                onMouseEnter={() => onHover(idx)}
                onClick={() => onSelect(item)}
                className={`w-full px-3.5 py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer ${
                  selected ? "bg-emerald-50/90" : "hover:bg-slate-50"
                }`}
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-7 h-7 rounded-lg bg-slate-100 flex items-center justify-center shrink-0">
                    <SearchItemIcon item={item} privacyMode={privacyMode} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-slate-900 truncate">
                      {item.title}
                    </div>
                    {item.subtitle ? (
                      <div className="text-[11px] text-slate-500 truncate">{item.subtitle}</div>
                    ) : null}
                  </div>
                </div>
                <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 font-medium capitalize shrink-0">
                  {item.badge || item.section}
                </span>
              </button>
            );
          })
        )}
      </div>
      <div className="px-3.5 py-2 bg-slate-50/90 border-t border-slate-200/80 flex items-center justify-between text-[10px] text-slate-500">
        <span>↑↓ Navigate • ↵ Open • Esc Close</span>
        <span>⌘K Search • Shift+P Privacy</span>
      </div>
    </>
  );
}

/**
 * Centered desktop header search pill with inline live dropdown results (Stripe / Mercury style).
 */
export function HeaderSearchBar({
  inputRef,
  ...props
}: GlobalSearchProps & {
  inputRef?: React.RefObject<HTMLInputElement | null>;
}) {
  const [query, setQuery] = useState("");
  const [focused, setFocused] = useState(false);
  const [selectedIdx, setSelectedIdx] = useState(0);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const localInputRef = useRef<HTMLInputElement | null>(null);
  const activeRef = inputRef ?? localInputRef;

  const allItems = useSearchIndex(props);
  const filtered = useMemo(
    () => filterSearchItems(allItems, query, props.onOpenAsk),
    [allItems, query, props.onOpenAsk]
  );

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    const onPointerDown = (e: MouseEvent) => {
      if (!containerRef.current?.contains(e.target as Node)) {
        setFocused(false);
      }
    };
    document.addEventListener("mousedown", onPointerDown);
    return () => document.removeEventListener("mousedown", onPointerDown);
  }, []);

  const handleSelect = (item: CommandItem) => {
    item.run();
    setFocused(false);
    setQuery("");
    activeRef.current?.blur();
  };

  return (
    <div ref={containerRef} className="relative flex-1 min-w-0 w-full max-w-md mx-auto">
      <div
        className={`flex items-center gap-2 px-3 py-2 rounded-xl border transition-all min-w-0 ${
          focused
            ? "bg-white border-emerald-400 ring-2 ring-emerald-500/15 shadow-xs"
            : "bg-slate-100/80 hover:bg-slate-100 border-slate-200/80"
        }`}
      >
        <Search className={`w-3.5 h-3.5 shrink-0 ${focused ? "text-emerald-600" : "text-slate-400"}`} />
        <input
          ref={activeRef}
          type="text"
          value={query}
          onFocus={() => setFocused(true)}
          onChange={(e) => {
            setQuery(e.target.value);
            if (!focused) setFocused(true);
          }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setSelectedIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setSelectedIdx((i) =>
                filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
              );
            } else if (e.key === "Enter" && filtered[selectedIdx]) {
              e.preventDefault();
              handleSelect(filtered[selectedIdx]);
            } else if (e.key === "Escape") {
              e.preventDefault();
              setFocused(false);
              activeRef.current?.blur();
            }
          }}
          placeholder="Search or ask a question (e.g. Uber since Aug)…"
          className="flex-1 min-w-0 bg-transparent text-xs text-slate-900 placeholder-slate-400 outline-none"
        />
        {query ? (
          <button
            type="button"
            onClick={() => {
              setQuery("");
              activeRef.current?.focus();
            }}
            className="p-0.5 rounded text-slate-400 hover:text-slate-700 cursor-pointer"
            title="Clear search"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        ) : (
          <kbd className="hidden lg:inline-flex px-1.5 py-0.5 rounded-md bg-white/90 border border-slate-200 text-[10px] font-mono text-slate-400 shrink-0">
            ⌘K
          </kbd>
        )}
      </div>

      {focused ? (
        <div className="absolute left-1/2 -translate-x-1/2 top-full mt-2 z-40 w-[min(440px,92vw)] rounded-2xl bg-white border border-slate-200 shadow-2xl overflow-hidden">
          <SearchResultsList
            items={filtered}
            selectedIdx={selectedIdx}
            query={query}
            privacyMode={props.privacyMode}
            onHover={setSelectedIdx}
            onSelect={handleSelect}
          />
        </div>
      ) : null}
    </div>
  );
}

/**
 * Compact mobile overlay palette when viewport hides the centered header bar.
 */
export default function CommandPalette({
  open,
  onClose,
  ...props
}: GlobalSearchProps & {
  open: boolean;
  onClose: () => void;
}) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  const allItems = useSearchIndex(props);
  const filtered = useMemo(
    () => filterSearchItems(allItems, query, props.onOpenAsk),
    [allItems, query, props.onOpenAsk]
  );

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setSelectedIdx(0);
    const id = setTimeout(() => inputRef.current?.focus(), 20);
    return () => clearTimeout(id);
  }, [open]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      className="fixed inset-0 z-50 bg-slate-900/45 backdrop-blur-sm flex items-start justify-center pt-16 px-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setSelectedIdx((i) => (filtered.length > 0 ? (i + 1) % filtered.length : 0));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setSelectedIdx((i) =>
              filtered.length > 0 ? (i - 1 + filtered.length) % filtered.length : 0
            );
          } else if (e.key === "Enter" && filtered[selectedIdx]) {
            e.preventDefault();
            filtered[selectedIdx].run();
            onClose();
          } else if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          }
        }}
        className="w-full max-w-xl rounded-2xl bg-white border border-slate-300 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-slate-200">
          <Search className="w-4 h-4 text-emerald-600 shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search or ask a question (e.g. Uber since Aug)…"
            className="flex-1 text-sm text-slate-900 placeholder-slate-400 outline-none bg-transparent"
          />
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded text-slate-400 hover:text-slate-800 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <SearchResultsList
          items={filtered}
          selectedIdx={selectedIdx}
          query={query}
          privacyMode={props.privacyMode}
          onHover={setSelectedIdx}
          onSelect={(item) => {
            item.run();
            onClose();
          }}
        />
      </div>
    </div>
  );
}
