import type { CitySpec } from "@bimpee/shared/city";
import { audio, preloadAudio, unlockAudio } from "../../audio";
import type { CityAmbience, CityUiSound } from "./cityEngine";

/**
 * City audio facade. Lazy (Tone and the ambience load on first use),
 * gesture-gated (`start` must be called from a click/keydown), and disposed
 * on exit. Every call is safe before audio is ready.
 */
let amb: CityAmbience | null = null;
let token = 0;
let hour = 8;
let tension = false;

export function preloadCityAudio() {
  void preloadAudio().catch(() => undefined);
  void import("./cityEngine").catch(() => undefined);
}

export const cityAudio = {
  /** Call synchronously inside the click that founds/loads a city. */
  start(spec: CitySpec) {
    const my = ++token;
    audio.stop();
    amb?.dispose();
    amb = null;
    void unlockAudio().then(async (ok) => {
      if (!ok || my !== token) return;
      try {
        const { CityAmbience } = await import("./cityEngine");
        if (my !== token) return;
        amb = new CityAmbience(spec);
        amb.setHour(hour);
        amb.setTension(tension);
      } catch (e) {
        console.warn("[bimpee] city audio unavailable", e);
      }
    });
  },
  setHour(h: number) {
    if (Math.abs(h - hour) < 0.25) return;
    hour = h;
    amb?.setHour(h);
  },
  setTension(on: boolean) {
    if (on === tension) return;
    tension = on;
    amb?.setTension(on);
  },
  ui(kind: CityUiSound) {
    amb?.uiSound(kind);
  },
  stop() {
    token++;
    tension = false;
    amb?.dispose();
    amb = null;
  },
};
