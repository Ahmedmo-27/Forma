import json,re,sys
sys.stdout.reconfigure(encoding='utf-8')
S=sys.argv[1]; sys.path.insert(0,sys.argv[2] if len(sys.argv)>2 else S+'/curated')
from ingredients import ING
from recipes import RECIPES
recs=json.load(open(S+'/usda_all.json',encoding='utf-8'))
NK=['kcal','protein','carbs','fat','fiber','sugar','satFat','sodiumMg']
ing={}
for k,p in ING.items():
    h=[r for r in recs if re.search(p,r['en'],re.I)]
    h.sort(key=lambda r:(r['ds']!='foundation',len(r['en'])))
    assert h,(k,p); ing[k]=h[0]
done={}
def compute(r):
    tot={n:0.0 for n in NK}; mass=0; lines=[]
    for key,g in r['ings']:
        if key.startswith('@'):
            sub=done[key[1:]]; per=sub['per100g']; src={'recipe':key[1:]}
        else:
            i=ing[key]; per=i['per100g']; src={'fdcId':i['fdcId'],'usda':i['en']}
        for n in NK: tot[n]+= (per[n] or 0)*g/100
        mass+=g; lines.append(dict(src,key=key,grams=g))
    final=r['final'] or mass
    per100={n:round(tot[n]*100/final,1 if n!='sodiumMg' else 0) for n in NK}
    return dict(key=r['key'],ar=r['ar'],en=r['en'],aliasesAr=r['aliases'],group=r['group'],per100g=per100,
                recipe=dict(ingredients=lines,rawMass=mass,finalMass=final,note=r['note']),
                servings=[{'labelAr':a,'labelEn':e,'grams':g} for a,e,g in r['servings']])
out=[]
for r in RECIPES:
    assert r['key'] not in done, r['key']
    c=compute(r); done[r['key']]=c; out.append(c)
json.dump(out,open(S+'/egypt_dishes.json','w',encoding='utf-8'),ensure_ascii=False,indent=1)
print(f"{'dish':38} kcal   P    C    F   | est")
for c in out:
    p=c['per100g']; est=4*p['protein']+4*p['carbs']+9*p['fat']
    flag='  <-- check' if abs(est-p['kcal'])>max(15,0.12*p['kcal']) else ''
    print(f"{c['en'][:38]:38} {p['kcal']:5.0f} {p['protein']:4.1f} {p['carbs']:4.1f} {p['fat']:4.1f} | {est:4.0f}{flag}")
print(len(out),'dishes')
