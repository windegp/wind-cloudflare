#!/bin/bash
cd /tmp/wc
npm run build > /tmp/build3.log 2>&1; echo "build_exit=$?"
npm start -- -p 3103 > /tmp/next3103.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3103/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/measure3.mjs | tee /tmp/m3.json | python3 -c "
import sys,json
d=json.load(sys.stdin)
for w,v in d.items():
    print(w, 'delta=%s'%v['delta'], 'logoCenter=%s'%v['logoCenter'], 'vpCenter=%s'%v['viewportCenter'],
          '| groups R=%s/%s L=%s/%s'%(v['groups']['right']['w'],v['groups']['right']['content'],v['groups']['left']['w'],v['groups']['left']['content']),
          '| overflow=%s'%v['overflow'], '| btn=%s'%v['btnSize'], '| ink=%s'%v['ink'], '| errs=%s'%v['errors'])
    print('   cart=%s account=%s search=%s bell=%s menu=%s logo=%s'%(v['cart'],v['account'],v['search'],v['bell'],v['menu'],v['logo']))
"
kill $SRV 2>/dev/null
ls -l /downloads/hdr3-*.png | awk '{print $9,$5}'
