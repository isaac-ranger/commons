#!/usr/bin/env bash
# The type check, held to the engine's own source (engine/src).
# `bun run check` reads the whole program: tools/, interaction/ and the tests ride in through imports, and together they
# are red at about 400 errors, so it can't be a gate yet. This runs the same
# check and fails only for an error in engine/src, which is at zero. The rest is printed as a count, so it isn't hidden.
# Exit: 0 engine/src clean · 1 an error in engine/src (printed) · 3 can't tell: the check didn't run, or its own setup is wrong.
set -uo pipefail
cd "$(dirname "$0")/../engine" || exit 3
out=$(bun node_modules/typescript/bin/tsc --noEmit --pretty false 2>&1); rc=$?
total=$(grep -c 'error TS' <<<"$out")
if [ "$rc" -ne 0 ] && [ "$total" -eq 0 ]; then echo "$out" | tail -5; echo "the type check didn't run (rc $rc), so engine/src is unknown"; exit 3; fi
# An error with no file in front of it is about the project itself ("error TS18003: No inputs were found", a bad option):
# then nothing was checked, however clean the rest looks. That is the fault this gate exists for.
unlocated=$(grep -E '^(error TS|[^(]*tsconfig[^(/]*\.json\([0-9,]+\): error TS)' <<<"$out") # and one on the config file itself (TS5023, an unknown option)
if [ -n "$unlocated" ]; then echo "$unlocated"; echo "the type check's own setup is wrong, so engine/src is unknown"; exit 3; fi
mine=$(grep -E '^src/.*error TS' <<<"$out")
if [ -n "$mine" ]; then
  n=$(grep -c . <<<"$mine")
  echo "$mine"
  echo "engine/src: $n type error(s). (Outside it: $((total - n)), not gated.)"
  exit 1
fi
echo "engine/src: 0 type errors. (Outside it: $total, not gated.)"
