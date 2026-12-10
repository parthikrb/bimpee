import * as THREE from "three";

/** Particle looks: colour ramps, growth, buoyancy and drag. */
export const PK = {
  fire: 0,
  smoke: 1,
  dust: 2,
  spark: 3,
  steam: 4,
  ember: 5,
  splash: 6,
  debrisDark: 7,
} as const;
export type ParticleKind = (typeof PK)[keyof typeof PK];

interface Look {
  additive: boolean;
  c0: [number, number, number, number];
  c1: [number, number, number, number];
  grow: number;
  rise: number;
  drag: number;
  gravity: number;
}

const LOOKS: Look[] = [
  { additive: true, c0: [1.0, 0.82, 0.35, 1], c1: [0.9, 0.18, 0.04, 0], grow: 0.4, rise: 2.2, drag: 1.5, gravity: 0 },
  { additive: false, c0: [0.28, 0.27, 0.27, 0.42], c1: [0.5, 0.49, 0.48, 0], grow: 2.2, rise: 1.0, drag: 0.8, gravity: 0 },
  { additive: false, c0: [0.62, 0.55, 0.45, 0.6], c1: [0.7, 0.65, 0.58, 0], grow: 2.0, rise: 0.3, drag: 2.2, gravity: 0 },
  { additive: true, c0: [1.0, 0.9, 0.6, 1], c1: [1.0, 0.35, 0.05, 0], grow: -0.5, rise: 0, drag: 0.4, gravity: 6 },
  { additive: false, c0: [0.95, 0.96, 1.0, 0.35], c1: [1.0, 1.0, 1.0, 0], grow: 2.0, rise: 1.2, drag: 0.9, gravity: 0 },
  { additive: true, c0: [1.0, 0.6, 0.2, 1], c1: [0.6, 0.1, 0.02, 0], grow: -0.6, rise: 1.2, drag: 0.6, gravity: 0.5 },
  { additive: false, c0: [0.85, 0.93, 1.0, 0.7], c1: [0.9, 0.95, 1.0, 0], grow: 1.2, rise: 0, drag: 1.2, gravity: 5 },
  { additive: false, c0: [0.2, 0.18, 0.17, 0.9], c1: [0.25, 0.23, 0.22, 0], grow: 0.5, rise: 0, drag: 0.5, gravity: 7 },
];

class Layer {
  readonly points: THREE.Points;
  readonly pos: Float32Array;
  readonly col: Float32Array;
  readonly size: Float32Array;
  readonly vel: Float32Array;
  readonly life: Float32Array;
  readonly max: Float32Array;
  readonly kind: Uint8Array;
  readonly base: Float32Array;
  count = 0;
  private readonly geo: THREE.BufferGeometry;

  constructor(
    readonly cap: number,
    additive: boolean,
    tex: THREE.Texture,
  ) {
    this.pos = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 4);
    this.size = new Float32Array(cap);
    this.vel = new Float32Array(cap * 3);
    this.life = new Float32Array(cap);
    this.max = new Float32Array(cap);
    this.kind = new Uint8Array(cap);
    this.base = new Float32Array(cap);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setDrawRange(0, 0);
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uTex: { value: tex }, uScale: { value: 600 } },
      vertexShader: /* glsl */ `
        attribute vec4 aColor; attribute float aSize; uniform float uScale;
        varying vec4 vColor;
        void main() {
          vColor = aColor;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aSize * uScale / max(0.5, -mv.z);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D uTex; varying vec4 vColor;
        void main() {
          vec4 t = texture2D(uTex, gl_PointCoord);
          gl_FragColor = vec4(vColor.rgb, vColor.a * t.a);
          if (gl_FragColor.a < 0.004) discard;
          #include <colorspace_fragment>
        }`,
    });
    this.points = new THREE.Points(this.geo, mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = additive ? 5 : 4;
  }

  setScale(px: number) {
    (this.points.material as THREE.ShaderMaterial).uniforms.uScale!.value = px;
  }

  dispose() {
    this.geo.dispose();
    (this.points.material as THREE.Material).dispose();
    this.points.removeFromParent();
  }
}

/**
 * CPU particles drawn as soft point sprites: one additive and one
 * alpha-blended layer, fixed capacity, swap-remove, no per-frame allocation.
 */
export class Particles {
  readonly group = new THREE.Group();
  private readonly add: Layer;
  private readonly alpha: Layer;
  private readonly tex: THREE.DataTexture;
  /** 0..1 global budget multiplier (quality) */
  budget = 1;
  wind = new THREE.Vector2(0.4, 0.15);

  constructor(cap = 6000) {
    this.tex = softTexture();
    this.add = new Layer(Math.floor(cap * 0.45), true, this.tex);
    this.alpha = new Layer(Math.floor(cap * 0.55), false, this.tex);
    this.group.add(this.alpha.points, this.add.points);
    this.group.name = "particles";
  }

  /** pixels per world unit at distance 1 (viewport height / (2 tan(fov/2))) */
  setViewScale(px: number) {
    this.add.setScale(px);
    this.alpha.setScale(px);
  }

  emit(kind: ParticleKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, life: number) {
    if (this.budget < 1 && Math.random() > this.budget) return;
    const look = LOOKS[kind]!;
    const L = look.additive ? this.add : this.alpha;
    if (L.count >= L.cap) return;
    const i = L.count++;
    L.pos[i * 3] = x;
    L.pos[i * 3 + 1] = y;
    L.pos[i * 3 + 2] = z;
    L.vel[i * 3] = vx;
    L.vel[i * 3 + 1] = vy;
    L.vel[i * 3 + 2] = vz;
    L.life[i] = 0;
    L.max[i] = life;
    L.kind[i] = kind;
    L.base[i] = size;
    L.size[i] = size;
  }

  /** a burst of n particles with random spread */
  burst(kind: ParticleKind, x: number, y: number, z: number, n: number, speed: number, size: number, life: number, up = 0.6) {
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.random() * speed;
      this.emit(kind, x, y, z, Math.cos(a) * r, up * speed * (0.4 + Math.random()), Math.sin(a) * r, size * (0.6 + Math.random() * 0.8), life * (0.6 + Math.random() * 0.8));
    }
  }

  update(dt: number) {
    this.step(this.add, dt);
    this.step(this.alpha, dt);
  }

  private step(L: Layer, dt: number) {
    let i = 0;
    const wx = this.wind.x;
    const wz = this.wind.y;
    while (i < L.count) {
      L.life[i]! += dt;
      const t = L.life[i]! / L.max[i]!;
      if (t >= 1) {
        // swap-remove
        const last = --L.count;
        if (i !== last) {
          L.pos.copyWithin(i * 3, last * 3, last * 3 + 3);
          L.vel.copyWithin(i * 3, last * 3, last * 3 + 3);
          L.life[i] = L.life[last]!;
          L.max[i] = L.max[last]!;
          L.kind[i] = L.kind[last]!;
          L.base[i] = L.base[last]!;
        }
        continue;
      }
      const look = LOOKS[L.kind[i]!]!;
      const drag = Math.exp(-look.drag * dt);
      const o = i * 3;
      L.vel[o] = L.vel[o]! * drag + wx * dt * 0.6;
      L.vel[o + 1] = L.vel[o + 1]! * drag + (look.rise - look.gravity) * dt;
      L.vel[o + 2] = L.vel[o + 2]! * drag + wz * dt * 0.6;
      L.pos[o] = L.pos[o]! + L.vel[o]! * dt;
      L.pos[o + 1] = L.pos[o + 1]! + L.vel[o + 1]! * dt;
      L.pos[o + 2] = L.pos[o + 2]! + L.vel[o + 2]! * dt;
      L.size[i] = Math.max(0.01, L.base[i]! * (1 + look.grow * t));
      const c = i * 4;
      const fadeIn = Math.min(1, t * 8);
      L.col[c] = look.c0[0] + (look.c1[0] - look.c0[0]) * t;
      L.col[c + 1] = look.c0[1] + (look.c1[1] - look.c0[1]) * t;
      L.col[c + 2] = look.c0[2] + (look.c1[2] - look.c0[2]) * t;
      L.col[c + 3] = (look.c0[3] + (look.c1[3] - look.c0[3]) * t) * fadeIn;
      i++;
    }
    const g = L.points.geometry;
    g.setDrawRange(0, L.count);
    if (L.count > 0) {
      (g.attributes.position as THREE.BufferAttribute).addUpdateRange(0, L.count * 3);
      (g.attributes.aColor as THREE.BufferAttribute).addUpdateRange(0, L.count * 4);
      (g.attributes.aSize as THREE.BufferAttribute).addUpdateRange(0, L.count);
      g.attributes.position!.needsUpdate = true;
      g.attributes.aColor!.needsUpdate = true;
      g.attributes.aSize!.needsUpdate = true;
    }
  }

  get live() {
    return this.add.count + this.alpha.count;
  }

  clear() {
    this.add.count = 0;
    this.alpha.count = 0;
  }

  dispose() {
    this.add.dispose();
    this.alpha.dispose();
    this.tex.dispose();
    this.group.removeFromParent();
  }
}

function softTexture(): THREE.DataTexture {
  const s = 64;
  const d = new Uint8Array(s * s * 4);
  for (let y = 0; y < s; y++)
    for (let x = 0; x < s; x++) {
      const dx = (x + 0.5) / s - 0.5;
      const dy = (y + 0.5) / s - 0.5;
      const r = Math.hypot(dx, dy) * 2;
      // lumpy edge so smoke reads as puffs
      const ang = Math.atan2(dy, dx);
      const lump = 0.85 + 0.15 * Math.sin(ang * 5 + 1.3) * Math.sin(ang * 3);
      const a = Math.max(0, 1 - r / lump);
      const i = (y * s + x) * 4;
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = Math.round(Math.pow(a, 1.6) * 255);
    }
  const t = new THREE.DataTexture(d, s, s, THREE.RGBAFormat);
  t.needsUpdate = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  return t;
}
