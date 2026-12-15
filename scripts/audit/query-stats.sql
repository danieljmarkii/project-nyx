-- /audit's one production query (CUL-3187). PM ruling, 2026-12-14: the audit may read
-- Supabase's advisors, query statistics and Edge Function timings, read only, and never a
-- table row.
--
-- This reads pg_stat_statements only. That view stores each select, insert, update and
-- delete with its constants replaced by $1, $2 and so on, so nothing an owner typed and no
-- pet's data is in the output: it is the shape of each query, how often it ran, and how
-- long it took. Other statements (SET, COPY, DDL) can keep a literal, so the WHERE clause
-- leaves them out.
--
-- Run it exactly as committed (`.claude/commands/audit.md` step 1). A lens that wants a
-- different cut asks the lead, who changes this file in a PR; no agent runs SQL.
select
  calls,
  round(total_exec_time)::bigint as total_ms,
  round(mean_exec_time::numeric, 1) as mean_ms,
  rows,
  left(regexp_replace(query, '\s+', ' ', 'g'), 240) as statement
from extensions.pg_stat_statements
where query not ilike '%pg_stat_statements%'
  and query ~* '^\s*(select|insert|update|delete|with)\M'
order by total_exec_time desc
limit 40;
