import * as THREE from "three";
import { HS, TILE, type HeightField } from "./coords";

export const MAX_FLOODS = 4;

/**
 * Animated stylised water: depth-tinted (reads the terrain heights from a
 * texture), shoreline foam, fresnel sky tint, sun/moon glint, rain ripples,
 * and local flood domes that rise from ActiveDisaster.level.
 */
export class Water {
  readonly mesh: THREE.Mesh;
  readonly uniforms: Record<string, THREE.IUniform>;
  private heightTex: THREE.DataTexture;
  private readonly floods: THREE.Vector4[];

  constructor(
    private field: HeightField,
    color: THREE.Color,
  ) {
    const s = field.size;
    this.heightTex = makeHeightTexture(field);
    this.floods = Array.from({ length: MAX_FLOODS }, () => new THREE.Vector4(0, 0, 1, 0));
    const deep = color.clone().multiplyScalar(0.38).lerp(new THREE.Color("#06243f"), 0.25);
    const shallow = color.clone().lerp(new THREE.Color("#bff6ff"), 0.18);
    this.uniforms = THREE.UniformsUtils.merge([
      THREE.UniformsLib.fog,
      {
        uTime: { value: 0 },
        uHeight: { value: null },
        uSize: { value: s },
        uHS: { value: HS },
        uTile: { value: TILE },
        uWaterY: { value: field.waterY },
        uDeep: { value: deep },
        uShallow: { value: shallow },
        uSky: { value: new THREE.Color("#bfe3ff") },
        uSunDir: { value: new THREE.Vector3(0.3, 0.8, 0.2) },
        uSunColor: { value: new THREE.Color(1, 1, 1) },
        uNight: { value: 0 },
        uRain: { value: 0 },
        uFloods: { value: this.floods },
        uLight: { value: 1 },
      },
    ]);
    this.uniforms.uHeight!.value = this.heightTex;
    this.uniforms.uFloods!.value = this.floods;
    const seg = Math.min(256, s * 2);
    const geo = new THREE.PlaneGeometry(s * TILE, s * TILE, seg, seg);
    geo.rotateX(-Math.PI / 2);
    geo.translate((s * TILE) / 2, 0, (s * TILE) / 2);
    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      fog: true,
      transparent: true,
      depthWrite: true,
      vertexShader: /* glsl */ `
        uniform float uTime; uniform float uWaterY; uniform vec4 uFloods[${MAX_FLOODS}];
        varying vec3 vW; varying float vFlood;
        #include <fog_pars_vertex>
        void main() {
          vec3 p = position;
          float rise = 0.0;
          for (int i = 0; i < ${MAX_FLOODS}; i++) {
            vec4 f = uFloods[i];
            if (f.w <= 0.0) continue;
            float d = length(p.xz - f.xy);
            rise = max(rise, max(0.0, f.w - uWaterY) * (1.0 - smoothstep(f.z * 0.85, f.z * 1.05, d)));
          }
          vFlood = rise;
          p.y = uWaterY + rise + sin(p.x * 0.9 + uTime * 1.3) * 0.015 + cos(p.z * 0.7 + uTime * 1.1) * 0.015;
          vec4 wp = modelMatrix * vec4(p, 1.0);
          vW = wp.xyz;
          vec4 mvPosition = viewMatrix * wp;
          gl_Position = projectionMatrix * mvPosition;
          #include <fog_vertex>
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; uniform sampler2D uHeight; uniform float uSize; uniform float uHS; uniform float uTile;
        uniform vec3 uDeep; uniform vec3 uShallow; uniform vec3 uSky; uniform vec3 uSunDir; uniform vec3 uSunColor;
        uniform float uNight; uniform float uRain; uniform float uLight;
        varying vec3 vW; varying float vFlood;
        #include <fog_pars_fragment>
        float h21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
        float vn(vec2 p) { vec2 i = floor(p); vec2 f = fract(p); f = f * f * (3.0 - 2.0 * f);
          return mix(mix(h21(i), h21(i + vec2(1, 0)), f.x), mix(h21(i + vec2(0, 1)), h21(i + vec2(1, 1)), f.x), f.y); }
        void main() {
          vec2 tuv = (vW.xz / uTile + 0.5) / (uSize + 1.0);
          float ground = texture2D(uHeight, tuv).r * uHS;
          float depth = vW.y - ground;
          if (depth < -0.02) discard;
          // wave normal from a few travelling sines
          vec2 p = vW.xz;
          float t = uTime;
          vec2 g = vec2(0.0);
          g += vec2(0.8, 0.3) * cos(dot(p, vec2(0.8, 0.3)) * 1.6 + t * 1.6) * 0.06;
          g += vec2(-0.4, 0.9) * cos(dot(p, vec2(-0.4, 0.9)) * 2.3 + t * 2.1) * 0.045;
          g += vec2(0.2, -0.7) * cos(dot(p, vec2(0.2, -0.7)) * 4.1 + t * 2.9) * 0.025;
          // rain ripples
          if (uRain > 0.0) {
            vec2 cell = floor(p * 1.5);
            vec2 f = fract(p * 1.5) - 0.5;
            float ph = fract(t * 0.9 + h21(cell));
            float r = length(f - (vec2(h21(cell + 1.3), h21(cell + 7.1)) - 0.5) * 0.5);
            g += normalize(f + 1e-4) * sin((r - ph * 0.5) * 40.0) * (1.0 - ph) * 0.12 * uRain * step(r, ph * 0.5);
          }
          vec3 n = normalize(vec3(-g.x, 1.0, -g.y));
          vec3 v = normalize(cameraPosition - vW);
          float fres = pow(1.0 - max(dot(n, v), 0.0), 4.0);
          float dt = smoothstep(0.0, 1.4, depth);
          vec3 col = mix(uShallow, uDeep, dt);
          // flood water is muddy
          col = mix(col, vec3(0.30, 0.34, 0.28), clamp(vFlood * 2.0, 0.0, 0.45));
          col *= (0.45 + 0.55 * uLight);
          col = mix(col, uSky * uLight, fres * 0.5);
          // foam at the shoreline
          float foamN = vn(p * 3.0 + vec2(t * 0.4, -t * 0.3));
          float foam = (1.0 - smoothstep(0.0, 0.16 + foamN * 0.1, depth)) * (0.65 + 0.35 * sin(t * 2.0 + foamN * 6.0)) * (1.0 - smoothstep(0.0, 0.04, vFlood));
          col = mix(col, vec3(1.0), clamp(foam, 0.0, 1.0) * 0.85 * (1.0 - uNight * 0.6));
          // glint
          vec3 rd = reflect(-v, n);
          float spec = pow(max(dot(rd, normalize(uSunDir)), 0.0), mix(180.0, 60.0, uNight));
          col += uSunColor * spec * mix(2.2, 0.8, uNight);
          float alpha = mix(0.6, 0.94, smoothstep(0.0, 0.8, depth)) + fres * 0.1;
          gl_FragColor = vec4(col, clamp(alpha, 0.0, 1.0));
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          #include <fog_fragment>
        }`,
    });
    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.name = "water";
    this.mesh.renderOrder = 1;
    this.mesh.receiveShadow = false;
  }

  /** new terrain (meteor crater) */
  setField(field: HeightField) {
    this.field = field;
    this.heightTex.dispose();
    this.heightTex = makeHeightTexture(field);
    this.uniforms.uHeight!.value = this.heightTex;
    this.uniforms.uWaterY!.value = field.waterY;
  }

  /** floods in world units: (x, z, radius, absolute water surface y) */
  setFlood(i: number, x: number, z: number, radius: number, surfaceY: number) {
    if (i < MAX_FLOODS) this.floods[i]!.set(x, z, radius, surfaceY);
  }

  clearFloods() {
    for (const f of this.floods) f.w = 0;
  }

  dispose() {
    this.heightTex.dispose();
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.removeFromParent();
  }
}

function makeHeightTexture(field: HeightField): THREE.DataTexture {
  const V = field.size + 1;
  const data = new Uint16Array(V * V);
  for (let i = 0; i < V * V; i++) data[i] = THREE.DataUtils.toHalfFloat(field.heights[i]!);
  const t = new THREE.DataTexture(data, V, V, THREE.RedFormat, THREE.HalfFloatType);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.needsUpdate = true;
  return t;
}
