// TypeScript · lib/cardBill.ts · the bill of a credit card, as the banks export it
import { addMonths } from "./installments";
import { isBalance, normalizeKey, openBankFile, parseDelimitedRows, parseNumericValue, plain, readOfxTag, toIsoDate } from "./statementImport";

export type BillLine = {
  id: string;
  date: string;
  /** Where it was bought, without the number of the installment. */
  shop: string;
  /** Always more than zero: what a `credit` takes from the bill is told by its kind. */
  amount: number;
  kind: "purchase" | "credit";
  /** 3 and 10 in “Parcela 3 de 10”; 1 and 1 in what was paid at once. */
  part: number;
  parts: number;
  /** Nubank gives an installment after the first the day on which the bill began, and not the one of the purchase. */
  noDay?: true;
  /** Whose card it was, in a bill of more than one. */
  holder: string;
};

export type CardBill = {
  format: "CSV" | "Excel" | "OFX";
  lines: BillLine[];
  /** When the bill is due, as 2026-12-05, or only its month, as 2026-12. Many files do not tell. */
  due: string | null;
  /** The last digits of the cards that are in it. */
  digits: string[];
  /** Payments, balances and totals: they are not purchases. */
  leftOut: number;
  /** Lines that look like something that was charged, without a day or an amount that can be read. */
  unread: { text: string; amount: number | null }[];
  /** Purchases with an installment that cannot be read: Excel makes a date of 3/10. They go in as if they were paid at once. */
  unclear: string[];
};

const NO_PDF = "O Valora ainda não lê fatura em PDF. No site ou no aplicativo do banco, baixe a fatura em CSV, Excel ou OFX.";
const ZIPPED = "Este arquivo está compactado. Extraia a fatura que está dentro dele e escolha o arquivo extraído.";
const OF_AN_ACCOUNT =
  "Este arquivo parece ser o extrato de uma conta, e não a fatura de um cartão. Para ele, use “Importar extrato” em Lançamentos.";
const NO_PURCHASES =
  "Não encontrei compras neste arquivo. Confira se ele é a fatura do cartão, em CSV, Excel ou OFX, com data, descrição e valor em cada linha.";

/** The payment of the bill before this one, whatever its sign. PAG*LOJA is a purchase: that is how a payment company signs. */
const PAYMENT =
  /^(?:inclusao de pagamento|pagamentos?(?:$|[ -]+(?:on ?line|receb|efetuad|valid|(?:(?:de|da|sua|com|em|por) )*(?:fatura|debito\b)))|(?:pagto|pgto|pag)\.?(?:$| +(?:on ?line|receb|efetuad|(?:de |da )?fat(?:ura)?\b|deb(?:ito)?\b|cobranca\b))|obrigado pelo pagamento|deb(?:ito)?\.? autom\w* (?:(?:de|da|em) )?fat)/;
/** On the side of what is taken from the bill, fewer words are enough. A bank slip paid with the card is a purchase. */
const PAID = /^(?:pagamentos?\b|pagto\b|pgto\b|pag (?:bol|pix)|credito de pagamento\b|deb(?:ito)?\.? autom)/;
/** What was owed before, what is still owed and the sums. */
const SUMMARY =
  /^(?:(?:saldo|sdo) (?:da |de |do |desta |em )?(?:fatura|rotativo|credor|devedor|anterior|financiado|atraso|restante)|(?:valor (?:da )?)?fatura anterior|credito de (?:atraso|rotativo)|valor pendente do mes|controle de saldo|dolar de conversao|(?:sub)?tota(?:l|is) (?:da|de|do|desta|das|dos|a) (?:fatura|compras?|creditos?|despesas?|lancamentos?|pagar|nacion|internac)|devolucao (?:de |do )?(?:sdo|saldo)|estorno de (?:pagamento(?! de boleto)|pagto|pgto)\b)/;
/** What gives money back, when the amount does not say it. */
const GIVES_BACK = /^(?:estorno|cancelamento|desconto|cashback|credito (?:de|por|na|em))\b/;
/** What only a bank account has. */
const OF_ACCOUNTS = /^(?:pix|ted|doc|transferencia)(?: \w+)? (?:enviad|recebid)|^(?:saque|deposito)\b/;

const toCents = (value: number) => Math.round(value * 100);
const textOf = (cell: unknown) => (cell instanceof Date ? "" : String(cell ?? "").trim());
/** C takes from the bill, and D goes in it. */
const sided = (amount: number, side = "") => (/^c/i.test(side) ? -Math.abs(amount) : /^d/i.test(side) ? Math.abs(amount) : amount);
/** BTG writes RR$ in its text. The letter of 900,00C is part of the amount. */
function amountOf(cell: unknown) {
  if (cell instanceof Date) return NaN;
  const amount = parseNumericValue(typeof cell === "string" ? cell.replace(/RR\$/, "R$") : cell);
  return sided(amount, /\d\s*([CD])[RB]?\s*$/i.exec(textOf(cell))?.[1]);
}
const isDay = (cell: unknown) => (typeof cell === "number" ? cell > 20000 && cell < 80000 : Boolean(toIsoDate(cell)));

/** The name of the shop. Some banks write the city and the country after it, each one in its own column of spaces. */
function shopOf(text: string) {
  return text
    .replace(/\s{2,}\S.*\s+(?:BRA?|[A-Z]{2,3})\s*$/, "")
    .replace(/\s+/g, " ")
    .replace(/^[\s•·|-]+|[\s•·|(-]+$/g, "")
    .trim();
}

const inRange = (part: number, parts: number) => part >= 1 && parts >= 2 && part <= parts && parts <= 120;

/** As Nubank writes it. */
const OF_NUBANK = /\s-\sParcela \d{1,3}\/\d{1,3}$/;
/** Loja - Parcela 3/10, LOJA PARC 03/10 CIDADE and Loja (3/10). */
const PART_FORMS = [
  /[\s(•-]*\bparc(?:ela)?s?\.?\s*(\d{1,3})\s*(?:\/|de)\s*(\d{1,3})\b\)?/i,
  /\s*\((\d{1,3})\s*\/\s*(\d{1,3})\)\s*$/,
];
/** LOJA 03/10 and, when the name was cut, LOJAEXEMPL03/10. It may be a day too: only in a file that does not write them in another way. */
const LOOSE_FORM = /(?:\s+|(?<=[a-z]))(\d{2})\/(\d{2})\s*$/i;
const isLoose = (texts: string[]) => !texts.some((text) => PART_FORMS.some((form) => form.test(text)));

/** The installment that a description tells, and the description without it. */
function partIn(text: string, loose: boolean) {
  for (const form of loose ? [...PART_FORMS, LOOSE_FORM] : PART_FORMS) {
    const found = form.exec(text);
    if (!found || !inRange(Number(found[1]), Number(found[2]))) continue;
    // What comes after it is the city.
    const shop = text.slice(0, found.index).trim() ? text.slice(0, found.index) : text.slice(found.index + found[0].length);
    return { part: Number(found[1]), parts: Number(found[2]), shop };
  }
  return { part: 1, parts: 1, shop: text };
}

const MONTHS = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];

/**
 * From a column of its own: 3/10, (03/10), 3 de 10 and Parcela 3 de 10. The others say Única, or nothing. Saved again in Excel,
 * 3/10 is 03/out and 10/24 is out/24.
 */
function partOf(cell: unknown) {
  const text = textOf(cell).replace(new RegExp(MONTHS.join("|"), "i"), (name) => String(MONTHS.indexOf(name.toLowerCase()) + 1));
  const [, part, parts] = /(\d{1,3})\s*(?:\/|de)\s*(\d{1,3})/i.exec(text) ?? [];
  return part && inRange(Number(part), Number(parts)) ? { part: Number(part), parts: Number(parts) } : null;
}
/** Something is there, and it is not that it was paid at once: “ de 1”, 1/1 and 1. */
const isUnclear = (cell: unknown) => cell instanceof Date || (/\d/.test(textOf(cell)) && !/^\D*(?:0*[01])?\D*(?:0*[01])?\D*$/.test(textOf(cell)));

/** A column with D or C beside the amount. */
const SIDE = /^(?:dc|cd|debcred|creditodebito|debitocredito)$/;

type Columns = { date: number; text: number; amount: number; part: number; kind: number; holder: number; digits: number; side: number; signals: boolean; loose: boolean; ofAccount: boolean };

/** Where each thing is, in the line with the names of the columns. The amount is the one in reais. */
function columnsOf(line: unknown[]): Columns | null {
  if (line.some((cell) => isDay(cell) || Number.isFinite(amountOf(cell)))) return null;
  const names = line.map((cell) => normalizeKey(textOf(cell)));
  const find = (...forms: RegExp[]) => forms.map((form) => names.findIndex((name) => form.test(name))).find((at) => at >= 0) ?? -1;
  const date = find(/^(?:data|date|dt)(?!.*(?:vencimento|valor))/);
  const amount = find(/^valor(?:em)?(?:r|rs|reais|brl)$/, /^(?:valor|amount)$/, /^valor(?!.*(?:us|dolar|total|limite))/);
  const text = find(/^(?:descricao|title|titulo|estabelecimento|lancamentos?|historico|transac(?:ao|oes)|description|detalhes|compra)$/, /^(?:descricao|lancamento|estabelecimento|historico)/);
  if (date < 0 || amount < 0 || text < 0 || new Set([date, amount, text]).size < 3) return null;
  const part = find(/^parcela/);
  const digits = find(/^(?:final|numero)(?:d[eo])?cartao/, /^adicional$/);
  const isNubank = /^date(?:category)?titleamount$/.test(names.join(""));
  const holder = find(/^portador$/, /^nome(?:nocartao|cartao)?$/, /^titularidade$/);
  return {
    date, amount, text, part, digits, holder,
    kind: find(/^tipo(?!d[eo]cartao)/),
    side: find(SIDE),
    signals: part >= 0 || digits >= 0 || names.some((name) => /^portador$|^nome(?:no)?cartao$/.test(name)) || isNubank,
    loose: part < 0 && !isNubank,
    ofAccount: names.some((name) => /^saldo|^identificador$|^(?:credito|debito|entradas?|saidas?)$/.test(name) || SIDE.test(name)),
  };
}

/** `guessed` when the year is not in the file. */
type Raw = Omit<BillLine, "id" | "amount" | "kind"> & { amount: number; text: string; guessed?: boolean };
type Reading = Pick<CardBill, "unread" | "unclear"> & { raws: Raw[]; leftOut: number; signals: boolean; ofAccount: boolean; digits: Set<string>; due: string | null };

const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000;

/** The month that the bill has as its title, as in “Fatura de janeiro/2026”. */
function monthIn(grid: unknown[][]) {
  for (const line of grid) {
    if (line.some(isDay)) continue;
    const [, name, year] = /\b(jan|fev|mar|abr|mai|jun|jul|ago|set|out|nov|dez)(?:eiro|ereiro|co|il|o|ho|sto|embro|ubro)?\b\.?\s*(?:de|\/|-)?\s*(20\d{2})\b/.exec(plain(line.map(textOf).join(" "))) ?? [];
    if (year) return `${year}-${String(MONTHS.indexOf(name) + 1).padStart(2, "0")}-28`;
  }
  return null;
}

/** The day beside the word “Vencimento”, after it or in the line below. Without the year, it is the one next to the title or to the purchases. */
function dueIn(grid: unknown[][], purchases: string) {
  const latest = monthIn(grid) ?? purchases;
  const read = (cell: unknown) => {
    const text = cell instanceof Date || typeof cell === "number" ? "" : textOf(cell);
    const [, day, month] = /^(\d{1,2})\/(\d{1,2}|[a-z]{3})$/i.exec(text) ?? [];
    if (!day) return isDay(cell) ? toIsoDate(cell) : null;
    const year = Number(latest.slice(0, 4));
    return [year - 1, year, year + 1]
      .map((one) => toIsoDate(`${day}/${month}/${one}`))
      .filter((one): one is string => Boolean(one))
      .sort((a, b) => daysBetween(a, latest) - daysBetween(b, latest))[0] ?? null;
  };
  for (const [at, line] of grid.entries()) {
    const column = line.findIndex((cell) => /\bvencimento\b/.test(plain(textOf(cell))));
    if (column < 0 || columnsOf(line)) continue;
    const beside = textOf(line[column]).split(/vencimento\s*:?/i)[1]?.trim();
    const found = [beside, ...line.slice(column + 1), grid[at + 1]?.[column]].map(read).find(Boolean);
    if (found) return found;
  }
  return null;
}

/** Each block of a bill, as the one of each card, has the names of the columns again. */
function readGrid(grid: unknown[][]): Reading {
  const reading: Reading = { raws: [], unread: [], unclear: [], leftOut: 0, signals: false, ofAccount: false, digits: new Set(), due: null };
  let columns: Columns | null = null;
  // Without any name, what is copied from the site has only the day, the description and the amount.
  const filled = grid.map((line) => line.filter((cell) => textOf(cell) || cell instanceof Date));
  if (!grid.some(columnsOf) && filled.every((line) => line.length === 3 && isDay(line[0]) && Number.isFinite(amountOf(line[2])))) {
    grid = filled;
    columns = { date: 0, text: 1, amount: 2, part: -1, kind: -1, holder: -1, digits: -1, side: -1, signals: false, loose: true, ofAccount: false };
  }
  const loose = isLoose(grid.flatMap((line) => line.map(textOf)));

  for (const line of grid) {
    const named = columnsOf(line);
    if (named) {
      columns = named;
      reading.signals ||= named.signals;
      reading.ofAccount ||= named.ofAccount;
      continue;
    }
    const whole = line.map(textOf).join(" ");
    if (!columns || !isDay(line[columns.date])) {
      if (/\bfatura\b/.test(plain(whole))) reading.signals = true;
      for (const [, four] of whole.matchAll(/(?:final|[x*•]{2,})[\s.]*(\d{4})(?!\d)/gi)) reading.digits.add(four);
    }
    if (!columns) continue;

    const text = textOf(line[columns.text]);
    const amount = sided(amountOf(line[columns.amount]), textOf(line[columns.side]));
    const date = isDay(line[columns.date]) ? toIsoDate(line[columns.date]) : null;
    if (!date) {
      // A title, a note or a total. With a description of its own and an amount, it may be something that was charged.
      const words = line.map(textOf).filter((one) => /[a-z]{2}/i.test(one) && !Number.isFinite(amountOf(one)));
      if (Number.isFinite(amount) && amount && words.length && !words.some((one) => isBalance(one) || SUMMARY.test(plain(one)) || /^(?:sub)?tota(?:l|is)\b/.test(plain(one)))) reading.unread.push({ text: words.includes(text) ? text : words[0], amount });
      continue;
    }
    if (!text || !Number.isFinite(amount)) {
      if (isBalance(text)) reading.leftOut += 1;
      else reading.unread.push({ text: text || "Linha sem descrição", amount: Number.isFinite(amount) ? amount : null });
      continue;
    }

    const kind = columns.kind < 0 ? "" : textOf(line[columns.kind]);
    if (/^(?:compra a vista|parcela)/.test(plain(kind))) reading.signals = true;
    const own = partOf(line[columns.part]) ?? (/^parcela/i.test(kind) ? partOf(kind) : null);
    const inText = partIn(text, loose && columns.loose && !/^(?:compra|parcela)/i.test(kind));
    if (!own && inText.parts === 1 && isUnclear(line[columns.part])) reading.unclear.push(shopOf(text));
    const digits = columns.digits < 0 ? "" : (/(\d{4})\D*$/.exec(textOf(line[columns.digits]))?.[1] ?? "");
    if (digits) reading.digits.add(digits);
    const holder = columns.holder < 0 ? "" : textOf(line[columns.holder]).replace(/\s+/g, " ");
    reading.raws.push({
      date, text, amount,
      shop: shopOf(inText.shop),
      ...(own ?? { part: inText.part, parts: inText.parts }),
      holder: [holder, digits && `final ${digits}`].filter(Boolean).join(" · "),
      guessed: /^\d{1,2}\D+\d{0,2}$/.test(textOf(line[columns.date])),
    });
  }
  return reading;
}

function readOfx(text: string): Reading {
  const reading: Reading = { raws: [], unread: [], unclear: [], leftOut: 0, signals: /<(?:CREDITCARDMSGSRS|CCSTMT|CCACCTFROM)/i.test(text), ofAccount: false, digits: new Set(), due: null };
  if (!reading.signals && /<(?:BANKMSGSRS|BANKACCTFROM)/i.test(text)) throw new Error(OF_AN_ACCOUNT);
  const four = /(\d{4})\D*$/.exec(readOfxTag(text, "ACCTID"))?.[1];
  if (four) reading.digits.add(four);

  const loose = isLoose([...text.matchAll(/<(?:MEMO|NAME)>([^<\r\n]+)/gi)].map(([, one]) => one));
  for (const [, block] of text.replace(/\r/g, "").matchAll(/<STMTTRN>([\s\S]*?)(?=<STMTTRN>|<\/BANKTRANLIST>|$)/gi)) {
    const date = toIsoDate(readOfxTag(block, "DTPOSTED") || readOfxTag(block, "DTUSER"));
    const amount = parseNumericValue(readOfxTag(block, "TRNAMT"), false);
    const texts = [readOfxTag(block, "NAME"), readOfxTag(block, "MEMO")].filter((one, index, all) => one && all.indexOf(one) === index);
    const written = decoded(texts.join(" • "));
    if (!date || !written || !Number.isFinite(amount)) {
      if (isBalance(written)) reading.leftOut += 1;
      else reading.unread.push({ text: written || "Linha sem descrição", amount: Number.isFinite(amount) ? amount : null });
      continue;
    }
    const { shop, part, parts } = partIn(written, loose);
    reading.raws.push({ date, text: written, amount, shop: shopOf(shop), part, parts, holder: "" });
  }
  return reading;
}

const decoded = (text: string) => text.replace(/&(?:amp|lt|gt|quot|apos|#39);/g, (mark) => ({ "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"' })[mark] ?? "'");

/** The text of Banco do Brasil has columns made of spaces: the day, the shop, the country and the amounts in reais and in dollars. */
function spacedGrid(text: string) {
  const lines = text.split(/\r?\n/);
  const rows = lines.flatMap((line) => {
    const [, date, shop, amount] = /^\s*(\d{2}\/\d{2}(?=\s)|\d{2}[./]\d{2}[./]\d{4})\s*(\S.*?)\s+(-?[\d.]*\d,\d{2})\s+-?[\d.]*\d,\d{2}\s*$/.exec(line) ?? [];
    return date ? [[date, shop, amount]] : [];
  });
  return rows.length ? [...lines.filter((line) => /vencimento|cart[aã]o/i.test(line)).map((line) => [line]), ["Data", "Descrição", "Valor"], ...rows] : null;
}

/** Each way of dividing the text in columns. Inter already sent each line whole inside quotation marks. */
function gridsOf(text: string): unknown[][][] {
  const clean = text.replace(/^\uFEFF/, "");
  const divide = (one: string) => [";", "\t", ","].map((delimiter) => parseDelimitedRows(one, delimiter));
  const grids = divide(clean);
  const [, , byComma] = grids;
  if (byComma.length > 1 && byComma.every((line) => line.length === 1)) grids.push(...divide(byComma.map(([line]) => line).join("\n")));
  const spaced = spacedGrid(clean);
  return spaced ? [...grids, spaced] : grids;
}

const joined = (readings: Reading[]): Reading => ({
  raws: readings.flatMap(({ raws }) => raws),
  unread: readings.flatMap(({ unread }) => unread),
  unclear: readings.flatMap(({ unclear }) => unclear),
  leftOut: readings.reduce((sum, { leftOut }) => sum + leftOut, 0),
  signals: readings.some(({ signals }) => signals),
  ofAccount: readings.some(({ ofAccount }) => ofAccount),
  digits: new Set(readings.flatMap(({ digits }) => [...digits])),
  due: null,
});

/** Nubank_2026-12-05.csv, Fatura2026-12-05.csv and fatura-inter-2026-12.csv. */
function dueInName(name: string) {
  const [, year, month, day] = /(?:nubank|fatura)\D{0,20}?(20\d{2})-(\d{2})(?:-(\d{2}))?(?!\d)/i.exec(name) ?? [];
  if (!year || !toIsoDate(`${year}-${month}-${day ?? "01"}`)) return null;
  return day ? `${year}-${month}-${day}` : `${year}-${month}`;
}

/**
 * On which side of the zero the purchases are. In the sheets they have no sign, and in OFX they have a minus. A file goes
 * against that only with proof: most of its purchases are on the other side, and the payment is not, or nearly all of them are.
 */
function purchaseSign(raws: Raw[], usual: 1 | -1) {
  const isPaid = ({ text }: Raw) => PAYMENT.test(plain(text));
  const others = raws.filter((raw) => raw.amount && !isPaid(raw) && !GIVES_BACK.test(plain(raw.text)));
  const against = others.filter(({ amount }) => Math.sign(amount) !== usual).length;
  const paidOnUsual = raws.some((raw) => isPaid(raw) && Math.sign(raw.amount) === usual);
  const usually = others.length - against;
  return against > usually && (paidOnUsual || (against >= 4 && against >= usually * 3)) ? -usual : usual;
}

export async function parseCardBill(file: File): Promise<CardBill> {
  if (/\.pdf$/i.test(file.name)) throw new Error(NO_PDF);
  if (/\.(?:zip|rar|7z)$/i.test(file.name)) throw new Error(ZIPPED);
  const { text, isText, sheets } = await openBankFile(file, "a fatura");
  if (/^\s*%PDF/.test(text)) throw new Error(NO_PDF);

  const isOfx = /\.(?:ofx|qfx)$/i.test(file.name) || /<STMTTRN>/i.test(text.slice(0, 20000));
  let grid: unknown[][] = [];
  let reading: Reading;
  if (isOfx) reading = readOfx(text);
  else if (sheets) {
    grid = sheets.flatMap((sheet) => sheet.grid);
    reading = joined(sheets.map((sheet) => readGrid(sheet.grid)));
  } else {
    const read = gridsOf(text).map((one) => ({ one, reading: readGrid(one) }));
    const best = read.reduce((a, b) => (b.reading.raws.length > a.reading.raws.length ? b : a));
    [grid, reading] = [best.one, best.reading];
  }

  const { raws } = reading;
  const sign = purchaseSign(raws, isOfx ? -1 : 1);
  if (!isOfx) {
    const others = raws.filter(({ text: one }) => !PAYMENT.test(plain(one)));
    const outgoing = others.filter(({ amount }) => amount < 0).length;
    const ofAccounts = others.filter(({ text: one }) => OF_ACCOUNTS.test(plain(one))).length;
    if (!reading.signals && (reading.ofAccount || outgoing * 2 > others.length || ofAccounts > 1)) throw new Error(OF_AN_ACCOUNT);
  }

  const unsigned = !raws.some(({ amount }) => amount * sign < 0);
  let leftOut = reading.leftOut;
  // A bill has nothing from after it is due. Without a year in its days, one of last year was read as if it were of this one.
  const latest = raws.map(({ date }) => date).sort().at(-1) ?? "";
  const due = (latest && dueIn(grid, latest)) || dueInName(file.name);
  const datedBy = (date: string) => {
    while (due && date.slice(0, due.length) > due) date = addMonths(date, -12);
    return date;
  };
  const lines = raws.flatMap(({ text: written, amount, shop, guessed, ...raw }, index): BillLine[] => {
    const words = plain(written).replace(/["“”]/g, "").trim();
    const worth = amount * sign;
    if (!toCents(worth) || PAYMENT.test(words) || (worth < 0 && PAID.test(words)) || SUMMARY.test(words) || isBalance(written)) {
      leftOut += 1;
      return [];
    }
    const kind = worth < 0 || (unsigned && GIVES_BACK.test(words)) ? "credit" : "purchase";
    // The database takes no description with fewer than two letters.
    const name = shop.length > 1 ? shop : `Compra ${shop || "no cartão"}`;
    return [{ id: `${index}-${raw.date}-${toCents(amount)}`, ...raw, date: guessed ? datedBy(raw.date) : raw.date, shop: name, amount: toCents(Math.abs(amount)) / 100, kind, ...(raw.part > 1 && OF_NUBANK.test(written.trim()) && { noDay: true as const }) }];
  });
  if (!lines.length) throw new Error(leftOut && !reading.unread.length ? "Este arquivo só tem pagamentos e saldos, sem nenhuma compra." : NO_PURCHASES);

  const holders = new Set(lines.map(({ holder }) => holder));
  return {
    format: isOfx ? "OFX" : isText ? "CSV" : "Excel",
    lines: holders.size > 1 ? lines : lines.map((line) => ({ ...line, holder: "" })),
    due,
    digits: [...reading.digits],
    leftOut,
    unread: reading.unread,
    unclear: reading.unclear,
  };
}
