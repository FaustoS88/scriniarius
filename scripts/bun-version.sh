#!/bin/sh
# Prints the bun version the Dockerfiles pin, which CI installs too, and fails unless they all pin the same one
set -eu
cd "$(dirname "$0")/.."
set -- $(sed -n 's/^FROM oven\/bun:\([0-9.]*\)-.*/\1/p' backend/Dockerfile frontend/Dockerfile | sort -u)
[ $# -eq 1 ] || { echo "the Dockerfiles must pin one bun version, they pin: ${*:-none}" >&2; exit 1; }
echo "$1"
