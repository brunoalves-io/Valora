// TSX · RecurrencesPage.tsx · rules that create the next 90 days of entries · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync, useRecurringSync } from "./RecurringSyncGate";
import {
  Badge,
  EmptyState,
  Flow,
  flowMoney,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  plural,
  Segmented,
} from "./ui";
import { useCompany } from "../contexts/CompanyContext";
import { localDate, writtenDate } from "../lib/dates";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";

type RuleType = "income" | "expense";
type Frequency = "weekly" | "monthly" | "yearly";

type RecurringRule = {
  id: string;
  type: RuleType;
  description: string;
  amount: number | string;
  frequency: Frequency;
  interval_count: number;
  start_date: string;
  end_date: string | null;
  next_due_date: string;
  account_id: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  partner_id: string | null;
  active: boolean;
  updated_at: string;
};

type Named = { id: string; name: string; active: boolean };
type Category = Named & { type: RuleType | "both" };
type Partner = Named & { kind: "customer" | "supplier" | "both" };
/** What the four fields of the classification offer. */
type Lists = { accounts: Named[]; categories: Category[]; costCenters: Named[]; partners: Partner[] };
/** The alert the database keeps while it refuses the entries of a recurrence: why, and how to repair it. */
type StoppedAlert = { source_id: string; message: string };

const RULE_COLUMNS =
  "id, type, description, amount, frequency, interval_count, start_date, end_date, next_due_date, account_id, category_id, cost_center_id, partner_id, active, updated_at";

const frequencyLabels: Record<Frequency, string> = {
  weekly: "Semanal",
  monthly: "Mensal",
  yearly: "Anual",
};

const frequencyUnits: Record<Frequency, [one: string, many: string]> = {
  weekly: ["semana", "semanas"],
  monthly: ["mês", "meses"],
  yearly: ["ano", "anos"],
};

/** The database refuses a recurrence older than this. It is what a year typed with two digits becomes: 26 is the year 26. */
const FIRST_START = "2000-01-01";

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (!clean) return 0;
  if (clean.includes(",")) return Number(clean.replace(/\./g, "").replace(",", "."));
  return Number(clean);
}

/** "100" and "100,00" are the same amount, "02" is 2, and a space at the end changes nothing. */
function differs(field: string, one: string, other: string) {
  const isNumber = field === "amount" || field === "interval_count";
  return isNumber ? parseMoney(one) !== parseMoney(other) : one.trim() !== other.trim();
}

/**
 * One field of the classification. It offers the active ones and the saved one, even deactivated since then. What it shows
 * is what is saved: nothing when the chosen one can no longer be there, and then `note` says why.
 */
function choice<T extends Named>(
  name: string,
  items: T[],
  chosenId: string,
  savedId: string | null | undefined,
  refusal: (item: T) => string = () => "",
) {
  const options = items.filter((item) => (item.active || item.id === savedId) && !refusal(item));
  const id = options.some((option) => option.id === chosenId) ? chosenId : "";
  const chosen = items.find((item) => item.id === chosenId);
  const reason = chosen
    ? refusal(chosen) || `O cadastro “${chosen.name}” foi desativado`
    : "O cadastro escolhido foi excluído";
  return { options, id, note: chosenId && !id && `${reason}. Ao salvar, a recorrência fica sem ${name}.` };
}

/** The four fields of the classification, as the form shows them. */
function classification(form: ReturnType<typeof formOf>, saved: RecurringRule | null, lists: Lists) {
  const income = form.type === "income";
  return {
    account: choice("conta", lists.accounts, form.account_id, saved?.account_id),
    category: choice("categoria", lists.categories, form.category_id, saved?.category_id, ({ name, type }) =>
      type === form.type || type === "both" ? "" : `“${name}” não aceita ${income ? "receitas" : "despesas"}`,
    ),
    costCenter: choice("centro de custo", lists.costCenters, form.cost_center_id, saved?.cost_center_id),
    partner: choice(
      income ? "cliente" : "fornecedor",
      lists.partners,
      form.partner_id,
      saved?.partner_id,
      ({ name, kind }) =>
        kind === (income ? "customer" : "supplier") || kind === "both"
          ? ""
          : `“${name}” consta só como ${income ? "fornecedor" : "cliente"}`,
    ),
  };
}

/** Every entry up to the end date exists: the database keeps it inactive until that date moves, or it begins again. */
function ended(rule: RecurringRule) {
  return Boolean(rule.end_date && rule.next_due_date > rule.end_date);
}

/** As the list shows them. One that is paused goes to its place at once, not under the next click. */
function inListOrder(rules: RecurringRule[]) {
  return rules
    // An older version of the app shortens the end date and leaves the recurrence active.
    .map((rule) => (ended(rule) ? { ...rule, active: false } : rule))
    .sort(
      (a, b) =>
        Number(b.active) - Number(a.active) ||
        a.next_due_date.localeCompare(b.next_due_date) ||
        a.id.localeCompare(b.id),
    );
}

/** What the form shows of a recurrence. */
function formOf(rule: RecurringRule) {
  return {
    type: rule.type,
    description: rule.description,
    amount: String(rule.amount).replace(".", ","),
    frequency: rule.frequency,
    interval_count: String(rule.interval_count),
    start_date: rule.start_date,
    end_date: rule.end_date ?? "",
    account_id: rule.account_id ?? "",
    category_id: rule.category_id ?? "",
    cost_center_id: rule.cost_center_id ?? "",
    partner_id: rule.partner_id ?? "",
  };
}

export function RecurrencesPage() {
  const { activeCompany } = useCompany();
  const syncRecurrences = useRecurringSync();
  const [rules, setRules] = useState<RecurringRule[]>([]);
  const [lists, setLists] = useState<Lists>({ accounts: [], categories: [], costCenters: [], partners: [] });
  // As they were when the form was last shown: a new reading is compared with what it was showing.
  const [shownLists, setShownLists] = useState(lists);
  const [stoppedAlerts, setStoppedAlerts] = useState<StoppedAlert[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  // The recurrence of the open form, as the list shows it: what differs from it was changed here.
  const [editing, setEditing] = useState<RecurringRule | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<RecurringRule | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState("");
  // It changed elsewhere under the open form. Said until it is saved, whatever else is done or said meanwhile.
  const [changed, setChanged] = useState(false);
  const [form, setForm] = useState({
    type: "expense" as RuleType,
    description: "",
    amount: "",
    frequency: "monthly" as Frequency,
    interval_count: "1",
    start_date: localDate(),
    end_date: "",
    account_id: "",
    category_id: "",
    cost_center_id: "",
    partner_id: "",
  });

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ quiet = false } = {}) {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }
    const readNamed = <T extends Named>(table: string, columns: string) =>
      readRows<T>((from, to) =>
        client
          .from(table)
          .select<string, T>(columns, { count: "exact" })
          .eq("company_id", companyId)
          .order("name")
          .order("id")
          .range(from, to),
      );

    const [ruleResult, accountResult, categoryResult, costCenterResult, partnerResult, stoppedResult] =
      await Promise.all([
        // To the end, as the lists below: the form takes what is not in them as deleted.
        readRows<RecurringRule>((from, to) =>
          client
            .from("recurring_rules")
            .select(RULE_COLUMNS, { count: "exact" })
            .eq("company_id", companyId)
            .order("active", { ascending: false })
            .order("next_due_date")
            .order("id")
            .range(from, to),
        ),
        readNamed<Named>("financial_accounts", "id, name, active"),
        readNamed<Category>("categories", "id, name, type, active"),
        readNamed<Named>("cost_centers", "id, name, active"),
        readNamed<Partner>("business_partners", "id, name, kind, active"),
        supabase
          .from("alerts")
          .select("source_id, message")
          .eq("company_id", activeCompany.id)
          .eq("kind", "recurrence_stopped")
          .eq("active", true),
      ]);
    if (read !== latestRead.current) return;

    const firstError =
      ruleResult.error ||
      accountResult.error ||
      categoryResult.error ||
      costCenterResult.error ||
      partnerResult.error ||
      stoppedResult.error;

    loaded.current = !firstError;
    if (firstError) {
      setError((current) => current || firstError.message);
    } else {
      setRules(inListOrder(ruleResult.data));
      setLists({
        accounts: accountResult.data,
        categories: categoryResult.data,
        costCenters: costCenterResult.data,
        partners: partnerResult.data,
      });
      setStoppedAlerts((stoppedResult.data ?? []) as StoppedAlert[]);
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  // The list was read again under the open form: what was not changed here follows it.
  const listed = rules.find((rule) => rule.id === editing?.id);
  if (editing && listed && listed !== editing) {
    const before: Record<string, string> = formOf(editing);
    const now: Record<string, string> = formOf(listed);
    const { account, category, costCenter, partner } = classification(form, editing, shownLists);
    const shown: Record<string, string> = {
      ...form,
      account_id: account.id,
      category_id: category.id,
      cost_center_id: costCenter.id,
      partner_id: partner.id,
    };
    const news = Object.entries(form).filter(([name]) => differs(name, now[name], before[name]));
    const untouched = news.filter(([name, value]) => !differs(name, value, before[name]));
    if (news.some(([name]) => differs(name, now[name], shown[name]))) setChanged(true);
    setForm({ ...form, ...Object.fromEntries(untouched.map(([name]) => [name, now[name]])) });
    setEditing(listed);
  }
  if (shownLists !== lists) setShownLists(lists);
  const deleted = Boolean(editing && !listed);

  // One that is up to date keeps its older start: the database only looks at the next entry.
  const firstStart =
    editing && editing.start_date < FIRST_START && editing.next_due_date >= FIRST_START
      ? editing.start_date
      : FIRST_START;
  const links = classification(form, editing, lists);

  const intervalCount = Number(form.interval_count);
  const endDate = form.end_date || null;
  // Another start, or another way to repeat: it begins again there, and that is its next entry.
  const restarts =
    !editing ||
    form.start_date !== editing.start_date ||
    form.frequency !== editing.frequency ||
    intervalCount !== editing.interval_count;
  const nextDueDate = restarts ? form.start_date : editing.next_due_date;
  const over = Boolean(endDate && nextDueDate > endDate);
  const comesBack = Boolean(editing && ended(editing) && !over);

  const categoryNames = useMemo(
    () => new Map(lists.categories.map((item) => [item.id, item.name])),
    [lists],
  );
  const costCenterNames = useMemo(
    () => new Map(lists.costCenters.map((item) => [item.id, item.name])),
    [lists],
  );
  const partnerNames = useMemo(
    () => new Map(lists.partners.map((item) => [item.id, item.name])),
    [lists],
  );
  const stopReasons = useMemo(
    () => new Map(stoppedAlerts.map((alert) => [alert.source_id, alert.message])),
    [stoppedAlerts],
  );
  // An older version of the app pauses or deletes one without turning its alert off.
  const stopped = rules.filter((rule) => rule.active && stopReasons.has(rule.id));

  const summary = useMemo(() => {
    const activeRules = rules.filter((rule) => rule.active);
    const monthlyExpense = activeRules
      .filter(
        (rule) =>
          rule.type === "expense" &&
          rule.frequency === "monthly" &&
          rule.interval_count === 1,
      )
      .reduce((sum, rule) => sum + Number(rule.amount), 0);
    const monthlyIncome = activeRules
      .filter(
        (rule) =>
          rule.type === "income" &&
          rule.frequency === "monthly" &&
          rule.interval_count === 1,
      )
      .reduce((sum, rule) => sum + Number(rule.amount), 0);

    return {
      active: activeRules.length,
      monthlyIncome,
      monthlyExpense,
    };
  }, [rules]);

  function resetForm() {
    setForm({
      type: "expense",
      description: "",
      amount: "",
      frequency: "monthly",
      interval_count: "1",
      start_date: localDate(),
      end_date: "",
      account_id: "",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setEditing(null);
    setShowForm(false);
    setError("");
  }

  function openNewRule() {
    setEditing(null);
    setForm({
      type: "expense",
      description: "",
      amount: "",
      frequency: "monthly",
      interval_count: "1",
      start_date: localDate(),
      end_date: "",
      account_id: "",
      category_id: "",
      cost_center_id: "",
      partner_id: "",
    });
    setError("");
    setChanged(false);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function editRule(rule: RecurringRule) {
    setEditing(rule);
    setForm(formOf(rule));
    setError("");
    setChanged(false);
    setShowForm(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  /** Puts in the list what the database saved. A reading already on its way has the values from before. */
  function showSaved(saved: RecurringRule) {
    latestRead.current += 1;
    setRules((current) => inListOrder(current.map((rule) => (rule.id === saved.id ? saved : rule))));
  }

  async function syncForecast() {
    setSyncing(true);
    const updated = await syncRecurrences();
    setSyncing(false);
    // After an update the list is already being read again.
    if (!updated) await load({ quiet: loaded.current });
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    const amount = parseMoney(form.amount);

    if (!Number.isFinite(amount) || amount <= 0) {
      setError("Informe um valor válido.");
      return;
    }
    if (!Number.isInteger(intervalCount) || intervalCount < 1 || intervalCount > 24) {
      setError("O intervalo deve estar entre 1 e 24.");
      return;
    }
    if (form.end_date && form.end_date < form.start_date) {
      setError("A data final não pode ser anterior ao início.");
      return;
    }

    setSaving(true);
    setError("");
    setChanged(false);
    const refuse = (message: string) => {
      setError(message);
      setSaving(false);
    };

    if (editing && restarts) {
      const { data: created, error: createdError } = await supabase
        .from("transactions")
        .select("recurrence_date")
        .eq("company_id", activeCompany.id)
        .eq("recurring_rule_id", editing.id)
        .order("recurrence_date", { ascending: false })
        .limit(1)
        .retry(false); // offline, it says so at once
      const lastCreated: string = created?.[0]?.recurrence_date ?? "";

      if (createdError) return refuse("Não foi possível atualizar esta recorrência.");
      // From before the entries it already created, it would repeat them.
      if (form.start_date <= lastCreated) {
        return refuse(
          `Esta recorrência já criou lançamentos até ${writtenDate(lastCreated)}. Em Início, escolha a data do próximo, depois desse dia.`,
        );
      }
    }

    const payload = {
      type: form.type,
      description: form.description.trim(),
      amount,
      frequency: form.frequency,
      interval_count: intervalCount,
      start_date: form.start_date,
      end_date: endDate,
      next_due_date: nextDueDate,
      // A new end date ends the recurrence, or brings back one that had ended. One only paused stays paused.
      active: comesBack || (!over && (!editing || editing.active)),
      account_id: links.account.id || null,
      category_id: links.category.id || null,
      cost_center_id: links.costCenter.id || null,
      partner_id: links.partner.id || null,
    };

    const { data: saved, error: mutationError } = editing
      ? await supabase
          .from("recurring_rules")
          .update({ ...payload, updated_at: new Date().toISOString() })
          // Only while it is as the list shows it: what another computer changed since then is not undone.
          .match({ id: editing.id, company_id: activeCompany.id, updated_at: editing.updated_at })
          .select(RULE_COLUMNS)
      : await supabase.from("recurring_rules").insert({ company_id: activeCompany.id, ...payload });

    if (mutationError) {
      refuse(editing ? "Não foi possível atualizar esta recorrência." : mutationError.message);
      // It may be saved all the same, with only the answer lost, or name something that is no longer there.
      void load({ quiet: true });
      return;
    }
    if (editing && !saved?.length) {
      // Shows it as it is now, and keeps what was typed.
      await load({ quiet: true });
      setChanged(true);
      setSaving(false);
      return;
    }

    if (saved) showSaved(saved[0] as RecurringRule);
    setSaving(false);
    resetForm();
    await syncForecast();
  }

  function requestDeleteRule(rule: RecurringRule) {
    if (deletingId) return;
    setPendingDelete(rule);
  }

  async function confirmDeleteRule() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const rule = pendingDelete;
    setDeletingId(rule.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("recurring_rules")
      .delete()
      .eq("id", rule.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "esta recorrência"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setDeletingId(null);
    setPendingDelete(null);
    if (editing?.id === rule.id) resetForm();
    latestRead.current += 1;
    setRules((current) => current.filter((item) => item.id !== rule.id));
    await syncForecast();
  }

  async function toggleRule(rule: RecurringRule) {
    if (!supabase) return;

    setError("");
    const { data: saved, error: updateError } = await supabase
      .from("recurring_rules")
      .update({ active: !rule.active, updated_at: new Date().toISOString() })
      .eq("id", rule.id)
      .select(RULE_COLUMNS);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    if (saved.length) showSaved(saved[0] as RecurringRule);
    await syncForecast();
  }

  const loadFailed = Boolean(error) && !loading && !showForm && rules.length === 0;
  // Pausing or deleting this one waits for the answer, which is said in its form.
  const savingId = saving ? editing?.id : undefined;

  return (
    <>
      <PageHeader
        title="Recorrências"
        description="Transforme despesas e receitas repetitivas em previsões automáticas."
        actions={
          <>
            <button
              type="button"
              className="ghost write-action"
              onClick={() => {
                setError("");
                void syncForecast();
              }}
              disabled={syncing}
              aria-busy={syncing || undefined}
              title="Gera os lançamentos previstos para os próximos 90 dias"
            >
              {!syncing && <InterfaceIcon name="sync" />}
              {syncing ? "Atualizando..." : "Atualizar 90 dias"}
            </button>
            <button
              type="button"
              className={showForm ? "ghost write-action" : "primary"}
              onClick={() => {
                if (showForm) resetForm();
                else openNewRule();
              }}
              disabled={saving}
            >
              {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova recorrência</>}
            </button>
          </>
        }
      />

      {!loading && !loadFailed && (
        <MetricStrip label="Resumo das recorrências">
          <Metric
            label="Recorrências ativas"
            value={summary.active}
            tone={stopped.length > 0 ? "warning" : "neutral"}
            note={stopped.length > 0 ? `${stopped.length} sem gerar lançamentos` : "Regras em execução"}
          />
          <Metric
            label="Receitas mensais fixas"
            value={money.format(summary.monthlyIncome)}
            note="Regras que se repetem todo mês"
          />
          <Metric
            label="Despesas mensais fixas"
            value={money.format(summary.monthlyExpense)}
            note="Regras que se repetem todo mês"
          />
        </MetricStrip>
      )}

      {stopped.length > 0 && (
        <Notice
          tone="warning"
          title={plural(
            stopped.length,
            "recorrência não está gerando lançamentos",
            "recorrências não estão gerando lançamentos",
          )}
        >
          <ul>
            {stopped.map((rule) => (
              <li key={rule.id}>
                <strong>{rule.description}</strong>: {stopReasons.get(rule.id)}
              </li>
            ))}
          </ul>
        </Notice>
      )}

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editing ? "Editar recorrência" : "Nova recorrência"}</h2>
              <p>
                {editing
                  ? "As alterações valem para as próximas previsões; lançamentos já gerados são preservados."
                  : "Os próximos 90 dias serão gerados automaticamente no financeiro."}
              </p>
            </div>
            <div className="form-grid">
              <div className="field col-4">
                <span className="field-label">Tipo</span>
                <Segmented
                  label="Tipo"
                  value={form.type}
                  options={[
                    { value: "expense", label: <Flow type="expense" /> },
                    { value: "income", label: <Flow type="income" /> },
                  ]}
                  onChange={(type) => setForm({ ...form, type })}
                />
              </div>
              <label className="col-5">
                Descrição
                <input
                  value={form.description}
                  onChange={(event) => setForm({ ...form, description: event.target.value })}
                  placeholder={form.type === "expense" ? "Ex.: Aluguel" : "Ex.: Mensalidade do cliente"}
                  required
                />
              </label>
              <label className="col-3">
                Valor
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    value={form.amount}
                    onChange={(event) => setForm({ ...form, amount: event.target.value })}
                    inputMode="decimal"
                    placeholder="0,00"
                    required
                  />
                </span>
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Repetição</h3>
              <p>De quanto em quanto tempo o lançamento nasce. Sem término, a regra continua até ser pausada.</p>
            </div>
            <div className="form-grid">
              <label className="col-3">
                Frequência
                <select
                  value={form.frequency}
                  onChange={(event) =>
                    setForm({ ...form, frequency: event.target.value as Frequency })
                  }
                >
                  <option value="weekly">Semanal</option>
                  <option value="monthly">Mensal</option>
                  <option value="yearly">Anual</option>
                </select>
              </label>
              <label className="col-3">
                A cada
                <span className="input-group">
                  <input
                    type="number"
                    min="1"
                    max="24"
                    value={form.interval_count}
                    onChange={(event) =>
                      setForm({ ...form, interval_count: event.target.value })
                    }
                  />
                  <span>{frequencyUnits[form.frequency][Number(form.interval_count) === 1 ? 0 : 1]}</span>
                </span>
              </label>
              <label className="col-3">
                Início
                <DateInput
                  min={firstStart}
                  value={form.start_date}
                  onChange={(event) => setForm({ ...form, start_date: event.target.value })}
                  required
                />
              </label>
              <label className="col-3">
                Término (opcional)
                <DateInput
                  min={form.start_date}
                  value={form.end_date}
                  onChange={(event) => setForm({ ...form, end_date: event.target.value })}
                />
                {comesBack && !restarts && (
                  <small>
                    Volta a criar lançamentos a partir de {writtenDate(nextDueDate)}. Para começar depois, mude o Início.
                  </small>
                )}
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Classificação</h3>
              <p>Opcional. Cada lançamento gerado já nasce com estes dados.</p>
            </div>
            <div className="form-grid">
              <label className="col-6">
                Conta / caixa
                <select
                  value={links.account.id}
                  onChange={(event) => setForm({ ...form, account_id: event.target.value })}
                >
                  <option value="">Definir na baixa</option>
                  {links.account.options.map((account) => (
                    <option key={account.id} value={account.id}>
                      {account.name}{account.active ? "" : " · inativa"}
                    </option>
                  ))}
                </select>
                {links.account.note && <small>{links.account.note}</small>}
              </label>
              <label className="col-6">
                Categoria
                <select
                  value={links.category.id}
                  onChange={(event) => setForm({ ...form, category_id: event.target.value })}
                >
                  <option value="">Sem categoria</option>
                  {links.category.options.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}{category.active ? "" : " · inativa"}
                    </option>
                  ))}
                </select>
                {links.category.note && <small>{links.category.note}</small>}
              </label>
              <label className="col-6">
                Centro de custo
                <select
                  value={links.costCenter.id}
                  onChange={(event) => setForm({ ...form, cost_center_id: event.target.value })}
                >
                  <option value="">Sem centro de custo</option>
                  {links.costCenter.options.map((center) => (
                    <option key={center.id} value={center.id}>
                      {center.name}{center.active ? "" : " · inativo"}
                    </option>
                  ))}
                </select>
                {links.costCenter.note && <small>{links.costCenter.note}</small>}
              </label>
              <label className="col-6">
                {form.type === "income" ? "Cliente" : "Fornecedor"}
                <select
                  value={links.partner.id}
                  onChange={(event) => setForm({ ...form, partner_id: event.target.value })}
                >
                  <option value="">Sem vínculo</option>
                  {links.partner.options.map((partner) => (
                    <option key={partner.id} value={partner.id}>
                      {partner.name}{partner.active ? "" : " · inativo"}
                    </option>
                  ))}
                </select>
                {links.partner.note && <small>{links.partner.note}</small>}
              </label>
            </div>
          </div>

          {(deleted || changed) && (
            <Notice tone="error">
              {deleted
                ? "Esta recorrência foi excluída."
                : "Esta recorrência acabou de mudar. Confira os dados antes de salvar."}
            </Notice>
          )}
          {error && <Notice tone="error">{error}</Notice>}

          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetForm} disabled={saving}>
              Cancelar
            </button>
            <button className="primary" disabled={saving || deleted} aria-busy={saving || undefined}>
              {saving
                ? "Salvando..."
                : editing
                  ? "Salvar alterações"
                  : "Salvar recorrência"}
            </button>
          </div>
        </form>
      )}

      {!showForm && !loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando recorrências" />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar as recorrências" message={error} onRetry={() => void load()} />
        ) : rules.length === 0 ? (
          <EmptyState
            icon="repeat"
            title="Nenhuma recorrência ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewRule}>
                Cadastrar primeira recorrência
              </button>
            )}
          >
            Aluguel, assinaturas e mensalidades: cadastre uma vez e o Valora prevê os próximos 90 dias por você.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Descrição</th>
                  <th>Tipo</th>
                  <th>Próximo lançamento</th>
                  <th>Classificação</th>
                  <th>Situação</th>
                  <th className="num">Valor</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id} className={rule.active ? undefined : "is-muted"}>
                    <td>
                      <strong>{rule.description}</strong>
                      {rule.partner_id && (
                        <small className="cell-subtitle">
                          {partnerNames.get(rule.partner_id) ?? "Parceiro removido"}
                        </small>
                      )}
                    </td>
                    <td><Flow type={rule.type} /></td>
                    <td className="num-date">
                      {ended(rule) ? "—" : writtenDate(rule.next_due_date)}
                      <small className="cell-subtitle">
                        {rule.interval_count > 1
                          ? `A cada ${rule.interval_count} ${frequencyUnits[rule.frequency][1]}`
                          : frequencyLabels[rule.frequency]}
                        {rule.end_date && `, até ${writtenDate(rule.end_date)}`}
                      </small>
                    </td>
                    <td className="cell-muted">
                      {rule.category_id ? categoryNames.get(rule.category_id) ?? "—" : "—"}
                      {rule.cost_center_id && (
                        <small className="cell-subtitle">
                          {costCenterNames.get(rule.cost_center_id) ?? "Centro removido"}
                        </small>
                      )}
                    </td>
                    <td>
                      {stopped.includes(rule) ? (
                        <Badge tone="warning">Com erro</Badge>
                      ) : (
                        <Badge tone={rule.active ? "success" : "neutral"}>
                          {rule.active ? "Ativa" : ended(rule) ? "Encerrada" : "Pausada"}
                        </Badge>
                      )}
                    </td>
                    <td className={"amount " + rule.type}>
                      {flowMoney(rule.type, Number(rule.amount))}
                    </td>
                    <td>
                      <div
                        className="record-actions"
                        onClickCapture={(event) => {
                          // The second half of a double click: the first one already moved the row, or changed the button.
                          if (event.detail > 1) event.stopPropagation();
                        }}
                      >
                        <button type="button" className="table-action" onClick={() => editRule(rule)} disabled={saving}>
                          Editar
                        </button>
                        {(rule.active || !ended(rule)) && (
                          <button
                            type="button"
                            className="table-action"
                            onClick={() => void toggleRule(rule)}
                            disabled={savingId === rule.id}
                          >
                            {rule.active ? "Pausar" : "Reativar"}
                          </button>
                        )}
                        <button
                          type="button"
                          className="table-action danger"
                          onClick={() => requestDeleteRule(rule)}
                          disabled={deletingId === rule.id || savingId === rule.id}
                        >
                          {deletingId === rule.id ? "Excluindo..." : "Excluir"}
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir recorrência?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.description}”.` : ""}
        warning="Os lançamentos já gerados serão preservados. Apenas as próximas gerações automáticas deixarão de existir."
        confirmLabel="Excluir recorrência"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteRule()}
      />
    </>
  );
}
