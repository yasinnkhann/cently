"use client";

import { useEffect, useId, type ReactNode } from "react";

// Shared stack so Escape only dismisses the topmost open modal and body scroll stays locked properly
const openModalStack: string[] = [];
let savedBodyOverflow: string | null = null;

interface ModalOverlayProps {
  onClose: () => void;
  ariaLabel: string;
  children: ReactNode;
  className?: string;
}

export default function ModalOverlay({
  onClose,
  ariaLabel,
  children,
  className = "fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4",
}: ModalOverlayProps) {
  const modalId = useId();

  useEffect(() => {
    if (openModalStack.length === 0) {
      savedBodyOverflow = document.body.style.overflow;
      document.body.style.overflow = "hidden";
    }
    openModalStack.push(modalId);

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (openModalStack[openModalStack.length - 1] !== modalId) return;
      e.preventDefault();
      e.stopPropagation();
      onClose();
    };
    window.addEventListener("keydown", onKeyDown);

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      const idx = openModalStack.lastIndexOf(modalId);
      if (idx !== -1) openModalStack.splice(idx, 1);
      if (openModalStack.length === 0) {
        document.body.style.overflow = savedBodyOverflow ?? "";
        savedBodyOverflow = null;
      }
    };
  }, [modalId, onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      className={className}
      onClick={onClose}
    >
      {children}
    </div>
  );
}
