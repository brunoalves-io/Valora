// TSX · LinkTransferDialog.tsx · two entries that already exist become one transfer between accounts · React
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { Named } from "../lib/classification";
import { settledDate, writtenDate } from "../lib/dates";
import { supabase } from "../lib/supabase";
import { linkTransfer, readOtherSides, type LinkableEntry } from "../lib/transfers";
import { Dialog, LoadingState, money, Notice } from "./ui";

type LinkTransferDialogProps = {
  companyId: string;
  entry: LinkableEntry;
  accounts: Named[];
  /** `tried` when something was sent: without an answer, it may have been saved, and the list has to be read again. */
  onClose: (tried: boolean) => void;
  onLinked: (otherId: string) => void;
};

/** Mounted for one entry at a time (`key`). */
export function LinkTransferDialog({ companyId, entry, accounts, onClose, onLinked }: LinkTransferDialogProps) {
  const [others, setOthers] = useState<LinkableEntry[] | null>(null);
  const [chosen, setChosen] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [tried, setTried] = useState(false);
  // One for each other side: sent again, it is the same transfer.
  const ids = useRef(new Map<string, string>());

  const nameOf = (accountId: string | null) => accounts.find(({ id }) => id === accountId)?.name ?? "outra conta";
  const dayOf = (item: LinkableEntry) => writtenDate(settledDate(item.paid_at) ?? "");
  const arrives = entry.type === "income";

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!supabase) return;
      const { entries, refused } = await readOtherSides(supabase, companyId, entry);
      if (cancelled) return;
      setError(refused);
      setOthers(entries);
      if (entries.length === 1) setChosen(entries[0].id);
    })();
    return () => { cancelled = true; };
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    const other = others?.find(({ id }) => id === chosen);
    if (!supabase || !other || saving) return;
    const id = ids.current.get(other.id) ?? crypto.randomUUID();
    ids.current.set(other.id, id);
    setSaving(true);
    setTried(true);
    setError("");
    const refused = await linkTransfer(supabase, companyId, id, entry, other);
    setSaving(false);
    if (refused) setError(refused);
    else onLinked(other.id);
  }

  return (
    <Dialog
      open
      size="sm"
      title="Juntar como transferência"
      description={`“${entry.description}” · ${money.format(Number(entry.amount))}, ${arrives ? "entrou em" : "saiu de"} ${nameOf(entry.account_id)} em ${dayOf(entry)}`}
      busy={saving}
      onClose={() => onClose(tried)}
      actions={
        <>
          <button type="button" className="ghost" onClick={() => onClose(tried)} disabled={saving}>Cancelar</button>
          <button className="primary" form="link-transfer-form" disabled={saving || !others?.length} aria-busy={saving || undefined}>
            {saving ? "Juntando…" : "Juntar como transferência"}
          </button>
        </>
      }
    >
      <form id="link-transfer-form" className="settle-form" onSubmit={submit}>
        {!others ? (
          <LoadingState label="Procurando o outro lado" rows={2} />
        ) : others.length > 0 ? (
          <>
            <label>
              {arrives ? "De onde o dinheiro saiu" : "Onde o dinheiro entrou"}
              <select value={chosen} onChange={(event) => setChosen(event.target.value)} required>
                <option value="" disabled>Selecione o lançamento</option>
                {others.map((item) => (
                  <option key={item.id} value={item.id}>{nameOf(item.account_id)} · {item.description} · {dayOf(item)}</option>
                ))}
              </select>
            </label>
            <p className="form-hint">
              Os dois deixam de contar como receita e despesa, e perdem a categoria. O saldo das contas não muda.
            </p>
          </>
        ) : !error && (
          <p>
            Nenhum lançamento de {money.format(Number(entry.amount))} {arrives ? "saiu de" : "entrou em"} outra conta até 7 dias antes ou
            depois. Se ele ainda não foi lançado, lance primeiro e depois volte aqui.
          </p>
        )}
        {error && <Notice tone="error">{error}</Notice>}
      </form>
    </Dialog>
  );
}
