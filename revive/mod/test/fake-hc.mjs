#!/usr/bin/env node
// A stand-in for `hc`, for the engine's tests: it answers `get` and `ls` from a JSON world file
// (REVIVE_TEST_WORLD: { terminals: { t1: { …hc get's answer } }, down: bool }) and keeps what
// `label` and `send` were asked, in that file's `calls` (labels are applied, as hc does).

import { readFileSync, writeFileSync } from "node:fs";

const file = process.env.REVIVE_TEST_WORLD;
const world = JSON.parse(readFileSync(file, "utf8"));
const [cmd, ...args] = process.argv.slice(2);
const save = () => writeFileSync(file, JSON.stringify(world));
(world.calls ??= []).push([cmd, ...args]);
save();

if (world.down) { process.stderr.write("hc: no server\n"); process.exit(1); }
if (cmd === "ls") {
  process.stdout.write(JSON.stringify({ terminals: Object.keys(world.terminals).map((address) => ({ address })) }));
} else if (cmd === "get") {
  const t = world.terminals[args[0]];
  if (!t) { process.stderr.write(`hc: no terminal ${args[0]}\n`); process.exit(1); }
  process.stdout.write(JSON.stringify({ address: args[0], state: "live", ...t }));
} else if (cmd === "label") {
  const t = world.terminals[args[0]];
  t.labels ??= {};
  for (const kv of args.slice(1)) {
    const i = kv.indexOf("=");
    const k = kv.slice(0, i), v = kv.slice(i + 1);
    if (v === "") delete t.labels[k]; else t.labels[k] = v;
  }
  save();
}
