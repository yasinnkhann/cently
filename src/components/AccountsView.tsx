"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Bell,
  Briefcase,
  Building2,
  Car,
  Check,
  CheckCircle2,
  Coins,
  CreditCard,
  Database,
  Download,
  Eye,
  EyeOff,
  Home,
  KeyRound,
  Landmark,
  Lock,
  Pencil,
  Percent,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  TrendingUp,
  Upload,
  Wallet,
  X,
} from "lucide-react";
import type {
  AccountLiabilityRecord,
  AccountRecord,
  CashYieldSummary,
  CreditHealthSummary,
  InvestmentHoldingRecord,
  InvestmentInsightsSummary,
  InvestmentTransactionRecord,
  ManualAssetKind,
  ManualAssetRecord,
  ManualAssetSubtype,
  NetWorthSnapshotRecord,
  NetWorthSummary,
  NotificationSettingsRecord,
  PlaidItemRecord,
  PlaidStatusInfo,
  RothSettingsRecord,
  SystemStatusInfo,
} from "@/types/finance";
import PlaidLinkButton from "@/components/PlaidLinkButton";
import { fetchJson } from "@/lib/http";
import InvestmentRothSection from "@/components/InvestmentRothSection";
import { NetWorthHistoryChart } from "@/components/Charts";
import { classifyTaxBucket } from "@/lib/analyticsCore";
import { computeDebtPayoffPlan } from "@/lib/cashflowPlanner";
import { formatRelativeTime, formatShortDate } from "@/lib/format";
import { useMoney } from "@/components/PrivacyProvider";
import ModalOverlay from "@/components/ModalOverlay";

interface AccountsViewProps {
  plaidStatus: PlaidStatusInfo;
  systemStatus: SystemStatusInfo;
  items: PlaidItemRecord[];
  accounts: AccountRecord[];
  manualAssets: ManualAssetRecord[];
  holdings: InvestmentHoldingRecord[];
  investmentTransactions?: InvestmentTransactionRecord[];
  rothSettings?: RothSettingsRecord;
  investmentInsights?: InvestmentInsightsSummary;
  liabilities: AccountLiabilityRecord[];
  notificationSettings: NotificationSettingsRecord;
  netWorth: NetWorthSummary;
  netWorthHistory: NetWorthSnapshotRecord[];
  cashYield?: CashYieldSummary;
  creditHealth?: CreditHealthSummary;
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
  systemStatus,
  items,
  accounts,
  manualAssets,
  holdings,
  investmentTransactions = [],
  rothSettings,
  investmentInsights,
  liabilities,
  notificationSettings,
  netWorth,
  netWorthHistory,
  cashYield,
  creditHealth,
  onRefresh,
  onNotify,
}: AccountsViewProps) {
  const { formatMoney: formatCurrency } = useMoney();
  const [syncingItemId, setSyncingItemId] = useState<string | null>(null);
  const [deletingItemId, setDeletingItemId] = useState<string | null>(null);
  const [togglingAccId, setTogglingAccId] = useState<string | null>(null);
  const [editingAccId, setEditingAccId] = useState<string | null>(null);
  const [accNicknameInput, setAccNicknameInput] = useState("");
  const [accApyInput, setAccApyInput] = useState("");
  const [savingAccName, setSavingAccName] = useState(false);
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  // Notification settings form state
  const [webhookInput, setWebhookInput] = useState(notificationSettings.webhookUrl ?? "");
  const [emailInput, setEmailInput] = useState(notificationSettings.emailTo ?? "");
  const [notifyHikes, setNotifyHikes] = useState(notificationSettings.notifyPriceHikes);
  const [notifyBills, setNotifyBills] = useState(notificationSettings.notifyBillsDue);
  const [notifyBudgets, setNotifyBudgets] = useState(notificationSettings.notifyOverBudget);
  const [notifyLarge, setNotifyLarge] = useState(notificationSettings.notifyLargeTx);
  const [largeThreshold, setLargeThreshold] = useState(String(notificationSettings.largeTxThreshold));
  const [savingNotif, setSavingNotif] = useState(false);
  const [testingNotif, setTestingNotif] = useState(false);

  // Keep notification settings form synced after refresh or JSON backup restore
  useEffect(() => {
    setWebhookInput(notificationSettings.webhookUrl ?? "");
    setEmailInput(notificationSettings.emailTo ?? "");
    setNotifyHikes(notificationSettings.notifyPriceHikes);
    setNotifyBills(notificationSettings.notifyBillsDue);
    setNotifyBudgets(notificationSettings.notifyOverBudget);
    setNotifyLarge(notificationSettings.notifyLargeTx);
    setLargeThreshold(String(notificationSettings.largeTxThreshold));
  }, [notificationSettings]);

  const liabilityByAcc = new Map(liabilities.map((l) => [l.accountId, l]));
  const [holdingsBucketFilter, setHoldingsBucketFilter] = useState<
    "all" | "tax_free" | "tax_deferred" | "taxable"
  >("all");
  const accById = useMemo(() => new Map(accounts.map((a) => [a.id, a])), [accounts]);
  const filteredHoldings = useMemo(() => {
    if (holdingsBucketFilter === "all") return holdings;
    return holdings.filter((h) => {
      const acc = accById.get(h.accountId);
      const bucket = acc
        ? classifyTaxBucket(acc)
        : classifyTaxBucket({ name: h.accountName, subtype: h.accountSubtype ?? null });
      return bucket === holdingsBucketFilter;
    });
  }, [holdings, holdingsBucketFilter, accById]);
  const totalHoldingsValue = filteredHoldings.reduce((s, h) => s + h.value, 0);

  const [payoffStrategy, setPayoffStrategy] = useState<"avalanche" | "snowball">("avalanche");
  const [extraMonthlyStr, setExtraMonthlyStr] = useState("250");
  const debtPlan = useMemo(
    () =>
      computeDebtPayoffPlan({
        accounts,
        liabilities,
        manualAssets,
        strategy: payoffStrategy,
        extraMonthly: Math.max(0, Number(extraMonthlyStr) || 0),
      }),
    [accounts, liabilities, manualAssets, payoffStrategy, extraMonthlyStr]
  );

  const handleSaveNotifSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingNotif(true);
    try {
      await fetchJson("/api/notifications", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          webhookUrl: webhookInput.trim() || null,
          emailTo: emailInput.trim() || null,
          notifyPriceHikes: notifyHikes,
          notifyBillsDue: notifyBills,
          notifyOverBudget: notifyBudgets,
          notifyLargeTx: notifyLarge,
          largeTxThreshold: Number(largeThreshold || 500),
        }),
        fallbackError: "Failed to save notification settings",
      });
      await onRefresh();
      onNotify("Saved proactive alert settings", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Save failed", "error");
    } finally {
      setSavingNotif(false);
    }
  };

  const handleSendTestAlert = async () => {
    setTestingNotif(true);
    try {
      await fetchJson("/api/notifications", {
        method: "POST",
        fallbackError: "Test alert failed",
      });
      onNotify("Sent test alert successfully!", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Test alert failed", "error");
    } finally {
      setTestingNotif(false);
    }
  };

  // Manual Asset / Liability modal state
  const [assetModalOpen, setAssetModalOpen] = useState(false);
  const [editingAsset, setEditingAsset] = useState<ManualAssetRecord | null>(null);
  const [assetKind, setAssetKind] = useState<ManualAssetKind>("asset");
  const [assetName, setAssetName] = useState("");
  const [assetSubtype, setAssetSubtype] = useState<ManualAssetSubtype>("retirement");
  const [assetBalance, setAssetBalance] = useState("");
  const [assetNotes, setAssetNotes] = useState("");
  const [savingAsset, setSavingAsset] = useState(false);

  const openAddAsset = (kind: ManualAssetKind = "asset") => {
    setEditingAsset(null);
    setAssetKind(kind);
    setAssetName("");
    setAssetSubtype(kind === "asset" ? "retirement" : "student_loan");
    setAssetBalance("");
    setAssetNotes("");
    setAssetModalOpen(true);
  };

  const openEditAsset = (asset: ManualAssetRecord) => {
    setEditingAsset(asset);
    setAssetKind(asset.kind);
    setAssetName(asset.name);
    setAssetSubtype(asset.subtype);
    setAssetBalance(String(asset.balance));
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
    if (!window.confirm(`Remove "${asset.name}" from Net Worth?`)) return;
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

  const handleDownloadBackup = async () => {
    setDownloadingBackup(true);
    try {
      const res = await fetch("/api/backup", { cache: "no-store" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "Failed to export backup");
      }
      const text = await res.text();
      const disp = res.headers.get("Content-Disposition") ?? "";
      const match = disp.match(/filename="([^"]+)"/);
      const filename = match?.[1] || `cently-backup-${new Date().toISOString().slice(0, 10)}.json`;
      const blob = new Blob([text], { type: "application/json;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = filename;
      a.click();
      URL.revokeObjectURL(url);
      onNotify("Downloaded full JSON backup", "success");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Backup export failed", "error");
    } finally {
      setDownloadingBackup(false);
    }
  };

  const handleRestoreFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;

    try {
      const rawText = await file.text();
      const parsed = JSON.parse(rawText);
      if (parsed?.version !== 1) {
        throw new Error("Unrecognized backup file (expected Cently backup v1 JSON).");
      }
      if (
        !window.confirm(
          "Restore budgets, category rules, custom categories, account nicknames/APYs, tags, splits, goals & manual items from this backup?"
        )
      ) {
        return;
      }

      setRestoringBackup(true);
      const body = await fetchJson<{
        restored?: {
          budgets?: number;
          categoryRules?: number;
          accountsUpdated?: number;
          transactionOverridesApplied?: number;
        };
      }>("/api/backup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: rawText,
        fallbackError: "Restore failed",
      });
      await onRefresh();
      const r = body.restored || {};
      onNotify(
        `Restored backup (${r.budgets ?? 0} budgets, ${r.categoryRules ?? 0} rules, ${r.accountsUpdated ?? 0} accounts, ${r.transactionOverridesApplied ?? 0} tx overrides)`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Could not restore backup file", "error");
    } finally {
      setRestoringBackup(false);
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

  const handleDisconnect = async (item: PlaidItemRecord) => {
    if (!window.confirm(`Disconnect "${item.institutionName}" and remove its synced accounts & transactions?`)) {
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
          <div className="text-[11px] text-slate-500 mt-1">
            {formatCurrency(netWorth.totalAssets, { decimals: 0 })} assets −{" "}
            {formatCurrency(netWorth.totalLiabilities, { decimals: 0 })} debt
          </div>
        </div>

        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90">
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Liquid Cash</div>
          <div className="text-2xl font-bold font-mono text-slate-900 mt-1">
            {formatCurrency(netWorth.liquidCash)}
          </div>
          <div className="text-[11px] text-slate-500 mt-1">
            {netWorth.manualAssets > 0
              ? `+ ${formatCurrency(netWorth.manualAssets, { decimals: 0 })} manual assets`
              : "Checking & savings accounts"}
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
          <div className="text-[11px] uppercase tracking-wider text-slate-500">Plaid Environment</div>
          <div className="flex items-center gap-2 mt-1.5">
            {plaidStatus.configured ? (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {plaidStatus.env} Ready
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                <KeyRound className="w-3.5 h-3.5" />
                Keys Needed
              </span>
            )}
          </div>
          <div className="text-[11px] text-slate-500 mt-1.5">
            Tokens AES-256-GCM encrypted in {systemStatus.storageMode === "cloud" ? "Turso" : "SQLite"}
          </div>
        </div>
      </div>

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
        <NetWorthHistoryChart history={netWorthHistory} />
      </div>

      {/* Manual Assets & Liabilities (401k, Home, Car, Student Loans, Crypto) */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Home className="w-4 h-4 text-indigo-600" />
            <div>
              <h3 className="text-sm font-semibold text-slate-900">Manual Assets &amp; Liabilities</h3>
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
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <span
                      className={`font-mono font-bold text-sm ${
                        isDebt ? "text-rose-700" : "text-emerald-700"
                      }`}
                    >
                      {isDebt ? "-" : "+"}
                      {formatCurrency(item.balance, { decimals: 0 })}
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
                      const utilPct =
                        isCredit && acc.limitAmount && acc.limitAmount > 0
                          ? Math.min(100, (Math.abs(acc.currentBalance) / acc.limitAmount) * 100)
                          : null;
                      return (
                        <div
                          key={acc.id}
                          className={`px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs ${
                            acc.hidden ? "opacity-50" : ""
                          }`}
                        >
                          <div className="flex items-center gap-3 min-w-0 flex-1">
                            <div
                              className={`w-8 h-8 rounded-lg flex items-center justify-center ${
                                isCredit
                                  ? "bg-rose-50 text-rose-600"
                                  : "bg-emerald-50 text-emerald-600"
                              }`}
                            >
                              {isCredit ? (
                                <CreditCard className="w-4 h-4" />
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
                                  <span>{acc.name}</span>
                                  {acc.mask ? (
                                    <span className="text-slate-500 font-mono">••{acc.mask}</span>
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
                                    <button
                                      type="button"
                                      onClick={() => openRenameAccount(acc)}
                                      className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-50 text-emerald-700 border border-emerald-200 font-mono cursor-pointer hover:bg-emerald-100"
                                      title="Edit APY"
                                    >
                                      {acc.apy.toFixed(2)}% APY (~{formatCurrency(acc.currentBalance * (acc.apy / 100), { decimals: 0 })}/yr)
                                    </button>
                                  ) : acc.type === "depository" &&
                                    acc.subtype === "savings" &&
                                    acc.currentBalance >= 5000 ? (
                                    <button
                                      type="button"
                                      onClick={() => openRenameAccount(acc)}
                                      className="text-[10px] px-1.5 py-0.5 rounded bg-amber-50 text-amber-700 border border-amber-200 cursor-pointer hover:bg-amber-100"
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
                                  isCredit ? "text-rose-700" : "text-slate-900"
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
      <InvestmentRothSection
        accounts={accounts}
        holdings={holdings}
        investmentTransactions={investmentTransactions}
        rothSettings={rothSettings}
        investmentInsights={investmentInsights}
        onRefresh={onRefresh}
        onNotify={onNotify}
      />

      {/* Investment Holdings (Plaid Investments) */}
      {holdings.length > 0 ? (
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
                          <div className="text-[10px] text-slate-500 capitalize">{h.type}</div>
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
      {cashYield && cashYield.totalCash > 0 ? (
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
            </div>
          </div>

          {cashYield.idleSavingsBalance >= 5000 && cashYield.potentialExtraAnnualInterest >= 100 ? (
            <div className="p-3 rounded-xl bg-sky-50/80 border border-sky-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 text-sky-900">
                <Sparkles className="w-4 h-4 text-sky-600 shrink-0" />
                <span>
                  <strong>{cashYield.idleAccountNames.join(", ")}</strong> ({formatCurrency(cashYield.idleSavingsBalance, { decimals: 0 })}): earning at a ~{cashYield.benchmarkApy.toFixed(1)}% HYSA could generate{" "}
                  <strong className="font-mono text-emerald-700">
                    ~+{formatCurrency(cashYield.potentialExtraAnnualInterest, { decimals: 0 })}/yr
                  </strong>{" "}
                  (click <em>+ Set APY</em> on any cash account if already earning high yield).
                </span>
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Credit Utilization, Statement Coverage & Annual Fee Audit */}
      {creditHealth && creditHealth.cards.length > 0 ? (
        <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-sky-50 text-sky-700 flex items-center justify-center shrink-0">
                <CreditCard className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Credit Health &amp; Statement Coverage
                </h3>
                <p className="text-[11px] text-slate-500">
                  Target &lt;10% utilization for peak credit score, plus checking coverage for autopay statements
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

              <div
                className={`px-3 py-1.5 rounded-xl border text-xs font-sans ${
                  creditHealth.statementShortfall > 0
                    ? "bg-amber-50 border-amber-200 text-amber-800"
                    : "bg-emerald-50 border-emerald-200 text-emerald-700"
                }`}
              >
                {creditHealth.statementShortfall > 0
                  ? `Checking ${formatCurrency(creditHealth.statementShortfall, { decimals: 0 })} short of statements`
                  : `✓ Checking covers ${formatCurrency(creditHealth.totalStatementsDue, { decimals: 0 })} statements`}
              </div>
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
                    {card.mask ? (
                      <span className="text-slate-500 font-mono font-normal ml-1">••{card.mask}</span>
                    ) : null}
                  </span>
                  <span className="font-mono font-bold text-slate-900">
                    {formatCurrency(card.balance)}
                    {card.utilizationPct !== null ? (
                      <span
                        className={`ml-1.5 text-[10px] px-1.5 py-0.5 rounded ${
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
                  </span>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500 font-mono">
                  <span>
                    {card.limit ? `Limit ${formatCurrency(card.limit, { decimals: 0 })}` : "No limit synced"}
                    {card.nextDueDate ? ` • Due ${formatShortDate(card.nextDueDate)}` : ""}
                  </span>
                  <span>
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
                  onChange={(e) => setExtraMonthlyStr(e.target.value)}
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
                {debtPlan.monthsToDebtFree >= 360 ? "30+ yrs" : `${debtPlan.monthsToDebtFree} mo`}
              </div>
              <div className="text-[10px] font-sans text-emerald-700 mt-0.5">
                {debtPlan.monthsSaved > 0
                  ? `${debtPlan.monthsSaved} mo faster vs mins`
                  : "Minimum payments only"}
              </div>
            </div>

            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
              <div className="text-[10px] font-sans uppercase text-slate-500">Est. Total Interest</div>
              <div className="text-base font-bold text-amber-700 mt-0.5">
                {formatCurrency(debtPlan.totalInterest, { decimals: 0 })}
              </div>
              <div className="text-[10px] font-sans text-slate-500 mt-0.5">
                vs {formatCurrency(debtPlan.baselineInterest, { decimals: 0 })} baseline
              </div>
            </div>

            <div className="p-3 rounded-xl bg-emerald-50/70 border border-emerald-200">
              <div className="text-[10px] font-sans uppercase text-emerald-700">Interest Saved</div>
              <div className="text-base font-bold text-emerald-700 mt-0.5">
                {formatCurrency(debtPlan.interestSaved, { decimals: 0 })}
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
                      {acc.apr.toFixed(2)}% APR • Min {formatCurrency(acc.minimumPayment, { decimals: 0 })}/mo
                    </div>
                  </div>
                </div>
                <div className="text-right font-mono">
                  <div className="font-semibold text-slate-900">
                    {formatCurrency(acc.balance, { decimals: 0 })}
                  </div>
                  <div className="text-[10px] text-emerald-700">
                    {acc.payoffMonth >= 360 ? "30+ yrs" : `Paid in ${acc.payoffMonth} mo`}
                  </div>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Cloud Security, Persistence & Proactive Alerts Settings */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
        <div className="xl:col-span-5 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3 text-xs">
          <div className="flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-600" />
            <h3 className="text-sm font-semibold text-slate-900">Security, Sync &amp; Storage Status</h3>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-600 inline-flex items-center gap-2">
                <Lock className="w-3.5 h-3.5 text-slate-500" /> Access Protection
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  systemStatus.authEnabled
                    ? "bg-emerald-50 text-emerald-700"
                    : systemStatus.isVercel
                      ? "bg-amber-100 text-amber-700"
                      : "bg-slate-100 text-slate-500"
                }`}
              >
                {systemStatus.authMode === "google"
                  ? "Google OAuth"
                  : systemStatus.authMode === "both"
                    ? "Google + Passcode"
                    : systemStatus.authMode === "password"
                      ? "Passcode"
                      : systemStatus.isVercel
                        ? "Configure Auth"
                        : "Local (Optional)"}
              </span>
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-600 inline-flex items-center gap-2">
                <Database className="w-3.5 h-3.5 text-slate-500" /> Database Persistence
              </span>
              <span
                className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${
                  systemStatus.storageMode === "ephemeral"
                    ? "bg-amber-100 text-amber-700"
                    : "bg-emerald-50 text-emerald-700"
                }`}
              >
                {systemStatus.storageMode === "cloud"
                  ? "Cloud libSQL / Turso"
                  : systemStatus.storageMode === "local"
                    ? "Local SQLite"
                    : "Ephemeral /tmp — Add DATABASE_URL"}
              </span>
            </div>

            <div className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200">
              <span className="text-slate-600 inline-flex items-center gap-2">
                <RefreshCw className="w-3.5 h-3.5 text-slate-500" /> Auto Daily Sync Schedule
              </span>
              <span className="text-[10px] text-sky-700 font-mono">
                {systemStatus.lastScheduledSyncAt
                  ? `Ran ${formatRelativeTime(systemStatus.lastScheduledSyncAt)}`
                  : "08:00 PT (Vercel Schedule)"}
              </span>
            </div>
          </div>

          {/* Recent Scheduled Sync History */}
          {systemStatus.scheduleRuns && systemStatus.scheduleRuns.length > 0 ? (
            <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                Recent Daily Sync Runs
              </div>
              <div className="space-y-1 max-h-36 overflow-y-auto">
                {systemStatus.scheduleRuns.map((run) => {
                  const errCount = run.summary?.errors?.length ?? 0;
                  return (
                    <div
                      key={run.executionId}
                      className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-slate-50 border border-slate-200/70 text-[11px]"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className={`px-1.5 py-0.5 rounded text-[9px] font-semibold uppercase ${
                            run.status === "ok" && errCount === 0
                              ? "bg-emerald-50 text-emerald-700"
                              : "bg-amber-100 text-amber-800"
                          }`}
                        >
                          {run.status}
                        </span>
                        <span className="text-slate-600 truncate">
                          {run.summary
                            ? `${run.summary.syncedItems ?? 0} bank(s) • +${run.summary.totalAdded ?? 0} tx • ${run.summary.alertsDispatched ?? 0} alerts`
                            : run.scheduleName}
                        </span>
                      </div>
                      <span className="text-[10px] font-mono text-slate-400 shrink-0">
                        {formatRelativeTime(run.ranAt)}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Full JSON Backup & Restore */}
          <div className="pt-2 border-t border-slate-200/80 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-slate-800">
                Full Data Backup &amp; Restore (JSON)
              </span>
              <span className="text-[10px] text-slate-400">Excludes Plaid tokens</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackup()}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span>{downloadingBackup ? "Exporting..." : "Download Backup"}</span>
              </button>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => backupFileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-sky-600" />
                <span>{restoringBackup ? "Restoring..." : "Restore Backup"}</span>
              </button>
              <input
                ref={backupFileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleRestoreFile(e)}
                className="hidden"
              />
            </div>
          </div>

          <p className="text-[11px] text-slate-500 leading-relaxed">
            Configure Google OAuth (<code className="px-1 py-0.5 rounded bg-slate-100 text-slate-600">GOOGLE_CLIENT_ID</code>,{" "}
            <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-600">GOOGLE_CLIENT_SECRET</code>,{" "}
            <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-600">ALLOWED_GOOGLE_EMAILS</code>) or{" "}
            <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-600">CENTLY_PASSWORD</code> plus Turso{" "}
            <code className="px-1 py-0.5 rounded bg-slate-100 text-slate-600">DATABASE_URL</code> for private, persistent cloud hosting.
          </p>
        </div>

        <form
          onSubmit={handleSaveNotifSettings}
          className="xl:col-span-7 p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600" />
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Proactive Alert Digests</h3>
                <p className="text-[11px] text-slate-500">
                  Delivered automatically during daily sync via Discord/Slack webhook or Resend email
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={testingNotif}
              onClick={() => void handleSendTestAlert()}
              className="px-2.5 py-1.5 rounded-lg bg-white shadow-2xs hover:bg-slate-50 border border-slate-200 text-slate-700 inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              <Send className="w-3 h-3 text-sky-600" />
              <span>{testingNotif ? "Sending..." : "Send Test"}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Discord / Slack Webhook URL
              </label>
              <input
                type="url"
                value={webhookInput}
                onChange={(e) => setWebhookInput(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">
                Email Address (requires RESEND_API_KEY)
              </label>
              <input
                type="email"
                value={emailInput}
                onChange={(e) => setEmailInput(e.target.value)}
                placeholder="you@example.com"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-4 pt-1">
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyHikes}
                onChange={(e) => setNotifyHikes(e.target.checked)}
                className="accent-emerald-500"
              />
              Price hikes
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyBills}
                onChange={(e) => setNotifyBills(e.target.checked)}
                className="accent-emerald-500"
              />
              Bills due in 3d
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyBudgets}
                onChange={(e) => setNotifyBudgets(e.target.checked)}
                className="accent-emerald-500"
              />
              Over-budget
            </label>
            <label className="inline-flex items-center gap-1.5 text-slate-600 cursor-pointer">
              <input
                type="checkbox"
                checked={notifyLarge}
                onChange={(e) => setNotifyLarge(e.target.checked)}
                className="accent-emerald-500"
              />
              Large charges ≥ $
              <input
                type="number"
                min="50"
                step="50"
                value={largeThreshold}
                onChange={(e) => setLargeThreshold(e.target.value)}
                className="w-16 px-1.5 py-0.5 rounded bg-slate-50 border border-slate-300 font-mono text-slate-900 outline-none"
              />
            </label>

            <button
              type="submit"
              disabled={savingNotif}
              className="ml-auto px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white shadow-sm shadow-emerald-600/20 font-semibold cursor-pointer disabled:opacity-50"
            >
              {savingNotif ? "Saving..." : "Save Alert Rules"}
            </button>
          </div>
        </form>
      </div>

      {/* Step-by-Step Free Plaid Setup Guide */}
      <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4 text-xs">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-sky-600" />
          <h3 className="text-sm font-semibold text-slate-900">
            Free Personal Plaid Setup (2 Minutes)
          </h3>
        </div>

        <ol className="space-y-2.5 text-slate-600 list-decimal list-inside leading-relaxed">
          <li>
            Create a free developer account at{" "}
            <a
              href="https://dashboard.plaid.com/signup"
              target="_blank"
              rel="noopener noreferrer"
              className="text-sky-600 hover:underline font-medium"
            >
              dashboard.plaid.com
            </a>{" "}
            and open <strong>Developers → Keys</strong>.
          </li>
          <li>
            Paste your <code className="px-1.5 py-0.5 rounded bg-slate-100 text-emerald-700">client_id</code> and{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-emerald-700">secret</code> into{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-sky-700">.env.local</code> in your project root:
            <pre className="mt-2 p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-[11px] text-slate-700 overflow-x-auto">
{`PLAID_CLIENT_ID=your_client_id_here
PLAID_SECRET=your_sandbox_or_production_secret_here
PLAID_ENV=sandbox   # change to "production" for your real banks`}
            </pre>
          </li>
          <li>
            <strong>Sandbox test:</strong> Restart <code className="px-1.5 py-0.5 rounded bg-slate-100">npm run dev</code>, click{" "}
            <strong>Connect Bank via Plaid</strong>, pick any bank, and sign in with{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-amber-700">user_good</code> /{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-amber-700">pass_good</code>.
          </li>
          <li>
            <strong>Connect your real banks for free:</strong> In Plaid Dashboard, request <strong>Production</strong> access (Plaid&apos;s free Trial plan includes up to 10 live personal bank connections with zero monthly fees). For OAuth banks like Chase or Bank of America, add{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100 text-sky-700">
              {systemStatus.isVercel
                ? `${typeof window !== "undefined" ? window.location.origin : "https://your-domain.vercel.app"}/oauth-return`
                : "http://localhost:3001/oauth-return"}
            </code> under{" "}
            <strong>Developers → API → Allowed redirect URIs</strong> and set{" "}
            <code className="px-1.5 py-0.5 rounded bg-slate-100">
              PLAID_REDIRECT_URI=
              {systemStatus.isVercel
                ? `${typeof window !== "undefined" ? window.location.origin : "https://your-domain.vercel.app"}/oauth-return`
                : "http://localhost:3001/oauth-return"}
            </code>.
          </li>
        </ol>
      </div>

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
                <label className="block text-[11px] text-slate-500 mb-1">Current Value ($)</label>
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

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Notes (optional)</label>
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
