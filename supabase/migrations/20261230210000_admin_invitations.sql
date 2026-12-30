-- Valora - The invitation of an administrator is only for the leader to change
-- Apply after 20261230180000_admin_only_writes.sql.
--
-- Two answers about invitations change:
--   * inviting again an e-mail that is waiting as administrator is refused to who is not the leader. It used to change the
--     role that the leader chose, and with it who could cancel the invitation;
--   * an invitation that was already accepted is not cancelled, and this is said. It used to answer that it was, while the
--     person was in the team.
-- No record is changed. Any version of the app works with this file. Can be run again. The last result must say "Pronto".

create or replace function public.invite_company_member(
  p_company_id uuid,
  p_email text,
  p_role text
)
returns uuid
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  v_email text;
  v_actor_role text;
  v_invitation_id uuid;
begin
  if not public.can_admin_company(p_company_id) then
    raise exception 'Not authorized';
  end if;

  v_email := lower(trim(p_email));

  if v_email !~ '^[^@[:space:]]+@[^@[:space:]]+[.][^@[:space:]]+$' then
    raise exception 'Invalid email address';
  end if;

  if p_role not in ('admin', 'member', 'viewer') then
    raise exception 'Invalid team role';
  end if;

  select role into v_actor_role
  from public.company_members
  where company_id = p_company_id
    and user_id = auth.uid();

  if v_actor_role = 'admin' and p_role = 'admin' then
    raise exception 'Only the owner can invite administrators';
  end if;

  if exists (
    select 1
    from auth.users u
    join public.company_members cm
      on cm.user_id = u.id
     and cm.company_id = p_company_id
    where lower(u.email) = v_email
  ) then
    raise exception 'This user is already a member of the company';
  end if;

  -- In one step, with the invitation as it is at that moment, and not as it was read before.
  insert into public.team_invitations as pending (
    company_id,
    email,
    role,
    status,
    invited_by
  )
  values (
    p_company_id,
    v_email,
    p_role,
    'pending',
    auth.uid()
  )
  on conflict (company_id, lower(trim(email))) where status = 'pending'
  do update
    set role = excluded.role,
        invited_by = excluded.invited_by,
        updated_at = now()
    where v_actor_role = 'owner' or pending.role <> 'admin'
  returning id into v_invitation_id;

  if v_invitation_id is null then
    raise exception 'Only the owner can manage administrator invitations';
  end if;

  insert into public.audit_logs (
    company_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    changes
  )
  values (
    p_company_id,
    auth.uid(),
    'invited',
    'team_invitation',
    v_invitation_id,
    jsonb_build_object('email', v_email, 'role', p_role)
  );

  return v_invitation_id;
end;
$$;

create or replace function public.cancel_company_invitation(
  p_invitation_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invitation public.team_invitations%rowtype;
  v_actor_role text;
begin
  select *
    into v_invitation
  from public.team_invitations
  where id = p_invitation_id
  for update;

  if not found then
    raise exception 'Invitation not found';
  end if;

  if not public.can_admin_company(v_invitation.company_id) then
    raise exception 'Not authorized';
  end if;

  select role into v_actor_role
  from public.company_members
  where company_id = v_invitation.company_id
    and user_id = auth.uid();

  if v_actor_role = 'admin' and v_invitation.role = 'admin' then
    raise exception 'Only the owner can manage administrator invitations';
  end if;

  if v_invitation.status = 'accepted' then
    raise exception 'Invitation was already accepted';
  end if;

  -- Cancelled before, in another computer: it is as asked, and nothing else happened.
  if v_invitation.status = 'cancelled' then
    return;
  end if;

  update public.team_invitations
  set status = 'cancelled',
      updated_at = now()
  where id = p_invitation_id;

  insert into public.audit_logs (
    company_id,
    actor_id,
    action,
    entity_type,
    entity_id,
    changes
  )
  values (
    v_invitation.company_id,
    auth.uid(),
    'invitation_cancelled',
    'team_invitation',
    v_invitation.id,
    jsonb_build_object('email', v_invitation.email, 'role', v_invitation.role)
  );
end;
$$;

select 'Pronto: só o líder muda o convite de um administrador, e um convite já aceito não é cancelado.' as resultado;
