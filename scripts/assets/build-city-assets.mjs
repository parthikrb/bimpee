#!/usr/bin/env node
/**
 * Builds the Bimpee City model set from the CC0 KayKit packs.
 *
 *   node scripts/assets/build-city-assets.mjs [--src <dir with the KayKit-* packs>]
 *
 * Run from the repo root. For every selected model it reads the .gltf, can split
 * animated parts (turbine rotors, mill wheels) into their own file with the pivot at
 * the origin, strips the per-model texture (each pack ships ONE shared atlas next to
 * its models: the renderer builds one material per pack, which keeps draw calls and
 * GPU memory down), then dedups, prunes, welds, quantizes and meshopt-compresses
 * (EXT_meshopt_compression) into apps/web/public/assets/city/<pack>/<id>.glb.
 * Also writes manifest.json (id -> url, category, footprint, scale, offset, bounds,
 * parts) and LICENSES.md.
 */
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const web = path.join(root, "apps/web");
if (!fs.existsSync(path.join(web, "package.json"))) {
  console.error("run from the repo root (apps/web/package.json not found)");
  process.exit(1);
}
const req = createRequire(path.join(web, "package.json"));
const load = (id) => import(pathToFileURL(req.resolve(id)).href);
const { NodeIO, Logger } = await load("@gltf-transform/core");
const { ALL_EXTENSIONS } = await load("@gltf-transform/extensions");
const { dedup, prune, weld, meshopt, getBounds, unpartition, simplify } = await load("@gltf-transform/functions");
const { MeshoptEncoder, MeshoptSimplifier } = await load("meshoptimizer");

const argSrc = process.argv.indexOf("--src");
const SRC = argSrc > 0 ? process.argv[argSrc + 1] : process.env.KAYKIT_DIR ?? "/tmp/claude-0/s/636140456086/scratchpad/assets";
const OUT = path.join(web, "public/assets/city");
const URL_BASE = "/assets/city";

const PACKS = {
  citybits: {
    title: "KayKit City Builder Bits 1.0",
    root: "KayKit-City-Builder-Bits-1.0",
    gltf: "addons/kaykit_city_builder_bits/Assets/gltf",
    atlas: "citybits_texture.png",
    // atlas is an 8x4 grid of gradient swatches; cells (col,row) that are window glass
    emissiveCells: [[0, 3], [1, 3]],
    grid: [8, 4],
  },
  spacebits: {
    title: "KayKit Space Base Bits 1.0",
    root: "KayKit-Space-Base-Bits-1.0",
    gltf: "addons/kaykit_space_base_bits/Assets/gltf",
    atlas: "spacebits_texture.png",
    emissiveCells: [],
    grid: [8, 4],
  },
  medieval: {
    title: "KayKit Medieval Hexagon Pack 1.0",
    root: "KayKit-Medieval-Hexagon-Pack-1.0",
    gltf: "addons/kaykit_medieval_hexagon_pack/Assets/gltf",
    atlas: "decoration/nature/hexagons_medieval.png",
    emissiveCells: [],
    grid: [8, 4],
  },
};

/** footprint: tiles the model is meant to cover at scale 1 (1 tile = 2 world units). */
const M = (pack, src, category, extra = {}) => ({ pack, src, category, footprint: 1, scale: 1, offset: [0, 0, 0], ...extra });
const city = (n, cat, x) => M("citybits", `${n}.gltf`, cat, x);
const space = (n, cat, x) => M("spacebits", `${n}.gltf`, cat, x);
const med = (n, cat, x) => M("medieval", n, cat, x);

const MODELS = {
  // ---- buildings (2x2 units incl. sidewalk base = one tile); front door faces +z
  ...Object.fromEntries("ABCDEFGH".split("").map((L) => [`building_${L}`, city(`building_${L}`, "building")])),
  // ---- roads: straight runs along z; corner joins +x/+z; tsplit joins -z/+z/+x
  road_straight: city("road_straight", "road"),
  road_straight_crossing: city("road_straight_crossing", "road"),
  road_corner: city("road_corner", "road"),
  road_corner_curved: city("road_corner_curved", "road"),
  road_tsplit: city("road_tsplit", "road"),
  road_junction: city("road_junction", "road"),
  base: city("base", "ground"),
  // ---- vehicles (front +z)
  car_sedan: city("car_sedan", "car"),
  car_hatchback: city("car_hatchback", "car"),
  car_stationwagon: city("car_stationwagon", "car"),
  car_taxi: city("car_taxi", "car"),
  car_police: city("car_police", "car"),
  spacetruck: space("spacetruck", "car"),
  // ---- street props
  streetlight: city("streetlight", "prop", { footprint: 0 }),
  trafficlight_A: city("trafficlight_A", "prop", { footprint: 0 }),
  trafficlight_B: city("trafficlight_B", "prop", { footprint: 0 }),
  trafficlight_C: city("trafficlight_C", "prop", { footprint: 0 }),
  bench: city("bench", "prop", { footprint: 0 }),
  firehydrant: city("firehydrant", "prop", { footprint: 0 }),
  dumpster: city("dumpster", "prop", { footprint: 0 }),
  trash_A: city("trash_A", "prop", { footprint: 0 }),
  trash_B: city("trash_B", "prop", { footprint: 0 }),
  bush: city("bush", "nature", { footprint: 0 }),
  box_A: city("box_A", "prop", { footprint: 0 }),
  box_B: city("box_B", "prop", { footprint: 0 }),
  watertower: city("watertower", "utility", { scale: 2.2 }),
  // ---- industry / power (space base)
  windturbine_tall: space("windturbine_tall", "power", { split: { windturbine_tall_fan: "windturbine_tall_fan" } }),
  windturbine_low: space("windturbine_low", "power", { split: { windturbine_low_fan: "windturbine_low_fan" } }),
  solarpanel: space("solarpanel", "power", { footprint: 0 }),
  roofmodule_solarpanels: space("roofmodule_solarpanels", "power"),
  structure_low: space("structure_low", "industry"),
  structure_tall: space("structure_tall", "industry"),
  drill_structure: space("drill_structure", "industry"),
  cargodepot_A: space("cargodepot_A", "industry"),
  cargodepot_B: space("cargodepot_B", "industry"),
  cargodepot_C: space("cargodepot_C", "industry"),
  basemodule_A: space("basemodule_A", "industry"),
  basemodule_B: space("basemodule_B", "industry"),
  basemodule_C: space("basemodule_C", "industry"),
  basemodule_E: space("basemodule_E", "industry"),
  basemodule_garage: space("basemodule_garage", "industry"),
  containers_A: space("containers_A", "prop", { footprint: 0 }),
  containers_B: space("containers_B", "prop", { footprint: 0 }),
  containers_C: space("containers_C", "prop", { footprint: 0 }),
  containers_D: space("containers_D", "prop", { footprint: 0 }),
  cargo_A_stacked: space("cargo_A_stacked", "prop", { footprint: 0 }),
  cargo_B_packed: space("cargo_B_packed", "prop", { footprint: 0 }),
  lights: space("lights", "prop", { footprint: 0 }),
  landingpad_small: space("landingpad_small", "industry"),
  rocks_A: space("rocks_A", "nature"),
  rocks_B: space("rocks_B", "nature"),
  rock_A: space("rock_A", "nature", { footprint: 0 }),
  // ---- nature (medieval hexagon pack)
  trees_A_small: med("decoration/nature/trees_A_small.gltf", "nature"),
  trees_A_medium: med("decoration/nature/trees_A_medium.gltf", "nature"),
  trees_A_large: med("decoration/nature/trees_A_large.gltf", "nature"),
  trees_B_small: med("decoration/nature/trees_B_small.gltf", "nature"),
  trees_B_medium: med("decoration/nature/trees_B_medium.gltf", "nature"),
  trees_B_large: med("decoration/nature/trees_B_large.gltf", "nature"),
  tree_single_A: med("decoration/nature/tree_single_A.gltf", "nature", { footprint: 0 }),
  tree_single_B: med("decoration/nature/tree_single_B.gltf", "nature", { footprint: 0 }),
  rock_single_A: med("decoration/nature/rock_single_A.gltf", "nature", { footprint: 0 }),
  rock_single_B: med("decoration/nature/rock_single_B.gltf", "nature", { footprint: 0 }),
  rock_single_C: med("decoration/nature/rock_single_C.gltf", "nature", { footprint: 0 }),
  rock_single_D: med("decoration/nature/rock_single_D.gltf", "nature", { footprint: 0 }),
  rock_single_E: med("decoration/nature/rock_single_E.gltf", "nature", { footprint: 0 }),
  hill_single_A: med("decoration/nature/hill_single_A.gltf", "nature", { footprint: 0 }),
  cloud_big: med("decoration/nature/cloud_big.gltf", "sky", { footprint: 0 }),
  cloud_small: med("decoration/nature/cloud_small.gltf", "sky", { footprint: 0 }),
  waterplant_A: med("decoration/nature/waterplant_A.gltf", "nature", { footprint: 0 }),
  waterplant_B: med("decoration/nature/waterplant_B.gltf", "nature", { footprint: 0 }),
  waterlily_A: med("decoration/nature/waterlily_A.gltf", "nature", { footprint: 0 }),
  waterlily_B: med("decoration/nature/waterlily_B.gltf", "nature", { footprint: 0 }),
  // ---- props + landmark fallbacks
  windmill: med("buildings/blue/building_windmill_blue.gltf", "landmark", {
    split: { building_windmill_top_fan_blue: "windmill_fan" },
  }),
  watermill: med("buildings/blue/building_watermill_blue.gltf", "landmark", { split: { building_watermill_wheel_blue: "watermill_wheel" } }),
  church: med("buildings/blue/building_church_blue.gltf", "landmark"),
  market: med("buildings/red/building_market_red.gltf", "landmark"),
  tower: med("buildings/blue/building_tower_A_blue.gltf", "landmark"),
  well: med("buildings/blue/building_well_blue.gltf", "prop", { footprint: 0 }),
  building_destroyed: med("buildings/neutral/building_destroyed.gltf", "rubble"),
  scaffolding: med("buildings/neutral/building_scaffolding.gltf", "construction"),
  flag_red: med("decoration/props/flag_red.gltf", "prop", { footprint: 0 }),
  flag_blue: med("decoration/props/flag_blue.gltf", "prop", { footprint: 0 }),
  crate_A_big: med("decoration/props/crate_A_big.gltf", "prop", { footprint: 0 }),
  crate_B_small: med("decoration/props/crate_B_small.gltf", "prop", { footprint: 0 }),
  barrel: med("decoration/props/barrel.gltf", "prop", { footprint: 0 }),
  tent: med("decoration/props/tent.gltf", "prop", { footprint: 0 }),
  resource_lumber: med("decoration/props/resource_lumber.gltf", "prop", { footprint: 0 }),
  resource_stone: med("decoration/props/resource_stone.gltf", "prop", { footprint: 0 }),
  wheelbarrow: med("decoration/props/wheelbarrow.gltf", "prop", { footprint: 0 }),
  pallet: med("decoration/props/pallet.gltf", "prop", { footprint: 0 }),
};

// ---------------------------------------------------------------------------

const r3 = (v) => v.map((n) => Math.round(n * 1000) / 1000);

function verifyLicense(pack) {
  const lic = fs.readFileSync(path.join(SRC, pack.root, "LICENSE.txt"), "utf8");
  if (!/CC0|Creative Commons Zero/i.test(lic)) throw new Error(`${pack.root}: LICENSE.txt is not CC0`);
}

/** world matrix of a node (column-major 4x4) */
function worldMatrix(node) {
  return node.getWorldMatrix();
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptSimplifier.ready;
  const io = new NodeIO().setLogger(new Logger(Logger.Verbosity.WARN)).registerExtensions(ALL_EXTENSIONS).registerDependencies({ "meshopt.encoder": MeshoptEncoder });
  fs.mkdirSync(OUT, { recursive: true });
  for (const d of fs.readdirSync(OUT, { withFileTypes: true }))
    if (d.isDirectory()) for (const f of fs.readdirSync(path.join(OUT, d.name))) if (f.endsWith(".glb")) fs.unlinkSync(path.join(OUT, d.name, f));

  const manifest = { version: 1, tile: 2, packs: {}, models: {} };
  for (const [name, p] of Object.entries(PACKS)) {
    verifyLicense(p);
    fs.mkdirSync(path.join(OUT, name), { recursive: true });
    const atlasSrc = path.join(SRC, p.root, p.gltf, p.atlas);
    fs.copyFileSync(atlasSrc, path.join(OUT, name, "atlas.png"));
    manifest.packs[name] = { title: p.title, atlas: `${URL_BASE}/${name}/atlas.png`, grid: p.grid, emissiveCells: p.emissiveCells, license: "CC0-1.0" };
  }

  let total = 0;
  const write = async (doc, pack, id, entry, lodRatio = 0) => {
    // strip textures: the pack atlas is shared at runtime
    for (const mat of doc.getRoot().listMaterials()) {
      mat.setBaseColorTexture(null);
      mat.setName(pack);
    }
    for (const tex of doc.getRoot().listTextures()) tex.dispose();
    const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
    const b = getBounds(scene);
    let lod = null;
    if (lodRatio > 0) {
      // distance LOD: same node structure, simplified meshes
      const ldoc = await io.readBinary(await io.writeBinary(doc));
      await ldoc.transform(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: lodRatio, error: 0.02, lockBorder: false }), dedup(), prune({ keepAttributes: true }), unpartition(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
      const lbytes = await io.writeBinary(ldoc);
      fs.writeFileSync(path.join(OUT, pack, `${id}_lod.glb`), lbytes);
      total += lbytes.byteLength;
      let ltris = 0;
      for (const m of ldoc.getRoot().listMeshes()) for (const pr of m.listPrimitives()) ltris += (pr.getIndices()?.getCount() ?? 0) / 3;
      lod = { url: `${URL_BASE}/${pack}/${id}_lod.glb`, tris: ltris, bytes: lbytes.byteLength };
    }
    await doc.transform(dedup(), prune({ keepAttributes: true }), weld(), unpartition(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
    const bytes = await io.writeBinary(doc);
    const file = path.join(OUT, pack, `${id}.glb`);
    fs.writeFileSync(file, bytes);
    total += bytes.byteLength;
    let tris = 0;
    for (const m of doc.getRoot().listMeshes()) for (const pr of m.listPrimitives()) tris += (pr.getIndices()?.getCount() ?? 0) / 3;
    manifest.models[id] = {
      url: `${URL_BASE}/${pack}/${id}.glb`,
      pack,
      ...entry,
      bounds: { min: r3(b.min), max: r3(b.max) },
      tris,
      bytes: bytes.byteLength,
      ...(lod ? { lod } : {}),
    };
  };

  for (const [id, def] of Object.entries(MODELS)) {
    const p = PACKS[def.pack];
    const src = path.join(SRC, p.root, p.gltf, def.src);
    if (!fs.existsSync(src)) throw new Error(`missing ${src}`);
    const entry = { category: def.category, footprint: def.footprint, scale: def.scale, offset: def.offset };
    const parts = {};
    if (def.split) {
      for (const [nodeName, partId] of Object.entries(def.split)) {
        const doc = await io.read(src);
        const nodes = doc.getRoot().listNodes();
        const part = nodes.find((n) => n.getName() === nodeName);
        if (!part) throw new Error(`${id}: node ${nodeName} not found`);
        const wm = worldMatrix(part);
        const pivot = [wm[12], wm[13], wm[14]];
        // re-root the part with its world rotation/scale but the pivot at the origin
        const scene = doc.getRoot().listScenes()[0];
        for (const c of part.listChildren()) part.removeChild(c);
        for (const n of nodes) if (n !== part) n.dispose();
        part.setMatrix([wm[0], wm[1], wm[2], 0, wm[4], wm[5], wm[6], 0, wm[8], wm[9], wm[10], 0, 0, 0, 0, 1]);
        scene.addChild(part);
        await write(doc, def.pack, partId, { category: "part", footprint: 0, scale: 1, offset: [0, 0, 0], partOf: id });
        parts[partId] = { pivot: r3(pivot) };
      }
    }
    const doc = await io.read(src);
    if (def.split) for (const n of doc.getRoot().listNodes()) if (def.split[n.getName()]) n.dispose();
    await write(doc, def.pack, id, { ...entry, ...(def.split ? { parts } : {}) }, def.lod ?? 0);
  }

  for (const name of Object.keys(PACKS)) total += fs.statSync(path.join(OUT, name, "atlas.png")).size;
  manifest.totalBytes = total;
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify(manifest, null, 1) + "\n");

  const lic = [
    "# Bimpee City 3D assets",
    "",
    "All models and atlas textures in this folder are derived from the following packs by",
    "**Kay Lousberg** ([KayKit](https://kaylousberg.com), [itch.io](https://kaylousberg.itch.io)),",
    "released under **Creative Commons Zero (CC0 1.0 Universal)**: free for personal and commercial use, no attribution required.",
    "We credit them gladly anyway.",
    "",
    ...Object.values(PACKS).map((p) => `- ${p.title} (CC0 1.0)`),
    "",
    "Processing: selected models were converted to .glb with glTF-Transform (dedup, prune, weld,",
    "quantization, EXT_meshopt_compression). Textures were stripped from each model; every pack's",
    "single atlas is shipped once as `<pack>/atlas.png` and applied by the renderer.",
    "Rotors and wheels were split into separate `*_fan` / `*_wheel` files so they can animate.",
    "",
    "Built by `scripts/assets/build-city-assets.mjs`.",
    "",
  ].join("\n");
  fs.writeFileSync(path.join(OUT, "LICENSES.md"), lic);
  console.log(`${Object.keys(manifest.models).length} models, ${(total / 1024).toFixed(0)} KiB total -> ${path.relative(root, OUT)}`);
}

await main();
