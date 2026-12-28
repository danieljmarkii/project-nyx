import json, sys
import pandas as pd, numpy as np
sp=sys.argv[1]
q1=json.load(open(f"{sp}/data/q1.json")); q2=json.load(open(f"{sp}/data/q2.json"))
C="America/Chicago"
def ts(s): return pd.to_datetime(s,utc=True,format="ISO8601").dt.tz_convert(C)
ev=pd.DataFrame(q1["events_not_meals"])
for c in ["occurred_at","created_at","deleted_at","updated_at","occurred_at_latest","occurred_at_earliest"]: ev[c]=ts(ev[c])
me=pd.DataFrame(q2["meals"],columns=q2["meal_cols"])
for c in ["occurred_at","created_at","deleted_at","earliest","latest"]: me[c]=ts(me[c])
foods={f["id"]:f for f in q2["foods"]}
me["ftype"]=me.food_item_id.map(lambda i:(foods.get(i) or {}).get("food_type"))
me["fmt"]=me.food_item_id.map(lambda i:(foods.get(i) or {}).get("format"))
me["prot"]=me.food_item_id.map(lambda i:(foods.get(i) or {}).get("primary_protein"))
me["name"]=me.food_item_id.map(lambda i:((foods.get(i) or {}).get("brand") or "?")+" "+((foods.get(i) or {}).get("product_name") or "?"))
live=me[me.deleted_at.isna()].copy()
live["mo"]=live.occurred_at.dt.strftime("%Y-%m")
live["lag"]=(live.created_at-live.occurred_at).dt.total_seconds()/60
print("MEALS live by month, type"); print(pd.crosstab(live.mo,[live.fmt.fillna("none")]).to_string())
print("\nMEALS confidence by month"); print(pd.crosstab(live.mo,live.confidence.fillna("null")).to_string())
print("\nMEALS rating by month"); print(pd.crosstab(live.mo,live.intake_rating.fillna("null")).to_string())
print("\nMEALS quantity by month"); print(pd.crosstab(live.mo,live.quantity.fillna("null")).to_string())
print("\nMEAL log lag minutes quantiles by month"); print(live.groupby("mo").lag.describe(percentiles=[.1,.5,.75,.9]).round(1).to_string())
print("\nlogged_via",live.logged_via.value_counts().to_dict())
print("\nnotes on meals:"); 
for _,r in live[(live.event_notes.notna())|(live.meal_notes.notna())].iterrows(): print("  ",r.occurred_at.strftime("%m-%d %H:%M"),r["name"][:50],"|",r.event_notes,"|",r.meal_notes)
print("\nmeals with no meal row / food:",live.food_item_id.isna().sum()); print(live[live.food_item_id.isna()][["occurred_at","created_at","event_notes"]].to_string())
# 28 day counts
end=pd.Timestamp("2026-12-26",tz=C)
s=live.occurred_at.min().normalize()
print("\nfirst28",((live.occurred_at>=s)&(live.occurred_at<s+pd.Timedelta(days=28))).sum(),"last28",(live.occurred_at>=end-pd.Timedelta(days=28)).sum())
wk=live.groupby(live.occurred_at.dt.strftime("%G-W%V")).agg(n=("event_id","size"),dry=("fmt",lambda x:(x=="dry_kibble").sum()),wet=("fmt",lambda x:(x=="wet_canned").sum()),treat=("ftype",lambda x:(x=="treat").sum()))
print("\nweekly meals"); print(wk.to_string())
