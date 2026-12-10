import { describe, expect, it, vi } from "vitest";
import type { LandmarkModelResponse } from "@bimpee/shared/city";
import { ApiError } from "../api/http";
import { clampRetry, LandmarkModels, type LandmarkModelState } from "./landmarks";
import { FakeClock, flush, spec } from "./test/helpers";

const lm = (id: string) => ({ ...spec.landmarks[0]!, id, modelPrompt: `prompt for ${id}` });

function setup(responses: Record<string, (LandmarkModelResponse | Error)[]>, online = true) {
  const clock = new FakeClock();
  const states: [string, LandmarkModelState][] = [];
  const request = vi.fn(async (prompt: string) => {
    const id = prompt.replace("prompt for ", "");
    const next = responses[id]!.shift()!;
    if (next instanceof Error) throw next;
    return next;
  });
  const m = new LandmarkModels({ request, online: () => online, onChange: (id, s) => states.push([id, s]), clock });
  return { m, clock, states, request };
}

describe("LandmarkModels", () => {
  it("polls pending models per retryMs until ready", async () => {
    const { m, clock, states, request } = setup({ a: [{ status: "pending", url: null, retryMs: 4000 }, { status: "ready", url: "/api/city/models/abc", retryMs: null }] });
    m.start([lm("a")]);
    expect(states[0]).toEqual(["a", { status: "sculpting", url: null }]);
    await flush();
    clock.advance(3999);
    expect(request).toHaveBeenCalledTimes(1);
    clock.advance(1);
    await flush();
    expect(request).toHaveBeenCalledTimes(2);
    expect(states.at(-1)).toEqual(["a", { status: "ready", url: "/api/city/models/abc" }]);
    expect(m.readyUrls()).toEqual({ a: "/api/city/models/abc" });
  });

  it("treats 'unavailable', HTTP 429 and offline as the fallback shape", async () => {
    const { m, states } = setup({ a: [{ status: "unavailable", url: null, retryMs: null }], b: [new ApiError("http", "quota", 429)] });
    m.start([lm("a"), lm("b")]);
    await flush();
    expect(Object.fromEntries(states.filter(([, s]) => s.status !== "sculpting"))).toEqual({
      a: expect.objectContaining({ status: "unavailable" }),
      b: expect.objectContaining({ status: "unavailable", note: expect.stringMatching(/quota/) }),
    });
    const off = setup({ c: [] }, false);
    off.m.start([lm("c")]);
    expect(off.states).toEqual([["c", expect.objectContaining({ status: "unavailable" })]]);
    expect(off.request).not.toHaveBeenCalled();
  });

  it("uses remembered URLs without a request and stops polling on dispose", async () => {
    const { m, clock, request, states } = setup({ a: [{ status: "pending", url: null, retryMs: 2000 }] });
    m.start([lm("a"), lm("k")], { k: "/known.glb" });
    expect(states).toContainEqual(["k", { status: "ready", url: "/known.glb" }]);
    await flush();
    m.dispose();
    clock.advance(10_000);
    expect(request).toHaveBeenCalledTimes(1);
    expect(clampRetry(null)).toBe(5000);
    expect(clampRetry(10)).toBe(2000);
    expect(clampRetry(999_999)).toBe(30_000);
  });
});
