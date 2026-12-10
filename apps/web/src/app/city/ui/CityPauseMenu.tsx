import { motion } from "motion/react";
import { DoorOpen, LoaderCircle, Play, Save } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { settingsStore, useSettings } from "../../store/settings";
import type { CitySession } from "../session";
import { useCityPlay } from "../store";

export function CityPauseMenu({ session, onResume }: { session: CitySession | null; onResume: () => void }) {
  const resumeRef = useRef<HTMLButtonElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const volume = useSettings((s) => s.volume);
  const muted = useSettings((s) => s.muted);
  const music = useSettings((s) => s.music);
  const saveStatus = useCityPlay((s) => s.saveStatus);
  const [quitting, setQuitting] = useState(false);
  const volId = useId();

  useEffect(() => {
    const prev = document.activeElement as HTMLElement | null;
    resumeRef.current?.focus();
    return () => prev?.focus?.();
  }, []);

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab" || !dialogRef.current) return;
    const els = dialogRef.current.querySelectorAll<HTMLElement>("button:not(:disabled), input");
    if (!els.length) return;
    const first = els[0]!;
    const last = els[els.length - 1]!;
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  const saving = saveStatus?.state === "saving";
  return (
    <motion.div
      className="pointer-events-auto absolute inset-0 z-50 grid place-items-center bg-black/55 px-4 backdrop-blur-sm"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      onClick={(e) => e.target === e.currentTarget && onResume()}
    >
      <motion.div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="city-pause-h"
        onKeyDown={onKeyDown}
        className="city-glass flex w-full max-w-sm flex-col gap-3 p-5"
        initial={{ scale: 0.94, y: 10 }}
        animate={{ scale: 1, y: 0 }}
      >
        <h2 id="city-pause-h" className="font-display text-2xl font-black uppercase tracking-widest neon-text">
          Paused
        </h2>
        <button ref={resumeRef} type="button" className="btn btn-primary" onClick={onResume}>
          <Play className="size-4" aria-hidden="true" /> Resume
        </button>
        <button type="button" className="btn btn-neon" disabled={saving || quitting} onClick={() => void session?.save("manual")}>
          {saving ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Save className="size-4" aria-hidden="true" />} Save
        </button>
        <button
          type="button"
          className="btn btn-ghost"
          disabled={quitting}
          onClick={() => {
            setQuitting(true);
            void session?.quit().finally(() => setQuitting(false));
          }}
        >
          {quitting ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <DoorOpen className="size-4" aria-hidden="true" />} Save &amp; quit
        </button>
        <p className="min-h-4 text-center font-mono text-[11px] text-muted" role="status">
          {saveStatus ? <span className={saveStatus.state === "error" ? "text-danger" : saveStatus.state === "saved" ? "text-boon" : ""}>{saveStatus.detail}</span> : "Autosaves every 3 days"}
        </p>
        <div className="flex flex-col gap-1.5 border-t border-white/10 pt-3">
          <label htmlFor={volId} className="label flex justify-between">
            <span>Volume</span>
            <span>{muted ? "muted" : `${Math.round(volume * 100)}%`}</span>
          </label>
          <input
            id={volId}
            type="range"
            min={0}
            max={100}
            value={Math.round(volume * 100)}
            onChange={(e) => {
              settingsStore.getState().set("volume", Number(e.target.value) / 100);
              if (settingsStore.getState().muted) settingsStore.getState().set("muted", false);
            }}
            className="w-full accent-[var(--city-accent)]"
          />
          <div className="flex gap-2">
            <button type="button" role="switch" aria-checked={!muted} className="city-btn flex-1 border-white/10" onClick={() => settingsStore.getState().toggle("muted")}>
              Sound {muted ? "off" : "on"}
            </button>
            <button type="button" role="switch" aria-checked={music} className="city-btn flex-1 border-white/10" onClick={() => settingsStore.getState().toggle("music")}>
              Ambience {music ? "on" : "off"}
            </button>
          </div>
        </div>
      </motion.div>
    </motion.div>
  );
}
