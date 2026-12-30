// TSX · SettleDialog.tsx · how a bill was paid: the day, the account and the amount · React
import { useRef, useState, type FormEvent } from "react";
import type { Named } from "../lib/classification";
import { localDate, settledNow, settledOn, writtenDate } from "../lib/dates";
import { inCents, parseMoney } from "../lib/money";
import { NOT_ACTIVATED, settle, stampAfterPart, type Attempt, type Bill } from "../lib/settlements";
import { supabase } from "../lib/supabase";
import { DateInput } from "./DateInput";
import { Dialog, money, Notice, refuseField } from "./ui";

type BillToPay = Bill & { type: "income" | "expense"; due_date: string };

type SettleDialogProps = {
  companyId: string;
  bill: BillToPay;
  /** The customer or supplier, when it has one. */
  partner?: string;
  accounts: Named[];
  /** `tried` when something was sent: without an answer, it may have been saved, and the list has to be read again. */
  onClose: (tried: boolean) => void;
  /** `stampOfRest` is the one of the bill, when it is still open for the rest. */
  onSettled: (payment: Attempt, stampOfRest?: string) => void;
  /** What is on the list behind is no longer so: it closes, and this says why. */
  onStale: (reason: string) => void;
};

const asTyped = (amount: number | string) => Number(amount).toFixed(2).replace(".", ",");

/** Mounted for one bill at a time (`key`): it starts from what that bill has. */
export function SettleDialog({ companyId, bill, partner, accounts, onClose, onSettled, onStale }: SettleDialogProps) {
  const today = localDate();
  const options = accounts.filter((account) => account.active || account.id === bill.account_id);
  const [form, setForm] = useState(() => ({
    paidOn: today,
    accountId: options.find(({ id }) => id === bill.account_id)?.id ?? (options.length === 1 ? options[0].id : ""),
    amount: asTyped(bill.amount),
    rest: "open" as "open" | "discount",
  }));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [touched, setTouched] = useState(false);
  const selected = useRef(false);
  const lastTry = useRef<{ sent: string; attempt: Attempt } | null>(null);

  const isExpense = bill.type === "expense";
  const owed = inCents(Number(bill.amount));
  const typed = parseMoney(form.amount);
  const paid = Number.isFinite(typed) && typed > 0 ? inCents(typed) : null;
  const rest = paid === null ? 0 : owed - paid;
  const stillOpen = rest > 0 && form.rest === "open";
  const close = () => onClose(lastTry.current !== null);
  const inMoney = (cents: number) => money.format(cents / 100);

  function change(values: Partial<typeof form>) {
    setForm((current) => ({ ...current, ...values }));
    setTouched(true);
    setError("");
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = event.currentTarget;
    if (!supabase || saving) return;
    if (paid === null) {
      setError(`Informe quanto foi ${isExpense ? "pago" : "recebido"}.`);
      refuseField(fields, "amount");
      return;
    }

    // The same thing sent again is the same payment. With something changed, it is another one, and the database only
    // takes it if the first did not get there.
    const sent = JSON.stringify([form.paidOn, form.accountId, paid, stillOpen]);
    if (lastTry.current?.sent !== sent) {
      lastTry.current = {
        sent,
        attempt: {
          id: crypto.randomUUID(),
          stamp: new Date().toISOString(),
          paidAt: form.paidOn === today ? settledNow() : settledOn(form.paidOn),
          accountId: form.accountId,
          amount: paid / 100,
          keepRestOpen: stillOpen,
        },
      };
    }

    const { attempt } = lastTry.current;
    setSaving(true);
    setError("");
    const answer = await settle(supabase, companyId, bill, attempt);
    const stampOfRest = answer.done && stillOpen ? await stampAfterPart(supabase, companyId, bill, attempt) : undefined;
    setSaving(false);
    if (answer.done) onSettled(attempt, stampOfRest);
    else if (answer.stale) onStale(answer.refused);
    else {
      setError(answer.refused);
      if (answer.refused === NOT_ACTIVATED) refuseField(fields, "amount");
    }
  }

  return (
    <Dialog
      open
      size="sm"
      title={isExpense ? "Registrar pagamento" : "Registrar recebimento"}
      description={
        <>
          “{bill.description}”{partner && `, ${partner}`} · {money.format(Number(bill.amount))}, vencimento {writtenDate(bill.due_date)}
        </>
      }
      busy={saving}
      closeOnBackdrop={!touched}
      onClose={close}
      actions={
        <>
          <button type="button" className="ghost" onClick={close} disabled={saving}>Cancelar</button>
          <button className="primary" form="settle-form" disabled={saving} aria-busy={saving || undefined}>
            {saving ? "Registrando…" : isExpense ? "Registrar pagamento" : "Registrar recebimento"}
          </button>
        </>
      }
    >
      <form id="settle-form" className="settle-form" onSubmit={submit}>
        <div className="form-grid">
          <label className="col-6">
            {isExpense ? "Valor pago" : "Valor recebido"}
            <span className="input-group">
              <span aria-hidden="true">R$</span>
              <input
                data-field="amount"
                data-autofocus
                // What is typed takes the place of the amount of the bill. Only once: coming back from another window is a
                // focus too, and the next key would erase what was typed.
                onFocus={(event) => {
                  if (!selected.current) event.currentTarget.select();
                  selected.current = true;
                }}
                value={form.amount}
                onChange={(event) => change({ amount: event.target.value })}
                inputMode="decimal"
                required
              />
            </span>
          </label>
          <label className="col-6">
            {isExpense ? "Data do pagamento" : "Data do recebimento"}
            <DateInput value={form.paidOn} onChange={(paidOn) => change({ paidOn })} max={today} required />
          </label>
          <label className="col-12">
            Conta / caixa
            <select value={form.accountId} onChange={(event) => change({ accountId: event.target.value })} required>
              <option value="" disabled>{options.length ? "Selecione uma conta" : "Nenhuma conta ativa"}</option>
              {options.map((account) => (
                <option key={account.id} value={account.id}>{account.name}{account.active ? "" : " · inativa"}</option>
              ))}
            </select>
          </label>
          {rest > 0 && (
            <label className="col-12">
              Diferença de {inMoney(rest)}
              <select value={form.rest} onChange={(event) => change({ rest: event.target.value as "open" | "discount" })}>
                <option value="open">Continua em aberto</option>
                <option value="discount">Foi desconto</option>
              </select>
            </label>
          )}
        </div>
        <p className="form-hint" role="status">
          {rest < 0
            ? `${inMoney(-rest)} a mais que o valor da conta: entram como juros ou multa.`
            : stillOpen
              ? `A conta continua em aberto com ${inMoney(rest)}, no mesmo vencimento.`
              : rest > 0
                ? `A conta fica ${isExpense ? "paga" : "recebida"} com ${inMoney(rest)} de desconto.`
                : ""}
        </p>
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Dialog>
  );
}
