"""One line of results.tsv from a run's scores. Pairs are by population / evenly.

A file written outside work/ is lost in the cloud, so `record.sh` has this print the lines there and adds them here."""
from datetime import datetime
from zoneinfo import ZoneInfo


def row(name, run, when):
    best = run["last"]
    pair = lambda kind, column: "/".join(f"{x:.1f}" for x in best[kind][column])
    return {
        "time": datetime.fromtimestamp(when, ZoneInfo("America/Los_Angeles")).strftime("%H:%M"), "name": name, "change": run["config"]["note"], "seed": run["config"]["seed"],
        "minutes": f"{run['minutes']:.1f}", "steps": run["steps"], "mean": f"{best['mean']['kept']:.2f}", "mean of average": f"{run['.average']['mean']['kept']:.2f}",
        "read": f"{best['mean']['read']:.2f}", **{f"{k} {c}": pair(k, c) for k in ("latin", "other", "typo") for c in ("kept", "read")}, "latin found": pair("latin", "found"),
        "weight KB": round(run["kilobytes"]), "verdict": "", "other found": pair("other", "found"), "known latin read": pair("known latin", "read"), "gpu": run["gpu"].replace("NVIDIA ", ""),
    }  # fmt: skip


if __name__ == "__main__":  # python record.py   ->   a line for each work/<run>.json
    import json

    from data import WORK

    for path in sorted(WORK.glob("*.json"), key=lambda p: p.stat().st_mtime):
        run = json.loads(path.read_text())
        if "steps" in run and ".average" in run:
            print("ROW", *row(path.stem, run, path.stat().st_mtime).values(), sep="|", flush=True)
