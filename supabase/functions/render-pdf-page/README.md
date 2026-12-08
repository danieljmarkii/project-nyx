# render-pdf-page

One page of a PDF as a JPEG, for the visit summary's PDF read (CUL-3028, PR-08a). The seam is `pdfPages.ts`; `pdfPages.test.ts` runs the PDF brief's fixtures 1, 2, 6, 11 and 12 and pins the render flags. There is no `index.ts` yet, so nothing here deploys: the HTTP entry and its deploy path (local CLI bundle with `static/` as static files, never `--use-api`, PM ruling 2026-12-08) arrive with the first caller.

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

A sticky note's words, the comment on a highlight or shape (plain or rich text, or held in its popup), a link's target, an embedded file, the metadata, and any text that lives only in the text layer (white, invisible, off the page, a switched off layer). `renderPdfPage` counts the annotations per page (`unseen`), on the loud side: a FreeText note or a stamp, line or polygon with no appearance of its own also counts, because PDFium may draw it blank or not at all. `inspectPdf` counts embedded files. A page so wide or long that its long edge shrinks the type under 1.5 px per pt is flagged `scale.smallPrint`. A dynamic XFA form, which this build can only draw as a "please wait" page, is refused as `xfa_form`. A filled form value longer than its box is clipped in the picture and not yet detected (filed on CUL-3028).

## Fixtures

All synthetic. `python3 fixtures/make_fixtures.py supabase/functions/render-pdf-page/fixtures` rewrites them (reportlab, pypdf, Pillow, pypdfium2). The tests pin behaviour, not bytes: the encrypted files differ on every run.
