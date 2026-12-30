// TypeScript · lib/whatsapp.ts · the number of a customer, and the message that charges a bill · no interface here
//
// The link is the "conversa em um clique" of WhatsApp (wa.me). It only opens the conversation with the message written: who
// sends it is the person. The code of the Pix does not go in it: a phone may only copy a message whole, and the bank refuses
// the code with anything around it.
import { writtenDate } from "./dates";
import { AREAS } from "./pix";

const LOCAL = new RegExp(`^(${AREAS})(9\\d{8}|[2-5]\\d{7})$`);
/** What goes between the digits of one number. A letter, a bar or a comma is already between two. */
const MARKS = "[^\\d\\p{L}/,;]";
/**
 * The area and the number in the groups that people write, and no other digit: those of "3222-1111 ramal 23" together are the
 * number of somebody in another area, and those of a number with one missing may be too.
 */
const NUMBER =
  `(?:0\\D*)?((?:${AREAS})${MARKS}{0,5}(?:9${MARKS}{0,3}\\d{4}${MARKS}{0,3}\\d{4}|9\\d{2}${MARKS}\\d{3}${MARKS}\\d{3}|[2-5]\\d{3}${MARKS}{0,3}\\d{4}))\\D*$`;
/** 55 is an area, and the beginning of numbers, too: in "5532-3111 - 3112" it is not the country. */
const FROM_BRAZIL = new RegExp(`^\\D*(?:55(?!\\d{2}-|.*\\s-\\s)\\D*)?${NUMBER}`, "u");
const WITH_THE_COUNTRY = new RegExp(`^\\D*(?:\\+|00)\\D*55\\D*${NUMBER}`, "u");
const ABROAD = /^\D*(?:\+|00)([\d\s().-]+)\D*$/;
/** Only 1 and 7 are countries of one digit: "+5 11" is 55 with one missing. */
const NO_COUNTRY = /^\D*(\+|00)\D*[2-689]\D/;
/** As in "- 22" or "(22)" at the end: a second ending, or an extension. */
const MORE_AT_THE_END = /(\s-\s*|\()\d+\D*$/;

/** The number as the link takes it, with the country and only digits. `null` when the record has no number that is surely one. */
export function whatsAppNumber(typed: string | null | undefined): string | null {
  const text = typed?.trim() ?? "";
  if (text.length > 80) return null;
  if (/^\D*(\+|00)\D*(?!55)\d/.test(text)) {
    const [, rest] = ABROAD.exec(text) ?? [];
    if (!rest || NO_COUNTRY.test(text) || MORE_AT_THE_END.test(text)) return null;
    const number = rest.replace("(0)", "").replace(/\D/g, "");
    // "+11 98765-4321" is an area with a plus. With less than ten digits, one is missing, or it is "00 98765-4321", with no area.
    const local = new RegExp(`^(${AREAS})(9\\d{8}|[2-9]\\d{7})$`).test(number);
    return /^[1-9]\d{9,14}$/.test(number) && !local ? number : null;
  }
  const found = (/^\D*(\+|00)/.test(text) ? WITH_THE_COUNTRY : FROM_BRAZIL).exec(text);
  return found && `55${found[1].replace(/\D/g, "")}`;
}

/** As people write it. */
export const writtenWhatsApp = (number: string) =>
  number.startsWith("55") && LOCAL.test(number.slice(2))
    ? number.replace(/^55(\d{2})(\d+)(\d{4})$/, "($1) $2-$3")
    : `+${number}`;

/** What the customer reads. The code comes after it, alone. */
export function chargeMessage({ company, description, amount, dueDate, today }: {
  company: string;
  description: string;
  /** Already written, as in "R$ 10,00". */
  amount: string;
  dueDate: string;
  today: string;
}) {
  const late = dueDate < today;
  return [
    `Olá! Esta é uma mensagem de ${company.trim()}.`,
    "",
    late ? `Lembramos que “${description.trim()}” venceu em ${writtenDate(dueDate)} e ainda está em aberto.` : `Segue a cobrança de “${description.trim()}”.`,
    `Valor: *${amount.replace(/\s/g, " ")}*`,
    ...(late ? [] : [`Vencimento: ${writtenDate(dueDate)}`]),
    "",
    "Para pagar com Pix, copie o código da próxima mensagem e cole em “Pix copia e cola”, no aplicativo do seu banco.",
    ...(late ? ["", "Se já pagou, desconsidere esta mensagem."] : []),
  ].join("\n");
}

/** Without a number, WhatsApp asks for the contact. */
export const whatsAppLink = (number: string | null, message: string) => `https://wa.me/${number ?? ""}?text=${encodeURIComponent(message)}`;
