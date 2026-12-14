# Links: attach what Culprit can't hold — Requirements

**Version:** 0.9 · DRAFT, discovery output, not build-ready until the PM rules §0.3 | **Last Updated:** 2026-12-14
**Project:** Linear, *Links: attach what Culprit can't hold* (alias *Links*). Discovery: [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178).
**Design authority:** `docs/culprit-links-mockups.html` round 1 (exploratory).
**Evidence:** the owner panel, `docs/links-panel-1-2026-12.md`; the video discovery of 2026-09-10 on [CUL-507](https://linear.app/projectnyx/issue/CUL-507) (draft PR #819).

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

Filled from the panel (§9): L2 the surfaces in v0.1, L3 where CUL-507 lives. L1 (rich versus host-only) is ruled by R-2 and stays drawn on the mock as the fallback.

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

Set by the panel and the PM: see §9 and decision L2.

## 3. Adding a link

1. *Add a video or link* opens a sheet: title *Add a video or link*, one line of help (*Paste a link from Google Drive, Dropbox, iCloud, YouTube or any website. The video stays where it is; Culprit keeps the link.*), one field, keyboard up.
2. A **Paste** chip shows when the clipboard holds a web address (`Clipboard.hasUrlAsync`, which does not read the clipboard). Tapping it reads the address. Research debt R-a: whether the read raises iOS's paste prompt; if it does, the chip stays and the prompt is accepted as the cost, or the chip is dropped for the field's own Paste menu.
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

## 5. On the record

- **Card:** thumbnail, title, then the site's glyph, site name and address host on one line (T-5). Private: the host card, *Opens in Drive · only people with access*. Offline at add: the host card plus *Saved. The preview shows when you're back online.*
- **Tap:** `Linking.openURL`. A Drive, Dropbox or YouTube address opens in its own app when installed (universal links), else Safari.
- **Hold:** an action sheet headed by the title and host: *Open in {host}*, *Copy link*, *Remove link*, Cancel.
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

**Event links:** a new table `event_links`, one row per link: `id`, `event_id` → `events` (cascade), `pet_id` → `pets` (cascade), `url`, `title`, `site_name`, `kind`, `preview_status`, `created_at`, `updated_at`, `deleted_at`. RLS: the owner of `pet_id`, all verbs. A same-pet guard trigger binds `pet_id` to the event's pet (the Class 11 lesson, CUL-2214; C-38 guards the parent). The local SQLite mirror adds `thumb_local_uri` (local only, never pushed). Removal sets `deleted_at` (synced, last write wins); the account deletion cascade removes the rows with the pet.

**Other surfaces:** per §9. A per-account library row (food, medication) cannot carry `pet_id`, so a library link is a column on its own row (`product_url` and its preview fields), not a row in `event_links`.

**Export:** the *Everything* depth of the data export (`docs/nyx-data-export-requirements.md`) adds a `links.csv`. The AI file lists that a link exists ("a video link on Google Drive") and leaves the address out (§6). A follow-up row, after GA.

## 8. Acceptance criteria (incidents, v0.1)

1. An owner can add a Google Drive, Dropbox, iCloud, YouTube or any `https` link to a saved vomit, stool or other photo-gated event from its screen, offline included.
2. A public link shows a preview with its title and real host; a private Drive link shows the host card and opens in Drive.
3. Add never waits on the preview; a failed preview never blocks the save.
4. Removing a link is one tap from its hold menu, with Undo; the toast says the video is untouched.
5. A link syncs to a second phone and shows there with its own preview read.
6. No engine, read, Ask, recap, report or analytics path reads `event_links` (a guard test over the readers).
7. A non-`http(s)` address cannot be saved; a `javascript:`, `file:` or app-scheme address is refused at the field and in the database (a CHECK).
8. With the `links` flag off, no screen shows the section and no path writes the table.

## 9. The owner panel and the surfaces

_(Written once the panel reports.)_
