import {
  Activity,
  ChevronUp,
  Droplet,
  Eraser,
  Factory,
  FireExtinguisher,
  Flame,
  GraduationCap,
  HeartPulse,
  House,
  Landmark,
  Layers,
  MousePointer2,
  Orbit,
  Percent,
  Route,
  Shield,
  Shovel,
  Store,
  SunMedium,
  Tornado,
  Trees,
  Waves,
  Wind,
  Zap,
  ZapOff,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { CitySpec } from "@bimpee/shared/city";
import { useCity, useCityPlay, type Overlay } from "../store";
import type { CitySession } from "../session";
import { toolId, toolItems, toolTooltip, type ToolGroup, type ToolItem } from "../toolbar";
import { ModelBadge } from "../screens/Founding";

const ICONS: Record<string, LucideIcon> = {
  inspect: MousePointer2,
  road: Route,
  "zone:residential": House,
  "zone:commercial": Store,
  "zone:industrial": Factory,
  "zone:none": Eraser,
  bulldoze: Shovel,
  "build:power_coal": Flame,
  "build:power_wind": Wind,
  "build:power_solar": SunMedium,
  "build:water_tower": Droplet,
  "build:water_pump": Waves,
  "build:fire_station": FireExtinguisher,
  "build:police": Shield,
  "build:clinic": HeartPulse,
  "build:school": GraduationCap,
  "build:park": Trees,
  "disaster:earthquake": Activity,
  "disaster:tornado": Tornado,
  "disaster:flood": Waves,
  "disaster:meteor": Orbit,
  "disaster:fire": Flame,
  "disaster:blackout": ZapOff,
};

const ZONE_COLORS: Record<string, string> = { "zone:residential": "#3bffb0", "zone:commercial": "#4cc9f0", "zone:industrial": "#ffd23f" };

const GROUPS: { g: Exclude<ToolGroup, "basic" | "zones">; label: string; key: string; icon: LucideIcon }[] = [
  { g: "services", label: "Services", key: "S", icon: Zap },
  { g: "landmarks", label: "Landmarks", key: "L", icon: Landmark },
  { g: "disasters", label: "God powers", key: "G", icon: Tornado },
];

const OVERLAYS: { o: Overlay; label: string }[] = [
  { o: "none", label: "None" },
  { o: "power", label: "Power" },
  { o: "water", label: "Water" },
  { o: "pollution", label: "Pollution" },
  { o: "land_value", label: "Land value" },
  { o: "traffic", label: "Traffic" },
];

export function Toolbar({ session, spec }: { session: CitySession | null; spec: CitySpec }) {
  const tool = useCityPlay((s) => s.tool);
  const items = useMemo(() => toolItems(spec), [spec]);
  const activeId = toolId(tool);
  const activeItem = items.find((i) => i.id === activeId);
  const [open, setOpen] = useState<ToolGroup | null>(null);
  const [overlayOpen, setOverlayOpen] = useState(false);

  // Picking a tool from a group via keyboard opens that group's drawer.
  useEffect(() => {
    if (activeItem && (activeItem.group === "services" || activeItem.group === "landmarks" || activeItem.group === "disasters")) setOpen(activeItem.group);
  }, [activeItem]);

  const pick = (it: ToolItem) => session?.setTool(it.tool);
  const main = items.filter((i) => i.group === "basic" || i.group === "zones");
  const order = ["inspect", "road", "zone:residential", "zone:commercial", "zone:industrial", "zone:none", "bulldoze"];
  main.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
  const drawer = open ? items.filter((i) => i.group === open) : [];

  return (
    <div className="pointer-events-none flex w-full flex-col items-center gap-1.5 px-2 pb-[max(8px,env(safe-area-inset-bottom))]">
      {open && (
        <div className="city-glass pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto p-1.5 no-scrollbar" role="toolbar" aria-label={GROUPS.find((g) => g.g === open)?.label}>
          {open === "disasters" && <span className="city-label shrink-0 px-1.5 !text-[var(--bad)]">God powers · sandbox</span>}
          {open === "landmarks" && drawer.length === 0 && <span className="px-2 text-xs text-muted">This city has no landmarks.</span>}
          {drawer.map((it) => (
            <ToolButton key={it.id} it={it} active={it.id === activeId} onPick={pick} danger={open === "disasters"} />
          ))}
        </div>
      )}
      <div className="city-glass pointer-events-auto flex max-w-full items-center gap-1 overflow-x-auto p-1.5 no-scrollbar" role="toolbar" aria-label="Build tools">
        {main.map((it) => (
          <ToolButton key={it.id} it={it} active={it.id === activeId} onPick={pick} />
        ))}
        <span className="mx-0.5 h-7 w-px shrink-0 bg-white/10" aria-hidden="true" />
        {GROUPS.map(({ g, label, key, icon: Icon }) => (
          <button
            key={g}
            type="button"
            className="city-btn shrink-0 gap-1"
            data-active={open === g || activeItem?.group === g}
            data-danger={g === "disasters"}
            aria-expanded={open === g}
            title={`${label} [${key} cycles]`}
            onClick={() => setOpen((o) => (o === g ? null : g))}
          >
            <Icon className={`size-4 ${g === "disasters" ? "text-[var(--bad)]" : ""}`} aria-hidden="true" />
            <span className="hidden text-xs sm:inline">{label}</span>
            <ChevronUp className={`size-3 transition-transform ${open === g ? "" : "rotate-180"}`} aria-hidden="true" />
          </button>
        ))}
        <span className="mx-0.5 h-7 w-px shrink-0 bg-white/10" aria-hidden="true" />
        <TaxSlider session={session} />
        <div className="relative shrink-0">
          <button type="button" className="city-btn" aria-expanded={overlayOpen} aria-label="Data overlay" title="Data overlay" onClick={() => setOverlayOpen((o) => !o)}>
            <Layers className="size-4" aria-hidden="true" />
          </button>
          {overlayOpen && <OverlayMenu session={session} onClose={() => setOverlayOpen(false)} />}
        </div>
      </div>
    </div>
  );
}

function ToolButton({ it, active, onPick, danger }: { it: ToolItem; active: boolean; onPick: (it: ToolItem) => void; danger?: boolean }) {
  const models = useCity((s) => s.landmarkModels);
  const Icon = ICONS[it.id] ?? Landmark;
  const tip = toolTooltip(it);
  const zoneColor = ZONE_COLORS[it.id];
  const lmId = it.tool.kind === "landmark" ? it.tool.id : null;
  return (
    <button
      type="button"
      className="city-btn group relative shrink-0 flex-col !gap-0 !px-2 !py-1"
      aria-pressed={active}
      data-danger={danger}
      aria-label={tip.split("\n")[0]}
      title={tip}
      onClick={() => onPick(it)}
    >
      <Icon className="size-[18px]" style={zoneColor ? { color: zoneColor } : danger ? { color: "var(--bad)" } : undefined} aria-hidden="true" />
      <span className="max-w-[5.5rem] truncate text-[10px] font-medium leading-tight text-text/80">{it.label}</span>
      <span className="pointer-events-none absolute -top-1 right-0.5 font-mono text-[8px] text-muted">{it.key.toUpperCase()}</span>
      {lmId && (
        <span className="absolute -bottom-1 left-1/2 -translate-x-1/2 scale-75">
          <ModelBadge state={models[lmId]} />
        </span>
      )}
    </button>
  );
}

function TaxSlider({ session }: { session: CitySession | null }) {
  const hudRate = useCityPlay((s) => s.hud?.taxRate ?? null);
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearTimeout(timer.current);
  }, []);
  const rate = draft ?? hudRate ?? 0.09;
  return (
    <label className="flex shrink-0 items-center gap-1.5 px-1.5" title="City tax rate">
      <Percent className="size-3.5 text-muted" aria-hidden="true" />
      <span className="city-label !text-[9px]">Tax</span>
      <input
        type="range"
        min={0}
        max={20}
        step={1}
        value={Math.round(rate * 100)}
        aria-label="Tax rate"
        aria-valuetext={`${Math.round(rate * 100)} percent`}
        className="w-20 accent-[var(--city-accent)]"
        onChange={(e) => {
          const r = Number(e.target.value) / 100;
          setDraft(r);
          if (timer.current) clearTimeout(timer.current);
          timer.current = setTimeout(() => {
            session?.command({ type: "tax", rate: r });
            setDraft(null);
          }, 180);
        }}
      />
      <span className="w-7 font-mono text-xs">{Math.round(rate * 100)}%</span>
    </label>
  );
}

function OverlayMenu({ session, onClose }: { session: CitySession | null; onClose: () => void }) {
  const overlay = useCityPlay((s) => s.overlay);
  return (
    <div className="city-glass absolute bottom-full right-0 mb-2 flex w-36 flex-col p-1" role="menu" aria-label="Data overlay">
      {OVERLAYS.map(({ o, label }) => (
        <button
          key={o}
          type="button"
          role="menuitemradio"
          aria-checked={overlay === o}
          className="city-btn justify-start"
          data-active={overlay === o}
          onClick={() => {
            session?.setOverlay(o);
            onClose();
          }}
        >
          {label}
        </button>
      ))}
    </div>
  );
}
