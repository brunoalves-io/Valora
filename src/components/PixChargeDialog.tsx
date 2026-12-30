// TSX · PixChargeDialog.tsx · the QR Code and the code that charge a bill · React
import { useEffect, useRef, useState, type ReactNode } from "react";
import { writtenDate } from "../lib/dates";
import { inCents } from "../lib/money";
import { namedPixKey, pixCode } from "../lib/pix";
import { supabase } from "../lib/supabase";
import { QrCode } from "./QrCode";
import { describeError, Dialog, LoadErrorState, LoadingState, money, Notice } from "./ui";
import { NOTICED } from "./ui/dropSecondClick";

type PixChargeDialogProps = {
  companyId: string;
  bill: { id: string; description: string };
  /** The customer, when it has one. */
  partner?: string;
  /** Whether this person registers the key of the company. */
  canEditCompany: boolean;
  onOpenSettings: () => void;
  onClose: () => void;
  /** The bill is no longer waiting: it closes, and this says why. */
  onStale: (reason: string) => void;
};

type Charge = { amount: number; description: string; dueDate: string; key: string | null; ready: boolean; code: string };

/** Mounted for one bill at a time (`key`). What it charges is read now: the list, and the key, may be from some time ago. */
export function PixChargeDialog({ companyId, bill, partner, canEditCompany, onOpenSettings, onClose, onStale }: PixChargeDialogProps) {
  const [charge, setCharge] = useState<Charge | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  const copyButton = useRef<HTMLButtonElement>(null);
  const codeField = useRef<HTMLTextAreaElement>(null);
  const stale = useRef(onStale);
  stale.current = onStale;

  useEffect(() => {
    if (!supabase) return;
    let left = false;
    setCharge(null);
    setError("");
    void Promise.all([
      supabase.from("transactions").select("amount, description, due_date, status").eq("id", bill.id).eq("company_id", companyId),
      // Whole, and not column by column: a database that does not have the key yet refuses to be asked for it.
      supabase.from("companies").select("*").eq("id", companyId),
    ]).then(([entries, companies]) => {
      if (left) return;
      const refused = entries.error ?? companies.error;
      const company = companies.data?.[0] as { name: string; address_city?: string | null; pix_key?: string | null } | undefined;
      if (refused || !company) return setError(describeError(refused?.message ?? "", "Não foi possível ler os dados da cobrança."));
      const entry = entries.data?.[0];
      if (entry?.status !== "pending") {
        return stale.current(`“${bill.description}” não está mais em aberto: ela mudou em outro lugar depois que você abriu a lista.`);
      }
      const key = company.pix_key || null;
      setCharge({
        amount: Number(entry.amount),
        description: entry.description,
        dueDate: entry.due_date,
        key,
        ready: company.pix_key !== undefined,
        code: key ? pixCode({ key, name: company.name, city: company.address_city, cents: inCents(Number(entry.amount)) }) : "",
      });
    });
    return () => { left = true; };
  }, [attempt, bill.id, companyId]);

  // What the person came for arrives after the window: it takes the focus from the "Fechar" that had it meanwhile.
  useEffect(() => {
    const window = copyButton.current?.closest('[role="dialog"]');
    if (window && (!window.contains(document.activeElement) || document.activeElement?.matches(".dialog-close"))) copyButton.current?.focus();
  }, [charge]);

  useEffect(() => {
    if (copied !== "yes") return;
    const timer = window.setTimeout(() => setCopied(""), NOTICED * 4);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copy() {
    if (!charge) return;
    try {
      await navigator.clipboard.writeText(charge.code);
      setCopied("yes");
    } catch {
      // The window may be in the background, or the system may refuse: the code stays selected, for Ctrl+C.
      codeField.current?.focus();
      codeField.current?.select();
      setCopied("no");
    }
  }

  let body: ReactNode;
  if (error) body = <LoadErrorState title="Não foi possível preparar a cobrança" message={error} onRetry={() => setAttempt((value) => value + 1)} />;
  else if (!charge) body = <LoadingState label="Preparando a cobrança" rows={4} />;
  else if (!charge.key) {
    body = (
      <p>
        {!charge.ready
          ? "A cobrança por Pix ainda não foi ativada no banco de dados do Valora."
          : canEditCompany
            ? "Para cobrar por aqui, cadastre a chave Pix da empresa em Configurações."
            : "A empresa ainda não tem uma chave Pix no Valora. Peça ao Líder ou a um Administrador para cadastrar em Configurações."}
      </p>
    );
  } else {
    body = (
      <div className="pix-charge">
        <QrCode text={charge.code} label={`QR Code do Pix de ${money.format(charge.amount)}`} />
        <dl className="fact-list">
          <div><dt>Valor</dt><dd>{money.format(charge.amount)}</dd></div>
          <div><dt>Chave que recebe</dt><dd>{namedPixKey(charge.key)}</dd></div>
        </dl>
        <label>
          Pix copia e cola
          <textarea ref={codeField} className="pix-code" value={charge.code} rows={3} readOnly spellCheck={false} />
        </label>
        {copied === "no" ? (
          <Notice tone="error">Não foi possível copiar. O código está selecionado: aperte Ctrl+C.</Notice>
        ) : (
          <p className="form-hint">
            A baixa não é automática: quando o dinheiro cair, marque a conta como recebida ou use a Conciliação.
          </p>
        )}
        <span className="visually-hidden" role="status">{copied === "yes" ? "Código copiado" : ""}</span>
      </div>
    );
  }

  return (
    <Dialog
      open
      size="sm"
      title="Cobrar com Pix"
      description={
        <>
          “{charge?.description ?? bill.description}”{partner && `, ${partner}`}
          {charge && ` · vencimento ${writtenDate(charge.dueDate)}`}
        </>
      }
      onClose={onClose}
      actions={
        <>
          <button type="button" className="ghost" onClick={onClose}>Fechar</button>
          {charge?.code && (
            <button ref={copyButton} type="button" className="primary pix-copy" onClick={() => void copy()}>
              {copied === "yes" ? "Código copiado" : "Copiar código"}
            </button>
          )}
          {charge?.ready && !charge.key && canEditCompany && (
            <button type="button" className="primary" onClick={onOpenSettings}>Abrir Configurações</button>
          )}
        </>
      }
    >
      {body}
    </Dialog>
  );
}
