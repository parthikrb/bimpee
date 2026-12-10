import type * as THREE from "three";
import { TileFlag, TileKind, type TilesMsg } from "../sim/protocol";

export type OverlayKind = "none" | "power" | "water" | "pollution" | "land_value" | "traffic";

const lerp3 = (a: number[], b: number[], t: number) => [a[0]! + (b[0]! - a[0]!) * t, a[1]! + (b[1]! - a[1]!) * t, a[2]! + (b[2]! - a[2]!) * t];

/** colour ramp over stops (0..1) */
function ramp(stops: number[][], t: number): number[] {
  const x = Math.max(0, Math.min(0.9999, t)) * (stops.length - 1);
  const i = Math.floor(x);
  return lerp3(stops[i]!, stops[i + 1]!, x - i);
}

const GOOD = [80, 230, 120];
const BAD = [255, 70, 60];
const WATER_OK = [70, 170, 255];
const WATER_BAD = [255, 150, 40];
const POLL = [[255, 240, 120], [230, 140, 40], [140, 40, 90]];
const LAND = [[230, 70, 60], [250, 210, 80], [80, 220, 120], [60, 200, 255]];
const TRAFFIC = [[80, 220, 120], [250, 210, 60], [255, 70, 50]];

/**
 * Data overlays as a size x size RGBA heatmap the terrain shader blends in.
 * Traffic is measured on the main thread from car positions (decaying
 * per-tile density).
 */
export class OverlayMap {
  kind: OverlayKind = "none";
  readonly traffic: Float32Array;

  constructor(readonly size: number) {
    this.traffic = new Float32Array(size * size);
  }

  /** accumulate car density from a frame (tile space [x, y, h, kind]*) */
  addCars(cars: Float32Array, dt: number) {
    const s = this.size;
    const decay = Math.exp(-dt * 0.5);
    for (let i = 0; i < this.traffic.length; i++) this.traffic[i]! *= decay;
    for (let j = 0; j < cars.length; j += 4) {
      const x = Math.floor(cars[j]!);
      const y = Math.floor(cars[j + 1]!);
      if (x >= 0 && y >= 0 && x < s && y < s) this.traffic[y * s + x]! += dt * 1.2;
    }
  }

  /** write the overlay into tex (RGBA8) */
  write(tex: THREE.DataTexture, tiles: TilesMsg | null) {
    const data = tex.image.data as Uint8Array;
    data.fill(0);
    if (this.kind === "none" || !tiles) {
      tex.needsUpdate = true;
      return;
    }
    const n = this.size * this.size;
    for (let i = 0; i < n; i++) {
      const k = tiles.kind[i]!;
      const f = tiles.flags[i]!;
      let c: number[] | null = null;
      let a = 0;
      const developed = k === TileKind.Building || tiles.zone[i]! > 0;
      switch (this.kind) {
        case "power":
          if (developed) {
            c = f & TileFlag.Powered ? GOOD : BAD;
            a = 0.9;
          } else if (k === TileKind.Road && f & TileFlag.Powered) {
            c = GOOD;
            a = 0.35;
          }
          break;
        case "water":
          if (developed) {
            c = f & TileFlag.Watered ? WATER_OK : WATER_BAD;
            a = 0.9;
          }
          break;
        case "pollution": {
          const p = tiles.pollution[i]! / 255;
          if (p > 0.03) {
            c = ramp(POLL, p * 1.3);
            a = Math.min(0.95, 0.25 + p * 1.4);
          }
          break;
        }
        case "land_value":
          if (k !== TileKind.Water) {
            c = ramp(LAND, tiles.landValue[i]! / 255);
            a = 0.8;
          }
          break;
        case "traffic":
          if (k === TileKind.Road) {
            const t = Math.min(1, this.traffic[i]! / 3);
            c = ramp(TRAFFIC, t);
            a = 0.95;
          }
          break;
      }
      if (c) {
        data[i * 4] = c[0]!;
        data[i * 4 + 1] = c[1]!;
        data[i * 4 + 2] = c[2]!;
        data[i * 4 + 3] = Math.round(a * 255);
      }
    }
    tex.needsUpdate = true;
  }
}
