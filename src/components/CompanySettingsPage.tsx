// TSX · CompanySettingsPage.tsx · company record, contact, address and logo · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { ConfirmDialog } from "./ConfirmDialog";
import { InterfaceIcon } from "./InterfaceIcon";
import { Badge, Glass, LoadErrorState, LoadingState, Meter, Notice, PageHeader } from "./ui";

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

function digits(value: string) {
  return value.replace(/\D/g, "");
}

function formatTaxId(value: string) {
  const clean = digits(value).slice(0, 14);

  if (clean.length <= 11) {
    return clean
      .replace(/^(\d{3})(\d)/, "$1.$2")
      .replace(/^(\d{3})\.(\d{3})(\d)/, "$1.$2.$3")
      .replace(/\.(\d{3})(\d)/, ".$1-$2");
  }

  return clean
    .replace(/^(\d{2})(\d)/, "$1.$2")
    .replace(/^(\d{2})\.(\d{3})(\d)/, "$1.$2.$3")
    .replace(/\.(\d{3})(\d)/, ".$1/$2")
    .replace(/(\d{4})(\d)/, "$1-$2");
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
        .select(
          "name, legal_name, tax_id, state_registration, municipal_registration, email, phone, whatsapp, website, address_street, address_number, address_complement, address_district, address_city, address_state, postal_code, country_code, currency_code, locale, timezone, logo_url",
        )
        .eq("id", companyId)
        .single();

      if (queryError || !data) {
        setError(queryError?.message || "Não foi possível carregar os dados da empresa.");
        setLoadFailed(true);
        setLoading(false);
        return;
      }

      const row = data as unknown as Partial<CompanySettings> & { name: string };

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

  const completeness = useMemo(() => {
    const fields = [
      form.name,
      form.legal_name,
      form.tax_id,
      form.email,
      form.phone,
      form.whatsapp,
      form.address_street,
      form.address_city,
      form.address_state,
      form.postal_code,
    ];
    const filled = fields.filter((value) => value.trim().length > 0).length;
    return Math.round((filled / fields.length) * 100);
  }, [form]);

  function update<K extends keyof CompanySettings>(
    field: K,
    value: CompanySettings[K],
  ) {
    setForm((current) => ({ ...current, [field]: value }));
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
      setError("A imagem foi enviada, mas não foi possível vinculá-la à empresa.");
      setLogoBusy(false);
      return;
    }

    update("logo_url", publicUrl);
    await confirmSaved("Logo atualizada com sucesso.");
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
      setError("Não foi possível remover a logo da empresa.");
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
      return;
    }

    const taxLength = digits(form.tax_id).length;
    if (form.tax_id.trim() && taxLength !== 11 && taxLength !== 14) {
      setError("O CPF/CNPJ deve ter 11 ou 14 dígitos.");
      return;
    }

    if (form.address_state.trim() && form.address_state.trim().length !== 2) {
      setError("Use a sigla de 2 letras para o estado, como CE ou SP.");
      return;
    }

    setSaving(true);
    setError("");
    setMessage("");

    const { error: updateError } = await supabase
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
        updated_at: new Date().toISOString(),
      })
      .eq("id", activeCompany.id);

    if (updateError) {
      setError(updateError.message);
      setSaving(false);
      return;
    }

    await confirmSaved("Configurações da empresa salvas com sucesso.");
    setSaving(false);
  }

  const header = (
    <PageHeader
      title="Configurações da empresa"
      description="Dados cadastrais e identidade usados em todo o Valora."
      actions={!loading && !loadFailed && (
        completeness === 100 ? (
          <Badge tone="success">Cadastro completo</Badge>
        ) : (
          <div className="completeness">
            <span>Cadastro {completeness}% preenchido</span>
            <Meter label="Cadastro preenchido" value={completeness} />
          </div>
        )
      )}
    />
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
            <p>Dados principais usados para identificar sua operação.</p>
          </div>
          <div className="form-grid">
            <label className="col-6">
              Nome no Valora
              <input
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
            <p>Endereço comercial ou fiscal da empresa.</p>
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
                placeholder="Rua, avenida..."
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
                placeholder="Sala, bloco..."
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
                  {logoBusy ? "Enviando..." : form.logo_url ? "Trocar logo" : "Enviar logo"}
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
            <Glass />
            {error && <Notice tone="error">{error}</Notice>}
            {message && <Notice tone="success">{message}</Notice>}
            {canEdit && (
              <div className="form-actions">
                <span className="form-note">Toda alteração fica registrada na Auditoria.</span>
                <button className="primary" disabled={saving} aria-busy={saving || undefined}>
                  {saving ? "Salvando..." : "Salvar configurações"}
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
