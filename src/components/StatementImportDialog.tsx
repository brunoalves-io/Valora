// TSX · StatementImportDialog.tsx · read a bank file, review its rows, import them · React
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { InvestmentField } from "./InvestmentField";
import { StatementBankNotice } from "./StatementBankNotice";
import {
  Badge,
  describeError,
  Dialog,
  Flow,
  flowMoney,
  leftOutOfStatement,
  Metric,
  MetricStrip,
  money,
  Notice,
  plural,
  sidelessStatement,
} from "./ui";
import { readRows } from "../lib/readRows";
import { settledDate, settledOn, writtenDate } from "../lib/dates";
import { investmentAccountOf, isOpeningDoubtful, leastBefore, movesInvestment, readInvestments, soundsInvested, startingAccount, type KnownInvestments } from "../lib/investments";
import { DAYS_APART, openBillsFor, oppositeEntries, paidForOtherAmount, suggestBills } from "../lib/reconciliationAutomation";
import { CARD_DAYS_AFTER, CARD_DAYS_BEFORE, CENTS_APART, cardBillsOf, cents, matchCardCredits, matchCardPayments, mayPayCardBill, paysCardBill, type CardBill, type CardCredit, type CardEntry, type CardOfCompany, type CardPayment } from "../lib/cardPayment";
import { centsOf, settleBill, settleCardBill } from "../lib/settleBill";
import { supabase } from "../lib/supabase";
import { createTransfer, NO_ANSWER, readTied, TO_ACCOUNT } from "../lib/transfers";
import {
  fromOtherLines,
  parseStatementFile,
  savedSignatures,
  statementRowSignature,
  type StatementImportRow,
  type StatementParseResult,
} from "../lib/statementImport";

type Account = {
  id: string;
  name: string;
  kind?: string;
  opening_balance?: number | string;
};

type ExistingEntry = {
  id: string;
  description: string;
  amount: number;
  type: "income" | "expense";
  due_date: string;
  status: string;
  paid_at: string | null;
  account_id: string | null;
  credit_card_id: string | null;
  updated_at: string;
  created_at: string;
  recurrence_date: string | null;
  installment_number: number | null;
  partner_id: string | null;
  transfer_id: string | null;
  recurring_rule_id: string | null;
  installment_group_id: string | null;
  /** Only of the bill of a card, that is not an entry: it is paid with all its purchases. */
  card?: CardBill;
};

type Investment = {
  /** What the other accounts already have that may be the other side of it. */
  there: Array<ExistingEntry & { movable: boolean }>;
  /** The account where its money is, as far as it is known. */
  at: string;
  /** The open bills that were made for it, by their name: only the person knows which of the two it is. */
  planned: string[];
  /** It is in the account as an expense or an income, and Conciliação can still make a transfer of it. */
  fixable: boolean;
};

type ImportRowState = StatementImportRow & {
  selected: boolean;
  duplicate: boolean;
  /** What the line becomes: a new entry, the settlement of an open bill (its id), or nothing until the person decides. */
  choice: string;
  bills: ExistingEntry[];
  /** One already paid in the account that may be this line, on that day or on another one. */
  alike: ExistingEntry | null;
  /** Of a line that paid the bill of a card, or that may have: which one. */
  card: CardPayment | null;
  /** Of a line that the limit of a card paid, or of the money that came from it. */
  credit: CardCredit | null;
  /** Of a line that puts money in an investment, or takes it back. */
  invest: Investment | null;
  /** The person decided it on the line itself. */
  byHand: boolean;
  /** What it is in the account, when it is already there. */
  already: ExistingEntry | null;
  /** There was something to decide: the field stays, also after what it offered is gone. */
  asked: boolean;
};

const NEW = "__new__";
const REVIEW = "__review__";

/** Where the other side of a line goes to, when it is a transfer. */
const movesTo = (choice: string) => (choice.startsWith(TO_ACCOUNT) ? choice.slice(TO_ACCOUNT.length) : "");

/** What a line of an investment becomes by itself. */
const investedIn = ({ there, planned, at }: Investment) =>
  at && !planned.length && !there.some(({ account_id }) => account_id === at) ? TO_ACCOUNT + at : REVIEW;

/** How many transfers are written at the same time. */
const AT_ONCE = 6;

/** What the import is going to write. A line to review is not, even when it was selected before. */
const goesIn = (row: ImportRowState) => row.selected && !row.duplicate && row.choice !== REVIEW;

const paidOn = (entry: ExistingEntry) => settledDate(entry.paid_at) ?? entry.due_date;
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000;
/** The lines that pay one bill of a card together: it is settled on the day of the last one, for what they add up to. */
const lastDay = (rows: ImportRowState[]) => rows.map(({ date }) => date).sort().reverse()[0];
const addedUp = (rows: ImportRowState[]) => rows.reduce((sum, { amount }) => sum + cents(amount), 0) / 100;
const listed = new Intl.ListFormat("pt-BR", { type: "conjunction" });
const sameValue = (row: StatementImportRow, { amount }: ExistingEntry) => Number(amount).toFixed(2) === row.amount.toFixed(2);

/** The bill of a card among the ones that a line can settle. */
const asBill = (card: CardBill): ExistingEntry => ({
  id: card.id, description: card.description, amount: card.amount, type: "expense", due_date: card.due_date, status: "pending", paid_at: null,
  account_id: card.account_id, credit_card_id: card.cardId, updated_at: "", created_at: "", recurrence_date: null, installment_number: null,
  partner_id: null, transfer_id: null, recurring_rule_id: null, installment_group_id: null, card,
});

const ENTRY_COLUMNS = "id, description, amount, type, due_date, status, paid_at, account_id, credit_card_id, updated_at, created_at, recurrence_date, installment_number, partner_id, transfer_id, recurring_rule_id, installment_group_id";

/** The day some days away from another one. */
function dayFrom(day: string, days: number) {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Without it, the balance of the account is not the one of the bank. `unsure` when no answer says whether it was saved. */
const notWritten = (bill: CardBill, difference: number, unsure = false) => {
  const [what, entry] = [`A diferença de ${money.format(Math.abs(difference))} da ${bill.description}`, `crie um lançamento de ${difference > 0 ? "saída" : "entrada"} para o saldo ficar igual ao do banco`];
  return unsure ? `${what} pode não ter sido gravada: procure “${centsOf(bill)}” em Lançamentos e, se não estiver lá, ${entry}.` : `${what} não foi gravada: ${entry}.`;
};

type Props = {
  open: boolean;
  companyId: string;
  accounts: Account[];
  /** Of the customers and suppliers, by id: bills of the same name are told apart by them. */
  partnerNames: Map<string, string>;
  /** A new one, made here for the investments. */
  onAccountCreated: (account: Account) => void;
  onClose: () => void;
  onImported: () => Promise<void> | void;
};


export function StatementImportDialog({
  open,
  companyId,
  accounts,
  partnerNames,
  onAccountCreated,
  onClose,
  onImported,
}: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const accountRef = useRef<HTMLSelectElement | null>(null);
  const [chosenAccountId, setAccountId] = useState("");
  // What the field shows is where the statement goes. One that was turned off meanwhile has to be chosen again.
  const accountId = accounts.some(({ id }) => id === chosenAccountId) ? chosenAccountId : "";
  const [rows, setRows] = useState<ImportRowState[]>([]);
  const [fileName, setFileName] = useState("");
  const [statement, setStatement] = useState<StatementParseResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [unchecked, setUnchecked] = useState(false);
  // One more for each file that is read, even with the name and the number of rows of the one before.
  const [filesRead, setFilesRead] = useState(0);
  const latestCheck = useRef(0);
  const [importing, setImporting] = useState(false);
  // The import stopped, for this reason when it is known, and how much of it was saved is still to be read.
  const interrupted = useRef<{ reason: string; refusedId?: string } | null>(null);
  /** The account of the investments: the one that is chosen now, and what the person said for each account of a bank, with which file. */
  const [investAccountId, setInvestAccountId] = useState("");
  const investedBy = useRef<Record<string, { to: string; file: number }>>({});
  const [knownInvestments, setKnownInvestments] = useState<KnownInvestments>(new Map());
  const [creatingAccount, setCreatingAccount] = useState(false);
  /** The same line for the same account, sent again because no answer came, is the same transfer. */
  const transferTries = useRef<Record<string, string>>({});
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (!open) return;
    setAccountId((current) => current || startingAccount(accounts)?.id || "");
  }, [open, accounts]);

  useEffect(() => {
    if (open) return;
    investedBy.current = {};
    transferTries.current = {};
    setInvestAccountId("");
    setRows([]);
    setFileName("");
    setStatement(null);
    setParsing(false);
    setCheckingDuplicates(false);
    setUnchecked(false);
    setImporting(false);
    setError("");
    setSuccess("");
  }, [open]);

  const partnerOf = ({ partner_id }: ExistingEntry) => partnerNames.get(partner_id ?? "") ?? "";

  /**
   * Marks the rows that are already in the account and finds the open bills that the others may have paid: without that,
   * importing could repeat them. All in one read, so that a bill settled meanwhile is not missing from the two.
   */
  async function checkDuplicates() {
    const check = ++latestCheck.current;
    const checking = Boolean(open && accountId && rows.length && supabase);
    setCheckingDuplicates(checking);
    setUnchecked(false);
    if (!checking || !supabase) return;

    const client = supabase;
    const dates = rows.map((row) => row.date).sort();
    const [first, last] = [dates[0], dates[dates.length - 1]];
    const here = `account_id.eq.${accountId}`;
    // The cards only matter when some line may have paid the bill of one.
    const ofCards = rows.some(mayPayCardBill);
    const invests = rows.map(movesInvestment), anyInvests = invests.some(Boolean);
    const [{ data: entries, error: entriesError }, reconciled, cards, purchases, elsewhere, investments, ties] = await Promise.all([
      readRows<ExistingEntry>((from, to) =>
        client
          .from("transactions")
          .select(ENTRY_COLUMNS, { count: "exact" })
          .eq("company_id", companyId)
          .or(
            `and(${here},due_date.gte.${first},due_date.lte.${last}),` +
              // Written down by hand, it may have another day than the one of the bank. And a day more on each side: the
              // database counts them in another time zone.
              `and(${here},status.eq.paid,paid_at.gte.${dayFrom(first, -DAYS_APART - 1)},paid_at.lte.${dayFrom(last, DAYS_APART + 2)}),` +
              "and(status.eq.pending,credit_card_id.is.null)",
          )
          .order("id")
          .range(from, to),
      ),
      readRows<{ transaction_id: string; statement_date: string }>((from, to) =>
        client
          .from("bank_reconciliations")
          .select("transaction_id, statement_date", { count: "exact" })
          .eq("company_id", companyId)
          .order("id")
          .range(from, to),
      ),
      ofCards
        ? client.from("credit_cards").select("id, name, default_payment_account_id").eq("company_id", companyId)
        : { data: [] as CardOfCompany[], error: null },
      ofCards
        ? readRows<CardEntry>((from, to) =>
            client
              .from("transactions")
              .select("amount, due_date, status, paid_at, account_id, credit_card_id", { count: "exact" })
              .eq("company_id", companyId)
              .not("credit_card_id", "is", null)
              .neq("status", "cancelled")
              .gte("due_date", dayFrom(first, -CARD_DAYS_BEFORE))
              .lte("due_date", dayFrom(last, CARD_DAYS_AFTER))
              .order("id")
              .range(from, to),
          )
        : { data: [] as CardEntry[], error: null },
      // The other side may have come from the statement of the other account.
      anyInvests
        ? readRows<ExistingEntry>((from, to) =>
            client
              .from("transactions")
              .select(ENTRY_COLUMNS, { count: "exact" })
              .eq("company_id", companyId)
              .eq("status", "paid")
              .neq("account_id", accountId)
              .is("credit_card_id", null)
              .gte("paid_at", dayFrom(first, -DAYS_APART - 1))
              .lte("paid_at", dayFrom(last, DAYS_APART + 2))
              .order("id")
              .range(from, to),
          )
        : { data: [] as ExistingEntry[], error: null },
      anyInvests ? readInvestments(client, companyId, accounts) : { known: new Map() as KnownInvestments, error: null },
      anyInvests ? readTied(client, companyId) : { tied: new Set<string | null>(), error: null },
    ]);
    const queryError = entriesError ?? reconciled.error ?? cards.error ?? purchases.error ?? elsewhere.error ?? investments.error ?? ties.error;
    if (check !== latestCheck.current) return;

    setCheckingDuplicates(false);
    const stop = interrupted.current;
    if (queryError) {
      setUnchecked(true);
      setError(
        `${stop ? "A importação foi interrompida. " : ""}Não foi possível conferir o que já está nesta conta. Confira de novo antes de importar, para não repetir lançamentos.`,
      );
      return;
    }

    // A purchase on a card is never a line of the account: what the bank has there is the payment of the whole bill.
    const data = entries.filter(({ credit_card_id }) => !credit_card_id);
    const companyCards = (cards.data ?? []) as CardOfCompany[];
    const cardBills = cardBillsOf(purchases.data, companyCards);
    // One that was reconciled and then opened again has its line.
    const withLine = new Map(reconciled.data.map(({ transaction_id, statement_date }) => [transaction_id, statement_date]));
    const openBills = data.filter(({ id, status }) => status === "pending" && !withLine.has(id));
    const others = new Set(data.filter((entry) => entry.account_id === accountId && !openBills.includes(entry)));

    // Of two equal lines, the one that is marked may not be the one that was sent: the other needs a transfer of its own.
    const written = new Set(data.map(({ transfer_id }) => transfer_id));
    transferTries.current = Object.fromEntries(Object.entries(transferTries.current).filter(([, id]) => !written.has(id)));
    const marked = new Set<number>();
    const already = new Map<number, ExistingEntry>();
    // The bills that this window settled, now or in a press before: they have another day and another description.
    if (stop) {
      for (const [index, row] of rows.entries()) {
        const bill = (goesIn(row) || row.duplicate) && [...others].find(({ id, status }) => id === row.choice && status === "paid");
        if (!bill || paidOn(bill) !== row.date) continue;
        marked.add(index);
        others.delete(bill);
      }
    }
    const paidNow = new Set<CardBill>();
    const unwritten = new Set<string>();
    if (stop) {
      for (const [index, row] of rows.entries()) {
        const settled = goesIn(row) || row.duplicate ? cardBills.filter(({ id }) => id === row.choice) : [];
        // All that is open in a bill is paid at once: with something open, this one was not.
        if (!settled.length || settled.some(({ paidOn }) => !paidOn)) continue;
        const payers = rows.filter((one) => one.choice === row.choice && (goesIn(one) || one.duplicate));
        const day = lastDay(payers);
        // Some of it may have been paid before: the payment that these lines made is the one of their amount.
        const apart = ({ amount }: CardBill) => Math.abs(cents(addedUp(payers)) - cents(amount));
        const [bill] = settled.filter(({ paidOn, account_id }) => paidOn === day && account_id === accountId).sort((a, b) => apart(a) - apart(b));
        if (!bill) continue;
        marked.add(index);
        paidNow.add(bill);
        // Stopped before the difference was written down. More is already in the bill, and less is an entry of that day.
        const difference = (cents(addedUp(payers)) - cents(bill.amount)) / 100;
        const written = difference < 0 && data.some((entry) => entry.type === "income" && entry.description === centsOf(bill) && cents(entry.amount) === cents(-difference) && paidOn(entry) === day);
        if (difference && apart(bill) <= CENTS_APART && !written) unwritten.add(notWritten(bill, difference));
      }
    }

    // Two equal lines are two entries: only as many are marked as there are in the account, the ones sent first.
    const inAccount = new Map<string, ExistingEntry[]>();
    for (const entry of others) {
      const signature = statementRowSignature({ ...entry, date: entry.due_date });
      inAccount.set(signature, [...(inAccount.get(signature) ?? []), entry]);
    }
    const turn = (row: ImportRowState) => (row.duplicate ? 0 : goesIn(row) ? 1 : 2);
    const inTurn = [...rows.keys()].sort((a, b) => turn(rows[a]) - turn(rows[b]));
    const saved = rows.map(savedSignatures);
    // First the ones that say the same, so that no other one takes their place.
    for (const way of [0, 1]) {
      for (const index of inTurn) {
        const signature = marked.has(index) ? undefined : saved[index][way].find((one) => inAccount.get(one)?.length);
        if (!signature) continue;
        marked.add(index);
        const entry = inAccount.get(signature)!.shift()!;
        already.set(index, entry);
        others.delete(entry);
      }
    }
    // Without any card there is no bill of one, and the line goes in as any other.
    const payments = companyCards.length
      ? matchCardPayments(rows, cardBills.filter((bill) => !paidNow.has(bill)), companyCards, accountId, (index) => marked.has(index) || invests[index])
      : rows.map(() => null);
    payments.forEach((payment, index) => payment?.state === "paid" && marked.add(index));
    const credits = matchCardCredits(rows, (index) => marked.has(index));
    const entered = rows.filter((row, index) => goesIn(row) && marked.has(index)).length;

    const paid = [...others].filter(({ status }) => status === "paid");
    const forOtherAmount = paidForOtherAmount(paid.filter(({ id, transfer_id }) => !withLine.has(id) && !transfer_id), paidOn, partnerOf);
    // The statement of the other account wrote these. And one of the days of this file that is none of its lines came from
    // somewhere else too.
    const writtenThere = new Set(elsewhere.data.filter(({ id }) => withLine.has(id)).map(({ transfer_id }) => transfer_id));
    const fromAnotherLine = fromOtherLines(data.filter(({ status }) => status === "paid"), paidOn, (entry) => movesInvestment(entry) && !writtenThere.has(entry.transfer_id) && (paidOn(entry) < first || paidOn(entry) > last));
    const alike = rows.map((row, index) => {
      if (marked.has(index)) return null;
      const [nearest] = paid
        .filter((entry) => {
          if (entry.type !== row.type || !sameValue(row, entry)) return false;
          const days = daysBetween(paidOn(entry), row.date);
          // Of one that was reconciled, the day of its line is known.
          if (!days || withLine.get(entry.id) === row.date) return true;
          return days <= DAYS_APART && !withLine.has(entry.id) && !fromAnotherLine(row, entry);
        })
        .sort((a, b) => daysBetween(paidOn(a), row.date) - daysBetween(paidOn(b), row.date));
      return nearest ?? forOtherAmount(row);
    });
    const own = rows.map((row, index) => (marked.has(index) ? [] : openBillsFor(row, openBills, partnerOf)));
    // Money put aside does not settle a bill by itself. One made for it may still be it, and is not for another line.
    const made = own.map((bills, index) => (invests[index] ? bills.filter(({ likely, named, transaction }) => likely && (named || soundsInvested(transaction))) : []));
    // Also of the lines that will wait: one of them may be the one that paid the bill.
    const suggested = suggestBills(own.map((bills, index) => (invests[index] ? made[index] : bills)), accountId);
    // What a recurrence, an installment or something else depends on cannot be a side of a transfer.
    const isMovable = (entry: ExistingEntry) => !entry.recurring_rule_id && !entry.installment_group_id && !ties.tied.has(entry.id);
    const oppositesOf = oppositeEntries(elsewhere.data.filter(({ transfer_id }) => !transfer_id).map((entry) => ({ ...entry, movable: isMovable(entry) })), paidOn);
    const where = investmentAccountOf(accountId, accounts, investments.known, rows);
    // What the person said is of the file that was open. In the next one, what was done with it speaks.
    const said = investedBy.current[accountId];
    const told = said && (said.file === filesRead || !where.known) && (!said.to || accounts.some(({ id }) => id === said.to && id !== accountId)) ? said.to : null;
    const invest = rows.map((row, index): Investment | null => {
      const entry = already.get(index);
      return invests[index]
        ? {
            there: marked.has(index) ? [] : oppositesOf(row).map(({ entry: opposite }) => opposite),
            at: told ?? where.of[index],
            planned: made[index].map(({ transaction }) => transaction.id),
            fixable: Boolean(entry && !entry.transfer_id && !withLine.has(entry.id) && isMovable(entry)),
          }
        : null;
    });
    setInvestAccountId(!anyInvests ? "" : told ?? where.account);
    setKnownInvestments(investments.known);
    const offered = own.map((bills, index) => [
      ...bills.map(({ transaction, likely }) => ({ transaction, likely })),
      ...(marked.has(index) ? [] : payments[index]?.offers ?? []).map((bill) => ({ transaction: asBill(bill), likely: true })),
    ]);
    const chosen = rows.map(({ choice }, index) => {
      // What was decided stays, and what waits goes on waiting, unless the bill is no longer there to be settled.
      if (stop) {
        if (rows[index].id === stop.refusedId) return REVIEW;
        return marked.has(index) || choice === NEW || movesTo(choice) || offered[index].some(({ transaction }) => transaction.id === choice) ? choice : REVIEW;
      }
      if (alike[index] || credits[index]) return REVIEW;
      if (invest[index]) return investedIn(invest[index]);
      const payment = payments[index];
      if (payment) {
        const { bill, state, said } = payment;
        if (state === "open" && bill && !own[index].some(({ likely }) => likely)) return bill.id;
        // An ordinary bill that has only the day and the amount in common is not what the bank says that was paid, unless
        // it is the one of the card, written down by hand.
        const pick = own[index].find(({ transaction }) => transaction.id === suggested[index]);
        const isOfCard = bill && sameValue(rows[index], asBill(bill)) && (!bill.paidOn || bill.account_id === accountId);
        const byName = pick && (pick.named || (said && !isOfCard && paysCardBill({ type: "expense", description: pick.transaction.description }, companyCards)));
        if (!pick || (isOfCard && said) || ((isOfCard || said) && !byName)) return REVIEW;
      }
      return suggested[index] ?? (offered[index].some(({ likely }) => likely) ? REVIEW : NEW);
    });
    // The lines that pay a bill together do it all, or none of them.
    const choices = chosen.map((choice, index) => {
      const { bill, together } = payments[index] ?? {};
      return together && choice === bill?.id && together.some((at) => chosen[at] !== choice) ? REVIEW : choice;
    });

    setRows((current) =>
      current.map((row, index) => ({
        ...row,
        duplicate: marked.has(index),
        selected: marked.has(index) ? false : row.duplicate ? true : row.selected,
        choice: choices[index],
        bills: offered[index].map(({ transaction }) => transaction),
        alike: alike[index],
        card: payments[index],
        credit: credits[index],
        invest: invest[index],
        byHand: Boolean(stop && row.byHand),
        already: already.get(index) ?? null,
        asked: Boolean(invest[index] || offered[index].length || alike[index] || choices[index] === REVIEW || (stop && row.asked)),
      })),
    );
    setError(
      !stop
        ? ""
        : entered
          ? `A importação foi interrompida. ${plural(entered, "lançamento já entrou e aparece", "lançamentos já entraram e aparecem")} como “Já existe nesta conta”.${[...unwritten, stop.reason].filter(Boolean).map((text) => ` ${text}`).join("")}`
          : `A importação foi interrompida e nenhum lançamento entrou. ${stop.reason || "Tente novamente."}`,
    );
    if (stop && entered) void onImported();
    interrupted.current = null;
  }

  useEffect(() => {
    interrupted.current = null;
    void checkDuplicates();
  }, [open, accountId, companyId, filesRead]);

  const selectedCount = useMemo(
    () => rows.filter(goesIn).length,
    [rows],
  );

  const moveCount = rows.filter((row) => goesIn(row) && movesTo(row.choice)).length;
  const settleCount = rows.filter((row) => goesIn(row) && row.choice !== NEW).length - moveCount;
  const investCount = rows.filter((row) => row.invest && !row.duplicate).length;
  const reviewCount = rows.filter((row) => !row.duplicate && row.choice === REVIEW).length;

  const duplicateCount = useMemo(
    () => rows.filter((row) => row.duplicate).length,
    [rows],
  );

  const totals = useMemo(() => {
    return rows.reduce(
      (result, row) => {
        if (!goesIn(row)) return result;
        if (row.type === "income") result.income += row.amount;
        else result.expense += row.amount;
        return result;
      },
      { income: 0, expense: 0 },
    );
  }, [rows]);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    // The check of the file before this one is dropped: its answer would clear what is said about this one.
    latestCheck.current += 1;
    setCheckingDuplicates(false);
    setParsing(true);
    setUnchecked(false);
    setError("");

    try {
      const result = await parseStatementFile(file);
      setFileName(file.name);
      setStatement(result);
      setRows(
        result.rows.map((row) => ({
          ...row,
          selected: true,
          duplicate: false,
          choice: NEW,
          bills: [],
          alike: null,
          card: null,
          credit: null,
          invest: null,
          byHand: false,
          already: null,
          asked: false,
        })),
      );
      // The check of the lines comes right after: until it ends, nothing is said about them.
      setCheckingDuplicates(Boolean(accountId && supabase));
      setFilesRead((count) => count + 1);
    } catch (parseError) {
      // No line is left to check. With another account chosen meanwhile, the answer about the ones of before would clear the error.
      latestCheck.current += 1;
      setCheckingDuplicates(false);
      setRows([]);
      setFileName("");
      setStatement(null);
      setError(
        parseError instanceof Error
          ? parseError.message
          : "Não foi possível ler este arquivo.",
      );
    } finally {
      // Until then, what is on the screen is still of the file before this one.
      setSuccess("");
      setParsing(false);
    }
  }

  /** The other lines that pay a bill of a card with this one, when that is what it is chosen for. */
  const partners = (all: ImportRowState[], row: ImportRowState, choice = row.choice) =>
    row.card?.bill?.id === choice ? (row.card.together ?? []).map((index) => all[index]).filter((one) => one && one.id !== row.id && !one.duplicate) : [];

  function toggleRow(id: string) {
    setRows((current) => {
      const row = current.find((one) => one.id === id);
      if (!row || row.duplicate) return current;
      const all = [row, ...partners(current, row)];
      return current.map((one) => (all.includes(one) ? { ...one, selected: !row.selected } : one));
    });
  }

  /**
   * Decides what a line becomes. A bill is paid by one line only, or by the ones that pay it together: chosen here, the
   * other one that had it is to be reviewed.
   */
  function choose(id: string, choice: string) {
    setRows((current) => {
      const chosen = current.find((row) => row.id === id);
      if (!chosen) return current;
      const together = partners(current, chosen, choice), before = partners(current, chosen);
      return current.map((row) => {
        if (row === chosen || together.includes(row)) return { ...row, choice, selected: true, byHand: true };
        const left = before.includes(row) || (choice !== NEW && !movesTo(choice) && !row.duplicate);
        return left && !movesTo(row.choice) && [choice, chosen.choice].includes(row.choice) && row.choice !== NEW ? { ...row, choice: REVIEW } : row;
      });
    });
  }

  /** The account where the money of the investments is, for all the lines that the person did not decide. The ones in doubt still wait. */
  function investIn(account: string) {
    investedBy.current[accountId] = { to: account, file: filesRead };
    setInvestAccountId(account);
    setRows((current) =>
      current.map((row) => {
        if (!row.invest || row.duplicate) return row;
        const invest = { ...row.invest, at: account };
        return row.byHand || row.alike ? { ...row, invest } : { ...row, invest, choice: investedIn(invest) };
      }),
    );
  }

  function toggleAll() {
    const selectable = selectableRows;
    const allSelected = selectable.length > 0 && selectable.every((row) => row.selected);

    setRows((current) =>
      current.map((row) =>
        selectable.includes(row) ? { ...row, selected: !allSelected } : row,
      ),
    );
  }

  async function importSelected() {
    if (!supabase || !companyId) return;

    if (!accountId) {
      setError("Escolha a conta ou caixa que receberá o extrato.");
      return;
    }

    const selected = rows.filter(goesIn);
    if (!selected.length) {
      setError("Selecione pelo menos um lançamento para importar.");
      return;
    }

    const client = supabase;
    setImporting(true);
    setError("");
    setSuccess("");

    const stopped = (reason = "", refusedId?: string) => {
      // Part of them may be saved, or all of them with only the answer lost.
      interrupted.current = { reason, refusedId };
      setImporting(false);
      return checkDuplicates();
    };

    const settledNow = new Set<string>();
    const cardsPaid = new Map<string, string>();
    const unsaved: string[] = [];
    for (const row of selected) {
      const bill = row.bills.find(({ id }) => id === row.choice);
      if (!bill || settledNow.has(bill.id)) continue;
      const payers = selected.filter(({ choice }) => choice === bill.id);
      const day = lastDay(payers);
      const settlement = { companyId, accountId, paidAt: settledOn(day), stamp: new Date().toISOString() };
      const { refused, unknown, unsaved: difference, unsure }: { refused: string | null; unknown: boolean; unsaved?: number; unsure?: boolean } = bill.card
        ? await settleCardBill(supabase, { ...settlement, bill: bill.card, paid: addedUp(payers) })
        : await settleBill(supabase, { ...settlement, bill });
      // Refused, the line waits, so that the next press does not stop at it again.
      if (refused) return unknown ? stopped() : stopped(`“${row.description}” não entrou: ${describeError(refused)}`, row.id);
      settledNow.add(bill.id);
      if (bill.card) cardsPaid.set(bill.id, day);
      if (difference && bill.card) unsaved.push(notWritten(bill.card, difference, unsure));
    }

    const moves = selected.filter(({ choice }) => movesTo(choice));
    for (let index = 0; index < moves.length; index += AT_ONCE) {
      const answers = await Promise.all(
        moves.slice(index, index + AT_ONCE).map(async (row) => {
          const other = movesTo(row.choice);
          const id = (transferTries.current[`${filesRead} ${accountId} ${row.id} ${other}`] ??= crypto.randomUUID());
          const [fromAccountId, toAccountId] = row.type === "expense" ? [accountId, other] : [other, accountId];
          const change = { fromAccountId, toAccountId, amount: cents(row.amount) / 100, paidAt: `${row.date}T12:00:00.000Z`, description: row.description };
          return { row, ...(await createTransfer(client, companyId, id, change)) };
        }),
      );
      const refused = answers.find(({ made, refused: reason }) => !made && reason !== NO_ANSWER);
      if (refused) return stopped(`“${refused.row.description}” não entrou: ${refused.refused}`, refused.row.id);
      if (answers.some(({ made }) => !made)) return stopped();
    }

    const payload = selected.filter(({ choice }) => choice === NEW).map((row) => ({
      company_id: companyId,
      type: row.type,
      description: row.description,
      amount: row.amount,
      due_date: row.date,
      status: "paid",
      paid_at: `${row.date}T12:00:00.000Z`,
      account_id: accountId,
      category_id: null,
      cost_center_id: null,
      partner_id: null,
    }));

    for (let index = 0; index < payload.length; index += 300) {
      const chunk = payload.slice(index, index + 300);
      const { error: insertError } = await supabase
        .from("transactions")
        .insert(chunk);

      if (insertError) return stopped();
    }

    await onImported();
    const sent = new Set(selected.map(({ id }) => id));
    // Another line that was waiting for the same bill has to say that it is no longer open.
    const afterPaid = (card: CardPayment | null) => {
      const paidOn = card?.bill && !card.bill.paidOn && cardsPaid.get(card.bill.id);
      return card?.bill && paidOn ? { ...card, bill: { ...card.bill, paidOn, account_id: accountId } } : card;
    };
    setRows((current) =>
      current.map((row) => {
        if (sent.has(row.id)) return { ...row, duplicate: true, selected: false };
        // Without one of the lines that paid it together, the others do not pay it any more.
        const { bill, together } = row.card ?? {};
        const alone = Boolean(together?.some((at) => goesIn(current[at]) && current[at].choice !== bill?.id));
        const card = afterPaid(row.card);
        const bills = row.bills.filter(({ id }) => !settledNow.has(id) && !(alone && id === bill?.id));
        // The bill that could be this one was paid by another line.
        const invest = row.invest && { ...row.invest, planned: row.invest.planned.filter((id) => !settledNow.has(id)) };
        return { ...row, bills, invest, card: card && alone ? { ...card, together: undefined } : card };
      }),
    );
    const settled = [
      settledNow.size > cardsPaid.size && plural(settledNow.size - cardsPaid.size, "conta em aberto", "contas em aberto"),
      cardsPaid.size > 0 && plural(cardsPaid.size, "fatura de cartão", "faturas de cartão"),
    ].filter(Boolean).join(" e ");
    setSuccess(`${plural(selected.length, "lançamento importado", "lançamentos importados")}${settled && `, com baixa em ${settled}`}${moves.length ? (moves.length === selected.length ? " como transferência" : `, ${moves.length.toLocaleString("pt-BR")} como transferência`) : ""}.${unsaved.map((text) => ` ${text}`).join("")}`);
    setImporting(false);
  }

  /** The account that a bill was planned for, when it is not this one. */
  function plannedElsewhere({ account_id }: ExistingEntry) {
    if (!account_id || account_id === accountId) return "";
    return ` · prevista em ${accounts.find(({ id }) => id === account_id)?.name ?? "outra conta"}`;
  }

  /** Why a line that paid the bill of a card, or that may have, waits for the person. */
  function whyCardWaits(row: ImportRowState) {
    const { card, amount, bills } = row;
    const bill = card?.bill;
    if (!bill) {
      return bills.length > 0
        ? "Há conta ou fatura em aberto com este valor. Se for ela, escolha a baixa."
        : "Parece o pagamento da fatura de um cartão. Se as compras dela estão em Cartões, deixe assim: a linha não entra. Se não estão, crie o lançamento.";
    }
    const which = `“${bill.description}”, com vencimento ${writtenDate(bill.due_date)},`;
    if (card.together && !bill.paidOn) return `${withOthers(row)} paga ${which} em aberto. Se for isso, escolha a baixa.`;
    const same = cents(bill.amount) === cents(amount);
    if (bill.paidOn) {
      const where = bill.account_id === accountId ? "nesta conta" : `em ${accounts.find(({ id }) => id === bill.account_id)?.name ?? "outra conta"}`;
      return `${which} já está paga ${where} em ${writtenDate(bill.paidOn)}, ${same ? "com este valor" : `por ${money.format(bill.amount)}`}. Se for a mesma, deixe assim: a linha não entra.`;
    }
    if (same) return `${which} está em aberto com este valor. Se for ela, escolha a baixa.`;
    const values = `${which} está em ${money.format(bill.amount)} no Valora, e o banco pagou ${money.format(amount)}.`;
    if (bills.some(({ id }) => id === bill.id)) return `${values} Se for ela, escolha a baixa.`;
    return amount > bill.amount
      ? `${values} Se falta alguma compra, acerte em Cartões e importe o extrato de novo. Assim como está, a linha não entra.`
      : `${values} Se ela foi paga em partes, importe um extrato que tenha todos os pagamentos ou pague a fatura em Cartões. Assim como está, a linha não entra.`;
  }

  /** "Com a linha de 05/11/2026, de R$ 1,49," */
  function withOthers(row: ImportRowState) {
    const others = (row.card?.together ?? []).map((index) => rows[index]).filter((one) => one && one.id !== row.id);
    return `Com ${others.length === 1 ? "a linha" : "as linhas"} de ${listed.format(others.map(({ date, amount }) => `${writtenDate(date)}, de ${money.format(amount)}`))},`;
  }

  /** What settling the bill of a card does, with all the lines that pay it. */
  function howCardIsPaid(row: ImportRowState, bill: CardBill) {
    const payers = [row, ...partners(rows, row)];
    const extra = (cents(addedUp(payers)) - cents(bill.amount)) / 100;
    const difference = extra && ` O banco pagou ${money.format(Math.abs(extra))} a ${extra > 0 ? "mais, e a diferença entra na fatura" : "menos, e a diferença entra como um lançamento de entrada"}.`;
    return `${payers.length > 1 ? `${withOthers(row)} paga` : "Paga"} todas as compras da fatura.${difference || ""} A baixa fica em ${writtenDate(lastDay(payers))}.`;
  }

  /** Why what the limit of a card paid does not go in, or what happens when it does. */
  function aboutCredit({ credit, type, choice }: ImportRowState) {
    const pair = credit && credit.other !== null ? rows[credit.other] : null;
    if (pair?.duplicate) {
      return credit?.side === "spent"
        ? "Foi pago com o limite do cartão de crédito, e o valor que o cartão pôs na conta já está nela. Crie este lançamento também, para o saldo ficar igual ao do banco, ou exclua aquele em Lançamentos e deixe assim."
        : `O cartão de crédito pôs este valor na conta para pagar “${pair.description}”, que já está nela. Se a compra também está na fatura do cartão, o gasto conta duas vezes: confira em Lançamentos.`;
    }
    if (pair?.alike && choice !== NEW) {
      return credit?.side === "spent"
        ? `Foi pago com o limite do cartão de crédito, e o valor que o cartão pôs na conta pode já estar nela como “${pair.alike.description}”. Se for o mesmo, crie este lançamento também, para o saldo ficar igual ao do banco, ou exclua aquele em Lançamentos e deixe assim.`
        : `O cartão de crédito pôs este valor na conta para pagar “${pair.description}”, que pode já estar nela como “${pair.alike.description}”. Se for o mesmo e a compra também está na fatura do cartão, o gasto conta duas vezes: confira em Lançamentos.`;
    }
    if (choice === NEW) {
      return `Entra como uma ${type === "income" ? "receita" : "despesa"}. ${type === "income" ? "Este dinheiro veio do cartão e é cobrado na fatura." : "Se a compra está na fatura do cartão, ela conta duas vezes."}${pair ? " Crie as duas linhas ou nenhuma, para o saldo ficar igual ao do banco." : ""}`;
    }
    if (credit?.side === "spent") return "Foi pago com o limite do cartão de crédito, que pôs este valor na conta no mesmo dia. O gasto entra pela fatura do cartão: deixe assim, e nenhuma das duas linhas entra.";
    return pair
      ? `O cartão de crédito pôs este valor na conta para pagar “${pair.description}”, no mesmo dia. Não é uma receita, e o gasto entra pela fatura do cartão: deixe assim, e nenhuma das duas linhas entra.`
      : "O cartão de crédito pôs este valor na conta, e ele é cobrado na fatura. Não é uma receita. O pagamento feito com ele não foi encontrado neste dia: confira antes de importar as outras linhas.";
  }

  /** What a line of an investment becomes, when it is not only what the field says, or why it waits. */
  function aboutInvestment({ invest, type, choice, byHand, bills }: ImportRowState) {
    const at = movesTo(choice) || invest?.at || "";
    const there = invest?.there.find(({ account_id }) => account_id === at);
    const nameOf = (account: string) => accounts.find(({ id }) => id === account)?.name ?? "outra conta";
    if (choice === NEW) return `Entra como uma ${type === "income" ? "receita" : "despesa"}. Se o dinheiro ${type === "income" ? "voltou de" : "foi para"} uma aplicação sua, escolha a transferência.`;
    if (there) {
      const same = `“${there.description}” já está em ${nameOf(at)} em ${writtenDate(paidOn(there))}, com este valor.`;
      return movesTo(choice)
        ? `${same} Se for o mesmo dinheiro, ele vai ficar lá duas vezes.`
        : there.movable
          ? `${same} Se for o mesmo dinheiro, deixe assim e importe este extrato em Conciliação, que junta os dois. Se não for, escolha a transferência.`
          : `${same} Se for o mesmo dinheiro, exclua aquele em Lançamentos antes de escolher a transferência, para ele não ficar lá duas vezes.`;
    }
    if (movesTo(choice)) return byHand || at === investAccountId ? "" : `Por este texto, o dinheiro fica em ${nameOf(at)}. Se não for isso, escolha outra conta.`;
    const bill = bills.find(({ id }) => invest?.planned.includes(id));
    if (bill) return `“${bill.description}”, com vencimento ${writtenDate(bill.due_date)}, está em aberto com este valor. Escolha a baixa ou, se o dinheiro ${type === "income" ? "voltou de" : "foi para"} uma aplicação sua, a transferência. Com ela, a conta continua em aberto.`;
    return at ? "Confira e escolha o que fazer com esta linha." : `${type === "income" ? "Tira dinheiro de" : "Guarda dinheiro em"} uma aplicação. Diga acima em qual conta ele fica.`;
  }

  /** Whether the bill that is already paid has other cents than the lines of the bank. */
  const differs = (row: ImportRowState, { bill, together }: CardPayment) =>
    Boolean(bill) && cents(addedUp(together ? together.map((index) => rows[index]) : [row])) !== cents(bill!.amount);

  function settlementOf(row: ImportRowState) {
    const bill = row.bills.find(({ id }) => id === row.choice);
    return bill?.card ? howCardIsPaid(row, bill.card) : `A baixa fica em ${writtenDate(row.date)}.`;
  }

  /** The accounts whose opening balance may count some of these lines already. After an import, what was read of them is old. */
  const early = (success ? [] : accounts)
    .filter((account) => isOpeningDoubtful(account, rows.filter((row) => row.invest && !row.duplicate && movesTo(row.choice) === account.id), knownInvestments))
    .map(({ name }) => name);
  /** What is there already counts while it can still become a transfer. What goes somewhere else does not. */
  const investedBefore = leastBefore(rows.filter((row) => row.invest && !row.byHand && (!row.duplicate || row.invest.fixable)));
  const reading = parsing || checkingDuplicates;
  const finished = Boolean(success) && selectedCount === 0;
  const selectableRows = rows.filter((row) => !row.duplicate && row.choice !== REVIEW);
  const leftOut = statement ? leftOutOfStatement(statement) : "";

  return (
    <Dialog
      open={open}
      size="lg"
      title="Importar extrato"
      description="Revise os lançamentos antes de gravar. O que já existe na mesma conta não entra de novo, e a conta ou a fatura em aberto recebe a baixa."
      busy={importing || reading || creatingAccount}
      closeOnBackdrop={rows.length === 0}
      onClose={onClose}
      note={checkingDuplicates ? "Verificando possíveis duplicados…" : leftOut || undefined}
      actions={
        finished ? (
          <button type="button" className="primary" onClick={onClose} disabled={creatingAccount}>Concluir</button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={onClose} disabled={importing || creatingAccount}>
              {success ? "Concluir" : "Cancelar"}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void (unchecked ? checkDuplicates() : importSelected())}
              disabled={importing || reading || creatingAccount || !accountId || (selectedCount === 0 && !unchecked)}
              aria-busy={importing || undefined}
            >
              {importing
                ? "Importando…"
                : unchecked
                  ? "Conferir de novo"
                  : selectedCount > 0
                    ? `Importar ${plural(selectedCount, "lançamento", "lançamentos")}`
                    : "Importar lançamentos"}
            </button>
          </>
        )
      }
    >
      <div className="form-grid">
        <label className="col-5">
          Conta ou caixa
          <select
            ref={accountRef}
            value={accountId}
            onChange={(event) => setAccountId(event.target.value)}
            disabled={importing || creatingAccount}
          >
            <option value="">Selecione</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>

        <div className="field col-7">
          <span className="field-label">Arquivo do banco</span>
          <div className="file-field">
            <InterfaceIcon name="document" />
            <div>
              <strong>{fileName || "Nenhum arquivo escolhido"}</strong>
              <small>
                {statement
                  ? `${statement.format} · ${plural(rows.length, "lançamento encontrado", "lançamentos encontrados")}`
                  : "Aceita CSV, TXT, XLS, XLSX, ODS, OFX e QFX"}
              </small>
            </div>
            <input
              ref={inputRef}
              type="file"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              accept=".csv,.txt,.tsv,.xlsx,.xls,.xlsm,.xlsb,.ods,.ofx,.qfx"
              onChange={handleFile}
              disabled={parsing || importing || creatingAccount}
            />
            <button
              type="button"
              className="ghost"
              data-autofocus
              onClick={() => inputRef.current?.click()}
              disabled={parsing || importing || creatingAccount}
              aria-busy={parsing || undefined}
            >
              {parsing ? "Lendo arquivo…" : fileName ? "Trocar arquivo" : "Escolher arquivo"}
            </button>
          </div>
        </div>
      </div>

      {accounts.length === 0 && (
        <Notice tone="warning" title="Nenhuma conta cadastrada">
          Crie pelo menos uma conta ou caixa antes de importar um extrato.
        </Notice>
      )}

      <p className="visually-hidden" role="status" aria-atomic="true">
        {statement && !reading && !success
          ? `${plural(rows.length, "lançamento encontrado", "lançamentos encontrados")}${duplicateCount ? `, ${plural(duplicateCount, "já existe", "já existem")} nesta conta` : ""}${reviewCount ? `, ${reviewCount} para revisar` : ""}. ${leftOut}`
          : ""}
      </p>
      {error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
      {success && <Notice tone="success" held>{success}</Notice>}
      {/* With something of the file already there, another account would get it again. */}
      {statement && !success && !checkingDuplicates && !unchecked && !rows.some((row) => row.duplicate || row.alike) && (
        <StatementBankNotice
          bank={statement.bank}
          accountId={accountId}
          accounts={accounts}
          onChoose={(id) => {
            setAccountId(id);
            accountRef.current?.focus();
          }}
          disabled={importing || reading || creatingAccount}
        />
      )}
      {statement && statement.sideless > 0 && !finished && (
        <Notice tone="warning" title="Confira o que entrou e o que saiu">{sidelessStatement(statement.sideless)}</Notice>
      )}

      {rows.length > 0 && (
        <>
          <MetricStrip label="Resumo da importação">
            <Metric
              label="Selecionados"
              value={selectedCount}
              note={!checkingDuplicates && [settleCount && `${settleCount} com baixa`, moveCount && `${moveCount} como transferência`, reviewCount && `${reviewCount} para revisar`].filter(Boolean).join(" · ")}
            />
            <Metric label="Entradas" value={money.format(totals.income)} />
            <Metric label="Saídas" value={money.format(totals.expense)} />
            <Metric label="Já existentes" value={checkingDuplicates ? "…" : duplicateCount} />
          </MetricStrip>

          {investCount > 0 && !checkingDuplicates && !unchecked && (
            <InvestmentField
              key={accountId}
              companyId={companyId}
              accountName={accounts.find(({ id }) => id === accountId)?.name ?? ""}
              accounts={accounts.filter(({ id }) => id !== accountId)}
              value={investAccountId}
              onChange={investIn}
              lines={investCount}
              early={early}
              onBusy={setCreatingAccount}
              since={rows.map(({ date }) => date).sort()[0]}
              least={investedBefore}
              onCreated={onAccountCreated}
              disabled={importing}
            />
          )}

          <div className="table-scroll dialog-table">
            <table>
              <thead>
                <tr>
                  <th className="check-cell">
                    <input
                      type="checkbox"
                      aria-label="Selecionar todos"
                      checked={selectableRows.length > 0 && selectableRows.every((row) => row.selected)}
                      disabled={selectableRows.length === 0 || importing}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Data</th>
                  <th>Descrição</th>
                  <th>Tipo</th>
                  <th className="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={row.duplicate ? "is-muted" : goesIn(row) ? "is-selected" : undefined}>
                    <td className="check-cell">
                      <input
                        type="checkbox"
                        checked={goesIn(row)}
                        disabled={row.duplicate || row.choice === REVIEW || importing}
                        onChange={() => toggleRow(row.id)}
                        aria-label={`Selecionar ${row.description}`}
                      />
                    </td>
                    <td className="num-date">
                      {new Date(row.date + "T12:00:00").toLocaleDateString("pt-BR")}
                    </td>
                    <td>
                      <strong>{row.description}</strong>
                      {row.duplicate && <> <Badge>Já existe nesta conta</Badge></>}
                      {row.duplicate && row.card?.state === "paid" && row.card.bill && (
                        <span className="cell-subtitle">É “{row.card.bill.description}”, com vencimento {writtenDate(row.card.bill.due_date)}, já paga em Cartões{differs(row, row.card) && ` por ${money.format(row.card.bill.amount)}`}{row.card.together ? ", em mais de um pagamento" : ""}.</span>
                      )}
                      {row.duplicate && row.invest?.fixable && (
                        <span className="cell-subtitle">Está como uma {row.type === "income" ? "receita" : "despesa"}. Importe este extrato em Conciliação para fazer dela uma transferência.</span>
                      )}
                      {!row.duplicate && !checkingDuplicates && row.asked && (
                        <>
                          {row.choice === REVIEW && <> <Badge tone="warning">Revisar</Badge></>}
                          <select
                            className="import-decision"
                            aria-label={`O que fazer com ${row.description}`}
                            value={row.choice}
                            onChange={(event) => choose(row.id, event.target.value)}
                            disabled={importing || unchecked}
                          >
                            {row.choice === REVIEW && <option value={REVIEW}>Escolha o que fazer</option>}
                            <option value={NEW}>Criar novo lançamento</option>
                            {row.bills.map((bill) => (
                              <option key={bill.id} value={bill.id}>
                                Dar baixa em {bill.description}{partnerOf(bill) && `, ${partnerOf(bill)}`} · vencimento {writtenDate(bill.due_date)}{plannedElsewhere(bill)}
                              </option>
                            ))}
                            {row.invest && accounts.filter(({ id }) => id !== accountId).map(({ id, name }) => (
                              <option key={id} value={TO_ACCOUNT + id}>Transferência {row.type === "income" ? "de" : "para"} {name}</option>
                            ))}
                          </select>
                          <span className="cell-subtitle">
                            {row.invest && !row.bills.some(({ id }) => id === row.choice) && !(row.alike && row.choice === REVIEW)
                              ? aboutInvestment(row)
                              : row.credit && (row.choice === NEW || (row.choice === REVIEW && !row.alike))
                              ? aboutCredit(row)
                              : row.choice === NEW && row.card && (row.card.said || row.bills.some(({ card }) => card))
                              ? "Entra como uma despesa. Se as compras da fatura já estão em Cartões, elas contam duas vezes."
                              : row.choice === NEW
                              ? row.bills.length > 0 ? "Há conta em aberto com este valor." : "Entra como um lançamento novo."
                              : row.choice !== REVIEW
                                ? settlementOf(row)
                                : row.alike
                                  ? `“${row.alike.description}” já está ${row.type === "income" ? "recebido" : "pago"} nesta conta, ${paidOn(row.alike) === row.date ? "neste dia" : `em ${writtenDate(paidOn(row.alike))}`} e ${sameValue(row, row.alike) ? "com este valor" : `por ${money.format(Number(row.alike.amount))}`}. Se for o mesmo, deixe assim: a linha não entra.`
                                  : row.card
                                    ? whyCardWaits(row)
                                  : row.bills.length > 0
                                    ? "Há conta em aberto com este valor. Escolha a baixa ou crie um lançamento novo."
                                    : "A conta desta linha mudou ou já teve a baixa. Confira antes de criar um lançamento."}
                          </span>
                        </>
                      )}
                    </td>
                    <td><Flow type={row.type}>{(row.already ? row.already.transfer_id : movesTo(row.choice)) ? "Transferência" : undefined}</Flow></td>
                    <td className={`amount ${row.type}`}>
                      {flowMoney(row.type, row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  );
}
