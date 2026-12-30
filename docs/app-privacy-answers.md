# Culprit — App Privacy Nutrition Label: Answer Sheet (B-268)

**Purpose:** the exact, transcribe-ready answers for the **App Privacy** questionnaire in App Store Connect (ASC → your app → **App Privacy** → *Get Started* / *Edit*). This is the mandatory data-collection "nutrition label," **distinct from** the hosted privacy-policy document (B-229) — but it **must match it**. A label that discloses less than the policy (or more) is a documented rejection / re-review trigger (guide step 16).

**Reference:** <https://developer.apple.com/app-store/app-privacy-details/>

**Companion docs:** guide step 14 (`docs/app-store-submission-guide.md`) · the policy this must match (`docs/legal/privacy-policy.md`) · B-268 backlog row.

---

## How to use this sheet

1. In ASC, the flow is: *"Do you or your third-party partners collect data from this app?"* → then, for each **data type** you check, ASC asks **(a)** purpose(s), **(b)** *"linked to the user's identity?"*, **(c)** *"used for tracking?"*.
2. Work down **§3 (the master table)** — it lists **every** Apple data type with a Yes/No. Check only the seven marked **COLLECT = Yes**.
3. For each of those seven, transcribe the purpose / linked / tracking answers from **§4**. They are identical across all seven (App Functionality · Linked · No tracking), which is itself the headline: **everything Culprit collects is account-linked app functionality; nothing is used for tracking, advertising, or analytics.**
4. Read **§5 (judgment calls)** before you click — three answers are non-obvious and a reviewer may probe them; §5 gives you the defense.
5. **§6** is the policy cross-check (every answer traced to a policy section, mismatches flagged). **§7** is the one-screen ASC click-path.

**Golden rule:** if you change the app's data flows or the privacy policy, re-run this sheet. The label and the policy move together.

---

## 1. Audit basis — what this sheet was built from

Answers were derived from the **actual code and schema**, not from intent:

| Source audited | What it established |
|---|---|
| `package.json` | No ad SDK, no ATT (`expo-tracking-transparency` absent), no third-party analytics/crash SDK (no Sentry/Firebase/Amplitude/Segment/Bugsnag), no `expo-device`. Notifications are `expo-notifications` **local-only** (push entitlement stripped by `plugins/withoutPushEntitlement.js`). |
| `app.json` | No `NSUserTrackingUsageDescription`; camera/photo-library purpose strings only; `ITSAppUsesNonExemptEncryption: false`; no ad/tracking config. |
| `lib/supabase.ts`, `lib/secureStore.ts` | Auth session stored encrypted in the OS keychain (SecureStore); anon key is public/RLS-gated; no device identifier read or transmitted. |
| `lib/phoneClips.ts` (Links) | The one app-made per-install id: `holder_id`, a random v4 id kept in the keychain per install and account, synced on device-clip rows. Not IDFA or IDFV, not derived from the device. Disclosed as **Device ID** (§4.7, §5.7). |
| `supabase/migrations/001–055` (23 app tables) | The full data model — all pet/account data, all account-scoped + RLS default-deny. Storage buckets: `nyx-pet-photos`, `nyx-event-attachments`, `nyx-food-photos`, `nyx-medication-photos`, `nyx-vet-attachments`, `nyx-vet-documents` (+ forward-looking `nyx-vet-reports`). |
| `supabase/functions/*` (Anthropic callers) | `extract-food-from-photo`, `extract-medication-from-photo`, `analyze-vomit`, `analyze-stool`, `generate-signal`, `ask`, `summarize-record` (§5.8), `summarize-visit` (its flag has nobody on its list; its policy text is still to be written), and `generate-report`'s **AI summary** (behind `report_ai_lead`, under its own `report_summary` consent; §5.6). Every one refuses without the `ai_boundary` yes. |
| `ai_usage` table (migration 031) | Per-account, per-feature, per-day AI-call counters (fair-use throttle) — the one app-generated, account-linked usage datum. |
| `app/settings/feedback.tsx`, `lib/appInfo.ts`, `lib/support.ts` | Support + "Share feedback" compose a **`mailto:`** opened in the user's own mail app — app version + OS travel in that email, **never to our backend**. |
| `supabase/migrations/037_ask_config.sql`, `lib/appConfig.ts` | **Ask** is limited to an allowlist (two accounts on 2026-12-29) and stores **no** conversation table. Named in policy §3 (see §5.5). |

Grep receipts (reproducible):
- No tracking/ad/analytics SDK: `grep -riE "sentry|firebase|analytics|amplitude|segment|admob|idfa|tracking-transparency" package.json` → **0 hits** (the `analytics.ts` in `lib/` is Culprit's own on-device pattern engine, not a vendor SDK).
- No push/device token: `grep -rn "getExpoPushToken\|getIosIdForVendor\|PushToken" lib/ app/` → **0 hits**.
- No device-ID library: `expo-device` absent from `package.json`.

---

## 2. Top-line gateway answers

| ASC gateway question | Answer | Why |
|---|---|---|
| **Do you or your third-party partners collect data from this app?** | **YES** | Account email/name + pet-health content are stored server-side, linked to the account. |
| **Is any data used to track you?** (the ATT sense: linked with third-party data for ads, or shared with a data broker) | **NO** | No ad networks, no ATT, no data brokers, no cross-app/third-party linking. Supabase + Anthropic are processors acting on our behalf, not trackers (§8). |

⇒ The finished label will show **"Data Linked to You"** only. The **"Data Used to Track You"** and **"Data Not Linked to You"** sections will be **empty**.

---

## 3. Master table — every Apple data type

For each collected type: **Linked = Yes**, **Tracking = No**, **Purpose = App Functionality** (details + rationale in §4). Uncollected types carry a one-line "why not" so you can click past them and defend it.

| Apple collection → data type | Collect? | Notes / why |
|---|:--:|---|
| **Contact Info** → Email Address | **YES** | Account sign-up email (Supabase Auth). §4.1 |
| **Contact Info** → Name | **YES** | Owner first + last name at sign-up (`user_profiles`). §4.2 |
| Contact Info → Phone Number | No | Never requested or stored. |
| Contact Info → Physical Address | No | Never requested or stored. |
| Contact Info → Other User Contact Info | No | — |
| **Health & Fitness** → Health | **No** | **Judgment call §5.1.** Culprit records **pet** health, not the *user's* health. Apple's "Health" is human health data (HealthKit / human-subject). Pet data is mapped to **User Content** instead. Policy is explicit: *"Pet health data is not human health data."* |
| Health & Fitness → Fitness | No | No user fitness/activity data. |
| Financial Info → Payment / Credit / Other | No | Free app; the paywall is flagged **off** for v1 (guide step 6); no StoreKit/IAP in the build. |
| **Location** → Precise Location | **No** | No location APIs. Photo EXIF is **stripped on upload** (re-encode). §5.3 |
| **Location** → Coarse Location | **No** | Same — no location collected at any granularity. |
| **Sensitive Info** → Sensitive Info | **No** | Apple's Sensitive Info = human racial/ethnic/sexual-orientation/biometric/etc. Not applicable to a pet tracker. §5.1 |
| Contacts → Contacts | No | Address book never accessed. |
| **User Content** → Photos or Videos | **YES** | Pet/symptom/food-label/med-label photos + vet documents. §4.3 |
| User Content → Emails or Text Messages | No | We store no message content (support is `mailto:`, §5.4). |
| User Content → Audio Data | No | `microphonePermission: false`; no audio capture. |
| User Content → Gameplay Content | No | N/A. |
| User Content → Customer Support | No | Feedback/support is an **optional `mailto:`** in the user's own mail app → Apple's customer-service carve-out. §5.4 |
| **User Content** → Other User Content | **YES** | The health log itself: meals, symptoms, meds/doses, weight, notes, vet visits, conditions, diet trials, pet profile fields. §4.4 |
| Browsing History | No | Not an app-web-browser; nothing tracked. |
| Search History | No | In-app food/list search is a **local filter**, not stored or transmitted as history. |
| **Identifiers** → User ID | **YES** | The Supabase account UUID that keys every row. §4.5 |
| **Identifiers** → Device ID | **YES** | Links' per-install `holder_id` (a random id the app makes per install and account, synced, linked to the account; used only so another phone can say *On your other iPhone*). Linked · App Functionality · No tracking. No IDFA/IDFV read or sent; no push token (local notifications only). PM ruling A, 2026-12-18, §4.7 · §5.7 |
| Purchases → Purchase History | No | No IAP live in v1 (paywall off). |
| **Usage Data** → Product Interaction | **YES** *(recommended)* | The `ai_usage` fair-use counter (per-account AI-feature call counts). **Judgment call §5.2** — disclosed to match the policy's "Usage metering" section. |
| Usage Data → Advertising Data | No | No ads anywhere. |
| Usage Data → Other Usage Data | No | No other behavioral/usage collection (no analytics SDK). |
| **Diagnostics** → Crash Data | **No** | No crash-reporting SDK in v1 (policy commits to updating the label first if added). §5.4 |
| Diagnostics → Performance Data | No | No performance/telemetry SDK. |
| Diagnostics → Other Diagnostic Data | No | App version + OS exist only inside the **user-sent** support `mailto:` → carve-out §5.4. |
| Other Data → Other Data Types | No | Nothing outside the above. |

**Collected (7):** Email Address · Name · Photos or Videos · Other User Content · User ID · Device ID · Product Interaction.

---

## 4. Detail per collected type — the exact ASC sub-answers

Every one of the seven: **Purposes → check "App Functionality" only** · **Linked to identity → Yes** · **Used for tracking → No.** Below is the per-type source + the reason no other purpose applies.

### 4.1 Contact Info → Email Address — **Yes / Linked / No tracking / App Functionality**
- **Source:** collected at sign-up; stored by Supabase Auth (`auth.users`). Password is a salted hash we never see (not a disclosable data type).
- **Purpose = App Functionality only:** authentication + **transactional** email (account confirmation). **Not** "Developer's Advertising or Marketing" — policy §2: *"We do not send marketing email."* Do **not** check Analytics or Product Personalization.
- **Policy trace:** §1 "Account information," §2 "Account email."

### 4.2 Contact Info → Name — **Yes / Linked / No tracking / App Functionality**
- **Source:** owner first + last name at sign-up (`user_profiles`, migration 027).
- **Purpose = App Functionality:** identifies the account / shown back to the owner in-app. Not used for personalization-in-the-ad-sense, analytics, or marketing.
- **Policy trace:** §1 "Your first and last name."

### 4.3 User Content → Photos or Videos — **Yes / Linked / No tracking / App Functionality**
- **Source:** pet profile photos (`nyx-pet-photos`), event/symptom photos (`nyx-event-attachments`), food-package photos (`nyx-food-photos`), medication-label photos (`nyx-medication-photos`), vet-visit attachments + documents (`nyx-vet-attachments`, `nyx-vet-documents`). Some are sent to **Anthropic**, only after the owner allows AI reading: label photos when they add a food or medicine by photo; vomit and stool photos on their own when logged or added (§8; policy §3).
- **Purpose = App Functionality:** store/sync the photo, extract label data, produce the observational read. No ads/analytics/marketing.
- **Location note:** re-encoded on upload → EXIF/GPS stripped before leaving the device (so this does **not** pull in "Location"; §5.3).
- **Policy trace:** §1 "Photos and files," §3 AI features.

### 4.4 User Content → Other User Content — **Yes / Linked / No tracking / App Functionality**
- **Source:** the structured health log the owner enters — `events`, `meals`, `medications`/`medication_administrations`, `weight_checks`, `vet_visits`, `conditions`, `diet_trials`/`diet_trial_foods`, `feeding_arrangements`, `food_items` (per-account library), notes, and pet profile fields (`pets`: name/species/breed/sex/birth date). Derived artifacts (`ai_signals` pattern findings, `event_ai_analysis` reads, `vet_reports`) are computed from this same content.
- **Purpose = App Functionality:** the core product — store the logs, sync across the owner's devices, compute trends/pattern findings/vet reports (deterministically, our own server code). No ads/analytics/marketing.
- **Policy trace:** §1 "Pet profile" + "Health log," §2 "To run the app."

### 4.5 Identifiers → User ID — **Yes / Linked / No tracking / App Functionality**
- **Source:** the Supabase auth user UUID (`auth.uid()`) that keys every row and every RLS policy. (No advertising ID; Links' per-install `holder_id` is the Device ID, §4.7.)
- **Purpose = App Functionality:** it *is* the account identity — authentication + per-account row-level security.
- **Policy trace:** §4 "Database access is enforced per-account with row-level security."

### 4.6 Usage Data → Product Interaction — **Yes / Linked / No tracking / App Functionality**  *(recommended — see §5.2)*
- **Source:** `ai_usage` (migration 031) — per-account, per-AI-feature, per-day/-month call counts, incremented server-side before each Anthropic call to enforce fair-use caps. The vet report summary adds `report_summary` (CUL-2304) and Record's summary adds `record_summary`, both counted per pet and the same on every tier; Ask counts `ask_message` and `ask_conversation`. Owner-readable via RLS; no client write path; folds into the delete cascade.
- **Purpose = App Functionality:** abuse/fair-use bounding so no single account can exhaust the service (Apple files fraud-prevention/security under App Functionality). **Not** Analytics — it is never used to study behavior, and never leaves our infrastructure.
- **Policy trace:** §1 "Usage metering (generated by the app)."

### 4.7 Identifiers → Device ID — **Yes / Linked / No tracking / App Functionality**  *(PM ruling A, 2026-12-18; §5.7)*
- **Source:** `holder_id` on a Links device-clip row: a random v4 id the app makes once per install and account, kept in the keychain (`lib/phoneClips.ts`, migrations 132–133), synced with the account. Not IDFA or IDFV and not derived from the device; disclosed because Apple's Device ID covers "other device-level ID".
- **Purpose = App Functionality:** it only tells the owner's phones apart, so another phone can say *On your other iPhone*. No ads, analytics, or marketing.
- **Policy trace:** §1 "Videos from your phone stay on your phone" ("a random code that tells your phones apart").

---

## 5. Judgment calls — read before you click

### 5.1 Pet health is **User Content**, not "Health & Fitness" / "Sensitive Info" (highest-scrutiny answer)
Apple's **Health** data type is *human* health/medical data (HealthKit, Clinical Health Records, human-subject research). Apple's **Sensitive Info** is *human* protected-class data. Everything clinical in Culprit is **about the pet** — so the accurate mapping is **User Content** (Photos + Other User Content), and **Health & Fitness = No**, **Sensitive Info = No**.
- **This is the single answer a reviewer is most likely to question.** The defense is one sentence and it is already in the policy (§ scope note): *"Pet health data is not human health data under laws like HIPAA … we treat it as sensitive anyway."* We treat it as sensitive operationally (RLS default-deny, encryption, hard-delete), but it is **not** the user's health data, which is what Apple's category asks about.
- Consistency check: the app-wide `hasSeverity: false` posture and the "not a diagnosis" framing already say Culprit does not hold *human* medical data.

### 5.2 Usage metering (`ai_usage`) → disclose as **Product Interaction** *(recommended)*
**Deciding:** whether the fair-use AI-call counter is a disclosed "Usage Data → Product Interaction" datum, or an internal security counter that need not be listed.
- **Option A — disclose (recommended).** It is app-generated data about *how the user interacts with the app* (count of feature uses), transmitted off-device and stored linked to the account — which meets Apple's definition of "collect," and the policy **already discloses it** (§1 "Usage metering"). Listing it (Linked · No tracking · App Functionality) keeps label and policy in lockstep. *Why recommended:* the requirement is that the label match the policy; the carve-out for undisclosed data requires it be *user-provided in the UI*, which this counter is not — so non-disclosure is the weaker position.
- **Option B — omit** as pure security/operational data. Defensible in spirit (it is a throttle, not analytics) but it creates a policy-discloses-more-than-label gap, the exact asymmetry §14 review flags.
- **Consequence:** choosing A adds one row (Product Interaction) to the label; choosing B means also softening the policy's "Usage metering" paragraph so the two still agree. **Recommendation: A.** If the PM prefers B, edit both surfaces together, never just one.

### 5.3 Location = **No**, deliberately, despite photos
Photographing a food package reads the photo's **timestamp** (EXIF *date-taken*) to date the entry — **not** its location. Every upload is re-encoded, which strips GPS and other embedded metadata *before it leaves the device* (`lib/storage.ts`; policy §1 + §3). No location API is called anywhere. So neither Precise nor Coarse Location is collected. Policy §1: *"We do not collect your device's location, and we do not use photo location metadata."*

The account's **time zone** (`user_profiles.timezone`, stamped from the phone's setting) is not Location by Apple's definition: it is a setting, not a position. It is named in policy §1 since 2026-12-29 and sits with **Other User Content**.

### 5.4 Support/feedback + app-version/OS → **not collected** (customer-service carve-out)
"Contact support" and "Share feedback" build a **`mailto:`** and hand off to the user's own mail app (`app/settings/feedback.tsx`, `lib/support.ts`); the app version + OS string (`lib/appInfo.ts`) rides *inside that email*, which the user sends themselves. Nothing is transmitted to our backend, and it is optional customer-service content → Apple does not require disclosing it. Hence **Customer Support = No** and **Diagnostics = No**. (No crash/telemetry SDK exists; the policy commits to updating the label *before* adding one.)

### 5.5 Ask → named in policy §3, no new label entry (2026-12-29)
The `ask` Edge Function sends a typed question, up to six earlier turns and the parts of the record it looks up to Anthropic, and can start a photo read. It is limited to an allowlist and stores **no** conversation table. Policy §3 names it, field by field (§5.8). Everything it sends is already-disclosed User Content (§4.3, §4.4) processed for App Functionality, so it adds **no** label entry. The question itself is **Other User Content**, not Search History: we keep no copy, and it is a message to a feature, not a search of a catalog.
- **Watch-item:** if Ask gains a new data type or a stored transcript, re-run this sheet and policy §3.

---

### 5.6 The vet report's AI summary → its own consent, dark until the flag turns on (CUL-2304)
The summary (spec `docs/nyx-vet-report-v2-requirements.md` §9) sends Anthropic the **computed facts the report already prints**: pet name and species, the report's dates, the band and record lines with their counts and dates, the trial line. The gate (`supabase/functions/_shared/reportSummaryGate.ts`) refuses unless **both** `ai_boundary` and `report_summary` say yes, and its payload allowlist refuses the fields that hold notes, questions for the vet, quotes, owner, vet or clinic identity, and photos. Names do cross by design: the pet's name and the food, medicine and trial-protein names in the record lines (the policy paragraph says so). Everything it sends is already-disclosed **Other User Content** (§4.4) processed for **App Functionality**, so it adds **no label entry**. It does add a **policy §3 paragraph** ("Vet report summary"), written now so the policy names the use before `report_ai_lead` reaches anyone (spec §9.3).
- **Before the flag reaches anyone:** the summary pipeline makes the paragraph's promises true (stored on the saved report and deleted with it and with the account; the checker runs on Anthropic; the call site checks the final payload), the paragraph is published (culprit-web) with its withdrawal sentence (CUL-2447: new summaries stop; an unsent draft's summary is removed when that report is next prepared or sent; a sent copy is unchanged). §1's usage-metering list names the summary since 2026-12-29.

### 5.7 Links: videos and links on a log or a food (CUL-3265, 2026-12-18)
Checked against the flows in `docs/nyx-links-requirements.md` §4, §6, §7 and the code (`lib/linkPreview.ts`, `lib/phoneClips.ts`, `lib/clipWhere.ts`, migrations 132 and 133).
- **A pasted or shared link** (address, the owner's name for it, the page's title and site name) is stored with the account (`event_links`, `food_items.link_*`): **Other User Content** (§4.4), already checked. **Browsing History stays No:** it is an address the owner chose to add to a log, not a record of pages viewed, and the app keeps no history of what was opened.
- **A phone video** never leaves the phone and is excluded from the iCloud backup. Its synced marker (length, device kind such as "iPhone", never the device's name) is **Other User Content**. **Photos or Videos** already covers photos and is not changed by a video that is never collected.
- **The preview request** goes from the phone straight to the link's site (no cookies, a generic user agent, never through a Culprit server). Nothing about it is collected by us, so it adds no label entry; the policy (§1, "The preview request") says the site sees the phone's network address.
- **The holder id is disclosed as Device ID (PM ruling A, 2026-12-18, recorded on CUL-3265).** A device-clip row carries `holder_id`: a random v4 id made once per install and account (keychain, `lib/phoneClips.ts`), synced, linked to the account, and used only so another phone can say *On your other iPhone*. It is not IDFA or IDFV and is not derived from the device, but Apple's **Identifiers → Device ID** reads "the device's advertising identifier, or other device-level ID".
  - **Ruled:** A, disclose it: **Device ID** (Linked, App Functionality, No tracking). A per-install id that leaves the phone linked to the account is the conservative reading, it costs one label row, and it cannot be the "label discloses less than the app does" rejection. Option B (leave Device ID at No, as part of the User Content row) was not taken.
  - **Applied:** §3's Device ID row, §4.7, §6, §7's click-path (seven types) and §10's sentence. The policy already describes the code (§1, "Videos from your phone stay on your phone"), so it is unchanged.

### 5.8 Record's summary, and Ask reading the owner's words → no new label entry (2026-12-29)
Both need the `ai_boundary` yes **and** the `record_reading` yes under today's wording (`recordReadingCopy`, `constants/aiConsentCopy.ts`). Everything sent is **Other User Content** (§4.4) for **App Functionality**. The stored summary (`record_summaries`, migration 137) is derived from the same content, as `ai_signals` is. **A field added to either request is a change to the policy and to the consent wording.**

**What `summarize-record` sends** (`model.ts`: `writerRequest`, `secondLookRequest`; built by `facts.ts`):

| In the request | Policy §3 words |
|---|---|
| `pet.name`, `pet.pronouns` (from the pet's sex) | "your pet's name, and whether to say she, he or they" |
| Sign facts: counts, days, windows, possible repeats, days with entries | "counts and dates worked out from what you logged" |
| Meal facts: meals, treats, refused, not finished, no mark, bowls left out, the last meal's day | the same line: "meals and treats and how much was eaten" |
| Food facts: the days a food was first logged | "counts and dates worked out from what you logged" |
| Medicine facts: the day each was first logged, doses logged, not given in full, unconfirmed, and the day of a missed or unconfirmed dose with no medicine recorded | the same line: "medicines and doses" |
| Weight fact: the last two weigh-ins and a higher earlier one, with days | "weights and their dates" |
| Trial facts: first and last day | "a diet trial's dates" |
| Chapter `from` and `to`, "since the last visit" windows (visits in the clinic only) | "the dates of vet visits" |
| Note facts: up to eight short notes on symptoms (none while a warning shows) | "short notes you wrote on symptoms, word for word" |
| `<warning>`: the live warnings' words, with any food or medicine they name replaced by plain words (second look only) | "when a warning about your pet is showing, its words, with any food or medicine name taken out" |
| `<draft>`, `<broken_rules>`, `<lines>` | "the AI's own draft" |

**No food, medicine or trial protein is named in either request since CUL-3445 (2026-12-29).** The stored summary still keys each dose it counts by its medicine's name, in lower case, and goes back to the owner's own phone with it. Policy §3's summary list and the consent sheet's summary paragraph no longer list them since CUL-3529 (2026-12-30); the Settings line still does, for Ask.

Never in it: a food's, medicine's or protein's name, a photo, a Noticed answer (`check_in` is excluded in the query), a note on a meal, dose, weigh-in or visit, an id, the owner's name or email, a clinic or vet's name.

**What `ask` sends** (`index.ts` `runAskLoop`; results from `tools.ts`):

| In the request | Policy §3 words |
|---|---|
| The question, the last six turns, pet name, species | "each question you type ... with your pet's name and species, up to six of the latest questions and answers" |
| `count_symptom`, `symptom_trend`, `time_of_day` | "how often a symptom was logged, when, and at what time of day" |
| `recent_events`, `recall_event`, `last_symptom`, `photo_presence`: type, time or span, has a photo | "entries: what kind each one is ..." |
| The same tools' `cachedRead`, and `read_photo` | "what earlier AI reads of vomit and stool photos found, and whether you edited them" |
| `intake_summary`, `intake_trend`, `top_foods`, `top_proteins`, `free_fed` | "meals: food names, types and proteins ..." |
| `medications`: name, dose amount, active, counts, last given | "medicines: their names, the dose amount you typed ..." |
| `weight_summary`, `diet_trial_status`, and a weight finding's source and entry day | "weights, their dates and where each was taken, and how far along a current diet trial is" |
| `engine_findings`: type, the whole cached payload, the care state word. The payload can hold a visit's or a booking's date (`careContext`, `careState` text), the owner's answer about their vet, and the time zone (`timeofday_clustering.timezone`) | "Culprit's own pattern findings and warnings ... the dates of past and booked vet visits, your time zone, and what you told the app about your vet" |
| `id`, `eventIds`, `foodItemId`, `medicationId`, and a finding's `bookedVisit.appointmentId` | "the internal codes our database uses" |
| **Only with `record_reading`:** `note`, `description`, `foreignMaterialNote`, and earlier answers in full | "Ask, reading what you've written" |
| `visit_summary` (its own flag and its own yes): the date, lines from the notes and questions, other visits' dates, whether the paperwork holds a call instruction | "If visit summaries are also available on your account ..." |

---

## 6. Policy cross-check — every answer traces to the policy (no mismatch)

| Label answer | Privacy-policy anchor | Agree? |
|---|---|:--:|
| Email + Name collected, App Functionality, no marketing | §1 Account info; §2 "we send transactional email only … not marketing" | ✅ |
| Photos collected (pet/symptom/food/med/vet); with AI reading on, label photos go to Anthropic when added and vomit and stool photos on their own | §1 Photos and files; §3 AI features | ✅ |
| Other User Content (the health log) collected, computed into trends/reports on our own servers | §1 Health log; §2 "To run the app" | ✅ |
| User ID collected; per-account RLS | §4 "row-level security"; §10 Security | ✅ |
| Product Interaction (usage metering) collected, internal only, never shared | §1 "Usage metering … never shared, never used for any other purpose" | ✅ |
| Vet report AI summary: computed report facts to Anthropic, own consent, no owner words or photos; no new label type | §3 "Vet report summary (separate permission)" | ✅ |
| Record's summary and Ask, field by field, under a second yes; no new label type | §3 "Ask" and "Reading your record (separate permission)"; §6 the stored summary; §7 | ✅ (§5.8) |
| Links: link addresses and video markers are Other User Content; videos never leave the phone; the preview request goes phone to site | §1 "Videos and links"; §3 "never sent to Anthropic"; §6, §7 | ✅ |
| **No** Location (EXIF stripped; no location API) | §1 "We do not collect … location"; §3 metadata stripped | ✅ |
| **No** tracking / ads / data brokers / model training | §1 "No advertising identifiers…"; §2 "We do not sell your data"; §3 "not used to train" | ✅ |
| **No** Diagnostics SDK (crash/perf); version+OS only via user's `mailto:` | §1 "No analytics or behavioral tracking SDKs, and no crash-reporting SDKs"; §2 Support | ✅ |
| Device ID collected: Links' app-made `holder_id`, linked, App Functionality only; not IDFA/IDFV | §1 "Videos from your phone stay on your phone" ("a random code that tells your phones apart … not your device's identifier"); §1 "No advertising identifiers" | ✅ |
| **No** push token (local notifications only) | §1 "What we do NOT collect"; policy silent on push (consistent — none exists) | ✅ |
| Everything deletable in-app (hard delete) — supports "Data Linked to You" honesty | §7 Deleting your account | ✅ |

**Mismatches found and corrected 2026-12-29:** policy §3 said every AI use was "triggered by an action you take", that symptom photos go "when you request an AI read", and that pattern phrasing sends only the finding; it did not name Ask or Record's summary. No label answer changes. **Still open:** the visit summary itself is not in the policy. Nobody has it; its text comes before its flag gains anyone.

**Two policy placeholders that gate publishing the *policy* (not this label):** Operator legal name (§Operator) and email-provider name (§4) are still `[...]`. They do not change any label answer, but the hosted policy the label points to must have them filled before submission (guide step 3 / B-229).

---

## 7. ASC click-path (one screen)

1. **App Privacy → Get Started.** *"Do you or your third-party partners collect data?"* → **Yes.**
2. Check exactly these seven data types:
   - Contact Info → **Email Address**
   - Contact Info → **Name**
   - User Content → **Photos or Videos**
   - User Content → **Other User Content**
   - Identifiers → **User ID**
   - Identifiers → **Device ID** *(per §5.7 — ruled A, 2026-12-18)*
   - Usage Data → **Product Interaction** *(per §5.2 — recommended)*
3. For **each** of the seven, on its follow-up screens (Device ID included: App Functionality · Linked Yes · Tracking No):
   - **Purpose:** check **App Functionality** only. (Leave Third-Party Advertising, Developer's Advertising or Marketing, Analytics, Product Personalization, Other Purposes **unchecked**.)
   - **"Is this data linked to the user's identity?"** → **Yes.**
   - **"Do you use this data for tracking purposes?"** → **No.**
4. Leave every other data type **unchecked** (§3).
5. **Save** → **Publish.** Confirm the preview shows **Data Linked to You** populated with the seven, and **Data Used to Track You** = *(none)*.

**Expected published label:** *Data Linked to You* — Email Address, Name, Photos or Videos, Other User Content, User ID, Device ID, Product Interaction. *Data Used to Track You* — none. *Data Not Linked to You* — none.

---

## 8. Third-party processors (for reviewer questions — not a separate label field)

The questionnaire discloses **data types**, not processor names (that is the policy's job, §3/§4). Both third parties are **service providers/processors** acting on Culprit's behalf, which is why **Tracking = No** holds:
- **Supabase** — auth, database, storage, Edge Functions (our infrastructure; TLS + at-rest encryption; per-account RLS). Not an independent collector, not an ad network.
- **Anthropic** — processes only the specific inputs in policy §3, and only after the owner allows it. Under Anthropic's commercial API terms, inputs are **not used to train models** and are retained only briefly for abuse monitoring. Not an ad network or data broker.

Neither links Culprit's data with third-party data for advertising, and neither is a data broker — so nothing here is "tracking" in the ATT sense.

---

## 9. PM action items

- [ ] **Ratify §5.2 (usage metering).** Recommended: disclose `ai_usage` as **Usage Data → Product Interaction** (the sheet assumes this). If you prefer to omit it, tell me and I'll soften the policy's "Usage metering" paragraph so the two still match — never change only one.
- [ ] **Approve the policy §3 "Vet report summary" paragraph** (CUL-2304, Tier-2) before `report_ai_lead` reaches any account; no label answer changes (§5.6).
- [ ] **Transcribe §7 into ASC** (App Privacy section) when ready — the seven checks + identical purpose/linked/tracking answers.
- [ ] **Before submission (policy, not label):** fill the two policy placeholders — Operator legal name and email-provider name (§4) — so the hosted privacy policy the label links to is complete (guide step 3 / B-229).
- [ ] **Approve the policy wording of 2026-12-29** (§3's "Ask" and "Reading your record", §1, §6) and publish it before `record_ai` reaches anyone else.
- [ ] **Watch-item:** when **Ask** is turned on for more owners (`ask_enabled`), re-run this sheet (§5.5). Policy §3 already names it.
- [x] **Rule §5.7 (Links' holder id → Device ID)** before entering the label for the store version that describes Links. Ruled A, disclose it (2026-12-18).
- [ ] After entering it in ASC, confirm step 14: `Guide step 14 complete: nutrition label entered in ASC.`

---

## 10. One-line summary (the whole label in a sentence)

> Culprit collects the owner's **email + name**, the **pet-health content** they log (photos + structured logs), the **account ID** that keys it, the **device ID** the app makes per phone to tell the owner's phones apart, and an internal **AI-usage counter** — all **linked to the account**, all for **app functionality**, and **none** used for tracking, advertising, analytics, or model training.
