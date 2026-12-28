#!/usr/bin/env bash
#
# Merge check for a session branch (CUL-1497). Answers, without touching the working
# tree, the index or any branch:
#
#   1. Does this branch land clean on main?
#   2. If it does, would landing it drop lines that main has and this branch never saw,
#      bring back lines main deleted after this branch forked, add a duplicate migration
#      number, or commit a conflict marker? The first two are the shape of a conflict fix
#      that reverts someone else's merged work.
#   3. Which other open PRs does it collide with, which collisions would landing it
#      cause, and does any of them add a migration with the same number as this branch?
#   4. Is main's own CI red right now? Landing on a red main buries the failure under
#      one more merge (2026-10-03: an hour red while children kept merging, CUL-1522).
#      A red simulator run on main is a note beside it, and moves nothing (CUL-2854, D6).
#   5. May it merge itself (CUL-2874, A12 in CUL-2994)? scripts/steward/selfMerge.ts holds
#      the gate's own files, a migration, the guarding docs and a deploy under the 1.2.0
#      checkpoint; product, clinical and privacy paths open on the reviews the plan names
#      (fixed `Review:` lines in the PR body, read with --pr) and the files it names (--plan).
#      A held landing waits for the PM's typed `merge` (or `apply <NNN>` for a migration PR
#      alone), and no writing clears it.
#   6. With --verify, when main moved since this branch's CI ran: does the landing type
#      check? Two PRs can each pass alone and fail together with no textual conflict
#      (72918c0, 2026-10-03). The squash landing is materialized and checked with `tsc`
#      and with CI's own `deno check` steps at CI's pinned Deno (CUL-2234).
#
# WHY THIS FILE EXISTS. A session's `/wrap` merges its own PR, and until this script the
# merge was improvised. Clean merges were never the risk; the resolution is,
# and a session never notices a resolution that quietly dropped someone else's lines. So
# this script decides the mechanical questions and leaves only judgment to the session.
# The rules for acting on its verdict are `.claude/skills/steward/SKILL.md`; the
# measurements behind it are `docs/engineering-lessons.md` §P-15.
#
# USAGE
#   scripts/steward/merge-check.sh [--base <ref>] [--head <ref>] [--no-fetch] [--all] [--verify] [--labels <l>] [--pr <n>] [--plan <file>] [--applied <NNN>] [<branch> ...]
#
#   --base      what the branch lands on (default origin/main)
#   --head      what is checked (default HEAD). After a merge, `--head origin/main` asks
#               only question 3: which open PRs now conflict with main.
#   --no-fetch  skip the fetch (offline, or the refs are already current). Main's CI is
#               still read from GitHub; offline, that read fails and the verdict says so.
#   --all       list every lost line, not the first 20
#   --labels    the labels of the issues the PR names, comma separated ('none' for none).
#               Left out, the landing needs its reviews: a Live harm label is never unread.
#   --plan      a file holding the plan comment(s) on the PR's issue, as posted. The files
#               and reviews it names decide a product landing (rules 10 and 11).
#   --pr        this PR's number. Its body, read from GitHub at the head checked, carries
#               the `Review:` lines rule 10 reads. A rollback is held until the body GitHub holds for that
#               PR says `reopens N issues`, in prose, with the N its ledger line records
#               (CUL-2914). The check reads it with `gh api`, and reads the reverted PR's
#               title, body and head branch the same way for the floor (CUL-2925); a PR
#               that is not open, from this repo, into this base at the head checked, a
#               read that fails, or no --pr holds.
#               Only a rollback is read. A hand made revert of a commit on main (no
#               `Rollback-Of:` trailer) holds whatever it says (CUL-2918): make it again
#               with rollback-cli.ts apply. (`--body <file>` is gone: a saved file was the
#               session's own word.)
#   --applied   the migration number the PM typed `apply <NNN>` for, passed only after
#               `list_migrations` shows it applied. Opens a PR that is that migration alone.
#   --verify    also type check the simulated landing when it differs from this branch's
#               tree (main moved). Run it immediately before the merge (the steward skill
#               §7); it takes about a minute on this repo. Needs node_modules (npm ci) and
#               the Deno version ci.yml pins; without either it exits 3, never a pass.
#   <branch>    other open PRs' head branches as named on origin (claude/foo)
#
#   Runs from anywhere in the repository; every path is taken from its root.
#
# VERDICT (the last line) and exit code:
#   MERGE CHECK: CLEAN      0  lands clean; nothing below is reported
#   MERGE CHECK: CONFLICT   1  conflicts with the base: merge it in, resolve, run this again;
#                              or, with --verify, the landing fails its type check (a
#                              conflict git cannot see), which no writing clears
#   MERGE CHECK: REVIEW     2  lands clean, but read the lost or resurrected lines, the
#                              duplicate migration numbers (with main or another open PR),
#                              the conflict markers, or main's red or unread CI first;
#                              or `self-merge: held`, which only the PM's typed merge
#                              clears (the steward skill §7), but for a line that ends
#                              `no typed merge clears it`: the session puts that right
#   (exit 3)                   could not check (usage, environment, a shallow clone, a file
#                              name it cannot read), on stderr. Never a pass.
#
# Textual collisions with other PRs are reported and never move the verdict: they are the
# other PR's to resolve after this one merges, and nothing on this branch can fix them. A
# shared migration NUMBER is the exception: it is REVIEW on both PRs, because git never
# says a word about it and either side can renumber (the steward skill §4 says which). The
# landing is simulated as the squash merge this repo uses, so a PR stacked on this one
# shows the conflict it will meet once this one is squashed.
#
# STATED BLIND SPOTS, because an undocumented one reads as coverage (C-38):
#   - A lost line is matched by its exact text, within its own file. A line that existed
#     anywhere in the file at the fork point counts as seen, and one that still appears
#     anywhere in the landed file counts as kept. So dropping a second copy of a line main
#     added is not reported, and neither is a removal inside a binary file or a line with
#     no ASCII letter or digit in it (a lone `}`).
#   - A resurrected line is matched the same way, mirrored: a line landing adds that was in
#     the file at the fork point and is nowhere in main's file now. So bringing back a line
#     main deleted is not reported when another copy of it survives in main's file, nor
#     when the branch had EDITED the line main deleted (its text was never at the fork).
#     A branch that independently adds a line main deleted is reported too, and cleared in
#     writing like a "replaced" line.
#   - Reported and harmless, by design: a line the session rewrote after merging main in
#     (tagged "replaced"), and a line it moved to another file (tagged "deleted"). The
#     session reads each and says why in the PR. A "replaced" tag is not reassurance:
#     reverting main's text to the branch's old text is also a replacement.
#   - The fork point is read off the branch's first-parent chain, so a branch that was
#     rebased has its fork moved up, and a rebased resolution reads as seen.
#   - Duplicate migration numbers are checked against main and against the open PRs
#     NAMED on the command line, never against the ones left off it; the CI job
#     `migration-numbers` (scripts/steward/migration-numbers.sh) checks every open PR.
#     Other hand-numbered lists (the §C / §P entries of engineering-lessons.md) are not.
#   - Main's CI is the latest COMPLETED run of ci.yml on a push to the base branch that
#     passed or failed (a cancelled run says neither). A run still in flight is not read,
#     so a main that is about to go red reads green. The one exception is a RERUN in
#     flight (attempt 2 or later, which ci-rerun.yml starts on every failed main run,
#     CUL-2860): it was red a moment ago, so it is REVIEW until it completes, never read
#     past to an older green run. "This PR is the fix" is judged by
#     file: the branch contains the red commit, touches a file changed between main's
#     last green run and its red one, and its own CI passed on this head. A fix in a file no commit changed (a date-pinned test
#     whose clock ran out) is not recognized; that REVIEW is cleared in writing.
#   - A changed path that git still quotes with core.quotePath off (a tab, a quote or a
#     backslash in its name) stops the check with exit 3 rather than being skipped.
#   - The check reads commits. Uncommitted work is not checked; a note says so.
#   - The self merge verdict's own blind spots are in selfMerge.ts's header.
#   - The production line compares the base with the landed tree, never the deploy
#     records. It covers the gap with main's latest decisive deploy run (failed, manual
#     or unread is REVIEW), so a function whose record is wrong while that run passed
#     on a push goes out on the next merge unreported. A branch that edits this check
#     runs its own copy, so the line it prints about itself is only as honest as the edit.
#   - It finds textual collisions only. Two PRs that merge clean and break each other at
#     runtime are CI's to catch on main. --verify adds the TYPE half of that, nothing more:
#     tests are not run on the landing, so a landing that types clean and fails a test
#     is still CI's to catch on main.
#   - --verify checks the landing against THIS clone's node_modules, so a landing whose
#     package.json or package-lock.json differs from this branch's is exit 3: typed against
#     the old dependencies it could pass with an API main's bump removed (code review). It
#     assumes node_modules was installed from the head's lock: merging main's bump in and
#     skipping `npm ci` types against stale modules unreported. Its
#     Deno steps are the `run:` lines of ci.yml's "Deno check (functions)" and "Deno check
#     (scripts)" steps as the landing has them, matched by exact name: either step renamed,
#     quoted or missing is exit 3. A step whose `run:` is a block (`run: |`) is exit 3.
#   - The "current" skip trusts that this head's own CI ran and passed; the gate's
#     every-check-passed condition is what proves that, never this script.

set -uo pipefail
export LC_ALL=C               # one collation for every sort and comm below
export GIT_LITERAL_PATHSPECS=1 # `app/event/[id].tsx` is a file name, never a glob

die() {
  echo "merge-check: $*" >&2
  exit 3
}

# Paths with non-ASCII characters print raw rather than C-quoted. Every git call below
# goes through this, so a quoted name can only mean a character the check refuses.
git() {
  command git -c core.quotePath=false "$@"
}

base_ref="origin/main"
# Read only by the CI section, and only through `gh api`: the guard puts a stub `gh` on
# PATH, and production uses whatever `gh` the session has.
ci_workflow="ci.yml"
deploy_workflow="edge-deploy.yml"
sim_workflow="sim-smoke.yml"
head_ref="HEAD"
fetch=1
max_list=20
verify=0
# The Deno binary --verify runs. Overridable only so the guard can stand a stub in its
# place; the session's own run uses whatever `deno` is on PATH.
deno_bin=${MERGE_CHECK_DENO:-deno}
others=()
# The self merge verdict's inputs (CUL-2874). Unset labels hold; see section 5.
labels=""
labels_set=0
applied=""
pr_number=""
plan_file=""

while [ $# -gt 0 ]; do
  case "$1" in
    --base)
      [ $# -ge 2 ] || die "--base needs a ref"
      base_ref="$2"
      shift 2
      ;;
    --head)
      [ $# -ge 2 ] || die "--head needs a ref"
      head_ref="$2"
      shift 2
      ;;
    --no-fetch)
      fetch=0
      shift
      ;;
    --all)
      max_list=0
      shift
      ;;
    --verify)
      verify=1
      shift
      ;;
    --labels)
      [ $# -ge 2 ] || die "--labels needs a value (the named issues' labels, comma separated; '' for none)"
      labels="$2"
      labels_set=1
      shift 2
      ;;
    --pr)
      [ $# -ge 2 ] || die "--pr needs this PR's number"
      [[ "$2" =~ ^[1-9][0-9]*$ ]] || die "--pr: $2 is not a PR number"
      pr_number="$2"
      shift 2
      ;;
    --body)
      die "--body is gone (CUL-2925): pass --pr <this PR's number>, and the check reads its body from GitHub"
      ;;
    --plan)
      [ $# -ge 2 ] || die "--plan needs the file holding the plan comment"
      [ -f "$2" ] || die "--plan: $2 is not a file"
      plan_file=$(cd "$(dirname "$2")" && pwd)/$(basename "$2")
      shift 2
      ;;
    --applied)
      [ $# -ge 2 ] || die "--applied needs the migration number the PM typed \`apply\` for"
      applied="$2"
      shift 2
      ;;
    -h | --help)
      awk '/^# USAGE/ { on = 1 } /^# VERDICT/ { on = 0 } on' "$0" | sed 's/^# \{0,1\}//'
      exit 0
      ;;
    -*) die "unknown option $1 (see --help)" ;;
    *)
      others+=("$1")
      shift
      ;;
  esac
done

# The deploy helper lives beside this script, in the repository that holds the script,
# which in the guard's fixtures is not the repository being checked. Read before the cd.
script_dir=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd) || die "cannot find this script's directory"

git rev-parse --is-inside-work-tree >/dev/null 2>&1 || die "not inside a git work tree"
# Pathspecs are relative to the working directory, and `diff --name-only` prints paths
# relative to the root: run from a subdirectory, the two disagree and every per-file
# check silently reads nothing. So the check always runs from the root.
cd "$(git rev-parse --show-toplevel)" || die "cannot reach the repository root"

# `merge-tree --write-tree` (a merge computed without a working tree) arrived in git 2.38.
read -r git_major git_minor < <(command git version | sed -E 's/^git version ([0-9]+)\.([0-9]+).*/\1 \2/')
if [ "${git_major:-0}" -lt 2 ] || { [ "$git_major" -eq 2 ] && [ "${git_minor:-0}" -lt 38 ]; }; then
  die "needs git 2.38 or newer for merge-tree --write-tree (have: $(command git version))"
fi

tmp=$(mktemp -d) || die "cannot create a temporary directory"
trap 'rm -rf "$tmp"' EXIT

# origin/foo -> foo, anything else -> empty (a local ref is never fetched).
branch_on_origin() {
  case "$1" in
    origin/*) printf '%s' "${1#origin/}" ;;
    *) printf '' ;;
  esac
}

# Merge $2 into $1 without a working tree. Sets mt_tree (the result, conflict markers and
# all) and mt_conflicts (the conflicted paths, one per line). Returns 0 clean, 1 conflict;
# anything else ends the script. Called directly, never inside $(...): a `die` in a
# subshell would exit only the subshell and read as a conflict. Only stdout is data; a
# warning on stderr must never be read as the tree id.
mt_tree=""
mt_conflicts=""
merge_of() {
  local out rc
  out=$(git merge-tree --write-tree --name-only --no-messages "$1" "$2" 2>"$tmp/merge-tree.err")
  rc=$?
  case $rc in
    0 | 1) ;;
    *) die "git merge-tree failed on $1 and $2: $(cat "$tmp/merge-tree.err")" ;;
  esac
  mt_tree=$(printf '%s\n' "$out" | head -n 1)
  git cat-file -e "$mt_tree^{tree}" 2>/dev/null || die "git merge-tree printed no tree for $1 and $2"
  if [ "$rc" -eq 0 ]; then
    mt_conflicts=""
    return 0
  fi
  mt_conflicts=$(printf '%s\n' "$out" | tail -n +2 | sed '/^$/d' | sort -u)
  [ -n "$mt_conflicts" ] || die "git merge-tree reported a conflict on $1 and $2 but named no file"
  return 1
}

# Paths changed between two tree-ish, one per line. Renames count as a delete plus an add,
# so a moved file's lines are judged like any other removal.
changed_paths() {
  git diff --name-only --no-renames --no-ext-diff "$1" "$2" | sort -u
}

# A question is asked of a here-string, never of `printf … | grep -q`: grep leaves at the first
# match, a printf still writing is killed, and under pipefail the answer flips. That misread
# this script's own verdict 6 times in 16,000 (measured 2026-12-28).
refuse_quoted() {
  if grep -q '^"' <<<"$1"; then
    die "a changed path has a character git quotes (a tab, a quote or a backslash); check it by hand: $(printf '%s\n' "$1" | grep '^"' | head -n 1)"
  fi
}

count_lines() {
  if [ -z "$1" ]; then echo 0; else printf '%s\n' "$1" | wc -l | tr -d ' '; fi
}

# Up to three items, then "+N more".
short_list() {
  local n
  n=$(count_lines "$1")
  if [ "$n" -le 3 ]; then
    printf '%s\n' "$1" | paste -sd ',' - | sed 's/,/, /g'
  else
    printf '%s, +%s more\n' "$(printf '%s\n' "$1" | head -n 3 | paste -sd ',' - | sed 's/,/, /g')" "$((n - 3))"
  fi
}

# Migration files are numbered by hand, so two branches can each add the next number in
# different files: no textual conflict, and git never says a word.
mig_names() {
  git ls-tree --name-only "$1" -- supabase/migrations/ | sed 's#.*/##' | grep -E '^[0-9]+_' | sort -u
}
# Numbers compare as numbers, printed three wide: 84_ and 084_ are one slot.
mig_dups() {
  mig_names "$1" | grep -oE '^[0-9]+' | awk '{ printf "%03d\n", $0 + 0 }' | sort | uniq -d
}
# Migration files in tree $1 that tree $2 does not have, by name: what $1 adds.
mig_added() {
  comm -23 <(mig_names "$1") <(mig_names "$2")
}

notes=()
mig_clash=()
# An open PR the session named and the check could not read: never a pass, since its
# migrations went unchecked.
others_unread=()
merged=0
if [ "$fetch" -eq 1 ]; then
  for ref in "$base_ref" "$head_ref"; do
    b=$(branch_on_origin "$ref")
    if [ -n "$b" ]; then
      git fetch --quiet origin "+refs/heads/$b:refs/remotes/origin/$b" || die "could not fetch $b from origin"
    fi
  done
  for b in ${others[@]+"${others[@]}"}; do
    b=${b#origin/}
    git fetch --quiet origin "+refs/heads/$b:refs/remotes/origin/$b" 2>/dev/null ||
      { notes+=("could not fetch $b; it is reported from the last fetch, if any"); others_unread+=("$b"); }
  done
fi

base=$(git rev-parse --verify --quiet "$base_ref^{commit}") || die "no such ref: $base_ref"
# Every migration check compares listings; an empty base listing would read as "none".
[ -n "$(mig_names "$base")" ] || die "no migrations listed under supabase/migrations/ on $base_ref; refusing to read that as no duplicates"
head=$(git rev-parse --verify --quiet "$head_ref^{commit}") || die "no such ref: $head_ref"
git merge-base "$base" "$head" >/dev/null 2>&1 ||
  die "no merge base between $base_ref and $head_ref (a shallow clone? run: git fetch --unshallow origin)"

name=$(git rev-parse --abbrev-ref "$head_ref" 2>/dev/null || printf '%s' "$head_ref")
[ "$name" = "HEAD" ] && name="(detached)"
read -r behind ahead < <(git rev-list --left-right --count "$base...$head")
echo "merge-check: $name @ ${head:0:7} on $base_ref @ ${base:0:7} ($ahead ahead, $behind behind)"

# --no-optional-locks: a plain `status` refreshes and rewrites the index, and this script
# promises not to touch it (and must not race another git process for index.lock).
if [ "$head_ref" = "HEAD" ] && [ -n "$(git --no-optional-locks status --porcelain)" ]; then
  notes+=("uncommitted changes are not checked; commit them and run this again")
fi

# ---- 1. Does it land clean? -------------------------------------------------------------

conflicts=""
landed_tree=""
landed_files=""
if merge_of "$base" "$head"; then
  landed_tree=$mt_tree
  landed_files=$(changed_paths "$base" "$landed_tree") || die "git diff failed on the landed tree"
  refuse_quoted "$landed_files"
  echo "main: clean (lands $(count_lines "$landed_files") files)"
else
  conflicts=$mt_conflicts
  echo "main: CONFLICT in $(count_lines "$conflicts") files"
  printf '%s\n' "$conflicts" | sed 's/^/  /'
fi

# ---- 2. Would landing drop lines this branch never saw? ---------------------------------

lost_total=0
back_total=0
new_dups=""
markers=0
if [ -n "$landed_tree" ]; then
  # The fork point is where this branch left main: the first commit on its FIRST-PARENT
  # chain that main contains. A merge of main into the branch is not first-parent, so the
  # walk steps over it to the commit the session actually started from. Every line main
  # added after that point is a line the session never saw.
  fork=""
  while read -r c; do
    if git merge-base --is-ancestor "$c" "$base"; then
      fork=$c
      break
    fi
  done < <(git rev-list --first-parent "$head")
  # No fork point means the check that matters most cannot run: a shallow clone whose
  # history stops between the branch's commits and main's (the merge base can still be
  # found through a merge of main), or a branch that never left main's history at all.
  # A check that could not run is never a pass.
  [ -n "$fork" ] ||
    die "no fork point: $name's first-parent history never reaches $base_ref within this clone (a shallow clone? run: git fetch --unshallow origin)"

  : >"$tmp/lost"
  : >"$tmp/back"
  : >"$tmp/markers"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    git show "$fork:$f" >"$tmp/fork" 2>/dev/null || : >"$tmp/fork"
    git show "$landed_tree:$f" >"$tmp/landed" 2>/dev/null || : >"$tmp/landed"
    git show "$base:$f" >"$tmp/base" 2>/dev/null || : >"$tmp/base"
    # Removed lines, each tagged by its hunk: "replaced" when the hunk also adds lines
    # (a rewrite, or a revert to the branch's old text; the tag cannot tell which),
    # "deleted" when it only removes. Everything before the first hunk is the header.
    git diff --no-renames --no-ext-diff --no-color -U0 "$base" "$landed_tree" -- "$f" >"$tmp/diff" ||
      die "git diff failed on $f"
    awk 'function flush(  i) { for (i = 1; i <= n; i++) print (adds ? "replaced" : "deleted") "\t" buf[i]; n = 0; adds = 0 }
      /^@@/ { if (inhunk) flush(); inhunk = 1; next }
      inhunk && /^-/ { buf[++n] = substr($0, 2); next }
      inhunk && /^\+/ { adds = 1; next }
      END { if (inhunk) flush() }' "$tmp/diff" >"$tmp/removed"
    # A removed line is LOST when the session never saw it (absent at the fork point)
    # and it is gone from the result (absent from the landed file, so a line that only
    # moved is not reported). FILENAME, not NR==FNR: an input that is empty because the
    # file did not exist on that side would otherwise swallow the next input as its set.
    awk -v f="$f" 'FILENAME == ARGV[1] { seen[$0] = 1; next }
      FILENAME == ARGV[2] { kept[$0] = 1; next }
      { tab = index($0, "\t"); kind = substr($0, 1, tab - 1); line = substr($0, tab + 1)
        if (line ~ /[[:alnum:]]/ && !(line in seen) && !(line in kept))
          print kind "\t" f ": " substr(line, 1, 120) }' \
      "$tmp/fork" "$tmp/landed" "$tmp/removed" >>"$tmp/lost"
    # The mirror: a line landing ADDS that was in the file at the fork point and that main
    # no longer has anywhere in it. Main deleted it after this branch forked, and a clean
    # merge would have kept it deleted, so only a resolution (or the branch writing the
    # same line again) can bring it back. Taking a side wholesale does exactly this.
    awk '/^@@/ { inhunk = 1; next } inhunk && /^\+/ { print substr($0, 2) }' "$tmp/diff" >"$tmp/added"
    awk -v f="$f" 'FILENAME == ARGV[1] { seen[$0] = 1; next }
      FILENAME == ARGV[2] { onmain[$0] = 1; next }
      { if ($0 ~ /[[:alnum:]]/ && ($0 in seen) && !($0 in onmain) && !($0 in done)) {
          done[$0] = 1; print f ": " substr($0, 1, 120) } }' \
      "$tmp/fork" "$tmp/base" "$tmp/added" >>"$tmp/back"
    # A resolution committed with its conflict markers still in loses nothing (both sides
    # sit between the markers) and lands clean; only the markers say what happened.
    awk '/^@@/ { inhunk = 1; next } inhunk && /^\+(<<<<<<<|>>>>>>>)( |$)/ { n++ } END { print n + 0 }' \
      "$tmp/diff" >>"$tmp/markers"
  done <<<"$landed_files" || die "the list of changed files could not be read, so nothing after it was checked"
  markers=$(awk '{ s += $1 } END { print s + 0 }' "$tmp/markers")

  lost_total=$(count_lines "$(cat "$tmp/lost")")
  if [ "$lost_total" -eq 0 ]; then
    echo "lost lines: none"
  else
    deleted=$(grep -c '^deleted' "$tmp/lost")
    per_file=$(cut -f2- "$tmp/lost" | awk -F': ' '{ n[$1]++ } END { for (p in n) print p " " n[p] }' | sort)
    echo "lost lines: $lost_total in $(count_lines "$per_file") file(s) ($(short_list "$per_file")), added on main after this branch forked and dropped by landing it: $deleted deleted outright, $((lost_total - deleted)) replaced in their hunk"
    # Outright deletions first: they are the ones with nothing standing in their place.
    { grep '^deleted' "$tmp/lost"; grep '^replaced' "$tmp/lost"; } >"$tmp/lost.sorted"
    if [ "$max_list" -gt 0 ]; then head -n "$max_list" "$tmp/lost.sorted"; else cat "$tmp/lost.sorted"; fi |
      awk '{ tab = index($0, "\t"); printf "  %-8s  %s\n", substr($0, 1, tab - 1), substr($0, tab + 1) }'
    if [ "$max_list" -gt 0 ] && [ "$lost_total" -gt "$max_list" ]; then
      echo "  (+$((lost_total - max_list)) more; --all lists them)"
    fi
  fi

  back_total=$(count_lines "$(cat "$tmp/back")")
  if [ "$back_total" -eq 0 ]; then
    echo "resurrected lines: none"
  else
    per_file=$(awk -F': ' '{ n[$1]++ } END { for (p in n) print p " " n[p] }' "$tmp/back" | sort)
    echo "resurrected lines: $back_total in $(count_lines "$per_file") file(s) ($(short_list "$per_file")), deleted on main after this branch forked and brought back by landing it"
    if [ "$max_list" -gt 0 ]; then head -n "$max_list" "$tmp/back"; else cat "$tmp/back"; fi | sed 's/^/  back      /'
    if [ "$max_list" -gt 0 ] && [ "$back_total" -gt "$max_list" ]; then
      echo "  (+$((back_total - max_list)) more; --all lists them)"
    fi
  fi

  if [ "$markers" -gt 0 ]; then
    echo "conflict markers: landing adds $markers line(s) opening or closing a conflict"
  fi

  # Only a duplicate that landing would ADD counts; one main already carries is history.
  new_dups=$(comm -13 <(mig_dups "$base") <(mig_dups "$landed_tree"))
  if [ -z "$new_dups" ]; then
    echo "migration numbers: no new duplicates"
  else
    echo "migration numbers: landing adds a duplicate $(printf '%s\n' "$new_dups" | paste -sd ',' - | sed 's/,/, /g')"
  fi
else
  echo "lost lines: skipped until the conflict is resolved"
fi

# ---- 3. Other open PRs --------------------------------------------------------------------

git merge-base --is-ancestor "$head" "$base" && merged=1
if [ ${#others[@]} -gt 0 ]; then
  my_files=$(changed_paths "$(git merge-base "$base" "$head")" "$head") || die "git diff failed on $name"

  # What main looks like after this branch lands. This repo squash merges, so the landing
  # is one new commit on main holding the landed tree, never a merge of the branch's own
  # commits: a PR stacked on this branch still carries those commits, and only the squash
  # shape shows the conflict it meets once they arrive on main under a different id.
  landed=""
  if [ "$merged" -eq 1 ]; then
    landed=$base
  elif [ -n "$landed_tree" ]; then
    landed=$(GIT_AUTHOR_NAME=merge-check GIT_AUTHOR_EMAIL=merge-check@example.invalid \
      GIT_COMMITTER_NAME=merge-check GIT_COMMITTER_EMAIL=merge-check@example.invalid \
      git commit-tree "$landed_tree" -p "$base" -m "merge-check: simulated squash") ||
      die "could not simulate the landing"
  fi

  # The migrations this branch would add, by name; empty once it is inside main.
  my_migs=""
  if [ "$merged" -eq 0 ]; then
    if [ -n "$landed_tree" ]; then my_migs=$(mig_added "$landed_tree" "$base"); else my_migs=$(mig_added "$head" "$base"); fi
  fi

  echo "other open PRs:"
  for b in "${others[@]}"; do
    b=${b#origin/}
    rev=$(git rev-parse --verify --quiet "refs/remotes/origin/$b^{commit}") || {
      echo "  $b: not found on origin"
      others_unread+=("$b")
      continue
    }
    if [ "$rev" = "$head" ]; then
      continue
    fi
    mb=$(git merge-base "$base" "$rev") || {
      echo "  $b: no merge base with $base_ref (a shallow clone?)"
      others_unread+=("$b")
      continue
    }
    line="  $b:"
    # Once this branch is inside main there is nothing of its own left to share; the line
    # that matters is the next one.
    if [ "$merged" -eq 0 ]; then
      shared=$(comm -12 <(printf '%s\n' "$my_files" | sed '/^$/d') <(changed_paths "$mb" "$rev"))
      if [ -z "$shared" ]; then
        line="$line shares nothing;"
      else
        line="$line shares $(count_lines "$shared") file(s) ($(short_list "$shared"));"
      fi
    fi
    # Same number, different file: both PRs add the next migration, and neither knows.
    # The same file NAME is not a clash (a PR stacked on this one carries this one's).
    if [ -n "$my_migs" ]; then
      while IFS= read -r theirs; do
        [ -n "$theirs" ] || continue
        num=$((10#${theirs%%_*}))
        mine=$(printf '%s\n' "$my_migs" | awk -v n="$num" -v t="$theirs" '$0 != t && $0 ~ /^[0-9]+_/ && substr($0, 1, index($0, "_") - 1) + 0 == n' | head -n 1)
        if [ -n "$mine" ]; then
          mig_clash+=("migration $(printf '%03d' "$num"): this branch adds $mine and $b adds $theirs")
        fi
      done < <(mig_added "$rev" "$base")
    fi
    merge_of "$base" "$rev"
    now=$mt_conflicts
    if [ -n "$now" ]; then
      line="$line conflicts with main now: $(short_list "$now")"
    else
      line="$line conflicts with main now: none"
    fi
    if [ -n "$landed" ] && [ "$landed" != "$base" ]; then
      merge_of "$landed" "$rev"
      caused=$(comm -13 <(printf '%s\n' "$now" | sed '/^$/d') <(printf '%s\n' "$mt_conflicts" | sed '/^$/d'))
      if [ -n "$caused" ]; then
        line="$line; new conflicts if you land: $(short_list "$caused")"
      else
        line="$line; new conflicts if you land: none"
      fi
    fi
    echo "$line"
  done
fi

if [ ${#others_unread[@]} -gt 0 ]; then
  echo "other open PRs not read: $(printf '%s\n' "${others_unread[@]}" | sort -u | paste -sd ',' - | sed 's/,/, /g'); their migration numbers went unchecked"
fi
if [ ${#mig_clash[@]} -gt 0 ]; then
  echo "migration numbers shared with another open PR:"
  for c in "${mig_clash[@]}"; do echo "  $c"; done
fi

# ---- 4. Is main's CI red? -------------------------------------------------------------------

# owner/repo off the origin URL: github.com:o/r.git, https://github.com/o/r, or a proxy's
# .../git/o/r. Anything else still yields its last two path segments, which the API
# refuses, and a refused read is reported as unread, never as green.
repo_slug() {
  git remote get-url origin 2>/dev/null | sed -E 's#\.git/?$##; s#/+$##; s#^.*[:/]([^/:]+/[^/:]+)$#\1#'
}

# The latest DECISIVE completed run of ci.yml in a JSON page of runs: "success" or a red
# conclusion. Cancelled runs (main's own concurrency cancels a superseded push) and
# skipped ones say nothing about main and are stepped over. Prints conclusion, id, head
# sha, url, tab-separated; nothing when the page holds no decisive run.
decisive_run() {
  jq -r '[.workflow_runs[]? | select(.status == "completed")
            | select(.conclusion == "success" or .conclusion == "failure"
                     or .conclusion == "timed_out" or .conclusion == "startup_failure")][0]
         | select(. != null) | [.conclusion, (.id | tostring), .head_sha, .html_url] | @tsv' "$1"
}

# Main's page reads one more kind of run as decisive: a rerun still in flight (attempt 2 or
# later, not completed), printed as "rerunning". It stands where the red it is rerunning
# stood, so reading past it would turn a red main green for the rerun's length (CUL-2860).
decisive_main_run() {
  jq -r '[.workflow_runs[]?
            | if .status != "completed" and (.run_attempt // 1) > 1 then .conclusion = "rerunning"
              elif .status == "completed" then . else empty end
            | select(.conclusion == "success" or .conclusion == "failure" or .conclusion == "rerunning"
                     or .conclusion == "timed_out" or .conclusion == "startup_failure")][0]
         | select(. != null) | [.conclusion, (.id | tostring), .head_sha, .html_url] | @tsv' "$1"
}

ci_red=0
ci_line=""
main_branch=$(branch_on_origin "$base_ref")
if [ -z "$main_branch" ]; then
  ci_red=1
  ci_line="main's CI: not read ($base_ref is not a branch on origin); REVIEW until it is read"
elif ! command -v gh >/dev/null 2>&1 || ! command -v jq >/dev/null 2>&1; then
  ci_red=1
  ci_line="main's CI: could not read (needs gh and jq on PATH); read it with actions_list before merging"
else
  slug=$(repo_slug)
  if ! gh api "repos/$slug/actions/workflows/$ci_workflow/runs?branch=$main_branch&event=push&per_page=30" \
    >"$tmp/main-runs.json" 2>"$tmp/gh.err" || ! jq -e '.workflow_runs | type == "array"' "$tmp/main-runs.json" >/dev/null 2>&1; then
    ci_red=1
    ci_line="main's CI: could not read ($(head -c 160 "$tmp/gh.err" | tr '\n' ' ')); read it with actions_list before merging"
  else
    read -r concl run_id run_sha run_url < <(decisive_main_run "$tmp/main-runs.json")
    if [ -z "${concl:-}" ]; then
      ci_red=1
      ci_line="main's CI: could not read (no passed or failed run of $ci_workflow on $main_branch in the latest page); silence is not green"
    elif [ "$concl" = "success" ]; then
      ci_line="main's CI: green (run $run_id on ${run_sha:0:7})"
    elif [ "$concl" = "rerunning" ]; then
      ci_red=1
      ci_line="main's CI: RERUNNING (run $run_url on ${run_sha:0:7} is being run again); wait for it to complete"
    else
      # The suspects: every file changed between main's last green run and this red one.
      # No green run on the page, or a commit this clone lacks, leaves only the red commit.
      # The page is newest first, so main's last green run is the first success after it.
      green_sha=$(jq -r --arg red "$run_id" '.workflow_runs as $r
                  | ([$r[] | .id | tostring] | index($red)) as $i
                  | [$r[($i + 1):][] | select(.conclusion == "success")][0].head_sha // empty' "$tmp/main-runs.json")
      suspects=""
      if [ -n "$green_sha" ] && git cat-file -e "$green_sha^{commit}" 2>/dev/null && git cat-file -e "$run_sha^{commit}" 2>/dev/null; then
        suspects=$(changed_paths "$green_sha" "$run_sha")
      elif git cat-file -e "$run_sha^{commit}" 2>/dev/null; then
        suspects=$(git diff-tree --no-commit-id --name-only -r --no-renames "$run_sha" | sort -u)
      fi
      fix_files=""
      own_green=""
      if [ -n "$suspects" ] && [ "$merged" -eq 0 ]; then
        fix_files=$(comm -12 <(changed_paths "$(git merge-base "$base" "$head")" "$head" | sed '/^$/d') <(printf '%s\n' "$suspects" | sed '/^$/d'))
      fi
      # Only a branch that CONTAINS the red commit can be its fix: then its own green run
      # tested a tree with the breakage in it. A branch cut before main went red passes
      # its CI without ever meeting the failure.
      # No `status=` on the own-runs read: GitHub returns zero runs when it is combined with
      # head_sha (measured 2026-11-22, CUL-2234), which hid every fix. decisive_run reads
      # completed runs only.
      if [ -n "$fix_files" ] && git merge-base --is-ancestor "$run_sha" "$head" 2>/dev/null &&
        gh api "repos/$slug/actions/workflows/$ci_workflow/runs?head_sha=$head&per_page=30" \
          >"$tmp/own-runs.json" 2>/dev/null; then
        own_green=$(decisive_run "$tmp/own-runs.json" | awk -F'\t' '$1 == "success" { print $2 }')
      fi
      if [ -n "$own_green" ]; then
        ci_line="main's CI: red (run $run_url on ${run_sha:0:7}); this branch touches $(short_list "$fix_files") and its own CI passed (run $own_green): treated as the fix"
      else
        ci_red=1
        ci_line="main's CI: RED (run $run_url on ${run_sha:0:7}, $concl); fix main first, or land the fix"
        [ -n "$suspects" ] && ci_line="$ci_line; changed since main was last green: $(short_list "$suspects")"
      fi
    fi
  fi
fi
echo "$ci_line"

# The simulator run on main holds nothing, so these are notes and never the verdict. They are
# printed here because `/dispatch` names a red one only when something wakes it after the run
# ends, and whoever merges next reads this. A read that fails says nothing.
if [ -n "${slug:-}" ] && gh api "repos/$slug/actions/workflows/$sim_workflow/runs?branch=$main_branch&event=push&per_page=10" >"$tmp/sim-runs.json" 2>/dev/null; then
  node --experimental-strip-types --no-warnings "$script_dir/checks-cli.ts" --main "$slug" <"$tmp/sim-runs.json" 2>/dev/null
fi

# ---- 5. Is landing it a production write? ------------------------------------------------

# Merging to main runs the deploy workflow (CUL-1147), and the gate's own files decide
# what every later session may do unasked (CUL-1616). A self-merge that does either waits
# for the PM's typed `merge` (CUL-1654, PM ruling 2026-10-10), and nothing written in the
# PR clears it: the steward skill §7 says who may.
#
# GATE_PATHS: the production gate (.claude/hooks/, .claude/settings*.json), the deploy
# path (the workflow, the planner, the upload script; the manifest's holds are judged by
# function below), the self merge deny list and the kept list it reads (CUL-2874), and
# this check with every .ts beside it (by folder, not by name: a rollback skips the self
# merge verdict, so a helper split into a new file would leave its only stop, CUL-3385) and
# the three files that say who may merge (the steward skill, dispatch.md, wrap.md), so a
# branch cannot quietly edit the rule it is judged by. A branch that edits this script still
# runs its own copy; the line below is what an honest copy says about it.
GATE_PATHS='^\.claude/hooks/|^\.claude/settings[^/]*\.json$|^\.github/workflows/edge-deploy\.yml$|^scripts/deploy-edge\.sh$|^scripts/edge-deploy/|^scripts/steward/(merge-check\.sh|[^/]+\.ts)$|^scripts/kept/kept\.ts$|^\.claude/skills/steward/SKILL\.md$|^\.claude/commands/(dispatch|wrap)\.md$'
production=0
production_next="next: a production line or a held self merge is never cleared in writing; only the PM's typed merge in the session that merges clears it, or for a migration PR alone the PM's \`apply <NNN>\` passed as --applied (the steward skill §7)"
redo_next="next: do what that held line says, then run this again; it says then what is the PM's"
if [ "$merged" -eq 1 ] && [ -n "$pr_number" ]; then
  # Run from a checkout of main with the branch left out, it would say CLEAN for a PR it never saw.
  production=1
  echo "self-merge: held"
  echo "  held      the head checked (${head:0:7}) is already inside $base_ref, so nothing of #$pr_number was: name its branch with --head; no typed merge clears it"
  production_next="$redo_next"
fi
if [ -n "$landed_tree" ] && [ "$merged" -eq 0 ]; then
  gate_files=$(printf '%s\n' "$landed_files" | grep -E "$GATE_PATHS" || true)
  deploy_err="$tmp/deploys.err"
  # The failure is keyed on the exit status, never on stderr: a helper killed by a signal
  # or out of memory says nothing, and silence is not "deploys nothing" (code review).
  deploy_unknown=""
  deploy_lines=$(node --experimental-strip-types --no-warnings "$script_dir/deploys-cli.ts" "$base" "$landed_tree" 2>"$deploy_err")
  deploy_rc=$?
  if [ "$deploy_rc" -eq 0 ]; then
    deploy_fns=$(printf '%s\n' "$deploy_lines" | sed '/^$/d' | cut -f1)
  else
    deploy_fns=""
    deploy_unknown=$(head -c 200 "$deploy_err" | tr '\n' ' ')
    [ -n "$deploy_unknown" ] || deploy_unknown="the helper exited $deploy_rc with no message"
  fi
  # The diff is not the whole answer: the workflow deploys every function main changed
  # since its last RECORDED deploy, so after a failed deploy run, or a manual one (a
  # rollback, a single redeploy), the next merge redeploys what main holds whatever it
  # touches. The latest decisive run of the workflow on main says whether that is so.
  deploy_state=""
  if ! command -v gh >/dev/null 2>&1 || ! command -v jq >/dev/null 2>&1; then
    deploy_state="main's last deploy run could not be read (needs gh and jq on PATH)"
  elif ! gh api "repos/$(repo_slug)/actions/workflows/$deploy_workflow/runs?branch=$(branch_on_origin "$base_ref")&status=completed&per_page=30" \
    >"$tmp/deploy-runs.json" 2>"$tmp/gh-deploy.err" || ! jq -e '.workflow_runs | type == "array"' "$tmp/deploy-runs.json" >/dev/null 2>&1; then
    deploy_state="main's last deploy run could not be read ($(head -c 120 "$tmp/gh-deploy.err" | tr '\n' ' '))"
  else
    read -r d_concl d_event d_url < <(jq -r '[.workflow_runs[]? | select(.status == "completed")
        | select(.conclusion == "success" or .conclusion == "failure"
                 or .conclusion == "timed_out" or .conclusion == "startup_failure")][0]
        | select(. != null) | [.conclusion, .event, .html_url] | @tsv' "$tmp/deploy-runs.json")
    if [ -z "${d_concl:-}" ]; then
      deploy_state="main's last deploy run could not be read (no passed or failed run in the latest page)"
    elif [ "$d_concl" != "success" ]; then
      deploy_state="main's last deploy run did not pass ($d_url, $d_concl): this merge redeploys what it left behind"
    elif [ "$d_event" != "push" ]; then
      deploy_state="main's last deploy run was a manual one ($d_url): this merge redeploys every function main changed since its last recorded deploy, a rollback included"
    fi
  fi
  # A rollback (CUL-2885): the landing is exactly the revert of one squash commit on main
  # that carried no migration, so what it deploys is code main already held and deployed,
  # and it needs no typed word. rollback-cli.ts decides; any doubt is "not a rollback".
  # Gate files still stop for the PM: restoring an old gate is still a gate change.
  # Asked whatever the landing deploys: a protected rollback whose reopens are not recorded
  # (exit 4, CUL-2914) is held even on open paths, so a reverted fix never lands unseen.
  # So is a hand made revert of a commit on main that went around `apply` (exit 5,
  # CUL-2918), protected or not: the labels that would say which live in Linear.
  rollback_of="" rollback_unrecorded="" rollback_hand=""
  # Both PRs are read from GitHub by the helper, only once the landing is a rollback
  # (CUL-2925); a read that fails, gh missing included, holds.
  rb_args=("$base" "$head" "$landed_tree" --repo "$(repo_slug)" --base-branch "$(branch_on_origin "$base_ref")")
  [ -n "$pr_number" ] && rb_args+=(--pr "$pr_number")
  rb_out=$(node --experimental-strip-types --no-warnings "$script_dir/rollback-cli.ts" landing "${rb_args[@]}" 2>/dev/null)
  rb_rc=$?
  if [ "$rb_rc" -eq 0 ] && [ -n "$deploy_fns$deploy_unknown$deploy_state" ]; then
    rollback_of="$rb_out"
  elif [ "$rb_rc" -eq 4 ]; then
    rollback_unrecorded="${rb_out#UNRECORDED: }"
  elif [ "$rb_rc" -eq 5 ]; then
    rollback_hand="${rb_out#HAND: }"
  elif [ "$rb_rc" -ne 0 ] && [ "$rb_rc" -ne 6 ]; then
    # Only exit 6 says "not a rollback"; anything else, a crash exiting 1 included, could
    # not tell, and could not tell is never "not a rollback" (CUL-2918).
    rollback_hand="the branch"$'\t'"(unread)"$'\t'"the rollback check could not run (exit $rb_rc), so it holds"
  fi
  if [ -n "$rollback_of" ]; then
    tab=$'\t'
    echo "production: a rollback of ${rollback_of%%"$tab"*} (${rollback_of##*"$tab"}) restores code main held; its deploy needs no typed word (CUL-2885)"
    [ -n "$deploy_fns" ] && echo "  redeploys $(printf '%s\n' "$deploy_lines" | sed '/^$/d' | cut -f1 | paste -sd, - | sed 's/,/, /g')"
    [ -n "$deploy_state" ] && echo "  redeploys $deploy_state"
    deploy_fns="" deploy_unknown="" deploy_state=""
  fi
  deploys_text=""
  [ -n "$deploy_fns" ] && deploys_text=$(printf '%s\n' "$deploy_lines" | sed '/^$/d' | awk -F'\t' '{ printf "%s%s (%s)", (NR > 1 ? ", " : ""), $1, $2 } END { print "" }')
  # The self merge verdict (CUL-2874): the deny list decides, never the size or the
  # session's own reading. A rollback is PR-29's case above and skips it; its gate files
  # still stop. A verdict the helper could not give is held, never open.
  sm_out="" sm_rc=0
  if [ -z "$rollback_of" ]; then
    sm_args=("$base" "$landed_tree")
    [ -n "$deploy_fns" ] && sm_args+=(--deploys "$(printf '%s\n' "$deploy_fns" | paste -sd, -)")
    sm_unread="$deploy_unknown"
    [ -n "$deploy_state" ] && sm_unread="${sm_unread:+$sm_unread; }$deploy_state"
    [ -n "$sm_unread" ] && sm_args+=(--deploy-unread "$sm_unread")
    [ "$labels_set" -eq 1 ] && sm_args+=(--labels "$labels")
    [ -n "$applied" ] && sm_args+=(--applied "$applied")
    [ -n "$pr_number" ] && sm_args+=(--pr "$pr_number" --repo "$(repo_slug)" --base-branch "$(branch_on_origin "$base_ref")")
    sm_args+=(--head "$head")
    [ -n "$plan_file" ] && sm_args+=(--plan "$plan_file")
    sm_out=$(node --experimental-strip-types --no-warnings "$script_dir/selfMerge-cli.ts" "${sm_args[@]}" 2>"$tmp/selfmerge.err")
    sm_rc=$?
    sm_says=${sm_out%%$'\n'*}
    if [ "$sm_rc" -gt 1 ] || { [ "$sm_says" != "self-merge: open" ] && [ "$sm_says" != "self-merge: held" ]; }; then
      sm_why=$(head -c 200 "$tmp/selfmerge.err" | tr '\n' ' ')
      sm_out=$(printf 'self-merge: held\n  held      the verdict could not be read (%s), so it holds' "${sm_why:-the helper exited $sm_rc with no message}")
      sm_rc=1
    fi
  fi
  # Held whatever the deny list said, beside its own reasons (CUL-2914).
  if [ -n "$rollback_unrecorded" ]; then
    tab=$'\t'
    rb_what="${rollback_unrecorded%"$tab"*}"
    sm_out=$(printf 'self-merge: held\n  held      a protected rollback of %s (%s) whose reopens are not recorded: %s (CUL-2914)\n%s' \
      "${rb_what%%"$tab"*}" "${rb_what##*"$tab"}" "${rollback_unrecorded##*"$tab"}" "$(printf '%s\n' "$sm_out" | tail -n +2)")
    sm_rc=1
  fi
  if [ -n "$rollback_hand" ]; then
    tab=$'\t'
    rb_what="${rollback_hand%"$tab"*}"
    sm_out=$(printf 'self-merge: held\n  held      a hand made revert of %s (%s), held as a rollback: %s (CUL-2918)\n%s' \
      "${rb_what%%"$tab"*}" "${rb_what##*"$tab"}" "${rollback_hand##*"$tab"}" "$(printf '%s\n' "$sm_out" | tail -n +2)")
    sm_rc=1
  fi
  if [ -z "$gate_files" ] && [ -z "$deploy_fns" ] && [ -z "$deploy_unknown" ] && [ -z "$deploy_state" ]; then
    [ -n "$rollback_of" ] || echo "production: landing deploys no Edge Function and edits nothing of the production gate"
  elif [ "$sm_rc" -eq 1 ] || [ -n "$gate_files" ]; then
    production=1
    echo "production: landing it is a production write; a self-merge waits for the PM's typed merge"
    [ -n "$deploy_fns" ] && echo "  deploys   $deploys_text"
    [ -n "$deploy_unknown" ] && echo "  deploys   could not tell, treated as deploying: ${deploy_unknown}"
    [ -n "$deploy_state" ] && echo "  deploys   $deploy_state"
    [ -n "$gate_files" ] && echo "  edits     $(short_list "$gate_files")"
  fi
  if [ -n "$sm_out" ]; then
    printf '%s\n' "$sm_out" | head -1
    # Held: its reasons. Open: the lifted hits its reviews opened (A12, CUL-2994).
    sm_lines=$(printf '%s\n' "$sm_out" | tail -n +2)
    sm_total=$(count_lines "$sm_lines")
    if [ "$max_list" -gt 0 ] && [ "$sm_total" -gt "$max_list" ]; then
      printf '%s\n' "$sm_lines" | head -n "$max_list"
      echo "  (+$((sm_total - max_list)) more; --all lists them)"
    elif [ -n "$sm_lines" ]; then
      printf '%s\n' "$sm_lines"
    fi
    if [ "$sm_rc" -eq 1 ]; then
      # A PR that lands something other than what was checked: the session puts that right first,
      # and the run after it says what, if anything, is left for the PM's word.
      if grep -q '^  held .*; no typed merge clears it$' <<<"$sm_out"; then
        production_next="$redo_next"
      fi
      production=1
    elif [ -n "$deploy_fns" ]; then
      echo "  deploys   $deploys_text; every path it touches is open or reviewed, so it merges itself (CUL-2874, CUL-2994)"
    fi
  fi
fi

# ---- 6. With --verify: does the landing type check? -----------------------------------

# The conflict git cannot see: this branch and main each pass CI, and together they do not
# type check (72918c0, 2026-10-03). Only a landing whose tree differs from this branch's
# own can hold one, since CI already typed the branch's tree. A check that could not run
# is exit 3, never a pass; a type error on the landing is CONFLICT, because its fix is the
# same as a textual conflict's (bring main in, fix, push) and no writing clears it.
landing_broken=0
if [ "$verify" -eq 1 ]; then
  if [ -n "$conflicts" ]; then
    echo "landing types: skipped until the conflict is resolved"
  elif [ "$merged" -eq 1 ]; then
    echo "landing types: skipped ($name is already inside $base_ref)"
  elif [ "$landed_tree" = "$(git rev-parse "$head^{tree}")" ]; then
    echo "landing types: skipped (current: landing it lands this branch's own tree, which its CI type checked)"
  else
    root_dir=$(pwd)
    tsc_js="$root_dir/node_modules/typescript/bin/tsc"
    [ -f "$tsc_js" ] || die "--verify: no node_modules/typescript under $root_dir (run npm ci); a landing that cannot be type checked is never a pass"
    for dep in package.json package-lock.json; do
      if [ "$(git rev-parse --verify --quiet "$landed_tree:$dep")" != "$(git rev-parse --verify --quiet "$head:$dep")" ]; then
        die "--verify: the landing changes $dep, so this clone's node_modules is not the landing's; bring $base_ref in, npm ci, push, and run this again"
      fi
    done
    command -v "$deno_bin" >/dev/null 2>&1 || die "--verify: no $deno_bin on PATH; a landing that cannot be type checked is never a pass"
    ci_yml=$(git show "$landed_tree:.github/workflows/ci.yml" 2>/dev/null) || die "--verify: the landing has no .github/workflows/ci.yml to read the Deno pin and steps from"
    pinned=$(printf '%s\n' "$ci_yml" | sed -nE 's/^[[:space:]]*deno-version:[[:space:]]*([^[:space:]#]+).*/\1/p' | head -n 1)
    [ -n "$pinned" ] || die "--verify: ci.yml pins no deno-version"
    have=$("$deno_bin" --version 2>/dev/null | head -n 1 | awk '{ print $2 }')
    [ "$have" = "$pinned" ] || die "--verify: deno ${have:-(unreadable)} here, CI pins $pinned; a check at another version is not CI's check"
    # The `run:` line of a named ci.yml step, or nothing when the step is not there.
    step_run() {
      printf '%s\n' "$ci_yml" | awk -v want="- name: $1" '
        { line = $0; sub(/^[[:space:]]+/, "", line) }
        on && line ~ /^- name:/ { exit }
        on && line ~ /^run:[[:space:]]/ { sub(/^run:[[:space:]]+/, "", line); print line; exit }
        line == want { on = 1 }'
    }
    deno_cmds=()
    for step in "Deno check (functions)" "Deno check (scripts)"; do
      cmd=$(step_run "$step")
      [ -n "$cmd" ] || die "--verify: ci.yml has no \"$step\" step with a run: line to mirror (matched by exact name)"
      # Only a plain `deno check` with arguments is run: the line comes from the landing's
      # own ci.yml, and nothing in it may chain, substitute or redirect.
      case "$cmd" in
        "deno check "*) ;;
        *) die "--verify: ci.yml's \"$step\" step runs something other than deno check: $cmd" ;;
      esac
      if grep -q '[;&|$`<>(){}\\]' <<<"$cmd"; then
        die "--verify: ci.yml's \"$step\" run: line has shell syntax; refusing to run it: $cmd"
      fi
      deno_cmds+=("${cmd#deno check }")
    done

    # The landing as files, written through a private index: the session's index, working
    # tree and branches are never touched (the promise at the top of this file).
    land="$tmp/land"
    mkdir -p "$land" || die "--verify: cannot create the landing directory"
    GIT_INDEX_FILE="$tmp/land.index" git read-tree "$landed_tree" &&
      GIT_INDEX_FILE="$tmp/land.index" git --work-tree="$land" checkout-index --all --force ||
      die "--verify: could not write the landing out"
    ln -s "$root_dir/node_modules" "$land/node_modules" || die "--verify: could not link node_modules into the landing"

    : >"$tmp/types.out"
    # tsc exits 1 or 2 on diagnostics. Anything else, or a failure that names no TS error
    # (node missing, killed, out of memory), is a check that did not run.
    (cd "$land" && node "$tsc_js" --noEmit --pretty false -p .) >"$tmp/tsc.out" 2>&1
    tsc_rc=$?
    if [ "$tsc_rc" -ne 0 ]; then
      if { [ "$tsc_rc" -eq 1 ] || [ "$tsc_rc" -eq 2 ]; } && grep -qE 'error TS[0-9]+' "$tmp/tsc.out"; then
        landing_broken=1
        grep -E 'error TS[0-9]+' "$tmp/tsc.out" | sed 's/^/tsc: /' >>"$tmp/types.out"
      else
        die "--verify: tsc did not run on the landing (exit $tsc_rc): $(head -c 200 "$tmp/tsc.out" | tr '\n' ' ')"
      fi
    fi
    for args in "${deno_cmds[@]}"; do
      # Unquoted on purpose: the step's globs (scripts/*.deno.ts) expand inside the landing,
      # as they do in CI's shell. The line was refused above if it held shell syntax.
      # shellcheck disable=SC2086
      (cd "$land" && NO_COLOR=1 "$deno_bin" check $args) >"$tmp/deno.out" 2>&1
      deno_rc=$?
      [ "$deno_rc" -eq 0 ] && continue
      # A type error opens its line with TSnnnn [ERROR]; a local module the landing lost (a
      # rename on main that a branch still imports) is `Module not found "file://`, as ci.yml's
      # own warm step reads it. Any other failure (a module the network would not serve, a
      # crash) says nothing about the landing's types.
      broken_re='^TS[0-9]+ \[ERROR\]|Module not found "file://|Relative import path'
      if [ "$deno_rc" -eq 1 ] && grep -qE "$broken_re" "$tmp/deno.out"; then
        landing_broken=1
        grep -E "$broken_re|^[[:space:]]+at " "$tmp/deno.out" | sed 's/^[[:space:]]*/deno: /' >>"$tmp/types.out"
      else
        die "--verify: deno check $args did not run on the landing (exit $deno_rc): $(head -c 200 "$tmp/deno.out" | tr '\n' ' ')"
      fi
    done
    if [ "$landing_broken" -eq 1 ]; then
      echo "landing types: BROKEN; this branch and $base_ref pass apart and fail together ($behind behind)"
      if [ "$max_list" -gt 0 ]; then head -n "$max_list" "$tmp/types.out"; else cat "$tmp/types.out"; fi | sed 's/^/  /'
    else
      echo "landing types: tsc and $((${#deno_cmds[@]})) deno check step(s) pass on the simulated landing ($behind behind, deno $pinned)"
    fi
  fi
fi

for n in ${notes[@]+"${notes[@]}"}; do
  echo "note: $n"
done

if [ -n "$conflicts" ]; then
  echo "next: git merge $base_ref, resolve per the steward skill, then run this again"
  echo "MERGE CHECK: CONFLICT"
  exit 1
fi
if [ "$landing_broken" -eq 1 ]; then
  echo "next: git merge $base_ref, fix the type errors above, push, let CI pass, then run this again with --verify"
  echo "MERGE CHECK: CONFLICT"
  exit 1
fi
if [ "$lost_total" -gt 0 ] || [ "$back_total" -gt 0 ] || [ -n "$new_dups" ] || [ ${#mig_clash[@]} -gt 0 ] ||
  [ ${#others_unread[@]} -gt 0 ] || [ "$markers" -gt 0 ] || [ "$ci_red" -eq 1 ]; then
  echo "next: restore each lost line, or say in the PR why it goes; delete each resurrected line, or say why it returns; renumber a duplicate migration (the steward skill §4); remove every conflict marker; wait for main to go green, or land its fix"
  [ "$production" -eq 1 ] && echo "$production_next"
  echo "MERGE CHECK: REVIEW"
  exit 2
fi
# Last, and alone: a production write is REVIEW whatever else passed.
if [ "$production" -eq 1 ]; then
  echo "$production_next"
  echo "MERGE CHECK: REVIEW"
  exit 2
fi
echo "MERGE CHECK: CLEAN"
exit 0
