#!/bin/bash
cd /tmp/wc
npm run build > /tmp/build2.log 2>&1; echo "build_exit=$?"; tail -3 /tmp/build2.log
npm start -- -p 3102 > /tmp/next3102.log 2>&1 &
SRV=$!
for i in $(seq 1 40); do code=$(curl -s -o /dev/null -w '%{http_code}' http://localhost:3102/ || true); [ "$code" = "200" ] && break; sleep 1; done
echo "http=$code"
node /tmp/wc/measure2.mjs
kill $SRV 2>/dev/null
ls -l /downloads/hdr2-*.png /downloads/p0b-*.png | awk '{print $9,$5}'
