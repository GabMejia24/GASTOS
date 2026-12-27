import type { DataClient } from '@/finance/api';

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
  /** What each category spent in a month, by `${month}|${categoryId}`. */
  spent?: Record<string, number>;
  /** Budgets already written, by the same key. */
  budgets?: Record<string, number>;
  /** Balances already written, as the database returns them. */
  balances?: Row[];
  /** Rates already written, by month. */
  rates?: Record<string, number>;
  held?: number;
  missingRate?: boolean;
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
    fin_account_endings: [...(seed.endings ?? [])],
  };
  const budgets = Object.entries(seed.budgets ?? {}).map(([key, amount]) => {
    const [month, category] = key.split('|') as [string, string];
    return { category, month, amount };
  });
  const rates = Object.entries(seed.rates ?? {}).map(([month, rate]) => ({ month, rate }));
  tables.fin_rates = rates;
  const balances: Row[] = [...(seed.balances ?? [])];
  let ids = 0;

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
      reply = { data: structuredClone(work() ?? null), error: null };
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
      spent: seed.spent?.[`${month}|${String(c.id)}`] ?? 0,
    })).filter((c) => !c.archived || c.budget > 0 || c.spent !== 0);
    const loose = seed.spent?.[`${month}|null`];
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

  const find = (table: string, id: unknown) => tables[table]!.find((row) => row.id === id)!;

  const functions: Record<string, (args: Row) => unknown> = {
    fin_start: () => null,
    fin_month_summary: ({ p_month }) => summary(p_month as string),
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
