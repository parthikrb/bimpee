import { TILE } from "../sim/protocol";

/**
 * World space: tile (x, y) spans [x*TILE, (x+1)*TILE] on world x and the same
 * on world z; "tile space" floats (fx, fy) are world / TILE. Heights from the
 * sim are in height units; world y = height * HS.
 */
export { TILE };
/** world units per sim height unit (gentle, miniature relief) */
export const HS = 0.5;
/** water surface sits this far below the sea-level line so shore tiles read as land */
export const WATER_SINK = 0.06;

export const tileToWorld = (t: number) => t * TILE;
export const worldToTile = (w: number) => w / TILE;

/**
 * Terrain heights as the renderer draws them: the sim's vertex heights
 * (bilinear inside a tile) plus optional per-tile flattening (building pads).
 */
export class HeightField {
  readonly V: number;
  /** per-tile flattened height (height units) or NaN for natural ground */
  readonly flat: Float32Array;

  constructor(
    readonly size: number,
    readonly heights: Float32Array,
    readonly waterLevel: number,
  ) {
    this.V = size + 1;
    this.flat = new Float32Array(size * size).fill(NaN);
    let m = -Infinity;
    for (let i = 0; i < heights.length; i++) if (heights[i]! > m) m = heights[i]!;
    this.maxH = m;
  }
  private readonly maxH: number;

  vh(vx: number, vy: number): number {
    const s = this.size;
    const x = vx < 0 ? 0 : vx > s ? s : vx;
    const y = vy < 0 ? 0 : vy > s ? s : vy;
    return this.heights[y * this.V + x]!;
  }

  tileMean(x: number, y: number): number {
    return (this.vh(x, y) + this.vh(x + 1, y) + this.vh(x, y + 1) + this.vh(x + 1, y + 1)) * 0.25;
  }

  tileSlope(x: number, y: number): number {
    const a = this.vh(x, y);
    const b = this.vh(x + 1, y);
    const c = this.vh(x, y + 1);
    const d = this.vh(x + 1, y + 1);
    return Math.max(a, b, c, d) - Math.min(a, b, c, d);
  }

  /** natural water: the tile's mean corner height is below sea level (same rule as the sim) */
  isWater(x: number, y: number): boolean {
    return this.tileMean(x, y) < this.waterLevel;
  }

  /** natural ground height (height units) at tile-space coords, bilinear per tile */
  naturalAt(fx: number, fy: number): number {
    const s = this.size;
    const cx = fx < 0 ? 0 : fx > s ? s : fx;
    const cy = fy < 0 ? 0 : fy > s ? s : fy;
    let x = Math.floor(cx);
    let y = Math.floor(cy);
    if (x >= s) x = s - 1;
    if (y >= s) y = s - 1;
    const u = cx - x;
    const v = cy - y;
    const a = this.vh(x, y);
    const b = this.vh(x + 1, y);
    const c = this.vh(x, y + 1);
    const d = this.vh(x + 1, y + 1);
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  }

  /** drawn ground height (height units): flattened pads win over natural ground */
  groundAt(fx: number, fy: number): number {
    const x = Math.floor(fx);
    const y = Math.floor(fy);
    if (x >= 0 && y >= 0 && x < this.size && y < this.size) {
      const f = this.flat[y * this.size + x]!;
      if (f === f) return f;
    }
    return this.naturalAt(fx, fy);
  }

  /** world y of the drawn ground at tile-space coords */
  worldY(fx: number, fy: number): number {
    return this.groundAt(fx, fy) * HS;
  }

  get waterY(): number {
    return this.waterLevel * HS - WATER_SINK;
  }

  /** highest drawn ground (natural or flattened), height units */
  maxHeight(): number {
    let m = this.maxH;
    const f = this.flat;
    for (let i = 0; i < f.length; i++) if (f[i]! > m) m = f[i]!;
    return m;
  }
}

/**
 * Ray vs drawn ground (heightfield ray-march + bisection). Origin/direction in
 * world space. Returns tile-space coords of the hit, or null when the ray
 * misses the map. Water counts as a surface at sea level.
 */
export function pickGround(
  field: HeightField,
  ox: number,
  oy: number,
  oz: number,
  dx: number,
  dy: number,
  dz: number,
  out: { fx: number; fy: number; wy: number },
): boolean {
  const top = (field.maxHeight() + 0.5) * HS;
  const surf = (fx: number, fy: number) => Math.max(field.worldY(fx, fy), field.waterY);
  let t0 = 0;
  if (oy > top) {
    if (dy >= 0) return false;
    t0 = (oy - top) / -dy;
  }
  const len = Math.hypot(dx, dy, dz) || 1;
  const step = 0.2 / len;
  const tMax = t0 + 4000 / len;
  let prevT = t0;
  for (let t = t0; t < tMax; t += step) {
    const x = ox + dx * t;
    const y = oy + dy * t;
    const z = oz + dz * t;
    const fx = x / TILE;
    const fy = z / TILE;
    if (y < surf(fx, fy)) {
      let a = prevT;
      let b = t;
      for (let k = 0; k < 16; k++) {
        const m = (a + b) * 0.5;
        if (oy + dy * m < surf((ox + dx * m) / TILE, (oz + dz * m) / TILE)) b = m;
        else a = m;
      }
      out.fx = (ox + dx * b) / TILE;
      out.fy = (oz + dz * b) / TILE;
      out.wy = oy + dy * b;
      return out.fx >= 0 && out.fy >= 0 && out.fx < field.size && out.fy < field.size;
    }
    if (y < -50) break;
    prevT = t;
  }
  return false;
}
