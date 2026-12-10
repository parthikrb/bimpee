/** Adaptive quality: pure logic, no three. */

export interface QualityLevel {
  name: string;
  /** cap on devicePixelRatio */
  dprCap: number;
  shadows: boolean;
  shadowSize: number;
  /** multiplier on particle / weather counts */
  particles: number;
  bloom: boolean;
  /** bloom resolution scale */
  bloomScale: number;
  /** screen-space ambient occlusion */
  ao: boolean;
  aa: "smaa" | "fxaa" | "none";
  /** 0..1 how much small detail (props, far trees) to draw */
  detail: number;
}

export const QUALITY_LEVELS: readonly QualityLevel[] = [
  { name: "ultra", dprCap: 2, shadows: true, shadowSize: 4096, particles: 1, bloom: true, bloomScale: 0.5, ao: true, aa: "smaa", detail: 1 },
  { name: "high", dprCap: 1.5, shadows: true, shadowSize: 2048, particles: 1, bloom: true, bloomScale: 0.5, ao: false, aa: "smaa", detail: 1 },
  { name: "medium", dprCap: 1.25, shadows: true, shadowSize: 2048, particles: 0.75, bloom: true, bloomScale: 0.4, ao: false, aa: "fxaa", detail: 0.8 },
  { name: "low", dprCap: 1, shadows: true, shadowSize: 1024, particles: 0.5, bloom: false, bloomScale: 0.3, ao: false, aa: "fxaa", detail: 0.6 },
  { name: "potato", dprCap: 0.75, shadows: false, shadowSize: 512, particles: 0.3, bloom: false, bloomScale: 0.25, ao: false, aa: "none", detail: 0.35 },
];

export interface GovernorOptions {
  /** fps below this counts as slow */
  minFps: number;
  /** fps above this counts as headroom (must be > minFps: the gap is the hysteresis band) */
  upFps: number;
  /** seconds of sustained slowness before stepping down */
  downSustain: number;
  /** seconds of sustained headroom before stepping up */
  upSustain: number;
  /** seconds ignored after start and after any step (shader compiles, resizes) */
  settle: number;
  /** measurement window (s) */
  window: number;
}

export const DEFAULT_GOVERNOR: GovernorOptions = { minFps: 48, upFps: 58, downSustain: 2, upSustain: 8, settle: 2.5, window: 0.5 };

/**
 * Measures frame rate in windows and steps quality down when it is
 * sustainably below `minFps`, up when sustainably above `upFps`. Hysteresis:
 * the band between the thresholds does nothing, stepping up needs far longer
 * evidence than stepping down, and every time a step up is followed by a
 * step down the up-sustain doubles (no oscillation). Frames over 250 ms (tab
 * switches, GC) are ignored.
 */
export class QualityGovernor {
  level: number;
  fps = 60;
  locked = false;
  private winT = 0;
  private winFrames = 0;
  private slowT = 0;
  private fastT = 0;
  private settleT: number;
  private upPenalty = 1;
  private lastDir: -1 | 0 | 1 = 0;
  private readonly opts: GovernorOptions;

  constructor(
    start = 1,
    opts: Partial<GovernorOptions> = {},
    private readonly levels: readonly QualityLevel[] = QUALITY_LEVELS,
    /** best level the governor may climb back to */
    private readonly bestLevel = 0,
  ) {
    this.opts = { ...DEFAULT_GOVERNOR, ...opts };
    this.level = Math.max(bestLevel, Math.min(levels.length - 1, Math.round(start)));
    this.settleT = this.opts.settle;
  }

  get current(): QualityLevel {
    return this.levels[this.level]!;
  }

  /** current required seconds of headroom before a step up */
  get upSustainNow(): number {
    return this.opts.upSustain * this.upPenalty;
  }

  /** Feed one frame's real dt (seconds). Returns +1 when quality went down (level++), -1 when up, else 0. */
  sample(dt: number): -1 | 0 | 1 {
    if (!Number.isFinite(dt) || dt <= 0 || dt > 0.25) return 0;
    this.winT += dt;
    this.winFrames++;
    if (this.winT < this.opts.window) return 0;
    this.fps = this.winFrames / this.winT;
    const span = this.winT;
    this.winT = 0;
    this.winFrames = 0;
    if (this.settleT > 0) {
      this.settleT -= span;
      return 0;
    }
    if (this.locked) return 0;
    if (this.fps < this.opts.minFps) {
      this.slowT += span;
      this.fastT = 0;
    } else if (this.fps > this.opts.upFps) {
      this.fastT += span;
      this.slowT = Math.max(0, this.slowT - span);
    } else {
      this.slowT = Math.max(0, this.slowT - span);
      this.fastT = Math.max(0, this.fastT - span);
    }
    if (this.slowT >= this.opts.downSustain && this.level < this.levels.length - 1) {
      this.level++;
      if (this.lastDir === -1) this.upPenalty = Math.min(64, this.upPenalty * 2);
      this.lastDir = 1;
      this.reset();
      return 1;
    }
    if (this.fastT >= this.upSustainNow && this.level > this.bestLevel) {
      this.level--;
      this.lastDir = -1;
      this.reset();
      return -1;
    }
    return 0;
  }

  private reset() {
    this.slowT = 0;
    this.fastT = 0;
    this.settleT = this.opts.settle;
  }
}
