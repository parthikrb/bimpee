import { BUILD_CATALOG, type BuildKind, type Disaster, type Landmark, type Zone } from "@bimpee/shared/city";
import {
  BRIDGE_COST_MULT,
  BULLDOZE_REFUND,
  CLEAR_FOREST_COST,
  CLEAR_RUBBLE_COST,
  MAX_ACTIVE_DISASTERS,
  MAX_BRIDGE,
  MAX_BUILD_SLOPE,
  MAX_ROAD_SLOPE,
  PUMP_WATER_REACH,
} from "../sim/constants";
import { footprintProblem, rasterizePath } from "../sim/grid";
import { TileFlag, TileKind, type BuildingInfo } from "../sim/protocol";
import { tileSlopeOf } from "../sim/terrain";
import { ZONE_CODE } from "../sim/types";

/**
 * Tool previews that mirror the simulation's command rules (sim/grid.ts)
 * on the renderer's copy of the grid. They reuse the sim's own pure helpers
 * (rasterizePath, footprintProblem) and constants, so a "valid" preview is
 * exactly what the sim will accept unless the grid changed in between. The
 * sim stays authoritative: its command_result is what the shell shows.
 */
export interface GridView {
  size: number;
  /** (size+1)^2 vertex heights */
  heights: Float32Array;
  kind: Uint8Array;
  zone: Uint8Array;
  flags: Uint8Array;
  building: Uint32Array;
  /** 1 where the ground is below sea level */
  terrainWater: Uint8Array;
  buildings: Map<number, BuildingInfo>;
  funds: number;
  landmarks: Landmark[];
  activeDisasters: number;
}

export interface Preview {
  valid: boolean;
  cost: number;
  label: string;
  reason: string | null;
  /** tiles the action touches (tile indices) */
  tiles: number[];
  /** subset of tiles that are blocked */
  bad: number[];
}

const inB = (g: GridView, x: number, y: number) => x >= 0 && y >= 0 && x < g.size && y < g.size;
const money = (n: number) => `$${Math.round(Math.abs(n)).toLocaleString("en-US")}`;

/** Road along a polyline (same rasterization and pricing as placeRoad). */
export function previewRoad(g: GridView, path: [number, number][]): Preview {
  const res: Preview = { valid: false, cost: 0, label: "Road", reason: null, tiles: [], bad: [] };
  if (path.length < 2) return { ...res, reason: "a road needs at least two points" };
  for (const [x, y] of path) if (!inB(g, x, y)) return { ...res, reason: "road leaves the map" };
  const tiles = rasterizePath(path);
  if (tiles.length > 1024) return { ...res, reason: "road too long" };
  const s = g.size;
  res.tiles = tiles.map(([x, y]) => y * s + x);
  const first = tiles[0]!;
  const last = tiles[tiles.length - 1]!;
  let reason: string | null = null;
  if (g.kind[first[1] * s + first[0]] === TileKind.Water || g.kind[last[1] * s + last[0]] === TileKind.Water) {
    reason = "roads must start and end on land";
    for (const t of [first, last]) if (g.kind[t[1] * s + t[0]] === TileKind.Water) res.bad.push(t[1] * s + t[0]);
  }
  let cost = 0;
  let bridgeRun = 0;
  let count = 0;
  for (const [x, y] of tiles) {
    const i = y * s + x;
    const k = g.kind[i]!;
    if (k === TileKind.Road) {
      bridgeRun = g.terrainWater[i] ? bridgeRun + 1 : 0;
      if (bridgeRun > MAX_BRIDGE) {
        reason ??= `bridge longer than ${MAX_BRIDGE} tiles`;
        res.bad.push(i);
      }
      continue;
    }
    if (k === TileKind.Building) {
      reason ??= `blocked by a building at ${x},${y}`;
      res.bad.push(i);
      continue;
    }
    if (g.flags[i]! & TileFlag.Rubble) {
      reason ??= `rubble at ${x},${y}: bulldoze it first`;
      res.bad.push(i);
      continue;
    }
    if (k === TileKind.Water) {
      bridgeRun++;
      if (bridgeRun > MAX_BRIDGE) {
        reason ??= `bridge longer than ${MAX_BRIDGE} tiles`;
        res.bad.push(i);
      }
      cost += BUILD_CATALOG.road.cost * BRIDGE_COST_MULT;
    } else {
      bridgeRun = 0;
      if (tileSlopeOf(g.heights, s, x, y) > MAX_ROAD_SLOPE) {
        reason ??= `too steep at ${x},${y}`;
        res.bad.push(i);
      }
      cost += BUILD_CATALOG.road.cost;
      if (k === TileKind.Forest) cost += CLEAR_FOREST_COST;
    }
    count++;
  }
  if (!reason && count === 0) reason = "road already there";
  if (!reason && cost > g.funds) reason = "not enough funds";
  res.cost = cost;
  res.reason = reason;
  res.valid = !reason;
  res.label = reason ? `Road: ${reason}` : `Road ${count} tile${count === 1 ? "" : "s"} · ${money(cost)}`;
  return res;
}

const ZONE_SLOPE = MAX_BUILD_SLOPE * 1.5;

function rect(g: GridView, x0: number, y0: number, x1: number, y1: number) {
  return {
    lx: Math.max(0, Math.min(x0, x1)),
    hx: Math.min(g.size - 1, Math.max(x0, x1)),
    ly: Math.max(0, Math.min(y0, y1)),
    hy: Math.min(g.size - 1, Math.max(y0, y1)),
  };
}

/** Zone (or un-zone with null) a rectangle, same skip rules as zoneRect. */
export function previewZone(g: GridView, zone: Zone | null, x0: number, y0: number, x1: number, y1: number): Preview {
  const { lx, hx, ly, hy } = rect(g, x0, y0, x1, y1);
  const res: Preview = { valid: false, cost: 0, label: zone ? `Zone ${zone}` : "Un-zone", reason: null, tiles: [], bad: [] };
  if (lx > hx || ly > hy) return { ...res, reason: "outside the map" };
  if ((hx - lx + 1) * (hy - ly + 1) > 64 * 64) return { ...res, reason: "area too large" };
  const code = zone ? ZONE_CODE[zone] : 0;
  const s = g.size;
  let count = 0;
  for (let y = ly; y <= hy; y++)
    for (let x = lx; x <= hx; x++) {
      const i = y * s + x;
      res.tiles.push(i);
      const k = g.kind[i]!;
      if (k === TileKind.Water || k === TileKind.Road) {
        res.bad.push(i);
        continue;
      }
      if (k === TileKind.Building) {
        const id = g.building[i]!;
        const b = id ? g.buildings.get(id - 1) : undefined;
        if (!b || !(b.type === "res" || b.type === "com" || b.type === "ind")) {
          res.bad.push(i);
          continue;
        }
        if (g.zone[i] === code) continue;
      }
      if (code && tileSlopeOf(g.heights, s, x, y) > ZONE_SLOPE) {
        res.bad.push(i);
        continue;
      }
      if (g.zone[i] !== code) count++;
    }
  res.reason = count ? null : zone ? "nothing zonable here" : "nothing to un-zone";
  res.valid = count > 0;
  res.label = res.valid ? `${zone ? `Zone ${zone}` : "Un-zone"} · ${count} tile${count === 1 ? "" : "s"}` : `${res.label}: ${res.reason}`;
  return res;
}

/** Bulldoze a rectangle: refunds for buildings/roads, costs for trees/rubble (as bulldozeRect). */
export function previewBulldoze(g: GridView, x0: number, y0: number, x1: number, y1: number): Preview {
  const { lx, hx, ly, hy } = rect(g, x0, y0, x1, y1);
  const res: Preview = { valid: false, cost: 0, label: "Bulldoze", reason: null, tiles: [], bad: [] };
  if (lx > hx || ly > hy) return { ...res, reason: "outside the map" };
  if ((hx - lx + 1) * (hy - ly + 1) > 64 * 64) return { ...res, reason: "area too large" };
  const s = g.size;
  let cost = 0;
  let count = 0;
  const seen = new Set<number>();
  for (let y = ly; y <= hy; y++)
    for (let x = lx; x <= hx; x++) {
      const i = y * s + x;
      res.tiles.push(i);
      const k = g.kind[i]!;
      if (k === TileKind.Building) {
        const id = g.building[i]! - 1;
        const b = g.buildings.get(id);
        if (b && !seen.has(id)) {
          seen.add(id);
          cost -= buildingCost(g, b) * BULLDOZE_REFUND;
          count++;
          // the whole footprint goes, even outside the rectangle
          for (let dy = 0; dy < b.size; dy++) for (let dx = 0; dx < b.size; dx++) res.tiles.push((b.y + dy) * s + b.x + dx);
        }
      } else if (k === TileKind.Road) {
        cost -= BUILD_CATALOG.road.cost * (g.terrainWater[i] ? BRIDGE_COST_MULT : 1) * BULLDOZE_REFUND;
        count++;
      } else if (k === TileKind.Forest) {
        cost += CLEAR_FOREST_COST;
        count++;
      } else if (g.flags[i]! & TileFlag.Rubble) {
        cost += CLEAR_RUBBLE_COST;
        count++;
      } else if (g.zone[i]) count++;
    }
  if (!count) res.reason = "nothing to bulldoze";
  else if (cost > 0 && cost > g.funds) res.reason = "not enough funds";
  res.cost = Math.round(cost);
  res.valid = !res.reason;
  res.label = res.valid ? (res.cost < 0 ? `Bulldoze · refund ${money(res.cost)}` : `Bulldoze · ${money(res.cost)}`) : `Bulldoze: ${res.reason}`;
  return res;
}

/** what the sim charged for a building (refund base); the sim keeps its own copy */
function buildingCost(g: GridView, b: BuildingInfo): number {
  if (b.type === "landmark") return g.landmarks.find((l) => l.id === b.landmarkId)?.cost ?? 0;
  if (b.type === "res" || b.type === "com" || b.type === "ind") return 0;
  return BUILD_CATALOG[b.type as BuildKind]?.cost ?? 0;
}

function nearWater(g: GridView, x: number, y: number, size: number, reach: number) {
  for (let yy = y - reach; yy < y + size + reach; yy++)
    for (let xx = x - reach; xx < x + size + reach; xx++) if (inB(g, xx, yy) && g.terrainWater[yy * g.size + xx]) return true;
  return false;
}

function footprintTiles(g: GridView, x: number, y: number, size: number, res: Preview) {
  for (let dy = 0; dy < size; dy++)
    for (let dx = 0; dx < size; dx++) {
      const xx = x + dx;
      const yy = y + dy;
      if (!inB(g, xx, yy)) continue;
      const i = yy * g.size + xx;
      res.tiles.push(i);
      const k = g.kind[i]!;
      if (k === TileKind.Water || k === TileKind.Road || k === TileKind.Building || g.flags[i]! & TileFlag.Rubble) res.bad.push(i);
    }
}

/** Player building at top-left (x, y), as placeBuilding. */
export function previewBuild(g: GridView, kind: Exclude<BuildKind, "road">, x: number, y: number): Preview {
  const cat = BUILD_CATALOG[kind];
  const res: Preview = { valid: false, cost: cat.cost, label: cat.name, reason: null, tiles: [], bad: [] };
  footprintTiles(g, x, y, cat.size, res);
  let reason = footprintProblem(g as never, x, y, cat.size);
  if (!reason && kind === "water_pump" && !nearWater(g, x, y, cat.size, PUMP_WATER_REACH)) reason = "a water pump must be next to water";
  if (!reason && cat.cost > g.funds) reason = "not enough funds";
  if (reason && !res.bad.length) res.bad.push(...res.tiles);
  res.reason = reason;
  res.valid = !reason;
  res.label = reason ? `${cat.name}: ${reason}` : `${cat.name} · ${money(cat.cost)}`;
  return res;
}

/** Signature landmark at top-left (x, y), as placeLandmark. */
export function previewLandmark(g: GridView, id: string, x: number, y: number): Preview {
  const lm = g.landmarks.find((l) => l.id === id);
  const res: Preview = { valid: false, cost: lm?.cost ?? 0, label: lm?.name ?? "Landmark", reason: null, tiles: [], bad: [] };
  if (!lm) return { ...res, reason: "unknown landmark", label: "Landmark: unknown" };
  footprintTiles(g, x, y, lm.footprint, res);
  let reason: string | null = null;
  for (const b of g.buildings.values()) if (b.landmarkId === id) reason = "already built";
  reason ??= footprintProblem(g as never, x, y, lm.footprint);
  if (!reason && lm.cost > g.funds) reason = "not enough funds";
  if (reason && !res.bad.length) res.bad.push(...res.tiles);
  res.reason = reason;
  res.valid = !reason;
  res.label = reason ? `${lm.name}: ${reason}` : `${lm.name} · ${money(lm.cost)}`;
  return res;
}

/** Sandbox disaster at a tile. Fire needs a building within 6 tiles (sim: nearestBuilding). */
export function previewDisaster(g: GridView, kind: Disaster, x: number, y: number): Preview {
  const res: Preview = { valid: false, cost: 0, label: `Summon ${kind}`, reason: null, tiles: [], bad: [] };
  if (!inB(g, x, y)) res.reason = "outside the map";
  else if (g.activeDisasters >= MAX_ACTIVE_DISASTERS) res.reason = "too many active disasters";
  else if (kind === "fire") {
    let near = false;
    for (const b of g.buildings.values()) {
      const cx = b.x + b.size / 2;
      const cy = b.y + b.size / 2;
      if (b.type !== "park" && (cx - (x + 0.5)) ** 2 + (cy - (y + 0.5)) ** 2 <= 36) near = true;
    }
    if (!near) res.reason = "nothing to burn there";
  }
  res.valid = !res.reason;
  if (!res.valid) res.label = `${res.label}: ${res.reason}`;
  if (inB(g, x, y)) res.tiles.push(y * g.size + x);
  return res;
}

/** disaster radius in tiles for a strength (same formulas as the sim) */
export function disasterRadius(kind: Disaster, strength: number): number {
  switch (kind) {
    case "earthquake":
      return 8 + 14 * strength;
    case "tornado":
      return 1.5 + 1.5 * strength;
    case "flood":
      return 6 + 10 * strength;
    case "meteor":
      return 2 + 3 * strength;
    case "fire":
      return 3 + 5 * strength;
    default:
      return 4;
  }
}

/** L-shaped road path between two tiles: x first, like rasterizePath (straight when aligned) */
export function lPath(x0: number, y0: number, x1: number, y1: number): [number, number][] {
  if (x0 === x1 || y0 === y1) return [[x0, y0], [x1, y1]];
  return [[x0, y0], [x1, y0], [x1, y1]];
}
