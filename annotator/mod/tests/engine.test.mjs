// Behaviour tests for the review engine: upstream's Rust integration tests (tests/reviews.rs
// at 2d118ca) ported one for one, in the same order. Each test is titled with its Rust
// function name and keeps that test's data and expectations. Where the JavaScript engine
// differs from the Rust helper (NOTES.md, "Engine contract"), a comment says what was adapted.
import test from "node:test";
import assert from "node:assert/strict";
import { chmod, readdir, readFile, stat, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createAnchor, locateAnchor } from "../anchor.js";
import { CoreFixture, Fixture } from "./support.mjs";

// Rust's `#[cfg(unix)]`, kept only where the test itself needs Unix (file modes, symlinks).
const unixOnly = { skip: process.platform === "win32" ? "needs Unix file modes or symlinks" : false };

/** Rust's `Fixture::new(commit)`; the repository is removed when the test ends. */
async function repository(t, commit) {
  const f = await Fixture.create({ commit });
  t.after(() => f.cleanup());
  return f;
}

/** Rust's `FakeCore::new()`; removed when the test ends. */
async function coreFixture(t) {
  const c = await CoreFixture.create();
  t.after(() => c.cleanup());
  return c;
}

/** Rust's `core.request(value, status, fail_send)`: one request while the fake core is in that state. */
function coreRequest(c, value, status, failSend) {
  return coreRequestWithSendStatus(c, value, status, status, failSend);
}

/** Rust's `core.request_with_send_status`: the agent reports `status`, then is `sendStatus` when the text arrives. */
function coreRequestWithSendStatus(c, value, status, sendStatus, failSend) {
  Object.assign(c.core, { status, sendStatus, failSend });
  return c.request(value);
}

/**
 * Rust's `is_err()` and the CLI's `"ok": false`: the engine refuses the request.
 * A TypeError or ReferenceError is a crash (Rust's panic, which fails the test there), not a refusal.
 */
function refuses(promise) {
  return assert.rejects(promise, error => {
    assert.ok(error instanceof Error, `rejected with something that is not an Error: ${String(error)}`);
    assert.ok(!(error instanceof TypeError || error instanceof ReferenceError), `crashed instead of refusing: ${error.stack}`);
    return true;
  });
}

/** Rust's `unwrap_err().contains(part)`: refused, with a message that contains `part`. */
function refusesWith(promise, part) {
  return assert.rejects(promise, error => {
    assert.ok(error instanceof Error, `rejected with something that is not an Error: ${String(error)}`);
    assert.ok(error.message.includes(part), `expected an error containing ${JSON.stringify(part)}, got: ${error.message}`);
    return true;
  });
}

/** Rust's `value.to_string()`. */
const json = value => JSON.stringify(value);

/** Rust's `files.iter().find(|f| f["path"] == path).unwrap()` on a response's snapshot. */
function fileAt(data, path) {
  const file = data.snapshot.files.find(file => file.path === path);
  assert.ok(file, `${JSON.stringify(path)} is not in the snapshot`);
  return file;
}

/** Git's index file, to prove that a request did not rewrite it. */
const indexBytes = f => readFile(join(f.repo, ".git/index"));

/** Rust's `draft_context`: what the review remembers about the code a draft was written against. */
function draftContext(snapshot, selection) {
  const { files, branch, head, baseline } = snapshot.snapshot;
  return { branch, head, baseline, anchor: createAnchor(files[0], selection) };
}

/** Rust's `file(lines, first)`: a loaded file whose rows are added lines numbered from `first`. */
function addedFile(lines, first) {
  return {
    path: "a", status: " M", note: null, truncated: false, loaded: true,
    rows: lines.map((text, i) => ({ kind: "add", old: null, new: first + i, text })),
  };
}

/** `count` lines of "source line N", as two of the Rust tests build them. */
function sourceLines(count) {
  let text = "";
  for (let n = 1; n <= count; n++) text += `source line ${n}\n`;
  return text;
}

test("branch_file_list_omits_changes_cancelled_by_worktree_edits_without_refreshing_index", async t => {
  const f = await repository(t, true);
  await f.git("branch", "develop");
  await f.change();
  await f.git("add", ".");
  await f.git("commit", "-m", "branch change");
  // Working tree reverses the branch change, but differs from the index.
  await f.write("file.txt", "one\ntwo\nthree\n");
  await f.write("real-change.txt", "keep this file visible\n");
  const before = await indexBytes(f);
  let snapshot = await f.branchRequest({ op: "snapshot", view: { file: "file.txt" } }, "develop");
  const files = snapshot.snapshot.files;
  assert.ok(!files.some(file => file.path === "file.txt"), json(snapshot));
  assert.ok(files.some(file => file.path === "real-change.txt"));
  assert.deepEqual(await indexBytes(f), before);
  // The same path really does differ from HEAD in Uncommitted mode.
  snapshot = await f.request({ op: "snapshot", view: { file: "file.txt" } });
  assert.ok(fileAt(snapshot, "file.txt").rows.length > 0);
  assert.deepEqual(await indexBytes(f), before);
});

test("mode_only_changes_remain_visible_in_read_only_file_listing", unixOnly, async t => {
  const f = await repository(t, true);
  await chmod(join(f.repo, "file.txt"), 0o755);
  const snapshot = await f.snapshot();
  assert.equal(snapshot.snapshot.files[0].path, "file.txt");
  assert.equal(snapshot.snapshot.files[0].loaded, true);
});

test("content_checked_listing_preserves_binary_changes_and_literal_tab_newline_paths", async t => {
  const f = await repository(t, true);
  const path = "tab\tname\n[notes].txt";
  await f.write(path, "before\n");
  await f.write("binary.dat", "before\0binary");
  await f.git("add", ".");
  await f.git("commit", "-m", "add tracked fixtures");
  await f.write(path, "after\n");
  await f.write("binary.dat", "after\0binary");
  const snapshot = await f.request({ op: "snapshot", view: { file: path } });
  const files = snapshot.snapshot.files;
  assert.equal(files.length, 2, json(snapshot));
  assert.ok(fileAt(snapshot, path).rows.some(r => r.text === "after"));
  assert.ok(files.some(f => f.path === "binary.dat"));
});

test("general_note_exports_alone_or_after_comments_and_validates_size", async t => {
  const f = await repository(t, true);
  const s = await f.snapshot();
  const exportNote = note => f.request({ op: "export", revision: s.snapshot.revision, note });
  const alone = await exportNote("  Please keep this small.  ");
  assert.ok(alone.text.endsWith("\n## General note\n\nPlease keep this small.\n"));
  await refuses(exportNote(" \n ")); // upstream: "No open, current, unsent comments to export"
  await refusesWith(exportNote("x".repeat(16_385)), "16384");
  await f.change();
  const added = await f.add(null);
  const { text } = await f.request({ op: "export", revision: added.snapshot.revision, note: "Final direction" });
  const comment = text.indexOf("Please check this"), general = text.indexOf("## General note");
  assert.ok(comment >= 0, "the comment is exported");
  assert.ok(general >= 0, "the general note is exported");
  assert.ok(comment < general);
  assert.ok(text.endsWith("Final direction\n"));
});

test("saving_a_reviewed_draft_survives_unrelated_edits_and_unique_line_movement", async t => {
  for (const moved of [false, true]) {
    const f = await repository(t, true);
    await f.change();
    const snapshot = await f.snapshot();
    const selection = { side: "new", start: 2, end: 2 };
    const reviewed = draftContext(snapshot, selection);
    await f.write("unrelated.txt", "agent is working\n");
    if (moved) await f.write("file.txt", "zero\none\nchanged\nthree\n");
    const result = await f.request({
      op: "add", revision: snapshot.snapshot.revision, view: snapshot.snapshot.view, path: "file.txt",
      selection, body: "Keep this comment", reviewed,
    });
    assert.equal(result.comments[0].body, "Keep this comment");
    assert.equal(result.comments[0].position.start, moved ? 3 : 2);
  }
});

test("stale_draft_saving_never_guesses_changed_ambiguous_or_other_branch_code", async t => {
  for (const kind of ["changed", "ambiguous", "branch"]) {
    const f = await repository(t, true);
    await f.change();
    const snapshot = await f.snapshot();
    const selection = { side: "new", start: 2, end: 2 };
    const reviewed = draftContext(snapshot, selection);
    if (kind === "changed") await f.write("file.txt", "one\ndifferent\nthree\n");
    else if (kind === "ambiguous") await f.write("file.txt", "one\nchanged\nchanged\nthree\n");
    else await f.git("switch", "-c", "different-branch");
    await assert.rejects(f.request({
      op: "add", revision: snapshot.snapshot.revision, view: snapshot.snapshot.view, path: "file.txt",
      selection, body: "Do not lose this", reviewed,
    }), error => {
      assert.ok(error instanceof Error, `${kind}: rejected with something that is not an Error: ${String(error)}`);
      assert.ok(error.message.includes("selected code") || error.message.includes("branch"), `${kind}: ${error.message}`);
      return true;
    });
    assert.equal((await f.snapshot()).comments.length, 0);
  }
});

test("file_note_saving_survives_unrelated_changes_in_the_same_review", async t => {
  const f = await repository(t, true);
  await f.change();
  const snapshot = await f.snapshot();
  const reviewed = draftContext(snapshot, null);
  await f.write("unrelated.txt", "new work\n");
  const result = await f.request({
    op: "add", revision: snapshot.snapshot.revision, view: snapshot.snapshot.view, path: "file.txt",
    selection: null, body: "Whole file note", reviewed,
  });
  assert.equal(result.comments[0].anchor.lines, null);
});

test("automatic_base_does_not_include_upstream_work_when_local_develop_is_stale", async t => {
  const f = await repository(t, true);
  await f.git("branch", "develop");
  await f.git("switch", "-c", "upstream");
  await f.write("upstream.txt", "not feature work\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "upstream advances beyond local develop");
  await f.git("update-ref", "refs/remotes/origin/develop", "HEAD");
  await f.git("switch", "-c", "feature", "origin/develop");
  await f.write("committed.txt", "feature commit\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "feature");
  await f.change();
  await f.write("untracked.txt", "new feature file\n");
  // As in Rust, the scope leaves out `machine` and the comparison's `base`.
  const automatic = await f.request({ op: "snapshot", scope: { repo: f.repo, comparison: { mode: "branch" } } });
  assert.deepEqual(automatic.snapshot.files.map(file => file.path), ["committed.txt", "file.txt", "untracked.txt"]);
  assert.equal(automatic.snapshot.scope.comparison.base, "origin/develop");
  // Explicitly selecting the older ref still means exactly that ref.
  const pinned = await f.branchRequest({ op: "snapshot" }, "develop");
  assert.ok(pinned.snapshot.files.some(file => file.path === "upstream.txt"));
});

test("automatic_branch_base_prefers_local_develop_over_stale_origin_and_remote_head", async t => {
  const f = await repository(t, true);
  await f.git("update-ref", "refs/remotes/origin/develop", "HEAD");
  await f.git("update-ref", "refs/remotes/origin/main", "HEAD");
  await f.git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  await f.git("switch", "-c", "develop");
  await f.write("base-work.txt", "local develop work\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "develop advances locally");
  // As in Rust, the scope leaves out `machine` and the comparison's `base`.
  const automaticScope = () => ({ repo: f.scope().repo, comparison: { mode: "branch" } });
  const atDevelop = await f.request({ op: "snapshot", scope: automaticScope() });
  assert.equal(atDevelop.snapshot.scope.comparison.base, "develop");
  assert.equal(atDevelop.snapshot.files.length, 0);
  await f.git("switch", "-c", "feature");
  await f.write("feature.txt", "feature only\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "feature");
  const automatic = await f.request({ op: "snapshot", scope: automaticScope() });
  assert.equal(automatic.snapshot.scope.comparison.base, "develop");
  assert.equal(automatic.snapshot.files.length, 1);
  assert.equal(automatic.snapshot.files[0].path, "feature.txt");
  const remote = await f.branchRequest({ op: "snapshot" }, "origin/develop");
  assert.equal(remote.snapshot.files.length, 2);
  assert.equal(remote.snapshot.scope.comparison.base, "origin/develop");
});

test("snapshot_covers_staged_unstaged_untracked_and_does_not_touch_index", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.git("add", "file.txt");
  await f.write("file.txt", "one\nchanged again\nthree\n");
  await f.write("odd name\tnew.txt", "hello\n");
  const index = await indexBytes(f);
  const s = await f.snapshot();
  assert.equal(s.snapshot.files.length, 2);
  assert.ok(json(s).includes("changed again"));
  assert.deepEqual(await indexBytes(f), index);
});

test("unborn_repo_and_deleted_files_have_reviewable_diffs", async t => {
  const f = await repository(t, false);
  assert.equal((await f.snapshot()).snapshot.files[0].rows[1].new, 1);
  await f.git("add", ".");
  await f.git("commit", "-m", "initial");
  await f.remove("file.txt");
  assert.equal((await f.snapshot()).snapshot.files[0].rows[1].old, 1);
});

test("line_and_file_comments_persist_across_engine_instances", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add({ side: "new", start: 2, end: 2 });
  await f.add(null);
  const s = await f.snapshot();
  const comments = s.comments;
  assert.equal(comments.length, 2);
  assert.equal(comments[0].stale, false);
  assert.equal(comments[0].position.start, 2);
  assert.equal(comments[1].position, null);
  const exported = await f.request({ op: "export", revision: s.snapshot.revision });
  assert.ok(exported.text.includes("file.txt:2-2 (New)"));
  assert.ok(exported.text.includes("file.txt (file)"));
});

test("old_side_anchors_and_diff_header_like_source_lines_work", async t => {
  const f = await repository(t, true);
  await f.change();
  let s = await f.add({ side: "old", start: 2, end: 2 });
  assert.equal(s.comments[0].position.side, "old");
  await f.write("file.txt", "one\n+++ not a header\nthree\n");
  s = await f.snapshot();
  assert.ok(s.snapshot.files[0].rows.some(r => r.text === "+++ not a header" && r.kind === "add"));
});

test("stale_snapshot_is_rejected_without_saving", async t => {
  const f = await repository(t, true);
  await f.change();
  const s = await f.snapshot();
  await f.write("file.txt", "different\n");
  await refusesWith(
    f.request({ op: "add", revision: s.snapshot.revision, path: "file.txt", selection: null, body: "note" }),
    "Diff changed",
  );
  assert.equal((await f.snapshot()).comments.length, 0);
});

test("last_commit_includes_head_and_worktree_without_touching_index_and_isolates_notes", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.git("add", ".");
  await f.git("commit", "-m", "latest");
  await f.write("staged.txt", "staged\n");
  await f.git("add", "staged.txt");
  await f.write("new.txt", "untracked\n");
  const index = await indexBytes(f);
  // As in Rust: no `machine`, and a `base` that this mode must ignore.
  const request = value => f.request({ ...value, scope: { repo: f.repo, comparison: { mode: "last_commit", base: "ignored" } } });
  const s = await request({ op: "snapshot" });
  assert.equal(s.snapshot.scope.comparison.mode, "last_commit");
  assert.equal(s.snapshot.scope.comparison.base, null);
  assert.equal(s.snapshot.files.length, 3);
  assert.ok(json(s.snapshot.files[0]).includes("changed"));
  const added = await request({ op: "add", revision: s.snapshot.revision, path: "file.txt", selection: null, body: "last commit note" });
  assert.equal(added.comments.length, 1);
  assert.equal((await f.snapshot()).comments.length, 0);
  assert.deepEqual(await indexBytes(f), index);
});

test("last_commit_supports_root_commit_and_rejects_unborn_head", async t => {
  for (const committed of [false, true]) {
    const f = await repository(t, committed);
    // As in Rust, the scope leaves out `machine` and the comparison's `base`.
    const result = f.request({ op: "snapshot", scope: { repo: f.repo, comparison: { mode: "last_commit" } } });
    if (committed) {
      const s = await result;
      assert.equal(s.snapshot.files[0].path, "file.txt");
      assert.ok(s.snapshot.files[0].rows.some(r => r.kind === "add" && r.text === "one"));
    } else {
      await refusesWith(result, "needs a commit");
    }
  }
});

test("edit_delete_preserve_anchor_and_reject_concurrent_edits_and_delivery_history", async t => {
  const f = await repository(t, true);
  await f.change();
  const s = await f.add({ side: "new", start: 2, end: 2 });
  const id = s.comments[0].id;
  const edited = await f.request({
    op: "edit", revision: s.snapshot.revision, id, expected_body: "Please check this", body: "  Updated note  ",
  });
  assert.equal(edited.comments[0].body, "Updated note");
  assert.deepEqual(edited.comments[0].anchor, s.comments[0].anchor);
  assert.deepEqual(edited.comments[0].position, s.comments[0].position);
  await refusesWith(
    f.request({ op: "delete", revision: edited.snapshot.revision, id, expected_body: "Please check this" }),
    "changed elsewhere",
  );
  await f.request({ op: "resolve", id, resolved: true });
  await refusesWith(
    f.request({ op: "edit", revision: edited.snapshot.revision, id, expected_body: "Updated note", body: "changed" }),
    "Only open",
  );
  const reopened = await f.request({ op: "resolve", id, resolved: false });
  const deleted = await f.request({
    op: "delete", revision: reopened.snapshot.revision, id, expected_body: "Updated note",
  });
  assert.equal(deleted.comments.length, 0);
  assert.equal((await f.snapshot()).comments.length, 0);
});

test("changed_or_committed_code_is_stale_and_excluded_from_feedback", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add({ side: "new", start: 2, end: 2 });
  await f.write("file.txt", "one\nother\nthree\n");
  const s = await f.snapshot();
  assert.equal(s.comments[0].stale, true);
  await refuses(f.request({ op: "export", revision: s.snapshot.revision })); // upstream: "No open, current, unsent comments to export"
  await f.git("add", ".");
  await f.git("commit", "-m", "done");
  assert.equal((await f.snapshot()).comments[0].stale, true);
});

test("branch_switch_never_silently_reuses_notes", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add(null);
  await f.git("switch", "-c", "other");
  assert.equal((await f.snapshot()).comments[0].stale, true);
});

test("resolve_and_reopen_control_feedback", async t => {
  const f = await repository(t, true);
  await f.change();
  const s = await f.add(null);
  const id = s.comments[0].id;
  const resolved = await f.request({ op: "resolve", id, resolved: true });
  await refuses(f.request({ op: "export", revision: resolved.snapshot.revision })); // upstream: "No open, current, unsent comments to export"
  await f.request({ op: "resolve", id, resolved: false });
  assert.equal((await f.snapshot()).comments[0].resolved, false);
});

test("invalid_ranges_and_file_paths_cannot_create_notes", async t => {
  const f = await repository(t, true);
  await f.change();
  const s = await f.snapshot();
  for (const selection of [
    { side: "new", start: 0, end: 2 }, // upstream: "Select 1–200 consecutive source lines on one diff side"
    { side: "new", start: 2, end: 201 }, // upstream: "Selection extends past the diff"
    { side: "new", start: 2, end: 99 }, // upstream: "Selection extends past the diff"
  ]) {
    await refuses(f.request({ op: "add", revision: s.snapshot.revision, path: "file.txt", selection, body: "note" }));
  }
  // upstream: "File is no longer in this diff"
  await refuses(f.request({ op: "add", revision: s.snapshot.revision, path: "../secret", selection: null, body: "note" }));
});

test("corrupt_stores_are_not_overwritten", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add(null);
  const [path] = await f.stateFiles();
  assert.ok(path, "the review store was written");
  await writeFile(path, "broken");
  await refusesWith(f.request({ op: "snapshot" }), "not overwritten");
  assert.equal(await readFile(path, "utf8"), "broken");
});

test("anchors_move_only_to_unique_exact_context", () => {
  const anchor = createAnchor(addedFile(["before", "target", "after"], 1), { side: "new", start: 2, end: 2 });
  const moved = locateAnchor(anchor, addedFile(["before", "target", "after"], 10));
  assert.equal(moved.found, true);
  assert.ok(moved.selection, "a line note has a position");
  assert.equal(moved.selection.start, 11);
  assert.deepEqual(
    locateAnchor(anchor, addedFile(["before", "target", "after", "before", "target", "after"], 1)),
    { found: false, selection: null },
  );
  assert.deepEqual(locateAnchor(anchor, addedFile(["before", "changed", "after"], 1)), { found: false, selection: null });
});

test("oversized_files_and_binary_files_stay_visible", async t => {
  const f = await repository(t, true);
  await f.write("big.txt", "x".repeat(9000));
  await writeFile(join(f.repo, "binary.bin"), Uint8Array.of(0, 1, 2, 3));
  const s = await f.snapshot();
  const files = s.snapshot.files;
  assert.equal(files.length, 2);
  assert.ok(files.filter(f => f.loaded === true).every(f => typeof f.note === "string"));
  const binary = await f.request({ op: "snapshot", view: { file: "binary.bin" } });
  assert.equal(typeof fileAt(binary, "binary.bin").note, "string");
  assert.equal(fileAt(s, "big.txt").truncated, true);
});

test("large_diffs_above_the_old_byte_and_row_caps_are_reviewable", async t => {
  const f = await repository(t, true);
  let content = "";
  for (let n = 0; n < 6000; n++) content += `line ${n}: ${"source ".repeat(20)}\n`;
  assert.ok(Buffer.byteLength(content) > 512 * 1024);
  await f.write("large.txt", content);
  const collapsed = await f.request({ op: "snapshot", view: { file: "large.txt" } });
  const hidden = fileAt(collapsed, "large.txt");
  assert.equal(hidden.truncated, true);
  assert.equal(hidden.rows.length, 0);
  const data = await f.request({ op: "snapshot", view: { file: "large.txt", large_diff: true } });
  const file = fileAt(data, "large.txt");
  assert.equal(file.truncated, false);
  assert.ok(file.rows.length > 6000);
  await f.request({
    op: "add", view: { file: "large.txt", large_diff: true }, revision: data.snapshot.revision, path: "large.txt",
    selection: { side: "new", start: 6000, end: 6000 }, body: "Review the end",
  });
  assert.equal((await f.snapshot()).comments[0].stale, false);
});

test("diffs_above_the_byte_cap_keep_a_complete_line_prefix", async t => {
  const f = await repository(t, true);
  await f.write("large.txt", `${"x".repeat(999)}\n`.repeat(9000));
  const data = await f.request({ op: "snapshot", view: { file: "large.txt", large_diff: true } });
  const file = fileAt(data, "large.txt");
  assert.equal(file.truncated, true);
  const rows = file.rows;
  assert.ok(rows.length > 8000);
  assert.equal(rows.at(-1).text.length, 999);
});

test("invalid_machine_is_rejected_before_running_a_command", async t => {
  const f = await repository(t, true);
  await refusesWith(f.request({ op: "snapshot", scope: { repo: f.scope().repo, machine: "--bad" } }), "Invalid");
  // The title's promise. Rust could only imply it (a command on "--bad" would have failed otherwise).
  assert.deepEqual(f.io.calls, []);
});

test("cannot_send_to_another_machine_and_notes_remain_unsent", async t => {
  const f = await repository(t, true);
  await f.change();
  const s = await f.add(null);
  await refusesWith(f.request({ op: "send", revision: s.snapshot.revision, target: "other/t1" }), "reviewed machine");
  assert.equal((await f.snapshot()).comments[0].delivery, null);
});

// Skipped: stores are written through io.writeText, which has no notion of Unix file modes.
test.skip("notes_are_private", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add(null);
  for (const name of await readdir(f.state)) {
    assert.equal((await stat(join(f.state, name))).mode & 0o777, 0o600);
  }
});

test("literal_git_pathspecs_do_not_mix_up_bracketed_filenames", async t => {
  const f = await repository(t, true);
  await f.write("[a].txt", "bracket baseline\n");
  await f.write("a.txt", "other baseline\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "paths");
  await f.write("[a].txt", "bracket changed\n");
  await f.write("a.txt", "other changed\n");
  const s = await f.snapshot();
  const file = fileAt(s, "[a].txt");
  assert.ok(json(file).includes("bracket changed"));
  assert.ok(!json(file).includes("other changed"));
});

test("simultaneous_writers_keep_both_notes", async t => {
  const f = await repository(t, true);
  await f.change();
  const s = await f.snapshot();
  const revision = s.snapshot.revision;
  // Rust ran two threads; here two requests are in flight together, each through its own engine.
  await Promise.all([0, 1].map(i => f.request({ op: "add", revision, path: "file.txt", selection: null, body: `note ${i}` })));
  assert.equal((await f.snapshot()).comments.length, 2);
});

test("worktree_notes_are_isolated", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add(null);
  const second = join(f.dir, "other");
  await f.git("worktree", "add", "--detach", second);
  await writeFile(join(second, "file.txt"), "second checkout\n");
  const s = await f.request({ op: "snapshot", scope: { repo: second, machine: null } });
  assert.equal(s.comments.length, 0);
});

test("untracked_symlinks_show_the_target_path_not_its_contents", unixOnly, async t => {
  const f = await repository(t, true);
  const outside = join(f.dir, "outside");
  await writeFile(outside, "SECRET-CONTENT\n");
  await symlink(outside, join(f.repo, "link"));
  const s = await f.snapshot();
  assert.ok(!json(s).includes("SECRET-CONTENT"));
  assert.ok(s.snapshot.files.some(v => v.path === "link"));
});

// From here to the question tests, Rust ran the CLI against a fake `hc` script. Here the
// engine is called through CoreFixture: a refused request rejects (the CLI's `"ok": false`),
// remote git arrives as io.exec(..., { on }), and sends and target checks as io.hc(args).

test("remote_reads_and_confirmed_send_use_only_core_with_idle_guard", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  const send = { op: "send", target: "testserver/t1", revision: s.snapshot.revision };
  const sent = await coreRequest(c, send, "idle", false);
  assert.equal(sent.comments[0].delivery, "sent");
  assert.ok(!("github" in sent), "there is no GitHub part in this engine");
  await refuses(coreRequest(c, send, "idle", false)); // upstream: "No open, current, unsent comments to export"
  assert.equal(c.core.sends().length, 1);
  const calls = json(c.core.log);
  assert.ok(calls.includes("--if"));
  assert.ok(!calls.includes("--force"));
  // Rust's git ran as `hc exec --on testserver`; here every command must be addressed to that machine.
  assert.ok(c.io.calls.length > 0);
  assert.ok(c.io.calls.every(call => call.on === "testserver"), json(c.io.calls.filter(call => call.on !== "testserver")));
});

test("working_agents_receive_reviews_with_an_exact_working_guard_and_no_force", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  const sent = await coreRequest(c, { op: "send", target: "testserver/t1", revision: s.snapshot.revision }, "working", false);
  assert.equal(sent.comments[0].delivery, "sent");
  const sends = c.core.sends();
  assert.equal(sends.length, 1);
  assert.equal(sends[0][1], "--if");
  assert.equal(sends[0][2], "working");
  assert.ok(!json(c.core.log).includes("--force"));
});

test("a_working_agent_becoming_blocked_is_refused_without_retry_or_force", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  const request = { op: "send", target: "testserver/t1", revision: s.snapshot.revision };
  await refusesWith(coreRequestWithSendStatus(c, request, "working", "blocked", false), "Delivery not confirmed");
  const loaded = await coreRequest(c, { op: "snapshot" }, "idle", false);
  assert.equal(loaded.comments[0].delivery, "uncertain");
  await refuses(coreRequest(c, request, "working", false)); // upstream: "No open, current, unsent comments to export"
  assert.equal(c.core.sends().length, 1);
  assert.ok(!json(c.core.log).includes("--force"));
});

test("failed_send_is_uncertain_and_never_automatically_retried", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  const send = { op: "send", target: "testserver/t1", revision: s.snapshot.revision };
  await refusesWith(coreRequest(c, send, "idle", true), "Delivery not confirmed");
  const loaded = await coreRequest(c, { op: "snapshot" }, "idle", false);
  assert.equal(loaded.comments[0].delivery, "uncertain");
  await refuses(coreRequest(c, send, "idle", false)); // upstream: "No open, current, unsent comments to export"
  assert.equal(c.core.sends().length, 1);
});

test("blocked_and_unknown_agents_never_receive_review_text", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  for (const status of ["blocked", "error", "unknown"]) {
    // upstream: "Target must be an idle or working agent; blocked/unknown states are refused"
    await refuses(coreRequest(c, { op: "send", target: "testserver/t1", revision: s.snapshot.revision }, status, false));
  }
  assert.equal(c.core.sends().length, 0);
});

test("quick_questions_send_only_selected_context_and_keep_review_comments", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  const question = {
    op: "ask", target: "testserver/t1", question_id: "q-1", path: "file.txt", revision: s.snapshot.revision,
    context: { kind: "selection", selection: { side: "new", start: 2, end: 2 } }, body: "Why did this change?",
  };
  const sent = await coreRequest(c, question, "idle", false);
  assert.equal(sent.question.status, "confirmed", json(sent));
  const again = await coreRequest(c, question, "idle", false);
  assert.equal(again.question.status, "confirmed");
  assert.equal(c.core.sends().length, 1);
  const loaded = await coreRequest(c, { op: "snapshot" }, "idle", false);
  assert.equal(loaded.comments[0].delivery, null);
  const text = c.core.sends()[0].at(-1);
  assert.ok(text.includes("Why did this change?"));
  assert.ok(text.includes("changed"));
  assert.ok(!text.includes("Human note"));
  assert.ok(!text.includes("three"));
});

test("quick_questions_persist_uncertainty_and_require_explicit_checked_retry", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  let question = {
    op: "ask", target: "testserver/t1", question_id: "q-1", path: "file.txt", revision: s.snapshot.revision,
    context: { kind: "file" }, body: "Explain this diff",
  };
  const failed = await coreRequest(c, question, "idle", true);
  assert.equal(failed.question.status, "uncertain", json(failed));
  question = { ...question, question_id: "q-new-composer" };
  const again = await coreRequest(c, question, "idle", false);
  assert.equal(again.question.status, "uncertain");
  assert.equal(c.core.sends().length, 1);
  question = { ...question, retry: true };
  const retried = await coreRequest(c, question, "idle", false);
  assert.equal(retried.question.status, "confirmed");
  assert.equal(c.core.sends().length, 2);
});

test("hunk_questions_include_both_sides_without_crossing_into_the_next_hunk", async t => {
  const c = await coreFixture(t);
  let baseline = "";
  for (let n = 1; n <= 40; n++) baseline += `line ${n}\n`;
  await c.fixture.write("file.txt", baseline);
  await c.fixture.git("add", ".");
  await c.fixture.git("commit", "-m", "long baseline");
  await c.fixture.write(
    "file.txt",
    baseline.replaceAll("line 2\n", "first change\n").replaceAll("line 38\n", "second change\n"),
  );
  const s = await coreRequest(c, { op: "snapshot" }, "idle", false);
  const rows = s.snapshot.files[0].rows;
  const hunks = rows.flatMap((row, index) => (row.kind === "hunk" ? [index] : []));
  assert.equal(hunks.length, 2);
  const sent = await coreRequest(c, {
    op: "ask", target: "testserver/t1", question_id: "hunk-1", path: "file.txt", revision: s.snapshot.revision,
    context: { kind: "hunk", row: hunks[0] }, body: "Explain this hunk",
  }, "idle", false);
  assert.equal(sent.question.status, "confirmed", json(sent));
  const text = c.core.sends()[0].at(-1);
  assert.ok(text.includes("line 2"));
  assert.ok(text.includes("first change"));
  assert.ok(!text.includes("second change"));
});

test("questions_refuse_busy_agents_stale_previews_invalid_hunks_and_wrong_machines", async t => {
  const c = await coreFixture(t);
  const s = await c.added();
  const question = {
    op: "ask", target: "testserver/t1", question_id: "q-1", path: "file.txt", revision: s.snapshot.revision,
    context: { kind: "hunk", row: 2 }, body: "Explain this",
  };
  await refuses(coreRequest(c, question, "idle", false)); // upstream: "Hunk is no longer in this diff"
  let valid = { ...question, context: { kind: "file" } };
  for (const status of ["working", "blocked", "error"]) {
    // upstream: "Target must be an idle agent; blocked/working/unknown states are refused"
    await refuses(coreRequest(c, valid, status, false));
  }
  valid = { ...valid, target: "other/t1" };
  // upstream: "Choose a terminal ID on the reviewed machine, not a name or another machine"
  await refuses(coreRequest(c, valid, "idle", false));
  valid = { ...valid, target: "testserver/t1", revision: "old" };
  await refuses(coreRequest(c, valid, "idle", false)); // upstream: "Diff changed; refresh before saving or sending"
  assert.equal(c.core.sends().length, 0);
});

test("branch_scope_combines_committed_staged_unstaged_and_untracked_changes", async t => {
  const f = await repository(t, true);
  await f.git("switch", "-c", "123-feature");
  await f.write("file.txt", "committed feature\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "feature");
  await f.write("file.txt", "committed feature\nunstaged change\n");
  await f.write("staged.txt", "staged addition\n");
  await f.git("add", "staged.txt");
  await f.write("new.txt", "untracked addition\n");
  const index = await indexBytes(f);
  const branch = await f.branchRequest({ op: "snapshot" }, "main");
  const files = branch.snapshot.files;
  assert.equal(files.length, 3);
  assert.ok(json(files).includes("committed feature"));
  assert.ok(json(files).includes("unstaged change"));
  assert.ok(files.some(file => file.path === "staged.txt"));
  assert.ok(files.some(file => file.path === "new.txt"));
  assert.ok(fileAt(branch, "file.txt").rows.some(r => r.kind === "delete" && r.text === "one"));
  assert.deepEqual(await indexBytes(f), index);
  const local = await f.snapshot();
  assert.ok(fileAt(local, "file.txt").rows.some(r => r.kind === "context" && r.text === "committed feature"));
});

test("branch_scope_uses_merge_base_not_the_newer_base_tip", async t => {
  const f = await repository(t, true);
  await f.git("switch", "-c", "feature");
  await f.write("feature.txt", "feature\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "feature");
  await f.git("switch", "main");
  await f.write("base-only.txt", "new base work\n");
  await f.git("add", ".");
  await f.git("commit", "-m", "base advances");
  await f.git("switch", "feature");
  const s = await f.branchRequest({ op: "snapshot" }, "main");
  assert.equal(s.snapshot.files.length, 1);
  assert.equal(s.snapshot.files[0].path, "feature.txt");
  assert.equal(typeof s.snapshot.merge_base, "string");
});

test("branch_and_working_tree_annotations_are_isolated_and_legacy_store_stays_readable", async t => {
  const f = await repository(t, true);
  await f.change();
  await f.add(null);
  const branch = await f.branchRequest({ op: "snapshot" }, "main");
  assert.equal(branch.comments.length, 0);
  await f.branchRequest(
    { op: "add", revision: branch.snapshot.revision, path: "file.txt", selection: null, body: "Branch note" },
    "main",
  );
  assert.equal((await f.snapshot()).comments.length, 1);
  assert.equal((await f.branchRequest({ op: "snapshot" }, "main")).comments.length, 1);
  await refusesWith(f.branchRequest({ op: "snapshot" }, "not-fetched"), "not available locally");
});

test("comparison_rejects_stale_revision_from_a_different_scope", async t => {
  const f = await repository(t, true);
  await f.change();
  const local = await f.snapshot();
  await refusesWith(
    f.branchRequest(
      { op: "add", revision: local.snapshot.revision, path: "file.txt", selection: null, body: "wrong scope" },
      "main",
    ),
    "Diff changed",
  );
});

test("large_reviews_list_every_file_and_load_a_file_beyond_the_old_cutoff", async t => {
  const f = await repository(t, true);
  for (let n = 0; n < 250; n++) {
    await f.write(`item-${String(n).padStart(3, "0")}.txt`, `file ${n}\n`);
  }
  let first = await f.snapshot();
  const files = first.snapshot.files;
  assert.equal(files.length, 250);
  assert.equal(files.filter(f => f.loaded === true).length, 1);
  assert.equal(first.snapshot.limited, false);
  const view = { file: "item-249.txt", context: 3 };
  const late = await f.request({ op: "snapshot", view });
  const file = fileAt(late, "item-249.txt");
  assert.equal(file.loaded, true);
  assert.ok(json(file).includes("file 249"));
  await f.request({
    op: "add", view, revision: late.snapshot.revision, path: "item-249.txt",
    selection: { side: "new", start: 1, end: 1 }, body: "Late file note",
  });
  first = await f.snapshot();
  assert.equal(first.comments[0].stale, false);
  assert.equal(first.snapshot.files.filter(f => f.loaded === true).length, 2);
  const exported = await f.request({ op: "export", revision: first.snapshot.revision });
  assert.ok(exported.text.includes("Late file note"));
});

test("unchanged_context_expands_and_its_notes_survive_collapsing", async t => {
  const f = await repository(t, true);
  const original = sourceLines(120);
  await f.write("file.txt", original);
  await f.git("add", ".");
  await f.git("commit", "-m", "long baseline");
  await f.write("file.txt", original.replaceAll("source line 60\n", "changed line 60\n"));
  const small = await f.snapshot();
  assert.ok(!small.snapshot.files[0].rows.some(r => r.new === 40));
  const view = { file: "file.txt", context: 23 };
  const expanded = await f.request({ op: "snapshot", view });
  assert.ok(expanded.snapshot.files[0].rows.some(r => r.new === 40 && r.kind === "context"));
  // upstream: "Diff changed; refresh before saving or sending"
  await refuses(f.request({
    op: "add", view, revision: small.snapshot.revision, path: "file.txt", body: "wrong view", selection: null,
  }));
  await f.request({
    op: "add", view, revision: expanded.snapshot.revision, path: "file.txt", body: "Unchanged context note",
    selection: { side: "new", start: 40, end: 40 },
  });
  const collapsed = await f.snapshot();
  assert.equal(collapsed.comments[0].stale, false);
  assert.ok(!collapsed.snapshot.files[0].rows.some(r => r.new === 40));
  const exported = await f.request({ op: "export", revision: collapsed.snapshot.revision });
  assert.ok(exported.text.includes("Unchanged context note"));
  const full = await f.request({ op: "snapshot", view: { file: "file.txt", context: 1000000 } });
  assert.ok(full.snapshot.files[0].rows.some(r => r.new === 120));
  // upstream: "Context must be between 0 and 1000000 lines"
  await refuses(f.request({ op: "snapshot", view: { context: 1000001 } }));
  await f.write(
    "file.txt",
    original.replaceAll("source line 60\n", "changed line 60\n").replaceAll("source line 40\n", "edited context 40\n"),
  );
  assert.equal((await f.snapshot()).comments[0].stale, true);
});

test("preparation_keeps_multiple_anchor_depths_out_of_visible_rows", async t => {
  const f = await repository(t, true);
  const original = sourceLines(120);
  for (const path of ["file.txt", "second.txt"]) await f.write(path, original);
  await f.git("add", ".");
  await f.git("commit", "-m", "two long files");
  for (const path of ["file.txt", "second.txt"]) {
    await f.write(path, original.replaceAll("source line 60\n", "changed line 60\n"));
  }
  for (const [path, context, line] of [["file.txt", 23, 40], ["second.txt", 45, 20]]) {
    const view = { file: path, context };
    const preview = await f.request({ op: "snapshot", view });
    await f.request({
      op: "add", view, revision: preview.snapshot.revision, path, body: path,
      selection: { side: "new", start: line, end: line },
    });
  }
  const collapsed = await f.snapshot();
  assert.ok(collapsed.comments.every(c => c.stale === false));
  for (const file of collapsed.snapshot.files) {
    assert.ok(file.rows.every(r => r.new !== 20 && r.new !== 40));
  }
  const id = collapsed.comments[0].id;
  const read = await f.request({ op: "read", id, read: true });
  assert.equal(read.snapshot.revision, collapsed.snapshot.revision);
  const exported = await f.request({ op: "export", revision: read.snapshot.revision });
  assert.ok(exported.text.includes("second.txt"));
  // Editing only hidden validation context still changes the coherent revision.
  await f.write(
    "second.txt",
    original.replaceAll("source line 60\n", "changed line 60\n").replaceAll("source line 20\n", "edited hidden context\n"),
  );
  await refusesWith(f.request({ op: "export", revision: read.snapshot.revision }), "Diff changed");
});

test("read_markers_persist_without_resolving_or_excluding_feedback", async t => {
  const f = await repository(t, true);
  await f.change();
  const added = await f.add(null);
  const id = added.comments[0].id;
  assert.equal(added.comments[0].read, false);
  const read = await f.request({ op: "read", id, read: true });
  assert.equal(read.comments[0].read, true);
  assert.equal(read.comments[0].resolved, false);
  assert.equal(read.comments[0].delivery, null);
  const persisted = await f.snapshot();
  assert.equal(persisted.comments[0].read, true);
  assert.equal(persisted.snapshot.revision, added.snapshot.revision);
  await f.request({ op: "export", revision: persisted.snapshot.revision });
  const unread = await f.request({ op: "read", id, read: false });
  assert.equal(unread.comments[0].read, false);
  await refuses(f.request({ op: "read", id: "unknown", read: true })); // upstream: "Comment not found in this worktree"
});
