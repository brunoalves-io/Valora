// TypeScript · lib/cashProjection.ts · the cash balance day by day, from today on
//
// Início and the reports use this same calculation: both name the same day and the same amount.

type ExpectedEntry = {
  type: "income" | "expense";
  amount: number | string;
  due_date: string;
};

export type CashDay = { date: string; income: number; expense: number; balance: number };

export type CashProjection = ReturnType<typeof projectCash>;

/** Adding up amounts leaves a trace below one cent, enough to make a zero balance count as a negative one. */
export const cents = (value: number) => Math.round(value * 100) / 100;

/** The calendar day a number of days after another. Counted from noon, so a clock change does not move it. */
export function addDays(day: string, days: number) {
  const date = new Date(`${day}T12:00:00`);
  date.setDate(date.getDate() + days);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${String(date.getDate()).padStart(2, "0")}`;
}

/** An entry without an account still moves the cash; one of an inactive account is out, as its balance is. */
export function movesCash(entry: { account_id: string | null }, activeAccounts: Set<string>) {
  return !entry.account_id || activeAccounts.has(entry.account_id);
}

/** Below zero, or so little that any surprise takes it there: less than 15% of what there is today. */
export function cashRisk(lowest: number, today: number): "negative" | "tight" | "none" {
  if (lowest < 0) return "negative";
  return lowest < Math.max(100, today * 0.15) ? "tight" : "none";
}

/**
 * Follows the balance over `days` days, today included. What is overdue enters on the first day.
 * Entries due after the last day are left out.
 */
export function projectCash({
  balance,
  pending,
  today,
  days,
}: {
  balance: number;
  pending: ExpectedEntry[];
  today: string;
  days: number;
}) {
  const currentBalance = cents(balance);
  const endDate = addDays(today, days - 1);

  const flows = new Map<string, { income: number; expense: number }>();
  for (const entry of pending) {
    if (entry.due_date > endDate) continue;
    const date = entry.due_date < today ? today : entry.due_date;
    const flow = flows.get(date) ?? { income: 0, expense: 0 };
    flow[entry.type] += Number(entry.amount);
    flows.set(date, flow);
  }

  const daily: CashDay[] = [];
  let income = 0;
  let expense = 0;
  let running = currentBalance;
  // Today's balance counts too: it can be the lowest point, or already below zero.
  let minimum = { date: today, balance: currentBalance };
  let firstNegative = currentBalance < 0 ? today : null;

  for (let index = 0; index < days; index += 1) {
    const date = addDays(today, index);
    const flow = flows.get(date) ?? { income: 0, expense: 0 };
    running = cents(running + flow.income - flow.expense);
    income += flow.income;
    expense += flow.expense;
    if (running < minimum.balance) minimum = { date, balance: running };
    if (running < 0) firstNegative ??= date;
    daily.push({ date, ...flow, balance: running });
  }

  return {
    today,
    endDate,
    currentBalance,
    daily,
    income: cents(income),
    expense: cents(expense),
    projectedBalance: running,
    minimum,
    firstNegative,
    risk: cashRisk(minimum.balance, currentBalance),
  };
}
