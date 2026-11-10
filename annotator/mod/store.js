// Saved reviews: one JSON file per checkout and comparison, written only if the file still
// holds what was read (Herdr's guarded write), so two copies of the panel never overwrite
// each other. Ported from upstream's src/store.rs, which used lock files instead.
import { messageOf, utf8Length } from "./bytes.js";
import { comparisonOf } from "./git.js";

const VERSION = 1;
export const MAX_COMMENTS = 500;
/** Herdr reads text files up to 1 MiB; a store never grows past what can be read back. */
const MAX_STORE_BYTES = 1024 * 1024;

/** The file changed between read and write: run the whole request again on fresh data. */
export class StaleStore extends Error {}

const finished = comment => comment.resolved || comment.delivery === "sent";

function sameScope(a, b) {
  const left = comparisonOf(a), right = comparisonOf(b);
  return a.repo === b.repo && (a.machine ?? null) === (b.machine ?? null) && left.mode === right.mode && left.base === right.base;
}

function commentsOf(text, scope) {
  let document;
  try { document = JSON.parse(text); }
  catch (error) { throw new Error(`Invalid review store; not overwritten: ${error.message}`); }
  const shaped = document && typeof document === "object" && !Array.isArray(document)
    && typeof document.scope?.repo === "string" && Array.isArray(document.comments)
    && document.comments.every(comment => comment && typeof comment.id === "string" && typeof comment.path === "string"
      && typeof comment.body === "string" && comment.anchor && typeof comment.anchor === "object");
  if (!shaped) throw new Error("Invalid review store; not overwritten: unexpected contents");
  if (document.version !== VERSION || !sameScope(document.scope, scope) || document.comments.length > MAX_COMMENTS) {
    throw new Error("Incompatible or mismatched review store; not overwritten");
  }
  if (new Set(document.comments.map(comment => comment.id)).size !== document.comments.length) {
    throw new Error("Duplicate comment IDs in review store");
  }
  return document.comments.map(comment => ({
    id: comment.id, path: comment.path, branch: comment.branch ?? null, body: comment.body,
    anchor: { lines: comment.anchor.lines ?? null }, resolved: comment.resolved === true, read: comment.read === true,
    delivery: comment.delivery ?? null, context: Number.isInteger(comment.context) ? comment.context : 3,
  }));
}

async function read(io, path) {
  try { return await io.readText(path); }
  catch (error) {
    if (/exceeds 1 MiB/.test(messageOf(error))) throw new Error("Review store exceeds 1 MiB; not overwritten");
    throw new Error(messageOf(error));
  }
}

/** Where the review of `scope` (as saved: see `wireScope`) is kept. */
export const storePath = (io, scope) => `${io.stateDir}/${io.sha256(JSON.stringify(scope))}.json`;

/**
 * Opens the saved review of `scope`. `comments` is a plain array to change in place;
 * `save()` writes it, and throws `StaleStore` if someone else saved in between.
 */
export async function openStore(io, scope) {
  const path = storePath(io, scope);
  let onDisk = await read(io, path);
  const store = {
    comments: onDisk === null ? [] : commentsOf(onDisk, scope),

    /** Drops the oldest finished (sent or resolved) comment. False when there is none. */
    dropOldestFinished() {
      const index = store.comments.findIndex(finished);
      if (index >= 0) store.comments.splice(index, 1);
      return index >= 0;
    },

    async save() {
      const serialize = () => JSON.stringify({ version: VERSION, scope, comments: store.comments });
      let text = serialize();
      // Unsent feedback is never dropped to make room; finished history is.
      while (utf8Length(text) > MAX_STORE_BYTES && store.dropOldestFinished()) text = serialize();
      if (utf8Length(text) > MAX_STORE_BYTES) throw new Error("Review comments exceed 1 MiB; send, resolve or delete some first");
      await io.ensureDir(io.stateDir);
      try { await io.writeText(path, text, onDisk); }
      catch (error) { throw new StaleStore(messageOf(error)); }
      onDisk = text;
    },

    /**
     * Applies `change(comments)` and saves, re-reading and re-applying when another copy
     * saved first. For changes that must not be lost, such as recording a delivery.
     */
    async apply(change) {
      for (let attempt = 0; ; attempt++) {
        change(store.comments);
        try { return await store.save(); }
        catch (error) {
          if (!(error instanceof StaleStore) || attempt >= 4) throw new Error(messageOf(error));
          onDisk = await read(io, path);
          store.comments.splice(0, store.comments.length, ...(onDisk === null ? [] : commentsOf(onDisk, scope)));
        }
      }
    },
  };
  return store;
}

/** A small guarded JSON file beside the stores (question receipts). `null` when absent. */
export async function readRecord(io, name, maxBytes, tooLarge) {
  const text = await read(io, `${io.stateDir}/${name}.json`);
  if (text !== null && utf8Length(text) > maxBytes) throw new Error(tooLarge);
  return text;
}

export async function writeRecord(io, name, text, expected) {
  await io.ensureDir(io.stateDir);
  try { await io.writeText(`${io.stateDir}/${name}.json`, text, expected); }
  catch (error) { throw new StaleStore(messageOf(error)); }
}
