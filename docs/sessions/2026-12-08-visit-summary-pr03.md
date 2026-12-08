# Visit summary PR-03: the table that keeps a summary, and loses it with its sources

**Date:** 2026-12-08
**One thing:** T3 L1 — A trigger makes the database clean up after itself, so no screen can forget to · check: pending

Dispatched BUILD row, [CUL-3023](https://linear.app/projectnyx/issue/CUL-3023), shipped via #1680. Teach: yes. Plan gated: the PM typed `go` on the posted plan in this session. Migration 129 is written, not applied; it waits on the PM's `apply 129`.

## What shipped

- **`vet_visit_summaries`**, one row per visit, pet scoped. The owner reads and deletes; only the server writes (no client INSERT or UPDATE grant, no such policy).
- **A write guard** that refuses a summary unless the visit, each file it read and each word it quotes are still there. It locks those rows first, so a delete racing a write either lands first and refuses the write, or waits and then removes the row.
- **Five removal triggers** on visits, files and bookings: a tombstone, an unlink, a move to another pet, a hard delete, or an edit that strands a quote each delete the summary.
- **The `visit_summary` consent scope** (112's shape) and **the `visit_summary` flag**, seeded off.
- **No cap schema:** `ai_usage.function` is free text and caps are code defaults; the number lands in PR-04.

## Decided

- **The PM's go covered two choices.** Questions count as quoted words too: §4.3's general rule, wider than §7.4's notes-only trigger list. And the stored line shape is pinned here (`source` is notes, question or file; fixed lines are never stored).

## Proof

A PG16 replay in `scripts/probes/visit-summaries-129/`: 79 cases, the five Done-when attacks among them, plus eight two-session races (four sources, each order). The mutation set kills all 53 mutants. Each surviving mutant along the way exposed a case too weak to tell it apart, and the case was tightened.

The `rls-privacy-reviewer` ran its two passes, the cap, and returned PASS with residuals both times; none of the five attacks ever left a row. Pass 1 found that words could be stored outside the tracked quote, and that another pet's booking could keep a quote alive. Pass 2 found four more fields that could carry words (`document_id` on a non-file line, manifest keys, and the free-form tokens). All of these are closed in this PR: a fixed key list, closed value lists, question ids that must exist, and a manifest of ids and hashes only. What stays open is stated in the file and filed: replacing a file's stored bytes ([CUL-3043](https://linear.app/projectnyx/issue/CUL-3043), PR-04's to close), the server role's TRUNCATE ([CUL-3044](https://linear.app/projectnyx/issue/CUL-3044)), words a server deliberately hex-encodes, and very short quotes (a 3-character floor here; PR-04 may raise it). `guards/visitSummaryRemoval.test.ts` is CI's half: it pins the triggers and arms as text, and reds when a later migration undoes any of them.

## Teach

### T3 — A trigger makes the database clean up after itself, so no screen can forget to (L1)

A trigger is a rule stored inside the database: "whenever this kind of change happens to this table, also do that." It runs on every matching change, whoever made it: the app, a server job, or a future screen nobody has built yet. The summary's erasure is written as triggers, so a deleted file takes its summary with it without any app code remembering to ask.

**Like:** a hotel key card that stops working the moment you check out. Housekeeping doesn't have to remember to cancel it, because checkout itself cancels it.

**In today's work:** `supabase/migrations/129_vet_visit_summaries.sql`, `trg_vet_documents_summary_removal`
```
CREATE TRIGGER trg_vet_documents_summary_removal
  AFTER UPDATE ON public.vet_documents
  WHEN ((OLD.deleted_at IS NULL AND NEW.deleted_at IS NOT NULL) ...
```
In plain words: after any change to a vet file, if the file was just deleted, run the clean-up that removes every summary that read it.

**Why it matters to you as PM:** "a summary is truly erased when its source goes" is a promise in the privacy policy. Here it is kept by the database itself, not by remembering it in every screen.

**Check:** next year someone builds a new "bulk delete old paperwork" screen and never mentions visit summaries. A summary read one of those files. What happens to the summary when the bulk delete runs, and why?
