"""Builds clean tables from the raw dumps. usage: build_clean.py <sp> <outdir> [cutoff local ISO date inclusive]
With a cutoff, a row survives only if it BOTH happened and was typed in by the end of that day."""
import json, sys, os
import pandas as pd, numpy as np
sp,out=sys.argv[1],sys.argv[2]; cutoff=sys.argv[3] if len(sys.argv)>3 else None
os.makedirs(out,exist_ok=True)
q1=json.load(open(f"{sp}/data/q1.json")); q2=json.load(open(f"{sp}/data/q2.json"))
C="America/Chicago"
def ts(s): return pd.to_datetime(s,utc=True,format="ISO8601").dt.tz_convert(C)
ev=pd.DataFrame(q1["events_not_meals"])
for c in ["occurred_at","created_at","deleted_at","updated_at","occurred_at_latest","occurred_at_earliest"]: ev[c]=ts(ev[c])
me=pd.DataFrame(q2["meals"],columns=q2["meal_cols"])
for c in ["occurred_at","created_at","deleted_at","earliest","latest"]: me[c]=ts(me[c])
ana={a["event_id"]:a for a in q1["event_ai_analysis"]}
att={}
for a in q1["event_attachments"]: att[a["event_id"]]=att.get(a["event_id"],0)+1
end=pd.Timestamp("2026-12-26 00:00",tz=C) if not cutoff else pd.Timestamp(cutoff,tz=C)+pd.Timedelta(days=1)
ev=ev[(ev.occurred_at<end)&(ev.created_at<end)].copy(); me=me[(me.occurred_at<end)&(me.created_at<end)].copy()
# a deletion after the cutoff had not happened yet
ev.loc[ev.deleted_at>=end,"deleted_at"]=pd.NaT; me.loc[me.deleted_at>=end,"deleted_at"]=pd.NaT
txt=lambda x: x.replace("\n"," ") if isinstance(x,str) else ""
fmt=lambda t: "" if pd.isna(t) else t.strftime("%Y-%m-%d %H:%M")
# ---- vomits
v=ev[(ev.event_type=="vomit")&ev.deleted_at.isna()].sort_values("occurred_at").copy()
rows=[]
for _,r in v.iterrows():
    a=ana.get(r.id) or {}
    conf=r.occurred_at_confidence or "unknown"
    seen={"witnessed":"seen","window":"found","estimated":"estimated"}.get(conf,"unknown")
    fail=a.get("status")=="failed"
    rows.append(dict(id=r.id[:8],time=fmt(r.occurred_at),how=seen,earliest=fmt(r.occurred_at_earliest),latest=fmt(r.occurred_at_latest),typed_in=fmt(r.created_at),
      typed_lag_min=round((r.created_at-r.occurred_at).total_seconds()/60,1),note=txt(r.notes),photos=att.get(r.id,0),
      photo_colour=a.get("colour") if not fail else None,photo_contents="+".join(a.get("contents") or []),photo_consistency=a.get("consistency"),photo_bile=a.get("bile_present"),
      photo_blood=a.get("blood_present"),photo_foreign=a.get("foreign_material_present"),photo_desc=(a.get("description") or (a.get("ai_raw_payload") or {}).get("description") or "").replace("\n"," "),photo_foreign_note=a.get("foreign_material_note"),
      owner_edited_read=bool(a.get("edited_at"))))
v=pd.DataFrame(rows)
v["exact_duplicate_of_previous"]=v.time.eq(v.time.shift())
# bouts: vomits within 6 h of the previous one are one bout (duplicates dropped first)
t=pd.to_datetime(v.time); vv=v[~v.exact_duplicate_of_previous].copy(); tt=pd.to_datetime(vv.time)
b=(tt.diff().dt.total_seconds().div(3600).fillna(999)>6).cumsum(); vv["bout"]=b
v["bout"]=vv["bout"]; v["bout"]=v.bout.ffill().astype(int)
v.to_csv(f"{out}/vomits.csv",index=False)
# ---- other symptoms, checks
o=ev[~ev.event_type.isin(["vomit","medication"])&ev.deleted_at.isna()].sort_values("occurred_at")
lk={l["event_id"]:l for l in q1["looks"]}; wc={w["event_id"]:w for w in q1["weight_checks"]}
rows=[]
for _,r in o.iterrows():
    d=""
    if r.id in lk: d=lk[r.id]["outcome"]+(":"+",".join(lk[r.id].get("words") or []) if lk[r.id].get("words") else "")
    if r.id in wc: d=f"{wc[r.id]['weight_kg']} kg ({wc[r.id]['source']}, basis {wc[r.id]['source_basis']})"
    rows.append(dict(id=r.id[:8],time=fmt(r.occurred_at),type=r.event_type,detail=d,note=txt(r.notes),typed_in=fmt(r.created_at)))
pd.DataFrame(rows).to_csv(f"{out}/other_events.csv",index=False)
# ---- doses
items={m["id"]:m["generic_name"] for m in q1["medication_items"]}
adm={a["event_id"]:a for a in q1["medication_administrations"]}
x=ev[(ev.event_type=="medication")&ev.deleted_at.isna()].sort_values("occurred_at"); rows=[]
for _,r in x.iterrows():
    a=adm[r.id]; rows.append(dict(time=fmt(r.occurred_at),drug=items.get(a["medication_item_id"]),went=a["adherence"],how=a["how_given"],in_a_course=bool(a["medication_id"]),dose=a["dose_amount"],note=txt(r.notes),typed_in=fmt(r.created_at)))
pd.DataFrame(rows).to_csv(f"{out}/doses.csv",index=False)
# ---- meals
foods={f["id"]:f for f in q2["foods"]}; comp={}
for c in q2["components"]:
    if not c["deleted_at"]: comp.setdefault(c["event_id"],[]).append(c)
m=me[me.deleted_at.isna()].sort_values("occurred_at"); rows=[]
for _,r in m.iterrows():
    f=foods.get(r.food_item_id) or {}; cs=comp.get(r.event_id) or []
    names=[(foods.get(c["food_item_id"]) or {}).get("product_name") or c["food_label"] for c in cs]
    prots=sorted({p for c in cs for p in ((foods.get(c["food_item_id"]) or {}).get("proteins") or [])} | set(f.get("proteins") or []))
    rows.append(dict(id=r.event_id[:8],time=fmt(r.occurred_at),food=((f.get("brand") or "")+" "+(f.get("product_name") or "")).strip() or ("MIXED: "+" + ".join(names) if names else "unknown"),kind=f.get("food_type") or ("meal" if names else None),format=f.get("format") or ("mixed" if names else None),main_protein=f.get("primary_protein"),all_proteins="+".join(prots),rating=r.intake_rating,note=(txt(r.event_notes)+" "+txt(r.meal_notes)).strip(),typed_in=fmt(r.created_at),typed_lag_min=round((r.created_at-r.occurred_at).total_seconds()/60,1)))
pd.DataFrame(rows).to_csv(f"{out}/meals.csv",index=False)
# ---- deleted rows
dv=ev[ev.deleted_at.notna()].sort_values("occurred_at"); rows=[]
for _,r in dv.iterrows():
    a=ana.get(r.id) or {}
    rows.append(dict(time=fmt(r.occurred_at),type=r.event_type,how=r.occurred_at_confidence,typed_in=fmt(r.created_at),deleted=fmt(r.deleted_at),minutes_alive=round((r.deleted_at-r.created_at).total_seconds()/60,1),note=txt(r.notes),photo_desc=(a.get("description") or "").replace("\n"," ")))
pd.DataFrame(rows).to_csv(f"{out}/deleted_events.csv",index=False)
dm=me[me.deleted_at.notna()].sort_values("occurred_at")
pd.DataFrame([dict(time=fmt(r.occurred_at),food=((foods.get(r.food_item_id) or {}).get("product_name")),typed_in=fmt(r.created_at),deleted=fmt(r.deleted_at)) for _,r in dm.iterrows()]).to_csv(f"{out}/deleted_meals.csv",index=False)
# ---- foods
used=set(me.food_item_id.dropna())|{c["food_item_id"] for c in q2["components"]}
rows=[]
for f in q2["foods"]:
    if f["id"] not in used: continue
    rows.append(dict(food=((f.get("brand") or "")+" "+(f.get("product_name") or "")).strip(),kind=f["food_type"],format=f["format"],main_protein=f["primary_protein"],proteins="+".join(f["proteins"] or []),ingredients=(f["ingredients_notes"] or "").replace("\n"," ")))
pd.DataFrame(rows).to_csv(f"{out}/foods.csv",index=False)
for n in ["vomits","other_events","doses","meals","deleted_events","deleted_meals","foods"]:
    print(n,len(pd.read_csv(f"{out}/{n}.csv")))
