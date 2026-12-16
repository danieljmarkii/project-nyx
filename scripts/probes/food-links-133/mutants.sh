#!/usr/bin/env bash
# Mutation proof for the 133 probe (C-18): each mutant is migration 133 with one
# part weakened, and the probe must FAIL on every one. The real file must pass.
#   PGHOST=/tmp/pg133 PGPORT=54133 PGUSER=postgres scripts/probes/food-links-133/mutants.sh
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
src="$root/supabase/migrations/133_food_items_links.sql"
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# Not here: `~*` for `~`. The pattern spells case out, so the two accept the
# same addresses and no case can tell them apart; guards/linkAddressPattern.test.ts
# holds the operator.
# name|perl substitution (each must change the file, or the mutant is vacuous).
mutants=(
  'the scrub empties nothing|s/^  IF NEW\.link_url IS NULL THEN\n/  IF false THEN\n/m'
  'the scrub leaves the title|s/^    NEW\.link_title          := NULL;\n//m'
  'the scrub leaves the date|s/^    NEW\.link_added_at       := NULL;\n//m'
  'the scrub leaves the site|s/^    NEW\.link_site_name      := NULL;\n//m'
  'the scrub leaves the status|s/^    NEW\.link_preview_status := NULL;\n//m'
  'Replace keeps the old title|s/^      NEW\.link_title := NULL;\n//m'
  'Replace keeps the old site|s/^      NEW\.link_site_name := NULL;\n//m'
  'an address-only Replace keeps the old status|s/^      NEW\.link_preview_status := \x27none\x27;\n//m'
  'an address-only Replace keeps the old date|s/^      NEW\.link_added_at       := now\(\);\n//m'
  'no Replace arm|s/ELSIF TG_OP = \x27UPDATE\x27 AND/ELSIF false AND/'
  'the scrub is UPDATE only|s/BEFORE INSERT OR UPDATE ON public\.food_items/BEFORE UPDATE ON public.food_items/'
  'the scrub is INSERT only|s/BEFORE INSERT OR UPDATE ON public\.food_items/BEFORE INSERT ON public.food_items/'
  'the scrub fires first|s/trg_food_items_zz_link_scrub/trg_food_items_aa_link_scrub/g'
  'the scrub is DEFINER|s/RETURNS TRIGGER\nLANGUAGE plpgsql\n/RETURNS TRIGGER\nLANGUAGE plpgsql\nSECURITY DEFINER\n/'
  'authenticated keeps EXECUTE|s/^REVOKE ALL ON FUNCTION public\.food_items_link_scrub\(\) FROM authenticated;\n//m'
  'no needs-address CHECK|s/ALTER TABLE public\.food_items\n  ADD CONSTRAINT food_items_link_needs_address CHECK \(.*?\n  \);\n//s'
  'the address may carry a sign-in name|s/\[\^ \\t\\r\\n\/\?#\@:\\\\\]\+/[^ \\t\\r\\n\/?#:\\\\]+/'
  'no length cap|s/char_length\(link_url\) <= 2048/char_length(link_url) <= 4096/'
  'no address CHECK|s/ALTER TABLE public\.food_items\n  ADD CONSTRAINT food_items_link_address CHECK \(.*?\n  \);\n//s'
  'no status CHECK|s/ CHECK \(link_preview_status IN \(\x27ok\x27, \x27private\x27, \x27none\x27, \x27pending\x27\)\)//'
  'no title cap|s/ CHECK \(char_length\(link_title\) <= 200\)//'
  'no site cap|s/ CHECK \(char_length\(link_site_name\) <= 200\)//'
)

if ! "$here/run.sh" >"$tmp/real.log" 2>&1; then
  echo "the real file fails its probe:"; tail -20 "$tmp/real.log"; exit 1
fi
echo "real file: pass"

survivors=0
for m in "${mutants[@]}"; do
  name="${m%%|*}"; sub="${m#*|}"
  perl -0pe "$sub" "$src" >"$tmp/m.sql"
  if cmp -s "$src" "$tmp/m.sql"; then echo "VACUOUS: $name"; survivors=$((survivors+1)); continue; fi
  if MIGRATION_133="$tmp/m.sql" "$here/run.sh" >"$tmp/m.log" 2>&1; then
    echo "SURVIVED: $name"; survivors=$((survivors+1))
  else
    echo "killed: $name"
  fi
done
[ "$survivors" -eq 0 ] || { echo "$survivors mutant(s) not killed"; exit 1; }
echo "all ${#mutants[@]} mutants killed"
