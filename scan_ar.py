import re, os, json, sys
ROOT='src'
exts={'.js','.jsx','.ts','.tsx'}
def strip_comments(s):
    out=[]; i=0; n=len(s); state=None
    while i<n:
        c=s[i]
        if state is None:
            if c=='/' and i+1<n and s[i+1]=='/':
                while i<n and s[i]!='\n': i+=1
                continue
            if c=='/' and i+1<n and s[i+1]=='*':
                i+=2
                while i+1<n and not (s[i]=='*' and s[i+1]=='/'):
                    if s[i]=='\n': out.append('\n')
                    i+=1
                i+=2; continue
            if c in '"\'`':
                state=c; out.append(c); i+=1; continue
            out.append(c); i+=1; continue
        else:
            if c=='\\':
                out.append(c); 
                if i+1<n: out.append(s[i+1])
                i+=2; continue
            if c==state:
                state=None; out.append(c); i+=1; continue
            out.append(c); i+=1; continue
    return ''.join(out)

AR=re.compile(r'[\u0600-\u06FF]')
MARK=re.compile(r'(?<![\u0621-\u064A])(مش|مفيش|دلوقتي|خليك|بتاع|بتاعة|بتوع|حاجة|حاجات|عايز|عاوز|عايزة|لسه|لسة|كده|كدا|عشان|علشان|برضه|برضو|كمان|دا|ده|دي|دول|النهاردة|ايه|ازاي|إزاي|ليه|فين|بقى|بقا|شغال|خلاص|كويس|تمام|بس|هنا|كدة|زي ما|مش ه|ما فيش|هتعمل|هنعمل|بنعمل|بتعمل|بيعمل|بتظهر|بيظهر|بتفتح|بيفتح|بيوصل|بتوصل|بيدور|بنقول|بنسجل|بنبعت|بيتبعت|هيوصل|هتفتح|هيتفتح|هتبقى|هيبقى|بيتم|بتتم|بتشتغل|بيشتغل|بتضاف|بيضاف|بتتضاف|بيتعمل|بتتعمل|بتحصل|بيحصل|بتظهر|بتستخدم|بيستخدم|بتنزل|بينزل|بتتحسب|بيتحسب|بتبدأ|بيبدأ|بتشمل|بيشمل|بتعرض|بيعرض|بتسجل|بيسجل|بتدور|بيدور|بتجيب|بيجيب|بتخلي|بيخلي|بتدخل|بيدخل|بتطلب|بيطلب|بتدفع|بيدفع|بترجع|بيرجع|بتيجي|بيجي|بتاخد|بياخد|بتدي|بيدي|بتقول|بيقو|بتعرف|بيعرف|بتقدر|بيقدر|بتفضل|بيفضل|بتفتكر|بيفتكر|بتشوف|بيشوف|بتسمع|بيسمع|بتلاقي|بيلاقي|بتيجي|بتشتري|بيشتري|بتختار|بيختار|بتكتب|بيكتب|بتقرا|بيقرا|بتنشر|بينشر|بتعدل|بيعدل|بتغير|بيغير|بتضيف|بيضيف|بتشيل|بيشيل|بتفتح|بيفتح|بتقفل|بيقفل|بتوصل|بيوصل|بتنفع|بينفع|بتطلع|بيطلع|بتنزل|بينزل|بتنط|بينط|هيظهر|هتظهر|هيتم|هيبدأ|هيشتغل|هيتعمل|هيتحسب|هيتبعت|هيتضاف|هيتفتح|هييجي|هتيجي|هياخد|هيدفع|هيطلب|هيقرا|هيكتب|هيختار|هيشتري|هيرجع|هيختفي|هيوقف|هينزل|هيطلع|هيشتغل|هيقفل|هيفتح|هيبان|هتبان)(?![\u0621-\u064A])')
results=[]
for dirpath,_,files in os.walk(ROOT):
    for f in files:
        if os.path.splitext(f)[1] not in exts: continue
        p=os.path.join(dirpath,f)
        raw=open(p,encoding='utf-8',errors='ignore').read()
        s=strip_comments(raw)
        # string literals
        for m in re.finditer(r'(["\'])((?:\\.|(?!\1)[^\\])*)\1', s):
            txt=m.group(2)
            if not AR.search(txt): continue
            line=s.count('\n',0,m.start())+1
            results.append({'file':p,'line':line,'kind':'string','text':txt.strip()})
        # jsx text nodes
        for m in re.finditer(r'>([^<>{}]{2,200})<', s):
            txt=m.group(1).strip()
            if not AR.search(txt): continue
            off=m.start(1)
            while off < len(s) and s[off] in ' \t\r\n':
                off += 1
            line=s.count('\n',0,off)+1
            results.append({'file':p,'line':line,'kind':'jsx','text':txt})
seen=set(); out=[]
for r in results:
    k=(r['file'],r['line'],r['text'])
    if k in seen: continue
    seen.add(k)
    if MARK.search(r['text']):
        out.append(r)
print(json.dumps(out, ensure_ascii=False))
sys.stderr.write('total_arabic=%d colloquial=%d files=%d\n'%(len(results),len(out),len(set(x['file'] for x in out))))
