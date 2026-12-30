import type { SupabaseClient } from "@supabase/supabase-js";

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
