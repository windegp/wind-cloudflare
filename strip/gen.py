import sys, json
ICONS = {
 "cart":  '<path d="M2.75 8.75h18.5l-1.9 10.6a2 2 0 0 1-2 1.9H6.65a2 2 0 0 1-2-1.9L2.75 8.75Z"/><path d="M8.8 8.75V5.95a3.2 3.2 0 0 1 6.4 0v2.8"/>',
 "bell":  '<path d="M17.75 8.5A5.75 5.75 0 0 0 6.25 8.5c0 6.4-3.5 7.5-3.5 8.4h18.5c0-.9-3.5-2-3.5-8.4"/><path d="M13.85 19.4a1.85 1.85 0 0 1-3.7 0"/>',
 "account":'<circle cx="12" cy="7.25" r="4.5"/><path d="M2.75 21.25v-1.5a9.25 9.25 0 0 1 18.5 0v1.5"/>',
 "search":'<circle cx="10" cy="10" r="7.25"/><line x1="15.2" y1="15.2" x2="21.25" y2="21.25"/>',
}
def svg(body, color="#1A1A1A"):
    return ('<svg width="192" height="192" viewBox="0 0 24 24" fill="none" stroke="%s" stroke-width="1.5" '
            'stroke-linecap="round" stroke-linejoin="round" style="display:block">%s</svg>') % (color, body)
def burger():
    return ('<div style="width:192px;height:192px;display:flex;flex-direction:column;justify-content:center;gap:40px">'
            '<div style="height:12px;width:192px;background:#1A1A1A;border-radius:0"></div>'
            '<div style="height:12px;width:128px;background:#1A1A1A"></div>'
            '<div style="height:12px;width:192px;background:#1A1A1A"></div></div>')
which = sys.argv[1] if len(sys.argv)>1 else "before"
new = json.load(open("new.json")) if which=="new" else None
cells=[]
for k in ["cart","bell","account","search"]:
    body = new[k] if new else ICONS[k]
    cells.append((k, svg(body)))
cells.append(("menu", burger()))
html = ['<html><body style="margin:0;background:#fff;font-family:sans-serif;direction:rtl">',
        '<div style="display:flex;gap:24px;padding:24px;align-items:center;justify-content:flex-start">']
for k,s in cells:
    html.append('<div style="display:flex;flex-direction:column;align-items:center;gap:8px"><div style="width:192px;height:192px;display:flex;align-items:center;justify-content:center">%s</div><span style="font-size:14px;color:#666">%s</span></div>'%(s,k))
html.append('</div></body></html>')
open(which+".html","w",encoding="utf-8").write("".join(html))
print("wrote", which+".html")
