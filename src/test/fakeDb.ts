import type { DataClient } from '@/finance/api';
import { addMonths, currentDay, currentMonth } from '@/finance/months';
import { plainText } from '@/finance/text';

/**
 * In-memory stand-in for the database: only the queries and functions the app uses, and
 * a simplified version of what they do. The real rules are tested against the real SQL.
 */

export type Row = Record<string, unknown>;
type DbError = { code: string; message: string };
type Reply = { data: unknown; error: DbError | null };

export type Seed = {
  categories?: Row[];
  accounts?: Row[];
  endings?: Row[];
  /** What each category spent in a month, by `${month}|${categoryId}`; a change of category moves it. */
  spent?: Record<string, number>;
  /** Budgets already written, by the same key. */
  budgets?: Record<string, number>;
  /** Balances already written, as the database returns them. */
  balances?: Row[];
  /** Rates already written, by month. */
  rates?: Record<string, number>;
  held?: number;
  missingRate?: boolean;
  /**
   * Rows of fin_movements, later ones written later. Only the three detail reads look at them:
   * the summary and the balances are what `spent` and `balances` say.
   */
  movements?: Row[];
  rules?: Row[];
  /** The row of fin_settings; none means nothing was saved. */
  settings?: Row;
  /** What fin_mail_status answers over a mailbox that was never connected. */
  mail?: Row;
};

export const CONNECTION_ERROR: DbError = { code: '', message: 'TypeError: Failed to fetch' };

export function createFakeDb(seed: Seed = {}) {
  const tables: Record<string, Row[]> = {
    fin_categories: (seed.categories ?? []).map((row, i) => ({ role: null, position: i + 1, archived_at: null, ...row })),
    fin_accounts: (seed.accounts ?? []).map((row) => ({
      bank: '',
      kind: 'debit',
      has_usd_line: false,
      limit_dop: null,
      limit_usd: null,
      closing_day: null,
      payment_day: null,
      note: '',
      archived_at: null,
      ...row,
    })),
    fin_account_endings: (seed.endings ?? []).map((row) => ({ ...row })),
  };
  const budgets = Object.entries(seed.budgets ?? {}).map(([key, amount]) => {
    const [month, category] = key.split('|') as [string, string];
    return { category, month, amount };
  });
  const rates = Object.entries(seed.rates ?? {}).map(([month, rate]) => ({ month, rate }));
  tables.fin_rates = rates;
  tables.fin_rules = (seed.rules ?? []).map((row) => ({ ...row }));
  tables.fin_settings = seed.settings ? [{ ...seed.settings }] : [];
  const mail: Row = { connected: false, last_read_at: null, last_email_at: null, late: false, silent: false, unread_total: 0, unread_recent: false, unread: [], ...seed.mail };
  let keys = 0;
  const balances: Row[] = (seed.balances ?? []).map((row) => ({ ...row }));
  let ids = 0;
  const movements: Row[] = (seed.movements ?? []).map((row) => ({ ...row }));
  const spentBy: Record<string, number> = { ...seed.spent };

  /** Every query and function call, in the order they were sent. */
  const calls: { name: string; args?: Row }[] = [];
  const failures: { name: string; error: DbError; times: number; applied: boolean }[] = [];
  const holds = new Map<string, (() => void)[]>();

  function answer(name: string, args: Row | undefined, work: () => unknown): Promise<Reply> {
    calls.push(args ? { name, args } : { name });
    const failure = failures.find((f) => f.name === name && f.times > 0);
    let reply: Reply;
    if (failure) {
      failure.times -= 1;
      if (failure.applied) work();
      reply = { data: null, error: failure.error };
    } else {
      // Worked out when asked, so a held answer is as old as its request.
      try {
        reply = { data: structuredClone(work() ?? null), error: null };
      } catch (error) {
        reply = { data: null, error: error as DbError };
      }
    }
    const held = holds.get(name);
    if (!held) return Promise.resolve(reply);
    return new Promise((resolve) => held.push(() => resolve(reply)));
  }

  /** Sent only when awaited, like a query of the real client. */
  const lazy = (send: () => Promise<Reply>) => ({
    then: (done: (reply: Reply) => unknown, failed?: (error: unknown) => unknown) => send().then(done, failed),
  });

  function from(table: string) {
    let columns: string[] = [];
    let sort = '';
    let most = Infinity;
    let above: [string, string] | null = null;
    const query = {
      select(list: string) {
        columns = list.split(',').map((c) => c.trim());
        return query;
      },
      order(column: string) {
        sort = column;
        return query;
      },
      gt(column: string, value: string) {
        above = [column, value];
        return query;
      },
      limit(count: number) {
        most = count;
        return query;
      },
      ...lazy(() =>
        answer(table, undefined, () =>
          tables[table]!
            .filter((row) => !above || (row[above[0]] as string) > above[1])
            .sort((a, b) => (a[sort]! < b[sort]! ? -1 : a[sort]! > b[sort]! ? 1 : 0))
            .slice(0, most)
            .map((row) => Object.fromEntries(columns.map((c) => [c, row[c] ?? null]))),
        ),
      ),
    };
    return query;
  }

  const latest = <T extends { month: string }>(list: T[], month: string) =>
    list.filter((item) => item.month <= month).sort((a, b) => (a.month < b.month ? -1 : 1)).at(-1);

  function summary(month: string) {
    const categories = tables.fin_categories!.map((c) => ({
      id: c.id as string | null,
      name: c.name,
      icon: c.icon,
      archived: c.archived_at !== null,
      budget: latest(budgets.filter((b) => b.category === c.id), month)?.amount ?? 0,
      spent: spentBy[`${month}|${String(c.id)}`] ?? 0,
    })).filter((c) => !c.archived || c.budget > 0 || c.spent !== 0);
    const loose = spentBy[`${month}|null`];
    if (loose !== undefined) {
      categories.push({ id: null, name: 'Sin categoría', icon: 'estrella', archived: false, budget: 0, spent: loose });
    }
    const budget = categories.reduce((sum, c) => sum + c.budget, 0);
    const spent = categories.reduce((sum, c) => sum + c.spent, 0);
    return {
      month,
      // Before the first rate, the first one.
      usd_rate: (latest(rates, month) ?? [...rates].sort((a, b) => (a.month < b.month ? -1 : 1))[0])?.rate ?? null,
      budget,
      spent,
      left: budget - spent,
      income: 0,
      held: seed.held ?? 0,
      missing_rate: seed.missingRate ?? false,
      categories,
    };
  }

  const cents = (value: number) => Math.round(value * 100) / 100;
  const total = <T>(list: T[], of: (item: T) => number) => cents(list.reduce((sum, item) => sum + of(item), 0));
  const order = (a: number | string, b: number | string) => (a < b ? -1 : a > b ? 1 : 0);

  /** A movement with what the database works out about it. */
  function worked(row: Row) {
    const m: Row = {
      occurred_at: null,
      merchant: '',
      currency: 'DOP',
      usd_rate: null,
      category_id: null,
      own_percent: 100,
      account_id: null,
      status: 'counted',
      source: 'manual',
      estimated: false,
      note: '',
      ...row,
    };
    const month = `${String(m.occurred_on).slice(0, 7)}-01`;
    const first = [...rates].sort((a, b) => order(a.month, b.month))[0];
    const usd = m.currency === 'USD';
    const rate = usd ? ((m.usd_rate as number | null) ?? (latest(rates, month) ?? first)?.rate ?? null) : null;
    const amount = m.amount as number;
    const pesos = usd ? (rate === null ? null : cents(amount * rate)) : amount;
    const own = pesos === null ? null : cents((pesos * (m.own_percent as number)) / 100) * (m.type === 'refund' ? -1 : 1);
    const debts = m.type === 'debt_payment' && m.category_id === null;
    const category = (debts ? tables.fin_categories!.find((c) => c.role === 'debts')?.id : m.category_id) ?? null;
    return { m, month, rate, pesos, own, category: category as string | null };
  }

  const spendingMovements = () =>
    movements.map(worked).filter(({ m }) => ['expense', 'refund', 'debt_payment'].includes(m.type as string));

  /** What each category spent from `from` to the day before `until`. */
  function spending(from: string, until: string) {
    const counted = spendingMovements().filter(
      ({ m }) => m.status === 'counted' && (m.occurred_on as string) >= from && (m.occurred_on as string) < until,
    );
    return [...new Set(counted.map((x) => x.category))].map((id) => {
      const own = counted.filter((x) => x.category === id);
      const c = tables.fin_categories!.find((row) => row.id === id);
      return {
        id,
        name: (c?.name ?? 'Sin categoría') as string,
        icon: (c?.icon ?? 'estrella') as string,
        archived: c !== undefined && c.archived_at !== null,
        // What has none goes last.
        position: (c?.position ?? Infinity) as number,
        spent: total(own, (x) => x.own ?? 0),
        missingRate: own.some((x) => x.own === null),
      };
    });
  }

  const refuse = (message: string) => {
    throw { code: 'P0001', message };
  };
  const firstDay = (month: string) => {
    if (!/^\d{4}-\d\d-01$/.test(month)) refuse('invalid_month');
  };

  function categoryMovements(month: string, category: string | null) {
    firstDay(month);
    if (category !== null && !tables.fin_categories!.some((c) => c.id === category)) {
      refuse('not_found');
    }
    return (
      spendingMovements()
        .filter((x) => x.month === month && x.category === category && x.m.status !== 'discarded')
        // The last written first, among those of the same moment.
        .reverse()
        .sort((a, b) => {
          const time = (x: typeof a) => (x.m.occurred_at ? Date.parse(x.m.occurred_at as string) : -Infinity);
          return order(b.m.occurred_on as string, a.m.occurred_on as string) || order(time(b), time(a));
        })
        .map(({ m, rate, pesos, own }) => ({
          id: m.id,
          occurred_on: m.occurred_on,
          occurred_at: m.occurred_at,
          type: m.type,
          merchant: m.merchant,
          amount: m.amount,
          currency: m.currency,
          usd_rate: rate,
          pesos,
          own_percent: m.own_percent,
          own_pesos: own,
          account_id: m.account_id,
          status: m.status,
          source: m.source,
          estimated: m.estimated,
          note: m.note,
        }))
    );
  }

  function comparison(month: string) {
    firstDay(month);
    const previous = addMonths(month, -1);
    let until = month;
    let through: number | null = null;
    if (month === currentMonth()) {
      through = Number(currentDay().slice(8));
      const lastDay = Number(new Date(Date.parse(addMonths(month, 1)) - 86_400_000).toISOString().slice(8, 10));
      const next = `${previous.slice(0, 8)}${String(through + 1).padStart(2, '0')}`;
      // On the last day of the month the previous one counts whole; so does a shorter one.
      if (through !== lastDay && next < month) until = next;
    }
    const now = spending(month, addMonths(month, 1));
    const before = spending(previous, until);
    const categories = [...now, ...before.filter((b) => !now.some((n) => n.id === b.id))]
      .sort((a, b) => order(a.position, b.position))
      .map(({ id, name, icon, archived }) => ({
        id,
        name,
        icon,
        archived,
        current: now.find((c) => c.id === id)?.spent ?? 0,
        previous: before.find((c) => c.id === id)?.spent ?? 0,
      }));
    return {
      month,
      previous,
      through_day: through,
      current_total: total(categories, (c) => c.current),
      previous_total: total(categories, (c) => c.previous),
      previous_full_total: total(spending(previous, month), (c) => c.spent),
      missing_rate: [...now, ...before].some((c) => c.missingRate),
      categories: categories.filter((c) => c.current !== 0 || c.previous !== 0),
    };
  }

  function top(month: string, count: number) {
    firstDay(month);
    if (!(count >= 1 && count <= 20)) refuse('invalid_amount');
    const all = spending(month, addMonths(month, 1));
    const ranked = all
      .filter((c) => c.spent > 0)
      .sort((a, b) => b.spent - a.spent || order(a.position, b.position));
    return {
      total_positive: total(ranked, (c) => c.spent),
      refunds: total(all.filter((c) => c.spent < 0), (c) => c.spent),
      others: total(ranked.slice(count), (c) => c.spent),
      others_count: ranked.slice(count).length,
      top: ranked.slice(0, count).map(({ id, name, icon, spent }) => ({ id, name, icon, spent })),
    };
  }

  function movementReviews(month: string, category: string | null) {
    return categoryMovements(month, category)
      .map(({ id }) => movements.find((m) => m.id === id)!)
      .map((m) => ({ id: m.id, review: m.review ?? [], ending: m.ending ?? null, to_ending: null }))
      .filter((m) => (m.review as string[]).length > 0 || m.ending !== null);
  }

  function setMovementCategory({ p_movement, p_category, p_always }: Row) {
    const row = movements.find((m) => m.id === p_movement);
    if (!row) refuse('not_found');
    const before = worked(row!);
    if (!['expense', 'refund', 'debt_payment'].includes(row!.type as string)) refuse('invalid_type');
    if (p_category !== null) {
      const chosen = tables.fin_categories!.find((c) => c.id === p_category);
      if (!chosen) refuse('not_found');
      if (chosen!.archived_at !== null) refuse('category_archived');
    }
    if (p_always && p_category === null) refuse('missing_value');
    const merchant = String(row!.merchant ?? '').trim().slice(0, 60).trim();
    // Refused before anything changes, as the transaction would undo it.
    if (p_always && plainText(merchant).length < 2) refuse('invalid_merchant');

    row!.category_id = p_category;
    row!.review = ((row!.review ?? []) as string[]).filter((r) => r !== 'category' && r !== 'refund');
    const after = worked(row!);
    // Only what the summary was told of is moved between categories.
    const from = `${before.month}|${String(before.category)}`;
    if (before.m.status === 'counted' && before.own !== null && from in spentBy) {
      spentBy[from] = cents(spentBy[from]! - before.own);
      if (before.category === null && spentBy[from] === 0) delete spentBy[from];
      const to = `${after.month}|${String(after.category)}`;
      spentBy[to] = cents((spentBy[to] ?? 0) + before.own);
    }
    if (p_always) {
      const rule = tables.fin_rules!.find((r) => plainText(r.contains as string) === plainText(merchant));
      if (rule) rule.category_id = p_category;
      else tables.fin_rules!.push({ id: `rule-${++ids}`, contains: merchant, category_id: p_category });
    }
  }

  const find = (table: string, id: unknown) => tables[table]!.find((row) => row.id === id)!;

  const functions: Record<string, (args: Row) => unknown> = {
    fin_start: () => null,
    fin_mail_status: () => mail,
    fin_create_ingest_key: () => {
      mail.connected = true;
      return `clave-inventada-${++keys}`;
    },
    fin_revoke_ingest_key: () => {
      Object.assign(mail, { connected: false, late: false, silent: false });
    },
    fin_save_rule: ({ p_id, p_contains, p_category }) => {
      const row = { contains: p_contains, category_id: p_category };
      if (p_id) Object.assign(find('fin_rules', p_id), row);
      else tables.fin_rules!.push({ id: `rule-${++ids}`, ...row });
    },
    fin_delete_rule: ({ p_id }) => {
      tables.fin_rules = tables.fin_rules!.filter((r) => r.id !== p_id);
    },
    fin_save_settings: ({ p_payroll, p_high, p_holder, p_summary }) => {
      tables.fin_settings = [
        {
          payroll_amount: p_payroll === null ? null : Number(p_payroll),
          high_amount: Number(p_high),
          holder_name: p_holder,
          summary_email: p_summary,
        },
      ];
    },
    fin_month_summary: ({ p_month }) => summary(p_month as string),
    fin_category_movements: ({ p_month, p_category }) => categoryMovements(p_month as string, p_category as string | null),
    fin_movement_reviews: ({ p_month, p_category }) => movementReviews(p_month as string, p_category as string | null),
    fin_set_movement_category: setMovementCategory,
    fin_month_comparison: ({ p_month }) => comparison(p_month as string),
    fin_month_top: ({ p_month, p_top }) => top(p_month as string, p_top as number),
    // Without a dollar line its balance is not returned.
    fin_account_balances: () =>
      balances.filter((b) => b.currency === 'DOP' || find('fin_accounts', b.account_id).has_usd_line),
    fin_save_category: ({ p_id, p_name, p_icon }) => {
      if (p_id) Object.assign(find('fin_categories', p_id), { name: p_name, icon: p_icon });
      else {
        const position = tables.fin_categories!.length + 1;
        tables.fin_categories!.push({ id: `cat-${++ids}`, name: p_name, icon: p_icon, role: null, position, archived_at: null });
      }
    },
    fin_archive_category: ({ p_id, p_archived }) => {
      find('fin_categories', p_id).archived_at = p_archived ? '2027-01-01T00:00:00Z' : null;
    },
    fin_save_account: (args) => {
      const id = (args.p_id as string | null) ?? `acc-${++ids}`;
      const row = {
        id,
        name: args.p_name,
        bank: args.p_bank,
        kind: args.p_kind,
        has_usd_line: args.p_has_usd_line,
        limit_dop: args.p_limit_dop === null ? null : Number(args.p_limit_dop),
        limit_usd: args.p_limit_usd === null ? null : Number(args.p_limit_usd),
        closing_day: args.p_closing_day,
        payment_day: args.p_payment_day,
        note: args.p_note,
      };
      if (args.p_id) Object.assign(find('fin_accounts', id), row);
      else tables.fin_accounts!.push({ ...row, archived_at: null });
      tables.fin_account_endings = [
        ...tables.fin_account_endings!.filter((e) => e.account_id !== id),
        ...(args.p_endings as string[]).map((ending) => ({ account_id: id, ending })),
      ];
      return id;
    },
    fin_archive_account: ({ p_id, p_archived }) => {
      find('fin_accounts', p_id).archived_at = p_archived ? '2027-01-01T00:00:00Z' : null;
    },
    fin_set_balance: ({ p_account, p_currency, p_amount }) => {
      const i = balances.findIndex((b) => b.account_id === p_account && b.currency === p_currency);
      const row = {
        account_id: p_account,
        currency: p_currency,
        balance: Number(p_amount),
        noted_at: '2027-01-20T16:00:00+00:00',
        missing_rate: false,
      };
      if (i < 0) balances.push(row);
      else balances[i] = row;
    },
    fin_set_budget: ({ p_category, p_month, p_amount }) => {
      budgets.push({ category: p_category as string, month: p_month as string, amount: Number(p_amount) });
    },
    fin_set_rate: ({ p_month, p_rate }) => {
      const i = rates.findIndex((r) => r.month === p_month);
      if (i >= 0) rates.splice(i, 1);
      rates.push({ month: p_month as string, rate: Number(p_rate) });
    },
  };

  const rpc = (name: string, args?: Row) =>
    lazy(() => {
      const work = functions[name];
      if (!work) throw new Error(`The fake database has no ${name}`);
      return answer(name, args, () => work(args ?? {}));
    });

  return {
    client: { from, rpc } as unknown as DataClient,
    calls,
    /** The list the detail reads look at: a test may add to it. */
    movements,
    /** The names of the calls, from `start` on. */
    names: (start = 0) => calls.slice(start).map((call) => call.name),
    /** The next `times` calls of this table or function answer with an error. */
    fail(name: string, error: DbError = CONNECTION_ERROR, times = 1) {
      failures.push({ name, error, times, applied: false });
    },
    /** The next call does its work and then answers with an error: the answer was lost on the way. */
    lose(name: string, error: DbError = CONNECTION_ERROR) {
      failures.push({ name, error, times: 1, applied: true });
    },
    /** From now on the answers of `name` wait to be released. */
    hold(name: string) {
      const held: (() => void)[] = [];
      holds.set(name, held);
      return {
        /** How many answers are waiting. */
        waiting: () => held.length,
        /** Releases one, by its place in the waiting line. */
        release: (place = 0) => held.splice(place, 1)[0]!(),
        /** Releases them all and holds no more. */
        stop() {
          holds.delete(name);
          held.splice(0).forEach((send) => send());
        },
      };
    },
  };
}
