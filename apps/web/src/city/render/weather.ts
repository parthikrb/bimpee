import * as THREE from "three";
import { damp } from "@bimpee/engine3d";

/** Weather targets the sim's weather string maps to. */
export interface WeatherState {
  rain: number;
  snow: number;
  storm: number;
  fog: number;
  heat: number;
  cloud: number;
}

export function weatherTargets(w: string): WeatherState {
  switch (w) {
    case "rain":
      return { rain: 1, snow: 0, storm: 0, fog: 0.25, heat: 0, cloud: 0.8 };
    case "storm":
      return { rain: 1, snow: 0, storm: 1, fog: 0.35, heat: 0, cloud: 1 };
    case "snow":
      return { rain: 0, snow: 1, storm: 0, fog: 0.3, heat: 0, cloud: 0.75 };
    case "fog":
      return { rain: 0, snow: 0, storm: 0, fog: 1, heat: 0, cloud: 0.5 };
    case "heatwave":
      return { rain: 0, snow: 0, storm: 0, fog: 0.1, heat: 1, cloud: 0.05 };
    default:
      return { rain: 0, snow: 0, storm: 0, fog: 0, heat: 0, cloud: 0.3 };
  }
}

const VOL = 70; // size of the precipitation box around the camera target
const HEIGHT = 40;

function precipitation(count: number, snow: boolean): THREE.Points {
  const pos = new Float32Array(count * 3);
  const seed = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    pos[i * 3] = Math.random() * VOL;
    pos[i * 3 + 1] = Math.random() * HEIGHT;
    pos[i * 3 + 2] = Math.random() * VOL;
    seed[i] = Math.random();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("aSeed", new THREE.BufferAttribute(seed, 1));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    uniforms: {
      uTime: { value: 0 },
      uOrigin: { value: new THREE.Vector3() },
      uAmt: { value: 0 },
      uScale: { value: 600 },
      uColor: { value: new THREE.Color(snow ? 0xffffff : 0xbfd6ff) },
      uWind: { value: new THREE.Vector2(2, 1) },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed; uniform float uTime; uniform vec3 uOrigin; uniform float uAmt; uniform float uScale; uniform vec2 uWind;
      varying float vA;
      void main() {
        float speed = ${snow ? "2.2 + aSeed * 1.2" : "26.0 + aSeed * 8.0"};
        vec3 p = position;
        p.y = mod(p.y - uTime * speed, ${HEIGHT.toFixed(1)});
        float fall = ${HEIGHT.toFixed(1)} - p.y;
        p.xz += uWind * fall * ${snow ? "0.08" : "0.03"};
        ${snow ? "p.x += sin(uTime * 1.3 + aSeed * 30.0) * 0.6; p.z += cos(uTime * 1.1 + aSeed * 20.0) * 0.6;" : ""}
        // wrap around the camera target
        vec3 w = uOrigin + vec3(mod(p.x - uOrigin.x, ${VOL.toFixed(1)}) - ${(VOL / 2).toFixed(1)}, p.y, mod(p.z - uOrigin.z, ${VOL.toFixed(1)}) - ${(VOL / 2).toFixed(1)});
        vA = step(aSeed, uAmt);
        vec4 mv = viewMatrix * vec4(w, 1.0);
        gl_PointSize = ${snow ? "0.22" : "0.12"} * uScale / max(1.0, -mv.z) * vA;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor; varying float vA;
      void main() {
        vec2 c = gl_PointCoord - 0.5;
        ${snow ? "float a = smoothstep(0.5, 0.15, length(c));" : "float a = smoothstep(0.08, 0.0, abs(c.x)) * smoothstep(0.5, 0.2, abs(c.y)) * 0.8;"}
        if (a * vA < 0.01) discard;
        gl_FragColor = vec4(uColor, a * ${snow ? "0.95" : "0.55"});
        #include <colorspace_fragment>
      }`,
  });
  const pts = new THREE.Points(g, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 6;
  return pts;
}

/**
 * Rain and snow volumes that follow the camera, storm lightning (bolt mesh +
 * flash), and smoothed weather factors that the view feeds into fog, sky,
 * wet roads, snow cover and heat haze.
 */
export class WeatherFx {
  readonly group = new THREE.Group();
  readonly cur: WeatherState = { rain: 0, snow: 0, storm: 0, fog: 0, heat: 0, cloud: 0.3 };
  /** snow cover builds slowly and melts slowly */
  cover = 0;
  wet = 0;
  /** 0..1 lightning flash this frame */
  flash = 0;
  private readonly rain: THREE.Points;
  private readonly snow: THREE.Points;
  private readonly bolt: THREE.Line;
  private boltT = 0;
  private nextBolt = 3;
  private target: WeatherState = weatherTargets("clear");
  private particleBudget = 1;

  constructor(
    private readonly baseSnow: number,
    private readonly onThunder: (x: number, z: number) => void,
  ) {
    this.rain = precipitation(9000, false);
    this.snow = precipitation(6000, true);
    const bg = new THREE.BufferGeometry();
    bg.setAttribute("position", new THREE.BufferAttribute(new Float32Array(3 * 24), 3));
    this.bolt = new THREE.Line(bg, new THREE.LineBasicMaterial({ color: 0xe8f0ff, transparent: true, opacity: 0 }));
    this.bolt.frustumCulled = false;
    this.group.add(this.rain, this.snow, this.bolt);
    this.group.name = "weather";
  }

  set(weather: string) {
    this.target = weatherTargets(weather);
  }

  setBudget(b: number) {
    this.particleBudget = b;
  }

  setViewScale(px: number) {
    for (const p of [this.rain, this.snow]) (p.material as THREE.ShaderMaterial).uniforms.uScale!.value = px;
  }

  update(dt: number, time: number, focus: THREE.Vector3, mapSize: number) {
    const c = this.cur;
    const t = this.target;
    c.rain = damp(c.rain, t.rain, 0.6, dt);
    c.snow = damp(c.snow, t.snow, 0.6, dt);
    c.storm = damp(c.storm, t.storm, 0.8, dt);
    c.fog = damp(c.fog, t.fog, 0.4, dt);
    c.heat = damp(c.heat, t.heat, 0.4, dt);
    c.cloud = damp(c.cloud, t.cloud, 0.3, dt);
    this.cover = damp(this.cover, Math.max(this.baseSnow, t.snow), t.snow > 0.5 ? 0.06 : 0.03, dt);
    this.wet = damp(this.wet, t.rain, t.rain > 0.5 ? 0.25 : 0.05, dt);
    for (let k = 0; k < 2; k++) {
      const p = k ? this.snow : this.rain;
      const amt = k ? c.snow : c.rain;
      const u = (p.material as THREE.ShaderMaterial).uniforms;
      u.uTime!.value = time;
      (u.uOrigin!.value as THREE.Vector3).set(focus.x, Math.max(0, focus.y - 4), focus.z);
      u.uAmt!.value = amt * this.particleBudget;
      p.visible = amt > 0.01;
    }
    // lightning
    this.flash = Math.max(0, this.flash - dt * 4);
    this.boltT = Math.max(0, this.boltT - dt);
    (this.bolt.material as THREE.LineBasicMaterial).opacity = Math.min(1, this.boltT * 6);
    this.bolt.visible = this.boltT > 0;
    if (c.storm > 0.4) {
      this.nextBolt -= dt;
      if (this.nextBolt <= 0) {
        this.nextBolt = 2.5 + Math.random() * 6;
        const x = focus.x + (Math.random() - 0.5) * 50;
        const z = focus.z + (Math.random() - 0.5) * 50;
        this.strike(Math.max(0, Math.min(mapSize, x)), Math.max(0, Math.min(mapSize, z)));
      }
    }
  }

  private strike(x: number, z: number) {
    const a = this.bolt.geometry.attributes.position as THREE.BufferAttribute;
    let px = x;
    let pz = z;
    const n = a.count;
    for (let i = 0; i < n; i++) {
      const y = 45 - (i / (n - 1)) * 45;
      a.setXYZ(i, px, y, pz);
      px += (Math.random() - 0.5) * 2.4;
      pz += (Math.random() - 0.5) * 2.4;
    }
    a.needsUpdate = true;
    this.boltT = 0.25;
    this.flash = 1;
    this.onThunder(x, z);
  }

  dispose() {
    for (const o of [this.rain, this.snow]) {
      o.geometry.dispose();
      (o.material as THREE.Material).dispose();
    }
    this.bolt.geometry.dispose();
    (this.bolt.material as THREE.Material).dispose();
    this.group.removeFromParent();
  }
}
