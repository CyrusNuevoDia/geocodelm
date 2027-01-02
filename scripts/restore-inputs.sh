#!/usr/bin/env bash
set -euo pipefail

target=${1:-all}
case "$target" in
  all|ci|pages|r2) ;;
  *) echo "Usage: $0 [all|ci|pages|r2]" >&2; exit 1 ;;
esac

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

download() {
  gh release download build-inputs --pattern "$1.tar.gz" --output - | tar -xz -C "$tmp"
}

# Existing release archives use the paths from before the workspace split.
restore() {
  local source="$tmp/$1"
  if [[ ! -d "$source" && $# -gt 1 ]]; then source="$tmp/$2"; fi
  mkdir -p "$1"
  rsync -r --ignore-existing "$source/" "$1/"
}

download dist
restore dist packs/join/dist
if [[ "$target" == r2 ]]; then exit 0; fi
restore models/reverse/2mb/dist reverse/2mb/dist
if [[ "$target" == pages || "$target" == all ]]; then
  download web-assets-v2
  restore apps/web
fi
if [[ "$target" == pages ]]; then exit 0; fi

bash scripts/restore-dataset.sh reader
download fixtures
restore datasets data
restore models/countries/dist packs/dist
restore models/landmarks/dist packs/sights/dist
restore models/router/dist packs/router/dist
restore models/world/ribbon-2mb/dist forward/ribbon-2mb/dist
restore models/reverse/5mb/dist reverse/5mb/dist

if [[ "$target" == all ]]; then
  download workers-assets
  restore apps/worker-forward/dist workers/forward/dist
  restore apps/worker-reverse workers/reverse
fi
