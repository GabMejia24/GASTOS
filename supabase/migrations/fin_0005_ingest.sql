-- Finance app, stage 2: the notices of the banks become movements. The server
-- hands in what the script read of each email; here it is decided, in one
-- transaction, what it is, whose account, which category and whether it repeats.
-- Money must be counted once, and no notice may be lost.
set local lock_timeout = '5s';

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

-- Why the user has to look at a movement, what the notice said of each side, and
-- the movement it may be a copy of.
alter table public.fin_movements
  add column review text[] not null default '{}',
  add column ending text,
  add column to_ending text,
  add column duplicate_of uuid,
  add unique (id, user_id);
alter table public.fin_movements
  add foreign key (duplicate_of, user_id) references public.fin_movements (id, user_id)
    on delete set null (duplicate_of);
create index on public.fin_movements (duplicate_of) where duplicate_of is not null;

-- One row per notice already received: what makes sending it again harmless.
-- A linked one stays linked though its movement is deleted.
create table public.fin_emails (
  user_id uuid not null references auth.users (id) on delete cascade,
  email_id text not null check (char_length(email_id) between 1 and 200),
  position int not null check (position >= 0),
  bank text not null check (char_length(bank) <= 40),
  received_at timestamptz not null,
  movement_id uuid,
  state text not null check (state in ('linked', 'unread', 'skipped')),
  -- The class of the notice: only transfers and card payments are joined in pairs.
  kind text check (kind in ('purchase', 'refund', 'transfer', 'card_payment', 'withdrawal', 'income', 'unread')),
  -- The day this notice named: a joined movement keeps only that of the first one.
  occurred_on date,
  primary key (user_id, email_id, position),
  foreign key (movement_id, user_id) references public.fin_movements (id, user_id)
    on delete set null (movement_id)
);
create index on public.fin_emails (movement_id);

-- ---------------------------------------------------------------------------
-- Reading an item (the client cannot call them)
--
-- An item comes from outside: what cannot be used gives null or false, never an
-- error that would take the others with it.
-- ---------------------------------------------------------------------------

-- A text of the item, trimmed; null when absent or empty.
create function public.fin_ingest_text(p_item jsonb, p_key text, p_max int)
returns text
language plpgsql immutable
set search_path = ''
as $$
declare
  v_value jsonb := p_item -> p_key;
begin
  if v_value is null or jsonb_typeof(v_value) = 'null' then
    return null;
  end if;
  -- A number would have lost, for one, the leading zeros of an ending.
  if jsonb_typeof(v_value) <> 'string' or char_length(p_item ->> p_key) > p_max then
    raise exception using errcode = 'data_exception', message = 'invalid_item';
  end if;
  return nullif(regexp_replace(p_item ->> p_key, '^[\s\u00a0]+|[\s\u00a0]+$', '', 'g'), '');
end
$$;

-- Which notice this is: without email_id it is nothing. ok says whether bank,
-- arrival and position can be used; those that cannot get a stand-in, so that
-- the notice can still be kept as unread.
create function public.fin_ingest_envelope(
  p_item jsonb,
  out email_id text, out pos int, out bank text, out received_at timestamptz, out ok boolean)
language plpgsql stable
set search_path = ''
as $$
begin
  ok := true;
  begin
    email_id := public.fin_ingest_text(p_item, 'email_id', 200);
  exception when data_exception then
    email_id := null;
  end;

  begin
    bank := public.fin_ingest_text(p_item, 'bank', 40);
  exception when data_exception then
    bank := null;
  end;
  if bank is null then
    ok := false;
    bank := '';
  end if;

  -- With its time zone: 'now' or 'today' are not an arrival.
  begin
    if jsonb_typeof(p_item -> 'received_at') = 'string'
       and p_item ->> 'received_at' ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d(:?\d\d)?)$' then
      received_at := (p_item ->> 'received_at')::timestamptz;
    end if;
  exception when data_exception then
    received_at := null;
  end;

  if p_item -> 'position' is null or jsonb_typeof(p_item -> 'position') = 'null' then
    pos := 0;
  elsif jsonb_typeof(p_item -> 'position') = 'number' and p_item ->> 'position' ~ '^\d{1,6}$' then
    pos := (p_item ->> 'position')::int;
  else
    ok := false;
    pos := 0;
  end if;

  if received_at is null then
    ok := false;
  end if;
end
$$;

-- What the notice says, ready to use; null when some value cannot be.
create function public.fin_ingest_notice(p_item jsonb, p_received_at timestamptz)
returns jsonb
language plpgsql stable
set search_path = ''
as $$
declare
  v_received date := (p_received_at at time zone 'America/Santo_Domingo')::date;
  v_kind text;
  v_day text;
  v_on date;
  v_amount text;
  v_currency text;
begin
  v_kind := public.fin_ingest_text(p_item, 'kind', 20);
  if v_kind is null
     or v_kind not in ('purchase', 'refund', 'transfer', 'card_payment', 'withdrawal', 'income', 'unread') then
    return null;
  end if;

  v_day := public.fin_ingest_text(p_item, 'occurred_on', 10);
  if v_day is null then
    v_on := v_received;
  elsif v_day ~ '^\d{4}-\d\d-\d\d$' then
    v_on := v_day::date;
  else
    return null;
  end if;
  -- Of a notice not understood, only the day matters.
  if v_kind = 'unread' then
    return jsonb_build_object('kind', v_kind, 'occurred_on', v_on);
  end if;
  if v_on > v_received + 1 then
    return null;
  end if;

  v_amount := public.fin_ingest_text(p_item, 'amount', 20);
  -- An empty text is a bad amount; only an income may come without one.
  if jsonb_typeof(p_item -> 'amount') = 'string' then
    if v_amount is null or v_amount !~ '^\d{1,12}(\.\d{1,2})?$' or v_amount::numeric <= 0 then
      return null;
    end if;
  elsif v_kind <> 'income' then
    return null;
  end if;
  v_currency := public.fin_ingest_text(p_item, 'currency', 3);
  if v_currency not in ('DOP', 'USD') or (v_currency is null and v_amount is not null) then
    return null;
  end if;

  return jsonb_build_object(
    'kind', v_kind,
    'occurred_on', v_on,
    'amount', v_amount,
    'currency', v_currency,
    'ending', public.fin_ingest_text(p_item, 'ending', 10),
    'to_ending', public.fin_ingest_text(p_item, 'to_ending', 10),
    -- Cut to what the movement holds.
    'merchant', btrim(left(coalesce(public.fin_ingest_text(p_item, 'merchant', 1000), ''), 120)));
exception when data_exception then
  return null;
end
$$;

-- ---------------------------------------------------------------------------
-- Deciding the movement (the client cannot call them)
--
-- Security invoker: they only run inside fin_ingest. Hence the explicit user.
-- ---------------------------------------------------------------------------

-- Whether the bank of an account, typed by hand, is the one of a notice, which
-- the script names one way: without "Banco" in front nor spaces, the account's
-- name starts with the notice's. An empty one is no bank. Only for an account
-- against a notice: two notices are compared by their names as they come.
create function public.fin_ingest_same_bank(p_account_bank text, p_notice_bank text)
returns boolean
language sql immutable strict
set search_path = ''
as $$
  select n.key <> '' and starts_with(a.key, n.key)
    from (select replace(regexp_replace(public.fin_normalize(p_account_bank), '^BANCO (DE )?', ''), ' ', '') as key) a,
         (select replace(regexp_replace(public.fin_normalize(p_notice_bank), '^BANCO (DE )?', ''), ' ', '') as key) n
$$;

-- The only active account with this ending, of this bank when one is given; how
-- many there are comes too, so that two are not taken for none.
create function public.fin_ingest_match(p_user uuid, p_bank text, p_ending text, out account_id uuid, out found int)
language sql stable
set search_path = ''
as $$
  select case when count(*) = 1 then (array_agg(a.id))[1] end, count(*)::int
    from public.fin_accounts a
    join public.fin_account_endings e on e.account_id = a.id
   where a.user_id = p_user
     and a.archived_at is null
     and e.ending = p_ending
     and (p_bank is null or public.fin_ingest_same_bank(a.bank, p_bank))
$$;

-- The account a notice speaks of: of its bank. With p_any, when that bank has
-- none with the ending, of any: the card of another one that PayPal names, and
-- the account of another one that paid a card. Null when unknown.
create function public.fin_ingest_account(p_user uuid, p_bank text, p_ending text, p_any boolean)
returns uuid
language sql stable
set search_path = ''
as $$
  select case when own.found = 0 and p_any then anywhere.account_id else own.account_id end
    from public.fin_ingest_match(p_user, p_bank, p_ending) own,
         public.fin_ingest_match(p_user, null, p_ending) anywhere
$$;

-- The movement of an understood notice, not yet saved. Its type stays null when
-- it cannot be made: an income without an amount nor a payroll to take it from,
-- or a PayPal notice of anything but a purchase or a refund.
create function public.fin_ingest_build(p_user uuid, p_bank text, p_received_at timestamptz, p_notice jsonb)
returns public.fin_movements
language plpgsql
set search_path = ''
as $$
declare
  v public.fin_movements;
  v_kind text := p_notice ->> 'kind';
  v_settings public.fin_settings;
  v_bought public.fin_movements;
  v_account_kind text;
  v_cash int;
  -- Anyone can make PayPal send a genuine email with words of their own.
  v_paypal boolean := public.fin_normalize(p_bank) = public.fin_normalize('PayPal');
begin
  if v_paypal and v_kind not in ('purchase', 'refund') then
    return v;
  end if;
  select * into v_settings from public.fin_settings_for(p_user);

  v.id := gen_random_uuid();
  v.user_id := p_user;
  v.occurred_on := (p_notice ->> 'occurred_on')::date;
  if (p_received_at at time zone 'America/Santo_Domingo')::date = v.occurred_on then
    v.occurred_at := p_received_at;
  end if;
  v.merchant := p_notice ->> 'merchant';
  v.amount := (p_notice ->> 'amount')::numeric;
  v.currency := p_notice ->> 'currency';
  v.ending := p_notice ->> 'ending';
  v.to_ending := p_notice ->> 'to_ending';
  v.account_id := public.fin_ingest_account(p_user, p_bank, v.ending, v_paypal or v_kind = 'card_payment');
  v.own_percent := 100;
  v.status := 'counted';
  v.source := 'email';
  v.estimated := false;
  v.note := '';
  v.review := '{}';
  v.created_at := now();

  if v_kind = 'purchase' then
    v.type := 'expense';
    v.category_id := public.fin_rule_for(p_user, v.merchant);
    if v.category_id is null then
      v.review := v.review || 'category'::text;
    end if;

  elsif v_kind = 'refund' then
    v.type := 'refund';
    select * into v_bought from public.fin_movements m
     where m.user_id = p_user
       and m.type = 'expense'
       and m.status = 'counted'
       and m.occurred_on between v.occurred_on - 90 and v.occurred_on
       and public.fin_normalize(m.merchant) = nullif(public.fin_normalize(v.merchant), '')
     order by m.occurred_on desc, m.occurred_at desc nulls last, m.created_at desc, m.id
     limit 1;
    v.own_percent := coalesce(v_bought.own_percent, 100);
    v.category_id := coalesce(v_bought.category_id, public.fin_rule_for(p_user, v.merchant));
    if v.category_id is null then
      v.review := v.review || 'refund'::text;
    end if;

  elsif v_kind = 'transfer' then
    -- The destination may be of any bank.
    v.to_account_id := (public.fin_ingest_match(p_user, null, v.to_ending)).account_id;
    if v.to_account_id is not null then
      select a.kind into v_account_kind from public.fin_accounts a where a.id = v.to_account_id;
      v.type := case when v_account_kind = 'savings' then 'savings' else 'own' end;
    elsif v_settings.holder_name <> ''
          and strpos(public.fin_normalize(v.merchant), public.fin_normalize(v_settings.holder_name)) > 0 then
      -- Somebody else may have the same name: the user decides.
      v.type := 'own';
      v.status := 'held';
      v.review := v.review || 'unknown_destination'::text;
    else
      v.type := 'expense';
      v.category_id := public.fin_rule_for(p_user, v.merchant);
      if v.category_id is null then
        v.review := v.review || 'category'::text;
      end if;
    end if;

  elsif v_kind = 'card_payment' then
    v.type := 'own';
    v.to_account_id := (public.fin_ingest_match(p_user, null, v.to_ending)).account_id;

  elsif v_kind = 'withdrawal' then
    v.type := 'own';
    select count(*), (array_agg(a.id))[1] into v_cash, v.to_account_id from public.fin_accounts a
     where a.user_id = p_user and a.kind = 'cash' and a.archived_at is null;
    if v_cash <> 1 then
      v.to_account_id := null;
    end if;

  elsif v_kind = 'income' then
    if v.amount is null then
      if v_settings.payroll_amount is null then
        return v;
      end if;
      v.amount := v_settings.payroll_amount;
      v.currency := 'DOP';
      v.estimated := true;
    end if;
    v.type := 'income';
  end if;

  -- A notice may name where the money went as where it came from too.
  if v.account_id = v.to_account_id
     or (v_kind in ('transfer', 'card_payment') and v.to_account_id is null and v.ending = v.to_ending
         -- An ending two banks share: a card does not pay itself.
         and (v.account_id is null or (v_kind = 'card_payment' and exists (
               select 1 from public.fin_accounts x where x.id = v.account_id and x.kind = 'credit')))) then
    v.account_id := null;
    v.ending := null;
  end if;
  if (v_kind in ('purchase', 'refund') and v.account_id is null)
     or (v_kind = 'card_payment' and v.to_ending is not null and v.to_account_id is null) then
    v.review := v.review || 'unknown_ending'::text;
  end if;
  -- What PayPal tells never counts: a right card ending can be written too, and
  -- the bank of the card tells the same purchase, maybe in another currency.
  if v_paypal then
    v.status := 'held';
    v.review := v.review || 'paypal'::text;
  end if;
  -- Without a rate the pesos are null, and nothing is said.
  if v.type = 'expense' and public.fin_movement_pesos(v) >= v_settings.high_amount then
    v.review := v.review || 'high_amount'::text;
  end if;
  return v;
end
$$;

-- One side, origin or destination, of two notices. 'different' is two known
-- accounts; 'unregistered', a disagreement over an ending that is no account, and
-- 'both_unregistered', over two of them; 'missing', a side one does not name.
create function public.fin_ingest_side(p_account uuid, p_ending text, p_other uuid, p_other_ending text)
returns text
language sql immutable
set search_path = ''
as $$
  select case
    when p_account = p_other then 'equal'
    when p_account <> p_other then 'different'
    when coalesce(p_account::text, p_ending) is null
      or coalesce(p_other::text, p_other_ending) is null then 'missing'
    when p_ending = p_other_ending then 'equal'
    when p_account is null and p_other is null then 'both_unregistered'
    else 'unregistered'
  end
$$;

-- Whether two notices of own movements speak of the same money, as far as their
-- sides tell: 'same', 'doubtful' (the user has to say) or 'different'. Two banks
-- tell the two ends of a transfer, so nothing has to be equal; one bank repeating
-- itself has to agree on a side, and naming two unregistered endings on one side
-- speaks of two payments.
create function public.fin_ingest_compare(
  p_movement public.fin_movements, p_other public.fin_movements, p_same_bank boolean)
returns text
language sql immutable
set search_path = ''
as $$
  select case
    when 'different' in (o.side, d.side) then 'different'
    when p_same_bank and 'both_unregistered' in (o.side, d.side) then 'different'
    when o.side like '%unregistered' or d.side like '%unregistered' then
      case when 'equal' in (o.side, d.side) then 'doubtful' else 'different' end
    -- Together they may not leave and reach the same account.
    when coalesce(p_movement.account_id, p_other.account_id)
       = coalesce(p_movement.to_account_id, p_other.to_account_id) then 'different'
    when p_same_bank and 'equal' not in (o.side, d.side) then 'different'
    else 'same'
  end
  from (select public.fin_ingest_side(
          p_movement.account_id, p_movement.ending, p_other.account_id, p_other.ending) as side) o,
       (select public.fin_ingest_side(
          p_movement.to_account_id, p_movement.to_ending, p_other.to_account_id, p_other.to_ending) as side) d
$$;

-- The movements that may be the other notice of this own transfer: told by one
-- notice only, of another bank. Discarded ones too, so they do not come back:
-- one that matches takes the notice, a doubtful one holds it.
create function public.fin_ingest_partners(p_movement public.fin_movements, p_bank text, p_email_id text)
returns table (id uuid, match text)
language sql stable
set search_path = ''
as $$
  select m.id, c.match
    from public.fin_movements m
    join lateral (
      select count(*) as told,
             bool_and(e.kind in ('transfer', 'card_payment')
                      and public.fin_normalize(e.bank) <> public.fin_normalize(p_bank)
                      and e.email_id is distinct from p_email_id) as fits,
             min(e.received_at) as received_at
        from public.fin_emails e
       where e.user_id = m.user_id and e.movement_id = m.id
    ) n on n.told = 1 and n.fits
   cross join lateral (select public.fin_ingest_compare(p_movement, m, false) as match) c
   where m.user_id = p_movement.user_id
     and m.id <> p_movement.id
     and m.source = 'email'
     and m.type in ('own', 'savings')
     and m.amount = p_movement.amount
     and m.currency = p_movement.currency
     and abs(m.occurred_on - p_movement.occurred_on) <= 2
     and c.match <> 'different'
     -- A suspected copy, discarded or not, takes no notice from what it copies.
     and not ('duplicate' = any (m.review))
     and (m.status <> 'discarded' or m.duplicate_of is null)
   order by n.received_at, m.id
$$;

-- The earlier movement this one may be a copy of. The same bank tells two
-- apart by the time between its notices; two banks, only by the day. Own money
-- the user discarded is still seen when its bank repeats it. Cash taken out is
-- never the same as a transfer or a card payment.
create function public.fin_ingest_duplicate(
  p_movement public.fin_movements, p_kind text, p_bank text, p_email_id text, p_received_at timestamptz)
returns uuid
language sql stable
set search_path = ''
as $$
  select m.id
    from public.fin_movements m
    join lateral (
      select bool_or(public.fin_normalize(e.bank) = public.fin_normalize(p_bank)) as same_bank,
             -- The notice of this bank: its day and its arrival.
             bool_or(public.fin_normalize(e.bank) = public.fin_normalize(p_bank)
                     and e.occurred_on = p_movement.occurred_on
                     and abs(extract(epoch from e.received_at - p_received_at)) <= 15 * 60) as soon,
             bool_or(e.email_id = p_email_id) as same_email,
             bool_or(e.kind = 'withdrawal') as withdrawal,
             bool_and(public.fin_normalize(e.bank) = public.fin_normalize('PayPal')) as only_paypal,
             min(e.received_at) as received_at
        from public.fin_emails e
       where e.user_id = m.user_id and e.movement_id = m.id
    -- What PayPal told does not count, so another bank's notice is no copy of it.
    ) n on not n.same_email and (n.same_bank or not n.only_paypal)
   where m.user_id = p_movement.user_id
     and m.source = 'email'
     and (m.status <> 'discarded'
          or (p_movement.type in ('own', 'savings') and n.same_bank
              and m.duplicate_of is null and not ('duplicate' = any (m.review))))
     and m.amount = p_movement.amount
     and m.currency = p_movement.currency
     -- A movement already told by this bank is judged by the rule of one bank.
     and case
           -- Own money: by its two sides, whatever each notice calls the merchant.
           when p_movement.type in ('own', 'savings') then
             m.type in ('own', 'savings')
             and n.withdrawal = (p_kind = 'withdrawal')
             and case
                   when n.same_bank then n.soon and public.fin_ingest_compare(p_movement, m, true) <> 'different'
                   else m.account_id = p_movement.account_id
                        and abs(m.occurred_on - p_movement.occurred_on) <= 1
                        and public.fin_ingest_compare(p_movement, m, false) <> 'different'
                 end
           else
             m.type = p_movement.type
             and case
                   when p_movement.account_id is not null then m.account_id = p_movement.account_id
                   else m.account_id is null and n.same_bank and m.ending is not distinct from p_movement.ending
                 end
             and case
                   -- One bank naming two merchants speaks of two payments.
                   when n.same_bank then n.soon and coalesce(
                     nullif(public.fin_normalize(m.merchant), '')
                       = nullif(public.fin_normalize(p_movement.merchant), ''), true)
                   else abs(m.occurred_on - p_movement.occurred_on) <= 1
                 end
         end
   order by n.received_at, m.created_at, m.id
   limit 1
$$;

-- Fills what the movement did not know with what its second notice says. Status
-- and reasons come from both, so the order of arrival does not matter. A
-- discarded one stays as it is.
create function public.fin_ingest_join(p_id uuid, p_movement public.fin_movements)
returns void
language plpgsql
set search_path = ''
as $$
begin
  update public.fin_movements m set
    account_id = coalesce(m.account_id, p_movement.account_id),
    to_account_id = coalesce(m.to_account_id, p_movement.to_account_id),
    ending = coalesce(m.ending, p_movement.ending),
    to_ending = coalesce(m.to_ending, p_movement.to_ending),
    type = case when exists (
             select 1 from public.fin_accounts a
              where a.id = coalesce(m.to_account_id, p_movement.to_account_id) and a.kind = 'savings')
           then 'savings' else m.type end,
    status = case
               -- Nobody says where it went: the doubt of either notice holds it.
               when coalesce(m.to_account_id, p_movement.to_account_id) is null then
                 case when 'unknown_destination' = any (m.review || p_movement.review) then 'held' else m.status end
               -- Held only for that: now it is known.
               when m.status = 'held' and 'unknown_destination' = any (m.review)
                    and m.review <@ '{unknown_destination,unknown_ending}' then 'counted'
               else m.status
             end,
    review = case
               when coalesce(m.to_account_id, p_movement.to_account_id) is null then array(
                 select x.reason
                   from unnest('{unknown_destination,unknown_ending}'::text[]) with ordinality x (reason, n)
                  where x.reason = any (m.review || p_movement.review)
                  order by x.n)
               else array_remove(array_remove(m.review, 'unknown_destination'), 'unknown_ending')
             end
   where m.id = p_id and m.status <> 'discarded';
end
$$;

-- Saves an understood notice: into the movement its pair already made, or as a
-- new one. Returns that movement; null when none could be made.
create function public.fin_ingest_movement(
  p_user uuid, p_bank text, p_email_id text, p_received_at timestamptz, p_notice jsonb)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
  v public.fin_movements;
  v_partners uuid[] := '{}';
  v_doubtful uuid;
  v_partner public.fin_movements;
  v_partner_bank text;
  v_copy_of uuid;
begin
  v := public.fin_ingest_build(p_user, p_bank, p_received_at, p_notice);
  if v.type is null then
    return null;
  end if;

  if p_notice ->> 'kind' in ('transfer', 'card_payment') and v.type in ('own', 'savings') then
    select coalesce(array_agg(x.id order by x.n) filter (where x.match = 'same'), '{}'),
           (array_agg(x.id order by x.n) filter (where x.match = 'doubtful'))[1]
      into v_partners, v_doubtful
      from public.fin_ingest_partners(v, p_bank, p_email_id) with ordinality x (id, match, n);
  end if;

  if cardinality(v_partners) = 1 then
    -- Only one pair in both directions: the partner may not have another.
    select * into v_partner from public.fin_movements m where m.id = v_partners[1];
    select e.bank into v_partner_bank from public.fin_emails e
     where e.user_id = p_user and e.movement_id = v_partner.id;
    if not exists (
      select 1 from public.fin_ingest_partners(v_partner, v_partner_bank, p_email_id) x where x.match = 'same') then
      perform public.fin_ingest_join(v_partner.id, v);
      return v_partner.id;
    end if;
  end if;

  -- With doubts about its pair, or looking like one already saved.
  v_copy_of := coalesce(
    v_partners[1], public.fin_ingest_duplicate(v, p_notice ->> 'kind', p_bank, p_email_id, p_received_at),
    v_doubtful);
  if v_copy_of is not null then
    v.status := 'held';
    v.review := v.review || 'duplicate'::text;
    v.duplicate_of := v_copy_of;
  end if;

  insert into public.fin_movements select v.*;
  return v.id;
end
$$;

-- ---------------------------------------------------------------------------
-- Functions
-- ---------------------------------------------------------------------------

-- The entry of the mail, for the server: a list of notices and the hash of the
-- key of its user. Sending a notice again changes nothing.
create function public.fin_ingest(p_key_hash text, p_batch jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_settings public.fin_settings;
  v_item jsonb;
  v_email record;
  v_notice jsonb;
  v_was text;
  v_state text;
  v_movement uuid;
  v_saved int := 0;
  v_repeated int := 0;
  v_latest timestamptz;
begin
  select k.user_id into v_user from public.fin_ingest_keys k where k.key_hash = p_key_hash;
  if v_user is null then
    raise exception 'invalid_key';
  end if;
  perform public.fin_lock_user(v_user);
  -- It may have been revoked or replaced while this waited.
  if not exists (
    select 1 from public.fin_ingest_keys k where k.user_id = v_user and k.key_hash = p_key_hash) then
    raise exception 'invalid_key';
  end if;
  if jsonb_typeof(p_batch) is distinct from 'array' then
    raise exception 'invalid_batch';
  end if;
  select * into v_settings from public.fin_settings_for(v_user);

  -- In the order they arrived, so a purchase is there before its refund.
  for v_item in
    select x.value
      from jsonb_array_elements(p_batch) with ordinality x (value, n)
     cross join lateral public.fin_ingest_envelope(x.value) e
     order by e.received_at, e.email_id, e.pos, x.n
  loop
    select * into v_email from public.fin_ingest_envelope(v_item);
    continue when v_email.email_id is null;
    v_latest := greatest(v_latest, v_email.received_at);

    select m.state into v_was from public.fin_emails m
     where m.user_id = v_user and m.email_id = v_email.email_id and m.position = v_email.pos;
    if v_was in ('linked', 'skipped') then
      v_repeated := v_repeated + 1;
      continue;
    end if;

    v_email.received_at := coalesce(v_email.received_at, public.fin_now());
    v_notice := case when v_email.ok then public.fin_ingest_notice(v_item, v_email.received_at) end;

    -- Each in its own subtransaction: what the data breaks is left unread and
    -- the rest go on. Any other fault stops all, so that it is sent again.
    begin
      v_movement := null;
      if coalesce((v_notice ->> 'occurred_on')::date,
                  (v_email.received_at at time zone 'America/Santo_Domingo')::date) < v_settings.capture_from then
        v_state := 'skipped';
      elsif v_notice is null or v_notice ->> 'kind' = 'unread' then
        v_state := 'unread';
      else
        v_movement := public.fin_ingest_movement(
          v_user, v_email.bank, v_email.email_id, v_email.received_at, v_notice);
        v_state := case when v_movement is null then 'unread' else 'linked' end;
      end if;

      if v_was is null then
        insert into public.fin_emails (
          user_id, email_id, position, bank, received_at, movement_id, state, kind, occurred_on)
        values (v_user, v_email.email_id, v_email.pos, v_email.bank, v_email.received_at, v_movement, v_state,
                v_notice ->> 'kind', (v_notice ->> 'occurred_on')::date);
      elsif v_state <> 'unread' then
        update public.fin_emails m set
          bank = v_email.bank, received_at = v_email.received_at, movement_id = v_movement,
          state = v_state, kind = v_notice ->> 'kind', occurred_on = (v_notice ->> 'occurred_on')::date
         where m.user_id = v_user and m.email_id = v_email.email_id and m.position = v_email.pos;
      end if;
    exception when data_exception or integrity_constraint_violation then
      v_state := 'unread';
      insert into public.fin_emails (user_id, email_id, position, bank, received_at, state)
      values (v_user, v_email.email_id, v_email.pos, v_email.bank, v_email.received_at, v_state)
      on conflict (user_id, email_id, position) do nothing;
    end;

    if v_state = 'linked' then
      v_saved := v_saved + 1;
    elsif v_was = 'unread' and v_state = 'unread' then
      v_repeated := v_repeated + 1;
    end if;
  end loop;

  -- least would turn a null into now.
  if v_latest is not null then
    v_latest := least(v_latest, public.fin_now());
  end if;
  insert into public.fin_readings as r (user_id, last_read_at, last_email_at)
  values (v_user, public.fin_now(), v_latest)
  on conflict (user_id) do update set
    last_read_at = excluded.last_read_at,
    last_email_at = greatest(r.last_email_at, excluded.last_email_at);

  return jsonb_build_object(
    'saved', v_saved,
    'repeated', v_repeated,
    'pending',
      (select count(*) from public.fin_emails e where e.user_id = v_user and e.state = 'unread')
      + (select count(*) from public.fin_movements m
          where m.user_id = v_user and m.status <> 'discarded' and m.review <> '{}'),
    'summary', v_settings.summary_email);
end
$$;

-- The category of one movement; "always" also makes it the rule of its
-- merchant, for the notices still to come.
create function public.fin_set_movement_category(p_movement uuid, p_category uuid, p_always boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := public.fin_lock();
  v_type text;
  v_merchant text;
  v_archived timestamptz;
begin
  select m.type, m.merchant into v_type, v_merchant from public.fin_movements m
   where m.id = p_movement and m.user_id = v_user;
  if not found then
    raise exception 'not_found';
  end if;
  if v_type not in ('expense', 'refund', 'debt_payment') then
    raise exception 'invalid_type';
  end if;
  if p_category is not null then
    select c.archived_at into v_archived from public.fin_categories c
     where c.id = p_category and c.user_id = v_user;
    if not found then
      raise exception 'not_found';
    end if;
    if v_archived is not null then
      raise exception 'category_archived';
    end if;
  end if;
  if p_always is null or (p_always and p_category is null) then
    raise exception 'missing_value';
  end if;

  update public.fin_movements m
     set category_id = p_category,
         review = array_remove(array_remove(m.review, 'category'), 'refund')
   where m.id = p_movement;

  if p_always then
    -- A rule holds 60 characters and needs 2.
    v_merchant := regexp_replace(left(
      regexp_replace(v_merchant, '^[\s\u00a0]+', ''), 60), '[\s\u00a0]+$', '');
    if char_length(public.fin_normalize(v_merchant)) < 2 then
      raise exception 'invalid_merchant';
    end if;
    update public.fin_rules r set category_id = p_category
     where r.user_id = v_user and public.fin_normalize(r.contains) = public.fin_normalize(v_merchant);
    if not found then
      insert into public.fin_rules (user_id, contains, category_id) values (v_user, v_merchant, p_category);
    end if;
  end if;
end
$$;

-- Late: more than 3 hours without a reading. Silent: more than 48 without an
-- email. Both count from the key while that is later, so a new one has its time.
-- Unread: the notices of the last 30 days that were not understood; of the 20
-- latest, only the bank and the arrival.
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
    with unread as (
      select e.bank, e.received_at, e.email_id, e.position
        from public.fin_emails e
       where e.user_id = v_user
         and e.state = 'unread'
         and e.received_at >= public.fin_now() - interval '30 days'
    )
    select jsonb_build_object(
             'connected', k.user_id is not null,
             'last_read_at', r.last_read_at,
             'last_email_at', r.last_email_at,
             -- greatest skips the null of what never happened.
             'late', k.user_id is not null
               and public.fin_now() - greatest(r.last_read_at, k.created_at) > interval '3 hours',
             'silent', k.user_id is not null
               and public.fin_now() - greatest(r.last_email_at, k.created_at) > interval '48 hours',
             'unread_total', (select count(*) from unread),
             'unread_recent', exists (
               select 1 from unread n where n.received_at >= public.fin_now() - interval '7 days'),
             'unread', (
               select coalesce(jsonb_agg(
                        jsonb_build_object('bank', n.bank, 'received_at', n.received_at)
                        order by n.received_at desc, n.email_id, n.position), '[]')
                 from (select * from unread x
                        order by x.received_at desc, x.email_id, x.position limit 20) n))
      from (values (v_user)) u (id)
      left join public.fin_ingest_keys k on k.user_id = u.id
      left join public.fin_readings r on r.user_id = u.id);
end
$$;

-- What there is to show of the movements fin_category_movements lists: why to
-- look at them, and the endings their notices named.
create function public.fin_movement_reviews(p_month date, p_category uuid)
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
  -- "is distinct from": the day of a null or infinite date is null.
  if extract(day from p_month) is distinct from 1 then
    raise exception 'invalid_month';
  end if;
  if p_category is not null and not exists (
    select 1 from public.fin_categories c where c.id = p_category and c.user_id = v_user
  ) then
    raise exception 'not_found';
  end if;

  return (
    select coalesce(jsonb_agg(
             jsonb_build_object('id', m.id, 'review', m.review, 'ending', m.ending, 'to_ending', m.to_ending)
             order by m.occurred_on desc, m.occurred_at desc nulls last, m.created_at desc, m.id), '[]')
      from public.fin_movements m
     where m.user_id = v_user
       and m.occurred_on >= p_month
       and m.occurred_on < (p_month + interval '1 month')::date
       and m.status in ('counted', 'held')
       and m.type in ('expense', 'refund', 'debt_payment')
       and public.fin_movement_category(m) is not distinct from p_category
       and (m.review <> '{}' or m.ending is not null or m.to_ending is not null)
  );
end
$$;

-- ---------------------------------------------------------------------------
-- Access
--
-- As before, everything is revoked first. The client does not read the emails
-- yet; the server reads them and runs the entry. The helpers run only inside it.
-- ---------------------------------------------------------------------------

alter table public.fin_emails enable row level security;
revoke all on table public.fin_emails from public, anon, authenticated, service_role;
grant select on table public.fin_emails to service_role;
create policy owner_only on public.fin_emails for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on function
  public.fin_ingest_text(jsonb, text, int),
  public.fin_ingest_envelope(jsonb),
  public.fin_ingest_notice(jsonb, timestamptz),
  public.fin_ingest_same_bank(text, text),
  public.fin_ingest_match(uuid, text, text),
  public.fin_ingest_account(uuid, text, text, boolean),
  public.fin_ingest_build(uuid, text, timestamptz, jsonb),
  public.fin_ingest_side(uuid, text, uuid, text),
  public.fin_ingest_compare(public.fin_movements, public.fin_movements, boolean),
  public.fin_ingest_partners(public.fin_movements, text, text),
  public.fin_ingest_duplicate(public.fin_movements, text, text, text, timestamptz),
  public.fin_ingest_join(uuid, public.fin_movements),
  public.fin_ingest_movement(uuid, text, text, timestamptz, jsonb),
  public.fin_ingest(text, jsonb),
  public.fin_set_movement_category(uuid, uuid, boolean),
  public.fin_mail_status(),
  public.fin_movement_reviews(date, uuid)
from public, anon, authenticated, service_role;

grant execute on function
  public.fin_set_movement_category(uuid, uuid, boolean),
  public.fin_mail_status(),
  public.fin_movement_reviews(date, uuid)
to authenticated;

grant execute on function public.fin_ingest(text, jsonb) to service_role;
