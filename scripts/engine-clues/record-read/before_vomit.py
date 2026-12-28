import sys, pandas as pd, numpy as np
d=sys.argv[1]; start=sys.argv[2]
v=pd.read_csv(f"{d}/vomits.csv"); v=v[~v.exact_duplicate_of_previous]; v["t"]=pd.to_datetime(v.time); v["ti"]=pd.to_datetime(v.typed_in)
m=pd.read_csv(f"{d}/meals.csv"); m["t"]=pd.to_datetime(m.time); m["ti"]=pd.to_datetime(m.typed_in)
o=pd.read_csv(f"{d}/other_events.csv"); o["t"]=pd.to_datetime(o.time)
x=pd.read_csv(f"{d}/doses.csv"); x["t"]=pd.to_datetime(x.time)
short=lambda r: {"dry_kibble":"DRY","wet_canned":"wet","jerky":"rayne","treat":"treat","mixed":"mix","freeze_dried":"fd","fresh_cooked":"cooked","human_food":"human"}.get(r.format,str(r.format))
end=sys.argv[3] if len(sys.argv)>3 else "2099"
for _,r in v[(v.t>=start)&(v.t<end)].iterrows():
    p=m[(m.t<=r.t)&(m.t>r.t-pd.Timedelta(hours=14))]
    s=[]
    for _,q in p.iterrows():
        g=(r.t-q.t).total_seconds()/60
        same="*" if abs((q.ti-r.ti).total_seconds())<600 else ""
        s.append(f"{short(q)}{'(chick)' if 'chicken' in str(q.all_proteins) else ''}{same} -{int(g//60)}h{int(g%60):02d}")
    c=o[(o.type.isin(["cough","sneeze"]))&((o.t-r.t).abs()<pd.Timedelta(hours=6))]
    cs=[f"{q.type} {((q.t-r.t).total_seconds()/3600):+.1f}h" for _,q in c.iterrows()]
    n=m[(m.t>r.t)].head(1); nx=f"next {short(n.iloc[0])} +{(n.iloc[0].t-r.t).total_seconds()/3600:.1f}h" if len(n) else ""
    pp=x[(x.t<=r.t)&(x.t>r.t-pd.Timedelta(hours=14))]; ps=[f"{q.drug[:4]}({q.went[:4]}) -{(r.t-q.t).total_seconds()/3600:.1f}h" for _,q in pp.iterrows()]
    print(r.time,r.t.strftime("%a"),r.how,"|",r.photo_contents if isinstance(r.photo_contents,str) else "no photo","|",", ".join(s) or "none logged 14h","|",nx,"|",", ".join(cs),"|",", ".join(ps),"|",r.note if isinstance(r.note,str) else "")
