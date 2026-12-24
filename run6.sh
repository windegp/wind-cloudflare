#!/bin/bash
cd /tmp/wc
npm start -- -p 3106 > /tmp/next3106.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3106/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/measure3.mjs > /tmp/m6.json
node /tmp/wc/geom.mjs > /tmp/geom6.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json
m=json.load(open('/tmp/m6.json')); g=json.load(open('/tmp/geom6.json'))
for w in ['320','390','1280']:
    b=m[w]; a=g[w]
    print('== %s'%w)
    print('  buttons w: bell=%s search=%s cart=%s account=%s | heights=%s'%(b['bell']['w'],b['search']['w'],b['cart']['w'],b['account']['w'],a['iconBoxes']))
    print('  cart=%s account=%s bell=%s search=%s menu=%s'%(b['cart'],b['account'],b['bell'],b['search'],b['menu']))
    print('  logo=%s delta=%s groups R=%s L=%s overflow=%s'%(b['logo'],b['delta'],b['groups']['right']['w'],b['groups']['left']['w'],b['overflow']))
    print('  gaps: cart-account=%s account-logo=%s logo-bell=%s bell-search=%s search-menu=%s'%(
      round(b['account']['x']-b['cart']['right'],1), round(b['logo']['x']-b['account']['right'],1),
      round(b['bell']['x']-b['logo']['right'],1), round(b['search']['x']-b['bell']['right'],1), round(b['menu']['x']-b['search']['right'],1)))
    print('  nav h=%s main pt=%s hero=%s gap=%s errors=%s'%(a['nav']['h'],a['main']['paddingTop'],a['firstSectionTop'],round(a['firstSectionTop']-a['wrapper']['h'],1),b['errors']))
PY
