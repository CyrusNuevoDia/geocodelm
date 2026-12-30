#!/bin/bash
# bash models/landmarks/build/fetch.sh   Places in Wikidata that have an article somewhere, their names, kinds and page views, into datasets/sights.
# Wikidata and QRank are both CC0. The queries go to the public QLever service of the University of Freiburg, one at a time.
set -euo pipefail
OUT=datasets/sights; mkdir -p $OUT/names $OUT/aliases
P='PREFIX wdt: <http://www.wikidata.org/prop/direct/> PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wikibase: <http://wikiba.se/ontology#> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> PREFIX skos: <http://www.w3.org/2004/02/skos/core#>'
get() { # <name> <query>
  [ -s $OUT/$1.tsv.gz ] && return
  for wait in 60 120 240 480 0; do
    curl -sSL -m 600 -A geocoder-benchmark/1.0 -H 'Accept: text/tab-separated-values' --data-urlencode "query=$P $2" https://qlever.dev/api/wikidata \
      | sed 's#<http://www.wikidata.org/entity/\([QP][0-9]*\)>#\1#g' | gzip -3 > $OUT/$1.part || true
    # A query that runs out of time stops half way and says so in the last line.
    if zcat $OUT/$1.part | sed -n '1{/^?/!q1}' && zcat $OUT/$1.part | tail -n 1 | grep -q '^Q'; then
      mv $OUT/$1.part $OUT/$1.tsv.gz
      echo "$1 $(zcat $OUT/$1.tsv.gz | wc -l) rows"
      sleep 5
      return
    fi
    echo "$1: $(zcat $OUT/$1.part | tail -n 1 | cut -c1-120), waiting $wait s"
    [ $wait = 0 ] && { echo "$1 FAILED"; return; }
    sleep $wait
  done
}
[ -s $OUT/qrank.csv.gz ] || curl -fsSL -A geocoder-benchmark/1.0 -o $OUT/qrank.csv.gz https://qrank.toolforge.org/download/qrank.csv.gz
AT='?i wdt:P625 ?c . ?i wikibase:sitelinks ?s .'
get items "SELECT ?i ?c ?s WHERE { $AT FILTER(?s >= 1) }"
get types "SELECT ?i ?t WHERE { ?i wdt:P625 ?c . ?i wikibase:sitelinks ?s . ?i wdt:P31 ?t . FILTER(?s >= 1) }"
get type-names 'SELECT DISTINCT ?t ?l WHERE { ?i wdt:P625 ?c . ?i wdt:P31 ?t . ?t rdfs:label ?l . FILTER(LANG(?l) = "en") }'
get parents "SELECT ?t ?p WHERE { ?t wdt:P279 ?p }"
get countries "SELECT ?i ?iso WHERE { ?i wdt:P625 ?c . ?i wdt:P17 ?n . ?n wdt:P297 ?iso }"
get geonames "SELECT ?i ?g WHERE { ?i wdt:P1566 ?g }"
get gone "SELECT ?i ?d WHERE { ?i wdt:P625 ?c . ?i wdt:P576 ?d }"
# All names at once run out of time. "mul" is the name that Wikidata keeps for every language that writes it alike.
for l in ${LANGUAGES:-mul en de fr es it pt ru zh ja ko ar fa he hi bn ur ta te mr gu kn ml pa th vi id ms tr az kk uz uk be bg sr mk hr bs sl sk cs pl hu ro el nl sv nb da fi et lv lt sq hy ka ca eu gl ga cy zh-hans zh-hant zh-cn zh-tw zh-hk my km lo si ne am sw af fil tl}; do
  get names/$l "SELECT ?i ?l WHERE { ?i wdt:P625 ?c . ?i wikibase:sitelinks ?s . ?i rdfs:label ?l . FILTER(?s >= 1) FILTER(LANG(?l) = \"$l\") }"
  get aliases/$l "SELECT ?i ?l WHERE { ?i wdt:P625 ?c . ?i wikibase:sitelinks ?s . ?i skos:altLabel ?l . FILTER(?s >= 1) FILTER(LANG(?l) = \"$l\") }"
done
