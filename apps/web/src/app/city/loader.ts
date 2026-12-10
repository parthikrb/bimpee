import type { CreateCity } from "../../city/contract";

/**
 * Loads the city game (three.js, rapier, the sim worker) as its own chunk, so
 * none of it is in the hub or city-shell bundles. Typed strictly against the
 * frozen contract.
 */
export async function loadCreateCity(): Promise<CreateCity> {
  const mod = (await import("../../city")) as { createCity?: CreateCity };
  if (typeof mod.createCity !== "function") throw new Error("The city engine failed to load.");
  return mod.createCity;
}
