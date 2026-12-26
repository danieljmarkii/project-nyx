# Engine clues (Nyx round 4)

Work for [CUL-3382](https://linear.app/projectnyx/issue/CUL-3382). Discovery only. The app and the Edge Functions import nothing from this folder, and nothing here writes to the database.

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
| `testShelf.deno.ts` | Counts evenings where the shelf could lead her to do less than a warning asks, and recounts the vet list from the raw log. |
| `madeUpPets.ts` | Made up cats and dogs with a known answer, seen through careful and careless owners. |
| `clueFromCorpus.ts` | The repo's own made up pets, in the clue engine's shape. |
| `todaysEngine.ts` | Today's shipped Signal, imported unchanged and run on the same pets. |
| `clueFromDump.ts`, `dumpRows.ts` | One real pet's private dump, in both engines' shapes. No data is in either file. |
| `clues.test.ts` | The rules, the traps and the wording screen. Runs in `npm test`. |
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

# Read some evenings, then count the ones that could do harm, then recount the vet list by hand.
$D/readShelf.deno.ts --pet eating-less --seed 1 --from 100
$D/testShelf.deno.ts --mode shelf --seeds 3 --from 30001 --show
$D/testShelf.deno.ts --mode vet --seeds 10 --from 30001 --show

# Does the food test a clue suggests give the right answer?
$D/testFairTest.deno.ts --seeds 60 --from 20001

# No warning changed, byte for byte. Add --break to see it fail.
$D/proveNoWarningChanged.deno.ts --seeds 3

# One real pet, from a private dump that is never committed.
$D/replaySignal.deno.ts --record q1.json --meals q2.json --tz America/Chicago --from 2026-05-20 --to 2026-12-25 --out signal.json
$D/replayClues.deno.ts  --record q1.json --meals q2.json --tz America/Chicago --signal signal.json --out clues.json --vet
```

The engine was built on seeds 1 to 60 and 5001 to 5250. Report numbers from any other seeds.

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
