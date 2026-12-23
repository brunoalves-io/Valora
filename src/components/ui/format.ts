// TypeScript · ui/format.ts · money and percentages as the screen shows them
const currency = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const shortCurrency = new Intl.NumberFormat("pt-BR", {
  style: "currency",
  currency: "BRL",
  notation: "compact",
  maximumFractionDigits: 1,
});

/**
 * The true minus is as wide as a figure and as the plus sign, so columns of values line up.
 * Screen only: exported files format their own numbers, because spreadsheets need the hyphen.
 */
function withMinus(text: string) {
  return text.replace("-", "−");
}

export const money = {
  format: (value: number) => withMinus(currency.format(value)),
};

/** R$ 14,5 mil: axes and supporting figures, never the amount someone has to check. */
export const compactMoney = {
  format: (value: number) => withMinus(shortCurrency.format(value)),
};

/** A difference between two amounts, with its sign: +R$ 10,00 or −R$ 10,00. */
export function signedMoney(value: number) {
  return `${value > 0 ? "+" : ""}${money.format(value)}`;
}

/** An entry: income adds and expense takes away, whatever the record itself stores. */
export function flowMoney(type: "income" | "expense", value: number) {
  return `${type === "income" ? "+" : "−"}${money.format(value)}`;
}

export function percentFormat(minimumFractionDigits: number, maximumFractionDigits: number) {
  const percent = new Intl.NumberFormat("pt-BR", {
    style: "percent",
    minimumFractionDigits,
    maximumFractionDigits,
  });
  return { format: (value: number) => withMinus(percent.format(value)) };
}
