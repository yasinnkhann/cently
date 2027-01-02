"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeft,
  ArrowUpRight,
  BarChart3,
  Bell,
  Calculator,
  CalendarClock,
  ChevronLeft,
  ChevronRight,
  Database,
  Eye,
  EyeOff,
  Landmark,
  LayoutDashboard,
  ListFilter,
  Loader2,
  LogOut,
  PiggyBank,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Target,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import { getCategoryColor, type CategoryName, type DashboardPayload } from "@/types/finance";
import { computeReviewQueue } from "@/lib/refundMatcher";
import {
  computeAnalytics,
  computeNeedsWantsSavings,
  computePeriodInvestmentFlows,
  computeSafeToSpend,
  computeSmartAlerts,
  computeSpendingAnomalies,
  getCurrentMonthKey,
} from "@/lib/analyticsCore";
import { cleanTransactionDisplay, formatShortDate } from "@/lib/format";
import { getMonthCashFlowBreakdown } from "@/lib/categoryContributors";
import {
  CashFlowBarChart,
  CategoryDonutChart,
  SpendingPaceChart,
} from "@/components/Charts";
import CommandPalette, { HeaderSearchBar } from "@/components/CommandPalette";
import { useMoney, usePrivacy } from "@/components/PrivacyProvider";
import PlaidLinkButton from "@/components/PlaidLinkButton";
import { fetchJson } from "@/lib/http";

function TabLoadingFallback() {
  return (
    <div className="p-10 rounded-2xl bg-white border border-slate-200/90 shadow-xs flex items-center justify-center gap-2 text-xs text-slate-500">
      <Loader2 className="w-4 h-4 animate-spin text-emerald-600" />
      <span>Loading view…</span>
    </div>
  );
}

const AskCentlyPanel = dynamic(() => import("@/components/AskCentlyPanel"), { ssr: false });
const SettingsDrawer = dynamic(() => import("@/components/SettingsDrawer"), { ssr: false });
const WhatIfSimulator = dynamic(() => import("@/components/WhatIfSimulator"), { ssr: false });
const CashFlowBreakdownModal = dynamic(() => import("@/components/CashFlowBreakdownModal"), {
  ssr: false,
});
const TransactionsView = dynamic(() => import("@/components/TransactionsView"), {
  loading: TabLoadingFallback,
});
const RecurringView = dynamic(() => import("@/components/RecurringView"), {
  loading: TabLoadingFallback,
});
const BudgetsView = dynamic(() => import("@/components/BudgetsView"), {
  loading: TabLoadingFallback,
});
const GoalsView = dynamic(() => import("@/components/GoalsView"), {
  loading: TabLoadingFallback,
});
const ReportsView = dynamic(() => import("@/components/ReportsView"), {
  loading: TabLoadingFallback,
});
const AccountsView = dynamic(() => import("@/components/AccountsView"), {
  loading: TabLoadingFallback,
});

type TabId = "overview" | "transactions" | "recurring" | "budgets" | "goals" | "reports" | "accounts";
type AccountsSectionId = "balances" | "investments" | "credit_debt";

interface NavTxJumpSnapshot {
  category?: CategoryName | "ALL";
  accountId?: string | "ALL";
  tag?: string | "ALL";
  search?: string;
  dateFrom?: string;
  dateTo?: string;
  scope?: "month" | "all";
  openTxId?: string | null;
  openReview?: boolean;
}

interface CentlyNavSnapshot {
  tab: TabId;
  month: string;
  section?: AccountsSectionId;
  txJump?: NavTxJumpSnapshot;
}

const TAB_LABELS: Record<TabId, string> = {
  overview: "Overview",
  transactions: "Transactions",
  recurring: "Recurring & Bills",
  budgets: "Budgets",
  goals: "Goals",
  reports: "Reports",
  accounts: "Accounts",
};

const SECTION_LABELS: Record<AccountsSectionId, string> = {
  balances: "Balances",
  investments: "Investments",
  credit_debt: "Credit & Debt",
};

function formatNavSnapshotLabel(snap: CentlyNavSnapshot): string {
  if (snap.tab === "accounts" && snap.section && snap.section !== "balances") {
    return `Accounts (${SECTION_LABELS[snap.section]})`;
  }
  return TAB_LABELS[snap.tab];
}

interface ToastMsg {
  id: number;
  text: string;
  type: "success" | "error" | "info";
}

export default function CentlyApp({
  initialData,
  userEmail = null,
}: {
  initialData: DashboardPayload;
  userEmail?: string | null;
}) {
  const [data, setData] = useState<DashboardPayload>(initialData);
  const [activeTab, setActiveTab] = useState<TabId>("overview");
  const [accountsSection, setAccountsSection] = useState<AccountsSectionId>("balances");
  const [selectedMonth, setSelectedMonth] = useState<string>(initialData.selectedMonth);
  const [backStack, setBackStack] = useState<CentlyNavSnapshot[]>([]);
  const [txCategoryJump, setTxCategoryJump] = useState<CategoryName | "ALL">("ALL");
  const [txAccountJump, setTxAccountJump] = useState<string | "ALL">("ALL");
  const [txTagJump, setTxTagJump] = useState<string | "ALL">("ALL");
  const [txSearchJump, setTxSearchJump] = useState<string>("");
  const [txScopeJump, setTxScopeJump] = useState<"month" | "all" | undefined>(undefined);
  const [txDateFromJump, setTxDateFromJump] = useState<string>("");
  const [txDateToJump, setTxDateToJump] = useState<string>("");
  const [txEditIdJump, setTxEditIdJump] = useState<string | null>(null);
  const [txReviewJump, setTxReviewJump] = useState(false);
  const [txJumpSeq, setTxJumpSeq] = useState(0);
  const [budgetInspectJump, setBudgetInspectJump] = useState<CategoryName | null>(null);
  const [recurringHighlightKey, setRecurringHighlightKey] = useState<string | null>(null);
  const [syncingAll, setSyncingAll] = useState(false);
  const [demoLoading, setDemoLoading] = useState(false);
  const [toast, setToast] = useState<ToastMsg | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const refreshAbortRef = useRef<AbortController | null>(null);
  const refreshSeqRef = useRef(0);
  const [stsMode, setStsMode] = useState<"all" | "checking">("checking");
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [whatIfOpen, setWhatIfOpen] = useState(false);
  const [whatIfInitialAmount, setWhatIfInitialAmount] = useState<number | null>(null);
  const [askOpen, setAskOpen] = useState(false);
  const [askInitialQuestion, setAskInitialQuestion] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [cashFlowModalKind, setCashFlowModalKind] = useState<"income" | "spending" | null>(null);
  const [showAllAlerts, setShowAllAlerts] = useState(false);

  const activeCashFlowBreakdown = useMemo(() => {
    if (!cashFlowModalKind) return null;
    return getMonthCashFlowBreakdown(
      data.transactions,
      data.selectedMonth,
      cashFlowModalKind,
      data.customCategories
    );
  }, [cashFlowModalKind, data.transactions, data.selectedMonth, data.customCategories]);
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const { privacyMode, togglePrivacyMode } = usePrivacy();
  const { formatMoney, redactText } = useMoney();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        if (window.innerWidth >= 640 && desktopSearchRef.current) {
          desktopSearchRef.current.focus();
          desktopSearchRef.current.select();
        } else {
          setPaletteOpen((v) => !v);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (!whatIfOpen || paletteOpen || askOpen) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setWhatIfOpen(false);
        setWhatIfInitialAmount(null);
      }
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [whatIfOpen, paletteOpen, askOpen]);

  const urlHydratedRef = useRef(false);
  const validTabs = useMemo(
    () => new Set<TabId>(["overview", "transactions", "recurring", "budgets", "goals", "reports", "accounts"]),
    []
  );

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      refreshAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    try {
      const saved = localStorage.getItem("cently_sts_mode");
      if (saved === "all" || saved === "checking") {
        setStsMode(saved);
      }
    } catch {
      // Ignore storage errors
    }
  }, []);

  const handleSetStsMode = useCallback((mode: "all" | "checking") => {
    setStsMode(mode);
    try {
      localStorage.setItem("cently_sts_mode", mode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const notify = useCallback((text: string, type: "success" | "error" | "info" = "info") => {
    const id = Date.now();
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    setToast({ id, text, type });
    toastTimerRef.current = setTimeout(() => {
      setToast((cur) => (cur?.id === id ? null : cur));
    }, 4000);
  }, []);

  const refreshData = useCallback(
    async (monthOverride?: string) => {
      refreshAbortRef.current?.abort();
      const controller = new AbortController();
      refreshAbortRef.current = controller;
      const mySeq = ++refreshSeqRef.current;

      const targetMonth = monthOverride ?? selectedMonth;
      const query = targetMonth ? `?month=${encodeURIComponent(targetMonth)}` : "";
      try {
        const next = await fetchJson<DashboardPayload>(`/api/dashboard${query}`, {
          cache: "no-store",
          signal: controller.signal,
          fallbackError: "Failed to refresh dashboard",
        });
        if (refreshSeqRef.current !== mySeq) return;
        setData(next);
        setSelectedMonth(next.selectedMonth);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || refreshSeqRef.current !== mySeq) {
          return;
        }
        throw err;
      }
    },
    [selectedMonth]
  );

  // Instant 0ms client-side month switch using shared analyticsCore
  const handleSelectMonth = useCallback(
    (month: string) => {
      setSelectedMonth(month);
      setData((prev) => {
        const analytics = computeAnalytics({
          transactions: prev.transactions,
          accounts: prev.accounts,
          budgets: prev.budgets,
          manualAssets: prev.manualAssets,
          customCategories: prev.customCategories,
          requestedMonth: month,
          includeCurrentMonth: true,
        });
        const nextSafeToSpend = computeSafeToSpend({
          netWorth: analytics.netWorth,
          accounts: prev.accounts,
          upcomingBills: prev.upcomingBills,
          categoryBreakdown: analytics.categoryBreakdown,
          goals: prev.goals,
        });
        const nextAnomalies = computeSpendingAnomalies({
          transactions: prev.transactions,
          selectedMonth: analytics.selectedMonth,
          categoryBreakdown: analytics.categoryBreakdown,
        });
        const nextAlerts = computeSmartAlerts({
          transactions: prev.transactions,
          selectedMonth: analytics.selectedMonth,
          categoryBreakdown: analytics.categoryBreakdown,
          upcomingBills: prev.upcomingBills,
          priceHikes: prev.priceHikes,
          safeToSpend: nextSafeToSpend,
          cashYield: prev.cashYield,
          investmentInsights: prev.investmentInsights,
          creditHealth: prev.creditHealth,
          cardTrackers: prev.cardTrackers,
          spendingAnomalies: nextAnomalies,
          netWorthInsights: prev.netWorthInsights,
          items: prev.items,
          dismissedAlertIds: prev.dismissedAlertIds,
          hasAccounts: prev.accounts.some((a) => !a.hidden),
          largeTxThreshold: prev.notificationSettings.largeTxThreshold,
        });
        const monthInvFlows = computePeriodInvestmentFlows({
          periodPrefix: analytics.selectedMonth,
          accounts: prev.accounts,
          transactions: prev.transactions,
          investmentTransactions: prev.investmentTransactions ?? [],
        });
        const nextNeedsWants = computeNeedsWantsSavings({
          income: analytics.currentMonth.income,
          categoryTotals: analytics.categoryBreakdown,
          periodInvestmentFlows: monthInvFlows,
          allocationOverrides: prev.allocationOverrides,
          transactions: prev.transactions,
          periodPrefix: analytics.selectedMonth,
        });
        return {
          ...prev,
          ...analytics,
          safeToSpend: nextSafeToSpend,
          needsWantsSavings: nextNeedsWants,
          spendingAnomalies: nextAnomalies,
          alerts: nextAlerts,
        };
      });
    },
    []
  );

  // Hydrate initial tab, section & month from URL query params once, and listen for browser Back/Forward
  const buildNavUrl = useCallback((snap: CentlyNavSnapshot): string => {
    const url = new URL(window.location.href);
    if (snap.tab === "overview") url.searchParams.delete("tab");
    else url.searchParams.set("tab", snap.tab);
    if (snap.tab === "accounts" && snap.section && snap.section !== "balances") {
      url.searchParams.set("section", snap.section);
    } else {
      url.searchParams.delete("section");
    }
    if (snap.month) url.searchParams.set("month", snap.month);
    return url.pathname + url.search + url.hash;
  }, []);

  const currentNavSnapshotRef = useRef<CentlyNavSnapshot>({
    tab: "overview",
    month: initialData.selectedMonth,
    section: "balances",
  });
  const navCursorRef = useRef(0);
  const backStackRef = useRef<CentlyNavSnapshot[]>([]);
  backStackRef.current = backStack;

  const applyNavSnapshot = useCallback(
    (snap: CentlyNavSnapshot, opts?: { updateMonth?: boolean }) => {
      currentNavSnapshotRef.current = snap;
      setActiveTab(snap.tab);
      setAccountsSection(snap.section ?? "balances");
      if (snap.txJump) {
        setTxCategoryJump(snap.txJump.category ?? "ALL");
        setTxAccountJump(snap.txJump.accountId ?? "ALL");
        setTxTagJump(snap.txJump.tag ?? "ALL");
        setTxSearchJump(snap.txJump.search ?? "");
        setTxDateFromJump(snap.txJump.dateFrom ?? "");
        setTxDateToJump(snap.txJump.dateTo ?? "");
        setTxScopeJump(snap.txJump.scope);
        setTxEditIdJump(snap.txJump.openTxId ?? null);
        setTxReviewJump(Boolean(snap.txJump.openReview));
        setTxJumpSeq((s) => s + 1);
      } else {
        setTxCategoryJump("ALL");
        setTxAccountJump("ALL");
        setTxTagJump("ALL");
        setTxSearchJump("");
        setTxDateFromJump("");
        setTxDateToJump("");
        setTxScopeJump(undefined);
        setTxEditIdJump(null);
        setTxReviewJump(false);
      }
      setBudgetInspectJump(null);
      setRecurringHighlightKey(null);
      if (opts?.updateMonth && snap.month && /^\d{4}-\d{2}$/.test(snap.month)) {
        handleSelectMonth(snap.month);
      }
    },
    [handleSelectMonth]
  );

  const pushNavHistory = useCallback(
    (nextSnap: CentlyNavSnapshot) => {
      const prev = currentNavSnapshotRef.current;
      const sameView =
        prev.tab === nextSnap.tab &&
        (prev.section ?? "balances") === (nextSnap.section ?? "balances") &&
        JSON.stringify(prev.txJump ?? null) === JSON.stringify(nextSnap.txJump ?? null);
      if (sameView) return;

      setBackStack((stack) => [...stack.slice(-29), prev]);
      currentNavSnapshotRef.current = nextSnap;
      const nextIdx = navCursorRef.current + 1;
      navCursorRef.current = nextIdx;
      try {
        window.history.pushState(
          { centlyNav: nextSnap, centlyNavIdx: nextIdx },
          "",
          buildNavUrl(nextSnap)
        );
      } catch {
        // Ignore history errors
      }
    },
    [buildNavUrl]
  );

  useEffect(() => {
    try {
      if (!urlHydratedRef.current) {
        urlHydratedRef.current = true;
        const sp = new URLSearchParams(window.location.search);
        const tabParam = sp.get("tab") as TabId | null;
        const secParam = sp.get("section") as AccountsSectionId | null;
        const monthParam = sp.get("month");
        const initTab = tabParam && validTabs.has(tabParam) ? tabParam : "overview";
        const initSec: AccountsSectionId =
          secParam === "investments" || secParam === "credit_debt" ? secParam : "balances";
        const initMonth =
          monthParam && /^\d{4}-\d{2}$/.test(monthParam)
            ? monthParam
            : initialData.selectedMonth;
        const initSnap: CentlyNavSnapshot = {
          tab: initTab,
          section: initSec,
          month: initMonth,
        };
        applyNavSnapshot(initSnap, {
          updateMonth: initMonth !== initialData.selectedMonth,
        });
        window.history.replaceState(
          { centlyNav: initSnap, centlyNavIdx: 0 },
          "",
          buildNavUrl(initSnap)
        );
      }
    } catch {
      // Ignore URL/history errors
    }

    const onPopState = (e: PopStateEvent) => {
      try {
        const stateObj = e.state as
          | { centlyNav?: CentlyNavSnapshot; centlyNavIdx?: number }
          | null;
        const sp = new URLSearchParams(window.location.search);
        const urlTab = sp.get("tab") as TabId | null;
        const urlSec = sp.get("section") as AccountsSectionId | null;
        const urlMonth = sp.get("month");
        const fallbackSnap: CentlyNavSnapshot = {
          tab: urlTab && validTabs.has(urlTab) ? urlTab : "overview",
          section:
            urlSec === "investments" || urlSec === "credit_debt" ? urlSec : "balances",
          month:
            urlMonth && /^\d{4}-\d{2}$/.test(urlMonth)
              ? urlMonth
              : currentNavSnapshotRef.current.month,
        };
        const targetSnap = stateObj?.centlyNav ?? fallbackSnap;
        const targetIdx =
          typeof stateObj?.centlyNavIdx === "number" ? stateObj.centlyNavIdx : 0;

        if (targetIdx < navCursorRef.current) {
          const stepsBack = navCursorRef.current - targetIdx;
          setBackStack((stack) => stack.slice(0, Math.max(0, stack.length - stepsBack)));
        } else if (targetIdx > navCursorRef.current) {
          const prev = currentNavSnapshotRef.current;
          setBackStack((stack) => [...stack.slice(-29), prev]);
        }
        navCursorRef.current = targetIdx;
        applyNavSnapshot(targetSnap, { updateMonth: false });
      } catch {
        // Ignore popstate errors
      }
    };

    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [validTabs, initialData.selectedMonth, applyNavSnapshot, buildNavUrl]);

  // Keep current URL's ?month= synced in-place without overwriting tab history
  useEffect(() => {
    if (!urlHydratedRef.current) return;
    currentNavSnapshotRef.current = {
      ...currentNavSnapshotRef.current,
      month: selectedMonth,
    };
    try {
      const nextUrl = buildNavUrl(currentNavSnapshotRef.current);
      window.history.replaceState(
        {
          centlyNav: currentNavSnapshotRef.current,
          centlyNavIdx: navCursorRef.current,
        },
        "",
        nextUrl
      );
    } catch {
      // Ignore history errors
    }
  }, [selectedMonth, buildNavUrl]);

  const monthIdx = data.availableMonths.indexOf(data.selectedMonth);
  const canGoPrevMonth = monthIdx !== -1 && monthIdx < data.availableMonths.length - 1;
  const canGoNextMonth = monthIdx > 0;

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const body = await fetchJson<{
        results?: Array<{ added?: number }>;
        errors?: string[];
      }>("/api/plaid/sync", {
        method: "POST",
        fallbackError: "Sync failed",
      });
      await refreshData();
      const totalAdded = (body.results ?? []).reduce(
        (s: number, r: { added?: number }) => s + (r.added ?? 0),
        0
      );
      if ((body.errors?.length ?? 0) > 0) {
        notify(`Synced with warnings: ${body.errors!.join("; ")}`, "error");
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
      const body = await fetchJson<{ transactions?: number }>("/api/demo", {
        method: "POST",
        fallbackError: "Failed to load demo",
      });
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

  const openWhatIf = useCallback((amount?: number | null) => {
    setWhatIfInitialAmount(amount ?? null);
    setWhatIfOpen(true);
  }, []);

  const openAsk = useCallback((initialQuestion?: string) => {
    setAskInitialQuestion(initialQuestion?.trim() ? initialQuestion.trim() : null);
    setAskOpen(true);
  }, []);

  const navigateTab = useCallback(
    (nextTab: TabId) => {
      if (nextTab !== "transactions") {
        setTxCategoryJump("ALL");
        setTxAccountJump("ALL");
        setTxTagJump("ALL");
        setTxSearchJump("");
        setTxDateFromJump("");
        setTxDateToJump("");
        setTxScopeJump(undefined);
        setTxEditIdJump(null);
        setTxReviewJump(false);
      }
      if (nextTab !== "budgets") {
        setBudgetInspectJump(null);
      }
      if (nextTab !== "recurring") {
        setRecurringHighlightKey(null);
      }
      const nextSec: AccountsSectionId =
        nextTab === "accounts" ? accountsSection : "balances";
      pushNavHistory({
        tab: nextTab,
        month: selectedMonth,
        section: nextSec,
      });
      setActiveTab(nextTab);
    },
    [accountsSection, selectedMonth, pushNavHistory]
  );

  const handleAccountsSectionChange = useCallback(
    (nextSec: AccountsSectionId) => {
      setAccountsSection(nextSec);
      pushNavHistory({
        tab: "accounts",
        month: selectedMonth,
        section: nextSec,
      });
    },
    [selectedMonth, pushNavHistory]
  );

  const jumpToTransactions = useCallback(
    (opts?: {
      category?: CategoryName | "ALL";
      accountId?: string | "ALL";
      tag?: string | "ALL";
      search?: string;
      dateFrom?: string;
      dateTo?: string;
      scope?: "month" | "all";
      openTxId?: string | null;
      openReview?: boolean;
    }) => {
      const txJump: NavTxJumpSnapshot = {
        category: opts?.category ?? "ALL",
        accountId: opts?.accountId ?? "ALL",
        tag: opts?.tag ?? "ALL",
        search: opts?.search ?? "",
        dateFrom: opts?.dateFrom ?? "",
        dateTo: opts?.dateTo ?? "",
        scope: opts?.scope,
        openTxId: opts?.openTxId ?? null,
        openReview: Boolean(opts?.openReview),
      };
      setTxCategoryJump(txJump.category ?? "ALL");
      setTxAccountJump(txJump.accountId ?? "ALL");
      setTxTagJump(txJump.tag ?? "ALL");
      setTxSearchJump(txJump.search ?? "");
      setTxDateFromJump(txJump.dateFrom ?? "");
      setTxDateToJump(txJump.dateTo ?? "");
      setTxScopeJump(txJump.scope);
      setTxEditIdJump(txJump.openTxId ?? null);
      setTxReviewJump(Boolean(txJump.openReview));
      setTxJumpSeq((s) => s + 1);
      setBudgetInspectJump(null);
      setRecurringHighlightKey(null);
      pushNavHistory({
        tab: "transactions",
        month: selectedMonth,
        txJump,
      });
      setActiveTab("transactions");
    },
    [selectedMonth, pushNavHistory]
  );

  const handleGoBack = useCallback(() => {
    if (backStackRef.current.length === 0) return;
    if (navCursorRef.current > 0) {
      try {
        window.history.back();
        return;
      } catch {
        // Fallback to local stack pop
      }
    }
    const prev = backStackRef.current[backStackRef.current.length - 1];
    setBackStack((stack) => stack.slice(0, -1));
    applyNavSnapshot(prev, { updateMonth: false });
  }, [applyNavSnapshot]);

  const handleLockApp = async () => {
    try {
      const res = await fetch("/api/auth/logout", { method: "POST" });
      if (!res.ok) throw new Error("Failed to lock app");
      window.location.href = "/login";
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not sign out right now", "error");
    }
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

  const reviewCount = useMemo(
    () => computeReviewQueue(data.transactions).length,
    [data.transactions]
  );

  const needsReauthItems = useMemo(
    () =>
      data.items.filter(
        (i) => !i.isDemo && (i.status === "needs_reauth" || i.status === "error")
      ),
    [data.items]
  );

  const isEarlyMonthBanner = useMemo(() => {
    const now = new Date();
    const todayYm = getCurrentMonthKey(now);
    const day = now.getDate();
    return (
      day <= 4 &&
      currentMonth.month === todayYm &&
      previousMonth !== null &&
      previousMonth.spending >= 100 &&
      currentMonth.spending < previousMonth.spending * 0.15
    );
  }, [currentMonth.month, currentMonth.spending, previousMonth]);

  const navItems: Array<{
    id: TabId;
    label: string;
    mobileLabel: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number;
    badgeTone?: "amber" | "rose" | "emerald";
  }> = [
    { id: "overview", label: "Overview", mobileLabel: "Home", icon: LayoutDashboard },
    {
      id: "transactions",
      label: "Transactions",
      mobileLabel: "Txns",
      icon: ListFilter,
      badge: reviewCount > 0 ? reviewCount : undefined,
      badgeTone: "amber",
    },
    {
      id: "recurring",
      label: "Recurring & Bills",
      mobileLabel: "Bills",
      icon: Repeat,
      badge: data.priceHikes.length > 0 ? data.priceHikes.length : undefined,
      badgeTone: "amber",
    },
    { id: "budgets", label: "Budgets", mobileLabel: "Budgets", icon: PiggyBank },
    {
      id: "goals",
      label: "Goals",
      mobileLabel: "Goals",
      icon: Target,
      badge: data.goals.length > 0 ? data.goals.length : undefined,
      badgeTone: "emerald",
    },
    { id: "reports", label: "Reports & Insights", mobileLabel: "Reports", icon: BarChart3 },
    {
      id: "accounts",
      label: "Accounts & Net Worth",
      mobileLabel: "Accounts",
      icon: Landmark,
      badge: needsReauthItems.length > 0 ? needsReauthItems.length : undefined,
      badgeTone: "rose",
    },
  ];

  const recentNonTransferTx = data.transactions
    .filter((t) => t.date.startsWith(data.selectedMonth) && !t.isTransfer && !t.isExcluded)
    .slice(0, 8);

  return (
    <div className="min-h-screen bg-[#f6f8fc] text-slate-900 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 bg-white border-b lg:border-b-0 lg:border-r border-slate-200/90 flex flex-col">
        <div className="px-5 py-4 flex items-center justify-between lg:justify-start gap-2.5 border-b border-slate-200/90">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 flex items-center justify-center shadow-lg shadow-emerald-500/20">
              <TrendingUp className="w-4 h-4 text-white stroke-[2.5]" />
            </div>
            <div>
              <div className="font-bold text-sm tracking-tight text-slate-900">Cently</div>
              <div className="text-[10px] text-slate-500">Personal Cash Flow • Free</div>
            </div>
          </div>

          <div className="flex items-center gap-1.5 lg:hidden">
            <button
              type="button"
              onClick={() => openAsk()}
              className="p-2 rounded-lg bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
              title="Ask Cently"
              aria-label="Open Ask Cently"
            >
              <Sparkles className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => openWhatIf()}
              className="p-2 rounded-lg bg-slate-100 hover:bg-violet-50 text-slate-700 hover:text-violet-700 cursor-pointer"
              title="Can I Afford This? What-If Simulator"
              aria-label="Open What-If Simulator"
            >
              <Calculator className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setPaletteOpen(true)}
              className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              title="Command Palette (Cmd+K)"
            >
              <Search className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={togglePrivacyMode}
              className={`p-2 rounded-lg cursor-pointer transition-colors ${
                privacyMode
                  ? "bg-indigo-100 text-indigo-700"
                  : "bg-slate-100 hover:bg-slate-200 text-slate-700"
              }`}
              title={privacyMode ? "Show Balances (Shift+P)" : "Hide Balances (Shift+P)"}
            >
              {privacyMode ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
            </button>
            {liveItemsCount > 0 ? (
              <button
                type="button"
                onClick={() => void handleSyncAll()}
                disabled={syncingAll}
                className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer disabled:opacity-50"
                title="Sync Banks"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? "animate-spin" : ""}`} />
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 cursor-pointer"
              title="Settings, Alerts & Backups"
              aria-label="Open Settings"
            >
              <Settings className="w-3.5 h-3.5" />
            </button>
            <div className="sm:hidden">
              <PlaidLinkButton
                configured={data.plaidStatus.configured}
                label="Link"
                onSuccess={(s) => {
                  void refreshData();
                  notify(`Connected ${s.institutionName} (+${s.added} transactions)`, "success");
                }}
                onError={(msg) => notify(msg, "error")}
                onNeedsSetup={() => {
                  setSettingsOpen(true);
                  notify("Follow the Plaid setup guide in Settings to add your keys", "info");
                }}
              />
            </div>
            {data.systemStatus.authEnabled ? (
              <button
                type="button"
                onClick={() => void handleLockApp()}
                className="p-2 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer"
                title={data.systemStatus.authMode === "google" ? "Sign Out" : "Lock Cently"}
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            ) : null}
          </div>
        </div>

        <nav className="hidden lg:flex lg:flex-col gap-1 lg:flex-1 p-2.5">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                className={`px-3 py-2.5 rounded-xl text-xs font-medium inline-flex items-center justify-between gap-2 whitespace-nowrap transition-all cursor-pointer ${
                  active
                    ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                    : "text-slate-500 hover:bg-slate-100 hover:text-slate-900 border border-transparent"
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  <span>{item.label}</span>
                </span>
                {item.badge ? (
                  <span
                    className={`px-1.5 py-0.5 rounded-full text-[10px] font-mono font-bold ${
                      item.badgeTone === "rose"
                        ? "bg-rose-100 text-rose-700"
                        : item.badgeTone === "amber"
                          ? "bg-amber-100 text-amber-700"
                          : "bg-emerald-50 text-emerald-700"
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
        <div className="hidden lg:block p-4 border-t border-slate-200/90 space-y-3">
          <button
            type="button"
            onClick={() => navigateTab("accounts")}
            className="w-full text-left p-3.5 rounded-xl bg-slate-50 hover:bg-slate-100 border border-slate-200/90 space-y-2 transition-colors cursor-pointer"
          >
            <div className="flex items-center justify-between text-[11px] text-slate-500">
              <span>Net Worth</span>
              <Wallet className="w-3.5 h-3.5 text-emerald-600" />
            </div>
            <div className="text-lg font-bold font-mono text-slate-900">
              {formatMoney(netWorth.netWorth, { decimals: 0 })}
            </div>
            <div className="flex items-center justify-between text-[10px] font-mono text-slate-500">
              <span>Assets {formatMoney(netWorth.totalAssets, { decimals: 0 })}</span>
              <span>Debt {formatMoney(netWorth.totalLiabilities, { decimals: 0 })}</span>
            </div>
          </button>

          <div className="text-[10px] text-slate-500 flex items-center justify-between px-1">
            <span>
              Plaid:{" "}
              <strong className={data.plaidStatus.configured ? "text-emerald-600" : "text-amber-600"}>
                {data.plaidStatus.configured ? data.plaidStatus.env : "not set"}
              </strong>
            </span>
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="inline-flex items-center gap-1 text-slate-600 hover:text-slate-900 font-medium cursor-pointer"
            >
              <Settings className="w-3 h-3" />
              <span>Settings</span>
            </button>
          </div>

          {userEmail ? (
            <div
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/80 flex items-center gap-2 text-[11px] text-slate-600"
              title={`Signed in as ${userEmail}`}
            >
              <span className="w-5 h-5 rounded-full bg-emerald-100 text-emerald-700 font-bold text-[10px] flex items-center justify-center uppercase shrink-0">
                {userEmail.slice(0, 1)}
              </span>
              <span className="truncate font-medium">{userEmail}</span>
            </div>
          ) : null}

          {data.systemStatus.authEnabled ? (
            <button
              type="button"
              onClick={() => void handleLockApp()}
              className="w-full px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-600 hover:text-slate-900 text-[11px] inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>{data.systemStatus.authMode === "google" ? "Sign Out" : "Lock Cently"}</span>
            </button>
          ) : null}
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Action Bar */}
        <header className="sticky top-0 z-20 px-4 sm:px-6 py-3 bg-white/90 backdrop-blur-md border-b border-slate-200/90 flex items-center justify-between gap-3">
          {/* Back Button + Month Switcher */}
          <div className="flex items-center gap-2 shrink-0">
            {backStack.length > 0 ? (
              <button
                type="button"
                onClick={handleGoBack}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 rounded-xl bg-white hover:bg-slate-50 shadow-xs border border-slate-200 text-slate-700 hover:text-slate-900 text-xs font-medium cursor-pointer transition-colors"
                title={`Back to ${formatNavSnapshotLabel(backStack[backStack.length - 1])}`}
                aria-label={`Back to ${formatNavSnapshotLabel(backStack[backStack.length - 1])}`}
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Back</span>
              </button>
            ) : null}
            <div className="inline-flex items-center rounded-xl bg-white shadow-xs border border-slate-200 p-1">
              <button
                type="button"
                disabled={!canGoPrevMonth}
                onClick={() => void handleSelectMonth(data.availableMonths[monthIdx + 1])}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25 cursor-pointer"
                title="Previous month"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <span className="px-3 text-xs font-semibold text-slate-900 min-w-[92px] text-center">
                {currentMonth.label}
              </span>
              <button
                type="button"
                disabled={!canGoNextMonth}
                onClick={() => void handleSelectMonth(data.availableMonths[monthIdx - 1])}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 disabled:opacity-25 cursor-pointer"
                title="Next month"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            {data.hasDemoData ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200 text-indigo-700 text-[11px]">
                <Sparkles className="w-3 h-3" />
                <span className="hidden xl:inline">Demo Data Active</span>
                <span className="xl:hidden">Demo</span>
                <button
                  type="button"
                  onClick={() => void handleClearDemo()}
                  disabled={demoLoading}
                  className="ml-1 text-indigo-800 hover:text-rose-700 underline cursor-pointer"
                >
                  Clear
                </button>
              </span>
            ) : null}
          </div>

          {/* Centered Search Bar with Live Dropdown */}
          <div className="hidden md:flex flex-1 justify-center min-w-0 px-2">
            <HeaderSearchBar
              inputRef={desktopSearchRef}
              data={data}
              privacyMode={privacyMode}
              reviewCount={reviewCount}
              liveItemsCount={liveItemsCount}
              onTogglePrivacy={togglePrivacyMode}
              onSyncAll={() => void handleSyncAll()}
              onOpenWhatIf={() => openWhatIf()}
              onOpenAsk={openAsk}
              onNavigateTab={(tab) => navigateTab(tab)}
              onInspectBudget={(cat) => {
                setBudgetInspectJump(cat);
                navigateTab("budgets");
              }}
              onJumpTransactions={(opts) => jumpToTransactions(opts)}
              onJumpRecurring={(merchantKey) => {
                setRecurringHighlightKey(merchantKey);
                navigateTab("recurring");
              }}
              onNotify={notify}
            />
          </div>

          {/* Right Action Buttons */}
          <div className="hidden sm:flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => openAsk()}
              className="px-2.5 py-1.5 rounded-xl border bg-white shadow-2xs hover:bg-emerald-50 hover:border-emerald-300 border-slate-200 text-slate-700 hover:text-emerald-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              title="Ask Cently about your spending, bills & trends"
              aria-label="Ask Cently"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              <span>Ask</span>
            </button>

            <button
              type="button"
              onClick={() => openWhatIf()}
              className="p-2 rounded-xl border bg-white shadow-2xs hover:bg-violet-50 hover:border-violet-300 border-slate-200 text-slate-600 hover:text-violet-700 inline-flex items-center justify-center cursor-pointer transition-colors"
              title="What-If Purchase & Income Simulator"
              aria-label="What-If Simulator"
            >
              <Calculator className="w-4 h-4" />
            </button>

            <button
              type="button"
              onClick={togglePrivacyMode}
              className={`p-2 rounded-xl border inline-flex items-center justify-center cursor-pointer transition-colors ${
                privacyMode
                  ? "bg-indigo-50 hover:bg-indigo-100 border-indigo-300 text-indigo-700"
                  : "bg-white shadow-2xs hover:bg-slate-50 border-slate-200 text-slate-600 hover:text-slate-900"
              }`}
              title={privacyMode ? "Show Balances (Shift+P)" : "Hide Balances (Shift+P)"}
              aria-label={privacyMode ? "Show Balances" : "Hide Balances"}
            >
              {privacyMode ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
            </button>

            {!data.hasDemoData && !hasAnyData ? (
              <button
                type="button"
                onClick={() => void handleLoadDemo()}
                disabled={demoLoading}
                className="px-3 py-2 rounded-lg bg-indigo-50 hover:bg-indigo-100 border border-indigo-300 text-indigo-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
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
                title={syncingAll ? "Syncing..." : "Sync Banks"}
                aria-label={syncingAll ? "Syncing banks" : "Sync Banks"}
                className="px-2.5 lg:px-3 py-2 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAll ? "animate-spin" : ""}`} />
                <span className="hidden lg:inline">{syncingAll ? "Syncing..." : "Sync Banks"}</span>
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
                setSettingsOpen(true);
                notify("Follow the Plaid setup guide in Settings to add your keys", "info");
              }}
            />
          </div>
        </header>

        {/* Main View Canvas */}
        <main className="flex-1 p-4 sm:p-6 pb-24 lg:pb-6 max-w-7xl w-full mx-auto space-y-6">
          {/* Global Re-authenticate Bank Alert Banner */}
          {needsReauthItems.length > 0 ? (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-3 text-xs">
              <div className="flex items-center gap-2.5 text-amber-900 min-w-0">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                <div className="min-w-0">
                  <strong>Bank connection needs attention:</strong>{" "}
                  {needsReauthItems.map((i) => i.institutionName).join(", ")}. Re-authenticate so balances and transactions keep syncing.
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {needsReauthItems.map((item) =>
                  item.status === "needs_reauth" ? (
                    <PlaidLinkButton
                      key={item.id}
                      configured={data.plaidStatus.configured}
                      updateItemId={item.id}
                      label={`Reconnect ${item.institutionName}`}
                      variant="warning"
                      onSuccess={(s) => {
                        void refreshData();
                        notify(`Reconnected ${s.institutionName}`, "success");
                      }}
                      onError={(msg) => notify(msg, "error")}
                    />
                  ) : (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => navigateTab("accounts")}
                      className="px-3 py-1.5 rounded-lg bg-amber-100 hover:bg-amber-200 text-amber-900 font-semibold text-xs cursor-pointer"
                    >
                      Inspect {item.institutionName} →
                    </button>
                  )
                )}
              </div>
            </div>
          ) : null}

          {/* Early-Month Comparison Helper */}
          {isEarlyMonthBanner && previousMonth && activeTab === "overview" ? (
            <div className="px-4 py-2.5 rounded-2xl bg-sky-50/80 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="text-sky-900">
                Early in <strong>{currentMonth.label}</strong> ({formatMoney(currentMonth.spending, { decimals: 0 })} cleared so far) — jump to full <strong>{previousMonth.label}</strong> numbers anytime.
              </span>
              <button
                type="button"
                onClick={() => handleSelectMonth(previousMonth.month)}
                className="px-2.5 py-1 rounded-lg bg-white hover:bg-sky-100 border border-sky-300 text-sky-700 font-semibold text-[11px] cursor-pointer"
              >
                View {previousMonth.label} →
              </button>
            </div>
          ) : null}

          {/* Cloud Deployment Readiness Warning (Vercel only, when auth or persistent DB isn't set yet) */}
          {data.systemStatus.isVercel &&
          (!data.systemStatus.authEnabled || data.systemStatus.storageMode === "ephemeral") ? (
            <div className="p-3.5 rounded-2xl bg-amber-50 border border-amber-300 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-amber-900">
                <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0" />
                <span>
                  <strong>Cloud setup reminder:</strong>{" "}
                  {!data.systemStatus.authEnabled ? "Configure Google OAuth or CENTLY_PASSWORD to lock this public URL" : ""}
                  {!data.systemStatus.authEnabled && data.systemStatus.storageMode === "ephemeral" ? " and " : ""}
                  {data.systemStatus.storageMode === "ephemeral"
                    ? "add DATABASE_URL (Turso) so synced banks persist across cold starts"
                    : ""}
                  .
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="text-[11px] text-amber-700 hover:underline font-semibold cursor-pointer"
              >
                Status →
              </button>
            </div>
          ) : null}

          {/* Empty First-Run Onboarding Banner */}
          {!hasAnyData && activeTab === "overview" ? (
            <div className="p-8 rounded-3xl bg-gradient-to-br from-emerald-50/80 via-white to-sky-50/70 shadow-xs border border-slate-200 text-center space-y-5">
              <div className="w-12 h-12 rounded-2xl bg-emerald-50 border border-emerald-200 text-emerald-600 flex items-center justify-center mx-auto">
                <Landmark className="w-6 h-6" />
              </div>
              <div className="max-w-lg mx-auto space-y-2">
                <h1 className="text-xl font-bold text-slate-900">
                  Your Private, Free Rocket Money Replacement
                </h1>
                <p className="text-sm text-slate-500 leading-relaxed">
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
                  onNeedsSetup={() => setSettingsOpen(true)}
                />

                <button
                  type="button"
                  onClick={() => void handleLoadDemo()}
                  disabled={demoLoading}
                  className="px-4 py-2 rounded-lg bg-indigo-100 hover:bg-indigo-100 border border-indigo-300 text-indigo-800 text-xs font-semibold inline-flex items-center gap-2 cursor-pointer"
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
                  onClick={() => navigateTab("transactions")}
                  className="px-4 py-2 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs font-medium cursor-pointer"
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
                      ? "bg-gradient-to-br from-emerald-50 via-white to-white shadow-xs border-emerald-200"
                      : "bg-gradient-to-br from-rose-50 via-white to-white shadow-xs border-rose-200"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-600">
                      Net {currentMonth.net >= 0 ? "Gain" : "Loss"} ({currentMonth.shortLabel})
                    </span>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-mono font-semibold ${
                        currentMonth.net >= 0
                          ? "bg-emerald-100 text-emerald-700"
                          : "bg-rose-100 text-rose-700"
                      }`}
                    >
                      {currentMonth.savingsRate}% saved
                    </span>
                  </div>
                  <div
                    className={`text-3xl font-bold font-mono mt-2 tracking-tight ${
                      currentMonth.net >= 0 ? "text-emerald-600" : "text-rose-600"
                    }`}
                  >
                    {formatMoney(currentMonth.net, { signed: true })}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center gap-1.5">
                    {currentMonth.net >= 0 ? (
                      <TrendingUp className="w-3.5 h-3.5 text-emerald-600" />
                    ) : (
                      <TrendingDown className="w-3.5 h-3.5 text-rose-600" />
                    )}
                    <span>
                      {previousMonth
                        ? `Prev (${previousMonth.shortLabel}): ${formatMoney(previousMonth.net, {
                            signed: true,
                            decimals: 0,
                          })}`
                        : "Income minus true spending"}
                    </span>
                  </div>
                </div>

                {/* 2. Total Income */}
                <button
                  type="button"
                  onClick={() => setCashFlowModalKind("income")}
                  className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 hover:border-emerald-300 hover:shadow-sm transition-all cursor-pointer text-left w-full group"
                  title="Click for detailed breakdown of this month's income"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Money In (Income)
                    </span>
                    <ArrowDownLeft className="w-4 h-4 text-emerald-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-slate-900 mt-2">
                    {formatMoney(currentMonth.income)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between gap-2">
                    <span>
                      {incomeDeltaPct !== null && Math.abs(incomeDeltaPct) <= 500 ? (
                        <span className={incomeDeltaPct >= 0 ? "text-emerald-600" : "text-rose-600"}>
                          {incomeDeltaPct >= 0 ? "↑" : "↓"} {Math.abs(incomeDeltaPct)}% vs {previousMonth?.shortLabel}
                        </span>
                      ) : incomeDeltaAmt !== null && previousMonth ? (
                        <span className={incomeDeltaAmt >= 0 ? "text-emerald-600" : "text-rose-600"}>
                          {formatMoney(incomeDeltaAmt, { signed: true, decimals: 0 })} vs {previousMonth.shortLabel}
                        </span>
                      ) : (
                        <span>Paychecks, interest &amp; deposits</span>
                      )}
                    </span>
                    <span className="text-[10px] font-medium text-emerald-700 opacity-75 group-hover:opacity-100 shrink-0">
                      Breakdown →
                    </span>
                  </div>
                </button>

                {/* 3. Total Spending */}
                <button
                  type="button"
                  onClick={() => setCashFlowModalKind("spending")}
                  className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 hover:border-rose-300 hover:shadow-sm transition-all cursor-pointer text-left w-full group"
                  title="Click for detailed breakdown of this month's spending"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                      Money Out (Spent)
                    </span>
                    <ArrowUpRight className="w-4 h-4 text-rose-600" />
                  </div>
                  <div className="text-2xl font-bold font-mono text-slate-900 mt-2">
                    {formatMoney(currentMonth.spending)}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-1.5 flex items-center justify-between gap-2">
                    <span>
                      {spendingDeltaPct !== null && Math.abs(spendingDeltaPct) <= 500 ? (
                        <span className={spendingDeltaPct <= 0 ? "text-emerald-600" : "text-rose-600"}>
                          {spendingDeltaPct <= 0 ? "↓" : "↑"} {Math.abs(spendingDeltaPct)}% vs {previousMonth?.shortLabel}
                        </span>
                      ) : spendingDeltaAmt !== null && previousMonth ? (
                        <span className={spendingDeltaAmt <= 0 ? "text-emerald-600" : "text-rose-600"}>
                          {formatMoney(spendingDeltaAmt, { signed: true, decimals: 0 })} vs {previousMonth.shortLabel}
                        </span>
                      ) : (
                        <span>Excludes internal CC transfers</span>
                      )}
                    </span>
                    <span className="text-[10px] font-medium text-rose-700 opacity-75 group-hover:opacity-100 shrink-0">
                      Breakdown →
                    </span>
                  </div>
                </button>

                {/* 4. Safe to Spend (with Checking-Only vs. All Cash toggle) */}
                {(() => {
                  const displaySts =
                    stsMode === "checking" ? safeToSpend.checkingSafeToSpend : safeToSpend.safeToSpend;
                  const displayCash =
                    stsMode === "checking" ? safeToSpend.checkingCash : safeToSpend.liquidCash;
                  return (
                    <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                          Safe to Spend
                        </span>
                        <div className="inline-flex rounded-md bg-slate-100 border border-slate-200 p-0.5 text-[10px]">
                          <button
                            type="button"
                            onClick={() => handleSetStsMode("checking")}
                            className={`px-1.5 py-0.5 rounded cursor-pointer transition-all ${
                              stsMode === "checking"
                                ? "bg-white text-slate-900 font-semibold shadow-2xs"
                                : "text-slate-500 hover:text-slate-900"
                            }`}
                          >
                            Checking
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSetStsMode("all")}
                            className={`px-1.5 py-0.5 rounded cursor-pointer transition-all ${
                              stsMode === "all"
                                ? "bg-white text-slate-900 font-semibold shadow-2xs"
                                : "text-slate-500 hover:text-slate-900"
                            }`}
                          >
                            All Cash
                          </button>
                        </div>
                      </div>
                      <div
                        className={`text-2xl font-bold font-mono mt-2 ${
                          displaySts >= 0 ? "text-sky-700" : "text-rose-600"
                        }`}
                      >
                        {formatMoney(displaySts, { decimals: 0 })}
                      </div>
                      <div
                        className="text-[11px] text-slate-500 mt-1.5 truncate"
                        title="Checking or All Liquid Cash minus Credit Card balances, Upcoming 30-day Bills, and Monthly Goal Contributions"
                      >
                        {stsMode === "checking" ? "Checking" : "Cash"}{" "}
                        {formatMoney(displayCash, { decimals: 0 })} − Cards{" "}
                        {formatMoney(safeToSpend.creditCardDebt, { decimals: 0 })}
                        {safeToSpend.upcomingBills30d > 0
                          ? ` − Bills ${formatMoney(safeToSpend.upcomingBills30d, { decimals: 0 })}`
                          : ""}
                        {safeToSpend.monthlyGoalSavings > 0
                          ? ` − Goals ${formatMoney(safeToSpend.monthlyGoalSavings, { decimals: 0 })}`
                          : ""}
                      </div>
                      {data.netWorthInsights && data.netWorthInsights.inFlightTransferAmount >= 500 ? (
                        <button
                          type="button"
                          onClick={() => navigateTab("accounts")}
                          title={data.netWorthInsights.inFlightDetail ?? undefined}
                          className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 hover:bg-sky-100 text-[10px] font-medium cursor-pointer transition-colors"
                        >
                          <span>
                            ~{formatMoney(data.netWorthInsights.inFlightTransferAmount, { decimals: 0 })} likely in transit
                          </span>
                        </button>
                      ) : null}
                    </div>
                  );
                })()}
              </div>

              {/* Smart Alerts & Insights Strip */}
              {data.alerts.length > 0 || reviewCount > 0 ? (
                <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <Bell className="w-4 h-4 text-amber-600" />
                      <span>Alerts &amp; Insights ({data.alerts.length})</span>
                    </div>
                    {reviewCount > 0 ? (
                      <button
                        type="button"
                        onClick={() => jumpToTransactions({ openReview: true })}
                        className="px-2.5 py-1 rounded-full bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-800 text-[11px] font-medium cursor-pointer transition-colors"
                      >
                        Review {reviewCount} item{reviewCount === 1 ? "" : "s"} →
                      </button>
                    ) : null}
                  </div>
                  {data.alerts.length > 0 ? (
                    <>
                    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
                      {(showAllAlerts ? data.alerts : data.alerts.slice(0, 3)).map((al) => (
                        <div key={al.id} className="relative group">
                          <button
                            type="button"
                            onClick={() => {
                              if (al.targetTab === "budgets" && al.targetCategory) {
                                setBudgetInspectJump(al.targetCategory);
                                navigateTab("budgets");
                              } else if (al.targetTab === "transactions") {
                                jumpToTransactions({
                                  search: al.targetSearch,
                                  openTxId: al.targetTxId,
                                });
                              } else if (al.targetTab === "recurring") {
                                setRecurringHighlightKey(al.targetMerchantKey ?? null);
                                navigateTab("recurring");
                              } else {
                                navigateTab(al.targetTab);
                              }
                            }}
                            className={`w-full h-full text-left p-3 ${al.dismissible ? "pr-8" : ""} rounded-xl border text-xs transition-colors cursor-pointer ${
                              al.severity === "danger"
                                ? "bg-rose-50 border-rose-300 hover:bg-rose-100/80"
                                : al.severity === "warning"
                                  ? "bg-amber-50/80 border-amber-200 hover:bg-amber-100/80"
                                  : "bg-sky-50/80 border-sky-200 hover:bg-sky-100/80"
                            }`}
                          >
                            <div className="font-semibold text-slate-900 flex items-center gap-1.5">
                              <AlertTriangle
                                className={`w-3.5 h-3.5 shrink-0 ${
                                  al.severity === "danger"
                                    ? "text-rose-600"
                                    : al.severity === "warning"
                                      ? "text-amber-700"
                                      : "text-sky-600"
                                }`}
                              />
                              <span className="truncate">{redactText(al.title)}</span>
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                              {redactText(al.detail)}
                            </div>
                          </button>
                          {al.dismissible ? (
                            <button
                              type="button"
                              aria-label={`Dismiss ${al.title}`}
                              title={
                                al.kind === "duplicate"
                                  ? "Not a duplicate — dismiss alert"
                                  : "Dismiss alert"
                              }
                              onClick={async (e) => {
                                e.stopPropagation();
                                setData((prev) => ({
                                  ...prev,
                                  alerts: prev.alerts.filter((x) => x.id !== al.id),
                                  dismissedAlertIds: [
                                    ...(prev.dismissedAlertIds ?? []),
                                    al.id,
                                  ],
                                }));
                                try {
                                  await fetchJson("/api/alerts/dismiss", {
                                    method: "POST",
                                    headers: { "Content-Type": "application/json" },
                                    body: JSON.stringify({ alertId: al.id }),
                                    fallbackError: "Failed to dismiss alert",
                                  });
                                  notify(
                                    al.kind === "duplicate"
                                      ? "Marked as not a duplicate"
                                      : "Alert dismissed",
                                    "info"
                                  );
                                } catch (err) {
                                  notify(
                                    err instanceof Error
                                      ? err.message
                                      : "Failed to persist dismissal",
                                    "error"
                                  );
                                  void refreshData();
                                }
                              }}
                              className="absolute right-2 top-2 p-1 rounded-md text-slate-400 hover:text-slate-700 hover:bg-white/80 transition-colors cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          ) : null}
                        </div>
                      ))}
                    </div>
                    {data.alerts.length > 3 ? (
                      <button
                        type="button"
                        onClick={() => setShowAllAlerts((v) => !v)}
                        className="text-[11px] font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                      >
                        {showAllAlerts ? "Show fewer alerts" : `Show all ${data.alerts.length} alerts`}
                      </button>
                    ) : null}
                    </>
                  ) : null}
                </div>
              ) : null}

              {/* Charts Row: Monthly Cash Flow + Spending Pace */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                <div className="xl:col-span-7 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90">
                  <div className="flex items-center justify-between mb-3">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900">
                        Monthly Income vs. Spending
                      </h2>
                      <p className="text-[11px] text-slate-500">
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

                <div className="xl:col-span-5 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 flex flex-col justify-between">
                  <div className="mb-3">
                    <h2 className="text-sm font-semibold text-slate-900">Spending Pace</h2>
                    <p className="text-[11px] text-slate-500">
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

              {/* Compact Financial Health Strip: Emergency Runway + 50/30/20 + Roth IRA */}
              {(data.emergencyRunway && data.emergencyRunway.liquidCash > 0) ||
              data.needsWantsSavings ||
              data.investmentInsights?.hasRothAccount ? (
                <div
                  className={`grid grid-cols-1 gap-4 ${
                    data.investmentInsights?.hasRothAccount ? "md:grid-cols-3" : "md:grid-cols-2"
                  }`}
                >
                  {data.emergencyRunway && data.emergencyRunway.liquidCash > 0 ? (
                    <button
                      type="button"
                      onClick={() => navigateTab("reports")}
                      className="p-4 rounded-2xl bg-white hover:border-emerald-300 shadow-xs border border-slate-200/90 flex items-center justify-between gap-4 text-left cursor-pointer transition-colors"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                          Emergency Fund Runway
                        </div>
                        <div className="flex items-baseline gap-2 mt-1">
                          <span className="text-xl font-bold font-mono text-emerald-700">
                            {data.emergencyRunway.monthsTotalRunway.toFixed(1)} mo
                          </span>
                          <span className="text-[11px] text-slate-500 truncate">
                            ({data.emergencyRunway.monthsEssentialsRunway.toFixed(1)} mo essentials)
                          </span>
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <span
                          className={`inline-block px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                            data.emergencyRunway.tier === "strong"
                              ? "bg-emerald-50 text-emerald-700"
                              : data.emergencyRunway.tier === "solid"
                                ? "bg-sky-50 text-sky-700"
                                : "bg-amber-50 text-amber-700"
                          }`}
                        >
                          {data.emergencyRunway.tier === "strong"
                            ? "6+ Mo Funded"
                            : data.emergencyRunway.tier === "solid"
                              ? "3–6 Mo Solid"
                              : "Building"}
                        </span>
                        <div className="text-[10px] text-slate-500 font-mono mt-1">
                          Avg {formatMoney(data.emergencyRunway.avgMonthlySpend, { decimals: 0 })}/mo →
                        </div>
                      </div>
                    </button>
                  ) : null}

                  {data.needsWantsSavings ? (
                    <button
                      type="button"
                      onClick={() => navigateTab("reports")}
                      className="p-4 rounded-2xl bg-white hover:border-indigo-300 shadow-xs border border-slate-200/90 flex flex-col justify-between gap-2 text-left cursor-pointer transition-colors"
                    >
                      <div className="flex items-center justify-between w-full">
                        <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                          50 / 30 / 20 Rule ({currentMonth.shortLabel})
                        </span>
                        <span className="text-[10px] text-indigo-600 font-medium">Details →</span>
                      </div>
                      {(() => {
                        const nw = data.needsWantsSavings;
                        const total = Math.max(1, nw.needsPct + nw.wantsPct + nw.savingsPct);
                        return (
                          <>
                            <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
                              <div
                                className="h-full bg-indigo-500"
                                style={{ width: `${(nw.needsPct / total) * 100}%` }}
                              />
                              <div
                                className="h-full bg-amber-400"
                                style={{ width: `${(nw.wantsPct / total) * 100}%` }}
                              />
                              <div
                                className="h-full bg-emerald-500"
                                style={{ width: `${(nw.savingsPct / total) * 100}%` }}
                              />
                            </div>
                            <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
                              <span>
                                <strong className="text-indigo-700">{nw.needsPct}%</strong> Needs
                              </span>
                              <span>
                                <strong className="text-amber-700">{nw.wantsPct}%</strong> Wants
                              </span>
                              <span>
                                <strong className="text-emerald-700">{nw.savingsPct}%</strong> Saved
                              </span>
                            </div>
                          </>
                        );
                      })()}
                    </button>
                  ) : null}

                  {data.investmentInsights?.hasRothAccount
                    ? (() => {
                        const inv = data.investmentInsights;
                        const activeYr =
                          inv.rothTaxYears.find((y) => y.taxYear === inv.activeRothTaxYear) ??
                          inv.rothTaxYears[0];
                        return (
                          <button
                            type="button"
                            onClick={() => navigateTab("accounts")}
                            className="p-4 rounded-2xl bg-white hover:border-emerald-300 shadow-xs border border-slate-200/90 flex flex-col justify-between gap-2 text-left cursor-pointer transition-colors"
                          >
                            <div className="flex items-center justify-between w-full">
                              <span className="text-[11px] uppercase tracking-wider font-semibold text-slate-500">
                                Roth IRA ({activeYr?.taxYear ?? inv.activeRothTaxYear})
                              </span>
                              <span className="text-[10px] text-emerald-700 font-medium">
                                Planner →
                              </span>
                            </div>
                            {activeYr ? (
                              <>
                                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      activeYr.overContributionAmount > 0
                                        ? "bg-rose-500"
                                        : "bg-emerald-500"
                                    }`}
                                    style={{ width: `${Math.min(100, activeYr.pctOfLimit)}%` }}
                                  />
                                </div>
                                <div className="flex items-center justify-between text-[11px] font-mono text-slate-600">
                                  <span>
                                    <strong className="text-slate-900">
                                      {formatMoney(activeYr.contributedYtd, { decimals: 0 })}
                                    </strong>{" "}
                                    / {formatMoney(activeYr.annualLimit, { decimals: 0 })}
                                  </span>
                                  <span
                                    className={
                                      inv.rothUninvestedCash >= 100
                                        ? "text-amber-700 font-sans font-semibold"
                                        : "text-emerald-700 font-semibold"
                                    }
                                  >
                                    {inv.rothUninvestedCash >= 100
                                      ? `${formatMoney(inv.rothUninvestedCash, { decimals: 0 })} cash idle`
                                      : `${formatMoney(inv.rothBalance, { decimals: 0 })} bal`}
                                  </span>
                                </div>
                              </>
                            ) : null}
                          </button>
                        );
                      })()
                    : null}
                </div>
              ) : null}

              {/* Compact 12-Month Outlook & Payoff Milestone Teaser */}
              {data.futureForecast && data.futureForecast.points.length >= 12 ? (() => {
                const pt12 = data.futureForecast.points[11];
                const delta12 = pt12.endingCash - data.futureForecast.startingCash;
                const nextMs = data.futureForecast.milestones[0] ?? null;
                return (
                  <button
                    type="button"
                    onClick={() => navigateTab("reports")}
                    className="w-full px-4 py-2.5 rounded-2xl bg-white hover:border-emerald-300 shadow-xs border border-slate-200/90 flex flex-wrap items-center justify-between gap-2 text-xs text-left cursor-pointer transition-colors"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <TrendingUp className="w-4 h-4 text-emerald-600 shrink-0" />
                      <span className="font-semibold text-slate-900">12-mo Outlook ({pt12.label}):</span>
                      <span
                        className={`font-mono font-bold ${
                          delta12 >= 0 ? "text-emerald-700" : "text-rose-600"
                        }`}
                      >
                        {formatMoney(delta12, { signed: true, decimals: 0 })} cash
                      </span>
                      {nextMs ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-50 border border-emerald-200 text-emerald-800 text-[10px] font-medium">
                          Next payoff: {nextMs.debtName} · {nextMs.label} (+
                          {formatMoney(nextMs.freedMonthly, { decimals: 0 })}/mo)
                        </span>
                      ) : null}
                    </div>
                    <span className="text-[11px] font-semibold text-emerald-700 shrink-0">
                      Full forecast →
                    </span>
                  </button>
                );
              })() : null}

              {/* Bottom Row: Category Breakdown + Upcoming Bills + Goals + Recent Transactions */}
              <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
                {/* Left Col: Category Donut + Goals Mini Card */}
                <div className="xl:col-span-6 space-y-5">
                  <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
                    <div className="flex items-center justify-between">
                      <div>
                        <h2 className="text-sm font-semibold text-slate-900">
                          Where Your Money Went ({currentMonth.shortLabel})
                        </h2>
                        <p className="text-[11px] text-slate-500">
                          Click a category to inspect those transactions
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTab("budgets")}
                        className="text-xs text-emerald-600 hover:underline cursor-pointer"
                      >
                        Budgets →
                      </button>
                    </div>

                    <CategoryDonutChart
                      categories={data.categoryBreakdown}
                      totalSpending={currentMonth.spending}
                      onSelectCategory={(cat) => {
                        jumpToTransactions({ category: cat });
                      }}
                    />
                  </div>

                  {/* Financial Goals Overview Mini Card */}
                  <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Target className="w-4 h-4 text-emerald-600" />
                        <h2 className="text-sm font-semibold text-slate-900">Financial Goals</h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTab("goals")}
                        className="text-xs text-emerald-600 hover:underline cursor-pointer"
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
                              <span className="font-medium text-slate-700 truncate">{g.name}</span>
                              <span className="font-mono text-slate-600 shrink-0">
                                {formatMoney(g.effectiveCurrentAmount, { decimals: 0 })} /{" "}
                                {formatMoney(g.targetAmount, { decimals: 0 })}{" "}
                                <span className="text-slate-500">({g.progressPct}%)</span>
                              </span>
                            </div>
                            <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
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
                  <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <CalendarClock className="w-4 h-4 text-sky-600" />
                        <h2 className="text-sm font-semibold text-slate-900">Upcoming Bills</h2>
                        {data.monthlyRecurringTotal > 0 ? (
                          <span className="text-[11px] font-mono text-slate-500">
                            • {formatMoney(data.monthlyRecurringTotal, { decimals: 0 })}/mo recurring
                          </span>
                        ) : null}
                      </div>
                      <button
                        type="button"
                        onClick={() => navigateTab("recurring")}
                        className="text-xs text-sky-600 hover:underline cursor-pointer"
                      >
                        Bill Calendar →
                      </button>
                    </div>

                    {data.upcomingBills.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        No upcoming recurring charges detected yet—add bills manually or open the{" "}
                        <button
                          type="button"
                          onClick={() => navigateTab("recurring")}
                          className="text-sky-600 hover:underline cursor-pointer"
                        >
                          Bill Calendar
                        </button>
                        .
                      </p>
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                        {data.upcomingBills.slice(0, 4).map((bill) => (
                          <button
                            key={`ov-bill-${bill.merchantKey}`}
                            type="button"
                            onClick={() => {
                              setRecurringHighlightKey(bill.merchantKey);
                              navigateTab("recurring");
                            }}
                            className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 hover:bg-sky-50/70 border border-slate-200/90 hover:border-sky-300 text-xs text-left cursor-pointer transition-colors"
                          >
                            <div className="min-w-0 pr-2">
                              <div className="font-medium text-slate-900 truncate">
                                {bill.merchantName}
                              </div>
                              <div className="text-[10px] text-slate-500">
                                {formatShortDate(bill.nextExpectedDate)} •{" "}
                                {bill.daysUntilNext <= 0
                                  ? "Today"
                                  : bill.daysUntilNext === 1
                                    ? "Tomorrow"
                                    : `${bill.daysUntilNext}d`}
                              </div>
                            </div>
                            <span className="font-mono font-semibold text-slate-900 shrink-0">
                              {formatMoney(bill.lastAmount)}
                            </span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Recent Transactions */}
                  <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
                    <div className="flex items-center justify-between">
                      <h2 className="text-sm font-semibold text-slate-900">
                        Recent Activity ({currentMonth.shortLabel})
                      </h2>
                      <button
                        type="button"
                        onClick={() => navigateTab("transactions")}
                        className="text-xs text-emerald-600 hover:underline cursor-pointer"
                      >
                        All transactions →
                      </button>
                    </div>

                    <div className="divide-y divide-slate-200/70">
                      {recentNonTransferTx.length === 0 ? (
                        <p className="py-4 text-xs text-slate-500 text-center">
                          No transactions recorded for {currentMonth.shortLabel} yet.
                        </p>
                      ) : null}
                      {recentNonTransferTx.map((tx) => {
                        const isInc = tx.amount < 0;
                        const catColor = getCategoryColor(tx.category, data.customCategories);
                        return (
                          <div
                            key={tx.id}
                            role="button"
                            tabIndex={0}
                            onClick={() => jumpToTransactions({ openTxId: tx.id })}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                jumpToTransactions({ openTxId: tx.id });
                              }
                            }}
                            className="py-2 flex items-center justify-between gap-2 text-xs hover:bg-slate-100 rounded-lg px-1.5 -mx-1.5 cursor-pointer transition-colors"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: catColor }}
                              />
                              <div className="min-w-0">
                                <div className="font-medium text-slate-900 truncate" title={tx.name}>
                                  {cleanTransactionDisplay(tx.name, tx.merchantName)}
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
                                isInc ? "text-emerald-600" : "text-slate-700"
                              }`}
                            >
                              {isInc
                                ? `+${formatMoney(Math.abs(tx.amount))}`
                                : tx.amount > 0.004
                                  ? `-${formatMoney(tx.amount)}`
                                  : formatMoney(0)}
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
              sharedIous={data.sharedIous}
              selectedMonth={data.selectedMonth}
              initialCategoryFilter={txCategoryJump}
              initialAccountFilter={txAccountJump}
              initialTagFilter={txTagJump}
              initialSearchFilter={txSearchJump}
              initialDateFrom={txDateFromJump}
              initialDateTo={txDateToJump}
              initialScope={txScopeJump}
              initialEditTxId={txEditIdJump}
              initialReviewOpen={txReviewJump}
              jumpSeq={txJumpSeq}
              onConsumeInitialEditTx={() => setTxEditIdJump(null)}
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
              accounts={data.accounts}
              liabilities={data.liabilities}
              safeToSpend={data.safeToSpend}
              allCategories={data.allCategories}
              customCategories={data.customCategories}
              highlightMerchantKey={recurringHighlightKey}
              onInspectMerchant={(merchantName) =>
                jumpToTransactions({ search: merchantName, scope: "all" })
              }
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}

          {/* BUDGETS TAB */}
          {activeTab === "budgets" ? (
            <BudgetsView
              selectedMonth={data.selectedMonth}
              monthLabel={currentMonth.label}
              categoryBreakdown={data.categoryBreakdown}
              budgets={data.budgets}
              transactions={data.transactions}
              allCategories={data.allCategories}
              expenseCategories={data.expenseCategories}
              customCategories={data.customCategories}
              safeToSpend={data.safeToSpend}
              safeToSpendMode={stsMode}
              onChangeSafeToSpendMode={handleSetStsMode}
              totalIncome={currentMonth.income}
              totalSpending={currentMonth.spending}
              initialInspectCategory={budgetInspectJump}
              onInspectTransactions={(cat) => {
                jumpToTransactions({ category: cat, scope: "month" });
              }}
              onOpenTransaction={(txId) => {
                jumpToTransactions({ openTxId: txId, scope: "month" });
              }}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}

          {/* GOALS TAB */}
          {activeTab === "goals" ? (
            <GoalsView
              goals={data.goals}
              accounts={data.accounts}
              manualAssets={data.manualAssets}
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
              accounts={data.accounts}
              investmentTransactions={data.investmentTransactions}
              customCategories={data.customCategories}
              expenseCategories={data.expenseCategories}
              allocationOverrides={data.allocationOverrides ?? []}
              emergencyRunway={data.emergencyRunway}
              selectedMonthLabel={currentMonth.label}
              monthNeedsWantsSavings={data.needsWantsSavings}
              taxPrep={data.taxPrep}
              spendingAnomalies={data.spendingAnomalies}
              fireProgress={data.fireProgress}
              futureForecast={data.futureForecast}
              plannedEvents={data.plannedEvents}
              netWorth={data.netWorth}
              goals={data.goals}
              manualAssets={data.manualAssets}
              safeToSpend={data.safeToSpend}
              liabilities={data.liabilities}
              recurringExpenses={data.recurringExpenses}
              recurringIncome={data.recurringIncome}
              monthlyHistory={data.monthlyHistory}
              onRefresh={() => refreshData()}
              onNotify={notify}
              onJumpToTag={(tag) => {
                jumpToTransactions({ tag, scope: "all" });
              }}
              onInspectMerchant={(merchantName) => {
                jumpToTransactions({ search: merchantName, scope: "all" });
              }}
            />
          ) : null}

          {/* ACCOUNTS & NET WORTH TAB */}
          {activeTab === "accounts" ? (
            <AccountsView
              plaidStatus={data.plaidStatus}
              items={data.items}
              accounts={data.accounts}
              manualAssets={data.manualAssets}
              transactions={data.transactions}
              holdings={data.holdings}
              investmentTransactions={data.investmentTransactions}
              rothSettings={data.rothSettings}
              investmentInsights={data.investmentInsights}
              liabilities={data.liabilities}
              netWorth={data.netWorth}
              netWorthHistory={data.netWorthHistory}
              netWorthInsights={data.netWorthInsights}
              cashYield={data.cashYield}
              emergencyRunway={data.emergencyRunway}
              safeToSpend={data.safeToSpend}
              creditHealth={data.creditHealth}
              cardTrackers={data.cardTrackers}
              goals={data.goals}
              recurringExpenses={data.recurringExpenses}
              section={accountsSection}
              onSectionChange={handleAccountsSectionChange}
              onOpenSettings={() => setSettingsOpen(true)}
              onInspectAccount={(accountId) => {
                jumpToTransactions({ accountId, scope: "all" });
              }}
              onRefresh={() => refreshData()}
              onNotify={notify}
            />
          ) : null}
        </main>
      </div>

      {/* What-If Purchase & Income Simulator Modal */}
      {whatIfOpen ? (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Can I Afford This simulator"
          className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => {
            setWhatIfOpen(false);
            setWhatIfInitialAmount(null);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-3xl max-h-[90vh] overflow-y-auto"
          >
            <WhatIfSimulator
              safeToSpend={data.safeToSpend}
              emergencyRunway={data.emergencyRunway}
              needsWantsSavings={data.needsWantsSavings}
              futureForecast={data.futureForecast}
              monthlyHistory={data.monthlyHistory}
              transactions={data.transactions}
              recurringExpenses={data.recurringExpenses}
              recurringIncome={data.recurringIncome}
              liabilities={data.liabilities}
              accounts={data.accounts}
              initialAmount={whatIfInitialAmount}
              onClose={() => {
                setWhatIfOpen(false);
                setWhatIfInitialAmount(null);
              }}
            />
          </div>
        </div>
      ) : null}

      {/* Money In / Money Out Breakdown Modal */}
      {activeCashFlowBreakdown ? (
        <CashFlowBreakdownModal
          breakdown={activeCashFlowBreakdown}
          monthLabel={currentMonth.label}
          previousTotal={
            previousMonth
              ? activeCashFlowBreakdown.kind === "income"
                ? previousMonth.income
                : previousMonth.spending
              : null
          }
          previousMonthShortLabel={previousMonth?.shortLabel ?? null}
          onClose={() => setCashFlowModalKind(null)}
          onOpenTransaction={(txId) => jumpToTransactions({ openTxId: txId, scope: "month" })}
          onViewInTransactions={(groupFilter) => {
            if (activeCashFlowBreakdown.kind === "income") {
              jumpToTransactions({ category: "Income", scope: "month" });
            } else {
              jumpToTransactions({
                category: groupFilter !== "ALL" ? (groupFilter as CategoryName) : "ALL",
                scope: "month",
              });
            }
          }}
        />
      ) : null}

      {/* Settings, Alerts & Backup Drawer */}
      {settingsOpen ? (
        <SettingsDrawer
          plaidStatus={data.plaidStatus}
          systemStatus={data.systemStatus}
          notificationSettings={data.notificationSettings}
          onClose={() => setSettingsOpen(false)}
          onRefresh={() => refreshData()}
          onNotify={notify}
        />
      ) : null}

      {/* Ask Cently Slide-Out Assistant */}
      <AskCentlyPanel
        open={askOpen}
        initialQuestion={askInitialQuestion}
        onConsumeInitialQuestion={() => setAskInitialQuestion(null)}
        data={data}
        onClose={() => setAskOpen(false)}
        onJumpTransactions={(opts) => jumpToTransactions(opts)}
        onOpenWhatIf={(amount) => openWhatIf(amount)}
      />

      {/* Command Palette (Cmd+K) */}
      <CommandPalette
        open={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        data={data}
        privacyMode={privacyMode}
        reviewCount={reviewCount}
        liveItemsCount={liveItemsCount}
        onTogglePrivacy={togglePrivacyMode}
        onSyncAll={() => void handleSyncAll()}
        onOpenWhatIf={() => openWhatIf()}
        onOpenAsk={openAsk}
        onNavigateTab={(tab) => navigateTab(tab)}
        onInspectBudget={(cat) => {
          setBudgetInspectJump(cat);
          navigateTab("budgets");
        }}
        onJumpTransactions={(opts) => jumpToTransactions(opts)}
        onJumpRecurring={(merchantKey) => {
          setRecurringHighlightKey(merchantKey);
          navigateTab("recurring");
        }}
        onNotify={notify}
      />

      {/* Mobile Sticky Bottom PWA Nav Bar */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur-md border-t border-slate-200/90 px-1 py-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] grid grid-cols-7 gap-0.5 shadow-lg shadow-slate-900/5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.id;
          return (
            <button
              key={`mob-${item.id}`}
              type="button"
              onClick={() => navigateTab(item.id)}
              className={`relative flex flex-col items-center justify-center py-1 rounded-xl text-[10px] font-medium cursor-pointer transition-colors ${
                active ? "text-emerald-700 bg-emerald-50/90" : "text-slate-500 hover:text-slate-900"
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span className="truncate max-w-full px-0.5">{item.mobileLabel}</span>
              {item.badge ? (
                <span
                  className={`absolute top-0.5 right-0.5 min-w-[13px] h-3.5 px-0.5 rounded-full text-[8px] font-mono font-bold flex items-center justify-center leading-none ${
                    item.badgeTone === "rose"
                      ? "bg-rose-500 text-white"
                      : item.badgeTone === "amber"
                        ? "bg-amber-500 text-white"
                        : "bg-emerald-600 text-white"
                  }`}
                >
                  {item.badge}
                </span>
              ) : null}
            </button>
          );
        })}
      </nav>

      {/* Toast Notification */}
      {toast ? (
        <div
          role={toast.type === "error" ? "alert" : "status"}
          aria-live={toast.type === "error" ? "assertive" : "polite"}
          className="fixed bottom-20 lg:bottom-5 right-4 lg:right-5 z-50 max-w-sm"
        >
          <div
            className={`px-4 py-3 rounded-xl border shadow-2xl text-xs font-medium flex items-center gap-2 backdrop-blur-md ${
              toast.type === "success"
                ? "bg-emerald-50/95 border-emerald-300 text-emerald-800"
                : toast.type === "error"
                  ? "bg-rose-50/95 border-rose-300 text-rose-800"
                  : "bg-white/95 border-slate-300 text-slate-700"
            }`}
          >
            {toast.type === "error" ? (
              <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
            ) : null}
            <span className="flex-1">{redactText(toast.text)}</span>
            <button
              type="button"
              onClick={() => setToast(null)}
              aria-label="Dismiss notification"
              className="ml-1 opacity-60 hover:opacity-100 cursor-pointer shrink-0 text-sm leading-none"
            >
              ×
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
