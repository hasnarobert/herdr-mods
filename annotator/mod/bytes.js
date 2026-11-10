// Sizes are limits on UTF-8 bytes (what Git writes and Herdr reads), while JavaScript
// strings count UTF-16 units. These helpers measure and cut text by its byte size.

/** The UTF-8 size of `text` in bytes. */
export function utf8Length(text) {
  let bytes = text.length;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    if (code < 0x80) continue;
    if (code < 0x800) bytes += 1;
    else if (code >= 0xd800 && code <= 0xdbff && index + 1 < text.length) { bytes += 2; index++; }
    else bytes += 2;
  }
  return bytes;
}

/** Whether `text` is larger than `limit` bytes, without measuring when the answer is obvious. */
export function exceedsBytes(text, limit) {
  if (text.length > limit) return true;
  return text.length * 3 > limit && utf8Length(text) > limit;
}

/** The longest prefix of `text` that fits in `limit` bytes; never splits a character. */
export function cutToBytes(text, limit) {
  if (text.length * 3 <= limit) return text;
  let bytes = 0, index = 0;
  for (; index < text.length; index++) {
    const code = text.charCodeAt(index);
    const pair = code >= 0xd800 && code <= 0xdbff && index + 1 < text.length;
    const size = code < 0x80 ? 1 : code < 0x800 ? 2 : pair ? 4 : 3;
    if (bytes + size > limit) break;
    bytes += size;
    if (pair) index++;
  }
  return index >= text.length ? text : text.slice(0, index);
}

/** An error's message without JavaScript's "Error: " prefix. */
export function messageOf(error) {
  return (error instanceof Error ? error.message : String(error)).replace(/^Error:\s*/, "");
}
