# 2026-12-11 · Loose ends PR-54 · Model-written Signal sentences (CUL-3112)

**Mode:** DISCOVERY (shaping brief). **Branch:** `claude/loose-ends-pr54-12111344`.

## What happened
- Re-ran the issue's instance sentences against the real `validatePhrasing` on `main` (`12d885f69`): all 11 still ACCEPTED (6 on a dog's two-day eating-less card, 1 on a cat's refused-usual-food card, 4 on a beef single-protein card).
- Mapped what is still model-phrased: `intake_decline` (`consecutive_low` partial, `refused_normal_food`, both below the cat floor) and single-protein `food_symptom_correlation`. Everything else is template-only already.
- The food card's "usually nothing to worry about" passes because the reassurance screen runs only on safety-class findings; the correlation card is insight class.
- Posted a decision brief on CUL-3112: (a) template-only for all three paths, recommended; (a′) food card keeps the model behind structural checks; (b) wider lists; (c) defer. Forecast 1 row, size S.

## Outcome
Waiting on the PM's ruling typed in this session.
