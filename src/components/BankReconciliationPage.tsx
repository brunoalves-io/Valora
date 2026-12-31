// TSX · BankReconciliationPage.tsx · bank statement against Valora records · React
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { CategorizationRulesDialog } from "./CategorizationRulesDialog";
import { InterfaceIcon, type InterfaceIconName } from "./InterfaceIcon";
import { StatusIcon } from "./StatusIcon";
import { OPEN_FINANCE_EMPTY_MESSAGE, reconciliationGuidance } from "./reconciliationGuidance";
import {
  Badge,
  type BadgeTone,
  describeError,
  EmptyState,
  Flow,
  flowMoney,
  leftOutOfStatement,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  NO_ACCESS,
  Notice,
  PageHeader,
  PageNote,
  plural,
  SAVED_UNREAD,
  Segmented,
  sidelessStatement,
  goToForm,
} from "./ui";
import { InvestmentField } from "./InvestmentField";
import { StatementBankNotice } from "./StatementBankNotice";
import { useCompany } from "../contexts/CompanyContext";
import { settledDate, settledOn } from "../lib/dates";
import { inCents } from "../lib/money";
import { readRows } from "../lib/readRows";
import { isAddedByCard, matchCardCredits, paysCardBill, type CardCredit } from "../lib/cardPayment";
import { settleBill } from "../lib/settleBill";
import { investmentAccountOf, isOpeningDoubtful, leastBefore, movesInvestment, readInvestments, soundsInvested, startingAccount, type KnownInvestments } from "../lib/investments";
import { readTied, TO_ACCOUNT } from "../lib/transfers";
import { NO_ANSWER, paidBy, paidByTry, settle, undoSettlement, type LineTry } from "../lib/settlements";
import { supabase } from "../lib/supabase";
import {
  fromOtherLines,
  NOTHING_LEFT_OUT,
  parseStatementFile,
  statementReferences,
  type StatementImportRow,
  type StatementParseResult,
} from "../lib/statementImport";
import {
  rulePatternFromDescription,
  suggestCategory,
  type CategoryOption,
  type CategorizationRule,
  type CategorizedHistoryItem,
  type CategorySuggestion,
} from "../lib/categorization";
import {
  CLOSE_AMOUNT,
  detectOwnAccountTransfer,
  detectPotentialDuplicate,
  evaluateSafeAutoMatch,
  openBillsFor,
  oppositeEntries,
  otherAmountBills,
  paidForOtherAmount,
  suggestBills,
  type AutomationReconciliationRecord,
  type CompanyBankMovement,
  type CompanyLinkedBankAccount,
} from "../lib/reconciliationAutomation";

type Account = {
  id: string;
  name: string;
  kind: string;
  opening_balance?: number | string;
  active: boolean;
};

type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: "income" | "expense";
  status: "pending" | "paid" | "cancelled";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
  category_id: string | null;
  credit_card_id: string | null;
  partner_id: string | null;
  updated_at: string;
  created_at: string;
  recurrence_date: string | null;
  installment_number: number | null;
  /** Of money between the own accounts, not revenue nor expense: the entry is one of its two sides. */
  transfer_id: string | null;
  recurring_rule_id?: string | null;
  installment_group_id?: string | null;
  /** Nothing else depends on what it is, and it can become one side of a transfer. */
  movable?: boolean;
  /** Of one of another account: a line of its statement is already there. */
  withLine?: boolean;
};

const ENTRY_COLUMNS = "id, description, amount, type, status, due_date, paid_at, account_id, category_id, credit_card_id, partner_id, updated_at, created_at, recurrence_date, installment_number, transfer_id, recurring_rule_id, installment_group_id";

type Reconciliation = AutomationReconciliationRecord;

type LinkedBankAccount = {
  id: string;
  name: string;
  provider_account_id: string;
};

type AutomationSettings = {
  safe_auto_reconcile_enabled: boolean;
  minimum_auto_score: number;
  detect_duplicates: boolean;
  detect_transfers: boolean;
};

type OpenFinanceTransaction = {
  id: string;
  external_account_id: string;
  provider_transaction_id: string;
  description: string;
  movement_type: "income" | "expense";
  status: "POSTED" | "PENDING" | "UNKNOWN";
  amount: number | string;
  transaction_date: string;
};

type Candidate = {
  transaction: Transaction;
  score: number;
  /** Of a bill: it has more than the amount in common with the line. */
  likely?: boolean;
};

type Opposite = { entry: Transaction; likely: boolean };

/** Choices of a line that is one side of a transfer: the other side is an entry, or is to be created in an account. */
const TO_ENTRY = "transfer:entry:";
const isTransfer = (choice: string | undefined) => Boolean(choice?.startsWith("transfer:"));

type Recommendation = {
  row: StatementImportRow;
  reference: string;
  alreadyReconciled: boolean;
  candidates: Candidate[];
  defaultChoice: string;
  confidence: "strong" | "possible" | "none";
  /** Entries of the other accounts that may be the other side of this line, if it is a transfer. */
  opposites: Opposite[];
  /** One already paid that may be this line, without enough in common for it to be suggested. */
  alreadyPaid?: Transaction;
  /**
   * It put money in an investment, or took it back: it `goes` to the account of the others, `waits` because a bill or an
   * entry may be it, or is already `written` down as an expense or an income.
   */
  invests?: "goes" | "waits" | "written";
  /** What the other accounts have with its amount that cannot be a side of a transfer. */
  stuck?: Transaction[];
  /** It paid the bill of a card, whose purchases may already be in Cartões, and waits for the person. */
  ofCard?: boolean;
  /** Paid with the limit of a card, or the money that came from it: the purchase is in the bill of the card. */
  credit?: CardCredit["side"];
  /** The other line of that pair is already reconciled. */
  creditDone?: boolean;
};

/** Of a bill paid in part: what was not paid is still owed, or was a discount. */
type Rest = "open" | "discount";


function normalizedWords(value: string) {
  return new Set(
    value
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9\s]/g, " ")
      .split(/\s+/)
      .filter((word) => word.length >= 3),
  );
}

function descriptionSimilarity(a: string, b: string) {
  const left = normalizedWords(a);
  const right = normalizedWords(b);
  if (!left.size || !right.size) return 0;

  let overlap = 0;
  for (const word of left) {
    if (right.has(word)) overlap += 1;
  }

  const union = new Set([...left, ...right]).size;
  return union ? overlap / union : 0;
}

function daysApart(a: string, b: string) {
  const first = new Date(a + "T12:00:00").getTime();
  const second = new Date(b + "T12:00:00").getTime();
  return Math.round(Math.abs(first - second) / 86400000);
}

/** What the bank moved beyond the amount of the bill, in cents. Below zero, what is missing. */
function difference(row: StatementImportRow, bill: Transaction) {
  return inCents(row.amount) - inCents(Number(bill.amount));
}

function transactionDate(transaction: Transaction) {
  return settledDate(transaction.paid_at) || transaction.due_date;
}

function formatDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR");
}

function normalizeSearch(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

type Situation =
  | "automatic"
  | "done"
  | "transfer"
  | "moved"
  | "duplicate"
  | "skip"
  | "review"
  | "new"
  | "settle"
  | "match";

/** What happens to the row if the reconciliation is confirmed now. */
const situations: Record<Situation, { label: string; tone: BadgeTone }> = {
  automatic: { label: "Conciliada", tone: "success" },
  done: { label: "Conciliada", tone: "success" },
  match: { label: "A vincular", tone: "info" },
  settle: { label: "A dar baixa", tone: "info" },
  new: { label: "A criar", tone: "neutral" },
  skip: { label: "Ignorada", tone: "neutral" },
  review: { label: "Revisar", tone: "warning" },
  duplicate: { label: "Duplicidade?", tone: "warning" },
  transfer: { label: "Transferência?", tone: "warning" },
  moved: { label: "A transferir", tone: "info" },
};

const guidanceIcons: Record<string, InterfaceIconName> = {
  account: "bank",
  "account-loading": "bank",
  loading: "sync",
  "feed-ready": "sync",
  "file-ready": "upload",
  empty: "inbox",
  ready: "reconcile",
};

const percent = (value: number) => `${value.toLocaleString("pt-BR")}% do total`;
const listOf = (items: string[]) => new Intl.ListFormat("pt-BR").format(items);

export function BankReconciliationPage() {
  const { activeCompany, activeRole } = useCompany();
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoRunKeyRef = useRef("");
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [accountId, setAccountId] = useState("");
  const accountRef = useRef<HTMLSelectElement | null>(null);
  /** The last file from which something was sent to be recorded, even if no answer came. */
  const [sentFile, setSentFile] = useState<StatementParseResult | null>(null);
  /** The file that goes along to another account, until what that one has is read. */
  const carried = useRef<{ to: string; file: StatementParseResult; name: string } | null>(null);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  /** What was paid in the other accounts and is no transfer yet. */
  const [elsewhere, setElsewhere] = useState<Transaction[]>([]);
  const [reconciliations, setReconciliations] = useState<Reconciliation[]>([]);
  const [linkedBankAccounts, setLinkedBankAccounts] = useState<LinkedBankAccount[]>([]);
  const [companyLinkedBankAccounts, setCompanyLinkedBankAccounts] = useState<CompanyLinkedBankAccount[]>([]);
  const [companyOpenFinanceFeed, setCompanyOpenFinanceFeed] = useState<CompanyBankMovement[]>([]);
  /** What was just chosen, until it is saved. What runs by itself only follows what is saved. */
  const [pendingSettings, setPendingSettings] = useState<AutomationSettings | null>(null);
  const [automationSettings, setAutomationSettings] = useState<AutomationSettings>({
    safe_auto_reconcile_enabled: false,
    minimum_auto_score: 92,
    detect_duplicates: true,
    detect_transfers: true,
  });
  /** The same choice for the same line, sent again because no answer came, is the same transfer. */
  const transferTries = useRef<Record<string, string>>({});
  const [automationRunning, setAutomationRunning] = useState(false);
  // The same choice, for the next one made before the answer, and the last ones that were saved.
  const wantedSettings = useRef<AutomationSettings | null>(null);
  const savedSettings = useRef<AutomationSettings | null>(null);
  const settingsQueue = useRef<Promise<unknown>>(Promise.resolve());
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [categories, setCategories] = useState<CategoryOption[]>([]);
  const [categorizationRules, setCategorizationRules] = useState<CategorizationRule[]>([]);
  /** Null until the categories and the rules are read. */
  const [rulesError, setRulesError] = useState<string | null>(null);
  const [categorizedHistory, setCategorizedHistory] = useState<CategorizedHistoryItem[]>([]);
  const [parsed, setParsed] = useState<StatementParseResult | null>(null);
  const [fileName, setFileName] = useState("");
  const [choices, setChoices] = useState<Record<string, string>>({});
  /** The bill of each line (by its reference) that was being settled when something went wrong. */
  // What was already paid when a chosen bill changed: the person had seen it, and chose the bill.
  const [seenPaid, setSeenPaid] = useState<Set<string>>(new Set());
  // Decided with the list filtered: they stay there, with what is still to be said of them.
  const [decided, setDecided] = useState<Set<string>>(new Set());
  const [interrupted, setInterrupted] = useState<Record<string, string>>({});
  /** What is missing in a line for the bill chosen for it, by `restKey`. Without a choice, it is still owed. */
  const [rests, setRests] = useState<Record<string, Rest>>({});
  // What was sent to settle a bill for each line, until the line is reconciled: a payment whose answer was lost is not
  // made again, for that bill or for another one.
  const tries = useRef<Record<string, LineTry[]>>({});
  /** The cards of the company, or null when it has none. */
  const [cards, setCards] = useState<Array<{ name: string }> | null>(null);
  const [partnerNames, setPartnerNames] = useState<Map<string, string>>(new Map());
  const [categoryChoices, setCategoryChoices] = useState<Record<string, string>>({});
  const [showRules, setShowRules] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<{
    pattern: string;
    transactionType: "income" | "expense";
    categoryId: string;
  } | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadingAccount, setLoadingAccount] = useState(false);
  const [parsing, setParsing] = useState(false);
  const [loadingOpenFinance, setLoadingOpenFinance] = useState(false);
  const [saving, setSaving] = useState(false);
  const [schemaReady, setSchemaReady] = useState<boolean | null>(null);
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "income" | "expense">("all");
  const [periodFilter, setPeriodFilter] = useState<"all" | "30" | "60" | "90">("all");
  const [situationFilter, setSituationFilter] = useState<
    "all" | "done" | "match" | "new" | "review" | "skip"
  >("all");
  const [showMoreFilters, setShowMoreFilters] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const [showAutomation, setShowAutomation] = useState(false);
  /** Where the investments of each account are: what the person said here, and what the transfers of the company say. */
  const [investedBy, setInvestedBy] = useState<Record<string, { to: string; file: StatementParseResult | null }>>({});
  const [knownInvestments, setKnownInvestments] = useState<KnownInvestments | null>(null);
  const [accountsAttempt, setAccountsAttempt] = useState(0);
  // Without the records of the account there is nothing to compare with, so nothing can be confirmed.
  const [recordsError, setRecordsError] = useState("");
  const [recordsAttempt, setRecordsAttempt] = useState(0);
  // After confirming, the outcome appears next to the button, not at the top of a long list.
  const [feedbackInBar, setFeedbackInBar] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  // The account on screen, for answers that arrive after it was changed.
  const currentAccount = useRef("");
  // An older read of the categories that answers after a newer one is dropped.
  const latestCategorization = useRef(0);

  const canManage = activeRole !== "viewer";
  const canManageRules = activeRole === "owner" || activeRole === "admin";

  /** Answers whether the categories and the rules could be read. */
  async function loadCategorizationData() {
    if (!supabase || !activeCompany) return true;

    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestCategorization.current;
    const [categoryResult, ruleResult, historyResult] = await Promise.all([
      client
        .from("categories")
        .select("id, name, type, active")
        .eq("company_id", companyId)
        .order("name"),
      client
        .from("bank_categorization_rules")
        .select("id, company_id, pattern, match_mode, transaction_type, category_id, priority, active, created_at, updated_at")
        .eq("company_id", companyId)
        .order("priority", { ascending: false })
        .order("updated_at", { ascending: false }),
      // The latest entries are enough to learn from.
      readRows<CategorizedHistoryItem>(
        (from, to) =>
          client
            .from("transactions")
            .select("description, type, category_id", { count: "exact" })
            .eq("company_id", companyId)
            .eq("status", "paid")
            .not("category_id", "is", null)
            .order("paid_at", { ascending: false, nullsFirst: false })
            .order("id")
            .range(from, to),
        5000,
      ),
    ]);

    if (read !== latestCategorization.current) return true;

    if (!categoryResult.error) {
      setCategories((categoryResult.data ?? []) as CategoryOption[]);
    }

    if (!ruleResult.error) {
      setCategorizationRules((ruleResult.data ?? []) as CategorizationRule[]);
    }

    if (!historyResult.error) {
      setCategorizedHistory(historyResult.data);
    }

    const failure = categoryResult.error || ruleResult.error;
    setRulesError(failure?.message ?? "");
    return !failure;
  }

  useEffect(() => {
    void loadCategorizationData();
  }, [activeCompany?.id]);

  // The line of the bank often has the name of who was paid. Without them, only the names of the bills are compared.
  useEffect(() => {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    let cancelled = false;
    void readRows<{ id: string; name: string }>((from, to) =>
      client.from("business_partners").select("id, name", { count: "exact" }).eq("company_id", companyId).order("id").range(from, to),
    ).then(({ data }) => {
      if (!cancelled) setPartnerNames(new Map(data.map(({ id, name }) => [id, name])));
    });
    return () => {
      cancelled = true;
    };
  }, [activeCompany?.id]);

  async function loadAutomationSettings() {
    if (!supabase || !activeCompany) return;

    const { data, error: settingsError } = await supabase
      .from("bank_reconciliation_settings")
      .select("safe_auto_reconcile_enabled, minimum_auto_score, detect_duplicates, detect_transfers")
      .eq("company_id", activeCompany.id)
      .maybeSingle();

    if (settingsError) return;

    if (!data) {
      setAutomationSettings({
        safe_auto_reconcile_enabled: false,
        minimum_auto_score: 92,
        detect_duplicates: true,
        detect_transfers: true,
      });
      return;
    }

    setAutomationSettings({
      safe_auto_reconcile_enabled: Boolean(data.safe_auto_reconcile_enabled),
      minimum_auto_score: Number(data.minimum_auto_score) || 92,
      detect_duplicates: data.detect_duplicates !== false,
      detect_transfers: data.detect_transfers !== false,
    });
  }

  useEffect(() => {
    void loadAutomationSettings();
  }, [activeCompany?.id]);

  useEffect(() => {
    if (!supabase || !activeCompany) return;

    const client = supabase;
    const companyId = activeCompany.id;
    let cancelled = false;

    async function loadAccounts() {
      setLoading(true);
      setError("");

      const { data, error: accountError } = await client
        .from("financial_accounts")
        .select("id, name, kind, opening_balance, active")
        .eq("company_id", companyId)
        .order("active", { ascending: false })
        .order("name");

      if (cancelled) return;

      if (accountError) {
        setError("Não foi possível carregar as contas e caixas. Verifique sua internet e tente de novo.");
        setLoading(false);
        return;
      }

      const loaded = (data ?? []) as Account[];
      setAccounts(loaded);
      setAccountId((current) =>
        loaded.some((account) => account.id === current)
          ? current
          : (startingAccount(loaded.filter((account) => account.active)) ?? loaded[0])?.id ?? "",
      );
      setLoading(false);
    }

    void loadAccounts();

    return () => {
      cancelled = true;
    };
  }, [activeCompany?.id, accountsAttempt]);

  /**
   * All that is already recorded for an account, and the open bills of the company: which account pays them is only known
   * then. Cut short, the screen would offer to create what exists. Both in one read, so that a bill settled meanwhile is
   * not missing from the two. What is on a credit card is paid with its invoice, in Cartões. Of the other accounts, what
   * may be the other side of a transfer: a recurrence or an installment is never one, and is only told.
   */
  async function readAccountRecords(client: NonNullable<typeof supabase>, companyId: string, account: string) {
    const [entries, done, taken, others, { tied }] = await Promise.all([
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select(ENTRY_COLUMNS, { count: "exact" })
          .eq("company_id", companyId)
          .or(`and(status.eq.paid,account_id.eq.${account}),and(status.eq.pending,credit_card_id.is.null)`)
          .order("due_date", { ascending: false })
          .order("created_at", { ascending: false })
          .order("id")
          .range(from, to),
      ),
      readRows<Reconciliation>((from, to) =>
        client
          .from("bank_reconciliations")
          .select("transaction_id, statement_reference, statement_date, statement_description, statement_amount, statement_type, reconciliation_mode, automation_score, automation_reason", { count: "exact" })
          .eq("company_id", companyId)
          .eq("account_id", account)
          .order("statement_date", { ascending: false })
          .order("id")
          .range(from, to),
      ),
      readRows<{ transaction_id: string }>((from, to) =>
        client
          .from("bank_reconciliations")
          .select("transaction_id", { count: "exact" })
          .eq("company_id", companyId)
          .neq("account_id", account)
          .order("id")
          .range(from, to),
      ),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select(ENTRY_COLUMNS, { count: "exact" })
          .eq("company_id", companyId)
          .eq("status", "paid")
          .neq("account_id", account)
          .is("credit_card_id", null)
          .order("id")
          .range(from, to),
      ),
      // Unread, the worst is a choice that the database refuses.
      readTied(client, companyId),
    ]);
    // Reconciled in another account and then opened again, a bill could be settled here, but never reconciled.
    const inAnother = new Set(taken.data.map(({ transaction_id }) => transaction_id));
    const data = entries.data.filter(({ id, status, account_id, credit_card_id }) =>
      status === "paid" ? account_id === account : status === "pending" && !credit_card_id && !inAnother.has(id),
    ).map((entry) => ({
      ...entry,
      movable: entry.status === "paid" && Boolean(entry.paid_at) && !entry.transfer_id && !entry.credit_card_id && !entry.recurring_rule_id && !entry.installment_group_id && !tied.has(entry.id),
    }));
    return [{ ...entries, data, error: entries.error ?? others.error, elsewhere: others.data.map((entry) => ({ ...entry, withLine: inAnother.has(entry.id), movable: !entry.transfer_id && !entry.recurring_rule_id && !entry.installment_group_id && !tied.has(entry.id) })) }, { ...done, error: done.error ?? taken.error }] as const;
  }

  useEffect(() => {
    if (!supabase || !activeCompany || !accountId) {
      setTransactions([]);
      setElsewhere([]);
      setReconciliations([]);
      setLinkedBankAccounts([]);
      return;
    }

    const client = supabase;
    const companyId = activeCompany.id;
    let cancelled = false;

    async function loadAccountData() {
      setLoadingAccount(true);
      setError("");
      setRecordsError("");

      const [[transactionResult, reconciliationResult], cardResult, linkedAccountResult] = await Promise.all([
        readAccountRecords(client, companyId, accountId),
        client.from("credit_cards").select("name").eq("company_id", companyId),
        client
          .from("bank_connection_accounts")
          .select("id, name, provider_account_id")
          .eq("company_id", companyId)
          .eq("local_account_id", accountId)
          .order("name"),
      ]);

      if (cancelled) return;

      // Unread, the line of a bill is asked about all the same.
      setCards(cardResult.error ? [] : cardResult.data.length ? cardResult.data : null);

      if (linkedAccountResult.error) {
        setLinkedBankAccounts([]);
      } else {
        setLinkedBankAccounts((linkedAccountResult.data ?? []) as LinkedBankAccount[]);
      }

      if (transactionResult.error) {
        // What was read for the account seen before must not be compared with this one.
        setTransactions([]);
        setElsewhere([]);
        setReconciliations([]);
        setSchemaReady(null);
        setRecordsError("Não foi possível carregar as movimentações desta conta.");
        setLoadingAccount(false);
        return;
      }

      setTransactions(transactionResult.data);
      setElsewhere(transactionResult.elsewhere);

      if (reconciliationResult.error) {
        const missingTable =
          reconciliationResult.error.code === "42P01" ||
          reconciliationResult.error.message.toLowerCase().includes("bank_reconciliations");

        if (missingTable) {
          setSchemaReady(false);
          setReconciliations([]);
        } else {
          // What is already reconciled would look new.
          setReconciliations([]);
          setSchemaReady(null);
          setRecordsError("Não foi possível carregar o histórico de conciliações.");
        }
      } else {
        setSchemaReady(true);
        setReconciliations(reconciliationResult.data);
      }

      setLoadingAccount(false);
    }

    void loadAccountData();

    return () => {
      cancelled = true;
    };
  }, [activeCompany?.id, accountId, recordsAttempt]);

  useEffect(() => {
    currentAccount.current = accountId;
    setLoadingOpenFinance(false);
    setParsed(null);
    setFileName("");
    setChoices({});
    setCategoryChoices({});
    setSearch("");
    setTypeFilter("all");
    setPeriodFilter("all");
    setSituationFilter("all");
    setShowMoreFilters(false);
    setExceptionsOnly(false);
    autoRunKeyRef.current = "";
    setCompanyOpenFinanceFeed([]);
    setSuccess("");
  }, [accountId]);

  useEffect(() => {
    if (loadingAccount) return;
    const { current: file } = carried;
    carried.current = null;
    if (file?.to !== currentAccount.current) return;
    setParsed(file.file);
    setFileName(file.name);
  }, [loadingAccount]);

  // The lines of another file may have the same ids.
  useEffect(() => setRests({}), [parsed]);
  useEffect(() => setDecided(new Set()), [parsed, situationFilter, exceptionsOnly]);

  const reconciledTransactionIds = useMemo(
    () => new Set(reconciliations.map((item) => item.transaction_id)),
    [reconciliations],
  );

  const reconciliationByReference = useMemo(
    () =>
      new Map(
        reconciliations
          .filter(
            (item): item is Reconciliation & { statement_reference: string } =>
              Boolean(item.statement_reference),
          )
          .map((item) => [item.statement_reference, item]),
      ),
    [reconciliations],
  );

  const recommendations = useMemo<Recommendation[]>(() => {
    if (!parsed) return [];

    // A purchase on a card is never a line of the account: what the bank has there is the payment of the whole bill.
    const paid = transactions.filter(({ status, credit_card_id }) => status === "paid" && !credit_card_id);
    const open = transactions.filter(({ id, status }) => status === "pending" && !reconciledTransactionIds.has(id));
    const usedByAutoMatch = new Set<string>();
    const references = statementReferences(parsed.rows, reconciliationByReference);
    // Settled for one line, a bill is not for the others: they would come first when they are above it.
    const settledFor = new Map(
      references
        .filter((reference) => interrupted[reference] && !reconciliationByReference.has(reference))
        .map((reference) => [interrupted[reference], reference]),
    );

    const partnerOf = ({ partner_id }: Transaction) => partnerNames.get(partner_id ?? "") ?? "";
    // The day and the amount are not enough when the bank says that it was the bill of a card, unless the entry is that
    // bill, written down by hand.
    const saysCard = (row: StatementImportRow) => Boolean(cards && paysCardBill(row, cards));
    const isThatBill = (row: StatementImportRow, entry: Transaction) =>
      paysCardBill({ type: "expense", description: entry.description }, cards ?? []) ||
      openBillsFor(row, [entry.status === "paid" ? { ...entry, due_date: transactionDate(entry) } : entry], partnerOf).some(({ named }) => named);

    const putsAside = (row: StatementImportRow) => automationSettings.detect_transfers && movesInvestment(row);
    const oppositesOf = oppositeEntries(elsewhere.filter(({ movable }) => movable), transactionDate);
    const stuckOf = oppositeEntries(elsewhere.filter(({ movable, transfer_id }) => !movable && !transfer_id), transactionDate);
    const writtenThere = new Set(elsewhere.filter(({ withLine }) => withLine).map(({ transfer_id }) => transfer_id));
    const days = parsed.rows.map(({ date }) => date).sort();
    const lines = parsed.rows.map((row, index): Recommendation => {
      const reference = references[index];
      const alreadyReconciled = reconciliationByReference.has(reference);

      if (alreadyReconciled) {
        return {
          row,
          reference,
          alreadyReconciled: true,
          candidates: [],
          opposites: [],
          defaultChoice: "__done__",
          confidence: "none",
        };
      }

      const candidates = paid
        .filter((transaction) => {
          if (reconciledTransactionIds.has(transaction.id)) return false;
          if (transaction.type !== row.type) return false;
          if (Math.abs(Number(transaction.amount) - row.amount) > 0.009) return false;
          return daysApart(transactionDate(transaction), row.date) <= 7;
        })
        .map((transaction) => {
          const distance = daysApart(transactionDate(transaction), row.date);
          const dateScore =
            distance === 0 ? 70 : distance === 1 ? 58 : distance === 2 ? 46 : distance <= 4 ? 32 : 20;
          const descriptionScore =
            Math.round(descriptionSimilarity(row.description, transaction.description) * 30);

          return {
            transaction,
            score: dateScore + descriptionScore,
          };
        })
        .sort((a, b) => b.score - a.score);

      const availableCandidates = candidates.filter(
        ({ transaction: { id } }) => !usedByAutoMatch.has(id) && (settledFor.get(id) ?? reference) === reference,
      );
      const own = availableCandidates.find(({ transaction }) => settledFor.has(transaction.id));
      const best = own ?? availableCandidates[0];
      const second = availableCandidates[1];
      const isUniqueCandidate = availableCandidates.length === 1;
      const leadOverSecond = best && second ? best.score - second.score : Number.POSITIVE_INFINITY;
      const shouldAutoMatch = Boolean(
        best &&
          (own || !saysCard(row) || isThatBill(row, best.transaction)) &&
          // What the limit of a card put in the account is not a sale of the same amount.
          (own || !isAddedByCard(row) || isAddedByCard(best.transaction)) &&
          // Nor is money put aside a bill of the same amount paid on that day.
          (own || !putsAside(row) || best.transaction.transfer_id || movesInvestment(best.transaction)) &&
          (
            own ||
            (best.score >= 80 && leadOverSecond >= 12) ||
            (isUniqueCandidate && best.score >= 60)
          ),
      );

      let defaultChoice = "__new__";
      let confidence: Recommendation["confidence"] = "none";

      if (best && shouldAutoMatch) {
        defaultChoice = best.transaction.id;
        usedByAutoMatch.add(best.transaction.id);
        confidence =
          best.score >= 85 || (isUniqueCandidate && best.score >= 70)
            ? "strong"
            : "possible";
      }

      return {
        row,
        reference,
        alreadyReconciled: false,
        candidates,
        opposites: oppositesOf(row),
        defaultChoice,
        confidence,
      };
    });

    // The bills only come in after that, for all the lines at once: which line paid each one depends on the others.
    const offered = lines.map(({ row, alreadyReconciled }) => (alreadyReconciled ? [] : openBillsFor(row, open, partnerOf)));
    // Money put aside does not settle a bill by itself. One made for it may still be it, and is not for another line.
    const made = lines.map(({ row }, index) => (putsAside(row) ? offered[index].filter(({ likely, named, transaction }) => likely && (named || soundsInvested(transaction))) : []));
    const undecided = lines.map(({ defaultChoice, row }, index) => (defaultChoice !== "__new__" ? [] : putsAside(row) ? made[index] : offered[index]));
    const suggested = suggestBills(undecided, accountId);
    const othersFor = otherAmountBills(open, partnerOf);
    const isFree = ({ id }: Transaction) => !usedByAutoMatch.has(id) && !settledFor.has(id);
    const fromAnotherLine = fromOtherLines(paid, transactionDate, (entry) =>
      // The statement of the other account wrote some. And one of the days of this file that is none of its lines came from
      // somewhere else too.
      automationSettings.detect_transfers && movesInvestment(entry) && !writtenThere.has(entry.transfer_id) && (transactionDate(entry) < days[0] || transactionDate(entry) > days[days.length - 1]));
    const paidFor = paidForOtherAmount(paid.filter((entry) => !entry.transfer_id && isFree(entry) && !reconciledTransactionIds.has(entry.id)), transactionDate, partnerOf);

    const othersOf = lines.map(({ row, alreadyReconciled }) => (alreadyReconciled ? [] : othersFor(row)));
    // A bill that ends up not chosen for a line is still one that another line may have paid.
    const possible = suggested.map((id, index) => (lines[index].candidates.some(({ transaction }) => isFree(transaction)) ? null : id));
    const namesOther = (index: number, chosen: Array<string | null>) =>
      othersOf[index].some(({ likely, transaction: { id } }) => likely && !chosen.includes(id));
    const ofCard = lines.map(({ row, alreadyReconciled }) => !alreadyReconciled && saysCard(row));
    const bills = possible.map((id, index) => {
      const pick = id && open.find((bill) => bill.id === id);
      if (pick && ofCard[index] && !isThatBill(lines[index].row, pick)) return null;
      // One with nothing but the amount in common, when another one has the name that the bank says: the person decides.
      return pick && (descriptionSimilarity(lines[index].row.description, pick.description) || !namesOther(index, possible)) ? pick.id : null;
    });

    const read = lines.map((line, index): Recommendation => {
      const others = othersOf[index];
      const candidates = [...line.candidates, ...offered[index], ...others];
      if (putsAside(line.row) || !undecided[index].some(({ likely }) => likely)) {
        const mayBeOne = line.defaultChoice === "__new__" && namesOther(index, bills);
        return { ...line, candidates, defaultChoice: mayBeOne ? "__review__" : line.defaultChoice };
      }
      const bill = bills[index];
      // Created without a look, the entry would be the same bill twice.
      return { ...line, candidates, defaultChoice: bill ?? "__review__", confidence: bill ? "possible" : "none" };
    });
    // It may be written down already, or its bill may have been settled with no answer: created without a look, the entry
    // would be the same payment twice.
    const credits = matchCardCredits(parsed.rows, (index) => lines[index].alreadyReconciled);
    // Two equal lines are two entries: each one waits because of its own, while there are.
    const heldFor = new Set<string>();
    return read.map((line, index) => {
      const { side: credit, other } = credits[index] ?? {};
      const creditDone = typeof other === "number" && lines[other].alreadyReconciled;
      if (credit && line.defaultChoice === bills[index]) return { ...line, credit, creditDone, defaultChoice: "__review__", confidence: "none" };
      const invests = putsAside(line.row);
      const stuck = invests ? stuckOf(line.row).map(({ entry }) => entry) : undefined;
      if (line.defaultChoice !== "__new__" && line.defaultChoice !== "__review__") {
        const entry = invests && line.candidates.find(({ transaction }) => transaction.id === line.defaultChoice)?.transaction;
        return entry && entry.movable && movesInvestment(entry) ? { ...line, stuck, invests: "written" } : line;
      }
      const paidHere = lines[index].candidates.map(({ transaction }) => transaction).filter((entry) => isFree(entry) && !fromAnotherLine(line.row, entry));
      // Of money put aside, first what was written down for it.
      const itsOwn = invests ? paidHere.filter((entry) => entry.transfer_id || soundsInvested(entry)) : [];
      const alreadyPaid = itsOwn.find(({ id }) => !heldFor.has(id)) ?? itsOwn[0] ?? paidHere[0] ?? paidFor(line.row) ?? undefined;
      if (invests && alreadyPaid) heldFor.add(alreadyPaid.id);
      if (alreadyPaid || interrupted[line.reference]) return { ...line, invests: invests ? "waits" : undefined, stuck, alreadyPaid, ofCard: ofCard[index], credit, creditDone, defaultChoice: "__review__" };
      // Its purchases count by themselves: created without a look, the payment of the bill would count them again.
      if (credit) return { ...line, credit, creditDone, defaultChoice: "__review__" };
      if (invests) return { ...line, stuck, invests: made[index].length || line.defaultChoice === "__review__" ? "waits" : "goes", defaultChoice: "__review__" };
      return ofCard[index] ? { ...line, ofCard: true, defaultChoice: "__review__" } : line;
    });
  }, [parsed, reconciliationByReference, reconciledTransactionIds, transactions, elsewhere, accountId, interrupted, partnerNames, cards, automationSettings.detect_transfers]);

  const automationAnalysis = useMemo(() => {
    const result: Record<
      string,
      {
        duplicateRisk: boolean;
        transferRisk: boolean;
        autoEligible: boolean;
        autoTransactionId: string | null;
        autoScore: number;
        reason: string;
        isException: boolean;
      }
    > = {};

    for (const recommendation of recommendations) {
      if (recommendation.alreadyReconciled) {
        result[recommendation.row.id] = {
          duplicateRisk: false,
          transferRisk: false,
          autoEligible: false,
          autoTransactionId: null,
          autoScore: 0,
          reason: "Movimentação já conciliada.",
          isException: false,
        };
        continue;
      }

      const duplicateRisk =
        automationSettings.detect_duplicates &&
        detectPotentialDuplicate(
          recommendation.row,
          recommendation.reference,
          reconciliations,
        );

      const suggestedEntry = recommendation.candidates.find(({ transaction }) => transaction.id === recommendation.defaultChoice)?.transaction;
      // Written down as a transfer, there is nothing left to ask. And an entry that is already in this account, or a bill,
      // explains the line better than a movement of the same amount somewhere else.
      const transferRisk =
        automationSettings.detect_transfers &&
        !suggestedEntry?.transfer_id &&
        ((!suggestedEntry && !recommendation.alreadyPaid && recommendation.opposites.some(({ likely }) => likely)) ||
          (parsed?.format === "Open Finance" &&
            detectOwnAccountTransfer(
              recommendation.row,
              accountId,
              companyLinkedBankAccounts,
              companyOpenFinanceFeed,
            )));

      // What runs by itself never settles a bill.
      const paidCandidates = recommendation.candidates.filter(({ transaction }) => transaction.status === "paid");
      const defaultCandidate = recommendation.defaultChoice.startsWith("__")
        ? null
        : paidCandidates.find(
            (candidate) =>
              candidate.transaction.id === recommendation.defaultChoice,
          ) ?? null;

      const otherCandidate = paidCandidates.find(
        (candidate) =>
          candidate.transaction.id !== defaultCandidate?.transaction.id,
      );

      const safe = evaluateSafeAutoMatch({
        row: recommendation.row,
        best: defaultCandidate
          ? {
              id: defaultCandidate.transaction.id,
              description: defaultCandidate.transaction.description,
              transactionDate: transactionDate(defaultCandidate.transaction),
              score: defaultCandidate.score,
            }
          : null,
        secondScore: otherCandidate?.score ?? null,
        minimumScore: automationSettings.minimum_auto_score,
        duplicateRisk,
        transferRisk,
      });

      // An investment that is there as an expense is still for the person to look at.
      const autoEligible = parsed?.format === "Open Finance" && safe.eligible && recommendation.invests !== "written";
      result[recommendation.row.id] = {
        duplicateRisk,
        transferRisk,
        autoEligible,
        autoTransactionId: safe.transactionId,
        autoScore: safe.score,
        reason: safe.reason,
        isException:
          duplicateRisk ||
          transferRisk ||
          !autoEligible,
      };
    }

    return result;
  }, [
    recommendations,
    automationSettings,
    reconciliations,
    parsed?.format,
    accountId,
    companyLinkedBankAccounts,
    companyOpenFinanceFeed,
  ]);

  const otherAccounts = accounts.filter(({ id, active }) => active && id !== accountId);

  /** The entry of this account that the line is, as far as one can tell. */
  const suggestedFor = ({ candidates, defaultChoice }: Recommendation) =>
    candidates.find(({ transaction: { id, status } }) => id === defaultChoice && status === "paid")?.transaction;
  /** That one, or one that is only a guess. */
  const knownFor = (recommendation: Recommendation) => {
    const { row, alreadyPaid, invests } = recommendation;
    // Of money put aside, what was paid to someone else is not the side of it.
    const mayBeIt = alreadyPaid && !difference(row, alreadyPaid) && (!invests || alreadyPaid.transfer_id || soundsInvested(alreadyPaid));
    return suggestedFor(recommendation) ?? (mayBeIt ? alreadyPaid : undefined);
  };

  /** One that is a transfer already, or that something else depends on, stays as it is: the line offers no transfer. */
  const offersTransfer = (recommendation: Recommendation) =>
    suggestedFor(recommendation)?.movable !== false && (otherAccounts.length > 0 || recommendation.opposites.length > 0);

  /** Where the other side of a transfer is, or null when the choice is not one that the line offers now. */
  function otherSideOf(recommendation: Recommendation, choice = ""): { accountId: string; entry?: Transaction } | null {
    if (!isTransfer(choice) || !offersTransfer(recommendation)) return null;
    const { opposites } = recommendation;
    if (choice.startsWith(TO_ENTRY)) {
      const entry = opposites.find((opposite) => opposite.entry.id === choice.slice(TO_ENTRY.length))?.entry;
      return entry?.account_id ? { accountId: entry.account_id, entry } : null;
    }
    const account = choice.startsWith(TO_ACCOUNT) && otherAccounts.find(({ id }) => id === choice.slice(TO_ACCOUNT.length));
    return account ? { accountId: account.id } : null;
  }

  const investing = recommendations.filter(({ invests }) => invests);
  // Until they are read, or without them, what the names say may be of another bank.
  const invested = knownInvestments ? investmentAccountOf(accountId, accounts.filter(({ id, active }) => active || id === accountId), knownInvestments, investing.map(({ row }) => row)) : { account: "", of: [], known: false };
  // What the person said is of the file that was open. In the next one, what was done with it speaks.
  const said = investedBy[accountId];
  const told = said && (said.file === parsed || !invested.known) && (!said.to || otherAccounts.some(({ id }) => id === said.to)) ? said.to : null;
  const investAccountId = told ?? invested.account;
  /** Where the money of each line is: some products have an account of their own. */
  const investedAt = new Map(investing.map(({ row }, index) => [row.id, told ?? invested.of[index] ?? ""]));
  /** The accounts whose opening balance may count some of these lines already. */
  const investedEarly = otherAccounts
    .filter((account) => knownInvestments && isOpeningDoubtful(account, investing.map(({ row }) => row).filter(({ id }) => investedAt.get(id) === account.id), knownInvestments))
    .map(({ name }) => name);

  const anyInvesting = investing.length > 0;
  useEffect(() => {
    if (!supabase || !activeCompany || !anyInvesting) return;
    let cancelled = false;
    void readInvestments(supabase, activeCompany.id, accounts).then(({ known, error: unread }) => {
      if (!cancelled && !unread) setKnownInvestments(known);
    });
    return () => { cancelled = true; };
  }, [activeCompany?.id, accountId, anyInvesting, parsed, reconciliations]);
  useEffect(() => setKnownInvestments(null), [activeCompany?.id]);

  const effectiveChoices = useMemo(() => {
    const result: Record<string, string> = {};
    for (const recommendation of recommendations) {
      const rowId = recommendation.row.id;
      // One that the line no longer offers is not a choice any more: the field would show another.
      const chosen = choices[rowId];
      if (
        chosen === "__new__" ||
        chosen === "__skip__" ||
        (!recommendation.alreadyReconciled && otherSideOf(recommendation, chosen)) ||
        recommendation.candidates.some(({ transaction }) => transaction.id === chosen)
      ) {
        result[rowId] = chosen;
        continue;
      }
      // The bill chosen has changed: the person looks at it again, unless a payment that was not there explains the line.
      if (chosen === "__changed__" && !recommendation.alreadyReconciled) {
        const paid = recommendation.candidates.some(({ transaction: { id, status } }) => status === "paid" && id === recommendation.defaultChoice && !seenPaid.has(id));
        result[rowId] = paid ? recommendation.defaultChoice : "__review__";
        continue;
      }

      // The person said that it is a transfer, and the entry chosen is not there any more: it does not become revenue or
      // expense without being asked.
      if (isTransfer(chosen) && !recommendation.alreadyReconciled) {
        result[rowId] = "__review__";
        continue;
      }

      const analysis = automationAnalysis[rowId];
      if (recommendation.invests === "goes" && chosen !== "__review__" && !analysis?.duplicateRisk && !analysis?.transferRisk) {
        const at = investedAt.get(rowId);
        const isThere = [...recommendation.opposites.map(({ entry }) => entry), ...(recommendation.stuck ?? [])].some(({ account_id }) => account_id === at);
        result[rowId] = at && !isThere ? TO_ACCOUNT + at : "__review__";
        continue;
      }
      result[rowId] =
        analysis?.duplicateRisk || analysis?.transferRisk
          ? "__review__"
          : recommendation.defaultChoice;
    }
    return result;
  }, [choices, recommendations, automationAnalysis, seenPaid, accounts, accountId, investedBy, knownInvestments]);

  /**
   * What this account already has for each line that is a transfer: the line takes it instead of writing another. Each
   * entry is of one line only, first of the ones that chose it, then of the ones that it explains best.
   */
  const ownSides = useMemo(() => {
    const result = new Map<string, Transaction>();
    const open = recommendations.filter(({ alreadyReconciled }) => !alreadyReconciled);
    const moves = open.filter(({ row }) => isTransfer(effectiveChoices[row.id]));
    const taken = new Set(open.map(({ row }) => effectiveChoices[row.id]));
    for (const find of [suggestedFor, knownFor]) {
      for (const recommendation of moves) {
        const entry = find(recommendation);
        if (!entry?.movable || taken.has(entry.id) || result.has(recommendation.row.id)) continue;
        taken.add(entry.id);
        result.set(recommendation.row.id, entry);
      }
    }
    return result;
  }, [recommendations, effectiveChoices]);

  const transactionById = useMemo(
    () => new Map(transactions.map((transaction) => [transaction.id, transaction])),
    [transactions],
  );

  const categorySuggestions = useMemo(() => {
    const result: Record<string, CategorySuggestion | null> = {};

    for (const recommendation of recommendations) {
      result[recommendation.row.id] = suggestCategory({
        description: recommendation.row.description,
        type: recommendation.row.type,
        categories,
        rules: categorizationRules,
        history: categorizedHistory,
      });
    }

    return result;
  }, [recommendations, categories, categorizationRules, categorizedHistory]);

  /** The entry of a line: none, for one that is going to create it, or when it is no longer among the paid ones here. */
  function entryOf({ row, reference, alreadyReconciled }: Recommendation) {
    const entryId = alreadyReconciled ? reconciliationByReference.get(reference)?.transaction_id : effectiveChoices[row.id];
    const entry = transactionById.get(entryId ?? "");
    return alreadyReconciled && entry?.status !== "paid" ? undefined : entry;
  }

  /** Money between the own accounts has no category: it is neither revenue nor expense. */
  const hasNoCategory = (recommendation: Recommendation) =>
    isTransfer(effectiveChoices[recommendation.row.id]) || Boolean(entryOf(recommendation)?.transfer_id);

  /** What a line offers: the categories in use and, even turned off, the one that its entry has. */
  function categoriesFor(recommendation: Recommendation) {
    const saved = entryOf(recommendation)?.category_id;
    return categories.filter(
      ({ id, active, type }) =>
        (active !== false || id === saved) && (type === recommendation.row.type || type === "both"),
    );
  }

  const effectiveCategoryChoices = useMemo(() => {
    const result: Record<string, string> = {};

    for (const recommendation of recommendations) {
      const rowId = recommendation.row.id;
      if (hasNoCategory(recommendation)) {
        result[rowId] = "";
        continue;
      }
      const suggestedCategoryId =
        categorySuggestions[rowId]?.categoryId ?? "";
      // One that the line no longer offers is not a choice any more: the field would show another.
      const chosen = categoryChoices[rowId];
      const offered = chosen === "" || categoriesFor(recommendation).some(({ id }) => id === chosen);

      result[rowId] = offered ? chosen : entryOf(recommendation)?.category_id || suggestedCategoryId;
    }

    return result;
  }, [
    recommendations,
    reconciliationByReference,
    effectiveChoices,
    transactionById,
    categories,
    categorySuggestions,
    categoryChoices,
  ]);

  const categoryOnlyUpdates = useMemo(() => {
    return recommendations.filter((recommendation) => {
      if (!recommendation.alreadyReconciled) return false;
      // Without it here, the category that it has is not known, and nothing is saved over it.
      const entry = entryOf(recommendation);
      if (!entry) return false;

      const selected = effectiveCategoryChoices[recommendation.row.id] ?? "";
      return (entry.category_id ?? "") !== selected;
    });
  }, [
    recommendations,
    reconciliationByReference,
    transactionById,
    effectiveCategoryChoices,
  ]);

  const summary = useMemo(() => {
    const result = {
      total: recommendations.length,
      already: 0,
      match: 0,
      settle: 0,
      create: 0,
      move: 0,
      review: 0,
      skip: 0,
    };

    for (const recommendation of recommendations) {
      const choice = effectiveChoices[recommendation.row.id];
      if (recommendation.alreadyReconciled || choice === "__done__") result.already += 1;
      else if (choice === "__skip__") result.skip += 1;
      else if (choice === "__review__") result.review += 1;
      else if (choice === "__new__") result.create += 1;
      else if (isTransfer(choice)) result.move += 1;
      else if (transactionById.get(choice)?.status === "pending") result.settle += 1;
      else if (choice) result.match += 1;
    }

    return result;
  }, [effectiveChoices, recommendations, transactionById]);

  const selectedTransactionIds = useMemo(() => {
    const ids = new Map<string, number>();

    for (const recommendation of recommendations) {
      const choice = effectiveChoices[recommendation.row.id];
      const own = ownSides.get(recommendation.row.id);
      if (own) ids.set(own.id, (ids.get(own.id) ?? 0) + 1);
      // Many lines can be transfers to the same account.
      if (!choice || choice.startsWith("__") || choice.startsWith(TO_ACCOUNT)) continue;
      ids.set(choice, (ids.get(choice) ?? 0) + 1);
    }

    return ids;
  }, [effectiveChoices, recommendations, ownSides]);

  const hasTransactionConflict = Array.from(selectedTransactionIds.values()).some(
    (count) => count > 1,
  );

  const activeSource = useMemo<"open-finance" | "file" | "none">(() => {
    if (parsed?.format === "Open Finance") return "open-finance";
    if (parsed) return "file";
    if (linkedBankAccounts.length) return "open-finance";
    return "none";
  }, [parsed, linkedBankAccounts.length]);

  const guidance = reconciliationGuidance({
    accountId, accountCount: accounts.length, loadingAccount, loadingOpenFinance,
    parsing, linkedCount: linkedBankAccounts.length,
    parsedRows: parsed ? parsed.rows.length : null, error,
  });
  const guidanceRepeats = ["file-ready", "feed-ready"].includes(guidance.state)
    || (guidance.state === "account" && accounts.length > 0);

  const filteredRecommendations = useMemo(() => {
    const normalizedQuery = normalizeSearch(search);
    const now = Date.now();

    return recommendations.filter((recommendation) => {
      const row = recommendation.row;
      const choice = effectiveChoices[row.id];

      const analysis = automationAnalysis[row.id];

      if (exceptionsOnly && !analysis?.isException && !decided.has(row.id)) return false;

      if (typeFilter !== "all" && row.type !== typeFilter) return false;

      if (periodFilter !== "all") {
        const rowDate = new Date(row.date + "T12:00:00").getTime();
        const days = Number(periodFilter);
        if (!Number.isFinite(rowDate) || now - rowDate > days * 86400000) return false;
      }

      if (situationFilter !== "all" && !decided.has(row.id)) {
        const situation =
          recommendation.alreadyReconciled || choice === "__done__"
            ? "done"
            : choice === "__skip__"
              ? "skip"
              : choice === "__review__"
                ? "review"
                : choice === "__new__"
                  ? "new"
                  : "match";

        if (situation !== situationFilter) return false;
      }

      if (normalizedQuery) {
        const searchable = normalizeSearch(
          [
            row.description,
            row.sourceId ?? "",
            row.date,
            money.format(row.amount),
            row.type === "income" ? "receita" : "despesa",
          ].join(" "),
        );

        if (!searchable.includes(normalizedQuery)) return false;
      }

      return true;
    });
  }, [
    recommendations,
    effectiveChoices,
    search,
    typeFilter,
    periodFilter,
    situationFilter,
    exceptionsOnly,
    automationAnalysis,
    decided,
  ]);

  const reconciledPercent = summary.total
    ? Math.round((summary.already / summary.total) * 1000) / 10
    : 0;
  const matchPercent = summary.total
    ? Math.round((summary.match / summary.total) * 1000) / 10
    : 0;
  const createPercent = summary.total
    ? Math.round((summary.create / summary.total) * 1000) / 10
    : 0;

  const reconciliationActionCount = summary.match + summary.settle + summary.create + summary.move;
  const totalActionCount =
    reconciliationActionCount + categoryOnlyUpdates.length;

  const autoEligibleRecommendations = useMemo(
    () =>
      recommendations.filter((recommendation) => {
        if (recommendation.alreadyReconciled) return false;

        const analysis = automationAnalysis[recommendation.row.id];
        if (!analysis?.autoEligible) return false;

        const explicitChoice = choices[recommendation.row.id];
        return (
          !explicitChoice ||
          explicitChoice === analysis.autoTransactionId
        );
      }),
    [recommendations, automationAnalysis, choices],
  );

  const duplicateCount = useMemo(
    () =>
      recommendations.filter(
        (recommendation) =>
          automationAnalysis[recommendation.row.id]?.duplicateRisk,
      ).length,
    [recommendations, automationAnalysis],
  );

  const transferCount = useMemo(
    () =>
      recommendations.filter(
        (recommendation) =>
          automationAnalysis[recommendation.row.id]?.transferRisk,
      ).length,
    [recommendations, automationAnalysis],
  );

  const exceptionCount = useMemo(
    () =>
      recommendations.filter(
        (recommendation) =>
          !recommendation.alreadyReconciled &&
          automationAnalysis[recommendation.row.id]?.isException,
      ).length,
    [recommendations, automationAnalysis],
  );

  const automaticCompletedCount = useMemo(() => {
    const currentReferences = new Set(
      recommendations.map((recommendation) => recommendation.reference),
    );

    return reconciliations.filter(
      (item) =>
        item.reconciliation_mode === "automatic" &&
        item.statement_reference &&
        currentReferences.has(item.statement_reference),
    ).length;
  }, [recommendations, reconciliations]);

  function openRulesManager() {
    setRuleDraft(null);
    setShowRules(true);
  }

  async function updateAutomationSettings(
    patch: Partial<AutomationSettings>,
  ) {
    if (!supabase || !activeCompany || !canManageRules) {
      return;
    }

    const client = supabase;
    const companyId = activeCompany.id;
    const next = { ...(wantedSettings.current ?? automationSettings), ...patch };
    const isLast = () => wantedSettings.current === next;
    wantedSettings.current = next;
    setPendingSettings(next);
    setError("");

    // One save at a time, always with everything: one that was replaced while it waited is not sent.
    const saving = settingsQueue.current.then(async () => {
      if (!isLast()) return "";
      const { data: userResult } = await client.auth.getUser();
      const { error: settingsError } = await client
        .from("bank_reconciliation_settings")
        .upsert(
          {
            company_id: companyId,
            ...next,
            updated_by: userResult.user?.id ?? null,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "company_id" },
        );
      if (!settingsError) savedSettings.current = next;
      if (!settingsError) return "";
      return settingsError.code === "42501"
        ? NO_ACCESS
        : "Não foi possível salvar as configurações da automação segura. Verifique sua internet e tente de novo.";
    });
    settingsQueue.current = saving.catch(() => undefined);
    const refused = await saving;
    if (!isLast()) return;

    if (refused) setError(refused);
    if (savedSettings.current) {
      setAutomationSettings(savedSettings.current);
      autoRunKeyRef.current = "";
    }
    savedSettings.current = null;
    wantedSettings.current = null;
    setPendingSettings(null);
  }

  function createRuleFromRow(recommendation: Recommendation) {
    const pattern = rulePatternFromDescription(recommendation.row.description);
    const categoryId =
      effectiveCategoryChoices[recommendation.row.id] ?? "";

    if (!categoryId) {
      setError("Escolha uma categoria antes de criar uma regra.");
      return;
    }

    if (!pattern) {
      setError(
        "Esta descrição é genérica demais para virar regra automaticamente. Abra “Regras” e informe um padrão mais específico.",
      );
      return;
    }

    setRuleDraft({
      pattern,
      transactionType: recommendation.row.type,
      categoryId,
    });
    setShowRules(true);
    setError("");
  }

  async function loadOpenFinanceFeed() {
    if (!supabase || !activeCompany || !accountId || loadingOpenFinance) return;
    const client = supabase;
    const companyId = activeCompany.id;

    if (!linkedBankAccounts.length) {
      setError(
        "Esta conta ainda não está vinculada a uma conta bancária em Conexões bancárias.",
      );
      return;
    }

    setLoadingOpenFinance(true);
    setError("");
    setSuccess("");

    const { data: companyAccountData, error: companyAccountError } = await supabase
      .from("bank_connection_accounts")
      .select("id, name, local_account_id")
      .eq("company_id", activeCompany.id)
      .not("local_account_id", "is", null)
      .order("name");

    if (accountId !== currentAccount.current) return;
    if (companyAccountError) {
      setError("Não foi possível analisar as contas próprias conectadas. Verifique sua internet e tente de novo.");
      setLoadingOpenFinance(false);
      return;
    }

    const companyAccounts =
      (companyAccountData ?? []) as CompanyLinkedBankAccount[];
    const companyExternalIds = companyAccounts.map((item) => item.id);

    if (!companyExternalIds.length) {
      setError("Nenhuma conta está vinculada ao Open Finance. Vincule uma em Conexões bancárias.");
      setLoadingOpenFinance(false);
      return;
    }

    const { data: fullFeed, error: feedError } = await readRows<OpenFinanceTransaction>(
      (from, to) =>
        client
          .from("bank_connection_transactions")
          .select(
            "id, external_account_id, provider_transaction_id, description, movement_type, status, amount, transaction_date",
            { count: "exact" },
          )
          .eq("company_id", companyId)
          .in("external_account_id", companyExternalIds)
          .eq("status", "POSTED")
          .order("transaction_date", { ascending: false })
          .order("id")
          .range(from, to),
      10000,
    );

    if (accountId !== currentAccount.current) return;
    if (feedError) {
      setError("Não foi possível carregar as movimentações do Open Finance. Verifique sua internet e tente de novo.");
      setLoadingOpenFinance(false);
      return;
    }

    const selectedExternalIds = new Set(
      linkedBankAccounts.map((item) => item.id),
    );
    const feed = fullFeed.filter((item) =>
      selectedExternalIds.has(item.external_account_id),
    );

    setCompanyLinkedBankAccounts(companyAccounts);
    setCompanyOpenFinanceFeed(fullFeed);
    const rows: StatementImportRow[] = feed
      .filter(
        (item) =>
          item.provider_transaction_id &&
          item.description &&
          Number(item.amount) > 0 &&
          (item.movement_type === "income" || item.movement_type === "expense"),
      )
      .map((item) => ({
        id: `open-finance-${item.id}`,
        sourceId: `pluggy:${item.external_account_id}:${item.provider_transaction_id}`,
        date: item.transaction_date,
        description: item.description,
        amount: Number(item.amount),
        type: item.movement_type,
      }));

    if (!rows.length) {
      setParsed(null);
      setFileName("");
      setChoices({});
      setCategoryChoices({});
      setError(OPEN_FINANCE_EMPTY_MESSAGE);
      setLoadingOpenFinance(false);
      return;
    }

    setParsed({
      ...NOTHING_LEFT_OUT,
      format: "Open Finance",
      rows,
      skipped: feed.length - rows.length,
    });
    setFileName(`Open Finance · ${plural(linkedBankAccounts.length, "conta vinculada", "contas vinculadas")}`);
    setChoices({});
    setCategoryChoices({});
    autoRunKeyRef.current = "";
    setLoadingOpenFinance(false);
  }

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setParsing(true);
    setError("");
    setSuccess("");

    try {
      const result = await parseStatementFile(file);
      setParsed(result);
      setFileName(file.name);
      setChoices({});
      setCategoryChoices({});
      setCompanyOpenFinanceFeed([]);
      setCompanyLinkedBankAccounts([]);
      autoRunKeyRef.current = "";
    } catch (parseError) {
      setParsed(null);
      setFileName("");
      setChoices({});
      setCategoryChoices({});
      setError(
        parseError instanceof Error
          ? parseError.message
          : "Não foi possível ler este extrato.",
      );
    } finally {
      setParsing(false);
    }
  }

  /** Answers whether the records of the account could be read again. */
  async function reloadReconciliations() {
    if (!supabase || !activeCompany || !accountId) return true;

    const client = supabase;
    const companyId = activeCompany.id;

    const [transactionResult, reconciliationResult] = await readAccountRecords(client, companyId, accountId);
    if (accountId !== currentAccount.current) return true;

    if (!transactionResult.error) {
      // Chosen for the bill as it was on the screen. Changed since then, it may have been paid already with this same
      // money: what is left of it has the same id, and the choice would pay it again.
      const seen = new Map(transactions.map(({ id, updated_at }) => [id, updated_at]));
      const changed = new Set(
        transactionResult.data
          .filter(({ id, status, updated_at }) => status === "pending" && seen.has(id) && seen.get(id) !== updated_at)
          .map(({ id }) => id),
      );
      if (changed.size) {
        setChoices((current) => Object.fromEntries(Object.entries(current).map(([id, choice]) => [id, changed.has(choice) ? "__changed__" : choice])));
        setSeenPaid(new Set(transactions.filter(({ status }) => status === "paid").map(({ id }) => id)));
      }
      setTransactions(transactionResult.data);
      setElsewhere(transactionResult.elsewhere);
    }

    if (!reconciliationResult.error) {
      setSchemaReady(true);
      setReconciliations(reconciliationResult.data);
    }

    return !transactionResult.error && !reconciliationResult.error;
  }

  async function runSafeAutomation() {
    if (
      !supabase ||
      !activeCompany ||
      !accountId ||
      !parsed ||
      parsed.format !== "Open Finance" ||
      !automationSettings.safe_auto_reconcile_enabled ||
      automationRunning ||
      schemaReady !== true ||
      !canManageRules
    ) {
      return;
    }

    const eligible = autoEligibleRecommendations;
    if (!eligible.length) return;

    setAutomationRunning(true);
    setError("");

    let completed = 0;
    let firstError = "";

    for (const recommendation of eligible) {
      const analysis = automationAnalysis[recommendation.row.id];
      const transactionId = analysis?.autoTransactionId;
      if (!analysis?.autoEligible || !transactionId) continue;

      const transaction = transactionById.get(transactionId);
      const categorySuggestion = categorySuggestions[recommendation.row.id];
      const categoryId =
        !transaction?.category_id && categorySuggestion?.source === "rule"
          ? categorySuggestion.categoryId
          : null;

      const { error: reconcileError } = await supabase.rpc(
        "reconcile_bank_statement_entry_v3",
        {
          p_company_id: activeCompany.id,
          p_account_id: accountId,
          p_transaction_id: transactionId,
          p_source_format: parsed.format,
          p_statement_reference: recommendation.reference,
          p_statement_date: recommendation.row.date,
          p_statement_description: recommendation.row.description,
          p_statement_amount: recommendation.row.amount,
          p_statement_type: recommendation.row.type,
          p_category_id: categoryId,
          p_reconciliation_mode: "automatic",
          p_automation_score: analysis.autoScore,
          p_automation_reason: analysis.reason,
        },
      );

      if (reconcileError) {
        firstError = reconcileError.message;
        break;
      }

      completed += 1;
    }

    const listed = await reloadReconciliations();
    await loadCategorizationData();

    if (completed > 0) {
      setSuccess(
        `${plural(completed, "movimentação conciliada", "movimentações conciliadas")} pela automação segura.`,
      );
      if (!listed) setError(SAVED_UNREAD);
    }

    if (firstError) {
      setError(
        `A automação segura parou após ${plural(completed, "item", "itens")}. ${describeError(firstError)}`,
      );
    }

    setAutomationRunning(false);
  }

  useEffect(() => {
    if (
      parsed?.format !== "Open Finance" ||
      !automationSettings.safe_auto_reconcile_enabled ||
      // It may be being turned off.
      pendingSettings !== null ||
      schemaReady !== true ||
      automationRunning ||
      saving ||
      !canManageRules ||
      // Without the rules, it would leave the entries without the category that they give.
      rulesError !== "" ||
      autoEligibleRecommendations.length === 0
    ) {
      return;
    }

    const key = [
      accountId,
      automationSettings.minimum_auto_score,
      ...autoEligibleRecommendations.map(
        (recommendation) => recommendation.reference,
      ),
    ].join("|");

    if (autoRunKeyRef.current === key) return;
    autoRunKeyRef.current = key;
    void runSafeAutomation();
  }, [
    parsed?.format,
    automationSettings.safe_auto_reconcile_enabled,
    automationSettings.minimum_auto_score,
    pendingSettings,
    schemaReady,
    automationRunning,
    saving,
    canManageRules,
    rulesError,
    accountId,
    autoEligibleRecommendations,
  ]);

  /** Opens again a bill that was just settled, unless someone changed it after that. Answers how it was left. */
  async function giveBack(client: NonNullable<typeof supabase>, companyId: string, bill: Transaction, entryId: string, stamp: string | null) {
    const stillOpen = `“${bill.description}” continua em aberto.`;
    const unsure = `Confira “${bill.description}” em Lançamentos: ela pode ter ficado com a baixa.`;
    // The bank confirmed it, for another line or on another computer.
    const { data: lines, error: unread } = await client
      .from("bank_reconciliations")
      .select("id")
      .eq("company_id", companyId)
      .eq("transaction_id", entryId)
      .limit(1);
    if (unread || lines.length) return unsure;
    let settledAt = stamp;
    // Settled for another amount, it was the database that wrote it.
    if (!settledAt) {
      const { data: written } = await client.from("transactions").select("id, updated_at").eq("id", entryId).eq("company_id", companyId);
      if (!written?.length) return unsure;
      settledAt = String(written[0].updated_at);
      if (entryId !== bill.id) {
        const undone = await undoSettlement(client, companyId, { ...bill, id: entryId, updated_at: settledAt });
        return undone.done ? stillOpen : unsure;
      }
    }
    const { data } = await client
      .from("transactions")
      .update({ status: "pending", paid_at: null, account_id: bill.account_id, updated_at: new Date().toISOString() })
      .eq("id", bill.id)
      .eq("company_id", companyId)
      .eq("status", "paid")
      .eq("updated_at", settledAt)
      .select("id");
    return data?.length ? stillOpen : unsure;
  }

  /** The answer is of what was missing when it was given: with another difference, it is asked again. */
  const restKey = (row: StatementImportRow, bill: Transaction) => `${row.id} ${bill.id} ${difference(row, bill)}`;

  /** Some banks give the same number to more than one movement. */
  const lineKey = ({ row, reference }: Recommendation) => [accountId, reference, row.date, row.amount].join(" ");

  /** What an earlier try paid for the line without telling. What a bill is worth now does not say that: what is left of it may be the same as the line. */
  async function paidBefore(client: NonNullable<typeof supabase>, companyId: string, recommendation: Recommendation) {
    for (const earlier of tries.current[lineKey(recommendation)] ?? []) {
      const { entryId, unread } = await paidByTry(client, companyId, earlier);
      if (unread) return "unread" as const;
      if (!entryId) continue;
      const { data: used, error } = await client
        .from("bank_reconciliations")
        .select("statement_reference")
        .eq("company_id", companyId)
        .eq("transaction_id", entryId);
      if (error) return "unread" as const;
      // Reconciled since then with another line, it is of that one.
      if (used.every(({ statement_reference }) => statement_reference === recommendation.reference)) return { ...earlier, entryId };
    }
    return null;
  }

  /** Settles a bill for what the bank moved. Answers with the entry to reconcile, or why there is none. */
  async function settleForLine(client: NonNullable<typeof supabase>, companyId: string, recommendation: Recommendation, bill: Transaction, before: (LineTry & { entryId: string }) | null) {
    const { row } = recommendation;
    const paidAt = settledOn(row.date);
    const stamp = new Date().toISOString();
    const keepRestOpen = difference(row, bill) < 0 && rests[restKey(row, bill)] !== "discount";
    const settled = (entryId: string, written: string | null, note = "") => ({ entryId, stamp: written, paidAt, refused: null, note });
    const refuse = (refused: string) => ({ entryId: bill.id, stamp: null, paidAt, refused, note: "" });

    if (before) {
      const isPart = before.entryId !== bill.id;
      return settled(before.entryId, before.requestId ? null : before.stamp, !before.requestId || isPart === keepRestOpen ? "" : `O pagamento de “${bill.description}” já tinha sido registrado: o que falta ${isPart ? "continua em aberto" : "ficou como desconto"}.`);
    }

    const sent = (tries.current[lineKey(recommendation)] ??= []);

    if (!difference(row, bill)) {
      sent.push({ billId: bill.id, description: bill.description, stamp, paidAt, accountId });
      const { refused, unknown } = await settleBill(client, { companyId, accountId, bill, paidAt, stamp });
      // Refused for sure, it paid nothing.
      if (refused && !unknown) sent.pop();
      return refused ? refuse(describeError(refused)) : settled(bill.id, stamp);
    }

    const again = sent.find(({ billId, requestId }) => billId === bill.id && requestId)?.requestId;
    const id = again ?? crypto.randomUUID();
    if (!again) sent.push({ billId: bill.id, description: bill.description, requestId: id, stamp, paidAt, accountId });
    const answer = await settle(client, companyId, bill, { id, stamp, paidAt, accountId, amount: inCents(row.amount) / 100, keepRestOpen });
    if (answer.done) return settled(answer.entryId ?? bill.id, null);
    const { entryId } = await paidBy(client, companyId, id);
    return entryId ? settled(entryId, null) : refuse(answer.refused);
  }

  /** What was settled, on the screen: if the list cannot be read again, the line still has the entry to be reconciled. */
  function showSettled(row: StatementImportRow, bill: Transaction, { entryId, stamp, paidAt }: { entryId: string; stamp: string | null; paidAt: string }) {
    const paid = { ...bill, id: entryId, status: "paid" as const, amount: row.amount, paid_at: paidAt, account_id: accountId, updated_at: stamp ?? bill.updated_at };
    setTransactions((current) => {
      if (current.some(({ id, status }) => id === entryId && status === "paid")) return current;
      if (entryId === bill.id) return current.map((entry) => (entry.id === bill.id ? paid : entry));
      const left = (inCents(Number(bill.amount)) - inCents(row.amount)) / 100;
      return [paid, ...current.map((entry) => (entry.id === bill.id && left > 0 ? { ...entry, amount: left } : entry))];
    });
  }

  async function confirmReconciliation() {
    if (!supabase || !activeCompany || !accountId || !parsed) return;

    const client = supabase;
    const companyId = activeCompany.id;

    if (!canManage) {
      setError("Seu perfil possui acesso somente para leitura.");
      return;
    }

    if (schemaReady !== true) {
      setError(
        "A conciliação ainda não foi ativada no servidor do Valora.",
      );
      return;
    }

    if (hasTransactionConflict) {
      setError(
        "Um mesmo lançamento foi selecionado para mais de uma linha do extrato. Revise as correspondências.",
      );
      return;
    }

    const pending = recommendations.filter((recommendation) => {
      const choice = effectiveChoices[recommendation.row.id];
      return (
        !recommendation.alreadyReconciled &&
        choice !== "__skip__" &&
        choice !== "__review__" &&
        choice !== "__done__"
      );
    });

    if (!pending.length && !categoryOnlyUpdates.length) {
      setError("Não há novas conciliações ou categorias para salvar.");
      return;
    }

    setSaving(true);
    setSentFile(parsed);
    setError("");
    setSuccess("");

    let completed = 0;
    let settled = 0;
    let moved = 0;
    let categoriesUpdated = 0;
    const notes: string[] = [];

    const stop = async (reason: string, description: string) => {
      setError(`A conciliação foi interrompida após ${plural(completed, "item", "itens")}, em “${description}”. ${[reason, ...notes].join(" ")}`);
      // Also the categories: the next press would send the one that was refused.
      await Promise.all([reloadReconciliations(), loadCategorizationData()]);
      setSaving(false);
    };

    // First the ones whose payment may already be there: another line of the same amount would take it.
    const tried = (recommendation: Recommendation) => Boolean(tries.current[lineKey(recommendation)]?.length);
    pending.sort((a, b) => Number(tried(b)) - Number(tried(a)));

    for (const recommendation of pending) {
      const choice = effectiveChoices[recommendation.row.id];
      const transactionId = choice === "__new__" ? null : choice;
      const chosen = transactionById.get(choice);
      const bill = chosen?.status === "pending" ? chosen : null;
      const chosenCategoryId = effectiveCategoryChoices[recommendation.row.id];
      // Null keeps the one that the entry already has. Sent again, it is refused when it was deactivated since then.
      const categoryId = (chosenCategoryId !== entryOf(recommendation)?.category_id && chosenCategoryId) || null;

      const before = await paidBefore(client, companyId, recommendation);
      if (before === "unread") {
        await stop(NO_ANSWER, recommendation.row.description);
        return;
      }
      if (before && choice !== before.billId && choice !== before.entryId) {
        // The first choice was saved: with this one too, the same money would be paid twice.
        setInterrupted((current) => ({ ...current, [recommendation.reference]: before.entryId }));
        setChoices((current) => ({ ...current, [recommendation.row.id]: before.entryId }));
        await stop(
          `A baixa em “${before.description}”, escolhida antes para esta linha, já tinha sido registrada. Se não era esta, desfaça a baixa em Lançamentos e escolha de novo.`,
          recommendation.row.description,
        );
        return;
      }

      if (isTransfer(choice)) {
        const side = otherSideOf(recommendation, choice);
        const own = ownSides.get(recommendation.row.id);
        const key = `${lineKey(recommendation)} ${choice}`;
        const { row } = recommendation;
        // Not on the list any more: it was looked at with something that is no longer there.
        const { error: transferError } = !side ? { error: { code: "", message: "Transfer changed" } } : await client.rpc("reconcile_transfer", {
          p_company_id: companyId,
          p_account_id: accountId,
          p_source_format: parsed.format,
          p_statement_reference: recommendation.reference,
          p_statement_date: row.date,
          p_statement_description: row.description,
          // A spreadsheet can bring 1234.5600000000002.
          p_statement_amount: inCents(row.amount) / 100,
          p_statement_type: row.type,
          p_transfer_id: (transferTries.current[key] ??= crypto.randomUUID()),
          p_other_account_id: side.accountId,
          p_other_transaction_id: side.entry?.id ?? null,
          p_other_updated_at: side.entry?.updated_at ?? null,
          p_own_transaction_id: own?.id ?? null,
          p_own_updated_at: own?.updated_at ?? null,
        });
        if (transferError) {
          await stop(side && !transferError.code ? NO_ANSWER : describeError(transferError.message), row.description);
          return;
        }
        completed += 1;
        moved += 1;
        delete transferTries.current[key];
        continue;
      }

      // The database only reconciles what is paid.
      const settlement = bill && (await settleForLine(client, companyId, recommendation, bill, before));
      if (settlement?.note) notes.push(settlement.note);
      const entryId = settlement ? settlement.entryId : transactionId;
      if (settlement?.refused) {
        // Without an answer, it may have been settled all the same.
        setInterrupted((current) => ({ ...current, [recommendation.reference]: settlement.entryId }));
        await stop(settlement.refused, recommendation.row.description);
        return;
      }

      const { data: reconciledId, error: reconcileError } = await client.rpc(
        "reconcile_bank_statement_entry_v3",
        {
          p_company_id: companyId,
          p_account_id: accountId,
          p_transaction_id: entryId,
          p_source_format: parsed.format,
          p_statement_reference: recommendation.reference,
          p_statement_date: recommendation.row.date,
          p_statement_description: recommendation.row.description,
          p_statement_amount: recommendation.row.amount,
          p_statement_type: recommendation.row.type,
          p_category_id: categoryId,
          p_reconciliation_mode: "manual",
          p_automation_score: null,
          p_automation_reason: null,
        },
      );

      if (reconcileError) {
        let left = "";
        if (bill && settlement && /already reconciled/i.test(reconcileError.message)) {
          left = ` ${await giveBack(client, companyId, bill, settlement.entryId, settlement.stamp)}`;
        } else if (bill && settlement) {
          // The money did go through the bank, so the bill stays settled, and it stays the choice of the line.
          left = ` “${bill.description}” já ficou com a baixa; falta só conciliar.`;
          // Of a part, it is the part: the bill is still open, and would take another one.
          setInterrupted((current) => ({ ...current, [recommendation.reference]: settlement.entryId }));
          setChoices((current) => ({ ...current, [recommendation.row.id]: settlement.entryId }));
          showSettled(recommendation.row, bill, settlement);
        }
        await stop(describeError(reconcileError.message) + left, recommendation.row.description);
        return;
      }

      if (bill && settlement && reconciledId && reconciledId !== settlement.entryId) {
        // The line had been reconciled on another computer, with another entry: this bill was not the one paid.
        await stop(
          `Esta linha já tinha sido conciliada com outro lançamento. ${await giveBack(client, companyId, bill, settlement.entryId, settlement.stamp)}`,
          recommendation.row.description,
        );
        return;
      }

      if (!bill && entryId && reconciledId && reconciledId !== entryId) {
        await stop(
          `Esta linha já tinha sido conciliada com outro lançamento. “${chosen?.description ?? recommendation.row.description}” continua como pago: confira em Lançamentos se o pagamento não está repetido.`,
          recommendation.row.description,
        );
        return;
      }

      completed += 1;
      if (bill) settled += 1;
      delete tries.current[lineKey(recommendation)];
    }

    for (const recommendation of categoryOnlyUpdates) {
      const reconciliation = reconciliationByReference.get(
        recommendation.reference,
      );
      if (!reconciliation) continue;

      const categoryId =
        effectiveCategoryChoices[recommendation.row.id] || null;

      const { error: categoryError } = await client
        .from("transactions")
        .update({
          category_id: categoryId,
          updated_at: new Date().toISOString(),
        })
        .eq("id", reconciliation.transaction_id)
        .eq("company_id", companyId);

      if (categoryError) {
        setError(
          `As conciliações foram preservadas, mas a atualização de categorias parou após ${plural(categoriesUpdated, "item", "itens")}. ${describeError(categoryError.message, "Tente de novo em instantes.")}`,
        );
        await Promise.all([reloadReconciliations(), loadCategorizationData()]);
        setSaving(false);
        return;
      }

      categoriesUpdated += 1;
    }

    const listed = await reloadReconciliations();
    await loadCategorizationData();
    // The categories that were saved are no longer choices. The others stay, and so do the lines left out and the ones left
    // without a category: the next press would create what was ignored, or save the category that a rule suggests.
    if (listed) {
      const saved = new Set([...pending, ...categoryOnlyUpdates].map(({ row }) => row.id));
      setCategoryChoices((current) =>
        Object.fromEntries(Object.entries(current).filter(([id, category]) => !category || !saved.has(id))),
      );
    }

    const messages = [];
    if (completed) {
      messages.push(
        plural(completed, "movimentação conciliada", "movimentações conciliadas") +
          (settled ? `, com baixa em ${plural(settled, "conta", "contas")}` : "") +
          (moved ? `, ${moved === completed ? "" : `${moved.toLocaleString("pt-BR")} `}como ${moved === 1 ? "transferência" : "transferências"} entre contas` : ""),
      );
    }
    if (categoriesUpdated) {
      messages.push(
        plural(categoriesUpdated, "categoria atualizada", "categorias atualizadas"),
      );
    }

    setDecided(new Set());
    setSuccess([`${messages.join(" e ")}.`, ...notes].join(" "));
    if (!listed) setError(SAVED_UNREAD);
    setSaving(false);
  }

  function clearFilters() {
    setSearch("");
    setTypeFilter("all");
    setPeriodFilter("all");
    setSituationFilter("all");
    setExceptionsOnly(false);
  }

  /** Bills of the same name are told apart by their customer or supplier. */
  function nameOf({ description, partner_id }: Transaction) {
    const partner = partnerNames.get(partner_id ?? "");
    return partner ? `${description}, ${partner}` : description;
  }

  const accountName = (id: string | null) => accounts.find((account) => account.id === id)?.name ?? "outra conta";

  /** The account that a bill was planned for, when it is not this one. */
  function plannedElsewhere({ account_id }: Transaction) {
    if (!account_id || account_id === accountId) return "";
    return ` · prevista em ${accounts.find(({ id }) => id === account_id)?.name ?? "outra conta"}`;
  }

  const linked = linkedBankAccounts.length > 0;
  const sourceBusy = loadingAccount || loadingOpenFinance || parsing || saving;
  const fromOpenFinance = parsed?.format === "Open Finance";
  const hasRows = Boolean(parsed && recommendations.length > 0);
  const fileNote = parsed ? leftOutOfStatement(parsed) : "";
  const visibleError = error && error !== OPEN_FINANCE_EMPTY_MESSAGE ? error : "";
  const shownSettings = pendingSettings ?? automationSettings;
  const automationLocked = !canManageRules || automationRunning;

  // What the button is about to do, in the same words the metrics and the badges use.
  const outcome = [
    summary.match > 0 && plural(summary.match, "lançamento vinculado", "lançamentos vinculados"),
    summary.settle > 0 && `baixa em ${plural(summary.settle, "conta em aberto", "contas em aberto")}`,
    summary.create > 0 && plural(summary.create, "lançamento criado", "lançamentos criados"),
    summary.move > 0 && plural(summary.move, "transferência registrada", "transferências registradas"),
    categoryOnlyUpdates.length > 0 &&
      plural(categoryOnlyUpdates.length, "categoria atualizada", "categorias atualizadas"),
  ].filter((item): item is string => Boolean(item));
  const leftOut = [
    summary.review > 0 && `${summary.review.toLocaleString("pt-BR")} para revisar`,
    summary.skip > 0 && plural(summary.skip, "ignorada", "ignoradas"),
  ].filter((item): item is string => Boolean(item));

  const header = (
    <PageHeader
      title="Conciliação bancária"
      actions={
        !loading && (
          <div className="reconciliation-header-actions">
            <button
              type="button"
              className="ghost reconciliation-rules-button"
              onClick={openRulesManager}
            >
              <InterfaceIcon name="rules" />
              Regras
              {categorizationRules.length > 0 && (
                <span className="segmented-count">{categorizationRules.length}</span>
              )}
            </button>
            <button
              type="button"
              className="ghost"
              onClick={() => {
                setShowHelp(!showHelp);
                if (!showHelp) goToForm();
              }}
              aria-expanded={showHelp}
              aria-controls={showHelp ? "reconciliation-help" : undefined}
            >
              <InterfaceIcon name="help" />
              Como funciona?
            </button>
          </div>
        )
      }
    />
  );

  if (loading) {
    return (
      <>
        {header}
        <section className="panel">
          <LoadingState label="Carregando contas" shape="lines" />
        </section>
      </>
    );
  }

  if (visibleError && accounts.length === 0) {
    return (
      <>
        {header}
        <section className="panel">
          <LoadErrorState
            title="As contas não foram carregadas"
            message={visibleError}
            onRetry={() => setAccountsAttempt((current) => current + 1)}
          />
        </section>
      </>
    );
  }

  const feedback = (
    <>
      {visibleError && <Notice tone="error" onClose={() => setError("")}>{visibleError}</Notice>}
      {success && <Notice tone="success">{success}</Notice>}
    </>
  );

  return (
    <>
      {header}

      {showHelp && (
        <section
          className="panel reconciliation-help"
          id="reconciliation-help"
          aria-label="Como funciona a conciliação"
        >
          <ol>
            <li>
              <strong>Conta ou caixa</strong>
              <span>Escolha a conta que será conferida com o banco.</span>
            </li>
            <li>
              <strong>Origem dos dados</strong>
              <span>Receba as movimentações por Open Finance ou importe o extrato em arquivo.</span>
            </li>
            <li>
              <strong>Carregar movimentações</strong>
              <span>
                Cada linha é comparada, por valor, data e descrição, com os lançamentos da conta e com o que
                ainda está em aberto.
              </span>
            </li>
            <li>
              <strong>Analisar e conciliar</strong>
              <span>
                Confirme as sugestões e crie o que falta. Uma conta em aberto recebe a baixa no dia em que o
                dinheiro passou no banco. Se o valor for diferente, a linha oferece a conta e você diz o que é a
                diferença. Duplicidades, transferências entre contas próprias e casos ambíguos esperam a sua
                revisão.
              </span>
            </li>
          </ol>
        </section>
      )}

      {recordsError && (
        <Notice
          tone="error"
          action={
            <button type="button" className="ghost" onClick={() => setRecordsAttempt((current) => current + 1)}>
              Tentar novamente
            </button>
          }
        >
          {recordsError}
        </Notice>
      )}

      {rulesError && hasRows && (
        <Notice
          tone="warning"
          action={
            <button type="button" className="ghost" onClick={() => void loadCategorizationData()}>
              Tentar novamente
            </button>
          }
        >
          Não foi possível ler as categorias e as regras. As linhas podem ficar sem categoria.
        </Notice>
      )}

      {schemaReady === false && (
        <Notice tone="warning" title="A conciliação ainda não foi ativada no servidor">
          Você pode carregar e revisar o extrato, mas ainda não confirmar.
          <details className="disclosure">
            <summary>Detalhe técnico</summary>
            Aplique a migration <code>20261028_012_bank_reconciliation.sql</code> no Supabase.
          </details>
        </Notice>
      )}

      <section
        className="panel reconciliation-premium-setup"
        aria-label="Preparar conciliação"
        onClickCapture={() => setFeedbackInBar(false)}
        onChangeCapture={() => setFeedbackInBar(false)}
      >
        <div className="reconciliation-account-column">
          <div className="reconciliation-step">
            <b aria-hidden="true">1</b>
            <strong id="reconciliation-account-label">Conta ou caixa</strong>
          </div>

          <div className="input-group reconciliation-account-select">
            <span className="reconciliation-account-icon" aria-hidden="true">
              <InterfaceIcon name="bank" />
            </span>
            <select
              ref={accountRef}
              value={accountId}
              onChange={(event) => setAccountId(event.target.value)}
              disabled={saving}
              aria-labelledby="reconciliation-account-label"
            >
              <option value="">Selecione uma conta</option>
              {accounts.map((account) => (
                <option key={account.id} value={account.id}>
                  {account.name}{account.active ? "" : " · inativa"}
                </option>
              ))}
            </select>
          </div>

          <div
            role="status"
            aria-atomic="true"
            aria-busy={loadingAccount}
            className={
              linked && !loadingAccount && accountId
                ? "reconciliation-link-state connected"
                : "reconciliation-link-state"
            }
          >
            <span aria-hidden="true">
              <StatusIcon kind={linked && !loadingAccount && accountId ? "check" : "info"} />
            </span>
            <div>
              <strong>
                {!accountId
                  ? "Selecione uma conta"
                  : loadingAccount
                    ? "Verificando vínculo com Open Finance"
                    : linked
                      ? "Conta vinculada ao Open Finance"
                      : "Conta sem vínculo com Open Finance"}
              </strong>
              <small>
                {!accountId
                  ? "As origens disponíveis dependem da conta."
                  : loadingAccount
                    ? "Consultando as contas bancárias vinculadas."
                    : linked
                      ? plural(linkedBankAccounts.length, "conta bancária conectada", "contas bancárias conectadas")
                      : "Para receber as movimentações sozinhas, vincule a conta em Conexões bancárias."}
              </small>
            </div>
          </div>
        </div>

        <div className="reconciliation-source-column">
          <div className="reconciliation-step">
            <b aria-hidden="true">2</b>
            <strong id="reconciliation-source-label">Origem dos dados</strong>
          </div>

          <fieldset
            className="reconciliation-source-tabs"
            aria-labelledby="reconciliation-source-label"
          >
            <label className={"reconciliation-source-option" + (activeSource === "open-finance" ? " active" : "")}>
              <span className="source-tab-icon" aria-hidden="true">
                <InterfaceIcon name="link" />
              </span>
              <span>
                <strong id="reconciliation-open-finance-label">Open Finance</strong>
                <small id="reconciliation-open-finance-description">
                  {!accountId
                    ? "Selecione uma conta para verificar o vínculo"
                    : loadingAccount
                      ? "Verificando vínculo bancário"
                      : linked
                        ? "Movimentações enviadas pelo banco"
                        : "Sem conta vinculada"}
                </small>
              </span>
              <input type="radio" name="reconciliation-source" value="open-finance"
                checked={activeSource === "open-finance"}
                aria-labelledby="reconciliation-open-finance-label"
                aria-describedby="reconciliation-open-finance-description"
                onClick={() => { if (activeSource === "open-finance") void loadOpenFinanceFeed(); }}
                onChange={() => { if (activeSource !== "open-finance") void loadOpenFinanceFeed(); }}
                onKeyDown={(event) => {
                  // A checked radio has no native Space activation; retain the existing refresh action.
                  if (event.key === " " && activeSource === "open-finance") {
                    event.preventDefault();
                    void loadOpenFinanceFeed();
                  }
                }}
                disabled={!accountId || !linked || sourceBusy} />
            </label>

            <label className={"reconciliation-source-option file" + (activeSource === "file" ? " active" : "")}>
              <span className="source-tab-icon" aria-hidden="true">
                <InterfaceIcon name="upload" />
              </span>
              <span>
                <strong id="reconciliation-file-label">{activeSource === "file" ? "Trocar extrato" : "Importar arquivo"}</strong>
                <small id="reconciliation-file-description">
                  {accountId ? "CSV, TXT, Excel, ODS, OFX ou QFX" : "Selecione uma conta para importar o extrato"}
                </small>
              </span>
              <input type="radio" name="reconciliation-source" value="file"
                checked={activeSource === "file"}
                aria-labelledby="reconciliation-file-label" aria-describedby="reconciliation-file-description"
                onClick={() => { if (activeSource === "file") fileInputRef.current?.click(); }}
                onChange={() => { if (activeSource !== "file") fileInputRef.current?.click(); }}
                onKeyDown={(event) => {
                  if (event.key === " " && activeSource === "file") {
                    event.preventDefault();
                    fileInputRef.current?.click();
                  }
                }}
                disabled={!accountId || loadingAccount || parsing || saving} />
            </label>
          </fieldset>

          <input
            ref={fileInputRef}
            hidden
            type="file"
            accept=".csv,.txt,.tsv,.xlsx,.xls,.xlsm,.xlsb,.ods,.ofx,.qfx"
            onChange={handleFile}
            disabled={!accountId || loadingAccount || parsing || saving}
          />
        </div>

        <div className={"reconciliation-source-detail " + activeSource} aria-busy={loadingOpenFinance}>
          <div className="reconciliation-step">
            <b aria-hidden="true">3</b>
            <strong>Carregar movimentações</strong>
            <span>
              <span className="source-detail-icon" aria-hidden="true">
                <InterfaceIcon name={activeSource === "open-finance" ? "sync" : "document"} />
              </span>
              {activeSource === "open-finance"
                ? parsed
                  ? `Open Finance · ${plural(parsed.rows.length, "movimentação carregada", "movimentações carregadas")}`
                  : `Leia o que o banco enviou para ${plural(linkedBankAccounts.length, "conta vinculada", "contas vinculadas")}.`
                : activeSource === "file"
                  ? parsed
                    ? `${fileName || "Extrato selecionado"} · ${plural(parsed.rows.length, "movimentação lida", "movimentações lidas")}`
                    : fileName || "Extrato selecionado"
                  : accountId
                    ? "Escolha o extrato exportado no site do banco."
                    : "Selecione uma conta para continuar."}
            </span>
          </div>
          {activeSource === "open-finance" ? (
            <button
              type="button"
              className={parsed ? "ghost" : "primary"}
              onClick={() => void loadOpenFinanceFeed()}
              disabled={loadingAccount || loadingOpenFinance || saving}
              aria-busy={loadingOpenFinance}
            >
              {loadingOpenFinance ? "Atualizando…" : "Atualizar dados"}
            </button>
          ) : accountId ? (
            <button
              type="button"
              className={parsed ? "ghost" : "primary"}
              onClick={() => fileInputRef.current?.click()}
              disabled={loadingAccount || parsing || saving}
              aria-busy={parsing}
            >
              {parsing ? "Lendo extrato…" : parsed ? "Trocar arquivo" : "Escolher arquivo"}
            </button>
          ) : null}
        </div>
      </section>

      {!(feedbackInBar && hasRows) && feedback}

      <p className="visually-hidden" role="status" aria-atomic="true">
        {parsed
          ? loadingOpenFinance
            ? "Carregando movimentações do Open Finance."
            : parsing
              ? "Lendo o extrato selecionado."
              : `${plural(parsed.rows.length, "movimentação carregada", "movimentações carregadas")} de ${parsed.format}. ${fileNote}`
          : ""}
      </p>

      {parsed && hasRows && (
        <>
          <MetricStrip label="Resumo da conciliação">
            <Metric label="Movimentações lidas" value={summary.total.toLocaleString("pt-BR")} note={parsed.format} />
            <Metric label="Já conciliadas" value={summary.already.toLocaleString("pt-BR")} note={percent(reconciledPercent)} />
            <Metric label="A vincular" value={(summary.match + summary.settle + summary.move).toLocaleString("pt-BR")} note={[summary.settle > 0 && `${summary.settle.toLocaleString("pt-BR")} com baixa`, summary.move > 0 && plural(summary.move, "transferência", "transferências")].filter(Boolean).join(" · ") || percent(matchPercent)} />
            <Metric label="A criar no Valora" value={summary.create.toLocaleString("pt-BR")} note={percent(createPercent)} />
            <Metric
              label="Para revisar"
              value={summary.review.toLocaleString("pt-BR")}
              tone={summary.review > 0 ? "warning" : "neutral"}
              note={summary.review > 0 ? "Esperam a sua decisão" : undefined}
            />
          </MetricStrip>
          {fileNote && <PageNote>{fileNote}</PageNote>}
          {/* With something of the file already there, another account would get it again. */}
          {sentFile !== parsed && !loadingAccount && !recordsError && summary.already + summary.match === 0 && (
            <StatementBankNotice
              bank={parsed.bank}
              accountId={accountId}
              accounts={accounts}
              onChoose={(to) => {
                carried.current = { to, file: parsed, name: fileName };
                setAccountId(to);
                accountRef.current?.focus();
              }}
              disabled={parsing || saving}
            />
          )}
          {parsed.sideless > 0 && (
            <Notice tone="warning" title="Confira o que entrou e o que saiu">{sidelessStatement(parsed.sideless)}</Notice>
          )}

          {anyInvesting && !loadingAccount && (
            <InvestmentField
              key={accountId}
              companyId={activeCompany?.id ?? ""}
              accountName={accountName(accountId)}
              accounts={otherAccounts}
              value={investAccountId}
              onChange={(to) => setInvestedBy((current) => ({ ...current, [accountId]: { to, file: parsed } }))}
              lines={investing.length}
              written={investing.filter(({ invests }) => invests === "written").length}
              early={investedEarly}
              since={parsed.rows.map(({ date }) => date).sort()[0]}
              least={leastBefore(investing.map(({ row }) => row).filter(({ id }) => !choices[id]))}
              onCreated={({ id, name }) => setAccounts((current) => [...current, { id, name, kind: "other", active: true }])}
              disabled={saving || !canManage}
            />
          )}

          <section className="panel table-panel">
            <header className="panel-header">
              <div className="reconciliation-step">
                <b aria-hidden="true">4</b>
                <h2>Analisar e conciliar</h2>
                <span>Defina a categoria e o que fazer com cada linha; depois confirme.</span>
              </div>
              {fromOpenFinance && (
                <div className="panel-header-aside">
                  <button
                    type="button"
                    className="ghost automation-button"
                    onClick={() => setShowAutomation((current) => !current)}
                    aria-expanded={showAutomation}
                    aria-controls={showAutomation ? "reconciliation-automation" : undefined}
                  >
                    <InterfaceIcon name="shield" />
                    Automação segura
                    <Badge
                      tone={
                        automationRunning
                          ? "info"
                          : automationSettings.safe_auto_reconcile_enabled
                            ? "success"
                            : "neutral"
                      }
                    >
                      {automationRunning
                        ? "Executando"
                        : automationSettings.safe_auto_reconcile_enabled
                          ? "Ativa"
                          : "Desativada"}
                    </Badge>
                    <InterfaceIcon name="chevron-down" />
                  </button>
                </div>
              )}
            </header>

            {fromOpenFinance && showAutomation && (
              <div
                className="automation-body"
                id="reconciliation-automation"
                aria-busy={pendingSettings !== null}
                onClickCapture={() => setFeedbackInBar(false)}
              >
                <p>
                  Concilia sozinha só o que tem alta confiança. Duplicidades, transferências e casos
                  ambíguos ficam para a sua revisão.
                </p>
                <dl className="automation-facts">
                  <div><dt>Conciliadas sozinhas</dt><dd>{automaticCompletedCount}</dd></div>
                  <div><dt>Prontas para automação</dt><dd>{autoEligibleRecommendations.length}</dd></div>
                  <div><dt>Exceções</dt><dd>{exceptionCount}</dd></div>
                  <div><dt>Possíveis duplicidades</dt><dd>{duplicateCount}</dd></div>
                  <div><dt>Possíveis transferências</dt><dd>{transferCount}</dd></div>
                </dl>

                <div className="row-list">
                  <div className="setting-row">
                    <label className="setting-main">
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        checked={shownSettings.safe_auto_reconcile_enabled}
                        onChange={(event) =>
                          void updateAutomationSettings({
                            safe_auto_reconcile_enabled: event.target.checked,
                          })
                        }
                        disabled={automationLocked}
                      />
                      <span>
                        <strong>Conciliar automaticamente</strong>
                        <small>Só com um lançamento já existente, e a partir da confiança escolhida.</small>
                      </span>
                    </label>
                    <div className="setting-fields">
                      <label>
                        Confiança mínima
                        <select
                          className="compact-field"
                          value={shownSettings.minimum_auto_score}
                          onChange={(event) =>
                            void updateAutomationSettings({
                              minimum_auto_score: Number(event.target.value),
                            })
                          }
                          disabled={automationLocked}
                        >
                          <option value={90}>90%</option>
                          <option value={92}>92%</option>
                          <option value={95}>95%</option>
                          <option value={98}>98%</option>
                        </select>
                      </label>
                    </div>
                  </div>

                  <div className="setting-row">
                    <label className="setting-main">
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        checked={shownSettings.detect_duplicates}
                        onChange={(event) =>
                          void updateAutomationSettings({
                            detect_duplicates: event.target.checked,
                          })
                        }
                        disabled={automationLocked}
                      />
                      <span>
                        <strong>Detectar duplicidades</strong>
                        <small>Separa para revisão o que parece já ter sido conciliado.</small>
                      </span>
                    </label>
                  </div>

                  <div className="setting-row">
                    <label className="setting-main">
                      <input
                        type="checkbox"
                        role="switch"
                        className="switch"
                        checked={shownSettings.detect_transfers}
                        onChange={(event) =>
                          void updateAutomationSettings({
                            detect_transfers: event.target.checked,
                          })
                        }
                        disabled={automationLocked}
                      />
                      <span>
                        <strong>Detectar transferências</strong>
                        <small>Separa para revisão o que saiu de uma conta própria e entrou em outra.</small>
                      </span>
                    </label>
                  </div>
                </div>

                {!canManageRules && (
                  <p className="form-hint">Somente líderes e administradores alteram a automação.</p>
                )}
              </div>
            )}

            <div className="toolbar" role="group" aria-label="Filtros de movimentações">
              <div className="toolbar-group">
                <div className="input-group search-field">
                  <InterfaceIcon name="search" />
                  <input
                    type="search"
                    value={search}
                    onChange={(event) => setSearch(event.target.value)}
                    placeholder="Buscar movimentação"
                    aria-label="Buscar por descrição, valor, data ou referência"
                  />
                </div>
                <Segmented
                  label="Tipo"
                  value={typeFilter}
                  options={[
                    { value: "all", label: "Todos" },
                    { value: "income", label: "Receitas" },
                    { value: "expense", label: "Despesas" },
                  ]}
                  onChange={setTypeFilter}
                />
              </div>

              <div className="toolbar-group">
                <select
                  aria-label="Filtrar por período"
                  value={periodFilter}
                  onChange={(event) =>
                    setPeriodFilter(event.target.value as "all" | "30" | "60" | "90")
                  }
                >
                  <option value="all">Todo o período</option>
                  <option value="30">Últimos 30 dias</option>
                  <option value="60">Últimos 60 dias</option>
                  <option value="90">Últimos 90 dias</option>
                </select>
                {fromOpenFinance && (
                  <button
                    type="button"
                    className="chip"
                    onClick={() => setExceptionsOnly((current) => !current)}
                    aria-pressed={exceptionsOnly}
                  >
                    Só exceções
                    {exceptionCount > 0 && <span className="segmented-count">{exceptionCount}</span>}
                  </button>
                )}
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setShowMoreFilters((current) => !current)}
                  aria-expanded={showMoreFilters}
                >
                  {showMoreFilters ? "Menos filtros" : "Mais filtros"}
                  {!showMoreFilters && situationFilter !== "all" && (
                    <span className="segmented-count">1</span>
                  )}
                </button>
              </div>

              {filteredRecommendations.length !== recommendations.length && (
                <p className="reconciliation-filtered" role="status">
                  Mostrando {filteredRecommendations.length.toLocaleString("pt-BR")} de{" "}
                  {plural(recommendations.length, "movimentação", "movimentações")}.{" "}
                  <button type="button" className="link-button" onClick={clearFilters}>Limpar filtros</button>
                </p>
              )}

              {showMoreFilters && (
                <div className="toolbar-group reconciliation-situations">
                  <span aria-hidden="true">Situação</span>
                  <Segmented
                    label="Situação"
                    value={situationFilter}
                    options={[
                      { value: "all", label: "Todas" },
                      { value: "done", label: "Conciliadas", count: summary.already },
                      { value: "match", label: "A vincular", count: summary.match + summary.settle + summary.move },
                      { value: "new", label: "A criar", count: summary.create },
                      { value: "review", label: "Revisar", count: summary.review },
                      { value: "skip", label: "Ignoradas", count: summary.skip },
                    ]}
                    onChange={setSituationFilter}
                  />
                </div>
              )}
            </div>

            <div className="reconciliation-list">
            {filteredRecommendations.length === 0 ? (
              <EmptyState
                title="Nenhuma movimentação com estes filtros"
                action={
                  <button type="button" className="ghost" onClick={clearFilters}>
                    Limpar filtros
                  </button>
                }
              >
                Ajuste a busca, o período ou a situação para ver outros resultados.
              </EmptyState>
            ) : (
              <div className="table-scroll table-scroll--sticky">
                <table className="reconciliation-table">
                  <thead>
                    <tr>
                      <th>Data</th>
                      <th>Movimentação</th>
                      <th className="num">Valor</th>
                      <th>Categoria</th>
                      <th>O que fazer</th>
                      <th>Situação</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredRecommendations.map((recommendation) => {
                      const row = recommendation.row;
                      const choice = effectiveChoices[row.id];
                      const selectedCandidate = recommendation.candidates.find(
                        (candidate) => candidate.transaction.id === choice,
                      );
                      const billToSettle = selectedCandidate?.transaction.status === "pending" ? selectedCandidate.transaction : null;
                      const extra = billToSettle ? difference(row, billToSettle) : 0;
                      const analysis = automationAnalysis[row.id];
                      const reconciliationRecord =
                        reconciliationByReference.get(recommendation.reference);
                      const automaticDone =
                        recommendation.alreadyReconciled &&
                        reconciliationRecord?.reconciliation_mode === "automatic";
                      const situation: Situation =
                        automaticDone
                          ? "automatic"
                          : recommendation.alreadyReconciled || choice === "__done__"
                            ? "done"
                            : isTransfer(choice)
                              ? "moved"
                            : (analysis?.transferRisk || (recommendation.invests && !recommendation.alreadyPaid)) && !analysis?.duplicateRisk && choice === "__review__"
                              ? "transfer"
                              : analysis?.duplicateRisk
                                ? "duplicate"
                                : choice === "__skip__"
                                  ? "skip"
                                  : choice === "__review__"
                                    ? "review"
                                    : choice === "__new__"
                                      ? "new"
                                      : billToSettle
                                        ? "settle"
                                        : "match";
                      const selectedCategoryId =
                        effectiveCategoryChoices[row.id] ?? "";
                      const categorySuggestion =
                        categorySuggestions[row.id] ?? null;
                      const categoryOptions = categoriesFor(recommendation);
                      const entryElsewhere = recommendation.alreadyReconciled && !entryOf(recommendation);
                      const noCategory = hasNoCategory(recommendation);
                      const safeRulePattern =
                        rulePatternFromDescription(row.description);
                      const suggested =
                        categorySuggestion &&
                        selectedCategoryId === categorySuggestion.categoryId
                          ? categorySuggestion
                          : null;
                      const canCreateRule =
                        canManageRules &&
                        categoryOptions.some(({ id, active }) => id === selectedCategoryId && active !== false) &&
                        categorySuggestion?.source !== "rule" &&
                        safeRulePattern;
                      const { alreadyPaid } = recommendation;
                      const opposite = recommendation.opposites.find(({ likely }) => likely)?.entry;
                      const otherSide = otherSideOf(recommendation, choice);
                      const own = ownSides.get(row.id);
                      const investedHere = investedAt.get(row.id) ?? "";
                      const known = knownFor(recommendation);
                      const mayMove = offersTransfer(recommendation);
                      const hasBill = recommendation.defaultChoice !== "__new__" && recommendation.candidates.some(({ transaction }) => transaction.status === "pending");
                      const [wentTo, asTransfer] = [row.type === "income" ? "voltou de" : "foi para", investedHere ? `escolha “Transferência ${row.type === "income" ? "de" : "para"} ${accountName(investedHere)}”` : "diga acima da lista em qual conta ele fica e escolha “Transferência”"];
                      const ifTransfer = recommendation.invests && opposite ? `Se for o mesmo dinheiro, escolha “Transferência com ${opposite.description}”. Se não, ` : mayMove ? "Se foi transferência entre suas contas, escolha “Transferência”. Se não, " : "Confira e ";
                      const otherwise = recommendation.invests ? asTransfer : known ? `escolha “Vincular a ${nameOf(known)}”` : recommendation.ofCard ? "veja a fatura em Cartões antes de criar um lançamento" : hasBill ? "escolha a baixa da conta em aberto" : "crie um lançamento novo";
                      const sameThere = recommendation.opposites.find(({ entry }) => entry.account_id === otherSide?.accountId)?.entry;
                      const openBill = recommendation.candidates.find(
                        ({ transaction: { id, status, amount } }) =>
                          status === "pending" && !selectedTransactionIds.has(id) && Math.abs(row.amount / Number(amount) - 1) <= CLOSE_AMOUNT,
                      )?.transaction;
                      const thereAlready = recommendation.opposites.find(({ entry }) => entry.account_id === investedHere)?.entry;
                      const stuckIn = (account = "") => recommendation.stuck?.find(({ account_id }) => account_id === account);
                      // It is never a side of a transfer, and with the transfer the money would be there twice.
                      const aboutStuck = (account?: string) => {
                        const entry = stuckIn(account);
                        return entry ? ` “${entry.description}” já está em ${accountName(entry.account_id)} em ${formatDate(transactionDate(entry))}, com este valor, e não pode virar transferência. Se for o mesmo dinheiro, exclua aquele em Lançamentos antes de fazer a transferência, para ele não ficar lá duas vezes.` : "";
                      };
                      const hint =
                        choice === "__review__" && choices[row.id] === "__changed__" && !alreadyPaid && !interrupted[recommendation.reference]
                          ? "A conta escolhida mudou em outro lugar. Confira como ela está e escolha de novo."
                        : choice === "__review__" && isTransfer(choices[row.id])
                          ? "O que você escolheu para a transferência mudou em outro lugar. Confira e escolha de novo."
                        : choice === "__review__"
                          ? analysis?.duplicateRisk
                            ? "Existe uma conciliação muito parecida. Revise para evitar duplicidade."
                            : interrupted[recommendation.reference]
                              ? "A baixa desta linha foi interrompida. Confira em Lançamentos se o pagamento já está lá antes de criar outro."
                            : recommendation.credit && !alreadyPaid
                              ? recommendation.creditDone
                                ? recommendation.credit === "added"
                                  ? "O cartão de crédito pôs este valor na conta para um pagamento que já foi conciliado. Se a compra também está na fatura do cartão, o gasto conta duas vezes: confira em Lançamentos."
                                  : "Foi pago com o limite do cartão de crédito, e o valor que o cartão pôs na conta já foi conciliado. Se ele entrou como receita, crie este lançamento também, para o saldo ficar igual ao do banco. Se não, escolha “Ignorar movimentação”."
                              : `${recommendation.credit === "added" ? "O cartão de crédito pôs este valor na conta: não é uma receita." : "Foi pago com o limite do cartão de crédito, que pôs este valor na conta no mesmo dia."} O gasto entra pela fatura do cartão. Escolha “Ignorar movimentação” ${recommendation.credit === "added" ? "aqui e no pagamento feito com ele" : "nas duas linhas"}: um lançamento novo contaria o gasto duas vezes.`
                            : recommendation.ofCard && !alreadyPaid
                              ? `Parece o pagamento da fatura de um cartão. Se as compras dela estão em Cartões, pague a fatura lá e escolha “Ignorar movimentação” aqui: um lançamento novo contaria o gasto duas vezes. Se não estão, ${openBill ? "escolha a baixa ou " : ""}crie o lançamento.`
                            : analysis?.transferRisk
                            ? opposite
                              ? `“${opposite.description}” ${row.type === "income" ? "saiu de" : "entrou em"} ${accountName(opposite.account_id)} em ${formatDate(transactionDate(opposite))}, com este valor. ${ifTransfer}${otherwise}.`
                              : `Há uma movimentação oposta de mesmo valor em outra conta própria. ${ifTransfer}${otherwise}.`
                            : recommendation.invests
                              ? alreadyPaid?.transfer_id
                                ? `“${alreadyPaid.description}” já é uma transferência desta conta, em ${formatDate(transactionDate(alreadyPaid))}, com este valor. Se for a mesma, escolha “Vincular a”. Se não for, ${asTransfer}.${aboutStuck(investedHere)}`
                                : alreadyPaid && difference(row, alreadyPaid)
                                ? `“${alreadyPaid.description}” já está nesta conta em ${formatDate(transactionDate(alreadyPaid))}, por ${money.format(Number(alreadyPaid.amount))}. Se for o mesmo dinheiro, desfaça a baixa em Lançamentos e volte aqui para registrar com o valor do banco. Se não for, ${asTransfer}.${aboutStuck(investedHere)}`
                                : alreadyPaid && known && !known.movable
                                ? `“${alreadyPaid.description}” já está nesta conta em ${formatDate(transactionDate(alreadyPaid))}, com este valor, e não pode virar transferência. Se for o mesmo dinheiro, escolha “Vincular a”. Se não for, ${asTransfer}.${aboutStuck(investedHere)}`
                                : alreadyPaid && known
                                ? `“${alreadyPaid.description}” já está nesta conta em ${formatDate(transactionDate(alreadyPaid))}, com este valor. Se for o mesmo dinheiro, ${asTransfer}: ela usa esse lançamento.${aboutStuck(investedHere)}`
                                : alreadyPaid
                                ? `“${alreadyPaid.description}” já está nesta conta em ${formatDate(transactionDate(alreadyPaid))}. Se for esta linha, escolha “Vincular a”. Se o dinheiro ${wentTo} uma aplicação sua, ${asTransfer}, e aquele lançamento fica como está.${aboutStuck(investedHere)}`
                                : recommendation.invests === "waits"
                                ? `Há conta em aberto parecida. Escolha a baixa ou, se o dinheiro ${wentTo} uma aplicação sua, ${asTransfer}. Com a transferência, a conta continua em aberto.${aboutStuck(investedHere)}`
                                : stuckIn(investedHere)
                                  ? aboutStuck(investedHere).trim()
                                : thereAlready
                                  ? `“${thereAlready.description}” já está em ${accountName(thereAlready.account_id)} em ${formatDate(transactionDate(thereAlready))}, com este valor. Se for o mesmo dinheiro, escolha “Transferência com ${thereAlready.description}”.`
                                  : investedHere
                                    ? "Confira e escolha o que fazer com esta linha."
                                    : `${row.type === "income" ? "Tira dinheiro de" : "Guarda dinheiro em"} uma aplicação. Diga acima da lista em qual conta ele fica.`
                              : alreadyPaid && !difference(row, alreadyPaid)
                                ? `“${alreadyPaid.description}” já está ${row.type === "income" ? "recebido" : "pago"} em ${formatDate(transactionDate(alreadyPaid))}, com este valor. Se for o mesmo, escolha “Vincular a”. Se não for, ${recommendation.credit ? "escolha “Ignorar movimentação”: foi o limite do cartão que pagou, e a compra está na fatura dele" : recommendation.ofCard ? "veja a fatura em Cartões antes de criar outro" : `${openBill ? "escolha a baixa ou " : ""}crie um lançamento novo`}${mayMove && !alreadyPaid.movable ? " ou, se o dinheiro foi entre suas contas, escolha “Transferência”" : ""}.`
                              : alreadyPaid
                                ? `“${alreadyPaid.description}” já está ${row.type === "income" ? "recebido" : "pago"} em ${formatDate(transactionDate(alreadyPaid))}, por ${money.format(Number(alreadyPaid.amount))}. Se for o mesmo, desfaça a baixa em Lançamentos e volte aqui para registrar com o valor do banco.${recommendation.credit ? " Se não for, escolha “Ignorar movimentação”: foi o limite do cartão que pagou, e a compra está na fatura dele." : ""}`
                              : recommendation.candidates.some(({ transaction }) => transaction.status === "pending" && !difference(row, transaction))
                                ? recommendation.candidates.some(({ transaction, likely }) => likely && difference(row, transaction))
                                  ? "Há conta em aberto com este valor, e outra com este nome e outro valor. Escolha a baixa certa ou crie um lançamento novo."
                                  : "Há conta em aberto com este valor. Escolha a baixa ou crie um lançamento novo."
                                : "Há conta em aberto parecida, com outro valor. Escolha a baixa ou crie um lançamento novo."
                          : otherSide
                            ? known && !own && !selectedTransactionIds.has(known.id)
                              ? `“${nameOf(known)}” já está nesta conta em ${formatDate(transactionDate(known))}, com este valor. Se for o mesmo, escolha “Vincular a”, para ele não ficar repetido.`
                            : own
                              ? `Usa “${nameOf(own)}”, que já está nesta conta em ${formatDate(transactionDate(own))}, ${otherSide.entry ? `e “${otherSide.entry.description}”, de ${accountName(otherSide.accountId)}` : `e cria ${row.type === "income" ? "a saída" : "a entrada"} em ${accountName(otherSide.accountId)}`}. ${!otherSide.entry && sameThere ? `Lá já está “${sameThere.description}”, com este valor: se for a mesma, escolha esse lançamento.` : "Não conta como receita nem despesa."} Se não for o mesmo, crie um lançamento novo e junte depois em Lançamentos.${otherSide.entry ? "" : aboutStuck(otherSide.accountId)}`
                            : otherSide.entry
                              ? "Junta os dois lançamentos numa transferência. Não conta como receita nem despesa."
                              : sameThere
                                ? `“${sameThere.description}” já está em ${accountName(otherSide.accountId)} com este valor, em ${formatDate(transactionDate(sameThere))}. Se for a mesma, escolha esse lançamento, para ele não ficar repetido.`
                                : stuckIn(otherSide.accountId)
                                ? aboutStuck(otherSide.accountId).trim()
                                : recommendation.invests === "goes" && otherSide.accountId === investedHere
                                ? investedHere === investAccountId ? "" : `Por este texto, o dinheiro fica em ${accountName(investedHere)}. Se não for isso, escolha outra conta.`
                                : `Cria também ${row.type === "income" ? "a saída" : "a entrada"} em ${accountName(otherSide.accountId)}. Não conta como receita nem despesa.`
                          : selectedCandidate
                            ? billToSettle
                              ? `“${billToSettle.description}”${extra ? `, de ${money.format(Number(billToSettle.amount))}` : ""}, vencimento ${formatDate(billToSettle.due_date)}. A baixa fica em ${formatDate(row.date)}${extra > 0 ? `, com ${money.format(extra / 100)} de juros ou multa` : ""}.${extra < 0 ? ` Faltam ${money.format(-extra / 100)}.` : ""}`
                              : recommendation.invests === "written" && choice === recommendation.defaultChoice
                              ? `Está como uma ${row.type === "income" ? "receita" : "despesa"}. Se o dinheiro ${wentTo} uma aplicação sua, ${asTransfer}.${aboutStuck(investedHere)}`
                              : recommendation.confidence === "strong"
                              ? "Sugestão forte por valor, data e descrição."
                              : recommendation.confidence === "possible"
                                ? "Sugestão automática. Revise antes de confirmar."
                                : "Correspondência escolhida manualmente."
                            : choice === "__new__" && openBill
                              ? `“${openBill.description}”, de ${money.format(Number(openBill.amount))}, está em aberto, com vencimento ${formatDate(openBill.due_date)}. Se for esta conta, escolha a baixa.`
                              : "";

                      return (
                        <tr
                          key={row.id}
                          className={
                            recommendation.alreadyReconciled || choice === "__skip__"
                              ? "is-muted"
                              : undefined
                          }
                        >
                          <td className="num-date">{formatDate(row.date)}</td>
                          <td className="cell-movement">
                            <strong>{row.description}</strong>
                            {row.sourceId && (
                              <span className="cell-subtitle" title={row.sourceId}>
                                {fromOpenFinance
                                  ? `Ref. ${row.sourceId.split(":").pop()?.slice(-8)}`
                                  : `FITID ${row.sourceId}`}
                              </span>
                            )}
                          </td>
                          <td className="amount num-date">
                            {flowMoney(row.type, row.amount)}
                            <span className="cell-subtitle"><Flow type={row.type} /></span>
                          </td>
                          <td className="cell-category">
                            {entryElsewhere ? (
                              <span className="cell-muted" title="O lançamento desta linha não está mais entre os pagos desta conta.">
                                Veja em Lançamentos
                              </span>
                            ) : noCategory ? (
                              <span className="cell-muted">Transferência não tem categoria</span>
                            ) : (
                              <select
                                aria-label={`Categoria de ${row.description}`}
                                value={selectedCategoryId}
                                onChange={(event) =>
                                  setCategoryChoices((current) => ({
                                    ...current,
                                    [row.id]: event.target.value,
                                  }))
                                }
                                disabled={saving || !canManage}
                              >
                                <option value="">Sem categoria</option>
                                {categoryOptions.map((category) => (
                                  <option key={category.id} value={category.id}>
                                    {category.name}{category.active === false ? " · inativa" : ""}
                                  </option>
                                ))}
                              </select>
                            )}
                            {!entryElsewhere && !noCategory && (suggested || canCreateRule) && (
                              <span className="cell-subtitle">
                                {suggested && (
                                  <span title={suggested.source === "rule" ? undefined : suggested.reason}>
                                    {suggested.source === "rule"
                                      ? suggested.reason
                                      : suggested.confidence === "strong"
                                        ? `Pelo histórico · ${suggested.score}%`
                                        : `Sugestão · ${suggested.score}%`}
                                  </span>
                                )}
                                {canCreateRule && (
                                  <button
                                    type="button"
                                    className="link-button"
                                    onClick={() => createRuleFromRow(recommendation)}
                                    disabled={saving}
                                  >
                                    Criar regra
                                  </button>
                                )}
                              </span>
                            )}
                          </td>
                          <td className="cell-decision">
                            {recommendation.alreadyReconciled ? (
                              <span className="cell-muted">
                                {automaticDone
                                  ? `Feita pela automação segura${reconciliationRecord?.automation_score ? ` · ${reconciliationRecord.automation_score}%` : ""}`
                                  : "Nada a fazer"}
                              </span>
                            ) : (
                              <>
                                <select
                                  aria-label={`O que fazer com ${row.description}`}
                                  value={choice}
                                  onChange={(event) => {
                                    const next = event.target.value;
                                    setChoices((current) => ({ ...current, [row.id]: next }));
                                    setDecided((current) => new Set(current).add(row.id));
                                  }}
                                  disabled={saving || !canManage}
                                >
                                  {(analysis?.duplicateRisk ||
                                    analysis?.transferRisk ||
                                    choice === "__review__" ||
                                    recommendation.defaultChoice === "__review__") && (
                                    <option value="__review__">
                                      Revisar antes de conciliar
                                    </option>
                                  )}
                                  <option value="__new__">Criar novo lançamento</option>
                                  {recommendation.candidates.map((candidate) => (
                                    <option
                                      key={candidate.transaction.id}
                                      value={candidate.transaction.id}
                                    >
                                      {candidate.transaction.status === "pending"
                                        ? `Dar baixa em ${nameOf(candidate.transaction)}${difference(row, candidate.transaction) ? `, de ${money.format(Number(candidate.transaction.amount))}` : ""} · vencimento ${formatDate(candidate.transaction.due_date)}${plannedElsewhere(candidate.transaction)}`
                                        : `Vincular a ${nameOf(candidate.transaction)}${candidate.transaction.transfer_id ? " (transferência)" : ""} · ${formatDate(transactionDate(candidate.transaction))} · ${money.format(Number(candidate.transaction.amount))}`}
                                    </option>
                                  ))}
                                  {mayMove && (
                                    <optgroup label="Transferência entre contas">
                                      {recommendation.opposites.map(({ entry }) => (
                                        <option key={entry.id} value={TO_ENTRY + entry.id}>
                                          Transferência com {entry.description}, {accountName(entry.account_id)} · {formatDate(transactionDate(entry))}
                                        </option>
                                      ))}
                                      {otherAccounts.map(({ id, name }) => (
                                        <option key={id} value={TO_ACCOUNT + id}>
                                          Transferência {row.type === "income" ? "de" : "para"} {name}
                                        </option>
                                      ))}
                                    </optgroup>
                                  )}
                                  <option value="__skip__">Ignorar movimentação</option>
                                </select>
                                {billToSettle && extra < 0 && (
                                  <select
                                    className="rest-decision"
                                    aria-label={`Os ${money.format(-extra / 100)} que faltam para ${billToSettle.description} em ${row.description}`}
                                    value={rests[restKey(row, billToSettle)] ?? "open"}
                                    onChange={(event) => {
                                      const rest = event.target.value as Rest;
                                      setRests((current) => ({ ...current, [restKey(row, billToSettle)]: rest }));
                                    }}
                                    disabled={saving || !canManage}
                                  >
                                    <option value="open">Continua em aberto</option>
                                    <option value="discount">Foi desconto</option>
                                  </select>
                                )}
                                {hint && <span className="cell-subtitle">{hint}</span>}
                              </>
                            )}
                          </td>
                          <td>
                            <Badge tone={situations[situation].tone}>{situations[situation].label}</Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="save-bar reconciliation-confirm">
              {feedbackInBar && feedback}
              {hasTransactionConflict && (
                <Notice tone="error" title="O mesmo lançamento foi escolhido em mais de uma linha">
                  Escolha lançamentos diferentes para poder confirmar. Se são partes da mesma conta, ignore uma das
                  linhas por enquanto, confirme e depois volte a ela.
                </Notice>
              )}
              <div className="form-actions">
                <p className="form-note" role="status">
                  {recordsError ||
                    (outcome.length > 0
                      ? `Ao confirmar: ${listOf(outcome)}.`
                      : "Nada para confirmar agora.")}
                  {!recordsError && leftOut.length > 0 && ` Ficam de fora: ${listOf(leftOut)}.`}
                </p>
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    setFeedbackInBar(true);
                    void confirmReconciliation();
                  }}
                  aria-busy={saving}
                  disabled={
                    saving ||
                    !canManage ||
                    schemaReady !== true ||
                    hasTransactionConflict ||
                    totalActionCount === 0
                  }
                >
                  {saving
                    ? "Salvando…"
                    : totalActionCount === 0
                      ? summary.review > 0
                        ? `${plural(summary.review, "item", "itens")} para revisar`
                        : "Tudo conciliado"
                      : reconciliationActionCount === 0
                        ? `Salvar ${plural(categoryOnlyUpdates.length, "categoria", "categorias")}`
                        : categoryOnlyUpdates.length > 0
                          ? `Confirmar ${plural(totalActionCount, "alteração", "alterações")}`
                          : `Confirmar ${plural(reconciliationActionCount, "item", "itens")}`}
                </button>
              </div>
            </div>
            </div>
          </section>
        </>
      )}

      <CategorizationRulesDialog
        open={showRules}
        categories={categories}
        rules={categorizationRules}
        readError={rulesError ?? ""}
        onRetry={() => void loadCategorizationData()}
        canManage={canManageRules}
        initialDraft={ruleDraft}
        onClose={() => {
          setShowRules(false);
          setRuleDraft(null);
        }}
        onChanged={(change) => {
          setCategorizationRules(change);
          return loadCategorizationData();
        }}
        onNotice={setError}
      />

      {(!parsed || parsed.rows.length === 0) && (
        <section
          // When the steps above already say it, and hold the button, this is only for who hears the page.
          className={(guidanceRepeats ? "visually-hidden" : "panel") + " reconciliation-premium-empty"}
          role="status"
          aria-atomic="true"
          data-state={guidance.state}
        >
          <span aria-hidden="true">
            {guidance.state === "error" ? (
              <StatusIcon kind="attention" />
            ) : (
              <InterfaceIcon name={guidanceIcons[guidance.state] ?? "reconcile"} />
            )}
          </span>
          <div>
            <strong>{guidance.title}</strong>
            <p>{guidance.description}</p>
          </div>
        </section>
      )}
    </>
  );
}
