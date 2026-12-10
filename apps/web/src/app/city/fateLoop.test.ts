import { describe, expect, it, vi } from "vitest";
import { localFate, type CityFateResponse } from "@bimpee/shared/city";
import { FateLoop, type FateResult } from "./fateLoop";
import { FakeClock, flush, spec, tel } from "./test/helpers";

function setup(opts: { online?: boolean; fetch?: (signal: AbortSignal) => Promise<CityFateResponse> } = {}) {
  const clock = new FakeClock();
  const results: FateResult[] = [];
  const signals: AbortSignal[] = [];
  const fetchFate = vi.fn((_req, signal: AbortSignal) => {
    signals.push(signal);
    return opts.fetch ? opts.fetch(signal) : new Promise<CityFateResponse>(() => {});
  });
  const loop = new FateLoop({
    spec,
    cityId: "city-a",
    fetchFate,
    localFate,
    online: () => opts.online ?? true,
    onResult: (r) => results.push(r),
    clock,
  });
  return { loop, clock, results, fetchFate, signals };
}

const claude = (directives: CityFateResponse["directives"] = []): CityFateResponse => ({ directives, reasoning: "let them grow", model: "claude-test", latencyMs: 321 });

describe("FateLoop", () => {
  it("sends telemetry to Fate and returns Claude's directives tagged with the city", async () => {
    const news = { tool: "news" as const, headline: "Hello", body: "World" };
    const { loop, results, fetchFate } = setup({ fetch: () => Promise.resolve(claude([news])) });
    loop.onTelemetry(tel());
    expect(fetchFate).toHaveBeenCalledTimes(1);
    expect(fetchFate.mock.calls[0]![0]).toMatchObject({ spec: { name: spec.name }, telemetry: { cityId: "city-a", day: 6 } });
    await flush();
    expect(results).toEqual([expect.objectContaining({ cityId: "city-a", day: 6, source: "claude", model: "claude-test", latencyMs: 321, directives: [news] })]);
    expect(loop.busy).toBe(false);
  });

  it("guards in-flight requests: a second day while waiting is dropped, not stacked", () => {
    const { loop, fetchFate } = setup();
    loop.onTelemetry(tel("city-a", { day: 6 }));
    loop.onTelemetry(tel("city-a", { day: 7 }));
    expect(fetchFate).toHaveBeenCalledTimes(1);
    expect(loop.snapshot()).toMatchObject({ inFlight: true, requests: 1, dropped: 1 });
  });

  it("times out after ~9s, aborts, and falls back to localFate", () => {
    const { loop, clock, results, signals } = setup();
    loop.onTelemetry(tel());
    clock.advance(8_999);
    expect(results).toHaveLength(0);
    clock.advance(1);
    expect(signals[0]!.aborted).toBe(true);
    expect(results).toHaveLength(1);
    expect(results[0]).toMatchObject({ source: "fallback", model: "local" });
    expect(results[0]!.note).toMatch(/longer than 9s/);
    expect(loop.snapshot()).toMatchObject({ inFlight: false, fallbacks: 1 });
  });

  it("drops a late answer that arrives after the timeout fallback", async () => {
    let resolve!: (r: CityFateResponse) => void;
    const { loop, clock, results } = setup({ fetch: () => new Promise((r) => (resolve = r)) });
    loop.onTelemetry(tel());
    clock.advance(9_000);
    resolve(claude());
    await flush();
    expect(results.map((r) => r.source)).toEqual(["fallback"]);
  });

  it("falls back locally on errors and decides locally when offline", async () => {
    const failing = setup({ fetch: () => Promise.reject(new Error("boom")) });
    failing.loop.onTelemetry(tel());
    await flush();
    expect(failing.results[0]).toMatchObject({ source: "fallback", note: "boom" });

    const offline = setup({ online: false });
    offline.loop.onTelemetry(tel("city-a", { funds: -100 }));
    expect(offline.fetchFate).not.toHaveBeenCalled();
    expect(offline.results[0]).toMatchObject({ source: "local" });
    expect(offline.results[0]!.directives.some((d) => d.tool === "economic_event")).toBe(true);
  });

  it("drops telemetry from another city and results after dispose (city switch)", async () => {
    let resolve!: (r: CityFateResponse) => void;
    const { loop, results, fetchFate, signals } = setup({ fetch: () => new Promise((r) => (resolve = r)) });
    loop.onTelemetry(tel("city-b"));
    expect(fetchFate).not.toHaveBeenCalled();
    expect(loop.snapshot().dropped).toBe(1);
    loop.onTelemetry(tel());
    loop.dispose();
    expect(signals[0]!.aborted).toBe(true);
    resolve(claude());
    await flush();
    expect(results).toHaveLength(0);
    loop.onTelemetry(tel());
    expect(fetchFate).toHaveBeenCalledTimes(1);
  });
});
