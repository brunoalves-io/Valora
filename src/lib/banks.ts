// TypeScript · lib/banks.ts · of which bank a statement is, when the file says so

export type Bank = {
  /** With its article, to go after "é" or "conta": "do Nubank", "da Stone". */
  of: string;
  /** The numbers of the bank, that come in an OFX. */
  codes: number[];
  /** How its name is written, in a file or in the name of an account. */
  name: RegExp;
  /** For a name that is also of something else, only this in the name of an account is surely the bank. */
  surely?: RegExp;
};

const BANKS: Bank[] = [
  { of: "do Banco do Brasil", codes: [1], name: /\bbanco do brasil\b|\bbb\b/ },
  { of: "do Santander", codes: [33], name: /\bsantander\b/ },
  { of: "do Banrisul", codes: [41], name: /\bbanrisul\b/ },
  { of: "do BRB", codes: [70], name: /\bbrb\b/ },
  { of: "do Inter", codes: [77], name: /\binter(?:medium)?\b/ },
  { of: "da XP", codes: [102, 348], name: /\bxp\b/ },
  { of: "da Caixa Econômica", codes: [104], name: /\bcaixa\b|\bcef\b/, surely: /\bcaixa (?:economica|federal)\b|\bcef\b|^(?:(?:conta|corrente|poupanca|banco|da|na) )*caixa(?: (?:conta|corrente|poupanca|cc|cp|p[jf]))*$/ },
  { of: "da Stone", codes: [197], name: /\bstone\b/ },
  { of: "do BTG", codes: [208], name: /\bbtg\b/ },
  { of: "do Bradesco", codes: [237], name: /\bbradesco\b/ },
  { of: "do Nubank", codes: [260], name: /\bnu(?:bank|conta)?\b/ },
  { of: "do PagBank", codes: [290], name: /\bpag ?(?:bank|seguro)\b/ },
  { of: "do Mercado Pago", codes: [323], name: /\bmercado ?pago\b/ },
  { of: "do C6", codes: [336], name: /\bc6(?:bank)?\b/ },
  { of: "do Itaú", codes: [341], name: /\bitau\b/ },
  { of: "do PicPay", codes: [380], name: /\bpic ?pay\b/ },
  { of: "da Cora", codes: [403], name: /\bcora\b/ },
  { of: "do Safra", codes: [422], name: /\bsafra\b/ },
  { of: "do Sicredi", codes: [748], name: /\bsicredi\b/ },
  { of: "do Sicoob", codes: [756], name: /\b(?:sicoob|bancoob)\b/ },
];

const written = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Whether the name of an account may be of this bank, and whether it surely is. */
export const mayBeNamedAfter = (name: string, bank: Bank) => bank.name.test(written(name));
export const isNamedAfter = (name: string, bank: Bank) => (bank.surely ?? bank.name).test(written(name));
export const isNamedAfterAnother = (name: string, bank: Bank) => BANKS.some((other) => other !== bank && isNamedAfter(name, other));

/** An OFX has the number of the bank, its name, or both. When they do not agree, or there are two banks, it is not said. */
export function bankOfOfx(text: string): Bank | undefined {
  const codes = [...text.matchAll(/<BANKACCTFROM>\s*<BANKID>\s*(\d+)/gi)].map(([, code]) => Number(code));
  const org = /<ORG>([^<\r\n]+)/i.exec(text)?.[1] ?? "";
  const numbered = new Set(codes.map((code) => BANKS.find((bank) => bank.codes.includes(code)) ?? code));
  const said = new Set([...[...numbered].filter((one) => typeof one !== "number"), ...BANKS.filter((bank) => mayBeNamedAfter(org, bank))]);
  return said.size === 1 && numbered.size < 2 ? [...said][0] : undefined;
}

/** The other files do not have it. The one of Nubank is known by its name, or by its columns when it was renamed. */
export function bankOfTable(fileName: string, text: string): Bank | undefined {
  const isNubank = /^NU_\d+_\d{2}[A-Z]{3}\d{4}_/.test(fileName) || /^\ufeff?"?Data"?,"?Valor"?,"?Identificador"?,"?Descri/.test(text);
  return isNubank ? BANKS.find(({ codes }) => codes.includes(260)) : undefined;
}
