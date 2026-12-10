import * as THREE from "three";
import { hash01 } from "@bimpee/engine3d";
import type { BuildingInfo } from "../sim/protocol";
import { HS, TILE, type HeightField } from "./coords";
import { encodeInstance } from "./materials";
import type { CityAssets, Pool } from "./pools";
import { recipeFor, type Piece, type Recipe } from "./recipes";
import type { SlotHandle } from "./slots";

interface PieceInst {
  piece: Piece;
  pool: Pool;
  h: SlotHandle;
  /** pack material (decode instance state) vs plain material */
  encoded: boolean;
}

export interface BuildingEntry {
  info: BuildingInfo;
  recipe: Recipe;
  insts: PieceInst[];
  /** world placement of the composition root */
  root: THREE.Matrix4;
  /** world centre on the pad */
  cx: number;
  cy: number;
  cz: number;
  yaw: number;
  tint: THREE.Color;
  /** pop-in progress (1 = done) */
  pop: number;
  /** sink-away progress for pending removals */
  sink: number;
  key: string;
}

/** visual identity: changes here rebuild the pieces; state-only changes recolour in place */
const keyOf = (b: BuildingInfo) => `${b.type}|${b.level}|${b.variant}|${b.rot}|${b.x}|${b.y}|${b.size}|${b.landmarkId ?? ""}`;
const stateOf = (b: BuildingInfo) => `${b.powered ? 1 : 0}${b.abandoned ? 1 : 0}${Math.round(b.damage * 4)}${b.onFire ? 1 : 0}`;

const m4 = new THREE.Matrix4();
const m5 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const axis = new THREE.Vector3();
const col = new THREE.Color();
const WHITE = new THREE.Color(1, 1, 1);
const fixedTint = new Map<string, THREE.Color>();

export const sectorKey = (x: number, y: number, size: number) => {
  const h = Math.ceil(size / 2);
  return `s${Math.floor(x / h)}${Math.floor(y / h)}`;
};

/** facing yaw: model front is +z; rot 0 north(-z) 1 east(+x) 2 south(+z) 3 west(-x) */
export const yawForRot = (rot: number) => ((2 - (rot & 3)) * Math.PI) / 2;

const easeOutBack = (t: number) => {
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/**
 * All sim buildings except landmarks' bodies, as instanced pieces. sync()
 * diffs the building list: new ones pop in, changed ones are rebuilt or
 * recoloured in place, removed ones are handed back so the caller can turn
 * them into debris (or they sink away).
 */
export class BuildingLayer {
  readonly entries = new Map<number, BuildingEntry>();
  private readonly states = new Map<number, string>();
  /** removed from the sim, waiting (briefly) for a collapse event */
  readonly pending = new Map<number, { entry: BuildingEntry; age: number }>();
  private readonly spinners: { entry: BuildingEntry; inst: PieceInst }[] = [];
  private readonly animating = new Set<BuildingEntry>();
  private first = true;
  private spin = 0;

  constructor(
    private readonly assets: CityAssets,
    private readonly roofs: THREE.Color[],
    private field: HeightField,
    private readonly onPop: (e: BuildingEntry) => void,
  ) {}

  setField(f: HeightField) {
    this.field = f;
    for (const e of this.entries.values()) this.place(e);
  }

  /** pad height (height units) for a footprint: mean of its corner heights (matches terrain flattening) */
  static padHeight(field: HeightField, b: { x: number; y: number; size: number }): number {
    let sum = 0;
    let n = 0;
    for (let dy = 0; dy <= b.size; dy++)
      for (let dx = 0; dx <= b.size; dx++) {
        sum += field.vh(b.x + dx, b.y + dy);
        n++;
      }
    return sum / n;
  }

  sync(list: BuildingInfo[]): BuildingEntry[] {
    const seen = new Set<number>();
    const removed: BuildingEntry[] = [];
    for (const b of list) {
      seen.add(b.id);
      const e = this.entries.get(b.id);
      if (!e) {
        this.add(b, !this.first);
        continue;
      }
      const k = keyOf(b);
      if (k !== e.key) {
        this.removeInsts(e);
        this.entries.delete(b.id);
        this.add(b, true);
      } else if (stateOf(b) !== this.states.get(b.id)) {
        e.info = b;
        this.states.set(b.id, stateOf(b));
        this.place(e);
      } else e.info = b;
    }
    for (const [id, e] of this.entries) {
      if (seen.has(id)) continue;
      this.entries.delete(id);
      this.states.delete(id);
      this.animating.delete(e);
      this.pending.set(id, { entry: e, age: 0 });
      removed.push(e);
    }
    this.first = false;
    return removed;
  }

  /** remove a pending entry's instances now (debris took over) */
  finish(id: number) {
    const p = this.pending.get(id);
    if (!p) return null;
    this.pending.delete(id);
    this.removeInsts(p.entry);
    return p.entry;
  }

  private add(b: BuildingInfo, animate: boolean) {
    const recipe = recipeFor(b);
    const tint = b.type === "res" || b.type === "com" || b.type === "ind" ? this.roofs[b.variant % this.roofs.length]!.clone() : WHITE.clone();
    if (b.type === "ind") tint.lerp(WHITE, 0.8);
    const e: BuildingEntry = { info: b, recipe, insts: [], root: new THREE.Matrix4(), cx: 0, cy: 0, cz: 0, yaw: yawForRot(b.rot), tint, pop: animate ? 0 : 1, sink: 0, key: keyOf(b) };
    for (const piece of recipe.pieces) {
      if (!this.assets.has(piece.model)) continue;
      // 2x2 map sectors so frustum culling (camera and shadow) can skip far instances
      const pool = this.assets.pool(piece.model, { key: sectorKey(b.x, b.y, this.field.size) });
      const encoded = !!this.assets.manifest.models[piece.model];
      const h = pool.add(m4.identity());
      const inst = { piece, pool, h, encoded };
      e.insts.push(inst);
      if (piece.spin) this.spinners.push({ entry: e, inst });
    }
    this.entries.set(b.id, e);
    this.states.set(b.id, stateOf(b));
    this.place(e);
    if (animate) {
      this.animating.add(e);
      this.onPop(e);
    }
  }

  private removeInsts(e: BuildingEntry) {
    for (const i of e.insts) i.pool.remove(i.h);
    for (let k = this.spinners.length - 1; k >= 0; k--) if (this.spinners[k]!.entry === e) this.spinners.splice(k, 1);
    e.insts.length = 0;
  }

  /** compute world placement + write every piece */
  private place(e: BuildingEntry) {
    const b = e.info;
    const pad = BuildingLayer.padHeight(this.field, b) * HS;
    e.cx = (b.x + b.size / 2) * TILE;
    e.cz = (b.y + b.size / 2) * TILE;
    e.cy = pad;
    const scale = e.pop >= 1 ? 1 : Math.max(0.001, easeOutBack(e.pop));
    const sink = e.sink;
    q.setFromAxisAngle(v3.set(0, 1, 0), e.yaw);
    // damage: lean away along a stable random axis
    if (b.damage > 0.05) {
      const a = hash01(b.id, 77) * Math.PI * 2;
      axis.set(Math.cos(a), 0, Math.sin(a));
      q.premultiply(m5Quat.setFromAxisAngle(axis, Math.min(0.16, b.damage * 0.16)));
    }
    s3.set(1, scale, 1).multiplyScalar(1).setX(0.85 + 0.15 * scale).setZ(0.85 + 0.15 * scale);
    e.root.compose(v3.set(e.cx, pad - sink * e.recipe.height * 1.1 - (b.damage > 0.5 ? 0.1 : 0), e.cz), q, s3);
    this.writePieces(e);
  }

  private writePieces(e: BuildingEntry) {
    const b = e.info;
    const lit = e.recipe.windows && b.powered && !b.abandoned;
    for (const inst of e.insts) {
      const pc = inst.piece;
      const s = pc.s;
      if (typeof s === "number") s3.set(s, s, s);
      else s3.set(s[0], s[1], s[2]);
      q.setFromAxisAngle(v3.set(0, 1, 0), pc.ry);
      if (pc.spin === "z") q.multiply(m5Quat.setFromAxisAngle(v3.set(0, 0, 1), this.spin * (1 + (b.id % 5) * 0.07) + b.id));
      m5.compose(v3.set(pc.x, pc.y, pc.z), q, s3);
      m4.multiplyMatrices(e.root, m5);
      let tint: THREE.Color = WHITE;
      if (pc.tint === "roof") tint = e.tint;
      else if (pc.tint !== "none") {
        let t = fixedTint.get(pc.tint);
        if (!t) fixedTint.set(pc.tint, (t = new THREE.Color(pc.tint)));
        tint = t;
      }
      if (inst.encoded) encodeInstance(col, tint, lit, b.abandoned, b.damage);
      else col.copy(tint);
      inst.pool.set(inst.h, m4, col);
    }
  }

  update(dt: number) {
    this.spin += dt * 2.2;
    for (const e of this.animating) {
      e.pop = Math.min(1, e.pop + dt * 1.8);
      this.place(e);
      if (e.pop >= 1) this.animating.delete(e);
    }
    for (const s of this.spinners) {
      // only the rotor pieces need rewriting
      const e = s.entry;
      if (e.info.damage >= 0.9) continue;
      this.writeOne(e, s.inst);
    }
    for (const [id, p] of this.pending) {
      p.age += dt;
      if (p.age > 0.4) {
        // no collapse event came: sink into the ground with dust
        p.entry.sink = Math.min(1, (p.age - 0.4) * 2.5);
        this.place(p.entry);
        if (p.entry.sink >= 1) {
          this.pending.delete(id);
          this.removeInsts(p.entry);
        }
      }
    }
  }

  private writeOne(e: BuildingEntry, inst: PieceInst) {
    const pc = inst.piece;
    const s = typeof pc.s === "number" ? s3.set(pc.s, pc.s, pc.s) : s3.set(pc.s[0], pc.s[1], pc.s[2]);
    q.setFromAxisAngle(v3.set(0, 1, 0), pc.ry);
    q.multiply(m5Quat.setFromAxisAngle(v3.set(0, 0, 1), this.spin * (1 + (e.info.id % 5) * 0.07) + e.info.id));
    m5.compose(v3.set(pc.x, pc.y, pc.z), q, s);
    m4.multiplyMatrices(e.root, m5);
    inst.pool.set(inst.h, m4, WHITE);
  }

  /** world-space bounding box of an entry (for debris) */
  boundsOf(e: BuildingEntry, out: THREE.Box3): THREE.Box3 {
    const half = (e.info.size * TILE) / 2;
    const w = half * (e.info.type === "res" || e.info.type === "com" ? 0.62 : 0.8);
    out.min.set(e.cx - w, e.cy + 0.1, e.cz - w);
    out.max.set(e.cx + w, e.cy + Math.max(0.6, e.recipe.height), e.cz + w);
    return out;
  }

  /** buildings currently burning / smoking / unpowered, for FX + icons (no allocation per call) */
  each(fn: (e: BuildingEntry) => void) {
    for (const e of this.entries.values()) fn(e);
  }

  dispose() {
    for (const e of this.entries.values()) this.removeInsts(e);
    for (const p of this.pending.values()) this.removeInsts(p.entry);
    this.entries.clear();
    this.pending.clear();
    this.spinners.length = 0;
    this.animating.clear();
  }
}

const m5Quat = new THREE.Quaternion();
