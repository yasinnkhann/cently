"use client";

import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeftRight,
  ArrowUpRight,
  Briefcase,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Coins,
  CreditCard,
  Eye,
  EyeOff,
  Home,
  Landmark,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  TrendingUp,
  Wallet,
  X,
} from "lucide-react";
import type {
  AccountLiabilityRecord,
  AccountRecord,
  CardTrackersSummary,
  CashYieldSummary,
  CreditHealthSummary,
  EmergencyFundSummary,
  FinancialGoalRecord,
  InvestmentHoldingRecord,
  InvestmentInsightsSummary,
  InvestmentTransactionRecord,
  ManualAssetKind,
  ManualAssetRecord,
  ManualAssetSubtype,
  NetWorthInsightsSummary,
  NetWorthSnapshotRecord,
  NetWorthSummary,
  PlaidItemRecord,
  PlaidStatusInfo,
  RecurringStream,
  RothSettingsRecord,
  SafeToSpendSummary,
  TransactionRecord,
} from "@/types/finance";
import PlaidLinkButton from "@/components/PlaidLinkButton";
import { fetchJson } from "@/lib/http";
import InvestmentRothSection from "@/components/InvestmentRothSection";
import CardTrackerSection from "@/components/CardTrackerSection";
import { NetWorthHistoryChart } from "@/components/Charts";
import {
  classifyTaxBucket,
  computeHysaSweepPlan,
  computeLiquidCashSplit,
  formatMonthLabel,
  getMatchingManualAssetTransactions,
} from "@/lib/analyticsCore";
import { computeDebtPayoffPlan } from "@/lib/cashflowPlanner";
import {
  formatAccountMaskSuffix,
  formatRelativeTime,
  formatSecurityTypeLabel,
  formatShortDate,
  getLocalIsoDate,
} from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import ModalOverlay from "@/components/ModalOverlay";

interface AccountsViewProps {
  plaidStatus: PlaidStatusInfo;
  items: PlaidItemRecord[];
  accounts: AccountRecord[];
  manualAssets: ManualAssetRecord[];
  transactions?: TransactionRecord[];
  holdings: InvestmentHoldingRecord[];
  investmentTransactions?: InvestmentTransactionRecord[];
  rothSettings?: RothSettingsRecord;
  investmentInsights?: InvestmentInsightsSummary;
  liabilities: AccountLiabilityRecord[];
  netWorth: NetWorthSummary;
  netWorthHistory: NetWorthSnapshotRecord[];
  netWorthInsights?: NetWorthInsightsSummary;
  cashYield?: CashYieldSummary;
  emergencyRunway?: EmergencyFundSummary;
  safeToSpend?: SafeToSpendSummary;
  creditHealth?: CreditHealthSummary;
  cardTrackers?: CardTrackersSummary;
  goals?: FinancialGoalRecord[];
  recurringExpenses?: RecurringStream[];
  section?: "balances" | "investments" | "credit_debt";
  onSectionChange?: (sec: "balances" | "investments" | "credit_debt") => void;
  onOpenSettings?: () => void;
  onInspectAccount?: (accountId: string) => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

const SUBTYPE_LABELS: Record<ManualAssetSubtype, string> = {
  real_estate: "Real Estate / Home",
  vehicle: "Vehicle",
  retirement: "401(k) / IRA / Brokerage",
  crypto: "Crypto",
  cash: "Cash / Other Savings",
  mortgage: "Mortgage",
  student_loan: "Student Loan",
  auto_loan: "Auto Loan",
  other: "Other",
};

const ASSET_SUBTYPES: ManualAssetSubtype[] = [
  "real_estate",
  "retirement",
  "vehicle",
  "crypto",
  "cash",
  "other",
];

const LIABILITY_SUBTYPES: ManualAssetSubtype[] = [
  "mortgage",
  "student_loan",
  "auto_loan",
  "other",
];

export default function AccountsView({
  plaidStatus,
  items,
  accounts,
  manualAssets,
  transactions = [],
  holdings,
  investmentTransactions = [],
  rothSettings,
  investmentInsights,
  liabilities,
  netWorth,
  netWorthHistory,
  netWorthInsights,
  cashYield,
  emergencyRunway,
  safeToSpend,
  creditHealth,
  cardTrackers,
  goals = [],
  recurringExpenses = [],
  section,
  onSectionChange,
  onOpenSettings,
  onInspectAccount,
  onRefresh,
  onNotify,
}: AccountsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const confirm = useConfirm();
  const [localSection, setLocalSection] = useState<"balances" | "investments" | "credit_debt">(
    "balances"
  );
  const activeSection = section ?? localSection;
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);
  const [syncingAllBanks, setSyncingAllBanks] = useState(false);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [togglingAccId, setTogglingAccId] = useState<string | null>(null);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [accNicknameInput, setAccNicknameInput] = useState("");
  const [accApyInput, setAccApyInput] = useState("");
  const [savingAccName, setSavingAccName] = useState(false);
  const [applyingApyAccId, setApplyingApyAccId] = useState<string | null>(null);
  const [sweepReserveMonths, setSweepReserveMonths] = useState<number>(1);

  const hysaSweepPlan = useMemo(
    () =>
      cashYield
        ? computeHysaSweepPlan({
            cashYield,
            emergencyRunway,
            safeToSpend,
            reserveMonths: sweepReserveMonths,
            inFlightTransferAmount: netWorthInsights?.inFlightTransferAmount ?? 0,
          })
        : null,
    [cashYield, emergencyRunway, safeToSpend, sweepReserveMonths, netWorthInsights]
  );

  const cashYieldByAcc = useMemo(
    () => new Map((cashYield?.accounts ?? []).map((item) => [item.accountId, item])),
    [cashYield]
  );

  const liabilityByAcc = new Map(liabilities.map((l) => [l.accountId, l]));
  const [holdingsBucketFilter, setHoldingsBucketFilter] = useState<
    "all" | "tax_free" | "tax_deferred" | "taxable"
  >("all");
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const holdingsWithCoreCash = useMemo(() => {
    const sumByAcc = new Map<string, number>();
    for (const h of holdings) {
      sumByAcc.set(h.accountId, (sumByAcc.get(h.accountId) ?? 0) + h.value);
    }
    const impliedRows: InvestmentHoldingRecord[] = [];
    for (const acc of accounts) {
      if (acc.hidden || acc.type !== "investment") continue;
      const implied = acc.currentBalance - (sumByAcc.get(acc.id) ?? 0);
      if (implied > 0.01) {
        const rounded = Number(implied.toFixed(2));
        impliedRows.push({
          id: `implied-core-${acc.id}`,
          accountId: acc.id,
          accountName: acc.name,
          accountSubtype: acc.subtype,
          securityId: `core-${acc.id}`,
          ticker: "CASH",
          name: "Core Settlement Cash",
          type: "cash",
          quantity: rounded,
          price: 1,
          value: rounded,
          costBasis: rounded,
          gainLoss: null,
          isoCurrencyCode: acc.isoCurrencyCode || "USD",
          updatedAt: acc.updatedAt,
        });
      }
    }
    return [...holdings, ...impliedRows];
  }, [holdings, accounts]);
  const filteredHoldings = useMemo(() => {
    if (holdingsBucketFilter === "all") return holdingsWithCoreCash;
    return holdingsWithCoreCash.filter((h) => {
      const acc = accById.get(h.accountId);
      const bucket = acc
        ? classifyTaxBucket(acc)
        : classifyTaxBucket({ name: h.accountName, subtype: h.accountSubtype ?? null });
      return bucket === holdingsBucketFilter;
    });
  }, [holdingsWithCoreCash, holdingsBucketFilter, accById]);
  const totalHoldingsValue = filteredHoldings.reduce((s, h) => s + h.value, 0);

  const [payoffStrategy, setPayoffStrategy] = useState<"avalanche" | "snowball">("avalanche");
  const [extraMonthlyStr, setExtraMonthlyStr] = useState("250");

  // Hydrate sub-tab from URL (uncontrolled fallback) & saved extra debt payment from localStorage
  useEffect(() => {
    try {
      if (!section) {
        const sp = new URLSearchParams(window.location.search);
        const sec = sp.get("section");
        if (sec === "balances" || sec === "investments" || sec === "credit_debt") {
          setLocalSection(sec);
        }
      }
      const savedExtra = localStorage.getItem("cently_debt_extra_monthly");
      if (savedExtra !== null && /^\d+(\.\d+)?$/.test(savedExtra)) {
        setExtraMonthlyStr(savedExtra);
      }
    } catch {
      // Ignore storage/URL errors
    }
  }, [section]);

  const handleSelectSection = (sec: "balances" | "investments" | "credit_debt") => {
    if (onSectionChange) {
      onSectionChange(sec);
      return;
    }
    setLocalSection(sec);
    try {
      const url = new URL(window.location.href);
      if (sec === "balances") url.searchParams.delete("section");
      else url.searchParams.set("section", sec);
      window.history.pushState({}, "", url.pathname + url.search + url.hash);
    } catch {
      // Ignore URL errors
    }
  };

  const handleExtraMonthlyChange = (val: string) => {
    setExtraMonthlyStr(val);
    try {
      if (val.trim() === "") localStorage.removeItem("cently_debt_extra_monthly");
      else localStorage.setItem("cently_debt_extra_monthly", val.trim());
    } catch {
      // Ignore storage errors
    }
  };

  const cashSplit = useMemo(() => computeLiquidCashSplit(accounts), [accounts]);
  const netWorthDelta = useMemo(() => {
    if (netWorthHistory.length < 2) return null;
    const latest = netWorthHistory[netWorthHistory.length - 1];
    const cutoffDt = new Date(`${latest.date}T00:00:00Z`);
    cutoffDt.setUTCDate(cutoffDt.getUTCDate() - 30);
    const cutoffIso = cutoffDt.toISOString().slice(0, 10);
    let baseline = netWorthHistory[0];
    let label = "since start";
    for (const pt of netWorthHistory) {
      if (pt.date <= cutoffIso) {
        baseline = pt;
        label = "30d";
      } else {
        break;
      }
    }
    if (baseline.date === latest.date) return null;
    return { amount: latest.netWorth - baseline.netWorth, label };
  }, [netWorthHistory]);
  const manualTotals = useMemo(() => {
    let assets = 0;
    let debt = 0;
    for (const m of manualAssets) {
      if (m.kind === "liability") debt += m.balance;
      else assets += m.balance;
    }
    return { assets, debt };
  }, [manualAssets]);
  const realPlaidItems = useMemo(
    () =>
      items.filter(
        (i) => !i.isDemo && i.itemId !== "manual_item" && i.itemId !== "csv_imports_item"
      ),
    [items]
  );
  const missingApyAccounts = useMemo(
    () =>
      accounts
        .filter(
          (a) =>
            !a.hidden &&
            a.type === "depository" &&
            a.currentBalance > 0 &&
            (a.apy === null || a.apy === undefined) &&
            ((a.subtype ?? "").toLowerCase() !== "checking" || a.currentBalance >= 5000)
        )
        .sort((a, b) => {
          const aSav =
            (a.subtype ?? "").toLowerCase().includes("saving") ||
            (a.subtype ?? "").toLowerCase().includes("money market")
              ? 0
              : 1;
          const bSav =
            (b.subtype ?? "").toLowerCase().includes("saving") ||
            (b.subtype ?? "").toLowerCase().includes("money market")
              ? 0
              : 1;
          if (aSav !== bSav) return aSav - bSav;
          return b.currentBalance - a.currentBalance;
        }),
    [accounts]
  );
  const debtPlan = useMemo(
    () =>
      computeDebtPayoffPlan({
        accounts,
        liabilities,
        manualAssets,
        goals,
        recurringExpenses,
        strategy: payoffStrategy,
        extraMonthly: Math.max(0, Number(extraMonthlyStr) || 0),
      }),
    [accounts, liabilities, manualAssets, goals, recurringExpenses, payoffStrategy, extraMonthlyStr]
  );

  // Manual Asset / Liability modal state
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<ManualAssetRecord | null>(null);
  const [assetKind, setAssetKind] = useState<ManualAssetKind>("asset");
  const [assetName, setAssetName] = useState("");
  const [assetSubtype, setAssetSubtype] = useState<ManualAssetSubtype>("retirement");
  const [assetBalance, setAssetBalance] = useState("");
  const [assetPaymentMatch, setAssetPaymentMatch] = useState("");
  const [assetBalanceAsOfDate, setAssetBalanceAsOfDate] = useState("");
  const [assetNotes, setAssetNotes] = useState("");
  const [savingAsset, setSavingAsset] = useState(false);

  const assetPaymentPreview = useMemo(() => {
    if (!assetModalOpen || assetPaymentMatch.trim().length < 2) return null;
    const matched = getMatchingManualAssetTransactions(
      { paymentMatch: assetPaymentMatch, balanceAsOfDate: assetBalanceAsOfDate || null },
      transactions
    );
    const total = Number(matched.reduce((s, t) => s + Math.abs(t.amount), 0).toFixed(2));
    const anchor = Number(assetBalance);
    const liveBalance = Number.isFinite(anchor)
      ? assetKind === "liability"
        ? Number(Math.max(0, anchor - total).toFixed(2))
        : Number(Math.max(0, anchor + total).toFixed(2))
      : null;
    return { matched, total, liveBalance };
  }, [assetModalOpen, assetPaymentMatch, assetBalanceAsOfDate, assetBalance, assetKind, transactions]);

  // Synced card / loan liability override modal
  const [editingLiabAcc, setEditingLiabAcc] = useState<AccountRecord | null>(null);
  const [liabAprInput, setLiabAprInput] = useState("");
  const [liabMinInput, setLiabMinInput] = useState("");
  const [liabDueInput, setLiabDueInput] = useState("");
  const [liabStmtInput, setLiabStmtInput] = useState("");
  const [savingLiab, setSavingLiab] = useState(false);

  const openEditLiability = (acc: AccountRecord) => {
    const existing = liabilityByAcc.get(acc.id);
    setEditingLiabAcc(acc);
    setLiabAprInput(existing?.apr !== null && existing?.apr !== undefined ? String(existing.apr) : "");
    setLiabMinInput(
      existing?.minimumPayment !== null && existing?.minimumPayment !== undefined
        ? String(existing.minimumPayment)
        : ""
    );
    setLiabDueInput(existing?.nextDueDate ?? "");
    setLiabStmtInput(
      existing?.lastStatementBalance !== null && existing?.lastStatementBalance !== undefined
        ? String(existing.lastStatementBalance)
        : ""
    );
  };

  const handleSaveLiability = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingLiabAcc) return;
    setSavingLiab(true);
    try {
      await fetchJson(`/api/accounts/${editingLiabAcc.id}/liability`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          apr: liabAprInput.trim() === "" ? null : Number(liabAprInput),
          minimumPayment: liabMinInput.trim() === "" ? null : Number(liabMinInput),
          nextDueDate: liabDueInput.trim() || null,
          lastStatementBalance: liabStmtInput.trim() === "" ? null : Number(liabStmtInput),
        }),
        fallbackError: "Failed to save loan/card terms",
      });
      setEditingLiabAcc(null);
      await onRefresh();
      onNotify(`Updated terms for ${editingLiabAcc.name}`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save terms", "error");
    } finally {
      setSavingLiab(false);
    }
  };

  const handleResetLiability = async (acc: AccountRecord) => {
    setSavingLiab(true);
    try {
      await fetchJson(`/api/accounts/${acc.id}/liability`, {
        method: "DELETE",
        fallbackError: "Failed to reset terms",
      });
      setEditingLiabAcc(null);
      await onRefresh();
      onNotify(`Reset ${acc.name} terms to bank sync on next refresh`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to reset terms", "error");
    } finally {
      setSavingLiab(false);
    }
  };

  const openAddAsset = (kind: ManualAssetKind = "asset") => {
    setEditingAsset(null);
    setAssetKind(kind);
    setAssetName("");
    setAssetSubtype(kind === "asset" ? "retirement" : "student_loan");
    setAssetBalance("");
    setAssetPaymentMatch("");
    setAssetBalanceAsOfDate(getLocalIsoDate());
    setAssetNotes("");
    setAssetModalOpen(true);
  };

  const openEditAsset = (asset: ManualAssetRecord) => {
    setEditingAsset(asset);
    setAssetKind(asset.kind);
    setAssetName(asset.name);
    setAssetSubtype(asset.subtype);
    setAssetBalance(String(asset.baseBalance ?? asset.balance));
    setAssetPaymentMatch(asset.paymentMatch ?? "");
    setAssetBalanceAsOfDate(asset.balanceAsOfDate ?? "");
    setAssetNotes(asset.notes ?? "");
    setAssetModalOpen(true);
  };

  const handleSaveManualAsset = async (e: React.FormEvent) => {
    e.preventDefault();
    const bal = Number(assetBalance);
    if (!assetName.trim() || !Number.isFinite(bal) || bal < 0) {
      onNotify("Enter a name and valid non-negative value", "error");
      return;
    }
    setSavingAsset(true);
    try {
      const url = editingAsset ? `/api/manual-assets/${editingAsset.id}` : "/api/manual-assets";
      const method = editingAsset ? "PATCH" : "POST";
      await fetchJson(url, {
        method,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: assetName.trim(),
          kind: assetKind,
          subtype: assetSubtype,
          balance: bal,
          paymentMatch: assetPaymentMatch.trim() || null,
          balanceAsOfDate: assetBalanceAsOfDate.trim() || null,
          notes: assetNotes.trim() || null,
        }),
        fallbackError: "Failed to save",
      });
      setAssetModalOpen(false);
      await onRefresh();
      onNotify(
        editingAsset ? `Updated ${assetName.trim()}` : `Added ${assetName.trim()} to Net Worth`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save", "error");
    } finally {
      setSavingAsset(false);
    }
  };

  const handleDeleteManualAsset = async (asset: ManualAssetRecord) => {
    const ok = await confirm({
      title: `Remove ${asset.kind === "liability" ? "liability" : "asset"}`,
      message: `Remove "${asset.name}" from Net Worth?`,
      confirmLabel: "Remove",
    });
    if (!ok) return;
    try {
      const res = await fetch(`/api/manual-assets/${asset.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Delete failed");
      await onRefresh();
      onNotify(`Removed ${asset.name}`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to remove", "error");
    }
  };

  const handleToggleAccountHidden = async (acc: AccountRecord) => {
    setTogglingAccId(acc.id);
    try {
      const res = await fetch(`/api/accounts/${acc.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hidden: !acc.hidden }),
      });
      if (!res.ok) throw new Error("Failed to update account visibility");
      await onRefresh();
      onNotify(
        !acc.hidden
          ? `Excluded ${acc.name} from Net Worth`
          : `Included ${acc.name} in Net Worth`,
        "info"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setTogglingAccId(null);
    }
  };

  const openRenameAccount = (acc: AccountRecord) => {
    setEditingAccId(acc.id);
    setAccNicknameInput(acc.customName ?? acc.name);
    setAccApyInput(acc.apy !== null && acc.apy !== undefined ? String(acc.apy) : "");
  };

  const handleSaveAccountChanges = async (
    acc: AccountRecord,
    opts?: { resetName?: boolean }
  ) => {
    const trimmed = opts?.resetName ? "" : accNicknameInput.trim();
    const apyStr = accApyInput.trim();
    let apyPayload: number | null | undefined;
    if (acc.type === "depository") {
      if (apyStr === "") {
        apyPayload = null;
      } else {
        const parsed = Number(apyStr);
        if (!Number.isFinite(parsed) || parsed < 0 || parsed > 50) {
          onNotify("APY must be between 0% and 50%", "error");
          return;
        }
        apyPayload = parsed;
      }
    }

    setSavingAccName(true);
    try {
      await fetchJson(`/api/accounts/${acc.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          customName: trimmed || null,
          ...(acc.type === "depository" ? { apy: apyPayload } : {}),
        }),
        fallbackError: "Failed to update account",
      });
      setEditingAccId(null);
      await onRefresh();
      onNotify(
        opts?.resetName
          ? `Restored bank name "${acc.originalName || acc.name}"`
          : `Saved updates for "${trimmed || acc.originalName || acc.name}"`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setSavingAccName(false);
    }
  };

  const handleQuickApplyApy = async (accountId: string, accountName: string, newApy: number) => {
    setApplyingApyAccId(accountId);
    try {
      await fetchJson(`/api/accounts/${accountId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ apy: Number(newApy.toFixed(2)) }),
        fallbackError: "Failed to update APY",
      });
      await onRefresh();
      onNotify(`Updated ${accountName} APY to ${newApy.toFixed(2)}%`, "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Update failed", "error");
    } finally {
      setApplyingApyAccId(null);
    }
  };

  const handleSyncItem = async (itemId: string) => {
    setSyncingItemId(itemId);
    try {
      const data = await fetchJson<{
        results?: Array<{ institutionName?: string; added?: number; modified?: number }>;
      }>("/api/plaid/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ itemId }),
        fallbackError: "Sync failed",
      });
      const first = data.results?.[0];
      await onRefresh();
      onNotify(
        first
          ? `Synced ${first.institutionName}: +${first.added} new, ${first.modified} updated`
          : "Sync complete",
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Sync failed", "error");
    } finally {
      setSyncingItemId(null);
    }
  };

  const handleSyncAllBanks = async () => {
    setSyncingAllBanks(true);
    try {
      const data = await fetchJson<{
        results?: Array<{ added?: number; modified?: number }>;
        errors?: string[];
      }>("/api/plaid/sync", {
        method: "POST",
        fallbackError: "Sync failed",
      });
      await onRefresh();
      const totalAdded = (data.results ?? []).reduce((s, r) => s + (r.added ?? 0), 0);
      if ((data.errors?.length ?? 0) > 0) {
        onNotify(`Synced with warnings: ${data.errors!.join("; ")}`, "error");
      } else {
        onNotify(
          `Synced ${data.results?.length ?? 0} bank(s) (+${totalAdded} new transactions)`,
          "success"
        );
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Sync failed", "error");
    } finally {
      setSyncingAllBanks(false);
    }
  };

  const handleDisconnect = async (item: PlaidItemRecord) => {
    const ok = await confirm({
      title: `Disconnect ${item.institutionName}`,
      message: `Disconnect "${item.institutionName}" and remove its synced accounts & transactions?`,
      confirmLabel: "Disconnect",
    });
    if (!ok) {
      return;
    }
    setDeletingItemId(item.id);
    try {
      const res = await fetch(`/api/plaid/items/${item.id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to disconnect");
      await onRefresh();
      onNotify(`Disconnected ${item.institutionName}`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to disconnect", "error");
    } finally {
      setDeletingItemId(null);
    }
  };

  const renderAssetIcon = (subtype: ManualAssetSubtype, kind: ManualAssetKind) => {
    if (subtype === "real_estate" || subtype === "mortgage") return <Home className="w-4 h-4" />;
    if (subtype === "vehicle" || subtype === "auto_loan") return <Car className="w-4 h-4" />;
    if (subtype === "crypto") return <Coins className="w-4 h-4" />;
    if (subtype === "retirement") return <TrendingUp className="w-4 h-4" />;
    if (kind === "liability") return <CreditCard className="w-4 h-4" />;
    return <Building2 className="w-4 h-4" />;
  };

  return (
    <div className="space-y-5">
      {/* Net Worth Summary Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Net Worth</div>
          <div
            className={`text-2xl font-bold font-mono mt-1 ${
              netWorth.netWorth >= 0 ? "text-emerald-600" : "text-rose-600"
            }`}
          >
            {formatCurrency(netWorth.netWorth)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1 flex flex-wrap items-center gap-x-2">
            <span>
              {formatCurrency(netWorth.totalAssets, { decimals: 0 })} assets −{" "}
              {formatCurrency(netWorth.totalLiabilities, { decimals: 0 })} debt
            </span>
            {netWorthDelta ? (
              <span
                className={`font-mono font-medium ${
                  netWorthDelta.amount >= 0 ? "text-emerald-600" : "text-rose-600"
                }`}
              >
                ({formatCurrency(netWorthDelta.amount, { signed: true, decimals: 0 })} {netWorthDelta.label})
              </span>
            ) : null}
          </div>
          {netWorthInsights && netWorthInsights.inFlightTransferAmount >= 500 ? (
            <div
              className="mt-1.5 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 border border-sky-200 text-sky-800 text-[10px] font-medium"
              title={netWorthInsights.inFlightDetail ?? undefined}
            >
              <ArrowLeftRight className="w-3 h-3 shrink-0" />
              <span>
                ~{formatCurrency(netWorthInsights.inFlightTransferAmount, { decimals: 0 })} likely in transit
              </span>
            </div>
          ) : null}
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Liquid Cash</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {formatCurrency(netWorth.liquidCash)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            Chk {formatCurrency(cashSplit.checkingCash, { decimals: 0 })} • Sav{" "}
            {formatCurrency(cashSplit.savingsCash, { decimals: 0 })}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Total Liabilities</div>
          <div className="text-2xl font-bold font-mono text-rose-600 mt-1">
            {formatCurrency(netWorth.totalLiabilities)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            CC {formatCurrency(netWorth.creditDebt, { decimals: 0 })}
            {netWorth.loans + netWorth.manualLiabilities > 0
              ? ` • Loans ${formatCurrency(netWorth.loans + netWorth.manualLiabilities, { decimals: 0 })}`
              : ""}
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Investments</div>
          <div className="text-2xl font-bold font-mono text-indigo-700 mt-1">
            {formatCurrency(netWorth.investments)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {holdingsWithCoreCash.length > 0
              ? `${holdingsWithCoreCash.length} position${holdingsWithCoreCash.length === 1 ? "" : "s"}`
              : "Brokerage & retirement"}
          </div>
        </div>
      </div>

      {/* Sub-Tabs for focused scanning */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div
          role="tablist"
          aria-label="Accounts sections"
          className="inline-flex rounded-xl bg-white border border-slate-200/90 p-1 shadow-2xs text-xs"
        >
          {(
            [
              { id: "balances", label: "Balances" },
              { id: "investments", label: "Investments" },
              { id: "credit_debt", label: "Credit & Debt" },
            ] as const
          ).map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={activeSection === t.id}
              onClick={() => handleSelectSection(t.id)}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer transition-all ${
                activeSection === t.id
                  ? "bg-emerald-50 text-emerald-700 font-semibold shadow-2xs"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>

        {onOpenSettings ? (
          <button
            type="button"
            onClick={onOpenSettings}
            className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-50 border border-slate-200 text-slate-600 hover:text-slate-900 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Settings &amp; Backups</span>
          </button>
        ) : null}
      </div>

      {activeSection === "balances" ? (
      <>
      {/* Historical Net Worth Chart */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Net Worth Over Time</h3>
              <p className="text-[11px] text-slate-500">
                Tracks linked accounts plus manual assets &amp; liabilities across snapshots
              </p>
            </div>
          </div>
        </div>
        {netWorthInsights &&
        (netWorthInsights.inFlightTransferAmount >= 500 ||
          netWorthInsights.addedManualDebtSinceStart >= 100) ? (
          <div className="px-3.5 py-2.5 rounded-xl bg-sky-50/70 border border-sky-200/80 text-[11px] text-sky-950 space-y-1">
            {netWorthInsights.inFlightTransferAmount >= 500 ? (
              <div className="flex items-start gap-2">
                <ArrowLeftRight className="w-3.5 h-3.5 text-sky-700 mt-0.5 shrink-0" />
                <span>
                  <strong>
                    ~{formatCurrency(netWorthInsights.inFlightTransferAmount, { decimals: 0 })} in-flight transfer lag:
                  </strong>{" "}
                  {netWorthInsights.inFlightDetail}
                </span>
              </div>
            ) : null}
            {netWorthInsights.addedManualDebtSinceStart >= 100 ? (
              <div className="flex items-start gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-amber-700 mt-0.5 shrink-0" />
                <span>
                  <strong>
                    {formatCurrency(netWorthInsights.addedManualDebtSinceStart, { decimals: 0 })} added manual debt
                  </strong>
                  {netWorthInsights.addedManualDebtBaselineDate
                    ? ` entered on ${formatShortDate(netWorthInsights.addedManualDebtBaselineDate)}`
                    : ""}
                  : use <strong>Excl. added loan jump</strong> below to see true wealth change before that entry.
                </span>
              </div>
            ) : null}
          </div>
        ) : null}
        <NetWorthHistoryChart history={netWorthHistory} />
      </div>

      {/* Manual Assets & Liabilities (401k, Home, Car, Student Loans, Crypto) */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Home className="w-4 h-4 text-indigo-600" />
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-semibold text-slate-900">Manual Assets &amp; Liabilities</h3>
                {manualTotals.assets > 0 ? (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200">
                    +{formatCurrency(manualTotals.assets, { decimals: 0 })}
                  </span>
                ) : null}
                {manualTotals.debt > 0 ? (
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 border border-rose-200">
                    −{formatCurrency(manualTotals.debt, { decimals: 0 })}
                  </span>
                ) : null}
              </div>
              <p className="text-[11px] text-slate-500">
                Track 401(k)s, home equity, vehicles, crypto, or loans not linked through Plaid
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => openAddAsset("asset")}
              className="px-3 py-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-100 border border-emerald-300 text-emerald-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Asset
            </button>
            <button
              type="button"
              onClick={() => openAddAsset("liability")}
              className="px-3 py-1.5 rounded-lg bg-rose-50 hover:bg-rose-100 border border-rose-300 text-rose-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Liability
            </button>
          </div>
        </div>

        {manualAssets.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
            No manual assets or liabilities added yet. Add a 401(k), vehicle, home value, or loan to get a complete Net Worth picture.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {manualAssets.map((item) => {
              const isDebt = item.kind === "liability";
              const ageDays = item.updatedAt
                ? Math.floor((Date.now() - item.updatedAt) / (1000 * 60 * 60 * 24))
                : 0;
              const isStale = ageDays >= 30;
              return (
                <div
                  key={item.id}
                  className="p-3.5 rounded-xl bg-slate-50 border border-slate-200/90 flex items-center justify-between gap-3 text-xs"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                        isDebt ? "bg-rose-50 text-rose-600" : "bg-indigo-50 text-indigo-600"
                      }`}
                    >
                      {renderAssetIcon(item.subtype, item.kind)}
                    </div>
                    <div className="min-w-0">
                      <div className="font-semibold text-slate-900 truncate">{item.name}</div>
                      <div className="text-[11px] text-slate-500 truncate">
                        {SUBTYPE_LABELS[item.subtype] ?? item.subtype}
                        {item.notes ? ` • ${item.notes}` : ""}
                      </div>
                      {item.paymentMatch ? (
                        <div className="text-[10px] mt-0.5 text-sky-700 font-medium flex flex-wrap items-center gap-1">
                          <span>Auto-sync: &quot;{item.paymentMatch}&quot;</span>
                          {(item.autoSyncedCount ?? 0) > 0 ? (
                            <span className="font-mono text-emerald-700">
                              ({item.kind === "liability" ? "−" : "+"}
                              {formatCurrency(item.autoSyncedPaid ?? 0, { decimals: 2 })} ·{" "}
                              {item.autoSyncedCount} pmt{item.autoSyncedCount === 1 ? "" : "s"} since{" "}
                              {item.balanceAsOfDate ? formatShortDate(item.balanceAsOfDate) : "start"})
                            </span>
                          ) : (
                            <span className="text-slate-400">
                              • Watching{item.balanceAsOfDate ? ` after ${formatShortDate(item.balanceAsOfDate)}` : ""}
                            </span>
                          )}
                        </div>
                      ) : item.updatedAt ? (
                        <div
                          className={`text-[10px] mt-0.5 ${
                            isStale ? "text-amber-700 font-medium" : "text-slate-400"
                          }`}
                        >
                          Updated {formatRelativeTime(item.updatedAt)}
                          {isStale ? " · refresh balance" : ""}
                        </div>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono font-bold text-sm ${
                        isDebt ? "text-rose-700" : "text-emerald-700"
                      }`}
                    >
                      {isDebt ? "-" : "+"}
                      {formatCurrency(item.balance, {
                        decimals: Number.isInteger(item.balance) ? 0 : 2,
                      })}
                    </span>
                    <button
                      type="button"
                      onClick={() => openEditAsset(item)}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                      title="Edit balance"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteManualAsset(item)}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                      title="Delete"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Connected Institutions & Accounts */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Landmark className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">Connected Banks &amp; Accounts</h3>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {realPlaidItems.length > 0 ? (
              <button
                type="button"
                disabled={syncingAllBanks || syncingItemId !== null}
                onClick={() => void handleSyncAllBanks()}
                className="px-3 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 border border-slate-200 text-slate-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncingAllBanks ? "animate-spin" : ""}`} />
                <span>{syncingAllBanks ? "Syncing…" : "Sync All"}</span>
              </button>
            ) : null}
            <PlaidLinkButton
              configured={plaidStatus.configured}
              label="Connect Bank via Plaid"
              onSuccess={(s) => {
                void onRefresh();
                onNotify(`Connected ${s.institutionName} (+${s.added} transactions)`, "success");
              }}
              onError={(msg) => onNotify(msg, "error")}
            />
          </div>
        </div>

        {items.length === 0 ? (
          <div className="py-10 text-center text-sm text-slate-500">
            No banks connected yet. Configure your free Plaid keys below or load Demo Data from the top bar.
          </div>
        ) : (
          <div className="space-y-4">
            {items.map((item) => {
              const itemAccounts = accounts.filter((a) => a.itemId === item.id);
              return (
                <div
                  key={item.id}
                  className="rounded-xl bg-slate-50 border border-slate-200/90 overflow-hidden"
                >
                  <div className="px-4 py-3 bg-slate-50 border-b border-slate-200/90 flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <span className="font-semibold text-sm text-slate-900">{item.institutionName}</span>
                      {item.isDemo ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-100 text-indigo-700 border border-indigo-200">
                          DEMO
                        </span>
                      ) : item.status === "active" ? (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700">
                          Connected
                        </span>
                      ) : (
                        <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 inline-flex items-center gap-1">
                          <AlertCircle className="w-3 h-3" />
                          {item.status === "needs_reauth" ? "Reconnect Needed" : "Sync Error"}
                        </span>
                      )}
                      <span className="text-[11px] text-slate-500">
                        Synced {formatRelativeTime(item.lastSyncedAt)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      {!item.isDemo && item.itemId !== "manual_item" && item.itemId !== "csv_imports_item" ? (
                        item.status === "needs_reauth" ? (
                          <PlaidLinkButton
                            configured={plaidStatus.configured}
                            updateItemId={item.id}
                            label="Re-authenticate"
                            variant="warning"
                            onSuccess={(s) => {
                              void onRefresh();
                              onNotify(`Reconnected ${s.institutionName}`, "success");
                            }}
                            onError={(msg) => onNotify(msg, "error")}
                          />
                        ) : (
                          <>
                            <PlaidLinkButton
                              configured={plaidStatus.configured}
                              updateItemId={item.id}
                              label="Manage Accounts"
                              variant="secondary"
                              onSuccess={(s) => {
                                void onRefresh();
                                onNotify(
                                  `Updated ${s.institutionName} (+${s.added} transactions)`,
                                  "success"
                                );
                              }}
                              onError={(msg) => onNotify(msg, "error")}
                            />
                            <button
                              type="button"
                              disabled={syncingItemId === item.id}
                              onClick={() => void handleSyncItem(item.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200/80 text-slate-700 text-xs inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                            >
                              <RefreshCw
                                className={`w-3.5 h-3.5 ${syncingItemId === item.id ? "animate-spin" : ""}`}
                              />
                              <span>Sync</span>
                            </button>
                          </>
                        )
                      ) : null}

                      <button
                        type="button"
                        disabled={deletingItemId === item.id}
                        onClick={() => void handleDisconnect(item)}
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                        title="Disconnect & delete local data"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {item.errorMessage ? (
                    <div className="px-4 py-2 bg-rose-50 border-b border-rose-200 text-xs text-rose-700">
                      {item.errorMessage}
                    </div>
                  ) : null}

                  <div className="divide-y divide-slate-200/70">
                    {itemAccounts.map((acc) => {
                      const isCredit = acc.type === "credit";
                      const isInvestment = acc.type === "investment";
                      const isLoan = acc.type === "loan";
                      const yieldItem = cashYieldByAcc.get(acc.id);
                      const utilPct =
                        isCredit && acc.limitAmount && acc.limitAmount > 0
                          ? Math.min(100, (Math.abs(acc.currentBalance) / acc.limitAmount) * 100)
                          : null;
                      return (
                        <div
                          key={acc.id}
                          id={`acct-row-${acc.id}`}
                          className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                            acc.hidden ? "opacity-50" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${
                                isCredit
                                  ? "bg-rose-50 text-rose-600"
                                  : isInvestment
                                    ? "bg-indigo-50 text-indigo-600"
                                    : isLoan
                                      ? "bg-amber-50 text-amber-700"
                                      : "bg-emerald-50 text-emerald-600"
                              }`}
                            >
                              {isCredit ? (
                                <CreditCard className="w-4 h-4" />
                              ) : isInvestment ? (
                                <TrendingUp className="w-4 h-4" />
                              ) : isLoan ? (
                                <Landmark className="w-4 h-4" />
                              ) : (
                                <Wallet className="w-4 h-4" />
                              )}
                            </div>
                            <div className="min-w-0">
                              {editingAccId === acc.id ? (
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <input
                                    type="text"
                                    autoFocus
                                    maxLength={80}
                                    value={accNicknameInput}
                                    onChange={(e) => setAccNicknameInput(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        void handleSaveAccountChanges(acc);
                                      } else if (e.key === "Escape") {
                                        setEditingAccId(null);
                                      }
                                    }}
                                    placeholder={acc.originalName || acc.name}
                                    className="px-2 py-1 rounded-lg bg-white border border-emerald-400 text-xs text-slate-900 outline-none w-44"
                                  />
                                  {acc.type === "depository" ? (
                                    <div className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-sky-300 text-xs">
                                      <input
                                        type="number"
                                        min="0"
                                        max="50"
                                        step="0.01"
                                        value={accApyInput}
                                        onChange={(e) => setAccApyInput(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === "Enter") {
                                            e.preventDefault();
                                            void handleSaveAccountChanges(acc);
                                          } else if (e.key === "Escape") {
                                            setEditingAccId(null);
                                          }
                                        }}
                                        placeholder="APY"
                                        className="w-14 bg-transparent font-mono text-slate-900 outline-none text-right"
                                      />
                                      <span className="text-[10px] text-slate-500">% APY</span>
                                    </div>
                                  ) : null}
                                  <button
                                    type="button"
                                    disabled={savingAccName}
                                    onClick={() => void handleSaveAccountChanges(acc)}
                                    title="Save changes"
                                    className="p-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white cursor-pointer disabled:opacity-50"
                                  >
                                    <Check className="w-3.5 h-3.5" />
                                  </button>
                                  {acc.customName ? (
                                    <button
                                      type="button"
                                      disabled={savingAccName}
                                      onClick={() => void handleSaveAccountChanges(acc, { resetName: true })}
                                      title="Reset to bank's original name"
                                      className="p-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer disabled:opacity-50"
                                    >
                                      <RotateCcw className="w-3.5 h-3.5" />
                                    </button>
                                  ) : null}
                                  <button
                                    type="button"
                                    onClick={() => setEditingAccId(null)}
                                    title="Cancel"
                                    className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 cursor-pointer"
                                  >
                                    <X className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              ) : (
                                <div className="font-medium text-slate-900 flex flex-wrap items-center gap-1.5">
                                  {onInspectAccount && !isInvestment ? (
                                    <button
                                      type="button"
                                      onClick={() => onInspectAccount(acc.id)}
                                      className="hover:text-emerald-700 hover:underline inline-flex items-center gap-1 cursor-pointer text-left"
                                      title="View transactions for this account"
                                    >
                                      <span>{acc.name}</span>
                                      <ArrowUpRight className="w-3 h-3 text-slate-400" />
                                    </button>
                                  ) : (
                                    <span>{acc.name}</span>
                                  )}
                                  {formatAccountMaskSuffix(acc.name, acc.mask) ? (
                                    <span className="text-slate-500 font-mono">
                                      {formatAccountMaskSuffix(acc.name, acc.mask)}
                                    </span>
                                  ) : null}
                                  {acc.customName && acc.originalName && acc.customName !== acc.originalName ? (
                                    <span
                                      className="text-[10px] px-1.5 py-0.5 rounded bg-sky-50 text-sky-700 border border-sky-200/80"
                                      title={`Bank name: ${acc.originalName}`}
                                    >
                                      {acc.originalName}
                                    </span>
                                  ) : null}
                                  {acc.type === "depository" && acc.apy !== null && acc.apy !== undefined ? (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => openRenameAccount(acc)}
                                        className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono cursor-pointer hover:bg-emerald-100"
                                        title={
                                          yieldItem?.apyStatus === "ok" && yieldItem.impliedApy !== null
                                            ? `Verified ~${yieldItem.impliedApy.toFixed(2)}% APY from latest payout • Click to edit`
                                            : yieldItem?.apyStatus === "pending_payout"
                                              ? "Monitoring payouts for APY dips • Click to edit"
                                              : "Edit APY"
                                        }
                                      >
                                        {acc.apy.toFixed(2)}% APY (~{formatCurrency(acc.currentBalance * (acc.apy / 100), { decimals: 0 })}/yr)
                                      </button>
                                      {yieldItem?.apyStatus === "dipped" && yieldItem.impliedApy !== null ? (
                                        <button
                                          type="button"
                                          onClick={() => openRenameAccount(acc)}
                                          className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-300 font-mono font-medium cursor-pointer hover:bg-amber-100 inline-flex items-center gap-1"
                                          title={`Latest interest payout implies ~${yieldItem.impliedApy.toFixed(2)}% APY (below ${acc.apy.toFixed(2)}%)`}
                                        >
                                          <AlertTriangle className="w-2.5 h-2.5 text-amber-600" />
                                          <span>Earned ~{yieldItem.impliedApy.toFixed(2)}%</span>
                                        </button>
                                      ) : null}
                                    </>
                                  ) : acc.type === "depository" && acc.currentBalance > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() => openRenameAccount(acc)}
                                      className={`text-[10px] px-1.5 py-0.5 rounded border cursor-pointer ${
                                        (acc.subtype === "savings" || acc.subtype === "money market") &&
                                        acc.currentBalance >= 5000
                                          ? "bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100"
                                          : "bg-slate-100 text-slate-600 border-slate-200 hover:bg-slate-200"
                                      }`}
                                      title="Set APY to track annual interest"
                                    >
                                      + Set APY
                                    </button>
                                  ) : null}
                                  {acc.hidden ? (
                                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                      Hidden from Net Worth
                                    </span>
                                  ) : null}
                                </div>
                              )}
                              <div className="text-[11px] text-slate-500 capitalize mt-0.5">
                                {acc.subtype || acc.type}
                                {utilPct !== null ? (
                                  <span className="ml-2 font-mono text-slate-500">
                                    • {Math.round(utilPct)}% of {formatCurrency(acc.limitAmount!, { decimals: 0 })} limit
                                  </span>
                                ) : null}
                                {(() => {
                                  const liab = liabilityByAcc.get(acc.id);
                                  if (!liab) return null;
                                  return (
                                    <span className="ml-2 font-mono text-amber-700 normal-case">
                                      {liab.apr !== null ? `• ${liab.apr.toFixed(2)}% APR` : ""}
                                      {liab.minimumPayment !== null
                                        ? ` • Min ${formatCurrency(liab.minimumPayment, { decimals: 0 })}`
                                        : ""}
                                      {liab.nextDueDate ? ` • Due ${formatShortDate(liab.nextDueDate)}` : ""}
                                    </span>
                                  );
                                })()}
                              </div>
                            </div>
                          </div>

                          <div className="flex items-center gap-2">
                            <div className="text-right font-mono mr-1">
                              <div
                                className={`text-sm font-bold ${
                                  isCredit && Math.abs(acc.currentBalance) >= 0.01
                                    ? "text-rose-700"
                                    : "text-slate-900"
                                }`}
                              >
                                {formatCurrency(acc.currentBalance)}
                              </div>
                              {acc.availableBalance !== null && !isCredit ? (
                                <div className="text-[10px] text-slate-500">
                                  {formatCurrency(acc.availableBalance)} available
                                </div>
                              ) : null}
                            </div>
                            <button
                              type="button"
                              onClick={() => openRenameAccount(acc)}
                              title="Set custom nickname"
                              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={togglingAccId === acc.id}
                              onClick={() => void handleToggleAccountHidden(acc)}
                              title={acc.hidden ? "Include in Net Worth" : "Hide from Net Worth"}
                              className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-900 cursor-pointer disabled:opacity-50"
                            >
                              {acc.hidden ? (
                                <EyeOff className="w-3.5 h-3.5" />
                              ) : (
                                <Eye className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Roth IRA Planner, Tax-Free vs Taxable Allocation & Investment Activity */}
      </>
      ) : null}

      {activeSection === "investments" ? (
      <>
      {holdings.length === 0 && investmentTransactions.length === 0 && !investmentInsights?.hasRothAccount && !accounts.some((a) => !a.hidden && a.type === "investment") ? (
        <div className="p-8 rounded-2xl bg-white shadow-xs border border-slate-200/90 text-center space-y-1.5 text-xs text-slate-500">
          <Briefcase className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="font-semibold text-slate-800">No Investment Accounts Linked Yet</p>
          <p>Connect a brokerage or retirement account from Balances to track holdings, asset mix, and Roth IRA progress.</p>
        </div>
      ) : null}
      <InvestmentRothSection
        accounts={accounts}
        holdings={holdings}
        investmentTransactions={investmentTransactions}
        rothSettings={rothSettings}
        investmentInsights={investmentInsights}
        goals={goals}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      {/* Investment Holdings (Plaid Investments) */}
      {holdingsWithCoreCash.length > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Briefcase className="w-4 h-4 text-sky-600" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Investment Holdings</h3>
                <p className="text-[11px] text-slate-500">
                  Synced automatically from connected brokerage &amp; retirement accounts
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {(investmentInsights?.taxBuckets.length ?? 0) > 1 ? (
                <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setHoldingsBucketFilter("all")}
                    className={`px-2 py-0.5 rounded-md cursor-pointer ${
                      holdingsBucketFilter === "all"
                        ? "bg-white text-slate-900 font-semibold shadow-2xs"
                        : "text-slate-500 hover:text-slate-900"
                    }`}
                  >
                    All
                  </button>
                  {investmentInsights!.taxBuckets.map((b) => (
                    <button
                      key={b.bucket}
                      type="button"
                      onClick={() => setHoldingsBucketFilter(b.bucket)}
                      className={`px-2 py-0.5 rounded-md cursor-pointer ${
                        holdingsBucketFilter === b.bucket
                          ? "bg-white text-slate-900 font-semibold shadow-2xs"
                          : "text-slate-500 hover:text-slate-900"
                      }`}
                    >
                      {b.bucket === "tax_free"
                        ? "Roth IRA"
                        : b.bucket === "tax_deferred"
                          ? "Tax-Deferred"
                          : "Brokerage"}
                    </button>
                  ))}
                </div>
              ) : null}
              <span className="font-mono text-sm font-bold text-slate-900">
                {formatCurrency(totalHoldingsValue)}
              </span>
            </div>
          </div>

          {/* Mobile Holdings Cards */}
          <div className="md:hidden divide-y divide-slate-200/70 text-xs">
            {filteredHoldings.map((h) => {
              const gainPct =
                h.gainLoss !== null && h.costBasis && h.costBasis > 0
                  ? Number(((h.gainLoss / h.costBasis) * 100).toFixed(1))
                  : null;
              return (
                <div key={`mh-${h.id}`} className="py-2.5 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {h.ticker ? <span className="font-mono text-sky-700 mr-1.5">{h.ticker}</span> : null}
                      {h.name}
                    </div>
                    <div className="text-[10px] text-slate-500">
                      {h.accountName} • {h.quantity.toLocaleString("en-US", { maximumFractionDigits: 4 })} sh @ {formatCurrency(h.price)}
                    </div>
                  </div>
                  <div className="text-right font-mono shrink-0">
                    <div className="font-semibold text-slate-900">{formatCurrency(h.value)}</div>
                    {h.gainLoss !== null ? (
                      <div className={`text-[10px] ${h.gainLoss >= 0 ? "text-emerald-600" : "text-rose-600"}`}>
                        {formatCurrency(h.gainLoss, { signed: true, decimals: 0 })}
                        {gainPct !== null ? ` (${gainPct >= 0 ? "+" : ""}${gainPct}%)` : ""}
                      </div>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>

          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-[10px] uppercase tracking-wider text-slate-500">
                  <th className="py-2 pr-3 font-medium">Security</th>
                  <th className="py-2 px-3 font-medium">Account</th>
                  <th className="py-2 px-3 font-medium text-right">Shares</th>
                  <th className="py-2 px-3 font-medium text-right">Price</th>
                  <th className="py-2 pl-3 font-medium text-right">Market Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200/70">
                {filteredHoldings.map((h) => {
                  const gainPct =
                    h.gainLoss !== null && h.costBasis && h.costBasis > 0
                      ? Number(((h.gainLoss / h.costBasis) * 100).toFixed(1))
                      : null;
                  return (
                    <tr key={h.id}>
                      <td className="py-2.5 pr-3">
                        <div className="font-semibold text-slate-900">
                          {h.ticker ? (
                            <span className="font-mono text-sky-700 mr-1.5">{h.ticker}</span>
                          ) : null}
                          {h.name}
                        </div>
                        {h.type ? (
                          <div className="text-[10px] text-slate-500">
                            {formatSecurityTypeLabel(h.type)}
                          </div>
                        ) : null}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500">{h.accountName}</td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                        {h.quantity.toLocaleString("en-US", { maximumFractionDigits: 4 })}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-slate-600">
                        {formatCurrency(h.price)}
                      </td>
                      <td className="py-2.5 pl-3 text-right font-mono">
                        <div className="font-semibold text-slate-900">{formatCurrency(h.value)}</div>
                        {h.gainLoss !== null ? (
                          <div
                            className={`text-[10px] ${
                              h.gainLoss >= 0 ? "text-emerald-600" : "text-rose-600"
                            }`}
                          >
                            {formatCurrency(h.gainLoss, { signed: true, decimals: 0 })}
                            {gainPct !== null ? ` (${gainPct >= 0 ? "+" : ""}${gainPct}%)` : ""} vs basis
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}

      {/* Cash Yield & APY Interest Tracker */}
      </>
      ) : null}

      {activeSection === "balances" && cashYield && cashYield.totalCash > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <Percent className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Cash Yield &amp; Interest Tracker</h3>
                <p className="text-[11px] text-slate-500">
                  Set each account’s APY% above to track projected annual interest and idle low-yield savings
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs font-mono">
              <div>
                <span className="text-[10px] font-sans uppercase text-slate-500 block">Weighted APY</span>
                <span className="text-base font-bold text-slate-900">
                  {cashYield.weightedAvgApy.toFixed(2)}%
                </span>
              </div>
              <div>
                <span className="text-[10px] font-sans uppercase text-slate-500 block">Projected Interest</span>
                <span className="text-base font-bold text-emerald-600">
                  +{formatCurrency(cashYield.projectedAnnualInterest, { decimals: 0 })}/yr
                </span>
              </div>
              {cashYield.totalInterestEarnedYtd > 0 ? (
                <div>
                  <span className="text-[10px] font-sans uppercase text-slate-500 block">Earned YTD</span>
                  <span className="text-base font-bold text-slate-800">
                    +{formatCurrency(cashYield.totalInterestEarnedYtd)}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {cashYield.accounts
            .filter((item) => item.apyStatus === "dipped" && item.impliedApy !== null && item.apy !== null)
            .map((item) => {
              const periodLabel = item.lastInterestMonth
                ? formatMonthLabel(item.lastInterestMonth).label
                : item.lastInterestDate
                  ? formatShortDate(item.lastInterestDate)
                  : "latest payout";
              const isSevere =
                item.apy! - item.impliedApy! >= 1.5 || item.impliedApy! < item.apy! * 0.6;
              return (
                <div
                  key={`apy-dip-${item.accountId}`}
                  className={`p-3 rounded-xl border flex flex-wrap items-center justify-between gap-2 text-xs ${
                    isSevere
                      ? "bg-rose-50/90 border-rose-300 text-rose-950"
                      : "bg-amber-50/90 border-amber-300 text-amber-950"
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    <AlertTriangle
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        isSevere ? "text-rose-600" : "text-amber-600"
                      }`}
                    />
                    <span>
                      <strong>{item.name}</strong> earned{" "}
                      <strong className="font-mono">~{item.impliedApy!.toFixed(2)}% APY</strong>{" "}
                      from its {periodLabel} interest payout (
                      <span className="font-mono">
                        +{formatCurrency(item.lastInterestAmount ?? 0)}
                      </span>
                      ), below your{" "}
                      <strong className="font-mono">{item.apy!.toFixed(2)}%</strong> target.
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={applyingApyAccId === item.accountId}
                    onClick={() =>
                      void handleQuickApplyApy(item.accountId, item.name, item.impliedApy!)
                    }
                    className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-300 text-slate-800 text-[11px] font-medium cursor-pointer disabled:opacity-60 shrink-0"
                  >
                    {applyingApyAccId === item.accountId
                      ? "Updating…"
                      : `Update APY to ${item.impliedApy!.toFixed(2)}%`}
                  </button>
                </div>
              );
            })}

          {(() => {
            const monitored = cashYield.accounts.filter(
              (item) => item.apyStatus === "ok" || item.apyStatus === "pending_payout"
            );
            if (monitored.length === 0) return null;
            return (
              <div className="flex flex-wrap items-center gap-2 text-[11px]">
                <span className="text-slate-500">APY Monitor:</span>
                {monitored.map((item) => {
                  const periodLabel = item.lastInterestMonth
                    ? formatMonthLabel(item.lastInterestMonth).label
                    : item.lastInterestDate
                      ? formatShortDate(item.lastInterestDate)
                      : "latest";
                  return (
                    <span
                      key={`apy-mon-${item.accountId}`}
                      className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border ${
                        item.apyStatus === "ok"
                          ? "bg-emerald-50/80 border-emerald-200 text-emerald-800"
                          : "bg-slate-50 border-slate-200 text-slate-700"
                      }`}
                    >
                      <CheckCircle2
                        className={`w-3 h-3 shrink-0 ${
                          item.apyStatus === "ok" ? "text-emerald-600" : "text-slate-400"
                        }`}
                      />
                      <span className="font-medium">{item.name}</span>
                      <span className="font-mono text-slate-500">
                        {item.apyStatus === "ok" && item.impliedApy !== null
                          ? `• ${periodLabel} verified ~${item.impliedApy.toFixed(2)}% (+${formatCurrency(item.lastInterestAmount ?? 0)})`
                          : `• Watching ${item.apy!.toFixed(2)}% (awaiting payout)`}
                      </span>
                    </span>
                  );
                })}
              </div>
            );
          })()}

          {hysaSweepPlan && cashYield.idleSavingsBalance >= 5000 && cashYield.potentialExtraAnnualInterest >= 100 ? (
            <div className="p-3.5 rounded-xl bg-sky-50/80 border border-sky-200 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-sky-950">
                  <Sparkles className="w-4 h-4 text-sky-600 shrink-0" />
                  <span>
                    <strong>Safe HYSA Transfer Planner:</strong> Move excess cash from{" "}
                    <strong>{hysaSweepPlan.idleAccountNames.join(", ")}</strong> (
                    {formatCurrency(hysaSweepPlan.idleBalance, { decimals: 0 })} @{" "}
                    {hysaSweepPlan.currentWeightedIdleApy.toFixed(2)}% APY)
                    {hysaSweepPlan.destinationAccountName
                      ? ` → ${hysaSweepPlan.destinationAccountName} (${hysaSweepPlan.destinationApy.toFixed(2)}%)`
                      : ` → ~${hysaSweepPlan.destinationApy.toFixed(1)}% HYSA`}
                  </span>
                </div>

                <div className="inline-flex rounded-lg bg-white/90 border border-sky-200 p-0.5 text-[10px]">
                  {[0, 1, 2].map((mo) => (
                    <button
                      key={mo}
                      type="button"
                      onClick={() => setSweepReserveMonths(mo)}
                      className={`px-2 py-0.5 rounded-md cursor-pointer transition-all ${
                        sweepReserveMonths === mo
                          ? "bg-sky-700 text-white font-semibold shadow-2xs"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {mo === 0 ? "Move all" : `${mo} mo cushion`}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 pt-1 border-t border-sky-200/70">
                <div className="flex flex-wrap items-center gap-3">
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                      Safe to move now
                    </span>
                    <span className="font-mono text-sm font-bold text-slate-900">
                      {formatCurrency(hysaSweepPlan.safeToMove, { decimals: 0 })}
                    </span>
                  </div>
                  <div>
                    <span className="text-[10px] uppercase tracking-wider text-slate-500 block">
                      Extra yield
                    </span>
                    <span className="font-mono text-sm font-bold text-emerald-700">
                      +~{formatCurrency(hysaSweepPlan.projectedAnnualGain, { decimals: 0 })}/yr
                      <span className="text-[11px] font-normal text-slate-500">
                        {" "}
                        (+~{formatCurrency(hysaSweepPlan.projectedMonthlyGain, { decimals: 0 })}/mo)
                      </span>
                    </span>
                  </div>
                </div>

                <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-2">
                  {hysaSweepPlan.reserveMonths > 0 ? (
                    <span>
                      Keeps{" "}
                      <strong className="font-mono text-slate-800">
                        {formatCurrency(hysaSweepPlan.targetReserveAmount, { decimals: 0 })}
                      </strong>{" "}
                      reserve ({formatCurrency(hysaSweepPlan.checkingCoveredAmount, { decimals: 0 })} checking +{" "}
                      {formatCurrency(hysaSweepPlan.reserveNeededFromSavings, { decimals: 0 })} savings)
                    </span>
                  ) : (
                    <span>0 mo savings reserve selected (click + Set APY if already high yield)</span>
                  )}
                  {hysaSweepPlan.inFlightTransferAmount >= 500 ? (
                    <span className="px-2 py-0.5 rounded-full bg-white border border-sky-200 text-sky-800 font-medium">
                      Excludes ~{formatCurrency(hysaSweepPlan.inFlightTransferAmount, { decimals: 0 })} already in transit
                    </span>
                  ) : null}
                </div>
              </div>
            </div>
          ) : null}

          {missingApyAccounts.length > 0 ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-slate-500">Missing APY:</span>
              {missingApyAccounts.slice(0, 6).map((acc) => (
                <button
                  key={`apy-chip-${acc.id}`}
                  type="button"
                  onClick={() => {
                    openRenameAccount(acc);
                    requestAnimationFrame(() =>
                      document
                        .getElementById(`acct-row-${acc.id}`)
                        ?.scrollIntoView({ behavior: "smooth", block: "center" })
                    );
                  }}
                  className="px-2 py-1 rounded-lg bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-slate-700 hover:text-emerald-700 font-medium cursor-pointer transition-colors"
                >
                  + {acc.name} ({formatCurrency(acc.currentBalance, { decimals: 0 })})
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Credit Utilization, Statement Coverage & Annual Fee Audit */}
      {activeSection === "credit_debt" ? (
      <>
      {(!creditHealth || creditHealth.cards.length === 0) && !debtPlan ? (
        <div className="p-8 rounded-2xl bg-white shadow-xs border border-slate-200/90 text-center space-y-1.5 text-xs text-slate-500">
          <CreditCard className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="font-semibold text-slate-800">No Credit Cards or Loans Tracked Yet</p>
          <p>Connect a card/loan account or add a manual liability under Balances to unlock utilization and payoff simulations.</p>
        </div>
      ) : null}
      {creditHealth && creditHealth.cards.length > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Credit Health &amp; Utilization
                </h3>
                <p className="text-[11px] text-slate-500">
                  Target &lt;10% utilization for peak credit score
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 text-xs font-mono">
              {creditHealth.overallUtilizationPct !== null ? (
                <div className="text-right">
                  <div className="text-[10px] font-sans uppercase text-slate-500">Utilization</div>
                  <div
                    className={`text-base font-bold ${
                      creditHealth.utilizationTier === "excellent"
                        ? "text-emerald-700"
                        : creditHealth.utilizationTier === "good"
                          ? "text-sky-700"
                          : "text-rose-600"
                    }`}
                  >
                    {creditHealth.overallUtilizationPct}%
                  </div>
                </div>
              ) : null}

              {creditHealth.totalStatementsDue > 0 ? (
                <div className="px-3 py-1.5 rounded-xl border border-slate-200 bg-slate-50 text-slate-700 text-xs font-sans">
                  Statements due:{" "}
                  <span className="font-mono font-semibold text-slate-900">
                    {formatCurrency(creditHealth.totalStatementsDue, { decimals: 0 })}
                  </span>
                </div>
              ) : null}
            </div>
          </div>

          {creditHealth.totalCreditLimit > 0 ? (
            <div className="space-y-1.5">
              <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden relative">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    creditHealth.utilizationTier === "excellent"
                      ? "bg-emerald-500"
                      : creditHealth.utilizationTier === "good"
                        ? "bg-sky-500"
                        : creditHealth.utilizationTier === "high"
                          ? "bg-amber-500"
                          : "bg-rose-500"
                  }`}
                  style={{
                    width: `${Math.min(100, creditHealth.overallUtilizationPct ?? 0)}%`,
                  }}
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500 font-mono">
                <span>
                  {formatCurrency(creditHealth.totalCreditBalance)} /{" "}
                  {formatCurrency(creditHealth.totalCreditLimit)} total limit
                </span>
                <span>
                  {creditHealth.payDownTo30Pct > 0
                    ? `Pay ${formatCurrency(creditHealth.payDownTo30Pct, { decimals: 0 })} for <30% • `
                    : ""}
                  {creditHealth.payDownTo10Pct > 0
                    ? `Pay ${formatCurrency(creditHealth.payDownTo10Pct, { decimals: 0 })} for <10%`
                    : "✓ Under 10% optimal tier"}
                </span>
              </div>
            </div>
          ) : null}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 text-xs">
            {creditHealth.cards.map((card) => (
              <div
                key={card.accountId}
                className="p-3 rounded-xl bg-slate-50 border border-slate-200/90 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-900 truncate">
                    {card.name}
                    {formatAccountMaskSuffix(card.name, card.mask) ? (
                      <span className="text-slate-500 font-mono font-normal ml-1">
                        {formatAccountMaskSuffix(card.name, card.mask)}
                      </span>
                    ) : null}
                  </span>
                  <span className="font-mono font-bold text-slate-900 inline-flex items-center gap-1">
                    {formatCurrency(card.balance)}
                    {card.lastStatementBalance &&
                    card.lastStatementBalance > 0 &&
                    card.balance <= 0.01 ? (
                      <span
                        title={`Last statement (${formatCurrency(card.lastStatementBalance)}) already paid`}
                        className="ml-1 text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 font-sans font-medium"
                      >
                        Paid
                      </span>
                    ) : null}
                    {card.utilizationPct !== null ? (
                      <span
                        className={`ml-1 text-[10px] px-1.5 py-0.5 rounded ${
                          card.utilizationPct <= 10
                            ? "bg-emerald-50 text-emerald-700"
                            : card.utilizationPct <= 30
                              ? "bg-sky-50 text-sky-700"
                              : "bg-amber-100 text-amber-800"
                        }`}
                      >
                        {card.utilizationPct}%
                      </span>
                    ) : null}
                    {(() => {
                      const fullAcc = accById.get(card.accountId);
                      if (!fullAcc) return null;
                      return (
                        <button
                          type="button"
                          onClick={() => openEditLiability(fullAcc)}
                          className="ml-0.5 p-1 rounded-md text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                          title="Edit APR, minimum payment, due date & statement balance"
                          aria-label={`Edit terms for ${card.name}`}
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      );
                    })()}
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 font-mono">
                  <span>
                    {card.limit ? `Limit ${formatCurrency(card.limit, { decimals: 0 })}` : "No limit synced"}
                    {card.apr !== null ? ` • ${card.apr.toFixed(2)}% APR` : ""}
                    {card.minimumPayment !== null && card.minimumPayment > 0
                      ? ` • Min ${formatCurrency(card.minimumPayment, { decimals: 0 })}`
                      : ""}
                    {card.nextDueDate ? ` • Due ${formatShortDate(card.nextDueDate)}` : ""}
                  </span>
                  <span>
                    {card.effectiveStatementDue && card.effectiveStatementDue > 0
                      ? `Stmt ${formatCurrency(card.effectiveStatementDue, { decimals: 0 })} • `
                      : ""}
                    {card.annualFees12m > 0
                      ? `12m Fee: ${formatCurrency(card.annualFees12m, { decimals: 0 })} vs ${formatCurrency(
                          card.annualSpend12m,
                          { decimals: 0 }
                        )} spend`
                      : `12m Spend: ${formatCurrency(card.annualSpend12m, { decimals: 0 })}`}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Credit Card & Debt Payoff Planner (Avalanche vs. Snowball) */}
      <CardTrackerSection
        cardTrackers={cardTrackers}
        accounts={accounts}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      {debtPlan ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Debt Payoff Simulator</h3>
                <p className="text-[11px] text-slate-500">
                  Uses synced card APRs, minimums &amp; loans ({debtPlan.blendedApr}% blended APR)
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 text-xs">
              <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setPayoffStrategy("avalanche")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                    payoffStrategy === "avalanche"
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Avalanche (Highest APR)
                </button>
                <button
                  type="button"
                  onClick={() => setPayoffStrategy("snowball")}
                  className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                    payoffStrategy === "snowball"
                      ? "bg-white text-slate-900 font-semibold shadow-2xs"
                      : "text-slate-500 hover:text-slate-900"
                  }`}
                >
                  Snowball (Smallest Balance)
                </button>
              </div>

              <div className="inline-flex items-center gap-1.5 bg-slate-50 border border-slate-200 rounded-lg px-2.5 py-1">
                <span className="text-[11px] text-slate-500">+Extra/mo</span>
                <input
                  type="number"
                  min="0"
                  step="50"
                  value={extraMonthlyStr}
                  onChange={(e) => handleExtraMonthlyChange(e.target.value)}
                  className="w-16 bg-transparent font-mono font-semibold text-slate-900 outline-none text-right"
                />
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs font-mono">
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans uppercase text-slate-500">Total Debt</div>
              <div className="text-base font-bold text-rose-700 mt-0.5">
                {formatCurrency(debtPlan.totalBalance, { decimals: 0 })}
              </div>
              <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                Min {formatCurrency(debtPlan.totalMinimumPayment, { decimals: 0 })}/mo
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans uppercase text-slate-500">Debt-Free In</div>
              <div className="text-base font-bold text-slate-900 mt-0.5">
                {debtPlan.neverPaidOff
                  ? "Never (min < int)"
                  : debtPlan.monthsToDebtFree >= 360
                    ? "30+ yrs"
                    : `${debtPlan.monthsToDebtFree} mo`}
              </div>
              <div className="text-[10px] font-sans text-emerald-700 mt-0.5">
                {debtPlan.baselineNeverPaidOff && !debtPlan.neverPaidOff
                  ? "Min alone won't pay off"
                  : debtPlan.monthsSaved > 0
                    ? `${debtPlan.monthsSaved} mo faster vs mins`
                    : "Minimum payments only"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans uppercase text-slate-500">Est. Total Interest</div>
              <div className="text-base font-bold text-amber-700 mt-0.5">
                {debtPlan.neverPaidOff
                  ? "Grows"
                  : formatCurrency(debtPlan.totalInterest, { decimals: 0 })}
              </div>
              <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                {debtPlan.baselineNeverPaidOff
                  ? "Baseline: never amortizes"
                  : `vs ${formatCurrency(debtPlan.baselineInterest, { decimals: 0 })} baseline`}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <div className="text-[10px] font-sans uppercase text-emerald-700">Interest Saved</div>
              <div className="text-base font-bold text-emerald-700 mt-0.5">
                {debtPlan.baselineNeverPaidOff && !debtPlan.neverPaidOff
                  ? "Avoids trap"
                  : formatCurrency(debtPlan.interestSaved, { decimals: 0 })}
              </div>
              <div className="text-[10px] font-sans text-emerald-700 mt-0.5">
                With +{formatCurrency(debtPlan.extraMonthly, { decimals: 0 })}/mo extra
              </div>
            </div>
          </div>

          <div className="divide-y divide-slate-200/80 rounded-xl border border-slate-200 bg-slate-50/50 px-3 text-xs">
            {debtPlan.accounts.map((acc, idx) => (
              <div key={acc.accountId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <span className="w-5 h-5 rounded-full bg-white border border-slate-200 text-[10px] font-mono font-bold text-slate-600 flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">{acc.name}</div>
                    <div className="text-[10px] text-slate-500 font-mono">
                      {acc.aprIsEstimated ? "~" : ""}
                      {acc.apr.toFixed(2)}% APR{acc.aprIsEstimated ? " (est.)" : ""} •{" "}
                      {acc.paymentSource === "goal"
                        ? "Plan "
                        : acc.paymentSource === "recurring"
                          ? "Bill "
                          : "Min "}
                      {formatCurrency(acc.minimumPayment, { decimals: 0 })}/mo
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <div className="text-right font-mono">
                    <div className="font-semibold text-slate-900">
                      {formatCurrency(acc.balance, { decimals: 0 })}
                    </div>
                    <div
                      className={`text-[10px] ${
                        acc.neverPaidOff ? "text-rose-600 font-medium" : "text-emerald-700"
                      }`}
                    >
                      {acc.neverPaidOff
                        ? "Min < interest"
                        : acc.payoffMonth >= 360
                          ? "30+ yrs"
                          : `Paid in ${acc.payoffMonth} mo`}
                    </div>
                  </div>
                  {(() => {
                    const syncedAcc = accById.get(acc.accountId);
                    if (!syncedAcc) return null;
                    return (
                      <button
                        type="button"
                        onClick={() => openEditLiability(syncedAcc)}
                        className="p-1.5 rounded-md text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
                        title="Edit APR, minimum payment & due date"
                        aria-label={`Edit terms for ${acc.name}`}
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    );
                  })()}
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}
      </>
      ) : null}

      {/* Edit Synced Card / Loan Terms Modal */}
      {editingLiabAcc ? (
        <ModalOverlay onClose={() => setEditingLiabAcc(null)} ariaLabel="Edit card or loan terms">
          <form
            onSubmit={(e) => void handleSaveLiability(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Edit Terms — {editingLiabAcc.name}
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Manual overrides stay pinned across Plaid syncs until you reset them.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingLiabAcc(null)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close edit terms dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">APR (%)</label>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={liabAprInput}
                  onChange={(e) => setLiabAprInput(e.target.value)}
                  placeholder="e.g. 24.99"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Min Payment ($/mo)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={liabMinInput}
                  onChange={(e) => setLiabMinInput(e.target.value)}
                  placeholder="e.g. 40"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Next Due Date</label>
                <input
                  type="date"
                  value={liabDueInput}
                  onChange={(e) => setLiabDueInput(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Statement Balance ($)</label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={liabStmtInput}
                  onChange={(e) => setLiabStmtInput(e.target.value)}
                  placeholder="e.g. 1250"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {liabilityByAcc.get(editingLiabAcc.id)?.userOverridden ? (
                <button
                  type="button"
                  disabled={savingLiab}
                  onClick={() => void handleResetLiability(editingLiabAcc)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-600 font-medium inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset to bank sync</span>
                </button>
              ) : (
                <span />
              )}
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setEditingLiabAcc(null)}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingLiab}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {savingLiab ? "Saving…" : "Save Terms"}
                </button>
              </div>
            </div>
          </form>
        </ModalOverlay>
      ) : null}

      {/* Add / Edit Manual Asset Modal */}
      {assetModalOpen ? (
        <ModalOverlay onClose={() => setAssetModalOpen(false)} ariaLabel="Add or edit manual asset or liability">
          <form
            onSubmit={handleSaveManualAsset}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md rounded-2xl bg-white shadow-xs border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold text-slate-900">
                {editingAsset
                  ? `Edit ${editingAsset.kind === "asset" ? "Asset" : "Liability"}`
                  : `Add Manual ${assetKind === "asset" ? "Asset" : "Liability"}`}
              </h3>
              <button
                type="button"
                onClick={() => setAssetModalOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {!editingAsset ? (
              <div className="grid grid-cols-2 gap-2 p-1 rounded-lg bg-slate-50 border border-slate-200">
                <button
                  type="button"
                  onClick={() => {
                    setAssetKind("asset");
                    setAssetSubtype("retirement");
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer ${
                    assetKind === "asset"
                      ? "bg-emerald-100 text-emerald-700 border border-emerald-300"
                      : "text-slate-500"
                  }`}
                >
                  Asset (+)
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setAssetKind("liability");
                    setAssetSubtype("student_loan");
                  }}
                  className={`py-1.5 rounded-md font-medium cursor-pointer ${
                    assetKind === "liability"
                      ? "bg-rose-100 text-rose-700 border border-rose-300"
                      : "text-slate-500"
                  }`}
                >
                  Liability (-)
                </button>
              </div>
            ) : null}

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Name</label>
              <input
                type="text"
                required
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder={assetKind === "asset" ? "Fidelity 401(k) or 2022 Honda Civic" : "Federal Student Loans"}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Type</label>
                <select
                  value={assetSubtype}
                  onChange={(e) => setAssetSubtype(e.target.value as ManualAssetSubtype)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                >
                  {(assetKind === "asset" ? ASSET_SUBTYPES : LIABILITY_SUBTYPES).map((st) => (
                    <option key={st} value={st}>
                      {SUBTYPE_LABELS[st]}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  {assetPaymentMatch.trim().length >= 2 ? "Anchor Balance ($)" : "Current Value ($)"}
                </label>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={assetBalance}
                  onChange={(e) => setAssetBalance(e.target.value)}
                  placeholder="25000"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-sky-50/70 border border-sky-200/80 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-sky-900">
                  Auto-Sync from Bank Payments (optional)
                </span>
                {assetPaymentMatch ? (
                  <button
                    type="button"
                    onClick={() => {
                      setAssetPaymentMatch("");
                      setAssetBalanceAsOfDate("");
                    }}
                    className="text-[10px] text-slate-500 hover:text-rose-600 cursor-pointer"
                  >
                    Turn off
                  </button>
                ) : null}
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">
                    Payment Match Keyword
                  </label>
                  <input
                    type="text"
                    value={assetPaymentMatch}
                    onChange={(e) => setAssetPaymentMatch(e.target.value)}
                    placeholder={assetKind === "liability" ? "e.g. Launch Servicing" : "e.g. Fidelity"}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">
                    Anchor As-Of Date
                  </label>
                  <input
                    type="date"
                    value={assetBalanceAsOfDate}
                    onChange={(e) => setAssetBalanceAsOfDate(e.target.value)}
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-900 outline-none"
                  />
                </div>
              </div>
              {recurringExpenses.filter((r) => r.status === "active").length > 0 && !assetPaymentMatch ? (
                <div className="flex flex-wrap items-center gap-1 text-[10px]">
                  <span className="text-slate-500">Quick match:</span>
                  {recurringExpenses
                    .filter((r) => r.status === "active")
                    .slice(0, 4)
                    .map((r) => (
                      <button
                        key={`rec-match-${r.merchantKey}`}
                        type="button"
                        onClick={() => setAssetPaymentMatch(r.merchantKey)}
                        title={`Match transactions containing "${r.merchantKey}"`}
                        className="px-1.5 py-0.5 rounded bg-white hover:bg-sky-100 border border-slate-200 text-slate-700 cursor-pointer"
                      >
                        {r.merchantName}
                      </button>
                    ))}
                </div>
              ) : null}
              {assetPaymentPreview ? (
                <div className="text-[10px] text-slate-600 pt-0.5">
                  {assetPaymentPreview.matched.length > 0 ? (
                    <span>
                      Matched <strong className="font-mono">{assetPaymentPreview.matched.length}</strong>{" "}
                      payment{assetPaymentPreview.matched.length === 1 ? "" : "s"} after{" "}
                      {assetBalanceAsOfDate || "start"} (
                      <strong className="font-mono">
                        {assetKind === "liability" ? "−" : "+"}
                        {formatCurrency(assetPaymentPreview.total, { decimals: 2 })}
                      </strong>
                      ){assetPaymentPreview.liveBalance !== null ? (
                        <>
                          {" "}
                          → Live balance:{" "}
                          <strong className="font-mono text-slate-900">
                            {formatCurrency(assetPaymentPreview.liveBalance, { decimals: 2 })}
                          </strong>
                        </>
                      ) : null}
                    </span>
                  ) : (
                    <span>
                      No posted outflows match &quot;{assetPaymentMatch}&quot; after{" "}
                      {assetBalanceAsOfDate || "start"} yet — will update automatically when one syncs.
                    </span>
                  )}
                </div>
              ) : (
                <p className="text-[10px] text-slate-500">
                  Cently will automatically {assetKind === "liability" ? "subtract" : "add"} matching posted bank payments dated after the anchor date.
                </p>
              )}
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                {assetKind === "liability" ? 'Notes (optional — e.g. "0% APR" or "6.5% APR")' : "Notes (optional)"}
              </label>
              <input
                type="text"
                value={assetNotes}
                onChange={(e) => setAssetNotes(e.target.value)}
                placeholder="e.g. KBB estimate or 5.2% APR"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
              <button
                type="button"
                onClick={() => setAssetModalOpen(false)}
                className="px-3 py-2 rounded-lg bg-slate-100 text-slate-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingAsset}
                className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
              >
                {savingAsset ? "Saving..." : editingAsset ? "Save Changes" : "Add to Net Worth"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
