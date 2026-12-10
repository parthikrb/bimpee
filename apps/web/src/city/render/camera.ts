import * as THREE from "three";
import { clamp, damp, angleDelta } from "@bimpee/engine3d";
import { clampPose, eyeFor, keyPan, panDelta, pinchGesture, zoomToward, type CamLimits, type CamPose } from "./cameraMath";

/** Tool side of pointer input (left button / one finger when not panning). */
export interface PointerSink {
  /** true when left-drag should go to the tool instead of panning (every tool but inspect) */
  usesLeft(): boolean;
  hover(sx: number, sy: number): void;
  down(sx: number, sy: number): void;
  move(sx: number, sy: number): void;
  up(sx: number, sy: number): void;
  /** plain click (inspect / disaster) */
  click(sx: number, sy: number): void;
  cancel(): void;
  /** keyboard shortcut (R rotate etc.); return true if handled */
  key(code: string): boolean;
  leave(): void;
}

const tmpEye = { x: 0, y: 0, z: 0 };

/**
 * RTS camera: damped orbit around a ground target with distance-driven
 * pitch, map bounds, fly-to, shake. Input: right-drag rotates, middle-drag
 * (or left-drag with the inspect tool) pans, wheel zooms toward the cursor,
 * WASD/arrows pan, Q/E rotate, one-finger pan, pinch zoom, two-finger
 * rotate.
 */
export class CameraRig {
  readonly target: CamPose;
  readonly cur: CamPose;
  private fly: { x: number; z: number; dist: number; t: number; fx: number; fz: number; fd: number } | null = null;
  private shakeAmt = 0;
  private shakeT = 0;
  readonly keys = new Set<string>();
  private readonly lookAt = new THREE.Vector3();

  constructor(
    readonly camera: THREE.PerspectiveCamera,
    readonly lim: CamLimits,
  ) {
    const c = lim.mapSize / 2;
    this.target = { tx: c, tz: c, ty: 0, yaw: Math.PI * 0.22, dist: lim.maxDist * 0.42 };
    this.cur = { ...this.target };
  }

  flyTo(x: number, z: number, dist?: number) {
    this.fly = { x, z, dist: dist ?? Math.min(this.target.dist, this.lim.maxDist * 0.3), t: 0, fx: this.target.tx, fz: this.target.tz, fd: this.target.dist };
  }

  shake(amount: number) {
    this.shakeAmt = Math.max(this.shakeAmt, Math.min(1.5, amount));
  }

  /** continuous shake level from the sim (earthquake) */
  setShake(level: number) {
    this.shakeAmt = Math.max(this.shakeAmt * 0.98, level);
  }

  pan(dxPx: number, dyPx: number, viewH: number) {
    const d = panDelta(dxPx, dyPx, viewH, this.camera.fov, this.target, this.lim);
    this.target.tx += d.dx;
    this.target.tz += d.dz;
    this.fly = null;
    clampPose(this.target, this.lim);
  }

  rotate(dYaw: number) {
    this.target.yaw += dYaw;
  }

  zoom(factor: number, gx: number, gz: number) {
    zoomToward(this.target, this.lim, factor, gx, gz);
    this.fly = null;
  }

  update(dt: number, groundY: (x: number, z: number) => number) {
    // keyboard
    let fwd = 0;
    let right = 0;
    if (this.keys.has("KeyW") || this.keys.has("ArrowUp")) fwd += 1;
    if (this.keys.has("KeyS") || this.keys.has("ArrowDown")) fwd -= 1;
    if (this.keys.has("KeyD") || this.keys.has("ArrowRight")) right += 1;
    if (this.keys.has("KeyA") || this.keys.has("ArrowLeft")) right -= 1;
    if (fwd || right) {
      const d = keyPan(fwd, right, this.target, 14);
      this.target.tx += d.dx * dt;
      this.target.tz += d.dz * dt;
      this.fly = null;
    }
    if (this.keys.has("KeyQ")) this.target.yaw -= dt * 1.6;
    if (this.keys.has("KeyE")) this.target.yaw += dt * 1.6;
    if (this.fly) {
      const f = this.fly;
      f.t = Math.min(1, f.t + dt / 1.1);
      const e = f.t < 0.5 ? 4 * f.t * f.t * f.t : 1 - Math.pow(-2 * f.t + 2, 3) / 2;
      this.target.tx = f.fx + (f.x - f.fx) * e;
      this.target.tz = f.fz + (f.z - f.fz) * e;
      this.target.dist = f.fd + (f.dist - f.fd) * e;
      if (f.t >= 1) this.fly = null;
    }
    clampPose(this.target, this.lim);
    this.target.ty = groundY(this.target.tx, this.target.tz);
    const c = this.cur;
    const k = 10;
    c.tx = damp(c.tx, this.target.tx, k, dt);
    c.tz = damp(c.tz, this.target.tz, k, dt);
    c.ty = damp(c.ty, this.target.ty, 4, dt);
    c.dist = damp(c.dist, this.target.dist, 8, dt);
    c.yaw = c.yaw + angleDelta(c.yaw, this.target.yaw) * (1 - Math.exp(-k * dt));
    eyeFor(c, this.lim, tmpEye);
    // never dip under the ground near the camera
    const gy = groundY(tmpEye.x, tmpEye.z) + 0.6;
    if (tmpEye.y < gy) tmpEye.y = gy;
    this.shakeT += dt;
    this.shakeAmt = Math.max(0, this.shakeAmt - dt * 0.8);
    const s = this.shakeAmt * 0.35 * (0.4 + c.dist / 60);
    const sx = s ? (Math.sin(this.shakeT * 37) + Math.sin(this.shakeT * 23.7)) * 0.5 * s : 0;
    const sy = s ? Math.sin(this.shakeT * 41.3) * 0.5 * s : 0;
    this.camera.position.set(tmpEye.x + sx, tmpEye.y + sy, tmpEye.z);
    this.lookAt.set(c.tx + sx * 0.6, c.ty, c.tz);
    this.camera.lookAt(this.lookAt);
    // tighter near plane when close for crisp street level
    const near = clamp(c.dist * 0.02, 0.1, 2);
    if (Math.abs(this.camera.near - near) > 0.05) {
      this.camera.near = near;
      this.camera.far = Math.max(600, c.dist * 12);
      this.camera.updateProjectionMatrix();
    }
  }
}

/** Wires DOM input to the rig and the tool sink. Returns a detach function. */
export function attachInput(
  canvas: HTMLCanvasElement,
  rig: CameraRig,
  sink: PointerSink,
  pickGroundXZ: (sx: number, sy: number) => { x: number; z: number } | null,
): () => void {
  const pts = new Map<number, { x: number; y: number; button: number; type: string }>();
  let mode: "none" | "rotate" | "pan" | "tool" | "maybe" | "gesture" = "none";
  let downX = 0;
  let downY = 0;
  let last = { x: 0, y: 0 };
  let gesture: { a: { x: number; y: number }; b: { x: number; y: number } } | null = null;
  const rect = () => canvas.getBoundingClientRect();
  const local = (e: PointerEvent | WheelEvent) => {
    const r = rect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };

  const onDown = (e: PointerEvent) => {
    canvas.focus({ preventScroll: true });
    const p = local(e);
    pts.set(e.pointerId, { ...p, button: e.button, type: e.pointerType });
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (pts.size === 2) {
      // second finger: two-finger gesture, cancel any tool action
      if (mode === "tool") sink.cancel();
      const [a, b] = [...pts.values()];
      gesture = { a: { x: a!.x, y: a!.y }, b: { x: b!.x, y: b!.y } };
      mode = "gesture";
      return;
    }
    if (pts.size > 2) return;
    downX = p.x;
    downY = p.y;
    last = p;
    if (e.button === 2) mode = "rotate";
    else if (e.button === 1) mode = "pan";
    else if (e.button === 0) {
      if (sink.usesLeft()) {
        mode = "tool";
        sink.down(p.x, p.y);
      } else mode = "maybe";
    }
    e.preventDefault();
  };

  const onMove = (e: PointerEvent) => {
    const p = local(e);
    const rec = pts.get(e.pointerId);
    if (!rec) {
      if (e.pointerType === "mouse") sink.hover(p.x, p.y);
      return;
    }
    rec.x = p.x;
    rec.y = p.y;
    const h = rect().height;
    if (mode === "gesture" && gesture && pts.size >= 2) {
      const [a, b] = [...pts.values()];
      const g = pinchGesture(gesture.a, gesture.b, a!, b!);
      rig.pan(g.midDx, g.midDy, h);
      const mid = pickGroundXZ((a!.x + b!.x) / 2, (a!.y + b!.y) / 2);
      if (mid) rig.zoom(g.scale, mid.x, mid.z);
      else rig.zoom(g.scale, rig.target.tx, rig.target.tz);
      rig.rotate(-g.rotate);
      gesture = { a: { x: a!.x, y: a!.y }, b: { x: b!.x, y: b!.y } };
      return;
    }
    const dx = p.x - last.x;
    const dy = p.y - last.y;
    last = p;
    if (mode === "rotate") rig.rotate(dx * 0.006);
    else if (mode === "pan") rig.pan(dx, dy, h);
    else if (mode === "maybe") {
      if (Math.hypot(p.x - downX, p.y - downY) > 6) {
        mode = "pan";
        rig.pan(p.x - downX, p.y - downY, h);
      }
    } else if (mode === "tool") sink.move(p.x, p.y);
  };

  const onUp = (e: PointerEvent) => {
    const p = local(e);
    if (!pts.has(e.pointerId)) return;
    pts.delete(e.pointerId);
    try {
      canvas.releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (mode === "gesture") {
      if (pts.size === 0) mode = "none";
      else {
        // remaining finger continues as a pan
        const r = [...pts.values()][0]!;
        last = { x: r.x, y: r.y };
        mode = "pan";
      }
      gesture = null;
      return;
    }
    if (mode === "tool") sink.up(p.x, p.y);
    else if (mode === "maybe") sink.click(p.x, p.y);
    mode = "none";
  };

  const onCancel = (e: PointerEvent) => {
    pts.delete(e.pointerId);
    if (mode === "tool") sink.cancel();
    if (pts.size === 0) mode = "none";
  };

  const onWheel = (e: WheelEvent) => {
    e.preventDefault();
    const p = local(e);
    const g = pickGroundXZ(p.x, p.y);
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaY;
    const f = Math.exp(clamp(dy, -200, 200) * 0.0016);
    rig.zoom(f, g ? g.x : rig.target.tx, g ? g.z : rig.target.tz);
  };

  const typing = (t: EventTarget | null) => {
    const el = t as HTMLElement | null;
    return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
    if (sink.key(e.code)) {
      e.preventDefault();
      return;
    }
    if (["KeyW", "KeyA", "KeyS", "KeyD", "KeyQ", "KeyE", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(e.code)) {
      rig.keys.add(e.code);
      if (e.code.startsWith("Arrow")) e.preventDefault();
    }
  };
  const onKeyUp = (e: KeyboardEvent) => rig.keys.delete(e.code);
  const onBlur = () => rig.keys.clear();
  const onCtx = (e: Event) => e.preventDefault();
  const onLeave = () => sink.leave();

  canvas.addEventListener("pointerdown", onDown);
  canvas.addEventListener("pointermove", onMove);
  canvas.addEventListener("pointerup", onUp);
  canvas.addEventListener("pointercancel", onCancel);
  canvas.addEventListener("pointerleave", onLeave);
  canvas.addEventListener("wheel", onWheel, { passive: false });
  canvas.addEventListener("contextmenu", onCtx);
  window.addEventListener("keydown", onKeyDown);
  window.addEventListener("keyup", onKeyUp);
  window.addEventListener("blur", onBlur);
  return () => {
    canvas.removeEventListener("pointerdown", onDown);
    canvas.removeEventListener("pointermove", onMove);
    canvas.removeEventListener("pointerup", onUp);
    canvas.removeEventListener("pointercancel", onCancel);
    canvas.removeEventListener("pointerleave", onLeave);
    canvas.removeEventListener("wheel", onWheel);
    canvas.removeEventListener("contextmenu", onCtx);
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("blur", onBlur);
    rig.keys.clear();
  };
}
