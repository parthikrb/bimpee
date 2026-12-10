import * as THREE from "three";
import type { ActiveDisaster } from "../sim/protocol";
import type { CameraRig } from "./camera";
import type { CarLayer } from "./cars";
import { HS, TILE, type HeightField } from "./coords";
import { PK, type Particles } from "./particles";
import type { PhysicsFx } from "./physics";
import type { Water } from "./water";

const PROPS = ["barrel", "crate_A_big", "crate_B_small", "trash_A", "box_A", "box_B", "bench", "dumpster", "pallet", "wheelbarrow"];
const CARS = ["car_sedan", "car_hatchback", "car_stationwagon", "car_taxi", "car_police"];

/** flood reference level (height units), as the sim: sea level when water is near, else the lowest tile */
export function floodBase(field: HeightField, cx: number, cy: number, r: number): number {
  let near = false;
  let lowest = Infinity;
  const x0 = Math.max(0, Math.floor(cx - r));
  const x1 = Math.min(field.size - 1, Math.ceil(cx + r));
  const y0 = Math.max(0, Math.floor(cy - r));
  const y1 = Math.min(field.size - 1, Math.ceil(cy + r));
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      if ((x + 0.5 - cx) ** 2 + (y + 0.5 - cy) ** 2 > r * r) continue;
      const h = field.tileMean(x, y);
      if (h < field.waterLevel) near = true;
      if (h < lowest) lowest = h;
    }
  return near || lowest === Infinity ? field.waterLevel : lowest;
}

interface Meteor {
  id: number;
  mesh: THREE.Mesh;
  glow: THREE.Mesh;
  sx: number;
  sz: number;
  ex: number;
  ez: number;
  ey: number;
  impacted: boolean;
}

interface Tornado {
  id: number;
  funnel: THREE.Mesh;
  x: number;
  z: number;
  spawnT: number;
  carT: number;
}

interface Ring {
  mesh: THREE.Mesh;
  t: number;
  r: number;
}

/**
 * Visuals for active disasters: tornado funnels with vortex physics and
 * lifted cars/debris, meteors with fiery trails, impact flash, shockwave and
 * rock debris, quake prop toppling + shake, local floods. Driven from the
 * sim's ActiveDisaster list and events each frame.
 */
export class DisasterFx {
  readonly group = new THREE.Group();
  private meteors = new Map<number, Meteor>();
  private tornados = new Map<number, Tornado>();
  private quakes = new Set<number>();
  private rings: Ring[] = [];
  private readonly funnelMat: THREE.ShaderMaterial;
  private readonly funnelGeo: THREE.BufferGeometry;
  private readonly meteorGeo = new THREE.IcosahedronGeometry(0.7, 1);
  private readonly meteorMat = new THREE.MeshStandardMaterial({ color: 0x3a2a22, emissive: 0xff5a14, emissiveIntensity: 2.2, roughness: 0.9, flatShading: true });
  private readonly glowGeo = new THREE.SphereGeometry(1.5, 16, 12);
  private readonly glowMat = new THREE.MeshBasicMaterial({ color: 0xff8a30, transparent: true, opacity: 0.45, blending: THREE.AdditiveBlending, depthWrite: false });
  private readonly ringGeo = new THREE.RingGeometry(0.85, 1, 64).rotateX(-Math.PI / 2);
  private readonly ringMat = new THREE.MeshBasicMaterial({ color: 0xffd9a0, transparent: true, opacity: 0.8, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
  private readonly flashLight = new THREE.PointLight(0xffaa55, 0, 60, 1.6);
  private readonly tmpCars: { x: number; y: number; h: number; kind: number }[] = [];
  /** 0..1 screen flash request (consumed by the view) */
  flash = 0;
  floods = 0;

  constructor(
    private readonly particles: Particles,
    private readonly rig: CameraRig,
    private readonly water: Water,
    private readonly cars: CarLayer,
    private physics: PhysicsFx | null,
  ) {
    this.funnelGeo = new THREE.CylinderGeometry(1, 0.12, 1, 32, 24, true).translate(0, 0.5, 0);
    this.funnelMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: { uTime: { value: 0 }, uColor: { value: new THREE.Color(0x5a534a) } },
      vertexShader: /* glsl */ `
        uniform float uTime; varying vec2 vUv; varying float vY; varying float vRim;
        void main() {
          vUv = uv; vY = position.y;
          vec3 wn = normalize(mat3(modelMatrix) * vec3(normal.x, 0.0, normal.z));
          vec3 wp = (modelMatrix * vec4(position, 1.0)).xyz;
          vRim = 1.0 - abs(dot(wn, normalize(cameraPosition - wp)));
          vec3 p = position;
          // sway: the funnel snakes as it rises
          p.x += sin(p.y * 3.0 + uTime * 2.0) * 0.12 * p.y;
          p.z += cos(p.y * 2.5 + uTime * 1.7) * 0.1 * p.y;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform vec3 uColor; varying vec2 vUv; varying float vY; varying float vRim;
        float h(vec2 p) { return fract(sin(dot(p, vec2(41.3, 289.1))) * 43758.5); }
        float n(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f*f*(3.0-2.0*f);
          return mix(mix(h(i), h(i+vec2(1,0)), f.x), mix(h(i+vec2(0,1)), h(i+vec2(1,1)), f.x), f.y); }
        void main() {
          vec2 uv = vec2(vUv.x * 6.0 + uTime * 1.8 - vY * 1.5, vY * 3.0 - uTime * 0.6);
          float s = n(uv * 2.0) * 0.6 + n(uv * 5.0) * 0.4;
          float bands = smoothstep(0.35, 0.75, s);
          float a = (0.55 + bands * 0.45) * smoothstep(0.0, 0.05, vY) * (1.0 - smoothstep(0.8, 1.0, vY) * 0.7);
          vec3 c = mix(uColor * 0.6, uColor * 1.25, bands);
          c *= 0.75 + 0.5 * (1.0 - vRim);
          gl_FragColor = vec4(c, clamp(a * (0.75 + vRim * 0.6), 0.0, 0.97));
          #include <colorspace_fragment>
        }`,
    });
    this.group.add(this.flashLight);
    this.group.name = "disasters";
  }

  setPhysics(p: PhysicsFx | null) {
    this.physics = p;
  }

  /** an event from the sim */
  onImpact(x: number, y: number, radius: number, field: HeightField) {
    const wx = x * TILE;
    const wz = y * TILE;
    const gy = Math.max(field.worldY(x, y), field.waterY);
    this.flash = 0.6;
    this.rig.shake(1.3);
    this.flashLight.position.set(wx, gy + 3, wz);
    this.flashLight.intensity = 250;
    const ring = new THREE.Mesh(this.ringGeo, this.ringMat.clone());
    ring.position.set(wx, gy + 0.3, wz);
    this.group.add(ring);
    this.rings.push({ mesh: ring, t: 0, r: radius * TILE * 2.2 });
    const p = this.particles;
    p.burst(PK.spark, wx, gy + 0.5, wz, 120, 9, 0.18, 1.6, 1.2);
    p.burst(PK.fire, wx, gy + 0.5, wz, 60, 4, 1.2, 1.1, 0.8);
    p.burst(PK.dust, wx, gy + 0.3, wz, 70, 5, 1.6, 3.2, 0.25);
    p.burst(PK.smoke, wx, gy + 1, wz, 40, 2.2, 1.8, 5, 1.2);
    const ph = this.physics;
    if (ph) {
      for (let i = 0; i < 18; i++) {
        const a = Math.random() * Math.PI * 2;
        const sp = 5 + Math.random() * 7;
        ph.spawnModel(Math.random() < 0.5 ? "rock_single_C" : "rock_single_E", wx + Math.cos(a) * 0.6, gy + 0.6, wz + Math.sin(a) * 0.6, a, 1.6 + Math.random() * 2.2, { x: Math.cos(a) * sp, y: 6 + Math.random() * 6, z: Math.sin(a) * sp }, 8, new THREE.Color(0.55, 0.45, 0.4));
      }
      ph.blast(wx, gy, wz, radius * TILE * 2.5, 6);
    }
    const m = [...this.meteors.values()].find((mm) => Math.hypot(mm.ex - wx, mm.ez - wz) < 3);
    if (m) {
      m.impacted = true;
      m.mesh.visible = false;
      m.glow.visible = false;
    }
  }

  onQuake(x: number, y: number, radius: number, strength: number, field: HeightField) {
    this.rig.shake(0.6 + strength);
    const ph = this.physics;
    if (!ph) return;
    // loose props get knocked over around the epicentre
    const n = Math.round(10 + strength * 20);
    for (let i = 0; i < n; i++) {
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(Math.random()) * radius * 0.7;
      const fx = x + Math.cos(a) * r;
      const fy = y + Math.sin(a) * r;
      if (fx < 0 || fy < 0 || fx >= field.size || fy >= field.size || field.isWater(Math.floor(fx), Math.floor(fy))) continue;
      const gy = field.worldY(fx, fy);
      const model = PROPS[Math.floor(Math.random() * PROPS.length)]!;
      ph.spawnModel(model, fx * TILE, gy + 0.15, fy * TILE, Math.random() * 6, 1.3, { x: (Math.random() - 0.5) * 3, y: 2 + Math.random() * 3, z: (Math.random() - 0.5) * 3 }, 6);
    }
  }

  update(dt: number, time: number, list: ActiveDisaster[], field: HeightField) {
    this.funnelMat.uniforms.uTime!.value = time;
    this.flash = Math.max(0, this.flash - dt * 2.5);
    this.flashLight.intensity = Math.max(0, this.flashLight.intensity - dt * 900);
    const seenM = new Set<number>();
    const seenT = new Set<number>();
    this.cars.hide.length = 0;
    let floodIdx = 0;
    this.water.clearFloods();
    let quakeShake = 0;
    for (const d of list) {
      const wx = d.x * TILE;
      const wz = d.y * TILE;
      if (d.kind === "meteor") {
        seenM.add(d.id);
        let m = this.meteors.get(d.id);
        if (!m) {
          const gy = Math.max(field.worldY(d.x, d.y), field.waterY);
          const a = Math.random() * Math.PI * 2;
          m = { id: d.id, mesh: new THREE.Mesh(this.meteorGeo, this.meteorMat), glow: new THREE.Mesh(this.glowGeo, this.glowMat), sx: wx + Math.cos(a) * 60, sz: wz + Math.sin(a) * 60, ex: wx, ez: wz, ey: gy, impacted: false };
          this.group.add(m.mesh, m.glow);
          this.meteors.set(d.id, m);
        }
        if (!m.impacted && d.t < 3.05) {
          const k = Math.min(1, d.t / 3);
          const e = k * k;
          const x = m.sx + (m.ex - m.sx) * e;
          const z = m.sz + (m.ez - m.sz) * e;
          const y = m.ey + (1 - e) * 90;
          m.mesh.position.set(x, y, z);
          m.mesh.rotation.x += dt * 3;
          m.mesh.rotation.y += dt * 2;
          m.glow.position.copy(m.mesh.position);
          m.glow.scale.setScalar(1 + Math.sin(time * 30) * 0.1);
          const sc = 1 + d.strength * 1.2;
          m.mesh.scale.setScalar(sc);
          // trail
          for (let i = 0; i < 6; i++) {
            const j = (Math.random() - 0.5) * 0.8;
            this.particles.emit(PK.fire, x + j, y + j, z + j, (m.sx - m.ex) * 0.02, 1.5, (m.sz - m.ez) * 0.02, 1.4 * sc, 0.6);
          }
          this.particles.emit(PK.smoke, x, y, z, 0, 0.5, 0, 2.2 * sc, 3.5);
          this.particles.emit(PK.ember, x, y, z, (Math.random() - 0.5) * 3, Math.random() * 2, (Math.random() - 0.5) * 3, 0.25, 1.4);
        }
      } else if (d.kind === "tornado") {
        seenT.add(d.id);
        let t = this.tornados.get(d.id);
        const r = d.radius * TILE;
        if (!t) {
          const funnel = new THREE.Mesh(this.funnelGeo, this.funnelMat);
          funnel.renderOrder = 7;
          this.group.add(funnel);
          t = { id: d.id, funnel, x: wx, z: wz, spawnT: 0, carT: 0 };
          this.tornados.set(d.id, t);
        }
        t.x += (wx - t.x) * Math.min(1, dt * 4);
        t.z += (wz - t.z) * Math.min(1, dt * 4);
        const gy = Math.max(field.worldY(t.x / TILE, t.z / TILE), field.waterY);
        const life = Math.min(1, d.t / 1.5) * Math.min(1, (d.duration - d.t) / 1.5);
        const H = 26 * Math.max(0.05, life);
        t.funnel.position.set(t.x, gy - 0.2, t.z);
        t.funnel.scale.set(r * 1.25, H, r * 1.25);
        t.funnel.rotation.y = time * 2.5;
        for (let i = 0; i < 5; i++) {
          const a = Math.random() * Math.PI * 2;
          const rr = r * (0.4 + Math.random() * 0.8);
          this.particles.emit(PK.dust, t.x + Math.cos(a) * rr, gy + 0.2, t.z + Math.sin(a) * rr, -Math.sin(a) * 6, 1.5 + Math.random() * 3, Math.cos(a) * 6, 1.2, 1.6);
        }
        this.particles.emit(PK.debrisDark, t.x, gy + Math.random() * 6, t.z, (Math.random() - 0.5) * 10, Math.random() * 8, (Math.random() - 0.5) * 10, 0.2, 2);
        this.cars.hide.push(d.x, d.y, d.radius * 0.8);
        const ph = this.physics;
        if (ph) {
          ph.vortex(t.x, t.z, r * 1.2, 14, gy);
          t.spawnT -= dt;
          if (t.spawnT <= 0) {
            t.spawnT = 0.25;
            const a = Math.random() * Math.PI * 2;
            const model = PROPS[Math.floor(Math.random() * PROPS.length)]!;
            ph.spawnModel(model, t.x + Math.cos(a) * r, gy + 0.3, t.z + Math.sin(a) * r, a, 1.4, { x: -Math.sin(a) * 6, y: 8, z: Math.cos(a) * 6 }, 10);
          }
          t.carT -= dt;
          if (t.carT <= 0) {
            t.carT = 1.2;
            this.cars.sample(d.x, d.y, d.radius * 1.4, this.tmpCars);
            const c = this.tmpCars[0];
            if (c) ph.spawnModel(CARS[c.kind] ?? "car_sedan", c.x * TILE, field.worldY(c.x, c.y) + 0.2, c.y * TILE, Math.PI / 2 - c.h, 1, { x: 0, y: 10, z: 0 }, 6);
          }
        }
      } else if (d.kind === "flood") {
        if (floodIdx < 4) this.water.setFlood(floodIdx++, wx, wz, d.radius * TILE, (floodBase(field, d.x, d.y, d.radius) + Math.max(0, d.level)) * HS);
      } else if (d.kind === "earthquake") {
        quakeShake = Math.max(quakeShake, d.strength * (1 - d.t / d.duration));
        if (!this.quakes.has(d.id)) this.quakes.add(d.id);
      }
    }
    this.floods = floodIdx;
    if (quakeShake > 0) this.rig.setShake(0.25 + quakeShake * 0.9);
    for (const [id, m] of this.meteors)
      if (!seenM.has(id)) {
        this.group.remove(m.mesh, m.glow);
        this.meteors.delete(id);
      }
    for (const [id, t] of this.tornados)
      if (!seenT.has(id)) {
        this.group.remove(t.funnel);
        this.tornados.delete(id);
      }
    for (const id of this.quakes) if (!list.some((d) => d.id === id)) this.quakes.delete(id);
    for (let i = this.rings.length - 1; i >= 0; i--) {
      const r = this.rings[i]!;
      r.t += dt;
      const k = r.t / 1.1;
      r.mesh.scale.setScalar(0.5 + r.r * (1 - Math.pow(1 - Math.min(1, k), 3)));
      (r.mesh.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 0.9 * (1 - k));
      if (k >= 1) {
        this.group.remove(r.mesh);
        (r.mesh.material as THREE.Material).dispose();
        this.rings.splice(i, 1);
      }
    }
  }

  dispose() {
    for (const r of this.rings) (r.mesh.material as THREE.Material).dispose();
    this.rings = [];
    this.meteors.clear();
    this.tornados.clear();
    this.funnelGeo.dispose();
    this.funnelMat.dispose();
    this.meteorGeo.dispose();
    this.meteorMat.dispose();
    this.glowGeo.dispose();
    this.glowMat.dispose();
    this.ringGeo.dispose();
    this.ringMat.dispose();
    this.flashLight.dispose();
    this.group.removeFromParent();
  }
}
