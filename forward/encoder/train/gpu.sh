#!/bin/sh
# train/gpu.sh <out name> [key=value...]   Waits for its turn on the shared GPU, then trains.
cd "$(dirname "$0")/.."
name=$1; shift
exec lockf -k ../../data/gpu.lock .venv/bin/python -u train/train.py out="$name" "$@" >> "work/$name.log" 2>&1
