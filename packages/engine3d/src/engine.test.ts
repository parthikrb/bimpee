import { describe, expect, it } from "vitest";
import { DisposalBag } from "./bag";
import { angleDelta, clamp, damp, hash01, lerpAngle, mulberry32, smoothstep } from "./math";
import { QUALITY_LEVELS, QualityGovernor } from "./quality";

/** feed `seconds` of frames at `fps` */
function run(g: QualityGovernor, fps: number, seconds: number) {
  const changes: number[] = [];
  const dt = 1 / fps;
  for (let t = 0; t < seconds; t += dt) {
    const c = g.sample(dt);
    if (c) changes.push(c);
  }
  return changes;
}

describe("QualityGovernor", () => {
  it("ignores the settle period, then steps down when slow", () => {
    const g = new QualityGovernor(0, { settle: 2, downSustain: 2 });
    expect(run(g, 20, 1.5)).toEqual([]);
    const ch = run(g, 20, 3);
    expect(ch).toEqual([1]);
    expect(g.level).toBe(1);
  });

  it("does nothing inside the hysteresis band", () => {
    const g = new QualityGovernor(2);
    run(g, 53, 60);
    expect(g.level).toBe(2);
  });

  it("steps back up only after sustained headroom", () => {
    const g = new QualityGovernor(2, { upSustain: 5, settle: 1 });
    expect(run(g, 60, 4)).toEqual([]);
    expect(run(g, 60, 4)).toEqual([-1]);
    expect(g.level).toBe(1);
  });

  it("doubles the up-sustain after an up/down oscillation", () => {
    const g = new QualityGovernor(2, { upSustain: 4, settle: 0.5, downSustain: 1 });
    run(g, 60, 6); // up
    expect(g.level).toBe(1);
    run(g, 20, 1.8); // down again
    expect(g.level).toBe(2);
    expect(g.upSustainNow).toBe(8);
  });

  it("clamps at both ends and respects lock", () => {
    const g = new QualityGovernor(QUALITY_LEVELS.length - 1, { settle: 0 });
    run(g, 5, 20);
    expect(g.level).toBe(QUALITY_LEVELS.length - 1);
    const h = new QualityGovernor(0, { settle: 0 });
    run(h, 120, 30);
    expect(h.level).toBe(0);
    const l = new QualityGovernor(1, { settle: 0 });
    l.locked = true;
    run(l, 5, 20);
    expect(l.level).toBe(1);
  });

  it("ignores hitches and garbage dt", () => {
    const g = new QualityGovernor(1, { settle: 0 });
    for (let i = 0; i < 100; i++) g.sample(0.5);
    g.sample(NaN);
    g.sample(-1);
    expect(g.level).toBe(1);
  });
});

describe("DisposalBag", () => {
  it("disposes in reverse order, once, and survives throwing items", () => {
    const bag = new DisposalBag();
    const order: number[] = [];
    bag.add(() => order.push(1));
    bag.add(() => {
      throw new Error("x");
    });
    bag.add(() => order.push(3));
    bag.dispose();
    bag.dispose();
    expect(order).toEqual([3, 1]);
  });

  it("frees things tracked after dispose immediately", () => {
    const bag = new DisposalBag();
    bag.dispose();
    let freed = false;
    bag.track({ dispose: () => (freed = true) });
    expect(freed).toBe(true);
    expect(bag.size).toBe(0);
  });
});

describe("math", () => {
  it("angles take the short way round", () => {
    expect(angleDelta(0.1, Math.PI * 2 - 0.1)).toBeCloseTo(-0.2);
    expect(lerpAngle(3, -3, 0.5)).toBeCloseTo(Math.PI, 1);
  });
  it("damp converges and is frame-rate independent", () => {
    let a = 0;
    for (let i = 0; i < 60; i++) a = damp(a, 10, 5, 1 / 60);
    let b = 0;
    for (let i = 0; i < 30; i++) b = damp(b, 10, 5, 1 / 30);
    expect(a).toBeCloseTo(b, 6);
  });
  it("misc helpers", () => {
    expect(clamp(5, 0, 1)).toBe(1);
    expect(smoothstep(0, 1, 0.5)).toBeCloseTo(0.5);
    const h = hash01(3, 4, 5);
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThan(1);
    expect(hash01(3, 4, 5)).toBe(h);
    const r = mulberry32(1);
    const r2 = mulberry32(1);
    expect(r()).toBe(r2());
  });
});
