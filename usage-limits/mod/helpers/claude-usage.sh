#!/bin/sh
# Prints Claude Code's usage for one profile (one `control_response` JSON line) and exits.
#
# Usage: claude-usage.sh [profile folder]
# The `get_usage` request of claude-request.sh, which says what runs and what it reads.
# Exit: 0 = printed the reply, 127 = claude CLI not found, 1 = no reply in 15 s.
exec sh "$(dirname "$0")/claude-request.sh" "$1" get_usage
