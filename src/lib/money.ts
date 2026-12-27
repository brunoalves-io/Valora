// TypeScript · lib/money.ts · amounts and quantities as people type them

/**
 * "1.500", "1.500,00", "1500,5" and "R$ 1.500" as Brazil writes them, and "1500.50" from the numeric keypad. The last mark
 * is the one of the cents, unless all there is are groups of three: 1.500 is one thousand five hundred, not one and a half.
 * Typed after a zero that was in the field, 01.500 is the same. With nothing typed it is zero. What is not an amount is
 * NaN, and so is one with more `decimals` than it can have: 1,500 or 0,001500 would be saved a thousand times smaller.
 */
export function parseMoney(value: string, decimals = 2) {
  const clean = value.replace(/\s|R\$/g, "").replace("−", "-");
  const comma = /^-?0*[1-9]\d{0,2}(\.\d{3})+$/.test(clean) || clean.lastIndexOf(",") > clean.lastIndexOf(".");
  const [group, cents] = comma ? [".", ","] : [",", "."];
  const plain = clean.replaceAll(group, "").replace(cents, ".");
  return (plain.split(".")[1] ?? "").length > decimals ? NaN : Number(plain);
}

/** In whole steps of its last decimal, rounded from how it is written, as the database does: 1.005 makes 101 cents. */
function steps(value: number, decimals: number) {
  return Math.round(Number(`${value.toFixed(8)}e${decimals}`));
}

export function inCents(value: number) {
  return steps(value, 2);
}

/** The cents that the database gives to these items: quantities have three decimals, and only their sum is rounded. */
export function itemsInCents(items: Array<{ quantity: number; unit_price: number }>) {
  return Math.round(items.reduce((sum, item) => sum + steps(item.quantity, 3) * inCents(item.unit_price), 0) / 1000);
}
