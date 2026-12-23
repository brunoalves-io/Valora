// TSX · StatementImportDialog.tsx · read a bank file, review its rows, import them · React
import { useEffect, useMemo, useRef, useState, type ChangeEvent } from "react";
import { InterfaceIcon } from "./InterfaceIcon";
import { Badge, Dialog, Flow, flowMoney, Metric, MetricStrip, money, Notice, plural } from "./ui";
import { readRows } from "../lib/readRows";
import { supabase } from "../lib/supabase";
import {
  parseStatementFile,
  statementRowSignature,
  type StatementImportRow,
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
  const [accountId, setAccountId] = useState("");
  const [rows, setRows] = useState<ImportRowState[]>([]);
  const [fileName, setFileName] = useState("");
  const [fileFormat, setFileFormat] = useState("");
  const [skipped, setSkipped] = useState(0);
  const [parsing, setParsing] = useState(false);
  const [checkingDuplicates, setCheckingDuplicates] = useState(false);
  const [importing, setImporting] = useState(false);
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
    setFileFormat("");
    setSkipped(0);
    setParsing(false);
    setCheckingDuplicates(false);
    setImporting(false);
    setError("");
    setSuccess("");
  }, [open]);

  useEffect(() => {
    if (!open || !accountId || rows.length === 0 || !supabase) return;

    const client = supabase;
    let cancelled = false;

    async function checkDuplicates() {
      setCheckingDuplicates(true);

      const dates = rows.map((row) => row.date).sort();
      const minDate = dates[0];
      const maxDate = dates[dates.length - 1];

      const { data, error: queryError } = await readRows<ExistingEntry>((from, to) =>
        client
          .from("transactions")
          .select("description, amount, type, due_date", { count: "exact" })
          .eq("company_id", companyId)
          .eq("account_id", accountId)
          .gte("due_date", minDate)
          .lte("due_date", maxDate)
          .order("id")
          .range(from, to),
      );

      if (cancelled) return;

      if (queryError) {
        setError("Não foi possível verificar lançamentos duplicados.");
        setCheckingDuplicates(false);
        return;
      }

      const existing = new Set(
        data.map((item) =>
          statementRowSignature({
            date: item.due_date,
            description: item.description,
            amount: item.amount,
            type: item.type,
          }),
        ),
      );

      setRows((current) =>
        current.map((row) => {
          const duplicate = existing.has(statementRowSignature(row));
          return {
            ...row,
            duplicate,
            selected: duplicate ? false : row.duplicate ? true : row.selected,
          };
        }),
      );

      setCheckingDuplicates(false);
    }

    void checkDuplicates();

    return () => {
      cancelled = true;
    };
  }, [open, accountId, companyId, fileName, rows.length]);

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

    setParsing(true);
    setError("");
    setSuccess("");

    try {
      const result = await parseStatementFile(file);
      setFileName(file.name);
      setFileFormat(result.format);
      setSkipped(result.skipped);
      setRows(
        result.rows.map((row) => ({
          ...row,
          selected: true,
          duplicate: false,
        })),
      );
    } catch (parseError) {
      setRows([]);
      setFileName("");
      setFileFormat("");
      setSkipped(0);
      setError(
        parseError instanceof Error
          ? parseError.message
          : "Não foi possível ler este arquivo.",
      );
    } finally {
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
        setError(
          "A importação foi interrompida. Revise os lançamentos antes de tentar novamente.",
        );
        setImporting(false);
        return;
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

  return (
    <Dialog
      open={open}
      size="lg"
      title="Importar extrato"
      description="Revise os lançamentos antes de gravar. O que já existe na mesma conta não entra de novo."
      busy={importing || reading}
      closeOnBackdrop={rows.length === 0}
      onClose={onClose}
      note={
        checkingDuplicates
          ? "Verificando possíveis duplicados..."
          : skipped > 0 && rows.length > 0
            ? `${plural(skipped, "linha ignorada", "linhas ignoradas")} por falta de dados válidos.`
            : undefined
      }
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
              onClick={() => void importSelected()}
              disabled={importing || reading || !accountId || selectedCount === 0}
              aria-busy={importing || undefined}
            >
              {importing
                ? "Importando..."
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
              <strong>{fileName || "CSV, Excel ou OFX"}</strong>
              <small>
                {fileName
                  ? `${fileFormat} · ${plural(rows.length, "lançamento encontrado", "lançamentos encontrados")}`
                  : "Aceita CSV, XLS, XLSX, ODS, OFX e QFX"}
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

      {error && <Notice tone="error">{error}</Notice>}
      {success && <Notice tone="success">{success}</Notice>}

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
