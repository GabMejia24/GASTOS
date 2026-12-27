-- Finance app: the movements behind each category, the comparison with the
-- previous month and the categories where most was spent. All of it is read only,
-- and follows the rules of fin_month_summary: the sums are always the same.

-- ---------------------------------------------------------------------------
-- Helpers (the client cannot call them)
--
-- Security invoker, as those of the configuration: hence the explicit user.
-- ---------------------------------------------------------------------------

-- A debt payment without category belongs to the debts one.
create function public.fin_movement_category(p_movement public.fin_movements)
returns uuid
language sql stable
set search_path = ''
as $$
  select case
    when p_movement.type = 'debt_payment' then coalesce(
      p_movement.category_id,
      (select c.id from public.fin_categories c where c.user_id = p_movement.user_id and c.role = 'debts'))
    else p_movement.category_id
  end
$$;

-- What a movement adds to the spending of its category: the own share, rounded,
-- negative for a refund. Null without a rate.
create function public.fin_movement_own_pesos(p_movement public.fin_movements)
returns numeric
language sql stable
set search_path = ''
as $$
  select round(public.fin_movement_pesos(p_movement) * p_movement.own_percent / 100, 2)
         * case when p_movement.type = 'refund' then -1 else 1 end
$$;

-- What each category spent from p_from to the day before p_until; the null id
-- gathers what has none.
create function public.fin_spending(p_user uuid, p_from date, p_until date)
returns table (id uuid, name text, icon text, archived boolean, "position" int, spent numeric, missing_rate boolean)
language sql stable
set search_path = ''
as $$
  with counted as (
    select public.fin_movement_category(m) as category_id, public.fin_movement_own_pesos(m) as own_pesos
      from public.fin_movements m
     where m.user_id = p_user
       and m.occurred_on >= p_from
       and m.occurred_on < p_until
       and m.status = 'counted'
       and m.type in ('expense', 'refund', 'debt_payment')
  )
  select x.category_id, coalesce(c.name, 'Sin categoría'), coalesce(c.icon, 'estrella'),
         c.archived_at is not null, c.position,
         coalesce(sum(x.own_pesos), 0), bool_or(x.own_pesos is null)
    from counted x
    left join public.fin_categories c on c.id = x.category_id and c.user_id = p_user
   group by x.category_id, c.id
$$;

-- ---------------------------------------------------------------------------
-- Functions
--
-- They only read, so they take no lock. Each returns one jsonb, which the row
-- limit of the API does not cut.
-- ---------------------------------------------------------------------------

-- The movements of a month that make up a category, newest first; a null
-- category gathers what has none. Held ones are listed, though they do not count.
create function public.fin_category_movements(p_month date, p_category uuid)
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
             jsonb_build_object(
               'id', m.id, 'occurred_on', m.occurred_on, 'occurred_at', m.occurred_at, 'type', m.type,
               'merchant', m.merchant, 'amount', m.amount, 'currency', m.currency,
               -- The rate fin_movement_pesos converted with.
               'usd_rate', case when m.currency = 'USD' then coalesce(
                 m.usd_rate, public.fin_rate_for(v_user, date_trunc('month', m.occurred_on::timestamp)::date)) end,
               'pesos', public.fin_movement_pesos(m), 'own_percent', m.own_percent,
               'own_pesos', public.fin_movement_own_pesos(m), 'account_id', m.account_id,
               'status', m.status, 'source', m.source, 'estimated', m.estimated, 'note', m.note)
             order by m.occurred_on desc, m.occurred_at desc nulls last, m.created_at desc, m.id), '[]')
      from public.fin_movements m
     where m.user_id = v_user
       and m.occurred_on >= p_month
       and m.occurred_on < (p_month + interval '1 month')::date
       and m.status in ('counted', 'held')
       and m.type in ('expense', 'refund', 'debt_payment')
       and public.fin_movement_category(m) is not distinct from p_category
  );
end
$$;

-- A month against the previous one. The month in progress is compared with the
-- previous one up to the same day.
create function public.fin_month_comparison(p_month date)
returns jsonb
language plpgsql stable
security definer
set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (public.fin_now() at time zone 'America/Santo_Domingo')::date;
  v_previous date;
  v_until date;
  v_through int;
begin
  if v_user is null then
    raise exception 'not_found';
  end if;
  if extract(day from p_month) is distinct from 1 then
    raise exception 'invalid_month';
  end if;
  v_previous := (p_month - interval '1 month')::date;
  -- The first day of the previous month that is left out.
  v_until := p_month;
  if p_month = public.fin_month(public.fin_now()) then
    v_through := extract(day from v_today);
    -- On the last day of the month the previous one counts whole; so does one
    -- shorter than today's day.
    if extract(day from v_today + 1) <> 1 then
      v_until := least(v_previous + v_through, p_month);
    end if;
  end if;

  return (
    with current_month as (
      select * from public.fin_spending(v_user, p_month, (p_month + interval '1 month')::date)
    ),
    previous_month as (
      select * from public.fin_spending(v_user, v_previous, v_until)
    ),
    both_months as (
      select x.id, x.name, x.icon, x.archived, x.position,
             sum(x.current) as current, sum(x.previous) as previous, bool_or(x.missing_rate) as missing_rate
        from (
          select id, name, icon, archived, position, spent as current, 0 as previous, missing_rate
            from current_month
          union all
          select id, name, icon, archived, position, 0, spent, missing_rate
            from previous_month
        ) x
       group by x.id, x.name, x.icon, x.archived, x.position
    ),
    totals as (
      select coalesce(sum(t.current), 0) as current,
             coalesce(sum(t.previous), 0) as previous,
             coalesce(bool_or(t.missing_rate), false) as missing_rate,
             coalesce(jsonb_agg(
               jsonb_build_object(
                 'id', t.id, 'name', t.name, 'icon', t.icon, 'archived', t.archived,
                 'current', round(t.current, 2), 'previous', round(t.previous, 2))
               order by t.position nulls last, t.id)
               filter (where t.current <> 0 or t.previous <> 0), '[]') as categories
        from both_months t
    )
    select jsonb_build_object(
             'month', p_month,
             'previous', v_previous,
             'through_day', v_through,
             'current_total', round(t.current, 2),
             'previous_total', round(t.previous, 2),
             'previous_full_total', (
               select round(coalesce(sum(s.spent), 0), 2)
                 from public.fin_spending(v_user, v_previous, p_month) s),
             'missing_rate', t.missing_rate,
             'categories', t.categories)
      from totals t);
end
$$;

-- The p_top categories where most was spent, the rest of the positive ones
-- together and, apart, those where refunds were more than the spending.
create function public.fin_month_top(p_month date, p_top int)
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
  if extract(day from p_month) is distinct from 1 then
    raise exception 'invalid_month';
  end if;
  if p_top is null or p_top not between 1 and 20 then
    raise exception 'invalid_amount';
  end if;

  return (
    with spending as (
      select * from public.fin_spending(v_user, p_month, (p_month + interval '1 month')::date)
    ),
    ranked as (
      select s.id, s.name, s.icon, s.spent,
             row_number() over (order by s.spent desc, s.position nulls last, s.id) as place
        from spending s
       where s.spent > 0
    )
    select jsonb_build_object(
             'total_positive', round(coalesce(sum(r.spent), 0), 2),
             'refunds', (select round(coalesce(sum(s.spent), 0), 2) from spending s where s.spent < 0),
             'others', round(coalesce(sum(r.spent) filter (where r.place > p_top), 0), 2),
             'others_count', count(*) filter (where r.place > p_top),
             'top', coalesce(jsonb_agg(
               jsonb_build_object('id', r.id, 'name', r.name, 'icon', r.icon, 'spent', round(r.spent, 2))
               order by r.place) filter (where r.place <= p_top), '[]'))
      from ranked r);
end
$$;

-- ---------------------------------------------------------------------------
-- Access, as before: nothing for anon, and only the three reads for signed-in
-- users.
-- ---------------------------------------------------------------------------

revoke all on function
  public.fin_movement_category(public.fin_movements),
  public.fin_movement_own_pesos(public.fin_movements),
  public.fin_spending(uuid, date, date),
  public.fin_category_movements(date, uuid),
  public.fin_month_comparison(date),
  public.fin_month_top(date, int)
from public, anon, authenticated;

grant execute on function
  public.fin_category_movements(date, uuid),
  public.fin_month_comparison(date),
  public.fin_month_top(date, int)
to authenticated;
