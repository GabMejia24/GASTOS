// The request of finance-ingest, with the database passed in. It is the only
// authentication there is. Logs carry an outcome and counts, never the data.
import { hashKey, type Ingested, isInvalidKey, isKey, type Item, MAX_BYTES, MAX_ITEMS, parseBatch } from './logic.ts';

export interface Deps {
  /** fin_ingest; rejects with the code and message of the database. */
  ingest(keyHash: string, items: Item[]): Promise<Ingested>;
}

const BODY_MS = 10_000;

type Body = { text: string } | 'too_large' | 'timeout';

/** The body within the limits of size, whatever Content-Length says, and of time. */
async function readBody(request: Request): Promise<Body> {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return 'too_large';
  const reader = request.body?.getReader();
  if (!reader) return { text: '' };
  // Never awaited: the source may fail to cancel, or never finish doing it.
  const cancel = () => void reader.cancel().catch(() => {});
  let late = false;
  // Cancelling also ends the read that is waiting.
  const timer = setTimeout(() => {
    late = true;
    cancel();
  }, BODY_MS);
  try {
    const decoder = new TextDecoder();
    let text = '';
    let bytes = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (late) return 'timeout';
      if (done) return { text: text + decoder.decode() };
      bytes += value.byteLength;
      if (bytes > MAX_BYTES) {
        cancel();
        return 'too_large';
      }
      text += decoder.decode(value, { stream: true });
    }
  } finally {
    clearTimeout(timer);
  }
}

const reply = (status: number, body: unknown) => Response.json(body, { status });

function refuse(status: number, error: string): Response {
  console.log('finance-ingest:', error);
  return reply(status, { error });
}

export async function handle(request: Request, deps: Deps): Promise<Response> {
  if (request.method !== 'POST') return refuse(405, 'method_not_allowed');
  const key = request.headers.get('x-ingest-key');
  if (!isKey(key)) return refuse(401, 'unauthorized');
  let body: Body;
  try {
    body = await readBody(request);
  } catch {
    // The connection, not the database: worth sending again.
    return refuse(503, 'body_unreadable');
  }
  if (body === 'too_large') return refuse(413, body);
  if (body === 'timeout') return refuse(408, body);
  let count: number | undefined;
  try {
    const items = parseBatch(body.text);
    if (!items) return refuse(400, 'bad_request');
    if (items.length > MAX_ITEMS) return refuse(413, 'too_many_items');
    count = items.length;
    const { saved, repeated, pending, summary } = await deps.ingest(await hashKey(key), items);
    console.log('finance-ingest:', `ok items=${count} saved=${saved} repeated=${repeated} pending=${pending}`);
    return reply(200, { saved, repeated, pending, summary });
  } catch (error) {
    if (isInvalidKey(error)) return refuse(401, 'unauthorized');
    // The code only: a message can quote the data.
    const { code } = (error ?? {}) as { code?: unknown };
    const safe = typeof code === 'string' && /^\w{1,40}$/.test(code) ? code : 'none';
    console.error('finance-ingest:', `unavailable items=${count ?? 0} code=${safe}`);
    return reply(503, { error: 'unavailable' });
  }
}
