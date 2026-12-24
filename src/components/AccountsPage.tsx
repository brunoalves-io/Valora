// TSX · AccountsPage.tsx · where the money is: accounts, cash boxes and their balance · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { AccountStatementView } from "./AccountStatementView";
import {
  Badge,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type AccountKind = "cash" | "checking" | "savings" | "wallet" | "other";
type Account = {
  id: string;
  name: string;
  kind: AccountKind;
  opening_balance: number | string;
  active: boolean;
};
type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: "income" | "expense";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
};


const kindLabels: Record<AccountKind, string> = {
  cash: "Caixa",
  checking: "Conta corrente",
  savings: "Poupança",
  wallet: "Carteira",
  other: "Outra",
};

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (!clean) return 0;
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

export function AccountsPage() {
  const { activeCompany } = useCompany();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Account | null>(null);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [form, setForm] = useState({
    name: "",
    kind: "checking" as AccountKind,
    opening_balance: "0,00",
  });

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);

  async function load() {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    setLoading(true);
    setError("");

    const [accountResult, txResult] = await Promise.all([
      supabase
        .from("financial_accounts")
        .select("id, name, kind, opening_balance, active")
        .eq("company_id", activeCompany.id)
        .order("active", { ascending: false })
        .order("name"),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, description, amount, type, due_date, paid_at, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .eq("status", "paid")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    if (accountResult.error || txResult.error) {
      setError(accountResult.error?.message || txResult.error?.message || "Erro ao carregar contas.");
    } else {
      setAccounts((accountResult.data ?? []) as Account[]);
      setTransactions(txResult.data);
    }
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  const balances = useMemo(() => {
    const result = new Map<string, number>();
    for (const account of accounts) result.set(account.id, Number(account.opening_balance ?? 0));
    for (const tx of transactions) {
      if (!tx.account_id) continue;
      const current = result.get(tx.account_id) ?? 0;
      const amount = Number(tx.amount);
      result.set(tx.account_id, current + (tx.type === "income" ? amount : -amount));
    }
    return result;
  }, [accounts, transactions]);

  const totalBalance = accounts
    .filter((account) => account.active)
    .reduce((sum, account) => sum + (balances.get(account.id) ?? 0), 0);

  const selectedAccount = selectedAccountId
    ? accounts.find((account) => account.id === selectedAccountId) ?? null
    : null;

  function resetForm() {
    setForm({ name: "", kind: "checking", opening_balance: "0,00" });
    setEditingId(null);
    setShowForm(false);
    setError("");
  }

  function openNewAccount() {
    setEditingId(null);
    setForm({ name: "", kind: "checking", opening_balance: "0,00" });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function editAccount(account: Account) {
    setEditingId(account.id);
    setForm({
      name: account.name,
      kind: account.kind,
      opening_balance: String(account.opening_balance).replace(".", ","),
    });
    setError("");
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    if (!form.name.trim()) {
      setError("Informe um nome para a conta ou caixa.");
      return;
    }

    const openingBalance = parseMoney(form.opening_balance);
    if (!Number.isFinite(openingBalance)) {
      setError("Informe um saldo inicial válido.");
      return;
    }

    setSaving(true);
    setError("");

    const mutation = editingId
      ? supabase
          .from("financial_accounts")
          .update({
            name: form.name.trim(),
            kind: form.kind,
            opening_balance: openingBalance,
          })
          .eq("id", editingId)
          .eq("company_id", activeCompany.id)
      : supabase.from("financial_accounts").insert({
          company_id: activeCompany.id,
          name: form.name.trim(),
          kind: form.kind,
          opening_balance: openingBalance,
        });

    const { error: mutationError } = await mutation;

    if (mutationError) {
      setError(
        editingId
          ? "Não foi possível atualizar esta conta ou caixa."
          : mutationError.message,
      );
      setSaving(false);
      return;
    }

    setSaving(false);
    resetForm();
    await load();
  }

  function requestDeleteAccount(account: Account) {
    if (deletingId) return;
    setPendingDelete(account);
  }

  async function confirmDeleteAccount() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const account = pendingDelete;
    setDeletingId(account.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("financial_accounts")
      .delete()
      .eq("id", account.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "esta conta ou caixa"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setDeletingId(null);
    setPendingDelete(null);
    await load();
  }

  async function toggleActive(account: Account) {
    if (!supabase) return;
    const { error: updateError } = await supabase
      .from("financial_accounts")
      .update({ active: !account.active })
      .eq("id", account.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }
    await load();
  }

  if (selectedAccount) {
    return (
      <AccountStatementView
        account={selectedAccount}
        transactions={transactions}
        currentBalance={balances.get(selectedAccount.id) ?? Number(selectedAccount.opening_balance ?? 0)}
        onBack={() => setSelectedAccountId(null)}
      />
    );
  }

  const loadFailed = Boolean(error) && !loading && !showForm && accounts.length === 0;
  const activeAccounts = accounts.filter((account) => account.active).length;

  return (
    <>
      <PageHeader
        title="Contas e caixas"
        description="Organize onde o dinheiro da empresa entra, sai e permanece."
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetForm();
              else openNewAccount();
            }}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova conta</>}
          </button>
        }
      />

      {!loading && accounts.length > 0 && (
        <MetricStrip label="Saldo das contas">
          <Metric
            label="Saldo consolidado das contas ativas"
            value={money.format(totalBalance)}
            tone={totalBalance < 0 ? "negative" : "neutral"}
            note="Saldo inicial + movimentações pagas e recebidas"
          />
          <Metric
            label="Contas ativas"
            value={activeAccounts}
            note={accounts.length > activeAccounts ? `${accounts.length - activeAccounts} fora do saldo consolidado` : "Todas entram no saldo consolidado"}
          />
        </MetricStrip>
      )}

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar conta ou caixa" : "Nova conta ou caixa"}</h2>
              <p>
                {editingId
                  ? "Atualize os dados da conta sem alterar os lançamentos vinculados."
                  : "Cadastre a conta aqui. A conexão com o banco é feita em Conexões bancárias."}
              </p>
            </div>
            <div className="form-grid">
              <label className="col-5">
                Nome
                <input value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Ex.: Banco principal" required />
              </label>
              <label className="col-4">
                Tipo
                <select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as AccountKind })}>
                  {Object.entries(kindLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
              </label>
              <label className="col-3">
                Saldo inicial
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input value={form.opening_balance} onChange={(event) => setForm({ ...form, opening_balance: event.target.value })} inputMode="decimal" />
                </span>
              </label>
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm}>Cancelar</button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Salvando..." : editingId ? "Salvar alterações" : "Salvar conta"}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando contas" rows={4} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar as contas" message={error} onRetry={() => void load()} />
        ) : accounts.length === 0 ? (
          <EmptyState
            icon="wallet"
            title="Nenhuma conta ou caixa ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewAccount}>Cadastrar primeira conta</button>
            )}
          >
            Contas e caixas dizem quanto dinheiro existe e onde ele está. Sem elas, o saldo não aparece no Início nem nos relatórios.
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th>Conta</th><th>Situação</th><th className="num">Saldo inicial</th><th className="num">Saldo atual</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => {
                  const balance = balances.get(account.id) ?? 0;
                  return (
                    <tr className={account.active ? "account-card" : "account-card is-muted"} key={account.id}>
                      <td className="cell-wide">
                        <strong>{account.name}</strong>
                        <span className="cell-subtitle">{kindLabels[account.kind]}</span>
                      </td>
                      <td><Badge tone={account.active ? "success" : "neutral"}>{account.active ? "Ativa" : "Inativa"}</Badge></td>
                      <td className="num cell-muted">{money.format(Number(account.opening_balance))}</td>
                      <td className={balance < 0 ? "amount negative-value" : "amount"}>{money.format(balance)}</td>
                      <td>
                        <div className="record-actions">
                          <button
                            type="button"
                            className="table-action read-action"
                            onClick={() => setSelectedAccountId(account.id)}
                          >
                            Extrato
                          </button>
                          <button type="button" className="table-action" onClick={() => editAccount(account)}>
                            Editar
                          </button>
                          <button type="button" className="table-action" onClick={() => void toggleActive(account)}>
                            {account.active ? "Desativar" : "Reativar"}
                          </button>
                          <button
                            type="button"
                            className="table-action danger"
                            onClick={() => requestDeleteAccount(account)}
                            disabled={deletingId === account.id}
                          >
                            {deletingId === account.id ? "Excluindo..." : "Excluir"}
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
        title="Excluir conta ou caixa?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.name}”.` : ""}
        warning="Os lançamentos vinculados serão preservados, mas ficarão sem conta associada."
        confirmLabel="Excluir conta"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteAccount()}
      />
    </>
  );
}
