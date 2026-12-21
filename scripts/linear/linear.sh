#!/usr/bin/env bash
# Linear writes for sessions (CUL-2909): scripts/linear/linear.sh <command> …
# One stable path, so one allow rule in .claude/settings.json covers every write.
set -euo pipefail
exec node --experimental-strip-types --no-warnings "$(dirname "${BASH_SOURCE[0]}")/cli.ts" "$@"
