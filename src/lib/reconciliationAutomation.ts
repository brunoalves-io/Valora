import { readAsSaved, type StatementImportRow } from "./statementImport";

export type AutomationReconciliationRecord = {
  transaction_id: string;
  statement_reference: string | null;
  statement_date: string;
  statement_description: string;
  statement_amount: number | string;
  statement_type: "income" | "expense";
  reconciliation_mode?: "manual" | "automatic";
  automation_score?: number | null;
  automation_reason?: string | null;
};

export type CompanyLinkedBankAccount = {
  id: string;
  local_account_id: string | null;
  name: string;
};

export type CompanyBankMovement = {
  external_account_id: string;
  description: string;
  movement_type: "income" | "expense";
  amount: number | string;
  transaction_date: string;
};

export type SafeAutoMatchInput = {
  row: StatementImportRow;
  best: {
    id: string;
    description: string;
    transactionDate: string;
    score: number;
  } | null;
  secondScore: number | null;
  minimumScore: number;
  duplicateRisk: boolean;
  transferRisk: boolean;
};

export type SafeAutoMatchResult = {
  eligible: boolean;
  transactionId: string | null;
  score: number;
  reason: string;
};

function normalizeText(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function words(value: string) {
  return new Set(
    normalizeText(value)
      .split(" ")
      .filter((word) => word.length >= 3),
  );
}

function similarity(a: string, b: string) {
  const left = words(a);
  const right = words(b);
  if (!left.size || !right.size) return 0;

  let overlap = 0;
  for (const word of left) {
    if (right.has(word)) overlap += 1;
  }

  const union = new Set([...left, ...right]).size;
  return union ? overlap / union : 0;
}

function daysApart(a: string, b: string) {
  const first = new Date(a + "T12:00:00Z").getTime();
  const second = new Date(b + "T12:00:00Z").getTime();
  if (!Number.isFinite(first) || !Number.isFinite(second)) return 999;
  return Math.round(Math.abs(first - second) / 86400000);
}

function sameAmount(a: number | string, b: number | string) {
  return Math.abs(Number(a) - Number(b)) <= 0.009;
}

function looksTransferLike(description: string) {
  const normalized = normalizeText(description);
  return [
    "pix",
    "transfer",
    "transf",
    "ted",
    "doc",
    "movimentacao entre contas",
    "entre contas",
    "conta propria",
  ].some((term) => normalized.includes(term));
}

export function openFinanceExternalAccountId(row: StatementImportRow) {
  const source = row.sourceId ?? "";
  if (!source.startsWith("pluggy:")) return null;
  const [, externalAccountId] = source.split(":");
  return externalAccountId || null;
}

export function detectPotentialDuplicate(
  row: StatementImportRow,
  reference: string,
  reconciliations: AutomationReconciliationRecord[],
) {
  return reconciliations.some((item) => {
    if (!item.statement_reference || item.statement_reference === reference) {
      return false;
    }

    if (item.statement_type !== row.type) return false;
    if (!sameAmount(item.statement_amount, row.amount)) return false;
    const days = daysApart(item.statement_date, row.date);
    // With the same number of the bank it may be another one, or the same with its day changed. Zero is no number.
    if (days <= 7 && item.statement_reference === row.sourceId?.trim() && Number(row.sourceId) !== 0) return true;
    if (days > 1) return false;

    // Up to the version 1.0.49 only one of the texts of a line of a sheet was saved, and the Open Finance may give only one of them.
    // From one OFX to another the text is the same.
    const parts = row.sourceId && !/^(?:tabular-|pluggy:)/.test(item.statement_reference) ? [] : row.description.split(" • ");
    const texts = [row.description, ...parts].map((text) => readAsSaved(text, item.statement_description));
    const existing = normalizeText(item.statement_description);
    if (existing && texts.some((text) => normalizeText(text) === existing)) return true;

    return similarity(texts[0], item.statement_description) >= 0.68;
  });
}

export function detectOwnAccountTransfer(
  row: StatementImportRow,
  currentLocalAccountId: string,
  linkedAccounts: CompanyLinkedBankAccount[],
  companyFeed: CompanyBankMovement[],
) {
  const sourceExternalAccountId = openFinanceExternalAccountId(row);
  if (!sourceExternalAccountId) return false;

  const sourceLink = linkedAccounts.find(
    (account) => account.id === sourceExternalAccountId,
  );

  if (
    !sourceLink?.local_account_id ||
    sourceLink.local_account_id !== currentLocalAccountId
  ) {
    return false;
  }

  return companyFeed.some((movement) => {
    if (movement.external_account_id === sourceExternalAccountId) return false;

    const counterpartLink = linkedAccounts.find(
      (account) => account.id === movement.external_account_id,
    );

    if (
      !counterpartLink?.local_account_id ||
      counterpartLink.local_account_id === currentLocalAccountId
    ) {
      return false;
    }

    if (movement.movement_type === row.type) return false;
    if (!sameAmount(movement.amount, row.amount)) return false;

    const distance = daysApart(movement.transaction_date, row.date);
    if (distance === 0) return true;
    if (distance > 1) return false;

    return (
      looksTransferLike(row.description) ||
      looksTransferLike(movement.description) ||
      similarity(row.description, movement.description) >= 0.45
    );
  });
}

/** An entry that is still to be paid or received, whatever the account it was planned for. */
export type OpenBill = {
  id: string;
  description: string;
  type: "income" | "expense";
  amount: number | string;
  due_date: string;
  account_id: string | null;
};

/** How long after its day, and how long before it, a bill is still offered to a line of the statement. */
const LATE_DAYS = 60;
const EARLY_DAYS = 31;

/**
 * The open bills that a line of the statement may have paid, the likeliest first. `likely` are the ones that the person
 * has to look at before an entry is created: a day close to the one of the bank, or a word in common with it.
 */
export function openBillsFor<Bill extends OpenBill>(row: StatementImportRow, bills: Bill[]) {
  return bills
    .filter((bill) => {
      if (bill.type !== row.type || !sameAmount(bill.amount, row.amount)) return false;
      return daysApart(bill.due_date, row.date) <= (bill.due_date <= row.date ? LATE_DAYS : EARLY_DAYS);
    })
    .map((bill) => {
      const distance = daysApart(bill.due_date, row.date);
      const alike = similarity(row.description, bill.description);
      const dateScore =
        distance === 0 ? 70 : distance === 1 ? 58 : distance === 2 ? 46 : distance <= 4 ? 32 : distance <= 7 ? 20 : 5;
      return { transaction: bill, score: dateScore + Math.round(alike * 30), likely: distance <= 7 || alike > 0 };
    })
    .sort((a, b) => Number(b.likely) - Number(a.likely) || b.score - a.score);
}

type OfferedBill = { transaction: OpenBill; score: number; likely: boolean };

/**
 * The bill to suggest to each line, given what `openBillsFor` offers to all of them. None when two bills are as good for
 * the line, when the day and the words say too little, when it was planned for another account or when another line may
 * be the one that paid it: then the person decides.
 */
export function suggestBills(lines: OfferedBill[][], accountId: string) {
  const picks = lines.map((offered) => {
    const [best, second] = offered.filter(({ likely }) => likely);
    if (!best || (best.transaction.account_id && best.transaction.account_id !== accountId)) return null;
    const lead = second ? best.score - second.score : Number.POSITIVE_INFINITY;
    return (best.score >= 80 && lead >= 12) || (best.score >= 60 && lead >= 25) ? best : null;
  });

  return picks.map((pick, line) => {
    if (!pick) return null;
    const { id } = pick.transaction;
    const disputed = lines.some((offered, other) => {
      if (other === line || (picks[other] && picks[other].transaction.id !== id)) return false;
      const rival = offered.find(({ transaction, likely }) => likely && transaction.id === id);
      return rival !== undefined && pick.score - rival.score < 12;
    });
    return disputed ? null : id;
  });
}

export function evaluateSafeAutoMatch({
  row,
  best,
  secondScore,
  minimumScore,
  duplicateRisk,
  transferRisk,
}: SafeAutoMatchInput): SafeAutoMatchResult {
  if (!best) {
    return {
      eligible: false,
      transactionId: null,
      score: 0,
      reason: "Nenhum lançamento compatível encontrado.",
    };
  }

  if (duplicateRisk) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Possível duplicidade detectada.",
    };
  }

  if (transferRisk) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Possível transferência entre contas próprias.",
    };
  }

  const dateDistance = daysApart(best.transactionDate, row.date);
  const descriptionScore = similarity(row.description, best.description);
  const lead =
    secondScore === null ? Number.POSITIVE_INFINITY : best.score - secondScore;

  if (best.score < minimumScore) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: `Confiança ${best.score}% abaixo do mínimo de ${minimumScore}%.`,
    };
  }

  if (dateDistance > 1) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Datas distantes demais para automação.",
    };
  }

  if (descriptionScore < 0.7) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Descrição exige revisão humana.",
    };
  }

  if (Number.isFinite(lead) && lead < 15) {
    return {
      eligible: false,
      transactionId: null,
      score: best.score,
      reason: "Há mais de uma correspondência próxima.",
    };
  }

  return {
    eligible: true,
    transactionId: best.id,
    score: best.score,
    reason: `Mesmo valor, data próxima e descrição compatível (${best.score}%).`,
  };
}
