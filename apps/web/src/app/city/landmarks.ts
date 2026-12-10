import type { Landmark, LandmarkModelResponse } from "@bimpee/shared/city";
import { ApiError } from "../api/http";
import { realClock, type Clock } from "../director/directorLoop";

/**
 * Generated landmark models (text-to-3D). Requested as soon as the city spec
 * is revealed and polled per `retryMs` while "pending". "unavailable", a 429
 * (quota) or any error means: the game uses the landmark's fallback shape.
 */
export type LandmarkModelState = { status: "sculpting" | "ready" | "unavailable"; url: string | null; note?: string };

export interface LandmarkModelsDeps {
  request: (prompt: string, signal: AbortSignal) => Promise<LandmarkModelResponse>;
  online: () => boolean;
  onChange: (id: string, state: LandmarkModelState) => void;
  clock?: Clock;
  maxPolls?: number;
}

export const clampRetry = (ms: number | null) => Math.min(30_000, Math.max(2_000, ms ?? 5_000));

export class LandmarkModels {
  private readonly ctrl = new AbortController();
  private timers = new Set<unknown>();
  private disposed = false;
  private readonly clock: Clock;
  readonly states = new Map<string, LandmarkModelState>();

  constructor(private readonly deps: LandmarkModelsDeps) {
    this.clock = deps.clock ?? realClock;
  }

  /** `known`: URLs remembered from a save (shown as ready at once, no request). */
  start(landmarks: Landmark[], known: Record<string, string> = {}) {
    for (const l of landmarks) {
      const url = known[l.id];
      if (url) this.set(l.id, { status: "ready", url });
      else this.poll(l, 0);
    }
  }

  readyUrls(): Record<string, string> {
    const out: Record<string, string> = {};
    for (const [id, s] of this.states) if (s.status === "ready" && s.url) out[id] = s.url;
    return out;
  }

  dispose() {
    this.disposed = true;
    this.ctrl.abort();
    for (const t of this.timers) this.clock.clearTimeout(t);
    this.timers.clear();
  }

  private set(id: string, s: LandmarkModelState) {
    if (this.disposed) return;
    this.states.set(id, s);
    this.deps.onChange(id, s);
  }

  private poll(l: Landmark, attempt: number) {
    if (this.disposed) return;
    if (!this.deps.online()) {
      this.set(l.id, { status: "unavailable", url: null, note: "offline: fallback shape" });
      return;
    }
    if (attempt === 0) this.set(l.id, { status: "sculpting", url: null });
    const max = this.deps.maxPolls ?? 40;
    this.deps.request(l.modelPrompt, this.ctrl.signal).then(
      (res) => {
        if (this.disposed) return;
        if (res.status === "ready" && res.url) this.set(l.id, { status: "ready", url: res.url });
        else if (res.status === "pending" && attempt + 1 < max) {
          const t = this.clock.setTimeout(() => {
            this.timers.delete(t);
            this.poll(l, attempt + 1);
          }, clampRetry(res.retryMs));
          this.timers.add(t);
        } else this.set(l.id, { status: "unavailable", url: null, note: res.status === "pending" ? "still sculpting: fallback shape" : "text-to-3D unavailable" });
      },
      (e: unknown) => {
        if (this.disposed) return;
        const quota = e instanceof ApiError && e.status === 429;
        this.set(l.id, { status: "unavailable", url: null, note: quota ? "model quota reached: fallback shape" : "model request failed: fallback shape" });
      },
    );
  }
}
