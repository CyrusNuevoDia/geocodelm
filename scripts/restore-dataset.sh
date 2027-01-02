#!/usr/bin/env bash
set -euo pipefail

base=https://data.geocodelm.cyrusnewday.com
version=v1
case "${1:-}" in
  countries) digest=a06927d43ea03220aec476c7af4d2341eb6517326008602a3130718c42b52232 ;;
  houses) digest=e254660b92c41702542a5af4da253158b0bbf76b64f296264eaf3bd96b86a902 ;;
  reader) version=v6; digest=cbef2377e7e69bd85ad6d25450b53d9dfa06d65797ab3b17929e639c57772a9b ;;
  *) echo "Usage: bash scripts/restore-dataset.sh countries|houses|reader" >&2; exit 2 ;;
esac

dest="datasets/$version/$1"
mkdir -p "datasets/$version"
stage=$(mktemp -d "datasets/$version/.download.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
mkdir "$stage/files"
download() {
  curl -fsS --retry 4 --retry-all-errors --connect-timeout 15 --max-time 300 "$base/$1" -o "$2"
}

if [[ $1 == reader && ! -f datasets/v8/reader/places.br ]]; then
  download v8/places/directory-fba3778e23067e13.br "$stage/places.br"
  (cd "$stage" && printf '%s  places.br\n' fba3778e23067e13f9cbfeb63bd8e6b3215c37b5824b04923006aa66b2a56c0b | shasum -a 256 -c -)
  mkdir -p datasets/v8/reader
  mv "$stage/places.br" datasets/v8/reader/
fi
if [[ -e "$dest" ]]; then
  echo "Already installed at $dest"
  exit 0
fi

if [[ $1 == reader ]]; then
  download v6/reader/reader-cbef2377e7e69bd8.tar.gz "$stage/archive.tar"
elif [[ $1 == houses ]]; then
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
mv "$stage/files" "$dest"
echo "Restored $dest"
