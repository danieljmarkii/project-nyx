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
# --- timezone: created_at hour histogram per month (all rows)
allc=pd.concat([ev[["created_at"]],me[["created_at"]]])
allc["m"]=allc.created_at.dt.strftime("%m"); allc["h"]=allc.created_at.dt.hour
print("CREATED hour (Chicago) by month")
print(pd.crosstab(allc.h,allc.m).to_string())
# quiet window per week: first and last create of the day
allc["d"]=allc.created_at.dt.strftime("%Y-%m-%d")
allc["wk"]=allc.created_at.dt.strftime("%G-W%V")
mor=allc[allc.h.between(4,11)].groupby("d").created_at.min()
mor=pd.DataFrame({"t":mor,"wk":[x.strftime("%G-W%V") for x in mor]})
mor["mins"]=mor.t.dt.hour*60+mor.t.dt.minute
print("\nMedian first morning log (Chicago) by week")
g=mor.groupby("wk").mins.agg(["median","min","count"])
g["median"]=g["median"].map(lambda m:f"{int(m//60):02d}:{int(m%60):02d}"); g["min"]=g["min"].map(lambda m:f"{int(m//60):02d}:{int(m%60):02d}")
print(g.to_string())
