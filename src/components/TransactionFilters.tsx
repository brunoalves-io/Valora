// TSX · TransactionFilters.tsx · the search and the filters over the list of Lançamentos · React
import { useId, useState } from "react";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import { Segmented } from "./ui";
import type { Lists } from "../lib/classification";
import { NONE, periodDays, type EntryFilters } from "../lib/entryFilters";

type Named = { id: string; name: string; active?: boolean };

const options = (items: Named[]) =>
  items.map(({ id, name, active }) => <option key={id} value={id}>{name}{active === false ? " · inativa" : ""}</option>);

export function TransactionFilters({
  filters,
  lists,
  tags,
  today,
  onChange,
}: {
  filters: EntryFilters;
  lists: Lists;
  /** Null when they could not be read. */
  tags: Named[] | null;
  today: string;
  onChange: (change: Partial<EntryFilters>) => void;
}) {
  const [showMore, setShowMore] = useState(false);
  const moreId = useId();
  const { period, from, to, account, category, situation, tag } = filters;
  const inMore = [account, category, situation !== "all", tag].filter(Boolean).length;
  const ofType = (type: "income" | "expense" | "both") => lists.categories.filter((item) => item.type === type);
  const groups = [["Receitas", ofType("income")], ["Despesas", ofType("expense")], ["Receitas e despesas", ofType("both")]] as const;

  return (
    <>
      <div className="toolbar-group">
        <div className="input-group search-field">
          <InterfaceIcon name="search" />
          <input
            type="search"
            value={filters.search}
            onChange={(event) => onChange({ search: event.target.value })}
            placeholder="Buscar lançamento"
            aria-label="Buscar por descrição, cliente, fornecedor, valor ou vencimento"
          />
        </div>
        <Segmented
          label="Tipo"
          value={filters.kind}
          options={[
            { value: "all", label: "Todos" },
            { value: "income", label: "Receitas" },
            { value: "expense", label: "Despesas" },
            { value: "transfer", label: "Transferências" },
          ]}
          onChange={(kind) => onChange({ kind })}
        />
      </div>

      <div className="toolbar-group">
        <label>
          Vencimento
          <select
            value={period}
            onChange={(event) => {
              const next = event.target.value as EntryFilters["period"];
              // The dates start from the period that was chosen, to be changed from there.
              const [first, last] = next === "custom" ? periodDays(filters, today) : ["", ""];
              onChange({ period: next, from: first, to: last });
            }}
          >
            <option value="all">Qualquer data</option>
            <option value="last-month">Mês passado</option>
            <option value="month">Este mês</option>
            <option value="next-month">Próximo mês</option>
            <option value="year">Este ano</option>
            <option value="custom">Escolher datas</option>
          </select>
        </label>
        {period === "custom" && (
          <>
            <label>
              De
              <DateInput filter value={from} onChange={(value) => onChange({ from: value })} />
            </label>
            <label>
              Até
              <DateInput filter value={to} min={from || undefined} onChange={(value) => onChange({ to: value })} />
            </label>
          </>
        )}
        <button type="button" className="text-button" onClick={() => setShowMore((current) => !current)} aria-expanded={showMore} aria-controls={moreId}>
          {showMore ? "Menos filtros" : "Mais filtros"}
          {!showMore && inMore > 0 && <span className="segmented-count">{inMore}</span>}
        </button>
      </div>

      <div id={moreId} className="toolbar-group toolbar-more" hidden={!showMore}>
        <select aria-label="Conta" value={account} onChange={(event) => onChange({ account: event.target.value })}>
          <option value="">Todas as contas</option>
          <option value={NONE}>Sem conta</option>
          {options(lists.accounts)}
        </select>
        <select aria-label="Categoria" value={category} onChange={(event) => onChange({ category: event.target.value })}>
          <option value="">Todas as categorias</option>
          <option value={NONE}>Sem categoria</option>
          {groups.map(([label, items]) => items.length > 0 && <optgroup key={label} label={label}>{options(items)}</optgroup>)}
        </select>
        <select aria-label="Situação" value={situation} onChange={(event) => onChange({ situation: event.target.value as EntryFilters["situation"] })}>
          <option value="all">Todas as situações</option>
          <option value="open">Em aberto</option>
          <option value="overdue">Em atraso</option>
          <option value="paid">Pagos e recebidos</option>
          <option value="cancelled">Cancelados</option>
        </select>
        {tags && (
          <select aria-label="Tag" value={tag} onChange={(event) => onChange({ tag: event.target.value })}>
            <option value="">Todas as tags</option>
            {options(tags)}
          </select>
        )}
      </div>
    </>
  );
}
