# Build and score everything on the tuning halves: sh models/countries/rules/asia/try/check.sh [build]
[ "$1" = build ] && models/countries/rules/asia/build/all.sh | rg "bytes|nothing|nobody|middle|memory|rror" | cut -c1-120
for c in CN JP; do node evals/countries/test/score.ts models/countries/rules/asia/judge.ts --country=$c --given --misses > datasets/packs/asia/test-$c.txt & done
for c in JP TW HK; do node evals/countries/judge/score.ts models/countries/rules/asia/judge.ts --given --country=$c --misses > datasets/packs/asia/judge-$c.txt & done
node models/countries/rules/asia/score.ts --misses > datasets/packs/asia/score.txt
wait
rg "all  |^[A-Z][A-Z], |%.* mean|mean over|ms" datasets/packs/asia/score.txt | cut -c1-120
for c in JP TW HK; do sed -n 3p datasets/packs/asia/judge-$c.txt; done
for c in CN JP; do rg "^  [a-zA-Z].*%|^  [CJ][NP]  " datasets/packs/asia/test-$c.txt | rg -v "truth" | cut -c1-115; done
