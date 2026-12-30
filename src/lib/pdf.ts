// TypeScript · lib/pdf.ts · a PDF of text, lines and one picture, written by hand · no interface here
//
// It uses the two fonts that every reader of PDF has (Helvetica, or Arial in its place), so nothing is embedded and the
// file has a few kilobytes. They have the letters of Portuguese and of its neighbours, and no others: `printable` says
// what stays out.

export type Font = "regular" | "bold";
/** From 0 to 1: red, green and blue. */
export type Ink = readonly [number, number, number];
export type Picture = { jpeg: Uint8Array; width: number; height: number };

/** In points, 72 to the inch: A4. */
export const PAGE = { width: 595.28, height: 841.89 };

/** The characters of Windows-1252 from 0x80 to 0x9F, a space where there is none. The others are where Unicode has them. */
const FROM_80 = "€ ‚ƒ„…†‡ˆ‰Š‹Œ Ž  ‘’“”•–—˜™š›œ žŸ";

function codeOf(char: string) {
  const code = char.codePointAt(0)!;
  if ((code >= 0x20 && code < 0x7f) || (code >= 0xa0 && code <= 0xff && code !== 0xad)) return code;
  const place = FROM_80.indexOf(char);
  return place < 0 ? -1 : 0x80 + place;
}

/** The width of each character, in thousandths of the size of the letter, from the space on. */
const WIDTHS: Record<Font, number[]> = {
  regular: [
    278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556,
    1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556,
    333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584, 750,
    556, 750, 222, 556, 333, 1000, 556, 556, 333, 1000, 667, 333, 1000, 750, 611, 750, 750, 222, 222, 333, 333, 350, 556, 1000, 333, 1000, 500, 333, 944, 750, 500, 667,
    278, 333, 556, 556, 556, 556, 260, 556, 333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 537, 333, 333, 333, 365, 556, 834, 834, 834, 611,
    667, 667, 667, 667, 667, 667, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 500, 556, 556, 556, 556, 278, 278, 278, 278, 556, 556, 556, 556, 556, 556, 556, 549, 611, 556, 556, 556, 556, 500, 556, 500,
  ],
  bold: [
    278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611,
    975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556,
    333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584, 750,
    556, 750, 278, 556, 500, 1000, 556, 556, 333, 1000, 667, 333, 1000, 750, 611, 750, 750, 278, 278, 500, 500, 350, 556, 1000, 333, 1000, 556, 333, 944, 750, 500, 667,
    278, 333, 556, 556, 556, 556, 280, 556, 333, 737, 370, 556, 584, 333, 737, 552, 400, 549, 333, 333, 333, 576, 556, 333, 333, 333, 365, 556, 834, 834, 834, 611,
    722, 722, 722, 722, 722, 722, 1000, 722, 667, 667, 667, 667, 278, 278, 278, 278, 722, 722, 778, 778, 778, 778, 778, 584, 778, 722, 722, 722, 722, 667, 667, 611,
    556, 556, 556, 556, 556, 556, 889, 556, 556, 556, 556, 556, 278, 278, 278, 278, 611, 611, 611, 611, 611, 611, 611, 549, 611, 611, 611, 611, 611, 556, 611, 556,
  ],
};

/** What says the same with the characters there are. */
const SAME: Record<string, string> = {
  "−": "–", "‐": "-", "‑": "-", "‒": "–", "―": "—", "⁄": "/", "′": "'", "″": "\"", "≤": "<=", "≥": ">=", "≠": "<>", "≈": "~",
  "→": "->", "←": "<-", "⇒": "=>", "●": "•", "▪": "•", "■": "•", "◦": "•", "∙": "•", "✓": "•", "✔": "•", "☑": "•", "✅": "•", "⌀": "Ø",
};

/**
 * The text with only what the fonts have. A letter of another alphabet becomes "?", and an emoji goes away: `lost` says
 * that it happened, for the person to know before the customer does. A figure keeps its value: "1⅝" is "1 5/8", and not
 * "15/8", and "10⁵" is "10^5". A "⁰" alone is there for "º" or "°".
 */
export function printable(text: string) {
  let lost = false;
  const figures = text
    .replace(/(?<=\d)(?=[⅐-⅞↉])/g, " ")
    .replace(/(\d?)([⁰¹²³⁴-⁹]+[⁄/][₀-₉]+)/g, (_, whole: string, part: string) => `${whole && `${whole} `}${part.normalize("NFKD")}`)
    .replace(/(?<=[\p{L}\p{N})])(?<![⁺⁻¹²³⁰⁴-⁹])⁰(?![⁺⁻¹²³⁰⁴-⁹])/gu, (_, at: number, all: string) => (/^\s?[CF](?![\p{L}\p{N}])/u.test(all.slice(at + 1)) ? "°" : "º"))
    .replace(/(?<![⁺⁻¹²³⁰⁴-⁹])[⁺⁻¹²³⁰⁴-⁹]*[⁺⁻⁰⁴-⁹][⁺⁻¹²³⁰⁴-⁹]*/g, (power, at: number, all: string) => (/[\p{L}\p{N})]$/u.test(all.slice(0, at)) ? "^" : "") + power.normalize("NFKD"));
  const one = (char: string): string => {
    if (codeOf(char) >= 0) return char;
    if (SAME[char]) return SAME[char];
    if (/[\t\v\f\p{Z}]/u.test(char)) return " ";
    // Invisible: accents on nothing, joiners, marks of direction, the hyphen that only shows at the end of a line.
    return /[\p{M}\p{C}]/u.test(char) ? "" : "\0";
  };
  const clean = Array.from(figures.replace(/\r\n?/g, "\n").normalize("NFC"), (char) => {
    if (char === "\n") return char;
    const known = one(char);
    if (known !== "\0") return known;
    // "ō", "ﬁ", "①" and the like are made of simpler ones.
    const simpler = Array.from(char.normalize("NFKD"), one).join("");
    if (simpler && !simpler.includes("\0")) return simpler;
    lost = true;
    return /[\p{L}\p{N}]/u.test(char) ? "?" : "";
  }).join("");
  return { text: clean, lost };
}

export function textWidth(text: string, size: number, font: Font = "regular") {
  let width = 0;
  for (const char of text) width += WIDTHS[font][Math.max(codeOf(char), 0x20) - 0x20];
  return (width * size) / 1000;
}

/** In lines no wider than `width`. A word that does not fit in one, as an address of the internet, is cut. */
export function wrapText(text: string, width: number, size: number, font: Font = "regular") {
  const fits = (line: string) => textWidth(line, size, font) <= width;
  return text.split("\n").flatMap((paragraph) => {
    const lines = [""];
    for (const word of paragraph.split(" ").filter(Boolean)) {
      const line = lines.at(-1)!;
      if (fits(line ? `${line} ${word}` : word)) {
        lines[lines.length - 1] = line ? `${line} ${word}` : word;
        continue;
      }
      if (line) lines.push("");
      for (const char of word) {
        if (lines.at(-1) && !fits(lines.at(-1) + char)) lines.push("");
        lines[lines.length - 1] += char;
      }
    }
    return lines;
  });
}

const number = (value: number) => String(Math.round(value * 100) / 100);
const latin1 = (text: string) => Uint8Array.from(text, (char) => char.charCodeAt(0));

/** Drawn from the top left corner of the page, as the screen is: `y` is where the letters stand. */
export class PdfPage {
  readonly drawn: string[] = [];

  text(text: string, x: number, y: number, { size, font = "regular", ink, align = "left" }: { size: number; font?: Font; ink: Ink; align?: "left" | "right" }) {
    if (!text) return;
    const at = align === "right" ? x - textWidth(text, size, font) : x;
    const bytes = Array.from(text, (char) => String.fromCharCode(Math.max(codeOf(char), 0x20))).join("").replace(/[\\()]/g, "\\$&");
    this.drawn.push(`BT /${font === "bold" ? "F2" : "F1"} ${number(size)} Tf ${ink.map(number).join(" ")} rg ${number(at)} ${number(PAGE.height - y)} Td (${bytes}) Tj ET`);
  }

  line(x1: number, x2: number, y: number, ink: Ink, thickness = 0.5) {
    const at = number(PAGE.height - y);
    this.drawn.push(`${ink.map(number).join(" ")} RG ${number(thickness)} w ${number(x1)} ${at} m ${number(x2)} ${at} l S`);
  }

  /** Rows of dark squares, as a QR Code has, all in one drawing: with one for each row, a line of light shows between them. */
  squares(rows: ReadonlyArray<{ x: number; y: number; length: number }>, x: number, y: number, side: number, ink: Ink) {
    const drawn = rows.map((row) => `${row.x} ${-row.y - 1} ${row.length} 1 re`).join(" ");
    this.drawn.push(`q ${ink.map(number).join(" ")} rg ${number(side)} 0 0 ${number(side)} ${number(x)} ${number(PAGE.height - y)} cm ${drawn} f Q`);
  }

  /** The picture of the file, with its top left corner here. */
  picture(x: number, y: number, width: number, height: number) {
    this.drawn.push(`q ${number(width)} 0 0 ${number(height)} ${number(x)} ${number(PAGE.height - y - height)} cm /Im1 Do Q`);
  }
}

/** The bytes of the file. `title` is what the reader shows on its window, in any alphabet. */
export function writePdf(pages: readonly PdfPage[], { title, author, picture }: { title: string; author: string; picture?: Picture | null }) {
  const utf16 = (text: string) => `<FEFF${Array.from({ length: text.length }, (_, at) => text.charCodeAt(at).toString(16).padStart(4, "0")).join("").toUpperCase()}>`;
  const font = (name: string, widths: number[]) =>
    `<< /Type /Font /Subtype /Type1 /BaseFont /${name} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${widths.join(" ")}] >>`;

  // The objects of the file, numbered from 1 on in this order. The pages come after these, each with what is drawn in it.
  const FIRST_PAGE = picture ? 7 : 6;
  const objects: Array<Array<string | Uint8Array>> = [
    ["<< /Type /Catalog /Pages 2 0 R /Lang (pt-BR) /ViewerPreferences << /DisplayDocTitle true >> >>"],
    [`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, index) => `${FIRST_PAGE + index * 2} 0 R`).join(" ")}] >>`],
    [`<< /Title ${utf16(title)} /Author ${utf16(author)} /Creator ${utf16("Valora")} >>`],
    [font("Helvetica", WIDTHS.regular)],
    [font("Helvetica-Bold", WIDTHS.bold)],
  ];
  if (picture) {
    objects.push([
      `<< /Type /XObject /Subtype /Image /Width ${picture.width} /Height ${picture.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${picture.jpeg.length} >>\nstream\n`,
      picture.jpeg,
      "\nendstream",
    ]);
  }
  pages.forEach((page, index) => {
    const drawn = latin1(page.drawn.join("\n"));
    objects.push(
      [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Contents ${FIRST_PAGE + index * 2 + 1} 0 R /Resources << /Font << /F1 4 0 R /F2 5 0 R >>${picture ? " /XObject << /Im1 6 0 R >>" : ""} >> >>`],
      [`<< /Length ${drawn.length} >>\nstream\n`, drawn, "\nendstream"],
    );
  });

  const parts: Uint8Array[] = [];
  let length = 0;
  const add = (part: string | Uint8Array) => {
    const bytes = typeof part === "string" ? latin1(part) : part;
    parts.push(bytes);
    length += bytes.length;
  };

  // The second line says that the file has bytes that are not text.
  add("%PDF-1.7\n%\xE2\xE3\xCF\xD3\n");
  const places = objects.map((object, index) => {
    const place = length;
    add(`${index + 1} 0 obj\n`);
    object.forEach(add);
    add("\nendobj\n");
    return place;
  });
  const table = length;
  add(`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${places.map((place) => `${String(place).padStart(10, "0")} 00000 n \n`).join("")}`);
  add(`trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 3 0 R >>\nstartxref\n${table}\n%%EOF\n`);

  const file = new Uint8Array(length);
  let at = 0;
  for (const part of parts) {
    file.set(part, at);
    at += part.length;
  }
  return file;
}
