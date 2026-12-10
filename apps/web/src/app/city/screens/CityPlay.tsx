import { AnimatePresence } from "motion/react";
import { ArrowLeft, Brain, Gavel, Newspaper } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { CityHandle } from "../../../city/contract";
import { fmtInt } from "../../lib/format";
import { settingsStore } from "../../store/settings";
import { cityToTitle } from "../flow";
import { loadCreateCity } from "../loader";
import { CitySession } from "../session";
import { cityPlayStore, togglePanel, useCity, useCityPlay } from "../store";
import { speedForKey, toolForKey, toolItems, type Speed } from "../toolbar";
import { CityPauseMenu } from "../ui/CityPauseMenu";
import { CouncilPanel } from "../ui/CouncilPanel";
import { FateDebug } from "../ui/FateDebug";
import { GazettePanel, Ticker } from "../ui/Gazette";
import { GoalsPanel, Inspector, Toasts } from "../ui/Panels";
import { Toolbar } from "../ui/Toolbar";
import { TopBar } from "../ui/TopBar";

const TEXT_INPUTS = new Set(["text", "search", "email", "number", "password", "url", "tel", ""]);
/** Text entry only: a focused slider or button must not swallow Esc/shortcuts. */
export const isTyping = (t: EventTarget | null) =>
  t instanceof HTMLElement &&
  ((t instanceof HTMLInputElement && TEXT_INPUTS.has(t.type)) || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);

/** Destroying the game waits for the quit-save at most this long. */
const QUIT_SAVE_GRACE_MS = 7000;

export function CityPlay() {
  const play = useCity((s) => s.play);
  const containerRef = useRef<HTMLDivElement>(null);
  const [session, setSession] = useState<CitySession | null>(null);
  const sessionRef = useRef<CitySession | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const ready = useCityPlay((s) => s.ready);
  const gameError = useCityPlay((s) => s.error);
  const menuOpen = useCityPlay((s) => s.menuOpen);
  const debugOpen = useCityPlay((s) => s.debugOpen);
  const panels = useCityPlay((s) => s.panels);
  const sessionId = play?.sessionId;

  // Mount the city. StrictMode-safe: the dynamic import resolves after the dev
  // double-unmount, so `disposed` prevents a ghost instance.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !play) return;
    let disposed = false;
    let handle: CityHandle | null = null;
    let s: CitySession | null = null;
    setLoadError(null);
    cityPlayStore.getState().reset(play.sessionId);
    loadCreateCity()
      .then((createCity) => {
        if (disposed) return;
        handle = createCity(el, { spec: play.spec, cityId: play.cityId, save: play.save });
        s = new CitySession(handle, play);
        sessionRef.current = s;
        setSession(s);
      })
      .catch((e: unknown) => {
        if (!disposed) setLoadError(e instanceof Error ? e.message : "The city failed to load.");
      });
    return () => {
      disposed = true;
      const h = handle;
      const sess = s;
      if (sessionRef.current === sess) sessionRef.current = null;
      if (!sess || !h) return;
      // Leaving without "Save & quit" (back button, hub): autosave on the way out, then tear down.
      const pending = sess.ended ? Promise.resolve(null) : sess.save("quit");
      sess.dispose();
      const destroy = () => {
        try {
          h.destroy();
        } catch {
          /* already torn down */
        }
      };
      const t = setTimeout(destroy, QUIT_SAVE_GRACE_MS);
      void pending.finally(() => {
        clearTimeout(t);
        destroy();
      });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionId]);

  const items = useMemo(() => (play ? toolItems(play.spec) : []), [play]);
  const openMenu = useCallback(() => sessionRef.current?.openMenu(), []);
  const closeMenu = useCallback(() => sessionRef.current?.closeMenu(), []);

  // Keyboard-first. Ignored while typing (council chat, tax field) so letters never fire tools.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey) return;
      if (isTyping(e.target)) return;
      const s = sessionRef.current;
      const st = cityPlayStore.getState();
      if (e.key === "Escape") {
        e.preventDefault();
        if (st.menuOpen) return closeMenu();
        if (st.chatMember) return st.patch({ chatMember: null });
        if (st.tool.kind !== "inspect") return s?.setTool({ kind: "inspect" });
        return openMenu();
      }
      if (st.menuOpen || !s) return;
      if (e.key === "`" || e.code === "Backquote") {
        e.preventDefault();
        st.patch({ debugOpen: !st.debugOpen });
        return;
      }
      const speed = speedForKey(e.key, (st.hud?.speed ?? 1) as Speed, s.resumeSpeed);
      if (speed !== null) {
        e.preventDefault();
        s.command({ type: "speed", speed });
        return;
      }
      if (e.key === "m" || e.key === "M") {
        settingsStore.getState().toggle("muted");
        return;
      }
      const tool = toolForKey(e.key, st.tool, items);
      if (tool) {
        e.preventDefault();
        s.setTool(tool);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [items, openMenu, closeMenu]);

  // Cost preview follows the cursor (DOM-positioned: no re-render per mouse move).
  const previewRef = useRef<HTMLDivElement>(null);
  const onPointerMove = (e: React.PointerEvent) => {
    const el = previewRef.current;
    if (el) el.style.transform = `translate(${e.clientX + 16}px, ${e.clientY + 18}px)`;
  };

  if (!play) return null;
  const spec = play.spec;

  return (
    <main className="fixed inset-0 overflow-hidden" style={{ background: spec.palette.skyNight }} aria-label={`Mayor of ${spec.name}`} onPointerMove={onPointerMove}>
      <div ref={containerRef} className="absolute inset-0 touch-none select-none" data-testid="city-canvas" />
      <div className="pointer-events-none absolute inset-0 flex flex-col">
        <TopBar session={session} cityName={spec.name} onMenu={openMenu} />
        <Ticker />
        <div className="relative min-h-0 flex-1">
          <div className="absolute bottom-2 left-2 top-2 flex flex-col items-start gap-2">
            <GoalsPanel />
            <GazettePanel spec={spec} />
            <div className="mt-auto">
              <Inspector session={session} />
            </div>
          </div>
          <AnimatePresence>
            {debugOpen && (
              <div key="fate" className="absolute bottom-2 left-2 top-2 z-30 flex items-start">
                <FateDebug />
              </div>
            )}
          </AnimatePresence>
          <div className="absolute bottom-2 right-2 top-2 flex flex-col items-end gap-2">
            <CouncilPanel session={session} spec={spec} />
            <div className="pointer-events-auto mt-auto flex gap-1">
              <QuickToggle label="Fate HUD (`)" active={debugOpen} onClick={() => cityPlayStore.getState().patch({ debugOpen: !debugOpen })} icon={<Brain className="size-4" />} />
              <QuickToggle
                label="Gazette"
                active={panels.gazette}
                onClick={() => togglePanel("gazette")}
                icon={<Newspaper className="size-4" />}
              />
              <QuickToggle
                label="Council"
                active={panels.council}
                onClick={() => togglePanel("council")}
                icon={<Gavel className="size-4" />}
              />
            </div>
          </div>
          <div className="absolute left-1/2 top-2 z-40 -translate-x-1/2">
            <Toasts />
          </div>
        </div>
        <Toolbar session={session} spec={spec} />
      </div>
      <Preview innerRef={previewRef} />
      <AnimatePresence>{menuOpen && <CityPauseMenu key="pause" session={session} onResume={closeMenu} />}</AnimatePresence>
      {!ready && !loadError && !gameError && (
        <div className="absolute inset-0 grid place-items-center" style={{ background: spec.palette.skyNight }} role="status">
          <p className="animate-pulse font-display text-sm uppercase tracking-[0.4em] text-accent-text motion-reduce:animate-none">Raising {spec.name}…</p>
        </div>
      )}
      {(loadError || gameError) && (
        <div className="absolute inset-0 z-50 grid place-items-center bg-ink/90 px-4 text-center" role="alert">
          <div className="city-glass flex max-w-sm flex-col gap-3 p-5">
            <h2 className="font-display text-xl font-black text-danger">The city failed to load</h2>
            <p className="text-sm text-muted">{loadError ?? gameError}</p>
            <button type="button" className="btn btn-neon" onClick={() => cityToTitle()}>
              <ArrowLeft className="size-4" aria-hidden="true" /> Back to title
            </button>
          </div>
        </div>
      )}
    </main>
  );
}

function QuickToggle({ label, active, onClick, icon }: { label: string; active: boolean; onClick: () => void; icon: React.ReactNode }) {
  return (
    <button type="button" className="city-glass city-btn !rounded-xl" aria-pressed={active} aria-label={label} title={label} onClick={onClick}>
      {icon}
    </button>
  );
}

function Preview({ innerRef }: { innerRef: React.RefObject<HTMLDivElement | null> }) {
  const preview = useCityPlay((s) => s.preview);
  const tool = useCityPlay((s) => s.tool);
  const show = !!preview && tool.kind !== "inspect";
  return (
    <div ref={innerRef} className="pointer-events-none fixed left-0 top-0 z-40" aria-hidden={!show}>
      {show && preview && (
        <div className={`city-glass whitespace-nowrap px-2 py-1 font-mono text-[11px] ${preview.valid ? "" : "!border-[var(--bad)]"}`}>
          <span className={preview.valid ? "text-text" : "text-[var(--bad)]"}>{preview.label}</span>
          {preview.cost !== 0 && <span className={`ml-2 ${preview.valid ? "text-accent-text" : "text-[var(--bad)]"}`}>${fmtInt(preview.cost)}</span>}
          {!preview.valid && <span className="ml-2 text-[var(--bad)]">✕</span>}
        </div>
      )}
    </div>
  );
}
