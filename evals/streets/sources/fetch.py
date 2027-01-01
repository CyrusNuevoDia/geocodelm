"""Fetch the frozen Layercake, GeoNames and historical OpenStreetData inputs."""

import argparse
import shutil
import subprocess
import zipfile
from concurrent.futures import ThreadPoolExecutor

import pyarrow as pa
import pyarrow.compute as pc
import pyarrow.parquet as pq
from pyarrow import csv
from snapshot import GEONAMES, LAYERCAKE, OLD, download, publish, verify


def geonames():
    for name in ("admin1CodesASCII.txt", "countryInfo.txt"):
        download(
            f"https://download.geonames.org/export/dump/{name}",
            GEONAMES.with_name(name),
        )
    if GEONAMES.exists():
        verify(GEONAMES)
        return
    GEONAMES.parent.mkdir(exist_ok=True, parents=True)
    archive = GEONAMES.with_name("cities500.zip.part")
    subprocess.run(
        [
            "curl",
            "-fsSL",
            "--retry",
            "4",
            "-C",
            "-",
            "-o",
            archive,
            "https://download.geonames.org/export/dump/cities500.zip",
        ],
        check=True,
    )
    tmp = GEONAMES.with_name("cities500.txt.part")
    with (
        zipfile.ZipFile(archive) as z,
        z.open(GEONAMES.name) as src,
        tmp.open("wb") as out,
    ):
        shutil.copyfileobj(src, out)
    verify(tmp, GEONAMES)
    publish(tmp, GEONAMES)
    archive.unlink()


def old(path):
    cc = path.name.split(".")[0]
    download(f"https://files.openstreetdata.org/addresses/{cc}-houses.tsv.gz", path)
    dest = path.with_suffix("").with_suffix(".parquet")
    if dest.exists():
        return
    cols = {
        "x": pa.float64(),
        "y": pa.float64(),
        "street": pa.string(),
        "house_number": pa.string(),
        "postal_code": pa.string(),
    }
    reader = csv.open_csv(
        path,
        read_options=csv.ReadOptions(block_size=8 << 20),
        parse_options=csv.ParseOptions(delimiter="\t", newlines_in_values=True),
        convert_options=csv.ConvertOptions(
            column_types=cols, include_columns=list(cols), null_values=[""]
        ),
    )
    schema = pa.schema(
        [
            ("street", pa.string()),
            ("number", pa.string()),
            ("postcode", pa.string()),
            ("x", pa.int32()),
            ("y", pa.int32()),
        ]
    )
    tmp = dest.with_suffix(".tmp")
    with pq.ParquetWriter(tmp, schema, compression="zstd") as writer:
        for batch in reader:
            xy = [
                pc.cast(pc.round(pc.multiply(batch.column(k), 1e6)), pa.int32())
                for k in ("x", "y")
            ]
            writer.write_table(
                pa.table(
                    [
                        batch.column("street"),
                        batch.column("house_number"),
                        batch.column("postal_code"),
                        *xy,
                    ],
                    schema=schema,
                )
            )
    publish(tmp, dest)
    print(dest, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("sources", nargs="+", choices=["layercake", "geonames", "old"])
    for source in parser.parse_args().sources:
        if source == "layercake":
            download(
                "https://data.openstreetmap.us/layercake/addresses.parquet", LAYERCAKE
            )
        elif source == "geonames":
            geonames()
        else:
            with ThreadPoolExecutor(3) as pool:
                list(pool.map(old, OLD))
