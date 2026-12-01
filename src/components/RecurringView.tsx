"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Calendar,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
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
  type CategoryName,
  type CustomCategoryRecord,
  type RecurringCadence,
  type RecurringStream,
} from "@/types/finance";
import { formatCurrency, formatShortDate, getLocalIsoDate } from "@/lib/format";
import { projectRecurringEventsForMonth } from "@/lib/recurring";

interface RecurringViewProps {
  expenses: RecurringStream[];
  income: RecurringStream[];
  upcomingBills: RecurringStream[];
  priceHikes: RecurringStream[];
  monthlyTotal: number;
  annualTotal: number;
  allCategories: CategoryName[];
  customCategories: CustomCategoryRecord[];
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
  allCategories,
  customCategories,
  onRefresh,
  onNotify,
}: RecurringViewProps) {
  const [showInactive, setShowInactive] = useState(false);
  const [updatingKey, setUpdatingKey] = useState<string | null>(null);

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
  const [savingAdd, setSavingAdd] = useState(false);

  const activeExpenses = expenses.filter((e) => e.status === "active");
  const inactiveExpenses = expenses.filter((e) => e.status !== "active");

  // Compute calendar grid & projected recurring events for `calMonth`
  const calendarData = useMemo(() => {
    const [y, m] = calMonth.split("-").map(Number);
    const firstWeekday = new Date(Date.UTC(y, m - 1, 1)).getUTCDay();
    const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const events = projectRecurringEventsForMonth([...expenses, ...income], calMonth);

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
  }, [calMonth, expenses, income]);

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
            body: JSON.stringify({ merchantKey: item.merchantKey, status }),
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

  const handleDeleteManual = async (item: RecurringStream) => {
    if (!item.manualId) return;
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
      const res = await fetch("/api/recurring/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: addName.trim(),
          amount: Number(addAmount),
          direction: addDirection,
          cadence: addCadence,
          nextDueDate: addNextDue,
          category: addDirection === "income" ? "Income" : addCategory,
          cancelUrl: addCancelUrl.trim() || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add recurring bill");
      setAddOpen(false);
      setAddName("");
      setAddAmount("");
      setAddCancelUrl("");
      await onRefresh();
      onNotify(`Added recurring ${addDirection === "income" ? "paycheck" : "bill"} "${addName.trim()}"`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to add recurring item", "error");
    } finally {
      setSavingAdd(false);
    }
  };

  const selectedDayEvents = selectedDay ? calendarData.byDay.get(selectedDay) ?? [] : [];

  return (
    <div className="space-y-5">
      {/* Top KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Monthly Recurring</div>
          <div className="text-2xl font-bold font-mono text-white mt-1">
            {formatCurrency(monthlyTotal)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {activeExpenses.length} active bill{activeExpenses.length === 1 ? "" : "s"} &amp; subscriptions
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Annualized Cost</div>
          <div className="text-2xl font-bold font-mono text-rose-400 mt-1">
            {formatCurrency(annualTotal, { decimals: 0 })}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">Projected 12-month fixed spend</div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Due Next 30 Days</div>
          <div className="text-2xl font-bold font-mono text-sky-400 mt-1">
            {formatCurrency(
              upcomingBills.reduce((s, b) => s + b.lastAmount, 0),
              { decimals: 0 }
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {upcomingBills.length} upcoming charge{upcomingBills.length === 1 ? "" : "s"}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80">
          <div className="text-[11px] uppercase tracking-wider text-slate-400">Price Hikes Spotted</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              priceHikes.length > 0 ? "text-amber-400" : "text-emerald-400"
            }`}
          >
            {priceHikes.length}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {priceHikes.length > 0 ? "Review flagged increases below" : "All subscriptions stable"}
          </div>
        </div>
      </div>

      {/* Price Hike Alert Banner */}
      {priceHikes.length > 0 ? (
        <div className="p-4 rounded-2xl bg-amber-950/35 border border-amber-500/35 space-y-2.5">
          <div className="flex items-center gap-2 text-amber-300 text-xs font-semibold uppercase tracking-wider">
            <AlertTriangle className="w-4 h-4" />
            Subscription Price Increases Detected
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {priceHikes.map((hike) => (
              <div
                key={hike.merchantKey}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0e141f] border border-amber-500/20 text-xs"
              >
                <div>
                  <div className="font-semibold text-white">{hike.merchantName}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    Increased by{" "}
                    <span className="text-amber-300 font-mono font-semibold">
                      +{formatCurrency(hike.priceChangeAmount)} (+{hike.priceChangePct}%)
                    </span>{" "}
                    on {formatShortDate(hike.lastDate)}
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="text-slate-500 line-through text-[10px]">
                    {formatCurrency(hike.lastAmount - hike.priceChangeAmount)}
                  </div>
                  <div className="text-amber-300 font-bold">{formatCurrency(hike.lastAmount)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Monthly Bill Calendar */}
      <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Calendar className="w-4 h-4 text-sky-400" />
            <div>
              <h3 className="text-sm font-semibold text-white">Bill &amp; Paycheck Calendar</h3>
              <p className="text-[11px] text-slate-400">
                Click any date to inspect bills or paychecks expected that day
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-3 text-[11px] font-mono">
              <span className="text-rose-300">
                Bills: <strong>{formatCurrency(calendarData.monthBillsTotal, { decimals: 0 })}</strong>
              </span>
              {calendarData.monthIncomeTotal > 0 ? (
                <span className="text-emerald-300">
                  Income: <strong>+{formatCurrency(calendarData.monthIncomeTotal, { decimals: 0 })}</strong>
                </span>
              ) : null}
            </div>

            <div className="inline-flex items-center rounded-lg bg-[#0c121d] border border-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => {
                  setCalMonth((m) => shiftYearMonth(m, -1));
                  setSelectedDay(null);
                }}
                className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                title="Previous month"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <span className="px-2.5 text-xs font-semibold text-white min-w-[110px] text-center">
                {calendarData.monthLabel}
              </span>
              <button
                type="button"
                onClick={() => {
                  setCalMonth((m) => shiftYearMonth(m, 1));
                  setSelectedDay(null);
                }}
                className="p-1.5 rounded text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
                title="Next month"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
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
            <div key={`pad-${i}`} className="min-h-[68px] rounded-lg bg-[#090d14]/40" />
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
                    ? "bg-sky-500/15 border-sky-400/50"
                    : isToday
                      ? "bg-emerald-500/10 border-emerald-500/40"
                      : dayEvents.length > 0
                        ? "bg-[#0d1422] border-slate-800 hover:border-slate-700"
                        : "bg-[#0a0f18] border-slate-800/50 hover:border-slate-800"
                }`}
              >
                <div className="flex items-center justify-between">
                  <span
                    className={`text-[11px] font-mono ${
                      isToday ? "text-emerald-400 font-bold" : "text-slate-400"
                    }`}
                  >
                    {day}
                  </span>
                  {dayEvents.length > 0 ? (
                    <span className="text-[9px] font-mono text-slate-500">{dayEvents.length}</span>
                  ) : null}
                </div>

                <div className="space-y-0.5 mt-1 overflow-hidden">
                  {dayEvents.slice(0, 2).map((ev) => {
                    const isInc = ev.stream.direction === "income";
                    return (
                      <div
                        key={`${ev.stream.direction}-${ev.stream.merchantKey}`}
                        className={`px-1 py-0.5 rounded text-[9px] font-mono truncate ${
                          isInc
                            ? "bg-emerald-500/15 text-emerald-300"
                            : "bg-rose-500/15 text-rose-200"
                        }`}
                        title={`${ev.stream.merchantName}: ${formatCurrency(ev.stream.lastAmount)}`}
                      >
                        {isInc ? "+" : ""}
                        {formatCurrency(ev.stream.lastAmount, { decimals: 0 })} {ev.stream.merchantName}
                      </div>
                    );
                  })}
                  {dayEvents.length > 2 ? (
                    <div className="text-[9px] text-slate-400 pl-0.5">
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
          <div className="p-3.5 rounded-xl bg-[#0c121d] border border-slate-800 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-white">
                Scheduled on {calendarData.monthLabel.split(" ")[0]} {selectedDay}, {calendarData.year}
              </span>
              <button
                type="button"
                onClick={() => setSelectedDay(null)}
                className="text-slate-400 hover:text-white cursor-pointer"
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
                        <span className="font-medium text-slate-100">{ev.stream.merchantName}</span>
                        <span className="ml-2 text-[10px] text-slate-500">
                          {ev.stream.category} • {ev.stream.cadence}
                        </span>
                      </div>
                      <span
                        className={`font-mono font-semibold ${
                          isInc ? "text-emerald-400" : "text-white"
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
        <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-4 h-4 text-sky-400" />
            <h3 className="text-sm font-semibold text-white">Upcoming Bills (Next 30 Days)</h3>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {upcomingBills.map((bill) => (
              <div
                key={`up-${bill.merchantKey}`}
                className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0c121d] border border-slate-800/80 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-medium text-slate-100 truncate">{bill.merchantName}</div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {formatShortDate(bill.nextExpectedDate)} •{" "}
                    <span className={bill.daysUntilNext <= 3 ? "text-amber-300 font-medium" : "text-slate-400"}>
                      {bill.daysUntilNext <= 0
                        ? "Due today"
                        : bill.daysUntilNext === 1
                          ? "Tomorrow"
                          : `In ${bill.daysUntilNext} days`}
                    </span>
                  </div>
                </div>
                <span className="font-mono font-semibold text-white shrink-0">
                  {formatCurrency(bill.lastAmount)}
                </span>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Active Subscriptions & Bills List */}
      <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Repeat className="w-4 h-4 text-pink-400" />
            <h3 className="text-sm font-semibold text-white">Active Recurring Bills &amp; Subscriptions</h3>
          </div>
          <div className="flex items-center gap-3">
            {inactiveExpenses.length > 0 ? (
              <button
                type="button"
                onClick={() => setShowInactive((v) => !v)}
                className="text-xs text-slate-400 hover:text-white cursor-pointer"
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
                className="text-emerald-400 hover:underline font-medium cursor-pointer"
              >
                Add Recurring
              </button>{" "}
              to track any subscription or bill immediately.
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {activeExpenses.map((item) => {
              const catColor = getCategoryColor(item.category, customCategories);
              return (
                <div
                  key={`${item.isManual ? "m-" : ""}${item.merchantKey}`}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-3 text-xs"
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
                        <span className="font-semibold text-slate-100">{item.merchantName}</span>
                        <span className="text-[10px] uppercase tracking-wider px-1.5 py-0.5 rounded bg-slate-800 text-slate-300">
                          {item.cadence}
                        </span>
                        {item.isManual ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300">
                            Manual
                          </span>
                        ) : null}
                        {item.priceChangeAmount > 0 ? (
                          <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300 font-mono">
                            +{formatCurrency(item.priceChangeAmount)} hike
                          </span>
                        ) : null}
                      </div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        {item.category} • {item.accountName} • Next {formatShortDate(item.nextExpectedDate)}
                        {!item.isManual ? ` (${item.occurrences}x seen)` : ""}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3 ml-auto">
                    <div className="text-right font-mono">
                      <div className="text-sm font-bold text-white">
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
                          className="px-2 py-1 rounded-lg bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-[11px] inline-flex items-center gap-1 transition-colors"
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
                        className="px-2 py-1 rounded-lg bg-slate-800/80 hover:bg-rose-500/20 text-slate-300 hover:text-rose-300 text-[11px] inline-flex items-center gap-1 cursor-pointer transition-colors"
                      >
                        <XCircle className="w-3 h-3" />
                        <span>Mark Canceled</span>
                      </button>

                      {item.isManual ? (
                        <button
                          type="button"
                          onClick={() => void handleDeleteManual(item)}
                          title="Delete manual recurring bill"
                          className="p-1 rounded-lg text-slate-500 hover:bg-rose-500/15 hover:text-rose-400 cursor-pointer"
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
          <div className="pt-4 border-t border-slate-800 space-y-2">
            <div className="text-[11px] uppercase tracking-wider text-slate-500">
              Canceled / Dismissed Subscriptions
            </div>
            {inactiveExpenses.map((item) => (
              <div
                key={`inact-${item.merchantKey}`}
                className="flex items-center justify-between p-2.5 rounded-xl bg-[#0c121d] border border-slate-800/70 text-xs opacity-70"
              >
                <div>
                  <span className="font-medium text-slate-300 line-through">{item.merchantName}</span>
                  <span className="ml-2 text-[10px] uppercase text-slate-500">{item.status}</span>
                </div>
                <button
                  type="button"
                  onClick={() => void updateStatus(item, "active")}
                  className="px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] inline-flex items-center gap-1 cursor-pointer"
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
        <div className="p-5 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-emerald-400" />
              <h3 className="text-sm font-semibold text-white">Recurring Income (Paychecks &amp; Deposits)</h3>
            </div>
            <span className="text-xs font-mono text-emerald-400 font-semibold">
              ~{formatCurrency(income.reduce((s, i) => s + i.monthlyEquivalent, 0), { decimals: 0 })}/mo
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {income.map((inc) => (
              <div
                key={`${inc.isManual ? "m-" : ""}${inc.merchantKey}`}
                className="flex items-center justify-between p-3.5 rounded-xl bg-emerald-950/20 border border-emerald-500/20 text-xs"
              >
                <div>
                  <div className="font-semibold text-white inline-flex items-center gap-1.5">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                    {inc.merchantName}
                  </div>
                  <div className="text-[11px] text-slate-400 mt-0.5">
                    {inc.cadence} • Next expected {formatShortDate(inc.nextExpectedDate)} • {inc.accountName}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right font-mono">
                    <div className="text-emerald-400 font-bold">+{formatCurrency(inc.lastAmount)}</div>
                    <div className="text-[10px] text-slate-500">
                      ~{formatCurrency(inc.monthlyEquivalent, { decimals: 0 })}/mo
                    </div>
                  </div>
                  {inc.isManual ? (
                    <button
                      type="button"
                      onClick={() => void handleDeleteManual(inc)}
                      className="p-1 rounded text-slate-500 hover:text-rose-400 cursor-pointer"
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
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setAddOpen(false)}
        >
          <form
            onSubmit={handleAddManual}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-[#111722] border border-slate-700/80 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-white">Add Manual Recurring Bill / Income</h3>
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-[#0a0f18] border border-slate-800">
              <button
                type="button"
                onClick={() => setAddDirection("expense")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addDirection === "expense"
                    ? "bg-rose-500/20 text-rose-300 border border-rose-500/40"
                    : "text-slate-400"
                }`}
              >
                Bill / Subscription
              </button>
              <button
                type="button"
                onClick={() => setAddDirection("income")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addDirection === "income"
                    ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40"
                    : "text-slate-400"
                }`}
              >
                Recurring Income
              </button>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Name</label>
              <input
                type="text"
                required
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={addDirection === "income" ? "Employer Payroll" : "Spotify, Rent, or Car Insurance"}
                className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Amount ($)</label>
                <input
                  type="number"
                  min="0.01"
                  step="0.01"
                  required
                  value={addAmount}
                  onChange={(e) => setAddAmount(e.target.value)}
                  placeholder="12.99"
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Cadence</label>
                <select
                  value={addCadence}
                  onChange={(e) => setAddCadence(e.target.value as RecurringCadence)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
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
                <label className="block text-[11px] text-slate-400 mb-1">Next Due Date</label>
                <input
                  type="date"
                  required
                  value={addNextDue}
                  onChange={(e) => setAddNextDue(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                />
              </div>
              {addDirection === "expense" ? (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Category</label>
                  <select
                    value={addCategory}
                    onChange={(e) => setAddCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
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
                  <label className="block text-[11px] text-slate-400 mb-1">Category</label>
                  <input
                    disabled
                    value="Income"
                    className="w-full px-3 py-2 rounded-lg bg-[#0a0f18]/50 border border-slate-800 text-emerald-400"
                  />
                </div>
              )}
            </div>

            {addDirection === "expense" ? (
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">
                  Custom Cancel / Billing URL (optional)
                </label>
                <input
                  type="url"
                  value={addCancelUrl}
                  onChange={(e) => setAddCancelUrl(e.target.value)}
                  placeholder="https://..."
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                />
              </div>
            ) : null}

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setAddOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-800 text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAdd}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingAdd ? "Saving..." : "Add Recurring"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
