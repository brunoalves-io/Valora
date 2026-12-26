// TSX · AlertsPage.tsx · what needs attention, and the rules that watch for it · React
import { useEffect, useMemo, useRef, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { writtenDate } from "../lib/dates";
import { supabase } from "../lib/supabase";
import { InterfaceIcon } from "./InterfaceIcon";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import { StatusIcon } from "./StatusIcon";
import {
  EmptyState,
  LoadErrorState,
  LoadingState,
  money,
  Notice,
  PageHeader,
  PanelHeader,
  Segmented,
} from "./ui";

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

  const canConfigure = activeRole === "owner" || activeRole === "admin";

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Set while the alerts are to be brought up to date: a read that replaces the one doing it does it instead.
  const outdated = useRef(false);
  // Whether the last read worked: the next one can then replace it in place.
  const loaded = useRef(false);
  const dismissedChoice = useRef<HTMLInputElement>(null);

  /** `quiet` keeps what is on the screen, messages included, while it is read again. */
  async function load({ refresh = true, quiet = false } = {}) {
    if (!supabase || !activeCompany) return;

    const read = ++latestRead.current;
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
        setError(refreshError?.message || planningRefreshError?.message || "Não foi possível atualizar os alertas.");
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
        alertResult.error?.message ||
          ruleResult.error?.message ||
          "Não foi possível carregar os alertas.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      setAlerts((alertResult.data ?? []) as AlertItem[]);
      setRules((ruleResult.data ?? []) as AutomationRule[]);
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

  async function setState(item: AlertItem, action: "read" | "unread" | "dismiss" | "restore") {
    if (!supabase) return;

    setError("");
    const { error: stateError } = await supabase.rpc("set_alert_state", {
      p_alert_id: item.id,
      p_action: action,
    });

    if (stateError) {
      setError(stateError.message);
      return;
    }

    await load({ refresh: false });
  }

  async function openAlert(item: AlertItem) {
    if (!item.target_page) return;

    if (!item.is_read) {
      await setState(item, "read");
    }

    onNavigate(item.target_page);
  }

  async function refreshNow() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  async function markAllRead() {
    if (!supabase) return;

    const unread = alerts.filter((item) => !item.is_read && !item.is_dismissed);
    setError("");

    for (const item of unread) {
      const { error: stateError } = await supabase.rpc("set_alert_state", {
        p_alert_id: item.id,
        p_action: "read",
      });
      if (stateError) {
        setError(stateError.message);
        break;
      }
    }

    await load({ refresh: false, quiet: true });
  }

  async function updateRule(
    rule: AutomationRule,
    patch: Partial<Pick<AutomationRule, "enabled" | "days_before" | "horizon_days" | "threshold">>,
  ) {
    if (!supabase || !canConfigure) return;

    setError("");

    const { error: updateError } = await supabase
      .from("automation_rules")
      .update({
        ...patch,
        updated_at: new Date().toISOString(),
      })
      .eq("id", rule.id);

    if (updateError) {
      setError(updateError.message);
      return;
    }

    setRules((current) =>
      current.map((item) => (item.id === rule.id ? { ...item, ...patch } : item)),
    );
  }

  async function saveSettings() {
    setShowSettings(false);
    await refreshNow();
  }

  const loadFailed = Boolean(error) && !loading && alerts.length === 0 && rules.length === 0;

  return (
    <>
      <PageHeader
        title="Alertas"
        description="O Valora acompanha vencimentos, faturas, recorrências, caixa, orçamentos e metas."
        actions={
          <>
            {canConfigure && (
              <button
                type="button"
                className="ghost write-action"
                aria-expanded={showSettings}
                onClick={() => {
                  setShowSettings(!showSettings);
                  if (!showSettings) window.scrollTo({ top: 0, behavior: "smooth" });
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
              {refreshing ? "Atualizando..." : "Atualizar alertas"}
            </button>
          </>
        }
      />

      {showSettings && canConfigure && (
        <section className="panel">
          <PanelHeader
            title="Regras automáticas"
            description="Ligue, desligue e ajuste quando cada alerta deve aparecer. Os ajustes são salvos na hora."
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
                      <label>
                        Avisar com antecedência de
                        <span className="input-group">
                          <input
                            type="number"
                            min="0"
                            max="90"
                            value={rule.days_before}
                            onChange={(event) =>
                              void updateRule(rule, {
                                days_before: Math.max(0, Math.min(90, Number(event.target.value))),
                              })
                            }
                          />
                          <span>{rule.days_before === 1 ? "dia" : "dias"}</span>
                        </span>
                      </label>
                    </div>
                  )}

                  {meta.mode === "projection" && (
                    <div className="setting-fields">
                      <label>
                        Horizonte
                        <span className="input-group">
                          <input
                            type="number"
                            min="1"
                            max="365"
                            value={rule.horizon_days}
                            onChange={(event) =>
                              void updateRule(rule, {
                                horizon_days: Math.max(
                                  1,
                                  Math.min(365, Number(event.target.value)),
                                ),
                              })
                            }
                          />
                          <span>{rule.horizon_days === 1 ? "dia" : "dias"}</span>
                        </span>
                      </label>
                      <label>
                        Limite mínimo
                        <span className="input-group">
                          <span aria-hidden="true">R$</span>
                          <input
                            value={String(rule.threshold)}
                            onChange={(event) =>
                              void updateRule(rule, {
                                threshold: Number(event.target.value.replace(",", ".")) || 0,
                              })
                            }
                            inputMode="decimal"
                          />
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          <div className="form-actions">
            <button type="button" className="primary" onClick={() => void saveSettings()}>
              Aplicar e recalcular
            </button>
          </div>
        </section>
      )}

      {!loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {!loadFailed && (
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
                disabled={loading || summary.unread === 0}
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
              icon="bell"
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
              icon="check"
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
                <div className="alert-row-actions">
                  {!item.is_dismissed && (
                    <button
                      type="button"
                      className="table-action read-action"
                      onClick={() => void setState(item, item.is_read ? "unread" : "read")}
                    >
                      {item.is_read ? "Marcar como não lido" : "Marcar como lido"}
                    </button>
                  )}
                  <button
                    type="button"
                    className="table-action read-action"
                    onClick={() =>
                      void setState(item, item.is_dismissed ? "restore" : "dismiss")
                    }
                  >
                    {item.is_dismissed ? "Restaurar" : "Dispensar"}
                  </button>
                  {item.target_page && !item.is_dismissed && (
                    <button type="button" className="ghost" onClick={() => void openAlert(item)}>
                      {targetLabels[item.target_page] ?? "Abrir módulo"}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
