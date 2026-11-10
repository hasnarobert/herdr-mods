#!/bin/sh
# Keeps what Claude Code's status line received (its JSON about one session: model, effort,
# context, ...) where the Herdr bar reads it: ~/.local/state/claude-statusline/<session id>.json.
# No conversation text is in it.
#
# Usage: printf '%s' "$input" | save-status.sh <session id>
# Called by ~/.claude/statusline-command.sh, which both Claude profiles use. Never fails the
# status line: it always exits 0. HERDR_STATUS_DIR moves the folder (tests).

id=$1
case "$id" in '' | *[!0-9a-zA-Z-]*) exit 0 ;; esac
dir=${HERDR_STATUS_DIR:-$HOME/.local/state/claude-statusline}
file="$dir/$id.json"

# A session seen for the first time: forget the ones not seen for a week.
if [ ! -f "$file" ]; then
  mkdir -p "$dir" 2>/dev/null || exit 0
  find "$dir" -maxdepth 1 -name '*.json' -mtime +6 -delete 2>/dev/null
fi

# Whole or not at all: the bar may read it at any moment.
tmp="$dir/.$id.$$"
if cat >"$tmp" 2>/dev/null; then mv -f "$tmp" "$file" 2>/dev/null; fi
rm -f "$tmp" 2>/dev/null
exit 0
