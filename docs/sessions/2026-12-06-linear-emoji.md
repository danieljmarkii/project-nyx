# Linear gets emoji: an icon per project, one emoji per open issue

**Date:** 2026-12-06

The PM asked for more emoji in Linear as a quality of life upgrade, relevant or tangential to each name.

**What changed in Linear**

- **Projects:** all 42 got an emoji in Linear's `icon` field (🚢 App Store 1.2.0, 🧶 Loose ends, 🕊️ Workflow v2, 📰 Vet report v2, 🥊 The FAB round 2). Names are unchanged.
- **Issues:** 1,231 open titles (In Progress, Todo, Backlog) now carry one emoji, after any `PR-NN ·` or `B-NNN:` prefix. Only the title changed.
- **Left alone on purpose:** 7 `/dispatch:` ruling indexes (machine-owned, found by that prefix) and 122 staleness-decay candidates (no live project, not High or Urgent, untouched since before 2026-10-07), so renaming does not reset the backlog groomer's 60-day close clock on them.
- **One failure:** CUL-157's title is 518 characters, over Linear's 512 limit, so it cannot take an emoji until it is shortened.

**Why the icon field and not the name.** `/dispatch` matches PR titles and branch slugs against the project name (`scripts/dispatch/plan.ts`), and `/dispatch <name>` looks projects up by name. An emoji in the name would quietly unmatch merged rows. Issue titles are safe: the dispatcher finds `PR-NN` anywhere in a title, and `CUL-NNN` closing reads PR text, not issue titles.

**Side effect, accepted.** Renaming bumped `updatedAt` on every renamed issue. The groomer's 13b staleness test already tolerates bulk bumps (it fails toward keeping), and the true decay candidates were skipped.

**Convention:** written into CLAUDE.md (§ Where the Work Is Tracked, § Backlog Protocol issue shape); two redundant lines trimmed to stay under the byte ratchet. Shipped via the session's PR.
