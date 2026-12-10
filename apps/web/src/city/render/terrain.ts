import * as THREE from "three";
import { clamp01, hash01, smoothstep } from "@bimpee/engine3d";
import type { CitySpec } from "@bimpee/shared/city";
import { HS, TILE, type HeightField } from "./coords";
import type { WorldUniforms } from "./materials";

/**
 * Terrain mesh: every tile owns a 3x3 vertex patch (bilinear in the sim's
 * corner heights) so building pads can be flattened per tile; vertical
 * "cliff" skirts close the steps between flattened and natural tiles, and
 * diorama walls with soil strata close the map edge. Biome colours are baked
 * into vertex colours; zones, tool highlights, grid lines, a disaster
 * reticle and data overlays are drawn by the shader from small textures.
 */

const SAMPLES = [0, 0.5, 1];

export interface TerrainLook {
  ground: THREE.Color;
  sand: THREE.Color;
  rock: THREE.Color;
  cliff: THREE.Color;
  snow: THREE.Color;
  seabed: THREE.Color;
  deep: THREE.Color;
  forestFloor: THREE.Color;
  /** height above sea level (units) of the sand band */
  beach: number;
  /** relative height (0..1 of range) where snow caps start (>1 = none) */
  snowLine: number;
  ash: number;
}

export function terrainLook(spec: CitySpec): TerrainLook {
  const g = new THREE.Color(spec.palette.ground);
  const w = new THREE.Color(spec.palette.water);
  const k = spec.climate.kind;
  const look: TerrainLook = {
    ground: g,
    sand: new THREE.Color(k === "arid" ? "#e9cf96" : k === "volcanic" ? "#4a403c" : k === "arctic" ? "#b8c2c8" : "#ecdcaa"),
    rock: new THREE.Color(k === "volcanic" ? "#3a3130" : k === "arid" ? "#b98a5e" : "#8d8a85"),
    cliff: new THREE.Color(k === "volcanic" ? "#2c2422" : k === "arid" ? "#a8744a" : k === "arctic" ? "#7d8a96" : "#8a6a4a"),
    snow: new THREE.Color("#f4f8ff"),
    seabed: new THREE.Color(k === "volcanic" ? "#3e3a36" : "#d8c99a").lerp(w, 0.25),
    deep: w.clone().multiplyScalar(0.35),
    forestFloor: g.clone().multiplyScalar(0.72).lerp(new THREE.Color("#2f5a2a"), k === "arctic" || k === "arid" ? 0.1 : 0.3),
    beach: k === "tropical" ? 0.55 : k === "arid" ? 0.5 : k === "temperate" ? 0.28 : k === "volcanic" ? 0.35 : 0.2,
    snowLine: k === "arctic" ? 0.45 : k === "temperate" && spec.climate.season === "winter" ? 0.6 : 1.5,
    ash: k === "volcanic" ? 1 : 0,
  };
  return look;
}

const tmpC = new THREE.Color();
const tmpC2 = new THREE.Color();

/** value noise for colour variation (deterministic, cheap) */
function vnoise(x: number, y: number): number {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);
  const a = hash01(xi, yi, 7);
  const b = hash01(xi + 1, yi, 7);
  const c = hash01(xi, yi + 1, 7);
  const d = hash01(xi + 1, yi + 1, 7);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

function groundColor(out: THREE.Color, look: TerrainLook, field: HeightField, fx: number, fy: number, h: number, slope: number, forest: number, hiRange: number) {
  const rel = h - field.waterLevel;
  const n1 = vnoise(fx * 0.35, fy * 0.35);
  const n2 = vnoise(fx * 1.7 + 11, fy * 1.7 + 5);
  if (rel < 0) {
    // seabed: sand to deep water colour
    out.copy(look.seabed).lerp(look.deep, smoothstep(0, 1.6, -rel));
    return out;
  }
  out.copy(look.ground);
  // gentle large-scale hue/lightness variation
  out.multiplyScalar(0.9 + n1 * 0.2 + (n2 - 0.5) * 0.06);
  tmpC.copy(look.ground).offsetHSL(0.03 * (n1 - 0.5), 0.06, 0.04);
  out.lerp(tmpC, n2 * 0.35);
  if (forest > 0) out.lerp(look.forestFloor, clamp01(forest) * 0.85);
  if (look.ash > 0) out.lerp(tmpC2.set("#2e2a29"), smoothstep(0.55, 0.75, vnoise(fx * 0.2 + 3, fy * 0.2 + 9)) * 0.7);
  // beach band
  const beach = 1 - smoothstep(look.beach * 0.6, look.beach, rel + (n2 - 0.5) * 0.12);
  out.lerp(look.sand, beach);
  // rock on steep or high ground
  const relHi = hiRange > 0 ? rel / hiRange : 0;
  out.lerp(look.rock, Math.max(smoothstep(0.55, 1.1, slope), smoothstep(0.7, 0.95, relHi) * 0.8));
  // snow caps
  if (look.snowLine < 1.2) out.lerp(look.snow, smoothstep(look.snowLine, look.snowLine + 0.15, relHi + (n1 - 0.5) * 0.12) * (1 - smoothstep(0.9, 1.4, slope)));
  return out;
}

export interface TerrainBuildInput {
  field: HeightField;
  look: TerrainLook;
  /** size^2 forest density 0..255 (TerrainMsg.forest) for forest-floor tint; optional live mask */
  forest: Uint8Array;
  /** size^2: 1 where trees still stand */
  forestAlive: Uint8Array | null;
}

/**
 * Terrain as two meshes sharing one material: a fixed-layout patch mesh
 * (9 vertices per tile, updated in place for changed tiles) and a small
 * rebuilt mesh of cliff skirts (only where a flattened pad meets other
 * ground) plus the diorama walls.
 */
export class TerrainMesh {
  readonly group = new THREE.Group();
  private readonly patchGeo: THREE.BufferGeometry;
  private readonly pos: Float32Array;
  private readonly nor: Float32Array;
  private readonly col: Float32Array;
  private skirtGeo: THREE.BufferGeometry;
  private readonly patches: THREE.Mesh;
  private readonly skirts: THREE.Mesh;
  private readonly hiRange: number;

  constructor(
    private inp: TerrainBuildInput,
    material: THREE.Material,
  ) {
    const s = inp.field.size;
    const n = s * s * 9;
    this.pos = new Float32Array(n * 3);
    this.nor = new Float32Array(n * 3);
    this.col = new Float32Array(n * 3);
    let hi = 0;
    for (let i = 0; i < inp.field.heights.length; i++) hi = Math.max(hi, inp.field.heights[i]! - inp.field.waterLevel);
    this.hiRange = hi;
    for (let t = 0; t < s * s; t++) this.writeTile(t);
    const idx = new Uint32Array(s * s * 24);
    let o = 0;
    for (let t = 0; t < s * s; t++) {
      const base = t * 9;
      for (let j = 0; j < 2; j++)
        for (let i = 0; i < 2; i++) {
          const a = base + j * 3 + i;
          const b = a + 1;
          const d = a + 3;
          const f = d + 1;
          if ((i + j) % 2 === 0) idx.set([a, d, b, b, d, f], o);
          else idx.set([a, d, f, a, f, b], o);
          o += 6;
        }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    g.setAttribute("normal", new THREE.BufferAttribute(this.nor, 3));
    g.setAttribute("color", new THREE.BufferAttribute(this.col, 3));
    g.setIndex(new THREE.BufferAttribute(idx, 1));
    g.computeBoundingSphere();
    this.patchGeo = g;
    this.skirtGeo = this.buildSkirts();
    this.patches = new THREE.Mesh(this.patchGeo, material);
    this.skirts = new THREE.Mesh(this.skirtGeo, material);
    for (const m of [this.patches, this.skirts]) {
      m.receiveShadow = true;
      m.castShadow = true;
      this.group.add(m);
    }
    this.group.name = "terrain";
  }

  private writeTile(ti: number) {
    const { field, look } = this.inp;
    const s = field.size;
    const tx = ti % s;
    const ty = (ti / s) | 0;
    const flat = field.flat[ti]!;
    const isFlat = flat === flat;
    const slope = field.tileSlope(tx, ty);
    const forestAmt = this.inp.forestAlive ? (this.inp.forestAlive[ti] ? this.inp.forest[ti]! / 255 : 0) : 0;
    const e = 0.05;
    let v = ti * 9 * 3;
    for (let j = 0; j < 3; j++)
      for (let i = 0; i < 3; i++) {
        const fx = tx + SAMPLES[i]!;
        const fy = ty + SAMPLES[j]!;
        const h = isFlat ? flat : field.naturalAt(fx, fy);
        let nx = 0;
        let nz = 0;
        let ny = 1;
        if (!isFlat) {
          const dhx = ((field.naturalAt(fx + e, fy) - field.naturalAt(fx - e, fy)) * HS) / (2 * e * TILE);
          const dhz = ((field.naturalAt(fx, fy + e) - field.naturalAt(fx, fy - e)) * HS) / (2 * e * TILE);
          const l = Math.hypot(dhx, 1, dhz);
          nx = -dhx / l;
          ny = 1 / l;
          nz = -dhz / l;
        }
        groundColor(tmpC2, look, field, fx, fy, h, isFlat ? 0 : slope, forestAmt, this.hiRange);
        if (isFlat) tmpC2.multiplyScalar(0.92);
        this.pos[v] = fx * TILE;
        this.pos[v + 1] = h * HS;
        this.pos[v + 2] = fy * TILE;
        this.nor[v] = nx;
        this.nor[v + 1] = ny;
        this.nor[v + 2] = nz;
        this.col[v] = tmpC2.r;
        this.col[v + 1] = tmpC2.g;
        this.col[v + 2] = tmpC2.b;
        v += 3;
      }
  }

  /** re-write the given tiles (pads changed, forest cleared) and rebuild skirts */
  update(tiles: number[], forestAlive: Uint8Array | null, skirts: boolean) {
    this.inp = { ...this.inp, forestAlive };
    for (const t of tiles) this.writeTile(t);
    if (tiles.length) {
      const g = this.patchGeo;
      g.attributes.position!.needsUpdate = true;
      g.attributes.normal!.needsUpdate = true;
      g.attributes.color!.needsUpdate = true;
    }
    if (skirts) {
      this.skirtGeo.dispose();
      this.skirtGeo = this.buildSkirts();
      this.skirts.geometry = this.skirtGeo;
    }
  }

  private buildSkirts(): THREE.BufferGeometry {
    const { field, look } = this.inp;
    const s = field.size;
    const pos: number[] = [];
    const nor: number[] = [];
    const col: number[] = [];
    const idx: number[] = [];
    const push = (x: number, y: number, z: number, nx: number, nz: number, c: THREE.Color) => {
      pos.push(x, y, z);
      nor.push(nx, 0, nz);
      col.push(c.r, c.g, c.b);
      return pos.length / 3 - 1;
    };
    const edgeH = (tx: number, ty: number, fx: number, fy: number) => {
      const f = field.flat[ty * s + tx]!;
      return f === f ? f : field.naturalAt(fx, fy);
    };
    const cliff = (h: number, top: number) => tmpC.copy(look.cliff).multiplyScalar(0.75 + 0.35 * clamp01(h - (top - 1)));
    const skirt = (ax: number, ay: number, bx: number, by: number, horizontal: boolean) => {
      for (let k = 0; k < 2; k++) {
        const p0 = k * 0.5;
        const p1 = p0 + 0.5;
        const fx0 = horizontal ? bx : ax + p0;
        const fy0 = horizontal ? ay + p0 : by;
        const fx1 = horizontal ? bx : ax + p1;
        const fy1 = horizontal ? ay + p1 : by;
        const a0 = edgeH(ax, ay, fx0, fy0);
        const a1 = edgeH(ax, ay, fx1, fy1);
        const b0 = edgeH(bx, by, fx0, fy0);
        const b1 = edgeH(bx, by, fx1, fy1);
        if (Math.abs(a0 - b0) < 1e-4 && Math.abs(a1 - b1) < 1e-4) continue;
        const aHigh = a0 + a1 > b0 + b1;
        const nx = horizontal ? (aHigh ? 1 : -1) : 0;
        const nz = horizontal ? 0 : aHigh ? 1 : -1;
        const top = Math.max(a0, a1, b0, b1);
        const v0 = push(fx0 * TILE, a0 * HS, fy0 * TILE, nx, nz, cliff(a0, top));
        const v1 = push(fx1 * TILE, a1 * HS, fy1 * TILE, nx, nz, cliff(a1, top));
        const v2 = push(fx0 * TILE, b0 * HS, fy0 * TILE, nx, nz, cliff(b0, top));
        const v3 = push(fx1 * TILE, b1 * HS, fy1 * TILE, nx, nz, cliff(b1, top));
        // single-sided, facing the low side (the step's sign flips both the normal and the winding,
        // so only the edge orientation matters)
        if (horizontal) idx.push(v0, v1, v2, v1, v3, v2);
        else idx.push(v0, v2, v1, v1, v2, v3);
      }
    };
    // only edges touching a flattened tile can step
    const done = new Set<number>();
    const edge = (ax: number, ay: number, horizontal: boolean) => {
      const key = ((ay * s + ax) << 1) | (horizontal ? 1 : 0);
      if (done.has(key)) return;
      done.add(key);
      if (horizontal && ax + 1 < s) skirt(ax, ay, ax + 1, ay, true);
      if (!horizontal && ay + 1 < s) skirt(ax, ay, ax, ay + 1, false);
    };
    for (let ti = 0; ti < s * s; ti++) {
      const f = field.flat[ti]!;
      if (f !== f) continue;
      const x = ti % s;
      const y = (ti / s) | 0;
      edge(x, y, true);
      edge(x, y, false);
      if (x > 0) edge(x - 1, y, true);
      if (y > 0) edge(x, y - 1, false);
    }
    // diorama walls around the map
    let minH = Infinity;
    for (let i = 0; i < field.heights.length; i++) minH = Math.min(minH, field.heights[i]!);
    const bottom = (Math.min(minH, field.waterLevel) - 1.2) * HS - 0.6;
    const waterY = field.waterY;
    const soilTop = new THREE.Color(look.cliff).multiplyScalar(0.9);
    const soilBot = new THREE.Color(look.cliff).multiplyScalar(0.35);
    const waterSide = new THREE.Color(look.deep).lerp(new THREE.Color("#9fd7ff"), 0.25);
    const wall = (fx0: number, fy0: number, fx1: number, fy1: number, nx: number, nz: number, tx: number, ty: number) => {
      const h0 = edgeH(tx, ty, fx0, fy0) * HS;
      const h1 = edgeH(tx, ty, fx1, fy1) * HS;
      const a = push(fx0 * TILE, h0, fy0 * TILE, nx, nz, soilTop);
      const b = push(fx1 * TILE, h1, fy1 * TILE, nx, nz, soilTop);
      const cc = push(fx0 * TILE, bottom, fy0 * TILE, nx, nz, soilBot);
      const d = push(fx1 * TILE, bottom, fy1 * TILE, nx, nz, soilBot);
      idx.push(a, cc, b, b, cc, d);
      if (h0 < waterY || h1 < waterY) {
        const w0 = push(fx0 * TILE, Math.max(h0, waterY), fy0 * TILE, nx, nz, waterSide);
        const w1 = push(fx1 * TILE, Math.max(h1, waterY), fy1 * TILE, nx, nz, waterSide);
        const g0 = push(fx0 * TILE, Math.min(h0, waterY), fy0 * TILE, nx, nz, waterSide);
        const g1 = push(fx1 * TILE, Math.min(h1, waterY), fy1 * TILE, nx, nz, waterSide);
        idx.push(w0, g0, w1, w1, g0, g1);
      }
    };
    for (let t = 0; t < s; t++)
      for (let k = 0; k < 2; k++) {
        const a = t + k * 0.5;
        const b = a + 0.5;
        wall(b, 0, a, 0, 0, -1, t, 0);
        wall(a, s, b, s, 0, 1, t, s - 1);
        wall(0, a, 0, b, -1, 0, 0, t);
        wall(s, b, s, a, 1, 0, s - 1, t);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
    geo.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
    geo.computeBoundingSphere();
    return geo;
  }

  dispose() {
    this.patchGeo.dispose();
    this.skirtGeo.dispose();
    this.group.removeFromParent();
  }
}

export interface TerrainUniforms {
  uTileTex: { value: THREE.DataTexture };
  uOverlay: { value: THREE.DataTexture };
  uOverlayAmt: { value: number };
  uGrid: { value: number };
  uMapSize: { value: number };
  uReticle: { value: THREE.Vector4 };
  uReticleColor: { value: THREE.Color };
  uZoneRes: { value: THREE.Color };
  uZoneCom: { value: THREE.Color };
  uZoneInd: { value: THREE.Color };
  uAccent: { value: THREE.Color };
}

/** Terrain material: lit vertex colours + zones/tool mask/grid/reticle/overlay from textures. */
export function createTerrainMaterial(size: number, world: WorldUniforms, accent: THREE.Color): { material: THREE.MeshStandardMaterial; uniforms: TerrainUniforms } {
  const tile = new THREE.DataTexture(new Uint8Array(size * size * 4), size, size, THREE.RGBAFormat);
  tile.magFilter = THREE.NearestFilter;
  tile.minFilter = THREE.NearestFilter;
  tile.needsUpdate = true;
  const overlay = new THREE.DataTexture(new Uint8Array(size * size * 4), size, size, THREE.RGBAFormat);
  overlay.magFilter = THREE.LinearFilter;
  overlay.minFilter = THREE.LinearFilter;
  overlay.colorSpace = THREE.SRGBColorSpace;
  overlay.needsUpdate = true;
  const uniforms: TerrainUniforms = {
    uTileTex: { value: tile },
    uOverlay: { value: overlay },
    uOverlayAmt: { value: 0 },
    uGrid: { value: 0 },
    uMapSize: { value: size * TILE },
    uReticle: { value: new THREE.Vector4(0, 0, 0, 0) },
    uReticleColor: { value: new THREE.Color("#ff5533") },
    uZoneRes: { value: new THREE.Color("#5bd16a") },
    uZoneCom: { value: new THREE.Color("#4aa3ff") },
    uZoneInd: { value: new THREE.Color("#ffbf3c") },
    uAccent: { value: accent.clone() },
  };
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  material.customProgramCacheKey = () => "city-terrain";
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, world, uniforms);
    shader.vertexShader = "varying vec3 vTerrW;\nvarying vec3 vTerrN;\n" + shader.vertexShader.replace(
      "#include <project_vertex>",
      `#include <project_vertex>
      vTerrW = (modelMatrix * vec4(transformed, 1.0)).xyz;
      vTerrN = normalize(mat3(modelMatrix) * objectNormal);`,
    );
    shader.fragmentShader =
      /* glsl */ `
      varying vec3 vTerrW; varying vec3 vTerrN;
      uniform sampler2D uTileTex; uniform sampler2D uOverlay; uniform float uOverlayAmt; uniform float uGrid; uniform float uMapSize;
      uniform vec4 uReticle; uniform vec3 uReticleColor; uniform vec3 uZoneRes; uniform vec3 uZoneCom; uniform vec3 uZoneInd; uniform vec3 uAccent;
      uniform float uTime; uniform float uSnow; uniform float uWet; uniform float uNight;
      ` + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <color_fragment>",
      /* glsl */ `#include <color_fragment>
      vec2 tuv = vTerrW.xz / uMapSize;
      float onTop = step(0.5, vTerrN.y);
      vec4 tt = texture2D(uTileTex, tuv);
      vec2 tf = fract(vTerrW.xz / ${TILE.toFixed(1)});
      float edgeD = min(min(tf.x, 1.0 - tf.x), min(tf.y, 1.0 - tf.y));
      float aa = fwidth(vTerrW.x / ${TILE.toFixed(1)}) * 1.5;
      float border = 1.0 - smoothstep(0.0, max(aa, 0.04), edgeD - 0.035);
      // zoned, empty lots: soft fill + bright border
      int zc = int(tt.r * 255.0 + 0.5);
      if (zc > 0 && onTop > 0.0) {
        vec3 zcol = zc == 1 ? uZoneRes : zc == 2 ? uZoneCom : uZoneInd;
        diffuseColor.rgb = mix(diffuseColor.rgb, zcol * 0.8, 0.07 + border * 0.32);
      }
      // rubble / scorch
      if (tt.b > 0.5 && onTop > 0.0) diffuseColor.rgb *= 0.55;
      // grid while building
      if (uGrid > 0.0 && onTop > 0.0) {
        float line = 1.0 - smoothstep(0.0, max(aa, 0.02), edgeD - 0.006);
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.0), line * 0.12 * uGrid * (1.0 - smoothstep(0.08, 0.3, aa)));
      }
      // snow + wet
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.92, 0.95, 1.0), uSnow * smoothstep(0.6, 0.9, vTerrN.y) * 0.85);
      diffuseColor.rgb *= 1.0 - uWet * 0.18 * onTop;
      // data overlay
      if (uOverlayAmt > 0.0) {
        vec4 ov = texture2D(uOverlay, tuv);
        float l = dot(diffuseColor.rgb, vec3(0.299, 0.587, 0.114));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(l) * 0.55, uOverlayAmt * 0.8);
        diffuseColor.rgb = mix(diffuseColor.rgb, ov.rgb, ov.a * uOverlayAmt * 0.85 * onTop);
      }
      float toolMask = tt.g * 255.0;
      vec3 toolEmissive = vec3(0.0);
      if (toolMask > 0.5 && onTop > 0.0) {
        vec3 tc = toolMask < 1.5 ? vec3(0.3, 1.0, 0.55) : toolMask < 2.5 ? vec3(1.0, 0.28, 0.22) : uAccent;
        float pulse = 0.75 + 0.25 * sin(uTime * 5.0);
        diffuseColor.rgb = mix(diffuseColor.rgb, tc, 0.35 + border * 0.4);
        toolEmissive = tc * (0.12 + border * 0.5) * pulse;
      }
      // disaster reticle
      if (uReticle.w > 0.0) {
        float d = length(vTerrW.xz - uReticle.xy);
        float r = uReticle.z;
        float ring = 1.0 - smoothstep(0.0, 0.18 + aa, abs(d - r));
        float inner = 1.0 - smoothstep(0.0, 0.12 + aa, abs(d - r * (0.55 + 0.1 * sin(uTime * 4.0))));
        float fill = (1.0 - smoothstep(r * 0.95, r, d)) * 0.18;
        float cross = (1.0 - smoothstep(0.0, 0.08 + aa, min(abs(vTerrW.x - uReticle.x), abs(vTerrW.z - uReticle.y)))) * step(d, r * 0.35);
        float m = clamp(ring + inner * 0.6 + fill + cross, 0.0, 1.0) * uReticle.w;
        diffuseColor.rgb = mix(diffuseColor.rgb, uReticleColor, m * 0.75);
        toolEmissive += uReticleColor * m * 0.6;
      }
      `,
    );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#include <emissivemap_fragment>",
      `#include <emissivemap_fragment>
      totalEmissiveRadiance += toolEmissive;`,
    );
  };
  return { material, uniforms };
}
