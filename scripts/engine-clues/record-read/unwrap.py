import json, re, sys
sp = sys.argv[1]
for n in ("q1","q2","q3","q4"):
    outer = json.load(open(f"{sp}/raw/{n}.txt"))
    txt = outer["result"]
    m = re.search(r"<untrusted-data-[0-9a-f-]+>\n(\[.*\])\n</untrusted-data-", txt, re.S)
    rows = json.loads(m.group(1))
    d = rows[0]["dump"]
    json.dump(d, open(f"{sp}/data/{n}.json","w"))
    print("==", n, "subjects", d["subjects"], {k:(len(v) if isinstance(v,(list,dict)) else v) for k,v in d.items()})
