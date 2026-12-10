// summarize-visit: the only logger (CUL-3024; spec §7.2 step 9, privacy brief §C.5 item 12).
//
// Logs carry ids, counts and reason codes. Never a note, a question, a file's words, a
// title, the model's output, a rejected line, an error message from a library (it can
// quote a value), or a storage path. So this file takes a closed set of field names, and a
// string value is kept only when it is a uuid or one of the closed codes below; anything
// else prints as `[x]`. `logCapture.test.ts` drives every branch of the handler with
// owner words planted in every source and asserts none reaches any console call.
// `guards/summarizeVisitLog` (the same test) also fails the build on a direct `console.`
// call anywhere in this function's shipping files but here.

const FIELDS = new Set([
  'event', 'reason', 'visit', 'pet', 'files', 'pages', 'pictures', 'lines', 'dropped', 'kept',
  'calls', 'scan', 'status', 'step', 'ms', 'code', 'model_status',
])

export const CODES = new Set([
  'start', 'done', 'refused', 'failed', 'read', 'summarize',
  'flag_off', 'not_found', 'consent_needed', 'not_entitled', 'cap_reached', 'cap_unknown',
  'file_unsupported', 'file_limit', 'file_unreadable', 'source_gone', 'model_failed',
  'write_refused', 'bad_request', 'no_summary', 'storage', 'config', 'consent', 'usage',
  'model', 'validate', 'write', 'recheck', 'delete', 'quote_gone', 'stale',
  'malformed', 'notes_not_read', 'quote_short', 'quote_long', 'quote_unfound',
  'file_unknown', 'file_screened', 'opinion_from_file', 'concern_from_file', 'concern_attributed', 'duplicate', 'over_limit', 'hearsay',
  'page_unknown', 'pdf_locked', 'pdf_broken', 'pdf_empty', 'pdf_unsupported', 'plan', 'render',
])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LogValue = string | number | boolean | Record<string, number>

function clean(v: LogValue): string | number | boolean | Record<string, number> {
  if (typeof v === 'number' || typeof v === 'boolean') return v
  if (typeof v === 'string') return UUID.test(v) || CODES.has(v) ? v : '[x]'
  const out: Record<string, number> = {}
  for (const [k, n] of Object.entries(v)) {
    if (CODES.has(k) && typeof n === 'number') out[k] = n
  }
  return out
}

export function logEvent(fields: Record<string, LogValue>): void {
  const out: Record<string, unknown> = { fn: 'summarize-visit' }
  for (const [k, v] of Object.entries(fields)) {
    if (FIELDS.has(k)) out[k] = clean(v)
  }
  console.log(JSON.stringify(out))
}
