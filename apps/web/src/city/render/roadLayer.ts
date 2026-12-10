import * as THREE from "three";
import { hash01 } from "@bimpee/engine3d";
import { TileKind } from "../sim/protocol";
import { HS, TILE, type HeightField } from "./coords";
import type { CityAssets, Pool } from "./pools";
import { autotile, bitCount, E, N, nextToIntersection, S, W } from "./roads";

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);

/** bridge deck height (world) */
export const bridgeDeckY = (field: HeightField) => field.waterLevel * HS + 0.14;

/**
 * Roads (draped on the terrain by the road material), bridges on pillars,
 * streetlights with night light pools and glowing lamps, traffic lights at
 * intersections and a few hydrants. Rebuilt whenever the road mask changes.
 */
export class RoadLayer {
  private last: Uint8Array | null = null;
  private lastKinds: Uint8Array | null = null;
  private pools: Pool[] = [];
  /** world positions of streetlight lamps (for night light) */
  readonly lamps: THREE.Vector3[] = [];

  constructor(
    private readonly assets: CityAssets,
    private readonly roadMaterial: THREE.Material,
  ) {}

  private pool(id: string, opts: { draped?: boolean; shadow?: boolean } = {}): Pool {
    const p = this.assets.pool(id, opts.draped ? { key: "draped", material: this.roadMaterial, castShadow: false, receiveShadow: true } : { castShadow: opts.shadow ?? true });
    if (!this.pools.includes(p)) this.pools.push(p);
    return p;
  }

  /** rebuild if roads changed; returns true when rebuilt */
  sync(field: HeightField, kind: Uint8Array, roads: Uint8Array, force = false): boolean {
    if (!force && this.last && sameRoads(this.last, roads, this.lastKinds!, kind)) return false;
    this.last = new Uint8Array(roads);
    this.lastKinds = new Uint8Array(kind);
    for (const p of this.pools) p.clear();
    this.lamps.length = 0;
    const s = field.size;
    const deck = bridgeDeckY(field);
    for (let y = 0; y < s; y++) {
      for (let x = 0; x < s; x++) {
        const i = y * s + x;
        if (kind[i] !== TileKind.Road) continue;
        const bits = roads[i]!;
        const crossing = nextToIntersection(roads, s, x, y) && hash01(x, y, 5) < 0.7;
        const t = autotile(bits, crossing);
        const cx = (x + 0.5) * TILE;
        const cz = (y + 0.5) * TILE;
        const bridge = field.isWater(x, y);
        q.setFromAxisAngle(UP, (t.rot * Math.PI) / 2);
        if (bridge) {
          m4.compose(v3.set(cx, deck, cz), q, s3);
          this.pool(t.model).add(m4);
          // deck slab + railings oriented with the road axis
          const alongX = bits === (E | W) || bits === E || bits === W;
          q.setFromAxisAngle(UP, alongX ? Math.PI / 2 : 0);
          m4.compose(v3.set(cx, deck, cz), q, s3);
          this.pool("bridge_deck").add(m4);
          if ((x + y) % 2 === 0) {
            const bed = field.naturalAt(x + 0.5, y + 0.5) * HS;
            const hgt = Math.max(0.2, deck - 0.12 - bed + 0.3);
            m4.compose(v3.set(cx, deck - 0.12, cz), q, v3b.set(1, hgt, 1));
            this.pool("bridge_pillar").add(m4);
          }
          continue;
        }
        m4.compose(v3.set(cx, 0, cz), q, s3);
        this.pool(t.model, { draped: true }).add(m4);
        const n = bitCount(bits);
        // streetlights every third tile on straight roads, alternating sides
        const straightNS = bits === (N | S) || bits === N || bits === S;
        const straightEW = bits === (E | W) || bits === E || bits === W;
        if ((straightNS && y % 3 === 0) || (straightEW && x % 3 === 0)) {
          const side = (straightNS ? Math.floor(y / 3) : Math.floor(x / 3)) % 2 === 0 ? 1 : -1;
          // lamp model: pole at origin, arm towards -x; put pole on the sidewalk, arm over the road
          const yaw = straightNS ? (side > 0 ? 0 : Math.PI) : side > 0 ? Math.PI / 2 : -Math.PI / 2;
          const ox = straightNS ? side * 0.84 : 0;
          const oz = straightEW ? -side * 0.84 : 0;
          const px = cx + ox;
          const pz = cz + oz;
          const gy = field.naturalAt(px / TILE, pz / TILE) * HS + 0.1;
          q.setFromAxisAngle(UP, yaw);
          m4.compose(v3.set(px, gy, pz), q, s3);
          this.pool("streetlight").add(m4);
          // lamp head is at the arm tip (-0.22, 0.93) in model space
          const lx = px + Math.cos(yaw) * -0.22;
          const lz = pz - Math.sin(yaw) * -0.22;
          const lamp = new THREE.Vector3(lx, gy + 0.9, lz);
          this.lamps.push(lamp);
          m4.compose(lamp, q.identity(), s3);
          this.pool("lamp_glow", { shadow: false }).add(m4);
          const ry = field.naturalAt(lx / TILE, lz / TILE) * HS + 0.12;
          m4.compose(v3.set(lx, ry, lz), q.identity(), s3);
          this.pool("light_pool", { shadow: false }).add(m4);
        } else if (n >= 3 && hash01(x, y, 9) < 0.8) {
          // traffic light on one corner, facing the intersection
          const corner = Math.floor(hash01(x, y, 3) * 4);
          const sx = corner & 1 ? 1 : -1;
          const sz = corner & 2 ? 1 : -1;
          const px = cx + sx * 0.86;
          const pz = cz + sz * 0.86;
          q.setFromAxisAngle(UP, Math.atan2(-sx, -sz) + Math.PI / 4);
          m4.compose(v3.set(px, field.naturalAt(px / TILE, pz / TILE) * HS + 0.1, pz), q, s3);
          this.pool("trafficlight_A").add(m4);
        } else if (n === 2 && !straightNS && !straightEW && hash01(x, y, 11) < 0.3) {
          const px = cx + (hash01(x, y, 12) < 0.5 ? -0.85 : 0.85);
          const pz = cz + (hash01(x, y, 13) < 0.5 ? -0.85 : 0.85);
          q.setFromAxisAngle(UP, hash01(x, y) * 6);
          m4.compose(v3.set(px, field.naturalAt(px / TILE, pz / TILE) * HS + 0.1, pz), q, s3);
          this.pool("firehydrant").add(m4);
        }
      }
    }
    for (const p of this.pools) p.commit();
    return true;
  }

  /** night light pools + lamp glow */
  setNight(night: number, blackout: number, poolMat: THREE.MeshBasicMaterial, lampMat: THREE.MeshBasicMaterial) {
    const on = night * (1 - blackout);
    poolMat.opacity = on * 0.55;
    poolMat.visible = on > 0.01;
    lampMat.color.setRGB(0.25 + 1.6 * on, 0.22 + 1.25 * on, 0.18 + 0.7 * on);
  }

  dispose() {
    for (const p of this.pools) p.clear();
    this.pools = [];
    this.lamps.length = 0;
  }
}

const v3b = new THREE.Vector3();

function sameRoads(a: Uint8Array, b: Uint8Array, ka: Uint8Array, kb: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
    if ((ka[i] === TileKind.Road) !== (kb[i] === TileKind.Road)) return false;
  }
  return true;
}
