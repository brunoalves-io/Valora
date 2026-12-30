// TSX · TeamPage.tsx · people with access, their role and pending invitations · React
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { useAuth } from "../contexts/AuthContext";
import { useCompany } from "../contexts/CompanyContext";
import { supabase } from "../lib/supabase";
import { ConfirmDialog } from "./ConfirmDialog";
import {
  Badge,
  describeError,
  EmptyState,
  LoadErrorState,
  LoadingState,
  Notice,
  PageHeader,
  PanelHeader,
  plural,
  RowActions,
  SAVED_UNREAD,
  useFormFocus,
  useSavedChoices,
  goToForm,
} from "./ui";
import { dropSecondClick } from "./ui/dropSecondClick";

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

const nameOf = (member: TeamMember) => member.full_name || member.email || "Usuário";

export function TeamPage() {
  const { user } = useAuth();
  const { activeCompany, activeRole, refreshCompanies } = useCompany();
  const roles = useSavedChoices<TeamRole>(activeCompany?.id);
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invitations, setInvitations] = useState<Invitation[]>([]);
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<Exclude<TeamRole, "owner">>("member");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [showInvite, setShowInvite] = useState(false);
  useFormFocus(showInvite && "new");
  const [removingMemberId, setRemovingMemberId] = useState<string | null>(null);
  const [pendingMemberRemoval, setPendingMemberRemoval] = useState<TeamMember | null>(null);
  const [error, setError] = useState("");
  // What the form refuses is said in it. The rest is said above the list, with the form open too.
  const [formError, setFormError] = useState("");
  const [success, setSuccess] = useState("");
  /** Who had the role changed here: a refusal is said with the name also when the person is no longer in the list. */
  const [changed, setChanged] = useState<Record<string, { name: string; role: TeamRole }>>({});
  /** A role that was saved, for who does not see the row. */
  const [spoken, setSpoken] = useState("");

  const canManageTeam = activeRole === "owner" || activeRole === "admin";
  const canManageAdmins = activeRole === "owner";

  // An older read that answers after a newer one is dropped.
  const latestRead = useRef(0);
  // Whether the last read worked. After one that did not, nothing in the list does not mean that there is nothing.
  const [loaded, setLoaded] = useState(false);
  // What a read has to say if it fails is still to be said by the one that takes its place.
  const unsaid = useRef({ saved: false, refused: true });

  /**
   * `quiet` keeps what is on the screen while it is read again; `saved` when that follows a change, and `refused` when it
   * follows a refusal, which is already said: the list may be older than what refused it.
   */
  async function load({ quiet = false, saved = false, refused = false } = {}) {
    if (!supabase || !activeCompany || !canManageTeam) return;

    const read = ++latestRead.current;
    unsaid.current = { saved: unsaid.current.saved || saved, refused: unsaid.current.refused && refused };
    if (!quiet) {
      setLoading(true);
      setError("");
    }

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

    if (read !== latestRead.current) return;

    const readError = teamResult.error ?? invitationResult.error;
    const failure = unsaid.current;
    unsaid.current = { saved: false, refused: true };
    if (readError) {
      if (!failure.refused) setError((failure.saved && SAVED_UNREAD) || readError.message || "Não foi possível carregar a equipe.");
    } else {
      setMembers((teamResult.data ?? []) as TeamMember[]);
      setInvitations((invitationResult.data ?? []) as Invitation[]);
    }

    setLoaded(!readError);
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
    setFormError("");
    setSuccess("");

    const { error: rpcError } = await supabase.rpc("invite_company_member", {
      p_company_id: activeCompany.id,
      p_email: email.trim(),
      p_role: role,
    });

    if (rpcError) {
      setFormError(rpcError.message);
      setBusy(false);
      void load({ quiet: true, refused: true });
      return;
    }

    setEmail("");
    setRole("member");
    setShowInvite(false);
    setSuccess(
      "Convite registrado. Quando essa pessoa entrar no Valora com este mesmo e-mail, o acesso será liberado automaticamente.",
    );
    setBusy(false);
    // It is not in the list yet: on the screen, it would seem not to have been saved.
    await load({ saved: true });
  }

  async function updateRole(member: TeamMember, nextRole: Exclude<TeamRole, "owner">) {
    if (!supabase || !activeCompany || roles.shown(member.user_id, member.role) === nextRole) return;

    const client = supabase;
    const companyId = activeCompany.id;
    setError("");
    setSuccess("");
    setSpoken("");
    setChanged((current) => ({ ...current, [member.user_id]: { name: nameOf(member), role: nextRole } }));

    const { accepted, last } = await roles.choose(
      member.user_id,
      nextRole,
      () =>
        client.rpc("update_company_member_role", {
          p_company_id: companyId,
          p_user_id: member.user_id,
          p_role: nextRole,
        }),
      () => setMembers((current) => current.map((row) => (row.user_id === member.user_id ? { ...row, role: nextRole } : row))),
    );
    if (!accepted) return last ? load({ quiet: true, refused: true }) : undefined;

    // The row already shows it, and a notice would move the next one from under the pointer. One's own role can change the screen.
    if (last && member.user_id === user?.id) setSuccess("Papel atualizado.");
    if (last && member.user_id !== user?.id) setSpoken(`Papel de ${nameOf(member)} salvo: ${roleLabels[nextRole]}.`);
    if (member.user_id !== user?.id) return load({ quiet: true, saved: true });

    // Changing one's own role can take this list away. The role is read first, and the effect above
    // loads the list again only for who can still see it.
    try {
      await refreshCompanies();
    } catch {
      setSuccess("Papel atualizado. A tela pode demorar um pouco para mostrar a mudança.");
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
      await load({ quiet: true, refused: true });
      return;
    }

    setMembers((current) => current.filter((row) => row.user_id !== member.user_id));
    // Removed here, there is nothing more to say of the role.
    setChanged((current) => Object.fromEntries(Object.entries(current).filter(([id]) => id !== member.user_id)));
    setRemovingMemberId(null);
    setPendingMemberRemoval(null);
    setSuccess("Acesso removido.");
    await load({ quiet: true, saved: true });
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
      await load({ quiet: true, refused: true });
      return;
    }

    setInvitations((current) => current.filter((row) => row.id !== invitation.id));
    setSuccess("Convite cancelado.");
    await load({ quiet: true, saved: true });
  }

  const title = "Equipe";

  if (!canManageTeam) {
    return (
      <>
        <PageHeader title={title} />
        {success && <Notice tone="success">{success}</Notice>}
        <section className="panel table-panel">
          <EmptyState title="Área restrita">
            Somente Líder e Administrador podem gerenciar a equipe. Peça acesso a quem administra a empresa.
          </EmptyState>
        </section>
      </>
    );
  }

  const loadFailed = !loaded && !loading && members.length === 0;
  const refused = Object.entries(changed).flatMap(([id, { name, role: chosen }]) => {
    const reason = roles.refusal(id);
    // With the answer lost on the way, the list can show that it was saved.
    const saved = members.some((member) => member.user_id === id && member.role === chosen);
    return reason === undefined || saved ? [] : [{ id, name, reason: describeError(reason || "Tente de novo em instantes.") }];
  });

  return (
    <>
      <PageHeader
        title={title}
        actions={
          <button
            type="button"
            className={showInvite ? "ghost" : "primary"}
            onClick={() => {
              setFormError("");
              setShowInvite(!showInvite);
              if (!showInvite) goToForm();
            }}
            disabled={busy}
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
          {formError && <Notice tone="error">{formError}</Notice>}
          <div className="form-actions">
            <button type="button" className="ghost" onClick={() => setShowInvite(false)} disabled={busy}>Cancelar</button>
            <button className="primary" disabled={busy} aria-busy={busy || undefined}>
              {busy ? "Convidando…" : "Criar convite"}
            </button>
          </div>
        </form>
      )}

      {!loadFailed && error && <Notice tone="error" onClose={() => setError("")}>{error}</Notice>}
      {success && <Notice tone="success">{success}</Notice>}
      <p className="visually-hidden" role="status">{spoken}</p>
      {/* The last one, which stays in sight: what was saved does not hide what was not. */}
      {refused.length > 0 && (
        <Notice tone="error" onClose={roles.forgetRefusals}>
          {refused.map(({ id, name, reason }) => (
            <div key={id}>{`O papel de ${name} não mudou. ${reason}`}</div>
          ))}
        </Notice>
      )}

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
                plural(totals.admins, "pessoa com gestão", "pessoas com gestão"),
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
                    const memberName = nameOf(member);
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
                              value={roles.shown(member.user_id, member.role)}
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
                            <RowActions>
                              <button
                                type="button"
                                className="table-action danger"
                                onClick={() => requestRemoveMember(member)}
                              >
                                Remover
                              </button>
                            </RowActions>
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
          <PanelHeader title="Convites pendentes" />

          {invitations.length === 0 ? (
            <p className="empty-inline">
              {loaded ? "Nenhum convite pendente." : "Não foi possível atualizar os convites."}
            </p>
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
                            <RowActions>
                              <button
                                type="button"
                                className="table-action danger"
                                onClick={(event) => dropSecondClick(event, cancelInvitation(invitation))}
                              >
                                Cancelar convite
                              </button>
                            </RowActions>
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
