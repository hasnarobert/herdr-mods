// A stand-in for herdr-core's socket, for helpers/type-into.py and codex-type.py: JSON-RPC lines on a unix socket
// (hello, terminal.get, terminal.read), one terminal whose screen and status a test sets, and what
// the fake `hc attach` (fake-hc/) reports typed into it (`fake.typed` notifications). `onTyped`
// plays the program (Claude, or fake-codex.js): it sees every chunk and may change the screen or write a settings file.
import { createServer } from "node:net";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export async function fakeCore({ terminal = "t9", app = "claude-code", status = "idle", cols = 120, rows = 40, screen = "", onTyped = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "ul-core-"));
  const path = join(dir, "core.sock");
  const state = { screen, status, typed: Buffer.alloc(0), calls: [], attached: null };
  const socks = new Set();
  const server = createServer((sock) => {
    socks.add(sock);
    sock.on("close", () => socks.delete(sock));
    let buf = "";
    sock.on("data", (d) => {
      buf += d.toString("utf8");
      let i;
      while ((i = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line.trim()) continue;
        const msg = JSON.parse(line);
        state.calls.push(msg.method);
        const reply = (result) => sock.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result }) + "\n");
        const fail = (kind) => sock.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, error: { code: -32000, message: kind, data: { kind } } }) + "\n");
        if (msg.method === "hello") reply({ generation: 1, version: "0.1.18", core: { id: "fake", name: "fake" }, framed: false, methods: [], features: [] });
        else if (msg.method === "terminal.get") {
          if (msg.params.terminal !== terminal) fail("not_found");
          else reply({ address: terminal, state: "live", cols, rows, status: state.status ? { app, state: state.status } : null, foreground: { pid: 4242, name: "claude", argv: ["claude"], cwd: "/x" } });
        } else if (msg.method === "terminal.read") reply({ text: typeof state.screen === "function" ? state.screen() : state.screen, complete: true, how: "screen" });
        else if (msg.method === "fake.attached") state.attached = msg.params;
        else if (msg.method === "fake.typed") {
          const bytes = Buffer.from(msg.params.data, "base64");
          state.typed = Buffer.concat([state.typed, bytes]);
          onTyped?.(state, bytes.toString("latin1"));
        } else fail("unknown_method");
      }
    });
  });
  await new Promise((resolve) => server.listen(path, resolve));
  let closed = false;
  return {
    path,
    state,
    /** Everything typed so far, bytes as latin1 (so \x1b, \x13, \r show as they are). */
    typed: () => state.typed.toString("latin1"),
    /** Stops the server and drops its connections; a second call does nothing. */
    close: () => {
      if (closed) return;
      closed = true;
      for (const s of socks) s.destroy();
      server.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}
