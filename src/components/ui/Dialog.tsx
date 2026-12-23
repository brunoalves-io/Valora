// TSX · ui/Dialog.tsx · the one modal window of the app · React/Tauri
import { useId, type ReactNode } from "react";
import { InterfaceIcon } from "../InterfaceIcon";
import { useModal } from "./useModal";

type DialogProps = {
  open: boolean;
  title: string;
  description?: ReactNode;
  /** sm 30rem · md 42rem · lg 60rem. Height follows the content up to the window. */
  size?: "sm" | "md" | "lg";
  busy?: boolean;
  closeOnBackdrop?: boolean;
  /** Short context at the left of the footer. */
  note?: ReactNode;
  actions?: ReactNode;
  className?: string;
  onClose: () => void;
  children: ReactNode;
};

export function Dialog({
  open,
  title,
  description,
  size = "md",
  busy = false,
  closeOnBackdrop = true,
  note,
  actions,
  className,
  onClose,
  children,
}: DialogProps) {
  const titleId = useId();
  const descriptionId = useId();
  const { dialogRef, onBackdropMouseDown } = useModal({ open, busy, closeOnBackdrop, onClose });

  if (!open) return null;

  return (
    <div className="dialog-backdrop" role="presentation" onMouseDown={onBackdropMouseDown}>
      <section
        ref={dialogRef}
        tabIndex={-1}
        className={["dialog", `dialog--${size}`, className].filter(Boolean).join(" ")}
        role="dialog"
        aria-modal="true"
        aria-busy={busy || undefined}
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
      >
        <header className="dialog-header">
          <div className="dialog-heading">
            <h2 id={titleId}>{title}</h2>
            {description && <p id={descriptionId}>{description}</p>}
          </div>
          <button
            type="button"
            className="icon-button dialog-close"
            onClick={onClose}
            disabled={busy}
            aria-label="Fechar"
            title={busy ? "Aguarde a operação terminar" : "Fechar (Esc)"}
          >
            <InterfaceIcon name="close" />
          </button>
        </header>

        <div className="dialog-body">{children}</div>

        {(actions || note) && (
          <footer className="dialog-footer">
            {note && <p className="dialog-note">{note}</p>}
            {actions && <div className="dialog-actions">{actions}</div>}
          </footer>
        )}
      </section>
    </div>
  );
}
