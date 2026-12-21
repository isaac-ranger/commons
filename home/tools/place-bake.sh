#!/usr/bin/env bash
# Place the picture pinned by this revision. Run as the reader of the house, including at install.
set -euo pipefail
here="$(cd "$(dirname "$0")/.." && pwd)"
web="$here/web"
# The store is the folder that holds the archives, each named by its checksum: the one given here, or COMMONS_V35_BAKE_STORE,
# or ~/.commons/art. Exit 3 means the archive simply isn't there yet; any other failure is something wrong with it.
store="${1:-${COMMONS_V35_BAKE_STORE:-$HOME/.commons/art}}"
read -r digest < "$here/bake.sha256"
[[ "$digest" =~ ^[0-9a-f]{64}$ ]] || { echo "Invalid house bake checksum" >&2; exit 1; }

exec 9<"$web"
flock 9
if [[ -s "$web/built/house/manifest.json" && -s "$web/thin/plates/plates.json" ]] && cmp -s "$here/bake.sha256" "$web/built/house/.v35-bake"; then exit 0; fi
scratch="$(mktemp -d "$web/.placing-bake.XXXXXX")"
trap 'rm -rf -- "$scratch"' EXIT
[[ -f "$store/$digest.tar" ]] || { echo "The house's picture isn't here yet: $store/$digest.tar. It is one of the release's files; put it in that folder, or name another with COMMONS_V35_BAKE_STORE." >&2; exit 3; }
cp --reflink=auto -- "$store/$digest.tar" "$scratch/house.tar"
(cd "$scratch" && printf '%s  house.tar\n' "$digest" | sha256sum --check --status) || { echo "The stored house bake differs from the revision's checksum" >&2; exit 1; }
tar --no-same-owner --no-same-permissions -xf "$scratch/house.tar" -C "$scratch" built/house thin/plates
[[ -s "$scratch/built/house/manifest.json" && -s "$scratch/thin/plates/plates.json" ]]
rm -f -- "$web/built/house/.v35-bake"  # a partial placement must be retried
# Old tabs may still ask for a file by hash. Publish the new files before their index.
for index in built/house/manifest.json thin/plates/plates.json; do
  dir=${index%/*}
  mkdir -p "$web/$dir"
  rsync -r --checksum --delay-updates --exclude='*.json' "$scratch/$dir/" "$web/$dir/"
  mv -fT -- "$scratch/$index" "$web/$index"
done
cp "$here/bake.sha256" "$scratch/placed"
mv -fT "$scratch/placed" "$web/built/house/.v35-bake"
