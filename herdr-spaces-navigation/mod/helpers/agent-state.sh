#!/bin/sh
# Prints what a Claude Code agent is working through, for its card (cards/agent.js
# parseAgentState reads it), and exits:
#   @session <id> <profile folder> <cwd>
#   @transcript <session file>
#   @task <task file, on one line>                                  per <profile>/tasks/<id>/*.json
#   @sub <agent id> <jsonl mtime s> <meta birth s> <meta, on one line>  per subagent
#
# Usage: agent-state.sh <pid of the claude process> <profile folder> [profile folder ...]
# The first profile with sessions/<pid>.json is the agent's. Only small files are read here: the
# session record, the task files and the subagents' meta files, never the conversation.
# Exit: 0 = printed, 1 = no session for that process.

pid=$1
case "$pid" in '' | *[!0-9]*) exit 1 ;; esac
shift
found=
for dir in "$@"; do
  if [ -f "$dir/sessions/$pid.json" ]; then found=$dir; break; fi
done
[ -n "$found" ] || exit 1
dir=$found
record=$(tr -d '\n' < "$dir/sessions/$pid.json")
id=$(printf %s "$record" | sed -n 's/.*"sessionId":[[:space:]]*"\([^"]*\)".*/\1/p')
case "$id" in '' | *[!0-9a-zA-Z-]*) exit 1 ;; esac
cwd=$(printf %s "$record" | sed -n 's/.*"cwd":[[:space:]]*"\([^"]*\)".*/\1/p')
echo "@session $id $dir $cwd"

proj=
for f in "$dir"/projects/*/"$id".jsonl; do
  if [ -f "$f" ]; then echo "@transcript $f"; proj=${f%/*}; break; fi
done

for t in "$dir/tasks/$id"/*.json; do
  [ -f "$t" ] && printf '@task %s\n' "$(tr -d '\n' < "$t")"
done

[ -n "$proj" ] || exit 0
for m in "$proj/$id/subagents"/agent-*.meta.json; do
  [ -f "$m" ] || continue
  a=${m##*/agent-}
  a=${a%.meta.json}
  j=${m%.meta.json}.jsonl
  wrote=$(stat -c %Y "$j" 2>/dev/null || stat -c %Y "$m")
  born=$(stat -c %W "$m" 2>/dev/null)
  case "$born" in '' | 0 | -* | *[!0-9]*) born=$(stat -c %Y "$m") ;; esac
  printf '@sub %s %s %s %s\n' "$a" "$wrote" "$born" "$(tr -d '\n' < "$m")"
done
exit 0
