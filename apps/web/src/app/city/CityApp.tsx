import { AnimatePresence, motion } from "motion/react";
import { useEffect } from "react";
import type { CitySpec } from "@bimpee/shared/city";
import { applyPalette } from "../lib/palette";
import { leaveCity } from "./flow";
import { CityFounding } from "./screens/Founding";
import { CityPlay } from "./screens/CityPlay";
import { CityReportScreen } from "./screens/Report";
import { CityTitle } from "./screens/CityTitle";
import { cityStore, useCity, type CityState } from "./store";

function screenSpec(s: CityState): CitySpec | null {
  if (s.screen === "founding") return s.founding?.founded?.spec ?? null;
  if (s.screen === "play") return s.play?.spec ?? null;
  if (s.screen === "report") return s.report?.spec ?? null;
  return null;
}

function applyCityPalette(spec: CitySpec | null) {
  if (!spec) {
    applyPalette(CITY_DEFAULT);
    return;
  }
  const p = spec.palette;
  applyPalette({ background: p.skyNight, floor: p.ground, wall: p.roofs[0]!, accent: p.accent, player: "#ffffff", glow: p.accent });
}

const CITY_DEFAULT = { background: "#0b1124", floor: "#1d2b55", wall: "#ffcc4d", accent: "#ffcc4d", player: "#ffffff", glow: "#ff9f6b" };

/**
 * Bimpee City shell, mounted at #/city: title -> founding -> play -> report.
 * Lazily loaded by the hub; the 3D city itself loads only on the play screen.
 */
export default function CityApp() {
  const screen = useCity((s) => s.screen);

  useEffect(() => {
    let last = screenSpec(cityStore.getState());
    applyCityPalette(last);
    const unsub = cityStore.subscribe((s) => {
      const spec = screenSpec(s);
      if (spec === last) return;
      last = spec;
      applyCityPalette(spec);
    });
    return () => {
      unsub();
      applyPalette(null);
    };
  }, []);

  // Leaving #/city (back button, hub link): cancel requests, stop audio, reset to the city title.
  useEffect(() => () => leaveCity(), []);

  return (
    <div className="city-ui">
      <AnimatePresence mode="wait">
        <motion.div key={screen} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.25 }}>
          {screen === "title" && <CityTitle />}
          {screen === "founding" && <CityFounding />}
          {screen === "play" && <CityPlay />}
          {screen === "report" && <CityReportScreen />}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}
