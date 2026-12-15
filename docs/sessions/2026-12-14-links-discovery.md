# Links discovery: a pasted link as v0.1 of video

**Date:** 2026-12-14
**One thing:** P4 L1 — A v0.1 is a probe: name now the number that would tell you owners want native video · check: pending
**Mode:** DISCOVERY, interactive with the PM. [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178), project *Links: attach what Culprit can't hold*. Shipped via #1762.

## What the PM asked

The PM filmed their cat and wanted the clip on the vomit log, without Culprit hosting video: let an owner attach a link to wherever the clip lives, maybe anywhere a photo attaches (the food library's product pages, for one). Deliverables: a Linear project and a mock.

Kickoff rulings (asked as four questions): the link is for the owner in the app, not the vet report (R-1); mock rich previews, host-only as the fallback (R-2); ask the owner personas where links belong (R-3); make it dispatch-ready and call 1.2.0 timing later (R-4).

## What happened

1. **Found the backlog item.** [CUL-507](https://linear.app/projectnyx/issue/CUL-507) (video as evidence, parked) had a September discovery that rejected "link out", defined there as opening the Camera app or noting that a video exists. A pasted link reachable from the record is a different shape; the spec says why (§1).
2. **Project and spec.** New project with a discovery milestone; spec `docs/nyx-links-requirements.md` with seven team calls (T-1 to T-7: the door on the saved record, no typing beyond the paste, the preview read once on the phone with no server fetch, nothing reads a link's content, the full address always shown, never ask an owner to go public, ship dark behind a `links` flag).
3. **Mock round 1** (exploratory, night chrome), then **an owner panel**: 5 seats × 2 runs, pre-registered and pushed before any run, one isolated verifier. No pre-registered decision rule fired. The verifier confirmed the model of a link reads right (TB1 and TB4, 10 of 10) and surfaced what moves the design: who can see a link (10 of 10 asked unprompted; 6 of 10 read the preview as Culprit seeing into their Drive), a removed link's address left on the server, unearned titles and indistinguishable private cards, a door label that promised a Photos picker, a play glyph that promised in-app playback, and a red Remove that worried every seat. Surfaces: only visits carry a real owner line beyond incidents, and even that reach was frame-prompted; food stays L1 and drew an affiliate suspicion.
4. **Spec v1.0 and mock round 2.** Team calls applied (door label, hold-menu line, no play glyph, Paste chip hides once used); five decision briefs written (D-L1 to D-L5); stimulus artifacts fixed; D-L3 and D-L5 drawn side by side. Published: https://claude.ai/artifact/5cd9yVNsy5u4E9JYuX5Dgw
5. **Run order.** Milestone *1 · Links on incidents (v0.1)*, rows PR-01 to PR-06 ([CUL-3179](https://linear.app/projectnyx/issue/CUL-3179) to [CUL-3184](https://linear.app/projectnyx/issue/CUL-3184)) on the project page in the dispatch format, with Done means and a ship bar. PR-01 waits on D-L4 and D-L5; PR-04 on D-L3 and D-L5.
6. **Round 2 rulings** (PM): D-L1 incidents and food, both the meal record and the library, with the owner panel asked to weigh in; D-L3 (c), no line about who can see a link, plus a prompt pointing the owner at the vet; D-L4 (a) scrub on removal; D-L5 (a) the day added and an optional Rename. The PM also asked for delight, a fast way back to a clip at the vet, a fresh page, and competitive intel.
7. **Competitive sweep** (`docs/research/2026-12-links-competitive-sweep.md`): no pet app found lets an owner paste a link to a clip. Two found put video behind a paywall. Patterns taken: pin the clip to the event, placeholder first, preview read on the sender's device, a quiet ghost for broken links, a share sheet that picks the destination record.
8. **Mock round 3** on a fresh page (rounds 1 and 2 left it). The door follows the symptom, not the camera (T-8: cough and sneeze had no door). Food: the meal section, and one link per food on library columns (T-9). Retrieval drawn as options: (A) the visit page, (B) a History filter row, (C) a Clips shelf, with A and B recommended. Four delight moments for the PM's reaction. Nine steals from the sweep.
9. **Owner panel 2**, pre-registered and pushed before any run. The sheet leaked the walk into the unaided questions; a clean five-run rerun replaced them, and the deviation leads the report. Verified: no rule fired; unaided, 0 of 5 reached for a link on a meal or a food, and 5 of 5 reached for a photo of the bowl; retrieval 5 of 5 on each path. Four team calls applied, among them *Refused* on the meal frame, where the mock had drawn the softening the intake invariant forbids.
10. **Spec v1.1, Linear.** Four new rows ([CUL-3188](https://linear.app/projectnyx/issue/CUL-3188) to [CUL-3191](https://linear.app/projectnyx/issue/CUL-3191)); the run order is now ten rows; [CUL-3186](https://linear.app/projectnyx/issue/CUL-3186) is down to D-L2 and D-L6.
11. **The last rulings** (PM): D-L2 (a), so [CUL-507](https://linear.app/projectnyx/issue/CUL-507) moved into the project's *Later · native video* milestone, as Backlog; D-L6, A and B, which unblocked [CUL-3190](https://linear.app/projectnyx/issue/CUL-3190) and [CUL-3191](https://linear.app/projectnyx/issue/CUL-3191) and took the Clips shelf off the mock. Spec v1.2. [CUL-3186](https://linear.app/projectnyx/issue/CUL-3186) closed.
12. **Delight ruled in** (PM): the return chip, the develop and the tick ride PR-04; Share to Culprit became PR-11 ([CUL-3195](https://linear.app/projectnyx/issue/CUL-3195)) in its own milestone after GA, because it needs a native build. R-4 stays the PM's later call. The PM asked not to have to type `apply <NNN>`; that rule is cross-project, so it went to the PM as a decision brief rather than an edit.
13. **Migration gate kept** (PM): option (c), every migration still waits for the typed `apply <NNN>` ([CUL-3196](https://linear.app/projectnyx/issue/CUL-3196), closed). Every row that carries a schema change waits for it as before.

## Along the way

- The panel round is the fourth synthetic round; panel 3 (medication, danieljmarkii/project-nyx#1744) creates `docs/panel-ledger.md`, so this round's 14 ledger rows wait in its own doc (§2.3) and [CUL-3185](https://linear.app/projectnyx/issue/CUL-3185) enters them once the ledger lands. Creating the file here would have collided. Panel 2 adds 7 more.
- CI's clock test in `components/log/SimpleEventConfirm.test.tsx` failed any run after 9 PM UTC; fixed in this PR.
- Routed: the shipped intake chips' *Picked* against *Refused* ([CUL-2206](https://linear.app/projectnyx/issue/CUL-2206)), History's "2 not read" ([CUL-1262](https://linear.app/projectnyx/issue/CUL-1262)), and a meal taking no photo, parked as [CUL-3194](https://linear.app/projectnyx/issue/CUL-3194).

## Open for the PM

R-4, the timing against 1.2.0. Nothing else: every design ruling is in, and the migration gate stays as it is.
