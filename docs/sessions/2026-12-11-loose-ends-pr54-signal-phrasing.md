# 2026-12-11 · Loose ends PR-54 · Model-written Signal sentences (CUL-3112)

**Mode:** DISCOVERY (shaping brief). **Branch:** `claude/loose-ends-pr54-12111344`.

## What happened
- Re-ran the issue's instance sentences against the real `validatePhrasing` on `main` (`12d885f69`): all 11 still ACCEPTED (6 on a dog's two-day eating-less card, 1 on a cat's refused-usual-food card, 4 on a beef single-protein card).
- Mapped what is still model-phrased: `intake_decline` (`consecutive_low` partial, `refused_normal_food`, both below the cat floor) and single-protein `food_symptom_correlation`. Everything else is template-only already.
- The food card's "usually nothing to worry about" passes because the reassurance screen runs only on safety-class findings; the correlation card is insight class.
- Posted a decision brief on CUL-3112: (a) template-only for all three paths, recommended; (a′) food card keeps the model behind structural checks; (b) wider lists; (c) defer. Forecast 1 row, size S.

## Ruling and build
- The PM typed `go a`: every eating and food-pattern card is template-only.
- `index.ts` routes every `intake_decline` and every `food_symptom_correlation` card to its template. `validatePhrasing` refuses any model sentence on either type (a carried line, which pipeline.ts templates, still reaches the screens).
- The 11 probe sentences are asserting tests in `phrasing.test.ts`, with a source pin on the routing; both proven by mutation (backstop off: 3 red; routing off: 1 red).
- Five tests that pinned "the dip still takes a model sentence" flipped; template self-checks now read through a `throughScreens` helper, as the corpus guard does.
- Adversarial pass: PASS, refusing-cat counterexample held. Residuals: `symptom_burden`'s wasted model call (noted on CUL-1426) and a latent summary path (parked on CUL-3112).

## Outcome
Shipped via #1735.

## One thing
A word list checks vocabulary, not facts. Whether a sentence names the right food or the right count can only be guaranteed by building the sentence from the finding, which is why the fix removes the model rather than extending the list.
