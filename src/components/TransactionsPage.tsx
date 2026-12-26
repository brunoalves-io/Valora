// TSX · TransactionsPage.tsx · every income and expense in one list · React
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { AITransactionDialog } from "./AITransactionDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { StatementImportDialog } from "./StatementImportDialog";
import {
  Badge,
  describeError,
  EmptyState,
  Flow,
  flowMoney,
  LoadErrorState,
  LoadingState,
  Notice,
  PageHeader,
  plural,
  Segmented,
} from "./ui";
import {
  TransactionOrganizerDialog,
  type OrganizerTransaction,
} from "./TransactionOrganizerDialog";
import { useCompany } from "../contexts/CompanyContext";
import { localDate, settledNow } from "../lib/dates";
import { readRows } from "../lib/readRows";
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

const TRANSACTION_COLUMNS =
  "id, description, amount, type, status, due_date, paid_at, account_id, category_id, cost_center_id, partner_id";

/** Entries shown at first and added by each “Mostrar mais”. */
const PAGE_SIZE = 100;

/** The form opens under the title. From far down a long list, gliding past every row would only delay it. */
const goToForm = () =>
  window.scrollTo({ top: 0, behavior: window.scrollY > 2 * window.innerHeight ? "auto" : "smooth" });

/** Where an entry of the list is in the window right now. */
const rowTop = (id: string) => document.getElementById(`edit-${id}`)?.closest("tr")?.getBoundingClientRect().top;

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

export function TransactionsPage() {
  const { activeCompany, activeRole } = useCompany();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [listBusy, setListBusy] = useState<"tag" | "more" | "all" | null>(null);
  const [listError, setListError] = useState("");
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
    due_date: localDate(),
    installments: "1",
    status: "pending" as "pending" | "paid",
    account_id: "",
    category_id: "",
    cost_center_id: "",
    partner_id: "",
  });

  const canManage = activeRole === "owner" || activeRole === "admin";
  const latestRead = useRef(0);
  const latestExtras = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);
  const listEnd = useRef<HTMLParagraphElement>(null);
  const editedRow = useRef<{ id: string; beside: string; top: number; paidAt: string | null } | null>(null);

  async function loadExtras() {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestExtras.current;

    const [tagResult, linkResult, attachmentResult] = await Promise.all([
      supabase
        .from("transaction_tags")
        .select("id, name")
        .eq("company_id", activeCompany.id)
        .order("name"),
      readRows<TransactionTagLink>((from, to) =>
        client
          .from("transaction_tag_links")
          .select("transaction_id, tag_id", { count: "exact" })
          .eq("company_id", companyId)
          .order("transaction_id")
          .order("tag_id")
          .range(from, to),
      ),
      readRows<TransactionAttachmentSummary>((from, to) =>
        client
          .from("transaction_attachments")
          .select("id, transaction_id, file_path", { count: "exact" })
          .eq("company_id", companyId)
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestExtras.current) return;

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
    setTagLinks(linkResult.data);
    setAttachmentSummaries(attachmentResult.data);
  }

  /** The list from its first entry up to `upTo`, always read whole so it is one consistent picture. */
  function readTransactions(upTo: number, tag: string) {
    const client = supabase!;
    const companyId = activeCompany!.id;

    return readRows<Transaction>((from, to) => {
      const query = client
        .from("transactions")
        .select(tag ? `${TRANSACTION_COLUMNS}, transaction_tag_links!inner(tag_id)` : TRANSACTION_COLUMNS, {
          count: "exact",
        })
        .eq("company_id", companyId);

      return (tag ? query.eq("transaction_tag_links.tag_id", tag) : query)
        .order("due_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)
        .overrideTypes<Transaction[], { merge: false }>();
    }, upTo);
  }

  /**
   * Everything this screen shows. `quiet` keeps the list in place, with as many entries as it had,
   * while it is read again. Returns what went wrong, if anything did.
   */
  async function load({ quiet = false, tag = tagFilter } = {}) {
    if (!supabase || !activeCompany) return "";
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    // With "show more" still on its way, this read brings those entries too.
    const shown = listBusy === "all" ? Infinity : transactions.length + (listBusy === "more" ? PAGE_SIZE : 0);

    const [txResult, accountResult, categoryResult, costCenterResult, partnerResult] = await Promise.all([
      readTransactions(quiet ? Math.max(PAGE_SIZE, shown) : PAGE_SIZE, tag),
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
    if (read !== latestRead.current) return "";

    let failure = "";
    if (txResult.error || accountResult.error || categoryResult.error || costCenterResult.error || partnerResult.error) {
      failure =
        txResult.error?.message ||
        accountResult.error?.message ||
        categoryResult.error?.message ||
        costCenterResult.error?.message ||
        partnerResult.error?.message ||
        "Erro ao carregar dados.";
      setError(failure);
    } else {
      setTransactions(txResult.data);
      setTotal(txResult.total);
      setListError("");
      setAccounts((accountResult.data ?? []) as Account[]);
      setCategories((categoryResult.data ?? []) as Category[]);
      setCostCenters((costCenterResult.data ?? []) as CostCenter[]);
      setPartners(partnerResult.data);
      await loadExtras();
    }

    loaded.current = !failure;
    setLoading(false);
    setListBusy(null);
    return failure;
  }

  /** Only the list changes. A newer read makes an older one "stale", and its answer is dropped. */
  async function updateList(busy: "tag" | "more" | "all", upTo: number, tag: string) {
    const read = ++latestRead.current;
    setListBusy(busy);
    setListError("");

    const result = await readTransactions(upTo, tag);
    if (read !== latestRead.current) return { status: "stale" as const };

    setListBusy(null);
    if (result.error) return { status: "failed" as const, message: result.error.message };
    setTransactions(result.data);
    setTotal(result.total);
    return { status: "done" as const };
  }

  async function filterByTag(tag: string) {
    const previous = tagFilter;
    setTagFilter(tag);
    setError("");

    const result = await updateList("tag", PAGE_SIZE, tag);
    if (result.status === "failed") {
      setTagFilter(previous);
      setError(result.message);
    }
  }

  async function showMore(all: boolean) {
    const upTo = all ? Infinity : transactions.length + PAGE_SIZE;
    const result = await updateList(all ? "all" : "more", upTo, tagFilter);
    if (result.status === "failed") setListError(result.message);
    // The buttons leave with the last entries: keep the keyboard where the person was.
    if (result.status === "done" && upTo >= total) {
      requestAnimationFrame(() => listEnd.current?.focus({ preventScroll: true }));
    }
  }

  useEffect(() => {
    setTransactions([]);
    setTotal(0);
    setTagFilter("");
    setListBusy(null);
    void load({ tag: "" });
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  // Closing the edit form goes back to the entry it was opened from, however far down the list. The entry
  // beside it marks the place: the edited one can move, and a new text can change the height of every row.
  useLayoutEffect(() => {
    if (showForm || !editedRow.current) return;
    const { id, beside, top } = editedRow.current;
    editedRow.current = null;
    const now = rowTop(beside) ?? rowTop(id);
    if (now !== undefined) window.scrollBy({ top: now - top });
    document.getElementById(`edit-${id}`)?.focus({ preventScroll: true });
  }, [showForm]);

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
      due_date: localDate(),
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
      due_date: localDate(),
      installments: "1",
      status: "pending",
      account_id: accounts[0]?.id ?? "",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setError("");
    setShowForm(true);
    goToForm();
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
    const index = displayedTransactions.indexOf(item);
    const beside = (displayedTransactions[index - 1] ?? displayedTransactions[index + 1] ?? item).id;
    editedRow.current = { id: item.id, beside, top: rowTop(beside) ?? 0, paidAt: item.paid_at };
    goToForm();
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

    setTransactions((current) => current.filter((row) => row.id !== item.id));
    setTotal((current) => current - 1);
    setDeletingId(null);
    setPendingDelete(null);
    await load({ quiet: true });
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
              ? editedRow.current?.paidAt ?? settledNow() // the list may no longer have it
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
        setError(describeError(updateError.message, "Não foi possível atualizar o lançamento. Tente novamente."));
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
    }

    const failure = await load({ quiet: true });
    setSaving(false);
    resetForm();
    if (failure) setError(failure);
  }

  const loadFailed = Boolean(error) && !loading && !showForm && !tagFilter && transactions.length === 0;
  const remaining = total - transactions.length;
  const totalLabel = tagFilter
    ? plural(total, "lançamento com esta tag", "lançamentos com esta tag")
    : plural(total, "lançamento", "lançamentos");
  const installmentCount = Number(form.installments);

  return (
    <>
      <PageHeader
        title="Lançamentos"
        description="Receitas e despesas da empresa em um único histórico."
        actions={
          <>
            <button
              type="button"
              className="ghost write-action"
              onClick={() => setShowImport(true)}
            >
              <InterfaceIcon name="upload" />
              Importar extrato
            </button>
            {canManage && (
              <button
                type="button"
                className="ghost"
                onClick={() => setShowAITransaction(true)}
              >
                <InterfaceIcon name="sparkle" />
                Criar com IA
              </button>
            )}
            <button
              type="button"
              className={showForm ? "ghost write-action" : "primary"}
              onClick={() => {
                if (showForm) resetForm();
                else openNewTransaction();
              }}
            >
              {showForm ? "Fechar" : <><span className="button-plus">+</span> Novo lançamento</>}
            </button>
          </>
        }
      />

      {showForm && (
        <form className="panel form-panel transaction-form" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar lançamento" : "Novo lançamento"}</h2>
              <p>
                {editingId
                  ? "Atualize os dados deste lançamento sem criar um novo registro."
                  : "Cadastre uma receita ou despesa, à vista ou parcelada."}
              </p>
            </div>
            <div className="form-grid">
              <div className="field col-4">
                <span className="field-label">Tipo</span>
                <Segmented
                  label="Tipo"
                  value={form.type}
                  options={[
                    { value: "expense", label: <Flow type="expense" /> },
                    { value: "income", label: <Flow type="income" /> },
                  ]}
                  onChange={(type) => setForm({ ...form, type, category_id: "", partner_id: "" })}
                />
              </div>
              <label className="col-8">
                Descrição
                <input
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder="Ex.: Pagamento fornecedor"
                  required
                />
              </label>
              <label className="col-3">
                Valor
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={form.amount}
                    onChange={(event) => setForm({ ...form, amount: event.target.value })}
                    placeholder="0,00"
                    inputMode="decimal"
                    required
                  />
                </span>
              </label>
              <label className="col-3">
                Vencimento
                <DateInput
                  value={form.due_date}
                  onChange={(event) => setForm({ ...form, due_date: event.target.value })}
                  required
                />
              </label>
              <label className="col-3">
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
              <label className="col-3">
                Situação
                <select
                  value={form.status}
                  disabled={installmentCount > 1}
                  onChange={(event) =>
                    setForm({ ...form, status: event.target.value as "pending" | "paid" })
                  }
                >
                  <option value="pending">Pendente</option>
                  <option value="paid">Pago / recebido</option>
                </select>
              </label>
              {installmentCount > 1 && (
                <p className="form-hint col-12">
                  O valor total é dividido em {installmentCount} parcelas, todas pendentes até a baixa de cada uma.
                </p>
              )}
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Classificação</h3>
              <p>Opcional. É o que separa o valor nos relatórios, orçamentos e na DRE.</p>
            </div>
            <div className="form-grid">
              <label className="col-6">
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
              <label className="col-6">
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
              <label className="col-6">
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
              <label className="col-6">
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
          </div>

          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving
                ? "Salvando..."
                : editingId
                  ? "Salvar alterações"
                  : "Salvar lançamento"}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {!loading && (transactions.length > 0 || tagFilter) && (
          <div className="toolbar">
            {extrasReady === true && (
              <label>
                Tag
                <select value={tagFilter} onChange={(event) => void filterByTag(event.target.value)}>
                  <option value="">Todas as tags</option>
                  {transactionTags.map((tag) => (
                    <option key={tag.id} value={tag.id}>{tag.name}</option>
                  ))}
                </select>
              </label>
            )}
            <span className="toolbar-count" role="status">
              {listBusy === "tag"
                ? "Procurando em todos os lançamentos..."
                : remaining > 0
                  ? `${displayedTransactions.length.toLocaleString("pt-BR")} de ${totalLabel}`
                  : totalLabel}
            </span>
          </div>
        )}

        {loading ? (
          <LoadingState label="Carregando lançamentos" rows={9} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar os lançamentos" message={error} onRetry={() => void load()} />
        ) : transactions.length === 0 && !tagFilter ? (
          <EmptyState
            icon="transactions"
            title="Nenhum lançamento ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewTransaction}>
                Cadastrar primeiro lançamento
              </button>
            )}
          >
            Lançamentos são as receitas e despesas da empresa. Cadastre um a um ou importe o extrato do banco.
          </EmptyState>
        ) : displayedTransactions.length === 0 && listBusy === "tag" ? (
          <LoadingState label="Procurando lançamentos com esta tag" rows={5} />
        ) : displayedTransactions.length === 0 ? (
          <EmptyState
            icon="tag"
            title="Nenhum lançamento com esta tag"
            action={<button type="button" className="ghost" onClick={() => void filterByTag("")}>Mostrar todos</button>}
          >
            Use “Organizar” em um lançamento para aplicar tags a ele.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th>Vencimento</th>
                  <th>Tipo</th>
                  <th>Cliente / Fornecedor</th>
                  <th>Situação</th>
                  <th className="num">Valor</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {displayedTransactions.map((item) => {
                  const itemTags = tagIdsByTransaction.get(item.id) ?? [];
                  const attachmentCount = attachmentCountByTransaction.get(item.id) ?? 0;

                  return (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.description}</strong>
                        {extrasReady === true && (itemTags.length > 0 || attachmentCount > 0) && (
                          <div className="record-meta">
                            {itemTags.slice(0, 3).map((tagId) => (
                              <span key={tagId}>
                                <InterfaceIcon name="tag" />
                                {tagNames.get(tagId) ?? "Tag"}
                              </span>
                            ))}
                            {itemTags.length > 3 && <span>+{itemTags.length - 3}</span>}
                            {attachmentCount > 0 && (
                              <span>
                                <InterfaceIcon name="attach" />
                                {plural(attachmentCount, "anexo", "anexos")}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="num-date">{new Date(item.due_date + "T12:00:00").toLocaleDateString("pt-BR")}</td>
                      <td><Flow type={item.type} /></td>
                      <td className="cell-muted">{item.partner_id ? partnerNames.get(item.partner_id) ?? "—" : "—"}</td>
                      <td>
                        <Badge tone={item.status === "paid" ? "success" : "neutral"}>
                          {item.status === "paid" ? (item.type === "income" ? "Recebido" : "Pago") : "Pendente"}
                        </Badge>
                      </td>
                      <td className={`amount ${item.type}`}>
                        {flowMoney(item.type, Number(item.amount))}
                      </td>
                      <td>
                        <div className="record-actions">
                          <button
                            type="button"
                            className="table-action"
                            title="Tags e anexos"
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
                            type="button"
                            id={`edit-${item.id}`}
                            className="table-action"
                            onClick={() => editTransaction(item)}
                            disabled={deletingId === item.id}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="table-action danger"
                            onClick={() => requestDeleteTransaction(item)}
                            disabled={deletingId === item.id}
                          >
                            Excluir
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {!loading && listBusy !== "tag" && total > PAGE_SIZE && displayedTransactions.length > 0 && (
          <div className="list-more">
            {listError && <Notice tone="error">{listError}</Notice>}
            {remaining > 0 ? (
              <>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => void showMore(false)}
                  disabled={Boolean(listBusy)}
                  aria-busy={listBusy === "more" || undefined}
                >
                  {listBusy === "more" ? "Carregando..." : `Mostrar mais ${Math.min(PAGE_SIZE, remaining)}`}
                </button>
                {remaining > PAGE_SIZE && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void showMore(true)}
                    disabled={Boolean(listBusy)}
                    aria-busy={listBusy === "all" || undefined}
                  >
                    {listBusy === "all" ? "Carregando..." : `Mostrar todos os ${total.toLocaleString("pt-BR")}`}
                  </button>
                )}
              </>
            ) : (
              <p ref={listEnd} tabIndex={-1}>Fim da lista: {totalLabel}.</p>
            )}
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
        onCreated={async () => void (await load({ quiet: true }))}
      />
      <TransactionOrganizerDialog
        open={Boolean(organizingTransaction)}
        companyId={activeCompany?.id ?? ""}
        transaction={organizingTransaction}
        canManage={canManage}
        onClose={() => setOrganizingTransaction(null)}
        onChanged={async () => void (await (tagFilter ? load({ quiet: true }) : loadExtras()))}
      />
      <StatementImportDialog
        open={showImport}
        companyId={activeCompany?.id ?? ""}
        accounts={accounts}
        onClose={() => setShowImport(false)}
        onImported={async () => void (await load({ quiet: true }))}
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
