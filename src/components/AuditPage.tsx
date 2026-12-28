// TSX · AuditPage.tsx · who changed what, and when · React
import { useEffect, useMemo, useState } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  Badge,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Notice,
  PageHeader,
  plural,
  type BadgeTone,
} from "./ui";

type AuditLog = {
  id: string;
  actor_id: string | null;
  action: string;
  entity_type: string;
  entity_id: string | null;
  changes: Record<string, unknown>;
  created_at: string;
};

type TeamMember = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  role: string;
  joined_at: string;
};

const actionLabels: Record<string, string> = {
  created: "Criou",
  updated: "Alterou",
  deleted: "Excluiu",
  settled: "Baixou",
  cancelled: "Cancelou",
  invited: "Convidou",
  joined: "Entrou",
  role_changed: "Alterou permissão",
  removed: "Removeu",
  invitation_cancelled: "Cancelou convite",
};

/** Only what takes something away asks for a look. It is a choice someone made, not a failure, so it is not red. */
const actionTones: Record<string, BadgeTone> = {
  deleted: "warning",
  removed: "warning",
  cancelled: "warning",
  invitation_cancelled: "warning",
};

const entityLabels: Record<string, string> = {
  transactions: "Lançamento",
  financial_accounts: "Conta / caixa",
  categories: "Categoria",
  cost_centers: "Centro de custo",
  business_partners: "Cliente / fornecedor",
  proposals: "Proposta",
  credit_cards: "Cartão",
  recurring_rules: "Recorrência",
  automation_rules: "Regra de automação",
  companies: "Configurações da empresa",
  team_member: "Membro da equipe",
  team_invitation: "Convite",
};

function pickRecord(changes: Record<string, unknown>) {
  const after = changes.after;
  const before = changes.before;
  if (after && typeof after === "object") return after as Record<string, unknown>;
  if (before && typeof before === "object") return before as Record<string, unknown>;
  return changes;
}

function describeLog(log: AuditLog) {
  const record = pickRecord(log.changes);
  const candidates = [
    record.description,
    record.name,
    record.title,
    record.email,
    record.proposal_number ? `Proposta #${record.proposal_number}` : null,
    record.last_four ? `•••• ${record.last_four}` : null,
  ];

  const value = candidates.find(
    (item) => typeof item === "string" || typeof item === "number",
  );

  if (value !== undefined && value !== null) return String(value);

  if (log.entity_type === "team_member") {
    const roleAfter = log.changes.after;
    const roleBefore = log.changes.before;
    if (typeof roleAfter === "string" || typeof roleBefore === "string") {
      return `${roleBefore ?? ""} → ${roleAfter ?? ""}`;
    }
  }

  return entityLabels[log.entity_type] ?? log.entity_type;
}

const LATEST = 300;

export function AuditPage() {
  const { activeCompany, activeRole } = useCompany();
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [query, setQuery] = useState("");
  const [actionFilter, setActionFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const canViewAudit = activeRole === "owner" || activeRole === "admin";

  /** With `quiet`, the list stays in place while it is read again. */
  async function load({ quiet = false } = {}) {
    if (!supabase || !activeCompany || !canViewAudit) return;

    if (!quiet) setLoading(true);
    setError("");

    const [logsResult, teamResult] = await Promise.all([
      supabase
        .from("audit_logs")
        .select("id, actor_id, action, entity_type, entity_id, changes, created_at")
        .eq("company_id", activeCompany.id)
        .order("created_at", { ascending: false })
        .limit(LATEST),
      supabase.rpc("list_company_team", {
        p_company_id: activeCompany.id,
      }),
    ]);

    if (logsResult.error || teamResult.error) {
      setError(
        logsResult.error?.message ||
          teamResult.error?.message ||
          "Não foi possível carregar a auditoria.",
      );
    } else {
      setLogs((logsResult.data ?? []) as AuditLog[]);
      setMembers((teamResult.data ?? []) as TeamMember[]);
    }

    setLoading(false);
  }

  async function refresh() {
    setRefreshing(true);
    await load({ quiet: logs.length > 0 });
    setRefreshing(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id, activeRole]);

  const actorNames = useMemo(
    () =>
      new Map(
        members.map((member) => [
          member.user_id,
          member.full_name || member.email || "Usuário",
        ]),
      ),
    [members],
  );

  const entities = useMemo(
    () => Array.from(new Set(logs.map((log) => log.entity_type))).sort(),
    [logs],
  );

  const actions = useMemo(
    () => Array.from(new Set(logs.map((log) => log.action))).sort(),
    [logs],
  );

  const filteredLogs = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");

    return logs.filter((log) => {
      if (actionFilter && log.action !== actionFilter) return false;
      if (entityFilter && log.entity_type !== entityFilter) return false;

      if (!normalized) return true;

      const actor = log.actor_id ? actorNames.get(log.actor_id) ?? "" : "Sistema";
      const entity = entityLabels[log.entity_type] ?? log.entity_type;
      const description = describeLog(log);

      return [actor, entity, description, actionLabels[log.action] ?? log.action]
        .some((value) =>
          value.toLocaleLowerCase("pt-BR").includes(normalized),
        );
    });
  }, [logs, actionFilter, entityFilter, query, actorNames]);

  const title = "Auditoria";

  if (!canViewAudit) {
    return (
      <>
        <PageHeader title={title} />
        <section className="panel table-panel">
          <EmptyState title="Área restrita">
            Somente Líder e Administrador podem consultar a auditoria. Peça acesso a quem administra a empresa.
          </EmptyState>
        </section>
      </>
    );
  }

  const loadFailed = Boolean(error) && !loading && logs.length === 0;
  const hasFilters = Boolean(query || actionFilter || entityFilter);

  function clearFilters() {
    setQuery("");
    setActionFilter("");
    setEntityFilter("");
  }

  return (
    <>
      <PageHeader
        title={title}
        actions={
          <button type="button" className="ghost" onClick={() => void refresh()} disabled={loading || refreshing} aria-busy={refreshing || undefined}>
            {!refreshing && <InterfaceIcon name="sync" />}
            Atualizar
          </button>
        }
      />

      {!loadFailed && error && <Notice tone="error">{error}</Notice>}

      <section className="panel table-panel">
        {!loading && logs.length > 0 && (
          <div className="toolbar">
            <div className="toolbar-group">
              <div className="input-group search-field">
                <InterfaceIcon name="search" />
                <input
                  type="search"
                  value={query}
                  onChange={(event) => setQuery(event.target.value)}
                  placeholder="Buscar pessoa, ação ou registro"
                  aria-label="Buscar pessoa, ação ou registro"
                />
              </div>
              <select
                aria-label="Filtrar por ação"
                value={actionFilter}
                onChange={(event) => setActionFilter(event.target.value)}
              >
                <option value="">Todas as ações</option>
                {actions.map((action) => (
                  <option key={action} value={action}>
                    {actionLabels[action] ?? action}
                  </option>
                ))}
              </select>
              <select
                aria-label="Filtrar por módulo"
                value={entityFilter}
                onChange={(event) => setEntityFilter(event.target.value)}
              >
                <option value="">Todos os módulos</option>
                {entities.map((entity) => (
                  <option key={entity} value={entity}>
                    {entityLabels[entity] ?? entity}
                  </option>
                ))}
              </select>
            </div>
            <span className="toolbar-count" role="status">
              {logs.length < LATEST
                ? plural(filteredLogs.length, "evento", "eventos")
                : hasFilters
                  ? `${filteredLogs.length} dos ${LATEST} mais recentes`
                  : `${LATEST} eventos mais recentes`}
            </span>
          </div>
        )}

        {loading ? (
          <LoadingState label="Carregando auditoria" rows={9} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar a auditoria" message={error} onRetry={() => void load()} />
        ) : logs.length === 0 ? (
          <EmptyState title="Nenhum evento registrado">
            Cada criação, alteração ou exclusão feita na empresa passa a aparecer aqui, com autor e horário.
          </EmptyState>
        ) : filteredLogs.length === 0 ? (
          <EmptyState
            title="Nada encontrado com estes filtros"
            action={hasFilters && <button type="button" className="ghost" onClick={clearFilters}>Mostrar tudo</button>}
          >
            {logs.length === LATEST && `A busca olha só os ${LATEST} eventos mais recentes. `}
            Mude a busca, a ação ou o módulo para ver outros eventos.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Pessoa</th>
                  <th>Ação</th>
                  <th>Módulo</th>
                  <th>Registro</th>
                </tr>
              </thead>
              <tbody>
                {filteredLogs.map((log) => {
                  const createdAt = new Date(log.created_at);

                  return (
                    <tr key={log.id}>
                      <td className="num-date">
                        {createdAt.toLocaleDateString("pt-BR")}
                        <small className="cell-subtitle">
                          {createdAt.toLocaleTimeString("pt-BR", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </small>
                      </td>
                      <td>
                        {log.actor_id
                          ? actorNames.get(log.actor_id) ?? "Usuário removido"
                          : "Sistema"}
                      </td>
                      <td>
                        <Badge tone={actionTones[log.action] ?? "neutral"}>
                          {actionLabels[log.action] ?? log.action}
                        </Badge>
                      </td>
                      <td className="cell-muted">{entityLabels[log.entity_type] ?? log.entity_type}</td>
                      <td className="cell-wide">
                        <strong>{describeLog(log)}</strong>
                      </td>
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
