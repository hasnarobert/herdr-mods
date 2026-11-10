#!/bin/sh
# Prints one line of numbers about the session a process is running, and exits:
#   tokens=N calls=N compactions=N [lastTrigger=auto lastPre=N lastPost=N] config=<profile folder>
#
# Usage: session.sh claude <pid of the agent in the terminal> [profile folder ...]
# Each profile folder (~/.claude, ~/.claude-<work>) is looked in for the process's session; the
# one that has it is printed as config=. Without folders: CLAUDE_CONFIG_DIR, else ~/.claude.
#
# Session files hold the whole conversation. Only numbers leave this script.
# Text in them is JSON-escaped, so \"type\" can't match the "type" looked for here.
# Calls are the person's messages: Claude's "last-prompt" marker repeats within a turn.
#
# Exit: 0 = printed, 1 = no session found for that process (never a guess).

app=$1
pid=$2
case "$pid" in '' | *[!0-9]*) exit 1 ;; esac
shift 2
[ $# -gt 0 ] || set -- "${CLAUDE_CONFIG_DIR:-$HOME/.claude}"

# The number after "key": in a line, 0 if there is none.
NUM='function num(s, k,   p) {
  p = "\"" k "\":[0-9]+"
  if (!match(s, p)) return 0
  return substr(s, RSTART + length(k) + 3, RLENGTH - length(k) - 3) + 0
}'

claude() {
  for dir in "$@"; do
    [ -f "$dir/sessions/$pid.json" ] && break
  done
  [ -f "$dir/sessions/$pid.json" ] || exit 1
  id=$(sed -n 's/.*"sessionId":"\([^"]*\)".*/\1/p' "$dir/sessions/$pid.json")
  case "$id" in '' | *[!0-9a-zA-Z-]*) exit 1 ;; esac
  for file in "$dir"/projects/*/"$id".jsonl; do
    [ -f "$file" ] || exit 1
    awk -v config="$dir" "$NUM"'
      /"type":"user"/ && /"isSidechain":false/ && !/"isMeta":true/ && !/"isCompactSummary":true/ && !/"type":"tool_result"/ { calls++ }
      /"subtype":"compact_boundary"/ {
        compactions++
        pre = num($0, "preTokens"); post = num($0, "postTokens"); tokens = post
        trigger = match($0, /"trigger":"[a-z]+"/) ? substr($0, RSTART + 11, RLENGTH - 12) : ""
      }
      /"type":"assistant"/ && /"isSidechain":false/ {
        u = index($0, "\"usage\":{")
        if (u) {
          s = substr($0, u)
          # With server tools, usage adds up every request of the turn: the last one is the context.
          i = index(s, "\"iterations\":[")
          if (i) {
            t = substr(s, i)
            while ((i = index(t, "{\"input_tokens\":")) > 0) { s = substr(t, i); t = substr(t, i + 1) }
          }
          n = num(s, "input_tokens") + num(s, "cache_creation_input_tokens") + num(s, "cache_read_input_tokens")
          if (n > 0) tokens = n
        }
      }
      END {
        if (!tokens) exit 1
        printf "tokens=%d calls=%d compactions=%d", tokens, calls, compactions
        if (compactions) printf " lastTrigger=%s lastPre=%d lastPost=%d", trigger, pre, post
        printf " config=%s\n", config
      }' "$file"
    exit $?
  done
}

case "$app" in
  claude) claude "$@" ;;
  *) exit 1 ;;
esac
