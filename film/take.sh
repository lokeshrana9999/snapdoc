#!/bin/sh
# One recording take on a fresh data dir: start the app (AI demo adapter) on port 3011, record,
# stop the app. Usage: sh film/take.sh   (from Git Bash on Windows; needs `npm run build` done)
# The raw .webm lands in film/out/raw/; its path is printed on the VIDEO line.
cd "$(dirname "$0")/.." || exit 1
stop_server() {
  # npx/tsx leave a child node process: stop whatever listens on 3011.
  powershell.exe -NoProfile -Command "Get-NetTCPConnection -LocalPort 3011 -State Listen -ErrorAction SilentlyContinue | ForEach-Object { Stop-Process -Id \$_.OwningProcess -Force }" > /dev/null 2>&1
}
stop_server
rm -rf film/.data
mkdir -p film/out
PORT=3011 AI_ADAPTER=fake DATA_DIR=film/.data npx tsx apps/server/src/index.ts > film/out/server.log 2>&1 &
i=0
until curl -sf http://127.0.0.1:3011/api/health > /dev/null; do
  i=$((i+1))
  if [ $i -gt 120 ]; then echo "server did not start"; stop_server; exit 1; fi
  sleep 1
done
npx tsx film/record-product-use.ts http://127.0.0.1:3011 film/out/raw
CODE=$?
stop_server
exit $CODE
