# Build and score everything on the tuning halves: sh packs/rules/asia/try/check.sh [build]
[ "$1" = build ] && packs/rules/asia/build/all.sh | rg "bytes|nothing|nobody|middle|memory|rror" | cut -c1-120
for c in CN JP; do node packs/test/score.ts packs/rules/asia/judge.ts --country=$c --given --misses > data/packs/asia/test-$c.txt & done
for c in JP TW HK; do node packs/judge/score.ts packs/rules/asia/judge.ts --given --country=$c --misses > data/packs/asia/judge-$c.txt & done
node packs/rules/asia/score.ts --misses > data/packs/asia/score.txt
wait
rg "all  |^[A-Z][A-Z], |%.* mean|mean over|ms" data/packs/asia/score.txt | cut -c1-120
for c in JP TW HK; do sed -n 3p data/packs/asia/judge-$c.txt; done
for c in CN JP; do rg "^  [a-zA-Z].*%|^  [CJ][NP]  " data/packs/asia/test-$c.txt | rg -v "truth" | cut -c1-115; done
