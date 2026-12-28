// The request of finance-ingest: what it accepts, what it answers and what it
// logs; at the end, against the real migrations.
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from 'vitest';
import { type Deps, handle } from '../functions/finance-ingest/handler.ts';
import { hashKey } from '../functions/finance-ingest/logic.ts';
import { insert, run, today, useDb, USER_A } from './helpers';

const KEY = '0123456789abcdef'.repeat(4);
const HASH = createHash('sha256').update(KEY, 'utf8').digest('hex');
const RESULT = { saved: 1, repeated: 0, pending: 2, summary: true };

const item = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  email_id: 'correo-inventado-1',
  position: 0,
  received_at: '2027-01-05T12:00:00-04:00',
  bank: 'Banco Uno',
  kind: 'purchase',
  occurred_on: '2027-01-05',
  ending: '0014',
  to_ending: null,
  merchant: 'Colmado Uno',
  amount: '4321.09',
  currency: 'DOP',
  ...over,
});

function fakeDeps(ingest: Deps['ingest'] = async () => RESULT) {
  return { ingest: vi.fn(ingest) };
}

interface Options {
  method?: string;
  key?: string | null;
  headers?: Record<string, string>;
}

function request(body: unknown, { method = 'POST', key = KEY, headers = {} }: Options = {}): Request {
  const raw = typeof body === 'string' || body instanceof Uint8Array || body instanceof ReadableStream;
  return new Request('https://example.test/finance-ingest', {
    method,
    headers: { ...(key === null ? {} : { 'x-ingest-key': key }), ...headers },
    ...(method === 'GET' ? {} : { body: (raw ? body : JSON.stringify(body)) as string, duplex: 'half' }),
  });
}

let logs: MockInstance[] = [];
beforeEach(() => {
  logs = (['log', 'info', 'warn', 'error', 'debug'] as const).map((level) =>
    vi.spyOn(console, level).mockImplementation(() => {}),
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});
const logged = () => logs.flatMap((spy) => spy.mock.calls.map((call) => call.join(' '))).join('\n');

async function answer(deps: Deps, req: Request) {
  const response = await handle(req, deps);
  return { status: response.status, body: (await response.json()) as unknown, headers: response.headers };
}

/** The items that reached the database. */
const sent = (deps: ReturnType<typeof fakeDeps>) => deps.ingest.mock.calls[0]![1];

describe('finance-ingest', () => {
  it('passes the hash of the key and the items, and answers with what was done', async () => {
    const deps = fakeDeps();
    const got = await answer(deps, request({ items: [item()] }));
    expect(got).toMatchObject({ status: 200, body: RESULT });
    expect(deps.ingest.mock.calls).toEqual([[HASH, [item()]]]);
  });

  it('hashes as lowercase hex SHA-256 of the UTF-8 text', async () => {
    expect(await hashKey('clave ñ')).toBe(createHash('sha256').update('clave ñ', 'utf8').digest('hex'));
  });

  it('accepts an empty list', async () => {
    const deps = fakeDeps();
    expect((await answer(deps, request({ items: [] }))).status).toBe(200);
    expect(sent(deps)).toEqual([]);
  });

  it('answers only POST, and sends no CORS headers', async () => {
    const deps = fakeDeps();
    for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
      const got = await answer(deps, request({ items: [] }, { method, key: null }));
      expect(got, method).toMatchObject({ status: 405, body: { error: 'method_not_allowed' } });
      expect([...got.headers.keys()].filter((h) => h.startsWith('access-control'))).toEqual([]);
    }
    expect(deps.ingest).not.toHaveBeenCalled();
  });

  it('answers a missing or odd key like a wrong one, without the database', async () => {
    const deps = fakeDeps();
    for (const key of [null, '', 'abc', KEY.toUpperCase(), `${KEY}0`, KEY.slice(1), 'g'.repeat(64)]) {
      const got = await answer(deps, request('not even json', { key }));
      expect(got, String(key)).toMatchObject({ status: 401, body: { error: 'unauthorized' } });
    }
    expect(deps.ingest).not.toHaveBeenCalled();

    const unknown = fakeDeps(async () => {
      throw Object.assign(new Error('invalid_key'), { code: 'P0001' });
    });
    expect(await answer(unknown, request({ items: [] }))).toMatchObject({ status: 401, body: { error: 'unauthorized' } });
  });

  it('refuses a body over 64 KB, whatever Content-Length says', async () => {
    const deps = fakeDeps();
    const padded = (bytes: number) => '{"items":[]}'.padEnd(bytes, ' ');
    expect((await answer(deps, request(padded(65_536)))).status).toBe(200);
    for (const req of [
      request(padded(65_537)),
      request(padded(65_537), { headers: { 'content-length': '10' } }),
      request('{"items":[]}', { headers: { 'content-length': '70000' } }),
      // Under 64 K characters, over 64 KB.
      request({ items: [item({ merchant: 'ñ'.repeat(40_000) })] }),
    ]) {
      expect(await answer(deps, req)).toMatchObject({ status: 413, body: { error: 'too_large' } });
    }
    expect(deps.ingest).toHaveBeenCalledTimes(1);
  });

  it('stops reading a body once it is too long', async () => {
    let pulled = 0;
    const endless = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(16_384).fill(32));
      },
    });
    expect((await answer(fakeDeps(), request(endless))).status).toBe(413);
    expect(pulled).toBeLessThan(10);
  });

  it('refuses more than 100 items', async () => {
    const deps = fakeDeps();
    const many = (n: number) => ({ items: Array.from({ length: n }, (_, position) => item({ position })) });
    expect((await answer(deps, request(many(100)))).status).toBe(200);
    expect(await answer(deps, request(many(101)))).toMatchObject({ status: 413, body: { error: 'too_many_items' } });
    expect(deps.ingest).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nothing', ''],
    ['no JSON', '{"items":['],
    ['a list', '[]'],
    ['null', 'null'],
    ['a text', '"items"'],
    ['no items', {}],
    ['items that are not a list', { items: {} }],
    ['an unknown field beside items', { items: [], source: 'x' }],
    ['an item that is not an object', { items: [item(), 'x'] }],
    ['a null item', { items: [null] }],
    ['a list as item', { items: [[]] }],
    ['the body of an email', { items: [item({ body: 'x' })] }],
    ['its subject', { items: [item({ subject: 'x' })] }],
    ['a __proto__ field', '{"items":[{"email_id":"a","position":0,"__proto__":{}}]}'],
    ['no email_id', { items: [item({ email_id: undefined })] }],
    ['a null email_id', { items: [item({ email_id: null })] }],
    ['a number as email_id', { items: [item({ email_id: 7 })] }],
    ['no position', { items: [item({ position: undefined })] }],
    ['an empty email_id', { items: [item({ email_id: '' })] }],
    ['an email_id of spaces', { items: [item({ email_id: '   ' })] }],
    ['an email_id of hard spaces', { items: [item({ email_id: '\u00a0' })] }],
    ['an email_id of NUL only', { items: [item({ email_id: '\u0000' })] }],
    ['an email_id of 201 characters', { items: [item({ email_id: 'a'.repeat(201) })] }],
    ['a position too large to store', { items: [item({ position: 1_000_000 })] }],
    ['a text position', { items: [item({ position: '0' })] }],
    ['a negative position', { items: [item({ position: -1 })] }],
    ['a fraction as position', { items: [item({ position: 1.5 })] }],
    ['a number as amount', { items: [item({ amount: 100 })] }],
    ['a number as ending', { items: [item({ ending: 14 })] }],
    ['an object as merchant', { items: [item({ merchant: {} })] }],
    ['a list as kind', { items: [item({ kind: ['purchase'] })] }],
  ])('refuses %s', async (_, body) => {
    const deps = fakeDeps();
    expect(await answer(deps, request(body))).toMatchObject({ status: 400, body: { error: 'bad_request' } });
    expect(deps.ingest).not.toHaveBeenCalled();
  });

  it('leaves bad values of the right type, and absent fields, to the database', async () => {
    const deps = fakeDeps();
    const items = [
      item({ amount: 'mucho', currency: 'XXX', occurred_on: '2027-99-99', received_at: '', kind: 'otro' }),
      { email_id: 'a'.repeat(200), position: 999_999 },
    ];
    expect((await answer(deps, request({ items }))).status).toBe(200);
    expect(sent(deps)).toEqual(items);
  });

  it('measures the email_id once cleaned', async () => {
    const deps = fakeDeps();
    await answer(deps, request({ items: [item({ email_id: `${'a'.repeat(200)}\u0000` })] }));
    expect(sent(deps)).toEqual([item({ email_id: 'a'.repeat(200) })]);
  });

  it.each([
    ['rejects', () => Promise.reject(new Error('no'))],
    ['never settles', () => new Promise<void>(() => {})],
  ])('answers 413 though cancelling the body %s', async (_, cancel) => {
    const long = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.enqueue(new Uint8Array(65_537)),
      cancel,
    });
    expect(await answer(fakeDeps(), request(long))).toMatchObject({ status: 413, body: { error: 'too_large' } });
  });

  it('gives up on a body that does not arrive in 10 seconds', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const stalled = new ReadableStream<Uint8Array>({
      start: (controller) => controller.enqueue(new TextEncoder().encode('{"items":')),
      cancel,
    });
    const deps = fakeDeps();
    let got: unknown;
    const done = answer(deps, request(stalled)).then((value) => (got = value));
    await vi.advanceTimersByTimeAsync(9_999);
    expect(got).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(got).toMatchObject({ status: 408, body: { error: 'timeout' } });
    expect(cancel).toHaveBeenCalled();
    expect(deps.ingest).not.toHaveBeenCalled();
    expect(logged()).toBe('finance-ingest: timeout');
  });

  it('leaves no timer behind once the body is read', async () => {
    vi.useFakeTimers();
    await answer(fakeDeps(), request({ items: [] }));
    expect(vi.getTimerCount()).toBe(0);
  });

  it('tells a body that could not be read from a database failure', async () => {
    const broken = new ReadableStream<Uint8Array>({
      pull: (controller) => controller.error(new Error(`Colmado Uno ${KEY}`)),
    });
    const deps = fakeDeps();
    expect(await answer(deps, request(broken))).toMatchObject({ status: 503, body: { error: 'body_unreadable' } });
    expect(deps.ingest).not.toHaveBeenCalled();
    expect(logged()).toBe('finance-ingest: body_unreadable');
  });

  it('cleans what PostgreSQL would refuse in any text', async () => {
    const deps = fakeDeps();
    const dirty = item({ email_id: 'a\u0000b', merchant: 'Col\u0000mado \ud800 \udc00 🛒', bank: '\udfff' });
    await answer(deps, request({ items: [dirty] }));
    expect(sent(deps)).toEqual([item({ email_id: 'ab', merchant: 'Colmado \ufffd \ufffd 🛒', bank: '\ufffd' })]);
  });

  it('answers 503 when the database fails, and logs only its code', async () => {
    const deps = fakeDeps(async () => {
      throw Object.assign(new Error(`Colmado Uno 4321.09 ${HASH}`), { code: '57014' });
    });
    expect(await answer(deps, request({ items: [item()] }))).toMatchObject({
      status: 503,
      body: { error: 'unavailable' },
    });
    expect(logged()).toBe('finance-ingest: unavailable items=1 code=57014');
  });

  it('does not take any other error that says invalid_key for one', async () => {
    const deps = fakeDeps(async () => {
      throw new Error('invalid_key');
    });
    expect((await answer(deps, request({ items: [] }))).status).toBe(503);
  });

  it('logs the outcome and the counts, never the key or the data', async () => {
    await answer(fakeDeps(), request({ items: [item()] }));
    expect(logged()).toBe('finance-ingest: ok items=1 saved=1 repeated=0 pending=2');
    await answer(fakeDeps(), request({ items: [item({ Colmado: 'x' })] }));
    await answer(fakeDeps(), request(`Colmado Uno ${KEY}`));
    await answer(fakeDeps(), request({ items: [] }, { key: `${KEY}0` }));
    for (const secret of [KEY, HASH, 'Colmado', '4321', '0014', 'correo-inventado']) {
      expect(logged(), secret).not.toContain(secret);
    }
  });
});

describe('finance-ingest against the migrations', () => {
  const context = useDb(async (db) => {
    await db.query('insert into auth.users (id) values ($1)', [USER_A]);
    await today(db, '2027-01-20');
    const card = await insert(db, 'fin_accounts', { user_id: USER_A, name: 'Tarjeta', bank: 'Banco Uno', kind: 'credit' });
    await insert(db, 'fin_account_endings', { user_id: USER_A, account_id: card, ending: '0014' });
    const food = await insert(db, 'fin_categories', { user_id: USER_A, name: 'Comida', icon: 'casa', position: 1 });
    await insert(db, 'fin_rules', { user_id: USER_A, contains: 'Colmado', category_id: food });
    return { card, food };
  });

  /** What index.ts does with supabase-js, here in the test transaction. */
  const deps: Deps = {
    async ingest(keyHash, items) {
      const { db } = context();
      await db.exec('savepoint ingest');
      try {
        const { rows } = await run<{ v: Awaited<ReturnType<Deps['ingest']>> }>(
          db,
          'service_role',
          'select public.fin_ingest($1, $2) as v',
          [keyHash, JSON.stringify(items)],
        );
        return rows[0]!.v;
      } catch (error) {
        await db.exec('rollback to savepoint ingest');
        throw error;
      }
    },
  };

  const newKey = async () =>
    (await run<{ v: string }>(context().db, { user: USER_A }, 'select public.fin_create_ingest_key() as v')).rows[0]!.v;

  const movements = async () =>
    (
      await context().db.query(
        'select merchant, amount::text, ending, account_id, category_id from public.fin_movements order by merchant',
      )
    ).rows;

  it('stores a movement from a request, once though it is sent again', async () => {
    const key = await newKey();
    const send = () => answer(deps, request({ items: [item({ merchant: 'Colmado\u0000 \ud800' })] }, { key }));

    expect(await send()).toMatchObject({ status: 200, body: { saved: 1, repeated: 0, pending: 0 } });
    expect(await send()).toMatchObject({ status: 200, body: { saved: 0, repeated: 1, pending: 0 } });
    expect(await movements()).toEqual([
      {
        merchant: 'Colmado \ufffd',
        amount: '4321.09',
        ending: '0014',
        account_id: context().data.card,
        category_id: context().data.food,
      },
    ]);
  });

  it('saves the rest of a batch with a bad value in it', async () => {
    const items = [item({ email_id: 'malo', amount: 'x' }), item({ email_id: 'bueno' })];
    const got = await answer(deps, request({ items }, { key: await newKey() }));
    expect(got).toMatchObject({ status: 200, body: { saved: 1, pending: 1 } });
  });

  it('answers 401 to a key that was never created', async () => {
    await newKey();
    expect((await answer(deps, request({ items: [item()] }))).status).toBe(401);
    expect(await movements()).toEqual([]);
  });
});
