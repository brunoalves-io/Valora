// TypeScript · financialStatus.ts · what the banner of Início says · presentation only
//
// The most serious problem gives the title, so the title alone already tells what is wrong. The text
// has the amount and, after it, whatever else there is.
import { needsAttention, type CompanyAlert } from "../lib/alerts";
import { cashRisk, type CashProjection } from "../lib/cashProjection";
import { localDate, shortDate } from "../lib/dates";
import { money, plural } from "./ui";

const listFormat = new Intl.ListFormat("pt-BR");

type Overdue = { payable: number; receivable: number };

type Goal = { id: string; label: string; kind: "revenue" | "expense" | "cash"; projected: number; target: number };

export type Problem = {
  critical: boolean;
  title: string;
  text: string;
  /** How it is listed after a worse problem: "1 meta em risco". Without this, its title is said instead. */
  also?: string[];
  /** The screen with the details. */
  seeIn: "projection" | "alerts" | "payables" | "receivables";
};

/** The day by day counts on what is overdue, and "Saldo previsto em 30 dias", on the same screen, leaves it out. */
function withOverdue({ payable, receivable }: Overdue) {
  return payable > 0 || receivable > 0 ? ", já com as contas em atraso" : "";
}

/** Whether the cash goes below zero, or close to it, in the next 30 days: when, and how far. */
export function describeCash(cash: CashProjection, in30Days: number, overdue: Overdue) {
  const { today, currentBalance, minimum } = cash;
  // The balance in 30 days leaves out what is overdue, and the day by day counts on it: the worse of them stands.
  const level = cashRisk(Math.min(minimum.balance, in30Days), currentBalance);
  if (level === "none") return { level, title: "", text: "" };

  const state = level === "negative" ? "negativo" : "apertado";

  // No day gets there: it only happens if what is overdue does not come in.
  if (level !== cash.risk) {
    return {
      level,
      title: overdue.receivable > 0 ? `Sem receber o que está em atraso, o caixa fica ${state}` : `O caixa fica ${state}`,
      text: `Saldo previsto em 30 dias: ${money.format(in30Days)}.`,
    };
  }

  const isToday = cashRisk(currentBalance, currentBalance) === level;
  const first = cash.firstNegative ?? minimum.date;
  const when = (day: string) => (day === today ? "com o que vence hoje ou já venceu" : `em ${shortDate(day)}`);
  const title = isToday ? `O caixa está ${state} hoje` : `O caixa fica ${state} ${when(first)}`;
  if (minimum.balance === currentBalance) return { level, title, text: `Saldo atual: ${money.format(currentBalance)}.` };

  // What the title already says is not repeated.
  const day = isToday || minimum.date !== first ? ` ${when(minimum.date)}` : "";
  const saysOverdue = minimum.date === today || (!isToday && first === today);
  return {
    level,
    title,
    text: `Menor saldo previsto: ${money.format(minimum.balance)}${day}${saysOverdue ? "" : withOverdue(overdue)}.`,
  };
}

/** The value of a cash goal is the balance of today, so there is nothing "previsto" about it. */
function describeGoal({ label, kind, projected, target }: Goal) {
  if (kind === "cash") {
    return {
      title: "Saldo abaixo do mínimo",
      text: `${money.format(projected)} em caixa para um mínimo de ${money.format(target)}.`,
    };
  }
  return {
    title: `${label} em risco`,
    text: `${money.format(projected)} previstos para ${kind === "expense" ? "um limite" : "uma meta"} de ${money.format(target)}.`,
  };
}

/** "Serviços, Marketing, Viagens e mais 2" */
function someNames(names: string[]) {
  return listFormat.format(names.length > 3 ? [...names.slice(0, 3), `mais ${names.length - 3}`] : names);
}

/** Everything that takes the green off the banner, the most serious first. */
export function findProblems({
  cash,
  overdue,
  budgets,
  goals,
  alerts,
}: {
  cash: ReturnType<typeof describeCash>;
  overdue: Overdue;
  /** Those exceeded or near the limit. */
  budgets: Array<{ id: string; name: string; remaining: number; status: "exceeded" | "warning" | "healthy" }>;
  /** Those off track. */
  goals: Goal[];
  alerts: CompanyAlert[];
}) {
  const problems: Problem[] = [];
  const untold = new Set(alerts.filter(needsAttention));

  /** Sets aside the alerts that a problem already tells, with its amount. Says if one of them is critical. */
  const tell = (isTold: (alert: CompanyAlert) => boolean) => {
    const told = [...untold].filter(isTold);
    told.forEach((alert) => untold.delete(alert));
    return told.some((alert) => alert.severity === "critical");
  };
  const tellAbout = (items: Array<{ id: string }>) =>
    tell((alert) => items.some((item) => item.id === alert.source_id));

  const limit = [...untold].find((alert) => alert.kind === "cash_projection");
  const limitIsCritical = tell((alert) => alert.kind === "cash_projection");
  if (cash.level === "negative" || (cash.level === "tight" && !limitIsCritical)) {
    problems.push({ critical: cash.level === "negative", title: cash.title, text: cash.text, seeIn: "projection" });
  } else if (limit) {
    problems.push({
      critical: limitIsCritical,
      title: limit.title,
      text:
        limit.amount !== null && limit.reference_date
          ? `Saldo previsto ${limit.reference_date === localDate() ? "para hoje" : `em ${shortDate(limit.reference_date)}`}: ${money.format(Number(limit.amount))}${withOverdue(overdue)}.`
          : limit.message,
      seeIn: "projection",
    });
  }

  const amounts = [
    overdue.payable > 0 && `${money.format(overdue.payable)} a pagar`,
    overdue.receivable > 0 && `${money.format(overdue.receivable)} a receber`,
  ].filter((amount): amount is string => Boolean(amount));
  if (amounts.length > 0) {
    // What is overdue has a critical alert, unless it was dismissed, its rule is off or the alerts could not be read.
    const inAlerts = tell(({ kind }) =>
      kind === "income_overdue"
        ? overdue.receivable > 0
        : (kind === "expense_overdue" || kind === "card_statement_due") && overdue.payable > 0,
    );
    problems.push({
      critical: inAlerts,
      title: "Há contas em atraso",
      text: `${listFormat.format(amounts)}.`,
      also: amounts.map((amount) => `${amount} em atraso`),
      seeIn: inAlerts ? "alerts" : overdue.payable > 0 ? "payables" : "receivables",
    });
  }

  const exceeded = budgets.filter((budget) => budget.status === "exceeded");
  if (exceeded.length > 0) {
    const [first, ...more] = exceeded;
    const also = plural(exceeded.length, "orçamento estourado", "orçamentos estourados");
    tellAbout(exceeded);
    problems.push({
      critical: true,
      title: more.length > 0 ? also : `Orçamento estourado em ${first.name}`,
      text:
        more.length > 0
          ? `${someNames(exceeded.map(({ name }) => name))} já usaram todo o limite do mês.`
          : first.remaining < 0
            ? `${money.format(-first.remaining)} acima do limite do mês.`
            : "Todo o limite do mês já foi usado.",
      also: [also],
      seeIn: "alerts",
    });
  }

  const nearLimit = budgets.filter((budget) => budget.status === "warning");
  if (nearLimit.length > 0) {
    const [first, ...more] = nearLimit;
    const also = plural(nearLimit.length, "orçamento perto do limite", "orçamentos perto do limite");
    problems.push({
      critical: tellAbout(nearLimit),
      title: more.length > 0 ? also : `Orçamento perto do limite em ${first.name}`,
      text:
        more.length > 0
          ? `${someNames(nearLimit.map(({ name }) => name))} já passaram do limite de alerta.`
          : `${money.format(first.remaining)} disponíveis até o fim do mês.`,
      also: [also],
      seeIn: "alerts",
    });
  }

  if (goals.length > 0) {
    const also = plural(goals.length, "meta em risco", "metas em risco");
    problems.push({
      critical: tellAbout(goals),
      ...(goals.length === 1
        ? describeGoal(goals[0])
        : { title: also, text: `${someNames(goals.map(({ label }) => label))} fora do plano.` }),
      also: [also],
      seeIn: "alerts",
    });
  }

  // What only the alerts know: one is told in full and the others are counted.
  const isCritical = (alert: CompanyAlert) => alert.severity === "critical";
  const [alert, ...more] = [...untold].sort((a, b) => Number(isCritical(b)) - Number(isCritical(a)));
  if (alert) problems.push({ critical: isCritical(alert), title: alert.title, text: alert.message, seeIn: "alerts" });
  if (more.length > 0) {
    // The one before already gives the colour, so these are not critical here: they close the list.
    const also = plural(more.length, "outro alerta", "outros alertas");
    problems.push({ critical: false, title: also, text: "", also: [also], seeIn: "alerts" });
  }

  return problems.sort((a, b) => Number(b.critical) - Number(a.critical));
}

/** The text under the title: about the first problem and, briefly, the others. */
export function describeProblems([first, ...others]: Problem[]) {
  const counted = others.flatMap((problem) => problem.also ?? []);
  return [
    first.text,
    ...others.filter((problem) => !problem.also).map((problem) => `${problem.title}.`),
    counted.length > 0 && `Também há ${listFormat.format(counted)}.`,
  ]
    .filter(Boolean)
    .join(" ");
}
