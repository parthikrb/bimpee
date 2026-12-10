/** Dev-only lineup of every city model (for art direction). */
import * as THREE from "three";
import { createRenderer, AssetLoader } from "@bimpee/engine3d";
import { loadManifest, assetUrl } from "../manifest";
import { createPackMaterial, createWorldUniforms } from "../materials";

if (!import.meta.env.DEV) throw new Error("dev only");
const parent = document.getElementById("v")!;
const h = createRenderer({ parent, dprCap: 1 });
const scene = new THREE.Scene();
scene.background = new THREE.Color("#9fc7e8");
const cam = new THREE.PerspectiveCamera(35, 1, 0.1, 500);
h.onResize((w, hh) => { cam.aspect = w / hh; cam.updateProjectionMatrix(); });
scene.add(new THREE.HemisphereLight(0xffffff, 0x556677, 1.4));
const sun = new THREE.DirectionalLight(0xffffff, 2.2); sun.position.set(5, 10, 7); scene.add(sun);
const params = new URLSearchParams(location.search);
const filter = params.get("f") ?? "";
const view = params.get("view") ?? "front";
const man = await loadManifest();
const world = createWorldUniforms();
const mats: Record<string, THREE.Material> = {};
for (const [k, p] of Object.entries(man.packs)) {
  const t = await new THREE.TextureLoader().loadAsync(assetUrl(p.atlas));
  t.colorSpace = THREE.SRGBColorSpace; t.flipY = false;
  mats[k] = params.get("plain") ? new THREE.MeshStandardMaterial({ map: t }) : createPackMaterial(t, world, {});
}
const loader = new AssetLoader();
const ids = Object.keys(man.models).filter((id) => id.includes(filter));
const cols = Number(params.get("cols")) || Math.ceil(Math.sqrt(ids.length));
let i = 0;
for (const id of ids) {
  const t = await loader.load(assetUrl(man.models[id]!.url));
  const g = t.scene.clone(true);
  g.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).material = mats[man.models[id]!.pack]!; });
  const x = (i % cols) * 3.4, z = Math.floor(i / cols) * 5;
  g.position.set(x, 0, z);
  scene.add(g);
  const c = document.createElement("canvas"); c.width = 256; c.height = 48;
  const cx = c.getContext("2d")!; cx.fillStyle = "#000"; cx.font = "bold 26px sans-serif"; cx.fillText(id, 4, 34);
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false }));
  sp.scale.set(2.4, 0.45, 1); sp.position.set(x, -0.4, z + 1.3); scene.add(sp);
  i++;
}
const W = cols * 3.4, D = Math.ceil(ids.length / cols) * 5;
if (view === "top") { cam.position.set(W / 2, Math.max(W, D) * 1.6, D / 2 + 0.01); cam.lookAt(W / 2, 0, D / 2); }
else { cam.position.set(W / 2, Math.max(W, D) * 0.55, D + Math.max(W, D) * 0.9); cam.lookAt(W / 2, 0, D / 2); }
h.renderer.render(scene, cam);
(window as unknown as { __done: boolean }).__done = true;
