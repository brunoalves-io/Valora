// TSX · InvestmentField.tsx · in which account is the money of the lines that put it in an investment, or take it back · React
import { useEffect, useId, useRef, useState } from "react";
import { money, Notice, plural } from "./ui";
import { refuseField } from "./ui/formFocus";
import { dropSecondEnter } from "./ui/useModal";
import { ALREADY_SAVED, useCreateOnce } from "../lib/createOnce";
import { writtenDate } from "../lib/dates";
import { parseMoney } from "../lib/money";

type Account = { id: string; name: string };

const listed = new Intl.ListFormat("pt-BR", { type: "conjunction" });

type InvestmentFieldProps = {
  companyId: string;
  /** The one of the statement. */
  accountName: string;
  /** The others, that are in use. */
  accounts: Account[];
  value: string;
  onChange: (accountId: string) => void;
  /** How many lines wait for this. */
  lines: number;
  /** How many of them are already written down as an expense or an income, and only change if the person says so. */
  written?: number;
  /** The accounts whose opening balance may count some of them already. */
  early?: string[];
  /** The day of the first line of the file. */
  since: string;
  /** What the lines of the file say that was there before them, at least, and on what day that is seen. */
  least?: { amount: number; day: string } | null;
  onCreated: (account: Account) => void;
  /** While the account is being made, what depends on it waits. */
  onBusy?: (busy: boolean) => void;
  disabled?: boolean;
};

export function InvestmentField({ companyId, accountName, accounts, value, onChange, lines, written = 0, early = [], since, least, onCreated, onBusy, disabled }: InvestmentFieldProps) {
  const [form, setForm] = useState<{ name: string; before: string | null } | null>(null);
  /** Until the person types, it is what the lines of the file that is open say. */
  const before = form?.before ?? (least ? least.amount.toLocaleString("pt-BR", { minimumFractionDigits: 2 }) : "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const hint = useId();
  const section = useRef<HTMLElement | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const use = (account: Account) => {
    onCreated(account);
    onChange(account.id);
  };
  // Left without an answer, and found later: it is on the list, and is still for the person to choose.
  const creating = useCreateOnce(async (found) => onCreated({ id: found.id, name: String(found.name ?? "") }), setError);

  // Closed, or with another file or account, an answer that did not come is still looked for.
  const latest = useRef(creating);
  latest.current = creating;
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      latest.current.left();
    };
  }, []);

  // The Enter that opened the form does not answer it: the name is already there, and the amount was not seen.
  const isOpen = Boolean(form);
  useEffect(() => (isOpen ? dropSecondEnter() : undefined), [isOpen]);

  const type = (change: Partial<{ name: string; before: string }>) => {
    setError("");
    setForm((current) => current && { ...current, ...change });
  };

  function close() {
    creating.restart();
    setForm(null);
    setError("");
    requestAnimationFrame(() => opener.current?.focus());
  }

  async function create() {
    if (!form || saving || disabled) return;
    const amount = parseMoney(before);
    const refused = !form.name.trim() ? ["name", "Informe um nome para a conta."] : !Number.isFinite(amount) || amount < 0 ? ["before", "Informe um valor válido, ou deixe em branco se não havia nada."] : null;
    if (refused) {
      setError(refused[1]);
      if (section.current) refuseField(section.current, refused[0]);
      return;
    }
    setSaving(true);
    onBusy?.(true);
    setError("");
    const made = await creating.create("financial_accounts", { company_id: companyId, name: form.name.trim(), kind: "other", opening_balance: amount });
    setSaving(false);
    onBusy?.(false);
    if (!made.saved) return gone.current ? creating.left() : setError(made.refused);
    use({ id: made.row.id, name: String(made.row.name ?? form.name.trim()) });
    setForm(null);
    if (made.as === "other") setError(ALREADY_SAVED);
    requestAnimationFrame(() => section.current?.querySelector("select")?.focus());
  }

  return (
    <section ref={section} className="investment-field" aria-label="Aplicações e resgates">
      <p>
        <strong>{plural(lines, "linha guarda ou tira dinheiro de uma aplicação", "linhas guardam ou tiram dinheiro de uma aplicação")}.</strong>{" "}
        Ele continua sendo seu: entra como transferência e não conta como receita nem despesa.
        {written > 0 && ` ${written === lines ? (lines === 1 ? "Ela já está" : "Elas já estão") : written === 1 ? "Uma já está" : `${written} já estão`} no Valora como despesa ou receita: para mudar, escolha “Transferência” na linha.`}
      </p>
      {!form && (
        <div className="investment-choice">
          {accounts.length > 0 && (
            <label>
              Conta onde fica o dinheiro aplicado
              <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}>
                <option value="">Escolha a conta</option>
                {accounts.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
          )}
          <button ref={opener} type="button" className="ghost" onClick={() => setForm({ name: `Aplicação ${accountName}`.trim(), before: null })} disabled={disabled}>
            Criar conta de aplicação
          </button>
        </div>
      )}
      {form && (
        // Inside a window or a form of its own: Enter saves this account, and nothing else.
        <div className="form-grid" onKeyDown={(event) => { if (event.key === "Enter" && event.target instanceof HTMLInputElement) { event.preventDefault(); void create(); } }}>
          <label className="col-5">
            Nome da conta
            <input data-field="name" value={form.name} onChange={(event) => type({ name: event.target.value })} readOnly={saving} disabled={disabled} autoFocus />
          </label>
          <label className="col-7">
            Quanto já estava aplicado antes de {writtenDate(since)}
            <span className="input-group">
              <span aria-hidden="true">R$</span>
              <input data-field="before" value={before} onChange={(event) => type({ before: event.target.value })} placeholder="0,00" aria-describedby={least ? hint : undefined} inputMode="decimal" readOnly={saving} disabled={disabled} />
            </span>
          </label>
          {least && (
            <small id={hint} className="col-12">
              Até {writtenDate(least.day)}, voltaram {money.format(least.amount)} a mais do que foi aplicado: já havia pelo menos esse valor. Confira no banco quanto era. Se uma parte é rendimento destes dias, tire daqui e lance como receita.
            </small>
          )}
          <div className="form-actions col-12">
            <button type="button" className="ghost" onClick={close} disabled={saving}>Voltar</button>
            <button type="button" className="primary" onClick={() => void create()} disabled={saving || disabled} aria-busy={saving || undefined}>{saving ? "Criando…" : "Criar conta"}</button>
          </div>
        </div>
      )}
      {error && <Notice tone="error" held={false} onClose={() => setError("")}>{error}</Notice>}
      {early.length > 0 && !form && (
        <Notice tone="warning">Confira o saldo inicial de {listed.format(early)} em Contas e caixas: ele deve ser o que havia na aplicação antes destas linhas.</Notice>
      )}
      {!(form && least) && <small>Se o rendimento vem numa linha do extrato, ele já entra como receita. Se ele ficou na aplicação, lance uma receita naquela conta, para o saldo dela ficar certo.</small>}
    </section>
  );
}
