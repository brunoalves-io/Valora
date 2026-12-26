-- Valora - Recurrences and monthly closing
-- Apply after 20261105205958_monthly_financial_closing.sql.
--
-- 1. A refused recurrence no longer stops the others of the company: it is skipped and becomes an alert.
-- 2. The DRE of the monthly closing counts every expense, as Reports does.
-- 3. A month whose expenses are thousands of times its income can be closed.
-- 4. Months already closed with the old DRE get the expenses it left out.
--
-- Can be run again. The last result must say "Pronto".

create or replace function public.materialize_recurring_transactions(
  p_company_id uuid,
  p_through_date date
)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_rule public.recurring_rules%rowtype;
  v_due date;
  v_generated integer := 0;
  v_rule_generated integer;
  v_partner text;
  v_category text;
  v_alert_key text;
  v_stopped text[] := '{}';
begin
  if not public.can_manage_company(p_company_id) then
    raise exception 'Not authorized';
  end if;

  for v_rule in
    select *
    from public.recurring_rules
    where company_id = p_company_id
      and active = true
      and next_due_date <= p_through_date
    order by next_due_date, id
    for update
  loop
    v_due := v_rule.next_due_date;
    v_rule_generated := 0;

    -- Each recurrence is all or nothing: a refused one keeps its date, and the others go on.
    begin
      -- A year typed as 26 would create some 24,000 entries, or time out and stop every recurrence again.
      if v_due < date '2000-01-01' then
        raise exception 'Recurring rule starts too far in the past';
      end if;

      while v_due <= p_through_date
        and (v_rule.end_date is null or v_due <= v_rule.end_date)
      loop
        insert into public.transactions (
          company_id,
          type,
          description,
          amount,
          status,
          due_date,
          account_id,
          category_id,
          cost_center_id,
          partner_id,
          recurring_rule_id,
          recurrence_date
        )
        values (
          v_rule.company_id,
          v_rule.type,
          v_rule.description,
          v_rule.amount,
          'pending',
          v_due,
          v_rule.account_id,
          v_rule.category_id,
          v_rule.cost_center_id,
          v_rule.partner_id,
          v_rule.id,
          v_due
        )
        on conflict (recurring_rule_id, recurrence_date)
          where recurring_rule_id is not null and recurrence_date is not null
        do nothing;

        if found then
          v_rule_generated := v_rule_generated + 1;
        end if;

        v_due := public.advance_recurring_due_date(
          v_due,
          v_rule.start_date,
          v_rule.frequency,
          v_rule.interval_count
        );
      end loop;

      update public.recurring_rules
      set next_due_date = v_due,
          active = case
            when end_date is not null and v_due > end_date then false
            else active
          end,
          updated_at = now()
      where id = v_rule.id;

      v_generated := v_generated + v_rule_generated;
    exception
      -- Only what the recurrence itself causes. A timeout or a deadlock still undoes the call, and the next one redoes it.
      when raise_exception or integrity_constraint_violation or data_exception then
        raise warning 'Recurring rule % skipped: %', v_rule.id, sqlerrm;

        select p.name
          into v_partner
        from public.business_partners p
        where p.id = v_rule.partner_id
          and p.kind <> 'both'
          and p.kind <> case v_rule.type when 'income' then 'customer' else 'supplier' end;

        select c.name
          into v_category
        from public.categories c
        where c.id = v_rule.category_id
          and c.type not in (v_rule.type, 'both');

        -- With the date in the key, an alert dismissed today does not hide the next stop.
        v_alert_key := 'recurrence_stopped:' || v_rule.id::text || ':' || v_rule.next_due_date::text;
        v_stopped := v_stopped || v_alert_key;

        insert into public.alerts (
          company_id, kind, severity, alert_key, title, message,
          source_type, source_id, target_page, reference_date, amount, active
        )
        values (
          p_company_id,
          'recurrence_stopped',
          -- Inside the 30 days that the home screen projects, its balance is already wrong.
          case when v_rule.next_due_date <= current_date + 30 then 'critical' else 'warning' end,
          v_alert_key,
          format('A recorrência “%s” não está gerando lançamentos', v_rule.description),
          format('Faltam os lançamentos a partir de %s', to_char(v_rule.next_due_date, 'DD/MM/YYYY'))
            || case
              when v_partner is not null and v_rule.type = 'expense' then format(
                ', porque “%s” consta só como cliente. Em Clientes, mude a relação para “Cliente e fornecedor”.',
                v_partner
              )
              when v_partner is not null then format(
                ', porque “%s” consta só como fornecedor. Em Fornecedores, mude a relação para “Cliente e fornecedor”.',
                v_partner
              )
              when v_category is not null then format(
                ', porque a categoria “%s” não aceita %s. Em Recorrências, escolha outra categoria.',
                v_category,
                case v_rule.type when 'income' then 'receitas' else 'despesas' end
              )
              else '. Em Recorrências, confira a data de início e os outros dados.'
            end,
          'recurring_rule',
          v_rule.id,
          case
            when v_partner is null then 'recurrences'
            when v_rule.type = 'expense' then 'customers'
            else 'suppliers'
          end,
          v_rule.next_due_date,
          v_rule.amount,
          true
        )
        on conflict (company_id, alert_key) do update
        set severity = excluded.severity,
            title = excluded.title,
            message = excluded.message,
            target_page = excluded.target_page,
            amount = excluded.amount,
            active = true,
            updated_at = now();
    end;
  end loop;

  -- Repaired, paused or deleted since the last call. One dated after this window was not looked at.
  update public.alerts
  set active = false,
      updated_at = now()
  where company_id = p_company_id
    and kind = 'recurrence_stopped'
    and active = true
    and reference_date <= p_through_date
    and alert_key <> all (v_stopped);

  return v_generated;
end;
$$;

revoke all on function public.materialize_recurring_transactions(uuid, date) from public;
grant execute on function public.materialize_recurring_transactions(uuid, date) to authenticated;

-- The same function as before, except for one line: an expense goes to operating expenses unless its group says
-- otherwise. In a category of both types whose group is an income one, it was left out of the DRE.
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
    coalesce(sum(t.amount) filter (where t.type = 'income'), 0),
    coalesce(sum(t.amount) filter (where t.type = 'expense'), 0)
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
        coalesce(sum(t.amount) filter (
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

-- An income of cents against expenses of thousands did not fit, and the month could not be closed.
alter table public.monthly_financial_closings
  alter column margin type numeric(20,6);

-- In a closed month, what the DRE left out is the difference between its result and the result of the month.
-- As when a closing is updated, the revision goes up and the summary written by the AI, which quotes the old figures,
-- goes away.
with wrong as (
  select
    c.id,
    c.snapshot -> 'dre' as dre,
    (c.snapshot -> 'dre' ->> 'net_result')::numeric - (c.snapshot ->> 'result')::numeric as missing
  from public.monthly_financial_closings c
),
repaired as (
  update public.monthly_financial_closings c
  set snapshot = jsonb_set(c.snapshot, '{dre}', w.dre || jsonb_build_object(
        'operating_expenses', (w.dre ->> 'operating_expenses')::numeric + w.missing,
        'operating_result', (w.dre ->> 'operating_result')::numeric - w.missing,
        'net_result', (w.dre ->> 'net_result')::numeric - w.missing,
        'operating_margin', case
          when (w.dre ->> 'net_revenue')::numeric > 0
            then ((w.dre ->> 'operating_result')::numeric - w.missing) / (w.dre ->> 'net_revenue')::numeric
          else 0
        end,
        'net_margin', case
          when (w.dre ->> 'revenue')::numeric > 0
            then ((w.dre ->> 'net_result')::numeric - w.missing) / (w.dre ->> 'revenue')::numeric
          else 0
        end
      )),
      ai_summary = null,
      revision = c.revision + 1,
      updated_at = now()
  from wrong w
  where w.id = c.id
    and w.missing > 0
    and w.missing = (c.snapshot ->> 'expense')::numeric
      - (w.dre ->> 'taxes')::numeric
      - (w.dre ->> 'costs')::numeric
      - (w.dre ->> 'operating_expenses')::numeric
      - (w.dre ->> 'other_expenses')::numeric
  returning c.id
)
select
  'Pronto: recorrências e fechamento mensal atualizados.' as resultado,
  count(*) as meses_fechados_corrigidos
from repaired;
