import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ArrowLeft, Check, CircleDashed, Cloud, Dices, Flag, Landmark as LandmarkIcon, LoaderCircle, Mountain, Sparkles, Sun, Target, TriangleAlert } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { Landmark } from "@bimpee/shared/city";
import { fmtInt, humanize } from "../../lib/format";
import { useProfile } from "../../store/profile";
import { ROLE_LABEL } from "../council";
import { cityToTitle, foundCity, newCity } from "../flow";
import type { LandmarkModelState } from "../landmarks";
import { DISASTER_LABEL } from "../toolbar";
import { useCity, type FoundedCity } from "../store";
import { Avatar } from "../ui/Avatar";

export function CityFounding() {
  const founding = useCity((s) => s.founding);
  const wish = useCity((s) => s.wish);
  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-[#070b18]">
      <AnimatePresence mode="wait">
        {founding?.status === "ready" && founding.founded ? (
          <Reveal key={`reveal-${founding.requestId}`} founded={founding.founded} />
        ) : founding?.status === "error" ? (
          <motion.section key="err" className="flex min-h-dvh flex-col items-center justify-center gap-4 px-4 text-center" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
            <h2 className="font-display text-2xl font-black text-danger">The surveyors got lost</h2>
            <p className="max-w-md text-sm text-muted">{founding.error}</p>
            <button type="button" className="btn btn-neon" onClick={() => cityToTitle()}>
              <ArrowLeft className="size-4" aria-hidden="true" /> Back
            </button>
          </motion.section>
        ) : (
          <Surveying key={`survey-${founding?.requestId ?? 0}`} wish={wish} />
        )}
      </AnimatePresence>
    </main>
  );
}

const STEPS = ["Surveying the land", "Charting rivers and coastlines", "Drafting the zoning plan", "Convening the council", "Sketching the landmarks", "Waking Fate"];

function Surveying({ wish }: { wish: string }) {
  const reduce = useReducedMotion();
  const ai = useProfile((s) => s.ai);
  const [step, setStep] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const started = performance.now();
    const a = setInterval(() => setStep((s) => Math.min(STEPS.length - 1, s + 1)), 650);
    const b = setInterval(() => setElapsed((performance.now() - started) / 1000), 100);
    return () => {
      clearInterval(a);
      clearInterval(b);
    };
  }, []);
  return (
    <motion.section
      className="flex min-h-dvh flex-col items-center justify-center gap-8 px-4 text-center"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, scale: 1.04, filter: "blur(8px)" }}
      aria-busy="true"
    >
      <Blueprint animate={!reduce} />
      <div className="flex flex-col items-center gap-2">
        <h2 className="font-display text-2xl font-black uppercase tracking-widest neon-text sm:text-4xl">Founding your city</h2>
        {wish && <p className="max-w-md text-balance text-sm italic text-muted">“{wish}”</p>}
      </div>
      <ol className="flex w-full max-w-xs flex-col gap-1.5 text-left font-mono text-sm" aria-live="polite">
        {STEPS.map((s, i) => (
          <li key={s} className={`flex items-center gap-2 transition-opacity ${i > step ? "opacity-25" : ""}`}>
            {i < step ? (
              <Check className="size-4 text-boon" aria-hidden="true" />
            ) : i === step ? (
              <LoaderCircle className="size-4 animate-spin text-accent-text motion-reduce:animate-none" aria-hidden="true" />
            ) : (
              <CircleDashed className="size-4 text-muted" aria-hidden="true" />
            )}
            {s}…
          </li>
        ))}
      </ol>
      <p className="flex w-full max-w-xs justify-between font-mono text-[11px] text-muted">
        <span>{ai === "online" ? "Claude is planning" : "Local planners"}</span>
        <span>{elapsed.toFixed(1)}s</span>
      </p>
      <button type="button" className="btn btn-ghost" onClick={() => cityToTitle()}>
        <ArrowLeft className="size-4" aria-hidden="true" /> Cancel
      </button>
    </motion.section>
  );
}

/** A blueprint city drawing itself: contour rings, a river, blocks rising. */
function Blueprint({ animate }: { animate: boolean }) {
  const blocks = [
    [70, 40],
    [86, 64],
    [102, 30],
    [118, 80],
    [134, 52],
    [150, 70],
    [166, 36],
    [182, 58],
  ];
  return (
    <svg viewBox="0 0 260 180" className="w-72 max-w-full drop-shadow-[0_0_24px_var(--world-glow)] sm:w-96" aria-hidden="true">
      {[70, 56, 42, 28].map((r, i) => (
        <motion.ellipse
          key={r}
          cx="130"
          cy="120"
          rx={r * 1.7}
          ry={r * 0.6}
          fill="none"
          stroke="var(--world-accent)"
          strokeOpacity={0.25 + i * 0.12}
          strokeDasharray="4 6"
          initial={animate ? { pathLength: 0 } : false}
          animate={{ pathLength: 1 }}
          transition={{ duration: 1.2, delay: i * 0.2 }}
        />
      ))}
      <motion.path
        d="M10 150 C60 120 90 160 130 140 S200 110 250 130"
        fill="none"
        stroke="#4cc9f0"
        strokeWidth="4"
        strokeLinecap="round"
        initial={animate ? { pathLength: 0 } : false}
        animate={{ pathLength: 1 }}
        transition={{ duration: 1.4, delay: 0.4 }}
      />
      {blocks.map(([x, h], i) => (
        <rect
          key={i}
          x={x}
          y={120 - h!}
          width="12"
          height={h}
          fill="color-mix(in oklab, var(--world-accent) 18%, transparent)"
          stroke="var(--world-accent)"
          strokeWidth="1.5"
          className={animate ? "founding-rise" : undefined}
          style={{ animationDelay: `${0.8 + i * 0.18}s` }}
        />
      ))}
      <motion.circle
        cx="130"
        cy="120"
        r="4"
        fill="var(--neon-sun)"
        animate={animate ? { r: [3, 7, 3], opacity: [1, 0.5, 1] } : undefined}
        transition={{ duration: 1.4, repeat: Infinity }}
      />
    </svg>
  );
}

const reveal = { hidden: {}, show: { transition: { staggerChildren: 0.07, delayChildren: 0.1 } } };
const up = { hidden: { opacity: 0, y: 18 }, show: { opacity: 1, y: 0, transition: { duration: 0.5, ease: [0.2, 0.8, 0.2, 1] as const } } };

function Reveal({ founded }: { founded: FoundedCity }) {
  const { spec } = founded;
  const models = useCity((s) => s.landmarkModels);
  const foundRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    foundRef.current?.focus({ preventScroll: true });
  }, []);

  return (
    <motion.section className="relative mx-auto flex max-w-5xl flex-col gap-5 px-4 pb-32 pt-10 sm:pt-14" initial="hidden" animate="show" exit={{ opacity: 0 }} variants={reveal}>
      <div
        className="pointer-events-none fixed inset-0 -z-0 opacity-60"
        style={{ background: `radial-gradient(70% 50% at 50% 0%, color-mix(in oklab, ${spec.palette.skyDay} 30%, transparent), transparent 70%), linear-gradient(180deg, ${spec.palette.skyNight}, #070b18)` }}
        aria-hidden="true"
      />
      <motion.header variants={up} className="relative flex flex-col items-center gap-3 text-center">
        <p className="label">{founded.source === "claude" ? `Designed by Claude · ${founded.model}` : founded.source === "fallback" ? "Fallback design" : "Drafted offline"}</p>
        <h1 className="font-display text-[clamp(2.4rem,9vw,5rem)] font-black uppercase italic leading-none neon-text">{spec.name}</h1>
        <p className="max-w-xl text-balance text-base text-text/85 sm:text-lg">{spec.tagline}</p>
        <div className="flex flex-wrap justify-center gap-1.5">
          <span className="chip">
            <Mountain className="size-3" aria-hidden="true" /> {humanize(spec.terrain.kind)}
          </span>
          <span className="chip">
            <Sun className="size-3" aria-hidden="true" /> {spec.climate.kind}
          </span>
          <span className="chip">
            <Cloud className="size-3" aria-hidden="true" /> {spec.climate.season}
          </span>
          <span className="chip">
            {spec.terrain.size}×{spec.terrain.size} tiles
          </span>
          <span className="chip">${fmtInt(spec.economy.startingFunds)} treasury</span>
          <span className="chip">tax {Math.round(spec.economy.taxRate * 100)}%</span>
        </div>
        <div className="flex items-center gap-1.5" aria-label="City palette">
          {[spec.palette.ground, spec.palette.water, spec.palette.skyDay, spec.palette.skyNight, spec.palette.accent, ...spec.palette.roofs].map((c, i) => (
            <span key={i} className="size-6 rounded-md border border-white/20 shadow" style={{ background: c }} title={c} />
          ))}
        </div>
        {founded.note && <p className="font-mono text-[11px] text-sun">{founded.note}</p>}
      </motion.header>

      <motion.section variants={up} className="relative" aria-labelledby="council-h">
        <h2 id="council-h" className="label mb-2">
          The council
        </h2>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {spec.council.map((m) => (
            <article key={m.id} className="city-glass flex flex-col gap-2 p-4">
              <div className="flex items-center gap-3">
                <Avatar member={m} size={52} />
                <div className="min-w-0">
                  <h3 className="truncate font-display text-base font-black">{m.name}</h3>
                  <p className="font-mono text-[11px] uppercase tracking-wider text-accent-text">{ROLE_LABEL[m.role]}</p>
                </div>
              </div>
              <p className="text-sm text-text/85">{m.personality}</p>
              <p className="text-xs text-muted">
                <span className="text-text/70">Wants:</span> {m.agenda}
              </p>
            </article>
          ))}
        </div>
      </motion.section>

      {spec.landmarks.length > 0 && (
        <motion.section variants={up} className="relative" aria-labelledby="landmarks-h">
          <h2 id="landmarks-h" className="label mb-2">
            Landmarks
          </h2>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            {spec.landmarks.map((l) => (
              <LandmarkCard key={l.id} l={l} state={models[l.id]} />
            ))}
          </div>
        </motion.section>
      )}

      <motion.div variants={up} className="relative grid grid-cols-1 gap-3 md:grid-cols-2">
        <section className="city-glass flex flex-col gap-2 p-4" aria-labelledby="goals-h">
          <h2 id="goals-h" className="label flex items-center gap-1.5">
            <Target className="size-3.5" aria-hidden="true" /> Goals
          </h2>
          <ul className="flex flex-col gap-1.5 text-sm">
            {spec.goals.map((g, i) => (
              <li key={i} className="flex items-start justify-between gap-3">
                <span>{g.description}</span>
                <span className="shrink-0 font-mono text-xs text-muted">by day {g.byDay}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="city-glass flex flex-col gap-2 p-4" aria-labelledby="fate-h">
          <h2 id="fate-h" className="label flex items-center gap-1.5">
            <TriangleAlert className="size-3.5" aria-hidden="true" /> What Fate may send
          </h2>
          <div className="flex flex-wrap gap-1.5">
            {spec.disasters.allowed.map((d) => (
              <span key={d} className="chip border-danger/40 text-danger">
                {DISASTER_LABEL[d]}
              </span>
            ))}
          </div>
          <p className="text-xs text-muted">
            Frequency {Math.round(spec.disasters.frequency * 100)}% · difficulty {Math.round(spec.economy.difficulty * 100)}% · news by <span className="gazette-serif italic text-text/85">{spec.gazette.name}</span>
          </p>
        </section>
      </motion.div>

      <motion.section variants={up} className="city-glass relative flex flex-col gap-1.5 p-4" aria-labelledby="why-h">
        <h2 id="why-h" className="label flex items-center gap-1.5">
          <Sparkles className="size-3.5 text-sun" aria-hidden="true" /> Why this city
        </h2>
        <p className="text-sm text-text/85">{spec.designNotes}</p>
      </motion.section>

      <div className="fixed inset-x-0 bottom-0 z-20 flex justify-center gap-2 bg-gradient-to-t from-[#070b18] via-[#070b18]/90 to-transparent px-4 pb-[max(16px,env(safe-area-inset-bottom))] pt-10">
        <button type="button" className="btn btn-ghost" onClick={() => cityToTitle()}>
          <ArrowLeft className="size-4" aria-hidden="true" /> Back
        </button>
        <button type="button" className="btn btn-ghost" onClick={() => newCity()} title="Ask for a different city">
          <Dices className="size-4" aria-hidden="true" /> <span className="hidden sm:inline">Another city</span>
        </button>
        <button ref={foundRef} type="button" className="btn btn-primary !min-h-12 !px-6" onClick={() => foundCity()}>
          <Flag className="size-4" aria-hidden="true" /> Found the city
        </button>
      </div>
    </motion.section>
  );
}

function LandmarkCard({ l, state }: { l: Landmark; state: LandmarkModelState | undefined }) {
  return (
    <article className="city-glass flex flex-col gap-2 p-4">
      <div className="flex items-start justify-between gap-2">
        <h3 className="flex items-center gap-1.5 font-display text-sm font-black">
          <LandmarkIcon className="size-4 text-accent-text" aria-hidden="true" /> {l.name}
        </h3>
        <ModelBadge state={state} />
      </div>
      <p className="text-sm text-text/85">{l.description}</p>
      <p className="flex flex-wrap gap-1.5">
        <span className="chip">{l.effect}</span>
        <span className="chip">${fmtInt(l.cost)}</span>
        <span className="chip">
          {l.footprint}×{l.footprint}
        </span>
        <span className="chip" title="Shape used when no generated model is available">
          {humanize(l.fallback)}
        </span>
      </p>
    </article>
  );
}

export function ModelBadge({ state }: { state: LandmarkModelState | undefined }) {
  if (!state || state.status === "sculpting")
    return (
      <span className="chip shrink-0 text-accent-text" role="status">
        <LoaderCircle className="size-3 animate-spin motion-reduce:animate-none" aria-hidden="true" /> sculpting…
      </span>
    );
  if (state.status === "ready")
    return (
      <span className="chip shrink-0 border-boon/50 text-boon" role="status">
        <Check className="size-3" aria-hidden="true" /> ready
      </span>
    );
  return (
    <span className="chip shrink-0 text-muted" role="status" title={state.note}>
      unavailable
    </span>
  );
}

