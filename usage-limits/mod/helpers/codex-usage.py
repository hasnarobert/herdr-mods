#!/usr/bin/env python3
"""Codex's token use on this machine, for the status bar (mods/usage-limits providers/codex.js),
summed from Codex's own session logs: each response writes a `token_usage_record` line (its
tokens and when), and each turn a `token_count` event with the limits Codex was sent. Nothing is
asked of Codex or OpenAI, and no credentials are read: only rollout-*.jsonl files are opened.

Usage: python3 -I codex-usage.py [<Codex home, default ~/.codex>] [--now <epoch s>]
Prints one JSON line:
  {"today": {"input", "cached", "output", "responses"}, "week": {…},
   "since": {"today": <local midnight>, "week": <now - 7 days>},
   "limits": <the last rate_limits Codex was sent> | null, "limitsAt": <epoch s> | null}
Exits 127 when there is no Codex home (Codex isn't set up for this user).

- Today starts at local midnight; the week is the last 7 days.
- Logs under sessions/ and archived_sessions/ not written since the week began are skipped.
- A response is counted once by its id: a forked session's log repeats its parent's history.
- Lines that aren't JSON (a half-written last line) are skipped.
"""
import argparse
import json
import os
import sys
import time
from datetime import datetime

sys.dont_write_bytecode = True
WEEK = 7 * 86400
FIELDS = (("input", "input_tokens"), ("cached", "cached_input_tokens"), ("output", "output_tokens"))


def epoch(stamp):
    try:
        return datetime.fromisoformat(str(stamp).replace("Z", "+00:00")).timestamp()
    except ValueError:
        return None


def logs(home, since):
    """The rollout logs written since `since`, under sessions/ and archived_sessions/."""
    for top in ("sessions", "archived_sessions"):
        for root, _dirs, files in os.walk(os.path.join(home, top)):
            for name in files:
                if not (name.startswith("rollout-") and name.endswith(".jsonl")):
                    continue
                path = os.path.join(root, name)
                try:
                    if os.stat(path).st_mtime >= since:
                        yield path
                except OSError:
                    pass


def tally():
    return {"input": 0, "cached": 0, "output": 0, "responses": 0}


def add(sums, usage):
    for key, field in FIELDS:
        value = usage.get(field)
        if isinstance(value, (int, float)):
            sums[key] += int(value)
    sums["responses"] += 1


def main(argv=None):
    ap = argparse.ArgumentParser(description="Codex's token use on this machine, from its session logs.")
    ap.add_argument("home", nargs="?", default=os.path.expanduser("~/.codex"))
    ap.add_argument("--now", type=float, default=None)
    args = ap.parse_args(argv)
    if not os.path.isdir(args.home):
        return 127
    now = args.now if args.now is not None else time.time()
    today = datetime.fromtimestamp(now).astimezone().replace(hour=0, minute=0, second=0, microsecond=0).timestamp()
    week = now - WEEK
    out = {"today": tally(), "week": tally(), "since": {"today": int(today), "week": int(week)}, "limits": None, "limitsAt": None}
    seen = set()
    limits_at = None
    for path in logs(args.home, week):
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                for line in f:
                    if '"token_usage_record"' not in line and '"token_count"' not in line:
                        continue
                    try:
                        msg = json.loads(line)
                    except ValueError:
                        continue
                    if not isinstance(msg, dict):
                        continue
                    payload = msg.get("payload") or {}
                    at = epoch(msg.get("timestamp"))
                    if at is None:
                        continue
                    if msg.get("type") == "token_usage_record" and isinstance(payload.get("usage"), dict):
                        rid = payload.get("response_id")
                        if rid in seen:
                            continue
                        if rid:
                            seen.add(rid)
                        if at >= week:
                            add(out["week"], payload["usage"])
                        if at >= today:
                            add(out["today"], payload["usage"])
                    elif msg.get("type") == "event_msg" and payload.get("type") == "token_count" and isinstance(payload.get("rate_limits"), dict):
                        if limits_at is None or at > limits_at:
                            limits_at, out["limits"] = at, payload["rate_limits"]
        except OSError:
            continue
    out["limitsAt"] = int(limits_at) if limits_at is not None else None
    print(json.dumps(out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
