// TypeScript · recordUses.ts · questions about a record: what depends on it, and why a change to it was not saved
import { NO_ACCESS, RECORD_GONE } from "../components/ui/text";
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

/** Whether this person was taken out of the company: nothing of it is found any more, as if it had been deleted. */
export async function isOutside(companyId: string) {
  const answer = await supabase?.from("companies").select("id").eq("id", companyId);
  return answer?.data?.length === 0;
}

/** For an edit that was accepted and changed no row: the database answers that for a deleted record and for a refused person. */
export async function whyUnsaved(companyId: string, table: string, id: string, gone = RECORD_GONE) {
  const found = await findUse(companyId, [{ label: table, table, where: { id } }]);
  if (found === null) return "Nada foi salvo. Verifique sua internet e tente de novo.";
  return found || (await isOutside(companyId)) ? NO_ACCESS : gone;
}
