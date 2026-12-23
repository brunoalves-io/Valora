// TSX · CategorizationRulesDialog.tsx · rules that name the category of bank movements · React
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { Badge, Dialog, Flow, Notice, plural } from "./ui";
import { useCompany } from "../contexts/CompanyContext";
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

type Props = {
  open: boolean;
  categories: CategoryOption[];
  rules: CategorizationRule[];
  canManage: boolean;
  initialDraft?: RuleDraft | null;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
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
  canManage,
  initialDraft,
  onClose,
  onChanged,
}: Props) {
  const { activeCompany } = useCompany();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CategorizationRule | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyRuleId, setBusyRuleId] = useState("");
  const [error, setError] = useState("");

  const [form, setForm] = useState({
    pattern: "",
    match_mode: "contains" as CategorizationRule["match_mode"],
    transaction_type: "expense" as "income" | "expense",
    category_id: "",
  });

  const availableCategories = useMemo(
    () =>
      categories.filter(
        (category) =>
          category.active !== false &&
          (category.type === form.transaction_type || category.type === "both"),
      ),
    [categories, form.transaction_type],
  );

  useEffect(() => {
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
  }, [open, initialDraft, categories]);

  function resetForm() {
    const firstExpense = categories.find(
      (category) =>
        category.active !== false &&
        (category.type === "expense" || category.type === "both"),
    );

    setEditingId(null);
    setError("");
    setForm({
      pattern: "",
      match_mode: "contains",
      transaction_type: "expense",
      category_id: firstExpense?.id ?? "",
    });
  }

  function editRule(rule: CategorizationRule) {
    setEditingId(rule.id);
    setError("");
    setForm({
      pattern: rule.pattern,
      match_mode: rule.match_mode,
      transaction_type: rule.transaction_type,
      category_id: rule.category_id,
    });
  }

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

    if (!form.category_id) {
      setError("Selecione uma categoria para esta regra.");
      return;
    }

    setSaving(true);
    setError("");

    const payload = {
      company_id: activeCompany.id,
      pattern,
      match_mode: form.match_mode,
      transaction_type: form.transaction_type,
      category_id: form.category_id,
      priority: 100,
      active: true,
      updated_at: new Date().toISOString(),
    };

    const mutation = editingId
      ? supabase
          .from("bank_categorization_rules")
          .update(payload)
          .eq("id", editingId)
          .eq("company_id", activeCompany.id)
      : supabase.from("bank_categorization_rules").insert(payload);

    const { error: mutationError } = await mutation;

    if (mutationError) {
      setError(
        mutationError.code === "23505"
          ? "Já existe uma regra com este padrão, tipo e forma de comparação."
          : "Não foi possível salvar esta regra.",
      );
      setSaving(false);
      return;
    }

    setSaving(false);
    resetForm();
    await onChanged();
  }

  async function toggleRule(rule: CategorizationRule) {
    if (!supabase || !activeCompany || !canManage || busyRuleId) return;

    setBusyRuleId(rule.id);
    setError("");

    const { error: updateError } = await supabase
      .from("bank_categorization_rules")
      .update({
        active: !rule.active,
        updated_at: new Date().toISOString(),
      })
      .eq("id", rule.id)
      .eq("company_id", activeCompany.id);

    if (updateError) {
      setError("Não foi possível atualizar esta regra.");
      setBusyRuleId("");
      return;
    }

    setBusyRuleId("");
    await onChanged();
  }

  async function confirmDelete() {
    if (
      !supabase ||
      !activeCompany ||
      !canManage ||
      !pendingDelete ||
      busyRuleId
    ) {
      return;
    }

    const rule = pendingDelete;
    setBusyRuleId(rule.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("bank_categorization_rules")
      .delete()
      .eq("id", rule.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError("Não foi possível excluir esta regra.");
      setBusyRuleId("");
      setPendingDelete(null);
      return;
    }

    if (editingId === rule.id) resetForm();
    setBusyRuleId("");
    setPendingDelete(null);
    await onChanged();
  }

  const categoryMap = new Map(categories.map((category) => [category.id, category.name]));

  return (
    <>
      <Dialog
        open={open}
        size="lg"
        title="Regras de categorização"
        description="Diga ao Valora qual categoria sugerir quando uma palavra aparecer no extrato."
        busy={saving || Boolean(busyRuleId)}
        closeOnBackdrop={!form.pattern.trim() && !editingId}
        onClose={onClose}
      >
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
                disabled={!canManage || saving}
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
                value={form.category_id}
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
                    {category.name}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {error && <Notice tone="error">{error}</Notice>}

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
                ? "Salvando..."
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

          {rules.length === 0 ? (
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
                  {rules.map((rule) => (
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
                        <div className="record-actions">
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => editRule(rule)}
                            disabled={!canManage || Boolean(busyRuleId)}
                          >
                            Editar
                          </button>
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => void toggleRule(rule)}
                            disabled={!canManage || Boolean(busyRuleId)}
                          >
                            {rule.active ? "Pausar" : "Ativar"}
                          </button>
                          <button
                            type="button"
                            className="table-action danger"
                            onClick={() => setPendingDelete(rule)}
                            disabled={!canManage || Boolean(busyRuleId)}
                          >
                            Excluir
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
        busy={Boolean(busyRuleId)}
        onCancel={() => {
          if (!busyRuleId) setPendingDelete(null);
        }}
        onConfirm={() => void confirmDelete()}
      />
    </>
  );
}
