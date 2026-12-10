// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CitySaveMeta } from "@bimpee/shared/city";
import { ApiError } from "../api/http";
import { deleteSave, listSaves, loadSave, saveCity, SERVER_SAVE_MAX_BYTES, type SaveDeps } from "./saves";
import { readIndex, readSlots, writeLocalSave } from "./savesLocal";
import { spec } from "./test/helpers";

function deps(online = true, over: Partial<SaveDeps["api"]> = {}) {
  const api = {
    putSave: vi.fn(async (id: string, body: { day: number; population: number }): Promise<CitySaveMeta> => ({ id, cityName: spec.name, day: body.day, population: body.population, updatedAt: new Date().toISOString() })),
    listSaves: vi.fn(async (): Promise<CitySaveMeta[]> => []),
    getSave: vi.fn(async () => ({ spec, state: "server-state", day: 50, population: 5000 })),
    ...over,
  };
  let t = Date.parse("2026-12-01T00:00:00Z");
  return { api, online: () => online, now: () => new Date((t += 1000)) } satisfies SaveDeps & { api: typeof api };
}

const req = (cityId: string, day: number, state = `state-${day}`) => ({ cityId, spec, state, day, population: day * 10 });

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("city saves", () => {
  it("keeps the last 3 snapshots per city, newest first, and indexes the city", async () => {
    const d = deps(false);
    for (const day of [3, 6, 9, 12]) await saveCity(req("city-a", day), d);
    expect(readSlots("city-a").map((s) => s.day)).toEqual([12, 9, 6]);
    expect(readIndex()).toEqual([expect.objectContaining({ cityId: "city-a", cityName: spec.name, day: 12, population: 120 })]);
  });

  it("uploads when online, skips the server offline and above 1.4 MB, and survives server errors", async () => {
    const on = deps(true);
    const ok = await saveCity({ ...req("city-a", 3), landmarks: { beacon: "/api/city/models/abc" } }, on);
    expect(ok.server).toBe("saved");
    expect(on.api.putSave).toHaveBeenCalledWith("city-a", expect.objectContaining({ day: 3, population: 30, state: "state-3" }), undefined);
    expect(readSlots("city-a")[0]!.landmarks).toEqual({ beacon: "/api/city/models/abc" });

    const off = deps(false);
    expect((await saveCity(req("city-b", 3), off)).server).toBe("skipped_offline");
    expect(off.api.putSave).not.toHaveBeenCalled();

    const big = deps(true);
    const huge = await saveCity(req("city-c", 3, "A".repeat(SERVER_SAVE_MAX_BYTES + 10)), big);
    expect(huge.server).toBe("skipped_size");
    expect(big.api.putSave).not.toHaveBeenCalled();

    const failing = deps(true, { putSave: vi.fn(() => Promise.reject(new ApiError("http", "PUT -> 409 save limit reached", 409))) });
    const f = await saveCity(req("city-d", 3), failing);
    expect(f).toMatchObject({ server: "failed", local: { ok: true } });
    expect(f.serverError).toMatch(/409/);
  });

  it("prunes old snapshots, then other cities, when localStorage is full", async () => {
    const budget = 9_000;
    const real = Storage.prototype.setItem;
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k: string, v: string) {
      let used = 0;
      for (let i = 0; i < this.length; i++) {
        const key = this.key(i)!;
        if (key !== k) used += (this.getItem(key) ?? "").length;
      }
      if (used + v.length > budget) throw new DOMException("quota", "QuotaExceededError");
      real.call(this, k, v);
    });
    const d = deps(false);
    const state = "S".repeat(1_500);
    await saveCity(req("old-city", 1, state), d);
    await saveCity(req("old-city", 2, state), d);
    for (const day of [3, 6, 9]) await saveCity(req("city-a", day, state), d);
    const r = await saveCity(req("city-a", 12, "N".repeat(3_000)), d);
    expect(r.local.ok).toBe(true);
    expect(readSlots("city-a")[0]!.day).toBe(12);
    // Something had to give: fewer than the full 3 + 2 snapshots remain.
    expect(readSlots("city-a").length + readSlots("old-city").length).toBeLessThan(5);

    const impossible = writeLocalSave("city-z", { day: 1, population: 0, updatedAt: "x", spec, state: "X".repeat(20_000) });
    expect(impossible).toEqual({ ok: false, error: "browser storage is full" });
  });

  it("lists local and server saves merged, hides deleted server saves, tolerates a server error", async () => {
    const d = deps(true, {
      listSaves: vi.fn(async () => [
        { id: "city-a", cityName: spec.name, day: 30, population: 3000, updatedAt: "2026-12-05T00:00:00Z" },
        { id: "city-srv", cityName: "Cloudtown", day: 8, population: 400, updatedAt: "2026-12-04T00:00:00Z" },
      ]),
    });
    await saveCity(req("city-a", 9), deps(false));
    const { entries } = await listSaves(d);
    const a = entries.find((e) => e.id === "city-a")!;
    expect(a).toMatchObject({ local: true, server: true, day: 30 });
    expect(entries.find((e) => e.id === "city-srv")).toMatchObject({ local: false, server: true, cityName: "Cloudtown" });

    deleteSave(entries.find((e) => e.id === "city-srv")!);
    deleteSave(a);
    const after = await listSaves(d);
    expect(after.entries).toEqual([]);
    expect(readSlots("city-a")).toEqual([]);
    // Saving the city again un-hides its cloud copy.
    await saveCity(req("city-a", 33), d);
    expect((await listSaves(d)).entries.find((e) => e.id === "city-a")).toMatchObject({ local: true, server: true });

    const down = await listSaves(deps(true, { listSaves: vi.fn(() => Promise.reject(new Error("offline"))) }));
    expect(down.serverError).toBe("offline");
  });

  it("loads the furthest-along copy and falls back to local when the server fails", async () => {
    await saveCity({ ...req("city-a", 9), landmarks: { beacon: "/m.glb" } }, deps(false));
    const d = deps(true);
    const fromServer = await loadSave({ id: "city-a", day: 50, local: true, server: true }, d);
    expect(fromServer).toMatchObject({ from: "server", state: "server-state", day: 50, landmarks: { beacon: "/m.glb" } });

    const local = await loadSave({ id: "city-a", day: 9, local: true, server: true }, d);
    expect(local).toMatchObject({ from: "local", state: "state-9" });

    const broken = deps(true, { getSave: vi.fn(() => Promise.reject(new Error("500"))) });
    expect(await loadSave({ id: "city-a", day: 50, local: true, server: true }, broken)).toMatchObject({ from: "local" });
    expect(await loadSave({ id: "nope", day: 1, local: false, server: true }, broken)).toBeNull();
  });
});
