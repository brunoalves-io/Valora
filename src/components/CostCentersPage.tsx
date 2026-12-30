// TSX · CostCentersPage.tsx · areas and projects that split the result · React
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  Badge,
  describeError,
  EmptyState,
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
import { activeFirst } from "../lib/listOrder";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";
import { whyUnsaved } from "../lib/recordUses";

type CostCenter = {
  id: string;
  name: string;
  description: string | null;
  active: boolean;
};

export function CostCentersPage() {
  const { activeCompany } = useCompany();
  const [items, setItems] = useState<CostCenter[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  useFormFocus(showForm && (editingId ?? "new"));
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CostCenter | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const creating = useCreateOnce(() => load({ quiet: true }), setError);
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  const [form, setForm] = useState({ name: "", description: "" });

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
      .from("cost_centers")
      .select("id, name, description, active")
      .eq("company_id", activeCompany.id)
      .order("active", { ascending: false })
      .order("name");
    if (read !== latestRead.current) return;

    if (queryError) setError(saved ? SAVED_UNREAD : queryError.message);
    else setItems((data ?? []) as CostCenter[]);

    setLoaded(!queryError);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  function resetForm() {
    creating.restart();
    setForm({ name: "", description: "" });
    setEditingId(null);
    setShowForm(false);
    setError("");
    setFormError("");
  }

  function openNewCostCenter() {
    setEditingId(null);
    setForm({ name: "", description: "" });
    setError("");
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  function editCostCenter(item: CostCenter) {
    setEditingId(item.id);
    setForm({
      name: item.name,
      description: item.description ?? "",
    });
    setError("");
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    setSaving(true);
    setFormError("");

    const payload = { name: form.name.trim(), description: form.description.trim() || null };
    if (!editingId) {
      const made = await creating.create("cost_centers", { company_id: activeCompany.id, ...payload });
      setSaving(false);
      if (!made.saved) return setFormError(made.code === "23505" ? "Já existe um centro de custo com este nome." : made.refused);
      resetForm();
      // It is not in the list yet: on the screen, it would seem not to have been saved.
      await load({ saved: true });
      if (made.as === "other") setError(ALREADY_SAVED);
      return;
    }

    const { data: updated, error: mutationError } = await supabase
      .from("cost_centers")
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq("id", editingId)
      .eq("company_id", activeCompany.id)
      .select("id");

    if (updated?.length === 0) {
      setFormError(await whyUnsaved(activeCompany.id, "cost_centers", editingId));
      setSaving(false);
      await load({ quiet: true });
      return;
    }

    if (mutationError) {
      setFormError(describeError(mutationError.message, "Não foi possível atualizar este centro de custo."));
      setSaving(false);
      return;
    }

    // The row has it before the list is read again: opened from there meanwhile, the form would bring the old data back.
    setItems((current) => activeFirst(current.map((row) => (row.id === editingId ? { ...row, ...payload } : row))));
    setSaving(false);
    resetForm();
    await load({ quiet: true, saved: true });
  }

  function requestDeleteCostCenter(item: CostCenter) {
    if (deletingId) return;
    setPendingDelete(item);
  }

  async function confirmDeleteCostCenter() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const item = pendingDelete;
    setDeletingId(item.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("cost_centers")
      .delete()
      .eq("id", item.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "este centro de custo"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setItems((current) => current.filter((row) => row.id !== item.id));
    setDeletingId(null);
    setPendingDelete(null);
    if (editingId === item.id) resetForm();
    await load({ quiet: true, saved: true });
  }

  async function toggleActive(item: CostCenter) {
    if (!supabase) return;
    setError("");

    const { error: updateError } = await supabase
      .from("cost_centers")
      .update({ active: !item.active, updated_at: new Date().toISOString() })
      .eq("id", item.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setItems((current) =>
      activeFirst(current.map((row) => (row.id === item.id ? { ...row, active: !item.active } : row))),
    );
    await load({ quiet: true, saved: true });
  }

  const loadFailed = !loaded && !loading && items.length === 0;

  return (
    <>
      <PageHeader
        title="Centros de custo"
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewCostCenter();
            }}
            disabled={saving}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Novo centro</>}
          </button>
        }
      />

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar centro de custo" : "Novo centro de custo"}</h2>
              {!editingId && <p>Ex.: Administrativo, Marketing ou Loteamento A.</p>}
            </div>
            <div className="form-grid">
              <label className="col-5">
                Nome
                <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Ex.: Administrativo" required />
              </label>
              <label className="col-7">
                Descrição
                <input value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Opcional" />
              </label>
            </div>
          </div>
          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm} disabled={saving}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando…" : editingId ? "Salvar alterações" : "Salvar centro"}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando centros de custo" rows={4} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar os centros de custo" message={error} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <EmptyState
            title="Nenhum centro de custo ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewCostCenter}>Criar primeiro centro</button>
            )}
          >
            Centros de custo mostram quanto cada área, obra ou projeto gasta e rende dentro da empresa.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Centro de custo</th><th>Situação</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr className={item.active ? "management-card" : "management-card is-muted"} key={item.id}>
                    <td className="cell-wide">
                      <strong>{item.name}</strong>
                      <span className="cell-subtitle">{item.description || "Sem descrição"}</span>
                    </td>
                    <td><Badge tone={item.active ? "success" : "neutral"}>{item.active ? "Ativo" : "Inativo"}</Badge></td>
                    <td>
                      <RowActions>
                        <button type="button" className="table-action" onClick={() => editCostCenter(item)} disabled={saving}>
                          Editar
                        </button>
                        <RowMenu
                          name={item.name}
                          items={[
                            { label: item.active ? "Desativar" : "Reativar", onSelect: () => toggleActive(item) },
                            { label: "Excluir", onSelect: () => requestDeleteCostCenter(item), danger: true },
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
        title="Excluir centro de custo?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.name}”.` : ""}
        warning="Os lançamentos e as recorrências dele serão preservados, mas ficarão sem este centro de custo. Os orçamentos dele no Planejamento serão excluídos."
        confirmLabel="Excluir centro de custo"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteCostCenter()}
      />
    </>
  );
}
