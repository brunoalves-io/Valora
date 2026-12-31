// TSX · CardBillImportDialog.tsx · read the bill of a card, review its purchases, import them · React
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { Badge, describeError, Dialog, Metric, MetricStrip, money, Notice, plural } from "./ui";
import { parseCardBill, type BillLine, type CardBill } from "../lib/cardBill";
import { BEFORE, billDates, billDue, dayInBill, entriesOf, netAmounts, otherBill, planBill, shopName, suggestCredits, type SavedPart } from "../lib/cardBillPlan";
import { suggestCategory, type CategorizationRule, type CategorizedHistoryItem } from "../lib/categorization";
import type { Lists } from "../lib/classification";
import { localDate, writtenDate } from "../lib/dates";
import { addMonths } from "../lib/installments";
import { inCents } from "../lib/money";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";

type Card = { id: string; name: string; last_four: string | null; closing_day: number; due_day: number };

type Props = {
  open: boolean;
  companyId: string;
  /** The active ones. */
  cards: Card[];
  categories: Lists["categories"];
  onClose: () => void;
  /** `saved` is false when nothing is known to have gone in, and the page only reads again. */
  onImported: (saved?: boolean) => Promise<void> | void;
};

/** Many rows in one request, saved all or none. */
const TOGETHER = 1000;
const inMoney = (cents: number) => money.format(cents / 100);
const daysBetween = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / 86400000;

const leftOutOfBill = ({ leftOut }: CardBill) =>
  leftOut > 0 ? `${plural(leftOut, "linha de pagamento ou saldo ficou", "linhas de pagamento ou saldo ficaram")} de fora: ${leftOut === 1 ? "não é uma compra" : "não são compras"}.` : "";

/** A few of them by name, and how many more there are. */
const someOf = (names: string[]) => names.slice(0, 3).join(", ") + (names.length > 3 ? ` e mais ${names.length - 3}` : "");

export function CardBillImportDialog({ open, companyId, cards, categories, onClose, onImported }: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [chosenCardId, setChosenCardId] = useState("");
  const [fileName, setFileName] = useState("");
  const [bill, setBill] = useState<CardBill | null>(null);
  const [chosenDue, setChosenDue] = useState("");
  // What the person decided. What is not here is as the reading suggests. A mark is only for the state that it was made in.
  const [picked, setPicked] = useState<Record<string, boolean>>({});
  const [chosenCategories, setChosenCategories] = useState<Record<string, string>>({});
  /** The last category chosen in each shop, for its other purchases. */
  const [shopCategories, setShopCategories] = useState<Record<string, string>>({});
  const [chosenCredits, setChosenCredits] = useState<Record<string, string>>({});
  /** What the card already has, and of which card and bill it is. */
  const [saved, setSaved] = useState<{ of: string; entries: SavedPart[] } | null>(null);
  const [learned, setLearned] = useState<{ rules: CategorizationRule[]; history: CategorizedHistoryItem[] }>({ rules: [], history: [] });
  const [parsing, setParsing] = useState(false);
  const [checking, setChecking] = useState(false);
  const [unchecked, setUnchecked] = useState(false);
  const [importing, setImporting] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const latestCheck = useRef(0);
  const latestFile = useRef(0);
  // Each installment has its id from the start: sent again, it is not saved twice.
  const ids = useRef(new Map<string, string>());
  /** What was sent and had no answer, until the list tells what happened. */
  const sent = useRef<{ of: string; ids: string[]; count: number } | null>(null);

  const card = cards.find(({ id }) => id === chosenCardId) ?? null;
  const told = useMemo(() => (bill && card ? billDue(bill.lines, bill.due, card) : ""), [bill, card?.id, card?.due_day, card?.closing_day]);
  const dueOptions = useMemo(() => {
    if (!card || !told) return [];
    const today = localDate();
    return billDates(card.due_day, [told, addMonths(today, -12)].sort()[0], [told, addMonths(today, 2)].sort()[1]);
  }, [card?.due_day, told]);
  // By the month: the card may have changed its day.
  const due = dueOptions.find((date) => date.slice(0, 7) === chosenDue.slice(0, 7)) ?? told;
  const place = `${card?.id}|${due}`;

  const idOf = (line: BillLine, part: number) => {
    const key = `${place}|${line.id}|${part}`;
    const id = ids.current.get(key) ?? crypto.randomUUID();
    ids.current.set(key, id);
    return id;
  };

  function forget() {
    setBill(null);
    setFileName("");
    setChosenDue("");
    setPicked({});
    setChosenCategories({});
    setShopCategories({});
    setChosenCredits({});
    setSaved(null);
    setUnchecked(false);
    ids.current.clear();
  }

  useEffect(() => {
    if (open) return setChosenCardId((current) => (cards.some(({ id }) => id === current) ? current : cards[0]?.id ?? ""));
    latestFile.current += 1;
    latestCheck.current += 1;
    // Closed without knowing what went in: the page looks for it.
    if (sent.current) void onImported(false);
    sent.current = null;
    forget();
    setParsing(false);
    setChecking(false);
    setImporting(false);
    setError("");
    setSuccess("");
  }, [open]);

  // The categories that were chosen before, to suggest them again. Without them, the person chooses.
  useEffect(() => {
    if (!open || !supabase || !companyId) return;
    const client = supabase;
    let current = true;
    void Promise.all([
      client
        .from("bank_categorization_rules")
        .select("id, company_id, pattern, match_mode, transaction_type, category_id, priority, active, created_at, updated_at")
        .eq("company_id", companyId)
        .order("priority", { ascending: false })
        .order("updated_at", { ascending: false }),
      readRows<CategorizedHistoryItem>(
        (from, to) =>
          client
            .from("transactions")
            .select("description, type, category_id", { count: "exact" })
            .eq("company_id", companyId)
            .eq("type", "expense")
            .neq("status", "cancelled")
            .not("category_id", "is", null)
            .order("created_at", { ascending: false })
            .order("id")
            .range(from, to),
        3000,
      ),
    ]).then(([rules, history]) => {
      if (!current) return;
      setLearned({
        rules: (rules.data ?? []) as CategorizationRule[],
        // The number of the installment says nothing about what was bought.
        history: history.data.map((item) => ({ ...item, description: item.description.replace(/\s*\(\d{1,3}\/\d{1,3}\)\s*$/, "") })),
      });
    });
    return () => { current = false; };
  }, [open, companyId]);

  /** Reads what the card already has in this bill and in the next ones. Nothing goes in before that. */
  async function readSaved() {
    const check = ++latestCheck.current;
    const needed = Boolean(open && bill && card && due && supabase);
    setChecking(needed);
    setUnchecked(false);
    if (!needed || !supabase || !card) return null;
    const client = supabase;
    const from = new Date(Date.parse(`${due}T12:00:00Z`) - BEFORE * 86400000).toISOString().slice(0, 10);
    const { data, error: readError } = await readRows<SavedPart>((first, last) =>
      client
        .from("transactions")
        .select("id, description, amount, due_date, status, installment_number, installment_total, installment_group_id", { count: "exact" })
        .eq("company_id", companyId)
        .eq("credit_card_id", card.id)
        .neq("status", "cancelled")
        .gte("due_date", from)
        .order("due_date")
        .order("id")
        .range(first, last),
    );
    if (check !== latestCheck.current) return null;
    setChecking(false);
    if (readError) {
      setUnchecked(true);
      setError(
        sent.current
          ? "A importação foi interrompida, e não foi possível conferir o que entrou. Confira de novo para saber."
          : "Não foi possível conferir o que já está neste cartão. Confira de novo antes de importar, para não repetir compras.",
      );
      return null;
    }
    setSaved({ of: place, entries: data });
    return data;
  }

  useEffect(() => {
    if (open) void readSaved().then((found) => found && tellWhatEntered(found));
  }, [open, companyId, bill, place]);

  const entries = saved?.of === place ? saved.entries : null;
  const suggested = useMemo(() => (bill ? suggestCredits(bill.lines) : {}), [bill]);
  const plan = useMemo(
    () => (bill && entries ? planBill(bill.lines, entries, due, suggested, idOf, chosenCredits) : null),
    [bill, entries, due, suggested, chosenCredits],
  );
  const net = useMemo(() => netAmounts(bill?.lines ?? [], plan?.credits ?? {}), [bill, plan]);

  const usable = useMemo(() => categories.filter(({ active, type }) => active && type !== "income"), [categories]);
  const suggestedCategories = useMemo(() => {
    const found = new Map<string, string>();
    for (const line of bill?.lines ?? []) {
      if (line.kind !== "purchase") continue;
      const suggestion = suggestCategory({ description: line.shop, type: "expense", categories: usable, ...learned });
      if (suggestion?.confidence === "strong") found.set(line.id, suggestion.categoryId);
    }
    return found;
  }, [bill, usable, learned]);
  const categoryOf = (line: BillLine) => {
    const id = chosenCategories[line.id] ?? shopCategories[shopName(line.shop)] ?? suggestedCategories.get(line.id) ?? "";
    return usable.some((category) => category.id === id) ? id : "";
  };

  const purchases = bill?.lines.filter(({ kind }) => kind === "purchase") ?? [];
  const credits = bill?.lines.filter(({ kind }) => kind === "credit") ?? [];
  const planOf = (line: BillLine) => plan?.plans.get(line.id) ?? null;
  const worth = (line: BillLine) => net.get(line.id) ?? 0;
  const canGo = (line: BillLine) => line.kind === "purchase" && planOf(line) !== null && planOf(line)!.state !== "saved" && worth(line) > 0;
  const markOf = (line: BillLine) => `${place}|${line.id}|${planOf(line)?.state}`;
  const goesIn = (line: BillLine) => canGo(line) && (picked[markOf(line)] ?? planOf(line)!.state === "new");
  const selected = purchases.filter(goesIn);
  // One to review goes in only when the person marks it, and never with all the others.
  const together = purchases.filter((line) => canGo(line) && planOf(line)!.state === "new");
  const reviewCount = purchases.filter((line) => canGo(line) && planOf(line)!.state !== "new" && !goesIn(line)).length;
  const savedCount = purchases.filter((line) => planOf(line)?.state === "saved").length;
  const now = selected.reduce((sum, line) => sum + worth(line), 0);
  const later = selected.reduce((sum, line) => sum + (planOf(line)!.missing.length - 1) * inCents(line.amount), 0);
  const inFile = purchases.reduce((sum, { amount }) => sum + inCents(amount), 0) - credits.reduce((sum, { amount }) => sum + inCents(amount), 0);
  // With the ones that are of this bill and on another day, from before the card changed it.
  const matched = new Set(purchases.flatMap((line) => (planOf(line)?.state === "saved" ? [planOf(line)!.entry!.id] : [])));
  const inBill = (entries ?? []).filter(({ id, due_date }) => due_date === due || matched.has(id));
  const after = inBill.reduce((sum, { amount }) => sum + inCents(Number(amount)), 0) + now;

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    const read = ++latestFile.current;
    latestCheck.current += 1;
    setChecking(false);
    setParsing(true);
    setError("");
    setSuccess("");
    try {
      const result = await parseCardBill(file);
      if (read !== latestFile.current) return;
      forget();
      setBill(result);
      setFileName(file.name);
      // The file may say which card it is of.
      const own = cards.filter(({ last_four }) => last_four && result.digits.includes(last_four));
      if (own.length && !own.some(({ id }) => id === card?.id)) setChosenCardId(own[0].id);
    } catch (parseError) {
      if (read !== latestFile.current) return;
      forget();
      setError(parseError instanceof Error ? parseError.message : "Não foi possível ler este arquivo.");
    }
    setParsing(false);
  }

  /** The other purchases in the same shop, without a choice of their own, get the same category. */
  function chooseCategory(line: BillLine, id: string) {
    setChosenCategories((current) => ({ ...current, [line.id]: id }));
    setShopCategories((current) => ({ ...current, [shopName(line.shop)]: id }));
  }

  function toggleAll() {
    const all = together.every(goesIn);
    setPicked((current) => ({ ...current, ...Object.fromEntries(together.map((line) => [markOf(line), !all])) }));
  }

  /** After a request without an answer. */
  function tellWhatEntered(entered: SavedPart[], reason = "") {
    if (!sent.current) return;
    const { of, ids: all, count } = sent.current;
    sent.current = null;
    const here = new Set(entered.map(({ id }) => id));
    const arrived = all.filter((id) => here.has(id)).length;
    // In another bill, the list does not tell. The page does.
    if (arrived || of !== place) void onImported(arrived > 0);
    if (of !== place) return;
    if (arrived === all.length) return setSuccess(done(count));
    setError(
      arrived
        ? "A importação foi interrompida. O que já entrou aparece como “Já está nesta fatura”. Importe de novo para lançar o que falta."
        : `Nenhuma compra entrou. ${reason || "Verifique sua internet e tente de novo."}`,
    );
  }

  async function checkAgain() {
    setError("");
    const entered = await readSaved();
    if (entered) tellWhatEntered(entered);
  }

  async function importSelected() {
    if (!supabase || !card || !plan || !selected.length) return;
    setImporting(true);
    setError("");
    setSuccess("");
    const refuse = (reason: string) => {
      setError(reason);
      setImporting(false);
    };

    // The card as it is now: the one on the screen may be from before someone changed it.
    const { data: found, error: cardError } = await supabase
      .from("credit_cards")
      .select("due_day, active")
      .eq("id", card.id)
      .eq("company_id", companyId)
      .retry(false);
    if (cardError) return refuse(describeError(cardError.message));
    if (!found[0]?.active) return refuse("Este cartão está inativo ou foi excluído. Escolha outro ou reative o cartão.");
    if (found[0].due_day !== card.due_day) {
      void onImported(false);
      return refuse("O vencimento deste cartão mudou. Confira a fatura escolhida e importe de novo.");
    }

    const bought = selected.map((line) =>
      entriesOf(line, planOf(line)!, { company_id: companyId, credit_card_id: card.id, category_id: categoryOf(line) || null }, due, worth(line), idOf),
    );
    const rows = bought.flat();
    const count = selected.length;
    // A purchase is never cut in two: what is saved of it is all of it.
    const requests: (typeof rows)[] = [[]];
    for (const parts of bought) {
      if (requests.at(-1)!.length + parts.length > TOGETHER) requests.push([]);
      requests.at(-1)!.push(...parts);
    }
    for (const request of requests) {
      const { error: insertError } = await supabase.from("transactions").insert(request);
      if (!insertError) continue;
      // Without a code there was no answer, and the purchases may be there. With the ids that were sent, the list tells.
      sent.current = { of: place, ids: rows.map(({ id }) => id), count };
      const entered = await readSaved();
      setImporting(false);
      if (entered) tellWhatEntered(entered, insertError.code ? describeError(insertError.message) : "");
      return;
    }

    setSaved({ of: place, entries: [...(entries ?? []), ...rows] });
    setSuccess(done(count));
    setImporting(false);
    await onImported();
  }

  const done = (count: number) => `${plural(count, "compra importada", "compras importadas")} na fatura de ${writtenDate(due)}.`;
  const reading = parsing || checking;
  /** What was sent may have gone in: first the check, and then another file, card or bill. */
  const unknown = sent.current !== null;
  const finished = Boolean(success) && selected.length === 0;
  const leftOut = bill ? leftOutOfBill(bill) : "";
  const targetOf = (credit: BillLine) => purchases.find(({ id }) => id === plan?.credits[credit.id]);
  /** The purchases going in that a credit may be taken from. */
  const optionsOf = (credit: BillLine) => purchases.filter((one) => (one.id === targetOf(credit)?.id ? planOf(one)?.state !== "saved" : canGo(one) && worth(one) >= inCents(credit.amount)));
  /** Nothing in this import takes it from the bill: without a purchase, or of one that is saved in full. */
  const loose = credits.filter((credit) => {
    const target = targetOf(credit);
    return plan && !plan.settled.has(credit.id) && (!target || planOf(target)?.state === "saved");
  });
  const looseTotal = loose.reduce((sum, { amount }) => sum + inCents(amount), 0);
  const unread = bill?.unread ?? [];
  const sameElsewhere = useMemo(
    () => (bill && entries && plan && ![...plan.plans.values()].some(({ state }) => state === "saved") ? otherBill(bill.lines, entries, due) : null),
    [bill, entries, plan, due],
  );
  const otherCard = bill && card?.last_four && bill.digits.length > 0 && !bill.digits.includes(card.last_four);
  const wrongDay = bill?.due?.length === 10 && told && daysBetween(bill.due, told) > 5;
  const difference = after - inFile;

  function noteOf(line: BillLine) {
    const plan = planOf(line);
    if (!plan) return "";
    const { state, entry, rest, missing } = plan;
    const next = missing.length - 1;
    const taken = inCents(line.amount) - worth(line);
    if (state === "saved") return entry && Math.abs(inCents(Number(entry.amount)) - inCents(line.amount)) > 0 ? `No Valora, por ${money.format(Number(entry.amount))}.` : "";
    if (worth(line) === 0) return "Cancelada pelo estorno: não entra.";
    const day = state === "later" && card ? dayInBill(due, card, localDate()) : "";
    const sameValue = entry && [inCents(line.amount), worth(line)].some((value) => Math.abs(inCents(Number(entry.amount)) - value) <= (line.parts > 1 ? line.parts : 0));
    return [
      state === "alike" && `“${entry!.description}” já está ${entry!.due_date === due ? "nesta fatura" : `na fatura de ${writtenDate(entry!.due_date)}`} por ${money.format(Number(entry!.amount))}. Se for a mesma compra, ${sameValue ? "deixe desmarcada" : loose.length > 0 ? "ela pode já estar com o desconto de um estorno: confira o valor e deixe desmarcada" : "corrija o valor em Lançamentos e deixe desmarcada"}.`,
      rest && `“${rest.description}”, que está na fatura de ${writtenDate(rest.due_date)}, também pode ser desta compra.`,
      state === "elsewhere" && `${shopName(entry!.description) === shopName(line.shop) && entry!.installment_total === line.parts ? "Esta parcela já está" : `Esta parcela pode ser “${entry!.description}”, que está`} na fatura de ${writtenDate(entry!.due_date)}. ${entry!.due_date > due ? "Se ela foi antecipada, mude o vencimento em Lançamentos e deixe desmarcada." : "Se for a mesma compra, deixe desmarcada."}`,
      state === "later" && `“${entry!.description}” começa na fatura de ${writtenDate(entry!.due_date)} pelo mesmo valor e pode ser o resto desta compra. Se for, deixe desmarcada e lance só esta parcela em “Nova compra”: ${inMoney(worth(line))}, em 1 parcela${day && `, com a data ${writtenDate(day)}, para cair nesta fatura`}.`,
      next > 0 && (state === "new"
        ? `${next === 1 ? "A próxima parcela entra" : `As próximas ${next} parcelas entram`} nas faturas seguintes.`
        : `Marcada, ela traz também ${next === 1 ? "a próxima parcela" : `as próximas ${next} parcelas`}.`),
      taken > 0 && `Já com o desconto de ${inMoney(taken)}.`,
    ].filter(Boolean).join(" ");
  }

  function creditNote(credit: BillLine) {
    const target = targetOf(credit);
    if (!target) return optionsOf(credit).length ? "Escolha de qual compra descontar." : "Não cabe em nenhuma compra que vai entrar. Para descontar, diminua o valor de uma compra em Lançamentos.";
    if (plan?.settled.has(credit.id)) return `Já descontado de “${target.shop}”.`;
    const entry = planOf(target)?.entry;
    if (planOf(target)?.state === "saved" && entry) return `“${target.shop}” já está no Valora por ${money.format(Number(entry.amount))}. Para descontar, ${inCents(Number(entry.amount)) > inCents(credit.amount) ? "edite o valor dela" : "exclua essa compra"} em Lançamentos.`;
    return worth(target) > 0 && !goesIn(target) ? `“${target.shop}” não está marcada para entrar.` : "";
  }

  return (
    <Dialog
      open={open}
      size="lg"
      title="Importar fatura"
      description="Confira as compras antes de gravar. O que já está no cartão não entra de novo, e as próximas parcelas vão para as faturas seguintes."
      busy={importing || reading}
      closeOnBackdrop={!bill}
      onClose={onClose}
      note={checking ? "Conferindo o que já está neste cartão…" : leftOut || undefined}
      actions={
        finished ? (
          <button type="button" className="primary" onClick={onClose}>Concluir</button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={onClose} disabled={importing}>{success ? "Concluir" : "Cancelar"}</button>
            <button
              type="button"
              className="primary"
              onClick={() => void (unchecked ? checkAgain() : importSelected())}
              disabled={importing || reading || !card || (!selected.length && !unchecked)}
              aria-busy={importing || undefined}
            >
              {importing
                ? "Importando…"
                : unchecked
                  ? "Conferir de novo"
                  : selected.length > 0
                    ? `Importar ${plural(selected.length, "compra", "compras")}`
                    : "Importar compras"}
            </button>
          </>
        )
      }
    >
      <div className="form-grid">
        <div className="field col-12">
          <span className="field-label">Arquivo da fatura</span>
          <div className="file-field">
            <InterfaceIcon name="document" />
            <div>
              <strong>{fileName || "Nenhum arquivo escolhido"}</strong>
              <small>
                {bill
                  ? `${bill.format} · ${plural(purchases.length, "compra encontrada", "compras encontradas")}`
                  : "Baixe no site ou no aplicativo do banco, em CSV, Excel ou OFX"}
              </small>
            </div>
            <input
              ref={inputRef}
              type="file"
              className="visually-hidden"
              tabIndex={-1}
              aria-hidden="true"
              accept=".csv,.txt,.tsv,.xlsx,.xls,.xlsm,.xlsb,.ods,.ofx,.qfx"
              onChange={handleFile}
              disabled={parsing || importing}
            />
            <button
              type="button"
              className="ghost"
              data-autofocus
              onClick={() => inputRef.current?.click()}
              disabled={parsing || importing || unknown}
              aria-busy={parsing || undefined}
            >
              {parsing ? "Lendo arquivo…" : fileName ? "Trocar arquivo" : "Escolher arquivo"}
            </button>
          </div>
        </div>

        <label className="col-6">
          Cartão
          <select
            value={card?.id ?? ""}
            onChange={(event) => { setChosenCardId(event.target.value); setChosenDue(""); setChosenCredits({}); setError(""); setSuccess(""); }}
            disabled={importing || unknown}
          >
            <option value="" disabled>Selecione</option>
            {cards.map(({ id, name, last_four }) => (
              <option key={id} value={id}>{name}{last_four && ` · final ${last_four}`}</option>
            ))}
          </select>
        </label>

        <label className="col-6">
          Fatura que vence em
          <select value={due} onChange={(event) => { setChosenDue(event.target.value); setChosenCredits({}); setError(""); setSuccess(""); }} disabled={importing || unknown || !dueOptions.length}>
            {!dueOptions.length && <option value="">Escolha o arquivo primeiro</option>}
            {dueOptions.map((date) => <option key={date} value={date}>{writtenDate(date)}</option>)}
          </select>
          {bill && !bill.due && <small className="form-hint">O arquivo não informa o vencimento.{due === told && " Este é o mais provável pelas datas das compras."}</small>}
        </label>
      </div>

      <p className="visually-hidden" role="status" aria-atomic="true">
        {bill && !reading && !success
          ? `${plural(purchases.length, "compra encontrada", "compras encontradas")}${savedCount ? `, ${plural(savedCount, "já está", "já estão")} nesta fatura` : ""}${reviewCount ? `, ${reviewCount} para revisar` : ""}. ${leftOut}`
          : ""}
      </p>
      {error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
      {success && <Notice tone="success" held>{success}</Notice>}
      {!finished && otherCard && (
        <Notice tone="warning" title="Confira o cartão">
          O arquivo cita o cartão final {someOf(bill!.digits)}, e o escolhido é o final {card!.last_four}.
        </Notice>
      )}
      {!finished && sameElsewhere && (
        <Notice tone="warning" title="Estas compras já podem estar no Valora">
          A maioria delas está na fatura de {writtenDate(dueOptions.find((date) => daysBetween(date, sameElsewhere) <= 15) ?? sameElsewhere)}. Se for a mesma, escolha essa data em “Fatura que vence em”.
        </Notice>
      )}
      {!finished && wrongDay && (
        <Notice tone="warning" title="Confira o vencimento do cartão">
          O arquivo diz que a fatura vence em {writtenDate(bill!.due!)}, e este cartão está cadastrado com vencimento no dia {card!.due_day}.
        </Notice>
      )}
      {!finished && selected.length > 0 && inBill.some(({ status }) => status === "paid") && (
        <Notice tone="warning" title="Esta fatura já foi paga no Valora">
          As compras que entrarem agora ficam em aberto, com o mesmo vencimento.
        </Notice>
      )}
      {loose.length > 0 && (
        <Notice tone="warning" title={plural(loose.length, "estorno sem desconto", "estornos sem desconto")}>
          {difference > 0 && `A fatura fica ${inMoney(looseTotal)} maior do que a do banco. `}
          {!finished && loose.some((credit) => optionsOf(credit).length > 0)
            ? "Escolha na lista de qual compra descontar."
            : "Para descontar, diminua o valor de uma compra em Lançamentos."}
        </Notice>
      )}
      {unread.length > 0 && (
        <Notice tone="warning" title={plural(unread.length, "linha não foi lida", "linhas não foram lidas")}>
          {someOf(unread.map(({ text, amount }) => `“${text}”${amount === null ? "" : `, de ${money.format(Math.abs(amount))}`}`))}. Falta a data, o valor ou a descrição.
          Se for uma cobrança, lance em “Nova compra”.
        </Notice>
      )}
      {!finished && bill && bill.unclear.length > 0 && (
        <Notice tone="warning" title={plural(bill.unclear.length, "parcela não foi lida", "parcelas não foram lidas")}>
          {someOf(bill.unclear.map((shop) => `“${shop}”`))}: sem o número, as próximas parcelas não entram. Isso acontece quando o arquivo foi salvo de novo no Excel. Use o original do banco.
        </Notice>
      )}

      {bill && plan && (
        <>
          <MetricStrip label="Resumo da importação">
            <Metric
              label="Selecionadas"
              value={selected.length}
              note={[savedCount && plural(savedCount, "já existe", "já existem"), reviewCount && `${reviewCount} para revisar`].filter(Boolean).join(" · ")}
            />
            <Metric label="Nesta fatura" value={inMoney(now)} note={later > 0 && `mais ${inMoney(later)} nas próximas`} />
            <Metric label="Total no arquivo" value={inMoney(inFile)} />
            <Metric
              label="Total no Valora"
              value={inMoney(after)}
              note={difference === 0 ? (unread.length ? `Sem ${plural(unread.length, "linha não lida", "linhas não lidas")}` : "Igual ao arquivo") : `${inMoney(Math.abs(difference))} a ${difference > 0 ? "mais" : "menos"}`}
            />
          </MetricStrip>

          <div className="table-scroll dialog-table">
            <table>
              <thead>
                <tr>
                  <th className="check-cell">
                    <input
                      type="checkbox"
                      aria-label="Selecionar todas"
                      checked={together.length > 0 && together.every(goesIn)}
                      disabled={together.length === 0 || importing}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Data</th>
                  <th>Compra</th>
                  <th>Categoria</th>
                  <th className="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                {bill.lines.map((line) => {
                  const state = planOf(line)?.state;
                  const isCredit = line.kind === "credit";
                  const options = isCredit ? optionsOf(line) : [];
                  const target = options.some(({ id }) => id === plan.credits[line.id]) ? plan.credits[line.id] : "";
                  const note = isCredit ? creditNote(line) : noteOf(line);
                  const out = isCredit ? plan.settled.has(line.id) : state === "saved" || worth(line) === 0;
                  return (
                    <tr key={line.id} className={out ? "is-muted" : goesIn(line) ? "is-selected" : undefined}>
                      <td className="check-cell">
                        {!isCredit && (
                          <input
                            type="checkbox"
                            checked={goesIn(line)}
                            disabled={!canGo(line) || importing}
                            onChange={() => setPicked((current) => ({ ...current, [markOf(line)]: !goesIn(line) }))}
                            aria-label={`Selecionar ${line.shop}`}
                          />
                        )}
                      </td>
                      <td className="num-date">{writtenDate(line.date)}</td>
                      <td>
                        <strong>{line.shop}</strong>
                        {state === "saved" && <> <Badge>Já está nesta fatura</Badge></>}
                        {canGo(line) && state !== "new" && !goesIn(line) && <> <Badge tone="warning">Revisar</Badge></>}
                        {loose.includes(line) && <> <Badge tone="warning">Revisar</Badge></>}
                        {(line.parts > 1 || line.holder) && (
                          <span className="cell-subtitle">
                            {[line.parts > 1 && `Parcela ${line.part} de ${line.parts}`, line.holder].filter(Boolean).join(" · ")}
                          </span>
                        )}
                        {note && <span className="cell-subtitle">{note}</span>}
                      </td>
                      <td>
                        {isCredit ? (
                          !out && !finished && options.length > 0 && (
                            <select
                              className="cell-select"
                              aria-label={`Descontar ${line.shop} de`}
                              value={target}
                              onChange={(event) => setChosenCredits((current) => ({ ...current, [line.id]: event.target.value }))}
                              disabled={importing}
                            >
                              <option value="">Não descontar</option>
                              {options.map((one) => <option key={one.id} value={one.id}>Descontar de {one.shop} · {money.format(one.amount)}</option>)}
                            </select>
                          )
                        ) : (
                          !out && (
                            <select
                              className="cell-select"
                              aria-label={`Categoria de ${line.shop}`}
                              value={categoryOf(line)}
                              onChange={(event) => chooseCategory(line, event.target.value)}
                              disabled={importing}
                            >
                              <option value="">Sem categoria</option>
                              {usable.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
                            </select>
                          )
                        )}
                      </td>
                      <td className="amount">{isCredit ? `−${money.format(line.amount)}` : inMoney(out ? inCents(line.amount) : worth(line))}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  );
}
