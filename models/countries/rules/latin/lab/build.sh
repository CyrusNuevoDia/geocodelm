#!/bin/sh
# sh models/countries/rules/latin/lab/build.sh <out folder> [jobs] [ISO codes]: our packs, inside a cloud job. The other groups' rules are left out, as a broken file there stops the builder.
out=$1; jobs=${2:-8}; shift 2
codes=${*:-$(node -e 'import("./models/countries/rules/latin/countries.ts").then((m) => console.log(m.OWN.join(" ")))')}
node models/countries/engine/build.ts rules=latin $codes out="$out" jobs="$jobs" || exit 1
