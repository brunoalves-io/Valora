import { DateInput } from "./DateInput";
import { useAfterRecurringSync } from "./RecurringSyncGate";
import {
  EmptyState,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageNote,
  PanelHeader,
  plural,
  Segmented,
  signedMoney,
  StatusBanner,
  TimeChart,
} from "./ui";
import { useEffect, useMemo, useRef, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { parseMoney } from "../lib/money";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";

type Horizon = 30 | 60 | 90;
type TransactionType = "income" | "expense";

type Account = {
  id: string;
  name: string;
  opening_balance: number | string;
  active: boolean;
};

type Transaction = {
  id: string;
  description: string;
  amount: number | string;
  type: TransactionType;
  status: "pending" | "paid" | "cancelled";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
};

type DailyPoint = {
  date: string;
  income: number;
  expense: number;
  balance: number;
};

type Forecast = {
  daily: DailyPoint[];
  projectedBalance: number;
  minimumBalance: number;
  minimumBalanceDate: string;
  firstNegativeDate: string | null;
  income: number;
  expense: number;
};


function localIso(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function todayIso() {
  return localIso(new Date());
}

function addDaysIso(value: string, days: number) {
  const date = new Date(value + "T12:00:00");
  date.setDate(date.getDate() + days);
  return localIso(date);
}

function addMonthsIso(value: string, months: number) {
  const source = new Date(value + "T12:00:00");
  const day = source.getDate();
  const target = new Date(source.getFullYear(), source.getMonth() + months, 1, 12);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0, 12).getDate();
  target.setDate(Math.min(day, lastDay));
  return localIso(target);
}

function formatDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR");
}

function compactDate(value: string) {
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

const PRESETS = [
  { key: "revenue-drop", title: "Receitas −10%", detail: "Queda moderada de faturamento", income: -10, expense: 0, delay: 0 },
  { key: "expense-rise", title: "Despesas +10%", detail: "Pressão de custos", income: 0, expense: 10, delay: 0 },
  { key: "delay", title: "Recebimentos +15 dias", detail: "Clientes pagando mais tarde", income: 0, expense: 0, delay: 15 },
  { key: "stress", title: "Cenário de estresse", detail: "Receitas −15%, despesas +15% e atraso", income: -15, expense: 15, delay: 15 },
] as const;

function parseNumber(value: string) {
  const parsed = parseMoney(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function signedAmount(item: Transaction) {
  const amount = Number(item.amount);
  return item.type === "income" ? amount : -amount;
}

function buildForecast(
  today: string,
  horizon: Horizon,
  currentBalance: number,
  flows: Array<{ date: string; type: TransactionType; amount: number }>,
): Forecast {
  const endDate = addDaysIso(today, horizon - 1);
  const dailyMap = new Map<string, { income: number; expense: number }>();

  for (const flow of flows) {
    if (flow.date > endDate || flow.amount <= 0) continue;
    const effectiveDate = flow.date < today ? today : flow.date;
    const current = dailyMap.get(effectiveDate) ?? { income: 0, expense: 0 };
    if (flow.type === "income") current.income += flow.amount;
    else current.expense += flow.amount;
    dailyMap.set(effectiveDate, current);
  }

  const daily: DailyPoint[] = [];
  let running = currentBalance;
  let minimumBalance = currentBalance;
  let minimumBalanceDate = today;
  let firstNegativeDate: string | null = currentBalance < 0 ? today : null;
  let income = 0;
  let expense = 0;

  for (let index = 0; index < horizon; index += 1) {
    const date = addDaysIso(today, index);
    const flow = dailyMap.get(date) ?? { income: 0, expense: 0 };
    income += flow.income;
    expense += flow.expense;
    running += flow.income - flow.expense;

    if (running < minimumBalance) {
      minimumBalance = running;
      minimumBalanceDate = date;
    }

    if (!firstNegativeDate && running < 0) {
      firstNegativeDate = date;
    }

    daily.push({
      date,
      income: flow.income,
      expense: flow.expense,
      balance: running,
    });
  }

  return {
    daily,
    projectedBalance: running,
    minimumBalance,
    minimumBalanceDate,
    firstNegativeDate,
    income,
    expense,
  };
}

/** What was typed in the simulator. Reports keeps it, for when the person comes back from another tab. */
export type Premises = {
  horizon: Horizon;
  /** The percentages and the days as they are typed: a lone "-" is still not a number. */
  incomeChange: string;
  expenseChange: string;
  incomeDelay: string;
  monthlyExpense: string;
  monthlyExpenseStart: string;
  oneOffType: TransactionType;
  oneOffAmount: string;
  oneOffDate: string;
};

export const noPremises = (): Premises => ({
  horizon: 60,
  incomeChange: "",
  expenseChange: "",
  incomeDelay: "",
  monthlyExpense: "",
  monthlyExpenseStart: todayIso(),
  oneOffType: "expense",
  oneOffAmount: "",
  oneOffDate: todayIso(),
});

type Limits = { least: number; most: number; step: "any" | 1; refusal: string };

const PERCENT: Limits = { least: -100, most: 300, step: "any", refusal: "Use de −100 a 300. Não entrou na simulação." };
const DAYS: Limits = { least: 0, most: 120, step: 1, refusal: "Use dias inteiros, de 0 a 120. Não entrou na simulação." };

function fits(value: string, { least, most, step }: Limits) {
  const number = Number(value);
  return number >= least && number <= most && (step === "any" || Number.isInteger(number));
}

/** What the simulation uses: a number that its field refuses counts as none. */
const usedNumber = (value: string, limits: Limits) => (fits(value, limits) ? Number(value) : 0);

function PremiseNumber({ className, label, unit, hint, limits, value, onChange }: {
  className: string;
  label: string;
  unit: string;
  hint: string;
  limits: Limits;
  value: string;
  onChange: (value: string) => void;
}) {
  const refused = !fits(value, limits);

  return (
    <label className={className}>
      {label}
      <span className="input-group">
        <input
          type="number"
          min={limits.least}
          max={limits.most}
          step={limits.step}
          placeholder="0"
          value={value}
          aria-invalid={refused || undefined}
          onChange={(event) => onChange(event.target.value)}
          onBlur={({ target }) => {
            // A lone minus sign is no number yet: left there, it would seem to count.
            if (target.validity.badInput) target.value = "";
          }}
        />
        <span aria-hidden="true">{unit}</span>
      </span>
      {refused ? <small role="alert">{limits.refusal}</small> : <small>{hint}</small>}
    </label>
  );
}

export function FinancialScenarios({
  premises,
  onChange,
}: {
  premises: Premises;
  onChange: (premises: Premises) => void;
}) {
  const { activeCompany } = useCompany();
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const { horizon, monthlyExpense, monthlyExpenseStart, oneOffType, oneOffAmount, oneOffDate } = premises;
  const incomeChangePct = usedNumber(premises.incomeChange, PERCENT);
  const expenseChangePct = usedNumber(premises.expenseChange, PERCENT);
  const incomeDelayDays = usedNumber(premises.incomeDelay, DAYS);
  const change = (changed: Partial<Premises>) => onChange({ ...premises, ...changed });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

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

    const [accountResult, txResult] = await Promise.all([
      supabase
        .from("financial_accounts")
        .select("id, name, opening_balance, active")
        .eq("company_id", activeCompany.id)
        .eq("active", true)
        .order("name"),
      readRows<Transaction>((from, to) =>
        client
          .from("transactions")
          .select("id, description, amount, type, status, due_date, paid_at, account_id", { count: "exact" })
          .eq("company_id", companyId)
          .neq("status", "cancelled")
          .order("due_date", { ascending: true })
          .order("created_at", { ascending: true })
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    if (accountResult.error || txResult.error) {
      setError(
        accountResult.error?.message ||
          txResult.error?.message ||
          "Não foi possível montar os cenários financeiros.",
      );
      loaded.current = false;
    } else {
      loaded.current = true;
      setAccounts((accountResult.data ?? []) as Account[]);
      setTransactions(txResult.data);
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id]);
  useAfterRecurringSync(() => void load({ quiet: loaded.current }));

  const model = useMemo(() => {
    const today = todayIso();
    const activeIds = new Set(accounts.map((account) => account.id));
    const openingBalance = accounts.reduce(
      (sum, account) => sum + Number(account.opening_balance ?? 0),
      0,
    );

    const realizedNet = transactions
      .filter(
        (item) =>
          item.status === "paid" &&
          Boolean(item.account_id) &&
          activeIds.has(item.account_id as string),
      )
      .reduce((sum, item) => sum + signedAmount(item), 0);

    const currentBalance = openingBalance + realizedNet;

    const pending = transactions.filter(
      (item) =>
        item.status === "pending" &&
        (!item.account_id || activeIds.has(item.account_id)),
    );

    const baseFlows = pending.map((item) => ({
      date: item.due_date,
      type: item.type,
      amount: Number(item.amount),
    }));

    const incomeFactor = Math.max(0, 1 + incomeChangePct / 100);
    const expenseFactor = Math.max(0, 1 + expenseChangePct / 100);

    const scenarioFlows = pending.map((item) => {
      const incomeBaseDate = item.due_date < today ? today : item.due_date;

      return {
        date:
          item.type === "income"
            ? addDaysIso(incomeBaseDate, Math.max(0, incomeDelayDays))
            : item.due_date,
        type: item.type,
        amount:
          Number(item.amount) *
          (item.type === "income" ? incomeFactor : expenseFactor),
      };
    });

    const extraMonthly = Math.max(0, parseNumber(monthlyExpense));
    if (extraMonthly > 0) {
      let occurrence = monthlyExpenseStart < today ? today : monthlyExpenseStart;
      let guard = 0;
      const endDate = addDaysIso(today, horizon - 1);

      while (occurrence <= endDate && guard < 24) {
        scenarioFlows.push({
          date: occurrence,
          type: "expense",
          amount: extraMonthly,
        });
        occurrence = addMonthsIso(occurrence, 1);
        guard += 1;
      }
    }

    const extraOneOff = Math.max(0, parseNumber(oneOffAmount));
    if (extraOneOff > 0) {
      scenarioFlows.push({
        date: oneOffDate < today ? today : oneOffDate,
        type: oneOffType,
        amount: extraOneOff,
      });
    }

    const baseline = buildForecast(today, horizon, currentBalance, baseFlows);
    const scenario = buildForecast(today, horizon, currentBalance, scenarioFlows);

    const unassigned = pending.filter((item) => !item.account_id).length;

    return {
      today,
      endDate: addDaysIso(today, horizon - 1),
      currentBalance,
      baseline,
      scenario,
      unassigned,
      impact: scenario.projectedBalance - baseline.projectedBalance,
      minimumImpact: scenario.minimumBalance - baseline.minimumBalance,
    };
  }, [
    accounts,
    transactions,
    horizon,
    incomeChangePct,
    expenseChangePct,
    incomeDelayDays,
    monthlyExpense,
    monthlyExpenseStart,
    oneOffAmount,
    oneOffDate,
    oneOffType,
  ]);

  function resetScenario() {
    onChange({ ...noPremises(), horizon });
  }

  function applyPreset(preset: (typeof PRESETS)[number]) {
    onChange({
      ...noPremises(),
      horizon,
      incomeChange: String(preset.income || ""),
      expenseChange: String(preset.expense || ""),
      incomeDelay: String(preset.delay || ""),
    });
  }

  if (loading) {
    return (
      <section className="panel">
        <LoadingState label="Preparando o simulador de cenários" shape="page" rows={6} />
      </section>
    );
  }

  const nothingToSimulate = accounts.length === 0 && transactions.length === 0;

  if (error && nothingToSimulate) {
    return (
      <section className="panel">
        <LoadErrorState
          title="Não foi possível montar os cenários"
          message={error}
          onRetry={() => void load()}
        />
      </section>
    );
  }

  if (nothingToSimulate) {
    return (
      <section className="panel">
        <EmptyState title="Ainda não há base para simular">
          Os cenários partem do saldo das contas e dos lançamentos pendentes. Cadastre uma conta em
          Contas e caixas e registre os próximos compromissos para comparar hipóteses.
        </EmptyState>
      </section>
    );
  }

  const scenarioNegativeDate = model.scenario.firstNegativeDate;
  const baselineNegativeDate = model.baseline.firstNegativeDate;
  const riskWorsened =
    scenarioNegativeDate !== null &&
    (baselineNegativeDate === null || scenarioNegativeDate < baselineNegativeDate);

  const scenarioIsNeutral =
    incomeChangePct === 0 &&
    expenseChangePct === 0 &&
    incomeDelayDays === 0 &&
    parseNumber(monthlyExpense) === 0 &&
    parseNumber(oneOffAmount) === 0;

  const onlyPercentages = parseNumber(monthlyExpense) === 0 && parseNumber(oneOffAmount) === 0;
  const activePreset = onlyPercentages
    ? PRESETS.find((preset) =>
        preset.income === incomeChangePct &&
        preset.expense === expenseChangePct &&
        preset.delay === incomeDelayDays)?.key
    : undefined;

  const negativeIndex = scenarioNegativeDate
    ? model.scenario.daily.findIndex((item) => item.date === scenarioNegativeDate)
    : -1;

  const comparison = [
    { label: "Entradas previstas", base: model.baseline.income, simulated: model.scenario.income },
    { label: "Saídas previstas", base: model.baseline.expense, simulated: model.scenario.expense },
    { label: "Menor saldo", base: model.baseline.minimumBalance, simulated: model.scenario.minimumBalance },
    { label: "Saldo final", base: model.baseline.projectedBalance, simulated: model.scenario.projectedBalance },
  ];

  return (
    <>
      {error && <Notice tone="error">{error}</Notice>}

      <div className="scenario-layout">
        <section className="panel scenario-controls">
          <PanelHeader
            title="Premissas"
            description="Os dados reais não mudam."
            aside={(!scenarioIsNeutral || premises.incomeChange || premises.expenseChange || premises.incomeDelay) && (
              <button className="text-button" type="button" onClick={resetScenario}>Limpar</button>
            )}
          />

          <div className="field">
            <span className="field-label" id="scenario-presets">Cenários prontos</span>
            <div className="scenario-presets" role="group" aria-labelledby="scenario-presets">
              {PRESETS.map((preset) => (
                <button
                  type="button"
                  key={preset.key}
                  aria-pressed={activePreset === preset.key}
                  onClick={() => applyPreset(preset)}
                >
                  <strong>{preset.title}</strong>
                  <span>{preset.detail}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <span className="field-label">Horizonte</span>
            <Segmented
              label="Horizonte da simulação"
              value={String(horizon)}
              onChange={(days) => change({ horizon: Number(days) as Horizon })}
              options={[30, 60, 90].map((days) => ({ value: String(days), label: `${days} dias` }))}
            />
          </div>

          <div className="form-grid">
            <PremiseNumber
              className="col-6"
              label="Receitas"
              unit="%"
              hint="Use −10 para uma queda de 10%."
              limits={PERCENT}
              value={premises.incomeChange}
              onChange={(incomeChange) => change({ incomeChange })}
            />

            <PremiseNumber
              className="col-6"
              label="Despesas"
              unit="%"
              hint="Vale para tudo o que está a pagar."
              limits={PERCENT}
              value={premises.expenseChange}
              onChange={(expenseChange) => change({ expenseChange })}
            />

            <PremiseNumber
              className="col-12"
              label="Atraso dos recebimentos"
              unit="dias"
              hint="Empurra as contas a receber para a frente."
              limits={DAYS}
              value={premises.incomeDelay}
              onChange={(incomeDelay) => change({ incomeDelay })}
            />

            <label className="col-6">
              Nova despesa mensal
              <span className="input-group">
                <span aria-hidden="true">R$</span>
                <input
                  type="text"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={monthlyExpense}
                  onChange={(event) => change({ monthlyExpense: event.target.value })}
                />
              </span>
              <small>Contratação, aluguel ou financiamento.</small>
            </label>

            <label className="col-6">
              A partir de
              <DateInput
                filter
                required
                value={monthlyExpenseStart}
                onChange={(date) => change({ monthlyExpenseStart: date })}
              />
              <small>Repete todo mês até o fim do horizonte.</small>
            </label>

            <div className="field col-12">
              <span className="field-label" id="scenario-one-off">Impacto pontual</span>
              <div className="scenario-one-off" role="group" aria-labelledby="scenario-one-off">
                <select
                  aria-label="Tipo do impacto pontual"
                  value={oneOffType}
                  onChange={(event) => change({ oneOffType: event.target.value as TransactionType })}
                >
                  <option value="expense">Saída</option>
                  <option value="income">Entrada</option>
                </select>
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    type="text"
                    inputMode="decimal"
                    placeholder="0,00"
                    aria-label="Valor do impacto pontual"
                    value={oneOffAmount}
                    onChange={(event) => change({ oneOffAmount: event.target.value })}
                  />
                </span>
                <DateInput
                  filter
                  required
                  aria-label="Data do impacto pontual"
                  value={oneOffDate}
                  onChange={(date) => change({ oneOffDate: date })}
                />
              </div>
              <small className="form-hint">Uma compra, um investimento, uma venda ou um aporte.</small>
            </div>
          </div>
        </section>

        <div className="scenario-result">
          <StatusBanner
            tone={
              scenarioNegativeDate
                ? "critical"
                : model.scenario.minimumBalance < Math.max(100, model.currentBalance * 0.15)
                  ? "warning"
                  : scenarioIsNeutral ? "neutral" : "healthy"
            }
            title={
              scenarioNegativeDate
                ? `O cenário leva o caixa ao negativo em ${formatDate(scenarioNegativeDate)}`
                : scenarioIsNeutral
                  ? "Cenário igual à projeção atual"
                  : "O caixa permanece positivo neste cenário"
            }
          >
            {riskWorsened
              ? "A hipótese antecipou ou criou um risco de liquidez que não existia no cenário-base."
              : scenarioNegativeDate
                ? "Revise as premissas ou planeje reserva de caixa antes desta data."
                : scenarioIsNeutral
                  ? "Escolha um cenário pronto ou ajuste as premissas para comparar."
                  : `Menor saldo estimado: ${money.format(model.scenario.minimumBalance)}.`}
          </StatusBanner>

          <MetricStrip label="Impacto estimado">
            <Metric
              lead
              label="Saldo final no cenário"
              value={money.format(model.scenario.projectedBalance)}
              note={`Em ${formatDate(model.endDate)}`}
              tone={model.scenario.projectedBalance < 0 ? "negative" : "neutral"}
            />
            <Metric
              label="Impacto líquido"
              value={signedMoney(model.impact)}
              note={`Sobre ${money.format(model.baseline.projectedBalance)} na base`}
              tone={model.impact < 0 ? "negative" : model.impact > 0 ? "positive" : "neutral"}
            />
            <Metric
              label="Menor saldo no cenário"
              value={money.format(model.scenario.minimumBalance)}
              note={`Em ${formatDate(model.scenario.minimumBalanceDate)}`}
              tone={model.scenario.minimumBalance < 0 ? "negative" : "neutral"}
            />
          </MetricStrip>

          <section className="panel">
            <PanelHeader
              title="Saldo base e saldo simulado"
              description={`Evolução de hoje até ${formatDate(model.endDate)}.`}
            />
            <TimeChart
              table={false}
              label="Saldo base e saldo simulado, dia a dia"
              points={model.scenario.daily.map((item) => ({
                key: item.date,
                label: compactDate(item.date),
                title: formatDate(item.date),
              }))}
              panes={[
                {
                  key: "balance",
                  series: [
                    { key: "base", label: "Base", tone: "reference", kind: "line", values: model.baseline.daily.map((item) => item.balance) },
                    { key: "scenario", label: "Simulado", tone: "balance", kind: "line", values: model.scenario.daily.map((item) => item.balance) },
                  ],
                },
              ]}
              danger={
                negativeIndex >= 0 && model.scenario.daily[negativeIndex].balance < 0
                  ? { series: "scenario", index: negativeIndex, label: `Negativo em ${compactDate(scenarioNegativeDate!)}` }
                  : null
              }
            />
          </section>

          <section className="panel table-panel">
            <PanelHeader title="Comparação" description={`Totais dos próximos ${horizon} dias.`} />
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Indicador</th>
                    <th className="num">Base</th>
                    <th className="num">Simulado</th>
                    <th className="num">Diferença</th>
                  </tr>
                </thead>
                <tbody>
                  {comparison.map((row) => (
                    <tr key={row.label}>
                      <td>{row.label}</td>
                      <td className="num">{money.format(row.base)}</td>
                      <td className="num">
                        <strong className={row.simulated < 0 ? "is-negative" : undefined}>
                          {money.format(row.simulated)}
                        </strong>
                      </td>
                      <td className="num">{signedMoney(row.simulated - row.base)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      </div>

      <PageNote>
        Nenhuma premissa cria, edita ou exclui lançamentos.
        {model.unassigned > 0 &&
          ` A visão consolidada inclui ${plural(model.unassigned, "lançamento pendente sem conta definida", "lançamentos pendentes sem conta definida")}.`}
      </PageNote>
    </>
  );
}
