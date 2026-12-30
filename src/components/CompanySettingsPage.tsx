// TSX · CompanySettingsPage.tsx · company record, contact, address and logo · React
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { notAPixKey, pixKeyFrom, pixKindOf, PIX_KINDS, writtenPixKey, type PixKind } from "../lib/pix";
import { supabase } from "../lib/supabase";
import { formatTaxId } from "../lib/taxId";
import { AppearanceSettings } from "./AppearanceSettings";
import { ConfirmDialog } from "./ConfirmDialog";
import { InterfaceIcon } from "./InterfaceIcon";
import { LoadErrorState, LoadingState, Notice, PageHeader, refuseField } from "./ui";

type CompanySettings = {
  name: string;
  legal_name: string;
  tax_id: string;
  state_registration: string;
  municipal_registration: string;
  email: string;
  phone: string;
  whatsapp: string;
  website: string;
  address_street: string;
  address_number: string;
  address_complement: string;
  address_district: string;
  address_city: string;
  address_state: string;
  postal_code: string;
  country_code: string;
  currency_code: string;
  locale: string;
  timezone: string;
  logo_url: string;
};

const emptySettings: CompanySettings = {
  name: "",
  legal_name: "",
  tax_id: "",
  state_registration: "",
  municipal_registration: "",
  email: "",
  phone: "",
  whatsapp: "",
  website: "",
  address_street: "",
  address_number: "",
  address_complement: "",
  address_district: "",
  address_city: "",
  address_state: "",
  postal_code: "",
  country_code: "BR",
  currency_code: "BRL",
  locale: "pt-BR",
  timezone: "America/Sao_Paulo",
  logo_url: "",
};

/** The Pix as the form has it: the key as it is typed. `null` in a database that does not have it yet. */
type PixForm = { kind: PixKind; key: string; onProposals: boolean } | null;
type SavedPix = { pix_key?: string | null; pix_on_proposals?: boolean };

const pixFormOf = (row: SavedPix): PixForm =>
  row.pix_key === undefined
    ? null
    : {
        kind: row.pix_key ? pixKindOf(row.pix_key) : "cnpj",
        key: row.pix_key ? writtenPixKey(row.pix_key) : "",
        onProposals: Boolean(row.pix_on_proposals),
      };

/** The form when the answer comes: what is saved now, and only what was changed by hand while it was being saved (`current` and no longer `sent`). */
function pixAfterSaving(current: PixForm, sent: PixForm, now: PixForm): PixForm {
  if (!current || !sent || !now) return now;
  const typed = current.key !== sent.key || (current.kind !== sent.kind && !now.key);
  return {
    kind: typed ? current.kind : now.kind,
    key: typed ? current.key : now.key,
    onProposals: current.onProposals !== sent.onProposals ? current.onProposals : now.onProposals,
  };
}

function digits(value: string) {
  return value.replace(/\D/g, "");
}

function formatPostalCode(value: string) {
  return digits(value)
    .slice(0, 8)
    .replace(/^(\d{5})(\d)/, "$1-$2");
}

function formatPhone(value: string) {
  const clean = digits(value).slice(0, 11);
  if (clean.length <= 10) {
    return clean
      .replace(/^(\d{2})(\d)/, "($1) $2")
      .replace(/(\d{4})(\d)/, "$1-$2");
  }

  return clean
    .replace(/^(\d{2})(\d)/, "($1) $2")
    .replace(/(\d{5})(\d)/, "$1-$2");
}

function cleanNullable(value: string) {
  const clean = value.trim();
  return clean || null;
}

export function CompanySettingsPage() {
  const { activeCompany, activeRole, refreshCompanies } = useCompany();
  const [form, setForm] = useState<CompanySettings>(emptySettings);
  const [pix, setPix] = useState<PixForm>(null);
  // Where the money falls is only sent when it was changed here: another computer may have changed it since it was read.
  const readPix = useRef<SavedPix>({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [logoBusy, setLogoBusy] = useState(false);
  const [logoRemovalOpen, setLogoRemovalOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  // The form only appears with the saved data in it: saving a blank one would erase the record.
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const logoInputRef = useRef<HTMLInputElement>(null);

  const canEdit = activeRole === "owner" || activeRole === "admin";

  useEffect(() => {
    if (!supabase || !activeCompany) return;

    const client = supabase;
    const companyId = activeCompany.id;

    async function load() {
      setLoading(true);
      setLoadFailed(false);
      setError("");
      setMessage("");

      const { data, error: queryError } = await client
        .from("companies")
        // Whole, and not column by column: a database that does not have the Pix yet refuses to be asked for it.
        .select("*")
        .eq("id", companyId)
        .single();

      if (queryError || !data) {
        setError(queryError?.message || "Não foi possível carregar os dados da empresa.");
        setLoadFailed(true);
        setLoading(false);
        return;
      }

      const row = data as unknown as Partial<CompanySettings> & SavedPix & { name: string };
      readPix.current = row;
      setPix(pixFormOf(row));

      setForm({
        name: row.name ?? "",
        legal_name: row.legal_name ?? "",
        tax_id: row.tax_id ?? "",
        state_registration: row.state_registration ?? "",
        municipal_registration: row.municipal_registration ?? "",
        email: row.email ?? "",
        phone: row.phone ?? "",
        whatsapp: row.whatsapp ?? "",
        website: row.website ?? "",
        address_street: row.address_street ?? "",
        address_number: row.address_number ?? "",
        address_complement: row.address_complement ?? "",
        address_district: row.address_district ?? "",
        address_city: row.address_city ?? "",
        address_state: row.address_state ?? "",
        postal_code: row.postal_code ?? "",
        country_code: row.country_code ?? "BR",
        currency_code: row.currency_code ?? "BRL",
        locale: row.locale ?? "pt-BR",
        timezone: row.timezone ?? "America/Sao_Paulo",
        logo_url: row.logo_url ?? "",
      });

      setLoading(false);
    }

    void load();
  }, [activeCompany?.id, attempt]);

  function update<K extends keyof CompanySettings>(
    field: K,
    value: CompanySettings[K],
  ) {
    setForm((current) => ({ ...current, [field]: value }));
    setMessage("");
    setError("");
  }

  function updatePix(values: Partial<NonNullable<PixForm>>) {
    setPix((current) => current && { ...current, ...values });
    setMessage("");
    setError("");
  }

  /** The change is already stored. If the companies cannot be read again, only the menu is out of date. */
  async function confirmSaved(done: string) {
    try {
      await refreshCompanies();
      setMessage(done);
    } catch {
      setMessage(`${done} O menu lateral pode demorar um pouco para mostrar a mudança.`);
    }
  }

  async function uploadLogo(file: File) {
    if (!supabase || !activeCompany || !canEdit || logoBusy) return;

    const allowedTypes = ["image/png", "image/jpeg", "image/webp"];
    if (!allowedTypes.includes(file.type)) {
      setError("Use uma imagem PNG, JPG ou WebP.");
      return;
    }

    if (file.size > 5 * 1024 * 1024) {
      setError("A logo deve ter no máximo 5 MB.");
      return;
    }

    setLogoBusy(true);
    setError("");
    setMessage("");

    const objectPath = `${activeCompany.id}/logo`;
    const { error: uploadError } = await supabase.storage
      .from("company-branding")
      .upload(objectPath, file, {
        upsert: true,
        contentType: file.type,
        cacheControl: "3600",
      });

    if (uploadError) {
      setError("Não foi possível enviar a logo. Tente novamente.");
      setLogoBusy(false);
      return;
    }

    const { data: publicData } = supabase.storage
      .from("company-branding")
      .getPublicUrl(objectPath);

    const publicUrl = publicData.publicUrl + "?v=" + Date.now();

    const { error: companyError } = await supabase
      .from("companies")
      .update({
        logo_url: publicUrl,
        updated_at: new Date().toISOString(),
      })
      .eq("id", activeCompany.id);

    if (companyError) {
      setError("A imagem foi enviada, mas a logo não mudou. Envie de novo.");
      setLogoBusy(false);
      return;
    }

    update("logo_url", publicUrl);
    await confirmSaved("Logo atualizada.");
    setLogoBusy(false);
  }

  async function removeLogo() {
    if (!supabase || !activeCompany || !canEdit || logoBusy || !form.logo_url) return;

    setLogoBusy(true);
    setError("");
    setMessage("");

    const objectPath = `${activeCompany.id}/logo`;
    await supabase.storage.from("company-branding").remove([objectPath]);

    const { error: companyError } = await supabase
      .from("companies")
      .update({
        logo_url: null,
        updated_at: new Date().toISOString(),
      })
      .eq("id", activeCompany.id);

    if (companyError) {
      setError("Não foi possível remover a logo da empresa. Verifique sua internet e tente de novo.");
      setLogoBusy(false);
      return;
    }

    update("logo_url", "");
    await confirmSaved("Logo removida.");
    setLogoBusy(false);
    setLogoRemovalOpen(false);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany || !canEdit) return;

    if (form.name.trim().length < 2) {
      setError("Informe um nome válido para a empresa.");
      refuseField(event.currentTarget as HTMLElement, "name");
      return;
    }

    const taxLength = digits(form.tax_id).length;
    if (form.tax_id.trim() && taxLength !== 11 && taxLength !== 14) {
      setError("O CPF/CNPJ deve ter 11 ou 14 dígitos.");
      refuseField(event.currentTarget as HTMLElement, "tax");
      return;
    }

    if (form.address_state.trim() && form.address_state.trim().length !== 2) {
      setError("Use a sigla de 2 letras para o estado, como CE ou SP.");
      refuseField(event.currentTarget as HTMLElement, "state");
      return;
    }

    const key = pix?.key.trim() ? pixKeyFrom(pix.kind, pix.key) : null;
    if (pix?.key.trim() && !key) {
      setError(notAPixKey(pix.kind));
      refuseField(event.currentTarget as HTMLElement, "pix");
      return;
    }
    const onProposals = Boolean(key && pix?.onProposals);
    // Each by itself: who only marks the proposals does not put back the key that was here before.
    const pixSent: SavedPix = {
      ...(pix && key !== readPix.current.pix_key && { pix_key: key }),
      ...(pix && onProposals !== readPix.current.pix_on_proposals && { pix_on_proposals: onProposals }),
    };

    setSaving(true);
    setError("");
    setMessage("");

    const { data: saved, error: updateError } = await supabase
      .from("companies")
      .update({
        name: form.name.trim(),
        legal_name: cleanNullable(form.legal_name),
        tax_id: cleanNullable(form.tax_id),
        state_registration: cleanNullable(form.state_registration),
        municipal_registration: cleanNullable(form.municipal_registration),
        email: cleanNullable(form.email),
        phone: cleanNullable(form.phone),
        whatsapp: cleanNullable(form.whatsapp),
        website: cleanNullable(form.website),
        address_street: cleanNullable(form.address_street),
        address_number: cleanNullable(form.address_number),
        address_complement: cleanNullable(form.address_complement),
        address_district: cleanNullable(form.address_district),
        address_city: cleanNullable(form.address_city),
        address_state: cleanNullable(form.address_state.toUpperCase()),
        postal_code: cleanNullable(form.postal_code),
        country_code: form.country_code,
        currency_code: form.currency_code,
        locale: form.locale,
        timezone: form.timezone,
        logo_url: cleanNullable(form.logo_url),
        ...pixSent,
        updated_at: new Date().toISOString(),
      })
      .eq("id", activeCompany.id)
      .select("*");

    if (updateError) {
      // It may have been saved with only the answer lost: what is there is not known, and the next time it is sent whatever it is.
      for (const column of Object.keys(pixSent)) readPix.current = { ...readPix.current, [column]: undefined };
      setError(updateError.message);
      setSaving(false);
      return;
    }

    // The key that is there now, also when it was changed in another computer. What was changed here meanwhile stays, for the next time.
    const row = saved?.[0] as SavedPix | undefined;
    if (row) {
      readPix.current = row;
      setPix((current) => pixAfterSaving(current, pix, pixFormOf(row)));
    }
    await confirmSaved("Configurações da empresa salvas.");
    setSaving(false);
  }

  const header = (
    <>
      <PageHeader title="Configurações da empresa" />
      <AppearanceSettings />
    </>
  );

  if (loading) {
    return (
      <>
        {header}
        <section className="panel table-panel"><LoadingState label="Carregando configurações" rows={8} /></section>
      </>
    );
  }

  if (loadFailed) {
    return (
      <>
        {header}
        <section className="panel table-panel">
          <LoadErrorState
            title="Não foi possível carregar os dados da empresa"
            message={error}
            onRetry={() => setAttempt((value) => value + 1)}
          />
        </section>
      </>
    );
  }

  return (
    <>
      {header}

      {!canEdit && (
        <Notice title="Somente consulta">
          Apenas Líder e Administrador podem alterar estas configurações.
        </Notice>
      )}

      <form className="panel form-panel" onSubmit={save}>
        <section className="form-section">
          <div className="form-section-heading">
            <h2>Empresa</h2>
          </div>
          <div className="form-grid">
            <label className="col-6">
              Nome no Valora
              <input
                data-field="name"
                value={form.name}
                onChange={(event) => update("name", event.target.value)}
                disabled={!canEdit}
                maxLength={120}
                required
              />
              <small>É o nome exibido no menu, no Início e nos demais módulos.</small>
            </label>
            <label className="col-6">
              Razão social ou nome completo
              <input
                value={form.legal_name}
                onChange={(event) => update("legal_name", event.target.value)}
                disabled={!canEdit}
                maxLength={180}
                placeholder="Nome empresarial registrado"
              />
            </label>
            <label className="col-6">
              CPF / CNPJ
              <input
                data-field="tax"
                value={form.tax_id}
                onChange={(event) => update("tax_id", formatTaxId(event.target.value))}
                disabled={!canEdit}
                inputMode="numeric"
                placeholder="00.000.000/0000-00"
              />
            </label>
            <label className="col-6">
              País
              <select
                value={form.country_code}
                onChange={(event) => update("country_code", event.target.value)}
                disabled={!canEdit}
              >
                <option value="BR">Brasil</option>
              </select>
            </label>
            <label className="col-6">
              Inscrição estadual (opcional)
              <input
                value={form.state_registration}
                onChange={(event) => update("state_registration", event.target.value)}
                disabled={!canEdit}
                maxLength={40}
              />
            </label>
            <label className="col-6">
              Inscrição municipal (opcional)
              <input
                value={form.municipal_registration}
                onChange={(event) => update("municipal_registration", event.target.value)}
                disabled={!canEdit}
                maxLength={40}
              />
            </label>
          </div>
        </section>

        <section className="form-section">
          <div className="form-section-heading">
            <h2>Contato</h2>
            <p>Informações que poderão ser reutilizadas em propostas e documentos.</p>
          </div>
          <div className="form-grid">
            <label className="col-6">
              E-mail
              <input
                type="email"
                value={form.email}
                onChange={(event) => update("email", event.target.value)}
                disabled={!canEdit}
                maxLength={160}
                placeholder="financeiro@empresa.com.br"
              />
            </label>
            <label className="col-6">
              Site
              <input
                value={form.website}
                onChange={(event) => update("website", event.target.value)}
                disabled={!canEdit}
                maxLength={240}
                placeholder="https://suaempresa.com.br"
              />
            </label>
            <label className="col-6">
              Telefone
              <input
                value={form.phone}
                onChange={(event) => update("phone", formatPhone(event.target.value))}
                disabled={!canEdit}
                inputMode="tel"
                placeholder="(00) 00000-0000"
              />
            </label>
            <label className="col-6">
              WhatsApp Business
              <input
                value={form.whatsapp}
                onChange={(event) => update("whatsapp", formatPhone(event.target.value))}
                disabled={!canEdit}
                inputMode="tel"
                placeholder="(00) 00000-0000"
              />
            </label>
          </div>
        </section>

        <section className="form-section">
          <div className="form-section-heading">
            <h2>Endereço</h2>
          </div>
          <div className="form-grid">
            <label className="col-3">
              CEP
              <input
                value={form.postal_code}
                onChange={(event) =>
                  update("postal_code", formatPostalCode(event.target.value))
                }
                disabled={!canEdit}
                inputMode="numeric"
                placeholder="00000-000"
              />
            </label>
            <label className="col-6">
              Logradouro
              <input
                value={form.address_street}
                onChange={(event) => update("address_street", event.target.value)}
                disabled={!canEdit}
                maxLength={180}
                placeholder="Rua das Flores"
              />
            </label>
            <label className="col-3">
              Número
              <input
                value={form.address_number}
                onChange={(event) => update("address_number", event.target.value)}
                disabled={!canEdit}
                maxLength={30}
              />
            </label>
            <label className="col-3">
              Complemento
              <input
                value={form.address_complement}
                onChange={(event) => update("address_complement", event.target.value)}
                disabled={!canEdit}
                maxLength={100}
                placeholder="Sala 12"
              />
            </label>
            <label className="col-3">
              Bairro
              <input
                value={form.address_district}
                onChange={(event) => update("address_district", event.target.value)}
                disabled={!canEdit}
                maxLength={100}
              />
            </label>
            <label className="col-3">
              Cidade
              <input
                value={form.address_city}
                onChange={(event) => update("address_city", event.target.value)}
                disabled={!canEdit}
                maxLength={100}
              />
            </label>
            <label className="col-3">
              UF
              <input
                data-field="state"
                value={form.address_state}
                onChange={(event) =>
                  update("address_state", event.target.value.toUpperCase().slice(0, 2))
                }
                disabled={!canEdit}
                maxLength={2}
                inputMode="text"
                autoCapitalize="characters"
              />
            </label>
          </div>
        </section>

        {pix && (
          <section className="form-section">
            <div className="form-section-heading">
              <h2>Pix</h2>
              <p>Para cobrar com QR Code em Contas a receber. O dinheiro cai direto na conta da chave.</p>
            </div>
            <div className="form-grid">
              <label className="col-4">
                Tipo da chave
                <select
                  value={pix.kind}
                  onChange={(event) => updatePix({ kind: event.target.value as PixKind })}
                  disabled={!canEdit}
                >
                  {PIX_KINDS.map(({ kind, label }) => <option key={kind} value={kind}>{label}</option>)}
                </select>
              </label>
              <label className="col-8">
                Chave Pix
                <input
                  data-field="pix"
                  value={pix.key}
                  onChange={(event) => updatePix({ key: event.target.value })}
                  disabled={!canEdit}
                  maxLength={100}
                  placeholder={PIX_KINDS.find(({ kind }) => kind === pix.kind)!.example}
                  autoComplete="off"
                  spellCheck={false}
                />
                <small>Confira com cuidado: é para esta chave que os clientes pagam.</small>
              </label>
              <label className="check-field col-12">
                <input
                  type="checkbox"
                  checked={pix.onProposals && Boolean(pix.key.trim())}
                  onChange={(event) => updatePix({ onProposals: event.target.checked })}
                  disabled={!canEdit || !pix.key.trim()}
                />
                Pôr no PDF das propostas o QR Code para pagar o total
              </label>
            </div>
          </section>
        )}

        <section className="form-section">
          <div className="form-section-heading">
            <h2>Identidade</h2>
            <p>A logo aparece no seletor de empresas e fica disponível para propostas e documentos.</p>
          </div>
          <div className="logo-field">
            <span className="logo-preview">
              {form.logo_url ? (
                <img
                  key={form.logo_url}
                  src={form.logo_url}
                  alt="Logo da empresa"
                  onLoad={(event) => {
                    event.currentTarget.style.display = "block";
                  }}
                  onError={(event) => {
                    event.currentTarget.style.display = "none";
                  }}
                />
              ) : (
                <span aria-hidden="true">{form.name.trim().slice(0, 1).toUpperCase() || "V"}</span>
              )}
            </span>
            <div className="logo-field-copy">
              <strong>{form.logo_url ? "Logo ativa" : "Sem logo"}</strong>
              <small>PNG, JPG ou WebP, até 5 MB.</small>
            </div>
            <input
              ref={logoInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              hidden
              disabled={!canEdit || logoBusy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.currentTarget.value = "";
                if (file) void uploadLogo(file);
              }}
            />
            {canEdit && (
              <div className="logo-field-actions">
                {form.logo_url && (
                  <button
                    type="button"
                    className="table-action danger"
                    onClick={() => setLogoRemovalOpen(true)}
                    disabled={logoBusy}
                  >
                    Remover logo
                  </button>
                )}
                <button
                  type="button"
                  className="ghost"
                  onClick={() => logoInputRef.current?.click()}
                  disabled={logoBusy}
                  aria-busy={logoBusy || undefined}
                >
                  {!logoBusy && <InterfaceIcon name="upload" />}
                  {logoBusy ? "Enviando…" : form.logo_url ? "Trocar logo" : "Enviar logo"}
                </button>
              </div>
            )}
            <details className="disclosure">
              <summary>Usar uma imagem que já está na internet</summary>
              <label>
                Endereço público da logo
                <input
                  type="url"
                  value={form.logo_url}
                  onChange={(event) => update("logo_url", event.target.value)}
                  disabled={!canEdit || logoBusy}
                  placeholder="https://..."
                />
                <small>Cole um endereço HTTPS da imagem e depois salve as configurações.</small>
              </label>
            </details>
          </div>
        </section>

        <section className="form-section">
          <div className="form-section-heading">
            <h2>Preferências</h2>
            <p>Base regional usada pelo Valora. Não pode ser alterada.</p>
          </div>
          <dl className="fact-list">
            <div><dt>Moeda</dt><dd>Real brasileiro (BRL)</dd></div>
            <div><dt>Idioma</dt><dd>Português do Brasil</dd></div>
            <div><dt>Fuso horário</dt><dd>America/Sao_Paulo</dd></div>
          </dl>
        </section>

        {(canEdit || error || message) && (
          <div className="save-bar">
            {error && <Notice tone="error">{error}</Notice>}
            {message && <Notice tone="success">{message}</Notice>}
            {canEdit && (
              <div className="form-actions">
                <span className="form-note">Toda alteração fica registrada na Auditoria.</span>
                <button className="primary" disabled={saving} aria-busy={saving || undefined}>
                  {saving ? "Salvando…" : "Salvar configurações"}
                </button>
              </div>
            )}
          </div>
        )}
      </form>
      <ConfirmDialog
        open={logoRemovalOpen}
        title="Remover logo?"
        description="A logo atual será removida da identidade desta empresa."
        warning="Você poderá enviar uma nova logo a qualquer momento."
        confirmLabel="Remover logo"
        busy={logoBusy}
        onCancel={() => { if (!logoBusy) setLogoRemovalOpen(false); }}
        onConfirm={() => void removeLogo()}
      />
    </>
  );
}
