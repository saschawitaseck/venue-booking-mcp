#!/usr/bin/env bash
# Check, deploy the demo to Cloudflare Workers, then call the live endpoint once.
# Needs a Cloudflare account: run `npx wrangler login` first (free plan is enough;
# the Durable Object is SQLite-backed, which the free plan supports).
set -euo pipefail
cd "$(dirname "$0")/.."
npx wrangler whoami >/dev/null || { echo "Not logged in: run npx wrangler login"; exit 1; }
npm run typecheck
npm run lint
npm test
npm run e2e
npx wrangler deploy | tee /tmp/venue-booking-mcp-deploy.log
URL="$(grep -Eo 'https://[a-z0-9.-]+\.workers\.dev' /tmp/venue-booking-mcp-deploy.log | head -1)"
[ -n "$URL" ] || { echo "Deployed, but no workers.dev URL found in the output above"; exit 1; }
echo "== Live check: ${URL}/mcp"
npx -y @modelcontextprotocol/inspector@2.18.0 --cli "${URL}/mcp" --transport http --method tools/call \
  --tool-name list_venues | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{const v=JSON.parse(s).structuredContent.venues;console.log(`  ${v.length} venues: ${v.map(x=>x.city).join(", ")}`);if(v.length!==4)process.exit(1)})'
echo "Demo is live at ${URL}/mcp"
