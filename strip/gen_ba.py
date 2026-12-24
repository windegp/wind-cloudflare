OLD = {
 "cart": '<path d="M2.75 8.75h18.5l-1.9 10.6a2 2 0 0 1-2 1.9H6.65a2 2 0 0 1-2-1.9L2.75 8.75Z"/><path d="M8.8 8.75V5.95a3.2 3.2 0 0 1 6.4 0v2.8"/>',
 "bell": '<path d="M17.75 8.5A5.75 5.75 0 0 0 6.25 8.5c0 6.4-3.5 7.5-3.5 8.4h18.5c0-.9-3.5-2-3.5-8.4"/><path d="M13.85 19.4a1.85 1.85 0 0 1-3.7 0"/>',
 "account": '<circle cx="12" cy="7.25" r="4.5"/><path d="M2.75 21.25v-1.5a9.25 9.25 0 0 1 18.5 0v1.5"/>',
 "search": '<circle cx="10" cy="10" r="7.25"/><line x1="15.2" y1="15.2" x2="21.25" y2="21.25"/>',
}
NEW = {
 "cart": '<path d="M3.25 8.75h17.5l-1.8 10.6a2 2 0 0 1-2 1.9H7.05a2 2 0 0 1-2-1.9L3.25 8.75Z"/><path d="M9 8.75V5.95a3 3 0 0 1 6 0v2.8"/>',
 "bell": OLD["bell"],
 "account": '<circle cx="12" cy="6" r="3.25"/><path d="M5 21.25v-2a7 7 0 0 1 14 0v2"/>',
 "search": OLD["search"],
}
def svg(body):
    return ('<svg width="192" height="192" viewBox="0 0 24 24" fill="none" stroke="#1A1A1A" stroke-width="1.5" '
            'stroke-linecap="round" stroke-linejoin="round" style="display:block">%s</svg>') % body
def burger(w=[24,16,24]):
    return ('<div style="width:192px;height:192px;display:flex;flex-direction:column;justify-content:center;gap:40px">'
            + ''.join('<div style="height:12px;width:%dpx;background:#1A1A1A"></div>'%(x*8) for x in w) + '</div>')
NAMES=[("cart","السلة"),("bell","الجرس"),("account","الحساب"),("search","البحث"),("menu","القائمة")]
rows=[("قبل",OLD,[24,16,24]),("بعد",NEW,[20,13,20])]
h=['<html><body style="margin:0;background:#fff;font-family:Cairo,Arial,sans-serif;direction:rtl">',
   '<div style="padding:28px 28px 8px;display:flex;flex-direction:column;gap:6px">']
for label,icons,menu in rows:
    h.append('<div style="display:flex;align-items:center;gap:18px">')
    h.append('<div style="width:70px;font-size:20px;font-weight:700;color:#111;text-align:left">%s</div>'%label)
    for key,name in NAMES:
        body = burger(menu) if key=="menu" else svg(icons[key])
        h.append('<div style="width:192px;height:192px;display:flex;align-items:center;justify-content:center;border:1px dashed #e5e5e5">%s</div>'%(body,))
    h.append('</div>')
h.append('<div style="display:flex;align-items:center;gap:18px;margin-top:2px">')
h.append('<div style="width:70px"></div>')
for key,name in NAMES:
    h.append('<div style="width:192px;text-align:center;font-size:17px;color:#666">%s</div>'%name)
h.append('</div></div></body></html>')
open("ba.html","w",encoding="utf-8").write("".join(h))
print("ok")
