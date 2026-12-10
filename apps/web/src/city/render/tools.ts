import { BUILD_CATALOG, ZONES, type BuildKind, type CityCommand, type Zone } from "@bimpee/shared/city";
import type { CityTool, TileInspection } from "../contract";
import { TileFlag, TileKind } from "../sim/protocol";
import type { PointerSink } from "./camera";
import { HS, TILE, type HeightField } from "./coords";
import { lPath, previewBuild, previewBulldoze, previewDisaster, previewLandmark, previewRoad, previewZone, disasterRadius, type GridView, type Preview } from "./validity";

export const SANDBOX_STRENGTH = 0.6;
const ZONE_NAMES: Zone[] = [...ZONES];

export interface ToolHost {
  grid(): GridView | null;
  field(): HeightField | null;
  pick(sx: number, sy: number): { fx: number; fy: number } | null;
  send(cmd: CityCommand): void;
  preview(p: { valid: boolean; cost: number; label: string } | null): void;
  inspect(i: TileInspection | null): void;
  /** tool mask changed (tile index -> 0 none, 1 ok, 2 bad, 3 hover) */
  mask(m: Uint8Array): void;
  reticle(x: number, z: number, r: number, on: boolean): void;
  /** ghost model for build / landmark (null hides) */
  ghost(spec: { kind: "build" | "landmark"; id: string; x: number; y: number; size: number; rot: number; valid: boolean } | null): void;
}

/**
 * Interprets pointer input for the shell's active tool: hover highlight,
 * road straight/L drags, zone/bulldoze rectangles, build/landmark ghosts
 * with R to rotate, disaster reticle, inspect clicks. Validity mirrors the
 * sim (validity.ts); the sim's command_result stays authoritative.
 */
export class ToolController implements PointerSink {
  tool: CityTool = { kind: "inspect" };
  rot = 2;
  private hoverT: { x: number; y: number } | null = null;
  private dragFrom: { x: number; y: number } | null = null;
  private dragTo: { x: number; y: number } | null = null;
  private maskBuf: Uint8Array = new Uint8Array(0);
  private lastPreview = "";
  /** pollution / land value arrays for inspection (set by the view on each tiles message) */
  readonly extra: { pollution: Uint8Array | null; landValue: Uint8Array | null } = { pollution: null, landValue: null };

  constructor(private readonly host: ToolHost) {}

  setTool(t: CityTool) {
    this.tool = t;
    this.dragFrom = null;
    this.dragTo = null;
    this.refresh();
  }

  usesLeft() {
    return this.tool.kind !== "inspect";
  }

  private tileAt(sx: number, sy: number) {
    const p = this.host.pick(sx, sy);
    if (!p) return null;
    return { x: Math.floor(p.fx), y: Math.floor(p.fy) };
  }

  /** top-left of a size x size footprint centred under the cursor */
  private footprintAt(t: { x: number; y: number }, size: number) {
    const off = Math.floor((size - 1) / 2);
    return { x: t.x - off, y: t.y - off };
  }

  hover(sx: number, sy: number) {
    const t = this.tileAt(sx, sy);
    if (t?.x === this.hoverT?.x && t?.y === this.hoverT?.y) return;
    this.hoverT = t;
    if (!this.dragFrom) this.refresh();
  }

  leave() {
    if (this.dragFrom) return;
    this.hoverT = null;
    this.refresh();
  }

  down(sx: number, sy: number) {
    const t = this.tileAt(sx, sy);
    if (!t) return;
    this.hoverT = t;
    const k = this.tool.kind;
    if (k === "road" || k === "zone" || k === "bulldoze") {
      this.dragFrom = t;
      this.dragTo = t;
    }
    this.refresh();
  }

  move(sx: number, sy: number) {
    const t = this.tileAt(sx, sy);
    if (!t) return;
    this.hoverT = t;
    if (this.dragFrom) this.dragTo = t;
    this.refresh();
  }

  up(sx: number, sy: number) {
    const t = this.tileAt(sx, sy) ?? this.dragTo ?? this.hoverT;
    const k = this.tool.kind;
    if (this.dragFrom && t) {
      const a = this.dragFrom;
      if (k === "road") {
        const path = a.x === t.x && a.y === t.y ? ([[a.x, a.y], [t.x, t.y]] as [number, number][]) : lPath(a.x, a.y, t.x, t.y);
        this.host.send({ type: "road", path });
      } else if (k === "zone" && this.tool.kind === "zone") this.host.send({ type: "zone", zone: this.tool.zone, x0: a.x, y0: a.y, x1: t.x, y1: t.y });
      else if (k === "bulldoze") this.host.send({ type: "bulldoze", x0: a.x, y0: a.y, x1: t.x, y1: t.y });
      this.dragFrom = null;
      this.dragTo = null;
      this.refresh();
      return;
    }
    this.click(sx, sy);
  }

  click(sx: number, sy: number) {
    const t = this.tileAt(sx, sy) ?? this.hoverT;
    if (!t) {
      if (this.tool.kind === "inspect") this.host.inspect(null);
      return;
    }
    const tool = this.tool;
    switch (tool.kind) {
      case "inspect":
        this.host.inspect(this.inspectAt(t.x, t.y));
        break;
      case "build": {
        const size = buildSize(tool.build);
        const f = this.footprintAt(t, size);
        this.host.send({ type: "build", kind: tool.build, x: f.x, y: f.y, rot: this.rot });
        break;
      }
      case "landmark": {
        const lm = this.host.grid()?.landmarks.find((l) => l.id === tool.id);
        const f = this.footprintAt(t, lm?.footprint ?? 1);
        this.host.send({ type: "landmark", id: tool.id, x: f.x, y: f.y });
        break;
      }
      case "disaster":
        this.host.send({ type: "sandbox_disaster", kind: tool.disaster, x: t.x, y: t.y, strength: SANDBOX_STRENGTH });
        break;
      default:
        break;
    }
  }

  cancel() {
    this.dragFrom = null;
    this.dragTo = null;
    this.refresh();
  }

  key(code: string): boolean {
    if (code === "KeyR" && (this.tool.kind === "build" || this.tool.kind === "landmark")) {
      this.rot = (this.rot + 1) & 3;
      this.refresh();
      return true;
    }
    if (code === "Escape" && this.dragFrom) {
      this.cancel();
      return true;
    }
    return false;
  }

  /** recompute highlight, ghost and preview (also after every tiles update) */
  refresh() {
    const g = this.host.grid();
    if (!g) return;
    const n = g.size * g.size;
    if (this.maskBuf.length !== n) this.maskBuf = new Uint8Array(n);
    const mask = this.maskBuf;
    mask.fill(0);
    let pv: Preview | null = null;
    let ghost: Parameters<ToolHost["ghost"]>[0] = null;
    let ret = false;
    const t = this.hoverT;
    const tool = this.tool;
    if (t && t.x >= 0 && t.y >= 0 && t.x < g.size && t.y < g.size) {
      switch (tool.kind) {
        case "inspect":
          mask[t.y * g.size + t.x] = 3;
          break;
        case "road": {
          const a = this.dragFrom ?? t;
          const b = this.dragTo ?? t;
          pv = previewRoad(g, a.x === b.x && a.y === b.y ? [[a.x, a.y], [b.x, b.y]] : lPath(a.x, a.y, b.x, b.y));
          break;
        }
        case "zone": {
          const a = this.dragFrom ?? t;
          const b = this.dragTo ?? t;
          pv = previewZone(g, tool.zone, a.x, a.y, b.x, b.y);
          break;
        }
        case "bulldoze": {
          const a = this.dragFrom ?? t;
          const b = this.dragTo ?? t;
          pv = previewBulldoze(g, a.x, a.y, b.x, b.y);
          break;
        }
        case "build": {
          const size = buildSize(tool.build);
          const f = this.footprintAt(t, size);
          pv = previewBuild(g, tool.build, f.x, f.y);
          ghost = { kind: "build", id: tool.build, x: f.x, y: f.y, size, rot: this.rot, valid: pv.valid };
          break;
        }
        case "landmark": {
          const lm = g.landmarks.find((l) => l.id === tool.id);
          const size = lm?.footprint ?? 1;
          const f = this.footprintAt(t, size);
          pv = previewLandmark(g, tool.id, f.x, f.y);
          ghost = { kind: "landmark", id: tool.id, x: f.x, y: f.y, size, rot: 0, valid: pv.valid };
          break;
        }
        case "disaster": {
          pv = previewDisaster(g, tool.disaster, t.x, t.y);
          const field = this.host.field();
          const r = disasterRadius(tool.disaster, SANDBOX_STRENGTH);
          if (field) this.host.reticle((t.x + 0.5) * TILE, (t.y + 0.5) * TILE, r * TILE, true);
          ret = true;
          break;
        }
      }
      if (pv) {
        const bad = new Set(pv.bad);
        for (const i of pv.tiles) mask[i] = bad.has(i) || (!pv.valid && pv.bad.length === 0) ? 2 : 1;
      }
    }
    if (!ret) this.host.reticle(0, 0, 0, false);
    this.host.mask(mask);
    this.host.ghost(ghost);
    const key = pv ? `${pv.valid}|${pv.cost}|${pv.label}` : "";
    if (key !== this.lastPreview) {
      this.lastPreview = key;
      this.host.preview(pv ? { valid: pv.valid, cost: pv.cost, label: pv.label } : null);
    }
  }

  inspectAt(x: number, y: number): TileInspection | null {
    const g = this.host.grid();
    if (!g || x < 0 || y < 0 || x >= g.size || y >= g.size) return null;
    const i = y * g.size + x;
    const k = g.kind[i]!;
    const terrain = k === TileKind.Water ? "water" : k === TileKind.Road ? (g.terrainWater[i] ? "bridge" : "road") : k === TileKind.Forest ? "forest" : k === TileKind.Building ? "building" : g.flags[i]! & TileFlag.Rubble ? "rubble" : "land";
    const bid = g.building[i]!;
    const z = g.zone[i]!;
    return {
      x,
      y,
      terrain,
      zone: z ? (ZONE_NAMES[z - 1] ?? null) : null,
      building: bid ? (g.buildings.get(bid - 1) ?? null) : null,
      powered: !!(g.flags[i]! & TileFlag.Powered),
      watered: !!(g.flags[i]! & TileFlag.Watered),
      pollution: (this.extra.pollution?.[i] ?? 0) / 255,
      landValue: (this.extra.landValue?.[i] ?? 0) / 255,
    };
  }
}


function buildSize(kind: string): number {
  return BUILD_CATALOG[kind as BuildKind]?.size ?? 1;
}

/** ground y for a ghost footprint */
export function ghostY(field: HeightField, x: number, y: number, size: number): number {
  let s = 0;
  let n = 0;
  for (let dy = 0; dy <= size; dy++)
    for (let dx = 0; dx <= size; dx++) {
      s += field.vh(x + dx, y + dy);
      n++;
    }
  return (s / n) * HS;
}

