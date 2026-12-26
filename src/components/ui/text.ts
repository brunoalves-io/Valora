// TypeScript · ui/text.ts · wording helpers for the interface · no business rules here

/** `plural(1, "meta", "metas")` → "1 meta"; replaces the "(s)" shortcut. */
export function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;
}

/** Technical messages that say nothing to the person using the app, in plain words. `unknown` stands for the others. */
export function describeError(message: string, unknown = message) {
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message)) {
    return "Não foi possível falar com o servidor. Verifique sua internet e tente de novo.";
  }
  if (/jwt expired|invalid jwt|session.*expired/i.test(message)) {
    return "Sua sessão expirou. Saia e entre novamente para continuar.";
  }
  if (/statement timeout/i.test(message)) {
    return "O servidor demorou demais para responder. Tente de novo em instantes.";
  }
  // From the database, when an entry or a recurrence no longer matches a register that it uses.
  if (/(partner|customer) must belong/i.test(message)) {
    return "Um cliente ou fornecedor usado aqui mudou de relação ou foi excluído. Veja o nome no lançamento, na recorrência ou na proposta e, em Clientes ou em Fornecedores, mude a relação para “Cliente e fornecedor”. Se ele foi excluído, escolha outro.";
  }
  if (/category must belong.*match/i.test(message)) {
    return "A categoria foi excluída ou mudou de tipo e não aceita este lançamento. Escolha outra.";
  }
  if (/recurring rule must belong/i.test(message)) {
    return "Um lançamento criado por uma recorrência precisa ter o mesmo tipo dela: receita ou despesa. Acerte o tipo em Recorrências ou em Lançamentos, ou exclua o lançamento.";
  }
  return unknown;
}
