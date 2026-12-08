#!/usr/bin/env bash
# The §7.2 step 8 races, run as two real sessions on the scratch server
# (CUL-3023). Called by run.sh with the probe database; it starts from the
# seed cases.sql left committed. Each race runs both orders:
#   write-first   the summary's transaction holds its locks and sleeps; the
#                 owner's delete or edit arrives, waits, then commits. The row
#                 must be gone afterwards (the source's trigger removed it).
#   source-first  the owner's delete or edit holds its row and sleeps; the
#                 summary's write arrives, waits, then must be refused.
# Exits non-zero on any race that leaves a row or lets the write through.
set -euo pipefail
db="$1"
V3="aaaaaaaa-1111-4000-8000-000000000003"
F4="aaaaaaaa-3333-4000-8000-0000000000f4"
A="aaaaaaaa-0000-4000-8000-000000000001"
q() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" -c "$1"; }

write_sql="SET ROLE service_role;
INSERT INTO public.vet_visit_summaries (vet_visit_id, pet_id, lines, manifest, read_document_ids, model, copy_version)
VALUES ('$V3', 'aaaaaaaa-0000-4000-8000-0000000000a1',
        '[{\"source\":\"notes\",\"quote\":\"two weeks\"},{\"source\":\"file\",\"document_id\":\"$F4\"}]',
        '{}', '{$F4}', 'm', 'v1');"
owner() { echo "SELECT set_config('request.jwt.claim.sub', '$A', true); SET LOCAL ROLE authenticated; $1"; }
sources=(
  "file deleted|$(owner "UPDATE public.vet_documents SET deleted_at = now() WHERE id = '$F4';")"
  "file unlinked|$(owner "UPDATE public.vet_documents SET vet_visit_id = NULL WHERE id = '$F4';")"
  "quoted words edited out|$(owner "UPDATE public.vet_visits SET notes = 'Recheck soon.' WHERE id = '$V3';")"
  "visit deleted|$(owner "UPDATE public.vet_visits SET deleted_at = now() WHERE id = '$V3';")"
)

reset() {
  q "ALTER TABLE public.vet_visits DISABLE TRIGGER trg_vet_visits_deleted_stays_deleted;
     UPDATE public.vet_visits SET notes = 'Recheck in two weeks.', deleted_at = NULL WHERE id = '$V3';
     ALTER TABLE public.vet_visits ENABLE TRIGGER trg_vet_visits_deleted_stays_deleted;
     UPDATE public.vet_documents SET deleted_at = NULL, vet_visit_id = '$V3' WHERE id = '$F4';
     DELETE FROM public.vet_visit_summaries WHERE vet_visit_id = '$V3';"
}
left_on() { q "SELECT count(*) FROM public.vet_visit_summaries WHERE vet_visit_id = '$V3'"; }

bad=0
for s in "${sources[@]}"; do
  name="${s%%|*}"; src="${s#*|}"

  # write-first
  reset
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "BEGIN; $write_sql SELECT pg_sleep(2); COMMIT;" >/dev/null 2>&1 &
  w=$!
  sleep 0.7
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "BEGIN; $src COMMIT;" >/dev/null 2>&1 &
  o=$!
  wait $w || { echo "FAIL write-first ($name): the write itself failed"; bad=1; }
  wait $o || { echo "FAIL write-first ($name): the owner's change failed"; bad=1; }
  n="$(left_on)"
  if [ "$n" = "0" ]; then echo "pass: write-first, $name: no row left"; else echo "FAIL: write-first, $name: $n row(s) left"; bad=1; fi

  # source-first
  reset
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "BEGIN; $src SELECT pg_sleep(2); COMMIT;" >/dev/null 2>&1 &
  o=$!
  sleep 0.7
  out="$(psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "BEGIN; $write_sql COMMIT;" 2>&1 || true)"
  wait $o || { echo "FAIL source-first ($name): the owner's change failed"; bad=1; }
  n="$(left_on)"
  if [ "$n" = "0" ] && grep -q 'vet_visit_summaries: source_gone' <<<"$out"; then
    echo "pass: source-first, $name: write refused (source_gone)"
  else
    echo "FAIL: source-first, $name: $n row(s) left; write said: $out"; bad=1
  fi
done
reset
exit $bad
