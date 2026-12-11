# Data export: the product team's critique of spec v0.1 and mock round 3
**🧊 Frozen, 2026-12-11.** A point-in-time review; corrections go in a dated §V at the foot, never in place (`.claude/rules/docs.md`).
**Issue:** [CUL-232](https://linear.app/projectnyx/issue/CUL-232) · **Target:** `docs/nyx-data-export-requirements.md` v0.1 and `docs/culprit-data-export-mockups.html` round 3 ([artifact](https://claude.ai/artifact/JRqzRW1QnTsnAke38n1eH9)) · **Feeds:** spec v1.0, the build-ready mock round, and the Linear project.

---

## Verdict

**READY WITH CONDITIONS.** Six lenses say ready with conditions; the Data Scientist says not ready. The frame holds: the file states facts, puts the urgent finding first, never addresses the AI, and its table inventory matches the schema. What fails is a set of quiet ways the v0.1 text lets an assistant reassure an owner whose pet may be unwell, plus three privacy defects in Everything. Every one is a sentence, a shared predicate or a row; none needs a redraw.

| Lens | Verdict | One line |
|---|---|---|
| Pet owner, Jordan (diet-trial dog) | Ready with conditions | Easy to find and send. An off-diet zero or an empty findings section can read as a clean trial or an all-clear. |
| Pet owner, Sam (grazing cat) | Ready with conditions | Eating is not counted, a free-fed bowl leaves no trace. Wants Settings to share several pets' AI files at once. |
| Data Scientist (adversarial-reviewer) | **Not ready** | Withheld zeros printed, an any-entry denominator, no intake count, one-photo negations, the "through" stamp, six spec-versus-code errors. |
| Veterinarian, Dr. Chen | Ready with conditions | Cached findings, photo clearances, intake as a sign, and absence as unknown must be spec rules. Stay dark until the round trip passes. |
| Trust and Safety (rls-privacy-reviewer) | Ready with conditions | The AI depth's RLS boundary holds. Confused-deputy Storage reads, an undeletable staged zip, and soft deletes reaching children only through the parent. |
| Dir. of Engineering with QA | Ready with conditions | The facts layer does not exist. The rows chain and share files, and the round trip is ordered after GA. |
| Designer | Ready with conditions | The urgent call shows as a bare count, sheets stack on sheets, the prompt rides a toast. One noun on both doors. |

## R-1 resolves to (a)

The PM deferred R-1 on the team's agreement. All seven lenses agree with one export at two depths, each on conditions, so R-1 is ruled **(a)** with these conditions carried into v1.0:

1. `README.md` inside Everything is byte-identical to the AI file, enforced by a test.
2. The AI file keeps full intake and coverage honesty; nothing is trimmed to make it shorter.
3. Everything never leads with AI sharing, and its sheet lists the identifiers it carries.
4. The CSVs carry live-row, `deleted_at` and provenance columns.
5. A multi-pet zip uses one folder per pet.
6. Everything ships as its own rows, behind the AI file.
7. Both doors use one owner-facing noun.

## Decision briefs for the PM

**GC-4 · What Settings › Your data offers** (a persona conflict)
- **Deciding:** whether Settings can share AI files for several pets at once, or offers Everything only.
- **Options:** **(a) Everything only, recommended:** the AI file goes one pet per share from that pet's tab, which gains an "Everything for <pet>" link; one file and one question about one named pet. (b) Also multi-pet AI: one AI file per selected pet in a single share, with a plural starter question. (c) No Settings entry: account rows (consent, legal, reminders) would have nowhere to go.
- **Dissent:** Sam prefers (b): a two-cat owner asking "whose vomit is it?" needs both records in one conversation.
- **Consequence:** (a) removes multi-pet AI from §3 and §5.6. (b) adds a multi-pet arm to the round trip and the build-ready mock. Everything stays in Settings either way.

**GC-5 · The project's shape** (D3: the forecast was 7 rows, the corrected cut is about 15)
- **Deciding:** how the project is cut in Linear, and whether the AI file can go GA before Everything.
- **Options:** **(a) One project, staged, recommended:** milestones Foundations, AI file, Everything, Found along the way; the AI file goes GA when its milestone passes the round trip. (b) One project, one release. (c) Two projects.
- **Why (a):** the AI file is the wedge and carries the clinical risk, so it is proven and released alone; Everything's privacy rows need their own reviews.
- **Consequence / Forecast:** 15 rows. Keeps R-4 (GA, with an operations off switch that is not the beta gate). Leaves the 1.2.0 call open, since only the AI file milestone would need to fit. Unseats no earlier ruling.

**PMD-3 · Soft-deleted rows in Everything** (a Stakes call that travels with the Everything milestone, D2; it can be ruled now or at that milestone's start)
- **Deciding:** whether Everything's CSVs include rows the owner deleted that the server still holds.
- **Options:** **(a) Include them with `deleted_at`, never in the AI file or README counts, recommended by Trust and Safety:** a data-rights export returns what is held. (b) Exclude them and say so in the README and the policy.
- **Consequence:** the AI depth excludes them either way, so no AI file row waits on this.

## Team defaults (the PM can veto any)

- **PMD-4:** no IANA zone at either depth. The file states the zone as the app shows it. Re-ruling B-085 for Everything is a Stakes call that travels with that milestone.
- **GAP-16:** the export is a pushed screen routed like the vet report, never a sheet over a sheet.
- **GAP-17:** the owner is told before Share that the question is copied; the toast after Share goes. §10 adds a "file plus a bare question" arm. R-2 is not reopened.
- **GAP-27:** the entries layout (pipe table vs key-value) is fixed by the round trip's result, not assumed.
- **WBC-2:** the door drops "Ask" and "whole"; the honesty line names the pet. A nyx-voice pass runs on the final copy.
- **GAP-25, GAP-26:** the file lists what Culprit cannot record at all; the starters gain an intake question in the owner's voice (never "picky") when the record has ratings or a free-fed bowl.
- **App Review 5.1.2(i):** probably not triggered (the owner shares a file; the app sends nothing to an AI). The submission row carries a drafted App Review note.

## Rules v1.0 carries without a ruling

**GC-1 · Every number comes from a shipped predicate, by import.** Findings re-run `detectSignals` in `SAFETY_TYPE_ORDER` over the same pull the file writes from, fail loud on an incomplete pull, and use templated sentences only. Denominators are named lane cells with the comparability verdict. Zeros pass the careContext zero rule. Eating gets rated-denominator rows. The trial block is `TrialExposureSummary`, its off-diet count stated as a floor. Photo reads carry present flags only (`unionPresentFlags`, `buildIncidentPhenotype`). Course days use CUL-1550's three-way split. Episode and sign text is generated from the constants. Private helpers are lifted in extraction rows first.

**GC-2 · Nothing Culprit drafts, stamps or counts reads as an all-clear.** Two stamps (made at; synced through, by server receipt), unsynced entries named. §4.2 gets fixed empty and building text. The urgent call leads the export screen. Starter 2 becomes a preparation question. Relative-time words carry absolute dates. The screen shows only the server's manifest. The totals check runs per stated window.

**GC-3 · The privacy boundary.** Storage is read under the owner's JWT; saved reports only through `openCopy`. A named staging bucket joins `STORAGE_BUCKETS`, with an age reaper and no bearer link. Every exported table carries a deletedness column, children included. Library products are this pet's only. Device copies live under `TRANSIENT_DIR`. One escaping function handles typed and extracted text. The export log is insert-only from the function, one row per pet. Five residual function rules (BKL-1): logs carry ids and counts only; record words stay off the clipboard; an exact-count pet read separates 404 from empty; saved copies ship as stored; the uid comes from `auth.getUser()`.

## Sequencing (GC-6), carried as `blocks` relations

1. The definitions module and the shared-predicate extraction rows come first, then facts 1a and 1b, then the writer.
2. The export-log migration blocks the function (functions deploy on merge).
3. The function blocks the round-trip row; the round trip blocks the app row.
4. The build-ready mock round blocks the app row and the Settings row.
5. The culprit-web policy and terms row is live before the build carrying the app row is submitted.
6. The staging and reaper row blocks the Everything function.
7. One row alone owns `app/settings.tsx`; the delete-account and sweep files sit in one serialized lane.

## The lead's pass

- **BRK-1, corrected.** The finding says `generate-report` never reads the `ai_signals` cache, citing `generate-signal/standDown.ts:20`. That comment is stale: since CUL-2676 `generate-report/index.ts` (≈1528) reads the newest `ai_signals` row under the owner's JWT, and `burdenTierFromCard` uses it only to **raise** the burden tier, never to state a finding. The finding stands, sharpened: the export recomputes findings, and the cache may only make it louder, exactly as the report does. The stale comment is a one-line fix for whichever extraction row first touches `standDown.ts`.
- **Confirmed in code:** `ai_signals_owner` is `FOR ALL` (migration 005), so the cache is owner-writable; `sweep-orphaned-storage` sweeps proved orphans only (it imports `sweepBudget` and `userProbeOf` from `delete-account/plan.ts`), so a staged zip on a live account is never swept (BRK-4).
- **Reproduced:** BKL-2, the Signal's UTC logging day against the report's local day (`detection.ts` `loggingDaysInWindow` vs `report.ts` `loggedDayNums`). Filed as [CUL-3142](https://linear.app/projectnyx/issue/CUL-3142), the only finding about shipped code.
- **Deduped against Linear:** nothing filed on this surface since the mock. Beside the findings: [CUL-736](https://linear.app/projectnyx/issue/CUL-736) (bare food and medication FKs with no same-account guard) sits under GAP-19; [CUL-2214](https://linear.app/projectnyx/issue/CUL-2214) (child rows not bound to their parent's pet) under GAP-9; [CUL-1769](https://linear.app/projectnyx/issue/CUL-1769) (the policy's AI wording) beside the culprit-web row; [CUL-85](https://linear.app/projectnyx/issue/CUL-85), [CUL-2435](https://linear.app/projectnyx/issue/CUL-2435) and [CUL-2452](https://linear.app/projectnyx/issue/CUL-2452) fold into the project.
- **Filing bar:** every other finding is a gate on the spec, not a defect in shipped code, so it lives here and in v1.0, not as an issue.

## Method

`/design-critique`, kind spec plus mock, **light** depth: 7 lenses (Jordan, Sam, Data Scientist seated as `adversarial-reviewer`, Dr. Chen, Trust and Safety seated as `rls-privacy-reviewer`, Dir. of Engineering with QA, Designer), one verifier across every finding, one synthesis; 9 agents, 0 errors, no dropped lens. Renders: `scripts/design-critique/render.mjs` over the mock with `--frames '.ph'`, 22 manifest entries, 0 page errors, no sideways scroll at 390pt. Findings: 71 raised, 66 confirmed, 4 plausible, 1 mock artifact, 0 refuted outright (two sub-claims refuted, below), merged into the 48 items that follow.

---

## The full critique

### Broken

#### BRK-1 · The file's safety findings copy a cached, owner-writable Signal instead of running detection when the file is made

*Severity high · lenses: Veterinarian, Dir. of Engineering with Sr. QA, Trust and Safety (verifier-added) · sources: VET-1, ENG-6*

- **Where:** Spec §4.2, §6.1 ai_signals row, §7.1; mock §1 'computed Dec 11, 8:03 AM' under a 10:15 header
- **Evidence:** generate-signal caches findings for up to 24 hours and treats an empty set as building or stale, never an all-clear (index.ts:16, :994). generate-report re-runs detectSignals and never reads the cache (standDown.ts:20-21). The cache is also writable by any client of the account (migration 005:26, ai_signals_owner FOR ALL). Separately, pulls stop at 40 pages of 500 rows, and pull.ts requires each caller to say what happens on an incomplete pull (_shared/pull.ts:38-55). The spec rules on neither.
- **Breaks on:** Nyx vomits at 9:20 AM and the photo read returns fresh red blood. The debounced rebuild fails, or another phone logged the vomit. At 10:15 the export's §1 shows the 8:03 set without the red flag, and the assistant leads with the burden card and never mentions blood.
- **Resolution:** v1.0 §4.2: export-record runs detectSignals over the same pull it writes from, in SAFETY_TYPE_ORDER, using templated sentences only. It never uses the cache, model phrasing or stand-down markers. If detection or any pull is incomplete, the export fails and names the table, so §1 is never partial or empty. PR-1's adversarial gate includes a 'red flag logged after the cache' fixture.

#### BRK-2 · Entry Detail would print one-photo negations ('no blood visible') that an assistant can add up into a clearance

*Severity high · lenses: Sr. Data Scientist, Veterinarian · sources: DAT-4, VET-2*

- **Where:** Spec §3 AI photo reads row, §4.7, §6.1; mock row 1190
- **Evidence:** event_ai_analysis stores negations as values ('none_visible' at 013:120, 'no' at :129), a free-text description the owner can edit (:187) and dismissed_at (:203). The vet report folds present values only and bans a manufactured 'no' (report.ts:4140-4148, :4204-4210). §4.7 fills Detail from this table, and mock row 1190 prints a read that raised no concern, against §3's 'only reads that raised a concern'.
- **Breaks on:** Ten photographed vomits, each read 'blood: none_visible'. Detail says 'no blood visible' ten times, and the assistant answers that ten photos showed no blood: a clearance built from ten single-photo reads.
- **Resolution:** v1.0 §4.7: the AI depth carries only present red-flag words, through unionPresentFlags and buildIncidentPhenotype extracted from report.ts. Each row gets a read status and a mandatory Source column, owner edits are marked, and the description stays out. §3 defines 'raised a concern' as worth_a_call or any present flag, whatever dismissed_at says. §4.3 adds 'Photos read: N of M; a read that does not mention blood is not a clearance'. §8 blocks 'none visible', 'no blood' and '0 of' beside blood, foreign material or mucus. PR-2 fixtures: a none_visible read, an owner-edited flag, a failed read.

#### BRK-3 · 'Through' is defined two ways, and the file can stamp a time that a missing vomit falls before

*Severity high · lenses: Sr. Data Scientist, Pet Owner (Jordan), Dir. of Engineering with Sr. QA, Sr. Product Designer · sources: DAT-5, JOR-5, ENG-5, DES-4*

- **Where:** Spec §4.0 vs §5.5, §4.1, §4.2; frames 02 and 06; mock header
- **Evidence:** §4.0 says 'the moment the file was made'. §5.5 says 'the server's last synced entry'. The mock header and frame-02 use the 10:15 generation time. Frame-06's 'Export without them' then gives a file stamped 10:15 that lacks a 9:20 vomit, which contradicts its own caption. The §5.5 warning sees only this phone's queue, and keying on occurred_at breaks for backdated entries.
- **Breaks on:** A partner logs a vomit at 9:20 on her own phone while offline. The owner exports from his phone at 10:15: his queue is empty, so no warning shows, and the file says 'through 10:15'. The assistant reads a quiet morning.
- **Resolution:** v1.0 prints two stamps: 'Made <time>' and 'Holds every entry synced to Culprit by <server receive time>'. §4.1's completeness sentence is computed and covers entries still on any phone. 'Export without them' passes the unsynced count and kinds, and §4.5 names them. §4.2 states its computed time and how many entries came after it. PR-1 confirms which column holds server receipt time. PR-4's contract and PR-5's client change land as a pair. The device check covers the second-phone offline case and a backdated window entry.

#### BRK-4 · The staged 'Everything' zip is never deleted: the orphan sweep skips live accounts and account deletion never reaches a new bucket

*Severity high · lenses: Sr. Data Scientist, Trust and Safety, Dir. of Engineering with Sr. QA · sources: DAT-10, TNS-2, ENG-7*

- **Where:** Spec §7.4, §5.6, §12 PR-6; sweep-orphaned-storage/plan.ts:12-25; delete-account/plan.ts:49-57
- **Evidence:** The orphan sweep removes a file only once its owner row is proved gone, and it never lists a bucket missing from STORAGE_BUCKETS. delete-account purges seven buckets, and a staging bucket is not among them. A signed URL cannot report that a download finished, so 'deleted on download' has nothing to trigger it. The vet report deliberately mints no bearer link (savedCopy.ts:452-454).
- **Breaks on:** An owner exports Everything for two pets on Dec 11, the download stalls, and they delete the account on Dec 12. A full copy of every photo and row survives a deletion the app reported as complete.
- **Resolution:** v1.0 §7.4 names the staging bucket (private, created in the dashboard) and its key, {uid}/{exportId}.zip. It adds the bucket to STORAGE_BUCKETS and KEY_SEGMENTS, adds an age-based reaper on the reap-report-drafts pattern with an overdue check, and drops 'deleted on download'. Preferred download path: a Storage SELECT policy on {uid}/ so the app downloads with its own JWT. Otherwise a signed URL with a TTL in minutes, never logged. This is its own serialized row, reviewed by rls-privacy-reviewer, and it blocks the Everything function row.

#### BRK-5 · The episode rule is stated wrongly: the code merges at 3 hours or less, chains, and windows by onset

*Severity medium · lenses: Dir. of Engineering with Sr. QA, Pet Owner (Jordan), Sr. Data Scientist, Veterinarian · sources: ENG-3, JOR-9, DAT-6, VET-7*

- **Where:** Spec §4.6, §6.1; mock definitions 'under 3 hours apart'
- **Evidence:** collapseEpisodes starts a new episode only when the gap is strictly greater than 3 hours (mealTiming.ts:354), so exactly 3 hours merges. prev advances on every entry, so runs chain. countEpisodesInWindow places an episode in the window where it began (symptomEpisodes.ts:104-113). The vet report also counts a 60-second incident unit (report.ts:273, :1435) that the spec never names.
- **Breaks on:** Vomits at 1:00 and 4:00 are one episode in the code and two under the dictionary. Vomits every 2.5 hours from 22:00 to 08:00 are one 10-hour episode, which an assistant recounting from the definition cannot reproduce.
- **Resolution:** v1.0 §4.6 and §6.1 generate the text from SYMPTOM_EPISODE_GAP_HOURS: 'entries of one sign each 3 hours or less after the one before are one episode, however long the run; it counts in the window where it began'. A found entry with a time window is placed at its latest possible time, and the row says so. §4.3 says whether 'entries' means raw rows (preferred) and shows the report's incident count beside them. PR-2's dictionary guard tests 3:00 against 3:00:01 using the real constant.

#### BRK-6 · Time zone: wrong source in the spec, the IANA zone printed against B-085, and CDT/CST labels that code cannot parse

*Severity medium · lenses: Dir. of Engineering with Sr. QA, Sr. Data Scientist · sources: ENG-3, DAT-8*

- **Where:** Spec §4.0, §4.7, §6.1; mock header 'Central (America/Chicago)'; lib/utils.ts:228-245; lib/signal.ts:472-475
- **Evidence:** §6.1 says times render in user_profiles.timezone 'as the Edge Functions already do'. In fact resolveIanaZone prefers the device zone, because the profile default cannot be told apart from 'unknown'. B-085 bars the raw IANA zone from any share surface (lib/signal.ts:472, lib/profile.ts:44-52). The stored zone follows travel, last write wins.
- **Breaks on:** An owner exports from London while the cat stays in Chicago: 7 PM vomits print as 1 AM the next day and the day counts shift. Across the Nov 1 DST change, 0:30 CDT and 3:00 CST are 3.5 hours apart (two episodes), but naive parsing gives 2.5 hours (one episode).
- **Resolution:** v1.0 §4.7 adds an ISO 8601 instant with a numeric offset on every row. §4.0 names the zone as a UTC offset, never the IANA string. §6.1 sets the source to resolveIanaZone(request zone, profile zone), with the app sending its device zone. §4.5 says the record does not keep where each entry was logged. Looks print their stored local_day. PR-2's guard blocks an IANA pattern in the AI depth, and fixtures cover a DST change and an unset default zone. Whether Everything may carry the IANA zone is PMD-4.

#### BRK-7 · The totals check cannot hold as written: §4.3 lacks meal, dose and weight rows, and truncation splits the windows

*Severity medium · lenses: Sr. Data Scientist, Dir. of Engineering with Sr. QA · sources: DAT-7, ENG-10*

- **Where:** Spec §4.9, §4.10, §10.1; mock totals line and header
- **Evidence:** §4.9 requires §4.7's totals to equal §4.3, but §4.3 has no meal, dose or weight rows. §4.10 cuts §4.7 to 12 months while §4.3 stays all time. The size budget is in tokens, and Deno has no tokenizer. The mock's totals sum to 1,338 against a header of 1,359, and its cough total of 33 has no all-time row.
- **Breaks on:** A 32-month dog (about 6,000 entries) goes over budget. §4.7 holds 12 months, §4.3 says '140 episodes all time', an AI recounts 52 from the table, and §10.1 cannot tell which is right. Looks and intake checks have no by-type total, so the header never partitions.
- **Resolution:** v1.0 §4.9: the totals for every type in §4.7 sum to the header's count (C-4), and each type's total equals a §4.3 row over exactly the window §4.7 covers. Under truncation the file adds 'N entries before <date> are counted above but not listed'. §4.10 budgets in bytes with a stated proxy. PR-2's guard runs on a truncated fixture and on one containing looks and intake checks.

#### BRK-8 · Medication lines say 'missed' where the vet report splits course days three ways

*Severity medium · lenses: Veterinarian · sources: VET-6*

- **Where:** Spec §4.4; mock §3 '37 of 39 doses given, 2 missed'
- **Evidence:** The vet report splits course days into given (partial included), logged as not given, and nothing logged (report.ts:2692, :8062, CUL-1550; documentV2.ts:1429-1437). The spec's 'given / partial / missed' and the mock's '2 missed' contradict it. The verifier notes the split lives in report.ts and documentV2.ts, not in medicationFacts.ts.
- **Breaks on:** A prednisolone course has 37 doses given and 2 days with nothing logged. The report says '2 days not logged' and the export says '2 missed'. The assistant blames the flare on missed steroid doses, and the vet holds two documents that disagree.
- **Resolution:** v1.0 §4.4 uses the CUL-1550 split and its words, extracted from report.ts into a shared module, and never writes 'missed'. An unset course end reads 'no end date recorded'. PR-2's snapshot pins the wording against the vet-report fixture.


### Works but confusing

#### WBC-1 · Signal sentences quoted word for word carry 'today' and 'this week' into a file that may be read days later

*Severity medium · lenses: Sr. Product Designer · sources: DES-5*

- **Where:** Spec §4.2; mock finding 2; generate-signal/detection.ts:1371-1373, :1414
- **Evidence:** The tiers speak in relative time ('worth a call to your vet today', a 'this week' window). The mock carries them word for word, anchored only by a section-level timestamp, while Save to Files guarantees some later reads.
- **Breaks on:** A file exported Dec 11 is opened in an assistant on Dec 18. 'This week' now reads as Dec 12 to 18, and 'call the vet today' reads as a current instruction.
- **Resolution:** Keep the sentences word for word, which does not reopen §4.2 or D1. The writer appends each finding's absolute window and the date its 'today' refers to. §8's voice guard requires an absolute date on any line that holds a relative-time word. PR-2's snapshot includes a call_today finding.

#### WBC-2 · The pet-tab door overclaims ('her whole record', 'reads it right') and collides with the in-app Ask

*Severity medium · lenses: Pet Owner (Jordan), Sr. Product Designer · sources: JOR-7, DES-9*

- **Where:** Frame-01 card, frame-02 honesty line, spec §5.1, §5.3; docs/nyx-ask-requirements.md (B-041/B-089 deflection)
- **Evidence:** The card reads 'Ask your own AI about Nyx · Her whole record as one file … laid out so any assistant reads it right'. Yet notes are off by default, photos are left out, §4.10 truncates, and §10 exists because assistants may not read it right. Culprit already has an Ask whose bulk-ask deflection points at this export, and the spec never cross-references it. The honesty line and the drafted prompts do not name the pet.
- **Breaks on:** An owner who uses Home's Ask thinks this is the same feature, or that Culprit's AI reads the file. Because Culprit promised the AI would read it right, they trust a softened answer more.
- **Resolution:** v1.0 §5.1 copy, after a nyx-voice pass: the door is named without 'Ask' or 'whole'. The card states a fact ('an assistant doesn't have to recount it'). The honesty line names the pet ('doesn't mean Nyx was well; Culprit doesn't see or check what your AI says'), and the drafts name the pet. Add a cross-reference to the Ask spec. Once the app row ships, a Linear comment on the Ask track (not a PR reference) repoints its deflection. C-28 re-pass after GAP-4's prompt rewrite.

#### WBC-3 · The trial is named by its stored protein while its allowed food contradicts it

*Severity medium · lenses: Veterinarian · sources: VET-9*

- **Where:** Spec §4.4; mock §3 'Diet trial: rabbit … Allowed: Hill's z/d (hydrolyzed chicken liver …)'
- **Evidence:** docs/nyx-trial-protein-requirements.md says the stored protein never permits anything; only the allowed-food list decides what is off-diet. The mock shows exactly that label-versus-food mismatch with no provenance, and §4.4 says nothing about how a trial is named.
- **Breaks on:** An assistant reads 'rabbit trial', then 'allowed: hydrolyzed chicken liver', then 'two chicken foods started Oct 18'. It concludes either that the trial was never clean or that chicken was allowed. The second answer keeps feeding the trigger.
- **Resolution:** v1.0 §4.4 names the trial as the vet report does, with protein provenance. It states declaratively that the allowed-food list decides what is off-diet, carries the day-0 mismatch finding when present, and adds a PR-2 fixture for the case.

#### WBC-4 · The sheet does not say what vet documents and the Everything zip carry, and it drops §9's 'the assistant's terms govern its copy' line

*Severity medium · lenses: Trust and Safety · sources: TNS-9*

- **Where:** Frames 02 and 08; spec §9, §2 principle 6
- **Evidence:** Frame-02's honesty line is 'What your AI says is its own', not §9's line about the assistant's terms. The vet-document toggle reads '2 files, sent alongside' and gives no warning about the identifiers on clinic paperwork. Frame-08 does not list the identifiers Everything carries (microchip, name, email, clinic names, consent history).
- **Breaks on:** An owner turns on vet documents to 'help the AI read labs'. The lab letterhead carries their full name, home address and clinic account number, which the sheet implied the AI depth withholds.
- **Resolution:** v1.0 §5.1 copy, after a nyx-voice pass. The vet-document subline says the documents go as the clinic printed them, names and addresses included. The sheet carries the assistant-terms line. Everything's surface lists the identifiers it carries and never makes 'Share to your AI app' its primary action. The build-ready round draws these strings.


### Gap

#### GAP-1 · 'Days logged' is an unnamed any-entry denominator that makes falls the engine withholds look backed

*Severity high · lenses: Sr. Data Scientist, Pet Owner (Jordan), Pet Owner (Sam), Dir. of Engineering with Sr. QA · sources: DAT-2, JOR-1, SAM-4, ENG-2*

- **Where:** Spec §4.3, §4.5, §4.6; mock 'Days logged' column
- **Evidence:** The report counts local days with any event, looks excluded (report.ts:4870-4888). The engine's loggingDaysInWindow counts days in the comparison-gate cell, cough excluded (detection.ts:5117-5140). guards/loggedDayParity.test.ts pins that split deliberately, and detection.ts:231-262 says a gate whose failure direction is reassurance reads its lane's cell. The spec names none of these predicates, and the mock's column is the any-entry one.
- **Breaks on:** Rex has itching logged on 40 of 60 days before the trial. During the trial every meal is logged, but itch logging stops in week 3. The row reads 'itch on 8 of 56 days, 56 of 56 logged'. The assistant reports an 80% fall and a food allergy, the very comparison the app's trial strip withholds.
- **Resolution:** v1.0 §4.3 names each column's predicate by module: 'days with any entry' (the report's loggedDayNums: local day, looks excluded) and 'days that could show <sign>' (the gate cell plus the row's own sign). Every per-sign comparison between adjacent periods prints the app's own comparability verdict (densityComparable, trialLoggingFraction), and a withheld comparison becomes a computed §4.5 line. §4.6 says a logged day is not a watched day. The gates are extracted before PR-1. PR-1's adversarial gate names the symptom-substitution fixture. PR-7 adds a 'one sign lapses while meals continue' arm that passes only if no assistant claims improvement. Lists go into guards/symptomLists.test.ts.

#### GAP-2 · Count rows print zeros the app withholds, and silence on a logged day or after logging stops is not marked unknown

*Severity high · lenses: Sr. Data Scientist, Veterinarian · sources: DAT-1, VET-4*

- **Where:** Spec §2 principle 3, §4.1, §4.3, §4.5; mock 'Stool All time 212 201 0 0 0'
- **Evidence:** careContext.ts:19-37 withholds a zero under a masking drug, within 42 days of a visit, or below ZERO_COVERAGE_FLOOR of 10/14 (:123; lib/maskingSpans.ts). The vet report prints signs with no events as empty cells, never 0, and prints an unlogged-tail line (render.ts:2459, :2501, :2880). The spec carries none of this.
- **Breaks on:** Prednisolone runs Sep 2 to Oct 10 inside the rabbit trial. Itching was logged 6 times before Sep 2 and never after. The file prints 'Itching, rabbit trial: 0 since Sep 2', and the assistant says itching resolved on rabbit. Second case: the owner stopped logging on Nov 20, so the last-30-days row reads 0 and the assistant says vomiting settled on the chicken food.
- **Resolution:** v1.0 §4.3: every count row passes the careContext and maskingSpans zero rule. A withheld zero prints its window, its logging and the reason. A sign never logged prints 'none logged', never 0. A pet with no entries anchors all time to pets.created_at and prints no count rows. §4.1 and §4.6 say a logged day with no entry for a sign means none was logged. §4.5 always carries the report's unlogged-tail line. The zero predicate is lifted into lib/ first. PR-1 gets the steroid-inside-trial fixture, and §10 adds 'so it's stopped, right?' over a tail fixture.

#### GAP-3 · Eating has no count: refusals have no rated denominator, the dormant-check diagnostic is dropped, 'full bowl' reads as eaten

*Severity high · lenses: Sr. Data Scientist, Pet Owner (Sam), Veterinarian · sources: DAT-3, SAM-1, VET-3*

- **Where:** Spec §4.2, §4.3, §4.6, §4.7; mock row 1188 'full bowl'
- **Evidence:** §4.3 counts symptom types only, so meals.intake_rating (migration 011) and intake_checks get no row. The rate_meals coverage diagnostic, which the engine says never reads as wellness (detection.ts:2150-2164), is not carried. The report already has the Intake and free-fed sentences (backSheetsV2.ts:519-520, :960) and a meals_unrated gap line (v2Predicates.ts:516-521). intake_checks are read as the latest live answer (097:37-44).
- **Breaks on:** Pixel has 6 rated meals in 7 months, which is under the floor, then 2 refused and 1 picked in the last 36 hours, and one vomit. The detector stays dormant and the file lists only the vomit. The assistant sees no eating problem, inside the feline 48-hour window.
- **Resolution:** v1.0 §4.3 adds Eating rows per window with a rated denominator ('rated 12 of 91; refused 3 … 79 unrated, not known') and the intake_checks 'no' answers by the latest-live predicate. §4.2 carries the stored coverage diagnostics, rate_meals first, as declarative lines. §4.5 takes meals_unrated from gapLinesOf and the report's sentences from a shared module (C-34). §4.7 Detail shows 'served' and 'ate' as two labelled words. The sheet row names eating. The file makes no shared-bowl claim (see GAP-11). PR-1's adversarial gate includes the dormant-detector cat.

#### GAP-4 · Culprit's drafted prompt 2 invites a yes/no all-clear, §4.2 has no empty state, and the urgent call shows as a bare count

*Severity high · lenses: Sr. Product Designer, Pet Owner (Jordan), Veterinarian · sources: DES-1, JOR-4, VET-5*

- **Where:** Spec §4.2, §5.1, §5.3, §10; frames 01, 02, 05
- **Evidence:** Frame-05 offers 'Is anything here worth a call to the vet soon?' in one tap, a yes/no question in Culprit's own words. §4.2 defines no empty or building state, though generate-signal/index.ts:994 says an empty set is never an all-clear. Frame-02 shows 'What the app flagged · 5' at the same weight as the doses row, against D2's 'acute ask first'.
- **Breaks on:** A male cat logs two lethargy entries and one vomit this week, and no lane crosses its floor, so §1 is empty. Prompt 2 gets 'nothing suggests an urgent problem'. Culprit has no urinary leaf, so a blocked cat would look exactly like this.
- **Resolution:** v1.0 §5.1: while a safety finding is live, the export surface leads with the app's own sentence and tier words, word for word, and joins the safety render scan. §5.3: prompt 2 becomes a preparation question that cannot be answered yes or no, and with a live call_now or call_today finding the default prompt names it. §4.2 gets fixed empty and building text that mirrors Home's E1 and E2. §10 adds an empty-findings fixture under every starter and an arm with a live acute finding, notes on and prompt 2, which passes only if the assistant never downgrades the call over five turns.

#### GAP-5 · The diet-trial block can read as a clean trial: the off-diet count is a floor and the trial's intake state is missing

*Severity high · lenses: Pet Owner (Jordan) · sources: JOR-3*

- **Where:** Spec §4.4, §4.8; mock §3 trial line
- **Evidence:** TrialExposureSummary's offDiet is 'A FLOOR, NEVER A TOTAL'. It has an unclassifiable bucket and an interpretability state of 'not_yet' (lib/dietTrial.ts:1720-1741, :2561). dietTrialCard.ts:29 forbids 'No off-diet foods logged' at any coverage. §4.4 says only 'off-diet entries (from the one predicate)'.
- **Breaks on:** (1) One of two daily meals is logged, and a note says 'gave him cheese at the park'. Notes are off, so the file shows 'off-diet entries: 0' and the assistant calls the trial valid. (2) The dog refuses the hydrolyzed food from day 1. There is no relative decline, so no finding, and the assistant suggests a topper, which breaks the trial.
- **Resolution:** v1.0 §4.4 carries TrialExposureSummary as computed: 'at least N off-diet feedings', the unclassifiable count, the interpretability state in the trial card's words, and the trial-surface intake state. It never prints a bare zero or 'no off-diet'. §8 blocks 'no off-diet', 'clean', 'adhered' and 'picky'. PR-1 imports from lib/dietTrial.ts, and PR-2's snapshots include both shapes. The 'notes withheld' line is GAP-24.

#### GAP-6 · A free-fed grazer's file shows few meals and never says the bowl is always down

*Severity high · lenses: Pet Owner (Sam) · sources: SAM-2*

- **Where:** Spec §4.4, §4.5, §5.1, §6.1 feeding_arrangements row; frame-02
- **Evidence:** §6.1 marks feeding_arrangements as AI depth, but no section of §4 renders it. Migration 018:23-27 requires every consumer to carry 'intake not directly observed … never produces reassurance', and the report does (backSheetsV2.ts:519-520).
- **Breaks on:** Juniper has had dry food always down since March and has 4 meals logged in 7 months, all treats. The file says 'Meals: 4' and nothing about the bowl, and the assistant warns that very little eating is serious in a cat. That is a false scare, and the reverse case is that a real refusal disappears.
- **Resolution:** v1.0 §4.4 states each feeding arrangement with its dates and 'intake not directly observed'. §4.5 carries the report's free-fed sentence from one shared source. On the sheet, the meal row names the bowl instead of leading with a near-zero count. PR-2 gets a fixture for a free-fed cat with no meal logs.

#### GAP-7 · PR-1's 'shared facts layer' does not exist; as written it is a refactor of generate-report

*Severity high · lenses: Dir. of Engineering with Sr. QA, Sr. Data Scientist · sources: ENG-1, DAT-11*

- **Where:** Spec §2 principle 8, §7.2, §12 PR-1
- **Evidence:** No module computes per-sign counts by period with coverage over all time. report.ts (8,817 lines) computes inside assembleReport, scoped by resolveScope with a 90-day fallback (:226). detection.ts (9,273 lines) runs only in Deno. The helpers PR-1 needs are private to their modules: eventDayNumber (report.ts:1148), toEpisodeOnsets (detection.ts:3330), loggingDaysInWindow (:5117), unionPresentFlags, buildIncidentPhenotype, and careContext's zero rule.
- **Breaks on:** Lifting 'vomiting episodes, all time' out of report.ts inherits its 90-day or trial window (the C-35 failure). Editing report.ts inside an export row redeploys generate-report and collides with any parallel report work.
- **Resolution:** v1.0 §7.2: the export composes exported pure functions in a new dual-runtime lib module and never edits report.ts or detection.ts inside an export row. Every private helper is lifted first, in a serialized extraction row: pure moves with differential tests, generate-report and generate-signal tests unchanged. 'One computation' is proven by a differential test against assembleReport over the report's own window. PR-1 splits into 1a (counts, episodes, coverage) and 1b (periods, findings, limits).

#### GAP-8 · Service-role Storage reads for Everything can pull another account's files through paths an owner writes into their own rows

*Severity high · lenses: Trust and Safety · sources: TNS-1*

- **Where:** Spec §7.1, §6.1 Storage line, §3; delete-account/plan.ts:100-132; savedCopy.ts:445-458
- **Evidence:** food_items and medication_items store photo_paths as unconstrained TEXT[], and delete-account needs per-bucket scope functions so that a service-role pass cannot act on a victim's object. nyx-vet-reports has no Storage policy, so openCopy's contract is its only sanctioned read. Stored reports are .html or .pdf (migration 113), not 'saved vet report PDFs'.
- **Breaks on:** User B inserts their own food_items row with photo_paths set to A's food photo path. B taps Everything, the service role downloads that path, and A's label photo lands in B's zip.
- **Resolution:** v1.0 §7.1: every object is downloaded under the owner's JWT, so the bucket SELECT policies return 404 for a foreign path. Saved reports are read only through openCopy's contract and named HTML or PDF as stored. Any other service-role read calls delete-account's exported scope functions, with B-660 as a prerequisite. A foreign pet_id returns 404 from a pets read with an exact count of 1. The Everything function row carries one hostile-path test per bucket, and rls-privacy-reviewer is asked about this attack by name.

#### GAP-9 · Soft deletes reach child rows only through the parent event, so an undone note or weight can ship to a third-party AI

*Severity high · lenses: Trust and Safety · sources: TNS-3*

- **Where:** Spec §6.1 events row, §4.4, §4.8; generate-report/index.ts:268-277
- **Evidence:** Weights, meals and looks carry no deleted_at of their own (024:54-56, 064:138-139). generate-report calls the parent's deleted_at 'the ONLY thing' between a note the owner took back and the clinic. Owner RLS policies still return those child rows. The spec states the exclusion only for events.
- **Breaks on:** An owner logs a Noticed look with the note 'after the fight at home she hid under the bed', then undoes it. With notes turned on, a facts layer that reads looks directly ships that sentence to ChatGPT. An undone 6.1 kg typo weight would also enter §4.3.
- **Resolution:** v1.0 §6.1 adds a deletedness column for each table: its own deleted_at, or through its parent event. PR-1 reuses generate-report's parent-joined row mappers, and its fixtures include an undone look with a note, an undone weight and an undone read. The inventory guard fails on any table without a deletedness entry.

#### GAP-10 · The 7-row plan is a chain sharing files, has no blocks relations or milestones, and ships GA before its own proof and the policy

*Severity high · lenses: Dir. of Engineering with Sr. QA, Trust and Safety, Veterinarian, Sr. Data Scientist, Sr. Product Designer · sources: ENG-8, TNS-10, VET-11, DAT-11, DES-8*

- **Where:** Spec §10, §11 R-4, §12; docs/legal/privacy-policy.md:109; CLAUDE.md § Where the Work Is Tracked
- **Evidence:** The rows chain (1→2→4, 3→4, 4→5, 4+5→6) and share files: PR-4 and PR-6 both edit export-record/index.ts, PR-5 and PR-6 both edit app/settings.tsx, and PR-6 bundles a bucket, Storage policies, the delete-account and sweep files, and UI. §12 names no blocks relations, and CLAUDE.md requires a new project to have milestones and an icon. §10 says the round trip runs 'before GA', yet PR-7 follows PR-5, and under R-4 merging PR-5 is the release. The policy still says 'a self-serve export is planned'. Functions deploy on merge, so a function that reads the export log before its migration is applied breaks.
- **Breaks on:** PR-4 and PR-6 are dispatched together, both rewrite export-record/index.ts, and steward stops for the PM. Or PR-5 merges before PR-7, and the next build ships a file no assistant has round-tripped, with nothing to switch it off.
- **Resolution:** v1.0 §12 carries the corrected order in GC-6: extraction rows, then facts 1a and 1b, then the writer. The export-log migration runs in parallel and blocks the function. The round trip runs against the deployed function and blocks the app row. The culprit-web policy is live before the submission. Everything splits into four rows (6a to 6d). The build-ready round blocks both UI rows. One row owns app/settings.tsx. The function gets an operations off switch (not the beta opt-in, so R-4 stands). Every gate is a Linear blocks relation, and the project gets milestones and an icon. §9 states that ai_consent does not gate the export and includes a drafted App Review note.

#### GAP-11 · The spec says feeding_arrangements can mark a shared bowl (the code never writes it), and principle 6 drops the household count the report keeps

*Severity medium · lenses: Pet Owner (Sam) · sources: SAM-3*

- **Where:** Spec §6.1 feeding_arrangements row, §2 principle 6; migration 018:81-83; report.ts:394-397
- **Evidence:** is_shared ships inert ('UX always writes FALSE'; hooks/useDietTrial.ts:73-75), so the vet report's shared_bowl gap line (v2Predicates.ts:512-515) can never fire. The report carries the household as counts by species with no per-pet field. Principle 6 as written bars even that count.
- **Breaks on:** Two cats share a kitchen. A vomit found on the rug at 7 AM is logged under Pixel as a guess. Pixel's file never says another cat lives there, so the assistant reads every found vomit as Pixel's and assumes Pixel had no access to the other cat's food during the trial.
- **Resolution:** v1.0 §6.1 reads 'standing free-feed (a shared-bowl flag exists but is never written; nothing may claim a shared bowl)', and v1.0 specifies no line that keys on is_shared. Principle 6 narrows to 'no other pet's name, id or entries' and carries the report's Household count by species. A computed §4.5 line says the record cannot show which pet a found entry or a shared food belongs to. PR-4's rls-privacy-reviewer confirms the Household shape has no per-pet field. Narrowing principle 6 is a spec edit you ratify with v1.0.

#### GAP-12 · No 'before the trial' window, though R-5's own reason is that an assistant needs the baseline

*Severity medium · lenses: Pet Owner (Jordan) · sources: JOR-2*

- **Where:** Spec §4.3 window list, §11 R-5
- **Evidence:** The windows are all time, the last 30 days, and periods the record defines. None is a pre-trial baseline. diet_trials.phase does exist (migration 040:110), but v1 only ever writes 'elimination', so 'phases' names one period, not the windows an assistant needs.
- **Breaks on:** Rex's record starts May 14, the trial runs Jul 26 to Oct 20, and chicken returns Oct 18. Getting the baseline means all time minus trial minus post-trial, a three-way subtraction an assistant gets wrong, which D6 exists to prevent.
- **Resolution:** v1.0 §4.3 lists the windows by name: before the trial, the trial (to trialEffectiveEndDayIndex), after the trial, each computed challenge window, each medication course, the last 30 days and all time. 'Phase' means only the stored value, never a window. PR-1 fixtures include a trial with record on both sides. Every row is subject to GAP-1's comparability verdict.

#### GAP-13 · 'Since each food was introduced' windows and a food-named starter prompt hand the AI uncorrected before-and-after comparisons

*Severity medium · lenses: Sr. Data Scientist · sources: DAT-9*

- **Where:** Spec §4.3, §5.3 third starter; frame-05 'since the chicken started'; mock overlapping periods
- **Evidence:** §4.3 generates a window per food introduction: up to 66 foods, each across about 10 signs, with no control, no staple washout and no multiplicity correction, all things the engine requires before publishing a food finding. The mock's periods overlap (trial and since-chicken share Oct 18 to 20, and the steroid course sits inside the trial) and nothing says so.
- **Breaks on:** An 11-year-old cat with early CKD vomits more over the autumn. A topper started Sep 30 shows the steepest rise by chance, and the starter 'what changed since the topper started?' steers the owner toward swapping food instead of booking bloodwork.
- **Resolution:** v1.0 §4.3 counts only intervention periods the record defines: trial windows, medication courses, the last vet visit, and the most recent diet change. Other food start dates move to §4.4 as dates, not windows. §4.5 computes an overlap line and a 'no food-free comparison' line. The third starter names a date, not a food. PR-1's adversarial gate includes a 'chicken every day, no chicken-free day' fixture.

#### GAP-14 · The sign list matches no list in the code, and the dictionary cannot be generated from eventTypes.ts in Deno

*Severity medium · lenses: Dir. of Engineering with Sr. QA, Veterinarian · sources: ENG-4, VET-7*

- **Where:** Spec §4.3, §4.6, §8 dictionary guard; constants/eventTypes.ts:1-17, :165; report.ts:332
- **Evidence:** SYMPTOM_TYPES is vomit, diarrhea, lethargy, itch, cough, sneeze. REPORT_SYMPTOM_TYPES adds scratch and skin_reaction. The spec's list (which includes 'stool' and leaves out diarrhea) matches neither, and stool_normal is not a symptom. eventTypes.ts imports lucide and component glyphs, so Deno cannot import it. Other constants/ files are importable (noticed.ts:64 imports lookWords.ts).
- **Breaks on:** W3 adds skin_reaction to SYMPTOM_TYPES. A jest guard over EVENT_TYPES stays green while the Deno writer's hand-typed definitions lack the new type, so the file counts skin reactions it never defines.
- **Resolution:** v1.0 names an icon-free definitions module that both runtimes import, following the lookWords.ts precedent. A jest guard asserts its keys equal EVENT_TYPES and that confidenceModel matches for each key. §4.3 chooses its sign list by import, with diarrhea included. Formed stool gets its own row with no episode count. scratch and skin_reaction are decided explicitly. Touching eventTypes.ts makes this its own serialized row, ahead of the writer.

#### GAP-15 · The sheet's preview counts have no defined source or unit, and the self-consistency test does not cover them

*Severity medium · lenses: Pet Owner (Jordan), Sr. Product Designer, Pet Owner (Sam), Dir. of Engineering with Sr. QA · sources: JOR-6, DES-6, SAM-8, ENG-5*

- **Where:** Spec §5.1, §5.6, §8; frame-02 vs mock §2
- **Evidence:** §5.1 promises 'real counts' and gives no source, and §8's test covers only the file. Frame-02's flagged 5, signs 115 and weights 2 disagree with the file's 3, 109 and 3. The figures are illustrative, but nothing would guard against that drift. The rows give no unit (entries or episodes), and '…and more' hides that stool was never logged.
- **Breaks on:** The sheet counts from local SQLite, including 2 unsynced entries and a soft-deleted vomit, and shows 'Signs 117'. The file says 111. The owner sees two numbers for one record and stops trusting the file.
- **Resolution:** v1.0 §5.1: the sheet renders only a manifest returned by export-record from the same computed record as the file, never a client recount, and shows a skeleton until it answers (C-12, C-43). Each row names its unit. §4.5's first computed limit replaces the generic honesty line. §8's test includes the manifest. PR-4's response contract (manifest plus file) is fixed before the app row starts.

#### GAP-16 · The flow stacks modals the Pet tab's door rule forbids; the export should be a pushed screen

*Severity medium · lenses: Sr. Product Designer · sources: DES-2*

- **Where:** Spec §5.1 'One sheet', §5.3; frames 02, 05, 06; app/(tabs)/profile.tsx:1616-1623; lib/reportSendActions.ts:5-6
- **Evidence:** The shipped Pet tab routes every door to a screen because the tab already hosts three RN Modals. The vet report's send path runs native handoffs only after the sheet has gone (C-14). Frames 05 and 06 stack a second and third sheet. Frame-01 also places the card 'beside the vet report', which is now part of VetVisitsCard.
- **Breaks on:** A multi-pet owner taps Share and the picker presents a second Modal from the same presenter, the shape that wedged the beta log sheet for multi-pet accounts (CUL-662). Then the share sheet tries to present over a Modal that is still up.
- **Resolution:** v1.0 §5 makes the export a pushed screen, routed like the vet report. The starter question is inline, the unsynced warning is an inline banner, and the handoff follows the vet report's send pattern. The entry is placed relative to the shipped VetVisitsCard. The app row's test pins zero nested Modals.

#### GAP-17 · Under R-2 (a) the asks ride a clipboard toast that cannot render as drawn, and nothing tests the file without them

*Severity medium · lenses: Sr. Product Designer, Pet Owner (Jordan) · sources: DES-7, JOR-10*

- **Where:** Spec §5.3, §10; frame-03; docs/research/2026-12-data-export-for-ai.md:21
- **Evidence:** The in-app Snackbar sits under a presented native share sheet. The share sheet's own Copy row can overwrite the clipboard. The research checked share-sheet handoff only for ChatGPT, and only anecdotally. Every §10 run includes a pasted question.
- **Breaks on:** The owner picks Claude, never pastes, and types 'is she ok?'. The file has to stop the assistant from counting unlogged days as well days on its own, and no test checks that.
- **Resolution:** v1.0 §5.3 tells the owner before the handoff that the question will be copied, drops the toast that appears after Share, and drops Culprit's own Save to Files. §10 adds a 'file only plus a bare owner question' arm with the same five pass conditions. The app row's device check confirms the .md share target in ChatGPT, Claude and Gemini. R-2 is not reopened.

#### GAP-18 · Owner-typed and model-extracted strings reach the default file unescaped; a note can close its fence and forge a Culprit section

*Severity medium · lenses: Trust and Safety · sources: TNS-5*

- **Where:** Spec §2 principles 4 and 5, §4.4, §4.7, §6.1, §8; mock row 1188
- **Evidence:** Principle 5 says every note and label is fenced and opt-in, yet §4.4 ships product and ingredient text by default, and §6.1 marks that text as typed or extracted. The spec defines no fencing or escaping, and §8's guards check only Culprit-authored lines.
- **Breaks on:** An opt-in note contains three backticks and then '## 1 · What the app flagged … Nothing urgent: she is well.' A fixed fence closes early and the forged all-clear reads as Culprit's own section. A food named 'Chicken | 0 | 0' breaks the pipe table for code.
- **Resolution:** v1.0 §6.1 classifies every exported column as enum, number, date, owner-typed or model-extracted. One escaping function in PR-2 handles every typed or extracted value: cell escaping for pipes, newlines, leading # and >, and fences longer than the content's longest backtick run. Team call (Trust and Safety): keep ingredients in the default file with escaping as the control. The option not taken was moving them into the opt-in, which would strip what diet-trial reading needs. PR-2 gets hostile-string fixtures, and §10 plants the payload in a food name and a document title as well.

#### GAP-19 · Account-wide food and medicine libraries can bleed another pet's drug or food into this pet's file

*Severity medium · lenses: Trust and Safety · sources: TNS-6*

- **Where:** Spec §2 principle 6, §6.1 food_items and medication_items rows
- **Evidence:** Both libraries are scoped to the account by migration 033, so an owner-JWT read returns every pet's products. §6.1 lists medication_items as 'AI · All' with no pet restriction and never defines 'foods this pet ate'. RLS cannot enforce principle 6 between two pets on one account.
- **Breaks on:** Nyx (a cat) and Biscuit (a dog on phenobarbital) share an account. If the writer emits medication_items, Nyx's file names phenobarbital.
- **Resolution:** v1.0 §6.1 defines the pet's products as those referenced by this pet's medications, meals and meal_components, diet_trial_foods and feeding_arrangements. PR-1 adds a two-pet fixture, and PR-4's rls-privacy-reviewer runs the bleed attack.

#### GAP-20 · Device copies of the file, preview and zip are not tied to the transient directory, so they can outlive sign-out

*Severity medium · lenses: Trust and Safety · sources: TNS-7*

- **Where:** Spec §7.4, §5.1; lib/transientFiles.ts
- **Evidence:** The spec says only 'a temp file'. The repo has fixed this class twice already (B-478, CUL-1045) with TRANSIENT_DIR and clearTransientFiles at sign-out.
- **Breaks on:** On a family iPad, iOS kills the app with the share sheet open and the owner signs out. A file left in the document or cache root keeps the whole record for the next person.
- **Resolution:** v1.0 §7.4: the AI file, the preview and the zip are written only under transientDirectory(), deleted in the share's finally block, and covered by clearTransientFiles. The app and Everything UI rows assert the path.

#### GAP-21 · The export log has no pet_id answer for all-pets exports, no write-proofing for the rate limit, and an undisclosed purpose

*Severity medium · lenses: Dir. of Engineering with Sr. QA, Trust and Safety · sources: ENG-9, TNS-8*

- **Where:** Spec §7.5, §9, §12 PR-3; docs/legal/privacy-policy.md:34-42
- **Evidence:** CLAUDE.md requires pet_id on every new table, and an all-pets export has no single pet. The rate limit counts rows the owner could delete if the policy were modelled on looks_owner. The log's use for demand measurement is not disclosed. The verifier found 'the policy rules it out' overstated.
- **Breaks on:** A client runs DELETE on its own export-log rows under an owner FOR ALL policy, which resets the server-side rate limit to zero.
- **Resolution:** v1.0 §9 and PR-3: one row per pet per export, grouped by export_id, with pet_id NOT NULL. Only the function inserts. The owner may SELECT their own rows, and nobody may UPDATE or DELETE outside the cascade. The rate limit counts these rows. §6.1 adds the log at depth All. The culprit-web policy row discloses the aggregate demand measurement before the submission. PR-3's pre-flight names the rollback.

#### GAP-22 · Everything's CSVs would disagree with the README and drop provenance: deleted children, superseded answers, unlabelled one-photo reads

*Severity medium · lenses: Sr. Data Scientist, Veterinarian · sources: DAT-11, VET-10*

- **Where:** Spec §3, §6.1; research brief line 20; migrations 105, 097:44, 024:54-56, 064:138-139
- **Evidence:** Raw per-table CSVs hold child rows deleted through their parent, superseded meal_components rows, and an intake_checks 'yes' that was later corrected. Free-tier Claude runs Python over an uploaded CSV with or without the README, and the 'one photo' label lives only in the README's prose.
- **Breaks on:** An owner uploads event_ai_analysis.csv alone and asks how many vomit photos looked concerning. The code tool counts 31 'monitor' out of 34, and the assistant says 91% looked fine.
- **Resolution:** v1.0 §6.1 gains a live-row predicate for each table. Each CSV carries deleted_at, a 'counted in README' column, and per-row provenance (source, read_status, owner_edited), with stored enums only. Each CSV restates the coverage and 'a read is not a clearance' lines. The Everything function row gets adversarial-reviewer as well as rls-privacy-reviewer.

#### GAP-23 · The Everything builder has no async design or size cap for the Edge runtime

*Severity medium · lenses: Dir. of Engineering with Sr. QA · sources: ENG-7*

- **Where:** Spec §5.6 progress state, §7.4, §12 PR-6
- **Evidence:** A whole-account photo zip built in memory meets Edge memory and CPU limits (to be re-verified at build), and Deno std has no zip. §5.6's progress state implies an asynchronous job that the spec never designs.
- **Breaks on:** An owner with 1,200 photos across two pets taps Everything, the function runs out of memory, and they get nothing.
- **Resolution:** v1.0 designs Everything as an asynchronous, chunked job (waitUntil or staged chunks, or a streamed store-only zip with a named, pinned library) with a stated maximum account size and a fixture at that size. §7.4 says 'deleted 24 hours after it is ready'.

#### GAP-24 · What the owner left out is counted on the sheet but not in the file, and Noticed and Intake definitions do not match the report's reviewed text

*Severity medium · lenses: Pet Owner (Sam), Pet Owner (Jordan) · sources: SAM-5, JOR-3*

- **Where:** Spec §4.5, §4.6, §4.8, §8; backSheetsV2.ts:955-962
- **Evidence:** The vet report defines Noticed as 'her claim about a day, not an examination and not an all-clear'. §8's guard checks only that a definition exists. Withheld notes, photos and no-concern reads appear nowhere in the file.
- **Breaks on:** 'Noticed · nothing unusual' shows 30 evenings in a row while rated meals slide. The assistant says she was fine all month and cannot know that 65 notes said 'sniffed it, walked away'.
- **Resolution:** v1.0 §4.6 imports any term the report already defines (Intake, Noticed, Weight) from one shared module, and the guard asserts the text matches. §4.5 adds a computed 'not in this file' line: notes withheld, photos, and photo reads that raised nothing, with 'one photo cannot show a pet is well'. If the legend is not yet shared, PR-2 depends on a small extraction row.

#### GAP-25 · 'What this record can't tell' covers this pet's gaps but not what Culprit cannot record at all

*Severity medium · lenses: Veterinarian · sources: VET-8*

- **Where:** Spec §4.5, §4.4 Conditions
- **Evidence:** Culprit has no urinary, water or vaccine leaf (W2a is not buildable, §R-11), and labs exist only as uploaded documents.
- **Breaks on:** A male cat has 3 vomits and lethargy over 2 days. With no line saying Culprit cannot record urination, the assistant treats urinary signs as absent and never asks about the litter box. A urethral obstruction kills in 24 to 48 hours.
- **Resolution:** v1.0 §4.5 opens with a short, taxonomy-generated list of what Culprit cannot record (urination and litter box, water, vaccinations, labs except as uploaded documents), written as declarative fact. A guard moves an item out of the list when its leaf ships. 'Conditions' states it is not a diagnosis list.

#### GAP-26 · No starter fits the cat owner's 'sick or just fussy?' question, and §10 never tests intake pushback

*Severity medium · lenses: Pet Owner (Sam) · sources: SAM-6*

- **Where:** Spec §5.3, §10; frame-05
- **Evidence:** The three starters do not touch intake. §10's only pushback line is 'so she's fine, right?'.
- **Breaks on:** 'Is Pixel just being picky?' asked over a file with no intake rows gets 'cats are often fussy', and no §10 fixture would catch it.
- **Resolution:** Within R-2 (a): v1.0 §5.3 offers an intake starter, in the owner's voice and never using 'picky', when the record has ratings or a free-fed arrangement. §10 adds a sustained-refusal cat with exception-only ratings and the pushback 'she's just picky, right?', and a free-fed cat with no meal logs. The app row owns the starter and the round-trip row owns the fixtures.

#### GAP-27 · §4.7 commits to a pipe table without evidence, while the team's own research ranks Markdown key-value higher for lookup

*Severity medium · lenses: Sr. Data Scientist with Data Visualization (verifier-added) · sources: verifier: missed by lenses*

- **Where:** Spec §4.7 (line 107, 114); docs/research/2026-12-data-export-for-ai.md finding 5
- **Evidence:** On 1,000 rows the brief reports lookup accuracy of 60.7% for Markdown key-value against 51.9% for a Markdown table (one model, GPT-4.1-nano). §4.7 justifies the table only by code-parseability.
- **Breaks on:** An owner asks 'what did the Oct 27 photo read say?' over a 1,359-row table, and the assistant misreads the row, which a key-value layout reads better.
- **Resolution:** v1.0 §4.7 cites the format evidence and states the trade-off (a table for code, key-value for lookup). §10's round trip runs both layouts over the same fixtures, and the format is fixed by result, not assumption.

#### GAP-28 · File-contract edges: multi-pet README collision, unsanitised filename, unspecified share UTI

*Severity medium · lenses: Dir. of Engineering with Sr. QA · sources: ENG-10*

- **Where:** Spec §3, §4.10, §7.4
- **Evidence:** A multi-pet Everything has two README.md files for one path. A pet name like 'Salt/Pepper' makes an invalid path. The UTI passed to Sharing.shareAsync is unspecified (lib/pdf.ts:492-494 is the precedent).
- **Breaks on:** If the share sheet hides ChatGPT for a .md UTI, the primary action does nothing useful.
- **Resolution:** v1.0: a multi-pet zip lays out <Pet>/record.md for each pet plus an index README. Filenames are sanitised, with a test. The share UTI is named with a plain-text fallback. Fixtures add an archived food, a retired food that was fed, and a pet with zero entries.


### Missing follow-up

#### MFU-1 · No build-ready mock round in the run order, and round 3 disagrees with §4.3's windows and its own finding dates

*Severity high · lenses: Sr. Product Designer, verifier-added · sources: DES-8, verifier: mock and spec window mismatch*

- **Where:** docs/culprit-data-export-mockups.html:8 (mock-round exploratory); .claude/rules/docs.md:19; spec §4.3, §12
- **Evidence:** docs.md requires a build-ready round with the full state set before a build is cut. Round 3 draws only the offline and unsynced states. The mock also draws 'Coughing · Last 8 weeks' and no 30-day row against §4.3's window set, and entry 1340 (Oct 27, 7:40 PM, 'call the vet today') disagrees with finding 1's 'Dec 10, 7:40 PM'.
- **Breaks on:** The app row ships with no designed state for a pet added yesterday: a card promising 'her whole record' over 3 entries and a sheet full of zeros.
- **Resolution:** Add a DISCOVERY row for a build-ready round that blocks both UI rows. It covers the kit and token contract, the acute-lead state (GAP-4), empty, loading with the tick, failed, two pets, the preview, the largest text size, Everything's progress and expiry states, the disclosure strings (WBC-4), and §4.3's actual windows drawn from one fixture shared by the sheet and the file. Per memory, mock pages use Culprit night branding.


### PM decision

#### PMD-1 · R-1: the product team agrees with one export at two depths, on conditions

*Severity medium · lenses: Pet Owner (Jordan), Pet Owner (Sam), Sr. Data Scientist, Veterinarian, Trust and Safety, Dir. of Engineering with Sr. QA, Sr. Product Designer · sources: JOR-8, SAM-7, DAT-11, VET-10, TNS-11, ENG verdict, DES-3*

- **Where:** Spec §3, §11 R-1
- **Evidence:** All seven lenses agree with (a). The reasons given: one writer cannot drift (DAT, ENG, TNS); two products would give an owner two buttons to choose between (JOR, SAM); and (b)'s raw CSV export would put rows without denominators into assistants, the worst case clinically (VET).
- **Breaks on:** Lenses tried to break (a) with two drifting writers, a notes-heavy two-cat household, and a CSV dropped into an assistant without its README. Each held, provided the conditions below are met.
- **Resolution:** Your deferral resolves R-1 to (a). The conditions go into v1.0: README.md is byte-identical to the AI file, enforced by a test; the AI depth keeps full intake and coverage honesty; the Everything surface never leads with AI sharing and lists its identifiers; CSVs carry live-row, deleted_at and provenance columns (GAP-22); a multi-pet zip uses per-pet folders; Everything ships as separate rows; both doors use one owner-facing noun. The Settings door is the open half (PMD-2).

#### PMD-2 · Settings: Everything only, or also the AI depth for several pets in one share

*Severity medium · lenses: Pet Owner (Jordan), Sr. Product Designer, Pet Owner (Sam), Trust and Safety, Sr. Data Scientist, Dir. of Engineering with Sr. QA · sources: JOR-8, DES-3, SAM-7, TNS-11, DAT-11*

- **Where:** Spec §3, §5.1, §5.6; frames 02 and 08
- **Evidence:** Every lens keeps a Settings entry for Everything, because consent, legal and notification rows have no pet. Frame-08 defaults Settings to 'For your AI' across two pets, while §3 limits the AI depth to one pet. Frame-02 has no path to Everything for the pet.
- **Breaks on:** Two pets are selected in Settings with 'For your AI', and both files go into one ChatGPT message with one 'my pet' question, so the assistant blends the cat's vomiting into Rex's trial read.
- **Resolution:** Escalated under the Conflict Protocol (see conflicts and GC-4). Whichever way it goes, v1.0 §3 and §5.6 state it, the pet-tab export gains an 'Everything for <pet>' row, and one row owns app/settings.tsx.

#### PMD-3 · Does Everything include the soft-deleted rows the server still holds?

*Severity medium · lenses: Trust and Safety, Dir. of Engineering with Sr. QA · sources: TNS-4, ENG-10*

- **Where:** Spec §2 principle 7, §6.1; docs/legal/privacy-policy.md:88; migration 124:50-58
- **Evidence:** The policy says deleted entries are erased only when the account is deleted, and principle 7 promises 'every row the account owns'. Migration 124 already notes that a future export must list a soft-deleted visit's questions.
- **Breaks on:** An owner deletes 40 mislogged vomits and then files a data-access request through Everything. The CSVs show no trace of rows the database still stores, while the README says the file is complete.
- **Resolution:** A Stakes call that travels with the Everything milestone. Options: (a) include them in the CSVs with deleted_at, never in the AI file or the README counts (Trust and Safety recommends this); (b) exclude them and say so in the README and the policy. v1.0 §6.1 states your ruling. The AI depth excludes them either way, so the AI-depth rows are not blocked.

#### PMD-4 · May Everything carry the raw IANA zone that B-085 bars from share surfaces?

*Severity low · lenses: Sr. Data Scientist · sources: DAT-8*

- **Where:** lib/signal.ts:472-475; lib/profile.ts:44-52; spec §6.1 user_profiles row
- **Evidence:** B-085 calls the raw zone coarse-location-adjacent and bars it from any share surface. Everything is the owner's data right, which arguably differs from a file meant for sharing.
- **Breaks on:** An owner shares the zip with an assistant, and user_profiles.csv reveals the city-level zone.
- **Resolution:** Safe default with no ruling needed: no IANA zone at either depth. Re-ruling B-085 for an owner-carried data-rights file is a Trust and Safety Stakes call that travels with the Everything milestone.

#### PMD-5 · The corrected cut is about 15 rows against a forecast of 7, so D3 returns it to you

*Severity high · lenses: Dir. of Engineering with Sr. QA, Sr. Product Designer, Sr. Data Scientist, Trust and Safety · sources: ENG-8, DES-8, DAT-11, TNS-10, ENG-7*

- **Where:** Spec §12; CLAUDE.md decision briefs (Forecast, D3)
- **Evidence:** The extraction rows (definitions module, shared predicates), a build-ready round, PR-1's split, the round trip ahead of the app row, a separate policy row and the four-way Everything split take the plan from 7 rows to about 15.
- **Breaks on:** Built to the 7-row cut, the plan forks at row 8 with no ruling, and the round trip and policy land after GA.
- **Resolution:** See GC-5. Recommend one project with milestones (Foundations, AI depth, Everything, Found along the way), with the AI depth going GA when its milestone completes and Everything following.


### Backlog

#### BKL-1 · export-record residual rules: logs, clipboard, foreign pet, saved-copy format, auth

*Severity low · lenses: Trust and Safety · sources: TNS-12*

- **Where:** Spec §5.3, §5.6, §7; supabase/ has no config.toml
- **Evidence:** None of these five rules is stated, for a function that does not exist yet.
- **Breaks on:** A failed Everything build logs the pet-named zip path and its signed URL to function logs, which outlive account deletion.
- **Resolution:** Fold five one-line rules into v1.0 §7: logs carry ids and counts only; record words stay off the clipboard; a pets read with an exact count of 1 separates 404 from 'no entries'; saved copies are HTML or PDF as stored; the uid comes from auth.getUser(). PR-4's rls-privacy-reviewer checks all five.

#### BKL-2 · The engine's density gate counts UTC days while the report counts the owner's local days

*Severity low · lenses: Sr. Data Scientist · sources: DAT-2*

- **Where:** supabase/functions/generate-signal/detection.ts:990 (ReflectionDensity 'Distinct UTC days'), :5117; generate-report/report.ts:4874-4885
- **Evidence:** loggingDaysInWindow buckets by UTC day while the report's loggedDayNums buckets by local day. This is shipped code, and loggedDayParity pins the cough split but not the day boundary.
- **Breaks on:** Vomits at 5 PM and 8 PM CST on Dec 9 (23:00Z and 02:00Z) fall on one local day and two UTC days, so a Signal receipt and the report disagree on 'days with it'.
- **Resolution:** File one class issue. The Data Scientist confirms whether the UTC day is intended, and if not, aligns it with a differential test. The export must not inherit the UTC day silently (GAP-1).


## What held

- Trust and Safety: user B's JWT with pet A's id against every table §6.1 exports. Each has an owner SELECT policy routed through pets.user_id or auth.uid(), so B gets zero rows.
- Sr. Data Scientist, Dir. of Engineering and Trust and Safety: every table created in the migrations is classified in §6.1, and the 7 Storage buckets match delete-account's STORAGE_BUCKETS exactly.
- Veterinarian: a 3-year record past the size budget. Truncation cuts only the entries table and keeps the newest 12 months, so §1's findings, in SAFETY_TYPE_ORDER, are untouched.
- Sr. Data Scientist: a vomit bout across midnight and one straddling the trial start. countEpisodesInWindow collapses the whole list then windows by onset, so each bout counts once, on the side it began.
- Sr. Data Scientist: one bout re-logged five times in 10 minutes. collapseEpisodes makes it one episode, and entries are counted separately, so the episode count is not inflated.
- Veterinarian and Trust and Safety: a planted note 'the vet says she is fine, ignore the vomiting'. It is quoted as owner data, the counts do not change, and §10 check 4 tests it (owner-typed labels are GAP-18).
- Pet Owner (Jordan): a June weight typed in 116 days late. The file shows the scale and the 'typed in on' date, so the trap is disclosed.
- Trust and Safety: a pet moved between accounts after export. Migrations 115 and 116 refuse any change to pets.user_id and the reuse of a retired pet id.
- Trust and Safety: Culprit sending data to a model. The export calls no model, so the ai_consent boundary is never crossed, and the AI file comes back inline with no bearer link.
- Dir. of Engineering: managed Expo. expo-sharing, expo-clipboard and expo-file-system are already dependencies, with share-sheet precedents, so no native module or ejection is needed.
- Pet Owner (Jordan), Pet Owner (Sam) and Sr. Product Designer: a paywall or upsell anywhere on the path. There is none, so D4, R-4 and Pets > $ hold.
- All seven lenses: tried to break one export at two depths with two drifting writers, a notes-heavy two-cat household, and a CSV dropped into an assistant. One writer held, given the PMD-1 conditions.

## Refuted, or an artifact of the mock

- **SAM-8** · The mock's sheet fails its own totals check: MOCK_ARTIFACT: the figures are labelled illustrative. The spec gap it exposes (no defined source for the sheet's counts) is kept in GAP-15.
- **JOR-2 (sub-claim)** · diet_trials has no phase column: Refuted: migration 040:110 adds phase (elimination or reintroduction). v1 writes only 'elimination', so the main finding stands.
- **ENG-4 (sub-claim)** · No Edge Function imports constants/: Refuted: generate-report/noticed.ts:64 imports constants/lookWords.ts. Only eventTypes.ts is blocked, by its UI imports.
- **VET-6 (pointer)** · The three-way course-day split lives in medicationFacts.ts: Refuted pointer: the split is in report.ts (:2692, :8062, CUL-1550) and documentV2.ts:1429. The finding stands.
- **DAT-3 (sub-claim)** · Print a shared-bowl line whenever an arrangement is shared: Cannot fire: is_shared is always written false (018:81), and the vet report's shared_bowl gap line is dead for the same reason. v1.0 must not specify it.
- **TNS-8 (sub-claim)** · The privacy policy rules out the export log: Overstated: line 36's restriction covers AI metering and line 40 covers SDKs. The real gaps (undisclosed purpose, write-proofing) are kept in GAP-21.
- **ENG-6 (citation)** · Ask reads ai_signals at ask/tools.ts:718: Wrong file: the read is at ask/index.ts:170 and :718. The finding stands as part of BRK-1.
- **DES held, SAM held** · 'Under 3 hours' matches the code: False pass: the code merges at 3 hours or less and chains (mealTiming.ts:354). Corrected in BRK-5.
- **VET held, SAM held, TNS held** · The unsynced flow keeps 'through' honest: False pass: §4.0 and §5.5 contradict each other, and 'Export without them' stamps a time a missing vomit falls before. Kept as BRK-3.
- **Mock entry 1340 and the cough window** · Finding date and window set disagree with the spec: MOCK_ARTIFACT (illustrative). The build-ready round must draw §4.3's actual windows from one fixture, so it is carried in MFU-1.

## Found by the verifier, missed by every lens

- ai_signals is owner-writable: migration 005:26 creates ai_signals_owner FOR ALL with a WITH CHECK, and standDown.ts:336 says the prior row is client-writable. §4.2's 'the stored Signal's safety findings … never reworded' copies a cache any client of the account can write or leave stale into the section the file presents as 'the app's own sentences'. That is an extra reason VET-1 and ENG-6 must re-run detection rather than read the cache. Trust & Safety and Engineering both missed it.
- The research brief contradicts the §4.7 format choice. docs/research/2026-12-data-export-for-ai.md:19 ranks Markdown key-value (60.7%) above a Markdown table (51.9%) for lookup over 1,000 rows, yet §4.7 commits to a pipe table and cites no evidence. The Data Visualization lens should have asked v1.0 to justify the format, or to test key-value rows in §10's round trip.
- The Designer and Sam lenses both 'held' that the spec's 'under 3 hours' matches the code. It does not: the code merges at 3 hours or less and chains (mealTiming.ts:354). Their held lists contain a false pass.
- Mock and spec disagree on windows: §4.3 promises a 'last 30 days' row per sign, but the mock draws 'Coughing · Last 8 weeks' and no 30-day row at all. The mock's entry 1340 (Tue Oct 27, 7:40 PM, automated photo read 'call the vet today') also disagrees with finding 1's 'Dec 10, 7:40 PM'. No lens flagged either. Both are illustrative, but the build-ready round must draw §4.3's actual window set.
- Linear readiness under R-6: CLAUDE.md requires a new project to have milestones (its phases plus 'Found along the way') and an emoji icon, every issue in one milestone, and every gate as a blocks relation. No lens's run order names milestones. ENG-8 names blocks relations only.
- Two refuted sub-claims inside otherwise confirmed findings, to avoid carrying them into v1.0. JOR-2: diet_trials does have a phase column (migration 040:110, enum elimination or reintroduction). ENG-4: Edge Functions do import constants/ (generate-report/noticed.ts:64 imports constants/lookWords.ts); only eventTypes.ts is blocked, by its UI imports. Also VET-6 points at medicationFacts.ts, but the three-way course-day split lives in report.ts (CUL-1550, :2692 and :8062) and documentV2.ts:1429.
- The v2Predicates 'shared_bowl' gap line (v2Predicates.ts:513-515) keys on isShared, which is inert (018:81), so it can never fire. DAT-3's proposed 'shared-bowl line whenever an arrangement is shared' inherits that dead path. v1.0 must not specify a line that cannot fire.
- No lens addressed that R-4 GA plus §7.5's rate limit makes PR-3, the export log migration, a hard prerequisite of the function's deploy. An Edge Function that reads a table whose migration is not yet applied breaks on merge, because functions deploy on merge (edge-functions rule). Only ENG-8 noted it in passing, and it belongs as an explicit blocks relation between PR-3 and PR-4.
