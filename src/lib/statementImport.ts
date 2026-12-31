import * as XLSX from "@stackline/xlsx";
import { bankOfOfx, bankOfTable, type Bank } from "./banks";
import { localDate } from "./dates";

export type StatementImportType = "income" | "expense";

export type StatementImportRow = {
  id: string;
  date: string;
  description: string;
  amount: number;
  type: StatementImportType;
  sourceId?: string;
};

export type StatementParseResult = {
  format: "CSV" | "Excel" | "OFX" | "Open Finance";
  rows: StatementImportRow[];
  /** Lines that look like a movement and could not be read. */
  skipped: number;
  /** Lines that only say how much there was, as “Saldo do dia”. */
  balances: number;
  /** Lines under “Lançamentos futuros”: they did not happen yet. */
  upcoming: number;
  /** Lines that do not say if the money came in or went out, as in a list of what was received. They are read as money that came in. */
  sideless: number;
  /** Of which bank it is, when the file says so. */
  bank?: Bank;
};

/** For where all the lines are movements, and each one has its side. */
export const NOTHING_LEFT_OUT = { skipped: 0, balances: 0, upcoming: 0, sideless: 0 };

/** A line that was already reconciled, as it was saved. */
export type ReconciledLine = {
  statement_date: string;
  statement_description: string;
  statement_amount: number | string;
  statement_type: StatementImportType;
};

/** What is left of a letter that could not be read. */
const LOST_LETTER = "\uFFFD";

const DATE_KEYS = [
  "data",
  "date",
  "dt",
  "datalancamento",
  "datamovimento",
  "datadomovimento",
  "postingdate",
  "transactiondate",
  "dataoperacao",
];

/** For the few banks that name the day in another way. */
const OTHER_DATE_KEYS = ["dia", "movimentacao", "liquidacao"];

/** The last two are for Asaas and for the files that lost the ó of “Histórico”. */
const DESCRIPTION_KEYS = [
  "descricao",
  "description",
  "historico",
  "memo",
  "name",
  "nome",
  "detalhes",
  "estabelecimento",
  "favorecido",
  "lancamento",
  "movimentacoes",
  "hist",
];

/** In the files that have no description: what the movement is, as Pix, and whose it is. */
const KIND_KEYS = ["transacao", "transaction", "operacao", "tipo", "movimentacao", "type"];
const OTHER_PARTY_KEYS = {
  income: ["origem", "contraparte", "identificacao"],
  expense: ["destino", "contraparte", "identificacao"],
};

/** The net one first: it is what reached the account. The last two are Movimento (R$) and Lançamentos (R$). */
const AMOUNT_KEYS = [
  "netamount",
  "valorliquido",
  "valor",
  "amount",
  "montante",
  "total",
  "valortransacao",
  "valormovimento",
  "valorbrl",
  "movimentor",
  "lancamentosr",
];

const CREDIT_KEYS = ["credito", "credit", "entrada", "receita", "valorcredito"];
const DEBIT_KEYS = ["debito", "debit", "saida", "despesa", "valordebito"];

/** How the banks write each side when the amount has no sign. Some sheets of Stone lose the letters with an accent. */
const SIDES: Record<string, StatementImportType> = {
  d: "expense", db: "expense", deb: "expense", debito: "expense", dbito: "expense", debit: "expense", saida: "expense", despesa: "expense",
  c: "income", cr: "income", cred: "income", credito: "income", crdito: "income", credit: "income", entrada: "income", receita: "income",
};
/** What they call a column with that. In the others with those words, débito and crédito are a way to pay, or the balance. */
const SIDE_COLUMN =
  /^(?:dc|cd)$|deb|cred|entrada|saida|receita|despesa|tipo|type|natureza|operacao|moviment|sentido|sinal|indicador/;
const NOT_OF_SIDES = /pag|pgto|cartao|card|saldo|^tipo(?:de|da)?conta/;
const NOT_OF_AMOUNTS = /cartao|card|limite|saldo|disponivel|^conta/;
/** What only the bill of a card has. There a purchase has no sign, and would be read as money that came in. */
const OF_A_CARD_BILL = /^(?:nomeno|final(?:do)?)cartao$|^titularidade$|^portador$|^valor(?:em)?us$/;
/** What comes below this title has not happened yet. The letters with an accent may have been broken on the way. */
const UPCOMING = /^\W*(?:lan..?amentos|sa..?das|entradas|d..?bitos|pagamentos)\s+(?:futur|previst|agendad|peri..?dic)/;
/** With nothing else beside it. Right above the names of the columns, or as the name of the sheet, it is of the whole table. */
const ONLY_UPCOMING = new RegExp(`${UPCOMING.source}\\w*\\W*(?:pr..?ximos\\s+\\d+\\s+dias\\W*)?$`);
const CARD_BILL = "Este arquivo parece ser a fatura de um cartão, e não o extrato de uma conta. Para lançar as compras, use “Importar fatura” em Cartões.";

/** What is before the number, the number and what is after it. A day, as 22/12/2026, has more than one. */
const AMOUNT = /^(\D*?)([.,]?\d[\d.,]*(?:\s\d{3}(?!\d)[\d.,]*)*)(\D*)$/;
const CURRENCY = /^(?:r|rs|us|brl|usd|eur|reais)?$/;

const MONTHS = [/^jan/i, /^fe[bv]/i, /^mar/i, /^a[bp]r/i, /^ma[iy]/i, /^jun/i, /^jul/i, /^a[gu]/i, /^se[pt]/i, /^o[cu]t/i, /^nov/i, /^de[cz]/i];
/** 05/01/2027, 5-1-27 and, without the year, 05/01. What comes after a space is the time, as in 05/01 10h20. */
const DAY_FIRST =
  /^(?<day>\d{1,2})[-/.](?<month>\d{1,2})(?:(?:[-/.]|\s+(?=(?:19|20)\d{2}(?!\d)))(?<year>\d{4}(?!\d)|\d{2}(?![:h\d]))|(?![-/:\d]|\.\d))/;
/** 05/jan/2027, 5 de janeiro de 2027, 5 jan 27, Tue, 5 Jan 2027 and 5 jan. */
const MONTH_IN_WORDS =
  /^(?:[a-z]{3}, )?(?<day>\d{1,2})[º°]?(?:[-/.]|\s+(?:de\s+)?)(?<month>[a-zç]{3,9})\.?(?:(?:[-/.]|\s+(?:de\s+)?)(?<year>\d{4}(?!\d)|\d{2}(?![:h\d]))|(?![-/.:\d]))/i;
/** Jan 5, 2027 and Tue Jan 05 2027. */
const MONTH_FIRST = /^(?:[a-z]{3},? )?(?<month>[a-z]{3,9}) (?<day>\d{1,2}),? (?<year>\d{4})(?!\d)/i;

/** In small letters, without accents. */
export function plain(value: unknown) {
  return String(value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

export function normalizeKey(value: string) {
  return plain(value).replace(/[^a-z0-9]/g, "");
}

function findColumn(keys: string[], aliases: string[]) {
  const normalized = keys.map((key) => ({ key, normalized: normalizeKey(key) }));

  for (const alias of aliases) {
    const exact = normalized.find((item) => item.normalized === alias);
    if (exact) return exact.key;
  }

  for (const alias of aliases) {
    const partial = normalized.find(
      (item) => item.normalized.startsWith(alias) || item.normalized.includes(alias),
    );
    if (partial) return partial.key;
  }

  return null;
}

/** The side that a text says by itself, as D in 250,00D or in a column with only D and C. */
function sideOf(raw: unknown): StatementImportType | null {
  return SIDES[normalizeKey(String(raw ?? ""))] ?? null;
}

/** The same, but not of Débito and Crédito: they may also be the way to pay. */
function sureSideOf(raw: unknown) {
  return /^(?:de?bito?|cre?dito?)$/.test(normalizeKey(String(raw ?? ""))) ? null : sideOf(raw);
}

/** What the banks write in a line that only says how much there was. Itaú cuts “SALDO TOTAL DISPONÍVEL DI”, or breaks its accent. */
const BALANCE_WORDS = new Set(
  `saldo saldos sdo abertura acumulado ant anter anterior ao ap apl aplic aplicacao aplicacoes apr aprovisionado ate atual
  atualizado aut autom automatica automaticas automatico automaticos banco bloq bloqueado bruto caixa cautelar cc cheq cheque com
  consolidado conta contabil contamax corrente creditos credor cta da data de debitos devedor di dia diario disp dispon dispona
  disponivel do em entradas esp especial facil fechamento filtrado fim final garantida geral inicial invest investimento
  investimentos judicial judicialmente liberar limite liquido livre mais medio mes movimentacao na nesse neste no para parcial
  passado periodo plus por poup poupanca projetado rende sacavel saidas saque selecionado sem solicitado tot total transportado
  transportar uso util vel available closing initial opening`.split(/\s+/),
);

/** Whether a word is one of those. Where a letter with an accent was lost, as in “SALDO DI?RIO”, one that may have it has to fit. */
function isOfBalance(word: string) {
  if (!word.includes(LOST_LETTER) || word.length > 40) return BALANCE_WORDS.has(word);
  // Of each letter there may be one mark or two, and one may be of two letters.
  const left = new RegExp(`^${word.replace(/\uFFFD+/g, ({ length }) => `[aceiou]{${Math.ceil(length / 2)},${length * 2}}`)}$`);
  return [...BALANCE_WORDS].some((one) => left.test(one));
}

/**
 * Whether a line is a balance, or a total, and not a movement. It has to say nothing else: with any other word, as in
 * “Saldo da obra” or “Pagamento de saldo devedor”, it is money that came in or went out.
 */
export function isBalance(text: unknown) {
  // The letters with an accent may have been broken on the way. Some write S A L D O, and Mercado Pago initial_available_balance.
  const whole = String(text ?? "").replace(/Ã[\u0080-\uffff]|\?/g, LOST_LETTER);
  const words = plain(whole).replace(/\b[a-z](?: [a-z])+\b/g, (letters) => letters.replace(/ /g, ""));
  const [, after, before] = /^[^a-z]*(?:saldo|sdo|sld|(?:sub)?tota(?:l|is))(.*)$|^(.*)balance\W*$/s.exec(words) ?? [];
  const rest = after ?? before;
  return rest !== undefined && (rest.match(/[a-z\uFFFD]{2,}/g) ?? []).every(isOfBalance);
}

function isTotal(text: string) {
  return /^(?:sub)?tota(?:l|is)\b/.test(plain(text));
}

/** The parts of an amount. Nothing when it is not one: with other words, as in “final 1234”, the number is of something else. */
function amountParts(raw: unknown) {
  // The sign of a typeset text too: −150,00.
  const text = String(raw ?? "").trim().replace(/[\u2010-\u2015\u2212]/g, "-");
  const [, before, digits, after] = AMOUNT.exec(text) ?? [];
  if (!digits || [before, after].some((part) => !CURRENCY.test(normalizeKey(part)) && !sideOf(part))) return null;
  return { before, digits, after };
}

/** `grouped` is for text where the thousands may have a mark of their own. */
export function parseNumericValue(raw: unknown, grouped = true) {
  if (typeof raw === "number") return raw;
  const parts = amountParts(raw);
  if (!parts) return NaN;

  // -150,00, 150,00-, 150,00 (-) and (150,00).
  const { before, after } = parts;
  const negative = (before + after).includes("-") || (before.includes("(") && after.includes(")"));
  let text = parts.digits.replace(/\s/g, "");

  const comma = text.lastIndexOf(",");
  const dot = text.lastIndexOf(".");

  if (grouped && /^0*[1-9]\d{0,2}(?:(?:\.\d{3})+|(?:,\d{3})+)$/.test(text)) {
    // Whole, in groups of three: no amount has three decimals, and 1.500 is not one and a half.
    text = text.replace(/[.,]/g, "");
  } else if (comma >= 0 && dot >= 0) {
    if (comma > dot) {
      text = text.replace(/\./g, "").replace(",", ".");
    } else {
      text = text.replace(/,/g, "");
    }
  } else if (comma >= 0) {
    const parts = text.split(",");
    if (parts.length > 2) {
      const decimal = parts.pop();
      text = parts.join("") + "." + decimal;
    } else {
      text = text.replace(",", ".");
    }
  } else if ((text.match(/\./g) ?? []).length > 1) {
    const parts = text.split(".");
    const decimal = parts.pop();
    text = parts.join("") + "." + decimal;
  }

  const value = Number(text);
  return negative ? -value : value;
}

/** Null for a day that no calendar has, such as 30/02, or 25/12 in a file that writes the month first. */
function calendarDay(year: string, month: string, day: string) {
  const date = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day)));
  const parts = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
  return [year, month, day].every((part, index) => Number(part) === parts[index])
    ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`
    : null;
}

/** `monthFirst` is for a file that writes 12/31/2026. */
export function toIsoDate(raw: unknown, monthFirst = false) {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) {
    return localDate(raw);
  }

  if (typeof raw === "number" && raw > 20000 && raw < 80000) {
    const date = new Date(Date.UTC(1899, 11, 30) + Math.round(raw * 86400000));
    return date.toISOString().slice(0, 10);
  }

  const text = String(raw ?? "").trim();
  if (!text) return null;

  const iso = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/);
  if (iso) {
    const [, year, month, day] = iso;
    return calendarDay(year, month, day);
  }

  const compact = text.match(/^(\d{4})(\d{2})(\d{2})/);
  if (compact) {
    return calendarDay(compact[1], compact[2], compact[3]);
  }

  // Anything else is not a date. The browser would make one up, as 2001-05-03 for 05/03 or 2026-01-01 for “Total 2026”.
  const numbers = text.match(DAY_FIRST)?.groups;
  const parts = numbers ?? (text.match(MONTH_IN_WORDS) ?? text.match(MONTH_FIRST))?.groups;
  if (!parts) return null;
  const { year } = parts;
  const [day, written] = numbers && monthFirst ? [parts.month, parts.day] : [parts.day, parts.month];
  const month = /\d/.test(written) ? written : String(MONTHS.findIndex((name) => name.test(written)) + 1);
  if (year) return calendarDay(year.length === 4 ? year : (Number(year) >= 70 ? "19" : "20") + year, month, day);

  // Without the year, it is the last one that already came: 24/12 in a statement of January.
  const today = localDate();
  const thisYear = Number(today.slice(0, 4));
  return (
    [thisYear, thisYear - 1]
      .map((one) => calendarDay(String(one), month, day))
      .find((date) => date !== null && date <= today) ?? null
  );
}

/** What went out and came back, as “Devolução de compra” and “Pix enviado devolvido”. A fee for that, or a Pix that gives back, went out. */
const GIVEN_BACK =
  /^(?:devolucao|cancelamento|reembolso|cashback)(?:de)?(?:compra|tarifa|(?:pix|ted|doc|transferencia)enviad)|^(?:compra|tarifa|(?:pix|ted|doc|transferencia)enviad[ao])(?:cancelad|devolvid|estornad)/;

/** The side named in the middle of a text, as in “Débito automático”. */
function sideNamedIn(raw: unknown): StatementImportType | null {
  // The kind of a card says nothing about it, nor how a sale was paid. In one that was undone, or in its fee, the money went out.
  let text = normalizeKey(String(raw ?? "")).replace(/cartao(?:de)?(?:credito|debito)|(?:credit|debit)card/g, "");
  if (!/cancel|devol|estornad|chargeback|contesta|taxa|tarifa|comiss/.test(text)) {
    text = text.replace(/(?<=vendas?\w*)(?:credito|debito)(?!automatic|emconta)/g, "");
  }
  const [named, out, cameIn] = [
    /debit|saida|despesa/,
    /compra|saque|tarifa|enviad/,
    /credit|entrada|receita|venda|recebid|deposito/,
  ].map((words) => text.search(words));
  // Given back, it goes the other way, unless the text says which one it is now, as in “Crédito de estorno”.
  if (/(?<!(?:credito|debito)(?:de|por))estorno(?!acredit|adebit)/.test(text)) return cameIn >= 0 && named < 0 && out < 0 ? "expense" : "income";
  if (GIVEN_BACK.test(text)) return "income";
  if (named >= 0) return "expense";
  // The first one says what it is, and the others are of whom or of what, as in “Pix recebido - Compra de camisa”.
  if (out >= 0 && (cameIn < 0 || out < cameIn)) return "expense";
  return cameIn >= 0 ? "income" : null;
}

/** The names of the columns. One that comes again is of something else, as the D/C of the balance after the one of the amount. */
function columnNames(header: unknown[]) {
  const names = header.map((cell) => String(cell ?? "").trim());
  return names.map((name, index) => (name && names.indexOf(name) === index ? name : `${name || "Coluna"} ${index + 1}`));
}

function dateColumn(names: string[]) {
  return findColumn(names, DATE_KEYS) ?? findColumn(names, OTHER_DATE_KEYS);
}

/** Where the day and the amounts are, in a line that has the names of both. */
function namedColumns(line: unknown[]) {
  // One with a day or an amount is of the movements, whatever its words are.
  if (line.some((cell) => toIsoDate(cell) || Number.isFinite(parseNumericValue(cell)))) return null;
  const names = columnNames(line);
  const date = names.indexOf(dateColumn(names) ?? "");
  const amounts = [...names.keys()].filter(
    (column) => column !== date && findColumn([names[column]], [...AMOUNT_KEYS, ...CREDIT_KEYS, ...DEBIT_KEYS]),
  );
  return date >= 0 && amounts.length ? { date, amounts } : null;
}

const isDay = (cell: unknown) => Boolean(toIsoDate(cell) ?? toIsoDate(cell, true));
const isSame = (one: number, other: number) => Math.abs(one - other) < 0.005;
const textsOf = (line: unknown[]) => line.map((cell) => String(cell ?? "").trim()).filter(Boolean);
/** Whether what a line says first is one of these titles. */
const hasTitle = (line: unknown[], title: RegExp) => title.test(plain(textsOf(line)[0]));

/**
 * The table from the names of its columns on, or nothing. Above them many banks write the name of the client, the period and
 * the balance: they are in the last line that has them before the first movement.
 */
function tableOf(grid: unknown[][], sheet = "") {
  let header: { at: number; date: number; amounts: number[] } | null = null;
  let upcoming: unknown[][] | null = null;
  let above = "";
  for (const [at, line] of grid.entries()) {
    // In a period without movements, the names that come again are the ones of what has not happened yet.
    if (header && hasTitle(line, UPCOMING)) break;
    const named = namedColumns(line);
    const title = [sheet, above].find((text) => ONLY_UPCOMING.test(plain(text)));
    above = textsOf(line).join(" ") || above;
    if (named && title) upcoming ??= [line, [title], ...grid.slice(at + 1)];
    else if (named) header = { at, ...named };
    else if (header && isDay(line[header.date]) && header.amounts.some((column) => Number.isFinite(parseNumericValue(line[column])))) {
      return grid.slice(header.at);
    }
  }
  if (header) return grid.slice(header.at);
  if (upcoming) return upcoming;

  // The text of Itaú has no names: only the day, the description and the amount with its sign.
  const isMovement = ([day, text, amount, ...others]: unknown[]) =>
    isDay(day) && /[a-z]/i.test(String(text)) && Number.isFinite(parseNumericValue(amount)) && !others.some((cell) => String(cell).trim());
  return grid.every(isMovement) && grid.some((line) => parseNumericValue(line[2]) < 0)
    ? [["Data", "Descrição", "Valor"], ...grid]
    : null;
}

/** What a file without any movement has, when everything in it was read. */
function onlyHas({ balances, upcoming, skipped }: Pick<StatementParseResult, "balances" | "upcoming" | "skipped">) {
  const others = [balances && "linhas de saldo", upcoming && "lançamentos futuros"].filter(Boolean).join(" e ");
  return others && !skipped ? `Este arquivo só tem ${others}, sem nenhum movimento.` : null;
}

/** What the first table that can be read says. Without any, the error is the one of the first. */
function readTables(grids: unknown[][][], sheets: string[] = []) {
  const tables = grids.map((grid, index) => tableOf(grid, sheets[index]));
  // Without the names that are known, the ones of the columns are in the first line. A workbook may begin with an empty sheet.
  const first = grids.findIndex((grid) => grid.length);
  if (!tables[first]) tables.push(grids[first]);
  let failure: unknown;
  for (const table of tables) {
    if (!table) continue;
    try {
      return normalizeTabularRows(table);
    } catch (error) {
      failure ??= error;
    }
  }
  throw failure;
}

function normalizeTabularRows([header, ...lines]: unknown[][]) {
  const keys = columnNames(header);
  const dateKey = dateColumn(keys);
  const hasDay = (line: unknown[]) => isDay(line[keys.indexOf(dateKey ?? "")]);

  const placeOf = (title: RegExp) => {
    const at = lines.findIndex((line) => !hasDay(line) && hasTitle(line, title));
    return at < 0 ? lines.length : at;
  };
  const end = placeOf(UPCOMING);
  const upcoming = lines.slice(end).filter(hasDay).length;
  const records = lines
    .slice(0, end)
    .map((line) => Object.fromEntries(keys.map((key, column) => [key, line[column] ?? ""])));
  const textIn = (record: Record<string, unknown>, key: string | null) =>
    key ? String(record[key]).replace(/\s+/g, " ").trim() : "";
  const amountIn = (record: Record<string, unknown>, key: string | null) => (key ? parseNumericValue(record[key]) : NaN);
  const dated = records.filter((record) => isDay(record[dateKey ?? ""]));

  // Data Crédito and Data Valor have days, not amounts.
  const amounts = keys.filter((key) => {
    const cells = records.map((record) => record[key]).filter((cell) => /\d/.test(String(cell)));
    return cells.filter((cell) => Number.isFinite(parseNumericValue(cell))).length * 2 >= cells.length;
  });
  const sided = amounts.filter((key) => !NOT_OF_AMOUNTS.test(normalizeKey(key)));
  const creditKey = findColumn(sided, CREDIT_KEYS);
  const debitKey = findColumn(sided, DEBIT_KEYS);
  // One column for both, as Crédito/Débito, has amounts with a sign. With one for each, as Valor Débito, none is of both,
  // and the total is the balance.
  const oneForEach = creditKey !== debitKey;
  const ofBoth = findColumn(
    amounts.filter((key) => !normalizeKey(key).includes("saldo") && !(oneForEach && [creditKey, debitKey].includes(key))),
    AMOUNT_KEYS.filter((alias) => !oneForEach || alias !== "total"),
  );
  // Then the amount is in them. An accountant has the numbers of the accounts there: both in the same line, or beside another
  // amount in the column called only Valor.
  const inEach = dated.map((record) => [creditKey, debitKey].map((key) => Math.abs(amountIn(record, key))).filter(Boolean));
  const hasAccounts =
    inEach.some((sides) => sides.length > 1) ||
    (/^(?:valor|amount)(?:d[ao])?(?:lancamento|movimento|transacao)?r?s?$/.test(normalizeKey(ofBoth ?? "")) &&
      dated.some((record, index) => {
        const [amount, side] = [Math.abs(amountIn(record, ofBoth)), inEach[index][0]];
        return amount && side && !isSame(amount, side);
      }));
  const amountKey =
    creditKey && debitKey && oneForEach && inEach.some((sides) => sides.length) && !hasAccounts
      ? null
      : (ofBoth ?? (oneForEach ? null : creditKey));

  // The ones with words. In a file without a description, the day or the amount of the “lançamento” would be taken for it.
  const worded = keys.filter(
    (key) =>
      !/^(?:data|dt)/.test(normalizeKey(key)) &&
      records.some((record) => {
        const text = textIn(record, key);
        return text !== key && /[a-z]{2}/.test(plain(text)) && !(record[key] instanceof Date) && !Number.isFinite(parseNumericValue(text));
      }),
  );
  const kindKey = findColumn(
    worded.filter((key) => !NOT_OF_SIDES.test(normalizeKey(key)) && !records.every((record) => !textIn(record, key) || sideOf(record[key]))),
    KIND_KEYS,
  );
  const descriptionKey = findColumn(worded, DESCRIPTION_KEYS) ?? kindKey ?? findColumn(keys, DESCRIPTION_KEYS);

  if (!dateKey || !descriptionKey || (!amountKey && !creditKey && !debitKey)) {
    throw new Error(
      /^date,(?:category,)?title,amount$/.test(keys.map(normalizeKey).join())
        ? CARD_BILL
        : "Não consegui identificar automaticamente Data, Descrição e Valor. Use cabeçalhos como Data, Descrição e Valor, ou colunas separadas Crédito e Débito.",
    );
  }

  // C6 has a title too, and BTG says there what the movement is.
  const titleKey = worded.find((key) => /^(?:titulo|transacao)$/.test(normalizeKey(key))) ?? null;
  // Banco do Brasil leaves the details of a fee empty, and says what it is in another column.
  const descriptionKeys = [descriptionKey, ...worded.filter((key) => findColumn([key], DESCRIPTION_KEYS)), titleKey, kindKey];
  const descriptionOf = (record: Record<string, unknown>) =>
    descriptionKeys.map((key) => textIn(record, key)).find(Boolean) ?? "";

  // Banco do Brasil used to write 12/31/2026. There some days can be read in no other way, and they change more than the months.
  const dates = records.map((record) => DAY_FIRST.exec(textIn(record, dateKey))?.groups).filter((date) => date?.year);
  const [firsts, seconds] = ["day", "month"].map((part) => new Set(dates.map((date) => Number(date?.[part]))));
  const monthFirst = Math.max(...seconds) > 12 && Math.max(...firsts) <= 12 && firsts.size <= seconds.size;
  const dayOf = (record: Record<string, unknown>) => toIsoDate(record[dateKey], monthFirst);

  // In a file that marks what went out with the sign, what has no sign came in. The balance may be under zero in any file.
  const signed =
    amountKey !== null &&
    records.some((record) => {
      const description = descriptionOf(record);
      return amountIn(record, amountKey) < 0 && !/^saldo/i.test(description) && !isBalance(description);
    });

  const sideKeys = keys.filter((key, index) => {
    const name = normalizeKey(key);
    // The letter that comes after the balance is of the balance.
    const isOfBalance = signed && normalizeKey(keys[index - 1] ?? "").includes("saldo");
    return SIDE_COLUMN.test(name) && !NOT_OF_SIDES.test(name) && !isOfBalance;
  });
  // Whatever its name, one with nothing but D and C, or Entrada and Saída, and both of them.
  if (!signed) {
    sideKeys.push(
      ...keys.filter((key) => {
        const texts = dated.map((record) => String(record[key])).filter((text) => /[a-z]/i.test(text));
        return texts.every(sureSideOf) && new Set(texts.map(sureSideOf)).size > 1;
      }),
    );
  }
  // One with nothing but + and −. With no +, only its name tells that the other is not the mark of an empty cell.
  const signKey = keys.find((key) => {
    const marks = dated.map((record) => textIn(record, key)).filter(Boolean);
    return marks.every((mark) => /^[+\-\u2010-\u2015\u2212]$/.test(mark)) && (marks.includes("+") || normalizeKey(key) === "sinal");
  });
  const signOf = (record: Record<string, unknown>) => {
    const mark = textIn(record, signKey ?? null);
    return mark ? (mark === "+" ? "income" : "expense") : null;
  };
  const sideIn = (record: Record<string, unknown>, read: typeof sideOf) =>
    sideKeys.map((key) => read(record[key])).find(Boolean) ?? null;

  const [balanceKey, beforeKey, afterKey, feeKey] = ["saldo", "saldoantes", "saldodepois", "tarifa"].map((alias) => findColumn(amounts, [alias]));
  // Below this title Bradesco writes the ones of the last days, without the balance. Some of them may be above too.
  const recent = placeOf(/^\W*.{0,2}ltimos\s+lan..?amentos/);
  const cellsOf = (record: Record<string, unknown>) =>
    keys.map((key) => (key === balanceKey ? "" : textIn(record, key))).join("|");
  const above = new Set(recent < records.length ? records.slice(0, recent).map(cellsOf) : []);

  const rows: StatementImportRow[] = [];
  let skipped = 0;
  let balances = 0;
  let sideless = 0;
  // Whether some line says its side in another way than with the sign.
  let hasSides = false;
  let boughtWithoutSign = 0;
  // What the lines above say.
  let day: string | null = null;
  let balance = NaN;
  let movement: StatementImportRow | null = null;

  records.forEach((record, index) => {
    const filled = keys.map((key) => textIn(record, key)).filter(Boolean);
    const description = descriptionOf(record);
    const last = movement;
    movement = null;

    // Bradesco and Sicoob write below the movement whose it is.
    if (last && filled.length === 1 && filled[0] === description && !isBalance(description) && !isTotal(description)) {
      last.description += ` • ${description}`;
      movement = last;
      return;
    }
    if (index > recent && above.has(cellsOf(record))) return;

    let signedAmount = amountIn(record, amountKey);
    const beside = amountKey ? amountParts(record[amountKey]) : null;
    const sure = sideIn(record, sureSideOf) ?? signOf(record);
    let type =
      sure ??
      sideIn(record, sideOf) ??
      sideOf(beside?.before) ??
      sideOf(beside?.after) ??
      (beside?.before.includes("+") ? "income" : null) ??
      (signed ? null : sideIn(record, sideNamedIn));

    if (!amountKey) {
      // Some write the debit with a minus. A line with both of them changes the balance by what is left.
      const [credit, debit] = [creditKey, debitKey].map((key) => Math.abs(amountIn(record, key)) || 0);
      signedAmount = credit && debit ? Math.round((credit - debit) * 100) / 100 : credit - debit;
      type = signedAmount < 0 ? "expense" : "income";
    }

    // With a side of its own, the sign is of something given back.
    if (signedAmount < 0 && !sure) type = "expense";
    const amount = Math.abs(signedAmount);
    const change = type === "expense" ? -amount : amount;

    const written = dayOf(record);
    const left = amountIn(record, balanceKey);
    const goesOn = isSame(balance + change, left);
    // Bradesco writes the day only in its first movement. The others go on from the balance above, what a total does not do.
    const date = written ?? (!textIn(record, dateKey) && goesOn && !isBalance(description) ? day : null);
    // It also has a movement called “Saldo Poupança”. Only a movement changes a balance that was not zero.
    const isSummary = (isBalance(description) || isBalance(textIn(record, kindKey))) && !(amount && balance && goesOn);
    const isMovement = date && description && amount && !isSummary;
    day = written ?? day;
    // Many write the balance only after the last movement of the day.
    if (Number.isFinite(left)) balance = left;
    else if (isMovement) balance += change;

    if (!isMovement) {
      // A title, a note and the names of the columns again are not of a movement, nor is the total below them.
      const looksLikeOne = written || /^\d/.test(textIn(record, dateKey)) || (amount && !filled.some(isBalance));
      const hasNumber = filled.some((text) => Number.isFinite(parseNumericValue(text)));
      if (written ? isSummary : hasNumber && filled.some((text) => isBalance(text) && !isTotal(text))) balances += 1;
      else if (filled.length > 1 && looksLikeOne) skipped += 1;
      return;
    }

    if (type && signedAmount > 0) hasSides = true;
    if (!type && !signed) sideless += 1;
    if (signed && signedAmount > 0 && /^(?:compra|parcela)\b/.test(plain(textIn(record, kindKey)))) boughtWithoutSign += 1;
    const isKind = kindKey !== null && descriptionKeys.find((key) => textIn(record, key)) === kindKey;
    const otherParty = isKind ? textIn(record, findColumn(worded, OTHER_PARTY_KEYS[type ?? "income"])) : "";
    const parts = [textIn(record, titleKey), description, plain(otherParty) === "desconhecido" ? "" : otherParty].filter(Boolean);

    movement = {
      id: `tabular-${index}-${date}-${amount}`,
      date,
      description: [...new Set(parts)].join(" • "),
      amount,
      type: type || "income",
    };
    rows.push(movement);

    // Stone takes the fee from the balance, besides the amount.
    const fee = Math.abs(amountIn(record, feeKey));
    if (fee && isSame(amountIn(record, beforeKey) + change - fee, amountIn(record, afterKey))) {
      rows.push({ id: `tabular-${index}-${date}-tarifa`, date, description: `Tarifa • ${movement.description}`, amount: fee, type: "expense" });
    }
  });

  const cameIn = rows.filter(({ type }) => type === "income").length;
  const isBill = !hasSides && cameIn * 2 >= rows.length && keys.some((key) => OF_A_CARD_BILL.test(normalizeKey(key)));
  // In the one of Inter no name of a column tells, only that most of the lines were bought.
  if (isBill || boughtWithoutSign * 2 > rows.length) throw new Error(CARD_BILL);
  if (!rows.length) {
    throw new Error(
      onlyHas({ balances, upcoming, skipped }) ??
        "Nenhum lançamento válido foi encontrado no arquivo. Confira se as linhas têm data, descrição e valor.",
    );
  }

  return { rows, skipped, balances, upcoming, sideless };
}

export function parseDelimitedRows(text: string, delimiter: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const char = text[index];

    if (char === '"') {
      if (quoted && text[index + 1] === '"') {
        field += '"';
        index += 1;
      } else if (quoted || !field.trim()) {
        quoted = !quoted;
      } else {
        // In the middle of a text it is of the text, as in TV 32".
        field += char;
      }
      continue;
    }

    if (!quoted && char === delimiter) {
      row.push(field);
      field = "";
      continue;
    }

    if (!quoted && (char === "\n" || char === "\r")) {
      if (char === "\r" && text[index + 1] === "\n") index += 1;
      row.push(field);
      field = "";

      if (row.some((value) => value.trim().length > 0)) rows.push(row);
      row = [];
      continue;
    }

    field += char;
  }

  row.push(field);
  if (row.some((value) => value.trim().length > 0)) rows.push(row);

  return rows;
}

/** The mark between the columns is the one of the names of the columns, whatever is written in the lines. */
function parseDelimitedText(text: string) {
  const cleanText = text.replace(/^\uFEFF/, "");
  const grids = [";", "\t", ","].map((delimiter) => parseDelimitedRows(cleanText, delimiter));

  if (!grids.some((grid) => grid.some((line) => line.length > 1))) {
    throw new Error(
      "Não consegui identificar o separador do CSV. Use um arquivo com colunas separadas por ponto e vírgula, vírgula ou tabulação.",
    );
  }
  if (grids[0].length < 2) {
    throw new Error("O CSV não contém lançamentos para importar.");
  }

  return readTables(grids);
}

export function readOfxTag(block: string, tag: string) {
  const match = block.match(new RegExp(`<${tag}>([^<\\r\\n]+)`, "i"));
  return match?.[1]?.trim() ?? "";
}

function parseOfx(text: string): StatementParseResult {
  // The bill of a card is another thing. When the file has the account too, only the account is read.
  const ofAccount = text.replace(/<(CREDITCARDMSGSRS\w*)>[\s\S]*?<\/\1>/gi, "");
  const isOfCard = /<(?:CREDITCARDMSGSRS|CCSTMT|CCACCTFROM)/i;
  if (isOfCard.test(text) && !/<(?:BANKMSGSRS|STMTRS|BANKACCTFROM)/i.test(ofAccount)) throw new Error(CARD_BILL);
  const normalized = ofAccount.replace(/\r/g, "");
  const blocks = Array.from(
    normalized.matchAll(/<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/BANKTRANLIST>|$)/gi),
  );

  const rows: StatementImportRow[] = [];
  let skipped = 0;
  let balances = 0;

  blocks.forEach((match, index) => {
    const block = match[1];
    const rawDate = readOfxTag(block, "DTPOSTED") || readOfxTag(block, "DTUSER");
    const rawAmount = readOfxTag(block, "TRNAMT");
    const name = readOfxTag(block, "NAME");
    const memo = readOfxTag(block, "MEMO");
    const fitid = readOfxTag(block, "FITID");

    const date = toIsoDate(rawDate);
    // The only mark that OFX takes is the one of the cents.
    const signedAmount = parseNumericValue(rawAmount, false);
    const description = [name, memo]
      .filter(Boolean)
      .filter((value, idx, array) => array.indexOf(value) === idx)
      .join(" • ")
      .trim();
    if (isBalance(description)) {
      balances += 1;
      return;
    }

    if (!date || !description || !Number.isFinite(signedAmount) || signedAmount === 0) {
      skipped += 1;
      return;
    }

    rows.push({
      // Some banks repeat the number of the entry, that says which one it is only for them.
      id: `ofx-${index}-${date}-${Math.abs(signedAmount)}`,
      sourceId: fitid || undefined,
      date,
      description,
      amount: Math.abs(signedAmount),
      type: signedAmount < 0 ? "expense" : "income",
    });
  });

  if (!rows.length) {
    throw new Error(onlyHas({ balances, upcoming: 0, skipped }) ?? "O arquivo OFX não contém movimentações bancárias válidas.");
  }

  return { ...NOTHING_LEFT_OUT, format: "OFX", rows, skipped, balances, bank: bankOfOfx(ofAccount) };
}

/**
 * Many banks still write in Windows-1252, whatever the file says of itself. There, no letter with an accent is valid UTF-8.
 * In a file where most of them are, the ones that are not were only cut by the bank.
 */
export async function readText(file: File) {
  const bytes = await file.arrayBuffer();
  // The “Texto Unicode” of the Excel says so in its first two bytes.
  const [first, second] = new Uint8Array(bytes);
  if (first + second === 0xff + 0xfe) return new TextDecoder(first === 0xff ? "utf-16le" : "utf-16be").decode(bytes);
  const text = new TextDecoder("utf-8", { ignoreBOM: true }).decode(bytes);
  const older = new TextDecoder("windows-1252").decode(bytes);
  const read = text.match(/[\u0080-\ufffc]/g)?.length ?? 0;
  // The ones that were already lost when the file was written are the letters ï¿½ there.
  const lost = text.split(LOST_LETTER).length - older.split("\u00ef\u00bf\u00bd").length;
  return lost > read ? older : text;
}

/** What is in a file of the bank: a text, or the lines of each sheet of a workbook. `what` is what it should have. */
export async function openBankFile(file: File, what: string): Promise<{ text: string; isText: boolean; sheets: Array<{ name: string; grid: unknown[][] }> | null }> {
  const name = file.name.toLowerCase();
  const text = await readText(file).catch(() => {
    throw new Error("Não foi possível abrir este arquivo. Se ele estiver aberto em outro programa, feche-o e escolha o arquivo de novo.");
  });
  if (!text.trim()) throw new Error(`Este arquivo está vazio. Baixe ${what} de novo no site do banco.`);
  if (/\.(?:ofx|qfx)$/.test(name)) return { text, isText: true, sheets: null };

  // Many systems give the name of a sheet to a page or to a text, and Sicredi the name of a text to a sheet. There it is all
  // text, and with `raw` it stays as it is: the library would read the amounts and the dates as they are written in English.
  const isSheet = /[\u0000-\u0008]/.test(text.slice(0, 512));
  const isText = /\.(?:csv|txt|tsv)$/.test(name);
  if (!isSheet && (isText || !text.trim().startsWith("<"))) return { text, isText, sheets: null };
  // Some sheets of Stone and BTG say that they have one cell, and with `nodim` the library does not believe them.
  const options = { cellDates: true, raw: true, nodim: true };
  let workbook: XLSX.WorkBook;
  try {
    workbook = isSheet
      ? XLSX.read(await file.arrayBuffer(), { type: "array", ...options })
      : XLSX.read(text, { type: "string", ...options });
  } catch {
    throw new Error("Não foi possível abrir esta planilha. Se ela tiver senha, salve uma cópia sem senha e tente novamente.");
  }

  // A page may have a table with the name of the client and another one with the movements.
  const sheets = workbook.SheetNames.map((name) => ({
    name,
    grid: XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets[name], { header: 1, blankrows: false, defval: "", raw: true }),
  }));
  if (!sheets.some(({ grid }) => grid.length > 1)) throw new Error("A planilha não contém lançamentos para importar.");
  return { text, isText: false, sheets };
}

export async function parseStatementFile(file: File): Promise<StatementParseResult> {
  const { text, isText, sheets } = await openBankFile(file, "o extrato");
  if (/\.(?:ofx|qfx)$/i.test(file.name)) return parseOfx(text);
  if (!sheets) return { format: isText ? "CSV" : "Excel", ...parseDelimitedText(text), bank: bankOfTable(file.name, text) };
  return { format: "Excel", ...readTables(sheets.map(({ grid }) => grid), sheets.map(({ name }) => name)) };
}

/**
 * A text as the saved one was read. Up to the version 1.0.49 every file was taken for UTF-8, and the ones of the older banks
 * lost their letters with an accent.
 */
export function readAsSaved(text: string, saved: string) {
  return saved.includes(LOST_LETTER) ? text.replace(/[\u0080-\uffff]+/g, LOST_LETTER) : text;
}

type StatementLine = Pick<StatementImportRow, "date" | "description" | "type"> & { amount: number | string };

/** What a line says, to tell if it is the same as another one. Letters that were lost together count as one. */
export function statementRowSignature(row: StatementLine) {
  const description = readAsSaved(row.description, row.description)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

  return [
    row.date,
    row.type,
    Number(row.amount).toFixed(2),
    description,
  ].join("|");
}

/**
 * What a line may say where it is saved: first all of it, and then only one of its texts, as it was up to the version 1.0.49.
 */
export function savedSignatures(row: StatementLine) {
  return [[row.description], row.description.split(" • ")].map((texts) =>
    texts.flatMap((text) => [text, readAsSaved(text, LOST_LETTER)]).map((description) => statementRowSignature({ ...row, description })),
  );
}

type PaidEntry = { id: string; type: "income" | "expense"; description: string; amount: number | string; due_date: string; created_at: string; recurrence_date: string | null; installment_number: number | null; transfer_id?: string | null };

/**
 * Whether an entry came from a line of the bank of another day, and so is not the one being read: sales of one price or a
 * fee, week after week. The lines imported together were saved at the same instant, with the day of the bank in both
 * dates. One saved alone is known by its text. The side of a transfer may have been written from the statement of the other
 * bank, on the day of that one, and is still to be confirmed here, unless `ofHere` knows that it is of this one.
 * Recurrences and installments are also saved together, but never by the bank.
 */
export function fromOtherLines<Entry extends PaidEntry>(entries: Entry[], paidOn: (entry: Entry) => string, ofHere: (entry: Entry) => boolean = () => false) {
  const planned = (entry: Entry) => Boolean(entry.recurrence_date || entry.installment_number);
  const atOnce = new Map<string, number>();
  for (const entry of entries) {
    if (entry.created_at && !planned(entry) && entry.due_date === paidOn(entry)) atOnce.set(entry.created_at, (atOnce.get(entry.created_at) ?? 0) + 1);
  }
  return (row: StatementLine, entry: Entry) => {
    const day = paidOn(entry);
    if (day === row.date || entry.due_date !== day || planned(entry) || (entry.transfer_id && !ofHere(entry))) return false;
    if ((atOnce.get(entry.created_at) ?? 0) > 1) return true;
    return savedSignatures({ ...row, date: day }).flat().includes(statementRowSignature({ ...entry, date: day, amount: Number(entry.amount) }));
  };
}

/**
 * What each line is saved as: the number that the bank gives it, or its place in a file that has none. Some banks give the
 * same number to many movements, and in the next file another line has that place. There, only the one that says the same
 * is the one already reconciled, and the others get a reference of their own.
 */
export function statementReferences(rows: StatementImportRow[], saved: Map<string, ReconciledLine>) {
  const numbers = rows.map((row) => row.sourceId?.trim() || row.id);
  const seen = new Set<string>();
  // The ones already seen in many count too: this file may have only one of them.
  const ofMany = new Set([...saved.keys()].map((reference) => /^(.+)-\d{4}-\d{2}-\d{2}-/.exec(reference)?.[1]));
  for (const number of numbers) (seen.has(number) || /^0+$/.test(number) ? ofMany : seen).add(number);

  const signatures = rows.map(savedSignatures);
  const signatureOf = (line: ReconciledLine, description = line.statement_description) =>
    statementRowSignature({ date: line.statement_date, amount: line.statement_amount, type: line.statement_type, description });
  const count = (all: string[]) => all.reduce((times, one) => times.set(one, (times.get(one) ?? 0) + 1), new Map<string, number>());
  const inAccount = count([...saved.values()].map((line) => signatureOf(line)));
  const inFile = count(signatures.flatMap((ways) => [...new Set(ways.flat())]));

  const taken = new Set<string>();
  return rows.map((row, index) => {
    const number = numbers[index];
    // In the Open Finance it is of one movement only: with another amount, it was the bank that corrected it.
    if (number.startsWith("pluggy:")) return number;

    const isOfAnother = (reference: string) => {
      const line = saved.get(reference);
      if (taken.has(reference) || !line) return taken.has(reference);
      // The number tells which one it is, whatever the text. Without a number of its own, only the text does.
      const signature = row.sourceId?.trim() && !ofMany.has(number) ? signatureOf(line, row.description) : signatureOf(line);
      const [whole, parts] = signatures[index];
      // Of a line of a sheet, only a part of the text may have been saved: it is this one when there is one saved for each that may be it.
      const isPart = reference.startsWith("tabular-") && parts.includes(signature);
      return !whole.includes(signature) && !(isPart && (inAccount.get(signature) ?? 0) >= (inFile.get(signature) ?? 0));
    };

    const inFull = `${number}-${row.date}-${row.type === "expense" ? "-" : ""}${row.amount}`;
    let reference = number;
    for (let count = 1; isOfAnother(reference); count += 1) reference = count === 1 ? inFull : `${inFull}-${count}`;
    taken.add(reference);
    return reference;
  });
}
