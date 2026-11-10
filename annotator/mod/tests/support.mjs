// Test support for the engine: a Node-backed `io` that behaves like Herdr's mod runtime
// (command output cut at 8 MiB, guarded atomic writes, 1 MiB text reads), throwaway git
// repositories, and a fake herdr-core. Nothing here talks to a real `hc` or a real agent.
import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, mkdir, readFile, writeFile, rename, rm, readdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { createEngine } from "../engine.js";

// Git must not read the developer's own configuration (signing, hooks, diff drivers).
process.env.GIT_CONFIG_GLOBAL = "/dev/null";
process.env.GIT_CONFIG_NOSYSTEM = "1";
process.env.GIT_TERMINAL_PROMPT = "0";

export const EXEC_CAP = 8 * 1024 * 1024;
export const TEXT_READ_CAP = 1024 * 1024;

function run(command, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(command, args, { cwd, maxBuffer: 512 * 1024 * 1024, encoding: "buffer" }, (error, stdout, stderr) => {
      if (error && typeof error.code !== "number") return reject(new Error(`cannot run ${command}: ${error.message}`));
      resolve({
        code: error ? error.code : 0,
        stdout: stdout.subarray(0, EXEC_CAP).toString("utf8"),
        stderr: stderr.subarray(0, EXEC_CAP).toString("utf8"),
      });
    });
  });
}

// One queue per path, shared by every io in this process, so a guarded write is atomic
// the way Herdr's `writeTextFile` is.
const writes = new Map();
function exclusive(path, work) {
  const next = (writes.get(path) ?? Promise.resolve()).then(work, work);
  writes.set(path, next.catch(() => {}));
  return next;
}

/** An `io` for `createEngine`, as NOTES.md describes it. `calls` records every exec. */
export function nodeIo({ stateDir, hc }) {
  const calls = [];
  return {
    calls,
    stateDir,
    async exec(command, args = [], options = {}) {
      calls.push({ command, args, on: options.on ?? null });
      return run(command, args, options.cwd);
    },
    hc: hc ?? (async () => ({ code: 2, stdout: "", stderr: "no herdr-core in this test\n" })),
    async readText(path) {
      let text;
      try { text = await readFile(path, "utf8"); }
      catch (error) { if (error.code === "ENOENT") return null; throw error; }
      if (Buffer.byteLength(text) > TEXT_READ_CAP) throw new Error("Text file exceeds 1 MiB");
      return text;
    },
    writeText(path, text, expected) {
      return exclusive(path, async () => {
        let current = null;
        try { current = await readFile(path, "utf8"); }
        catch (error) { if (error.code !== "ENOENT") throw error; }
        if (current !== expected) throw new Error("The file changed outside Herdr. Reload before saving; your draft is still here.");
        await mkdir(dirname(path), { recursive: true });
        const temp = `${path}.${randomUUID()}.tmp`;
        await writeFile(temp, text);
        await rename(temp, path);
      });
    },
    async ensureDir(path) { await mkdir(path, { recursive: true }); },
    sha256: text => createHash("sha256").update(text).digest("hex"),
    uuid: () => randomUUID(),
  };
}

/** A throwaway repository with one committed file, `file.txt` = "one\ntwo\nthree\n". */
export class Fixture {
  static async create({ commit = true } = {}) {
    const dir = await mkdtemp(join(tmpdir(), "annotator-test-"));
    const fixture = new Fixture(dir);
    await mkdir(fixture.repo);
    await fixture.git("init", "--initial-branch=main");
    await fixture.git("config", "user.name", "Test");
    await fixture.git("config", "user.email", "test@example.invalid");
    await fixture.write("file.txt", "one\ntwo\nthree\n");
    if (commit) { await fixture.git("add", "."); await fixture.git("commit", "-m", "baseline"); }
    return fixture;
  }

  constructor(dir) {
    this.dir = dir;
    this.repo = join(dir, "repo");
    this.state = join(dir, "state");
    this.io = nodeIo({ stateDir: this.state });
  }

  /** Runs git in the repository; throws with git's stderr on failure. Returns stdout. */
  async git(...args) {
    const result = await run("git", ["-C", this.repo, ...args]);
    if (result.code !== 0) throw new Error(`git ${args.join(" ")} failed (${result.code}): ${result.stderr}`);
    return result.stdout;
  }

  async write(path, text) {
    await mkdir(dirname(join(this.repo, path)), { recursive: true });
    await writeFile(join(this.repo, path), text);
  }
  read(path) { return readFile(join(this.repo, path), "utf8"); }
  remove(path) { return rm(join(this.repo, path), { recursive: true, force: true }); }

  scope() { return { repo: this.repo, machine: null }; }

  /** Like upstream's tests: every request goes through a fresh engine over the same state. */
  request(value, io = this.io) { return createEngine(io).handle({ ...value, scope: value.scope ?? this.scope() }); }
  snapshot() { return this.request({ op: "snapshot" }); }
  branchRequest(value, base) {
    return this.request({ ...value, scope: { ...this.scope(), comparison: { mode: "branch", base } } });
  }
  lastCommitRequest(value) {
    return this.request({ ...value, scope: { ...this.scope(), comparison: { mode: "last_commit", base: null } } });
  }

  change() { return this.write("file.txt", "one\nchanged\nthree\n"); }
  async add(selection) {
    const current = await this.snapshot();
    return this.request({ op: "add", revision: current.snapshot.revision, path: "file.txt", selection, body: "Please check this" });
  }

  /** The `.json` files in the state folder (review stores and question receipts). */
  async stateFiles() {
    try { return (await readdir(this.state)).filter(name => name.endsWith(".json")).map(name => join(this.state, name)); }
    catch (error) { if (error.code === "ENOENT") return []; throw error; }
  }

  cleanup() { return rm(this.dir, { recursive: true, force: true }); }
}

/**
 * A fake herdr-core for delivery tests. `get` reports one live agent in `cwd`; `send` honours
 * `--if <status>` against `sendStatus` and can be made to fail. Every call is logged.
 * The fields are plain and may be changed between requests.
 */
export function fakeCore({ cwd, status = "idle", sendStatus = null, failSend = false, app = "opencode", state = "live" }) {
  const core = {
    cwd, status, sendStatus, failSend, app, state,
    log: [],
    sends() { return core.log.filter(args => args[0] === "send"); },
    async hc(args) {
      core.log.push(args);
      if (args[0] === "get") {
        return { code: 0, stderr: "", stdout: JSON.stringify({ state: core.state, status: { state: core.status, app: core.app }, foreground: { cwd: core.cwd } }) };
      }
      if (args[0] === "send") {
        const actual = core.sendStatus ?? core.status, guard = args.includes("--if") ? args[args.indexOf("--if") + 1] : null;
        // Like hc: --if needs that exact status; without it, only a blocked program is refused.
        if (guard !== null ? guard !== actual : actual === "blocked") return { code: 3, stdout: "", stderr: "status changed; nothing typed\n" };
        if (core.failSend) return { code: 2, stdout: "", stderr: "disconnected\n" };
        return { code: 0, stderr: "", stdout: JSON.stringify({ turn: 1, started: true }) };
      }
      return { code: 2, stdout: "", stderr: "unsupported fake core command\n" };
    },
  };
  return core;
}

/**
 * Upstream's `FakeCore`: a changed checkout reviewed as machine "testserver", with a fake core.
 * Git still runs locally; the engine must pass `on: "testserver"` to every exec.
 */
export class CoreFixture {
  static async create(options = {}) {
    const fixture = await Fixture.create({ commit: true });
    await fixture.change();
    const core = fakeCore({ cwd: fixture.repo, ...options });
    return new CoreFixture(fixture, core);
  }

  constructor(fixture, core) {
    this.fixture = fixture;
    this.core = core;
    this.io = nodeIo({ stateDir: fixture.state, hc: core.hc });
  }

  scope() { return { repo: this.fixture.repo, machine: "testserver" }; }
  request(value) { return createEngine(this.io).handle({ ...value, scope: value.scope ?? this.scope() }); }

  /** A snapshot plus one saved file note ("Human note"); resolves with the add's response. */
  async added() {
    const current = await this.request({ op: "snapshot" });
    return this.request({ op: "add", revision: current.snapshot.revision, path: "file.txt", selection: null, body: "Human note" });
  }

  cleanup() { return this.fixture.cleanup(); }
}
