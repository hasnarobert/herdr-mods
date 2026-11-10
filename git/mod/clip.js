// Copy, cut and paste in this mod's text fields on Omarchy, as the Review panel does them
// (mods/annotator clipboardKey). Hyprland counts Herdr as a terminal, so Super+C / Super+V arrive
// as Ctrl+Shift+C / Ctrl+Shift+V, which Herdr's text fields don't handle. Key listeners only see
// keys no binding took, so plain Ctrl+C / Ctrl+V still go to the field itself.

// A field offers no way to read its selection: swap it for a marker, see where the marker landed,
// then put the text back. { before, start, end, text } or null. Ranges are JavaScript string units.
function selectionOf(state) {
  const before = state.value(), marker = "";
  if (before.includes(marker)) return null;
  state.replace(marker);
  const after = state.value(), start = after.indexOf(marker), length = before.length - (after.length - marker.length);
  if (start < 0 || length < 0) { state.set_value(before); return null; }
  return { before, start, end: start + length, text: before.slice(start, start + length) };
}

function copySelection(state, cut, cx) {
  const selection = selectionOf(state);
  if (!selection) return;
  const { before, start, end, text } = selection;
  if (cut && text) { state.set_value(before.slice(0, start) + before.slice(end)); state.set_selected_range({ start, end: start }); }
  else { state.set_value(before); state.set_selected_range({ start, end }); }
  if (text) cx.write_to_clipboard(text);
}

/** Handles a copy, cut or paste chord on `field` (the focused InputState or TextareaState); true when it did. */
export function clipboardKey(field, event, cx) {
  const m = event.modifiers ?? {}, key = String(event.key ?? "").toLowerCase();
  if (!field || m.alt || m.platform) return false;
  const paste = (key === "v" && m.control) || (key === "insert" && m.shift && !m.control);
  const copy = (key === "c" && m.control) || (key === "insert" && m.control && !m.shift);
  const cut = key === "x" && m.control;
  if (paste) {
    const text = cx.read_from_clipboard();
    if (typeof text === "string" && text) field.replace(text);
  } else if (copy || cut) copySelection(field, cut, cx);
  else return false;
  cx.stop_propagation();
  return true;
}
