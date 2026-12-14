# Links: attach what Culprit can't hold — Requirements

**Version:** 1.1 · discovery output, after the PM's round 2 rulings (D-L1, D-L3, D-L4, D-L5) and owner panel 2. Incidents, meals and the food library are build-ready; the two retrieval rows wait on D-L6 | **Last Updated:** 2026-12-14
**Project:** Linear, *Links: attach what Culprit can't hold* (alias *Links*). Discovery: [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178).
**Design authority:** `docs/culprit-links-mockups.html` round 3 (exploratory, after the PM's rulings; rounds 1 and 2 left the page, git `a60ef987d`), published at https://claude.ai/artifact/5cd9yVNsy5u4E9JYuX5Dgw.
**Evidence:** owner panels 1 and 2 (the fourth and fifth synthetic rounds), `docs/links-panel-1-2026-12.md` and `docs/links-panel-2-2026-12.md`; the competitive sweep, `docs/research/2026-12-links-competitive-sweep.md`; the video discovery of 2026-09-10 on [CUL-507](https://linear.app/projectnyx/issue/CUL-507) (draft PR #819).

---

## 0. Decision record

### 0.1 What the PM asked (2026-12-14)

> "I found myself recording a video of my cat and wish that I could attach that video to an event like a vomit, stool or other incidents. Photos are great. But videos can tell another story. As a PM.. I don't know that we want to officially support a video upload… I can imagine a way that we'd allow a user to attach a link to an event… anywhere there's a pathway to attach an image also being a pathway to attach a link… the food library. Maybe the links that are commonly attached there are direct links to the food itself… Think of something like this as like.. v0.1. If users love it and find value from it I could imagine a world where these videos are supported in Culprit."

### 0.2 PM rulings at kickoff

| # | Ruling | In the PM's words |
|---|---|---|
| **R-1** | **A link is for the owner, in the app.** The vet report does not print links in v0.1. | Chose "Just me, in the app". |
| **R-2** | **Rich previews are the proposal**; host-only recognition is the fallback if previews prove too complex. | "I honestly like the concept of previews better… Let's mock up previews w/ the option to host only if it proves too complex." |
| **R-3** | **Surfaces go to an owner panel first.** | "Let's do a round of discovery and ask some of our pet owner personas." |
| **R-4** | **Dispatch-ready now; before or after 1.2.0 is called later.** | "Let's get this ready to dispatch and we'll make a call later on whether it's before or after 1.2.0." |

**Round 2 rulings (2026-12-14, on the five briefs of v1.0; the briefs' text is in git at `a60ef987d`):**

| # | Ruling | In the PM's words |
|---|---|---|
| **D-L1** | **Incidents and food in v1: the meal record and the food library.** Panel 2 was asked to weigh in on incidents first versus both (§9.4). | "Let's go w/ incidents and food (both food intake events and library) for v1… I don't have a strong preference there. So let's maybe interview some of the pet owner personas and get their feedback." |
| **D-L3** | **(c) No line about who can see a link, anywhere; instead, adding one tells the owner where it will be at the vet.** | "Not sure that I'm super worried about this.. maybe we can prompt user behavior saying something like.. pull up this if you'd like the next time you're at the vet." |
| **D-L4** | **(a) A synced removal empties `url` and `title`;** the server keeps only that a link once existed. | "Let's go w/ your recommendation." |
| **D-L5** | **(a) Every card shows the day it was added; the hold menu offers an optional Rename.** T-2 is amended to match. | "Let's also go w/ your recommendation." |

### 0.3 Open for the PM (decision briefs on CUL-3178)

**D-L2 · Where native video (CUL-507) lives** (re-explained; the PM asked)
- **Deciding:** only where a parked issue sits. Links are rung 0 of video; [CUL-507](https://linear.app/projectnyx/issue/CUL-507) is rung 1, the day Culprit stores the clip itself. Today it sits alone in the backlog. Nothing gets built either way.
- **Options:** (a) move it into this project as a *Later · native video* milestone, started only if owners use links after GA **(recommended: the next step of this ladder lives where the evidence for it will collect; 9 of 10 panel 1 seats expected to pick a clip from Photos, which is rung 1's case)**; (b) leave it parked where it is.
- **Consequence:** (a) moves one issue and adds one empty milestone; (b) changes nothing.

**D-L6 · Getting back to a clip at the vet** (scope, kept list)
- **Deciding:** which retrieval surfaces join the project. Mock round 3, *Getting back to it at the vet*, draws them side by side.
- **Options:** (A) a *To show the vet* block on the visit page's Booked and Today faces, every log with a link since the last visit, one tap to the clip; (B) a *With a video link* row in History's *Show only* sheet; (C) a Clips shelf on the Pet tab. **Recommended: A and B, not C.** They do different jobs: A is the moment and needs a booking, B is the tool and works with none. C is a gallery of mostly blank tiles, because a private clip has no thumbnail. Panel 2 walked both: 5 of 5 on each (§9.4). On the Booked face the block sits near *Send the vet report*, and all 5 path A seats asked whether the report carries the clips (P5-F11, plausible); PR-09 draws it on a true Booked face before build. 4 runs wanted to keep a clip off the list (P5-F9, plausible, no voice line).
- **Consequence:** A and B add two UI rows after the incident UI; the D-L3 toast points at A with a booking and at B without one, so ruling out A or B changes one toast line.
- **Forecast:** 2 rows.

### 0.4 Team calls (the PM can reverse any)

| # | Call | Lens, and the option not taken |
|---|---|---|
| **T-1** | **The door lives on the saved record, not the log sheet.** | Designer, Principle 1: the clip is filmed in Camera and uploaded later, so asking at the moment of the event is asking for something that does not exist yet. Not taken: a link field in the log sheet. |
| **T-2** | **No typing beyond the paste.** No title field, no description. The preview names the link; a link with no preview is named by its host. **Amended by D-L5 (a):** an optional Rename, never asked for. | Designer, Principle 2. Not taken: a required label. |
| **T-3** | **The preview is read on the phone, once, when the link is added.** No server fetches a link. | Trust & Safety and Engineer. Not taken: an Edge Function unfurler (server-side request forgery surface, egress cost, and a server reading a URL the owner chose to keep private). |
| **T-4** | **Nothing reads what a link points to.** No AI, no engine, no count, no coverage line, no Signal, no Ask. | Data Scientist and Dr. Chen: the content behind a link is unknown to Culprit, n = 0. A link never changes "photo" or "no photo" for the per-incident read. Not taken: none considered. |
| **T-5** | **The full web address is always shown under a preview's title.** | Trust & Safety: a page's title is text a stranger wrote; the address is what the owner can check. |
| **T-6** | **Culprit never asks an owner to make a clip public.** A private Drive clip opens in the owner's own Drive app, signed in; its card says so. | Trust & Safety, and it follows from R-1: the only reader is the owner. |
| **T-7** | **Ships dark behind a beta flag, `links`**, then GA. | Engineer: lets the rows merge before or after the 1.2.0 cut without exposing a half-built surface, which keeps R-4 open. |
| **T-8** | **The door follows the symptom, not the camera.** Every symptom type, *Other*, and meals get the section; v1.0's `hasPhoto` gate left out cough and sneeze, the two symptoms a clip shows best. | Designer and Dr. Chen (a cough is heard and seen, never photographed). Not taken: `hasPhoto`. |
| **T-9** | **One link per food in the library**, kept as columns on the food's own row. | Engineer and Data Scientist: the job is *the food's own page*, one per food, and a library row has no pet, so a child table would break the rule that every new table carries `pet_id`. Not taken: a `food_item_links` table. |

**Drawn in round 3 for the PM's reaction (taste, kept list; not ruled):** the return chip, the card that develops, the haptic tick on Add, and Share to Culprit as a later rung (§5.1).

---

## 1. The job and the shape

**Job:** "I filmed my pet doing something a photo can't show. I want that clip on the record so I can find it again when I need it."

**v0.1 shape:** the owner keeps the clip where it already lives and pastes its link onto the incident. Culprit stores a web address, a title and a host, never the video. This is rung 0 of video. CUL-507's rung 1 (a clip Culprit stores) follows only if owners use rung 0.

**What changed since the September discovery.** CUL-507's discovery rejected "link out" (its direction A) because it meant *opening the Camera app or noting that a video exists*: the clip never entered the record. A pasted link is reachable from the record, so it meets the job's *document* and *surface later* verbs, which direction A failed. The cost the September team priced for rung 1 (a native build, a bucket, location stripping, a microphone permission) does not apply here.

## 2. The surfaces

### 2.1 Incidents (in v0.1; the PM's job)

Every symptom type, *Other* and meals (T-8) get a **Videos and links** section on the event screen (`app/event/[id].tsx`): on a symptom under the read and above Notes, on a meal between Intake and Notes. Empty, it is one dashed row: *Paste a video link*. With links, one card per link, newest last, then a quiet *Add another*. Doses, weight, check-ins and looks get none in v1.

### 2.2 Food (D-L1)

- **The meal record** is an event, so it takes the same section and the same table as an incident. On a meal the clip is evidence: a refusal is often a health sign (the intake invariant), and the intake chip records it while the clip shows it. Nothing reads the clip (T-4); a meal with a clip is never softened to *picky* anywhere.
- **The food library** (`app/food/[id].tsx`) gets one **Link** under the photos (T-9): the food's own page. Empty, its door reads *Paste a link* and the sheet is titled *Add a link*; with one, a card, and the hold menu offers *Open*, *Replace*, *Copy link*, *Remove link*. The card opens the address exactly as pasted: Culprit adds no store, no price, no referral tag and no tracking to it (§6), because both privacy seats in panel 1 read a food link as an affiliate link.
- **Not in v1:** medications, visits, Vet files. Panel 1's evidence is §9.2; any of them returns through a mock round that draws its door first.

### 2.3 Getting back to a clip (D-L6)

- **(A) The visit page.** A *To show the vet* block under *Worth raising* on the Booked and Today faces: every log for this pet with a live link since the last saved visit (or the last 90 days when there is none), newest first, each row the log's type and day, then the link's label; a link with no label shows the opening of the log's note, else the file name or host (P5-F7: 10 of 10 could not match an unnamed private clip to what it showed). One tap opens the clip (`Linking.openURL`), not the log; hold opens the log. Absent when there are none, never an empty state. Read from the local table, offline included.
- **(B) History's filter.** *Show only* gains *With a video link* under the section heading, which reads *Photos, notes and links* while the flag is on (P5-F13), with its count like its neighbours; the pill names it. A filtered row opens the log, where the card is one more tap.
- **The prompt (D-L3).** On add, once, a toast: with a booking in the next 14 days, *Added. It'll be on {weekday}'s visit, for you to show the vet.* (P5-F4: 10 of 10 could not tell whether *ready to show the vet* meant sent); without one, *Added. At the vet, find it in History under With a video link.* Never again for that link, never a nudge.

## 3. Adding a link

1. The door reads *Paste a video link* (the panel read *Add a video or link* as a promise of a Photos picker, 9 of 10, F9). It opens a sheet: title *Add a video link*, help (*Paste a link from Google Drive, Dropbox, iCloud, YouTube or any website. The video stays where it is; Culprit keeps the link.* no line about who can see it, D-L3), one field, keyboard up.
2. A **Paste** chip shows when the clipboard holds a web address (`Clipboard.hasUrlAsync`, which does not read the clipboard). Tapping it reads the address. The chip hides once the field holds the clipboard's address (F19). Research debt R-a: whether the read raises iOS's paste prompt; if it does, the chip stays and the prompt is accepted as the cost, or the chip is dropped for the field's own Paste menu.
3. The address is accepted when it parses as `http` or `https` with a host. Anything else keeps *Add link* off and says why in one plain line. A bare host (`drive.google.com/...`) gets `https://` added.
4. The preview fills in under the field while it is read (§4). **Add link never waits for the preview.**
5. On add, the sheet closes, a light haptic ticks, and the card lands in the section, developing from the host card into the preview (§5.1). The D-L3 prompt shows once (§2.3). The section's add row moves below the card.

**Limits:** 2,048 characters per address; 10 links per event (a soft cap that says so, never a silent drop).

## 4. The preview (R-2)

**Read on the phone, once, at add time (T-3).** Outside evidence: iMessage builds previews on the sending device for the same reason, and server-built previews were shown to leak the reader's address (the competitive sweep, pattern 3). One GET of the address, 5 second timeout, first 512 KB of the body, no cookies, the app's normal user agent. Parsed for `og:title`, `og:site_name`, `og:image`, `og:type`, `og:video*`, then `<title>`. YouTube and Vimeo use their public oEmbed endpoints instead. A redirect to a sign-in page (Google, Dropbox, iCloud) is read as **private**: no preview, host card.

**Stored on the row:** the address, the title (capped at 200 characters, plain text, never markup), the site name, a kind (`video` · `page` · `unknown`, from `og:type`, oEmbed or the host table) and a preview status (`ok` · `private` · `none` · `pending`).

**The thumbnail stays on the phone.** The image is downloaded once into the app's cache and drawn from there; it is never uploaded to Culprit's storage. A second phone reads its own preview the first time it shows the card. A thumbnail that cannot be read falls back to the host card.

**The host table** (a constant, tested): Google Drive, Google Photos, Dropbox, iCloud, OneDrive, YouTube, Vimeo, and a generic web page. It gives the glyph and the fallback name (*Google Drive video*). Kind `video` when the host or the preview says so.

**Fallback (L1 option b, drawn on the mock).** If the preview reader proves too complex or too fragile at build, the host card alone ships, and the stored fields stay so the preview can return without a migration.

**Research debt, checked by the preview row, never assumed:**
- R-b: which of the listed hosts serve open-graph tags or oEmbed to a plain GET for a public link, and what a private link returns. Recorded as a fixture per host.
- R-c: whether an iCloud link copied from the Photos app expires (the competitive sweep found it reported at 30 days, unverified). If it does, the sheet says so for that host.
- R-d: whether a Google Drive thumbnail URL is signed and short-lived (another reason it is cached, not stored).
- R-e (from the panel's verifier, A10): how often a link copied from Drive's Share menu is public at all. A new Drive file is Restricted by default, so the private host card may be the common Drive case and the rich card the rare one. If R-b and R-e show the rich card rarely fires on Drive, PR-03 reports it and R-2's fallback is weighed again before PR-04.

## 5. On the record

- **Card:** thumbnail, the owner's label if renamed else the title, then the site's glyph, site name and where it opens (*Google Drive · opens in Drive*), then *Added {weekday} {day} {month}* (D-L5), with the file name before it when a label leads. The address host stays visible (T-5). No play glyph on the thumbnail: it promised in-app playback to 10 of 10 seats (F10a); the out-arrow marks both cards. Private: the host card, *Google Drive video · Opens in Drive · added {date}*, and no access line (D-L3). Offline at add: the host card plus *Saved. The preview shows when you're back online.*
- **Tap:** `Linking.openURL`. A Drive, Dropbox or YouTube address opens in its own app when installed (universal links), else Safari.
- **Hold:** an action sheet headed by the title and host, with a message line *Remove takes the link off this log. The video stays in {host}.* (10 of 10 seats feared the red *Remove link* deleted the clip until the toast said otherwise, F7): *Open in {host}*, *Rename*, *Copy link*, *Remove link*, Cancel. **Rename** opens a one-field sheet, *Only in Culprit. The file in {host} keeps its name.*, empty, never prefilled; clearing it returns the title.
- **Remove:** no confirm; a toast with Undo, *Link removed. The video is still in Drive.* (the host named). The one reversal (C-20). When the removal syncs, after Undo lapses, `url`, `title` and `label` are emptied (D-L4).
- **History:** the day row gains a link glyph and a count beside the photo count. The glyph is a fact, not a door.
- **The event's Remove** (deleting the event) names links when it has them: *…and its 2 links. The videos stay where they are.*

### 5.1 The moments (drawn in round 3; taste, for the PM's reaction)

1. **The return chip.** When the app returns to the foreground on a record with the section, and `Clipboard.hasUrlAsync` says the clipboard holds a web address the record lacks, a chip offers it once: *Add the link you copied?* with the host and *Add*. Dismissed or used, it does not return for that address. `hasUrlAsync` does not read the clipboard, so iOS shows its paste prompt only on the tap (R-a checks this).
2. **The card develops.** It appears at once as the host card (the link is saved), then the preview fades up through it once, never looping (Principle 9: the record moving). Reduce Motion swaps without the fade. The placeholder-first pattern is Apple's own guidance for link previews (sweep, pattern 2).
3. **One tick.** The light haptic the app already uses on a confirmed save, on Add only.
4. **Share to Culprit (later rung, not v1).** A share extension so Drive's share sheet sends the link straight to a log, the latest one preselected (Todoist and Raindrop do this). It needs a native build step (a config plugin, not ejection), so it waits until links are used.

## 6. What a link never does

- Never read by an engine, an AI read, Ask, the Signal, the recap, a coverage line or a count (T-4).
- Never printed in the vet report in v0.1 (R-1), and nothing on screen claims it is.
- Never sent to analytics, crash reports or logs: an address can be a key that opens the clip for anyone who holds it.
- Never fetched by a Culprit server (T-3).
- Never auto-played, embedded or played inside Culprit.
- Never gated: links are free, always (Pets > $). The sweep found competitors that put clips behind a paywall (WagWatch, Sereno); this line is the difference.
- Never rewritten: a food link opens exactly as pasted, with no store, price, referral tag or tracking added.
- Never presented as sent: no copy says the vet has, will get or can see a link (R-1).

## 7. Data

**Event links:** a new table `event_links`, one row per link: `id`, `event_id` → `events` (cascade), `pet_id` → `pets` (cascade), `url`, `title`, `site_name`, `kind`, `preview_status`, `created_at`, `updated_at`, `deleted_at`, and `label` (owner-written, 80 characters, wins over `title`; D-L5). `url` is nullable only when `deleted_at` is set (a CHECK): a synced removal empties `url`, `title` and `label` (D-L4). RLS: the owner of `pet_id`, all verbs. A same-pet guard trigger binds `pet_id` to the event's pet (the Class 11 lesson, CUL-2214; C-38 guards the parent). The local SQLite mirror adds `thumb_local_uri` (local only, never pushed). Removal sets `deleted_at` (synced, last write wins); the account deletion cascade removes the rows with the pet.

**Food library:** columns on `food_items` (per account; T-9): `link_url`, `link_title`, `link_site_name`, `link_preview_status`, `link_added_at`. Covered by the row's existing owner RLS and the account deletion purge; Remove empties all five. Its own migration PR, like every schema change.

**Export:** the *Everything* depth of the data export (`docs/nyx-data-export-requirements.md`) adds a `links.csv`. The AI file lists that a link exists ("a video link on Google Drive") and leaves the address out (§6). A follow-up row, after GA.

## 8. Acceptance criteria (incidents, v0.1)

1. An owner can add a Google Drive, Dropbox, iCloud, YouTube or any `https` link to a saved symptom, *Other* or meal record from its screen (cough and sneeze included), offline included.
2. A public link shows a preview with its title and real host; a private Drive link shows the host card and opens in Drive.
3. Add never waits on the preview; a failed preview never blocks the save.
4. Removing a link is one tap from its hold menu, with Undo; the hold menu and the toast both say the video is untouched.
5. A link syncs to a second phone and shows there with its own preview read.
6. No engine, read, Ask, recap, report or analytics path reads `event_links` (a guard test over the readers).
7. A non-`http(s)` address cannot be saved; a `javascript:`, `file:` or app-scheme address is refused at the field and in the database (a CHECK).
8. With the `links` flag off, no screen shows the section, the visit block, the filter row or the food link, and no path writes the table or the columns.
9. Every card shows the day it was added; Rename sets a label that leads the card and syncs; clearing it restores the title.
10. A synced removal leaves no address, title or label on the server (a test over the push).
11. Adding a link shows the D-L3 prompt once, naming the visit when one is booked within 14 days, else History.
12. (D-L6, if ruled) the visit page's *To show the vet* lists every live link since the last visit and opens the clip in one tap; History's *With a video link* row filters to logs with a live link, with a true count.
13. A food holds at most one link; it opens exactly as pasted.

## 9. The owner panel and the surfaces

**Round:** `docs/links-panel-1-2026-12.md`, 5 seats × 2 runs on mock round 1, one isolated verifier, 2026-12-14. Every finding is L1 or L2: a prediction about how owners will read the screens, never a measure of demand.

### 9.1 What held and what moved

- **The model of a link holds.** TB1 10 of 10: the clip stays in Drive and Culprit keeps the link. TB4 10 of 10 read the private card right and none thought they had to make a clip public (T-6 holds). No pre-registered decision rule fired.
- **Who can see it is the open question owners ask first.** Unprompted on the add sheet, 10 of 10 asked who can open the link; all 10 guessed a link would travel to the vet. 6 of 10 read the rich preview as Culprit seeing into their Drive. → D-L3.
- **A removed link's address stayed on the server** under soft delete (verifier, from the spec). → D-L4.
- **Titles.** The drawn title was unearned (a phone clip previews as its file name) and 8 of 10 could not tell two untitled cards apart. → D-L5.
- **Team calls applied in this version** (Designer and Trust & Safety lenses; the PM can reverse any): the door reads *Paste a video link* (F9); the hold menu says the clip stays in its host (F7); the rich card drops the play glyph and says where it opens (F10a); the Paste chip hides once used (F19).
- **Discounted as stimulus artifacts:** the "Today" date on a day-old log, screen 04 repeating screen 01, `.example` addresses, a wrong weekday, typed titles on host cards, stripped medication and visit frames (A1 to A14). Mock round 2 fixes them.

### 9.2 Surfaces

| Surface | Seats | Real owner line behind the need | Level | Read |
|---|---|---|---|---|
| Clips on incidents | 8 very likely, 2 occasional | "Photos": a photo or video on an entry or sent to the vet shows what words cannot (A 25 · C 5) | L2 | In v0.1 (the PM's job) |
| Clinic portal and the clip shown, on visits | 10 and 8, both after the visit frame showed them | "Everything in one place … several clinic portals" (A 62 · C 7) | L2, frame-prompted | Meets the rule as written; D-L1 recommends milestone 2 |
| Pharmacy refill, on medications | 10, after the frame | "Refills ordered in a few taps" (A 20 · C 43), which is ordering in an app, not a link | L2 need, L1 mechanism | Park |
| Food reorder or retailer page | 7, after the frame; both privacy seats would remove it as a likely affiliate link | none for the link; the objection is backed by "Adverts and selling" (A 8 · C 19) | L1 | Park; if ever built, the owner adds it, never Culprit |
| Lab results and vet PDFs | 8, unaided | "A fuller record" (A 15 · C 4) | L2 | Already served by Vet files (HIDDEN); a discoverability question, not a links one |
| Insurance, how-to videos, articles, a shared folder, maker or recall pages | 1 to 5 | none | L1 | Not recommended |

### 9.3 What the round cannot tell

Whether owners go back to a saved log hours later to add a clip (the walk delivered them there), anything about iCloud Photos links (every card used Drive), how hosts really answer a preview (R-b, R-e), and anything about demand.

### 9.4 Panel 2: food and getting back to a clip

**Round:** `docs/links-panel-2-2026-12.md`, the same 5 seats, 10 runs on mock round 3 plus a clean 5-run rerun of the unaided screens, one isolated verifier, 2026-12-14. The main sheets leaked the walk into the unaided questions, so only the rerun scores them (§2.0 there). Every finding is L1 or L2.

- **Food (D-L1).** Unaided, 0 of 5 reached for a link on a meal or a food (one reorder link, a card echo). On the meal, 5 of 5 reached for a photo of the bowl, which a meal record does not take (P5-F2, L2 through the *Photos* row). No food door was misread; the food scope rule did not fire, and the PM's ruling stands. No real owner line asks for a link on a food.
- **The door.** *Paste a video link* read right in 10 of 10 (panel 1 had 9 of 10 expecting a Photos picker); 9 of 10 still asked to pick the clip from Photos (P5-F3), rung 1's evidence.
- **The toast.** 0 of 10 thought the vet receives the clip, and 10 of 10 could not tell whether *ready to show the vet* meant sent. Reworded as a team call (§2.3). One run would open the clip's Drive sharing for the vet (P5-F5, plausible, privacy): evidence on D-L3 (c), for the PM.
- **Retrieval (D-L6).** Path A, the visit page: 5 of 5. Path B, History's filter: 5 of 5, first step unaided. 0 of 10 thought the clip plays in Culprit. Both are upper bounds: the narration opened the right surface for every seat.
- **Team calls from the round:** the meal frame draws *Refused* for a sniff and walk away (the mock had drawn *Picked*, the softening the intake invariant forbids); the toast names who acts; an unnamed clip's visit row carries the log's note; the sheet heading names links.
- **What it cannot tell:** demand; unaided reach beyond M = 5; how an owner reads a food link they really added (the stimulus dated it before the screen that showed none); the block on a true Booked face; a real exam room's signal and sign-in.
