// How long ago, as the agents list says it: <1m, 4m, 3h, 2d. Pure, so node can test it.
export function age(ms) {
  if (ms == null || Number.isNaN(ms)) return "";
  const m = Math.floor(ms / 60_000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}
