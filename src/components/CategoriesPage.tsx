// TSX · CategoriesPage.tsx · categories, subcategories and their DRE group · React
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { InterfaceIcon } from "./InterfaceIcon";
import { Badge, EmptyState, Flow, LoadErrorState, LoadingState, Notice, PageHeader } from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type CategoryType = "income" | "expense" | "both";
type DreGroup =
  | "revenue"
  | "other_income"
  | "cost"
  | "operating_expense"
  | "tax"
  | "other_expense";

type Category = {
  id: string;
  name: string;
  type: CategoryType;
  active: boolean;
  parent_id: string | null;
  dre_group: DreGroup | null;
};

const typeLabels: Record<CategoryType, string> = {
  income: "Receita",
  expense: "Despesa",
  both: "Ambos",
};

const dreGroupLabels: Record<DreGroup, string> = {
  revenue: "Receita operacional",
  other_income: "Outras receitas",
  cost: "Custos diretos",
  operating_expense: "Despesas operacionais",
  tax: "Impostos e deduções",
  other_expense: "Outras despesas",
};

/** What is tied to the type of a category, and the columns that tie it. */
const typedUses = [
  { label: "lançamentos", table: "transactions", link: "category_id", type: "type" },
  { label: "recorrências", table: "recurring_rules", link: "category_id", type: "type" },
  { label: "regras de categorização", table: "bank_categorization_rules", link: "category_id", type: "transaction_type" },
  { label: "subcategorias", table: "categories", link: "parent_id", type: "type" },
];

function defaultDreGroup(type: CategoryType): DreGroup {
  return type === "income" ? "revenue" : "operating_expense";
}

function dreOptionsForType(type: CategoryType) {
  if (type === "income") {
    return [
      ["revenue", dreGroupLabels.revenue],
      ["other_income", dreGroupLabels.other_income],
    ] as Array<[DreGroup, string]>;
  }

  if (type === "expense") {
    return [
      ["cost", dreGroupLabels.cost],
      ["operating_expense", dreGroupLabels.operating_expense],
      ["tax", dreGroupLabels.tax],
      ["other_expense", dreGroupLabels.other_expense],
    ] as Array<[DreGroup, string]>;
  }

  return Object.entries(dreGroupLabels) as Array<[DreGroup, string]>;
}

export function CategoriesPage() {
  const { activeCompany } = useCompany();
  const [categories, setCategories] = useState<Category[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Category | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    type: "expense" as CategoryType,
    parent_id: "",
    dre_group: "operating_expense" as DreGroup,
  });

  async function load() {
    if (!supabase || !activeCompany) return;
    setLoading(true);
    setError("");

    const { data, error: queryError } = await supabase
      .from("categories")
      .select("*")
      .eq("company_id", activeCompany.id)
      .order("name");

    if (queryError) setError(queryError.message);
    else setCategories((data ?? []) as Category[]);

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  const editing = categories.find((category) => category.id === editingId);
  const savedParentId = editing?.parent_id;

  const parentOptions = useMemo(
    () =>
      categories.filter(
        (category) =>
          !category.parent_id &&
          // The saved one stays, even deactivated since then: the form shows what is saved.
          (category.active || category.id === savedParentId) &&
          (category.type === form.type || category.type === "both" || form.type === "both"),
      ),
    [categories, form.type, savedParentId],
  );

  /** Saves what the field shows: “Nenhuma” when the chosen one was deleted, was deactivated or does not take the type. */
  const parentId = parentOptions.some((category) => category.id === form.parent_id) ? form.parent_id : "";

  /** Two levels only. The database checks the main category, not the subcategories of the one that goes inside it. */
  const hasSubcategories = categories.some((category) => category.parent_id && category.parent_id === editingId);

  const parentMap = useMemo(
    () => new Map(categories.map((category) => [category.id, category.name])),
    [categories],
  );

  function resetForm() {
    setForm({ name: "", type: "expense", parent_id: "", dre_group: "operating_expense" });
    setEditingId(null);
    setShowForm(false);
    setError("");
  }

  function openNewCategory() {
    setEditingId(null);
    setForm({ name: "", type: "expense", parent_id: "", dre_group: "operating_expense" });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function editCategory(category: Category) {
    setEditingId(category.id);
    setForm({
      name: category.name,
      type: category.type,
      parent_id: category.parent_id ?? "",
      dre_group: category.dre_group ?? defaultDreGroup(category.type),
    });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** The saved group stays wherever the new type accepts it, so trying a type and going back does not change it. */
  function changeType(type: CategoryType) {
    const group = editing?.dre_group;
    // A category that becomes “both” gets an expense group: with an income one, the monthly closing skips its expenses.
    const groups = dreOptionsForType(type === "both" && editing?.type !== "both" ? "expense" : type);
    setForm({
      ...form,
      type,
      dre_group: group && groups.some(([value]) => value === group) ? group : defaultDreGroup(type),
    });
  }

  /**
   * The database refuses an entry, a recurrence or a rule whose category leaves its type out, and one refused
   * recurrence stops all the others. Asked even when the type did not change: the list on the screen may be older
   * than the last use.
   */
  async function findTypeProblem() {
    if (!supabase || !activeCompany || !editingId || form.type === "both") return "";

    const client = supabase;
    const leftOut = form.type === "income" ? "expense" : "income";
    const uses = await Promise.all(
      typedUses.map(async ({ label, table, link, type }) => {
        const { data, error: queryError } = await client
          .from(table)
          .select("id")
          .eq("company_id", activeCompany.id)
          .eq(link, editingId)
          .eq(type, leftOut)
          .limit(1);
        return { label, queryError, found: Boolean(data?.length) };
      }),
    );

    if (uses.some((use) => use.queryError)) return "Não foi possível atualizar esta categoria.";
    const inUse = uses.find((use) => use.found);
    if (!inUse) return "";
    return `Há ${inUse.label} de ${leftOut === "income" ? "receita" : "despesa"} nesta categoria. Use o tipo “Ambos” ou crie outra categoria.`;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    if (!form.name.trim()) {
      setError("Informe um nome para a categoria.");
      return;
    }

    setSaving(true);
    setError("");

    const typeProblem = await findTypeProblem();
    if (typeProblem) {
      setError(typeProblem);
      setSaving(false);
      return;
    }

    const mutation = editingId
      ? supabase
          .from("categories")
          .update({
            name: form.name.trim(),
            type: form.type,
            parent_id: parentId || null,
            dre_group: form.dre_group,
          })
          .eq("id", editingId)
          .eq("company_id", activeCompany.id)
      : supabase.from("categories").insert({
          company_id: activeCompany.id,
          name: form.name.trim(),
          type: form.type,
          parent_id: parentId || null,
          dre_group: form.dre_group,
        });

    const { error: mutationError } = await mutation;

    if (mutationError) {
      const missingDreField =
        mutationError.message.toLowerCase().includes("dre_group");
      setError(
        missingDreField
          ? "Aplique a migration 20261029_014_professional_dre.sql no Supabase antes de salvar a classificação DRE."
          : mutationError.code === "23505"
            ? "Já existe uma categoria com este nome e tipo."
            : editingId
              ? "Não foi possível atualizar esta categoria."
              : mutationError.message,
      );
      setSaving(false);
      return;
    }

    setSaving(false);
    resetForm();
    await load();
  }

  function requestDeleteCategory(category: Category) {
    if (deletingId) return;
    setPendingDelete(category);
  }

  async function confirmDeleteCategory() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const category = pendingDelete;
    setDeletingId(category.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("categories")
      .delete()
      .eq("id", category.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "esta categoria"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setDeletingId(null);
    setPendingDelete(null);
    await load();
  }

  async function toggleActive(category: Category) {
    if (!supabase) return;

    const { error: updateError } = await supabase
      .from("categories")
      .update({ active: !category.active })
      .eq("id", category.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    await load();
  }

  const loadFailed = Boolean(error) && !loading && !showForm && categories.length === 0;

  return (
    <>
      <PageHeader
        title="Categorias"
        description="Estruture receitas e despesas com categorias e subcategorias."
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewCategory();
            }}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova categoria</>}
          </button>
        }
      />

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar categoria" : "Nova categoria"}</h2>
              <p>
                {editingId
                  ? "Atualize nome, tipo ou vínculo com a categoria principal."
                  : "Para criar uma subcategoria, selecione uma categoria principal."}
              </p>
            </div>
            <div className="form-grid">
              <label className="col-6">
                Nome
                <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Ex.: Software" required />
              </label>
              <label className="col-6">
                Categoria principal
                <select
                  value={parentId}
                  disabled={hasSubcategories}
                  onChange={(event) => setForm({ ...form, parent_id: event.target.value })}
                >
                  <option value="">Nenhuma</option>
                  {parentOptions
                    .filter((category) => category.id !== editingId)
                    .map((category) => (
                      <option key={category.id} value={category.id}>
                        {category.name}{category.active ? "" : " · inativa"}
                      </option>
                    ))}
                </select>
                {hasSubcategories && <small>Uma categoria com subcategorias não pode ficar dentro de outra.</small>}
              </label>
              <label className="col-6">
                Tipo
                <select value={form.type} onChange={(event) => changeType(event.target.value as CategoryType)}>
                  <option value="expense">Despesa</option>
                  <option value="income">Receita</option>
                  <option value="both">Ambos</option>
                </select>
              </label>
              <label className="col-6">
                Grupo na DRE
                <select
                  value={form.dre_group}
                  onChange={(event) =>
                    setForm({ ...form, dre_group: event.target.value as DreGroup })
                  }
                >
                  {dreOptionsForType(form.type).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
                <small>Define em qual linha do resultado a categoria aparece.</small>
              </label>
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando..." : editingId ? "Salvar alterações" : "Salvar categoria"}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando categorias" />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar as categorias" message={error} onRetry={() => void load()} />
        ) : categories.length === 0 ? (
          <EmptyState
            icon="tag"
            title="Nenhuma categoria ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewCategory}>Criar primeira categoria</button>
            )}
          >
            Categorias mostram de onde o dinheiro vem e para onde vai. Elas organizam lançamentos, orçamentos e a DRE.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Categoria</th><th>Tipo</th><th>Grupo na DRE</th><th>Situação</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id} className={category.active ? undefined : "is-muted"}>
                    <td>
                      {category.parent_id ? (
                        <div className="cell-child">
                          <InterfaceIcon name="subitem" />
                          <div>
                            {category.name}
                            <small className="cell-subtitle">Dentro de {parentMap.get(category.parent_id) ?? "Categoria"}</small>
                          </div>
                        </div>
                      ) : <strong>{category.name}</strong>}
                    </td>
                    <td>{category.type === "both" ? typeLabels.both : <Flow type={category.type} />}</td>
                    <td className="cell-muted">{dreGroupLabels[category.dre_group ?? defaultDreGroup(category.type)]}</td>
                    <td><Badge tone={category.active ? "success" : "neutral"}>{category.active ? "Ativa" : "Inativa"}</Badge></td>
                    <td>
                      <div className="record-actions">
                        <button type="button" className="table-action" onClick={() => editCategory(category)}>
                          Editar
                        </button>
                        <button type="button" className="table-action" onClick={() => void toggleActive(category)}>
                          {category.active ? "Desativar" : "Reativar"}
                        </button>
                        <button
                          type="button"
                          className="table-action danger"
                          onClick={() => requestDeleteCategory(category)}
                          disabled={deletingId === category.id}
                        >
                          {deletingId === category.id ? "Excluindo..." : "Excluir"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir categoria?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.name}”.` : ""}
        warning="Lançamentos serão preservados sem a categoria. Subcategorias também ficarão sem categoria principal."
        confirmLabel="Excluir categoria"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteCategory()}
      />
    </>
  );
}
