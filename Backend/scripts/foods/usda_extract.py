import json, sys, re, collections
raw, out = sys.argv[1], sys.argv[2]
import glob, os
def pick(n, *ids):
    for i in ids:
        if i in n and n[i] is not None: return n[i]
    return None
recs=[]
for f in sorted(glob.glob(os.path.join(raw,'*.json'))):
    d=json.load(open(f,encoding='utf-8')); key=list(d.keys())[0]
    src='foundation' if 'Foundation' in key else 'sr_legacy'
    for x in d[key]:
        n={}
        for fn in x.get('foodNutrients',[]):
            nid=fn['nutrient']['id']; a=fn.get('amount')
            if a is not None and nid not in n: n[nid]=a
        kcal=pick(n,1008,2048,2047)
        if kcal is None and 1062 in n: kcal=round(n[1062]/4.184,1)
        rec={'fdcId':x['fdcId'],'ds':src,'en':x['description'].replace(" (Includes foods for USDA's Food Distribution Program)",''),'cat':(x.get('foodCategory') or {}).get('description'),
             'per100g':{'kcal':kcal,'protein':pick(n,1003),'carbs':pick(n,1005,1050),'fat':pick(n,1004,1085),
                        'fiber':pick(n,1079),'sugar':pick(n,2000,1063),'satFat':pick(n,1258),'sodiumMg':pick(n,1093)},
             'servings':[]}
        for p in x.get('foodPortions',[]):
            g=p.get('gramWeight'); 
            if not g: continue
            unit=(p.get('measureUnit') or {}).get('name') or ''
            amt=p.get('amount') or p.get('value') or 1
            mod=(p.get('modifier') or '').strip()
            if unit in ('undetermined','RACC'): unit=''
            label=' '.join(s for s in [('%g'%amt), unit, mod] if s).strip()
            if unit=='' and mod=='' : continue
            rec['servings'].append({'label':label,'grams':round(g,1)})
        recs.append(rec)
json.dump(recs,open(out,'w',encoding='utf-8'),ensure_ascii=False)
c=collections.Counter((r['ds'],r['cat']) for r in recs)
for k,v in sorted(c.items(), key=lambda t:(t[0][0],-t[1])): print(v,k)
print('total',len(recs),'missing kcal',sum(r['per100g']['kcal'] is None for r in recs))
