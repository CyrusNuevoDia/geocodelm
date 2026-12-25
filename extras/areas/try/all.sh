# Builds the index with so many keys and runs every check on the tuning halves, side by side: all.sh <folder> <keys>
node extras/areas/build/build.ts $1 $2 && bash extras/areas/try/package.sh $1 || exit 1
node extras/areas/test/score.ts extras/areas/work/joined --misses > /tmp/a & node bench/blanks.ts extras/areas/work/joined --misses > /tmp/b & bash extras/areas/try/worker.sh $1 > /tmp/c 2>&1 &
(for i in 0 1 2 3; do node extras/areas/try/rules.ts extras/areas/work/joined ask $i 4 & done; wait; node extras/areas/try/rules.ts extras/areas/work/joined > /tmp/d) & wait
echo "=== areas"; cat /tmp/a; echo "=== blanks"; cat /tmp/b; echo "=== engines"; cat /tmp/c; echo "=== rules"; cat /tmp/d; echo "=== speed"; node --expose-gc extras/areas/try/speed.mjs $1
