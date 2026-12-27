-- Finance app, stage 1: what the user configures (categories, accounts, budgets,
-- the dollar rate) and the only ways to change it.
-- The database is shared with another app: everything here is prefixed fin_ and
-- relies only on auth.users and auth.uid().

-- ---------------------------------------------------------------------------
-- Tables
--
-- numeric accepts 'NaN', which sorts above every number: each check of an amount
-- names it.
-- ---------------------------------------------------------------------------

create table public.fin_categories (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and name ~ '[^[:space:]]'),
  icon text not null check (char_length(icon) between 1 and 40),
  role text check (role = 'debts'),
  position int not null check (position > 0),
  archived_at timestamptz,
  unique (id, user_id),
  check (role is null or archived_at is null)
);
create unique index on public.fin_categories (user_id, role) where role is not null;
create unique index on public.fin_categories (user_id, lower(btrim(name))) where archived_at is null;

create table public.fin_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null check (char_length(name) between 1 and 40 and name ~ '[^[:space:]]'),
  bank text not null default '' check (char_length(bank) <= 40),
  kind text not null check (kind in ('credit', 'debit', 'savings', 'wallet', 'cash')),
  has_usd_line boolean not null default false,
  limit_dop numeric(14,2) check (limit_dop >= 0 and limit_dop <> 'NaN'),
  limit_usd numeric(14,2) check (limit_usd >= 0 and limit_usd <> 'NaN'),
  closing_day int check (closing_day between 1 and 31),
  payment_day int check (payment_day between 1 and 31),
  note text not null default '' check (char_length(note) <= 500),
  archived_at timestamptz,
  unique (id, user_id),
  check (kind = 'credit' or (not has_usd_line and limit_dop is null and limit_usd is null
                             and closing_day is null and payment_day is null)),
  check (has_usd_line or limit_usd is null)
);

create table public.fin_account_endings (
  user_id uuid not null,
  account_id uuid not null,
  ending text not null check (ending ~ '^[0-9]{4}$'),
  primary key (account_id, ending),
  foreign key (account_id, user_id) references public.fin_accounts (id, user_id) on delete cascade
);

-- What the user wrote. Credit cards: positive is debt. Other accounts: positive is money available.
create table public.fin_balances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  account_id uuid not null,
  currency text not null check (currency in ('DOP', 'USD')),
  amount numeric(14,2) not null check (amount <> 'NaN'),
  noted_at timestamptz not null,
  foreign key (account_id, user_id) references public.fin_accounts (id, user_id) on delete cascade
);

create table public.fin_rates (
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  usd_rate numeric(10,4) not null check (usd_rate > 0 and usd_rate <> 'NaN'),
  primary key (user_id, month)
);

create table public.fin_budgets (
  user_id uuid not null,
  category_id uuid not null,
  month date not null check (extract(day from month) = 1),
  amount numeric(14,2) not null check (amount >= 0 and amount <> 'NaN'),
  primary key (category_id, month),
  foreign key (category_id, user_id) references public.fin_categories (id, user_id) on delete cascade
);

-- ---------------------------------------------------------------------------
-- Helpers (the client cannot call them)
--
-- Security invoker: they only run inside a security definer function, as the
-- owner, where RLS does not apply. Hence the explicit user in every read.
-- ---------------------------------------------------------------------------

-- The clock of the functions below, apart so that tests can replace it.
create function public.fin_now()
returns timestamptz
language sql stable
set search_path = ''
as $$
  select now()
$$;

create function public.fin_month(p_at timestamptz)
returns date
language sql stable
set search_path = ''
as $$
  select date_trunc('month', p_at at time zone 'America/Santo_Domingo')::date
$$;

-- The caller, once no other change of the same account is running: what a
-- function checks stays true until it has written.
create function public.fin_lock()
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_found';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fin:' || v_user::text, 0));
  return v_user;
end
$$;

-- No other active account of this bank may have one of these endings.
create function public.fin_require_free_endings(p_user uuid, p_account uuid, p_bank text, p_endings text[])
returns void
language plpgsql
set search_path = ''
as $$
begin
  if exists (
    select 1
      from public.fin_accounts a
      join public.fin_account_endings e on e.account_id = a.id
     where a.user_id = p_user
       and a.id is distinct from p_account
       and a.archived_at is null
       and lower(btrim(a.bank)) = lower(btrim(p_bank))
       and e.ending = any (p_endings)
  ) then
    raise exception 'ending_taken';
  end if;
end
$$;

-- The rate of the latest month up to this one; before the first, the first one.
create function public.fin_rate_for(p_user uuid, p_month date)
returns numeric
language sql stable
set search_path = ''
as $$
  select coalesce(
    (select r.usd_rate from public.fin_rates r
      where r.user_id = p_user and r.month <= p_month order by r.month desc limit 1),
    (select r.usd_rate from public.fin_rates r
      where r.user_id = p_user order by r.month limit 1))
$$;

create function public.fin_budget_for(p_category uuid, p_month date)
returns numeric
language sql stable
set search_path = ''
as $$
  select coalesce(
    (select b.amount from public.fin_budgets b
      where b.category_id = p_category and b.month <= p_month order by b.month desc limit 1),
    0)
$$;

-- ---------------------------------------------------------------------------
-- Functions
--
-- The functions refuse 'NaN' before the tables would, with an error of their own.
-- ---------------------------------------------------------------------------

create function public.fin_start()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
begin
  if exists (select 1 from public.fin_categories c where c.user_id = v_user) then
    return;
  end if;
  insert into public.fin_categories (user_id, name, icon, role, position)
  values
    (v_user, 'Comida', 'cubiertos', null, 1),
    (v_user, 'Hogar', 'casa', null, 2),
    (v_user, 'Transporte', 'maletin', null, 3),
    (v_user, 'Suscripciones', 'calendario', null, 4),
    (v_user, 'Ocio', 'entrada', null, 5),
    (v_user, 'Compras', 'caja', null, 6),
    (v_user, 'Vida social', 'personas', null, 7),
    (v_user, 'Comisiones', 'banco', null, 8),
    (v_user, 'Deudas', 'recibo', 'debts', 9);
end
$$;

create function public.fin_save_category(p_id uuid, p_name text, p_icon text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_id uuid;
begin
  if p_id is null then
    insert into public.fin_categories (user_id, name, icon, position)
    select v_user, btrim(p_name), p_icon, coalesce(max(c.position), 0) + 1
      from public.fin_categories c where c.user_id = v_user
    returning id into v_id;
  else
    update public.fin_categories c set name = btrim(p_name), icon = p_icon
     where c.id = p_id and c.user_id = v_user
    returning c.id into v_id;
    if v_id is null then
      raise exception 'not_found';
    end if;
  end if;
  return v_id;
end
$$;

create function public.fin_archive_category(p_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_role text;
  v_month date := public.fin_month(public.fin_now());
begin
  select c.role into v_role from public.fin_categories c where c.id = p_id and c.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
  if p_archived is null then
    raise exception 'missing_value';
  end if;
  if p_archived and v_role = 'debts' then
    raise exception 'category_required';
  end if;

  update public.fin_categories c
     set archived_at = case when p_archived then coalesce(c.archived_at, public.fin_now()) end
   where c.id = p_id;

  if p_archived then
    delete from public.fin_budgets b where b.category_id = p_id and b.month >= v_month;
    insert into public.fin_budgets (user_id, category_id, month, amount) values (v_user, p_id, v_month, 0);
  end if;
end
$$;

create function public.fin_save_account(
  p_id uuid, p_name text, p_bank text, p_kind text, p_endings text[],
  p_has_usd_line boolean, p_limit_dop numeric, p_limit_usd numeric,
  p_closing_day int, p_payment_day int, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_id uuid := p_id;
  v_kind text;
  v_archived timestamptz;
begin
  if p_id is not null then
    select a.kind, a.archived_at into v_kind, v_archived from public.fin_accounts a
     where a.id = p_id and a.user_id = v_user;
    if not found then
      raise exception 'not_found';
    end if;
    if p_kind is distinct from v_kind then
      raise exception 'kind_fixed';
    end if;
  end if;
  -- Without the list, every ending would be erased.
  if p_endings is null then
    raise exception 'missing_value';
  end if;
  if p_limit_dop = 'NaN' or p_limit_usd = 'NaN' then
    raise exception 'invalid_amount';
  end if;
  -- An archived account may share an ending; restoring it checks again.
  if v_archived is null then
    perform public.fin_require_free_endings(v_user, p_id, p_bank, p_endings);
  end if;

  if p_id is null then
    insert into public.fin_accounts (
      user_id, name, bank, kind, has_usd_line, limit_dop, limit_usd, closing_day, payment_day, note)
    values (
      v_user, btrim(p_name), btrim(p_bank), p_kind, p_has_usd_line, p_limit_dop, p_limit_usd,
      p_closing_day, p_payment_day, p_note)
    returning id into v_id;
  else
    update public.fin_accounts a set
      name = btrim(p_name), bank = btrim(p_bank), has_usd_line = p_has_usd_line,
      limit_dop = p_limit_dop, limit_usd = p_limit_usd,
      closing_day = p_closing_day, payment_day = p_payment_day, note = p_note
     where a.id = p_id;
    delete from public.fin_account_endings e where e.account_id = p_id;
  end if;

  insert into public.fin_account_endings (user_id, account_id, ending)
  select distinct v_user, v_id, t.ending from unnest(p_endings) as t (ending);
  return v_id;
end
$$;

create function public.fin_archive_account(p_id uuid, p_archived boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_bank text;
begin
  select a.bank into v_bank from public.fin_accounts a where a.id = p_id and a.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
  if p_archived is null then
    raise exception 'missing_value';
  end if;
  if not p_archived then
    perform public.fin_require_free_endings(v_user, p_id, v_bank,
      array(select e.ending from public.fin_account_endings e where e.account_id = p_id));
  end if;

  update public.fin_accounts a
     set archived_at = case when p_archived then coalesce(a.archived_at, public.fin_now()) end
   where a.id = p_id;
end
$$;

-- Adds a row: earlier balances are kept.
create function public.fin_set_balance(p_account uuid, p_currency text, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_has_usd_line boolean;
begin
  select a.has_usd_line into v_has_usd_line from public.fin_accounts a
   where a.id = p_account and a.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
  if p_currency = 'USD' and not v_has_usd_line then
    raise exception 'no_usd_line';
  end if;
  if p_amount = 'NaN' then
    raise exception 'invalid_amount';
  end if;
  insert into public.fin_balances (user_id, account_id, currency, amount, noted_at)
  values (v_user, p_account, p_currency, p_amount,
    -- Always after the earlier ones, so the last one written is the latest. greatest skips the
    -- null of the first balance.
    greatest(public.fin_now(), (
      select max(b.noted_at) + interval '1 microsecond' from public.fin_balances b
       where b.account_id = p_account and b.currency = p_currency)));
end
$$;

-- Later months lose their own budget and inherit this one.
create function public.fin_set_budget(p_category uuid, p_month date, p_amount numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_archived timestamptz;
begin
  select c.archived_at into v_archived from public.fin_categories c
   where c.id = p_category and c.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
  -- "is distinct from": the day of a null or infinite date is null.
  if extract(day from p_month) is distinct from 1 then
    raise exception 'invalid_month';
  end if;
  if p_amount = 'NaN' then
    raise exception 'invalid_amount';
  end if;
  -- While archived it takes no budget from the month it was archived in.
  if p_amount > 0 and p_month >= public.fin_month(v_archived) then
    raise exception 'category_archived';
  end if;

  delete from public.fin_budgets b where b.category_id = p_category and b.month >= p_month;
  insert into public.fin_budgets (user_id, category_id, month, amount)
  values (v_user, p_category, p_month, p_amount);

  -- Correcting the past of an archived category does not bring its budget back.
  if p_month < public.fin_month(v_archived) then
    insert into public.fin_budgets (user_id, category_id, month, amount)
    values (v_user, p_category, public.fin_month(v_archived), 0);
  end if;
end
$$;

create function public.fin_set_rate(p_month date, p_rate numeric)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_next date;
begin
  if extract(day from p_month) is distinct from 1 then
    raise exception 'invalid_month';
  end if;
  if p_rate = 'NaN' then
    raise exception 'invalid_amount';
  end if;

  -- A past month changes alone: the next one first gets the rate it had so far.
  if p_month < public.fin_month(public.fin_now()) then
    v_next := (p_month + interval '1 month')::date;
    insert into public.fin_rates (user_id, month, usd_rate)
    select v_user, v_next, public.fin_rate_for(v_user, v_next)
     where public.fin_rate_for(v_user, v_next) is not null
    on conflict (user_id, month) do nothing;
  end if;

  insert into public.fin_rates (user_id, month, usd_rate) values (v_user, p_month, p_rate)
  on conflict (user_id, month) do update set usd_rate = excluded.usd_rate;
end
$$;

-- ---------------------------------------------------------------------------
-- Access
--
-- Supabase grants broad privileges on new objects by default, so everything is
-- revoked first. anon gets nothing; signed-in users read their rows and change
-- them only through the functions.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'fin_categories', 'fin_accounts', 'fin_account_endings', 'fin_balances', 'fin_rates', 'fin_budgets'
  ] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant select on table public.%I to authenticated', t);
    execute format(
      'create policy owner_only on public.%I for all to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

revoke all on function
  public.fin_now(),
  public.fin_month(timestamptz),
  public.fin_lock(),
  public.fin_require_free_endings(uuid, uuid, text, text[]),
  public.fin_rate_for(uuid, date),
  public.fin_budget_for(uuid, date),
  public.fin_start(),
  public.fin_save_category(uuid, text, text),
  public.fin_archive_category(uuid, boolean),
  public.fin_save_account(uuid, text, text, text, text[], boolean, numeric, numeric, int, int, text),
  public.fin_archive_account(uuid, boolean),
  public.fin_set_balance(uuid, text, numeric),
  public.fin_set_budget(uuid, date, numeric),
  public.fin_set_rate(date, numeric)
from public, anon, authenticated;

grant execute on function
  public.fin_start(),
  public.fin_save_category(uuid, text, text),
  public.fin_archive_category(uuid, boolean),
  public.fin_save_account(uuid, text, text, text, text[], boolean, numeric, numeric, int, int, text),
  public.fin_archive_account(uuid, boolean),
  public.fin_set_balance(uuid, text, numeric),
  public.fin_set_budget(uuid, date, numeric),
  public.fin_set_rate(date, numeric)
to authenticated;
