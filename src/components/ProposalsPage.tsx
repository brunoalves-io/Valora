// TSX · ProposalsPage.tsx · quotes, approvals and conversion into receivables · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  Badge,
  type BadgeTone,
  EmptyState,
  flowMoney,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  Segmented,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { localDate, localDateIn } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type ProposalStatus = "draft" | "sent" | "approved" | "rejected" | "expired";

type Customer = {
  id: string;
  name: string;
  active: boolean;
  kind: "customer" | "supplier" | "both";
};

type Proposal = {
  id: string;
  customer_id: string;
  proposal_number: number;
  title: string;
  status: ProposalStatus;
  issue_date: string;
  valid_until: string | null;
  notes: string | null;
  subtotal: number | string;
  discount: number | string;
  total: number | string;
  converted_transaction_id: string | null;
};

type ProposalItemForm = {
  id?: string;
  description: string;
  quantity: string;
  unit_price: string;
};


const statusLabels: Record<ProposalStatus, string> = {
  draft: "Rascunho",
  sent: "Enviada",
  approved: "Aprovada",
  rejected: "Rejeitada",
  expired: "Expirada",
};

const statusTones: Record<ProposalStatus, BadgeTone> = {
  draft: "neutral",
  sent: "info",
  approved: "success",
  rejected: "danger",
  expired: "warning",
};

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (!clean) return 0;
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

function parseQuantity(value: string) {
  const clean = value.trim().replace(",", ".");
  return Number(clean);
}

function formatProposalNumber(value: number) {
  return "#" + String(value).padStart(4, "0");
}

export function ProposalsPage() {
  const { activeCompany } = useCompany();
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filter, setFilter] = useState<"all" | ProposalStatus>("all");
  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingOriginalItemIds, setEditingOriginalItemIds] = useState<string[]>([]);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Proposal | null>(null);
  const [error, setError] = useState("");
  const [receivableDates, setReceivableDates] = useState<Record<string, string>>({});
  const [form, setForm] = useState({
    customer_id: "",
    title: "",
    issue_date: localDate(),
    valid_until: localDateIn(15),
    discount: "0,00",
    notes: "",
  });
  const [items, setItems] = useState<ProposalItemForm[]>([
    { description: "", quantity: "1", unit_price: "" },
  ]);

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);

  async function load() {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    setLoading(true);
    setError("");

    const [proposalResult, customerResult] = await Promise.all([
      readRows<Proposal>((from, to) =>
        client
          .from("proposals")
          .select(
            "id, customer_id, proposal_number, title, status, issue_date, valid_until, notes, subtotal, discount, total, converted_transaction_id",
            { count: "exact" },
          )
          .eq("company_id", companyId)
          .order("proposal_number", { ascending: false })
          .order("id")
          .range(from, to),
      ),
      readRows<Customer>((from, to) =>
        client
          .from("business_partners")
          .select("id, name, active, kind", { count: "exact" })
          .eq("company_id", companyId)
          .order("name")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    if (proposalResult.error || customerResult.error) {
      setError(
        proposalResult.error?.message ||
          customerResult.error?.message ||
          "Erro ao carregar propostas.",
      );
    } else {
      setProposals(proposalResult.data);
      const loadedCustomers = customerResult.data;
      setCustomers(loadedCustomers);
      setForm((current) => ({
        ...current,
        customer_id:
          current.customer_id ||
          loadedCustomers.find(
            (customer) =>
              customer.active && (customer.kind === "customer" || customer.kind === "both"),
          )?.id ||
          "",
      }));
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  const customerNames = useMemo(
    () => new Map(customers.map((customer) => [customer.id, customer.name])),
    [customers],
  );

  const activeCustomers = customers.filter(
    (customer) =>
      customer.active && (customer.kind === "customer" || customer.kind === "both"),
  );

  const calculatedSubtotal = useMemo(
    () =>
      items.reduce((sum, item) => {
        const quantity = parseQuantity(item.quantity);
        const price = parseMoney(item.unit_price);
        if (!Number.isFinite(quantity) || !Number.isFinite(price)) return sum;
        return sum + quantity * price;
      }, 0),
    [items],
  );

  const calculatedDiscount = parseMoney(form.discount);
  const calculatedTotal = Math.max(
    0,
    calculatedSubtotal - (Number.isFinite(calculatedDiscount) ? calculatedDiscount : 0),
  );

  const summary = useMemo(() => {
    const currentMonth = localDate().slice(0, 7);
    return {
      total: proposals.length,
      open: proposals.filter((proposal) => ["draft", "sent"].includes(proposal.status)).length,
      approvedValue: proposals
        .filter((proposal) => proposal.status === "approved")
        .reduce((sum, proposal) => sum + Number(proposal.total), 0),
      monthValue: proposals
        .filter((proposal) => proposal.issue_date.slice(0, 7) === currentMonth)
        .reduce((sum, proposal) => sum + Number(proposal.total), 0),
    };
  }, [proposals]);

  const visibleProposals = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");

    return proposals.filter((proposal) => {
      const actualStatus: ProposalStatus =
        proposal.status !== "approved" &&
        proposal.status !== "rejected" &&
        proposal.valid_until &&
        proposal.valid_until < localDate()
          ? "expired"
          : proposal.status;

      if (filter !== "all" && actualStatus !== filter) return false;

      if (!normalized) return true;

      const customerName = customerNames.get(proposal.customer_id) ?? "";
      return (
        proposal.title.toLocaleLowerCase("pt-BR").includes(normalized) ||
        customerName.toLocaleLowerCase("pt-BR").includes(normalized) ||
        String(proposal.proposal_number).includes(normalized)
      );
    });
  }, [proposals, filter, query, customerNames]);

  function updateItem(index: number, field: keyof ProposalItemForm, value: string) {
    setItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item,
      ),
    );
  }

  function addItem() {
    setItems((current) => [
      ...current,
      { description: "", quantity: "1", unit_price: "" },
    ]);
  }

  function removeItem(index: number) {
    setItems((current) => {
      if (current.length === 1) {
        return [{ description: "", quantity: "1", unit_price: "" }];
      }
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
  }

  function resetProposalForm() {
    setForm({
      customer_id: activeCustomers[0]?.id ?? "",
      title: "",
      issue_date: localDate(),
      valid_until: localDateIn(15),
      discount: "0,00",
      notes: "",
    });
    setItems([{ description: "", quantity: "1", unit_price: "" }]);
    setEditingId(null);
    setEditingOriginalItemIds([]);
    setShowForm(false);
    setError("");
  }

  function openNewProposal() {
    setEditingId(null);
    setEditingOriginalItemIds([]);
    setForm({
      customer_id: activeCustomers[0]?.id ?? "",
      title: "",
      issue_date: localDate(),
      valid_until: localDateIn(15),
      discount: "0,00",
      notes: "",
    });
    setItems([{ description: "", quantity: "1", unit_price: "" }]);
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function editProposal(proposal: Proposal) {
    if (!supabase || proposal.converted_transaction_id) return;

    setError("");

    const { data, error: itemsError } = await supabase
      .from("proposal_items")
      .select("id, description, quantity, unit_price, sort_order")
      .eq("proposal_id", proposal.id)
      .eq("company_id", activeCompany?.id ?? "")
      .order("sort_order");

    if (itemsError) {
      setError("Não foi possível carregar os itens desta proposta.");
      return;
    }

    const loadedItems = (data ?? []) as Array<{
      id: string;
      description: string;
      quantity: number | string;
      unit_price: number | string;
    }>;

    setEditingId(proposal.id);
    setEditingOriginalItemIds(loadedItems.map((item) => item.id));
    setForm({
      customer_id: proposal.customer_id,
      title: proposal.title,
      issue_date: proposal.issue_date,
      valid_until: proposal.valid_until ?? "",
      discount: String(proposal.discount).replace(".", ","),
      notes: proposal.notes ?? "",
    });
    setItems(
      loadedItems.length > 0
        ? loadedItems.map((item) => ({
            id: item.id,
            description: item.description,
            quantity: String(item.quantity).replace(".", ","),
            unit_price: String(item.unit_price).replace(".", ","),
          }))
        : [{ description: "", quantity: "1", unit_price: "" }],
    );
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    if (!form.customer_id) {
      setError("Selecione um cliente.");
      return;
    }

    const normalizedItems = items.map((item) => ({
      id: item.id,
      description: item.description.trim(),
      quantity: parseQuantity(item.quantity),
      unit_price: parseMoney(item.unit_price),
    }));

    if (
      normalizedItems.some(
        (item) =>
          item.description.length < 2 ||
          !Number.isFinite(item.quantity) ||
          item.quantity <= 0 ||
          !Number.isFinite(item.unit_price) ||
          item.unit_price < 0,
      )
    ) {
      setError("Confira a descrição, quantidade e valor de todos os itens.");
      return;
    }

    const discount = parseMoney(form.discount);
    if (!Number.isFinite(discount) || discount < 0 || discount > calculatedSubtotal) {
      setError("O desconto deve estar entre zero e o subtotal da proposta.");
      return;
    }

    setSaving(true);
    setError("");

    if (editingId) {
      const existingItems = normalizedItems.filter((item) => item.id);
      const newItems = normalizedItems.filter((item) => !item.id);

      for (const [index, item] of existingItems.entries()) {
        const { error: itemUpdateError } = await supabase
          .from("proposal_items")
          .update({
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            sort_order: index,
          })
          .eq("id", item.id as string)
          .eq("proposal_id", editingId)
          .eq("company_id", activeCompany.id);

        if (itemUpdateError) {
          setError("Não foi possível atualizar um dos itens da proposta.");
          setSaving(false);
          return;
        }
      }

      if (newItems.length > 0) {
        const { error: newItemsError } = await supabase.from("proposal_items").insert(
          newItems.map((item, index) => ({
            company_id: activeCompany.id,
            proposal_id: editingId,
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            sort_order: existingItems.length + index,
          })),
        );

        if (newItemsError) {
          setError("Não foi possível adicionar os novos itens à proposta.");
          setSaving(false);
          return;
        }
      }

      const retainedIds = new Set(
        normalizedItems.flatMap((item) => (item.id ? [item.id] : [])),
      );
      const removedIds = editingOriginalItemIds.filter((id) => !retainedIds.has(id));

      if (removedIds.length > 0) {
        const { error: removedItemsError } = await supabase
          .from("proposal_items")
          .delete()
          .in("id", removedIds)
          .eq("proposal_id", editingId)
          .eq("company_id", activeCompany.id);

        if (removedItemsError) {
          setError("Não foi possível remover um dos itens antigos da proposta.");
          setSaving(false);
          return;
        }
      }

      const { error: proposalUpdateError } = await supabase
        .from("proposals")
        .update({
          customer_id: form.customer_id,
          title: form.title.trim(),
          issue_date: form.issue_date,
          valid_until: form.valid_until || null,
          notes: form.notes.trim() || null,
          discount,
          subtotal: calculatedSubtotal,
          total: calculatedSubtotal - discount,
          updated_at: new Date().toISOString(),
        })
        .eq("id", editingId)
        .eq("company_id", activeCompany.id);

      if (proposalUpdateError) {
        setError("Não foi possível atualizar esta proposta.");
        setSaving(false);
        return;
      }
    } else {
      const { data: proposalData, error: proposalError } = await supabase
        .from("proposals")
        .insert({
          company_id: activeCompany.id,
          customer_id: form.customer_id,
          proposal_number: null,
          title: form.title.trim(),
          issue_date: form.issue_date,
          valid_until: form.valid_until || null,
          notes: form.notes.trim() || null,
          discount: 0,
          subtotal: 0,
          total: 0,
        })
        .select("id")
        .single();

      if (proposalError || !proposalData) {
        setError(proposalError?.message || "Não foi possível criar a proposta.");
        setSaving(false);
        return;
      }

      const proposalId = proposalData.id as string;

      const { error: itemsError } = await supabase.from("proposal_items").insert(
        normalizedItems.map((item, index) => ({
          company_id: activeCompany.id,
          proposal_id: proposalId,
          description: item.description,
          quantity: item.quantity,
          unit_price: item.unit_price,
          sort_order: index,
        })),
      );

      if (itemsError) {
        await supabase.from("proposals").delete().eq("id", proposalId);
        setError(itemsError.message);
        setSaving(false);
        return;
      }

      if (discount > 0) {
        const { error: discountError } = await supabase
          .from("proposals")
          .update({
            discount,
            total: calculatedSubtotal - discount,
            updated_at: new Date().toISOString(),
          })
          .eq("id", proposalId);

        if (discountError) {
          setError(discountError.message);
          setSaving(false);
          return;
        }
      }
    }

    setSaving(false);
    resetProposalForm();
    await load();
  }

  async function setStatus(proposal: Proposal, status: ProposalStatus) {
    if (!supabase) return;
    setError("");

    const { error: updateError } = await supabase
      .from("proposals")
      .update({
        status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", proposal.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    await load();
  }

  function requestDeleteProposal(proposal: Proposal) {
    if (deletingId) return;
    setPendingDelete(proposal);
  }

  async function confirmDeleteProposal() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const proposal = pendingDelete;
    setDeletingId(proposal.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("proposals")
      .delete()
      .eq("id", proposal.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "esta proposta"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setDeletingId(null);
    setPendingDelete(null);
    await load();
  }

  async function convertToReceivable(proposal: Proposal) {
    if (!supabase) return;
    const dueDate = receivableDates[proposal.id] || localDate();
    setError("");

    const { error: rpcError } = await supabase.rpc("convert_proposal_to_receivable", {
      p_proposal_id: proposal.id,
      p_due_date: dueDate,
    });

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    await load();
  }

  const loadFailed = Boolean(error) && !loading && !showForm && proposals.length === 0;
  const convertedCount = proposals.filter((proposal) => proposal.converted_transaction_id).length;

  return (
    <>
      <PageHeader
        title="Propostas"
        description="Monte orçamentos, acompanhe aprovações e transforme vendas em contas a receber."
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetProposalForm();
              else openNewProposal();
            }}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova proposta</>}
          </button>
        }
      />

      {!loading && !loadFailed && (
        <MetricStrip label="Resumo das propostas">
          <Metric label="Total de propostas" value={summary.total} note={`${summary.open} em aberto`} />
          <Metric label="Aprovadas" value={money.format(summary.approvedValue)} note="Valor aprovado" />
          <Metric label="Emitidas no mês" value={money.format(summary.monthValue)} note="Volume comercial" />
          <Metric
            label="Viraram conta a receber"
            value={convertedCount}
            note={convertedCount ? "Cobrança já lançada" : "Nenhuma até agora"}
          />
        </MetricStrip>
      )}

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar proposta" : "Nova proposta"}</h2>
              <p>
                {editingId
                  ? "Atualize dados e itens. O número e o histórico da proposta são preservados."
                  : "Monte os itens e o Valora calcula o total automaticamente."}
              </p>
            </div>
            <div className="form-grid">
              <label className="col-7">
                Título
                <input
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  placeholder="Ex.: Projeto de consultoria"
                  required
                />
              </label>
              <label className="col-5">
                Cliente
                <select
                  value={form.customer_id}
                  onChange={(event) => setForm({ ...form, customer_id: event.target.value })}
                  required
                >
                  <option value="" disabled>Selecione</option>
                  {activeCustomers.map((customer) => (
                    <option key={customer.id} value={customer.id}>{customer.name}</option>
                  ))}
                </select>
              </label>
              <label className="col-3">
                Emissão
                <DateInput
                  value={form.issue_date}
                  onChange={(event) => setForm({ ...form, issue_date: event.target.value })}
                  required
                />
              </label>
              <label className="col-3">
                Válida até
                <DateInput
                  min={form.issue_date}
                  value={form.valid_until}
                  onChange={(event) => setForm({ ...form, valid_until: event.target.value })}
                />
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Itens</h3>
              <p>O total de cada linha é a quantidade vezes o valor unitário.</p>
            </div>
            <div className="line-items">
              <div className="line-items-head" aria-hidden="true">
                <span>Descrição</span>
                <span>Quantidade</span>
                <span>Valor unitário</span>
                <span className="num">Total</span>
              </div>
              {items.map((item, index) => {
                const quantity = parseQuantity(item.quantity);
                const unitPrice = parseMoney(item.unit_price);
                const lineTotal =
                  Number.isFinite(quantity) && Number.isFinite(unitPrice)
                    ? quantity * unitPrice
                    : 0;

                return (
                  <div className="line-item" key={index}>
                    <input
                      aria-label={`Descrição do item ${index + 1}`}
                      value={item.description}
                      onChange={(event) => updateItem(index, "description", event.target.value)}
                      placeholder="Produto ou serviço"
                      required
                    />
                    <input
                      aria-label={`Quantidade do item ${index + 1}`}
                      value={item.quantity}
                      onChange={(event) => updateItem(index, "quantity", event.target.value)}
                      inputMode="decimal"
                      required
                    />
                    <span className="input-group">
                      <span aria-hidden="true">R$</span>
                      <input
                        aria-label={`Valor unitário do item ${index + 1}`}
                        value={item.unit_price}
                        onChange={(event) => updateItem(index, "unit_price", event.target.value)}
                        inputMode="decimal"
                        placeholder="0,00"
                        required
                      />
                    </span>
                    <strong className="num">{money.format(lineTotal)}</strong>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={() => removeItem(index)}
                      title="Remover item"
                      aria-label={`Remover item ${index + 1}`}
                    >
                      <InterfaceIcon name="close" />
                    </button>
                  </div>
                );
              })}
              <div>
                <button type="button" className="text-button" onClick={addItem}>
                  <span className="button-plus">+</span> Adicionar item
                </button>
              </div>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Fechamento</h3>
              <p>Desconto e condições que valem para a proposta inteira.</p>
            </div>
            <div className="form-grid">
              <label className="col-8">
                Observações (opcional)
                <input
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                  placeholder="Condições, escopo ou informações adicionais"
                />
              </label>
              <label className="col-4">
                Desconto
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={form.discount}
                    onChange={(event) => setForm({ ...form, discount: event.target.value })}
                    inputMode="decimal"
                    placeholder="0,00"
                  />
                </span>
              </label>
              <dl className="sum-list col-12">
                <div><dt>Subtotal</dt><dd>{money.format(calculatedSubtotal)}</dd></div>
                <div>
                  <dt>Desconto</dt>
                  <dd>{flowMoney("expense", Number.isFinite(calculatedDiscount) ? calculatedDiscount : 0)}</dd>
                </div>
                <div className="sum-total"><dt>Total</dt><dd>{money.format(calculatedTotal)}</dd></div>
              </dl>
            </div>
          </div>

          {activeCustomers.length === 0 && (
            <Notice tone="warning">Cadastre ao menos um cliente ativo antes de criar uma proposta.</Notice>
          )}
          {error && <Notice tone="error">{error}</Notice>}

          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setShowForm(false)}>
              Cancelar
            </button>
            <button
              className="primary"
              disabled={saving || activeCustomers.length === 0}
              aria-busy={saving || undefined}
            >
              {saving ? "Salvando..." : editingId ? "Salvar alterações" : "Salvar proposta"}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {!loading && proposals.length > 0 && (
          <div className="toolbar">
            <Segmented
              label="Situação"
              value={filter}
              options={(["all", "draft", "sent", "approved", "rejected", "expired"] as const).map((value) => ({
                value,
                label: value === "all" ? "Todas" : statusLabels[value],
              }))}
              onChange={setFilter}
            />
            <div className="input-group search-field">
              <InterfaceIcon name="search" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar proposta ou cliente"
                aria-label="Buscar proposta ou cliente"
              />
            </div>
          </div>
        )}

        {loading ? (
          <LoadingState label="Carregando propostas" />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar as propostas" message={error} onRetry={() => void load()} />
        ) : proposals.length === 0 ? (
          <EmptyState
            icon="document"
            title="Nenhuma proposta ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewProposal}>
                Criar primeira proposta
              </button>
            )}
          >
            Monte um orçamento, acompanhe a aprovação do cliente e gere a conta a receber sem digitar de novo.
          </EmptyState>
        ) : visibleProposals.length === 0 ? (
          <EmptyState
            icon="search"
            title="Nada encontrado com estes filtros"
            action={
              <button type="button" className="ghost" onClick={() => { setFilter("all"); setQuery(""); }}>
                Mostrar todas
              </button>
            }
          >
            Mude a situação ou a busca para ver outras propostas.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Proposta</th>
                  <th>Cliente</th>
                  <th>Validade</th>
                  <th>Situação</th>
                  <th className="num">Total</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleProposals.map((proposal) => {
                  const actualStatus: ProposalStatus =
                    proposal.status !== "approved" &&
                    proposal.status !== "rejected" &&
                    proposal.valid_until &&
                    proposal.valid_until < localDate()
                      ? "expired"
                      : proposal.status;

                  return (
                    <tr key={proposal.id}>
                      <td>
                        <strong>{proposal.title}</strong>
                        <small className="cell-subtitle">
                          {formatProposalNumber(proposal.proposal_number)}, emitida em {new Date(proposal.issue_date + "T12:00:00").toLocaleDateString("pt-BR")}
                        </small>
                      </td>
                      <td className="cell-muted">{customerNames.get(proposal.customer_id) ?? "Cliente removido"}</td>
                      <td className="num-date">
                        {proposal.valid_until
                          ? new Date(proposal.valid_until + "T12:00:00").toLocaleDateString("pt-BR")
                          : "Sem prazo"}
                      </td>
                      <td>
                        <Badge tone={statusTones[actualStatus]}>{statusLabels[actualStatus]}</Badge>
                        {proposal.converted_transaction_id && (
                          <small className="cell-subtitle">Conta a receber gerada</small>
                        )}
                      </td>
                      <td className="amount">{money.format(Number(proposal.total))}</td>
                      <td>
                        <div className="record-actions record-actions--wrap">
                          {proposal.status === "draft" && actualStatus !== "expired" && (
                            <button type="button" className="table-action" onClick={() => void setStatus(proposal, "sent")}>
                              Marcar enviada
                            </button>
                          )}

                          {proposal.status === "sent" && actualStatus !== "expired" && (
                            <>
                              <button type="button" className="table-action" onClick={() => void setStatus(proposal, "approved")}>
                                Aprovar
                              </button>
                              <button type="button" className="table-action" onClick={() => void setStatus(proposal, "rejected")}>
                                Rejeitar
                              </button>
                            </>
                          )}

                          {proposal.status === "approved" && !proposal.converted_transaction_id && (
                            <>
                              <DateInput
                                className="cell-date write-action"
                                aria-label={`Vencimento da conta a receber de ${proposal.title}`}
                                title="Vencimento da conta a receber"
                                value={receivableDates[proposal.id] || localDate()}
                                onChange={(event) =>
                                  setReceivableDates((current) => ({
                                    ...current,
                                    [proposal.id]: event.target.value,
                                  }))
                                }
                              />
                              <button type="button" className="table-action" onClick={() => void convertToReceivable(proposal)}>
                                Gerar conta a receber
                              </button>
                            </>
                          )}

                          {actualStatus === "expired" && proposal.status !== "expired" && (
                            <button type="button" className="table-action" onClick={() => void setStatus(proposal, "expired")}>
                              Arquivar expirada
                            </button>
                          )}

                          {!proposal.converted_transaction_id && (
                            <button
                              type="button"
                              className="table-action"
                              onClick={() => void editProposal(proposal)}
                            >
                              Editar
                            </button>
                          )}

                          <button
                            type="button"
                            className="table-action danger"
                            onClick={() => requestDeleteProposal(proposal)}
                            disabled={deletingId === proposal.id}
                          >
                            {deletingId === proposal.id ? "Excluindo..." : "Excluir"}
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
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir proposta?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.title}”.` : ""}
        warning="Os itens da proposta serão removidos junto. Uma conta a receber já gerada, se existir, será preservada."
        confirmLabel="Excluir proposta"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteProposal()}
      />
    </>
  );
}
