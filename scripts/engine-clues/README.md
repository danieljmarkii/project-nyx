# Engine clues (Nyx round 4)

Work for [CUL-3382](https://linear.app/projectnyx/issue/CUL-3382). Discovery only. The app and the Edge Functions import nothing from this folder, and nothing here writes to the database.

**Read first:** [what it found and how it scored](../../docs/research/2026-12-engine-clues-from-nyx-round-4.md).

**What it is.** A working prototype of a "clues" tier that runs beside today's Signal. A clue is an early pattern in the log, shown before it is proven. It is marked not confirmed, prints its counts, names the strongest other explanation and names the one thing to log next that would settle it. It can never change, hide or delay a warning.

## The files

| File | What it does |
|---|---|
| `clues.ts` | The clue engine. Six ideas, one builder each, and every number with where it came from (`CLUE_CONFIG`). |
| `clueMath.ts` | The maths: a bet against luck that stays honest when it is looked at every night. |
| `clueRecord.ts` | What the engine reads, as it stood on one evening. Every row keeps the time it was typed in. |
| `clueTier.ts` | The shelf an owner sees under the warnings: two clues at most, a running score, and nothing on a night that asks for a call. |
| `tellTheVet.ts` | "What to tell your vet", six lines at most. Every count is the log's own, and says how many days were logged. |
| `readShelf.deno.ts` | Prints one pet's evenings as an owner reads them: the Signal, the shelf and the vet list. |
| `madeUpPets.ts` | 96 made up cats and dogs with a known answer, seen through careful and careless owners. |
| `blindPets.ts` | 18 more, by a writer who had never seen the engine. The first score on them is the honest one. |
| `reviewerPets.ts` | 8 more, by the second reviewer, who had read the engine and set out to break it. |
| `clueFromCorpus.ts` | The repo's own made up pets, in the clue engine's shape. |
| `todaysEngine.ts` | Today's shipped Signal, imported unchanged and run on the same pets. |
| `clueFromDump.ts`, `dumpRows.ts` | One real pet's private dump, in both engines' shapes. No data is in either file. |
| `clues.test.ts`, `clues.review.test.ts` | The rules, the traps, the wording screen, and every fault a reviewer found. Both run in `npm test`. |
| `testClues`, `testToday`, `testBlind`, `testCorpus` | How often each engine is right, wrong and how soon: on my pets, on the blind ones, on the repo's own. |
| `testCorpusFoods` | The three pets in the repo's own set with a meal or a food behind the vomiting. They are hard, and both engines miss most. |
| `testShelf` | Both engines side by side, every evening, as an owner would have them. And the faults that could do harm. |
| `testReview` | The nine faults that failed the second review, and the three from its last read, one line each: held or broke. |
| `testEaten`, `testEndings`, `testFairTest`, `halfAndDouble` | The narrower questions. See below. |
| `signalAlone`, `proveNoWarningChanged` | The proof that no warning changes. Two programs on purpose: the first never loads the clues. |
| `replaySignal`, `replayClues` | One real pet, evening by evening, from a private dump. |
| `clockByLuck` | How often today's "around this time of day" card comes up when the hours are random. |
| `results/` | The tables the brief was filled from, on made up pets, plus the two blind runs. |
| `trials/` | Four small changes tried at the very end and left out, as patches, with what each one did. |
| `record-read/` | The Python that cleaned and read one pet's record. |

## Run it

All of these take `--no-lock`, or Deno rewrites the repo's lock file.

```bash
D="deno run --no-lock --allow-read --allow-write --allow-env scripts/engine-clues"

# How often is a clue right, how often wrong, how soon. Four parts at once is about 25 seconds for 60 copies of each pet.
$D/testClues.deno.ts --seeds 60 --from 20001 --part 1/4 --out a1.json     # ... 2/4, 3/4, 4/4
$D/testClues.deno.ts --sum a1.json a2.json a3.json a4.json

# The same pets, the same answer key, today's Signal.
$D/testToday.deno.ts --seeds 60 --from 20001 --step 7 --part 1/4 --out t1.json
$D/testToday.deno.ts --sum t1.json t2.json t3.json t4.json

# Both engines on the repo's own pets.
$D/testCorpus.deno.ts --seeds 40 --from 20001 --step 7 --part 1/4 --out c1.json
$D/testCorpus.deno.ts --sum c1.json c2.json c3.json c4.json
$D/testCorpusFoods.deno.ts --part 1/4 --out f1.json     # ... then --sum. Three of them, every evening, by name.

# The blind pets.
$D/testBlind.deno.ts --seeds 40 --from 1 --part 1/4 --out b1.json      # ... then --sum

# The reviewer's nine faults, and the three from the last read. About two minutes.
$D/testReview.deno.ts

# Read some evenings as an owner would.
$D/readShelf.deno.ts --pet eating-less --seed 1 --from 100

# Both engines, every evening: who had it, how soon, on Home or not. Then the evenings that could do harm.
$D/testShelf.deno.ts --mode shelf --seeds 5 --from 20001 --part 1/4 --show --out s1.json   # ... then --sum
$D/testShelf.deno.ts --mode shelf --seeds 5 --from 20001 --who reviewer --show             # the reviewer's eight

# Recount every vet list from the raw log.
$D/testShelf.deno.ts --mode vet --seeds 3 --from 30001 --show

# "Has she eaten since she was sick?" How often it asks for nothing, and how soon when she really has stopped.
$D/testEaten.deno.ts --seeds 40 --from 20001 --part 1/4 --out e1.json  # ... then --sum

# How does a medicine card stop saying "it is back, tell your vet"? Eight times in 152 it does so too early: fix that first.
$D/testEndings.deno.ts --seeds 10 --from 30001 --part 1/4 --out n1.json  # ... then --sum

# Does the food test a clue suggests give the right answer? --delay is how many minutes the food takes.
$D/testFairTest.deno.ts --seeds 40 --from 20001 --delay 25
$D/testFairTest.deno.ts --seeds 40 --from 20001 --delay 60

# Halve and double every setting, one at a time.
$D/halfAndDouble.deno.ts --seeds 6 --from 501 --part 1/4 --out h1.txt

# Today's time of day card, fed vomits at random hours. A few seconds.
$D/clockByLuck.deno.ts

# No warning changed. First the Signal by itself, then the Signal with the clues beside it, compared card by card.
$D/signalAlone.deno.ts           --seeds 3 --part 1/4 --out alone.1.json
$D/proveNoWarningChanged.deno.ts --seeds 3 --part 1/4 --against alone.1.json
# The proof has to fail when the clues are broken on purpose.
$D/proveNoWarningChanged.deno.ts --seeds 3 --part 1/4 --against alone.1.json --break words
$D/proveNoWarningChanged.deno.ts --seeds 3 --part 1/4 --against alone.1.json --break settings

# One real pet, from a private dump that is never committed.
$D/replaySignal.deno.ts --record q1.json --meals q2.json --tz America/Chicago --from 2026-05-20 --to 2026-12-25 --out signal.json
$D/replayClues.deno.ts  --record q1.json --meals q2.json --tz America/Chicago --signal signal.json --out clues.json --vet
```

The engine was built on seeds 1 to 60, 101 to 124 and 5001 to 5250. Report numbers from any other seeds.

**Reading the clue table.** The last block of `testClues --sum` is how often a medicine card says "tell your vet about this now", for medicines that upset the pet, that work and that do nothing. There are two reasons it can say so, and they are counted apart: more of the sign on the medicine (within two, four and eight weeks, then ever), and the sign being back since the medicine ended (last column). One pet needs care: `drug-stops-working` counts "less" as wrong for its whole length, though the medicine did work at first.

**What `testShelf` looks for.** `--mode shelf` walks every evening with today's Signal beside the clues and counts eighteen faults, A to R: a clue on a call night, a clue that asks for weeks more under a card that sends her to the vet, a call that hangs on what a scale says, and so on. It also adds up every medicine card's count again from the raw log. `--mode vet` counts eighteen on the vet list, the same way. The ones that came from real mistakes are 11 (a zero printed where a medicine may be hiding the sign), 12 (naming a medicine that could not be hiding it), 13 (naming one the app doesn't know when a known one was on board), 14 (quoting a habit on a call night without saying that this week's were different), 16 (half the meals for two weeks, and the list silent about it), 17 (the wrong date for the last meal) and 18 (a treat turned down, left out or counted wrong). Each prints its first example with `--show`.

## Rerun the record read

The read starts from four saved query results in `<scratch>/raw/q1.txt` to `q4.txt` (the third and fourth come from `scripts/engine-replay/export.sql`). Then:

```bash
python3 -I record-read/unwrap.py <scratch>                              # raw results to plain JSON
python3 -I record-read/audit_clock.py <scratch>                         # which local time the record was kept in
python3 -I record-read/audit_meals.py <scratch>                         # how meal logging changed over time
python3 -I record-read/build_clean.py <scratch> <scratch>/clean         # one table per kind of record
python3 -I record-read/build_clean.py <scratch> <scratch>/locked 2026-11-11   # the same, stopped at a date
python3 -I record-read/daily.py <scratch>/clean                         # a day table and vomits per week by period
python3 -I record-read/before_vomit.py <scratch>/clean 2026-07-26       # what came in the 14 hours before each vomit
python3 -I record-read/after_feeds.py <scratch>/clean                   # vomit risk after each kind of feed
```

A locked table keeps a row only if it had happened and had been typed in by the end of that day, so a test on later weeks stays fair.

Needs numpy, scipy and pandas.
