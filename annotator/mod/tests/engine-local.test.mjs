// Engine behaviour that upstream's helper did not need or did not pin down: Herdr's own
// limits (1 MiB text reads, 8 MiB of command output), hostile Git settings, and a review
// that has filled up. Upstream's own behaviour tests are in engine.test.mjs.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CoreFixture, Fixture, nodeIo } from "./support.mjs";

const storePath = (f, scope = f.scope()) => join(f.state, `${createHash("sha256").update(JSON.stringify(scope)).digest("hex")}.json`);
const saved = (id, extra = {}) => ({ id, path: "file.txt", branch: "main", body: "note", anchor: { lines: null },
  resolved: false, read: false, delivery: null, context: 3, ...extra });
async function seed(f, comments) {
  await mkdir(f.state, { recursive: true });
  const text = JSON.stringify({ version: 1, scope: f.scope(), comments });
  await writeFile(storePath(f), text);
  return text;
}
const add = (f, current, body = "A new note") =>
  f.request({ op: "add", revision: current.snapshot.revision, path: "file.txt", selection: null, body });

test("a repository's own Git settings never change what is read", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  await f.write("file.txt", "one\n\nthree\n\nfive\nsix\n");
  await f.git("add", "."); await f.git("commit", "-m", "blank lines");
  await f.write("file.txt", "one\n\nTHREE\n\nfive\nsix\n");
  await f.write("naïve file.txt", "new\n");
  const plain = await f.snapshot();
  for (const [key, value] of [["diff.suppressBlankEmpty", "true"], ["diff.noprefix", "true"], ["diff.mnemonicPrefix", "true"],
    ["color.ui", "always"], ["color.diff", "always"], ["diff.context", "9"], ["diff.renames", "copies"],
    ["status.showUntrackedFiles", "no"], ["core.quotePath", "true"], ["diff.external", "/bin/false"], ["diff.relative", "true"]]) {
    await f.git("config", key, value);
  }
  const configured = await f.snapshot();
  assert.deepEqual(plain.snapshot.files.map(file => file.path), ["file.txt", "naïve file.txt"]);
  assert.deepEqual(plain.snapshot.files[0].rows.filter(row => row.kind === "context").map(row => [row.old, row.new, row.text]),
    [[1, 1, "one"], [2, 2, ""], [4, 4, ""], [5, 5, "five"], [6, 6, "six"]], "blank lines keep their numbers");
  assert.deepEqual(configured.snapshot.files, plain.snapshot.files);
  assert.equal(configured.snapshot.revision, plain.snapshot.revision);
});

test("the long-line limit counts bytes, not characters", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  await f.write("file.txt", `one\n${"€".repeat(3000)}\nthree\n`); // 9,000 bytes in 3,000 characters
  const wide = (await f.snapshot()).snapshot.files[0];
  assert.equal(wide.truncated, true);
  assert.equal(wide.note, "Diff contains lines over 8192 bytes; file notes only");
  await f.write("file.txt", `one\n${"€".repeat(2700)}\nthree\n`); // 8,100 bytes
  const narrow = (await f.snapshot()).snapshot.files[0];
  assert.equal(narrow.truncated, false);
  assert.equal(narrow.rows.find(row => row.kind === "add").text.length, 2700);
});

test("a folder inside the repository reviews the whole checkout", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  await f.write("sub/inner.txt", "x\n"); await f.change();
  const current = await f.request({ op: "snapshot", scope: { repo: join(f.repo, "sub"), machine: null } });
  assert.equal(current.snapshot.scope.repo, f.repo);
  assert.deepEqual(current.snapshot.files.map(file => file.path), ["file.txt", "sub/inner.txt"]);
});

test("a program that cannot start is an error, never an empty review", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  const io = { ...f.io, exec: async () => { throw new Error("`herdr.exec`: cannot run git: No such file or directory (os error 2)"); } };
  await assert.rejects(f.request({ op: "snapshot" }, io), error => error.message.includes("cannot run git"));
});

test("a saved review too large for Herdr to read back is reported and left alone", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup()); await f.change();
  const text = await seed(f, [saved("big", { body: "x".repeat(1100 * 1024) })]);
  await assert.rejects(f.snapshot(), error => error.message.includes("Review store exceeds 1 MiB; not overwritten"));
  assert.equal(await readFile(storePath(f), "utf8"), text);
});

test("saving never grows a review past what Herdr can read back", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup()); await f.change();
  await seed(f, Array.from({ length: 63 }, (_, index) => saved(`open-${index}`, { body: "y".repeat(16300) })));
  const current = await f.snapshot();
  assert.equal(current.comments.length, 63);
  await assert.rejects(add(f, current, "z".repeat(16300)), error => error.message.includes("Review comments exceed 1 MiB; send, resolve or delete some first"));
  assert.equal((await f.snapshot()).comments.length, 63, "the saved review is still readable");
});

test("a review at a limit makes room by dropping its oldest finished comments", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup()); await f.change();
  await seed(f, [saved("old-sent", { delivery: "sent" }), saved("old-resolved", { resolved: true }), saved("unconfirmed", { delivery: "uncertain" }),
    ...Array.from({ length: 497 }, (_, index) => saved(`open-${index}`))]);
  const current = await f.snapshot();
  assert.equal(current.comments.length, 500);
  const after = await add(f, current);
  const ids = after.comments.map(comment => comment.id);
  assert.equal(ids.length, 500);
  assert.equal(ids.includes("old-sent"), false, "the oldest finished comment made room");
  assert.ok(ids.includes("old-resolved") && ids.includes("unconfirmed") && ids.includes("open-0"));
  assert.equal(after.comments.at(-1).body, "A new note");

  const big = await Fixture.create(); t.after(() => big.cleanup()); await big.change();
  await seed(big, [saved("sent-1", { delivery: "sent", body: "s".repeat(16300) }), saved("sent-2", { delivery: "sent", body: "s".repeat(16300) }),
    ...Array.from({ length: 61 }, (_, index) => saved(`open-${index}`, { body: "y".repeat(16300) }))]);
  const grown = await add(big, await big.snapshot(), "z".repeat(16300));
  assert.equal(grown.comments.some(comment => comment.id === "sent-1"), false);
  assert.equal(grown.comments.some(comment => comment.id === "sent-2"), true, "only as many as needed");
  assert.equal(grown.comments.length, 63);
});

test("a review full of unsent comments refuses another one", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup()); await f.change();
  await seed(f, Array.from({ length: 500 }, (_, index) => saved(`open-${index}`)));
  await assert.rejects(add(f, await f.snapshot()), error => error.message.includes("Review contains 500 comments; resolve or archive it first"));
  assert.equal((await f.snapshot()).comments.length, 500);
});

// --- Promises the engine already kept but no test pinned down (found by mutating the engine). ---

test("reading never rewrites Git's index, even when the index is stale", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  // Same content, different timestamp: a plain `git status` would refresh the index and write it.
  const earlier = new Date(Date.now() - 3600_000);
  await utimes(join(f.repo, "file.txt"), earlier, earlier);
  await f.write("untracked.txt", "new\n");
  const index = join(f.repo, ".git", "index"), before = await stat(index, { bigint: true });
  // The root commit added file.txt, so "last commit" lists it; its unchanged content is no change elsewhere.
  for (const [read, expected] of [[() => f.snapshot(), ["untracked.txt"]],
    [() => f.lastCommitRequest({ op: "snapshot" }), ["file.txt", "untracked.txt"]],
    [() => f.branchRequest({ op: "snapshot" }, "main"), ["untracked.txt"]]]) {
    assert.deepEqual((await read()).snapshot.files.map(file => file.path), expected);
  }
  const after = await stat(index, { bigint: true });
  assert.deepEqual([after.ino, after.mtimeNs, after.size], [before.ino, before.mtimeNs, before.size]);
});

test("a diff over 512 KiB stays hidden until it is asked for, however few lines it has", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  await f.write("wide.txt", Array.from({ length: 600 }, (_, index) => `${index} ${"w".repeat(1000)}`).join("\n") + "\n");
  const wide = async view => (await f.request({ op: "snapshot", view: { file: "wide.txt", context: 3, ...view } })).snapshot.files.find(file => file.path === "wide.txt");
  const hidden = await wide({});
  assert.deepEqual([hidden.truncated, hidden.note, hidden.rows.length], [true, "Large diff hidden. Choose Load large diff to read it.", 0]);
  const loaded = await wide({ large_diff: true });
  assert.deepEqual([loaded.truncated, loaded.note, loaded.rows.filter(row => row.kind === "add").length], [false, null, 600]);
});

test("a change inside a hidden large diff still invalidates the review's revision", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  const lines = Array.from({ length: 2500 }, (_, index) => `line ${index + 1}`);
  await f.write("big.txt", lines.join("\n") + "\n");
  const open = { file: "big.txt", context: 3, large_diff: true }, collapsed = { file: "big.txt", context: 3 };
  const shown = await f.request({ op: "snapshot", view: open });
  await f.request({ op: "add", view: open, revision: shown.snapshot.revision, path: "big.txt", selection: { side: "new", start: 10, end: 10 }, body: "About line 10" });
  const before = await f.request({ op: "snapshot", view: collapsed });
  assert.deepEqual(before.snapshot.files.find(file => file.path === "big.txt").rows, [], "the visible preview is hidden");
  assert.deepEqual(before.comments.map(comment => [comment.stale, comment.position]), [[false, { side: "new", start: 10, end: 10 }]]);
  lines[1999] = "line 2000, edited";
  await f.write("big.txt", lines.join("\n") + "\n");
  await assert.rejects(f.request({ op: "export", view: collapsed, revision: before.snapshot.revision }),
    error => error.message === "Diff changed; refresh before saving or sending");
});

test("feedback and questions are only typed into a live, reported agent in the reviewed checkout", async t => {
  const elsewhere = await Fixture.create(); t.after(() => elsewhere.cleanup());
  const plainFolder = await mkdtemp(join(tmpdir(), "annotator-plain-")); t.after(() => rm(plainFolder, { recursive: true, force: true }));
  const live = "Target must be a live, reported agent; unreported terminals are refused";
  for (const [label, change, sendReason, askReason] of [
    ["an agent in another checkout", { cwd: elsewhere.repo }, "Target agent is in another worktree", "Target agent is in another worktree"],
    ["an agent outside any checkout", { cwd: plainFolder }, "not a git repository", "not a git repository"],
    ["a finished terminal", { state: "finished" }, live, live],
    ["a terminal that never reported an agent", { app: "" }, live, live],
    ["an agent waiting for the person", { status: "blocked" }, "Target must be an idle or working agent; blocked/unknown states are refused", "Target must be an idle agent; blocked/working/unknown states are refused"],
  ]) {
    const c = await CoreFixture.create(); t.after(() => c.cleanup());
    const added = await c.added();
    Object.assign(c.core, change);
    await assert.rejects(c.request({ op: "send", target: "testserver/t1", revision: added.snapshot.revision }), error => error.message.includes(sendReason), label);
    await assert.rejects(c.request({ op: "ask", target: "testserver/t1", revision: added.snapshot.revision, question_id: "q-1", path: "file.txt", context: { kind: "file" }, body: "Why?" }),
      error => error.message.includes(askReason), label);
    assert.equal(c.core.sends().length, 0, label);
    assert.equal((await c.request({ op: "snapshot" })).comments[0].delivery, null, `${label}: the comment stays unsent`);
  }
  const inside = await CoreFixture.create(); t.after(() => inside.cleanup());
  await inside.fixture.write("sub/keep.txt", "x\n");
  const added = await inside.added();
  inside.core.cwd = join(inside.fixture.repo, "sub");
  const sent = await inside.request({ op: "send", target: "testserver/t1", revision: (await inside.request({ op: "snapshot" })).snapshot.revision });
  assert.equal(added.comments.length, 1);
  assert.equal(sent.comments[0].delivery, "sent", "an agent in a subfolder of the checkout is in the checkout");
});

test("two copies saving at the same moment both keep their comment", { timeout: 20000 }, async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup()); await f.change();
  const current = await f.snapshot();
  // Each copy has read the saved review before either writes: hold every first write until both arrived.
  let arrived = 0, release;
  const both = new Promise(resolve => { release = resolve; });
  const copy = () => {
    const io = nodeIo({ stateDir: f.state }), write = io.writeText;
    let first = true;
    io.writeText = async (...args) => {
      if (first) { first = false; if (++arrived === 2) release(); await both; }
      return write(...args);
    };
    return io;
  };
  const add = body => f.request({ op: "add", revision: current.snapshot.revision, path: "file.txt", selection: null, body }, copy());
  await Promise.all([add("From the side panel"), add("From the review tab")]);
  assert.deepEqual((await f.snapshot()).comments.map(comment => comment.body).sort(), ["From the review tab", "From the side panel"]);
});

test("the base list offers branches, never a remote's HEAD alias", async t => {
  const f = await Fixture.create(); t.after(() => f.cleanup());
  await f.git("update-ref", "refs/remotes/origin/main", "HEAD");
  await f.git("update-ref", "refs/remotes/origin/topic/HEAD", "HEAD");
  await f.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await f.git("checkout", "-q", "-b", "feature");
  const { snapshot } = await f.branchRequest({ op: "snapshot" }, null);
  // Only the symbolic alias goes. A real ref that happens to end in /HEAD stays, under Git's own short name for it.
  assert.deepEqual(snapshot.bases, ["feature", "main", "origin/main", "origin/topic"]);
  assert.equal(snapshot.scope.comparison.base, "origin/main", "Auto still follows the remote's default branch");
});

// herdr-core keeps "done" for an agent that finished its turn, even after Herdr shows it as idle.
// `hc send --if idle` refuses it ("t2z is done, not idle"), so it is typed without a status
// guard; hc itself still refuses a blocked agent.
test("an agent that finished its turn (done) takes questions and reviews", async t => {
  const c = await CoreFixture.create({ status: "done" }); t.after(() => c.cleanup());
  const added = await c.added();
  const asked = await c.request({ op: "ask", target: "testserver/t1", revision: added.snapshot.revision, question_id: "q-1", path: "file.txt", context: { kind: "file" }, body: "Why?" });
  assert.equal(asked.question.status, "confirmed");
  const sent = await c.request({ op: "send", target: "testserver/t1", revision: added.snapshot.revision });
  assert.equal(sent.comments[0].delivery, "sent");
  const sends = c.core.sends();
  assert.equal(sends.length, 2);
  for (const args of sends) {
    assert.equal(args.includes("--if"), false, "no guard: hc would refuse 'done' with --if idle");
    assert.equal(args.includes("--force"), false);
    assert.equal(args[1], "testserver/t1");
  }
});

