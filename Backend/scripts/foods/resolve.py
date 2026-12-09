import json,sys,re,glob,os
sys.stdout.reconfigure(encoding="utf-8")
recs=json.load(open(sys.argv[1],encoding='utf-8'))
files=sys.argv[2:]
out=[];miss=[];seen={}
for f in files:
    for ln,line in enumerate(open(f,encoding='utf-8'),1):
        line=line.rstrip('\n')
        if not line.strip() or line.startswith('#'): continue
        parts=line.split('\t')
        if len(parts)<4: miss.append((f,ln,'BADLINE',line)); continue
        pat,ar,al,grp=parts[:4]
        rx=re.compile(pat,re.I)
        hits=[r for r in recs if rx.search(r['en'])]
        hits.sort(key=lambda r:(r['per100g']['kcal'] is None, r['ds']!='foundation',len(r['en'])))
        if not hits: miss.append((os.path.basename(f),ln,pat,ar)); continue
        h=hits[0]
        if h['fdcId'] in seen: miss.append((os.path.basename(f),ln,'DUP of '+seen[h['fdcId']],ar)); continue
        seen[h['fdcId']]=ar
        out.append(dict(h,ar=ar,aliasesAr=[a for a in al.split('|') if a],group=grp,_n=len(hits)))
print('resolved',len(out),'missing',len(miss))
for m in miss: print('MISS',*m,sep=' | ')
if '--show' in os.environ.get('SHOW',''):
    for o in out: print(o['fdcId'],o['ds'][:3],o['en'],'=>',o['ar'],o['per100g']['kcal'])
json.dump(out,open(os.path.join(os.path.dirname(sys.argv[1]),'usda_selected.json'),'w',encoding='utf-8'),ensure_ascii=False,indent=0)
