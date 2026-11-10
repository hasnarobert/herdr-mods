// Comment anchors. A line comment remembers the text it was written on and up to two
// lines either side, so it can be found again after the code moves and is marked outdated
// when the code changed or the match is ambiguous. Ported from upstream's src/model.rs.

const MAX_SELECTED_LINES = 200;
const CONTEXT_LINES = 2;

// One side of a diff preview as numbered lines, in the order shown.
function sourceLines(file, side) {
  const lines = [];
  for (const row of file.rows) if (row[side] != null) lines.push({ number: row[side], text: row.text });
  return lines;
}

/**
 * The anchor for a comment on `selection` ({ side, start, end }) in `file`, or `{ lines: null }`
 * for a file note. Throws when the selection could not be found again later.
 */
export function createAnchor(file, selection) {
  if (!selection) return { lines: null };
  if (file.truncated) throw new Error("Line comments are disabled for truncated diffs; use a file note");
  const { side, start, end } = selection;
  if (start === 0 || end < start || end - start >= MAX_SELECTED_LINES) {
    throw new Error("Select 1–200 consecutive source lines on one diff side");
  }
  const lines = sourceLines(file, side);
  const first = lines.findIndex(line => line.number === start);
  if (first < 0) throw new Error("Start line is not in the diff");
  const count = end - start + 1;
  if (first + count > lines.length) throw new Error("Selection extends past the diff");
  const selected = lines.slice(first, first + count);
  if (!selected.every((line, index) => line.number === start + index)) {
    throw new Error("Selection crosses hidden context; select one contiguous hunk");
  }
  return { lines: {
    selection: { side, start, end },
    selected: selected.map(line => line.text),
    before: lines.slice(Math.max(0, first - CONTEXT_LINES), first).map(line => line.text),
    after: lines.slice(first + count, first + count + CONTEXT_LINES).map(line => line.text),
  } };
}

/**
 * Where an anchor is in `file` now. `{ found: false }` is an outdated note. A file note is
 * `{ found: true, selection: null }`. A line note moves only to a unique exact match: the one
 * place where its lines and their context both match, else the one place its lines match.
 */
export function locateAnchor(anchor, file) {
  const saved = anchor.lines;
  if (!saved) return { found: true, selection: null };
  const missing = { found: false, selection: null };
  if (file.truncated || !saved.selected.length) return missing;
  const side = saved.selection.side, lines = sourceLines(file, side), count = saved.selected.length;
  const textAt = (from, texts) => from >= 0 && from + texts.length <= lines.length
    && texts.every((text, index) => lines[from + index].text === text);
  const candidates = [];
  for (let start = 0; start + count <= lines.length; start++) {
    let same = true;
    for (let offset = 0; same && offset < count; offset++) {
      const line = lines[start + offset];
      same = line.number === lines[start].number + offset && line.text === saved.selected[offset];
    }
    if (same) candidates.push(start);
  }
  const inContext = candidates.filter(start => textAt(start - saved.before.length, saved.before) && textAt(start + count, saved.after));
  const start = inContext.length === 1 ? inContext[0] : candidates.length === 1 ? candidates[0] : -1;
  if (start < 0) return missing;
  return { found: true, selection: { side, start: lines[start].number, end: lines[start + count - 1].number } };
}
