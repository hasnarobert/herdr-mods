// Colour blending for the agent cards: the card's quiet backgrounds and tag tints sit between two
// theme colours. Some theme colours are see-through (hover, raised…): `solid` lays one over the
// colour behind it first. Pure (no herdr import), so node can test it.

// [r, g, b, a] (a from 0 to 1) from #rgb, #rrggbb, #rrggbbaa or rgb()/rgba(), else null.
function rgba(color) {
  const c = String(color ?? "").trim();
  const fn = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*(?:,\s*([\d.]+)\s*)?\)$/i.exec(c);
  if (fn) return [Number(fn[1]), Number(fn[2]), Number(fn[3]), fn[4] === undefined ? 1 : Number(fn[4])];
  const h = c.replace(/^#/, "");
  if (!/^[0-9a-f]+$/i.test(h) || ![3, 6, 8].includes(h.length)) return null;
  const full = h.length === 3 ? [...h].map((x) => x + x).join("") : h;
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16)).concat(full.length === 8 ? parseInt(full.slice(6, 8), 16) / 255 : 1);
}

const hex = (v) => `#${v.slice(0, 3).map((x) => Math.round(x).toString(16).padStart(2, "0")).join("")}`;

/** `color` as it looks over `base` (a see-through colour composited), as #rrggbb. */
export function solid(color, base) {
  const c = rgba(color), b = rgba(base);
  if (!c) return base;
  if (!b || c[3] >= 1) return hex(c);
  return hex(c.map((v, i) => (i < 3 ? v * c[3] + b[i] * (1 - c[3]) : 1)));
}

/** `a` moved `amount` (0..1) of the way to `b`, as #rrggbb. An unreadable `a` gives `b`. */
export function mix(a, b, amount) {
  const x = rgba(a), y = rgba(b);
  if (!y) return b;
  if (!x) return hex(y);
  return hex(x.map((v, i) => v + (y[i] - v) * amount));
}
