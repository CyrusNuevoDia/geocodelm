"""Paths and integrity checks for the frozen street sources, relative to datasets/streets."""

import hashlib
import subprocess
from pathlib import Path

import pyarrow.parquet as pq

HERE = Path(__file__).parent
COUNTRIES = set((HERE / "countries.txt").read_text().split())
SHA256 = {
    Path(name): digest
    for digest, name in (
        line.split() for line in (HERE / "checksums.sha256").read_text().splitlines()
    )
}
GEONAMES = Path("../geonames/cities500.txt")
LAYERCAKE = Path("src/layercake.parquet")
AREAS = Path("scratch/final-areas.json")
PANEL = Path("scratch/panel.json")
BASE = "2026-11-18.0"
RELEASES = {BASE: 475_239_461, "2026-12-16.0": 475_287_173}
CLIPPED_ROWS = {"osm": 75_336_306, "old": 56_967_662, BASE: 248_464_969}
OLD = sorted(path for path in SHA256 if path.parent == Path("src/old"))


def verify(path, target=None):
    with path.open("rb") as src:
        actual = hashlib.file_digest(src, "sha256").hexdigest()
    expected = SHA256[target or path]
    if actual != expected:
        raise ValueError(
            f"{path}: expected SHA-256 {expected}, got {actual}. Restore the frozen file."
        )


def publish(tmp, dest):
    # A hard link publishes the finished file atomically and fails if dest exists.
    dest.hardlink_to(tmp)
    tmp.unlink()


def write_snapshot(dest, data):
    if dest.exists():
        verify(dest)
        if hashlib.sha256(data.encode()).hexdigest() != SHA256[dest]:
            raise ValueError(f"Rebuilt {dest} differs from the frozen snapshot")
        return
    dest.parent.mkdir(exist_ok=True, parents=True)
    tmp = dest.with_name(dest.name + ".tmp")
    tmp.write_text(data)
    verify(tmp, dest)
    publish(tmp, dest)


def download(url, dest):
    if dest.exists():
        verify(dest)
        return
    dest.parent.mkdir(exist_ok=True, parents=True)
    tmp = dest.with_name(dest.name + ".part")
    subprocess.run(
        ["curl", "-fsSL", "--retry", "4", "-C", "-", "-o", tmp, url], check=True
    )
    verify(tmp, dest)
    publish(tmp, dest)
    print("Verified", dest, flush=True)


def require_files(folder, expected, rows=None):
    actual = {p.name for p in folder.glob("*.parquet")}
    if actual != expected:
        raise ValueError(
            f"{folder}: missing {sorted(expected - actual)}, unexpected {sorted(actual - expected)}"
        )
    if rows is not None:
        count = sum(pq.read_metadata(folder / name).num_rows for name in actual)
        if count != rows:
            raise ValueError(f"{folder}: expected {rows} rows, got {count}")
