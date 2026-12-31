// TSX · CardsPage.tsx · credit cards, purchases and statements · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { CardBillImportDialog } from "./CardBillImportDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  Badge,
  describeError,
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
  RowActions,
  RowMenu,
  SAVED_UNREAD,
  useFormFocus,
  refuseField,
  goToForm,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { classification, readLists, useFirstAccount, type Lists } from "../lib/classification";
import { ALREADY_SAVED, useCreateOnce } from "../lib/createOnce";
import { localDate } from "../lib/dates";
import { firstCardDueDate, installmentRows } from "../lib/installments";
import { activeFirst } from "../lib/listOrder";
import { parseMoney } from "../lib/money";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";
import { whyUnsaved } from "../lib/recordUses";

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

const newPurchase = () => ({
  card_id: "",
  description: "",
  total_amount: "",
  purchase_date: localDate(),
  installments: "1",
  category_id: "",
  cost_center_id: "",
  partner_id: "",
});

export function CardsPage() {
  const { activeCompany } = useCompany();
  const [cards, setCards] = useState<Card[]>([]);
  const [transactions, setTransactions] = useState<CardTransaction[]>([]);
  const [lists, setLists] = useState<Lists>({ accounts: [], categories: [], costCenters: [], partners: [] });
  const [showCardForm, setShowCardForm] = useState(false);
  const [showPurchaseForm, setShowPurchaseForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [editingCardId, setEditingCardId] = useState<string | null>(null);
  useFormFocus(showCardForm ? editingCardId ?? "new" : showPurchaseForm && "purchase");
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Card | null>(null);
  const [pendingPayment, setPendingPayment] = useState<Statement | null>(null);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState("");
  const creatingCard = useCreateOnce(() => load({ quiet: true }), setError);
  const shownPurchase = useRef(showPurchaseForm);
  shownPurchase.current = showPurchaseForm;
  const sentPurchase = useRef("");
  const creatingPurchase = useCreateOnce(() => load({ quiet: true }), setError, () => {
    if (!shownPurchase.current) setPurchaseForm((current) => (JSON.stringify(current) === sentPurchase.current ? newPurchase() : current));
    return !shownPurchase.current;
  });
  // What a form refuses is said in it. The rest is said above the lists, with a form open too.
  const [cardError, setCardError] = useState("");
  const [purchaseError, setPurchaseError] = useState("");
  const [statementAccounts, setStatementAccounts] = useState<Record<string, string>>({});
  const [cardForm, setCardForm] = useState({
    name: "",
    brand: "",
    last_four: "",
    credit_limit: "",
    closing_day: "25",
    due_day: "5",
    default_payment_account_id: null as string | null,
  });
  const [purchaseForm, setPurchaseForm] = useState(newPurchase);

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked. After one that did not, nothing in the list does not mean that there is nothing.
  const [loaded, setLoaded] = useState(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again; `saved` when that follows a change. */
  async function load({ quiet = false, saved = false } = {}) {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [cardResult, txResult, listResult] = await Promise.all([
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
      readLists(client, companyId),
    ]);
    if (read !== latestRead.current) return;

    const firstError = cardResult.error || txResult.error || listResult.error;

    if (firstError) {
      setError(saved ? SAVED_UNREAD : firstError.message);
    } else {
      setCards((cardResult.data ?? []) as Card[]);
      setTransactions(txResult.data);
      setLists(listResult.lists);
    }

    setLoaded(!firstError);
    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);

  const activeCards = cards.filter((card) => card.active);
  const { accounts } = lists;
  const activeAccounts = accounts.filter((account) => account.active);

  // The forms save what their fields show. One that was turned off or deleted meanwhile is no longer there, except the
  // account that the card already had. For a new card it is the first one, until another is chosen.
  const purchaseCardId = activeCards.some((card) => card.id === purchaseForm.card_id) ? purchaseForm.card_id : "";
  const savedAccountId = cards.find((card) => card.id === editingCardId)?.default_payment_account_id;
  const accountOptions = accounts.filter((account) => account.active || account.id === savedAccountId);
  const firstAccount = useFirstAccount(accounts);
  const chosenAccountId = cardForm.default_payment_account_id ?? firstAccount;
  const cardAccountId = accountOptions.find((account) => account.id === chosenAccountId)?.id ?? "";
  const links = classification("a compra", { ...purchaseForm, account_id: "", type: "expense" }, null, lists);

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
    creatingCard.restart();
    setCardForm({
      name: "",
      brand: "",
      last_four: "",
      credit_limit: "",
      closing_day: "25",
      due_day: "5",
      default_payment_account_id: null,
    });
    setEditingCardId(null);
    setShowCardForm(false);
    setError("");
    setCardError("");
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
      default_payment_account_id: null,
    });
    closePurchase();
    setError("");
    setCardError("");
    setShowCardForm(true);
    goToForm();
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
    closePurchase();
    setError("");
    setCardError("");
    setShowCardForm(true);
    goToForm();
  }

  function closePurchase() {
    creatingPurchase.left();
    setShowPurchaseForm(false);
  }

  function openNewPurchase() {
    setPurchaseForm({ ...purchaseForm, card_id: purchaseCardId || activeCards[0]?.id || "" });
    setPurchaseError("");
    setShowPurchaseForm(true);
    goToForm();
  }

  async function createCard(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const limit = parseMoney(cardForm.credit_limit);
    const closingDay = Number(cardForm.closing_day);
    const dueDay = Number(cardForm.due_day);

    if (!Number.isFinite(limit) || limit < 0) {
      setCardError("Informe um limite válido.");
      refuseField(event.currentTarget as HTMLElement, "limit");
      return;
    }
    if (!Number.isInteger(closingDay) || closingDay < 1 || closingDay > 28) {
      setCardError("O fechamento deve estar entre os dias 1 e 28.");
      return;
    }
    if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
      setCardError("O vencimento deve estar entre os dias 1 e 28.");
      return;
    }
    if (cardForm.last_four && !/^\d{4}$/.test(cardForm.last_four)) {
      setCardError("Os últimos dígitos devem conter exatamente 4 números.");
      refuseField(event.currentTarget as HTMLElement, "digits");
      return;
    }

    setSaving(true);
    setCardError("");

    const payload = {
      name: cardForm.name.trim(),
      brand: cardForm.brand.trim() || null,
      last_four: cardForm.last_four || null,
      credit_limit: limit,
      closing_day: closingDay,
      due_day: dueDay,
      default_payment_account_id: cardAccountId || null,
    };

    if (!editingCardId) {
      const made = await creatingCard.create("credit_cards", { company_id: activeCompany.id, ...payload });
      setSaving(false);
      if (!made.saved) return setCardError(made.refused);
      resetCardForm();
      // It is not in the list yet: on the screen, it would seem not to have been saved.
      await load({ saved: true });
      if (made.as === "other") setError(ALREADY_SAVED);
      return;
    }

    const { data: updated, error: mutationError } = await supabase
      .from("credit_cards")
      .update({ ...payload, updated_at: new Date().toISOString() })
      .eq("id", editingCardId)
      .eq("company_id", activeCompany.id)
      .select("id");

    if (updated?.length === 0) {
      setCardError(await whyUnsaved(activeCompany.id, "credit_cards", editingCardId));
      setSaving(false);
      await load({ quiet: true });
      return;
    }

    if (mutationError) {
      setCardError(describeError(mutationError.message, "Não foi possível atualizar este cartão."));
      setSaving(false);
      return;
    }

    // The row has it before the list is read again: opened from there meanwhile, the form would bring the old data back.
    setCards((current) => activeFirst(current.map((row) => (row.id === editingCardId ? { ...row, ...payload } : row))));
    setSaving(false);
    resetCardForm();
    await load({ quiet: true, saved: true });
  }

  async function createPurchase(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const total = parseMoney(purchaseForm.total_amount);
    const installments = Number(purchaseForm.installments);

    if (!purchaseCardId) {
      setPurchaseError("Selecione um cartão.");
      return;
    }
    if (!Number.isFinite(total) || total <= 0) {
      setPurchaseError("Informe um valor de compra válido.");
      refuseField(event.currentTarget as HTMLElement, "total");
      return;
    }
    if (!Number.isInteger(installments) || installments < 1 || installments > 120) {
      setPurchaseError("A quantidade de parcelas deve estar entre 1 e 120.");
      return;
    }

    setSaving(true);
    setPurchaseError("");

    const refuse = (reason: string) => {
      setPurchaseError(reason);
      setSaving(false);
    };
    // Its days as they are now: the ones on the screen may be from before someone changed them.
    const { data: found, error: cardError } = await supabase
      .from("credit_cards")
      .select("closing_day, due_day, active")
      .eq("id", purchaseCardId)
      .eq("company_id", activeCompany.id)
      .retry(false); // offline, it says so at once
    if (cardError) return refuse(describeError(cardError.message));
    const card = found[0];
    if (!card?.active) return refuse("Este cartão está inativo ou foi excluído. Escolha outro ou reative o cartão.");

    const purchase = {
      company_id: activeCompany.id,
      type: "expense" as const,
      description: purchaseForm.description.trim(),
      credit_card_id: purchaseCardId,
      category_id: links.category.id || null,
      cost_center_id: links.costCenter.id || null,
      partner_id: links.partner.id || null,
    };
    const firstDue = firstCardDueDate(purchaseForm.purchase_date, card);
    sentPurchase.current = JSON.stringify(purchaseForm);
    const made = await creatingPurchase.create("transactions", (id) => installmentRows(id, purchase, total, installments, firstDue));
    if (!made.saved) return refuse(made.refused);

    setPurchaseForm(newPurchase());
    setShowPurchaseForm(false);
    setSaving(false);
    setError("");
    // Until they are read again, the statements on the screen are the ones from before this purchase.
    await load({ saved: true });
    if (made.as === "other") setError(ALREADY_SAVED);
  }

  /** The account a statement is paid from: the one picked on its row, the card's default, or the first one still active. */
  function paymentAccountId(cardId: string, dueDate: string) {
    const wanted = [statementAccounts[cardId + "|" + dueDate], cardMap.get(cardId)?.default_payment_account_id];
    return wanted.find((id) => activeAccounts.some((account) => account.id === id)) ?? firstAccount;
  }

  async function payStatement({ cardId, dueDate, items, total }: Statement) {
    if (!supabase || !activeCompany || paying) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const accountId = paymentAccountId(cardId, dueDate);

    if (!accountId) {
      setError("Selecione uma conta para pagar a fatura.");
      return;
    }

    setPaying(true);
    setError("");

    // Everything still open on that day is paid, and the question showed what it was when the list was read.
    const { data: open, error: openError } = await readRows<{ amount: number | string }>((from, to) =>
      client
        .from("transactions")
        .select("amount", { count: "exact" })
        .match({ company_id: companyId, credit_card_id: cardId, due_date: dueDate, status: "pending" })
        .order("id")
        .range(from, to),
    );
    const cents = (value: number) => Math.round(value * 100);
    const same = open.length === items.length && cents(open.reduce((sum, item) => sum + Number(item.amount), 0)) === cents(total);

    if (openError || !same) {
      setError(
        openError
          ? describeError(openError.message, "Não foi possível pagar esta fatura.")
          : "Esta fatura mudou depois que a lista foi lida. Confira como ela está agora antes de pagar.",
      );
      setPaying(false);
      setPendingPayment(null);
      if (!openError) await load({ quiet: true });
      return;
    }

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

    setTransactions((current) =>
      current.map((item) =>
        item.credit_card_id === cardId && item.due_date === dueDate && item.status === "pending" ? { ...item, status: "paid" } : item,
      ),
    );
    await load({ quiet: true, saved: true });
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

    // Its entries stay, out of the statements from here on.
    setTransactions((current) => current.filter((row) => row.credit_card_id !== card.id));
    setCards((current) => current.filter((row) => row.id !== card.id));
    setDeletingId(null);
    setPendingDelete(null);
    if (editingCardId === card.id) resetCardForm();
    await load({ quiet: true, saved: true });
  }

  async function toggleCard(card: Card) {
    if (!supabase) return;
    setError("");

    const { error: updateError } = await supabase
      .from("credit_cards")
      .update({ active: !card.active, updated_at: new Date().toISOString() })
      .eq("id", card.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setCards((current) =>
      activeFirst(current.map((row) => (row.id === card.id ? { ...row, active: !card.active } : row))),
    );
    await load({ quiet: true, saved: true });
  }

  const loadFailed = !loaded && !loading && cards.length === 0;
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
        actions={
          <>
            <button
              type="button"
              className="ghost write-action"
              onClick={() => {
                if (showCardForm) resetCardForm();
                else openNewCard();
              }}
              disabled={saving}
            >
              {showCardForm ? "Fechar cadastro" : <><span className="button-plus">+</span> Novo cartão</>}
            </button>
            <button
              type="button"
              className="ghost write-action"
              onClick={() => setShowImport(true)}
              disabled={saving || activeCards.length === 0}
              title={!loading && activeCards.length === 0 ? "Cadastre um cartão ativo para importar a fatura" : undefined}
            >
              <InterfaceIcon name="upload" />
              Importar fatura
            </button>
            <button
              type="button"
              className={showPurchaseForm ? "ghost write-action" : "primary"}
              onClick={() => {
                if (showPurchaseForm) closePurchase();
                else openNewPurchase();
              }}
              disabled={saving || activeCards.length === 0}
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
                  value={purchaseCardId}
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
                    data-field="total"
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
                  onChange={(purchase_date) => setPurchaseForm({ ...purchaseForm, purchase_date })}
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
                  value={links.category.id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, category_id: event.target.value })
                  }
                >
                  <option value="">Sem categoria</option>
                  {links.category.options.map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
                {links.category.note && <small>{links.category.note}</small>}
              </label>
              <label className="col-4">
                Centro de custo
                <select
                  value={links.costCenter.id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, cost_center_id: event.target.value })
                  }
                >
                  <option value="">Sem centro de custo</option>
                  {links.costCenter.options.map((center) => (
                    <option key={center.id} value={center.id}>{center.name}</option>
                  ))}
                </select>
                {links.costCenter.note && <small>{links.costCenter.note}</small>}
              </label>
              <label className="col-4">
                Fornecedor
                <select
                  value={links.partner.id}
                  onChange={(event) =>
                    setPurchaseForm({ ...purchaseForm, partner_id: event.target.value })
                  }
                >
                  <option value="">Sem vínculo</option>
                  {links.partner.options.map((partner) => (
                    <option key={partner.id} value={partner.id}>{partner.name}</option>
                  ))}
                </select>
                {links.partner.note && <small>{links.partner.note}</small>}
              </label>
            </div>
          </div>

          {purchaseError && <Notice tone="error">{purchaseError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={closePurchase} disabled={saving}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving ? "Gerando…" : "Registrar compra"}
            </button>
          </div>
        </form>
      )}

      {showCardForm && (
        <form className="panel form-panel" onSubmit={createCard}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingCardId ? "Editar cartão" : "Novo cartão"}</h2>
              {editingCardId && <p>As compras já registradas não mudam.</p>}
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
                  data-field="digits"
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
                    data-field="limit"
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
                  value={cardAccountId}
                  onChange={(event) =>
                    setCardForm({
                      ...cardForm,
                      default_payment_account_id: event.target.value,
                    })
                  }
                >
                  <option value="">Sem conta padrão</option>
                  {accountOptions.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}{account.active ? "" : " · inativa"}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          </div>

          {cardError && <Notice tone="error">{cardError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetCardForm} disabled={saving}>
              Cancelar
            </button>
            <button className="primary" disabled={saving} aria-busy={saving || undefined}>
              {saving
                ? "Salvando…"
                : editingCardId
                  ? "Salvar alterações"
                  : "Salvar cartão"}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      {loading ? (
        <LoadingState label="Carregando cartões" shape="page" />
      ) : loadFailed ? (
        <section className="panel table-panel">
          <LoadErrorState title="Não foi possível carregar os cartões" message={error} onRetry={() => void load()} />
        </section>
      ) : cards.length === 0 ? (
        <section className="panel table-panel">
          <EmptyState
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
                          <RowActions>
                            <button type="button" className="table-action" onClick={() => editCard(card)} disabled={saving}>
                              Editar
                            </button>
                            <RowMenu
                              name={[card.name, card.last_four ? `final ${card.last_four}` : card.brand].filter(Boolean).join(", ")}
                              items={[
                                { label: card.active ? "Desativar" : "Reativar", onSelect: () => toggleCard(card) },
                                { label: "Excluir", onSelect: () => requestDeleteCard(card), danger: true },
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
          </section>

          <section className="panel table-panel">
            <PanelHeader title="Faturas em aberto" description="Parcelas agrupadas pelo vencimento da fatura." />

            {statements.length === 0 ? (
              <EmptyState title="Nenhuma fatura em aberto">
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
                              {activeAccounts.map((account) => (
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
      <CardBillImportDialog
        open={showImport}
        companyId={activeCompany?.id ?? ""}
        cards={activeCards}
        categories={lists.categories}
        onClose={() => setShowImport(false)}
        onImported={(saved = true) => load({ quiet: true, saved })}
      />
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
        warning="O Valora só registra o pagamento. Nenhum dinheiro é movimentado no banco."
        confirmLabel="Pagar fatura"
        busyLabel="Registrando…"
        busy={paying}
        onCancel={() => { if (!paying) setPendingPayment(null); }}
        onConfirm={() => { if (pendingPayment) void payStatement(pendingPayment); }}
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
