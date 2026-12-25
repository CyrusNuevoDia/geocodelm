#!/bin/bash
# cloud/run cpu=32 memory=128 minutes=40 note=reverse-final -- reverse/final/build/all.sh
#
# Builds 1mb, 2mb, 5mb and 10mb. It needs data/reverse (reverse/labels), data/geonames, data/geonames-all, and Overture's
# outlines in data/regions/final/overture. Those are on the coordinator's Mac, and go up with
#   modal volume put -e geocodelm geocodelm data/overture/areas data/regions/final/overture
#
# The number after a size is the cost of one bit, found by hand: raise it to make a package smaller.
set -e
cd "$(dirname "$0")/.."
data=../../data
build/tools.sh
unzip -p $data/geonames-all/allCountries.zip allCountries.txt | awk -F'\t' '$7 == "A"' > $data/regions/final/admins.tsv
python build/areas.py
python build/raster.py 2
python build/samples.py
python build/loose.py
python build/raster.py 1
for cell in 1 2; do
  /tmp/tools/trace $cell work/raster$cell work/graph${cell}_
  python build/weights.py $cell
done
build/sizes.sh
