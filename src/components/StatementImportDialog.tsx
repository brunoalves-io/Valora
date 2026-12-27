// TSX · StatementImportDialog.tsx · read a bank file, review its rows, import them · React
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import {
  Badge,
  Dialog,
  Flow,
  flowMoney,
  leftOutOfStatement,
  Metric,
  MetricStrip,
  money,
  Notice,
  plural,
  sidelessStatement,
} from "./ui";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import {
  parseStatementFile,
  savedSignatures,
  statementRowSignature,
  type StatementImportRow,
  type StatementParseResult,
} from "../lib/statementImport";

type Account = {
  id: string;
  name: string;
};

type ImportRowState = StatementImportRow & {
  selected: boolean;
  duplicate: boolean;
};

type ExistingEntry = {
  description: string;
  amount: number;
  type: "income" | "expense";
  due_date: string;
};

type Props = {
  open: boolean;
  companyId: string;
  accounts: Account[];
  onClose: () => void;
  onImported: () => Promise<void> | void;
};


export function StatementImportDialog({
  open,
  companyId,
  accounts,
  onClose,
  onImported,
}: Props) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [chosenAccountId, setAccountId] = useState("");
  // What the field shows is where the statement goes. One that was turned off meanwhile has to be chosen again.
  const accountId = accounts.some(({ id }) => id === chosenAccountId) ? chosenAccountId : "";
  const [rows, setRows] = useState<ImportRowState[]>([]);
  const [fileName, setFileName] = useState("");
  const [statement, setStatement] = useState<StatementParseResult | null>(null);
  const [parsing, setParsing] = useState(false);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [unchecked, setUnchecked] = useState(false);
  // One more for each file that is read, even with the name and the number of rows of the one before.
  const [filesRead, setFilesRead] = useState(0);
  const latestCheck = useRef(0);
  const [importing, setImporting] = useState(false);
  // The import stopped, and how much of it was saved is still to be read.
  const interrupted = useRef(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  useEffect(() => {
    if (!open) return;
    setAccountId((current) => current || accounts[0]?.id || "");
  }, [open, accounts]);

  useEffect(() => {
    if (open) return;
    setRows([]);
    setFileName("");
    setStatement(null);
    setParsing(false);
    setCheckingDuplicates(false);
    setUnchecked(false);
    setImporting(false);
    setError("");
    setSuccess("");
  }, [open]);

  /** Marks the rows that are already in the account: without that, importing could repeat them. */
  async function checkDuplicates() {
    const check = ++latestCheck.current;
    const checking = Boolean(open && accountId && rows.length && supabase);
    setCheckingDuplicates(checking);
    setUnchecked(false);
    if (!checking || !supabase) return;

    const client = supabase;
    const dates = rows.map((row) => row.date).sort();
    const { data, error: queryError } = await readRows<ExistingEntry>((from, to) =>
      client
        .from("transactions")
        .select("description, amount, type, due_date", { count: "exact" })
        .eq("company_id", companyId)
        .eq("account_id", accountId)
        .gte("due_date", dates[0])
        .lte("due_date", dates[dates.length - 1])
        .order("id")
        .range(from, to),
    );
    if (check !== latestCheck.current) return;

    setCheckingDuplicates(false);
    if (queryError) {
      setUnchecked(true);
      setError(
        `${interrupted.current ? "A importação foi interrompida. " : ""}Não foi possível conferir o que já está nesta conta. Confira de novo antes de importar, para não repetir lançamentos.`,
      );
      return;
    }

    // Two equal lines are two entries: only as many are marked as there are in the account, the ones sent first.
    const inAccount = new Map<string, number>();
    for (const { due_date: date, ...item } of data) {
      const signature = statementRowSignature({ date, ...item });
      inAccount.set(signature, (inAccount.get(signature) ?? 0) + 1);
    }
    const marked = new Set<number>();
    const turn = (row: ImportRowState) => (row.duplicate ? 0 : row.selected ? 1 : 2);
    const inTurn = [...rows.keys()].sort((a, b) => turn(rows[a]) - turn(rows[b]));
    const saved = rows.map(savedSignatures);
    // First the ones that say the same, so that no other one takes their place.
    for (const way of [0, 1]) {
      for (const index of inTurn) {
        const signature = marked.has(index) ? undefined : saved[index][way].find((one) => inAccount.get(one));
        if (!signature) continue;
        marked.add(index);
        inAccount.set(signature, inAccount.get(signature)! - 1);
      }
    }
    const entered = rows.filter((row, index) => row.selected && !row.duplicate && marked.has(index)).length;

    setRows((current) =>
      current.map((row, index) => ({
        ...row,
        duplicate: marked.has(index),
        selected: marked.has(index) ? false : row.duplicate ? true : row.selected,
      })),
    );
    setError(
      !interrupted.current
        ? ""
        : entered
          ? `A importação foi interrompida. ${plural(entered, "lançamento já entrou e aparece", "lançamentos já entraram e aparecem")} como “Já existe nesta conta”.`
          : "A importação foi interrompida e nenhum lançamento entrou. Tente novamente.",
    );
    if (interrupted.current && entered) void onImported();
    interrupted.current = false;
  }

  useEffect(() => {
    interrupted.current = false;
    void checkDuplicates();
  }, [open, accountId, companyId, filesRead]);

  const selectedCount = useMemo(
    () => rows.filter((row) => row.selected && !row.duplicate).length,
    [rows],
  );

  const duplicateCount = useMemo(
    () => rows.filter((row) => row.duplicate).length,
    [rows],
  );

  const totals = useMemo(() => {
    return rows.reduce(
      (result, row) => {
        if (!row.selected || row.duplicate) return result;
        if (row.type === "income") result.income += row.amount;
        else result.expense += row.amount;
        return result;
      },
      { income: 0, expense: 0 },
    );
  }, [rows]);

  async function handleFile(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    // The check of the file before this one is dropped: its answer would clear what is said about this one.
    latestCheck.current += 1;
    setCheckingDuplicates(false);
    setParsing(true);
    setUnchecked(false);
    setError("");

    try {
      const result = await parseStatementFile(file);
      setFileName(file.name);
      setStatement(result);
      setRows(
        result.rows.map((row) => ({
          ...row,
          selected: true,
          duplicate: false,
        })),
      );
      // The check of the lines comes right after: until it ends, nothing is said about them.
      setCheckingDuplicates(Boolean(accountId && supabase));
      setFilesRead((count) => count + 1);
    } catch (parseError) {
      // No line is left to check. With another account chosen meanwhile, the answer about the ones of before would clear the error.
      latestCheck.current += 1;
      setCheckingDuplicates(false);
      setRows([]);
      setFileName("");
      setStatement(null);
      setError(
        parseError instanceof Error
          ? parseError.message
          : "Não foi possível ler este arquivo.",
      );
    } finally {
      // Until then, what is on the screen is still of the file before this one.
      setSuccess("");
      setParsing(false);
    }
  }

  function toggleRow(id: string) {
    setRows((current) =>
      current.map((row) =>
        row.id === id && !row.duplicate
          ? { ...row, selected: !row.selected }
          : row,
      ),
    );
  }

  function toggleAll() {
    const selectable = rows.filter((row) => !row.duplicate);
    const allSelected = selectable.length > 0 && selectable.every((row) => row.selected);

    setRows((current) =>
      current.map((row) =>
        row.duplicate ? row : { ...row, selected: !allSelected },
      ),
    );
  }

  async function importSelected() {
    if (!supabase || !companyId) return;

    if (!accountId) {
      setError("Escolha a conta ou caixa que receberá o extrato.");
      return;
    }

    const selected = rows.filter((row) => row.selected && !row.duplicate);
    if (!selected.length) {
      setError("Selecione pelo menos um lançamento para importar.");
      return;
    }

    setImporting(true);
    setError("");
    setSuccess("");

    const payload = selected.map((row) => ({
      company_id: companyId,
      type: row.type,
      description: row.description,
      amount: row.amount,
      due_date: row.date,
      status: "paid",
      paid_at: `${row.date}T12:00:00.000Z`,
      account_id: accountId,
      category_id: null,
      cost_center_id: null,
      partner_id: null,
    }));

    for (let index = 0; index < payload.length; index += 300) {
      const chunk = payload.slice(index, index + 300);
      const { error: insertError } = await supabase
        .from("transactions")
        .insert(chunk);

      if (insertError) {
        // Part of them may be saved, or all of them with only the answer lost.
        interrupted.current = true;
        setImporting(false);
        return checkDuplicates();
      }
    }

    await onImported();
    setRows((current) =>
      current.map((row) =>
        row.selected && !row.duplicate
          ? { ...row, duplicate: true, selected: false }
          : row,
      ),
    );
    setSuccess(
      `${selected.length} lançamento${selected.length === 1 ? "" : "s"} importado${selected.length === 1 ? "" : "s"} com sucesso.`,
    );
    setImporting(false);
  }

  const reading = parsing || checkingDuplicates;
  const finished = Boolean(success) && selectedCount === 0;
  const selectableRows = rows.filter((row) => !row.duplicate);
  const leftOut = statement ? leftOutOfStatement(statement) : "";

  return (
    <Dialog
      open={open}
      size="lg"
      title="Importar extrato"
      description="Revise os lançamentos antes de gravar. O que já existe na mesma conta não entra de novo."
      busy={importing || reading}
      closeOnBackdrop={rows.length === 0}
      onClose={onClose}
      note={checkingDuplicates ? "Verificando possíveis duplicados..." : leftOut || undefined}
      actions={
        finished ? (
          <button type="button" className="primary" onClick={onClose}>Concluir</button>
        ) : (
          <>
            <button type="button" className="ghost" onClick={onClose} disabled={importing}>
              {success ? "Concluir" : "Cancelar"}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void (unchecked ? checkDuplicates() : importSelected())}
              disabled={importing || reading || !accountId || (selectedCount === 0 && !unchecked)}
              aria-busy={importing || undefined}
            >
              {importing
                ? "Importando..."
                : unchecked
                  ? "Conferir de novo"
                  : selectedCount > 0
                    ? `Importar ${plural(selectedCount, "lançamento", "lançamentos")}`
                    : "Importar lançamentos"}
            </button>
          </>
        )
      }
    >
      <div className="form-grid">
        <label className="col-5">
          Conta ou caixa
          <select
            value={accountId}
            onChange={(event) => setAccountId(event.target.value)}
            disabled={importing}
          >
            <option value="">Selecione</option>
            {accounts.map((account) => (
              <option key={account.id} value={account.id}>
                {account.name}
              </option>
            ))}
          </select>
        </label>

        <div className="field col-7">
          <span className="field-label">Arquivo do banco</span>
          <div className="file-field">
            <InterfaceIcon name="document" />
            <div>
              <strong>{fileName || "Nenhum arquivo escolhido"}</strong>
              <small>
                {statement
                  ? `${statement.format} · ${plural(rows.length, "lançamento encontrado", "lançamentos encontrados")}`
                  : "Aceita CSV, TXT, XLS, XLSX, ODS, OFX e QFX"}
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
              disabled={parsing || importing}
              aria-busy={parsing || undefined}
            >
              {parsing ? "Lendo arquivo..." : fileName ? "Trocar arquivo" : "Selecionar arquivo"}
            </button>
          </div>
        </div>
      </div>

      {accounts.length === 0 && (
        <Notice tone="warning" title="Nenhuma conta cadastrada">
          Crie pelo menos uma conta ou caixa antes de importar um extrato.
        </Notice>
      )}

      <p className="visually-hidden" role="status" aria-atomic="true">
        {statement && !reading && !success
          ? `${plural(rows.length, "lançamento encontrado", "lançamentos encontrados")}${duplicateCount ? `, ${plural(duplicateCount, "já existe", "já existem")} nesta conta` : ""}. ${leftOut}`
          : ""}
      </p>
      {error && <Notice tone="error">{error}</Notice>}
      {success && <Notice tone="success">{success}</Notice>}
      {statement && statement.sideless > 0 && !finished && (
        <Notice tone="warning" title="Confira o que entrou e o que saiu">{sidelessStatement(statement.sideless)}</Notice>
      )}

      {rows.length > 0 && (
        <>
          <MetricStrip label="Resumo da importação">
            <Metric label="Selecionados" value={selectedCount} />
            <Metric label="Entradas" value={money.format(totals.income)} />
            <Metric label="Saídas" value={money.format(totals.expense)} />
            <Metric label="Já existentes" value={checkingDuplicates ? "…" : duplicateCount} />
          </MetricStrip>

          <div className="table-scroll dialog-table">
            <table>
              <thead>
                <tr>
                  <th className="check-cell">
                    <input
                      type="checkbox"
                      aria-label="Selecionar todos"
                      checked={selectableRows.length > 0 && selectableRows.every((row) => row.selected)}
                      disabled={selectableRows.length === 0 || importing}
                      onChange={toggleAll}
                    />
                  </th>
                  <th>Data</th>
                  <th>Descrição</th>
                  <th>Tipo</th>
                  <th className="num">Valor</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className={row.duplicate ? "is-muted" : row.selected ? "is-selected" : undefined}>
                    <td className="check-cell">
                      <input
                        type="checkbox"
                        checked={row.selected}
                        disabled={row.duplicate || importing}
                        onChange={() => toggleRow(row.id)}
                        aria-label={`Selecionar ${row.description}`}
                      />
                    </td>
                    <td className="num-date">
                      {new Date(row.date + "T12:00:00").toLocaleDateString("pt-BR")}
                    </td>
                    <td>
                      <strong>{row.description}</strong>
                      {row.duplicate && <> <Badge>Já existe nesta conta</Badge></>}
                    </td>
                    <td><Flow type={row.type} /></td>
                    <td className={`amount ${row.type}`}>
                      {flowMoney(row.type, row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Dialog>
  );
}
