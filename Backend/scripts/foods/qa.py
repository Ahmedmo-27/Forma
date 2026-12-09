import json,sys
sys.stdout.reconfigure(encoding="utf-8")
d=json.load(open(sys.argv[1],encoding='utf-8'))
print('== loose matches (n>1)')
for r in d:
    if r['_n']>1: print(' ',r['fdcId'],r['en'],'=>',r['ar'],f"(n={r['_n']})")
print('== missing nutrients')
for r in d:
    m=[k for k in ('kcal','protein','carbs','fat') if r['per100g'][k] is None]
    if m: print(' ',r['fdcId'],r['en'],m)
print('== energy mismatch >20% (and >25 kcal)')
for r in d:
    p=r['per100g']
    if None in (p['kcal'],p['protein'],p['carbs'],p['fat']): continue
    est=4*p['protein']+4*p['carbs']+9*p['fat']
    if abs(est-p['kcal'])>max(25,0.2*p['kcal']): print(' ',r['fdcId'],r['en'],p['kcal'],'est',round(est))
