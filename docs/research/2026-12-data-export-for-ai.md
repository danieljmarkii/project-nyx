# Data export in the age of AI: how assistants take in a person's own data, and what an AI-ready export looks like (December 2026)

**Date:** 2026-12-11
**Status:** 🧊 Frozen evidence, re-verify at use. Evidence only; the decisions live in `docs/nyx-data-export-requirements.md` and on [CUL-232](https://linear.app/projectnyx/issue/CUL-232).
**Context:** the December competitive pass (`docs/culprit-competitive-landscape-2026-12.md` §8.6) named data export a table-stakes gap. The PM asked what an export looks like "in the age of AI", beyond a spreadsheet dump. This brief is the delta since `docs/research/2026-10-ask-or-mcp-landscape.md` (2026-10-28, on PR #1341 at the time of writing) plus a sweep of export patterns.

**Evidence tags.** `[E]` verified on a page a research lane fetched on 2026-12-11 (a vendor page means *the vendor says so*). `[A]` a search snippet, a secondary report, or an inference. `[R]` a repo or Linear fact. `†` older than six months (before 2026-06-11).

## 0. Method and limits

Two isolated lanes ran on 2026-12-11: (1) how consumer assistants ingest a person's data from another app, September to December 2026; (2) AI-native export patterns, format evidence, portability rules and trust patterns. About 100 tool calls in all, read only. Limits: Whoop's export page and YNAB's support page refused fetching; OpenAI's consumer skill availability and several pet items rest on snippets. Nothing was installed or tested.

## 1. Summary (facts, not recommendations)

1. **The leading form of "bring your data to AI" in 2026 is a live, read-only connector, not a file.** Copilot Money (read-only MCP, GA 2026-10-27) `[E]`; Monarch (beta) `[A]`; Readwise and Granola (hosted MCP) `[A]`; Function, Withings and Strava (paid, from the October brief). No consumer health or pet app was found shipping an export file designed for an AI to read `[A]`.
2. **Pet companies have started connecting to assistants.** PetClaw ships a Claude custom connector that reads and writes its pet record, on a $15/month Pro tier, launch date not stated `[E]` (petclaw.app). Vet-Files ships a booking connector for ChatGPT and Claude, "new since 10 Oct 2026", with pet name, species, breed, sex and birth date and explicitly no medical records `[E]` (vet-files.com/en/book-via-ai). ChatGPT's plugin directory lists Pearl and PawsRx, neither touching records `[E]`. This contradicts the October brief's §1.1 ("no pet or veterinary company exposes an individual pet's record"); PetClaw may predate it.
3. **"Copy as Markdown / Open in ChatGPT / Open in Claude" is mainstream in developer tools:** Linear's "Copy issues as Markdown for LLMs" (2025-02-13†) and "copy as prompt" (2026-02-26†) `[A]`; Mintlify documentation sites' contextual menu `[A]`; Claude's memory import works by having the other assistant export a pasteable block (2026-03-02†) `[E]`.
4. **Assistants count long logs badly.** WearableQA (arXiv 2609.05405, September 2026): 14 LLMs over up to ~500 days of real wearable data scored 19.6% to 72.9%, weakest at deriving answers from raw measurements `[A]`. Counting capacity falls well below the context window, and item count hurts more than raw length (ACL 2026) `[A]`. Code-based analysis cut misreadings in Google's PHIA (Nature Communications, January 2026†) `[A]`.
5. **Format evidence favours readable records plus precomputed summaries, and code for exact sums.** On 1,000 rows (one model, GPT-4.1-nano, 2025-09-30†), lookup accuracy was Markdown key-value 60.7%, JSON 52.3%, Markdown table 51.9%, CSV 44.3%; CSV used 2.7x fewer tokens `[E]`. Microsoft found stating the format and summarising key values first helps (2024†) `[E]`. Anthropic advises long data first, question last, documents wrapped with source metadata `[E]`.
6. **Code execution now reaches free phone users.** Claude runs Python over uploaded CSV/TSV on every plan including Free, on iOS and Android, 30 MB per file `[E]`. ChatGPT Free: 3 uploads a day, 5 files per project, CSV up to ~50 MB `[E]`. Gemini: 10 files of 100 MB per prompt; cross-chat reuse is paid `[E]`.
7. **No assistant documents a phone link that opens with a file attached.** Claude's `claude://claude.ai/new?q=` prefills on desktop, truncated near 14,000 characters `[E]`; ChatGPT's `?q=` is undocumented `[A]`; Gemini has no working prefill (forum, 2026-11-23) `[E]`. Sharing a file to ChatGPT from the iOS share sheet works and opens a new chat `[A]`.
8. **A private "living link" does not reach assistants reliably.** ChatGPT treats a URL no independent index has seen as unverified and may skip it (2026-01-28†) `[E]`; ChatGPT scheduled tasks fail to fetch arbitrary HTTPS JSON ("DisabledError", 2026-11-22; support could not confirm, 2026-12-09) `[E]`.
9. **Skills became a shared format, but consumer sharing is gated.** Gemini moved Gems onto `SKILL.md` skills (rollout from 2026-10-13; personal Gems converted 2026-11-17) and says skills from other platforms can be copied in `[E]`. ChatGPT Skills are documented for Business, Enterprise, Healthcare and Edu only `[E]`. Claude lets any plan upload a skill; sharing is Team and Enterprise `[A]`. No consumer health app ships a skill to its users `[A]`.
10. **Assistants keep growing health hubs that take third-party data, none for animals.** ChatGPT Health reached Android and desktop (2026-11-18) and US Labcorp and Quest results (2026-12-09) `[E]`; athenahealth launched a patient-record connector for Claude (2026-11-03) `[A]`.

## 2. Portability rules and standards

- **EU Data Act:** user access rights apply from 2025-09-12†; access by design from 2026-09-12 `[A]`. **US state privacy laws** widely grant a "portable and readily usable" copy, with size thresholds; Alabama, Louisiana, Oklahoma and Vermont added laws in 2026 `[A]`. Whether a pet's record is the owner's personal data, and whether thresholds reach a pre-launch company, is a question for counsel `[A]`.
- **Data Transfer Initiative:** five AI portability principles; its 2026-12-08 check-in records Gemini and Meta shipping memory import and argues for porting a distilled "knowledge" layer with provenance pointers back to raw data `[E]`. CDT's "Selective Memory" redacts before porting (2026) `[A]`.
- **CMS Interoperability Framework** (pledges July 2025†; page modified 2026-08-05): "Kill the Clipboard" requires FHIR via QR, SMART Health Cards or SMART Health Links; conversational AI apps must "clearly indicate when the results are AI-generated" and carry disclaimers `[E]`. SMART Health Links support expiry and a passcode `[A]`.
- **Veterinary:** no established HL7 veterinary profile beyond an early patient-animal extension `[A]`; owner record access is set state by state (Iowa 2 business days to Alaska 30 days) `[A]`; vets still rely on PDFs and fax `[A]`. Already in the repo: no practice system documents importing client-supplied FHIR, JSON or XML (`2026-10-vet-report-machine-readers.md`) `[R]`.

## 3. Export patterns in consumer apps

- **Day One:** Markdown or plain text per entry, JSON plus media for full fidelity, PDF; no AI framing `[A]`.
- **Whoop:** multi-file CSV by email, link reported to expire in 7 days; users ask for scheduled exports `[A]`. **Oura:** data request in the Membership Hub; Oura Advisor keeps AI in-app `[A]`. **Bearable:** CSV by range (3 months, 6 months, all time); advises preparing for an appointment rather than handing a doctor the dump `[A]`.
- **Strava and Garmin** restricted AI use of API data (2024-11†; 2026 pause); manual bulk export still works `[A]`.
- **`llms.txt`:** 408 requests among 500M+ AI bot visits in one log study; Google said it does not use it (2025-07†) `[A]`.
- **Pet trackers** marketing a "secure link" to the vet: PetLover, PawChart, Waggle `[A]`.

## 4. Trust and safety

- **Injection through files:** hidden instructions in uploaded files hijack "summarize this" requests (arXiv 2508.19287, 2025†); EchoLeak was a zero-click case `[A]`. Already in the repo: instructions written to AI readers are themselves the shape of an injection, and assistants ignore or flag them; the safe register is declarative self-description (`2026-10-vet-report-machine-readers.md` finding 9) `[R]`.
- **Disclaimers that travel:** OpenAI's "designed to support, not replace, medical care" `[E]`; CMS's AI-generated labelling `[E]`. No company found embeds its framing inside the exported file `[A]`.

## 5. Open uncertainties

- PetClaw's launch date, tool list and consent flow (a teardown is [CUL-3140](https://linear.app/projectnyx/issue/CUL-3140)).
- Whether ChatGPT Free runs data analysis on an uploaded file today; whether a Markdown file uploaded to Claude is reachable by its code tool for parsing.
- Whether App Review reads a share-sheet export as the app sharing with a third-party AI (guideline 5.1.2(i)).
- Whether iOS 27.x opens Siri to Claude or Gemini (beta strings only).
