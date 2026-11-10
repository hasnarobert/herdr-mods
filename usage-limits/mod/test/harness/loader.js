// Resolves Herdr's modules to the recording stand-ins in stubs.js; everything else (the mod's own
// modules) loads as it is.
const HERDR = new Set(["gpui-kit", "gpui-base", "herdr"]);

export async function resolve(specifier, context, next) {
  if (HERDR.has(specifier)) return { url: new URL("./stubs.js", import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
