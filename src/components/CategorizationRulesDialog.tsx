// TSX · CategorizationRulesDialog.tsx · rules that name the category of bank movements · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { clearRefused } from "./ui/formFocus";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  Badge,
  describeError,
  Dialog,
  dropSecondEnter,
  Flow,
  LoadErrorState,
  Notice,
  plural,
  RowActions,
  RowMenu,
  SAVED_UNREAD,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { ALREADY_SAVED, useCreateOnce } from "../lib/createOnce";
import { whyUnsaved } from "../lib/recordUses";
import { supabase } from "../lib/supabase";
import {
  isSafeRulePattern,
  type CategoryOption,
  type CategorizationRule,
} from "../lib/categorization";

type RuleDraft = {
  pattern: string;
  transactionType: "income" | "expense";
  categoryId: string;
};

const RULE_GONE = "Esta regra não existe mais. Ela pode ter sido excluída por outra pessoa.";

type Change = (rules: CategorizationRule[]) => CategorizationRule[];

type Props = {
  open: boolean;
  /** All of them: a rule keeps the name of a category that was deactivated. */
  categories: CategoryOption[];
  rules: CategorizationRule[];
  /** Why they could not be read, if that is so. */
  readError: string;
  onRetry: () => void;
  canManage: boolean;
  initialDraft?: RuleDraft | null;
  onClose: () => void;
  /** Something was saved: shows it in the list at once and reads the list again. Answers whether it could be read. */
  onChanged: (change: Change) => Promise<boolean>;
  /** Said out of the window, which closed in the meantime. */
  onNotice: (message: string) => void;
};

const modeLabels: Record<CategorizationRule["match_mode"], string> = {
  contains: "Contém",
  starts_with: "Começa com",
  exact: "É exatamente",
};

export function CategorizationRulesDialog({
  open,
  categories,
  rules,
  readError,
  onRetry,
  canManage,
  initialDraft,
  onClose,
  onChanged,
  onNotice,
}: Props) {
  const { activeCompany } = useCompany();
  const [editingId, setEditingId] = useState<string | null>(null);
  // The rule open by the time an answer arrives, which may not be the one that was open when it was asked for.
  const openRuleId = useRef(editingId);
  openRuleId.current = editingId;
  const [pendingDelete, setPendingDelete] = useState<CategorizationRule | null>(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  /** Rules being paused or reactivated: the window waits for their answers. */
  const [toggling, setToggling] = useState(0);
  const [error, setError] = useState("");
  const shown = useRef(open);
  shown.current = open;
  /** Closed, the window has nowhere to say it. */
  const say = (message: string) => (shown.current ? setError : onNotice)(message);
  const creating = useCreateOnce(() => onChanged((current) => current), say);

  const [form, setForm] = useState({
    pattern: "",
    match_mode: "contains" as CategorizationRule["match_mode"],
    transaction_type: "expense" as "income" | "expense",
    category_id: "",
  });

  const savedCategoryId = rules.find((rule) => rule.id === editingId)?.category_id;
  const availableCategories = useMemo(
    () =>
      categories.filter(
        (category) =>
          // The saved one stays, even deactivated since then: the form shows what is saved.
          (category.active !== false || category.id === savedCategoryId) &&
          (category.type === form.transaction_type || category.type === "both"),
      ),
    [categories, form.transaction_type, savedCategoryId],
  );
  const categoryId = availableCategories.some((category) => category.id === form.category_id) ? form.category_id : "";

  useEffect(() => {
    creating.restart();
    if (!open) return;

    const nextType = initialDraft?.transactionType ?? "expense";
    const compatible = categories.filter(
      (category) =>
        category.active !== false &&
        (category.type === nextType || category.type === "both"),
    );

    setEditingId(null);
    setError("");
    setForm({
      pattern: initialDraft?.pattern ?? "",
      match_mode: "contains",
      transaction_type: nextType,
      category_id:
        initialDraft?.categoryId &&
        compatible.some((category) => category.id === initialDraft.categoryId)
          ? initialDraft.categoryId
          : compatible[0]?.id ?? "",
    });
    // Not when the categories are read again, which follows every change in the list: it would undo what is being typed.
  }, [open, initialDraft]);

  // They may only arrive with the window already open: the suggestion comes then, and what is being typed stays.
  useEffect(() => {
    const suggested = availableCategories.find((category) => category.id === initialDraft?.categoryId) ?? availableCategories[0];
    if (suggested) setForm((current) => (current.category_id ? current : { ...current, category_id: suggested.id }));
  }, [categories]);

  function resetForm() {
    const firstExpense = categories.find(
      (category) =>
        category.active !== false &&
        (category.type === "expense" || category.type === "both"),
    );

    creating.restart();
    setEditingId(null);
    setError("");
    clearRefused(patternField.current?.form);
    setForm({
      pattern: "",
      match_mode: "contains",
      transaction_type: "expense",
      category_id: firstExpense?.id ?? "",
    });
  }

  const patternField = useRef<HTMLInputElement>(null);

  function editRule(rule: CategorizationRule) {
    setEditingId(rule.id);
    setError("");
    setForm({
      pattern: rule.pattern,
      match_mode: rule.match_mode,
      transaction_type: rule.transaction_type,
      category_id: rule.category_id,
    });
    // The form is at the top of the window, out of sight from the end of a long list.
    patternField.current?.focus({ preventScroll: true });
    patternField.current?.closest(".dialog-body")?.scrollTo({ top: 0 });
    dropSecondEnter();
  }

  async function showChange(change: Change) {
    if (!(await onChanged(change))) setError(SAVED_UNREAD);
  }

  /** Why a change that the database accepted has changed no rule, or "" when it did change one. */
  const unsaved = async (changed: { id: string }[] | null, ruleId: string) =>
    changed?.length === 0 ? whyUnsaved(activeCompany!.id, "bank_categorization_rules", ruleId, RULE_GONE) : "";

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany || !canManage || saving) return;

    const pattern = form.pattern.trim();

    if (!isSafeRulePattern(pattern)) {
      setError(
        "Use uma palavra ou expressão específica, como “enel”, “uber” ou “claro internet”. Evite termos genéricos como “pagamento”.",
      );
      return;
    }

    if (!categoryId) {
      setError("Selecione uma categoria para esta regra.");
      return;
    }

    setSaving(true);
    setError("");

    const payload = {
      pattern,
      match_mode: form.match_mode,
      transaction_type: form.transaction_type,
      category_id: categoryId,
      updated_at: new Date().toISOString(),
    };

    const made = editingId
      ? null
      : await creating.create("bank_categorization_rules", { company_id: activeCompany.id, ...payload, priority: 100, active: true });
    const edited = editingId
      ? await supabase
          .from("bank_categorization_rules")
          .update(payload)
          .eq("id", editingId)
          .eq("company_id", activeCompany.id)
          .select("id")
      : null;
    const unchanged = edited && editingId ? await unsaved(edited.data, editingId) : "";
    const mutationError =
      made && !made.saved
        ? { message: made.refused, code: made.unsure || made.code === "42501" ? "said" : made.code }
        : edited?.error ?? (unchanged ? { message: unchanged, code: "said" } : null);

    if (mutationError) {
      setError(
        mutationError.code === "23505"
          ? "Já existe uma regra com este padrão, tipo e forma de comparação."
          : mutationError.code === "said"
            ? mutationError.message
            : describeError(mutationError.message, "Não foi possível salvar esta regra."),
      );
      setSaving(false);
      // It may be missing from the list, created since that was read, or be there after it was deleted.
      if ((made && mutationError.code === "23505") || unchanged) await onChanged((current) => current);
      return;
    }

    setSaving(false);
    if (openRuleId.current === editingId) resetForm();
    await showChange((current) => current.map((row) => (row.id === editingId ? { ...row, ...payload } : row)));
    if (made?.saved && made.as === "other") say(ALREADY_SAVED);
  }

  async function toggleRule(rule: CategorizationRule) {
    if (!supabase || !activeCompany || !canManage) return;

    setToggling((count) => count + 1);
    setError("");

    const { data: updated, error: updateError } = await supabase
      .from("bank_categorization_rules")
      .update({
        active: !rule.active,
        updated_at: new Date().toISOString(),
      })
      .eq("id", rule.id)
      .eq("company_id", activeCompany.id)
      .select("id");
    const unchanged = await unsaved(updated, rule.id);

    setToggling((count) => count - 1);
    if (updateError) {
      setError(describeError(updateError.message, "Não foi possível atualizar esta regra."));
      return;
    }
    if (unchanged) {
      setError(unchanged);
      await onChanged((current) => current);
      return;
    }

    await showChange((current) => current.map((row) => (row.id === rule.id ? { ...row, active: !rule.active } : row)));
  }

  async function confirmDelete() {
    if (
      !supabase ||
      !activeCompany ||
      !canManage ||
      !pendingDelete ||
      deleting
    ) {
      return;
    }

    const rule = pendingDelete;
    setDeleting(true);
    setError("");

    const { data: deleted, error: deleteError } = await supabase
      .from("bank_categorization_rules")
      .delete()
      .eq("id", rule.id)
      .eq("company_id", activeCompany.id)
      .select("id");
    const kept = await unsaved(deleted, rule.id);

    // Already deleted by someone else, it is as this person wants it.
    if (deleteError || (kept && kept !== RULE_GONE)) {
      setError(deleteError ? describeError(deleteError.message, "Não foi possível excluir esta regra.") : kept);
      setDeleting(false);
      setPendingDelete(null);
      return;
    }

    if (openRuleId.current === rule.id) resetForm();
    setDeleting(false);
    setPendingDelete(null);
    await showChange((current) => current.filter((row) => row.id !== rule.id));
  }

  const categoryMap = new Map(
    categories.map(({ id, name, active }) => [id, active === false ? `${name} · inativa` : name]),
  );
  // By age, not by the last change: pausing a rule would send it to the top, and move the others from under the pointer.
  const listed = [...rules].sort(
    (a, b) =>
      b.priority - a.priority ||
      (b.created_at ?? "").localeCompare(a.created_at ?? "") ||
      a.id.localeCompare(b.id),
  );

  return (
    <>
      <Dialog
        open={open}
        size="lg"
        title="Regras de categorização"
        description="Diga ao Valora qual categoria sugerir quando uma palavra aparecer no extrato."
        busy={saving || deleting || toggling > 0}
        closeOnBackdrop={!form.pattern.trim() && !editingId}
        onClose={onClose}
      >
        {error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

        <form className="categorization-rule-form dialog-section" onSubmit={submit}>
          <div className="dialog-section-heading">
            <div>
              <h3>{editingId ? "Editar regra" : "Nova regra"}</h3>
              <p>Regras valem mais que as sugestões aprendidas pelo histórico.</p>
            </div>
            {editingId && (
              <button type="button" className="text-button" onClick={resetForm}>
                Cancelar edição
              </button>
            )}
          </div>

          <div className="categorization-rule-grid form-grid">
            <label className="col-3">
              Quando a descrição
              <select
                value={form.match_mode}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    match_mode: event.target
                      .value as CategorizationRule["match_mode"],
                  }))
                }
                disabled={!canManage || saving}
              >
                <option value="contains">Contém</option>
                <option value="starts_with">Começa com</option>
                <option value="exact">É exatamente</option>
              </select>
            </label>

            <label className="col-9">
              Padrão da descrição
              <input
                ref={patternField}
                value={form.pattern}
                data-autofocus
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    pattern: event.target.value,
                  }))
                }
                placeholder="Ex.: enel, uber, claro internet"
                maxLength={180}
                required
                readOnly={saving}
                disabled={!canManage}
              />
              <small>
                Prefira o nome do estabelecimento ou uma expressão que não muda.
              </small>
            </label>

            <label className="col-3">
              Tipo
              <select
                value={form.transaction_type}
                onChange={(event) => {
                  const transactionType = event.target.value as
                    | "income"
                    | "expense";
                  const compatible = categories.filter(
                    (category) =>
                      category.active !== false &&
                      (category.type === transactionType ||
                        category.type === "both"),
                  );

                  setForm((current) => ({
                    ...current,
                    transaction_type: transactionType,
                    category_id: compatible.some(
                      (category) => category.id === current.category_id,
                    )
                      ? current.category_id
                      : compatible[0]?.id ?? "",
                  }));
                }}
                disabled={!canManage || saving}
              >
                <option value="expense">Despesa</option>
                <option value="income">Receita</option>
              </select>
            </label>

            <label className="col-9">
              Sugerir a categoria
              <select
                value={categoryId}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    category_id: event.target.value,
                  }))
                }
                disabled={!canManage || saving}
                required
              >
                <option value="">Selecione</option>
                {availableCategories.map((category) => (
                  <option key={category.id} value={category.id}>
                    {category.name}{category.active === false ? " · inativa" : ""}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="categorization-rule-form-actions form-actions">
            <span className="form-note">
              {canManage
                ? "A regra vale para as próximas sugestões desta empresa."
                : "Seu perfil pode consultar, mas não alterar regras."}
            </span>
            <button
              type="submit"
              className="primary"
              disabled={!canManage || saving}
              aria-busy={saving || undefined}
            >
              {saving
                ? "Salvando…"
                : editingId
                  ? "Salvar alterações"
                  : "Criar regra"}
            </button>
          </div>
        </form>

        <section className="dialog-section" aria-labelledby="categorization-list-title">
          <div className="dialog-section-heading">
            <h3 id="categorization-list-title">Regras cadastradas</h3>
            {rules.length > 0 && <span>{plural(rules.length, "regra", "regras")}</span>}
          </div>

          {readError && (rules.length === 0 || categories.length === 0) ? (
            <LoadErrorState title="Não foi possível carregar as regras" message={readError} onRetry={onRetry} />
          ) : rules.length === 0 ? (
            <div className="categorization-rules-empty empty-inline">
              <span>
                Nenhuma regra ainda. Crie uma acima ou parta de uma sugestão na conciliação.
              </span>
            </div>
          ) : (
            <div className="table-scroll dialog-table">
              <table>
                <thead>
                  <tr>
                    <th>Padrão</th>
                    <th>Tipo</th>
                    <th>Categoria</th>
                    <th>Situação</th>
                    <th><span className="visually-hidden">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  {listed.map((rule) => (
                    <tr key={rule.id} className={rule.active ? undefined : "is-muted"}>
                      <td>
                        <strong>{rule.pattern}</strong>
                        <span className="cell-subtitle">{modeLabels[rule.match_mode]}</span>
                      </td>
                      <td><Flow type={rule.transaction_type} /></td>
                      <td>{categoryMap.get(rule.category_id) ?? "Categoria removida"}</td>
                      <td>
                        <Badge tone={rule.active ? "success" : "neutral"}>
                          {rule.active ? "Ativa" : "Pausada"}
                        </Badge>
                      </td>
                      <td>
                        <RowActions>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => editRule(rule)}
                            disabled={!canManage}
                          >
                            Editar
                          </button>
                          <RowMenu
                            name={`${rule.pattern}, ${modeLabels[rule.match_mode]}, ${rule.transaction_type === "income" ? "Receita" : "Despesa"}`}
                            disabled={!canManage}
                            items={[
                              { label: rule.active ? "Pausar" : "Reativar", onSelect: () => toggleRule(rule) },
                              { label: "Excluir", onSelect: () => setPendingDelete(rule), danger: true },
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
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir regra?"
        description={
          pendingDelete
            ? `A regra “${pendingDelete.pattern}” deixará de sugerir categorias.`
            : ""
        }
        warning="As categorias já aplicadas aos lançamentos serão preservadas."
        confirmLabel="Excluir regra"
        busy={deleting}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
