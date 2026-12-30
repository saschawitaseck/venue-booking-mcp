#!/usr/bin/env bash
# Build the ChatGPT plugin ZIP from chatgpt/. Does not upload or submit it.
set -euo pipefail
cd "$(dirname "$0")/.."
python3 scripts/make-icons.py
out="${1:-dist/carver-chatgpt-plugin.zip}"
mkdir -p "$(dirname "$out")"
rm -f "$out"
(cd chatgpt && zip -r "../$out" plugin.json mcp.json skills assets)
echo "Wrote $out"
