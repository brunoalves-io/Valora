// TypeScript · lib/createOnce.ts · saving something new without making it twice when the answer of the server is lost · React
import { useRef } from "react";
import { describeError } from "../components/ui/text";
import { settledDate } from "./dates";
import { inCents } from "./money";
import { NO_ANSWER } from "./settlements";
import { supabase } from "./supabase";

export { NO_ANSWER };

export type Row = Record<string, unknown> & { id: string };
export type NewRow = Row & { company_id: string };

/**
 * `new` was saved now. `same` had been saved by an earlier try, just as it is in the form, and `other` with what the form
 * had then: nothing else is saved, and the person has to be told.
 */
export type Made =
  | { saved: true; as: "new" | "same" | "other"; row: Row }
  | { saved: false; /** Nobody knows whether it was saved. */ unsure: boolean; refused: string; code: string };

export const ALREADY_SAVED =
  "A tentativa anterior já tinha sido salva, com os dados daquela vez, e nada foi salvo agora. Confira na lista e, se precisar, edite por lá.";

export const LEFT_SAVED = "O que você tentou salvar antes já estava salvo, com os dados daquela vez. Confira na lista: não é preciso lançar outra vez.";
export const LEFT_UNSURE = "O que você tentou salvar pode já ter sido salvo, mas não deu para conferir. Confira na lista antes de lançar outra vez.";

/** These change by themselves after something is saved, and do not say that it is another one. */
const BY_THEMSELVES = ["updated_at", "next_due_date", "active"];

export function isSame(sent: NewRow, found: Row) {
  return Object.entries(sent).every(([column, value]) => {
    const now = found[column] ?? null;
    if (BY_THEMSELVES.includes(column)) return true;
    // The database rounds what has too many decimals.
    if (typeof value === "number") return now !== null && Math.abs(value - Number(now)) < 0.0051;
    // "Now" is a little later at each try.
    if (column.endsWith("_at") && value && now) return settledDate(String(value)) === settledDate(String(now));
    return (value ?? null) === now;
  });
}

/** Asked by its id. Offline, it says so at once. */
const find = ({ id, company_id }: NewRow, table: string) =>
  supabase!.from(table).select("*").eq("id", id).eq("company_id", company_id).retry(false).overrideTypes<Row[], { merge: false }>();

/** Of something paid in parts, the first one does not say that the total is another: a few cents more go to the next ones. */
async function sameTotal(sent: NewRow[], table: string) {
  const [{ id, company_id, installment_group_id: group }] = sent;
  if (sent.length === 1 || !group) return true;
  const { data } = await supabase!.from(table).select("amount").match({ installment_group_id: id, company_id }).retry(false);
  const total = (rows: Array<Record<string, unknown>>) => rows.reduce((sum, { amount }) => sum + inCents(Number(amount)), 0);
  return Boolean(data) && total(data!) === total(sent);
}

/**
 * The id is chosen by who calls, and sent again with it something is not made twice. Of several rows, which are saved all
 * or none, the first one speaks for the others. `columns` are the ones of `row`, which can bring others along.
 */
export async function createOnce(table: string, sent: NewRow[], columns = "id"): Promise<Made> {
  const first = sent[0];
  const { data, error } = await supabase!.from(table).insert(sent).select(columns).overrideTypes<Row[], { merge: false }>();
  if (!error) return { saved: true, as: "new", row: data.find(({ id }) => id === first.id) ?? first };

  const code = error.code ?? "";
  const refusal: Made = { saved: false, unsure: false, refused: describeError(error.message), code };
  if (code && code !== "23505") return refusal;

  // No answer, or something with this id or with another value that cannot repeat is already there.
  const { data: found, error: readError } = await find(first, table);
  if (found?.length) {
    const same = isSame(first, found[0]) && (await sameTotal(sent, table));
    return { saved: true, as: !same ? "other" : code ? "same" : "new", row: found[0] };
  }
  return code && !readError ? refusal : { saved: false, unsure: true, refused: NO_ANSWER, code: "" };
}

/**
 * For a form that creates: the id lasts as long as what was typed in it, and the next record gets another one. Left
 * without knowing whether it was saved, it is looked for: typed again for not being in the list, it would be made twice.
 * `reread` reads the list, and `warn` says something above it. When it turns out to be saved, a form that closed and kept
 * what was typed empties it with `forget`, unless it was changed since. Open again, it answers that it did nothing.
 */
export function useCreateOnce(reread: (found: Row) => Promise<unknown>, warn: (message: string) => void, forget?: () => boolean) {
  const id = useRef("");
  const unsure = useRef<{ row: NewRow; table: string } | null>(null);

  async function look(tried: { row: NewRow; table: string }) {
    const { data, error } = await find(tried.row, tried.table);
    const kept = id.current === tried.row.id;
    if (error) {
      // What was typed is still there, and so is the doubt.
      if (kept) unsure.current ??= tried;
      return warn(LEFT_UNSURE);
    }
    if (!data.length) return;
    if (kept && forget?.()) id.current = "";
    await reread(data[0]);
    warn(LEFT_SAVED);
  }

  /** The form closes, and keeps what was typed. `known` is a record that the person already has in sight. */
  function left(known?: string) {
    const tried = unsure.current;
    unsure.current = null;
    if (tried && tried.row.id !== known) void look(tried);
  }

  return {
    left,
    /** What was typed goes away. */
    restart(known?: string) {
      left(known);
      id.current = "";
    },
    async create(table: string, sent: Omit<NewRow, "id"> | ((id: string) => NewRow[]), columns?: string) {
      const mine = (id.current ||= crypto.randomUUID());
      const rows = typeof sent === "function" ? sent(mine) : [{ ...sent, id: mine } as NewRow];
      const made = await createOnce(table, rows, columns);
      if (id.current === mine) {
        if (made.saved) id.current = "";
        if (!made.saved && made.unsure) unsure.current = { row: rows[0], table };
        // Any other refusal does not say what became of an earlier try. With this one, it was looked for and is not there.
        else if (made.saved || made.code === "23505") unsure.current = null;
      }
      return made;
    },
  };
}
