// TSX · TransactionOrganizerDialog.tsx · tags and attachments of one transaction · React/Tauri
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import { ConfirmDialog } from "./ConfirmDialog";
import { InterfaceIcon } from "./InterfaceIcon";
import { describeError, Dialog, LoadErrorState, LoadingState, NO_ACCESS, Notice, plural, RECORD_GONE, RowActions, RowMenu } from "./ui";
import { dropSecondClick } from "./ui/dropSecondClick";
import { createOnce } from "../lib/createOnce";
import { isOutside, whyUnsaved } from "../lib/recordUses";
import { supabase } from "../lib/supabase";

export type OrganizerTransaction = {
  id: string;
  description: string;
};

type TransactionTag = {
  id: string;
  name: string;
};

type TransactionAttachment = {
  id: string;
  file_name: string;
  file_path: string;
  mime_type: string | null;
  file_size: number | string;
  created_at: string;
};

const ATTACHMENT_COLUMNS = "id, file_name, file_path, mime_type, file_size, created_at";

type Props = {
  open: boolean;
  companyId: string;
  transaction: OrganizerTransaction | null;
  canManage: boolean;
  onClose: () => void;
  onChanged: () => void | Promise<void>;
};

const allowedExtensions = new Set([
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "webp",
  "txt",
  "csv",
  "doc",
  "docx",
  "xls",
  "xlsx",
]);

const fallbackMimeByExtension: Record<string, string> = {
  pdf: "application/pdf",
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  txt: "text/plain",
  csv: "text/csv",
  doc: "application/msword",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  xls: "application/vnd.ms-excel",
  xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
};

function fileExtension(name: string) {
  return name.split(".").pop()?.toLowerCase() ?? "";
}

function safeFileName(name: string) {
  const extension = fileExtension(name);
  const base = name
    .slice(0, extension ? -(extension.length + 1) : undefined)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 90);

  return extension ? `${base || "arquivo"}.${extension}` : base || "arquivo";
}

function formatBytes(value: number | string) {
  const bytes = Number(value);
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toLocaleString("pt-BR", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })} MB`;
}

export function TransactionOrganizerDialog({
  open,
  companyId,
  transaction,
  canManage,
  onClose,
  onChanged,
}: Props) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [tags, setTags] = useState<TransactionTag[]>([]);
  const [selectedTagIds, setSelectedTagIds] = useState<Set<string>>(new Set());
  const [attachments, setAttachments] = useState<TransactionAttachment[]>([]);
  const [newTag, setNewTag] = useState("");
  const [loading, setLoading] = useState(false);
  const [savingTag, setSavingTag] = useState(false);
  /** The tags whose change is on its way to the server. */
  const savingTags = useRef(new Set<string>());
  const [uploading, setUploading] = useState(false);
  const [downloadingAttachmentId, setDownloadingAttachmentId] = useState<string | null>(null);
  const [removingAttachmentId, setRemovingAttachmentId] = useState<string | null>(null);
  const [pendingRemoval, setPendingRemoval] = useState<TransactionAttachment | null>(null);
  const [schemaReady, setSchemaReady] = useState<boolean | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");

  const selectedTags = useMemo(
    () => tags.filter((tag) => selectedTagIds.has(tag.id)),
    [tags, selectedTagIds],
  );

  async function load() {
    if (!supabase || !transaction || !companyId) return;

    setLoading(true);
    setLoadError("");
    setError("");

    const [tagResult, linkResult, attachmentResult] = await Promise.all([
      supabase
        .from("transaction_tags")
        .select("id, name")
        .eq("company_id", companyId)
        .order("name"),
      supabase
        .from("transaction_tag_links")
        .select("tag_id")
        .eq("company_id", companyId)
        .eq("transaction_id", transaction.id),
      supabase
        .from("transaction_attachments")
        .select(ATTACHMENT_COLUMNS)
        .eq("company_id", companyId)
        .eq("transaction_id", transaction.id)
        .order("created_at", { ascending: false }),
    ]);

    const firstError = tagResult.error || linkResult.error || attachmentResult.error;

    if (firstError) {
      const message = firstError.message.toLowerCase();
      const missingSchema =
        firstError.code === "42P01" ||
        message.includes("transaction_tags") ||
        message.includes("transaction_tag_links") ||
        message.includes("transaction_attachments");

      if (missingSchema) {
        setSchemaReady(false);
        setTags([]);
        setSelectedTagIds(new Set());
        setAttachments([]);
      } else {
        setLoadError(firstError.message);
      }

      setLoading(false);
      return;
    }

    setSchemaReady(true);
    setTags((tagResult.data ?? []) as TransactionTag[]);
    setSelectedTagIds(
      new Set(
        ((linkResult.data ?? []) as Array<{ tag_id: string }>).map((item) => item.tag_id),
      ),
    );
    setAttachments((attachmentResult.data ?? []) as TransactionAttachment[]);
    setLoading(false);
  }

  useEffect(() => {
    if (!open) return;
    setNewTag("");
    setPendingRemoval(null);
    void load();
  }, [open, transaction?.id, companyId]);

  /** It is marked with the click, and goes back if that is refused. */
  async function toggleTag(tagId: string) {
    if (!supabase || !transaction || !canManage || schemaReady !== true || savingTags.current.has(tagId)) return;

    setError("");
    const selected = selectedTagIds.has(tagId);
    const mark = (on: boolean) =>
      setSelectedTagIds((current) => {
        const next = new Set(current);
        if (on) next.add(tagId);
        else next.delete(tagId);
        return next;
      });
    savingTags.current.add(tagId);
    mark(!selected);

    const result = selected
      ? await supabase
          .from("transaction_tag_links")
          .delete()
          .eq("company_id", companyId)
          .eq("transaction_id", transaction.id)
          .eq("tag_id", tagId)
          .select("tag_id")
      : await supabase.from("transaction_tag_links").insert({
          company_id: companyId,
          transaction_id: transaction.id,
          tag_id: tagId,
        });

    // Nothing was taken off: someone else already did it, or this person can no longer do it.
    let kept = "";
    if (selected && result.data?.length === 0) {
      const { data: still, error: unread } = await supabase
        .from("transaction_tag_links")
        .select("tag_id")
        .eq("company_id", companyId)
        .eq("transaction_id", transaction.id)
        .eq("tag_id", tagId);
      if (unread) kept = "Nada foi salvo. Verifique sua internet e tente de novo.";
      else if (still.length > 0 || (await isOutside(companyId))) kept = NO_ACCESS;
    }

    savingTags.current.delete(tagId);

    if (kept) {
      mark(true);
      setError(kept);
      return;
    }

    // Already there: it was marked on another computer.
    if (result.error && result.error.code !== "23505") {
      mark(selected);
      setError(result.error.message);
      return;
    }

    // The mark can be pressed again without waiting for the list behind to be read.
    void onChanged();
  }

  async function createTag() {
    if (!supabase || !transaction || !canManage || schemaReady !== true) return;

    const name = newTag.trim();
    if (!name) return;
    if (name.length > 40) {
      setError("A tag pode ter no máximo 40 caracteres.");
      return;
    }

    setSavingTag(true);
    setError("");

    const { data, error: insertError } = await supabase
      .from("transaction_tags")
      .insert({
        company_id: companyId,
        name,
      })
      .select("id, name")
      .single();

    let tag = data as TransactionTag | null;

    if (insertError) {
      if (insertError.code === "23505") {
        const { data: existing, error: lookupError } = await supabase
          .from("transaction_tags")
          .select("id, name")
          .eq("company_id", companyId)
          .ilike("name", name)
          .limit(1)
          .maybeSingle();

        if (lookupError || !existing) {
          setError(lookupError?.message || "Essa tag já existe.");
          setSavingTag(false);
          return;
        }

        tag = existing as TransactionTag;
      } else {
        setError(insertError.message);
        setSavingTag(false);
        return;
      }
    }

    if (!tag) {
      setSavingTag(false);
      return;
    }

    if (!selectedTagIds.has(tag.id)) {
      const { error: linkError } = await supabase.from("transaction_tag_links").insert({
        company_id: companyId,
        transaction_id: transaction.id,
        tag_id: tag.id,
      });

      if (linkError && linkError.code !== "23505") {
        setError(linkError.message);
        setSavingTag(false);
        return;
      }
    }

    const created = tag;
    setTags((current) =>
      [...current.filter((item) => item.id !== created.id), created].sort((a, b) => a.name.localeCompare(b.name, "pt-BR")),
    );
    setSelectedTagIds((current) => new Set(current).add(created.id));
    // Not the next one, if it is already being typed.
    setNewTag((current) => (current.trim() === name ? "" : current));
    setSavingTag(false);
    await onChanged();
  }

  /** What was chosen here and not confirmed: chosen again, the same file goes to the same place, with the same id. */
  const tries = useRef(new Map<string, { id: string; path: string }>());

  /** The file goes to the list as soon as it is saved. Answers what went wrong, if anything did. */
  async function sendFile(file: File) {
    if (!supabase || !transaction) return "";

    const extension = fileExtension(file.name);

    if (!allowedExtensions.has(extension)) {
      return `O arquivo “${file.name}” possui um formato não permitido.`;
    }

    if (file.size > 10 * 1024 * 1024) {
      return `O arquivo “${file.name}” ultrapassa o limite de 10 MB.`;
    }

    const mimeType = file.type || fallbackMimeByExtension[extension] || "application/pdf";
    const chosen = `${file.name}/${file.size}/${file.lastModified}`;
    const id = crypto.randomUUID() as string;
    const attempt = tries.current.get(chosen) ?? { id, path: `${companyId}/${transaction.id}/${id}-${safeFileName(file.name)}` };
    tries.current.set(chosen, attempt);
    const filePath = attempt.path;

    const { error: uploadError } = await supabase.storage
      .from("transaction-attachments")
      .upload(filePath, file, {
        contentType: mimeType,
        upsert: false,
      });

    // It arrived in an earlier try, and only the answer was lost.
    if (uploadError && !/already exists/i.test(uploadError.message)) {
      return `O arquivo “${file.name}” não foi enviado. ${describeError(uploadError.message)}`;
    }

    const row = {
      id: attempt.id,
      company_id: companyId,
      transaction_id: transaction.id,
      file_name: file.name,
      file_path: filePath,
      mime_type: mimeType,
      file_size: file.size,
    };
    const made = await createOnce("transaction_attachments", [row], ATTACHMENT_COLUMNS);

    if (!made.saved) {
      // The file stays: the list may already have it.
      if (made.unsure) return `Não foi possível confirmar o envio de “${file.name}”. Verifique sua internet e escolha o mesmo arquivo de novo: ele não é anexado duas vezes.`;
      // One that had arrived in an earlier try may be the one of the list.
      if (!uploadError) await supabase.storage.from("transaction-attachments").remove([filePath]);
      return `O arquivo “${file.name}” não foi enviado. ${made.refused}`;
    }

    tries.current.delete(chosen);
    const saved = made.row as unknown as TransactionAttachment;
    setAttachments((current) => [saved, ...current.filter((item) => item.id !== saved.id)]);
    return "";
  }

  async function uploadFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";

    if (!supabase || !transaction || !canManage || schemaReady !== true || !files.length) {
      return;
    }

    setUploading(true);
    setError("");

    let problem = "";
    for (const file of files) {
      problem = await sendFile(file);
      if (problem) break;
    }

    // The ones before it were sent.
    setError(problem);
    setUploading(false);
    await onChanged();
  }

  async function downloadAttachment(attachment: TransactionAttachment) {
    if (!supabase) return;

    setDownloadingAttachmentId(attachment.id);
    setError("");

    const { data, error: signedUrlError } = await supabase.storage
      .from("transaction-attachments")
      .createSignedUrl(attachment.file_path, 120);

    if (signedUrlError || !data?.signedUrl) {
      setError(signedUrlError?.message || "Não foi possível preparar o download do arquivo.");
      setDownloadingAttachmentId(null);
      return;
    }

    try {
      await invoke<string | null>("save_attachment_file", {
        url: data.signedUrl,
        fileName: attachment.file_name,
      });
    } catch (downloadError) {
      setError(
        downloadError instanceof Error
          ? downloadError.message
          : String(downloadError || "Não foi possível salvar o arquivo."),
      );
    } finally {
      setDownloadingAttachmentId(null);
    }
  }

  async function removeAttachment(attachment: TransactionAttachment) {
    if (!supabase || !canManage || schemaReady !== true) return;

    setRemovingAttachmentId(attachment.id);
    setError("");

    const { error: storageError } = await supabase.storage
      .from("transaction-attachments")
      .remove([attachment.file_path]);

    if (storageError) {
      setError(storageError.message);
      setRemovingAttachmentId(null);
      return;
    }

    const { data: removed, error: metadataError } = await supabase
      .from("transaction_attachments")
      .delete()
      .eq("company_id", companyId)
      .eq("id", attachment.id)
      .select("id");
    // The storage says nothing when it refuses to delete a file: the list is what tells.
    const kept = removed?.length === 0 ? await whyUnsaved(companyId, "transaction_attachments", attachment.id) : "";

    if (metadataError || (kept && kept !== RECORD_GONE)) {
      setError(metadataError?.message ?? kept);
      setRemovingAttachmentId(null);
      return;
    }

    setAttachments((current) => current.filter((item) => item.id !== attachment.id));
    setRemovingAttachmentId(null);
    void onChanged();
  }

  const busy =
    savingTag || uploading || Boolean(downloadingAttachmentId) || Boolean(removingAttachmentId);

  return (
    <>
      <Dialog
        open={open && Boolean(transaction)}
        title="Tags e anexos"
        description={transaction?.description}
        busy={busy}
        closeOnBackdrop={!newTag.trim()}
        onClose={onClose}
        note={canManage ? "Cada alteração é salva na hora." : "Seu perfil pode consultar, mas não alterar."}
        actions={
          <button type="button" className="primary" onClick={onClose} disabled={busy}>
            Concluir
          </button>
        }
      >
        {schemaReady === false && (
          <Notice tone="warning" title="Tags e anexos ainda não foram ativados">
            Peça ao administrador do sistema para aplicar a atualização{" "}
            <code>20261029_015</code> do banco de dados.
          </Notice>
        )}

        {error && <Notice tone="error" onClose={() => setError("")}>{describeError(error)}</Notice>}

        {loading ? (
          <LoadingState label="Carregando tags e anexos" shape="lines" rows={4} />
        ) : loadError ? (
          <LoadErrorState title="Não foi possível carregar as tags e os anexos" message={loadError} onRetry={() => void load()} />
        ) : (
          <>
            <section className="dialog-section" aria-labelledby="organizer-tags-title">
              <div className="dialog-section-heading">
                <div>
                  <h3 id="organizer-tags-title">Tags</h3>
                </div>
                {selectedTags.length > 0 && (
                  <span>{plural(selectedTags.length, "selecionada", "selecionadas")}</span>
                )}
              </div>

              {tags.length > 0 ? (
                <div className="chip-list" role="group" aria-labelledby="organizer-tags-title">
                  {tags.map((tag) => (
                    <button
                      type="button"
                      key={tag.id}
                      className="chip"
                      aria-pressed={selectedTagIds.has(tag.id)}
                      onClick={(event) => dropSecondClick(event, toggleTag(tag.id))}
                      disabled={!canManage || schemaReady !== true}
                    >
                      {tag.name}
                    </button>
                  ))}
                </div>
              ) : (
                <p className="empty-inline">
                  Nenhuma tag nesta empresa ainda.
                  {canManage && schemaReady === true && " Crie a primeira abaixo, como “viagem” ou “reembolso”."}
                </p>
              )}

              {canManage && schemaReady === true && (
                <div className="inline-form">
                  <input
                    value={newTag}
                    onChange={(event) => setNewTag(event.target.value)}
                    placeholder="Nova tag"
                    aria-label="Nome da nova tag"
                    maxLength={40}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault();
                        void createTag();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="ghost"
                    onClick={() => void createTag()}
                    disabled={savingTag || !newTag.trim()}
                    aria-busy={savingTag || undefined}
                  >
                    {savingTag ? "Criando…" : "Criar tag"}
                  </button>
                </div>
              )}
            </section>

            <section className="dialog-section" aria-labelledby="organizer-files-title">
              <div className="dialog-section-heading">
                <div>
                  <h3 id="organizer-files-title">Anexos</h3>
                  <p>PDF, imagens, Word, Excel, CSV ou TXT, até 10 MB por arquivo. Só a empresa tem acesso.</p>
                </div>
                {canManage && schemaReady === true && (
                  <>
                    <input
                      ref={fileInputRef}
                      type="file"
                      className="visually-hidden"
                      tabIndex={-1}
                      aria-hidden="true"
                      multiple
                      accept=".pdf,.png,.jpg,.jpeg,.webp,.txt,.csv,.doc,.docx,.xls,.xlsx"
                      onChange={uploadFiles}
                    />
                    <button
                      type="button"
                      className="ghost"
                      onClick={() => fileInputRef.current?.click()}
                      disabled={uploading}
                      aria-busy={uploading || undefined}
                    >
                      {uploading ? "Enviando…" : <><InterfaceIcon name="upload" /> Adicionar arquivo</>}
                    </button>
                  </>
                )}
              </div>

              {attachments.length > 0 ? (
                <ul className="file-list">
                  {attachments.map((attachment) => (
                    <li key={attachment.id}>
                      <InterfaceIcon name="attach" />
                      <div>
                        <strong>{attachment.file_name}</strong>
                        <small>
                          {formatBytes(attachment.file_size)} ·{" "}
                          {new Date(attachment.created_at).toLocaleDateString("pt-BR")}
                        </small>
                      </div>
                      <RowActions>
                        <button
                          type="button"
                          className="table-action"
                          onClick={() => void downloadAttachment(attachment)}
                          disabled={downloadingAttachmentId === attachment.id}
                          aria-busy={downloadingAttachmentId === attachment.id || undefined}
                        >
                          {downloadingAttachmentId === attachment.id ? "Salvando…" : "Baixar"}
                        </button>
                        {canManage && (
                          <RowMenu
                            name={`${attachment.file_name}, ${formatBytes(attachment.file_size)}`}
                            items={[{ label: "Remover anexo", onSelect: () => setPendingRemoval(attachment), danger: true }]}
                          />
                        )}
                      </RowActions>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="empty-inline">Nenhum arquivo anexado a este lançamento.</p>
              )}
            </section>
          </>
        )}
      </Dialog>

      <ConfirmDialog
        open={Boolean(pendingRemoval)}
        title="Remover anexo?"
        description={pendingRemoval ? `“${pendingRemoval.file_name}” será apagado deste lançamento.` : ""}
        warning="O arquivo não poderá ser recuperado pelo Valora. O lançamento continua igual."
        confirmLabel="Remover anexo"
        busyLabel="Removendo…"
        busy={Boolean(removingAttachmentId)}
        onCancel={() => {
          if (!removingAttachmentId) setPendingRemoval(null);
        }}
        onConfirm={async () => {
          if (!pendingRemoval) return;
          await removeAttachment(pendingRemoval);
          setPendingRemoval(null);
        }}
      />
    </>
  );
}
