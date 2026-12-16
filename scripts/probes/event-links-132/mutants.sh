#!/usr/bin/env bash
# Mutation proof for the 132 probe (C-18): each mutant is migration 132 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg132 PGPORT=54132 PGUSER=postgres scripts/probes/event-links-132/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/132_event_links.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# name|perl substitution (each must change the file, or the mutant is vacuous).
# A substitution without /g changes the first match only.
# Not listed, because it is equivalent: the stored-row arm matching on the id
# alone. A row whose identity differs from the stored one then passes the INSERT
# arm, but the conflict's UPDATE arm refuses the changed identity (23514), and a
# plain INSERT meets the primary key (23505): nothing lands either way. The arm's
# shape is pinned by guards/samePetStoredRow.test.ts instead.
mutants=(
  'no caller arm|s/AND \(me IS NULL OR p\.user_id = me\)/AND true/'
  'no same-pet check|s/AND e\.pet_id = p\.id\n/\n/'
  'no stored-row arm|s/OR EXISTS \(\s+SELECT 1 FROM public\.event_links el.*?\)\n//s'
  'event_id not frozen|s/AND NEW\.event_id IS NOT DISTINCT FROM OLD\.event_id//'
  'pet_id not frozen|s/AND NEW\.pet_id   IS NOT DISTINCT FROM OLD\.pet_id//'
  'source not frozen|s/AND NEW\.source   IS NOT DISTINCT FROM OLD\.source;/;/'
  'id not frozen|s/ok := NEW\.id       IS NOT DISTINCT FROM OLD\.id\s+AND/ok := /'
  'no log lock (the insert-vs-removal race, B1)|s/    PERFORM 1 FROM public\.events e WHERE e\.id = NEW\.event_id FOR SHARE;\n//'
  'a removed row can come back|s/NEW\.deleted_at := OLD\.deleted_at;/NULL;/'
  'a live write to a removed log stays live|s/NEW\.deleted_at := now\(\);/NULL;/'
  'a removed log refuses instead|s/NEW\.deleted_at := now\(\);/RAISE EXCEPTION \x27x\x27 USING ERRCODE = \x27check_violation\x27;/'
  'the scrub keeps the url|s/NEW\.url       := NULL;//'
  'the scrub keeps the title|s/NEW\.title     := NULL;//'
  'the scrub keeps the label|s/NEW\.label     := NULL;//'
  'a holder can come back or move|s/      NEW\.holder_id := OLD\.holder_id;\n//'
  'no v4 shape check|s/CHECK \(holder_id IS NULL OR substr\(holder_id::text, 15, 1\) = \x274\x27\)//'
  'the scrub keeps the holder|s/    NEW\.holder_id := NULL;\n//'
  'a link may name a holder|s/ AND holder_id IS NULL\)\n  \),/)\n  ),/'
  'holder_id not granted|s/duration_s, device_kind, holder_id, updated_at, deleted_at\)\n  ON TABLE public\.event_links TO authenticated;\nGRANT UPDATE/duration_s, device_kind, updated_at, deleted_at)\n  ON TABLE public.event_links TO authenticated;\nGRANT UPDATE/'
  'the scrub keeps the site|s/NEW\.site_name := NULL;//'
  'no scrub trigger|s/CREATE TRIGGER trg_event_links_scrub.*?;\n//s'
  'no log-removal sweep|s/CREATE TRIGGER trg_events_links_removal.*?;\n//s'
  'the sweep runs as invoker|s/(remove_links_of_removed_event\(\)\nRETURNS TRIGGER\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'the guard runs as invoker|s/(enforce_event_link_write\(\)\nRETURNS TRIGGER\nLANGUAGE plpgsql\n)SECURITY DEFINER/$1SECURITY INVOKER/'
  'the guard is UPDATE only|s/(CREATE TRIGGER trg_event_links_guard\n\s+)BEFORE INSERT OR UPDATE/$1BEFORE UPDATE/'
  'the guard is INSERT only|s/(CREATE TRIGGER trg_event_links_guard\n\s+)BEFORE INSERT OR UPDATE/$1BEFORE INSERT/'
  'the scrub sorts before the guard|s/trg_event_links_scrub/trg_event_links_a_scrub/g'
  'the stamp is UPDATE only|s/(CREATE TRIGGER trg_event_links_updated_at\n\s+)BEFORE INSERT OR UPDATE/$1BEFORE UPDATE/'
  'the address may hold user@|s/\/\?#\@:\\\\\]\+/\/?#:\\\\]+/'
  'the address may hold a space|s/\(\[\/\?#\]\[\^ \\t\\r\\n\]\*\)\?\$/([\/?#].*)?\$/'
  'any scheme|s/url ~ \x27\^\[Hh\]\[Tt\]\[Tt\]\[Pp\]\(\[Ss\]\)\?/url ~ \x27^[a-z]+/'
  'no length cap|s/char_length\(url\) <= 2048/true/'
  'no biconditional (a live link may hold no url)|s/\(url IS NOT NULL\) = \(deleted_at IS NULL\)/true/'
  'a clip may hold an address|s/OR \(url IS NULL AND title IS NULL AND site_name IS NULL AND preview_status IS NULL\)/OR true/'
  'a link may hold a device|s/duration_s IS NULL AND device_kind IS NULL AND holder_id IS NULL/holder_id IS NULL/'
  'label uncapped|s/CHECK \(char_length\(label\) <= 80\)//'
  'a client DELETE policy|s/(-- §5\. The flag)/CREATE POLICY "x" ON public.event_links FOR DELETE TO authenticated USING (true);\nGRANT DELETE ON public.event_links TO authenticated;\n$1/'
  'anon keeps its grants|s/REVOKE ALL ON TABLE public\.event_links FROM anon, authenticated;/REVOKE ALL ON TABLE public.event_links FROM authenticated;/'
  'service role keeps DELETE|s/REVOKE DELETE, TRUNCATE ON TABLE public\.event_links FROM service_role;//'
  'the pet cascade is SET NULL|s/pet_id          UUID         NOT NULL REFERENCES public\.pets\(id\) ON DELETE CASCADE/pet_id UUID REFERENCES public.pets(id) ON DELETE SET NULL/'
  'the message names the log pet|s/NEW\.pet_id, NEW\.event_id\n/NEW.pet_id, (SELECT e.pet_id FROM public.events e WHERE e.id = NEW.event_id)\n/'
  'the read policy is open|s/FOR SELECT TO authenticated\n\s+USING \(pet_id IN \(SELECT id FROM public\.pets WHERE user_id = \(SELECT auth\.uid\(\)\)\)\)/FOR SELECT TO authenticated USING (true)/'
  'the flag seeds on|s/\x27\{"enabled": false, "allowlist": \[\]\}\x27::jsonb\)/\x27{"enabled": true, "allowlist": []}\x27::jsonb)/'
)

bad=0
MIGRATION_132="$src" "$here/run.sh" >/dev/null 2>&1 || { echo "FAIL: the real migration does not pass"; exit 1; }
echo "pass: the real migration"
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" > "$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "FAIL: mutant changed nothing: $name"; bad=1; continue; fi
  if MIGRATION_132="$tmp/m.sql" "$here/run.sh" >/dev/null 2>&1; then
    echo "FAIL: the probe passed a mutant: $name"; bad=1
  else
    echo "pass: probe caught: $name"
  fi
done
exit $bad
