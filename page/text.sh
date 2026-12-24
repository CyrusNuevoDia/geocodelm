# Writes the two binary files as base64 text for the published page.
base64 -w0 data/page/reverse/map.bin > data/page/reverse-map.txt
base64 -w0 forward/table/2mb/dist/places.bin > data/page/forward-places.txt
