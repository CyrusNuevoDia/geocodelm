# @geocodelm/forward

## 0.0.3

### Patch Changes

- caba266: Load optional country and landmark files from the directory specified by `GEOCODELM_DATA` in Node and Bun. The bundled world model still works on its own. Future npm releases include forward, reverse and autocomplete.
- Read address data on demand from public map blocks with the existing JavaScript API. Keep local place and time zone lookups available offline.
- Updated dependencies
  - @geocodelm/reverse@0.0.3

## 0.0.2

### Patch Changes

- 31d5708: Publish through GitHub Actions using npm trusted publishing and update the README to link to the offline demo and launch artwork.
- Updated dependencies [31d5708]
  - @geocodelm/data@0.0.2
  - @geocodelm/reverse@0.0.2
