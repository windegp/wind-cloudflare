#!/bin/bash
cd /tmp/wc
npm start -- -p 3105 > /tmp/next3105.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3105/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
sed -i 's/3104/3105/' /tmp/wc/geom.mjs
node /tmp/wc/geom.mjs > /tmp/geom5.json
sed -i 's/3103/3105/' /tmp/wc/measure3.mjs
node /tmp/wc/measure3.mjs > /tmp/m5.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json
g=json.load(open('/tmp/geom5.json')); m=json.load(open('/tmp/m5.json'))
for w in ['320','390','1280']:
    a=g[w]; b=m[w]
    print('== %s'%w)
    print('  announcement h=%s  nav h=%s (top %s, bottom %s)  wrapper h=%s'%(a['announcement']['h'],a['nav']['h'],a['nav']['top'],a['nav']['bottom'],a['wrapper']['h']))
    print('  main paddingTop=%s  firstSectionTop=%s  gap header->hero=%s'%(a['main']['paddingTop'],a['firstSectionTop'],round(a['firstSectionTop']-a['wrapper']['h'],1)))
    print('  logo box w=%s h=%s top=%s bottom=%s  center=%s (bar center %s)'%(a['logo']['w'],a['logo']['h'],a['logo']['top'],a['logo']['bottom'],round((a['logo']['top']+a['logo']['bottom'])/2,1),round((a['nav']['top']+a['nav']['bottom'])/2,1)))
    print('  icon button heights=%s tops=%s'%(a['iconBoxes'], [b['bell']['x'] if False else None]))
    print('  positions cart=%s account=%s bell=%s search=%s menu=%s'%(b['cart'],b['account'],b['bell'],b['search'],b['menu']))
    print('  logo delta=%s center=%s vp=%s groups R=%s L=%s overflow=%s errors=%s'%(b['delta'],b['logoCenter'],b['viewportCenter'],b['groups']['right']['w'],b['groups']['left']['w'],b['overflow'],b['errors']))
    print('  logo src=%s natural=%s'%(b.get('logoSrc'),b.get('logoNatural')))
PY
