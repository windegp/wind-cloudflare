#!/bin/bash
cd /tmp/wc
npm start -- -p 3107 > /tmp/next3107.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3107/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/measure3.mjs > /tmp/m7.json
node /tmp/wc/geom.mjs > /tmp/geom7.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json
m=json.load(open('/tmp/m7.json')); g=json.load(open('/tmp/geom7.json'))
for w in ['320','390','1280']:
    b=m[w]; a=g[w]
    print('== %s  logo=%sx%s delta=%s center=%s groups R=%s L=%s overflow=%s'%(w,b['logo']['w'],b['logo']['h'],b['delta'],b['logoCenter'],b['groups']['right']['w'],b['groups']['left']['w'],b['overflow']))
    print('   cart=%s account=%s bell=%s search=%s menu=%s'%(b['cart'],b['account'],b['bell'],b['search'],b['menu']))
    print('   gap account-logo=%s logo-bell=%s | nav h=%s ann=%s hero=%s gap=%s | btn h=%s'%(
      round(b['logo']['x']-b['account']['right'],1), round(b['bell']['x']-b['logo']['right'],1),
      a['nav']['h'], a['announcement']['h'], a['firstSectionTop'], round(a['firstSectionTop']-a['wrapper']['h'],1), a['iconBoxes']))
    print('   logo vertical center=%s bar center=%s | errors=%s'%(round((a['logo']['top']+a['logo']['bottom'])/2,1), round((a['nav']['top']+a['nav']['bottom'])/2,1), b['errors']))
PY
