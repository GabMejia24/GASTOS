// What the typecheck of this repository (Node) needs to know about the Deno
// entry files. Deno does not read this file.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};

declare module 'npm:@supabase/supabase-js@2.121.0' {
  export { createClient } from '@supabase/supabase-js';
}
