# Links: the product team's requirements review, before the build

**Date:** 2026-12-16 · 🧊 frozen review · [CUL-3213](https://linear.app/projectnyx/issue/CUL-3213) · project *Links: attach what Culprit can't hold*
**Target:** spec `docs/nyx-links-requirements.md` v1.2 and mock `docs/culprit-links-mockups.html` round 3 (exploratory). **Feeds:** spec v1.3 and the dispatch of the run order.
**Verdict:** READY WITH CONDITIONS, from all nine lenses and all six follow-up reads. No whole finding was refuted.

## 1. The read in one page

All nine lenses and all six follow-up reads returned READY_WITH_CONDITIONS, and no whole finding was refuted. The model of a link holds: the door sits on the saved record, nothing reads a link, no Culprit string says the vet has the clip, and both safety invariants survived for Culprit's own copy. Spec v1.2 still cannot be dispatched as written: the return chip cannot be built and almost never fires on the owner's real path, the add toast can promise a visit page the clip will not be on, the removal scrub has no working mechanism against shipped sync, the only Undo is out of reach for screen-reader users, a stranger's page title can stand as a record's name under a 'Worth a call' read, and the PM's own Drive link lands on the plain private card the mock treats as the exception. The first wave is not unblocked by rules alone: PR-01 waits on two rulings (G4, G12) plus the G3 text, PR-03a waits on the G6 and G7 text, and PR-07 needs only the address rule; the four screen rows wait for spec v1.3 and a build-ready round or a waiver. The re-cut run order comes to 14 rows against a forecast of 11, and the binary being cut is 1.3.0, not 1.2.0. Fourteen gating changes follow, eight of them needing a PM ruling; two items (GAP-6 and MFU-4) were moved to PM decisions, so those ids are retired.

Two inputs from the PM on 2026-12-15 shaped the run: the build likely starts ahead of the store cut, and native video is not of interest now (storage cost). The PM also pasted a real Drive link. Read once, as the phone's preview reader would, it answered with Google's sign-in wall and no title: HTTP 401 with no redirect on an iPhone user agent, HTTP 302 to sign-in on another. The address is not recorded here (spec §6). That is one link, a first datum on research debt R-e, not a measure.

**What the lead checked in the code before this left the session:** `hasUrlAsync` returns only true or false and is iOS and macOS only (`node_modules/expo-clipboard/build/Clipboard.d.ts`); no export Edge Function exists under `supabase/functions/`; `app.json` is at version 1.3.0; `lib/haptics.ts` exports no verb called a tick or a light tap; the food screen is registered as a modal (`app/_layout.tsx`); the mock page says a broken-link state is *Taken* for GA; `docs/app-review-notes.md` says *Present but off for every account in this version*; the parent-gate scan skips `event_id` by name (`lib/syncQueue.visitLink.test.ts`); the snackbar has one 5000 ms dwell (`store/snackbarStore.ts`).

## 2. Verdict by lens

| Lens | Verdict | Why |
|---|---|---|
| Sr. Product Designer | READY WITH CONDITIONS | The model holds and the schema, sync and reader rows can dispatch; the four screen rows wait for v1.3 because six things cannot be built or tested as written. |
| Motion & IA | READY WITH CONDITIONS | The three ruled-in moments are not buildable as written, criterion 14 has no row, and the event section and visit block grow with no compaction rule; all are text fixes. |
| Sr. Data Scientist with the Data Visualization Designer | READY WITH CONDITIONS | Spec §7 states outcomes, not mechanisms, in three places where shipped sync produces the opposite result; five findings gate dispatch. |
| Veterinarian (Dr. Alex Chen) | READY WITH CONDITIONS | The clinical core holds, but the toast's promise, the undefined 'last saved visit' and a prompt with no carve-out for an escalating record must be written before PR-04 and PR-09. |
| Pet Owner (Jordan, a diet-trial dog owner) | READY WITH CONDITIONS | Honest and quick once a link is in hand; it fails one step earlier (no way shown to get a link) and one step later (expiring links, a toast that can be false). |
| Pet Owner (Sam, a grazing, picky cat) | READY WITH CONDITIONS | No screen softens a refusal or says the vet has the clip; five things need settling, led by the toast after a refusal clip and identical same-day meal rows. |
| Trust and Safety / Privacy | READY WITH CONDITIONS | The address is a bearer key and survives on the server three ways; D-L4 is enforced only by the client, and every fix is a spec line or build note. |
| Dir. of Engineering with Sr. QA | READY WITH CONDITIONS | Nothing needs ejection or a new sync primitive, but criterion 14 is unbuildable, the scrub has no mechanism, PR-05 waits on a missing function and four criteria have no owner. |
| App Store & Platform Compliance | READY WITH CONDITIONS | No rejection risk by design and the build can start ahead of the cut, provided the chip, GA by flag flip, plain http previews and the share extension rules change first. |
| Dir. of Engineering with Sr. QA (follow-up) | READY WITH CONDITIONS | The sync collision is real but the fix is a guard predicate and a settle step, not a push order or an error code; PR-01 and PR-02 are buildable once v1.3 carries four rules, and one item needs the PM. |
| Sr. Product Designer (follow-up) | READY WITH CONDITIONS | The one destructive action has a 5 second net that assistive-technology users cannot reach, the card has no spoken contract and the food link has no net at all; all are spec text and build notes. |
| Sr. Data Scientist with the Data Visualization Designer (follow-up) | READY WITH CONDITIONS | The History link mark is specified three incompatible ways, owned by two rows, and collides with the fold predicate, Home's shared rows and PR-04's reader guard; PR-04's mark and guard and PR-10 are gated. |
| Veterinarian (Dr. Alex Chen) (follow-up) | READY WITH CONDITIONS | A fetched page title is the card's unmarked name under the read and can reach the visit row; v1.3 needs one structural rule for third-party text, one name order and a visit row closed to page titles. |
| App Store & Platform Compliance (follow-up) | READY WITH CONDITIONS | An allowlisted account makes 'off for every account' untrue, which it already is for five features; the notes line is due at Submit of any binary carrying a Links screen row, and the cut binary is 1.3.0. One PM ruling and three run-order edits. |
| Pet Owner (Jordan, a diet-trial dog owner) (follow-up) | READY WITH CONDITIONS | From a cold open the route to yesterday's log is 5 taps, a paste prompt and 4 screens, and the return chip never fires on it; the chip's trigger is fixed or the chip is cut, and the system paste control is the cheaper route. |

## 3. Decision briefs for the PM

Eight rulings. Each brief is the synthesis's, checked by the lead. Posted on the issue as well.

### G1

- **Deciding:** Which clipboard shortcut PR-04 builds, given the counted route is 5 taps and a prompt for yesterday's log and the ruled-in chip fires on almost none of it.
- **Options:**
  - **A** (recommended): No return chip in v1: the sheet's Paste is Apple's system paste control (5 taps cold, no prompt), and the chip is deferred to ride with Share to Culprit.
  - **B**: Keep a content-blind chip, fired when the record gains focus as well as on return; its tap reads the clipboard (prompt likely) and opens the add sheet prefilled (3 to 4 taps).
  - **C**: Make the door itself the system paste control when a link is on the clipboard (4 taps, no prompt); Apple fixes its label and look, so it cannot read 'Paste a video link'.
  - **D**: Cut every chip; the field's own Paste menu is the only path.
- **Why the recommendation:** The system paste control removes the prompt on every path with no listener and nothing claimed about an unread clipboard, while the chip as ruled reaches almost nobody after their first visit.
- **Dissent:** Designer, both owners' first pass and Trust and Safety preferred keeping the content-blind chip (B), since the moment was ruled in on 2026-12-14; Motion, Data and Engineering would allow a one-tap save with a duplicate refusal. A unseats the delight ruling for the chip only; the develop and the tick stand.
- **Consequence:** A shrinks PR-04, strikes frame 18 and criterion 14's first clause and makes R-a a three-part device check; B needs frame 18 redrawn and two address-free counts to learn whether it fires. Forecast: no new rows under A; a separate chip row would add one.
- **From:** BRK-1, GAP-4, GAP-27

### G4

- **Deciding:** Whether 'Remove… and its 2 links' is true on the server, and whether the server or the phones do the scrubbing.
- **Options:**
  - **A** (recommended): The removing phone tombstones the links it holds in the same reversal, pushed already empty; any phone that pulls a removed log scrubs links it still holds; the leftover gap is stated as a blind spot.
  - **B**: A server trigger scrubs a log's links when the log is tombstoned: closes the other-phone gap, costs one more row, and loses the links if a removed log can ever be restored.
  - **C**: Match photos: the links stay with the removed log, hidden from every reader, until account deletion.
- **Why the recommendation:** An address can open a private clip, so it should leave when the owner removes the log; A does that without a one-way server scrub, and the other-phone hole closes on that phone's next sync.
- **Dissent:** The evidence on restoring a removed log is split: one verifier found the event's Remove is confirm-based with no un-delete path, the Engineering follow-up says a shipped event Undo re-pushes the row live. If no restore exists, B's main cost disappears.
- **Consequence:** A adds a tombstone step and a pull-side rule to PR-02 and one guard to PR-01; B adds a DEFINER trigger to PR-01 and one row; C needs only the reader predicate. PR-01 cannot be cut until this is ruled.
- **From:** PMD-1, GAP-18

### G5

- **Deciding:** Whether the build proceeds on the re-cut at a higher row count or the splits are folded to hold eleven.
- **Options:**
  - **A** (recommended): Accept the re-cut: export out, PR-03 in two, PR-06 in three, one store-side row. Forecast: 14 rows.
  - **B**: Hold eleven: export out, PR-03 stays one row with the device questions as a PM check, GA and the store text ride PR-06, and the flag-row deletion is filed outside this project.
  - **C**: Keep the run order as written and wait for the export function before GA.
- **Why the recommendation:** The splits let PR-04 and PR-08 start on the host card without waiting for device research, and they keep schema, store text and GA in their own PRs.
- **Dissent:** Designer, Jordan and the App Store lens's first pass would keep the export before GA because export and deletion are stakes; Data, Engineering and Trust and Safety hold that the function does not exist.
- **Consequence:** A takes export off the GA path and fixes each row's done-when; the ceiling is 15 if the server-side log scrub (G4 B) or a separate chip row (G1 B) is picked. C holds GA behind another project.
- **From:** BRK-4, MFU-1, MFU-2, GAP-20, PMD-9

### G8

- **Deciding:** Whether the four screen rows are cut from a build-ready round or a waiver, and where the open visual choices get ruled.
- **Options:**
  - **A** (recommended): Publish a build-ready round to the same artifact first: the private add flow end to end, then the state set, with the open visual choices side by side.
  - **B**: Round for PR-04 only; PR-08, PR-09 and PR-10 each draw their own state set and options in their PR.
  - **C**: Waive the round: each screen row draws its own states and the visual choices are ruled from words.
- **Why the recommendation:** Five choices differ only visually, and the house rule says a visual choice is shown side by side in the mock, never described.
- **Dissent:** The Designer lens's first pass said no redraw round was needed before v1.3; its verifiers found the build-ready rule it had not named.
- **Consequence:** A returns the visit row, food link, host mark, overflow and title-marking rulings in one sitting; C lets PR-04 start sooner but rules visual choices in words. Neither holds PR-01, PR-03a or PR-07.
- **From:** MFU-3, GAP-7, GAP-8, GAP-9, GAP-15, WBC-1, PMD-8, GAP-24, MFU-6

### G9

- **Deciding:** Which of the two ruled D-L3 wordings shows when the record itself says worth a call or records a refusal.
- **Options:**
  - **A** (recommended): On those records the toast takes the place-only History form and never names a later visit.
  - **B**: Keep D-L3 as written: the visit-naming form on every record with a booking inside 14 days.
- **Why the recommendation:** The app should not hand the owner a later date as where this evidence goes at the moment the record says call.
- **Dissent:** The verifiers rate the harm as inferred, not shown: nothing false is said and panel 2 scored 0 of 10 reading the toast as sent.
- **Consequence:** A adds one condition and a clinical-guardrails pass to PR-04. Stated interim: until ruled, PR-04 builds A's form for those records because it is the conservative side; ruling B is a one-condition change.
- **From:** PMD-2, GAP-3

### G10

- **Deciding:** Whether the broken-link state the mock marks 'Taken' for GA is in v1.
- **Options:**
  - **A** (recommended): None in v1: the host's own page is the failure state, the only failure handled is the open call rejecting, and the sheet help says deleting or moving the video breaks the link.
  - **B**: A quiet broken mark checked when a card is read: needs T-3 re-ruled, adds a request per view, and cannot tell a deleted private clip from a live one.
  - **C**: None now, with a brief after the reader's device note if a public 404 proves reliable.
- **Why the recommendation:** A private clip answers the same sign-in wall alive or gone, and any re-check breaks T-3's read-once.
- **Consequence:** A strikes the mock's two lines and adds one sentence and one criterion to v1.3; B adds a row and reopens T-3.
- **From:** PMD-7

### G11

- **Deciding:** How much of Links rides the cut binary dark, and what the review notes must say for that to be true.
- **Options:**
  - **A** (recommended): PR-01, PR-03a, PR-07 now (applies typed before Submit or after the verdict); screen rows merge before the cut only with the zero-call flag-off proof and the notes reworded once to 'off for every account except the developer's own'; GA and PR-11 wait for a reviewed version.
  - **B**: Hold the four screen rows until after the cut tag: no notes line is owed for Links, and the notes wording for the other five features is settled separately.
  - **C**: Strict: every allowlist is emptied from Submit to the verdict; screen rows may merge, but nobody runs Links on the store binary and the device pass waits.
- **Why the recommendation:** A keeps the build moving ahead of the cut, as the PM expects, and makes a sentence that is already untrue true at all times with no operational dance.
- **Dissent:** The App Store lens wants no pull of the links table with the flag off; Data and Engineering want the pull so a flag-off phone's removals stay correct. How strictly Apple enforces the dormant-feature rule is unverified.
- **Consequence:** A re-rules the App Store project's D7 wording for all features, needs the second allowlisted Ask account identified and the notes block re-measured, and holds post-tag Links merges until the version bump lands; B leaves the first submission's review surface unchanged. The cut binary is 1.3.0, not 1.2.0.
- **From:** PMD-3, PMD-10, GAP-16, GAP-20, PMD-9

### G12

- **Deciding:** Whether rich previews show on the owner's other phones at the cost of a request to the link's host with no owner action.
- **Options:**
  - **A** (recommended): Other phones fetch once per install, only for rows marked ok and only with the card on screen; a purged thumbnail may be re-read once on the same rule; never private, none or pending rows; they never write the row.
  - **B**: Other phones never fetch: host card with the synced title everywhere but the adding phone, where a purged thumbnail may be re-read once.
  - **C**: As written: every phone reads its own preview on first showing any card.
- **Why the recommendation:** A keeps R-2's rich card across the owner's phones while never knocking on a sign-in wall and never creating a second writer.
- **Dissent:** The Trust and Safety lens preferred B to keep T-3's 'once' literal; its verifier judged that B quietly trims R-2 for a low harm.
- **Consequence:** A or B both close the two-phone overwrite; B drops criterion 5's preview half; the policy sentence in the store-side row counts whichever reads are allowed. PR-01's pending-only write rule waits on this.
- **From:** GAP-13, GAP-14

## 4. Rules spec v1.3 carries without a ruling

- **G2** (rule; from BRK-2, GAP-8). One exported function decides both the visit block's membership and the toast's visit sentence: link added, or log occurred, on or after this pet's last in-clinic visit day, else 90 days; weekday within 6 days, date beyond, 'today's visit' on the day; a failed read never falls to 90 days. The block's seat is named by component on each face. PR-04 ships the History form only; the visit form lands with PR-09. *Why:* The toast and the block use two different rules today, so the toast can name a visit page the clip will not be on, 'last saved visit' could count a phone call, and 'under Worth raising' names a heading the Booked face does not have.
- **G3** (rule; from BRK-3, GAP-25, GAP-19, GAP-18, GAP-14, GAP-11). Spec §7 names the removal and sync mechanism by predicate: the server empties url, title, label and site_name on tombstone; the CHECK is a biconditional; the removed-stays-removed and removed-log guards carry the stored-row arm, never judge a tombstone against its parent and raise constant sentences; PR-02 settles a refused push by adopting the server's row; event_links is registered as a child of events and stamps updated_at on insert; one 'live link' predicate serves every reader. PR-01 also carries the access rules and the address pattern, and none of it reads the flag. *Why:* D-L4 is enforced only by the client today, and the guards as first drafted collide with whole-row upserts: a link's own tombstone would be refused after its log's, a stale phone would loop, and a link added offline could be quarantined for good. PR-01 is first wave. The Undo model here is Engineering's team call and is stricter than D-L4's wording (see conflicts).
- **G6** (rule; from GAP-1, GAP-2, GAP-24, GAP-10, PMD-8). The host card is the base state: every wait is host-card-shaped, private means a 401, a 403, a sign-in host or a sign-in shell (both probe answers as fixtures, a fixed user agent, a sign-in page never titles a card), status none gets a card, and the develop plays only on a pending to ok edge in the adding session. Text fetched from a page never stands as the unmarked name of a card or a visit row, and og:site_name is never the host shown. PR-03a's host table ships the lettered tiles the PM saw until PMD-8 is ruled; R-2's fallback gets a written threshold the PM weighs before PR-04's rich-card work. *Why:* The PM's own link is Restricted and lands on the private card; the detector as written misses one of its two real answers, the waits and the develop are drawn for a card it never reaches, and a stranger's title can sit in bold under a 'Worth a call' read, which the n=1 invariant bars.
- **G7** (rule; from GAP-12, GAP-11). Write the preview reader's contract into §4 before PR-03a starts: streaming fetch with a 5 s and 512 KB abort, https only, no IP-literal, localhost, .local or single-label hosts, manual redirects, HTML only, the thumbnail under the same rules with a size cap, a fixed generic user agent, host matching by exact name or dot-boundary suffix with aliases, an http link always gets the host card, no transport security change, no address in any log. *Why:* PR-03 is first wave and §4's contract is one sentence; without it the reader can pull a whole video on cellular, raise an unplanned local network alert, draw Drive's mark on a look-alike host, or tempt a session into an App Transport Security exception.
- **G13** (sequencing; from PMD-3, MFU-7). Before the R-4 brief is ruled and before PR-02, PR-04, PR-09 or PR-10 launch, the dispatcher reads the App Store project's run order (67 rows) for rows holding lib/sync.ts, lib/localSchema.ts, the event screen, the visit faces and History, verifies that project's D2, D7, D14 and D19 text, and orders the Links rows against them. PR-02 and PR-08 read 'After: the migration applied', and Links client rows merged after the cut tag wait for the version bump. *Why:* No lens read the other project's rows by file (only 14-day churn was measured), the rulings G11 leans on were checked only through the files that apply them, and from the tag until the bump main's runtime equals the reviewed binary's.
- **G14** (rule; from BRK-5, BRK-6, BRK-7, WBC-1, WBC-2, GAP-3, GAP-5, GAP-7, GAP-9, GAP-10, GAP-15, GAP-17, GAP-22, GAP-26, GAP-27). Spec v1.3 writes the screen-row rules that need no ruling: one haptic verb (a soft impact); 'video' said only when proven, with the filter counting logs; the History mark as a yes or no glyph on the log's own row, owned by PR-10, a linked meal that never folds, the filter kind's table and search reading no link field; criterion 6 as a banned list plus a named sanctioned list behind one shared helper; the visit row format and one display-name function; the card anatomy and its spoken strings; an in-place Undo reachable while the record is open, with focus rules; the section's seat and compaction rule; a how-to for getting a link and the counted route to a log; the string table and the edge table. *Why:* Each is contradictory or absent in v1.2 and sits in a screen row's done-when, so a child session would build either reading; the fold rule also needs the PM to confirm one edit to the History spec's row table.

## 5. Conflicts between lenses

**The clipboard shortcut: which form ships in v1, and whether one tap may save**

> **Pet Owner (Jordan), follow-up:** The chip as ruled almost never fires on the real path; make the sheet's Paste the system paste control for v1 and let the chip ride with Share to Culprit.
> **App Store & Platform Compliance:** Any paste action must be Apple's system paste button, which raises no alert; a custom chip that triggers the paste alert is never shipped.
> **Sr. Product Designer, Pet Owners (first pass), Trust and Safety:** Keep the ruled-in moment as a content-blind custom chip whose tap reads the clipboard (accepting the prompt) and opens the add sheet prefilled, so the owner sees the address before Add link.
> **Motion & IA, Data, Engineering:** The read happens on the tap and a duplicate is refused in one line; the sheet step is not required.
> **PM decision needed:** Which form ships in v1 (system paste control with the chip deferred, a content-blind chip, the door as the paste control, or a cut), given the chip was ruled in on 2026-12-14 and the device check has not run.

**May a phone that did not add the link fetch its address**

> **Trust and Safety / Privacy:** The lens preferred never: a second phone shows the host card with the synced title, keeping T-3's 'once' literal. Its verifier softened this to ok rows only, once per install, never for private, none or pending rows.
> **Designer, Engineering, Data:** A second phone may read once to get a thumbnail or resolve a pending row, silently and without writing shared fields; the request to the host without an owner action is accepted and stated.
> **PM decision needed:** Whether rich previews appear on the owner's other phones at the cost of an unprompted request to the link's host, whether a purged thumbnail may be re-read, and whether another phone may ever resolve a pending row.

**The visit block's row unit and cap**

> **Motion & IA:** One row per log with its links under that head, at most four rows, then 'All N' opening History.
> **Data Scientist, Veterinarian, Jordan:** One row per live link (numbered in order when a log has several), with a stated cap and a total.
> **Dir. of Engineering:** No cap; the block scrolls.
> **PM decision needed:** Pick the row unit and the cap from frames drawn side by side on a true Booked face; criterion 12 is rewritten to match.

**What leads the host card: the host's own icon or a Culprit-drawn tile**

> **Designer, Motion & IA, Sam:** The host card leads with the host's own icon from the host table, never a play mark.
> **App Store & Platform Compliance:** A Culprit-drawn lettered tile per host, never the host's logo and never a fetched favicon; no store screenshot features a host's mark.
> **PM decision needed:** Brand and App Store call (PMD-8): host logos in the app, or lettered tiles as the mock draws them. PR-03a ships tiles until ruled.

**The food link's write model and safety net**

> **Sr. Product Designer (first pass):** One inline field in the form, saved and discarded by the form's own Save; no second sheet over the modal; no Undo toast, because it cannot be seen over a modal.
> **Sr. Product Designer (follow-up):** Whatever the write model, Remove and Replace each keep an in-place Undo while the food is open, since the columns are overwritten with no tombstone to restore from.
> **Data Scientist, Engineering:** An immediate online write with an Undo that writes the five values back from memory.
> **Trust and Safety / Privacy:** A direct online update confirmed on the server's answer before the screen changes; unavailable offline with one plain line.
> **PM decision needed:** Save with the form, or write at once with a net; the choice also settles whether Replace and Remove are edits or actions. Drawn side by side in the next round.

**Does a phone with Links off pull the links table**

> **Data Scientist, Dir. of Engineering:** Yes: pull, wipe, deletion and removal tombstones run regardless of the flag, so a flag-off phone's log removal stays correct.
> **App Store & Platform Compliance:** No: with the flag off no code path pulls, pushes or writes the table or columns, so a binary described as 'present and off' is off in behaviour, and an unapplied table does not log a warning on every sync.
> **PM decision needed:** Folded into the R-4 brief (G11): whether flag-off phones pull event_links once the migration is applied, given what the review notes will say.

**How Undo of a removed link works against the server guard**

> **Dir. of Engineering (follow-up):** The tombstone pushes at once with its address fields already empty, the phone holds the values in memory, and Undo writes a new row; no held queue, and a kill leaves the server clean.
> **Sr. Product Designer (follow-up), with Data, Trust and Safety and Engineering's first pass:** The removal is not pushed until Undo lapses (leaving the record or backgrounding), so Undo never meets the guard; this matches D-L4's 'after Undo lapses' wording.
> **PM decision needed:** Confirm or reverse Engineering's team call (scrub at the tap, Undo as a new row). Both keep Undo reachable while the record is open; the team call is stricter than D-L4's wording and avoids a new queue rule and launch sweep.

**Whether the export stays on this project's path to GA**

> **Sr. Product Designer, Pet Owner (Jordan), App Store & Platform Compliance (first pass):** Keep the export row before GA and strike 'after GA' from §7, because export and deletion are stakes.
> **Data Scientist, Dir. of Engineering, Trust and Safety:** The export function does not exist; move 'links in the export' to the export project behind a blocks relation and keep only the deletion assertions and inventory rows here.
> **PM decision needed:** Folded into the re-cut brief (G5): whether GA may proceed before the Everything export exists, with the inventory rows and deletion proofs landing in PR-01 and PR-07.

**Whether Links needs a usage count**

> **Designer, Trust and Safety:** One hand-run, count-only query at the review-by date, with a stated consequence (a surface with no links loses its door).
> **Data Scientist, Jordan, Engineering:** None in v1: the cohort is too small for a rate to mean anything and nothing depends on the number.
> **App Store & Platform Compliance:** None; any later count is an Analytics use and needs that purpose on the privacy label and policy first.
> **PM decision needed:** A measure or an explicit 'none needed now that native video is not of interest'.

## 6. Carried open items

- **R-4 timing: likely ahead of 1.2.0** (sharpened). The binary being cut is 1.3.0, not 1.2.0. PR-01 to PR-10 add no native module, permission string or Info.plist key and touch nothing in the privacy label; they touch App Review in two ways: any of PR-04, PR-08, PR-09 or PR-10 on main at the cut tag is dormant UI and needs a present-and-off line before Submit, and GA can never be an app_config flip. PR-03a, PR-01 and PR-07 start now with applies typed before Submit or after the verdict; PR-02 and PR-08 say 'After: the migration applied'; rows that ride the binary carry the zero-call flag-off proof; Links rows merged after the tag wait for the version bump; GA and PR-11 wait for a reviewed version. Still owed: the read of the App Store project's run order for shared files (G13), the PM's ruling on what 'off' means with a developer account allowlisted (G11), and the policy edit before any account that is not the developer's own is allowlisted. No row needs to wait for the cut except by that ordering.
- **Research debt R-a to R-e (spec §4)** (now blocking). R-a gates every clipboard affordance and criterion 14's chip clause, and becomes a three-part device step before PR-04: does a programmatic read prompt, does the system paste control avoid it, and does each host's Copy link write a URL-typed item. R-b and R-e gate criterion 2's preview half and the develop moment; the PM's probe (Restricted, 401 or 302, no title) is R-e's first datum, the private card is the reference Drive case, and R-2's fallback gets a written threshold the PM weighs before PR-04's rich-card work. R-c gates only the iCloud wording and PR-09's copy and needs a real link aged past 30 days. R-d touches nothing stored. If the rich card rarely fires on Drive, PR-04 and PR-08 still ship complete on the host card and the reader row is kept or cut on its device note.
- **Success measure** (sharpened). No number is needed to build. The brief gives the PM two options: none in v1, or one hand-run count-only query at the registry's review-by date that selects no address, title or label and is exempted by name in T-4 and criterion 6 (and, per the App Store lens, needs the Analytics purpose on the label first). If the return chip is kept, two address-free counts (offered, used) are the only way to learn whether it fires. Either way v1.3 and the project drop 'rung 0' and 'if owners use links', and the Later milestone reads 'only on a PM ruling', since native video is not of interest.
- **The return chip's clipboard contradiction (notes a)** (now blocking). Confirmed by eight lenses, and a follow-up walk shows the chip fires only for the owner who left from the record itself. Recommended: cut it from v1, make the sheet's Paste the system paste control, and let the chip ride with Share to Culprit. The buildable version, if the PM keeps it: no host and no address, fired when the record gains focus or the app returns to it, the tap opens the add sheet prefilled, nothing about the clipboard stored, iOS only. 'The record lacks' and 'once per address' are struck either way, criterion 14 is rewritten and assigned to PR-04, and nothing is built before the device check.
- **Dead, expired or moved links** (sharpened). The evidence points one way but it needs a one-line PM ruling (G10), because the mock the PM reviewed lists a broken-link state as taken for GA. Recommended wording for the spec: none in v1; a card never re-checks its address and never claims the clip works; the host's own page is the failure state; the only failure handled is the open call rejecting. The mock's 'Taken' lines are struck, the sheet help says deleting or moving the video breaks the link, an iCloud line appears only in general words if R-c is confirmed and never as a computed date, and the cached thumbnail's lifetime is stated.

## 7. The full critique

### Broken (7)

**BRK-1 · The return chip cannot know what the spec says it knows, and it almost never fires on the owner's real path** (high, gates the next step)
- *Where:* Spec §5.1 item 1, §3 step 2, criterion 14; frame 18; expo-clipboard Clipboard.d.ts; app/log.tsx:1070-1076; app/event/[id].tsx:456
- *Evidence:* The chip must show the host, fire only for an address 'the record lacks' and never return 'for that address', while hasUrlAsync returns only true or false and exists on iOS and macOS only; frame 18 draws the full Drive address before any tap. A walk of shipped navigation shows a cold open lands on Home and most logs return the owner to Home, so a chip tied to 'returns to the foreground on a record' fires only for the owner who left from the record itself. Any read without a tap raises the iOS paste alert, and this would be the app's first clipboard read.
- *Breaks on:* The owner copies a bank link at lunch, then opens yesterday's vomit record: the check is true, the chip offers it, and one tap saves an unseen address onto a health record. Second: log a cough from Home, upload, copy the Drive link, reopen Culprit; the app is on Home, no chip shows, and the owner walks History, row, door, Paste, Add.
- *Resolution:* The PM rules G1 with the tap counts in view. Recommended: the sheet's Paste becomes Apple's system paste control and the return chip is deferred to ride with Share to Culprit, so criterion 14 keeps the develop and the tick only. If the chip is kept it carries no host or address, fires when a record with the section gains focus or the app returns to it, opens the add sheet prefilled, stores nothing about the clipboard and is iOS only; 'the record lacks' and 'once per address' are struck either way.
- *Verification:* CONFIRMED by all eight verifiers from the spec, the mock source and the library typings; the path count is a self-verified static read of shipped code, not a device run. The paste alert and the system paste control's behaviour are platform knowledge, untested on a phone.
- *Lenses:* Sr. Product Designer, Motion & IA, Sr. Data Scientist, Pet Owner (Jordan), Pet Owner (Sam), Trust and Safety / Privacy, Dir. of Engineering, App Store & Platform Compliance

**BRK-2 · The add toast can promise a visit page the clip will not be on** (high, gates the next step)
- *Where:* Spec §2.3 (A) and the prompt, §3 step 5, criteria 11 and 12; frames 03 and 17; lib/visitWindow.ts; guards/visitReaders.test.ts
- *Evidence:* The toast fires on 'a booking in the next 14 days' with no pet named; the block lists logs 'since the last saved visit (or 90 days)' without saying whether 'since' tests the log's time or the day the link was added, and §2.3 and criterion 12 disagree on logs versus links. 'Last saved visit' is not tied to the shipped exam-only reader, a bare weekday is ambiguous 7 to 14 days out, 'once' has no testable meaning, and no variant exists for a food link, a visit today or a failed bound read.
- *Breaks on:* Last saved exam 1 Dec, a cough logged 28 Nov, the clip pasted 13 Dec, a visit booked Thu 17 Dec. Toast: 'It'll be on Thursday's visit'. A block windowed on the log's time omits it. Second: two cats, and the booking is the other cat's.
- *Resolution:* Spec v1.3 defines one exported function that both the block and the toast call: a link belongs when it was added, or its log occurred, on or after this pet's last in-clinic visit day (inclusive, read through readLatestVisitBefore), else within 90 days. The toast names a visit only when that function puts this link on this pet's next booking: weekday alone within 6 days, the date beyond, 'today's visit' on the day; a failed read gives the History form and the block draws the page's unanswered state. The History form shows on the first link on this phone only, a food link gets a plain confirmation, and PR-04 ships the History form only until PR-09 lands.
- *Verification:* CONFIRMED by all eight verifiers. VET-02 lowered to medium because the visit reader guard forces the exam filter to be argued in review; the false promise stands under any reading for a log older than 90 days or another pet's booking.
- *Lenses:* Sr. Product Designer, Motion & IA, Sr. Data Scientist, Veterinarian (Dr. Alex Chen), Pet Owner (Jordan), Pet Owner (Sam), Dir. of Engineering

**BRK-3 · D-L4's scrub has no mechanism that survives shipped sync, and a stale phone can put a removed address back** (high, gates the next step)
- *Where:* Spec §5 Remove, §7 event_links and its CHECK, criterion 10; lib/sync.ts:671-680, 842-857, 894-900; lib/syncQueue.ts:75, 650-653; migrations 108, 124, 125, 128
- *Evidence:* The CHECK only forbids a live row with no address, so a tombstone that still holds one, and a row going from deleted back to live, are both legal; sync upserts whole rows with no server stale-write guard for general tables. Every push fires the INSERT arm, so a guard written as 'no insert on a removed log' with no stored-row arm refuses a link's own tombstone once its log's tombstone has landed. Every shipped guard raises 23514 and three places in sync treat a 23514 on a linked child as explained by its parent, so no error code makes a refusal terminal. site_name also stays on a tombstoned row.
- *Breaks on:* Phone A removes a link and syncs. Phone B, holding an unpushed Rename, upserts the whole row with the address and no deleted_at: the CHECK passes and the address is back. With a guard added but no settle step, B keeps the address on screen and re-sends the refused row at every launch. Third: a link's tombstone arrives after its log's and is refused, so the address stays.
- *Resolution:* Spec v1.3 §7 names the mechanism by predicate, not by push order. PR-01: a trigger empties url, title, label and site_name whenever deleted_at is set; the CHECK becomes (deleted_at IS NULL) = (url IS NOT NULL); a removed-stays-removed guard and a 'no new live link on a removed log' guard both carry the stored-row arm of migrations 108 and 128, never judge a tombstone against its parent, and raise one constant sentence each. PR-02: a settle step in the shape of migration 125 makes a phone whose push meets either sentence adopt the server's row (emptied locally, thumbnail deleted, marked synced) before any re-arm, and a pull does the same over an unsent edit. Criterion 10 becomes a database test with named fixtures, the stale second phone included.
- *Verification:* CONFIRMED by three first-pass verifiers and the Engineering follow-up against shipped sync and migrations. The table is unbuilt, so this is what the spec permits, not a shipped bug. The follow-up corrected the critic: a refusal is classified terminal in the ordinary cycle and is re-armed only when the log lands mid-drain, is itself refused, or at launch.
- *Lenses:* Sr. Data Scientist, Trust and Safety / Privacy, Dir. of Engineering

**BRK-4 · The export row sits before GA and in the ship bar, the spec says after GA, and the function it edits does not exist** (high, gates the next step)
- *Where:* Spec §7 Export; Linear run order PR-05, PR-06 and ship bar; docs/nyx-data-export-requirements.md §6 and line 205; supabase/functions
- *Evidence:* The run order puts PR-05 in PR-06's After list and the ship bar, while §7 calls export 'a follow-up row, after GA'. No export function exists in the checkout, and the export spec requires a new owner-data table to get its inventory row in the PR that creates it. PR-05 also bundles an unrelated deletion check.
- *Breaks on:* Dispatch launches PR-05 beside PR-02 to PR-04: the session finds nothing to extend, so it stalls or builds a second export path, and GA is held by a row from another project.
- *Resolution:* Split PR-05 at dispatch. The deletion assertions (pet and account deletion leave no event_links row and no food link value) move into PR-01's and PR-07's done-when. 'Links in the export' leaves this project's ship bar and becomes a row blocked by the export project's Everything milestone; PR-01 and PR-07 add their inventory rows to the export spec (a doc edit the PM confirms), a scrubbed row exports with deleted_at and an empty address, and Everything's identifier list gains clip addresses. The lenses split on which way to reconcile §7 (see conflicts).
- *Verification:* CONFIRMED by all verifiers. ASC-11's survival counterexample was weak (the cascades already cover deletion), so it was lowered to a stale-sentence fix.
- *Lenses:* Sr. Data Scientist, Dir. of Engineering, Trust and Safety / Privacy, App Store & Platform Compliance, Sr. Product Designer, Pet Owner (Jordan), Pet Owner (Sam)

**BRK-5 · The tick names a haptic that does not exist** (medium, gates the next step)
- *Where:* Spec §3 step 5, §5.1 item 3; frame 20 caption ('light haptic on Add'); lib/haptics.ts; lib/haptics.test.ts
- *Evidence:* lib/haptics.ts has no light impact on a save: a routine commit is the system success pattern, a symptom commit is one soft impact, and the light impact means opening a menu. The export list is pinned by a test, and the spec does not say whether the tick fires on the food link or an offline add.
- *Breaks on:* A builder on a meal record reads 'the haptic on a confirmed save' and calls the success pattern; the same section then plays a success double tap when the owner attaches a clip of a cat vomiting under a 'Worth a call' read.
- *Resolution:* Spec v1.3 §5.1 item 3 names one new verb in lib/haptics.ts: a single soft impact, the same on every record type and the food link, fired when the row is written locally (offline included), never the success pattern, nothing on Remove, Rename or Replace. PR-04 adds it to the pinned list and PR-08 reuses it.
- *Verification:* CONFIRMED by three verifiers against lib/haptics.ts. The ruled-in tick stands; only its verb is undefined.
- *Lenses:* Motion & IA, Sr. Product Designer, Dir. of Engineering

**BRK-6 · The only net before the scrub is a 5 second toast that screen-reader and switch users cannot reach, and Undo after a fast sync meets the house guard** (high, gates the next step)
- *Where:* Spec §5 Remove and Hold, criterion 4, §7; store/snackbarStore.ts:41; components/ui/Snackbar.tsx; lib/sync.ts queue reads; frames 14 and 16
- *Evidence:* The shipped snackbar has one 5000 ms dwell, no pause, no assistive-technology branch and never moves focus to Undo, and React Native cannot detect Switch Control at all. No shipped queue holds a row for an Undo window: every drain sends a soft delete on the next cycle, so with a removed-stays-removed guard an Undo after the tombstone landed is refused. Nothing says where focus goes when the card the menu opened from has unmounted.
- *Breaks on:* A cough log with two cards. A VoiceOver owner removes the wrong one; the announcement takes about 3 seconds, Undo is the last element of a root overlay, and the 5 seconds end first. After the push the address is gone for good. Second: Remove online, the tombstone pushes inside the dwell, the owner taps Undo, the server refuses the revival and the restored link disappears.
- *Resolution:* Spec v1.3 §5: the removed card's slot keeps a plain in-place 'Link removed' row with Undo until the owner leaves the record or backgrounds the app; the toast still says where the video is. Engineering's team call for the mechanism: the tombstone pushes at once with its address fields already empty, the phone holds the values in memory, and Undo writes a new row with the original created_at, so the guard stays absolute and an app kill leaves the server clean. Focus lands on Undo after Remove, on the restored card after Undo and on the add row after the lapse; new criterion: with VoiceOver on, Undo is still reachable 30 seconds after Remove while the record is open.
- *Verification:* Self-verified follow-ups against the snackbar store, the component and the queue reads; not run on a device. The Designer follow-up asked for a held push without having read sync; Engineering found that needs a new queue rule and a launch sweep, so the two differ on mechanism only (see conflicts).
- *Lenses:* Sr. Product Designer, Dir. of Engineering

**BRK-7 · History's link mark has three homes, two owning rows and a bare number in a different unit from the filter** (high, gates the next step)
- *Where:* Spec §5 History bullet, §2.3 (B), criterion 12; frames 04, 06, 07; components/dayRow/SpineNodeRow.tsx:92, 238, 323; PR-04 and PR-10 build notes
- *Evidence:* Spec §5 puts 'a link glyph and a count beside the photo count' on the day row, but the shipped day header has no photo count and the render draws the mark on the log's own row as a bare '1' before the time. PR-04's note and PR-10's scope both claim the mark. The row numeral counts links on a log while the filter's number counts logs, with no noun on either; the shipped photo mark is a glyph with no numeral.
- *Breaks on:* A cough with two links and a vomit with one: the sheet says 2, the rows say 2 and 1, which sum to 3. Built per §5, a day header reads '2 logged · 1 cough · [link] 1' and the owner cannot tell which log holds the clip.
- *Resolution:* Spec v1.3 §5: the mark is a yes or no fact of the log's own row, drawn and spoken as the photo glyph is, with no numeral; the day header changes only under the filter, in the shipped filtered grammar. The filter counts logs with at least one live link, which is criterion 12's 'true count'. PR-10 owns the mark and it is struck from PR-04's note; the build is told the mock's row geometry and its 'Breakfast' and 'Dinner' titles are not the contract.
- *Verification:* Self-verified follow-up against the spec, the mock source and the shipped row component; the first-pass unit mismatch (MOT-16) was PLAUSIBLE and is now reproduced from frame 04.
- *Lenses:* Sr. Data Scientist, Motion & IA

### Works but confusing (6)

**WBC-1 · Rename, Copy and Remove live only behind a hold that nothing hints at, and hold means two things** (medium, gates the next step)
- *Where:* Spec §5 Hold, §2.3 (A) 'hold opens the log', criterion 4; frames 03, 05, 14; app/event/[id].tsx
- *Evidence:* On the card hold opens a menu; on the visit row hold opens the log; no frame shows that a menu exists and the spec names no accessibility actions. The shipped event screen has no long press at all, and panel 1 narrated the hold, so discovery was never tested.
- *Breaks on:* The owner pastes the wrong link, taps the card (it leaves for Drive), then taps Edit (it edits the log, not the link). Remove is never found and the wrong clip sits in the visit list.
- *Resolution:* Spec v1.3 §5: the card exposes Open, Rename, Copy link and Remove as accessibility actions, and criterion 4 adds 'reachable with VoiceOver'. Hold means the menu everywhere; on the visit row the menu carries 'Open the log'. A visible second door (a 44pt overflow mark or the screen's Edit) is drawn in the build-ready round before PR-04 builds it; D-L5 is untouched.
- *Verification:* CONFIRMED (DES-13, MOT-12, JOR-08), PLAUSIBLE (SAM-10: the harm is a prediction and its cited rule was wrong). The route exists under VoiceOver but is undiscoverable.
- *Lenses:* Sr. Product Designer, Motion & IA, Pet Owner (Jordan), Pet Owner (Sam)

**WBC-2 · The app says 'video' about things it never read** (medium, gates the next step)
- *Where:* Spec §4 host table and kind, §5 Hold, Remove and History, §2.3 (B), §7 AI export line, criterion 12; frames 06, 11, 14, 16
- *Evidence:* The host table names any Drive, Dropbox, iCloud or OneDrive address a 'video', though a private Drive PDF answers with the same sign-in wall; remove strings say 'The video stays in {host}'; the export's AI line says 'a video link'; and 'With a video link' counts every log with any live link.
- *Breaks on:* A Drive link to a lab PDF on an Other log: the card reads 'Google Drive video', the toast says 'The video is still in Drive', and History says 'With a video link · 1'.
- *Resolution:* Spec v1.3: the door and sheet keep 'video link'. A storage host alone never sets kind to video; such cards read '{Host} link' and 'The file stays in {host}' unless the preview proves a video, and kind is never used to count. The filter matches any live link on a live log and counts logs (the row mark is in BRK-7). The label 'With a video link' stays as ruled under D-L6; changing it is a brief for the PM, not a build-time copy pass.
- *Verification:* CONFIRMED (DES-06, DAT-05, ENG-13). One DES-06 sub-claim was wrong: a filter on kind video would keep private Drive links.
- *Lenses:* Sr. Product Designer, Motion & IA, Sr. Data Scientist, Dir. of Engineering

**WBC-3 · Strings that fail on a second host, a second surface or the shipped Remove composer** (low)
- *Where:* Spec §3, §5 Hold, Rename, event Remove, Limits; frames 13 to 16; mock narration; lib/completionCard.ts
- *Evidence:* The invalid line names only Drive, the Rename help reads wrong for YouTube, the event Remove fragment does not fit the shipped composer (next to a photo that really is deleted), the 10-link cap 'says so' with no string or frame, and 'Added.' names nothing. The mock's narration 'a ten second clip shows the vet everything' is a claim about what the vet gets, and 'The video is still in {host}' is wrong for a food's product page.
- *Resolution:* Spec v1.3 adds one string table with variants by surface (log or food) and host class: a host-neutral invalid line, Rename help per host class with Save off while empty, the cap line, a plain 'Link removed' for a food, and the event Remove as a link count passed into the shared composer with its own sentence and a hedge when the count could not be read. The table states that the mock's narration never becomes app copy; every string takes the nyx-voice pass in PR-04 and PR-08.
- *Verification:* CONFIRMED. Two sub-claims (the food hold line and the empty Rename's Save) are inferences, not written text.
- *Lenses:* Sr. Product Designer, Veterinarian (Dr. Alex Chen)

**WBC-4 · An empty 'Videos and links' row sits above Notes on every meal** (low)
- *Where:* Spec §2.1; frame 08
- *Evidence:* Nine meals a day means nine records each with a dashed door between Intake and Notes, where panel 2's owners looked for a photo of the bowl. It is one quiet row on the record screen only.
- *Resolution:* Spec v1.3 §2.1 states the meal placement as deliberate with its one-row cost, and §9.4 records the bowl photo wish (P5-F2) as its own filed item so this row is not read as its answer. D-L1 stands.
- *Verification:* PLAUSIBLE: a judgement about weight with no new evidence against meals; kept only for the unfiled P5-F2.
- *Lenses:* Pet Owner (Sam)

**WBC-5 · With no visit booked, the way back is a filter name said once** (low)
- *Where:* Spec §2.3 (B); frames 06, 07, 17
- *Evidence:* The no-booking toast is the only place the filter is named, and frame 07 draws a 'Last 30 days' pill though History's default is All time. The spec says nothing about a filtered list emptied by a narrowed window.
- *Resolution:* Spec v1.3 §2.3 (B): a window that excludes every linked log uses History's existing empty-window pattern and its count names the window; frame 07's pill is noted as a non-default sample. The GA device pass asks for one unaided find with no booking.
- *Verification:* PLAUSIBLE, lowered to low: an edge that needs a hand-narrowed window; the row glyph is a standing cue.
- *Lenses:* Pet Owner (Sam)

**WBC-6 · The once-only add prompt can be cut off by the focus move, so a screen-reader owner may never hear it** (medium)
- *Where:* Spec §2.3 the prompt (D-L3), §3 step 5, criterion 11; components/event/useReadLandingAnnouncement.ts:57-61
- *Evidence:* The sheet closes, the card lands and the toast shows in one beat, and the repo's own note records that an utterance posted while focus moves may be cut off. The prompt is barred from returning, and the spec gives no focus target after Add.
- *Breaks on:* A VoiceOver owner double-taps Add link; focus moves to the record and interrupts 'Added. It'll be on Thursday's visit' after the first word. On Thursday the owner does not know the visit block exists.
- *Resolution:* Spec v1.3 §3 step 5: after Add, focus lands on the new card and the prompt is spoken after focus settles, queued and never interrupting. Criterion 11 gains 'and is spoken in full with VoiceOver on', checked on a device in PR-04's QA script; if the queue still drops it, the line stays readable under the new card until the owner leaves the record.
- *Verification:* Self-verified follow-up against the spec and the repo's announcement note; the cut-off itself is a device question.
- *Lenses:* Sr. Product Designer

### Design gaps (26)

**GAP-1 · The private host card is the PM's real case, but every wait, the lead flow and the detector are built for the rich card** (high, gates the next step)
- *Where:* Spec §4 (private detection, R-b, R-e, preview status), §3 step 4, §5, criteria 2 and 14; frames 02, 03, 10, 11, 19; real-link-probe.md
- *Evidence:* The PM's own Drive link is Restricted: it answered 401 with no redirect on one user agent and 302 on another, with no title (n = 1). §4 detects private only as a redirect, so a reader built to it could store status none or put 'Sign in' as the card title on a clinical row. The skeleton and the 0 ms card reserve a thumbnail block the private card never fills, no frame draws the sheet with a private result, and status 'none' has no written or drawn card.
- *Breaks on:* Paste the PM's link: the sheet holds a picture-shaped skeleton, then drops to a compact grey row and Add link jumps up under the thumb. Read alone on a first paste, that looks like a failed preview.
- *Resolution:* Spec v1.3: the host card is the base shape of every wait, in the sheet and on the record; the thumbnail is added only once a preview is in hand and never moves Add link; a wait over about 1 s shows the tick, not a skeleton. Private means a 401, a 403, a final address on a known sign-in host or a sign-in shell, with both probe answers as fixtures, a fixed named user agent and a fixture proving a sign-in page never titles a card. Status none gets a named card, criterion 2 leads with the private card, and R-2's fallback gets a written threshold the PM weighs before PR-04's rich-card work.
- *Verification:* CONFIRMED by six verifiers against the probe file and mock CSS. A private link answers fast, so the skeleton does not hold for 5 s; JOR-04 lowered to medium because the private state exists and panel 1 read it right.
- *Lenses:* Sr. Product Designer, Motion & IA, Sr. Data Scientist, Pet Owner (Jordan), Pet Owner (Sam), Dir. of Engineering, App Store & Platform Compliance

**GAP-2 · The card that develops has the wrong trigger and no rule for late, failed, offline or second-phone previews** (medium, gates the next step)
- *Where:* Spec §3 steps 4 and 5, §5.1 item 2, criterion 14; frames 02 and 19; components/motion/arrivalMotion.ts; design principles §9
- *Evidence:* §3 fills the preview in the sheet before Add, then §5.1 lands the card as the host card and fades the preview up, so the fade can replay something already known. Pending has no exit rule for a timeout, an app kill or leaving the screen. 'No fade under Reduce Motion' contradicts the house rule, no duration is set, and nothing says what VoiceOver hears when the card's name changes; the moment was ruled in from stills.
- *Breaks on:* On wifi the owner sees the titled preview in the sheet, taps Add, and the record shows a nameless host card for 300 ms before 'developing' into the title she just read. A second phone opening the cough a week later sees the card develop though nobody added anything.
- *Resolution:* Spec v1.3 §5.1 item 2: the develop plays only when a card on screen moves from pending to ok in the session that added the link; a preview already in hand, a later open, a second phone, an Undo restore and a food Replace all land settled. A state table covers pending (the compact row with the tick only while a request is in flight) and timeout or kill (resolves to none, still). It is the Arrive gesture, 500 ms or less from shared constants, a crossfade under Reduce Motion, focus never moved; the spec states what is spoken when the name changes (the two Designer reads differ: one polite announcement queued after the add prompt, or silence), logged as a team call.
- *Verification:* CONFIRMED. MOT-01 corrected to design_gap, medium: 'usually did not happen' has no evidence, and Add never waits, so the pending case is real. The 600 ms figure is a caption on a still.
- *Lenses:* Motion & IA, Sr. Product Designer

**GAP-3 · One bottom slot, four tenants: an Add toast can evict a live Undo, and the D-L3 toast can be cut off** (medium, gates the next step)
- *Where:* Spec §2.3 prompt, §5 Remove, §5.1; frames 03, 16, 18; store/snackbarStore.ts; components/ui/Snackbar.tsx:123
- *Evidence:* The add toast, the remove toast, the return chip and the completion card share the bottom of the event screen. The shipped snackbar holds one message, a second show replaces the first, and the message is capped at two lines for 5 s. The D-L3 string is already two lines at 390pt and is the only carrier of that ruling; nothing says a toast or chip may not cover a read or a safety band.
- *Breaks on:* The owner removes the wrong clip, then within 5 s pastes the right one. 'Added…' replaces the Undo toast, and D-L4 scrubs the address for good.
- *Resolution:* Spec v1.3 §5: Undo no longer depends on the toast (BRK-6's in-place row); an add confirmation never replaces a live toast with an action; the chip, if kept, hides while any toast or completion card is up; neither toast nor chip covers the read, a band or the vet line. Both D-L3 strings must fit two lines at the largest text size and 320pt, or the spec names another carrier. PR-04 uses the shipped snackbar on its daylight ground and tests remove then add within 5 s.
- *Verification:* CONFIRMED against the snackbar store and component. The dark toast ground in the mock is a mock artifact.
- *Lenses:* Sr. Product Designer, Motion & IA, Veterinarian (Dr. Alex Chen)

**GAP-4 · The sheet's Paste control is undrawn, its hide rule needs a clipboard read, and it has no Android form** (medium, gates the next step)
- *Where:* Spec §3 step 2, §4 R-a; frame 02 and its caption; PR-03 build note; expo-clipboard Clipboard.d.ts:143
- *Evidence:* §3 hides the chip 'once the field holds the clipboard's address' and the mock caption shows it 'only while the clipboard holds a link the field does not'; both need a read, and no frame draws the chip. hasUrlAsync is true only for a URL-typed pasteboard item, so if Drive's Copy link writes plain text the chip never shows, and R-a sits on a unit-test row with no phone. The library already exports Apple's system paste control, which R-a does not name as a route.
- *Breaks on:* The owner taps Copy link in Drive and Drive writes plain text only: hasUrlAsync is false, no chip appears for the PM's own job, and both moments are dead code.
- *Resolution:* Spec v1.3 §3 step 2: the sheet's Paste is the system paste control where the device check passes it, shown on hasUrlAsync alone and hidden once used in this sheet; no comparison with the field; iOS only, with the field's own Paste as the Android path. R-a leaves PR-03 and becomes a named device step before PR-04: per host's Copy link, whether the check is true, whether a programmatic read prompts, whether the paste control avoids it and how it renders on the sheet's ground. If Drive's copy is string-only, the control is cut and the field's Paste menu is the path; the control gets a seat in the build-ready round.
- *Verification:* ASC-2 CONFIRMED (corrected to design_gap). ASC-3 PLAUSIBLE on host behaviour, CONFIRMED on the misplaced device question. The paste control's no-prompt behaviour is Apple's documentation, unseen on a device here.
- *Lenses:* App Store & Platform Compliance, Dir. of Engineering, Pet Owner (Jordan)

**GAP-5 · Nothing tells an owner whose clip is in the camera roll how to get a link, and the empty-clipboard sheet is undrawn** (high, gates the next step)
- *Where:* Spec §3 steps 1 to 3, §4 R-c, §9.3, §9.4 (P5-F3); frames 02 and 13
- *Evidence:* The sheet lists hosts and no steps; the only how-to is the error line 'Copy the link from Drive's Share menu'. No frame or state covers the sheet with nothing on the clipboard, which is the first-timer's first visit. §9.4 files 'pick from Photos' (9 of 10) as evidence for native video, which the PM has said is not of interest.
- *Breaks on:* The owner films a refusal in Camera, has no Drive app, opens the sheet with nothing to paste, types 'breakfast video' and is told to use Drive's Share menu. The refusal stays on the record with no clip. The tap count and what Photos' Copy puts on the clipboard are device behaviour, not verified.
- *Resolution:* Spec v1.3 §3 adds a short 'How to get a link' disclosure with the routes the device step verifies (Drive: upload, Share, Copy link; Photos: Copy iCloud Link only if R-c allows), names the empty-clipboard sheet as a state (no Paste control, the how-to leads, no error), and makes the invalid line host-neutral. §9.4 restates P5-F3 as answered by words in v1. This holds PR-04's copy only, and the state is drawn in the build-ready round.
- *Verification:* CONFIRMED for the spec gap. The finding does not argue for native video, so D-L2 is not reopened.
- *Lenses:* Pet Owner (Jordan), Pet Owner (Sam)

**GAP-7 · The section has no exact seat on a real record and no rule for up to ten cards or three stacked dashed offers** (high, gates the next step)
- *Where:* Spec §2.1, §3 Limits; frames 01, 03, 11, 19; app/event/[id].tsx:1071-1300, 1366
- *Evidence:* On a shipped vomit record the read is followed by the intake question and the 'I've called · Not yet' answers; 'under the read and above Notes' does not say which side of them the section sits, and no frame draws a record with a read. A rich card is about 200pt, so ten of them put roughly 2,000pt between the read and Notes. A photoless, photo-capable symptom already has a dashed 'Add photo' tile and a dashed unread frame, and would gain a third dashed row.
- *Breaks on:* A call-tier vomit with a photo and three clips: if the section sits directly under the read, about 550pt of cards separate 'Worth a call' from the one control that answers it.
- *Resolution:* Spec v1.3 §2.1 pins the seat by component: on a symptom, after the read and everything attached to it, directly above Notes; on a meal, after Intake and its lines, directly above Notes. One compaction rule (only the newest link full size, older ones compact rows, or 'Show all N' past three) is drawn before build, and the dashed link door is never stacked directly against the dashed photo tile and unread frame on a photoless symptom. PR-04 fixtures: 0, 1, 3 and 10 links on a call-tier vomit with photo and both answer rows, and a photoless vomit, at 390pt and largest text.
- *Verification:* CONFIRMED against the shipped screen. The intake question and call answers are dark behind their own flags today, so the pushed-down answer bites only when those lift.
- *Lenses:* Sr. Product Designer, Motion & IA

**GAP-8 · 'To show the vet' has no defined seat on the shipped faces, no cap, no named window and an undefined row unit** (high, gates the next step)
- *Where:* Spec §2.3 (A), §0.3 (P5-F11), criterion 12; frame 05; components/vetvisits/BookedFace.tsx:104-195; TodayFace.tsx
- *Evidence:* The spec says 'under Worth raising', but the shipped Booked face has no such heading (its section is 'To raise', and a test asserts 'Worth raising' is absent), and every row pushes Send the vet report down. §2.3 says 'every log' and criterion 12 says 'every live link', so a log with two clips has no defined row count. The block names no window, silently stops at 90 days, has no cap while Worth raising caps at four, vanishes when the visit is saved in the room, and has no rule for a failed bound read.
- *Breaks on:* A cat on a 12-week trial with no saved visit and 14 clips: about 770pt of rows between To raise and Notes. A dog with collapse clips on 2 Aug and 28 Nov and a first cardiology visit on 17 Dec: the block shows one clip and gives no hint the August one exists.
- *Resolution:* Spec v1.3 §2.3 (A): the seat is named by component on each face (Booked: after the whole To raise list, before Notes; Today: after the To raise questions; Visited: stays through the visit's local day). One quiet line names the window, and when older live links exist a last row opens History's filter with no count. The row unit and cap are a lens conflict ruled from frames on a true Booked face with 0, 1, 4 and 14 clips before PR-09 builds; PR-09 carries a pre-registered rule that a review walk concluding 'Send the vet report carries the clips' returns the block's place to the PM.
- *Verification:* CONFIRMED (MOT-10, DAT-04, VET-06, VET-08); VET-09 PLAUSIBLE, lowered to low because the block is not directly above the Send button on the shipped face. A cap changes criterion 12, which must be rewritten with it.
- *Lenses:* Motion & IA, Sr. Data Scientist, Veterinarian (Dr. Alex Chen), Dir. of Engineering

**GAP-9 · The visit row drops the clinical fact and cannot tell same-day clips apart** (high, gates the next step)
- *Where:* Spec §2.3 (A) row format, §2.2, criterion 12; frame 05; mock source lines 234 and 262; lib/food.ts:65; app/event/[id].tsx:1109
- *Evidence:* The row is type and day, then the label, with the note only when there is no label: no time, and on a meal no intake word, so an owner's caption is the only description of a recorded refusal. Shipped code has no meal slot name, a private clip has no file name, and 'file name' is undefined for a public page whose stored title is a sentence. Frame 05 skips the note step the spec requires and quotes a note the record does not hold.
- *Breaks on:* A CKD cat with three linked dinners captioned 'being fussy again', 'dinner lol' and 'Walked off the bowl', all recorded Refused: the block shows three casual rows and nowhere the word Refused. Nine same-pâté meals on Friday with private clips on the 7 am and 6 pm ones give two identical rows.
- *Resolution:* Spec v1.3 §2.3 (A) and criterion 12: line 1 is History's name for the log, its day and its time; a meal row carries its recorded intake word read from the event, never a preference word, with the row-copy guard extended to this block. Line 2 is the owner's label, else the note's first characters verbatim and quoted, else a title only when it passes a file-name test, else the host table's name and the host; a fetched page title never appears there (GAP-24). 'Added {day}' shows when it differs from the log's day, and PR-09 tests two same-day, same-food, unlabelled private clips as distinguishable rows.
- *Verification:* CONFIRMED by five verifiers and the Vet follow-up; VET-05 raised to gating for PR-09 because the row format sits on an intake-invariant surface. The intake word comes from the event, so T-4 is untouched.
- *Lenses:* Veterinarian (Dr. Alex Chen), Pet Owner (Jordan), Pet Owner (Sam), Sr. Data Scientist

**GAP-10 · The card states are not one family: the host can be spoofed, T-5's address is missing, the private card draws a play mark and no state has a spoken name** (medium, gates the next step)
- *Where:* Spec T-5, §4 host table, §5 Card and Tap, criteria 2 and 9; frames 03, 09, 11, 12, 19
- *Evidence:* T-5 says the full address is always shown; the rich card shows only 'Google Drive', which §4 takes from og:site_name, text a stranger wrote. The private card leads with a play triangle though §5 removed the play glyph, the 0 ms card carries no day added, titles are not stripped of bidi, zero-width or newline characters, and 'Opens in Drive' is printed whether or not Drive is installed. The spec has no word on what a card speaks, on a screen where 'link' already means an in-app row.
- *Breaks on:* A blog on petwellnesstips.example sets og:title to 'Vomiting in cats is normal' and og:site_name to 'Cornell Feline Health Center': both lines on the card are the stranger's, and the owner has no true host to check.
- *Resolution:* Spec v1.3 §5 adds one anatomy table for four states (rich, private, pending or offline, no preview) with the same slots in the same order: name, host mark, the host parsed from the stored address in ASCII form, where it opens, and the day added on its own line from the first frame. og:site_name is never displayed for a host outside the table; T-5 is reworded so the parsed host is on every card and the full address sits in the hold sheet's header and in the add sheet before Add. No state draws a play mark, stored titles are stripped and collapsed before the 200 cap, 'opens in {host}' is a fixed label, and each state gets one spoken string (one element, role link, visible strings in visible order, dates in full, the address never spoken) pinned by test.
- *Verification:* CONFIRMED (DES-03, ENG-14, SAM-08) and by the Vet and Designer follow-ups. MOT-14 is a MOCK_ARTIFACT kept because the PM's real clip lands on that card and the spec must close it. The host mark choice moved to PMD-8.
- *Lenses:* Sr. Product Designer, Dir. of Engineering, Motion & IA, Pet Owner (Sam), Trust and Safety / Privacy, Veterinarian (Dr. Alex Chen)

**GAP-11 · Address rules are undefined: userinfo, look-alike hosts, aliases, duplicates and plain http** (medium, gates the next step)
- *Where:* Spec §3 step 3 and Limits, §4 host table and oEmbed, criteria 2 and 7; app.json infoPlist
- *Evidence:* §3 accepts anything that parses as http or https with a host, and the host table never says how a host matches, so a substring match would put Drive's mark on drive.google.com.evil.example. The table lists services, not the short domains apps actually copy (youtu.be, photos.app.goo.gl, share.icloud.com). Nothing says whether the same address may be added twice, and http is accepted though iOS blocks cleartext loads.
- *Breaks on:* A phishing text gives https://drive.google.com.clip-share.example/v: with a loose match the card shows the Drive mark and 'opens in Drive'. A YouTube clip copied from the app as youtu.be gets the generic web page card.
- *Resolution:* Spec v1.3 §3 and §4: an address with userinfo is refused at the field and by the CHECK (a pattern that allows ? and # after the host, any scheme case, length 2,048), on event_links and the food columns alike; the client lowercases scheme and host. A host-table entry matches only an exact hostname or a suffix on a dot boundary, the table is keyed by domain with aliases, and oEmbed is called only on such a match. Duplicates: exact match on the stored string after trimming, 'Already on this log'. An http address saves and opens but always gets the host card, no transport security key is added, and criterion 2 reads 'a public https link'.
- *Verification:* CONFIRMED (TNS-05, ASC-6). The harm needs a careless match at build, so this is a missing rule, not a present bug. The lens's sample pattern was wrong and is corrected here.
- *Lenses:* Trust and Safety / Privacy, App Store & Platform Compliance, Dir. of Engineering

**GAP-12 · The preview reader has no host, size, type or redirect rule, and the thumbnail is an uncounted second request** (medium, gates the next step)
- *Where:* Spec §4 first paragraph, §6, criterion 3; T-3; node_modules/expo (fetch, Info.plist template)
- *Evidence:* §4's contract is one sentence. React Native's built-in fetch buffers the whole body and cannot stop at 512 KB; the expo package's streaming fetch can, and supports manual redirects, but no file uses it yet. og:image is an address a stranger's page chooses, Expo's template allows local networking, and the 'app's normal user agent' tells every linked host the request came from a pet health app.
- *Breaks on:* The owner pastes a direct Dropbox .mov address: the built-in fetch downloads until the 5 s abort on cellular. A pasted http://192.168.1.1/ link may raise the iOS local network alert from a pet app (plausible, not run on a device).
- *Resolution:* Spec v1.3 §4 names the reader: the expo package's streaming fetch with an abort at 5 s and 512 KB, no credentials, manual redirects so a hop to a known sign-in host reads as private without contacting it (at most 3 hops, https only), and a fixed generic recorded user agent. It never fetches an IP-literal, localhost, .local or single-label host, parses only HTML, and never puts an address in a log line or error string. The thumbnail request follows the same host rule with a 1 MB cap, an image type check and no cookies, and §6 and the policy line count it; the fixture list covers each rule.
- *Verification:* TNS-04 PLAUSIBLE (the 300 MB figure was overstated: the 5 s timeout bounds it), ENG-09 CONFIRMED with one correction (expo's fetch supports manual redirects). The local network alert is platform knowledge, not run.
- *Lenses:* Trust and Safety / Privacy, Dir. of Engineering, App Store & Platform Compliance

**GAP-13 · 'Read once' is three reads, preview fields are shared last-write-wins columns, and the offline banner promises a preview that may never come** (medium, gates the next step)
- *Where:* Spec T-3, §4 ('once, at add time'; 'a second phone reads its own preview'), §5 offline card, criterion 5; frame 12
- *Evidence:* §4 has a read at add, a later read when an offline add comes online, and a read on each further phone, while T-3 says once. title, site_name, kind and preview_status sync, so two phones can overwrite each other and a page's author can change a stored title with no owner act. The offline line says 'The preview shows when you're back online', which is false for a private link.
- *Breaks on:* Phone A adds offline (pending) and syncs. Phone B reads the page and writes ok plus a title. A comes online, meets the sign-in wall and writes private with no title: the stored title is erased or kept by arrival order. The flip between phones is reasoned from the design, not shown.
- *Resolution:* Spec v1.3 §4: only the adding phone writes preview fields, once, to take pending to a terminal status; a title is never replaced by a later read; a read that changes nothing writes nothing; a row still pending after a stated age may be resolved by any phone with a write that applies only while pending. The offline line reads 'Saved. It'll sync when you're back online.' and leaves when the row syncs. T-3 and criterion 5 are reworded to match the PM's ruling on a second phone's own fetch (G12).
- *Verification:* CONFIRMED by six verifiers from the spec text. TNS-07 was lowered to non-gating on harm, but the column semantics must be written before PR-01, PR-02 and PR-03, so the merged item gates.
- *Lenses:* Sr. Data Scientist, Dir. of Engineering, Trust and Safety / Privacy, Sr. Product Designer, Veterinarian (Dr. Alex Chen), App Store & Platform Compliance

**GAP-14 · The thumbnail file survives sign-out, and a phone that pulls a removal keeps its local copy** (medium, gates the next step)
- *Where:* Spec §4 ('the app's cache'), §7 thumb_local_uri; lib/session.ts wipeLocalSession; lib/transientFiles.ts; lib/hydration.ts LOCAL_WIPE_TABLES
- *Evidence:* The sign-out file wipe is driven by known local_uri columns plus named folders; a new column in an unnamed cache location is reached by neither. A build test already forces a new local table into the row wipe, so only the file wipe can be forgotten. thumb_local_uri is local only, so no sync path reaches a second phone's file after a removal.
- *Breaks on:* A shared family iPad: account A adds a public clip of a seizure and signs out, B signs in, and the frame is still in the cache folder.
- *Resolution:* PR-03's note: thumbnails go in one named cache folder cleared wholesale in wipeLocalSession with a session test, and on link removal (a pulled tombstone included); the card draws only from that local file and never hands a remote image address to an image component; event_links joins the wipe list ahead of events. A missing file triggers at most one re-read, under whichever second-phone rule the PM picks in G12. rls-privacy-reviewer reads PR-03.
- *Verification:* CONFIRMED against the wipe code. Severity stays medium: a thumbnail exists only for a page that answers an anonymous request.
- *Lenses:* Trust and Safety / Privacy

**GAP-15 · The food screen is a modal edit form with a Save button; the food link has no write model, no safety net and no owner for the three moments** (high, gates the next step)
- *Where:* Spec §2.2, §5.1, §7 Food library, criteria 6 and 13; frame 09; app/_layout.tsx:496; app/food/[id].tsx; lib/sync.ts:1005-1045; store/snackbarStore.ts header
- *Evidence:* The shipped food screen is a modal form of text inputs with Save; frame 09 draws a pushed read-only page. An add sheet there is a modal over a modal, and the root snackbar draws behind a modal on iOS. Food rows are written by direct online updates with no offline queue, Remove and Replace empty or overwrite the columns in place with no confirm and no Undo, the rich card repeats the hero photo and product name, and nothing says what happens when two foods that each hold a link are merged.
- *Breaks on:* The owner taps Replace on the feeding guide link, pastes the wrong address and taps Add: the old address is on neither the phone, the server nor the clipboard. Second: a dog on a hydrolysed-protein trial, a linked retailer page titled 'Hypoallergenic Chicken Bites, vet approved' shown in bold over a food whose record says chicken.
- *Resolution:* Spec v1.3 §2.2 names the host as shipped and one write model (the lenses differ, see conflicts; the round draws the options). Either way: the link saves online only with one plain line when it cannot; Remove and Replace each have exactly one net that can be reached over the modal; all five columns change in one write; link_added_at resets on Replace; the food link is a compact row with no thumbnail and follows the third-party text rule; its toast is a plain confirmation; the tick fires, the develop follows the same status trigger, the chip does not show. A future food merge keeps the surviving food's link, noted on the dedup issue; PR-08 waits for v1.3 and PR-07 does not.
- *Verification:* CONFIRMED (DES-10, TNS-09, DAT-13, JOR-09, DES-11) and by the Designer and Vet follow-ups. ENG-08 PLAUSIBLE: its second-phone cache counterexample was refuted, so lib/sync.ts is not a PR-08 hotspot.
- *Lenses:* Sr. Product Designer, Trust and Safety / Privacy, Dir. of Engineering, Sr. Data Scientist, Pet Owner (Jordan), Veterinarian (Dr. Alex Chen)

**GAP-16 · 'No path writes with the flag off' collides with removal, scrub, wipe, opting out, Home and the export** (medium, gates the next step)
- *Where:* Spec T-7, criterion 8; docs/nyx-beta-features-requirements.md D3, D4, D7; PR-04 done-when; PR-05 note; lib/dayNodes.ts
- *Evidence:* The beta opt-in is per phone, so a phone with it off will hold rows another phone wrote. Read literally, criterion 8 stops that phone from pushing a queued tombstone, and an owner who opts out is left with addresses on the server and no screen to remove them. Criterion 8 is silent on the clipboard check, the preview request, the thumbnail cache, the History mark, Home's shared rows and the export's links file.
- *Breaks on:* Phone A has links on, phone B does not. On B the owner removes a log with two links: B may not write the table, so nothing tombstones them. Second: a flag-off account exports Everything and finds a header-only links file.
- *Resolution:* Criterion 8 in v1.3: with the flag or opt-in off, no screen shows a link surface (the History mark, the fold change and Home's row included), no owner action creates or edits a link, the export carries no links file, and no code path calls the clipboard for links, mounts the foreground listener or fetches a link's page or thumbnail. Queue drains, tombstones, settles, the sign-out wipe and account deletion never read the flag; opting out hides links and keeps them, and the spec says so. The flag-off tests assert zero calls over fixtures that would answer if called; whether a flag-off phone pulls the table is a lens conflict folded into G11.
- *Verification:* CONFIRMED by three verifiers; DAT-12 raised to gating because flag-off is the normal state if rows merge ahead of the cut. How the beta spec handles opt-out with stored data, and whether Everything is live for every account, were not confirmed.
- *Lenses:* Sr. Data Scientist, Dir. of Engineering, App Store & Platform Compliance, Trust and Safety / Privacy

**GAP-17 · §6 bans 'a count' that the spec itself adds, and criterion 6's guard would fail on PR-09's and PR-10's own readers** (high, gates the next step)
- *Where:* Spec T-4, §6 line 1, §5 History, §2.3 (B), criterion 6; PR-04 agent note; lib/historyQueries.ts:84-94
- *Evidence:* §6 says a link is never read by 'a count' while §5 and §2.3 add counts and a mark. Criterion 6 is a ban list that names only event_links, not the five food columns, and PR-04's note writes the guard as 'no reader outside the links module', which History's query and the visit page must then break. Registering those files as exemptions would stop the scan reading them at all.
- *Breaks on:* PR-04 merges with the guard as noted. PR-10 adds a join on event_links to lib/historyQueries.ts and the guard fails; the cheap repair is registering the file, after which an engine read added to that file passes unseen.
- *Resolution:* Spec v1.3 rewrites §6 line 1 and criterion 6 as two lists. Banned: engines, AI reads, Ask, the Signal, the recap, the vet report, coverage lines, analytics. Sanctioned by name, existence only: History's page query and its counts, mark and fold fact, the visit block's read, the export, the record screen and sync; each may select existence and, for the record and the visit block, label, title and host. The guard is a membership walk over one shared helper every sanctioned reader imports plus a differential (engine, read state, Ask context, recap, report and coverage outputs identical with and without links); PR-04's note ships the allowlist already naming PR-09's and PR-10's readers.
- *Verification:* CONFIRMED (corrected from broken to design_gap in the first pass) and sharpened by the Data follow-up, which rated the guard collision high. T-4 as ruled is not challenged; the conflict is with §6's wider wording.
- *Lenses:* Sr. Data Scientist, Veterinarian (Dr. Alex Chen), Dir. of Engineering, Trust and Safety / Privacy

**GAP-18 · 'Live link' has at least six readers and no single definition** (medium, gates the next step)
- *Where:* Spec §2.3, §3 Limits, §5, §7; lib/historyQueries.ts:84; lib/historyDays.ts
- *Evidence:* The row mark, sheet count, filtered list, visit block, Remove sentence, cap and export each need 'live'. The nearest shipped join has no deletedness test because attachments have none; copied for links it counts removed ones. Sheet, pill and list agree today only because one function decides membership.
- *Breaks on:* A log whose only link was removed: a join without the deleted test gives a sheet count of 3 and a filtered list whose third row opens to an empty section.
- *Resolution:* PR-02 exports one predicate (the SQL fragment and a function, including the log's own deleted_at) that every reader imports; it is the helper GAP-17's guard walks. PR-10 adds link facts inside History's existing sum. A guard seeds a removed link, a removed-then-restored link and a removed log, and asserts count equals list length.
- *Verification:* CONFIRMED against the History query code. Raised to gating on the critic's point: G4, PR-02 and the reader guard all depend on it.
- *Lenses:* Sr. Data Scientist

**GAP-19 · PR-01's access rules are one sentence: guessed event ids, frozen ids, the removed parent and message contents are unstated** (medium, gates the next step)
- *Where:* Spec §7 (RLS, same-pet guard); .claude/rules/migrations.md C-31 and C-38; migrations 097, 105, 124, 126, 127, 128; lib/syncQueue.ts:88-95
- *Evidence:* §7 gives 'the owner of pet_id, all verbs' and one sentence on a same-pet trigger. It does not freeze event_id or pet_id, does not say what a guessed event id returns, and grants a client DELETE the house has been removing elsewhere. The sync error path keeps the first 300 characters of a Postgres message and both logs and stores it, so a message that formats the address would break §6.
- *Breaks on:* With a valid sign-in and their own pet, a stranger inserts a link naming another account's event id. RLS passes (they own the pet), so only the trigger stops it, and its message must read the same as for a random id.
- *Resolution:* Spec v1.3 §7 and PR-01's note: select, insert and update policies through the pet's owner, no client DELETE or TRUNCATE; id, event_id and pet_id frozen on UPDATE; same-pet validated with one refusal that reads the same for a missing event and another account's event, sorted before the removed-log guard; length caps as CHECKs; every message a constant naming no url, title or label. PR-02 tests that a refused push leaves no address in sync_error or the warn line, rls-privacy-reviewer reads the migration before the PM's apply, and a comment on the Sentry issue asks that http breadcrumbs drop preview reads.
- *Verification:* CONFIRMED. The house review would catch most of this at build, so it is a spec line, not a found hole. DAT-07 lowered to low: no client path moves an event between pets.
- *Lenses:* Trust and Safety / Privacy, Sr. Data Scientist

**GAP-20 · GA by flipping a server flag, or by an over-the-air update, widens a binary reviewed without Links** (high, gates the next step)
- *Where:* PR-06 build note; spec T-7; docs/app-review-notes.md lines 47-54; docs/research/2026-10-app-store-requirements.md risk 4; docs/dev-handoff-runbook.md § Promote; beta spec D7
- *Evidence:* PR-06 lifts the flag for everyone by an app_config change, while the review notes end 'None will be turned on without a version that describes it' and the runbook says a new feature ships in a new binary through App Review. No row produces a store submission whose notes describe Links or a review account that shows it. Graduation under the beta spec also removes the flag row, which is a migration and so its own PR.
- *Breaks on:* The first public binary is approved with Links dark. Three weeks later the flag flips: every store user gets owner-pasted address fetches and a new section no reviewer saw, on a binary whose notes said it would not be turned on.
- *Resolution:* Spec v1.3 T-7 and the ship bar: GA is 'a store version whose review notes describe Links and whose review account shows it (with a seeded public https link) has been approved'; the gate then comes out in code riding that version, never by an app_config flip against an earlier binary and never by an update onto one. PR-06 splits three ways at dispatch: the device pass (any time on TestFlight), the GA step that waits on that approval, and the flag-row deletion as its own migration on a typed apply.
- *Verification:* CONFIRMED from the notes file, the research brief and the runbook; the follow-up rated the contradiction 'broken'. The App Store project's D7 text lives in Linear and was checked only through the file that applies it; how strictly Apple enforces this is unverified.
- *Lenses:* App Store & Platform Compliance, Dir. of Engineering

**GAP-21 · Share to Culprit cannot ship dark, names no pet on its rows and has none of its extension rules written** (low)
- *Where:* Spec §5.1 item 4, criterion 15; frame 21; PR-11 note; app.json App Group; plugins/withWidgetPrivacyManifest.js
- *Evidence:* A share extension's presence is set by the binary, not a flag. Frame 21 lists 'Cough · today, 3:12 pm' with no pet name, shows only two symptom logs eleven days apart, and preselects 'the latest log of the current pet'. Criterion 15 promises 'any other log one tap away' with no list rule, and PR-11's note has the extension write through a path an extension process cannot reach.
- *Breaks on:* A two-cat home: Mochi's vomit clip is shared while Luna was last viewed, and the clip lands on the wrong cat. Second: a dog with 6 logs a day; yesterday's 6 pm vomit is fifth in a newest-first list and may be off the sheet.
- *Resolution:* Spec v1.3 §5.1 item 4 and PR-11's note: it ships only in a store version submitted after Links is GA; it activates on one web URL only; the heading and every row name the pet with type, day and time, and a multi-pet home picks the pet first; criterion 15 states which types the list holds, how many rows, and the route to anything older. Signed out or Links off it saves nothing; the address is handed to the app through the App Group, bound to the sharing account and wiped at sign-out; the target gets its own privacy manifest; 'Log a new one…' is ruled in or out. PR-11 is after GA, so this holds nothing now.
- *Verification:* CONFIRMED (ASC-7, TNS-10, JOR-11, VET-12). Severity lowered to low on the critic's point: everything here is PR-11. That an extension cannot be flag-hidden is platform knowledge.
- *Lenses:* App Store & Platform Compliance, Trust and Safety / Privacy, Pet Owner (Jordan), Veterinarian (Dr. Alex Chen)

**GAP-22 · Edges with no stated behaviour: the cap across two phones, a type change, a pet move or switch, a double tap, a time zone change, a messy paste** (medium, gates the next step)
- *Where:* Spec §3 Limits, §5, §7; guards/mayWaitPhotoChange.test.ts; .claude/rules/ui.md (one-shot navigation); the timezone-honest fixture rule
- *Evidence:* No text covers the 10-link cap when two offline phones each add to one log, a log edited to a type without the section, an event moved to another pet, the active pet switched while the add sheet is open, 'Added {weekday} {day}' across a time zone change, a pasted address with surrounding text, largest text on the card and visit row, or a double tap on a card. A server-side cap would brick a row, so the cap can only be soft.
- *Breaks on:* Two phones offline each add 6 links to one cough: after sync the log holds 12 against a cap of 10, and nothing says what the section shows.
- *Resolution:* Spec v1.3 adds an edge table: the cap is client-side, and a log that syncs past it shows every link with Add another hidden and the cap's line; links stay visible on a log whose type loses the door; pet_id comes from the event, never the active pet, with a move case in PR-01's trigger; a pasted string is trimmed and an address with surrounding text is refused with the invalid line; the added day is shown in the phone's current zone with a non-UTC fixture; a card's tap is one-shot under the house rule. Each build note lists its fixtures by row.
- *Verification:* CONFIRMED: none of the listed edges has spec text. It is a list, not one defect; only the items a row's done-when needs gate. Three edges the first synthesis dropped are restored.
- *Lenses:* Dir. of Engineering, Sr. Data Scientist

**GAP-23 · Three places a missed tap leaves the app or writes, and the sheet's preview reads as tappable** (low)
- *Where:* Frames 02, 03, 11, 18; .claude/rules/ui.md C-5
- *Evidence:* At the mock's scale, Add another sits a few points under a card whose tap exits to Drive. The sheet's preview card carries the same out-arrow as the saved card, so it reads as a control before the link is saved. The pixel numbers come from an exploratory mock drawn at 320px.
- *Resolution:* Spec v1.3 §5: the whole card is one target and the out-arrow is a mark, never its own control; the sheet's preview is not a control. PR-04's note: Add another has a 44pt minimum height and the house gap from the card, and the meta line is checked at 320pt and largest text.
- *Verification:* PLAUSIBLE, lowered to low: real in kind, but measured in mock pixels, and the hit-area rule already binds PR-04.
- *Lenses:* Motion & IA

**GAP-24 · A stranger's page title stands as the record's name, in bold, directly under the read, with nothing saying whose words it is** (high, gates the next step)
- *Where:* Spec §5 Card and Hold, §2.1, §2.3 (A), §4, §6, §7, T-5; criteria 2, 5 and 12; frames 03, 05, 11, 14
- *Evidence:* §5 makes 'the owner's label if renamed else the title' the card's name, §4 fills the title from any website, and §2.1 seats the section under the per-incident read; no frame draws a card beside a read or a public page title on a symptom. The card, the hold sheet and the visit row each name a link by a different order, and the visit row's 'file name' fallback would print a sentence title directly under Worth raising. The house precedent for free text Culprit did not write is a structural gate, because a word filter was tried and missed about 86%.
- *Breaks on:* An 11-year-old cat vomits clear foam and has not eaten for 36 hours; the read says Worth a call. The owner pastes a YouTube clip titled 'Cat throwing up white foam? Totally normal, here's why', and that sentence sits in bold on Culprit's card under the read. Second: a visit page that raises 'Coughing logged 4 times' and two lines later reads 'Reverse sneezing in dogs: harmless, no treatment needed'.
- *Resolution:* Spec v1.3 §5, §6 and §2.3: text fetched from a page never stands as the unmarked name of a card on a log, of the hold sheet or of a visit row. One display-name function with one order serves the card, the sheet header, the visit row, the toasts and the spoken label; a fetched title shows only as the page's own words (quoted, secondary style, paired with the host parsed from the address) and never on a visit row unless it passes a file-name test. No word filter is used; PR-04 and PR-09 test a public YouTube link with an empty note and no label, the export names the column page_title, and which of the two acceptable card layouts ships is drawn in the build-ready round.
- *Verification:* Self-verified Vet follow-up against the spec, frames and the clinical-guardrails precedent; it restores the n=1 half of TNS-06 that the first synthesis dropped. The PM's private Drive case carries no third-party text; the exposure is public pages and YouTube or Vimeo titles. No settled ruling is challenged: R-2's image, host mark and a marked title all remain.
- *Lenses:* Veterinarian (Dr. Alex Chen), Trust and Safety / Privacy

**GAP-25 · A link added offline can be stranded: event_links is not registered as a child of events, and a late first push keeps the phone's timestamp** (high, gates the next step)
- *Where:* Spec §7, criteria 1 and 5; lib/syncQueue.ts:527-579 (PARENT_GATED_QUEUES); lib/syncQueue.visitLink.test.ts:337; migration 107; lib/sync.ts:882-888
- *Evidence:* The spec never mentions the queue, the parent gate or quarantine, and a new table joins the parent gate only if PR-02 adds it; the scan that should catch an unregistered parent column skips event_id by name. A same-pet guard answers an unseen parent with 23514, which quarantines on the first try. Migration 107 exists because a row first inserted late keeps the phone's updated_at and sits below every other phone's pull watermark.
- *Breaks on:* The owner logs a cough offline and pastes a link. On reconnect the events push times out, the links drain runs anyway, the link is refused and quarantined, and nothing re-arms it when the event lands. Second: a link added Monday in airplane mode and pushed Wednesday never reaches a phone that pulled Tuesday.
- *Resolution:* PR-02's note: add event_links to PARENT_GATED_QUEUES against events, read the queue through the parent-landed filter with the landing mark and child push context, and add the table to the queue union and the wipe list (children before parents). PR-01's note: event_links binds set_updated_at BEFORE INSERT OR UPDATE in migration 107's form, and the drain does not use the client stamp. Fixtures: a link on an unsynced log is held then goes up when the log lands; a parked link is re-armed when its fixed log lands; a row older than the pulling phone's watermark still arrives.
- *Verification:* Self-verified Engineering follow-up against the queue registry, the guard test and migration 107. The table is unbuilt, so this is a missing build rule, not a shipped bug.
- *Lenses:* Dir. of Engineering

**GAP-26 · History's fold rule, Home's shared rows, the new filter kind and search are all unspecified for links** (high, gates the next step)
- *Where:* Spec §2.3 (B), §5, §6, criteria 8 and 12; lib/spineCompaction.ts:125-138; lib/dayNodes.ts; lib/historyDays.ts and lib/historyControls.ts switch sites; lib/historyQueries.ts:386-417
- *Evidence:* A meal folds into a run unless it has a photo, a note or another listed fact, and a link is not on that list, so a linked meal can sit inside '4 meals' where its mark has no row. Home's Today card and History share one row pipeline, and the spec never mentions Home. 'With a video link' is a new member of a closed filter union with nine switch sites and no words or predicate for most of them, and search reads no link field while the shipped miss line would claim nothing 'mentions' the term.
- *Breaks on:* A grazing cat: four unrated dry meals, a clip pasted on the second; all four fold into '4 meals' and the day shows no sign a clip exists. A cough with two live links joined plainly appears twice and turns '8 logged' into 9. The owner renames a clip 'after inhaler', searches 'inhaler' under the filter, and is told nothing with a video link mentions it.
- *Resolution:* Spec v1.3: a meal with a live link never folds, the same standing as a photo or a note, by a 'linked' fact handed to the one fold predicate (a proposed edit to the History spec's row table for the PM to confirm); the mark and the fold change appear on Home's row as on History's. §2.3 (B) gains a table for the new filter kind: noun, filtered day header, absence text, strip label, the pre-aggregated predicate and the shipped quiet rules. Search reads no link field in v1 and the miss line does not claim to have read one, with label search filed to ride the notes-search follow-up; PR-10's note lists the nine sites and lib/spineCompaction.ts and lib/spineNode.ts as touched files.
- *Verification:* Self-verified Data follow-up against the fold predicate, the shared row module and the filter switch sites. The first-pass Data position that a linked meal may fold was withdrawn by the same lens here, so the earlier conflict with the Vet lens is closed; a link break only adds rows, so no warning can be dropped by it.
- *Lenses:* Sr. Data Scientist, Veterinarian (Dr. Alex Chen)

**GAP-27 · The path from a copied link to the right log is never counted: 5 taps, a paste prompt and 4 screens for yesterday's log** (high, gates the next step)
- *Where:* Spec §3 (starts at the door), criteria 1 and 14; frames 01 to 03; app/(tabs)/index.tsx; TodayCard.tsx; DayCard.tsx:275
- *Evidence:* A cold open lands on Home and Home's card holds today only, so yesterday's log is reached through History: tab, row, door, Paste, a likely iOS prompt, Add link. A same-day log is 4 taps because Home's row opens the record directly. The mock starts with the record already open, and no criterion names the route.
- *Breaks on:* A diet-trial dog with 6 logs a day; the owner uploads overnight, copies the Drive link at breakfast and opens Culprit cold. Yesterday's 6 pm vomit is 5 taps away, or 6 if the entry is a meal folded into a run.
- *Resolution:* Spec v1.3 adds a short 'Getting to the log' paragraph before §3 with the counted route for a same-day and an older log, and one criterion: from a cold open with a link on the clipboard, a link reaches a same-day log in at most 4 taps and any log in the last 7 days in at most 5, with no typing. PR-04's note carries the count as a device check, and the chip ruling (G1) is made against these numbers.
- *Verification:* Self-verified static read of shipped navigation and the renders; no device run. No new surface is proposed.
- *Lenses:* Pet Owner (Jordan)

### Missing follow-ups (7)

**MFU-1 · Criterion 14 belongs to no row, the spec and run order disagree, and the re-cut is 14 rows against a forecast of 11** (high, gates the next step)
- *Where:* Spec header, §8 title and criteria; Linear project description, run order, build notes and ship bar; lib/betaFeatures.ts; lib/appConfig.ts
- *Evidence:* PR-04's done-when is criteria 1 to 4, 6, 8, 9 and 11; the three moments 'ride PR-04' but criterion 14 is in no row. The header says ten rows and the project eleven, citing spec v1.1; §8 is titled 'incidents, v0.1' but holds food, retrieval and share criteria; the client flag registration and registry row are unowned. The lenses' splits total 14 rows: export out (10), PR-03 in two (11), PR-06 in three (13), one store-side row (14).
- *Breaks on:* PR-04 merges green against its listed criteria with no chip, no fade and no tick, and nothing in Linear is left open to say so.
- *Resolution:* Spec v1.3: §8 becomes 'Acceptance criteria', each tagged with its row and with 'screen' or 'test'; the header says the true row count; the registry entry's title, blurb (never saying the vet sees a link) and review-by date are written. Each done-when names its criteria by number: 7 and the server half of 10 to PR-01, 5 and the client half of 10 to PR-02, 14 to PR-04 (tick, and the chip if kept) and the reader row (develop), 12 to PR-09 and PR-10, 13 to PR-08, 15 to PR-11; the History mark to PR-10. PR-06's device script adds the develop on a slow connection, a private link, Reduce Motion and VoiceOver, and the dispatch states one new forecast for the PM (G5).
- *Verification:* CONFIRMED by six verifiers from the Linear project and spec. PR-01 and PR-02 do state criteria 5, 7 and 10 in words, so only criterion 14 is truly unowned. The row total was recounted on the critic's point that the flag-row deletion is its own migration PR.
- *Lenses:* Sr. Product Designer, Motion & IA, Sr. Data Scientist, Pet Owner (Jordan), Pet Owner (Sam), Dir. of Engineering

**MFU-2 · PR-03 is asked to answer device and population questions with unit tests, and nothing gates PR-04 on the answers** (high, gates the next step)
- *Where:* Spec §4 research debt R-a to R-e and the fallback clause; PR-03 build note; run order PR-03 to PR-04
- *Evidence:* PR-03's note reads 'R-a to R-e are recorded… Verify with: unit tests'. R-a needs a phone, R-c needs elapsed time and R-e is a rate across owners. §4 says R-2's fallback 'is weighed again before PR-04', but the run order has no row or relation for that, and PR-09 can write visit copy before R-c is answered.
- *Breaks on:* A cloud session closes R-a from a unit test, PR-04 builds the paste affordances, and on a phone Drive's Copy link turns out to write plain text, so none ever shows.
- *Resolution:* Dispatch splits PR-03. 03a (pure, unit-tested): validator, host table, parser and the private detector, with both probe responses as fixtures. 03b: the on-phone reader and thumbnail cache, plus a device note for R-a (three parts: does a read prompt, does the paste control avoid it, how it renders), R-b, R-d and per-host opens on real links. PR-04 and PR-08 are After 03a only and ship the host card; 03b lands before GA and brings the develop moment. R-c is answered with a real iCloud link made on day one and PR-09 gains the dependency; if 03b's note shows the rich card rarely fires, a brief asks the PM to invoke R-2's fallback as a blocks relation on GA.
- *Verification:* ENG-05 CONFIRMED; ENG-06 PLAUSIBLE and corrected from a PM decision to sequencing inside R-2 (only cutting the reader is the PM's); ASC-14 CONFIRMED with gating raised.
- *Lenses:* Dir. of Engineering, App Store & Platform Compliance, Pet Owner (Jordan)

**MFU-3 · The mock round is marked exploratory while the spec calls the rows build-ready** (high, gates the next step)
- *Where:* docs/culprit-links-mockups.html (meta mock-round 'exploratory', footer 'not build ready'); spec header; .claude/rules/docs.md
- *Evidence:* The house rule says the round a build is cut from draws empty, loading, failed or offline, 320pt, largest text, two pets, VoiceOver order and the PM's real payload. None is drawn, and the PM's real payload is now known to be the private card, which frames 2, 3, 17 and 19 do not show. The add sheet was never drawn with the keyboard up: the sheet alone is about 405px of a 692px phone, so the preview and Add link no longer fit.
- *Resolution:* Before PR-04, PR-08, PR-09 and PR-10 dispatch, either a build-ready round is published to the same artifact or the PM records a waiver (G8). The round draws the private add flow end to end first; then the sheet with the keyboard up at 390pt and 320pt and largest text, the empty-clipboard sheet, the Paste control, the section on a call-tier vomit with ten links, a card with a fetched title under a read, the in-place Undo row, the visit block on a true Booked face with the row-unit options side by side, the overflow control, the host mark options, the food link options, two pets and VoiceOver order.
- *Verification:* Raised by two verifiers as missed by the lenses; the meta tag, footer and rule text were read directly. The Designer lens's first pass had said no redraw round was needed.
- *Lenses:* Sr. Product Designer, Motion & IA, Pet Owner (Jordan)

**MFU-5 · The exam room is untested: signal, a Drive sign-in, a missing app and a partner's phone** (medium)
- *Where:* Spec §5 Tap, T-6, §9.3, criterion 5; panel 2 P5-F8; taxonomy spec D17
- *Evidence:* The list loads offline but the clip needs signal and, for a Restricted file, a Drive sign-in. A household shares one Culprit credential, so a partner's phone gets the block and the toast's promise without the Drive account that holds the clip.
- *Breaks on:* Jordan pastes a Restricted Drive link; Jordan's partner takes the dog to Thursday's recheck on their own phone. Each of three rows opens Drive to 'You need access', and the partner did not see the episodes.
- *Resolution:* Spec v1.3 §9.3 lists it as a known limit of v1: a clip opens only on a phone signed in to the account that holds it. PR-06's device script, from the visit block with a private link, covers Drive not installed, signed out, weak signal, airplane mode, a deleted file and a second phone on a different Google account. No who-can-see copy is added (D-L3 (c) stands).
- *Verification:* CONFIRMED. Detecting whether an app is installed needs a native config change and is out of v1.
- *Lenses:* Pet Owner (Jordan), Veterinarian (Dr. Alex Chen)

**MFU-6 · Mock corrections owed at the next publish** (low)
- *Where:* docs/culprit-links-mockups.html frames 04, 05, 07, 08, 11, 12, 18, 20, 21, the sweep section and the footer
- *Evidence:* Frame 04 draws the link mark as a bare '1' and titles meals 'Breakfast' and 'Dinner', slot names shipped code does not have; frame 05 says 'since Fri 4 Dec' while listing a vomit from Wed 2 Dec, skips the note step and quotes a note the record does not hold; frame 07 shows a non-default window; frame 11 draws a play mark; frame 12 drops Add another; frame 18 draws the clipboard address; frame 20's caption says 'light haptic'; frame 21 labels a Sunday log 'today'; the sweep section says a broken-link state is 'Taken'; the footer says the build uses each site's own icon.
- *Resolution:* Fix each in the build-ready round so no row copies a slip from the design authority, and align frame 05's fixture with the membership rule from BRK-2. The 'Taken' lines and the footer sentence follow the rulings in G10 and PMD-8.
- *Verification:* Each slip was reproduced from the mock source or renders by the verifier or follow-up that cited it. The frame 04 and frame 20 slips were added on the critic's read of uncited renders.
- *Lenses:* Sr. Data Scientist, Motion & IA, Pet Owner (Jordan), Pet Owner (Sam), App Store & Platform Compliance, Veterinarian (Dr. Alex Chen)

**MFU-7 · No binary will be '1.2.0': main is 1.3.0, and until the post-cut bump only the channel rule keeps a main-built update off the reviewed binary** (medium)
- *Where:* app.json:5 and :53-55; eas.json; docs/dev-handoff-runbook.md § Promote; guards/releaseChannel.test.ts
- *Evidence:* app.json's version is 1.3.0 with the runtime policy appVersion, so the store binary cut from main is 1.3.0 and, from the tag until the version bump merges, main's runtime equals the reviewed binary's. What fences an update is the production channel and the one promote step, which a text guard checks. The planned post-cut bump to 1.2.1 would be a downgrade that App Store Connect will not accept after 1.3.0.
- *Breaks on:* The cut is tagged at 1.3.0. PR-08 merges the next morning, before the bump lands. A copy fix is published from main's head, tested and promoted, and it carries the food-link screen, dark, into the reviewed binary.
- *Resolution:* Spec v1.3 says: a Links row that merges after the cut tag is not in the first public binary and never reaches it over the air; it ships in the next store version. Dispatch holds Links client-row merges from the tag until the bump has merged, or confirms every post-cut fix update is built from the tag. One comment on [CUL-1857](https://linear.app/projectnyx/issue/CUL-1857) says the bump must go up from 1.3.0 and the runtime check reads 1.3.0; that issue is never named in a Links PR.
- *Verification:* Self-verified follow-up against app.json, eas.json and the runbook. The mismatch itself is already recorded on that issue; the Links consequence is new. The cut artifact's runtime and channel need a device check.
- *Lenses:* App Store & Platform Compliance

**MFU-8 · The shared Snackbar has no dwell or focus rule for assistive technology anywhere, not only in Links** (low, shipped code)
- *Where:* store/snackbarStore.ts; components/ui/Snackbar.tsx; shipped Undo callers such as the food archive
- *Evidence:* One 5000 ms default, no pause and no focus move serve every Undo toast in the app; the food archive's Undo already ships on it. It is low today because an archived food can be restored from the archive list.
- *Breaks on:* A VoiceOver owner archives the wrong food and misses the 5 second Undo; they can still restore it from the archive, which is why this is low and Links is not.
- *Resolution:* File one class issue today, 'Undo toasts under VoiceOver and Switch Control: lifetime and focus', listing the Snackbar's Undo callers. Do not fix it inside a Links row; Links' in-place Undo row (BRK-6) avoids depending on it.
- *Verification:* Self-verified against the same code read as BRK-6. It is about shipped code, independent of the proposal.
- *Lenses:* Sr. Product Designer

### PM decisions (10)

**PMD-1 · Removing a whole log leaves its links' addresses live on the server, and a log removed on a phone that never pulled the link cannot scrub it** (high, gates the next step)
- *Where:* Spec §5 'The event's Remove', §7 (cascade), criterion 10; lib/undoLog.ts:15-24; app/event/[id].tsx:613; migration 128 lines 118-124
- *Evidence:* §7 relies on a cascade that fires only on a hard delete, and events are soft-deleted only. D-L4 as ruled names only a link's own removal, and photos stay when a log is removed today, so extending the scrub is a deletion call for the PM. A client-side scrub can only reach the links the removing phone holds; migration 128 records the identical hole for visits ([CUL-2987](https://linear.app/projectnyx/issue/CUL-2987)).
- *Breaks on:* A vomit with 2 Drive links is removed; the sheet says '…and its 2 links', and both rows keep url, title and label on the server until the account is deleted. Second: phone B adds a link and syncs; phone A, not yet pulled, removes the log and holds no link to tombstone.
- *Resolution:* One brief in v1.3 (G4). Recommended: the removing phone tombstones the links it holds in the same shared reversal, pushed already empty; any phone that pulls a removed log scrubs the links it still holds; the remaining gap is stated as a blind spot. Either way 'live' means the link's own and its log's deleted_at both NULL, in the one predicate from GAP-18, and PR-04's Remove copy names the links on both the event screen and History.
- *Verification:* CONFIRMED by three verifiers and extended by the Engineering follow-up. The evidence on whether a removed log can be restored is split (one verifier found no un-delete path; the follow-up says a shipped event Undo re-pushes the row live), and PR-02's note must pin it.
- *Lenses:* Sr. Data Scientist, Dir. of Engineering, Trust and Safety / Privacy

**PMD-2 · After a clip goes on a refusal or a 'Worth a call' record, the app's only word is a visit up to 14 days away** (medium, gates the next step)
- *Where:* Spec §2.1, §2.2, §2.3 prompt, T-8, criterion 11; frames 03, 08, 11
- *Evidence:* The visit-naming toast fires on any add when a booking is within 14 days, with no condition on the record's read or the meal's intake, and §2.2 itself says a refusal is often a health sign. No frame shows the toast beside an escalating read. Nothing false is said and the toast is a one-time place statement, so the harm is inferred, not shown.
- *Breaks on:* A cat vomits with blood on Monday and the read says 'Worth a call'. A recheck is booked Thursday week. The owner pastes the clip and the app's last word on that screen is 'Added. It'll be on Thursday's visit, for you to show the vet.' Second: Pixel refuses dinner Friday and breakfast Saturday; the clip is filed and the owner waits.
- *Resolution:* A clinical call for the PM (G9), staying inside D-L3 (c) because it selects between the two ruled wordings. Recommended: on a meal rated Refused or Picked at, or a record whose read or care state escalates, the toast takes the place-only History form and never names a later visit. As an explicit interim, PR-04 builds that conservative form for those records, runs the strings through clinical-guardrails and nyx-voice, and gains adversarial review on the prompt selection; ruling the other way is a one-condition change.
- *Verification:* PLAUSIBLE on both findings (the text gap is real, the harm is not reproducible); severity lowered to medium. The verifiers moved the wording from a team call to the kept list because it touches the intake and n=1 invariants.
- *Lenses:* Veterinarian (Dr. Alex Chen), Pet Owner (Sam)

**PMD-3 · R-4: which rows merge ahead of the cut, on what proof, and when the review-notes line is due** (medium, gates the next step)
- *Where:* Spec §0.3 R-4, T-7; Links run order; lib/sync.ts:961-982 and 3259; app.json; STATUS.md (App Store project: 67 rows); docs/app-review-notes.md §2
- *Evidence:* PR-01 to PR-10 add no native module, permission string or Info.plist key, so they can ride the submission binary dark; only PR-11 adds a native target. Merged early, every user of that binary runs PR-02's pull and wipe list and PR-10's edited History query, flag on or off, and the food pull names its columns, so naming a link column before PR-07 is applied fails the whole food read. The cut takes everything on main at the tag, so any Links screen row merged before it is dormant UI in the reviewed binary whatever the flag says, and no Links row touches the review notes. No lens read which of the App Store project's rows hold the same files.
- *Breaks on:* PR-08 merges with the food pull naming link_url while PR-07 is merged but unapplied, then the cut is taken: every new phone on the store binary fails to hydrate its food library. Second: PR-04 merges before the tag with an empty allowlist; a trigger worded 'when the flag turns on for any App Store account' never fires and the binary goes to review carrying an undescribed feature.
- *Resolution:* Decision brief (G11), preceded by the read in G13. Recommended: PR-03a, PR-01 and PR-07 start now, each apply typed before Submit or after the verdict, never between; PR-02 and PR-08 read 'After: the migration applied'; if any of PR-04, PR-08, PR-09 or PR-10 is on main at the cut tag, the review notes list Links under present-and-off before Submit, sequenced by a comment on the notes' owner row ([CUL-560](https://linear.app/projectnyx/issue/CUL-560)) and never by naming it in a Links PR; GA and PR-11 wait for a reviewed version. PR-01, PR-07, PR-02 and PR-03 carry no reachable surface and need no notes line.
- *Verification:* ASC-8 CONFIRMED on code facts; ENG-16 and DES-18 PLAUSIBLE because the touch map was never read. The App Store project's rulings (D2, D7, D14, D19) live in Linear and were checked only through the files that apply them.
- *Lenses:* App Store & Platform Compliance, Dir. of Engineering, Sr. Product Designer, Trust and Safety / Privacy, Motion & IA

**PMD-4 · No success measure exists, and the reason for one (native video) is off the table** (low)
- *Where:* Spec §1, D-L2, T-4, §6, criterion 6; Linear project description and Later milestone; beta spec D7 and D8
- *Evidence:* The spec and project hang later work on 'if owners use links' with no number, window or source, and §6 bars addresses from analytics. The PM said on 2026-12-15 that native video is not of interest. A measure would now decide only whether the flag graduates and whether the food door stays; the beta spec already rules v1 measurement qualitative.
- *Breaks on:* A hand-picked cohort of a few accounts: '50% of owners used links' is one or two people. A count of link rows also shows only that links were pasted, not that a clip was found and played at a visit.
- *Resolution:* Brief for the PM; the lenses split (see conflicts). Options: (a) no measure in v1; §1, D-L2 and the project drop 'rung 0' and 'if owners use links' and the Later milestone reads 'only on a PM ruling'; (b) one hand-run, count-only query at the registry's review-by date that selects no address, title or label, with a stated exemption in T-4 and criterion 6 and, per the App Store lens, the Analytics purpose on the label first. If the return chip is kept, two address-free counts (offered, used) are the only way to learn whether it fires. It gates no row.
- *Verification:* CONFIRMED (DES-17, DAT-17, JOR-13, ASC-13, ENG-18); TNS-14 PLAUSIBLE because it assumes the flag's per-account state is readable in SQL. Option (b) collides with criterion 6 and T-4 unless both are amended.
- *Lenses:* Sr. Product Designer, Sr. Data Scientist, Pet Owner (Jordan), Trust and Safety / Privacy, App Store & Platform Compliance, Dir. of Engineering

**PMD-5 · Better than the rule, D-L5 (a): untitled same-day clips are identical cards** (low)
- *Where:* Spec §0.2 D-L5, §5 Card and Hold, §9.1; frame 11; real-link-probe.md
- *Evidence:* The rule: D-L5 (a), 2026-12-14, every card shows the day added and Rename is offered on hold, never asked. It protected Principle 2 (no typing). What is new is frequency: the PM's own link is the untitled case (one real link). The better thing: on an untitled card only, show the time beside the day and optionally a quiet 'Name it' link to the same Rename sheet; the protection still holds, because nothing is asked in the add flow.
- *Breaks on:* Two Restricted Drive clips pasted onto one cough on the same day, before and after the inhaler: both cards read 'Google Drive video · Opens in Drive · added Sun 13 Dec' and both visit rows share the log's note.
- *Resolution:* One brief for the PM, labelled as resting on one real link: (A) keep D-L5 as ruled; (B, recommended) time beside the day on untitled cards, with the optional 'Name it' link; (C) number untitled cards on one log. Titled cards and the add flow do not change. Until ruled, PR-04 builds D-L5 (a) as written. Forecast: 0 rows.
- *Verification:* CONFIRMED as a properly shaped better-than-the-rule brief with new evidence; severity lowered to low.
- *Lenses:* Sr. Product Designer

**PMD-6 · Better than the rule, R-1: the report could say a clip exists without printing a link** (low)
- *Where:* R-1; spec §6 line 2, T-8, §7 Export, criterion 6; vet report spec v2.1
- *Evidence:* The rule: R-1 (kickoff, 2026-12-14), no links in the report and no claim the vet has one. It protected against a leaked address and a false 'your vet can see this'. New since: T-8 gave the door to cough and sneeze, which have no photo path, so for those the clip is the only artifact and the report shows nothing. The better thing is an address-free 'owner has a video' mark on the report's event log; the protection for the address still holds.
- *Breaks on:* A small-breed dog, cough logged 4 times, report emailed ahead: honking cough, cardiac cough and reverse sneeze cannot be told apart from 'Cough ×4', and the report gives no reason to ask for the 10-second clip on the owner's phone.
- *Resolution:* Not for this build: criterion 6 forbids the report path from reading the table and every row dispatches on R-1 unchanged. Spec v1.3 §0.3 lists one parked brief for the GA review: keep R-1, or the existence mark on signs with no photo path, run through vet-report-cold-read.
- *Verification:* PLAUSIBLE: properly shaped and carrying evidence R-1 did not have, but the PM ruled D-L6 after T-8 with R-1 standing, so it cannot change the build.
- *Lenses:* Veterinarian (Dr. Alex Chen)

**PMD-7 · Dead, expired or moved links: the mock says a broken-link state is 'Taken' for GA, and the spec has none** (medium, gates the next step)
- *Where:* Spec §4 R-c and T-3, §5, §6, §8; mock sweep section ('A quiet broken link', 'The trap: hosts break links')
- *Evidence:* The mock the PM reviewed, which the spec names as design authority, says a broken-link state is 'Taken… checked when the card is read'. The spec has no such state, criterion or row, and a check on read is a repeat request against T-3. A live private clip and a deleted one both answer a sign-in wall, the app cannot see what a host returned after opening a link, and the cached thumbnail has no stated lifetime.
- *Breaks on:* An iCloud link pasted 1 Nov, a recheck on 17 Dec: 'To show the vet' lists the row and the tap opens an expired page in front of the vet. A computed 'works until' date would also be wrong, because the 30 days run from when the link was made, not when it was pasted.
- *Resolution:* One line for the PM (G10), because it removes a state the reviewed mock lists as in. Recommended: no dead-link state in v1; a card never re-checks its address and never claims the clip still exists; the only failure handled is the open call rejecting (one plain line, nothing changes). The sheet help gains one clause that deleting or moving the video breaks the link; if R-c is confirmed, iCloud cards say in general words that such links stop working about a month after they are made, never a date; the thumbnail's lifetime is stated and the mock's two 'Taken' lines are struck.
- *Verification:* CONFIRMED by all verifiers (was GAP-6; moved to a PM decision on the critic's point that striking a reviewed 'Taken' is a scope call). Refuted sub-proposals: a computed expiry date and a mark set from the owner's own open.
- *Lenses:* Sr. Product Designer, Motion & IA, Sr. Data Scientist, Veterinarian (Dr. Alex Chen), Pet Owner (Jordan), Pet Owner (Sam), Dir. of Engineering, App Store & Platform Compliance

**PMD-8 · What leads the host card: the host's own logo or a Culprit-drawn tile** (medium, gates the next step)
- *Where:* Spec §4 host table, §5 Card; frames 02, 11, 18; mock footer ('the build uses each site's own icon')
- *Evidence:* The renders draw a lettered tile for Google Drive, while the mock's footer tells the build to use each site's own icon and the spec says only that the host table 'gives the glyph'. Three lenses want the host's own icon as the trust cue; the App Store lens wants a Culprit-drawn tile, never a logo and never a fetched favicon, which would also be a second request per link. The host table that carries the mark is in PR-03a, a first-wave row.
- *Breaks on:* A later store frame shows a link card with the YouTube logo; the listing now features a third-party mark with no permission on file.
- *Resolution:* Brand and App Store are both the PM's. Options: (A, recommended) lettered tiles as the frames the PM saw, no logo, no favicon, and the footer sentence removed; (B) each host's own logo bundled in the app, with no store screenshot featuring one; (C) tiles now and logos reconsidered at GA. Interim, stated as such: PR-03a's host table ships tiles, and the mark is a table value that can change without a migration. The options are drawn side by side in the build-ready round.
- *Verification:* ASC-12 CONFIRMED and stronger than the lens stated: the design authority instructs the build to use each host's mark. The rejection risk from in-app marks alone is low and unverified. Split out of GAP-10 on the critic's point.
- *Lenses:* Sr. Product Designer, Motion & IA, Pet Owner (Sam), App Store & Platform Compliance

**PMD-9 · No row updates the store side: privacy policy, answer sheet, review notes and the age-rating check** (medium, gates the next step)
- *Where:* docs/app-privacy-answers.md §4.4, §5.5, §6; docs/legal/privacy-policy.md:27-33; docs/app-review-notes.md External services; docs/app-store-age-rating.md; beta spec D9
- *Evidence:* The privacy label gains no new data type (stored addresses are Other User Content, already declared), but the answer sheet's source list, the policy and the review notes do not mention web addresses, page titles or the phone contacting a site the owner pasted. The beta spec lets the allowlist hold up to about 25 hand-added accounts and never says whose they are, and a tester on TestFlight is a data subject too. The review notes' External services paragraph lists four services and at GA the phone also contacts YouTube, Vimeo and owner-pasted sites.
- *Breaks on:* The PM adds a friend's account to the links allowlist for a second opinion. That person's Drive address and title are stored under a policy that does not mention links, and no GA happened, so a trigger keyed on GA never fired.
- *Resolution:* App Store and legal text are the PM's to approve: one store-side row, filed as one Waiting on PM issue, and no Links build row edits those files. The answer sheet names event_links and the food link columns with 'no new data type' and a 'Links shipped dark' watch item; the policy says Culprit stores the address, title and name of a link and that the phone, never Culprit's servers, contacts that site to read its preview (the thumbnail and any other-phone read counted, per G12); the age-rating 'no in-app browsing' check is re-ticked. Spec v1.3 T-7: until the policy names links, the allowlist holds only the developer's own accounts; the policy edit merges before the first other account is added or before GA, whichever is first.
- *Verification:* CONFIRMED by grep of the policy and answer sheet (was MFU-4; restored to a PM item as TNS-12's verifier had corrected it). It gates the allowlist widening and GA, not the merges; with the PM's account alone no policy edit is due.
- *Lenses:* App Store & Platform Compliance, Trust and Safety / Privacy

**PMD-10 · 'Off for every account' is already untrue live for five features, and Links would add a sixth exception** (high, gates the next step, shipped code)
- *Where:* docs/app-review-notes.md:49-54 and :76; lib/appConfig.ts:156-178; spec T-7; PR-01 flag seed
- *Evidence:* The allowlist gate takes no build or channel input, so an allowlisted account has a feature on in every binary that carries the code, the App Store one included. The notes say 'Present but off for every account in this version' and were verified as 'off for everyone', but live app_config today holds allowlisted accounts for Ask (2), the widget (1), seven pattern rules (1 each) and three report flags (1 each). Nothing in the Links spec or run order mentions App Review or the notes.
- *Breaks on:* Links screen rows merge ahead of the cut, the PM's account is allowlisted to dogfood, and the binary is submitted with a Links line under the unchanged heading. The PM signs into the App Store build: Links is live on the reviewed binary while the notes say off for every account, and the pre-submit check, which names only two allowlists, passes.
- *Resolution:* Decision for the PM, folded into G11 and fileable today whatever happens to Links. Options: (a) strict, every allowlist empty from Submit until a describing version is approved; (b, recommended) reword once for all features to 'off for every account except the developer's own', define those accounts in T-7, and make the pre-submit check 'every allowlist holds only the developer's own accounts and the review account is on none'; (c) fence by build, so the gate also requires a non-production channel. Option (b) re-rules the App Store project's D7 wording, needs the second Ask account identified and the block re-measured (3,457 of 4,000 bytes).
- *Verification:* Self-verified follow-up: the gate code and the notes text were read, and live app_config was read for counts only. High confidence the sentence is literally false with any allowlisted account; medium-low that Apple would detect or act on a developer's own account. Marked shipped because the notes and the live config disagree today, independent of the proposal.
- *Lenses:* App Store & Platform Compliance

### Backlog (4)

**BKL-1 · The scrub empties the live row; backups hold the address until they age out** (low)
- *Where:* Spec §0.2 D-L4, §7; docs/legal/privacy-policy.md line 90
- *Evidence:* An update that empties a column leaves the old value in backups for their retention period. The privacy policy already says so; only the spec's own sentence in D-L4 overstates, and no owner-facing copy promises more.
- *Resolution:* Spec v1.3 §7 adds one clause: the scrub empties the live row and backups age out as the policy states; no copy may say more than 'removed'.
- *Verification:* CONFIRMED; nothing shipped would mislead.
- *Lenses:* Trust and Safety / Privacy

**BKL-2 · 'Added Sun 13 Dec' has no year on a card that can be years old** (low)
- *Where:* Spec §5 Card, §2.3 (A); frame 03
- *Evidence:* The card prints weekday, day and month, and History reaches all time. The lens's own fix (add the year outside the current one) breaks the house rule against conditional year stamps.
- *Breaks on:* A link added 13 Dec 2026 and opened from History in January 2028 reads as last month.
- *Resolution:* Spec v1.3: the card's added date uses the same formatter and year rule as the record's own date in that screen's header, so the two cannot disagree. The visit block's rows may stay year-less because its window is bounded. No duration is derived from the date.
- *Verification:* CONFIRMED, with the lens's proposed fix corrected.
- *Lenses:* Sr. Data Scientist

**BKL-3 · events.pet_id is not frozen in the shipped schema** (low, shipped code)
- *Where:* supabase/migrations (triggers on events in 001, 085, 086, 089); spec §7 same-pet guard
- *Evidence:* No migration freezes events.pet_id, and three shipped triggers handle a moved pet, which shows the move is legal under RLS. No client path moves an event between pets, so this is a blind spot, not a live defect. A moved event would leave its link row naming the old pet.
- *Breaks on:* One RLS-legal UPDATE moves an event from pet A to pet B: a reader scoped by event_links.pet_id shows pet A a cough that is now pet B's.
- *Resolution:* File once as a class issue today, independent of Links. PR-01 states it in the migration as a blind spot and does not fix it; spec v1.3 says every reader scopes by the event's pet and event_links.pet_id serves RLS and the cascade only.
- *Verification:* CONFIRMED by grep of the migrations; lowered to low. It is about already shipped code.
- *Lenses:* Sr. Data Scientist

**BKL-4 · The guard that should catch an unregistered child of events skips event_id by name** (low, shipped code)
- *Where:* lib/syncQueue.visitLink.test.ts:337, 346; lib/syncQueue.ts PARENT_GATED_QUEUES
- *Evidence:* The scan over parent columns continues past any column named event_id or vet_visit_id, so a new table with an event_id column that is missing from the parent gate does not fail the build. Five shipped event children are covered only because someone registered them by hand.
- *Breaks on:* A future table with an event_id column ships without a parent gate entry: the build stays green, and its rows quarantine on first push whenever the event has not landed.
- *Resolution:* File one class issue today: make the scan cover event_id columns with a registered exemption list and a reason per entry. Not gating; PR-02 registers event_links by hand under GAP-25.
- *Verification:* Self-verified by the Engineering follow-up against the test file. It is about already shipped guard code.
- *Lenses:* Dir. of Engineering

## 8. What held

- Designer and both owners: tried to read the toast and block as 'the vet has it'. 'For you to show the vet' and 'To show the vet' keep the owner as the actor; panel 2 scored 0 of 10. R-1 and §6 held.
- Vet, Designer, Data, Jordan, Sam: tried to find a softening of a sniff-and-walk-away on the meal frame. The chip reads Refused, nothing reads the clip, no row adds a preference word. Intake is not preference held for the record screen.
- Vet, Data, Designer: tried to make a link's presence or absence change a read, an escalation or reassure. T-4 forbids it and the block is absent when empty. n=1 held for every reader and for Culprit's own strings; a fetched page title is the one exception (GAP-24).
- Vet follow-up: tried to get a fetched title into the vet report, an engine, Ask, the Signal or a Worth raising sentence. R-1, §6 and criterion 6 hold; the title can only sit beside a verdict, never change one.
- Designer, Motion, Jordan: tried to make the door cost the owner at the moment of the event. T-1 keeps it on the saved record and Add never waits on the preview. Principle 1 held.
- Designer, Jordan, Sam, Vet: tried to read Remove as deleting the video. The hold sheet says the video stays before the red row and the toast repeats it. Held.
- Data and Trust and Safety: tried accidental pickup of links by Ask, the report or other server readers. Every reader uses explicit column lists and a wildcard select on events embeds no child table. Held.
- Engineering: tried to show the build needs ejection, a server fetcher or a new native module before PR-11. Everything needed is already in the binary, and T-3's phone-side read is feasible. Held.
- Engineering and Data, first pass and follow-up: tried to break the food link as columns through a clobbering or stale writer. The food save is a partial update and the pre-sync sends a fixed column list ignoring duplicates. T-9 held.
- Trust and Safety: tried account deletion against both tables and server-side request forgery. The cascades reach every row and no Edge Function fetches an owner's address. Held.
- App Store, first pass and follow-up: tried to make stored addresses a new privacy-label type, a user-generated-content surface, an affiliate exposure or in-app browsing, and tried to find a cut collision in PR-01, PR-07, PR-02 or PR-03. None applies. Held.
- Jordan follow-up: tried to show the door is buried for the common case. A same-day log is Home row, door, Paste, Add: 4 taps and no History, and a new owner's one log is the only row. Held.

## 9. Refuted, or an artifact of the mock

- **ENG-08 · A second phone never sees the food link because the food cache omits the columns.** Refuted sub-claim: the food screen reads the row from the server directly, not the cache, so lib/sync.ts and lib/localSchema.ts are not PR-08 hotspots. The rest of the finding is kept in GAP-15.
- **TNS-06 · The visit row shows no address.** Only this sub-claim is refuted: frame 05 draws the host on every row. The title-sanitising half is kept in GAP-10 and the n=1 half (a stranger's title beside a symptom) is restored in GAP-24.
- **JOR-02 · Show 'works until {date}' computed from the day added.** Refuted proposal: an iCloud link's 30 days run from when it was made, not pasted, so the date could lie. Same for VET-04's 'stated expiry day'. The finding is kept in PMD-7.
- **MOT-15 · A dead mark set when the owner's own open fails.** Not buildable: after opening a link the app cannot see what the host returned. Kept only as 'none in v1' in PMD-7.
- **DES-06 · Filtering History to kind video would drop private Drive links.** Wrong sub-claim: the host table sets kind video for Drive, so such a filter would keep them and still mislabel a Drive PDF. The finding is kept in WBC-2.
- **JOR-04 · §5.1 item 2 disagrees with frame 10.** They describe two surfaces (the record after Add, the sheet's preview) and do not disagree. The missing pending shape is kept in GAP-1.
- **MOT-12 · A VoiceOver user has no route to Remove at all.** Overstated: a long press exists under VoiceOver. The route is undiscoverable, not absent; kept in WBC-1, and the unreachable Undo is BRK-6.
- **ENG-09 · Redirects can only be read from the final response address.** Wrong for the recommended tool: the expo package's fetch supports manual redirects. The contract gap is kept in GAP-12.
- **TNS-04 · A 300 MB clip is pulled whole by the preview read.** Overstated: the 5 s timeout bounds the download. The missing size and type rules are kept in GAP-12.
- **MOT-06 · The toast is drawn on a dark ground against the daylight rule.** Mock artifact: the shipped snackbar is daylight and PR-04 uses it. The Undo eviction is kept in GAP-3.
- **MOT-13 · Measured hit-area gaps of 4pt and 35pt.** Mock pixels at 320px on an exploratory round, not points. Kept as a low build-note reminder in GAP-23.
- **SAM-07 · A thumbnail on the card reads as Culprit having the video.** Not reproduced; panel 1 understood 10 of 10 that the clip stays in Drive, and a Restricted clip has no thumbnail. Only the thumbnail's lifetime is kept, in PMD-7.
- **VET held list · The block has no unanswered-read state because it reads a local table.** Wrong: the visit-bound read throws on failure because null means 'no visit'. The failed-read rule is in BRK-2 and GAP-8.
- **ASC held list · No local-network purpose string is needed.** Incomplete: Expo's template allows local networking, so an owner-pasted NAS or router address could raise the local network alert. Covered by the host refusal in GAP-12.
- **JOR-11 · A Sunday log labelled 'today' in the share sheet.** Mock fixture slip, not a design claim. Listed for correction in MFU-6; the criterion gaps are kept in GAP-21.
- **ENG-16 · The phone contacts third-party hosts only on the owner's add.** Contradicted by the second-phone and back-online reads in the same lens's ENG-10. The R-4 content is kept in PMD-3.
- **DAT-09 · A linked meal may fold into a History run.** Withdrawn by the same lens's follow-up, which found a per-log mark has no row inside a folded run and that a link break only adds rows. The rule (a linked meal never folds) is in GAP-26, so the earlier conflict with the Vet lens is closed.
- **DES held list · History's day row carries a link count beside the photo count, and that holds under Principle 8.** Wrong premise: the shipped day header has no photo count and the render puts the mark on the log's row. Kept as BRK-7.
- **ASC-4 · The allowlist cohort is unaffected by the GA rule.** Wrong: the allowlist is per account, not per build, so an allowlisted account sees Links on the store binary. Kept as PMD-10.
- **Critic gap 1 · A refused link push is always re-armed or parked as parent-caused instead of quarantined.** Partly wrong: in the ordinary cycle the refusal is classified terminal; the parent-caused route applies only when the log lands mid-drain or is itself refused, plus a once-per-launch re-arm. The real collision is kept in BRK-3.
- **DESF-1 · Hold the removal's push until Undo lapses.** Sub-proposal not taken as the default: no shipped queue can hold a row, so it needs a new queue rule and a launch sweep. The reachable Undo it asked for is kept in BRK-6, and the mechanism difference is surfaced in conflicts.
- **JORF held list · A clipboard chip on Home as the cheaper shortcut.** Rejected by the lens itself: it would fire for any copied address on every return to Home, a daily nag on the intelligence surface. Not carried.

## 10. Method

`/design-critique`, full depth, kind `spec`. Nine isolated lenses (Designer, Motion & IA, Data, Dr. Chen, Jordan, Sam, Trust & Safety seated as `rls-privacy-reviewer`, Engineering with QA, App Store & Platform Compliance), one verifier per lens, a synthesis, a completeness critic, six follow-up reads and a final synthesis: 27 agents, none dropped, none empty. 137 first-pass findings: 118 confirmed, 18 plausible, 1 mock artifact, 0 refuted whole. The critic found 6 gaps, 7 findings wrongly dropped and 5 miscategorised; all were folded into the final synthesis. Every lens carried the PM's rulings (R-1 to R-3, D-L1 to D-L6, the delight ruling) as settled; the deliberation on [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178) and [CUL-3186](https://linear.app/projectnyx/issue/CUL-3186) was withheld until each lens had written its findings.

Renders: `scripts/design-critique/render.mjs` on the mock with `--frames ".ph"`, 46 shots, no page errors, no sideways scroll at 390. The mock is an exploratory round, so the build-ready contract was not run on it (see MFU-3 and G8).

**Limits.** Platform behaviour (the iOS paste alert, the system paste control, universal links, how App Review reads a dormant feature) is stated from platform knowledge and the repo, never from a device; every such claim is named in its finding and belongs to the device pass. The probe is one link. Owner-lens findings are predictions about how owners read the screens, never a measure of demand.
