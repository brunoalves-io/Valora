// TSX · TransferFields.tsx · the fields of a transfer between accounts, in the form of Lançamentos · React
import { DateInput } from "./DateInput";
import { Notice } from "./ui";
import type { Named } from "../lib/classification";
import { settledDate, writtenDate } from "../lib/dates";
import type { Transfer } from "../lib/transfers";

export type TransferForm = { description: string; amount: string; paid_on: string; from: string; to: string };

/** What the form shows of a transfer. The sides can have different days and texts: these are the ones of what left. */
export const transferFormOf = ({ from, to }: Transfer): TransferForm => ({
  description: from.description,
  amount: String(from.amount).replace(".", ","),
  paid_on: settledDate(from.paid_at) ?? "",
  from: from.account_id,
  to: to.account_id,
});

type TransferFieldsProps = {
  form: TransferForm;
  onChange: (change: Partial<TransferForm>) => void;
  /** The one being edited. */
  transfer: Transfer | null;
  accounts: Named[];
  today: string;
};

export function TransferFields({ form, onChange, transfer, accounts, today }: TransferFieldsProps) {
  const confirmed = Boolean(transfer?.reconciled.size);
  const nameOf = (accountId: string) => accounts.find(({ id }) => id === accountId)?.name;
  const [from, to] = [nameOf(form.from), nameOf(form.to)];
  const otherDay = transfer && settledDate(transfer.to.paid_at);
  const saved = transfer && transferFormOf(transfer);

  const account = (side: "from" | "to", label: string) => {
    const own = transfer?.[side];
    return (
      <label className="col-6">
        {label}
        <select
          data-field={side}
          value={form[side]}
          onChange={(event) => onChange({ [side]: event.target.value })}
          disabled={Boolean(own && transfer?.reconciled.has(own.id))}
          required
        >
          <option value="" disabled>Selecione a conta</option>
          {form[side] && !nameOf(form[side]) && <option value={form[side]}>Outra conta</option>}
          {accounts.filter(({ id, active }) => active || id === own?.account_id).map(({ id, name, active }) => (
            <option key={id} value={id}>{name}{active ? "" : " · inativa"}</option>
          ))}
        </select>
      </label>
    );
  };

  return (
    <>
      {account("from", "Conta de origem")}
      {account("to", "Conta de destino")}
      <label className="col-3">
        Valor
        <span className="input-group">
          <span aria-hidden="true">R$</span>
          <input
            data-field="amount"
            value={form.amount}
            onChange={(event) => onChange({ amount: event.target.value })}
            placeholder="0,00"
            inputMode="decimal"
            disabled={confirmed}
            required
          />
        </span>
      </label>
      <label className="col-3">
        Data
        <DateInput
          value={form.paid_on}
          onChange={(paid_on) => onChange({ paid_on })}
          max={saved && saved.paid_on > today && form.paid_on === saved.paid_on ? form.paid_on : today}
          disabled={confirmed}
          required
        />
        {saved && otherDay && otherDay !== saved.paid_on && (
          <small>Na conta de destino, entrou em {writtenDate(otherDay)}.{!confirmed && " Se você mudar a data, ela vale para os dois lados."}</small>
        )}
      </label>
      <label className="col-6">
        Descrição
        <input
          value={form.description}
          onChange={(event) => onChange({ description: event.target.value })}
          placeholder={from && to ? `Transferência de ${from} para ${to}` : "Opcional"}
        />
        {transfer && saved && transfer.to.description !== saved.description && (
          <small>Na conta de destino está “{transfer.to.description}”. Se você mudar aqui, vale para os dois lados.</small>
        )}
      </label>
      {accounts.filter(({ active }) => active).length < 2 && !transfer ? (
        <div className="col-12">
          <Notice tone="warning">Para transferir, são precisas duas contas ativas. Cadastre a outra em Contas e caixas.</Notice>
        </div>
      ) : (
        <p className="form-hint col-12">
          {confirmed
            ? "O extrato do banco já confirmou esta transferência: o valor, a data e a conta confirmada não mudam."
            : "Muda o saldo das duas contas. Não conta como receita nem como despesa."}
        </p>
      )}
    </>
  );
}
