import { randomSeed } from "@bimpee/shared";
import { generateFallbackCity, sanitizeCitySpec } from "@bimpee/shared/city";
import { ApiError } from "../api/http";
import { uuid } from "../lib/ids";
import { ensureHealth, reportNetworkFailure } from "../services/connectivity";
import { backendUp } from "../store/profile";
import { cityApi } from "./api";
import { unlockAudio } from "../audio";
import { cityAudio, preloadCityAudio } from "./audio";
import { LandmarkModels } from "./landmarks";
import { loadSave, type SaveEntry } from "./saves";
import { readSlots } from "./savesLocal";
import { cityStore, type FoundedCity } from "./store";

/**
 * City user intents. Components call these; they orchestrate services and
 * advance the city state machine with stale-safe tokens.
 */
const prefersReducedMotion = () => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches;
const delay = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
/** The founding sequence is part of the show: never flash it for less than this. */
const minFoundingMs = () => (prefersReducedMotion() ? 400 : 3200);

export const newCityId = () => `city-${uuid().replace(/-/g, "").slice(0, 16)}`;

let foundingAbort: AbortController | null = null;
let models: LandmarkModels | null = null;
let loadAbort: AbortController | null = null;

function cancelPending() {
  foundingAbort?.abort();
  foundingAbort = null;
  loadAbort?.abort();
  loadAbort = null;
}

/** Starts (or restarts) the landmark model requests for the city on screen. */
function startModels(spec: FoundedCity["spec"], known: Record<string, string> = {}) {
  models?.dispose();
  cityStore.getState().resetLandmarkModels();
  const inst = new LandmarkModels({
    request: (prompt, signal) => cityApi.landmark(prompt, signal),
    online: backendUp,
    onChange: (id, s) => {
      if (models === inst) cityStore.getState().setLandmarkModel(id, s);
    },
  });
  models = inst;
  inst.start(spec.landmarks, known);
}

export function offlineCity(note: string): FoundedCity {
  return { spec: generateFallbackCity(randomSeed()), source: "offline", model: "local", latencyMs: 0, note };
}

/** Asks Claude (via the worker) to design a city; any failure degrades to the local generator. */
export async function designCity(wish: string, signal?: AbortSignal): Promise<FoundedCity> {
  const cleanWish = wish.trim().slice(0, 200) || undefined;
  await ensureHealth();
  if (!backendUp()) return offlineCity("AI offline: the planners drafted this city locally");
  const started = performance.now();
  try {
    const res = await cityApi.spec({ wish: cleanWish }, signal);
    const spec = sanitizeCitySpec(res.spec);
    if (!spec) throw new ApiError("parse", "city spec failed validation");
    return { spec, source: res.source, model: res.model, latencyMs: res.latencyMs || Math.round(performance.now() - started), note: res.source === "fallback" ? "Claude was unavailable: a fallback city" : undefined };
  } catch (e) {
    if (e instanceof ApiError && e.kind === "aborted") throw e;
    if (e instanceof ApiError && e.kind === "network") reportNetworkFailure();
    const why = e instanceof ApiError && e.kind === "timeout" ? "Claude took too long" : "the planners hiccupped";
    return offlineCity(`${why}: drafted locally`);
  }
}

export function newCity(wish?: string) {
  cancelPending();
  const st = cityStore.getState();
  const w = wish ?? st.wish;
  const id = st.beginFounding(w);
  preloadCityAudio();
  const ctrl = new AbortController();
  foundingAbort = ctrl;
  void (async () => {
    try {
      const [founded] = await Promise.all([designCity(w, ctrl.signal), delay(minFoundingMs())]);
      if (ctrl.signal.aborted) return;
      if (cityStore.getState().foundingResolved(id, founded)) startModels(founded.spec);
    } catch (e) {
      if (!ctrl.signal.aborted) cityStore.getState().foundingFailed(id, e instanceof Error ? e.message : "founding failed");
    }
  })();
}

/** "Found the city". MUST be called synchronously from the click/key handler (starts audio in the gesture). */
export function foundCity() {
  const f = cityStore.getState().founding;
  if (f?.status !== "ready" || !f.founded) return;
  cityAudio.start(f.founded.spec);
  cityStore.getState().startPlay({ cityId: newCityId(), spec: f.founded.spec, save: null, landmarks: {}, source: f.founded.source });
}

export type LoadResult = { ok: true } | { ok: false; error: string };

/** Load a saved city. Call from the click handler (audio starts in the gesture). */
export async function loadCity(entry: SaveEntry): Promise<LoadResult> {
  cancelPending();
  // Unlock inside the gesture; the ambience itself starts once the save (and its climate) is read.
  void unlockAudio();
  preloadCityAudio();
  const ctrl = new AbortController();
  loadAbort = ctrl;
  // Started inside the gesture; the spec palette/climate arrives with the save.
  let loaded;
  try {
    loaded = await loadSave(entry, { api: cityApi, online: backendUp }, ctrl.signal);
  } catch {
    loaded = null;
  }
  if (ctrl.signal.aborted) return { ok: false, error: "cancelled" };
  loadAbort = null;
  if (!loaded) return { ok: false, error: "That save could not be read." };
  const spec = sanitizeCitySpec(loaded.spec);
  if (!spec) return { ok: false, error: "That save's city plan is damaged." };
  cityAudio.start(spec);
  startModels(spec, loaded.landmarks);
  cityStore.getState().startPlay({ cityId: loaded.cityId, spec, save: loaded.state, landmarks: loaded.landmarks, source: "save" });
  return { ok: true };
}

/** Report -> back into the same city from its latest local save. */
export function continueCity(): LoadResult {
  const r = cityStore.getState().report;
  if (!r) return { ok: false, error: "no city" };
  const slot = readSlots(r.cityId)[0];
  if (!slot) return { ok: false, error: "No save to continue from." };
  cityAudio.start(slot.spec);
  startModels(slot.spec, slot.landmarks);
  cityStore.getState().startPlay({ cityId: r.cityId, spec: slot.spec, save: slot.state, landmarks: slot.landmarks ?? {}, source: "save" });
  return { ok: true };
}

export function cityToTitle() {
  cancelPending();
  models?.dispose();
  models = null;
  cityAudio.stop();
  cityStore.getState().toTitle();
}

/** Leaving the #/city route entirely. */
export function leaveCity() {
  cityToTitle();
}
