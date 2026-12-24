// TSX · CostCentersPage.tsx · areas and projects that split the result · React
import { useEffect, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { Badge, EmptyState, LoadErrorState, LoadingState, Notice, PageHeader } from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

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
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<CostCenter | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState({ name: "", description: "" });

  async function load() {
    if (!supabase || !activeCompany) return;
    setLoading(true);
    setError("");

    const { data, error: queryError } = await supabase
      .from("cost_centers")
      .select("id, name, description, active")
      .eq("company_id", activeCompany.id)
      .order("active", { ascending: false })
      .order("name");

    if (queryError) setError(queryError.message);
    else setItems((data ?? []) as CostCenter[]);

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  function resetForm() {
    setForm({ name: "", description: "" });
    setEditingId(null);
    setShowForm(false);
    setError("");
  }

  function openNewCostCenter() {
    setEditingId(null);
    setForm({ name: "", description: "" });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function editCostCenter(item: CostCenter) {
    setEditingId(item.id);
    setForm({
      name: item.name,
      description: item.description ?? "",
    });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    setSaving(true);
    setError("");

    const mutation = editingId
      ? supabase
          .from("cost_centers")
          .update({
            name: form.name.trim(),
            description: form.description.trim() || null,
            updated_at: new Date().toISOString(),
          })
          .eq("id", editingId)
          .eq("company_id", activeCompany.id)
      : supabase.from("cost_centers").insert({
          company_id: activeCompany.id,
          name: form.name.trim(),
          description: form.description.trim() || null,
        });

    const { error: mutationError } = await mutation;

    if (mutationError) {
      setError(
        editingId
          ? "Não foi possível atualizar este centro de custo."
          : mutationError.message,
      );
      setSaving(false);
      return;
    }

    setSaving(false);
    resetForm();
    await load();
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

    setDeletingId(null);
    setPendingDelete(null);
    await load();
  }

  async function toggleActive(item: CostCenter) {
    if (!supabase) return;

    const { error: updateError } = await supabase
      .from("cost_centers")
      .update({ active: !item.active, updated_at: new Date().toISOString() })
      .eq("id", item.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    await load();
  }

  const loadFailed = Boolean(error) && !loading && !showForm && items.length === 0;

  return (
    <>
      <PageHeader
        title="Centros de custo"
        description="Separe gastos e resultados por área, obra, empreendimento ou projeto."
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewCostCenter();
            }}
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
              <p>
                {editingId
                  ? "Atualize o nome ou a descrição deste centro de custo."
                  : "Ex.: Administrativo, Marketing ou Loteamento A."}
              </p>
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
          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando..." : editingId ? "Salvar alterações" : "Salvar centro"}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando centros de custo" rows={4} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar os centros de custo" message={error} onRetry={() => void load()} />
        ) : items.length === 0 ? (
          <EmptyState
            icon="pie"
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
                      <div className="record-actions">
                        <button type="button" className="table-action" onClick={() => editCostCenter(item)}>
                          Editar
                        </button>
                        <button type="button" className="table-action" onClick={() => void toggleActive(item)}>
                          {item.active ? "Desativar" : "Reativar"}
                        </button>
                        <button
                          type="button"
                          className="table-action danger"
                          onClick={() => requestDeleteCostCenter(item)}
                          disabled={deletingId === item.id}
                        >
                          {deletingId === item.id ? "Excluindo..." : "Excluir"}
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
        title="Excluir centro de custo?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.name}”.` : ""}
        warning="Os lançamentos existentes serão preservados, mas ficarão sem este centro de custo."
        confirmLabel="Excluir centro de custo"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteCostCenter()}
      />
    </>
  );
}
