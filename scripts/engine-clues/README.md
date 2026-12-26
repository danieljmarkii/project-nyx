# Engine clues (Nyx round 4)

Work for [CUL-3382](https://linear.app/projectnyx/issue/CUL-3382). Discovery only: nothing here is imported by the app or by an Edge Function, and nothing here writes to the database.

| Folder | What it holds |
|---|---|
| `record-read/` | The Python used to clean and read one pet's record. It takes a scratch folder as its argument. The record itself is never committed. |

The prototype clue engine, the made up pets it is tested on and the replay runner land here next.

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
