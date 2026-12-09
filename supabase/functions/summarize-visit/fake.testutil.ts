// A fake Supabase client for summarize-visit's suites. It records every table read (with
// its columns and filters), every Storage download and every RPC, so a test can assert
// what was NOT touched as well as what was. Test-only: no shipping file imports it.

import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2'

export type Row = Record<string, unknown>

export interface Call {
  table: string
  op: 'select' | 'upsert' | 'delete'
  columns?: string
  /** The `order` columns in call order (CUL-3068): the fake does not sort, so a test reads these. */
  orders?: string[]
  filters: [string, string, unknown][]
  values?: unknown
}

export interface StoredObject { raw: Uint8Array; transformed?: Uint8Array }

export interface FakeState {
  tables: Record<string, Row[]>
  storage: Record<string, StoredObject>
  calls: Call[]
  downloads: { path: string; transform: boolean }[]
  rpcs: { name: string; args: unknown }[]
  rpcResult: { data: unknown; error: unknown }
  /** Run before each upsert; return an error message to refuse it (129's guard). */
  upsertGuard?: (values: Row) => string | null
  /** Run after each download, so a test can swap bytes mid-request. */
  afterDownload?: (path: string, count: number) => void
  /** Paths whose download fails with a transient (non-404) error. */
  flaky?: Set<string>
  uid: string | null
  failTables?: Set<string>
  /** Every delete fails with an error. */
  failDelete?: boolean
  /** Run before each select on this table, so a test can change a row between the read and
   *  the delete (another phone's write). */
  beforeSelect?: (table: string) => void
}

function matches(row: Row, filters: [string, string, unknown][]): boolean {
  return filters.every(([op, col, val]) => {
    const v = row[col]
    if (op === 'eq') return String(v) === String(val)
    if (op === 'is') return val === null ? v === null || v === undefined : v === val
    if (op === 'in') return (val as unknown[]).map(String).includes(String(v))
    return true
  })
}

class Query {
  private filters: [string, string, unknown][] = []
  private orders: string[] = []
  private op: Call['op'] = 'select'
  private columns = '*'
  private payload: unknown
  private one = false
  constructor(private state: FakeState, private table: string) {}
  private returning = false
  select(columns = '*') { if (this.op === 'select') this.columns = columns; else this.returning = true; return this }
  upsert(values: unknown) { this.op = 'upsert'; this.payload = values; return this }
  delete() { this.op = 'delete'; return this }
  eq(col: string, val: unknown) { this.filters.push(['eq', col, val]); return this }
  is(col: string, val: unknown) { this.filters.push(['is', col, val]); return this }
  in(col: string, val: unknown[]) { this.filters.push(['in', col, val]); return this }
  not() { return this }
  order(col: string) { this.orders.push(col); return this }
  range() { return this }
  maybeSingle() { this.one = true; return this.run() }
  single() { this.one = true; return this.run() }
  then<T>(resolve: (v: { data: unknown; error: unknown }) => T, reject?: (e: unknown) => T) {
    return this.run().then(resolve, reject)
  }
  private run(): Promise<{ data: unknown; error: unknown }> {
    const call: Call = { table: this.table, op: this.op, columns: this.columns, filters: [...this.filters], orders: [...this.orders], values: this.payload }
    this.state.calls.push(call)
    if (this.state.failTables?.has(this.table)) return Promise.resolve({ data: null, error: { message: 'boom' } })
    const rows = (this.state.tables[this.table] ??= [])
    if (this.op === 'upsert') {
      const v = this.payload as Row
      const refusal = this.state.upsertGuard?.(v) ?? null
      if (refusal) return Promise.resolve({ data: null, error: { message: refusal } })
      const i = rows.findIndex((r) => r.vet_visit_id === v.vet_visit_id)
      const stamped = { ...v, updated_at: new Date(1_800_000_000_000 + this.state.calls.length).toISOString() }
      if (i >= 0) rows[i] = stamped
      else rows.push(stamped)
      return Promise.resolve({ data: this.one ? { updated_at: stamped.updated_at } : null, error: null })
    }
    if (this.op === 'delete') {
      if (this.state.failDelete) return Promise.resolve({ data: null, error: { message: 'boom' } })
      const removed = rows.filter((r) => matches(r, this.filters))
      this.state.tables[this.table] = rows.filter((r) => !matches(r, this.filters))
      return Promise.resolve({ data: this.returning ? removed : null, error: null })
    }
    const hit = rows.filter((r) => matches(r, this.filters))
    this.state.beforeSelect?.(this.table)
    if (this.one) return Promise.resolve({ data: hit[0] ?? null, error: null })
    return Promise.resolve({ data: hit, error: null })
  }
}

export function fakeClient(state: FakeState): SupabaseClient {
  let downloads = 0
  const client = {
    from: (table: string) => new Query(state, table),
    rpc: (name: string, args: unknown) => {
      state.rpcs.push({ name, args })
      return Promise.resolve(state.rpcResult)
    },
    auth: {
      getUser: () => Promise.resolve(state.uid
        ? { data: { user: { id: state.uid } }, error: null }
        : { data: { user: null }, error: { message: 'no' } }),
    },
    storage: {
      from: (_bucket: string) => ({
        download: (path: string, opts?: { transform?: unknown }) => {
          const transform = !!opts?.transform
          state.downloads.push({ path, transform })
          const obj = state.storage[path]
          const bytes = obj ? (transform ? obj.transformed ?? obj.raw : obj.raw) : null
          downloads++
          state.afterDownload?.(path, downloads)
          if (state.flaky?.has(path)) return Promise.resolve({ data: null, error: { message: 'upstream timeout', statusCode: '503' } })
          if (!bytes) return Promise.resolve({ data: null, error: { message: 'Object not found', statusCode: '404' } })
          return Promise.resolve({ data: new Blob([bytes as Uint8Array<ArrayBuffer>]), error: null })
        },
      }),
    },
  }
  return client as unknown as SupabaseClient
}

export const UID = '0a0a0a0a-0000-4000-8000-000000000001'
export const OTHER_UID = '0b0b0b0b-0000-4000-8000-000000000002'
export const PET = '1a1a1a1a-0000-4000-8000-000000000001'
export const OTHER_PET = '1b1b1b1b-0000-4000-8000-000000000002'
export const VISIT = '2a2a2a2a-0000-4000-8000-000000000001'
export const OTHER_VISIT = '2b2b2b2b-0000-4000-8000-000000000002'
export const DOC = '3a3a3a3a-0000-4000-8000-000000000001'
export const DOC_GROUP = '4a4a4a4a-0000-4000-8000-000000000001'

/** A tiny JPEG-shaped byte string (the magic number, then the given text as payload). */
export function jpeg(payload: string): Uint8Array {
  const body = new TextEncoder().encode(payload)
  const out = new Uint8Array(3 + body.length)
  out.set([0xff, 0xd8, 0xff], 0)
  out.set(body, 3)
  return out
}

export function pdfBytes(): Uint8Array {
  return new TextEncoder().encode('%PDF-1.7 fake')
}

export interface Scene {
  notes: string | null
  questions?: unknown[]
  reason?: string | null
  visitedAt?: string
  documents?: Row[]
  storage?: Record<string, StoredObject>
  consent?: Row[]
  config?: Row[]
}

export function scene(s: Scene): FakeState {
  return {
    uid: UID,
    tables: {
      app_config: s.config ?? [{ key: 'visit_summary', value: { enabled: false, allowlist: [UID] } }],
      pets: [
        { id: PET, user_id: UID, name: 'Nyx' },
        { id: OTHER_PET, user_id: OTHER_UID, name: 'Other' },
      ],
      vet_visits: [
        {
          id: VISIT, pet_id: PET, deleted_at: null, notes: s.notes, questions: s.questions ?? null,
          visited_at: s.visitedAt ?? '2026-09-16', reason: s.reason ?? 'Potential ear infection',
          clinic_name: 'PLANTED-CLINIC-NAME', vet_name: 'PLANTED-VET-NAME',
        },
        {
          id: OTHER_VISIT, pet_id: OTHER_PET, deleted_at: null, notes: 'PLANTED-OTHER-ACCOUNT-NOTES',
          questions: null, visited_at: '2026-09-01', reason: null,
        },
      ],
      vet_appointments: [],
      vet_documents: s.documents ?? [],
      ai_consent: s.consent ?? [
        { user_id: UID, scope: 'ai_boundary', granted: true, copy_version: 'x' },
        { user_id: UID, scope: 'visit_summary', granted: true, copy_version: '2026-12-08' },
      ],
      medications: [{ id: 'm1', pet_id: PET, name: 'PLANTED-OTHER-MEDICATION' }],
      vet_visit_summaries: [],
    },
    storage: s.storage ?? {},
    calls: [],
    downloads: [],
    rpcs: [],
    rpcResult: { data: [{ day_count: 1, month_count: 1 }], error: null },
  }
}

export function docRow(over: Partial<Row> & { id: string }): Row {
  return {
    pet_id: PET,
    vet_visit_id: VISIT,
    document_group_id: over.id,
    title: 'Invoice',
    kind: 'invoice_estimate',
    storage_path: `${PET}/${over.id}.jpg`,
    mime_type: 'image/jpeg',
    page_index: 0,
    deleted_at: null,
    ...over,
  }
}

/** A fake Anthropic endpoint answering with one tool call, and the bodies it was sent. */
export function fakeModel(input: unknown, status = 200): { fetchImpl: typeof fetch; sent: string[] } {
  const sent: string[] = []
  const fetchImpl = ((_url: string, init?: RequestInit) => {
    sent.push(String(init?.body ?? ''))
    if (status !== 200) return Promise.resolve(new Response('upstream said: PLANTED-MODEL-ERROR', { status }))
    return Promise.resolve(Response.json({ content: [{ type: 'tool_use', name: 'sort_visit', input }] }))
  }) as typeof fetch
  return { fetchImpl, sent }
}

export function request(body: unknown): Request {
  return new Request('http://localhost/summarize-visit', {
    method: 'POST',
    headers: { Authorization: 'Bearer test', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
