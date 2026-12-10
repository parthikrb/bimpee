import { BUILD_CATALOG, DISASTERS, type BuildKind, type CitySpec, type Disaster } from "@bimpee/shared/city";
import type { CityTool } from "../../city/contract";

/**
 * The build toolbar as data: every tool, its group, shortcut and catalogue
 * numbers. Pure, so the key -> tool mapping is unit tested.
 *
 * Shortcuts: I inspect, R road, Z/X/C zone residential/commercial/industrial,
 * V unzone, B bulldoze, S cycles services, L cycles landmarks, G cycles god
 * powers (sandbox disasters). Space and 1/2/3 are speed; Esc and ` are menus.
 */

export type ToolGroup = "basic" | "zones" | "services" | "landmarks" | "disasters";

export interface ToolItem {
  id: string;
  group: ToolGroup;
  label: string;
  /** single-key shortcut (lowercase), shared by every item of a cycling group */
  key: string;
  tool: CityTool;
  cost?: number;
  upkeep?: number;
  radius?: number;
  size?: number;
  power?: number;
  water?: number;
  description?: string;
}

export const SERVICE_KINDS: Exclude<BuildKind, "road">[] = [
  "power_coal",
  "power_wind",
  "power_solar",
  "water_tower",
  "water_pump",
  "fire_station",
  "police",
  "clinic",
  "school",
  "park",
];

export const DISASTER_LABEL: Record<Disaster, string> = {
  earthquake: "Earthquake",
  tornado: "Tornado",
  flood: "Flood",
  meteor: "Meteor",
  fire: "Fire",
  blackout: "Blackout",
};

/** Stable identity of a tool (for highlighting and equality). */
export function toolId(t: CityTool): string {
  switch (t.kind) {
    case "inspect":
    case "road":
    case "bulldoze":
      return t.kind;
    case "zone":
      return `zone:${t.zone ?? "none"}`;
    case "build":
      return `build:${t.build}`;
    case "landmark":
      return `landmark:${t.id}`;
    case "disaster":
      return `disaster:${t.disaster}`;
  }
}

export function toolItems(spec: Pick<CitySpec, "landmarks">): ToolItem[] {
  const road = BUILD_CATALOG.road;
  const items: ToolItem[] = [
    { id: "inspect", group: "basic", label: "Inspect", key: "i", tool: { kind: "inspect" }, description: "Click a tile to inspect it" },
    { id: "road", group: "basic", label: "Road", key: "r", tool: { kind: "road" }, cost: road.cost, upkeep: road.upkeep, size: 1, description: "Drag to lay road (cost per tile)" },
    { id: "zone:residential", group: "zones", label: "Residential", key: "z", tool: { kind: "zone", zone: "residential" }, description: "Homes grow here" },
    { id: "zone:commercial", group: "zones", label: "Commercial", key: "x", tool: { kind: "zone", zone: "commercial" }, description: "Shops and offices" },
    { id: "zone:industrial", group: "zones", label: "Industrial", key: "c", tool: { kind: "zone", zone: "industrial" }, description: "Factories and jobs (pollutes)" },
    { id: "zone:none", group: "zones", label: "Unzone", key: "v", tool: { kind: "zone", zone: null }, description: "Remove zoning" },
    { id: "bulldoze", group: "basic", label: "Bulldoze", key: "b", tool: { kind: "bulldoze" }, description: "Drag to demolish" },
  ];
  for (const k of SERVICE_KINDS) {
    const c = BUILD_CATALOG[k];
    items.push({ id: `build:${k}`, group: "services", label: c.name, key: "s", tool: { kind: "build", build: k }, cost: c.cost, upkeep: c.upkeep, radius: c.radius, size: c.size, power: c.power, water: c.water });
  }
  for (const l of spec.landmarks) {
    items.push({ id: `landmark:${l.id}`, group: "landmarks", label: l.name, key: "l", tool: { kind: "landmark", id: l.id }, cost: l.cost, size: l.footprint, description: `${l.description} (${l.effect})` });
  }
  for (const d of DISASTERS) {
    items.push({ id: `disaster:${d}`, group: "disasters", label: DISASTER_LABEL[d], key: "g", tool: { kind: "disaster", disaster: d }, description: "God power: click the map to summon it" });
  }
  return items;
}

/**
 * Maps a key press to the next tool. Single-item keys select their tool;
 * cycling keys (S, L, G) step through their group, starting at the first
 * item when another group is active. Returns null for unrelated keys.
 */
export function toolForKey(key: string, current: CityTool, items: ToolItem[]): CityTool | null {
  const k = key.toLowerCase();
  const matches = items.filter((i) => i.key === k);
  if (!matches.length) return null;
  if (matches.length === 1) return matches[0]!.tool;
  const idx = matches.findIndex((i) => i.id === toolId(current));
  return matches[(idx + 1) % matches.length]!.tool;
}

const money = (n: number) => `$${new Intl.NumberFormat("en-US").format(Math.round(n))}`;

/** Tooltip text: cost, upkeep, footprint, radius, capacity. */
export function toolTooltip(item: ToolItem): string {
  const parts = [item.label];
  if (item.cost !== undefined) parts.push(item.id === "road" ? `${money(item.cost)}/tile` : money(item.cost));
  if (item.upkeep !== undefined) parts.push(`upkeep ${money(item.upkeep)}/day`);
  if (item.size && item.size > 1) parts.push(`${item.size}×${item.size}`);
  if (item.radius) parts.push(`radius ${item.radius}`);
  if (item.power) parts.push(`+${item.power} power`);
  if (item.water) parts.push(`+${item.water} water`);
  const head = parts.join(" · ");
  const keyHint = `[${item.key.toUpperCase()}${["s", "l", "g"].includes(item.key) ? " cycles" : ""}]`;
  return item.description ? `${head}\n${item.description} ${keyHint}` : `${head} ${keyHint}`;
}

export type Speed = 0 | 1 | 2 | 4;

/** Space toggles pause (remembering the last speed), 1/2/3 pick 1x/2x/4x. */
export function speedForKey(key: string, current: Speed, lastRunning: Exclude<Speed, 0>): Speed | null {
  if (key === " " || key === "Spacebar") return current === 0 ? lastRunning : 0;
  if (key === "1") return 1;
  if (key === "2") return 2;
  if (key === "3") return 4;
  return null;
}
