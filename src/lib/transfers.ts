// TypeScript · lib/transfers.ts · money that goes from one account of the company to another: two entries, always written together
import type { SupabaseClient } from "@supabase/supabase-js";
import { describeError } from "../components/ui/text";
import { settledDate } from "./dates";
import { readRows } from "./readRows";
import { NO_ANSWER } from "./settlements";

export { NO_ANSWER };

export type TransferSide = {
  id: string;
  transfer_id: string;
  type: "income" | "expense";
  description: string;
  amount: number | string;
  paid_at: string;
  account_id: string;
  updated_at: string;
};

/** What left one account (`from`) and what arrived in the other (`to`). */
export type Transfer = { from: TransferSide; to: TransferSide; /** The sides that a bank statement already confirmed. */ reconciled: Set<string> };

export type TransferChange = { fromAccountId: string; toAccountId: string; amount: number; /** Null keeps the day of each side. */ paidAt: string | null; /** Null keeps the text of each side. */ description: string | null };

/** What a line of a statement becomes when the other side is to be created in an account: this, and the id of the account. */
export const TO_ACCOUNT = "transfer:account:";

/** How far from each other two entries can be and still be offered as the sides of one transfer. */
const LINK_DAYS = 7;

const SIDE_COLUMNS = "id, transfer_id, type, description, amount, paid_at, account_id, updated_at";
const CHANGED = "Esta transferência mudou em outro lugar depois que você a abriu, e nada foi salvo ainda. Confira os campos e salve de novo.";
const ALREADY_MADE = "A transferência já tinha sido registrada na tentativa anterior, com os dados daquela vez. Ela está na lista: se precisar, edite por lá.";
export const TRANSFER_GONE = "Esta transferência não existe mais. Ela pode ter sido excluída por outra pessoa.";

const refusal = (error: { code?: string; message: string }) => (error.code ? describeError(error.message) : NO_ANSWER);

/** Where the other side of each transfer is, by the id of the transfer. Null when it could not be read: the list keeps what it says. */
export async function readTransferAccounts(client: SupabaseClient, companyId: string) {
  const { data, error } = await readRows<Pick<TransferSide, "id" | "transfer_id" | "type" | "account_id">>((from, to) =>
    client
      .from("transactions")
      .select("id, transfer_id, type, account_id", { count: "exact" })
      .eq("company_id", companyId)
      .not("transfer_id", "is", null)
      .order("id")
      .range(from, to),
  );
  if (error) return null;
  const transfers = new Map<string, { from?: string; to?: string; ids: string[] }>();
  for (const { id, transfer_id, type, account_id } of data) {
    const transfer = transfers.get(transfer_id) ?? { ids: [] };
    transfer[type === "expense" ? "from" : "to"] = account_id;
    transfer.ids.push(id);
    transfers.set(transfer_id, transfer);
  }
  return transfers;
}

/** The two sides as they are now, or why they cannot be shown. */
export async function readTransfer(client: SupabaseClient, companyId: string, transferId: string): Promise<{ transfer: Transfer } | { refused: string }> {
  const { data, error } = await client.from("transactions").select(SIDE_COLUMNS).eq("company_id", companyId).eq("transfer_id", transferId).order("type").overrideTypes<TransferSide[], { merge: false }>();
  if (error) return { refused: refusal(error) };
  const from = data.find(({ type }) => type === "expense");
  const to = data.find(({ type }) => type === "income");
  if (!from || !to) return { refused: TRANSFER_GONE };
  const { data: lines, error: linesError } = await client.from("bank_reconciliations").select("transaction_id").eq("company_id", companyId).or(`transaction_id.eq.${from.id},transaction_id.eq.${to.id}`);
  if (linesError) return { refused: refusal(linesError) };
  return { transfer: { from, to, reconciled: new Set(lines.map(({ transaction_id }) => transaction_id)) } };
}

/** Sent again with the same `id`, because no answer came, it is not made twice, even with something changed meanwhile. */
export async function createTransfer(client: SupabaseClient, companyId: string, id: string, { fromAccountId, toAccountId, amount, paidAt, description }: TransferChange) {
  const { error } = await client.rpc("create_transfer", {
    p_company_id: companyId,
    p_transfer_id: id,
    p_from_account_id: fromAccountId,
    p_to_account_id: toAccountId,
    p_amount: amount,
    p_paid_at: paidAt,
    p_description: description,
  });
  if (error && /^transfer changed$/i.test(error.message)) return { refused: ALREADY_MADE, made: true };
  return { refused: error ? refusal(error) : "", made: !error };
}

const has = ({ from, to }: Transfer, { fromAccountId, toAccountId, amount, paidAt, description }: TransferChange) =>
  from.account_id === fromAccountId && to.account_id === toAccountId &&
  [from, to].every((side) =>
    Number(side.amount) === amount &&
    (!paidAt || new Date(side.paid_at).getTime() === new Date(paidAt).getTime()) &&
    (!description || side.description === description));

/** Why it was not saved, or "". With `now`, it had been changed by someone else, and that is how it is. */
export async function updateTransfer(client: SupabaseClient, companyId: string, transfer: Transfer, change: TransferChange): Promise<{ refused: string; now?: Transfer }> {
  const { error } = await client.rpc("update_transfer", {
    p_company_id: companyId,
    p_transfer_id: transfer.from.transfer_id,
    p_from_updated_at: transfer.from.updated_at,
    p_to_updated_at: transfer.to.updated_at,
    p_from_account_id: change.fromAccountId,
    p_to_account_id: change.toAccountId,
    p_amount: change.amount,
    p_paid_at: change.paidAt,
    p_description: change.description,
  });
  if (!error) return { refused: "" };
  if (/^transfer not found$/i.test(error.message)) return { refused: TRANSFER_GONE };
  if (!/^transfer (changed|is reconciled)$/i.test(error.message)) return { refused: refusal(error) };

  const read = await readTransfer(client, companyId, transfer.from.transfer_id);
  if ("refused" in read) return read;
  // The answer to an earlier try was lost, and it had been saved.
  if (/changed/i.test(error.message) && has(read.transfer, change)) return { refused: "" };
  return { refused: /changed/i.test(error.message) ? CHANGED : describeError(error.message), now: read.transfer };
}

/** The entries that cannot become a side: they were settled in part or with a difference, or came from a proposal. */
export async function readTied(client: SupabaseClient, companyId: string) {
  const [settlements, proposals] = await Promise.all([
    readRows<{ transaction_id: string; bill_id: string | null }>((from, to) =>
      client.from("transaction_settlements").select("transaction_id, bill_id", { count: "exact" }).eq("company_id", companyId).order("transaction_id").range(from, to),
    ),
    readRows<{ converted_transaction_id: string }>((from, to) =>
      client.from("proposals").select("converted_transaction_id", { count: "exact" }).eq("company_id", companyId).not("converted_transaction_id", "is", null).order("id").range(from, to),
    ),
  ]);
  const ids = [...settlements.data.flatMap(({ transaction_id, bill_id }) => [transaction_id, bill_id]), ...proposals.data.map(({ converted_transaction_id }) => converted_transaction_id)];
  return { tied: new Set(ids), error: settlements.error ?? proposals.error };
}

export type LinkableEntry = { id: string; type: "income" | "expense"; description: string; amount: number | string; paid_at: string | null; account_id: string | null; updated_at: string };

/** The entries of other accounts that may be the other side of this one: the same amount, the other way, on a day close to it. */
export async function readOtherSides(client: SupabaseClient, companyId: string, entry: LinkableEntry): Promise<{ entries: LinkableEntry[]; refused: string }> {
  const at = new Date(entry.paid_at ?? "").getTime();
  const day = (days: number) => new Date(at + days * 86400000).toISOString();
  const { tied, error: tiedError } = await readTied(client, companyId);
  if (tiedError) return { entries: [], refused: refusal(tiedError) };
  if (tied.has(entry.id)) return { entries: [], refused: describeError("Entry cannot be part of a transfer") };
  const { data, error } = await client
    .from("transactions")
    .select("id, type, description, amount, paid_at, account_id, updated_at")
    .eq("company_id", companyId)
    .eq("status", "paid")
    .eq("type", entry.type === "income" ? "expense" : "income")
    .eq("amount", entry.amount)
    .neq("account_id", entry.account_id)
    .is("transfer_id", null)
    .is("credit_card_id", null)
    .is("recurring_rule_id", null)
    .is("installment_group_id", null)
    .gte("paid_at", day(-LINK_DAYS))
    .lte("paid_at", day(LINK_DAYS))
    .order("paid_at")
    .order("id")
    .limit(100)
    .overrideTypes<LinkableEntry[], { merge: false }>();
  if (error) return { entries: [], refused: refusal(error) };
  const own = settledDate(entry.paid_at) ?? "";
  const distance = (other: LinkableEntry) => Math.abs(Date.parse(settledDate(other.paid_at) ?? "") - Date.parse(own));
  return { entries: data.filter(({ id }) => !tied.has(id)).sort((a, b) => distance(a) - distance(b)), refused: "" };
}

/** Two entries that already exist become the sides of one transfer. */
export async function linkTransfer(client: SupabaseClient, companyId: string, id: string, one: LinkableEntry, other: LinkableEntry) {
  const [from, to] = one.type === "expense" ? [one, other] : [other, one];
  const { error } = await client.rpc("link_transfer", {
    p_company_id: companyId,
    p_transfer_id: id,
    p_from_id: from.id,
    p_to_id: to.id,
    p_from_updated_at: from.updated_at,
    p_to_updated_at: to.updated_at,
  });
  return error ? refusal(error) : "";
}

export async function unlinkTransfer(client: SupabaseClient, companyId: string, transferId: string) {
  const { error } = await client.rpc("unlink_transfer", { p_company_id: companyId, p_transfer_id: transferId });
  return error ? refusal(error) : "";
}
