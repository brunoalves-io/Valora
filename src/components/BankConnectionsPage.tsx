// TSX · BankConnectionsPage.tsx · institutions, external accounts and their link to Valora · React
import { useEffect, useMemo, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useCompany } from "../contexts/CompanyContext";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { isDarkTheme } from "../lib/theme";
import { InterfaceIcon } from "./InterfaceIcon";
import { StatusIcon } from "./StatusIcon";
import {
  type BadgeTone,
  EmptyState,
  flowMoney,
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
  useSavedChoices,
} from "./ui";

type ProviderConfig = {
  provider: string;
  configured: boolean;
  includeSandbox: boolean;
  transactionWindowDays: number;
};

type BankConnection = {
  id: string;
  company_id: string;
  provider: string;
  provider_item_id: string;
  connector_id: string | null;
  institution_name: string;
  institution_logo_url: string | null;
  institution_primary_color: string | null;
  connection_type: "aggregation" | "open_finance" | "unknown";
  status: "pending" | "active" | "error" | "revoked";
  last_sync_at: string | null;
  last_successful_sync_at: string | null;
  last_error: string | null;
};

type ExternalAccount = {
  id: string;
  company_id: string;
  connection_id: string;
  provider_account_id: string;
  name: string;
  account_type: "bank" | "credit" | "other";
  subtype: string | null;
  number_masked: string | null;
  currency_code: string;
  balance: number | null;
  available_balance: number | null;
  local_account_id: string | null;
  updated_at: string;
};

type BankTransaction = {
  id: string;
  external_account_id: string;
  movement_type: "income" | "expense";
  status: "POSTED" | "PENDING" | "UNKNOWN";
  amount: number;
  description: string;
  transaction_date: string;
};

type LocalAccount = {
  id: string;
  name: string;
  active: boolean;
};

type SyncRun = {
  id: string;
  connection_id: string;
  status: "running" | "success" | "error";
  started_at: string;
  finished_at: string | null;
  accounts_synced: number;
  transactions_upserted: number;
  error_message: string | null;
};

type PluggyItem = {
  id?: string;
  status?: string;
  executionStatus?: string;
  parameter?: {
    type?: string;
    data?: string | null;
  } | null;
};

type PluggyConnectEventPayload = {
  event?: string;
  timestamp?: number;
  item?: PluggyItem;
};

type PluggyWidget = {
  init: () => void;
};

type PluggyWidgetOptions = {
  connectToken: string;
  updateItem?: string;
  includeSandbox?: boolean;
  forceOauthInBrowser?: boolean;
  theme?: "light" | "dark";
  onSuccess?: (data: { item?: PluggyItem }) => void | Promise<void>;
  onError?: (error: { message?: string; data?: { item?: PluggyItem } }) => void | Promise<void>;
  onEvent?: (payload: PluggyConnectEventPayload) => void | Promise<void>;
  onClose?: () => void | Promise<void>;
};

declare global {
  interface Window {
    PluggyConnect?: new (options: PluggyWidgetOptions) => PluggyWidget;
  }
}


function formatDateTime(value: string | null) {
  if (!value) return "Ainda não sincronizado";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Data indisponível";
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}

function accountTypeLabel(type: ExternalAccount["account_type"]) {
  if (type === "bank") return "Conta bancária";
  if (type === "credit") return "Cartão / crédito";
  return "Conta financeira";
}

function statusLabel(status: BankConnection["status"]) {
  if (status === "active") return "Conectada";
  if (status === "pending") return "Atualização pendente";
  if (status === "revoked") return "Revogada";
  return "Atenção";
}

const statusTone: Record<BankConnection["status"], BadgeTone> = {
  active: "success",
  pending: "warning",
  error: "danger",
  revoked: "neutral",
};

async function functionErrorMessage(error: unknown, fallback: string) {
  const candidate = error as { message?: string; context?: Response } | null;
  let message = candidate?.message || fallback;

  if (candidate?.context) {
    try {
      const body = await candidate.context.clone().json();
      if (body?.error) message = body.error;
    } catch {
      // Keep the original error.
    }
  }

  return message;
}

async function ensurePluggyScript() {
  if (window.PluggyConnect) return;

  const existing = document.querySelector<HTMLScriptElement>(
    'script[data-valora-pluggy="true"]',
  );

  if (existing) {
    await new Promise<void>((resolve, reject) => {
      if (window.PluggyConnect) {
        resolve();
        return;
      }

      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener("error", () => reject(new Error("SCRIPT_LOAD_FAILED")), {
        once: true,
      });
    });
    return;
  }

  await new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src =
      "https://cdn.pluggy.ai/pluggy-connect/v2.7.0/pluggy-connect.js";
    script.async = true;
    script.dataset.valoraPluggy = "true";
    script.onload = () => resolve();
    script.onerror = () => {
      // Left in the page, it would keep the next try waiting for it forever.
      script.remove();
      reject(new Error("SCRIPT_LOAD_FAILED"));
    };
    document.head.appendChild(script);
  });

  if (!window.PluggyConnect) {
    throw new Error("SCRIPT_LOAD_FAILED");
  }
}

/** Two banks can call their accounts the same: the number tells them apart. */
const nameOf = (account: ExternalAccount) =>
  account.name + (account.number_masked ? ` (${account.number_masked})` : "");

const listFormat = new Intl.ListFormat("pt-BR");

export function BankConnectionsPage() {
  const { activeCompany, activeRole } = useCompany();
  const canManage = activeRole === "owner" || activeRole === "admin";

  const [config, setConfig] = useState<ProviderConfig | null>(null);
  const [connections, setConnections] = useState<BankConnection[]>([]);
  const [externalAccounts, setExternalAccounts] = useState<ExternalAccount[]>([]);
  const [transactions, setTransactions] = useState<BankTransaction[]>([]);
  const [localAccounts, setLocalAccounts] = useState<LocalAccount[]>([]);
  const [syncRuns, setSyncRuns] = useState<SyncRun[]>([]);
  const [loading, setLoading] = useState(true);
  const [connecting, setConnecting] = useState(false);
  const [syncingId, setSyncingId] = useState("");
  const links = useSavedChoices<string>(activeCompany?.id);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [loadFailed, setLoadFailed] = useState(false);

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // What was linked since that read was asked for, which it may not know yet.
  const linkedMeanwhile = useRef(new Map<string, string | null>());

  async function loadData() {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const read = ++latestRead.current;
    linkedMeanwhile.current = new Map();

    setLoading(true);
    setError("");

    const companyId = activeCompany.id;

    const [
      configResult,
      connectionsResult,
      accountsResult,
      transactionResult,
      localAccountsResult,
      syncRunsResult,
    ] = await Promise.all([
      supabase.functions.invoke("open-finance", {
        body: { action: "config", companyId },
      }),
      supabase
        .from("bank_connections")
        .select("*")
        .eq("company_id", companyId)
        .order("updated_at", { ascending: false }),
      supabase
        .from("bank_connection_accounts")
        .select("*")
        .eq("company_id", companyId)
        .order("name"),
      readRows<BankTransaction>((from, to) =>
        client
          .from("bank_connection_transactions")
          .select("id, external_account_id, movement_type, status, amount, description, transaction_date", { count: "exact" })
          .eq("company_id", companyId)
          .order("transaction_date", { ascending: false })
          .order("id")
          .range(from, to),
      ),
      supabase
        .from("financial_accounts")
        .select("id, name, active")
        .eq("company_id", companyId)
        .order("name"),
      supabase
        .from("bank_sync_runs")
        .select("*")
        .eq("company_id", companyId)
        .order("started_at", { ascending: false })
        .limit(50),
    ]);
    if (read !== latestRead.current) return;

    if (configResult.error) {
      setConfig(null);
    } else {
      setConfig(configResult.data as ProviderConfig);
    }

    const schemaError =
      connectionsResult.error ||
      accountsResult.error ||
      transactionResult.error ||
      syncRunsResult.error;

    if (schemaError) {
      const message = schemaError.message.toLowerCase();
      if (
        message.includes("bank_connections") ||
        message.includes("bank_connection_accounts") ||
        message.includes("bank_connection_transactions")
      ) {
        setError(
          "As conexões bancárias ainda não foram ativadas no servidor do Valora.",
        );
      } else {
        setError("Não foi possível carregar as conexões bancárias.");
      }
    }

    setLoadFailed(Boolean(schemaError));
    setConnections((connectionsResult.data ?? []) as BankConnection[]);
    const linked = linkedMeanwhile.current;
    setExternalAccounts(
      ((accountsResult.data ?? []) as ExternalAccount[]).map((account) =>
        linked.has(account.id) ? { ...account, local_account_id: linked.get(account.id)! } : account,
      ),
    );
    setTransactions(transactionResult.data);
    setLocalAccounts((localAccountsResult.data ?? []) as LocalAccount[]);
    setSyncRuns((syncRunsResult.data ?? []) as SyncRun[]);
    setLoading(false);
  }

  useEffect(() => {
    setConnections([]);
    void loadData();
  }, [activeCompany?.id]);

  const transactionCounts = useMemo(() => {
    const result = new Map<string, number>();
    for (const transaction of transactions) {
      result.set(
        transaction.external_account_id,
        (result.get(transaction.external_account_id) ?? 0) + 1,
      );
    }
    return result;
  }, [transactions]);

  const latestTransactions = useMemo(() => {
    const result = new Map<string, BankTransaction>();
    for (const transaction of transactions) {
      if (!result.has(transaction.external_account_id)) {
        result.set(transaction.external_account_id, transaction);
      }
    }
    return result;
  }, [transactions]);

  const latestRunByConnection = useMemo(() => {
    const result = new Map<string, SyncRun>();
    for (const run of syncRuns) {
      if (!result.has(run.connection_id)) {
        result.set(run.connection_id, run);
      }
    }
    return result;
  }, [syncRuns]);

  const stats = useMemo(
    () => ({
      connections: connections.length,
      accounts: externalAccounts.length,
      linked: externalAccounts.filter((item) => item.local_account_id).length,
      transactions: transactions.length,
    }),
    [connections, externalAccounts, transactions],
  );

  async function invokeOpenFinance(body: Record<string, unknown>) {
    if (!supabase || !activeCompany) throw new Error("Valora não está conectado.");

    const { data, error: invokeError } = await supabase.functions.invoke(
      "open-finance",
      {
        body: {
          ...body,
          companyId: activeCompany.id,
        },
      },
    );

    if (invokeError) {
      throw new Error(
        await functionErrorMessage(
          invokeError,
          "Não foi possível concluir a operação bancária.",
        ),
      );
    }

    if (data?.error) throw new Error(String(data.error));
    return data;
  }

  async function registerItem(itemId: string) {
    setConnecting(true);
    setError("");
    setSuccess("");

    try {
      const result = await invokeOpenFinance({
        action: "register-item",
        itemId,
      });

      setSuccess(
        `Banco conectado. Recebemos ${plural(result?.accounts ?? 0, "conta", "contas")} e ${plural(result?.transactions ?? 0, "movimentação", "movimentações")}.`,
      );
      await loadData();
    } catch (registerError) {
      setError(
        registerError instanceof Error
          ? registerError.message
          : "A conexão foi autorizada, mas não foi possível sincronizar os dados.",
      );
    } finally {
      setConnecting(false);
    }
  }

  async function openConnectWidget(itemId?: string) {
    if (!canManage || connecting) return;

    setConnecting(true);
    setError("");
    setSuccess("");

    try {
      if (!config?.configured) {
        throw new Error(
          "A integração está pronta, mas as credenciais do provedor ainda não foram configuradas no Supabase.",
        );
      }

      const token = await invokeOpenFinance({
        action: "connect-token",
        itemId: itemId || undefined,
      });

      await ensurePluggyScript();

      if (!window.PluggyConnect) throw new Error("Não foi possível abrir o conector bancário.");

      const openedOauthUrls = new Set<string>();

      async function openOauthUrl(item?: PluggyItem) {
        const parameter = item?.parameter;
        const oauthUrl =
          parameter?.type === "oauth" && typeof parameter.data === "string"
            ? parameter.data.trim()
            : "";

        if (!oauthUrl || openedOauthUrls.has(oauthUrl)) return;

        openedOauthUrls.add(oauthUrl);

        try {
          await invoke("open_external_url", { url: oauthUrl });
        } catch (openError) {
          openedOauthUrls.delete(oauthUrl);
          throw new Error(
            openError instanceof Error
              ? openError.message
              : "Não foi possível abrir a autorização no navegador. Tente conectar de novo.",
          );
        }
      }

      const widget = new window.PluggyConnect({
        connectToken: token.accessToken,
        updateItem: itemId || undefined,
        includeSandbox: Boolean(token.includeSandbox),
        forceOauthInBrowser: true,
        theme: isDarkTheme() ? "dark" : "light",
        onEvent: async (payload) => {
          if (!payload?.item) return;

          try {
            await openOauthUrl(payload.item);
          } catch (openError) {
            setConnecting(false);
            setError(
              openError instanceof Error
                ? openError.message
                : "Não foi possível abrir a autorização bancária no navegador. Tente conectar de novo.",
            );
          }
        },
        onSuccess: async ({ item }) => {
          const connectedItemId = item?.id || itemId;
          if (!connectedItemId) {
            setConnecting(false);
            setError("O banco autorizou o acesso, mas a conexão não foi concluída. Tente conectar de novo.");
            return;
          }

          await registerItem(connectedItemId);
        },
        onError: ({ message }) => {
          setConnecting(false);
          setError(message || "A conexão bancária não foi concluída. Tente conectar de novo.");
        },
        onClose: () => {
          setConnecting(false);
        },
      });

      widget.init();
    } catch (connectError) {
      setConnecting(false);
      setError(
        connectError instanceof Error
          ? connectError.message
          : "Não foi possível iniciar a conexão bancária.",
      );
    }
  }

  async function syncConnection(connection: BankConnection) {
    if (!canManage || syncingId) return;

    setSyncingId(connection.id);
    setError("");
    setSuccess("");

    try {
      const result = await invokeOpenFinance({
        action: "sync",
        connectionId: connection.id,
      });

      setSuccess(
        `${connection.institution_name} sincronizado: ${plural(result?.accounts ?? 0, "conta", "contas")} e ${plural(result?.transactions ?? 0, "movimentação", "movimentações")}.`,
      );
      await loadData();
    } catch (syncError) {
      setError(
        syncError instanceof Error
          ? syncError.message
          : "Não foi possível sincronizar a instituição.",
      );
    } finally {
      setSyncingId("");
    }
  }

  async function linkLocalAccount(
    externalAccount: ExternalAccount,
    localAccountId: string,
  ) {
    if (!supabase || !activeCompany || !canManage) return;

    const client = supabase;
    const companyId = activeCompany.id;
    const linkedTo = localAccountId || null;
    setError("");
    setSuccess("");

    const { accepted, last } = await links.choose(
      externalAccount.id,
      localAccountId,
      async () => {
        const { data, error: linkError } = await client
          .from("bank_connection_accounts")
          .update({ local_account_id: linkedTo, updated_at: new Date().toISOString() })
          .eq("id", externalAccount.id)
          .eq("company_id", companyId)
          .select("id");
        return { error: linkError ?? (data.length > 0 ? null : { message: NO_ACCESS }) };
      },
      () => {
        linkedMeanwhile.current.set(externalAccount.id, linkedTo);
        setExternalAccounts((current) =>
          current.map((item) => (item.id === externalAccount.id ? { ...item, local_account_id: linkedTo } : item)),
        );
      },
    );
    if (!accepted || !last) return;

    setSuccess(
      localAccountId
        ? "Conta vinculada. As movimentações dela já podem ser conciliadas."
        : "Vínculo removido.",
    );
  }

  const firstLoad = loading && connections.length === 0;
  const nothingLoaded = loadFailed && !loading && connections.length === 0;
  const needAttention = connections.filter((item) => item.status !== "active").length;
  const refused = externalAccounts.filter((account) => links.refusal(account.id) !== undefined);
  const connectDisabled = connecting || !config?.configured;

  return (
    <>
      <PageHeader
        title="Conexões bancárias"
        actions={
          canManage && (
            <button
              type="button"
              className="primary"
              onClick={() => void openConnectWidget()}
              disabled={connectDisabled}
              aria-busy={connecting}
            >
              {!connecting && <span className="button-plus" aria-hidden="true">+</span>}
              {connecting ? "Abrindo conexão…" : "Conectar banco"}
            </button>
          )
        }
      />

      {error && !nothingLoaded && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
      {success && <Notice tone="success" onClose={() => setSuccess("")}>{success}</Notice>}
      {/* The last one, which stays in sight: what was saved does not hide what was not. */}
      {refused.length > 0 && (
        <Notice tone="error" onClose={links.forgetRefusals}>
          {`Não foi possível mudar o vínculo de ${listFormat.format(refused.map((account) => `“${nameOf(account)}”`))}. ${
            refused.some((account) => links.refusal(account.id) === NO_ACCESS)
              ? "Seu acesso a esta empresa mudou e não permite mais esta alteração. Fale com quem administra a empresa."
              : "Verifique sua internet e tente de novo."
          }`}
        </Notice>
      )}

      {!firstLoad && !nothingLoaded && !config && (
        <Notice
          tone="warning"
          title="Não foi possível verificar o serviço de conexão bancária"
          action={
            <button type="button" className="ghost" onClick={() => void loadData()} disabled={loading}>
              Tentar novamente
            </button>
          }
        >
          Os dados já recebidos continuam disponíveis, mas conectar e sincronizar bancos depende dele.
        </Notice>
      )}

      {!firstLoad && !nothingLoaded && config && !config.configured && (
        <Notice tone="info" title="A conexão com os bancos ainda não foi ativada">
          Quem administra esta instalação do Valora precisa concluir a ativação. Enquanto isso, você
          pode importar extratos em Conciliação bancária.
          <details className="disclosure">
            <summary>Detalhe técnico</summary>
            Provedor Pluggy: configure <code>PLUGGY_CLIENT_ID</code> e{" "}
            <code>PLUGGY_CLIENT_SECRET</code> nos secrets das Edge Functions do Supabase.
          </details>
        </Notice>
      )}

      {connections.length > 0 && (
        <MetricStrip label="Resumo das conexões">
          <Metric
            label="Instituições"
            value={stats.connections}
            tone={needAttention ? "warning" : "neutral"}
            note={
              needAttention
                ? `${plural(needAttention, "precisa", "precisam")} de atenção`
                : "Acesso em dia"
            }
          />
          <Metric label="Contas encontradas" value={stats.accounts} note="Contas e cartões" />
          <Metric
            label="Vinculadas ao Valora"
            value={`${stats.linked} de ${stats.accounts}`}
            note="Prontas para conciliar"
          />
          <Metric label="Movimentações" value={stats.transactions.toLocaleString("pt-BR")} />
        </MetricStrip>
      )}

      {firstLoad ? (
        <section className="panel">
          <LoadingState label="Carregando conexões bancárias" shape="lines" />
        </section>
      ) : nothingLoaded ? (
        <section className="panel">
          <LoadErrorState
            title="As conexões não foram carregadas"
            message={error}
            onRetry={() => void loadData()}
          />
        </section>
      ) : connections.length === 0 ? (
        <section className="panel">
          <EmptyState
            title="Nenhum banco conectado"
            action={
              canManage &&
              config?.configured && (
                <button
                  type="button"
                  className="ghost"
                  onClick={() => void openConnectWidget()}
                  disabled={connectDisabled}
                >
                  Conectar o primeiro banco
                </button>
              )
            }
          >
            {canManage
              ? "Ao conectar uma instituição, saldos e movimentações chegam sozinhos e ficam prontos para conciliar. A autorização acontece no ambiente do próprio banco."
              : "Quando um administrador conectar uma instituição, os saldos e as movimentações aparecem aqui."}
          </EmptyState>
        </section>
      ) : (
        connections.map((connection) => {
          const accounts = externalAccounts.filter(
            (item) => item.connection_id === connection.id,
          );
          const run = latestRunByConnection.get(connection.id);
          const syncing = syncingId === connection.id;

          return (
            <section
              className="panel panel--flush bank-connection"
              key={connection.id}
              aria-labelledby={`bank-institution-${connection.id}`}
              aria-busy={syncing}
            >
              <header className="bank-connection-header">
                <span
                  className="bank-logo"
                  aria-hidden="true"
                  style={
                    connection.institution_primary_color
                      ? { background: connection.institution_primary_color, color: "#ffffff" }
                      : undefined
                  }
                >
                  {connection.institution_logo_url && (
                    <img
                      src={connection.institution_logo_url}
                      alt=""
                      onError={(event) => {
                        event.currentTarget.hidden = true;
                      }}
                    />
                  )}
                  <span>{connection.institution_name.slice(0, 1).toUpperCase()}</span>
                </span>

                <div className="bank-institution">
                  <div className="bank-institution-title">
                    <h2 id={`bank-institution-${connection.id}`}>{connection.institution_name}</h2>
                    <span
                      className={`badge badge--${syncing ? "info" : statusTone[connection.status]} bank-status ${connection.status}`}
                      role="status"
                    >
                      {syncing ? "Sincronizando…" : statusLabel(connection.status)}
                    </span>
                  </div>
                  <p>
                    <span>
                      {connection.connection_type === "open_finance"
                        ? "Open Finance regulado"
                        : "Conector financeiro"}
                    </span>
                    <span>
                      {connection.last_successful_sync_at
                        ? `Sincronizado em ${formatDateTime(connection.last_successful_sync_at)}`
                        : "Ainda não sincronizado"}
                    </span>
                    {run?.status === "success" && (
                      <span>
                        Última leitura: {plural(run.accounts_synced, "conta", "contas")} e{" "}
                        {plural(run.transactions_upserted, "movimentação", "movimentações")}
                      </span>
                    )}
                  </p>
                </div>

                {canManage && (
                  <div className="bank-connection-actions">
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => void openConnectWidget(connection.provider_item_id)}
                      disabled={connectDisabled || Boolean(syncingId)}
                    >
                      Atualizar acesso
                    </button>
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => void syncConnection(connection)}
                      disabled={connectDisabled || Boolean(syncingId)}
                      aria-busy={syncing}
                    >
                      {!syncing && <InterfaceIcon name="sync" />}
                      {syncing ? "Sincronizando…" : "Sincronizar"}
                    </button>
                  </div>
                )}
              </header>

              {connection.last_error && (
                <Notice tone="warning" title="A conexão precisa de atenção">
                  {connection.last_error}
                </Notice>
              )}

              <div className="bank-external-accounts">
                {accounts.length === 0 ? (
                  <p className="empty-inline">Este banco ainda não enviou nenhuma conta.</p>
                ) : (
                  accounts.map((account) => {
                    const latest = latestTransactions.get(account.id);
                    const count = transactionCounts.get(account.id) ?? 0;
                    const linked = Boolean(account.local_account_id);

                    return (
                      <article
                        className="bank-external-account"
                        key={account.id}
                        aria-labelledby={`bank-account-${account.id}`}
                      >
                        <div className="bank-account-copy">
                          <h3 id={`bank-account-${account.id}`}>{account.name}</h3>
                          <small>
                            <span>{accountTypeLabel(account.account_type)}</span>
                            <span>{account.number_masked || "Número não informado"}</span>
                            <span>Moeda: {account.currency_code}</span>
                          </small>
                        </div>

                        <div className="bank-account-balance">
                          <span>Saldo informado</span>
                          <strong
                            className={
                              account.balance !== null && Number(account.balance) < 0
                                ? "is-negative"
                                : undefined
                            }
                          >
                            {account.balance === null
                              ? "Indisponível"
                              : money.format(Number(account.balance))}
                          </strong>
                        </div>

                        <div className="bank-account-footer">
                          <div className="bank-account-link">
                            <span className={linked ? "bank-link-status linked" : "bank-link-status"}>
                              <StatusIcon kind={linked ? "check" : "info"} />
                              <span>{linked ? "Vinculada ao Valora" : "Sem vínculo com o Valora"}</span>
                            </span>
                            <select
                              aria-label={`Conta do Valora para ${nameOf(account)}`}
                              value={links.shown(account.id, account.local_account_id ?? "")}
                              onChange={(event) =>
                                void linkLocalAccount(account, event.target.value)
                              }
                              disabled={!canManage}
                            >
                              <option value="">Não vinculada</option>
                              {localAccounts.map((local) => (
                                <option key={local.id} value={local.id}>
                                  {local.name}{local.active ? "" : " · inativa"}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="bank-account-latest">
                            <span>
                              Última movimentação
                              {count > 0 && ` · ${plural(count, "recebida", "recebidas")}`}
                            </span>
                            {latest ? (
                              <>
                                <strong>{latest.description}</strong>
                                <small>
                                  {new Intl.DateTimeFormat("pt-BR").format(
                                    new Date(latest.transaction_date + "T12:00:00"),
                                  )}{" "}
                                  · {flowMoney(latest.movement_type, Number(latest.amount))}
                                </small>
                              </>
                            ) : (
                              <small>Nenhuma recebida até agora.</small>
                            )}
                          </div>
                        </div>
                      </article>
                    );
                  })
                )}
              </div>
            </section>
          );
        })
      )}

      <PageNote>
        O Valora guarda apenas a identificação da conexão, contas mascaradas, saldos e movimentações.
        Senhas do banco, códigos de verificação e documentos do titular não são armazenados.
      </PageNote>
    </>
  );
}
