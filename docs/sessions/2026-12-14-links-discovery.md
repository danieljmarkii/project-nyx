# Links discovery: a pasted link as v0.1 of video

**Date:** 2026-12-14
**Mode:** DISCOVERY, interactive with the PM. [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178), project *Links: attach what Culprit can't hold*. Shipped via the PR on `claude/brave-lovelace-7ctn79`.

## What the PM asked

The PM filmed their cat and wanted the clip on the vomit log, without Culprit hosting video: let an owner attach a link to wherever the clip lives, maybe anywhere a photo attaches (the food library's product pages, for one). Deliverables: a Linear project and a mock.

Kickoff rulings (asked as four questions): the link is for the owner in the app, not the vet report (R-1); mock rich previews, host-only as the fallback (R-2); ask the owner personas where links belong (R-3); make it dispatch-ready and call 1.2.0 timing later (R-4).

## What happened

1. **Found the backlog item.** [CUL-507](https://linear.app/projectnyx/issue/CUL-507) (video as evidence, parked) had a September discovery that rejected "link out", defined there as opening the Camera app or noting that a video exists. A pasted link reachable from the record is a different shape; the spec says why (§1).
2. **Project and spec.** New project with a discovery milestone; spec `docs/nyx-links-requirements.md` with seven team calls (T-1 to T-7: the door on the saved record, no typing beyond the paste, the preview read once on the phone with no server fetch, nothing reads a link's content, the full address always shown, never ask an owner to go public, ship dark behind a `links` flag).
3. **Mock round 1** (exploratory, night chrome), then **an owner panel**: 5 seats × 2 runs, pre-registered and pushed before any run, one isolated verifier. No pre-registered decision rule fired. The verifier confirmed the model of a link reads right (TB1 and TB4, 10 of 10) and surfaced what moves the design: who can see a link (10 of 10 asked unprompted; 6 of 10 read the preview as Culprit seeing into their Drive), a removed link's address left on the server, unearned titles and indistinguishable private cards, a door label that promised a Photos picker, a play glyph that promised in-app playback, and a red Remove that worried every seat. Surfaces: only visits carry a real owner line beyond incidents, and even that reach was frame-prompted; food stays L1 and drew an affiliate suspicion.
4. **Spec v1.0 and mock round 2.** Team calls applied (door label, hold-menu line, no play glyph, Paste chip hides once used); five decision briefs written (D-L1 to D-L5); stimulus artifacts fixed; D-L3 and D-L5 drawn side by side. Published: https://claude.ai/artifact/5cd9yVNsy5u4E9JYuX5Dgw
5. **Run order.** Milestone *1 · Links on incidents (v0.1)*, rows PR-01 to PR-06 ([CUL-3179](https://linear.app/projectnyx/issue/CUL-3179) to [CUL-3184](https://linear.app/projectnyx/issue/CUL-3184)) on the project page in the dispatch format, with Done means and a ship bar. PR-01 waits on D-L4 and D-L5; PR-04 on D-L3 and D-L5.

## Along the way

- The panel round is the fourth synthetic round; panel 3 (medication, danieljmarkii/project-nyx#1744) creates `docs/panel-ledger.md`, so this round's 14 ledger rows wait in its own doc (§2.3) and [CUL-3185](https://linear.app/projectnyx/issue/CUL-3185) enters them once the ledger lands. Creating the file here would have collided.

## Open for the PM

Five rulings, filed together as [CUL-3186](https://linear.app/projectnyx/issue/CUL-3186) on the `Waiting on PM` label: D-L1 surfaces, D-L2 where CUL-507 lives, D-L3 who can see a link (privacy), D-L4 scrub a removed link (privacy), D-L5 telling clips apart (better than T-2). R-4 timing stays the PM's later call.
