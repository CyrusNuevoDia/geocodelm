# Plan and results ledger

Working notes for the build of 2026-12-24. Time limit: 19:00. From 17:30, only final scores, timings, the chart and the demo.

## Goal

Two packages, forward (text to place) and reverse (coordinates to place), each built around an encoder we train ourselves, at 1, 2, 5 and 10 MB. The size counts everything shipped, compressed. Both run in a browser and in Cloudflare Workers (1 s startup, no CPU limit to design for).

Target: match Photon and Nominatim on the held real searches with 5 MB and no server.

## Rules

- Beside every encoder goes the best package without one, at the same size. Say plainly where the encoder loses.
- Forward trains on `data/train` only. The raw GeoNames file holds the held-out aliases, and so might Overture's names, so neither may reach forward training.
- `--held` searches and the final test are scored once per finished package, by the coordinator, never by whoever built it.
- One training run on the GPU at a time: `lockf -k data/gpu.lock <command>`.
- Reverse weights learn from Overture (ODbL), so plan to release them under ODbL.
- Nothing is pushed, published or deployed.

## Layout

`forward/table`, `forward/encoder`, `forward/ettin`, `reverse/table` and `reverse/encoder` each hold their source, and one folder per size (`1mb`, `2mb`, `5mb`, `10mb`) with a `dist/`. `contenders/` is the earlier round, kept for its code.

## Results

| When | Package | Size | Result |
|---|---|---|---|
| 11:12 | contenders/floor | 1,423 KB | dev: exact 97/99, typos 0, unseen names 0 |
| 11:12 | contenders/fuzzy (no model) | 1,437 KB | dev: typos 89/95, unseen Latin 37/48, unseen other scripts 59/71 |
| 11:12 | contenders/table | 1,717 KB | dev: known names 15-22 uniform, 92-95 weighted, unseen 0-1 |
