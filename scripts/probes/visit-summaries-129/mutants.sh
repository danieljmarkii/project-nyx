#!/usr/bin/env bash
# Mutation proof for the 129 probe (C-18): each mutant is migration 129 with one
# part weakened, and the probe (cases.sql + race.sh) must FAIL on every one.
# The real file must pass.
#   PGHOST=/tmp/pg129 PGPORT=54129 PGUSER=postgres scripts/probes/visit-summaries-129/mutants.sh
#
# Not listed, because equivalent under the cases a client can reach:
#   * the file removal function as INVOKER. It calls nothing a client lacks,
#     and the rows it deletes are the caller's own, which the owner DELETE
#     policy admits; the service role and cascades bypass RLS. The visit and
#     booking functions are listed: as INVOKER they call the quote check a
#     client holds no EXECUTE on, so an owner's edit fails.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/129_vet_visit_summaries.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
mutants=(
  'the guard takes no lock on the visit|s/(WHERE v\.id = NEW\.vet_visit_id\n)\s+FOR SHARE;/$1;/'
  'the guard takes no lock on the files|s/(ORDER BY d\.id\n)\s+FOR SHARE/$1/'
  'the guard ignores a deleted visit|s/IF NOT FOUND OR v_deleted IS NOT NULL OR/IF NOT FOUND OR/'
  'the guard ignores the visit''s pet|s/ OR v_pet IS DISTINCT FROM NEW\.pet_id THEN/ THEN/'
  'the guard ignores a deleted file|s/(AND d\.)deleted_at IS NULL/$1id IS NOT NULL/'
  'the guard ignores the file''s visit link|s/AND d\.vet_visit_id = NEW\.vet_visit_id/AND true/'
  'the guard ignores the file''s pet|s/AND d\.pet_id = NEW\.pet_id/AND true/'
  'the guard skips the quote check|s/IF NOT public\.visit_summary_quotes_found\(NEW\.vet_visit_id, NEW\.note_quotes, NEW\.question_quotes\) THEN/IF false THEN/'
  'the guard keeps the writer''s quote arrays|s/NEW\.note_quotes := ARRAY\(/NEW.note_quotes := NEW.note_quotes || ARRAY(/'
  'the guard lets the pet move|s/OR NEW\.pet_id       IS DISTINCT FROM OLD\.pet_id\) THEN/) THEN/'
  'the guard accepts any source|s/NOT IN \(\x27notes\x27, \x27question\x27, \x27file\x27\)/NOT IN (\x27notes\x27, \x27question\x27, \x27file\x27, \x27opinion\x27)/'
  'a file line need not be read|s/THEN \(l ->> \x27document_id\x27\)::uuid = ANY \(NEW\.read_document_ids\)/THEN true/'
  'the quote check ignores deleted bookings|s/\n           AND a\.deleted_at IS NULL\n           AND a\.pet_id/\n           AND a.pet_id/'
  'the quote check reads the notes as empty|s/strpos\(coalesce\(\(SELECT notes FROM visit\), \x27\x27\), nq\.quote\) = 0/false/'
  'the visit trigger ignores notes|s/\n     OR NEW\.notes     IS DISTINCT FROM OLD\.notes//'
  'the visit trigger ignores questions|s/\n     OR NEW\.questions IS DISTINCT FROM OLD\.questions\)/)/'
  'the visit trigger ignores the tombstone|s/WHEN \(\(OLD\.deleted_at IS NULL AND NEW\.deleted_at IS NOT NULL\)\n     OR NEW\.pet_id    IS DISTINCT FROM OLD\.pet_id/WHEN ((false)\n     OR NEW.pet_id    IS DISTINCT FROM OLD.pet_id/'
  'the visit trigger keeps a tombstoned visit''s row|s/IF NEW\.deleted_at IS NOT NULL OR NEW\.pet_id IS DISTINCT FROM OLD\.pet_id THEN/IF NEW.pet_id IS DISTINCT FROM OLD.pet_id THEN/'
  'the visit trigger keeps a moved visit''s row|s/IF NEW\.deleted_at IS NOT NULL OR NEW\.pet_id IS DISTINCT FROM OLD\.pet_id THEN/IF NEW.deleted_at IS NOT NULL THEN/'
  'the file trigger ignores the tombstone|s/WHEN \(\(OLD\.deleted_at IS NULL AND NEW\.deleted_at IS NOT NULL\)\n     OR NEW\.vet_visit_id/WHEN ((false)\n     OR NEW.vet_visit_id/'
  'the file trigger ignores the link|s/\n     OR NEW\.vet_visit_id IS DISTINCT FROM OLD\.vet_visit_id\n     OR NEW\.pet_id       IS DISTINCT FROM OLD\.pet_id\n     OR NEW\.id/\n     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id\n     OR NEW.id/'
  'the file trigger ignores the pet|s/\n     OR NEW\.pet_id       IS DISTINCT FROM OLD\.pet_id\n     OR NEW\.id/\n     OR NEW.id/'
  'the file trigger ignores a new id|s/\n     OR NEW\.id           IS DISTINCT FROM OLD\.id\)/)/'
  'no file delete trigger|s/CREATE TRIGGER trg_vet_documents_summary_removal_delete.*?;\n//s'
  'no booking update trigger|s/CREATE TRIGGER trg_vet_appointments_summary_removal\n.*?;\n//s'
  'no booking delete trigger|s/CREATE TRIGGER trg_vet_appointments_summary_removal_delete.*?;\n//s'
  'the booking trigger ignores the tombstone|s/\n     OR NEW\.deleted_at   IS DISTINCT FROM OLD\.deleted_at//'
  'the booking trigger ignores its link|s/\n     OR NEW\.vet_visit_id IS DISTINCT FROM OLD\.vet_visit_id\n     OR NEW\.pet_id       IS DISTINCT FROM OLD\.pet_id\)/\n     OR NEW.pet_id       IS DISTINCT FROM OLD.pet_id)/'
  'the booking trigger checks only the visit it joined|s/   WHERE s\.vet_visit_id = OLD\.vet_visit_id\n     AND cardinality/   WHERE false\n     AND cardinality/'
  'the visit trigger runs as invoker|s/(vet_visit_summaries_on_visit_change\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'the booking trigger runs as invoker|s/(vet_visit_summaries_on_booking_change\(\)\nRETURNS trigger\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'a line may carry any key|s/WHERE k NOT IN \(\x27source\x27, \x27kind\x27,/WHERE false AND k NOT IN (\x27source\x27, \x27kind\x27,/'
  'a label is not tracked|s/LATERAL \(VALUES \(l ->> \x27quote\x27\), \(l ->> \x27label\x27\)\) f\(w\)\n     WHERE l ->> \x27source\x27 = \x27notes\x27/LATERAL (VALUES (l ->> \x27quote\x27)) f(w)\n     WHERE l ->> \x27source\x27 = \x27notes\x27/'
  'a quote may be one character|s/length\(btrim\(l ->> \x27quote\x27\)\) >= 3/length(btrim(l ->> \x27quote\x27)) >= 1/'
  'a kind may be any word|s/THEN \(l ->> \x27kind\x27\) IN \(/THEN true OR (l ->> \x27kind\x27) IN (/'
  'document_id allowed on any line|s/OR \(l \? \x27document_id\x27 AND l ->> \x27source\x27 IS DISTINCT FROM \x27file\x27\)/OR false/'
  'question_id allowed on any line|s/OR \(l \? \x27question_id\x27 AND l ->> \x27source\x27 IS DISTINCT FROM \x27question\x27\)/OR false/'
  'question_id need not exist|s/WHERE q ->> \x27id\x27 = l ->> \x27question_id\x27\)/WHERE true)/'
  'manifest keys unchecked|s/OR \(jsonb_typeof\(node\) = \x27object\x27\n/OR (false AND jsonb_typeof(node) = \x27object\x27\n/'
  'the manifest may hold free text|s/WHERE \(jsonb_typeof\(node\) = \x27string\x27\n/WHERE (false AND jsonb_typeof(node) = \x27string\x27\n/'
  'the quote check reads any pet\x27s booking|s/\n           AND a\.pet_id = \(SELECT pet_id FROM visit\)//'
  'the booking trigger ignores a pet move|s/\n     OR NEW\.pet_id       IS DISTINCT FROM OLD\.pet_id\)\n  EXECUTE FUNCTION public\.vet_visit_summaries_on_booking_change/)\n  EXECUTE FUNCTION public.vet_visit_summaries_on_booking_change/'
  'the client keeps every table verb|s/^REVOKE ALL ON public\.vet_visit_summaries FROM authenticated;\n//m'
  'anon keeps every table verb|s/^REVOKE ALL ON public\.vet_visit_summaries FROM anon;\n//m'
  'the service role keeps TRUNCATE|s/^REVOKE TRUNCATE, TRIGGER, REFERENCES ON public\.vet_visit_summaries FROM service_role;\n//m'
  'the owner select policy admits everyone|s/(owner_select" ON public\.vet_visit_summaries\n  FOR SELECT\n  TO authenticated\n  USING )\(pet_id IN .*?\)\)\);/$1(true);/s'
  'the owner delete policy admits everyone|s/(owner_delete" ON public\.vet_visit_summaries\n  FOR DELETE\n  TO authenticated\n  USING )\(pet_id IN .*?\)\)\);/$1(true);/s'
  'RLS left off|s/^ALTER TABLE public\.vet_visit_summaries ENABLE ROW LEVEL SECURITY;\n//m'
  'the quote check keeps client EXECUTE|s/^REVOKE ALL ON FUNCTION public\.visit_summary_quotes_found\(uuid, text\[\], text\[\]\) FROM .*\n//mg'
  'the guard''s message names the visit|s/RAISE EXCEPTION \x27vet_visit_summaries: source_gone\x27/RAISE EXCEPTION \x27vet_visit_summaries: source_gone (%)\x27, NEW.vet_visit_id/'
  'the history scope is not widened|s/ai_consent_events_scope_check CHECK \(scope IN \(\x27ai_boundary\x27, \x27report_summary\x27, \x27visit_summary\x27\)\)/ai_consent_events_scope_check CHECK (scope IN (\x27ai_boundary\x27, \x27report_summary\x27))/'
  'the flag is seeded on|s/\(\x27visit_summary\x27, \x27\{"enabled": false/(\x27visit_summary\x27, \x27{"enabled": true/'
  'no FK from the summary to its visit|s/vet_visit_id      UUID PRIMARY KEY REFERENCES public\.vet_visits\(id\) ON DELETE CASCADE,/vet_visit_id      UUID PRIMARY KEY,/'
)

bad=0
MIGRATION_129="$src" "$here/run.sh" >/dev/null 2>&1 || { echo "FAIL: the real migration does not pass"; exit 1; }
echo "pass: the real migration"
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" > "$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "FAIL: mutant changed nothing: $name"; bad=1; continue; fi
  if MIGRATION_129="$tmp/m.sql" "$here/run.sh" >/dev/null 2>&1; then
    echo "FAIL: the probe passed a mutant: $name"; bad=1
  else
    echo "pass: probe caught: $name"
  fi
done
exit $bad
