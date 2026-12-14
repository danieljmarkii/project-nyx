# Links: attach what Culprit can't hold — Requirements

**Version:** 1.0 · discovery output. Milestone 1 (incidents) is build-ready once the PM rules D-L3 and D-L4; §2.2 waits on D-L1 | **Last Updated:** 2026-12-14
**Project:** Linear, *Links: attach what Culprit can't hold* (alias *Links*). Discovery: [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178).
**Design authority:** `docs/culprit-links-mockups.html` round 2 (exploratory, after the owner panel), published at https://claude.ai/artifact/5cd9yVNsy5u4E9JYuX5Dgw.
**Evidence:** the owner panel (the fourth synthetic round), `docs/links-panel-1-2026-12.md`; the video discovery of 2026-09-10 on [CUL-507](https://linear.app/projectnyx/issue/CUL-507) (draft PR #819).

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

### 0.3 Open for the PM (decision briefs on CUL-3178)

Rich versus host-only is ruled by R-2 and stays drawn on the mock as the fallback. Five briefs remain; the evidence for each is §9.

**D-L1 · Which surfaces get links in v0.1**
- **Deciding:** whether milestone 1 carries only incidents, or visits, medications and food too.
- **Options:** (a) incidents in v0.1, visits as milestone 2 straight after GA, food and medications parked until a real owner asks **(recommended: visits is the only extra surface with a real owner line behind it, and even there no seat reached for it before the frame showed it)**; (b) incidents and visits in v0.1; (c) every photo surface, the PM's first instinct.
- **Consequence:** (a) keeps the critical path at six rows; (b) adds a migration and a UI row before GA; (c) adds the per-account library columns and two privacy reviews. Food links drew an affiliate suspicion from both privacy seats.
- **Forecast:** (a) 6 rows, then 2 for visits; (b) 8 rows; (c) 11 rows.

**D-L2 · Where native video (CUL-507) lives**
- **Deciding:** whether CUL-507 moves into this project as its later rung.
- **Options:** (a) move it into a *Later · native video* milestone here, its start gated on links being used after GA **(recommended: one ladder in one place; 9 of 10 seats expected to pick the clip from Photos, which is CUL-507 rung 1's evidence)**; (b) leave it parked where it is.
- **Consequence:** (a) closes nothing and builds nothing; it moves a parked issue. D-V1 on CUL-507 stays open either way.

**D-L3 · Say who can see a link (privacy, kept list)**
- **Deciding:** what every card and the sheet say about who can open the clip, and about the vet report.
- **Options:** (a) the sheet's help line adds *Only you see it in Culprit. It isn't in the vet report.*; the rich card's meta line says *Anyone with the link can watch*; the private card says *Private in your Drive* **(recommended: 10 of 10 seats asked who can open the link, 6 of 10 thought the preview meant Culprit could see into their Drive, and a working preview really does mean the clip is open to anyone with the link)**; (b) revisit R-1 and print links in the vet report; (c) say nothing, as drawn.
- **Consequence:** (a) is copy only and lands in PR-04; (b) unseats R-1 and adds a report row and a cold read; (c) leaves the F6 misread in place.

**D-L4 · A removed link leaves nothing behind (privacy, kept list)**
- **Deciding:** whether removing a link scrubs its address from Culprit's servers.
- **Options:** (a) the removal that syncs (after Undo lapses) writes `url` and `title` empty with `deleted_at`, so the server keeps only that a link once existed **(recommended: §6 calls an address a key to the clip; a soft-deleted row keeping it contradicts that)**; (b) keep the address until the account is deleted, and say so in the privacy policy.
- **Consequence:** (a) makes `url` nullable when `deleted_at` is set, in PR-01's CHECK; (b) needs a privacy policy line and a Tier-2 doc edit.

**D-L5 · Telling two clips apart (better than the rule: T-2, dated 2026-12-14)**
- **Deciding:** how an owner tells clips apart when the preview names them badly or not at all.
- **The rule and what it protected:** T-2 (no typing beyond the paste) protects Principle 2. Its own revisit trigger was "owners attach several clips and cannot tell them apart"; 8 of 10 seats hit it, and a phone clip's Drive preview title is its file name (*IMG_4821.MOV*), not the drawn *Nyx coughing on the rug*.
- **Options:** (a) every card shows the day it was added (*Google Drive video · added Sun 13 Dec*), and the hold menu gains an optional *Rename*; nothing ever asks for a name **(recommended: no typing is required, so Principle 2 holds; Rename is there for the owner who wants it)**; (b) the date line only; (c) keep T-2 as written.
- **Consequence:** (a) adds one stored field (`label`, owner-written, wins over `title`) to PR-01 and a rename sheet to PR-04; (b) is copy only. A broken-link state (3 seats asked) needs a re-check that T-3 forbids; it stays out of v0.1 and is revisited at GA.

### 0.4 Team calls (the PM can reverse any)

| # | Call | Lens, and the option not taken |
|---|---|---|
| **T-1** | **The door lives on the saved record, not the log sheet.** | Designer, Principle 1: the clip is filmed in Camera and uploaded later, so asking at the moment of the event is asking for something that does not exist yet. Not taken: a link field in the log sheet. |
| **T-2** | **No typing beyond the paste.** No title field, no description. The preview names the link; a link with no preview is named by its host. | Designer, Principle 2. Not taken: an optional "What's in it?" label (revisit if owners attach several clips to one event and cannot tell them apart). |
| **T-3** | **The preview is read on the phone, once, when the link is added.** No server fetches a link. | Trust & Safety and Engineer. Not taken: an Edge Function unfurler (server-side request forgery surface, egress cost, and a server reading a URL the owner chose to keep private). |
| **T-4** | **Nothing reads what a link points to.** No AI, no engine, no count, no coverage line, no Signal, no Ask. | Data Scientist and Dr. Chen: the content behind a link is unknown to Culprit, n = 0. A link never changes "photo" or "no photo" for the per-incident read. Not taken: none considered. |
| **T-5** | **The full web address is always shown under a preview's title.** | Trust & Safety: a page's title is text a stranger wrote; the address is what the owner can check. |
| **T-6** | **Culprit never asks an owner to make a clip public.** A private Drive clip opens in the owner's own Drive app, signed in; its card says so. | Trust & Safety, and it follows from R-1: the only reader is the owner. |
| **T-7** | **Ships dark behind a beta flag, `links`**, then GA. | Engineer: lets the rows merge before or after the 1.2.0 cut without exposing a half-built surface, which keeps R-4 open. |

---

## 1. The job and the shape

**Job:** "I filmed my pet doing something a photo can't show. I want that clip on the record so I can find it again when I need it."

**v0.1 shape:** the owner keeps the clip where it already lives and pastes its link onto the incident. Culprit stores a web address, a title and a host, never the video. This is rung 0 of video. CUL-507's rung 1 (a clip Culprit stores) follows only if owners use rung 0.

**What changed since the September discovery.** CUL-507's discovery rejected "link out" (its direction A) because it meant *opening the Camera app or noting that a video exists*: the clip never entered the record. A pasted link is reachable from the record, so it meets the job's *document* and *surface later* verbs, which direction A failed. The cost the September team priced for rung 1 (a native build, a bucket, location stripping, a microphone permission) does not apply here.

## 2. The surfaces

### 2.1 Incidents (in v0.1; the PM's job)

Every event type whose leaf allows a photo (`hasPhoto`) gets a **Videos and links** section on the event screen (`app/event/[id].tsx`), under the read and above Notes. Empty, it is one dashed row: *Add a video or link*. With links, one card per link, newest last, then a quiet *Add another*.

Event types without a photo gate (meals, doses, weight, looks) get no section in v0.1. A meal with a link is a later question.

### 2.2 Other surfaces

Set by D-L1 (§0.3). The panel's evidence is in §9.2. Any surface the PM admits gets its add door drawn in a mock round before it is built: the round 1 food, medication and visit frames drew stored links with no door (F12).

## 3. Adding a link

1. The door reads *Paste a video link* (the panel read *Add a video or link* as a promise of a Photos picker, 9 of 10, F9). It opens a sheet: title *Add a video link*, help (*Paste a link from Google Drive, Dropbox, iCloud, YouTube or any website. The video stays where it is; Culprit keeps the link.* plus D-L3's line), one field, keyboard up.
2. A **Paste** chip shows when the clipboard holds a web address (`Clipboard.hasUrlAsync`, which does not read the clipboard). Tapping it reads the address. The chip hides once the field holds the clipboard's address (F19). Research debt R-a: whether the read raises iOS's paste prompt; if it does, the chip stays and the prompt is accepted as the cost, or the chip is dropped for the field's own Paste menu.
3. The address is accepted when it parses as `http` or `https` with a host. Anything else keeps *Add link* off and says why in one plain line. A bare host (`drive.google.com/...`) gets `https://` added.
4. The preview fills in under the field while it is read (§4). **Add link never waits for the preview.**
5. On add, the sheet closes and the card lands in the section. The section's add row moves below the card.

**Limits:** 2,048 characters per address; 10 links per event (a soft cap that says so, never a silent drop).

## 4. The preview (R-2)

**Read on the phone, once, at add time (T-3).** One GET of the address, 5 second timeout, first 512 KB of the body, no cookies, the app's normal user agent. Parsed for `og:title`, `og:site_name`, `og:image`, `og:type`, `og:video*`, then `<title>`. YouTube and Vimeo use their public oEmbed endpoints instead. A redirect to a sign-in page (Google, Dropbox, iCloud) is read as **private**: no preview, host card.

**Stored on the row:** the address, the title (capped at 200 characters, plain text, never markup), the site name, a kind (`video` · `page` · `unknown`, from `og:type`, oEmbed or the host table) and a preview status (`ok` · `private` · `none` · `pending`).

**The thumbnail stays on the phone.** The image is downloaded once into the app's cache and drawn from there; it is never uploaded to Culprit's storage. A second phone reads its own preview the first time it shows the card. A thumbnail that cannot be read falls back to the host card.

**The host table** (a constant, tested): Google Drive, Google Photos, Dropbox, iCloud, OneDrive, YouTube, Vimeo, and a generic web page. It gives the glyph and the fallback name (*Google Drive video*). Kind `video` when the host or the preview says so.

**Fallback (L1 option b, drawn on the mock).** If the preview reader proves too complex or too fragile at build, the host card alone ships, and the stored fields stay so the preview can return without a migration.

**Research debt, checked by the preview row, never assumed:**
- R-b: which of the listed hosts serve open-graph tags or oEmbed to a plain GET for a public link, and what a private link returns. Recorded as a fixture per host.
- R-c: whether an iCloud link copied from the Photos app expires (Apple has said 30 days). If it does, the sheet says so for that host.
- R-d: whether a Google Drive thumbnail URL is signed and short-lived (another reason it is cached, not stored).
- R-e (from the panel's verifier, A10): how often a link copied from Drive's Share menu is public at all. A new Drive file is Restricted by default, so the private host card may be the common Drive case and the rich card the rare one. If R-b and R-e show the rich card rarely fires on Drive, PR-03 reports it and R-2's fallback is weighed again before PR-04.

## 5. On the record

- **Card:** thumbnail, title, then the site's glyph, site name and address host on one line (T-5), and where it opens (*Opens in Drive*). No play glyph on the thumbnail: it promised in-app playback to 10 of 10 seats (F10a); the out-arrow the host card uses marks both. Private: the host card, *Opens in Drive* plus D-L3's access line (*only people with access* left 5 of 10 seats unsure who it covers, F5b). Offline at add: the host card plus *Saved. The preview shows when you're back online.*
- **Tap:** `Linking.openURL`. A Drive, Dropbox or YouTube address opens in its own app when installed (universal links), else Safari.
- **Hold:** an action sheet headed by the title and host, with a message line *Remove takes the link off this log. The video stays in {host}.* (10 of 10 seats feared the red *Remove link* deleted the clip until the toast said otherwise, F7): *Open in {host}*, *Copy link*, *Remove link*, Cancel.
- **Remove:** no confirm; a toast with Undo, *Link removed. The video is still in Drive.* (the host named). The one reversal (C-20).
- **History:** the day row gains a link glyph and a count beside the photo count. The glyph is a fact, not a door.
- **The event's Remove** (deleting the event) names links when it has them: *…and its 2 links. The videos stay where they are.*

## 6. What a link never does

- Never read by an engine, an AI read, Ask, the Signal, the recap, a coverage line or a count (T-4).
- Never printed in the vet report in v0.1 (R-1), and nothing on screen claims it is.
- Never sent to analytics, crash reports or logs: an address can be a key that opens the clip for anyone who holds it.
- Never fetched by a Culprit server (T-3).
- Never auto-played, embedded or played inside Culprit.
- Never gated: links are free, always (Pets > $).

## 7. Data

**Event links:** a new table `event_links`, one row per link: `id`, `event_id` → `events` (cascade), `pet_id` → `pets` (cascade), `url`, `title`, `site_name`, `kind`, `preview_status`, `created_at`, `updated_at`, `deleted_at`, plus `label` if D-L5 (a) is ruled. D-L4 (a) makes `url` and `title` empty on a synced removal. RLS: the owner of `pet_id`, all verbs. A same-pet guard trigger binds `pet_id` to the event's pet (the Class 11 lesson, CUL-2214; C-38 guards the parent). The local SQLite mirror adds `thumb_local_uri` (local only, never pushed). Removal sets `deleted_at` (synced, last write wins); the account deletion cascade removes the rows with the pet.

**Other surfaces:** per §9. A per-account library row (food, medication) cannot carry `pet_id`, so a library link is a column on its own row (`product_url` and its preview fields), not a row in `event_links`.

**Export:** the *Everything* depth of the data export (`docs/nyx-data-export-requirements.md`) adds a `links.csv`. The AI file lists that a link exists ("a video link on Google Drive") and leaves the address out (§6). A follow-up row, after GA.

## 8. Acceptance criteria (incidents, v0.1)

1. An owner can add a Google Drive, Dropbox, iCloud, YouTube or any `https` link to a saved vomit, stool or other photo-gated event from its screen, offline included.
2. A public link shows a preview with its title and real host; a private Drive link shows the host card and opens in Drive.
3. Add never waits on the preview; a failed preview never blocks the save.
4. Removing a link is one tap from its hold menu, with Undo; the hold menu and the toast both say the video is untouched.
5. A link syncs to a second phone and shows there with its own preview read.
6. No engine, read, Ask, recap, report or analytics path reads `event_links` (a guard test over the readers).
7. A non-`http(s)` address cannot be saved; a `javascript:`, `file:` or app-scheme address is refused at the field and in the database (a CHECK).
8. With the `links` flag off, no screen shows the section and no path writes the table.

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
