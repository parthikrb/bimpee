import { motion, useReducedMotion } from "motion/react";
import { ArrowRight, Building2, Swords } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { fmtInt, timeAgo } from "../lib/format";
import { applyPalette } from "../lib/palette";
import { navigate, type Route } from "../router";
import { memorySnippet } from "../services/memory";
import { lastCity, SAVES_CHANGED_EVENT, type LocalSaveMeta } from "../city/savesLocal";
import { useProfile } from "../store/profile";
import { AiBadge } from "../ui/AiBadge";
import { Logo } from "../ui/Logo";
import { NameChip } from "../ui/NameChip";
import { CityArt, WorldsArt } from "./art";

/** The launcher: the Bimpee collection as big cinematic cards. */
export function HubScreen() {
  const memory = useProfile((s) => s.memory);
  const [city, setCity] = useState<LocalSaveMeta | null>(() => lastCity());

  useEffect(() => {
    applyPalette(null);
    // Saves change while another tab plays; refresh when the hub regains focus.
    const refresh = () => setCity(lastCity());
    window.addEventListener("focus", refresh);
    window.addEventListener("storage", refresh);
    // A city saved on the way out finishes after the hub mounts.
    window.addEventListener(SAVES_CHANGED_EVENT, refresh);
    return () => {
      window.removeEventListener("focus", refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener(SAVES_CHANGED_EVENT, refresh);
    };
  }, []);

  const worldsLine = memorySnippet(memory);
  const cityLine = city ? `${city.cityName} · Day ${city.day} · ${fmtInt(city.population)} citizens` : null;

  return (
    <main className="hub-bg relative min-h-dvh overflow-x-hidden">
      <div className="relative z-10 mx-auto flex min-h-dvh max-w-6xl flex-col gap-8 px-4 pb-10 pt-[max(24px,env(safe-area-inset-top))] sm:px-6">
        <header className="flex flex-col items-center gap-3 pt-4 text-center sm:pt-8">
          <Logo />
          <p className="max-w-lg text-balance font-mono text-xs uppercase tracking-[0.28em] text-muted sm:text-sm">Games dreamed up by Claude · Played by you</p>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <AiBadge />
            <NameChip label="Player name" />
          </div>
        </header>

        <nav aria-label="Games" className="grid flex-1 grid-cols-1 gap-5 md:grid-cols-2">
          <GameCard
            route="worlds"
            index={0}
            kicker="3D roguelite"
            title="Worlds"
            icon={<Swords className="size-4" aria-hidden="true" />}
            pitch="Make a wish and Claude forges a world from it. Then survive the AI director, which rewrites the world while you play."
            continueLine={worldsLine}
            emptyLine="No runs yet. Your first world is waiting."
            cta={worldsLine ? "Play again" : "Forge a world"}
            art={<WorldsArt />}
            glow="var(--neon-pink)"
          />
          <GameCard
            route="city"
            index={1}
            kicker="3D city sandbox"
            title="City"
            icon={<Building2 className="size-4" aria-hidden="true" />}
            pitch="Found a city Claude designed for you. Answer to a council that remembers your promises, and survive Fate."
            continueLine={cityLine}
            continueMeta={city ? timeAgo(city.updatedAt) : null}
            emptyLine="No cities yet. Found your first one."
            cta={city ? "Continue" : "Found a city"}
            art={<CityArt />}
            glow="#ffcc4d"
          />
        </nav>

        <footer className="text-center font-mono text-[11px] text-muted">
          One name, one memory, every game. Everything still runs offline with local AI.
        </footer>
      </div>
    </main>
  );
}

function GameCard(props: {
  route: Route;
  index: number;
  kicker: string;
  title: string;
  icon: ReactNode;
  pitch: string;
  continueLine: string | null;
  continueMeta?: string | null;
  emptyLine: string;
  cta: string;
  art: ReactNode;
  glow: string;
}) {
  const reduce = useReducedMotion();
  const headingId = `hub-card-${props.route}`;
  return (
    <motion.a
      href={`#/${props.route}`}
      aria-labelledby={headingId}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        navigate(props.route);
      }}
      className="hub-card group relative flex min-h-[420px] flex-col overflow-hidden rounded-3xl border border-white/12 bg-ink-2/70 text-left no-underline outline-none"
      style={{ "--card-glow": props.glow } as React.CSSProperties}
      initial={reduce ? false : { opacity: 0, y: 24 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.15 + props.index * 0.12, duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
      whileHover={reduce ? undefined : { y: -4 }}
    >
      <div className="relative h-56 shrink-0 overflow-hidden sm:h-64">
        {props.art}
        <div className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[rgb(18_6_52/0.95)] to-transparent" />
        <span className="chip absolute left-3 top-3 !bg-black/40 uppercase backdrop-blur" style={{ color: props.glow }}>
          {props.icon}
          {props.kicker}
        </span>
      </div>
      <div className="flex flex-1 flex-col gap-3 p-5 sm:p-6">
        <h2 id={headingId} className="font-display text-4xl font-black uppercase italic tracking-tight sm:text-5xl">
          <span className="text-muted text-base not-italic tracking-[0.3em] block font-mono font-normal">Bimpee</span>
          <span className="hub-title">{props.title}</span>
        </h2>
        <p className="max-w-md text-sm text-text/85 sm:text-base">{props.pitch}</p>
        <div className="mt-auto flex flex-col gap-3">
          <p className="min-h-5 font-mono text-xs" aria-label="Your progress">
            {props.continueLine ? (
              <>
                <span className="text-accent-text">{props.continueLine}</span>
                {props.continueMeta && <span className="text-muted"> · {props.continueMeta}</span>}
              </>
            ) : (
              <span className="text-muted">{props.emptyLine}</span>
            )}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <AiBadge />
            <span className="btn btn-primary pointer-events-none" aria-hidden="true">
              {props.cta} <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
            </span>
          </div>
        </div>
      </div>
    </motion.a>
  );
}
