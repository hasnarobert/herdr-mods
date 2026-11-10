// Connects the review engine to Herdr: programs run through `exec` (so a checkout on
// another machine is read there), saved reviews live under the app's own folder.
import { exec, hc, readTextFile, writeTextFile, appHome } from "herdr";
import { createHash, randomUUID } from "crypto";
import * as fs from "fs/promises";
import { createEngine } from "./engine.js";

let engine = null;
const prepared = new Set();

/** The one engine of this mod copy. Copies share saved reviews through the files, not memory. */
export function reviewEngine() {
  engine ??= createEngine({
    stateDir: `${appHome()}/data/annotator/reviews`,
    exec: (command, args, options = {}) => exec(command, args, { on: options.on ?? null }),
    hc,
    readText: path => readTextFile(path),
    writeText: (path, text, expected) => writeTextFile(path, text, expected),
    async ensureDir(path) {
      if (prepared.has(path)) return;
      await fs.mkdir(path, { recursive: true });
      // Review comments quote source code: keep the folder to this user.
      await exec("chmod", ["700", path]);
      prepared.add(path);
    },
    sha256: text => createHash("sha256").update(text).digest("hex"),
    uuid: () => randomUUID(),
  });
  return engine;
}
