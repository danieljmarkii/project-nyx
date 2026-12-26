"""Runs every locked prediction on November 12 to December 25, exactly as its reader wrote the test.

  python -I test_predictions.py <folder with the clean tables of the whole record>

The predictions are in predictions_locked_nov11.json, committed before this script existed.
B = the biostatistician, H = the pattern hunter. RIGHT / WRONG follow each one's own "wrong_if" line,
VOID follows its own void line. Nothing here is tuned after the fact.
"""
import sys
import numpy as np, pandas as pd

d = sys.argv[1]
A, Z = pd.Timestamp("2026-11-12"), pd.Timestamp("2026-12-26")
v = pd.read_csv(f"{d}/vomits.csv"); v = v[~v.exact_duplicate_of_previous].copy(); v["t"] = pd.to_datetime(v.time); v = v.sort_values("t")
m = pd.read_csv(f"{d}/meals.csv"); m["t"] = pd.to_datetime(m.time); m = m.sort_values("t").reset_index(drop=True)
o = pd.read_csv(f"{d}/other_events.csv"); o["t"] = pd.to_datetime(o.time)
x = pd.read_csv(f"{d}/doses.csv"); x["t"] = pd.to_datetime(x.time)
days = pd.read_csv(f"{d}/days.csv"); days = days.rename(columns={days.columns[0]: "day"}); days["t"] = pd.to_datetime(days.day)
bouts = v.groupby("bout").first().reset_index().sort_values("t")
inw = lambda f: f[(f.t >= A) & (f.t < Z)]
b, mm, oo, xx, dd, vv = inw(bouts), inw(m), inw(o), inw(x), inw(days), inw(v)
rows = []
def out(i, value, verdict): rows.append((i, value, verdict))
r = lambda ok: "RIGHT" if ok else "WRONG"

out("B1", f"{len(b)} bouts", r(9 <= len(b) <= 21))
known = b[b.how != "found"]
def last(t):
    p = m[m.t <= t]
    if p.empty: return None, np.inf
    q = p[p.t == p.t.max()]
    fmt = "dry_kibble" if (q.format == "dry_kibble").any() else q.iloc[-1].format
    return fmt, (t - p.t.max()).total_seconds() / 60
lf = [last(t) for t in known.t]
dry_hits = sum(1 for f, g in lf if f == "dry_kibble" and g <= 30)
wet_hits = sum(1 for f, g in lf if f == "wet_canned" and g <= 30)
dry_n, wet_n = int((mm.format == "dry_kibble").sum()), int((mm.format == "wet_canned").sum())
void2 = len(known) < 6 or dry_n / 44 < 1
out("B2", f"{dry_hits} of {len(known)} known-time bouts right after dry; {dry_n / 44:.2f} dry rows a day", "VOID" if void2 else r(dry_hits / len(known) >= .45))
wr, dr = wet_hits / max(wet_n, 1), dry_hits / max(dry_n, 1)
out("B3", f"wet {wet_hits} of {wet_n}, dry {dry_hits} of {dry_n}", "VOID" if wet_n < 40 else r(wr <= .02 and wr < dr))
out("B4", f"{100 * dr:.1f}% of {dry_n} dry feeds", "VOID" if dry_n < 44 else r(.037 < dr <= .11))
h = (dd.bouts > 0).values; prev, nxt = h[:-1], h[1:]
a_, b_ = nxt[prev].mean() if prev.any() else np.nan, nxt[~prev].mean()
out("B5", f"after a vomiting day {a_:.2f}, after a clear day {b_:.2f}", "VOID" if b_ == 0 or h.sum() < 6 else r(a_ / b_ <= 1.7))
c = int((oo.type == "cough").sum()); out("B6", f"{c} coughs", r(3 <= c <= 16))
p = xx[xx.drug == "Prednisolone"]; pdays = sorted(p.t.dt.normalize().unique())
on0, on1 = pdays[0], pdays[-1] + pd.Timedelta(days=2)
alld = pd.date_range(A, Z - pd.Timedelta(days=1)); on = (alld >= on0) & (alld <= on1)
cough_day = oo[oo.type == "cough"].t.dt.normalize().value_counts().reindex(alld).fillna(0).values
ron, roff = cough_day[on].mean(), cough_day[~on].mean()
out("B7", f"{len(pdays)} steroid days; coughs a day {ron:.2f} on, {roff:.2f} off", "VOID" if len(pdays) < 5 or (~on).sum() < 7 or c == 0 else r(ron < roff))
f7 = b[(b.t >= on0) & (b.t < on0 + pd.Timedelta(days=7))]
out("B8", f"{len(f7)} bouts in the first 7 days of the course", "VOID" if len(pdays) < 5 else r(len(f7) > 0))
ph = vv[vv.photo_bile.isin(["yes", "no"])]
pb = ph.groupby("bout").photo_bile.apply(lambda s: (s == "yes").any())
out("B9", f"{int(pb.sum())} of {len(pb)} readable bouts show bile", "VOID" if len(pb) < 5 else r(pb.mean() <= .25))
fnd = int((b.how == "found").sum()); out("B10", f"{fnd} of {len(b)} found later", "VOID" if len(b) < 6 else r(fnd / len(b) <= .25))
run = best = 0
for z in dd.bouts.values: run = run + 1 if z == 0 else 0; best = max(best, run)
out("B11", f"longest clear run {best} days", r(7 <= best <= 14))
ce, sn = dd.cet > 0, dd.sneeze > 0
ra, rb = sn[ce].mean(), sn[~ce].mean()
out("B12", f"sneeze on {100 * ra:.0f}% of {int(ce.sum())} cetirizine days, {100 * rb:.0f}% of the rest", "VOID" if ce.sum() < 4 or ce.sum() > 35 or sn.sum() < 3 else r(rb == 0 or ra / rb > 1.3))

seen = bouts[bouts.how != "found"].t.values
hit = lambda t: bool(((seen >= np.datetime64(t)) & (seen <= np.datetime64(t + pd.Timedelta(minutes=15)))).any())
mm = mm.copy(); mm["hit"] = [hit(t) for t in mm.t]
isdry = mm.format == "dry_kibble"
ha, hb, na, nb = int(mm.hit[isdry].sum()), int(mm.hit[~isdry].sum()), int(isdry.sum()), int((~isdry).sum())
ratio = (ha / na) / (max(hb, .5) / nb)
out("H1", f"dry {ha} of {na}, other {hb} of {nb}, ratio {ratio:.1f}", r(ratio >= 4 and ha > 0))
ev = mm.t.dt.hour >= 18
e_, n_ = mm.hit[isdry & ev], mm.hit[isdry & ~ev]
out("H2", f"evening {int(e_.sum())} of {len(e_)}, other hours {int(n_.sum())} of {len(n_)}", r(e_.mean() < .04 and e_.mean() < n_.mean()))
out("H3", f"{ha} of {na} = {100 * ha / na:.1f}%", r(ha / na >= .05))
out("H4", f"{len(b)} bouts", r(9 <= len(b) <= 22))
pts = [A, *b.t, Z]; gap = max((q - p_).total_seconds() / 86400 for p_, q in zip(pts, pts[1:]))
out("H5", f"longest gap {gap:.1f} days", r(gap >= 7))
out("H6", f"{int((ph.photo_bile == 'yes').sum())} of {len(ph)} readable photos show bile", "VOID" if len(ph) < 5 else r((ph.photo_bile == "yes").mean() <= .2))
cs = oo[oo.type.isin(["cough", "sneeze"])]; cut = pd.Timestamp("2026-11-26")
r1, r2 = (cs.t < cut).sum() / 14, (cs.t >= cut).sum() / 30
out("H7", f"{(cs.t < cut).sum()} in 14 days ({r1:.2f} a day), {(cs.t >= cut).sum()} in 30 ({r2:.2f} a day)", r(r1 > r2))
allcs = o[o.type.isin(["cough", "sneeze"])]
near = sum(1 for t in b.t if ((allcs.t <= t) & (allcs.t >= t - pd.Timedelta(minutes=60))).any())
out("H8", f"{near} of {len(b)} bouts", r(near > 0))
late = [t for t in known.t if last(t)[1] > 20 and t < pd.Timestamp("2026-12-23")]
fol = sum(1 for t in late if ((bouts.t > t) & (bouts.t <= t + pd.Timedelta(hours=72))).any())
out("H9", f"{fol} of {len(late)} late bouts followed within 72 hours", "VOID" if len(late) < 3 else r(fol / len(late) >= .6))
tr = m[m.food.fillna("").str.contains("RAYNE", case=False)]; ntr = len(inw(tr))
has = lambda t: ((tr.t <= t) & (tr.t >= t - pd.Timedelta(hours=24))).any()
share = np.mean([has(t) for t in b.t]); base = np.mean([has(t) for t in pd.date_range(A, Z, freq="10min", inclusive="left")])
out("H10", f"{ntr} treats; {100 * share:.0f}% of bouts against {100 * base:.0f}% of the time", "VOID" if ntr < 8 else r(share - base >= .15))
S = None
for t in sorted(p.t.dt.normalize().unique()):
    if ((p.t >= t) & (p.t < t + pd.Timedelta(days=14))).sum() >= 7: S = t; break
if S is None: out("H11", "no such course", "VOID")
else:
    e0, e1 = S + pd.Timedelta(days=5), min(S + pd.Timedelta(days=21), Z)
    on_ = ((bouts.t >= e0) & (bouts.t < e1)).sum() / ((e1 - e0).days); off_ = ((bouts.t >= S - pd.Timedelta(days=17)) & (bouts.t < S)).sum() / 17
    out("H11", f"{on_:.3f} bouts a day from day 5 against {off_:.3f} before, ratio {on_ / off_:.2f}", r(on_ / off_ <= .8))

w = max(len(a[1]) for a in rows)
for i, val, ver in rows: print(f"{i:4} {ver:6} {val}")
t = pd.Series([z for *_, z in rows]).value_counts().to_dict(); print(t, "of", len(rows))
