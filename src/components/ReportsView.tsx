"use client";

import { useMemo, useState } from "react";
import {
  ArrowUpRight,
  Award,
  BarChart3,
  Hash,
  ListFilter,
  Search,
  Store,
  TrendingDown,
  TrendingUp,
  X,
} from "lucide-react";
import {
  getCategoryColor,
  type AnnualReportSummary,
  type CustomCategoryRecord,
  type MerchantInsightRecord,
  type TransactionRecord,
} from "@/types/finance";
import { formatShortDate } from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";

interface ReportsViewProps {
  annualReports: AnnualReportSummary[];
  merchantInsights: MerchantInsightRecord[];
  transactions: TransactionRecord[];
  customCategories: CustomCategoryRecord[];
  onJumpToTag: (tag: string) => void;
  onInspectMerchant: (merchantName: string) => void;
}

export default function ReportsView({
  annualReports,
  merchantInsights,
  transactions,
  customCategories,
  onJumpToTag,
  onInspectMerchant,
}: ReportsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const [selectedYear, setSelectedYear] = useState<string>(
    annualReports[0]?.year ?? String(new Date().getFullYear())
  );
  const [merchantSearch, setMerchantSearch] = useState("");
  const [inspectedMerchantKey, setInspectedMerchantKey] = useState<string | null>(null);

  const report =
    annualReports.find((r) => r.year === selectedYear) ?? annualReports[0] ?? null;

  const filteredMerchants = useMemo(() => {
    const q = merchantSearch.trim().toLowerCase();
    if (!q) return merchantInsights.slice(0, 20);
    return merchantInsights
      .filter(
        (m) =>
          m.merchantName.toLowerCase().includes(q) ||
          m.category.toLowerCase().includes(q)
      )
      .slice(0, 20);
  }, [merchantInsights, merchantSearch]);

  const inspectedMerchant = useMemo(
    () =>
      inspectedMerchantKey
        ? merchantInsights.find((m) => m.merchantKey === inspectedMerchantKey) ?? null
        : null,
    [inspectedMerchantKey, merchantInsights]
  );

  const inspectedMerchantTxs = useMemo(() => {
    if (!inspectedMerchantKey) return [];
    return transactions
      .filter(
        (t) =>
          !t.isTransfer &&
          !t.isExcluded &&
          t.amount > 0 &&
          t.normalizedMerchant === inspectedMerchantKey
      )
      .slice(0, 30);
  }, [inspectedMerchantKey, transactions]);

  if (!report) {
    return (
      <div className="p-10 rounded-2xl bg-white shadow-xs border border-slate-200/90 text-center space-y-2">
        <BarChart3 className="w-8 h-8 text-slate-500 mx-auto" />
        <h3 className="text-sm font-semibold text-slate-900">No Annual Data Yet</h3>
        <p className="text-xs text-slate-500">
          Connect a bank, import a CSV, or load Demo Data to unlock Year-to-Date reports and merchant deep-dives.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {/* Year Selector Header */}
      <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-600 flex items-center justify-center">
            <BarChart3 className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              {report.year} Annual / YTD Financial Report
            </h2>
            <p className="text-xs text-slate-500">
              Netted for reimbursements &amp; internal transfers across {report.monthsActive} active month
              {report.monthsActive === 1 ? "" : "s"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5">
          {annualReports.map((r) => (
            <button
              key={r.year}
              type="button"
              onClick={() => setSelectedYear(r.year)}
              className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold cursor-pointer ${
                r.year === report.year
                  ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                  : "bg-slate-50 text-slate-500 border border-slate-200 hover:text-slate-900"
              }`}
            >
              {r.year}
            </button>
          ))}
        </div>
      </div>

      {/* Annual KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">
            Total Saved ({report.year})
          </div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              report.netSaved >= 0 ? "text-emerald-600" : "text-rose-600"
            }`}
          >
            {formatCurrency(report.netSaved, { signed: true, decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {report.savingsRate}% annual savings rate
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Earned</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {formatCurrency(report.totalIncome, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {report.bestSavingsMonth
              ? `Best month: ${report.bestSavingsMonth.label} (${formatCurrency(report.bestSavingsMonth.net, { signed: true, decimals: 0 })})`
              : "Excludes reimbursements"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Net Spend</div>
          <div className="text-2xl font-bold font-mono text-rose-600 mt-1">
            {formatCurrency(report.totalSpending, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Avg {formatCurrency(report.avgMonthlySpend, { decimals: 0 })}/mo
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Peak Spend Month</div>
          <div className="text-xl font-bold font-mono text-slate-900 mt-1">
            {report.highestSpendMonth
              ? formatCurrency(report.highestSpendMonth.spending, { decimals: 0 })
              : "$0"}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {report.highestSpendMonth ? report.highestSpendMonth.label : "No spending recorded"}
          </div>
        </div>
      </div>

      {/* Category Breakdown + Top Tags Row */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-7 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold text-slate-900">
              {report.year} Spending by Category
            </h3>
            <span className="text-[11px] text-slate-500">YTD total &amp; monthly average</span>
          </div>

          <div className="space-y-2.5">
            {report.categoryTotals.map((cat) => (
              <div key={cat.category} className="space-y-1">
                <div className="flex items-center justify-between text-xs">
                  <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    {cat.category}
                  </span>
                  <span className="font-mono text-slate-700">
                    {formatCurrency(cat.spent, { decimals: 0 })}{" "}
                    <span className="text-[10px] text-slate-500">
                      ({formatCurrency(cat.monthlyAvg, { decimals: 0 })}/mo • {cat.pct}%)
                    </span>
                  </span>
                </div>
                <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full"
                    style={{ width: `${Math.min(100, cat.pct)}%`, backgroundColor: cat.color }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Top Annual Merchants + Custom Tags */}
        <div className="xl:col-span-5 space-y-5">
          <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
            <div className="flex items-center gap-2">
              <Award className="w-4 h-4 text-amber-600" />
              <h3 className="text-sm font-semibold text-slate-900">
                Top Merchants ({report.year})
              </h3>
            </div>
            <div className="divide-y divide-slate-200/70 text-xs">
              {report.topMerchants.slice(0, 8).map((m, idx) => (
                <button
                  key={m.merchantKey}
                  type="button"
                  onClick={() => setInspectedMerchantKey(m.merchantKey)}
                  className="w-full py-2 flex items-center justify-between gap-2 text-left hover:bg-slate-100 rounded-lg px-1.5 -mx-1.5 cursor-pointer"
                >
                  <div className="min-w-0 flex items-center gap-2">
                    <span className="text-[10px] font-mono text-slate-500 w-4">
                      {idx + 1}.
                    </span>
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 truncate">{m.merchantName}</div>
                      <div className="text-[10px] text-slate-500">
                        {m.count}x • avg {formatCurrency(m.avgTicket, { decimals: 0 })}
                      </div>
                    </div>
                  </div>
                  <span className="font-mono font-semibold text-slate-900 shrink-0">
                    {formatCurrency(m.spent, { decimals: 0 })}
                  </span>
                </button>
              ))}
            </div>
          </div>

          <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
            <div className="flex items-center gap-2">
              <Hash className="w-4 h-4 text-sky-600" />
              <h3 className="text-sm font-semibold text-slate-900">Tag Rollups ({report.year})</h3>
            </div>
            {report.topTags.length === 0 ? (
              <p className="text-xs text-slate-500">
                Add #tags like <span className="font-mono text-slate-600">#trip</span> or{" "}
                <span className="font-mono text-slate-600">#tax-deductible</span> to any transaction to track cross-category totals here.
              </p>
            ) : (
              <div className="flex flex-wrap gap-2">
                {report.topTags.map((t) => (
                  <button
                    key={t.tag}
                    type="button"
                    onClick={() => onJumpToTag(t.tag)}
                    className="px-3 py-1.5 rounded-xl bg-slate-50 hover:bg-sky-50 border border-slate-200 hover:border-sky-300 text-xs inline-flex items-center gap-2 cursor-pointer transition-colors"
                  >
                    <span className="text-sky-700 font-mono">#{t.tag}</span>
                    <span className="font-mono font-semibold text-slate-900">
                      {formatCurrency(t.totalSpent, { decimals: 0 })}
                    </span>
                    <span className="text-[10px] text-slate-500">({t.transactionCount})</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* All-Time Merchant Explorer */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Store className="w-4 h-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Merchant Deep-Dive Explorer</h3>
              <p className="text-[11px] text-slate-500">
                Click any merchant to inspect lifetime spend, monthly trend, and full transaction history
              </p>
            </div>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={merchantSearch}
              onChange={(e) => setMerchantSearch(e.target.value)}
              placeholder="Filter merchants..."
              className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-900 placeholder-slate-400 outline-none"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
          {filteredMerchants.map((m) => {
            const color = getCategoryColor(m.category, customCategories);
            return (
              <button
                key={m.merchantKey}
                type="button"
                onClick={() => setInspectedMerchantKey(m.merchantKey)}
                className="p-3 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/90 hover:border-slate-300 text-left flex items-center justify-between gap-2 text-xs cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{m.merchantName}</div>
                  <div className="text-[10px] text-slate-500 mt-0.5 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: color }} />
                    <span>{m.category}</span>
                    <span>•</span>
                    <span>{m.transactionCount}x</span>
                  </div>
                </div>
                <div className="text-right font-mono shrink-0">
                  <div className="font-bold text-slate-900">
                    {formatCurrency(m.totalSpent, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    avg {formatCurrency(m.averageAmount, { decimals: 0 })}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* Merchant Deep-Dive Modal */}
      {inspectedMerchant ? (
        <div
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setInspectedMerchantKey(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[85vh] overflow-y-auto rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-base font-bold text-slate-900">{inspectedMerchant.merchantName}</h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {inspectedMerchant.category} • {inspectedMerchant.transactionCount} charges (
                  {formatShortDate(inspectedMerchant.firstDate)} – {formatShortDate(inspectedMerchant.lastDate)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInspectedMerchantKey(null)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-3 gap-2.5 font-mono">
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Lifetime Total</div>
                <div className="text-base font-bold text-slate-900 mt-0.5">
                  {formatCurrency(inspectedMerchant.totalSpent)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Avg Charge</div>
                <div className="text-base font-bold text-sky-700 mt-0.5">
                  {formatCurrency(inspectedMerchant.averageAmount)}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
                <div className="text-[10px] font-sans text-slate-500 uppercase">Transactions</div>
                <div className="text-base font-bold text-emerald-700 mt-0.5">
                  {inspectedMerchant.transactionCount}
                </div>
              </div>
            </div>

            {/* Monthly Sparkline Bars */}
            {inspectedMerchant.monthlySeries.length > 1 ? (
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Monthly Spend Trend</div>
                <div className="flex items-end gap-2 h-20 pt-2">
                  {(() => {
                    const max = Math.max(1, ...inspectedMerchant.monthlySeries.map((s) => s.spent));
                    return inspectedMerchant.monthlySeries.map((pt) => (
                      <div key={pt.month} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
                        <div
                          className="w-full max-w-[28px] rounded-t bg-emerald-500/80"
                          style={{ height: `${Math.max(8, (pt.spent / max) * 100)}%` }}
                          title={`${pt.month}: ${formatCurrency(pt.spent)}`}
                        />
                        <span className="text-[9px] font-mono text-slate-500">{pt.month.slice(5)}</span>
                      </div>
                    ));
                  })()}
                </div>
              </div>
            ) : null}

            {/* Recent Charges */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <div className="text-[10px] uppercase tracking-wider text-slate-500">Recent Charges</div>
                <button
                  type="button"
                  onClick={() => {
                    const name = inspectedMerchant.merchantName;
                    setInspectedMerchantKey(null);
                    onInspectMerchant(name);
                  }}
                  className="text-[11px] font-semibold text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <ListFilter className="w-3 h-3" />
                  <span>Edit all in Transactions</span>
                  <ArrowUpRight className="w-3 h-3" />
                </button>
              </div>
              <div className="divide-y divide-slate-200/80 max-h-56 overflow-y-auto">
                {inspectedMerchantTxs.map((tx) => (
                  <div key={tx.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-slate-700 truncate">{tx.name}</div>
                      <div className="text-[10px] text-slate-500">
                        {tx.date} • {tx.accountName}
                      </div>
                    </div>
                    <span className="font-mono font-semibold text-slate-900 shrink-0">
                      -{formatCurrency(tx.amount)}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
