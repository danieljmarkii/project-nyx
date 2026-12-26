"""Is 'vomit right after dry kibble' only recall? Split feeds by whether they were typed BEFORE the vomit was typed."""
import sys, pandas as pd, numpy as np
d=sys.argv[1]
v=pd.read_csv(f"{d}/vomits.csv"); v=v[~v.exact_duplicate_of_previous].copy(); v["t"]=pd.to_datetime(v.time); v["ti"]=pd.to_datetime(v.typed_in)
m=pd.read_csv(f"{d}/meals.csv"); m["t"]=pd.to_datetime(m.time); m["ti"]=pd.to_datetime(m.typed_in)
v=v[(v.t>="2026-07-26")&v.how.isin(["seen","estimated"])]
m=m[m.t>="2026-07-26"]
rows=[]
for _,r in v.iterrows():
    p=m[m.t<=r.t]
    q=p.iloc[-1]; gap=(r.t-q.t).total_seconds()/60
    # the last feed that was typed at least 2 min before the vomit was typed
    pi=p[p.ti<r.ti-pd.Timedelta(minutes=2)]; qi=pi.iloc[-1]; gi=(r.t-qi.t).total_seconds()/60
    rows.append(dict(vomit=r.time,last=q.format,gap=round(gap),feed_typed_minus_vomit_typed=round((q.ti-r.ti).total_seconds()/60,1),last_independent=qi.format,gap_ind=round(gi)))
x=pd.DataFrame(rows); print(x.to_string(index=False))
c=x[x.gap<=20]; print("within 20 min of any feed:",len(c)," of which dry",(c["last"]=="dry_kibble").sum()," feed typed 2+ min before the vomit was:",(c.feed_typed_minus_vomit_typed<-2).sum())
