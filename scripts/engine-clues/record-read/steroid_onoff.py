"""On and off prednisolone: does vomiting (and cough, sneeze) go quiet on it? Circular shift test keeps the clumping in the diary."""
import sys, pandas as pd, numpy as np
d=sys.argv[1]
D=pd.read_csv(f"{d}/days.csv",index_col=0,parse_dates=True)["2026-07-26":"2026-12-25"]
on=pd.Series(False,index=D.index); on["2026-09-21":"2026-10-10"]=True; on["2026-11-14":"2026-12-05"]=True
def shift(y,o,wash):
    o=o.values.copy(); 
    if wash:
        starts=[i for i in range(len(o)) if o[i] and (i==0 or not o[i-1])]
        w=np.zeros(len(o),bool)
        for s in starts: w[s:s+wash]=True
    else: w=np.zeros(len(o),bool)
    def rr(k):
        oo=np.roll(o,k); ww=np.roll(w,k); a=oo&~ww; b=~oo
        return (y[a].sum()/a.sum())/(y[b].sum()/b.sum())
    obs=rr(0); al=np.array([rr(k) for k in range(len(o))]); a=o&~w; b=~o
    return y[a].sum(),a.sum(),y[b].sum(),b.sum(),obs,(al<=obs+1e-12).mean()
for col in ("vomits","bouts","cough","sneeze"):
    for wash in (0,3,5):
        r=shift(D[col].values.astype(float),on,wash)
        print(f"{col:7s} skip first {wash}d: on {int(r[0])} in {r[1]}d ({7*r[0]/r[1]:.2f}/wk)  off {int(r[2])} in {r[3]}d ({7*r[2]/r[3]:.2f}/wk)  ratio {r[4]:.2f}  shift p={r[5]:.3f}")
# leave out the chicken days and the 3 days after, and five days logged differently
ex=pd.Series(False,index=D.index); ex["2026-10-18":"2026-10-31"]=True; ex["2026-11-24":"2026-11-28"]=True
for col in ("vomits","bouts"):
    a=on&~ex; b=~on&~ex
    print(col,"without the chicken window and five days logged differently: on",D[col][a].sum(),a.sum(),"off",D[col][b].sum(),b.sum(),"ratio %.2f"%((D[col][a].sum()/a.sum())/(D[col][b].sum()/b.sum())))
# days since each course ended to each vomit; first 14 days after
v=D.vomits
for s,e in (("2026-10-11","2026-10-17"),("2026-10-11","2026-10-24"),("2026-12-06","2026-12-19"),("2026-12-06","2026-12-25")): print("after course",s,e,int(v[s:e].sum()),"in",len(v[s:e]))
# feeds logged per day on and off, as an attention check
print("feeds/day on",D.feeds[on].mean().round(2),"off",D.feeds[~on].mean().round(2)," dry/day on",D.dry[on].mean().round(2),"off",D.dry[~on].mean().round(2))
print(D.groupby([D.index.to_period("M")])[["vomits","cough","sneeze","feeds","dry","wet"]].sum())
