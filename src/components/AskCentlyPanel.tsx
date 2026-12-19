"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUpRight,
  Calculator,
  CornerDownLeft,
  Loader2,
  RotateCcw,
  Sparkles,
  Wand2,
  X,
} from "lucide-react";
import {
  ASK_SUGGESTIONS,
  askCently,
  type AskAnswer,
  type AskApiResponse,
  type AskContext,
  type AskStat,
} from "@/lib/askCently";
import { formatShortDate, getLocalIsoDate } from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";
import type { CategoryName, DashboardPayload } from "@/types/finance";

interface AskTurn {
  id: string;
  question: string;
  answer: AskAnswer;
  source: "local" | "ai";
  aiNotice?: string;
}

export interface AskCentlyPanelProps {
  open: boolean;
  initialQuestion?: string | null;
  onConsumeInitialQuestion?: () => void;
  data: DashboardPayload;
  onClose: () => void;
  onJumpTransactions: (opts: {
    category?: CategoryName;
    search?: string;
    dateFrom?: string;
    dateTo?: string;
    scope?: "month" | "all";
    openTxId?: string;
  }) => void;
  onOpenWhatIf: (amount?: number | null) => void;
}

export default function AskCentlyPanel({
  open,
  initialQuestion,
  onConsumeInitialQuestion,
  data,
  onClose,
  onJumpTransactions,
  onOpenWhatIf,
}: AskCentlyPanelProps) {
  const { formatMoney, redactText } = useMoney();
  const [turns, setTurns] = useState<AskTurn[]>([]);
  const [draft, setDraft] = useState("");
  const [loadingQuestion, setLoadingQuestion] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const endRef = useRef<HTMLDivElement | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const reqSeqRef = useRef(0);
  const pendingInitialRef = useRef<string | null>(null);

  const todayIso = useMemo(() => getLocalIsoDate(), []);

  const askCtx = useMemo<AskContext>(
    () => ({
      todayIso,
      transactions: data.transactions,
      recurringExpenses: data.recurringExpenses,
      recurringIncome: data.recurringIncome,
      priceHikes: data.priceHikes,
      safeToSpend: data.safeToSpend,
      netWorth: data.netWorth,
      netWorthHistory: data.netWorthHistory,
      budgets: data.budgets,
      allCategories: data.allCategories,
      accounts: data.accounts,
      liabilities: data.liabilities,
      manualAssets: data.manualAssets,
      goals: data.goals,
      monthlyHistory: data.monthlyHistory,
      plannedEvents: data.plannedEvents,
    }),
    [data, todayIso]
  );

  const submitQuestion = useCallback(
    async (raw: string, opts?: { forceAi?: boolean }) => {
      const q = raw.trim();
      if (!q || loadingQuestion) return;

      setErrorMsg(null);
      setDraft("");

      const forceAi = Boolean(opts?.forceAi);
      if (!forceAi) {
        const local = askCently(q, askCtx);
        if (local.handled) {
          setTurns((prev) => [
            ...prev,
            {
              id: `${Date.now()}-${prev.length}`,
              question: q,
              answer: local,
              source: "local",
            },
          ]);
          return;
        }
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const mySeq = ++reqSeqRef.current;

      setLoadingQuestion(q);
      try {
        const history = turns.slice(-2).flatMap((t) => [
          { role: "user" as const, text: t.question },
          { role: "assistant" as const, text: t.answer.summary },
        ]);
        const res = await fetch("/api/ask", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            question: q,
            todayIso,
            history,
            forceAi,
          }),
        });
        const body = (await res.json().catch(() => ({}))) as Partial<AskApiResponse> & { error?: string };
        if (reqSeqRef.current !== mySeq) return;
        if (!res.ok || !body.answer) {
          setErrorMsg(body.error || "Could not answer right now. Try rephrasing or picking a suggestion.");
          return;
        }
        setTurns((prev) => [
          ...prev,
          {
            id: `${Date.now()}-${prev.length}`,
            question: q,
            answer: body.answer!,
            source: body.source === "ai" ? "ai" : "local",
            aiNotice: body.aiNotice,
          },
        ]);
      } catch (err) {
        if ((err as { name?: string })?.name === "AbortError" || reqSeqRef.current !== mySeq) return;
        setErrorMsg("Network error while checking AI. Merchant, category, and bill questions still work offline.");
      } finally {
        if (reqSeqRef.current === mySeq) {
          setLoadingQuestion(null);
        }
      }
    },
    [askCtx, loadingQuestion, todayIso, turns]
  );

  useEffect(() => {
    if (!open) {
      abortRef.current?.abort();
      reqSeqRef.current += 1;
      setLoadingQuestion(null);
      return;
    }
    const t = setTimeout(() => inputRef.current?.focus(), 40);
    return () => clearTimeout(t);
  }, [open]);

  useEffect(() => {
    if (!open) return;
    if (initialQuestion?.trim()) {
      pendingInitialRef.current = initialQuestion.trim();
      onConsumeInitialQuestion?.();
    }
    if (pendingInitialRef.current && !loadingQuestion) {
      const q = pendingInitialRef.current;
      pendingInitialRef.current = null;
      void submitQuestion(q);
    }
  }, [open, initialQuestion, loadingQuestion, onConsumeInitialQuestion, submitQuestion]);

  useEffect(() => {
    if (!open) return;
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onEsc);
    return () => window.removeEventListener("keydown", onEsc);
  }, [open, onClose]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [turns.length, loadingQuestion]);

  if (!open) return null;

  const formatStatValue = (s: AskStat) => {
    switch (s.kind) {
      case "money":
        return formatMoney(s.value, { decimals: Math.abs(s.value) >= 1000 ? 0 : 2 });
      case "percent":
        return `${Math.round(s.value)}%`;
      case "months":
        return `${s.value.toFixed(1)} mo`;
      case "count":
        return String(s.value);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Ask Cently assistant"
      className="fixed inset-0 z-50 bg-slate-900/35 backdrop-blur-xs flex justify-end"
      onClick={onClose}
    >
      <aside
        onClick={(e) => e.stopPropagation()}
        aria-label="Ask Cently"
        className="w-full max-w-lg bg-white h-full shadow-2xl border-l border-slate-200 flex flex-col"
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-slate-200/90 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-br from-emerald-500 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-semibold text-slate-900 flex items-center gap-1.5">
                <span>Ask Cently</span>
                <span className="text-[10px] font-medium px-1.5 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200">
                  Free
                </span>
              </h2>
              <p className="text-[11px] text-slate-500 truncate">
                Instant answers from your data + free AI for open questions
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {turns.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  abortRef.current?.abort();
                  reqSeqRef.current += 1;
                  setLoadingQuestion(null);
                  setTurns([]);
                  setErrorMsg(null);
                  inputRef.current?.focus();
                }}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] text-slate-600 hover:bg-slate-100 cursor-pointer"
                title="Clear conversation"
              >
                <RotateCcw className="w-3 h-3" />
                Clear
              </button>
            ) : null}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close Ask Cently"
              title="Close (Esc)"
              className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Conversation Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4 bg-[#f8fafc]">
          {turns.length === 0 && !loadingQuestion ? (
            <div className="space-y-4 pt-2">
              <div className="p-4 rounded-2xl bg-white border border-slate-200/90 space-y-2">
                <div className="text-xs font-semibold text-slate-900">
                  Ask anything about your money
                </div>
                <p className="text-[11px] text-slate-600 leading-relaxed">
                  Merchant totals, month comparisons, budgets, upcoming bills, net worth, and purchase checks answer instantly in your browser. Open-ended questions use free AI over read-only summaries.
                </p>
              </div>

              <div className="space-y-2">
                <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500 px-0.5">
                  Try asking
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {[...ASK_SUGGESTIONS, "What can I cut to save more?"].map((q) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => void submitQuestion(q)}
                      className="px-3 py-1.5 rounded-full bg-white hover:bg-emerald-50 hover:text-emerald-800 hover:border-emerald-300 border border-slate-200 text-xs text-slate-700 transition-colors cursor-pointer text-left"
                    >
                      {q}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          ) : null}

          {turns.map((turn) => {
            const { answer, source, aiNotice } = turn;
            const maxRow = answer.rows.reduce((m, r) => Math.max(m, Math.abs(r.amount)), 0);

            return (
              <div key={turn.id} className="space-y-2">
                {/* User bubble */}
                <div className="flex justify-end">
                  <div className="max-w-[85%] px-3.5 py-2 rounded-2xl rounded-br-sm bg-slate-900 text-white text-xs">
                    {redactText(turn.question)}
                  </div>
                </div>

                {/* Answer card */}
                <div className="p-4 rounded-2xl bg-white border border-slate-200/90 shadow-2xs space-y-3">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-900">
                        {redactText(answer.title)}
                      </div>
                      {answer.periodLabel ? (
                        <div className="text-[10px] text-slate-500">{answer.periodLabel}</div>
                      ) : null}
                    </div>
                    <span
                      className={`shrink-0 px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                        source === "ai"
                          ? "bg-violet-50 text-violet-700 border-violet-200"
                          : "bg-emerald-50 text-emerald-700 border-emerald-200"
                      }`}
                    >
                      {source === "ai" ? "Free AI" : "Instant"}
                    </span>
                  </div>

                  {aiNotice ? (
                    <div className="px-2.5 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-[11px] text-amber-800">
                      {aiNotice}
                    </div>
                  ) : null}

                  <p className="text-xs text-slate-700 leading-relaxed whitespace-pre-line">
                    {redactText(answer.summary)}
                  </p>

                  {/* Key Stats */}
                  {answer.stats.length > 0 ? (
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      {answer.stats.map((s) => (
                        <div
                          key={s.label}
                          className="p-2 rounded-xl bg-slate-50 border border-slate-200/80"
                        >
                          <div className="text-[10px] text-slate-500 truncate">{s.label}</div>
                          <div
                            className={`text-xs font-mono font-bold mt-0.5 ${
                              s.tone === "good"
                                ? "text-emerald-700"
                                : s.tone === "bad"
                                  ? "text-rose-600"
                                  : "text-slate-900"
                            }`}
                          >
                            {formatStatValue(s)}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : null}

                  {/* Breakdown / Comparison Rows */}
                  {answer.rows.length > 0 ? (
                    <div className="space-y-1.5 pt-1 border-t border-slate-100">
                      {answer.rowsTitle ? (
                        <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                          {answer.rowsTitle}
                        </div>
                      ) : null}
                      <div className="space-y-1.5">
                        {answer.rows.slice(0, 6).map((r) => {
                          const barPct = maxRow > 0 ? Math.min(100, Math.round((Math.abs(r.amount) / maxRow) * 100)) : 0;
                          return (
                            <div key={`${r.label}-${r.sublabel ?? ""}`} className="space-y-0.5 text-[11px]">
                              <div className="flex items-center justify-between gap-2">
                                <span className="text-slate-800 font-medium truncate">
                                  {redactText(r.label)}
                                  {r.sublabel ? (
                                    <span className="text-slate-400 font-normal ml-1.5">
                                      {redactText(r.sublabel)}
                                    </span>
                                  ) : null}
                                </span>
                                <span className="font-mono font-semibold text-slate-900 shrink-0 inline-flex items-center gap-1.5">
                                  {typeof r.delta === "number" ? (
                                    <span
                                      className={`text-[10px] px-1.5 py-0.2 rounded ${
                                        answer.intent === "budget_status" || answer.intent === "cashflow_forecast"
                                          ? r.delta >= 0
                                            ? "bg-emerald-50 text-emerald-700"
                                            : "bg-rose-50 text-rose-600"
                                          : r.delta > 0
                                            ? "bg-rose-50 text-rose-600"
                                            : "bg-emerald-50 text-emerald-700"
                                      }`}
                                    >
                                      {formatMoney(r.delta, { signed: true, decimals: 0 })}
                                    </span>
                                  ) : null}
                                  <span>{formatMoney(r.amount)}</span>
                                </span>
                              </div>
                              {barPct > 0 ? (
                                <div className="h-1 rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-emerald-500/75"
                                    style={{ width: `${barPct}%` }}
                                  />
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  ) : null}

                  {/* Matching Transactions Preview */}
                  {answer.transactions.length > 0 ? (
                    <div className="space-y-1 pt-1 border-t border-slate-100">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                        Matching transactions
                      </div>
                      <div className="divide-y divide-slate-100">
                        {answer.transactions.slice(0, 5).map((tx) => (
                          <button
                            key={tx.id}
                            type="button"
                            onClick={() => {
                              onJumpTransactions({ openTxId: tx.id, scope: "all" });
                              onClose();
                            }}
                            className="w-full py-1.5 flex items-center justify-between gap-2 text-left text-[11px] hover:bg-slate-50 rounded px-1 -mx-1 cursor-pointer transition-colors"
                          >
                            <div className="min-w-0">
                              <div className="text-slate-800 font-medium truncate">{tx.name}</div>
                              <div className="text-[10px] text-slate-400 truncate">
                                {formatShortDate(tx.date)} • {tx.accountName} • {tx.category}
                              </div>
                            </div>
                            <span
                              className={`font-mono font-semibold shrink-0 ${
                                tx.amount < 0 ? "text-emerald-600" : "text-slate-800"
                              }`}
                            >
                              {tx.amount < 0
                                ? `+${formatMoney(Math.abs(tx.amount))}`
                                : tx.amount > 0
                                  ? `-${formatMoney(tx.amount)}`
                                  : formatMoney(0)}
                            </span>
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {/* Primary Action Buttons */}
                  {(answer.jump || answer.openWhatIfAmount || (source === "local" && answer.handled && answer.intent !== "afford")) ? (
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {answer.jump ? (
                        <button
                          type="button"
                          onClick={() => {
                            onJumpTransactions({
                              search: answer.jump?.search,
                              category: answer.jump?.category,
                              dateFrom: answer.jump?.dateFrom,
                              dateTo: answer.jump?.dateTo,
                              scope: "all",
                            });
                            onClose();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-[11px] font-medium text-slate-800 cursor-pointer"
                        >
                          <span>View in Transactions</span>
                          <ArrowUpRight className="w-3 h-3" />
                        </button>
                      ) : null}

                      {answer.openWhatIfAmount ? (
                        <button
                          type="button"
                          onClick={() => {
                            onOpenWhatIf(answer.openWhatIfAmount);
                            onClose();
                          }}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-violet-600 hover:bg-violet-700 text-[11px] font-semibold text-white cursor-pointer"
                        >
                          <Calculator className="w-3 h-3" />
                          <span>
                            Open full What-If check ({formatMoney(answer.openWhatIfAmount, { decimals: 0 })})
                          </span>
                        </button>
                      ) : null}

                      {source === "local" && answer.handled && answer.intent !== "afford" ? (
                        <button
                          type="button"
                          onClick={() => void submitQuestion(turn.question, { forceAi: true })}
                          disabled={Boolean(loadingQuestion)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-[10px] text-violet-700 hover:bg-violet-50 cursor-pointer ml-auto disabled:opacity-50"
                        >
                          <Wand2 className="w-3 h-3" />
                          Ask AI to explain more
                        </button>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Follow-up suggestions */}
                  {answer.followUps.length > 0 ? (
                    <div className="flex flex-wrap gap-1 pt-1">
                      {answer.followUps.slice(0, 3).map((fu) => (
                        <button
                          key={fu}
                          type="button"
                          onClick={() => void submitQuestion(fu)}
                          disabled={Boolean(loadingQuestion)}
                          className="px-2 py-0.5 rounded-full bg-slate-50 hover:bg-emerald-50 hover:text-emerald-700 border border-slate-200 text-[10px] text-slate-600 cursor-pointer transition-colors disabled:opacity-50"
                        >
                          {fu}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              </div>
            );
          })}

          {loadingQuestion ? (
            <div className="space-y-2">
              <div className="flex justify-end">
                <div className="max-w-[85%] px-3.5 py-2 rounded-2xl rounded-br-sm bg-slate-900 text-white text-xs">
                  {redactText(loadingQuestion)}
                </div>
              </div>
              <div className="p-3.5 rounded-2xl bg-white border border-slate-200/90 inline-flex items-center gap-2 text-xs text-slate-600">
                <Loader2 className="w-3.5 h-3.5 animate-spin text-violet-600" />
                <span>Checking your numbers with free AI…</span>
              </div>
            </div>
          ) : null}

          {errorMsg ? (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700">
              {errorMsg}
            </div>
          ) : null}

          <div ref={endRef} />
        </div>

        {/* Bottom Input Bar */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void submitQuestion(draft);
          }}
          className="p-3.5 border-t border-slate-200 bg-white pb-[calc(0.875rem+env(safe-area-inset-bottom))]"
        >
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl border border-slate-200 bg-slate-50 focus-within:bg-white focus-within:border-emerald-400 focus-within:ring-2 focus-within:ring-emerald-500/15 transition-all">
            <input
              ref={inputRef}
              type="text"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              maxLength={400}
              placeholder="Ask about spending, bills, comparisons, what to cut…"
              className="flex-1 min-w-0 bg-transparent text-xs text-slate-900 placeholder-slate-400 outline-none"
            />
            <button
              type="submit"
              disabled={!draft.trim() || Boolean(loadingQuestion)}
              className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer transition-colors"
            >
              <span>Ask</span>
              <CornerDownLeft className="w-3 h-3" />
            </button>
          </div>
        </form>
      </aside>
    </div>
  );
}
