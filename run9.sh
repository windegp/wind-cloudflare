#!/bin/bash
cd /tmp/wc
npm start -- -p 3109 > /tmp/next3109.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3109/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/measure9.mjs > /tmp/m9.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json
d=json.load(open('/tmp/m9.json'))
for w,v in d.items():
    print('== %s  navTop=%s navH=%s barCenter=%s'%(w,v['navTop'],v['navH'],v['barCenter']))
    print('   boxes %s'%v['boxes'])
    print('   tops  %s'%v['tops'])
    print('   gaps  %s'%v['gaps'])
    print('   logo %s  iconInkCenter=%s delta=%s | hamburgerInkH=%s iconInkH=%s'%(v['logo'],v['iconInkCenter'],v['deltaLogoVsIcons'],v['hamburgerInkH'],v['iconInkH']))
    print('   logoCenterX=%s contentCenterX=%s | panel=%s'%(v['logoCenterX'],v['contentCenterX'],v['panel']))
    print('   errors=%s'%v['errors'])
PY
