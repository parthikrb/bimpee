import * as THREE from "three";
import { AssetLoader, InstancedModel, type ModelPart, type ModelTemplate } from "@bimpee/engine3d";
import { assetUrl, type CityManifest } from "./manifest";
import { createPackMaterial, type WorldUniforms } from "./materials";
import { SlotAllocator, type SlotHandle } from "./slots";

/** One instanced model with dense slot allocation (swap-remove). */
export class Pool {
  readonly model: InstancedModel;
  private readonly slots: SlotAllocator;

  constructor(template: ModelTemplate, capacity: number, materialFor: ((p: ModelPart) => THREE.Material) | undefined, opts: { castShadow?: boolean; receiveShadow?: boolean; frustumCulled?: boolean; name?: string }) {
    this.model = new InstancedModel(template, capacity, { materialFor, castShadow: opts.castShadow ?? true, receiveShadow: opts.receiveShadow ?? true, frustumCulled: opts.frustumCulled ?? true, name: opts.name });
    this.slots = new SlotAllocator((from, to) => this.model.copy(from, to));
  }

  get count() {
    return this.slots.count;
  }

  add(m: THREE.Matrix4, color?: THREE.Color): SlotHandle {
    const h = this.slots.alloc();
    this.model.setAt(h.slot, m, color);
    return h;
  }

  set(h: SlotHandle, m: THREE.Matrix4, color?: THREE.Color) {
    if (h.owner !== (this.slots as unknown)) return;
    this.model.setAt(h.slot, m, color);
  }

  setColor(h: SlotHandle, color: THREE.Color) {
    if (h.owner !== (this.slots as unknown)) return;
    this.model.setColorAt(h.slot, color);
  }

  remove(h: SlotHandle) {
    if (h.owner !== (this.slots as unknown)) return;
    this.slots.free(h);
    this.model.setCount(this.slots.count);
  }

  clear() {
    this.slots.clear();
    this.model.setCount(0);
  }

  commit() {
    this.model.commit();
  }

  dispose() {
    this.slots.clear();
    this.model.dispose();
  }
}

/** Build a template from procedural geometry (smokestacks, signs, decals...). */
export function proceduralTemplate(id: string, parts: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix?: THREE.Matrix4 }[]): ModelTemplate {
  const bounds = new THREE.Box3();
  const box = new THREE.Box3();
  const scene = new THREE.Group();
  const out: ModelPart[] = parts.map((p, i) => {
    const matrix = p.matrix ?? new THREE.Matrix4();
    p.geometry.computeBoundingBox();
    box.copy(p.geometry.boundingBox!).applyMatrix4(matrix);
    bounds.union(box);
    const mesh = new THREE.Mesh(p.geometry, p.material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(matrix);
    scene.add(mesh);
    return { name: `${id}#${i}`, geometry: p.geometry, material: p.material, matrix };
  });
  return { url: `procedural:${id}`, parts: out, bounds, scene };
}

/**
 * The city's model library: manifest, one atlas + patched material per pack,
 * every model template (preloaded), procedural templates, and lazily created
 * instance pools keyed by model id (plus an optional variant key).
 */
export class CityAssets {
  readonly loader = new AssetLoader();
  readonly materials = new Map<string, THREE.MeshStandardMaterial>();
  readonly templates = new Map<string, ModelTemplate>();
  readonly pools = new Map<string, Pool>();
  readonly root = new THREE.Group();
  private readonly owned: { dispose(): void }[] = [];
  private disposed = false;

  constructor(
    readonly manifest: CityManifest,
    readonly world: WorldUniforms,
  ) {
    this.root.name = "city-pools";
  }

  /** load atlases and every model in the manifest */
  async load(onProgress?: (done: number, total: number) => void): Promise<void> {
    const texLoader = new THREE.TextureLoader();
    await Promise.all(
      Object.entries(this.manifest.packs).map(async ([name, p]) => {
        const tex = await texLoader.loadAsync(assetUrl(p.atlas));
        if (this.disposed) {
          tex.dispose();
          return;
        }
        tex.colorSpace = THREE.SRGBColorSpace;
        tex.flipY = false; // glTF UV convention
        tex.anisotropy = 4;
        this.owned.push(tex);
        const cells = p.emissiveCells;
        let win: [number, number, number, number] | null = null;
        if (cells.length) {
          const [gx, gy] = p.grid;
          const us = cells.map((c) => c[0]);
          const vs = cells.map((c) => c[1]);
          win = [Math.min(...us) / gx, Math.min(...vs) / gy, (Math.max(...us) + 1) / gx, (Math.max(...vs) + 1) / gy];
        }
        const mat = createPackMaterial(tex, this.world, {
          windowRect: win,
          recolor: name === "citybits" ? 0.75 : name === "spacebits" ? 0.35 : 0,
          sway: name === "medieval",
          roughness: name === "spacebits" ? 0.6 : 0.8,
          metalness: name === "spacebits" ? 0.15 : 0,
        });
        mat.name = name;
        this.owned.push(mat);
        this.materials.set(name, mat);
      }),
    );
    const ids = Object.keys(this.manifest.models);
    let done = 0;
    await Promise.all(
      ids.map(async (id) => {
        const t = await this.loader.load(assetUrl(this.manifest.models[id]!.url));
        this.templates.set(id, t);
        onProgress?.(++done, ids.length);
      }),
    );
  }

  has(id: string) {
    return this.templates.has(id);
  }

  template(id: string): ModelTemplate {
    const t = this.templates.get(id);
    if (!t) throw new Error(`city model not loaded: ${id}`);
    return t;
  }

  addTemplate(id: string, t: ModelTemplate, owned: { dispose(): void }[] = []) {
    this.templates.set(id, t);
    this.owned.push(...owned);
  }

  materialFor(id: string): ((p: ModelPart) => THREE.Material) | undefined {
    const m = this.manifest.models[id];
    const mat = m ? this.materials.get(m.pack) : undefined;
    return mat ? () => mat : undefined;
  }

  /** instance pool for a model (created on first use) */
  pool(id: string, opts: { castShadow?: boolean; receiveShadow?: boolean; frustumCulled?: boolean; capacity?: number; key?: string; material?: THREE.Material } = {}): Pool {
    const key = opts.key ? `${id}|${opts.key}` : id;
    let p = this.pools.get(key);
    if (!p) {
      const mat = opts.material;
      p = new Pool(this.template(id), opts.capacity ?? 16, mat ? () => mat : this.materialFor(id), { ...opts, name: key });
      this.pools.set(key, p);
      this.root.add(p.model.group);
    }
    return p;
  }

  commit() {
    for (const p of this.pools.values()) p.commit();
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const p of this.pools.values()) p.dispose();
    this.pools.clear();
    this.loader.dispose();
    for (const o of this.owned) o.dispose();
    this.owned.length = 0;
    this.root.removeFromParent();
  }
}
