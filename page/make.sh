# bash page/make.sh   Draws the map, puts its colours into the page and tests it, all on Modal. Results land in data/page.
set -e
mkdir -p data/page
bash page/reverse.sh data/page/reverse
node page/draw.ts data/page > data/page/draw.log
# page/index.html holds the colours as a string, and page/world.png is what shows until the package has loaded.
cp data/page/world.png page/world.png
sed -i "s/const COLOURS = '[^']*'/const COLOURS = '$(cat data/page/colours.txt)'/" page/index.html
node page/look.mjs data/page/shots
