import { InterfaceIcon } from "./InterfaceIcon";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { AITransactionDialog } from "./AITransactionDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { StatementImportDialog } from "./StatementImportDialog";
import { DateInput } from "./DateInput";
import {
  TransactionOrganizerDialog,
  type OrganizerTransaction,
} from "./TransactionOrganizerDialog";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type Account = { id: string; name: string };
type Category = { id: string; name: string; type: "income" | "expense" | "both" };
type CostCenter = { id: string; name: string };
type Partner = { id: string; name: string; kind: "customer" | "supplier" | "both"; active: boolean };
type TransactionTag = { id: string; name: string };
type TransactionTagLink = { transaction_id: string; tag_id: string };
type TransactionAttachmentSummary = {
  id: string;
  transaction_id: string;
  file_path: string;
};
type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: "income" | "expense";
  status: "pending" | "paid";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  partner_id: string | null;
};

const money = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
});

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

export function TransactionsPage() {
  const { activeCompany, activeRole } = useCompany();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [costCenters, setCostCenters] = useState<CostCenter[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [transactionTags, setTransactionTags] = useState<TransactionTag[]>([]);
  const [tagLinks, setTagLinks] = useState<TransactionTagLink[]>([]);
  const [attachmentSummaries, setAttachmentSummaries] = useState<TransactionAttachmentSummary[]>([]);
  const [extrasReady, setExtrasReady] = useState<boolean | null>(null);
  const [tagFilter, setTagFilter] = useState("");
  const [organizingTransaction, setOrganizingTransaction] = useState<OrganizerTransaction | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [error, setError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showAITransaction, setShowAITransaction] = useState(false);
  const [form, setForm] = useState({
    type: "expense" as "income" | "expense",
    description: "",
    amount: "",
    due_date: new Date().toISOString().slice(0, 10),
    installments: "1",
    status: "pending" as "pending" | "paid",
    account_id: "",
    category_id: "",
    cost_center_id: "",
    partner_id: "",
  });

  const canManage = activeRole === "owner" || activeRole === "admin";

  async function loadExtras() {
    if (!supabase || !activeCompany) return;

    const [tagResult, linkResult, attachmentResult] = await Promise.all([
      supabase
        .from("transaction_tags")
        .select("id, name")
        .eq("company_id", activeCompany.id)
        .order("name"),
      supabase
        .from("transaction_tag_links")
        .select("transaction_id, tag_id")
        .eq("company_id", activeCompany.id),
      supabase
        .from("transaction_attachments")
        .select("id, transaction_id, file_path")
        .eq("company_id", activeCompany.id),
    ]);

    const firstError = tagResult.error || linkResult.error || attachmentResult.error;

    if (firstError) {
      const message = firstError.message.toLowerCase();
      const missingSchema =
        firstError.code === "42P01" ||
        message.includes("transaction_tags") ||
        message.includes("transaction_tag_links") ||
        message.includes("transaction_attachments");

      if (missingSchema) {
        setExtrasReady(false);
        setTransactionTags([]);
        setTagLinks([]);
        setAttachmentSummaries([]);
        return;
      }

      setExtrasReady(false);
      return;
    }

    setExtrasReady(true);
    setTransactionTags((tagResult.data ?? []) as TransactionTag[]);
    setTagLinks((linkResult.data ?? []) as TransactionTagLink[]);
    setAttachmentSummaries(
      (attachmentResult.data ?? []) as TransactionAttachmentSummary[],
    );
  }

  async function load() {
    if (!supabase || !activeCompany) return;
    setLoading(true);

    const [txResult, accountResult, categoryResult, costCenterResult, partnerResult] = await Promise.all([
      supabase
        .from("transactions")
        .select("id, description, amount, type, status, due_date, paid_at, account_id, category_id, cost_center_id, partner_id")
        .eq("company_id", activeCompany.id)
        .order("due_date", { ascending: false })
        .limit(100),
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
      supabase
        .from("business_partners")
        .select("id, name, kind, active")
        .eq("company_id", activeCompany.id)
        .order("name"),
    ]);

    if (txResult.error || accountResult.error || categoryResult.error || costCenterResult.error || partnerResult.error) {
      setError(
        txResult.error?.message ||
          accountResult.error?.message ||
          categoryResult.error?.message ||
          costCenterResult.error?.message ||
          partnerResult.error?.message ||
          "Erro ao carregar dados.",
      );
    } else {
      setTransactions((txResult.data ?? []) as Transaction[]);
      setAccounts((accountResult.data ?? []) as Account[]);
      setCategories((categoryResult.data ?? []) as Category[]);
      setCostCenters((costCenterResult.data ?? []) as CostCenter[]);
      setPartners((partnerResult.data ?? []) as Partner[]);
      await loadExtras();
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  const visibleCategories = useMemo(
    () => categories.filter((item) => item.type === form.type || item.type === "both"),
    [categories, form.type],
  );

  const visiblePartners = useMemo(
    () =>
      partners.filter(
        (item) =>
          item.active &&
          (item.kind === "both" ||
          (form.type === "income" && item.kind === "customer") ||
          (form.type === "expense" && item.kind === "supplier")),
      ),
    [partners, form.type],
  );

  const partnerNames = useMemo(
    () => new Map(partners.map((partner) => [partner.id, partner.name])),
    [partners],
  );

  const tagNames = useMemo(
    () => new Map(transactionTags.map((tag) => [tag.id, tag.name])),
    [transactionTags],
  );

  const tagIdsByTransaction = useMemo(() => {
    const result = new Map<string, string[]>();
    for (const link of tagLinks) {
      const current = result.get(link.transaction_id) ?? [];
      current.push(link.tag_id);
      result.set(link.transaction_id, current);
    }
    return result;
  }, [tagLinks]);

  const attachmentCountByTransaction = useMemo(() => {
    const result = new Map<string, number>();
    for (const attachment of attachmentSummaries) {
      result.set(
        attachment.transaction_id,
        (result.get(attachment.transaction_id) ?? 0) + 1,
      );
    }
    return result;
  }, [attachmentSummaries]);

  const displayedTransactions = useMemo(
    () =>
      tagFilter
        ? transactions.filter((item) =>
            (tagIdsByTransaction.get(item.id) ?? []).includes(tagFilter),
          )
        : transactions,
    [transactions, tagFilter, tagIdsByTransaction],
  );

  function resetForm() {
    setForm({
      type: "expense",
      description: "",
      amount: "",
      due_date: new Date().toISOString().slice(0, 10),
      installments: "1",
      status: "pending",
      account_id: accounts[0]?.id ?? "",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setEditingId(null);
    setShowForm(false);
    setError("");
  }

  function openNewTransaction() {
    setEditingId(null);
    setForm({
      type: "expense",
      description: "",
      amount: "",
      due_date: new Date().toISOString().slice(0, 10),
      installments: "1",
      status: "pending",
      account_id: accounts[0]?.id ?? "",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setError("");
    setShowForm(true);
  }

  function editTransaction(item: Transaction) {
    setEditingId(item.id);
    setForm({
      type: item.type,
      description: item.description,
      amount: String(item.amount).replace(".", ","),
      due_date: item.due_date,
      installments: "1",
      status: item.status,
      account_id: item.account_id ?? "",
      category_id: item.category_id ?? "",
      cost_center_id: item.cost_center_id ?? "",
      partner_id: item.partner_id ?? "",
    });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function requestDeleteTransaction(item: Transaction) {
    if (deletingId) return;
    setPendingDelete(item);
  }

  async function confirmDeleteTransaction() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;

    const item = pendingDelete;
    setDeletingId(item.id);
    setError("");

    const attachmentPaths = attachmentSummaries
      .filter((attachment) => attachment.transaction_id === item.id)
      .map((attachment) => attachment.file_path);

    if (attachmentPaths.length > 0) {
      const { error: storageError } = await supabase.storage
        .from("transaction-attachments")
        .remove(attachmentPaths);

      if (storageError) {
        setError("Não foi possível remover os anexos deste lançamento. Tente novamente.");
        setDeletingId(null);
        setPendingDelete(null);
        return;
      }
    }

    const { error: deleteError } = await supabase
      .from("transactions")
      .delete()
      .eq("id", item.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "este lançamento"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setDeletingId(null);
    setPendingDelete(null);
    await load();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const amount = parseMoney(form.amount);
    const installments = Number(form.installments);

    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Informe um valor válido.");
      return;
    }

    if (!Number.isInteger(installments) || installments < 1 || installments > 120) {
      setError("A quantidade de parcelas deve estar entre 1 e 120.");
      return;
    }

    if (installments > 1 && form.status === "paid") {
      setError("Parcelamentos são criados como pendentes para que cada parcela seja baixada no vencimento.");
      return;
    }

    setSaving(true);
    setError("");

    if (editingId) {
      const current = transactions.find((item) => item.id === editingId);

      const { error: updateError } = await supabase
        .from("transactions")
        .update({
          type: form.type,
          description: form.description.trim(),
          amount,
          due_date: form.due_date,
          status: form.status,
          paid_at:
            form.status === "paid"
              ? current?.paid_at ?? new Date().toISOString()
              : null,
          account_id: form.account_id || null,
          category_id: form.category_id || null,
          cost_center_id: form.cost_center_id || null,
          partner_id: form.partner_id || null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", editingId)
        .eq("company_id", activeCompany.id);

      if (updateError) {
        setError("Não foi possível atualizar o lançamento. Tente novamente.");
        setSaving(false);
        return;
      }
    } else if (installments > 1) {
      const { error: installmentError } = await supabase.rpc("create_installment_series", {
        p_company_id: activeCompany.id,
        p_type: form.type,
        p_description: form.description.trim(),
        p_total_amount: amount,
        p_first_due_date: form.due_date,
        p_installments: installments,
        p_account_id: form.account_id || null,
        p_category_id: form.category_id || null,
        p_cost_center_id: form.cost_center_id || null,
        p_partner_id: form.partner_id || null,
      });

      if (installmentError) {
        setError(installmentError.message);
        setSaving(false);
        return;
      }
    } else {
      const { error: insertError } = await supabase.from("transactions").insert({
        company_id: activeCompany.id,
        type: form.type,
        description: form.description.trim(),
        amount,
        due_date: form.due_date,
        status: form.status,
        paid_at: form.status === "paid" ? new Date().toISOString() : null,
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
    }

    setSaving(false);
    resetForm();
    await load();
  }

  return (
    <>
      <header className="page-header split">
        <div>
          <p className="eyebrow">Financeiro</p>
          <h1>Lançamentos</h1>
          <p>Receitas e despesas da empresa em um único histórico.</p>
        </div>
        <div className="page-header-actions">
          <button
            type="button"
            className="ghost"
            onClick={() => setShowImport(true)}
          >
            Importar extrato
          </button>
          {canManage && (
            <button
              type="button"
              className="ghost ai-create-transaction-button"
              onClick={() => setShowAITransaction(true)}
            >
              <span className="button-icon" aria-hidden="true"><InterfaceIcon name="sparkle" /></span>
              Criar com IA
            </button>
          )}
          <button
            className={showForm ? "ghost" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewTransaction();
            }}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Novo lançamento</>}
          </button>
        </div>
      </header>

      {showForm && (
        <form className="panel transaction-form" onSubmit={submit}>
          <div className="form-heading">
            <div>
              <h2>{editingId ? "Editar lançamento" : "Novo lançamento"}</h2>
              <p>
                {editingId
                  ? "Atualize os dados deste lançamento sem criar um novo registro."
                  : "Cadastre uma receita ou despesa, à vista ou parcelada."}
              </p>
            </div>
            <div className="type-toggle">
              <button
                type="button"
                className={form.type === "expense" ? "selected expense" : ""}
                onClick={() => setForm({ ...form, type: "expense", category_id: "", partner_id: "" })}
              >
                Despesa
              </button>
              <button
                type="button"
                className={form.type === "income" ? "selected income" : ""}
                onClick={() => setForm({ ...form, type: "income", category_id: "", partner_id: "" })}
              >
                Receita
              </button>
            </div>
          </div>

          <div className="form-grid">
            <label className="wide">
              Descrição
              <input
                value={form.description}
                onChange={(event) => setForm({ ...form, description: event.target.value })}
                placeholder="Ex.: Pagamento fornecedor"
                required
              />
            </label>
            <label>
              Valor
              <input
                value={form.amount}
                onChange={(event) => setForm({ ...form, amount: event.target.value })}
                placeholder="0,00"
                inputMode="decimal"
                required
              />
            </label>
            <label>
              Vencimento
              <DateInput
                value={form.due_date}
                onChange={(event) => setForm({ ...form, due_date: event.target.value })}
                required
              />
            </label>
            <label>
              Parcelas
              <input
                type="number"
                min="1"
                max="120"
                value={form.installments}
                disabled={Boolean(editingId)}
                onChange={(event) => {
                  const installments = event.target.value;
                  setForm({
                    ...form,
                    installments,
                    status: Number(installments) > 1 ? "pending" : form.status,
                  });
                }}
                required
              />
            </label>
            <label>
              Status
              <select
                value={form.status}
                disabled={Number(form.installments) > 1}
                onChange={(event) =>
                  setForm({ ...form, status: event.target.value as "pending" | "paid" })
                }
              >
                <option value="pending">Pendente</option>
                <option value="paid">Pago / recebido</option>
              </select>
            </label>
            <label>
              Conta
              <select
                value={form.account_id}
                onChange={(event) => setForm({ ...form, account_id: event.target.value })}
              >
                <option value="">Sem conta</option>
                {accounts.map((account) => (
                  <option key={account.id} value={account.id}>{account.name}</option>
                ))}
              </select>
            </label>
            <label>
              Categoria
              <select
                value={form.category_id}
                onChange={(event) => setForm({ ...form, category_id: event.target.value })}
              >
                <option value="">Sem categoria</option>
                {visibleCategories.map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
              </select>
            </label>
            <label>
              Centro de custo
              <select
                value={form.cost_center_id}
                onChange={(event) => setForm({ ...form, cost_center_id: event.target.value })}
              >
                <option value="">Sem centro de custo</option>
                {costCenters.map((center) => (
                  <option key={center.id} value={center.id}>{center.name}</option>
                ))}
              </select>
            </label>
            <label>
              {form.type === "income" ? "Cliente" : "Fornecedor"}
              <select
                value={form.partner_id}
                onChange={(event) => setForm({ ...form, partner_id: event.target.value })}
              >
                <option value="">Sem vínculo</option>
                {visiblePartners.map((partner) => (
                  <option key={partner.id} value={partner.id}>{partner.name}</option>
                ))}
              </select>
            </label>
          </div>

          {error && <div className="form-alert error">{error}</div>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm}>
              Cancelar
            </button>
            <button className="primary" disabled={saving}>
              {saving
                ? "Salvando..."
                : editingId
                  ? "Salvar alterações"
                  : "Salvar lançamento"}
            </button>
          </div>
        </form>
      )}

      {!showForm && error && <div className="form-alert error page-alert">{error}</div>}

      {extrasReady === true && (
        <section className="panel transaction-list-toolbar">
          <label>
            Filtrar por tag
            <select value={tagFilter} onChange={(event) => setTagFilter(event.target.value)}>
              <option value="">Todas as tags</option>
              {transactionTags.map((tag) => (
                <option key={tag.id} value={tag.id}>{tag.name}</option>
              ))}
            </select>
          </label>
          <span>
            {tagFilter
              ? `${displayedTransactions.length} de ${transactions.length} lançamento(s)`
              : `${transactions.length} lançamento(s)`}
          </span>
        </section>
      )}

      <section className="panel table-panel">
        {loading ? (
          <div className="empty-state">Carregando lançamentos...</div>
        ) : transactions.length === 0 ? (
          <div className="empty-state">
            <strong>Nenhum lançamento ainda.</strong>
            <span>Cadastre a primeira receita ou despesa para alimentar o painel.</span>
          </div>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th>Vencimento</th>
                  <th>Tipo</th>
                  <th>Cliente / Fornecedor</th>
                  <th>Status</th>
                  <th className="right">Valor</th>
                  <th className="right">Ações</th>
                </tr>
              </thead>
              <tbody>
                {displayedTransactions.map((item) => (
                  <tr key={item.id}>
                    <td>
                      <div className="transaction-description-cell">
                        <strong>{item.description}</strong>
                        {extrasReady === true && (
                          <div className="transaction-row-meta">
                            {(tagIdsByTransaction.get(item.id) ?? []).slice(0, 3).map((tagId) => (
                              <span className="transaction-row-tag" key={tagId}>
                                {tagNames.get(tagId) ?? "Tag"}
                              </span>
                            ))}
                            {(tagIdsByTransaction.get(item.id) ?? []).length > 3 && (
                              <span>
                                +{(tagIdsByTransaction.get(item.id) ?? []).length - 3}
                              </span>
                            )}
                            {(attachmentCountByTransaction.get(item.id) ?? 0) > 0 && (
                              <span>
                                {attachmentCountByTransaction.get(item.id)} anexo(s)
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    <td>{new Date(item.due_date + "T12:00:00").toLocaleDateString("pt-BR")}</td>
                    <td>
                      <span className={`pill ${item.type}`}>
                        {item.type === "income" ? "Receita" : "Despesa"}
                      </span>
                    </td>
                    <td>{item.partner_id ? partnerNames.get(item.partner_id) ?? "—" : "—"}</td>
                    <td><span className={"pill " + item.status}>{item.status === "paid" ? "Pago" : "Pendente"}</span></td>
                    <td className={`right amount ${item.type}`}>
                      {item.type === "income" ? "+" : "−"} {money.format(Number(item.amount))}
                    </td>
                    <td className="right">
                      <div className="record-actions right">
                        <button
                          className="table-action"
                          onClick={() =>
                            setOrganizingTransaction({
                              id: item.id,
                              description: item.description,
                            })
                          }
                          disabled={deletingId === item.id}
                        >
                          Organizar
                        </button>
                        <button
                          className="table-action edit"
                          onClick={() => editTransaction(item)}
                          disabled={deletingId === item.id}
                        >
                          Editar
                        </button>
                        <button
                          className="table-action danger"
                          onClick={() => requestDeleteTransaction(item)}
                          disabled={deletingId === item.id}
                        >
                          {deletingId === item.id ? "Excluindo..." : "Excluir"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {displayedTransactions.length === 0 && (
                  <tr>
                    <td colSpan={7} className="report-empty-cell">
                      Nenhum lançamento corresponde à tag selecionada.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <AITransactionDialog
        open={showAITransaction}
        companyId={activeCompany?.id ?? ""}
        canManage={canManage}
        accounts={accounts}
        categories={categories}
        costCenters={costCenters}
        partners={partners}
        tags={transactionTags}
        onClose={() => setShowAITransaction(false)}
        onCreated={load}
      />
      <TransactionOrganizerDialog
        open={Boolean(organizingTransaction)}
        companyId={activeCompany?.id ?? ""}
        transaction={organizingTransaction}
        canManage={canManage}
        onClose={() => setOrganizingTransaction(null)}
        onChanged={loadExtras}
      />
      <StatementImportDialog
        open={showImport}
        companyId={activeCompany?.id ?? ""}
        accounts={accounts}
        onClose={() => setShowImport(false)}
        onImported={load}
      />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir lançamento?"
        description={
          pendingDelete
            ? `Você está prestes a excluir “${pendingDelete.description}”.`
            : ""
        }
        warning="Essa ação é permanente e removerá o lançamento dos saldos e relatórios."
        confirmLabel="Excluir lançamento"
        busy={Boolean(deletingId)}
        onCancel={() => {
          if (!deletingId) setPendingDelete(null);
        }}
        onConfirm={() => void confirmDeleteTransaction()}
      />
    </>
  );
}
