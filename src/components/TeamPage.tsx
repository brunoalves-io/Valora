// TSX · TeamPage.tsx · people with access, their role and pending invitations · React
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  Badge,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Notice,
  PageHeader,
  PanelHeader,
  plural,
} from "./ui";

type TeamRole = "owner" | "admin" | "member" | "viewer";

type TeamMember = {
  user_id: string;
  full_name: string | null;
  email: string | null;
  role: TeamRole;
  joined_at: string;
};

type Invitation = {
  id: string;
  email: string;
  role: Exclude<TeamRole, "owner">;
  status: "pending" | "accepted" | "cancelled";
  created_at: string;
};

const roleLabels: Record<TeamRole, string> = {
  owner: "Líder",
  admin: "Administrador",
  member: "Membro",
  viewer: "Visualizador",
};

const roleDescriptions: Record<TeamRole, string> = {
  owner: "Controle total da empresa e da equipe.",
  admin: "Gerencia a operação e membros comuns.",
  member: "Pode trabalhar no financeiro, sem administrar a equipe.",
  viewer: "Acesso somente para consulta.",
};

export function TeamPage() {
  const { user } = useAuth();
  const { activeCompany, activeRole, refreshCompanies } = useCompany();
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<TeamRole, "owner">>("member");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [pendingMemberRemoval, setPendingMemberRemoval] = useState<TeamMember | null>(null);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const canManageTeam = activeRole === "owner" || activeRole === "admin";
  const canManageAdmins = activeRole === "owner";

  async function load() {
    if (!supabase || !activeCompany || !canManageTeam) return;

    setLoading(true);
    setError("");

    const [teamResult, invitationResult] = await Promise.all([
      supabase.rpc("list_company_team", {
        p_company_id: activeCompany.id,
      }),
      supabase
        .from("team_invitations")
        .select("id, email, role, status, created_at")
        .eq("company_id", activeCompany.id)
        .eq("status", "pending")
        .order("created_at", { ascending: false }),
    ]);

    if (teamResult.error || invitationResult.error) {
      setError(
        teamResult.error?.message ||
          invitationResult.error?.message ||
          "Não foi possível carregar a equipe.",
      );
    } else {
      setMembers((teamResult.data ?? []) as TeamMember[]);
      setInvitations((invitationResult.data ?? []) as Invitation[]);
    }

    setLoading(false);
  }

  useEffect(() => {
    void load();
  }, [activeCompany?.id, activeRole]);

  const totals = useMemo(
    () => ({
      total: members.length,
      admins: members.filter((member) =>
        member.role === "owner" || member.role === "admin"
      ).length,
      viewers: members.filter((member) => member.role === "viewer").length,
    }),
    [members],
  );

  async function invite(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !activeCompany) return;

    setBusy(true);
    setError("");
    setSuccess("");

    const { error: rpcError } = await supabase.rpc("invite_company_member", {
      p_company_id: activeCompany.id,
      p_email: email.trim(),
      p_role: role,
    });

    if (rpcError) {
      setError(rpcError.message);
      setBusy(false);
      return;
    }

    setEmail("");
    setRole("member");
    setShowInvite(false);
    setSuccess(
      "Convite registrado. Quando essa pessoa entrar no Valora com este mesmo e-mail, o acesso será liberado automaticamente.",
    );
    setBusy(false);
    await load();
  }

  async function updateRole(member: TeamMember, nextRole: Exclude<TeamRole, "owner">) {
    if (!supabase || !activeCompany || member.role === nextRole) return;

    setError("");
    setSuccess("");

    const { error: rpcError } = await supabase.rpc("update_company_member_role", {
      p_company_id: activeCompany.id,
      p_user_id: member.user_id,
      p_role: nextRole,
    });

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    setSuccess("Permissão atualizada.");
    if (member.user_id !== user?.id) return load();

    // Changing one's own role can take this list away. The role is read first, and the effect above
    // loads the list again only for who can still see it.
    try {
      await refreshCompanies();
    } catch {
      setSuccess("Permissão atualizada. A tela pode demorar um pouco para mostrar a mudança.");
    }
  }

  function requestRemoveMember(member: TeamMember) {
    if (removingMemberId) return;
    setPendingMemberRemoval(member);
  }

  async function confirmRemoveMember() {
    if (!supabase || !activeCompany || !pendingMemberRemoval || removingMemberId) return;
    const member = pendingMemberRemoval;
    setRemovingMemberId(member.user_id);
    setError("");
    setSuccess("");

    const { error: rpcError } = await supabase.rpc("remove_company_member", {
      p_company_id: activeCompany.id,
      p_user_id: member.user_id,
    });

    if (rpcError) {
      setError(rpcError.message);
      setRemovingMemberId(null);
      setPendingMemberRemoval(null);
      return;
    }

    setRemovingMemberId(null);
    setPendingMemberRemoval(null);
    setSuccess("Acesso removido.");
    await load();
  }

  async function cancelInvitation(invitation: Invitation) {
    if (!supabase) return;

    setError("");
    setSuccess("");

    const { error: rpcError } = await supabase.rpc("cancel_company_invitation", {
      p_invitation_id: invitation.id,
    });

    if (rpcError) {
      setError(rpcError.message);
      return;
    }

    setSuccess("Convite cancelado.");
    await load();
  }

  const title = "Equipe";
  const description = "Convide pessoas e controle o nível de acesso de cada uma.";

  if (!canManageTeam) {
    return (
      <>
        <PageHeader title={title} description={description} />
        {success && <Notice tone="success">{success}</Notice>}
        <section className="panel table-panel">
          <EmptyState icon="lock" title="Área restrita">
            Somente Líder e Administrador podem gerenciar a equipe. Peça acesso a quem administra a empresa.
          </EmptyState>
        </section>
      </>
    );
  }

  const loadFailed = Boolean(error) && !loading && !showInvite && members.length === 0;

  return (
    <>
      <PageHeader
        title={title}
        description={description}
        actions={
          <button
            type="button"
            className={showInvite ? "ghost" : "primary"}
            onClick={() => {
              setError("");
              setShowInvite(!showInvite);
              if (!showInvite) window.scrollTo({ top: 0, behavior: "smooth" });
            }}
          >
            {showInvite ? "Fechar" : <><span className="button-plus">+</span> Convidar pessoa</>}
          </button>
        }
      />

      {showInvite && (
        <form className="panel form-panel" onSubmit={invite}>
          <div className="form-section">
            <div className="form-section-heading">
              <h2>Convidar pessoa</h2>
              <p>O convite fica pendente até a pessoa entrar no Valora usando exatamente este e-mail.</p>
            </div>
            <div className="form-grid">
              <label className="col-7">
                E-mail
                <input
                  type="email"
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  placeholder="pessoa@empresa.com"
                  required
                />
              </label>
              <label className="col-5">
                Papel
                <select
                  value={role}
                  onChange={(event) =>
                    setRole(event.target.value as Exclude<TeamRole, "owner">)
                  }
                >
                  {canManageAdmins && <option value="admin">Administrador</option>}
                  <option value="member">Membro</option>
                  <option value="viewer">Visualizador</option>
                </select>
              </label>
              <dl className="fact-list col-12">
                {(["admin", "member", "viewer"] as TeamRole[])
                  .filter((item) => item !== "admin" || canManageAdmins)
                  .map((item) => (
                    <div key={item}>
                      <dt>{roleLabels[item]}</dt>
                      <dd>{roleDescriptions[item]}</dd>
                    </div>
                  ))}
              </dl>
            </div>
          </div>
          {error && <Notice tone="error">{error}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setShowInvite(false)}>Cancelar</button>
            <button className="primary" disabled={busy} aria-busy={busy || undefined}>
              {busy ? "Convidando..." : "Criar convite"}
            </button>
          </div>
        </form>
      )}

      {!showInvite && !loadFailed && error && <Notice tone="error">{error}</Notice>}
      {success && <Notice tone="success">{success}</Notice>}

      <section className="panel table-panel">
        {loading ? (
          <LoadingState label="Carregando equipe" rows={4} />
        ) : loadFailed ? (
          <LoadErrorState title="Não foi possível carregar a equipe" message={error} onRetry={() => void load()} />
        ) : (
          <>
            <PanelHeader
              title="Membros"
              description={[
                plural(totals.total, "pessoa com acesso", "pessoas com acesso"),
                plural(totals.admins, "gestor", "gestores"),
                plural(totals.viewers, "visualizador", "visualizadores"),
              ].join(", ")}
            />
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>Pessoa</th>
                    <th>Papel</th>
                    <th>Entrou em</th>
                    <th><span className="visually-hidden">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  {members.map((member) => {
                    const isSelf = member.user_id === user?.id;
                    const memberName = member.full_name || member.email || "Usuário";
                    const canEditMember =
                      member.role !== "owner" &&
                      (activeRole === "owner" || member.role !== "admin");

                    return (
                      <tr key={member.user_id}>
                        <td className="cell-wide">
                          <div className="person">
                            <span className="avatar" aria-hidden="true">{memberName.slice(0, 1).toUpperCase()}</span>
                            <div>
                              <strong>{memberName}{isSelf && <span className="person-self">Você</span>}</strong>
                              <small className="cell-subtitle">{member.email || "E-mail indisponível"}</small>
                            </div>
                          </div>
                        </td>
                        <td>
                          {member.role === "owner" || !canEditMember ? (
                            <Badge tone={member.role === "owner" ? "success" : "neutral"}>
                              {roleLabels[member.role]}
                            </Badge>
                          ) : (
                            <select
                              className="cell-select"
                              aria-label={`Papel de ${memberName}`}
                              value={member.role}
                              onChange={(event) =>
                                void updateRole(
                                  member,
                                  event.target.value as Exclude<TeamRole, "owner">,
                                )
                              }
                            >
                              {canManageAdmins && <option value="admin">Administrador</option>}
                              <option value="member">Membro</option>
                              <option value="viewer">Visualizador</option>
                            </select>
                          )}
                        </td>
                        <td className="num-date">
                          {new Date(member.joined_at).toLocaleDateString("pt-BR")}
                        </td>
                        <td>
                          {canEditMember && !isSelf && (
                            <div className="record-actions">
                              <button
                                type="button"
                                className="table-action danger"
                                onClick={() => requestRemoveMember(member)}
                              >
                                Remover
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {!loading && !loadFailed && (
        <section className="panel table-panel">
          <PanelHeader title="Convites pendentes" description="Aguardando o primeiro acesso de quem foi convidado." />

          {invitations.length === 0 ? (
            <p className="empty-inline">Nenhum convite pendente.</p>
          ) : (
            <div className="table-scroll">
              <table>
                <thead>
                  <tr>
                    <th>E-mail</th>
                    <th>Papel</th>
                    <th>Criado em</th>
                    <th><span className="visually-hidden">Ações</span></th>
                  </tr>
                </thead>
                <tbody>
                  {invitations.map((invitation) => {
                    const canCancel =
                      activeRole === "owner" || invitation.role !== "admin";

                    return (
                      <tr key={invitation.id}>
                        <td className="cell-wide"><strong>{invitation.email}</strong></td>
                        <td><Badge>{roleLabels[invitation.role]}</Badge></td>
                        <td className="num-date">
                          {new Date(invitation.created_at).toLocaleDateString("pt-BR")}
                        </td>
                        <td>
                          {canCancel && (
                            <div className="record-actions">
                              <button
                                type="button"
                                className="table-action danger"
                                onClick={() => void cancelInvitation(invitation)}
                              >
                                Cancelar convite
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
      <ConfirmDialog
        open={Boolean(pendingMemberRemoval)}
        title="Remover acesso?"
        description={pendingMemberRemoval ? `Você está prestes a remover ${pendingMemberRemoval.full_name || pendingMemberRemoval.email || "este usuário"} da empresa.` : ""}
        warning="Essa pessoa perderá o acesso a esta empresa no Valora."
        confirmLabel="Remover acesso"
        busy={Boolean(removingMemberId)}
        onCancel={() => { if (!removingMemberId) setPendingMemberRemoval(null); }}
        onConfirm={() => void confirmRemoveMember()}
      />
    </>
  );
}
