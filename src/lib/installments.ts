// TypeScript · lib/installments.ts · the entries of something paid in parts, as the database divides it
import { inCents } from "./money";

const written = (year: number, month: number, day: number) => new Date(Date.UTC(year, month, day)).toISOString().slice(0, 10);

/** The same day of another month, or the last one of a month that does not have it. */
export function addMonths(day: string, months: number) {
  const [year, month, date] = day.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return written(year, month - 1 + months, Math.min(date, last));
}

/** When the first part of a purchase is due: after the closing day, it goes to the next statement. */
export function firstCardDueDate(purchase: string, { closing_day, due_day }: { closing_day: number; due_day: number }) {
  const [year, month, date] = purchase.split("-").map(Number);
  const closing = month - 1 + (date > closing_day ? 1 : 0);
  return written(year, closing + (due_day > closing_day ? 0 : 1), due_day);
}

type Common = { company_id: string; type: "income" | "expense"; description: string; [column: string]: unknown };

/**
 * One entry for each part, saved all together. The cents left over go one to each of the first ones. `id` is the one of the
 * first entry and of the group: sent again, the whole group is refused.
 */
export function installmentRows(id: string, common: Common, total: number, count: number, firstDue: string) {
  const cents = inCents(total);
  const base = Math.floor(cents / count);
  return Array.from({ length: count }, (_, index) => ({
    ...common,
    id: index ? crypto.randomUUID() : id,
    description: count > 1 ? `${common.description} (${index + 1}/${count})` : common.description,
    amount: (base + (index < cents % count ? 1 : 0)) / 100,
    status: "pending",
    due_date: addMonths(firstDue, index),
    installment_group_id: id,
    installment_number: index + 1,
    installment_total: count,
  }));
}
