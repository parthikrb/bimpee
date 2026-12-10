/**
 * Dev-only harness (served by vite at /src/city/render/dev/harness.html, never
 * bundled): grows a scripted town headlessly with CitySim, then mounts
 * createCity with that save so screenshots show a mature city immediately.
 * URL: ?seed=7&days=14&size=64&climate=temperate&terrain=island&hud=0
 */
import { generateFallbackCity, type CitySpec } from "@bimpee/shared/city";
import { createCity } from "../../index";
import { CitySim } from "../../sim/CitySim";
import { scriptedCity } from "../../sim/testkit";
import type { CityView } from "../CityView";

if (!import.meta.env.DEV) throw new Error("dev only");
const qs = new URLSearchParams(location.search);
const seed = Number(qs.get("seed") ?? 7);
const days = Number(qs.get("days") ?? 12);
const spec: CitySpec = generateFallbackCity(seed);
spec.terrain = {
  ...spec.terrain,
  size: Number(qs.get("size") ?? 64) as 48 | 64 | 80,
  kind: (qs.get("terrain") as CitySpec["terrain"]["kind"]) ?? "island",
  waterLevel: Number(qs.get("water") ?? 0.32),
  roughness: Number(qs.get("rough") ?? 0.35),
  forest: 0.45,
};
const climate = qs.get("climate") as CitySpec["climate"]["kind"] | null;
if (climate) spec.climate.kind = climate;
spec.climate.dayLengthSec = Number(qs.get("daylen") ?? 600);
spec.economy.startingFunds = 200_000;
if (qs.get("lm")) spec.landmarks = [{ ...spec.landmarks[0]!, fallback: qs.get("lm") as CitySpec["landmarks"][0]["fallback"], footprint: Number(qs.get("lmfp") ?? 2) }];

// grow a town headlessly
const sim = new CitySim(spec, "harness");
const plan = scriptedCity(sim, Number(qs.get("half") ?? 14));
for (let d = 0; d < days; d++) {
  sim.advance(sim.ticksPerDay);
  plan.daily();
}
const lm = spec.landmarks[0];
if (lm) {
  const c = Math.floor(sim.size / 2);
  outer: for (let r = 0; r < 14; r++)
    for (let dy = -r; dy <= r; dy++)
      for (let dx = -r; dx <= r; dx++) if (sim.command({ type: "landmark", id: lm.id, x: c + dx, y: c + dy }).ok) break outer;
}
const save = sim.serialize();

const parent = document.getElementById("v")!;
const handle = createCity(parent, { spec, cityId: "harness", save });
const hud = document.getElementById("hud")!;
if (qs.get("hud") === "0") hud.style.display = "none";
const log: string[] = [];
handle.out.on("error", (e) => log.push(`error: ${e}`));
handle.out.on("command_result", (r) => log.push(`${r.command.type}: ${r.ok ? "ok" : r.reason} $${r.cost}`));
handle.out.on("event", (e) => {
  if (e.kind !== "economy") log.push(`event ${e.kind}`);
});
handle.out.on("ready", () => ((window as unknown as Record<string, unknown>).__ready = true));
const view = () => (parent as unknown as { __cityView?: CityView }).__cityView!;
setInterval(() => {
  const v = view();
  hud.textContent = v ? JSON.stringify(v.stats()) + "\n" + log.slice(-6).join("\n") : "";
}, 500);
Object.assign(window, { __handle: handle, __view: view, __spec: spec, __sim: sim, __log: log });
