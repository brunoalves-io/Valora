// TSX · ProposalsPage.tsx · quotes, approvals and conversion into receivables · React
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent, type MouseEvent } from "react";
import { ConfirmDialog } from "./ConfirmDialog";
import { DateInput } from "./DateInput";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  Badge,
  type BadgeTone,
  describeError,
  EmptyState,
  flowMoney,
  LoadErrorState,
  LoadingState,
  Metric,
  MetricStrip,
  money,
  Notice,
  PageHeader,
  RowActions,
  RowMenu,
  SAVED_UNREAD,
  Segmented,
  useFormFocus,
  clearRefused,
  refuseField,
  goToForm,
} from "./ui";
import { dropSecondClick, NOTICED } from "./ui/dropSecondClick";
import { useCompany } from "../contexts/CompanyContext";
import { createOnce, NO_ANSWER } from "../lib/createOnce";
import { localDate, localDateIn } from "../lib/dates";
import { inCents, itemsInCents, parseMoney } from "../lib/money";
import { pixCode } from "../lib/pix";
import { addsUp, proposalFileName, proposalPdf, readLogo, type ProposalDocument } from "../lib/proposalPdf";
import { readRows } from "../lib/readRows";
import { saveFile } from "../lib/saveFile";
import { supabase } from "../lib/supabase";
import { getDeleteErrorMessage } from "../lib/deleteErrors";
import { whyUnsaved } from "../lib/recordUses";

type ProposalStatus = "draft" | "sent" | "approved" | "rejected" | "expired";

type Customer = {
  id: string;
  name: string;
  active: boolean;
  kind: "customer" | "supplier" | "both";
};

type Proposal = {
  id: string;
  customer_id: string;
  proposal_number: number;
  title: string;
  status: ProposalStatus;
  issue_date: string;
  valid_until: string | null;
  notes: string | null;
  subtotal: number | string;
  discount: number | string;
  total: number | string;
  converted_transaction_id: string | null;
};

type ProposalItemForm = {
  id?: string;
  description: string;
  quantity: string;
  unit_price: string;
};

/** The fields of a proposal, as its form has them. */
const formOf = (proposal: Pick<Proposal, "customer_id" | "title" | "issue_date" | "valid_until" | "discount" | "notes">) => ({
  customer_id: proposal.customer_id,
  title: proposal.title,
  issue_date: proposal.issue_date,
  valid_until: proposal.valid_until ?? "",
  discount: String(proposal.discount).replace(".", ","),
  notes: proposal.notes ?? "",
});

/** What an item says, to know whether it is still the same. */
const contentOf = (item: { description: string; quantity: number | string; unit_price: number | string }) =>
  JSON.stringify([item.description, Number(item.quantity), Number(item.unit_price)]);

const NOT_CREATED = "Não foi possível criar a proposta.";

const statusLabels: Record<ProposalStatus, string> = {
  draft: "Rascunho",
  sent: "Enviada",
  approved: "Aprovada",
  rejected: "Rejeitada",
  expired: "Expirada",
};

const statusTones: Record<ProposalStatus, BadgeTone> = {
  draft: "neutral",
  sent: "info",
  approved: "success",
  rejected: "danger",
  expired: "warning",
};

function formatProposalNumber(value: number) {
  return "#" + String(value).padStart(4, "0");
}

/** One that is still waiting for an answer expires by itself after its date. */
function statusToday({ status, valid_until }: Pick<Proposal, "status" | "valid_until">): ProposalStatus {
  const waiting = status !== "approved" && status !== "rejected";
  return waiting && valid_until && valid_until < localDate() ? "expired" : status;
}

/** The last step that was taken, and where the pointer was. */
let taken: { step: Element; x: number; y: number } | undefined;

/**
 * The step a proposal is waiting for. The next one comes to its place, and so does the one of another proposal when a row
 * leaves the list, grows, or gets a message above it: a press only counts on a step that was there long enough to be seen.
 */
function NextStep({ label, onTake }: { label: string; onTake: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  /** What it was a moment ago and where, each until when. The last one is what it is now. */
  const trail = useRef<Array<{ label: string; place: number; until: number }>>([]);
  const recent = (time = NOTICED) => trail.current.filter(({ until }) => performance.now() - until < time);

  useLayoutEffect(() => {
    if (!button.current) return;
    const place = Math.round(button.current.getBoundingClientRect().top + window.scrollY);
    const last = trail.current.at(-1);
    if (last?.label === label && last.place === place) return;
    if (last) last.until = performance.now();
    trail.current = [...recent(), { label, place, until: Infinity }];
  });

  function take({ currentTarget: step, clientX, clientY, detail }: MouseEvent<HTMLElement>) {
    const height = step.offsetHeight;
    // To where the pointer took the last one, another step only comes by itself. A pointer that went elsewhere went to this
    // one: it needs less time, and a row above that grew by a line does not count. The keyboard presses what has the focus.
    const still = taken && Math.hypot(clientX - taken.x, clientY - taken.y) < height;
    const places = recent(still ? NOTICED : NOTICED / 2).map(({ place }) => place);
    const moved = Math.max(...places) - Math.min(...places);
    const came = detail > 0 && (still ? moved > 0 && taken?.step !== step : moved >= height);
    if (came || recent().some((one) => one.label !== label)) return;
    taken = { step, x: clientX, y: clientY };
    onTake();
  }

  return (
    <button ref={button} type="button" className="table-action" onClick={take}>
      {label}
    </button>
  );
}

const listFormat = new Intl.ListFormat("pt-BR");

export function ProposalsPage() {
  const { activeCompany, activeRole } = useCompany();
  const [proposals, setProposals] = useState<Proposal[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [filter, setFilter] = useState<"all" | ProposalStatus>("all");
  const [query, setQuery] = useState("");
  const [showForm, setShowForm] = useState(false);
  const [loading, setLoading] = useState(true);
  /** Whether the last read answered: without it, no proposals means nothing. */
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  useFormFocus(showForm && (editingId ?? "new"));
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<Proposal | null>(null);
  const [error, setError] = useState("");
  /** Each refusal is an alert of its own: the same words twice are said twice. */
  const [refusals, setRefusals] = useState(0);
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  /** What the person has to know about the PDFs that were made, by the number of the proposal. */
  const [cautions, setCautions] = useState<Record<string, string[]>>({});
  const [receivableDates, setReceivableDates] = useState<Record<string, string>>({});
  /** The proposals that are being changed. */
  const [changing, setChanging] = useState<string[]>([]);
  /** The ones whose PDF is being made. */
  const [printing, setPrinting] = useState<string[]>([]);
  const [form, setForm] = useState({
    customer_id: "",
    title: "",
    issue_date: localDate(),
    valid_until: localDateIn(15),
    discount: "",
    notes: "",
  });
  const [items, setItems] = useState<ProposalItemForm[]>([
    { description: "", quantity: "1", unit_price: "" },
  ]);

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // The proposal in the form, as it was opened: what differs from it was not saved yet. Once it was saved in part, the
  // database may have lowered the discount by itself, to what the items added up to.
  const opened = useRef<{ proposal: Proposal; as: string; inPart?: boolean } | null>(null);
  // Its items as the database has them, with the ones that were already saved from the form. What differs from them there,
  // someone else changed.
  const knownItems = useRef(new Map<string, string>());
  // Its items are read first. By the time they arrive the form may have been opened or closed again.
  const openings = useRef(0);
  // The new one of this form, when it was saved only in part and could not be removed: saving again starts by that. Not
  // `sure`, there was no answer to something: it may not be there, or be there complete.
  const leftover = useRef<{ id: string; sure: boolean } | null>(null);

  /**
   * `quiet` keeps what is on the screen, messages included, while it is read again; `saved` when that follows a change, and
   * `refused` when the form already says what went wrong.
   */
  async function load({ quiet = false, saved = false, refused = false } = {}) {
    if (!supabase || !activeCompany) return;
    const client = supabase;
    const companyId = activeCompany.id;
    const read = ++latestRead.current;
    if (!quiet) {
      setLoading(true);
      setError("");
    }

    const [proposalResult, customerResult] = await Promise.all([
      readRows<Proposal>((from, to) =>
        client
          .from("proposals")
          .select(
            "id, customer_id, proposal_number, title, status, issue_date, valid_until, notes, subtotal, discount, total, converted_transaction_id",
            { count: "exact" },
          )
          .eq("company_id", companyId)
          .order("proposal_number", { ascending: false })
          .order("id")
          .range(from, to),
      ),
      readRows<Customer>((from, to) =>
        client
          .from("business_partners")
          .select("id, name, active, kind", { count: "exact" })
          .eq("company_id", companyId)
          .order("name")
          .order("id")
          .range(from, to),
      ),
    ]);
    if (read !== latestRead.current) return;

    setLoaded(!proposalResult.error && !customerResult.error);
    if (proposalResult.error || customerResult.error) {
      if (!refused) {
        setError(
          (saved && SAVED_UNREAD) ||
            proposalResult.error?.message ||
            customerResult.error?.message ||
            "Erro ao carregar propostas.",
        );
      }
    } else {
      setProposals(proposalResult.data);
      const loadedCustomers = customerResult.data;
      setCustomers(loadedCustomers);
      setForm((current) => ({
        ...current,
        customer_id:
          current.customer_id ||
          loadedCustomers.find(
            (customer) =>
              customer.active && (customer.kind === "customer" || customer.kind === "both"),
          )?.id ||
          "",
      }));
    }

    setLoading(false);
  }

  useEffect(() => {
    setCautions({});
    void load();
  }, [activeCompany?.id]);

  const customerNames = useMemo(
    () => new Map(customers.map((customer) => [customer.id, customer.name])),
    [customers],
  );

  const activeCustomers = customers.filter(
    (customer) =>
      customer.active && (customer.kind === "customer" || customer.kind === "both"),
  );

  const editing = proposals.find((proposal) => proposal.id === editingId);
  // The saved one stays, even deactivated since then: the form shows what is saved.
  const customerOptions = customers.filter(
    ({ id, active, kind }) => kind !== "supplier" && (active || id === editing?.customer_id),
  );
  const customerId = customerOptions.some(({ id }) => id === form.customer_id) ? form.customer_id : "";
  // Archived as expired, it waits for an answer again with a date that did not pass.
  const reopens = editing?.status === "expired" && (!form.valid_until || form.valid_until >= localDate());

  const calculatedSubtotal = useMemo(
    () =>
      itemsInCents(
        items
          .map((item) => ({ quantity: parseMoney(item.quantity, 3), unit_price: parseMoney(item.unit_price) }))
          .filter(({ quantity, unit_price }) => Number.isFinite(quantity) && Number.isFinite(unit_price)),
      ) / 100,
    [items],
  );

  const calculatedDiscount = inCents(parseMoney(form.discount)) / 100;
  const calculatedTotal = Math.max(
    0,
    (inCents(calculatedSubtotal) - (Number.isFinite(calculatedDiscount) ? inCents(calculatedDiscount) : 0)) / 100,
  );

  const summary = useMemo(() => {
    const currentMonth = localDate().slice(0, 7);
    return {
      total: proposals.length,
      open: proposals.filter((proposal) => ["draft", "sent"].includes(proposal.status)).length,
      approvedValue: proposals
        .filter((proposal) => proposal.status === "approved")
        .reduce((sum, proposal) => sum + Number(proposal.total), 0),
      monthValue: proposals
        .filter((proposal) => proposal.issue_date.slice(0, 7) === currentMonth)
        .reduce((sum, proposal) => sum + Number(proposal.total), 0),
    };
  }, [proposals]);

  const visibleProposals = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("pt-BR");

    return proposals.filter((proposal) => {
      if (filter !== "all" && statusToday(proposal) !== filter) return false;

      if (!normalized) return true;

      const customerName = customerNames.get(proposal.customer_id) ?? "";
      return (
        proposal.title.toLocaleLowerCase("pt-BR").includes(normalized) ||
        customerName.toLocaleLowerCase("pt-BR").includes(normalized) ||
        String(proposal.proposal_number).includes(normalized)
      );
    });
  }, [proposals, filter, query, customerNames]);

  function updateItem(index: number, field: keyof ProposalItemForm, value: string) {
    setItems((current) =>
      current.map((item, itemIndex) =>
        itemIndex === index ? { ...item, [field]: value } : item,
      ),
    );
  }

  function addItem() {
    setItems((current) => [
      ...current,
      { description: "", quantity: "1", unit_price: "" },
    ]);
  }

  function removeItem(index: number) {
    setItems((current) => {
      if (current.length === 1) {
        return [{ description: "", quantity: "1", unit_price: "" }];
      }
      return current.filter((_, itemIndex) => itemIndex !== index);
    });
  }

  /** Left in part, or without knowing whether it was saved: the person has to know that it is in the list. */
  function leaveLeftover(opening?: string) {
    if (opened.current?.inPart) {
      // Its items are saved one by one, and the total follows them: the list on the screen may be from before that.
      const again = opened.current.proposal.id === opening;
      void load({ quiet: true }).then(() => {
        if (!again) setError("Parte da alteração da proposta pode já ter sido salva. Confira como ela está na lista.");
      });
    }
    const left = leftover.current;
    leftover.current = null;
    if (!supabase || !activeCompany || !left || left.id === opening) return;
    const look = supabase.from("proposals").select("id").match({ id: left.id, company_id: activeCompany.id }).retry(false);
    void Promise.all([look, load({ quiet: true })]).then(([{ data, error: lookError }]) => {
      if (left.sure && (data?.length || lookError)) {
        setError("A proposta que você tentou salvar ficou incompleta na lista. Edite para terminar, ou exclua.");
      } else if (data?.length) {
        setError("A proposta que você tentou salvar já está na lista, mas pode estar incompleta. Confira os itens, o desconto e o total dela antes de fazer outra.");
      } else if (lookError) {
        setError("A proposta que você tentou salvar pode ter ficado incompleta na lista. Confira antes de fazer outra.");
      }
    });
  }

  function resetProposalForm() {
    leaveLeftover();
    openings.current += 1;
    setForm({
      customer_id: activeCustomers[0]?.id ?? "",
      title: "",
      issue_date: localDate(),
      valid_until: localDateIn(15),
      discount: "",
      notes: "",
    });
    setItems([{ description: "", quantity: "1", unit_price: "" }]);
    setEditingId(null);
    opened.current = null;
    setShowForm(false);
    setError("");
    setFormError("");
  }

  /** It was deleted, or became a bill: nothing of it is left to save. */
  function closeFormOf(proposal: Proposal) {
    if (opened.current?.proposal.id !== proposal.id) return;
    opened.current = null;
    resetProposalForm();
  }

  function openNewProposal() {
    openings.current += 1;
    leaveLeftover();
    setEditingId(null);
    opened.current = null;
    setForm({
      customer_id: activeCustomers[0]?.id ?? "",
      title: "",
      issue_date: localDate(),
      valid_until: localDateIn(15),
      discount: "",
      notes: "",
    });
    setItems([{ description: "", quantity: "1", unit_price: "" }]);
    setError("");
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  async function editProposal(proposal: Proposal) {
    if (!supabase || proposal.converted_transaction_id) return;

    const opening = ++openings.current;
    setError("");

    const { data, error: itemsError } = await supabase
      .from("proposal_items")
      .select("id, description, quantity, unit_price, sort_order")
      .eq("proposal_id", proposal.id)
      .eq("company_id", activeCompany?.id ?? "")
      .order("sort_order");
    if (opening !== openings.current) return;

    if (itemsError) {
      setError(describeError(itemsError.message, "Não foi possível carregar os itens desta proposta."));
      return;
    }

    const loadedItems = (data ?? []) as Array<{
      id: string;
      description: string;
      quantity: number | string;
      unit_price: number | string;
    }>;

    const savedForm = formOf(proposal);
    const savedItems = loadedItems.length > 0
      ? loadedItems.map((item) => ({
          id: item.id,
          description: item.description,
          quantity: String(item.quantity).replace(".", ","),
          unit_price: String(item.unit_price).replace(".", ","),
        }))
      : [{ description: "", quantity: "1", unit_price: "" }];

    leaveLeftover(proposal.id);
    setEditingId(proposal.id);
    knownItems.current = new Map(loadedItems.map((item) => [item.id, contentOf(item)]));
    opened.current = { proposal, as: JSON.stringify([savedForm, savedItems]) };
    setForm(savedForm);
    setItems(savedItems);
    setFormError("");
    setShowForm(true);
    goToForm();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    if (!customerId) {
      setFormError("Selecione um cliente.");
      return;
    }

    const normalizedItems = items.map((item) => ({
      id: item.id,
      description: item.description.trim(),
      quantity: parseMoney(item.quantity, 3),
      unit_price: parseMoney(item.unit_price),
    }));

    for (const [index, item] of normalizedItems.entries()) {
      const wrong =
        item.description.length < 2
          ? { field: "description", text: "a descrição" }
          : !(Number.isFinite(item.quantity) && item.quantity > 0)
            ? { field: "quantity", text: "a quantidade" }
            : !(Number.isFinite(item.unit_price) && item.unit_price >= 0)
              ? { field: "price", text: "o valor unitário" }
              : null;
      if (!wrong) continue;
      setFormError(`Confira ${wrong.text} do item ${index + 1}.`);
      refuseField(event.currentTarget as HTMLElement, `${wrong.field}-${index}`);
      return;
    }

    const discount = calculatedDiscount;
    if (!Number.isFinite(discount) || discount < 0 || discount > calculatedSubtotal) {
      setFormError("O desconto deve estar entre zero e o subtotal da proposta.");
      refuseField(event.currentTarget as HTMLElement, "discount");
      return;
    }

    const saved = {
      customer_id: customerId,
      title: form.title.trim(),
      issue_date: form.issue_date,
      valid_until: form.valid_until || null,
      notes: form.notes.trim() || null,
    };
    const amounts = { discount, subtotal: calculatedSubtotal, total: calculatedTotal };

    // One that was on its way to the form would take the place of what is being saved.
    openings.current += 1;
    setSaving(true);
    setFormError("");
    const refuse = (message: string) => {
      setFormError(message);
      setSaving(false);
      // Part of it may be saved already: the list shows what there is, and a bill is made from that.
      void load({ quiet: true, refused: true });
    };

    if (editingId) {
      const existingItems = normalizedItems.filter((item) => item.id);
      const newItems = normalizedItems.filter((item) => !item.id);

      // Someone else may have made its bill, or deleted it, or changed what is in it, since the form was opened.
      const [{ data: current, error: currentError }, { data: currentItems, error: currentItemsError }] = await Promise.all([
        supabase
          .from("proposals")
          .select("converted_transaction_id, customer_id, title, issue_date, valid_until, discount, notes")
          .eq("id", editingId)
          .eq("company_id", activeCompany.id),
        supabase
          .from("proposal_items")
          .select("id, description, quantity, unit_price")
          .eq("proposal_id", editingId)
          .eq("company_id", activeCompany.id),
      ]);

      const readError = currentError ?? currentItemsError;
      if (readError) return refuse(describeError(readError.message, "Não foi possível atualizar esta proposta."));
      if (!current?.length) return refuse(await whyUnsaved(activeCompany.id, "proposals", editingId, "Esta proposta foi excluída."));
      if (current[0].converted_transaction_id) {
        return refuse("Esta proposta já virou conta a receber e não pode mais ser alterada.");
      }
      // What someone else changed is not undone, and the total is of the items that the form shows. What is there already
      // as the form has it was saved from here, and only the answer was lost.
      const { proposal: before, inPart } = opened.current!;
      const asNow = JSON.stringify(formOf(current[0]));
      const inForm = new Map(existingItems.map((item) => [item.id, contentOf(item)]));
      const inDatabase = new Map((currentItems ?? []).map((item) => [item.id as string, contentOf(item)]));
      if (
        [...inDatabase].some(([id, content]) => ![knownItems.current.get(id), inForm.get(id)].includes(content)) ||
        existingItems.some((item) => !inDatabase.has(item.id as string)) ||
        ![{ ...before, ...(inPart && { discount: current[0].discount }) }, { ...saved, discount }].some(
          (proposal) => JSON.stringify(formOf(proposal)) === asNow,
        )
      ) {
        return refuse(
          "Esta proposta mudou depois que você a abriu, e nada foi salvo. Feche e abra de novo para ver como ela está.",
        );
      }

      opened.current!.inPart = true;
      const removedIds = [...knownItems.current.keys()].filter((id) => !inForm.has(id));

      for (const [index, item] of existingItems.entries()) {
        const { error: itemUpdateError } = await supabase
          .from("proposal_items")
          .update({
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            sort_order: index,
          })
          .eq("id", item.id as string)
          .eq("proposal_id", editingId)
          .eq("company_id", activeCompany.id);

        if (itemUpdateError) {
          return refuse(describeError(itemUpdateError.message, "Não foi possível atualizar um dos itens da proposta."));
        }
        knownItems.current.set(item.id as string, contentOf(item));
      }

      if (newItems.length > 0) {
        const addedIds = newItems.map(() => crypto.randomUUID() as string);
        const made = await createOnce(
          "proposal_items",
          newItems.map((item, index) => ({
            id: addedIds[index],
            company_id: activeCompany.id,
            proposal_id: editingId,
            description: item.description,
            quantity: item.quantity,
            unit_price: item.unit_price,
            sort_order: existingItems.length + index,
          })),
        );

        // They are saved, or may be: with a refusal from here on, saving again does not add them twice. The ones that nobody
        // knows about are known by their ids, and give way to the new ones.
        if (made.saved || made.unsure) addedIds.forEach((id, index) => knownItems.current.set(id, contentOf(newItems[index])));
        if (!made.saved) return refuse(made.refused);
        const newOnes = items.filter((item) => !item.id);
        setItems(items.map((item) => (item.id ? item : { ...item, id: addedIds[newOnes.indexOf(item)] })));
      }

      if (removedIds.length > 0) {
        const { error: removedItemsError } = await supabase
          .from("proposal_items")
          .delete()
          .in("id", removedIds)
          .eq("proposal_id", editingId)
          .eq("company_id", activeCompany.id);

        if (removedItemsError) {
          return refuse(describeError(removedItemsError.message, "Não foi possível remover um dos itens antigos da proposta."));
        }
      }

      const change = { ...(reopens && { status: "draft" as const }), ...saved, ...amounts };
      const { data: updated, error: proposalUpdateError } = await supabase
        .from("proposals")
        .update({ ...change, updated_at: new Date().toISOString() })
        .eq("id", editingId)
        .eq("company_id", activeCompany.id)
        .select("id");

      if (proposalUpdateError) {
        return refuse(describeError(proposalUpdateError.message, "Não foi possível atualizar esta proposta."));
      }
      if (!updated.length) return refuse(await whyUnsaved(activeCompany.id, "proposals", editingId));

      // The row changes at once: opened again before the list is read, the form shows what was saved.
      setProposals((current) => current.map((row) => (row.id === editingId ? { ...row, ...change } : row)));
    } else {
      /** Takes out one that was saved only in part, while nobody made anything of it: from the list it can be sent. */
      const removePart = async ({ id, sure }: { id: string; sure: boolean }, message = "") => {
        const { error: removeError } = await supabase!
          .from("proposals")
          .delete()
          .match({ id, company_id: activeCompany.id, status: "draft" });

        leftover.current = removeError ? { id, sure } : null;
        if (removeError && !sure) {
          refuse(removeError.code ? describeError(removeError.message) : NO_ANSWER);
        } else if (removeError) {
          refuse(
            `${describeError(message || removeError.message)} A proposta ficou incompleta na lista: salve de novo para terminar, ou exclua a que ficou.`,
          );
        } else if (message) refuse(message);
        return !removeError;
      };

      if (leftover.current && !(await removePart(leftover.current))) return;

      const proposalId = crypto.randomUUID() as string;
      const made = await createOnce("proposals", [
        { ...saved, id: proposalId, company_id: activeCompany.id, discount: 0, subtotal: 0, total: 0 },
      ]);

      if (!made.saved) {
        // It may be there, without its items.
        if (made.unsure) leftover.current = { id: proposalId, sure: false };
        // Its number is the next one: another computer can have taken it at the same moment.
        return refuse(made.code === "23505" ? "Outra proposta foi criada no mesmo instante, e esta não foi salva. Salve de novo." : made.refused);
      }

      const { error: itemsError } = await supabase.from("proposal_items").insert(
        normalizedItems.map((item, index) => ({
          company_id: activeCompany.id,
          proposal_id: proposalId,
          description: item.description,
          quantity: item.quantity,
          unit_price: item.unit_price,
          sort_order: index,
        })),
      );

      if (itemsError) return void removePart({ id: proposalId, sure: Boolean(itemsError.code) }, itemsError.message || NOT_CREATED);

      if (discount > 0) {
        const { error: discountError } = await supabase
          .from("proposals")
          .update({ ...amounts, updated_at: new Date().toISOString() })
          .eq("id", proposalId);

        if (discountError) return void removePart({ id: proposalId, sure: Boolean(discountError.code) }, discountError.message || NOT_CREATED);
      }
    }

    setSaving(false);
    opened.current = null;
    resetProposalForm();
    await load({ quiet: Boolean(editingId), saved: true });
  }

  /** Pressed again for lack of an answer, a proposal does not ask for the same thing twice. */
  async function changeOnce(proposal: Proposal, change: () => Promise<void>) {
    if (changing.includes(proposal.id)) return;
    setChanging((current) => [...current, proposal.id]);
    await change().finally(() => setChanging((current) => current.filter((id) => id !== proposal.id)));
  }

  /** Shows at once what the database just accepted, and reads the list again behind it. */
  function showSaved(proposal: Proposal, change: Partial<Proposal>) {
    setProposals((current) => current.map((row) => (row.id === proposal.id ? { ...row, ...change } : row)));
    void load({ quiet: true, saved: true });
  }

  /** The message that was there at the press only goes with the answer: the rows would move from under the pointer. */
  function showAnswer(refusal: { message: string } | null) {
    setError((current) => refusal?.message ?? (current === error ? "" : current));
    if (refusal) setRefusals((count) => count + 1);
  }

  async function setStatus(proposal: Proposal, status: ProposalStatus) {
    if (!supabase) return;

    const { error: updateError } = await supabase
      .from("proposals")
      .update({
        status,
        updated_at: new Date().toISOString(),
      })
      .eq("id", proposal.id);

    showAnswer(updateError);
    if (!updateError) showSaved(proposal, { status });
  }

  function requestDeleteProposal(proposal: Proposal) {
    if (deletingId) return;
    setPendingDelete(proposal);
  }

  async function confirmDeleteProposal() {
    if (!supabase || !activeCompany || !pendingDelete || deletingId) return;
    const proposal = pendingDelete;
    setDeletingId(proposal.id);
    setError("");

    const { error: deleteError } = await supabase
      .from("proposals")
      .delete()
      .eq("id", proposal.id)
      .eq("company_id", activeCompany.id);

    if (deleteError) {
      setError(getDeleteErrorMessage(deleteError, "esta proposta"));
      setDeletingId(null);
      setPendingDelete(null);
      return;
    }

    setProposals((current) => current.filter((row) => row.id !== proposal.id));
    setDeletingId(null);
    setPendingDelete(null);
    closeFormOf(proposal);
    await load({ quiet: true, saved: true });
  }

  const waitsInForm = (proposal: Proposal) =>
    opened.current?.proposal.id === proposal.id && opened.current.as !== JSON.stringify([form, items]);

  /** Of what is saved now, and not of what the list read some time ago: it goes to the customer. */
  async function makePdf(proposal: Proposal) {
    if (!supabase || !activeCompany) return;
    const number = formatProposalNumber(proposal.proposal_number);
    setCautions(({ [number]: _, ...others }) => others);
    if (waitsInForm(proposal)) {
      showAnswer({ message: "Salve ou cancele a edição desta proposta antes de gerar o PDF." });
      return;
    }

    const unread = "Não foi possível ler esta proposta para gerar o PDF.";
    const [saved, savedItems, company] = await Promise.all([
      supabase
        .from("proposals")
        .select("customer_id, proposal_number, title, status, issue_date, valid_until, notes, subtotal, discount, total, converted_transaction_id")
        .eq("id", proposal.id)
        .eq("company_id", activeCompany.id),
      supabase
        .from("proposal_items")
        .select("description, quantity, unit_price")
        .eq("proposal_id", proposal.id)
        .eq("company_id", activeCompany.id)
        .order("sort_order"),
      supabase
        .from("companies")
        // Whole, and not column by column: a database that does not have the Pix yet refuses to be asked for it.
        .select("*")
        .eq("id", activeCompany.id),
    ]);
    const readError = saved.error ?? savedItems.error ?? company.error;
    if (readError) return showAnswer({ message: describeError(readError.message, unread) });
    if (!saved.data?.length) {
      void load({ quiet: true, refused: true }); // its row goes away too
      return showAnswer({ message: "Esta proposta não foi encontrada: ela foi excluída, ou seu acesso a esta empresa mudou." });
    }

    const document = saved.data[0] as ProposalDocument["proposal"] & Pick<Proposal, "customer_id" | "status" | "converted_transaction_id">;
    const documentItems = (savedItems.data ?? []) as ProposalDocument["items"];
    if (!addsUp(document, documentItems)) {
      const next = proposal.converted_transaction_id
        ? "Ela já virou conta a receber e não pode mais ser alterada."
        : activeRole === "viewer"
          ? "Peça a quem edita as propostas para conferir."
          : "Confira em Editar e tente de novo.";
      return showAnswer({
        message: `O PDF não foi gerado: os itens desta proposta não somam o total dela. Ela pode estar mudando em outro computador, ou ter ficado incompleta. ${next}`,
      });
    }

    const { logo_url: logoAddress, pix_key: pixKey, pix_on_proposals: pixWanted, ...companyData } = (company.data?.[0] ?? {
      name: activeCompany.name,
    }) as ProposalDocument["company"] & { logo_url?: string | null; pix_key?: string | null; pix_on_proposals?: boolean };
    // After it becomes a bill, it is charged in Contas a receber: by both, the customer could pay twice.
    const payable = !["rejected", "expired"].includes(statusToday(document)) && !document.converted_transaction_id && Number(document.total) > 0;
    let logoProblem = "";
    const [customer, logo] = await Promise.all([
      supabase.from("business_partners").select("name, document, email, phone, city").eq("id", document.customer_id).eq("company_id", activeCompany.id),
      logoAddress
        ? readLogo(logoAddress).then(
            (picture) => {
              if (!picture) logoProblem = "o PDF saiu sem a logo da empresa, que é branca e não apareceria no papel.";
              return picture;
            },
            () => {
              logoProblem = `o PDF saiu sem a logo da empresa, que não pôde ser lida. Tente de novo ou ${activeRole === "owner" || activeRole === "admin" ? "envie a logo outra vez em Configurações" : "fale com quem administra a empresa"}.`;
              return null;
            },
          )
        : null,
    ]);
    if (customer.error || !customer.data?.length) {
      return showAnswer({ message: describeError(customer.error?.message ?? "", unread) });
    }

    const { file, lost } = proposalPdf({
      company: companyData,
      customer: customer.data[0],
      proposal: document,
      items: documentItems,
      logo,
      pix: pixKey && pixWanted && payable
        ? { key: pixKey, code: pixCode({ key: pixKey, name: companyData.name, city: companyData.address_city, cents: inCents(Number(document.total)) }) }
        : null,
    });
    saveFile(new Blob([file], { type: "application/pdf" }), proposalFileName(document));
    showAnswer(null);
    const problems = [logoProblem, lost ? "o PDF não tem emojis nem letras de outros alfabetos. Confira o texto antes de enviar." : ""].filter(Boolean);
    if (problems.length) setCautions((current) => ({ ...current, [number]: problems }));
  }

  /** Pressed again while it is being made, it does not save two files. */
  async function printOnce(proposal: Proposal) {
    if (printing.includes(proposal.id)) return;
    setPrinting((current) => [...current, proposal.id]);
    await makePdf(proposal)
      .catch(() => showAnswer({ message: "Não foi possível gerar o PDF desta proposta. Tente de novo." }))
      .finally(() => setPrinting((current) => current.filter((id) => id !== proposal.id)));
  }

  async function convertToReceivable(proposal: Proposal) {
    if (!supabase) return;
    // The bill takes what is saved. What waits in the form could no longer be saved after it.
    if (waitsInForm(proposal)) {
      showAnswer({ message: "Salve ou cancele a edição desta proposta antes de gerar a conta a receber." });
      return;
    }
    const dueDate = receivableDates[proposal.id] ?? localDate();
    if (!dueDate) {
      showAnswer({ message: "Informe o vencimento da conta a receber." });
      return;
    }

    const { data: transactionId, error: rpcError } = await supabase.rpc("convert_proposal_to_receivable", {
      p_proposal_id: proposal.id,
      p_due_date: dueDate,
    });

    showAnswer(rpcError);
    if (rpcError) return;
    closeFormOf(proposal);
    showSaved(proposal, { converted_transaction_id: transactionId });
  }

  const loadFailed = !loaded && !loading && proposals.length === 0;
  const convertedCount = proposals.filter((proposal) => proposal.converted_transaction_id).length;

  /** The same problem in several is said once, with the numbers of all of them. */
  const cautionText = [...new Set(Object.values(cautions).flat())]
    .map((problem) => {
      const numbers = Object.keys(cautions).filter((number) => cautions[number].includes(problem));
      return `${numbers.length > 1 ? "Propostas" : "Proposta"} ${listFormat.format(numbers)}: ${problem}`;
    })
    .join(" ");

  return (
    <>
      <PageHeader
        title="Propostas"
        actions={
          <button
            type="button"
            className={showForm ? "ghost write-action" : "primary"}
            onClick={() => {
              if (showForm) resetProposalForm();
              else openNewProposal();
            }}
            disabled={saving}
          >
            {showForm ? "Fechar" : <><span className="button-plus">+</span> Nova proposta</>}
          </button>
        }
      />

      {!loading && !loadFailed && proposals.length > 0 && (
        <MetricStrip label="Resumo das propostas">
          <Metric label="Total de propostas" value={summary.total} note={`${summary.open} em aberto`} />
          <Metric label="Aprovadas" value={money.format(summary.approvedValue)} />
          <Metric label="Emitidas no mês" value={money.format(summary.monthValue)} />
          <Metric label="Viraram conta a receber" value={convertedCount} />
        </MetricStrip>
      )}

      {showForm && (
        <form className="panel form-panel" onSubmit={submit}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>{editingId ? "Editar proposta" : "Nova proposta"}</h2>
              {editingId && <p>O número e o histórico da proposta são preservados.</p>}
            </div>
            <div className="form-grid">
              <label className="col-7">
                Título
                <input
                  value={form.title}
                  onChange={(event) => setForm({ ...form, title: event.target.value })}
                  placeholder="Ex.: Projeto de consultoria"
                  required
                />
              </label>
              <label className="col-5">
                Cliente
                <select
                  value={customerId}
                  onChange={(event) => setForm({ ...form, customer_id: event.target.value })}
                  required
                >
                  <option value="" disabled>Selecione</option>
                  {customerOptions.map((customer) => (
                    <option key={customer.id} value={customer.id}>
                      {customer.name}{customer.active ? "" : " · inativo"}
                    </option>
                  ))}
                </select>
              </label>
              <label className="col-3">
                Emissão
                <DateInput
                  value={form.issue_date}
                  onChange={(issue_date) => setForm({ ...form, issue_date })}
                  required
                />
              </label>
              <label className="col-3">
                Válida até
                <DateInput
                  key={editingId}
                  min={form.issue_date}
                  value={form.valid_until}
                  onChange={(valid_until) => setForm({ ...form, valid_until })}
                />
                {reopens && <small>Ao salvar, a proposta volta a ser um rascunho.</small>}
              </label>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Itens</h3>
              <p>O total de cada linha é a quantidade vezes o valor unitário.</p>
            </div>
            <div className="line-items">
              <div className="line-items-head" aria-hidden="true">
                <span>Descrição</span>
                <span>Quantidade</span>
                <span>Valor unitário</span>
                <span className="num">Total</span>
              </div>
              {items.map((item, index) => {
                const quantity = parseMoney(item.quantity, 3);
                const unitPrice = parseMoney(item.unit_price);
                const lineTotal =
                  Number.isFinite(quantity) && Number.isFinite(unitPrice)
                    ? quantity * unitPrice
                    : 0;

                return (
                  <div className="line-item" key={index}>
                    <input
                      aria-label={`Descrição do item ${index + 1}`}
                      data-field={`description-${index}`}
                      value={item.description}
                      onChange={(event) => updateItem(index, "description", event.target.value)}
                      placeholder="Produto ou serviço"
                      required
                    />
                    <input
                      aria-label={`Quantidade do item ${index + 1}`}
                      data-field={`quantity-${index}`}
                      value={item.quantity}
                      onChange={(event) => updateItem(index, "quantity", event.target.value)}
                      inputMode="decimal"
                      required
                    />
                    <span className="input-group">
                      <span aria-hidden="true">R$</span>
                      <input
                        aria-label={`Valor unitário do item ${index + 1}`}
                        data-field={`price-${index}`}
                        value={item.unit_price}
                        onChange={(event) => updateItem(index, "unit_price", event.target.value)}
                        inputMode="decimal"
                        placeholder="0,00"
                        required
                      />
                    </span>
                    <strong className="num">{money.format(lineTotal)}</strong>
                    <button
                      type="button"
                      className="icon-button"
                      onClick={(event) => {
                        dropSecondClick();
                        clearRefused(event.currentTarget.form);
                        removeItem(index);
                      }}
                      title="Remover item"
                      aria-label={`Remover item ${index + 1}`}
                    >
                      <InterfaceIcon name="close" />
                    </button>
                  </div>
                );
              })}
              <div>
                <button type="button" className="text-button" onClick={addItem}>
                  <span className="button-plus">+</span> Adicionar item
                </button>
              </div>
            </div>
          </div>

          <div className="form-section">
            <div className="form-section-heading">
              <h3>Fechamento</h3>
              <p>Desconto e condições que valem para a proposta inteira.</p>
            </div>
            <div className="form-grid">
              <label className="col-8">
                Observações (opcional)
                <input
                  value={form.notes}
                  onChange={(event) => setForm({ ...form, notes: event.target.value })}
                  placeholder="Condições, escopo ou informações adicionais"
                />
                <small>O cliente lê isto no PDF da proposta.</small>
              </label>
              <label className="col-4">
                Desconto
                <span className="input-group">
                  <span aria-hidden="true">R$</span>
                  <input
                    data-field="discount"
                    value={form.discount}
                    onChange={(event) => setForm({ ...form, discount: event.target.value })}
                    inputMode="decimal"
                    placeholder="0,00"
                  />
                </span>
              </label>
              <dl className="sum-list col-12">
                <div><dt>Subtotal</dt><dd>{money.format(calculatedSubtotal)}</dd></div>
                <div>
                  <dt>Desconto</dt>
                  <dd>{flowMoney("expense", Number.isFinite(calculatedDiscount) ? calculatedDiscount : 0)}</dd>
                </div>
                <div className="sum-total"><dt>Total</dt><dd>{money.format(calculatedTotal)}</dd></div>
              </dl>
            </div>
          </div>

          {customerOptions.length === 0 && (
            <Notice tone="warning">Cadastre ao menos um cliente ativo antes de criar uma proposta.</Notice>
          )}
          {/* Held in sight: the refused item can be far above. */}
          {formError && <Notice tone="error" onClose={() => setFormError("")}>{formError}</Notice>}

          <div className="form-actions">
            <button type="button" className="ghost" onClick={resetProposalForm} disabled={saving}>
              Cancelar
            </button>
            <button
              className="primary"
              // While its bill is being made, what is typed here can no longer be saved.
              disabled={saving || customerOptions.length === 0 || changing.some((id) => id === editingId)}
              aria-busy={saving || undefined}
            >
              {saving ? "Salvando…" : editingId ? "Salvar alterações" : "Salvar proposta"}
            </button>
          </div>
        </form>
      )}

      {/* Before the refusal: of two, the last one stays in sight. */}
      {cautionText && <Notice tone="warning" onClose={() => setCautions({})}>{cautionText}</Notice>}
      {!loadFailed && error && (
        <Notice key={refusals} tone="error" onClose={() => setError("")}>{error}</Notice>
      )}

      <section className="panel table-panel">
        {!loading && proposals.length > 0 && (
          <div className="toolbar">
            <Segmented
              label="Situação"
              value={filter}
              options={(["all", "draft", "sent", "approved", "rejected", "expired"] as const).map((value) => ({
                value,
                label: value === "all" ? "Todas" : statusLabels[value],
              }))}
              onChange={setFilter}
            />
            <div className="input-group search-field">
              <InterfaceIcon name="search" />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Buscar proposta ou cliente"
                aria-label="Buscar proposta ou cliente"
              />
            </div>
          </div>
        )}

        {loading ? (
          <LoadingState label="Carregando propostas" />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar as propostas" message={error} onRetry={() => void load()} />
        ) : proposals.length === 0 ? (
          <EmptyState
            title="Nenhuma proposta ainda"
            action={!showForm && (
              <button type="button" className="ghost write-action" onClick={openNewProposal}>
                Criar primeira proposta
              </button>
            )}
          >
            Monte um orçamento, acompanhe a aprovação do cliente e gere a conta a receber sem digitar de novo.
          </EmptyState>
        ) : visibleProposals.length === 0 ? (
          <EmptyState
            title="Nada encontrado com estes filtros"
            action={
              <button type="button" className="ghost" onClick={() => { setFilter("all"); setQuery(""); }}>
                Mostrar todas
              </button>
            }
          >
            Mude a situação ou a busca para ver outras propostas.
          </EmptyState>
        ) : (
          <div className="table-scroll table-scroll--sticky">
            <table>
              <thead>
                <tr>
                  <th>Proposta</th>
                  <th>Cliente</th>
                  <th>Validade</th>
                  <th>Situação</th>
                  <th className="num">Total</th>
                  <th><span className="visually-hidden">Ações</span></th>
                </tr>
              </thead>
              <tbody>
                {visibleProposals.map((proposal) => {
                  const actualStatus = statusToday(proposal);
                  const nextStep =
                    actualStatus === "draft"
                      ? { label: "Marcar enviada", take: () => setStatus(proposal, "sent") }
                      : actualStatus === "sent"
                        ? { label: "Aprovar", take: () => setStatus(proposal, "approved") }
                        : actualStatus === "approved" && !proposal.converted_transaction_id
                          ? { label: "Gerar conta a receber", take: () => convertToReceivable(proposal) }
                          : null;

                  return (
                    <tr key={proposal.id}>
                      <td>
                        <strong>{proposal.title}</strong>
                        <small className="cell-subtitle">
                          {formatProposalNumber(proposal.proposal_number)}, emitida em {new Date(proposal.issue_date + "T12:00:00").toLocaleDateString("pt-BR")}
                        </small>
                      </td>
                      <td className="cell-muted">{customerNames.get(proposal.customer_id) ?? "Cliente removido"}</td>
                      <td className="num-date">
                        {proposal.valid_until
                          ? new Date(proposal.valid_until + "T12:00:00").toLocaleDateString("pt-BR")
                          : "Sem prazo"}
                      </td>
                      <td>
                        <Badge tone={statusTones[actualStatus]}>{statusLabels[actualStatus]}</Badge>
                        {proposal.converted_transaction_id && (
                          <small className="cell-subtitle">Conta a receber gerada</small>
                        )}
                      </td>
                      <td className="amount">{money.format(Number(proposal.total))}</td>
                      <td>
                        <RowActions>
                          {actualStatus === "approved" && nextStep && (
                            <DateInput
                              className="cell-date write-action"
                              aria-label={`Vencimento da conta a receber de ${proposal.title}`}
                              title="Vencimento da conta a receber"
                              value={receivableDates[proposal.id] ?? localDate()}
                              onChange={(date) =>
                                setReceivableDates((current) => ({ ...current, [proposal.id]: date }))
                              }
                            />
                          )}

                          {/* The same button from one step to the next: it keeps the focus. */}
                          {nextStep && (
                            <NextStep label={nextStep.label} onTake={() => void changeOnce(proposal, nextStep.take)} />
                          )}

                          <button
                            type="button"
                            className="table-action read-action"
                            aria-label={`PDF de ${proposal.title}, ${formatProposalNumber(proposal.proposal_number)}`}
                            title="Baixar em PDF, para enviar ao cliente"
                            aria-busy={printing.includes(proposal.id) || undefined}
                            onClick={() => void printOnce(proposal)}
                          >
                            PDF
                          </button>

                          {!proposal.converted_transaction_id && (
                            <button
                              type="button"
                              className="table-action"
                              onClick={() => void editProposal(proposal)}
                              disabled={saving}
                            >
                              Editar
                            </button>
                          )}

                          <RowMenu
                            name={`${proposal.title}, ${formatProposalNumber(proposal.proposal_number)}`}
                            busy={changing.includes(proposal.id) || (saving && proposal.id === editingId)}
                            items={[
                              ...(actualStatus === "sent"
                                ? [{ label: "Rejeitar", onSelect: () => changeOnce(proposal, () => setStatus(proposal, "rejected")) }]
                                : []),
                              ...(actualStatus === "expired" && proposal.status !== "expired"
                                ? [{ label: "Arquivar expirada", onSelect: () => changeOnce(proposal, () => setStatus(proposal, "expired")) }]
                                : []),
                              { label: "Excluir", onSelect: () => requestDeleteProposal(proposal), danger: true },
                            ]}
                          />
                        </RowActions>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Excluir proposta?"
        description={pendingDelete ? `Você está prestes a excluir “${pendingDelete.title}”.` : ""}
        warning="Os itens da proposta serão removidos junto. Uma conta a receber já gerada, se existir, será preservada."
        confirmLabel="Excluir proposta"
        busy={Boolean(deletingId)}
        onCancel={() => { if (!deletingId) setPendingDelete(null); }}
        onConfirm={() => void confirmDeleteProposal()}
      />
    </>
  );
}
