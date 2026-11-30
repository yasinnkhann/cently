"use client";

import { useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  EyeOff,
  FileSpreadsheet,
  Filter,
  Plus,
  Repeat,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  CATEGORIES,
  CATEGORY_COLORS,
  type AccountRecord,
  type CategoryName,
  type TransactionRecord,
} from "@/types/finance";
import { formatCurrency, formatShortDate } from "@/lib/format";

interface TransactionsViewProps {
  transactions: TransactionRecord[];
  accounts: AccountRecord[];
  selectedMonth: string;
  initialCategoryFilter?: CategoryName | "ALL";
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function TransactionsView({
  transactions,
  accounts,
  selectedMonth,
  initialCategoryFilter = "ALL",
  onRefresh,
  onNotify,
}: TransactionsViewProps) {
  const [search, setSearch] = useState("");
  const [scope, setScope] = useState<"month" | "all">("month");
  const [typeFilter, setTypeFilter] = useState<"all" | "expense" | "income" | "transfer">("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryName | "ALL">(initialCategoryFilter);
  const [accountFilter, setAccountFilter] = useState<string>("ALL");

  // Editing transaction modal/drawer
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null);
  const [editCategory, setEditCategory] = useState<CategoryName>("Other");
  const [editIsTransfer, setEditIsTransfer] = useState(false);
  const [editIsExcluded, setEditIsExcluded] = useState(false);
  const [editNotes, setEditNotes] = useState("");
  const [applyRule, setApplyRule] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);

  // Manual Transaction Modal
  const [addOpen, setAddOpen] = useState(false);
  const [addType, setAddType] = useState<"expense" | "income">("expense");
  const [addDate, setAddDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [addName, setAddName] = useState("");
  const [addAmount, setAddAmount] = useState("");
  const [addCategory, setAddCategory] = useState<CategoryName>("Dining");
  const [addAccountId, setAddAccountId] = useState<string>("");
  const [addNotes, setAddNotes] = useState("");
  const [submittingAdd, setSubmittingAdd] = useState(false);

  // CSV Import Modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvAccountName, setCsvAccountName] = useState("Chase Statement");
  const [csvAccountType, setCsvAccountType] = useState<"depository" | "credit">("credit");
  const [csvInvert, setCsvInvert] = useState<"auto" | "yes" | "no">("auto");
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [importingCsv, setImportingCsv] = useState(false);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return transactions.filter((tx) => {
      if (scope === "month" && !tx.date.startsWith(selectedMonth)) return false;
      if (categoryFilter !== "ALL" && tx.category !== categoryFilter) return false;
      if (accountFilter !== "ALL" && tx.accountId !== accountFilter) return false;
      if (typeFilter === "expense" && (tx.amount <= 0 || tx.isTransfer || tx.isExcluded)) return false;
      if (typeFilter === "income" && (tx.amount >= 0 || tx.isTransfer || tx.isExcluded)) return false;
      if (typeFilter === "transfer" && !tx.isTransfer && !tx.isExcluded) return false;
      if (q) {
        const hay = `${tx.name} ${tx.merchantName ?? ""} ${tx.category} ${tx.accountName} ${tx.notes ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [transactions, scope, selectedMonth, categoryFilter, accountFilter, typeFilter, search]);

  const totals = useMemo(() => {
    let income = 0;
    let spending = 0;
    for (const tx of filtered) {
      if (tx.isTransfer || tx.isExcluded) continue;
      if (tx.amount < 0) income += Math.abs(tx.amount);
      else spending += tx.amount;
    }
    return { income, spending, net: income - spending };
  }, [filtered]);

  const openEditor = (tx: TransactionRecord) => {
    setEditingTx(tx);
    setEditCategory(tx.category);
    setEditIsTransfer(tx.isTransfer);
    setEditIsExcluded(tx.isExcluded);
    setEditNotes(tx.notes ?? "");
    setApplyRule(true);
  };

  const handleSaveEdit = async () => {
    if (!editingTx) return;
    setSavingEdit(true);
    try {
      const res = await fetch(`/api/transactions/${editingTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: editCategory,
          isTransfer: editIsTransfer || editCategory === "Transfer",
          isExcluded: editIsExcluded,
          notes: editNotes,
          applyRuleToMerchant: applyRule,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Update failed");
      setEditingTx(null);
      await onRefresh();
      onNotify(
        applyRule && data.backfilled > 1
          ? `Updated & saved auto-rule across ${data.backfilled} matching transactions`
          : "Transaction updated",
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update transaction", "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteTx = async (id: string) => {
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete");
      setEditingTx(null);
      await onRefresh();
      onNotify("Transaction deleted", "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  const handleAddManual = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmittingAdd(true);
    try {
      const res = await fetch("/api/transactions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: addType,
          date: addDate,
          name: addName,
          amount: Number(addAmount),
          category: addType === "income" ? "Income" : addCategory,
          accountId: addAccountId || undefined,
          notes: addNotes,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Failed to add");
      setAddOpen(false);
      setAddName("");
      setAddAmount("");
      setAddNotes("");
      await onRefresh();
      onNotify("Transaction added", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to add transaction", "error");
    } finally {
      setSubmittingAdd(false);
    }
  };

  const handleImportCsv = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!csvText.trim()) return;
    setImportingCsv(true);
    try {
      const res = await fetch("/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText,
          accountName: csvAccountName,
          accountType: csvAccountType,
          invertSign: csvInvert,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "CSV import failed");
      setCsvOpen(false);
      setCsvText("");
      setCsvFileName("");
      await onRefresh();
      onNotify(
        `Imported ${data.imported} new transactions (${data.duplicates} duplicates skipped)`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "CSV import failed", "error");
    } finally {
      setImportingCsv(false);
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter & Actions Bar */}
      <div className="p-4 rounded-2xl bg-[#111722] border border-slate-800/80 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search merchant, description, category, notes..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-800 focus:border-emerald-500/60 text-xs text-white placeholder-slate-500 outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setCsvOpen(true)}
              className="px-3 py-2 rounded-lg bg-[#192231] hover:bg-[#222e42] border border-slate-700/70 text-xs text-slate-200 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-sky-400" />
              <span>Import CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="px-3 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Manual</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/70">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-[#0a0f18] border border-slate-800 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => setScope("month")}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  scope === "month" ? "bg-slate-800 text-white font-medium" : "text-slate-400 hover:text-white"
                }`}
              >
                Selected Month
              </button>
              <button
                type="button"
                onClick={() => setScope("all")}
                className={`px-2.5 py-1 rounded-md cursor-pointer ${
                  scope === "all" ? "bg-slate-800 text-white font-medium" : "text-slate-400 hover:text-white"
                }`}
              >
                All Time
              </button>
            </div>

            <div className="inline-flex rounded-lg bg-[#0a0f18] border border-slate-800 p-0.5 text-[11px]">
              {(["all", "expense", "income", "transfer"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-2.5 py-1 rounded-md capitalize cursor-pointer ${
                    typeFilter === t ? "bg-slate-800 text-white font-medium" : "text-slate-400 hover:text-white"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="inline-flex items-center gap-1.5 text-[11px]">
              <Filter className="w-3 h-3 text-slate-500" />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as CategoryName | "ALL")}
                className="px-2 py-1 rounded-lg bg-[#0a0f18] border border-slate-800 text-slate-200 outline-none cursor-pointer"
              >
                <option value="ALL">All Categories</option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="px-2 py-1 rounded-lg bg-[#0a0f18] border border-slate-800 text-slate-200 outline-none cursor-pointer max-w-[170px]"
              >
                <option value="ALL">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="text-slate-400">{filtered.length} rows</span>
            <span className="text-emerald-400">+{formatCurrency(totals.income, { decimals: 0 })}</span>
            <span className="text-rose-400">-{formatCurrency(totals.spending, { decimals: 0 })}</span>
          </div>
        </div>
      </div>

      {/* Transaction Table */}
      <div className="rounded-2xl bg-[#111722] border border-slate-800/80 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">
            No transactions match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-800/80 text-[11px] uppercase tracking-wider text-slate-500 bg-[#0d121c]">
                  <th className="py-3 px-4 font-medium">Date</th>
                  <th className="py-3 px-4 font-medium">Merchant / Description</th>
                  <th className="py-3 px-4 font-medium">Category</th>
                  <th className="py-3 px-4 font-medium">Account</th>
                  <th className="py-3 px-4 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60 text-xs">
                {filtered.slice(0, 250).map((tx) => {
                  const isIncome = tx.amount < 0;
                  const dimmed = tx.isTransfer || tx.isExcluded;
                  return (
                    <tr
                      key={tx.id}
                      onClick={() => openEditor(tx)}
                      className={`hover:bg-slate-800/40 transition-colors cursor-pointer ${
                        dimmed ? "opacity-55" : ""
                      }`}
                    >
                      <td className="py-3 px-4 font-mono text-slate-400 whitespace-nowrap">
                        {formatShortDate(tx.date)}
                        {tx.pending ? (
                          <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300">
                            Pending
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 px-4">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                              dimmed
                                ? "bg-slate-800 text-slate-400"
                                : isIncome
                                  ? "bg-emerald-500/15 text-emerald-400"
                                  : "bg-slate-800/90 text-slate-300"
                            }`}
                          >
                            {dimmed ? (
                              <Repeat className="w-3 h-3" />
                            ) : isIncome ? (
                              <ArrowDownLeft className="w-3.5 h-3.5" />
                            ) : (
                              <ArrowUpRight className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <div className="min-w-0">
                            <div className="font-medium text-slate-100 truncate max-w-[260px] sm:max-w-md">
                              {tx.merchantName || tx.name}
                            </div>
                            {tx.merchantName && tx.merchantName !== tx.name ? (
                              <div className="text-[10px] text-slate-500 truncate max-w-[260px] sm:max-w-md">
                                {tx.name}
                              </div>
                            ) : null}
                            {tx.notes ? (
                              <div className="text-[10px] text-sky-400/90 truncate">Note: {tx.notes}</div>
                            ) : null}
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border"
                          style={{
                            backgroundColor: `${CATEGORY_COLORS[tx.category]}18`,
                            borderColor: `${CATEGORY_COLORS[tx.category]}40`,
                            color: CATEGORY_COLORS[tx.category],
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: CATEGORY_COLORS[tx.category] }}
                          />
                          {tx.category}
                        </span>
                        {tx.isExcluded ? (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] text-slate-400">
                            <EyeOff className="w-3 h-3" /> Excluded
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 px-4 text-slate-400 whitespace-nowrap">
                        {tx.accountName}
                        {tx.accountMask ? <span className="text-slate-600 ml-1">••{tx.accountMask}</span> : null}
                      </td>
                      <td
                        className={`py-3 px-4 text-right font-mono font-semibold whitespace-nowrap ${
                          dimmed
                            ? "text-slate-400 line-through decoration-slate-600"
                            : isIncome
                              ? "text-emerald-400"
                              : "text-slate-100"
                        }`}
                      >
                        {isIncome
                          ? `+${formatCurrency(Math.abs(tx.amount))}`
                          : `-${formatCurrency(tx.amount)}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {filtered.length > 250 ? (
              <div className="py-2.5 text-center text-[11px] text-slate-500 border-t border-slate-800/70">
                Showing first 250 of {filtered.length} matching transactions. Use search or filters to narrow down.
              </div>
            ) : null}
          </div>
        )}
      </div>

      {/* Edit Transaction Modal */}
      {editingTx ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setEditingTx(null)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#111722] border border-slate-700/80 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-white">
                  {editingTx.merchantName || editingTx.name}
                </h3>
                <p className="text-[11px] text-slate-400 font-mono mt-0.5">
                  {editingTx.date} • {editingTx.accountName} •{" "}
                  {editingTx.amount < 0
                    ? `+${formatCurrency(Math.abs(editingTx.amount))}`
                    : `-${formatCurrency(editingTx.amount)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="p-1 rounded-lg text-slate-400 hover:bg-slate-800 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div>
                <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                  Category
                </label>
                <select
                  value={editCategory}
                  onChange={(e) => {
                    const next = e.target.value as CategoryName;
                    setEditCategory(next);
                    if (next === "Transfer") setEditIsTransfer(true);
                    else setEditIsTransfer(false);
                  }}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                >
                  {CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>

              <label className="flex items-center gap-2.5 p-2.5 rounded-lg bg-[#0c121d] border border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={applyRule}
                  onChange={(e) => setApplyRule(e.target.checked)}
                  className="accent-emerald-500"
                />
                <div>
                  <div className="text-slate-200 font-medium inline-flex items-center gap-1">
                    <Sparkles className="w-3 h-3 text-emerald-400" />
                    Always categorize &quot;{editingTx.normalizedMerchant}&quot; as {editCategory}
                  </div>
                  <div className="text-[10px] text-slate-500">
                    Saves a rule and updates all past &amp; future syncs for this merchant.
                  </div>
                </div>
              </label>

              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editIsTransfer}
                    onChange={(e) => setEditIsTransfer(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  Internal Transfer (ignore in Cash Flow)
                </label>
                <label className="flex items-center gap-2 text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editIsExcluded}
                    onChange={(e) => setEditIsExcluded(e.target.checked)}
                    className="accent-rose-500"
                  />
                  Exclude
                </label>
              </div>

              <div>
                <label className="block text-[11px] uppercase tracking-wider text-slate-400 mb-1">
                  Personal Note
                </label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional memo..."
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white placeholder-slate-500 outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-800">
              {editingTx.source !== "plaid" ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteTx(editingTx.id)}
                  className="px-2.5 py-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15 text-xs inline-flex items-center gap-1 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Delete
                </button>
              ) : (
                <span className="text-[10px] text-slate-500">Synced via Plaid</span>
              )}

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingTx(null)}
                  className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEdit()}
                  disabled={savingEdit}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold text-xs inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  {savingEdit ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {/* Add Manual Transaction Modal */}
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
              <h3 className="text-sm font-semibold text-white">Add Manual Transaction</h3>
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
                onClick={() => setAddType("expense")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addType === "expense" ? "bg-rose-500/20 text-rose-300 border border-rose-500/40" : "text-slate-400"
                }`}
              >
                Expense (-)
              </button>
              <button
                type="button"
                onClick={() => setAddType("income")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addType === "income" ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40" : "text-slate-400"
                }`}
              >
                Income (+)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={addDate}
                  onChange={(e) => setAddDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Amount ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={addAmount}
                  onChange={(e) => setAddAmount(e.target.value)}
                  placeholder="45.00"
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Merchant / Description</label>
              <input
                type="text"
                required
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={addType === "income" ? "Freelance Payment" : "Trader Joe's"}
                className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              {addType === "expense" ? (
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Category</label>
                  <select
                    value={addCategory}
                    onChange={(e) => setAddCategory(e.target.value as CategoryName)}
                    className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                  >
                    {CATEGORIES.filter((c) => c !== "Income").map((c) => (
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

              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Account</label>
                <select
                  value={addAccountId}
                  onChange={(e) => setAddAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                >
                  <option value="">Cash / Manual Default</option>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Note (optional)</label>
              <input
                type="text"
                value={addNotes}
                onChange={(e) => setAddNotes(e.target.value)}
                placeholder="Split with friend..."
                className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
              />
            </div>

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
                disabled={submittingAdd}
                className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-[#07110d] font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingAdd ? "Adding..." : "Add Transaction"}
              </button>
            </div>
          </form>
        </div>
      ) : null}

      {/* CSV Import Modal */}
      {csvOpen ? (
        <div
          className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setCsvOpen(false)}
        >
          <form
            onSubmit={handleImportCsv}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-[#111722] border border-slate-700/80 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-sky-400" />
                <h3 className="text-sm font-semibold text-white">Import Bank / Card CSV Statement</h3>
              </div>
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="p-1 rounded text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-slate-400">
              Works with Chase, Amex, Apple Card, Bank of America, Capital One, and Discover CSV exports. Re-importing the same CSV safely skips duplicates.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-400 mb-1">Account Name</label>
                <input
                  type="text"
                  required
                  value={csvAccountName}
                  onChange={(e) => setCsvAccountName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-400 mb-1">Account Type</label>
                <select
                  value={csvAccountType}
                  onChange={(e) => setCsvAccountType(e.target.value as "depository" | "credit")}
                  className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
                >
                  <option value="credit">Credit Card</option>
                  <option value="depository">Checking / Savings</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Choose CSV File</label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  setCsvFileName(file.name);
                  void file.text().then((txt) => setCsvText(txt));
                }}
                className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-dashed border-slate-700 text-slate-300 file:mr-3 file:px-2.5 file:py-1 file:rounded file:border-0 file:bg-slate-800 file:text-slate-200 cursor-pointer"
              />
              {csvFileName ? (
                <p className="text-[11px] text-emerald-400 mt-1">
                  Loaded {csvFileName} ({csvText.split("\n").length} lines)
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Amount Sign Detection</label>
              <select
                value={csvInvert}
                onChange={(e) => setCsvInvert(e.target.value as "auto" | "yes" | "no")}
                className="w-full px-3 py-2 rounded-lg bg-[#0a0f18] border border-slate-700 text-white outline-none"
              >
                <option value="auto">Auto-detect (Recommended — handles Chase, Amex, BoA, Apple Card)</option>
                <option value="yes">Negative numbers are expenses (Chase / BoA checking style)</option>
                <option value="no">Positive numbers are expenses (Amex / Apple Card style)</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-800 text-slate-200 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importingCsv || !csvText.trim()}
                className="px-4 py-2 rounded-lg bg-sky-500 hover:bg-sky-400 text-[#07111a] font-semibold cursor-pointer disabled:opacity-50"
              >
                {importingCsv ? "Importing..." : "Import Transactions"}
              </button>
            </div>
          </form>
        </div>
      ) : null}
    </div>
  );
}
