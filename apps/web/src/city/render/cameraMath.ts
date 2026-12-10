import { clamp, smoothstep } from "@bimpee/engine3d";

/**
 * Pure RTS camera math. The rig orbits a ground target: yaw around +Y,
 * distance along the view ray, and a pitch that follows the distance (low
 * and cinematic up close, near top-down when zoomed out).
 */
export interface CamPose {
  /** world target on the ground */
  tx: number;
  tz: number;
  ty: number;
  yaw: number;
  dist: number;
}

export interface CamLimits {
  minDist: number;
  maxDist: number;
  /** map extent in world units: target clamps to [0, mapSize] (+ margin) */
  mapSize: number;
  margin: number;
}

/** pitch (radians above the horizon) for a distance */
export function pitchFor(dist: number, lim: CamLimits): number {
  const t = smoothstep(lim.minDist, lim.maxDist, dist);
  const low = 0.38; // ~22deg: street level, sees the skyline
  const high = 1.18; // ~68deg: map overview
  return low + (high - low) * Math.pow(t, 0.8);
}

/** camera eye position for a pose */
export function eyeFor(p: CamPose, lim: CamLimits, out: { x: number; y: number; z: number }) {
  const pitch = pitchFor(p.dist, lim);
  const h = Math.cos(pitch) * p.dist;
  out.x = p.tx + Math.sin(p.yaw) * h;
  out.z = p.tz + Math.cos(p.yaw) * h;
  out.y = p.ty + Math.sin(pitch) * p.dist;
  return out;
}

export function clampPose(p: CamPose, lim: CamLimits): CamPose {
  p.dist = clamp(p.dist, lim.minDist, lim.maxDist);
  // zoomed out you may look a bit past the edge; close up stay on the map
  const m = lim.margin + (p.dist / lim.maxDist) * lim.margin;
  p.tx = clamp(p.tx, -m, lim.mapSize + m);
  p.tz = clamp(p.tz, -m, lim.mapSize + m);
  return p;
}

/** Screen-space drag (pixels) to a world-space target delta, for the current yaw/zoom. */
export function panDelta(dxPx: number, dyPx: number, viewH: number, fovDeg: number, p: CamPose, lim: CamLimits): { dx: number; dz: number } {
  // world units per pixel at the target depth
  const wpp = (2 * Math.tan((fovDeg * Math.PI) / 360) * p.dist) / Math.max(1, viewH);
  const pitch = pitchFor(p.dist, lim);
  // screen y covers more ground when the camera is low
  const fy = 1 / Math.max(0.35, Math.sin(pitch));
  const right = { x: Math.cos(p.yaw), z: -Math.sin(p.yaw) };
  const fwd = { x: -Math.sin(p.yaw), z: -Math.cos(p.yaw) };
  return {
    dx: (-dxPx * right.x + dyPx * fy * fwd.x) * wpp,
    dz: (-dxPx * right.z + dyPx * fy * fwd.z) * wpp,
  };
}

/**
 * Zoom by `factor` (<1 in, >1 out) keeping the ground point under the cursor
 * (gx, gz) fixed as well as the rig allows: the target slides toward it by
 * the fraction of distance removed.
 */
export function zoomToward(p: CamPose, lim: CamLimits, factor: number, gx: number, gz: number): CamPose {
  const d0 = p.dist;
  const d1 = clamp(d0 * factor, lim.minDist, lim.maxDist);
  const k = 1 - d1 / d0;
  p.tx += (gx - p.tx) * k;
  p.tz += (gz - p.tz) * k;
  p.dist = d1;
  return clampPose(p, lim);
}

/** Keyboard pan direction (camera-relative) to a world delta per second. */
export function keyPan(fwd: number, right: number, p: CamPose, speed: number): { dx: number; dz: number } {
  const s = speed * (0.4 + p.dist / 40);
  return {
    dx: (Math.cos(p.yaw) * right - Math.sin(p.yaw) * fwd) * s,
    dz: (-Math.sin(p.yaw) * right - Math.cos(p.yaw) * fwd) * s,
  };
}

/** Two-finger gesture between pointer pairs: pan (midpoint), zoom (spread ratio), rotate (angle). */
export function pinchGesture(
  a0: { x: number; y: number },
  b0: { x: number; y: number },
  a1: { x: number; y: number },
  b1: { x: number; y: number },
): { midDx: number; midDy: number; scale: number; rotate: number } {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y) || 1;
  const d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y) || 1;
  const ang0 = Math.atan2(b0.y - a0.y, b0.x - a0.x);
  const ang1 = Math.atan2(b1.y - a1.y, b1.x - a1.x);
  let rot = ang1 - ang0;
  if (rot > Math.PI) rot -= Math.PI * 2;
  if (rot < -Math.PI) rot += Math.PI * 2;
  return {
    midDx: (a1.x + b1.x - a0.x - b0.x) / 2,
    midDy: (a1.y + b1.y - a0.y - b0.y) / 2,
    scale: d0 / d1,
    rotate: rot,
  };
}
