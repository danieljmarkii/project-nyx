"""Every headline number in the round 4 read, from the clean tables, in one run.

  python3 -I read_numbers.py <scratch>/clean

A bout is one or more vomits less than three hours apart. "Quick" is a vomit within 30 minutes of a dry feed. Dates and
times are the owner's local ones (build_clean.py settles them). Prints numbers only: no notes, no names.
"""
import sys

import numpy as np
import pandas as pd
from scipy import stats

d = sys.argv[1]
TRIAL = pd.Timestamp("2026-07-26")
HALF = pd.Timedelta(minutes=30)
v = pd.read_csv(f"{d}/vomits.csv")
v = v[~v.exact_duplicate_of_previous].copy()
v["t"], v["typed"] = pd.to_datetime(v.time), pd.to_datetime(v.typed_in)
m = pd.read_csv(f"{d}/meals.csv")
m["t"], m["typed"] = pd.to_datetime(m.time), pd.to_datetime(m.typed_in)
o = pd.read_csv(f"{d}/other_events.csv")
o["t"] = pd.to_datetime(o.time)
x = pd.read_csv(f"{d}/doses.csv")
x["t"] = pd.to_datetime(x.time)
b = v.sort_values("t").groupby("bout").first().reset_index()
dry, wet = m[m.format == "dry_kibble"], m[m.format.isin(["wet_canned", "wet_pouch"]) | m.format.str.startswith("wet", na=False)]


def kind(r):
    if r.how in ("found", "unknown"):
        return "found"
    return "quick" if r.t >= TRIAL and len(dry[(dry.t <= r.t) & (r.t - dry.t <= HALF)]) else "other"


b["kind"] = b.apply(kind, axis=1)
end = v.t.max().normalize()
print(f"vomits {len(v)}, bouts {len(b)}, found or unknown {(b.kind == 'found').sum()}, last vomit {v.t.max()}")

t = b[b.t >= TRIAL]
nd, nw = (dry.t >= TRIAL).sum(), (wet.t >= TRIAL).sum()
qd = (t.kind == "quick").sum()
seen = t[t.kind != "found"]
qw = sum(len(wet[(wet.t <= r.t) & (r.t - wet.t <= HALF)]) > 0 and r.kind != "quick" for r in seen.itertuples())
print(f"since the trial: quick {qd} of {nd} dry feeds, seen within 30 min of wet {qw} of {nw}, Fisher p {stats.fisher_exact([[qd, nd - qd], [qw, nw - qw]])[1]:.4f}")
first_typed = 0
for r in t[t.kind == "quick"].itertuples():
    near = dry[(dry.t <= r.t) & (r.t - dry.t <= HALF)]
    first_typed += bool((near.typed < r.typed - pd.Timedelta(minutes=2)).any())
print(f"  counting only dry feeds typed in before the vomit: {first_typed} quick")
late = t[t.kind != "quick"]
a, c = (late.t < "2026-10-18").sum(), (late.t >= "2026-10-18").sum()
A, C = (t.t < "2026-10-18").sum(), (t.t >= "2026-10-18").sum()
print(f"  not right after kibble: {a} of {A} before Oct 18, {c} of {C} since, Fisher p {stats.fisher_exact([[a, A - a], [c, C - c]])[1]:.3f}")

P = [("Dry food down all day, chicken", "2026-05-17", "2026-07-25"), ("Rabbit", "2026-07-26", "2026-09-20"), ("Rabbit, steroid 1", "2026-09-21", "2026-10-10"),
     ("Rabbit", "2026-10-11", "2026-10-17"), ("Chicken back", "2026-10-18", "2026-10-28"), ("Rabbit", "2026-10-29", "2026-11-13"),
     ("Rabbit, steroid 2", "2026-11-14", "2026-12-05"), ("Rabbit", "2026-12-06", str(end.date()))]
print("\nperiod, days, bouts (a week), quick of dry feeds, other seen, found, cough days, sneeze days, feeds a day, dry feeds a day")
for n, s, e in P:
    lo, hi = pd.Timestamp(s), pd.Timestamp(e) + pd.Timedelta(days=1)
    D = (hi - lo).days
    z, w = b[(b.t >= lo) & (b.t < hi)], o[(o.t >= lo) & (o.t < hi)]
    k = z.kind.value_counts()
    nd = ((dry.t >= lo) & (dry.t < hi)).sum()
    print(f"{n:32s} {s} {e} | {D} | {len(z)} ({7 * len(z) / D:.1f}) | {k.get('quick', 0)} of {nd} | {k.get('other', 0)} | {k.get('found', 0)} | "
          f"{w[w.type == 'cough'].t.dt.date.nunique()} | {w[w.type == 'sneeze'].t.dt.date.nunique()} | {((m.t >= lo) & (m.t < hi)).sum() / D:.1f} | {nd / D:.1f}")

roll = {day: ((b.t > day - pd.Timedelta(days=27)) & (b.t < day + pd.Timedelta(days=1))).sum() for day in pd.date_range("2026-06-14", end)}
s = pd.Series(roll)
print(f"\nbouts in the 28 days to a date: most {s.max()} (to {s.idxmax().date()}), least {s.min()} (to {s.idxmin().date()}), to the last day {s.iloc[-1]}")
gaps = b.t.sort_values().diff().dt.total_seconds().div(86400)
print("longest clear runs, days:", [round(g, 1) for g in gaps.nlargest(4)], "since the last bout to the end of the record:", round((end + pd.Timedelta(days=1) - b.t.max()).total_seconds() / 86400, 1))

print("\nfeeds a month, share rated, dry feeds")
for mo, z in m.groupby(m.t.dt.to_period("M")):
    print(f"  {mo}: {len(z)}, {100 * z.rating.notna().mean():.0f}%, {(z.format == 'dry_kibble').sum()}")
w = o[o.type == "weight_check"]
print("\nweights:", [(str(r.t.date()), r.detail) for r in w.itertuples()])
print("\nmedicine, first to last, doses, how much went in")
for g, q in x.groupby("drug"):
    q = q.sort_values("t")
    run = (q.t.diff().dt.days.fillna(0) > 6).cumsum()
    for _, z in q.groupby(run):
        print(f"  {g}: {z.t.min().date()} to {z.t.max().date()}, {len(z)}, {z.went.value_counts().to_dict()}")
# the slow feeder came in on the evening of 09-21. Days with chicken back are left out, they changed too much else
SLOW, CHICKEN = pd.Timestamp("2026-09-21 18:27"), (pd.Timestamp("2026-10-18 15:13"), pd.Timestamp("2026-10-29"))
def rabbit_only(when): return (when >= TRIAL) & ~((when >= CHICKEN[0]) & (when < CHICKEN[1]))
for name, side in (("before the slow feeder", lambda when: when < SLOW), ("with it", lambda when: when >= SLOW)):
    q = ((t.kind == "quick") & rabbit_only(t.t) & side(t.t)).sum()
    n_ = (rabbit_only(dry.t) & side(dry.t)).sum()
    print(f"quick per dry feed {name}: {q} of {n_} ({100 * q / n_:.1f} in 100)")
hour = dry[dry.t >= TRIAL].t.dt.hour
eve = hour >= 18
qh = np.array([r.t.hour for r in t[t.kind == "quick"].itertuples()])
print(f"quick by hour: before 6 pm {(qh < 18).sum()} of {(~eve).sum()}, from 6 pm {(qh >= 18).sum()} of {eve.sum()}")
