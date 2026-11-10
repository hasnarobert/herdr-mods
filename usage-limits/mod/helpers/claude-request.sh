#!/bin/sh
# Asks the claude CLI one control request and prints its reply (one `control_response` JSON line).
#
# Usage: claude-request.sh <profile folder> get_usage|initialize
#   get_usage   the account's limits (5-hour, weekly, per model)
#   initialize  what the CLI offers this account: its models and their effort levels
#
# Runs your own `claude` CLI briefly with the profile folder as CLAUDE_CONFIG_DIR (~/.claude,
# ~/.claude-<work>), so the account signed in there answers; an empty folder keeps the CLI's own
# default. Only that profile's own settings load (--setting-sources user), never a project's, as
# claude-<work> does in $HOME. `--safe-mode` keeps hooks, MCP servers and customizations out. It
# reads no tokens or credential files, sends no prompt and starts no turn.
# Approach credit: jmalicki/herdr-mod-ai-usage (MIT).
#
# Exit: 0 = printed the reply, 127 = claude CLI not found, 1 = unknown request or no reply in 15 s.
# Override the binary with HERDR_USAGE_CLAUDE_BIN.

case "$2" in
  get_usage) request='{"subtype":"get_usage","skip_behaviors":true}' ;;
  initialize) request='{"subtype":"initialize"}' ;;
  *) exit 1 ;;
esac

CLAUDE=$(command -v "${HERDR_USAGE_CLAUDE_BIN:-claude}" 2>/dev/null) || exit 127
if [ -n "$1" ]; then
  CLAUDE_CONFIG_DIR=$1
  export CLAUDE_CONFIG_DIR
fi

dir=$(mktemp -d "${TMPDIR:-/tmp}/herdr-claude-request.XXXXXX") || exit 1
out="$dir/out"
mkfifo "$dir/in" || { rm -rf "$dir"; exit 1; }

"$CLAUDE" -p --safe-mode --setting-sources user --no-session-persistence \
  --input-format stream-json --output-format stream-json --verbose \
  <"$dir/in" >"$out" 2>/dev/null &
pid=$!
exec 3>"$dir/in"
printf '{"type":"control_request","request_id":"herdr-usage-limits","request":%s}\n' "$request" >&3

i=0
while [ "$i" -lt 75 ]; do
  if grep -q '"control_response"' "$out" 2>/dev/null; then break; fi
  kill -0 "$pid" 2>/dev/null || break
  sleep 0.2
  i=$((i + 1))
done
exec 3>&-
kill "$pid" 2>/dev/null
wait "$pid" 2>/dev/null

status=1
if grep -m1 '"control_response"' "$out"; then status=0; fi
rm -rf "$dir"
exit $status
