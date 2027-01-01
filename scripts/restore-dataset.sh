#!/usr/bin/env bash
set -euo pipefail

base=https://pub-36226e4f2ba84972b42cd547c6ae88b4.r2.dev/v1
case "${1:-}" in
  countries) digest=a06927d43ea03220aec476c7af4d2341eb6517326008602a3130718c42b52232 ;;
  houses) digest=e254660b92c41702542a5af4da253158b0bbf76b64f296264eaf3bd96b86a902 ;;
  reader) ;;
  *) echo "Usage: bash scripts/restore-dataset.sh countries|houses|reader" >&2; exit 2 ;;
esac

dest="datasets/v1/$1"
mkdir -p datasets/v1
if [[ -e "$dest" ]]; then
  echo "Already installed at $dest"
  exit 0
fi

stage=$(mktemp -d datasets/v1/.download.XXXXXXXX)
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/files"
download() {
  curl -fsS --retry 4 --retry-all-errors --connect-timeout 15 --max-time 300 "$base/$1" -o "$2"
}

if [[ $1 == reader ]]; then
  for file in reader.mjs parallel.mjs LICENSE; do
    download "reader/$file" "$stage/files/$file"
  done
  (cd "$stage/files" && shasum -a 256 -c - <<'HASHES'
5af7535bbf8535099b1093be60537257dabdf6b0f01b293484627a55b67e0eab  reader.mjs
fc69a6cd8c6c1f883ee82a02c607aaf5c0f774c5af02dac77dcd473292b7c779  parallel.mjs
8813f86306fe959a9e8a5286b37abcf1aeee767b2361189d9096e329d39127fc  LICENSE
HASHES
  )
else
  if [[ $1 == houses ]]; then
    for part in 00 01 02 03 04 05 06 07 08; do
      download "houses/houses.tar.$part" "$stage/part"
      cat "$stage/part" >> "$stage/archive.tar"
    done
    rm "$stage/part"
  else
    download countries/countries.tar "$stage/archive.tar"
  fi
  (cd "$stage" && printf '%s  archive.tar\n' "$digest" | shasum -a 256 -c -)
  tar -xf "$stage/archive.tar" -C "$stage/files"
fi
mv "$stage/files" "$dest"
echo "Restored $dest"
