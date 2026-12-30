// TypeScript · settlementNotes.ts · how an entry was paid, under its name in the lists
import { settledDate, writtenDate } from "../lib/dates";
import { inCents } from "../lib/money";
import type { Settlement } from "../lib/settlements";
import { money } from "./ui";

type Noted = {
  entry: { type: "income" | "expense"; status: string; amount: number | string; due_date: string; paid_at: string | null; transfer_id?: string | null };
  /** Only when it was not paid for its exact amount. */
  settlement?: Settlement;
  /** In cents: what was already paid of it, while it is open. */
  paidParts?: number;
};

/** What there is to say, in short pieces for `record-meta`. Nothing for an entry paid as planned. */
export function settlementNotes({ entry, settlement, paidParts = 0 }: Noted) {
  const income = entry.type === "income";
  if (entry.status === "pending") {
    if (!paidParts) return [];
    const whole = money.format((paidParts + inCents(Number(entry.amount))) / 100);
    return [`${income ? "Já recebidos" : "Já pagos"} ${money.format(paidParts / 100)} de ${whole}`];
  }
  const day = settledDate(entry.paid_at);
  const extra = settlement && !settlement.is_part ? inCents(Number(entry.amount)) - inCents(Number(settlement.settled_amount)) : 0;
  return [
    day && day !== entry.due_date && `${entry.transfer_id ? (income ? "Entrou" : "Saiu") : income ? "Recebido" : "Pago"} em ${writtenDate(day)}`,
    extra > 0 && `${money.format(extra / 100)} de juros ou multa`,
    extra < 0 && `${money.format(-extra / 100)} de desconto`,
  ].filter((note): note is string => Boolean(note));
}
