#!/usr/bin/env bash
# Place the figures a folder pins, beside the bodies.json that names them. Run as the reader of the house, including at install.
#
#   bash home/tools/place-figures.sh DIR [STORE]
#
# A figure (.glb, .vrm) is too big for git, so its folder keeps a pin and a store keeps the bytes, as with the house's picture
# (bake.sha256, place-bake.sh). DIR/figures.sha256 is the sha256 of STORE/<sha256>.tar, a tar with the figures at its top level.
# Only plain .glb and .vrm files from the tar's top level are placed: a tar can't replace the folder's records or point elsewhere.
set -euo pipefail
dir="$(cd "${1:?place-figures: which folder holds figures.sha256?}" && pwd)"
store="${2:-${COMMONS_V35_BAKE_STORE:-$HOME/.commons/art}}"   # as place-bake.sh: exit 3 means the archive isn't there yet
read -r digest _ < "$dir/figures.sha256"
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid figures checksum in $dir/figures.sha256" >&2; exit 1; }
if cmp -s "$dir/figures.sha256" "$dir/.figures-placed"; then exit 0; fi

scratch="$(mktemp -d "$dir/.placing-figures.XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
[[ -f "$store/$digest.tar" ]] || { echo "These figures aren't here yet: $store/$digest.tar. It is one of the release's files; put it in that folder, or name another with COMMONS_V35_BAKE_STORE." >&2; exit 3; }
cp --reflink=auto -- "$store/$digest.tar" "$scratch/figures.tar"
(cd "$scratch" && printf '%s  figures.tar\n' "$digest" | sha256sum --check --status) || { echo "The stored figures differ from the folder's checksum" >&2; exit 1; }
mkdir "$scratch/out"
tar --no-same-owner --no-same-permissions --touch -xf "$scratch/figures.tar" -C "$scratch/out"
rm -f -- "$dir/.figures-placed"  # a partial placement must be retried
placed=0
for f in "$scratch/out"/*.glb "$scratch/out"/*.vrm; do
  [[ -f "$f" && ! -L "$f" ]] || continue
  mv -fT -- "$f" "$dir/${f##*/}"; placed=$((placed + 1))
done
[[ $placed -gt 0 ]] || { echo "The stored figures tar has no .glb or .vrm at its top level" >&2; exit 1; }
cp "$dir/figures.sha256" "$scratch/placed"
mv -fT "$scratch/placed" "$dir/.figures-placed"
