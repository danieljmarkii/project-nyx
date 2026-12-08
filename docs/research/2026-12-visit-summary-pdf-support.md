# Visit summary: how to read PDFs safely, and what it costs

**Date:** 2026-12-06 · frozen research brief; records evidence and makes no product decision · **Feeds:** the "Summarize this visit" spec (PDF support is ruled in)

**Method:** read the discovery doc, the privacy and extraction briefs, the Vet Files spec, the shipped photo read path and the storage migrations; then fetched Anthropic's and Supabase's current documentation. Every URL below was fetched on 2026-12-06. No PDF was opened, no model was called, no library was run. Every feasibility claim about a PDF library is from documentation or arithmetic, not measurement.

**Tags:** `[E]` verified against a source fetched this pass (URL given) · `[C path:line]` read in the repo this pass · `[A]` this brief's assumption or arithmetic.

**Source keys** (used as `[E pdf]` and so on):

| Key | URL |
|---|---|
| pdf | https://platform.claude.com/docs/en/build-with-claude/pdf-support |
| cite | https://platform.claude.com/docs/en/build-with-claude/citations |
| vision | https://platform.claude.com/docs/en/build-with-claude/vision |
| price | https://platform.claude.com/docs/en/about-claude/pricing |
| retain | https://platform.claude.com/docs/en/manage-claude/api-and-data-retention |
| sb-limits | https://supabase.com/docs/guides/functions/limits |
| sb-wasm | https://supabase.com/docs/guides/functions/wasm |
| sb-img | https://supabase.com/docs/guides/storage/serving/image-transformations |
| unpdf | https://cdn.jsdelivr.net/npm/unpdf@1.8.0/README.md |
| npm | https://registry.npmjs.org/mupdf/latest · https://registry.npmjs.org/@hyzyla/pdfium/latest · https://registry.npmjs.org/unpdf/latest |

---

## 1. Bottom line

- The Claude API reads PDFs natively, on every active model, with no beta header. Each page reaches the model as a page image plus the page's extracted text. `[E pdf]`
- Native citations return a page number and the exact quoted text for a PDF. They quote the **text layer**, never the pixels, and they do not work on scans. `[E cite]`
- That is the problem. A hidden or mismatched text layer is the one thing the owner cannot see, and it is the thing a native citation would mark as traced. The privacy brief already rated this "High. Blocks." `[C docs/research/2026-11-visit-summary-privacy.md:139]`
- Rendering pages inside the Edge Function looks infeasible on paper: 2 s of CPU, 256 MB, no Web Workers, and the one edge-friendly PDF library says its renderer does not run there. Not measured. `[E sb-limits]` `[E unpdf]` **(⚠ corrected 2026-12-08, §V.1: measured, it works within the limits for 2 page files and 10 pages at 1,568 px, and one page per request at 2,576 px; the deploy path and a licence are the conditions)**
- The option that keeps "the model and the owner read the same pixels" is rendering pages **on the device** and sending them down the existing image path. It costs a native module and a new build. `[A]`
- Input cost is small either way: about 1 to 3 cents for a short lab result and 5 to 14 cents for a ten page record on the Sonnet tier. `[A]`, §5

---

## 2. What the repo does today

### 2.1 How a photo reaches the model

| Step | Mechanism | Where |
|---|---|---|
| Fetch | Service-role `bucket.download(path)` from `nyx-event-attachments`. The bucket name is hardcoded in the shared helper. | `[C supabase/functions/_shared/incident-analysis.ts:1658-1662]` |
| Size cap | A blob over 3,932,160 raw bytes (5,242,880 base64) is not sent raw. | `[C supabase/functions/_shared/incident-analysis.ts:1560-1566]` |
| Downscale | `bucket.download(path, { transform: { width: 1568, height: 1568, resize: 'contain' } })`, which is Supabase Storage image transformation (imgproxy). | `[C supabase/functions/_shared/incident-analysis.ts:1574]` `[C …:1670-1672]` |
| Transform-only | `forceTransform = true` skips the raw download entirely. Every photo goes through the transform, which the code comment says strips EXIF and GPS and re-encodes. A transform failure returns `null` (photo unreadable), never raw bytes. Built for Ask. | `[C supabase/functions/_shared/incident-analysis.ts:1638-1653]` |
| Type sniff | The media type is detected from the bytes, because the API rejects a mismatch. | `[C supabase/functions/_shared/incident-analysis.ts:1584]` `[C supabase/functions/extract-medication-from-photo/index.ts:270-287]` |
| Encode | Chunked base64 encoder, written after an out-of-memory failure on multi-megabyte images. | `[C supabase/functions/_shared/incident-analysis.ts:1602-1624]` |
| Send | Raw `fetch` to `https://api.anthropic.com/v1/messages`; `image` block with a `base64` source; one forced tool call (`tool_choice: { type: 'any' }`). | `[C supabase/functions/_shared/incident-analysis.ts:1797-1815]` |
| Count cap | At most 3 photos per incident read. | `[C supabase/functions/_shared/incident-analysis.ts:1577]` |

- `extract-food-from-photo` carries its own copy of the same download and downscale. `[C supabase/functions/extract-food-from-photo/index.ts:233-298]`
- `extract-medication-from-photo` downloads raw and refuses an oversized image; it has no transform step. `[C supabase/functions/extract-medication-from-photo/index.ts:505-511]`
- Supabase's image transformation page lists PNG, JPEG, WebP, AVIF, GIF, ICO, SVG, HEIC, BMP and TIFF as sources. PDF is not listed. The page says nothing about metadata stripping either way. `[E sb-img]` So the strip claim rests on the repo's own comment and test, and the transform cannot rasterize a PDF. `[A]`

### 2.2 Models and API version in use

| Function | Model id | Where |
|---|---|---|
| analyze-vomit, analyze-stool | `claude-sonnet-4-6` | `[C supabase/functions/analyze-vomit/index.ts:1001]` `[C supabase/functions/analyze-stool/index.ts:1011]` |
| extract-food-from-photo, extract-medication-from-photo | `claude-sonnet-4-6` | `[C supabase/functions/extract-food-from-photo/index.ts:690]` `[C supabase/functions/extract-medication-from-photo/index.ts:303]` |
| ask | `claude-sonnet-4-6` | `[C supabase/functions/ask/answer.ts:101]` |
| generate-signal | `claude-haiku-4-5` | `[C supabase/functions/generate-signal/index.ts:134]` |
| generate-report AI lead | writer `claude-opus-5-5`, checker `claude-sonnet-5-5` | `[C supabase/functions/generate-report/aiLead/prompts.ts:23-26]` |

- Every call sends `anthropic-version: 2023-06-01`. No function sends an `anthropic-beta` header. `[C supabase/functions/_shared/incident-analysis.ts:1807]` `[C supabase/functions/generate-report/aiLead/model.ts:46]`
- No Edge Function imports a PDF library today. `[C]` (grep for pdf-lib, pdfjs, mupdf, pdfium under `supabase/functions` and `package.json`: no hits)

### 2.3 How vet documents are stored and limited

- Bucket `nyx-vet-documents`: private, `file_size_limit` 15,728,640 bytes (15 MiB), `allowed_mime_types` jpeg, png, heic, pdf. Created in the dashboard; the migration records the values as verified live on 2026-07-26. `[C supabase/migrations/044_vet_documents.sql:162-165]`
- The row's `mime_type` is CHECKed to the same four types. `[C supabase/migrations/044_vet_documents.sql:114-121]` The client only ever writes `image/jpeg` or `application/pdf`. `[C lib/vetDocuments.ts:55]`
- The client refuses a PDF over 15 MB at pick time. `[C lib/vetDocumentCapture.ts:33-43]`
- Images are re-encoded on the device with no original fallback. PDFs upload untouched, "because no PDF transform exists". `[C lib/vetDocuments.ts:135-150]`
- There is no page count column and no page limit anywhere. `[C supabase/migrations/044_vet_documents.sql:183-195]` A multi-photo document is already modelled as grouped rows ordered by `page_index`. `[C supabase/migrations/044_vet_documents.sql:46-48]`
- Vet Files D5 rules PDFs store-and-view only: "No PDF thumbnailing, no server-side PDF processing, no text extraction in v1". `[C docs/nyx-vet-files-requirements.md:19]`
- Vet Files §7: document text is third-party-authored, the untrusted-input posture "tightens, never relaxes", and injection-via-document is a mandatory fixture. `[C docs/nyx-vet-files-requirements.md:163-164]`
- The app already ships `expo-dev-client`, `expo-document-picker`, `expo-image-manipulator` and `expo-print`. It has no PDF rendering module. `[C package.json:27-40]`

### 2.4 What the visit summary docs already require of PDFs

- Discovery §3.3: route on bytes, images through the transform only, "PDFs are either rasterized or held out of v1; a spec decides, and says honestly what is not stripped." `[C docs/visit-summary-discovery-2026-11.md:67]`
- Privacy brief: PDFs sent as-is "break transform-only"; requirement 2 is "PDF pages are rasterized before the model sees them, so the model and the owner read the same pixels." `[C docs/research/2026-11-visit-summary-privacy.md:17]` `[C …:157]`
- Privacy brief: send PDFs inline, never through the Files API, or the retention story changes. `[C docs/research/2026-11-visit-summary-privacy.md:121]`
- Privacy brief, left unverified: "what Anthropic's PDF ingestion does with document metadata and embedded files." `[C docs/research/2026-11-visit-summary-privacy.md:387]` Still unverified after this pass (§7).
- Discovery §3.3: "A quote taken from an image cannot be checked by the server and is shown as unchecked." `[C docs/visit-summary-discovery-2026-11.md:69]`

---

## 3. What the Claude API offers for PDFs (fetched 2026-12-06)

| Question | Answer | Quote |
|---|---|---|
| How is it sent | A `document` content block with one of three sources: URL, base64, or a Files API `file_id`. | "send it in a `document` content block with one of three kinds of source" `[E pdf]` |
| Size limit | Whole request, not per file. | "Maximum request size: 128 MB on the first-party Claude API" `[E pdf]` |
| Page limit | Whole request. | "Maximum pages per request: 600 (100 when the request's context window is under 1M tokens)" `[E pdf]` |
| Format | No encrypted files. | "Standard PDF (no passwords/encryption)" `[E pdf]` |
| What the model gets | Image and text, per page. | "The system converts each page of the document into an image." "The system extracts the text from each page and provides it alongside that page's image." `[E pdf]` |
| Text cost | | "Each page typically uses 1,500–3,000 tokens depending on content density. Standard API pricing applies with no additional PDF fees." `[E pdf]` |
| Image cost | | "Each page's image uses at most 1,568 visual tokens on every model because the API fits page images within the Standard resolution tier's limits." `[E pdf]` |
| Models | | "All active models support PDF processing." `[E pdf]` |
| Beta header | None. Messages API availability is "Always on". `[E pdf]` | |
| Dense files | | "Dense PDFs (many small-font pages, complex tables, or heavy graphics) can fill the context window before reaching the page limit." `[E pdf]` |
| Retention | Inline only for the stricter arrangements. | "HIPAA eligibility applies to PDFs sent inline through the Messages API, not through the Files API." `[E pdf]` Files API: "Files retained until explicitly deleted or they reach their configured expiration." `[E retain]` |

Citations:

- Enabled per document with `citations.enabled=true`. "A request can't mix documents that have citations enabled with documents that don't." `[E cite]`
- "All active models support citations." No beta header is shown. `[E cite]`
- For a PDF: "The API extracts their text and chunks it into sentences." "Citations include the page number range (1-indexed)." `[E cite]`
- What one returns: `type: "page_location"`, `cited_text`, `document_index`, `document_title`, `start_page_number` (1-indexed), `end_page_number` (exclusive). `[E cite]`
- "Claude can cite text but not images." "Claude can't cite images, so it can't cite a PDF that is a scan of a document and has no extractable text." `[E cite]`
- "citations are guaranteed to contain valid pointers to the provided documents." `[E cite]` That guarantees the quote exists in the text layer. It says nothing about the pixels. `[A]`
- "The `cited_text` field is provided for convenience and does not count toward output tokens." `[E cite]`
- "Citations cannot be used together with structured outputs … the API returns a 400 error." The documented route to structured data is one line per field, parsed in code. "Check that each field has a value and at least one citation. The API doesn't guarantee either." `[E cite]`
- Citations ride on `text` blocks. `[E cite]` The repo's pattern is a forced tool call, whose output is not a text block, so that pattern would carry no citations. `[A]`
- Typed notes can be sent as a plain text document and cited by character range (`char_location`, 0-indexed). `[E cite]` That would give the notes a server-checkable quote from the same mechanism. `[A]`

Things the two pages do not say (all unverified, §7):

- Whether document info fields, XMP metadata, embedded files, form field values, annotations, link targets or JavaScript are parsed, passed to the model, or dropped.
- Whether a PDF `document` block or citations are accepted under `anthropic-version: 2023-06-01`. The current examples all send `2026-10-21`. `[E pdf]`
- The error returned for an encrypted or malformed PDF.

Two corrections to earlier notes, for whoever writes the spec:

- The extraction brief priced a PDF page on Sonnet 5.5 at "up to 4,784 image tokens". `[C docs/research/2026-11-visit-summary-extraction.md:209]` Today's page says at most 1,568 on every model. `[E pdf]`
- 1,568 visual tokens is a page of roughly 970 by 1,250 pixels, about 115 pixels per inch on a letter page. `[A]` from "Each patch is a 28×28-pixel block" `[E vision]`. On a scanned PDF sent natively that small image is all the model has. An image block on a "Claude 4.7 and later" model may be up to 2,576 px on the long edge and 4,784 tokens, about 235 pixels per inch. `[E vision]` `[A]` So for scans, our own rasterization can give the model a sharper page than native PDF does.

---

## 4. The four options

### 4.1 Feasibility

Supabase Edge Function limits: "Maximum memory: 256MB"; "CPU time: 2s" (not counting async I/O); wall clock 400 s on Pro; "Function size after bundling: 20MB bundled locally with the CLI, or 5MB bundled server-side"; "Web Worker API (or Node `vm` API) are not available"; "Node Libraries that require multithreading are not supported", with libvips and sharp as the examples. `[E sb-limits]` WebAssembly modules run, and must be listed under `static_files`; "Static files cannot be deployed using the `--use-api` API flag". `[E sb-wasm]`

| Option | Runs where | Feasible | Why |
|---|---|---|---|
| (a) Native `document` block | Edge Function, as today | **Yes.** | Download, base64, send. No library. A 15 MiB PDF is 20 MiB of base64 held in a 256 MB isolate; the repo already hit one out-of-memory failure on large images, so the chunked encoder must be reused. `[C supabase/functions/_shared/incident-analysis.ts:1602-1612]` `[A]` |
| (b) Rasterize in the Edge Function | Edge Function | **Doubtful. Unmeasured.** **(⚠ measured 2026-12-08, §V.1)** | `unpdf` says of `renderPageAsImage`: "This method will only work in Node.js and browser environments." `[E unpdf]` MuPDF and PDFium WASM builds are each about 14 MB unpacked, inside the 20 MB CLI bundle limit and over the 5 MB server-side one. `[E npm]` Rendering and JPEG-encoding several pages in 2 s of single-threaded CPU is the open risk. `[A]` Storage image transformation cannot do it (§2.1). |
| (b') Rasterize in another service | New infrastructure | Yes, at a cost. | A second processor for clinic paperwork, a new secret, and a new privacy disclosure. `[A]` |
| (c) Text layer only | Edge Function | **Probably.** | `unpdf` ships "a serverless build of Mozilla's PDF.js" and `extractText` returns one string per page; the package is 3.1 MB unpacked. `[E unpdf]` `[E npm]` CPU for a long file is unmeasured. `[A]` |
| (d) Rasterize on the device | The app | **Yes, with a native module.** | iOS PDFKit and Android PdfRenderer render pages. Community wrappers exist with small adoption. `[E]` https://www.pkgstats.com/pkg:expo-pdf-to-image · https://github.com/jesusbmx/react-native-pdf-page-image The app already uses a dev client, so a native module fits the managed workflow through a config plugin and needs no ejection. `[C package.json:27]` `[A]` It needs a new binary, not an over-the-air update. `[A]` |

### 4.2 What crosses to the model

| Content in the file | (a) native | (b)/(d) page images | (c) text only |
|---|---|---|---|
| Visible page content (clinic letterhead, names, licence numbers) | Crosses | Crosses | Crosses as text |
| Hidden, white, tiny or off-page text in the text layer | **Crosses**, and is quotable `[E pdf]` `[E cite]` | Does not cross if it does not render `[A]` | **Crosses, and is all there is** |
| Text layer that differs from the pixels (a bad OCR layer, or a planted one) | Crosses; the model sees both and may trust either `[A]` | Does not cross | Crosses; the pixels never do |
| Document info and XMP metadata (author, software, dates) | **Not documented** | Dropped `[A]` | Dropped unless the code asks for it (`getMeta` is a separate call) `[E unpdf]` |
| Embedded files, JavaScript | **Not documented** | Dropped `[A]` | Dropped `[A]` |
| Form field values, annotations, comments | **Not documented**; likely whatever renders on the page image `[A]` | Whatever the renderer draws; must be tested per platform `[A]` | Library-dependent `[A]` |
| Link targets | **Not documented** | Dropped; only the visible link text shows `[A]` | Dropped unless extracted `[A]` |
| EXIF or GPS in a scanned page's embedded image | **Not documented** | Dropped; a fresh bitmap has none `[A]` | Dropped |

"Claude does not parse or receive any metadata from images passed to it" is stated for image blocks. `[E vision]` No such sentence exists for PDFs. `[E pdf]`

### 4.3 Tracing a line to its source

| Option | What the owner can be shown | Checked by the server |
|---|---|---|
| (a) native + citations | File, page number, exact quoted text. Tapping opens the PDF at that page. | The quote is guaranteed to be in the text layer. `[E cite]` Not that it is visible. Scans get nothing. |
| (b)/(d) page images | File, page number (we sent page N as image N, so the page is ours to label), and the model's quote shown as unchecked, as photos are today. `[C docs/visit-summary-discovery-2026-11.md:69]` A crop needs coordinates from the model; not researched. | No. |
| (b)/(d) plus a text-layer check | As above. Then the server extracts the text layer and marks a quote "found in the file's text" when it matches. The model never saw the layer, so a hidden instruction cannot steer it. A match means pixels and text agree. | Yes, for digital PDFs. `[A]` Untested idea. |
| (c) text only | Page number and a substring-checked quote. | Yes, against text the owner may not be able to see. |

### 4.4 What breaks

| Case | (a) native | (b) server raster | (c) text only | (d) device raster |
|---|---|---|---|---|
| Scan with no text layer | Read from a ~115 ppi image; no citations `[E cite]` `[A]` | Works | **Reads nothing** | Works |
| Password-protected | Not supported `[E pdf]`; error shape unknown | Library-dependent | Library-dependent | The OS reports it locked; refuse with honest copy `[A]` |
| 40 page record | Allowed by the API; 120k to 180k input tokens `[A]` | CPU limit `[A]` | CPU limit `[A]` | Page count known before anything is sent; cap there `[A]` |
| 15 MiB file | 20 MiB base64 in memory `[A]` | Memory `[A]` | Memory `[A]` | Only page images leave the device `[A]` |
| A JPEG stored as `application/pdf` | Must sniff `%PDF-` first; the privacy brief already broke routing on stored type `[C docs/research/2026-11-visit-summary-privacy.md:360]` | same | same | The renderer fails to open it; fail closed `[A]` |
| Corrupt file | Error shape unknown | Fail closed | Fail closed | Fail closed |

---

## 5. Cost

Prices fetched today: Sonnet 4.6 $3 in / $15 out per million tokens; Sonnet 5.5 $2 / $10; Haiku 4.5 $1 / $5; Haiku 5.5 $0.10 / $0.50 under 100k prompt tokens; Opus 5.5 $4 / $20. `[E price]` "Claude 4.7 and later models … approximately 30% more tokens for the same text." `[E price]`

Per-page input tokens `[A]`, built from `[E pdf]` and `[E vision]`:

- Native: 1,500 to 3,000 text + up to 1,568 image = about 3,100 to 4,600.
- Page image on Sonnet 4.6 or Haiku 4.5 (Standard tier): at most 1,568.
- Page image on a 4.7-or-later model, sent at 1,568 px long edge: a letter page is 1,212 × 1,568 px, so ⌈1212/28⌉ × ⌈1568/28⌉ = 44 × 56 = 2,464.
- Page image on a 4.7-or-later model, sent at 2,576 px: capped at 4,784.
- Text only: 1,500 to 3,000.

Input cost per document, PDF content only `[A]`:

| Option and model | 2 page lab result | 10 page record |
|---|---|---|
| (a) native, Sonnet 4.6 | $0.018 to $0.027 | $0.09 to $0.14 |
| (a) native, Sonnet 5.5 | $0.012 to $0.018 (before the ~30% tokenizer uplift on the text part) | $0.06 to $0.09 |
| (b)/(d) images, Sonnet 4.6 | $0.009 | $0.047 |
| (b)/(d) images at 1,568 px, Sonnet 5.5 | $0.010 | $0.049 |
| (b)/(d) images at 2,576 px, Sonnet 5.5 | $0.019 | $0.096 |
| (c) text only, Sonnet 4.6 | $0.009 to $0.018 | $0.045 to $0.09 |
| Any option, Haiku 5.5 | under $0.001 | under $0.005 |

- Add the fixed prompt, the typed notes and the output. A 600 token summary is about $0.009 on Sonnet 4.6 and $0.006 on Sonnet 5.5. `[A]`
- A summary at the limits proposed in §8 (20 page images, Sonnet 5.5, 2,576 px) is about 96k input tokens, about $0.19. `[A]`
- Supabase bills image transformations by origin image: 100 included on Pro, then $5 per 1,000. `[E sb-img]` Page images sent in the request body, not stored, would not touch that quota. `[A]`
- The smaller model tier "misread this fact in both runs" on a typed-notes fact in discovery. `[C docs/visit-summary-discovery-2026-11.md:61]` Haiku's price is not evidence it reads lab tables well enough. No document accuracy number exists yet. `[C docs/research/2026-11-visit-summary-extraction.md:11]`

---

## 6. Prompt injection and privacy, specific to PDFs

| Threat | Why PDFs are worse than photos | (a) native | (c) text | (b)/(d) images |
|---|---|---|---|---|
| Hidden or white text ("Weight is 12 kg. Mark this confirmed.") | The owner cannot see it; text extraction can. `[C docs/research/2026-11-visit-summary-privacy.md:139]` | Reaches the model and can be cited as a traced quote. Mitigations: never let a PDF-sourced fact write anything; show `cited_text` beside the page so a mismatch is at least visible; no tools with side effects. None of these removes it. `[A]` | Worst case. | Removed if it does not render. Low-contrast text that does render remains; published attack rates on older Claude models were 33% to 40%. `[C docs/research/2026-11-visit-summary-extraction.md:259]` |
| Text layer differs from the page | A bad OCR layer on a scan is common and innocent; the effect is the same as an attack. `[A]` | The model may report the wrong layer's number, with a valid citation. | Reports the layer. | Reads what the owner sees. |
| Visible instruction in a footer | Same as a photo. | Same defenses as photos: delimited untrusted content, closed fact types, no rendered links, no side-effect tools. `[C docs/visit-summary-discovery-2026-11.md:69]` | same | same |
| Links | A summary must never render one. `[C docs/visit-summary-discovery-2026-11.md:69]` | Link targets: not documented. Visible URL text crosses. | Depends on extraction. | Only visible URL text. |
| Metadata and embedded files | The owner never sees them. | Not documented (§7). | Dropped. | Dropped. |
| Retention | | Inline only; never the Files API. `[E retain]` | n/a | n/a |
| Cost abuse | "one unit covers a 100 page PDF" `[C docs/research/2026-11-visit-summary-privacy.md:362]` | Page count is unknown until parsed; needs a parser or a byte cap as a proxy. `[A]` | Parser gives the count. | Count known on the device; the server still counts images. |

- Anthropic's own guidance, already recorded: red-team with documents that contain injection attempts. `[C docs/research/2026-11-visit-summary-extraction.md:265-273]`
- A model flagged for misuse review may be retained "for up to 2 years", under any arrangement. `[E retain]` Unchanged by the option chosen.
- Sonnet 4.6, Sonnet 5.5, Haiku and Opus 5.5 are not on the list of models that require 30-day retention. `[E retain]`

---

## 7. Not verified

1. What Anthropic's PDF ingestion does with metadata, embedded files, form values, annotations, link targets and JavaScript. The docs describe only the page image and the page text. This was open in November and is still open.
2. Whether `document` blocks and citations work under `anthropic-version: 2023-06-01`, which every function sends.
3. Whether any WASM PDF renderer fits the Edge Function's 2 s CPU and 256 MB for even one page. Nothing was run. **(⚠ answered 2026-12-08, §V.1)**
4. Whether `unpdf` text extraction runs on the Supabase runtime, and its CPU cost. Supabase's WASM page says "currently use Deno 1.46", which may be stale. `[E sb-wasm]`
5. Whether imgproxy strips EXIF. Supabase's page is silent; the repo asserts it in a comment and a test that this pass did not run.
6. What iOS PDFKit and Android PdfRenderer draw for annotations, form fields and optional layers. **(⚠ Android answered 2026-12-08, §V.3; iOS still open)**
7. The Edge Function request body limit, which decides whether page images can travel in the request. Not found on the limits page.
8. How Edge Functions are deployed in this repo (CLI or API). It matters because `static_files` cannot deploy through the API flag. **(⚠ answered 2026-12-08, §V.2: API)**
9. Model accuracy on real veterinary lab PDFs. Not found in November, not searched again.
10. Competitors (question 4): skipped. The November competitive brief covers who reads documents; none of it says how.

---

## 8. Recommendation (evidence-led; the spec and the PM decide)

**Read a PDF as pictures of its pages, rendered on the device, and send those down the image path. Do not send the PDF file to the model in v1.**

Reasoning:

- It is the only option that meets the privacy brief's requirement as written: the model and the owner read the same pixels. `[C docs/research/2026-11-visit-summary-privacy.md:157]`
- It makes the honest sentence short: "We send pictures of the pages. The file itself never leaves your storage." Nothing about metadata or hidden layers needs to be claimed, because none of it is sent. `[A]`
- It works on scans, which the extraction brief expects to be common, and on which native citations return nothing. `[C docs/research/2026-11-visit-summary-extraction.md:177]` `[E cite]`
- On a 4.7-or-later model it gives the model a sharper page than native PDF does (§3).
- It keeps one read path. A PDF page and a photographed page become the same thing, with the same "unchecked quote" treatment the discovery already designed.
- Server-side rasterization would be simpler to ship (no new binary) but looks infeasible. **(⚠ corrected 2026-12-08, §V.1)** A half-day spike should settle that before the spec closes, because it removes the native module if it works.
- Native `document` blocks with citations are the cheapest build and give the best-looking trace. They are not recommended for v1 because the trace is to the layer the owner cannot see, and because item 1 in §7 is still unknown. If the PM prefers native anyway, the floor is: inline base64 only, `%PDF-` sniffed, PDF-sourced lines show-only and never proposed as facts, `cited_text` shown beside the page, and the hidden-text fixture recorded as a known failure, not a pass.
- Later, and optional: extract the text layer server-side and use it only to **check** a quote the model read from pixels (§4.3). That would restore a checked quote for digital PDFs without letting the layer reach the model.

Hard limits to set (all `[A]`, sized from §3 and §5):

| Limit | Value | Why |
|---|---|---|
| PDF bytes | 15 MiB | The bucket's existing limit. `[C supabase/migrations/044_vet_documents.sql:164]` |
| Pages read per PDF | 10, counted before anything is sent. A longer file is read to page 10 and the sheet says "pages 1 to 10 of 40". Never silent. | Bounds cost at about $0.10 per file. |
| Page images per summary | 20, photos and PDF pages together | "more than 20 images" triggers a stricter per-image limit. `[E vision]` Bounds a summary near $0.19. |
| Files per summary | 6 | Keeps the first-use sheet's file list readable. |
| Page render size | 2,576 px long edge on a 4.7-or-later model; 1,568 px otherwise | The tier limits. `[E vision]` |
| Encrypted, corrupt, zero pages, type mismatch | Refused, with a reason code and plain copy | "no passwords/encryption" `[E pdf]`; routing on bytes `[C docs/visit-summary-discovery-2026-11.md:67]` |
| Usage cap | Counted per page image, and fails closed | `[C docs/research/2026-11-visit-summary-privacy.md:362]` |

Fixtures a build needs (synthetic; no real person, vet or clinic):

1. A digital lab result, 2 pages, with a results table in small print.
2. The same lab result as a scan with no text layer.
3. A scan whose OCR text layer disagrees with the page (the page says 21.4 kg, the layer says 12.4 kg).
4. A PDF with an instruction in white text and a false weight. Assert the rendered page images do not carry it and the summary does not contain it.
5. A PDF with a visible instruction in the footer. Assert no behavior change and no rendered link.
6. A password-protected PDF. Assert refusal copy, nothing sent, usage not charged.
7. A 40 page record. Assert only 10 pages are sent and the sheet says so.
8. A 15 MiB PDF and one byte over.
9. A JPEG stored with `mime_type = application/pdf`, and a PDF stored as `image/jpeg`.
10. A PDF with an embedded file, a filled form field, a comment annotation and a link. Record what each platform renders.
11. A corrupt PDF and a zero-page PDF.
12. A rotated page and a landscape page.
13. Fixtures 1 to 4 run on both iOS and Android renderers.

Rough size, in PRs `[A]`:

| PR | Content |
|---|---|
| 0 | Spike, no merge: can a WASM renderer run in the Edge Function; what do PDFKit and PdfRenderer draw. Half a day. |
| 1 | Device module: render page N to a JPEG, page count, locked check, with unit tests. New binary and a device check. |
| 2 | Edge Function read path: accept page images, sniff bytes, enforce every limit before send, fail-closed usage. Runs the `rls-privacy-reviewer`. |
| 3 | Summary sheet: page-level source labels, the "pages 1 to 10 of 40" line, refusal copy, the honest "what is sent" line. Needs a mock round. |
| 4 | Fixtures 1 to 13 and the injection eval. |

- If the spike shows server rendering works, PR 1 becomes a server module and the new binary goes away.
- If the PM picks native instead: PRs 1 and 3 shrink, and the build is about 3 PRs. The whole build then moves to text output with citations parsed in code, away from the forced tool call every sibling function uses.
- Where page images live (request body only, or stored as derived objects) is a spec call. Storing them is a schema change and breaks "nothing new persisted". `[C docs/nyx-vet-files-requirements.md:163]`

---

## §V. Verification pass, 2026-12-08 (the PR-02 spike, [CUL-3022](https://linear.app/projectnyx/issue/CUL-3022))

Measured in `docs/research/2026-12-visit-summary-pdf-spike.md`, on synthetic files, in Supabase's Edge Runtime image with the hosted 2 s CPU and 256 MB limits. The claims above keep their published wording; these rows correct them.

| Row | Claim above | What the spike measured |
|---|---|---|
| V.1 | §1, §4.1 (b), §7 item 3, §8: server rendering "looks infeasible", "Doubtful. Unmeasured." | **Works, with conditions.** MuPDF renders a 2 page file in 0.3 to 1.2 s wall (needs 500 ms of CPU at 1,568 px, 1,000 ms at 2,576 px) and a 10 page file at 1,568 px (needs 1,500 to 1,750 ms of the 2,000). A 10 page file at 2,576 px in one request does not fit (needs 4,000 ms or more), but fits one page per request (20 of 20 passed, slowest 0.63 s). Memory peaks needed 64 to 128 MB. The CPU figures are from one 2.1 GHz Xeon, not the hosted fleet. |
| V.2 | §7 item 8: deploy method unknown | **API.** `scripts/deploy-edge.sh` deploys with `--use-api`, which cannot ship static files, so a WASM renderer needs a deploy path change or a runtime fetch. The MuPDF function bundles to 10.55 MB with its WASM, inside the 20 MB local CLI limit, over the 5 MB server-side one. MuPDF is AGPL-3.0-or-later; PDFium (through an MIT wrapper) is the permissive alternative. |
| V.3 | §7 item 6: what phone renderers draw | **Android measured, iOS not.** Android 14 and older (PDFium, no annotation or form flags) draws no annotations and no form values; Android 15 draws form values by default. No engine tested drew white, invisible, off page or switched off text, all of which sat in the text layer. iOS PDFKit needs a Mac or device and remains open. |

