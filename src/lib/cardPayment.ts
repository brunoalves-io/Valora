// TypeScript · lib/cardPayment.ts · the line of a bank statement that paid the bill of a card, and which bill it was
import { settledDate } from "./dates";
import { plain, type StatementImportRow } from "./statementImport";

type Line = Pick<StatementImportRow, "date" | "description" | "amount" | "type">;

/** In small letters and only words. A letter that was lost with its accent, as in CART?O, is a "_". */
export const wordsOf = (text: string) =>
  plain(text.replace(/[*x•]{2,}\s*(?=\d{4}(?!\d))/gi, " final ").replace(/Ã[\u0080-\uffff]|\uFFFD+|(?<=\p{L})\?+(?=\p{L})/gu, "_"))
    .replace(/[^a-z0-9_]+/g, " ")
    .trim();

const BILL = /\bfat(?:uras?)?\b/;
const CARD = /\b(?:cart(?:[a_]+o|[o_]+es)|itaucard|credicard|bradescard|ourocard|hipercard|mastercard|visa|amex)\b/;
/** Cut short, "cart" may also be of a registry office. */
const CREDIT_CARD = /\bcart(?:[a_]+o|[o_]+es)?(?: de)? cr[e_]*d(?:ito)?\b/;
const PAID = /\b(?:pagamentos?|pagto|pgto|pagt|pag|pg|pag[oa]s?|gastos|quitacao|liquidacao|d[e_]+b(?:ito)?)\b/;
/** What is bought with a card, what it costs to have one, and the cards that have no bill. Porto Seguro has a card. */
const NOT_A_BILL =
  /^(?:juros|iof|multa|encargos?)\b|\b(?:compras?|saques?|anuid(?:ade)?|tar(?:ifa)?|taxa|estorno|recarga|vendas?|recebi\w*|maquin\w*|aluguel|emprestimo|visitas?)\b|(?<!\bporto )\bseg(?:uro)? (?:d[eo] )?cart|\bcart\S* (?:pre|vale|presente|alimentacao|refeicao|transporte|combustivel)\b/;
/** The same, when nothing is said of a bill: a debit card has none, and one may be paid with interest. */
const NOT_WITHOUT_BILL = /\b(?:juros|iof)\b|\bcart\S* (?:de )?d[e_]+b(?:ito)?\b(?! (?:em|aut))/;
/** The sales of the card machine received before their day. A payment made early is another thing. */
const ADVANCE = /(?<!\bpa?g\w*\b.*)\bantecip\w*\b(?! (?:d[eo] )?pa?g)/;
/** Said of any payment, and the names of the banks and of the cards. With any other word, "fatura" may be the one of the phone. */
const SAID_OF_ALL = new Set(
  (
    "a o e de da do das dos em no na com por para via ao sua seu meu minha conta cta corrente cc saldo app internet mobile banking " +
    "antecipado antecipada antecipacao efetuado efetuada realizado realizada enviado enviada agendado agendada automatico automatica autom aut eletronico eletron parcial total minimo integral mensal " +
    "venc vcto vencto vencimento ref card credito cred banco bco bank sa boleto titulo cobranca bol tit pix ted final digital " +
    "nubank nu int free carbon itau unibanco uniclass personnalite bradesco santander caixa cef inter c6 btg pactual brasil bb sicredi sicoob safra neon pan will digio " +
    "next original mercado pago picpay xp porto seguro bv banrisul elo master american express platinum gold black internacional nacional empresarial " +
    "janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro jan fev mar abr mai jun jul ago set out nov dez"
  ).split(" "),
);
/** A long number beside one of these is of the card, or of the payment. */
const BANK = /\b(?:nubank|itau|unibanco|bradesco|santander|caixa|inter|c6|btg|banco do brasil|sicredi|sicoob|safra|neon|digio|picpay|xp|bv|banrisul|mercado pago|porto seguro)\b/;
const ALL_KNOWN = [BILL, CARD, PAID].map(({ source }) => new RegExp(source, "g"));

/** A day, a month or a year, whole or cut short. Any other long number is of a document, as the invoice of a supplier. */
const IS_DATE = /^(?:\d{1,2}|20\d\d|(?:[0-2]\d|3[01])(?:0\d|1[0-2])(?:(?:20)?\d\d)?|(?:0\d|1[0-2])20\d\d|20\d\d(?:0\d|1[0-2])(?:[0-2]\d|3[01])?)$/;

const isSomethingElse = (words: string) => NOT_A_BILL.test(words) || (!BILL.test(words) && NOT_WITHOUT_BILL.test(words));

/** What the name of a card may have without telling which one it is. */
const OF_ANY_CARD = new Set(
  "credito cred master elo american express platinum gold black internacional nacional empresarial empresa conta digital banco bank final de do da dos das em no na e o a".split(" "),
);
type Named = Pick<CardOfCompany, "name">;
/** The words that tell a card of the company from the others. */
const namesOf = ({ name }: Named) =>
  wordsOf(name).split(" ").filter((word) => word.length > 1 && !/^\d+$/.test(word) && !OF_ANY_CARD.has(word) && ![BILL, CARD, PAID].some((known) => known.test(word)));

/** Whether nothing else is said, but for the names of the cards of the company: the name of who was paid would be there. */
function saysNothingElse(words: string, cards: Named[]) {
  const own = new Set(cards.flatMap(namesOf));
  const ofCard = BANK.test(words) || words.split(" ").some((word) => own.has(word));
  const others = ALL_KNOWN.reduce((text, known) => text.replace(known, " "), words).replace(/\bfinal \d+/g, " ");
  return others.split(" ").every((word) => !word || SAID_OF_ALL.has(word) || own.has(word) || (/\d/.test(word) && (ofCard || /\D/.test(word) || IS_DATE.test(word))) || /^[x_]+$/.test(word) || word.length === 1);
}

/**
 * Whether the line says that it paid the bill of a credit card, as each bank writes it. With the cards of the company,
 * "fatura" and the name of one of them says it too.
 */
export function paysCardBill({ type, description }: Pick<Line, "type" | "description">, cards: Named[] = []) {
  const words = wordsOf(description);
  if (type !== "expense" || isSomethingElse(words) || ADVANCE.test(words)) return false;
  if (BILL.test(words) && (CARD.test(words) || CREDIT_CARD.test(words) || /\bcart\b/.test(words))) return true;
  if (CREDIT_CARD.test(words) && PAID.test(words)) return true;
  return (BILL.test(words) || (CARD.test(words) && PAID.test(words))) && saysNothingElse(words, cards);
}

/** Whether it may have paid one without saying so, as the bank slip of a card of another bank. Only the amount can tell. */
export function mayPayCardBill({ type, description }: Pick<Line, "type" | "description">) {
  const words = wordsOf(description);
  if (type !== "expense" || isSomethingElse(words) || (ADVANCE.test(words) && !BILL.test(words))) return false;
  return /\b(?:boleto|bol|titulo|tit|cobranca|pix|ted|tev|doc|sispag|transf(?:erencia)?)\b|^(?:banco )?(?:nubank|csf|carrefour|portoseg)\b/.test(words) || [BILL, CARD, PAID].some((known) => known.test(words));
}

/** The cards that the line has the name of. */
function namedIn({ description }: Line, cards: CardOfCompany[]) {
  const said = new Set(wordsOf(description).split(" "));
  return new Set(cards.filter((card) => namesOf(card).some((word) => said.has(word))).map(({ id }) => id));
}

export type CardOfCompany = { id: string; name: string; default_payment_account_id: string | null };

/** A purchase of a card, with what its bill needs. */
export type CardEntry = {
  amount: number | string;
  due_date: string;
  status: string;
  paid_at: string | null;
  account_id: string | null;
  credit_card_id: string | null;
};

/** The purchases of a card that are paid together, open or already paid. */
export type CardBill = {
  /** The same for the bill open and paid. */
  id: string;
  cardId: string;
  description: string;
  amount: number;
  purchases: number;
  due_date: string;
  /** Where it was paid or, when it is open, the account of the card. */
  account_id: string | null;
  /** Null when it is open. */
  paidOn: string | null;
  /** The payments that it is made of: two bills with one in common are the same money. */
  payments: string[];
};

export const cents = (value: number | string) => Math.round(Number(value) * 100);
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000;

/**
 * The bills of the cards. One that was paid in two days, as when a purchase came in later, is there whole and in each of
 * its payments: the bank may have either.
 */
export function cardBillsOf(entries: CardEntry[], cards: CardOfCompany[]) {
  const cardOf = new Map(cards.map((card) => [card.id, card]));
  const bills = new Map<string, CardBill>();
  for (const { amount, due_date, status, paid_at, account_id, credit_card_id } of entries) {
    const card = cardOf.get(credit_card_id ?? "");
    if (!card || (status !== "pending" && status !== "paid")) continue;
    const paidOn = status === "paid" ? settledDate(paid_at) ?? due_date : null;
    const account = paidOn ? account_id : card.default_payment_account_id;
    const id = `card:${card.id}:${due_date}`;
    const payment = `${id}|${account}|${paidOn}`;
    for (const key of paidOn ? [payment, `${id}|${account}|paid`] : [payment]) {
      const bill = bills.get(key);
      if (!bill) {
        bills.set(key, { id, cardId: card.id, description: `Fatura ${card.name}`, amount: Number(amount), purchases: 1, due_date, account_id: account, paidOn, payments: [payment] });
        continue;
      }
      bill.amount = (cents(bill.amount) + cents(amount)) / 100;
      bill.purchases += 1;
      if (!bill.payments.includes(payment)) bill.payments.push(payment);
      if (paidOn && bill.paidOn && paidOn > bill.paidOn) bill.paidOn = paidOn;
    }
  }
  // Paid at once, the whole and its only payment are the same.
  return [...bills].filter(([key, { payments }]) => !key.endsWith("|paid") || payments.length > 1).map(([, bill]) => bill);
}

/** Less than half a month: with the same amount every month, a payment is never of the bill of another one. */
const NEAR_DAYS = 14;
/** A line that does not say what it paid has to be closer. */
const UNSAID_DAYS = 7;
/** As close to two bills as this, the person decides. */
const AS_CLOSE = 3;
/** How long after its day, and before it, an open bill of the same amount can still be chosen. */
const LATE_DAYS = 60;
const EARLY_DAYS = 31;
/** By how many cents the bank and the bill may differ: the cents of the installments are divided in another way there. */
export const CENTS_APART = 10;
/** In how many payments a bill may have been paid. */
const MOST_PARTS = 6;
/** How many days before its due date a part of a bill is paid, at the most: less than a month, or it is of the bill before. */
const PART_DAYS = 24;
/** What has to be read of the cards, before the first line and after the last one. */
export const CARD_DAYS_BEFORE = LATE_DAYS + NEAR_DAYS;
export const CARD_DAYS_AFTER = EARLY_DAYS + NEAR_DAYS;

export type CardPayment = {
  /** `paid`: it is already there. `open`: this is the bill that it pays. `ask`: only the person knows. */
  state: "paid" | "open" | "ask";
  /** Whether the bank says that it was the bill of a card, or only the amount does. */
  said: boolean;
  /** The bill that it is, or the one that it may be. */
  bill: CardBill | null;
  /** The open ones of this amount, or of this amount but for some cents. */
  offers: CardBill[];
  /** The lines that pay the bill together, by their place and with this one, when it took more than one payment. */
  together?: number[];
};

/**
 * For each line of the statement of an account, the bill of a card that it paid. Nothing when the line is not of a card.
 * `skip` is for the ones that are already known to be something else.
 */
export function matchCardPayments(lines: Line[], bills: CardBill[], cards: CardOfCompany[], accountId: string, skip: (index: number) => boolean = () => false): Array<CardPayment | null> {
  const kinds = lines.map((line, index) => (skip(index) ? null : paysCardBill(line, cards) ? "said" : mayPayCardBill(line) ? "unsaid" : null));
  const fromDue = (line: Line, { due_date }: CardBill) => daysBetween(due_date, line.date);
  const isFar = (line: Line, bill: CardBill) => Math.min(fromDue(line, bill), bill.paidOn ? daysBetween(bill.paidOn, line.date) : Infinity);
  const apart = (paid: number, bill: CardBill) => Math.abs(paid - cents(bill.amount));
  const same = (line: Line, bill: CardBill) => apart(cents(line.amount), bill) === 0;
  const close = (line: Line, bill: CardBill) => apart(cents(line.amount), bill) <= CENTS_APART;
  const isHere = ({ paidOn, account_id }: CardBill) => !paidOn || account_id === accountId;

  const names = lines.map((line, index) => (kinds[index] ? namedIn(line, cards) : new Set<string>()));
  /** The card that the line names comes before the others, and a card that it does not name comes last. */
  const naming = (index: number, { cardId }: CardBill) => (names[index].has(cardId) ? 2 : names[index].size ? 0 : 1);

  const pairs = lines
    .flatMap((line, index) => {
      const kind = kinds[index];
      if (!kind) return [];
      return bills
        .filter((bill) => close(line, bill) && isHere(bill))
        .filter((bill) => isFar(line, bill) <= (kind === "said" ? NEAR_DAYS : UNSAID_DAYS))
        // Paid in Cartões, it has the day that the person pressed the button: its own day says more.
        .map((bill) => ({ index, bill, said: kind === "said", exact: same(line, bill), naming: naming(index, bill), far: fromDue(line, bill) }));
    })
    .sort((a, b) => Number(b.said) - Number(a.said) || b.naming - a.naming || Number(b.exact) - Number(a.exact) || a.far - b.far || Number(!a.bill.paidOn) - Number(!b.bill.paidOn));

  // Each bill is paid by one line, the closest one.
  const taken = new Set<string>();
  const isFree = ({ payments }: CardBill) => !payments.some((payment) => taken.has(payment));
  const picked = new Map<number, (typeof pairs)[number]>();
  const pick = (some: typeof pairs) => {
    for (const pair of some) {
      if (picked.has(pair.index) || !isFree(pair.bill)) continue;
      picked.set(pair.index, pair);
      pair.bill.payments.forEach((payment) => taken.add(payment));
    }
  };
  // What only has the amount in common comes last: a bill paid in parts is not of a Pix that has its amount.
  const sure = pairs.filter(({ said, naming }) => said && naming);
  pick(sure);
  const inParts = paidInParts();
  pick(pairs.filter((pair) => !sure.includes(pair) && !inParts.has(pair.index)));

  return lines.map((line, index) => {
    const kind = kinds[index];
    if (!kind) return null;
    const said = kind === "said";
    const group = inParts.get(index);
    if (group) {
      const { bill, together } = group;
      const state = mayBeOfAnother(group) ? "ask" : bill.paidOn ? "paid" : "open";
      const alone = state === "ask" ? bills.filter((other) => other.id !== bill.id && paysAlone(index, other)) : [];
      return { state, said, bill, offers: [...(bill.paidOn ? [] : [bill]), ...alone], together };
    }
    const offers = bills
      .filter((bill) => {
        if (bill.paidOn || !close(line, bill)) return false;
        // With other cents, one that another line paid is not of this one, that says nothing.
        if (!said && !same(line, bill) && !isFree(bill) && picked.get(index)?.bill !== bill) return false;
        const far = daysBetween(bill.due_date, line.date);
        return far <= (kind === "unsaid" ? UNSAID_DAYS : bill.due_date <= line.date ? LATE_DAYS : EARLY_DAYS);
      })
      .sort((a, b) => Number(same(line, b)) - Number(same(line, a)) || daysBetween(a.due_date, line.date) - daysBetween(b.due_date, line.date));

    const found = picked.get(index);
    if (found) {
      const { bill, far } = found;
      const ask = (other: CardBill = bill): CardPayment => ({ state: "ask", said, bill: other, offers });
      const others = pairs.filter((other) => other.index === index && isFree(other.bill) && (other.exact || !found.exact));
      if (kind === "unsaid" || !found.naming) return ask();
      if (others.some((other) => other.naming === found.naming && other.far - far <= AS_CLOSE && !(bill.paidOn && other.bill.paidOn))) return ask();
      if (bill.paidOn) {
        // Of another day than the one of the bank, it may be of another month, or of another bill that is still open.
        const mayBeNext = line.date > bill.due_date && far > AS_CLOSE && offers.some((other) => other.cardId === bill.cardId && other.due_date > line.date && isFree(other));
        const sure = bill.paidOn === line.date || (far <= NEAR_DAYS && !mayBeNext && !others.some((other) => !other.bill.paidOn && other.naming === found.naming));
        return sure ? { state: "paid", said, bill, offers } : ask();
      }
      // The money of this day may be there already, of a bill that was paid late.
      const written = others.find((other) => other.bill.paidOn && daysBetween(other.bill.paidOn, line.date) <= AS_CLOSE);
      if (written) return ask(written.bill);
      // Before its day, with another one of the same card that is late: which of them was it?
      const late = bill.due_date > line.date && far > AS_CLOSE && offers.find((other) => other.cardId === bill.cardId && other.due_date <= line.date && isFree(other));
      return late ? ask(late) : { state: "open", said, bill, offers };
    }

    const near = bills
      .filter((bill) => isFree(bill) && isFar(line, bill) <= (kind === "said" ? NEAR_DAYS : UNSAID_DAYS) && (close(line, bill) || (said && (!names[index].size || names[index].has(bill.cardId)))))
      .sort((a, b) => Number(same(line, b)) - Number(same(line, a)) || naming(index, b) - naming(index, a) || isFar(line, a) - isFar(line, b) || Number(Boolean(a.paidOn)) - Number(Boolean(b.paidOn)));
    // One of this amount says more than a closer one of another amount.
    const bill = near[0] && !close(line, near[0]) ? offers.find(isFree) ?? near[0] : near[0];
    return said || near.length || offers.length ? { state: "ask", said, bill: bill ?? null, offers } : null;
  });

  /** Whether one of those lines has all that another bill, still open, is worth. */
  function paysAlone(index: number, bill: CardBill) {
    return !bill.paidOn && isFree(bill) && naming(index, bill) > 0 && same(lines[index], bill) && fromDue(lines[index], bill) <= EARLY_DAYS;
  }

  /** Whether what some lines paid together may be the money of another bill, as it is asked of one line that pays it all. */
  function mayBeOfAnother({ bill, together }: { bill: CardBill; together: number[] }) {
    const parts = together.map((index) => lines[index]);
    const total = parts.reduce((sum, { amount }) => sum + cents(amount), 0);
    const { date } = parts[parts.length - 1];
    const open = bills.filter((other) => other.id !== bill.id && !other.paidOn && isFree(other));
    if (together.some((index) => open.some((other) => (other.cardId === bill.cardId && fromDue(lines[index], other) < fromDue(lines[index], bill)) || paysAlone(index, other)))) return true;
    const equal = open.filter((other) => other.cardId === bill.cardId && apart(total, other) <= CENTS_APART);
    if (daysBetween(bill.due_date, date) <= AS_CLOSE) return false;
    return bill.paidOn
      ? bill.paidOn !== date && date > bill.due_date && equal.some((other) => other.due_date > date)
      : bill.due_date > date && equal.some((other) => other.due_date <= date && daysBetween(other.due_date, date) <= LATE_DAYS);
  }

  /**
   * The bills that no line paid by itself, and that some lines in a row paid together. Only the ones that say that they
   * paid a card are added up. When they can be put together in two ways, nothing is said, and they wait.
   */
  function paidInParts() {
    const free = [...lines.keys()].filter((index) => kinds[index] === "said" && !picked.has(index)).sort((a, b) => lines[a].date.localeCompare(lines[b].date) || a - b);
    const found: Array<{ bill: CardBill; together: number[]; exact: boolean }> = [];
    for (const bill of bills) {
      if (!isFree(bill) || !isHere(bill)) continue;
      const own = free.filter((index) => {
        const { date } = lines[index];
        const from = bill.paidOn && bill.paidOn < bill.due_date ? bill.paidOn : bill.due_date;
        return naming(index, bill) > 0 && (date >= bill.due_date ? isFar(lines[index], bill) <= NEAR_DAYS : daysBetween(from, date) <= PART_DAYS);
      });
      own.forEach((_first, start) => {
        let sum = cents(lines[own[start]].amount);
        for (let end = start + 1; end < Math.min(own.length, start + MOST_PARTS); end += 1) {
          sum += cents(lines[own[end]].amount);
          // The last one completes the bill, near its day.
          if (apart(sum, bill) <= CENTS_APART && isFar(lines[own[end]], bill) <= NEAR_DAYS) found.push({ bill, together: own.slice(start, end + 1), exact: !apart(sum, bill) });
        }
      });
    }
    const meets = (a: (typeof found)[number], b: (typeof found)[number]) =>
      a.together.some((index) => b.together.includes(index)) || a.bill.payments.some((payment) => b.bill.payments.includes(payment));
    const groups = new Map<number, (typeof found)[number]>();
    for (const one of found) {
      if (found.some((other) => other !== one && (other.exact || !one.exact) && meets(one, other))) continue;
      one.together.forEach((index) => groups.set(index, one));
      one.bill.payments.forEach((payment) => taken.add(payment));
    }
    return groups;
  }
}

/** What the bank says when the limit of the card pays a Pix or a slip: the money comes into the account, and goes out. */
const ADDED_BY_CARD = /\bvalor adicionado\b.*\b(?:cart(?:[a_]+o|[o_]+es)|cr[e_]+dito)\b|\b(?:pix|boleto) (?:no|com|via|pelo) (?:cart[a_]+o(?: de)? )?cr[e_]+dito\b/;
const RECEIVED = /\b(?:vendas?|receb\w*|maquin\w*|estorno|devol\w*|reembolso|cancel\w*)\b/;
const WENT_OUT = /\b(?:pix|boleto|bol|titulo|transf(?:erencia)?|ted|pagamentos?|pagto|pgto|pag)\b/;

export type CardCredit = {
  /** What the card put in the account, or what was paid with it. */
  side: "added" | "spent";
  /** The place of the other one, or null when it is not in the file. */
  other: number | null;
};

/** Whether the line is the money that the limit of a card put in the account. */
export function isAddedByCard({ type, description }: Pick<Line, "type" | "description">) {
  const words = wordsOf(description);
  return type === "income" && ADDED_BY_CARD.test(words) && !RECEIVED.test(words);
}

/**
 * The lines of what was paid from the account with the limit of a card. The purchase is in the bill of the card: here the
 * same money comes in and goes out, and neither of the two is an income or an expense. Nothing is said of the ones to
 * `skip`, that are already there, but they are still the other one of a pair.
 */
export function matchCardCredits(lines: Line[], skip: (index: number) => boolean = () => false): Array<CardCredit | null> {
  const found = lines.map((line): CardCredit | null => (isAddedByCard(line) ? { side: "added", other: null } : null));
  const kindOf = ({ description }: Line) => /\b(?:pix|boleto)\b/.exec(wordsOf(description))?.[0];
  const oldestFirst = !lines.length || lines[0].date <= lines[lines.length - 1].date;
  const added = [...lines.keys()].filter((index) => found[index]).sort((a, b) => Number(skip(a)) - Number(skip(b)));
  for (const index of added) {
    // Of two with the same amount on the same day: the one that is there or not as this one, that is a Pix or a slip as this
    // one says, and that is beside it, after the money came in.
    const after = (at: number) => at > index === oldestFirst;
    const [other] = [...lines.keys()]
      .filter((at) => !found[at] && lines[at].type === "expense" && lines[at].date === lines[index].date && cents(lines[at].amount) === cents(lines[index].amount) && WENT_OUT.test(wordsOf(lines[at].description)) && !paysCardBill(lines[at]))
      .sort((a, b) =>
        Number(skip(b) === skip(index)) - Number(skip(a) === skip(index)) ||
        Number(kindOf(lines[b]) === kindOf(lines[index])) - Number(kindOf(lines[a]) === kindOf(lines[index])) ||
        Math.abs(a - index) - Math.abs(b - index) ||
        Number(after(b)) - Number(after(a)));
    if (other === undefined) continue;
    found[index] = { side: "added", other };
    found[other] = { side: "spent", other: index };
  }
  return found.map((one, index) => (skip(index) ? null : one));
}
