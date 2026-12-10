import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CitySim } from "../sim/CitySim";
import { TileKind } from "../sim/protocol";
import { findSpot, makeSpec, scriptedCity } from "../sim/testkit";
import { matchCars } from "./cars";
import { clampPose, eyeFor, keyPan, panDelta, pinchGesture, pitchFor, zoomToward, type CamLimits, type CamPose } from "./cameraMath";
import { HeightField, pickGround } from "./coords";
import { chunkBuilding, chunkCount } from "./debris";
import type { CityManifest } from "./manifest";
import { recipeFor } from "./recipes";
import { autotile, bitCount, E, N, nextToIntersection, rotateBits, S, W } from "./roads";
import { SlotAllocator } from "./slots";
import { lPath, previewBuild, previewBulldoze, previewDisaster, previewLandmark, previewRoad, previewZone, type GridView } from "./validity";

describe("road auto-tiling", () => {
  it("rotating a model a quarter turn maps S->E, E->N, N->W, W->S", () => {
    expect(rotateBits(S, 1)).toBe(E);
    expect(rotateBits(E, 1)).toBe(N);
    expect(rotateBits(N, 1)).toBe(W);
    expect(rotateBits(W, 1)).toBe(S);
    expect(rotateBits(N | E | S | W, 3)).toBe(15);
  });

  it("every connection mask gets a model whose rotated base mask matches", () => {
    const base: Record<string, number> = { road_straight: N | S, road_straight_crossing: N | S, road_corner_curved: E | S, road_tsplit: N | E | S, road_junction: 15 };
    for (let b = 0; b < 16; b++) {
      const t = autotile(b);
      if (bitCount(b) >= 2) expect(rotateBits(base[t.model]!, t.rot)).toBe(b);
      else expect(t.model).toBe("road_straight");
    }
    expect(autotile(E).rot % 2).toBe(1);
    expect(autotile(N).rot % 2).toBe(0);
  });

  it("zebra crossings only replace straight pieces", () => {
    expect(autotile(N | S, true).model).toBe("road_straight_crossing");
    expect(autotile(E | S, true).model).toBe("road_corner_curved");
  });

  it("detects straight tiles next to intersections", () => {
    const size = 5;
    const roads = new Uint8Array(size * size);
    roads[2 * size + 2] = 15; // junction at (2,2)
    roads[1 * size + 2] = N | S; // straight above it
    roads[2 * size + 0] = E | W; // straight two tiles left
    expect(nextToIntersection(roads, size, 2, 1)).toBe(true);
    expect(nextToIntersection(roads, size, 0, 2)).toBe(false);
  });
});

/** grid view over a live sim (what the renderer mirrors from TilesMsg) */
function gridOf(sim: CitySim): GridView {
  const tw = new Uint8Array(sim.n);
  const hf = new HeightField(sim.size, sim.heights, sim.waterLevel);
  for (let y = 0; y < sim.size; y++) for (let x = 0; x < sim.size; x++) tw[y * sim.size + x] = hf.isWater(x, y) ? 1 : 0;
  const t = sim.getTilesMsg();
  return {
    size: sim.size,
    heights: sim.heights,
    kind: t.kind,
    zone: t.zone,
    flags: t.flags,
    building: t.building,
    terrainWater: tw,
    buildings: new Map(t.buildings.map((b) => [b.id, b])),
    funds: sim.funds,
    landmarks: sim.spec.landmarks,
    activeDisasters: sim.disasters.length,
  };
}

describe("ghost validity agrees with the sim", () => {
  const rnd = (() => {
    let s = 12345;
    return () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
  })();

  it("roads: preview validity and cost match placeRoad on random paths", () => {
    const sim = new CitySim(makeSpec(11), "t");
    scriptedCity(sim, 10);
    sim.advance(sim.ticksPerDay * 2);
    let agree = 0;
    for (let k = 0; k < 160; k++) {
      const x0 = Math.floor(rnd() * sim.size);
      const y0 = Math.floor(rnd() * sim.size);
      const x1 = Math.max(0, Math.min(sim.size - 1, x0 + Math.floor((rnd() - 0.5) * 16)));
      const y1 = Math.max(0, Math.min(sim.size - 1, y0 + Math.floor((rnd() - 0.5) * 16)));
      const path = lPath(x0, y0, x1, y1);
      const g = gridOf(sim);
      const pv = previewRoad(g, path.length < 2 ? [[x0, y0], [x1, y1]] : path);
      const r = sim.command({ type: "road", path: path.length < 2 ? [[x0, y0], [x1, y1]] : path });
      expect(pv.valid, `${JSON.stringify(path)}: ${pv.reason} vs ${r.reason}`).toBe(r.ok);
      if (r.ok) expect(pv.cost).toBe(r.cost);
      else expect(pv.reason).toBe(r.reason);
      agree++;
    }
    expect(agree).toBe(160);
  });

  it("buildings, zones, bulldoze, landmarks, disasters match the sim", () => {
    const sim = new CitySim(makeSpec(5), "t");
    scriptedCity(sim, 10);
    sim.advance(sim.ticksPerDay * 3);
    const kinds = ["power_coal", "power_wind", "power_solar", "water_tower", "water_pump", "fire_station", "police", "clinic", "school", "park"] as const;
    for (let k = 0; k < 120; k++) {
      const x = Math.floor(rnd() * sim.size);
      const y = Math.floor(rnd() * sim.size);
      const kind = kinds[k % kinds.length]!;
      const g = gridOf(sim);
      const pv = previewBuild(g, kind, x, y);
      const r = sim.command({ type: "build", kind, x, y, rot: 0 });
      expect(pv.valid, `${kind}@${x},${y}: ${pv.reason} vs ${r.reason}`).toBe(r.ok);
      if (r.ok) expect(pv.cost).toBe(r.cost);
    }
    for (let k = 0; k < 60; k++) {
      const x0 = Math.floor(rnd() * sim.size);
      const y0 = Math.floor(rnd() * sim.size);
      const x1 = x0 + Math.floor(rnd() * 6);
      const y1 = y0 + Math.floor(rnd() * 6);
      const zone = k % 4 === 3 ? null : (["residential", "commercial", "industrial"] as const)[k % 3]!;
      let g = gridOf(sim);
      const pz = previewZone(g, zone, x0, y0, x1, y1);
      const rz = sim.command({ type: "zone", zone, x0, y0, x1, y1 });
      expect(pz.valid, `zone ${pz.reason} vs ${rz.reason}`).toBe(rz.ok);
      g = gridOf(sim);
      const pb = previewBulldoze(g, x0, y0, x1, y1);
      const rb = sim.command({ type: "bulldoze", x0, y0, x1, y1 });
      expect(pb.valid, `bulldoze ${pb.reason} vs ${rb.reason}`).toBe(rb.ok);
      if (rb.ok) expect(pb.cost).toBe(rb.cost);
    }
    const lm = sim.spec.landmarks[0]!;
    for (let k = 0; k < 30; k++) {
      const x = Math.floor(rnd() * sim.size);
      const y = Math.floor(rnd() * sim.size);
      const pv = previewLandmark(gridOf(sim), lm.id, x, y);
      const r = sim.command({ type: "landmark", id: lm.id, x, y });
      expect(pv.valid, `landmark ${pv.reason} vs ${r.reason}`).toBe(r.ok);
    }
    for (const kind of ["fire", "meteor", "earthquake"] as const) {
      const spot = findSpot(sim, 3, 3, 1)!;
      const pv = previewDisaster(gridOf(sim), kind, spot[0], spot[1]);
      const r = sim.command({ type: "sandbox_disaster", kind, x: spot[0], y: spot[1], strength: 0.5 });
      expect(pv.valid, `${kind}: ${pv.reason} vs ${r.reason}`).toBe(r.ok);
    }
  });
});

describe("camera math", () => {
  const lim: CamLimits = { minDist: 6, maxDist: 130, mapSize: 128, margin: 6 };
  const pose = (): CamPose => ({ tx: 64, tz: 64, ty: 0, yaw: 0.6, dist: 40 });

  it("tilts toward top-down when zoomed out and low when close", () => {
    expect(pitchFor(lim.minDist, lim)).toBeLessThan(0.45);
    expect(pitchFor(lim.maxDist, lim)).toBeGreaterThan(1.1);
    let prev = 0;
    for (let d = lim.minDist; d <= lim.maxDist; d += 5) {
      const p = pitchFor(d, lim);
      expect(p).toBeGreaterThanOrEqual(prev);
      prev = p;
    }
  });

  it("eye sits at the pose distance from the target", () => {
    const p = pose();
    const e = eyeFor(p, lim, { x: 0, y: 0, z: 0 });
    expect(Math.hypot(e.x - p.tx, e.y - p.ty, e.z - p.tz)).toBeCloseTo(p.dist, 6);
  });

  it("zoom toward a point keeps it and clamps distance", () => {
    const p = pose();
    zoomToward(p, lim, 0.5, 80, 70);
    expect(p.dist).toBeCloseTo(20);
    expect(p.tx).toBeCloseTo(72);
    expect(p.tz).toBeCloseTo(67);
    zoomToward(p, lim, 0.0001, 80, 70);
    expect(p.dist).toBe(lim.minDist);
    zoomToward(p, lim, 1000, 0, 0);
    expect(p.dist).toBe(lim.maxDist);
  });

  it("bounds keep the target near the map", () => {
    const p = pose();
    p.tx = -500;
    p.tz = 900;
    clampPose(p, lim);
    expect(p.tx).toBeGreaterThanOrEqual(-12);
    expect(p.tz).toBeLessThanOrEqual(128 + 12);
  });

  it("dragging right moves the target left in screen space; W moves forward", () => {
    const p = pose();
    p.yaw = 0; // camera looks toward -z, right is +x
    const d = panDelta(100, 0, 800, 38, p, lim);
    expect(d.dx).toBeLessThan(0);
    expect(Math.abs(d.dz)).toBeLessThan(1e-9);
    const down = panDelta(0, 100, 800, 38, p, lim);
    expect(down.dz).toBeLessThan(0); // pull the map down -> move forward (-z)
    const k = keyPan(1, 0, p, 10);
    expect(k.dz).toBeLessThan(0);
  });

  it("two-finger gestures decompose into pan, zoom and rotation", () => {
    const g = pinchGesture({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 10, y: 10 }, { x: 10, y: 210 });
    expect(g.scale).toBeCloseTo(0.5);
    expect(g.rotate).toBeCloseTo(Math.PI / 2);
    expect(g.midDx).toBeCloseTo(-40);
  });
});

describe("debris chunking", () => {
  const b = { minX: 0, minY: 0, minZ: 0, maxX: 1.2, maxY: 2.5, maxZ: 1.2 };

  it("6..20 chunks that exactly tile the volume", () => {
    for (const bb of [b, { ...b, maxY: 0.3 }, { minX: 0, minY: 0, minZ: 0, maxX: 4, maxY: 4, maxZ: 4 }]) {
      const n = chunkCount(bb);
      expect(n).toBeGreaterThanOrEqual(6);
      expect(n).toBeLessThanOrEqual(20);
      const chunks = chunkBuilding(bb, 42);
      expect(chunks).toHaveLength(n);
      const vol = chunks.reduce((s, c) => s + c.sx * c.sy * c.sz, 0);
      expect(vol).toBeCloseTo((bb.maxX - bb.minX) * (bb.maxY - bb.minY) * (bb.maxZ - bb.minZ), 6);
      for (const c of chunks) {
        expect(c.x - c.sx / 2).toBeGreaterThanOrEqual(bb.minX - 1e-9);
        expect(c.y + c.sy / 2).toBeLessThanOrEqual(bb.maxY + 1e-9);
        expect(c.sx).toBeGreaterThan(0);
      }
    }
  });

  it("is deterministic per seed and colours roofs on top", () => {
    expect(chunkBuilding(b, 7)).toEqual(chunkBuilding(b, 7));
    const ch = chunkBuilding(b, 7, 12);
    const top = ch.reduce((m, c) => (c.y > m.y ? c : m));
    expect(top.color).toBe(1);
  });
});

describe("instance slots", () => {
  it("swap-remove keeps handles pointing at their data after random removals", () => {
    const data: number[] = [];
    const alloc = new SlotAllocator((from, to) => {
      data[to] = data[from]!;
    });
    const live = new Map<number, ReturnType<SlotAllocator["alloc"]>>();
    let next = 0;
    let seed = 99;
    const r = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let step = 0; step < 3000; step++) {
      if (r() < 0.55 || live.size === 0) {
        const h = alloc.alloc();
        data[h.slot] = next;
        live.set(next++, h);
      } else {
        const keys = [...live.keys()];
        const k = keys[Math.floor(r() * keys.length)]!;
        alloc.free(live.get(k)!);
        live.delete(k);
      }
      if (step % 50 === 0) {
        expect(alloc.validate()).toBe(true);
        for (const [id, h] of live) expect(data[h.slot]).toBe(id);
      }
    }
    expect(alloc.count).toBe(live.size);
  });

  it("double free is a no-op", () => {
    const a = new SlotAllocator(() => {});
    const h = a.alloc();
    a.alloc();
    a.free(h);
    a.free(h);
    expect(a.count).toBe(1);
    expect(h.slot).toBe(-1);
  });
});

describe("car interpolation matching", () => {
  it("follows cars across despawns and spawns ahead of them", () => {
    const prev = new Float32Array([1, 1, 0, 0, 5, 5, 0, 1, 9, 9, 0, 2, 12, 3, 0, 0]);
    // car 1 despawned, a new car appears at the front, the others moved slightly
    const next = new Float32Array([30, 30, 0, 4, 1.2, 1, 0, 0, 9.2, 9, 0, 2, 12.2, 3, 0, 0]);
    const out = new Int32Array(4);
    matchCars(prev, next, 1, out);
    expect([...out]).toEqual([-1, 0, 2, 3]);
  });
});

describe("terrain picking", () => {
  it("ray-marches onto the drawn ground (flattened pads included)", () => {
    const size = 8;
    const V = size + 1;
    const h = new Float32Array(V * V).map((_, i) => (i % V) * 0.5);
    const f = new HeightField(size, h, -10);
    const out = { fx: 0, fy: 0, wy: 0 };
    expect(pickGround(f, 5, 50, 5, 0, -1, 0, out)).toBe(true);
    expect(out.fx).toBeCloseTo(2.5, 2);
    expect(out.wy).toBeCloseTo(f.worldY(2.5, 2.5), 2);
    f.flat[2 * size + 2] = 9;
    expect(pickGround(f, 5, 50, 5, 0, -1, 0, out)).toBe(true);
    expect(out.wy).toBeCloseTo(9 * 0.5, 2);
    expect(pickGround(f, 5, 50, 5, 0, 1, 0, out)).toBe(false);
  });
});

describe("recipes", () => {
  it("every building type composes from known models", () => {
    const man = JSON.parse(fs.readFileSync(path.resolve(__dirname, "../../../public/assets/city/manifest.json"), "utf8")) as CityManifest;
    const procedural = new Set(["smokestack", "pipe", "sign_fire", "sign_police", "sign_clinic", "sign_school", "beacon_red", "beacon_blue", "flagpole", "grass_pad", "fountain"]);
    const types = ["res", "com", "ind", "power_coal", "power_wind", "power_solar", "water_tower", "water_pump", "fire_station", "police", "clinic", "school", "park"] as const;
    for (const type of types)
      for (let level = 1; level <= 3; level++)
        for (let variant = 0; variant < 16; variant++) {
          const r = recipeFor({ id: 1, type, x: 0, y: 0, size: type === "power_coal" || type === "power_solar" ? 2 : 1, rot: 0, level, variant, damage: 0, onFire: false, powered: true, watered: true, abandoned: false, landmarkId: null, occupants: 0 });
          expect(r.pieces.length).toBeGreaterThan(0);
          for (const p of r.pieces) expect(!!man.models[p.model] || procedural.has(p.model), `${type}: ${p.model}`).toBe(true);
        }
  });
});

describe("asset manifest integrity", () => {
  const root = path.resolve(__dirname, "../../../public");
  const man = JSON.parse(fs.readFileSync(path.join(root, "assets/city/manifest.json"), "utf8")) as CityManifest;

  it("every url and atlas exists on disk with the recorded size", () => {
    expect(Object.keys(man.models).length).toBeGreaterThan(80);
    for (const [id, m] of Object.entries(man.models)) {
      const file = path.join(root, m.url);
      expect(fs.existsSync(file), id).toBe(true);
      expect(fs.statSync(file).size, id).toBe(m.bytes);
      expect(m.bounds.max[1]).toBeGreaterThan(m.bounds.min[1]);
      if (m.parts) for (const part of Object.keys(m.parts)) expect(man.models[part], part).toBeDefined();
    }
    for (const p of Object.values(man.packs)) expect(fs.existsSync(path.join(root, p.atlas))).toBe(true);
    expect(fs.existsSync(path.join(root, "assets/city/LICENSES.md"))).toBe(true);
  });

  it("stays under the size budget and covers every car kind and road piece", () => {
    expect(man.totalBytes).toBeLessThan(8 * 1024 * 1024);
    for (const id of ["car_sedan", "car_hatchback", "car_stationwagon", "car_taxi", "car_police", "road_straight", "road_corner_curved", "road_tsplit", "road_junction", "road_straight_crossing"]) expect(man.models[id], id).toBeDefined();
  });

  it("is in sync with the generated forest of tile kinds (sanity)", () => {
    expect(TileKind.Forest).toBe(4);
  });
});
