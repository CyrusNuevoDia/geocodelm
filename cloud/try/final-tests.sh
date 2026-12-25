#!/bin/bash
# final-tests.sh   The finished geocode() on packs/test, tuning half, without and with the country, and on junk with the country given.
big="node --max-old-space-size=9000"
$big packs/test/score.ts packs/join/index.ts > /tmp/free 2>&1 &
$big packs/test/score.ts packs/join/index.ts --given > /tmp/given 2>&1 &
node cloud/try/junk-given.ts > /tmp/junk 2>&1 &
wait
for f in free given; do echo "== packs/test, $f"; grep -E "^  (all|[A-Z][A-Z]) " /tmp/$f | cut -c1-60 | paste - - - -; done
echo "== junk"; cut -c1-40 /tmp/junk
