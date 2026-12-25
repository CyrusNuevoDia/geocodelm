# bash page/make.sh   Makes the page's files from packs/join/dist and reverse/final2/2mb, draws its map and tries it, all on Modal. Results land in data/page.
set -e
reverse=reverse/final2/2mb/dist
node page/build.ts packs/join/dist $reverse data/page/site
node page/draw.ts $reverse data/page
# page/index.html holds the colours as a string, and page/world.png is what shows until the package has loaded.
cp data/page/world.png page/world.png
sed -i "s/const COLOURS = '[^']*'/const COLOURS = '$(cat data/page/colours.txt)'/" page/index.html
node page/look.mjs data/page/shots
