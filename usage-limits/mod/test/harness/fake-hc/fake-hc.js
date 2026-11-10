// A stand-in for `hc attach <t>` as helpers/type-into.py runs it, inside a pty: it asks its own
// terminal what hc asks (colours, cell size, who it is), puts it in raw mode, paints, and reports
// every key it is given to the fake core (fake-core.js) as `fake.typed`, until Ctrl+\ (detach).
// FAKE_HC_FAIL makes it fail at once with that message, as hc does for a terminal that is gone.
import { connect } from "node:net";

const [command, terminal] = process.argv.slice(2);
if (command !== "attach") {
  process.stderr.write(`fake hc: only attach, not ${command}\n`);
  process.exit(2);
}
if (process.env.FAKE_HC_FAIL) {
  process.stderr.write(`${process.env.FAKE_HC_FAIL}\n`);
  process.exit(1);
}

const sock = connect(process.env.HC_TERMINAL_SOCKET);
const notify = (method, params) => sock.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
// The replies to the queries below are not keys.
const REPLIES = /\x1b\]1[012];[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b\[6;\d+;\d+t|\x1b\[\?[\d;]*c/g;

sock.on("connect", () => {
  if (process.stdin.isTTY) process.stdin.setRawMode(true);
  notify("fake.attached", {
    terminal,
    cols: process.stdout.columns, rows: process.stdout.rows,
    env: { HC_TERMINAL_ID: process.env.HC_TERMINAL_ID ?? null, HC_SCOPE: process.env.HC_SCOPE ?? null, HC_TERMINAL_SOCKET: process.env.HC_TERMINAL_SOCKET ?? null },
  });
  process.stdout.write("\x1b]10;?\x1b\\\x1b]11;?\x1b\\\x1b]12;?\x1b\\\x1b[16t\x1b[c");
  process.stdout.write("\x1b[H\x1b[2Jfake paint\r\n");
  let buf = "";
  process.stdin.on("data", (d) => {
    buf += d.toString("latin1");
    buf = buf.replace(REPLIES, "");
    // Stop at a partial escape sequence: the rest of it comes with the next chunk.
    const tail = buf.lastIndexOf("\x1b");
    let hold = "";
    if (tail >= 0 && !/^\x1b(?:\[[0-9;?>]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\))/.test(buf.slice(tail))) {
      hold = buf.slice(tail);
      buf = buf.slice(0, tail);
    }
    const detach = buf.indexOf("\x1c");
    const keys = detach >= 0 ? buf.slice(0, detach) : buf;
    if (keys) notify("fake.typed", { data: Buffer.from(keys, "latin1").toString("base64") });
    buf = hold;
    if (detach >= 0) sock.end(() => process.exit(0));
  });
});
sock.on("error", (e) => { process.stderr.write(`fake hc: ${e.message}\n`); process.exit(1); });
