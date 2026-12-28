import type { ReactNode } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { StatusIcon } from "./StatusIcon";
import { money, Notice } from "./ui";

export type AITransactionDraft = {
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

export type AIRecurrenceDraft = {
  type: "income" | "expense" | null;
  description: string;
  amount: number | null;
  frequency: "weekly" | "monthly" | "yearly";
  interval_count: number;
  start_date: string;
  end_date: string | null;
  account_id: string | null;
  category_id: string | null;
  cost_center_id: string | null;
  partner_id: string | null;
  confidence: "high" | "medium" | "low";
  summary: string;
  warnings: string[];
};

export type AIOperationAction =
  | { type: "create_transaction"; draft: AITransactionDraft }
  | { type: "create_recurrence"; draft: AIRecurrenceDraft };

export type AIActionStatus = "proposed" | "confirmed" | "cancelled" | "failed";

type NameMaps = {
  accounts: Map<string, string>;
  categories: Map<string, string>;
  costCenters: Map<string, string>;
  partners: Map<string, string>;
  tags: Map<string, string>;
};

type Props = {
  action: AIOperationAction;
  actionId: string;
  status: AIActionStatus;
  errorMessage?: string | null;
  names: NameMaps;
  /** The records that were turned off: an action that uses one is refused, and lost. */
  turnedOff: Set<string>;
  canManage: boolean;
  /** Which of the two answers is being saved, if this action has one on its way. */
  busy?: "confirm" | "cancel";
  /** This action or another one is on its way: they go one at a time. */
  waiting: boolean;
  onConfirm: () => void;
  onCancel: () => void;
};


function formatDate(value: string | null | undefined) {
  if (!value) return "Não informado";
  return new Date(value + "T12:00:00").toLocaleDateString("pt-BR");
}

function Field({ label, children, empty }: { label: string; children: ReactNode; empty?: boolean }) {
  return (
    <div data-empty={empty || undefined}>
      <dt>{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function nameOrFallback(
  map: Map<string, string>,
  id: string | null,
  fallback: string,
) {
  // It has one, even if its name is not known here: it was deleted, or the names could not be read.
  return id ? map.get(id) ?? "Nome não encontrado" : fallback;
}

export function AIOperationCard({
  action,
  actionId,
  status,
  errorMessage,
  names,
  turnedOff,
  canManage,
  busy,
  waiting,
  onConfirm,
  onCancel,
}: Props) {
  const draft = action.draft;
  const transactionDraft =
    action.type === "create_transaction" ? action.draft : null;
  const recurrenceDraft =
    action.type === "create_recurrence" ? action.draft : null;
  const isTransaction = Boolean(transactionDraft);
  const usesTurnedOff = [draft.account_id, draft.category_id, draft.cost_center_id, draft.partner_id].some(
    (id) => id && turnedOff.has(id),
  );
  const title = isTransaction
    ? draft.type === "income"
      ? "Nova receita"
      : "Nova despesa"
    : draft.type === "income"
      ? "Nova receita recorrente"
      : "Nova despesa recorrente";

  // The band on top says what this is: an action still waiting, already done, or dropped.
  const state = {
    proposed: { icon: "lock" as const, title: "Aguardando sua confirmação", text: "Nada foi registrado ainda." },
    confirmed: { icon: "check" as const, title: "Confirmada", text: isTransaction ? "O lançamento foi registrado." : "A recorrência foi registrada." },
    cancelled: { icon: "close" as const, title: "Cancelada", text: "Nada foi registrado." },
    failed: { icon: "help" as const, title: "Falhou", text: "A ação não foi concluída." },
  }[status];

  const confidenceLabel =
    draft.confidence === "high"
      ? "Alta confiança na leitura"
      : draft.confidence === "medium"
        ? "Confiança média na leitura"
        : "Baixa confiança na leitura";

  return (
    <section className="ai-operation" data-status={status} aria-label={`${title}: ${state.title}`}>
      <div className="ai-operation-state">
        <InterfaceIcon name={state.icon} />
        <strong>{state.title}</strong>
        <span>{state.text}</span>
      </div>

      <header className="ai-operation-header">
        <div>
          <h3>{title}</h3>
          {draft.summary && <p>{draft.summary}</p>}
        </div>
        <strong className="ai-operation-amount" data-type={draft.type ?? undefined}>
          {draft.type && <StatusIcon kind={draft.type === "income" ? "flow-in" : "flow-out"} />}
          {draft.amount ? money.format(draft.amount) : "Valor não informado"}
        </strong>
      </header>

      <dl className="ai-operation-fields">
        <Field label="Descrição" empty={!draft.description}>{draft.description || "Não informada"}</Field>

        {transactionDraft ? (
          <>
            <Field label="Data" empty={!transactionDraft.due_date}>{formatDate(transactionDraft.due_date)}</Field>
            <Field label="Situação">
              {transactionDraft.status === "paid"
                ? draft.type === "income" ? "Recebido" : "Pago"
                : "Pendente"}
            </Field>
          </>
        ) : recurrenceDraft ? (
          <>
            <Field label="Frequência">
              {recurrenceDraft.frequency === "weekly"
                ? "Semanal"
                : recurrenceDraft.frequency === "monthly"
                  ? "Mensal"
                  : "Anual"}
              {recurrenceDraft.interval_count > 1
                ? `, a cada ${recurrenceDraft.interval_count} ${recurrenceDraft.frequency === "weekly" ? "semanas" : recurrenceDraft.frequency === "monthly" ? "meses" : "anos"}`
                : ""}
            </Field>
            <Field label="Início" empty={!recurrenceDraft.start_date}>{formatDate(recurrenceDraft.start_date)}</Field>
            <Field label="Término" empty={!recurrenceDraft.end_date}>
              {recurrenceDraft.end_date
                ? formatDate(recurrenceDraft.end_date)
                : "Sem término"}
            </Field>
          </>
        ) : null}

        <Field label="Conta" empty={!draft.account_id}>
          {nameOrFallback(names.accounts, draft.account_id, "Sem conta definida")}
        </Field>
        <Field label="Categoria" empty={!draft.category_id}>
          {nameOrFallback(names.categories, draft.category_id, "Sem categoria")}
        </Field>
        <Field label="Centro de custo" empty={!draft.cost_center_id}>
          {nameOrFallback(
            names.costCenters,
            draft.cost_center_id,
            "Sem centro de custo",
          )}
        </Field>
        <Field label={draft.type === "income" ? "Cliente" : "Fornecedor"} empty={!draft.partner_id}>
          {nameOrFallback(names.partners, draft.partner_id, "Sem vínculo")}
        </Field>

        {transactionDraft && transactionDraft.tag_ids.length > 0 && (
          <Field label="Tags">
            {transactionDraft.tag_ids
              .map((id) => names.tags.get(id) ?? "Tag")
              .join(", ")}
          </Field>
        )}
      </dl>

      {draft.warnings.length > 0 && status === "proposed" && (
        <Notice tone="warning" title="Confira estes pontos">
          {draft.warnings.length === 1 ? draft.warnings[0] : (
            <ul>{draft.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>
          )}
        </Notice>
      )}

      {status === "proposed" && usesTurnedOff && (
        <Notice tone="warning" title="Esta proposta usa um cadastro desativado">
          Para confirmar, reative o que aparece como inativo. Ou peça outra proposta sem ele.
        </Notice>
      )}

      {status === "failed" && errorMessage && (
        <Notice tone="error">{errorMessage}</Notice>
      )}

      {status === "proposed" && !canManage && (
        <Notice tone="info" title="Seu perfil só permite consultar">
          Peça a um líder ou administrador para confirmar esta ação.
        </Notice>
      )}

      <footer className="ai-operation-footer">
        <small>
          {status === "proposed" && `${confidenceLabel} · `}Proposta {actionId.slice(0, 8)}
        </small>

        {status === "proposed" && (
          <div>
            <button
              type="button"
              className="ghost"
              onClick={onCancel}
              disabled={waiting}
              aria-busy={busy === "cancel" || undefined}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="primary"
              onClick={onConfirm}
              disabled={waiting || !canManage || usesTurnedOff}
              aria-busy={busy === "confirm" || undefined}
            >
              {isTransaction ? "Confirmar lançamento" : "Confirmar recorrência"}
            </button>
          </div>
        )}
      </footer>
    </section>
  );
}
