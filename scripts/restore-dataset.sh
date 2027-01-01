#!/usr/bin/env bash
set -euo pipefail

base=https://data.geocodelm.cyrusnewday.com
version=v1
case "${1:-}" in
  countries) digest=a06927d43ea03220aec476c7af4d2341eb6517326008602a3130718c42b52232 ;;
  houses) digest=e254660b92c41702542a5af4da253158b0bbf76b64f296264eaf3bd96b86a902 ;;
  reader) version=v4 ;;
  *) echo "Usage: bash scripts/restore-dataset.sh countries|houses|reader" >&2; exit 2 ;;
esac

dest="datasets/$version/$1"
mkdir -p "datasets/$version"
if [[ -e "$dest" ]]; then
  echo "Already installed at $dest"
  exit 0
fi

stage=$(mktemp -d "datasets/$version/.download.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/files"
download() {
  curl -fsS --retry 4 --retry-all-errors --connect-timeout 15 --max-time 300 "$base/$1" -o "$2"
}

if [[ $1 == reader ]]; then
  download v4/reader/street-06b9682329f56598.mjs "$stage/files/street.mjs"
  download v1/reader/LICENSE "$stage/files/LICENSE"
  (cd "$stage/files" && shasum -a 256 -c - <<'HASHES'
06b9682329f56598bc87635b0fb84d7b76ec773b558a49b8b8fb4e3dae554ad1  street.mjs
8813f86306fe959a9e8a5286b37abcf1aeee767b2361189d9096e329d39127fc  LICENSE
HASHES
  )
else
  if [[ $1 == houses ]]; then
    for part in 00 01 02 03 04 05 06 07 08; do
      download "v1/houses/houses.tar.$part" "$stage/part"
      cat "$stage/part" >> "$stage/archive.tar"
    done
    rm "$stage/part"
  else
    download v1/countries/countries.tar "$stage/archive.tar"
  fi
  (cd "$stage" && printf '%s  archive.tar\n' "$digest" | shasum -a 256 -c -)
  tar -xf "$stage/archive.tar" -C "$stage/files"
fi
mv "$stage/files" "$dest"
echo "Restored $dest"
