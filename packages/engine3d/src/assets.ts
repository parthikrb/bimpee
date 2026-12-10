import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";

/** One drawable piece of a model: geometry + material + transform relative to the model root. */
export interface ModelPart {
  name: string;
  geometry: THREE.BufferGeometry;
  material: THREE.Material;
  /** node world matrix relative to the glTF scene root */
  matrix: THREE.Matrix4;
}

export interface ModelTemplate {
  url: string;
  parts: ModelPart[];
  /** bounds of all parts in model space */
  bounds: THREE.Box3;
  /** the loaded scene (for cloning as a regular Object3D) */
  scene: THREE.Object3D;
}

/** Flatten a loaded glTF scene into parts (one per primitive). */
export function templateFromScene(url: string, scene: THREE.Object3D): ModelTemplate {
  scene.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(scene.matrixWorld).invert();
  const parts: ModelPart[] = [];
  const bounds = new THREE.Box3();
  const box = new THREE.Box3();
  scene.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const matrix = new THREE.Matrix4().multiplyMatrices(inv, mesh.matrixWorld);
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
    box.copy(mesh.geometry.boundingBox!).applyMatrix4(matrix);
    bounds.union(box);
    if (mats.length === 1 || mesh.geometry.groups.length === 0) {
      parts.push({ name: mesh.name, geometry: mesh.geometry, material: mats[0]!, matrix });
    } else {
      // multi-material mesh: split groups into separate geometries sharing attributes
      for (const g of mesh.geometry.groups) {
        const geo = mesh.geometry.clone();
        geo.clearGroups();
        geo.setDrawRange(g.start, g.count);
        parts.push({ name: `${mesh.name}#${g.materialIndex}`, geometry: geo, material: mats[g.materialIndex ?? 0]!, matrix });
      }
    }
  });
  return { url, parts, bounds, scene };
}

/**
 * glTF loader with meshopt decoding and a URL cache. Concurrent loads of the
 * same URL share one request. dispose() frees every cached geometry, material
 * and texture; loads that finish after dispose() are freed immediately and
 * reject with an AbortError-like Error.
 */
export class AssetLoader {
  private readonly loader: GLTFLoader;
  private readonly cache = new Map<string, Promise<ModelTemplate>>();
  private readonly owned = new Set<{ dispose(): void }>();
  private disposed = false;

  constructor(manager?: THREE.LoadingManager) {
    this.loader = new GLTFLoader(manager);
    this.loader.setMeshoptDecoder(MeshoptDecoder);
  }

  get isDisposed() {
    return this.disposed;
  }

  load(url: string): Promise<ModelTemplate> {
    if (this.disposed) return Promise.reject(new Error("AssetLoader disposed"));
    let p = this.cache.get(url);
    if (!p) {
      p = this.loader.loadAsync(url).then((gltf: GLTF) => {
        const t = templateFromScene(url, gltf.scene);
        const res = collectResources(gltf.scene);
        if (this.disposed) {
          res.forEach((r) => r.dispose());
          throw new Error("AssetLoader disposed");
        }
        res.forEach((r) => this.owned.add(r));
        return t;
      });
      p.catch(() => this.cache.delete(url));
      this.cache.set(url, p);
    }
    return p;
  }

  /** Forget (and free) one URL, e.g. a replaced landmark model. */
  async evict(url: string) {
    const p = this.cache.get(url);
    if (!p) return;
    this.cache.delete(url);
    try {
      const t = await p;
      for (const r of collectResources(t.scene)) {
        r.dispose();
        this.owned.delete(r);
      }
    } catch {
      /* failed loads own nothing */
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.owned.forEach((r) => r.dispose());
    this.owned.clear();
    this.cache.clear();
  }
}

/** Every geometry, material and texture under a root (deduplicated). */
export function collectResources(root: THREE.Object3D): Set<{ dispose(): void }> {
  const out = new Set<{ dispose(): void }>();
  root.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    out.add(mesh.geometry);
    const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    for (const m of mats) {
      out.add(m);
      for (const v of Object.values(m as unknown as Record<string, unknown>)) if (v && (v as THREE.Texture).isTexture) out.add(v as THREE.Texture);
    }
  });
  return out;
}

export interface InstancedModelOptions {
  /** swap a part's material (e.g. one shared material per texture atlas) */
  materialFor?: (part: ModelPart) => THREE.Material;
  castShadow?: boolean;
  receiveShadow?: boolean;
  /** allocate per-instance colors (default true) */
  colors?: boolean;
  /** keep frustum culling (recompute bounds via commit()); off for things that move every frame */
  frustumCulled?: boolean;
  name?: string;
}

const tmpM = new THREE.Matrix4();
const white = new THREE.Color(1, 1, 1);

/**
 * A model drawn many times: one InstancedMesh per part, all sharing instance
 * indices. Grows on demand (doubling). Set matrices with setAt(), then call
 * commit() once per batch of changes to upload and refresh culling bounds.
 */
export class InstancedModel {
  readonly group = new THREE.Group();
  readonly meshes: THREE.InstancedMesh[] = [];
  private capacity: number;
  private _count = 0;
  private dirty = false;
  private boundsDirty = false;

  constructor(
    readonly template: ModelTemplate,
    capacity: number,
    private readonly opts: InstancedModelOptions = {},
  ) {
    this.capacity = Math.max(1, capacity | 0);
    this.group.name = opts.name ?? template.url;
    this.build();
  }

  get count() {
    return this._count;
  }

  get size() {
    return this.capacity;
  }

  private build() {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.meshes.length = 0;
    for (const part of this.template.parts) {
      const mat = this.opts.materialFor ? this.opts.materialFor(part) : part.material;
      const mesh = new THREE.InstancedMesh(part.geometry, mat, this.capacity);
      mesh.name = part.name;
      mesh.castShadow = this.opts.castShadow ?? true;
      mesh.receiveShadow = this.opts.receiveShadow ?? true;
      mesh.frustumCulled = this.opts.frustumCulled ?? true;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      if (this.opts.colors !== false) {
        mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3).fill(1), 3);
        mesh.instanceColor.setUsage(THREE.DynamicDrawUsage);
      }
      mesh.count = this._count;
      this.meshes.push(mesh);
      this.group.add(mesh);
    }
  }

  /** Make room for at least n instances (keeps existing data). */
  reserve(n: number) {
    if (n <= this.capacity) return;
    let cap = this.capacity;
    while (cap < n) cap *= 2;
    const old = this.meshes.map((m) => ({ mat: m.instanceMatrix.array as Float32Array, col: m.instanceColor?.array as Float32Array | undefined }));
    this.capacity = cap;
    this.build();
    this.meshes.forEach((m, i) => {
      (m.instanceMatrix.array as Float32Array).set(old[i]!.mat);
      if (m.instanceColor && old[i]!.col) (m.instanceColor.array as Float32Array).set(old[i]!.col);
    });
    this.dirty = true;
    this.boundsDirty = true;
  }

  /** Set instance i's placement (model root -> world) and optional color. */
  setAt(i: number, matrix: THREE.Matrix4, color?: THREE.Color) {
    if (i >= this.capacity) this.reserve(i + 1);
    const parts = this.template.parts;
    for (let k = 0; k < this.meshes.length; k++) {
      const mesh = this.meshes[k]!;
      tmpM.multiplyMatrices(matrix, parts[k]!.matrix);
      mesh.setMatrixAt(i, tmpM);
      if (mesh.instanceColor) mesh.setColorAt(i, color ?? white);
    }
    if (i >= this._count) this._count = i + 1;
    this.dirty = true;
    this.boundsDirty = true;
  }

  setColorAt(i: number, color: THREE.Color) {
    for (const mesh of this.meshes) if (mesh.instanceColor) mesh.setColorAt(i, color);
    this.dirty = true;
  }

  /** Copy instance `from` into slot `to` (swap-remove support). */
  copy(from: number, to: number) {
    if (from === to) return;
    for (const mesh of this.meshes) {
      const a = mesh.instanceMatrix.array as Float32Array;
      a.copyWithin(to * 16, from * 16, from * 16 + 16);
      if (mesh.instanceColor) {
        const c = mesh.instanceColor.array as Float32Array;
        c.copyWithin(to * 3, from * 3, from * 3 + 3);
      }
    }
    this.dirty = true;
    this.boundsDirty = true;
  }

  /** Number of drawn instances (0..capacity). */
  setCount(n: number) {
    const c = Math.max(0, Math.min(this.capacity, n | 0));
    if (c === this._count) return;
    this._count = c;
    this.dirty = true;
    this.boundsDirty = true;
  }

  /** Upload changes; recompute culling bounds if anything moved. Cheap when clean. */
  commit() {
    if (!this.dirty) return;
    this.dirty = false;
    for (const mesh of this.meshes) {
      mesh.count = this._count;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      if (this.boundsDirty && mesh.frustumCulled && this._count > 0) mesh.computeBoundingSphere();
    }
    this.boundsDirty = false;
  }

  set visible(v: boolean) {
    this.group.visible = v;
  }

  setShadows(cast: boolean, receive = true) {
    for (const m of this.meshes) {
      m.castShadow = cast;
      m.receiveShadow = receive;
    }
  }

  /** Frees instance buffers (not the template's shared geometry/materials). */
  dispose() {
    for (const m of this.meshes) {
      this.group.remove(m);
      m.dispose();
    }
    this.meshes.length = 0;
    this.group.removeFromParent();
  }
}
