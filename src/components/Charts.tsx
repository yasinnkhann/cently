"use client";

import { useId, useMemo, useState } from "react";
import type {
  CashRunwayPoint,
  CategoryBreakdown,
  CategoryName,
  DailyPacePoint,
  ForecastMonthPoint,
  MonthlySummary,
  NetWorthSnapshotRecord,
} from "@/types/finance";
import { formatShortDate } from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";

// ==========================================
// 1. Monthly Income vs Spending + Gain/Loss Bar Chart
// ==========================================

interface CashFlowBarChartProps {
  history: MonthlySummary[];
  selectedMonth: string;
  onSelectMonth: (month: string) => void;
}

export function CashFlowBarChart({
  history,
  selectedMonth,
  onSelectMonth,
}: CashFlowBarChartProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const { formatMoney: formatCurrency, formatCompactMoney: formatCompactCurrency } = useMoney();

  if (history.length === 0) {
    return (
      <div className="h-60 flex items-center justify-center text-sm text-slate-500">
        Connect a bank or load demo data to see monthly cash flow.
      </div>
    );
  }

  const maxVal = Math.max(
    100,
    ...history.map((h) => Math.max(h.income, h.spending))
  );
  const step = maxVal > 5000 ? 2000 : maxVal > 2000 ? 1000 : 500;
  const ceiling = Math.ceil((maxVal * 1.1) / step) * step;

  const activeData =
    hoveredIdx !== null
      ? history[hoveredIdx]
      : history.find((h) => h.month === selectedMonth) ?? history[history.length - 1];

  return (
    <div className="space-y-4">
      {/* Live interactive stat strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-900">{activeData.label}</span>
          {activeData.month === selectedMonth ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200 font-medium">
              Selected
            </span>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center gap-4 font-mono">
          <span className="text-emerald-700">
            In: <strong>{formatCurrency(activeData.income, { decimals: 0 })}</strong>
          </span>
          <span className="text-rose-600">
            Out: <strong>{formatCurrency(activeData.spending, { decimals: 0 })}</strong>
          </span>
          <span className={activeData.net >= 0 ? "text-emerald-700" : "text-rose-600"}>
            Net: <strong>{formatCurrency(activeData.net, { signed: true, decimals: 0 })}</strong>
          </span>
          <span className="text-slate-500">
            Saved: <strong className="text-slate-800">{activeData.savingsRate}%</strong>
          </span>
        </div>
      </div>

      {/* Bar Chart */}
      <div className="overflow-x-auto">
      <div className="relative h-56 pt-2 min-w-[420px]">
        {/* Horizontal gridlines */}
        <div className="absolute inset-0 bottom-7 flex flex-col justify-between pointer-events-none">
          {[1, 0.75, 0.5, 0.25, 0].map((ratio) => (
            <div key={ratio} className="flex items-center gap-2 w-full">
              <span className="w-11 text-right text-[10px] font-mono text-slate-400 shrink-0">
                {formatCompactCurrency(ceiling * ratio)}
              </span>
              <div className="flex-1 border-b border-dashed border-slate-200" />
            </div>
          ))}
        </div>

        {/* Columns */}
        <div className="relative h-full pl-13 pr-1 pb-7 flex items-end justify-around gap-1.5 sm:gap-3">
          {history.map((m, idx) => {
            const incHeight = m.income > 0 ? Math.max(2, (m.income / ceiling) * 100) : 0;
            const expHeight = m.spending > 0 ? Math.max(2, (m.spending / ceiling) * 100) : 0;
            const isSelected = m.month === selectedMonth;
            const isHovered = hoveredIdx === idx;
            return (
              <button
                key={m.month}
                type="button"
                onClick={() => onSelectMonth(m.month)}
                onMouseEnter={() => setHoveredIdx(idx)}
                onMouseLeave={() => setHoveredIdx(null)}
                className={`group flex-1 h-full flex flex-col items-center justify-end cursor-pointer rounded-lg px-1 pt-2 transition-colors ${
                  isSelected
                    ? "bg-slate-100/90 ring-1 ring-slate-300/80"
                    : isHovered
                      ? "bg-slate-50"
                      : ""
                }`}
              >
                <div className="w-full flex-1 flex items-end justify-center gap-1 sm:gap-1.5 max-w-[46px]">
                  <div
                    style={{ height: `${incHeight}%` }}
                    className={`flex-1 rounded-t-md transition-all duration-300 ${
                      incHeight > 0
                        ? "bg-gradient-to-t from-emerald-600 to-emerald-400 group-hover:brightness-105"
                        : "bg-slate-200/70 min-h-[2px]"
                    }`}
                    title={`Income: ${formatCurrency(m.income)}`}
                  />
                  <div
                    style={{ height: `${expHeight}%` }}
                    className={`flex-1 rounded-t-md transition-all duration-300 ${
                      expHeight > 0
                        ? "bg-gradient-to-t from-rose-600 to-rose-400 group-hover:brightness-105"
                        : "bg-slate-200/70 min-h-[2px]"
                    }`}
                    title={`Spending: ${formatCurrency(m.spending)}`}
                  />
                </div>
                <div className="mt-2 flex flex-col items-center">
                  <span
                    className={`text-[11px] font-medium ${
                      isSelected ? "text-slate-900 font-semibold" : "text-slate-500 group-hover:text-slate-800"
                    }`}
                  >
                    {m.shortLabel}
                  </span>
                  <span
                    className={`text-[9px] font-mono ${
                      m.transactionCount === 0
                        ? "text-slate-400"
                        : m.net >= 0
                          ? "text-emerald-600"
                          : "text-rose-600"
                    }`}
                  >
                    {m.transactionCount === 0
                      ? "—"
                      : `${m.net >= 0 ? "+" : ""}${formatCompactCurrency(m.net)}`}
                  </span>
                </div>
              </button>
            );
          })}
        </div>
      </div>

      </div>

      {/* Legend */}
      <div className="flex items-center justify-between text-[11px] text-slate-500 pt-1">
        <div className="flex items-center gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
            Income
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2.5 h-2.5 rounded-sm bg-rose-500" />
            Spending
          </span>
        </div>
        <span className="text-[10px] text-slate-400">Click any month bar to inspect</span>
      </div>
    </div>
  );
}

// ==========================================
// 2. Spending Pace Area Chart
// ==========================================

interface SpendingPaceChartProps {
  pace: DailyPacePoint[];
  currentMonthLabel: string;
  previousMonthLabel: string | null;
}

export function SpendingPaceChart({
  pace,
  currentMonthLabel,
  previousMonthLabel,
}: SpendingPaceChartProps) {
  const [hoverDay, setHoverDay] = useState<number | null>(null);
  const paceGradId = `paceArea-${useId().replace(/:/g, "")}`;
  const { formatMoney: formatCurrency, formatCompactMoney: formatCompactCurrency } = useMoney();

  if (pace.length === 0) {
    return (
      <div className="h-48 flex items-center justify-center text-sm text-slate-500">
        No spending data for this month yet.
      </div>
    );
  }

  const width = 520;
  const height = 175;
  const padL = 46;
  const padR = 12;
  const padT = 14;
  const padB = 24;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const maxY =
    Math.max(
      100,
      ...pace.map((p) => Math.max(p.currentCumulative ?? 0, p.previousCumulative))
    ) * 1.1;

  const xForDay = (day: number) =>
    padL + ((day - 1) / Math.max(1, pace.length - 1)) * plotW;
  const yForVal = (val: number) =>
    padT + plotH - (val / maxY) * plotH;

  const prevPath = pace
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${xForDay(p.day).toFixed(1)} ${yForVal(p.previousCumulative).toFixed(1)}`)
    .join(" ");

  const currPoints = pace.filter((p) => p.currentCumulative !== null);
  const currPath = currPoints
    .map((p, idx) => `${idx === 0 ? "M" : "L"} ${xForDay(p.day).toFixed(1)} ${yForVal(p.currentCumulative!).toFixed(1)}`)
    .join(" ");

  const currArea =
    currPoints.length > 0
      ? `${currPath} L ${xForDay(currPoints[currPoints.length - 1].day).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xForDay(currPoints[0].day).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const latestCurr = currPoints[currPoints.length - 1];
  const paceDiff =
    latestCurr && latestCurr.previousCumulative > 0
      ? (latestCurr.currentCumulative ?? 0) - latestCurr.previousCumulative
      : null;

  const inspected = hoverDay !== null ? pace.find((p) => p.day === hoverDay) ?? latestCurr : latestCurr;

  return (
    <div className="space-y-3">
      {/* Pace badge */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        {paceDiff !== null ? (
          <div
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full font-medium ${
              paceDiff <= 0
                ? "bg-emerald-50 text-emerald-700 border border-emerald-200"
                : "bg-rose-50 text-rose-700 border border-rose-200"
            }`}
          >
            <span>
              {paceDiff <= 0
                ? `${formatCurrency(Math.abs(paceDiff), { decimals: 0 })} below`
                : `${formatCurrency(paceDiff, { decimals: 0 })} above`}{" "}
              {previousMonthLabel || "last month"}&apos;s pace
            </span>
          </div>
        ) : (
          <span className="text-slate-500">Cumulative daily spending</span>
        )}

        {inspected ? (
          <div className="font-mono text-[11px] text-slate-600 flex items-center gap-3">
            <span className="text-slate-400">Day {inspected.day}</span>
            {inspected.currentCumulative !== null ? (
              <span className="text-sky-700">
                {currentMonthLabel.split(" ")[0]}: <strong>{formatCurrency(inspected.currentCumulative, { decimals: 0 })}</strong>
              </span>
            ) : null}
            {previousMonthLabel ? (
              <span className="text-slate-500">
                {previousMonthLabel.split(" ")[0]}: {formatCurrency(inspected.previousCumulative, { decimals: 0 })}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {/* SVG Graph */}
      <svg
        role="img"
        aria-label="Daily spending pace compared to prior month"
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 select-none overflow-visible"
        onMouseLeave={() => setHoverDay(null)}
      >
        <defs>
          <linearGradient id={paceGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0ea5e9" stopOpacity="0.22" />
            <stop offset="100%" stopColor="#0ea5e9" stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {/* Y gridlines */}
        {[0, 0.5, 1].map((r) => {
          const y = padT + plotH * (1 - r);
          return (
            <g key={r}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 6}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9px] font-mono"
              >
                {formatCompactCurrency(maxY * r)}
              </text>
            </g>
          );
        })}

        {/* Previous month dashed pace */}
        {previousMonthLabel ? (
          <path
            d={prevPath}
            fill="none"
            stroke="#94a3b8"
            strokeWidth="1.75"
            strokeDasharray="4 4"
          />
        ) : null}

        {/* Current month filled area & line */}
        {currArea ? <path d={currArea} fill={`url(#${paceGradId})`} /> : null}
        {currPath ? (
          <path
            d={currPath}
            fill="none"
            stroke="#0284c7"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {/* Hover vertical indicator & dot */}
        {inspected ? (
          <g>
            <line
              x1={xForDay(inspected.day)}
              x2={xForDay(inspected.day)}
              y1={padT}
              y2={padT + plotH}
              stroke="#cbd5e1"
              strokeWidth="1"
            />
            {inspected.currentCumulative !== null ? (
              <circle
                cx={xForDay(inspected.day)}
                cy={yForVal(inspected.currentCumulative)}
                r="4.5"
                className="fill-sky-600 stroke-white"
                strokeWidth="2"
              />
            ) : null}
          </g>
        ) : null}

        {/* X axis ticks */}
        {Array.from(new Set([1, 8, 15, 22, pace.length].filter((d) => d >= 1 && d <= pace.length))).map((d) => (
          <text
            key={d}
            x={xForDay(d)}
            y={height - 6}
            textAnchor="middle"
            className="fill-slate-400 text-[9px] font-mono"
          >
            {d}
          </text>
        ))}

        {/* Invisible hover columns */}
        {pace.map((p) => {
          const colW = plotW / pace.length;
          return (
            <rect
              key={p.day}
              x={xForDay(p.day) - colW / 2}
              y={padT}
              width={colW}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverDay(p.day)}
            />
          );
        })}
      </svg>

      <div className="flex items-center gap-4 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-3 h-0.5 bg-sky-600 rounded" />
          {currentMonthLabel}
        </span>
        {previousMonthLabel ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="w-3 h-0.5 border-t border-dashed border-slate-400" />
            {previousMonthLabel}
          </span>
        ) : null}
      </div>
    </div>
  );
}

// ==========================================
// 3. Interactive Category Spending Donut
// ==========================================

interface CategoryDonutChartProps {
  categories: CategoryBreakdown[];
  totalSpending: number;
  onSelectCategory: (category: CategoryName) => void;
}

export function CategoryDonutChart({
  categories,
  totalSpending,
  onSelectCategory,
}: CategoryDonutChartProps) {
  const [hovered, setHovered] = useState<CategoryName | null>(null);
  const [showAll, setShowAll] = useState(false);
  const { formatMoney: formatCurrency } = useMoney();
  const nonZero = categories.filter((c) => c.spent > 0);

  if (nonZero.length === 0 || totalSpending <= 0) {
    return (
      <div className="h-48 flex items-center justify-center text-sm text-slate-500">
        No categorized expenses in this month yet.
      </div>
    );
  }

  const size = 168;
  const radius = 64;
  const strokeWidth = 18;
  const circumference = 2 * Math.PI * radius;

  let cumulativeOffset = 0;
  const slices = nonZero.map((item) => {
    const fraction = item.spent / totalSpending;
    const length = fraction * circumference;
    const offset = cumulativeOffset;
    cumulativeOffset += length;
    return { item, length, offset };
  });

  const activeItem = hovered ? nonZero.find((c) => c.category === hovered) : null;

  return (
    <div className="flex flex-col sm:flex-row items-center gap-6">
      {/* SVG Donut */}
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox={`0 0 ${size} ${size}`} className="-rotate-90 w-full h-full">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="#e2e8f0"
            strokeWidth={strokeWidth}
          />
          {slices.map(({ item, length, offset }) => {
            const isActive = hovered === item.category;
            return (
              <circle
                key={item.category}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={item.color}
                strokeWidth={isActive ? strokeWidth + 3 : strokeWidth}
                strokeDasharray={`${Math.max(0, length - 1.5)} ${circumference}`}
                strokeDashoffset={-offset}
                className="transition-all duration-200 cursor-pointer"
                opacity={hovered && !isActive ? 0.35 : 1}
                onMouseEnter={() => setHovered(item.category)}
                onMouseLeave={() => setHovered(null)}
                onClick={() => onSelectCategory(item.category)}
              />
            );
          })}
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center text-center pointer-events-none px-4">
          <span className="text-[10px] uppercase tracking-wider text-slate-500 truncate max-w-full">
            {activeItem ? activeItem.category : "Total Spent"}
          </span>
          <span className="text-base font-bold font-mono text-slate-900 mt-0.5">
            {formatCurrency(activeItem ? activeItem.spent : totalSpending, { decimals: 0 })}
          </span>
          {activeItem ? (
            <span className="text-[10px] font-mono text-slate-500">{activeItem.pctOfSpending}%</span>
          ) : null}
        </div>
      </div>

      {/* Category Ranked List */}
      <div className="flex-1 w-full space-y-2 max-h-56 overflow-y-auto pr-1">
        {(showAll ? nonZero : nonZero.slice(0, 8)).map((c) => {
          const isActive = hovered === c.category;
          return (
            <button
              key={c.category}
              type="button"
              onMouseEnter={() => setHovered(c.category)}
              onMouseLeave={() => setHovered(null)}
              onClick={() => onSelectCategory(c.category)}
              className={`w-full text-left px-2.5 py-1.5 rounded-lg transition-colors cursor-pointer ${
                isActive ? "bg-slate-100" : "hover:bg-slate-50"
              }`}
            >
              <div className="flex items-center justify-between text-xs mb-1">
                <span className="inline-flex items-center gap-2 text-slate-800 font-medium truncate">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: c.color }}
                  />
                  {c.category}
                </span>
                <span className="font-mono text-slate-900 font-medium shrink-0 ml-2">
                  {formatCurrency(c.spent, { decimals: 0 })}{" "}
                  <span className="text-slate-500 text-[10px] font-normal">({c.pctOfSpending}%)</span>
                </span>
              </div>
              <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-300"
                  style={{
                    width: `${Math.min(100, c.pctOfSpending)}%`,
                    backgroundColor: c.color,
                  }}
                />
              </div>
            </button>
          );
        })}
        {nonZero.length > 8 ? (
          <button
            type="button"
            onClick={() => setShowAll((prev) => !prev)}
            className="w-full py-1 text-[11px] font-medium text-emerald-700 hover:underline cursor-pointer text-center"
          >
            {showAll ? "Show top 8" : `Show all ${nonZero.length} categories`}
          </button>
        ) : null}
      </div>
    </div>
  );
}

// ==========================================
// 4. Historical Net Worth Area Chart
// ==========================================

interface NetWorthHistoryChartProps {
  history: NetWorthSnapshotRecord[];
}

export function NetWorthHistoryChart({ history }: NetWorthHistoryChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [range, setRange] = useState<"1M" | "3M" | "6M" | "YTD" | "ALL">("ALL");
  const [showBreakdown, setShowBreakdown] = useState(false);
  const [normalizeAddedDebt, setNormalizeAddedDebt] = useState(false);
  const nwGradId = `nwArea-${useId().replace(/:/g, "")}`;
  const { formatMoney: formatCurrency, formatCompactMoney: formatCompactCurrency } = useMoney();

  const canNormalizeAddedDebt = useMemo(() => {
    if (history.length < 2) return false;
    const latest = history[history.length - 1];
    if (latest.manualLiabilities <= 0) return false;
    let highWater = history[0].manualLiabilities;
    for (let i = 1; i < history.length; i += 1) {
      if (history[i].manualLiabilities - highWater >= 100) return true;
    }
    return false;
  }, [history]);

  const normalizedHistory = useMemo(() => {
    if (!normalizeAddedDebt || !canNormalizeAddedDebt) return history;
    let highWater = history[0].manualLiabilities;
    const jumps: Array<{ index: number; amount: number }> = [];
    for (let i = 1; i < history.length; i += 1) {
      if (history[i].manualLiabilities - highWater >= 100) {
        jumps.push({ index: i, amount: history[i].manualLiabilities - highWater });
        highWater = history[i].manualLiabilities;
      }
    }
    return history.map((pt, idx) => {
      let add = 0;
      for (const j of jumps) {
        if (idx < j.index) add += j.amount;
      }
      if (add <= 0) return pt;
      return {
        ...pt,
        manualLiabilities: Number((pt.manualLiabilities + add).toFixed(2)),
        totalLiabilities: Number((pt.totalLiabilities + add).toFixed(2)),
        netWorth: Number((pt.netWorth - add).toFixed(2)),
      };
    });
  }, [history, normalizeAddedDebt, canNormalizeAddedDebt]);

  const filteredHistory = useMemo(() => {
    if (normalizedHistory.length <= 1 || range === "ALL") return normalizedHistory;
    const latestDate = normalizedHistory[normalizedHistory.length - 1].date;
    let cutoff: string;
    if (range === "YTD") {
      cutoff = `${latestDate.slice(0, 4)}-01-01`;
    } else {
      const days = range === "1M" ? 30 : range === "3M" ? 90 : 180;
      const dt = new Date(`${latestDate}T00:00:00Z`);
      dt.setUTCDate(dt.getUTCDate() - days);
      cutoff = dt.toISOString().slice(0, 10);
    }
    const sliced = normalizedHistory.filter((pt) => pt.date >= cutoff);
    return sliced.length >= 2 ? sliced : normalizedHistory.slice(-Math.min(2, normalizedHistory.length));
  }, [normalizedHistory, range]);

  if (history.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-500">
        Connect an account or add a manual asset/liability to start tracking your Net Worth over time.
      </div>
    );
  }

  const width = 680;
  const height = 190;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const seriesValues = filteredHistory.flatMap((h) =>
    showBreakdown ? [h.netWorth, h.totalAssets, h.totalLiabilities] : [h.netWorth]
  );
  const rawMin = Math.min(...seriesValues);
  const rawMax = Math.max(...seriesValues);
  const span = Math.max(500, rawMax - rawMin);
  const minY = rawMin - span * 0.15;
  const maxY = rawMax + span * 0.15;
  const rangeY = Math.max(1, maxY - minY);

  const xForIdx = (idx: number) =>
    filteredHistory.length === 1
      ? padL + plotW / 2
      : padL + (idx / (filteredHistory.length - 1)) * plotW;
  const yForVal = (val: number) =>
    padT + plotH - ((val - minY) / rangeY) * plotH;

  const linePath = filteredHistory
    .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${xForIdx(idx).toFixed(1)} ${yForVal(pt.netWorth).toFixed(1)}`)
    .join(" ");

  const assetsLinePath = showBreakdown
    ? filteredHistory
        .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${xForIdx(idx).toFixed(1)} ${yForVal(pt.totalAssets).toFixed(1)}`)
        .join(" ")
    : "";

  const debtLinePath = showBreakdown
    ? filteredHistory
        .map((pt, idx) => `${idx === 0 ? "M" : "L"} ${xForIdx(idx).toFixed(1)} ${yForVal(pt.totalLiabilities).toFixed(1)}`)
        .join(" ")
    : "";

  const areaPath =
    filteredHistory.length > 1
      ? `${linePath} L ${xForIdx(filteredHistory.length - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${xForIdx(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`
      : "";

  const first = filteredHistory[0];
  const latest = filteredHistory[filteredHistory.length - 1];
  const netDelta = latest.netWorth - first.netWorth;
  const safeHoverIdx = hoverIdx !== null && hoverIdx < filteredHistory.length ? hoverIdx : null;
  const activeIdx = safeHoverIdx !== null ? safeHoverIdx : filteredHistory.length - 1;
  const active = filteredHistory[activeIdx];
  const hasEstimated = filteredHistory.some((h) => h.isEstimated);

  const zeroY = minY < 0 && maxY > 0 ? yForVal(0) : null;
  const yTicks = [minY, minY + rangeY * 0.5, maxY];

  return (
    <div className="space-y-3">
      {/* Range & series controls */}
      {history.length > 1 ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5">
            {(["1M", "3M", "6M", "YTD", "ALL"] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setRange(r);
                  setHoverIdx(null);
                }}
                className={`px-2 py-0.5 rounded-md font-medium cursor-pointer transition-all ${
                  range === r
                    ? "bg-white text-slate-900 font-semibold shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {r === "ALL" ? "All" : r}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {canNormalizeAddedDebt ? (
              <button
                type="button"
                onClick={() => setNormalizeAddedDebt((v) => !v)}
                title="Carry added manual loans back to earlier snapshots so changes reflect actual cash and market movement"
                className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                  normalizeAddedDebt
                    ? "bg-amber-50 text-amber-800 border-amber-300"
                    : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
                }`}
              >
                {normalizeAddedDebt ? "✓ Excl. added loan jump" : "Excl. added loan jump"}
              </button>
            ) : null}
            <button
              type="button"
              onClick={() => setShowBreakdown((v) => !v)}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-medium cursor-pointer transition-colors ${
                showBreakdown
                  ? "bg-indigo-50 text-indigo-700 border-indigo-200"
                  : "bg-white text-slate-600 border-slate-200 hover:bg-slate-50"
              }`}
            >
              {showBreakdown ? "✓ Assets & Debt lines" : "+ Assets & Debt lines"}
            </button>
          </div>
        </div>
      ) : null}

      {/* Live inspected point strip */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs">
        <div className="flex items-center gap-2">
          <span className="font-semibold text-slate-900">{formatShortDate(active.date)}</span>
          <span className="text-[10px] text-slate-400 font-mono">{active.date.slice(0, 4)}</span>
          {active.isEstimated ? (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-200/70 text-slate-600">
              Est. from cash flow
            </span>
          ) : (
            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
              Recorded
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 font-mono">
          <span className="text-slate-600">
            Assets: <strong className="text-slate-900">{formatCurrency(active.totalAssets, { decimals: 0 })}</strong>
          </span>
          <span className="text-rose-600">
            Debt: <strong>{formatCurrency(active.totalLiabilities, { decimals: 0 })}</strong>
          </span>
          <span className={active.netWorth >= 0 ? "text-emerald-700" : "text-rose-600"}>
            Net Worth: <strong>{formatCurrency(active.netWorth, { decimals: 0 })}</strong>
          </span>
        </div>
      </div>

      {/* SVG Area Chart */}
      <svg
        role="img"
        aria-label="Net worth history chart"
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-48 select-none overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={nwGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={latest.netWorth >= 0 ? "#10b981" : "#f43f5e"} stopOpacity="0.22" />
            <stop offset="100%" stopColor={latest.netWorth >= 0 ? "#10b981" : "#f43f5e"} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {yTicks.map((val, idx) => {
          const y = yForVal(val);
          return (
            <g key={idx}>
              <line
                x1={padL}
                x2={width - padR}
                y1={y}
                y2={y}
                stroke="#e2e8f0"
                strokeDasharray="3 3"
              />
              <text
                x={padL - 8}
                y={y + 3}
                textAnchor="end"
                className="fill-slate-400 text-[9px] font-mono"
              >
                {formatCompactCurrency(val)}
              </text>
            </g>
          );
        })}

        {zeroY !== null ? (
          <line
            x1={padL}
            x2={width - padR}
            y1={zeroY}
            y2={zeroY}
            stroke="#94a3b8"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        ) : null}

        {areaPath ? <path d={areaPath} fill={`url(#${nwGradId})`} /> : null}
        {showBreakdown && filteredHistory.length > 1 ? (
          <>
            <path
              d={assetsLinePath}
              fill="none"
              stroke="#6366f1"
              strokeWidth="1.5"
              strokeDasharray="4 3"
              opacity="0.85"
            />
            <path
              d={debtLinePath}
              fill="none"
              stroke="#e11d48"
              strokeWidth="1.5"
              strokeDasharray="4 3"
              opacity="0.8"
            />
          </>
        ) : null}
        {filteredHistory.length > 1 ? (
          <path
            d={linePath}
            fill="none"
            stroke={latest.netWorth >= 0 ? "#059669" : "#e11d48"}
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : null}

        {/* Active vertical guide & dots */}
        <line
          x1={xForIdx(activeIdx)}
          x2={xForIdx(activeIdx)}
          y1={padT}
          y2={padT + plotH}
          stroke="#cbd5e1"
          strokeWidth="1"
        />
        {filteredHistory.map((pt, idx) => (
          <circle
            key={pt.date}
            cx={xForIdx(idx)}
            cy={yForVal(pt.netWorth)}
            r={idx === activeIdx ? 4.5 : filteredHistory.length <= 12 ? 2.5 : 0}
            className={
              pt.netWorth >= 0
                ? "fill-emerald-600 stroke-white"
                : "fill-rose-600 stroke-white"
            }
            strokeWidth={idx === activeIdx ? 2 : 1}
          />
        ))}

        {/* X axis labels */}
        {filteredHistory.map((pt, idx) => {
          const step = Math.max(1, Math.ceil(filteredHistory.length / 6));
          if (idx !== 0 && idx !== filteredHistory.length - 1 && idx % step !== 0) return null;
          return (
            <text
              key={`lbl-${pt.date}`}
              x={xForIdx(idx)}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[9px] font-mono"
            >
              {formatShortDate(pt.date)}
            </text>
          );
        })}

        {/* Hover hit targets clamped inside plot bounds */}
        {filteredHistory.map((pt, idx) => {
          const colW = plotW / Math.max(1, filteredHistory.length);
          const xStart = Math.max(padL, xForIdx(idx) - colW / 2);
          const xEnd = Math.min(width - padR, xForIdx(idx) + colW / 2);
          return (
            <rect
              key={`hit-${pt.date}`}
              x={xStart}
              y={padT}
              width={Math.max(1, xEnd - xStart)}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverDayOrIdx(setHoverIdx, idx)}
            />
          );
        })}
      </svg>

      {/* Footer note */}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        {filteredHistory.length > 1 ? (
          <span className={netDelta >= 0 ? "text-emerald-700 font-mono font-medium" : "text-rose-600 font-mono font-medium"}>
            {formatCurrency(netDelta, { signed: true, decimals: 0 })} since {formatShortDate(first.date)}
          </span>
        ) : (
          <span>First snapshot captured today — daily snapshots build your history automatically.</span>
        )}
        {hasEstimated ? (
          <span className="text-[10px] text-slate-400">
            Prior months estimated from cash flow; daily live snapshots record automatically
          </span>
        ) : null}
      </div>
    </div>
  );
}

function setHoverDayOrIdx(setter: (v: number | null) => void, idx: number) {
  setter(idx);
}

// ==========================================
// 5. 30-Day Cash Runway Forecast Chart
// ==========================================

interface CashRunwayChartProps {
  points: CashRunwayPoint[];
  mode: "checking" | "all";
}

export function CashRunwayChart({ points, mode }: CashRunwayChartProps) {
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const runwayGradId = `runwayArea-${useId().replace(/:/g, "")}`;
  const { formatMoney: formatCurrency, formatCompactMoney: formatCompactCurrency } = useMoney();

  if (points.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-500">
        Connect checking/savings accounts and track recurring bills to project your 30-day cash runway.
      </div>
    );
  }

  const values = points.map((p) => (mode === "checking" ? p.checkingBalance : p.allCashBalance));
  const rawMin = Math.min(0, ...values);
  const rawMax = Math.max(500, ...values);
  const span = Math.max(100, rawMax - rawMin);
  const minVal = rawMin - span * 0.08;
  const maxVal = rawMax + span * 0.08;
  const ySpan = Math.max(1, maxVal - minVal);

  const width = 620;
  const height = 190;
  const padL = 56;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xForIdx = (idx: number) =>
    points.length <= 1 ? padL + plotW / 2 : padL + (idx / (points.length - 1)) * plotW;
  const yForVal = (val: number) => padT + (1 - (val - minVal) / ySpan) * plotH;

  const linePath = points
    .map((pt, i) => {
      const val = mode === "checking" ? pt.checkingBalance : pt.allCashBalance;
      return `${i === 0 ? "M" : "L"}${xForIdx(i).toFixed(1)},${yForVal(val).toFixed(1)}`;
    })
    .join(" ");

  const baselineY = yForVal(Math.max(minVal, 0));
  const areaPath =
    points.length > 1
      ? `${linePath} L${xForIdx(points.length - 1).toFixed(1)},${baselineY.toFixed(1)} L${xForIdx(0).toFixed(
          1
        )},${baselineY.toFixed(1)} Z`
      : "";

  const activeIdx = hoverIdx !== null && points[hoverIdx] ? hoverIdx : 0;
  const activePt = points[activeIdx];
  const activeVal = mode === "checking" ? activePt.checkingBalance : activePt.allCashBalance;
  const endVal = values[values.length - 1];
  const minProj = Math.min(...values);
  const dipsLow = minProj < 500;
  const dipsNeg = minProj < 0;

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs min-h-[24px]">
        <div className="flex items-center gap-2 font-mono">
          <span className="text-slate-500">{activePt.label}:</span>
          <span className={`font-bold ${activeVal < 0 ? "text-rose-600" : "text-slate-900"}`}>
            {formatCurrency(activeVal, { decimals: 0 })}
          </span>
          {activePt.delta !== 0 ? (
            <span className={activePt.delta > 0 ? "text-emerald-600" : "text-rose-600"}>
              ({formatCurrency(activePt.delta, { signed: true, decimals: 0 })})
            </span>
          ) : null}
        </div>

        <div className="text-[11px] text-slate-500 truncate max-w-full sm:max-w-[340px]">
          {activePt.events.length > 0
            ? activePt.events
                .map((e) => `${e.name} ${formatCurrency(e.amount, { signed: true, decimals: 0 })}`)
                .join(" • ")
            : `30-day low: ${formatCurrency(minProj, { decimals: 0 })} • Day 30: ${formatCurrency(endVal, { decimals: 0 })}`}
        </div>
      </div>

      <svg
        role="img"
        aria-label="30-day cash runway projection chart"
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-44 select-none overflow-visible"
        onMouseLeave={() => setHoverIdx(null)}
      >
        <defs>
          <linearGradient id={runwayGradId} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={dipsNeg ? "#e11d48" : "#0284c7"} stopOpacity="0.22" />
            <stop offset="100%" stopColor={dipsNeg ? "#e11d48" : "#0284c7"} stopOpacity="0.01" />
          </linearGradient>
        </defs>

        {[0, 0.5, 1].map((r) => {
          const v = minVal + ySpan * r;
          const y = yForVal(v);
          return (
            <g key={r}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono">
                {formatCompactCurrency(v)}
              </text>
            </g>
          );
        })}

        {minVal < 0 && maxVal > 0 ? (
          <line
            x1={padL}
            x2={width - padR}
            y1={yForVal(0)}
            y2={yForVal(0)}
            stroke="#fb7185"
            strokeWidth="1"
            strokeDasharray="4 4"
          />
        ) : null}

        {areaPath ? <path d={areaPath} fill={`url(#${runwayGradId})`} /> : null}
        <path
          d={linePath}
          fill="none"
          stroke={dipsNeg ? "#e11d48" : dipsLow ? "#d97706" : "#0284c7"}
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Event markers (green dots on paydays, rose dots on bill heavy days) */}
        {points.map((pt, idx) => {
          if (pt.events.length === 0 && idx !== activeIdx) return null;
          const val = mode === "checking" ? pt.checkingBalance : pt.allCashBalance;
          const hasIncome = pt.events.some((e) => e.amount > 0);
          return (
            <circle
              key={pt.date}
              cx={xForIdx(idx)}
              cy={yForVal(val)}
              r={idx === activeIdx ? 4.5 : 3}
              className={
                pt.delta > 0 || hasIncome
                  ? "fill-emerald-600 stroke-white"
                  : pt.delta < 0
                    ? "fill-rose-500 stroke-white"
                    : "fill-sky-600 stroke-white"
              }
              strokeWidth={idx === activeIdx ? 2 : 1.5}
            />
          );
        })}

        {[0, 7, 15, 22, points.length - 1].map((idx) => {
          if (!points[idx]) return null;
          return (
            <text
              key={`rw-${idx}`}
              x={xForIdx(idx)}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[9px] font-mono"
            >
              {points[idx].label}
            </text>
          );
        })}

        {points.map((pt, idx) => {
          const colW = plotW / Math.max(1, points.length - 1);
          const xStart = Math.max(padL, xForIdx(idx) - colW / 2);
          const xEnd = Math.min(width - padR, xForIdx(idx) + colW / 2);
          return (
            <rect
              key={`hit-${pt.date}`}
              x={xStart}
              y={padT}
              width={Math.max(1, xEnd - xStart)}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}
      </svg>
    </div>
  );
}

// ==========================================
// 6. Future Cash Flow & Loan Payoff Outlook Chart
// ==========================================

interface FutureCashFlowChartProps {
  points: ForecastMonthPoint[];
  startingCash: number;
  startingNetWorth: number;
}

export function FutureCashFlowChart({
  points,
  startingCash,
  startingNetWorth,
}: FutureCashFlowChartProps) {
  const gradId = useId().replace(/:/g, "");
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const { formatMoney: formatCurrency, formatCompactMoney: formatCompact } = useMoney();

  if (points.length === 0) {
    return (
      <div className="h-44 flex items-center justify-center text-xs text-slate-500">
        Add transactions or recurring items to generate a forecast.
      </div>
    );
  }

  const series = [
    {
      label: "Now",
      endingCash: startingCash,
      endingNetWorth: startingNetWorth,
      endingDebt: null as number | null,
      monthlyNet: null as number | null,
      paidOffDebtNames: [] as string[],
    },
    ...points.map((p) => ({
      label: p.label,
      endingCash: p.endingCash,
      endingNetWorth: p.endingNetWorth,
      endingDebt: p.endingDebt,
      monthlyNet: p.monthlyNet,
      paidOffDebtNames: p.paidOffDebtNames,
    })),
  ];

  const allVals = series.flatMap((s) => [s.endingCash, s.endingNetWorth]);
  const rawMin = Math.min(...allVals);
  const rawMax = Math.max(...allVals);
  const padVal = Math.max(500, (rawMax - rawMin) * 0.12);
  const minVal = rawMin - padVal * 0.6;
  const maxVal = rawMax + padVal * 0.8;
  const ySpan = Math.max(1, maxVal - minVal);

  const width = 680;
  const height = 210;
  const padL = 58;
  const padR = 16;
  const padT = 16;
  const padB = 26;
  const plotW = width - padL - padR;
  const plotH = height - padT - padB;

  const xForIdx = (i: number) => padL + (i / Math.max(1, series.length - 1)) * plotW;
  const yForVal = (v: number) => padT + ((maxVal - v) / ySpan) * plotH;

  const cashPath = series
    .map((pt, i) => `${i === 0 ? "M" : "L"}${xForIdx(i).toFixed(1)},${yForVal(pt.endingCash).toFixed(1)}`)
    .join(" ");
  const nwPath = series
    .map((pt, i) => `${i === 0 ? "M" : "L"}${xForIdx(i).toFixed(1)},${yForVal(pt.endingNetWorth).toFixed(1)}`)
    .join(" ");
  const cashArea = `${cashPath} L${xForIdx(series.length - 1).toFixed(1)},${(padT + plotH).toFixed(1)} L${padL},${(padT + plotH).toFixed(1)} Z`;

  const activeIdx = hoverIdx ?? series.length - 1;
  const active = series[activeIdx];
  const milestoneCount = series.filter((s) => s.paidOffDebtNames.length > 0).length;
  const tickStep = Math.max(1, Math.ceil((series.length - 1) / 6));

  return (
    <div className="space-y-2" onMouseLeave={() => setHoverIdx(null)}>
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] px-1">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-semibold text-slate-900">{active.label}</span>
          <span className="font-mono text-emerald-700 font-semibold">
            Cash {formatCurrency(active.endingCash, { decimals: 0 })}
          </span>
          <span className="font-mono text-indigo-700 font-semibold">
            Net Worth {formatCurrency(active.endingNetWorth, { decimals: 0 })}
          </span>
          {active.monthlyNet !== null ? (
            <span className="font-mono text-slate-500">
              {formatCurrency(active.monthlyNet, { signed: true, decimals: 0 })}/mo net
            </span>
          ) : null}
          {active.paidOffDebtNames.length > 0 ? (
            <span className="px-1.5 py-0.5 rounded bg-emerald-50 border border-emerald-200 text-emerald-700 font-medium text-[10px]">
              Paid off: {active.paidOffDebtNames.join(", ")}
            </span>
          ) : null}
        </div>
        <div className="flex items-center gap-3 text-[10px] text-slate-500">
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-emerald-600 rounded" /> Cash
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="w-2.5 h-0.5 bg-indigo-500 border-t border-dashed border-indigo-500" /> Net Worth
          </span>
        </div>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-52 overflow-visible"
        role="img"
        aria-label={`Projected cash and net worth over ${points.length} months with ${milestoneCount} loan payoff milestones`}
      >
        <defs>
          <linearGradient id={`fc-${gradId}`} x1="0" x2="0" y1="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#10b981" stopOpacity="0" />
          </linearGradient>
        </defs>

        {[0, 0.33, 0.66, 1].map((r) => {
          const v = minVal + ySpan * r;
          const y = yForVal(v);
          return (
            <g key={r}>
              <line x1={padL} x2={width - padR} y1={y} y2={y} stroke="#e2e8f0" strokeDasharray="3 3" />
              <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-slate-400 text-[9px] font-mono">
                {formatCompact(v)}
              </text>
            </g>
          );
        })}

        <path d={cashArea} fill={`url(#fc-${gradId})`} />
        <path
          d={nwPath}
          fill="none"
          stroke="#6366f1"
          strokeWidth="2"
          strokeDasharray="5 4"
          strokeLinecap="round"
        />
        <path
          d={cashPath}
          fill="none"
          stroke="#059669"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Loan payoff milestone markers */}
        {series.map((pt, idx) => {
          if (pt.paidOffDebtNames.length === 0) return null;
          const cx = xForIdx(idx);
          const cy = yForVal(pt.endingCash);
          return (
            <g key={`ms-${pt.label}-${idx}`}>
              <line
                x1={cx}
                x2={cx}
                y1={padT}
                y2={padT + plotH}
                stroke="#10b981"
                strokeWidth="1"
                strokeDasharray="3 3"
                opacity="0.7"
              />
              <circle cx={cx} cy={cy} r={4.5} className="fill-emerald-600 stroke-white" strokeWidth="2" />
            </g>
          );
        })}

        <circle
          cx={xForIdx(activeIdx)}
          cy={yForVal(active.endingCash)}
          r={4}
          className="fill-emerald-600 stroke-white"
          strokeWidth="2"
        />

        {series.map((pt, idx) => {
          if (idx !== 0 && idx !== series.length - 1 && idx % tickStep !== 0) return null;
          return (
            <text
              key={`ftick-${idx}`}
              x={xForIdx(idx)}
              y={height - 6}
              textAnchor="middle"
              className="fill-slate-400 text-[9px] font-mono"
            >
              {pt.label}
            </text>
          );
        })}

        {series.map((pt, idx) => {
          const colW = plotW / Math.max(1, series.length - 1);
          const xStart = Math.max(padL, xForIdx(idx) - colW / 2);
          const xEnd = Math.min(width - padR, xForIdx(idx) + colW / 2);
          return (
            <rect
              key={`fhit-${idx}`}
              x={xStart}
              y={padT}
              width={Math.max(1, xEnd - xStart)}
              height={plotH}
              fill="transparent"
              onMouseEnter={() => setHoverIdx(idx)}
            />
          );
        })}
      </svg>
    </div>
  );
}
