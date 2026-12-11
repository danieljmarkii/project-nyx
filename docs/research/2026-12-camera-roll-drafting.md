# Camera-roll drafting: the record drafts itself from photos the owner already took

**Date:** 2026-12-11 · **Issue:** [CUL-3115](https://linear.app/projectnyx/issue/CUL-3115) (widened from Siri logging at the PM's ask) · **Companion:** `docs/research/2026-12-siri-voice-logging.md`; mock `docs/culprit-camera-roll-drafts-mockups.html` (exploratory round 1, https://claude.ai/artifact/5JUvbnnmGyNTFPeW1aEYWc).
**Method:** two isolated lanes (technical: Apple and Expo primary sources, WWDC26 pages, App Review Guidelines; UX: about 30 products, store listings and reviews via `scripts/competitive/`), a read of our photo, consent and timestamp code, and read-only aggregates from production. No device test, no app installed.
**Tags:** `[E]` primary or measured; `[S]` secondary; `[I]` inference.
*Carries evidence and decision briefs, not rulings. Frozen once merged.*

---

## 0. One screen

1. **The behaviour already exists in our own record.** 98 of our 109 logged vomits carry a photo. Of the 72 with a capture time, 16 were logged more than an hour after the photo and 11 more than six hours after. The photo is in the camera roll before the log exists; the app just doesn't know. `[E]`
2. **Buildable without ejecting, iOS only.** Full Photos access, a scan when the app opens (iOS cannot wake an app on a new photo), an on-device classifier, and a one-tap draft. Nothing leaves the phone until the owner confirms. Android's Play policy rules it out there. `[E]`
3. **The classifier is the risk.** Apple's built-in Vision knows dogs and cats; nothing shows it knows vomit or stool. iOS 27's on-device model takes images and can be forced to pick one of our labels, but only on Apple Intelligence phones (about 40 to 45% of iPhones worldwide, more in the US). No public vomit dataset exists. So drafts ask ("A photo from 3:12 pm. Log it?" with ranked types); they never assert. `[E]` / `[I]`
4. **We hold the perfect test set.** The PM's camera roll contains about 70 photos we already know are vomits, with their capture times. A one-row spike can measure recall and false drafts on real photos before anything is designed for real. `[I]`
5. **Nobody in pet health does this.** The closest precedent is Ramp (expense receipts, 2026): on-device match, "Ramp matched a receipt", Attach or Dismiss, nothing uploaded until confirmed. Pet apps only build albums from photos. `[E]`
6. **It answers incidents, not treats.** Nobody photographs a treat. This complements the Siri brief's treat rail; it does not replace it. `[I]`

**Recommendation:** after the 1.2.0 submission, one spike row on the PM's phone against the known vomit photos; build only if it clears the bar in §6 D1. v1 drafts vomit and stool only, sits as one quiet row in Today, shows no gross pixels outside the review sheet, and sends nothing anywhere until ✓. Forecast: **4 rows** including the spike.

---

## 1. Why this is the next-gen lever

The July capture discovery named the battle: the expensive links are remembering, reaching the phone, and the context switch, and "the camera roll plus Notes wins the capture race today" (`docs/logging-capture-discovery.md` §1.3). Every capture surface since then, the widget, Siri, has tried to make starting a log cheaper. Drafting removes the start: the owner's existing reflex (photograph the mess for the vet) becomes the log, and the app's job shrinks to asking one question. That is Principle 2, confirmation over entry, taken as far as it goes.

**Our record, read-only, 2026-12-11** `[E]`:

| Measure | Value |
|---|---|
| Vomits logged, all time | 109 |
| With at least one photo | 98 (90%) |
| Photos per vomit | 1.0 on average |
| With a capture time on the photo | 72 |
| Logged more than 10 minutes after the photo | 32% |
| Logged more than 1 hour / 6 hours after | 16 / 11 |
| Median minutes from photo to log | 1 |
| Owner's event time within 5 minutes of the photo | 67% |

Read: most of the time the PM photographs and logs at once, and the 10-second log works. In about one vomit in five the photo waits an hour or more, and those are the logs a draft would have caught sooner. The ones never logged are invisible to this query; the spike can count them (§7). One photo per episode is low against what vets ask for (several photos, plus the food bag; §3.5), so grouping matters less than the second photo we never prompt for.

## 2. Technical requirements

### 2.1 Access: Full Photos access or nothing

- Limited access shows an app only the photos the owner picked; new Camera photos stay invisible. Drafting needs **Full access**. `[E]` developer.apple.com "Delivering an enhanced privacy experience in your photos app".
- Since iOS 17 the Full-access prompt shows a photo count and a sample, and iOS periodically reminds owners that an app has full access. Apple's own guidance: "please avoid requesting photo library access unless it's really necessary." `[E]` WWDC23 10053, 10107.
- App Review 5.1.1(iii) prefers the out-of-process picker "where possible"; 5.1.1(ii) wants purpose strings that "clearly and completely describe your use"; 5.1.1(iv) forbids forcing consent and asks for alternatives. Our defence: the picker cannot notice a photo, and manual logging and the picker keep working for owners who decline. `[E]` guidelines updated 2026-10-16.
- Our purpose string (`app.json`, "so you can attach a saved photo…") does not describe noticing and must be rewritten. Both `expo-image-picker` and `expo-media-library` write `NSPhotoLibraryUsageDescription`; set the same string in both. `[E]` repo.
- No published data on how many owners grant Full access. Plan for many to decline and for some to downgrade later; the feature must detect a downgrade and switch itself off cleanly. `[I]`
- Apple's Journaling Suggestions picker needs no permission, but it is entitlement-gated to journaling apps and the system chooses the moments. Not a fit. `[E]`

### 2.2 Trigger: scan when the app opens

- iOS does not tell a backgrounded or killed app about new photos; changes arrive when it returns to the foreground. With Full access an app "may use PhotoKit whenever the app gets runtime." `[E]` Apple forums 777722.
- Use **persistent change tokens** (`fetchPersistentChanges(since:)`, iOS 16+): "everything inserted since the last scan", including old-dated photos that arrive late by AirDrop or iCloud, which a `creationDate > lastScan` query misses. iOS 27 adds a lightweight persistent-changes observer. `[E]`
- A `BGProcessingTask` can scan overnight, whenever the system chooses. It could feed a single morning line, never a 3:12 pm prompt. The Photos background upload extension exists for cloud backup; using it to classify would likely breach 2.5.4. `[E]` / `[I]`
- **Honest model:** scan on open (cheap, bounded), optionally one overnight pass. The draft is waiting the next time the owner opens the app. `[I]`

### 2.3 The classifier, tiered

| Tier | What | Reach | Job |
|---|---|---|---|
| 0. Metadata | Taken on this phone (EXIF make and model), not a screenshot, not edited, local not cloud-only, captured in the last 48 hours | Every device | Cuts the candidate set to a handful per day |
| 1. Vision | `VNRecognizeAnimalsRequest` (dog, cat), `ClassifyImageRequest` (whole taxonomy; whether it holds food, bowl or anything stool-like is unverified), text and barcode recognition for labels | Every device | Prefilter; drops portraits, screenshots, receipts |
| 2. Foundation Models (iOS 27) | Image in the prompt, a `@Generable` enum forcing one of our labels, greedy sampling | Apple Intelligence phones only: iPhone 15 Pro and later, and only when Apple Intelligence is on and downloaded | Ranks vomit, stool, food, label, none |
| 3. Claude vision (server) | The existing `analyze-vomit` / `analyze-stool` reads | Every device | Runs only on photos the owner confirmed, behind the existing AI consent gate |

- Foundation Models: about 4K tokens of context, as many images as fit, background calls "might be throttled or canceled", no published latency. `[E]` WWDC26 241; forums 833642.
- Private Cloud Compute is free for Small Business Program apps under 2 million first downloads, but it sends the photo off the phone. Not acceptable for photos the owner has not confirmed. `[E]` / `[I]`
- Custom Core ML: a few small stool datasets exist (DFML, 1,623 dog-feces images; ScatSpotter, outdoor); **no vomit dataset found**. Training on our own confirmed photos is a separate consent question (5.1.2(ii)). `[S]` / `[I]`
- **Phones without Apple Intelligence** get tier 0 and 1 only: "a photo of Biscuit's area from 3:12 pm" with no type guess, or the feature stays off there. A decision (§6 D2). `[I]`
- Cost: classify 300 to 512 px thumbnails from `PHImageManager` with network access off; never pull iCloud originals; cap work per open (for example 50 new photos). No primary battery data exists; the spike measures it. `[I]`

### 2.4 Expo integration

- `expo-media-library` 58.0.15: a query API by creation time, per-asset EXIF, location, subtypes (screenshot) and cloud state, `accessPrivileges` (all, limited, none), an insert listener while running, `presentPermissionsPicker()`, and a plugin option to suppress the automatic limited-access alert. It does **not** expose persistent change tokens. `[E]` Expo SDK 58 docs.
- A **local Expo module in Swift** (about 200 lines) holds the change token, runs Vision, then the model with a `@Generable` enum, and returns candidates to JS. That avoids `@react-native-ai/apple` (0.13.0, image prompts on iOS 27, but it pulls in the Vercel AI SDK and needs the New Architecture). `[E]` / `[I]`
- `expo-background-task` wraps BGTaskScheduler for the optional overnight pass; the system decides when, and it does not run in the Simulator. `[E]`
- Not in Expo Go; dev-client QA, as the widget already requires.

### 2.5 Time

- Use `PHAsset.creationDate` (an absolute moment), not EXIF `DateTimeOriginal`, which has no time zone. `[E]`
- **Along the way:** `lib/utils.ts` `exifDateToISO` parses the naive EXIF string as phone-local time (`new Date("YYYY-MM-DDTHH:MM:SS")`), so a photo taken in another time zone lands at the wrong instant. It affects today's manual photo attach too. Noted on [CUL-1149](https://linear.app/projectnyx/issue/CUL-1149), the open issue of the same class; not fixed here (no code in this discovery PR). `[E]` repo
- Whether iMessage, AirDrop and WhatsApp saves keep the original capture time is contested; spike it. `[S]`
- iCloud Shared Library: no API separates the personal library from the shared one, so a partner's photos appear with no author. Their capture time is still a fair event time; a draft must not imply the owner took them. `[E]` Apple forums 798440.
- Location is readable. Use it for nothing and never upload it. `[I]`

### 2.6 Privacy and consent

- On-device processing is not "collection" for the App Store privacy label. Confirmed photos already fall under the label's Photos row. `[E]` App Privacy Details.
- 5.1.2(i): sharing with a third-party AI needs explicit permission. The existing gate (`supabase/functions/_shared/aiConsent.ts`, `photoNeedsTap`) keys on the event's `created_at`, the moment the owner confirms, so a draft confirmed under a current yes passes even when the photo was taken before the yes began. Whether that is what "sent only if you tap" should mean for a camera-roll photo is a PM call (§6 D5). `[E]` repo
- Storage: candidate thumbnails live in memory or the cache; only the asset id and a dismiss decision persist, locally; nothing about an unconfirmed photo ever syncs. Revoking Full access or turning the feature off purges it all. `[I]`
- The press precedent to avoid is Facebook's 2025 "camera roll cloud processing", whose backlash was about uploading, not reading on device. `[S]` TechCrunch 2025-06-27.
- `rls-privacy-reviewer` runs on the build; Trust & Safety owns the purpose string and the priming copy.

### 2.7 Android

Play allows `READ_MEDIA_IMAGES` only for apps whose core function is broad photo access, and has required a declaration since 2025-05-28; the Photo Picker sees only what the owner picks. Android gets a "pick today's photos" shortcut at most. `[E]`

## 3. The owner-facing shape

### 3.1 Precedents

| Pattern | Who | Fit |
|---|---|---|
| Match on device, hold for review, upload only on confirm | Ramp (2026): "Ramp matched a receipt", Attach or Dismiss, "photo is skipped and never uploaded" | Strong |
| Shown in-app on next open, no push | Ramp | Strong (Principle 4) |
| A batch review with "Looks right?", Edit and Skip per item | Wellness Project's Casey (meals) | Strong if it lives in Today |
| Group photos close in time; skip bursts | grumbl, MoeLog (pets, album only) | Strong: one episode, many photos |
| Event time from the photo | grumbl (Nutrify defaults to today, the anti-pattern) | Strong, said honestly |
| Full scan of the whole library on first run | MoeLog | Risky: hundreds of old drafts |
| Per-photo Ignore; a category-level "Feature less" | MoeLog, Ramp; Apple Memories | Strong |
| A push timed to routine | Apple Journal suggestions | Weak (the one-nudge cap) |

Store listings and help pages fetched 2026-12-11; Ramp support "auto-match receipts from your camera roll". `[E]`

**What fails, from reviews** `[E]`:
- Interrupting: "if it didn't continue to interrupt and prevent every action I'm taking on the app" (Ramp 1★, 2026-07-15).
- Wrong matches: "the receipt matched to a completely different transaction" (Ramp 1★, 2026-08-05).
- Nagging about turning it on: "every time I start a new entry I get a very annoying pop up about turning on journal suggestions" (Apple Journal 1★, 2026-11-02).
- No precedent handles gross images. Our App Store research already keeps vomit and stool photos out of store screenshots.

### 3.2 The flow (drawn in the mock)

1. **Opt-in, after value is seen.** The first time an owner attaches a photo to a vomit or stool log by hand, a quiet line offers: "Culprit can notice photos like this one so you don't have to log them twice." It opens a priming screen (what is read, that it stays on the phone, that nothing is logged or sent until they tap ✓), then Apple's Full-access prompt. Never in onboarding, never more than once unless the owner asks from Settings.
2. **Scan on open.** New photos since the last scan, last 48 hours, tiers 0 to 2.
3. **One quiet row in Today.** "2 photos from this afternoon. Log them?" with the event glyph, never the picture. It sits with Today's capture rows, below the Signal, and leaves when answered. Never a Signal card, never an inbox, never a badge.
4. **The review sheet.** One draft per episode (same type, within about 30 minutes). Each draft shows the photo covered until tapped, a ranked type choice with the top guess selected ("Vomit · Stool · Something else"), the pet (active pet by default, one tap to change), and the time printed honestly: "3:12 pm · from the photo". Two buttons: **Log it** and **Not this**.
5. **Merge, don't duplicate.** A photo within 30 minutes of an existing log of that type offers "Add to the 3:12 pm vomit" instead of a new event.
6. **After ✓.** The event is written with the photo attached and uploaded then, `logged_via = 'app'` with a new `source` value marking a camera-roll draft (schema question, §6). The per-incident AI read follows the existing consent rules; the draft itself carries no AI words.
7. **Not this.** Per photo, no reason picker. A second level in Settings: "Stop suggesting stool photos".
8. **Old drafts.** A draft unanswered for 48 hours folds into a labelled count ("1 earlier photo not logged"), never vanishes silently: a dropped vomit could be a missed red flag.
9. **States.** Limited access: a calm line in Settings that the feature needs full access, with the picker still one tap away, no nagging. Denied or downgraded: the feature switches off and says so once. No Apple Intelligence: §6 D2.

### 3.3 Copy (draft; `nyx-voice` pass at build)

- Today row: "2 photos from this afternoon. Log them?"
- Sheet title: "Photos that might be Biscuit's"
- Time line: "3:12 pm · from the photo"
- Priming: "Culprit can notice new photos of vomit or stool and offer to log them. It looks on your phone. Nothing is logged or sent anywhere until you tap Log it."
- Merge: "Add to the 3:12 pm vomit"
- Folded count: "1 earlier photo not logged"

### 3.4 Through our rules

- **Principle 1:** the moment of the event is untouched; the owner takes the photo they were taking anyway.
- **Principle 3:** one row in Today, a one-tap confirmation of something the app describes; never a feed.
- **Principle 4:** no push in v1. If one ever ships, it is the day's single nudge, text only.
- **Principle 5:** the feature off, limited or unsupported each get a designed state.
- **n=1 never reassures:** a draft carries no read. Absence of photos proves nothing; the app never says "no vomit photos today".
- **Intake is not preference:** bowl photos are left out of v1. A full bowl may be a refusal, and a draft "ate" from a picture would assert intake nobody saw.
- **Honest provenance:** the event says it came from a photo, and its time says it came from the photo.
- **Pets > $:** free. It is capture.

### 3.5 What vets want from owner photos

Colour, consistency, volume and appearance (Dr Patty Khuly, Vetstreet, 2016); frequency and duration, with "pictures or descriptive notes" ready (Thrive); the food bag's lot number and use-by date (FDA). So: honest times, more than one photo per episode, and the food bag tied to the episode. Later, a confirmed vomit draft could ask for one more photo of the food bag. `[E]` / `[I]`

## 4. Risks

| Risk | Mitigation |
|---|---|
| The classifier misses or misfires on real camera rolls | The spike measures both against known photos before any UI is built |
| Owners refuse Full access | The opt-in comes after value is seen; everything works without it |
| App Review reads it as overreach | A purpose string that names the use; on-device only; the picker kept |
| A gross photo appears on Home or in a notification | Glyph only outside the review sheet; covered until tapped inside it |
| Duplicates with manual logs | The merge rule; the spike counts how often it fires |
| A partner's shared-library photo is drafted as the owner's | The draft says "a photo", never "your photo" |
| Battery and heat | Thumbnails, a per-open cap, measured in the spike |
| Phones without Apple Intelligence | §6 D2 |

## 5. Not in v1

Bowl and intake photos (clinical); treats (nobody photographs them; the Siri brief's rail); food bags and medication labels (a later "add this food" offer into the existing extractors, `extract-food-from-photo`, `extract-medication-from-photo`); pushes; Android; training a model on owners' photos.

## 6. Decision briefs

**D1. Spike, then build?**
*Deciding:* whether camera-roll drafting gets a spike after the 1.2.0 submission.
*Options:* **(a) One spike row on the PM's phone, build only if it finds at least 80% of the last 90 days' logged vomit photos with no more than 2 false drafts a week (recommended:** we hold labelled ground truth and the classifier is the only real unknown**)**; (b) go straight to build; (c) not now.
*Consequence:* (a) answers the risk for one row. If it fails, Tier 3 (server reads before confirm) is the only route left, and that breaks "nothing leaves the phone".
*Forecast:* 4 rows (spike, drafts engine, UI, review and permission prep).

**D2. Phones without Apple Intelligence** (scope).
*Deciding:* what the 55 to 60% of iPhones without the on-device model get.
*Options:* **(a) The feature appears only on Apple Intelligence phones (recommended:** a typeless "photo from 3:12 pm" on every pet photo is noise, and the reach grows every year**)**; (b) Vision-only drafts with no type guess; (c) wait for a custom model.
*Consequence:* (a) means the settings row reads "Needs an iPhone with Apple Intelligence" on older phones.

**D3. Where drafts sit** (taste; drawn side by side in the mock).
*Options:* **(a) One row in Today (recommended:** Principle 3's confirmation clause; Ramp's quiet card**)**; (b) a strip above Today; (c) a sheet that opens on launch.
*Consequence:* (c) is the Ramp interruption review, verbatim.

**D4. The picture outside the sheet** (taste and trust; drawn in the mock).
*Options:* **(a) Glyph only on Home; covered photo inside the sheet, opens on tap (recommended:** no precedent shows vomit well, and Home is seen by whoever is next to the owner**)**; (b) a blurred thumbnail on Home; (c) the plain photo behind a tap on Home.

**D5. Photos taken before the AI yes** (privacy; kept).
*Deciding:* whether confirming a draft counts as the tap that sends its photo for an AI read.
*Options:* **(a) Yes when the AI yes is current at confirm, and the sheet says "Culprit's AI will read this photo" before Log it (recommended:** confirming names this photo, so the tap is explicit**)**; (b) camera-roll photos always need a second tap to be read.
*Consequence:* (a) keeps one tap; the `rls-privacy-reviewer` checks the wording against 5.1.2(i).

**Team calls logged, not escalated** (reversible; the PM can overturn any): opt-in timing after the first manual photo attach; a 48-hour scan window with no look-back at opt-in; a 30-minute grouping and merge window; no push in v1; bowl photos excluded (that one is clinical and stays with the PM if challenged).

**Schema note:** marking a drafted event needs a new `events.source` value or a `logged_via` value. Either is a migration in its own PR, ruled at build.

## 7. The spike (row 1)

A local Swift Expo module on the PM's iPhone, no UI beyond a debug screen:
1. Read the last 90 days of photos with persistent change tokens; run tiers 0 to 2.
2. Score against ground truth: the capture times of the PM's 72 logged vomit photos (`event_attachments.taken_at`), matched by capture time, with stool where it exists.
3. Report recall, false drafts per week, unlogged vomit photos found (the number this whole idea rests on), time per photo on the device, battery over a week of opens, and the `ClassifyImageRequest` labels present.
4. Settle the open unknowns: Full-access prompt wording on iOS 27, capture time on received photos, change-token survival across updates, and whether the model runs inside a background task.

**Bar:** at least 80% recall on logged vomits, at most 2 false drafts a week, under 2 seconds and no noticeable battery cost per open. Below it, stop and report.

## Sources

Apple: PhotoKit ("Delivering an enhanced privacy experience in your photos app", `PHAuthorizationStatus.limited`, `fetchPersistentChanges(since:)`, background resource upload), Vision (`VNAnimalIdentifier`, "Classifying images for categorization and search"), Foundation Models (framework page, "Analyzing images with multimodal prompting", `PrivateCloudComputeLanguageModel`), JournalingSuggestions, WWDC23 10053 and 10107, WWDC26 241 and the iOS guide, forums 777722 / 833067 / 833642 / 822256 / 798440, support 121115, App Review Guidelines (2026-10-16), App Privacy Details. Expo SDK 58: media-library, background-task. npm: `@react-native-ai/apple`, `expo-media-library`. Google Play photo and video permissions policy; Android Photo Picker. Ramp support and release notes; Wellness Project; grumbl (6772917460); MoeLog (6759881424); PetAlbum (6768508222); Apple Journal reviews; Furbo help; Apple and Google Photos help; TechCrunch 2025-06-27; Vetstreet 2016-12-12; Thrive; FDA pet food complaint pages; MDPI Animals 13(10):1660; arXiv 2412.16473; Morgan Stanley estimate via domain-b (2026). Database: read-only aggregates, 2026-12-11.
