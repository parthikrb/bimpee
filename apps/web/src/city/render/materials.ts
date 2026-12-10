import * as THREE from "three";

/**
 * Shared shader uniforms every city material reads (one object, many
 * programs): time, night factor for window lights, snow cover, wetness and
 * the overlay dim.
 */
export interface WorldUniforms {
  uTime: { value: number };
  uNight: { value: number };
  uSnow: { value: number };
  uWet: { value: number };
  /** 0..1 desaturate/darken models while a data overlay is shown */
  uDim: { value: number };
  /** 0..1 city-wide blackout */
  uBlackout: { value: number };
}

export function createWorldUniforms(): WorldUniforms {
  return {
    uTime: { value: 0 },
    uNight: { value: 0 },
    uSnow: { value: 0 },
    uWet: { value: 0 },
    uDim: { value: 0 },
    uBlackout: { value: 0 },
  };
}

/**
 * Per-instance state rides in instanceColor: each channel is
 * tint + 2 * k with tint in [0, 2) and k a small integer flag:
 *   r: k = 1 when windows may light up (powered, occupied)
 *   g: k = 1 when abandoned (desaturate)
 *   b: k = damage level 0..4
 * A tint of exactly (1, 1, 1) means "no recolor".
 */
export function encodeInstance(out: THREE.Color, tint: THREE.Color, lit: boolean, abandoned: boolean, damage: number): THREE.Color {
  const d = Math.max(0, Math.min(4, Math.round(damage * 4)));
  return out.setRGB(Math.min(1.99, tint.r) + (lit ? 2 : 0), Math.min(1.99, tint.g) + (abandoned ? 2 : 0), Math.min(1.99, tint.b) + d * 2);
}

export interface PackMaterialOptions {
  /** UV rect (u0, v0, u1, v1) of window glass in the atlas: lights up at night */
  windowRect?: [number, number, number, number] | null;
  /** strength of the palette recolor on saturated texels */
  recolor?: number;
  /** wind sway on foliage */
  sway?: boolean;
  roughness?: number;
  metalness?: number;
  /** wet look strength multiplier (roads) */
  wetness?: number;
  /** drape onto the terrain: world y += bilinear ground height sampled from this texture */
  drape?: DrapeUniforms;
}

export interface DrapeUniforms {
  /** (size+1)^2 vertex heights (height units), linear filtered */
  uDrapeHeight: { value: THREE.Texture | null };
  uDrapeSize: { value: number };
  uDrapeHS: { value: number };
  uDrapeTile: { value: number };
  uDrapeLift: { value: number };
}

const COMMON_VERT_HEAD = /* glsl */ `
varying vec3 vCityWorld;
varying vec3 vCityNormal;
varying float vCitySeed;
uniform float uTime;
`;

const COMMON_FRAG_HEAD = /* glsl */ `
varying vec3 vCityWorld;
varying vec3 vCityNormal;
varying float vCitySeed;
uniform float uTime; uniform float uNight; uniform float uSnow; uniform float uWet; uniform float uDim; uniform float uBlackout;
uniform vec4 uWinRect; uniform float uRecolor; uniform float uWetMul;
float cityHash(vec3 p) { p = fract(p * vec3(0.1031, 0.1030, 0.0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
`;

/**
 * MeshStandardMaterial for one KayKit atlas, patched with: per-instance
 * palette recolor + flags (see encodeInstance), night window glow with
 * per-window randomness, abandoned desaturation, damage soot, snow on
 * upward faces, rain wetness, optional foliage sway, overlay dim.
 */
export function createPackMaterial(map: THREE.Texture | null, world: WorldUniforms, opts: PackMaterialOptions = {}): THREE.MeshStandardMaterial {
  const mat = new THREE.MeshStandardMaterial({
    map,
    roughness: opts.roughness ?? 0.78,
    metalness: opts.metalness ?? 0.0,
  });
  const win = opts.windowRect ?? null;
  const local = {
    uWinRect: { value: new THREE.Vector4(...(win ?? [2, 2, 2, 2])) },
    uRecolor: { value: opts.recolor ?? 0.7 },
    uWetMul: { value: opts.wetness ?? 0.5 },
  };
  const sway = !!opts.sway;
  const drape = opts.drape ?? null;
  mat.customProgramCacheKey = () => `city-pack-${sway ? 1 : 0}-${win ? 1 : 0}-${drape ? 1 : 0}`;
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, world, local, drape ?? {});
    shader.vertexShader =
      COMMON_VERT_HEAD +
      (drape ? "uniform sampler2D uDrapeHeight; uniform float uDrapeSize; uniform float uDrapeHS; uniform float uDrapeTile; uniform float uDrapeLift;\n" : "") +
      shader.vertexShader;
    if (drape)
      shader.vertexShader = shader.vertexShader.replace(
        "#include <begin_vertex>",
        /* glsl */ `#include <begin_vertex>
        {
          vec4 dwp = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
          dwp = instanceMatrix * dwp;
          #endif
          dwp = modelMatrix * dwp;
          vec2 duv = (dwp.xz / uDrapeTile + 0.5) / (uDrapeSize + 1.0);
          transformed.y += texture2D(uDrapeHeight, duv).r * uDrapeHS + uDrapeLift;
        }`,
      );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <begin_vertex>",
      /* glsl */ `#include <begin_vertex>
      ${
        sway
          ? `{
        vec4 swp = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
        swp = instanceMatrix * swp;
        #endif
        float bend = max(0.0, position.y) * 0.035;
        transformed.x += sin(uTime * 1.7 + swp.x * 0.7 + swp.z * 0.3) * bend;
        transformed.z += cos(uTime * 1.3 + swp.z * 0.6) * bend * 0.6;
      }`
          : ""
      }`,
    );
    shader.vertexShader = shader.vertexShader.replace(
      "#include <project_vertex>",
      /* glsl */ `#include <project_vertex>
      {
        vec4 cwp = vec4(transformed, 1.0);
        vec3 cwn = objectNormal;
        #ifdef USE_INSTANCING
        cwp = instanceMatrix * cwp;
        cwn = mat3(instanceMatrix) * cwn;
        vCitySeed = fract(sin(dot(instanceMatrix[3].xz, vec2(12.9898, 78.233))) * 43758.5453);
        #else
        vCitySeed = 0.5;
        #endif
        cwp = modelMatrix * cwp;
        vCityWorld = cwp.xyz;
        vCityNormal = normalize(mat3(modelMatrix) * cwn);
      }`,
    );
    shader.fragmentShader = COMMON_FRAG_HEAD + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      /* glsl */ `
      float cityLit = 1.0; float cityAband = 0.0; float cityDmg = 0.0; vec3 cityTint = vec3(1.0);
      #if defined( USE_COLOR_ALPHA ) || defined( USE_COLOR ) || defined( USE_INSTANCING_COLOR )
      {
        vec3 enc = vColor.rgb;
        vec3 kf = floor(enc * 0.5 + 0.001);
        cityTint = enc - kf * 2.0;
        cityLit = kf.r; cityAband = kf.g; cityDmg = kf.b * 0.25;
      }
      #endif
      vec3 cbase = diffuseColor.rgb;
      #ifdef USE_MAP
      float cityWin = step(uWinRect.x, vMapUv.x) * step(vMapUv.x, uWinRect.z) * step(uWinRect.y, vMapUv.y) * step(vMapUv.y, uWinRect.w);
      #else
      float cityWin = 0.0;
      #endif
      {
        float mx = max(cbase.r, max(cbase.g, cbase.b));
        float mn = min(cbase.r, min(cbase.g, cbase.b));
        float sat = (mx - mn) / max(mx, 1e-3);
        float tintAmt = clamp(length(cityTint - vec3(1.0)) * 4.0, 0.0, 1.0);
        float rmask = smoothstep(0.12, 0.42, sat) * (1.0 - cityWin) * uRecolor * tintAmt;
        #ifdef USE_MAP
        // keep hydrants / signal reds (atlas cell 4,1) their own colour
        vec2 ccell = floor(vMapUv * vec2(8.0, 4.0));
        if (ccell == vec2(4.0, 1.0)) rmask = 0.0;
        #endif
        float lum = dot(cbase, vec3(0.299, 0.587, 0.114));
        vec3 rec = cityTint * (0.18 + lum * 1.25);
        cbase = mix(cbase, rec, rmask);
        // non-recolored parts still pick up a hint of the tint
        cbase *= mix(vec3(1.0), cityTint, 0.12 * tintAmt * (1.0 - rmask));
        float l2 = dot(cbase, vec3(0.299, 0.587, 0.114));
        cbase = mix(cbase, vec3(l2) * vec3(0.92, 0.9, 0.86), cityAband * 0.75);
        cbase = mix(cbase, cbase * vec3(0.32, 0.28, 0.26), cityDmg * 0.85);
        // snow on upward faces
        float snowMask = uSnow * smoothstep(0.45, 0.85, vCityNormal.y);
        cbase = mix(cbase, vec3(0.93, 0.96, 1.0), snowMask);
        // wet: darker
        cbase *= 1.0 - uWet * uWetMul * 0.35 * smoothstep(0.3, 0.9, vCityNormal.y);
        // overlay dim
        float l3 = dot(cbase, vec3(0.299, 0.587, 0.114));
        cbase = mix(cbase, vec3(l3) * 0.75 + 0.06, uDim * 0.7);
      }
      diffuseColor.rgb = cbase;
      `,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <roughnessmap_fragment>",
      /* glsl */ `#include <roughnessmap_fragment>
      roughnessFactor = mix(roughnessFactor, 0.12, uWet * uWetMul * smoothstep(0.5, 0.95, vCityNormal.y));`,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      /* glsl */ `#include <emissivemap_fragment>
      {
        vec3 cell = floor(vCityWorld * vec3(3.2, 2.6, 3.2) + vCityNormal * 0.5);
        float on = step(0.38, cityHash(cell + vCitySeed * 17.0));
        float flick = 0.85 + 0.15 * sin(uTime * 0.7 + cityHash(cell) * 30.0);
        vec3 warm = mix(vec3(1.0, 0.72, 0.38), vec3(1.0, 0.86, 0.6), cityHash(cell + 3.0));
        float lightOn = cityWin * cityLit * (1.0 - cityAband) * (1.0 - uBlackout) * (1.0 - cityDmg);
        totalEmissiveRadiance += warm * lightOn * on * flick * uNight * 2.4 * (1.0 - uDim * 0.6);
        // faint daytime reflection on glass
        totalEmissiveRadiance += vec3(0.05, 0.07, 0.09) * cityWin * (1.0 - uNight);
      }`,
    );
  };
  return mat;
}

/** Translucent hologram material for ghosts (tool previews). */
export function createGhostMaterial(): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0x7dffb0,
    emissive: 0x2a9f5a,
    emissiveIntensity: 0.6,
    transparent: true,
    opacity: 0.55,
    depthWrite: false,
    roughness: 0.4,
  });
  return m;
}

/** Soft radial gradient (white center to transparent) for decals and sprites. */
export function radialTexture(size = 64, inner = 0, falloff = 2): THREE.CanvasTexture | THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const dx = (x + 0.5) / size - 0.5;
      const dy = (y + 0.5) / size - 0.5;
      const r = Math.min(1, Math.hypot(dx, dy) * 2);
      const a = r < inner ? 1 : Math.pow(Math.max(0, 1 - (r - inner) / (1 - inner)), falloff);
      const i = (y * size + x) * 4;
      data[i] = 255;
      data[i + 1] = 255;
      data[i + 2] = 255;
      data[i + 3] = Math.round(a * 255);
    }
  const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat);
  t.needsUpdate = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  return t;
}
