#!/bin/bash
# extras/api/fit.sh   Learns src/weights.ts again, when forward/both or extras/areas has changed. Start it with cloud/run cpu=16 memory=40
# minutes=10. The weights end up in data/api/weights.ts on the volume: cloud/get that file and copy it to extras/api/src/weights.ts.
set -e
for size in 1mb 2mb 5mb 10mb; do node extras/api/fit/ask.ts forward/both/$size data/api/asked-$size.jsonl; done
node --max-old-space-size=8000 extras/api/fit/facts.ts /tmp/facts.json data/api/asked-{1,2,5,10}mb.jsonl
python extras/api/fit/fit.py /tmp/facts.json data/api/weights.ts
