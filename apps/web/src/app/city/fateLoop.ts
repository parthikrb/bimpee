import type { CityDirective, CityFateRequest, CityFateResponse, CitySpec, CityTelemetry } from "@bimpee/shared/city";
import { realClock, type Clock } from "../director/directorLoop";

/**
 * Fate, the city's storyteller, driven from the browser:
 *
 *   telemetry (once per in-game day) -> POST /api/city/fate (one in flight,
 *   max) -> directives into the game. A slow (> timeoutMs) or failed call
 *   falls back to the rule-based `localFate`, so a day is never skipped.
 *
 * Every request is tagged with the cityId and a token: results for another
 * city, a superseded request, or a disposed loop are dropped. Pure: fetcher,
 * local fate and clock are injected.
 */

export type FateSource = "claude" | "local" | "fallback";

export interface FateResult {
  cityId: string;
  day: number;
  directives: CityDirective[];
  reasoning: string;
  model: string;
  latencyMs: number;
  source: FateSource;
  note?: string;
}

export interface FateStats {
  inFlight: boolean;
  requests: number;
  fallbacks: number;
  dropped: number;
}

export interface FateLoopDeps {
  spec: CitySpec;
  cityId: string;
  fetchFate: (req: CityFateRequest, signal: AbortSignal) => Promise<CityFateResponse>;
  localFate: (spec: CitySpec, t: CityTelemetry) => { directives: CityDirective[]; reasoning: string };
  /** whether the backend is believed reachable; false => decide locally at once */
  online: () => boolean;
  onResult: (r: FateResult) => void;
  onStats?: (s: FateStats) => void;
  timeoutMs?: number;
  clock?: Clock;
}

export class FateLoop {
  private inFlight: { token: number; ctrl: AbortController; timer: unknown } | null = null;
  private token = 0;
  private disposed = false;
  private stats: FateStats = { inFlight: false, requests: 0, fallbacks: 0, dropped: 0 };
  private readonly clock: Clock;
  readonly timeoutMs: number;

  constructor(private readonly deps: FateLoopDeps) {
    this.clock = deps.clock ?? realClock;
    this.timeoutMs = deps.timeoutMs ?? 9_000;
  }

  get busy() {
    return this.inFlight !== null;
  }

  snapshot(): FateStats {
    return { ...this.stats };
  }

  onTelemetry(tel: CityTelemetry): void {
    if (this.disposed) return;
    if (tel.cityId !== this.deps.cityId || this.inFlight) {
      // Another city's telemetry, or a call still running: the next day brings fresher data anyway.
      this.bump({ dropped: this.stats.dropped + 1 });
      return;
    }
    if (!this.deps.online()) {
      this.emitLocal(tel, "local");
      return;
    }
    const token = ++this.token;
    const ctrl = new AbortController();
    const started = this.clock.now();
    const timer = this.clock.setTimeout(() => {
      if (this.inFlight?.token !== token) return;
      ctrl.abort();
      this.finish(token);
      this.emitLocal(tel, "fallback", `Fate took longer than ${Math.round(this.timeoutMs / 1000)}s: local fate`);
    }, this.timeoutMs);
    this.inFlight = { token, ctrl, timer };
    this.bump({ inFlight: true, requests: this.stats.requests + 1 });

    let p: Promise<CityFateResponse>;
    try {
      p = this.deps.fetchFate({ spec: this.deps.spec, telemetry: tel }, ctrl.signal);
    } catch (e) {
      p = Promise.reject(e);
    }
    p.then(
      (res) => {
        if (!this.finish(token)) return;
        this.deps.onResult({
          cityId: this.deps.cityId,
          day: tel.day,
          directives: res.directives,
          reasoning: res.reasoning,
          model: res.model,
          latencyMs: res.latencyMs || this.clock.now() - started,
          source: res.model === "local" ? "local" : "claude",
        });
      },
      (err: unknown) => {
        if (!this.finish(token)) return;
        this.emitLocal(tel, "fallback", err instanceof Error ? err.message.slice(0, 120) : "Fate request failed");
      },
    );
  }

  dispose(): void {
    this.disposed = true;
    if (this.inFlight) {
      this.clock.clearTimeout(this.inFlight.timer);
      this.inFlight.ctrl.abort();
      this.inFlight = null;
    }
  }

  private finish(token: number): boolean {
    if (this.disposed || !this.inFlight || this.inFlight.token !== token) return false;
    this.clock.clearTimeout(this.inFlight.timer);
    this.inFlight = null;
    this.bump({ inFlight: false });
    return true;
  }

  private emitLocal(tel: CityTelemetry, source: "local" | "fallback", note?: string) {
    if (this.disposed) return;
    const started = this.clock.now();
    let res: { directives: CityDirective[]; reasoning: string };
    try {
      res = this.deps.localFate(this.deps.spec, tel);
    } catch {
      res = { directives: [], reasoning: "local fate failed: the city rests" };
    }
    if (source === "fallback") this.bump({ fallbacks: this.stats.fallbacks + 1 });
    this.deps.onResult({
      cityId: this.deps.cityId,
      day: tel.day,
      directives: res.directives,
      reasoning: res.reasoning,
      model: "local",
      latencyMs: this.clock.now() - started,
      source,
      note,
    });
  }

  private bump(p: Partial<FateStats>) {
    this.stats = { ...this.stats, ...p };
    this.deps.onStats?.(this.snapshot());
  }
}
