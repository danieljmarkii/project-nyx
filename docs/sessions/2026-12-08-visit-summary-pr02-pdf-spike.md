# Visit summary PR-02: the PDF spike, server rendering measured

**Date:** 2026-12-08
**One thing:** none — dispatched session, not this round's teach row

Dispatched DISCOVERY row, [CUL-3022](https://linear.app/projectnyx/issue/CUL-3022), shipped via #1679.

## What happened

The December PDF support brief recommended rendering PDF pages on the phone, partly because server rendering "looks infeasible on paper". This session measured it instead.

- **The runtime was real.** Docker runs in the cloud container, so Supabase's own `edge-runtime` image ran locally with a main service that starts a fresh worker per request at the published hosted limits (2 s CPU, 256 MB). The supervisor's own `CPU time limit reached` and `memory limit reached` lines decided pass and fail; the CPU each file needs came from sweeping the limit from 250 to 6,000 ms.
- **Verdict: server works.** MuPDF fits a 2 page file at either size and a 10 page file at 1,568 px; a 10 page file at 2,576 px fits only one page per request. Memory is never the constraint.
- **Two conditions surfaced that the paper pass missed.** The repo deploys with `--use-api`, which refuses static files, so no WASM ships through today's pipeline; and MuPDF is AGPL. PDFium was then measured as the permissive alternative: its render is cheap, its plain JS JPEG encoder is not.
- **Phone renderers.** A fetch of the AOSP source showed Android 14 and older pass no annotation or form flags to PDFium, so PDFium at those flags stands in for those phones. Filled form values differ by Android version; nothing that lives only in the text layer reached a picture on any engine. Apple's docs did not load as text and there is no Mac here, so iOS stays open.

## What broke along the way

- The first feature fixture rendered blank: the page's original content stream sat inline in the new `/Contents` array. Fixed by keeping the indirect reference.
- A worker cannot read `node_modules` by path; only files listed as static patterns reach it. That became evidence for §3 rather than a workaround.
- The first `edge-runtime bundle` measured 41 MB because it swept in the whole scratch tree; the clean bundle is 10.55 MB.

## Residuals

- CPU figures are one 2.1 GHz Xeon's, not the hosted fleet's.
- iOS PDFKit unmeasured; one layer fixture (screen only) was inconclusive.
- The renderer and deploy path are a kept call for the PDF build row, posted there in Linear.
