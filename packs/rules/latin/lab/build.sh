#!/bin/sh
# sh packs/rules/latin/lab/build.sh <out folder> [jobs] [ISO codes]: our packs, inside a cloud job. The other groups' rules are left out, as a broken file there stops the builder.
out=$1; jobs=${2:-8}; shift 2
rm -f packs/rules/asia/index.ts packs/rules/english/index.ts packs/rules/europe/index.ts
codes=${*:-$(node -e 'import("./packs/rules/latin/countries.ts").then((m) => console.log(m.OWN.join(" ")))')}
node packs/engine/build.ts $codes out="$out" jobs="$jobs" || exit 1
