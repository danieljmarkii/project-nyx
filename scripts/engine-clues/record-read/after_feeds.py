"""Risk of a vomit soon after a feed, by food format, since the bowl was lifted. Robust to how the log was typed."""
import sys, pandas as pd, numpy as np
from scipy import stats
d=sys.argv[1]; start=pd.Timestamp("2026-07-26"); end=pd.Timestamp(sys.argv[2]) if len(sys.argv)>2 else pd.Timestamp("2099-01-01")
v=pd.read_csv(f"{d}/vomits.csv"); v=v[~v.exact_duplicate_of_previous].copy(); v["t"]=pd.to_datetime(v.time); v["ti"]=pd.to_datetime(v.typed_in)
m=pd.read_csv(f"{d}/meals.csv"); m["t"]=pd.to_datetime(m.time); m["ti"]=pd.to_datetime(m.typed_in)
m=m[(m.t>=start)&(m.t<end)].copy(); v=v[(v.t>=start)&(v.t<end)].copy()
grp={"dry_kibble":"dry","wet_canned":"wet","mixed":"wet","jerky":"treat","treat":"treat","freeze_dried":"treat","fresh_cooked":"wet"}
m["g"]=m.format.map(grp).fillna("unknown")
# feeding SITTINGS: feeds within 20 min are one sitting; a sitting is dry if any dry in it
m=m.sort_values("t"); m["sit"]=(m.t.diff().dt.total_seconds().div(60).fillna(999)>20).cumsum()
S=m.groupby("sit").agg(t0=("t","min"),t1=("t","max"),dry=("g",lambda x:(x=="dry").any()),wet=("g",lambda x:(x=="wet").any()),treat=("g",lambda x:(x=="treat").any()),n=("t","size"),chicken=("all_proteins",lambda x:x.fillna("").str.contains("chicken").any())).reset_index()
S["kind"]=np.where(S.dry&S.wet,"dry+wet",np.where(S.dry,"dry",np.where(S.wet,"wet only",np.where(S.treat,"treat only","unknown"))))
seen=v[v.how.isin(["seen","estimated"])]
def follow(W):
    out=[]
    for _,s in S.iterrows():
        nxt=S.t0[S.t0>s.t0].min(); lim=min(s.t1+pd.Timedelta(minutes=W),nxt if pd.notna(nxt) else pd.Timestamp("2099-01-01"))
        h=seen[(seen.t>=s.t0)&(seen.t<=s.t1+pd.Timedelta(minutes=W))&(seen.t<(nxt if pd.notna(nxt) else pd.Timestamp("2099-01-01")))]
        out.append(len(h)>0)
    return np.array(out)
for W in (10,30,60,120):
    S["hit"]=follow(W); t=S.groupby("kind").hit.agg(["sum","size"]); t["pct"]=(100*t["sum"]/t["size"]).round(1)
    a=S[S.dry]; b=S[~S.dry&S.wet]
    p=stats.fisher_exact([[a.hit.sum(),(~a.hit).sum()],[b.hit.sum(),(~b.hit).sum()]])
    print(f"window {W} min:",t.to_dict("index")," any-dry vs wet-only: %d/%d vs %d/%d OR=%.1f p=%.4f"%(a.hit.sum(),len(a),b.hit.sum(),len(b),p.statistic,p.pvalue))
print("seen vomits",len(seen),"of",len(v))
# gap since last feed of any kind, for each seen vomit
last=[(r.t-m.t[m.t<=r.t].max()).total_seconds()/60 for _,r in seen.iterrows()]
print("minutes since last logged feed, seen vomits:",sorted(int(x) for x in last))
