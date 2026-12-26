-- Valora - Cash projection alert, day by day
-- Apply after 20260920_007_automations_alerts.sql. The other pending file, of recurrences and monthly closing, can be
-- applied before or after this one.
--
-- 1. The alert looks for the lowest balance of the period, and no longer only at the balance of its last day.
-- 2. It starts from the same balance as Início and Relatórios: what was paid counts only in an active account.
-- 3. A dismissed alert comes back when it has something else to say, and no longer never.
--
-- Only the cash projection part of the function changes. Can be run again. The last result must say "Pronto".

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
        '%s · %s · total de R$ %s.',
        c.name,
        to_char(t.due_date, 'DD/MM/YYYY'),
        trim(to_char(sum(t.amount), 'FM999G999G990D00'))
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

select 'Pronto: alerta de projeção de caixa atualizado.' as resultado;
