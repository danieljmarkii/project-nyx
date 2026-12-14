# Links: competitive scan, video by link versus video by upload

**For:** the Links project ([CUL-3178](https://linear.app/projectnyx/issue/CUL-3178)), against `docs/nyx-links-requirements.md` §0 to §5.
**Researched:** 2026-12-14. Every source below was seen on 2026-12-14 unless marked otherwise.
**Confidence key:** **V** = the claim was read on the product's own page, help article or store listing. **S** = taken from a search-engine summary of the page, because the page itself would not load (404, 403, 429 or an unsupported-browser wall). Treat S as likely but unconfirmed. **U** = unverified (third-party only, or contradicted).

**The short answer:** no direct pet competitor was found that lets an owner paste a link to a clip. Pet apps either take the file natively (clinic chats, telehealth, seizure diaries) or take no video at all. The closest analogues send links the other way: Sereno sends the vet its own expiring private link, and Vet2Pet's chat PDF carries a link to the cloud copy. "Paste a Drive or YouTube link onto a record" happens today only in general tools (Notion, Linear, Day One, Raindrop, Things) and in informal vet advice ("if it's too big to email, put it on YouTube and send the link").

`docs/nyx-competitive-landscape-refresh-2026-06.md` has nothing on video, so there was no earlier claim to re-check.

---

## (a) Products: what they do with video

### Direct: pet health and pet care

| Product | Video? | How | Conf. | Source |
|---|---|---|---|---|
| **Digitail Pet Parent** (clinic-gated) | Native upload | The clinic chat offers "Record a video and attach it" and "Choose a medial [sic] file from the phone library". No documents or links are mentioned, and no limits are stated. | V | https://help.digitail.io/en/articles/9937823-chat-with-the-clinic |
| **Pawp** (telehealth) | Native upload | "You can upload image and video files directly into your chat" from the Camera icon (Camera or Photo Library). No limits are stated, and links are not mentioned. | V | https://help.pawp.com/en/articles/7960379-troubleshooting-video-audio-and-upload-issues |
| **Vet2Pet** (clinic app) | Native upload, async | The owner records or picks a clip in chat: "up to 200 MB, roughly 30 minutes". The clip is kept "in the app for the pet owner to be referenced at anytime". When the chat ends, the PDF summary "includes a link to the video stored in the cloud". | V | https://knowledge.vet2pet.com/article/sf0124vo7u-asynchronous-video-chat |
| Vetsource / Vet2Pet essay (Stacee Santi, DVM) | Argues for async clips | Async clips beat live video because owners can't show a symptom on command, and vets can "pause, zoom, and rewatch". | V | https://vetsource.com/?p=7436 |
| **Vetster** (telehealth) | Native upload to the appointment | "Collect photo and/or video evidence of your concerns and upload them to your appointment". The prep checklist lists "A high-resolution photo or video to upload before the appointment". | V (wellness article) / S (help article) | https://vetster.com/en/wellness/how-to-prepare-for-your-online-vet-appointment · https://help.vetster.com/en/articles/13184103-how-can-i-prepare-for-my-appointment |
| **Chewy Connect with a Vet** | Native, in chat | Chewy's page says photos and videos can be shared in chat. The fetch was refused (429). | S | https://www.chewy.com/connect-with-a-vet |
| **Petriage** (LifeLearn) | Native, in eConsult | "eConsults allow you to send text messages and share photos and videos". The symptom checker itself is text only. | S | https://web4.lifelearn.com/marley/telemedicine |
| **IDEXX Vello** (clinic texting) | Native, by MMS | Clients text a video to the practice, and it plays in the Vello inbox. "It is not possible for you to use Vello to send videos to clients." | S (help pages blocked to the fetcher) | https://help.vello.idexx.com/browse-documentation/for-practices/vello/reminders-and-messaging/vello-text-messaging/client-videos-in-text-messages |
| **Instinct** (PIMS messaging) | Native, under 10 MB | "Media files must be under 10MB per file." Staff must download the video and "upload it to the patient's chart" by hand. | V | https://help.instinct.vet/en/articles/11993144-multimedia-messages |
| **PetDesk** | Live video calls only (documented) | No documented owner video upload was found. Video Chat is a live call joined by link. | U | https://petdesk.com/?p=264353 (search result) |
| **Otto (formerly TeleVet)** | Live video via link | The client chats, and the clinic sends a live-call link. No async upload is documented. | S | https://apps.apple.com/us/app/televet-care/id1622613509 · https://help.otto.vet/hc/en-us/articles/16065252416909 |
| PetsApp (UK) | Native (per one review) | One Capterra reviewer says clients can send pictures and videos. | U | https://www.capterra.com/p/232597/PetsApp/reviews/ |
| **PetVitality** (owner tracker) | Native, seizure entries only | v1.2.0 (2025-10-28): "Now able to add videos in seizure entries." The PDF report doesn't mention video, and Premium uploads are "photo and document uploads". | V | https://apps.apple.com/us/app/petvitality-pet-health-tracker/id6479165973 · https://petvitality.io/ |
| **Sereno: Chronic Pet Health** (owner tracker, 2026) | Native (Pro), plus an **outbound expiring link** | Records a seizure from the timer, "up to 5 minutes"; Siri opens the app with the camera already recording. Sends a seizure video "with a private link that expires after 30 days". Arthritis videos "stay on your phone", and "A QR code in the report lets your vet watch them." | V | https://apps.apple.com/hk/app/sereno-chronic-pet-health/id6776119195?l=en-GB |
| **PawAura: Dog Seizure Log** (2026) | Native, on the phone only | "One tap starts a timer AND records video… (video never leaves your phone)." The vet sees only the logged data. | V | https://apps.apple.com/us/app/pawaura-dog-seizure-log/id6790058868 |
| Safetail (pet epilepsy) | Native, paid | Search summary: "Video upload for seizures" is in the paid full version. | S | https://apps.apple.com/app/safetail/id6470747131 |
| Show My Vet: Pet Symptom Log | Reportedly native | The search summary says a short video can be attached to any episode. The store listing returned 404 twice. | **U** | https://apps.apple.com/us/app/show-my-vet-pet-symptom-log/id6791112823 |
| **WagWatch** | No video. Photos are Premium. | "Photo attachments" are Premium, and the free export excludes photos. Its vet share link is "an expiring, read-only share link your vet can open without an account". | V | https://wagwatch.app/ |
| RVC Pet Epilepsy Tracker | None found | A text seizure log, emailed to the vet. | S | https://apps.apple.com/gb/app/id992917809 |
| 11pets, DogLog, Petcube, Airvet, Anipanion, Fi, PetMeds, Pet First Aid, Vetspire client | Not found | No owner video or link feature was documented in any search (see §d). Petcube has a social video feed and 90 days of camera history, but no clip-to-vet path. | U | https://petcube.com/blog/ios-app-updates (Petcube); 11pets: https://apps.apple.com/us/app/11pets-pet-care/id1232470530 |

### Direct: how vets ask for clips today

| Source | What it says | Conf. | URL |
|---|---|---|---|
| Univ. of Glasgow Small Animal Hospital, seizure clinic (vCreate) | Carers "upload videos and photos, and answer questions related to their video on their mobile device"; secure cloud; consent taken at registration. Native upload, not a link. | V | https://www.gla.ac.uk/schools/bohvm/sah/referralhospital/services/neurology/seizureclinic/vcreate/ |
| Veterinary Wellness Centre (clinic upload page) | Drag and drop, "No account needed. No size limit."; a **"What is this for?"** picker (before an appointment, pain or mobility, behaviour, wound or skin…) plus an optional 600-character note; files deleted after 30 days. | V | https://www.veterinarywellnesscentre.com/send-files/ |
| Pieper Veterinary, neurology | "Submit a Video" via a Formstack form; current patients only. | V | https://pieperveterinary.com/specialty-services/neurology/submit-a-video/ |
| Boca Midtowne Vet | Under "What to Bring": "Short phone videos of coughing, sneezing, or snoring". These are brought to the visit, not sent ahead. | V | https://bocamidtownevet.com/coughing-sneezing-wheezing-reverse-sneezing-snoring-and-more-what-does-it-mean/ |
| Univ. of Illinois Vet Med | "A video of the episode will help your veterinarian make an accurate diagnosis." No sending method is given. | V | https://vetmed.illinois.edu/?p=5364 |
| JustAnswer vet threads | Too-large files: "post it to YouTube, Google Drive, etc."; one owner couldn't upload through a clinic's link and asked for an email or text number instead. | U (forum) | https://www.justanswer.com/dog-health/ftcrw-send-video-taken-dog-several.html |

### Indirect: human health

| Product | Video? | How | Conf. | Source |
|---|---|---|---|---|
| **Seizure Tracker** (app + SeizureTracker.com) | Native, timer and video together | "Time and videotape seizures simultaneously… When you stop the video and timer, it immediately creates an event log." Videos sync to SeizureTracker.com "for private sharing". Reviews complain that closing without saving loses the clip and its time and date. One third-party listing says videos sync to YouTube; the store listing doesn't say so. | V (YouTube claim U) | https://apps.apple.com/us/app/seizure-log/id410716391 |
| **Epsy** | Native, attached to a log | "Attach videos within the app to show your doctor at your next appointment" (2022-11-10). The same post gives consent guidance for filming another person. | V | https://epsyhealth.com/seizure-epilepsy-blog/seizure-video-recordings-how-to-do-them-well |
| Helpilepsy, Nile | None found | Diary data only. | S | https://apps.apple.com/gb/app/helpilepsy/id1276141618 · https://apps.apple.com/us/app/nile-ai/id1554756443 |
| NHS UHB, vCreate Neuro | Native upload | Pick from the camera roll, answer questions about the event, and give consent. "The original video stays on the phone." Removing the account is a request the Trust reviews. | V | https://www.uhb.nhs.uk/services/neurology/seizures-and-epilepsy/patient-and-carer-recorded-epilepsy-video-service/how-to-record-and-submit-a-video/ |
| **MyChart (Cleveland Clinic)** | Native, capped | "8 MB per photo/image and 65 MB per video." The upload guide asks patients to **label** each image ("body part followed by the side"). | V | https://my.clevelandclinic.org/resources/mychart-messaging · https://mychart.clevelandclinic.org/public/MyClevelandClinic-Upload-Files-Using-MMD.pdf |
| MyChart (Austin Regional Clinic) | No video | One "image or PDF" of "5MB or smaller" per message. | V | https://austinregionalclinic.com/patient-guide/mychart-tips/send-an-attachment-to-your-provider |
| Huckleberry | Photo into AI logging only | You photograph a daycare sheet and AI logs it. No video attachment was found. | S | https://huckleberry.zendesk.com/hc/en-us/articles/43377273904787-How-do-I-upload-an-image-in-AI-logging |
| Glow Baby, Baby Tracker, migraine and pain diaries, PT apps, dermatology photo apps | Not found or not researched | See §d. | — | — |

### Indirect: general "link out with a rich card" tools

| Product | What it does with a link | Conf. | Source |
|---|---|---|---|
| **Apple Link Presentation** (the framework behind iMessage, share sheet and Notes cards) | While fetching, the preview "first shows a placeholder link icon alongside the base URL… updates once the link's icon and title become available". "For remote URLs, cache the metadata locally to avoid… fetching it from the internet every time." Metadata is serializable. | V | https://developer.apple.com/documentation/linkpresentation/lplinkmetadata.md |
| **iMessage previews** (Mysk research, 2020-10) | Sender-side generation: the sender's device fetches the link and ships the preview as an attachment, so the recipient never opens the link. Receiver-side and server-side fetchers leak IP addresses or fetch from a server. | S | https://www.macrumors.com/2020/10/26/link-previews-may-lead-to-security-vulnerabilities/ |
| Apple Messages, Details | Per-conversation **Photos / Links / Documents** sections with "See All". Users report that See All misses items on iOS 26. | S | https://www.macrumors.com/how-to/view-media-shared-in-messages/ |
| **Slack** | A preview won't show when "you linked to a private page or file" (for example, password-protected YouTube or Vimeo), when the page has no preview data, or when more than 5 links are in one message. A link shared again in the same conversation within the hour doesn't expand again. The sender can remove a preview (long-press, *Remove Link Preview*). | V | https://slack.com/help/articles/204399343 |
| **Notion** | *Paste as bookmark* gives a block with "page title, description and URL"; *Paste as mention* gives an inline chip. A blocked embed shows "Failed to Load"; "Embeds that require logging in to an external site won't work" in the apps; Iframely "may receive the IP address of the content's viewers". | V | https://notion.com/help/embed-and-connect-other-apps |
| **Linear** | YouTube and Loom links auto-embed, with no off switch. The **"Add Link"** option instead puts a link "as a dedicated link section under the description for easy access". | S (doc 404 on fetch) | https://linear.app/docs/automatic-embeds |
| **Raindrop.io** | Broken links: "a ghost icon next to the domain name" plus a *Broken links* filter; three strictness modes (Basic: 404/410 only); false positives admitted; Pro only. A permanent copy is the fallback. The iOS share extension "predict[s] the collection where you want to save" (2023-03-28). Dedup filter. | V | https://help.raindrop.io/broken-links · https://blog.raindrop.io/ios-ipados-app-5-0-8d5dc9c14751 · https://help.raindrop.io/duplicates |
| **Day One** | Paste a YouTube or Vimeo link, or use the share extension from those apps. "Private videos may not be supported for embedding"; on the web and Windows it "stays a plain link". | V | https://dayoneapp.com/?p=2121 |
| **Things 3** | The share sheet makes a to-do from a link. A file shared from Finder is **linked, not attached**: "the file itself won't be attached". The built-in share sheet has no documented list picker. | V | http://culturedcode.com/things/support/articles/2803569/ |
| **Todoist** | Share sheet to a new task, with a project. On Android, **"Todoist Comment" → "Select a project and pick a task"** attaches to an existing task. | V | https://todoist.com/help/articles/360022131079 |
| Trello | Pasting a URL as a card title makes a "Link card" with a smart preview. Community threads say the old behaviour of using the link's image as the card cover is gone. | S | https://support.atlassian.com/trello/docs/link-cards/ |
| Pocket | Shut down 2025-07-08. User data was queued for deletion after 2025-11-12. Every saved link in it is gone. | S | https://support.mozilla.org/en-US/kb/future-of-pocket |
| Telegram | A per-chat "Shared media" screen with Media, Files and Links tabs. | S | https://core.telegram.org/blackberry/chat-media-view |

### The hosts' own rules (feed R-b, R-c and R-e)

| Host | Fact | Conf. | Source |
|---|---|---|---|
| Google Drive | "Restricted: Only people who have been given access can open the file." "Anyone with the link… without signing in to a Google Account." The help page does **not** state the default for a personal account. In Workspace it is Restricted by default. | V | https://support.google.com/drive/answer/2494822?hl=en · https://support.google.com/a/answer/12732365?hl=en |
| YouTube | Unlisted: "seen and shared by anyone with the link… don't need a Google Account". Private: only "you and whomever you choose", and the URL can't be shared. | V | https://support.google.com/youtube/answer/157177?hl=en |
| iCloud Links | Expire after 30 days and can't be extended. Apple's own page wouldn't render for the fetcher. | S | https://support.apple.com/guide/icloud/mm93a9b98683 |
| Dropbox | A view-only link can be opened and previewed without an account. Help pages and forum users disagree on which permission is the default. | S | https://help.dropbox.com/share/create-and-share-link |
| Google Drive, just after upload | Shared viewers can see "still processing" while the owner can already play the clip. Third-party guides only. | U | https://filerev.com/still-processing-video-drive/ |

---

## (b) Patterns worth stealing

| # | Pattern | Who does it | Why it works | Culprit, in one line |
|---|---|---|---|---|
| P1 | **The clip belongs to an event, not a thread** | Epsy, Seizure Tracker, PetVitality, Sereno (on the log). The contrast is Instinct, Vello and Digitail, where clips sit in a chat and Instinct staff download them to the chart by hand. | A clip with no date and no context is hard to read clinically. Pinned to the event, the time, type and notes come with it. | Keep links on the incident only (T-1), and say "on this log" in copy. This is the gap: every clinic tool floats clips in chat. |
| P2 | **Show something instantly, fill it in later** | Apple Link Presentation: a placeholder icon and the base URL, then the title and image when ready. | The owner never waits, and the card never jumps from nothing to something. | §3 step 4 already says Add never waits. Start the card as the host card (glyph and host), then upgrade in place. Never a spinner. |
| P3 | **Fetch on the sender's device, once, and cache** | iMessage (sender-side), with Apple's docs: "cache the metadata locally". | No server reads a private URL, nobody's IP leaks to the host, and no refetch cost. | This confirms T-3 and the on-phone thumbnail cache. Cite Mysk and Apple as the evidence for the team call. |
| P4 | **A quiet broken-link marker, not an error** | Raindrop: a ghost icon beside the domain, plus a filter. Basic mode counts only 404/410. | It flags rot without false alarms, and the owner can still tap through. | For the GA broken-link state: re-read on the natural second read (a new phone, §4), mark only on 404/410, and show a small marker beside the host. No banner, no schedule, so T-3's no-recheck spirit holds. |
| P5 | **A dedicated link section, apart from notes** | Linear's "Add Link" section under the description. Notion's choice of bookmark versus mention. | Links don't vanish into prose, and the section is scannable. | Matches the "Videos and links" section in §2.1. Never parse URLs out of Notes into cards. |
| P6 | **A light label for each clip, chosen by the sender** | Vet Wellness Centre's "What is this for?" picker plus a note; MyChart asks for a label ("body part + side"); vCreate asks questions about each video. | Clinical receivers ask for a label because file names (IMG_4821.MOV) say nothing. | Evidence for D-L5 (a): the added-day line plus an optional Rename. Clinics ask for a label at send time, so a label is a real need. |
| P7 | **Pick the destination record in the share sheet, and guess it first** | Todoist Android: "Todoist Comment" → project → task. Raindrop predicts the collection. Day One accepts shares from YouTube and Vimeo. | The owner starts in Photos, Drive or YouTube, and the share sheet removes the copy-switch-paste round trip. | A later rung: share to Culprit, preselect the pet and its most recent incident, one tap to change it. File it as a follow-up. It isn't v0.1. |
| P8 | **A per-subject media and links gallery** | Messages Details (Photos, Links, See All); Telegram "Shared media". | At the vet the question is "where's that clip?", not "which day was it?". | A per-pet "Videos and links" list (or a History filter "has a link"), sorted by date and type. It's the retrieval answer for visit prep. |
| P9 | **"Bring it to the visit" prompts** | Boca Midtowne's What to Bring list; Vetster's "upload before the appointment"; Epsy's "show your doctor at your next appointment". | Clips matter at one moment, the appointment, and owners forget them. | When a visit is logged or near, the visit screen lists the incidents with links since the last visit, under R-1 (on the phone, not in the report). |
| P10 | **Hand the vet an expiring link or a QR code, not the file** | Sereno (a private link that expires after 30 days; a QR code in the report); WagWatch (an expiring read-only page); the Vet2Pet PDF (a link to the cloud copy). | The vet sees the clip without an account, and the owner keeps control. | This is the shape to use if R-1 is ever revisited (D-L3 b): a QR code beside the incident in the report that opens the owner's own link. Not v0.1. |
| P11 | **Async clips beat live video** | Vet2Pet/Vetsource essay; Vetster ("live video may be blurry or laggy"). | Pets don't perform on command. A clip catches the episode. | Positioning line for the GA note: "the clip you caught at 2 a.m., on the log where it happened". |

---

## (c) Traps to avoid

1. **Paywalling the clip.** WagWatch puts photos behind Premium. Sereno puts video behind Pro. Safetail puts video upload in the paid version. A PetVitality review complains of a three-seizure cap. Culprit's free links (§6, Pets > $) are a real point of difference. Don't drift.
2. **Size walls on hosted video.** Instinct caps files at 10 MB, Cleveland Clinic MyChart at 65 MB a video, and Austin Regional's MyChart takes no video at all. Owners fall back to "send a YouTube link" anyway (JustAnswer). Links avoid the wall. Keep the rung-1 cost in mind before CUL-507.
3. **Clips stuck in a chat thread.** In Instinct, staff must download and re-upload to the chart. Vello can't even send video back. Don't build a links list detached from events.
4. **Link rot from hosts.** iCloud links expire after 30 days (S). Pocket deleted every user's saves. Private YouTube URLs can't be shared, and switching to private breaks embeds. R-c needs a per-host line in the sheet for iCloud.
5. **Restricted-by-default Drive.** Google doesn't document the personal default, but new Workspace files are Restricted. A pasted Drive link may often give the private host card (R-e). Design that card as the main case, not the edge case.
6. **Drive's "still processing" state** (U). Just after upload, a preview read can come back without a thumbnail, so the card should still say *Opens in Drive*. Expect thin previews in the first minutes.
7. **Embedding and auto-play.** Notion shows "Failed to Load" on login-gated embeds. Linear embeds can't be turned off. Day One's private YouTube won't embed. Culprit's "never embed, never play" (§6) avoids all three.
8. **Receiver-side or server-side unfurling.** It leaks viewer IPs to the host (Mysk; Notion's Iframely note). T-3 is right.
9. **Losing the event when the clip fails.** Seizure Tracker reviews: closing before save loses the video and its time and date. Culprit already saves the link even when the preview is pending or offline. Keep that.
10. **On-phone-only video that the vet never sees** (PawAura). Keeping a clip private is fine, but unreachable clips do nothing clinically. Culprit's link keeps the clip reachable from the record.
11. **Treating a link as consent to share.** Epsy's consent guidance covers filming another person. In pet clips, household members can be in frame. §6's "never to analytics or logs" matters, so keep it.

---

## (d) What I could not find or verify

- **No direct pet competitor with a paste-a-link video feature was found** (search "pet health tracker 'attach a link' video", extended mode, 2026-12-14). This is absence of evidence, not proof.
- **PetDesk, Airvet, Otto, 11pets, DogLog, Fi, Petcube, PetMeds, Pet First Aid, Anipanion, Vetspire client app:** no owner-side video or link documentation was found. PetsApp rests on one review (U).
- **Show My Vet** (listing 404 twice) and **Safetail** (search summary only) are unverified.
- **Chewy, Petriage, IDEXX Vello, Linear and the iCloud 30-day expiry** rest on search summaries because the fetches were refused.
- **Huckleberry, Glow, Baby Tracker:** no video-on-entry feature was found. Migraine and pain diaries, PT apps (for example Hinge, Sword) and dermatology photo apps (for example Miiskin) were **not researched** in this pass.
- **Google Keep, Pocket's preview behaviour, Slack's server-side fetch details, Trello's link attachments beyond link cards:** not established.
- **Google Drive's default general access for a personal (non-Workspace) account:** not stated on Google's help page. R-e still needs the fixture test.
- **R-a (does `Clipboard.hasUrlAsync` raise the iOS paste prompt):** not researched.
- **R-b fixtures** (what each host returns to a plain GET for a public and a private link) still need real requests. Nothing here replaces them.
