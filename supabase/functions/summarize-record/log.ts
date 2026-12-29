// summarize-record: the only logger (CUL-3338; summarize-visit/log.ts is the pattern).
//
// Logs carry ids, counts and reason codes. Never a note, a fact, a name, the model's draft, why
// a draft was refused in words (it quotes the draft), or a database error's text: a failed check
// on `record_summaries` can put the row in it (137, R3). So the field names are a closed set, and
// a string is kept only when it is a uuid or one of the codes below. `index.test.ts` plants
// owner words in every source and asserts none reaches the console.

const FIELDS = new Set(['event', 'reason', 'step', 'pet', 'facts', 'drafts', 'refusals', 'lines', 'model_status', 'pages'])

export const CODES = new Set([
  'start', 'done', 'refused', 'failed', 'read', 'write', 'deleted', 'kept',
  'unauthorized', 'bad_request', 'consent_needed', 'flag_off', 'not_found', 'unsent',
  'warning_unread', 'warning_unknown', 'thin', 'record_incomplete', 'fresh', 'unchanged',
  'cap_reached', 'cap_unknown', 'model_failed', 'rejected', 'second_look', 'source_gone', 'no_consent',
  'write_refused', 'no_summary', 'out_of_date', 'stale_wording', 'facts_changed', 'quote_gone', 'malformed',
])

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export type LogValue = string | number

function clean(v: LogValue): string | number {
  return typeof v === 'number' || UUID.test(v) || CODES.has(v) ? v : '[x]'
}

export function logEvent(fields: Record<string, LogValue>): void {
  const out: Record<string, unknown> = { fn: 'summarize-record' }
  for (const [k, v] of Object.entries(fields)) {
    if (FIELDS.has(k)) out[k] = clean(v)
  }
  console.log(JSON.stringify(out))
}
