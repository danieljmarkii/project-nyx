# render-pdf-page

One page of a PDF as a JPEG, for the visit summary's PDF read (CUL-3028, PR-08a). The seam is `pdfPages.ts`; `pdfPages.test.ts` runs the PDF brief's fixtures 1, 2, 6, 11 and 12 and pins the render flags.

## The entry (CUL-3045, PR-08c)

`index.ts` is a shell around `handler.ts` (tested in `handler.test.ts`). One page per request:

```
POST /functions/v1/render-pdf-page?page=N[&longEdge=1568|2576]
Authorization: Bearer <a signed-in user's JWT>
Content-Type: application/pdf
<the PDF's bytes, at most 15 MB>
```

| Status | Body |
|---|---|
| 200 | `{ pageNumber, pageCount, width, height, jpeg (base64), unseen, scale }` |
| 422 | `{ error: "refused", refusal }`, one of `not_pdf`, `too_large`, `locked`, `broken`, `empty`, `xfa_form` |
| 400 | a page past the end, or a bad `page` or `longEdge` |
| 401 | no JWT, or one that is not a signed-in user (the anon key and the service role key are not) |
| 415 | not `application/pdf` |

The function reads no table, bucket or secret: the caller already holds the file. A server caller forwards the owner's own JWT. Ask for page 1 first; its `pageCount` says how many more there are.

## Deploy

On merge, like every function, but not the usual way. `scripts/deploy-edge.sh` stages `static/` beside the bundle, names it in the staged `config.toml` as `static_files`, and deploys with Docker bundling, never `--use-api` (PM ruling, 2026-12-08). The pinned CLI falls back to the API in silence when Docker is down, so the script refuses to deploy this function unless `docker info` answers. The deploy fingerprint (`scripts/edge-deploy/fingerprint.ts`) counts every `static/` file by its bytes, so a WASM bump redeploys.

## Vendored, and why

The CI Deno job runs `--cached-only` with `--allow-read=supabase/functions`, and a WASM file reaches an Edge Function worker only as a static file beside it. So the engines live here, unmodified, rather than behind an `npm:` import.

| File | From | Licence | sha256 |
|---|---|---|---|
| `vendor/pdfium.esm.js` | `@hyzyla/pdfium` 3.0.1, `dist/index.esm.js` | MIT (`vendor/LICENSE.pdfium-wrapper.md`) | `de147635…5b2ca6` |
| `static/pdfium.wasm` | the same package, `dist/pdfium.wasm`: PDFium `chromium/8046`, V8 and XFA off | BSD-3-Clause and others (`vendor/THIRD_PARTY_NOTICES.pdfium.md`) | `beeaf5bb…08fe7c` |
| `vendor/mozjpeg_enc.js` | `@jsquash/jpeg` 1.6.0, `codec/enc/mozjpeg_enc.js` | Apache-2.0 (`vendor/LICENSE.jsquash-jpeg`) | `93d3b28a…747694` |
| `static/mozjpeg_enc.wasm` | the same package, `codec/enc/mozjpeg_enc.wasm` | IJG, BSD-3-Clause, zlib (`vendor/LICENSE.mozjpeg-codec.md`) | `24d4177f…b49326` |

The `.d.ts` files beside them are ours: they declare only what `pdfPages.ts` calls. To bump a version, replace the file, update this table and rerun the tests.

## What a picture never shows

A sticky note's words, the comment on a highlight or shape (plain or rich text, or held in its popup), a link's target, an embedded file, the metadata, and any text that lives only in the text layer (white, invisible, off the page, a switched off layer). `renderPdfPage` counts the annotations per page (`unseen`), on the loud side: a FreeText note or a stamp, line or polygon with no appearance of its own also counts, because PDFium may draw it blank or not at all. Every sticky note and every FreeText note with words counts, drawn or not, since an appearance can exist and draw nothing; a popup counts unless it repeats its counted parent word for word; a Screen, Movie, Sound, 3D or RichMedia annotation counts as an attachment. `inspectPdf` counts embedded files. A page is flagged `scale.smallPrint` when its long edge scales it under 1.5 px per pt, or when 10 or more text layer characters come out under 10.5 px (type shrunk to fit; a scan with no text layer is judged by page size only). An XFA form, which this build may only draw as a "please wait" page, is refused as `xfa_form`, static or dynamic. A filled form value longer than its box is clipped in the picture; overflow cannot be measured here, so every text field or combo box holding a value is counted as `unseen.filledFields` (what the summary says about it: CUL-3046).

## Fixtures

All synthetic. `python3 fixtures/make_fixtures.py supabase/functions/render-pdf-page/fixtures` rewrites them (reportlab, pypdf, Pillow, pypdfium2). The tests pin behaviour, not bytes: the encrypted files differ on every run.
