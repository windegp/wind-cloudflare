#!/bin/bash
cd /tmp/wc
npm start -- -p 3104 > /tmp/next3104.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3104/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/geom.mjs | python3 -m json.tool
kill $SRV 2>/dev/null
