// TSX · AITransactionDialog.tsx · describe a transaction, review it, then create it · React
import { useEffect, useMemo, useRef, useState } from "react";
import { DateInput } from "./DateInput";
import { Badge, Dialog, Flow, Notice, refuseField, Segmented, type BadgeTone } from "./ui";
import { inCents, parseMoney } from "../lib/money";
import { ALREADY_SAVED, isSame, LEFT_UNSURE, useCreateOnce, type NewRow, type Row } from "../lib/createOnce";
import { settledNow } from "../lib/dates";
import { supabase } from "../lib/supabase";

type Account = { id: string; name: string };
type Category = { id: string; name: string; type: "income" | "expense" | "both" };
type CostCenter = { id: string; name: string };
type Partner = {
  id: string;
  name: string;
  kind: "customer" | "supplier" | "both";
  active: boolean;
};
type TransactionTag = { id: string; name: string };

type Draft = {
  type: "income" | "expense" | null;
  description: string;
  amount: number | null;
  due_date: string;
  status: "paid" | "pending";
  account_id: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  partner_id: string | null;
  tag_ids: string[];
  confidence: "high" | "medium" | "low";
  summary: string;
  warnings: string[];
};

type Props = {
  open: boolean;
  companyId: string;
  canManage: boolean;
  accounts: Account[];
  categories: Category[];
  costCenters: CostCenter[];
  partners: Partner[];
  tags: TransactionTag[];
  onClose: () => void;
  /** With an empty id, only reads the list again. */
  onCreated: (id: string) => Promise<void>;
  /** Something to say above the list, with this window already closed. */
  onNotice: (message: string) => void;
};

const examples = [
  "Paguei R$ 189,90 de internet hoje pela conta Nubank",
  "Recebi R$ 850 do João hoje",
  "Comprei R$ 320 de insumos hoje",
];

const confidenceCopy: Record<Draft["confidence"], { label: string; tone: BadgeTone }> = {
  high: { label: "Confiança alta", tone: "success" },
  medium: { label: "Confiança média", tone: "info" },
  low: { label: "Revisar com atenção", tone: "warning" },
};

function localToday() {
  const date = new Date();
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(
    date.getDate(),
  ).padStart(2, "0")}`;
}

function moneyInput(value: number | null) {
  if (value === null) return "";
  // The AI may answer with a division, such as a third of 100.
  return String(inCents(value) / 100).replace(".", ",");
}

function parseAmount(value: string) {
  const parsed = parseMoney(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function friendlyError(message: string) {
  const normalized = message.toLocaleLowerCase("pt-BR");

  if (
    normalized.includes("get_ai_transaction_context") ||
    normalized.includes("create_transaction_with_tags")
  ) {
    return "A criação por IA ainda não foi ativada nesta instalação. Peça ao administrador para aplicar a atualização 20261029_016 do banco de dados.";
  }

  if (
    normalized.includes("user message is required") ||
    normalized.includes("text is required")
  ) {
    return "O serviço da Valora IA precisa ser atualizado para criar lançamentos. Avise o administrador do sistema.";
  }

  if (normalized.includes("rate limit") || normalized.includes("429")) {
    return "A Valora IA atingiu temporariamente o limite de solicitações. Tente novamente em instantes.";
  }

  return message;
}

const UNTAGGED = "O lançamento foi criado, mas nem todas as tags foram salvas. Confira em “Tags e anexos”, no menu do lançamento.";

export function AITransactionDialog({
  open,
  companyId,
  canManage,
  accounts,
  categories,
  costCenters,
  partners,
  tags,
  onClose,
  onCreated,
  onNotice,
}: Props) {
  const [text, setText] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [amountText, setAmountText] = useState("");
  const [analyzing, setAnalyzing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  /** How the analysis goes, for who does not see it: the focus stays in the text. */
  const [progress, setProgress] = useState("");
  // The answer to what was asked before the window was closed is not for what is in it now.
  const latestAsk = useRef(0);
  const working = analyzing || saving;
  /** The tags go after the entry, which can turn out to be the one of an earlier try: each one with the tags it had. */
  const tries = useRef<Array<{ sent: NewRow; tagIds: string[] }>>([]);
  const earlierTags = (row: Row) => tries.current.find(({ sent }) => sent.id === row.id && isSame(sent, row))?.tagIds ?? [];
  const leftUntagged = useRef(false);
  const creating = useCreateOnce(
    async (row) => {
      leftUntagged.current = !(await addTags(row, earlierTags(row)));
      await onCreated("");
    },
    (message) => {
      const tagged = tries.current.some(({ tagIds }) => tagIds.length > 0);
      const about = message === LEFT_UNSURE ? (tagged ? " Se ele estiver lá, confira também as tags." : "") : leftUntagged.current ? ` ${UNTAGGED}` : "";
      onNotice(message + about);
    },
  );

  /** Whether all of them were saved. One that is there already came with an earlier try. */
  async function addTags(row: Row, tagIds: string[]) {
    const links = await Promise.all(
      tagIds.map((tag_id) => supabase!.from("transaction_tag_links").insert({ company_id: companyId, transaction_id: row.id, tag_id })),
    );
    return links.every(({ error: linkError }) => !linkError || linkError.code === "23505");
  }

  useEffect(() => {
    latestAsk.current += 1;
    creating.restart();
    if (!open) return;
    setText("");
    setDraft(null);
    setAmountText("");
    setAnalyzing(false);
    setSaving(false);
    setError("");
    setProgress("");
  }, [open]);

  const visibleCategories = useMemo(
    () =>
      !draft?.type
        ? categories
        : categories.filter(
            (item) => item.type === draft.type || item.type === "both",
          ),
    [categories, draft?.type],
  );

  const visiblePartners = useMemo(
    () =>
      !draft?.type
        ? partners.filter((item) => item.active)
        : partners.filter(
            (item) =>
              item.active &&
              (item.kind === "both" ||
                (draft.type === "income" && item.kind === "customer") ||
                (draft.type === "expense" && item.kind === "supplier")),
          ),
    [partners, draft?.type],
  );

  // What is saved is what the fields show: a suggestion that this window does not offer is left out.
  const offered = (items: Array<{ id: string }>, id: string | null | undefined) =>
    items.some((item) => item.id === id) ? id ?? "" : "";
  const accountId = offered(accounts, draft?.account_id);
  const categoryId = offered(visibleCategories, draft?.category_id);
  const costCenterId = offered(costCenters, draft?.cost_center_id);
  const partnerId = offered(visiblePartners, draft?.partner_id);

  async function analyze() {
    if (!supabase || !companyId || working) return;

    const clean = text.trim();
    if (!clean) {
      setError("Descreva o lançamento que você quer criar.");
      return;
    }

    const ask = ++latestAsk.current;
    setAnalyzing(true);
    setError("");
    setProgress("Analisando…");

    const { data, error: invokeError } = await supabase.functions.invoke(
      "valora-ai",
      {
        body: {
          mode: "transaction_draft",
          companyId,
          text: clean,
          today: localToday(),
        },
      },
    );

    if (invokeError || !data?.draft) {
      let message =
        invokeError?.message ||
        data?.error ||
        "A Valora IA não conseguiu preparar o lançamento.";

      const response = (invokeError as { context?: Response } | null)?.context;
      if (response) {
        try {
          const body = await response.clone().json();
          if (body?.error) message = body.error;
        } catch {
          // Keep the original Functions error.
        }
      }
      if (ask !== latestAsk.current) return;

      setError(friendlyError(String(message)));
      setAnalyzing(false);
      setProgress("");
      return;
    }

    if (ask !== latestAsk.current) return;

    const next = data.draft as Draft;
    setDraft({
      ...next,
      tag_ids: Array.isArray(next.tag_ids) ? next.tag_ids : [],
      warnings: Array.isArray(next.warnings) ? next.warnings : [],
      due_date: next.due_date || localToday(),
      status: next.status === "paid" ? "paid" : "pending",
    });
    setAmountText(moneyInput(next.amount));
    setAnalyzing(false);
    setProgress("Sugestão pronta. Revise antes de criar.");
  }

  function toggleTag(tagId: string) {
    if (!draft) return;

    const selected = draft.tag_ids.includes(tagId);
    setDraft({
      ...draft,
      tag_ids: selected
        ? draft.tag_ids.filter((id) => id !== tagId)
        : [...draft.tag_ids, tagId],
    });
  }

  async function createTransaction(dialog: HTMLElement | null) {
    if (!supabase || !draft || !canManage || saving) return;

    const amount = parseAmount(amountText);

    if (!draft.type) {
      setError("Escolha se o lançamento é uma receita ou despesa.");
      return;
    }

    if (!draft.description.trim()) {
      setError("Informe uma descrição.");
      if (dialog) refuseField(dialog, "description");
      return;
    }

    if (!amount) {
      setError("Informe um valor válido.");
      if (dialog) refuseField(dialog, "amount");
      return;
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.due_date) || draft.due_date < "1900") {
      setError("Informe uma data válida.");
      if (dialog) refuseField(dialog, "date");
      return;
    }

    setSaving(true);
    setError("");

    const tagIds = [...new Set(draft.tag_ids.filter((id) => offered(tags, id)))];
    const entry = {
      company_id: companyId,
      type: draft.type,
      description: draft.description.trim(),
      amount,
      due_date: draft.due_date,
      status: draft.status,
      paid_at: draft.status === "paid" ? settledNow() : null,
      account_id: accountId || null,
      category_id: categoryId || null,
      cost_center_id: costCenterId || null,
      partner_id: partnerId || null,
    };
    const made = await creating.create("transactions", (id) => {
      tries.current.push({ sent: { ...entry, id }, tagIds });
      return [{ ...entry, id }];
    });

    if (!made.saved) {
      setError(friendlyError(made.refused));
      setSaving(false);
      return;
    }

    const tagged = await addTags(made.row, made.as === "other" ? earlierTags(made.row) : tagIds);
    tries.current = [];

    // Until the window closes, there is nothing to press again.
    await onCreated(made.row.id);
    setSaving(false);
    onClose();
    const notices = [made.as === "other" && ALREADY_SAVED, !tagged && UNTAGGED].filter(Boolean);
    if (notices.length) onNotice(notices.join(" "));
  }

  const confidence = draft ? confidenceCopy[draft.confidence] ?? confidenceCopy.medium : null;

  return (
    <Dialog
      open={open}
      title="Criar lançamento com IA"
      description="Descreva a movimentação como você falaria. Nada é salvo sem a sua confirmação."
      busy={saving}
      closeOnBackdrop={!text.trim() && !draft}
      onClose={onClose}
      note={draft ? undefined : "A IA usa os dados e o histórico desta empresa para sugerir os campos."}
      actions={
        <>
          <button type="button" className="ghost" onClick={onClose} disabled={saving}>
            Cancelar
          </button>
          {draft ? (
            <button
              type="button"
              className="primary"
              onClick={(event) => void createTransaction(event.currentTarget.closest<HTMLElement>('[aria-modal="true"]'))}
              disabled={!canManage || working}
              aria-busy={saving || undefined}
            >
              {saving ? "Criando…" : "Criar lançamento"}
            </button>
          ) : (
            <button
              type="button"
              className="primary"
              onClick={() => void analyze()}
              disabled={working || !text.trim()}
              aria-busy={analyzing || undefined}
            >
              {analyzing ? "Analisando…" : "Preparar lançamento"}
            </button>
          )}
        </>
      }
    >
      <p className="visually-hidden" role="status">{progress}</p>
      <div className="ai-prompt">
        <label htmlFor="ai-transaction-text" className="field-label">O que aconteceu?</label>
        <textarea
          id="ai-transaction-text"
          data-autofocus
          aria-describedby="ai-transaction-hint"
          value={text}
          onChange={(event) => setText(event.target.value)}
          rows={draft ? 2 : 3}
          maxLength={2000}
          readOnly={working}
          onKeyDown={(event) => {
            if (
              event.key === "Enter" &&
              !event.shiftKey &&
              !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              void analyze();
            }
          }}
        />
        <div className="ai-prompt-row">
          <small id="ai-transaction-hint">Enter analisa · Shift + Enter quebra a linha</small>
          {draft && (
            <button
              type="button"
              className="text-button"
              onClick={() => void analyze()}
              disabled={working || !text.trim()}
              aria-busy={analyzing || undefined}
            >
              {analyzing ? "Analisando…" : "Analisar novamente"}
            </button>
          )}
        </div>
      </div>

      {!draft && (
        <div className="ai-prompt-examples">
          <span className="field-label" id="ai-examples-label">Exemplos para começar</span>
          <div role="group" aria-labelledby="ai-examples-label">
            {examples.map((example) => (
              <button type="button" key={example} onClick={() => setText(example)} disabled={analyzing}>
                {example}
              </button>
            ))}
          </div>
        </div>
      )}

      {error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}

      {draft && confidence && (
        <section className="ai-review" aria-labelledby="ai-review-title">
          <div className="ai-review-heading">
            <h3 id="ai-review-title">Revise antes de criar</h3>
            <Badge tone={confidence.tone}>{confidence.label}</Badge>
          </div>
          {draft.summary && <p className="dialog-text">{draft.summary}</p>}

          {draft.warnings.length > 0 && (
            <Notice tone="warning" title="Confira estes pontos">
              <ul className="plain-list">
                {draft.warnings.map((warning) => <li key={warning}>{warning}</li>)}
              </ul>
            </Notice>
          )}

          <div className="form-grid">
            <div className="field col-12">
              <span className="field-label">Tipo</span>
              <Segmented<"expense" | "income" | "">
                label="Tipo"
                value={draft.type ?? ""}
                options={[
                  { value: "expense", label: <Flow type="expense" /> },
                  { value: "income", label: <Flow type="income" /> },
                ]}
                onChange={(type) => { if (type) setDraft({ ...draft, type }); }}
              />
            </div>

            <label className="col-12">
              Descrição
              <input
                data-field="description"
                value={draft.description}
                onChange={(event) =>
                  setDraft({ ...draft, description: event.target.value })
                }
                maxLength={180}
              />
            </label>

            <label className="col-4">
              Valor
              <span className="input-group">
                <span aria-hidden="true">R$</span>
                <input
                  data-field="amount"
                  value={amountText}
                  onChange={(event) => setAmountText(event.target.value)}
                  placeholder="0,00"
                  inputMode="decimal"
                />
              </span>
            </label>

            <label className="col-4">
              Data
              <DateInput
                data-field="date"
                value={draft.due_date}
                onChange={(due_date) => setDraft({ ...draft, due_date })}
              />
            </label>

            <label className="col-4">
              Situação
              <select
                value={draft.status}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    status: event.target.value as "paid" | "pending",
                  })
                }
              >
                <option value="paid">Pago / recebido</option>
                <option value="pending">Pendente</option>
              </select>
            </label>

            <label className="col-6">
              Categoria
              <select
                value={categoryId}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    category_id: event.target.value || null,
                  })
                }
              >
                <option value="">Sem categoria</option>
                {visibleCategories.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            <label className="col-6">
              Conta
              <select
                value={accountId}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    account_id: event.target.value || null,
                  })
                }
              >
                <option value="">Sem conta</option>
                {accounts.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            <label className="col-6">
              {draft.type === "income" ? "Cliente" : "Fornecedor"}
              <select
                value={partnerId}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    partner_id: event.target.value || null,
                  })
                }
              >
                <option value="">Sem vínculo</option>
                {visiblePartners.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            <label className="col-6">
              Centro de custo
              <select
                value={costCenterId}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    cost_center_id: event.target.value || null,
                  })
                }
              >
                <option value="">Sem centro de custo</option>
                {costCenters.map((item) => (
                  <option key={item.id} value={item.id}>{item.name}</option>
                ))}
              </select>
            </label>

            {tags.length > 0 && (
              <div className="field col-12">
                <span className="field-label" id="ai-tags-label">Tags</span>
                <div className="chip-list" role="group" aria-labelledby="ai-tags-label">
                  {tags.map((tag) => (
                    <button
                      type="button"
                      key={tag.id}
                      className="chip"
                      aria-pressed={draft.tag_ids.includes(tag.id)}
                      onClick={() => toggleTag(tag.id)}
                    >
                      {tag.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </Dialog>
  );
}
