"use client";

import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  GitFork,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import ModalOverlay from "@/components/ModalOverlay";
import { useMoney } from "@/components/PrivacyProvider";
import type { MonthCashFlowBreakdown } from "@/lib/categoryContributors";
import { cleanTransactionDisplay, formatShortDate } from "@/lib/format";

interface CashFlowBreakdownModalProps {
  breakdown: MonthCashFlowBreakdown;
  monthLabel: string;
  previousTotal: number | null;
  previousMonthShortLabel?: string | null;
  onClose: () => void;
  onOpenTransaction: (txId: string) => void;
  onViewInTransactions: (groupFilter: string | "ALL") => void;
}

export default function CashFlowBreakdownModal({
  breakdown,
  monthLabel,
  previousTotal,
  previousMonthShortLabel,
  onClose,
  onOpenTransaction,
  onViewInTransactions,
}: CashFlowBreakdownModalProps) {
  const { formatMoney, redactText } = useMoney();
  const [selectedGroup, setSelectedGroup] = useState<string | "ALL">("ALL");
  const [search, setSearch] = useState("");
  const [sortBy, setSortBy] = useState<"amount" | "date">("amount");

  const isIncome = breakdown.kind === "income";
  const groupColorMap = useMemo(
    () => new Map(breakdown.groups.map((g) => [g.label, g.color])),
    [breakdown.groups]
  );

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = breakdown.items.filter((item) => {
      if (selectedGroup !== "ALL" && item.group !== selectedGroup) return false;
      if (!q) return true;
      const haystack = `${item.merchant} ${item.rawName} ${item.accountName} ${item.group} ${item.notes ?? ""}`.toLowerCase();
      return haystack.includes(q);
    });

    if (sortBy === "date") {
      return [...filtered].sort(
        (a, b) => b.date.localeCompare(a.date) || Math.abs(b.amount) - Math.abs(a.amount)
      );
    }
    return [...filtered].sort(
      (a, b) => Math.abs(b.amount) - Math.abs(a.amount) || b.date.localeCompare(a.date)
    );
  }, [breakdown.items, selectedGroup, search, sortBy]);

  const filteredTotal = useMemo(
    () => Number(visibleItems.reduce((s, item) => s + item.amount, 0).toFixed(2)),
    [visibleItems]
  );

  const momDelta =
    previousTotal !== null && previousTotal > 0
      ? Number((breakdown.total - previousTotal).toFixed(2))
      : null;

  const positiveGroups = breakdown.groups.filter((g) => g.amount > 0);
  const positiveSum = positiveGroups.reduce((s, g) => s + g.amount, 0);

  return (
    <ModalOverlay
      onClose={onClose}
      ariaLabel={isIncome ? `Money In breakdown for ${monthLabel}` : `Money Out breakdown for ${monthLabel}`}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4 text-xs max-h-[88vh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div
              className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                isIncome ? "bg-emerald-50 text-emerald-600" : "bg-rose-50 text-rose-600"
              }`}
            >
              {isIncome ? (
                <ArrowDownLeft className="w-5 h-5" />
              ) : (
                <ArrowUpRight className="w-5 h-5" />
              )}
            </div>
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                {isIncome ? "Money In (Income)" : "Money Out (Spent)"} — {monthLabel}
              </h3>
              <p className="text-[11px] text-slate-500">
                {isIncome
                  ? "Every deposit & income source (excludes internal transfers & expense offsets)"
                  : "Net spending across categories (includes split lines, minus refunds & Shared IOUs)"}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
            title="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="grid grid-cols-3 gap-2.5 font-mono shrink-0">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[10px] font-sans text-slate-500 uppercase">
              {selectedGroup !== "ALL" || search.trim()
                ? "Filtered Subtotal"
                : isIncome
                  ? `Total In (${monthLabel})`
                  : `Total Spent (${monthLabel})`}
            </div>
            <div
              className={`text-base font-bold mt-0.5 ${
                isIncome ? "text-emerald-700" : "text-slate-900"
              }`}
            >
              {formatMoney(selectedGroup !== "ALL" || search.trim() ? filteredTotal : breakdown.total)}
            </div>
            <div className="text-[10px] font-sans text-slate-500 mt-0.5">
              {visibleItems.length} of {breakdown.itemCount} item{breakdown.itemCount === 1 ? "" : "s"}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[10px] font-sans text-slate-500 uppercase">
              {isIncome ? "Top Source" : "Top Category"}
            </div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 font-sans truncate">
              {breakdown.groups[0]?.label ?? "—"}
            </div>
            <div className="text-[10px] font-sans text-slate-500 mt-0.5 font-mono">
              {breakdown.groups[0]
                ? `${formatMoney(breakdown.groups[0].amount, { decimals: 0 })} (${breakdown.groups[0].percentage}%)`
                : "No entries"}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-[10px] font-sans text-slate-500 uppercase">
              Prev ({previousMonthShortLabel ?? "Prior"})
            </div>
            <div className="text-base font-bold text-slate-700 mt-0.5">
              {previousTotal !== null ? formatMoney(previousTotal, { decimals: 0 }) : "—"}
            </div>
            <div className="text-[10px] font-sans text-slate-500 mt-0.5">
              {momDelta !== null ? (
                <span
                  className={
                    isIncome
                      ? momDelta >= 0
                        ? "text-emerald-600"
                        : "text-rose-600"
                      : momDelta <= 0
                        ? "text-emerald-600"
                        : "text-rose-600"
                  }
                >
                  {formatMoney(momDelta, { signed: true, decimals: 0 })} MoM
                </span>
              ) : (
                "No prior data"
              )}
            </div>
          </div>
        </div>

        {/* Visual Composition Bar & Clickable Filter Chips */}
        {breakdown.groups.length > 0 ? (
          <div className="space-y-2 shrink-0">
            {positiveSum > 0 ? (
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                {positiveGroups.map((g) => (
                  <button
                    key={`bar-${g.label}`}
                    type="button"
                    onClick={() =>
                      setSelectedGroup((prev) => (prev === g.label ? "ALL" : g.label))
                    }
                    title={`${g.label}: ${formatMoney(g.amount)} (${g.percentage}%)`}
                    className="h-full cursor-pointer transition-opacity hover:opacity-80"
                    style={{
                      width: `${Math.max(1.5, (g.amount / positiveSum) * 100)}%`,
                      backgroundColor: g.color,
                    }}
                  />
                ))}
              </div>
            ) : null}

            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => setSelectedGroup("ALL")}
                className={`px-2 py-1 rounded-lg text-[11px] font-medium border cursor-pointer transition-colors ${
                  selectedGroup === "ALL"
                    ? "bg-slate-900 text-white border-slate-900"
                    : "bg-slate-50 hover:bg-slate-100 text-slate-700 border-slate-200"
                }`}
              >
                All ({breakdown.itemCount})
              </button>
              {breakdown.groups.map((g) => {
                const active = selectedGroup === g.label;
                return (
                  <button
                    key={`chip-${g.label}`}
                    type="button"
                    onClick={() =>
                      setSelectedGroup((prev) => (prev === g.label ? "ALL" : g.label))
                    }
                    className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg text-[11px] border cursor-pointer transition-colors ${
                      active
                        ? "bg-slate-900 text-white border-slate-900"
                        : "bg-white hover:bg-slate-50 text-slate-700 border-slate-200"
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: g.color }}
                    />
                    <span className="font-medium">{g.label}</span>
                    <span className={`font-mono ${active ? "text-slate-200" : "text-slate-500"}`}>
                      {formatMoney(g.amount, { decimals: 0 })}
                      {g.percentage > 0 ? ` (${g.percentage}%)` : ""}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Search & Sort Controls */}
        {breakdown.items.length > 0 ? (
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter merchant, account, or note…"
                className="w-full pl-8 pr-7 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-800 placeholder:text-slate-400 outline-none focus:border-emerald-400 focus:bg-white"
              />
              {search ? (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                  aria-label="Clear filter"
                >
                  <X className="w-3 h-3" />
                </button>
              ) : null}
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setSortBy("amount")}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  sortBy === "amount"
                    ? "bg-white text-slate-900 font-semibold shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                Largest
              </button>
              <button
                type="button"
                onClick={() => setSortBy("date")}
                className={`px-2 py-1 rounded-md cursor-pointer transition-colors ${
                  sortBy === "date"
                    ? "bg-white text-slate-900 font-semibold shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                Newest
              </button>
            </div>
          </div>
        ) : null}

        {/* Itemized List */}
        <div className="flex-1 min-h-0 overflow-y-auto rounded-xl border border-slate-200 bg-slate-50/40 px-3 divide-y divide-slate-200/80">
          {visibleItems.length === 0 ? (
            <div className="py-8 text-center text-slate-500 text-xs">
              {breakdown.items.length === 0
                ? `No ${isIncome ? "income" : "spending"} items recorded in ${monthLabel}.`
                : "No items match your current filter."}
            </div>
          ) : (
            visibleItems.map((item) => {
              const displayMerchant = cleanTransactionDisplay(item.merchant);
              const isCredit = isIncome || item.amount < 0;
              const groupColor = groupColorMap.get(item.group) ?? "#94a3b8";

              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => {
                    onClose();
                    onOpenTransaction(item.transactionId);
                  }}
                  title="Inspect or edit this transaction"
                  className="w-full py-2.5 flex items-start justify-between gap-3 text-left hover:bg-white/90 -mx-1 px-1 rounded-lg cursor-pointer transition-colors"
                >
                  <div className="min-w-0 space-y-0.5 flex-1">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="font-semibold text-slate-900 truncate">
                        {displayMerchant}
                      </span>
                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-white border border-slate-200 text-slate-600 text-[10px]">
                        <span
                          className="w-1.5 h-1.5 rounded-full shrink-0"
                          style={{ backgroundColor: groupColor }}
                        />
                        {item.group}
                      </span>
                      {item.itemKind === "split" ? (
                        <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[9px] font-medium inline-flex items-center gap-0.5">
                          <GitFork className="w-2.5 h-2.5" /> Split
                        </span>
                      ) : item.itemKind === "reimbursement" ? (
                        <span className="px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 text-[9px] font-medium inline-flex items-center gap-0.5">
                          <RotateCcw className="w-2.5 h-2.5" /> Offset
                        </span>
                      ) : null}
                    </div>
                    {item.rawName &&
                    item.rawName.toLowerCase() !== displayMerchant.toLowerCase() ? (
                      <div className="text-[10px] text-slate-500 font-mono truncate">
                        {item.rawName}
                      </div>
                    ) : null}
                    <div className="text-[10px] text-slate-500 truncate">
                      {formatShortDate(item.date)} • {item.accountName}
                      {item.notes ? ` • "${redactText(item.notes)}"` : ""}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <span
                      className={`font-mono font-semibold ${
                        isCredit ? "text-emerald-600" : "text-slate-900"
                      }`}
                    >
                      {isCredit
                        ? `+${formatMoney(Math.abs(item.amount))}`
                        : `-${formatMoney(item.amount)}`}
                    </span>
                  </div>
                </button>
              );
            })
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 shrink-0 text-[11px]">
          <span className="text-slate-500">
            Click any line item to edit category, split, or transfer status.
          </span>
          <button
            type="button"
            onClick={() => {
              onClose();
              onViewInTransactions(selectedGroup);
            }}
            className="text-emerald-700 hover:underline font-medium cursor-pointer"
          >
            View in Transactions →
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}
