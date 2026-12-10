import { describe, expect, it } from "vitest";
import { BUILD_CATALOG } from "@bimpee/shared/city";
import { speedForKey, toolForKey, toolId, toolItems, toolTooltip } from "./toolbar";
import { spec } from "./test/helpers";

const items = toolItems(spec);

describe("toolbar -> CityTool mapping", () => {
  it("lists every tool group with catalogue numbers", () => {
    expect(items.find((i) => i.id === "build:power_coal")).toMatchObject({ cost: BUILD_CATALOG.power_coal.cost, upkeep: 40, size: 2, power: 400 });
    expect(items.filter((i) => i.group === "services")).toHaveLength(10);
    expect(items.filter((i) => i.group === "disasters")).toHaveLength(6);
    expect(items.filter((i) => i.group === "landmarks").map((i) => i.tool)).toEqual(spec.landmarks.map((l) => ({ kind: "landmark", id: l.id })));
  });

  it("maps single keys to tools", () => {
    const insp = { kind: "inspect" } as const;
    expect(toolForKey("r", insp, items)).toEqual({ kind: "road" });
    expect(toolForKey("Z", insp, items)).toEqual({ kind: "zone", zone: "residential" });
    expect(toolForKey("x", insp, items)).toEqual({ kind: "zone", zone: "commercial" });
    expect(toolForKey("c", insp, items)).toEqual({ kind: "zone", zone: "industrial" });
    expect(toolForKey("v", insp, items)).toEqual({ kind: "zone", zone: null });
    expect(toolForKey("b", { kind: "road" }, items)).toEqual({ kind: "bulldoze" });
    expect(toolForKey("i", { kind: "road" }, items)).toEqual({ kind: "inspect" });
    expect(toolForKey("q", insp, items)).toBeNull();
  });

  it("cycles through services, landmarks and god powers", () => {
    let t = toolForKey("s", { kind: "road" }, items)!;
    expect(t).toEqual({ kind: "build", build: "power_coal" });
    t = toolForKey("s", t, items)!;
    expect(t).toEqual({ kind: "build", build: "power_wind" });
    for (let i = 0; i < 8; i++) t = toolForKey("s", t, items)!;
    expect(t).toEqual({ kind: "build", build: "park" });
    expect(toolForKey("s", t, items)).toEqual({ kind: "build", build: "power_coal" });
    expect(toolForKey("g", { kind: "inspect" }, items)).toEqual({ kind: "disaster", disaster: "earthquake" });
    expect(toolForKey("g", { kind: "disaster", disaster: "earthquake" }, items)).toEqual({ kind: "disaster", disaster: "tornado" });
    expect(toolForKey("l", { kind: "inspect" }, items)).toEqual({ kind: "landmark", id: spec.landmarks[0]!.id });
  });

  it("gives stable ids and informative tooltips", () => {
    expect(toolId({ kind: "zone", zone: null })).toBe("zone:none");
    expect(toolId({ kind: "build", build: "school" })).toBe("build:school");
    const tip = toolTooltip(items.find((i) => i.id === "build:fire_station")!);
    expect(tip).toContain("$1,500");
    expect(tip).toContain("upkeep $20/day");
    expect(tip).toContain("radius 12");
    expect(toolTooltip(items.find((i) => i.id === "road")!)).toContain("$10/tile");
  });

  it("maps Space/1/2/3 to speeds, remembering the last running speed", () => {
    expect(speedForKey(" ", 2, 2)).toBe(0);
    expect(speedForKey(" ", 0, 4)).toBe(4);
    expect(speedForKey("1", 0, 1)).toBe(1);
    expect(speedForKey("2", 1, 1)).toBe(2);
    expect(speedForKey("3", 1, 1)).toBe(4);
    expect(speedForKey("4", 1, 1)).toBeNull();
  });
});
