import type { CreateCity } from "../../city/contract";

/**
 * Loads the city game (three.js, rapier, the sim worker) as its own chunk, so
 * none of it is in the hub or city-shell bundles. Typed strictly against the
 * frozen contract.
 *
 * TODO(renderer): switch to `import("../../city")` once apps/web/src/city/index.ts lands;
 * until then the specifier is opaque to the type checker and the bundler.
 */
const CITY_MODULE = "../../city/index";

export async function loadCreateCity(): Promise<CreateCity> {
  const mod = (await import(/* @vite-ignore */ CITY_MODULE)) as { createCity?: CreateCity };
  if (typeof mod.createCity !== "function") throw new Error("The city engine failed to load.");
  return mod.createCity;
}
