"""Two kinds of vomit since the bowl was lifted: soon after a feed, or hours after. By period."""
import sys, pandas as pd, numpy as np
from scipy import stats
d=sys.argv[1]
v=pd.read_csv(f"{d}/vomits.csv"); v=v[~v.exact_duplicate_of_previous].copy(); v["t"]=pd.to_datetime(v.time); v["ti"]=pd.to_datetime(v.typed_in)
v["lo"]=pd.to_datetime(v.earliest); v["hi"]=pd.to_datetime(v.latest)
m=pd.read_csv(f"{d}/meals.csv"); m["t"]=pd.to_datetime(m.time)
x=pd.read_csv(f"{d}/doses.csv"); x["t"]=pd.to_datetime(x.time)
P=[("B rabbit, no steroid","2026-07-26","2026-09-20"),("C pred 1 + slow feeder","2026-09-21","2026-10-10"),("D just off pred","2026-10-11","2026-10-17"),("E chicken back","2026-10-18","2026-10-27"),("F rabbit, no steroid","2026-10-28","2026-11-13"),("G pred 2 + azithro","2026-11-14","2026-12-05"),("H off pred 2","2026-12-06","2026-12-25")]
rows=[]
for _,r in v[v.t>="2026-07-26"].iterrows():
    p=m[m.t<=r.t]; q=p.iloc[-1]; g=(r.t-q.t).total_seconds()/60
    # hours since last prednisolone that was not refused
    px=x[(x.drug=="Prednisolone")&(x.went!="refused")&(x.t<=r.t)]; ph=(r.t-px.t.max()).total_seconds()/3600/24 if len(px) else np.nan
    per=[n for n,a,b in P if pd.Timestamp(a)<=r.t<pd.Timestamp(b)+pd.Timedelta(days=1)][0]
    kind="found, unknown" if r.how in("found","unknown") else ("soon (<=30m)" if g<=30 else "late")
    rows.append(dict(time=r.time,how=r.how,last=q.format,gap=round(g),kind=kind,period=per,days_since_pred=None if np.isnan(ph) else round(ph,1),contents=r.photo_contents,bile=r.photo_bile,colour=r.photo_colour))
z=pd.DataFrame(rows); print(z.to_string(index=False)); print(pd.crosstab(z.period,z.kind,margins=True).to_string())
# exposure: dry sittings per period
s=m[m.t>="2026-07-26"].copy(); s["per"]=[[n for n,a,b in P if pd.Timestamp(a)<=t<pd.Timestamp(b)+pd.Timedelta(days=1)][0] for t in s.t]
s["dry"]=s.format=="dry_kibble"; s=s.sort_values("t"); s["sit"]=(s.t.diff().dt.total_seconds().div(60).fillna(999)>20).cumsum()
q=s.groupby(["per","sit"]).dry.any().reset_index(); ex=q.groupby("per").dry.agg(["sum","size"]); hit=z[z.kind.str.startswith("soon")&(z["last"]=="dry_kibble")].groupby("period").size()
ex["soon_vomits"]=hit; ex=ex.fillna(0); ex["per100dry"]=(100*ex.soon_vomits/ex["sum"]).round(1); print(ex.to_string())
