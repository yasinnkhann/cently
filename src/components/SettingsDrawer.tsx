"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Database,
  Download,
  KeyRound,
  Lock,
  RefreshCw,
  Send,
  Settings,
  ShieldCheck,
  Upload,
  X,
} from "lucide-react";
import { formatRelativeTime } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import ModalOverlay from "@/components/ModalOverlay";
import { useConfirm } from "@/components/ConfirmProvider";
import type {
  NotificationSettingsRecord,
  PlaidStatusInfo,
  SystemStatusInfo,
} from "@/types/finance";

interface SettingsDrawerProps {
  plaidStatus: PlaidStatusInfo;
  systemStatus: SystemStatusInfo;
  notificationSettings: NotificationSettingsRecord;
  onClose: () => void;
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

export default function SettingsDrawer({
  plaidStatus,
  systemStatus,
  notificationSettings,
  onClose,
  onRefresh,
  onNotify,
}: SettingsDrawerProps) {
  const confirm = useConfirm();
  const [downloadingBackup, setDownloadingBackup] = useState(false);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const backupFileInputRef = useRef<HTMLInputElement | null>(null);

  const [webhookInput, setWebhookInput] = useState(notificationSettings.webhookUrl ?? "");
  const [emailInput, setEmailInput] = useState(notificationSettings.emailTo ?? "");
  const [notifyHikes, setNotifyHikes] = useState(notificationSettings.notifyPriceHikes);
  const [notifyBills, setNotifyBills] = useState(notificationSettings.notifyBillsDue);
  const [notifyBudgets, setNotifyBudgets] = useState(notificationSettings.notifyOverBudget);
  const [notifyLarge, setNotifyLarge] = useState(notificationSettings.notifyLargeTx);
  const [largeThreshold, setLargeThreshold] = useState(String(notificationSettings.largeTxThreshold));
  const [savingNotif, setSavingNotif] = useState(false);
  const [testingNotif, setTestingNotif] = useState(false);
  const [showPlaidGuide, setShowPlaidGuide] = useState(!plaidStatus.configured);

  useEffect(() => {
    setWebhookInput(notificationSettings.webhookUrl ?? "");
    setEmailInput(notificationSettings.emailTo ?? "");
    setNotifyHikes(notificationSettings.notifyPriceHikes);
    setNotifyBills(notificationSettings.notifyBillsDue);
    setNotifyBudgets(notificationSettings.notifyOverBudget);
    setNotifyLarge(notificationSettings.notifyLargeTx);
    setLargeThreshold(String(notificationSettings.largeTxThreshold));
  }, [notificationSettings]);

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
      const ok = await confirm({
        title: "Restore backup",
        message:
          "Restore budgets, allocation rules, category rules, custom categories, account nicknames/APYs, tags, splits, goals, planned events & manual items from this backup?",
        confirmLabel: "Restore",
        tone: "default",
      });
      if (!ok) {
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

  const originHint = systemStatus.isVercel
    ? `${typeof window !== "undefined" ? window.location.origin : "https://your-domain.vercel.app"}/oauth-return`
    : "http://localhost:3001/oauth-return";

  return (
    <ModalOverlay onClose={onClose} ariaLabel="Settings and Data">
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl max-h-[88vh] overflow-y-auto rounded-2xl bg-[#f6f8fc] border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-white border border-slate-200 text-slate-700 flex items-center justify-center">
              <Settings className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-slate-900">Settings, Alerts &amp; Data</h2>
              <p className="text-[11px] text-slate-500">
                Security status, scheduled syncs, backups, notifications &amp; Plaid setup
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close settings"
            className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-200/70 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Security, Sync & Storage Status */}
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="w-4 h-4 text-emerald-600" />
              <h3 className="text-xs font-semibold text-slate-900">
                Security, Sync &amp; Storage Status
              </h3>
            </div>
            {plaidStatus.configured ? (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200 uppercase">
                <CheckCircle2 className="w-3 h-3" />
                Plaid {plaidStatus.env}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-50 text-amber-700 border border-amber-200">
                <KeyRound className="w-3 h-3" />
                Plaid Keys Needed
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
              <span className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                <Lock className="w-3 h-3" /> Access
              </span>
              <div className="font-semibold text-slate-800">
                {systemStatus.authMode === "google"
                  ? "Google OAuth"
                  : systemStatus.authMode === "both"
                    ? "Google + Passcode"
                    : systemStatus.authMode === "password"
                      ? "Passcode"
                      : systemStatus.isVercel
                        ? "Configure Auth"
                        : "Local (Optional)"}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
              <span className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                <Database className="w-3 h-3" /> Storage
              </span>
              <div className="font-semibold text-slate-800">
                {systemStatus.storageMode === "cloud"
                  ? "Cloud libSQL / Turso"
                  : systemStatus.storageMode === "local"
                    ? "Local SQLite"
                    : "Ephemeral /tmp"}
              </div>
            </div>

            <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-0.5">
              <span className="text-[10px] text-slate-500 inline-flex items-center gap-1">
                <RefreshCw className="w-3 h-3" /> Daily Sync
              </span>
              <div className="font-mono text-[11px] font-semibold text-sky-700">
                {systemStatus.lastScheduledSyncAt
                  ? `Ran ${formatRelativeTime(systemStatus.lastScheduledSyncAt)}`
                  : "08:00 PT"}
              </div>
            </div>
          </div>

          {systemStatus.scheduleRuns && systemStatus.scheduleRuns.length > 0 ? (
            <div className="pt-2 border-t border-slate-200/80 space-y-1.5">
              <div className="text-[10px] uppercase tracking-wider font-semibold text-slate-500">
                Recent Daily Sync Runs
              </div>
              <div className="space-y-1 max-h-32 overflow-y-auto">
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
                            ? (() => {
                                const alertCount = run.summary.alertsDispatched ?? 0;
                                const sentAny = Boolean(run.summary.sentWebhook || run.summary.sentEmail);
                                const alertLabel =
                                  run.summary.sentWebhook !== undefined || run.summary.sentEmail !== undefined
                                    ? `${alertCount} alert${alertCount === 1 ? "" : "s"} ${sentAny ? "sent" : "checked"}`
                                    : `${alertCount} alert${alertCount === 1 ? "" : "s"} active`;
                                return `${run.summary.syncedItems ?? 0} bank(s) • +${run.summary.totalAdded ?? 0} tx • ${alertLabel}`;
                              })()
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
          <div className="pt-2 border-t border-slate-200/80 flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-[11px] font-semibold text-slate-800">
                Full Data Backup &amp; Restore (JSON)
              </div>
              <div className="text-[10px] text-slate-400">
                Tokens AES-256-GCM encrypted in DB (excluded from backup file)
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={downloadingBackup}
                onClick={() => void handleDownloadBackup()}
                className="px-2.5 py-1.5 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Download className="w-3.5 h-3.5 text-emerald-600" />
                <span>{downloadingBackup ? "Exporting..." : "Backup"}</span>
              </button>
              <button
                type="button"
                disabled={restoringBackup}
                onClick={() => backupFileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 font-medium inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Upload className="w-3.5 h-3.5 text-sky-600" />
                <span>{restoringBackup ? "Restoring..." : "Restore"}</span>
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
        </div>

        {/* Proactive Alert Digests */}
        <form
          onSubmit={handleSaveNotifSettings}
          className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-4 h-4 text-amber-600" />
              <div>
                <h3 className="text-xs font-semibold text-slate-900">Proactive Alert Digests</h3>
                <p className="text-[10px] text-slate-500">
                  Sent during daily sync via Discord/Slack webhook or Resend email
                </p>
              </div>
            </div>
            <button
              type="button"
              disabled={testingNotif}
              onClick={() => void handleSendTestAlert()}
              className="px-2.5 py-1 rounded-lg bg-white hover:bg-slate-50 border border-slate-200 text-slate-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-50"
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
                className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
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
                className="w-full px-3 py-1.5 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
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
              Large ≥ $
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
              className="ml-auto px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold cursor-pointer disabled:opacity-50"
            >
              {savingNotif ? "Saving..." : "Save Alert Rules"}
            </button>
          </div>
        </form>

        {/* Collapsible Plaid Setup Guide */}
        <div className="p-4 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-3">
          <button
            type="button"
            onClick={() => setShowPlaidGuide((v) => !v)}
            className="w-full flex items-center justify-between gap-2 text-left cursor-pointer"
          >
            <span className="inline-flex items-center gap-2 font-semibold text-slate-900">
              <ShieldCheck className="w-4 h-4 text-sky-600" />
              Free Personal Plaid Setup Guide
            </span>
            {showPlaidGuide ? (
              <ChevronUp className="w-4 h-4 text-slate-400" />
            ) : (
              <ChevronDown className="w-4 h-4 text-slate-400" />
            )}
          </button>

          {showPlaidGuide ? (
            <ol className="space-y-2 text-slate-600 list-decimal list-inside leading-relaxed text-[11px]">
              <li>
                Create a free account at{" "}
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
                Set <code className="px-1 py-0.5 rounded bg-slate-100 text-emerald-700">PLAID_CLIENT_ID</code>,{" "}
                <code className="px-1 py-0.5 rounded bg-slate-100 text-emerald-700">PLAID_SECRET</code>, and{" "}
                <code className="px-1 py-0.5 rounded bg-slate-100 text-sky-700">PLAID_ENV=production</code> in your environment.
              </li>
              <li>
                For OAuth banks (Chase, BoA, Capital One), allow{" "}
                <code className="px-1 py-0.5 rounded bg-slate-100 text-sky-700">{originHint}</code>{" "}
                and set <code className="px-1 py-0.5 rounded bg-slate-100">PLAID_REDIRECT_URI={originHint}</code>.
              </li>
            </ol>
          ) : null}
        </div>
      </div>
    </ModalOverlay>
  );
}
