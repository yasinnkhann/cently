"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  ListFilter,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Trash2,
  TrendingUp,
  X,
  XCircle,
} from "lucide-react";
import {
  getCategoryColor,
  type AccountLiabilityRecord,
  type AccountRecord,
  type CategoryName,
  type CustomCategoryRecord,
  type RecurringCadence,
  type RecurringStream,
  type SafeToSpendSummary,
} from "@/types/finance";
import { formatShortDate, getLocalIsoDate, isValidIsoDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { projectRecurringEventsForMonth } from "@/lib/recurring";
import { buildLiabilityDueStreams, computeCashRunway } from "@/lib/cashflowPlanner";
import { CashRunwayChart } from "@/components/Charts";
import { useMoney } from "@/components/PrivacyProvider";
import ModalOverlay from "@/components/ModalOverlay";

interface RecurringViewProps {
  expenses: RecurringStream[];
  income: RecurringStream[];
  upcomingBills: RecurringStream[];
  priceHikes: RecurringStream[];
  monthlyTotal: number;
  annualTotal: number;
  accounts: AccountRecord[];
  liabilities: AccountLiabilityRecord[];
  safeToSpend: SafeToSpendSummary;
  allCategories: CategoryName[];
  customCategories: CustomCategoryRecord[];
  highlightMerchantKey?: string | null;
  onInspectMerchant: (merchantName: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

function shiftYearMonth(ym: string, delta: number): string {
  const [y, m] = ym.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, "0")}`;
}

export default function RecurringView({
  expenses,
  income,
  upcomingBills,
  priceHikes,
  monthlyTotal,
  annualTotal,
  accounts,
  liabilities,
  safeToSpend,
  allCategories,
  customCategories,
  highlightMerchantKey = null,
  onInspectMerchant,
  onRefresh,
  onNotify,
}: RecurringViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const [showInactive, setShowInactive] = useState(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);
  const [runwayMode, setRunwayMode] = useState<"checking" | "all">("checking");

  // Bill Calendar state
  const todayIso = useMemo(() => getLocalIsoDate(), []);
  const [calMonth, setCalMonth] = useState<string>(() => todayIso.slice(0, 7));
  const [selectedDay, setSelectedDay] = useState<number | null>(null);

  // Add Manual Recurring Modal state
  const [addOpen, setAddOpen] = useState(false);
  const [addDirection, setAddDirection] = useState<"expense" | "income">("expense");
  const [addName, setAddName] = useState("");
  const [addAmount, setAddAmount] = useState("");
  const [addCadence, setAddCadence] = useState<RecurringCadence>("monthly");
  const [addNextDue, setAddNextDue] = useState(() => getLocalIsoDate());
  const [addCategory, setAddCategory] = useState<CategoryName>("Subscriptions");
  const [addCancelUrl, setAddCancelUrl] = useState("");
  const [addEndDate, setAddEndDate] = useState("");
  const [addPaymentsLeft, setAddPaymentsLeft] = useState("");
  const [savingAdd, setSavingAdd] = useState(false);

  // Unified Edit Recurring (auto-detected override OR manual stream) state
  const [editingStream, setEditingStream] = useState<RecurringStream | null>(null);
  const [editRecName, setEditRecName] = useState("");
  const [editRecAmount, setEditRecAmount] = useState("");
  const [editRecCadence, setEditRecCadence] = useState<RecurringCadence>("monthly");
  const [editRecNextDue, setEditRecNextDue] = useState("");
  const [editRecCategory, setEditRecCategory] = useState<CategoryName>("Subscriptions");
  const [editRecCancelUrl, setEditRecCancelUrl] = useState("");
  const [editRecEndDate, setEditRecEndDate] = useState("");
  const [editRecPaymentsLeft, setEditRecPaymentsLeft] = useState("");
  const [savingEditRec, setSavingEditRec] = useState(false);

  const activeExpenses = expenses.filter((e) => e.status === "active");
  const inactiveExpenses = expenses.filter((e) => e.status !== "active");

  const liabilityDueStreams = useMemo(
    () => buildLiabilityDueStreams(liabilities, accounts, expenses),
    [liabilities, accounts, expenses]
  );

  const runway = useMemo(
    () =>
      computeCashRunway({
        startingChecking: safeToSpend.checkingCash,
        startingAllCash: safeToSpend.liquidCash,
        recurringExpenses: expenses,
        recurringIncome: income,
        liabilities,
        accounts,
        startDateIso: todayIso,
        days: 30,
      }),
    [safeToSpend.checkingCash, safeToSpend.liquidCash, expenses, income, liabilities, accounts, todayIso]
  );

  // Compute calendar grid & projected recurring events (including synced card due dates) for `calMonth`
  const calendarData = useMemo(() => {
    const [y, m] = calMonth.split("-").map(Number);
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const events = projectRecurringEventsForMonth(
      [...expenses, ...income, ...liabilityDueStreams],
      calMonth
    );

    const byDay = new Map<number, typeof events>();
    let monthBillsTotal = 0;
    let monthIncomeTotal = 0;

    for (const ev of events) {
      const list = byDay.get(ev.day) ?? [];
      list.push(ev);
      byDay.set(ev.day, list);
      if (ev.stream.direction === "expense") monthBillsTotal += ev.stream.lastAmount;
      else monthIncomeTotal += ev.stream.lastAmount;
    }

    return {
      year: y,
      monthLabel: `${MONTH_NAMES[(m || 1) - 1]} ${y}`,
      firstWeekday,
      daysInMonth,
      byDay,
      events,
      monthBillsTotal,
      monthIncomeTotal,
    };
  }, [calMonth, expenses, income, liabilityDueStreams]);

  const updateStatus = async (item: RecurringStream, status: "active" | "canceled" | "dismissed") => {
    setUpdatingKey(item.merchantKey);
    try {
      const res = item.isManual && item.manualId
        ? await fetch(`/api/recurring/manual/${item.manualId}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ status }),
          })
        : await fetch("/api/recurring", {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              merchantKey: item.merchantKey,
              direction: item.direction,
              status,
            }),
          });
      if (!res.ok) throw new Error("Failed to update recurring status");
      await onRefresh();
      onNotify(
        status === "canceled"
          ? `Marked ${item.merchantName} as canceled locally`
          : status === "dismissed"
            ? "Dismissed from recurring list"
            : `Restored ${item.merchantName} to active`,
        "info"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setUpdatingKey(null);
    }
  };

  const handleAcknowledgeHike = async (item: RecurringStream) => {
    setUpdatingKey(item.merchantKey);
    try {
      const res = await fetch("/api/recurring", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantKey: item.merchantKey,
          direction: item.direction,
          status: item.status,
          acknowledgedHikeAmount: item.lastAmount,
        }),
      });
      if (!res.ok) throw new Error("Failed to dismiss alert");
      await onRefresh();
      onNotify(`Dismissed price-increase notice for "${item.merchantName}"`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Dismiss failed", "error");
    } finally {
      setUpdatingKey(null);
    }
  };

  const handleDeleteManual = async (item: RecurringStream) => {
    if (!item.manualId) return;
    if (
      !window.confirm(
        `Delete manual recurring ${item.direction === "income" ? "income" : "bill"} "${item.merchantName}"?`
      )
    ) {
      return;
    }
    try {
      const res = await fetch(`/api/recurring/manual/${item.manualId}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      await onRefresh();
      onNotify(`Removed manual recurring bill "${item.merchantName}"`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingAdd(true);
    try {
      await fetchJson("/api/recurring/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: addName.trim(),
          amount: Number(addAmount),
          direction: addDirection,
          cadence: addCadence,
          nextDueDate: addNextDue,
          endDate: addEndDate.trim() || null,
          paymentsRemaining: addPaymentsLeft.trim() ? Math.round(Number(addPaymentsLeft)) : null,
          category: addDirection === "income" ? "Income" : addCategory,
          cancelUrl: addCancelUrl.trim() || null,
        }),
        fallbackError: "Failed to add recurring bill",
      });
      setAddOpen(false);
      setAddName("");
      setAddAmount("");
      setAddCancelUrl("");
      setAddEndDate("");
      setAddPaymentsLeft("");
      await onRefresh();
      onNotify(`Added recurring ${addDirection === "income" ? "paycheck" : "bill"} "${addName.trim()}"`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to add recurring item", "error");
    } finally {
      setSavingAdd(false);
    }
  };

  const openEditRecurring = (item: RecurringStream) => {
    setEditingStream(item);
    setEditRecName(item.merchantName);
    setEditRecAmount(String(item.lastAmount));
    setEditRecCadence(item.cadence);
    setEditRecNextDue(item.nextExpectedDate);
    setEditRecCategory(item.category);
    setEditRecCancelUrl(item.cancelUrlIsDirect && item.cancelUrl ? item.cancelUrl : "");
    setEditRecEndDate(item.endDate ?? "");
    setEditRecPaymentsLeft(
      item.paymentsRemaining !== undefined && item.paymentsRemaining !== null
        ? String(item.paymentsRemaining)
        : ""
    );
  };

  const handleSaveEditRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingStream) return;

    const amt = Number(editRecAmount);
    if (!editRecName.trim() || !Number.isFinite(amt) || amt <= 0) {
      onNotify("Enter a valid name and positive amount.", "error");
      return;
    }
    if (!isValidIsoDate(editRecNextDue)) {
      onNotify("Provide a valid next due date.", "error");
      return;
    }

    setSavingEditRec(true);
    try {
      if (editingStream.isManual && editingStream.manualId) {
        await fetchJson(`/api/recurring/manual/${editingStream.manualId}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: editRecName.trim(),
            amount: amt,
            cadence: editRecCadence,
            nextDueDate: editRecNextDue,
            endDate: editRecEndDate.trim() || null,
            paymentsRemaining: editRecPaymentsLeft.trim()
              ? Math.round(Number(editRecPaymentsLeft))
              : null,
            category: editingStream.direction === "income" ? "Income" : editRecCategory,
            cancelUrl: editRecCancelUrl.trim() || null,
          }),
          fallbackError: "Failed to update recurring stream",
        });
      } else {
        await fetchJson("/api/recurring", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            merchantKey: editingStream.merchantKey,
            direction: editingStream.direction,
            status: editingStream.status,
            customName: editRecName.trim(),
            customAmount: amt,
            customCadence: editRecCadence,
            customNextDueDate: editRecNextDue,
            endDate: editRecEndDate.trim() || null,
            paymentsRemaining: editRecPaymentsLeft.trim()
              ? Math.round(Number(editRecPaymentsLeft))
              : null,
            customCategory: editingStream.direction === "income" ? "Income" : editRecCategory,
          }),
          fallbackError: "Failed to update recurring stream",
        });
      }
      const savedName = editRecName.trim();
      setEditingStream(null);
      await onRefresh();
      onNotify(`Updated recurring schedule for "${savedName}"`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update recurring stream", "error");
    } finally {
      setSavingEditRec(false);
    }
  };

  const handleResetRecurringOverrides = async () => {
    if (!editingStream || editingStream.isManual) return;
    setSavingEditRec(true);
    try {
      await fetchJson("/api/recurring", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          merchantKey: editingStream.merchantKey,
          direction: editingStream.direction,
          status: editingStream.status,
          resetOverrides: true,
        }),
        fallbackError: "Reset failed",
      });
      const resetName = editingStream.detectedName || editingStream.merchantName;
      setEditingStream(null);
      await onRefresh();
      onNotify(`Restored auto-detected settings for "${resetName}"`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Reset failed", "error");
    } finally {
      setSavingEditRec(false);
    }
  };

  const selectedDayEvents = selectedDay ? calendarData.byDay.get(selectedDay) ?? [] : [];

  return (
    <div className="space-y-5">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Monthly Recurring</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {formatCurrency(monthlyTotal)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {activeExpenses.length} active bill{activeExpenses.length === 1 ? "" : "s"} &amp; subscriptions
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Annualized Cost</div>
          <div className="text-2xl font-bold font-mono text-rose-600 mt-1">
            {formatCurrency(annualTotal, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Projected 12-month fixed spend</div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Due Next 30 Days</div>
          <div className="text-2xl font-bold font-mono text-sky-600 mt-1">
            {formatCurrency(
              upcomingBills.reduce((s, b) => s + b.lastAmount, 0),
              { decimals: 0 }
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {upcomingBills.length} upcoming charge{upcomingBills.length === 1 ? "" : "s"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Price Hikes Spotted</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              priceHikes.length > 0 ? "text-amber-600" : "text-emerald-600"
            }`}
          >
            {priceHikes.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {priceHikes.length > 0 ? "Review flagged increases below" : "All subscriptions stable"}
          </div>
        </div>
      </div>

      {/* Recent Price & Bill Increase Banner */}
      {priceHikes.length > 0 ? (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-amber-700 text-xs font-semibold uppercase tracking-wider">
              <AlertTriangle className="w-4 h-4" />
              Recent Price &amp; Bill Increases Detected
            </div>
            <span className="text-[11px] text-amber-800/80">
              Latest charge vs. prior billing cycle
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {priceHikes.map((hike) => (
              <div
                key={hike.merchantKey}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-white border border-amber-200 text-xs"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 flex-wrap">
                    <span className="font-semibold text-slate-900 truncate">{hike.merchantName}</span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                      {hike.category}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    Up{" "}
                    <span className="text-amber-700 font-mono font-semibold">
                      +{formatCurrency(hike.priceChangeAmount)} (+{hike.priceChangePct}%)
                    </span>{" "}
                    on {formatShortDate(hike.lastDate)} vs. prior cycle
                  </div>
                </div>
                <div className="flex items-center gap-2.5 shrink-0">
                  <div className="text-right font-mono">
                    <div className="text-slate-500 line-through text-[10px]">
                      {formatCurrency(hike.lastAmount - hike.priceChangeAmount)}
                    </div>
                    <div className="text-amber-700 font-bold">{formatCurrency(hike.lastAmount)}</div>
                  </div>
                  <button
                    type="button"
                    disabled={updatingKey === hike.merchantKey}
                    onClick={() => void handleAcknowledgeHike(hike)}
                    title="Dismiss this price increase alert"
                    className="px-2 py-1 rounded-lg bg-amber-50 hover:bg-amber-100 border border-amber-200 text-amber-800 text-[11px] font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  >
                    <Check className="w-3 h-3" />
                    <span>Got it</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* 30-Day Cash Runway Forecast */}
      {accounts.length > 0 || expenses.length > 0 || income.length > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                30-Day Paycheck &amp; Bill Cash Runway
              </h3>
              <p className="text-[11px] text-slate-500">
                Projects daily {runwayMode === "checking" ? "checking" : "liquid cash"} balance from upcoming bills, card minimums &amp; paychecks
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-[11px]">
              <div className="flex items-center gap-2 font-mono">
                <span className="text-emerald-700">
                  In: +{formatCurrency(runway.totalScheduledIn, { decimals: 0 })}
                </span>
                <span className="text-slate-300">•</span>
                <span className="text-rose-700">
                  Out: -{formatCurrency(runway.totalScheduledOut, { decimals: 0 })}
                </span>
                <span className="text-slate-300">•</span>
                <span
                  className={
                    (runwayMode === "checking" ? runway.minCheckingBalance : runway.minAllCashBalance) < 0
                      ? "text-rose-700 font-bold"
                      : "text-slate-700"
                  }
                >
                  Low: {formatCurrency(runwayMode === "checking" ? runway.minCheckingBalance : runway.minAllCashBalance, { decimals: 0 })}
                </span>
              </div>

              <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setRunwayMode("checking")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-all ${
                    runwayMode === "checking"
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Checking ({formatCurrency(safeToSpend.checkingCash, { decimals: 0 })})
                </button>
                <button
                  type="button"
                  onClick={() => setRunwayMode("all")}
                  className={`px-2 py-0.5 rounded-md cursor-pointer transition-all ${
                    runwayMode === "all"
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  All Cash
                </button>
              </div>
            </div>
          </div>

          <CashRunwayChart points={runway.points} mode={runwayMode} />
        </div>
      ) : null}

      {/* Monthly Bill Calendar */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Bill &amp; Paycheck Calendar</h3>
              <p className="text-[11px] text-slate-500">
                Click any date to inspect bills or paychecks expected that day
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-rose-700">
                Bills: <strong>{formatCurrency(calendarData.monthBillsTotal, { decimals: 0 })}</strong>
              </span>
              {calendarData.monthIncomeTotal > 0 ? (
                <span className="text-emerald-700">
                  Income: <strong>+{formatCurrency(calendarData.monthIncomeTotal, { decimals: 0 })}</strong>
                </span>
              ) : null}
            </div>

            <div className="inline-flex items-center rounded-lg bg-slate-50 border border-slate-200 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setCalMonth((m) => shiftYearMonth(m, -1));
                  setSelectedDay(null);
                }}
                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                title="Previous month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2.5 text-xs font-semibold text-slate-900 min-w-[110px] text-center">
                {calendarData.monthLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCalMonth((m) => shiftYearMonth(m, 1));
                  setSelectedDay(null);
                }}
                className="p-1.5 rounded text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                title="Next month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Recurring
            </button>
          </div>
        </div>

        <div className="grid grid-cols-7 gap-1 text-center text-[10px] uppercase tracking-wider text-slate-500">
          {WEEKDAYS.map((wd) => (
            <div key={wd} className="py-1">
              {wd}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1.5">
          {Array.from({ length: calendarData.firstWeekday }).map((_, i) => (
            <div key={`pad-${i}`} className="min-h-[68px] rounded-lg bg-slate-100/60" />
          ))}

          {Array.from({ length: calendarData.daysInMonth }).map((_, idx) => {
            const day = idx + 1;
            const dateIso = `${calMonth}-${String(day).padStart(2, "0")}`;
            const isToday = dateIso === todayIso;
            const dayEvents = calendarData.byDay.get(day) ?? [];
            const isSelected = selectedDay === day;

            return (
              <button
                key={day}
                type="button"
                onClick={() => setSelectedDay(isSelected ? null : day)}
                className={`min-h-[68px] p-1.5 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                  isSelected
                    ? "bg-sky-50 border-sky-400"
                    : isToday
                      ? "bg-emerald-50/70 border-emerald-300"
                      : dayEvents.length > 0
                        ? "bg-white border-slate-200 hover:border-slate-300"
                        : "bg-slate-50 border-slate-200/70 hover:border-slate-200"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[11px] font-mono ${
                      isToday ? "text-emerald-600 font-bold" : "text-slate-500"
                    }`}
                  >
                    {day}
                  </span>
                  {dayEvents.length > 0 ? (
                    <span className="text-[9px] font-mono text-slate-500">{dayEvents.length}</span>
                  ) : null}
                </div>

                {/* Mobile compact dot markers */}
                {dayEvents.length > 0 ? (
                  <div className="flex sm:hidden items-center gap-1 mt-1.5 flex-wrap">
                    {dayEvents.slice(0, 4).map((ev) => (
                      <span
                        key={`dot-${ev.stream.direction}-${ev.stream.merchantKey}`}
                        className={`w-1.5 h-1.5 rounded-full ${
                          ev.stream.direction === "income" ? "bg-emerald-500" : "bg-rose-500"
                        }`}
                      />
                    ))}
                  </div>
                ) : null}

                {/* Desktop event pills */}
                <div className="hidden sm:block space-y-0.5 mt-1 overflow-hidden">
                  {dayEvents.slice(0, 2).map((ev) => {
                    const isInc = ev.stream.direction === "income";
                    return (
                      <div
                        key={`${ev.stream.direction}-${ev.stream.merchantKey}`}
                        className={`px-1 py-0.5 rounded text-[9px] font-mono truncate ${
                          isInc
                            ? "bg-emerald-50 text-emerald-700"
                            : "bg-rose-50 text-rose-800"
                        }`}
                        title={`${ev.stream.merchantName}: ${formatCurrency(ev.stream.lastAmount)}`}
                      >
                        {isInc ? "+" : ""}
                        {formatCurrency(ev.stream.lastAmount, { decimals: 0 })} {ev.stream.merchantName}
                      </div>
                    );
                  })}
                  {dayEvents.length > 2 ? (
                    <div className="text-[9px] text-slate-500 pl-0.5">
                      +{dayEvents.length - 2} more
                    </div>
                  ) : null}
                </div>
              </button>
            );
          })}
        </div>

        {/* Selected day detail drawer */}
        {selectedDay !== null ? (
          <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-slate-900">
                Scheduled on {calendarData.monthLabel.split(" ")[0]} {selectedDay}, {calendarData.year}
              </span>
              <button
                type="button"
                onClick={() => setSelectedDay(null)}
                className="text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            {selectedDayEvents.length === 0 ? (
              <p className="text-slate-500 text-[11px]">No bills or paychecks scheduled for this date.</p>
            ) : (
              <div className="space-y-1.5">
                {selectedDayEvents.map((ev) => {
                  const isInc = ev.stream.direction === "income";
                  return (
                    <div
                      key={`sel-${ev.stream.direction}-${ev.stream.merchantKey}`}
                      className="flex items-center justify-between py-1"
                    >
                      <div>
                        <span className="font-medium text-slate-900">{ev.stream.merchantName}</span>
                        <span className="ml-2 text-[10px] text-slate-500">
                          {ev.stream.category} • {ev.stream.cadence}
                        </span>
                      </div>
                      <span
                        className={`font-mono font-semibold ${
                          isInc ? "text-emerald-600" : "text-slate-900"
                        }`}
                      >
                        {isInc
                          ? `+${formatCurrency(ev.stream.lastAmount)}`
                          : `-${formatCurrency(ev.stream.lastAmount)}`}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {/* Upcoming Bills Timeline */}
      {upcomingBills.length > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-sky-600" />
            <h3 className="text-sm font-semibold text-slate-900">Upcoming Bills (Next 30 Days)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {upcomingBills.map((bill) => (
              <div
                key={`up-${bill.merchantKey}`}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 border border-slate-200/90 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{bill.merchantName}</div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {formatShortDate(bill.nextExpectedDate)} •{" "}
                    <span className={bill.daysUntilNext <= 3 ? "text-amber-700 font-medium" : "text-slate-500"}>
                      {bill.daysUntilNext <= 0
                        ? "Due today"
                        : bill.daysUntilNext === 1
                          ? "Tomorrow"
                          : `In ${bill.daysUntilNext} days`}
                    </span>
                  </div>
                </div>
                <span className="font-mono font-semibold text-slate-900 shrink-0">
                  {formatCurrency(bill.lastAmount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Active Subscriptions & Bills List */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Repeat className="w-4 h-4 text-pink-600" />
            <h3 className="text-sm font-semibold text-slate-900">Active Recurring Bills &amp; Subscriptions</h3>
          </div>
          <div className="flex items-center gap-3">
            {inactiveExpenses.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowInactive((v) => !v)}
                className="text-xs text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                {showInactive ? "Hide" : "Show"} {inactiveExpenses.length} canceled/dismissed
              </button>
            ) : null}
          </div>
        </div>

        {activeExpenses.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500 space-y-2">
            <p>
              No recurring expenses detected yet. Auto-detection needs 2+ billing cycles—or click{" "}
              <button
                type="button"
                onClick={() => setAddOpen(true)}
                className="text-emerald-600 hover:underline font-medium cursor-pointer"
              >
                Add Recurring
              </button>{" "}
              to track any subscription or bill immediately.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200/80">
            {activeExpenses.map((item) => {
              const catColor = getCategoryColor(item.category, customCategories);
              const isHighlighted = highlightMerchantKey === item.merchantKey;
              return (
                <div
                  key={`${item.isManual ? "m-" : ""}${item.merchantKey}`}
                  className={`py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs rounded-xl transition-colors ${
                    isHighlighted ? "bg-amber-50/70 px-3 -mx-3 ring-2 ring-amber-400" : ""
                  }`}
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className="w-9 h-9 rounded-xl flex items-center justify-center font-bold text-sm shrink-0"
                      style={{
                        backgroundColor: `${catColor}20`,
                        color: catColor,
                      }}
                    >
                      {item.merchantName.slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="font-semibold text-slate-900">{item.merchantName}</span>
                        <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-100 text-slate-600">
                          {item.cadence}
                        </span>
                        {item.isManual ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700">
                            Manual
                          </span>
                        ) : item.isCustomized ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700">
                            Customized
                          </span>
                        ) : null}
                        {item.priceChangeAmount > 0 ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-100 text-amber-700 font-mono">
                            +{formatCurrency(item.priceChangeAmount)} hike
                          </span>
                        ) : null}
                        {item.effectiveEndDate ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium">
                            Ends {formatShortDate(item.effectiveEndDate)} {item.effectiveEndDate.slice(0, 4)}
                            {item.paymentsRemaining ? ` (${item.paymentsRemaining} left)` : ""}
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        {item.category} • {item.accountName} • Next {formatShortDate(item.nextExpectedDate)}
                        {!item.isManual ? ` (${item.occurrences}x seen)` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 ml-auto">
                    <div className="text-right font-mono">
                      <div className="text-sm font-bold text-slate-900">
                        {formatCurrency(item.lastAmount)}
                        <span className="text-[10px] font-normal text-slate-500">
                          /{item.cadence === "monthly" ? "mo" : item.cadence}
                        </span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {formatCurrency(item.annualEquivalent, { decimals: 0 })}/yr
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => openEditRecurring(item)}
                        title={`Edit ${item.merchantName} amount, cadence, or next due date`}
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-600 hover:text-slate-900 text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <Pencil className="w-3 h-3" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => onInspectMerchant(item.merchantName)}
                        title={`Inspect ${item.merchantName} charges in Transactions`}
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-600 hover:text-slate-900 text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <ListFilter className="w-3 h-3" />
                        <span>History</span>
                      </button>

                      {item.cancelUrl ? (
                        <a
                          href={item.cancelUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          title={
                            item.cancelUrlIsDirect
                              ? `Open ${item.merchantName}'s cancellation/billing page`
                              : `Search cancellation instructions for ${item.merchantName}`
                          }
                          className="px-2 py-1 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-[11px] inline-flex items-center gap-1 transition-colors"
                        >
                          <span>{item.cancelUrlIsDirect ? "Manage" : "How to Cancel"}</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      ) : null}

                      <button
                        type="button"
                        disabled={updatingKey === item.merchantKey}
                        onClick={() => void updateStatus(item, "canceled")}
                        title="Mark canceled locally (removes from active recurring totals)"
                        className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-rose-100 text-slate-600 hover:text-rose-700 text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>Mark Canceled</span>
                      </button>

                      {item.isManual ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteManual(item)}
                          title="Delete manual recurring bill"
                          className="p-1 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Canceled / Dismissed list */}
        {showInactive && inactiveExpenses.length > 0 ? (
          <div className="pt-4 border-t border-slate-200 space-y-2">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              Canceled / Dismissed Subscriptions
            </div>
            {inactiveExpenses.map((item) => (
              <div
                key={`inact-${item.merchantKey}`}
                className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs opacity-70"
              >
                <div>
                  <span className="font-medium text-slate-600 line-through">{item.merchantName}</span>
                  <span className="ml-2 text-[10px] uppercase text-slate-500">{item.status}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void updateStatus(item, "active")}
                  className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3 h-3" />
                  Restore
                </button>
              </div>
            ))}
          </div>
        ) : null}
      </div>

      {/* Detected Recurring Income (Paychecks) */}
      {income.length > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-600" />
              <h3 className="text-sm font-semibold text-slate-900">Recurring Income (Paychecks &amp; Deposits)</h3>
            </div>
            <span className="text-xs font-mono text-emerald-600 font-semibold">
              ~{formatCurrency(income.reduce((s, i) => s + i.monthlyEquivalent, 0), { decimals: 0 })}/mo
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {income.map((inc) => (
              <div
                key={`${inc.isManual ? "m-" : ""}${inc.merchantKey}`}
                className="flex items-center justify-between p-3.5 rounded-xl bg-emerald-50/70 border border-emerald-200 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900 inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{inc.merchantName}</span>
                    {inc.isCustomized ? (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 font-normal">
                        Customized
                      </span>
                    ) : null}
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    {inc.cadence} • Next expected {formatShortDate(inc.nextExpectedDate)} • {inc.accountName}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right font-mono">
                    <div className="text-emerald-600 font-bold">+{formatCurrency(inc.lastAmount)}</div>
                    <div className="text-[10px] text-slate-500">
                      ~{formatCurrency(inc.monthlyEquivalent, { decimals: 0 })}/mo
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => openEditRecurring(inc)}
                    className="p-1.5 rounded-lg text-slate-500 hover:bg-white hover:text-slate-900 cursor-pointer"
                    title="Edit paycheck schedule or amount"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                  </button>
                  {inc.isManual ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteManual(inc)}
                      className="p-1 rounded text-slate-500 hover:text-rose-700 cursor-pointer"
                      title="Delete manual recurring income"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ) : null}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Add Manual Recurring Modal */}
      {addOpen ? (
        <ModalOverlay onClose={() => setAddOpen(false)} ariaLabel="Add manual recurring bill or income">
          <form
            onSubmit={handleAddManual}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Add Manual Recurring Bill / Income</h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-50 border border-slate-200">
              <button
                type="button"
                onClick={() => setAddDirection("expense")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addDirection === "expense"
                    ? "bg-rose-100 text-rose-700 border border-rose-300"
                    : "text-slate-500"
                }`}
              >
                Bill / Subscription
              </button>
              <button
                type="button"
                onClick={() => setAddDirection("income")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addDirection === "income"
                    ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                    : "text-slate-500"
                }`}
              >
                Recurring Income
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Name</label>
              <input
                type="text"
                required
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={addDirection === "income" ? "Employer Payroll" : "Spotify, Rent, or Car Insurance"}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Amount ($)</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={addAmount}
                  onChange={(e) => setAddAmount(e.target.value)}
                  placeholder="12.99"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cadence</label>
                <select
                  value={addCadence}
                  onChange={(e) => setAddCadence(e.target.value as RecurringCadence)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                >
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Biweekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Next Due Date</label>
                <input
                  type="date"
                  required
                  value={addNextDue}
                  onChange={(e) => setAddNextDue(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Payments Remaining (optional)
                </label>
                <input
                  type="number"
                  min="1"
                  max="600"
                  step="1"
                  value={addPaymentsLeft}
                  onChange={(e) => setAddPaymentsLeft(e.target.value)}
                  placeholder="e.g. 10"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Or Final Payment Date
                </label>
                <input
                  type="date"
                  value={addEndDate}
                  onChange={(e) => setAddEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
            </div>

            {addDirection === "expense" ? (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Category</label>
                  <select
                    value={addCategory}
                    onChange={(e) => setAddCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                  >
                    {allCategories
                      .filter((c) => c !== "Income" && c !== "Transfer")
                      .map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Category</label>
                  <input
                    disabled
                    value="Income"
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 border border-slate-200 text-emerald-600"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Payments Remaining (optional)
                </label>
                <input
                  type="number"
                  min="1"
                  max="600"
                  step="1"
                  value={addPaymentsLeft}
                  onChange={(e) => setAddPaymentsLeft(e.target.value)}
                  placeholder="e.g. 10"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Or Final Payment Date
                </label>
                <input
                  type="date"
                  value={addEndDate}
                  onChange={(e) => setAddEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
            </div>

            {addDirection === "expense" ? (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Custom Cancel / Billing URL (optional)
                </label>
                <input
                  type="url"
                  value={addCancelUrl}
                  onChange={(e) => setAddCancelUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAdd}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingAdd ? "Saving..." : "Add Recurring"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}

      {/* Edit Recurring Stream Modal (Auto-detected overrides OR Manual edit) */}
      {editingStream ? (
        <ModalOverlay onClose={() => setEditingStream(null)} ariaLabel="Edit recurring stream">
          <form
            onSubmit={handleSaveEditRecurring}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Edit Recurring {editingStream.direction === "income" ? "Income" : "Bill"}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  {editingStream.isManual
                    ? "Manual recurring schedule"
                    : "Customize expected amount, cadence, or due date for forecasts & Bill Calendar"}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingStream(null)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editingStream.isManual && editingStream.detectedAmount !== undefined ? (
              <div className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-600 flex items-center justify-between gap-2">
                <span>
                  Auto-detected:{" "}
                  <strong className="text-slate-800">{editingStream.detectedName}</strong> •{" "}
                  <span className="font-mono">{formatCurrency(editingStream.detectedAmount)}</span>{" "}
                  / {editingStream.detectedCadence}
                </span>
                {editingStream.isCustomized ? (
                  <button
                    type="button"
                    disabled={savingEditRec}
                    onClick={() => void handleResetRecurringOverrides()}
                    className="px-2 py-0.5 rounded bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 font-medium inline-flex items-center gap-1 cursor-pointer shrink-0"
                  >
                    <RotateCcw className="w-3 h-3" />
                    Reset
                  </button>
                ) : null}
              </div>
            ) : null}

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Display Name</label>
              <input
                type="text"
                required
                maxLength={80}
                value={editRecName}
                onChange={(e) => setEditRecName(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none focus:border-emerald-500"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Expected Amount ($)</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={editRecAmount}
                  onChange={(e) => setEditRecAmount(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Cadence</label>
                <select
                  value={editRecCadence}
                  onChange={(e) => setEditRecCadence(e.target.value as RecurringCadence)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none focus:border-emerald-500"
                >
                  <option value="weekly">Weekly</option>
                  <option value="biweekly">Biweekly</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Next Due Date</label>
                <input
                  type="date"
                  required
                  value={editRecNextDue}
                  onChange={(e) => setEditRecNextDue(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none focus:border-emerald-500"
                />
              </div>
              {editingStream.direction === "expense" ? (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Category</label>
                  <select
                    value={editRecCategory}
                    onChange={(e) => setEditRecCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none focus:border-emerald-500"
                  >
                    {allCategories
                      .filter((c) => c !== "Income" && c !== "Transfer")
                      .map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                  </select>
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Category</label>
                  <input
                    disabled
                    value="Income"
                    className="w-full px-3 py-2 rounded-lg bg-slate-100 border border-slate-200 text-emerald-600"
                  />
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Payments Remaining (optional)
                </label>
                <input
                  type="number"
                  min="1"
                  max="600"
                  step="1"
                  value={editRecPaymentsLeft}
                  onChange={(e) => setEditRecPaymentsLeft(e.target.value)}
                  placeholder="e.g. 10 (auto-ends)"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none focus:border-emerald-500"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Or Final Payment Date
                </label>
                <input
                  type="date"
                  value={editRecEndDate}
                  onChange={(e) => setEditRecEndDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none focus:border-emerald-500"
                />
              </div>
            </div>

            {editingStream.isManual && editingStream.direction === "expense" ? (
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Cancel / Billing URL (optional)
                </label>
                <input
                  type="url"
                  value={editRecCancelUrl}
                  onChange={(e) => setEditRecCancelUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none focus:border-emerald-500"
                />
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setEditingStream(null)}
                className="px-3 py-2 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingEditRec}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingEditRec ? "Saving..." : "Save Changes"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
