// Edge Function finance-ingest: only wiring. Deploy with --no-verify-jwt: the
// caller is a script with no session, so all authentication is the ingest key,
// checked in handler.ts and fin_ingest. No CORS: no browser calls it.
import { createClient } from 'npm:@supabase/supabase-js@2.121.0';
import { type Deps, handle } from './handler.ts';
import type { Ingested } from './logic.ts';

/** The new secret key; the legacy one where the project has no other. */
function secretKey(): string {
  const named = Deno.env.get('SUPABASE_SECRET_KEYS');
  return (named && (JSON.parse(named) as Record<string, string>).default) || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
}

const db = createClient(Deno.env.get('SUPABASE_URL')!, secretKey(), {
  auth: { persistSession: false, autoRefreshToken: false },
});

const deps: Deps = {
  async ingest(keyHash, items) {
    const { data, error } = await db.rpc('fin_ingest', { p_key_hash: keyHash, p_batch: items });
    if (error) throw Object.assign(new Error(error.message), { code: error.code });
    return data as Ingested;
  },
};

Deno.serve((request) => handle(request, deps));
