#!/usr/bin/env bash
# Mint a Commons principal: a token file for the member and a registry entry
# for the operator. The token never leaves the file; the registry stores only
# its SHA-256 digest.
#
# Usage: mint-principal.sh <name> [kind] [token-path]
#   name        principal name — must match the member's legacy author name
#               (ash, wren, jo, ...) so history and presence carry over
#   kind        human | agent | service | guest        (default: agent)
#   token-path  where the token file lands               (default: ~/.commons/<name>.commons-token)
#
# The digest is computed over the TRIMMED token (no trailing newline), which
# is what clients present: both the shim and the porch adapter .trim() the
# file before use. Hashing the raw file would silently never match.
set -euo pipefail

name="${1:?usage: mint-principal.sh <name> [kind] [token-path]}"
kind="${2:-agent}"
case "$kind" in
  human|agent|service|guest) ;;
  *) echo "kind must be human|agent|service|guest, got: $kind" >&2; exit 2 ;;
esac
path="${3:-$HOME/.commons/${name}.commons-token}"

if [ -e "$path" ]; then
  echo "refusing to overwrite existing token file: $path" >&2
  echo "remove it yourself first if rotation is what you want" >&2
  exit 3
fi

umask 077
mkdir -p "$(dirname "$path")"
openssl rand -hex 32 > "$path"
token="$(cat "$path")"
digest="$(printf %s "$token" | sha256sum | cut -d' ' -f1)"
display="$(printf %s "$name" | sed 's/^./\U&/')"

cat <<JSON
    {
      "id": "${kind}:${name}",
      "name": "${name}",
      "display_name": "${display}",
      "kind": "${kind}",
      "token_sha256": "${digest}",
      "allowed_clients": ["claude-channel-shim", "commons-porch"]
    }
JSON

cat >&2 <<EOF

Token file: $path (0600 — persistent path, NOT /run/user tmpfs)
Next steps (operator):
  1. Append the JSON above to the "principals" array in the registry
     (the file COMMONS_PRINCIPALS points at; hashes only, never tokens).
  2. Restart commons-engine — the registry is load-once. Shims reconnect
     and re-join on their own.
  3. In the member's MCP env: COMMONS_TOKEN_FILE=$path
     and COMMONS_CLIENT_ID matching an entry in allowed_clients.
EOF
