"use client";

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Database,
  Landmark,
  LayoutDashboard,
  ListFilter,
  Loader2,
  LogOut,
  PiggyBank,
  RefreshCw,
  Repeat,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import { getCategoryColor, type CategoryName, type DashboardPayload } from "@/types/finance";
import { formatCurrency, formatShortDate } from "@/lib/format";
import {
  CashFlowBarChart,
  CategoryDonutChart,
  SpendingPaceChart,
} from "@/components/Charts";
import PlaidLinkButton from "@/components/PlaidLinkButton";
import TransactionsView from "@/components/TransactionsView";
import RecurringView from "@/components/RecurringView";
import BudgetsView from "@/components/BudgetsView";
import GoalsView from "@/components/GoalsView";
import ReportsView from "@/components/ReportsView";
import AccountsView from "@/components/AccountsView";

type TabId = "overview" | "transactions" | "recurring" | "budgets" | "goals" | "reports" | "accounts";

interface ToastMsg {
  id: number;
  text: string;
  type: "success" | "error" | "info";
}

export default function CentlyApp({ initialData }: { initialData: DashboardPayload }) {
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [selectedMonth, setSelectedMonth] = useState<string>(initialData.selectedMonth);
  const [txCategoryJump, setTxCategoryJump] = useState<CategoryName | "ALL">("ALL");
  const [txTagJump, setTxTagJump] = useState<string | "ALL">("ALL");
  const [syncingAll, setSyncingAll] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [toast, setToast] = useState<ToastMsg | null>(null);

  const notify = useCallback((text: string, type: "success" | "error" | "info" = "info") => {
    const id = Date.now();
    setToast({ id, text, type });
    setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 4000);
  }, []);

  const refreshData = useCallback(
    async (monthOverride?: string) => {
      const targetMonth = monthOverride ?? selectedMonth;
      const query = targetMonth ? `?month=${encodeURIComponent(targetMonth)}` : "";
      const res = await fetch(`/api/dashboard${query}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to refresh dashboard");
      const next = (await res.json()) as DashboardPayload;
      setData(next);
      setSelectedMonth(next.selectedMonth);
    },
    [selectedMonth]
  );

  // Sync month selection with backend analytics
  const handleSelectMonth = async (month: string) => {
    setSelectedMonth(month);
    try {
      await refreshData(month);
    } catch {
      notify("Could not switch month", "error");
    }
  };

  const monthIdx = data.availableMonths.indexOf(data.selectedMonth);
  const canGoPrevMonth = monthIdx !== -1 && monthIdx < data.availableMonths.length - 1;
  const canGoNextMonth = monthIdx > 0;

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await fetch("/api/plaid/sync", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Sync failed");
      await refreshData();
      const totalAdded = (body.results ?? []).reduce(
        (s: number, r: { added?: number }) => s + (r.added ?? 0),
        0
      );
      if (body.errors?.length > 0) {
        notify(`Synced with warnings: ${body.errors.join("; ")}`, "error");
      } else if ((body.results ?? []).length === 0) {
        notify("No live Plaid banks connected yet.", "info");
      } else {
        notify(`Synced all banks (+${totalAdded} new transactions)`, "success");
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : "Sync failed", "error");
    } finally {
      setSyncingAll(false);
    }
  };

  const handleLoadDemo = async () => {
    setDemoLoading(true);
    try {
      const res = await fetch("/api/demo", { method: "POST" });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "Failed to load demo");
      await refreshData("");
      notify(`Loaded 6-month demo profile (${body.transactions} transactions)`, "success");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not load demo", "error");
    } finally {
      setDemoLoading(false);
    }
  };

  const handleClearDemo = async () => {
    setDemoLoading(true);
    try {
      const res = await fetch("/api/demo", { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to clear demo");
      await refreshData("");
      notify("Cleared demo data", "info");
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not clear demo", "error");
    } finally {
      setDemoLoading(false);
    }
  };

  // Clear jump filters when leaving Transactions tab
  useEffect(() => {
    if (activeTab !== "transactions") {
      if (txCategoryJump !== "ALL") setTxCategoryJump("ALL");
      if (txTagJump !== "ALL") setTxTagJump("ALL");
    }
  }, [activeTab, txCategoryJump, txTagJump]);

  const handleLockApp = async () => {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.href = "/login";
  };

  const { currentMonth, previousMonth, netWorth, safeToSpend } = data;
  const spendingDeltaAmt =
    previousMonth && previousMonth.spending > 0
      ? currentMonth.spending - previousMonth.spending
      : null;
  const spendingDeltaPct =
    previousMonth && previousMonth.spending >= 100
      ? Number((((currentMonth.spending - previousMonth.spending) / previousMonth.spending) * 100).toFixed(1))
      : null;
  const incomeDeltaAmt =
    previousMonth && previousMonth.income > 0
      ? currentMonth.income - previousMonth.income
      : null;
  const incomeDeltaPct =
    previousMonth && previousMonth.income >= 100
      ? Number((((currentMonth.income - previousMonth.income) / previousMonth.income) * 100).toFixed(1))
      : null;

  const hasAnyData = data.transactions.length > 0 || data.accounts.length > 0 || data.manualAssets.length > 0;
  const liveItemsCount = data.items.filter(
    (i) => !i.isDemo && i.itemId !== "manual_item" && i.itemId !== "csv_imports_item"
  ).length;

  const navItems: Array<{
    id: TabId;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
  }> = [
    { id: "overview", label: "Overview", icon: LayoutDashboard },
    { id: "transactions", label: "Transactions", icon: ListFilter },
    {
      id: "recurring",
      label: "Recurring & Bills",
      icon: Repeat,
      badge: data.priceHikes.length > 0 ? data.priceHikes.length : undefined,
    },
    { id: "budgets", label: "Budgets", icon: PiggyBank },
    {
      id: "goals",
      label: "Goals",
      icon: Target,
      badge: data.goals.length > 0 ? data.goals.length : undefined,
    },
    { id: "reports", label: "Reports & Insights", icon: BarChart3 },
    { id: "accounts", label: "Accounts & Net Worth", icon: Landmark },
  ];

  const recentNonTransferTx = data.transactions
    .filter((t) => t.date.startsWith(data.selectedMonth) && !t.isTransfer && !t.isExcluded)
    .slice(0, 8);

  return (
    <div className="min-h-screen bg-[#080c14] text-slate-100 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 bg-[#0d121c] border-b lg:border-b-0 lg:border-r border-slate-800/80 flex flex-col">
        <div className="px-5 py-4 flex items-center justify-between lg:justify-start gap-2.5 border-b border-slate-800/80">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-400 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <TrendingUp className="w-4 h-4 text-[#07110d] stroke-[2.5]" />
            </div>
            <div>
              <div className="font-bold text-sm tracking-tight text-white">Cently</div>
              <div className="text-[10px] text-slate-400">Personal Cash Flow • Free</div>
            </div>
          </div>

          <div className="sm:hidden">
            <PlaidLinkButton
              configured={data.plaidStatus.configured}
              label="Link Bank"
              onSuccess={(s) => {
                void refreshData();
                notify(`Connected ${s.institutionName} (+${s.added} transactions)`, "success");
              }}
              onError={(msg) => notify(msg, "error")}
              onNeedsSetup={() => {
                setActiveTab("accounts");
                notify("Follow the 2-minute Plaid setup guide below to add your keys", "info");
              }}
            />
          </div>
        </div>

        <nav className="p-2.5 flex lg:flex-col gap-1 overflow-x-auto lg:flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`px-3 py-2.5 rounded-xl text-xs font-medium inline-flex items-center justify-between gap-2 whitespace-nowrap transition-all cursor-pointer ${
                  active
                    ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                    : "text-slate-400 hover:bg-slate-800/60 hover:text-slate-100 border border-transparent"
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </span>
                {item.badge ? (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                      item.id === "recurring"
                        ? "bg-amber-500/20 text-amber-300"
                        : "bg-emerald-500/15 text-emerald-300"
                    }`}
                  >
                    {item.badge}
                  </span>
                ) : null}
              </button>
            );
          })}
        </nav>

        {/* Bottom Sidebar Net Worth Mini Card */}
        <div className="hidden lg:block p-4 border-t border-slate-800/80 space-y-3">
          <button
            type="button"
            onClick={() => setActiveTab("accounts")}
            className="w-full text-left p-3.5 rounded-xl bg-[#090d14] hover:bg-[#0e1522] border border-slate-800/80 space-y-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Net Worth</span>
              <Wallet className="w-3.5 h-3.5 text-emerald-400" />
            </div>
            <div className="text-lg font-bold font-mono text-white">
              {formatCurrency(netWorth.netWorth, { decimals: 0 })}
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
              <span>Assets {formatCurrency(netWorth.totalAssets, { decimals: 0 })}</span>
              <span>Debt {formatCurrency(netWorth.totalLiabilities, { decimals: 0 })}</span>
            </div>
          </button>

          <div className="text-[10px] text-slate-500 flex items-center justify-between px-1">
            <span>
              Plaid:{" "}
              <strong className={data.plaidStatus.configured ? "text-emerald-400" : "text-amber-400"}>
                {data.plaidStatus.configured ? data.plaidStatus.env : "not set"}
              </strong>
            </span>
            <span>
              {data.systemStatus.storageMode === "cloud"
                ? "Cloud DB"
                : data.systemStatus.storageMode === "ephemeral"
                  ? "Ephemeral /tmp"
                  : "Local SQLite"}
            </span>
          </div>

          {data.systemStatus.authEnabled ? (
            <button
              type="button"
              onClick={() => void handleLockApp()}
              className="w-full px-3 py-1.5 rounded-lg bg-slate-800/70 hover:bg-slate-800 text-slate-300 hover:text-white text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Lock Cently</span>
            </button>
          ) : null}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Action Bar */}
        <header className="sticky top-0 z-20 px-4 sm:px-6 py-3.5 bg-[#080c14]/90 backdrop-blur-md border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-3">
          {/* Month Switcher */}
          <div className="flex items-center gap-2">
            <div className="inline-flex items-center rounded-xl bg-[#111722] border border-slate-800 p-1">
              <button
                type="button"
                disabled={!canGoPrevMonth}
                onClick={() => void handleSelectMonth(data.availableMonths[monthIdx + 1])}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25 cursor-pointer"
                title="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs font-semibold text-white min-w-[92px] text-center">
                {currentMonth.label}
              </span>
              <button
                type="button"
                disabled={!canGoNextMonth}
                onClick={() => void handleSelectMonth(data.availableMonths[monthIdx - 1])}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white disabled:opacity-25 cursor-pointer"
                title="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {data.hasDemoData ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 text-[11px]">
                <Sparkles className="w-3 h-3" />
                <span>Demo Data Active</span>
                <button
                  type="button"
                  onClick={() => void handleClearDemo()}
                  disabled={demoLoading}
                  className="ml-1 text-indigo-200 hover:text-rose-300 underline cursor-pointer"
                >
                  Clear
                </button>
              </span>
            ) : null}
          </div>

          {/* Right Action Buttons */}
          <div className="hidden sm:flex items-center gap-2">
            {!data.hasDemoData && !hasAnyData ? (
              <button
                type="button"
                onClick={() => void handleLoadDemo()}
                disabled={demoLoading}
                className="px-3 py-2 rounded-lg bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-500/35 text-indigo-300 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
              >
                {demoLoading ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Database className="w-3.5 h-3.5" />
                )}
                <span>Load Demo Data</span>
              </button>
            ) : null}

            {liveItemsCount > 0 ? (
              <button
                type="button"
                onClick={() => void handleSyncAll()}
                disabled={syncingAll}
                className="px-3 py-2 rounded-lg bg-[#192231] hover:bg-[#222e42] border border-slate-700/70 text-slate-200 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? "animate-spin" : ""}`} />
                <span>{syncingAll ? "Syncing..." : "Sync Banks"}</span>
              </button>
            ) : null}

            <PlaidLinkButton
              configured={data.plaidStatus.configured}
              label="Connect Bank via Plaid"
              onSuccess={(s) => {
                void refreshData();
                notify(`Connected ${s.institutionName} (+${s.added} transactions)`, "success");
              }}
              onError={(msg) => notify(msg, "error")}
              onNeedsSetup={() => {
                setActiveTab("accounts");
                notify("Paste your free Plaid keys into .env.local — instructions are right below!", "info");
              }}
            />
          </div>
        </header>

        {/* Main View Canvas */}
        <main className="flex-1 p-4 sm:p-6 max-w-7xl w-full mx-auto space-y-6">
          {/* Cloud Deployment Readiness Warning (Vercel only, when auth or persistent DB isn't set yet) */}
          {data.systemStatus.isVercel &&
          (!data.systemStatus.authEnabled || data.systemStatus.storageMode === "ephemeral") ? (
            <div className="p-3.5 rounded-2xl bg-amber-950/35 border border-amber-500/35 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-200">
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  <strong>Cloud setup reminder:</strong>{" "}
                  {!data.systemStatus.authEnabled ? "Set CENTLY_PASSWORD to lock this public URL" : ""}
                  {!data.systemStatus.authEnabled && data.systemStatus.storageMode === "ephemeral" ? " and " : ""}
                  {data.systemStatus.storageMode === "ephemeral"
                    ? "add DATABASE_URL (Turso) so synced banks persist across cold starts"
                    : ""}
                  .
                </span>
              </div>
              <button
                type="button"
                onClick={() => setActiveTab("accounts")}
                className="text-[11px] text-amber-300 hover:underline font-semibold cursor-pointer"
              >
                Status →
              </button>
            </div>
          ) : null}

          {/* Empty First-Run Onboarding Banner */}
          {!hasAnyData && activeTab === "overview" ? (
            <div className="p-8 rounded-3xl bg-gradient-to-br from-[#111927] via-[#0e1522] to-[#0c141d] border border-slate-800 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center mx-auto">
                <Landmark className="w-6 h-6" />
              </div>
              <div className="max-w-lg mx-auto space-y-2">
                <h1 className="text-xl font-bold text-white">
                  Your Private, Free Rocket Money Replacement
                </h1>
                <p className="text-sm text-slate-400 leading-relaxed">
                  Track every dollar you earn and spend, see Safe to Spend, catch subscription price hikes, plan goals, and monitor budgets &amp; net worth—100% locally with zero monthly fees.
                </p>
              </div>

              <div className="flex flex-wrap items-center justify-center gap-3 pt-1">
                <PlaidLinkButton
                  configured={data.plaidStatus.configured}
                  label={
                    data.plaidStatus.configured
                      ? `Connect Bank (${data.plaidStatus.env})`
                      : "Set Up Free Plaid Sync"
                  }
                  onSuccess={(s) => {
                    void refreshData();
                    notify(`Connected ${s.institutionName} (+${s.added} transactions)`, "success");
                  }}
                  onError={(msg) => notify(msg, "error")}
                  onNeedsSetup={() => setActiveTab("accounts")}
                />

                <button
                  type="button"
                  onClick={() => void handleLoadDemo()}
                  disabled={demoLoading}
                  className="px-4 py-2 rounded-lg bg-indigo-500/20 hover:bg-indigo-500/30 border border-indigo-500/40 text-indigo-200 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  {demoLoading ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Sparkles className="w-3.5 h-3.5" />
                  )}
                  <span>Try 6-Month Interactive Demo</span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("transactions")}
                  className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
                >
                  Or Import a Bank CSV
                </button>
              </div>
            </div>
          ) : null}

          {/* OVERVIEW TAB */}
          {activeTab === "overview" && hasAnyData ? (
            <>
              {/* Hero 4 KPI Cards */}
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
                {/* 1. Net Gain / Loss */}
                <div
                  className={`p-5 rounded-2xl border relative overflow-hidden ${
                    currentMonth.net >= 0
                      ? "bg-gradient-to-br from-emerald-950/50 to-[#111722] border-emerald-500/30"
                      : "bg-gradient-to-br from-rose-950/50 to-[#111722] border-rose-500/30"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-300">
                      Net {currentMonth.net >= 0 ? "Gain" : "Loss"} ({currentMonth.shortLabel})
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${
                        currentMonth.net >= 0
                          ? "bg-emerald-500/20 text-emerald-300"
                          : "bg-rose-500/20 text-rose-300"
                      }`}
                    >
                      {currentMonth.savingsRate}% saved
                    </span>
                  </div>
                  <div
                    className={`text-3xl font-bold font-mono mt-2 tracking-tight ${
                      currentMonth.net >= 0 ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {formatCurrency(currentMonth.net, { signed: true })}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1.5 flex items-center gap-1.5">
                    {currentMonth.net >= 0 ? (
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5 text-rose-400" />
                    )}
                    <span>
                      {previousMonth
                        ? `Prev (${previousMonth.shortLabel}): ${formatCurrency(previousMonth.net, {
                            signed: true,
                            decimals: 0,
                          })}`
                        : "Income minus true spending"}
                    </span>
                  </div>
                </div>

                {/* 2. Total Income */}
                <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Money In (Income)
                    </span>
                    <ArrowDownLeft className="w-4 h-4 text-emerald-400" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-white mt-2">
                    {formatCurrency(currentMonth.income)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1.5">
                    {incomeDeltaPct !== null && Math.abs(incomeDeltaPct) <= 500 ? (
                      <span className={incomeDeltaPct >= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {incomeDeltaPct >= 0 ? "↑" : "↓"} {Math.abs(incomeDeltaPct)}% vs {previousMonth?.shortLabel}
                      </span>
                    ) : incomeDeltaAmt !== null && previousMonth ? (
                      <span className={incomeDeltaAmt >= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {formatCurrency(incomeDeltaAmt, { signed: true, decimals: 0 })} vs {previousMonth.shortLabel}
                      </span>
                    ) : (
                      <span>Paychecks, interest &amp; deposits</span>
                    )}
                  </div>
                </div>

                {/* 3. Total Spending */}
                <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Money Out (Spent)
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-rose-400" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-white mt-2">
                    {formatCurrency(currentMonth.spending)}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1.5">
                    {spendingDeltaPct !== null && Math.abs(spendingDeltaPct) <= 500 ? (
                      <span className={spendingDeltaPct <= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {spendingDeltaPct <= 0 ? "↓" : "↑"} {Math.abs(spendingDeltaPct)}% vs {previousMonth?.shortLabel}
                      </span>
                    ) : spendingDeltaAmt !== null && previousMonth ? (
                      <span className={spendingDeltaAmt <= 0 ? "text-emerald-400" : "text-rose-400"}>
                        {formatCurrency(spendingDeltaAmt, { signed: true, decimals: 0 })} vs {previousMonth.shortLabel}
                      </span>
                    ) : (
                      <span>Excludes internal CC transfers</span>
                    )}
                  </div>
                </div>

                {/* 4. Safe to Spend (Rocket Money's signature spendable balance) */}
                <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Safe to Spend
                    </span>
                    <ShieldCheck
                      className={`w-4 h-4 ${
                        safeToSpend.safeToSpend >= 0 ? "text-sky-400" : "text-rose-400"
                      }`}
                    />
                  </div>
                  <div
                    className={`text-2xl font-bold font-mono mt-2 ${
                      safeToSpend.safeToSpend >= 0 ? "text-sky-300" : "text-rose-400"
                    }`}
                  >
                    {formatCurrency(safeToSpend.safeToSpend, { decimals: 0 })}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-1.5 truncate" title="Liquid Cash minus Credit Card balances, Upcoming 30-day Bills, and Monthly Goal Contributions">
                    Cash {formatCurrency(safeToSpend.liquidCash, { decimals: 0 })} − Cards{" "}
                    {formatCurrency(safeToSpend.creditCardDebt, { decimals: 0 })}
                    {safeToSpend.upcomingBills30d > 0
                      ? ` − Bills ${formatCurrency(safeToSpend.upcomingBills30d, { decimals: 0 })}`
                      : ""}
                    {safeToSpend.monthlyGoalSavings > 0
                      ? ` − Goals ${formatCurrency(safeToSpend.monthlyGoalSavings, { decimals: 0 })}`
                      : ""}
                  </div>
                </div>
              </div>

              {/* Smart Alerts & Insights Strip */}
              {data.alerts.length > 0 ? (
                <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2 text-xs font-semibold text-white">
                      <Bell className="w-4 h-4 text-amber-400" />
                      <span>Alerts &amp; Insights ({data.alerts.length})</span>
                    </div>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                    {data.alerts.map((al) => (
                      <button
                        key={al.id}
                        type="button"
                        onClick={() => setActiveTab(al.targetTab)}
                        className={`text-left p-3 rounded-xl border text-xs transition-colors cursor-pointer ${
                          al.severity === "danger"
                            ? "bg-rose-950/30 border-rose-500/35 hover:bg-rose-950/45"
                            : al.severity === "warning"
                              ? "bg-amber-950/25 border-amber-500/30 hover:bg-amber-950/40"
                              : "bg-sky-950/25 border-sky-500/25 hover:bg-sky-950/40"
                        }`}
                      >
                        <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                          <AlertTriangle
                            className={`w-3.5 h-3.5 shrink-0 ${
                              al.severity === "danger"
                                ? "text-rose-400"
                                : al.severity === "warning"
                                  ? "text-amber-300"
                                  : "text-sky-400"
                            }`}
                          />
                          <span className="truncate">{al.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5 truncate">{al.detail}</div>
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {/* Charts Row: Monthly Cash Flow + Spending Pace */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-7 p-5 rounded-2xl bg-[#111722] border border-slate-800/80">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h2 className="text-sm font-semibold text-white">
                        Monthly Income vs. Spending
                      </h2>
                      <p className="text-[11px] text-slate-400">
                        See how much you gained or lost every month
                      </p>
                    </div>
                  </div>
                  <CashFlowBarChart
                    history={data.monthlyHistory}
                    selectedMonth={data.selectedMonth}
                    onSelectMonth={(m) => void handleSelectMonth(m)}
                  />
                </div>

                <div className="xl:col-span-5 p-5 rounded-2xl bg-[#111722] border border-slate-800/80 flex flex-col justify-between">
                  <div className="mb-3">
                    <h2 className="text-sm font-semibold text-white">Spending Pace</h2>
                    <p className="text-[11px] text-slate-400">
                      Cumulative spend day-by-day vs. previous month
                    </p>
                  </div>
                  <SpendingPaceChart
                    pace={data.dailyPace}
                    currentMonthLabel={currentMonth.label}
                    previousMonthLabel={previousMonth?.label ?? null}
                  />
                </div>
              </div>

              {/* Bottom Row: Category Breakdown + Upcoming Bills + Goals + Recent Transactions */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Left Col: Category Donut + Goals Mini Card */}
                <div className="xl:col-span-6 space-y-5">
                  <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-semibold text-white">
                          Where Your Money Went ({currentMonth.shortLabel})
                        </h2>
                        <p className="text-[11px] text-slate-400">
                          Click a category to inspect those transactions
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("budgets")}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        Budgets →
                      </button>
                    </div>

                    <CategoryDonutChart
                      categories={data.categoryBreakdown}
                      totalSpending={currentMonth.spending}
                      onSelectCategory={(cat) => {
                        setTxCategoryJump(cat);
                        setActiveTab("transactions");
                      }}
                    />
                  </div>

                  {/* Financial Goals Overview Mini Card */}
                  <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Target className="w-4 h-4 text-emerald-400" />
                        <h2 className="text-sm font-semibold text-white">Financial Goals</h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("goals")}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        {data.goals.length > 0 ? "Manage goals →" : "Create goal →"}
                      </button>
                    </div>

                    {data.goals.length === 0 ? (
                      <p className="text-xs text-slate-500 py-1">
                        Track an Emergency Fund, Vacation, or Debt Payoff goal with live account syncing.
                      </p>
                    ) : (
                      <div className="space-y-3">
                        {data.goals.slice(0, 3).map((g) => (
                          <div key={g.id} className="space-y-1">
                            <div className="flex items-center justify-between text-xs">
                              <span className="font-medium text-slate-200 truncate">{g.name}</span>
                              <span className="font-mono text-slate-300 shrink-0">
                                {formatCurrency(g.effectiveCurrentAmount, { decimals: 0 })} /{" "}
                                {formatCurrency(g.targetAmount, { decimals: 0 })}{" "}
                                <span className="text-slate-500">({g.progressPct}%)</span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-800 overflow-hidden">
                              <div
                                className="h-full rounded-full transition-all duration-300"
                                style={{ width: `${g.progressPct}%`, backgroundColor: g.color }}
                              />
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Right Col: Upcoming Bills & Recent Transactions */}
                <div className="xl:col-span-6 space-y-5">
                  {/* Upcoming Bills + Recurring Summary */}
                  <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <CalendarClock className="w-4 h-4 text-sky-400" />
                        <h2 className="text-sm font-semibold text-white">Upcoming Bills</h2>
                        {data.monthlyRecurringTotal > 0 ? (
                          <span className="text-[11px] font-mono text-slate-400">
                            • {formatCurrency(data.monthlyRecurringTotal, { decimals: 0 })}/mo recurring
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab("recurring")}
                        className="text-xs text-sky-400 hover:underline cursor-pointer"
                      >
                        Bill Calendar →
                      </button>
                    </div>

                    {data.upcomingBills.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        No upcoming recurring charges detected yet—add bills manually or open the{" "}
                        <button
                          type="button"
                          onClick={() => setActiveTab("recurring")}
                          className="text-sky-400 hover:underline cursor-pointer"
                        >
                          Bill Calendar
                        </button>
                        .
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {data.upcomingBills.slice(0, 4).map((bill) => (
                          <div
                            key={`ov-bill-${bill.merchantKey}`}
                            className="flex items-center justify-between p-2.5 rounded-xl bg-[#0c121d] border border-slate-800/80 text-xs"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-medium text-slate-100 truncate">
                                {bill.merchantName}
                              </div>
                              <div className="text-[10px] text-slate-400">
                                {formatShortDate(bill.nextExpectedDate)} •{" "}
                                {bill.daysUntilNext <= 0
                                  ? "Today"
                                  : bill.daysUntilNext === 1
                                    ? "Tomorrow"
                                    : `${bill.daysUntilNext}d`}
                              </div>
                            </div>
                            <span className="font-mono font-semibold text-white shrink-0">
                              {formatCurrency(bill.lastAmount)}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Recent Transactions */}
                  <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-white">
                        Recent Activity ({currentMonth.shortLabel})
                      </h2>
                      <button
                        type="button"
                        onClick={() => setActiveTab("transactions")}
                        className="text-xs text-emerald-400 hover:underline cursor-pointer"
                      >
                        All transactions →
                      </button>
                    </div>

                    <div className="divide-y divide-slate-800/60">
                      {recentNonTransferTx.map((tx) => {
                        const isInc = tx.amount < 0;
                        const catColor = getCategoryColor(tx.category, data.customCategories);
                        return (
                          <div
                            key={tx.id}
                            onClick={() => setActiveTab("transactions")}
                            className="py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-800/30 rounded-lg px-1.5 -mx-1.5 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: catColor }}
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-slate-100 truncate">
                                  {tx.merchantName || tx.name}
                                </div>
                                <div className="text-[10px] text-slate-500">
                                  {formatShortDate(tx.date)} •{" "}
                                  {tx.splits && tx.splits.length > 0
                                    ? `Split (${tx.splits.length})`
                                    : tx.category}
                                </div>
                              </div>
                            </div>
                            <span
                              className={`font-mono font-semibold shrink-0 ${
                                isInc ? "text-emerald-400" : "text-slate-200"
                              }`}
                            >
                              {isInc
                                ? `+${formatCurrency(Math.abs(tx.amount))}`
                                : `-${formatCurrency(tx.amount)}`}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </>
          ) : null}

          {/* TRANSACTIONS TAB */}
          {activeTab === "transactions" ? (
            <TransactionsView
              transactions={data.transactions}
              accounts={data.accounts}
              rules={data.rules}
              allCategories={data.allCategories}
              customCategories={data.customCategories}
              tagSummaries={data.tagSummaries}
              selectedMonth={data.selectedMonth}
              initialCategoryFilter={txCategoryJump}
              initialTagFilter={txTagJump}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}

          {/* RECURRING & BILLS TAB */}
          {activeTab === "recurring" ? (
            <RecurringView
              expenses={data.recurringExpenses}
              income={data.recurringIncome}
              upcomingBills={data.upcomingBills}
              priceHikes={data.priceHikes}
              monthlyTotal={data.monthlyRecurringTotal}
              annualTotal={data.annualRecurringTotal}
              allCategories={data.allCategories}
              customCategories={data.customCategories}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}

          {/* BUDGETS TAB */}
          {activeTab === "budgets" ? (
            <BudgetsView
              monthLabel={currentMonth.label}
              categoryBreakdown={data.categoryBreakdown}
              budgets={data.budgets}
              expenseCategories={data.expenseCategories}
              customCategories={data.customCategories}
              safeToSpend={data.safeToSpend}
              totalIncome={currentMonth.income}
              totalSpending={currentMonth.spending}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}

          {/* GOALS TAB */}
          {activeTab === "goals" ? (
            <GoalsView
              goals={data.goals}
              accounts={data.accounts}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}

          {/* REPORTS & INSIGHTS TAB */}
          {activeTab === "reports" ? (
            <ReportsView
              annualReports={data.annualReports}
              merchantInsights={data.merchantInsights}
              transactions={data.transactions}
              customCategories={data.customCategories}
              onJumpToTag={(tag) => {
                setTxTagJump(tag);
                setActiveTab("transactions");
              }}
            />
          ) : null}

          {/* ACCOUNTS & NET WORTH TAB */}
          {activeTab === "accounts" ? (
            <AccountsView
              plaidStatus={data.plaidStatus}
              systemStatus={data.systemStatus}
              items={data.items}
              accounts={data.accounts}
              manualAssets={data.manualAssets}
              holdings={data.holdings}
              liabilities={data.liabilities}
              notificationSettings={data.notificationSettings}
              netWorth={data.netWorth}
              netWorthHistory={data.netWorthHistory}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}
        </main>
      </div>

      {/* Toast Notification */}
      {toast ? (
        <div className="fixed bottom-5 right-5 z-50 max-w-sm">
          <div
            className={`px-4 py-3 rounded-xl border shadow-2xl text-xs font-medium flex items-center gap-2 backdrop-blur-md ${
              toast.type === "success"
                ? "bg-emerald-950/90 border-emerald-500/40 text-emerald-200"
                : toast.type === "error"
                  ? "bg-rose-950/90 border-rose-500/40 text-rose-200"
                  : "bg-slate-900/95 border-slate-700 text-slate-200"
            }`}
          >
            {toast.type === "error" ? (
              <Trash2 className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : null}
            <span>{toast.text}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
