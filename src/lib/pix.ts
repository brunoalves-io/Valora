// TypeScript · lib/pix.ts · the Pix key of the company, and the code that charges with it · no interface here
//
// The "copia e cola" of a fixed QR Code, as the Banco Central writes it (BR Code): nobody else takes part, the bank of who
// pays reads the key and the amount from it.

export type PixKind = "cnpj" | "cpf" | "phone" | "email" | "random";

export const PIX_KINDS: Array<{ kind: PixKind; label: string; example: string }> = [
  { kind: "cnpj", label: "CNPJ", example: "00.000.000/0000-00" },
  { kind: "cpf", label: "CPF", example: "000.000.000-00" },
  { kind: "phone", label: "Celular", example: "(00) 90000-0000" },
  { kind: "email", label: "E-mail", example: "financeiro@empresa.com.br" },
  { kind: "random", label: "Chave aleatória", example: "00000000-0000-0000-0000-000000000000" },
];

const ONE_OF: Record<PixKind, string> = {
  cnpj: "um CNPJ", cpf: "um CPF", phone: "um celular com DDD", email: "um e-mail", random: "uma chave aleatória, com 32 letras e números",
};

/** The digits that close a CPF or a CNPJ. A letter, in the CNPJ that has them, is worth its place after the zero. */
function closes(value: string, longest: number) {
  const body = value.slice(0, -2);
  const digit = (part: string) => {
    let sum = 0;
    Array.from(part).reverse().forEach((char, index) => { sum += (char.charCodeAt(0) - 48) * ((index % (longest - 1)) + 2); });
    return sum % 11 < 2 ? 0 : 11 - (sum % 11);
  };
  const first = digit(body);
  return value.endsWith(`${first}${digit(`${body}${first}`)}`) && !/^(.)\1+$/.test(value);
}

/** The areas that exist (DDD). */
export const AREAS = "1[1-9]|2[12478]|3[1-578]|4[1-9]|5[1345]|6[1-9]|7[134579]|8[1-9]|9[1-9]";
/** An area that exists and a number of cell phone: a CPF rarely passes for one. */
const CELL_PHONE = new RegExp(`^(${AREAS})9\\d{8}$`);

/** What the bank knows the key by, or `null` when this is not a key of that kind. */
export function pixKeyFrom(kind: PixKind, typed: string): string | null {
  const text = typed.trim();
  const plain = text.replace(/[\s./()-]/g, "").toUpperCase();
  switch (kind) {
    case "cpf":
      return /^\d{11}$/.test(plain) && closes(plain, 12) ? plain : null;
    case "cnpj":
      return /^[0-9A-Z]{12}\d{2}$/.test(plain) && closes(plain, 9) ? plain : null;
    case "phone": {
      const number = plain.replace(/^\+55|^0(?=\d{11}$)|^55(?=\d{11}$)/, "");
      return CELL_PHONE.test(number) ? `+55${number}` : null;
    }
    case "email": {
      const email = text.toLowerCase();
      return email.length <= 77 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(email) ? email : null;
    }
    case "random": {
      const found = /^([0-9a-f]{8})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{4})([0-9a-f]{12})$/.exec(text.replace(/[\s-]/g, "").toLowerCase());
      return found && found.slice(1).join("-");
    }
  }
}

export const notAPixKey = (kind: PixKind) => `Confira a chave: ela não é ${ONE_OF[kind]}.`;

/** Each kind has a form that no other has. */
export function pixKindOf(key: string): PixKind {
  if (key.includes("@")) return "email";
  if (key.startsWith("+")) return "phone";
  if (key.length === 36) return "random";
  return key.length === 11 ? "cpf" : "cnpj";
}

/** As people write it. */
export function writtenPixKey(key: string) {
  switch (pixKindOf(key)) {
    case "cpf":
      return key.replace(/^(.{3})(.{3})(.{3})(.{2})$/, "$1.$2.$3-$4");
    case "cnpj":
      return key.replace(/^(.{2})(.{3})(.{3})(.{4})(.{2})$/, "$1.$2.$3/$4-$5");
    case "phone":
      return key.replace(/^\+55(\d{2})(\d{5})(\d{4})$/, "($1) $2-$3");
    default:
      return key;
  }
}

export const namedPixKey = (key: string) => `${PIX_KINDS.find(({ kind }) => kind === pixKindOf(key))!.label} ${writtenPixKey(key)}`;

/** The name and the city go without accents, and are cut where the rule cuts them. */
function plainText(text: string, length: number) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^A-Za-z0-9 .,&/-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, length).trim();
}

function checksum(text: string) {
  let sum = 0xffff;
  for (const char of text) {
    sum ^= char.charCodeAt(0) << 8;
    for (let bit = 0; bit < 8; bit += 1) sum = ((sum << 1) ^ (sum & 0x8000 ? 0x1021 : 0)) & 0xffff;
  }
  return sum.toString(16).toUpperCase().padStart(4, "0");
}

const field = (id: string, value: string) => `${id}${String(value.length).padStart(2, "0")}${value}`;

/** The code that charges this amount. The bank shows who receives by the key, and not by the name that is here. */
export function pixCode({ key, name, city, cents }: { key: string; name: string; city?: string | null; cents: number }) {
  const code = [
    field("00", "01"),
    field("26", field("00", "br.gov.bcb.pix") + field("01", key)),
    field("52", "0000"),
    field("53", "986"),
    field("54", (cents / 100).toFixed(2)),
    field("58", "BR"),
    // Both have to be there: a company may have no city in its record, or a name in another alphabet.
    field("59", plainText(name, 25) || "Recebedor"),
    field("60", plainText(city ?? "", 15) || "Brasil"),
    field("62", field("05", "***")),
    "6304",
  ].join("");
  return code + checksum(code);
}
