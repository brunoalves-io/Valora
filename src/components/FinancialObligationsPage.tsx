// TSX · FinancialObligationsPage.tsx · payables and receivables share this screen · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { localDate, settledNow } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import {
  Badge,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  plural,
  Segmented,
} from "./ui";

type ObligationType = "income" | "expense";
type StatusFilter = "all" | "pending" | "paid" | "overdue";
type Account = { id: string; name: string };
type Category = { id: string; name: string; type: "income" | "expense" | "both" };
type CostCenter = { id: string; name: string };
type Partner = { id: string; name: string; kind: "customer" | "supplier" | "both"; active: boolean };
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


function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

export function FinancialObligationsPage({ type }: { type: ObligationType }) {
  const { activeCompany } = useCompany();
  const [items, setItems] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [filter, setFilter] = useState<StatusFilter>("pending");
  const [settlementAccounts, setSettlementAccounts] = useState<Record<string, string>>({});
  const [pendingSettlement, setPendingSettlement] = useState<Transaction | null>(null);
  const [settling, setSettling] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    description: "",
    amount: "",
    due_date: localDate(),
    status: "pending" as "pending" | "paid",
    account_id: "",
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
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);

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

    const [txResult, accountResult, categoryResult, costCenterResult, partnerResult] = await Promise.all([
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
      supabase
        .from("financial_accounts")
        .select("id, name")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      supabase
        .from("categories")
        .select("id, name, type")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      supabase
        .from("cost_centers")
        .select("id, name")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      readRows<Partner>((from, to) =>
        client
          .from("business_partners")
          .select("id, name, kind, active", { count: "exact" })
          .eq("company_id", companyId)
          .order("name")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    const firstError =
      txResult.error ||
      accountResult.error ||
      categoryResult.error ||
      costCenterResult.error ||
      partnerResult.error;

    loaded.current = !firstError;
    if (firstError) {
      setError(firstError.message);
    } else {
      setItems(txResult.data);
      const loadedAccounts = (accountResult.data ?? []) as Account[];
      setAccounts(loadedAccounts);
      setForm((current) => ({
        ...current,
        account_id: current.account_id || loadedAccounts[0]?.id || "",
      }));
      setCategories((categoryResult.data ?? []) as Category[]);
      setCostCenters((costCenterResult.data ?? []) as CostCenter[]);
      setPartners(partnerResult.data);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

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

  const visibleCategories = categories.filter(
    (category) => category.type === type || category.type === "both",
  );

  const visiblePartners = partners.filter(
    (partner) =>
      partner.active &&
      (partner.kind === "both" ||
      (type === "income" && partner.kind === "customer") ||
      (type === "expense" && partner.kind === "supplier")),
  );

  const partnerNames = useMemo(
    () => new Map(partners.map((partner) => [partner.id, partner.name])),
    [partners],
  );

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const amount = parseMoney(form.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Informe um valor válido.");
      return;
    }

    setSaving(true);
    setError("");

    const { error: insertError } = await supabase.from("transactions").insert({
      company_id: activeCompany.id,
      type,
      description: form.description.trim(),
      amount,
      due_date: form.due_date,
      status: form.status,
      paid_at: form.status === "paid" ? settledNow() : null,
      account_id: form.account_id || null,
      category_id: form.category_id || null,
      cost_center_id: form.cost_center_id || null,
      partner_id: form.partner_id || null,
    });

    if (insertError) {
      setError(insertError.message);
      setSaving(false);
      return;
    }

    setForm({
      description: "",
      amount: "",
      due_date: localDate(),
      status: "pending",
      account_id: accounts[0]?.id ?? "",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setShowForm(false);
    setSaving(false);
    await load();
  }

  async function markAsPaid(item: Transaction) {
    if (!supabase || settling) return;

    const settlementAccountId = item.account_id || settlementAccounts[item.id];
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
      })
      .eq("id", item.id);

    setSettling(false);
    setPendingSettlement(null);

    if (updateError) {
      setError(updateError.message);
      return;
    }
    await load();
  }

  const pendingAccountId = pendingSettlement && (pendingSettlement.account_id || settlementAccounts[pendingSettlement.id]);
  const loadFailed = Boolean(error) && !loading && !showForm && items.length === 0;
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
        description={isExpense ? "Acompanhe vencimentos, atrasos e pagamentos." : "Acompanhe valores previstos, atrasados e recebidos."}
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              setShowForm(!showForm);
              if (!showForm) window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova {itemLabel}</>}
          </button>
        }
      />

      {!loading && !loadFailed && (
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
          <Metric label={paidLabel} value={money.format(summary.paid)} note="Histórico realizado" />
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
                  <input value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} placeholder="0,00" inputMode="decimal" required />
                </span>
              </label>
              <label className="col-4">
                Vencimento
                <DateInput value={form.due_date} onChange={(event) => setForm({ ...form, due_date: event.target.value })} required />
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
                <select value={form.account_id} onChange={(event) => setForm({ ...form, account_id: event.target.value })} required>
                  <option value="" disabled>Selecione uma conta</option>
                  {accounts.map((account) => <option key={account.id} value={account.id}>{account.name}</option>)}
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
                <select value={form.category_id} onChange={(event) => setForm({ ...form, category_id: event.target.value })}>
                  <option value="">Sem categoria</option>
                  {visibleCategories.map((category) => <option key={category.id} value={category.id}>{category.name}</option>)}
                </select>
              </label>
              <label className="col-4">
                Centro de custo
                <select value={form.cost_center_id} onChange={(event) => setForm({ ...form, cost_center_id: event.target.value })}>
                  <option value="">Sem centro de custo</option>
                  {costCenters.map((center) => <option key={center.id} value={center.id}>{center.name}</option>)}
                </select>
              </label>
              <label className="col-4">
                {isExpense ? "Fornecedor" : "Cliente"}
                <select value={form.partner_id} onChange={(event) => setForm({ ...form, partner_id: event.target.value })}>
                  <option value="">Sem vínculo</option>
                  {visiblePartners.map((partner) => <option key={partner.id} value={partner.id}>{partner.name}</option>)}
                </select>
              </label>
            </div>
          </div>

          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setShowForm(false)}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando..." : `Salvar ${itemLabel}`}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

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
            <span className="toolbar-count" role="status">{plural(filteredItems.length, "lançamento", "lançamentos")}</span>
          </div>
        )}

        {loading ? (
          <LoadingState label={`Carregando ${title.toLocaleLowerCase("pt-BR")}`} />
        ) : loadFailed ? (
          <LoadErrorState title={`Não foi possível carregar as ${title.toLocaleLowerCase("pt-BR")}`} message={error} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon={isExpense ? "payable" : "receivable"}
            title={`Nenhuma ${itemLabel} ainda`}
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={() => setShowForm(true)}>
                Cadastrar primeira conta
              </button>
            )}
          >
            {isExpense
              ? "Registre o que a empresa precisa pagar para ver vencimentos, atrasos e o efeito no caixa."
              : "Registre o que a empresa tem a receber para ver prazos, atrasos e o efeito no caixa."}
          </EmptyState>
        ) : filteredItems.length === 0 ? (
          <EmptyState icon={filter === "paid" ? "inbox" : "check"} title={emptyCopy[filter].title}>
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
                  const overdue = item.status === "pending" && item.due_date < today;
                  return (
                    <tr key={item.id}>
                      <td><strong>{item.description}</strong></td>
                      <td className="cell-muted">{item.partner_id ? partnerNames.get(item.partner_id) ?? "—" : "—"}</td>
                      <td className="num-date">{new Date(item.due_date + "T12:00:00").toLocaleDateString("pt-BR")}</td>
                      <td>
                        <Badge tone={overdue ? "danger" : item.status === "paid" ? "success" : "neutral"}>
                          {overdue ? "Em atraso" : item.status === "paid" ? paidLabel : "Pendente"}
                        </Badge>
                      </td>
                      <td className="amount">{money.format(Number(item.amount))}</td>
                      <td>
                        {item.status === "pending" && item.credit_card_id && (
                          <div className="record-actions cell-muted">Pagar pela fatura do cartão</div>
                        )}
                        {item.status === "pending" && !item.credit_card_id && (
                          <div className="record-actions">
                            {!item.account_id && (
                              <select
                                className="write-action"
                                aria-label={`Conta usada na baixa de ${item.description}`}
                                value={settlementAccounts[item.id] || ""}
                                onChange={(event) =>
                                  setSettlementAccounts((current) => ({
                                    ...current,
                                    [item.id]: event.target.value,
                                  }))
                                }
                              >
                                <option value="">Escolha a conta</option>
                                {accounts.map((account) => (
                                  <option key={account.id} value={account.id}>{account.name}</option>
                                ))}
                              </select>
                            )}
                            <button
                              type="button"
                              className="table-action"
                              disabled={!item.account_id && !settlementAccounts[item.id]}
                              title={!item.account_id && !settlementAccounts[item.id] ? "Escolha a conta para dar baixa" : undefined}
                              onClick={() => setPendingSettlement(item)}
                            >
                              {actionLabel}
                            </button>
                          </div>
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
        busyLabel="Registrando..."
        busy={settling}
        onCancel={() => { if (!settling) setPendingSettlement(null); }}
        onConfirm={() => { if (pendingSettlement) void markAsPaid(pendingSettlement); }}
      >
        {pendingSettlement && (
          <dl className="fact-list">
            <div><dt>Valor</dt><dd><strong>{money.format(Number(pendingSettlement.amount))}</strong></dd></div>
            <div><dt>Conta</dt><dd>{accounts.find((account) => account.id === pendingAccountId)?.name ?? "Conta inativa"}</dd></div>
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
