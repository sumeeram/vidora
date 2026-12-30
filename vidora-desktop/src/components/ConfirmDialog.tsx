import { useEffect, useRef } from "react";

export function ConfirmDialog({
  open,
  title,
  body,
  confirmLabel,
  secondaryLabel,
  onConfirm,
  onSecondary,
  onClose,
}: {
  open: boolean;
  title: string;
  body: string;
  confirmLabel: string;
  /** Optional milder choice, shown before the destructive one. */
  secondaryLabel?: string;
  onConfirm: () => void;
  onSecondary?: () => void;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  return (
    <dialog ref={ref} className="modal" onClose={onClose} aria-label={title}>
      <div className="modal-box surface max-w-lg">
        <h2 className="font-display text-lg font-semibold">{title}</h2>
        <p className="mt-2 text-sm break-words text-muted">{body}</p>
        <form method="dialog" className="modal-action">
          <button className="btn btn-ghost mr-auto">Cancel</button>
          {secondaryLabel ? (
            <button className="btn" onClick={onSecondary}>
              {secondaryLabel}
            </button>
          ) : null}
          <button className="btn btn-error" onClick={onConfirm}>
            {confirmLabel}
          </button>
        </form>
      </div>
      <form method="dialog" className="modal-backdrop">
        <button aria-label="Close" />
      </form>
    </dialog>
  );
}
