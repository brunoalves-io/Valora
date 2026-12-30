-- Valora - Transfers between the company's own accounts
-- Apply after 20261229180000_part_amount.sql.
--
-- 1. A transfer is two entries with the same transfer_id, both paid: what left one account and what arrived in the other.
--    Each account goes on adding up its own entries, and each side is reconciled with the statement of its bank.
-- 2. A transfer is neither revenue nor expense. Everything that adds those up leaves out entries with a transfer_id.
-- 3. The two sides are written together, only by the functions below. Deleted by any version of the app, one side
--    takes the other with it; changed alone, it is refused.
--
-- The six functions at the end are the ones already in use (20261225223000, 20261105_018, 20261029_016 and 20261229120000)
-- with only that filter: applied again after this one, those files would bring the old ones back.
-- No entry that already exists is changed. Can be run again. The last result must say "Pronto".

alter table public.transactions add column if not exists transfer_id uuid;

-- At most one side of each kind.
create unique index if not exists idx_transactions_transfer
  on public.transactions(company_id, transfer_id, type)
  where transfer_id is not null;

alter table public.transactions drop constraint if exists transactions_transfer_check;
alter table public.transactions add constraint transactions_transfer_check check (
  transfer_id is null
  or (
    status = 'paid' and paid_at is not null
    and category_id is null and cost_center_id is null and partner_id is null
    and credit_card_id is null and recurring_rule_id is null and installment_group_id is null
  )
);

create or replace function public.guard_transfer()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_transfer_id uuid := new.transfer_id;
begin
  if tg_op = 'UPDATE' then
    v_transfer_id := coalesce(new.transfer_id, old.transfer_id);
  end if;

  if v_transfer_id is null then
    return new;
  end if;

  -- Ignored, not refused: reconciling a side, an installed version may send the category that it would suggest.
  if new.transfer_id is not null then
    new.category_id := null;
    new.cost_center_id := null;
    new.partner_id := null;
  end if;

  -- Said by the functions below, for the transfer that they are writing.
  if current_setting('valora.transfer', true) = v_transfer_id::text then
    return new;
  end if;

  if tg_op = 'UPDATE' then
    if (new.transfer_id, new.company_id, new.type, new.amount, new.status, new.due_date, new.paid_at, new.account_id)
      is not distinct from
      (old.transfer_id, old.company_id, old.type, old.amount, old.status, old.due_date, old.paid_at, old.account_id) then
      return new;
    end if;

    -- The whole company is being deleted, and its accounts go before its entries.
    if not exists (select 1 from public.companies c where c.id = old.company_id) then
      return new;
    end if;

    if new.account_id is null and not exists (select 1 from public.financial_accounts a where a.id = old.account_id) then
      raise exception 'Account has transfers' using errcode = '23503';
    end if;
  end if;

  -- In Portuguese: versions that do not know transfers show it as it is.
  raise exception 'Este lançamento é um dos lados de uma transferência entre contas. Atualize o Valora para alterar a transferência inteira.';
end;
$$;

revoke all on function public.guard_transfer() from public, anon, authenticated;

drop trigger if exists guard_transfer_trigger on public.transactions;
create trigger guard_transfer_trigger
  before insert or update on public.transactions
  for each row execute procedure public.guard_transfer();

create or replace function public.delete_other_side()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  delete from public.transactions
  where company_id = old.company_id and transfer_id = old.transfer_id;
  return null;
end;
$$;

revoke all on function public.delete_other_side() from public, anon, authenticated;

drop trigger if exists delete_other_side_trigger on public.transactions;
create trigger delete_other_side_trigger
  after delete on public.transactions
  for each row when (old.transfer_id is not null)
  execute procedure public.delete_other_side();

/* What the functions below ask of every transfer. */
create or replace function public.check_transfer(
  p_company_id uuid,
  p_transfer_id uuid,
  p_amount numeric,
  p_paid_at timestamptz
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not public.can_manage_company(p_company_id) then
    raise exception 'Not authorized';
  end if;

  if p_transfer_id is null then
    raise exception 'Invalid transfer request';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Invalid transfer amount';
  end if;

  if p_paid_at is not null and (
    p_paid_at < timestamptz '1900-01-01 00:00:00+00'
    or (p_paid_at at time zone 'UTC')::date > (now() at time zone 'UTC')::date + 1
  ) then
    raise exception 'Invalid transfer date';
  end if;

  -- The same request, sent twice, goes one after the other.
  perform pg_advisory_xact_lock(hashtextextended(p_transfer_id::text, 0));
end;
$$;

/* An ordinary entry can become a side only if nothing else depends on what it is. */
create or replace function public.check_transfer_side(p_entry public.transactions)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if p_entry.status <> 'paid' or p_entry.paid_at is null or p_entry.account_id is null
    or p_entry.transfer_id is not null or p_entry.credit_card_id is not null
    or p_entry.recurring_rule_id is not null or p_entry.installment_group_id is not null
    or exists (
      select 1 from public.transaction_settlements s
      where s.transaction_id = p_entry.id or s.bill_id = p_entry.id
    )
    or exists (select 1 from public.proposals p where p.converted_transaction_id = p_entry.id) then
    raise exception 'Entry cannot be part of a transfer';
  end if;
end;
$$;

create or replace function public.create_transfer(
  p_company_id uuid,
  p_transfer_id uuid,
  p_from_account_id uuid,
  p_to_account_id uuid,
  p_amount numeric,
  p_paid_at timestamptz,
  p_description text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sides integer;
  v_same integer;
begin
  perform public.check_transfer(p_company_id, p_transfer_id, p_amount, p_paid_at);

  if p_paid_at is null then
    raise exception 'Invalid transfer date';
  end if;

  -- Asked again because the answer was lost, the same transfer is not made twice.
  select count(*), count(*) filter (
    where t.amount = p_amount and t.paid_at = p_paid_at and t.description = trim(p_description)
      and t.account_id = case t.type when 'expense' then p_from_account_id else p_to_account_id end
  ) into v_sides, v_same
  from public.transactions t
  where t.company_id = p_company_id and t.transfer_id = p_transfer_id;

  if v_sides > 0 then
    if v_same <> 2 then
      raise exception 'Transfer changed';
    end if;
    return p_transfer_id;
  end if;

  if p_from_account_id is not distinct from p_to_account_id then
    raise exception 'A transfer needs two accounts';
  end if;

  if (
    select count(*) from public.financial_accounts a
    where a.company_id = p_company_id and a.active and a.id in (p_from_account_id, p_to_account_id)
  ) <> 2 then
    raise exception 'Invalid account';
  end if;

  perform set_config('valora.transfer', p_transfer_id::text, true);

  insert into public.transactions (
    company_id, transfer_id, type, description, amount, status, due_date, paid_at, account_id, created_by
  )
  select
    p_company_id, p_transfer_id, side.type, trim(p_description), p_amount,
    'paid', (p_paid_at at time zone 'UTC')::date, p_paid_at, side.account_id, auth.uid()
  from (values ('expense', p_from_account_id), ('income', p_to_account_id)) as side(type, account_id);

  perform set_config('valora.transfer', '', true);
  return p_transfer_id;
end;
$$;

/* A null day or description leaves each side with its own: linked entries can have different ones. */
create or replace function public.update_transfer(
  p_company_id uuid,
  p_transfer_id uuid,
  p_from_updated_at timestamptz,
  p_to_updated_at timestamptz,
  p_from_account_id uuid,
  p_to_account_id uuid,
  p_amount numeric,
  p_paid_at timestamptz,
  p_description text
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_side public.transactions%rowtype;
  v_account_id uuid;
  v_sides integer := 0;
  v_reconciled boolean;
begin
  perform public.check_transfer(p_company_id, p_transfer_id, p_amount, p_paid_at);

  if p_from_account_id is null or p_to_account_id is null or p_from_account_id = p_to_account_id then
    raise exception 'A transfer needs two accounts';
  end if;

  -- Locked first: a reconciliation that is being saved now is waited for, and then seen.
  perform 1 from public.transactions t
  where t.company_id = p_company_id and t.transfer_id = p_transfer_id
  order by t.id
  for update;

  select exists (
    select 1 from public.bank_reconciliations br
    join public.transactions t on t.id = br.transaction_id
    where t.company_id = p_company_id and t.transfer_id = p_transfer_id
  ) into v_reconciled;

  perform set_config('valora.transfer', p_transfer_id::text, true);

  for v_side in
    select * from public.transactions t
    where t.company_id = p_company_id and t.transfer_id = p_transfer_id
    order by t.type
    for update
  loop
    v_sides := v_sides + 1;
    v_account_id := case v_side.type when 'expense' then p_from_account_id else p_to_account_id end;

    if v_side.updated_at is distinct from (case v_side.type when 'expense' then p_from_updated_at else p_to_updated_at end) then
      raise exception 'Transfer changed';
    end if;

    if v_account_id is distinct from v_side.account_id and not exists (
      select 1 from public.financial_accounts a
      where a.id = v_account_id and a.company_id = p_company_id and a.active
    ) then
      raise exception 'Invalid account';
    end if;

    -- What the bank already confirmed does not change.
    if (v_reconciled and (p_amount <> v_side.amount or (p_paid_at is not null and p_paid_at <> v_side.paid_at)))
      or (v_account_id is distinct from v_side.account_id and exists (
        select 1 from public.bank_reconciliations br where br.transaction_id = v_side.id
      )) then
      raise exception 'Transfer is reconciled';
    end if;

    update public.transactions
    set account_id = v_account_id,
        amount = p_amount,
        paid_at = coalesce(p_paid_at, paid_at),
        due_date = case when p_paid_at is null then due_date else (p_paid_at at time zone 'UTC')::date end,
        description = coalesce(trim(p_description), description),
        updated_at = clock_timestamp()
    where id = v_side.id;
  end loop;

  if v_sides <> 2 then
    raise exception 'Transfer not found';
  end if;

  perform set_config('valora.transfer', '', true);
  return p_transfer_id;
end;
$$;

/* Two entries that already exist, an expense and an income, become the two sides of one transfer. */
create or replace function public.link_transfer(
  p_company_id uuid,
  p_transfer_id uuid,
  p_from_id uuid,
  p_to_id uuid,
  p_from_updated_at timestamptz,
  p_to_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_from public.transactions%rowtype;
  v_to public.transactions%rowtype;
begin
  perform public.check_transfer(p_company_id, p_transfer_id, 1, null);

  perform 1 from public.transactions t
  where t.company_id = p_company_id and t.id in (p_from_id, p_to_id)
  order by t.id
  for update;

  select * into v_from from public.transactions t where t.company_id = p_company_id and t.id = p_from_id;
  select * into v_to from public.transactions t where t.company_id = p_company_id and t.id = p_to_id;

  if v_from.id is null or v_to.id is null then
    raise exception 'Transfer not found';
  end if;

  if v_from.transfer_id = p_transfer_id and v_to.transfer_id = p_transfer_id then
    return p_transfer_id;
  end if;

  if v_from.updated_at is distinct from p_from_updated_at or v_to.updated_at is distinct from p_to_updated_at then
    raise exception 'Transfer changed';
  end if;

  perform public.check_transfer_side(v_from);
  perform public.check_transfer_side(v_to);

  if v_from.type <> 'expense' or v_to.type <> 'income' or v_from.amount <> v_to.amount then
    raise exception 'Entry cannot be part of a transfer';
  end if;

  if v_from.account_id = v_to.account_id then
    raise exception 'A transfer needs two accounts';
  end if;

  perform set_config('valora.transfer', p_transfer_id::text, true);

  update public.transactions
  set transfer_id = p_transfer_id, updated_at = clock_timestamp()
  where company_id = p_company_id and id in (p_from_id, p_to_id);

  perform set_config('valora.transfer', '', true);
  return p_transfer_id;
end;
$$;

/* The way back: an expense and an income again, without category. Nothing leaves the accounts or the reconciliation. */
create or replace function public.unlink_transfer(
  p_company_id uuid,
  p_transfer_id uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform public.check_transfer(p_company_id, p_transfer_id, 1, null);
  perform set_config('valora.transfer', p_transfer_id::text, true);

  update public.transactions
  set transfer_id = null, updated_at = clock_timestamp()
  where company_id = p_company_id and transfer_id = p_transfer_id;

  if not found then
    raise exception 'Transfer not found';
  end if;

  perform set_config('valora.transfer', '', true);
end;
$$;

/*
 * A line of a bank statement is one side of a transfer. Each side is an entry that is already in its account (the own one
 * and the other), or a new one. The own side is reconciled with the line; the statement of the other bank confirms the
 * other one later.
 */
create or replace function public.reconcile_transfer(
  p_company_id uuid,
  p_account_id uuid,
  p_source_format text,
  p_statement_reference text,
  p_statement_date date,
  p_statement_description text,
  p_statement_amount numeric,
  p_statement_type text,
  p_transfer_id uuid,
  p_other_account_id uuid,
  p_other_transaction_id uuid,
  p_other_updated_at timestamptz,
  p_own_transaction_id uuid,
  p_own_updated_at timestamptz
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_side_id uuid;
  v_reconciled_id uuid;
  v_own public.transactions%rowtype;
  v_other public.transactions%rowtype;
  v_reference text := nullif(trim(p_statement_reference), '');
  v_paid_at timestamptz := (p_statement_date::timestamp + time '12:00') at time zone 'UTC';
begin
  perform public.check_transfer(p_company_id, p_transfer_id, p_statement_amount, v_paid_at);

  if p_statement_date is null then
    raise exception 'Invalid transfer date';
  end if;

  if p_statement_type is null or p_statement_type not in ('income', 'expense') then
    raise exception 'Invalid statement type';
  end if;

  -- Asked again because the answer was lost.
  select t.id into v_side_id
  from public.transactions t
  join public.bank_reconciliations br on br.transaction_id = t.id
  where t.company_id = p_company_id and t.transfer_id = p_transfer_id
    and t.type = p_statement_type and t.account_id = p_account_id;

  if found then
    return v_side_id;
  end if;

  if v_reference is not null and exists (
    select 1 from public.bank_reconciliations br
    where br.company_id = p_company_id and br.account_id = p_account_id
      and (br.statement_reference = v_reference or (p_source_format = 'OFX' and br.statement_fitid = v_reference))
  ) then
    raise exception 'Statement line is already reconciled';
  end if;

  if p_account_id is not distinct from p_other_account_id then
    raise exception 'A transfer needs two accounts';
  end if;

  if not exists (
    select 1 from public.financial_accounts a where a.id = p_account_id and a.company_id = p_company_id
  ) or not exists (
    select 1 from public.financial_accounts a
    where a.id = p_other_account_id and a.company_id = p_company_id
      and (a.active or p_other_transaction_id is not null)
  ) then
    raise exception 'Invalid account';
  end if;

  perform 1 from public.transactions t
  where t.company_id = p_company_id and t.id in (p_own_transaction_id, p_other_transaction_id)
  order by t.id
  for update;

  if p_own_transaction_id is not null then
    select * into v_own
    from public.transactions t
    where t.id = p_own_transaction_id and t.company_id = p_company_id;

    if not found then
      raise exception 'Transaction not found';
    end if;

    if v_own.updated_at is distinct from p_own_updated_at then
      raise exception 'Transfer changed';
    end if;

    perform public.check_transfer_side(v_own);

    if v_own.account_id <> p_account_id or v_own.type <> p_statement_type or v_own.amount <> p_statement_amount then
      raise exception 'Entry cannot be part of a transfer';
    end if;
  end if;

  if p_other_transaction_id is not null then
    select * into v_other
    from public.transactions t
    where t.id = p_other_transaction_id and t.company_id = p_company_id;

    if not found then
      raise exception 'Transaction not found';
    end if;

    if v_other.updated_at is distinct from p_other_updated_at then
      raise exception 'Transfer changed';
    end if;

    perform public.check_transfer_side(v_other);

    if v_other.account_id <> p_other_account_id or v_other.type = p_statement_type or v_other.amount <> p_statement_amount then
      raise exception 'Entry cannot be part of a transfer';
    end if;
  end if;

  perform set_config('valora.transfer', p_transfer_id::text, true);

  if p_own_transaction_id is null then
    insert into public.transactions (
      company_id, transfer_id, type, description, amount, status, due_date, paid_at, account_id, notes, created_by
    ) values (
      p_company_id, p_transfer_id, p_statement_type, trim(p_statement_description), p_statement_amount,
      'paid', p_statement_date, v_paid_at, p_account_id, 'Transferência registrada a partir do extrato bancário.', auth.uid()
    )
    returning id into v_side_id;
  else
    v_side_id := p_own_transaction_id;
    update public.transactions
    set transfer_id = p_transfer_id, updated_at = clock_timestamp()
    where id = v_side_id;
  end if;

  if p_other_transaction_id is null then
    insert into public.transactions (
      company_id, transfer_id, type, description, amount, status, due_date, paid_at, account_id, notes, created_by
    ) values (
      p_company_id, p_transfer_id, case p_statement_type when 'income' then 'expense' else 'income' end,
      trim(p_statement_description), p_statement_amount, 'paid', p_statement_date, v_paid_at, p_other_account_id,
      'Transferência registrada a partir do extrato bancário.', auth.uid()
    );
  else
    update public.transactions
    set transfer_id = p_transfer_id, updated_at = clock_timestamp()
    where id = p_other_transaction_id;
  end if;

  perform set_config('valora.transfer', '', true);

  v_reconciled_id := public.reconcile_bank_statement_entry_v3(
    p_company_id, p_account_id, v_side_id, p_source_format, p_statement_reference, p_statement_date,
    p_statement_description, p_statement_amount, p_statement_type, null, 'manual', null, null
  );

  -- Somebody else reconciled the line at the same moment, with another entry: none of the above stays.
  if v_reconciled_id is distinct from v_side_id then
    raise exception 'Statement line is already reconciled';
  end if;

  return v_side_id;
end;
$$;

-- Asked only by the functions above.
revoke all on function public.check_transfer(uuid, uuid, numeric, timestamptz) from public, anon, authenticated;
revoke all on function public.check_transfer_side(public.transactions) from public, anon, authenticated;

revoke all on function public.create_transfer(uuid, uuid, uuid, uuid, numeric, timestamptz, text) from public, anon;
revoke all on function public.update_transfer(uuid, uuid, timestamptz, timestamptz, uuid, uuid, numeric, timestamptz, text) from public, anon;
revoke all on function public.link_transfer(uuid, uuid, uuid, uuid, timestamptz, timestamptz) from public, anon;
revoke all on function public.unlink_transfer(uuid, uuid) from public, anon;
revoke all on function public.reconcile_transfer(uuid, uuid, text, text, date, text, numeric, text, uuid, uuid, uuid, timestamptz, uuid, timestamptz) from public, anon;
grant execute on function public.create_transfer(uuid, uuid, uuid, uuid, numeric, timestamptz, text) to authenticated;
grant execute on function public.update_transfer(uuid, uuid, timestamptz, timestamptz, uuid, uuid, numeric, timestamptz, text) to authenticated;
grant execute on function public.link_transfer(uuid, uuid, uuid, uuid, timestamptz, timestamptz) to authenticated;
grant execute on function public.unlink_transfer(uuid, uuid) to authenticated;
grant execute on function public.reconcile_transfer(uuid, uuid, text, text, date, text, numeric, text, uuid, uuid, uuid, timestamptz, uuid, timestamptz) to authenticated;

create or replace function public.refresh_financial_planning_alerts(p_company_id uuid)
returns integer
language plpgsql
security definer
set search_path = 'public'
as $function$
declare
  v_month date := date_trunc('month', current_date)::date;
  v_month_end date := (date_trunc('month', current_date) + interval '1 month - 1 day')::date;
  v_active_count integer := 0;
  v_cash_balance numeric(14,2) := 0;
  -- As the screens write it, whatever the language of the server: −R$ 4.000,00.
  v_money constant text := 'FMMI"R$ "999,999,999,990.00';
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.is_company_member(p_company_id) then raise exception 'Not authorized'; end if;

  update public.alerts
  set active = false, updated_at = now()
  where company_id = p_company_id
    and kind in ('budget_warning', 'budget_exceeded', 'goal_risk');

  insert into public.alerts (
    company_id, kind, severity, alert_key, title, message,
    source_type, source_id, target_page, reference_date, amount, active
  )
  select
    b.company_id,
    case when x.committed >= b.amount then 'budget_exceeded' else 'budget_warning' end,
    case when x.committed >= b.amount then 'critical' else 'warning' end,
    'budget:' || b.id::text,
    case when x.committed >= b.amount then 'Orçamento mensal excedido' else 'Orçamento próximo do limite' end,
    format(
      '%s consumiu %s de %s (%s%% comprometido).',
      x.scope_name,
      translate(to_char(x.committed, v_money), ',.-', '.,−'),
      translate(to_char(b.amount, v_money), ',.-', '.,−'),
      round((x.committed / nullif(b.amount, 0)) * 100)
    ),
    'financial_budget', b.id, 'planning', v_month_end, x.committed, true
  from public.financial_budgets b
  cross join lateral (
    select
      case
        when b.scope = 'category' then coalesce((select c.name from public.categories c where c.id = b.category_id), 'Categoria')
        else coalesce((select cc.name from public.cost_centers cc where cc.id = b.cost_center_id), 'Centro de custo')
      end as scope_name,
      coalesce(sum(t.amount) filter (
        where t.type = 'expense'
          and (
            (t.status = 'paid' and t.paid_at::date between v_month and v_month_end)
            or (t.status = 'pending' and t.due_date between v_month and v_month_end)
          )
      ), 0) as committed
    from public.transactions t
    where t.company_id = b.company_id
      and t.transfer_id is null
      and (
        (b.scope = 'category' and t.category_id = b.category_id)
        or (b.scope = 'cost_center' and t.cost_center_id = b.cost_center_id)
      )
  ) x
  where b.company_id = p_company_id
    and b.period_start = v_month
    and b.active = true
    and x.committed >= b.amount * (b.alert_percent::numeric / 100)
  on conflict (company_id, alert_key) do update
  set kind = excluded.kind, severity = excluded.severity, title = excluded.title,
      message = excluded.message, reference_date = excluded.reference_date,
      amount = excluded.amount, active = true, updated_at = now();

  -- Today's balance, as Início and Relatórios show it: what was paid counts only in an active account.
  select
    coalesce((select sum(a.opening_balance)
              from public.financial_accounts a
              where a.company_id = p_company_id and a.active = true), 0)
    +
    coalesce((select sum(case when t.type = 'income' then t.amount else -t.amount end)
              from public.transactions t
              join public.financial_accounts a on a.id = t.account_id and a.active = true
              where t.company_id = p_company_id and t.status = 'paid'), 0)
  into v_cash_balance;

  insert into public.alerts (
    company_id, kind, severity, alert_key, title, message,
    source_type, source_id, target_page, reference_date, amount, active
  )
  select
    g.company_id,
    'goal_risk',
    case
      when g.kind = 'expense' and x.current_value > g.amount then 'critical'
      when g.kind = 'cash' and x.current_value < 0 then 'critical'
      else 'warning'
    end,
    'goal:' || g.id::text,
    case g.kind
      when 'revenue' then 'Meta de receita em risco'
      when 'expense' then 'Limite mensal de despesas em risco'
      else 'Meta de saldo em risco'
    end,
    case g.kind
      when 'revenue' then format(
        'Receita projetada no mês: %s. Meta: %s.',
        translate(to_char(x.projected_value, v_money), ',.-', '.,−'),
        translate(to_char(g.amount, v_money), ',.-', '.,−')
      )
      when 'expense' then format(
        'Despesas realizadas e previstas: %s. Limite: %s.',
        translate(to_char(x.projected_value, v_money), ',.-', '.,−'),
        translate(to_char(g.amount, v_money), ',.-', '.,−')
      )
      else format(
        'Saldo atual: %s. Meta mínima: %s.',
        translate(to_char(x.current_value, v_money), ',.-', '.,−'),
        translate(to_char(g.amount, v_money), ',.-', '.,−')
      )
    end,
    'financial_goal', g.id, 'planning', v_month_end,
    case when g.kind = 'cash' then x.current_value else x.projected_value end,
    true
  from public.financial_goals g
  cross join lateral (
    select
      case g.kind
        when 'revenue' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.transfer_id is null and t.type = 'income' and t.status = 'paid'
            and t.paid_at::date between v_month and v_month_end
        ), 0)
        when 'expense' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.transfer_id is null and t.type = 'expense' and t.status = 'paid'
            and t.paid_at::date between v_month and v_month_end
        ), 0)
        else v_cash_balance
      end as current_value,
      case g.kind
        when 'revenue' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.transfer_id is null and t.type = 'income'
            and (
              (t.status = 'paid' and t.paid_at::date between v_month and v_month_end)
              or (t.status = 'pending' and t.due_date between v_month and v_month_end)
            )
        ), 0)
        when 'expense' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.transfer_id is null and t.type = 'expense'
            and (
              (t.status = 'paid' and t.paid_at::date between v_month and v_month_end)
              or (t.status = 'pending' and t.due_date between v_month and v_month_end)
            )
        ), 0)
        else v_cash_balance
      end as projected_value
  ) x
  where g.company_id = p_company_id
    and g.period_start = v_month
    and g.active = true
    and (
      (g.kind = 'revenue' and extract(day from current_date) >= 15 and x.projected_value < g.amount)
      or (g.kind = 'expense' and x.projected_value >= g.amount * 0.8)
      or (g.kind = 'cash' and x.current_value < g.amount)
    )
  on conflict (company_id, alert_key) do update
  set severity = excluded.severity, title = excluded.title, message = excluded.message,
      reference_date = excluded.reference_date, amount = excluded.amount,
      active = true, updated_at = now();

  select count(*) into v_active_count
  from public.alerts
  where company_id = p_company_id
    and active = true
    and kind in ('budget_warning', 'budget_exceeded', 'goal_risk');

  return v_active_count;
end;
$function$;

create or replace function public.get_financial_planning_context(p_company_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = 'public'
as $function$
declare
  v_month date := date_trunc('month', current_date)::date;
  v_month_end date := (date_trunc('month', current_date) + interval '1 month - 1 day')::date;
  v_cash_balance numeric(14,2) := 0;
  v_result jsonb;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if not public.is_company_member(p_company_id) then raise exception 'Not authorized'; end if;

  -- Today's balance, as Início and Relatórios show it: what was paid counts only in an active account.
  select
    coalesce((select sum(a.opening_balance)
              from public.financial_accounts a
              where a.company_id = p_company_id and a.active = true), 0)
    +
    coalesce((select sum(case when t.type = 'income' then t.amount else -t.amount end)
              from public.transactions t
              join public.financial_accounts a on a.id = t.account_id and a.active = true
              where t.company_id = p_company_id and t.status = 'paid'), 0)
  into v_cash_balance;

  select jsonb_build_object(
    'period_start', v_month,
    'budgets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', b.id,
        'scope', b.scope,
        'name', case when b.scope = 'category' then c.name else cc.name end,
        'amount', b.amount,
        'alert_percent', b.alert_percent,
        'realized', coalesce(x.realized, 0),
        'pending', coalesce(x.pending, 0),
        'committed', coalesce(x.realized, 0) + coalesce(x.pending, 0),
        'remaining', b.amount - (coalesce(x.realized, 0) + coalesce(x.pending, 0)),
        'usage_ratio', case
          when b.amount > 0 then (coalesce(x.realized, 0) + coalesce(x.pending, 0)) / b.amount
          else 0
        end
      ) order by case when b.scope = 'category' then c.name else cc.name end)
      from public.financial_budgets b
      left join public.categories c on c.id = b.category_id
      left join public.cost_centers cc on cc.id = b.cost_center_id
      left join lateral (
        select
          coalesce(sum(t.amount) filter (
            where t.type = 'expense'
              and t.status = 'paid'
              and t.paid_at::date between v_month and v_month_end
          ), 0) as realized,
          coalesce(sum(t.amount) filter (
            where t.type = 'expense'
              and t.status = 'pending'
              and t.due_date between v_month and v_month_end
          ), 0) as pending
        from public.transactions t
        where t.company_id = b.company_id
          and t.transfer_id is null
          and (
            (b.scope = 'category' and t.category_id = b.category_id)
            or
            (b.scope = 'cost_center' and t.cost_center_id = b.cost_center_id)
          )
      ) x on true
      where b.company_id = p_company_id
        and b.period_start = v_month
        and b.active = true
    ), '[]'::jsonb),
    'goals', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', g.id,
        'kind', g.kind,
        'amount', g.amount,
        'current_value', x.current_value,
        'projected_value', x.projected_value,
        'current_ratio', case when g.amount > 0 then x.current_value / g.amount else 0 end,
        'projected_ratio', case when g.amount > 0 then x.projected_value / g.amount else 0 end,
        'on_track', case
          when g.kind = 'expense' then x.projected_value <= g.amount
          else x.projected_value >= g.amount
        end
      ) order by g.kind)
      from public.financial_goals g
      cross join lateral (
        select
          case g.kind
            when 'revenue' then coalesce((
              select sum(t.amount)
              from public.transactions t
              where t.company_id = g.company_id
                and t.transfer_id is null
                and t.type = 'income'
                and t.status = 'paid'
                and t.paid_at::date between v_month and v_month_end
            ), 0)
            when 'expense' then coalesce((
              select sum(t.amount)
              from public.transactions t
              where t.company_id = g.company_id
                and t.transfer_id is null
                and t.type = 'expense'
                and t.status = 'paid'
                and t.paid_at::date between v_month and v_month_end
            ), 0)
            else v_cash_balance
          end as current_value,
          case g.kind
            when 'revenue' then coalesce((
              select sum(t.amount)
              from public.transactions t
              where t.company_id = g.company_id
                and t.transfer_id is null
                and t.type = 'income'
                and (
                  (t.status = 'paid' and t.paid_at::date between v_month and v_month_end)
                  or
                  (t.status = 'pending' and t.due_date between v_month and v_month_end)
                )
            ), 0)
            when 'expense' then coalesce((
              select sum(t.amount)
              from public.transactions t
              where t.company_id = g.company_id
                and t.transfer_id is null
                and t.type = 'expense'
                and (
                  (t.status = 'paid' and t.paid_at::date between v_month and v_month_end)
                  or
                  (t.status = 'pending' and t.due_date between v_month and v_month_end)
                )
            ), 0)
            else v_cash_balance
          end as projected_value
      ) x
      where g.company_id = p_company_id
        and g.period_start = v_month
        and g.active = true
    ), '[]'::jsonb)
  )
  into v_result;

  return v_result;
end;
$function$;

create or replace function public.get_ai_financial_context(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_company_name text;
  v_role text;
  v_opening_balance numeric(14,2);
  v_realized_net numeric(14,2);
  v_current_balance numeric(14,2);
  v_month_income numeric(14,2);
  v_month_expense numeric(14,2);
  v_pending_income numeric(14,2);
  v_pending_expense numeric(14,2);
  v_overdue_income numeric(14,2);
  v_overdue_expense numeric(14,2);
  v_overdue_income_count integer;
  v_overdue_expense_count integer;
  v_next7_income numeric(14,2);
  v_next7_expense numeric(14,2);
  v_next30_income numeric(14,2);
  v_next30_expense numeric(14,2);
  v_card_due30 numeric(14,2);
  v_card_overdue numeric(14,2);
  v_open_proposals integer;
  v_open_proposals_value numeric(14,2);
  v_active_alerts integer;
  v_critical_alerts integer;
  v_top_expense_categories jsonb;
  v_top_receivables jsonb;
  v_monthly_trend jsonb;
  v_upcoming_items jsonb;
  v_alert_items jsonb;
begin
  if not public.is_company_member(p_company_id) then
    raise exception 'Not authorized';
  end if;

  select c.name
    into v_company_name
  from public.companies c
  where c.id = p_company_id;

  select cm.role
    into v_role
  from public.company_members cm
  where cm.company_id = p_company_id
    and cm.user_id = auth.uid();

  select coalesce(sum(a.opening_balance), 0)
    into v_opening_balance
  from public.financial_accounts a
  where a.company_id = p_company_id
    and a.active = true;

  -- As Início and Relatórios show it: what was paid counts only in an active account, like the opening balance above.
  select coalesce(sum(
    case when t.type = 'income' then t.amount else -t.amount end
  ), 0)
    into v_realized_net
  from public.transactions t
  join public.financial_accounts a
    on a.id = t.account_id
   and a.active = true
  where t.company_id = p_company_id
    and t.status = 'paid';

  v_current_balance := v_opening_balance + v_realized_net;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_month_income, v_month_expense
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'paid'
    and t.paid_at::date >= date_trunc('month', current_date)::date
    and t.paid_at::date < (date_trunc('month', current_date) + interval '1 month')::date;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_pending_income, v_pending_expense
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'pending';

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0),
    count(*) filter (where t.type = 'income')::integer,
    count(*) filter (where t.type = 'expense')::integer
    into
      v_overdue_income,
      v_overdue_expense,
      v_overdue_income_count,
      v_overdue_expense_count
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'pending'
    and t.due_date < current_date;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_next7_income, v_next7_expense
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'pending'
    and t.due_date between current_date and current_date + 7;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_next30_income, v_next30_expense
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'pending'
    and t.due_date between current_date and current_date + 30;

  select
    coalesce(sum(t.amount) filter (
      where t.due_date between current_date and current_date + 30
    ), 0),
    coalesce(sum(t.amount) filter (
      where t.due_date < current_date
    ), 0)
    into v_card_due30, v_card_overdue
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'pending'
    and t.credit_card_id is not null;

  select
    count(*)::integer,
    coalesce(sum(p.total), 0)
    into v_open_proposals, v_open_proposals_value
  from public.proposals p
  where p.company_id = p_company_id
    and p.status in ('draft', 'sent', 'approved')
    and p.converted_transaction_id is null;

  select
    count(*)::integer,
    count(*) filter (where a.severity = 'critical')::integer
    into v_active_alerts, v_critical_alerts
  from public.alerts a
  where a.company_id = p_company_id
    and a.active = true;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'category', x.category,
      'amount', x.amount
    )
    order by x.amount desc
  ), '[]'::jsonb)
    into v_top_expense_categories
  from (
    select
      coalesce(c.name, 'Sem categoria') as category,
      sum(t.amount) as amount
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'expense'
      and t.status = 'paid'
      and t.paid_at::date >= date_trunc('month', current_date)::date
      and t.paid_at::date < (date_trunc('month', current_date) + interval '1 month')::date
    group by coalesce(c.name, 'Sem categoria')
    order by sum(t.amount) desc
    limit 5
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'customer', x.customer,
      'amount', x.amount,
      'oldest_due_date', x.oldest_due_date
    )
    order by x.amount desc
  ), '[]'::jsonb)
    into v_top_receivables
  from (
    select
      coalesce(bp.name, 'Sem cliente') as customer,
      sum(t.amount) as amount,
      min(t.due_date) as oldest_due_date
    from public.transactions t
    left join public.business_partners bp on bp.id = t.partner_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'income'
      and t.status = 'pending'
    group by coalesce(bp.name, 'Sem cliente')
    order by sum(t.amount) desc
    limit 5
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'month', to_char(x.month_start, 'YYYY-MM'),
      'income', x.income,
      'expense', x.expense,
      'result', x.income - x.expense
    )
    order by x.month_start
  ), '[]'::jsonb)
    into v_monthly_trend
  from (
    select
      months.month_start,
      coalesce(sum(t.amount) filter (where t.type = 'income'), 0) as income,
      coalesce(sum(t.amount) filter (where t.type = 'expense'), 0) as expense
    from (
      select generate_series(
        date_trunc('month', current_date) - interval '5 months',
        date_trunc('month', current_date),
        interval '1 month'
      )::date as month_start
    ) months
    left join public.transactions t
      on t.company_id = p_company_id
     and t.transfer_id is null
     and t.status = 'paid'
     and t.paid_at::date >= months.month_start
     and t.paid_at::date < (months.month_start + interval '1 month')::date
    group by months.month_start
    order by months.month_start
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'type', x.type,
      'description', x.description,
      'due_date', x.due_date,
      'amount', x.amount,
      'partner', x.partner
    )
    order by x.due_date, x.amount desc
  ), '[]'::jsonb)
    into v_upcoming_items
  from (
    select
      t.type,
      t.description,
      t.due_date,
      t.amount,
      bp.name as partner
    from public.transactions t
    left join public.business_partners bp on bp.id = t.partner_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.status = 'pending'
      and t.due_date <= current_date + 30
    order by t.due_date, t.amount desc
    limit 12
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'severity', x.severity,
      'title', x.title,
      'message', x.message,
      'reference_date', x.reference_date,
      'amount', x.amount
    )
    order by
      case x.severity
        when 'critical' then 1
        when 'warning' then 2
        else 3
      end,
      x.reference_date nulls last
  ), '[]'::jsonb)
    into v_alert_items
  from (
    select
      a.severity,
      a.title,
      a.message,
      a.reference_date,
      a.amount
    from public.alerts a
    where a.company_id = p_company_id
      and a.active = true
    order by
      case a.severity
        when 'critical' then 1
        when 'warning' then 2
        else 3
      end,
      a.reference_date nulls last
    limit 10
  ) x;

  return jsonb_build_object(
    'company', jsonb_build_object(
      'id', p_company_id,
      'name', v_company_name,
      'user_role', v_role,
      'as_of', current_date
    ),
    'cash', jsonb_build_object(
      'opening_balance', v_opening_balance,
      'realized_net_all_time', v_realized_net,
      'current_balance', v_current_balance
    ),
    'current_month_realized', jsonb_build_object(
      'income', v_month_income,
      'expense', v_month_expense,
      'result', v_month_income - v_month_expense
    ),
    'pending', jsonb_build_object(
      'receivable', v_pending_income,
      'payable', v_pending_expense,
      'net', v_pending_income - v_pending_expense
    ),
    'overdue', jsonb_build_object(
      'receivable_amount', v_overdue_income,
      'receivable_count', v_overdue_income_count,
      'payable_amount', v_overdue_expense,
      'payable_count', v_overdue_expense_count
    ),
    'next_7_days', jsonb_build_object(
      'receivable', v_next7_income,
      'payable', v_next7_expense,
      'net', v_next7_income - v_next7_expense
    ),
    'next_30_days', jsonb_build_object(
      'receivable', v_next30_income,
      'payable', v_next30_expense,
      'net', v_next30_income - v_next30_expense,
      'projected_balance', v_current_balance + v_next30_income - v_next30_expense
    ),
    'cards', jsonb_build_object(
      'due_next_30_days', v_card_due30,
      'overdue', v_card_overdue
    ),
    'proposals', jsonb_build_object(
      'open_count', v_open_proposals,
      'open_value', v_open_proposals_value
    ),
    'alerts', jsonb_build_object(
      'active_count', v_active_alerts,
      'critical_count', v_critical_alerts,
      'items', v_alert_items
    ),
    'top_expense_categories_current_month', v_top_expense_categories,
    'top_pending_receivables', v_top_receivables,
    'monthly_realized_trend', v_monthly_trend,
    'upcoming_30_days', v_upcoming_items
  );
end;
$$;

create or replace function public.get_ai_operational_context(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_base jsonb;
  v_expense_categories_90 jsonb;
  v_income_categories_90 jsonb;
  v_expense_descriptions_90 jsonb;
  v_largest_expenses_90 jsonb;
  v_account_balances jsonb;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_company_member(p_company_id) then
    raise exception 'Not authorized';
  end if;

  v_base := public.get_ai_financial_context(p_company_id);

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'category', x.category,
      'amount', x.amount,
      'count', x.item_count
    )
    order by x.amount desc
  ), '[]'::jsonb)
    into v_expense_categories_90
  from (
    select
      coalesce(c.name, 'Sem categoria') as category,
      sum(t.amount) as amount,
      count(*)::integer as item_count
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'expense'
      and t.status = 'paid'
      and t.paid_at::date between current_date - 89 and current_date
    group by coalesce(c.name, 'Sem categoria')
    order by sum(t.amount) desc
    limit 20
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'category', x.category,
      'amount', x.amount,
      'count', x.item_count
    )
    order by x.amount desc
  ), '[]'::jsonb)
    into v_income_categories_90
  from (
    select
      coalesce(c.name, 'Sem categoria') as category,
      sum(t.amount) as amount,
      count(*)::integer as item_count
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'income'
      and t.status = 'paid'
      and t.paid_at::date between current_date - 89 and current_date
    group by coalesce(c.name, 'Sem categoria')
    order by sum(t.amount) desc
    limit 20
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'description', x.description,
      'amount', x.amount,
      'count', x.item_count
    )
    order by x.amount desc
  ), '[]'::jsonb)
    into v_expense_descriptions_90
  from (
    select
      t.description,
      sum(t.amount) as amount,
      count(*)::integer as item_count
    from public.transactions t
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'expense'
      and t.status = 'paid'
      and t.paid_at::date between current_date - 89 and current_date
    group by t.description
    order by sum(t.amount) desc
    limit 30
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'description', x.description,
      'amount', x.amount,
      'date', x.tx_date,
      'category', x.category,
      'partner', x.partner
    )
    order by x.amount desc
  ), '[]'::jsonb)
    into v_largest_expenses_90
  from (
    select
      t.description,
      t.amount,
      t.paid_at::date as tx_date,
      coalesce(c.name, 'Sem categoria') as category,
      bp.name as partner
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    left join public.business_partners bp on bp.id = t.partner_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'expense'
      and t.status = 'paid'
      and t.paid_at::date between current_date - 89 and current_date
    order by t.amount desc
    limit 20
  ) x;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id', x.id,
      'name', x.name,
      'kind', x.kind,
      'opening_balance', x.opening_balance,
      'realized_net', x.realized_net,
      'estimated_balance', x.opening_balance + x.realized_net
    )
    order by x.name
  ), '[]'::jsonb)
    into v_account_balances
  from (
    select
      a.id,
      a.name,
      a.kind,
      a.opening_balance,
      coalesce(sum(
        case
          when t.status = 'paid' and t.type = 'income' then t.amount
          when t.status = 'paid' and t.type = 'expense' then -t.amount
          else 0
        end
      ), 0) as realized_net
    from public.financial_accounts a
    left join public.transactions t
      on t.account_id = a.id
     and t.company_id = p_company_id
    where a.company_id = p_company_id
      and a.active = true
    group by a.id, a.name, a.kind, a.opening_balance
  ) x;

  return v_base || jsonb_build_object(
    'accounts', v_account_balances,
    'last_90_days', jsonb_build_object(
      'expense_categories', v_expense_categories_90,
      'income_categories', v_income_categories_90,
      'expense_descriptions', v_expense_descriptions_90,
      'largest_expenses', v_largest_expenses_90
    ),
    -- Accounts move with them: without this, the assistant would look for money that is not missing.
    'own_account_transfers', jsonb_build_object(
      'note', 'Transferências entre contas da própria empresa mudam o saldo de cada conta e não são receita nem despesa. Não crie lançamentos para elas: a pessoa registra em Lançamentos, Novo lançamento, Transferência.',
      'last_30_days', (
        select coalesce(jsonb_agg(jsonb_build_object('date', x.day, 'from', x.origin, 'to', x.destination, 'amount', x.amount) order by x.day desc), '[]'::jsonb)
        from (
          select o.paid_at::date as day, ao.name as origin, ad.name as destination, o.amount
          from public.transactions o
          join public.transactions d
            on d.company_id = o.company_id and d.transfer_id = o.transfer_id and d.type = 'income'
          left join public.financial_accounts ao on ao.id = o.account_id
          left join public.financial_accounts ad on ad.id = d.account_id
          where o.company_id = p_company_id and o.type = 'expense' and o.transfer_id is not null
            and o.paid_at::date between current_date - 29 and current_date
          order by o.paid_at desc
          limit 20
        ) x
      )
    )
  );
end;
$$;

create or replace function public.get_ai_transaction_context(p_company_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_company_name text;
  v_accounts jsonb;
  v_categories jsonb;
  v_cost_centers jsonb;
  v_partners jsonb;
  v_tags jsonb;
  v_recent_transactions jsonb;
begin
  if not public.can_manage_company(p_company_id) then
    raise exception 'Not authorized';
  end if;

  select c.name
    into v_company_name
  from public.companies c
  where c.id = p_company_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'name', a.name
      )
      order by a.name
    ),
    '[]'::jsonb
  )
    into v_accounts
  from public.financial_accounts a
  where a.company_id = p_company_id
    and a.active = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name', c.name,
        'type', c.type
      )
      order by c.name
    ),
    '[]'::jsonb
  )
    into v_categories
  from public.categories c
  where c.company_id = p_company_id
    and c.active = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', cc.id,
        'name', cc.name
      )
      order by cc.name
    ),
    '[]'::jsonb
  )
    into v_cost_centers
  from public.cost_centers cc
  where cc.company_id = p_company_id
    and cc.active = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', bp.id,
        'name', bp.name,
        'kind', bp.kind
      )
      order by bp.name
    ),
    '[]'::jsonb
  )
    into v_partners
  from public.business_partners bp
  where bp.company_id = p_company_id
    and bp.active = true;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', tag.id,
        'name', tag.name
      )
      order by tag.name
    ),
    '[]'::jsonb
  )
    into v_tags
  from public.transaction_tags tag
  where tag.company_id = p_company_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'description', x.description,
        'type', x.type,
        'amount', x.amount,
        'status', x.status,
        'due_date', x.due_date,
        'account_id', x.account_id,
        'account', x.account,
        'category_id', x.category_id,
        'category', x.category,
        'cost_center_id', x.cost_center_id,
        'cost_center', x.cost_center,
        'partner_id', x.partner_id,
        'partner', x.partner,
        'tags', x.tags
      )
      order by x.created_at desc
    ),
    '[]'::jsonb
  )
    into v_recent_transactions
  from (
    select
      t.created_at,
      t.description,
      t.type,
      t.amount,
      t.status,
      t.due_date,
      t.account_id,
      a.name as account,
      t.category_id,
      c.name as category,
      t.cost_center_id,
      cc.name as cost_center,
      t.partner_id,
      bp.name as partner,
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', tag.id,
              'name', tag.name
            )
            order by tag.name
          )
          from public.transaction_tag_links ttl
          join public.transaction_tags tag
            on tag.id = ttl.tag_id
          where ttl.transaction_id = t.id
        ),
        '[]'::jsonb
      ) as tags
    from public.transactions t
    left join public.financial_accounts a on a.id = t.account_id
    left join public.categories c on c.id = t.category_id
    left join public.cost_centers cc on cc.id = t.cost_center_id
    left join public.business_partners bp on bp.id = t.partner_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.status in ('pending', 'paid')
    order by t.created_at desc
    limit 60
  ) x;

  return jsonb_build_object(
    'company', jsonb_build_object(
      'id', p_company_id,
      'name', v_company_name
    ),
    'accounts', v_accounts,
    'categories', v_categories,
    'cost_centers', v_cost_centers,
    'partners', v_partners,
    'tags', v_tags,
    'recent_transactions', v_recent_transactions,
    'transfers_note', 'Transferência entre contas da própria empresa não é receita nem despesa. Se o pedido for uma, não preencha o tipo e avise que ela se registra em Lançamentos, Novo lançamento, Transferência.'
  );
end;
$$;

create or replace function public.get_monthly_close_preview(
  p_company_id uuid,
  p_period_start date
)
returns jsonb
language plpgsql
stable
security invoker
set search_path = 'public'
as $function$
declare
  v_start date := date_trunc('month', p_period_start)::date;
  v_end date := (date_trunc('month', p_period_start) + interval '1 month - 1 day')::date;
  v_income numeric(14,2) := 0;
  v_expense numeric(14,2) := 0;
  v_result numeric(14,2) := 0;
  v_margin numeric := 0;
  v_ending_balance numeric(14,2) := 0;
  v_overdue_receivable numeric(14,2) := 0;
  v_overdue_payable numeric(14,2) := 0;
  v_budget_amount numeric(14,2) := 0;
  v_budget_committed numeric(14,2) := 0;
  v_goals_total integer := 0;
  v_goals_achieved integer := 0;
  v_dre jsonb := '{}'::jsonb;
  v_budgets jsonb := '[]'::jsonb;
  v_goals jsonb := '[]'::jsonb;
  v_categories jsonb := '[]'::jsonb;
  v_cost_centers jsonb := '[]'::jsonb;
  v_top_expense jsonb := null;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;

  if not public.is_company_member(p_company_id) then
    raise exception 'Not authorized';
  end if;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
  into v_income, v_expense
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status = 'paid'
    and t.paid_at::date between v_start and v_end;

  v_result := v_income - v_expense;
  v_margin := case when v_income > 0 then v_result / v_income else 0 end;

  select
    coalesce((
      select sum(a.opening_balance)
      from public.financial_accounts a
      where a.company_id = p_company_id
        and a.active = true
    ), 0)
    +
    coalesce((
      select sum(case when t.type = 'income' then t.amount else -t.amount end)
      from public.transactions t
      where t.company_id = p_company_id
        and t.status = 'paid'
        and t.paid_at::date <= v_end
        and t.account_id in (
          select a.id
          from public.financial_accounts a
          where a.company_id = p_company_id
            and a.active = true
        )
    ), 0)
  into v_ending_balance;

  select
    coalesce(sum(coalesce((select s.settled_amount from public.transaction_settlements s where s.transaction_id = t.id and not s.is_part), t.amount)) filter (where t.type = 'income'), 0),
    coalesce(sum(coalesce((select s.settled_amount from public.transaction_settlements s where s.transaction_id = t.id and not s.is_part), t.amount)) filter (where t.type = 'expense'), 0)
  into v_overdue_receivable, v_overdue_payable
  from public.transactions t
  where t.company_id = p_company_id
    and t.transfer_id is null
    and t.status <> 'cancelled'
    and t.due_date <= v_end
    and (t.paid_at is null or t.paid_at::date > v_end);

  with month_items as (
    select
      t.type,
      t.amount,
      coalesce(
        c.dre_group,
        case when t.type = 'income' then 'revenue' else 'operating_expense' end
      ) as dre_group
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.status = 'paid'
      and t.paid_at::date between v_start and v_end
  ),
  sums as (
    select
      coalesce(sum(amount) filter (where type = 'income' and dre_group <> 'other_income'), 0) as revenue,
      coalesce(sum(amount) filter (where type = 'income' and dre_group = 'other_income'), 0) as other_income,
      coalesce(sum(amount) filter (where type = 'expense' and dre_group = 'tax'), 0) as taxes,
      coalesce(sum(amount) filter (where type = 'expense' and dre_group = 'cost'), 0) as costs,
      coalesce(sum(amount) filter (where type = 'expense' and dre_group not in ('tax', 'cost', 'other_expense')), 0) as operating_expenses,
      coalesce(sum(amount) filter (where type = 'expense' and dre_group = 'other_expense'), 0) as other_expenses
    from month_items
  )
  select jsonb_build_object(
    'revenue', revenue,
    'taxes', taxes,
    'net_revenue', revenue - taxes,
    'costs', costs,
    'gross_profit', revenue - taxes - costs,
    'operating_expenses', operating_expenses,
    'operating_result', revenue - taxes - costs - operating_expenses,
    'other_income', other_income,
    'other_expenses', other_expenses,
    'net_result', revenue - taxes - costs - operating_expenses + other_income - other_expenses,
    'gross_margin',
      case when revenue - taxes > 0
        then (revenue - taxes - costs) / (revenue - taxes)
        else 0
      end,
    'operating_margin',
      case when revenue - taxes > 0
        then (revenue - taxes - costs - operating_expenses) / (revenue - taxes)
        else 0
      end,
    'net_margin',
      case when revenue > 0
        then (revenue - taxes - costs - operating_expenses + other_income - other_expenses) / revenue
        else 0
      end
  )
  into v_dre
  from sums;

  with budget_calc as (
    select
      b.id,
      b.scope,
      case when b.scope = 'category' then c.name else cc.name end as name,
      b.amount,
      b.alert_percent,
      coalesce(x.realized, 0) as realized,
      coalesce(x.pending_at_close, 0) as pending_at_close,
      coalesce(x.realized, 0) + coalesce(x.pending_at_close, 0) as committed
    from public.financial_budgets b
    left join public.categories c on c.id = b.category_id
    left join public.cost_centers cc on cc.id = b.cost_center_id
    left join lateral (
      select
        coalesce(sum(t.amount) filter (
          where t.type = 'expense'
            and t.status = 'paid'
            and t.paid_at::date between v_start and v_end
        ), 0) as realized,
        coalesce(sum(coalesce((select s.settled_amount from public.transaction_settlements s where s.transaction_id = t.id and not s.is_part), t.amount)) filter (
          where t.type = 'expense'
            and t.status <> 'cancelled'
            and t.due_date between v_start and v_end
            and (t.paid_at is null or t.paid_at::date > v_end)
        ), 0) as pending_at_close
      from public.transactions t
      where t.company_id = b.company_id
        and t.transfer_id is null
        and (
          (b.scope = 'category' and t.category_id = b.category_id)
          or
          (b.scope = 'cost_center' and t.cost_center_id = b.cost_center_id)
        )
    ) x on true
    where b.company_id = p_company_id
      and b.period_start = v_start
      and b.active = true
  )
  select
    coalesce(sum(amount), 0),
    coalesce(sum(committed), 0),
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'scope', scope,
          'name', name,
          'amount', amount,
          'alert_percent', alert_percent,
          'realized', realized,
          'pending_at_close', pending_at_close,
          'committed', committed,
          'remaining', amount - committed,
          'usage_ratio', case when amount > 0 then committed / amount else 0 end,
          'status', case
            when committed > amount then 'exceeded'
            when committed >= amount * (alert_percent::numeric / 100) then 'warning'
            else 'healthy'
          end
        )
        order by case when amount > 0 then committed / amount else 0 end desc, name
      ),
      '[]'::jsonb
    )
  into v_budget_amount, v_budget_committed, v_budgets
  from budget_calc;

  with goal_calc as (
    select
      g.id,
      g.kind,
      g.amount,
      case
        when g.kind = 'revenue' then v_income
        when g.kind = 'expense' then v_expense
        else v_ending_balance
      end as actual_value,
      case
        when g.kind = 'expense' then v_expense <= g.amount
        when g.kind = 'revenue' then v_income >= g.amount
        else v_ending_balance >= g.amount
      end as achieved
    from public.financial_goals g
    where g.company_id = p_company_id
      and g.period_start = v_start
      and g.active = true
  )
  select
    count(*)::integer,
    count(*) filter (where achieved)::integer,
    coalesce(
      jsonb_agg(
        jsonb_build_object(
          'id', id,
          'kind', kind,
          'amount', amount,
          'actual_value', actual_value,
          'achievement_ratio', case when amount > 0 then actual_value / amount else 0 end,
          'achieved', achieved
        )
        order by kind
      ),
      '[]'::jsonb
    )
  into v_goals_total, v_goals_achieved, v_goals
  from goal_calc;

  with category_calc as (
    select
      coalesce(c.name, 'Sem categoria') as name,
      coalesce(sum(t.amount) filter (where t.type = 'income'), 0) as income,
      coalesce(sum(t.amount) filter (where t.type = 'expense'), 0) as expense
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.status = 'paid'
      and t.paid_at::date between v_start and v_end
    group by coalesce(c.name, 'Sem categoria')
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'name', name,
        'income', income,
        'expense', expense,
        'result', income - expense
      )
      order by expense desc, income desc, name
    ),
    '[]'::jsonb
  )
  into v_categories
  from category_calc;

  with center_calc as (
    select
      coalesce(cc.name, 'Sem centro de custo') as name,
      coalesce(sum(t.amount) filter (where t.type = 'income'), 0) as income,
      coalesce(sum(t.amount) filter (where t.type = 'expense'), 0) as expense
    from public.transactions t
    left join public.cost_centers cc on cc.id = t.cost_center_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.status = 'paid'
      and t.paid_at::date between v_start and v_end
    group by coalesce(cc.name, 'Sem centro de custo')
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'name', name,
        'income', income,
        'expense', expense,
        'result', income - expense
      )
      order by abs(income - expense) desc, name
    ),
    '[]'::jsonb
  )
  into v_cost_centers
  from center_calc;

  select jsonb_build_object(
    'name', x.name,
    'amount', x.amount
  )
  into v_top_expense
  from (
    select
      coalesce(c.name, 'Sem categoria') as name,
      sum(t.amount) as amount
    from public.transactions t
    left join public.categories c on c.id = t.category_id
    where t.company_id = p_company_id
      and t.transfer_id is null
      and t.type = 'expense'
      and t.status = 'paid'
      and t.paid_at::date between v_start and v_end
    group by coalesce(c.name, 'Sem categoria')
    order by sum(t.amount) desc
    limit 1
  ) x;

  return jsonb_build_object(
    'company_id', p_company_id,
    'period_start', v_start,
    'period_end', v_end,
    'is_complete_period', v_start < date_trunc('month', current_date)::date,
    'income', v_income,
    'expense', v_expense,
    'result', v_result,
    'margin', v_margin,
    'ending_balance', v_ending_balance,
    'overdue_receivable', v_overdue_receivable,
    'overdue_payable', v_overdue_payable,
    'budget_amount', v_budget_amount,
    'budget_committed', v_budget_committed,
    'budget_variance', v_budget_amount - v_budget_committed,
    'goals_total', v_goals_total,
    'goals_achieved', v_goals_achieved,
    'goals_rate', case when v_goals_total > 0 then v_goals_achieved::numeric / v_goals_total else 0 end,
    'dre', v_dre,
    'budgets', v_budgets,
    'goals', v_goals,
    'categories', v_categories,
    'cost_centers', v_cost_centers,
    'top_expense_category', v_top_expense
  );
end;
$function$;

select 'Pronto: transferências entre contas ativadas.' as resultado;
