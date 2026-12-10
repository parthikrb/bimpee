import { hash01 } from "@bimpee/engine3d";
import type { BuildingInfo } from "../sim/protocol";
import { TILE } from "./coords";

/**
 * Building compositions: which instanced models make up a building, in the
 * building's local frame (origin at the footprint centre on the ground,
 * +z = front door, units = world units, unrotated). The layer rotates the
 * whole composition to face BuildingInfo.rot.
 */
export interface Piece {
  model: string;
  x: number;
  y: number;
  z: number;
  /** yaw (radians) */
  ry: number;
  /** uniform scale, or [sx, sy, sz] */
  s: number | [number, number, number];
  /** "roof" = palette tint, "none" = untinted, or a hex colour */
  tint: "roof" | "none" | string;
  /** this piece rotates (turbine rotor): spin axis in local space */
  spin?: "z" | "y";
  /** smoke/fire emitter tags for FX */
  emit?: "smoke" | "steam";
}

export interface Recipe {
  pieces: Piece[];
  /** roof height (world) for FX (smoke, icons) */
  height: number;
  /** per-building chimney/smoke emitters in local coords */
  emitters: { x: number; y: number; z: number; kind: "smoke" | "steam" }[];
  /** true when the window glow applies */
  windows: boolean;
}

const p = (model: string, x = 0, y = 0, z = 0, ry = 0, s: Piece["s"] = 1, tint: Piece["tint"] = "none", extra: Partial<Piece> = {}): Piece => ({ model, x, y, z, ry, s, tint, ...extra });

const RES: string[][] = [["building_A", "building_B"], ["building_F", "building_H"], ["building_C", "building_D"]];
const COM: string[][] = [["building_E", "building_G"], ["building_G", "building_E", "building_H"], ["building_H", "building_C", "building_G"]];

/** pick deterministically from a list with a building's variant */
const pick = <T>(list: T[], v: number, salt = 0): T => list[Math.floor(hash01(v, salt, 91) * list.length) % list.length]!;

/** Recipe for any sim building. `landmark` buildings get an empty recipe (the landmark layer draws them). */
export function recipeFor(b: BuildingInfo): Recipe {
  const v = b.variant;
  const lvl = Math.max(1, Math.min(3, b.level || 1));
  const half = (b.size * TILE) / 2;
  const pieces: Piece[] = [];
  const emitters: Recipe["emitters"] = [];
  let height = 2;
  let windows = true;
  const mirror = hash01(v, 3) < 0.5 ? 0 : Math.PI / 2; // unused for fronts; side props flip
  switch (b.type) {
    case "res": {
      const model = pick(RES[lvl - 1]!, v);
      const sy = lvl === 3 ? 1.25 + hash01(v, 5) * 0.2 : lvl === 2 ? 1 : 0.92;
      const sxz = lvl === 1 ? 0.94 : 1;
      pieces.push(p(model, 0, 0, 0, 0, [sxz, sy, sxz], "roof"));
      height = (lvl === 1 ? 1.65 : lvl === 2 ? 2.7 : 3.0) * sy;
      if (lvl === 1) {
        // little yard: bushes or a small tree at the back corners
        const side = hash01(v, 7) < 0.5 ? -1 : 1;
        pieces.push(p("bush", 0.78 * side, 0.1, -0.8, 0, 1.2));
        if (hash01(v, 8) < 0.55) pieces.push(p("tree_single_A", -0.75 * side, 0.08, -0.75, hash01(v, 9) * 6, 0.55));
      }
      break;
    }
    case "com": {
      const model = pick(COM[lvl - 1]!, v);
      const sy = lvl === 3 ? 1.45 : lvl === 2 ? 1.1 : 1;
      pieces.push(p(model, 0, 0, 0, 0, [1, sy, 1], "roof"));
      height = (lvl === 1 ? 2.35 : 2.9) * sy;
      if (lvl >= 2) pieces.push(p("lights", 0.45, height, -0.3, 0, 0.35, "none"));
      break;
    }
    case "ind": {
      windows = false;
      if (lvl === 1) {
        pieces.push(p(pick(["structure_low", "basemodule_garage", "cargodepot_C"], v), 0, 0, -0.1, 0, 0.92, "roof"));
        pieces.push(p(pick(["containers_A", "containers_B", "containers_C", "containers_D"], v, 2), 0.62, 0, 0.72, 0, 1));
        pieces.push(p("cargo_B_packed", -0.65, 0, 0.75, 0.4, 0.8));
        height = 1;
      } else if (lvl === 2) {
        pieces.push(p(pick(["cargodepot_A", "cargodepot_B", "basemodule_C"], v), 0, 0, 0, 0, 0.95, "roof"));
        pieces.push(p("cargo_A_stacked", 0.62, 0, 0.62, 0.2, 0.55));
        height = 1.1;
        emitters.push({ x: -0.4, y: 1.3, z: -0.4, kind: "steam" });
      } else {
        pieces.push(p(pick(["structure_tall", "drill_structure"], v), 0, 0, 0, 0, 1, "roof"));
        pieces.push(p("containers_B", 0.72, 0, 0.75, 0, 0.9));
        height = 2;
        emitters.push({ x: 0.3, y: 2.1, z: -0.3, kind: "smoke" });
      }
      break;
    }
    case "power_coal": {
      windows = false;
      pieces.push(p("base", -half / 2, 0, 0, 0, [b.size, 1, b.size], "none"));
      pieces.push(p("structure_tall", -0.9, 0.1, -0.6, 0, 1.15, "#9aa3ad"));
      pieces.push(p("basemodule_E", 0.7, 0.1, 0.9, Math.PI, 0.8, "#b0b6bd"));
      pieces.push(p("smokestack", 1.15, 0.1, -1.0, 0, 1));
      pieces.push(p("smokestack", 0.35, 0.1, -1.35, 0, 0.82));
      pieces.push(p("cargo_A_stacked", -1.3, 0.1, 1.25, 0, 0.6));
      emitters.push({ x: 1.15, y: 4.1, z: -1.0, kind: "smoke" }, { x: 0.35, y: 3.45, z: -1.35, kind: "smoke" });
      height = 4;
      break;
    }
    case "power_wind": {
      windows = false;
      pieces.push(p("windturbine_tall", 0, 0, 0, 0, 1.55));
      pieces.push(p("windturbine_tall_fan", 0, 2.05 * 1.55, 0, 0, 1.55, "none", { spin: "z" }));
      pieces.push(p("rock_single_C", 0.6, 0, 0.55, 1, 1.4));
      height = 4.6;
      break;
    }
    case "power_solar": {
      windows = false;
      pieces.push(p("base", 0, 0, 0, 0, [b.size, 1, b.size]));
      for (let r = 0; r < 4; r++)
        for (let c = 0; c < 3; c++) pieces.push(p("solarpanel", -1.25 + c * 1.25, 0.1, -1.35 + r * 0.9, 0, [1.25, 1.1, 1.3]));
      pieces.push(p("roofmodule_solarpanels", 1.35, 0.1, 1.35, 0, 0.55));
      height = 0.6;
      break;
    }
    case "water_tower": {
      windows = false;
      pieces.push(p("base", 0, 0, 0, 0, 1));
      pieces.push(p("watertower", 0, 0.1, 0, v * 0.4, 2.6, "#d7e3ec"));
      pieces.push(p("firehydrant", 0.75, 0.1, 0.75, 0, 1.4));
      height = 1.8;
      break;
    }
    case "water_pump": {
      windows = false;
      pieces.push(p("base", 0, 0, 0, 0, 1));
      pieces.push(p("structure_low", 0, 0.1, -0.15, 0, 0.75, "#6aa9d8"));
      pieces.push(p("pipe", 0.45, 0.1, 0.55, 0, 1));
      pieces.push(p("pipe", -0.45, 0.1, 0.55, 0, 1));
      pieces.push(p("containers_D", 0.68, 0.1, -0.7, 0, 0.7));
      height = 1;
      emitters.push({ x: 0, y: 0.9, z: -0.15, kind: "steam" });
      break;
    }
    case "fire_station": {
      pieces.push(p("building_B", 0, 0, 0, 0, [1, 0.95, 1], "#d23a2a"));
      pieces.push(p("sign_fire", 0, 1.25, 0.66, 0, 1));
      pieces.push(p("beacon_red", 0.35, 1.62, 0.2, 0, 1));
      pieces.push(p("car_police", -0.62, 0.1, 0.7, Math.PI / 2, 0.9, "#e0301e"));
      height = 1.6;
      break;
    }
    case "police": {
      pieces.push(p("building_A", 0, 0, 0, 0, [1, 0.95, 1], "#2e5fae"));
      pieces.push(p("sign_police", 0, 1.25, 0.66, 0, 1));
      pieces.push(p("beacon_blue", -0.35, 1.62, 0.2, 0, 1));
      pieces.push(p("car_police", 0.62, 0.1, 0.72, -Math.PI / 2, 0.9));
      height = 1.6;
      break;
    }
    case "clinic": {
      pieces.push(p("building_F", 0, 0, 0, 0, [1, 0.9, 1], "#f2f2f0"));
      pieces.push(p("sign_clinic", 0, 2.25, 0.2, 0, 1.2));
      height = 2.2;
      break;
    }
    case "school": {
      pieces.push(p("building_C", 0, 0, 0, 0, [1, 0.72, 1], "#e8a33a"));
      pieces.push(p("sign_school", 0, 1.1, 0.68, 0, 1));
      pieces.push(p("flagpole", 0.75, 0.1, 0.78, 0, 1));
      pieces.push(p("bench", -0.6, 0.1, 0.85, 0, 1.3));
      height = 2.2;
      break;
    }
    case "park": {
      windows = false;
      pieces.push(p("grass_pad", 0, 0, 0, 0, 1));
      pieces.push(p("fountain", 0, 0.06, 0, 0, 1));
      const trees = ["tree_single_A", "tree_single_B"];
      const corners: [number, number][] = [[-0.65, -0.65], [0.65, -0.65], [-0.65, 0.65], [0.65, 0.65]];
      corners.forEach(([x, z], k) => {
        if (hash01(v, k, 4) < 0.8) pieces.push(p(pick(trees, v, k), x, 0.06, z, hash01(v, k) * 6, 0.65 + hash01(v, k, 2) * 0.25));
        else pieces.push(p("bush", x, 0.06, z, 0, 1.8));
      });
      pieces.push(p("bench", 0, 0.06, 0.62, 0, 1.4));
      pieces.push(p("bench", 0, 0.06, -0.62, Math.PI, 1.4));
      pieces.push(p("streetlight", -0.85, 0.06, 0, 0, 0.8));
      height = 1.2;
      break;
    }
    case "landmark":
      windows = false;
      height = 3;
      break;
  }
  void mirror;
  return { pieces, height, emitters, windows };
}
