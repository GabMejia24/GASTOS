// The request of finance-ingest, with the database passed in. It is the only
// authentication there is. Logs carry an outcome and counts, never the data.
import { hashKey, type Ingested, isInvalidKey, isKey, type Item, MAX_BYTES, MAX_ITEMS, parseBatch } from './logic.ts';

export interface Deps {
  /** fin_ingest; rejects with the code and message of the database. */
  ingest(keyHash: string, items: Item[]): Promise<Ingested>;
}

/** The body as text, or null once it passes the limit: Content-Length is not to be trusted. */
async function readBody(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length')) > MAX_BYTES) return null;
  const reader = request.body?.getReader();
  if (!reader) return '';
  const decoder = new TextDecoder();
  let text = '';
  let bytes = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    bytes += value.byteLength;
    if (bytes > MAX_BYTES) {
      await reader.cancel();
      return null;
    }
    text += decoder.decode(value, { stream: true });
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
  let count: number | undefined;
  try {
    const body = await readBody(request);
    if (body === null) return refuse(413, 'too_large');
    const items = parseBatch(body);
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
