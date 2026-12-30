// TypeScript · lib/taxId.ts · CPF and CNPJ as people write them

/** As it is typed: 000.000.000-00 up to eleven digits, 00.000.000/0000-00 from there on. */
export function formatTaxId(value: string) {
  const clean = value.replace(/\D/g, "").slice(0, 14);

  if (clean.length <= 11) {
    return clean
      .replace(/^(\d{3})(\d)/, "$1.$2")
      .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
      .replace(/\.(\d{3})(\d)/, ".$1-$2");
  }

  return clean
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
}

/** With its name before it. What does not have the length of one stays as it was typed. */
export function namedTaxId(value: string) {
  const digits = value.replace(/[\s./-]/g, "");
  if (/^\d{11}$/.test(digits)) return `CPF ${formatTaxId(digits)}`;
  if (/^\d{14}$/.test(digits)) return `CNPJ ${formatTaxId(digits)}`;
  return `CPF/CNPJ ${value.trim()}`;
}
