Alias: Visit summary

**What it is, in plain words:** on a saved vet visit, two taps turn the owner's notes, questions and paperwork into a short sorted account. Every line opens the words it came from. It lists what was not written down. It never says how the pet is doing. Then Ask can recall a visit, and then facts the owner confirms reach the Signal.

**Spec:** `docs/nyx-visit-summary-requirements.md` (canonical copy is in the repo; the repo file wins on divergence). **Mock:** `docs/culprit-visit-summary-mockups.html`. **Rulings:** [CUL-2782](<https://linear.app/projectnyx/issue/CUL-2782>). **Discovery:** `docs/visit-summary-discovery-2026-11.md`.

**Flag:** `visit_summary`, an allowlist holding the PM's account only until PR-10.

**Forecast:** 17 rows. At 18 the fork returns to the PM.

## Before kickoff: the PM's calls

| \# | Call | Recommendation | Holds |
| -- | -- | -- | -- |
| O1 | How a PDF reaches the AI: pictures of its pages, or the file itself | Pictures | PR-08a, PR-08b |
| O2 | The proposed edits to the vet visits, Vet Files and Ask specs (spec §13) | Approve | PR-04 (first two), PR-11 (Ask) |
| O3 | The PM's real documents for the test | Upload when ready | PR-09 |

## Run order

| PR | Issue(s) | What it is | After | Lane |
| -- | -- | -- | -- | -- |
| **1 · The summary** |  |  |  |  |
| 01 | [CUL-1456](<https://linear.app/projectnyx/issue/CUL-1456>) | Exact shape check on every privileged storage read | — | edge-shared |
| 02 | [CUL-3022](<https://linear.app/projectnyx/issue/CUL-3022>) | Spike: can the server turn PDF pages into pictures; what the phone renderers draw | — | docs |
| 03 | [CUL-3023](<https://linear.app/projectnyx/issue/CUL-3023>) | Migration: the summary table, the permission scope, the flag, the cap row | — | migration |
| 04 | [CUL-3024](<https://linear.app/projectnyx/issue/CUL-3024>) | The function: notes, questions and photos; validation; fixtures; the reader guard | PR-01, PR-03, ruling O2 | edge |
| 05 | [CUL-3025](<https://linear.app/projectnyx/issue/CUL-3025>) | The build ready mock round | — | mock |
| 06 | [CUL-3026](<https://linear.app/projectnyx/issue/CUL-3026>) | The screens: sheet, summary, sources, visit card, every state | PR-04, PR-05, the PM's reaction to PR-05 | ui |
| 07 | [CUL-3027](<https://linear.app/projectnyx/issue/CUL-3027>) | Updating a summary | PR-06 | edge, ui |
| 08a | [CUL-3028](<https://linear.app/projectnyx/issue/CUL-3028>) | Turn a PDF's pages into pictures | PR-02, ruling O1 | pdf |
| 08b | [CUL-3029](<https://linear.app/projectnyx/issue/CUL-3029>) | PDFs in the summary: limits, refusals, page pointers | PR-04, PR-06, PR-08a | edge, ui |
| 09 | [CUL-3030](<https://linear.app/projectnyx/issue/CUL-3030>) | The real document test | PR-08b, the PM's documents (O3) | docs |
| 10 | [CUL-3031](<https://linear.app/projectnyx/issue/CUL-3031>) | Go wide: policy, consent copy, App Privacy answers, device pass | PR-07, PR-09 | legal |
| **2 · Ask recalls a visit** |  |  |  |  |
| 11 | [CUL-3032](<https://linear.app/projectnyx/issue/CUL-3032>) | Ask reads the stored summary | PR-07, ruling O2 (Ask) | ask |
| 12 | [CUL-3033](<https://linear.app/projectnyx/issue/CUL-3033>) | A visit quote in an Ask answer opens its source | PR-11 | ask, ui |
| **3 · Save from this visit** |  |  |  |  |
| 13 | [CUL-3034](<https://linear.app/projectnyx/issue/CUL-3034>) | Mock round for Save | PR-06 | mock |
| 14 | [CUL-3035](<https://linear.app/projectnyx/issue/CUL-3035>) | Migration: mark records that came from a visit | the PM's reaction to PR-13 | migration |
| 15 | [CUL-3036](<https://linear.app/projectnyx/issue/CUL-3036>) | The summary proposes things to save | PR-07, PR-14 | edge |
| 16 | [CUL-3037](<https://linear.app/projectnyx/issue/CUL-3037>) | Confirm a proposal on its real form | PR-15 | ui |

**Critical path to a summary on the PM's phone:** PR-01 → PR-03 → PR-04 → PR-06

**Critical path to going wide:** PR-06 → PR-08b → PR-09 → PR-10

**Never at the same time:** 03 → 14 (migrations, strict order). 04, 07, 08b, 15, one at a time (all edit `supabase/functions/summarize-visit/`). 06, 07, 08b, 16, one at a time (all edit the summary screens). 05, 13, one at a time (one mock file).

**Allowed, and named:** 01, 02, 03 and 05 may all start at once.

Done means (rows): 01, 02, 03, 04, 05, 06, 07, 08a, 08b, 09, 10, 11, 12, 13, 14, 15, 16

Ship bar: each milestone ships when its rows have merged with no harm open that passed the gate. Milestone 1 goes wide only through PR-10.

## Build notes

Every row reads the spec first. The sections named are the row's scope.

**PR-01 · storage key shape check.** The issue is the plan. One shared helper in `supabase/functions/_shared/`, called before every service role `download()`. Privileged: runs the `rls-privacy-reviewer`. Done when: a path holding `..`, `%2e%2e` or a foreign first segment is refused by a deno test for each caller, and no caller reaches Storage without the helper. Hotspot: `_shared/incident-analysis.ts`.

**PR-02 · PDF spike.** Read `docs/research/2026-12-visit-summary-pdf-support.md` §4.1, §7, §8. Measure, do not reason: (a) does a WASM PDF renderer run in a Supabase Edge Function inside its CPU and memory limits, on a 2 page and a 10 page file; (b) how this repo deploys functions and whether static WASM files ship; (c) what iOS PDFKit and Android PdfRenderer draw for white text, form fields, annotations and optional layers. Deliverable: a dated brief in `docs/research/`, its index row, and a `§V` correction on the extraction brief's page cost line. Synthetic files only. No app code merges. Done when: the brief says "server works" or "server does not" with numbers.

**PR-03 · migration.** Spec §7.1, §7.4, §8, §9. Plan gated: schema, RLS, deletion. Read `.claude/rules/migrations.md` and the `supabase-sync` skill. One table, pet scoped, one row per visit; per verb RLS (owner select and delete, no client insert or update); the removal triggers exactly as §7.4 lists them; the same pet trigger; the permission scope; the `visit_summary` allowlist key; the `ai_usage` cap row. Runs the `rls-privacy-reviewer`. Done when: the reviewer's attacks (delete the visit, delete a file, unlink a file, edit a quoted line out, another pet's visit) each leave no row. Merge gate: the PM's `apply <NNN>`.

**PR-04 · the function.** Spec §3, §4.2, §7.2, §7.3, §8, §10. Plan gated: privileged reads, a clinical surface. New `supabase/functions/summarize-visit/`. Read the `clinical-guardrails` and `nyx-voice` skills, the clinical brief §B, the privacy brief §C.5, the ground truth brief. Forced tool call like the sibling functions; closed line types; every typed line carries a verbatim quote found in the source; I4's scan is deterministic code. The write is one transaction with the liveness check (§7.2 item 8). Extends `guards/visitReaders.test.ts` as §7.4 says. Runs both reviewers. Done when: the mandatory fixtures pass, the two real visits meet acceptance 1 to 3 from the ground truth brief's answer key, and the log capture test is green. Hotspot: `guards/visitReaders.test.ts`.

**PR-05 · build ready mock round.** `.claude/rules/docs.md` build ready contract. Round 6 of `docs/culprit-visit-summary-mockups.html`, republished to the same URL as one proposal with a ledger. Adds the not entitled state and the limit lines for PDFs. Done when: `/design-critique`'s contract lens passes. Merge gate: none; the PM's reaction gates PR-06.

**PR-06 · the screens.** Spec §4.1, §4.2, §4.5, §7.1. Built from PR-05's round. Read `.claude/rules/ui.md` and `copy.md`, `docs/culprit-in-app-brand-requirements.md` (night grounds), `docs/nyx-vet-visits-requirements.md` §4.4. The summary is fetched, not mirrored to SQLite. With the flag off nothing renders and no request is made. Done when: acceptance 4 and 7 pass and every state in §4.5 has a component test.

**PR-07 · updating.** Spec §4.3. Server decides out of date from the manifest; the client only renders it. Previous ticks are kept; a new file is ticked. A failed update leaves the earlier row. Done when: acceptance 5 passes and a test shows an edit that removes a quoted line deletes the row.

**PR-08a · pages into pictures.** Spec §4.4; the PDF brief §8. Shape depends on PR-02 and ruling O1: a native module through `expo-dev-client` (a new binary and a device check), or a server module. Page count and the locked check live here. If O1 rules for the file itself, this row is dropped and PR-08b grows. Done when: fixtures 1, 2, 6, 11 and 12 from the brief render or refuse as stated.

**PR-08b · PDFs in the summary.** Spec §4.4, §10. Plan gated: privileged reads. Bytes sniffed, limits enforced before send, the cap counted per page and failing closed, page pointers on every PDF line, the "pages 1 to 10 of N" line, refusal copy. Runs the `rls-privacy-reviewer`. Done when: the brief's thirteen fixtures pass, the hidden text fixture included.

**PR-09 · the real document test.** Spec §11. Interactive with the PM, never auto. Runs the summary on the PM's documents, scores every line against the paper by hand, writes a dated brief. No real person, vet or clinic name enters the repo. Done when: the brief records per line accuracy and every wrong line has a fixture or a filed finding.

**PR-10 · go wide.** Spec §7.5, §13. Kept: legal and App Store. Policy §3, §6, §7; the consent copy; `docs/app-privacy-answers.md`; the Settings line about stored summaries; the device pass. Site changes follow the two repo rule (`Repo: culprit-web` for the published policy). Merge gate: the PM approves the wording. GA gate: the PM widens the allowlist.

**PR-11 · Ask reads the summary.** Spec §5; `docs/nyx-ask-requirements.md` §6. Plan gated: a new reader of health text, a clinical surface. Caller's client under RLS; never an out of date summary; never a past opinion restated as the pet's state. Runs both reviewers. Done when: the fixture "is her weight okay?" with a September opinion and a live December finding returns the finding and quotes the opinion only as a dated quote, or not at all.

**PR-12 · Ask quote opens its source.** Spec §5. Reuses PR-06's source screens. Done when: a component test opens the marked sentence from an Ask answer.

**PR-13 · mock round for Save.** Spec §6; discovery §3.2. Build ready. Draws each proposal kind, the already on record label, the disabled state while out of date. Merge gate: none; the PM's reaction gates PR-14 to PR-16.

**PR-14 · origin marker migration.** Spec §6. Plan gated: schema. A pointer to the visit on rows a proposal started; no quote. Merge gate: the PM's `apply <NNN>`.

**PR-15 · proposals.** Spec §6; discovery §3.2; the clinical brief's fact verdicts. Plan gated: clinical. Runs the `adversarial-reviewer` on each fact rule. Done when: no proposal ever carries a dose, a date, a length, a diagnosis or an opinion, and the "discussed and never given" course fixture proposes nothing.

**PR-16 · confirm.** Spec §6. Opens the shipped forms with the name set and the quote beside it. The call instruction part waits for the Vet instructions project's screen and ships dark without it. Done when: a confirmed course with no dose logged feeds neither the care question nor the correlation cap (tests on both).

## Related, not on the run order

[CUL-3020](<https://linear.app/projectnyx/issue/CUL-3020>) share · [CUL-3021](<https://linear.app/projectnyx/issue/CUL-3021>) papers filed with no visit.

## Board
