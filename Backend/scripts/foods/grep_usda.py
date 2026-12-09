import json,sys,re
sys.stdout.reconfigure(encoding="utf-8")
recs=json.load(open(sys.argv[1],encoding='utf-8'))
for pat in sys.argv[2:]:
    rx=re.compile(pat,re.I); hits=[r for r in recs if rx.search(r['en'])]
    hits.sort(key=lambda r:(r['ds']!='foundation',len(r['en'])))
    print(f'## {pat} ({len(hits)})')
    for r in hits[:12]: print(' ',r['ds'][:3],r['fdcId'],r['en'],'|',r['per100g']['kcal'])
