-- Valora - The amount of a part of a bill does not change
-- Apply after 20261229120000_bill_settlements.sql.
--
-- What was paid of a bill and what is left of it add up to what it was worth. With another amount in the part, they would
-- not. The app already refuses it, but its version 1.0.58, which does not know the parts, takes it.
-- No entry that already exists is changed. Can be run again. The last result must say "Pronto".

create or replace function public.keep_part_amount()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if exists (
    select 1 from public.transaction_settlements where transaction_id = new.id and is_part
  ) then
    raise exception 'Amount of a part cannot change';
  end if;

  return new;
end;
$$;

revoke all on function public.keep_part_amount() from public, anon, authenticated;

drop trigger if exists keep_part_amount_trigger on public.transactions;
create trigger keep_part_amount_trigger
  before update of amount on public.transactions
  for each row
  when (old.status = 'paid' and new.status = 'paid' and new.amount is distinct from old.amount)
  execute procedure public.keep_part_amount();

select 'Pronto: o valor de uma parte paga não muda.' as resultado;
