// TypeScript · lib/alerts.ts · the company's alerts, as the menu and Início read them
//
// The list comes from `list_company_alerts`, already without the alerts the person dismissed.

export type CompanyAlert = {
  id: string;
  kind: string;
  severity: "info" | "warning" | "critical";
  title: string;
  message: string;
  /** What the alert is about: an entry, a card, a budget or a goal. */
  source_id: string | null;
  /** The day and the amount it speaks of. */
  reference_date: string | null;
  amount: number | string | null;
  is_read: boolean;
};

/** The list and how far it can be trusted: only a "ready" one says what is going on now. */
export type AlertFeed = {
  status: "loading" | "ready" | "failed";
  /** While loading, or after a failure, what the last reading brought. */
  items: CompanyAlert[];
};

export const NO_ALERTS_YET: AlertFeed = { status: "loading", items: [] };

/** Reminders of what falls due soon. Part of any week, they do not mean that something is wrong. */
const REMINDERS = new Set(["income_due", "expense_due", "card_statement_due"]);

/** Whether the alert says that something is wrong. A card statement already overdue is critical, reminder or not. */
export function needsAttention(alert: CompanyAlert) {
  return alert.severity === "critical" || !REMINDERS.has(alert.kind);
}
