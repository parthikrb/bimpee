// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { CityCommand, CityDirective } from "@bimpee/shared/city";
import { Bus, type CityHandle, type CityOptions, type CityToShell, type ShellToCity } from "../../city/contract";
import type { CityHud } from "../../city/sim/protocol";

/**
 * The city flow end to end in jsdom, backend offline, with createCity
 * replaced by a scriptable fake: hub -> city title -> founding (fallback
 * spec) -> play (hud, telemetry, motion vote, inspect, chat) -> pause ->
 * save -> save & quit -> report -> continue.
 */
interface FakeCity {
  opts: CityOptions;
  handle: CityHandle;
  destroyed: boolean;
  received: { k: keyof ShellToCity; p: unknown }[];
}
const cities: FakeCity[] = [];

vi.mock("./loader", () => ({
  loadCreateCity: async () => (el: HTMLElement, opts: CityOptions): CityHandle => {
    const out = new Bus<CityToShell>();
    const inn = new Bus<ShellToCity>();
    const rec: FakeCity = { opts, handle: null as unknown as CityHandle, destroyed: false, received: [] };
    for (const k of ["tool", "command", "directives", "pause", "resume", "landmark_model", "focus", "overlay"] as const) {
      inn.on(k, (p: unknown) => rec.received.push({ k, p }));
    }
    const canvas = document.createElement("canvas");
    el.appendChild(canvas);
    rec.handle = {
      out,
      in: inn,
      serialize: () => Promise.resolve(`SAVE:${opts.cityId}:${cities.indexOf(rec)}`),
      destroy: () => {
        rec.destroyed = true;
        canvas.remove();
        out.clear();
        inn.clear();
      },
    };
    cities.push(rec);
    return rec.handle;
  },
}));

vi.mock("../audio", () => ({
  audio: { unlocked: false, setWorld() {}, setPacing() {}, setBoss() {}, death() {}, victory() {}, sfx() {}, stop() {} },
  preloadAudio: () => Promise.resolve({}),
  unlockAudio: () => Promise.resolve(true),
}));
vi.mock("./audio", () => ({
  preloadCityAudio() {},
  cityAudio: { start() {}, setHour() {}, setTension() {}, ui() {}, stop() {} },
}));

let root: Root;
let container: HTMLDivElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  window.matchMedia = ((q: string) => ({
    matches: q.includes("reduce") || q.includes("min-width"),
    media: q,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia;
  globalThis.fetch = (() => Promise.reject(new TypeError("offline"))) as typeof fetch;
  localStorage.clear();
  window.location.hash = "#/";
  container = document.createElement("div");
  document.body.appendChild(container);
});

afterAll(() => {
  act(() => root?.unmount());
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(pred: () => boolean, ms = 5000) {
  const start = Date.now();
  while (!pred()) {
    if (Date.now() - start > ms) throw new Error(`timed out waiting; DOM: ${container.textContent?.slice(0, 600)}`);
    await act(() => sleep(20));
  }
}
const text = () => container.textContent ?? "";
const button = (t: string) =>
  [...container.querySelectorAll<HTMLButtonElement>("button")].find((b) => (b.textContent ?? "").toLowerCase().includes(t.toLowerCase()) || b.getAttribute("aria-label")?.toLowerCase().includes(t.toLowerCase()));
const key = (k: string, target: EventTarget = window) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  });

function hud(patch: Partial<CityHud> = {}): CityHud {
  return {
    day: 2,
    hour: 21.5,
    speed: 1,
    funds: 48_250,
    incomePerDay: 900,
    expensesPerDay: 400,
    population: 1234,
    happiness: 0.72,
    taxRate: 0.09,
    demand: { residential: 0.6, commercial: -0.2, industrial: 0.3 },
    power: { supply: 100, demand: 140 },
    water: { supply: 300, demand: 120 },
    weather: "rain",
    goals: [{ description: "Grow to 2,000 citizens", progress: 0.6, daysLeft: 28, achieved: false }],
    motions: [],
    ...patch,
  };
}

describe("city flow (offline)", () => {
  it("hub -> title -> founding -> play -> pause -> save -> report -> continue", async () => {
    const { App } = await import("../App");
    const { cityStore, cityPlayStore } = await import("./store");
    await act(async () => {
      root = createRoot(container);
      root.render(<App />);
    });

    // Hub: both games, AI status, then the City card navigates to #/city.
    await waitFor(() => text().includes("Worlds") && text().includes("Found a city"));
    await waitFor(() => text().includes("Offline"));
    const cityCard = container.querySelector<HTMLAnchorElement>('a[href="#/city"]')!;
    expect(cityCard).toBeTruthy();
    await act(async () => cityCard.click());
    expect(location.hash).toBe("#/city");

    // City title: mayor name, wish box, saves list (empty).
    await waitFor(() => !!button("New City"));
    expect(container.querySelector('[aria-label^="Mayor name"]')).toBeTruthy();
    await waitFor(() => text().includes("No saved cities yet"));

    // Founding offline -> fallback spec reveal.
    await act(async () => button("New City")!.click());
    expect(cityStore.getState().screen).toBe("founding");
    await waitFor(() => cityStore.getState().founding?.status === "ready");
    const spec = cityStore.getState().founding!.founded!.spec;
    await waitFor(() => text().includes(spec.name));
    for (const m of spec.council) expect(text()).toContain(m.name);
    expect(text()).toContain("Why this city");
    expect(text()).toContain(spec.landmarks[0]!.name);
    await waitFor(() => text().includes("unavailable"));
    expect(document.documentElement.style.getPropertyValue("--world-accent")).toBe(spec.palette.accent);

    // Play: createCity mounted with the spec, a fresh cityId and no save.
    await act(async () => button("Found the city")!.click());
    await waitFor(() => cities.length === 1);
    const c = cities[0]!;
    expect(c.opts.spec).toBe(spec);
    expect(c.opts.cityId).toMatch(/^city-[0-9a-f]{16}$/);
    expect(c.opts.save).toBeNull();
    const cityId = c.opts.cityId;

    await act(async () => {
      c.handle.out.emit("ready");
      c.handle.out.emit("hud", hud());
    });
    await waitFor(() => text().includes("48,250"));
    expect(text()).toContain("1,234");
    expect(text()).toContain("Day 2 · 21:30");
    expect(text()).toContain("Power short!");
    expect(container.querySelector('[aria-label="night"]')).toBeTruthy();
    expect(text()).toContain("Grow to 2,000 citizens");

    // Telemetry -> local Fate (offline) -> directives into the game, logged for the Fate HUD.
    const { emptyTelemetry } = await import("./council");
    await act(async () => {
      c.handle.out.emit("telemetry", { ...emptyTelemetry(cityId, spec), day: 2, funds: -500 });
    });
    const directives = c.received.find((r) => r.k === "directives")?.p as CityDirective[] | undefined;
    expect(directives?.some((d) => d.tool === "economic_event")).toBe(true);
    expect(cityPlayStore.getState().fateLog[0]).toMatchObject({ source: "local", cityId });
    // Stale telemetry for another city is ignored.
    const before = c.received.length;
    await act(async () => c.handle.out.emit("telemetry", { ...emptyTelemetry("city-other", spec), funds: -500 }));
    expect(c.received.length).toBe(before);

    // A council motion -> vote.
    const member = spec.council[1]!;
    await act(async () => {
      c.handle.out.emit("hud", hud({ day: 3, motions: [{ id: "mo1", memberId: member.id, title: "Build a rail spur", pitch: "Freight needs it.", options: [{ label: "Fund it" }, { label: "Reject" }], expiresDay: 8 }] }));
    });
    await waitFor(() => text().includes("Build a rail spur"));
    await act(async () => button("Reject")!.click());
    expect(c.received.find((r) => r.k === "command" && (r.p as CityCommand).type === "motion_vote")?.p).toEqual({ type: "motion_vote", motionId: "mo1", option: 1 });

    // Events: disaster toast + local gazette article; inspect panel; failed command toast; preview.
    await act(async () => {
      c.handle.out.emit("event", { kind: "disaster_start", disaster: "tornado", x: 10, y: 12, headline: "Twister tears through Main Street" });
      c.handle.out.emit("inspect", { x: 10, y: 12, terrain: "land", zone: "residential", building: null, powered: true, watered: false, pollution: 0.2, landValue: 0.5 });
      c.handle.out.emit("command_result", { ok: false, reason: "Not enough funds", cost: 4000, command: { type: "build", kind: "power_coal", x: 1, y: 1, rot: 0 } });
      c.handle.out.emit("preview", { valid: false, cost: 4000, label: "Coal plant" });
    });
    await waitFor(() => text().includes("Twister tears through Main Street"));
    expect(text()).toContain("Tile 10, 12");
    expect(text()).toContain("Not enough funds");
    await waitFor(() => cityPlayStore.getState().gazette.some((g) => g.kind === "disaster" && g.source === "local" && g.body.length > 0));
    await act(async () => button("Focus camera")!.click());
    expect(c.received.find((r) => r.k === "focus")?.p).toEqual({ x: 10, y: 12 });

    // Keyboard: tools, speed, Fate HUD.
    await key("r");
    expect(c.received.filter((r) => r.k === "tool").at(-1)?.p).toEqual({ kind: "road" });
    await key("s");
    expect(c.received.filter((r) => r.k === "tool").at(-1)?.p).toEqual({ kind: "build", build: "power_coal" });
    await key("2");
    expect(c.received.filter((r) => r.k === "command").at(-1)?.p).toEqual({ type: "speed", speed: 2 });
    await key(" ");
    expect(c.received.filter((r) => r.k === "command").at(-1)?.p).toEqual({ type: "speed", speed: 0 });
    await key("`");
    await waitFor(() => !!container.querySelector('[aria-label="Fate debug HUD"]'));
    expect(container.querySelector('[aria-label="Fate debug HUD"]')!.textContent).toContain("local");
    await key("Escape"); // first Esc drops the tool back to inspect
    expect(c.received.filter((r) => r.k === "tool").at(-1)?.p).toEqual({ kind: "inspect" });

    // Council chat (offline persona reply) with a visible memory change; typing never fires shortcuts.
    await act(async () => button(`Talk to ${member.name}`)!.click());
    const box = container.querySelector<HTMLTextAreaElement>("textarea")!;
    expect(box).toBeTruthy();
    const toolsBefore = c.received.filter((r) => r.k === "tool").length;
    await key("r", box);
    expect(c.received.filter((r) => r.k === "tool").length).toBe(toolsBefore);
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
      setter.call(box, "I promise to build <b>two</b> parks");
      box.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => button("Send")!.click());
    await waitFor(() => (cityPlayStore.getState().chats[member.id]?.length ?? 0) === 2);
    await waitFor(() => text().includes("will remember that"));
    expect(container.innerHTML).not.toContain("<b>two</b>"); // rendered as text, never HTML
    expect(JSON.parse(localStorage.getItem(`bimpee.city.council.${cityId}.${member.id}`)!)).toHaveLength(2);
    await key("Escape", container.querySelector("textarea")!); // closes the drawer, not the game
    expect(cityPlayStore.getState().chatMember).toBeNull();
    expect(cityPlayStore.getState().menuOpen).toBe(false);

    // Esc -> pause menu -> Save.
    await key("Escape");
    await waitFor(() => text().includes("Paused"));
    expect(c.received.some((r) => r.k === "pause")).toBe(true);
    await act(async () => button("Save")!.click());
    await waitFor(() => text().includes("Saved to this device"));
    const slots = JSON.parse(localStorage.getItem(`bimpee.city.save.${cityId}`)!) as { state: string; day: number }[];
    expect(slots[0]).toMatchObject({ state: `SAVE:${cityId}:0`, day: 3 });

    // Esc from a focused slider still closes the menu (sliders are not text entry); reopen it.
    await key("Escape", container.querySelector<HTMLInputElement>('input[type="range"]')!);
    await waitFor(() => !text().includes("Paused"));
    expect(c.received.some((r) => r.k === "resume")).toBe(true);
    await key("Escape");
    await waitFor(() => text().includes("Paused"));

    // Save & quit -> Mayor's report with a local summary; the game is torn down.
    await act(async () => {
      c.handle.out.emit("event", { kind: "disaster_end", disaster: "tornado" });
    });
    await act(async () => button("Save & quit")!.click());
    await waitFor(() => cityStore.getState().screen === "report");
    await waitFor(() => text().includes("Mayor's report"));
    await waitFor(() => !!cityStore.getState().report?.summary);
    await waitFor(() => c.destroyed);
    const report = cityStore.getState().report!;
    expect(report).toMatchObject({ cityId, day: 3, population: 1234, disastersSurvived: 1, saved: true, summarySource: "local" });
    expect(text()).toContain(report.summary!);
    expect(report.highlights.some((h) => h.includes("Twister"))).toBe(true);

    // Continue -> the same city resumes from its save; remembered landmark models are re-sent once it is ready.
    const key2 = `bimpee.city.save.${cityId}`;
    const stored = JSON.parse(localStorage.getItem(key2)!) as { landmarks?: Record<string, string> }[];
    stored[0]!.landmarks = { [spec.landmarks[0]!.id]: "/api/city/models/abc.glb" };
    localStorage.setItem(key2, JSON.stringify(stored));
    await act(async () => button("Continue")!.click());
    await waitFor(() => cities.length === 2);
    expect(cities[1]!.opts).toMatchObject({ cityId, save: `SAVE:${cityId}:0` });
    expect(cities[1]!.received.some((r) => r.k === "landmark_model")).toBe(false);

    // Browser back to the hub tears the city down (autosaving on the way out).
    await act(async () => {
      cities[1]!.handle.out.emit("ready");
      cities[1]!.handle.out.emit("hud", hud({ day: 5 }));
    });
    expect(cities[1]!.received.find((r) => r.k === "landmark_model")?.p).toEqual({ id: spec.landmarks[0]!.id, url: "/api/city/models/abc.glb" });
    await act(async () => {
      history.replaceState(null, "", "#/");
      window.dispatchEvent(new HashChangeEvent("hashchange"));
    });
    await waitFor(() => cities[1]!.destroyed);
    await waitFor(() => text().includes("Found a city") || text().includes("Continue"));
    expect(cityStore.getState().screen).toBe("title");
    const latest = JSON.parse(localStorage.getItem(`bimpee.city.save.${cityId}`)!) as { day: number }[];
    expect(latest[0]!.day).toBe(5);
    // Hub shows the city's continue line.
    await waitFor(() => text().includes(`${spec.name} · Day 5`));
  }, 30_000);
});
