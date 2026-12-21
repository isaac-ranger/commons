#!/usr/bin/env bash
# A trial house: the world, the talk, the page and the door, each on a port of its own with a store of its own, and a made-up cast.
# The starter is tools/house.ts (the same on Linux, a Mac and Windows); this keeps its old name for the tests and the pages that use it.
#
#   tools/trial-house.sh up     --dir DIR [--port BASE]    start the four; prints where each is, and how a person and an agent come in
#   tools/trial-house.sh key NAME --dir DIR [--port BASE]  a one-time link that makes one browser NAME's (someone of the cast)
#   tools/trial-house.sh status --dir DIR                  which of the four are running
#   tools/trial-house.sh down   --dir DIR                  stop the four it started (by their recorded process ids, nothing else)
exec bun "$(cd "$(dirname "$0")" && pwd)/house.ts" trial "$@"
