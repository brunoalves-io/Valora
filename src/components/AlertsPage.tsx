// TSX · AlertsPage.tsx · what needs attention, and the rules that watch for it · React
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { writtenDate } from "../lib/dates";
import { parseMoney } from "../lib/money";
import { supabase } from "../lib/supabase";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { StatusIcon } from "./StatusIcon";
import {
  EmptyState,
  LoadErrorState,
  LoadingState,
  money,
  NO_ACCESS,
  Notice,
  PageHeader,
  PanelHeader,
  RowActions,
  SAVED_UNREAD,
  Segmented,
  goToForm,
} from "./ui";
import { afterPress } from "./ui/afterPress";
import { dropSecondClick } from "./ui/dropSecondClick";

type AlertSeverity = "info" | "warning" | "critical";
type AlertTarget =
  | "payables"
  | "receivables"
  | "cards"
  | "reports"
  | "planning"
  | "recurrences"
  | "customers"
  | "suppliers";

type AlertItem = {
  id: string;
  kind: string;
  severity: AlertSeverity;
  title: string;
  message: string;
  source_type: string | null;
  source_id: string | null;
  target_page: AlertTarget | null;
  reference_date: string | null;
  amount: number | string | null;
  created_at: string;
  updated_at: string;
  is_read: boolean;
  is_dismissed: boolean;
};

type RuleKind =
  | "expense_due"
  | "income_due"
  | "expense_overdue"
  | "income_overdue"
  | "card_statement_due"
  | "cash_projection";

type AutomationRule = {
  id: string;
  kind: RuleKind;
  enabled: boolean;
  days_before: number;
  horizon_days: number;
  threshold: number | string;
};

/** What each action leaves in the alert, as in the database. */
const AFTER = {
  read: { is_read: true },
  unread: { is_read: false },
  dismiss: { is_read: true, is_dismissed: true },
  restore: { is_dismissed: false },
};

const ruleMeta: Record<
  RuleKind,
  { title: string; description: string; mode: "days" | "toggle" | "projection" }
> = {
  expense_due: {
    title: "Contas a pagar vencendo",
    description: "Avisa antes do vencimento de despesas pendentes.",
    mode: "days",
  },
  income_due: {
    title: "Contas a receber vencendo",
    description: "Avisa antes do vencimento de receitas pendentes.",
    mode: "days",
  },
  expense_overdue: {
    title: "Contas a pagar atrasadas",
    description: "Sinaliza despesas que já passaram do vencimento.",
    mode: "toggle",
  },
  income_overdue: {
    title: "Contas a receber atrasadas",
    description: "Sinaliza receitas que já passaram do vencimento.",
    mode: "toggle",
  },
  card_statement_due: {
    title: "Faturas de cartão",
    description: "Avisa antes do vencimento e mantém faturas vencidas em destaque.",
    mode: "days",
  },
  cash_projection: {
    title: "Projeção de caixa",
    description: "Avisa quando o saldo projetado ficar abaixo do limite definido.",
    mode: "projection",
  },
};

/** The button says where it goes instead of a generic "open". */
const targetLabels: Record<AlertTarget, string> = {
  payables: "Ver contas a pagar",
  receivables: "Ver contas a receber",
  cards: "Ver cartões",
  reports: "Ver relatórios",
  planning: "Ver planejamento",
  recurrences: "Ver recorrências",
  customers: "Ver clientes",
  suppliers: "Ver fornecedores",
};

const severityLabels: Record<AlertSeverity, string> = {
  info: "Informativo",
  warning: "Atenção",
  critical: "Crítico",
};

/** What is out of an empty list. It cannot say that all is well: an alert may be dismissed, or its rule off. */
function describeEmpty(dismissed: number, rulesOff: number) {
  return (
    [
      dismissed === 1 && "Você dispensou 1 alerta, mas o motivo dele continua.",
      dismissed > 1 && `Você dispensou ${dismissed} alertas, mas o motivo deles continua.`,
      rulesOff === 1 && "1 regra está desligada e não gera alertas.",
      rulesOff > 1 && `${rulesOff} regras estão desligadas e não geram alertas.`,
    ]
      .filter(Boolean)
      .join(" ") ||
    "Quando uma conta estiver para vencer, atrasar ou o caixa projetado cair demais, o aviso aparece aqui."
  );
}

type SaveNumber = () => Promise<boolean>;

/** A number of a rule. It is saved when the person is done with it, not at each key. */
function RuleNumber({ label, value, days, numbers, onSave }: {
  label: string;
  value: number;
  /** The least and the most days that it takes. Without them, it is an amount. */
  days?: [least: number, most: number];
  /** What saves each number of the panel, for the button that applies them. */
  numbers: RefObject<Set<SaveNumber>>;
  /** Answers whether it was saved. */
  onSave: (value: number) => Promise<boolean>;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  /** Why what was typed is not the number of the rule. It stays there, with this note, and the saved one goes on. */
  const [problem, setProblem] = useState("");
  // Coming or going, it moves what is under it.
  const say = (note: string) => afterPress(() => setProblem(note));
  // On its way to the server. Typing the old number again is a change from this one.
  const sending = useRef<number | null>(null);

  /** Answers whether what is typed is saved, or on its way. */
  const save: SaveNumber = async () => {
    if (typed === null) return true;
    const number = !typed.trim()
      ? NaN
      : days
        ? Math.min(days[1], Math.max(days[0], Math.round(Number(typed))))
        : parseMoney(typed);
    if (!Number.isFinite(number)) {
      say(days ? `Digite um número de ${days[0]} a ${days[1]}.` : "Digite um valor, como 1.500,00.");
      return false;
    }
    // Already on its way: it stays there until the answer comes.
    if (number === sending.current) return true;

    say("");
    if (number !== (sending.current ?? value)) {
      sending.current = number;
      const saved = await onSave(number);
      const isLast = sending.current === number;
      if (isLast) sending.current = null;
      // It is sent again when the person leaves the field, or applies the rules.
      if (!saved && isLast) say("Não foi salvo.");
      if (!saved) return false;
    }
    // Now it shows what is saved, unless more was typed meanwhile.
    setTyped((current) => (current === typed ? null : current));
    return true;
  };
  useEffect(() => {
    numbers.current.add(save);
    return () => void numbers.current.delete(save);
  });

  return (
    <label>
      {label}
      <span className="input-group">
        {!days && <span aria-hidden="true">R$</span>}
        <input
          {...(days ? { type: "number", min: days[0], max: days[1] } : { inputMode: "decimal" })}
          value={typed ?? String(value).replace(".", ",")}
          aria-invalid={problem ? true : undefined}
          onChange={(event) => {
            setTyped(event.target.value);
            setProblem("");
          }}
          onBlur={() => void save()}
          onKeyDown={(event) => { if (event.key === "Enter") void save(); }}
        />
        {days && <span>{value === 1 ? "dia" : "dias"}</span>}
      </span>
      {problem && <small role="alert">{problem}</small>}
    </label>
  );
}

export function AlertsPage({
  onNavigate,
  onChanged,
}: {
  onNavigate: (target: AlertTarget) => void;
  onChanged: () => void;
}) {
  const { activeCompany, activeRole } = useCompany();
  const [alerts, setAlerts] = useState<AlertItem[]>([]);
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [filter, setFilter] = useState<"all" | "unread" | AlertSeverity>("all");
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  /** The last change of a rule that was not saved. It is said until that same one is, whatever happens to the others. */
  const [refused, setRefused] = useState<{ change: string; rule: string; message: string } | null>(null);

  const canConfigure = activeRole === "owner" || activeRole === "admin";

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Set while the alerts are to be brought up to date: a read that replaces the one doing it does it instead.
  const outdated = useRef(false);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);
  // An alert was changed here since then: that was saved, even if the list cannot be read again.
  const saved = useRef(false);
  // Changes of the rules on their way to the server. Each one answers why it was refused, or "".
  const savingRules = useRef(new Set<Promise<string>>());
  /** The switches turned and not saved yet: where each one goes, and what the server has. */
  const switching = useRef(new Map<string, { to: boolean; saved: boolean }>());
  // What was saved in them since the last read began: the list that it brings may be of before that.
  const savedRules = useRef(new Map<string, Partial<AutomationRule>>());
  const dismissedChoice = useRef<HTMLInputElement>(null);
  const rulesPanel = useRef<HTMLElement>(null);
  const ruleNumbers = useRef(new Set<SaveNumber>());

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ refresh = true, quiet = false } = {}) {
    if (!supabase || !activeCompany) return;

    const read = ++latestRead.current;
    savedRules.current.clear();
    outdated.current ||= refresh;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    if (outdated.current) {
      const [
        { error: refreshError },
        { error: planningRefreshError },
      ] = await Promise.all([
        supabase.rpc("refresh_company_alerts", {
          p_company_id: activeCompany.id,
        }),
        supabase.rpc("refresh_financial_planning_alerts", {
          p_company_id: activeCompany.id,
        }),
      ]);
      if (read !== latestRead.current) return;
      outdated.current = false;

      if (refreshError || planningRefreshError) {
        loaded.current = false;
        setError(
          (saved.current && SAVED_UNREAD) ||
            refreshError?.message ||
            planningRefreshError?.message ||
            "Não foi possível atualizar os alertas.",
        );
        setLoading(false);
        return;
      }
    }

    const [alertResult, ruleResult] = await Promise.all([
      // The dismissed ones come too: out of the list, they still tell why it is empty.
      supabase.rpc("list_company_alerts", {
        p_company_id: activeCompany.id,
        p_include_dismissed: true,
      }),
      supabase
        .from("automation_rules")
        .select("id, kind, enabled, days_before, horizon_days, threshold")
        .eq("company_id", activeCompany.id)
        .order("kind"),
    ]);
    if (read !== latestRead.current) return;

    if (alertResult.error || ruleResult.error) {
      setError(
        (saved.current && SAVED_UNREAD) ||
          alertResult.error?.message ||
          ruleResult.error?.message ||
          "Não foi possível carregar os alertas.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      saved.current = false;
      setAlerts((alertResult.data ?? []) as AlertItem[]);
      setRules(((ruleResult.data ?? []) as AutomationRule[]).map((rule) => ({
        ...rule,
        ...savedRules.current.get(rule.id),
        // One on its way stays as it was turned.
        ...(switching.current.has(rule.id) && { enabled: switching.current.get(rule.id)!.to }),
      })));
    }

    setLoading(false);
    onChanged();
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const summary = useMemo(
    () => ({
      total: alerts.filter((item) => !item.is_dismissed).length,
      unread: alerts.filter((item) => !item.is_read && !item.is_dismissed).length,
      critical: alerts.filter(
        (item) => item.severity === "critical" && !item.is_dismissed,
      ).length,
      warning: alerts.filter(
        (item) => item.severity === "warning" && !item.is_dismissed,
      ).length,
    }),
    [alerts],
  );

  const listedAlerts = useMemo(
    () => alerts.filter((item) => includeDismissed || !item.is_dismissed),
    [alerts, includeDismissed],
  );
  // Only the alerts whose reason still stands are read, dismissed or not.
  const dismissedCount = alerts.length - summary.total;

  const filteredAlerts = useMemo(() => {
    return listedAlerts.filter((item) => {
      if (filter === "unread") return !item.is_read;
      if (filter === "critical" || filter === "warning" || filter === "info") {
        return item.severity === filter;
      }
      return true;
    });
  }, [listedAlerts, filter]);

  /** Answers whether it was saved. The list shows it at once. */
  async function save(item: AlertItem, action: keyof typeof AFTER) {
    if (!supabase) return false;

    const { error: stateError } = await supabase.rpc("set_alert_state", {
      p_alert_id: item.id,
      p_action: action,
    });

    // Of the last one asked for: of many, some may be saved and the rest refused.
    saved.current = !stateError;
    if (stateError) {
      setError(stateError.message);
      return false;
    }

    setAlerts((current) => current.map((alert) => (alert.id === item.id ? { ...alert, ...AFTER[action] } : alert)));
    return true;
  }

  async function setState(item: AlertItem, action: keyof typeof AFTER) {
    setError("");
    if (await save(item, action)) await load({ refresh: false, quiet: true });
  }

  function openAlert(item: AlertItem) {
    if (!item.target_page) return;
    // Nobody has to wait for it to be marked.
    if (!item.is_read) void setState(item, "read");
    onNavigate(item.target_page);
  }

  /** Sends the numbers that still wait in the rules, typed now or refused before. Answers whether nothing is left to save. */
  async function saveNumbers() {
    const saved = await Promise.all([...ruleNumbers.current].map((save) => save()));
    const refusals = await Promise.all(savingRules.current);
    if (!saved.includes(false) && !refusals.some(Boolean)) return true;
    // What is not a number is not sent, and its note says what to type.
    rulesPanel.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
    return false;
  }

  /** The alerts are calculated with the numbers on the screen, or not at all. */
  async function refreshNow({ closeRules = false } = {}) {
    setRefreshing(true);
    if (await saveNumbers()) {
      if (closeRules) setShowSettings(false);
      setRefused(null);
      setError("");
      await load({ quiet: loaded.current });
    }
    setRefreshing(false);
  }

  async function markAllRead() {
    const unread = alerts.filter((item) => !item.is_read && !item.is_dismissed);
    setError("");

    for (const item of unread) {
      if (!(await save(item, "read"))) break;
    }

    await load({ refresh: false, quiet: true });
  }

  /** Answers whether it was saved. */
  async function updateRule(
    rule: AutomationRule,
    patch: Partial<Pick<AutomationRule, "enabled" | "days_before" | "horizon_days" | "threshold">>,
  ) {
    if (!supabase || !canConfigure) return false;
    const client = supabase;

    // The switch turns with the click, and goes back if that is refused.
    const { enabled } = patch;
    const turn = { to: enabled ?? rule.enabled, saved: switching.current.get(rule.id)?.saved ?? rule.enabled };
    const show = (on: boolean) =>
      setRules((current) => current.map((item) => (item.id === rule.id ? { ...item, enabled: on } : item)));
    if (enabled !== undefined) {
      switching.current.set(rule.id, turn);
      show(enabled);
    }

    // One at a time: of two changes in a row, the last one is the one that stays.
    const request = Promise.all(savingRules.current).then(async () => {
      const { data, error: updateError } = await client
        .from("automation_rules")
        .update({
          ...patch,
          updated_at: new Date().toISOString(),
        })
        .eq("id", rule.id)
        .select("id");
      return updateError ? updateError.message : data.length > 0 ? "" : NO_ACCESS;
    });
    savingRules.current.add(request);
    const message = await request;
    savingRules.current.delete(request);

    const change = `${rule.id} ${Object.keys(patch)}`;
    // Above the button of the rules, it moves that one as it comes and goes.
    afterPress(() =>
      setRefused((current) =>
        message ? { change, rule: ruleMeta[rule.kind].title, message } : current?.change === change ? null : current,
      ),
    );
    if (enabled !== undefined) {
      const last = switching.current.get(rule.id);
      if (last && !message) last.saved = enabled;
      // Turned again meanwhile, it stays as the last click left it.
      if (last === turn) {
        switching.current.delete(rule.id);
        show(message ? turn.saved : enabled);
      }
    }
    if (message) return false;

    savedRules.current.set(rule.id, { ...savedRules.current.get(rule.id), ...patch });
    if (enabled === undefined) {
      setRules((current) =>
        current.map((item) => (item.id === rule.id ? { ...item, ...patch } : item)),
      );
    }
    return true;
  }

  const loadFailed = Boolean(error) && !loading && alerts.length === 0 && rules.length === 0;
  const refusal = refused && (
    <Notice tone="error" title={`A regra “${refused.rule}” não foi salva`} onClose={() => setRefused(null)}>
      {refused.message}
    </Notice>
  );

  return (
    <>
      <PageHeader
        title="Alertas"
        actions={
          <>
            {canConfigure && (
              <button
                type="button"
                className="ghost write-action"
                aria-expanded={showSettings}
                onClick={() => {
                  setShowSettings(!showSettings);
                  if (!showSettings) goToForm();
                }}
              >
                <InterfaceIcon name="rules" />
                {showSettings ? "Fechar regras" : "Configurar regras"}
              </button>
            )}
            <button
              type="button"
              className="ghost write-action"
              onClick={() => void refreshNow()}
              disabled={refreshing}
              aria-busy={refreshing || undefined}
            >
              {!refreshing && <InterfaceIcon name="sync" />}
              {refreshing ? "Atualizando…" : "Atualizar alertas"}
            </button>
          </>
        }
      />

      {showSettings && canConfigure ? (
        <section className="panel" ref={rulesPanel}>
          <PanelHeader
            title="Regras automáticas"
            description="Os ajustes são salvos na hora."
          />
          <div className="row-list">
            {rules.map((rule) => {
              const meta = ruleMeta[rule.kind];
              if (!meta) return null;

              return (
                <div className="setting-row" key={rule.id}>
                  <label className="setting-main">
                    <input
                      type="checkbox"
                      className="switch"
                      checked={rule.enabled}
                      onChange={(event) =>
                        void updateRule(rule, { enabled: event.target.checked })
                      }
                    />
                    <span>
                      <strong>{meta.title}</strong>
                      <small>{meta.description}</small>
                    </span>
                  </label>

                  {meta.mode === "days" && (
                    <div className="setting-fields">
                      <RuleNumber
                        label="Avisar com antecedência de"
                        value={rule.days_before}
                        days={[0, 90]}
                        numbers={ruleNumbers}
                        onSave={(days_before) => updateRule(rule, { days_before })}
                      />
                    </div>
                  )}

                  {meta.mode === "projection" && (
                    <div className="setting-fields">
                      <RuleNumber
                        label="Horizonte"
                        value={rule.horizon_days}
                        days={[1, 365]}
                        numbers={ruleNumbers}
                        onSave={(horizon_days) => updateRule(rule, { horizon_days })}
                      />
                      <RuleNumber
                        label="Limite mínimo"
                        value={Number(rule.threshold)}
                        numbers={ruleNumbers}
                        onSave={(threshold) => updateRule(rule, { threshold })}
                      />
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {refusal}

          <div className="form-actions">
            <button
              type="button"
              className="primary"
              onClick={() => void refreshNow({ closeRules: true })}
              disabled={refreshing}
              aria-busy={refreshing || undefined}
            >
              {refreshing ? "Aplicando…" : "Aplicar e recalcular"}
            </button>
          </div>
        </section>
      ) : refusal}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      <section className="panel table-panel">
        {!loading && !loadFailed && (
          <div className="toolbar">
            <Segmented
              label="Filtrar alertas"
              value={filter}
              options={[
                { value: "all", label: "Todos", count: summary.total },
                { value: "unread", label: "Não lidos", count: summary.unread },
                { value: "critical", label: "Críticos", count: summary.critical },
                { value: "warning", label: "Atenção", count: summary.warning },
                { value: "info", label: "Informativos" },
              ]}
              onChange={setFilter}
            />
            <div className="toolbar-group">
              <label className="check-field">
                <input
                  ref={dismissedChoice}
                  type="checkbox"
                  checked={includeDismissed}
                  onChange={(event) => setIncludeDismissed(event.target.checked)}
                />
                Mostrar dispensados
              </label>
              <button
                type="button"
                className="text-button"
                onClick={() => void markAllRead()}
                disabled={summary.unread === 0}
              >
                Marcar todos como lidos
              </button>
            </div>
          </div>
        )}

        {loading ? (
          <LoadingState label="Analisando sua operação financeira" />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar os alertas" message={error} onRetry={() => void load()} />
        ) : filteredAlerts.length === 0 ? (
          listedAlerts.length === 0 ? (
            <EmptyState
              title="Nenhum alerta na lista"
              action={
                dismissedCount > 0 && (
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => {
                      setIncludeDismissed(true);
                      // The button goes away with the empty list: the choice that it makes keeps the focus.
                      dismissedChoice.current?.focus();
                    }}
                  >
                    Mostrar dispensados
                  </button>
                )
              }
            >
              {describeEmpty(dismissedCount, rules.filter(({ enabled }) => !enabled).length)}
            </EmptyState>
          ) : (
            <EmptyState
              title="Nenhum alerta neste filtro"
              action={<button type="button" className="ghost" onClick={() => setFilter("all")}>Mostrar todos</button>}
            >
              Os outros alertas continuam na lista completa.
            </EmptyState>
          )
        ) : (
          <ul className="alert-list">
            {filteredAlerts.map((item) => (
              <li
                className={[
                  "alert-row",
                  `alert-row--${item.severity}`,
                  item.is_read ? "is-read" : "",
                  item.is_dismissed ? "is-dismissed" : "",
                ].filter(Boolean).join(" ")}
                key={item.id}
              >
                <span className="alert-row-icon">
                  <StatusIcon kind={item.severity === "info" ? "info" : "attention"} />
                </span>
                <div className="alert-row-copy">
                  <h2>
                    {item.title}
                    {!item.is_read && <span className="alert-new">Novo</span>}
                  </h2>
                  <p>{item.message}</p>
                  <p className="alert-row-meta">
                    <span>{severityLabels[item.severity]}</span>
                    {item.reference_date && (
                      <time dateTime={item.reference_date}>
                        {writtenDate(item.reference_date)}
                      </time>
                    )}
                  </p>
                </div>
                {item.amount !== null && (
                  <strong className="alert-row-amount num">{money.format(Number(item.amount))}</strong>
                )}
                <RowActions className="alert-row-actions">
                  {!item.is_dismissed && (
                    <button
                      type="button"
                      className="table-action read-action"
                      onClick={(event) => dropSecondClick(event, setState(item, item.is_read ? "unread" : "read"))}
                    >
                      {item.is_read ? "Marcar como não lido" : "Marcar como lido"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="table-action read-action"
                    onClick={(event) => dropSecondClick(event, setState(item, item.is_dismissed ? "restore" : "dismiss"))}
                  >
                    {item.is_dismissed ? "Restaurar" : "Dispensar"}
                  </button>
                  {item.target_page && !item.is_dismissed && (
                    <button type="button" className="ghost" onClick={() => openAlert(item)}>
                      {targetLabels[item.target_page] ?? "Abrir módulo"}
                    </button>
                  )}
                </RowActions>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
