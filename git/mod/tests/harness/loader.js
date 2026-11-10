// Resolves Herdr's modules to the recording stand-ins in stubs.js; the mod's own modules load as they are.
const HERDR = new Set(["gpui-kit", "gpui-base", "herdr"]);

export async function resolve(specifier, context, next) {
  if (HERDR.has(specifier)) return { url: new URL("./stubs.js", import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
