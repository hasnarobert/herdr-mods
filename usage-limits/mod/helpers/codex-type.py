#!/usr/bin/env python3
"""Changes a Codex session's model and reasoning effort, or compacts it, the way a person at its
keyboard would, for the status bar's menus (mods/usage-limits, main.js `send`).

Usage: python3 -I codex-type.py --terminal t7 --kind switch --model "GPT-6.3-Astra" --effort xhigh
       python3 -I codex-type.py --terminal t7 --kind compact
Prints one JSON line and exits 0:
  {"ok": true, "shown": …, "saved": false, "ms": {…}}
  {"ok": false, "reason": "gone" | "blocked" | "unknown" | "draft" | "attach" | "core", "message": …}

Codex (checked on 0.175) takes no model or effort after /model: it opens a picker of three pages,
"Select Model and Effort", "Select Reasoning Level for <model>" and, behind its "More reasoning…"
row, "Advanced Reasoning" (Max, Ultra). Its hint line says what keys do on the highlighted row:
"enter select" picks a model or opens "More reasoning…"; on an effort, "enter default" SAVES it as
the default for new sessions (config.toml) and "s session" applies it to this session only. The
lists wrap around. Esc goes back a page; on the empty prompt it starts "edit previous message".

So, as a viewer of the terminal (type-into.py's Core and Viewer; its docstring says why not
`hc send`):
- Only at Codex's prompt: not while it works (it refuses some commands then, and a refused /model
  would stay in the box) or asks something, and only with the prompt empty (its placeholder shown).
  Codex has no stash, so a draft means nothing is pressed at all.
- /model is typed and submitted once Codex's popup offers exactly /model. Each page is read before
  each key; the highlight is moved one row at a time and read again; the model is picked with
  Enter, "More reasoning…" opened with Enter only where the hint says "enter select", and the effort
  applied with `s` only where the hint says "s session". Enter is never pressed on an effort.
- Anything unexpected backs out with Esc, one per page open, read after each, never on the prompt;
  text it typed and Codex didn't take is deleted again.
- Done once Codex says "Model changed to … for this session only" ("saved" would say it changed
  the default; it can't, as only `s` is pressed).
"""
import argparse
import importlib.util
import json
import os
import re
import sys
import time

sys.dont_write_bytecode = True  # no __pycache__ in the mod's folder (Herdr reloads the mod on any file there)
_spec = importlib.util.spec_from_file_location("type_into", os.path.join(os.path.dirname(os.path.abspath(__file__)), "type-into.py"))
_typist = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(_typist)
Core, CoreError, Viewer, AttachError = _typist.Core, _typist.CoreError, _typist.Viewer, _typist.AttachError
socket_path, look_until = _typist.socket_path, _typist.look_until

UP, DOWN, ENTER, ESC, BACKSPACE, SESSION = b"\x1b[A", b"\x1b[B", b"\r", b"\x1b", b"\x7f", b"s"

PROMPT_MARKS = ("›", "»")
# The prompt shows one of these while it is empty.
PLACEHOLDERS = ("Ask Codex to do anything", "Ask a follow-up question")
PAGES = (
    ("models", re.compile(r"^\s*Select Model and Effort\s*$")),
    ("efforts", re.compile(r"^\s*Select Reasoning Level for (.+?)\s*$")),
    ("advanced", re.compile(r"^\s*Advanced Reasoning\s*$")),
)
ROW = re.compile(r"^(›| ) (\d+)\. (.+?)(?:\s{2,}.*)?$")
HINT = re.compile(r"^\s*(enter \w+ · .*esc back)\s*$")
TAGS = re.compile(r"(?:\s*\((?:current|default)\))+$")
# After `s`, 0.175 says "… for this session only"; its strings also hold "… for this conversation".
CHANGED = re.compile(r"^• Model changed to (.+?)( for this (?:session only|session|conversation))?\s*$")
MORE = "More reasoning…"
# Codex's names for the efforts (models_cache.json's ids); Max and Ultra are behind "More reasoning…".
LABELS = {"none": "None", "minimal": "Minimal", "low": "Low", "medium": "Medium", "high": "High",
          "xhigh": "Extra high", "max": "Max", "ultra": "Ultra"}
ADVANCED = ("max", "ultra")

TYPE_WAIT = 1.5   # s for Codex to show what was typed, and its popup
PAGE_WAIT = 2.0   # s for a page to open
MOVE_WAIT = 1.0   # s for the highlight to move
BACK_WAIT = 0.8   # s for Esc to close a page
MAX_MOVES = 60


# ---- what the screen says ----

def picker(screen):
    """The /model page open at the bottom of the screen, or None:
    {"kind": "models" | "efforts" | "advanced", "model": <efforts page's model> | None,
     "rows": [{"n", "name", "on", "current"}], "hint": str, "more": bool}."""
    lines = str(screen or "").split("\n")
    for i in range(len(lines) - 1, -1, -1):
        for kind, title in PAGES:
            m = title.match(lines[i])
            if not m:
                continue
            page = {"kind": kind, "model": m.group(1) if kind == "efforts" else None, "rows": [], "hint": "", "more": False}
            for line in lines[i + 1:]:
                h = HINT.match(line)
                if h:
                    page["hint"] = h.group(1)
                    break
                if line.strip() in ("↓", "↑"):
                    page["more"] = True
                r = ROW.match(line)
                if r:
                    raw = r.group(3).strip()
                    page["rows"].append({"n": int(r.group(2)), "name": TAGS.sub("", raw), "on": r.group(1) == "›",
                                         "current": "(current)" in raw})
            return page
    return None


def prompt(screen):
    """What Codex's prompt holds: "" when empty (its placeholder shows), the text, or None when there
    is no prompt on screen (a picker is open). The prompt is the last line starting with its mark:
    › (» while the effort is Ultra, on 0.175)."""
    if picker(screen):
        return None
    for line in reversed(str(screen or "").split("\n")):
        if line[:1] in PROMPT_MARKS:
            text = line[1:].strip()
            return "" if text in PLACEHOLDERS else text
    return None


def command_ready(screen, command):
    """The prompt holds exactly `command` and Codex's popup offers it highlighted (Enter runs it)."""
    if prompt(screen) != command:
        return False
    offered = re.compile(r"^[›»] " + re.escape(command) + r"\s{2,}\S")
    return any(offered.match(l) for l in str(screen or "").split("\n"))


def changes(screen):
    """Codex's "Model changed to …" lines: [{"text": "<slug> <effort>", "session": this conversation only}]."""
    out = []
    for line in str(screen or "").split("\n"):
        m = CHANGED.match(line)
        if m:
            out.append({"text": m.group(1), "session": bool(m.group(2))})
    return out


def blocked_reason(status, kind):
    """Why nothing can be typed now, or None. `status` is Codex's (idle, done, working, blocked);
    `kind` "switch" or "compact". The same words as the bar's menus (lib/codex-session.js)."""
    if status == "blocked":
        return "Codex is asking you something in that session. Answer it first."
    if status not in ("idle", "done", "working"):
        return "This session isn't reporting its state, so nothing is typed into it."
    if status == "working":
        return "Codex is working. The model, effort and compaction change once it stops."
    return None


# ---- pressing keys, reading the screen after each ----

class Abort(Exception):
    pass


def on_row(page):
    return next((r for r in page["rows"] if r["on"]), None)


def choose(viewer, read, screen, kind, target):
    """Moves the highlight of the `kind` page to the row named `target`, one row at a time, reading
    the page after each move. → the screen with it highlighted. Abort when it isn't listed."""
    start = None
    for _ in range(MAX_MOVES):
        page = picker(screen)
        if not page or page["kind"] != kind:
            raise Abort(f"Codex's {kind} page closed unexpectedly.")
        on = on_row(page)
        if on is None:
            raise Abort("No row is highlighted on Codex's page.")
        if on["name"] == target:
            return screen
        if start is None:
            start = on["name"]
        elif on["name"] == start:
            raise Abort(f"Codex doesn't offer {target} there.")
        want = next((r for r in page["rows"] if r["name"] == target), None)
        if want is None and not (page["more"] or kind == "models"):
            raise Abort(f"Codex doesn't offer {target} there.")
        key = UP if want is not None and want["n"] < on["n"] else DOWN
        if want is not None:
            start = None  # it is in sight: walking straight to it, no lap to count
        viewer.write(key)
        before = (on["n"], on["name"])

        def moved(s):
            p = picker(s)
            o = on_row(p) if p else None
            return p is None or p["kind"] != kind or (o is not None and (o["n"], o["name"]) != before)

        screen = look_until(read, moved, MOVE_WAIT)
        if not moved(screen):
            raise Abort("Codex's highlight didn't move.")
    raise Abort(f"Codex doesn't offer {target} there.")


def press_where(viewer, read, screen, key, says, then):
    """Presses `key` only if the page's hint has `says`, then waits for `then(screen)`."""
    page = picker(screen)
    if not page or says not in page["hint"]:
        raise Abort(f"Codex's page doesn't offer \"{says}\" there, so nothing was chosen.")
    viewer.write(key)
    screen = look_until(read, then, PAGE_WAIT)
    if not then(screen):
        raise Abort("Codex didn't go on to the next page.")
    return screen


def type_command(viewer, read, command):
    """Types `command` into the empty prompt and waits for Codex's popup to offer it. → the screen."""
    viewer.write(command.encode())
    screen = look_until(read, lambda s: command_ready(s, command), TYPE_WAIT)
    if not command_ready(screen, command):
        take_back(viewer, read, screen, command)
        raise Abort(f"Codex didn't take {command} as a command.")
    return screen


def take_back(viewer, read, screen, command):
    """Deletes what of `command` sits in the prompt (and only that)."""
    text = prompt(screen)
    if text and command.startswith(text):
        viewer.write(BACKSPACE * len(text))
        look_until(read, lambda s: prompt(s) == "", TYPE_WAIT)


def back_out(viewer, read, screen, command):
    """Esc while a page of the picker is open, one at a time; the command deleted if still typed."""
    for _ in range(4):
        if picker(screen) is None:
            break
        viewer.write(ESC)
        before = screen
        screen = look_until(read, lambda s: s != before, BACK_WAIT)
        screen = look_until(read, lambda s: False, 0.1)  # let the page settle
    else:
        screen = read()
    if picker(screen) is None:
        take_back(viewer, read, screen, command)


def switch(viewer, read, model, effort):
    """→ (shown, saved)."""
    if effort not in LABELS:
        raise Abort(f"Codex has no effort called {effort}.")
    label = LABELS[effort]
    before = changes(read())
    type_command(viewer, read, "/model")
    viewer.write(ENTER)
    screen = look_until(read, lambda s: (picker(s) or {}).get("kind") == "models", PAGE_WAIT)
    if (picker(screen) or {}).get("kind") != "models":
        take_back(viewer, read, screen, "/model")
        raise Abort("Codex didn't open its model list.")
    screen = choose(viewer, read, screen, "models", model)
    screen = press_where(viewer, read, screen, ENTER, "enter select",
                         lambda s: (p := picker(s)) is not None and p["kind"] == "efforts" and p["model"] == model)
    if effort in ADVANCED:
        screen = choose(viewer, read, screen, "efforts", MORE)
        screen = press_where(viewer, read, screen, ENTER, "enter select", lambda s: (picker(s) or {}).get("kind") == "advanced")
        screen = choose(viewer, read, screen, "advanced", label)
    else:
        screen = choose(viewer, read, screen, "efforts", label)
    page = picker(screen)
    if not page or "s session" not in page["hint"]:
        raise Abort("Codex's page doesn't offer \"s session\" there, so nothing was chosen.")
    viewer.write(SESSION)
    screen = look_until(read, lambda s: picker(s) is None and len(changes(s)) > len(before), PAGE_WAIT)
    after = changes(screen)
    if picker(screen) is not None:
        raise Abort("Codex's picker didn't close.")
    new = after[len(before):] if len(after) > len(before) else []
    return bool(new), any(not c["session"] for c in new)


def compact(viewer, read):
    type_command(viewer, read, "/compact")
    viewer.write(ENTER)
    screen = look_until(read, lambda s: prompt(s) != "/compact", PAGE_WAIT)
    return prompt(screen) != "/compact"


def main(argv=None):
    ap = argparse.ArgumentParser(description="Changes a Codex session's model and effort, or compacts it, as a person would.")
    ap.add_argument("--terminal", required=True, help="the herdr-core terminal (t7)")
    ap.add_argument("--kind", choices=("switch", "compact"), default="switch")
    ap.add_argument("--model", default=None, help="the model's name as Codex lists it (GPT-6.3-Astra)")
    ap.add_argument("--effort", default=None, help="the effort's id (low, medium, high, xhigh, max, ultra)")
    args = ap.parse_args(argv)
    if args.kind == "switch" and not (args.model and args.effort):
        ap.error("a switch needs --model and --effort")
    t0 = time.monotonic()
    ms = lambda: round((time.monotonic() - t0) * 1000)
    timing = {}

    def done(result):
        result["ms"] = {**timing, "total": ms()}
        print(json.dumps(result))
        return 0

    try:
        core = Core(socket_path())
    except (OSError, CoreError, ValueError) as e:
        return done({"ok": False, "reason": "core", "message": f"herdr-core isn't answering ({e}), so nothing was typed."})
    try:
        try:
            term = core.call("terminal.get", {"terminal": args.terminal})
        except CoreError as e:
            return done({"ok": False, "reason": "gone", "message": f"{args.terminal} isn't a live terminal any more ({e})."})
        if term.get("state") != "live":
            return done({"ok": False, "reason": "gone", "message": f"The program in {args.terminal} has ended."})
        status = term.get("status") or {}
        if status.get("app") != "codex":
            return done({"ok": False, "reason": "unknown", "message": "That terminal isn't running Codex any more, so nothing was typed."})
        why = blocked_reason(status.get("state"), args.kind)
        if why:
            return done({"ok": False, "reason": "blocked", "message": why})

        def read():
            return str(core.call("terminal.read", {"terminal": args.terminal}).get("text") or "")

        text = prompt(read())
        if text is None:
            return done({"ok": False, "reason": "unknown", "message": "Codex isn't showing its prompt (a menu or a dialog is open), so nothing was typed."})
        if text:
            return done({"ok": False, "reason": "draft", "message": "There's text in Codex's prompt, and Codex can't put it aside, so nothing was typed."})

        try:
            viewer = Viewer(args.terminal, term["cols"], term["rows"])
        except AttachError as e:
            return done({"ok": False, "reason": "attach", "message": str(e)})
        timing["attached"] = ms()
        command = "/model" if args.kind == "switch" else "/compact"
        try:
            try:
                if args.kind == "switch":
                    shown, saved = switch(viewer, read, args.model, args.effort)
                else:
                    shown, saved = compact(viewer, read), False
            except Abort as e:
                back_out(viewer, read, read(), command)
                return done({"ok": False, "reason": "unknown", "message": f"{e} Nothing was changed."})
            timing["shown"] = ms()
            return done({"ok": True, "shown": shown, "saved": saved})
        finally:
            viewer.close()
    finally:
        core.close()


if __name__ == "__main__":
    sys.exit(main())
