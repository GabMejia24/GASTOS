-- Finance app, stage 2: what the movements read from the mail need. The category
-- rules, the settings, the key the script signs in with and when it last read.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Text comparison (the client cannot call it)
--
-- Before the tables: the rules use it in a check and in an index.
-- ---------------------------------------------------------------------------

-- Capitals, no accents, single spaces. NFKD splits each accent from its letter,
-- and turns the non-breaking spaces of the mails into plain ones. upper comes
-- last: on plain letters it does not depend on the locale.
create function public.fin_normalize(p_text text)
returns text
language sql immutable strict
set search_path = ''
as $$
  select upper(btrim(regexp_replace(
    regexp_replace(normalize(p_text, NFKD), '[\u0300-\u036f]', '', 'g'),
    '\s+', ' ', 'g')))
$$;

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- A merchant that contains this text goes to this category.
create table public.fin_rules (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  -- The minimum is of the normalized text: an empty one would match every merchant.
  contains text not null check (char_length(contains) <= 60 and char_length(public.fin_normalize(contains)) >= 2),
  category_id uuid not null,
  foreign key (category_id, user_id) references public.fin_categories (id, user_id) on delete cascade
);
create unique index on public.fin_rules (user_id, public.fin_normalize(contains));

-- The defaults are repeated in fin_settings_for.
create table public.fin_settings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  payroll_amount numeric(14,2) check (payroll_amount > 0 and payroll_amount <> 'NaN'),
  high_amount numeric(14,2) not null default 10000 check (high_amount > 0 and high_amount <> 'NaN'),
  holder_name text not null default '' check (char_length(holder_name) <= 80),
  capture_from date not null default '2027-01-01',
  summary_email boolean not null default true
);

-- Only the SHA-256 of the key, in lowercase hex: the key itself is not stored.
create table public.fin_ingest_keys (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  key_hash text not null unique check (key_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default now()
);

create table public.fin_readings (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  last_read_at timestamptz,
  last_email_at timestamptz
);

-- ---------------------------------------------------------------------------
-- Helpers (the client cannot call them)
--
-- Security invoker, as those of the configuration: hence the explicit user.
-- ---------------------------------------------------------------------------

-- The lock of fin_lock, for the server, which acts for a user without a session.
create function public.fin_lock_user(p_user uuid)
returns void
language plpgsql
set search_path = ''
as $$
begin
  if p_user is null then
    raise exception 'not_found';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('fin:' || p_user::text, 0));
end
$$;

-- The category of the longest rule found in the merchant; null without one. The
-- text is searched as written: merchants carry '*' and '%'.
create function public.fin_rule_for(p_user uuid, p_merchant text)
returns uuid
language sql stable
set search_path = ''
as $$
  select r.category_id
    from public.fin_rules r
    join public.fin_categories c on c.id = r.category_id
   where r.user_id = p_user
     and c.archived_at is null
     and strpos(public.fin_normalize(p_merchant), public.fin_normalize(r.contains)) > 0
   order by char_length(public.fin_normalize(r.contains)) desc, public.fin_normalize(r.contains)
   limit 1
$$;

-- The settings of the user; the defaults while nothing has been saved.
create function public.fin_settings_for(p_user uuid)
returns public.fin_settings
language sql stable
set search_path = ''
as $$
  select p_user, s.payroll_amount, coalesce(s.high_amount, 10000), coalesce(s.holder_name, ''),
         coalesce(s.capture_from, date '2027-01-01'), coalesce(s.summary_email, true)
    from (values (p_user)) u (id)
    left join public.fin_settings s on s.user_id = u.id
$$;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

create function public.fin_save_rule(p_id uuid, p_contains text, p_category uuid)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_id uuid;
  -- \s alone may leave the non-breaking space, depending on the locale.
  v_contains text := regexp_replace(p_contains, '^[\s\u00a0]+|[\s\u00a0]+$', '', 'g');
  v_archived timestamptz;
begin
  if p_id is not null and not exists (
    select 1 from public.fin_rules r where r.id = p_id and r.user_id = v_user) then
    raise exception 'not_found';
  end if;
  select c.archived_at into v_archived from public.fin_categories c
   where c.id = p_category and c.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
  if v_archived is not null then
    raise exception 'category_archived';
  end if;

  if p_id is null then
    insert into public.fin_rules (user_id, contains, category_id)
    values (v_user, v_contains, p_category)
    returning id into v_id;
  else
    update public.fin_rules r set contains = v_contains, category_id = p_category
     where r.id = p_id
    returning r.id into v_id;
  end if;
  return v_id;
end
$$;

-- The movements it already classified keep their category.
create function public.fin_delete_rule(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
begin
  delete from public.fin_rules r where r.id = p_id and r.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
end
$$;

-- A null payroll means not configured. capture_from is not the user's to change.
create function public.fin_save_settings(p_payroll numeric, p_high numeric, p_holder text, p_summary boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
begin
  if p_payroll = 'NaN' or p_high = 'NaN' then
    raise exception 'invalid_amount';
  end if;
  insert into public.fin_settings (user_id, payroll_amount, high_amount, holder_name, summary_email)
  values (v_user, p_payroll, p_high, regexp_replace(p_holder, '^[\s\u00a0]+|[\s\u00a0]+$', '', 'g'), p_summary)
  on conflict (user_id) do update set
    payroll_amount = excluded.payroll_amount, high_amount = excluded.high_amount,
    holder_name = excluded.holder_name, summary_email = excluded.summary_email;
end
$$;

-- The only time the key can be seen. It replaces the one before.
create function public.fin_create_ingest_key()
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_key text := replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', '');
begin
  insert into public.fin_ingest_keys (user_id, key_hash, created_at)
  values (v_user, encode(sha256(convert_to(v_key, 'UTF8')), 'hex'), public.fin_now())
  on conflict (user_id) do update set key_hash = excluded.key_hash, created_at = excluded.created_at;
  return v_key;
end
$$;

create function public.fin_revoke_ingest_key()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
begin
  delete from public.fin_ingest_keys k where k.user_id = v_user;
end
$$;

-- Late: more than 3 hours without a reading. Silent: more than 48 without an
-- email. Both count from the key while that is later, so a new one has its time.
create function public.fin_mail_status()
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
begin
  if v_user is null then
    raise exception 'not_found';
  end if;

  return (
    select jsonb_build_object(
             'connected', k.user_id is not null,
             'last_read_at', r.last_read_at,
             'last_email_at', r.last_email_at,
             -- greatest skips the null of what never happened.
             'late', k.user_id is not null
               and public.fin_now() - greatest(r.last_read_at, k.created_at) > interval '3 hours',
             'silent', k.user_id is not null
               and public.fin_now() - greatest(r.last_email_at, k.created_at) > interval '48 hours')
      from (values (v_user)) u (id)
      left join public.fin_ingest_keys k on k.user_id = u.id
      left join public.fin_readings r on r.user_id = u.id);
end
$$;

-- ---------------------------------------------------------------------------
-- Access
--
-- As before, everything is revoked first. The client reads its rules and its
-- settings; the key and the readings only through fin_mail_status. The server,
-- which receives the mail, reads all four and runs only the helpers.
-- ---------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array['fin_rules', 'fin_settings', 'fin_ingest_keys', 'fin_readings'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated, service_role', t);
    execute format('grant select on table public.%I to service_role', t);
    execute format(
      'create policy owner_only on public.%I for all to authenticated
         using (user_id = (select auth.uid()))
         with check (user_id = (select auth.uid()))', t);
  end loop;
end
$$;

grant select on table public.fin_rules, public.fin_settings to authenticated;

revoke all on function
  public.fin_normalize(text),
  public.fin_lock_user(uuid),
  public.fin_rule_for(uuid, text),
  public.fin_settings_for(uuid),
  public.fin_save_rule(uuid, text, uuid),
  public.fin_delete_rule(uuid),
  public.fin_save_settings(numeric, numeric, text, boolean),
  public.fin_create_ingest_key(),
  public.fin_revoke_ingest_key(),
  public.fin_mail_status()
from public, anon, authenticated, service_role;

grant execute on function
  public.fin_save_rule(uuid, text, uuid),
  public.fin_delete_rule(uuid),
  public.fin_save_settings(numeric, numeric, text, boolean),
  public.fin_create_ingest_key(),
  public.fin_revoke_ingest_key(),
  public.fin_mail_status()
to authenticated;

grant execute on function
  public.fin_normalize(text),
  public.fin_lock_user(uuid),
  public.fin_rule_for(uuid, text),
  public.fin_settings_for(uuid)
to service_role;
