#!/usr/bin/env bash
# A new link and its log's removal at once, run as two real sessions on the
# scratch server (rls-privacy-reviewer on 132, B1). Called by run.sh with the
# probe database, after cases.sql (whose cases all roll back, so the seed is
# intact). Both orders:
#   link-first     the owner's insert of a live link holds its transaction and
#                  sleeps; the log's removal arrives and must wait, then sweep it.
#   removal-first  the log's removal holds its transaction and sleeps; the
#                  insert arrives and must wait, then land removed.
# Either way the link must end removed, with no url, title, label or site name.
# Exits non-zero on any order that leaves the link live or holding an address.
set -euo pipefail
db="$1"
A="aaaaaaaa-0000-4000-8000-000000000001"
PET="aaaaaaaa-0000-4000-8000-0000000000a2"
LOG="aaaaaaaa-1111-4000-8000-0000000000e2"
LINK="aaaaaaaa-4444-4000-8000-000000000001"
q() { psql -X -q -At -v ON_ERROR_STOP=1 -d "$db" -c "$1"; }
as_owner() { echo "BEGIN; SELECT set_config('request.jwt.claim.sub', '$A', true); SET LOCAL ROLE authenticated; $1 COMMIT;"; }

insert_sql="INSERT INTO public.event_links (id, event_id, pet_id, source, url, title, label, site_name)
  VALUES ('$LINK', '$LOG', '$PET', 'link', 'https://drive.google.com/race', 'T', 'L', 'S');"
remove_sql="UPDATE public.events SET deleted_at = now() WHERE id = '$LOG';"

reset() {
  q "ALTER TABLE public.event_links DISABLE TRIGGER USER;
     UPDATE public.events SET deleted_at = NULL WHERE id = '$LOG';
     ALTER TABLE public.event_links ENABLE TRIGGER USER;" >/dev/null
  psql -X -q -d "$db" -c "SET session_replication_role = replica; DELETE FROM public.event_links WHERE id = '$LINK';" >/dev/null
}
state() { q "SELECT coalesce(url,'∅')||'|'||coalesce(title,'∅')||'|'||coalesce(label,'∅')||'|'||coalesce(site_name,'∅')||'|'||(deleted_at IS NOT NULL) FROM public.event_links WHERE id = '$LINK'"; }

bad=0
race() {  # name, first statement, second statement
  reset
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "$(as_owner "$2 SELECT pg_sleep(2);")" >/dev/null &
  local first=$!
  sleep 0.7
  psql -X -q -v ON_ERROR_STOP=1 -d "$db" -c "$(as_owner "$3")" >/dev/null
  wait "$first"
  local got; got="$(state)"
  if [ "$got" = "∅|∅|∅|∅|true" ]; then echo "race pass: $1"; else echo "race FAIL: $1 left [$got]"; bad=1; fi
}
race "link-first"    "$insert_sql" "$remove_sql"
race "removal-first" "$remove_sql" "$insert_sql"
reset
exit $bad
