#!/bin/bash
cd /tmp/wc
npm start -- -p 3109 > /tmp/next3109.log 2>&1 &
SRV=$!
for i in $(seq 1 45); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3109/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/measure10.mjs > /tmp/m10.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json
d=json.load(open('/tmp/m10.json'))
for w,v in d.items():
    print('== %s (clientWidth %s)'%(w,v['clientWidth']))
    print('   outer %s'%v['outer'])
    print('   gaps  %s'%v['gaps'])
    print('   logoCenterX=%s contentCenterX=%s delta=%s'%(v['logoCenterX'],v['contentCenterX'],v['logoCenterDelta']))
    print('   boxes %s'%v['boxes'])
    print('   panel %s'%v['panel'])
    print('   errors %s'%v['errors'])
PY
