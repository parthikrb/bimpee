import { generateFallbackCity, type CityTelemetry } from "@bimpee/shared/city";
import type { Clock } from "../../director/directorLoop";
import { emptyTelemetry } from "../council";

export const spec = generateFallbackCity(42);

export function tel(cityId = "city-a", patch: Partial<CityTelemetry> = {}): CityTelemetry {
  return { ...emptyTelemetry(cityId, spec), day: 6, population: 900, ...patch };
}

/** Deterministic clock: timers fire only on advance(). */
export class FakeClock implements Clock {
  t = 0;
  private timers: { id: number; at: number; fn: () => void }[] = [];
  private seq = 1;
  now() {
    return this.t;
  }
  setTimeout(fn: () => void, ms: number) {
    const id = this.seq++;
    this.timers.push({ id, at: this.t + ms, fn });
    return id;
  }
  clearTimeout(id: unknown) {
    this.timers = this.timers.filter((x) => x.id !== id);
  }
  advance(ms: number) {
    const end = this.t + ms;
    for (;;) {
      const next = this.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      this.timers = this.timers.filter((x) => x !== next);
      this.t = next.at;
      next.fn();
    }
    this.t = end;
  }
  get pending() {
    return this.timers.length;
  }
}

export const flush = () => new Promise<void>((r) => setTimeout(r, 0));

/** A fetch Response whose body streams the given SSE text in chunks. */
export function sseBody(text: string, chunk = 7): ReadableStream<Uint8Array> {
  const enc = new TextEncoder().encode(text);
  let i = 0;
  return new ReadableStream({
    pull(ctrl) {
      if (i >= enc.length) return ctrl.close();
      ctrl.enqueue(enc.slice(i, i + chunk));
      i += chunk;
    },
  });
}
