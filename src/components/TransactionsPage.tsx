// TSX · TransactionsPage.tsx · every income and expense in one list · React
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ALREADY_SAVED, useCreateOnce } from "../lib/createOnce";
import { installmentRows } from "../lib/installments";
import { AITransactionDialog } from "./AITransactionDialog";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { SettleDialog } from "./SettleDialog";
import { settlementNotes } from "./settlementNotes";
import { StatementImportDialog } from "./StatementImportDialog";
import { LinkTransferDialog } from "./LinkTransferDialog";
import { TransactionFilters } from "./TransactionFilters";
import { TransferFields, transferFormOf, type TransferForm } from "./TransferFields";
import {
  describeError,
  EmptyState,
  EntryStatus,
  Flow,
  flowMoney,
  LoadErrorState,
  LoadingState,
  money,
  NO_ACCESS,
  Notice,
  PageHeader,
  plural,
  RowActions,
  RowMenu,
  SAVED_UNREAD,
  Segmented,
  useFormFocus,
  refuseField,
  goToForm,
} from "./ui";
import { innermostPlace } from "./ui/rowFocus";
import {
  TransactionOrganizerDialog,
  type OrganizerTransaction,
} from "./TransactionOrganizerDialog";
import { UndoSettlementDialog } from "./UndoSettlementDialog";
import { useCompany } from "../contexts/CompanyContext";
import { classification, readLists, useFirstAccount, type Lists } from "../lib/classification";
import { localDate, settledDate, settledNow, settledOn } from "../lib/dates";
import { isFiltering, matcherOf, NO_FILTERS, NONE, totalsOf, type EntryFilters } from "../lib/entryFilters";
import { parseMoney } from "../lib/money";
import { readRows } from "../lib/readRows";
import { latest, readSettlements, settledAs, settlementsByEntry, undoSettlement, whyKept, type Settlement } from "../lib/settlements";
import { supabase } from "../lib/supabase";
import { createTransfer, NO_ANSWER, readTransfer, readTransferAccounts, TRANSFER_GONE, unlinkTransfer, updateTransfer, type Transfer } from "../lib/transfers";
import { getDeleteErrorMessage } from "../lib/deleteErrors";
import { isOutside } from "../lib/recordUses";

type TransactionTag = { id: string; name: string };
type TransactionTagLink = { transaction_id: string; tag_id: string };
type TransactionAttachmentSummary = {
  id: string;
  transaction_id: string;
  file_path: string;
};
type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: "income" | "expense";
  status: "pending" | "paid";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  partner_id: string | null;
  credit_card_id: string | null;
  updated_at: string;
  created_at: string;
  recurring_rule_id: string | null;
  installment_group_id: string | null;
  transfer_id: string | null;
};

const TRANSACTION_COLUMNS =
  "id, description, amount, type, status, due_date, paid_at, account_id, category_id, cost_center_id, partner_id, credit_card_id, updated_at, created_at, recurring_rule_id, installment_group_id, transfer_id";

const NOT_CHANGED = "Não foi possível atualizar o lançamento. Tente novamente.";

/** Entries shown at first and added by each “Mostrar mais”. */
const PAGE_SIZE = 100;

/** The form of a new entry. Until an account is chosen, it is the first one. */
const newForm = () => ({
  type: "expense" as "income" | "expense",
  description: "",
  amount: "",
  due_date: localDate(),
  installments: "1",
  status: "pending" as "pending" | "paid",
  paid_on: "",
  account_id: null as string | null,
  category_id: "",
  cost_center_id: "",
  partner_id: "",
  /** Of a transfer: `account_id` is where it leaves from. */
  to_account_id: "",
});

/** What the form shows of an entry. */
const formOf = (item: Transaction): ReturnType<typeof newForm> => ({
  type: item.type,
  description: item.description,
  amount: String(item.amount).replace(".", ","),
  due_date: item.due_date,
  installments: "1",
  status: item.status,
  // Only filled in while it is paid.
  paid_on: item.status === "paid" ? settledDate(item.paid_at) ?? localDate() : "",
  account_id: item.account_id ?? "",
  category_id: item.category_id ?? "",
  cost_center_id: item.cost_center_id ?? "",
  partner_id: item.partner_id ?? "",
  to_account_id: "",
});

/** When it was paid, by its form: with the same day, the instant it already had is kept. */
const paidAtOf = ({ status, paid_on }: ReturnType<typeof newForm>, saved: string | null = null) =>
  status !== "paid" ? null
    : saved && paid_on === settledDate(saved) ? saved
      : paid_on === localDate() ? settledNow() : settledOn(paid_on);

/** What the person left as it was takes what is new, and what was typed stays. */
const mergeNew = <Form extends Record<string, unknown>>(current: Form, before: Partial<Form>, now: Partial<Form>): Form => ({
  ...current,
  ...Object.fromEntries(Object.entries(now).filter(([name]) => current[name] === before[name])),
});

function tagsByEntry(links: TransactionTagLink[]) {
  const result = new Map<string, string[]>();
  for (const { transaction_id, tag_id } of links) result.set(transaction_id, [...(result.get(transaction_id) ?? []), tag_id]);
  return result;
}

/** The filters that the screen has a field for: what was chosen and deleted since then would hide entries with no sign of why. */
function activeFilters(filters: EntryFilters, { accounts, categories }: Lists, tags: TransactionTag[] | null, loaded: boolean): EntryFilters {
  if (!loaded) return filters;
  const kept = (id: string, items: { id: string }[]) => (id === NONE || items.some((item) => item.id === id) ? id : "");
  return { ...filters, account: kept(filters.account, accounts), category: kept(filters.category, categories), tag: kept(filters.tag, tags ?? []) };
}

/** Where an entry of the list is in the window right now. */
const rowTop = (id: string) => document.getElementById(`edit-${id}`)?.closest("tr")?.getBoundingClientRect().top;

export function TransactionsPage() {
  const { activeCompany, activeRole } = useCompany();
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [total, setTotal] = useState(0);
  const [listBusy, setListBusy] = useState<"search" | "more" | "all" | null>(null);
  const [listError, setListError] = useState("");
  const [lists, setLists] = useState<Lists>({ accounts: [], categories: [], costCenters: [], partners: [] });
  const [transactionTags, setTransactionTags] = useState<TransactionTag[]>([]);
  const [tagLinks, setTagLinks] = useState<TransactionTagLink[]>([]);
  const [attachmentSummaries, setAttachmentSummaries] = useState<TransactionAttachmentSummary[]>([]);
  const [extrasReady, setExtrasReady] = useState<boolean | null>(null);
  const [filters, setFilters] = useState<EntryFilters>(NO_FILTERS);
  /** Of what is found, how many rows are shown. */
  const [limit, setLimit] = useState(PAGE_SIZE);
  // The filters are over the whole list. Why it could not be read whole, and what was just saved and they leave out.
  const [searchFailed, setSearchFailed] = useState("");
  const [hiddenNote, setHiddenNote] = useState("");
  const [organizingTransaction, setOrganizingTransaction] = useState<OrganizerTransaction | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // As it was when its form was filled in: what differs from it was changed here.
  const [editing, setEditing] = useState<Transaction | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Transaction | null>(null);
  const [error, setError] = useState("");
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [settlements, setSettlements] = useState<Settlement[]>([]);
  const [settlingItem, setSettlingItem] = useState<Transaction | null>(null);
  const [pendingUndo, setPendingUndo] = useState<Transaction | null>(null);
  const [undoing, setUndoing] = useState(false);
  // The transfer that the form has: a new one, or the two sides of the one being edited.
  const [transfer, setTransfer] = useState<Transfer | "new" | null>(null);
  const [transferSides, setTransferSides] = useState<NonNullable<Awaited<ReturnType<typeof readTransferAccounts>>>>(new Map());
  const [linkingItem, setLinkingItem] = useState<Transaction | null>(null);
  const [pendingUnlink, setPendingUnlink] = useState<Transaction | null>(null);
  const [unlinking, setUnlinking] = useState(false);
  const [showAITransaction, setShowAITransaction] = useState(false);
  const [form, setForm] = useState(newForm);

  const canManage = activeRole === "owner" || activeRole === "admin";
  const today = localDate();
  const latestRead = useRef(0);
  const latestExtras = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const [loaded, setLoaded] = useState(false);
  // As it is on the screen now: the list can change while something is being saved.
  const active = activeFilters(filters, lists, extrasReady === false ? null : transactionTags, loaded);
  const filtering = isFiltering(active);
  const view = useRef({ active, filtering, limit, listBusy, transactions, total, loaded });
  view.current = { active, filtering, limit, listBusy, transactions, total, loaded };
  const listEnd = useRef<HTMLParagraphElement>(null);
  // Until the form closes, a transfer sent again is the same one, at the same instant.
  const transferTry = useRef({ id: "", day: "", paidAt: "" });
  /** A transfer was sent and no answer came: it may be there, and the list does not show it. */
  const creating = useCreateOnce(() => load({ quiet: true }), setError);
  const transferUnsure = useRef<{ id: string; created: boolean } | null>(null);
  const opening = useRef(0);
  const editedRow = useRef<{ id: string; beside: string; top: number } | null>(null);

  /** Returns the links just read, or null when they could not be: the tags known until then stay, and a filter by one too. */
  async function loadExtras() {
    if (!supabase || !activeCompany) return undefined;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestExtras.current;

    const [tagResult, linkResult, attachmentResult] = await Promise.all([
      supabase
        .from("transaction_tags")
        .select("id, name")
        .eq("company_id", activeCompany.id)
        .order("name"),
      readRows<TransactionTagLink>((from, to) =>
        client
          .from("transaction_tag_links")
          .select("transaction_id, tag_id", { count: "exact" })
          .eq("company_id", companyId)
          .order("transaction_id")
          .order("tag_id")
          .range(from, to),
      ),
      readRows<TransactionAttachmentSummary>((from, to) =>
        client
          .from("transaction_attachments")
          .select("id, transaction_id, file_path", { count: "exact" })
          .eq("company_id", companyId)
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestExtras.current) return undefined;

    const firstError = tagResult.error || linkResult.error || attachmentResult.error;

    if (firstError) {
      const message = firstError.message.toLowerCase();
      const missingSchema =
        firstError.code === "42P01" ||
        message.includes("transaction_tags") ||
        message.includes("transaction_tag_links") ||
        message.includes("transaction_attachments");

      if (missingSchema) {
        setExtrasReady(false);
        setTransactionTags([]);
        setTagLinks([]);
        setAttachmentSummaries([]);
        return null;
      }

      setExtrasReady((ready) => ready ?? false);
      return null;
    }

    setExtrasReady(true);
    setTransactionTags((tagResult.data ?? []) as TransactionTag[]);
    setTagLinks(linkResult.data);
    setAttachmentSummaries(attachmentResult.data);
    return linkResult.data;
  }

  /** The list from its first entry up to `upTo`, always read whole so it is one consistent picture. */
  function readTransactions(upTo: number) {
    const client = supabase!;
    const companyId = activeCompany!.id;

    return readRows<Transaction>((from, to) =>
      client
        .from("transactions")
        .select(TRANSACTION_COLUMNS, { count: "exact" })
        .eq("company_id", companyId)
        .order("due_date", { ascending: false })
        .order("created_at", { ascending: false })
        .order("id")
        .range(from, to)
        .overrideTypes<Transaction[], { merge: false }>(),
      upTo);
  }

  /**
   * Everything this screen shows. `quiet` keeps the list in place, with as many entries as it had,
   * while it is read again; `saved` when that follows a change, and `made` tells the entries that it made or changed.
   * Returns what went wrong, if anything did.
   */
  async function load({ quiet = false, saved = false, added = 0, made }: { quiet?: boolean; saved?: boolean; added?: number; made?: (row: Transaction) => boolean } = {}) {
    if (!supabase || !activeCompany) return "";
    const read = ++latestRead.current;
    const unsure = transferUnsure.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    // With "show more" still on its way, this read brings those entries too.
    const { listBusy: busy, limit: before, filtering: everything } = view.current;
    const shown = !quiet ? PAGE_SIZE : busy === "all" ? Infinity : before + added + (busy === "more" ? PAGE_SIZE : 0);

    const [txResult, listResult, settlementRows, sides] = await Promise.all([
      readTransactions(everything ? Infinity : shown),
      readLists(supabase, activeCompany.id),
      readSettlements(supabase, activeCompany.id),
      readTransferAccounts(supabase, activeCompany.id),
    ]);
    if (read !== latestRead.current) return "";

    const readError = txResult.error || listResult.error;
    const failure = readError ? (saved && SAVED_UNREAD) || readError.message || "Erro ao carregar dados." : "";
    if (unsure && (failure || !sides)) {
      setError("A última transferência pode já ter sido registrada, mas não deu para conferir. Confira na lista antes de lançar outra vez.");
    } else if (failure) {
      setError(failure);
    } else if (unsure) {
      // Read after it was sent. With a filter, or on an older day, it can be there and not be among these.
      transferUnsure.current = null;
      if (unsure.created && sides?.has(unsure.id) && !shownOf(txResult.data, listResult.lists, tagIdsByTransaction, shown).some(({ transfer_id }) => transfer_id === unsure.id)) {
        setError("A última transferência já foi registrada, embora não apareça nesta parte da lista. Não lance outra vez.");
      }
    }
    if (!failure) {
      setTransactions(txResult.data);
      setTotal(txResult.total);
      // What was asked for while it was being read stays: more rows, or the first ones of another filter.
      setLimit((now) => (!quiet || now === before ? shown : now < before ? now : Math.max(now, shown)));
      setSearchFailed("");
      setListError("");
      setLists(listResult.lists);
      if (settlementRows) setSettlements(settlementRows);
      if (sides) setTransferSides(sides);
      const links = await loadExtras();
      if (saved && read === latestRead.current) {
        const hidden = made && view.current.filtering && txResult.data.some(made) &&
          !shownOf(txResult.data, listResult.lists, links ? tagsByEntry(links) : tagIdsByTransaction, Infinity).some(made);
        setHiddenNote(hidden ? "Foi salvo, mas não aparece na lista por causa dos filtros." : "");
      }
    }

    if (failure && view.current.filtering && view.current.transactions.length < view.current.total) setSearchFailed(failure);
    setLoaded(!failure);
    setLoading(false);
    // Another choice made while the tags were read is still on its way.
    if (read === latestRead.current) setListBusy(null);
    return failure;
  }

  /** Only the list changes. A newer read makes an older one "stale", and its answer is dropped. */
  async function updateList(busy: "search" | "more" | "all", upTo: number) {
    const read = ++latestRead.current;
    setListBusy(busy);
    setListError("");

    // A search is also by the names and the tags, which may be newer than the ones here.
    const [result, settlementRows, sides, listResult, tagRows] = await Promise.all([
      readTransactions(upTo),
      readSettlements(supabase!, activeCompany!.id),
      readTransferAccounts(supabase!, activeCompany!.id),
      busy === "search" ? readLists(supabase!, activeCompany!.id) : null,
      busy === "search" ? loadExtras() : null,
    ]);
    if (read !== latestRead.current) return { status: "stale" as const };

    setListBusy(null);
    const failure = result.error || listResult?.error;
    if (failure) return { status: "failed" as const, message: failure.message };
    if (busy === "search" && tagRows === null && view.current.active.tag) return { status: "failed" as const, message: "As tags não puderam ser lidas." };
    if (listResult) setLists(listResult.lists);
    setTransactions(result.data);
    setTotal(result.total);
    setSearchFailed("");
    if (settlementRows) setSettlements(settlementRows);
    if (sides) setTransferSides(sides);
    return { status: "done" as const };
  }

  /** The rows that the filters of now show, of the ones just read: the ones on the screen are still the old ones. */
  function shownOf(rows: Transaction[], { partners }: Lists, tagsOf: Map<string, string[]>, upTo: number) {
    const { active: now, filtering: some } = view.current;
    const names = new Map(partners.map(({ id, name }) => [id, name]));
    return (some ? rows.filter(matcherOf(now, { today, partnerNames: names, tagsOf })) : rows).slice(0, upTo);
  }

  function changeFilters(change: Partial<EntryFilters>) {
    const next = { ...active, ...change };
    setFilters(next);
    setLimit(PAGE_SIZE);
    setHiddenNote("");
    setListError("");
    if (!filtering || !isFiltering(next) || next.tag !== active.tag) setSearchFailed("");
  }

  /** For the buttons that leave the screen with what they do: the focus stays in the page. */
  function pressAndLeave(act: () => void) {
    innermostPlace()?.focus({ preventScroll: true });
    act();
  }
  const showAll = () => pressAndLeave(() => changeFilters(NO_FILTERS));

  async function searchAll() {
    const result = await updateList("search", Infinity);
    if (result.status === "failed") setSearchFailed(result.message || "Erro ao carregar dados.");
  }

  async function showMore(all: boolean) {
    const upTo = all ? Infinity : limit + PAGE_SIZE;
    // With the filters on, all of them are here already.
    const result = filtering
      ? { status: "done" as const }
      : await updateList(all ? "all" : "more", upTo);
    if (result.status === "failed") setListError(result.message);
    if (result.status === "done") setLimit(upTo);
    // The buttons leave with the last entries: keep the keyboard where the person was, unless something else has the
    // focus by then. The page around the list does not count.
    if (result.status === "done" && upTo >= foundTotal) {
      requestAnimationFrame(() => {
        if (document.activeElement?.contains(listEnd.current)) listEnd.current?.focus({ preventScroll: true });
      });
    }
  }

  useEffect(() => {
    setTransactions([]);
    setTotal(0);
    // The ones of another company are never kept, not even by an answer still on its way.
    latestExtras.current += 1;
    setExtrasReady(null);
    setTransactionTags([]);
    setTagLinks([]);
    setAttachmentSummaries([]);
    setFilters(NO_FILTERS);
    setLimit(PAGE_SIZE);
    setSearchFailed("");
    setHiddenNote("");
    setListBusy(null);
    view.current = { ...view.current, active: NO_FILTERS, filtering: false };
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded }));

  // Closing the edit form goes back to the entry it was opened from, however far down the list. The entry
  // beside it marks the place: the edited one can move, and a new text can change the height of every row.
  useLayoutEffect(() => {
    if (showForm || !editedRow.current) return;
    const { id, beside, top } = editedRow.current;
    editedRow.current = null;
    const now = rowTop(beside) ?? rowTop(id);
    if (now !== undefined) window.scrollBy({ top: now - top });
    document.getElementById(`edit-${id}`)?.focus({ preventScroll: true });
  }, [showForm]);
  const editedTransfer = transfer === "new" ? null : transfer;
  useFormFocus(showForm && (editing?.id ?? editedTransfer?.from.transfer_id ?? "new"));

  // What a new entry can use.
  const activeLists = useMemo<Lists>(
    () => ({
      accounts: lists.accounts.filter((item) => item.active),
      categories: lists.categories.filter((item) => item.active),
      costCenters: lists.costCenters.filter((item) => item.active),
      partners: lists.partners.filter((item) => item.active),
    }),
    [lists],
  );
  const firstAccount = useFirstAccount(lists.accounts);
  const links = classification("o lançamento", { ...form, account_id: form.account_id ?? firstAccount }, editing, lists);

  const partnerNames = useMemo(
    () => new Map(lists.partners.map((partner) => [partner.id, partner.name])),
    [lists],
  );

  const tagNames = useMemo(
    () => new Map(transactionTags.map((tag) => [tag.id, tag.name])),
    [transactionTags],
  );

  const tagIdsByTransaction = useMemo(() => tagsByEntry(tagLinks), [tagLinks]);

  const { paidWith, paidParts } = useMemo(
    () => settlementsByEntry(settlements, new Map(transactions.map((item) => [item.id, Number(item.amount)]))),
    [settlements, transactions],
  );
  const editedPart = Boolean(editing && paidWith.get(editing.id)?.is_part);
  const editedPaidParts = editing?.status === "pending" ? paidParts.get(editing.id) ?? 0 : 0;

  const attachmentCountByTransaction = useMemo(() => {
    const result = new Map<string, number>();
    for (const attachment of attachmentSummaries) {
      result.set(
        attachment.transaction_id,
        (result.get(attachment.transaction_id) ?? 0) + 1,
      );
    }
    return result;
  }, [attachmentSummaries]);

  // Until the whole list is here, what the filters find in a part of it does not pass for all there is.
  const whole = transactions.length >= total;
  const searching = filtering && !whole && !searchFailed && !loading;
  useEffect(() => {
    if (searching) void searchAll();
  }, [searching]);

  const activeKey = JSON.stringify(active);
  const found = useMemo(
    () => !filtering ? transactions : whole ? transactions.filter(matcherOf(active, { today, partnerNames, tagsOf: tagIdsByTransaction })) : [],
    [transactions, activeKey, whole, today, partnerNames, tagIdsByTransaction],
  );
  const totals = useMemo(() => totalsOf(found), [found]);
  const displayedTransactions = useMemo(() => found.slice(0, limit), [found, limit]);

  // What the form shows of a transfer. With only two accounts, the other one is where it goes.
  const origin = form.account_id ?? firstAccount;
  const others = activeLists.accounts.filter(({ id }) => id !== origin);
  const transferForm: TransferForm = {
    description: form.description,
    amount: form.amount,
    paid_on: form.paid_on,
    from: origin,
    to: form.to_account_id || (transfer === "new" && origin && others.length === 1 ? others[0].id : ""),
  };
  const setTransferForm = ({ from, to, ...rest }: Partial<TransferForm>) =>
    setForm((current) => ({ ...current, ...rest, ...(from !== undefined && { account_id: from }), ...(to !== undefined && { to_account_id: to }) }));

  const accountName = (accountId?: string | null) => lists.accounts.find(({ id }) => id === accountId)?.name ?? "outra conta";
  const sidesOf = ({ transfer_id, type, account_id }: Transaction) => {
    const sides = transferSides.get(transfer_id ?? "");
    return { from: accountName(type === "expense" ? account_id : sides?.from), to: accountName(type === "income" ? account_id : sides?.to) };
  };
  /** Only what the database accepts: nothing else depends on what the entry is. */
  const canLink = (item: Transaction) =>
    item.status === "paid" && Boolean(item.paid_at && item.account_id) && !item.credit_card_id && !item.recurring_rule_id && !item.installment_group_id &&
    !paidWith.has(item.id) && lists.accounts.length > 1;

  /** The form leaves the transfer it had. Entered again because it is not on the list, it would be there twice. */
  function leaveTransfer() {
    creating.restart();
    if (transferUnsure.current) void load({ quiet: true });
  }

  function resetForm() {
    opening.current += 1;
    leaveTransfer();
    setForm(newForm());
    setTransfer(null);
    setEditing(null);
    setShowForm(false);
    setError("");
    setFormError("");
  }

  function openNewTransaction() {
    opening.current += 1;
    leaveTransfer();
    transferTry.current = { id: crypto.randomUUID(), day: "", paidAt: "" };
    setTransfer(null);
    setEditing(null);
    setForm(newForm());
    setError("");
    setHiddenNote("");
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  /** A transfer is edited whole, whichever side was pressed: the other one may not be in the list. */
  async function editTransfer(item: Transaction) {
    if (!supabase || !activeCompany || !item.transfer_id) return;
    const turn = ++opening.current;
    setError("");
    const read = await readTransfer(supabase, activeCompany.id, item.transfer_id);
    if (turn !== opening.current) return;
    if ("refused" in read) {
      await load({ quiet: true });
      setError(read.refused);
      return;
    }
    await readNewAccounts(read.transfer);
    if (turn !== opening.current) return;
    transferTry.current = { id: item.transfer_id, day: "", paidAt: "" };
    const { from, to, ...rest } = transferFormOf(read.transfer);
    showEntry(item, { ...newForm(), ...rest, account_id: from, to_account_id: to }, read.transfer);
  }

  /** An account made on another computer: without it in the lists, the field would show another one. */
  async function readNewAccounts({ from, to }: Transfer) {
    if ([from, to].some(({ account_id }) => !lists.accounts.some(({ id }) => id === account_id))) await load({ quiet: true });
  }

  function editTransaction(item: Transaction) {
    if (item.transfer_id) return void editTransfer(item);
    opening.current += 1;
    showEntry(item, formOf(item), null);
  }

  function showEntry(item: Transaction, filled: ReturnType<typeof newForm>, sides: Transfer | null) {
    leaveTransfer();
    setTransfer(sides);
    setEditing(sides ? null : item);
    setForm(filled);
    setError("");
    setFormError("");
    setShowForm(true);
    const index = displayedTransactions.indexOf(item);
    const beside = (displayedTransactions[index - 1] ?? displayedTransactions[index + 1] ?? item).id;
    editedRow.current = { id: item.id, beside, top: rowTop(beside) ?? 0 };
    goToForm();
  }

  function requestDeleteTransaction(item: Transaction) {
    if (deletingId) return;
    setPendingDelete(item);
  }

  async function confirmDeleteTransaction() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;

    const item = pendingDelete;
    setDeletingId(item.id);
    setError("");

    const attachmentPaths = attachmentSummaries
      .filter(({ transaction_id }) => transaction_id === item.id || transferSides.get(item.transfer_id ?? "")?.ids.includes(transaction_id))
      .map((attachment) => attachment.file_path);

    const { error: deleteError } = await supabase
      .from("transactions")
      .delete()
      .eq("id", item.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, item.transfer_id ? "esta transferência" : "este lançamento"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    // The other side of a transfer goes with it.
    const gone = (row: Transaction) => row.id === item.id || Boolean(item.transfer_id && row.transfer_id === item.transfer_id);
    if (editing?.id === item.id || (editedTransfer && editedTransfer.from.transfer_id === item.transfer_id)) {
      editedRow.current = null; // closed from down here, the form does not take the list back to where it was opened
      resetForm();
    }
    setTotal((current) => current - view.current.transactions.filter(gone).length);
    setTransactions((current) => current.filter((row) => !gone(row)));
    setDeletingId(null);
    setPendingDelete(null);

    // Only now: an entry that could not be deleted keeps its files.
    const [files] = await Promise.all([
      attachmentPaths.length > 0
        ? supabase.storage.from("transaction-attachments").remove(attachmentPaths)
        : null,
      load({ quiet: true, saved: true }),
    ]);
    if (files?.error) setError(`${item.transfer_id ? "A transferência foi excluída" : "O lançamento foi excluído"}, mas não foi possível apagar os arquivos anexados a ${item.transfer_id ? "ela" : "ele"}. Eles não aparecem mais no Valora.`);
  }

  async function undo(item: Transaction, accountId: string | null) {
    if (!supabase || !activeCompany || undoing) return;
    setUndoing(true);
    setError("");
    const answer = await undoSettlement(supabase, activeCompany.id, item, accountId);
    if (answer.done || answer.stale) await load({ quiet: true, saved: answer.done });
    setUndoing(false);
    setPendingUndo(null);
    if (!answer.done) setError(answer.refused);
  }

  async function unlink(item: Transaction) {
    if (!supabase || !activeCompany || !item.transfer_id || unlinking) return;
    setUnlinking(true);
    setError("");
    const refused = await unlinkTransfer(supabase, activeCompany.id, item.transfer_id);
    // Its form would still be of the two sides together.
    if (editedTransfer?.from.transfer_id === item.transfer_id) resetForm();
    await load({ quiet: true, saved: !refused });
    setUnlinking(false);
    setPendingUnlink(null);
    if (refused) setError(refused);
  }

  /**
   * Why an edit was accepted and changed nothing, or "" when it is there already: the answer to an earlier try can be
   * lost. When the entry is no longer as its form had it, the form takes what is new. Null when it became a side of a
   * transfer: this form is not for it any more, and closes.
   */
  async function whyNotChanged(entry: Transaction, change: Partial<Transaction>, companyId: string) {
    const { data: rows, error: readError } = await supabase!
      .from("transactions")
      .select(TRANSACTION_COLUMNS)
      .eq("id", entry.id)
      .eq("company_id", companyId)
      .overrideTypes<Transaction[], { merge: false }>();

    if (readError) return describeError(readError.message, NOT_CHANGED);
    const now = rows[0];
    if (now && JSON.stringify(formOf({ ...now, ...change })) === JSON.stringify(formOf(now))) return "";
    if (!now && (await isOutside(companyId))) return NO_ACCESS;

    // The registers too: the form would take one that is newer than its lists as deleted.
    const unread = await load({ quiet: true });
    if (!now) return "Este lançamento não existe mais. Ele pode ter sido excluído por outra pessoa.";
    if (now.updated_at === entry.updated_at && now.status === entry.status) return NO_ACCESS;
    if (unread) return describeError(unread, NOT_CHANGED);

    if (now.transfer_id) {
      resetForm();
      setError("Este lançamento virou parte de uma transferência em outro lugar, e nada foi salvo agora. Para mudar, abra a transferência na lista.");
      return null;
    }

    setForm((current) => mergeNew(current, formOf(entry), formOf(now)));
    setEditing(now);
    return "Este lançamento foi alterado em outro lugar depois que você o abriu, e nada foi salvo ainda. Confira os campos e salve de novo.";
  }

  async function submitTransfer(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany || !transfer || saving) return;
    const refuse = (reason: string, field: string) => {
      setFormError(reason);
      refuseField(event.currentTarget as HTMLElement, field);
    };

    const { from, to, paid_on } = transferForm;
    const amount = parseMoney(transferForm.amount);
    if (!Number.isFinite(amount) || amount <= 0) return refuse("Informe um valor válido.", "amount");
    if (from === to) return refuse("Escolha duas contas diferentes: a de origem e a de destino.", "to");

    if (transferTry.current.day !== paid_on) {
      transferTry.current = { ...transferTry.current, day: paid_on, paidAt: paid_on === localDate() ? settledNow() : settledOn(paid_on) };
    }
    const saved = editedTransfer && transferFormOf(editedTransfer);
    const automatic = (one: string, other: string) => `Transferência de ${accountName(one)} para ${accountName(other)}`;
    const typed = transferForm.description.trim();
    // Written by the app and left as it was: it says the accounts, and changes with them.
    const written = saved && typed === saved.description && editedTransfer.to.description === typed && typed === automatic(saved.from, saved.to);
    const description = !typed || written ? automatic(from, to) : typed;
    const change = {
      fromAccountId: from,
      toAccountId: to,
      amount,
      // Left as they were, each side keeps its own.
      paidAt: saved?.paid_on === paid_on ? null : transferTry.current.paidAt,
      description: saved?.description === description ? null : description,
    };

    opening.current += 1; // another one that was being opened does not take the place of this
    setSaving(true);
    setFormError("");
    if (editedTransfer && saved) {
      const { refused, now } = await updateTransfer(supabase, activeCompany.id, editedTransfer, change);
      // Another refusal does not say what became of an earlier try.
      if (!refused || refused === NO_ANSWER) transferUnsure.current = refused ? { id: editedTransfer.from.transfer_id, created: false } : null;
      if (refused) {
        if (now || refused === TRANSFER_GONE) await load({ quiet: true });
        if (now) {
          const asForm = ({ from: account_id, to: to_account_id, ...rest }: TransferForm) => ({ ...rest, account_id, to_account_id });
          const fresh = asForm(transferFormOf(now));
          setForm((current) => ({
            ...mergeNew(current, asForm(saved), fresh),
            // Confirmed by the bank meanwhile, these are locked: what was typed over them could not be taken back.
            ...(now.reconciled.size > 0 && { amount: fresh.amount, paid_on: fresh.paid_on }),
            ...(now.reconciled.has(now.from.id) && { account_id: fresh.account_id }),
            ...(now.reconciled.has(now.to.id) && { to_account_id: fresh.to_account_id }),
          }));
          setTransfer(now);
        }
        setFormError(refused);
        setSaving(false);
        return;
      }
    } else {
      const { refused, made } = await createTransfer(supabase, activeCompany.id, transferTry.current.id, change);
      if (made || refused === NO_ANSWER) transferUnsure.current = made ? null : { id: transferTry.current.id, created: true };
      if (refused && !made) {
        setFormError(refused);
        setSaving(false);
        return;
      }
      if (refused) {
        setSaving(false);
        resetForm();
        await load({ quiet: true, saved: true, added: 2 });
        setError(refused);
        return;
      }
    }

    const { id: savedId } = transferTry.current;
    setSaving(false);
    resetForm();
    await load({ quiet: true, saved: true, added: editedTransfer ? 0 : 2, made: (row) => row.transfer_id === savedId });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const amount = parseMoney(form.amount);
    const installments = Number(form.installments);

    if (!Number.isFinite(amount) || amount <= 0) {
      setFormError("Informe um valor válido.");
      refuseField(event.currentTarget as HTMLElement, "amount");
      return;
    }

    if (!Number.isInteger(installments) || installments < 1 || installments > 120) {
      setFormError("A quantidade de parcelas deve estar entre 1 e 120.");
      return;
    }

    if (installments > 1 && form.status === "paid") {
      setFormError("Parcelamentos são criados como pendentes para que cada parcela seja baixada no vencimento.");
      refuseField(event.currentTarget as HTMLElement, "installments");
      return;
    }

    setSaving(true);
    setFormError("");
    let shownToo = 0;
    let already = false;
    let made: (row: Transaction) => boolean = (row) => row.id === editing?.id;

    const more = form.status === "pending" || amount !== Number(editing?.amount);
    if (editing?.status === "paid" && (more || form.paid_on !== formOf(editing).paid_on)) {
      const kept = await whyKept(supabase, activeCompany.id, editing, more);
      if (kept) {
        setFormError(kept);
        setSaving(false);
        return;
      }
    }

    if (editing) {
      const change = {
        type: form.type,
        description: form.description.trim(),
        amount,
        due_date: form.due_date,
        status: form.status,
        paid_at: paidAtOf(form, editing.paid_at),
        account_id: links.account.id || null,
        category_id: links.category.id || null,
        cost_center_id: links.costCenter.id || null,
        partner_id: links.partner.id || null,
      };
      const { data: updated, error: updateError } = await supabase
        .from("transactions")
        .update({ ...change, updated_at: new Date().toISOString() })
        .match({
          id: editing.id,
          company_id: activeCompany.id,
          // Only while it is as the form had it: what was done elsewhere since then, as paying it, is not undone.
          updated_at: editing.updated_at,
          // An older version of the app pays it without marking when.
          status: editing.status,
        })
        .select(TRANSACTION_COLUMNS)
        .overrideTypes<Transaction[], { merge: false }>();

      const now = updated?.[0];
      const refusal = updateError
        ? describeError(updateError.message, NOT_CHANGED)
        : now ? "" : await whyNotChanged(editing, change, activeCompany.id);
      if (refusal === null) {
        setSaving(false);
        return;
      }
      if (refusal) {
        setFormError(refusal);
        setSaving(false);
        return;
      }

      // Even if the list cannot be read again, the row shows what was saved.
      const shown = now ?? { ...editing, ...change };
      const { transactions: rows } = view.current;
      if (shown.due_date === editing.due_date) setTransactions(rows.map((row) => (row.id === editing.id ? shown : row)));
      else place(shown, rows.filter((row) => row.id !== editing.id));
    } else {
      const entry = {
        company_id: activeCompany.id,
        type: form.type,
        description: form.description.trim(),
        account_id: links.account.id || null,
        category_id: links.category.id || null,
        cost_center_id: links.costCenter.id || null,
        partner_id: links.partner.id || null,
      };
      const saved = installments > 1
        ? await creating.create("transactions", (id) => installmentRows(id, entry, amount, installments, form.due_date))
        : await creating.create(
            "transactions",
            { ...entry, amount, due_date: form.due_date, status: form.status, paid_at: paidAtOf(form) },
            TRANSACTION_COLUMNS,
          );

      if (!saved.saved) {
        setFormError(saved.refused);
        setSaving(false);
        return;
      }

      const added = saved.row as unknown as Transaction;
      already = saved.as === "other";
      made = (row) => row.id === added.id || (installments > 1 && row.installment_group_id === added.id);
      // A list that was not read would seem to have only it.
      if (installments === 1 && saved.as === "new" && view.current.loaded && !view.current.transactions.some(({ id }) => id === added.id)) {
        place(added, view.current.transactions);
        setTotal((count) => count + 1);
        setLimit((count) => count + 1);
        shownToo = 1;
      }
    }

    // It is saved: the form closes while the list is read again.
    setSaving(false);
    resetForm();
    await load({ quiet: true, saved: true, added: shownToo, made });
    if (already) setError(ALREADY_SAVED);
  }

  /** Where the next reading puts it, so that no row moves then: the last one created comes first in its day. */
  function place(entry: Transaction, others: Transaction[]) {
    const after = others.findIndex((row) =>
      row.due_date === entry.due_date ? row.created_at <= entry.created_at : row.due_date < entry.due_date);
    // Further down than what is shown: "show more" brings it.
    if (after < 0 && view.current.total > view.current.transactions.length) return setTransactions(others);
    const at = after < 0 ? others.length : after;
    setTransactions([...others.slice(0, at), entry, ...others.slice(at)]);
  }

  const loadFailed = !loaded && !loading && transactions.length === 0;
  const foundTotal = filtering ? found.length : total;
  const remaining = foundTotal - displayedTransactions.length;
  const totalLabel = filtering
    ? plural(foundTotal, "lançamento encontrado", "lançamentos encontrados")
    : plural(total, "lançamento", "lançamentos");
  const leftOut = [
    totals.transfers > 0 && `${totals.transfers.toLocaleString("pt-BR")} de transferência`,
    totals.cancelled > 0 && plural(totals.cancelled, "cancelado", "cancelados"),
  ].filter(Boolean).join(" e ");
  const installmentCount = Number(form.installments);

  return (
    <>
      <PageHeader
        title="Lançamentos"
        actions={
          <>
            <button
              type="button"
              className="ghost write-action"
              onClick={() => setShowImport(true)}
            >
              <InterfaceIcon name="upload" />
              Importar extrato
            </button>
            {canManage && (
              <button
                type="button"
                className="ghost"
                onClick={() => setShowAITransaction(true)}
              >
                <InterfaceIcon name="sparkle" />
                Criar com IA
              </button>
            )}
            <button
              type="button"
              className={showForm ? "ghost write-action" : "primary"}
              onClick={() => {
                if (showForm) resetForm();
                else openNewTransaction();
              }}
              disabled={saving}
            >
              {showForm ? "Fechar" : <><span className="button-plus">+</span> Novo lançamento</>}
            </button>
          </>
        }
      />

      {showForm && (
        <form className="panel form-panel transaction-form" onSubmit={transfer ? submitTransfer : submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editedTransfer ? "Editar transferência" : editing ? "Editar lançamento" : "Novo lançamento"}</h2>
            </div>
            <div className="form-grid">
              {!editedTransfer && (
                <div className={`field ${editing ? "col-4" : transfer ? "col-12" : "col-5"}`}>
                  <span className="field-label">Tipo</span>
                  <Segmented<"expense" | "income" | "transfer">
                    label="Tipo"
                    value={transfer ? "transfer" : form.type}
                    options={[
                      { value: "expense", label: <Flow type="expense" /> },
                      { value: "income", label: <Flow type="income" /> },
                      ...(editing ? [] : [{ value: "transfer" as const, label: <span className="flow"><InterfaceIcon name="transactions" />Transferência</span> }]),
                    ]}
                    onChange={(type) => {
                      setFormError("");
                      setTransfer(type === "transfer" ? "new" : null);
                      setForm(type === "transfer" ? { ...form, paid_on: form.paid_on || localDate() } : { ...form, type });
                    }}
                  />
                </div>
              )}
              {transfer ? (
                <TransferFields form={transferForm} onChange={setTransferForm} transfer={editedTransfer} accounts={lists.accounts} today={today} />
              ) : (<>
              <label className={editing ? "col-8" : "col-7"}>
                Descrição
                <input
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder="Ex.: Pagamento fornecedor"
                  required
                />
              </label>
              <label className="col-3">
                Valor
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    data-field="amount"
                    value={form.amount}
                    onChange={(event) => setForm({ ...form, amount: event.target.value })}
                    placeholder="0,00"
                    inputMode="decimal"
                    disabled={editedPart}
                    required
                  />
                </span>
                {editedPart && <small>Parte de uma conta. Para mudar o valor ou a situação, desfaça a baixa.</small>}
                {editedPaidParts > 0 && <small>É o que falta: {money.format(editedPaidParts / 100)} já {form.type === "income" ? "recebidos" : "pagos"}.</small>}
              </label>
              <label className="col-3">
                Vencimento
                <DateInput
                  value={form.due_date}
                  onChange={(due_date) => setForm({ ...form, due_date })}
                  required
                />
              </label>
              <label className="col-3">
                Parcelas
                <input
                  type="number"
                  min="1"
                  max="120"
                  data-field="installments"
                  value={form.installments}
                  disabled={Boolean(editing)}
                  onChange={(event) => {
                    const installments = event.target.value;
                    setForm({
                      ...form,
                      installments,
                      status: Number(installments) > 1 ? "pending" : form.status,
                    });
                  }}
                  required
                />
              </label>
              <label className="col-3">
                Situação
                <select
                  value={form.status}
                  disabled={installmentCount > 1 || editedPart}
                  onChange={(event) => {
                    const status = event.target.value as "pending" | "paid";
                    setForm({ ...form, status, paid_on: status === "paid" ? form.paid_on || localDate() : editing ? formOf(editing).paid_on : "" });
                  }}
                >
                  <option value="pending">Pendente</option>
                  <option value="paid">Pago / recebido</option>
                </select>
              </label>
              {form.status === "paid" && (
                <label className="col-3">
                  Data da baixa
                  <DateInput
                    value={form.paid_on}
                    onChange={(paid_on) => setForm({ ...form, paid_on })}
                    max={form.paid_on > today && form.paid_on === settledDate(editing?.paid_at ?? null) ? form.paid_on : today}
                    required
                  />
                </label>
              )}
              {installmentCount > 1 && (
                <p className="form-hint col-12">
                  O valor total é dividido em {installmentCount} parcelas, todas pendentes até a baixa de cada uma.
                </p>
              )}
              </>)}
            </div>
          </div>

          {!transfer && <div className="form-section">
            <div className="form-section-heading">
              <h3>Classificação</h3>
              <p>Opcional. É o que separa o valor nos relatórios, orçamentos e na DRE.</p>
            </div>
            <div className="form-grid">
              <label className="col-6">
                Conta
                <select
                  value={links.account.id}
                  onChange={(event) => setForm({ ...form, account_id: event.target.value })}
                >
                  <option value="">Sem conta</option>
                  {links.account.options.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}{account.active ? "" : " · inativa"}
                    </option>
                  ))}
                </select>
                {links.account.note && <small>{links.account.note}</small>}
              </label>
              <label className="col-6">
                Categoria
                <select
                  value={links.category.id}
                  onChange={(event) => setForm({ ...form, category_id: event.target.value })}
                >
                  <option value="">Sem categoria</option>
                  {links.category.options.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}{category.active ? "" : " · inativa"}
                    </option>
                  ))}
                </select>
                {links.category.note && <small>{links.category.note}</small>}
              </label>
              <label className="col-6">
                Centro de custo
                <select
                  value={links.costCenter.id}
                  onChange={(event) => setForm({ ...form, cost_center_id: event.target.value })}
                >
                  <option value="">Sem centro de custo</option>
                  {links.costCenter.options.map((center) => (
                    <option key={center.id} value={center.id}>
                      {center.name}{center.active ? "" : " · inativo"}
                    </option>
                  ))}
                </select>
                {links.costCenter.note && <small>{links.costCenter.note}</small>}
              </label>
              <label className="col-6">
                {form.type === "income" ? "Cliente" : "Fornecedor"}
                <select
                  value={links.partner.id}
                  onChange={(event) => setForm({ ...form, partner_id: event.target.value })}
                >
                  <option value="">Sem vínculo</option>
                  {links.partner.options.map((partner) => (
                    <option key={partner.id} value={partner.id}>
                      {partner.name}{partner.active ? "" : " · inativo"}
                    </option>
                  ))}
                </select>
                {links.partner.note && <small>{links.partner.note}</small>}
              </label>
            </div>
          </div>}

          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm} disabled={saving}>
              Cancelar
            </button>
            <button className="primary" disabled={saving || (transfer === "new" && activeLists.accounts.length < 2)} aria-busy={saving || undefined}>
              {saving
                ? "Salvando…"
                : editing || editedTransfer
                  ? "Salvar alterações"
                  : transfer
                    ? "Salvar transferência"
                    : "Salvar lançamento"}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      {hiddenNote && (
        <Notice
          tone="success"
          action={<button type="button" className="ghost" onClick={showAll}>Mostrar todos</button>}
          onClose={() => setHiddenNote("")}
        >
          {hiddenNote}
        </Notice>
      )}

      <section className="panel table-panel">
        {!loading && transactions.length > 0 && (
          <div className="toolbar" role="group" aria-label="Busca e filtros dos lançamentos">
            <TransactionFilters
              // Another company starts with them closed.
              key={activeCompany?.id}
              filters={active}
              lists={lists}
              tags={extrasReady === true ? transactionTags : null}
              today={today}
              onChange={changeFilters}
            />
            <div className="toolbar-result" data-filtering={filtering || undefined}>
              <span role="status">
                {searching
                  ? "Procurando em todos os lançamentos…"
                  : filtering && !whole
                    ? ""
                    : remaining > 0
                      ? `${displayedTransactions.length.toLocaleString("pt-BR")} de ${totalLabel}`
                      : totalLabel}
              </span>
              {filtering && whole && found.length > 0 && (
                <dl>
                  <div><dt>Receitas</dt><dd>{money.format(totals.income)}</dd></div>
                  <div><dt>Despesas</dt><dd>{money.format(totals.expense)}</dd></div>
                  {leftOut && <div><dt>Fora da soma</dt><dd>{leftOut}</dd></div>}
                </dl>
              )}
              {filtering && <button type="button" className="text-button" onClick={showAll}>Limpar filtros</button>}
            </div>
          </div>
        )}

        {loading ? (
          <LoadingState label="Carregando lançamentos" rows={9} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar os lançamentos" message={error} onRetry={() => void load()} />
        ) : transactions.length === 0 ? (
          <EmptyState
            title="Nenhum lançamento ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewTransaction}>
                Cadastrar primeiro lançamento
              </button>
            )}
          >
            Lançamentos são as receitas e despesas da empresa. Cadastre um a um ou importe o extrato do banco.
          </EmptyState>
        ) : searching ? (
          <LoadingState label="Procurando em todos os lançamentos" rows={5} />
        ) : filtering && !whole ? (
          <LoadErrorState title="Não foi possível procurar em todos os lançamentos" message={searchFailed} onRetry={() => pressAndLeave(() => setSearchFailed(""))} />
        ) : displayedTransactions.length === 0 ? (
          <EmptyState
            title="Nenhum lançamento com estes filtros"
            action={<button type="button" className="ghost" onClick={showAll}>Mostrar todos</button>}
          >
            {active.tag && !isFiltering({ ...active, tag: "" })
              ? "Para aplicar uma tag, abra “Mais opções” (os três pontos) no fim da linha de um lançamento e escolha “Tags e anexos”."
              : "Mude a busca, o vencimento ou outro filtro para ver outros lançamentos."}
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th>Vencimento</th>
                  <th>Tipo</th>
                  <th>Cliente / Fornecedor</th>
                  <th>Situação</th>
                  <th className="num">Valor</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {displayedTransactions.map((item) => {
                  const itemTags = tagIdsByTransaction.get(item.id) ?? [];
                  const attachmentCount = attachmentCountByTransaction.get(item.id) ?? 0;
                  const notes = settlementNotes({ entry: item, settlement: paidWith.get(item.id), paidParts: paidParts.get(item.id) });
                  const sides = item.transfer_id ? sidesOf(item) : null;
                  if (sides) notes.unshift(`De ${sides.from} para ${sides.to}`);
                  const hasExtras = extrasReady === true && (itemTags.length > 0 || attachmentCount > 0);
                  const dueDate = new Date(item.due_date + "T12:00:00").toLocaleDateString("pt-BR");

                  return (
                    <tr key={item.id}>
                      <td>
                        <strong>{item.description}</strong>
                        {(notes.length > 0 || hasExtras) && (
                          <div className="record-meta">
                            {notes.map((note) => <span key={note}>{note}</span>)}
                            {hasExtras && itemTags.slice(0, 3).map((tagId) => (
                              <span key={tagId}>
                                <InterfaceIcon name="tag" />
                                {tagNames.get(tagId) ?? "Tag"}
                              </span>
                            ))}
                            {hasExtras && itemTags.length > 3 && <span>+{itemTags.length - 3}</span>}
                            {hasExtras && attachmentCount > 0 && (
                              <span>
                                <InterfaceIcon name="attach" />
                                {plural(attachmentCount, "anexo", "anexos")}
                              </span>
                            )}
                          </div>
                        )}
                      </td>
                      <td className="num-date">{dueDate}</td>
                      <td><Flow type={item.type}>{sides ? "Transferência" : undefined}</Flow></td>
                      <td className="cell-muted">{item.partner_id ? partnerNames.get(item.partner_id) ?? "—" : "—"}</td>
                      <td>
                        <EntryStatus entry={item} today={today} />
                      </td>
                      <td className={`amount ${item.type}`}>
                        {flowMoney(item.type, Number(item.amount))}
                      </td>
                      <td>
                        <RowActions>
                          <button
                            type="button"
                            id={`edit-${item.id}`}
                            className="table-action"
                            onClick={() => editTransaction(item)}
                            disabled={saving || deletingId === item.id}
                          >
                            Editar
                          </button>
                          <RowMenu
                            name={`${item.description}, ${dueDate}`}
                            items={[
                              {
                                label: "Tags e anexos",
                                onSelect: () => setOrganizingTransaction({ id: item.id, description: item.description }),
                              },
                              // What is in a card is paid with its statement.
                              ...(sides ? [{ label: "Separar em dois lançamentos", onSelect: () => setPendingUnlink(item) }] : []),
                              ...(canLink(item) && !sides ? [{ label: "Juntar como transferência", onSelect: () => setLinkingItem(item) }] : []),
                              ...(item.credit_card_id || sides ? [] : [
                                item.status === "pending"
                                  ? { label: item.type === "income" ? "Marcar como recebido" : "Marcar como pago", onSelect: () => setSettlingItem(item) }
                                  : { label: "Desfazer baixa", onSelect: () => setPendingUndo(item) },
                              ]),
                              { label: "Excluir", onSelect: () => requestDeleteTransaction(item), danger: true },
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

        {!loading && foundTotal > PAGE_SIZE && displayedTransactions.length > 0 && (
          <div className="list-more">
            {listError && <Notice tone="error">{listError}</Notice>}
            {remaining > 0 ? (
              <>
                <button
                  type="button"
                  className="ghost"
                  onClick={() => void showMore(false)}
                  disabled={listBusy === "more" || listBusy === "all"}
                  aria-busy={listBusy === "more" || undefined}
                >
                  {listBusy === "more" ? "Carregando…" : `Mostrar mais ${Math.min(PAGE_SIZE, remaining)}`}
                </button>
                {remaining > PAGE_SIZE && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void showMore(true)}
                    disabled={listBusy === "more" || listBusy === "all"}
                    aria-busy={listBusy === "all" || undefined}
                  >
                    {listBusy === "all" ? "Carregando…" : `Mostrar todos os ${foundTotal.toLocaleString("pt-BR")}`}
                  </button>
                )}
              </>
            ) : (
              <p ref={listEnd} tabIndex={-1}>Fim da lista: {totalLabel}.</p>
            )}
          </div>
        )}
      </section>

      <AITransactionDialog
        open={showAITransaction}
        companyId={activeCompany?.id ?? ""}
        canManage={canManage}
        accounts={activeLists.accounts}
        categories={activeLists.categories}
        costCenters={activeLists.costCenters}
        partners={activeLists.partners}
        tags={transactionTags}
        onClose={() => setShowAITransaction(false)}
        onCreated={async (id) => void (await load({ quiet: true, saved: Boolean(id), made: (row) => row.id === id }))}
        onNotice={setError}
      />
      <TransactionOrganizerDialog
        // One for each entry: a late answer about the last one opened does not reach this one.
        key={organizingTransaction?.id}
        open={Boolean(organizingTransaction)}
        companyId={activeCompany?.id ?? ""}
        transaction={organizingTransaction}
        canManage={canManage}
        onClose={() => setOrganizingTransaction(null)}
        onChanged={async () => void (await loadExtras())}
      />
      <StatementImportDialog
        open={showImport}
        companyId={activeCompany?.id ?? ""}
        accounts={activeLists.accounts}
        partnerNames={partnerNames}
        onAccountCreated={({ id, name }) => setLists((current) => ({ ...current, accounts: [...current.accounts, { id, name, kind: "other", active: true }] }))}
        onClose={() => setShowImport(false)}
        onImported={async () => void (await load({ quiet: true, saved: true }))}
      />
      {settlingItem && activeCompany && (
        <SettleDialog
          key={settlingItem.id}
          companyId={activeCompany.id}
          bill={latest(settlingItem, transactions)}
          partner={settlingItem.partner_id ? partnerNames.get(settlingItem.partner_id) : undefined}
          accounts={lists.accounts}
          onClose={(tried) => {
            setSettlingItem(null);
            if (tried) void load({ quiet: true });
          }}
          onSettled={(payment, stampOfRest) => {
            setSettlingItem(null);
            setTransactions((rows) => rows.map((row) => (row.id === settlingItem.id ? { ...row, ...settledAs(row, payment, stampOfRest) } : row)));
            setError("");
            // The part is one more in the list: without room for it, the last one shown would leave.
            void load({ quiet: true, saved: true, added: payment.keepRestOpen ? 1 : 0 });
          }}
          onStale={(reason) => {
            setSettlingItem(null);
            void load({ quiet: true }).then(() => setError(reason));
          }}
        />
      )}
      {linkingItem && activeCompany && (
        <LinkTransferDialog
          key={linkingItem.id}
          companyId={activeCompany.id}
          entry={linkingItem}
          accounts={lists.accounts}
          onClose={(tried) => {
            setLinkingItem(null);
            if (tried) void load({ quiet: true });
          }}
          onLinked={(otherId) => {
            // The form of one of the two would still be of an ordinary entry.
            if (editing && [linkingItem.id, otherId].includes(editing.id)) {
              editedRow.current = null;
              resetForm();
            }
            setLinkingItem(null);
            setError("");
            void load({ quiet: true, saved: true });
          }}
        />
      )}
      <ConfirmDialog
        open={Boolean(pendingUnlink)}
        tone="primary"
        title="Separar em dois lançamentos?"
        description={
          pendingUnlink
            ? `Volta a ser uma despesa em ${sidesOf(pendingUnlink).from} e uma receita em ${sidesOf(pendingUnlink).to}, de ${money.format(Number(pendingUnlink.amount))} cada.`
            : ""
        }
        warning="Os dois passam a contar como receita e despesa, sem categoria. O saldo das contas não muda."
        confirmLabel="Separar"
        busyLabel="Separando…"
        busy={unlinking}
        onCancel={() => { if (!unlinking) setPendingUnlink(null); }}
        onConfirm={() => { if (pendingUnlink) void unlink(pendingUnlink); }}
      />
      <UndoSettlementDialog
        entry={pendingUndo}
        settlement={pendingUndo ? paidWith.get(pendingUndo.id) : undefined}
        accounts={lists.accounts}
        busy={undoing}
        onCancel={() => { if (!undoing) setPendingUndo(null); }}
        onConfirm={(accountId) => { if (pendingUndo) void undo(pendingUndo, accountId); }}
      />
      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title={pendingDelete?.transfer_id ? "Excluir transferência?" : "Excluir lançamento?"}
        description={
          pendingDelete?.transfer_id
            ? `Você está prestes a excluir “${pendingDelete.description}”, de ${sidesOf(pendingDelete).from} para ${sidesOf(pendingDelete).to}. Os dois lados são excluídos.`
          : pendingDelete
            ? `Você está prestes a excluir “${pendingDelete.description}”.${paidWith.get(pendingDelete.id)?.bill_id ? " Se a conta ainda estiver em aberto, este valor volta para ela." : ""}`
            : ""
        }
        warning={pendingDelete?.transfer_id ? "Essa ação é permanente e muda o saldo das duas contas." : "Essa ação é permanente e removerá o lançamento dos saldos e relatórios."}
        confirmLabel={pendingDelete?.transfer_id ? "Excluir transferência" : "Excluir lançamento"}
        busy={Boolean(deletingId)}
        onCancel={() => {
          if (!deletingId) setPendingDelete(null);
        }}
        onConfirm={() => void confirmDeleteTransaction()}
      />
    </>
  );
}
