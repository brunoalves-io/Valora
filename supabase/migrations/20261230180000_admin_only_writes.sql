-- Valora - What only the leader and the administrators change is refused by the database too
-- Apply after 20261230120000_transfers.sql.
--
-- The screens already keep these for them, but the database took them from a member as well:
--   * the bank connections, their accounts and movements;
--   * the categorization rules, the automation of the reconciliation and what it reconciles by itself;
--   * the tags and attachments of the entries, whose files the storage already refused;
--   * what the AI prepares and creates. A member can still cancel a proposal of theirs.
-- Everyone in the company goes on reading them. No record is changed. Any version of the app works with this file.
-- Can be run again. The last result must say "Pronto".

do $$
declare
  v_table text;
  v_policy text;
  v_author text;
  v_tables constant text[] := array[
    'bank_connections', 'bank_connection_accounts', 'bank_connection_transactions', 'bank_sync_runs',
    'bank_categorization_rules', 'bank_reconciliation_settings',
    'transaction_tags', 'transaction_tag_links', 'transaction_attachments'
  ];
begin
  foreach v_table in array v_tables loop
    -- One that stayed would go on letting a member in: it is enough that one of them does.
    for v_policy in
      select policyname from pg_policies
      where schemaname = 'public' and tablename = v_table and cmd <> 'SELECT'
    loop
      execute format('drop policy %I on public.%I', v_policy, v_table);
    end loop;

    -- As before, nobody signs for someone else.
    v_author := case v_table
      when 'bank_categorization_rules' then ' and (created_by is null or created_by = (select auth.uid()))'
      when 'bank_reconciliation_settings' then ' and (updated_by is null or updated_by = (select auth.uid()))'
      else ''
    end;

    execute format(
      'create policy "admins can insert" on public.%I for insert to authenticated
         with check (public.can_admin_company(company_id)%s)',
      v_table, v_author
    );
    execute format(
      'create policy "admins can update" on public.%I for update to authenticated
         using (public.can_admin_company(company_id)) with check (public.can_admin_company(company_id)%s)',
      v_table, case when v_table = 'bank_reconciliation_settings' then v_author else '' end
    );
    -- The settings are never deleted: the app has no way to, nor permission.
    if v_table <> 'bank_reconciliation_settings' then
      execute format(
        'create policy "admins can delete" on public.%I for delete to authenticated
           using (public.can_admin_company(company_id))',
        v_table
      );
    end if;
  end loop;
end;
$$;

-- The functions act with the power of the database, over the policies: each one asks who is calling. Only that question
-- changes, in the function as it is now.
do $$
declare
  v_function regprocedure;
  v_source text;
begin
  foreach v_function in array array[
    'public.get_ai_transaction_context(uuid)',
    'public.propose_ai_action(uuid, uuid, text, jsonb, text, text)',
    'public.execute_ai_action(uuid)',
    'public.create_transaction_with_tags(uuid, text, text, numeric, date, text, uuid, uuid, uuid, uuid, uuid[])'
  ]::regprocedure[] loop
    v_source := replace(
      pg_get_functiondef(v_function), 'public.can_manage_company(', 'public.can_admin_company('
    );
    if position('not public.can_admin_company(' in v_source) = 0 then
      raise exception '% does not ask who is calling as expected. Nothing was changed.', v_function;
    end if;
    execute v_source;
  end loop;
end;
$$;

create or replace function public.check_automatic_reconciliation()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not public.can_admin_company(new.company_id) then
    raise exception 'Not authorized';
  end if;

  return new;
end;
$$;

revoke all on function public.check_automatic_reconciliation() from public, anon, authenticated;

drop trigger if exists check_automatic_reconciliation_trigger on public.bank_reconciliations;
create trigger check_automatic_reconciliation_trigger
  before insert or update on public.bank_reconciliations
  for each row
  when (new.reconciliation_mode = 'automatic')
  execute procedure public.check_automatic_reconciliation();

select 'Pronto: só líder e administradores mudam conexões, regras, tags, anexos e a criação por IA.' as resultado;
