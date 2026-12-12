# Owner voice: what real owners have written about apps like this one

**Version:** 0.1 (pre-registration only; no review read yet) · **Last Updated:** 2026-12-12 · 🌱 Living
**What this is:** the voice file of [`docs/synthetic-testing-protocol.md`](./synthetic-testing-protocol.md) §8. Every row is something real pet owners wrote in a public App Store review of an app on the competitive watchlist, coded and paraphrased. A simulated owner's want counts only when a row here stands behind it (§6 of the protocol).
**What this is not:** a measure of demand. A count here is a count of reviews that say a thing. It is never a share of owners, and it ranks nothing (§1.7).
**Raw reviews are not in this repository**, which is public. Rows carry a paraphrase, the apps, the date range and a count.
**Reads:** read 1, 2026-12-12, [CUL-3166](https://linear.app/projectnyx/issue/CUL-3166). A later read adds a dated entry to §1.8 and never rewrites an earlier read's method.

---

## 1. How read 1 is made (pre-registered)

This section was committed and pushed before any review text was opened; git dates it. It is not edited after that commit. Any deviation is stated in §2.0, before any number.

### 1.1 The corpus

- **Apps:** all 175 listings in `scripts/competitive/watchlist.json` at `main` 747a5df4.
- **Source:** the public US App Store review feed, newest first, up to 10 pages of 50 reviews for each app (the feed's cap is 500). The request carries the app's id and nothing else.
- **Text:** the whole review, title and body. The December competitive brief (§4.1) counted keywords on reviews cut at about 400 characters; this read supersedes those counts where they differ and says so.
- **Unit:** one review. A review can carry several codes.

### 1.2 Which reviews are read

Each app is placed in a group from its store listing, before its reviews are opened.

| Group | Apps | What is read |
|---|---|---|
| **A · Owner trackers** | Every app in lanes M1, M2, M6 and V-M2 whose listing names a pet and is not a game | Every review |
| **B · Human diaries** | Apps in those lanes whose listing names no pet (Bearable, mySymptoms, Monash FODMAP, Lergy, Allergy Log, KoruIn and the like) | Only reviews that match `dog, cat, pet, pets, puppy, kitten, vet, veterinar*` as whole words. These are owners using a human app for an animal |
| **C · Clinic, shop, device, brand** | Lanes M3 and M4, less the tools made for vets | Only reviews that match a record word: `symptom, vomit, diarrh*, stool, poop, itch, allerg*, trial, journal, diary, records, vaccin*, export, spreadsheet, medication, meds, dose, weight, log / logs / logged / logging, reminder`, or `track*` within four words of `health, symptom, food, meal, weight, med` |
| **Not read** | Games and the shop that share the name; tools made for vets (scribes, the vet side of a telehealth app); a listing that no longer resolves | Nothing. Listed by name in §2.1 |

For groups B and C the report gives both numbers: reviews fetched, and reviews that matched and were read. A matched review that turns out not to be about keeping a pet's record is coded `off-topic` and stays in the count of reviews read.

### 1.3 The codes

Each review read gets:

1. **Kind**, one or more: `want` (asks for something the app lacks), `complaint` (something the app does badly or took away), `praise` (something specific the app does for them), or `no content` (one word, spam, unreadable, off-topic). Praise that names nothing ("love it") is `no content`: the protocol discards praise that is not specific.
2. **Need**, one per kind coded. The codebook is open. It starts from the themes the December brief found by keyword and grows as reviews raise new ones; §2.2 lists every theme added during the read.

   Starting themes: price and paywall · ads · data held back or export · lost data and bugs · sharing with the vet (report, print, email) · more than one carer · more than one pet · reminders · records (vaccines, documents, appointments) · medication and doses · food and intake · symptoms (gut, skin, other) · weight · a long illness tracked day to day · AI features · sync, widget, watch · effort to log · customising what is tracked · what they used before · privacy and account.
3. **Owner situation**, only when the review states it, never inferred from the app it was left on: the protocol's segments (W1 diet trial · W2 fussy or sick cat · W3 newly worried, no vet yet · O1 long illness · O2 medication and routine, shared care · O3 records and reminders · O4 puppy, kitten or a healthy pet's journal · O5 senior pet · O6 three or more pets · O7 switcher), or `unstated`. A review can state two.
4. **Species**, when stated.

### 1.4 What becomes a row

- A **row** needs at least two reviews by different reviewers saying the same thing.
- Something said once goes in the *Heard once* list (§3.4). It can still anchor a Gap, marked n=1.
- Each row gives: the kind, the need, the owner situations that stated it, the count as N of M reviews read in its group, the apps, the date range, and one paraphrased line. No reviewer name and no raw quote.

### 1.5 Counting rules

- M is the number of reviews read in the group (§1.2), `no content` included.
- **Launch clusters.** An app with ten or more reviews of which 70% or more fall in one calendar month is flagged. Its praise is counted in a separate column, because a new listing's first month is weak evidence of use (December brief §4.1).
- A review not in English is read if the coder can read it and is counted either way.
- Reviews are not weighted by stars, length or date.

### 1.6 The segment check

The protocol marks four segments as guesses (O3 records and reminders, O4 puppy or healthy journal, O5 senior pet, O6 three or more pets). Decision rule, fixed here: a guessed segment is **shown** when at least 3 reviews on at least 2 apps state that situation. Otherwise it stays a guess. The check reports the count for every segment, including the ones already marked real.

### 1.7 What this file cannot say, whatever it finds

- **How common a need is among owners.** People who write reviews are the delighted and the angry; the middle is silent.
- **Anything about owners in the middle of a diet trial as a group.** The December brief found 12 of 14 small wedge rivals have no written US review. The corpus is adjacent apps.
- **Anything outside the US iOS App Store.** Reddit, Facebook groups and Google Play are not reachable from here.
- **Whether Culprit serves a need.** That is the verifier's check in a simulated round, not this file's.

### 1.8 The coding check

One coder (this session) codes every review. Afterwards a second coder that has not seen the first coder's codes (an isolated agent, given this section and the final theme list, not a simulated owner) codes a random sample of 10% of the reviews read in group A, drawn with a fixed seed. The report gives agreement on kind and on need as N of M, and lists the themes where the two disagreed most. Decision rule: a theme where the coders agree on fewer than 6 in 10 of the sampled reviews either coder gave it is marked *loosely coded* in its rows.

---

## 2. Read 1: results

*Not yet written. Appended after the read.*
