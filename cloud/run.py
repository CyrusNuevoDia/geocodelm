"""Runs a command for this repo on Modal, so this machine stays free.

    cloud/run [gpu=A100] [cpu=4] [memory=16] [minutes=10] [note=...] -- 'node bench/score.ts forward/table/5mb'

The container has this repo's code as it is on disk now, at the same absolute path. `data/`, and every folder
named `work` or `dist`, live on a Modal volume instead: they persist, and all jobs share them. Anything written
elsewhere is lost. Fetch results with `cloud/get <path>`.

Each job first reserves its worst case (rate times minutes) in data/cloud/ledger.json, and is refused when that
could take the total past LIMIT. `cloud/run spent` prints the total.
"""
import fcntl, json, os, shutil, subprocess, sys, time
from contextlib import contextmanager
from pathlib import Path

import modal

LOCAL_REPO = Path(__file__).resolve().parent.parent
CONTAINER_REPO = Path("/workspace/geocodelm")
PLACE = "geocodelm"  # the Modal environment and the volume
LIMIT = 470.0  # dollars. The owner's budget is 500, and the rest is for storage, image builds and rounding.
CPU, MEMORY = 0.0473, 0.008  # dollars an hour, per core and per GiB, from `modal billing rates` on 2026-12-24
GPU = {"": 0, "T4": 0.54, "L4": 0.74, "A10G": 0.99, "L40S": 1.99, "A100": 2.19, "A100-80GB": 2.69, "RTX-PRO-6000": 3.39, "H100": 4.29, "B200": 7.49}
LEDGER = LOCAL_REPO / "data/cloud/ledger.json"

job = {"gpu": "", "cpu": "4", "memory": "16", "minutes": "10", "note": ""} | json.loads(os.environ.get("CLOUD_JOB", "{}"))

NODE = "https://nodejs.org/dist/v26.14.0/node-v26.14.0-linux-x64.tar.xz"
image = (
    modal.Image.debian_slim(python_version="3.12")
    .apt_install("curl", "xz-utils", "git", "clang-19", "lld-19", "brotli", "ripgrep", "fd-find", "jq", "procps", "zsh", "unzip", "time")
    .run_commands(
        f"curl -fsSL {NODE} | tar -xJ -C /usr/local --strip-components=1",
        "npm install -g workerd@1.20261216.1",
        # The build scripts look for Homebrew's clang.
        "mkdir -p /opt/homebrew/opt && ln -s /usr/lib/llvm-19 /opt/homebrew/opt/llvm",
        "for t in clang clang++ wasm-ld; do ln -sf /usr/lib/llvm-19/bin/$t /usr/local/bin/$t; done; ln -sf $(which fdfind) /usr/local/bin/fd",
    )
    .uv_pip_install("torch", "numpy", "pyarrow", "tokenizers", "safetensors", "brotli")
    .run_commands("npm install -g bun playwright", "playwright install --with-deps chromium")
    .env({"NODE_PATH": "/usr/local/lib/node_modules"})
    .add_local_dir(str(LOCAL_REPO), "/code", ignore=["data", ".git", "**/work", "**/dist", "**/node_modules", "**/.venv", "**/__pycache__", "**/*.dylib", "**/*.pt"])
)
app = modal.App("geocodelm", image=image)
volume = modal.Volume.from_name(PLACE, environment_name=PLACE, create_if_missing=True, version=2)


@app.function(
    gpu=job["gpu"] or None, cpu=float(job["cpu"]), memory=int(float(job["memory"]) * 1024),
    timeout=int(float(job["minutes"]) * 60), volumes={"/vol": volume}, max_containers=1, retries=0,
)
def work(command):
    repo, kept = CONTAINER_REPO, Path("/vol/tree")
    shutil.copytree("/code", repo)
    Path("/vol/data").mkdir(exist_ok=True)
    (repo / "data").symlink_to("/vol/data")
    for folder, names, _ in os.walk(kept):
        for name in [n for n in names if n in ("work", "dist")]:
            names.remove(name)
            link = repo / Path(folder, name).relative_to(kept)
            link.parent.mkdir(parents=True, exist_ok=True)
            link.symlink_to(Path(folder, name))
    try:
        return subprocess.run(["bash", "-c", command], cwd=repo).returncode
    finally:
        # Folders the command made afresh, or deleted and made again, are not links yet.
        for folder, names, _ in os.walk(repo):
            for name in [n for n in names if n in ("work", "dist")]:
                names.remove(name)
                made = Path(folder, name)
                if not made.is_symlink():
                    shutil.rmtree(kept / made.relative_to(repo), ignore_errors=True)
                    shutil.copytree(made, kept / made.relative_to(repo), symlinks=True)
        volume.commit()


@contextmanager
def ledger():
    LEDGER.parent.mkdir(parents=True, exist_ok=True)
    with open(LEDGER, "a+") as f:
        fcntl.flock(f, fcntl.LOCK_EX)
        f.seek(0)
        rows = json.loads(f.read() or "[]")
        yield rows
        f.seek(0)
        f.truncate()
        json.dump(rows, f, indent=0)


def main():
    if sys.argv[1:] == ["spent"]:
        with ledger() as rows:
            print(f"${sum(r['dollars'] for r in rows):.2f} of ${LIMIT:.0f}, {len(rows)} jobs, {sum(r['open'] for r in rows)} running (counted at their worst case)")
        return 0
    if "--" not in sys.argv:
        print(__doc__, file=sys.stderr)
        return 2
    cut = sys.argv.index("--")
    chosen, command = dict(a.split("=", 1) for a in sys.argv[1:cut]), " ".join(sys.argv[cut + 1 :])
    if set(chosen) - set(job) or chosen.get("gpu", "") not in GPU or not command:
        print(f"unknown option or empty command. Options: {', '.join(job)}. GPUs: {', '.join(filter(None, GPU))}", file=sys.stderr)
        return 2
    if chosen and "CLOUD_JOB" not in os.environ:  # the decorator above reads its settings when the file loads
        os.execve(sys.executable, [sys.executable, *sys.argv], os.environ | {"CLOUD_JOB": json.dumps(chosen)})
    rate = GPU[job["gpu"]] + float(job["cpu"]) * CPU + float(job["memory"]) * MEMORY
    started, worst = time.time(), rate * (float(job["minutes"]) + 1) / 60
    name = f"{started:.3f}-{os.getpid()}"
    with ledger() as rows:
        if sum(r["dollars"] for r in rows) + worst > LIMIT:
            print(f"refused: this job could cost ${worst:.2f}, which could pass the ${LIMIT:.0f} limit", file=sys.stderr)
            return 3
        rows.append({"id": name, "dollars": worst, "open": True, "gpu": job["gpu"], "note": job["note"], "command": command[:200]})
    for_you = Path(__file__).parent / "for" / job["note"]
    if job["note"] and for_you.exists() and started - for_you.stat().st_mtime < 2400:
        print(for_you.read_text(), file=sys.stderr)
    try:
        with modal.enable_output(), app.run(environment_name=PLACE):
            return work.remote(command)
    except modal.exception.ExecutionError as error:
        # Someone saved a file while the repo was being uploaded. Nothing has started yet, so starting over is safe.
        tries = int(os.environ.get("CLOUD_TRIES", 0))
        if "modified during build" not in str(error) or tries == 8:
            raise
    finally:
        spent = min(worst, rate * (time.time() - started) / 3600)
        with ledger() as rows:
            next(r for r in rows if r["id"] == name).update(dollars=spent, open=False, minutes=round((time.time() - started) / 60, 2))
        print(f"[about ${spent:.3f}, {time.time() - started:.0f} s]", file=sys.stderr)
    time.sleep(1 + tries)
    os.execve(sys.executable, [sys.executable, *sys.argv], os.environ | {"CLOUD_TRIES": str(tries + 1)})


if __name__ == "__main__":
    sys.exit(main())
