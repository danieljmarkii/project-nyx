// Supabase Edge Function: render-pdf-page, the shell (Visit summary PR-08c, CUL-3045).
// The rules live in ./handler.ts (tested in handler.test.ts) and the drawing in
// ./pdfPages.ts. Deployed by local CLI bundle with static/ beside it, never --use-api
// (the PM's renderer ruling on CUL-3028; scripts/deploy-edge.sh).

import { handle, makeVerifyUser } from './handler.ts';

const url = Deno.env.get('SUPABASE_URL');
const anon = Deno.env.get('SUPABASE_ANON_KEY');

Deno.serve((req: Request) => {
  if (!url || !anon) {
    return Response.json({ error: 'Server misconfigured' }, { status: 500, headers: { 'Cache-Control': 'private, no-store' } });
  }
  return handle(req, { verifyUser: makeVerifyUser(url, anon) });
});
