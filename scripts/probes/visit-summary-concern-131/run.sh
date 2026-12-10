#!/usr/bin/env bash
# Replays migration 131 (CUL-3097) on a LOCAL scratch Postgres. Never point
# this at production.
#   PGHOST=/tmp/pg131 PGPORT=54131 PGUSER=postgres scripts/probes/visit-summary-concern-131/run.sh
# 1. 129's whole probe (its 64 cases and its races) runs against 129 + 131
#    applied in order, so every arm 129 proved still holds under 131's body.
# 2. This folder's cases.sql then runs in the same database: a concern line is
#    accepted, its words are tracked by the removal trigger exactly like a
#    found line's, and every other kind is still refused.
# Exits non-zero on any case whose result differs from the one it wants.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
case "${PGHOST:-}" in
  /tmp/*) ;;
  *) echo "refusing: PGHOST must be a scratch server's socket directory under /tmp" >&2; exit 2 ;;
esac
both="$(mktemp "${TMPDIR:-/tmp}/m129_131.XXXXXX.sql")"
trap 'rm -f "$both"' EXIT
cat "$root/supabase/migrations/129_vet_visit_summaries.sql" \
    "${MIGRATION_131:-$root/supabase/migrations/131_visit_summary_concern_kind.sql}" > "$both"
MIGRATION_129="$both" "$root/scripts/probes/visit-summaries-129/run.sh"
psql -X -q -v ON_ERROR_STOP=1 -d probe_visit_summaries_129 -f "$here/cases.sql"
