/**
 * Road auto-tiling from the sim's connection bits (1 N(y-1), 2 E(x+1),
 * 4 S(y+1), 8 W(x-1)). KayKit road tiles: straight runs N-S, corner joins
 * E+S, tsplit joins N+E+S. A model rotated by +90deg about Y maps S->E,
 * E->N, N->W, W->S, i.e. rotates the bit mask down by one.
 */

export type RoadModelId = "road_straight" | "road_straight_crossing" | "road_corner_curved" | "road_tsplit" | "road_junction";

export const N = 1;
export const E = 2;
export const S = 4;
export const W = 8;

/** bits after rotating the model k quarter turns (+90deg each) about +Y */
export function rotateBits(bits: number, k: number): number {
  let b = bits & 15;
  for (let i = 0; i < (((k % 4) + 4) % 4); i++) b = ((b >> 1) | ((b & 1) << 3)) & 15;
  return b;
}

export const bitCount = (b: number) => (b & 1) + ((b >> 1) & 1) + ((b >> 2) & 1) + ((b >> 3) & 1);

const BASE: [RoadModelId, number][] = [
  ["road_junction", N | E | S | W],
  ["road_tsplit", N | E | S],
  ["road_corner_curved", E | S],
  ["road_straight", N | S],
];

export interface RoadTile {
  model: RoadModelId;
  /** quarter turns about +Y (rotation.y = rot * PI / 2) */
  rot: number;
}

/**
 * Model + rotation for a road tile. `crossing` swaps a straight piece for the
 * zebra-crossing variant (used next to intersections).
 */
export function autotile(bits: number, crossing = false): RoadTile {
  const b = bits & 15;
  const n = bitCount(b);
  if (n <= 1) {
    // dead end / lone tile: a straight piece along the connection
    const rot = b === E || b === W ? 1 : 0;
    return { model: "road_straight", rot };
  }
  for (const [model, base] of BASE) {
    if (bitCount(base) !== n) continue;
    for (let k = 0; k < 4; k++) {
      if (rotateBits(base, k) === b) {
        const m = model === "road_straight" && crossing ? "road_straight_crossing" : model;
        // the crossing model's stripes run across the road like the straight one; same rotation
        return { model: m, rot: k };
      }
    }
  }
  return { model: "road_junction", rot: 0 };
}

/** true when a straight tile touches an intersection along its axis */
export function nextToIntersection(roads: Uint8Array, size: number, x: number, y: number): boolean {
  const b = roads[y * size + x]!;
  const at = (xx: number, yy: number) => (xx < 0 || yy < 0 || xx >= size || yy >= size ? 0 : roads[yy * size + xx]!);
  if (b === (N | S)) return bitCount(at(x, y - 1)) >= 3 || bitCount(at(x, y + 1)) >= 3;
  if (b === (E | W)) return bitCount(at(x + 1, y)) >= 3 || bitCount(at(x - 1, y)) >= 3;
  return false;
}
