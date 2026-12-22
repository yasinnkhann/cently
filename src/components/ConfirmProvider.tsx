"use client";

import {
  createContext,
  useCallback,
  useContext,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AlertTriangle } from "lucide-react";
import ModalOverlay from "@/components/ModalOverlay";

export interface ConfirmOptions {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: "danger" | "default";
}

type ConfirmFn = (options: string | ConfirmOptions) => Promise<boolean>;

const ConfirmContext = createContext<ConfirmFn>(async () => false);

export function ConfirmProvider({ children }: { children: ReactNode }) {
  const [opts, setOpts] = useState<ConfirmOptions | null>(null);
  const resolverRef = useRef<((value: boolean) => void) | null>(null);

  const settle = useCallback((value: boolean) => {
    const resolve = resolverRef.current;
    resolverRef.current = null;
    setOpts(null);
    if (resolve) resolve(value);
  }, []);

  const confirm = useCallback<ConfirmFn>((raw) => {
    const normalized: ConfirmOptions = typeof raw === "string" ? { message: raw } : raw;
    if (resolverRef.current) {
      resolverRef.current(false);
    }
    return new Promise<boolean>((resolve) => {
      resolverRef.current = resolve;
      setOpts(normalized);
    });
  }, []);

  const isDanger = (opts?.tone ?? "danger") === "danger";

  return (
    <ConfirmContext.Provider value={confirm}>
      {children}
      {opts ? (
        <ModalOverlay
          onClose={() => settle(false)}
          ariaLabel={opts.title || "Confirm action"}
          className="fixed inset-0 z-[70] bg-slate-900/45 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-2xl bg-white border border-slate-200 shadow-2xl p-5 space-y-4 text-xs"
          >
            <div className="flex items-start gap-3">
              <div
                className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                  isDanger ? "bg-rose-50 text-rose-600" : "bg-indigo-50 text-indigo-600"
                }`}
              >
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-1">
                <h3 className="text-sm font-semibold text-slate-900">
                  {opts.title || (isDanger ? "Confirm removal" : "Please confirm")}
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed">{opts.message}</p>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => settle(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 font-medium cursor-pointer"
              >
                {opts.cancelLabel || "Cancel"}
              </button>
              <button
                type="button"
                onClick={() => settle(true)}
                className={`px-3.5 py-1.5 rounded-lg text-white font-semibold cursor-pointer ${
                  isDanger
                    ? "bg-rose-600 hover:bg-rose-700"
                    : "bg-emerald-600 hover:bg-emerald-700"
                }`}
              >
                {opts.confirmLabel || (isDanger ? "Delete" : "Confirm")}
              </button>
            </div>
          </div>
        </ModalOverlay>
      ) : null}
    </ConfirmContext.Provider>
  );
}

export function useConfirm(): ConfirmFn {
  return useContext(ConfirmContext);
}
