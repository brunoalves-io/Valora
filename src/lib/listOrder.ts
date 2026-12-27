// TypeScript · lib/listOrder.ts · the order of the lists that keep the inactive ones

/** As the database gives them: what is active first, each part by name. One that is turned off goes to its place at once. */
export function activeFirst<T extends { active: boolean; name: string }>(rows: T[]) {
  return [...rows].sort((a, b) => Number(b.active) - Number(a.active) || a.name.localeCompare(b.name, "pt-BR"));
}
