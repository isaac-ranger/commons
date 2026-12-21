#!/usr/bin/env bash
# Runs the house's world (engine/) for building against: an empty world, its own principals with throwaway tokens, and its own port
# (18897, or COMMONS_SANDBOX_PORT), state in COMMONS_SANDBOX_DIR. The program is tools/house.ts (its cast writer: writeSandboxCast).
exec bun "$(cd "$(dirname "$0")" && pwd)/house.ts" sandbox "$@"
