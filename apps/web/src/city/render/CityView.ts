import * as THREE from "three";
import {
  createRenderer,
  DisposalBag,
  EnvironmentProbe,
  GradientSky,
  PostFx,
  QualityGovernor,
  QUALITY_LEVELS,
  SunRig,
  clamp01,
  damp,
  hash01,
  type RendererHandle,
} from "@bimpee/engine3d";
import type { CityCommand, CitySpec, Landmark } from "@bimpee/shared/city";
import type { CityTool, TileInspection } from "../contract";
import { TileFlag, TileKind, type BuildingInfo, type CityEvent, type FrameMsg, type TerrainMsg, type TilesMsg } from "../sim/protocol";
import { BuildingLayer, yawForRot, type BuildingEntry } from "./buildings";
import { attachInput, CameraRig } from "./camera";
import { CarLayer } from "./cars";
import { HeightField, HS, pickGround, TILE } from "./coords";
import { computeDaylight, makeDaylight } from "./daylight";
import { chunkBuilding } from "./debris";
import { DisasterFx } from "./disasterFx";
import { buildFallback, loadLandmarkModel, type LandmarkModel } from "./landmarks";
import { assetUrl, loadManifest } from "./manifest";
import { createGhostMaterial, createPackMaterial, createWorldUniforms, type DrapeUniforms } from "./materials";
import { NatureLayer } from "./nature";
import { OverlayMap, type OverlayKind } from "./overlay";
import { PK, Particles } from "./particles";
import { loadRapier, PhysicsFx } from "./physics";
import { CityAssets } from "./pools";
import { registerProps } from "./props";
import { recipeFor } from "./recipes";
import { RoadLayer } from "./roadLayer";
import { createTerrainMaterial, TerrainMesh, terrainLook, type TerrainUniforms } from "./terrain";
import { ghostY, ToolController } from "./tools";
import type { GridView } from "./validity";
import { Water } from "./water";
import { WeatherFx } from "./weather";

export interface ViewCallbacks {
  command(cmd: CityCommand): void;
  preview(p: { valid: boolean; cost: number; label: string } | null): void;
  inspect(i: TileInspection | null): void;
  /** assets loaded, terrain + tiles drawn, first frame rendered */
  ready(): void;
  error(msg: string): void;
}

export interface ViewOptions {
  /** starting quality level (0 = ultra) */
  quality?: number;
  lockQuality?: boolean;
}

const v3 = new THREE.Vector3();
const ray = new THREE.Raycaster();
const ndc = new THREE.Vector2();
const tmpBox = new THREE.Box3();
const hit = { fx: 0, fy: 0, wy: 0 };
const WHITE = new THREE.Color(1, 1, 1);
const tmpFocus = new THREE.Vector3();
const tmpGrey = new THREE.Color();

/**
 * The Bimpee City 3D view: owns the renderer, scene, camera rig, every
 * visual layer, physics FX and tool input. Fed by sim messages (terrain,
 * tiles, frames); emits commands/previews/inspections through callbacks.
 * Throws from the constructor when WebGL2 is unavailable.
 */
export class CityView {
  private readonly bag = new DisposalBag();
  private readonly rh: RendererHandle;
  private readonly scene = new THREE.Scene();
  private readonly camera: THREE.PerspectiveCamera;
  private readonly rig: CameraRig;
  private readonly sunRig: SunRig;
  private readonly sky: GradientSky;
  private readonly envScene = new THREE.Scene();
  private readonly envSky: GradientSky;
  private readonly probe: EnvironmentProbe;
  private readonly post: PostFx;
  private readonly governor: QualityGovernor;
  private readonly world = createWorldUniforms();
  private readonly daylight = makeDaylight();
  private readonly skyDay: THREE.Color;
  private readonly skyNight: THREE.Color;
  private readonly groundCol: THREE.Color;
  private readonly accent: THREE.Color;
  private readonly roofs: THREE.Color[];
  readonly tools: ToolController;
  private readonly particles = new Particles(7000);
  private weather: WeatherFx;
  private readonly overlay: OverlayMap;
  private readonly drape: DrapeUniforms = { uDrapeHeight: { value: null }, uDrapeSize: { value: 1 }, uDrapeHS: { value: HS }, uDrapeTile: { value: TILE }, uDrapeLift: { value: 0.012 } };

  // async parts
  private assets: CityAssets | null = null;
  private physics: PhysicsFx | null = null;
  private propsMats: ReturnType<typeof registerProps> | null = null;
  private roadMat: THREE.MeshStandardMaterial | null = null;
  private buildings: BuildingLayer | null = null;
  private roads: RoadLayer | null = null;
  private nature: NatureLayer | null = null;
  private cars: CarLayer | null = null;
  private disasters: DisasterFx | null = null;
  private water: Water | null = null;

  // state
  private field: HeightField | null = null;
  private terrainMsg: TerrainMsg | null = null;
  private tiles: TilesMsg | null = null;
  private terrainMesh: TerrainMesh | null = null;
  private readonly changedTiles = new Set<number>();
  private forestAlive: Uint8Array | null = null;
  private terrainUniforms: TerrainUniforms;
  private readonly terrainMat: THREE.MeshStandardMaterial;
  private drapeTex: THREE.DataTexture | null = null;
  private terrainDirty = false;
  private skirtsDirty = false;
  private tilesDirty = false;
  private grid: GridView | null = null;
  private funds = 0;
  private frame: FrameMsg | null = null;
  private hour = 8;
  private lastEnvHour = -10;
  private landmarkUrls = new Map<string, string>();
  private landmarks = new Map<number, { lm: Landmark; model: LandmarkModel; url: string | null; entry: { cx: number; cy: number; cz: number } }>();
  private readonly landmarkGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();
  private ghostKey = "";
  private readonly ghostOk = createGhostMaterial();
  private readonly ghostBad = createGhostMaterial();
  private readonly maskData: Uint8Array;
  private readonly iconPts: THREE.Points;
  private iconCount = 0;
  private time = 0;
  private last = 0;
  private raf = 0;
  private readyFired = false;
  private assetsReady = false;
  private disposed = false;
  private framesDrawn = 0;
  private vpH = 1;
  private emitAcc = 0;

  constructor(
    private readonly parent: HTMLElement,
    private readonly spec: CitySpec,
    private readonly cb: ViewCallbacks,
    opts: ViewOptions = {},
  ) {
    const size = spec.terrain.size;
    this.governor = new QualityGovernor(opts.quality ?? 1);
    this.governor.locked = !!opts.lockQuality;
    const q = this.governor.current;
    this.rh = this.bag.track(createRenderer({ parent, dprCap: q.dprCap, shadows: q.shadows, toneMapping: false }));
    const r = this.rh.renderer;
    r.info.autoReset = false;
    this.skyDay = new THREE.Color(spec.palette.skyDay);
    this.skyNight = new THREE.Color(spec.palette.skyNight);
    this.groundCol = new THREE.Color(spec.palette.ground);
    this.accent = new THREE.Color(spec.palette.accent);
    this.roofs = spec.palette.roofs.map((c) => new THREE.Color(c));

    this.camera = new THREE.PerspectiveCamera(38, 1, 0.5, 900);
    const mapSize = size * TILE;
    this.rig = new CameraRig(this.camera, { minDist: 6, maxDist: mapSize * 1.05, mapSize, margin: 6 });
    this.sky = this.bag.track(new GradientSky(800));
    this.scene.add(this.sky.mesh);
    this.envSky = this.bag.track(new GradientSky(800));
    this.envScene.add(this.envSky.mesh);
    this.probe = this.bag.track(new EnvironmentProbe(r, this.envScene, 1.5));
    this.sunRig = this.bag.track(new SunRig({ shadows: q.shadows, shadowSize: q.shadowSize }));
    this.scene.add(this.sunRig.group);
    this.scene.fog = new THREE.Fog(0xbfd8ee, 120, 600);
    this.post = this.bag.track(
      new PostFx(r, this.scene, this.camera, {
        quality: q,
        bloom: { intensity: 0.9, threshold: 0.82, smoothing: 0.25, radius: 0.75 },
        vignette: { offset: 0.32, darkness: 0.42 },
        toneMapping: "aces",
      }),
    );
    this.post.grade.set("uSat", 1.0);
    this.post.grade.set("uContrast", 1.04);
    this.rh.onResize((w, h) => {
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.post.setSize(w, h);
      this.vpH = h;
      const px = (h * this.rh.dpr) / (2 * Math.tan((this.camera.fov * Math.PI) / 360));
      this.particles.setViewScale(px);
      this.weather?.setViewScale(px);
    });

    const t = createTerrainMaterial(size, this.world, this.accent);
    this.terrainMat = this.bag.track(t.material);
    this.terrainUniforms = t.uniforms;
    this.bag.track(t.uniforms.uTileTex.value);
    this.bag.track(t.uniforms.uOverlay.value);
    this.maskData = new Uint8Array(size * size);
    this.overlay = new OverlayMap(size);
    this.particles.budget = q.particles;
    this.scene.add(this.particles.group);
    this.bag.track(this.particles);
    const k = spec.climate.kind;
    const baseSnow = k === "arctic" ? 0.5 : spec.climate.season === "winter" && k === "temperate" ? 0.45 : 0;
    this.weather = this.bag.track(new WeatherFx(baseSnow, (x, z) => this.thunder(x, z)));
    this.scene.add(this.weather.group);
    this.scene.add(this.landmarkGroup, this.ghostGroup);
    this.bag.track(this.ghostOk);
    this.bag.track(this.ghostBad);
    this.ghostBad.color.set(0xff6b5a);
    this.ghostBad.emissive.set(0x9f2a20);
    this.iconPts = this.makeIcons();
    this.scene.add(this.iconPts);

    this.tools = new ToolController({
      grid: () => this.grid,
      field: () => this.field,
      pick: (sx, sy) => this.pick(sx, sy),
      send: (c) => this.cb.command(c),
      preview: (p) => this.cb.preview(p),
      inspect: (i) => this.cb.inspect(i),
      mask: (m) => {
        this.maskData.set(m);
        this.tilesDirty = true;
      },
      reticle: (x, z, rad, on) => {
        this.terrainUniforms.uReticle.value.set(x, z, rad, on ? 1 : 0);
        const kind = this.tools.tool.kind === "disaster" ? this.tools.tool.disaster : "";
        this.terrainUniforms.uReticleColor.value.set(kind === "flood" ? "#3fa9ff" : kind === "blackout" ? "#b08cff" : kind === "tornado" ? "#d8d0b8" : "#ff5533");
      },
      ghost: (g) => this.setGhost(g),
    });
    this.bag.add(attachInput(this.rh.canvas, this.rig, this.tools, (sx, sy) => {
      const p = this.pick(sx, sy);
      return p ? { x: p.fx * TILE, z: p.fy * TILE } : null;
    }));

    this.bag.add(() => cancelAnimationFrame(this.raf));
    this.last = performance.now() / 1000;
    this.raf = requestAnimationFrame(this.loop);
    void this.loadAsync();
  }

  // ---------------------------------------------------------------- async init

  private async loadAsync() {
    try {
      const manifest = await loadManifest();
      if (this.disposed) return;
      const assets = new CityAssets(manifest, this.world);
      this.assets = assets;
      this.bag.track(assets);
      const rapierP = loadRapier().catch(() => null);
      await assets.load();
      if (this.disposed) return;
      this.propsMats = registerProps(assets);
      const atlas = (assets.materials.get("citybits")!.map ?? null) as THREE.Texture | null;
      this.roadMat = this.bag.track(createPackMaterial(atlas, this.world, { recolor: 0, wetness: 1.4, roughness: 0.85, drape: this.drape }));
      this.scene.add(assets.root);
      const q = this.governor.current;
      this.cars = this.bag.track(new CarLayer(assets, q.shadows && q.detail >= 0.8));
      this.scene.add(this.cars.group);
      this.roads = this.bag.track(new RoadLayer(assets, this.roadMat));
      this.nature = this.bag.track(new NatureLayer(assets, this.spec.climate.kind));
      this.assetsReady = true;
      if (this.field) this.applyTerrain();
      if (this.tiles) this.applyTiles(this.tiles);
      const R = await rapierP;
      if (this.disposed || !R) return;
      this.physics = new PhysicsFx(R, assets);
      this.bag.add(() => this.physics?.dispose());
      if (this.field) this.physics.setTerrain(this.field);
      this.disasters?.setPhysics(this.physics);
    } catch (err) {
      if (!this.disposed) this.cb.error(`City assets failed to load: ${(err as Error)?.message ?? err}`);
    }
  }

  // ---------------------------------------------------------------- sim input

  onTerrain(msg: TerrainMsg) {
    this.terrainMsg = msg;
    this.field = new HeightField(msg.size, msg.heights, msg.waterLevel);
    if (this.tiles) this.computeFlat(this.tiles);
    this.applyTerrain();
  }

  private applyTerrain() {
    const f = this.field;
    if (!f || !this.terrainMsg) return;
    this.drapeTex?.dispose();
    const V = f.size + 1;
    const data = new Uint16Array(V * V);
    for (let i = 0; i < V * V; i++) data[i] = THREE.DataUtils.toHalfFloat(f.heights[i]!);
    this.drapeTex = new THREE.DataTexture(data, V, V, THREE.RedFormat, THREE.HalfFloatType);
    this.drapeTex.magFilter = THREE.LinearFilter;
    this.drapeTex.minFilter = THREE.LinearFilter;
    this.drapeTex.needsUpdate = true;
    this.drape.uDrapeHeight.value = this.drapeTex;
    this.drape.uDrapeSize.value = f.size;
    if (!this.water) {
      this.water = new Water(f, new THREE.Color(this.spec.palette.water));
      this.scene.add(this.water.mesh);
    } else this.water.setField(f);
    this.terrainDirty = true;
    this.physics?.setTerrain(f);
    if (!this.assetsReady) return;
    if (!this.disasters && this.cars) {
      this.disasters = new DisasterFx(this.particles, this.rig, this.water, this.cars, this.physics);
      this.scene.add(this.disasters.group);
    }
    if (this.buildings) this.buildings.setField(f);
    else {
      this.buildings = new BuildingLayer(this.assets!, this.roofs, f, (e) => this.onPop(e));
    }
    if (this.tiles) this.applyTiles(this.tiles, true);
  }

  onTiles(msg: TilesMsg) {
    this.tiles = msg;
    this.tools.extra.pollution = msg.pollution;
    this.tools.extra.landValue = msg.landValue;
    if (this.field) this.applyTiles(msg);
  }

  /** flatten building pads: every footprint tile gets the footprint's mean height */
  private computeFlat(msg: TilesMsg): number[] {
    const f = this.field!;
    const next = new Float32Array(f.size * f.size).fill(NaN);
    for (const b of msg.buildings) {
      const pad = BuildingLayer.padHeight(f, b);
      for (let dy = 0; dy < b.size; dy++)
        for (let dx = 0; dx < b.size; dx++) {
          const x = b.x + dx;
          const y = b.y + dy;
          if (x < f.size && y < f.size) next[y * f.size + x] = pad;
        }
    }
    const changed: number[] = [];
    for (let i = 0; i < next.length; i++) {
      const a = next[i]!;
      const b = f.flat[i]!;
      if (a !== b && !(a !== a && b !== b)) changed.push(i);
    }
    if (changed.length) f.flat.set(next);
    return changed;
  }

  private applyTiles(msg: TilesMsg, force = false) {
    const f = this.field!;
    const changed = this.computeFlat(msg);
    for (const t of changed) this.changedTiles.add(t);
    const alive = new Uint8Array(msg.kind.length);
    for (let i = 0; i < alive.length; i++) alive[i] = msg.kind[i] === TileKind.Forest ? 1 : 0;
    if (this.forestAlive) for (let i = 0; i < alive.length; i++) if (alive[i] !== this.forestAlive[i]) this.changedTiles.add(i);
    this.forestAlive = alive;
    if (changed.length) this.skirtsDirty = true;
    // grid view for tools
    const s = f.size;
    const tw = new Uint8Array(s * s);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) tw[y * s + x] = f.isWater(x, y) ? 1 : 0;
    const bmap = new Map<number, BuildingInfo>();
    for (const b of msg.buildings) bmap.set(b.id, b);
    this.grid = {
      size: s,
      heights: f.heights,
      kind: msg.kind,
      zone: msg.zone,
      flags: msg.flags,
      building: msg.building,
      terrainWater: tw,
      buildings: bmap,
      funds: this.funds,
      landmarks: this.spec.landmarks,
      activeDisasters: this.frame?.disasters.length ?? 0,
    };
    this.tilesDirty = true;
    this.overlay.write(this.terrainUniforms.uOverlay.value, msg);
    if (!this.assetsReady || !this.buildings) return;
    if (this.terrainMsg) this.nature!.sync(f, this.terrainMsg.forest, msg.kind, msg.zone, msg.flags, force);
    this.roads!.sync(f, msg.kind, msg.roads, force);
    const removed = this.buildings.sync(msg.buildings.filter((b) => b.type !== "landmark"));
    void removed;
    this.syncLandmarks(msg.buildings);
    this.updateIcons();
    this.tools.refresh();
  }

  setFunds(n: number) {
    this.funds = n;
    if (this.grid) this.grid.funds = n;
  }

  onFrame(msg: FrameMsg) {
    this.frame = msg;
    const now = performance.now() / 1000;
    this.cars?.push(msg.cars, now);
    this.overlay.addCars(msg.cars, 0.1);
    if (this.overlay.kind === "traffic" && Math.random() < 0.2) this.overlay.write(this.terrainUniforms.uOverlay.value, this.tiles);
    this.weather.set(msg.weather);
    if (this.grid) this.grid.activeDisasters = msg.disasters.length;
    // unwrap the hour so smoothing never runs backwards across midnight
    let h = msg.hour;
    while (h < this.hour - 12) h += 24;
    while (h > this.hour + 12) h -= 24;
    this.targetHour = this.hourOverride ?? h;
    for (const e of msg.events) this.onEvent(e);
  }
  private targetHour = 8;
  private hourOverride: number | null = null;

  private onEvent(e: CityEvent) {
    const f = this.field;
    if (!f) return;
    switch (e.kind) {
      case "collapse":
        this.collapse(e.buildingId, e.cause);
        break;
      case "meteor_impact":
        this.disasters?.onImpact(e.x, e.y, e.radius, f);
        break;
      case "quake":
        this.disasters?.onQuake(e.x, e.y, e.radius, e.strength, f);
        break;
      case "fire_started":
        this.particles.burst(PK.spark, (e.x + 0.5) * TILE, f.worldY(e.x + 0.5, e.y + 0.5) + 1, (e.y + 0.5) * TILE, 30, 3, 0.15, 1);
        break;
      default:
        break;
    }
  }

  private collapse(id: number, cause: string) {
    const lmk = this.landmarks.get(id);
    let entry: { cx: number; cy: number; cz: number; tint: THREE.Color; height: number; size: number; type: string } | null = null;
    if (lmk) {
      entry = { ...lmk.entry, tint: this.accent, height: 4 * lmk.lm.footprint, size: lmk.lm.footprint, type: "landmark" };
      lmk.model.dispose();
      this.landmarks.delete(id);
    } else {
      const b = this.buildings?.finish(id);
      if (b) {
        this.buildings!.boundsOf(b, tmpBox);
        entry = { cx: b.cx, cy: b.cy, cz: b.cz, tint: b.tint, height: b.recipe.height, size: b.info.size, type: b.info.type };
      }
    }
    if (!entry) return;
    const half = entry.size * TILE * 0.36;
    const bounds = { minX: entry.cx - half, maxX: entry.cx + half, minY: entry.cy + 0.1, maxY: entry.cy + Math.max(0.8, entry.height), minZ: entry.cz - half, maxZ: entry.cz + half };
    const p = this.particles;
    p.burst(PK.dust, entry.cx, entry.cy + 0.4, entry.cz, cause === "bulldoze" ? 20 : 45, 3, 1.4, 2.6, 0.4);
    p.burst(PK.smoke, entry.cx, entry.cy + entry.height * 0.5, entry.cz, 14, 1.2, 1.6, 4, 1);
    const now = this.time;
    this.recentCollapses = this.recentCollapses.filter((t) => now - t < 1.5);
    this.recentCollapses.push(now);
    const busy = this.recentCollapses.length;
    if (this.physics && cause !== "bulldoze" && busy <= 14) {
      const chunks = chunkBuilding(bounds, id * 7919 + 13, busy > 4 ? 5 : undefined);
      const colors = [entry.tint.clone().lerp(WHITE, 0.15), new THREE.Color(0x6a6d72), new THREE.Color(0xb9b4aa)];
      this.physics.spawnChunks(chunks, colors, entry.cx, entry.cy, entry.cz, cause === "meteor" ? 6 : cause === "tornado" ? 4 : 1.6);
    } else if (cause === "bulldoze") {
      // bulldozed: fold down quickly with dust (no physics)
      p.burst(PK.dust, entry.cx, entry.cy + 0.2, entry.cz, 25, 2, 1.0, 1.8, 0.2);
    }
  }

  private recentCollapses: number[] = [];

  private onPop(e: BuildingEntry) {
    const n = e.info.size * 10;
    this.particles.burst(PK.dust, e.cx, e.cy + 0.15, e.cz, n, 1.6, 0.8, 1.3, 0.3);
  }

  // ---------------------------------------------------------------- landmarks

  private syncLandmarks(list: BuildingInfo[]) {
    const f = this.field!;
    const seen = new Set<number>();
    for (const b of list) {
      if (b.type !== "landmark" || !b.landmarkId) continue;
      seen.add(b.id);
      const lm = this.spec.landmarks.find((l) => l.id === b.landmarkId);
      if (!lm) continue;
      const cx = (b.x + b.size / 2) * TILE;
      const cz = (b.y + b.size / 2) * TILE;
      const cy = BuildingLayer.padHeight(f, b) * HS;
      let cur = this.landmarks.get(b.id);
      const url = this.landmarkUrls.get(lm.id) ?? null;
      if (!cur) {
        const model = buildFallback(lm, this.accent);
        cur = { lm, model, url: null, entry: { cx, cy, cz } };
        this.landmarks.set(b.id, cur);
        this.landmarkGroup.add(model.group);
        this.particles.burst(PK.spark, cx, cy + 1, cz, 40, 3, 0.2, 1.5, 1);
        this.particles.burst(PK.dust, cx, cy + 0.2, cz, 30, 2, 1.2, 1.8, 0.3);
      }
      cur.entry = { cx, cy, cz };
      cur.model.group.position.set(cx, cy, cz);
      cur.model.group.rotation.y = yawForRot(b.rot);
      if (url && cur.url !== url) this.swapLandmark(b.id, url);
    }
    for (const [id, l] of this.landmarks)
      if (!seen.has(id)) {
        l.model.dispose();
        this.landmarks.delete(id);
      }
  }

  private swapLandmark(buildingId: number, url: string) {
    const cur = this.landmarks.get(buildingId);
    if (!cur || !this.assets) return;
    cur.url = url;
    loadLandmarkModel(this.assets.loader, url, cur.lm)
      .then((m) => {
        const now = this.landmarks.get(buildingId);
        if (this.disposed || now !== cur || cur.url !== url) {
          m.dispose();
          return;
        }
        cur.model.dispose();
        cur.model = m;
        m.group.position.set(cur.entry.cx, cur.entry.cy, cur.entry.cz);
        this.landmarkGroup.add(m.group);
        this.particles.burst(PK.spark, cur.entry.cx, cur.entry.cy + 1.5, cur.entry.cz, 50, 3, 0.2, 1.4, 1);
      })
      .catch(() => {
        /* keep the procedural fallback */
      });
  }

  landmarkModel(id: string, url: string) {
    this.landmarkUrls.set(id, url);
    for (const [bid, l] of this.landmarks) if (l.lm.id === id) this.swapLandmark(bid, url);
    this.ghostKey = "";
  }

  // ---------------------------------------------------------------- tools, overlay, camera

  setTool(t: CityTool) {
    this.tools.setTool(t);
    this.terrainUniforms.uGrid.value = t.kind === "inspect" ? 0 : 1;
  }

  setOverlay(k: OverlayKind) {
    this.overlay.kind = k;
    this.overlay.write(this.terrainUniforms.uOverlay.value, this.tiles);
  }

  focus(x: number, y: number) {
    this.rig.flyTo((x + 0.5) * TILE, (y + 0.5) * TILE);
  }

  private pick(sx: number, sy: number): { fx: number; fy: number } | null {
    const f = this.field;
    if (!f) return null;
    const r = this.rh.canvas.getBoundingClientRect();
    ndc.set((sx / Math.max(1, r.width)) * 2 - 1, -(sy / Math.max(1, r.height)) * 2 + 1);
    ray.setFromCamera(ndc, this.camera);
    const o = ray.ray.origin;
    const d = ray.ray.direction;
    if (!pickGround(f, o.x, o.y, o.z, d.x, d.y, d.z, hit)) return null;
    return { fx: hit.fx, fy: hit.fy };
  }

  private setGhost(g: { kind: "build" | "landmark"; id: string; x: number; y: number; size: number; rot: number; valid: boolean } | null) {
    const f = this.field;
    if (!g || !f || !this.assets) {
      this.ghostGroup.visible = false;
      return;
    }
    const key = `${g.kind}:${g.id}:${g.rot}`;
    if (key !== this.ghostKey) {
      this.clearGhost();
      this.ghostKey = key;
      if (g.kind === "build") {
        const r = recipeFor({ id: 0, type: g.id as BuildingInfo["type"], x: 0, y: 0, size: g.size, rot: g.rot, level: 1, variant: 3, damage: 0, onFire: false, powered: true, watered: true, abandoned: false, landmarkId: null, occupants: 0 });
        for (const pc of r.pieces) {
          if (!this.assets.has(pc.model)) continue;
          const o = this.assets.template(pc.model).scene.clone(true);
          o.position.set(pc.x, pc.y, pc.z);
          o.rotation.y = pc.ry;
          if (typeof pc.s === "number") o.scale.setScalar(pc.s);
          else o.scale.set(pc.s[0], pc.s[1], pc.s[2]);
          this.ghostGroup.add(o);
        }
        this.ghostGroup.rotation.y = yawForRot(g.rot);
      } else {
        const lm = this.spec.landmarks.find((l) => l.id === g.id);
        if (lm) {
          const m = buildFallback(lm, this.accent);
          this.ghostGroup.add(m.group);
          this.ghostDispose = () => m.dispose();
        }
        this.ghostGroup.rotation.y = 0;
      }
    }
    const mat = g.valid ? this.ghostOk : this.ghostBad;
    this.ghostGroup.traverse((o) => {
      const m = o as THREE.Mesh;
      if (m.isMesh) {
        m.material = mat;
        m.castShadow = false;
        m.receiveShadow = false;
      }
    });
    this.ghostGroup.position.set((g.x + g.size / 2) * TILE, ghostY(f, Math.max(0, g.x), Math.max(0, g.y), g.size) + 0.03, (g.y + g.size / 2) * TILE);
    this.ghostGroup.visible = true;
  }
  private ghostDispose: (() => void) | null = null;

  private clearGhost() {
    this.ghostDispose?.();
    this.ghostDispose = null;
    // cloned template scenes share geometry with the cache: only detach
    this.ghostGroup.clear();
  }

  // ---------------------------------------------------------------- icons

  private makeIcons(): THREE.Points {
    const c = document.createElement("canvas");
    c.width = 128;
    c.height = 64;
    const x = c.getContext("2d")!;
    const badge = (cx: number, fill: string) => {
      x.fillStyle = "rgba(20,20,28,0.85)";
      x.beginPath();
      x.arc(cx, 32, 29, 0, Math.PI * 2);
      x.fill();
      x.lineWidth = 4;
      x.strokeStyle = fill;
      x.stroke();
    };
    badge(32, "#ffcc33");
    x.fillStyle = "#ffcc33";
    x.beginPath();
    x.moveTo(36, 10);
    x.lineTo(20, 36);
    x.lineTo(31, 36);
    x.lineTo(26, 54);
    x.lineTo(44, 26);
    x.lineTo(33, 26);
    x.closePath();
    x.fill();
    badge(96, "#4fb3ff");
    x.fillStyle = "#4fb3ff";
    x.beginPath();
    x.moveTo(96, 12);
    x.bezierCurveTo(108, 30, 112, 38, 106, 46);
    x.bezierCurveTo(100, 54, 92, 54, 86, 46);
    x.bezierCurveTo(80, 38, 84, 30, 96, 12);
    x.fill();
    const tex = this.bag.track(new THREE.CanvasTexture(c));
    tex.colorSpace = THREE.SRGBColorSpace;
    const max = 4096;
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.BufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute("aIcon", new THREE.BufferAttribute(new Float32Array(max), 1).setUsage(THREE.DynamicDrawUsage));
    g.setDrawRange(0, 0);
    this.bag.track(g);
    const mat = this.bag.track(
      new THREE.ShaderMaterial({
        transparent: true,
        depthTest: true,
        depthWrite: false,
        uniforms: { uTex: { value: tex }, uTime: this.world.uTime, uScale: { value: 1 } },
        vertexShader: /* glsl */ `
          attribute float aIcon; uniform float uTime; varying float vIcon;
          void main() {
            vIcon = aIcon;
            vec3 p = position; p.y += sin(uTime * 2.5 + position.x * 0.7) * 0.12;
            vec4 mv = modelViewMatrix * vec4(p, 1.0);
            gl_PointSize = clamp(500.0 / -mv.z, 10.0, 24.0);
            gl_Position = projectionMatrix * mv;
          }`,
        fragmentShader: /* glsl */ `
          uniform sampler2D uTex; uniform float uTime; varying float vIcon;
          void main() {
            vec2 uv = vec2(gl_PointCoord.x * 0.5 + vIcon * 0.5, 1.0 - gl_PointCoord.y);
            vec4 t = texture2D(uTex, uv);
            float blink = 0.75 + 0.25 * sin(uTime * 5.0);
            gl_FragColor = vec4(t.rgb, t.a * blink);
            if (gl_FragColor.a < 0.02) discard;
            #include <colorspace_fragment>
          }`,
      }),
    );
    const pts = new THREE.Points(g, mat);
    pts.frustumCulled = false;
    pts.renderOrder = 10;
    return pts;
  }

  private updateIcons() {
    const b = this.buildings;
    if (!b) return;
    const g = this.iconPts.geometry;
    const pos = g.attributes.position as THREE.BufferAttribute;
    const ic = g.attributes.aIcon as THREE.BufferAttribute;
    let n = 0;
    b.each((e) => {
      const i = e.info;
      if (n >= pos.count || i.damage >= 1) return;
      const zoned = i.type === "res" || i.type === "com" || i.type === "ind";
      if (!zoned && i.type === "park") return;
      if (!i.powered) {
        pos.setXYZ(n, e.cx - (i.watered ? 0 : 0.3), e.cy + e.recipe.height + 0.7, e.cz);
        ic.setX(n++, 0);
      }
      if (!i.watered && n < pos.count) {
        pos.setXYZ(n, e.cx + (i.powered ? 0 : 0.3), e.cy + e.recipe.height + 0.7, e.cz);
        ic.setX(n++, 1);
      }
    });
    this.iconCount = n;
    g.setDrawRange(0, n);
    pos.needsUpdate = true;
    ic.needsUpdate = true;
  }

  // ---------------------------------------------------------------- frame loop

  private thunder(x: number, z: number) {
    this.particles.burst(PK.spark, x, (this.field?.worldY(x / TILE, z / TILE) ?? 0) + 0.3, z, 20, 4, 0.15, 0.6, 1);
  }

  private rebuildTerrain() {
    const f = this.field;
    if (!f || !this.terrainMsg) return;
    this.terrainMesh?.dispose();
    this.terrainMesh = new TerrainMesh({ field: f, look: terrainLook(this.spec), forest: this.terrainMsg.forest, forestAlive: this.forestAlive }, this.terrainMat);
    this.scene.add(this.terrainMesh.group);
    this.changedTiles.clear();
    this.skirtsDirty = false;
  }

  private writeTileTex() {
    const t = this.tiles;
    const tex = this.terrainUniforms.uTileTex.value;
    const d = tex.image.data as Uint8Array;
    const n = this.maskData.length;
    for (let i = 0; i < n; i++) {
      const o = i * 4;
      if (t) {
        const k = t.kind[i]!;
        d[o] = k === TileKind.Land || k === TileKind.Forest ? t.zone[i]! : 0;
        d[o + 2] = t.flags[i]! & TileFlag.Rubble ? 255 : 0;
      }
      d[o + 1] = this.maskData[i]!;
    }
    tex.needsUpdate = true;
  }

  private readonly loop = () => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, Math.max(0, now - this.last));
    this.last = now;
    if (this.rh.lost) return;
    try {
      this.tick(dt, now);
    } catch (err) {
      console.error("[city] frame failed", err);
    }
  };

  private tick(dt: number, now: number) {
    this.rh.renderer.info.reset();
    this.time += dt;
    this.world.uTime.value = this.time;
    if (this.terrainDirty && this.field) {
      this.terrainDirty = false;
      this.rebuildTerrain();
    } else if (this.terrainMesh && (this.changedTiles.size || this.skirtsDirty)) {
      this.terrainMesh.update([...this.changedTiles], this.forestAlive, this.skirtsDirty);
      this.changedTiles.clear();
      this.skirtsDirty = false;
    }
    if (this.tilesDirty) {
      this.tilesDirty = false;
      this.writeTileTex();
    }
    const f = this.field;
    this.rig.update(dt, (x, z) => (f ? Math.max(f.worldY(x / TILE, z / TILE), f.waterY) : 0));

    // daylight
    this.hour = damp(this.hour, this.targetHour, 3, dt);
    const dl = computeDaylight(this.hour, this.skyDay, this.skyNight, this.groundCol, this.daylight);
    const w = this.weather;
    w.update(dt, this.time, tmpFocus.copy(this.rig.camera.position).lerp(v3.set(this.rig.cur.tx, this.rig.cur.ty, this.rig.cur.tz), 0.7), (f?.size ?? 64) * TILE);
    const overcast = Math.max(w.cur.rain * 0.7, w.cur.storm * 0.9, w.cur.snow * 0.45, w.cur.fog * 0.5);
    let blackout = 0;
    if (this.frame) for (const d of this.frame.disasters) if (d.kind === "blackout") blackout = 1;
    this.world.uBlackout.value = damp(this.world.uBlackout.value, blackout, 3, dt);
    this.world.uNight.value = clamp01(dl.night * 1.15 + overcast * 0.25);
    this.world.uSnow.value = w.cover;
    this.world.uWet.value = w.wet;
    this.world.uDim.value = damp(this.world.uDim.value, this.overlay.kind === "none" ? 0 : 1, 6, dt);
    this.terrainUniforms.uOverlayAmt.value = this.world.uDim.value;
    const sun = this.sunRig;
    sun.setDirection(dl.lightDir);
    sun.sun.color.copy(dl.lightColor);
    sun.sun.intensity = dl.lightIntensity * (1 - overcast * 0.6) + w.flash * 6;
    sun.hemi.color.copy(dl.hemiSky);
    sun.hemi.groundColor.copy(dl.hemiGround);
    sun.hemi.intensity = dl.hemiIntensity * (1 + overcast * 0.2) + w.flash * 2;
    const c = this.rig.cur;
    sun.fit(v3.set(c.tx, c.ty, c.tz), Math.min(140, 12 + c.dist * 0.9));
    // sky
    const su = this.sky.uniforms;
    const grey = tmpGrey.set(0x8a939c).multiplyScalar(1 - dl.night * 0.8);
    su.uZenith.value.copy(dl.zenith).lerp(grey, overcast * 0.8);
    su.uHorizon.value.copy(dl.horizon).lerp(grey, overcast * 0.7);
    su.uGround.value.copy(dl.horizon).multiplyScalar(0.7);
    su.uSunDir.value.copy(dl.sunDir);
    su.uSunColor.value.copy(dl.lightColor).lerp(WHITE, 0.3);
    su.uMoonDir.value.copy(dl.moonDir);
    su.uNight.value = dl.night * (1 - overcast * 0.8);
    su.uCloud.value = w.cur.cloud;
    su.uCloudColor.value.setRGB(1, 1, 1).lerp(dl.horizon, 0.35).multiplyScalar(1 - dl.night * 0.75 - overcast * 0.25);
    su.uTime.value = this.time;
    if (w.flash > 0.1) su.uHorizon.value.lerp(WHITE, w.flash * 0.5);
    // environment probe: re-render when the light changed enough
    if (Math.abs(this.hour - this.lastEnvHour) > 0.35) {
      this.lastEnvHour = this.hour;
      const eu = this.envSky.uniforms;
      eu.uZenith.value.copy(su.uZenith.value);
      eu.uHorizon.value.copy(su.uHorizon.value);
      eu.uGround.value.copy(this.groundCol).multiplyScalar(0.6 * (1 - dl.night * 0.8));
      eu.uSunDir.value.copy(dl.sunDir);
      eu.uSunColor.value.copy(dl.lightColor);
      eu.uNight.value = 0;
      eu.uCloud.value = 0;
      this.probe.markDirty();
    }
    const env = this.probe.update(dt);
    if (env && this.scene.environment !== env) this.scene.environment = env;
    this.scene.environmentIntensity = dl.envIntensity * 0.35;
    // fog: distance-relative, thicker with weather
    const fog = this.scene.fog as THREE.Fog;
    fog.color.copy(dl.fogColor).lerp(grey, overcast * 0.6);
    const fogK = 1 - w.cur.fog * 0.8 - w.cur.rain * 0.25 - w.cur.snow * 0.3;
    fog.near = c.dist * (0.9 + 1.4 * fogK);
    fog.far = c.dist * (2.6 + 4 * fogK) + 40 * fogK;
    // nothing past the fog is visible: pull the far plane in so sector pools beyond it are culled
    const far = Math.max(120, fog.far + 30);
    if (Math.abs(this.camera.far - far) > 5) {
      this.camera.far = far;
      this.camera.updateProjectionMatrix();
    }
    // water
    if (this.water) {
      const u = this.water.uniforms;
      u.uTime!.value = this.time;
      (u.uSky!.value as THREE.Color).copy(su.uHorizon.value).lerp(su.uZenith.value, 0.4);
      (u.uSunDir!.value as THREE.Vector3).copy(dl.lightDir);
      (u.uSunColor!.value as THREE.Color).copy(dl.lightColor);
      u.uNight!.value = dl.night;
      u.uRain!.value = w.cur.rain;
      u.uLight!.value = 1 - dl.night * 0.75 - overcast * 0.25;
    }
    // post
    const g = this.post.grade;
    g.set("uTime", this.time);
    g.set("uHaze", w.cur.heat);
    g.set("uSat", 1.02 - overcast * 0.25 + w.cur.heat * 0.1);
    g.u("uFlash").value.setRGB(1, 0.92, 0.8);
    g.set("uFlashAmt", Math.max(w.flash * 0.3, (this.disasters?.flash ?? 0) * 0.5));
    (g.u("uTint").value as THREE.Color).setRGB(1.08, 0.97, 0.85);
    g.set("uTintAmt", w.cur.heat * 0.5 + dl.golden * 0.15);
    // layers
    if (this.assetsReady && f) {
      this.buildings?.update(dt);
      this.cars?.update(now, f);
      this.cars?.setNight(this.world.uNight.value * (1 - this.world.uBlackout.value));
      if (this.propsMats) {
        this.roads?.setNight(this.world.uNight.value, this.world.uBlackout.value, this.propsMats.poolMat, this.propsMats.lampMat);
        const blink = Math.sin(this.time * 6) > 0 ? 2.5 : 0.2;
        this.propsMats.beaconRed.emissiveIntensity = blink;
        this.propsMats.beaconBlue.emissiveIntensity = 2.7 - blink;
      }
      this.disasters?.update(dt, this.time, this.frame?.disasters ?? [], f);
      this.physics?.step(dt);
      this.emitBuildingFx(dt);
      for (const l of this.landmarks.values()) l.model.animate(this.time, this.world.uNight.value);
      this.assets?.commit();
    }
    this.particles.wind.set(0.6 + w.cur.storm * 3, 0.25 + w.cur.storm);
    this.particles.update(dt);
    // quality
    const ch = this.governor.sample(dt);
    if (ch) this.applyQuality();
    this.post.render(dt);
    this.framesDrawn++;
    if (!this.readyFired && this.assetsReady && this.terrainMesh && this.tiles && this.buildings && this.framesDrawn > 2) {
      this.readyFired = true;
      this.cb.ready();
    }
  }

  private emitBuildingFx(dt: number) {
    const b = this.buildings;
    if (!b) return;
    this.emitAcc += dt;
    if (this.emitAcc < 1 / 30) return;
    const step = this.emitAcc;
    this.emitAcc = 0;
    const p = this.particles;
    const night = this.world.uNight.value;
    b.each((e) => {
      const i = e.info;
      const top = e.cy + e.recipe.height;
      if (i.onFire) {
        const w = i.size * TILE * 0.35;
        for (let k = 0; k < 3; k++) {
          const x = e.cx + (Math.random() - 0.5) * w * 2;
          const z = e.cz + (Math.random() - 0.5) * w * 2;
          p.emit(PK.fire, x, e.cy + Math.random() * e.recipe.height, z, (Math.random() - 0.5) * 0.4, 1.5 + Math.random(), (Math.random() - 0.5) * 0.4, 0.9 + Math.random() * 0.6, 0.7 + Math.random() * 0.4);
        }
        p.emit(PK.smoke, e.cx, top + 0.3, e.cz, 0, 1.6, 0, 1.4, 4.5);
        if (Math.random() < 0.3) p.emit(PK.ember, e.cx, top, e.cz, (Math.random() - 0.5) * 2, 2 + Math.random() * 2, (Math.random() - 0.5) * 2, 0.15, 2);
      } else if (i.damage > 0.3 && Math.random() < step * 1.2 * i.damage) {
        p.emit(PK.smoke, e.cx + (Math.random() - 0.5), top, e.cz + (Math.random() - 0.5), 0, 0.8, 0, 0.6, 3);
      }
      if (e.recipe.emitters.length && i.powered !== false && !i.abandoned && i.damage < 0.5) {
        for (const em of e.recipe.emitters) {
          if (Math.random() > step * (em.kind === "smoke" ? 5 : 3)) continue;
          // emitter offsets are in the building's local frame
          const cs = Math.cos(e.yaw);
          const sn = Math.sin(e.yaw);
          const x = e.cx + em.x * cs + em.z * sn;
          const z = e.cz - em.x * sn + em.z * cs;
          p.emit(em.kind === "smoke" ? PK.smoke : PK.steam, x, e.cy + em.y, z, 0, 1.2, 0, em.kind === "smoke" ? 0.9 : 0.6, em.kind === "smoke" ? 5 : 2.5);
        }
      }
    });
    void night;
  }

  private applyQuality() {
    const q = this.governor.current;
    this.rh.setDprCap(q.dprCap);
    this.rh.renderer.shadowMap.enabled = q.shadows;
    this.sunRig.setShadows(q.shadows, q.shadowSize);
    this.post.setQuality(q);
    this.particles.budget = q.particles;
    this.weather.setBudget(q.particles);
    this.cars?.setShadows(q.shadows && q.detail >= 0.8);
    // shader programs depend on shadowMap.enabled
    this.scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (!m) return;
      for (const mm of Array.isArray(m) ? m : [m]) mm.needsUpdate = true;
    });
  }

  /** debug info for the dev harness */
  stats() {
    const info = this.rh.renderer.info;
    return {
      fps: this.governor.fps,
      quality: QUALITY_LEVELS[this.governor.level]!.name,
      calls: info.render.calls,
      triangles: info.render.triangles,
      geometries: info.memory.geometries,
      textures: info.memory.textures,
      bodies: this.physics?.count ?? 0,
      particles: this.particles.live,
      cars: this.cars?.count ?? 0,
      buildings: this.buildings?.entries.size ?? 0,
      icons: this.iconCount,
      physicsReady: !!this.physics,
    };
  }

  /** dev harness: drive the camera directly */
  debugCamera(tx: number, tz: number, dist: number, yaw: number) {
    Object.assign(this.rig.target, { tx, tz, dist, yaw });
    Object.assign(this.rig.cur, { tx, tz, dist, yaw });
  }

  /** dev harness: render immediately */
  debugHour(h: number | null) {
    this.hourOverride = h;
    if (h === null) return;
    this.hour = h;
    this.targetHour = h;
    this.lastEnvHour = -10;
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.clearGhost();
    for (const l of this.landmarks.values()) l.model.dispose();
    this.landmarks.clear();
    this.buildings?.dispose();
    this.disasters?.dispose();
    this.water?.dispose();
    this.drapeTex?.dispose();
    this.terrainMesh?.dispose();
    this.scene.environment = null;
    this.bag.dispose();
    this.scene.clear();
    void hash01;
    void assetUrl;
  }
}
