#!/usr/bin/env bash
# Runs the real generate-signal handler, two builds at once, against the real functions
# of migrations 138 to 140 on a LOCAL scratch Postgres (CUL-3500, CUL-3563). Never production.
#   PGHOST=/tmp/pg138 PGPORT=54138 PGUSER=postgres scripts/probes/ai-signals-one-row-138/overlap.sh
# Rebuilds run.sh's base database. Exits non-zero on any case that differs.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
"$here/run.sh" base
psql -X -q -d postgres -c "CREATE DATABASE probe_as138_overlap TEMPLATE probe_as138_base"
for m in 138_ai_signals_one_row 139_ai_signals_one_per_pet 140_signal_build_start; do
  psql -X -q -v ON_ERROR_STOP=1 -1 -d probe_as138_overlap -f "$root/supabase/migrations/$m.sql"
done
deno run --no-lock --allow-read="$root" --allow-env --allow-run=psql "$here/overlap.deno.ts" probe_as138_overlap
