// TSX · FinancialObligationsPage.tsx · payables and receivables share this screen · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { classification, readLists, useFirstAccount, type Lists } from "../lib/classification";
import { localDate, settledNow } from "../lib/dates";
import { parseMoney } from "../lib/money";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import {
  EmptyState,
  EntryStatus,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  plural,
  RowActions,
  SAVED_UNREAD,
  Segmented,
  useFormFocus,
  refuseField,
} from "./ui";

type ObligationType = "income" | "expense";
type StatusFilter = "all" | "pending" | "paid" | "overdue";
type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  status: "pending" | "paid" | "cancelled";
  due_date: string;
  account_id: string | null;
  partner_id: string | null;
  credit_card_id: string | null;
};


export function FinancialObligationsPage({ type }: { type: ObligationType }) {
  const { activeCompany } = useCompany();
  const [items, setItems] = useState<Transaction[]>([]);
  const [lists, setLists] = useState<Lists>({ accounts: [], categories: [], costCenters: [], partners: [] });
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [settlementAccounts, setSettlementAccounts] = useState<Record<string, string>>({});
  const [pendingSettlement, setPendingSettlement] = useState<Transaction | null>(null);
  const [settling, setSettling] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  useFormFocus(showForm && "new");
  const [form, setForm] = useState({
    description: "",
    amount: "",
    due_date: localDate(),
    status: "pending" as "pending" | "paid",
    account_id: null as string | null,
    category_id: "",
    cost_center_id: "",
    partner_id: "",
  });

  const isExpense = type === "expense";
  const title = isExpense ? "Contas a pagar" : "Contas a receber";
  const itemLabel = isExpense ? "conta a pagar" : "conta a receber";
  const paidLabel = isExpense ? "Pago" : "Recebido";
  const actionLabel = isExpense ? "Marcar como pago" : "Marcar como recebido";

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place. After one that did not, nothing in the
  // list does not mean that there is nothing.
  const [loaded, setLoaded] = useState(false);
  // Something was saved here since then. The read that follows may be the one of the update of the recurrences.
  const saved = useRef(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ quiet = false } = {}) {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [txResult, listResult] = await Promise.all([
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, description, amount, status, due_date, account_id, partner_id, credit_card_id", { count: "exact" })
          .eq("company_id", companyId)
          .eq("type", type)
          .neq("status", "cancelled")
          .order("due_date", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id")
          .range(from, to),
      ),
      readLists(client, companyId),
    ]);
    if (read !== latestRead.current) return;

    const firstError = txResult.error || listResult.error;

    if (firstError) {
      setError(saved.current ? SAVED_UNREAD : firstError.message);
    } else {
      saved.current = false;
      setItems(txResult.data);
      setLists(listResult.lists);
    }
    setLoaded(!firstError);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded }));

  const today = localDate();

  const summary = useMemo(() => {
    const pending = items.filter((item) => item.status === "pending");
    const paid = items.filter((item) => item.status === "paid");
    const overdue = pending.filter((item) => item.due_date < today);
    return {
      pending: pending.reduce((sum, item) => sum + Number(item.amount), 0),
      paid: paid.reduce((sum, item) => sum + Number(item.amount), 0),
      overdue: overdue.reduce((sum, item) => sum + Number(item.amount), 0),
      pendingCount: pending.length,
      overdueCount: overdue.length,
    };
  }, [items, today]);

  const filteredItems = useMemo(() => {
    if (filter === "all") return items;
    if (filter === "overdue") {
      return items.filter((item) => item.status === "pending" && item.due_date < today);
    }
    return items.filter((item) => item.status === filter);
  }, [filter, items, today]);

  const activeAccounts = lists.accounts.filter((account) => account.active);
  // The form saves what its fields show.
  const firstAccount = useFirstAccount(lists.accounts);
  const links = classification("a conta", { ...form, type, account_id: form.account_id ?? firstAccount }, null, lists);

  const partnerNames = useMemo(
    () => new Map(lists.partners.map((partner) => [partner.id, partner.name])),
    [lists],
  );

  function toggleForm() {
    setFormError("");
    setShowForm(!showForm);
    if (!showForm) window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const amount = parseMoney(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError("Informe um valor válido.");
      refuseField(event.currentTarget as HTMLElement, "amount");
      return;
    }

    setSaving(true);
    setError("");
    setFormError("");

    const { error: insertError } = await supabase.from("transactions").insert({
      company_id: activeCompany.id,
      type,
      description: form.description.trim(),
      amount,
      due_date: form.due_date,
      status: form.status,
      paid_at: form.status === "paid" ? settledNow() : null,
      account_id: links.account.id || null,
      category_id: links.category.id || null,
      cost_center_id: links.costCenter.id || null,
      partner_id: links.partner.id || null,
    });

    if (insertError) {
      setFormError(insertError.message);
      setSaving(false);
      return;
    }

    setForm({
      description: "",
      amount: "",
      due_date: localDate(),
      status: "pending",
      account_id: null,
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    saved.current = true;
    setShowForm(false);
    setSaving(false);
    // It is not in the list yet: on the screen, it would seem not to have been saved.
    await load();
  }

  /** The account that the bill has, or the one picked on its row while it is still active. */
  function settlementAccount(item: Transaction) {
    return item.account_id || (activeAccounts.find((account) => account.id === settlementAccounts[item.id])?.id ?? "");
  }

  async function markAsPaid(item: Transaction) {
    if (!supabase || settling) return;

    const settlementAccountId = settlementAccount(item);
    if (!settlementAccountId) {
      setError("Selecione uma conta ou caixa para concluir a baixa.");
      return;
    }

    setSettling(true);
    setError("");

    const { error: updateError } = await supabase
      .from("transactions")
      .update({
        status: "paid",
        paid_at: settledNow(),
        account_id: settlementAccountId,
        // An edit of it that is open somewhere else then knows that it changed.
        updated_at: new Date().toISOString(),
      })
      .eq("id", item.id);

    setSettling(false);
    setPendingSettlement(null);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    saved.current = true;
    setItems((current) =>
      current.map((row) => (row.id === item.id ? { ...row, status: "paid", account_id: settlementAccountId } : row)),
    );
    await load({ quiet: true });
  }

  const pendingAccountId = pendingSettlement && settlementAccount(pendingSettlement);
  const pendingAccount = lists.accounts.find((account) => account.id === pendingAccountId);
  const loadFailed = !loaded && !loading && items.length === 0;
  const emptyCopy: Record<StatusFilter, { title: string; text: string }> = {
    pending: {
      title: isExpense ? "Nenhuma conta pendente" : "Nenhum valor pendente",
      text: isExpense
        ? "Tudo o que foi lançado já está pago."
        : "Tudo o que foi lançado já foi recebido.",
    },
    overdue: {
      title: "Nada em atraso",
      text: isExpense
        ? "Nenhum pagamento pendente passou do vencimento."
        : "Nenhum recebimento pendente passou do vencimento.",
    },
    paid: {
      title: isExpense ? "Nenhum pagamento registrado" : "Nenhum recebimento registrado",
      text: "Quando uma conta receber baixa, ela aparece aqui.",
    },
    all: { title: "Nada por aqui", text: "Os próximos registros aparecem nesta lista." },
  };

  return (
    <>
      <PageHeader
        title={title}
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={toggleForm}
            disabled={saving}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova {itemLabel}</>}
          </button>
        }
      />

      {!loading && !loadFailed && items.length > 0 && (
        <MetricStrip label={`Resumo de ${title.toLocaleLowerCase("pt-BR")}`}>
          <Metric
            label="Pendente"
            value={money.format(summary.pending)}
            note={plural(summary.pendingCount, "lançamento", "lançamentos")}
          />
          <Metric
            label="Em atraso"
            value={money.format(summary.overdue)}
            tone={summary.overdueCount ? "negative" : "neutral"}
            note={summary.overdueCount ? plural(summary.overdueCount, "vencido", "vencidos") : "Nenhum vencido"}
          />
          <Metric label={paidLabel} value={money.format(summary.paid)} note="Desde o início" />
        </MetricStrip>
      )}

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>Nova {itemLabel}</h2>
              <p>O valor entra no Início e nos relatórios assim que for salvo.</p>
            </div>
            <div className="form-grid">
              <label className="col-8">
                Descrição
                <input
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder={isExpense ? "Ex.: Aluguel do escritório" : "Ex.: Mensalidade do cliente"}
                  required
                />
              </label>
              <label className="col-4">
                Valor
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input data-field="amount" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} placeholder="0,00" inputMode="decimal" required />
                </span>
              </label>
              <label className="col-4">
                Vencimento
                <DateInput value={form.due_date} onChange={(due_date) => setForm({ ...form, due_date })} required />
              </label>
              <label className="col-4">
                Situação
                <select value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as "pending" | "paid" })}>
                  <option value="pending">Pendente</option>
                  <option value="paid">{paidLabel}</option>
                </select>
              </label>
              <label className="col-4">
                Conta / caixa
                <select value={links.account.id} onChange={(event) => setForm({ ...form, account_id: event.target.value })} required>
                  <option value="" disabled>Selecione uma conta</option>
                  {links.account.options.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
                </select>
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Classificação</h3>
              <p>Opcional. É o que separa o valor nos relatórios, orçamentos e na DRE.</p>
            </div>
            <div className="form-grid">
              <label className="col-4">
                Categoria
                <select value={links.category.id} onChange={(event) => setForm({ ...form, category_id: event.target.value })}>
                  <option value="">Sem categoria</option>
                  {links.category.options.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
                {links.category.note && <small>{links.category.note}</small>}
              </label>
              <label className="col-4">
                Centro de custo
                <select value={links.costCenter.id} onChange={(event) => setForm({ ...form, cost_center_id: event.target.value })}>
                  <option value="">Sem centro de custo</option>
                  {links.costCenter.options.map((center) => <option key={center.id} value={center.id}>{center.name}</option>)}
                </select>
                {links.costCenter.note && <small>{links.costCenter.note}</small>}
              </label>
              <label className="col-4">
                {isExpense ? "Fornecedor" : "Cliente"}
                <select value={links.partner.id} onChange={(event) => setForm({ ...form, partner_id: event.target.value })}>
                  <option value="">Sem vínculo</option>
                  {links.partner.options.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
                </select>
                {links.partner.note && <small>{links.partner.note}</small>}
              </label>
            </div>
          </div>

          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={toggleForm} disabled={saving}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando…" : `Salvar ${itemLabel}`}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      <section className="panel table-panel">
        {!loading && items.length > 0 && (
          <div className="toolbar">
            <Segmented
              label="Situação"
              value={filter}
              options={[
                { value: "pending", label: "Pendentes", count: summary.pendingCount },
                { value: "overdue", label: "Em atraso", count: summary.overdueCount },
                { value: "paid", label: isExpense ? "Pagas" : "Recebidas" },
                { value: "all", label: "Todas" },
              ]}
              onChange={setFilter}
            />
            {/* These two tabs already show their count; the text stays for who hears the filter change. */}
            <span className={filter === "pending" || filter === "overdue" ? "visually-hidden" : "toolbar-count"} role="status">{plural(filteredItems.length, "lançamento", "lançamentos")}</span>
          </div>
        )}

        {loading ? (
          <LoadingState label={`Carregando ${title.toLocaleLowerCase("pt-BR")}`} />
        ) : loadFailed ? (
          <LoadErrorState title={`Não foi possível carregar as ${title.toLocaleLowerCase("pt-BR")}`} message={error} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <EmptyState
            title={`Nenhuma ${itemLabel} ainda`}
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={toggleForm}>
                Cadastrar primeira conta
              </button>
            )}
          >
            {isExpense
              ? "Registre o que a empresa precisa pagar para ver vencimentos, atrasos e o efeito no caixa."
              : "Registre o que a empresa tem a receber para ver prazos, atrasos e o efeito no caixa."}
          </EmptyState>
        ) : filteredItems.length === 0 ? (
          <EmptyState title={emptyCopy[filter].title}>
            {emptyCopy[filter].text}
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Descrição</th><th>{isExpense ? "Fornecedor" : "Cliente"}</th><th>Vencimento</th><th>Situação</th><th className="num">Valor</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {filteredItems.map((item) => {
                  return (
                    <tr key={item.id}>
                      <td><strong>{item.description}</strong></td>
                      <td className="cell-muted">{item.partner_id ? partnerNames.get(item.partner_id) ?? "—" : "—"}</td>
                      <td className="num-date">{new Date(item.due_date + "T12:00:00").toLocaleDateString("pt-BR")}</td>
                      <td>
                        <EntryStatus entry={{ ...item, type }} today={today} />
                      </td>
                      <td className="amount">{money.format(Number(item.amount))}</td>
                      <td>
                        {item.status === "pending" && item.credit_card_id && (
                          <div className="record-actions cell-muted">Pagar pela fatura do cartão</div>
                        )}
                        {item.status === "pending" && !item.credit_card_id && (
                          <RowActions>
                            {!item.account_id && (
                              <select
                                className="write-action"
                                aria-label={`Conta usada na baixa de ${item.description}`}
                                value={settlementAccount(item)}
                                onChange={(event) =>
                                  setSettlementAccounts((current) => ({
                                    ...current,
                                    [item.id]: event.target.value,
                                  }))
                                }
                              >
                                <option value="">Escolha a conta</option>
                                {activeAccounts.map((account) => (
                                  <option key={account.id} value={account.id}>{account.name}</option>
                                ))}
                              </select>
                            )}
                            <button
                              type="button"
                              className="table-action"
                              disabled={!settlementAccount(item)}
                              title={!settlementAccount(item) ? "Escolha a conta para dar baixa" : undefined}
                              onClick={() => setPendingSettlement(item)}
                            >
                              {actionLabel}
                            </button>
                          </RowActions>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingSettlement)}
        tone="primary"
        title={`${actionLabel}?`}
        description={
          pendingSettlement
            ? `“${pendingSettlement.description}” passa a constar como ${isExpense ? "pago e o valor sai do" : "recebido e o valor entra no"} saldo da conta.`
            : ""
        }
        confirmLabel={actionLabel}
        busyLabel="Registrando…"
        busy={settling}
        onCancel={() => { if (!settling) setPendingSettlement(null); }}
        onConfirm={() => { if (pendingSettlement) void markAsPaid(pendingSettlement); }}
      >
        {pendingSettlement && (
          <dl className="fact-list">
            <div><dt>Valor</dt><dd><strong>{money.format(Number(pendingSettlement.amount))}</strong></dd></div>
            <div>
              <dt>Conta</dt>
              <dd>{pendingAccount ? `${pendingAccount.name}${pendingAccount.active ? "" : " · inativa"}` : "Conta removida"}</dd>
            </div>
            <div><dt>Vencimento</dt><dd>{new Date(pendingSettlement.due_date + "T12:00:00").toLocaleDateString("pt-BR")}</dd></div>
            {pendingSettlement.partner_id && (
              <div><dt>{isExpense ? "Fornecedor" : "Cliente"}</dt><dd>{partnerNames.get(pendingSettlement.partner_id) ?? "—"}</dd></div>
            )}
          </dl>
        )}
      </ConfirmDialog>
    </>
  );
}
