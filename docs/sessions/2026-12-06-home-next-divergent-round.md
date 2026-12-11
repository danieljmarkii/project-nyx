# Home next, round 1: five clickable Homes on Nyx's real record

**Date:** 2026-12-06
**One thing:** none — mid-session merge at the PM's call; the session goes on to iterate, and its closing wrap teaches one

Shipped via #1657. The round is [CUL-3006](https://linear.app/projectnyx/issue/CUL-3006) in Home v2, the redesign; its five rulings wait on [CUL-3007](https://linear.app/projectnyx/issue/CUL-3007). The page: https://claude.ai/artifact/MHfEhXJ2sFxpnC9GsnAvXx

## The ask

On Dec 3 the PM asked for a divergent round on Home: look at the past Home work without being anchored by it, challenge the principles (the "little AI" one included), keep the + logging intact, keep what she ate today on Home, develop Noticed, research competitors and design, and think past Home, since visits and documents sit buried in the pet profile. The bar is winning on design. The Signal "frankly sucks": it mostly says to take the cat to the vet, which is already happening.

Asked three questions, the PM said the Signal should say what to tell the vet and what might be causing it, that the round should run on Nyx's real record, that the moments that matter are logging a meal, right after an incident and checking the trend, and that the taste bar is Oura and Whoop, Apple Health, Fitness and Weather, and Calm, How We Feel and Finch.

## What shipped

- **The page**, `docs/culprit-home-next-mockups.html` (exploratory, no build contract), republished to one artifact URL. Five directions, each a different first question: A The Case (AI reasons), B The Day (no AI), C Her Face (light AI), D The Visit (AI drafts), E Talk to it (all in).
- **One shared engine** drives all five, so the + button, the meal sheet, the forgotten dinner row and the blood floor behave identically in every direction.
- **The Signal, diagnosed on her record.** On Dec 3 it showed three findings, all ending "worth booking a vet visit", 19 days after the Nov 14 visit. The page draws care aware rewrites and four rules: a visit resets the clock, new or worse speaks once, the floor never moves, every finding has a home.
- **Noticed**: three ways to ask (a face, after an incident, at dinner) and a return calendar showing the 26 evenings without a look since Nov 8.
- **Four tab models**, the prototypes using a Care tab for visits, medicines and documents.
- **Two research briefs** in `docs/research/` from isolated agents: a competitive scan of about 45 pet and health products (about 110 web calls) and a design inspiration sweep mostly outside the pet category (about 70 web calls). Both are indexed in the research README.

## How it was checked

Every count came from the live record through read only queries, frozen at 6:41 PM on Dec 3 in America/Chicago. Three claims changed on the check: the chicken lead now gives the case against it as well as for it; the 18 logged vomits and the Signal's 17 episodes are reconciled on the page (two logs came 16 minutes apart); and of the 9 vomits logged within 6 minutes of a meal, 5 came within seconds of it, so the page says they may be one logging sitting rather than real timing. A full pass over every number is left for round 2.

Every interaction in every direction was clicked through in a headless browser (the + sheet, meals, a refusal, the dinner row, symptoms, medicines, the case, the vet list, the day pager, the face, the visit, the conversation), on a phone, a 720 px pane and a desktop. The guards suite passed and CI was green on each head.

## What broke and how it was fixed

- **Class collisions** between the page's chrome and the phones (`.sec`, `.strip`, `.ret`, `.q` and the hero heading) were renamed apart.
- **Full screen's Done button was unreachable**: an `all:unset` landed after its `position:fixed`. It was replaced by a bar that also switches directions.
- **The PM could not find all five mocks** on a phone, where the direction list sat below the fold. A switcher now sits above the phone and inside full screen, and the arrow keys cycle directions on a desktop.
- **Both briefs guessed "he" for the PM.** Corrected to "they" before the merge; the briefs were unmerged, so this is not an in place edit of a frozen brief.

## Open

The five rulings on [CUL-3007](https://linear.app/projectnyx/issue/CUL-3007): R-1 which first question wins (recommended: a blend of B's day, D's vet list and A's leads), R-2 a care aware Signal now (recommended: spec now, 4 rows), R-3 how far the model goes (recommended: leads with cited rows), R-4 how Noticed asks (recommended: after an incident and at dinner, words only), R-5 the tabs (recommended: Home, Record, Care, Nyx). Round 2 draws from R-1.
