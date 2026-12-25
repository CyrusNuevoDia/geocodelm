#!/bin/bash
# packs/router/build/join.sh <router.bin> <tag> [keep] : puts a router into a copy of packs/join, fits its weights again, and asks geocode() without a country every tuning
# search of packs/judge and packs/test. With "keep" the weights stay as they are. Everything goes to data/packs/again/join/<tag>, for paired.ts. Needs cpu=32 memory=190.
router=$1 tag=$2 keep=$3 copy=packs/join-again out=data/packs/again/join/$2
rm -rf $copy $out; mkdir -p $out; cp -r packs/join $copy
sed -i "s#packs/router/dist/router.bin#$router#" $copy/index.ts $copy/build/collect.ts
sed -i "s#data/packs/join-packs#$out#g" $copy/build/collect.ts $copy/build/fit.ts
export OMP_NUM_THREADS=$(( $(nproc) < 30 ? $(nproc) : 30 ))
if [ -z "$keep" ]; then
  node $copy/build/collect.ts || exit 1
  date
  node --max-old-space-size=12000 $copy/build/fit.ts world=1 write | grep -v ^forward | cut -c1-230
  cp $out/weights.ts $copy/weights.ts
fi
cp $copy/weights.ts $out/weights.ts; date
judge="AT AU BE BR CA CH CL CO CZ DE DK EE ES FI FO FR GL HK HR IS IT JP LI LU MX NL NO NZ PF PL PT RS SI SK TW US UY"
tested=$(node --input-type=module -e 'const { rows } = await import(process.cwd() + "/packs/test/rows.ts"); console.log([...new Set(rows.map((r) => r.country))].join(" "))')
{ for c in $judge; do echo judge $c; done; for c in $tested; do echo test $c; done; } | xargs -P 30 -L 1 bash -c 'node --max-old-space-size=5000 packs/$0/score.ts '$copy'/index.ts --country=$1 --misses > '$out'/$0-$1.txt 2> '$out'/$0-$1.err'
grep -l . $out/*.err | head; ls $out/*.txt | wc -l
node packs/judge/traps.ts $copy/index.ts | tail -40
rm -rf $out/parts-1; date
