# Four small changes, tried at the very end

**None of them is in the prototype.** They came after the second review. The same reviewer then tried two of them when
they read the finished work. `ask-after-a-day` held: on 16 pets it only ever asked more. The first version of
`every-sign` broke: a card about a second sign could take the place of "tell your vet", on 164 evenings in 11 of 40 runs.
The version here keeps the sign the medicine was given for in the lead until that sign has eased, and the same test finds
no such evening. **Nobody has attacked it since that repair.**

Each is a patch against `scripts/engine-clues/` as committed. To run one, apply it to a spare copy (`git worktree add`),
never to the prototype itself:

```
git apply scripts/engine-clues/trials/pets.patch scripts/engine-clues/trials/every-sign.patch
deno run --no-lock --allow-read --allow-env scripts/engine-clues/testClues.deno.ts --seeds 40 --from 20001
```

Every count below is from seeds 20001 to 20040, and the engine as built was counted on the same ones. The last patch was
run every evening, on seeds 20001 to 20005.

`pets.patch` adds four made up cats on a steroid that was given for a cough. In two of them it quiets the vomiting by
three quarters. In the other two it does nothing. Two take it twice, two take it once. `every-sign` and
`every-sign-strict` need those cats. The other two patches don't.

## Worth adding when its clue is built

**`ask-after-a-day.patch`** (clue 2). Once she has been sick, ask "has she eaten since?" after any whole day with no meal
logged, whatever the log usually looks like.

| | As built | With the change |
|---|---|---|
| Cats who really stopped eating, asked about within 12 hours | 1 of 40 | 6 of 40 |
| The same, within a day | 21 of 40 | 35 of 40 |
| Dogs, within a day | 1 of 40 | 34 of 40 |
| Asked after a sick day when the pet had eaten and nobody logged it | 6% of 101,572 | 16.4% |
| The same, for a careless owner | 5.2% | 47.2% |
| The same, for an owner who logs only bad days | 3.9% | 91.2% |

The last two lines are the cost. An owner with no meals on ordinary days could be left out. That was not tried.

**`every-sign.patch`** (clue 5). Let a medicine card say "less" and "it is back" about a sign the medicine was not given
for, at the bar the prototype already uses when nobody says what a medicine is for.

| 40 runs of each | As built | `every-sign` | `every-sign-strict` |
|---|---|---|---|
| The steroid quiets the vomiting, two courses: said so | 0 | 34 | 28 |
| The same, one course | 0 | 27 | 12 |
| It does nothing, two courses: said so anyway | 0 | 7 | 2 |
| The same, one course | 0 | 4 | 1 |
| The other 96 pets, ever shown something wrong, of 3,840 runs | 819 | 822 | 819 |

The strict version (`every-sign-strict.patch`) says "it is back" only after it has said "less", or when the sign came
back after two courses. My pick is the looser one: a medicine that does nothing already gets "it is back" about the sign
it was given for 46 times in 100.

**It has a price.** The list for the vet stops at six lines, and Home at two clues. On Nyx's record the new line took the
food clue's place on the list for five nights, and its card took "Is Nyx eating less?" off Home for three. The made up
pets hardly ever have both troubles at once (1 list in 16,200), so this folder can't say how often that would happen.
Whoever builds it has to decide what gives way.

## Not worth adding

**`one-card-a-sign.patch`.** One medicine card for each sign on Home. Of 480 runs, 5 changed. In all five the right clue reached Home later, by 5 to 72 days. Nothing wrong went away.
