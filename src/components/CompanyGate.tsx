// TSX · CompanyGate.tsx · company choice, first access in three steps and failed reading · React
import { useState, type FormEvent, type ReactNode } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { EntryHeading, EntryLayout } from "./EntryLayout";
import { InterfaceIcon } from "./InterfaceIcon";
import { SplashScreen } from "./SplashScreen";
import { StatusIcon } from "./StatusIcon";
import { money, Notice } from "./ui";

const steps = ["Empresa", "Primeira conta", "Revisão"];

/**
 * `create_company_with_owner`, in the database, opens every company with this account, empty.
 * The first access turns it into the account typed there and leaves any other as it is.
 */
const STARTER_ACCOUNT = "Caixa";

type AccountKind = "cash" | "checking" | "savings" | "wallet" | "other";

const roleLabels = {
  owner: "Líder",
  admin: "Administrador",
  member: "Membro",
  viewer: "Visualizador",
} as const;

const accountKindLabels: Record<AccountKind, string> = {
  cash: "Caixa",
  checking: "Conta corrente",
  savings: "Poupança",
  wallet: "Carteira",
  other: "Outra",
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

function parseMoney(value: string) {
  const clean = value.trim().replace(/\s/g, "");
  if (!clean) return 0;
  if (clean.includes(",")) {
    return Number(clean.replace(/\./g, "").replace(",", "."));
  }
  return Number(clean);
}

function nullable(value: string) {
  const clean = value.trim();
  return clean || null;
}

export function CompanyGate({ children }: { children: ReactNode }) {
  const { signOut, user } = useAuth();
  const { activeCompany, companies, createCompany, loading, refreshCompanies, selectCompany } =
    useCompany();

  const [step, setStep] = useState(1);
  const [onboardingActive, setOnboardingActive] = useState(false);
  // With these two, trying again corrects what the last attempt saved instead of adding to it.
  const [companiesBefore, setCompaniesBefore] = useState<string[] | null>(null);
  const [savedAccountId, setSavedAccountId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [failedAttempts, setFailedAttempts] = useState(0);

  const [companyForm, setCompanyForm] = useState({
    name: "",
    legal_name: "",
    tax_id: "",
    email: "",
    phone: "",
  });

  const [accountForm, setAccountForm] = useState({
    name: "Conta principal",
    kind: "checking" as AccountKind,
    opening_balance: "0,00",
  });

  if (loading && !onboardingActive) {
    return <SplashScreen label="Carregando empresas" />;
  }

  if (activeCompany && !onboardingActive) return <>{children}</>;

  function nextCompanyStep(event: FormEvent) {
    event.preventDefault();
    setError("");

    if (companyForm.name.trim().length < 2) {
      setError("Informe um nome válido para a empresa.");
      return;
    }

    const taxLength = digits(companyForm.tax_id).length;
    if (companyForm.tax_id.trim() && taxLength !== 11 && taxLength !== 14) {
      setError("O CPF/CNPJ deve ter 11 ou 14 dígitos.");
      return;
    }

    setStep(2);
  }

  function nextAccountStep(event: FormEvent) {
    event.preventDefault();
    setError("");

    if (accountForm.name.trim().length < 2) {
      setError("Informe um nome para a primeira conta.");
      return;
    }

    const openingBalance = parseMoney(accountForm.opening_balance);
    if (!Number.isFinite(openingBalance)) {
      setError("Informe um saldo inicial válido.");
      return;
    }

    setStep(3);
  }

  async function finishOnboarding() {
    if (!supabase || !user || busy) return;

    setBusy(true);
    setOnboardingActive(true);
    setError("");

    try {
      const { data: owned, error: ownedError } = await supabase
        .from("companies")
        .select("id")
        .eq("created_by", user.id)
        .order("created_at");

      if (ownedError) throw ownedError;

      // An attempt can create the company and still fail, even before knowing its id. A company that
      // was not there before the first attempt is that one: this attempt goes on with it.
      const ids = owned.map((company) => String(company.id));
      const created = companiesBefore && ids.find((id) => !companiesBefore.includes(id));
      if (!companiesBefore) setCompaniesBefore(ids);

      const companyId = created || (await createCompany(companyForm.name));

      const { error: companyError } = await supabase
        .from("companies")
        .update({
          name: companyForm.name.trim(),
          legal_name: nullable(companyForm.legal_name),
          tax_id: nullable(companyForm.tax_id),
          email: nullable(companyForm.email),
          phone: nullable(companyForm.phone),
          updated_at: new Date().toISOString(),
        })
        .eq("id", companyId);

      if (companyError) throw companyError;

      const { data: accounts, error: accountsError } = await supabase
        .from("financial_accounts")
        .select("id, name, opening_balance")
        .eq("company_id", companyId)
        .limit(2);

      if (accountsError) throw accountsError;

      const typed = {
        name: accountForm.name.trim(),
        kind: accountForm.kind,
        opening_balance: parseMoney(accountForm.opening_balance),
      };
      const [account, another] = accounts;

      if (!account) {
        // The id is chosen here so that the next attempt knows this account even without an answer.
        const id = savedAccountId ?? crypto.randomUUID();
        setSavedAccountId(id);

        const { error: accountError } = await supabase
          .from("financial_accounts")
          .insert({ id, company_id: companyId, ...typed });

        if (accountError) throw accountError;
      } else if (
        !another &&
        (account.id === savedAccountId ||
          (account.name === STARTER_ACCOUNT && Number(account.opening_balance) === 0))
      ) {
        setSavedAccountId(account.id);

        // `single` turns "no row was changed" into an error: what was typed is never lost in silence.
        const { error: accountError } = await supabase
          .from("financial_accounts")
          .update(typed)
          .eq("id", account.id)
          .select("id")
          .single();

        if (accountError) throw accountError;
      }

      await refreshCompanies();
      setOnboardingActive(false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Não foi possível concluir a configuração inicial.",
      );
    } finally {
      setBusy(false);
    }
  }

  /** Without the server neither reading again nor leaving works: the notice answers for both. */
  const countFailure = () => setFailedAttempts((count) => count + 1);

  async function tryAgain() {
    if (busy) return;

    setBusy(true);
    await refreshCompanies().catch(countFailure);
    setBusy(false);
  }

  const otherAccount = (
    <p className="entry-switch">
      Não é a sua conta?
      <button
        type="button"
        className="text-button"
        onClick={() => void signOut().catch(countFailure)}
        disabled={busy}
      >
        Entrar com outra
      </button>
    </p>
  );

  // Not knowing the companies is not the same as having none: the first access would repeat one.
  if (!companies) {
    return (
      <EntryLayout
        headline="Seus dados continuam guardados."
        description="Eles ficam no servidor, e não neste computador. Por isso o Valora precisa da internet para abrir."
        points={[
          { icon: "lock", text: "Uma falha ao abrir não apaga nem muda nada" },
          { icon: "repeat", text: "Quando der certo, você volta para a última empresa usada" },
        ]}
      >
        <div className="entry-form">
          <EntryHeading title="Não foi possível carregar suas empresas" />
          {/* A new key for each failure: the same words are read aloud again. */}
          <Notice key={failedAttempts} tone="error">
            {failedAttempts === 0
              ? "Verifique sua internet e tente de novo. O que você já salvou continua guardado."
              : "Ainda não deu certo. Verifique sua internet ou espere alguns minutos e tente de novo."}
          </Notice>
          {/* Never disabled: the focus would be lost, and the next Tab would skip to leaving. */}
          <button type="button" className="primary" onClick={() => void tryAgain()} aria-busy={busy}>
            {busy ? "Tentando de novo..." : "Tentar de novo"}
          </button>
          {otherAccount}
        </div>
      </EntryLayout>
    );
  }

  if (companies.length > 0 && !onboardingActive && !activeCompany) {
    return (
      <EntryLayout
        headline="Cada empresa com o seu próprio financeiro."
        description="Lançamentos, equipe e relatórios de uma empresa nunca se misturam com os de outra."
        points={[
          { icon: "repeat", text: "Troque de empresa quando quiser, pelo menu lateral" },
          { icon: "people", text: "O que você pode fazer depende do seu papel em cada uma" },
        ]}
      >
        <div className="entry-form">
          <EntryHeading title="Onde vamos trabalhar?">Escolha a empresa que quer abrir.</EntryHeading>
          <ul className="entry-options">
            {companies.map(({ company, role }) => (
              <li key={company.id}>
                <button type="button" onClick={() => selectCompany(company.id)}>
                  <span className="avatar" aria-hidden="true">
                    {company.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span>
                    <strong>{company.name}</strong>
                    <small>{roleLabels[role]}</small>
                  </span>
                  <InterfaceIcon name="chevron-right" />
                </button>
              </li>
            ))}
          </ul>
          {otherAccount}
        </div>
      </EntryLayout>
    );
  }

  const openingBalance = parseMoney(accountForm.opening_balance) || 0;

  return (
    <EntryLayout
      wide
      headline="Vamos deixar sua empresa pronta."
      description="Três passos rápidos e você já pode registrar o primeiro lançamento."
      points={[
        { icon: "lock", text: "Seus dados ficam separados por empresa" },
        { icon: "shield", text: "Você será o Líder da empresa criada" },
        { icon: "settings", text: "Tudo pode ser ajustado depois" },
      ]}
    >
      <ol className="entry-steps" aria-label="Etapas do primeiro acesso">
        {steps.map((label, index) => {
          const item = index + 1;
          return (
            <li
              key={label}
              data-state={item < step ? "done" : undefined}
              aria-current={item === step ? "step" : undefined}
            >
              <span aria-hidden="true">{item < step ? <StatusIcon kind="tick" /> : item}</span>
              {label}
              {item < step && <span className="visually-hidden"> (concluída)</span>}
            </li>
          );
        })}
      </ol>

      {step === 1 && (
        <form className="entry-form" onSubmit={nextCompanyStep}>
          <EntryHeading title="Conte um pouco sobre a empresa">
            Só o nome é obrigatório agora. Os demais dados aparecem em propostas e relatórios.
          </EntryHeading>

          <div className="form-grid">
            <label className="col-12">
              Nome no Valora
              <input
                value={companyForm.name}
                onChange={(event) =>
                  setCompanyForm({ ...companyForm, name: event.target.value })
                }
                placeholder="Ex.: Alves Empreendimentos"
                autoComplete="organization"
                autoFocus
                required
              />
            </label>

            <label className="col-12">
              Razão social ou nome completo
              <input
                value={companyForm.legal_name}
                onChange={(event) =>
                  setCompanyForm({ ...companyForm, legal_name: event.target.value })
                }
                placeholder="Opcional"
              />
            </label>

            <label className="col-6">
              CPF ou CNPJ
              <input
                value={companyForm.tax_id}
                onChange={(event) =>
                  setCompanyForm({
                    ...companyForm,
                    tax_id: formatTaxId(event.target.value),
                  })
                }
                inputMode="numeric"
                placeholder="Opcional"
              />
            </label>

            <label className="col-6">
              Telefone
              <input
                value={companyForm.phone}
                onChange={(event) =>
                  setCompanyForm({
                    ...companyForm,
                    phone: formatPhone(event.target.value),
                  })
                }
                inputMode="tel"
                placeholder="Opcional"
              />
            </label>

            <label className="col-12">
              E-mail da empresa
              <input
                type="email"
                value={companyForm.email}
                onChange={(event) =>
                  setCompanyForm({ ...companyForm, email: event.target.value })
                }
                placeholder="Opcional"
              />
            </label>
          </div>

          {error && <Notice tone="error">{error}</Notice>}

          <div className="form-actions">
            <button className="primary">Continuar</button>
          </div>
          {otherAccount}
        </form>
      )}

      {step === 2 && (
        <form className="entry-form" onSubmit={nextAccountStep}>
          <EntryHeading title="Crie sua primeira conta financeira">
            É o ponto de partida do saldo, das entradas e das saídas. Não há conexão com o banco
            nesta etapa, e você pode criar outras contas e caixas depois.
          </EntryHeading>

          <div className="form-grid">
            <label className="col-12">
              Nome da conta
              <input
                value={accountForm.name}
                onChange={(event) =>
                  setAccountForm({ ...accountForm, name: event.target.value })
                }
                placeholder="Ex.: Banco principal"
                autoFocus
                required
              />
            </label>

            <label className="col-6">
              Tipo
              <select
                value={accountForm.kind}
                onChange={(event) =>
                  setAccountForm({
                    ...accountForm,
                    kind: event.target.value as AccountKind,
                  })
                }
              >
                {Object.entries(accountKindLabels).map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </select>
            </label>

            <label className="col-6">
              Saldo inicial
              <span className="input-group">
                <span aria-hidden="true">R$</span>
                <input
                  value={accountForm.opening_balance}
                  onChange={(event) =>
                    setAccountForm({
                      ...accountForm,
                      opening_balance: event.target.value,
                    })
                  }
                  inputMode="decimal"
                  placeholder="0,00"
                />
              </span>
              <small>O saldo que existe nessa conta hoje.</small>
            </label>
          </div>

          {error && <Notice tone="error">{error}</Notice>}

          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setStep(1)}>
              Voltar
            </button>
            <button className="primary">Revisar</button>
          </div>
        </form>
      )}

      {step === 3 && (
        <div className="entry-form">
          <EntryHeading title="Tudo pronto para começar">
            Confira o resumo. A empresa e a primeira conta são criadas juntas quando você concluir.
          </EntryHeading>

          <dl className="fact-list">
            <div>
              <dt>Empresa</dt>
              <dd>
                {companyForm.name}
                {companyForm.legal_name.trim() && <small>{companyForm.legal_name}</small>}
              </dd>
            </div>
            <div>
              <dt>CPF ou CNPJ</dt>
              <dd>{companyForm.tax_id || "Não informado"}</dd>
            </div>
            <div>
              <dt>Contato</dt>
              <dd>
                {[companyForm.phone, companyForm.email.trim()].filter(Boolean).join(" · ") ||
                  "Não informado"}
              </dd>
            </div>
            <div>
              <dt>Seu papel</dt>
              <dd>Líder<small>Controle total da empresa e da equipe</small></dd>
            </div>
            <div>
              <dt>Primeira conta</dt>
              <dd>{accountForm.name}<small>{accountKindLabels[accountForm.kind]}</small></dd>
            </div>
            <div>
              <dt>Saldo inicial</dt>
              <dd className="num-date">{money.format(openingBalance)}</dd>
            </div>
          </dl>

          {error && <Notice tone="error">{error}</Notice>}

          <div className="form-actions">
            <button
              type="button"
              className="ghost"
              onClick={() => setStep(2)}
              disabled={busy}
            >
              Voltar
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void finishOnboarding()}
              disabled={busy}
              aria-busy={busy}
            >
              {busy ? "Preparando sua empresa..." : "Entrar no Valora"}
            </button>
          </div>
        </div>
      )}
    </EntryLayout>
  );
}
