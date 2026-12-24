// TSX · CardsPage.tsx · credit cards, purchases and statements · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import {
  Badge,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Meter,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  PanelHeader,
  plural,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { localDate } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type Card = {
  id: string;
  name: string;
  brand: string | null;
  last_four: string | null;
  credit_limit: number | string;
  closing_day: number;
  due_day: number;
  default_payment_account_id: string | null;
  active: boolean;
};

type CardTransaction = {
  id: string;
  description: string;
  amount: number | string;
  due_date: string;
  status: "pending" | "paid" | "cancelled";
  credit_card_id: string | null;
  installment_number: number | null;
  installment_total: number | null;
};

type Statement = {
  key: string;
  cardId: string;
  dueDate: string;
  total: number;
  items: CardTransaction[];
};

type Named = { id: string; name: string };
type Partner = { id: string; name: string; kind: "customer" | "supplier" | "both"; active: boolean };
type Category = { id: string; name: string; type: "income" | "expense" | "both"; active?: boolean };


function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (!clean) return 0;
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

export function CardsPage() {
  const { activeCompany } = useCompany();
  const [cards, setCards] = useState<Card[]>([]);
  const [transactions, setTransactions] = useState<CardTransaction[]>([]);
  const [accounts, setAccounts] = useState<Named[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [costCenters, setCostCenters] = useState<Named[]>([]);
  const [partners, setPartners] = useState<Partner[]>([]);
  const [showCardForm, setShowCardForm] = useState(false);
  const [showPurchaseForm, setShowPurchaseForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Card | null>(null);
  const [pendingPayment, setPendingPayment] = useState<Statement | null>(null);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");
  const [statementAccounts, setStatementAccounts] = useState<Record<string, string>>({});
  const [cardForm, setCardForm] = useState({
    name: "",
    brand: "",
    last_four: "",
    credit_limit: "",
    closing_day: "25",
    due_day: "5",
    default_payment_account_id: "",
  });
  const [purchaseForm, setPurchaseForm] = useState({
    card_id: "",
    description: "",
    total_amount: "",
    purchase_date: localDate(),
    installments: "1",
    category_id: "",
    cost_center_id: "",
    partner_id: "",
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

    const [cardResult, txResult, accountResult, categoryResult, costCenterResult, partnerResult] =
      await Promise.all([
        supabase
          .from("credit_cards")
          .select("id, name, brand, last_four, credit_limit, closing_day, due_day, default_payment_account_id, active")
          .eq("company_id", activeCompany.id)
          .order("active", { ascending: false })
          .order("name"),
        readRows<CardTransaction>((from, to) =>
          client
            .from("transactions")
            .select("id, description, amount, due_date, status, credit_card_id, installment_number, installment_total", { count: "exact" })
            .eq("company_id", companyId)
            .not("credit_card_id", "is", null)
            .neq("status", "cancelled")
            .order("due_date", { ascending: true })
            .order("created_at", { ascending: true })
            .order("id")
            .range(from, to),
        ),
        supabase
          .from("financial_accounts")
          .select("id, name")
          .eq("company_id", activeCompany.id)
          .eq("active", true)
          .order("name"),
        supabase
          .from("categories")
          .select("id, name, type, active")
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
    if (read !== latestRead.current) return;

    const firstError =
      cardResult.error ||
      txResult.error ||
      accountResult.error ||
      categoryResult.error ||
      costCenterResult.error ||
      partnerResult.error;

    if (firstError) {
      setError(firstError.message);
    } else {
      const loadedCards = (cardResult.data ?? []) as Card[];
      const loadedAccounts = (accountResult.data ?? []) as Named[];
      setCards(loadedCards);
      setTransactions(txResult.data);
      setAccounts(loadedAccounts);
      setCategories((categoryResult.data ?? []) as Category[]);
      setCostCenters((costCenterResult.data ?? []) as Named[]);
      setPartners(partnerResult.data);

      setPurchaseForm((current) => ({
        ...current,
        card_id: current.card_id || loadedCards.find((card) => card.active)?.id || "",
      }));
      setCardForm((current) => ({
        ...current,
        default_payment_account_id:
          current.default_payment_account_id || loadedAccounts[0]?.id || "",
      }));
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  const activeCards = cards.filter((card) => card.active);
  const expenseCategories = categories.filter(
    (category) => category.type === "expense" || category.type === "both",
  );
  const suppliers = partners.filter(
    (partner) =>
      partner.active && (partner.kind === "supplier" || partner.kind === "both"),
  );

  const openByCard = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of transactions) {
      if (!item.credit_card_id || item.status !== "pending") continue;
      map.set(
        item.credit_card_id,
        (map.get(item.credit_card_id) ?? 0) + Number(item.amount),
      );
    }
    return map;
  }, [transactions]);

  const statements = useMemo(() => {
    const map = new Map<string, Statement>();

    for (const item of transactions) {
      if (!item.credit_card_id || item.status !== "pending") continue;
      const key = item.credit_card_id + "|" + item.due_date;
      const current = map.get(key) ?? {
        key,
        cardId: item.credit_card_id,
        dueDate: item.due_date,
        total: 0,
        items: [],
      };
      current.total += Number(item.amount);
      current.items.push(item);
      map.set(key, current);
    }

    return Array.from(map.values()).sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  }, [transactions]);

  const cardNames = useMemo(
    () => new Map(cards.map((card) => [card.id, card.name])),
    [cards],
  );

  const cardMap = useMemo(
    () => new Map(cards.map((card) => [card.id, card])),
    [cards],
  );

  function resetCardForm() {
    setCardForm({
      name: "",
      brand: "",
      last_four: "",
      credit_limit: "",
      closing_day: "25",
      due_day: "5",
      default_payment_account_id: accounts[0]?.id ?? "",
    });
    setEditingCardId(null);
    setShowCardForm(false);
    setError("");
  }

  function openNewCard() {
    setEditingCardId(null);
    setCardForm({
      name: "",
      brand: "",
      last_four: "",
      credit_limit: "",
      closing_day: "25",
      due_day: "5",
      default_payment_account_id: accounts[0]?.id ?? "",
    });
    setShowPurchaseForm(false);
    setError("");
    setShowCardForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function editCard(card: Card) {
    setEditingCardId(card.id);
    setCardForm({
      name: card.name,
      brand: card.brand ?? "",
      last_four: card.last_four ?? "",
      credit_limit: String(card.credit_limit).replace(".", ","),
      closing_day: String(card.closing_day),
      due_day: String(card.due_day),
      default_payment_account_id: card.default_payment_account_id ?? "",
    });
    setShowPurchaseForm(false);
    setError("");
    setShowCardForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function createCard(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const limit = parseMoney(cardForm.credit_limit);
    const closingDay = Number(cardForm.closing_day);
    const dueDay = Number(cardForm.due_day);

    if (!Number.isFinite(limit) || limit < 0) {
      setError("Informe um limite válido.");
      return;
    }
    if (!Number.isInteger(closingDay) || closingDay < 1 || closingDay > 28) {
      setError("O fechamento deve estar entre os dias 1 e 28.");
      return;
    }
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
      setError("O vencimento deve estar entre os dias 1 e 28.");
      return;
    }
    if (cardForm.last_four && !/^\d{4}$/.test(cardForm.last_four)) {
      setError("Os últimos dígitos devem conter exatamente 4 números.");
      return;
    }

    setSaving(true);
    setError("");

    const payload = {
      name: cardForm.name.trim(),
      brand: cardForm.brand.trim() || null,
      last_four: cardForm.last_four || null,
      credit_limit: limit,
      closing_day: closingDay,
      due_day: dueDay,
      default_payment_account_id: cardForm.default_payment_account_id || null,
    };

    const mutation = editingCardId
      ? supabase
          .from("credit_cards")
          .update({ ...payload, updated_at: new Date().toISOString() })
          .eq("id", editingCardId)
          .eq("company_id", activeCompany.id)
      : supabase.from("credit_cards").insert({
          company_id: activeCompany.id,
          ...payload,
        });

    const { error: mutationError } = await mutation;

    if (mutationError) {
      setError(
        editingCardId ? "Não foi possível atualizar este cartão." : mutationError.message,
      );
      setSaving(false);
      return;
    }

    setSaving(false);
    resetCardForm();
    await load();
  }

  async function createPurchase(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const total = parseMoney(purchaseForm.total_amount);
    const installments = Number(purchaseForm.installments);

    if (!purchaseForm.card_id) {
      setError("Selecione um cartão.");
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setError("Informe um valor de compra válido.");
      return;
    }
    if (!Number.isInteger(installments) || installments < 1 || installments > 120) {
      setError("A quantidade de parcelas deve estar entre 1 e 120.");
      return;
    }

    setSaving(true);
    setError("");

    const { error: rpcError } = await supabase.rpc("create_card_purchase", {
      p_company_id: activeCompany.id,
      p_card_id: purchaseForm.card_id,
      p_description: purchaseForm.description.trim(),
      p_total_amount: total,
      p_purchase_date: purchaseForm.purchase_date,
      p_installments: installments,
      p_category_id: purchaseForm.category_id || null,
      p_cost_center_id: purchaseForm.cost_center_id || null,
      p_partner_id: purchaseForm.partner_id || null,
    });

    if (rpcError) {
      setError(rpcError.message);
      setSaving(false);
      return;
    }

    setPurchaseForm({
      card_id: activeCards[0]?.id ?? "",
      description: "",
      total_amount: "",
      purchase_date: localDate(),
      installments: "1",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setShowPurchaseForm(false);
    setSaving(false);
    await load();
  }

  /** The account a statement is paid from: the one picked on its row, the card's default, or the first one. */
  function paymentAccountId(cardId: string, dueDate: string) {
    return (
      statementAccounts[cardId + "|" + dueDate] ||
      cardMap.get(cardId)?.default_payment_account_id ||
      accounts[0]?.id ||
      ""
    );
  }

  async function payStatement(cardId: string, dueDate: string) {
    if (!supabase || paying) return;

    const accountId = paymentAccountId(cardId, dueDate);

    if (!accountId) {
      setError("Selecione uma conta para pagar a fatura.");
      return;
    }

    setPaying(true);
    setError("");

    const { error: rpcError } = await supabase.rpc("pay_card_statement", {
      p_card_id: cardId,
      p_due_date: dueDate,
      p_account_id: accountId,
    });

    setPaying(false);
    setPendingPayment(null);

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    await load();
  }

  function requestDeleteCard(card: Card) {
    if (deletingId) return;
    setPendingDelete(card);
  }

  async function confirmDeleteCard() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const card = pendingDelete;
    setDeletingId(card.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("credit_cards")
      .delete()
      .eq("id", card.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "este cartão"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setDeletingId(null);
    setPendingDelete(null);
    await load();
  }

  async function toggleCard(card: Card) {
    if (!supabase) return;

    const { error: updateError } = await supabase
      .from("credit_cards")
      .update({ active: !card.active, updated_at: new Date().toISOString() })
      .eq("id", card.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    await load();
  }

  const formOpen = showCardForm || showPurchaseForm;
  const loadFailed = Boolean(error) && !loading && !formOpen && cards.length === 0;
  const nextStatement = statements[0];
  const activeLimit = activeCards.reduce((sum, card) => sum + Number(card.credit_limit), 0);
  const activeAvailable = activeCards.reduce(
    (sum, card) => sum + Math.max(0, Number(card.credit_limit) - (openByCard.get(card.id) ?? 0)),
    0,
  );

  return (
    <>
      <PageHeader
        title="Cartões"
        description="Controle limites, compras parceladas, faturas e pagamentos."
        actions={
          <>
            <button
              type="button"
              className="ghost write-action"
              onClick={() => {
                if (showCardForm) resetCardForm();
                else openNewCard();
              }}
            >
              {showCardForm ? "Fechar cadastro" : <><span className="button-plus">+</span> Novo cartão</>}
            </button>
            <button
              type="button"
              className={showPurchaseForm ? "ghost write-action" : "primary"}
              onClick={() => {
                setShowPurchaseForm(!showPurchaseForm);
                if (!showPurchaseForm) window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              disabled={activeCards.length === 0}
              title={!loading && activeCards.length === 0 ? "Cadastre um cartão ativo para registrar compras" : undefined}
            >
              {showPurchaseForm ? "Fechar compra" : <><span className="button-plus">+</span> Nova compra</>}
            </button>
          </>
        }
      />

      {showPurchaseForm && (
        <form className="panel form-panel" onSubmit={createPurchase}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>Nova compra no cartão</h2>
              <p>O Valora distribui as parcelas nas próximas faturas automaticamente.</p>
            </div>
            <div className="form-grid">
              <label className="col-4">
                Cartão
                <select
                  value={purchaseForm.card_id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, card_id: event.target.value })
                  }
                  required
                >
                  <option value="" disabled>Selecione</option>
                  {activeCards.map((card) => (
                    <option key={card.id} value={card.id}>{card.name}</option>
                  ))}
                </select>
              </label>
              <label className="col-8">
                Descrição
                <input
                  value={purchaseForm.description}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, description: event.target.value })
                  }
                  placeholder="Ex.: Notebook para escritório"
                  required
                />
              </label>
              <label className="col-4">
                Valor total
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={purchaseForm.total_amount}
                    onChange={(event) =>
                      setPurchaseForm({ ...purchaseForm, total_amount: event.target.value })
                    }
                    placeholder="0,00"
                    inputMode="decimal"
                    required
                  />
                </span>
              </label>
              <label className="col-4">
                Data da compra
                <DateInput
                  value={purchaseForm.purchase_date}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, purchase_date: event.target.value })
                  }
                  required
                />
              </label>
              <label className="col-4">
                Parcelas
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={purchaseForm.installments}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, installments: event.target.value })
                  }
                  required
                />
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Classificação</h3>
              <p>Opcional. É o que separa o valor nos relatórios, orçamentos e na DRE.</p>
            </div>
            <div className="form-grid">
              <label className="col-4">
                Categoria
                <select
                  value={purchaseForm.category_id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, category_id: event.target.value })
                  }
                >
                  <option value="">Sem categoria</option>
                  {expenseCategories.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>
              <label className="col-4">
                Centro de custo
                <select
                  value={purchaseForm.cost_center_id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, cost_center_id: event.target.value })
                  }
                >
                  <option value="">Sem centro de custo</option>
                  {costCenters.map((center) => (
                    <option key={center.id} value={center.id}>{center.name}</option>
                  ))}
                </select>
              </label>
              <label className="col-4">
                Fornecedor
                <select
                  value={purchaseForm.partner_id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, partner_id: event.target.value })
                  }
                >
                  <option value="">Sem vínculo</option>
                  {suppliers.map((partner) => (
                    <option key={partner.id} value={partner.id}>{partner.name}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setShowPurchaseForm(false)}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Gerando..." : "Registrar compra"}
            </button>
          </div>
        </form>
      )}

      {showCardForm && (
        <form className="panel form-panel" onSubmit={createCard}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingCardId ? "Editar cartão" : "Novo cartão"}</h2>
              <p>
                {editingCardId
                  ? "Atualize os dados do cartão sem alterar as compras já registradas."
                  : "Cadastre os dados usados para montar as faturas automaticamente."}
              </p>
            </div>
            <div className="form-grid">
              <label className="col-5">
                Nome
                <input
                  value={cardForm.name}
                  onChange={(event) => setCardForm({ ...cardForm, name: event.target.value })}
                  placeholder="Ex.: Nubank PJ"
                  required
                />
              </label>
              <label className="col-4">
                Bandeira (opcional)
                <input
                  value={cardForm.brand}
                  onChange={(event) => setCardForm({ ...cardForm, brand: event.target.value })}
                  placeholder="Ex.: Mastercard"
                />
              </label>
              <label className="col-3">
                Últimos 4 dígitos
                <input
                  value={cardForm.last_four}
                  onChange={(event) =>
                    setCardForm({
                      ...cardForm,
                      last_four: event.target.value.replace(/\D/g, "").slice(0, 4),
                    })
                  }
                  placeholder="1234"
                  inputMode="numeric"
                />
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Limite e fatura</h3>
              <p>Compras depois do fechamento entram na fatura seguinte.</p>
            </div>
            <div className="form-grid">
              <label className="col-3">
                Limite
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={cardForm.credit_limit}
                    onChange={(event) => setCardForm({ ...cardForm, credit_limit: event.target.value })}
                    placeholder="0,00"
                    inputMode="decimal"
                    required
                  />
                </span>
              </label>
              <label className="col-3">
                Dia do fechamento
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={cardForm.closing_day}
                  onChange={(event) => setCardForm({ ...cardForm, closing_day: event.target.value })}
                  required
                />
              </label>
              <label className="col-3">
                Dia do vencimento
                <input
                  type="number"
                  min="1"
                  max="28"
                  value={cardForm.due_day}
                  onChange={(event) => setCardForm({ ...cardForm, due_day: event.target.value })}
                  required
                />
              </label>
              <label className="col-3">
                Conta para pagamento
                <select
                  value={cardForm.default_payment_account_id}
                  onChange={(event) =>
                    setCardForm({
                      ...cardForm,
                      default_payment_account_id: event.target.value,
                    })
                  }
                >
                  <option value="">Sem conta padrão</option>
                  {accounts.map((account) => (
                    <option key={account.id} value={account.id}>{account.name}</option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetCardForm}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving
                ? "Salvando..."
                : editingCardId
                  ? "Salvar alterações"
                  : "Salvar cartão"}
            </button>
          </div>
        </form>
      )}

      {!formOpen && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      {loading ? (
        <LoadingState label="Carregando cartões" shape="page" />
      ) : loadFailed ? (
        <section className="panel table-panel">
          <LoadErrorState title="Não foi possível carregar os cartões" message={error} onRetry={() => void load()} />
        </section>
      ) : cards.length === 0 ? (
        <section className="panel table-panel">
          <EmptyState
            icon="card"
            title="Nenhum cartão ainda"
            action={!showCardForm && (
              <button type="button" className="ghost write-action" onClick={openNewCard}>
                Cadastrar primeiro cartão
              </button>
            )}
          >
            Com o cartão cadastrado, cada compra entra na fatura certa e você vê limite, parcelas e vencimentos.
          </EmptyState>
        </section>
      ) : (
        <>
          <MetricStrip label="Resumo dos cartões">
            <Metric
              label="Faturas em aberto"
              value={money.format(statements.reduce((sum, statement) => sum + statement.total, 0))}
              note={plural(statements.length, "fatura", "faturas")}
            />
            <Metric
              label="Próxima fatura"
              value={nextStatement ? money.format(nextStatement.total) : "—"}
              note={
                nextStatement
                  ? `${cardNames.get(nextStatement.cardId) ?? "Cartão"}, vence em ${new Date(nextStatement.dueDate + "T12:00:00").toLocaleDateString("pt-BR")}`
                  : "Nenhuma fatura em aberto"
              }
            />
            <Metric
              label="Limite disponível"
              value={money.format(activeAvailable)}
              note={`de ${money.format(activeLimit)} em ${plural(activeCards.length, "cartão ativo", "cartões ativos")}`}
            />
          </MetricStrip>

          <section className="panel table-panel">
            <PanelHeader title="Limites" description="Quanto de cada cartão já está comprometido com parcelas em aberto." />
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Cartão</th>
                    <th>Uso do limite</th>
                    <th className="num">Em aberto</th>
                    <th className="num">Disponível</th>
                    <th>Fatura</th>
                    <th>Situação</th>
                    <th><span className="visually-hidden">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  {cards.map((card) => {
                    const open = openByCard.get(card.id) ?? 0;
                    const limit = Number(card.credit_limit);
                    const available = Math.max(0, limit - open);
                    const utilization = limit > 0 ? Math.min(100, (open / limit) * 100) : 0;
                    const reached = limit > 0 && open >= limit;

                    return (
                      <tr key={card.id} className={card.active ? undefined : "is-muted"}>
                        <td>
                          <strong>{card.name}</strong>
                          <small className="cell-subtitle">{card.brand || "Cartão"} •••• {card.last_four || "••••"}</small>
                        </td>
                        <td className="cell-meter">
                          <Meter
                            label={`Uso do limite de ${card.name}`}
                            value={utilization}
                            tone={reached ? "danger" : "neutral"}
                          />
                          <small className="cell-subtitle">
                            {reached ? "Limite atingido" : `${Math.round(utilization)}%`} de {money.format(limit)}
                          </small>
                        </td>
                        <td className="amount">{money.format(open)}</td>
                        <td className="num">{money.format(available)}</td>
                        <td className="num-date">
                          Vence dia {card.due_day}
                          <small className="cell-subtitle">Fecha dia {card.closing_day}</small>
                        </td>
                        <td>
                          <Badge tone={card.active ? "success" : "neutral"}>{card.active ? "Ativo" : "Inativo"}</Badge>
                        </td>
                        <td>
                          <div className="record-actions">
                            <button type="button" className="table-action" onClick={() => editCard(card)}>
                              Editar
                            </button>
                            <button type="button" className="table-action" onClick={() => void toggleCard(card)}>
                              {card.active ? "Desativar" : "Reativar"}
                            </button>
                            <button
                              type="button"
                              className="table-action danger"
                              onClick={() => requestDeleteCard(card)}
                              disabled={deletingId === card.id}
                            >
                              {deletingId === card.id ? "Excluindo..." : "Excluir"}
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>

          <section className="panel table-panel">
            <PanelHeader title="Faturas em aberto" description="Parcelas agrupadas pelo vencimento da fatura." />

            {statements.length === 0 ? (
              <EmptyState icon="check" title="Nenhuma fatura em aberto">
                As próximas compras no cartão aparecem aqui, agrupadas por vencimento.
              </EmptyState>
            ) : (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Cartão</th>
                      <th>Vencimento</th>
                      <th>Itens</th>
                      <th className="num">Total</th>
                      <th>Conta de pagamento</th>
                      <th><span className="visually-hidden">Ações</span></th>
                    </tr>
                  </thead>
                  <tbody>
                    {statements.map((statement) => {
                      const cardName = cardNames.get(statement.cardId) ?? "Cartão";
                      const statementKey = statement.cardId + "|" + statement.dueDate;
                      const defaultAccount = paymentAccountId(statement.cardId, statement.dueDate);

                      return (
                        <tr key={statement.key}>
                          <td><strong>{cardName}</strong></td>
                          <td className="num-date">
                            {new Date(statement.dueDate + "T12:00:00").toLocaleDateString("pt-BR")}
                          </td>
                          <td>
                            {plural(statement.items.length, "parcela", "parcelas")}
                            <small className="cell-subtitle">
                              {statement.items.slice(0, 2).map((item) => item.description).join(" · ")}
                              {statement.items.length > 2 && ` e mais ${statement.items.length - 2}`}
                            </small>
                          </td>
                          <td className="amount">{money.format(statement.total)}</td>
                          <td>
                            <select
                              className="cell-select"
                              aria-label={`Conta para pagar a fatura de ${cardName}`}
                              value={defaultAccount}
                              onChange={(event) =>
                                setStatementAccounts((current) => ({
                                  ...current,
                                  [statementKey]: event.target.value,
                                }))
                              }
                            >
                              <option value="">Selecione</option>
                              {accounts.map((account) => (
                                <option key={account.id} value={account.id}>{account.name}</option>
                              ))}
                            </select>
                          </td>
                          <td className="right">
                            <button
                              type="button"
                              className="ghost write-action"
                              disabled={!defaultAccount}
                              onClick={() => setPendingPayment(statement)}
                            >
                              Pagar fatura
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir cartão?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.name}”.` : ""}
        warning="As compras e parcelas já registradas serão preservadas no histórico, mas deixarão de ficar vinculadas ao cartão."
        confirmLabel="Excluir cartão"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteCard()}
      />
      <ConfirmDialog
        open={Boolean(pendingPayment)}
        tone="primary"
        title="Pagar esta fatura?"
        description={
          pendingPayment
            ? `A fatura de “${cardNames.get(pendingPayment.cardId) ?? "Cartão"}” passa a constar como paga e o valor sai do saldo da conta.`
            : ""
        }
        showWarningIcon={false}
        warning="O Valora só registra o pagamento. Nenhum dinheiro é movimentado no banco."
        confirmLabel="Pagar fatura"
        busyLabel="Registrando..."
        busy={paying}
        onCancel={() => { if (!paying) setPendingPayment(null); }}
        onConfirm={() => { if (pendingPayment) void payStatement(pendingPayment.cardId, pendingPayment.dueDate); }}
      >
        {pendingPayment && (
          <dl className="fact-list">
            <div><dt>Total</dt><dd><strong>{money.format(pendingPayment.total)}</strong></dd></div>
            <div>
              <dt>Conta de pagamento</dt>
              <dd>
                {accounts.find((account) => account.id === paymentAccountId(pendingPayment.cardId, pendingPayment.dueDate))?.name ?? "Conta inativa"}
              </dd>
            </div>
            <div><dt>Vencimento</dt><dd>{new Date(pendingPayment.dueDate + "T12:00:00").toLocaleDateString("pt-BR")}</dd></div>
            <div><dt>Itens</dt><dd>{plural(pendingPayment.items.length, "parcela", "parcelas")}</dd></div>
          </dl>
        )}
      </ConfirmDialog>
    </>
  );
}
