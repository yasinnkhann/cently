"use client";

import { useMemo, useState } from "react";
import {
  AlertTriangle,
  Archive,
  Award,
  CalendarClock,
  Check,
  CreditCard,
  History,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from "lucide-react";
import {
  findPriorMatchingCards,
  getCardPerkPeriodKey,
} from "@/lib/analyticsCore";
import { formatShortDate, getLocalIsoDate } from "@/lib/format";
import { fetchJson } from "@/lib/http";
import { useMoney } from "@/components/PrivacyProvider";
import { useConfirm } from "@/components/ConfirmProvider";
import ModalOverlay from "@/components/ModalOverlay";
import type {
  AccountRecord,
  CardPerkCadence,
  CardPerkItem,
  CardTrackerInsightRecord,
  CardTrackersSummary,
  CardTrackerStatus,
} from "@/types/finance";

interface CardTrackerSectionProps {
  cardTrackers?: CardTrackersSummary;
  accounts: AccountRecord[];
  onRefresh: () => Promise<void>;
  onNotify: (msg: string, type?: "success" | "error" | "info") => void;
}

const STATUS_META: Record<CardTrackerStatus, { label: string; badge: string }> = {
  active: { label: "Active", badge: "bg-indigo-50 text-indigo-700 border-indigo-200" },
  bonus_earned: { label: "Bonus Earned", badge: "bg-emerald-50 text-emerald-700 border-emerald-200" },
  keep: { label: "Keep", badge: "bg-sky-50 text-sky-700 border-sky-200" },
  canceled: { label: "Canceled", badge: "bg-slate-100 text-slate-600 border-slate-200" },
};

const CADENCE_LABEL: Record<CardPerkCadence, string> = {
  one_time: "One-time",
  monthly: "Monthly",
  quarterly: "Quarterly",
  annual: "Annual",
};

function formatMonthsAgo(months: number | null): string | null {
  if (months === null) return null;
  if (months === 0) return "<1 mo ago";
  if (months < 12) return `${months} mo ago`;
  const yrs = Math.floor(months / 12);
  const rem = months % 12;
  return rem === 0 ? `${yrs} yr ago` : `${yrs} yr ${rem} mo ago`;
}

export default function CardTrackerSection({
  cardTrackers,
  accounts,
  onRefresh,
  onNotify,
}: CardTrackerSectionProps) {
  const { formatMoney } = useMoney();
  const confirm = useConfirm();
  const todayIso = useMemo(() => getLocalIsoDate(), []);
  const cards = useMemo(() => cardTrackers?.cards ?? [], [cardTrackers]);
  const creditAccounts = useMemo(
    () => accounts.filter((a) => a.type === "credit"),
    [accounts]
  );

  const [viewMode, setViewMode] = useState<"active" | "canceled">("active");
  const [searchQuery, setSearchQuery] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);

  // Add / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<CardTrackerInsightRecord | null>(null);
  const [formAccountId, setFormAccountId] = useState("");
  const [formCardName, setFormCardName] = useState("");
  const [formIssuer, setFormIssuer] = useState("");
  const [formMask, setFormMask] = useState("");
  const [formStatus, setFormStatus] = useState<CardTrackerStatus>("active");
  const [formOpenedDate, setFormOpenedDate] = useState(() => getLocalIsoDate());
  const [formCanceledDate, setFormCanceledDate] = useState("");
  const [formBonusReceivedDate, setFormBonusReceivedDate] = useState("");
  const [formRenewalDate, setFormRenewalDate] = useState("");
  const [formAnnualFee, setFormAnnualFee] = useState("");
  const [formBonusTarget, setFormBonusTarget] = useState("");
  const [formBonusWindow, setFormBonusWindow] = useState("3");
  const [formBonusDeadline, setFormBonusDeadline] = useState("");
  const [formManualSpend, setFormManualSpend] = useState("");
  const [formBonusLabel, setFormBonusLabel] = useState("");
  const [formBonusValue, setFormBonusValue] = useState("");
  const [formBonusEarned, setFormBonusEarned] = useState(false);
  const [formInactivityDays, setFormInactivityDays] = useState("90");
  const [formMuteInactivity, setFormMuteInactivity] = useState(false);
  const [formNotes, setFormNotes] = useState("");
  const [formPerks, setFormPerks] = useState<CardPerkItem[]>([]);
  const [newPerkLabel, setNewPerkLabel] = useState("");
  const [newPerkValue, setNewPerkValue] = useState("");
  const [newPerkCadence, setNewPerkCadence] = useState<CardPerkCadence>("annual");
  const [saving, setSaving] = useState(false);

  // Quick Cancel modal state (preserves card in Past / Canceled history)
  const [cancelTarget, setCancelTarget] = useState<CardTrackerInsightRecord | null>(null);
  const [cancelDateInput, setCancelDateInput] = useState(() => getLocalIsoDate());

  const openAddModal = () => {
    setEditing(null);
    setFormAccountId("");
    setFormCardName("");
    setFormIssuer("");
    setFormMask("");
    setFormStatus("active");
    setFormOpenedDate(getLocalIsoDate());
    setFormCanceledDate("");
    setFormBonusReceivedDate("");
    setFormRenewalDate("");
    setFormAnnualFee("");
    setFormBonusTarget("");
    setFormBonusWindow("3");
    setFormBonusDeadline("");
    setFormManualSpend("");
    setFormBonusLabel("");
    setFormBonusValue("");
    setFormBonusEarned(false);
    setFormInactivityDays("90");
    setFormMuteInactivity(false);
    setFormNotes("");
    setFormPerks([]);
    setNewPerkLabel("");
    setNewPerkValue("");
    setNewPerkCadence("annual");
    setModalOpen(true);
  };

  const openEditModal = (card: CardTrackerInsightRecord) => {
    setEditing(card);
    setFormAccountId(card.accountId ?? "");
    setFormCardName(card.cardName);
    setFormIssuer(card.issuer ?? "");
    setFormMask(card.mask ?? "");
    setFormStatus(card.status);
    setFormOpenedDate(card.openedDate ?? "");
    setFormCanceledDate(card.canceledDate ?? "");
    setFormBonusReceivedDate(card.bonusReceivedDate ?? "");
    setFormRenewalDate(card.renewalDate ?? "");
    setFormAnnualFee(card.annualFee > 0 ? String(card.annualFee) : "");
    setFormBonusTarget(card.bonusSpendTarget !== null ? String(card.bonusSpendTarget) : "");
    setFormBonusWindow(card.bonusWindowMonths !== null ? String(card.bonusWindowMonths) : "");
    setFormBonusDeadline(card.bonusDeadline ?? "");
    setFormManualSpend(card.bonusManualSpend > 0 ? String(card.bonusManualSpend) : "");
    setFormBonusLabel(card.bonusLabel ?? "");
    setFormBonusValue(card.bonusValue !== null ? String(card.bonusValue) : "");
    setFormBonusEarned(card.bonusEarned);
    setFormInactivityDays(String(card.inactivityThresholdDays || 90));
    setFormMuteInactivity(card.muteInactivityAlert);
    setFormNotes(card.notes ?? "");
    setFormPerks(card.perks.map((p) => ({ ...p, usedPeriods: [...p.usedPeriods] })));
    setNewPerkLabel("");
    setNewPerkValue("");
    setNewPerkCadence("annual");
    setModalOpen(true);
  };

  const priorMatches = useMemo(() => {
    if (!modalOpen || !formCardName.trim()) return [];
    return findPriorMatchingCards(formCardName, cards, editing?.id ?? null);
  }, [modalOpen, formCardName, cards, editing]);

  const displayedCards = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (q) {
      return cards.filter(
        (c) =>
          c.cardName.toLowerCase().includes(q) ||
          (c.issuer ?? "").toLowerCase().includes(q) ||
          (c.mask ?? "").toLowerCase().includes(q) ||
          (c.bonusLabel ?? "").toLowerCase().includes(q) ||
          (c.notes ?? "").toLowerCase().includes(q) ||
          c.perks.some((p) => p.label.toLowerCase().includes(q))
      );
    }
    return cards.filter((c) =>
      viewMode === "canceled" ? c.status === "canceled" : c.status !== "canceled"
    );
  }, [cards, searchQuery, viewMode]);

  const handleLinkedAccountChange = (accId: string) => {
    setFormAccountId(accId);
    const acc = creditAccounts.find((a) => a.id === accId);
    if (!acc) return;
    if (!formCardName.trim()) setFormCardName(acc.name);
    if (!formIssuer.trim()) setFormIssuer(acc.institutionName);
    if (!formMask.trim() && acc.mask) setFormMask(acc.mask);
  };

  const handleAddPerkDraft = () => {
    const label = newPerkLabel.trim();
    const val = Number(newPerkValue);
    if (!label || !Number.isFinite(val) || val < 0) return;
    setFormPerks((prev) => [
      ...prev,
      {
        id: `perk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        label,
        value: Number(val.toFixed(2)),
        cadence: newPerkCadence,
        usedPeriods: [],
      },
    ]);
    setNewPerkLabel("");
    setNewPerkValue("");
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formCardName.trim()) {
      onNotify("Enter a card name", "error");
      return;
    }
    setSaving(true);
    try {
      const payload = {
        accountId: formAccountId || null,
        cardName: formCardName.trim(),
        issuer: formIssuer.trim() || null,
        mask: formMask.trim() || null,
        status: formStatus,
        openedDate: formOpenedDate.trim() || null,
        canceledDate: formStatus === "canceled" ? formCanceledDate.trim() || todayIso : formCanceledDate.trim() || null,
        bonusReceivedDate: formBonusReceivedDate.trim() || null,
        renewalDate: formRenewalDate.trim() || null,
        annualFee: formAnnualFee.trim() === "" ? 0 : Number(formAnnualFee),
        bonusSpendTarget: formBonusTarget.trim() === "" ? null : Number(formBonusTarget),
        bonusWindowMonths: formBonusWindow.trim() === "" ? null : Number(formBonusWindow),
        bonusDeadline: formBonusDeadline.trim() || null,
        bonusManualSpend: formManualSpend.trim() === "" ? 0 : Number(formManualSpend),
        bonusLabel: formBonusLabel.trim() || null,
        bonusValue: formBonusValue.trim() === "" ? null : Number(formBonusValue),
        bonusEarned: formBonusEarned,
        inactivityThresholdDays: formInactivityDays.trim() === "" ? 90 : Number(formInactivityDays),
        muteInactivityAlert: formMuteInactivity,
        perks: formPerks,
        notes: formNotes.trim() || null,
      };
      if (editing) {
        await fetchJson(`/api/card-trackers/${editing.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          fallbackError: "Failed to update card",
        });
      } else {
        await fetchJson("/api/card-trackers", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          fallbackError: "Failed to add card",
        });
      }
      setModalOpen(false);
      await onRefresh();
      onNotify(
        editing ? `Updated ${formCardName.trim()}` : `Added ${formCardName.trim()} to tracker`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to save card", "error");
    } finally {
      setSaving(false);
    }
  };

  const handleTogglePerk = async (card: CardTrackerInsightRecord, perkId: string) => {
    const nextPerks = card.perks.map((p) => {
      if (p.id !== perkId) return p;
      const periodKey = getCardPerkPeriodKey(p.cadence, todayIso);
      const has = p.usedPeriods.includes(periodKey);
      return {
        ...p,
        usedPeriods: has
          ? p.usedPeriods.filter((k) => k !== periodKey)
          : [...p.usedPeriods, periodKey],
      };
    });
    setBusyId(card.id);
    try {
      await fetchJson(`/api/card-trackers/${card.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ perks: nextPerks }),
        fallbackError: "Failed to update perk",
      });
      await onRefresh();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update perk", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleMarkBonusEarned = async (card: CardTrackerInsightRecord) => {
    const nextEarned = !card.bonusEarned;
    setBusyId(card.id);
    try {
      await fetchJson(`/api/card-trackers/${card.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          bonusEarned: nextEarned,
          bonusReceivedDate: nextEarned ? card.bonusReceivedDate || todayIso : null,
          status:
            nextEarned && card.status === "active"
              ? "bonus_earned"
              : !nextEarned && card.status === "bonus_earned"
                ? "active"
                : card.status,
        }),
        fallbackError: "Failed to update bonus status",
      });
      await onRefresh();
      onNotify(
        nextEarned ? `Marked ${card.cardName} bonus earned` : `Reset bonus status on ${card.cardName}`,
        "success"
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to update bonus", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleConfirmCancelCard = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cancelTarget) return;
    setBusyId(cancelTarget.id);
    try {
      await fetchJson(`/api/card-trackers/${cancelTarget.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          status: "canceled",
          canceledDate: cancelDateInput || todayIso,
        }),
        fallbackError: "Failed to archive card",
      });
      const name = cancelTarget.cardName;
      setCancelTarget(null);
      setViewMode("canceled");
      await onRefresh();
      onNotify(`Moved ${name} to Past / Canceled history`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to cancel card", "error");
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteCard = async (card: CardTrackerInsightRecord) => {
    const ok = await confirm({
      title: "Delete card record",
      message: `Permanently delete "${card.cardName}" from your history? To keep your past bonus & perk history, use Cancel instead.`,
      confirmLabel: "Delete permanently",
    });
    if (!ok) return;
    setBusyId(card.id);
    try {
      await fetchJson(`/api/card-trackers/${card.id}`, {
        method: "DELETE",
        fallbackError: "Failed to delete card",
      });
      await onRefresh();
      onNotify(`Deleted ${card.cardName}`, "info");
    } catch (err) {
      onNotify(err instanceof Error ? err.message : "Failed to delete card", "error");
    } finally {
      setBusyId(null);
    }
  };

  const activeCount = cardTrackers?.activeCount ?? 0;
  const canceledCount = cardTrackers?.canceledCount ?? 0;
  const opened24Count = cardTrackers?.openedLast24MoCount ?? 0;
  const totalNet = cardTrackers?.totalNetValue ?? 0;

  return (
    <div className="p-5 rounded-2xl bg-white shadow-xs border border-slate-200/90 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-indigo-50 text-indigo-700 flex items-center justify-center shrink-0">
            <Award className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-semibold text-slate-900">Card Perks &amp; Tracker</h3>
            <p className="text-[11px] text-slate-500">
              Track card bonuses, perks used, inactivity warnings, renewal dates &amp; canceled-card history
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={openAddModal}
          className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Track Card</span>
        </button>
      </div>

      {/* Summary strip */}
      {cards.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs font-mono">
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[10px] font-sans uppercase text-slate-500">Active Cards</div>
            <div className="text-base font-bold text-slate-900 mt-0.5">{activeCount}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[10px] font-sans uppercase text-slate-500">Past / Canceled</div>
            <div className="text-base font-bold text-slate-700 mt-0.5">{canceledCount}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80">
            <div className="text-[10px] font-sans uppercase text-slate-500">Opened (24 mo)</div>
            <div className="text-base font-bold text-indigo-700 mt-0.5">{opened24Count}</div>
          </div>
          <div className="p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200">
            <div className="text-[10px] font-sans uppercase text-emerald-700">Total Net Value</div>
            <div
              className={`text-base font-bold mt-0.5 ${
                totalNet >= 0 ? "text-emerald-700" : "text-rose-600"
              }`}
            >
              {formatMoney(totalNet, { signed: true, decimals: 0 })}
            </div>
          </div>
        </div>
      ) : null}

      {/* Search past cards + Active / Past toggle */}
      {cards.length > 0 ? (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="inline-flex rounded-lg bg-slate-100 border border-slate-200 p-0.5 text-[11px]">
            <button
              type="button"
              onClick={() => setViewMode("active")}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-all ${
                viewMode === "active" && !searchQuery.trim()
                  ? "bg-white text-slate-900 font-semibold shadow-2xs"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              Active ({activeCount})
            </button>
            <button
              type="button"
              onClick={() => setViewMode("canceled")}
              className={`px-2.5 py-1 rounded-md cursor-pointer transition-all inline-flex items-center gap-1 ${
                viewMode === "canceled" && !searchQuery.trim()
                  ? "bg-white text-slate-900 font-semibold shadow-2xs"
                  : "text-slate-500 hover:text-slate-900"
              }`}
            >
              <History className="w-3 h-3" />
              Past / Canceled ({canceledCount})
            </button>
          </div>

          <div className="relative flex-1 sm:flex-none sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Check if you had a card before…"
              className="w-full pl-8 pr-7 py-1.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-800 outline-none focus:bg-white focus:border-indigo-400"
            />
            {searchQuery ? (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="p-0.5 rounded text-slate-400 hover:text-slate-700 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                aria-label="Clear card search"
              >
                <X className="w-3 h-3" />
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Unclaimed Current-Period Credits Banner */}
      {(() => {
        const activeCards = cards.filter((c) => c.status !== "canceled");
        let unclaimedCount = 0;
        let unclaimedValue = 0;
        let cardsWithUnclaimed = 0;
        for (const c of activeCards) {
          let cardUnclaimed = 0;
          for (const perk of c.perks) {
            const key = getCardPerkPeriodKey(perk.cadence, todayIso);
            if (!perk.usedPeriods.includes(key)) {
              unclaimedCount += 1;
              unclaimedValue += perk.value;
              cardUnclaimed += 1;
            }
          }
          if (cardUnclaimed > 0) cardsWithUnclaimed += 1;
        }
        if (unclaimedCount === 0) return null;
        return (
          <div className="px-3.5 py-2.5 rounded-xl bg-indigo-50/70 border border-indigo-200 text-xs text-indigo-950 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Sparkles className="w-3.5 h-3.5 text-indigo-600 shrink-0" />
              <span>
                <strong>{todayIso.slice(0, 4)} Perks Refreshed:</strong>{" "}
                <strong className="font-mono">{unclaimedCount}</strong> unclaimed credit
                {unclaimedCount === 1 ? "" : "s"} worth{" "}
                <strong className="font-mono text-emerald-700">
                  {formatMoney(unclaimedValue, { decimals: 0 })}
                </strong>{" "}
                ready across {cardsWithUnclaimed} active card{cardsWithUnclaimed === 1 ? "" : "s"}.
              </span>
            </div>
          </div>
        );
      })()}

      {/* Card list */}
      {cards.length === 0 ? (
        <div className="py-7 px-4 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl space-y-1.5">
          <CreditCard className="w-6 h-6 text-slate-400 mx-auto" />
          <p className="font-semibold text-slate-800">No cards tracked yet</p>
          <p>
            Add your active cards (or past canceled cards!) to track sign-up bonus spend, perks used, inactivity warnings, and when you last earned each card&apos;s bonus.
          </p>
        </div>
      ) : displayedCards.length === 0 ? (
        <div className="py-6 text-center text-xs text-slate-500 border border-dashed border-slate-200 rounded-xl">
          {searchQuery.trim()
            ? `No active or canceled cards matched "${searchQuery.trim()}".`
            : viewMode === "canceled"
              ? "No canceled cards archived yet. When you cancel a card, click Archive / Cancel on it to keep its bonus history forever."
              : "No active cards tracked right now."}
        </div>
      ) : (
        <div className="space-y-3">
          {displayedCards.map((card) => {
            const meta = STATUS_META[card.status];
            const isCanceled = card.status === "canceled";
            const busy = busyId === card.id;
            const bonusAgo = formatMonthsAgo(card.monthsSinceBonus);
            const canceledAgo = formatMonthsAgo(card.monthsSinceCanceled);

            return (
              <div
                key={card.id}
                className={`p-4 rounded-xl border text-xs space-y-3 ${
                  isCanceled
                    ? "bg-slate-50/70 border-slate-200"
                    : card.isInactive
                      ? "bg-amber-50/40 border-amber-200"
                      : "bg-slate-50 border-slate-200/90"
                }`}
              >
                {/* Row header */}
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-semibold text-slate-900">{card.cardName}</span>
                      {card.mask ? (
                        <span className="font-mono text-[11px] text-slate-500">••{card.mask}</span>
                      ) : null}
                      {card.issuer ? (
                        <span className="text-[11px] text-slate-500">({card.issuer})</span>
                      ) : null}
                      <span className={`px-1.5 py-0.5 rounded-full border text-[10px] font-medium ${meta.badge}`}>
                        {meta.label}
                      </span>
                      {card.isInactive ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-medium inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          {card.daysSinceLastActivity !== null
                            ? `Idle ${card.daysSinceLastActivity}d`
                            : "No spend yet"}
                        </span>
                      ) : null}
                      {!isCanceled && card.annualFee > 0 && card.isRenewalSoon && card.daysUntilRenewal !== null ? (
                        <span className="px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-700 border border-rose-200 text-[10px] font-medium inline-flex items-center gap-1">
                          <CalendarClock className="w-3 h-3" />
                          {card.daysUntilRenewal > 0
                            ? `Fee in ${card.daysUntilRenewal}d`
                            : card.daysUntilRenewal === 0
                              ? "Fee today"
                              : `Renewed ${Math.abs(card.daysUntilRenewal)}d ago`}
                        </span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-500">
                      {card.openedDate ? <span>Opened {formatShortDate(card.openedDate)} {card.openedDate.slice(0, 4)}</span> : null}
                      {isCanceled && card.canceledDate ? (
                        <span className="font-medium text-slate-700">
                          Canceled {formatShortDate(card.canceledDate)} {card.canceledDate.slice(0, 4)}
                          {canceledAgo ? ` (${canceledAgo})` : ""}
                        </span>
                      ) : null}
                      {!isCanceled && card.effectiveRenewalDate ? (
                        <span>
                          Renewal {formatShortDate(card.effectiveRenewalDate)} {card.effectiveRenewalDate.slice(0, 4)}
                        </span>
                      ) : null}
                      {card.annualFee > 0 ? (
                        <span className="font-mono">AF {formatMoney(card.annualFee, { decimals: 0 })}</span>
                      ) : (
                        <span>No AF</span>
                      )}
                      {!isCanceled && card.daysSinceLastActivity !== null && !card.isInactive ? (
                        <span>Last used {card.daysSinceLastActivity}d ago</span>
                      ) : null}
                      {card.bonusEarned && (card.bonusReceivedDate || bonusAgo) ? (
                        <span className="text-emerald-700 font-medium">
                          Bonus received
                          {card.bonusReceivedDate
                            ? ` ${formatShortDate(card.bonusReceivedDate)} ${card.bonusReceivedDate.slice(0, 4)}`
                            : ""}
                          {bonusAgo ? ` (${bonusAgo})` : ""}
                        </span>
                      ) : null}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <div className="text-right font-mono mr-1">
                      <div
                        className={`text-sm font-bold ${
                          card.netValue >= 0 ? "text-emerald-700" : "text-rose-600"
                        }`}
                      >
                        {formatMoney(card.netValue, { signed: true, decimals: 0 })}
                      </div>
                      <div className="text-[10px] font-sans text-slate-500">net value</div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => openEditModal(card)}
                      className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-200/70 hover:text-slate-900 cursor-pointer"
                      title="Edit card tracker"
                      aria-label={`Edit ${card.cardName}`}
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    {!isCanceled ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => {
                          setCancelTarget(card);
                          setCancelDateInput(todayIso);
                        }}
                        className="p-1.5 rounded-lg text-slate-500 hover:bg-amber-100 hover:text-amber-800 cursor-pointer"
                        title="Mark canceled (keeps full bonus & perk history)"
                        aria-label={`Archive ${card.cardName} as canceled`}
                      >
                        <Archive className="w-3.5 h-3.5" />
                      </button>
                    ) : null}
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteCard(card)}
                      className="p-1.5 rounded-lg text-slate-400 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                      title="Delete permanently"
                      aria-label={`Delete ${card.cardName}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                {/* Sign-up Bonus Progress */}
                {card.bonusSpendTarget !== null && card.bonusSpendTarget > 0 ? (
                  <div className="p-2.5 rounded-lg bg-white border border-slate-200/80 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-medium text-slate-800 inline-flex items-center gap-1.5">
                        <Sparkles className="w-3.5 h-3.5 text-indigo-600" />
                        <span>
                          Welcome Bonus{card.bonusLabel ? `: ${card.bonusLabel}` : ""}
                          {card.bonusValue ? ` (${formatMoney(card.bonusValue, { decimals: 0 })} est.)` : ""}
                        </span>
                      </span>
                      <div className="flex items-center gap-2 font-mono text-[11px]">
                        <span>
                          {formatMoney(card.totalBonusSpend, { decimals: 0 })} /{" "}
                          {formatMoney(card.bonusSpendTarget, { decimals: 0 })}
                        </span>
                        {!isCanceled ? (
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() => void handleMarkBonusEarned(card)}
                            className={`px-2 py-0.5 rounded-md font-sans text-[10px] font-semibold border cursor-pointer transition-colors ${
                              card.bonusEarned
                                ? "bg-emerald-50 text-emerald-700 border-emerald-200 hover:bg-emerald-100"
                                : "bg-slate-50 text-slate-700 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700"
                            }`}
                          >
                            {card.bonusEarned ? "✓ Earned" : "Mark Earned"}
                          </button>
                        ) : card.bonusEarned ? (
                          <span className="px-2 py-0.5 rounded-md font-sans text-[10px] font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                            ✓ Earned
                          </span>
                        ) : null}
                      </div>
                    </div>

                    <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          card.bonusEarned || (card.bonusProgressPct ?? 0) >= 100
                            ? "bg-emerald-500"
                            : "bg-indigo-500"
                        }`}
                        style={{ width: `${Math.min(100, card.bonusProgressPct ?? 0)}%` }}
                      />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-slate-500">
                      <span>
                        {card.bonusEarned
                          ? "Bonus completed"
                          : card.bonusRemaining !== null && card.bonusRemaining > 0
                            ? `${formatMoney(card.bonusRemaining, { decimals: 0 })} left`
                            : "Spend requirement met!"}
                        {!card.accountId ? " • manual tracking" : ""}
                      </span>
                      {!card.bonusEarned && card.effectiveBonusDeadline && !isCanceled ? (
                        <span className="font-mono">
                          Due {formatShortDate(card.effectiveBonusDeadline)}
                          {card.daysLeftForBonus !== null && card.daysLeftForBonus >= 0
                            ? ` (${card.daysLeftForBonus}d left${
                                card.dailyPaceNeeded
                                  ? ` · ${formatMoney(card.dailyPaceNeeded, { decimals: 0 })}/day`
                                  : ""
                              })`
                            : " (past window)"}
                        </span>
                      ) : null}
                    </div>
                  </div>
                ) : card.bonusLabel || card.bonusValue ? (
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                    <span>
                      Bonus: <strong>{card.bonusLabel || "Welcome offer"}</strong>
                      {card.bonusValue ? ` (${formatMoney(card.bonusValue, { decimals: 0 })} est.)` : ""}
                    </span>
                    {!isCanceled ? (
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void handleMarkBonusEarned(card)}
                        className={`px-2 py-0.5 rounded-md text-[10px] font-semibold border cursor-pointer ${
                          card.bonusEarned
                            ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                            : "bg-white text-slate-600 border-slate-200 hover:bg-emerald-50 hover:text-emerald-700"
                        }`}
                      >
                        {card.bonusEarned ? "✓ Earned" : "Mark Earned"}
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {/* Perks & Credits checklist */}
                {card.perks.length > 0 ? (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-[10px] uppercase tracking-wider text-slate-500">
                      <span>Perks &amp; Credits</span>
                      <span className="font-mono normal-case text-emerald-700 font-semibold">
                        +{formatMoney(card.perksValueEarned, { decimals: 0 })} redeemed
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {card.perks.map((perk) => {
                        const periodKey = getCardPerkPeriodKey(perk.cadence, todayIso);
                        const checkedNow = perk.usedPeriods.includes(periodKey);
                        const timesUsed = perk.usedPeriods.length;
                        return (
                          <button
                            key={perk.id}
                            type="button"
                            disabled={busy || isCanceled}
                            onClick={() => void handleTogglePerk(card, perk.id)}
                            className={`px-2 py-1 rounded-lg border text-[11px] inline-flex items-center gap-1.5 transition-colors ${
                              isCanceled ? "cursor-default" : "cursor-pointer"
                            } ${
                              checkedNow || (isCanceled && timesUsed > 0)
                                ? "bg-emerald-50 border-emerald-200 text-emerald-800"
                                : "bg-white border-slate-200 text-slate-700 hover:border-emerald-300"
                            }`}
                            title={`${CADENCE_LABEL[perk.cadence]} • Used ${timesUsed}x`}
                          >
                            <span
                              className={`w-3.5 h-3.5 rounded flex items-center justify-center shrink-0 ${
                                checkedNow || (isCanceled && timesUsed > 0)
                                  ? "bg-emerald-600 text-white"
                                  : "border border-slate-300 bg-white"
                              }`}
                            >
                              {checkedNow || (isCanceled && timesUsed > 0) ? (
                                <Check className="w-2.5 h-2.5" />
                              ) : null}
                            </span>
                            <span>{perk.label}</span>
                            <span className="font-mono text-[10px] opacity-80">
                              {formatMoney(perk.value, { decimals: 0 })}
                              {timesUsed > 1 ? `×${timesUsed}` : perk.cadence !== "one_time" ? `/${perk.cadence === "monthly" ? "mo" : perk.cadence === "quarterly" ? "qtr" : "yr"}` : ""}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}

                {card.notes ? (
                  <div className="text-[11px] text-slate-500 italic">{card.notes}</div>
                ) : null}
              </div>
            );
          })}
        </div>
      )}

      {/* Quick Cancel / Archive Modal */}
      {cancelTarget ? (
        <ModalOverlay onClose={() => setCancelTarget(null)} ariaLabel="Archive canceled card">
          <form
            onSubmit={(e) => void handleConfirmCancelCard(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div>
              <h3 className="text-sm font-semibold text-slate-900">
                Archive {cancelTarget.cardName} as Canceled
              </h3>
              <p className="text-[11px] text-slate-500 mt-1">
                Keeps your open date, bonus earned date, perks used, and net value permanently in <strong>Past / Canceled</strong> so you&apos;ll know if you ever consider applying again.
              </p>
            </div>
            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Canceled Date</label>
              <input
                type="date"
                required
                value={cancelDateInput}
                onChange={(e) => setCancelDateInput(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
              />
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setCancelTarget(null)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium cursor-pointer"
              >
                Back
              </button>
              <button
                type="submit"
                disabled={busyId === cancelTarget.id}
                className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-semibold cursor-pointer"
              >
                Move to Past Cards
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}

      {/* Add / Edit Card Tracker Modal */}
      {modalOpen ? (
        <ModalOverlay onClose={() => setModalOpen(false)} ariaLabel="Track credit card">
          <form
            onSubmit={(e) => void handleSave(e)}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl max-h-[88vh] overflow-y-auto rounded-2xl bg-white border border-slate-300 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-bold text-slate-900">
                {editing ? `Edit ${editing.cardName}` : "Track a Credit Card"}
              </h3>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 rounded text-slate-500 hover:text-slate-900 cursor-pointer"
                aria-label="Close card modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Live Past-Card Warning Banner */}
            {priorMatches.length > 0 ? (
              <div className="p-3 rounded-xl bg-amber-50 border border-amber-300 text-amber-950 space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
                  <span>You&apos;ve had a similar card before!</span>
                </div>
                {priorMatches.map((m) => (
                  <div key={m.id} className="text-[11px] pl-5">
                    <strong>{m.cardName}</strong> ({STATUS_META[m.status].label})
                    {m.openedDate ? ` • Opened ${m.openedDate}` : ""}
                    {m.canceledDate ? ` • Canceled ${m.canceledDate}` : ""}
                    {m.bonusEarned
                      ? ` • Got bonus${m.bonusReceivedDate ? ` ${m.bonusReceivedDate}` : ""}${
                          m.bonusValue ? ` (${formatMoney(m.bonusValue, { decimals: 0 })})` : ""
                        }`
                      : " • Bonus not marked earned"}
                  </div>
                ))}
              </div>
            ) : null}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="sm:col-span-2">
                <label className="block text-[11px] text-slate-500 mb-1">
                  Link Synced Credit Card (optional — auto-tracks spend &amp; inactivity)
                </label>
                <select
                  value={formAccountId}
                  onChange={(e) => handleLinkedAccountChange(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                >
                  <option value="">Manual / unlinked (or past canceled card)</option>
                  {creditAccounts.map((acc) => (
                    <option key={acc.id} value={acc.id}>
                      {acc.name} {acc.mask ? `••${acc.mask}` : ""} ({acc.institutionName})
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Card Name *</label>
                <input
                  type="text"
                  required
                  value={formCardName}
                  onChange={(e) => setFormCardName(e.target.value)}
                  placeholder="Chase Sapphire Preferred"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                />
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="col-span-2">
                  <label className="block text-[11px] text-slate-500 mb-1">Issuer</label>
                  <input
                    type="text"
                    value={formIssuer}
                    onChange={(e) => setFormIssuer(e.target.value)}
                    placeholder="Chase"
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Last 4</label>
                  <input
                    type="text"
                    maxLength={4}
                    value={formMask}
                    onChange={(e) => setFormMask(e.target.value)}
                    placeholder="4821"
                    className="w-full px-2.5 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Status</label>
                <select
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as CardTrackerStatus)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
                >
                  <option value="active">Active (earning bonus)</option>
                  <option value="bonus_earned">Bonus Earned</option>
                  <option value="keep">Keep Long-Term</option>
                  <option value="canceled">Canceled (archived)</option>
                </select>
              </div>

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Opened Date</label>
                <input
                  type="date"
                  value={formOpenedDate}
                  onChange={(e) => setFormOpenedDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>

              {formStatus === "canceled" ? (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">Canceled Date</label>
                  <input
                    type="date"
                    value={formCanceledDate}
                    onChange={(e) => setFormCanceledDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                  />
                </div>
              ) : (
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    Renewal Date (auto = +1 yr)
                  </label>
                  <input
                    type="date"
                    value={formRenewalDate}
                    onChange={(e) => setFormRenewalDate(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-[11px] text-slate-500 mb-1">Annual Fee ($)</label>
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={formAnnualFee}
                  onChange={(e) => setFormAnnualFee(e.target.value)}
                  placeholder="95"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
            </div>

            {/* Welcome Bonus Details */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-3">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Welcome Bonus Requirements
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Spend Target ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="100"
                    value={formBonusTarget}
                    onChange={(e) => setFormBonusTarget(e.target.value)}
                    placeholder="4000"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Window (mo)</label>
                  <input
                    type="number"
                    min="1"
                    max="36"
                    value={formBonusWindow}
                    onChange={(e) => setFormBonusWindow(e.target.value)}
                    placeholder="3"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Or Deadline</label>
                  <input
                    type="date"
                    value={formBonusDeadline}
                    onChange={(e) => setFormBonusDeadline(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Extra / Pre-sync ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="10"
                    value={formManualSpend}
                    onChange={(e) => setFormManualSpend(e.target.value)}
                    placeholder="0"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Bonus Label</label>
                  <input
                    type="text"
                    value={formBonusLabel}
                    onChange={(e) => setFormBonusLabel(e.target.value)}
                    placeholder="75,000 pts"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Est. Value ($)</label>
                  <input
                    type="number"
                    min="0"
                    step="25"
                    value={formBonusValue}
                    onChange={(e) => setFormBonusValue(e.target.value)}
                    placeholder="750"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] text-slate-500 mb-1">Bonus Received Date</label>
                  <input
                    type="date"
                    value={formBonusReceivedDate}
                    onChange={(e) => setFormBonusReceivedDate(e.target.value)}
                    className="w-full px-2 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                  />
                </div>
              </div>
              <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={formBonusEarned}
                  onChange={(e) => setFormBonusEarned(e.target.checked)}
                />
                <span>I already received this welcome bonus</span>
              </label>
            </div>

            {/* Inactivity Warning */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-center">
              <div>
                <label className="block text-[11px] text-slate-500 mb-1">
                  Inactivity Alert After (days)
                </label>
                <input
                  type="number"
                  min="15"
                  max="365"
                  value={formInactivityDays}
                  onChange={(e) => setFormInactivityDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 font-mono outline-none"
                />
              </div>
              <label className="inline-flex items-center gap-2 text-[11px] text-slate-700 cursor-pointer sm:pt-4">
                <input
                  type="checkbox"
                  checked={formMuteInactivity}
                  onChange={(e) => setFormMuteInactivity(e.target.checked)}
                />
                <span>Mute inactivity warning for this card</span>
              </label>
            </div>

            {/* Perks & Credits Builder */}
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2.5">
              <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-700">
                Perks &amp; Credits Checklist
              </div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newPerkLabel}
                  onChange={(e) => setNewPerkLabel(e.target.value)}
                  placeholder="e.g. Statement Credit, Dining Credit, Lounge"
                  className="flex-1 min-w-[160px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 outline-none"
                />
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={newPerkValue}
                  onChange={(e) => setNewPerkValue(e.target.value)}
                  placeholder="$"
                  className="w-20 px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 font-mono outline-none"
                />
                <select
                  value={newPerkCadence}
                  onChange={(e) => setNewPerkCadence(e.target.value as CardPerkCadence)}
                  className="px-2 py-1.5 rounded-lg bg-white border border-slate-200 outline-none"
                >
                  <option value="one_time">One-time</option>
                  <option value="monthly">Monthly</option>
                  <option value="quarterly">Quarterly</option>
                  <option value="annual">Annual</option>
                </select>
                <button
                  type="button"
                  onClick={handleAddPerkDraft}
                  className="px-2.5 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white font-semibold cursor-pointer"
                >
                  Add
                </button>
              </div>
              {formPerks.length > 0 ? (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {formPerks.map((p) => (
                    <span
                      key={p.id}
                      className="inline-flex items-center gap-1.5 px-2 py-1 rounded-lg bg-white border border-slate-200 text-[11px]"
                    >
                      <span>{p.label}</span>
                      <span className="font-mono text-slate-500">
                        {formatMoney(p.value, { decimals: 0 })} ({CADENCE_LABEL[p.cadence]})
                      </span>
                      <button
                        type="button"
                        onClick={() => setFormPerks((prev) => prev.filter((x) => x.id !== p.id))}
                        className="text-slate-400 hover:text-rose-600 cursor-pointer"
                        aria-label={`Remove ${p.label}`}
                      >
                        <X className="w-3 h-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}
            </div>

            <div>
              <label className="block text-[11px] text-slate-500 mb-1">Notes (optional)</label>
              <input
                type="text"
                value={formNotes}
                onChange={(e) => setFormNotes(e.target.value)}
                placeholder="e.g. Downgrade option: Freedom Unlimited"
                className="w-full px-3 py-2 rounded-lg bg-slate-50 border border-slate-300 text-slate-900 outline-none"
              />
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-slate-700 font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? "Saving…" : editing ? "Save Changes" : "Save Card"}
              </button>
            </div>
          </form>
        </ModalOverlay>
      ) : null}
    </div>
  );
}
