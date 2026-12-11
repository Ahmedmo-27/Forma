import json,glob,sys,re,collections
sys.stdout.reconfigure(encoding='utf-8')
S=sys.argv[1]
prods=[]
for f in sorted(glob.glob(S+'/raw/off/page_*.json')):
    prods+=json.load(open(f,encoding='utf-8')).get('products',[])
AR=re.compile(r'[\u0600-\u06FF]')
def num(n,k):
    v=n.get(k)
    try: return None if v in (None,'') else float(v)
    except: return None
keep=[];rej=collections.Counter();seen=set()
for p in prods:
    code=p.get('code')
    if not code or code in seen: rej['dup']+=1; continue
    seen.add(code)
    n=p.get('nutriments') or {}
    if (p.get('nutrition_data_per') or '100g')!='100g': rej['per_serving_only']+=1; continue
    kcal=num(n,'energy-kcal_100g')
    if kcal is None and num(n,'energy-kj_100g') is not None: kcal=round(num(n,'energy-kj_100g')/4.184,1)
    P,C,F=num(n,'proteins_100g'),num(n,'carbohydrates_100g'),num(n,'fat_100g')
    if None in (kcal,P,C,F): rej['missing_macros']+=1; continue
    if kcal<=0 and P+C+F>0: rej['zero_kcal']+=1; continue
    if any(x<0 or x>100 for x in (P,C,F)) or P+C+F>101 or kcal>950: rej['impossible']+=1; continue
    est=4*P+4*C+9*F
    if abs(est-kcal)>max(20,0.2*kcal): rej['energy_mismatch']+=1; continue
    names=[p.get(k) for k in ('product_name_ar','product_name','product_name_en','generic_name_ar')]
    names=[x.strip() for x in names if x and x.strip()]
    if not names: rej['no_name']+=1; continue
    ar=next((x for x in names if AR.search(x)),None)
    en=next((x for x in names if not AR.search(x)),None)
    sod=num(n,'sodium_100g')
    # Optional values that are physically impossible are label typos: clear them, keep the product.
    fib,sug,sat=num(n,'fiber_100g'),num(n,'sugars_100g'),num(n,'saturated-fat_100g')
    if sod is not None and (sod<0 or sod>40): sod=None
    if fib is not None and (fib<0 or fib>100): fib=None
    if sug is not None and (sug<0 or sug>C+0.5): sug=None
    if sat is not None and (sat<0 or sat>F+0.5): sat=None
    keep.append({'code':code,'ar':ar,'en':en,'brand':(p.get('brands') or '').split(',')[0].strip() or None,
      'categories':[c for c in (p.get('categories_tags') or []) if c.startswith('en:')][:4],
      'per100g':{'kcal':round(kcal,1),'protein':P,'carbs':C,'fat':F,'fiber':fib,
                 'sugar':sug,'satFat':sat,'sodiumMg':None if sod is None else round(sod*1000)},
      'serving':{'label':p.get('serving_size'),'grams':num(p,'serving_quantity')} if p.get('serving_quantity') else None,
      'image':p.get('image_front_url'),'lastModified':p.get('last_modified_t')})
print('products',len(prods),'kept',len(keep),'arabic names',sum(1 for k in keep if k['ar']),dict(rej))
json.dump(keep,open(S+'/off_egypt.json','w',encoding='utf-8'),ensure_ascii=False,indent=0)
for k in keep[:8]: print(' ',k['code'],k['ar'],'|',k['en'],'|',k['brand'],k['per100g']['kcal'])
