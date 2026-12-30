// TypeScript · lib/entryFilters.ts · what the search and the filters of Lançamentos keep, and what it adds up to
import { inCents } from "./money";

export type EntryFilters = {
  search: string;
  kind: "all" | "income" | "expense" | "transfer";
  /** By the due date, the one that the list shows and is ordered by. */
  period: "all" | "last-month" | "month" | "next-month" | "year" | "custom";
  from: string;
  to: string;
  account: string;
  category: string;
  situation: "all" | "open" | "overdue" | "paid" | "cancelled";
  tag: string;
};

/** In the place of an account or a category: the entries that have none. */
export const NONE = "none";

export const NO_FILTERS: EntryFilters = {
  search: "", kind: "all", period: "all", from: "", to: "", account: "", category: "", situation: "all", tag: "",
};

type Entry = {
  id: string;
  description: string;
  amount: number | string;
  type: "income" | "expense";
  status: "pending" | "paid" | "cancelled";
  due_date: string;
  account_id: string | null;
  category_id: string | null;
  partner_id: string | null;
  transfer_id: string | null;
};

/** "Água" is found by "agua". */
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("pt-BR");

const day = (date: Date) =>
  `${String(date.getFullYear()).padStart(4, "0")}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;

/** The first and the last day of the period, "" where it has no end. */
export function periodDays({ period, from, to }: Pick<EntryFilters, "period" | "from" | "to">, today: string): [from: string, to: string] {
  if (period === "custom") return [from, to];
  if (period === "all") return ["", ""];
  const [year, month] = today.split("-").map(Number);
  if (period === "year") return [`${today.slice(0, 4)}-01-01`, `${today.slice(0, 4)}-12-31`];
  const first = month - 1 + (period === "last-month" ? -1 : period === "next-month" ? 1 : 0);
  return [day(new Date(year, first, 1)), day(new Date(year, first + 1, 0))];
}

/** Whether something of it leaves entries out. Dates to be chosen and not filled in yet do not. */
export const isFiltering = ({ search, kind, period, from, to, account, category, situation, tag }: EntryFilters) =>
  Boolean(search.trim() || account || category || tag || from || to) || kind !== "all" || situation !== "all" || !["all", "custom"].includes(period);

/** How the amount is written, with and without the points: a search is of how it begins, as 1.5 is of 1.500,00. */
function written(amount: number | string) {
  const [whole, cents] = Math.abs(Number(amount)).toFixed(2).split(".");
  return [`${whole.replace(/\B(?=(\d{3})+$)/g, ".")},${cents}`, `${whole},${cents}`];
}

/** A day or a month as people type them, 5/1, 05/01/27 or 1/2027: as text, 5/1 would be in 25/12 and 05/10. */
function dateOf(word: string): ((date: string) => boolean) | null {
  const two = (part: string) => part.padStart(2, "0");
  const month = /^(\d{1,2})\/(\d{4})$/.exec(word);
  if (month) return (date) => date.endsWith(`/${two(month[1])}/${month[2]}`);
  const typed = /^(\d{1,2})\/(\d{1,2})(?:\/(\d{0,4}))?$/.exec(word);
  if (!typed) return null;
  const [, dayOf, monthOf, year = ""] = typed;
  const start = `${two(dayOf)}/${two(monthOf)}/`;
  return (date) => date.startsWith(start + year) || (year.length === 2 && date === `${start}20${year}`);
}

/** What does not change from one letter typed to the next. */
const texts = new WeakMap<Entry, { description: string; values: string[]; date: string }>();
function textsOf(entry: Entry) {
  let known = texts.get(entry);
  if (!known) texts.set(entry, known = { description: plain(entry.description), values: written(entry.amount), date: entry.due_date.split("-").reverse().join("/") });
  return known;
}

/** Each word typed must be in the entry: in the text, in the name of the partner, at the start of the amount or in the date. */
function searchOf(search: string, partnerNames: Map<string, string>) {
  const words = plain(search).split(/\s+/).map((word) => word.replace(/^([+\-−]?)r\$/, "$1")).filter((word) => /[^+\-−]/.test(word));
  if (!words.length) return () => true;
  const amounts = words.map((word) => {
    const amount = word.replace(/^[+\-−]/, "");
    if (!/^[\d.,]*\d[\d.,]*$/.test(amount)) return null;
    // With the point of the numeric keypad, as the amounts of the forms are taken too.
    return [amount, ...(/^\d+\.\d{1,2}$/.test(amount) ? [amount.replace(".", ",")] : [])];
  });

  const dates = words.map(dateOf);
  const partners = new Map([...partnerNames].map(([id, name]) => [id, plain(name)]));

  return (entry: Entry) => {
    const { description, values, date } = textsOf(entry);
    const partner = partners.get(entry.partner_id ?? "") ?? "";
    return words.every((word, at) =>
      description.includes(word) ||
      partner.includes(word) ||
      amounts[at]?.some((amount) => values.some((value) => value.startsWith(amount))) ||
      dates[at]?.(date));
  };
}

export function matcherOf(
  filters: EntryFilters,
  { today, partnerNames, tagsOf }: { today: string; partnerNames: Map<string, string>; tagsOf: Map<string, string[]> },
) {
  const { kind, account, category, situation, tag } = filters;
  const [from, to] = periodDays(filters, today);
  const found = searchOf(filters.search, partnerNames);

  return (entry: Entry) =>
    (kind === "all" || (kind === "transfer" ? Boolean(entry.transfer_id) : entry.type === kind && !entry.transfer_id)) &&
    (!from || entry.due_date >= from) &&
    (!to || entry.due_date <= to) &&
    (!account || (entry.account_id ?? NONE) === account) &&
    // A transfer has no category, and is not missing one.
    (!category || (category === NONE ? !entry.category_id && !entry.transfer_id : entry.category_id === category)) &&
    (situation === "all" ||
      (situation === "overdue" ? entry.status === "pending" && entry.due_date < today : entry.status === (situation === "open" ? "pending" : situation))) &&
    (!tag || (tagsOf.get(entry.id) ?? []).includes(tag)) &&
    found(entry);
}

/** Revenue and expense of the entries, and how many of them are neither: transfers, and what was cancelled. */
export function totalsOf(entries: Entry[]) {
  const totals = { income: 0, expense: 0, transfers: 0, cancelled: 0 };
  for (const entry of entries) {
    if (entry.status === "cancelled") totals.cancelled += 1;
    else if (entry.transfer_id) totals.transfers += 1;
    else totals[entry.type] += inCents(Number(entry.amount));
  }
  return { ...totals, income: totals.income / 100, expense: totals.expense / 100 };
}
