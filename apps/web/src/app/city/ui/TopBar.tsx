import { CloudFog, CloudLightning, CloudRain, CloudSun, Droplets, FastForward, Menu, Moon, Pause, Play, Smile, Snowflake, Sun, ThermometerSun, TrendingDown, TrendingUp, Users, Zap } from "lucide-react";
import type { ReactNode } from "react";
import { fmtInt } from "../../lib/format";
import type { CitySession } from "../session";
import { useCityPlay } from "../store";
import type { Speed } from "../toolbar";

const money = (n: number) => `${n < 0 ? "-" : ""}$${fmtInt(Math.abs(n))}`;

function weatherIcon(w: string) {
  const c = "size-4";
  if (/storm|thunder/i.test(w)) return <CloudLightning className={c} aria-hidden="true" />;
  if (/rain/i.test(w)) return <CloudRain className={c} aria-hidden="true" />;
  if (/snow/i.test(w)) return <Snowflake className={c} aria-hidden="true" />;
  if (/heat/i.test(w)) return <ThermometerSun className={c} aria-hidden="true" />;
  if (/fog/i.test(w)) return <CloudFog className={c} aria-hidden="true" />;
  if (/cloud/i.test(w)) return <CloudSun className={c} aria-hidden="true" />;
  return <Sun className={c} aria-hidden="true" />;
}

export function fmtHour(h: number) {
  const hh = Math.floor(((h % 24) + 24) % 24);
  const mm = Math.floor((h - Math.floor(h)) * 60);
  return `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
}

const SPEEDS: { s: Speed; label: string; key: string }[] = [
  { s: 0, label: "Pause", key: "Space" },
  { s: 1, label: "1×", key: "1" },
  { s: 2, label: "2×", key: "2" },
  { s: 4, label: "4×", key: "3" },
];

export function TopBar({ session, cityName, onMenu }: { session: CitySession | null; cityName: string; onMenu: () => void }) {
  const hud = useCityPlay((s) => s.hud);
  const tel = useCityPlay((s) => s.telemetry);
  const day = hud?.day ?? 1;
  const hour = hud?.hour ?? 8;
  const isDay = hour >= 6 && hour < 19;
  const net = (hud?.incomePerDay ?? 0) - (hud?.expensesPerDay ?? 0);
  const speed = hud?.speed ?? 1;

  return (
    <header className="city-glass pointer-events-auto mx-2 mt-[max(8px,env(safe-area-inset-top))] flex items-center gap-1 overflow-x-auto px-2 py-1.5 no-scrollbar" aria-label="City status">
      <button type="button" className="city-btn shrink-0" onClick={onMenu} aria-label="Menu (Esc)" title="Menu (Esc)">
        <Menu className="size-4" />
      </button>
      <div className="flex min-w-0 shrink-0 flex-col pr-2 leading-tight">
        <span className="max-w-[11rem] truncate font-display text-sm font-black uppercase tracking-wide text-accent-text">{cityName}</span>
        <span className="flex items-center gap-1 font-mono text-[11px] text-muted" title={`Weather: ${hud?.weather ?? "clear"}`}>
          {weatherIcon(hud?.weather ?? "clear")}
          <span className="capitalize">{hud?.weather ?? "clear"}</span>
        </span>
      </div>
      <Divider />
      <Stat label="Date" title={isDay ? "Daytime" : "Night"}>
        <span className="flex items-center gap-1">
          {isDay ? <Sun className="size-3.5 text-sun" aria-label="day" /> : <Moon className="size-3.5 text-[#9fb3ff]" aria-label="night" />}
          Day {day} · {fmtHour(hour)}
        </span>
      </Stat>
      <div className="flex shrink-0 items-center gap-0.5 rounded-lg bg-black/25 p-0.5" role="group" aria-label="Game speed">
        {SPEEDS.map(({ s, label, key }) => (
          <button
            key={s}
            type="button"
            className="city-btn !min-h-7 !min-w-8 !px-1.5"
            aria-pressed={speed === s}
            aria-label={`${label} (${key})`}
            title={`${label} (${key})`}
            onClick={() => session?.command({ type: "speed", speed: s })}
          >
            {s === 0 ? <Pause className="size-3.5" /> : s === 1 ? <Play className="size-3.5" /> : s === 2 ? <FastForward className="size-3.5" /> : <span className="font-mono text-[11px] font-bold">4×</span>}
          </button>
        ))}
      </div>
      <Divider />
      <Stat label="Funds" title={`Income ${money(hud?.incomePerDay ?? 0)}/day · expenses ${money(hud?.expensesPerDay ?? 0)}/day`}>
        <span className={`flex items-center gap-1 ${(hud?.funds ?? 0) < 0 ? "text-[var(--bad)]" : ""}`}>
          {money(hud?.funds ?? 0)}
          <span className={`flex items-center text-[11px] ${net >= 0 ? "text-[var(--good)]" : "text-[var(--bad)]"}`}>
            {net >= 0 ? <TrendingUp className="size-3" aria-hidden="true" /> : <TrendingDown className="size-3" aria-hidden="true" />}
            {net >= 0 ? "+" : ""}
            {money(net)}/d
          </span>
        </span>
      </Stat>
      <Stat label="Population">
        <span className="flex items-center gap-1">
          <Users className="size-3.5 text-muted" aria-hidden="true" />
          {fmtInt(hud?.population ?? 0)}
        </span>
      </Stat>
      <Stat label="Happiness">
        <span className="flex items-center gap-1">
          <Smile className="size-3.5 text-muted" aria-hidden="true" />
          <Bar v={hud?.happiness ?? 0.5} color={(hud?.happiness ?? 0.5) < 0.4 ? "var(--bad)" : "var(--good)"} label="happiness" />
          {Math.round((hud?.happiness ?? 0.5) * 100)}%
        </span>
      </Stat>
      <Divider />
      <Demand d={hud?.demand ?? { residential: 0, commercial: 0, industrial: 0 }} />
      <Divider />
      <Supply icon={<Zap className="size-3.5" aria-hidden="true" />} label="Power" s={hud?.power ?? { supply: 0, demand: 0 }} extra={tel ? `${Math.round(tel.power.greenShare * 100)}% green` : undefined} />
      <Supply icon={<Droplets className="size-3.5" aria-hidden="true" />} label="Water" s={hud?.water ?? { supply: 0, demand: 0 }} />
    </header>
  );
}

function Divider() {
  return <span className="mx-1 h-7 w-px shrink-0 bg-white/10" aria-hidden="true" />;
}

function Stat({ label, title, children }: { label: string; title?: string; children: ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col px-1.5 leading-tight" title={title}>
      <span className="city-label !text-[9px]">{label}</span>
      <span className="text-sm font-semibold" aria-label={label}>
        {children}
      </span>
    </div>
  );
}

function Bar({ v, color, label }: { v: number; color: string; label: string }) {
  return (
    <span className="inline-block h-1.5 w-10 overflow-hidden rounded-full bg-white/10" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}>
      <span className="block h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.max(0, Math.min(1, v)) * 100}%`, background: color }} />
    </span>
  );
}

function Demand({ d }: { d: { residential: number; commercial: number; industrial: number } }) {
  const bars: [string, number, string][] = [
    ["R", d.residential, "#3bffb0"],
    ["C", d.commercial, "#4cc9f0"],
    ["I", d.industrial, "#ffd23f"],
  ];
  return (
    <div className="flex shrink-0 items-end gap-1 px-1" role="group" aria-label="Zone demand" title="Residential / commercial / industrial demand">
      {bars.map(([k, v, c]) => {
        const val = Math.max(-1, Math.min(1, v));
        return (
          <div key={k} className="flex flex-col items-center" aria-label={`${k} demand ${Math.round(val * 100)}%`} role="meter" aria-valuemin={-100} aria-valuemax={100} aria-valuenow={Math.round(val * 100)}>
            <div className="relative h-7 w-2.5 overflow-hidden rounded-sm bg-white/10">
              <span className="absolute inset-x-0 top-1/2 h-px bg-white/30" />
              <span
                className="absolute inset-x-0 transition-all duration-500"
                style={val >= 0 ? { bottom: "50%", height: `${val * 50}%`, background: c } : { top: "50%", height: `${-val * 50}%`, background: "var(--bad)" }}
              />
            </div>
            <span className="font-mono text-[9px] text-muted">{k}</span>
          </div>
        );
      })}
    </div>
  );
}

function Supply({ icon, label, s, extra }: { icon: ReactNode; label: string; s: { supply: number; demand: number }; extra?: string }) {
  const short = s.demand > s.supply;
  const ratio = s.supply > 0 ? Math.min(1, s.demand / s.supply) : s.demand > 0 ? 1 : 0;
  return (
    <div className="flex shrink-0 flex-col px-1.5 leading-tight" title={`${label}: ${fmtInt(s.demand)} used of ${fmtInt(s.supply)}${extra ? ` · ${extra}` : ""}`}>
      <span className={`city-label !text-[9px] ${short ? "!text-[var(--bad)]" : ""}`}>{short ? `${label} short!` : label}</span>
      <span className={`flex items-center gap-1 text-sm font-semibold ${short ? "text-[var(--bad)]" : ""}`}>
        {icon}
        <span
          className="inline-block h-1.5 w-10 overflow-hidden rounded-full bg-white/10"
          role="meter"
          aria-label={`${label} use`}
          aria-valuemin={0}
          aria-valuemax={Math.max(1, Math.round(s.supply))}
          aria-valuenow={Math.round(s.demand)}
        >
          <span className="block h-full rounded-full" style={{ width: `${ratio * 100}%`, background: short ? "var(--bad)" : "var(--city-accent)" }} />
        </span>
        <span className="font-mono text-[11px]">
          {fmtInt(s.demand)}/{fmtInt(s.supply)}
        </span>
      </span>
    </div>
  );
}
