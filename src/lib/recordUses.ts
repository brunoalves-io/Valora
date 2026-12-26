// TypeScript · recordUses.ts · what depends on a record, asked before a change that the database would refuse later
import { supabase } from "./supabase";

export type RecordUse = { label: string; table: string; where: Record<string, string> };

/** The label of the first list with such a row, "" when none has one, or null when it could not be checked. */
export async function findUse(companyId: string, uses: RecordUse[]) {
  if (!supabase) return null;

  const client = supabase;
  const answers = await Promise.all(
    uses.map(({ table, where }) =>
      client.from(table).select("id").eq("company_id", companyId).match(where).limit(1),
    ),
  );

  if (answers.some(({ error }) => error)) return null;
  return uses.find((_, index) => answers[index].data?.length)?.label ?? "";
}
