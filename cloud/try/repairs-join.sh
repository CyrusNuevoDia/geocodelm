#!/bin/bash
# repairs-join.sh   The failures of 24 December through the finished geocode(), with the country and without it.
for with in 1 ""; do
  echo "== ${with:+country given}"
  tr ';' '\n' <<'L' | if [ -n "$with" ]; then cat; else sed 's/ | .*//'; fi | node cloud/try/say.ts packs/join/index.ts
Rio Grande do Sul | BR;Schleswig-Holstein | DE;Baden-Württemberg | DE;Sachsen | DE;Bayern | DE;Grand Est | FR;Morelos | MX;Tocantins | BR;São Paulo | BR;Delaware | US;Wyoming | US;New York | US;New York City | US;Washington | US;Washington DC | US;Texas | US;Québec | CA;Quebec City | CA;Ciudad de México | MX;Buenos Aires | AR;Santiago | DO;Kyiv | UA;Sofia | BG;Tokyo | JP;Lisboa | PT;Victoria | AU;Victoria BC | CA;Punjab | IN;2042 NSW | AU;T2P 1J9 AB | CA;York | GB;12 Coney Street York | GB;York, Pennsylvania | US;01310-100 | BR;Berlin | DE;México | MX;Geneva | CH;Guadalajara | MX;Hidalgo | MX
L
done
