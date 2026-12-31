import type { SupabaseClient } from "@supabase/supabase-js";
import type { CardBill } from "./cardPayment";
import { readRows } from "./readRows";

type BillToSettle = { id: string; description: string; amount: number | string; updated_at: string };

/**
 * Settles an open bill for its own amount, at that instant and in that account. `refused` says why it was not, or is
 * null. By the database, it stays open; with no answer (`unknown`), it may have been settled all the same. Changed or
 * settled on another computer since it was read (`changed`), it stays as it is there. `stamp` is what tells this change
 * from any other.
 */
export async function settleBill(
  client: SupabaseClient,
  { companyId, accountId, bill, paidAt, stamp }: { companyId: string; accountId: string; bill: BillToSettle; paidAt: string; stamp: string },
) {
  const { data, error } = await client
    .from("transactions")
    .update({ status: "paid", paid_at: paidAt, account_id: accountId, updated_at: stamp })
    .eq("id", bill.id)
    .eq("company_id", companyId)
    .eq("status", "pending")
    .eq("amount", bill.amount)
    .eq("updated_at", bill.updated_at)
    .select("id");
  if (error) return { refused: error.message || "Sem resposta do servidor. Tente de novo em instantes.", unknown: !error.code, changed: false };
  const changed = !data?.length;
  return {
    refused: changed ? `“${bill.description}” mudou ou não está mais em aberto. Confira a linha de novo.` : null,
    unknown: false,
    changed,
  };
}

/**
 * Pays the open bill of a card, as "Pagar fatura" in Cartões does, but on the day of the bank. What it has is read again
 * just before: with a purchase more, or another amount, it is no longer what the line of the bank paid.
 */
export async function settleCardBill(
  client: SupabaseClient,
  { companyId, accountId, bill, paidAt, stamp }: { companyId: string; accountId: string; bill: CardBill; paidAt: string; stamp: string },
) {
  const open = { company_id: companyId, credit_card_id: bill.cardId, due_date: bill.due_date, status: "pending" };
  const no = "Sem resposta do servidor. Tente de novo em instantes.";
  const changed = `“${bill.description}” mudou ou não está mais em aberto. Confira a linha de novo.`;
  const { data, error } = await readRows<{ amount: number | string }>((from, to) =>
    client.from("transactions").select("amount", { count: "exact" }).match(open).order("id").range(from, to),
  );
  if (error) return { refused: error.message || no, unknown: !error.code };
  const cents = (value: number | string) => Math.round(Number(value) * 100);
  if (data.length !== bill.purchases || data.reduce((sum, { amount }) => sum + cents(amount), 0) !== cents(bill.amount)) return { refused: changed, unknown: false };

  const { data: paid, error: refusal } = await client
    .from("transactions")
    .update({ status: "paid", paid_at: paidAt, account_id: accountId, updated_at: stamp })
    .match(open)
    .select("id");
  if (refusal) return { refused: refusal.message || no, unknown: !refusal.code };
  return { refused: paid?.length ? null : changed, unknown: false };
}
