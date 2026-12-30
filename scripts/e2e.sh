#!/usr/bin/env bash
# End to end, against the real Worker in workerd (wrangler dev) with fresh state:
#   1. MCP Inspector CLI lists the tools and calls one
#   2. a foreign Origin is refused on localhost (DNS rebinding guard)
#   3. 50 MCP clients race to hold the same date; exactly one may win, and its
#      retries with the same idempotency_key get the same hold back
#   4. booked-services-kit (bsk) runs its lifecycle checks, if bsk is installed
# Usage: scripts/e2e.sh            (PORT=8799 by default)
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-8799}"
URL="http://127.0.0.1:${PORT}/mcp"
STATE="$(mktemp -d)"
LOG="${STATE}/wrangler.log"
INSPECTOR="@modelcontextprotocol/inspector@2.18.0"

./node_modules/.bin/wrangler dev --port "$PORT" --ip 127.0.0.1 --persist-to "$STATE" >"$LOG" 2>&1 &
PID=$!
trap 'kill -INT $PID 2>/dev/null || true; wait $PID 2>/dev/null || true; rm -rf "$STATE"' EXIT
for _ in $(seq 1 60); do
  grep -q "Ready on" "$LOG" && break
  sleep 1
done
grep -q "Ready on" "$LOG" || { cat "$LOG"; echo "wrangler dev did not start"; exit 1; }

echo "== MCP Inspector CLI: tools/list"
npx -y "$INSPECTOR" --cli "$URL" --transport http --method tools/list >"${STATE}/tools.json"
node -e '
const t = require(process.argv[1]).tools;
for (const x of t) console.log(`  ${x.name.padEnd(20)} readOnly=${x.annotations.readOnlyHint} destructive=${x.annotations.destructiveHint} idempotent=${x.annotations.idempotentHint}`);
if (t.length !== 11) process.exit(1);' "${STATE}/tools.json"

echo "== MCP Inspector CLI: tools/call get_quote_range"
npx -y "$INSPECTOR" --cli "$URL" --transport http --method tools/call \
  --tool-name get_quote_range --tool-arg venue_id=ancienne-imprimerie-lyon >"${STATE}/quote.json"
node -e 'const r = require(process.argv[1]).structuredContent; console.log(`  ${r.venue_id}: ${r.currency} ${r.range.min}-${r.range.max}`)' "${STATE}/quote.json"

echo "== Directory routes"
code="$(curl -s -o "${STATE}/gca.json" -w '%{http_code}' "http://127.0.0.1:${PORT}/.well-known/google-connected-apps")"
echo "  google-connected-apps: HTTP ${code}"
[ "$code" = "200" ] || exit 1
node -e 'const j=require(process.argv[1]); if(!Array.isArray(j.verification_tokens)) process.exit(1)' "${STATE}/gca.json"
curl -sf "http://127.0.0.1:${PORT}/privacy" | grep -q "What this server collects"
curl -sf "http://127.0.0.1:${PORT}/demo" | grep -q "List venues"
npx -y "$INSPECTOR" --cli "http://127.0.0.1:${PORT}/mcp/v1" --transport http --method tools/list >"${STATE}/tools-v1.json"
node -e 'if (require(process.argv[1]).tools.length !== 11) process.exit(1)' "${STATE}/tools-v1.json"

echo "== DNS rebinding guard"
code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "$URL" -H 'Origin: https://attacker.example' \
  -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list"}')"
echo "  foreign Origin on localhost: HTTP ${code}"
[ "$code" = "403" ] || exit 1

echo "== Concurrent holds"
npx tsx scripts/race.ts "$URL" 50

if command -v bsk >/dev/null; then
  echo "== booked-services-kit"
  bsk mcp --url "$URL" --map bsk-map.json
else
  echo "== booked-services-kit: bsk not installed, skipped (pip install booked-services-kit from its repo)"
fi
