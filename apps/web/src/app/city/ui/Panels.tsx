import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, ChevronUp, Crosshair, Droplets, Target, X, Zap } from "lucide-react";
import { fmtInt, humanize } from "../../lib/format";
import type { CitySession } from "../session";
import { cityPlayStore, useCityPlay, type CityPlayState } from "../store";

/** Tile inspector (for `inspect` events). */
export function Inspector({ session }: { session: CitySession | null }) {
  const i = useCityPlay((s) => s.inspect);
  if (!i) return null;
  const b = i.building;
  return (
    <section className="city-glass pointer-events-auto flex w-[min(92vw,260px)] flex-col gap-2 p-3 text-sm" aria-label="Inspector">
      <header className="flex items-center gap-2">
        <h2 className="city-label flex-1">
          Tile {i.x}, {i.y}
        </h2>
        <button type="button" className="city-btn !min-h-7 !min-w-7 !p-0" aria-label="Focus camera here" title="Focus camera" onClick={() => session?.focus(i.x, i.y)}>
          <Crosshair className="size-3.5" />
        </button>
        <button type="button" className="city-btn !min-h-7 !min-w-7 !p-0" aria-label="Close inspector" onClick={() => cityPlayStore.getState().patch({ inspect: null })}>
          <X className="size-3.5" />
        </button>
      </header>
      <p className="font-semibold capitalize">
        {b ? `${humanize(b.type === "res" ? "residential" : b.type === "com" ? "commercial" : b.type === "ind" ? "industrial" : b.type)}${b.level > 1 ? ` · level ${b.level}` : ""}` : humanize(i.terrain)}
        {i.zone && <span className="ml-1.5 font-mono text-[10px] uppercase text-muted">{i.zone} zone</span>}
      </p>
      {b && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
          <dt className="text-muted">{b.type === "res" ? "Residents" : "Jobs"}</dt>
          <dd className="text-right">{fmtInt(b.occupants)}</dd>
          <dt className="text-muted">Condition</dt>
          <dd className={`text-right ${b.damage > 0.3 ? "text-[var(--bad)]" : ""}`}>{b.onFire ? "on fire!" : b.abandoned ? "abandoned" : `${Math.round((1 - b.damage) * 100)}%`}</dd>
        </dl>
      )}
      <div className="flex gap-3 text-xs">
        <span className={`flex items-center gap-1 ${i.powered ? "text-[var(--good)]" : "text-muted"}`}>
          <Zap className="size-3.5" aria-hidden="true" /> {i.powered ? "powered" : "no power"}
        </span>
        <span className={`flex items-center gap-1 ${i.watered ? "text-[var(--good)]" : "text-muted"}`}>
          <Droplets className="size-3.5" aria-hidden="true" /> {i.watered ? "water" : "no water"}
        </span>
      </div>
      <Meter label="Pollution" v={i.pollution} bad />
      <Meter label="Land value" v={i.landValue} />
    </section>
  );
}

function Meter({ label, v, bad }: { label: string; v: number; bad?: boolean }) {
  const n = Math.max(0, Math.min(1, v > 1 ? v / 255 : v));
  return (
    <div className="text-xs">
      <div className="flex justify-between text-muted">
        <span>{label}</span>
        <span>{Math.round(n * 100)}%</span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-white/10" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(n * 100)}>
        <div className="h-full rounded-full" style={{ width: `${n * 100}%`, background: bad ? "var(--bad)" : "var(--city-accent)" }} />
      </div>
    </div>
  );
}

const NO_GOALS: NonNullable<CityPlayState["hud"]>["goals"] = [];

export function GoalsPanel() {
  const open = useCityPlay((s) => s.panels.goals);
  const goals = useCityPlay((s) => s.hud?.goals ?? NO_GOALS);
  const toggle = () => cityPlayStore.setState((s) => ({ panels: { ...s.panels, goals: !s.panels.goals } }));
  return (
    <section className={`city-glass pointer-events-auto flex flex-col p-2.5 ${open ? "w-[min(92vw,300px)]" : "w-auto"}`} aria-label="Goals">
      <header className="flex items-center gap-1.5">
        <Target className="size-3.5 text-accent-text" aria-hidden="true" />
        <h2 className="city-label flex-1">Goals</h2>
        <button type="button" className="city-btn !min-h-6 !min-w-6 !p-0" onClick={toggle} aria-expanded={open} aria-label={open ? "Collapse goals" : "Expand goals"}>
          {open ? <ChevronUp className="size-3.5" /> : <ChevronDown className="size-3.5" />}
        </button>
      </header>
      {open && (
        <ul className="mt-1.5 flex flex-col gap-2">
          {goals.length === 0 && <li className="text-xs text-muted">Goals appear once the city wakes up.</li>}
          {goals.map((g, i) => (
            <li key={i} className="text-xs">
              <div className="flex items-start justify-between gap-2">
                <span className={g.achieved ? "text-[var(--good)]" : ""}>
                  {g.achieved && <Check className="mr-1 inline size-3" aria-hidden="true" />}
                  {g.description}
                </span>
                <span className={`shrink-0 font-mono ${!g.achieved && g.daysLeft <= 3 ? "text-[var(--bad)]" : "text-muted"}`}>{g.achieved ? "done" : `${Math.max(0, g.daysLeft)}d`}</span>
              </div>
              <div className="mt-1 h-1 overflow-hidden rounded-full bg-white/10" role="progressbar" aria-label={g.description} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(g.progress * 100)}>
                <div className="h-full rounded-full transition-[width] duration-500" style={{ width: `${Math.min(1, g.progress) * 100}%`, background: g.achieved ? "var(--good)" : "var(--city-accent)" }} />
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

const TONE: Record<string, string> = { info: "var(--city-accent)", good: "var(--good)", warn: "var(--neon-sun)", danger: "var(--bad)" };

export function Toasts() {
  const toasts = useCityPlay((s) => s.toasts);
  return (
    <div className="pointer-events-none flex w-[min(92vw,360px)] flex-col items-center gap-1.5" role="status" aria-live="polite">
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <motion.div
            key={t.id}
            layout
            initial={{ opacity: 0, y: -10, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6 }}
            className="city-glass w-full border-l-4 px-3 py-2 text-sm"
            style={{ borderLeftColor: TONE[t.tone] }}
          >
            <p className="font-semibold" style={{ color: TONE[t.tone] }}>
              {t.title}
            </p>
            {t.body && <p className="text-xs text-text/85">{t.body}</p>}
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}
