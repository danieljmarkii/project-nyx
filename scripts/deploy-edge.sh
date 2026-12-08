#!/usr/bin/env bash
#
# deploy-edge.sh — bundle a Supabase Edge Function into a single, self-contained,
# deploy-ready ESM file, with offline verification, for the cloud dev environment.
#
# WHY THIS EXISTS (B-082)
# -----------------------
# The cloud env has neither the Supabase CLI nor a Supabase access token, and
# `deno bundle` is removed/unstable in modern Deno — so the historical
# "deno-bundled artifact" and "supabase functions deploy" paths are both dead
# here. The repeatable path is: esbuild-bundle the function into ONE file, verify
# it, then deploy that file via the Supabase MCP `deploy_edge_function` tool
# (which an agent calls — see docs/edge-deploy-runbook.md). The one function that
# genuinely needs bundling is `generate-signal`, whose `protein.ts` re-exports
# `../../../lib/protein.ts` — a shared module that escapes the function directory
# and therefore can't ride along in a plain multi-file upload. esbuild inlines it.
#
# WHAT IT DOES
# ------------
#   1. Provisions esbuild + deno on demand (single install — see the prune note).
#   2. Runs the function's deno test suite (best-effort; see verification note).
#   3. Bundles src -> .edge-build/<name>/index.ts (un-minified, readable, utf8).
#   4. Syntax-checks the bundle offline (`node --check`).
#   5. Prints the bundle path, sha256, and exact deploy instructions.
#
# By default it does NOT deploy — it builds and prints instructions. `--deploy`
# (with SUPABASE_ACCESS_TOKEN set) uploads the bundle itself, shipping the exact
# bytes just verified here. Since CUL-1147 that is what the Deploy Edge Functions
# workflow runs for every function a merge to main changed; a session never runs
# `--deploy` by hand (docs/edge-deploy-runbook.md § Break glass is the exception).
# With `--deploy`, a test run that does not pass is a hard failure, never a warning.
#
# USAGE
#   scripts/deploy-edge.sh <function-name> [--no-test] [--minify] [--out PATH]
#   scripts/deploy-edge.sh --provision-only
#
#   <function-name>   directory under supabase/functions/ (e.g. generate-signal)
#   --deploy          ALSO deploy the bundle (needs SUPABASE_ACCESS_TOKEN); without
#                     this the script only builds and prints instructions
#   --provision-only  install the pinned esbuild + Supabase CLI and exit (the
#                     workflow does this in a step that cannot see the token)
#   --no-verify-jwt   deploy with JWT verification off (view-report ONLY)
#   --project-ref REF override the project (default aigchluqluzuhtbfllgh)
#   --no-test         skip the deno test verification step
#   --minify          minify the bundle (default: OFF — readable + clean read-back)
#   --out PATH        override output path (default .edge-build/<name>/index.ts)
#   -h, --help        show this help
#
set -euo pipefail

# ----- args ------------------------------------------------------------------
FUNCTION=""
RUN_TESTS=1
MINIFY=0
OUT=""
DEPLOY=0
PROVISION_ONLY=0
NO_VERIFY_JWT=0
PROJECT_REF="${SUPABASE_PROJECT_REF:-aigchluqluzuhtbfllgh}"

# Exact versions, so the Codespace and the workflow bundle and upload with the same
# tools, and so the workflow never runs an unpinned package where the token can
# reach it. Bump deliberately; the next deploy of every function then uses the new one.
ESBUILD_VERSION="0.28.2"
SUPABASE_CLI_VERSION="2.117.0"
# Only installed when no system deno exists (the workflow always has one, from
# setup-deno); pinned to the same version ci.yml tests with.
DENO_NPM_VERSION="2.9.4"

usage() { sed -n '2,44p' "$0" | sed 's/^# \{0,1\}//'; exit "${1:-0}"; }

while [ $# -gt 0 ]; do
  case "$1" in
    --no-test) RUN_TESTS=0; shift ;;
    --minify)  MINIFY=1; shift ;;
    --out)     OUT="${2:?--out needs a path}"; shift 2 ;;
    --deploy)  DEPLOY=1; shift ;;
    --provision-only) PROVISION_ONLY=1; RUN_TESTS=0; shift ;;
    --no-verify-jwt) NO_VERIFY_JWT=1; shift ;;
    --project-ref)   PROJECT_REF="${2:?--project-ref needs a ref}"; shift 2 ;;
    -h|--help) usage 0 ;;
    -*) echo "Unknown flag: $1" >&2; usage 1 ;;
    *)  if [ -z "$FUNCTION" ]; then FUNCTION="$1"; shift; else echo "Unexpected arg: $1" >&2; usage 1; fi ;;
  esac
done

[ "$PROVISION_ONLY" = 1 ] || [ -n "$FUNCTION" ] || { echo "error: function name required" >&2; usage 1; }

# ----- paths -----------------------------------------------------------------
REPO_ROOT="$(git rev-parse --show-toplevel 2>/dev/null)" || REPO_ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$REPO_ROOT"

if [ "$PROVISION_ONLY" = 0 ]; then
  FUNC_DIR="supabase/functions/${FUNCTION}"
  ENTRY="${FUNC_DIR}/index.ts"
  [ -d "$FUNC_DIR" ] || { echo "error: no such function directory: $FUNC_DIR" >&2; exit 1; }
  [ -f "$ENTRY" ]    || { echo "error: no entrypoint: $ENTRY" >&2; exit 1; }
  [ -z "$OUT" ] && OUT=".edge-build/${FUNCTION}/index.ts"
fi

BIN="$REPO_ROOT/node_modules/.bin"
log()  { printf '\n\033[1m▸ %s\033[0m\n' "$*"; }
warn() { printf '\033[33m  ⚠ %s\033[0m\n' "$*"; }
ok()   { printf '\033[32m  ✓ %s\033[0m\n' "$*"; }

# ----- 1. provision tools ----------------------------------------------------
# esbuild, the Supabase CLI (only when deploying) and deno (only when no system
# deno exists) are NOT runtime deps of the app, so they live out of package.json
# and are installed on demand. CRITICAL: install them in ONE `npm install` — a
# second `npm install --no-save X` PRUNES the first not-saved package (npm removes
# anything extraneous to the lockfile). This bit us during B-082 validation. So
# when any one of them is missing or at the wrong version, the whole set goes in
# together.
has_version() { [ -x "$BIN/$1" ] && [ "$("$BIN/$1" --version 2>/dev/null | head -1)" = "$2" ]; }
want=("esbuild@${ESBUILD_VERSION}")
stale=0
has_version esbuild "$ESBUILD_VERSION" || stale=1
if [ "$DEPLOY" = 1 ] || [ "$PROVISION_ONLY" = 1 ]; then
  want+=("supabase@${SUPABASE_CLI_VERSION}")
  has_version supabase "$SUPABASE_CLI_VERSION" || stale=1
fi
if [ "$RUN_TESTS" = 1 ] && ! command -v deno >/dev/null 2>&1; then
  want+=("deno@${DENO_NPM_VERSION}")
  [ -x "$BIN/deno" ] || stale=1
fi
if [ "$stale" = 1 ]; then
  # esbuild and the Supabase CLI ship their binaries as optional dependencies and
  # need no install script; the deno package links its binary in one.
  scripts_flag=(--ignore-scripts)
  case " ${want[*]} " in *" deno@"*) scripts_flag=() ;; esac
  log "Provisioning ${want[*]} (npm install --no-save, single command)"
  npm install --no-save ${scripts_flag[@]+"${scripts_flag[@]}"} "${want[@]}" >/dev/null 2>&1 \
    && ok "installed ${want[*]}" \
    || { echo "error: failed to install ${want[*]}" >&2; exit 1; }
fi
if [ "$PROVISION_ONLY" = 1 ]; then
  ok "esbuild $("$BIN/esbuild" --version), supabase CLI $("$BIN/supabase" --version)"
  exit 0
fi
ESBUILD="$BIN/esbuild"
DENO="$(command -v deno >/dev/null 2>&1 && command -v deno || echo "$BIN/deno")"

# ----- 2. verify (deno test) -------------------------------------------------
# Behaviour gate: run the function's own test suite. NOTE the env reality — tests
# that import remote deps (https://deno.land/std/...) need network, which the
# cloud sandbox blocks, so those suites HANG/FAIL to fetch here. generate-signal's
# suite uses node:assert and runs fully offline. We therefore treat the step as:
#   pass (exit 0)             -> ✓
#   ran and reported failures -> ✗ HARD FAIL (a real regression)
#   timed out / couldn't fetch deps -> ⚠ WARN (env limit; verify where networked)
if [ "$RUN_TESTS" = 1 ] && ls "$FUNC_DIR"/*.test.ts >/dev/null 2>&1; then
  # The function's own suite — plus the _shared suite whenever the entrypoint
  # imports _shared/: the bundle INLINES that module, so a _shared regression
  # ships with this function even if the function's own tests never hit it.
  TEST_DIRS=("$FUNC_DIR/")
  if grep -qE "from ['\"]\.\./_shared/" "$FUNC_DIR"/*.ts 2>/dev/null \
     && ls supabase/functions/_shared/*.test.ts >/dev/null 2>&1; then
    TEST_DIRS+=("supabase/functions/_shared/")
  fi
  log "Verifying: deno test ${TEST_DIRS[*]}"
  test_log="$(mktemp)"
  trap '[ -n "${test_log:-}" ] && rm -f "$test_log"' EXIT
  # `--allow-read=supabase/functions` is LOAD-BEARING, not cruft, and its absence
  # here was a real gap: `deno test` grants no filesystem permission by default,
  # and `detectionSoftDelete.test.ts` (B-071) READS `generate-signal/index.ts` to
  # assert every query feeding the detection engine still carries its
  # `.is('deleted_at', null)` filter. Without the grant that guard fails
  # `NotCapable` — and the failure matches the `| N failed |` pattern below, so
  # this script hard-failed EVERY `generate-signal` deploy verification on a
  # permissions error dressed up as a test failure. `.github/workflows/ci.yml`
  # has carried the flag since B-390; this is the same grant, read-only and
  # scoped to the same directory.
  # `--lock=deno.lock`, as in ci.yml: every remote module the suite loads is
  # checked against its committed hash.
  if timeout 180 "$DENO" test --lock=deno.lock --allow-read=supabase/functions "${TEST_DIRS[@]}" >"$test_log" 2>&1; then
    # `|| true` keeps the count-extraction from tripping set -e/pipefail if a
    # suite somehow prints no "N passed" line.
    ok "tests passed ($(grep -oE '[0-9]+ passed' "$test_log" | tail -1 || true))"
  else
    rc=$?
    tail -8 "$test_log" | sed 's/^/    /'
    # Match both the Deno 2.x summary ("... | N failed |") and the Deno 1.x form
    # ("test result: FAILED.") so a REAL failure always hard-fails — never slips
    # into the warn branch if the npm deno package ever pins an older major.
    if grep -qE '\| [1-9][0-9]* failed' "$test_log" || grep -qiE 'FAILED\.' "$test_log"; then
      echo "error: deno tests FAILED — fix before deploying" >&2; exit 1
    elif [ "$DEPLOY" = 1 ]; then
      # The warn branches below exist for a sandbox that cannot fetch test deps.
      # A deploy never ships code whose tests did not pass, whatever the reason.
      echo "error: deno tests did not complete (exit $rc); --deploy never ships code whose tests did not pass" >&2; exit 1
    elif [ "$rc" = 124 ]; then
      warn "deno test timed out — remote test deps unreachable in this sandbox."
      warn "Run 'deno test $FUNC_DIR/' in a networked env to verify behaviour."
    else
      warn "deno test did not complete (likely remote-dep fetch blocked in sandbox)."
      warn "Run 'deno test $FUNC_DIR/' in a networked env to verify behaviour."
    fi
  fi
else
  [ "$RUN_TESTS" = 1 ] && warn "no *.test.ts in $FUNC_DIR — skipping behaviour verification"
fi

# ----- 3. bundle -------------------------------------------------------------
# Externals: ALL runtime specifiers Deno resolves natively (https://, jsr:, npm:,
# node:) stay external — esbuild only inlines the function's own relative .ts
# files (including the cross-package ../../../lib/protein.ts that is the whole
# reason bundling is needed). --charset=ascii escapes every non-ASCII character
# in the bundle to \uXXXX: the bundle travels the MCP deploy hop as text, and raw
# UTF-8 bytes were Latin-1-misread there once, baking mojibake ("Â·"/"â") into
# the deployed generate-report — every entity-encoded char survived, every raw
# literal was corrupted (first real vet report, 2026-07-03). ASCII-escaped
# literals are transport-proof; the cost is a less pretty dashboard read-back.
# Un-minified by default so the artifact stays readable and diffable.
log "Bundling $ENTRY -> $OUT"
mkdir -p "$(dirname "$OUT")"
esbuild_args=(
  "$ENTRY"
  --bundle
  --format=esm
  --platform=neutral
  "--external:https://*"
  "--external:jsr:*"
  "--external:npm:*"
  "--external:node:*"
  --charset=ascii
  --legal-comments=none
  --outfile="$OUT"
)
[ "$MINIFY" = 1 ] && esbuild_args+=(--minify-whitespace --minify-syntax)
"$ESBUILD" "${esbuild_args[@]}"
ok "bundled ($(wc -c <"$OUT" | tr -d ' ') bytes, $(wc -l <"$OUT" | tr -d ' ') lines)"

# Sanity: the external runtime imports must survive, and no relative import may
# escape the function dir (that would mean a dep wasn't inlined).
if grep -qE "from ['\"]\.\./" "$OUT"; then
  echo "error: bundle still contains an escaping relative import — a dep was not inlined" >&2; exit 1
fi

# ----- 4. offline syntax gate ------------------------------------------------
log "Syntax-checking the bundle (node --check)"
node --check "$OUT" && ok "valid JS syntax"

# ----- 5. deploy (opt-in, needs SUPABASE_ACCESS_TOKEN) -----------------------
#
# WHY THIS STAGES THE BUNDLE INSTEAD OF DEPLOYING FROM supabase/functions/.
# `supabase functions deploy` would re-bundle from source, which puts us back at
# the mercy of how the CLI walks imports that escape the function directory
# (`../../../lib/protein.ts`, `../generate-signal/detection.ts`). The artifact
# this script already produced is self-contained by construction, so we hand the
# CLI a throwaway project containing exactly that one file. The CLI then has no
# module graph to get wrong, and what ships is byte-identical to what `node
# --check` just validated and whose sha256 is printed below.
#
# --use-api bundles server-side, so no Docker daemon is needed (Codespaces).
#
# A FUNCTION WITH static/ (render-pdf-page, CUL-3045) is the exception. Its WASM
# engines reach the worker only as static files beside the code, and the PM's
# renderer ruling (2026-12-08, CUL-3028) is: local CLI bundle, never --use-api. So
# its static/ is staged beside the bundle, named in the staged config.toml as
# `static_files`, and the CLI bundles with Docker. The pinned CLI falls back to the
# API IN SILENCE when Docker is not running (a warning, then the API path), so a
# static function refuses to deploy unless `docker info` answers first.
SHA="$(sha256sum "$OUT" | cut -d' ' -f1)"
STATIC_DIR="$FUNC_DIR/static"

if [ "$DEPLOY" = 1 ]; then
  log "Deploying $FUNCTION to project $PROJECT_REF"
  if [ -z "${SUPABASE_ACCESS_TOKEN:-}" ]; then
    echo "error: --deploy needs SUPABASE_ACCESS_TOKEN in the environment." >&2
    echo "       Mint one at https://supabase.com/dashboard/account/tokens and export it." >&2
    echo "       Never commit it; in Codespaces add it as a Codespace secret." >&2
    exit 1
  fi

  STAGE="$(mktemp -d)"
  # shellcheck disable=SC2064
  trap "rm -rf '$STAGE'" EXIT
  mkdir -p "$STAGE/supabase/functions/$FUNCTION"
  cp "$OUT" "$STAGE/supabase/functions/$FUNCTION/index.ts"
  printf 'project_id = "%s"\n' "$PROJECT_REF" > "$STAGE/supabase/config.toml"

  if [ -d "$STATIC_DIR" ]; then
    if ! docker info >/dev/null 2>&1; then
      echo "error: $FUNCTION ships static files and deploys with Docker bundling, never --use-api" >&2
      echo "       (PM ruling, CUL-3028). Docker is not running here, and the CLI would fall" >&2
      echo "       back to the API without failing, so this deploy stops instead." >&2
      exit 1
    fi
    cp -R "$STATIC_DIR" "$STAGE/supabase/functions/$FUNCTION/static"
    # static_files paths are relative to the supabase/ directory.
    printf '\n[functions.%s]\nstatic_files = [ "./functions/%s/static/*" ]\n' "$FUNCTION" "$FUNCTION" >> "$STAGE/supabase/config.toml"
    ok "staged static/ ($(find "$STATIC_DIR" -type f | wc -l | tr -d ' ') files) for Docker bundling"
    deploy_args=(functions deploy "$FUNCTION" --project-ref "$PROJECT_REF" --workdir "$STAGE")
  else
    deploy_args=(functions deploy "$FUNCTION" --project-ref "$PROJECT_REF" --use-api --workdir "$STAGE")
  fi
  # The CLI defaults verify_jwt ON. Every function in this project is `true`
  # EXCEPT view-report — deploying that one without this flag would silently
  # start rejecting the unauthenticated share-link reads it exists to serve.
  if [ "$NO_VERIFY_JWT" = 1 ]; then
    deploy_args+=(--no-verify-jwt)
    warn "deploying with verify_jwt DISABLED — correct only for view-report"
  fi

  # The pinned CLI provisioned in step 1, never `npx supabase@latest`.
  "$BIN/supabase" "${deploy_args[@]}"
  ok "deployed — confirm the version bumped and status is ACTIVE:"
  echo "     https://supabase.com/dashboard/project/$PROJECT_REF/functions/$FUNCTION/details"
  echo "     Then smoke-test: a JWT'd call with a bogus id should return a clean 4xx, not WORKER_ERROR."
  exit 0
fi

# ----- 6. report + deploy instructions --------------------------------------
cat <<EOF

$(printf '\033[1m✅ Deploy-ready bundle\033[0m')
   function : $FUNCTION
   path     : $OUT
   sha256   : $SHA

This build is for local verification. Deploys run from the Deploy Edge
Functions workflow: merging to main deploys every function whose code changed,
and Actions → Deploy Edge Functions → Run workflow redeploys or rolls one back.
Break glass (Actions unavailable): docs/edge-deploy-runbook.md.
EOF
