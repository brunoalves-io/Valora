-- Valora - Settling a bill for a different amount
-- Apply after 20261225223000_alert_amounts_and_active_balance.sql.
--
-- 1. A bill can be paid in part. The part is an entry of its own, already paid, and the bill stays open for the rest:
--    every balance, report and closing goes on adding up amounts as before.
-- 2. A bill can be paid with interest or a discount. It keeps what was really paid, and what it was worth is kept here.
-- 3. Undone, by any version of the app, a payment gives the bill its amount back.
-- 4. In the monthly closing, a bill of the month paid after it, with interest or a discount, counts for what was owed.
--
-- get_monthly_close_preview is the one of 20261224223000_recurrences_and_monthly_closing.sql with only that changed:
-- applied again after this one, that file would bring the old one back.
-- No entry that already exists is changed. Can be run again. The last result must say "Pronto".

create table if not exists public.transaction_settlements (
  -- The entry that was paid: the bill itself, or the part of it that was paid.
  transaction_id uuid primary key references public.transactions(id) on delete cascade,
  company_id uuid not null references public.companies(id) on delete cascade,
  -- Only for a part: the bill it was taken from. Null too when that bill was deleted.
  bill_id uuid references public.transactions(id) on delete set null,
  is_part boolean not null,
  -- How much of the bill this payment settled. The entry has what was paid, with interest or discount.
  settled_amount numeric(14,2) not null check (settled_amount > 0),
  -- Sent by the app: asked again because the answer was lost, the same payment is not made twice.
  request_id uuid not null unique,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists idx_transaction_settlements_company
  on public.transaction_settlements(company_id);

create index if not exists idx_transaction_settlements_bill
  on public.transaction_settlements(bill_id);

alter table public.transaction_settlements enable row level security;

drop policy if exists "members can read transaction settlements" on public.transaction_settlements;
create policy "members can read transaction settlements"
  on public.transaction_settlements for select
  to authenticated
  using (public.is_company_member(company_id));

-- Written only by the functions below.
revoke all on table public.transaction_settlements from public, anon, authenticated;
grant select on table public.transaction_settlements to authenticated;

create or replace function public.settle_transaction(
  p_transaction_id uuid,
  p_expected_updated_at timestamptz,
  p_request_id uuid,
  p_paid_at timestamptz,
  p_account_id uuid,
  p_amount numeric,
  p_keep_rest_open boolean
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_bill public.transactions%rowtype;
  v_payment_id uuid;
begin
  -- Locked: two computers settling the same bill go one after the other.
  select * into v_bill
  from public.transactions
  where id = p_transaction_id
  for update;

  if not found or not public.is_company_member(v_bill.company_id) then
    raise exception 'Bill not found';
  end if;

  if not public.can_manage_company(v_bill.company_id) then
    raise exception 'Not authorized';
  end if;

  if p_request_id is null then
    raise exception 'Invalid settlement request';
  end if;

  select transaction_id into v_payment_id
  from public.transaction_settlements
  where request_id = p_request_id and company_id = v_bill.company_id;

  if found then
    return v_payment_id;
  end if;

  if v_bill.status <> 'pending' or v_bill.updated_at is distinct from p_expected_updated_at then
    raise exception 'Bill changed';
  end if;

  if v_bill.credit_card_id is not null then
    raise exception 'Card purchases are paid with their statement';
  end if;

  if p_amount is null or p_amount <= 0 or p_amount <> round(p_amount, 2) then
    raise exception 'Invalid settlement amount';
  end if;

  if p_paid_at is null
    or p_paid_at < timestamptz '1900-01-01 00:00:00+00'
    or (p_paid_at at time zone 'UTC')::date > (now() at time zone 'UTC')::date + 1 then
    raise exception 'Invalid settlement date';
  end if;

  if not exists (
    select 1
    from public.financial_accounts a
    where a.id = p_account_id
      and a.company_id = v_bill.company_id
      and (a.active or a.id = v_bill.account_id)
  ) then
    raise exception 'Invalid account';
  end if;

  if coalesce(p_keep_rest_open, false) then
    if p_amount >= v_bill.amount then
      raise exception 'Invalid settlement amount';
    end if;

    -- What makes the bill unique (its recurrence, its place in the installments) stays with it.
    insert into public.transactions (
      company_id, type, description, amount, status, due_date, paid_at,
      account_id, category_id, cost_center_id, partner_id, created_by
    ) values (
      v_bill.company_id,
      v_bill.type,
      v_bill.description || case when v_bill.type = 'income' then ' (recebimento parcial)' else ' (pagamento parcial)' end,
      p_amount, 'paid', v_bill.due_date, p_paid_at,
      p_account_id, v_bill.category_id, v_bill.cost_center_id, v_bill.partner_id, auth.uid()
    )
    returning id into v_payment_id;

    insert into public.transaction_tag_links (company_id, transaction_id, tag_id)
    select company_id, v_payment_id, tag_id
    from public.transaction_tag_links
    where transaction_id = v_bill.id;

    insert into public.transaction_settlements (
      transaction_id, company_id, bill_id, is_part, settled_amount, request_id, created_by
    ) values (
      v_payment_id, v_bill.company_id, v_bill.id, true, p_amount, p_request_id, auth.uid()
    );

    update public.transactions
    set amount = amount - p_amount,
        updated_at = clock_timestamp()
    where id = v_bill.id;

    return v_payment_id;
  end if;

  insert into public.transaction_settlements (
    transaction_id, company_id, bill_id, is_part, settled_amount, request_id, created_by
  ) values (
    v_bill.id, v_bill.company_id, null, false, v_bill.amount, p_request_id, auth.uid()
  );

  update public.transactions
  set status = 'paid',
      amount = p_amount,
      paid_at = p_paid_at,
      account_id = p_account_id,
      updated_at = clock_timestamp()
  where id = v_bill.id;

  return v_bill.id;
end;
$$;

revoke all on function public.settle_transaction(uuid, timestamptz, uuid, timestamptz, uuid, numeric, boolean) from public, anon;
grant execute on function public.settle_transaction(uuid, timestamptz, uuid, timestamptz, uuid, numeric, boolean) to authenticated;

-- A paid entry that is open again is worth what it was before the interest or the discount, unless another amount comes
-- with the change. A part becomes a bill of its own.
create or replace function public.reopen_settled_transaction()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settlement public.transaction_settlements%rowtype;
begin
  delete from public.transaction_settlements
  where transaction_id = new.id
  returning * into v_settlement;

  if found then
    if v_settlement.is_part then
      if new.description = old.description then
        new.description := regexp_replace(new.description, ' \((pagamento|recebimento) parcial\)$', '');
      end if;
    elsif new.amount = old.amount then
      new.amount := v_settlement.settled_amount;
    end if;
  end if;

  return new;
end;
$$;

drop trigger if exists reopen_settled_transaction_trigger on public.transactions;
create trigger reopen_settled_transaction_trigger
  before update of status on public.transactions
  for each row
  when (old.status = 'paid' and new.status = 'pending')
  execute procedure public.reopen_settled_transaction();

-- A part that is deleted goes back to its bill, while that is still open.
create or replace function public.return_deleted_part()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if old.bill_id is not null and not exists (
    select 1 from public.transactions where id = old.transaction_id
  ) then
    update public.transactions
    set amount = amount + old.settled_amount,
        updated_at = clock_timestamp()
    where id = old.bill_id and status = 'pending';
  end if;

  return null;
end;
$$;

drop trigger if exists return_deleted_part_trigger on public.transaction_settlements;
create trigger return_deleted_part_trigger
  after delete on public.transaction_settlements
  for each row execute procedure public.return_deleted_part();

revoke all on function public.reopen_settled_transaction() from public, anon, authenticated;
revoke all on function public.return_deleted_part() from public, anon, authenticated;

-- Undoes a part inside its bill. The bill is locked: settled at the same moment on another computer, it could not take
-- the amount back, and the answer is false with nothing done.
create or replace function public.return_part_to_bill(p_transaction_id uuid, p_expected_updated_at timestamptz)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_settlement public.transaction_settlements%rowtype;
begin
  select * into v_settlement
  from public.transaction_settlements
  where transaction_id = p_transaction_id and is_part;

  if not found or not public.is_company_member(v_settlement.company_id) then
    return false;
  end if;

  if not public.can_manage_company(v_settlement.company_id) then
    raise exception 'Not authorized';
  end if;

  perform 1
  from public.transactions
  where id = v_settlement.bill_id and status = 'pending'
  for update;

  if not found then
    return false;
  end if;

  delete from public.transactions
  where id = p_transaction_id
    and status = 'paid'
    and updated_at = p_expected_updated_at;
  return found;
end;
$$;

revoke all on function public.return_part_to_bill(uuid, timestamptz) from public, anon;
grant execute on function public.return_part_to_bill(uuid, timestamptz) to authenticated;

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

revoke all on function public.get_monthly_close_preview(uuid, date) from public;
grant execute on function public.get_monthly_close_preview(uuid, date) to authenticated;

select 'Pronto: baixa com data, valor parcial, juros e desconto ativada.' as resultado;
