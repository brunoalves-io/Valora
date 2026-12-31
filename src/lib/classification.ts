// TypeScript · lib/classification.ts · the records that an entry or a recurrence points to, as its form shows them
import type { SupabaseClient } from "@supabase/supabase-js";
import { useRef } from "react";
import { startingAccount } from "./investments";
import { readRows } from "./readRows";

type EntryType = "income" | "expense";

export type Named = { id: string; name: string; active: boolean };
/** `opening_balance` is not known for one that was just made here. */
export type AccountChoice = Named & { kind: string; opening_balance?: number | string };
type Category = Named & { type: EntryType | "both" };
type Partner = Named & { kind: "customer" | "supplier" | "both" };
/** What the four fields of the classification offer. */
export type Lists = { accounts: AccountChoice[]; categories: Category[]; costCenters: Named[]; partners: Partner[] };
type Links<Id> = { account_id: Id; category_id: Id; cost_center_id: Id; partner_id: Id };

/** All of them, turned off or not, to the end: the forms take what is not here as deleted. */
export async function readLists(client: SupabaseClient, companyId: string) {
  const readNamed = <T extends Named>(table: string, columns: string) =>
    readRows<T>((from, to) =>
      client
        .from(table)
        .select<string, T>(columns, { count: "exact" })
        .eq("company_id", companyId)
        .order("name")
        .order("id")
        .range(from, to),
    );

  const [accounts, categories, costCenters, partners] = await Promise.all([
    readNamed<AccountChoice>("financial_accounts", "id, name, kind, opening_balance, active"),
    readNamed<Category>("categories", "id, name, type, active"),
    readNamed<Named>("cost_centers", "id, name, active"),
    readNamed<Partner>("business_partners", "id, name, kind, active"),
  ]);

  const lists: Lists = {
    accounts: accounts.data,
    categories: categories.data,
    costCenters: costCenters.data,
    partners: partners.data,
  };

  return {
    error: accounts.error || categories.error || costCenters.error || partners.error,
    lists,
    /** Of the four, the ones that could be read. */
    read: {
      ...(!accounts.error && { accounts: lists.accounts }),
      ...(!categories.error && { categories: lists.categories }),
      ...(!costCenters.error && { costCenters: lists.costCenters }),
      ...(!partners.error && { partners: lists.partners }),
    } satisfies Partial<Lists>,
  };
}

/**
 * One field of a form that points to another record. It offers the active ones and the saved one, even deactivated since
 * then. What it shows is what is saved: nothing when the chosen one can no longer be there, and then `note` says why.
 */
export function choice<T extends Named>(
  record: string,
  name: string,
  items: T[],
  chosenId: string,
  savedId: string | null | undefined,
  refusal: (item: T) => string = () => "",
) {
  const options = items.filter((item) => (item.active || item.id === savedId) && !refusal(item));
  const id = options.some((option) => option.id === chosenId) ? chosenId : "";
  const chosen = items.find((item) => item.id === chosenId);
  const reason = chosen
    ? refusal(chosen) || `O cadastro “${chosen.name}” foi desativado`
    : "O cadastro escolhido foi excluído";
  return { options, id, note: chosenId && !id && `${reason}. Ao salvar, ${record} fica sem ${name}.` };
}

/**
 * The account that a new record has until another is chosen, or "" while there is none: the first active one, as `startingAccount` says. It goes on
 * being it when the list is read again and another comes before it, because nobody would notice it change in the form.
 */
export function useFirstAccount(accounts: AccountChoice[]) {
  const first = useRef("");
  const active = accounts.filter((account) => account.active);
  first.current = (active.find((account) => account.id === first.current) ?? startingAccount(active))?.id ?? "";
  return first.current;
}

/** The four fields of the classification, as the form of `record` shows them. */
export function classification(
  record: string,
  form: Links<string> & { type: EntryType },
  saved: Links<string | null> | null,
  lists: Lists,
) {
  const income = form.type === "income";
  return {
    account: choice(record, "conta", lists.accounts, form.account_id, saved?.account_id),
    category: choice(record, "categoria", lists.categories, form.category_id, saved?.category_id, ({ name, type }) =>
      type === form.type || type === "both" ? "" : `“${name}” não aceita ${income ? "receitas" : "despesas"}`,
    ),
    costCenter: choice(record, "centro de custo", lists.costCenters, form.cost_center_id, saved?.cost_center_id),
    partner: choice(
      record,
      income ? "cliente" : "fornecedor",
      lists.partners,
      form.partner_id,
      saved?.partner_id,
      ({ name, kind }) =>
        kind === (income ? "customer" : "supplier") || kind === "both"
          ? ""
          : `“${name}” consta só como ${income ? "fornecedor" : "cliente"}`,
    ),
  };
}
