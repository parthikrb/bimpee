import * as THREE from "three";
import { Sky } from "three/examples/jsm/objects/Sky.js";

/**
 * Stylised gradient sky dome: zenith/horizon/ground colours, a soft sun disc
 * with glow, a moon, twinkling stars (fade in with `night`) and wispy
 * procedural clouds. Cheap enough to also render into a PMREM probe.
 */
export class GradientSky {
  readonly mesh: THREE.Mesh;
  readonly uniforms: {
    uZenith: { value: THREE.Color };
    uHorizon: { value: THREE.Color };
    uGround: { value: THREE.Color };
    uSunDir: { value: THREE.Vector3 };
    uSunColor: { value: THREE.Color };
    uSunSize: { value: number };
    uMoonDir: { value: THREE.Vector3 };
    uNight: { value: number };
    uCloud: { value: number };
    uCloudColor: { value: THREE.Color };
    uTime: { value: number };
  };

  constructor(radius = 900) {
    this.uniforms = {
      uZenith: { value: new THREE.Color("#5aa0e6") },
      uHorizon: { value: new THREE.Color("#cfe6ff") },
      uGround: { value: new THREE.Color("#8aa0b0") },
      uSunDir: { value: new THREE.Vector3(0.3, 0.6, 0.2).normalize() },
      uSunColor: { value: new THREE.Color("#fff3d6") },
      uSunSize: { value: 1 },
      uMoonDir: { value: new THREE.Vector3(-0.3, 0.6, -0.2).normalize() },
      uNight: { value: 0 },
      uCloud: { value: 0.35 },
      uCloudColor: { value: new THREE.Color("#ffffff") },
      uTime: { value: 0 },
    };
    const mat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          vec4 p = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = p.xyww;
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uZenith; uniform vec3 uHorizon; uniform vec3 uGround;
        uniform vec3 uSunDir; uniform vec3 uSunColor; uniform float uSunSize;
        uniform vec3 uMoonDir; uniform float uNight; uniform float uCloud; uniform vec3 uCloudColor; uniform float uTime;
        varying vec3 vDir;
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vnoise(vec2 p) {
          vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y);
        }
        float fbm(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { s += a * vnoise(p); p = p * 2.03 + 17.1; a *= 0.5; } return s; }
        void main() {
          vec3 d = normalize(vDir);
          float h = d.y;
          vec3 col = h > 0.0 ? mix(uHorizon, uZenith, pow(smoothstep(0.0, 0.7, h), 0.6)) : mix(uHorizon, uGround, smoothstep(0.0, 0.2, -h));
          float sd = max(dot(d, normalize(uSunDir)), 0.0);
          // warm scattering around the sun, stronger near the horizon
          col += uSunColor * (pow(sd, 8.0) * 0.35 + pow(sd, 64.0) * 0.6) * (1.0 - uNight * 0.8);
          col += uSunColor * smoothstep(0.9993 - 0.0006 * uSunSize, 0.9997, sd) * 6.0 * step(-0.02, uSunDir.y);
          // moon
          float md = max(dot(d, normalize(uMoonDir)), 0.0);
          col += vec3(0.9, 0.95, 1.0) * (smoothstep(0.9990, 0.9994, md) * 2.2 + pow(md, 200.0) * 0.25) * uNight;
          // stars
          if (uNight > 0.01 && h > 0.0) {
            vec2 sp = d.xz / (h + 0.35) * 220.0;
            vec2 cell = floor(sp);
            float r = h21(cell);
            vec2 c = fract(sp) - 0.5 - (vec2(h21(cell + 3.1), h21(cell + 7.7)) - 0.5) * 0.6;
            float star = smoothstep(0.09, 0.0, length(c)) * step(0.965, r);
            float tw = 0.6 + 0.4 * sin(uTime * (1.5 + r * 4.0) + r * 40.0);
            col += vec3(0.85, 0.9, 1.0) * star * tw * uNight * smoothstep(0.0, 0.25, h) * 1.6;
          }
          // clouds
          if (uCloud > 0.0 && h > 0.0) {
            vec2 uv = d.xz / (h + 0.18) * 1.6 + vec2(uTime * 0.004, uTime * 0.0015);
            float n = fbm(uv);
            float cov = smoothstep(1.0 - uCloud, 1.05 - uCloud * 0.6, n) * smoothstep(0.0, 0.25, h);
            vec3 cc = uCloudColor * (0.85 + 0.25 * pow(sd, 4.0));
            col = mix(col, cc, cov * 0.8);
          }
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(new THREE.SphereGeometry(radius, 48, 24), mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1000;
    this.mesh.name = "GradientSky";
  }

  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}

/** three's physically based Sky (Preetham) with a sun direction helper. */
export class PhysicalSky {
  readonly sky = new Sky();
  constructor(scale = 900) {
    this.sky.scale.setScalar(scale);
    const u = this.sky.material.uniforms;
    u.turbidity!.value = 6;
    u.rayleigh!.value = 1.6;
    u.mieCoefficient!.value = 0.004;
    u.mieDirectionalG!.value = 0.8;
  }
  setSun(dir: THREE.Vector3) {
    (this.sky.material.uniforms.sunPosition!.value as THREE.Vector3).copy(dir);
  }
  dispose() {
    this.sky.geometry.dispose();
    this.sky.material.dispose();
    this.sky.removeFromParent();
  }
}

const _c = new THREE.Vector3();
const _neg = new THREE.Vector3();
const _zero = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);
const _rot = new THREE.Matrix4();
const _inv = new THREE.Matrix4();

/**
 * Sun (directional light with a shadow camera fitted around a focus point)
 * plus a hemisphere fill light.
 */
export class SunRig {
  readonly sun: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly group = new THREE.Group();
  private readonly dir = new THREE.Vector3(0.4, 0.8, 0.3).normalize();
  private shadowSize: number;

  constructor(opts: { shadows: boolean; shadowSize: number }) {
    this.shadowSize = opts.shadowSize;
    this.sun = new THREE.DirectionalLight(0xffffff, 2.5);
    this.sun.castShadow = opts.shadows;
    this.sun.shadow.mapSize.set(opts.shadowSize, opts.shadowSize);
    this.sun.shadow.bias = -0.0004;
    this.sun.shadow.normalBias = 0.03;
    this.sun.shadow.radius = 2.5;
    this.hemi = new THREE.HemisphereLight(0xcfe6ff, 0x6b5a45, 0.8);
    this.group.add(this.sun, this.sun.target, this.hemi);
  }

  /** direction TO the sun (normalized internally) */
  setDirection(d: THREE.Vector3) {
    this.dir.copy(d).normalize();
  }

  setShadows(on: boolean, size: number) {
    this.sun.castShadow = on;
    if (size !== this.shadowSize) {
      this.shadowSize = size;
      this.sun.shadow.mapSize.set(size, size);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null as unknown as THREE.WebGLRenderTarget;
    }
  }

  /**
   * Place the light so its orthographic shadow frustum covers a sphere of
   * `radius` around `center`. Snaps to shadow texels to avoid shimmering.
   */
  fit(center: THREE.Vector3, radius: number) {
    const cam = this.sun.shadow.camera;
    const r = Math.max(1, radius);
    cam.left = -r;
    cam.right = r;
    cam.top = r;
    cam.bottom = -r;
    cam.near = 0.5;
    cam.far = r * 4 + 200;
    cam.updateProjectionMatrix();
    // texel snapping in light space
    const texel = (2 * r) / this.shadowSize;
    const c = _c.copy(center);
    const lightRot = _rot.lookAt(_zero, _neg.copy(this.dir).negate(), _up);
    const inv = _inv.copy(lightRot).invert();
    c.applyMatrix4(inv);
    c.x = Math.round(c.x / texel) * texel;
    c.y = Math.round(c.y / texel) * texel;
    c.applyMatrix4(lightRot);
    this.sun.target.position.copy(c);
    this.sun.position.copy(c).addScaledVector(this.dir, r * 2 + 80);
    this.sun.target.updateMatrixWorld();
    this.sun.updateMatrixWorld();
  }

  dispose() {
    this.sun.shadow.map?.dispose();
    this.sun.dispose();
    this.hemi.dispose();
    this.group.removeFromParent();
  }
}

/**
 * Image-based lighting from a (sky) scene via PMREM. update() re-renders at
 * most every `minInterval` seconds and only when marked dirty.
 */
export class EnvironmentProbe {
  private readonly pmrem: THREE.PMREMGenerator;
  private target: THREE.WebGLRenderTarget | null = null;
  private dirty = true;
  private since = Infinity;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly source: THREE.Scene,
    private readonly minInterval = 1,
  ) {
    this.pmrem = new THREE.PMREMGenerator(renderer);
  }

  markDirty() {
    this.dirty = true;
  }

  /** returns the current env texture (or null before the first render) */
  update(dt: number): THREE.Texture | null {
    this.since += dt;
    if (this.dirty && this.since >= this.minInterval) {
      this.dirty = false;
      this.since = 0;
      const next = this.pmrem.fromScene(this.source, 0, 0.1, 2000);
      this.target?.dispose();
      this.target = next;
    }
    return this.target?.texture ?? null;
  }

  get texture(): THREE.Texture | null {
    return this.target?.texture ?? null;
  }

  dispose() {
    this.target?.dispose();
    this.target = null;
    this.pmrem.dispose();
  }
}
