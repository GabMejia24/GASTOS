// Decisions of finance-ingest that need neither Deno nor the network.

export const MAX_BYTES = 64 * 1024;
export const MAX_ITEMS = 100;
/** What fin_emails can store; SQL would skip or renumber a notice beyond these. */
const MAX_EMAIL_ID = 200;
const MAX_POSITION = 999_999;

/** The shape of the keys of fin_create_ingest_key. */
export const isKey = (key: string | null): key is string => key !== null && /^[0-9a-f]{64}$/.test(key);

/** What the database keeps of a key: lowercase hex SHA-256 of its UTF-8 text. */
export async function hashKey(key: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const TEXT_FIELDS = [
  'received_at',
  'bank',
  'kind',
  'occurred_on',
  'ending',
  'to_ending',
  'merchant',
  'amount',
  'currency',
] as const;

/** One notice as the script read it. Whether its values make sense is decided in SQL. */
export type Item = { email_id: string; position: number } & Partial<Record<(typeof TEXT_FIELDS)[number], string | null>>;

// PostgreSQL refuses a whole batch for one NUL or unpaired surrogate.
const clean = (text: string) => text.replaceAll('\u0000', '').replace(/[\uD800-\uDFFF]/gu, '\uFFFD');

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function toItem(value: unknown): Item | null {
  if (!isObject(value)) return null;
  const { email_id, position, ...rest } = value;
  if (typeof email_id !== 'string') return null;
  if (typeof position !== 'number' || !Number.isInteger(position) || position < 0 || position > MAX_POSITION) return null;
  const item: Item = { email_id: clean(email_id), position };
  if (item.email_id.trim() === '' || item.email_id.length > MAX_EMAIL_ID) return null;
  for (const [name, field] of Object.entries(rest)) {
    const known = TEXT_FIELDS.find((candidate) => candidate === name);
    if (!known || (field !== null && typeof field !== 'string')) return null;
    item[known] = field === null ? null : clean(field);
  }
  return item;
}

/** The items of `{ "items": [...] }`, their texts cleaned; null when that is not the shape. */
export function parseBatch(body: string): Item[] | null {
  let input: unknown;
  try {
    input = JSON.parse(body);
  } catch {
    return null;
  }
  if (!isObject(input) || Object.keys(input).join() !== 'items' || !Array.isArray(input.items)) return null;
  const items = input.items.map(toItem);
  return items.every((item) => item !== null) ? items : null;
}

/** The answer of fin_ingest. */
export interface Ingested {
  saved: number;
  repeated: number;
  pending: number;
  summary: boolean;
}

/** Raised by fin_ingest for an unknown or revoked key. */
export function isInvalidKey(error: unknown): boolean {
  const { code, message } = (error ?? {}) as { code?: unknown; message?: unknown };
  return code === 'P0001' && message === 'invalid_key';
}
