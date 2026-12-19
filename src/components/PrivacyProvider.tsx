"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";
import { formatCompactCurrency, formatCurrency } from "@/lib/format";

interface PrivacyContextValue {
  privacyMode: boolean;
  setPrivacyMode: (next: boolean) => void;
  togglePrivacyMode: () => void;
}

const PrivacyContext = createContext<PrivacyContextValue>({
  privacyMode: false,
  setPrivacyMode: () => {},
  togglePrivacyMode: () => {},
});

const STORAGE_KEY = "cently_privacy_mode";

export function PrivacyProvider({ children }: { children: ReactNode }) {
  const [privacyMode, setPrivacyModeState] = useState(false);

  useEffect(() => {
    let initial = false;
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      if (saved === "1" || saved === "true") {
        initial = true;
        setPrivacyModeState(true);
      }
    } catch {
      // Ignore storage errors
    }
    document.documentElement.dataset.privacy = initial ? "1" : "0";
    document.documentElement.dataset.privacyReady = "1";
  }, []);

  const setPrivacyMode = useCallback((next: boolean) => {
    setPrivacyModeState(next);
    if (typeof document !== "undefined") {
      document.documentElement.dataset.privacy = next ? "1" : "0";
      document.documentElement.dataset.privacyReady = "1";
    }
    try {
      localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
    } catch {
      // Ignore storage errors
    }
  }, []);

  const togglePrivacyMode = useCallback(() => {
    setPrivacyModeState((prev) => {
      const next = !prev;
      if (typeof document !== "undefined") {
        document.documentElement.dataset.privacy = next ? "1" : "0";
        document.documentElement.dataset.privacyReady = "1";
      }
      try {
        localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        // Ignore storage errors
      }
      return next;
    });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!e.shiftKey || e.key.toLowerCase() !== "p") return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (
        tag === "input" ||
        tag === "textarea" ||
        tag === "select" ||
        target?.isContentEditable
      ) {
        return;
      }
      e.preventDefault();
      togglePrivacyMode();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [togglePrivacyMode]);

  const value = useMemo(
    () => ({ privacyMode, setPrivacyMode, togglePrivacyMode }),
    [privacyMode, setPrivacyMode, togglePrivacyMode]
  );

  return <PrivacyContext.Provider value={value}>{children}</PrivacyContext.Provider>;
}

export function usePrivacy(): PrivacyContextValue {
  return useContext(PrivacyContext);
}

export function redactDollarText(text: string, privacyMode: boolean): string {
  if (!privacyMode) return text;
  return text.replace(/([+-]?)\$[\d,]+(?:\.\d+)?(?:[kKmMbB]\b)?/g, "$1$••••");
}

export function maskCurrencyValue(
  amount: number,
  options?: { decimals?: number; signed?: boolean }
): string {
  if (amount < 0) return "-$••••";
  if (options?.signed && amount > 0) return "+$••••";
  return "$••••";
}

export function useMoney() {
  const { privacyMode } = usePrivacy();

  const formatMoney = useCallback(
    (amount: number, options?: { decimals?: number; signed?: boolean }) =>
      privacyMode ? maskCurrencyValue(amount, options) : formatCurrency(amount, options),
    [privacyMode]
  );

  const formatCompactMoney = useCallback(
    (amount: number) =>
      privacyMode ? (amount < 0 ? "-$••" : "$••") : formatCompactCurrency(amount),
    [privacyMode]
  );

  const redactText = useCallback(
    (text: string) => redactDollarText(text, privacyMode),
    [privacyMode]
  );

  return { privacyMode, formatMoney, formatCompactMoney, redactText };
}
