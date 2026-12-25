# freeze.sh   Freezes the two packages that made.sh learns with, so that the weights don't change under it. Run it again after deleting both.
set -e
mkdir -p data/text
[ -d data/text/package ] || cp -rL forward/both/10mb data/text/package
[ -d data/text/small ] || cp -rL forward/both/work/5mb-benchmark data/text/small
sha256sum data/text/package/dist/index.js data/text/small/dist/index.js
