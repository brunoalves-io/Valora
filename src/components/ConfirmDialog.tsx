// TSX · ConfirmDialog.tsx · short decision before an action that matters · React
import type { ReactNode } from "react";
import { StatusIcon } from "./StatusIcon";
import { useModal } from "./ui/useModal";

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  warning?: string;
  showWarningIcon?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
  busyLabel?: string;
  busy?: boolean;
  tone?: "danger" | "primary";
  /** What the action touches (value, account, date), to check at a glance before confirming. */
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
};

export function ConfirmDialog({
  open,
  title,
  description,
  warning,
  showWarningIcon = true,
  confirmLabel = "Confirmar",
  cancelLabel = "Cancelar",
  busyLabel = "Processando...",
  busy = false,
  tone = "danger",
  children,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  // Cancel is the first control, so it gets the initial focus: Enter never destroys anything by accident.
  const { dialogRef, onBackdropMouseDown } = useModal({ open, busy, onClose: onCancel });

  if (!open) return null;

  return (
    <div className="confirm-dialog-backdrop" role="presentation" onMouseDown={onBackdropMouseDown}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={"confirm-dialog confirm-dialog--" + tone}
        role="alertdialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        aria-labelledby="confirm-dialog-title"
        aria-describedby={"confirm-dialog-description" + (children ? " confirm-dialog-details" : "")}
      >
        <div className="confirm-dialog-content">
          <div className={"confirm-dialog-icon confirm-dialog-icon--" + tone} aria-hidden="true">
            <StatusIcon kind={tone === "danger" ? "attention" : "check"} />
          </div>
          <div className="confirm-dialog-copy">
            <h2 id="confirm-dialog-title">{title}</h2>
            <p id="confirm-dialog-description">{description}</p>
          </div>
        </div>

        {children && <div id="confirm-dialog-details" className="confirm-dialog-details">{children}</div>}

        {warning && (
          <div className={"confirm-dialog-warning confirm-dialog-warning--" + tone + (showWarningIcon ? "" : " confirm-dialog-warning--no-icon")}>
            {showWarningIcon && <span aria-hidden="true"><StatusIcon kind="info" /></span>}
            <p>{warning}</p>
          </div>
        )}

        <div className="confirm-dialog-actions">
          <button type="button" className="confirm-dialog-cancel" onClick={onCancel} disabled={busy}>
            {cancelLabel}
          </button>
          <button
            type="button"
            className={"confirm-dialog-confirm confirm-dialog-confirm--" + tone}
            onClick={onConfirm}
            disabled={busy}
            aria-busy={busy || undefined}
          >
            {busy ? busyLabel : confirmLabel}
          </button>
        </div>
      </section>
    </div>
  );
}
