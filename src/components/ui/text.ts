// TypeScript · ui/text.ts · wording helpers for the interface · no business rules here

/** `plural(1, "meta", "metas")` → "1 meta"; replaces the "(s)" shortcut. */
export function plural(count: number, one: string, many: string) {
  return `${count.toLocaleString("pt-BR")} ${count === 1 ? one : many}`;
}

/** Technical messages that say nothing to the person using the app, in plain words. */
export function describeError(message: string) {
  if (/failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(message)) {
    return "Não foi possível falar com o servidor. Verifique sua internet e tente de novo.";
  }
  if (/jwt expired|invalid jwt|session.*expired/i.test(message)) {
    return "Sua sessão expirou. Saia e entre novamente para continuar.";
  }
  return message;
}
