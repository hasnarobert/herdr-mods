#!/usr/bin/env python3
"""Types one command into a Claude Code session the way a person at its keyboard would, for the
status bar's model, effort and compaction menus (mods/usage-limits, main.js `send`).

Usage: python3 -I type-into.py --terminal t7 --text "/effort high" [--kind switch|compact]
         [--confirm "Sonnet 5.5"] [--settings ~/.claude/settings.json] [--wait 2.5]
Prints one JSON line and exits 0:
  {"ok": true, "shown": …, "confirmed": …, "defaults": null | {"restored": …, …}, "ms": {…}}
  {"ok": false, "reason": "gone" | "blocked" | "unknown" | "draft" | "attach" | "core", "message": …}

Why not `hc send`: herdr-core types for an agent only once nobody has used the terminal for ~3 s
(keystrokes, and pointer movement over a full-screen Claude, both count), holds the text until
then, and delivers it whatever the box holds by then. A click on the bar is the person's own
input, so this goes the way the Herdr pane's keys go: as a viewer of the terminal. It asks the
core (JSON-RPC on its socket) for the session's status, size and screen, decides, attaches with
`hc attach` inside a pty of the terminal's exact size (the program sees no resize), types the
bytes, and watches the screen for Claude's reaction. Nothing waits for a pause; nothing is held.

What it does, in order:
- Status (the core's, as the program reported it): while Claude asks something, nothing is typed
  (it would answer the question); a compaction waits until Claude stops; model and effort go in
  while it works too (they apply from its next request; checked on 2.1.319).
- The prompt box on screen: Claude's ❯ line right under a rule. No box (a menu, a dialog) types
  nothing. Text in it is a draft or Claude's dim suggestion of a next prompt, which the screen
  can't tell apart: Ctrl+S (Claude's stash) is pressed. A draft gets stashed (`› stashed` shows
  above the box) and Claude brings it back after the command; a suggestion is dismissed or stays.
  Other text appearing means an older stash came back: it is stashed again and nothing typed.
  With a prompt stashed already, Ctrl+S would replace or restore it: nothing is pressed or typed.
- The command goes in as a bracketed paste (typing it would open Claude's command menu), then
  Enter. Done once Claude echoes it in the conversation (`❯ /effort high`); with --confirm, its
  "Switch model?" question for that model is answered Yes (Enter), a question about another model
  left alone.
- With --settings: Claude Code saves /model and /effort as the defaults for new sessions (`model`,
  `modelSettings.<model>.effortLevel` in that profile's settings.json). The file is read before
  typing and, once Claude has written it, those two keys are put back as they were, everything
  else left as Claude wrote it. The running session keeps its change (checked on 2.1.319).
"""
import argparse
import fcntl
import json
import os
import pty
import re
import select
import signal
import socket
import struct
import sys
import termios
import time

RULE = re.compile(r"^\s*─{8,}")
PROMPT = re.compile(r"^\s*❯")
# An empty box in a new session shows a dim suggestion; the screen text has no styles to tell it.
SUGGESTION = re.compile(r'^Try "[^"]*"$')
# Claude marks a stashed prompt (Ctrl+S) just above its box for as long as it is stashed.
STASHED = re.compile(r"›\s*stashed\b")
SWITCH_ASK = re.compile(r"^\s*Switch model\?\s*$")
SWITCH_YES = re.compile(r"^\s*❯\s*1\.\s*Yes, switch to (.+?)\s*$")
NBSP = " "

DEFAULT_KEYS = ("model", "modelSettings")  # what /model and /effort save in settings.json
CTRL_S, ENTER, DETACH = b"\x13", b"\r", b"\x1c"
LOOK_EVERY = 0.02   # s between looks at the screen
PASTE_GAP = 0.06    # s between the paste and Enter: Claude takes the paste first
STASH_WAIT = 0.3    # s for Claude to show what Ctrl+S did
ASK_WAIT = 1.2      # s for the "Switch model?" question after the echo (it may never come)
ANSWER_WAIT = 1.5   # s for the question to go after Enter


# ---- what the screen says (as lib/claude-session.js read it before) ----

def prompt_box(screen):
    """Claude Code's prompt box in the screen text: a ❯ line right under a rule, down to the next
    rule. → {"text", "stash"}: text is what the box shows ("" when empty, None when there is no
    box), typed or Claude's suggestion; stash is whether a prompt is stashed."""
    lines = str(screen or "").split("\n")
    for i in range(len(lines) - 1, 0, -1):
        if not PROMPT.match(lines[i]) or not RULE.match(lines[i - 1]):
            continue
        text = PROMPT.sub("", lines[i], count=1)
        j = i + 1
        while j < len(lines) and not RULE.match(lines[j]):
            text += "\n" + lines[j]
            j += 1
        text = text.replace(NBSP, " ").strip()
        above = "\n".join(lines[max(0, i - 3):i - 1])
        return {"text": "" if SUGGESTION.match(text) else text, "stash": bool(STASHED.search(above))}
    return {"text": None, "stash": False}


def confirm_switch(screen, name):
    """Claude's own "Switch model?" question (a conversation with history), Yes chosen, for `name`."""
    lines = str(screen or "").split("\n")
    if not any(SWITCH_ASK.match(l) for l in lines):
        return False
    return any((m := SWITCH_YES.match(l)) and m.group(1) == name for l in lines)


def echo_count(screen, text):
    """How often Claude's conversation shows `text` as a submitted command (❯ …), the box left
    out. A long command wraps, so its first 40 characters are matched."""
    start = str(text)[:40]
    lines = str(screen or "").split("\n")
    n = 0
    for i, l in enumerate(lines):
        if PROMPT.match(l) and not (i > 0 and RULE.match(lines[i - 1])):
            if PROMPT.sub("", l, count=1).replace(NBSP, " ").strip().startswith(start):
                n += 1
    return n


def blocked_reason(status, kind):
    """Why nothing can be typed now, or None. `status` is the program's (idle, done, working,
    blocked); `kind` "switch" (model, effort) or "compact". The same words as the bar's menus
    (lib/claude-session.js blockedReason)."""
    if status == "blocked":
        return "Claude is asking you something in that session. Answer it first."
    if status not in ("idle", "done", "working"):
        return "This session isn't reporting its state, so nothing is typed into it."
    if kind == "compact" and status == "working":
        return "Compaction waits until Claude stops working."
    return None


# ---- herdr-core, on its socket ----

class CoreError(Exception):
    def __init__(self, kind, message):
        super().__init__(message)
        self.kind = kind


class Core:
    """herdr-core's JSON-RPC: one message per line on its unix socket (`hc schema` documents it)."""

    def __init__(self, path):
        self.sock = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.sock.settimeout(3)
        self.sock.connect(path)
        self.file = self.sock.makefile("rwb", buffering=0)
        self.n = 0
        self.call("hello", {"generation": 1})

    def call(self, method, params):
        self.n += 1
        self.file.write((json.dumps({"jsonrpc": "2.0", "id": self.n, "method": method, "params": params}) + "\n").encode())
        while True:
            line = self.file.readline()
            if not line:
                raise CoreError("closed", "herdr-core closed the connection")
            msg = json.loads(line)
            if msg.get("id") != self.n:
                continue  # a notification
            if "error" in msg:
                e = msg["error"] or {}
                raise CoreError((e.get("data") or {}).get("kind") or "error", e.get("message") or "error")
            return msg.get("result")

    def close(self):
        try:
            self.sock.close()
        except OSError:
            pass


def socket_path():
    env = os.environ.get("HC_TERMINAL_SOCKET")
    if env:
        return env
    run = os.environ.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    return f"{run}/herdr-core/default.sock"


# ---- a viewer of the terminal: hc attach in a pty of its size ----

# What hc asks the terminal it runs in before attaching (colours, cell size, who it is), and the
# answers given: answered, it attaches at once instead of holding the keys while it waits.
QUERIES = (
    (b"\x1b]10;?", b"\x1b]10;rgb:e6e6/e6e6/e7e7\x1b\\"),
    (b"\x1b]11;?", b"\x1b]11;rgb:1717/1919/1d1d\x1b\\"),
    (b"\x1b]12;?", b"\x1b]12;rgb:e6e6/e6e6/e7e7\x1b\\"),
    (b"\x1b[16t", b"\x1b[6;20;10t"),
    (b"\x1b[c", b"\x1b[?62;22c"),
)
ESCAPES = re.compile(rb"\x1b\[[0-9;?>]*[@-~]|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)|\x1b[()][0-9A-Za-z]|\x1b[=>78HM]")


class AttachError(Exception):
    pass


class Viewer:
    """`hc attach <terminal>` in a pty of the terminal's own cols×rows: what is written to it is
    typed as the person's keys, with no waiting, and the program sees no resize."""

    def __init__(self, terminal, cols, rows, ready_timeout=0.6):
        pid, master = pty.fork()
        if pid == 0:
            try:
                fcntl.ioctl(0, termios.TIOCSWINSZ, struct.pack("HHHH", int(rows), int(cols), 0, 0))
                for k in ("HC_TERMINAL_ID", "HC_SCOPE"):  # not typing "from" a terminal
                    os.environ.pop(k, None)
                os.execvp("hc", ["hc", "attach", terminal])
            except OSError as e:
                os.write(2, f"hc: {e}\n".encode())
            os._exit(127)
        self.pid, self.master = pid, master
        self.output = b""   # what hc wrote to our pty, its queries taken out
        self.pending = b""  # a query cut by a read
        self.answered = 0
        self.exit = None
        self._ready(ready_timeout)

    def _ready(self, timeout):
        # Ready once hc has the keyboard (raw mode) and its queries are answered or it has painted.
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            self._pump(0.005)
            if self._exited() is not None:
                self._pump(0.05)
                raise AttachError(self._last_words() or f"hc attach ended (status {self.exit})")
            raw = not (termios.tcgetattr(self.master)[3] & termios.ICANON)
            if raw and (self.answered >= len(QUERIES) or self.output):
                return
        # Not sure it is ready; the keys queue in the pty if not.

    def _pump(self, timeout):
        """Reads what hc wrote, answering its queries."""
        try:
            r, _, _ = select.select([self.master], [], [], timeout)
            if not r:
                return
            data = os.read(self.master, 65536)
        except OSError:
            return
        buf = self.pending + data
        for q, a in QUERIES:
            if q in buf:
                os.write(self.master, a)
                buf = buf.replace(q, b"")
                self.answered += 1
        cut = buf.rfind(b"\x1b")
        tail = buf[cut:] if cut >= 0 else b""
        if tail and any(q.startswith(tail) for q, _ in QUERIES):
            self.pending, buf = tail, buf[:cut]
        else:
            self.pending = b""
        self.output += buf

    def _exited(self):
        if self.exit is None:
            try:
                pid, status = os.waitpid(self.pid, os.WNOHANG)
            except ChildProcessError:
                return self.exit
            if pid:
                self.exit = status
        return self.exit

    def _last_words(self):
        text = ESCAPES.sub(b"", self.output).decode("utf-8", "replace")
        lines = [l.strip() for l in text.splitlines() if l.strip()]
        return lines[-1] if lines else ""

    def write(self, data):
        os.write(self.master, data)

    def close(self):
        """Detaches (Ctrl+\\); hc slow to go is stopped. Either way the core drops the viewer."""
        try:
            os.write(self.master, DETACH)
        except OSError:
            pass
        end = time.monotonic() + 0.3
        while time.monotonic() < end and self._exited() is None:
            self._pump(0.02)
        if self._exited() is None:
            try:
                os.kill(self.pid, signal.SIGKILL)
                os.waitpid(self.pid, 0)
            except (ProcessLookupError, ChildProcessError):
                pass
        try:
            os.close(self.master)
        except OSError:
            pass


# ---- the saved defaults ----

def read_text(path):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read()
    except FileNotFoundError:
        return None


def put_back(path, old):
    """Puts the saved defaults (DEFAULT_KEYS) of `old` back into the settings at `path`, leaving
    everything else as Claude wrote it, written as Claude Code writes (2-space JSON, a newline).
    → whether the file was changed."""
    current = json.loads(read_text(path) or "{}")
    wanted = dict(current)
    for key in DEFAULT_KEYS:
        if key in old:
            wanted[key] = old[key]
        else:
            wanted.pop(key, None)
    if wanted == current:
        return False
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as f:
        f.write(json.dumps(wanted, indent=2, ensure_ascii=False) + "\n")
    os.replace(tmp, path)
    return True


def restore_defaults(path, snapshot, wait=2.0, settle=1.0):
    """Once Claude has written `path` (it saves /model and /effort as the defaults for new
    sessions), puts the defaults back as `snapshot` (the file before typing; None: no file) had
    them, and watches `settle` seconds longer for another write. → {"restored", …}."""
    end = time.monotonic() + wait
    while read_text(path) == snapshot:
        if time.monotonic() >= end:
            return {"restored": False, "reason": "unchanged"}
        time.sleep(0.05)
    old = json.loads(snapshot) if snapshot else {}
    restored, error = False, None
    end = time.monotonic() + settle
    while True:
        try:
            if put_back(path, old):
                restored = True
            error = None
        except (json.JSONDecodeError, OSError) as e:
            error = str(e)  # half-written: looked at again
        last = read_text(path)
        while time.monotonic() < end and read_text(path) == last and error is None:
            time.sleep(0.05)
        if time.monotonic() >= end:
            break
        if error is not None:
            time.sleep(0.05)
    if error is not None and not restored:
        return {"restored": False, "error": error}
    return {"restored": restored}


# ---- the whole thing ----

def look_until(read, done, timeout):
    """Reads the screen every LOOK_EVERY seconds until `done(screen)` or `timeout`. → the last screen."""
    end = time.monotonic() + timeout
    while True:
        s = read()
        if done(s) or time.monotonic() >= end:
            return s
        time.sleep(LOOK_EVERY)


def main(argv=None):
    ap = argparse.ArgumentParser(description="Types a command into a Claude Code session as a person would.")
    ap.add_argument("--terminal", required=True, help="the herdr-core terminal (t7)")
    ap.add_argument("--text", required=True, help="what to type and submit")
    ap.add_argument("--kind", choices=("switch", "compact"), default="switch")
    ap.add_argument("--confirm", default=None, help="a model's name: answer Claude's switch question for it")
    ap.add_argument("--settings", default=None, help="the profile's settings.json: put its saved defaults back after")
    ap.add_argument("--wait", type=float, default=2.5, help="seconds to wait for Claude to show the command")
    args = ap.parse_args(argv)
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
        why = blocked_reason((term.get("status") or {}).get("state"), args.kind)
        if why:
            return done({"ok": False, "reason": "blocked", "message": why})

        def read():
            return str(core.call("terminal.read", {"terminal": args.terminal}).get("text") or "")

        shown = read()
        box = prompt_box(shown)
        if box["text"] is None:
            return done({"ok": False, "reason": "unknown", "message": "Claude isn't showing its prompt box (a dialog or a menu is open), so nothing was typed."})
        if box["text"] and box["stash"]:
            return done({"ok": False, "reason": "draft", "message": "There's text in Claude's box and a prompt stashed already, so nothing was typed."})
        snapshot = read_text(args.settings) if args.settings else None

        try:
            viewer = Viewer(args.terminal, term["cols"], term["rows"])
        except AttachError as e:
            return done({"ok": False, "reason": "attach", "message": str(e)})
        timing["attached"] = ms()
        asked = echoed = confirmed = False
        try:
            if box["text"]:
                viewer.write(CTRL_S)
                shown = look_until(read, lambda s: (b := prompt_box(s))["text"] == "" or b["stash"], STASH_WAIT)
                after = prompt_box(shown)
                if not (after["text"] == "" or after["text"] == box["text"] or after["stash"]):
                    viewer.write(CTRL_S)  # an older stash came back: stashed again
                    return done({"ok": False, "reason": "draft", "message": "Stashing the box brought an older prompt back; it was stashed again and nothing was typed."})
            before = echo_count(shown, args.text)
            viewer.write(b"\x1b[200~" + args.text.encode() + b"\x1b[201~")
            time.sleep(PASTE_GAP)
            viewer.write(ENTER)
            timing["typed"] = ms()

            def reacted(s):
                nonlocal asked, echoed
                if args.confirm and confirm_switch(s, args.confirm):
                    asked = True
                if echo_count(s, args.text) > before:
                    echoed = True
                return asked or echoed

            look_until(read, reacted, args.wait)
            if args.confirm and echoed and not asked:
                look_until(read, reacted, ASK_WAIT)  # the question comes a moment later, or never
            if asked:
                viewer.write(ENTER)
                look_until(read, lambda s: not confirm_switch(s, args.confirm), ANSWER_WAIT)
                confirmed = True
            if asked or echoed:
                timing["shown"] = ms()
        finally:
            viewer.close()
        defaults = None
        if args.settings:
            try:
                defaults = restore_defaults(args.settings, snapshot)
            except (OSError, ValueError) as e:
                defaults = {"restored": False, "error": str(e)}
        return done({"ok": True, "shown": asked or echoed, "confirmed": confirmed, "defaults": defaults})
    finally:
        core.close()


if __name__ == "__main__":
    sys.exit(main())
