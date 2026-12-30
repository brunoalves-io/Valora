// TypeScript · lib/proposalPdf.ts · a proposal as the document that goes to the customer
import { money } from "../components/ui/format";
import { writtenDate } from "./dates";
import { inCents, itemsInCents } from "./money";
import { PAGE, PdfPage, printable, textWidth, wrapText, writePdf, type Ink, type Picture } from "./pdf";
import { namedPixKey } from "./pix";
import { qrCode, runs } from "./qrCode";
import { safeFileName } from "./saveFile";
import { namedTaxId } from "./taxId";

type Text = string | null | undefined;
type Amount = number | string;

export type ProposalDocument = {
  company: {
    name: string;
    legal_name?: Text;
    tax_id?: Text;
    email?: Text;
    phone?: Text;
    whatsapp?: Text;
    website?: Text;
    address_street?: Text;
    address_number?: Text;
    address_complement?: Text;
    address_district?: Text;
    address_city?: Text;
    address_state?: Text;
    postal_code?: Text;
  };
  /** What the company notes about its customer is not here: it is not for them to read. */
  customer: { name: string; document?: Text; email?: Text; phone?: Text; city?: Text };
  proposal: {
    proposal_number: number;
    title: string;
    issue_date: string;
    valid_until: string | null;
    notes: string | null;
    subtotal: Amount;
    discount: Amount;
    total: Amount;
  };
  items: Array<{ description: string; quantity: Amount; unit_price: Amount }>;
  logo?: Picture | null;
  /** What pays the total, when the company wants it in its proposals and this one can still be paid. */
  pix?: { key: string; code: string } | null;
};

const INK: Ink = [0.09, 0.13, 0.19];
const SOFT: Ink = [0.36, 0.41, 0.48];
const HAIR: Ink = [0.82, 0.85, 0.88];

const MARGIN = 48;
const RIGHT = PAGE.width - MARGIN;
const WIDTH = RIGHT - MARGIN;
/** Where the last line of a page can stand: below it is the footer. */
const BOTTOM = PAGE.height - 72;
const GAP = 18;
const TEXT = 9.5;
const LEADING = 13.5;
const SMALL = 8.5;

const quantityFormat = new Intl.NumberFormat("pt-BR", { maximumFractionDigits: 3 });
const joined = (parts: Text[], between: string) => parts.map((part) => part?.trim()).filter(Boolean).join(between);

export const proposalNumber = (value: number) => String(value).padStart(4, "0");

export const proposalFileName = ({ proposal_number, title }: { proposal_number: number; title: string }) =>
  `${joined(["proposta", proposalNumber(proposal_number), safeFileName(title).slice(0, 60).replace(/-+$/, "")], "-")}.pdf`;

/** Whether the proposal is whole: its items are there, and add up to what it says. */
export function addsUp({ subtotal, discount, total }: ProposalDocument["proposal"], items: ProposalDocument["items"]) {
  const sum = itemsInCents(items.map((item) => ({ quantity: Number(item.quantity), unit_price: Number(item.unit_price) })));
  return items.length > 0 && sum === inCents(Number(subtotal)) && sum - inCents(Number(discount)) === inCents(Number(total));
}

/** The two ways to write to the company by phone are often the same number. */
function phones({ phone, whatsapp }: ProposalDocument["company"]) {
  const digits = (value: Text) => value?.replace(/\D/g, "").replace(/^55(?=\d{10,11}$)/, "") ?? "";
  if (digits(phone) && digits(phone) === digits(whatsapp)) return [`${phone!.trim()} (telefone e WhatsApp)`];
  return [phone, digits(whatsapp) && `WhatsApp ${whatsapp!.trim()}`];
}

export function proposalPdf({ company, customer, proposal, items, logo, pix }: ProposalDocument) {
  let lost = false;
  const say = (text: string) => {
    const made = printable(text);
    lost ||= made.lost;
    return made.text;
  };

  const pages = [new PdfPage()];
  let page = pages[0];
  let y = MARGIN;
  const turn = () => {
    page = new PdfPage();
    pages.push(page);
    y = MARGIN;
  };
  /** Lines of text, one under the other, that go on in the next page. `y` is always the top of what comes. */
  const write = (lines: string[], x: number, { size = TEXT, leading = LEADING, ...how }: { size?: number; leading?: number; font?: "bold"; ink?: Ink } = {}) => {
    for (const line of lines) {
      if (y + leading > BOTTOM) turn();
      page.text(line, x, y + size, { size, ink: INK, ...how });
      y += leading;
    }
  };

  // Who makes the proposal, on the left, and which one it is, on the right.
  const number = proposalNumber(proposal.proposal_number);
  const heading = `Proposta ${number}`;
  page.text(heading, RIGHT, MARGIN + 15, { size: 17, font: "bold", ink: INK, align: "right" });
  page.text(`Emitida em ${writtenDate(proposal.issue_date)}`, RIGHT, MARGIN + 32, { size: TEXT, ink: SOFT, align: "right" });
  if (proposal.valid_until) page.text(`Válida até ${writtenDate(proposal.valid_until)}`, RIGHT, MARGIN + 46, { size: TEXT, ink: SOFT, align: "right" });

  const companyWidth = WIDTH - Math.max(textWidth(heading, 17, "bold"), 150) - GAP;
  if (logo) {
    const scale = Math.min(170 / logo.width, 52 / logo.height);
    page.picture(MARGIN, y, logo.width * scale, logo.height * scale);
    y += logo.height * scale + 12;
  }
  const companyName = say(company.name);
  write(wrapText(companyName, companyWidth, 12, "bold"), MARGIN, { size: 12, leading: 16, font: "bold" });
  const legalName = company.legal_name?.trim();
  const companyLines = [
    legalName?.toLocaleLowerCase("pt-BR") === company.name.trim().toLocaleLowerCase("pt-BR") ? "" : legalName,
    company.tax_id?.trim() && namedTaxId(company.tax_id),
    joined([company.address_street, company.address_number, company.address_complement], ", "),
    joined([company.address_district, joined([company.address_city, company.address_state], " - "), company.postal_code?.trim() && `CEP ${company.postal_code.trim()}`], ", "),
    joined(phones(company), " · "),
    joined([company.email, company.website], " · "),
  ].filter(Boolean) as string[];
  write(companyLines.flatMap((line) => wrapText(say(line), companyWidth, SMALL)), MARGIN, { size: SMALL, leading: 12, ink: SOFT });

  y = Math.max(y, MARGIN + 52) + 14;
  page.line(MARGIN, RIGHT, y, HAIR);
  y += 20;

  write(wrapText(say(proposal.title), WIDTH, 14, "bold"), MARGIN, { size: 14, leading: 18, font: "bold" });
  y += 8;
  write(["Cliente"], MARGIN, { size: SMALL, leading: 12, ink: SOFT });
  write(wrapText(say(customer.name), WIDTH, TEXT + 0.5, "bold"), MARGIN, { size: TEXT + 0.5, font: "bold" });
  const customerLines = [
    joined([customer.document?.trim() && namedTaxId(customer.document), customer.city], " · "),
    joined([customer.phone, customer.email], " · "),
  ].filter(Boolean);
  write(customerLines.flatMap((line) => wrapText(say(line), WIDTH, SMALL)), MARGIN, { size: SMALL, leading: 12, ink: SOFT });
  y += 16;

  // The columns of figures are as wide as the widest of them. The description has the rest.
  const heads = ["Quantidade", "Valor unitário", "Total"];
  // The fractions of a cent go from one row to the next: the customer adds up the rows and has to get the total.
  const amounts = items.map((item) => ({ quantity: Number(item.quantity), unit_price: Number(item.unit_price) }));
  const upTo = (count: number) => itemsInCents(amounts.slice(0, count));
  const rows = amounts.map(({ quantity, unit_price }, index) => ({
    description: say(items[index].description),
    figures: [quantityFormat.format(quantity), money.format(unit_price), money.format((upTo(index + 1) - upTo(index)) / 100)],
  }));
  const widths = heads.map((head, column) => Math.max(textWidth(head, SMALL), ...rows.map(({ figures }) => textWidth(figures[column], TEXT))));
  const rights = [RIGHT - widths[2] - widths[1] - GAP * 2, RIGHT - widths[2] - GAP, RIGHT];
  const descriptionWidth = rights[0] - widths[0] - GAP - MARGIN;

  const HEAD = 18;
  const tableHead = () => {
    page.text("Descrição", MARGIN, y + SMALL, { size: SMALL, ink: SOFT });
    heads.forEach((head, column) => page.text(head, rights[column], y + SMALL, { size: SMALL, ink: SOFT, align: "right" }));
    y += HEAD;
    page.line(MARGIN, RIGHT, y - 4, SOFT);
  };

  const PAD = 5;
  if (y + HEAD + LEADING + PAD * 2 > BOTTOM) turn();
  tableHead();
  for (const { description, figures } of rows) {
    const lines = wrapText(description, descriptionWidth, TEXT);
    const height = lines.length * LEADING + PAD * 2;
    // A row stays in one page, unless no page has room for it.
    if (y + height > BOTTOM && (height <= BOTTOM - MARGIN - HEAD || y + LEADING + PAD * 2 > BOTTOM)) {
      turn();
      tableHead();
    }
    y += PAD;
    lines.forEach((line, index) => {
      if (y + LEADING > BOTTOM) {
        turn();
        tableHead();
        y += PAD;
      }
      page.text(line, MARGIN, y + TEXT, { size: TEXT, ink: INK });
      if (index === 0) figures.forEach((figure, column) => page.text(figure, rights[column], y + TEXT, { size: TEXT, ink: INK, align: "right" }));
      y += LEADING;
    });
    y += PAD;
    page.line(MARGIN, RIGHT, y, HAIR);
  }

  // The sum stays together.
  const discount = Number(proposal.discount);
  const sums = discount > 0 ? [["Subtotal", money.format(Number(proposal.subtotal))], ["Desconto", say(money.format(-discount))]] : [];
  const total = money.format(Number(proposal.total));
  if (y + 12 + sums.length * 16 + 24 > BOTTOM) turn();
  y += 12;
  const sumLeft = RIGHT - Math.max(190, textWidth(total, 13, "bold") + 60);
  for (const [label, value] of sums) {
    page.text(label, sumLeft, y + TEXT, { size: TEXT, ink: SOFT });
    page.text(value, RIGHT, y + TEXT, { size: TEXT, ink: INK, align: "right" });
    y += 16;
  }
  if (sums.length) page.line(sumLeft, RIGHT, y, HAIR);
  y += sums.length ? 6 : 0;
  page.text("Total", sumLeft, y + 13, { size: 11, font: "bold", ink: INK });
  page.text(total, RIGHT, y + 13, { size: 13, font: "bold", ink: INK, align: "right" });
  y += 18;

  if (proposal.notes?.trim()) {
    const lines = wrapText(say(proposal.notes.trim()), WIDTH, TEXT);
    y += 22;
    // The heading is never alone at the foot of a page.
    if (y + 16 + Math.min(lines.length, 2) * LEADING > BOTTOM) turn();
    write(["Observações"], MARGIN, { size: SMALL, leading: 15, ink: SOFT });
    write(lines, MARGIN);
  }

  if (pix) {
    const squares = qrCode(pix.code);
    const SIDE = 100;
    // In one line, however small: what is copied from two lines has a break in it, and the bank may refuse the code.
    const codeSize = Math.min(7, Math.floor((WIDTH / textWidth(pix.code, 1)) * 100) / 100);
    y += 22;
    if (y + SIDE + 32 > BOTTOM) turn();
    page.squares(runs(squares), MARGIN, y, SIDE / squares.length, [0, 0, 0]);
    const beside = MARGIN + SIDE + GAP;
    const told = [
      `Valor: ${total}`,
      `Chave: ${say(namedPixKey(pix.key))}`,
      "Aponte a câmera do aplicativo do seu banco para o QR Code ou copie o código abaixo.",
    ].flatMap((line) => wrapText(line, RIGHT - beside, TEXT));
    page.text("Pague com Pix", beside, y + 12, { size: 12, font: "bold", ink: INK });
    told.forEach((line, index) => page.text(line, beside, y + 32 + index * LEADING, { size: TEXT, ink: INK }));
    page.text("Pix copia e cola", MARGIN, y + SIDE + 20, { size: SMALL, ink: SOFT });
    page.text(pix.code, MARGIN, y + SIDE + 31, { size: codeSize, ink: INK });
    y += SIDE + 32;
  }

  // Known only now: how many pages there are.
  const foot = wrapText(`${heading} · ${companyName}`, WIDTH - 90, 8)[0];
  pages.forEach((one, index) => {
    one.text(foot, MARGIN, PAGE.height - 36, { size: 8, ink: SOFT });
    one.text(`Página ${index + 1} de ${pages.length}`, RIGHT, PAGE.height - 36, { size: 8, ink: SOFT, align: "right" });
  });

  return {
    file: writePdf(pages, { title: `${heading} - ${proposal.title}`, author: company.name, picture: logo }),
    /** Something of what was written is not in the file: an emoji, or a letter of another alphabet. */
    lost,
  };
}

/**
 * The logo as the file takes it: without the empty border it may have, on the white of the paper. `null` when nothing of
 * it would show there, as in a white one made for dark backgrounds.
 */
export async function readLogo(address: string): Promise<Picture | null> {
  const answer = await fetch(address, { signal: AbortSignal.timeout(10000) });
  if (!answer.ok) throw new Error(`Logo: ${answer.status}`);
  const image = await createImageBitmap(await answer.blob());

  const draw = (width: number, height: number, left = 0, top = 0, scale = 1) => {
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d", { willReadFrequently: true })!;
    context.fillStyle = "#fff";
    context.fillRect(0, 0, width, height);
    context.imageSmoothingQuality = "high";
    context.drawImage(image, -left * scale, -top * scale, image.width * scale, image.height * scale);
    return { canvas, context };
  };

  // Where there is something to see, in a copy small enough to be looked at point by point.
  const small = Math.min(1, 600 / Math.max(image.width, image.height));
  const width = Math.max(1, Math.round(image.width * small));
  const height = Math.max(1, Math.round(image.height * small));
  const points = draw(width, height, 0, 0, small).context.getImageData(0, 0, width, height).data;
  let [left, top, right, bottom] = [width, height, -1, -1];
  for (let at = 0; at < points.length; at += 4) {
    if (Math.min(points[at], points[at + 1], points[at + 2]) > 244) continue;
    const x = (at / 4) % width;
    const y = Math.floor(at / 4 / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (right < 0) return null;

  // One point more on each side, for the soft edge. In the paper it has at most six centimetres: this is plenty for a printer.
  const from = { x: Math.max(0, left - 1) / small, y: Math.max(0, top - 1) / small };
  const seen = { width: Math.min(width, right + 2) / small - from.x, height: Math.min(height, bottom + 2) / small - from.y };
  const scale = Math.min(1, 1000 / Math.max(seen.width, seen.height));
  const { canvas } = draw(Math.max(1, Math.round(seen.width * scale)), Math.max(1, Math.round(seen.height * scale)), from.x, from.y, scale);
  image.close();
  const made = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", 0.95));
  if (!made) throw new Error("Logo: not drawn");
  return { jpeg: new Uint8Array(await made.arrayBuffer()), width: canvas.width, height: canvas.height };
}
