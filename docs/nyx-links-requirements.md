# Clips and links: attach what a photo can't show — Requirements

**Version:** 1.6 · *Log it now* in the *Add to which log?* sheet, always the pre-pick (CUL-3247, CUL-3250): §0.2, §3.3, criterion 15; 1.5 · the holder id is once per install and account (C7, from migration 132's privacy review); 1.4 · the PM's picks at the build-ready round (PR-12): the five visual choices, the History edit, and six calls from the light critique of the phone clip frames | **Last Updated:** 2026-12-17
**Project:** Linear, *Links: attach what Culprit can't hold* (alias *Links*). Discovery: [CUL-3178](https://linear.app/projectnyx/issue/CUL-3178). Review: [CUL-3213](https://linear.app/projectnyx/issue/CUL-3213).
**Design authority:** `docs/culprit-links-mockups.html`, round 5, **build ready**, published at https://claude.ai/artifact/5cd9yVNsy5u4E9JYuX5Dgw. It is the authority for every screen row; the repo file wins on divergence. Rounds 3 and 4 are in git at `f4beefd8c`; the options the PM did not take are at `d3f28d40f`.
**Evidence:** the product team's review, `docs/links-critique-2026-12.md` (🧊; its ids, BRK / GAP / WBC / G, are cited inline); owner panels 1 and 2, `docs/links-panel-1-2026-12.md` and `docs/links-panel-2-2026-12.md`; the competitive sweep, `docs/research/2026-12-links-competitive-sweep.md`; the video discovery of 2026-09-10 on [CUL-507](https://linear.app/projectnyx/issue/CUL-507).

---

## 0. Decision record

### 0.1 What the PM asked

2026-12-14:

> "I found myself recording a video of my cat and wish that I could attach that video to an event like a vomit, stool or other incidents. Photos are great. But videos can tell another story. As a PM.. I don't know that we want to officially support a video upload… I can imagine a way that we'd allow a user to attach a link to an event… anywhere there's a pathway to attach an image also being a pathway to attach a link… the food library."

2026-12-16, after the team review:

> "I want.. incredible cutting edge UX and design. Let's put that first."

### 0.2 PM rulings

| # | Ruling | Date, and the PM's words |
|---|---|---|
| **R-1** | **A clip or a link is for the owner, in the app.** The vet report prints neither in v1. | 2026-12-14. "Just me, in the app". |
| **R-2** | **Rich previews are the proposal for links;** the plain host card is the fallback, and after the review it is also the base state (§4). | 2026-12-14. |
| **R-4** | **The build likely starts ahead of the store cut.** | 2026-12-15. "We're likely kicking off ahead of 1.2.0". |
| **D-L1** | **Surfaces: symptoms, *Other*, meals, and the food library** (one link per food). | 2026-12-14. |
| **D-L3** | **(c) No line about who can see a link;** adding one says once where it will be at the vet. | 2026-12-14. |
| **D-L4** | **(a) A removed link leaves no address, title or label on the server.** | 2026-12-14. |
| **D-L5** | **(a) Every card shows the day it was added; an optional name, never asked for.** | 2026-12-14. |
| **D-L6** | **Retrieval is A and B:** the visit page's *To show the vet* block and History's filter row. No Clips shelf. | 2026-12-14. |
| **D-V1** | **Two doors.** *Choose a video* copies a clip from Photos into the app on this phone, where it plays in place; Culprit's servers never hold it. *Or paste a link* stays, for clips that live elsewhere. | 2026-12-16. "yes on both doors". Unseats the working assumption of 2026-12-15 that video was out for storage cost: nothing is uploaded, so there is none. |
| **D-V2** | **Share to Culprit moves up, and a copied link is offered on Home.** One *Add to which log?* sheet serves both. **This replaces the return chip** ruled in on 2026-12-14. | 2026-12-16. "I'll take your recommendation here". |
| **L1** | **A *Log it now* row in the *Add to which log?* sheet** (§3.3). A clip usually comes before its log, and a pre-picked latest log filed a filmed vomit on that morning's meal in one tap, with no vomit log to count it. [CUL-3247](https://linear.app/projectnyx/issue/CUL-3247), option (a). | 2026-12-17. |
| **L2** | ***Log it now* is always the pre-picked row** (§3.3). The sheet cannot see what a clip shows, so a new episode is never filed on an earlier log in one tap. Unseats L1's same-day exception and D-V2's *the latest picked*; the counted route still holds. [CUL-3250](https://linear.app/projectnyx/issue/CUL-3250), option (b). | 2026-12-17. |
| **D-V3** | **The private link card is redrawn:** the owner's own note leads until they name it, a visible ⋯ menu, Undo left where the card was. | 2026-12-16. "I'll take your recommendation here". |
| **P1** | **The visit block: one row per item, numbered when a log has several; six rows, then *All N*.** | 2026-12-16, at the build-ready round. "Let's go w/ all of your recommendations." |
| **P2** | **The food link saves with the food's form** (§2.2). | 2026-12-16. |
| **P3** | **Lettered tiles, never a host's logo or a fetched favicon** (§4.2). | 2026-12-16. |
| **P4** | **A fetched title is marked *From the page:*** (§5.1). | 2026-12-16. |
| **P5** | **The ⋯ opens the bottom action sheet** (§5.2). | 2026-12-16. |
| **H** | **A meal or a run never folds over a live video or link:** the History spec's row table, v1.18. | 2026-12-16. |
| **C1** | **Each install carries an opaque holder id** (§7.1), so a marker can truthfully say *On your other iPhone*. Unseats T-15's "kind only" as the whole answer: the kind stays, the id is added, and neither carries a name. | 2026-12-16. |
| **C2** | **A sign-out the owner did not choose holds phone clips for the same account** (§5.4, §7.2). Amends T-12. | 2026-12-16. |
| **C3** | **Phone clips are excluded from the iPhone backup** (§7.2). | 2026-12-16. |
| **C4** | **A phone clip says *Only on this iPhone*,** and its menu adds *It isn't saved to your account.* | 2026-12-16. |
| **C5** | **No glyph tile beside a clip's name under a thumbnail;** a neutral glyph tile only where there is no thumbnail. | 2026-12-16. |
| **C6** | **The player's caption carries the clip's display name**, as the card does. A persona conflict (Trust and Safety preferred the owner's own name only), ruled A. | 2026-12-16. |
| **C7** | **The holder id is once per install and account** (§7.1), so two accounts signed in on one phone never share an id and are never tied to one device. A test in the row that makes it proves it comes from a cryptographic random source. [CUL-3238](https://linear.app/projectnyx/issue/CUL-3238). | 2026-12-16. |
| **Delight** | Of the four moments ruled in on 2026-12-14: the card that develops and the tick stand; the return chip is replaced by D-V2; Share to Culprit moves up. | 2026-12-14, amended 2026-12-16. |

### 0.3 Team defaults the PM let stand (2026-12-16)

The review's remaining briefs were put to the PM on 2026-12-16 as team defaults with "say if you object". None was objected to. Each is reversible on a word; G4 and G11 touch the kept list (privacy, the App Store) and are named as such.

| # | Default | Lens |
|---|---|---|
| **G4** *(privacy)* | **Removing a log removes its links' addresses from the server too** (§7.3). | Trust & Safety |
| **G5** | **The run order is re-cut** (the project page). Links in the data export leaves this project's ship bar, since the export function does not exist yet; the deletion checks move into the schema rows. | Engineering |
| **G8** | **A build-ready mock round (PR-12) comes before the screen rows.** | Designer |
| **G9** *(clinical)* | **On a refused or picked-at meal, or a record whose read says worth a call, the add toast never names a later visit** (§2.3). | Dr. Chen |
| **G10** | **No broken-link state in v1** (§5.4). | Engineering, Trust & Safety |
| **G11** *(App Store)* | **What rides the store cut** (§10). | App Store lens |
| **G12** | **The owner's other phones may fetch a link's preview once** (§4.3). | Designer, Trust & Safety |
| **No usage number in v1.** | Nothing depends on one. The words "rung 0" and "if owners use links" are retired. | Data Scientist |

### 0.4 Team calls (the PM can reverse any)

| # | Call | Lens, and the option not taken |
|---|---|---|
| **T-1** | **The doors live on the saved record, not the log sheet.** | Designer, Principle 1. Not taken: a field in the log sheet. |
| **T-2** | **No typing beyond the paste.** A name is optional (D-L5). | Designer, Principle 2. |
| **T-3** | **A link's preview is read on the phone, never by a Culprit server.** Reworded by G12: the adding phone reads it once; another phone may read once for its own thumbnail (§4.3). | Trust & Safety, Engineer. Not taken: an Edge Function unfurler. |
| **T-4** | **Nothing reads what a clip or a link shows.** No AI, engine, coverage line, Signal or Ask. The only counts are the two named in §6. | Data Scientist, Dr. Chen. |
| **T-5** | **A link's real host is always shown**, taken from the address, never from the page (§5.1). | Trust & Safety. |
| **T-6** | **Culprit never asks an owner to make a clip public.** | Trust & Safety. |
| **T-7** | **Ships dark behind the `links` beta flag**, one flag for both doors. | Engineer. |
| **T-8** | **The doors follow the symptom, not the camera:** every symptom type (cough and sneeze included), *Other*, and meals. | Designer, Dr. Chen. |
| **T-9** | **One link per food**, as columns on the food's own row. Foods take no phone clip. | Engineer, Data Scientist. Not taken: a `food_item_links` table. |
| **T-10** | **One table for both doors.** `event_links` gains a `source` (`link` or `device`); a phone clip's row carries no address. | Engineer. Not taken: a second table, which would give the section, the visit block and the History filter two readers each. The name is kept because eleven issues and the flag already carry it. |
| **T-11** | **A phone clip syncs as a marker, never as a file.** Other phones show that a video exists and which kind of device holds it. | Designer, Data Scientist. Not taken: nothing synced (a second phone would show an empty section). |
| **T-12** | **Signing out removes phone clips from the app**, with a line in the confirm that says how many. | Trust & Safety: a shared phone must not keep one owner's clips for the next account. Not taken: keeping files across sign-out. |
| **T-13** | **Scrub at the tap; Undo writes a new row** (§7.3). Stricter than D-L4's "after Undo lapses". | Engineer. Not taken: holding the removal in a queue until Undo lapses. |
| **T-14** | **Text fetched from a web page never stands unmarked as a record's name** (§5.1). | Dr. Chen (n = 1: a stranger's page title sat in bold under a *worth a call* read). |
| **T-15** | **A device stores its kind (*iPhone*, *iPad*), never its given name**, which often holds the owner's name. | Trust & Safety. |

---

## 1. The job and the shape

**Job:** "I filmed my pet doing something a photo can't show. I want that clip on the record so I can find it again when I need it."

**The shape.** Every symptom, *Other* and every meal gets a **Videos and links** section with two doors:

1. **Choose a video.** The Photos picker opens (no permission is asked). The clip is trimmed to at most 60 seconds, copied into the app's own storage on this phone, and shown with its real thumbnail. It plays in place, with no signal. It is never uploaded.
2. **Or paste a link.** For a clip that lives in Google Drive, Dropbox, iCloud or YouTube. Culprit keeps the address, never the video. A link also arrives by **Share to Culprit** and by the **copied link offer on Home** (§3.3).

| | A video on this phone | A link |
|---|---|---|
| Best for | The clip just filmed | A clip already hosted, or one wanted on every phone |
| On the record | Real thumbnail, plays in place, offline | A card that opens the host's app |
| Lives | On this phone only; gone if the app is deleted or the owner signs out | Wherever the owner hosts it |
| Culprit's server holds | A marker: that a video exists, its length, its name, the kind of device | The address, a title, the host |

**What this is not.** Hosted video ([CUL-507](https://linear.app/projectnyx/issue/CUL-507)): a clip Culprit uploads, stores and syncs. That stays the *Later* milestone, started only on a PM ruling.

## 2. The surfaces

### 2.1 Symptoms, *Other* and meals

A **Videos and links** section on the event screen (`app/event/[id].tsx`): on a symptom under the read and above Notes, on a meal between Intake and Notes. PR-12 draws its exact seat on a long record (GAP-7).

- **Empty:** the two doors, *Choose a video* as the dashed primary row and *or paste a link* as the quiet row under it. On a meal, where panel 2 found no owner reaching for a clip unaided, the section is one quiet row, *Add a video or link*, that opens to the two doors (WBC-4).
- **With items:** one card each, newest last, then a quiet *Add another* that offers both doors. Past three cards the section shows three and *All N* (PR-12 draws it).
- **Limits:** 10 items per event, clips and links together. The cap says so; it never drops silently. Two phones offline can pass it; the section then shows all and offers no door until one is removed (GAP-22).
- Doses, weight, check-ins and looks get no section in v1.

A meal with a clip is never softened to *picky* anywhere: the intake chip records it, the clip shows it, nothing reads the clip (T-4).

### 2.2 The food library

`app/food/[id].tsx` gets one **Link** under the photos (T-9): the food's own page. No phone clip.

- The food screen is a modal edit form. The link is an **inline field in that form**, saved and discarded by the form's own Save and Cancel (P2).
- With a link: a compact row with the host and its mark, no thumbnail. The ⋯ menu offers *Open*, *Replace*, *Copy link*, *Remove link*. Remove and Replace each keep an in-place Undo while the food is open. All five columns change in one write.
- It opens exactly as pasted: no store, price, referral tag or tracking is ever added.

### 2.3 Getting back to it (D-L6)

- **(A) The visit page.** A *To show the vet* block on the Booked and Today faces; PR-12 names its seat on each face by component (GAP-8).
  - **Membership, one function** (`lib/visitClips.ts`, shared with the toast): every live clip or link on this pet's logs where the log occurred, or the item was added, on or after the pet's last in-clinic visit day; with no earlier visit, the last 90 days. A failed read shows nothing; it never falls back to 90 days.
  - **Row:** line 1 is History's name for the log, its day and its time; a meal carries its recorded intake word, never a preference word. Line 2 is the display name (§5.1). *Added {day}* shows when it differs from the log's day.
  - **Tap:** a phone clip plays in place; a link opens its host. The ⋯ menu carries *Open the log*.
  - A phone clip held on another device shows *On your other iPhone* and does not pretend to play.
  - One row per item, numbered when a log has several; six rows, then *All N* opening History's filter. Absent when there are none.
- **(B) History's filter.** *Show only* gains ***With a video or link*** under the heading *Photos, notes and links*. Its count is **logs**, like its neighbours. The log's own row carries a yes-or-no glyph, never a number (BRK-7). A linked meal never folds into a grouped run (GAP-26; the History spec's row table, v1.18, H). Search reads no link field.
- **The prompt (D-L3).** On add, once per item, the toast says where it will be:
  - a visit booked within 14 days **and** the item passes the block's membership: *Added. It'll be on {weekday}'s visit, for you to show the vet.* (weekday within 6 days, the date beyond, *today's visit* on the day);
  - otherwise: *Added. At the vet, find it in History under With a video or link.*
  - **G9:** on a meal recorded *Refused* or *Picked at*, or a record whose read says worth a call, the toast always takes the History form. It never covers a read, a band or the vet line (GAP-3).
  - PR-04 ships the History form only; the visit form lands with PR-09.

## 3. Adding

### 3.1 Choose a video

1. *Choose a video* opens the system Photos picker, videos only (`expo-image-picker`, which asks no permission for the picker).
2. The picker's own trim step caps the clip at 60 seconds. The export is a medium preset, to keep clips small.
3. The file is copied to `documentDirectory/clips/{id}.mp4`; a thumbnail is made on the phone. A wait over a second shows the card with a progress tick, never a spinner page.
4. The card lands, one light tick (§5.3), and the D-L3 toast shows.

**Research debt, a device check recorded by PR-13 before PR-14 builds:**
- **R-f:** how long the picker takes to hand over a 60 second 4K clip, the exported size, and whether the trim step can be required. If the wait is long, the card shows progress and the owner can leave the screen.
- **R-g:** free space. Below 200 MB free, the door says so in one line and offers the link door.

### 3.2 Paste a link

1. *Or paste a link* opens a sheet: title *Add a video link*; help, *Paste a link from Google Drive, Dropbox, iCloud, YouTube or any website. The video stays where it is; Culprit keeps the link. If you delete or move the video, the link stops working.*; one field, keyboard up.
2. **Paste is Apple's own paste button** (`ClipboardPasteButton`, in `expo-clipboard`, iOS 16 and later), shown when `Clipboard.hasUrlAsync` is true. It raises no permission alert. Android and older iOS use the field's own Paste menu. With nothing on the clipboard the sheet leads with *How to get a link* (GAP-5): Drive, *Share, Copy link*; Photos, *Copy iCloud Link* (only if R-c allows).
3. **Address rules** (`lib/linkAddress.ts`, one function, also the database pattern): `https` or `http` with a host; a bare host gets `https://`; no `user@` part; at most 2,048 characters; a duplicate of a live link on the same log is refused with one line. Anything else keeps *Add link* off and says why in host-neutral words.
4. The preview fills in under the field (§4). **Add link never waits for it.**
5. On add: the sheet closes, one tick, the card lands, the D-L3 toast shows.

### 3.3 From anywhere: one sheet (D-V2)

**Add to which log?** One sheet, three ways in:

- **Share to Culprit.** A share extension, so Drive's, Dropbox's or Safari's share sheet sends a link. v1 accepts one web address. A video file shared from Photos is out of v1 (the extension's memory limit; a follow-up once R-f is known).
- **The copied link, on Home.** When Home gains focus and `hasUrlAsync` is true, a card offers *Add the link you copied?* Its button is Apple's paste button. It knows nothing about the clipboard beyond yes or no: it shows no host and no address, and stores nothing about it. Dismissed, it stays away until the app next returns from the background. iOS 16 and later only.
- **The record's own door** skips the sheet: the log is already known.

The sheet: the heading names the pet; a multi-pet home picks the pet first. It lists the pet's logs of the types in §2.1 from the last 7 days, newest first, each row with type, day and time, then *Older logs* opening History. **Nothing is saved until the owner confirms.** Signed out, or with `links` off, it saves nothing and says so.

**Log it now (L1, L2).** Above every existing log sits a *Log it now* row (*Log what happened, then the link goes on it*, with a plus tile). It is **always the pre-picked row**; any existing log is one pick away. The sub reads *Nothing is saved until you log it.* while it is picked, and *Nothing is saved until you add it.* while a log is.

- **The hand-off.** Confirming *Log it now* saves nothing. The sheet closes first, then the app's own log flow opens on the sheet's pet. The address rides in memory only (`lib/logItNow.ts`), never in a route or on disk, and expires after 10 seconds if the log flow never opens, so it can never ride into a later, unrelated log.
- **The attach.** After the log flow writes a symptom, *Other* or meal (the types of §2.1) for the same pet, the link is added to that new log, with the same preview read and toast as the sheet.
- **When it is not added.** Leaving the log flow without logging, logging a type with no *Videos and links* section (a dose, a weight), switching pet inside the flow, an expired hold, or a failed write: nothing is added, and one line says *The link you copied wasn’t added to a log.* The line waits out the completion card, so it never sits over its Undo.

**The counted route (GAP-27):** from a cold open with a link copied, a link reaches a same-day log in at most 3 taps and any log in the last 7 days in at most 4, with no typing. PR-15 carries the count as a device check.

## 4. A link's preview (R-2)

### 4.1 The host card is the base state

A clip shared from Drive's menu is private by default (the PM's own link, 2026-12-15, answered with a sign-in wall and no title). So **every wait and every fallback is the host card**; the thumbnail is added only when a preview is in hand, and never moves a button.

| Status | Card |
|---|---|
| `pending` | The host card; a tick while a request is in flight |
| `ok` | The host card with a thumbnail and, per T-14, the fetched title on its second line |
| `private` | The host card (§5.1) |
| `none` | The host card; no error |

A request that times out or is killed resolves to `none`. *The card develops* (§5.3) plays only on a `pending` to `ok` edge, on screen, in the session that added the link.

### 4.2 The reader's contract (`lib/linkPreview.ts`, PR-03b)

- One streaming GET, aborted at 5 seconds or 512 KB, whichever comes first. HTML only.
- `https` only. **An `http` link is saved and always gets the host card**; no transport security exception is ever added.
- Never an IP literal, `localhost`, `.local` or a single-label host. Redirects are followed by hand, at most 3, each under the same rules.
- No cookies; one fixed, generic user agent.
- Parsed for `og:title`, `og:image`, `og:type`, then `<title>`. YouTube and Vimeo use their public oEmbed endpoints. `og:site_name` is never shown as the host.
- **Private** means a 401, a 403, a final address on a known sign-in host, or a sign-in shell. Both answers the PM's link gave (a 401 with no redirect, a 302 to sign-in) are fixtures. A sign-in page never titles a card.
- The thumbnail is one more request under the same rules, capped at 1 MB, cached on the phone and never uploaded.
- No address is ever written to a log, a crash report or analytics.

**The host table** (`lib/linkHosts.ts`, PR-03a; a tested constant): Google Drive, Google Photos, Dropbox, iCloud, OneDrive, YouTube, Vimeo, and a generic page. A host matches by exact name or a dot-boundary suffix, with listed aliases (`youtu.be`), so `drive.google.com.evil.example` never draws Drive's mark. The mark is a Culprit-drawn lettered tile, never a host's logo or a fetched favicon (P3).

### 4.3 Who reads, and who writes (G12)

- **The adding phone** reads once and writes the preview fields. A stored title is never replaced.
- **Another phone** may read once per install, only for a row marked `ok`, only with the card on screen, for its own thumbnail. It never reads a `private`, `none` or `pending` row, and it never writes the row.
- A thumbnail the system purged may be re-read once on the same rule.

### 4.4 Research debt, a device check recorded by PR-03b

- **R-a:** that the paste button raises no alert, that `hasUrlAsync` raises none, and that each host's *Copy link* writes a URL-typed item.
- **R-b:** what each listed host returns to the reader for a public and a private link; one fixture per host.
- **R-c:** whether an iCloud link copied from Photos expires. If it does, the sheet's how-to leaves iCloud out, and the help line says so in general words, never as a computed date.
- **R-e:** how often a real shared link is public. **If the rich card does not fire for at least two of the four named hosts on public links, PR-03b reports it and the rich card is cut from PR-04** (R-2's fallback); the stored fields stay.

## 5. On the record

### 5.1 The cards

**One display name, one function** (`lib/clipName.ts`), used by every card and the visit row:

1. the owner's name for it, if they gave one;
2. else the opening of the log's note, verbatim and in quotes;
3. else, for a link, a title that passes a file-name test (`IMG_4821.MOV`); a fetched page title never qualifies (T-14);
4. else *Video* for a phone clip, or the host table's name for a link (*Google Drive video* only when the kind is proven; else *Google Drive link*, WBC-2).

- **A phone clip:** its thumbnail with a play mark and its length, and no second glyph beside the name (C5); the display name; *Only on this iPhone* (C4); *Added {weekday} {day} {month}*, with the year when it is not this year (BKL-2). While copying: the same card with the shipped Tick and a ⋯ holding *Stop*; nothing syncs until the file and its thumbnail exist. A copy that fails or is cut off settles to *That video didn't save here* with *Choose again* and *Remove*.
- **A phone clip held elsewhere** (T-11, C1): no thumbnail and no play mark, a neutral device tile, the day, a ⋯ with Rename and Remove video. It says *On your other iPhone* only when the row's holder id names a live install other than this one; otherwise *Saved on an iPhone, not this one*.
- **A link:** the host's mark; the display name; *{Host} · opens in {Host}*; the day; an inline *Name it* until named. The real host, from the address, is always on the card (T-5). With a preview: a thumbnail, no play mark, and the fetched title on a second line marked as the page's own (*From the page:*), never as the name.
- **Every card has a visible ⋯** (44pt) holding its menu; nothing hides behind a long press alone (WBC-1). The same actions are accessibility actions.

### 5.2 Tap, menu, remove

- **Tap:** a phone clip plays in place, full screen, with native controls, sound with the ring switch on silent, *Close* as PhotoViewer has it, and a caption under the video: `{record pet} · {log type} · {day, time}` (the record's pet, never the active pet), then the display name (C6) and *added {day}*; a link opens with `Linking.openURL` (its own app when installed, else Safari). If the open call rejects: *Couldn't open that link.*
- **⋯ menu,** headed by the name: a clip offers *Play*, *Rename*, *Remove video*; a link offers *Open in {host}*, *Rename*, *Copy link*, *Remove link*. A message line says what remove does: *Remove takes it off this log. The video stays in {host}.* For a clip: *Remove deletes Culprit's copy. It isn't saved to your account. Your Photos are untouched.* The menu is the bottom action sheet (P5).
- **Rename:** a one-field sheet, empty, never prefilled; 80 characters; clearing it returns the display name.
- **Remove:** no confirm. **The card's slot keeps an in-place row,** *Link removed. The video is still in {host}.* or *Video removed.*, with **Undo**, until the owner leaves the record or the app goes to the background (BRK-6). Focus moves to that row. No toast carries the only Undo.
- **Deleting the log** names what goes: *…and its 2 videos and links.*

### 5.3 The moments

1. **The card develops.** A link's card lands as the host card, and the preview fades up through it once (§4.1). It is the Arrive gesture, at most 500 ms from the shared constants, a crossfade under Reduce Motion; focus never moves. A phone clip's thumbnail arrives the same way.
2. **One tick.** `commitRoutine()` from `lib/haptics.ts`, on Add only. No new haptic (BRK-5).
3. **Share to Culprit and the Home offer** (§3.3).

### 5.4 What can go wrong, and what the app does

- **A dead or moved link (G10):** no broken state. A card never re-checks its address and never says the video still exists; the host's own page is the failure state.
- **A phone clip whose file is gone** (a restore without app data): the card says *This video isn't on this phone any more.* and offers *Remove*.
- **Signing out (T-12, amended by C2):** a sign-out the owner chooses keeps the shipped first alert unchanged; when clips are kept here, the second-stage alert (`unsentSignOutWarning`, given a clip count) always follows and says the N videos are only on this phone and signing back in won't bring them back. On *Sign out anyway* the files, their thumbnails and the link thumbnail cache are deleted with the local tables. A sign-out the owner did not choose (an expired or evicted session) holds `clips/` for the same user id: that account signing back in re-attaches them and Home says so once; another account, or an account deletion, purges them.
- **Offline at add:** a clip needs no network. A link saves with the host card and *Saved. The preview may show when you're back online.*
- **A pet switch mid-add, a double tap on Add, a log whose type changes to one with no section:** the add binds to the log it began on; Add is idempotent on the item's id; items on a log that lost its section stay stored and hidden, and return if the type returns (GAP-22).

## 6. What a clip or a link never does

- Never read by an engine, an AI read, Ask, the Signal, the recap, a coverage line or any count, with two named exceptions: History's filter count and the visit block's *All N*, both through `lib/liveClips.ts`. A guard test bans every other reader of `event_links` by name (GAP-17).
- Never printed in the vet report in v1, and no copy says the vet has, will get or can see one (R-1).
- Never uploaded (a phone clip) and never fetched by a Culprit server (a link).
- Never sent to analytics, crash reports or logs: an address can be a key to the video.
- Never gated: free, always (Pets > $).
- Never rewritten: a food link opens exactly as pasted.
- A link is never auto-played or embedded.

## 7. Data

### 7.1 `event_links` (PR-01)

One row per item: `id`, `event_id` → `events` (cascade), `pet_id` → `pets` (cascade), `source` (`link` · `device`), `url`, `title`, `site_name`, `kind` (`video` · `page` · `unknown`), `preview_status` (`ok` · `private` · `none` · `pending`), `label` (80 characters), `duration_s`, `device_kind` (`iPhone` · `iPad` · `Android`, T-15), `holder_id` (C1, C7: an opaque random version-4 id made once per install **and account**, kept keyed by the user id and made fresh on an account switch, never derived from the device, its name or the account; named only when the row is made; null for a link; the holding install clears it when its file goes, and the server on removal), `created_at`, `updated_at`, `deleted_at`.

- **CHECKs.** `source = 'link'`: `url` is present exactly when `deleted_at` is null (a biconditional), and matches the address pattern of §3.2. `source = 'device'`: `url`, `title` and `site_name` are always null.
- **RLS:** the owner of `pet_id`, every verb; default deny.
- **Triggers** (DEFINER, constant messages, C-31; guarding the parent, C-38): `pet_id` equals the event's pet, and `id`, `event_id`, `pet_id` and `source` are frozen; a removed row stays removed; a tombstone is never judged against its parent, so a link's removal lands after its log's.
- **On tombstone the server empties** `url`, `title`, `label` and `site_name` itself, whatever the client sent (D-L4).
- **Readers scope by the event's pet.** `event_links.pet_id` serves RLS and the cascade only (BKL-3).
- None of it reads the flag. The `links` flag row is seeded here.
- **Deletion:** an assertion in this PR's tests that deleting a pet or an account leaves no row.

### 7.2 On the phone (PR-02, PR-13)

- The SQLite mirror adds, local only and never pushed: `local_uri`, `thumb_local_uri`.
- `event_links` is registered as a child of `events` in the sync queue's parent gates, and stamps `updated_at` on insert (GAP-25).
- A push the server refuses is settled by adopting the server's row.
- The table is pulled, wiped and tombstoned whatever the flag says; the flag gates doors and new adds only (GAP-16).
- **One predicate, `lib/liveClips.ts`:** live means the item and its log are both undeleted. Every reader uses it (GAP-18).
- Phone clip files live under `documentDirectory/clips/`, **excluded from the iPhone backup** (C3; confirmed at R-f). The directory joins the chosen sign-out wipe and the account deletion, and is held for the same user id on a sign-out the owner did not choose (C2). Every path that makes an item not live deletes its file and thumbnail, a launch sweep deletes any file no live row names, and the picker's own copy is deleted once the copy succeeds.

### 7.3 Removal

- **Scrub at the tap (T-13).** Remove pushes the tombstone at once with its address fields already empty; the phone holds the values in memory for the in-place Undo; **Undo writes a new row.** A kill leaves the server clean.
- **A phone clip:** the file and thumbnail are deleted when the in-place Undo lapses, not at the tap.
- **A removed log (G4):** the removing phone tombstones the items it holds in the same reversal, already empty; a phone that pulls a removed log scrubs the items it still holds. The gap, stated: an item added on a phone that never synced before its log was removed elsewhere is scrubbed on that phone's next sync.
- Backups hold a removed address until they age out (BKL-1).

### 7.4 Food

Columns on `food_items` (PR-07): `link_url`, `link_title`, `link_site_name`, `link_preview_status`, `link_added_at`; the address pattern as a CHECK; covered by the row's owner RLS and the account deletion purge, with an assertion in the PR's tests. `link_added_at` resets on Replace. A future food merge keeps the surviving food's link.

### 7.5 Export

Not in this project's ship bar (G5). When the *Everything* export (`docs/nyx-data-export-requirements.md`) is built, it carries a `links.csv` (logs and foods; a phone clip as a row with no address), and its AI file says only that an item exists. [CUL-3183](https://linear.app/projectnyx/issue/CUL-3183) holds it, blocked by the export project.

## 8. Acceptance criteria

Each names its owning row.

1. **(PR-14)** An owner can choose a video from Photos onto a saved symptom, *Other* or meal; it shows its thumbnail and length and plays in place with the phone in airplane mode.
2. **(PR-04)** An owner can paste a Drive, Dropbox, iCloud, YouTube or any `https` link onto the same records, offline included. A private link shows the host card and opens in its host.
3. **(PR-04)** Add never waits on a preview; a failed preview never blocks the save.
4. **(PR-04, PR-14)** Every card's actions are reachable from a visible ⋯ and with VoiceOver. Remove leaves an in-place Undo that stays until the owner leaves the record.
5. **(PR-02)** A link added offline shows on a second phone after sync; a phone clip shows there as *On your other iPhone*; a removal syncs.
6. **(PR-04)** No engine, read, Ask, recap, report or analytics path reads `event_links`; the guard lists the banned readers and the two sanctioned ones.
7. **(PR-01, PR-03a)** A non-web address cannot be saved, at the field or in the database; the same pattern serves both.
8. **(every screen row)** With `links` off, no screen shows a door, a card, the block, the filter row, the Home offer or the food link, and **no clipboard call, fetch or listener runs** (a test proves zero calls). Pull, wipe and tombstones still run.
9. **(PR-04)** Every card shows the day it was added; a name leads the card and syncs; clearing it restores the display name. A fetched page title never stands as the name.
10. **(PR-01, PR-02)** A removed link leaves no address, title, label or site name on the server; removing a log does the same for its links.
11. **(PR-04, then PR-09)** Adding shows the D-L3 toast once, in the form §2.3 gives, and never the visit form on a refusal or a worth-a-call record.
12. **(PR-09, PR-10)** The visit block lists every item the one membership function admits and plays or opens it in one tap; History's filter counts logs and filters to them; a linked meal never folds.
13. **(PR-08)** A food holds at most one link; it opens exactly as pasted; Remove and Replace can each be undone while the food is open.
14. **(PR-04, PR-14)** The card develops once (a crossfade under Reduce Motion); Add ticks once with `commitRoutine()`.
15. **(PR-15, CUL-3247)** With a link copied, Home offers it through Apple's paste button with no alert; the sheet opens with *Log it now* picked, which opens the log flow and adds the link to the new log after its confirm, and any existing log is one pick away; when the link is not added, one line says so; nothing saves before confirm; the counted route of §3.3 holds on a phone.
16. **(PR-11)** Sharing a link from Drive, Dropbox or Safari opens the same sheet and lands the link on the confirmed log.
17. **(PR-13)** A chosen sign-out or an account deletion leaves no clip file or thumbnail on the phone, and the sign-out warns with the count whenever clips are kept, even with nothing waiting to sync; a sign-out the owner did not choose keeps the clips for the same account and purges them for any other.

## 9. Evidence, and what it cannot tell

**Panels 1 and 2** (25 runs, verified; every finding a prediction about how owners read screens, never a measure of demand): the model of a link reads right (10 of 10); 9 of 10 asked to pick the clip from Photos, which D-V1 now answers; both ways back to a clip held at 5 of 5, as upper bounds; unaided, 0 of 5 reached for a link on a meal or a food, and the PM ruled food in knowingly.

**The team review** (`docs/links-critique-2026-12.md`): nine isolated lenses, a verifier each; ready with conditions. This version carries its fourteen gating changes, by id.

**The phone clip, read once:** a `/design-critique light` on round 5's clip frames (2026-12-16; five lenses, one verifier; ready with conditions, no safety invariant broken). Its fixes are in the round and in §5 and §7; its six calls are C1 to C6. No owner panel has read it yet. Also untested: every platform claim marked as research debt (R-a to R-g), and a real exam room.

## 10. Timing against the store cut (R-4, G11)

- The binary being cut is **1.3.0** (`app.json`).
- **Start now:** PR-12, PR-03a, PR-01, PR-07. A migration is applied on the PM's typed number, before Submit or after the verdict, never between.
- **Screen rows that need no native change** (PR-04, PR-08, PR-09, PR-10, PR-15) may merge before the cut tag only with criterion 8's zero-call proof. Merged after the tag, they wait for the version bump and ship in the next store version, never over the air onto the reviewed binary.
- **Rows that add native code** (PR-13, PR-14, PR-11: video playback, thumbnails, a share extension) merge after the cut tag and the version bump, and ship in the next store version.
- **GA is never a flag flip onto a binary reviewed without the feature.** It follows a store version whose review notes and privacy policy describe it (PR-06b).
- Before PR-02, PR-04, PR-09 or PR-10 launch, the dispatcher reads the App Store project's run order for rows holding `lib/sync.ts`, the event screen, the visit faces and History (G13).
- True today, apart from this feature: the review notes say "off for every account" while allowlisted accounts exist for five features. Noted on the review issue for the App Store project.
