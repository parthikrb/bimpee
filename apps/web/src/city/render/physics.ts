import * as THREE from "three";
import type RAPIERNS from "@dimforge/rapier3d-compat";
import { HS, TILE, type HeightField } from "./coords";
import type { Chunk } from "./debris";
import type { CityAssets, Pool } from "./pools";
import type { SlotHandle } from "./slots";

type Rapier = typeof RAPIERNS;

export const MAX_BODIES = 400;
const STEP = 1 / 60;

interface Body {
  rb: RAPIERNS.RigidBody;
  pool: Pool;
  h: SlotHandle;
  sx: number;
  sy: number;
  sz: number;
  color: THREE.Color;
  age: number;
  still: number;
  /** settled: physics body removed, sinking/fading out */
  settledAt: number;
  y0: number;
  /** keep spinning in a vortex? */
  light: boolean;
  /** prop model local offset (center of mass vs model origin) */
  oy: number;
  /** last placement */
  m: THREE.Matrix4;
  /** visual scale (chunks drawn slightly smaller than their collider so piles read as rubble) */
  vis: number;
}

const m4 = new THREE.Matrix4();
const q = new THREE.Quaternion();
const v3 = new THREE.Vector3();
const s3 = new THREE.Vector3();
const tp = new THREE.Vector3();
const tq = new THREE.Quaternion();
const ts = new THREE.Vector3();

let rapierPromise: Promise<Rapier> | null = null;
/** load + init the Rapier wasm once per page */
export function loadRapier(): Promise<Rapier> {
  rapierPromise ??= import("@dimforge/rapier3d-compat").then(async (mod) => {
    const R = ((mod as unknown as { default?: Rapier }).default ?? mod) as Rapier;
    await R.init();
    return R;
  });
  return rapierPromise;
}

/**
 * Rapier world for visual effects only (the sim stays authoritative):
 * collapse chunks, knocked-over props, tornado debris and cars, meteor rocks.
 * Terrain is a heightfield collider. Bodies are capped (oldest go first),
 * settle into static debris that sinks away, and everything is freed in
 * dispose().
 */
export class PhysicsFx {
  private world: RAPIERNS.World;
  private ground: RAPIERNS.Collider | null = null;
  private bodies: Body[] = [];
  private acc = 0;
  private disposed = false;

  constructor(
    private readonly R: Rapier,
    private readonly assets: CityAssets,
  ) {
    this.world = new R.World({ x: 0, y: -9.81 * 1.4, z: 0 });
    this.world.timestep = STEP;
  }

  get count() {
    return this.bodies.length;
  }

  get active() {
    let n = 0;
    for (const b of this.bodies) if (b.settledAt < 0) n++;
    return n;
  }

  setTerrain(field: HeightField) {
    if (this.disposed) return;
    if (this.ground) this.world.removeCollider(this.ground, false);
    const s = field.size;
    const V = s + 1;
    const h = new Float32Array(V * V);
    // column-major (rows = z, columns = x): index = x * V + z
    for (let z = 0; z < V; z++) for (let x = 0; x < V; x++) h[x * V + z] = Math.max(field.heights[z * V + x]!, field.waterLevel - 0.6);
    const W = s * TILE;
    const desc = this.R.ColliderDesc.heightfield(s, s, h, { x: W, y: HS, z: W }).setTranslation(W / 2, 0, W / 2).setFriction(0.9).setRestitution(0.1);
    this.ground = this.world.createCollider(desc);
  }

  private makeRoom(n: number) {
    // drop settled first, then the oldest active
    while (this.bodies.length + n > MAX_BODIES && this.bodies.length) {
      let idx = this.bodies.findIndex((b) => b.settledAt >= 0);
      if (idx < 0) idx = 0;
      this.removeAt(idx);
    }
  }

  private removeAt(i: number) {
    const b = this.bodies[i]!;
    if (b.settledAt < 0) this.world.removeRigidBody(b.rb);
    b.pool.remove(b.h);
    this.bodies.splice(i, 1);
  }

  /** collapse: chunks tile the building volume; impulses push outward/up from `from` */
  spawnChunks(chunks: Chunk[], colors: THREE.Color[], fromX: number, fromY: number, fromZ: number, power: number) {
    if (this.disposed) return;
    this.makeRoom(chunks.length);
    const pool = this.assets.pool("chunk", { key: "phys", castShadow: true });
    for (const c of chunks) {
      const desc = this.R.RigidBodyDesc.dynamic()
        .setTranslation(c.x, c.y, c.z)
        .setLinearDamping(0.15)
        .setAngularDamping(0.3)
        .setCcdEnabled(false);
      const rb = this.world.createRigidBody(desc);
      const coll = this.R.ColliderDesc.cuboid(Math.max(0.03, c.sx / 2), Math.max(0.03, c.sy / 2), Math.max(0.03, c.sz / 2))
        .setDensity(1.2)
        .setFriction(0.8)
        .setRestitution(0.15);
      this.world.createCollider(coll, rb);
      const dx = c.x - fromX;
      const dz = c.z - fromZ;
      const d = Math.hypot(dx, dz) || 1;
      const mass = rb.mass();
      const up = (c.y - fromY) * 0.25 + 0.5;
      rb.applyImpulse({ x: (dx / d) * power * mass * (0.6 + Math.random()), y: up * power * mass * Math.random(), z: (dz / d) * power * mass * (0.6 + Math.random()) }, true);
      rb.applyTorqueImpulse({ x: (Math.random() - 0.5) * mass * power * 0.3, y: (Math.random() - 0.5) * mass * power * 0.3, z: (Math.random() - 0.5) * mass * power * 0.3 }, true);
      const color = colors[c.color % colors.length]!.clone().multiplyScalar(0.85 + Math.random() * 0.2);
      m4.compose(v3.set(c.x, c.y, c.z), q.identity(), s3.set(c.sx, c.sy, c.sz));
      const h = pool.add(m4, color);
      this.bodies.push({ rb, pool, h, sx: c.sx, sy: c.sy, sz: c.sz, color, age: 0, still: 0, settledAt: -1, y0: 0, light: c.sx * c.sy * c.sz < 0.08, oy: 0, m: m4.clone(), vis: 0.88 });
    }
  }

  /**
   * A model as a rigid body (prop knocked over, car lifted by a tornado,
   * meteor rock). Collider: a box from the model bounds.
   */
  spawnModel(model: string, x: number, y: number, z: number, yaw: number, scale: number, vel: { x: number; y: number; z: number }, spin = 1, color?: THREE.Color): boolean {
    if (this.disposed || !this.assets.has(model)) return false;
    this.makeRoom(1);
    const t = this.assets.template(model);
    const bb = t.bounds;
    const hx = Math.max(0.03, ((bb.max.x - bb.min.x) / 2) * scale);
    const hy = Math.max(0.03, ((bb.max.y - bb.min.y) / 2) * scale);
    const hz = Math.max(0.03, ((bb.max.z - bb.min.z) / 2) * scale);
    const oy = ((bb.max.y + bb.min.y) / 2) * scale;
    q.setFromAxisAngle(v3.set(0, 1, 0), yaw);
    const rb = this.world.createRigidBody(
      this.R.RigidBodyDesc.dynamic()
        .setTranslation(x, y + oy, z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinvel(vel.x, vel.y, vel.z)
        .setAngvel({ x: (Math.random() - 0.5) * spin, y: (Math.random() - 0.5) * spin, z: (Math.random() - 0.5) * spin })
        .setLinearDamping(0.1)
        .setAngularDamping(0.2),
    );
    this.world.createCollider(this.R.ColliderDesc.cuboid(hx, hy, hz).setDensity(0.8).setFriction(0.7).setRestitution(0.2), rb);
    const pool = this.assets.pool(model, { key: "phys" });
    m4.compose(v3.set(x, y, z), q, s3.set(scale, scale, scale));
    const h = pool.add(m4, color);
    this.bodies.push({ rb, pool, h, sx: scale, sy: scale, sz: scale, color: color ?? new THREE.Color(1, 1, 1), age: 0, still: 0, settledAt: -1, y0: 0, light: hx * hy * hz < 0.05, oy, m: m4.clone(), vis: 1 });
    return true;
  }

  /** tornado: swirl + lift bodies within radius (world units) */
  vortex(cx: number, cz: number, radius: number, strength: number, cy0 = 0) {
    for (const b of this.bodies) {
      if (b.settledAt >= 0) continue;
      const p = b.rb.translation();
      const dx = p.x - cx;
      const dz = p.z - cz;
      const d = Math.hypot(dx, dz);
      if (d > radius * 1.6) continue;
      const f = (1 - d / (radius * 1.6)) * strength * b.rb.mass();
      const tx = -dz / (d || 1);
      const tz = dx / (d || 1);
      b.rb.wakeUp();
      b.rb.applyImpulse({ x: (tx * 1.2 - (dx / (d || 1)) * 0.35) * f * STEP * 30, y: (p.y < cy0 + 5 ? 1.1 : -0.4) * f * STEP * 30, z: (tz * 1.2 - (dz / (d || 1)) * 0.35) * f * STEP * 30 }, true);
    }
  }

  /** radial push (meteor shockwave, quake jolt) */
  blast(cx: number, cy: number, cz: number, radius: number, power: number) {
    for (const b of this.bodies) {
      if (b.settledAt >= 0) continue;
      const p = b.rb.translation();
      const dx = p.x - cx;
      const dy = p.y - cy;
      const dz = p.z - cz;
      const d = Math.hypot(dx, dy, dz) || 1;
      if (d > radius) continue;
      const f = (1 - d / radius) * power * b.rb.mass();
      b.rb.applyImpulse({ x: (dx / d) * f, y: Math.abs(dy / d) * f + f * 0.4, z: (dz / d) * f }, true);
    }
  }

  step(dt: number) {
    if (this.disposed) return;
    this.acc = Math.min(this.acc + dt, STEP * 3);
    let stepped = false;
    while (this.acc >= STEP) {
      this.world.step();
      this.acc -= STEP;
      stepped = true;
    }
    for (let i = this.bodies.length - 1; i >= 0; i--) {
      const b = this.bodies[i]!;
      b.age += dt;
      if (b.settledAt < 0) {
        if (!stepped) continue;
        const p = b.rb.translation();
        const r = b.rb.rotation();
        const lv = b.rb.linvel();
        const sp = lv.x * lv.x + lv.y * lv.y + lv.z * lv.z;
        b.still = sp < 0.04 ? b.still + dt : 0;
        q.set(r.x, r.y, r.z, r.w);
        v3.set(p.x, p.y, p.z);
        // prop models are drawn from their origin; chunk boxes from the centre
        if (b.oy) v3.sub(s3.set(0, b.oy, 0).applyQuaternion(q));
        m4.compose(v3, q, s3.set(b.sx * b.vis, b.sy * b.vis, b.sz * b.vis));
        b.pool.set(b.h, m4, b.color);
        b.m.copy(m4);
        if (p.y < -30 || b.still > 1.2 || b.age > 14) {
          // settle: freeze as static debris
          this.world.removeRigidBody(b.rb);
          b.settledAt = b.age;
          b.y0 = p.y;
          b.still = 0;
        }
      } else {
        const t = b.age - b.settledAt;
        if (t > 4) {
          const k = Math.min(1, (t - 4) / 2.5);
          // sink into the ground and shrink: the sim's rubble heap takes over
          b.m.decompose(tp, tq, ts);
          tp.y -= dt * 0.25;
          m4.compose(tp, tq, ts);
          b.m.copy(m4);
          b.pool.set(b.h, m4, b.color);
          if (k >= 1) {
            b.pool.remove(b.h);
            this.bodies.splice(i, 1);
          }
        }
      }
    }
    // pools are committed by CityAssets.commit()
  }

  clear() {
    for (let i = this.bodies.length - 1; i >= 0; i--) this.removeAt(i);
  }

  dispose() {
    if (this.disposed) return;
    this.clear();
    this.disposed = true;
    this.world.free();
  }
}
