// TSX · UndoSettlementDialog.tsx · the question before a paid entry is open again · React
import { useEffect, useState } from "react";
import type { Named } from "../lib/classification";
import { writtenDate, settledDate } from "../lib/dates";
import type { Settlement } from "../lib/settlements";
import { ConfirmDialog } from "./ConfirmDialog";
import { money } from "./ui";

type UndoSettlementDialogProps = {
  entry: { type: "income" | "expense"; description: string; amount: number | string; paid_at: string | null; id: string; account_id: string | null } | null;
  /** Only when it was not paid for its exact amount. */
  settlement?: Settlement;
  accounts: Named[];
  busy: boolean;
  onCancel: () => void;
  onConfirm: (accountId: string | null) => void;
};

export function UndoSettlementDialog({ entry, settlement, accounts, busy, onCancel, onConfirm }: UndoSettlementDialogProps) {
  // It may be undone because the account was the wrong one: it does not stay planned for it without a look.
  const [accountId, setAccountId] = useState<string | null>(null);
  useEffect(() => setAccountId(entry?.account_id ?? null), [entry?.id]);
  const options = accounts.filter(({ id, active }) => active || id === entry?.account_id);

  const isExpense = entry?.type === "expense";
  const paidOn = settledDate(entry?.paid_at ?? null);
  const before = settlement && !settlement.is_part ? Number(settlement.settled_amount) : null;

  return (
    <ConfirmDialog
      open={Boolean(entry)}
      tone="primary"
      title="Desfazer baixa?"
      description={
        !entry
          ? ""
          : settlement?.is_part
            ? `Este valor volta a ficar em aberto e ${isExpense ? "volta ao" : "sai do"} saldo da conta.`
            : `“${entry.description}” volta a ficar em aberto e o valor ${isExpense ? "volta ao" : "sai do"} saldo da conta.`
      }
      confirmLabel="Desfazer baixa"
      busyLabel="Desfazendo…"
      busy={busy}
      onCancel={onCancel}
      onConfirm={() => onConfirm(accountId)}
    >
      {entry && (
        <dl className="fact-list">
          <div><dt>{isExpense ? "Valor pago" : "Valor recebido"}</dt><dd><strong>{money.format(Number(entry.amount))}</strong></dd></div>
          {before !== null && <div><dt>Volta com</dt><dd>{money.format(before)}</dd></div>}
          {paidOn && <div><dt>Data da baixa</dt><dd>{writtenDate(paidOn)}</dd></div>}
        </dl>
      )}
      {entry && !settlement?.is_part && options.length > 1 && (
        <label>
          Conta prevista
          <select value={accountId ?? ""} onChange={(event) => setAccountId(event.target.value || null)} disabled={busy}>
            {!entry.account_id && <option value="">Sem conta</option>}
            {options.map(({ id, name, active }) => <option key={id} value={id}>{name}{active ? "" : " · inativa"}</option>)}
          </select>
        </label>
      )}
    </ConfirmDialog>
  );
}
