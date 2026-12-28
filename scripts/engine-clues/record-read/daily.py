"""Day table from clean tables. usage: daily.py <cleandir>"""
import sys, pandas as pd, numpy as np
d=sys.argv[1]
v=pd.read_csv(f"{d}/vomits.csv"); v=v[~v.exact_duplicate_of_previous]; v["t"]=pd.to_datetime(v.time)
o=pd.read_csv(f"{d}/other_events.csv"); o["t"]=pd.to_datetime(o.time)
x=pd.read_csv(f"{d}/doses.csv"); x["t"]=pd.to_datetime(x.time)
m=pd.read_csv(f"{d}/meals.csv"); m["t"]=pd.to_datetime(m.time)
last=max(v.t.max(),m.t.max(),o.t.max()).normalize()
days=pd.date_range("2026-05-14",last,freq="D")
D=pd.DataFrame(index=days)
def cnt(df): return df.groupby(df.t.dt.normalize()).size().reindex(days).fillna(0).astype(int)
D["vomits"]=cnt(v); fb=v.sort_values("t").drop_duplicates("bout"); D["bouts"]=cnt(fb)
D["found"]=cnt(v[v.how=="found"])
for k in ["cough","sneeze","itch","check_in"]: D[k]=cnt(o[o.type==k])
for k,n in [("Prednisolone","pred"),("Motozol","ear"),("Cetirizine HCl","cet"),("Azithromycin","azi")]:
    D[n]=cnt(x[(x.drug==k)&(x.went!="refused")])
D["dry"]=cnt(m[m.format=="dry_kibble"]); D["wet"]=cnt(m[m.format.isin(["wet_canned","mixed","fresh_cooked"])]); D["treat"]=cnt(m[m.kind=="treat"])
D["chicken"]=cnt(m[m.all_proteins.fillna("").str.contains("chicken")]); D["rabbit"]=cnt(m[m.main_protein=="rabbit"])
D["feeds"]=cnt(m)
D["logs"]=D.feeds+D.vomits+D.cough+D.sneeze+D.itch+D.check_in+D.pred+D.ear+D.cet+D.azi
D.to_csv(f"{d}/days.csv")
if __name__=="__main__":
    P=[("A before trial (chicken, open bowl)","2026-05-17","2026-07-25"),("B rabbit, no steroid","2026-07-26","2026-09-20"),("C rabbit + pred 1","2026-09-21","2026-10-10"),("D rabbit, pred just ended","2026-10-11","2026-10-17"),("E chicken added","2026-10-18","2026-10-27"),("F rabbit again, no steroid","2026-10-28","2026-11-13"),("G rabbit + pred 2 (+azithro)","2026-11-14","2026-12-05"),("H rabbit, pred 2 ended","2026-12-06","2026-12-25")]
    rows=[]
    for n,a,b in P:
        s=D[a:b]; 
        if not len(s): continue
        w=len(s)/7
        rows.append([n,len(s),s.vomits.sum(),s.bouts.sum(),round(s.vomits.sum()/w,2),round(s.bouts.sum()/w,2),s.found.sum(),s.cough.sum(),round(s.cough.sum()/w,2),s.sneeze.sum(),round(s.sneeze.sum()/w,2),round(s.feeds.sum()/w,1),round(s.dry.sum()/w,1),round(s.wet.sum()/w,1),round(s.treat.sum()/w,1),s.chicken.sum()])
    print(pd.DataFrame(rows,columns=["period","days","vomits","bouts","vom/wk","bouts/wk","found","cough","cough/wk","sneeze","sneeze/wk","feeds/wk","dry/wk","wet/wk","treats/wk","chicken feeds"]).to_string(index=False))
