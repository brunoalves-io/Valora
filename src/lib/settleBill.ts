import type { SupabaseClient } from "@supabase/supabase-js";

type BillToSettle = { id: string; description: string; amount: number | string; updated_at: string };

/**
 * Settles an open bill on the day and in the account of the bank. `refused` says why it was not, or is null. By the
 * database, it stays open; with no answer (`unknown`), it may have been settled all the same. Changed or settled on another computer since it was
 * read, it stays as it is there. `stamp` is what tells this change from any other.
 */
export async function settleBill(
  client: SupabaseClient,
  { companyId, accountId, bill, paidOn, stamp }: { companyId: string; accountId: string; bill: BillToSettle; paidOn: string; stamp: string },
) {
  const { data, error } = await client
    .from("transactions")
    .update({ status: "paid", paid_at: `${paidOn}T12:00:00Z`, account_id: accountId, updated_at: stamp })
    .eq("id", bill.id)
    .eq("company_id", companyId)
    .eq("status", "pending")
    .eq("amount", bill.amount)
    .eq("updated_at", bill.updated_at)
    .select("id");
  if (error) return { refused: error.message || "Sem resposta do servidor. Tente de novo em instantes.", unknown: !error.code };
  return {
    refused: data?.length ? null : `“${bill.description}” mudou ou não está mais em aberto. Confira a linha de novo.`,
    unknown: false,
  };
}
