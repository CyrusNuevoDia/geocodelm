# @geocodelm/autocomplete

## 0.0.4

### Patch Changes

- 5df85b4: Resolve addresses and their regions from small map blocks, including in Cloudflare Workers. Keep exact coordinates when the town index misses, and reduce memory used by repeated searches and suggestions.

## 0.0.3

### Patch Changes

- Read address data on demand from public map blocks with the existing JavaScript API. Keep local place and time zone lookups available offline.

## 0.0.2

### Patch Changes

- 31d5708: Publish through GitHub Actions using npm trusted publishing and update the README to link to the offline demo and launch artwork.
