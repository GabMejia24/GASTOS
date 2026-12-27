-- Finance app, stage 1: the movements of money and what is calculated from them.
-- Nothing calculated is stored.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.fin_movements (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  occurred_on date not null,
  occurred_at timestamptz,          -- null when the time is not known
  type text not null check (type in ('expense', 'refund', 'income', 'debt_payment', 'savings', 'own')),
  merchant text not null default '' check (char_length(merchant) <= 120),
  amount numeric(14,2) not null check (amount > 0 and amount <> 'NaN'),
  currency text not null check (currency in ('DOP', 'USD')),
  usd_rate numeric(10,4) check (usd_rate > 0 and usd_rate <> 'NaN'),
  category_id uuid,
  own_percent int not null default 100 check (own_percent between 0 and 100),
  account_id uuid,
  to_account_id uuid,
  status text not null default 'counted' check (status in ('counted', 'held', 'discarded')),
  source text not null default 'manual' check (source in ('manual', 'email', 'fixed')),
  estimated boolean not null default false,
  note text not null default '' check (char_length(note) <= 500),
  created_at timestamptz not null default now(),
  foreign key (category_id, user_id) references public.fin_categories (id, user_id),
  foreign key (account_id, user_id) references public.fin_accounts (id, user_id),
  foreign key (to_account_id, user_id) references public.fin_accounts (id, user_id),
  check (occurred_at is null or (occurred_at at time zone 'America/Santo_Domingo')::date = occurred_on),
  check (category_id is null or type in ('expense', 'refund', 'debt_payment')),
  check (own_percent = 100 or type in ('expense', 'refund')),
  check (to_account_id is null or type in ('own', 'savings')),
  check (account_id is distinct from to_account_id or account_id is null),
  check (usd_rate is null or currency = 'USD')
);
create index on public.fin_movements (user_id, occurred_on);

-- ---------------------------------------------------------------------------
-- Helper (the client cannot call it)
-- ---------------------------------------------------------------------------

-- The amount in pesos: with the rate of the movement or, without one, that of its
-- month. Null when there is no rate, so it cannot pass for zero.
create function public.fin_movement_pesos(p_movement public.fin_movements)
returns numeric
language sql stable
set search_path = ''
as $$
  select case
    when p_movement.currency = 'DOP' then p_movement.amount
    else round(p_movement.amount * coalesce(
      p_movement.usd_rate,
      public.fin_rate_for(p_movement.user_id, date_trunc('month', p_movement.occurred_on::timestamp)::date)), 2)
  end
$$;

-- ---------------------------------------------------------------------------
-- Functions
--
-- They only read, so they take no lock.
-- ---------------------------------------------------------------------------

create function public.fin_month_summary(p_month date)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_debts uuid;
begin
  if v_user is null then
    raise exception 'not_found';
  end if;
  -- "is distinct from": the day of a null or infinite date is null.
  if extract(day from p_month) is distinct from 1 then
    raise exception 'invalid_month';
  end if;
  select c.id into v_debts from public.fin_categories c where c.user_id = v_user and c.role = 'debts';

  return (
    with month_movements as (
      select m.type, m.status, m.own_percent,
             case when m.type = 'debt_payment' then coalesce(m.category_id, v_debts) else m.category_id end
               as category_id,
             public.fin_movement_pesos(m) as pesos
        from public.fin_movements m
       where m.user_id = v_user
         and m.occurred_on >= p_month
         and m.occurred_on < (p_month + interval '1 month')::date
    ),
    -- What each category spent; the null id gathers what has none.
    spending as (
      select mm.category_id,
             coalesce(sum(round(mm.pesos * mm.own_percent / 100, 2)
                          * case when mm.type = 'refund' then -1 else 1 end), 0) as spent
        from month_movements mm
       where mm.status = 'counted' and mm.type in ('expense', 'refund', 'debt_payment')
       group by mm.category_id
    ),
    listed as (
      select c.id, c.name, c.icon, c.archived_at is not null as archived, c.position,
             public.fin_budget_for(c.id, p_month) as budget,
             coalesce(s.spent, 0) as spent
        from public.fin_categories c
        left join spending s on s.category_id = c.id
       where c.user_id = v_user
         and (c.archived_at is null or s.category_id is not null or public.fin_budget_for(c.id, p_month) > 0)
      union all
      select null, 'Sin categoría', 'estrella', false, null, 0, s.spent
        from spending s
       where s.category_id is null
    ),
    totals as (
      select coalesce(sum(l.budget), 0) as budget,
             coalesce(sum(l.spent), 0) as spent,
             coalesce(jsonb_agg(
               jsonb_build_object(
                 'id', l.id, 'name', l.name, 'icon', l.icon, 'archived', l.archived,
                 'budget', round(l.budget, 2), 'spent', round(l.spent, 2))
               order by l.position nulls last, l.id), '[]') as categories
        from listed l
    ),
    others as (
      select coalesce(sum(mm.pesos) filter (where mm.status = 'counted' and mm.type = 'income'), 0) as income,
             count(*) filter (where mm.status = 'held') as held,
             coalesce(bool_or(mm.pesos is null) filter (
               where mm.status = 'counted'
                 and mm.type in ('expense', 'refund', 'income', 'debt_payment')), false) as missing_rate
        from month_movements mm
    )
    select jsonb_build_object(
             'month', p_month,
             'usd_rate', public.fin_rate_for(v_user, p_month),
             'budget', round(t.budget, 2),
             'spent', round(t.spent, 2),
             'left', round(t.budget - t.spent, 2),
             'income', round(o.income, 2),
             'held', o.held,
             'missing_rate', o.missing_rate,
             'categories', t.categories)
      from totals t, others o);
end
$$;

-- One row per account and currency with a written balance: that balance plus
-- what moved after it, in full. Credit cards count debt, the rest money.
create function public.fin_account_balances()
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
    with latest as (
      select distinct on (b.account_id, b.currency) b.account_id, b.currency, b.amount, b.noted_at
        from public.fin_balances b
       where b.user_id = v_user
       order by b.account_id, b.currency, b.noted_at desc
    ),
    balances as (
      select l.account_id, l.currency, l.noted_at,
             l.amount
               + case when a.kind = 'credit' then -1 else 1 end * coalesce(sum(moved.inflow), 0) as balance,
             coalesce(bool_or(moved.missing_rate), false) as missing_rate
        from latest l
        join public.fin_accounts a on a.id = l.account_id
        left join lateral (
          -- What each later movement brought into the account; negative when it left.
          select case
                   -- The destination of a transfer always receives.
                   when m.to_account_id = l.account_id then 1
                   when m.type in ('refund', 'income') then 1
                   else -1
                 end * v.value as inflow,
                 v.value is null as missing_rate
            from public.fin_movements m
           cross join lateral (
             select case when m.currency = l.currency then m.amount else public.fin_movement_pesos(m) end as value
           ) v
           where m.user_id = v_user
             and m.status = 'counted'
             and (m.account_id = l.account_id or m.to_account_id = l.account_id)
             -- With a dollar line each currency has its balance; without one, dollars add up in pesos.
             and (m.currency = l.currency or (l.currency = 'DOP' and not a.has_usd_line))
             -- Without a time, the day the balance was written counts as included.
             and case
                   when m.occurred_at is not null then m.occurred_at > l.noted_at
                   else m.occurred_on > (l.noted_at at time zone 'America/Santo_Domingo')::date
                 end
        ) moved on true
       where l.currency = 'DOP' or a.has_usd_line
       group by l.account_id, l.currency, l.noted_at, l.amount, a.kind
    )
    select coalesce(jsonb_agg(
             jsonb_build_object(
               'account_id', x.account_id, 'currency', x.currency, 'balance', round(x.balance, 2),
               'noted_at', x.noted_at, 'missing_rate', x.missing_rate)
             order by x.account_id, x.currency), '[]')
      from balances x);
end
$$;

-- ---------------------------------------------------------------------------
-- Access, as for the configuration: signed-in users read their rows and nothing
-- else in this stage.
-- ---------------------------------------------------------------------------

alter table public.fin_movements enable row level security;
revoke all on table public.fin_movements from public, anon, authenticated;
grant select on table public.fin_movements to authenticated;
create policy owner_only on public.fin_movements for all to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

revoke all on function
  public.fin_movement_pesos(public.fin_movements),
  public.fin_month_summary(date),
  public.fin_account_balances()
from public, anon, authenticated;

grant execute on function
  public.fin_month_summary(date),
  public.fin_account_balances()
to authenticated;
