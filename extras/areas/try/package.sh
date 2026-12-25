# Joins the areas in <folder> and the towns in TOWNS into the package extras/areas/work/joined, for the scorers in bench and test.
set -e
to=extras/areas/work/joined/dist
rm -rf $to && mkdir -p $to/areas
cp -rL ${TOWNS:-forward/both/10mb/dist} $to/towns
cp $1/index.js $1/areas.bin $to/areas/
cp extras/areas/try/joined.js $to/index.js
