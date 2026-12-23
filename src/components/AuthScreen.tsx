// TSX · AuthScreen.tsx · sign in and sign up · React
import { useState, type FormEvent } from "react";
import { useAuth } from "../contexts/AuthContext";
import { EntryHeading, EntryLayout } from "./EntryLayout";
import { StatusIcon } from "./StatusIcon";
import { Notice } from "./ui";

const points = [
  { icon: "wallet", text: "Caixa, contas a pagar e a receber em dia" },
  { icon: "reconcile", text: "Extrato do banco conferido com os seus lançamentos" },
  { icon: "chart", text: "Orçamento, fechamento e relatórios prontos para decidir" },
] as const;

function translateAuthError(error: unknown) {
  const raw = error instanceof Error ? error.message : "";
  const message = raw.toLowerCase();

  if (
    message.includes("invalid login credentials") ||
    message.includes("invalid credentials")
  ) {
    return "E-mail ou senha incorretos.";
  }

  if (
    message.includes("email not confirmed") ||
    message.includes("email_not_confirmed")
  ) {
    return "Confirme seu e-mail antes de entrar.";
  }

  if (
    message.includes("user already registered") ||
    message.includes("already registered") ||
    message.includes("already been registered")
  ) {
    return "Já existe uma conta cadastrada com este e-mail.";
  }

  if (
    message.includes("unable to validate email") ||
    message.includes("invalid email") ||
    message.includes("email address") && message.includes("invalid")
  ) {
    return "Informe um endereço de e-mail válido.";
  }

  if (
    message.includes("password should be at least") ||
    message.includes("password") && message.includes("characters")
  ) {
    return "A senha precisa ter pelo menos 6 caracteres.";
  }

  if (
    message.includes("rate limit") ||
    message.includes("too many requests") ||
    message.includes("over_request_rate_limit")
  ) {
    return "Muitas tentativas em pouco tempo. Aguarde alguns instantes e tente novamente.";
  }

  if (
    message.includes("network") ||
    message.includes("failed to fetch") ||
    message.includes("fetch")
  ) {
    return "Não foi possível conectar ao servidor. Verifique sua internet e tente novamente.";
  }

  return raw
    ? "Não foi possível continuar. Verifique os dados informados e tente novamente."
    : "Não foi possível continuar.";
}

export function AuthScreen() {
  const { signIn, signUp } = useAuth();
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError("");
    setMessage("");

    if (mode === "signup") {
      if (name.trim().length < 2) {
        setError("Informe seu nome completo.");
        return;
      }

      if (password.length < 6) {
        setError("A senha precisa ter pelo menos 6 caracteres.");
        return;
      }

      if (password !== confirmPassword) {
        setError("As senhas não coincidem. Digite novamente.");
        return;
      }
    }

    setBusy(true);

    try {
      if (mode === "login") {
        await signIn(email.trim(), password);
      } else {
        const needsConfirmation = await signUp(name.trim(), email.trim(), password);
        if (needsConfirmation) {
          setMessage("Conta criada. Confira seu e-mail para confirmar o cadastro.");
          setMode("login");
        }
      }
    } catch (err) {
      setError(translateAuthError(err));
    } finally {
      setBusy(false);
    }
  }

  const isLogin = mode === "login";
  const longEnough = password.length >= 6;
  const confirmed = confirmPassword.length > 0 && password === confirmPassword;
  const mismatch = confirmPassword.length > 0 && password !== confirmPassword;

  function switchMode() {
    setMode(isLogin ? "signup" : "login");
    setPassword("");
    setConfirmPassword("");
    setShowPassword(false);
    setShowConfirmPassword(false);
    setError("");
    setMessage("");
  }

  return (
    <EntryLayout
      headline="Veja o negócio inteiro sem caçar números em planilhas."
      description="O financeiro da empresa em um só lugar, do lançamento ao fechamento do mês."
      points={points}
    >
      <form className="entry-form" onSubmit={submit}>
        <EntryHeading title={isLogin ? "Entrar no Valora" : "Criar sua conta"}>
          {isLogin
            ? "Continue de onde parou."
            : "Depois você configura a primeira empresa."}
        </EntryHeading>

        {!isLogin && (
          <label>
            Seu nome
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Nome completo"
              autoComplete="name"
              autoFocus
              required
            />
          </label>
        )}

        <label>
          E-mail
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            type="email"
            placeholder="voce@empresa.com"
            autoComplete="email"
            autoFocus={isLogin}
            required
          />
        </label>

        <div className="field">
          <label className="field-label" htmlFor="auth-password">Senha</label>
          <div className="input-group">
            <input
              id="auth-password"
              value={password}
              onChange={(event) => {
                setPassword(event.target.value);
                setError("");
              }}
              type={showPassword ? "text" : "password"}
              autoComplete={isLogin ? "current-password" : "new-password"}
              aria-describedby={isLogin ? undefined : "auth-password-rules"}
              minLength={6}
              required
            />
            <button
              type="button"
              className="text-button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? "Ocultar senha" : "Mostrar senha"}
            >
              {showPassword ? "Ocultar" : "Mostrar"}
            </button>
          </div>
        </div>

        {!isLogin && (
          <>
            <div className="field">
              <label className="field-label" htmlFor="auth-password-again">Repetir senha</label>
              <div className="input-group" data-invalid={mismatch || undefined}>
                <input
                  id="auth-password-again"
                  value={confirmPassword}
                  onChange={(event) => {
                    setConfirmPassword(event.target.value);
                    setError("");
                  }}
                  type={showConfirmPassword ? "text" : "password"}
                  autoComplete="new-password"
                  aria-describedby="auth-password-rules"
                  minLength={6}
                  required
                  aria-invalid={mismatch}
                />
                <button
                  type="button"
                  className="text-button"
                  onClick={() => setShowConfirmPassword((value) => !value)}
                  aria-label={
                    showConfirmPassword
                      ? "Ocultar confirmação de senha"
                      : "Mostrar confirmação de senha"
                  }
                >
                  {showConfirmPassword ? "Ocultar" : "Mostrar"}
                </button>
              </div>
            </div>

            <ul className="requirement-list" id="auth-password-rules" aria-live="polite">
              <li data-state={longEnough ? "met" : undefined}>
                <StatusIcon kind={longEnough ? "check" : "info"} />
                Pelo menos 6 caracteres
              </li>
              <li data-state={confirmed ? "met" : mismatch ? "unmet" : undefined}>
                <StatusIcon kind={confirmed ? "check" : mismatch ? "attention" : "info"} />
                {mismatch ? "As duas senhas estão diferentes" : "As duas senhas iguais"}
              </li>
            </ul>
          </>
        )}

        {error && <Notice tone="error">{error}</Notice>}
        {message && <Notice tone="success">{message}</Notice>}

        <button className="primary" disabled={busy} aria-busy={busy}>
          {busy ? (isLogin ? "Entrando..." : "Criando conta...") : isLogin ? "Entrar" : "Criar conta"}
        </button>

        <p className="entry-switch">
          {isLogin ? "Primeira vez aqui?" : "Já usa o Valora?"}
          <button type="button" className="text-button" onClick={switchMode} disabled={busy}>
            {isLogin ? "Ainda não tenho conta" : "Já tenho uma conta"}
          </button>
        </p>
      </form>
    </EntryLayout>
  );
}
