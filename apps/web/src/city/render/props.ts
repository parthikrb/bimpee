import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CityAssets } from "./pools";
import { proceduralTemplate } from "./pools";
import { radialTexture } from "./materials";

/**
 * Procedural models that complete the KayKit set: smokestacks, pipes,
 * service signage, beacons, flagpole, park pad + fountain, light-pool
 * decals, headlight beams and debris chunks. All registered as instanceable
 * templates in CityAssets.
 */

function signTexture(draw: (c: CanvasRenderingContext2D, s: number) => void, bg: string): THREE.Texture {
  const s = 128;
  const canvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
  if (!canvas) return new THREE.Texture();
  canvas.width = s;
  canvas.height = s;
  const c = canvas.getContext("2d")!;
  c.fillStyle = bg;
  c.beginPath();
  c.roundRect(4, 4, s - 8, s - 8, 18);
  c.fill();
  c.lineWidth = 6;
  c.strokeStyle = "rgba(255,255,255,0.9)";
  c.stroke();
  draw(c, s);
  const t = new THREE.CanvasTexture(canvas);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

const flame = (c: CanvasRenderingContext2D, s: number) => {
  c.fillStyle = "#ffd23f";
  c.beginPath();
  c.moveTo(s * 0.5, s * 0.16);
  c.bezierCurveTo(s * 0.78, s * 0.42, s * 0.8, s * 0.6, s * 0.68, s * 0.76);
  c.bezierCurveTo(s * 0.6, s * 0.86, s * 0.4, s * 0.86, s * 0.32, s * 0.76);
  c.bezierCurveTo(s * 0.22, s * 0.62, s * 0.28, s * 0.46, s * 0.4, s * 0.36);
  c.bezierCurveTo(s * 0.42, s * 0.48, s * 0.46, s * 0.52, s * 0.5, s * 0.54);
  c.bezierCurveTo(s * 0.5, s * 0.4, s * 0.46, s * 0.3, s * 0.5, s * 0.16);
  c.fill();
};
const star = (c: CanvasRenderingContext2D, s: number) => {
  c.fillStyle = "#ffd447";
  c.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? s * 0.16 : s * 0.36;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    c.lineTo(s / 2 + Math.cos(a) * r, s / 2 + Math.sin(a) * r);
  }
  c.closePath();
  c.fill();
};
const cross = (c: CanvasRenderingContext2D, s: number) => {
  c.fillStyle = "#e5262a";
  c.fillRect(s * 0.4, s * 0.18, s * 0.2, s * 0.64);
  c.fillRect(s * 0.18, s * 0.4, s * 0.64, s * 0.2);
};
const abc = (c: CanvasRenderingContext2D, s: number) => {
  c.fillStyle = "#ffffff";
  c.font = `bold ${Math.round(s * 0.34)}px sans-serif`;
  c.textAlign = "center";
  c.textBaseline = "middle";
  c.fillText("ABC", s / 2, s * 0.53);
};

export function registerProps(assets: CityAssets) {
  const owned: { dispose(): void }[] = [];
  const std = (o: THREE.MeshStandardMaterialParameters) => {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.7, ...o });
    owned.push(m);
    return m;
  };
  const geo = <T extends THREE.BufferGeometry>(g: T) => {
    owned.push(g);
    return g;
  };
  const at = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(1, 1, 1));

  // smokestack: tapered concrete with red/white bands
  const white = std({ color: 0xe9e6df });
  const red = std({ color: 0xc23b2e });
  const darkTop = std({ color: 0x3a3634, roughness: 0.9 });
  const parts: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix?: THREE.Matrix4 }[] = [];
  const H = 4;
  const bands = 6;
  for (let i = 0; i < bands; i++) {
    const y0 = (i / bands) * H;
    const y1 = ((i + 1) / bands) * H;
    const r0 = 0.32 - (y0 / H) * 0.1;
    const r1 = 0.32 - (y1 / H) * 0.1;
    parts.push({ geometry: geo(new THREE.CylinderGeometry(r1, r0, y1 - y0, 14, 1)), material: i >= bands - 2 ? (i % 2 ? red : white) : white, matrix: at(0, (y0 + y1) / 2, 0) });
  }
  parts.push({ geometry: geo(new THREE.CylinderGeometry(0.24, 0.24, 0.12, 14)), material: darkTop, matrix: at(0, H + 0.05, 0) });
  parts.push({ geometry: geo(new THREE.CylinderGeometry(0.42, 0.46, 0.25, 14)), material: white, matrix: at(0, 0.12, 0) });
  assets.addTemplate("smokestack", proceduralTemplate("smokestack", parts));

  // pipe loop (water pump)
  const steel = std({ color: 0x8fa6b8, metalness: 0.5, roughness: 0.35 });
  const blueSteel = std({ color: 0x3f7fb5, metalness: 0.3, roughness: 0.4 });
  const pipeCurve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, 0, 0.25), new THREE.Vector3(0, 0.35, 0.25), new THREE.Vector3(0, 0.55, 0.0), new THREE.Vector3(0, 0.45, -0.35)]);
  assets.addTemplate(
    "pipe",
    proceduralTemplate("pipe", [
      { geometry: geo(new THREE.TubeGeometry(pipeCurve, 16, 0.07, 8)), material: blueSteel },
      { geometry: geo(new THREE.CylinderGeometry(0.1, 0.1, 0.06, 10)), material: steel, matrix: at(0, 0.03, 0.25) },
      { geometry: geo(new THREE.TorusGeometry(0.09, 0.025, 6, 12)), material: steel, matrix: at(0, 0.3, 0.25, Math.PI / 2) },
    ]),
  );

  // service signs: textured plaque on a dark frame
  const signs: [string, (c: CanvasRenderingContext2D, s: number) => void, string][] = [
    ["sign_fire", flame, "#c0281c"],
    ["sign_police", star, "#1f4f9e"],
    ["sign_clinic", cross, "#ffffff"],
    ["sign_school", abc, "#2c8a4a"],
  ];
  const frame = std({ color: 0x2b2b30 });
  const plaque = geo(new THREE.PlaneGeometry(0.46, 0.46));
  const frameGeo = geo(new THREE.BoxGeometry(0.52, 0.52, 0.04));
  for (const [id, draw, bg] of signs) {
    const tex = signTexture(draw, bg);
    owned.push(tex);
    const face = std({ map: tex, emissive: 0xffffff, emissiveMap: tex, emissiveIntensity: 0.35, roughness: 0.5 });
    const isRoof = id === "sign_clinic";
    const parts2: { geometry: THREE.BufferGeometry; material: THREE.Material; matrix?: THREE.Matrix4 }[] = [
      { geometry: frameGeo, material: frame, matrix: at(0, 0, -0.025) },
      { geometry: plaque, material: face, matrix: at(0, 0, 0.0) },
    ];
    if (isRoof) {
      // double-sided rooftop billboard on two legs
      parts2.push({ geometry: plaque, material: face, matrix: at(0, 0, -0.051, 0, Math.PI) });
      const leg = geo(new THREE.CylinderGeometry(0.02, 0.02, 0.4, 6));
      parts2.push({ geometry: leg, material: frame, matrix: at(-0.18, -0.4, -0.02) }, { geometry: leg, material: frame, matrix: at(0.18, -0.4, -0.02) });
    }
    assets.addTemplate(id, proceduralTemplate(id, parts2));
  }

  // beacons (emissive, they blink via material emissiveIntensity)
  const beaconBase = geo(new THREE.CylinderGeometry(0.06, 0.07, 0.05, 10));
  const beaconDome = geo(new THREE.SphereGeometry(0.06, 12, 8, 0, Math.PI * 2, 0, Math.PI / 2));
  const beaconRed = std({ color: 0xff3020, emissive: 0xff2010, emissiveIntensity: 2 });
  const beaconBlue = std({ color: 0x3060ff, emissive: 0x2050ff, emissiveIntensity: 2 });
  assets.addTemplate("beacon_red", proceduralTemplate("beacon_red", [{ geometry: beaconBase, material: frame }, { geometry: beaconDome, material: beaconRed, matrix: at(0, 0.025, 0) }]));
  assets.addTemplate("beacon_blue", proceduralTemplate("beacon_blue", [{ geometry: beaconBase, material: frame }, { geometry: beaconDome, material: beaconBlue, matrix: at(0, 0.025, 0) }]));

  // flagpole with a waving-ready flag
  const pole = geo(new THREE.CylinderGeometry(0.015, 0.02, 1.3, 6));
  const flagGeo = geo(new THREE.PlaneGeometry(0.34, 0.22, 4, 1));
  const flagMat = std({ color: 0x2f6fd6, side: THREE.DoubleSide, roughness: 0.8 });
  assets.addTemplate(
    "flagpole",
    proceduralTemplate("flagpole", [
      { geometry: pole, material: steel, matrix: at(0, 0.65, 0) },
      { geometry: flagGeo, material: flagMat, matrix: at(0.17, 1.15, 0) },
    ]),
  );

  // park pad: grass slab with a path cross, fountain in the middle
  const grass = std({ color: 0x6fbf5a, roughness: 0.95 });
  const path = std({ color: 0xd9c9a3, roughness: 0.95 });
  const stone = std({ color: 0xbfc3c7, roughness: 0.6 });
  const waterM = std({ color: 0x5fc7ff, emissive: 0x0d4a6a, emissiveIntensity: 0.4, roughness: 0.1, metalness: 0.1 });
  assets.addTemplate(
    "grass_pad",
    proceduralTemplate("grass_pad", [
      { geometry: geo(new THREE.BoxGeometry(1.96, 0.06, 1.96)), material: grass, matrix: at(0, 0.03, 0) },
      { geometry: geo(new THREE.BoxGeometry(1.96, 0.065, 0.34)), material: path, matrix: at(0, 0.033, 0) },
      { geometry: geo(new THREE.BoxGeometry(0.34, 0.066, 1.96)), material: path, matrix: at(0, 0.034, 0) },
    ]),
  );
  assets.addTemplate(
    "fountain",
    proceduralTemplate("fountain", [
      { geometry: geo(new THREE.CylinderGeometry(0.36, 0.4, 0.14, 20)), material: stone, matrix: at(0, 0.07, 0) },
      { geometry: geo(new THREE.CylinderGeometry(0.3, 0.3, 0.02, 20)), material: waterM, matrix: at(0, 0.13, 0) },
      { geometry: geo(new THREE.CylinderGeometry(0.05, 0.07, 0.36, 10)), material: stone, matrix: at(0, 0.28, 0) },
      { geometry: geo(new THREE.CylinderGeometry(0.14, 0.08, 0.06, 14)), material: stone, matrix: at(0, 0.46, 0) },
      { geometry: geo(new THREE.SphereGeometry(0.06, 10, 8)), material: waterM, matrix: at(0, 0.52, 0) },
    ]),
  );

  // bridge pillar
  const concrete = std({ color: 0xb8b3aa, roughness: 0.85 });
  assets.addTemplate(
    "bridge_pillar",
    proceduralTemplate("bridge_pillar", [
      { geometry: geo(new THREE.BoxGeometry(0.28, 1, 0.28)), material: concrete, matrix: at(0, -0.5, 0) },
      { geometry: geo(new THREE.BoxGeometry(1.7, 0.12, 0.4)), material: concrete, matrix: at(0, -0.06, 0) },
    ]),
  );
  // bridge deck underside + railings, along z like road_straight
  const rail = std({ color: 0xdedad2, roughness: 0.6 });
  assets.addTemplate(
    "bridge_deck",
    proceduralTemplate("bridge_deck", [
      { geometry: geo(new THREE.BoxGeometry(2.0, 0.22, 2.0)), material: concrete, matrix: at(0, -0.11, 0) },
      { geometry: geo(new THREE.BoxGeometry(0.06, 0.16, 2.0)), material: rail, matrix: at(0.97, 0.18, 0) },
      { geometry: geo(new THREE.BoxGeometry(0.06, 0.16, 2.0)), material: rail, matrix: at(-0.97, 0.18, 0) },
    ]),
  );

  // light pool decal (additive) for streetlights at night
  const poolTex = radialTexture(64, 0, 1.6);
  owned.push(poolTex);
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffc070, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  owned.push(poolMat);
  const poolGeo = geo(new THREE.PlaneGeometry(1.9, 1.9).rotateX(-Math.PI / 2));
  assets.addTemplate("light_pool", proceduralTemplate("light_pool", [{ geometry: poolGeo, material: poolMat }]));
  // headlight beam decal: a cone in front of a car (+z)
  const beamTex = radialTexture(64, 0, 1.3);
  owned.push(beamTex);
  const beamMat = new THREE.MeshBasicMaterial({ map: beamTex, color: 0xfff0c8, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  owned.push(beamMat);
  const beamGeo = geo(new THREE.PlaneGeometry(0.7, 1.4).rotateX(-Math.PI / 2).translate(0, 0.02, 1.05));
  assets.addTemplate("headlight_beam", proceduralTemplate("headlight_beam", [{ geometry: beamGeo, material: beamMat }]));
  // glowing lamp head (bloom)
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffe0a0 });
  owned.push(lampMat);
  assets.addTemplate("lamp_glow", proceduralTemplate("lamp_glow", [{ geometry: geo(new THREE.SphereGeometry(0.05, 8, 6)), material: lampMat }]));

  // debris chunk: unit box with bevel-ish look (rounded via low-res)
  const chunkMat = std({ color: 0xffffff, roughness: 0.85 });
  const chunkGeo = geo(mergeGeometries([new THREE.BoxGeometry(1, 1, 1)])!);
  assets.addTemplate("chunk", proceduralTemplate("chunk", [{ geometry: chunkGeo, material: chunkMat }]));

  assets.addTemplate("__owned_props", proceduralTemplate("__owned_props", []), owned);
  return { poolMat, beamMat, lampMat, beaconRed, beaconBlue, flagMat };
}
