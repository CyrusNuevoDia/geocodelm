"""Fetch the frozen Overture division areas and project address registers in upstream row order."""

import argparse
import json
import multiprocessing
import os
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from pathlib import Path

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from points import microdegrees
from pyarrow import fs
from snapshot import (
    BASE,
    RELEASES,
    download,
    publish,
    require_files,
    verify,
    write_snapshot,
)


def bucket():
    return fs.S3FileSystem(
        anonymous=True,
        region="us-west-2",
        retry_strategy=fs.AwsStandardS3RetryStrategy(max_attempts=6),
    )


def upstream(key):
    manifest = Path("src") / key / "upstream.json"
    if manifest.exists():
        verify(manifest)
        return json.loads(manifest.read_text())
    release, theme = (
        (BASE, "divisions/type=division_area")
        if key == "divisions"
        else (key, "addresses/type=address")
    )
    folder = fs.FileSelector(f"overturemaps-us-west-2/release/{release}/theme={theme}/")
    urls = sorted(
        item.path
        for item in bucket().get_file_info(folder)
        if item.path.endswith(".parquet")
    )
    write_snapshot(manifest, json.dumps(urls, indent=2))
    return urls


def division(url):
    dest = Path("src/divisions") / Path(url).name
    download(
        "https://overturemaps-us-west-2.s3.us-west-2.amazonaws.com/"
        + url.split("/", 1)[1],
        dest,
    )


def register(job):
    dest, url = job
    if dest.exists():
        return
    pa.set_cpu_count(2)
    pa.set_io_thread_count(14)
    file = pq.ParquetFile(url, filesystem=bucket(), pre_buffer=True)
    tmp = dest.with_suffix(".tmp")
    rows = 0
    schema = pa.schema(
        [
            ("cc", pa.string()),
            ("street", pa.string()),
            ("number", pa.string()),
            ("postcode", pa.string()),
            ("x", pa.int32()),
            ("y", pa.int32()),
            ("source", pa.string()),
        ]
    )
    columns = [
        "country",
        "street",
        "number",
        "postcode",
        "geometry",
        "sources.list.element.dataset",
    ]
    with pq.ParquetWriter(
        tmp, schema, compression="zstd", compression_level=3
    ) as writer:
        for begin in range(0, file.num_row_groups, 32):
            groups = list(range(begin, min(begin + 32, file.num_row_groups)))
            batch = file.read_row_groups(groups, columns=columns)
            xy = microdegrees(batch["geometry"].combine_chunks())
            sources = pc.struct_field(
                pc.list_element(batch["sources"].combine_chunks(), 0), "dataset"
            )
            table = pa.table(
                [
                    batch["country"],
                    batch["street"],
                    batch["number"],
                    batch["postcode"],
                    xy[:, 0],
                    xy[:, 1],
                    sources,
                ],
                names=schema.names,
            )
            # postal.py later joins the locality sidecar by physical row group.
            writer.write_table(table, row_group_size=100_000)
            rows += len(batch)
    if rows != file.metadata.num_rows:
        raise ValueError(f"{url}: expected {file.metadata.num_rows} rows, got {rows}")
    publish(tmp, dest)
    print(dest, rows, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", nargs="+", choices=["divisions", *RELEASES])
    for key in parser.parse_args().sources:
        urls = upstream(key)
        if key == "divisions":
            with ThreadPoolExecutor(2) as pool:
                list(pool.map(division, urls))
        else:
            folder = Path("src") / key
            jobs = [(folder / f"{i:02}.parquet", url) for i, url in enumerate(urls)]
            with ProcessPoolExecutor(
                int(os.environ.get("JOBS", "5")),
                mp_context=multiprocessing.get_context("spawn"),
            ) as pool:
                list(pool.map(register, jobs))
            require_files(folder, {path.name for path, _ in jobs}, RELEASES[key])
