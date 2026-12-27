// SEED=1 of devServer.ts: two months of a made-up household.
import type { PGlite } from '@electric-sql/pglite';

/** "Today" when SEED=1 comes without FAKE_NOW: the movements lead up to it. */
export const SEED_NOW = '2027-01-20T12:00:00-04:00';

/** When the demo balances were written: later movements change them. */
const BALANCES_AT = '2027-01-05T12:00:00-04:00';

export async function seedDemo(db: PGlite, userId: string): Promise<void> {
  /** Calls a function of the app as the signed-in user. */
  async function call(name: string, ...args: unknown[]): Promise<string> {
    return db.transaction(async (tx) => {
      await tx.query("select set_config('request.jwt.claims', $1, true)", [
        JSON.stringify({ sub: userId, role: 'authenticated' }),
      ]);
      await tx.exec('set local role authenticated');
      const placeholders = args.map((_, i) => `$${i + 1}`).join(', ');
      const { rows } = await tx.query<{ v: string }>(`select public.${name}(${placeholders}) as v`, args);
      return rows[0]!.v;
    });
  }

  // The functions read the clock, so it stands still while they set things up.
  const clock = await db.query<{ definition: string }>(
    "select pg_get_functiondef('public.fin_now()'::regprocedure) as definition",
  );
  await db.exec(`create or replace function public.fin_now() returns timestamptz
    language sql stable set search_path = '' as $$ select '${BALANCES_AT}'::timestamptz $$`);

  await call('fin_start');
  const { rows: categories } = await db.query<{ id: string; name: string }>(
    'select id, name from public.fin_categories where user_id = $1',
    [userId],
  );
  const category = (name: string) => categories.find((c) => c.name === name)!.id;

  // From December, so the previous month has budgets too.
  const budgets: [string, number][] = [
    ['Comida', 10000],
    ['Hogar', 8000],
    ['Transporte', 4000],
    ['Suscripciones', 1500],
    ['Ocio', 3000],
    ['Compras', 5000],
    ['Vida social', 3000],
    ['Comisiones', 500],
    ['Deudas', 5000],
  ];
  for (const [name, amount] of budgets) await call('fin_set_budget', category(name), '2026-12-01', amount);
  await call('fin_set_rate', '2027-01-01', 60);

  // Name, bank, kind, endings, dollar line, both limits, closing and payment days.
  const account = (...values: unknown[]) => call('fin_save_account', null, ...values, '');
  const first = await account('Tarjeta Uno', 'Banco Uno', 'credit', ['0042'], true, 50000, 1000, 15, 5);
  const second = await account('Tarjeta Dos', 'Banco Dos', 'credit', ['2222'], false, 30000, null, 25, 15);
  const debit = await account('Cuenta Uno', 'Banco Uno', 'debit', ['3333'], false, null, null, null, null);
  const cash = await account('Efectivo', '', 'cash', [], false, null, null, null, null);

  await call('fin_set_balance', first, 'DOP', 10000);
  await call('fin_set_balance', first, 'USD', 100);
  await call('fin_set_balance', second, 'DOP', 5000);
  await call('fin_set_balance', debit, 'DOP', 40000);
  await call('fin_set_balance', cash, 'DOP', 2000);

  await db.exec(clock.rows[0]!.definition);

  // The app cannot write movements yet, so they go straight into the table.
  // `time` is that of Santo Domingo; null when it is not known.
  async function movement(
    occurred_on: string,
    time: string | null,
    type: string,
    merchant: string,
    amount: number,
    account_id: string,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    const occurred_at = time && `${occurred_on}T${time}:00-04:00`;
    const row = { user_id: userId, occurred_on, occurred_at, type, merchant, amount, currency: 'DOP', account_id, ...extra };
    const columns = Object.keys(row);
    await db.query(
      `insert into public.fin_movements (${columns.join(', ')})
       values (${columns.map((_, i) => `$${i + 1}`).join(', ')})`,
      Object.values(row),
    );
  }
  const inCategory = (name: string) => ({ category_id: category(name) });

  await movement('2026-12-05', '10:15', 'expense', 'Supermercado Uno', 8000, first, inCategory('Comida'));
  await movement('2026-12-10', '16:40', 'expense', 'Tienda Hogar', 5000, debit, inCategory('Hogar'));
  await movement('2026-12-15', '07:50', 'expense', 'Estación Uno', 2000, second, inCategory('Transporte'));
  await movement('2026-12-20', null, 'income', 'Empresa Uno', 50000, debit);
  await movement('2026-12-22', null, 'expense', 'Cine Uno', 1000, cash, inCategory('Ocio'));

  await movement('2027-01-01', null, 'income', 'Empresa Uno', 50000, debit);
  await movement('2027-01-02', '11:20', 'expense', 'Tienda Hogar', 5000, debit, {
    ...inCategory('Hogar'),
    note: 'Cortinas de la sala',
  });
  // 2,500 pesos, at the rate the bank charged that day.
  await movement('2027-01-03', '15:05', 'expense', 'Tienda Uno', 40, first, {
    ...inCategory('Compras'),
    currency: 'USD',
    usd_rate: 62.5,
  });
  await movement('2027-01-04', '18:30', 'expense', 'Supermercado Uno', 2000, first, {
    ...inCategory('Comida'),
    note: 'Compra de la quincena',
  });
  await movement('2027-01-06', '08:10', 'expense', 'Mercado Dos', 1800, first, inCategory('Comida'));
  await movement('2027-01-06', '20:45', 'expense', 'Restaurante Dos', 700, first, {
    ...inCategory('Comida'),
    note: 'Cena en familia',
  });
  await movement('2027-01-07', '07:35', 'expense', 'Estación Uno', 1500, second, inCategory('Transporte'));
  // At the rate of the month.
  await movement('2027-01-08', '00:05', 'expense', 'Servicio Uno', 10, first, {
    ...inCategory('Suscripciones'),
    currency: 'USD',
  });
  await movement('2027-01-09', '21:00', 'expense', 'Cine Uno', 2000, second, inCategory('Ocio'));
  await movement('2027-01-10', '13:25', 'expense', 'Restaurante Uno', 4000, second, {
    ...inCategory('Vida social'),
    own_percent: 50,
    note: 'A medias',
  });
  await movement('2027-01-11', null, 'debt_payment', 'Préstamo Uno', 3000, debit);
  await movement('2027-01-12', '09:00', 'own', 'Pago de tarjeta', 5000, debit, { to_account_id: first });
  await movement('2027-01-12', '12:15', 'expense', 'Cafetería Uno', 500, first, inCategory('Comida'));
  await movement('2027-01-13', null, 'savings', 'Ahorro del mes', 5000, debit);
  await movement('2027-01-14', '17:55', 'expense', 'Tienda Dos', 2000, first, {
    ...inCategory('Compras'),
    status: 'held',
    note: 'Por confirmar',
  });
  await movement('2027-01-15', null, 'expense', 'Comercio Uno', 500, cash);
  await movement('2027-01-16', '10:40', 'refund', 'Tienda Uno', 500, second, {
    ...inCategory('Compras'),
    note: 'Devolución de una prenda',
  });
  await movement('2027-01-17', null, 'expense', 'Banco Uno', 100, debit, inCategory('Comisiones'));
  // Takes Ocio over its budget.
  await movement('2027-01-18', '19:30', 'expense', 'Teatro Uno', 1500, second, inCategory('Ocio'));
  await movement('2027-01-19', '13:10', 'expense', 'Comida Uno', 1000, cash, inCategory('Comida'));
}
