// TSX · CategoriesPage.tsx · categories, subcategories and their DRE group · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  Badge,
  describeError,
  EmptyState,
  Flow,
  LoadErrorState,
  LoadingState,
  Notice,
  PageHeader,
  RowActions,
  RowMenu,
  SAVED_UNREAD,
  useFormFocus,
  goToForm,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { ALREADY_SAVED, useCreateOnce } from "../lib/createOnce";
import { findUse, whyUnsaved } from "../lib/recordUses";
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
  revenue: "Receita bruta",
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
  useFormFocus(showForm && (editingId ?? "new"));
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Category | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const creating = useCreateOnce(() => load({ quiet: true }), setError);
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({
    name: "",
    type: "expense" as CategoryType,
    parent_id: "",
    dre_group: "operating_expense" as DreGroup,
  });

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked. After one that did not, nothing in the list does not mean that there is nothing.
  const [loaded, setLoaded] = useState(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again; `saved` when that follows a change. */
  async function load({ quiet = false, saved = false } = {}) {
    if (!supabase || !activeCompany) return;
    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const { data, error: queryError } = await supabase
      .from("categories")
      .select("*")
      .eq("company_id", activeCompany.id)
      .order("name");
    if (read !== latestRead.current) return;

    if (queryError) setError(saved ? SAVED_UNREAD : queryError.message);
    else setCategories((data ?? []) as Category[]);

    setLoaded(!queryError);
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
    creating.restart();
    setForm({ name: "", type: "expense", parent_id: "", dre_group: "operating_expense" });
    setEditingId(null);
    setShowForm(false);
    setError("");
    setFormError("");
  }

  function openNewCategory() {
    setEditingId(null);
    setForm({ name: "", type: "expense", parent_id: "", dre_group: "operating_expense" });
    setError("");
    setFormError("");
    setShowForm(true);
    goToForm();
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
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  /** The saved group stays wherever the new type accepts it, so trying a type and going back does not change it. */
  function changeType(type: CategoryType) {
    const group = editing?.dre_group;
    const accepted = dreOptionsForType(type).some(([value]) => value === group);
    setForm({ ...form, type, dre_group: group && accepted ? group : defaultDreGroup(type) });
  }

  /**
   * The database refuses an entry, a recurrence or a rule whose category leaves its type out. Asked even when the
   * type did not change: the list on the screen may be older than the last use.
   */
  async function findTypeProblem() {
    if (!activeCompany || !editingId || form.type === "both") return "";

    const leftOut = form.type === "income" ? "expense" : "income";
    const use = await findUse(
      activeCompany.id,
      typedUses.map(({ label, table, link, type }) => ({
        label,
        table,
        where: { [link]: editingId, [type]: leftOut },
      })),
    );

    if (use === null) return "Não foi possível atualizar esta categoria.";
    return use && `Há ${use} de ${leftOut === "income" ? "receita" : "despesa"} nesta categoria. Use o tipo “Ambos” ou crie outra categoria.`;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    if (!form.name.trim()) {
      setFormError("Informe um nome para a categoria.");
      return;
    }

    setSaving(true);
    setFormError("");

    const typeProblem = await findTypeProblem();
    if (typeProblem) {
      setFormError(typeProblem);
      setSaving(false);
      return;
    }

    const payload = {
      name: form.name.trim(),
      type: form.type,
      parent_id: parentId || null,
      dre_group: form.dre_group,
    };
    const why = ({ message, code }: { message: string; code: string }, unknown: string) =>
      message.toLowerCase().includes("dre_group")
        ? "Aplique a migration 20261029_014_professional_dre.sql no Supabase antes de salvar a classificação DRE."
        : code === "23505"
          ? "Já existe uma categoria com este nome e tipo."
          : describeError(message, unknown);

    if (!editingId) {
      const made = await creating.create("categories", { company_id: activeCompany.id, ...payload });
      setSaving(false);
      if (!made.saved) return setFormError(why({ message: made.refused, code: made.code }, made.refused));
      resetForm();
      // It is not in the list yet: on the screen, it would seem not to have been saved.
      await load({ saved: true });
      if (made.as === "other") setError(ALREADY_SAVED);
      return;
    }

    const { data: updated, error: mutationError } = await supabase
      .from("categories")
      .update(payload)
      .eq("id", editingId)
      .eq("company_id", activeCompany.id)
      .select("id");

    if (updated?.length === 0) {
      setFormError(await whyUnsaved(activeCompany.id, "categories", editingId));
      setSaving(false);
      await load({ quiet: true });
      return;
    }

    if (mutationError) {
      setFormError(why(mutationError, "Não foi possível atualizar esta categoria."));
      setSaving(false);
      return;
    }

    // The row has it before the list is read again: opened from there meanwhile, the form would bring the old data back.
    setCategories((current) => current.map((row) => (row.id === editingId ? { ...row, ...payload } : row)));
    setSaving(false);
    resetForm();
    await load({ quiet: true, saved: true });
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

    // Its subcategories stay, on their own from here on.
    setCategories((current) =>
      current
        .filter((row) => row.id !== category.id)
        .map((row) => (row.parent_id === category.id ? { ...row, parent_id: null } : row)),
    );
    setDeletingId(null);
    setPendingDelete(null);
    if (editingId === category.id) resetForm();
    await load({ quiet: true, saved: true });
  }

  async function toggleActive(category: Category) {
    if (!supabase) return;
    setError("");

    const { error: updateError } = await supabase
      .from("categories")
      .update({ active: !category.active })
      .eq("id", category.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setCategories((current) =>
      current.map((row) => (row.id === category.id ? { ...row, active: !category.active } : row)),
    );
    await load({ quiet: true, saved: true });
  }

  const loadFailed = !loaded && !loading && categories.length === 0;

  return (
    <>
      <PageHeader
        title="Categorias"
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewCategory();
            }}
            disabled={saving}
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
              {!editingId && <p>Para criar uma subcategoria, selecione uma categoria principal.</p>}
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
                <small>
                  {form.type !== "both"
                    ? "Define em qual linha do resultado a categoria aparece."
                    : dreOptionsForType("income").some(([value]) => value === form.dre_group)
                      ? "As receitas vão para esta linha; as despesas, para Despesas operacionais."
                      : "As despesas vão para esta linha; as receitas, para Receita bruta."}
                </small>
              </label>
            </div>
          </div>
          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm} disabled={saving}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando…" : editingId ? "Salvar alterações" : "Salvar categoria"}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando categorias" />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar as categorias" message={error} onRetry={() => void load()} />
        ) : categories.length === 0 ? (
          <EmptyState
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
                      <RowActions>
                        <button type="button" className="table-action" onClick={() => editCategory(category)} disabled={saving}>
                          Editar
                        </button>
                        <RowMenu
                          name={`${category.name}, ${typeLabels[category.type]}`}
                          items={[
                            { label: category.active ? "Desativar" : "Reativar", onSelect: () => toggleActive(category) },
                            { label: "Excluir", onSelect: () => requestDeleteCategory(category), danger: true },
                          ]}
                        />
                      </RowActions>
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
        warning="Lançamentos e recorrências serão preservados sem a categoria. Subcategorias também ficarão sem categoria principal. Os orçamentos e as regras de categorização que a usam serão excluídos."
        confirmLabel="Excluir categoria"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteCategory()}
      />
    </>
  );
}
