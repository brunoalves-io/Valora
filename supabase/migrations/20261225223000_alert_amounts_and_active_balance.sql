-- Valora - Amounts in the alerts and the balance of the active accounts
-- Apply after 20261225213000_cash_projection_alert.sql, whose text of refresh_company_alerts is repeated here: applied
-- again after this one, that file would bring back the old format of the card statement.
-- 20261224223000_recurrences_and_monthly_closing.sql can be applied before or after this one.
--
-- 1. The alerts of card statements, budgets and goals write R$ 3.027,00, and no longer R$ 3,027.00.
-- 2. The cash goal and the balance that Valora IA receives count what was paid only in an active account, as Início and
--    Relatórios do. What was paid in an inactive account, or without one, no longer enters.
--
-- Nothing else changes in the four functions. Can be run again. The last result must say "Pronto".

create or replace function public.refresh_company_alerts(p_company_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rule public.automation_rules%rowtype;
  v_current_balance numeric(14,2);
  v_lowest_balance numeric(14,2);
  v_lowest_day date;
  v_first_day date;
  v_limit numeric(14,2);
  v_severity text;
  v_state text;
  v_alert_key text;
  -- As the screens write it, whatever the language of the server: −R$ 4.000,00.
  v_money constant text := 'FMMI"R$ "999,999,999,990.00';
  v_active_count integer;
begin
  if not public.is_company_member(p_company_id) then
    raise exception 'Not authorized';
  end if;

  perform public.ensure_default_automation_rules(p_company_id);

  update public.alerts
  set active = false,
      updated_at = now()
  where company_id = p_company_id
    and kind in (
      'expense_due',
      'income_due',
      'expense_overdue',
      'income_overdue',
      'card_statement_due',
      'cash_projection'
    );

  select *
    into v_rule
  from public.automation_rules
  where company_id = p_company_id
    and kind = 'expense_due';

  if v_rule.enabled then
    insert into public.alerts (
      company_id, kind, severity, alert_key, title, message,
      source_type, source_id, target_page, reference_date, amount, active
    )
    select
      p_company_id,
      'expense_due',
      'warning',
      'expense_due:' || t.id::text,
      'Conta a pagar próxima do vencimento',
      format('%s vence em %s.', t.description, to_char(t.due_date, 'DD/MM/YYYY')),
      'transaction',
      t.id,
      'payables',
      t.due_date,
      t.amount,
      true
    from public.transactions t
    where t.company_id = p_company_id
      and t.type = 'expense'
      and t.status = 'pending'
      and t.credit_card_id is null
      and t.due_date between current_date and current_date + v_rule.days_before
    on conflict (company_id, alert_key) do update
    set severity = excluded.severity,
        title = excluded.title,
        message = excluded.message,
        reference_date = excluded.reference_date,
        amount = excluded.amount,
        active = true,
        updated_at = now();
  end if;

  select *
    into v_rule
  from public.automation_rules
  where company_id = p_company_id
    and kind = 'income_due';

  if v_rule.enabled then
    insert into public.alerts (
      company_id, kind, severity, alert_key, title, message,
      source_type, source_id, target_page, reference_date, amount, active
    )
    select
      p_company_id,
      'income_due',
      'info',
      'income_due:' || t.id::text,
      'Conta a receber próxima do vencimento',
      format('%s vence em %s.', t.description, to_char(t.due_date, 'DD/MM/YYYY')),
      'transaction',
      t.id,
      'receivables',
      t.due_date,
      t.amount,
      true
    from public.transactions t
    where t.company_id = p_company_id
      and t.type = 'income'
      and t.status = 'pending'
      and t.due_date between current_date and current_date + v_rule.days_before
    on conflict (company_id, alert_key) do update
    set severity = excluded.severity,
        title = excluded.title,
        message = excluded.message,
        reference_date = excluded.reference_date,
        amount = excluded.amount,
        active = true,
        updated_at = now();
  end if;

  select *
    into v_rule
  from public.automation_rules
  where company_id = p_company_id
    and kind = 'expense_overdue';

  if v_rule.enabled then
    insert into public.alerts (
      company_id, kind, severity, alert_key, title, message,
      source_type, source_id, target_page, reference_date, amount, active
    )
    select
      p_company_id,
      'expense_overdue',
      'critical',
      'expense_overdue:' || t.id::text,
      'Conta a pagar em atraso',
      format('%s venceu em %s.', t.description, to_char(t.due_date, 'DD/MM/YYYY')),
      'transaction',
      t.id,
      'payables',
      t.due_date,
      t.amount,
      true
    from public.transactions t
    where t.company_id = p_company_id
      and t.type = 'expense'
      and t.status = 'pending'
      and t.credit_card_id is null
      and t.due_date < current_date
    on conflict (company_id, alert_key) do update
    set severity = excluded.severity,
        title = excluded.title,
        message = excluded.message,
        reference_date = excluded.reference_date,
        amount = excluded.amount,
        active = true,
        updated_at = now();
  end if;

  select *
    into v_rule
  from public.automation_rules
  where company_id = p_company_id
    and kind = 'income_overdue';

  if v_rule.enabled then
    insert into public.alerts (
      company_id, kind, severity, alert_key, title, message,
      source_type, source_id, target_page, reference_date, amount, active
    )
    select
      p_company_id,
      'income_overdue',
      'critical',
      'income_overdue:' || t.id::text,
      'Conta a receber em atraso',
      format('%s venceu em %s.', t.description, to_char(t.due_date, 'DD/MM/YYYY')),
      'transaction',
      t.id,
      'receivables',
      t.due_date,
      t.amount,
      true
    from public.transactions t
    where t.company_id = p_company_id
      and t.type = 'income'
      and t.status = 'pending'
      and t.due_date < current_date
    on conflict (company_id, alert_key) do update
    set severity = excluded.severity,
        title = excluded.title,
        message = excluded.message,
        reference_date = excluded.reference_date,
        amount = excluded.amount,
        active = true,
        updated_at = now();
  end if;

  select *
    into v_rule
  from public.automation_rules
  where company_id = p_company_id
    and kind = 'card_statement_due';

  if v_rule.enabled then
    insert into public.alerts (
      company_id, kind, severity, alert_key, title, message,
      source_type, source_id, target_page, reference_date, amount, active
    )
    select
      p_company_id,
      'card_statement_due',
      case when t.due_date < current_date then 'critical' else 'warning' end,
      'card_statement_due:' || t.credit_card_id::text || ':' || t.due_date::text,
      case
        when t.due_date < current_date then 'Fatura do cartão em atraso'
        else 'Fatura do cartão próxima do vencimento'
      end,
      format(
        '%s · %s · total de %s.',
        c.name,
        to_char(t.due_date, 'DD/MM/YYYY'),
        translate(to_char(sum(t.amount), v_money), ',.-', '.,−')
      ),
      'credit_card',
      t.credit_card_id,
      'cards',
      t.due_date,
      sum(t.amount),
      true
    from public.transactions t
    join public.credit_cards c
      on c.id = t.credit_card_id
     and c.company_id = p_company_id
    where t.company_id = p_company_id
      and t.status = 'pending'
      and t.credit_card_id is not null
      and t.due_date <= current_date + v_rule.days_before
    group by t.credit_card_id, t.due_date, c.name
    on conflict (company_id, alert_key) do update
    set severity = excluded.severity,
        title = excluded.title,
        message = excluded.message,
        reference_date = excluded.reference_date,
        amount = excluded.amount,
        active = true,
        updated_at = now();
  end if;

  select *
    into v_rule
  from public.automation_rules
  where company_id = p_company_id
    and kind = 'cash_projection';

  if v_rule.enabled then
    -- Today's balance, as Início and Relatórios show it: what was paid counts only in an active account.
    select
      coalesce((
        select sum(a.opening_balance)
        from public.financial_accounts a
        where a.company_id = p_company_id
          and a.active = true
      ), 0)
      +
      coalesce((
        select sum(
          case when t.type = 'income' then t.amount else -t.amount end
        )
        from public.transactions t
        join public.financial_accounts a
          on a.id = t.account_id
         and a.active = true
        where t.company_id = p_company_id
          and t.status = 'paid'
      ), 0)
    into v_current_balance;

    -- Day by day, by the same rule as Início (src/lib/cashProjection.ts): what is overdue enters today, and a pending
    -- entry still without an account counts. Today's balance can be the lowest one.
    with moves as (
      select
        greatest(t.due_date, current_date) as day,
        sum(case when t.type = 'income' then t.amount else -t.amount end) as net
      from public.transactions t
      left join public.financial_accounts a
        on a.id = t.account_id
      where t.company_id = p_company_id
        and t.status = 'pending'
        and t.due_date <= current_date + v_rule.horizon_days
        and (t.account_id is null or a.active = true)
      group by 1
    ),
    balances as (
      select current_date as day, v_current_balance as balance
      union all
      select m.day, v_current_balance + sum(m.net) over (order by m.day)
      from moves m
    )
    select
      min(b.balance),
      (array_agg(b.day order by b.balance, b.day))[1],
      -- The day it goes below zero or, if it never does, below the limit.
      coalesce(
        min(b.day) filter (where b.balance < 0),
        min(b.day) filter (where b.balance < v_rule.threshold)
      )
    into v_lowest_balance, v_lowest_day, v_first_day
    from balances b;

    if v_lowest_balance < v_rule.threshold then
      if v_lowest_balance < 0 then
        v_severity := 'critical';
        v_limit := 0;
        v_state := 'negativo';
      else
        v_severity := 'warning';
        v_limit := v_rule.threshold;
        v_state := 'abaixo do limite de ' || translate(to_char(v_limit, v_money), ',.-', '.,−');
      end if;

      -- A dismissed alert stays so while its key is the same. It comes back when the first day below changes, when
      -- that day arrives, or on another severity. From then on it is one alert, and not a new one each day.
      v_alert_key := format(
        'cash_projection:%s:%s:%s',
        v_rule.horizon_days,
        v_severity,
        case when v_first_day = current_date then 'today' else v_first_day::text end
      );

      insert into public.alerts (
        company_id, kind, severity, alert_key, title, message,
        source_type, source_id, target_page, reference_date, amount, active
      )
      values (
        p_company_id,
        'cash_projection',
        v_severity,
        v_alert_key,
        'Projeção de caixa abaixo do limite',
        format(
          case
            when v_lowest_balance = v_current_balance then 'O caixa já está %1$s: %3$s em %4$s.'
            when v_current_balance < v_limit then 'O caixa já está %1$s e chega a %3$s em %4$s.'
            when v_lowest_day = v_first_day then 'O caixa fica %1$s em %2$s: %3$s.'
            else 'O caixa fica %1$s em %2$s e chega a %3$s em %4$s.'
          end,
          v_state,
          to_char(v_first_day, 'DD/MM/YYYY'),
          translate(to_char(v_lowest_balance, v_money), ',.-', '.,−'),
          to_char(v_lowest_day, 'DD/MM/YYYY')
        ),
        'cash_projection',
        null,
        'reports',
        v_lowest_day,
        v_lowest_balance,
        true
      )
      on conflict (company_id, alert_key) do update
      set severity = excluded.severity,
          title = excluded.title,
          message = excluded.message,
          reference_date = excluded.reference_date,
          amount = excluded.amount,
          active = true,
          updated_at = now();
    end if;
  end if;

  -- Only the alert that holds now is kept. One that no longer does goes away with its dismissals, so that the next
  -- fall is announced, even on the same day as before.
  delete from public.alerts
  where company_id = p_company_id
    and kind = 'cash_projection'
    and alert_key is distinct from v_alert_key;

  select count(*)
    into v_active_count
  from public.alerts
  where company_id = p_company_id
    and active = true;

  return v_active_count;
end;
$$;

revoke all on function public.refresh_company_alerts(uuid) from public;
grant execute on function public.refresh_company_alerts(uuid) to authenticated;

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
          where t.company_id = g.company_id and t.type = 'income' and t.status = 'paid'
            and t.paid_at::date between v_month and v_month_end
        ), 0)
        when 'expense' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.type = 'expense' and t.status = 'paid'
            and t.paid_at::date between v_month and v_month_end
        ), 0)
        else v_cash_balance
      end as current_value,
      case g.kind
        when 'revenue' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.type = 'income'
            and (
              (t.status = 'paid' and t.paid_at::date between v_month and v_month_end)
              or (t.status = 'pending' and t.due_date between v_month and v_month_end)
            )
        ), 0)
        when 'expense' then coalesce((
          select sum(t.amount) from public.transactions t
          where t.company_id = g.company_id and t.type = 'expense'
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

revoke all on function public.refresh_financial_planning_alerts(uuid) from public;
grant execute on function public.refresh_financial_planning_alerts(uuid) to authenticated;

-- It stays security invoker, as 20261105203218_financial_planning_security_indexes.sql left it.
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
                and t.type = 'income'
                and t.status = 'paid'
                and t.paid_at::date between v_month and v_month_end
            ), 0)
            when 'expense' then coalesce((
              select sum(t.amount)
              from public.transactions t
              where t.company_id = g.company_id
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

revoke all on function public.get_financial_planning_context(uuid) from public;
grant execute on function public.get_financial_planning_context(uuid) to authenticated;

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
    and t.status = 'paid'
    and t.paid_at::date >= date_trunc('month', current_date)::date
    and t.paid_at::date < (date_trunc('month', current_date) + interval '1 month')::date;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_pending_income, v_pending_expense
  from public.transactions t
  where t.company_id = p_company_id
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
    and t.status = 'pending'
    and t.due_date < current_date;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_next7_income, v_next7_expense
  from public.transactions t
  where t.company_id = p_company_id
    and t.status = 'pending'
    and t.due_date between current_date and current_date + 7;

  select
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
    into v_next30_income, v_next30_expense
  from public.transactions t
  where t.company_id = p_company_id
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

revoke all on function public.get_ai_financial_context(uuid) from public;
grant execute on function public.get_ai_financial_context(uuid) to authenticated;

select 'Pronto: valores dos alertas e saldo das contas ativas atualizados.' as resultado;
