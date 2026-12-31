// TypeScript · lib/investments.ts · the lines of a bank statement that put money aside in an investment of the bank, or take it back
import type { SupabaseClient } from "@supabase/supabase-js";
import { wordsOf } from "./cardPayment";
import { readRows } from "./readRows";
import type { StatementImportRow } from "./statementImport";

type Line = Pick<StatementImportRow, "type" | "description">;

/** What an investment pays, costs or is taxed by is not the money going in or out of it. */
const ITS_YIELD = /\b(?:rend(?![ea]\b)\w*|rentab\w*|remuner\w*|juros|jrs|lucros?|dividendos?|provento\w*|irrf|iof|tarifas?|taxas?|estorn\w*|devol\w*|cancel\w*)\b/;
/** Other things are redeemed too, and money is also held by who is going to pay it. */
const SOMETHING_ELSE =
  /\b(?:ir|imposto|tar|multas?|pix|ted|doc|tev|boleto|compras?|pagto|pgto|pagamento|cartao|fatura|seguros?|consorcio|capitaliz\w*|emprestimos?|financiamento|fgts|pontos|milhas|cashback|premios?|bonus|vale|voucher|cupom|recebid[ao]s?|enviad[ao]s?|saldos?|sdo)\b/;
/** After a name that is of the person, as "Reserva de caixa" or "Impostos e taxas", only this says that it is not a box. */
const NOT_A_BOX = /^ ?(?:por|[dn]o caixa)\b|\b(?:rendimentos?|estorn\w*|devol\w*|cancel\w*|iof|irrf|disputas?|contesta\w*|reclama\w*|mediac\w*|em garantia|bloque\w*|judicia\w*|saques?|anuncios?|ads)\b/;
/** Who was paid has the letters of an investment in its name. */
const A_COMPANY = /\b(?:ltda|mei?|eireli|epp|constru\w*|engenh\w*|comerc\w*|industr\w*|servicos?|organizador\w*|pecas|consult\w*|moveis)\b/;

const NAMED = "caixinhas?|cofrinhos?|porquinhos?";
const PRODUCT = "rdb|cdb|rdc|lci|lca|caixinhas?|cofrinhos?|porquinhos?|porq|poup(?:anca)?|tesouro (?:direto|selic)|renda fixa|rende facil|inv(?:est)? ?fac(?:il)?|conta ?max";
/** Where the money goes to and comes from by itself, whatever the way: the bank writes only the name. */
const SWEEP = /^(?:bb )?(?:rende facil|invest ?facil|conta ?max)\b/;
const PUT = /^(?:aplic(?!ativ)\w*|apl|investimentos?)\b/;
const TAKEN = /^(?:resg\w*|res(?= (?:apl|inv|cdb|rdb|poup))|b(?:ai)?xa? aut\w* (?:de |em )?(?=apl|inv|poup|cdb|rdb|fund)|(?:venc(?:to|imento)?|liq(?:uidacao)?) (?:de |do )?(?=(?:cdb|rdb|rdc|lci|lca|aplic\w*)\b))/;
/** Said between the verb and what it is of. */
const HOW = "de|do|da|em|no|na|p|por|aut\\w*|venc(?:to|imento)?|antecip\\w*|final|parcial|total|liq\\w*";
/** As the digital banks say it. What comes next is the name that the person gave to it. */
const PUT_ASIDE = /^dinheiro (?:guardado|reservado)\b/;
const TAKEN_BACK = /^dinheiro (?:resgatado|retirado)\b/;
/** Of these, only with nothing else that is not known: ads are "invested" in too. */
const PUT_PLAIN = /^(?:dinheiro|valor) (?:aplicado|investido|guardado|reservado)\b/;
const TAKEN_PLAIN = /^valor (?:resgatado|retirado)\b/;
/** Said before the verb: the side of the account, or the bank. */
const BEFORE = /^(?:(?:deb(?:ito)?|cred(?:ito)?|lanc(?:amento)?|bb|itau|bradesco|santander|caixa|inter|c6|sicoob|sicredi|nubank|nu) )+/;

/** With only these words, the line says nothing but that. With any other, it may be the name of who was paid. */
const KNOWN = new Set(
  (
    "a o e em no na de da do dos das para por com via ao sua seu meu minha conta cta corrente cc pj pf empresa empresarial app internet mobile " +
    "apl aplic aplicacao aplicacoes resg resgate res bx baixa deb debito cred credito venc vencto vencimento antecipado antecipada final invest inv investimento investimentos financeira financeiras financeiro financ finan fin facil fac mais max contamax investfacil " +
    "aut autom auto automat automatica automatico automaticas automaticos diaria diario over overnight compromissada liquidez liq total parcial " +
    "rdb cdb rdc lci lca lf lc cri cra debentures tesouro direto selic ipca cdi di pos pre fixado prefixado posfixado renda fixa rende fundo fundos fdo fi fic fif firf rf cp ref referenciado simples " +
    "curto prazo prz longo plus aviso previo prev caixinha caixinhas cofrinho cofrinhos porquinho porq obj objetivo poupanca poup reserva emergencia " +
    "banco bco bank sa nubank nu itau unibanco bradesco santander caixa cef inter c6 btg pactual brasil bb sicredi sicoob safra neon pan digio original mercado pago picpay pagbank xp bv banrisul brb stone cora"
  ).split(" "),
);

/** A letter that the bank lost is any one: "poupan_a" is still a word that is known. */
const readable = (description: string) =>
  wordsOf(description)
    .split(" ")
    .map((word) => {
      if (!word.includes("_") || /^[x_]+$/.test(word)) return word;
      const like = new RegExp(`^${word.replace(/_+/g, "[a-z]{1,2}")}$`);
      return [...KNOWN].find((known) => like.test(known)) ?? word;
    })
    .join(" ");

/**
 * Whether the line is money that went to an investment of the bank, as "Aplicação RDB", or that came back from it, as
 * "Resgate RDB". It is still of the company: neither an expense nor an income. What it yielded is, and is left out.
 */
export function movesInvestment({ type, description }: Line) {
  const words = readable(description);
  const mine = (type === "expense" ? PUT_ASIDE : TAKEN_BACK).exec(words)?.[0];
  if (mine) return !NOT_A_BOX.test(words.slice(mine.length));
  const said = words.replace(BEFORE, "");
  const verb = SWEEP.test(words) ? "" : ((type === "expense" ? PUT : TAKEN).exec(said) ?? (type === "expense" ? PUT_PLAIN : TAKEN_PLAIN).exec(said))?.[0];
  if (verb === undefined) return false;
  const rest = said.slice(verb.length).trim();
  if (verb && /^[a-z]/.test(verb) && !A_COMPANY.test(rest)) {
    // The name of the box is of the person: it may be "Imposto".
    if (new RegExp(`^(?:(?:${HOW}) )*(?:${NAMED})\\b`).test(rest)) return !NOT_A_BOX.test(rest);
    if (!ITS_YIELD.test(words) && !SOMETHING_ELSE.test(words) && new RegExp(`^(?:(?:${HOW}) )*(?:${PRODUCT})\\b`).test(rest)) return true;
  }
  return !ITS_YIELD.test(words) && !SOMETHING_ELSE.test(words) && said.slice(verb.length).split(" ").every((word) => !word || KNOWN.has(word) || /^(?:aplic|resg)(?!ativ)\w*$/.test(word) || /\d/.test(word) || word.length === 1 || /^[x_]+$/.test(word));
}

export type InvestmentChoice = { id: string; name: string; kind?: string; opening_balance?: number | string };

/** A side of a transfer whose text is one of those lines. */
type Moved = { transfer_id: string; type: "income" | "expense"; description: string; account_id: string; paid_at: string; created_at: string };

/** For each account of a bank, where its investments went to, or came from: of what, on what day, and when it was written down. */
export type KnownInvestments = Map<string, Array<{ to: string; of: string; day: string; made: string }>>;

/** Of what the money is, whatever the way: "Aplicação RDB" and "Resgate RDB" are of the same, and so is a box with its name. */
const productOf = (description: string) =>
  readable(description)
    .split(" ")
    .filter((word) => !/\d/.test(word) && !/^(?:aplic\w*|apl|resg\w*|res|bx|baixa|dinheiro|valor|guardado|reservado|aplicado|investido|resgatado|retirado|deb|debito|cred|credito|de|do|da|em|no|na|p|por|para|venc|vencto|vencimento|liquidacao|antecip\w*|final|parcial|total)$/.test(word))
    .join(" ");

const OF_ANY = /\b(?:aplic(?!ativ)\w*|invest\w*|renda fixa|rende)\b/;
/** Notes and coins, or a wallet: a shop calls its petty cash "Caixinha" too. */
const isCash = ({ kind }: InvestmentChoice) => kind === "cash" || kind === "wallet";
const isNamedSo = (account: InvestmentChoice) => OF_ANY.test(wordsOf(account.name)) || NAMES.some(([, one]) => one.test(wordsOf(account.name)));
const holdsInvestments = (account: InvestmentChoice) => !isCash(account) && (account.kind === "savings" || isNamedSo(account));

/**
 * The account that a screen starts with: the first one, but not where money is put aside while there is another. In the
 * order of the names "Aplicação" comes before the bank, and a whole statement would go into it. A savings account may be the
 * only one that a small company has in a bank, so it is one like the others.
 */
export const startingAccount = <T extends InvestmentChoice>(accounts: T[]): T | undefined =>
  accounts.find((account) => isCash(account) || !(account.kind === "savings" ? OF_ANY.test(wordsOf(account.name)) : isNamedSo(account))) ?? accounts[0];

export function investmentsIn(sides: Moved[], accounts: InvestmentChoice[] = []): KnownInvestments {
  const transfers = new Map<string, Partial<Record<"income" | "expense", Moved>>>();
  for (const side of sides) transfers.set(side.transfer_id, { ...transfers.get(side.transfer_id), [side.type]: side });
  const known: KnownInvestments = new Map();
  const add = (here: Moved, there: Moved) =>
    known.set(here.account_id, [...(known.get(here.account_id) ?? []), { to: there.account_id, of: productOf(here.description), day: here.paid_at.slice(0, 10), made: (here.created_at > there.created_at ? here : there).created_at.slice(0, 10) }]);
  const unclear: Array<[expense: Moved, income: Moved]> = [];
  for (const { income, expense } of transfers.values()) {
    if (!income || !expense) continue;
    // The two sides have the same text when the transfer was made from one line: only the bank says which way it went.
    const [put, taken] = [movesInvestment(expense), movesInvestment(income)];
    if (put && taken) unclear.push([expense, income]);
    else if (put) add(expense, income);
    else if (taken) add(income, expense);
  }
  // Some say the same both ways. Then the other transfers of the two accounts tell which one is of the bank, or their names.
  const banks = new Set(known.keys()), investments = new Set([...known.values()].flatMap((moves) => moves.map(({ to }) => to)));
  const named = new Set(accounts.filter(holdsInvestments).map(({ id }) => id));
  for (const [expense, income] of unclear) {
    const [from, to] = [expense.account_id, income.account_id];
    const points = (Number(banks.has(from)) + Number(investments.has(to)) - Number(banks.has(to)) - Number(investments.has(from))) || Number(named.has(to)) - Number(named.has(from));
    if (points > 0) add(expense, income);
    else if (points < 0) add(income, expense);
  }
  return known;
}

/** What the transfers of the company say of that. */
export async function readInvestments(client: SupabaseClient, companyId: string, accounts: InvestmentChoice[]) {
  const { data, error } = await readRows<Moved>((from, to) =>
    client
      .from("transactions")
      .select("transfer_id, type, description, account_id, paid_at, created_at", { count: "exact" })
      .eq("company_id", companyId)
      .not("transfer_id", "is", null)
      .order("id")
      .range(from, to),
  );
  return { known: investmentsIn(data, accounts), error };
}

const NAMES: Array<[said: RegExp, name: RegExp]> = [
  [/\brdb\b/, /\b(?:rdb|caixinhas?)\b/],
  [/\bcdb\b/, /\b(?:cdb|porquinhos?|cofrinhos?)\b/],
  [/\brdc\b/, /\brdc\b/],
  [/\bpoup(?:anca)?\b/, /\bpoup(?:anca)?\b/],
  [/\bdinheiro\b|\bcaixinha|\bcofrinho|\bporq/, /\b(?:caixinhas?|cofrinhos?|porquinhos?|reservas?)\b/],
];

const BANKS = new Set("nubank nu itau unibanco bradesco santander caixa cef inter c6 btg bb brasil sicredi sicoob safra neon pan digio original mercado picpay pagbank xp bv banrisul brb stone cora".split(" "));

/** The words of a name that tell a bank or an account from the others. */
const telling = (name: string) => wordsOf(name).split(" ").filter((word) => BANKS.has(word) || (word.length > 2 && !KNOWN.has(word) && !OF_ANY.test(word)));

/** Where most of them went to the last time that any was written down: one line sent somewhere else does not speak for the others. */
function usual(moves: Array<{ to: string; made: string }>) {
  const last = moves.map(({ made }) => made).sort().at(-1);
  const times = new Map<string, number>();
  for (const { to, made } of moves) if (made === last) times.set(to, (times.get(to) ?? 0) + 1);
  const [first, second] = [...times].sort(([, a], [, b]) => b - a);
  // As many to each one: only the person knows.
  return first && first[1] !== second?.[1] ? first[0] : "";
}

/**
 * For each line, the account where its money is: the one of the same product or box the last time, or the usual one. The
 * first time, the only one whose name says that. Empty when only the person knows. `account` speaks for the lines that
 * nothing else tells apart, and `known` says whether it comes from what was done before.
 */
export function investmentAccountOf(accountId: string, accounts: InvestmentChoice[], known: KnownInvestments, lines: Line[]): { account: string; of: string[]; known: boolean } {
  const others = accounts.filter(({ id }) => id !== accountId);
  const moves = (known.get(accountId) ?? []).filter(({ to }) => others.some(({ id }) => id === to));
  const invests = lines.map(movesInvestment);
  const find = moves.length ? byWhatWasDone() : byName();
  const of = lines.map((line, index) => (invests[index] ? find(line) : ""));
  const all = new Set(of.filter((_, index) => invests[index]));
  return { account: all.size === 1 ? [...all][0] : moves.length ? usual(moves) : "", of, known: moves.length > 0 };

  function byWhatWasDone() {
    return ({ description }: Line) => {
      const product = productOf(description);
      const same = moves.filter((move) => move.of === product);
      return usual(same.length ? same : moves);
    };
  }

  function byName() {
    const ofAnother = new Set([...known.values()].flatMap((all) => all.map(({ to }) => to)));
    const own = new Set(wordsOf(accounts.find(({ id }) => id === accountId)?.name ?? "").split(" "));
    const isOfAnother = ({ id, name }: InvestmentChoice) =>
      telling(name).some((word) => !own.has(word) && (BANKS.has(word) || others.some((one) => one.id !== id && !holdsInvestments(one) && telling(one.name).includes(word))));
    const free = others.filter((one) => !isCash(one) && !ofAnother.has(one.id) && !known.has(one.id) && !isOfAnother(one));
    return ({ description }: Line) => {
      const said = readable(description);
      const names = NAMES.filter(([product]) => product.test(said)).map(([, name]) => name);
      const fits = free.filter(({ name }) => [OF_ANY, ...names].some((one) => one.test(wordsOf(name))));
      return fits.length === 1 ? fits[0].id : "";
    };
  }
}

/**
 * Whether what the account had at first may count a line of that day already: it is of before the first of those transfers
 * with it, or there is none yet and it did not start empty.
 */
export function mayBeCounted(day: string, { id, opening_balance }: InvestmentChoice, known: KnownInvestments) {
  const first = [...known.values()].flat().filter(({ to }) => to === id).map((move) => move.day).sort()[0];
  return first ? day < first : Number(opening_balance ?? 0) !== 0;
}

/** An entry written by hand for that money: "Guardado para o 13º". */
export const soundsInvested = (line: Line) =>
  movesInvestment(line) || /\b(?:guard(?:ado|ei|ar)|reserva\w*|poup(?:anca|ado)?|aplic(?!ativ)\w*|invest\w*|resg\w*|caixinhas?|cofrinhos?|porquinhos?|cdb|rdb|rdc)\b/.test(wordsOf(line.description));
