#!/usr/bin/env bash
set -euo pipefail

# Each private R2 prefix is the first 24 hex digits of the complete archive hash.
case "${1:-}" in
  countries) digest=a06927d43ea03220aec476c7af4d2341eb6517326008602a3130718c42b52232 ;;
  houses) digest=e254660b92c41702542a5af4da253158b0bbf76b64f296264eaf3bd96b86a902 ;;
  reader) digest=0784d0dd49f72817182857485a0ecffe5aa2cd209df4fa43e62cbec05103dd91 ;;
  *) echo "Usage: bash scripts/restore-dataset.sh countries|houses|reader" >&2; exit 2 ;;
esac
root="datasets/$1"
mkdir -p "$root"
dest="$root/${digest:0:24}"
if [[ -e "$dest" ]]; then
  echo "Choose a fresh destination by moving $dest aside first." >&2
  exit 1
fi

stage=$(mktemp -d "$root/.download.XXXXXXXX")
trap 'rm -rf "$stage"' EXIT
bucket="geocodelm-data/$1/${digest:0:24}"
download() {
  bunx wrangler@4.177.0 r2 object get "$bucket/$1" --remote --file "$stage/part"
  cat "$stage/part" >> "$stage/archive.tar"
  rm "$stage/part"
}
if [[ $1 == houses ]]; then
  for part in 00 01 02 03 04 05 06 07 08; do download "houses.tar.$part"; done
else
  download "$1.tar"
fi

(cd "$stage" && printf '%s  archive.tar\n' "$digest" | shasum -a 256 -c -)
mkdir "$stage/files"
tar -xf "$stage/archive.tar" -C "$stage/files"
mv "$stage/files" "$dest"
echo "Restored $dest"
