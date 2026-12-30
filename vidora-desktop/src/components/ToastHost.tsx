import { AnimatePresence, motion } from "motion/react";
import { CircleAlert, CircleCheck, Info, X } from "lucide-react";
import { useEffect } from "react";
import { useApp } from "../store/app";
import { springs } from "../motion/tokens";
import type { Toast } from "../types";

const ICONS = {
  info: { icon: Info, className: "text-primary" },
  success: { icon: CircleCheck, className: "text-success" },
  error: { icon: CircleAlert, className: "text-error" },
};

export function ToastHost() {
  const toasts = useApp((s) => s.toasts);
  return (
    <div
      className="pointer-events-none fixed right-5 bottom-5 z-50 flex w-88 flex-col gap-2"
      role="status"
      aria-live="polite"
    >
      <AnimatePresence>
        {toasts.map((toast) => (
          <ToastCard key={toast.id} toast={toast} />
        ))}
      </AnimatePresence>
    </div>
  );
}

function ToastCard({ toast }: { toast: Toast }) {
  const dismiss = useApp((s) => s.dismissToast);
  const { icon: Icon, className } = ICONS[toast.tone ?? "info"];

  // Each toast owns its timer, so a new one never extends the others.
  useEffect(() => {
    const id = window.setTimeout(() => dismiss(toast.id), toast.actionLabel ? 12_000 : 5_000);
    return () => window.clearTimeout(id);
  }, [toast.id, toast.actionLabel, dismiss]);

  return (
    <motion.div
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 8 }}
      transition={springs.snappy}
      className="surface pointer-events-auto flex items-start gap-3 p-3 shadow-xl"
    >
      <Icon size={18} className={`mt-0.5 shrink-0 ${className}`} aria-hidden />
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold">{toast.title}</p>
        {toast.body ? (
          <p className="mt-0.5 line-clamp-2 text-xs break-words text-muted">{toast.body}</p>
        ) : null}
        {toast.actionLabel ? (
          <button
            className="btn btn-primary btn-xs mt-2"
            onClick={() => {
              toast.onAction?.();
              dismiss(toast.id);
            }}
          >
            {toast.actionLabel}
          </button>
        ) : null}
      </div>
      <button
        className="btn btn-ghost btn-xs btn-square"
        aria-label="Dismiss"
        onClick={() => dismiss(toast.id)}
      >
        <X size={14} />
      </button>
    </motion.div>
  );
}
