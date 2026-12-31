// TypeScript · lib/cardBillPlan.ts · what the bill of a card adds to the purchases that are already in Valora
import { normalizeCategorizationText } from "./categorization";
import { addMonths, firstCardDueDate } from "./installments";
import { inCents } from "./money";
import type { BillLine } from "./cardBill";

/** A purchase of this card, as it is saved. */
export type SavedPart = {
  id: string;
  description: string;
  amount: number | string;
  due_date: string;
  status: string;
  installment_number: number | null;
  installment_total: number | null;
  installment_group_id: string | null;
};

export type LinePlan = {
  /**
   * `new` goes in. `saved` is already there. `alike` is one in this bill with the same value or with the same name, and
   * `elsewhere` is this installment in another bill: only the person knows whether it is the same.
   */
  state: "new" | "saved" | "alike" | "elsewhere";
  entry: SavedPart | null;
  /** The installments that are not there yet, this one included. */
  missing: number[];
};

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000;
/** Half a month: the bill is the same one even if the card changed its day. */
const near = (a: string, b: string) => daysBetween(a, b) <= 15;
/** How many days before a bill the comparison needs: the one before it. */
export const BEFORE = 46;

/** What a description says, without its installment and without what only the way of writing changes. */
export const shopName = (text: string) => normalizeCategorizationText(text.replace(/\s*\(\d{1,3}\/\d{1,3}\)\s*$/, ""));
/** The parts of a purchase may differ by the cents that were left over. */
const slack = (parts: number) => (parts > 1 ? parts : 0);

/** The due dates that a card has around one of them, the nearest to it first in time. */
export function billDates(dueDay: number, from: string, to: string) {
  const dates: string[] = [];
  for (let date = `${from.slice(0, 7)}-${String(dueDay).padStart(2, "0")}`; date <= to || dates.length === 0; date = addMonths(date, 1)) dates.push(date);
  return dates;
}

/** The bill that a file is of, on the day that the card has: the one it tells, or else the one of most of its purchases. */
export function billDue(lines: BillLine[], told: string | null, card: { closing_day: number; due_day: number }) {
  const day = String(card.due_day).padStart(2, "0");
  if (told?.length === 7) return `${told}-${day}`;
  if (told) {
    const month = `${told.slice(0, 7)}-${day}`;
    return [addMonths(month, -1), month, addMonths(month, 1)].sort((a, b) => daysBetween(a, told) - daysBetween(b, told))[0];
  }
  // The day of an installment is the one of the purchase, months before.
  const single = lines.filter(({ parts, kind }) => parts === 1 && kind === "purchase");
  const count = new Map<string, number>();
  for (const { date } of single) {
    const due = firstCardDueDate(date, card);
    count.set(due, (count.get(due) ?? 0) + 1);
  }
  const [most] = [...count].sort(([a, one], [b, other]) => other - one || b.localeCompare(a));
  if (most) return most[0];
  const [first] = lines.map(({ date, part }) => addMonths(firstCardDueDate(date, card), part - 1)).sort().reverse();
  return first;
}

const CREDIT_WORDS = /^(?:(?:estorno|cancelamento|cancelada?|desconto|credito|reembolso|devolucao|cashback|de|da|do|por|na|no|compra|tarifa|antecipacao|parcela|ajuste)\s+)+/;

/** The purchase that each credit takes from: the one it names, if there is one that it fits in. */
export function suggestCredits(lines: BillLine[]) {
  const left = new Map(lines.filter(({ kind }) => kind === "purchase").map((line) => [line.id, inCents(line.amount)]));
  const chosen: Record<string, string> = {};
  for (const credit of lines) {
    if (credit.kind !== "credit") continue;
    const value = inCents(credit.amount);
    const name = shopName(credit.shop).replace(CREDIT_WORDS, "");
    const bought = lines.filter(({ kind }) => kind === "purchase");
    const named = bought.filter(({ shop }) => shopName(shop) === name);
    // Some banks cut the names. One that is there in full is never another that only begins like it.
    const alike = named.length
      ? named
      : bought.filter(({ shop }) => {
          const other = shopName(shop);
          return Math.min(other.length, name.length) >= 4 && (other.startsWith(name) || name.startsWith(other));
        });
    const fits = alike.filter(({ id }) => left.get(id)! >= value);
    // The one of the same value was undone. Otherwise the smallest one it fits in is as good as any other.
    const [best] = fits.sort((a, b) => Number(inCents(b.amount) === value) - Number(inCents(a.amount) === value) || a.amount - b.amount);
    chosen[credit.id] = best?.id ?? "";
    if (best) left.set(best.id, left.get(best.id)! - value);
  }
  return chosen;
}

/** What is left of each purchase, in cents, after what the credits take from it. */
export function netAmounts(lines: BillLine[], credits: Record<string, string>) {
  const net = new Map(lines.filter(({ kind }) => kind === "purchase").map((line) => [line.id, inCents(line.amount)]));
  for (const line of lines) {
    const target = line.kind === "credit" ? credits[line.id] : "";
    if (target && net.has(target)) net.set(target, net.get(target)! - inCents(line.amount));
  }
  return net;
}

/** Each way of putting some of them together, the smallest first. Of many, only the first ones. */
function groupsOf<T>(all: T[]) {
  const few = all.slice(0, 8);
  return Array.from({ length: 2 ** few.length - 1 }, (_, at) => few.filter((_one, index) => (at + 1) & (1 << index))).sort((a, b) => a.length - b.length);
}

/**
 * Compares the file with what the card already has. Equal purchases are told apart by how many there are. `idsOf` gives the
 * ids that a line is sent with, to know the ones that were saved when the answer was lost. `suggested` are the credits as
 * `suggestCredits` gives them, and `decided` the ones that the person chose: only those stay where they are.
 */
export function planBill(
  lines: BillLine[],
  saved: SavedPart[],
  due: string,
  suggested: Record<string, string>,
  idsOf: (line: BillLine, part: number) => string,
  decided: Record<string, string> = {},
) {
  const pool = new Map(saved.map((entry) => [entry.id, entry]));
  const credits = { ...suggested, ...decided };
  const purchases = lines.filter(({ kind }) => kind === "purchase");
  const taken = lines.filter(({ kind }) => kind === "credit");
  const plans = new Map<string, LinePlan>();
  const waiting = () => purchases.filter(({ id }) => !plans.has(id));

  const cents = (entry: SavedPart) => inCents(Number(entry.amount));
  const full = (line: BillLine) => inCents(line.amount);
  const isPart = (entry: SavedPart, line: BillLine, part: number) =>
    shopName(entry.description) === shopName(line.shop) && (entry.installment_total ?? 1) === line.parts && (entry.installment_number ?? 1) === part;
  const worth = (entry: SavedPart, amount: number, parts: number) => Math.abs(cents(entry) - amount) <= slack(parts);
  /** With the amount of the line, or with less when the others of its group have it: a credit was taken from it. */
  const isWhole = (entry: SavedPart, line: BillLine) =>
    worth(entry, full(line), line.parts) ||
    (cents(entry) < full(line) && Boolean(entry.installment_group_id) &&
      saved.some((one) => one.id !== entry.id && one.installment_group_id === entry.installment_group_id && worth(one, full(line), line.parts)));

  const inThisBill = (line: BillLine, fits: (entry: SavedPart) => boolean) =>
    [...pool.values()]
      .filter((entry) => near(entry.due_date, due) && isPart(entry, line, line.part) && fits(entry))
      .sort((a, b) => Math.abs(cents(a) - full(line)) - Math.abs(cents(b) - full(line)))[0];
  const take = (line: BillLine, entry: SavedPart) => {
    pool.delete(entry.id);
    plans.set(line.id, { state: "saved", entry, missing: [] });
  };
  const pass = (find: (line: BillLine) => SavedPart | undefined) => {
    for (const line of waiting()) {
      const entry = find(line);
      if (entry) take(line, entry);
    }
  };

  const net = netAmounts(lines, credits);
  pass((line) => pool.get(idsOf(line, line.part)));
  pass((line) => inThisBill(line, (entry) => net.get(line.id)! > 0 && worth(entry, net.get(line.id)!, line.parts)));
  pass((line) => inThisBill(line, (entry) => worth(entry, full(line), line.parts)));
  // One that was saved with credits taken from it, which are not where they are suggested now.
  const explained = new Set<string>();
  for (const line of waiting()) {
    const free = taken.filter(({ id }) => {
      const aim = purchases.find((one) => one.id === suggested[id]);
      return decided[id] === undefined && !explained.has(id) && (!aim || shopName(aim.shop) === shopName(line.shop));
    });
    for (const together of groupsOf(free)) {
      const less = together.reduce((sum, credit) => sum + full(credit), 0);
      const entry = less < full(line) ? inThisBill(line, (one) => cents(one) === full(line) - less) : undefined;
      if (!entry) continue;
      take(line, entry);
      for (const { id } of together) {
        credits[id] = line.id;
        explained.add(id);
      }
      break;
    }
  }

  /** The credits that are inside a purchase already saved: nothing is left to do with them. */
  const settled = new Set<string>();
  for (const line of purchases) {
    const entry = plans.get(line.id)?.entry;
    if (!entry) continue;
    let less = full(line) - cents(entry);
    for (const credit of taken.filter(({ id }) => credits[id] === line.id).sort((a, b) => b.amount - a.amount)) {
      if (less <= slack(line.parts) || full(credit) > less + slack(line.parts)) continue;
      less -= full(credit);
      settled.add(credit.id);
    }
  }

  /** The other installments of the same purchase in this file: some were paid ahead. */
  const partsWith = (line: BillLine) =>
    new Set(
      purchases
        .filter((other) => other !== line && other.date === line.date && other.parts === line.parts && shopName(other.shop) === shopName(line.shop) && Math.abs(full(other) - full(line)) <= slack(line.parts))
        .map(({ part }) => part),
    );
  /** The only one that is saved of its purchase, with less than the others had: a credit was taken from it. */
  const isLowered = (entry: SavedPart, line: BillLine) =>
    cents(entry) < full(line) &&
    !saved.some((one) => one.id !== entry.id && one.installment_group_id && one.installment_group_id === entry.installment_group_id) &&
    !purchases.some((one) => one !== line && one.parts === line.parts && shopName(one.shop) === shopName(line.shop));
  /** The entry of one of the next installments: the one that was sent, of the same group, in its own bill or paid ahead. */
  const nextOf = (line: BillLine, part: number, group?: string | null) => {
    const day = addMonths(due, part - line.part);
    const own = [...pool.values()].filter((entry) => isPart(entry, line, part));
    return (
      pool.get(idsOf(line, part)) ??
      own.find((entry) => group && entry.installment_group_id === group) ??
      own.find((entry) => near(entry.due_date, day) && isWhole(entry, line)) ??
      own.find((entry) => near(entry.due_date, day) && isLowered(entry, line)) ??
      own.filter((entry) => entry.due_date < day && isWhole(entry, line)).sort((a, b) => b.due_date.localeCompare(a.due_date))[0]
    );
  };
  /** They belong to a purchase that is already there. Another equal one does not have them, but the lines of this same one do. */
  const reserve = (line: BillLine, entry: SavedPart) => {
    pool.delete(entry.id);
    const ahead = partsWith(line);
    for (let part = line.part + 1; part <= line.parts; part += 1) {
      if (ahead.has(part)) continue;
      const next = nextOf(line, part, entry.installment_group_id);
      if (next) pool.delete(next.id);
    }
  };
  for (const line of purchases) {
    const entry = plans.get(line.id)?.entry;
    if (entry) reserve(line, entry);
  }

  // What only the person can tell: this same purchase with another amount, or this installment in another bill.
  const doubts = new Map<string, Pick<LinePlan, "state" | "entry">>();
  for (const line of waiting()) {
    const here = inThisBill(line, (entry) => line.parts > 1 || (taken.length > 0 && cents(entry) < full(line)));
    if (here) {
      doubts.set(line.id, { state: "alike", entry: here });
      reserve(line, here);
      continue;
    }
    if (line.parts === 1) continue;
    const nextIn = (bill: string) => [...pool.values()].some((next) => near(next.due_date, bill) && isPart(next, line, line.part + 1) && isWhole(next, line));
    const entry = [...pool.values()].find((one) => {
      if (near(one.due_date, due) || !isPart(one, line, line.part) || !worth(one, full(line), line.parts)) return false;
      // The whole purchase is in other bills, or this installment was paid ahead. An equal purchase, made in another month, has
      // its next installment somewhere else.
      if (one.due_date > due) return !nextIn(addMonths(due, 1));
      return daysBetween(one.due_date, due) <= BEFORE && (line.part === line.parts || nextIn(due));
    });
    if (!entry) continue;
    doubts.set(line.id, { state: "elsewhere", entry });
    reserve(line, entry);
  }

  // Before the others: an installment that is already in its own bill is not taken for another purchase.
  const missing = new Map<string, number[]>();
  for (const line of waiting()) {
    const parts = [line.part];
    missing.set(line.id, parts);
    if (doubts.get(line.id)?.state === "elsewhere") continue;
    // Paid ahead, some of the next ones come in this same bill. The last one before a gap has the others after it.
    const ahead = partsWith(line);
    for (let part = line.part + 1; part <= line.parts && !ahead.has(line.part + 1); part += 1) {
      if (ahead.has(part)) continue;
      const entry = doubts.has(line.id) ? undefined : nextOf(line, part);
      if (entry) pool.delete(entry.id);
      else parts.push(part);
    }
  }

  const inBill = [...pool.values()].filter((entry) => near(entry.due_date, due));
  for (const line of waiting()) {
    const doubt = doubts.get(line.id);
    const alike = doubt ? null : inBill.find((entry) => (line.parts === 1 || (entry.installment_total ?? 1) === 1 || (entry.installment_total === line.parts && entry.installment_number === line.part)) && worth(entry, full(line), line.parts));
    plans.set(line.id, { ...(doubt ?? { state: alike ? "alike" : "new", entry: alike ?? null }), missing: missing.get(line.id)! });
  }

  // A credit of a purchase that is saved in full goes to an equal one that is still going in.
  const left = netAmounts(lines, credits);
  for (const credit of taken) {
    const target = purchases.find(({ id }) => id === credits[credit.id]);
    if (!target || decided[credit.id] !== undefined || settled.has(credit.id) || plans.get(target.id)!.state !== "saved") continue;
    const other = purchases.find((line) => plans.get(line.id)!.state === "new" && shopName(line.shop) === shopName(target.shop) && left.get(line.id)! >= full(credit));
    if (!other) continue;
    credits[credit.id] = other.id;
    left.set(other.id, left.get(other.id)! - full(credit));
  }

  return { plans, credits, settled };
}

/** Another bill of the card that has most of these purchases: the file is probably of that one. */
export function otherBill(lines: BillLine[], saved: SavedPart[], due: string) {
  const purchases = lines.filter(({ kind }) => kind === "purchase");
  const bills = new Map<string, SavedPart[]>();
  for (const entry of saved) if (!near(entry.due_date, due)) bills.set(entry.due_date, [...(bills.get(entry.due_date) ?? []), entry]);
  for (const [date, entries] of bills) {
    const free = [...entries];
    const found = purchases.filter((line) => {
      const at = free.findIndex((entry) => shopName(entry.description) === shopName(line.shop) && (entry.installment_number ?? 1) === line.part && inCents(Number(entry.amount)) === inCents(line.amount));
      return at >= 0 && free.splice(at, 1).length;
    });
    if (found.length > 1 && found.length * 2 > purchases.length) return date;
  }
  return null;
}

/** What a line saves: this installment, with what the credits took from it, and the next ones on their own bills. */
export function entriesOf(
  line: BillLine,
  { missing }: LinePlan,
  common: { company_id: string; credit_card_id: string; category_id: string | null },
  due: string,
  cents: number,
  idsOf: (line: BillLine, part: number) => string,
) {
  return missing.map((part) => ({
    ...common,
    id: idsOf(line, part),
    type: "expense" as const,
    description: line.parts > 1 ? `${line.shop} (${part}/${line.parts})` : line.shop,
    amount: part === line.part ? cents / 100 : line.amount,
    status: "pending",
    due_date: addMonths(due, part - line.part),
    installment_group_id: idsOf(line, line.part),
    installment_number: part,
    installment_total: line.parts,
  }));
}
