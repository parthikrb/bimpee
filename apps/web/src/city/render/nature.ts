import * as THREE from "three";
import { hash01 } from "@bimpee/engine3d";
import { TileFlag, TileKind } from "../sim/protocol";
import { HS, TILE, type HeightField } from "./coords";
import { sectorKey } from "./buildings";
import type { CityAssets, Pool } from "./pools";

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);
const col = new THREE.Color();

const FOREST_SMALL = ["trees_A_small", "trees_B_small"];
const FOREST_MED = ["trees_A_medium", "trees_B_medium"];
const FOREST_BIG = ["trees_A_large", "trees_B_large"];
const ROCKS = ["rock_single_A", "rock_single_B", "rock_single_C", "rock_single_D", "rock_single_E"];

/** what a tile contributes to the landscape layer */
function classOf(kind: number, zone: number, flags: number): number {
  if (kind === TileKind.Forest) return 1;
  if (kind === TileKind.Water) return 3;
  if (kind === TileKind.Land && !zone) return flags & TileFlag.Rubble ? 4 : 2;
  return 0;
}

/**
 * Forests (instanced KayKit tree clusters with size/rotation/tint variety
 * driven by the generation-time density), scattered single trees, rocks and
 * bushes on open land, reeds and lilies in the shallows, and rubble heaps.
 */
export class NatureLayer {
  private classes: Uint8Array | null = null;
  private pools: Pool[] = [];

  constructor(
    private readonly assets: CityAssets,
    private readonly climate: string,
  ) {}

  private sector = "";
  private pool(id: string, shadow = true): Pool {
    const p = this.assets.pool(id, { castShadow: shadow, key: this.sector });
    if (!this.pools.includes(p)) this.pools.push(p);
    return p;
  }

  sync(field: HeightField, forest: Uint8Array, kind: Uint8Array, zone: Uint8Array, flags: Uint8Array, force = false): boolean {
    const n = kind.length;
    const cls = new Uint8Array(n);
    for (let i = 0; i < n; i++) cls[i] = classOf(kind[i]!, zone[i]!, flags[i]!);
    if (!force && this.classes && sameArr(this.classes, cls)) return false;
    this.classes = cls;
    for (const p of this.pools) p.clear();
    const s = field.size;
    const arid = this.climate === "arid";
    const arctic = this.climate === "arctic";
    const autumn = false;
    for (let y = 0; y < s; y++)
      for (let x = 0; x < s; x++) {
        const i = y * s + x;
        const c = cls[i]!;
        const h = (k: number) => hash01(x, y, k);
        this.sector = sectorKey(x, y, s);
        if (c === 1) {
          const d = forest[i]! / 255;
          const list = d > 0.72 ? FOREST_BIG : d > 0.5 ? FOREST_MED : FOREST_SMALL;
          const model = list[Math.floor(h(1) * list.length)]!;
          const jx = (h(2) - 0.5) * 0.35;
          const jz = (h(3) - 0.5) * 0.35;
          const fx = x + 0.5 + jx / TILE;
          const fy = y + 0.5 + jz / TILE;
          const gy = field.naturalAt(fx, fy) * HS;
          // hex-pack trees: rotate in 60deg steps plus jitter so neighbours don't repeat
          q.setFromAxisAngle(UP, Math.floor(h(4) * 6) * (Math.PI / 3) + (h(5) - 0.5) * 0.4);
          const sc = 0.9 + h(6) * 0.25;
          s3.set(sc, sc * (0.9 + h(7) * 0.3), sc);
          m4.compose(v3.set(fx * TILE, gy - 0.02, fy * TILE), q, s3);
          // subtle per-tree tint variety (instance colour multiplies the pack material: keep <= 1 and decode-safe)
          const t = arctic ? 0.95 : 0.82 + h(8) * 0.18;
          col.setRGB(t * (autumn ? 1.1 : 1), t, t * (arid ? 0.85 : 1));
          this.pool(model).add(m4, col);
        } else if (c === 2) {
          const r = h(10);
          if (r < (arid ? 0.03 : 0.07)) {
            this.scatter(field, x, y, arid ? "rock_single_C" : h(11) < 0.5 ? "tree_single_A" : "tree_single_B", 0.75 + h(12) * 0.4, h);
            if (h(13) < 0.5) this.scatter(field, x, y, "bush", 1.4, (k) => h(k + 20));
          } else if (r < 0.11) this.scatter(field, x, y, ROCKS[Math.floor(h(14) * ROCKS.length)]!, 1.2 + h(15) * 1.5, h, false);
          else if (r < 0.16 && !arid) this.scatter(field, x, y, "bush", 1.2 + h(16), h);
        } else if (c === 3) {
          // shallows next to land: reeds and lilies
          if (field.tileMean(x, y) > field.waterLevel - 0.35 && h(17) < 0.35) {
            const model = h(18) < 0.5 ? (h(19) < 0.5 ? "waterlily_A" : "waterlily_B") : h(19) < 0.5 ? "waterplant_A" : "waterplant_B";
            const fx = x + 0.2 + h(20) * 0.6;
            const fy = y + 0.2 + h(21) * 0.6;
            const lily = model.startsWith("waterlily");
            const gy = lily ? field.waterY + 0.005 : Math.max(field.naturalAt(fx, fy) * HS, field.waterY - 0.15);
            q.setFromAxisAngle(UP, h(22) * 6.28);
            const sc = lily ? 2.2 : 2.6;
            m4.compose(v3.set(fx * TILE, gy, fy * TILE), q, s3.set(sc, sc, sc));
            this.pool(model, false).add(m4);
          }
        } else if (c === 4) {
          // rubble heap left by a collapse
          const gy = field.naturalAt(x + 0.5, y + 0.5) * HS;
          q.setFromAxisAngle(UP, h(23) * 6.28);
          m4.compose(v3.set((x + 0.5) * TILE, gy, (y + 0.5) * TILE), q, s3.set(1.1, 0.7, 1.1));
          this.pool("building_destroyed").add(m4, col.setRGB(0.75, 0.72, 0.7));
        }
      }
    for (const p of this.pools) p.commit();
    return true;
  }

  private scatter(field: HeightField, x: number, y: number, model: string, scale: number, h: (k: number) => number, shadow = true) {
    const fx = x + 0.2 + h(30) * 0.6;
    const fy = y + 0.2 + h(31) * 0.6;
    q.setFromAxisAngle(UP, h(32) * 6.28);
    m4.compose(v3.set(fx * TILE, field.naturalAt(fx, fy) * HS - 0.02, fy * TILE), q, s3.set(scale, scale, scale));
    this.pool(model, shadow).add(m4);
  }

  dispose() {
    for (const p of this.pools) p.clear();
    this.pools = [];
  }
}

function sameArr(a: Uint8Array, b: Uint8Array) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}
