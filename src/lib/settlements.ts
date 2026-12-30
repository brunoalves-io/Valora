// TypeScript · lib/settlements.ts · settling a bill on the day, in the account and for the amount it was paid, and undoing it
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeError, NO_ACCESS, PART_OF_BILL } from "../components/ui/text";
import { readRows } from "./readRows";
import { settleBill } from "./settleBill";

/** A payment that was not of the exact amount of the bill. The entry has what was paid. */
export type Settlement = {
  transaction_id: string;
  /** Of a part: the bill it was taken from, while that exists. */
  bill_id: string | null;
  is_part: boolean;
  settled_amount: number | string;
};

export type Bill = { id: string; description: string; amount: number | string; account_id: string | null; updated_at: string };

/** One try of the person. Sent again as it is, because no answer came, it is not made twice. */
export type Attempt = { id: string; stamp: string; paidAt: string; accountId: string; amount: number; keepRestOpen: boolean };

/**
 * `done`, or why not. `stale` when what is on the screen is no longer so, and has to be read again. `entryId` is the entry
 * that was paid, when the bill was settled for another amount: the bill itself, or the part of it.
 */
type Answer = { done: true; entryId?: string } | { done: false; refused: string; stale: boolean };

export const NOT_ACTIVATED =
  "Pagamento parcial, juros e desconto ainda não foram ativados no banco de dados do Valora. Por enquanto, a baixa precisa ser no valor da conta.";
export const NO_ANSWER = "Não foi possível confirmar com o servidor. Verifique sua internet e tente de novo: nada é registrado duas vezes.";
const CHANGED = "mudou em outro lugar depois que você abriu a lista, e nada foi feito agora. Confira como está e tente de novo.";

/** In a database that does not have them yet, no entry was settled so. */
const cannotTell = (error: { code?: string } | null) => Boolean(error) && !["PGRST205", "42P01"].includes(error?.code ?? "");

const sameInstant = (a: string, b: string) => new Date(a).getTime() === new Date(b).getTime();
const no = (refused: string, stale = false): Answer => ({ done: false, refused, stale });

/** Null when they could not be read: the lists keep what they say. */
export async function readSettlements(client: SupabaseClient, companyId: string) {
  const { data, error } = await readRows<Settlement>((from, to) =>
    client
      .from("transaction_settlements")
      .select("transaction_id, bill_id, is_part, settled_amount", { count: "exact" })
      .eq("company_id", companyId)
      .order("transaction_id")
      .range(from, to),
  );
  return cannotTell(error) ? null : data;
}

const inReconciliations = (client: SupabaseClient, companyId: string, entryId: string) =>
  client.from("bank_reconciliations").select("id").eq("company_id", companyId).eq("transaction_id", entryId).limit(1);
const confirmedByBank = (description: string) => `“${description}” já foi conciliado com o extrato do banco, que confirma a data e o valor.`;

/**
 * Why a paid entry cannot have another day, or another amount or be open again (`more`), or "". Asked to the database: the
 * list may not know it yet. Open by itself, a part would be a second bill, and with another amount its bill would not add up.
 */
export async function whyKept(client: SupabaseClient, companyId: string, entry: { id: string; description: string }, more: boolean) {
  const [reconciled, settlement] = await Promise.all([
    inReconciliations(client, companyId, entry.id),
    client.from("transaction_settlements").select("is_part").eq("company_id", companyId).eq("transaction_id", entry.id),
  ]);
  if (cannotTell(reconciled.error) || cannotTell(settlement.error)) return NO_ANSWER;
  if (reconciled.data?.length) return `${confirmedByBank(entry.description)} Eles não podem mudar, nem a situação.`;
  return more && settlement.data?.[0]?.is_part ? PART_OF_BILL : "";
}

/** What the lists say of each entry, by its id. */
export function settlementsByEntry(settlements: Settlement[], amounts: Map<string, number>) {
  const paidWith = new Map<string, Settlement>();
  const paidParts = new Map<string, number>();
  for (const settlement of settlements) {
    paidWith.set(settlement.transaction_id, settlement);
    if (!settlement.bill_id) continue;
    const cents = Math.round(Number(amounts.get(settlement.transaction_id) ?? settlement.settled_amount) * 100);
    paidParts.set(settlement.bill_id, (paidParts.get(settlement.bill_id) ?? 0) + cents);
  }
  return { paidWith, paidParts };
}

/** Why a change was accepted and changed nothing. `was` is how the entry was here, and `stamp` what this change would have left. */
async function whatChanged(client: SupabaseClient, companyId: string, bill: Bill, was: "pending" | "paid", stamp?: string): Promise<Answer> {
  const { data, error } = await client
    .from("transactions")
    .select("id, status, updated_at")
    .eq("id", bill.id)
    .eq("company_id", companyId);
  if (error) return no(NO_ANSWER);
  const now = data[0];
  if (!now) return no(`“${bill.description}” não existe mais. Pode ter sido excluída por outra pessoa.`, true);
  // The answer to an earlier try was lost, and it had been saved.
  if (stamp && sameInstant(now.updated_at, stamp)) return { done: true };
  if (now.status === was && sameInstant(now.updated_at, bill.updated_at)) return no(NO_ACCESS);
  return no(`“${bill.description}” ${CHANGED}`, true);
}

export async function settle(client: SupabaseClient, companyId: string, bill: Bill, attempt: Attempt): Promise<Answer> {
  const { id, stamp, paidAt, accountId, amount, keepRestOpen } = attempt;

  // With nothing to keep, it is as it always was, also in a database without the settlements.
  if (amount === Number(bill.amount)) {
    const { refused, unknown, changed } = await settleBill(client, { companyId, accountId, bill, paidAt, stamp });
    if (!refused) return { done: true };
    if (unknown) return no(NO_ANSWER);
    return changed ? whatChanged(client, companyId, bill, "pending", stamp) : no(describeError(refused));
  }

  const { data, error } = await client.rpc("settle_transaction", {
    p_transaction_id: bill.id,
    p_expected_updated_at: bill.updated_at,
    p_request_id: id,
    p_paid_at: paidAt,
    p_account_id: accountId,
    p_amount: amount,
    p_keep_rest_open: keepRestOpen,
  });
  if (!error) return { done: true, entryId: data };
  if (error.code === "PGRST202") return no(NOT_ACTIVATED);
  if (!error.code) return no(NO_ANSWER);
  if (/^bill (changed|not found)$/i.test(error.message)) return no(`“${bill.description}” ${CHANGED}`, true);
  return no(describeError(error.message, "Não foi possível dar a baixa. Tente de novo em instantes."));
}

/** The entry that a try paid, when it did get there and only its answer was lost. `unread` when that cannot be told. */
export async function paidBy(client: SupabaseClient, companyId: string, requestId: string): Promise<{ entryId?: string; unread: boolean }> {
  const { data, error } = await client
    .from("transaction_settlements")
    .select("transaction_id")
    .eq("company_id", companyId)
    .eq("request_id", requestId);
  return { entryId: data?.[0]?.transaction_id, unread: cannotTell(error) };
}

/** One try to settle a bill for a line of the bank. `requestId` is only of the ones for another amount. */
export type LineTry = { billId: string; description: string; requestId?: string; stamp: string; paidAt: string; accountId: string };

/** The entry that a try paid, however it was sent. Edited since then, it has another stamp, but the same day and account. */
export async function paidByTry(client: SupabaseClient, companyId: string, { billId, requestId, stamp, paidAt, accountId }: LineTry) {
  if (requestId) return paidBy(client, companyId, requestId);
  const { data, error } = await client.from("transactions").select("status, updated_at, paid_at, account_id").eq("id", billId).eq("company_id", companyId);
  const now = data?.[0];
  const same = now?.status === "paid" && (sameInstant(now.updated_at, stamp) || (now.account_id === accountId && sameInstant(now.paid_at, paidAt)));
  return { entryId: same ? billId : undefined, unread: Boolean(error) };
}

const leftOf = (bill: { amount: number | string }, paid: number) => (Math.round(Number(bill.amount) * 100) - Math.round(paid * 100)) / 100;

/** Paid in part, the bill has a new stamp, given by the database: with the old one, the next part would be refused. */
export async function stampAfterPart(client: SupabaseClient, companyId: string, bill: Bill, { amount }: Attempt): Promise<string | undefined> {
  const { data } = await client.from("transactions").select("amount, updated_at").eq("id", bill.id).eq("company_id", companyId);
  const now = data?.[0];
  // With another amount, it was changed on another computer too, and that has to be seen first.
  return now && Number(now.amount) === leftOf(bill, amount) ? now.updated_at : undefined;
}

/** How the bill is after that, for the list to show it even when it cannot be read again. */
export function settledAs(bill: { amount: number | string; updated_at: string }, { paidAt, accountId, amount, keepRestOpen, stamp }: Attempt, stampOfRest = bill.updated_at) {
  return keepRestOpen
    ? { amount: leftOf(bill, amount), updated_at: stampOfRest }
    : { status: "paid" as const, amount, paid_at: paidAt, account_id: accountId, updated_at: stamp };
}

/** The bill as the list has it now: a part paid just before is read again while the window is open. With another amount, it stays as it was seen. */
export function latest<Entry extends Bill & { status: string }>(bill: Entry, rows: Entry[]) {
  const now = rows.find(({ id }) => id === bill.id);
  return now && now.status === bill.status && Number(now.amount) === Number(bill.amount) ? now : bill;
}

/**
 * Opens a paid entry again, planned for `accountId`. The database gives it the amount it had before the interest or the
 * discount. Whether it is a part is asked now: what the list does not know yet would make it a second bill.
 */
export async function undoSettlement(
  client: SupabaseClient,
  companyId: string,
  entry: Bill,
  accountId = entry.account_id,
): Promise<Answer> {
  const [reconciled, settlement] = await Promise.all([
    inReconciliations(client, companyId, entry.id),
    client.from("transaction_settlements").select("bill_id").eq("company_id", companyId).eq("transaction_id", entry.id),
  ]);
  if (reconciled.error || cannotTell(settlement.error)) return no(NO_ANSWER);
  if (reconciled.data.length) {
    return no(`${confirmedByBank(entry.description)} A baixa não pode ser desfeita.`);
  }

  // Back in its bill, the part is no longer an entry. With files of its own, or its bill closed, it stays as an open one.
  const attached = settlement.data?.[0]?.bill_id ? await client.from("transaction_attachments").select("id").eq("company_id", companyId).eq("transaction_id", entry.id).limit(1) : null;
  if (attached?.error) return no(NO_ANSWER);
  if (attached && !attached.data.length) {
    const { data: joined, error: refusal } = await client.rpc("return_part_to_bill", {
      p_transaction_id: entry.id,
      p_expected_updated_at: entry.updated_at,
    });
    if (refusal) return no(refusal.code ? describeError(refusal.message) : NO_ANSWER, !refusal.code);
    if (joined) return { done: true };
  }

  const { data, error } = await client
    .from("transactions")
    .update({ status: "pending", paid_at: null, account_id: accountId, updated_at: new Date().toISOString() })
    .eq("id", entry.id)
    .eq("company_id", companyId)
    .eq("status", "paid")
    .eq("updated_at", entry.updated_at)
    .select("id");
  if (error) return no(error.code ? describeError(error.message) : NO_ANSWER, !error.code);
  return data.length ? { done: true } : whatChanged(client, companyId, entry, "paid");
}
