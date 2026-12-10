import * as THREE from "three";
import { InstancedModel, lerpAngle } from "@bimpee/engine3d";
import { HS, TILE, type HeightField } from "./coords";
import type { CityAssets } from "./pools";
import { bridgeDeckY } from "./roadLayer";

const KINDS = ["car_sedan", "car_hatchback", "car_stationwagon", "car_taxi", "car_police"] as const;
const MAX_CARS = 1024;

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const qp = new THREE.Quaternion();
const v3 = new THREE.Vector3();
const ONE = new THREE.Vector3(1, 1, 1);
const UP = new THREE.Vector3(0, 1, 0);
const RIGHT = new THREE.Vector3(1, 0, 0);
const col = new THREE.Color();

/**
 * Match the new car list to the previous one. The sim emits cars in slot
 * order, so indices shift when earlier cars despawn or spawn: walk both
 * lists with a pointer and look a few entries ahead for a car of the same
 * kind within reach. Returns, for each new car, the matched old index or -1.
 */
export function matchCars(prev: Float32Array, next: Float32Array, reach: number, out: Int32Array): Int32Array {
  const np = prev.length / 4;
  const nn = next.length / 4;
  let p = 0;
  const r2 = reach * reach;
  for (let j = 0; j < nn; j++) {
    out[j] = -1;
    const x = next[j * 4]!;
    const y = next[j * 4 + 1]!;
    const k = next[j * 4 + 3]!;
    for (let a = 0; a < 6 && p + a < np; a++) {
      const o = (p + a) * 4;
      if (prev[o + 3] !== k) continue;
      const dx = prev[o]! - x;
      const dy = prev[o + 1]! - y;
      if (dx * dx + dy * dy <= r2) {
        out[j] = p + a;
        p = p + a + 1;
        break;
      }
    }
  }
  return out;
}

/**
 * Cars from ~10 Hz sim frames, interpolated to 60 fps: one InstancedModel per
 * car kind (no per-frame allocation), cars follow the draped road surface and
 * bridge decks, tilt on slopes, fade in when spawned, and carry headlight
 * beams at night.
 */
export class CarLayer {
  private readonly models: InstancedModel[];
  private readonly beams: InstancedModel;
  private prev: Float32Array = new Float32Array(0);
  private cur: Float32Array = new Float32Array(0);
  /** interpolation start per current car: x, y, heading */
  private from = new Float32Array(MAX_CARS * 3);
  private born = new Float32Array(MAX_CARS);
  private match = new Int32Array(MAX_CARS);
  private recvT = 0;
  private interval = 0.1;
  private night = 0;
  readonly group = new THREE.Group();
  /** circles (tile space) where cars are hidden (lifted by a tornado): x, y, r */
  hide: number[] = [];

  constructor(assets: CityAssets, shadows: boolean) {
    this.models = KINDS.map((k) => {
      const m = new InstancedModel(assets.template(k), 64, { materialFor: assets.materialFor(k), castShadow: shadows, receiveShadow: true, frustumCulled: false, name: k });
      this.group.add(m.group);
      return m;
    });
    this.beams = new InstancedModel(assets.template("headlight_beam"), 64, { castShadow: false, receiveShadow: false, frustumCulled: false, colors: false, name: "beams" });
    this.group.add(this.beams.group);
    this.group.name = "cars";
  }

  setShadows(on: boolean) {
    for (const m of this.models) m.setShadows(on, true);
  }

  /** a new frame from the sim (tile space [x, y, heading, kind] * n) */
  push(cars: Float32Array, now: number) {
    const n = Math.min(MAX_CARS, cars.length / 4);
    const dt = now - this.recvT;
    if (this.recvT > 0 && dt > 0.02 && dt < 0.5) this.interval = this.interval * 0.8 + dt * 0.2;
    // where every current car is drawn right now becomes the start of the next segment
    const alpha = this.alphaAt(now);
    matchCars(this.cur, cars.length / 4 > n ? cars.subarray(0, n * 4) : cars, 1.6, this.match);
    for (let j = 0; j < n; j++) {
      const m = this.match[j]!;
      if (m >= 0) {
        const fx = this.from[m * 3]!;
        const fy = this.from[m * 3 + 1]!;
        const fh = this.from[m * 3 + 2]!;
        const cx = this.cur[m * 4]!;
        const cy = this.cur[m * 4 + 1]!;
        const ch = this.cur[m * 4 + 2]!;
        // stash in a temp spot (indices may overlap): use born[] as scratch flag below
        tmpFrom[j * 3] = fx + (cx - fx) * alpha;
        tmpFrom[j * 3 + 1] = fy + (cy - fy) * alpha;
        tmpFrom[j * 3 + 2] = lerpAngle(fh, ch, alpha);
        tmpBorn[j] = this.born[m]!;
      } else {
        tmpFrom[j * 3] = cars[j * 4]!;
        tmpFrom[j * 3 + 1] = cars[j * 4 + 1]!;
        tmpFrom[j * 3 + 2] = cars[j * 4 + 2]!;
        tmpBorn[j] = now;
      }
    }
    this.from.set(tmpFrom.subarray(0, n * 3));
    this.born.set(tmpBorn.subarray(0, n));
    this.prev = this.cur;
    this.cur = cars.length / 4 > n ? cars.slice(0, n * 4) : cars;
    this.recvT = now;
  }

  private alphaAt(now: number) {
    return Math.min(1.15, Math.max(0, (now - this.recvT) / this.interval));
  }

  setNight(n: number) {
    this.night = n;
    const mat = this.beams.template.parts[0]!.material as THREE.MeshBasicMaterial;
    mat.opacity = n * 0.4;
    this.beams.visible = n > 0.05;
  }

  update(now: number, field: HeightField) {
    const n = this.cur.length / 4;
    const alpha = this.alphaAt(now);
    const counts = cnt;
    counts.fill(0);
    let beams = 0;
    const deck = bridgeDeckY(field);
    const hide = this.hide;
    for (let j = 0; j < n; j++) {
      const kind = Math.max(0, Math.min(4, this.cur[j * 4 + 3]! | 0));
      const fx = this.from[j * 3]!;
      const fy = this.from[j * 3 + 1]!;
      const tx = this.cur[j * 4]!;
      const ty = this.cur[j * 4 + 1]!;
      const x = fx + (tx - fx) * alpha;
      const y = fy + (ty - fy) * alpha;
      let hidden = false;
      for (let k = 0; k < hide.length; k += 3) {
        const dx = x - hide[k]!;
        const dy = y - hide[k + 1]!;
        if (dx * dx + dy * dy < hide[k + 2]! * hide[k + 2]!) hidden = true;
      }
      if (hidden) continue;
      const h = lerpAngle(this.from[j * 3 + 2]!, this.cur[j * 4 + 2]!, alpha);
      const tileX = Math.floor(x);
      const tileY = Math.floor(y);
      const onBridge = field.isWater(Math.max(0, Math.min(field.size - 1, tileX)), Math.max(0, Math.min(field.size - 1, tileY)));
      const dirx = Math.cos(h);
      const diry = Math.sin(h);
      let gy: number;
      let pitch = 0;
      if (onBridge) gy = deck + 0.07;
      else {
        gy = field.naturalAt(x, y) * HS + 0.075;
        const ahead = field.naturalAt(x + dirx * 0.2, y + diry * 0.2);
        const behind = field.naturalAt(x - dirx * 0.2, y - diry * 0.2);
        pitch = -Math.atan2((ahead - behind) * HS, 0.4 * TILE);
      }
      // spawn: grow in over 0.35 s
      const age = now - this.born[j]!;
      const sc = age < 0.35 ? Math.max(0.01, age / 0.35) : 1;
      q.setFromAxisAngle(UP, Math.PI / 2 - h);
      if (pitch) q.multiply(qp.setFromAxisAngle(RIGHT, pitch));
      v3.set(x * TILE, gy, y * TILE);
      m4.compose(v3, q, ONE.set(sc, sc, sc));
      const model = this.models[kind]!;
      model.setAt(counts[kind]!, m4, col.setRGB(1, 1, 1));
      counts[kind]!++;
      if (this.night > 0.05 && beams < MAX_CARS) this.beams.setAt(beams++, m4);
    }
    for (let k = 0; k < 5; k++) {
      this.models[k]!.setCount(counts[k]!);
      this.models[k]!.commit();
    }
    this.beams.setCount(beams);
    this.beams.commit();
  }

  /** current interpolated cars near a point (tile space), for tornado pickup */
  sample(x: number, y: number, r: number, out: { x: number; y: number; h: number; kind: number }[]) {
    out.length = 0;
    const n = this.cur.length / 4;
    for (let j = 0; j < n && out.length < 8; j++) {
      const cx = this.cur[j * 4]!;
      const cy = this.cur[j * 4 + 1]!;
      if ((cx - x) ** 2 + (cy - y) ** 2 < r * r) out.push({ x: cx, y: cy, h: this.cur[j * 4 + 2]!, kind: this.cur[j * 4 + 3]! | 0 });
    }
    return out;
  }

  get count() {
    return this.cur.length / 4;
  }

  dispose() {
    for (const m of this.models) m.dispose();
    this.beams.dispose();
    this.group.removeFromParent();
  }
}

const tmpFrom = new Float32Array(MAX_CARS * 3);
const tmpBorn = new Float32Array(MAX_CARS);
const cnt = new Int32Array(5);
