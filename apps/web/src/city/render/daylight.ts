import * as THREE from "three";
import { clamp01, smoothstep } from "@bimpee/engine3d";

/** Everything the lighting needs for one hour of the day (pure). */
export interface Daylight {
  /** direction TO the light that casts shadows (sun by day, moon by night) */
  lightDir: THREE.Vector3;
  sunDir: THREE.Vector3;
  moonDir: THREE.Vector3;
  lightColor: THREE.Color;
  lightIntensity: number;
  hemiSky: THREE.Color;
  hemiGround: THREE.Color;
  hemiIntensity: number;
  zenith: THREE.Color;
  horizon: THREE.Color;
  /** 0 day .. 1 deep night */
  night: number;
  /** 0..1 strength of the golden-hour look */
  golden: number;
  /** sun elevation (radians) */
  elevation: number;
  fogColor: THREE.Color;
  /** environment-map intensity */
  envIntensity: number;
}

export function makeDaylight(): Daylight {
  return {
    lightDir: new THREE.Vector3(),
    sunDir: new THREE.Vector3(),
    moonDir: new THREE.Vector3(),
    lightColor: new THREE.Color(),
    lightIntensity: 1,
    hemiSky: new THREE.Color(),
    hemiGround: new THREE.Color(),
    hemiIntensity: 1,
    zenith: new THREE.Color(),
    horizon: new THREE.Color(),
    night: 0,
    golden: 0,
    elevation: 0,
    fogColor: new THREE.Color(),
    envIntensity: 1,
  };
}

const SUNRISE = 6;
const SUNSET = 19;
const c1 = new THREE.Color();
const c2 = new THREE.Color();
const GOLD = new THREE.Color("#ffb066");
const NOON = new THREE.Color("#fff6e8");
const DUSK = new THREE.Color("#ff8a5c");
const MOON = new THREE.Color("#9fb8ff");
const WHITE = new THREE.Color(1, 1, 1);

/**
 * Sun/moon path and colours for an hour (0..24) using the city palette's
 * day/night sky. The sun rises in the east (+x) and sets in the west,
 * passing south (+z); the moon is opposite.
 */
export function computeDaylight(hour: number, skyDay: THREE.Color, skyNight: THREE.Color, ground: THREE.Color, out: Daylight): Daylight {
  const h = ((hour % 24) + 24) % 24;
  const dayT = (h - SUNRISE) / (SUNSET - SUNRISE); // 0 sunrise .. 1 sunset
  const ang = dayT * Math.PI; // 0..PI over the day
  const elev = Math.sin(ang) * 1.05; // peak ~60deg
  const az = Math.PI * (0.5 - dayT); // east -> south -> west
  out.elevation = elev;
  out.sunDir.set(Math.sin(az) * Math.cos(elev), Math.sin(elev), Math.cos(az) * Math.cos(elev) * 0.6 + 0.35).normalize();
  // moon: opposite side, fixed tilt
  const nightT = ((h - SUNSET + 24) % 24) / (24 - (SUNSET - SUNRISE));
  const mElev = Math.sin(clamp01(nightT) * Math.PI) * 0.9 + 0.15;
  const mAz = Math.PI * (0.5 - clamp01(nightT));
  out.moonDir.set(Math.sin(mAz) * Math.cos(mElev), Math.sin(mElev), -Math.cos(mAz) * 0.5 - 0.3).normalize();

  const sunUp = smoothstep(-0.12, 0.12, elev);
  out.night = 1 - sunUp;
  out.golden = sunUp * (1 - smoothstep(0.08, 0.5, elev));

  if (sunUp > 0.02) {
    out.lightDir.copy(out.sunDir);
    if (out.lightDir.y < 0.12) out.lightDir.y = 0.12; // keep shadows on screen at dawn/dusk
    out.lightDir.normalize();
    c1.copy(NOON).lerp(GOLD, out.golden);
    c1.lerp(DUSK, smoothstep(0.25, 0, elev) * sunUp * 0.6);
    out.lightColor.copy(c1);
    out.lightIntensity = 0.35 + 2.65 * sunUp * (0.55 + 0.45 * smoothstep(0, 0.6, elev));
  } else {
    out.lightDir.copy(out.moonDir);
    out.lightColor.copy(MOON);
    out.lightIntensity = 0.55;
  }
  // sky: palette day sky vs night sky, warm horizon at golden hour
  c1.copy(skyDay).lerp(skyNight, out.night);
  out.zenith.copy(c1).multiplyScalar(0.78 + 0.1 * (1 - out.night));
  c2.copy(skyDay).lerp(WHITE, 0.45).lerp(skyNight, out.night * 0.92);
  c2.lerp(DUSK, out.golden * 0.75);
  out.horizon.copy(c2);
  out.hemiSky.copy(c1).lerp(WHITE, 0.3 * (1 - out.night)).lerp(MOON, out.night * 0.35);
  out.hemiGround.copy(ground).multiplyScalar(0.55).lerp(skyNight, out.night * 0.5);
  out.hemiIntensity = 0.35 + 0.5 * (1 - out.night);
  out.fogColor.copy(out.horizon).lerp(out.zenith, 0.25);
  out.envIntensity = 0.25 + 0.75 * (1 - out.night);
  return out;
}
