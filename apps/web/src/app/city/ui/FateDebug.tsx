import { motion } from "motion/react";
import { Brain, ChevronDown, ChevronUp, LoaderCircle, X } from "lucide-react";
import { useState } from "react";
import { CITY_TOOL_COLORS, describeCityDirective } from "../describe";
import type { FateSource } from "../fateLoop";
import { cityPlayStore, useCityPlay, type FateLogEntry } from "../store";

const SOURCE: Record<FateSource, { label: string; color: string }> = {
  claude: { label: "claude", color: "var(--boon)" },
  local: { label: "local", color: "var(--neon-sun)" },
  fallback: { label: "fallback", color: "#ff8a3d" },
};

/** Fate's decisions, live (toggle with `). Styled after the roguelite's director HUD. */
export function FateDebug() {
  const [collapsed, setCollapsed] = useState(false);
  const log = useCityPlay((s) => s.fateLog);
  const stats = useCityPlay((s) => s.fateStats);
  const tel = useCityPlay((s) => s.telemetry);
  const last = log[0];
  return (
    <motion.aside
      className="pointer-events-auto flex max-h-full min-h-0 w-[min(92vw,330px)] flex-col overflow-hidden rounded-2xl border border-white/12 bg-[rgb(8_3_24/0.86)] font-mono text-[11px] shadow-2xl backdrop-blur-md"
      initial={{ opacity: 0, x: -30 }}
      animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, x: -30 }}
      aria-label="Fate debug HUD"
    >
      <header className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <Brain className="size-4 text-pink" aria-hidden="true" />
        <span className="font-display text-[11px] font-black uppercase tracking-[0.2em]">Fate</span>
        {stats.inFlight && <LoaderCircle className="size-3.5 animate-spin text-accent-text motion-reduce:animate-none" aria-label="request in flight" />}
        <span className="ml-auto flex items-center gap-1">
          {last && (
            <span className="chip !py-0" style={{ color: SOURCE[last.source].color }} title={last.model}>
              {last.model.length > 18 ? `${last.model.slice(0, 17)}…` : last.model}
            </span>
          )}
          <button type="button" className="rounded p-1 text-muted hover:text-text" onClick={() => setCollapsed((c) => !c)} aria-label={collapsed ? "Expand" : "Collapse"} aria-expanded={!collapsed}>
            {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
          </button>
          <button type="button" className="rounded p-1 text-muted hover:text-text" onClick={() => cityPlayStore.getState().patch({ debugOpen: false })} aria-label="Close Fate HUD">
            <X className="size-3.5" />
          </button>
        </span>
      </header>
      <div className="flex flex-wrap gap-x-3 gap-y-1 px-3 py-2 text-[10px] text-muted">
        <span>calls {stats.requests}</span>
        <span>fallbacks {stats.fallbacks}</span>
        <span title="days skipped because a call was still in flight">skipped {stats.dropped}</span>
        {tel && (
          <>
            <span>day {tel.day}</span>
            <span>congestion {Math.round(tel.trafficCongestion * 100)}%</span>
            <span>unemployment {Math.round(tel.unemployment * 100)}%</span>
            <span>pollution {Math.round(tel.pollution * 100)}%</span>
          </>
        )}
      </div>
      {!collapsed && (
        <ol className="thin-scroll flex min-h-0 flex-col gap-2 overflow-y-auto border-t border-white/10 px-3 py-2" aria-label="Fate decisions">
          {log.length === 0 && <li className="py-3 text-center text-muted">Fate is watching. First decision at the end of day 1.</li>}
          {log.map((e) => (
            <Entry key={e.id} e={e} />
          ))}
        </ol>
      )}
    </motion.aside>
  );
}

function Entry({ e }: { e: FateLogEntry }) {
  const [open, setOpen] = useState(false);
  const src = SOURCE[e.source];
  return (
    <li className="rounded-lg border border-white/8 bg-white/[0.02] p-2">
      <div className="flex items-center gap-2">
        <span className="text-muted">day {e.day}</span>
        <span className="font-bold" style={{ color: src.color }}>
          {src.label}
        </span>
        <span className="truncate text-muted" title={e.model}>
          {e.model}
        </span>
        <span className="ml-auto shrink-0 text-muted">{Math.round(e.latencyMs)}ms</span>
      </div>
      {e.note && <p className="mt-0.5 text-[10px] text-sun">{e.note}</p>}
      {e.reasoning && (
        <button type="button" className={`mt-1 block w-full text-left text-text/80 ${open ? "" : "line-clamp-2"}`} onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          {e.reasoning}
        </button>
      )}
      {e.directives.length > 0 ? (
        <ul className="mt-1.5 flex flex-col gap-1">
          {e.directives.map((d, i) => (
            <li key={i} className="flex items-start gap-1.5">
              <span className="shrink-0 font-bold" style={{ color: CITY_TOOL_COLORS[d.tool] }}>
                {d.tool}
              </span>
              <span className="min-w-0 break-words text-muted">{describeCityDirective(d)}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-1 text-[10px] text-muted">no directives: the city breathes</p>
      )}
    </li>
  );
}
