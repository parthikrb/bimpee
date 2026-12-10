import { motion } from "motion/react";
import { ArrowLeft, Building2, Cloud, Dices, HardDrive, LoaderCircle, Play, RefreshCw, Trash2 } from "lucide-react";
import { useCallback, useEffect, useId, useRef, useState, type FormEvent } from "react";
import type { CityMemory } from "@bimpee/shared/city";
import { CityArt } from "../../hub/art";
import { fmtInt, timeAgo } from "../../lib/format";
import { navigate } from "../../router";
import { backendUp, useProfile } from "../../store/profile";
import { AiBadge } from "../../ui/AiBadge";
import { NameChip } from "../../ui/NameChip";
import { cityApi } from "../api";
import { loadCity, newCity } from "../flow";
import { deleteSave, listSaves, type SaveEntry } from "../saves";
import { cityStore, useCity } from "../store";

const WISHES = [
  "a misty harbour town built on old volcano slopes",
  "a desert oasis that wants to become a tech capital",
  "an arctic research outpost that refuses to stay small",
  "a river valley where every bridge has a story",
  "a tropical archipelago connected by ferries and stubbornness",
  "a canyon city that lives in fear of the next flood",
];

const item = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { duration: 0.45, ease: [0.2, 0.8, 0.2, 1] as const } },
};

export function CityTitle() {
  const wish = useCity((s) => s.wish);
  const ai = useProfile((s) => s.ai);
  const wishRef = useRef<HTMLInputElement>(null);
  const wishId = useId();
  const [memory, setMemory] = useState<CityMemory | null>(null);

  useEffect(() => {
    if (ai !== "online" && ai !== "degraded") return;
    const ctrl = new AbortController();
    cityApi.memory(ctrl.signal).then(
      (m) => setMemory(m),
      () => undefined,
    );
    return () => ctrl.abort();
  }, [ai]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    newCity(wish);
  };
  const roll = () => {
    const pool = WISHES.filter((w) => w !== wish);
    cityStore.getState().setWish(pool[Math.floor(Math.random() * pool.length)]!);
    wishRef.current?.focus();
  };

  const memLine =
    memory && memory.citiesFounded > 0
      ? `${memory.citiesFounded} ${memory.citiesFounded === 1 ? "city" : "cities"} founded · best ${fmtInt(memory.bestPopulation)} citizens · ${memory.disastersSurvived} disasters survived`
      : null;

  return (
    <main className="relative min-h-dvh overflow-x-hidden bg-[#070b18]">
      <div className="pointer-events-none fixed inset-0 opacity-50" aria-hidden="true">
        <CityArt />
      </div>
      <div className="pointer-events-none fixed inset-0 bg-gradient-to-b from-[#070b18]/40 via-[#070b18]/70 to-[#070b18]" aria-hidden="true" />
      <a
        href="#/"
        className="btn btn-ghost absolute left-3 top-[max(12px,env(safe-area-inset-top))] z-20 !min-h-9 !px-3 !py-1 !text-[0.7rem]"
        onClick={(e) => {
          e.preventDefault();
          navigate("hub");
        }}
      >
        <ArrowLeft className="size-3.5" aria-hidden="true" /> Games
      </a>
      <motion.div
        className="relative z-10 mx-auto flex min-h-dvh max-w-2xl flex-col justify-center gap-5 px-4 py-16"
        initial="hidden"
        animate="show"
        variants={{ hidden: {}, show: { transition: { staggerChildren: 0.07, delayChildren: 0.1 } } }}
      >
        <motion.header variants={item} className="flex flex-col items-center gap-2 text-center">
          <p className="font-mono text-xs uppercase tracking-[0.4em] text-muted">Bimpee</p>
          <h1 className="font-display text-[clamp(2.8rem,11vw,5.5rem)] font-black uppercase italic leading-none" aria-label="Bimpee City">
            <span className="hub-title" style={{ "--card-glow": "var(--world-accent)" } as React.CSSProperties}>
              City
            </span>
          </h1>
          <p className="max-w-md text-balance text-sm text-text/80">Found a city Claude designed for you. Answer to your council. Survive Fate.</p>
        </motion.header>

        <motion.div variants={item} className="flex flex-wrap items-center justify-center gap-2">
          <AiBadge />
          <NameChip label="Mayor name" />
        </motion.div>
        {memLine && (
          <motion.p variants={item} className="text-center font-mono text-xs text-accent-text" aria-label="Your record as mayor">
            {memLine}
          </motion.p>
        )}

        <motion.form variants={item} onSubmit={submit} className="city-glass flex flex-col gap-3 p-4 sm:p-5">
          <label htmlFor={wishId} className="label flex items-center gap-2">
            <Building2 className="size-3.5 text-accent-text" aria-hidden="true" /> What kind of city?
          </label>
          <div className="flex gap-2">
            <input
              id={wishId}
              ref={wishRef}
              className="field"
              value={wish}
              maxLength={200}
              autoComplete="off"
              enterKeyHint="go"
              placeholder="Describe your city… or let the planners surprise you"
              onChange={(e) => cityStore.getState().setWish(e.target.value)}
            />
            <button type="button" className="btn btn-ghost !px-3" onClick={roll} aria-label="Suggest a city" title="Suggest a city">
              <Dices className="size-5" />
            </button>
          </div>
          <button type="submit" className="btn btn-primary w-full !min-h-14 !text-base">
            <Building2 className="size-5" aria-hidden="true" /> New City
          </button>
        </motion.form>

        <motion.div variants={item}>
          <SavesList />
        </motion.div>

        <motion.p variants={item} className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-center text-xs text-muted">
          <span>
            <span className="kbd">Space</span> pause
          </span>
          <span>
            <span className="kbd">1</span>
            <span className="kbd">2</span>
            <span className="kbd">3</span> speed
          </span>
          <span>
            <span className="kbd">R</span> road · <span className="kbd">Z</span>
            <span className="kbd">X</span>
            <span className="kbd">C</span> zones
          </span>
          <span>
            <span className="kbd">`</span> Fate HUD
          </span>
        </motion.p>
      </motion.div>
    </main>
  );
}

function SavesList() {
  const ai = useProfile((s) => s.ai);
  const [entries, setEntries] = useState<SaveEntry[] | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reqRef = useRef(0);

  const refresh = useCallback(() => {
    const my = ++reqRef.current;
    const ctrl = new AbortController();
    void listSaves({ api: cityApi, online: backendUp }, ctrl.signal).then((r) => {
      if (my !== reqRef.current) return;
      setEntries(r.entries);
      setServerError(r.serverError);
    });
    return () => ctrl.abort();
  }, []);

  useEffect(() => {
    if (ai === "checking") {
      setEntries(null);
      return;
    }
    return refresh();
  }, [ai, refresh]);

  const load = async (e: SaveEntry) => {
    setBusy(e.id);
    setError(null);
    const r = await loadCity(e);
    if (!r.ok && r.error !== "cancelled") {
      setError(r.error);
      setBusy(null);
    }
  };

  return (
    <section className="city-glass flex flex-col gap-2 p-4" aria-labelledby="saves-h">
      <div className="flex items-center justify-between">
        <h2 id="saves-h" className="label">
          Your cities
        </h2>
        <button type="button" className="city-btn text-muted" onClick={refresh} aria-label="Refresh saves" title="Refresh">
          <RefreshCw className="size-3.5" />
        </button>
      </div>
      {entries === null && (
        <div className="flex flex-col gap-2" aria-busy="true">
          <div className="skeleton h-12" />
          <div className="skeleton h-12" />
        </div>
      )}
      {entries?.length === 0 && <p className="py-2 text-sm text-muted">No saved cities yet. Found one and it autosaves every 3 days.</p>}
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
      <ul className="flex flex-col gap-2">
        {entries?.map((e) => (
          <li key={e.id} className="flex items-center gap-3 rounded-xl border border-white/8 bg-black/20 p-2.5">
            <span className="size-8 shrink-0 rounded-lg" style={{ background: e.accent ?? "var(--world-accent)" }} aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <p className="truncate font-semibold">{e.cityName}</p>
              <p className="flex flex-wrap items-center gap-x-2 font-mono text-[11px] text-muted">
                <span>Day {e.day}</span>
                <span>{fmtInt(e.population)} citizens</span>
                <span>{timeAgo(e.updatedAt)}</span>
                {e.local && (
                  <span className="inline-flex items-center gap-0.5" title="Saved on this device">
                    <HardDrive className="size-3" aria-hidden="true" /> device
                  </span>
                )}
                {e.server && (
                  <span className="inline-flex items-center gap-0.5" title="Saved to the cloud">
                    <Cloud className="size-3" aria-hidden="true" /> cloud
                  </span>
                )}
              </p>
            </div>
            {confirm === e.id ? (
              <span className="flex gap-1">
                <button type="button" className="city-btn text-muted" onClick={() => setConfirm(null)}>
                  Keep
                </button>
                <button
                  type="button"
                  className="city-btn border-danger/50 text-danger"
                  onClick={() => {
                    deleteSave(e);
                    setConfirm(null);
                    setEntries((xs) => xs?.filter((x) => x.id !== e.id) ?? null);
                  }}
                >
                  Delete
                </button>
              </span>
            ) : (
              <span className="flex gap-1">
                <button type="button" className="city-btn text-muted hover:text-danger" onClick={() => setConfirm(e.id)} aria-label={`Delete ${e.cityName}`} title="Delete">
                  <Trash2 className="size-4" />
                </button>
                <button type="button" className="btn btn-neon !min-h-9 !px-3 !text-[0.7rem]" onClick={() => void load(e)} disabled={busy !== null} aria-label={`Load ${e.cityName}`}>
                  {busy === e.id ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />} Load
                </button>
              </span>
            )}
          </li>
        ))}
      </ul>
      {serverError && <p className="font-mono text-[10px] text-sun">Cloud saves unavailable: showing this device only.</p>}
    </section>
  );
}
