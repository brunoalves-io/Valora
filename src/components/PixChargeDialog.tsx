// TSX · PixChargeDialog.tsx · the QR Code, the code and the message that charge a bill · React
import { invoke } from "@tauri-apps/api/core";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { localDate, writtenDate } from "../lib/dates";
import { inCents } from "../lib/money";
import { namedPixKey, pixCode } from "../lib/pix";
import { supabase } from "../lib/supabase";
import { chargeMessage, whatsAppLink, whatsAppNumber, writtenWhatsApp } from "../lib/whatsapp";
import { QrCode } from "./QrCode";
import { describeError, Dialog, LoadErrorState, LoadingState, money, Notice } from "./ui";
import { dropSecondClick, NOTICED } from "./ui/dropSecondClick";

type PixChargeDialogProps = {
  companyId: string;
  bill: { id: string; description: string };
  /** The customer that the list has, until the bill is read. */
  partner?: string;
  /** Whether this person registers the key of the company. */
  canEditCompany: boolean;
  onOpenSettings: () => void;
  onClose: () => void;
  /** The bill is no longer waiting: it closes, and this says why. */
  onStale: (reason: string) => void;
};

type Charge = {
  amount: number;
  description: string;
  dueDate: string;
  company: string;
  key: string | null;
  ready: boolean;
  code: string;
  /** The customer that the bill has now. */
  customer: { name: string; phone: string | null } | undefined;
  /** The WhatsApp of the customer, when the record has a phone that is surely one. */
  phone: string | null;
};

/** Mounted for one bill at a time (`key`). What it charges is read now: the list, and the key, may be from some time ago. */
export function PixChargeDialog({ companyId, bill, partner, canEditCompany, onOpenSettings, onClose, onStale }: PixChargeDialogProps) {
  const [charge, setCharge] = useState<Charge | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [copied, setCopied] = useState<"" | "yes" | "no">("");
  // The message is in WhatsApp: with the code copied for the second one, or not.
  const [opened, setOpened] = useState<"" | "copied" | "uncopied" | "failed">("");
  const copyButton = useRef<HTMLButtonElement>(null);
  const codeField = useRef<HTMLTextAreaElement>(null);
  const answer = useRef<HTMLDivElement>(null);
  const stale = useRef(onStale);
  stale.current = onStale;

  useEffect(() => {
    if (!supabase) return;
    const client = supabase;
    let left = false;
    setCharge(null);
    setError("");
    void Promise.all([
      client.from("transactions").select("amount, description, due_date, status, partner_id").eq("id", bill.id).eq("company_id", companyId),
      // Whole, and not column by column: a database that does not have the key yet refuses to be asked for it.
      client.from("companies").select("*").eq("id", companyId),
    ]).then(async ([entries, companies]) => {
      const partnerId = entries.data?.[0]?.partner_id;
      const partners = partnerId ? await client.from("business_partners").select("name, phone").eq("id", partnerId).eq("company_id", companyId) : null;
      if (left) return;
      const refused = entries.error ?? companies.error ?? partners?.error;
      const company = companies.data?.[0] as { name: string; address_city?: string | null; pix_key?: string | null } | undefined;
      if (refused || !company) return setError(describeError(refused?.message ?? "", "Não foi possível ler os dados da cobrança."));
      const entry = entries.data?.[0];
      if (entry?.status !== "pending") {
        return stale.current(`“${bill.description}” não está mais em aberto: ela mudou em outro lugar depois que você abriu a lista.`);
      }
      const key = company.pix_key || null;
      setCharge({
        amount: Number(entry.amount),
        description: entry.description,
        dueDate: entry.due_date,
        company: company.name,
        key,
        ready: company.pix_key !== undefined,
        code: key ? pixCode({ key, name: company.name, city: company.address_city, cents: inCents(Number(entry.amount)) }) : "",
        customer: partners?.data?.[0],
        phone: whatsAppNumber(partners?.data?.[0]?.phone),
      });
    });
    return () => { left = true; };
  }, [attempt, bill.id, companyId]);

  // What the person came for arrives after the window: it takes the focus from the "Fechar" that had it meanwhile.
  useEffect(() => {
    const window = copyButton.current?.closest('[role="dialog"]');
    if (window && (!window.contains(document.activeElement) || document.activeElement?.matches(".dialog-close"))) copyButton.current?.focus();
  }, [charge]);

  useEffect(() => {
    if (copied !== "yes") return;
    const timer = window.setTimeout(() => setCopied(""), NOTICED * 4);
    return () => window.clearTimeout(timer);
  }, [copied]);

  // What comes of a click is said under the code: in a small window, that is out of sight.
  useEffect(() => {
    if (opened || copied === "no") answer.current?.scrollIntoView({ block: "nearest" });
  }, [opened, copied]);

  async function send() {
    if (!charge) return;
    setCopied("");
    setOpened("");
    // Before the browser comes to the front: from behind it, nothing can be copied.
    const ready = await navigator.clipboard.writeText(charge.code).then(() => true, () => false);
    const message = chargeMessage({ ...charge, amount: money.format(charge.amount), today: localDate() });
    try {
      await invoke("open_external_url", { url: whatsAppLink(charge.phone, message) });
      setOpened(ready ? "copied" : "uncopied");
    } catch {
      setOpened("failed");
    }
  }

  async function copy() {
    if (!charge) return;
    try {
      await navigator.clipboard.writeText(charge.code);
      setCopied("yes");
    } catch {
      // The window may be in the background, or the system may refuse: the code stays selected, for Ctrl+C.
      codeField.current?.focus();
      codeField.current?.select();
      setCopied("no");
    }
  }

  const customer = charge ? charge.customer?.name : partner;
  let body: ReactNode;
  if (error) body = <LoadErrorState title="Não foi possível preparar a cobrança" message={error} onRetry={() => setAttempt((value) => value + 1)} />;
  else if (!charge) body = <LoadingState label="Preparando a cobrança" rows={4} />;
  else if (!charge.key) {
    body = (
      <p>
        {!charge.ready
          ? "A cobrança por Pix ainda não foi ativada no banco de dados do Valora."
          : canEditCompany
            ? "Para cobrar por aqui, cadastre a chave Pix da empresa em Configurações."
            : "A empresa ainda não tem uma chave Pix no Valora. Peça ao Líder ou a um Administrador para cadastrar em Configurações."}
      </p>
    );
  } else {
    body = (
      <div className="pix-charge">
        <QrCode text={charge.code} label={`QR Code do Pix de ${money.format(charge.amount)}`} />
        <dl className="fact-list">
          <div><dt>Valor</dt><dd>{money.format(charge.amount)}</dd></div>
          <div><dt>Chave que recebe</dt><dd>{namedPixKey(charge.key)}</dd></div>
          <div>
            <dt>WhatsApp do cliente</dt>
            <dd>
              {charge.phone
                ? writtenWhatsApp(charge.phone)
                : !charge.customer
                  ? "Conta sem cliente"
                  : charge.customer.phone?.trim()
                    ? "Telefone do cadastro não reconhecido: você escolhe o contato"
                    : "Sem telefone no cadastro"}
            </dd>
          </div>
        </dl>
        <label>
          Pix copia e cola
          <textarea ref={codeField} className="pix-code" value={charge.code} rows={3} readOnly spellCheck={false} />
        </label>
        <div ref={answer} className="pix-answer">
          {copied === "no" ? (
            <Notice tone="error">Não foi possível copiar. O código está selecionado: aperte Ctrl+C.</Notice>
          ) : opened === "failed" ? (
            <Notice tone="error">Não foi possível abrir o WhatsApp no navegador. Copie o código e envie ao cliente por onde preferir.</Notice>
          ) : opened ? (
            <Notice title="Agora, no WhatsApp">
              <ol>
                <li>{charge.phone ? "Envie" : "Escolha o contato e envie"} a mensagem que já está escrita.</li>
                <li>
                  {opened === "copied"
                    ? "Na mesma conversa, cole o código (Ctrl+V) e envie."
                    : "Volte aqui, clique em “Copiar código”, cole na mesma conversa e envie."}{" "}
                  Ele vai sozinho para o cliente conseguir copiar.
                </li>
              </ol>
            </Notice>
          ) : (
            <p className="form-hint">
              A baixa não é automática: quando o dinheiro cair, marque a conta como recebida ou use a Conciliação.
            </p>
          )}
        </div>
        <span className="visually-hidden" role="status">{copied === "yes" ? "Código copiado" : ""}</span>
      </div>
    );
  }

  return (
    <Dialog
      open
      size="sm"
      title="Cobrar com Pix"
      description={
        <>
          “{charge?.description ?? bill.description}”{customer && `, ${customer}`}
          {charge && ` · vencimento ${writtenDate(charge.dueDate)}`}
        </>
      }
      onClose={onClose}
      actions={
        <>
          <button type="button" className="ghost" onClick={onClose}>Fechar</button>
          {charge?.code && (
            <>
              <button ref={copyButton} type="button" className="ghost pix-copy" onClick={() => void copy()}>
                {copied === "yes" ? "Código copiado" : "Copiar código"}
              </button>
              <button type="button" className="primary" onClick={(event) => dropSecondClick(event, send())}>Enviar pelo WhatsApp</button>
            </>
          )}
          {charge?.ready && !charge.key && canEditCompany && (
            <button type="button" className="primary" onClick={onOpenSettings}>Abrir Configurações</button>
          )}
        </>
      }
    >
      {body}
    </Dialog>
  );
}
