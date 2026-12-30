// TSX · BusinessPartnersPage.tsx · customers and suppliers share this screen · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync, useRecurringSync } from "./RecurringSyncGate";
import {
  Badge,
  describeError,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  plural,
  RowActions,
  RowMenu,
  SAVED_UNREAD,
  useFormFocus,
  goToForm,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { ALREADY_SAVED, useCreateOnce } from "../lib/createOnce";
import { activeFirst } from "../lib/listOrder";
import { readRows } from "../lib/readRows";
import { findUse, whyUnsaved } from "../lib/recordUses";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type PartnerKind = "customer" | "supplier" | "both";
type ViewKind = "customer" | "supplier";

type Partner = {
  id: string;
  kind: PartnerKind;
  name: string;
  document: string | null;
  email: string | null;
  phone: string | null;
  city: string | null;
  notes: string | null;
  active: boolean;
};

type Transaction = {
  id: string;
  partner_id: string | null;
  amount: number | string;
  status: "pending" | "paid" | "cancelled";
  type: "income" | "expense";
};


function partnerMatchesView(kind: PartnerKind, view: ViewKind) {
  return kind === view || kind === "both";
}

export function BusinessPartnersPage({ view }: { view: ViewKind }) {
  const { activeCompany } = useCompany();
  const syncRecurrences = useRecurringSync();
  const [partners, setPartners] = useState<Partner[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  useFormFocus(showForm && (editingId ?? "new"));
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Partner | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const creating = useCreateOnce(() => load({ quiet: true }), setError);
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({
    name: "",
    kind: view as PartnerKind,
    document: "",
    email: "",
    phone: "",
    city: "",
    notes: "",
  });

  const isCustomer = view === "customer";
  const title = isCustomer ? "Clientes" : "Fornecedores";
  const singular = isCustomer ? "cliente" : "fornecedor";
  const transactionType = isCustomer ? "income" : "expense";

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place. After one that did not, nothing in the
  // list does not mean that there is nothing.
  const [loaded, setLoaded] = useState(false);
  // Something was saved here since then. The read that follows may be the one of the update of the recurrences.
  const saved = useRef(false);
  const openedKind = useRef<PartnerKind | null>(null);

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

    const [partnerResult, txResult] = await Promise.all([
      readRows<Partner>((from, to) =>
        client
          .from("business_partners")
          .select("id, kind, name, document, email, phone, city, notes, active", { count: "exact" })
          .eq("company_id", companyId)
          .order("active", { ascending: false })
          .order("name")
          .order("id")
          .range(from, to),
      ),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, partner_id, amount, status, type", { count: "exact" })
          .eq("company_id", companyId)
          .eq("type", transactionType)
          .neq("status", "cancelled")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    const failure = partnerResult.error || txResult.error;
    if (failure) {
      setError((saved.current && SAVED_UNREAD) || failure.message || "Erro ao carregar dados.");
    } else {
      saved.current = false;
      setPartners(partnerResult.data);
      setTransactions(txResult.data);
    }

    setLoaded(!failure);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded }));

  const metrics = useMemo(() => {
    const visible = partners.filter((partner) => partnerMatchesView(partner.kind, view));
    const visibleIds = new Set(visible.map((partner) => partner.id));

    let pending = 0;
    let realized = 0;

    for (const item of transactions) {
      if (!item.partner_id || !visibleIds.has(item.partner_id)) continue;
      if (item.status === "paid") realized += Number(item.amount);
      if (item.status === "pending") pending += Number(item.amount);
    }

    return {
      total: visible.length,
      active: visible.filter((partner) => partner.active).length,
      pending,
      realized,
    };
  }, [partners, transactions, view]);

  const filtered = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");

    return partners
      .filter((partner) => partnerMatchesView(partner.kind, view))
      .filter((partner) => {
        if (!normalized) return true;
        return [
          partner.name,
          partner.document ?? "",
          partner.email ?? "",
          partner.phone ?? "",
          partner.city ?? "",
        ].some((value) => value.toLocaleLowerCase("pt-BR").includes(normalized));
      });
  }, [partners, query, view]);

  const totalsByPartner = useMemo(() => {
    const map = new Map<string, { pending: number; realized: number }>();

    for (const item of transactions) {
      if (!item.partner_id) continue;
      const current = map.get(item.partner_id) ?? { pending: 0, realized: 0 };
      if (item.status === "pending") current.pending += Number(item.amount);
      if (item.status === "paid") current.realized += Number(item.amount);
      map.set(item.partner_id, current);
    }

    return map;
  }, [transactions]);

  function resetForm() {
    creating.restart();
    setForm({
      name: "",
      kind: view,
      document: "",
      email: "",
      phone: "",
      city: "",
      notes: "",
    });
    setEditingId(null);
    setShowForm(false);
    setError("");
    setFormError("");
  }

  function openNewPartner() {
    setEditingId(null);
    setForm({
      name: "",
      kind: view,
      document: "",
      email: "",
      phone: "",
      city: "",
      notes: "",
    });
    setError("");
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  function editPartner(partner: Partner) {
    setEditingId(partner.id);
    openedKind.current = partner.kind;
    setForm({
      name: partner.name,
      kind: partner.kind,
      document: partner.document ?? "",
      email: partner.email ?? "",
      phone: partner.phone ?? "",
      city: partner.city ?? "",
      notes: partner.notes ?? "",
    });
    setError("");
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  /**
   * The database refuses the entries, recurrences and proposals of a partner without their side: the ones already
   * there could no longer be paid or edited, and the recurrences would stop.
   */
  async function findRelationProblem() {
    if (!activeCompany || !editingId || form.kind === "both") return "";

    const leftOut = form.kind === "customer" ? "expense" : "income";
    const kind = leftOut === "expense" ? "despesa" : "receita";
    const use = await findUse(activeCompany.id, [
      { label: `recorrências de ${kind}`, table: "recurring_rules", where: { partner_id: editingId, type: leftOut } },
      { label: `lançamentos de ${kind}`, table: "transactions", where: { partner_id: editingId, type: leftOut } },
      ...(leftOut === "income" ? [{ label: "propostas", table: "proposals", where: { customer_id: editingId } }] : []),
    ]);

    if (use === null) return `Não foi possível atualizar este ${singular}.`;
    return use && `Há ${use} com este ${singular}. Mantenha a relação “Cliente e fornecedor”.`;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    // Only a relation changed in this form is sent: someone else may have changed it since the form was opened.
    const relationChanged = !editingId || form.kind !== openedKind.current;

    setSaving(true);
    setFormError("");

    const relationProblem = relationChanged ? await findRelationProblem() : "";
    if (relationProblem) {
      setFormError(relationProblem);
      setSaving(false);
      return;
    }

    const payload = {
      ...(relationChanged && { kind: form.kind }),
      name: form.name.trim(),
      document: form.document.trim() || null,
      email: form.email.trim() || null,
      phone: form.phone.trim() || null,
      city: form.city.trim() || null,
      notes: form.notes.trim() || null,
    };

    if (!editingId) {
      const made = await creating.create("business_partners", { company_id: activeCompany.id, ...payload });
      setSaving(false);
      if (!made.saved) {
        return setFormError(made.code === "23505" ? "Já existe um cadastro com este CPF ou CNPJ, em Clientes ou em Fornecedores." : made.refused);
      }
      saved.current = true;
      resetForm();
      // It is not in the list yet: on the screen, it would seem not to have been saved.
      await load();
      if (made.as === "other") setError(ALREADY_SAVED);
      return;
    }

    const { data: updated, error: mutationError } = await supabase
      .from("business_partners")
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq("id", editingId)
      .eq("company_id", activeCompany.id)
      .select("id");

    if (updated?.length === 0) {
      setFormError(await whyUnsaved(activeCompany.id, "business_partners", editingId));
      setSaving(false);
      await load({ quiet: true });
      return;
    }

    if (mutationError) {
      setFormError(describeError(mutationError.message, `Não foi possível atualizar este ${singular}.`));
      setSaving(false);
      return;
    }

    saved.current = true;
    // The row has it before the list is read again: opened from there meanwhile, the form would bring the old data back.
    setPartners((current) => activeFirst(current.map((row) => (row.id === editingId ? { ...row, ...payload } : row))));
    setSaving(false);
    resetForm();
    // The recurrences that this relation was holding back go on from here.
    if (relationChanged && form.kind === "both") void syncRecurrences();
    await load({ quiet: true });
  }

  function requestDeletePartner(partner: Partner) {
    if (deletingId) return;
    setPendingDelete(partner);
  }

  async function confirmDeletePartner() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const partner = pendingDelete;
    setDeletingId(partner.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("business_partners")
      .delete()
      .eq("id", partner.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(
        getDeleteErrorMessage(
          deleteError,
          `este ${isCustomer ? "cliente" : "fornecedor"}`,
          `Não é possível excluir este ${isCustomer ? "cliente" : "fornecedor"} porque há propostas vinculadas.${partner.active ? " Você pode desativá-lo em “Mais opções” para manter o histórico." : ""}`,
        ),
      );
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    saved.current = true;
    setPartners((current) => current.filter((row) => row.id !== partner.id));
    setDeletingId(null);
    setPendingDelete(null);
    if (editingId === partner.id) resetForm();
    // A recurrence that this record was holding back goes on without it.
    void syncRecurrences();
    await load({ quiet: true });
  }

  async function toggleActive(partner: Partner) {
    if (!supabase) return;
    setError("");

    const { error: updateError } = await supabase
      .from("business_partners")
      .update({
        active: !partner.active,
        updated_at: new Date().toISOString(),
      })
      .eq("id", partner.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    saved.current = true;
    setPartners((current) =>
      activeFirst(current.map((row) => (row.id === partner.id ? { ...row, active: !partner.active } : row))),
    );
    await load({ quiet: true });
  }

  const plainTitle = title.toLocaleLowerCase("pt-BR");
  const loadFailed = !loaded && !loading && metrics.total === 0;

  return (
    <>
      <PageHeader
        title={title}
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewPartner();
            }}
            disabled={saving}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Novo {singular}</>}
          </button>
        }
      />

      {!loading && !loadFailed && metrics.total > 0 && (
        <MetricStrip label={`Resumo de ${plainTitle}`}>
          <Metric label="Total cadastrado" value={metrics.total} note={plural(metrics.active, "ativo", "ativos")} />
          <Metric
            label={isCustomer ? "A receber" : "A pagar"}
            value={money.format(metrics.pending)}
            note="Lançamentos pendentes vinculados"
          />
          <Metric label={isCustomer ? "Recebido" : "Pago"} value={money.format(metrics.realized)} note="Desde o início" />
        </MetricStrip>
      )}

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar " + singular : "Novo " + singular}</h2>
              {!editingId && <p>Só o nome é obrigatório. O restante pode vir depois.</p>}
            </div>
            <div className="form-grid">
              <label className="col-8">
                Nome / Razão social
                <input
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  placeholder="Ex.: Empresa Exemplo Ltda."
                  required
                />
              </label>
              <label className="col-4">
                Relação
                <select
                  value={form.kind}
                  onChange={(event) =>
                    setForm({ ...form, kind: event.target.value as PartnerKind })
                  }
                >
                  <option value={view}>{isCustomer ? "Cliente" : "Fornecedor"}</option>
                  <option value="both">Cliente e fornecedor</option>
                </select>
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Contato e documento</h3>
              <p>Opcional. Ajuda a encontrar o cadastro na busca.</p>
            </div>
            <div className="form-grid">
              <label className="col-6">
                CPF / CNPJ
                <input
                  value={form.document}
                  onChange={(event) => setForm({ ...form, document: event.target.value })}
                  placeholder="00.000.000/0000-00"
                />
              </label>
              <label className="col-6">
                E-mail
                <input
                  type="email"
                  value={form.email}
                  onChange={(event) => setForm({ ...form, email: event.target.value })}
                  placeholder="contato@empresa.com"
                />
              </label>
              <label className="col-6">
                Telefone
                <input
                  value={form.phone}
                  onChange={(event) => setForm({ ...form, phone: event.target.value })}
                  placeholder="(00) 00000-0000"
                />
              </label>
              <label className="col-6">
                Cidade
                <input
                  value={form.city}
                  onChange={(event) => setForm({ ...form, city: event.target.value })}
                  placeholder="Ex.: Campinas"
                />
              </label>
              <label className="col-12">
                Observações
                <input
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                  placeholder="Informações úteis sobre este relacionamento"
                />
              </label>
            </div>
          </div>

          {formError && <Notice tone="error">{formError}</Notice>}

          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm} disabled={saving}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving
                ? "Salvando…"
                : editingId
                  ? "Salvar alterações"
                  : "Salvar " + singular}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      <section className="panel table-panel">
        {!loading && !loadFailed && metrics.total > 0 && (
          <div className="toolbar">
            <div className="input-group search-field">
              <InterfaceIcon name="search" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={"Buscar " + plainTitle}
                aria-label={"Buscar " + plainTitle}
              />
            </div>
            <span className="toolbar-count" role="status">{plural(filtered.length, singular, plainTitle)}</span>
          </div>
        )}

        {loading ? (
          <LoadingState label={`Carregando ${plainTitle}`} />
        ) : loadFailed ? (
          <LoadErrorState title={`Não foi possível carregar os ${plainTitle}`} message={error} onRetry={() => void load()} />
        ) : metrics.total === 0 ? (
          <EmptyState
            title={`Nenhum ${singular} cadastrado`}
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewPartner}>Cadastrar primeiro {singular}</button>
            )}
          >
            {isCustomer
              ? "Vincule clientes às receitas para saber quem ainda precisa pagar e quanto cada um já pagou."
              : "Vincule fornecedores às despesas para saber a quem a empresa deve e quanto já pagou."}
          </EmptyState>
        ) : filtered.length === 0 ? (
          <EmptyState
            title={`Nenhum resultado para “${query.trim()}”`}
            action={<button type="button" className="ghost" onClick={() => setQuery("")}>Limpar busca</button>}
          >
            Confira a grafia ou busque por parte do nome, documento ou e-mail.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Nome</th>
                  <th>Contato</th>
                  <th>Situação</th>
                  <th className="num">{isCustomer ? "A receber" : "A pagar"}</th>
                  <th className="num">{isCustomer ? "Recebido" : "Pago"}</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((partner) => {
                  const totals = totalsByPartner.get(partner.id) ?? {
                    pending: 0,
                    realized: 0,
                  };

                  return (
                    <tr key={partner.id} className={partner.active ? undefined : "is-muted"}>
                      <td>
                        <strong>{partner.name}</strong>
                        {(partner.document || partner.city) && (
                          <small className="cell-subtitle">
                            {[partner.document, partner.city].filter(Boolean).join(" · ")}
                          </small>
                        )}
                      </td>
                      <td>
                        {partner.email || partner.phone || "—"}
                        {partner.email && partner.phone && (
                          <small className="cell-subtitle">{partner.phone}</small>
                        )}
                      </td>
                      <td>
                        <Badge tone={partner.active ? "success" : "neutral"}>
                          {partner.active ? "Ativo" : "Inativo"}
                        </Badge>
                      </td>
                      <td className="amount">{money.format(totals.pending)}</td>
                      <td className="num cell-muted">{money.format(totals.realized)}</td>
                      <td>
                        <RowActions>
                          <button type="button" className="table-action" onClick={() => editPartner(partner)} disabled={saving}>
                            Editar
                          </button>
                          <RowMenu
                            name={[partner.name, partner.document || partner.email || partner.phone || partner.city].filter(Boolean).join(", ")}
                            items={[
                              { label: partner.active ? "Desativar" : "Reativar", onSelect: () => toggleActive(partner) },
                              { label: "Excluir", onSelect: () => requestDeletePartner(partner), danger: true },
                            ]}
                          />
                        </RowActions>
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
        title={isCustomer ? "Excluir cliente?" : "Excluir fornecedor?"}
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.name}”.` : ""}
        warning="Lançamentos e recorrências vinculados serão mantidos sem este cadastro. Se houver proposta vinculada, a exclusão será bloqueada."
        confirmLabel={isCustomer ? "Excluir cliente" : "Excluir fornecedor"}
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeletePartner()}
      />
    </>
  );
}
