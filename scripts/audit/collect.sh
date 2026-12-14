#!/usr/bin/env bash
# /audit's tool run (CUL-3187): every counter the pack reads, into one scratch folder.
#
#   bash scripts/audit/collect.sh <dir> [--tests]
#
# Nothing here is installed in the repo and nothing here edits it: each tool runs from npx
# with no config file, so the audit adopts no linter by running one. A tool that fails
# leaves no output, and `cli.ts pack` then prints that number as "not measured". That is
# the point of running them apart: one broken tool never reads as a clean result.
#
# --tests times the whole Jest suite (minutes). Without it the pack lists slow tests as
# not measured.
set -uo pipefail

DIR="${1:?usage: collect.sh <dir> [--tests]}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
mkdir -p "$DIR"
DIR="$(cd "$DIR" && pwd)"
cd "$ROOT"
: > "$DIR/tools.tsv"

run() { # name, then the command
  local name="$1"; shift
  local start=$SECONDS
  "$@" > "$DIR/$name.log" 2>&1
  printf '%s\t%s\t%ss\n' "$name" "$?" "$((SECONDS - start))" | tee -a "$DIR/tools.tsv"
}

SRC=(app components hooks store lib constants widgets)

# Unused files, exports and dependencies. knip needs a TypeScript beside it under npx.
run knip bash -c "npx --yes -p typescript@5 -p @types/node -p knip@5 knip --no-progress --no-exit-code --reporter json > '$DIR/knip.json'"

# Copied code, source only: duplication between tests is expected and would drown it.
run jscpd npx --yes jscpd@4 "${SRC[@]}" supabase/functions --ignore '**/*.test.ts,**/*.test.tsx,**/node_modules/**' --min-lines 12 --min-tokens 120 --reporters json --output "$DIR/jscpd" --silent

# Four rules, no config: import cycles, the two hook rules, empty blocks.
run oxlint bash -c "npx --yes oxlint@latest --import-plugin --react-plugin -A all -D import/no-cycle -D react/rules-of-hooks -D react/exhaustive-deps -D eslint/no-empty --ignore-pattern '**/*.test.*' -f json ${SRC[*]} > '$DIR/oxlint.json'"

# Shipped dependencies only: most Expo audit noise sits in build tooling.
run npm-audit bash -c "npm audit --omit=dev --json > '$DIR/npm-audit.json'"

run expo-doctor npx --yes expo-doctor

# The mean of the last 25 green CI runs, in minutes.
run ci bash -c "gh api 'repos/{owner}/{repo}/actions/workflows/ci.yml/runs?per_page=40&status=success' --jq '[.workflow_runs[:25][] | ((.updated_at|fromdate)-(.run_started_at|fromdate))] | {minutes: ((add/length/6|round)/10)}' > '$DIR/ci.json'"

if [[ "${2:-}" == "--tests" ]]; then
  run jest npx jest --json --outputFile="$DIR/jest.json" --silent
fi

# An empty or unparseable output is a tool that did not run: remove it so the pack says so.
for f in knip.json oxlint.json npm-audit.json ci.json jest.json jscpd/jscpd-report.json; do
  [[ -f "$DIR/$f" ]] && ! node -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$DIR/$f" 2>/dev/null && rm -f "$DIR/$f"
done
echo "collected into $DIR"
