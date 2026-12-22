"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Calendar,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  EyeOff,
  FileSpreadsheet,
  Filter,
  GitFork,
  Hash,
  Plus,
  Repeat,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tag,
  Trash2,
  Users,
  X,
} from "lucide-react";
import {
  CATEGORIES,
  getCategoryColor,
  type AccountRecord,
  type CategoryName,
  type CategoryRule,
  type CustomCategoryRecord,
  type SharedIouRecord,
  type TagSummaryRecord,
  type TransactionRecord,
} from "@/types/finance";
import {
  escapeCsvCell,
  cleanTransactionDisplay,
  formatAccountDisplayName,
  formatAccountMaskSuffix,
  formatShortDate,
  getLocalIsoDate,
} from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { filterTransactions, getDatePresetRange } from "@/lib/transactionFilters";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import ModalOverlay from "@/components/ModalOverlay";
import { getEffectiveExpenseAmount } from "@/lib/analyticsCore";
import {
  findMatchingTransactionsForMerchantKey,
  findMatchingTransactionsForRule,
} from "@/lib/rulePreview";
import { computeReviewQueue, type ReviewItem } from "@/lib/refundMatcher";

interface TransactionsViewProps {
  transactions: TransactionRecord[];
  accounts: AccountRecord[];
  rules: CategoryRule[];
  allCategories: CategoryName[];
  customCategories: CustomCategoryRecord[];
  tagSummaries: TagSummaryRecord[];
  sharedIous?: SharedIouRecord[];
  selectedMonth: string;
  initialCategoryFilter?: CategoryName | "ALL";
  initialAccountFilter?: string | "ALL";
  initialTagFilter?: string | "ALL";
  initialSearchFilter?: string;
  initialScope?: "month" | "all";
  initialDateFrom?: string;
  initialDateTo?: string;
  initialEditTxId?: string | null;
  initialReviewOpen?: boolean;
  jumpSeq?: number;
  onConsumeInitialEditTx?: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

const CUSTOM_COLOR_SWATCHES = [
  "#14b8a6",
  "#10b981",
  "#38bdf8",
  "#6366f1",
  "#8b5cf6",
  "#ec4899",
  "#f43f5e",
  "#f97316",
  "#eab308",
  "#84cc16",
];

function csvEscape(value: string): string {
  return escapeCsvCell(value);
}

export default function TransactionsView({
  transactions,
  accounts,
  rules,
  allCategories,
  customCategories,
  tagSummaries,
  sharedIous = [],
  selectedMonth,
  initialCategoryFilter = "ALL",
  initialAccountFilter = "ALL",
  initialTagFilter = "ALL",
  initialSearchFilter = "",
  initialScope,
  initialDateFrom = "",
  initialDateTo = "",
  initialEditTxId = null,
  initialReviewOpen = false,
  jumpSeq = 0,
  onConsumeInitialEditTx,
  onRefresh,
  onNotify,
}: TransactionsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const confirm = useConfirm();
  const tableTopRef = useRef<HTMLDivElement | null>(null);
  const [search, setSearch] = useState(initialSearchFilter);
  const [scope, setScope] = useState<"month" | "all">(
    initialScope ?? (initialTagFilter !== "ALL" ? "all" : "month")
  );
  const [reviewOpen, setReviewOpen] = useState(initialReviewOpen);
  const [reviewShowAll, setReviewShowAll] = useState(false);
  const [reviewCatDraft, setReviewCatDraft] = useState<Record<string, CategoryName>>({});
  const [reviewSavingId, setReviewSavingId] = useState<string | null>(null);
  const [typeFilter, setTypeFilter] = useState<"all" | "expense" | "income" | "transfer">("all");
  const [categoryFilter, setCategoryFilter] = useState<CategoryName | "ALL">(initialCategoryFilter);
  const [accountFilter, setAccountFilter] = useState<string>(initialAccountFilter);
  const [tagFilter, setTagFilter] = useState<string>(initialTagFilter);
  const [dateFrom, setDateFrom] = useState(initialDateFrom);
  const [dateTo, setDateTo] = useState(initialDateTo);
  const [minAmount, setMinAmount] = useState("");
  const [maxAmount, setMaxAmount] = useState("");
  const [rangeFiltersOpen, setRangeFiltersOpen] = useState(
    Boolean(initialDateFrom || initialDateTo)
  );
  const [page, setPage] = useState(1);
  const pageSize = 50;

  // Bulk select & edit state
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [bulkCategory, setBulkCategory] = useState<CategoryName>("");
  const [bulkTagInput, setBulkTagInput] = useState("");
  const [applyingBulk, setApplyingBulk] = useState(false);

  // Editing transaction modal
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null);
  const [editCategory, setEditCategory] = useState<CategoryName>("Other");
  const [editOffsetCategory, setEditOffsetCategory] = useState<string>("");
  const [editTags, setEditTags] = useState<string[]>([]);
  const [editTagDraft, setEditTagDraft] = useState("");
  const [editIsTransfer, setEditIsTransfer] = useState(false);
  const [editIsExcluded, setEditIsExcluded] = useState(false);
  const [editNotes, setEditNotes] = useState("");
  const [applyRule, setApplyRule] = useState(true);
  const [savingEdit, setSavingEdit] = useState(false);
  const [markingRecurring, setMarkingRecurring] = useState(false);

  // Split transaction editor & Shared IOU ("Owed to Me") inside Edit Modal
  const [splitMode, setSplitMode] = useState(false);
  const [splitLines, setSplitLines] = useState<Array<{ category: CategoryName; amount: string; notes: string }>>([]);
  const [editIouOwed, setEditIouOwed] = useState("");
  const [editIouPerson, setEditIouPerson] = useState("");
  const [iousExpanded, setIousExpanded] = useState(false);
  const [iouShowSettled, setIouShowSettled] = useState(false);
  const [settlingIouId, setSettlingIouId] = useState<string | null>(null);

  // Manual Transaction Modal
  const [addOpen, setAddOpen] = useState(false);
  const [addType, setAddType] = useState<"expense" | "income">("expense");
  const [addDate, setAddDate] = useState(() => getLocalIsoDate());
  const [addName, setAddName] = useState("");
  const [addAmount, setAddAmount] = useState("");
  const [addCategory, setAddCategory] = useState<CategoryName>("Dining");
  const [addAccountId, setAddAccountId] = useState<string>("");
  const [addNotes, setAddNotes] = useState("");
  const [submittingAdd, setSubmittingAdd] = useState(false);
  const [recategorizing, setRecategorizing] = useState(false);

  // CSV Import Modal
  const [csvOpen, setCsvOpen] = useState(false);
  const [csvAccountName, setCsvAccountName] = useState("Chase Statement");
  const [csvAccountType, setCsvAccountType] = useState<"depository" | "credit">("credit");
  const [csvInvert, setCsvInvert] = useState<"auto" | "yes" | "no">("auto");
  const [csvText, setCsvText] = useState("");
  const [csvFileName, setCsvFileName] = useState("");
  const [importingCsv, setImportingCsv] = useState(false);

  // Custom Categories Modal
  const [catManagerOpen, setCatManagerOpen] = useState(false);
  const [newCatName, setNewCatName] = useState("");
  const [newCatColor, setNewCatColor] = useState(CUSTOM_COLOR_SWATCHES[0]);
  const [savingCat, setSavingCat] = useState(false);

  // Rules Manager Modal
  const [rulesManagerOpen, setRulesManagerOpen] = useState(false);
  const [newRulePattern, setNewRulePattern] = useState("");
  const [newRuleCategory, setNewRuleCategory] = useState<CategoryName>("Dining");
  const [savingRule, setSavingRule] = useState(false);

  const parsedMinAmount = useMemo(() => {
    if (minAmount.trim() === "") return null;
    const n = Number(minAmount);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [minAmount]);

  const parsedMaxAmount = useMemo(() => {
    if (maxAmount.trim() === "") return null;
    const n = Number(maxAmount);
    return Number.isFinite(n) && n >= 0 ? n : null;
  }, [maxAmount]);

  const activeRangeCount =
    (dateFrom.trim() ? 1 : 0) +
    (dateTo.trim() ? 1 : 0) +
    (parsedMinAmount !== null ? 1 : 0) +
    (parsedMaxAmount !== null ? 1 : 0);

  const filtered = useMemo(
    () =>
      filterTransactions(transactions, {
        scope,
        selectedMonth,
        dateFrom,
        dateTo,
        minAmount: parsedMinAmount,
        maxAmount: parsedMaxAmount,
        categoryFilter,
        accountFilter,
        tagFilter,
        typeFilter,
        search,
      }),
    [
      transactions,
      scope,
      selectedMonth,
      dateFrom,
      dateTo,
      parsedMinAmount,
      parsedMaxAmount,
      categoryFilter,
      accountFilter,
      tagFilter,
      typeFilter,
      search,
    ]
  );

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedRows = useMemo(
    () => filtered.slice((safePage - 1) * pageSize, safePage * pageSize),
    [filtered, safePage]
  );

  useEffect(() => {
    setPage(1);
    setSelectedIds(new Set());
  }, [
    scope,
    selectedMonth,
    dateFrom,
    dateTo,
    parsedMinAmount,
    parsedMaxAmount,
    categoryFilter,
    accountFilter,
    tagFilter,
    typeFilter,
    search,
  ]);

  const totals = useMemo(() => {
    let income = 0;
    let spending = 0;
    for (const tx of filtered) {
      if (tx.isTransfer || tx.isExcluded) continue;
      if (tx.amount < 0) {
        if (tx.offsetCategory) spending -= Math.abs(tx.amount);
        else income += Math.abs(tx.amount);
      } else {
        spending += getEffectiveExpenseAmount(tx);
      }
    }
    spending = Math.max(0, spending);
    return { income, spending, net: income - spending };
  }, [filtered]);

  const toggleSelectRow = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleSelectPage = () => {
    const pageIds = pagedRows.map((t) => t.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allSelected) {
        for (const id of pageIds) next.delete(id);
      } else {
        for (const id of pageIds) next.add(id);
      }
      return next;
    });
  };

  const handleBulkAction = async (payload: {
    category?: string;
    addTag?: string;
    isExcluded?: boolean;
    isTransfer?: boolean;
  }) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0) return;
    setApplyingBulk(true);
    try {
      await fetchJson("/api/transactions/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ids, ...payload }),
        fallbackError: "Bulk update failed",
      });
      setSelectedIds(new Set());
      setBulkCategory("");
      setBulkTagInput("");
      await onRefresh();
      onNotify(`Updated ${ids.length} transaction${ids.length === 1 ? "" : "s"}`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Bulk update failed", "error");
    } finally {
      setApplyingBulk(false);
    }
  };

  const openEditor = (tx: TransactionRecord) => {
    setEditingTx(tx);
    setEditCategory(tx.category);
    setEditOffsetCategory(tx.offsetCategory ?? "");
    setEditTags(tx.tags ?? []);
    setEditTagDraft("");
    setEditIsTransfer(tx.isTransfer);
    setEditIsExcluded(tx.isExcluded);
    setEditNotes(tx.notes ?? "");
    setEditIouOwed(tx.iou && tx.iou.owedAmount > 0 ? String(tx.iou.owedAmount) : "");
    setEditIouPerson(tx.iou?.personName ?? "");
    setApplyRule(true);

    if (tx.splits && tx.splits.length >= 2) {
      setSplitMode(true);
      setSplitLines(
        tx.splits.map((s) => ({
          category: s.category,
          amount: String(s.amount),
          notes: s.notes ?? "",
        }))
      );
    } else {
      setSplitMode(false);
      const half = Number((Math.abs(tx.amount) / 2).toFixed(2));
      const rest = Number((Math.abs(tx.amount) - half).toFixed(2));
      setSplitLines([
        { category: tx.category === "Income" || tx.category === "Transfer" ? "Shopping" : tx.category, amount: String(half), notes: "" },
        { category: "Personal", amount: String(rest), notes: "" },
      ]);
    }
  };

  const splitSum = useMemo(
    () => splitLines.reduce((s, l) => s + (Number(l.amount) || 0), 0),
    [splitLines]
  );

  const editMerchantMatchPreview = useMemo(
    () =>
      editingTx
        ? findMatchingTransactionsForMerchantKey(transactions, editingTx.normalizedMerchant, 3)
        : null,
    [editingTx, transactions]
  );

  const newRulePreview = useMemo(
    () =>
      rulesManagerOpen && newRulePattern.trim().length >= 2
        ? findMatchingTransactionsForRule(transactions, newRulePattern, 4)
        : null,
    [rulesManagerOpen, newRulePattern, transactions]
  );

  const reviewItems = useMemo(() => computeReviewQueue(transactions), [transactions]);

  const handleResolveReview = async (
    item: ReviewItem,
    payload: {
      category: CategoryName;
      offsetCategory?: CategoryName | null;
      isTransfer?: boolean;
      applyRuleToMerchant?: boolean;
    },
    successMsg: string
  ) => {
    setReviewSavingId(item.id);
    try {
      const body = await fetchJson<{ backfilled?: number }>(`/api/transactions/${item.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
        fallbackError: "Failed to update transaction",
      });
      await onRefresh();
      onNotify(
        payload.applyRuleToMerchant && (body.backfilled ?? 0) > 1
          ? `${successMsg} (rule applied across ${body.backfilled} matching rows)`
          : successMsg,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not update item", "error");
    } finally {
      setReviewSavingId(null);
    }
  };

  useEffect(() => {
    if (!initialEditTxId) return;
    const target = transactions.find((t) => t.id === initialEditTxId);
    if (target) {
      openEditor(target);
      onConsumeInitialEditTx?.();
    }
  }, [initialEditTxId, transactions, onConsumeInitialEditTx]);

  const handleSaveEdit = async () => {
    if (!editingTx) return;
    const txAbs = Math.abs(editingTx.amount);

    if (splitMode) {
      if (splitLines.length < 2) {
        onNotify("Add at least 2 split lines or disable split mode.", "error");
        return;
      }
      const hasInvalidLine = splitLines.some((l) => {
        const amt = Number(l.amount);
        return !Number.isFinite(amt) || amt <= 0;
      });
      if (hasInvalidLine) {
        onNotify("Every split line must have a positive amount.", "error");
        return;
      }
      if (Math.abs(splitSum - txAbs) > 0.02) {
        onNotify(
          `Split amounts must sum to ${formatCurrency(txAbs)} (currently ${formatCurrency(splitSum)}).`,
          "error"
        );
        return;
      }
    }

    // Validate Shared IOU before committing any transaction or split mutations
    const parsedOwed = Number(editIouOwed);
    const allowIou =
      editingTx.amount > 0 && !(editIsTransfer || editCategory === "Transfer") && !editIsExcluded;
    const hasIouToSave = allowIou && editIouOwed.trim() !== "" && Number.isFinite(parsedOwed) && parsedOwed > 0;
    if (allowIou && editIouOwed.trim() !== "" && (!Number.isFinite(parsedOwed) || parsedOwed < 0)) {
      onNotify("Owed back amount must be a valid non-negative number.", "error");
      return;
    }
    if (hasIouToSave && parsedOwed > editingTx.amount + 0.01) {
      onNotify(
        `Owed back amount cannot exceed transaction total (${formatCurrency(editingTx.amount)})`,
        "error"
      );
      return;
    }

    setSavingEdit(true);
    let anyCommitted = false;
    try {
      const finalTags = Array.from(
        new Set([
          ...editTags,
          ...editTagDraft
            .split(",")
            .map((t) => t.replace(/^#/, "").trim().toLowerCase())
            .filter(Boolean),
        ])
      );

      const res = await fetch(`/api/transactions/${editingTx.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          category: editCategory,
          offsetCategory: editingTx.amount < 0 ? editOffsetCategory || null : null,
          tags: finalTags,
          isTransfer: editIsTransfer || editCategory === "Transfer",
          isExcluded: editIsExcluded,
          notes: editNotes,
          applyRuleToMerchant: !splitMode && applyRule,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Update failed");
      anyCommitted = true;

      // Persist or clear splits
      if (splitMode) {
        const splitRes = await fetch(`/api/transactions/${editingTx.id}/splits`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            splits: splitLines.map((l) => ({
              category: l.category,
              amount: Number(l.amount),
              notes: l.notes.trim() || null,
            })),
          }),
        });
        const splitBody = await splitRes.json().catch(() => ({}));
        if (!splitRes.ok) throw new Error(splitBody.error || "Failed to save splits");
      } else if (editingTx.splits && editingTx.splits.length > 0) {
        const delSplitRes = await fetch(`/api/transactions/${editingTx.id}/splits`, { method: "DELETE" });
        const delSplitBody = await delSplitRes.json().catch(() => ({}));
        if (!delSplitRes.ok) throw new Error(delSplitBody.error || "Failed to clear splits");
      }

      // Persist or clear Shared IOU ("Owed Back")
      if (hasIouToSave) {
        const iouRes = await fetch("/api/ious", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            transactionId: editingTx.id,
            owedAmount: Number(parsedOwed.toFixed(2)),
            personName: editIouPerson.trim() || null,
          }),
        });
        const iouBody = await iouRes.json().catch(() => ({}));
        if (!iouRes.ok) throw new Error(iouBody.error || "Failed to save Shared IOU");
      } else if (editingTx.iou) {
        const delIouRes = await fetch(`/api/ious?transactionId=${encodeURIComponent(editingTx.id)}`, {
          method: "DELETE",
        });
        const delIouBody = await delIouRes.json().catch(() => ({}));
        if (!delIouRes.ok) throw new Error(delIouBody.error || "Failed to remove Shared IOU");
      }

      setEditingTx(null);
      await onRefresh();
      onNotify(
        splitMode
          ? `Saved ${splitLines.length}-way split transaction`
          : applyRule && data.backfilled > 1
            ? `Updated & saved auto-rule across ${data.backfilled} matching transactions`
            : "Transaction updated",
        "success"
      );
    } catch (err) {
      if (anyCommitted) {
        await onRefresh().catch(() => {});
      }
      onNotify(err instanceof Error ? err.message : "Could not update transaction", "error");
    } finally {
      setSavingEdit(false);
    }
  };

  const handleMarkAsRecurring = async () => {
    if (!editingTx) return;
    setMarkingRecurring(true);
    try {
      const [y, m, d] = editingTx.date.split("-").map(Number);
      const nextDt = new Date(Date.UTC(y, m, 1));
      const maxD = new Date(Date.UTC(nextDt.getUTCFullYear(), nextDt.getUTCMonth() + 1, 0)).getUTCDate();
      const nextDueDate = `${nextDt.getUTCFullYear()}-${String(nextDt.getUTCMonth() + 1).padStart(2, "0")}-${String(
        Math.min(d || 1, maxD)
      ).padStart(2, "0")}`;

      await fetchJson("/api/recurring/manual", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: editingTx.merchantName || editingTx.name,
          amount: Math.abs(editingTx.amount),
          direction: editingTx.amount < 0 ? "income" : "expense",
          cadence: "monthly",
          nextDueDate,
          category: editCategory,
          accountName: editingTx.accountName,
        }),
        fallbackError: "Could not track as recurring",
      });
      setEditingTx(null);
      await onRefresh();
      onNotify(`Added "${editingTx.merchantName || editingTx.name}" to Recurring & Bill Calendar`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not add recurring bill", "error");
    } finally {
      setMarkingRecurring(false);
    }
  };

  // Sync jump filters even when TransactionsView is already mounted
  useEffect(() => {
    if (jumpSeq === 0) return;
    setSearch(initialSearchFilter);
    setCategoryFilter(initialCategoryFilter);
    setAccountFilter(initialAccountFilter);
    setTagFilter(initialTagFilter);
    setDateFrom(initialDateFrom);
    setDateTo(initialDateTo);
    setScope(initialScope ?? (initialTagFilter !== "ALL" ? "all" : "month"));
    setRangeFiltersOpen(Boolean(initialDateFrom || initialDateTo));
    setReviewOpen(initialReviewOpen);
    setPage(1);
  }, [
    jumpSeq,
    initialSearchFilter,
    initialCategoryFilter,
    initialAccountFilter,
    initialTagFilter,
    initialDateFrom,
    initialDateTo,
    initialScope,
    initialReviewOpen,
  ]);

  // Precompute rule match counts once per rules/transactions change (avoids O(rules * tx) on every keystroke)
  const ruleMatchCounts = useMemo(() => {
    if (!rulesManagerOpen) return new Map<string, number>();
    const counts = new Map<string, number>();
    for (const rule of rules) {
      counts.set(rule.id, findMatchingTransactionsForRule(transactions, rule.pattern, 0).totalMatches);
    }
    return counts;
  }, [rulesManagerOpen, rules, transactions]);

  const handleDeleteTx = async (id: string) => {
    const ok = await confirm({
      title: "Delete transaction",
      message: "Delete this transaction? This cannot be undone.",
      confirmLabel: "Delete",
    });
    if (!ok) {
      return;
    }
    try {
      const res = await fetch(`/api/transactions/${id}`, { method: "DELETE" });
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(body.error || "Failed to delete");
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
      await fetchJson("/api/transactions", {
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
        fallbackError: "Failed to add",
      });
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
      const data = await fetchJson<{ imported?: number; duplicates?: number }>("/api/import/csv", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          csvText,
          accountName: csvAccountName,
          accountType: csvAccountType,
          invertSign: csvInvert,
        }),
        fallbackError: "CSV import failed",
      });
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

  const handleRecategorize = async () => {
    setRecategorizing(true);
    try {
      const data = await fetchJson<{ updated?: number }>("/api/transactions/recategorize", {
        method: "POST",
        fallbackError: "Re-categorization failed",
      });
      await onRefresh();
      const updatedCount = data.updated ?? 0;
      onNotify(
        updatedCount > 0
          ? `Updated ${updatedCount} auto-categorized transaction${updatedCount === 1 ? "" : "s"}`
          : "All transactions are already up to date",
        updatedCount > 0 ? "success" : "info"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Re-categorization failed", "error");
    } finally {
      setRecategorizing(false);
    }
  };

  const handleExportCsv = () => {
    if (filtered.length === 0) {
      onNotify("No transactions to export with current filters.", "info");
      return;
    }
    const headers = ["Date", "Merchant", "Description", "Category", "Account", "Amount", "Transfer", "Excluded", "Notes"];
    const lines = [
      headers.join(","),
      ...filtered.map((tx) =>
        [
          tx.date,
          csvEscape(tx.merchantName || tx.name),
          csvEscape(tx.name),
          csvEscape(tx.splits && tx.splits.length > 0 ? tx.splits.map((s) => `${s.category}:$${s.amount}`).join("; ") : tx.category),
          csvEscape(tx.accountName),
          (-tx.amount).toFixed(2), // Standard accounting sign: negative = expense, positive = income
          tx.isTransfer ? "Yes" : "No",
          tx.isExcluded ? "Yes" : "No",
          csvEscape(tx.notes ?? ""),
        ].join(",")
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download =
      dateFrom || dateTo
        ? `cently-transactions-${dateFrom || "start"}-to-${dateTo || "end"}.csv`
        : `cently-transactions-${scope === "month" ? selectedMonth : "all"}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify(`Exported ${filtered.length} transactions to CSV`, "success");
  };

  const handleCreateCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newCatName.trim()) return;
    setSavingCat(true);
    try {
      const data = await fetchJson<{ name?: string }>("/api/categories", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: newCatName.trim(), color: newCatColor }),
        fallbackError: "Could not create category",
      });
      setNewCatName("");
      await onRefresh();
      onNotify(`Created custom category "${data.name}"`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to create category", "error");
    } finally {
      setSavingCat(false);
    }
  };

  const handleDeleteCategory = async (name: string) => {
    const ok = await confirm({
      title: "Delete custom category",
      message: `Delete custom category "${name}"? Transactions using it will move to Other.`,
      confirmLabel: "Delete",
    });
    if (!ok) {
      return;
    }
    try {
      const res = await fetch(`/api/categories?name=${encodeURIComponent(name)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete category");
      await onRefresh();
      onNotify(`Deleted custom category "${name}"`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  const handleCreateRule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newRulePattern.trim()) return;
    setSavingRule(true);
    try {
      const data = await fetchJson<{ backfilled?: number }>("/api/rules", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          pattern: newRulePattern.trim(),
          category: newRuleCategory,
          isTransfer: newRuleCategory === "Transfer",
          applyToExisting: true,
        }),
        fallbackError: "Could not create rule",
      });
      setNewRulePattern("");
      await onRefresh();
      onNotify(
        `Saved rule (${data.backfilled} matching transaction${data.backfilled === 1 ? "" : "s"} updated)`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save rule", "error");
    } finally {
      setSavingRule(false);
    }
  };

  const handleDeleteRule = async (id: string) => {
    try {
      const res = await fetch(`/api/rules?id=${encodeURIComponent(id)}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete rule");
      await onRefresh();
      onNotify("Deleted auto-categorization rule", "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Delete failed", "error");
    }
  };

  return (
    <div className="space-y-4">
      {/* Filter & Actions Bar */}
      <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search merchant, description, category, notes..."
              className="w-full pl-9 pr-3 py-2 rounded-lg bg-slate-50 border border-slate-200 focus:border-emerald-500/60 text-xs text-slate-900 placeholder-slate-400 outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {reviewItems.length > 0 ? (
              <button
                type="button"
                onClick={() => setReviewOpen((v) => !v)}
                className={`px-2.5 py-2 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                  reviewOpen
                    ? "bg-amber-100 border-amber-400 text-amber-900"
                    : "bg-amber-50 hover:bg-amber-100 border-amber-300 text-amber-800"
                }`}
              >
                <Sparkles className="w-3.5 h-3.5 text-amber-600" />
                <span>Needs Review</span>
                <span className="px-1.5 py-0.2 rounded-full bg-amber-200/80 text-amber-900 text-[10px] font-mono font-bold">
                  {reviewItems.length}
                </span>
              </button>
            ) : null}

            <button
              type="button"
              onClick={() => setRulesManagerOpen(true)}
              className="px-2.5 py-2 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-indigo-600" />
              <span>Rules</span>
              {rules.length > 0 ? (
                <span className="px-1.5 py-0.2 rounded-full bg-indigo-100 text-indigo-700 text-[10px] font-mono">
                  {rules.length}
                </span>
              ) : null}
            </button>
            <button
              type="button"
              onClick={() => setCatManagerOpen(true)}
              className="px-2.5 py-2 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Tag className="w-3.5 h-3.5 text-pink-600" />
              <span>Categories</span>
            </button>
            <button
              type="button"
              onClick={() => void handleRecategorize()}
              disabled={recategorizing}
              title="Re-run smart categories and merchant cleanup on auto-categorized transactions"
              className="px-2.5 py-2 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Sparkles className={`w-3.5 h-3.5 text-emerald-600 ${recategorizing ? "animate-pulse" : ""}`} />
              <span>{recategorizing ? "Updating..." : "Re-categorize"}</span>
            </button>
            <button
              type="button"
              onClick={handleExportCsv}
              className="px-2.5 py-2 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
              title="Export filtered transactions as CSV"
            >
              <Download className="w-3.5 h-3.5 text-slate-600" />
              <span>Export</span>
            </button>
            <button
              type="button"
              onClick={() => setCsvOpen(true)}
              className="px-2.5 py-2 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-sky-600" />
              <span>Import CSV</span>
            </button>
            <button
              type="button"
              onClick={() => setAddOpen(true)}
              className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Add Manual</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-200/80">
          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
              <button
                type="button"
                onClick={() => {
                  setScope("month");
                  setDateFrom("");
                  setDateTo("");
                }}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                  scope === "month" && !dateFrom && !dateTo
                    ? "bg-white text-slate-900 font-semibold shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                Selected Month
              </button>
              <button
                type="button"
                onClick={() => {
                  setScope("all");
                  setDateFrom("");
                  setDateTo("");
                }}
                className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                  scope === "all" && !dateFrom && !dateTo
                    ? "bg-white text-slate-900 font-semibold shadow-2xs"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                All Time
              </button>
            </div>

            <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
              {(["all", "expense", "income", "transfer"] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTypeFilter(t)}
                  className={`px-2.5 py-1 rounded-md capitalize cursor-pointer transition-all ${
                    typeFilter === t
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  {t}
                </button>
              ))}
            </div>

            <div className="inline-flex flex-wrap items-center gap-1.5 text-[11px]">
              <Filter className="w-3 h-3 text-slate-500" />
              <select
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value as CategoryName | "ALL")}
                className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 outline-none cursor-pointer"
              >
                <option value="ALL">All Categories</option>
                {allCategories.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>

              <select
                value={accountFilter}
                onChange={(e) => setAccountFilter(e.target.value)}
                className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 outline-none cursor-pointer max-w-[200px]"
              >
                <option value="ALL">All Accounts</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {formatAccountDisplayName(a.name, a.mask)}
                  </option>
                ))}
              </select>

              {tagSummaries.length > 0 || tagFilter !== "ALL" ? (
                <select
                  value={tagFilter}
                  onChange={(e) => setTagFilter(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-sky-700 outline-none cursor-pointer max-w-[150px]"
                >
                  <option value="ALL">All #Tags</option>
                  {tagSummaries.map((t) => (
                    <option key={t.tag} value={t.tag}>
                      #{t.tag} ({t.transactionCount})
                    </option>
                  ))}
                </select>
              ) : null}

              <button
                type="button"
                onClick={() => setRangeFiltersOpen((v) => !v)}
                className={`px-2 py-1 rounded-lg border inline-flex items-center gap-1 cursor-pointer transition-colors ${
                  rangeFiltersOpen || activeRangeCount > 0
                    ? "bg-sky-50 border-sky-300 text-sky-700 font-medium"
                    : "bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100"
                }`}
                title="Filter by exact date range and min/max dollar amount"
              >
                <Calendar className="w-3 h-3" />
                <span>Date &amp; $</span>
                {activeRangeCount > 0 ? (
                  <span className="px-1.5 rounded-full bg-sky-200/80 text-sky-900 text-[10px] font-mono font-bold">
                    {activeRangeCount}
                  </span>
                ) : null}
              </button>

              {search ||
              categoryFilter !== "ALL" ||
              accountFilter !== "ALL" ||
              tagFilter !== "ALL" ||
              typeFilter !== "all" ||
              activeRangeCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("");
                    setCategoryFilter("ALL");
                    setAccountFilter("ALL");
                    setTagFilter("ALL");
                    setTypeFilter("all");
                    setDateFrom("");
                    setDateTo("");
                    setMinAmount("");
                    setMaxAmount("");
                    setPage(1);
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] inline-flex items-center gap-1 cursor-pointer"
                >
                  <X className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex items-center gap-3 text-[11px] font-mono">
            <span className="text-slate-500">{filtered.length} rows</span>
            <span className="text-emerald-600">+{formatCurrency(totals.income, { decimals: 0 })}</span>
            <span className="text-rose-600">-{formatCurrency(totals.spending, { decimals: 0 })}</span>
          </div>
        </div>

        {/* Date Range & Min/Max Amount Filter Row */}
        {rangeFiltersOpen || activeRangeCount > 0 ? (
          <div className="pt-2.5 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-3 text-[11px]">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Date Range
              </span>
              <input
                type="date"
                aria-label="Start date"
                value={dateFrom}
                onChange={(e) => {
                  const val = e.target.value;
                  setDateFrom(val);
                  if (val) setScope("all");
                }}
                className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-mono outline-none focus:border-sky-400"
              />
              <span className="text-slate-400">to</span>
              <input
                type="date"
                aria-label="End date"
                value={dateTo}
                onChange={(e) => {
                  const val = e.target.value;
                  setDateTo(val);
                  if (val) setScope("all");
                }}
                className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-mono outline-none focus:border-sky-400"
              />

              <div className="inline-flex items-center gap-1 pl-1">
                {(
                  [
                    { id: "last_30", label: "30d" },
                    { id: "last_90", label: "90d" },
                    { id: "ytd", label: "YTD" },
                    { id: "last_year", label: "Last Yr" },
                  ] as const
                ).map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      const range = getDatePresetRange(preset.id, getLocalIsoDate());
                      setDateFrom(range.dateFrom);
                      setDateTo(range.dateTo);
                      setScope("all");
                    }}
                    className="px-2 py-1 rounded-md bg-slate-100 hover:bg-slate-200 text-slate-600 font-medium cursor-pointer"
                  >
                    {preset.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                Amount ($)
              </span>
              <input
                type="number"
                aria-label="Minimum amount"
                min="0"
                step="0.01"
                value={minAmount}
                onChange={(e) => setMinAmount(e.target.value)}
                placeholder="Min $"
                className="w-24 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-mono outline-none focus:border-sky-400"
              />
              <span className="text-slate-400">–</span>
              <input
                type="number"
                aria-label="Maximum amount"
                min="0"
                step="0.01"
                value={maxAmount}
                onChange={(e) => setMaxAmount(e.target.value)}
                placeholder="Max $"
                className="w-24 px-2 py-1 rounded-lg bg-slate-50 border border-slate-200 text-slate-700 font-mono outline-none focus:border-sky-400"
              />
              {activeRangeCount > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setDateFrom("");
                    setDateTo("");
                    setMinAmount("");
                    setMaxAmount("");
                  }}
                  className="px-2 py-1 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
                >
                  Clear range
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        {/* Bulk Action Bar when rows are selected */}
        {selectedIds.size > 0 ? (
          <div className="pt-2.5 border-t border-indigo-200 flex flex-wrap items-center justify-between gap-2 text-xs">
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 font-mono font-semibold">
                {selectedIds.size} selected
              </span>
              <button
                type="button"
                onClick={() => setSelectedIds(new Set())}
                className="text-[11px] text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                Clear
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex items-center gap-1">
                <select
                  value={bulkCategory}
                  onChange={(e) => setBulkCategory(e.target.value)}
                  className="px-2 py-1 rounded-lg bg-slate-50 border border-slate-300 text-slate-700 text-[11px] outline-none"
                >
                  <option value="">Set category...</option>
                  {allCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                {bulkCategory ? (
                  <button
                    type="button"
                    disabled={applyingBulk}
                    onClick={() => void handleBulkAction({ category: bulkCategory })}
                    className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] cursor-pointer"
                  >
                    Apply
                  </button>
                ) : null}
              </div>

              <div className="inline-flex items-center gap-1">
                <input
                  type="text"
                  value={bulkTagInput}
                  onChange={(e) => setBulkTagInput(e.target.value)}
                  placeholder="Add #tag..."
                  className="w-28 px-2 py-1 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 text-[11px] outline-none"
                />
                {bulkTagInput.trim() ? (
                  <button
                    type="button"
                    disabled={applyingBulk}
                    onClick={() => void handleBulkAction({ addTag: bulkTagInput })}
                    className="px-2 py-1 rounded-lg bg-sky-100 border border-sky-300 text-sky-700 text-[11px] cursor-pointer"
                  >
                    +Tag
                  </button>
                ) : null}
              </div>

              <button
                type="button"
                disabled={applyingBulk}
                onClick={() => void handleBulkAction({ isTransfer: true })}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-[11px] cursor-pointer disabled:opacity-50"
              >
                Mark Transfer
              </button>

              <button
                type="button"
                disabled={applyingBulk}
                onClick={() => void handleBulkAction({ isExcluded: false })}
                className="px-2.5 py-1 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 text-emerald-700 text-[11px] cursor-pointer disabled:opacity-50"
              >
                Un-exclude
              </button>

              <button
                type="button"
                disabled={applyingBulk}
                onClick={() => void handleBulkAction({ isExcluded: true })}
                className="px-2.5 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-200 text-rose-700 text-[11px] cursor-pointer disabled:opacity-50"
              >
                Exclude
              </button>
            </div>
          </div>
        ) : null}
      </div>

      {/* Needs Review Queue Card (Refund / P2P Payback Matches & Uncategorized Items) */}
      {reviewOpen && reviewItems.length > 0 ? (
        <div className="p-4 rounded-2xl bg-amber-50/70 border border-amber-300/90 shadow-xs space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-amber-600" />
              <div>
                <h3 className="text-xs font-bold text-slate-900">
                  Needs Review ({reviewItems.length})
                </h3>
                <p className="text-[11px] text-slate-600">
                  Quick-confirm possible refund/reimbursement matches or categorize &quot;Other&quot; charges in 1 click.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => setReviewOpen(false)}
              className="p-1 rounded-lg text-slate-500 hover:bg-amber-100 hover:text-slate-900 cursor-pointer"
              title="Collapse review queue"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="space-y-2 max-h-80 overflow-y-auto pr-0.5">
            {(reviewShowAll ? reviewItems : reviewItems.slice(0, 8)).map((item) => {
              const tx = item.transaction;
              const isBusy = reviewSavingId === item.id;
              const pickedCat = reviewCatDraft[item.id] ?? "Personal";
              return (
                <div
                  key={item.id}
                  className="p-3 rounded-xl bg-white border border-amber-200 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <button
                        type="button"
                        onClick={() => openEditor(tx)}
                        className="font-semibold text-slate-900 hover:text-emerald-700 hover:underline truncate cursor-pointer"
                      >
                        {tx.merchantName || tx.name}
                      </button>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-semibold ${
                          item.kind === "refund_match"
                            ? "bg-teal-50 border border-teal-200 text-teal-700"
                            : "bg-amber-50 border border-amber-200 text-amber-700"
                        }`}
                      >
                        {item.kind === "refund_match" ? "Possible Refund / Split" : "Uncategorized"}
                      </span>
                      <span className="font-mono font-bold text-slate-900">
                        {tx.amount < 0
                          ? `+${formatCurrency(Math.abs(tx.amount))}`
                          : `-${formatCurrency(tx.amount)}`}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500">
                      {formatShortDate(tx.date)} • {tx.accountName} • {item.reason}
                    </div>
                  </div>

                  {item.kind === "refund_match" && item.suggestedOffsetCategory ? (
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleResolveReview(
                            item,
                            {
                              category: "Income",
                              offsetCategory: item.suggestedOffsetCategory,
                              applyRuleToMerchant: false,
                            },
                            `Netted ${tx.merchantName || tx.name} against ${item.suggestedOffsetCategory}`
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-teal-600 hover:bg-teal-500 text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Net vs {item.suggestedOffsetCategory}</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleResolveReview(
                            item,
                            { category: "Income", offsetCategory: null, applyRuleToMerchant: false },
                            `Confirmed ${tx.merchantName || tx.name} as Income`
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-700 text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        Keep Income
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      <select
                        value={pickedCat}
                        onChange={(e) =>
                          setReviewCatDraft((prev) => ({
                            ...prev,
                            [item.id]: e.target.value as CategoryName,
                          }))
                        }
                        className="px-2 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-[11px] text-slate-800 outline-none"
                      >
                        {allCategories
                          .filter((c) => c !== "Income" && c !== "Other")
                          .map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                      </select>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleResolveReview(
                            item,
                            {
                              category: pickedCat,
                              isTransfer: pickedCat === "Transfer",
                              applyRuleToMerchant: true,
                            },
                            `Categorized ${tx.merchantName || tx.name} as ${pickedCat}`
                          )
                        }
                        className="px-2.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-[11px] inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        <Check className="w-3 h-3" />
                        <span>Save &amp; Rule</span>
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() =>
                          void handleResolveReview(
                            item,
                            { category: "Other", applyRuleToMerchant: false },
                            `Confirmed ${tx.merchantName || tx.name}`
                          )
                        }
                        className="px-2 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 text-[11px] cursor-pointer disabled:opacity-50"
                      >
                        Keep Other
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
          {reviewItems.length > 8 ? (
            <button
              type="button"
              onClick={() => setReviewShowAll((v) => !v)}
              className="text-[11px] font-medium text-amber-800 hover:underline cursor-pointer"
            >
              {reviewShowAll ? "Show fewer" : `Show all ${reviewItems.length} items`}
            </button>
          ) : null}
        </div>
      ) : null}

      {/* Shared Expenses / "Owed to Me" IOUs Card */}
      {sharedIous.length > 0
        ? (() => {
            const openIous = sharedIous.filter((i) => i.status === "open");
            const settledIous = sharedIous.filter((i) => i.status === "settled");
            const totalOwedOpen = openIous.reduce((s, i) => s + i.owedAmount, 0);
            const displayedIous = iouShowSettled ? sharedIous : openIous;

            const handleSettleIou = async (iouId: string, settledTxId?: string) => {
              setSettlingIouId(iouId);
              try {
                await fetchJson("/api/ious", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    id: iouId,
                    action: "settle",
                    settledTxId: settledTxId ?? null,
                  }),
                  fallbackError: "Failed to settle IOU",
                });
                await onRefresh();
                onNotify(
                  settledTxId
                    ? "Settled IOU and marked incoming payment as Transfer"
                    : "Marked IOU as settled",
                  "success"
                );
              } catch (err) {
                onNotify(err instanceof Error ? err.message : "Failed to settle IOU", "error");
              } finally {
                setSettlingIouId(null);
              }
            };

            const handleReopenIou = async (iouId: string) => {
              setSettlingIouId(iouId);
              try {
                const res = await fetch("/api/ious", {
                  method: "PATCH",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({ id: iouId, action: "reopen" }),
                });
                if (!res.ok) throw new Error("Failed to reopen IOU");
                await onRefresh();
                onNotify("Reopened IOU", "info");
              } catch (err) {
                onNotify(err instanceof Error ? err.message : "Failed to reopen IOU", "error");
              } finally {
                setSettlingIouId(null);
              }
            };

            return (
              <div className="p-4 rounded-2xl bg-white border border-teal-200 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => setIousExpanded((v) => !v)}
                    className="flex items-center gap-2.5 text-left cursor-pointer"
                  >
                    <div className="w-8 h-8 rounded-xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                      <Users className="w-4 h-4" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h3 className="text-xs font-bold text-slate-900">
                          Owed to Me (Shared Expenses)
                        </h3>
                        <span className="px-2 py-0.5 rounded-full bg-teal-50 text-teal-700 font-mono text-[11px] font-semibold">
                          {formatCurrency(totalOwedOpen)} open ({openIous.length})
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-500">
                        Excluded from your net category spend until paid back via Zelle, Venmo, or Cash
                      </p>
                    </div>
                  </button>

                  <div className="flex items-center gap-2 text-xs">
                    {settledIous.length > 0 && iousExpanded ? (
                      <button
                        type="button"
                        onClick={() => setIouShowSettled((v) => !v)}
                        className="px-2.5 py-1 rounded-lg border border-slate-200 text-[11px] text-slate-600 hover:bg-slate-50 cursor-pointer"
                      >
                        {iouShowSettled ? "Open Only" : `Show Settled (${settledIous.length})`}
                      </button>
                    ) : null}
                    <button
                      type="button"
                      onClick={() => setIousExpanded((v) => !v)}
                      className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200/70 text-[11px] font-medium text-slate-700 cursor-pointer"
                    >
                      {iousExpanded ? "Hide" : `Manage (${displayedIous.length})`}
                    </button>
                  </div>
                </div>

                {iousExpanded ? (
                  <div className="space-y-2 pt-2 border-t border-slate-100 max-h-72 overflow-y-auto">
                    {displayedIous.length === 0 ? (
                      <p className="text-xs text-slate-500 py-2">
                        All shared IOUs are settled!
                      </p>
                    ) : (
                      displayedIous.map((iou) => {
                        const isBusy = settlingIouId === iou.id;
                        return (
                          <div
                            key={iou.id}
                            className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 flex flex-wrap items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span className="font-semibold text-slate-900">
                                  {iou.merchant}
                                </span>
                                {iou.personName ? (
                                  <span className="px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 text-[10px] font-medium">
                                    {iou.personName}
                                  </span>
                                ) : null}
                                <span
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                                    iou.status === "open"
                                      ? "bg-amber-50 text-amber-800 border border-amber-200"
                                      : "bg-emerald-50 text-emerald-700 border border-emerald-200"
                                  }`}
                                >
                                  {iou.status === "open" ? "Open IOU" : "Settled"}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono">
                                {formatShortDate(iou.date)} • Charged {formatCurrency(iou.originalAmount)} • Your share{" "}
                                {formatCurrency(iou.netUserCost)} • Owed{" "}
                                <strong className="text-teal-700">
                                  {formatCurrency(iou.owedAmount)}
                                </strong>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {iou.status === "open" ? (
                                <>
                                  {iou.suggestedMatches.slice(0, 1).map((m) => (
                                    <button
                                      key={m.transactionId}
                                      type="button"
                                      disabled={isBusy}
                                      onClick={() => void handleSettleIou(iou.id, m.transactionId)}
                                      className="px-2.5 py-1 rounded-lg bg-teal-600 hover:bg-teal-500 text-white text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                                    >
                                      Settle w/ {m.merchant} ({formatCurrency(m.amount)})
                                    </button>
                                  ))}
                                  <button
                                    type="button"
                                    disabled={isBusy}
                                    onClick={() => void handleSettleIou(iou.id)}
                                    className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-medium cursor-pointer disabled:opacity-50"
                                  >
                                    Mark Paid
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={isBusy}
                                  onClick={() => void handleReopenIou(iou.id)}
                                  className="px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 text-[11px] cursor-pointer disabled:opacity-50"
                                >
                                  Reopen
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                  </div>
                ) : null}
              </div>
            );
          })()
        : null}

      {/* Transaction Table */}
      <div ref={tableTopRef} className="rounded-2xl bg-white shadow-xs border border-slate-200/90 overflow-hidden">
        {filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-slate-500">
            No transactions match your filters.
          </div>
        ) : (
          <>
            {/* Mobile Compact Card List */}
            <div className="md:hidden divide-y divide-slate-200/80">
              {pagedRows.map((tx) => {
                const isIncome = tx.amount < 0;
                const dimmed = tx.isTransfer || tx.isExcluded;
                const catColor = getCategoryColor(tx.category, customCategories);
                const hasSplits = Boolean(tx.splits && tx.splits.length >= 2);
                const isChecked = selectedIds.has(tx.id);
                return (
                  <div
                    key={`m-${tx.id}`}
                    role="button"
                    tabIndex={0}
                    onClick={() => openEditor(tx)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        openEditor(tx);
                      }
                    }}
                    className={`p-3.5 flex items-start gap-2.5 text-xs cursor-pointer ${
                      dimmed ? "opacity-60" : ""
                    } ${isChecked ? "bg-indigo-50/70" : "hover:bg-slate-50"}`}
                  >
                    <input
                      type="checkbox"
                      checked={isChecked}
                      onClick={(e) => e.stopPropagation()}
                      onChange={() => toggleSelectRow(tx.id)}
                      aria-label={`Select ${tx.merchantName || tx.name}`}
                      className="accent-emerald-500 mt-1 cursor-pointer shrink-0"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="font-semibold text-slate-900 truncate" title={tx.name}>
                            {cleanTransactionDisplay(tx.name, tx.merchantName)}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {formatShortDate(tx.date)} • {tx.accountName}
                            {tx.pending ? " • Pending" : ""}
                          </div>
                        </div>
                        <span
                          className={`font-mono font-semibold shrink-0 text-right ${
                            dimmed
                              ? "text-slate-500 line-through"
                              : isIncome
                                ? "text-emerald-600"
                                : "text-slate-900"
                          }`}
                        >
                          {isIncome
                            ? `+${formatCurrency(Math.abs(tx.amount))}`
                            : `-${formatCurrency(tx.amount)}`}
                          {tx.iou && tx.amount > 0 ? (
                            <div className="text-[10px] font-normal text-teal-700">
                              Net {formatCurrency(getEffectiveExpenseAmount(tx))}
                            </div>
                          ) : null}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5 flex-wrap">
                        {tx.isExcluded ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-slate-100 text-slate-600 text-[9px] font-medium">
                            Excluded
                          </span>
                        ) : null}
                        {tx.iou ? (
                          <span className="inline-flex items-center px-1.5 py-0.5 rounded bg-teal-50 border border-teal-200 text-teal-700 text-[9px] font-medium">
                            IOU {tx.iou.status === "settled" ? "settled" : "open"}
                          </span>
                        ) : null}
                        {tx.offsetCategory && isIncome ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-teal-50 border border-teal-200 text-teal-700">
                            Nets {tx.offsetCategory}
                          </span>
                        ) : hasSplits ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-50 border border-indigo-200 text-indigo-700">
                            Split ({tx.splits!.length})
                          </span>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium border text-slate-800"
                            style={{
                              backgroundColor: `${catColor}18`,
                              borderColor: `${catColor}45`,
                            }}
                          >
                            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: catColor }} />
                            {tx.category}
                          </span>
                        )}
                        {(tx.tags ?? []).map((t) => (
                          <span
                            key={`mt-${t}`}
                            className="px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 font-mono text-[9px]"
                          >
                            #{t}
                          </span>
                        ))}
                      </div>
                      {tx.notes ? (
                        <div className="text-[10px] text-slate-500 truncate">{tx.notes}</div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 text-[11px] uppercase tracking-wider text-slate-500 bg-slate-50">
                  <th className="py-3 pl-4 pr-1 w-8">
                    <input
                      type="checkbox"
                      checked={pagedRows.length > 0 && pagedRows.every((r) => selectedIds.has(r.id))}
                      onChange={toggleSelectPage}
                      aria-label="Select all on page"
                      className="accent-emerald-500 cursor-pointer"
                    />
                  </th>
                  <th className="py-3 px-2.5 lg:px-3 font-medium">Date</th>
                  <th className="py-3 px-2.5 lg:px-4 font-medium">Merchant / Description</th>
                  <th className="py-3 px-2.5 lg:px-4 font-medium">Category</th>
                  <th className="py-3 px-2.5 lg:px-4 font-medium hidden lg:table-cell">Account</th>
                  <th className="py-3 px-2.5 lg:px-4 font-medium text-right">Amount</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70 text-xs">
                {pagedRows.map((tx) => {
                  const isIncome = tx.amount < 0;
                  const dimmed = tx.isTransfer || tx.isExcluded;
                  const catColor = getCategoryColor(tx.category, customCategories);
                  const hasSplits = Boolean(tx.splits && tx.splits.length >= 2);
                  const isChecked = selectedIds.has(tx.id);
                  return (
                    <tr
                      key={tx.id}
                      tabIndex={0}
                      onClick={() => openEditor(tx)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          openEditor(tx);
                        }
                      }}
                      className={`hover:bg-slate-100 transition-colors cursor-pointer ${
                        dimmed ? "opacity-55" : ""
                      } ${isChecked ? "bg-indigo-50/70" : ""}`}
                    >
                      <td
                        className="py-3 pl-4 pr-1"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelectRow(tx.id)}
                          aria-label={`Select ${tx.merchantName || tx.name}`}
                          className="accent-emerald-500 cursor-pointer"
                        />
                      </td>
                      <td className="py-3 px-2.5 lg:px-3 font-mono text-slate-500 whitespace-nowrap">
                        {formatShortDate(tx.date)}
                        {tx.pending ? (
                          <span className="ml-1.5 text-[9px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700">
                            Pending
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 px-2.5 lg:px-4">
                        <div className="flex items-center gap-2">
                          <span
                            className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                              dimmed
                                ? "bg-slate-100 text-slate-500"
                                : isIncome
                                  ? "bg-emerald-50 text-emerald-600"
                                  : "bg-slate-100 text-slate-600"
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
                            <div
                              className="font-medium text-slate-900 truncate max-w-[200px] lg:max-w-md"
                              title={tx.name}
                            >
                              {cleanTransactionDisplay(tx.name, tx.merchantName)}
                            </div>
                            <div className="lg:hidden text-[10px] text-slate-500 truncate max-w-[200px]">
                              {formatAccountDisplayName(tx.accountName, tx.accountMask)}
                            </div>
                            {tx.merchantName &&
                            tx.merchantName.trim().toLowerCase() !== tx.name.trim().toLowerCase() &&
                            cleanTransactionDisplay(tx.name, null).toLowerCase() !==
                              cleanTransactionDisplay(tx.name, tx.merchantName).toLowerCase() ? (
                              <div
                                className="text-[10px] text-slate-500 truncate max-w-[200px] lg:max-w-md"
                                title={tx.name}
                              >
                                {cleanTransactionDisplay(tx.name, null)}
                              </div>
                            ) : null}
                            <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                              {tx.notes ? (
                                <span className="text-[10px] text-sky-600 truncate">Note: {tx.notes}</span>
                              ) : null}
                              {tx.iou ? (
                                <span
                                  className={`px-1.5 py-0.2 rounded font-mono text-[9px] border ${
                                    tx.iou.status === "open"
                                      ? "bg-teal-50 border-teal-200 text-teal-700"
                                      : "bg-slate-100 border-slate-200 text-slate-600"
                                  }`}
                                >
                                  {tx.iou.status === "open" ? "Owed" : "Settled"}{" "}
                                  {formatCurrency(tx.iou.owedAmount, { decimals: 0 })}
                                  {tx.iou.personName ? ` (${tx.iou.personName})` : ""}
                                </span>
                              ) : null}
                              {(tx.tags ?? []).map((t) => (
                                <span
                                  key={t}
                                  className="px-1.5 py-0.2 rounded bg-sky-50 text-sky-700 font-mono text-[9px]"
                                >
                                  #{t}
                                </span>
                              ))}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-2.5 lg:px-4 whitespace-nowrap">
                        {tx.offsetCategory && isIncome ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-teal-50 border border-teal-300 text-teal-700">
                            <RotateCcw className="w-3 h-3" />
                            Nets {tx.offsetCategory}
                          </span>
                        ) : hasSplits ? (
                          <div className="inline-flex items-center gap-1 flex-wrap">
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-medium bg-indigo-50 border border-indigo-300 text-indigo-700">
                              <GitFork className="w-3 h-3" />
                              Split ({tx.splits!.length})
                            </span>
                            <span className="text-[10px] text-slate-500">
                              {tx.splits!.map((s) => s.category).join(" + ")}
                            </span>
                          </div>
                        ) : (
                          <span
                            className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium border text-slate-800"
                            style={{
                              backgroundColor: `${catColor}18`,
                              borderColor: `${catColor}45`,
                            }}
                          >
                            <span
                              className="w-1.5 h-1.5 rounded-full"
                              style={{ backgroundColor: catColor }}
                            />
                            {tx.category}
                          </span>
                        )}
                        {tx.isExcluded ? (
                          <span className="ml-1.5 inline-flex items-center gap-0.5 text-[10px] text-slate-500">
                            <EyeOff className="w-3 h-3" /> Excluded
                          </span>
                        ) : null}
                      </td>
                      <td className="py-3 px-2.5 lg:px-4 text-slate-500 whitespace-nowrap hidden lg:table-cell">
                        {tx.accountName}
                        {formatAccountMaskSuffix(tx.accountName, tx.accountMask) ? (
                          <span className="text-slate-600 ml-1">
                            {formatAccountMaskSuffix(tx.accountName, tx.accountMask)}
                          </span>
                        ) : null}
                      </td>
                      <td
                        className={`py-3 px-2.5 lg:px-4 text-right font-mono font-semibold whitespace-nowrap ${
                          dimmed
                            ? "text-slate-500 line-through decoration-slate-400"
                            : isIncome
                              ? "text-emerald-600"
                              : "text-slate-900"
                        }`}
                      >
                        {isIncome
                          ? `+${formatCurrency(Math.abs(tx.amount))}`
                          : `-${formatCurrency(tx.amount)}`}
                        {tx.iou && tx.amount > 0 ? (
                          <div className="text-[10px] font-normal text-teal-700">
                            Net {formatCurrency(getEffectiveExpenseAmount(tx))}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>

            {/* Pagination Footer */}
            {totalPages > 1 ? (
              <div className="px-4 py-2.5 flex items-center justify-between text-[11px] text-slate-500 border-t border-slate-200/80 bg-slate-50">
                <span>
                  Showing {(safePage - 1) * pageSize + 1}–{Math.min(safePage * pageSize, filtered.length)} of{" "}
                  {filtered.length} transactions
                </span>
                <div className="inline-flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={safePage <= 1}
                    onClick={() => {
                      setPage((p) => Math.max(1, p - 1));
                      tableTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200/80 text-slate-700 disabled:opacity-30 inline-flex items-center gap-1 cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Prev
                  </button>
                  <span className="font-mono px-2">
                    Page {safePage} / {totalPages}
                  </span>
                  <button
                    type="button"
                    disabled={safePage >= totalPages}
                    onClick={() => {
                      setPage((p) => Math.min(totalPages, p + 1));
                      tableTopRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="px-2 py-1 rounded bg-slate-100 hover:bg-slate-200/80 text-slate-700 disabled:opacity-30 inline-flex items-center gap-1 cursor-pointer"
                  >
                    Next <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* Edit Transaction Modal (with Split Transaction + Track as Recurring) */}
      {editingTx ? (
        <ModalOverlay onClose={() => setEditingTx(null)} ariaLabel="Edit transaction">
          <div
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {editingTx.merchantName || editingTx.name}
                </h3>
                <p className="text-[11px] text-slate-500 font-mono mt-0.5">
                  {editingTx.date} • {editingTx.accountName} •{" "}
                  {editingTx.amount < 0
                    ? `+${formatCurrency(Math.abs(editingTx.amount))}`
                    : `-${formatCurrency(editingTx.amount)}`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingTx(null)}
                className="p-1 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {/* Toggle Split Mode for positive expenses */}
              {editingTx.amount > 0 ? (
                <div className="flex items-center justify-between p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="flex items-center gap-2">
                    <GitFork className="w-3.5 h-3.5 text-indigo-600" />
                    <span className="text-slate-700 font-medium">Split across categories</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSplitMode((v) => !v)}
                    className={`px-2.5 py-1 rounded-md text-[11px] font-medium cursor-pointer ${
                      splitMode
                        ? "bg-indigo-100 text-indigo-700 border border-indigo-300"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200/80"
                    }`}
                  >
                    {splitMode ? "Splitting Active" : "Split Transaction"}
                  </button>
                </div>
              ) : null}

              {splitMode ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-indigo-200 space-y-2.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-indigo-700 font-medium">Split Allocation</span>
                    <span
                      className={`font-mono ${
                        Math.abs(splitSum - Math.abs(editingTx.amount)) <= 0.02
                          ? "text-emerald-600"
                          : "text-amber-700"
                      }`}
                    >
                      {formatCurrency(splitSum)} / {formatCurrency(Math.abs(editingTx.amount))}
                    </span>
                  </div>

                  {splitLines.map((line, idx) => (
                    <div key={idx} className="flex items-center gap-2">
                      <select
                        value={line.category}
                        onChange={(e) => {
                          const next = [...splitLines];
                          next[idx] = { ...next[idx], category: e.target.value };
                          setSplitLines(next);
                        }}
                        className="flex-1 px-2 py-1.5 rounded-lg bg-white shadow-xs border border-slate-300 text-slate-900 outline-none"
                      >
                        {allCategories
                          .filter((c) => c !== "Income" && c !== "Transfer")
                          .map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                      </select>
                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        value={line.amount}
                        onChange={(e) => {
                          const next = [...splitLines];
                          next[idx] = { ...next[idx], amount: e.target.value };
                          setSplitLines(next);
                        }}
                        className="w-24 px-2 py-1.5 rounded-lg bg-white shadow-xs border border-slate-300 text-slate-900 font-mono outline-none"
                      />
                      {splitLines.length > 2 ? (
                        <button
                          type="button"
                          onClick={() => setSplitLines((prev) => prev.filter((_, i) => i !== idx))}
                          className="p-1 text-slate-500 hover:text-rose-700 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      ) : null}
                    </div>
                  ))}

                  <button
                    type="button"
                    onClick={() => {
                      const rem = Math.max(0.01, Number((Math.abs(editingTx.amount) - splitSum).toFixed(2)));
                      setSplitLines((prev) => [...prev, { category: "Other", amount: String(rem), notes: "" }]);
                    }}
                    className="text-[11px] text-indigo-700 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Plus className="w-3 h-3" /> Add split line
                  </button>
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-[11px] uppercase tracking-wider text-slate-500 mb-1">
                      Category
                    </label>
                    <select
                      value={editCategory}
                      onChange={(e) => {
                        const next = e.target.value as CategoryName;
                        setEditCategory(next);
                        if (next === "Transfer") setEditIsTransfer(true);
                      }}
                      className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                    >
                      {allCategories.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </div>

                  <label className="flex items-start gap-2.5 p-2.5 rounded-lg bg-slate-50 border border-slate-200 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={applyRule}
                      onChange={(e) => setApplyRule(e.target.checked)}
                      className="accent-emerald-500 mt-0.5"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="text-slate-700 font-medium inline-flex items-center gap-1 flex-wrap">
                        <Sparkles className="w-3 h-3 text-emerald-600 shrink-0" />
                        <span>Always categorize &quot;{editingTx.normalizedMerchant}&quot; as {editCategory}</span>
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {editMerchantMatchPreview && editMerchantMatchPreview.totalMatches > 1
                          ? `Updates ${editMerchantMatchPreview.totalMatches} matching transactions + all future syncs.`
                          : "Saves a rule and updates all past & future syncs for this merchant."}
                      </div>
                      {editMerchantMatchPreview && editMerchantMatchPreview.totalMatches > 1 ? (
                        <div className="flex flex-wrap gap-1 pt-0.5">
                          {editMerchantMatchPreview.samples.map((m) => (
                            <span
                              key={m.id}
                              className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] font-mono text-slate-600"
                            >
                              {formatShortDate(m.date)} {formatCurrency(Math.abs(m.amount))}
                            </span>
                          ))}
                          {editMerchantMatchPreview.totalMatches > editMerchantMatchPreview.samples.length ? (
                            <span className="text-[10px] text-slate-400 self-center">
                              +{editMerchantMatchPreview.totalMatches - editMerchantMatchPreview.samples.length} more
                            </span>
                          ) : null}
                        </div>
                      ) : null}
                    </div>
                  </label>
                </>
              )}

              <div className="flex items-center gap-4">
                <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editIsTransfer}
                    onChange={(e) => setEditIsTransfer(e.target.checked)}
                    className="accent-indigo-500"
                  />
                  Internal Transfer (ignore in Cash Flow)
                </label>
                <label className="flex items-center gap-2 text-slate-600 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={editIsExcluded}
                    onChange={(e) => setEditIsExcluded(e.target.checked)}
                    className="accent-rose-500"
                  />
                  Exclude
                </label>
              </div>

              {/* Reimbursement / Refund Netting (for inflows) */}
              {editingTx.amount < 0 ? (
                <div className="p-3 rounded-xl bg-teal-50/80 border border-teal-200 space-y-1.5">
                  <label className="flex items-center gap-1.5 text-[11px] font-medium text-teal-700">
                    <RotateCcw className="w-3.5 h-3.5" />
                    Reimbursement / Refund Netting
                  </label>
                  <select
                    value={editOffsetCategory}
                    onChange={(e) => setEditOffsetCategory(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                  >
                    <option value="">None (counts as Income)</option>
                    {allCategories
                      .filter((c) => c !== "Income" && c !== "Transfer")
                      .map((c) => (
                        <option key={c} value={c}>
                          Net against {c} spending
                        </option>
                      ))}
                  </select>
                  <p className="text-[10px] text-slate-500">
                    Instead of inflating Income, subtracts this inflow from the chosen expense category and total monthly spending.
                  </p>
                </div>
              ) : null}

              {/* Custom #Tags editor */}
              <div className="space-y-1.5">
                <label className="flex items-center gap-1 text-[11px] uppercase tracking-wider text-slate-500">
                  <Hash className="w-3 h-3 text-sky-600" />
                  Tags (e.g. trip, reimbursable, tax)
                </label>
                {editTags.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {editTags.map((t) => (
                      <span
                        key={t}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-300 text-sky-700 font-mono text-[11px]"
                      >
                        #{t}
                        <button
                          type="button"
                          onClick={() => setEditTags((prev) => prev.filter((x) => x !== t))}
                          className="hover:text-slate-900 cursor-pointer"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </span>
                    ))}
                  </div>
                ) : null}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    value={editTagDraft}
                    onChange={(e) => setEditTagDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === ",") {
                        e.preventDefault();
                        const cleaned = editTagDraft.replace(/^#/, "").trim().toLowerCase();
                        if (cleaned && !editTags.includes(cleaned)) {
                          setEditTags((prev) => [...prev, cleaned]);
                        }
                        setEditTagDraft("");
                      }
                    }}
                    placeholder="Type tag and press Enter..."
                    className="flex-1 px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const cleaned = editTagDraft.replace(/^#/, "").trim().toLowerCase();
                      if (cleaned && !editTags.includes(cleaned)) {
                        setEditTags((prev) => [...prev, cleaned]);
                      }
                      setEditTagDraft("");
                    }}
                    className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 cursor-pointer"
                  >
                    + Add
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-[11px] uppercase tracking-wider text-slate-500 mb-1">
                  Personal Note
                </label>
                <input
                  type="text"
                  value={editNotes}
                  onChange={(e) => setEditNotes(e.target.value)}
                  placeholder="Optional memo..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 placeholder-slate-400 outline-none"
                />
              </div>

              {/* Shared Expense / "Owed Back" IOU editor for positive active charges */}
              {editingTx.amount > 0 && !editIsTransfer && !editIsExcluded ? (
                <div className="p-3 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <label className="flex items-center gap-1.5 text-[11px] font-semibold text-teal-800">
                      <Users className="w-3.5 h-3.5" />
                      Split / Owed Back (IOU)
                    </label>
                    <div className="flex items-center gap-1">
                      {[
                        ["50%", 0.5],
                        ["1/3", 1 / 3],
                        ["1/4", 0.25],
                        ["100%", 1],
                      ].map(([label, mult]) => (
                        <button
                          key={String(label)}
                          type="button"
                          onClick={() =>
                            setEditIouOwed(
                              (editingTx.amount * Number(mult)).toFixed(2)
                            )
                          }
                          className="px-1.5 py-0.5 rounded bg-white border border-teal-200 hover:bg-teal-100 text-[10px] font-mono text-teal-800 cursor-pointer"
                        >
                          {label}
                        </button>
                      ))}
                      {editIouOwed ? (
                        <button
                          type="button"
                          onClick={() => {
                            setEditIouOwed("");
                            setEditIouPerson("");
                          }}
                          className="px-1.5 py-0.5 rounded bg-white border border-slate-200 text-[10px] text-slate-500 hover:text-rose-600 cursor-pointer"
                        >
                          Clear
                        </button>
                      ) : null}
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="number"
                      min="0"
                      max={editingTx.amount}
                      step="0.01"
                      value={editIouOwed}
                      onChange={(e) => setEditIouOwed(e.target.value)}
                      placeholder="Amount owed ($)"
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-teal-200 font-mono text-slate-900 placeholder-slate-400 outline-none"
                    />
                    <input
                      type="text"
                      value={editIouPerson}
                      onChange={(e) => setEditIouPerson(e.target.value)}
                      placeholder="From whom (e.g. Bryan)"
                      className="px-2.5 py-1.5 rounded-lg bg-white border border-teal-200 text-slate-900 placeholder-slate-400 outline-none"
                    />
                  </div>
                  <p className="text-[10px] text-teal-800/80">
                    Nets your category &amp; monthly spend to{" "}
                    <strong className="font-mono">
                      {formatCurrency(
                        Math.max(0, editingTx.amount - (Number(editIouOwed) || 0))
                      )}
                    </strong>{" "}
                    while tracking what you&apos;re owed until Zelle/Venmo settles.
                  </p>
                </div>
              ) : null}

              {/* One-click Track as Recurring */}
              {!editIsTransfer && !editIsExcluded ? (
                <button
                  type="button"
                  disabled={markingRecurring}
                  onClick={() => void handleMarkAsRecurring()}
                  className="w-full py-2 px-3 rounded-lg bg-sky-50 hover:bg-sky-100 border border-sky-200 text-sky-700 text-xs font-medium inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                >
                  <CalendarPlus className="w-3.5 h-3.5" />
                  <span>
                    {markingRecurring
                      ? "Adding to Recurring..."
                      : "Track as Monthly Recurring Bill / Paycheck"}
                  </span>
                </button>
              ) : null}
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-slate-200">
              {editingTx.source !== "plaid" ? (
                <button
                  type="button"
                  onClick={() => void handleDeleteTx(editingTx.id)}
                  className="px-2.5 py-1.5 rounded-lg text-rose-600 hover:bg-rose-50 text-xs inline-flex items-center gap-1 cursor-pointer"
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
                  className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => void handleSaveEdit()}
                  disabled={savingEdit}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold text-xs inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <Check className="w-3.5 h-3.5" />
                  {savingEdit ? "Saving..." : "Save"}
                </button>
              </div>
            </div>
          </div>
        </ModalOverlay>
      ) : null}

      {/* Custom Categories Manager Modal */}
      {catManagerOpen ? (
        <ModalOverlay onClose={() => setCatManagerOpen(false)} ariaLabel="Manage custom categories">
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Tag className="w-4 h-4 text-pink-600" />
                <h3 className="text-sm font-semibold text-slate-900">Manage Custom Categories</h3>
              </div>
              <button
                type="button"
                onClick={() => setCatManagerOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateCategory} className="space-y-3 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  required
                  value={newCatName}
                  onChange={(e) => setNewCatName(e.target.value)}
                  placeholder="e.g. Pets, Coffee, Family Support, Gifts"
                  className="flex-1 px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
                <button
                  type="submit"
                  disabled={savingCat}
                  className="px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
                >
                  Add
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                {CUSTOM_COLOR_SWATCHES.map((c) => (
                  <button
                    key={c}
                    type="button"
                    onClick={() => setNewCatColor(c)}
                    className={`w-5 h-5 rounded-full cursor-pointer ${
                      newCatColor === c ? "ring-2 ring-slate-900 scale-110" : "opacity-75"
                    }`}
                    style={{ backgroundColor: c }}
                  />
                ))}
              </div>
            </form>

            <div className="space-y-2 max-h-60 overflow-y-auto">
              <div className="text-[10px] uppercase tracking-wider text-slate-500">
                Your Custom Categories ({customCategories.length})
              </div>
              {customCategories.length === 0 ? (
                <p className="text-slate-500 py-2">No custom categories yet.</p>
              ) : (
                customCategories.map((cat) => (
                  <div
                    key={cat.name}
                    className="flex items-center justify-between px-3 py-2 rounded-lg bg-slate-50 border border-slate-200"
                  >
                    <span className="inline-flex items-center gap-2 text-slate-700 font-medium">
                      <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: cat.color }} />
                      {cat.name}
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCategory(cat.name)}
                      className="p-1 rounded text-slate-500 hover:text-rose-700 cursor-pointer"
                      title="Delete custom category"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))
              )}

              <div className="pt-2 text-[10px] uppercase tracking-wider text-slate-500">
                Built-in Categories ({CATEGORIES.length})
              </div>
              <div className="flex flex-wrap gap-1.5">
                {CATEGORIES.map((c) => (
                  <span
                    key={c}
                    className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-500 text-[10px]"
                  >
                    {c}
                  </span>
                ))}
              </div>
            </div>
          </div>
        </ModalOverlay>
      ) : null}

      {/* Auto-Categorization Rules Manager Modal */}
      {rulesManagerOpen ? (
        <ModalOverlay onClose={() => setRulesManagerOpen(false)} ariaLabel="Manage auto-categorization rules">
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-indigo-600" />
                <h3 className="text-sm font-semibold text-slate-900">Auto-Categorization Rules</h3>
              </div>
              <button
                type="button"
                onClick={() => setRulesManagerOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreateRule} className="space-y-2.5 p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  required
                  value={newRulePattern}
                  onChange={(e) => setNewRulePattern(e.target.value)}
                  placeholder="Merchant keyword (e.g. honda pmt)"
                  className="sm:col-span-6 px-3 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                />
                <select
                  value={newRuleCategory}
                  onChange={(e) => setNewRuleCategory(e.target.value)}
                  className="sm:col-span-4 px-2.5 py-2 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                >
                  {allCategories.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
                <button
                  type="submit"
                  disabled={savingRule}
                  className="sm:col-span-2 px-3 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
                >
                  Add
                </button>
              </div>

              {newRulePreview ? (
                <div className="pt-1.5 border-t border-slate-200/80 space-y-1.5">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className={newRulePreview.totalMatches > 0 ? "text-emerald-700 font-medium" : "text-slate-500"}>
                      {newRulePreview.totalMatches > 0
                        ? `Matches ${newRulePreview.totalMatches} existing transaction${newRulePreview.totalMatches === 1 ? "" : "s"} across ${newRulePreview.distinctMerchants.length} merchant${newRulePreview.distinctMerchants.length === 1 ? "" : "s"}`
                        : "No existing matches yet (will apply to future syncs)"}
                    </span>
                    {newRulePreview.distinctMerchants.length > 1 ? (
                      <span className="text-[10px] text-amber-700 font-medium">
                        Check multiple merchants!
                      </span>
                    ) : null}
                  </div>
                  {newRulePreview.samples.length > 0 ? (
                    <div className="flex flex-wrap gap-1">
                      {newRulePreview.samples.map((m) => (
                        <span
                          key={m.id}
                          className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[10px] text-slate-600"
                        >
                          {m.merchantName || m.name} • {m.category} • {formatCurrency(Math.abs(m.amount))}
                        </span>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}
            </form>

            <div className="space-y-2 max-h-64 overflow-y-auto">
              {rules.length === 0 ? (
                <p className="text-slate-500 text-center py-6">
                  No rules saved yet. Add one above or check &quot;Always categorize&quot; when editing any transaction.
                </p>
              ) : (
                rules.map((rule) => {
                  const catColor = getCategoryColor(rule.category, customCategories);
                  const ruleMatchCount = ruleMatchCounts.get(rule.id) ?? 0;
                  return (
                    <div
                      key={rule.id}
                      className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-lg bg-slate-50 border border-slate-200"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setRulesManagerOpen(false);
                          setSearch(rule.pattern);
                          setScope("all");
                        }}
                        title="Click to inspect all matching transactions"
                        className="flex items-center gap-2 min-w-0 text-left cursor-pointer hover:opacity-80"
                      >
                        <span className="font-mono text-slate-700 truncate">
                          &quot;{rule.pattern}&quot;
                        </span>
                        <span className="text-slate-500">→</span>
                        <span
                          className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-medium text-slate-800 border shrink-0"
                          style={{
                            backgroundColor: `${catColor}18`,
                            borderColor: `${catColor}45`,
                          }}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full"
                            style={{ backgroundColor: catColor }}
                          />
                          {rule.category}
                        </span>
                        <span className="text-[10px] font-mono text-slate-400 shrink-0">
                          ({ruleMatchCount})
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteRule(rule.id)}
                        className="p-1 rounded text-slate-500 hover:text-rose-700 cursor-pointer"
                        title="Delete rule"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </ModalOverlay>
      ) : null}

      {/* Add Manual Transaction Modal */}
      {addOpen ? (
        <ModalOverlay onClose={() => setAddOpen(false)} ariaLabel="Add manual transaction">
          <form
            onSubmit={handleAddManual}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">Add Manual Transaction</h3>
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
                onClick={() => setAddType("expense")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addType === "expense" ? "bg-rose-100 text-rose-700 border border-rose-300" : "text-slate-500"
                }`}
              >
                Expense (-)
              </button>
              <button
                type="button"
                onClick={() => setAddType("income")}
                className={`py-1.5 rounded-md font-medium cursor-pointer ${
                  addType === "income" ? "bg-emerald-100 text-emerald-700 border border-emerald-300" : "text-slate-500"
                }`}
              >
                Income (+)
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Date</label>
                <input
                  type="date"
                  required
                  value={addDate}
                  onChange={(e) => setAddDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Amount ($)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0.01"
                  required
                  value={addAmount}
                  onChange={(e) => setAddAmount(e.target.value)}
                  placeholder="45.00"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none font-mono"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Merchant / Description</label>
              <input
                type="text"
                required
                value={addName}
                onChange={(e) => setAddName(e.target.value)}
                placeholder={addType === "income" ? "Freelance Payment" : "Trader Joe's"}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              {addType === "expense" ? (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Category</label>
                  <select
                    value={addCategory}
                    onChange={(e) => setAddCategory(e.target.value as CategoryName)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                  >
                    {allCategories
                      .filter((c) => c !== "Income")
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

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Account</label>
                <select
                  value={addAccountId}
                  onChange={(e) => setAddAccountId(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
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
              <label className="block text-[11px] text-slate-500 mb-1">Note (optional)</label>
              <input
                type="text"
                value={addNotes}
                onChange={(e) => setAddNotes(e.target.value)}
                placeholder="Split with friend..."
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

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
                disabled={submittingAdd}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
              >
                {submittingAdd ? "Adding..." : "Add Transaction"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}

      {/* CSV Import Modal */}
      {csvOpen ? (
        <ModalOverlay onClose={() => setCsvOpen(false)} ariaLabel="Import bank CSV statement">
          <form
            onSubmit={handleImportCsv}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="w-4 h-4 text-sky-600" />
                <h3 className="text-sm font-semibold text-slate-900">Import Bank / Card CSV Statement</h3>
              </div>
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-slate-500">
              Works with Chase, Amex, Apple Card, Bank of America, Capital One, and Discover CSV exports. Re-importing the same CSV safely skips duplicates.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">Account Name</label>
                <input
                  type="text"
                  required
                  value={csvAccountName}
                  onChange={(e) => setCsvAccountName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Account Type</label>
                <select
                  value={csvAccountType}
                  onChange={(e) => setCsvAccountType(e.target.value as "depository" | "credit")}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                >
                  <option value="credit">Credit Card</option>
                  <option value="depository">Checking / Savings</option>
                </select>
              </div>
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Choose CSV File</label>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = "";
                  if (!file) return;
                  if (file.size > 5 * 1024 * 1024) {
                    onNotify("CSV file is too large (max 5 MB).", "error");
                    return;
                  }
                  setCsvFileName(file.name);
                  file
                    .text()
                    .then((txt) => setCsvText(txt))
                    .catch(() => {
                      setCsvFileName("");
                      setCsvText("");
                      onNotify("Could not read CSV file. Please try another file.", "error");
                    });
                }}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-dashed border-slate-300 text-slate-600 file:mr-3 file:px-2.5 file:py-1 file:rounded file:border-0 file:bg-slate-100 file:text-slate-700 cursor-pointer"
              />
              {csvFileName ? (
                <p className="text-[11px] text-emerald-600 mt-1">
                  Loaded {csvFileName} ({csvText.split("\n").length} lines)
                </p>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Amount Sign Detection</label>
              <select
                value={csvInvert}
                onChange={(e) => setCsvInvert(e.target.value as "auto" | "yes" | "no")}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              >
                <option value="auto">Auto-detect (Recommended — handles Chase, Amex, BoA, Apple Card)</option>
                <option value="yes">Negative numbers are expenses (Chase / BoA checking style)</option>
                <option value="no">Positive numbers are expenses (Amex / Apple Card style)</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setCsvOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={importingCsv || !csvText.trim()}
                className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-white shadow-sm shadow-sky-600/20 font-semibold cursor-pointer disabled:opacity-50"
              >
                {importingCsv ? "Importing..." : "Import Transactions"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
