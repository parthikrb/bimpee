import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { lazy, Suspense, useEffect } from "react";
import { initAuth } from "./auth";
import { HubScreen } from "./hub/Hub";
import { useRoute, type Route } from "./router";
import { checkHealth } from "./services/connectivity";
import { refreshMemory } from "./services/memory";
import { profileStore } from "./store/profile";

/**
 * The Bimpee games hub. Each game is its own lazily-loaded module so the
 * launcher stays light: the roguelite shell and the city shell load on first
 * visit, and each game's 3D engine loads only when play starts.
 */
const WorldsApp = lazy(() => import("./worlds/WorldsApp"));
const CityApp = lazy(() => import("./city/CityApp"));

const TITLES: Record<Route, string> = { hub: "Bimpee", worlds: "Bimpee Worlds", city: "Bimpee City" };

export function App() {
  const route = useRoute();

  // Boot: auth (needed for memory) and health in parallel. Idempotent, so StrictMode's double effect is harmless.
  useEffect(() => {
    let cancelled = false;
    void Promise.all([initAuth(), checkHealth()]).then(() => {
      if (!cancelled) void refreshMemory();
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    document.title = TITLES[route];
  }, [route]);

  // While on the hub and offline, quietly retry the backend every 30s.
  useEffect(() => {
    if (route !== "hub") return;
    const id = setInterval(() => {
      if (profileStore.getState().ai === "offline") {
        void checkHealth().then((s) => {
          if (s !== "offline") void refreshMemory();
        });
      }
    }, 30_000);
    return () => clearInterval(id);
  }, [route]);

  return (
    <MotionConfig reducedMotion="user">
      <AnimatePresence mode="wait">
        <motion.div key={route} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
          <Suspense fallback={<RouteLoading route={route} />}>
            {route === "hub" && <HubScreen />}
            {route === "worlds" && <WorldsApp />}
            {route === "city" && <CityApp />}
          </Suspense>
        </motion.div>
      </AnimatePresence>
    </MotionConfig>
  );
}

function RouteLoading({ route }: { route: Route }) {
  return (
    <div className="fixed inset-0 grid place-items-center bg-ink" role="status" aria-live="polite">
      <p className="animate-pulse font-display text-sm uppercase tracking-[0.4em] text-accent-text motion-reduce:animate-none">Loading {TITLES[route]}…</p>
    </div>
  );
}
