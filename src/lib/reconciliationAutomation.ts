import { readAsSaved, type StatementImportRow } from "./statementImport";

export type AutomationReconciliationRecord = {
  transaction_id: string;
  statement_reference: string | null;
  statement_date: string;
  statement_description: string;
  statement_amount: number | string;
  statement_type: "income" | "expense";
  reconciliation_mode?: "manual" | "automatic";
  automation_score?: number | null;
  automation_reason?: string | null;
};

export type CompanyLinkedBankAccount = {
  id: string;
  local_account_id: string | null;
  name: string;
};

export type CompanyBankMovement = {
  external_account_id: string;
  description: string;
  movement_type: "income" | "expense";
  amount: number | string;
  transaction_date: string;
};

export type SafeAutoMatchInput = {
  row: StatementImportRow;
  best: {
    id: string;
    description: string;
    transactionDate: string;
    score: number;
  } | null;
  secondScore: number | null;
  minimumScore: number;
  duplicateRisk: boolean;
  transferRisk: boolean;
};

export type SafeAutoMatchResult = {
  eligible: boolean;
  transactionId: string | null;
  score: number;
  reason: string;
};

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(value: string) {
  return new Set(
    normalizeText(value)
      .split(" ")
      .filter((word) => word.length >= 3),
  );
}

function similarity(a: string, b: string) {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return 0;

  let overlap = 0;
  for (const word of left) {
    if (right.has(word)) overlap += 1;
  }

  const union = new Set([...left, ...right]).size;
  return union ? overlap / union : 0;
}

function daysApart(a: string, b: string) {
  const first = new Date(a + "T12:00:00Z").getTime();
  const second = new Date(b + "T12:00:00Z").getTime();
  if (!Number.isFinite(first) || !Number.isFinite(second)) return 999;
  return Math.round(Math.abs(first - second) / 86400000);
}

function sameAmount(a: number | string, b: number | string) {
  return Math.abs(Number(a) - Number(b)) <= 0.009;
}

function looksTransferLike(description: string) {
  const normalized = normalizeText(description);
  return [
    "pix",
    "transfer",
    "transf",
    "ted",
    "doc",
    "movimentacao entre contas",
    "entre contas",
    "conta propria",
  ].some((term) => normalized.includes(term));
}

export function openFinanceExternalAccountId(row: StatementImportRow) {
  const source = row.sourceId ?? "";
  if (!source.startsWith("pluggy:")) return null;
  const [, externalAccountId] = source.split(":");
  return externalAccountId || null;
}

export function detectPotentialDuplicate(
  row: StatementImportRow,
  reference: string,
  reconciliations: AutomationReconciliationRecord[],
) {
  return reconciliations.some((item) => {
    if (!item.statement_reference || item.statement_reference === reference) {
      return false;
    }

    if (item.statement_type !== row.type) return false;
    if (!sameAmount(item.statement_amount, row.amount)) return false;
    const days = daysApart(item.statement_date, row.date);
    // With the same number of the bank it may be another one, or the same with its day changed. Zero is no number.
    if (days <= 7 && item.statement_reference === row.sourceId?.trim() && Number(row.sourceId) !== 0) return true;
    if (days > 1) return false;

    // Up to the version 1.0.49 only one of the texts of a line of a sheet was saved, and the Open Finance may give only one of them.
    // From one OFX to another the text is the same.
    const parts = row.sourceId && !/^(?:tabular-|pluggy:)/.test(item.statement_reference) ? [] : row.description.split(" • ");
    const texts = [row.description, ...parts].map((text) => readAsSaved(text, item.statement_description));
    const existing = normalizeText(item.statement_description);
    if (existing && texts.some((text) => normalizeText(text) === existing)) return true;

    return similarity(texts[0], item.statement_description) >= 0.68;
  });
}

export function detectOwnAccountTransfer(
  row: StatementImportRow,
  currentLocalAccountId: string,
  linkedAccounts: CompanyLinkedBankAccount[],
  companyFeed: CompanyBankMovement[],
) {
  const sourceExternalAccountId = openFinanceExternalAccountId(row);
  if (!sourceExternalAccountId) return false;

  const sourceLink = linkedAccounts.find(
    (account) => account.id === sourceExternalAccountId,
  );

  if (
    !sourceLink?.local_account_id ||
    sourceLink.local_account_id !== currentLocalAccountId
  ) {
    return false;
  }

  return companyFeed.some((movement) => {
    if (movement.external_account_id === sourceExternalAccountId) return false;

    const counterpartLink = linkedAccounts.find(
      (account) => account.id === movement.external_account_id,
    );

    if (
      !counterpartLink?.local_account_id ||
      counterpartLink.local_account_id === currentLocalAccountId
    ) {
      return false;
    }

    if (movement.movement_type === row.type) return false;
    if (!sameAmount(movement.amount, row.amount)) return false;

    const distance = daysApart(movement.transaction_date, row.date);
    if (distance === 0) return true;
    if (distance > 1) return false;

    return (
      looksTransferLike(row.description) ||
      looksTransferLike(movement.description) ||
      similarity(row.description, movement.description) >= 0.45
    );
  });
}

type MovedEntry = { id: string; type: "income" | "expense"; description: string; amount: number | string };

/** How far apart the two sides of a transfer are still offered, and how close they are for the person to have to look. */
const OPPOSITE_DAYS = 7;
const LIKELY_OPPOSITE_DAYS = 1;
const SAID_OPPOSITE_DAYS = 3;
const MOST_OPPOSITES = 6;

/**
 * For each line, the entries of the other accounts that may be the other side of it: the same amount going the other way,
 * the closest day first. `likely` when it would be wrong to create an entry without asking: money that only changed place
 * would count as revenue and as expense.
 */
export function oppositeEntries<Entry extends MovedEntry>(entries: Entry[], paidOn: (entry: Entry) => string) {
  const key = (type: string, amount: number | string) => `${type} ${Math.round(Number(amount) * 100)}`;
  const byAmount = new Map<string, Entry[]>();
  for (const entry of entries) {
    const same = byAmount.get(key(entry.type, entry.amount));
    if (same) same.push(entry);
    else byAmount.set(key(entry.type, entry.amount), [entry]);
  }
  return (row: StatementImportRow) =>
    (byAmount.get(key(row.type === "income" ? "expense" : "income", row.amount)) ?? [])
      .map((entry) => {
        const distance = daysApart(paidOn(entry), row.date);
        const said = looksTransferLike(row.description) && looksTransferLike(entry.description);
        return { entry, distance, likely: distance <= (said ? SAID_OPPOSITE_DAYS : LIKELY_OPPOSITE_DAYS) };
      })
      .filter(({ distance }) => distance <= OPPOSITE_DAYS)
      .sort((a, b) => a.distance - b.distance)
      .slice(0, MOST_OPPOSITES);
}

/** An entry that is still to be paid or received, whatever the account it was planned for. */
export type OpenBill = {
  id: string;
  description: string;
  type: "income" | "expense";
  amount: number | string;
  due_date: string;
  account_id: string | null;
};

/** How long after its day, and how long before it, a bill is still offered to a line of the statement. */
const LATE_DAYS = 60;
const EARLY_DAYS = 31;

/**
 * The open bills that a line of the statement may have paid, the likeliest first. `likely` are the ones that the person
 * has to look at before an entry is created: a day close to the one of the bank, a word in common with it, or more than
 * half of the name of the customer or supplier (`partnerOf`), as for the ones of another amount.
 */
export function openBillsFor<Bill extends OpenBill>(row: StatementImportRow, bills: Bill[], partnerOf: (bill: Bill) => string) {
  const said = new Set(tellingWords(row.description));
  return bills
    .filter((bill) => {
      if (bill.type !== row.type || !sameAmount(bill.amount, row.amount)) return false;
      return daysApart(bill.due_date, row.date) <= (bill.due_date <= row.date ? LATE_DAYS : EARLY_DAYS);
    })
    .map((bill) => {
      const distance = daysApart(bill.due_date, row.date);
      const alike = similarity(row.description, bill.description);
      const dateScore =
        distance === 0 ? 70 : distance === 1 ? 58 : distance === 2 ? 46 : distance <= 4 ? 32 : distance <= 7 ? 20 : 5;
      const partner = tellingWords(partnerOf(bill));
      const ofPartner = partner.filter((word) => said.has(word)).length > partner.length / 2;
      return { transaction: bill, score: dateScore + Math.round(alike * 30), likely: distance <= 7 || alike > 0 || ofPartner, named: ofPartner || tellingWords(bill.description).some((word) => said.has(word)) };
    })
    .sort((a, b) => Number(b.likely) - Number(a.likely) || b.score - a.score);
}

/** Said by the banks, and in the names of bills, of anything: how the money moved, when, and what everything is. */
const SAID_OF_ALL = new Set(
  (
    "pix ted doc tev transf transferencia pagto pgto pag pagamento pago paga recebimento recebido recebida receb enviado enviada " +
    "boleto titulo cobranca deb debito credito cred aut automatico automatica compra venda cartao conta contas fatura parcela parc " +
    "mensal valor banco bco agencia para por com das dos uma ltda eireli epp mei loja " +
    "tarifa taxa servico servicos mensalidade salario pacote posto mercado cliente fornecedor fornecedores " +
    // In a transfer, the bank of the other person.
    "itau unibanco bradesco nubank santander caixa inter sicredi sicoob safra btg pactual brasil banrisul " +
    "janeiro fevereiro marco abril maio junho julho agosto setembro outubro novembro dezembro jan fev mar abr mai jun jul ago set out nov dez"
  ).split(" "),
);
/** Some banks write the day right after the name: "ALFA TINTAS28/12". */
const plainWords = (text: string) => [...words(text.replace(/(\p{L})(\d)/gu, "$1 $2"))].filter((word) => !/^\d+$/.test(word));
const tellingWords = (text: string) => plainWords(text).filter((word) => !SAID_OF_ALL.has(word));

/** With nothing else in common, how far from the bill an amount may be: more is another bill. And with its name, how much more. */
export const CLOSE_AMOUNT = 0.2;
const MOST_EXTRA = 0.5;
/** Less than this of the bill, a line with its name is more likely something else, as a fee. */
const LEAST_PART = 0.1;
/** A bill of the next month is not what a line paid because it has the same name as the one of this month. */
const AHEAD_DAYS = 10;
const MOST_OFFERED = 6;

const dayNumber = (day: string) => Math.round(Date.parse(`${day}T12:00:00Z`) / 86400000);

/**
 * For each line, the open bills that it may have paid for another amount: a part, or with interest or a discount. Without
 * the amount to go by, it takes the name of the bill, or of its customer or supplier (`partnerOf`), to be `likely`. None
 * is ever chosen by the app: only the person knows what the difference is. What there is to know of the bills is read
 * once, for all the lines. `fits` leaves out the ones that are of no use, before the list is cut.
 */
export function otherAmountBills<Bill extends OpenBill>(bills: Bill[], partnerOf: (bill: Bill) => string, fits: (row: StatementImportRow, bill: Bill) => boolean = () => true) {
  const known = bills.map((bill) => ({
    bill,
    amount: Number(bill.amount),
    due: dayNumber(bill.due_date),
    name: tellingWords(bill.description).length,
    partner: tellingWords(partnerOf(bill)).length,
    // Named only with what is said of anything, as "DAS" or "Fatura do cartão": all of it, and a close amount.
    phrase: tellingWords(bill.description).length ? [] : plainWords(bill.description),
  }));
  /** The bills (by their place) that each word is in the name of, and in the one of the partner. */
  const named = new Map<string, number[]>();
  const ofPartner = new Map<string, number[]>();
  const note = (index: Map<string, number[]>, text: string, place: number) => {
    for (const word of tellingWords(text)) {
      const places = index.get(word);
      if (places) places.push(place);
      else index.set(word, [place]);
    }
  };
  bills.forEach((bill, place) => {
    note(named, bill.description, place);
    note(ofPartner, partnerOf(bill), place);
  });

  return (row: StatementImportRow) => {
    const day = dayNumber(row.date);
    const said = new Set(plainWords(row.description));
    const hits = [named, ofPartner].map((index) => {
      const count = new Map<number, number>();
      for (const word of tellingWords(row.description)) {
        for (const place of index.get(word) ?? []) count.set(place, (count.get(place) ?? 0) + 1);
      }
      return count;
    });
    const best: Array<{ transaction: Bill; score: number; likely: boolean }> = [];

    for (const [place, { bill, amount, due, name, partner, phrase }] of known.entries()) {
      const ahead = due - day;
      const distance = Math.abs(ahead);
      if (bill.type !== row.type || distance > (ahead > 0 ? EARLY_DAYS : LATE_DAYS) || sameAmount(amount, row.amount) || !fits(row, bill)) continue;
      const more = row.amount / amount - 1;
      const inName = (hits[0].get(place) ?? 0) / (name || 1);
      const inPartner = (hits[1].get(place) ?? 0) / (partner || 1);
      const inPhrase = phrase.length > 0 && Math.abs(more) <= CLOSE_AMOUNT && phrase.every((word) => said.has(word)) ? 0.6 : 0;
      const alike = Math.max(inName, inPartner, inPhrase);
      if (alike > 0 ? more > MOST_EXTRA : distance > 7 || Math.abs(more) > CLOSE_AMOUNT) continue;
      // Half of a name says too little: it may be only the surname, or the kind of shop.
      const likely = alike > 0.5 && ahead <= AHEAD_DAYS && row.amount >= amount * LEAST_PART;
      const score = Math.round(alike * 60) + Math.max(0, 40 - distance);
      const after = best.findIndex((other) => (likely === other.likely ? score > other.score : likely));
      if (after < 0 && best.length === MOST_OFFERED) continue;
      best.splice(after < 0 ? best.length : after, 0, { transaction: bill, score, likely });
      if (best.length > MOST_OFFERED) best.pop();
    }
    return best;
  };
}

/** How far from the day of the bank a payment may have been written down by hand. */
export const DAYS_APART = 7;

/**
 * For each line, the payment that may be it, already written down for another amount: a bill paid on another day than its
 * own, settled for what it was worth, without the interest or the discount.
 */
export function paidForOtherAmount<Entry extends OpenBill>(entries: Entry[], paidOn: (entry: Entry) => string, partnerOf: (entry: Entry) => string) {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  // On its own day it is not a bill that was late: it may be another purchase in the same place.
  const others = entries.filter((entry) => paidOn(entry) !== entry.due_date).map((entry) => ({ ...entry, due_date: paidOn(entry) }));
  const offer = otherAmountBills(
    others,
    partnerOf,
    (row, { amount, due_date }) => daysApart(due_date, row.date) <= DAYS_APART && Math.abs(row.amount / Number(amount) - 1) <= CLOSE_AMOUNT,
  );
  return (row: StatementImportRow) => {
    const found = offer(row).find(({ likely }) => likely);
    return found ? byId.get(found.transaction.id) ?? null : null;
  };
}

type OfferedBill = { transaction: OpenBill; score: number; likely: boolean; named: boolean };

/**
 * The bill to suggest to each line, given what `openBillsFor` offers to all of them. None when two bills are as good for
 * the line, when the day and the words say too little, when the line names another one, when it was planned for another account or when another line may
 * be the one that paid it: then the person decides.
 */
export function suggestBills(lines: OfferedBill[][], accountId: string) {
  const picks = lines.map((offered) => {
    const [best, second] = offered.filter(({ likely }) => likely);
    if (!best || (best.transaction.account_id && best.transaction.account_id !== accountId)) return null;
    if (!best.named && offered.some(({ likely, named }) => likely && named)) return null;
    const lead = second ? best.score - second.score : Number.POSITIVE_INFINITY;
    return (best.score >= 80 && lead >= 12) || (best.score >= 60 && lead >= 25) ? best : null;
  });

  return picks.map((pick, line) => {
    if (!pick) return null;
    const { id } = pick.transaction;
    const disputed = lines.some((offered, other) => {
      if (other === line || (picks[other] && picks[other].transaction.id !== id)) return false;
      const rival = offered.find(({ transaction, likely }) => likely && transaction.id === id);
      return rival !== undefined && pick.score - rival.score < 12;
    });
    return disputed ? null : id;
  });
}

export function evaluateSafeAutoMatch({
  row,
  best,
  secondScore,
  minimumScore,
  duplicateRisk,
  transferRisk,
}: SafeAutoMatchInput): SafeAutoMatchResult {
  if (!best) {
    return {
      eligible: false,
      transactionId: null,
      score: 0,
      reason: "Nenhum lançamento compatível encontrado.",
    };
  }

  if (duplicateRisk) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Possível duplicidade detectada.",
    };
  }

  if (transferRisk) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Possível transferência entre contas próprias.",
    };
  }

  const dateDistance = daysApart(best.transactionDate, row.date);
  const descriptionScore = similarity(row.description, best.description);
  const lead =
    secondScore === null ? Number.POSITIVE_INFINITY : best.score - secondScore;

  if (best.score < minimumScore) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: `Confiança ${best.score}% abaixo do mínimo de ${minimumScore}%.`,
    };
  }

  if (dateDistance > 1) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Datas distantes demais para automação.",
    };
  }

  if (descriptionScore < 0.7) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Descrição exige revisão humana.",
    };
  }

  if (Number.isFinite(lead) && lead < 15) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Há mais de uma correspondência próxima.",
    };
  }

  return {
    eligible: true,
    transactionId: best.id,
    score: best.score,
    reason: `Mesmo valor, data próxima e descrição compatível (${best.score}%).`,
  };
}
