// TSX · AccountStatementView.tsx · realised movements and running balance of one account · React
import { useMemo, useState } from "react";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  EmptyState,
  Flow,
  flowMoney,
  Metric,
  MetricStrip,
  money,
  PageHeader,
  plural,
  Segmented,
} from "./ui";
import { settledDate } from "../lib/dates";

type AccountKind = "cash" | "checking" | "savings" | "wallet" | "other";

export type StatementAccount = {
  id: string;
  name: string;
  kind: AccountKind;
  opening_balance: number | string;
  active: boolean;
};

export type StatementTransaction = {
  id: string;
  description: string;
  amount: number | string;
  type: "income" | "expense";
  due_date: string;
  paid_at: string | null;
  account_id: string | null;
  transfer_id: string | null;
};

type Props = {
  account: StatementAccount;
  transactions: StatementTransaction[];
  currentBalance: number;
  onBack: () => void;
};


const kindLabels: Record<AccountKind, string> = {
  cash: "Caixa",
  checking: "Conta corrente",
  savings: "Poupança",
  wallet: "Carteira",
  other: "Outra",
};

function transactionDate(transaction: StatementTransaction) {
  return settledDate(transaction.paid_at) || transaction.due_date;
}

function csvCell(value: string) {
  const escaped = value.replace(/"/g, '""');
  return `"${escaped}"`;
}

function safeFileName(value: string) {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .toLowerCase();
}

export function AccountStatementView({
  account,
  transactions,
  currentBalance,
  onBack,
}: Props) {
  const [search, setSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState<"all" | "income" | "expense">("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const accountTransactions = useMemo(
    () =>
      transactions
        .filter((transaction) => transaction.account_id === account.id)
        .slice()
        .sort((a, b) => {
          const dateCompare = transactionDate(a).localeCompare(transactionDate(b));
          if (dateCompare !== 0) return dateCompare;
          return a.id.localeCompare(b.id);
        }),
    [account.id, transactions],
  );

  const runningBalances = useMemo(() => {
    const balances = new Map<string, number>();
    let running = Number(account.opening_balance ?? 0);

    for (const transaction of accountTransactions) {
      const amount = Number(transaction.amount);
      running += transaction.type === "income" ? amount : -amount;
      balances.set(transaction.id, running);
    }

    return balances;
  }, [account.opening_balance, accountTransactions]);

  const balanceBeforePeriod = useMemo(() => {
    if (!startDate) return Number(account.opening_balance ?? 0);

    return accountTransactions.reduce((balance, transaction) => {
      if (transactionDate(transaction) >= startDate) return balance;
      const amount = Number(transaction.amount);
      return balance + (transaction.type === "income" ? amount : -amount);
    }, Number(account.opening_balance ?? 0));
  }, [account.opening_balance, accountTransactions, startDate]);

  const periodTransactions = useMemo(
    () =>
      accountTransactions.filter((transaction) => {
        const date = transactionDate(transaction);
        if (startDate && date < startDate) return false;
        if (endDate && date > endDate) return false;
        return true;
      }),
    [accountTransactions, startDate, endDate],
  );

  const filteredTransactions = useMemo(() => {
    const normalizedSearch = search.trim().toLocaleLowerCase("pt-BR");

    return periodTransactions.filter((transaction) => {
      if (typeFilter !== "all" && transaction.type !== typeFilter) return false;
      if (
        normalizedSearch &&
        !transaction.description.toLocaleLowerCase("pt-BR").includes(normalizedSearch)
      ) {
        return false;
      }
      return true;
    });
  }, [periodTransactions, search, typeFilter]);

  const periodTotals = useMemo(
    () =>
      periodTransactions.reduce(
        (totals, transaction) => {
          const amount = Number(transaction.amount);
          if (transaction.type === "income") totals.income += amount;
          else totals.expense += amount;
          return totals;
        },
        { income: 0, expense: 0 },
      ),
    [periodTransactions],
  );

  const hasFilters = Boolean(search || startDate || endDate || typeFilter !== "all");

  function clearFilters() {
    setSearch("");
    setTypeFilter("all");
    setStartDate("");
    setEndDate("");
  }

  function exportCsv() {
    if (!filteredTransactions.length) return;

    const header = [
      "Data",
      "Descrição",
      "Tipo",
      "Entrada",
      "Saída",
      "Saldo após lançamento",
    ];

    const rows = filteredTransactions.map((transaction) => {
      const amount = Number(transaction.amount);
      const balance = runningBalances.get(transaction.id) ?? 0;

      return [
        new Date(transactionDate(transaction) + "T12:00:00").toLocaleDateString("pt-BR"),
        transaction.description,
        transaction.transfer_id ? "Transferência" : transaction.type === "income" ? "Receita" : "Despesa",
        transaction.type === "income" ? amount.toFixed(2).replace(".", ",") : "",
        transaction.type === "expense" ? amount.toFixed(2).replace(".", ",") : "",
        balance.toFixed(2).replace(".", ","),
      ]
        .map((value) => csvCell(String(value)))
        .join(";");
    });

    const content = "\uFEFF" + [header.map(csvCell).join(";"), ...rows].join("\r\n");
    const blob = new Blob([content], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    const period =
      startDate || endDate
        ? `-${startDate || "inicio"}-a-${endDate || "hoje"}`
        : "";

    link.href = url;
    link.download = `extrato-${safeFileName(account.name) || "conta"}${period}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  const incomeCount = periodTransactions.filter((item) => item.type === "income").length;
  const expenseCount = periodTransactions.length - incomeCount;

  return (
    <>
      <PageHeader
        back={{ label: "Contas e caixas", onClick: onBack }}
        title={account.name}
        description={`Extrato de ${kindLabels[account.kind].toLocaleLowerCase("pt-BR")}: só o que já foi pago ou recebido. Lançamentos pendentes não alteram o saldo.`}
        actions={
          <button
            type="button"
            className="ghost"
            onClick={exportCsv}
            disabled={filteredTransactions.length === 0}
          >
            <InterfaceIcon name="download" />
            Exportar CSV
          </button>
        }
      />

      <MetricStrip label="Resumo do extrato">
        <Metric
          lead
          label="Saldo atual"
          value={money.format(currentBalance)}
          tone={currentBalance < 0 ? "negative" : "neutral"}
          note={`Saldo inicial de ${money.format(Number(account.opening_balance ?? 0))} + movimentações`}
        />
        <Metric
          label="Saldo no início do período"
          value={money.format(balanceBeforePeriod)}
          note={startDate ? "Antes da primeira data filtrada" : "Saldo inicial cadastrado"}
        />
        <Metric
          label="Entradas no período"
          value={money.format(periodTotals.income)}
          note={plural(incomeCount, "entrada", "entradas")}
        />
        <Metric
          label="Saídas no período"
          value={money.format(periodTotals.expense)}
          note={plural(expenseCount, "saída", "saídas")}
        />
      </MetricStrip>

      <section className="panel table-panel">
        {accountTransactions.length > 0 && (
          <div className="toolbar">
            <div className="toolbar-group">
              <div className="input-group search-field">
                <InterfaceIcon name="search" />
                <input
                  type="search"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="Buscar pela descrição"
                  aria-label="Buscar pela descrição"
                />
              </div>
              <Segmented
                label="Tipo"
                value={typeFilter}
                options={[
                  { value: "all", label: "Todos" },
                  { value: "income", label: "Entradas" },
                  { value: "expense", label: "Saídas" },
                ]}
                onChange={setTypeFilter}
              />
            </div>
            <div className="toolbar-group">
              <label>
                De
                <DateInput
                  filter
                  value={startDate}
                  onChange={setStartDate}
                />
              </label>
              <label>
                Até
                <DateInput
                  filter
                  value={endDate}
                  min={startDate || undefined}
                  onChange={setEndDate}
                />
              </label>
              <button type="button" className="text-button" onClick={clearFilters} disabled={!hasFilters}>
                Limpar filtros
              </button>
            </div>
          </div>
        )}

        {accountTransactions.length === 0 ? (
          <EmptyState title="Nenhuma movimentação nesta conta">
            Quando um lançamento desta conta for pago ou recebido, ele aparece aqui com o saldo do momento.
          </EmptyState>
        ) : filteredTransactions.length === 0 ? (
          <EmptyState
            title="Nada encontrado com estes filtros"
            action={<button type="button" className="ghost" onClick={clearFilters}>Mostrar tudo</button>}
          >
            Mude o período, o tipo ou a busca para ver outras movimentações.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Descrição</th>
                  <th>Tipo</th>
                  <th className="num">Movimentação</th>
                  <th className="num">Saldo</th>
                </tr>
              </thead>
              <tbody>
                {filteredTransactions
                  .slice()
                  .reverse()
                  .map((transaction) => {
                    const amount = Number(transaction.amount);
                    const balance = runningBalances.get(transaction.id) ?? 0;

                    return (
                      <tr key={transaction.id}>
                        <td className="num-date">
                          {new Date(
                            transactionDate(transaction) + "T12:00:00",
                          ).toLocaleDateString("pt-BR")}
                        </td>
                        <td className="cell-wide">
                          <strong>{transaction.description}</strong>
                        </td>
                        <td><Flow type={transaction.type}>{transaction.transfer_id ? "Transferência" : undefined}</Flow></td>
                        <td className={`amount ${transaction.type}`}>
                          {flowMoney(transaction.type, amount)}
                        </td>
                        <td className="num">{money.format(balance)}</td>
                      </tr>
                    );
                  })}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}
