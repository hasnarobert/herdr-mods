// "gpui-kit", "gpui-base" and "herdr" resolve to the recording stand-ins in stubs.mjs.
const HERDR = new Set(["gpui-kit", "gpui-base", "herdr"]);
export async function resolve(specifier, context, next) {
  if (HERDR.has(specifier)) return { url: new URL("./stubs.mjs", import.meta.url).href, shortCircuit: true };
  return next(specifier, context);
}
