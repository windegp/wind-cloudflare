#!/bin/bash
cd /tmp/wc
npm start -- -p 3101 > /tmp/next3101.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3101/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
sed -i 's/3100/3101/' /tmp/wc/shot320b.mjs
node /tmp/wc/shot320b.mjs 2>&1 | tail -3
kill $SRV 2>/dev/null
ls -l /downloads/hdr-*.png | awk '{print $9,$5}'
