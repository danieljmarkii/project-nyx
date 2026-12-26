"""When vomiting dropped on a medicine, which kind dropped, and could less kibble explain it on its own?

  python3 -I what_fell.py <scratch>/clean

Quick vomits (within 30 minutes of a dry feed) are counted per dry feed, because a day with no dry feed cannot
have one. Every other bout is counted per day. The medicine is only owed what is left after the feeds are
allowed for. The odds come from sliding the medicine's dates along the record, which keeps the clumps.
"""
import sys
import numpy as np
import pandas as pd
from scipy import stats

d = sys.argv[1]
v = pd.read_csv(f"{d}/vomits.csv"); v = v[~v.exact_duplicate_of_previous].copy(); v["t"] = pd.to_datetime(v.time)
m = pd.read_csv(f"{d}/meals.csv"); m["t"] = pd.to_datetime(m.time)
first = v.sort_values("t").groupby("bout").first().reset_index()
first = first[first.t >= "2026-07-26"].copy()
days = pd.date_range("2026-07-26", v.t.max().normalize())
dry = m[(m.t >= "2026-07-26") & (m.format == "dry_kibble")]


def kind(r):
    if r.how in ("found", "unknown"):
        return "found"
    near = dry[(dry.t <= r.t) & (r.t - dry.t <= pd.Timedelta(minutes=30))]
    return "quick" if len(near) else "other seen"


first["kind"] = first.apply(kind, axis=1)
per_day = pd.DataFrame({k: first[first.kind == k].groupby(first.t.dt.normalize()).size().reindex(days, fill_value=0) for k in ("quick", "other seen", "found")})
per_day["dry"] = dry.groupby(dry.t.dt.normalize()).size().reindex(days, fill_value=0)
on = np.zeros(len(days), bool)
for a, b in (("2026-09-21", "2026-10-10"), ("2026-11-14", "2026-12-05")):
    on |= (days >= a) & (days <= b)
two = (days >= "2026-11-14") & (days <= "2026-12-05")

print("bouts since the trial began:", per_day[["quick", "other seen", "found"]].sum().to_dict())
for name, mask in (("both courses", on), ("second course", two)):
    q_on, d_on = per_day.quick[mask].sum(), per_day.dry[mask].sum()
    q_off, d_off = per_day.quick[~on].sum(), per_day.dry[~on].sum()
    exp = d_on * q_off / d_off
    print(f"\n{name}: {mask.sum()} days")
    print(f"  quick: {q_on} after {d_on} dry feeds ({100*q_on/max(d_on,1):.1f} per 100), off it {q_off} after {d_off} ({100*q_off/d_off:.1f} per 100). Expected from the feeds alone: {exp:.1f}. Chance of this few or fewer: {stats.binom.cdf(q_on, d_on, q_off/d_off):.2f}")
    for k in ("other seen", "found"):
        a, b = per_day[k][mask].sum(), per_day[k][~on].sum()
        print(f"  {k}: {a} in {mask.sum()} days ({7*a/mask.sum():.2f} a week), off it {b} in {(~on).sum()} ({7*b/(~on).sum():.2f} a week)")
    both = (per_day["other seen"] + per_day.found).to_numpy()
    obs = both[mask].mean() / both[~on].mean()
    slid = [both[np.roll(mask, s)].mean() / max(both[~np.roll(on, s)].mean(), 1e-9) for s in range(len(days))]
    print(f"  all but quick: ratio {obs:.2f}, slid dates as low or lower {np.mean(np.array(slid) <= obs + 1e-12):.2f}")
