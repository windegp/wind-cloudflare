#!/bin/bash
cd /tmp/wc
npm start -- -p 3108 > /tmp/next3108.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3108/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/center7.mjs > /tmp/c7.json
kill $SRV 2>/dev/null
python3 - <<'PY'
import json
d=json.load(open('/tmp/c7.json'))
print('%-6s %-12s %-12s %-9s %-9s %-16s %-9s %-8s'%('w','logo','logoCenter','contentC','delta','groups','menuW','gapL-B'))
for w,v in d.items():
    print('%-6s %-12s %-12s %-9s %-9s %-16s %-9s %-8s'%(w,'%sx%s'%(v['logo']['w'],v['logo']['h']),v['logoCenter'],v['contentCenter'],v['deltaContent'],v['groups'],v['menuW'],v['gapLogoBell']))
print()
for w,v in d.items():
    print(w,'navH=%s annH=%s hero=%s btnH=%s btnTop=%s navTop=%s errs=%s'%(v['navH'],v['annH'],v['heroTop'],v['iconH'],v['iconTop'],v['navTop'],v['errors']))
PY
