import { InterfaceIcon } from "./InterfaceIcon";

import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  AIOperationCard,
  type AIOperationAction,
  type AIActionStatus,
} from "./AIOperationCard";
import { useCompany } from "../contexts/CompanyContext";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import { Badge, Glass, LoadErrorState, LoadingState, Notice, PageHeader, Segmented, plural, type BadgeTone } from "./ui";

type Conversation = {
  id: string;
  title: string;
  created_at: string;
  updated_at: string;
};

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
  metadata: Record<string, unknown>;
  created_at: string;
};

type AIRequestMessage = {
  role: "user" | "assistant";
  content: string;
};

type RetryRequest = {
  conversationId: string;
  messages: AIRequestMessage[];
};

type AIActionLog = {
  id: string;
  conversation_id: string | null;
  action_type: "create_transaction" | "create_recurrence";
  status: AIActionStatus;
  summary: string;
  payload: Record<string, unknown>;
  entity_type: string | null;
  entity_id: string | null;
  error_message: string | null;
  created_at: string;
  confirmed_at: string | null;
};

type NamedItem = {
  id: string;
  name: string;
};

const suggestions = [
  { kind: "Consulta", icon: "chart", text: "Quanto gastei com alimentação nos últimos 90 dias?" },
  { kind: "Lançamento", icon: "transactions", text: "Paguei R$ 189,90 de internet hoje pelo Nubank" },
  { kind: "Conta a pagar", icon: "payable", text: "Crie uma conta a pagar de R$ 780 para sexta-feira" },
  { kind: "Recorrência", icon: "repeat", text: "Cadastre uma despesa mensal de R$ 99 com software" },
] as const;

const actionStatusTone: Record<AIActionStatus, BadgeTone> = {
  proposed: "warning",
  confirmed: "success",
  cancelled: "neutral",
  failed: "danger",
};

/** Conversations arrive newest first; the headings only tell how recent each block is. */
function groupByDate(items: Conversation[]) {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysAgo = (days: number) => today.getTime() - days * 86_400_000;
  const groups = [
    { label: "Hoje", from: daysAgo(0), items: [] as Conversation[] },
    { label: "Ontem", from: daysAgo(1), items: [] as Conversation[] },
    { label: "Últimos 7 dias", from: daysAgo(7), items: [] as Conversation[] },
    { label: "Anteriores", from: -Infinity, items: [] as Conversation[] },
  ];

  for (const item of items) {
    const time = new Date(item.updated_at).getTime();
    groups.find((group) => time >= group.from)?.items.push(item);
  }

  return groups.filter((group) => group.items.length > 0);
}

function conversationTitle(text: string) {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length > 54 ? clean.slice(0, 54).trim() + "…" : clean;
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function localToday() {
  const date = new Date();
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function actionStatusLabel(status: AIActionStatus) {
  if (status === "confirmed") return "Confirmada";
  if (status === "cancelled") return "Cancelada";
  if (status === "failed") return "Falhou";
  return "Aguardando";
}

function friendlyAIError(message: string, code?: string) {
  const normalized = message.toLocaleLowerCase("pt-BR");

  if (
    code === "AI_TEMPORARILY_UNAVAILABLE" ||
    normalized.includes("503") ||
    normalized.includes("high demand") ||
    normalized.includes("overloaded") ||
    normalized.includes("temporarily unavailable")
  ) {
    return "A Valora IA está temporariamente sobrecarregada. Aguarde alguns instantes e tente novamente.";
  }

  if (code === "AI_RATE_LIMIT" || normalized.includes("429")) {
    return "A Valora IA atingiu temporariamente o limite de solicitações. Aguarde alguns instantes e tente novamente.";
  }

  if (code === "AI_PROVIDER_UNREACHABLE") {
    return "Não foi possível conectar ao serviço de IA. Verifique sua conexão e tente novamente.";
  }

  return message;
}

/** The message field covers the foot of the conversation: with its real height and the room above it, the CSS stops a focused button in sight. */
function measureDock(dock: HTMLDivElement) {
  const conversation = dock.parentElement as HTMLElement;
  const observer = new ResizeObserver(() => {
    conversation.style.setProperty("--ai-dock", `${dock.offsetHeight}px`);
    conversation.style.setProperty("--ai-room", `${conversation.clientHeight - dock.offsetHeight}px`);
  });
  observer.observe(dock);
  observer.observe(conversation);
  return () => observer.disconnect();
}

export function ValoraAIPage() {
  const { activeCompany, activeRole } = useCompany();
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState<string | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [question, setQuestion] = useState("");
  const [loadingConversations, setLoadingConversations] = useState(true);
  const [conversationsFailed, setConversationsFailed] = useState(false);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [messagesFailed, setMessagesFailed] = useState(false);
  const [sending, setSending] = useState(false);
  const [deletingConversationId, setDeletingConversationId] = useState<string | null>(null);
  const [pendingConversationDelete, setPendingConversationDelete] = useState<Conversation | null>(null);
  const [retryRequest, setRetryRequest] = useState<RetryRequest | null>(null);
  const [historyView, setHistoryView] = useState<"conversations" | "actions">("conversations");
  const [actionLogs, setActionLogs] = useState<AIActionLog[]>([]);
  const [actionBusyId, setActionBusyId] = useState("");
  const [accounts, setAccounts] = useState<NamedItem[]>([]);
  const [categories, setCategories] = useState<NamedItem[]>([]);
  const [costCenters, setCostCenters] = useState<NamedItem[]>([]);
  const [partners, setPartners] = useState<NamedItem[]>([]);
  const [tags, setTags] = useState<NamedItem[]>([]);
  const [error, setError] = useState("");
  const endRef = useRef<HTMLDivElement | null>(null);

  const canManage = activeRole === "owner" || activeRole === "admin";

  async function loadConversations(selectFirst = false) {
    if (!supabase || !activeCompany) return;

    setLoadingConversations(true);
    setConversationsFailed(false);

    const { data, error: queryError } = await supabase
      .from("ai_conversations")
      .select("id, title, created_at, updated_at")
      .eq("company_id", activeCompany.id)
      .order("updated_at", { ascending: false })
      .limit(30);

    if (queryError) {
      setConversationsFailed(true);
      setLoadingConversations(false);
      return;
    }

    const items = (data ?? []) as Conversation[];
    setConversations(items);
    setLoadingConversations(false);

    if (selectFirst && items[0]) {
      setActiveConversationId(items[0].id);
    }
  }

  async function loadActionHistory() {
    if (!supabase || !activeCompany) return;

    const { data, error: historyError } = await supabase
      .from("ai_action_logs")
      .select(
        "id, conversation_id, action_type, status, summary, payload, entity_type, entity_id, error_message, created_at, confirmed_at",
      )
      .eq("company_id", activeCompany.id)
      .order("created_at", { ascending: false })
      .limit(100);

    if (!historyError) {
      setActionLogs((data ?? []) as AIActionLog[]);
    }
  }

  async function loadActionNames() {
    if (!supabase || !activeCompany) return;

    const client = supabase;
    const companyId = activeCompany.id;
    const [accountResult, categoryResult, centerResult, partnerResult, tagResult] =
      await Promise.all([
        supabase
          .from("financial_accounts")
          .select("id, name")
          .eq("company_id", companyId)
          .eq("active", true)
          .order("name"),
        supabase
          .from("categories")
          .select("id, name")
          .eq("company_id", companyId)
          .eq("active", true)
          .order("name"),
        supabase
          .from("cost_centers")
          .select("id, name")
          .eq("company_id", companyId)
          .eq("active", true)
          .order("name"),
        readRows<NamedItem>((from, to) =>
          client
            .from("business_partners")
            .select("id, name", { count: "exact" })
            .eq("company_id", companyId)
            .eq("active", true)
            .order("name")
            .order("id")
            .range(from, to),
        ),
        supabase
          .from("transaction_tags")
          .select("id, name")
          .eq("company_id", companyId)
          .order("name"),
      ]);

    if (!accountResult.error) setAccounts((accountResult.data ?? []) as NamedItem[]);
    if (!categoryResult.error) setCategories((categoryResult.data ?? []) as NamedItem[]);
    if (!centerResult.error) setCostCenters((centerResult.data ?? []) as NamedItem[]);
    if (!partnerResult.error) setPartners(partnerResult.data);
    if (!tagResult.error) setTags((tagResult.data ?? []) as NamedItem[]);
  }

  async function loadMessages(conversationId: string) {
    if (!supabase) return;

    setLoadingMessages(true);
    setMessagesFailed(false);
    setError("");

    const { data, error: queryError } = await supabase
      .from("ai_messages")
      .select("id, role, content, metadata, created_at")
      .eq("conversation_id", conversationId)
      .order("created_at", { ascending: true });

    if (queryError) {
      setMessagesFailed(true);
    } else {
      setMessages((data ?? []) as Message[]);
    }

    setLoadingMessages(false);
  }

  useEffect(() => {
    setActiveConversationId(null);
    setMessages([]);
    setMessagesFailed(false);
    setConversations([]);
    setQuestion("");
    setRetryRequest(null);
    setHistoryView("conversations");
    setActionLogs([]);
    setError("");
    void loadConversations(false);
    void loadActionHistory();
    void loadActionNames();
  }, [activeCompany?.id]);

  useEffect(() => {
    if (!activeConversationId) {
      setMessages([]);
      return;
    }

    void loadMessages(activeConversationId);
  }, [activeConversationId]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [messages, sending]);

  const hasMessages = messages.length > 0;
  const pendingActions = actionLogs.filter((item) => item.status === "proposed");
  const pendingElsewhere = pendingActions.filter(
    (item) => item.conversation_id !== activeConversationId,
  );

  const conversationMap = useMemo(
    () => new Map(conversations.map((item) => [item.id, item])),
    [conversations],
  );

  const actionLogMap = useMemo(
    () => new Map(actionLogs.map((item) => [item.id, item])),
    [actionLogs],
  );

  const actionNames = useMemo(
    () => ({
      accounts: new Map(accounts.map((item) => [item.id, item.name])),
      categories: new Map(categories.map((item) => [item.id, item.name])),
      costCenters: new Map(costCenters.map((item) => [item.id, item.name])),
      partners: new Map(partners.map((item) => [item.id, item.name])),
      tags: new Map(tags.map((item) => [item.id, item.name])),
    }),
    [accounts, categories, costCenters, partners, tags],
  );

  function startNewConversation() {
    setActiveConversationId(null);
    setMessages([]);
    setMessagesFailed(false);
    setQuestion("");
    setRetryRequest(null);
    setError("");
  }

  function requestRemoveConversation(conversation: Conversation) {
    if (deletingConversationId) return;
    setPendingConversationDelete(conversation);
  }

  async function confirmRemoveConversation() {
    if (!supabase || !pendingConversationDelete || deletingConversationId) return;
    const conversation = pendingConversationDelete;
    setDeletingConversationId(conversation.id);

    const { error: deleteError } = await supabase
      .from("ai_conversations")
      .delete()
      .eq("id", conversation.id);

    if (deleteError) {
      setError(deleteError.message);
      setDeletingConversationId(null);
      setPendingConversationDelete(null);
      return;
    }

    if (activeConversationId === conversation.id) {
      startNewConversation();
    }

    setDeletingConversationId(null);
    setPendingConversationDelete(null);
    await loadConversations(false);
  }

  async function requestAIAnswer(
    conversationId: string,
    historyForAI: AIRequestMessage[],
  ) {
    if (!supabase) return false;

    const { data: aiData, error: invokeError } = await supabase.functions.invoke(
      "valora-ai",
      {
        body: {
          companyId: activeCompany?.id,
          conversationId,
          today: localToday(),
          messages: historyForAI,
        },
      },
    );

    if (invokeError || !aiData?.answer) {
      let message =
        invokeError?.message ||
        aiData?.error ||
        "A Valora IA não conseguiu responder agora.";
      let code = aiData?.code as string | undefined;

      const response = (invokeError as { context?: Response } | null)?.context;
      if (response) {
        try {
          const body = await response.clone().json();
          if (body?.error) message = body.error;
          if (body?.code) code = body.code;
        } catch {
          // Keep the original Functions error when the body is not JSON.
        }
      }

      setError(friendlyAIError(String(message), code));
      setRetryRequest({ conversationId, messages: historyForAI });
      return false;
    }

    const { data: savedAssistant, error: assistantSaveError } = await supabase
      .from("ai_messages")
      .insert({
        conversation_id: conversationId,
        company_id: activeCompany?.id,
        role: "assistant",
        content: String(aiData.answer),
        metadata: {
          model: aiData.model ?? null,
          fallback_used: aiData.fallbackUsed ?? false,
          generated_at: aiData.generatedAt ?? null,
          intent: aiData.intent ?? "query",
          action: aiData.action ?? null,
          ai_action_id: aiData.actionId ?? null,
          action_error: aiData.actionError ?? null,
        },
      })
      .select("id, role, content, metadata, created_at")
      .single();

    if (assistantSaveError || !savedAssistant) {
      setError(
        assistantSaveError?.message ||
          "A resposta foi gerada, mas não pôde ser salva no histórico.",
      );
      setRetryRequest(null);
      return false;
    }

    setMessages((current) => [...current, savedAssistant as Message]);
    if (aiData.actionId) {
      await loadActionHistory();
    }
    setRetryRequest(null);
    setError("");
    return true;
  }

  async function retryLastRequest() {
    if (!retryRequest || sending) return;

    setSending(true);
    setError("");

    await requestAIAnswer(retryRequest.conversationId, retryRequest.messages);

    setSending(false);
    await loadConversations(false);
  }

  async function ask(text: string) {
    if (!supabase || !activeCompany || sending) return;

    const clean = text.trim();
    if (!clean) return;

    if (clean.length > 5000) {
      setError("A pergunta é muito longa. Resuma para até 5.000 caracteres.");
      return;
    }

    setSending(true);
    setRetryRequest(null);
    setError("");
    setQuestion("");

    let conversationId = activeConversationId;
    let createdConversation = false;

    if (!conversationId) {
      const { data: conversation, error: createError } = await supabase
        .from("ai_conversations")
        .insert({
          company_id: activeCompany.id,
          title: conversationTitle(clean),
        })
        .select("id, title, created_at, updated_at")
        .single();

      if (createError || !conversation) {
        setError(createError?.message || "Não foi possível criar a conversa.");
        setSending(false);
        return;
      }

      conversationId = conversation.id;
      createdConversation = true;
      setActiveConversationId(conversation.id);
      setConversations((current) => [conversation as Conversation, ...current]);
    }

    if (!conversationId) {
      setError("Não foi possível preparar a conversa para a Valora IA.");
      setSending(false);
      return;
    }

    const optimisticUser: Message = {
      id: "temp-user-" + Date.now(),
      role: "user",
      content: clean,
      metadata: {},
      created_at: new Date().toISOString(),
    };

    const historyForAI = [
      ...messages.map((item) => ({
        role: item.role,
        content: item.content,
      })),
      { role: "user" as const, content: clean },
    ].slice(-12);

    setMessages((current) => [...current, optimisticUser]);

    const { data: savedUser, error: userSaveError } = await supabase
      .from("ai_messages")
      .insert({
        conversation_id: conversationId,
        company_id: activeCompany.id,
        role: "user",
        content: clean,
      })
      .select("id, role, content, metadata, created_at")
      .single();

    if (userSaveError || !savedUser) {
      setMessages((current) =>
        current.filter((item) => item.id !== optimisticUser.id),
      );
      setError(userSaveError?.message || "Não foi possível salvar sua pergunta.");
      setSending(false);
      return;
    }

    setMessages((current) =>
      current.map((item) =>
        item.id === optimisticUser.id ? (savedUser as Message) : item,
      ),
    );

    await requestAIAnswer(conversationId, historyForAI);

    setSending(false);
    await loadConversations(false);

    if (createdConversation) {
      setActiveConversationId(conversationId);
    }
  }

  async function confirmAIAction(actionId: string) {
    if (!supabase || !actionId || actionBusyId) return;

    setActionBusyId(actionId);
    setError("");

    const { data, error: actionError } = await supabase.rpc(
      "execute_ai_action",
      { p_action_id: actionId },
    );

    const result = data as
      | { success?: boolean; error?: string; entity_type?: string; entity_id?: string }
      | null;

    if (actionError || result?.success === false) {
      setError(
        result?.error ||
          actionError?.message ||
          "Não foi possível confirmar esta ação da Valora IA.",
      );
    }

    await loadActionHistory();
    await loadActionNames();
    setActionBusyId("");
  }

  async function cancelAIAction(actionId: string) {
    if (!supabase || !actionId || actionBusyId) return;

    setActionBusyId(actionId);
    setError("");

    const { error: cancelError } = await supabase.rpc("cancel_ai_action", {
      p_action_id: actionId,
    });

    if (cancelError) {
      setError(cancelError.message);
    }

    await loadActionHistory();
    setActionBusyId("");
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    void ask(question);
  }

  return (
    <>
      <PageHeader
        title="Valora IA"
        description="Pergunte sobre os números da empresa ou descreva um lançamento. Nada é registrado sem a sua confirmação."
      />

      <section className="panel ai-workspace">
        <aside className="ai-history" aria-label="Histórico da Valora IA">
          <button type="button" className="ghost ai-new-chat" onClick={startNewConversation}>
            <InterfaceIcon name="plus" /> Nova conversa
          </button>

          <Segmented
            className="ai-history-tabs"
            label="Histórico"
            value={historyView}
            onChange={setHistoryView}
            options={[
              { value: "conversations", label: "Conversas" },
              { value: "actions", label: "Ações IA", count: pendingActions.length },
            ]}
          />

          <div className="ai-history-list">
            {historyView === "conversations" ? (
              loadingConversations && conversations.length === 0 ? (
                <LoadingState label="Carregando conversas" shape="lines" rows={4} />
              ) : conversationsFailed ? (
                <div className="ai-history-empty">
                  <p>Não foi possível carregar suas conversas.</p>
                  <button type="button" className="text-button" onClick={() => void loadConversations(false)}>
                    Tentar novamente
                  </button>
                </div>
              ) : conversations.length === 0 ? (
                <p className="ai-history-empty">
                  Suas conversas ficam guardadas aqui, para retomar quando quiser.
                </p>
              ) : (
                groupByDate(conversations).map((group) => (
                  <div className="ai-history-group" key={group.label}>
                    <h2>{group.label}</h2>
                    <ul>
                      {group.items.map((conversation) => (
                        <li
                          className={
                            activeConversationId === conversation.id
                              ? "ai-conversation-item active"
                              : "ai-conversation-item"
                          }
                          key={conversation.id}
                        >
                          <button
                            type="button"
                            className="ai-conversation-open"
                            aria-current={activeConversationId === conversation.id ? "true" : undefined}
                            onClick={() => setActiveConversationId(conversation.id)}
                            title={conversation.title}
                          >
                            <strong>{conversation.title}</strong>
                            <span>
                              {group.label === "Hoje" || group.label === "Ontem"
                                ? formatTime(conversation.updated_at)
                                : new Date(conversation.updated_at).toLocaleDateString("pt-BR")}
                            </span>
                          </button>
                          <button
                            type="button"
                            className="icon-button ai-conversation-delete"
                            onClick={() => requestRemoveConversation(conversation)}
                            title="Excluir conversa"
                            aria-label={`Excluir conversa: ${conversation.title}`}
                          >
                            <InterfaceIcon name="trash" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
              )
            ) : actionLogs.length === 0 ? (
              <p className="ai-history-empty">
                Lançamentos e recorrências preparados pela IA aparecem aqui, com a situação de cada um.
              </p>
            ) : (
              <ul className="ai-action-list">
                {actionLogs.map((action) => (
                  <li key={action.id}>
                    <button
                      type="button"
                      className="ai-action-item"
                      disabled={!action.conversation_id}
                      onClick={() => {
                        if (action.conversation_id) {
                          setActiveConversationId(action.conversation_id);
                          setHistoryView("conversations");
                        }
                      }}
                    >
                      <InterfaceIcon name={action.action_type === "create_recurrence" ? "repeat" : "transactions"} />
                      <strong>
                        {action.summary ||
                          (action.action_type === "create_recurrence"
                            ? "Recorrência"
                            : "Lançamento")}
                      </strong>
                      <span>
                        <Badge tone={actionStatusTone[action.status]}>{actionStatusLabel(action.status)}</Badge>
                        {new Date(action.created_at).toLocaleDateString("pt-BR")}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </aside>

        <section className="ai-chat" aria-label="Conversa atual">
          <header className="ai-chat-topbar">
            <h2>
              {activeConversationId
                ? conversationMap.get(activeConversationId)?.title ?? "Conversa"
                : "Nova conversa"}
            </h2>
            <span title="As respostas usam somente os dados desta empresa">
              <InterfaceIcon name="shield" /> Dados da empresa
            </span>
          </header>

          {pendingElsewhere.length > 0 && historyView !== "actions" && (
            <div className="ai-pending">
              <InterfaceIcon name="lock" />
              <p>
                {plural(pendingElsewhere.length, "ação aguarda", "ações aguardam")} sua confirmação em outra conversa.
              </p>
              <button type="button" className="text-button" onClick={() => setHistoryView("actions")}>
                Ver ações
              </button>
            </div>
          )}

          <div className="ai-scroll" role="group" tabIndex={0} aria-label="Conversa com Valora IA">
            <div
              className="ai-messages"
              role="log"
              aria-label="Mensagens"
              aria-live="polite"
              aria-busy={loadingMessages}
            >
              <div className="ai-thread">
              {loadingMessages ? (
                <LoadingState label="Abrindo a conversa" shape="lines" rows={5} />
              ) : messagesFailed && !hasMessages ? (
                <LoadErrorState
                  title="Não foi possível abrir a conversa"
                  message="As mensagens continuam guardadas. Tente carregar de novo."
                  onRetry={() => { if (activeConversationId) void loadMessages(activeConversationId); }}
                />
              ) : !hasMessages ? (
                <div className="ai-welcome">
                  <div className="ai-mark" aria-hidden="true"><InterfaceIcon name="sparkle" /></div>
                  <h2>O que você quer saber ou registrar?</h2>
                  <p>
                    Consultas voltam como resposta. Quando o pedido muda dados, a Valora IA
                    mostra a proposta completa e espera você confirmar.
                  </p>

                  <div className="ai-suggestions">
                    {suggestions.map((suggestion) => (
                      <button
                        type="button"
                        key={suggestion.text}
                        onClick={() => void ask(suggestion.text)}
                        disabled={sending}
                      >
                        <span><InterfaceIcon name={suggestion.icon} /> {suggestion.kind}</span>
                        <strong>{suggestion.text}</strong>
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                messages.map((message) => {
                  const actionId =
                    message.role === "assistant" &&
                    typeof message.metadata?.ai_action_id === "string"
                      ? message.metadata.ai_action_id
                      : "";
                  const action =
                    message.role === "assistant" &&
                    message.metadata?.action &&
                    typeof message.metadata.action === "object"
                      ? (message.metadata.action as AIOperationAction)
                      : null;
                  const actionLog = actionId ? actionLogMap.get(actionId) : null;
                  const actionStatus =
                    actionLog?.status ??
                    (actionId ? "proposed" : null);
                  const actionErrorText =
                    message.role === "assistant" &&
                    typeof message.metadata?.action_error === "string"
                      ? message.metadata.action_error
                      : "";
                  const isAction = Boolean(action && actionId && actionStatus);

                  return (
                    <article className={"ai-message " + message.role} key={message.id}>
                      {message.role === "assistant" && (
                        <div className="ai-mark" aria-hidden="true"><InterfaceIcon name="sparkle" /></div>
                      )}
                      <div className="ai-message-body">
                        <div className="ai-message-author">
                          <strong>{message.role === "user" ? "Você" : "Valora IA"}</strong>
                          {message.role === "assistant" && (
                            <span>{isAction ? "Proposta de ação" : "Resposta"}</span>
                          )}
                          <time dateTime={message.created_at}>{formatTime(message.created_at)}</time>
                        </div>
                        <div className="ai-message-content">{message.content}</div>

                        {actionErrorText && (
                          <Notice tone="error" title="A ação não foi preparada">{actionErrorText}</Notice>
                        )}

                        {action && actionId && actionStatus && (
                          <AIOperationCard
                            action={action}
                            actionId={actionId}
                            status={actionStatus}
                            errorMessage={actionLog?.error_message}
                            names={actionNames}
                            canManage={canManage}
                            busy={actionBusyId === actionId}
                            onConfirm={() => void confirmAIAction(actionId)}
                            onCancel={() => void cancelAIAction(actionId)}
                          />
                        )}
                      </div>
                    </article>
                  );
                })
              )}

              {sending && (
                <article className="ai-message assistant">
                  <div className="ai-mark" aria-hidden="true"><InterfaceIcon name="sparkle" /></div>
                  <div className="ai-message-body">
                    <div className="ai-message-author"><strong>Valora IA</strong></div>
                    <p className="ai-thinking">
                      <span aria-hidden="true"><i /><i /><i /></span>
                      Analisando os dados financeiros
                    </p>
                  </div>
                </article>
              )}

              <div ref={endRef} />
              </div>
            </div>

            <div className="ai-dock" ref={measureDock}>
              {error && (
                <Notice
                  tone="error"
                  action={retryRequest && (
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => void retryLastRequest()}
                      disabled={sending}
                      aria-busy={sending || undefined}
                    >
                      Tentar novamente
                    </button>
                  )}
                >
                  {error}
                </Notice>
              )}

              <form className="ai-composer" onSubmit={submit}>
                <Glass />
                <textarea
                  aria-label="Mensagem para Valora IA"
                  aria-describedby="ai-composer-help"
                  value={question}
                  onChange={(event) => setQuestion(event.target.value)}
                  placeholder='Ex.: "Crie uma conta a pagar de R$ 780 para sexta-feira"'
                  maxLength={5000}
                  rows={2}
                  readOnly={sending}
                  onKeyDown={(event) => {
                    if (
                      event.key === "Enter" &&
                      !event.shiftKey &&
                      !event.nativeEvent.isComposing
                    ) {
                      event.preventDefault();
                      if (question.trim()) void ask(question);
                    }
                  }}
                />
                <button className="primary" disabled={sending || !question.trim()} aria-busy={sending || undefined}>
                  {!sending && <InterfaceIcon name="send" />} Enviar
                </button>
              </form>

              <p className="ai-disclaimer" id="ai-composer-help">
                Enter envia, Shift + Enter quebra a linha. A IA pode errar e não substitui orientação contábil, fiscal ou jurídica.
              </p>
            </div>
          </div>
        </section>
      </section>
      <ConfirmDialog
        open={Boolean(pendingConversationDelete)}
        title="Excluir conversa?"
        description={pendingConversationDelete ? `Você está prestes a excluir “${pendingConversationDelete.title}”.` : ""}
        warning="Essa ação é permanente e removerá o histórico desta conversa."
        confirmLabel="Excluir conversa"
        busy={Boolean(deletingConversationId)}
        onCancel={() => { if (!deletingConversationId) setPendingConversationDelete(null); }}
        onConfirm={() => void confirmRemoveConversation()}
      />
    </>
  );
}
