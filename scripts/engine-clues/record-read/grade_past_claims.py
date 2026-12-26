"""Rerun the claims of earlier rounds on the whole record, and on the weeks after 11 November alone.

usage: python -I grade_past_claims.py <clean_full folder> <out.json>
Rules are the earlier round's own: a bout is vomits within 3 hours, "soon" is a logged feed 30 minutes
or less before it, rates are per calendar day. Nothing here is chosen by looking at the new weeks."""
import json, sys
import numpy as np, pandas as pd
from scipy import stats

d, out = sys.argv[1], sys.argv[2]
T = pd.Timestamp
v = pd.read_csv(f"{d}/vomits.csv"); v = v[~v.exact_duplicate_of_previous].copy()
v["t"] = pd.to_datetime(v.time); v["ti"] = pd.to_datetime(v.typed_in)
m = pd.read_csv(f"{d}/meals.csv"); m["t"] = pd.to_datetime(m.time); m["ti"] = pd.to_datetime(m.typed_in); m = m.sort_values("t").reset_index(drop=True)
o = pd.read_csv(f"{d}/other_events.csv"); o["t"] = pd.to_datetime(o.time)
x = pd.read_csv(f"{d}/doses.csv"); x["t"] = pd.to_datetime(x.time)
END = T("2026-12-26"); NEW = T("2026-11-12"); TRIAL = T("2026-07-26"); R3 = T("2026-11-11 11:30")
b = v.groupby("bout").first().reset_index().sort_values("t").reset_index(drop=True)

def last_feed(t):
    q = m[(m.t <= t) & (m.t > t - pd.Timedelta(hours=24))]
    return (None, np.nan, None) if q.empty else (q.iloc[-1].format, (t - q.iloc[-1].t).total_seconds() / 60, q.iloc[-1].ti)
b[["lf", "gap", "lf_typed"]] = [last_feed(t) for t in b.t]
b["soon"] = b.gap <= 30
res = {}
def put(k, **kw): res[k] = {a: (c.item() if hasattr(c, "item") else c) for a, c in kw.items()}; print(k, res[k])
def rr(k1, d1, k2, d2):
    """rate ratio, exact two sided p from the binomial split"""
    if k1 + k2 == 0: return None, None
    return round((k1 / d1) / (k2 / d2), 2) if k2 else None, round(stats.binomtest(k1, k1 + k2, d1 / (d1 + d2)).pvalue, 3)
def n(df, a, z): return int(((df.t >= a) & (df.t < z)).sum())
def days(a, z): return (z - a).total_seconds() / 86400

# A. dry against wet, by feed, episodes counted once
for name, a, z in (("to 11-11", TRIAL, R3), ("whole", TRIAL, END), ("new weeks", NEW, END)):
    F = m[(m.t >= a) & (m.t < z)]; B = b[(b.t >= a) & (b.t < z) & b.soon]
    kd, kw = int((B.lf == "dry_kibble").sum()), int((B.lf == "wet_canned").sum()); nd, nw = int((F.format == "dry_kibble").sum()), int((F.format == "wet_canned").sum())
    first = B[(B.lf == "dry_kibble") & (B.lf_typed < B.t)]
    # a found vomit has no known time, so a feed just before it proves nothing: shown, never counted
    K = B[B.how != "found"]; sd, sw = int((K.lf == "dry_kibble").sum()), int((K.lf == "wet_canned").sum())
    put(f"A kibble v wet, {name}", dry=f"{sd} of {nd}", wet=f"{sw} of {nw}", p=round(stats.fisher_exact([[sd, nd - sd], [sw, nw - sw]])[1], 4), found_ones_left_out=f"{kd - sd} dry, {kw - sw} wet", typed_before_the_vomit=len(first))

# B. slow feeder, started 09-21 18:27. Soon after kibble, per week and per dry feed, rabbit only days
sf = T("2026-09-21 18:27"); chick = (T("2026-10-18 15:13"), T("2026-10-29")); odd = (T("2026-11-24"), T("2026-11-29"))  # five days logged differently
def rabbit_after(z): return [(sf, chick[0]), (chick[1], odd[0]), (odd[1], z)]
for name, z in (("to 11-11", R3), ("whole", END)):
    segs = [(a, min(q, z)) for a, q in rabbit_after(z) if a < z]
    k2 = sum(int((b.soon & (b.lf == "dry_kibble") & (b.t >= a) & (b.t < q)).sum()) for a, q in segs); d2 = sum(days(a, q) for a, q in segs)
    n2 = sum(int(((m.format == "dry_kibble") & (m.t >= a) & (m.t < q)).sum()) for a, q in segs)
    k1 = int((b.soon & (b.lf == "dry_kibble") & (b.t >= TRIAL) & (b.t < sf)).sum()); n1 = int(((m.format == "dry_kibble") & (m.t >= TRIAL) & (m.t < sf)).sum()); d1 = days(TRIAL, sf)
    put(f"B slow feeder, {name}", before=f"{k1} in {d1:.0f} days, {n1} dry feeds", after=f"{k2} in {d2:.0f} days, {n2} dry feeds", per_week_ratio=rr(k2, d2, k1, d1), per_feed=f"{100*k1/n1:.1f}% v {100*k2/n2:.1f}%")

# C. rabbit against before, all bouts and seen only
pre = (T("2026-05-16"), TRIAL)
seen = b[b.how.isin(["seen"])]
for name, z in (("to 10-18", chick[0]), ("whole, chicken days left out", END)):
    segs = [(TRIAL, chick[0])] + ([(chick[1], z)] if z > chick[1] else [])
    for lab, df in (("all", b), ("seen", seen)):
        k2 = sum(n(df, a, q) for a, q in segs); d2 = sum(days(a, q) for a, q in segs); k1 = n(df, *pre); d1 = days(*pre)
        put(f"C rabbit v before, {lab}, {name}", before=f"{k1} in {d1:.0f} days", rabbit=f"{k2} in {d2:.0f} days", per_week=f"{7*k1/d1:.2f} v {7*k2/d2:.2f}", ratio=rr(k2, d2, k1, d1))

# D and E. the later kind, seen or estimated only, on chicken and after it
late = b[(~b.soon) & (b.t >= TRIAL) & b.how.isin(["seen", "estimated"])]; lateall = b[(~b.soon) & (b.t >= TRIAL)]
for lab, df in (("seen", late), ("with found", lateall)):
    c = n(df, *chick); oth = len(df) - c; dd = days(TRIAL, END) - days(*chick)
    put(f"D later kind on chicken, {lab}", chicken=f"{c} in {days(*chick):.1f} days", other=f"{oth} in {dd:.0f} days", ratio=rr(c, days(*chick), oth, dd), most_in_60h_outside=max([int(((df.t >= t) & (df.t < t + pd.Timedelta(hours=60)) & ~((df.t >= chick[0]) & (df.t < chick[1]))).sum()) for t in df.t]))
for name, z in (("to 11-11", R3), ("whole", END)):
    put(f"E later kind after chicken stopped, {name}", seen=f"{n(late, chick[1], z)} in {days(chick[1], z):.0f} days", with_found=n(lateall, chick[1], z), per_week_with_found=round(7 * n(lateall, chick[1], z) / days(chick[1], z), 2), rabbit_before=f"{n(lateall, TRIAL, chick[0])} in {days(TRIAL, chick[0]):.0f} days")

# F. prednisolone, two courses against the off steroid days of the trial era
C1, C2 = (T("2026-09-21"), T("2026-10-11")), (T("2026-11-14"), T("2026-12-06"))
for name, cs, z in (("course 1 only, to 11-11", [C1], R3), ("both courses", [C1, C2], END)):
    k = sum(n(b, *c) for c in cs); dn = sum(days(*c) for c in cs); ko = n(b, TRIAL, z) - k; do = days(TRIAL, z) - dn
    put(f"F steroid, {name}", on=f"{k} in {dn:.0f} days", off=f"{ko} in {do:.0f} days", ratio=rr(k, dn, ko, do))

# G. share of dry feeds followed by a vomit, by period
P = [("rabbit", TRIAL, C1[0]), ("steroid 1", *C1), ("rabbit 2", C1[1], chick[0]), ("chicken", *chick), ("rabbit 3", chick[1], C2[0]), ("steroid 2", *C2), ("after", C2[1], END)]
put("G share of dry feeds", **{nme: f"{int((b.soon & (b.lf=='dry_kibble') & (b.t>=a) & (b.t<z)).sum())} of {int(((m.format=='dry_kibble') & (m.t>=a) & (m.t<z)).sum())}" for nme, a, z in P})

# I. any 28 days: the most on record, and the latest
starts = pd.date_range("2026-05-14", END - pd.Timedelta(days=28), freq="6h")
c28 = np.array([n(b, s, s + pd.Timedelta(days=28)) for s in starts])
put("I 28 day windows", most=int(c28.max()), most_from=str(starts[c28.argmax()].date()), at_11_11=n(b, R3 - pd.Timedelta(days=28), R3), latest=n(b, END - pd.Timedelta(days=28), END), quietest_since_trial=int(c28[starts >= TRIAL].min()), quietest_from=str(starts[starts >= TRIAL][c28[starts >= TRIAL].argmin()].date()))

# J. longest clear run
g = b.t.diff().dt.total_seconds().div(86400); top = g.sort_values(ascending=False).head(4)
put("J longest clear runs (days)", **{str(b.t[i - 1].date()): round(g[i], 1) for i in top.index})

# K. does more logging go with more vomit logs
day = pd.date_range(TRIAL, END - pd.Timedelta(days=1), freq="D")
fd = np.array([n(m, q, q + pd.Timedelta(days=1)) for q in day]); vd = np.array([n(b, q, q + pd.Timedelta(days=1)) for q in day])
for name, mask in (("whole", day >= TRIAL), ("new weeks", day >= NEW)):
    r = stats.spearmanr(fd[mask], vd[mask]); put(f"K feeds logged v bouts, {name}", rho=round(r.statistic, 2), p=round(r.pvalue, 2), feeds_per_day=round(fd[mask].mean(), 1))

# L. cough or sneeze in the 15 minutes before a bout
cs = o[o.type.isin(["cough", "sneeze"])]
hits = [(str(t), int(((cs.t <= t) & (cs.t > t - pd.Timedelta(minutes=15))).sum())) for t in b.t]; hits = [h for h in hits if h[1]]
put("L cough or sneeze just before", since_july=f"{len(hits)} of {n(b, T('2026-07-01'), END)} bouts", when=[h[0] for h in hits])

# M. airway days a week, on and off the steroid
air = cs.assign(d=cs.t.dt.normalize()).drop_duplicates("d")
for lab, kinds in (("cough", ["cough"]), ("sneeze", ["sneeze"]), ("either", ["cough", "sneeze"])):
    q = cs[cs.type.isin(kinds)].assign(d=lambda s: s.t.dt.normalize()).drop_duplicates("d")
    put(f"M {lab} days a week", before=round(7 * n(q, T("2026-07-01"), C1[0]) / days(T("2026-07-01"), C1[0]), 2), steroid1=round(7 * n(q, *C1) / days(*C1), 2), between=round(7 * n(q, C1[1], C2[0]) / days(C1[1], C2[0]), 2), steroid2=round(7 * n(q, *C2) / days(*C2), 2), after=round(7 * n(q, C2[1], END) / days(C2[1], END), 2))

# N. afternoon kibble, kibble beside wet
dry = m[(m.format == "dry_kibble") & (m.t >= TRIAL)].copy()
B = b[b.soon & (b.lf == "dry_kibble") & (b.t >= TRIAL)]
hit = {m[(m.t <= t)].index[-1] for t in B.t}
dry["hit"] = dry.index.isin(hit); dry["aft"] = dry.t.dt.hour.between(12, 17)
wet = m[(m.format == "wet_canned")]
dry["beside"] = [bool(((wet.t - t).abs() <= pd.Timedelta(minutes=15)).any()) for t in dry.t]
for name, q in (("to 11-11", dry[dry.t < R3]), ("new weeks", dry[dry.t >= NEW]), ("whole", dry)):
    a1, a0 = q[q.aft], q[~q.aft]; w1, w0 = q[q.beside], q[~q.beside]
    put(f"N afternoon kibble, {name}", afternoon=f"{int(a1.hit.sum())} of {len(a1)}", other=f"{int(a0.hit.sum())} of {len(a0)}", p=round(stats.fisher_exact([[a1.hit.sum(), (~a1.hit).sum()], [a0.hit.sum(), (~a0.hit).sum()]])[1], 3))
    put(f"N kibble beside wet, {name}", beside=f"{int(w1.hit.sum())} of {len(w1)}", alone=f"{int(w0.hit.sum())} of {len(w0)}", p=round(stats.fisher_exact([[w1.hit.sum(), (~w1.hit).sum()], [w0.hit.sum(), (~w0.hit).sum()]])[1], 3))

# older claims
early = lambda df: int(df.t.dt.hour.between(3, 6).sum())
s = b[b.how == "seen"]
put("June: 3 to 7 am cluster, seen only", to_06_25=f"{early(s[s.t < '2026-06-26'])} of {n(s, T('2026-05-14'), T('2026-06-26'))}", trial_to_11_11=f"{early(s[(s.t >= TRIAL) & (s.t < R3)])} of {n(s, TRIAL, R3)}", new_weeks=f"{early(s[s.t >= NEW])} of {n(s, NEW, END)}")
put("August: seen and within 10 minutes of a feed", since_07_09_to_08_13=f"{int((s[(s.t>='2026-07-09')&(s.t<'2026-08-14')].gap<=10).sum())} of {n(s, T('2026-07-09'), T('2026-08-14'))}", trial_to_10_17=f"{int((s[(s.t>=TRIAL)&(s.t<'2026-10-18')].gap<=10).sum())} of {n(s, TRIAL, T('2026-10-18'))}", since_10_18=f"{int((s[s.t>='2026-10-18'].gap<=10).sum())} of {n(s, T('2026-10-18'), END)}")
bile = b[b.photo_bile == "yes"]
put("August and September: bile", before_trial=f"{n(bile, T('2026-05-14'), TRIAL)} of {int(((b.t < TRIAL) & b.photo_bile.notna()).sum())}", trial_to_09_25=f"{n(bile, TRIAL, T('2026-09-26'))} of {int(((b.t >= TRIAL) & (b.t < '2026-09-26') & b.photo_bile.notna()).sum())}", since=f"{n(bile, T('2026-09-26'), END)} of {int(((b.t >= '2026-09-26') & b.photo_bile.notna()).sum())}", seen_bile_six_hours_after_food=int(((b.gap >= 360) & (b.photo_bile == 'yes') & (b.how == 'seen') & (b.t >= TRIAL)).sum()))
put("October 28: most bouts in 60 hours", before_10_26=max(int(((b.t >= t) & (b.t < t + pd.Timedelta(hours=60))).sum()) for t in b.t if t < T("2026-10-25")), the_bout=int(((b.t >= "2026-10-26") & (b.t < "2026-10-29")).sum()), since=max(int(((b.t >= t) & (b.t < t + pd.Timedelta(hours=60))).sum()) for t in b.t if t >= T("2026-10-29")))
r = m[m.t >= "2026-08-17"]; put("Ratings", since_08_17=f"{int(r.rating.notna().sum())} of {len(r)}", new_weeks=f"{int(m[m.t >= NEW].rating.notna().sum())} of {n(m, NEW, END)}")
wetdose = x[(x.how == "in_food")]; put("Doses in food left partly eaten or refused", to_11_11=f"{int(wetdose[wetdose.t < R3].went.isin(['partial', 'refused']).sum())} of {int((wetdose.t < R3).sum())}", new_weeks=f"{int(wetdose[wetdose.t >= NEW].went.isin(['partial', 'refused']).sum())} of {int((wetdose.t >= NEW).sum())}")
ear = x[x.drug == "Motozol"]; put("Ear drop courses", days=sorted({str(q) for q in ear.t.dt.date})[-1:], ear_words_since=[str(q) for q in o[(o.t >= "2026-11-23") & (o.type == "itch")].t])
json.dump(res, open(out, "w"), indent=1, default=str)
