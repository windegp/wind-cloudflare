# -*- coding: utf-8 -*-
import re, os, json

ROOT = 'src'
EXTS = {'.js', '.jsx', '.ts', '.tsx'}

PATTERNS = [
    "تقدر", "ينفع", "عايز", "عاوز", "محتاج", "خليك", "بلاش", "كمان", "لسه", "لسة",
    "دلوقتي", "مفيش", "مش", "عشان", "علشان", "حاجة", "حاجات", "بتاع", "بتاعة", "بتوع",
    "ده", "دي", "دول", "كده", "كدا", "زي ما", "هتقدر", "بتحصل", "بتوصل", "اعمل", "اتعمل",
    "هوصل", "هيبقى", "هتبقى", "بقى", "بقا", "شغال", "كويس", "تمام", "ازاي", "إزاي",
    "فين", "ايه", "إيه", "النهاردة", "برضه", "برضو", "مافيش", "مش ه", "هتعمل", "هنعمل",
    "بنعمل", "بتعمل", "بيعمل", "بتظهر", "بيظهر", "بتفتح", "بيفتح", "بيوصل", "بيتبعت",
    "هيوصل", "هتفتح", "هيتفتح", "بيتم", "بتتم", "بتشتغل", "بيشتغل", "بيتعمل", "بتتعمل",
    "بتستخدم", "بيستخدم", "بتنزل", "بينزل", "بتتحسب", "بيتحسب", "بتبدأ", "بيبدأ",
    "بتعرض", "بيعرض", "بتسجل", "بيسجل", "بتجيب", "بيجيب", "بتخلي", "بيخلي", "بتدخل",
    "بيدخل", "بتطلب", "بيطلب", "بتدفع", "بيدفع", "بترجع", "بيرجع", "بتيجي", "بيجي",
    "بتاخد", "بياخد", "بتقول", "بيقو", "بتعرف", "بيعرف", "بتقدر", "بيقدر", "بتفضل",
    "بيفضل", "بتشوف", "بيشوف", "بتلاقي", "بيلاقي", "بتشتري", "بيشتري", "بتختار",
    "بيختار", "بتكتب", "بيكتب", "بتقرا", "بيقرا", "بتعدل", "بيعدل", "بتغير", "بيغير",
    "بتضيف", "بيضيف", "بتشيل", "بيشيل", "بتقفل", "بيقفل", "بتنفع", "بينفع", "بتطلع",
    "بيطلع", "هيظهر", "هتظهر", "هيتم", "هيبدأ", "هيشتغل", "هيتعمل", "هيتحسب", "هيتبعت",
    "هيتضاف", "هييجي", "هتيجي", "هياخد", "هيدفع", "هيطلب", "هيكتب", "هيختار",
    "هيشتري", "هيرجع", "هيختفي", "هيوقف", "هينزل", "هيطلع", "هيقفل", "هيفتح", "هيبان",
    "هتبان", "هيروح", "هتروح", "بتروح", "بيروح", "بتاعك", "بتاعتك", "خد", "هات",
]
PAT = re.compile(r'(?<![\u0621-\u064A])(' + '|'.join(sorted(set(PATTERNS), key=len, reverse=True)) + r')(?![\u0621-\u064A])')

def strip_comments(s):
    out = []; i = 0; n = len(s); state = None
    while i < n:
        c = s[i]
        if state is None:
            if c == '/' and i + 1 < n and s[i+1] == '/':
                while i < n and s[i] != '\n': i += 1
                continue
            if c == '/' and i + 1 < n and s[i+1] == '*':
                i += 2
                while i + 1 < n and not (s[i] == '*' and s[i+1] == '/'):
                    if s[i] == '\n': out.append('\n')
                    i += 1
                i += 2; continue
            if c in '"\'`':
                state = c; out.append(c); i += 1; continue
            out.append(c); i += 1; continue
        else:
            if c == '\\':
                out.append(c)
                if i + 1 < n: out.append(s[i+1])
                i += 2; continue
            if c == state:
                state = None; out.append(c); i += 1; continue
            out.append(c); i += 1; continue
    return ''.join(out)

LIT = re.compile(r'"((?:[^"\\]|\\.)*)"|\'((?:[^\'\\]|\\.)*)\'|`((?:[^`\\]|\\.)*)`', re.S)
AR = re.compile(r'[\u0600-\u06FF]')

def lib_is_customer_facing(path):
    name = os.path.basename(path).replace('.js', '').replace('.jsx', '')
    hits = os.popen("grep -rl --include='*.js' --include='*.jsx' \"%s\" src/app src/components 2>/dev/null | grep -v '^src/app/admin/' | grep -v '^src/components/admin' | head -1" % name).read().strip()
    return bool(hits)

results = []
for dirpath, _, files in os.walk(ROOT):
    for f in files:
        if os.path.splitext(f)[1] not in EXTS: continue
        p = os.path.join(dirpath, f).replace('\\', '/')
        if p.startswith('src/app/admin/') or p.startswith('src/components/admin'): continue
        if p.startswith('src/app/api/admin/'): continue
        raw = open(p, encoding='utf-8', errors='ignore').read()
        clean = strip_comments(raw)
        for m in LIT.finditer(clean):
            text = m.group(1) or m.group(2) or m.group(3) or ''
            if not AR.search(text): continue
            if not PAT.search(text): continue
            line = clean[:m.start()].count('\n') + 1
            results.append({"file": p, "line": line, "text": ' '.join(text.split())[:300]})

print(len(results), "hits")
json.dump(results, open('/tmp/wc/ar_hits2.json', 'w'), ensure_ascii=False, indent=1)
for r in results:
    print("%s:%d\t%s" % (r['file'], r['line'], r['text']))
