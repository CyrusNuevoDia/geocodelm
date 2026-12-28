#!/usr/bin/env bash
# The checked-in world.png and palette are the static preview of the 2 MB map.
set -euo pipefail
cd "$(dirname "$0")/.."
node page/build.ts packs/join/dist reverse/final2/2mb/dist data/page/site
node page/look.mjs data/page/shots
