import * as THREE from "three";
import { collectResources, type AssetLoader } from "@bimpee/engine3d";
import type { Landmark } from "@bimpee/shared/city";
import { TILE } from "./coords";

/**
 * Signature landmarks: a generated .glb when the shell sends one
 * (normalised to the footprint, grounded, shadows on), otherwise a
 * hand-built procedural model per fallback shape, animated where fitting.
 * Models are built for a 1-tile footprint (2 x 2 world units, origin at the
 * footprint centre on the ground) and scaled by the footprint.
 */
export interface LandmarkModel {
  group: THREE.Group;
  animate(t: number, night: number): void;
  dispose(): void;
}

interface Mats {
  stone: THREE.MeshStandardMaterial;
  stoneDark: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  gold: THREE.MeshStandardMaterial;
  glass: THREE.MeshStandardMaterial;
  glow: THREE.MeshStandardMaterial;
  red: THREE.MeshStandardMaterial;
  white: THREE.MeshStandardMaterial;
  metal: THREE.MeshStandardMaterial;
  grass: THREE.MeshStandardMaterial;
}

function makeMats(accent: THREE.Color): Mats {
  return {
    stone: new THREE.MeshStandardMaterial({ color: 0xe9e2d4, roughness: 0.8 }),
    stoneDark: new THREE.MeshStandardMaterial({ color: 0xb9ae9a, roughness: 0.85 }),
    accent: new THREE.MeshStandardMaterial({ color: accent, roughness: 0.55 }),
    gold: new THREE.MeshStandardMaterial({ color: 0xffc94a, metalness: 0.85, roughness: 0.28, emissive: 0x3a2400, emissiveIntensity: 0.4 }),
    glass: new THREE.MeshStandardMaterial({ color: 0x9fd8ff, metalness: 0.2, roughness: 0.08, emissive: 0x1a4a6a, emissiveIntensity: 0.5 }),
    glow: new THREE.MeshStandardMaterial({ color: 0xfff1c0, emissive: 0xffd27a, emissiveIntensity: 3 }),
    red: new THREE.MeshStandardMaterial({ color: 0xd83a2e, roughness: 0.6 }),
    white: new THREE.MeshStandardMaterial({ color: 0xf6f4ef, roughness: 0.6 }),
    metal: new THREE.MeshStandardMaterial({ color: 0x9aa7b4, metalness: 0.7, roughness: 0.35 }),
    grass: new THREE.MeshStandardMaterial({ color: 0x77c160, roughness: 0.95 }),
  };
}

const mesh = (g: THREE.BufferGeometry, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(g, m);
  o.position.set(x, y, z);
  o.castShadow = true;
  o.receiveShadow = true;
  return o;
};

/** stepped plinth common to most monuments */
function plinth(g: THREE.Group, m: Mats, steps = 3, w = 1.9) {
  for (let i = 0; i < steps; i++) {
    const s = w - i * 0.22;
    g.add(mesh(new THREE.BoxGeometry(s, 0.1, s), i % 2 ? m.stoneDark : m.stone, 0, 0.05 + i * 0.1, 0));
  }
  return steps * 0.1;
}

type Builder = (m: Mats) => { group: THREE.Group; animate: (t: number, night: number) => void };

const BUILDERS: Record<Landmark["fallback"], Builder> = {
  tower(m) {
    // lighthouse: striped tapered tower, gallery, glowing lantern with a sweeping beam
    const g = new THREE.Group();
    const base = plinth(g, m, 2, 1.6);
    const H = 3.2;
    const bands = 6;
    for (let i = 0; i < bands; i++) {
      const y0 = (i / bands) * H;
      const y1 = ((i + 1) / bands) * H;
      g.add(mesh(new THREE.CylinderGeometry(0.42 - (y1 / H) * 0.14, 0.42 - (y0 / H) * 0.14, y1 - y0, 20), i % 2 ? m.red : m.white, 0, base + (y0 + y1) / 2, 0));
    }
    const top = base + H;
    g.add(mesh(new THREE.CylinderGeometry(0.42, 0.38, 0.08, 20), m.stoneDark, 0, top + 0.04, 0));
    g.add(mesh(new THREE.TorusGeometry(0.4, 0.015, 6, 24), m.metal, 0, top + 0.2, 0).rotateX(Math.PI / 2));
    const lantern = mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.36, 12), m.glow, 0, top + 0.26, 0);
    g.add(lantern);
    g.add(mesh(new THREE.ConeGeometry(0.28, 0.32, 12), m.red, 0, top + 0.6, 0));
    g.add(mesh(new THREE.SphereGeometry(0.05, 8, 6), m.gold, 0, top + 0.8, 0));
    const beamMat = new THREE.MeshBasicMaterial({ color: 0xfff2c4, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(new THREE.ConeGeometry(0.9, 9, 16, 1, true).rotateZ(Math.PI / 2).translate(4.5, 0, 0), beamMat);
    beam.position.set(0, top + 0.26, 0);
    g.add(beam);
    return {
      group: g,
      animate(t, night) {
        beam.rotation.y = t * 0.9;
        beamMat.opacity = night * 0.07;
        beam.visible = night > 0.2;
        (lantern.material as THREE.MeshStandardMaterial).emissiveIntensity = 1.5 + night * 3;
      },
    };
  },
  monument(m) {
    // obelisk with a gilded pyramidion and four lamps
    const g = new THREE.Group();
    const base = plinth(g, m, 3);
    g.add(mesh(new THREE.BoxGeometry(0.7, 0.35, 0.7), m.stoneDark, 0, base + 0.175, 0));
    const H = 3.4;
    const ob = new THREE.CylinderGeometry(0.16, 0.26, H, 4, 1);
    ob.rotateY(Math.PI / 4);
    g.add(mesh(ob, m.stone, 0, base + 0.35 + H / 2, 0));
    const tip = new THREE.ConeGeometry(0.16 * Math.SQRT2 * 0.82, 0.35, 4);
    tip.rotateY(Math.PI / 4);
    g.add(mesh(tip, m.gold, 0, base + 0.35 + H + 0.17, 0));
    const lamps: THREE.Mesh[] = [];
    for (const [x, z] of [[-0.75, -0.75], [0.75, -0.75], [-0.75, 0.75], [0.75, 0.75]] as const) {
      g.add(mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.6, 6), m.metal, x, base + 0.3, z));
      const l = mesh(new THREE.SphereGeometry(0.07, 10, 8), m.glow, x, base + 0.64, z);
      lamps.push(l);
      g.add(l);
    }
    return { group: g, animate: (_t, night) => void (m.glow.emissiveIntensity = 1 + night * 3) };
  },
  dome(m) {
    // capitol: drum with columns, ribbed dome, lantern
    const g = new THREE.Group();
    const base = plinth(g, m, 3);
    g.add(mesh(new THREE.CylinderGeometry(0.78, 0.82, 0.5, 32), m.stone, 0, base + 0.25, 0));
    const ring = base + 0.5;
    for (let i = 0; i < 16; i++) {
      const a = (i / 16) * Math.PI * 2;
      g.add(mesh(new THREE.CylinderGeometry(0.04, 0.045, 0.7, 8), m.white, Math.cos(a) * 0.7, ring + 0.35, Math.sin(a) * 0.7));
    }
    g.add(mesh(new THREE.CylinderGeometry(0.62, 0.62, 0.72, 32), m.stoneDark, 0, ring + 0.36, 0));
    g.add(mesh(new THREE.CylinderGeometry(0.76, 0.76, 0.1, 32), m.stone, 0, ring + 0.75, 0));
    const dome = mesh(new THREE.SphereGeometry(0.66, 32, 16, 0, Math.PI * 2, 0, Math.PI / 2), m.accent, 0, ring + 0.8, 0);
    g.add(dome);
    for (let i = 0; i < 12; i++) {
      const rib = mesh(new THREE.TorusGeometry(0.665, 0.012, 4, 24, Math.PI / 2), m.gold, 0, ring + 0.8, 0);
      rib.rotation.set(0, (i / 12) * Math.PI * 2, Math.PI / 2);
      g.add(rib);
    }
    g.add(mesh(new THREE.CylinderGeometry(0.1, 0.12, 0.3, 12), m.white, 0, ring + 1.55, 0));
    const lamp = mesh(new THREE.SphereGeometry(0.08, 12, 8), m.glow, 0, ring + 1.75, 0);
    g.add(lamp);
    g.add(mesh(new THREE.ConeGeometry(0.05, 0.25, 8), m.gold, 0, ring + 1.92, 0));
    return { group: g, animate: (_t, night) => void (m.glow.emissiveIntensity = 0.8 + night * 3.5) };
  },
  spire(m) {
    // twisted glass skyscraper spire with a beacon
    const g = new THREE.Group();
    const base = plinth(g, m, 2, 1.8);
    const floors = 18;
    const H = 4.6;
    for (let i = 0; i < floors; i++) {
      const t = i / floors;
      const w = 1.0 * (1 - t * 0.7);
      const f = mesh(new THREE.BoxGeometry(w, (H / floors) * 0.82, w), i % 3 === 2 ? m.metal : m.glass, 0, base + (i + 0.5) * (H / floors), 0);
      f.rotation.y = t * 1.6;
      g.add(f);
    }
    const needle = mesh(new THREE.CylinderGeometry(0.01, 0.05, 1.2, 6), m.metal, 0, base + H + 0.6, 0);
    g.add(needle);
    const beacon = mesh(new THREE.SphereGeometry(0.07, 10, 8), new THREE.MeshStandardMaterial({ color: 0xff3030, emissive: 0xff2020, emissiveIntensity: 3 }), 0, base + H + 1.22, 0);
    g.add(beacon);
    return {
      group: g,
      animate(t, night) {
        (beacon.material as THREE.MeshStandardMaterial).emissiveIntensity = (Math.sin(t * 3) > 0 ? 3 : 0.3) * (0.4 + night);
        m.glass.emissiveIntensity = 0.3 + night * 1.4;
      },
    };
  },
  arch(m) {
    // triumphal arch with relief band and quadriga-style gilded crest
    const g = new THREE.Group();
    const base = plinth(g, m, 2, 1.95);
    for (const x of [-0.62, 0.62]) {
      g.add(mesh(new THREE.BoxGeometry(0.5, 1.5, 0.7), m.stone, x, base + 0.75, 0));
      g.add(mesh(new THREE.BoxGeometry(0.56, 0.1, 0.76), m.stoneDark, x, base + 0.05, 0));
      for (const z of [-0.36, 0.36]) g.add(mesh(new THREE.CylinderGeometry(0.05, 0.05, 1.3, 10), m.white, x + (x < 0 ? -0.2 : 0.2), base + 0.75, z));
    }
    const arc = new THREE.TorusGeometry(0.38, 0.12, 8, 24, Math.PI);
    const a1 = mesh(arc, m.stone, 0, base + 1.12, 0.2);
    const a2 = mesh(arc, m.stone, 0, base + 1.12, -0.2);
    g.add(a1, a2);
    g.add(mesh(new THREE.BoxGeometry(1.78, 0.5, 0.74), m.stone, 0, base + 1.75, 0));
    g.add(mesh(new THREE.BoxGeometry(1.84, 0.08, 0.8), m.accent, 0, base + 1.62, 0));
    g.add(mesh(new THREE.BoxGeometry(1.9, 0.1, 0.82), m.stoneDark, 0, base + 2.03, 0));
    g.add(mesh(new THREE.BoxGeometry(0.7, 0.18, 0.34), m.gold, 0, base + 2.17, 0));
    g.add(mesh(new THREE.SphereGeometry(0.14, 12, 8), m.gold, 0, base + 2.36, 0));
    return { group: g, animate() {} };
  },
  statue(m) {
    // stylised hero statue on a column plinth, gilded, slowly turning torch flame
    const g = new THREE.Group();
    const base = plinth(g, m, 3);
    g.add(mesh(new THREE.CylinderGeometry(0.32, 0.38, 1.1, 8), m.stoneDark, 0, base + 0.55, 0));
    const top = base + 1.1;
    const fig = new THREE.Group();
    fig.position.y = top;
    fig.add(mesh(new THREE.CapsuleGeometry(0.16, 0.5, 4, 10), m.gold, 0, 0.45, 0));
    fig.add(mesh(new THREE.SphereGeometry(0.12, 12, 10), m.gold, 0, 0.92, 0));
    const arm = mesh(new THREE.CapsuleGeometry(0.05, 0.42, 4, 8), m.gold, 0.18, 0.95, 0);
    arm.rotation.z = -0.35;
    fig.add(arm);
    fig.add(mesh(new THREE.CapsuleGeometry(0.05, 0.36, 4, 8), m.gold, -0.2, 0.55, 0.05).rotateZ(0.25));
    fig.add(mesh(new THREE.ConeGeometry(0.26, 0.6, 12, 1, true), m.gold, 0, 0.18, 0));
    const flame = mesh(new THREE.ConeGeometry(0.07, 0.2, 8), m.glow, 0.28, 1.3, 0);
    fig.add(flame);
    g.add(fig);
    return {
      group: g,
      animate(t, night) {
        flame.scale.set(1 + Math.sin(t * 13) * 0.15, 1 + Math.sin(t * 9) * 0.25, 1);
        m.glow.emissiveIntensity = 2 + night * 3;
      },
    };
  },
  observatory(m) {
    // drum building with a slit dome that slowly rotates, telescope peeking out
    const g = new THREE.Group();
    const base = plinth(g, m, 2, 1.9);
    g.add(mesh(new THREE.CylinderGeometry(0.75, 0.8, 0.9, 28), m.white, 0, base + 0.45, 0));
    g.add(mesh(new THREE.BoxGeometry(0.34, 0.5, 0.2), m.accent, 0, base + 0.25, 0.78));
    const domeG = new THREE.Group();
    domeG.position.y = base + 0.9;
    const dome = mesh(new THREE.SphereGeometry(0.74, 28, 14, 0.25, Math.PI * 2 - 0.5, 0, Math.PI / 2), m.metal, 0, 0, 0);
    domeG.add(dome);
    const scope = mesh(new THREE.CylinderGeometry(0.09, 0.12, 1.1, 12), m.stoneDark, 0, 0.45, 0.3);
    scope.rotation.x = 0.9;
    domeG.add(scope);
    g.add(domeG);
    const ring = mesh(new THREE.TorusGeometry(0.78, 0.03, 6, 32), m.gold, 0, base + 0.9, 0);
    ring.rotation.x = Math.PI / 2;
    g.add(ring);
    return { group: g, animate: (t) => void (domeG.rotation.y = Math.sin(t * 0.15) * 1.6) };
  },
  ferris_wheel(m) {
    const g = new THREE.Group();
    g.add(mesh(new THREE.BoxGeometry(1.9, 0.08, 1.2), m.stone, 0, 0.04, 0));
    const R = 1.5;
    const hub = new THREE.Group();
    hub.position.y = R + 0.35;
    const wheel = new THREE.Group();
    hub.add(wheel);
    for (const z of [-0.18, 0.18]) {
      wheel.add(mesh(new THREE.TorusGeometry(R, 0.03, 6, 48), m.accent, 0, 0, z));
      for (let i = 0; i < 12; i++) {
        const sp = mesh(new THREE.CylinderGeometry(0.012, 0.012, R, 4), m.white, 0, 0, z);
        sp.rotation.z = (i / 12) * Math.PI * 2;
        sp.position.set(Math.sin(-sp.rotation.z) * R * 0.5, Math.cos(sp.rotation.z) * R * 0.5, z);
        wheel.add(sp);
      }
    }
    const bulbs: THREE.Mesh[] = [];
    const cabins: THREE.Group[] = [];
    const cabMats = [m.red, m.accent, m.gold, m.white];
    for (let i = 0; i < 12; i++) {
      const a = (i / 12) * Math.PI * 2;
      const cab = new THREE.Group();
      cab.position.set(Math.cos(a) * R, Math.sin(a) * R, 0);
      cab.add(mesh(new THREE.BoxGeometry(0.2, 0.18, 0.22), cabMats[i % 4]!, 0, -0.14, 0));
      cab.add(mesh(new THREE.BoxGeometry(0.22, 0.03, 0.24), m.white, 0, -0.04, 0));
      wheel.add(cab);
      cabins.push(cab);
      const b = mesh(new THREE.SphereGeometry(0.035, 6, 4), m.glow, Math.cos(a + 0.26) * R, Math.sin(a + 0.26) * R, 0.2);
      wheel.add(b);
      bulbs.push(b);
    }
    hub.add(mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.5, 12), m.metal, 0, 0, 0).rotateX(Math.PI / 2));
    g.add(hub);
    for (const z of [-0.3, 0.3])
      for (const s of [-1, 1]) {
        const leg = mesh(new THREE.CylinderGeometry(0.035, 0.05, R + 0.5, 6), m.metal, s * 0.42, (R + 0.35) / 2, z);
        leg.rotation.z = s * 0.28;
        g.add(leg);
      }
    return {
      group: g,
      animate(t, night) {
        wheel.rotation.z = t * 0.18;
        for (const c of cabins) c.rotation.z = -wheel.rotation.z;
        m.glow.emissiveIntensity = 0.6 + night * 4;
      },
    };
  },
};

/** Procedural fallback model for a landmark (1-tile frame, scale by footprint). */
export function buildFallback(lm: Landmark, accent: THREE.Color): LandmarkModel {
  const mats = makeMats(accent);
  const b = (BUILDERS[lm.fallback] ?? BUILDERS.monument)(mats);
  const g = new THREE.Group();
  g.add(b.group);
  g.scale.setScalar(lm.footprint);
  g.name = `landmark:${lm.id}`;
  return {
    group: g,
    animate: b.animate,
    dispose() {
      for (const r of collectResources(g)) r.dispose();
      for (const mm of Object.values(mats)) mm.dispose();
      g.removeFromParent();
    },
  };
}

/** Load a generated landmark .glb, normalised to the footprint and grounded. */
export async function loadLandmarkModel(loader: AssetLoader, url: string, lm: Landmark): Promise<LandmarkModel> {
  const t = await loader.load(url);
  const inner = t.scene.clone(true);
  const box = new THREE.Box3().setFromObject(inner);
  const size = box.getSize(new THREE.Vector3());
  const fw = lm.footprint * TILE * 0.92;
  const s = Math.min(fw / Math.max(size.x, size.z, 1e-3), (lm.footprint * TILE * 2.6) / Math.max(size.y, 1e-3));
  inner.scale.setScalar(s);
  const c = box.getCenter(new THREE.Vector3());
  inner.position.set(-c.x * s, -box.min.y * s, -c.z * s);
  inner.traverse((o) => {
    const m = o as THREE.Mesh;
    if (m.isMesh) {
      m.castShadow = true;
      m.receiveShadow = true;
    }
  });
  const g = new THREE.Group();
  g.add(inner);
  g.name = `landmark:${lm.id}:glb`;
  return {
    group: g,
    animate() {},
    // geometry/materials belong to the loader cache (freed with it)
    dispose: () => g.removeFromParent(),
  };
}
