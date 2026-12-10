import { createStore, useStore } from "zustand";
import type { CitySpec, CityTelemetry, CouncilMemory } from "@bimpee/shared/city";
import type { CityTool, TileInspection } from "../../city/contract";
import type { CityHud } from "../../city/sim/protocol";
import type { ChatMessage } from "./council";
import type { FateResult, FateStats } from "./fateLoop";
import type { GazetteItem } from "./gazette";
import type { LandmarkModelState } from "./landmarks";

/**
 * City screen state machine (title -> founding -> play -> report), with the
 * same stale-token discipline as the roguelite store: a founding request id
 * and a play sessionId gate every async continuation.
 */
export type CityScreen = "title" | "founding" | "play" | "report";
export type CitySource = "claude" | "fallback" | "offline";

export interface FoundedCity {
  spec: CitySpec;
  source: CitySource;
  model: string;
  latencyMs: number;
  note?: string;
}

export interface FoundingState {
  requestId: number;
  status: "loading" | "ready" | "error";
  founded: FoundedCity | null;
  error: string | null;
}

export interface PlayInfo {
  sessionId: number;
  cityId: string;
  spec: CitySpec;
  /** serialized sim state to resume, or null for a fresh city */
  save: string | null;
  /** landmark model URLs remembered from the save */
  landmarks: Record<string, string>;
  source: CitySource | "save";
}

export interface CityReport {
  sessionId: number;
  cityId: string;
  spec: CitySpec;
  day: number;
  population: number;
  funds: number;
  disastersSurvived: number;
  approval: number | null;
  highlights: string[];
  summary: string | null;
  summarySource: "claude" | "local" | null;
  saved: boolean;
}

export interface CityState {
  screen: CityScreen;
  wish: string;
  founding: FoundingState | null;
  play: PlayInfo | null;
  report: CityReport | null;
  /** landmark model states for the city on screen (founding reveal and play) */
  landmarkModels: Record<string, LandmarkModelState>;

  setWish(w: string): void;
  beginFounding(wish?: string): number;
  foundingResolved(requestId: number, f: FoundedCity): boolean;
  foundingFailed(requestId: number, error: string): boolean;
  /** founding(ready) or title (load) or report (continue) -> play */
  startPlay(p: Omit<PlayInfo, "sessionId">): number;
  /** play -> report. Ignored unless it is the current session. */
  endPlay(r: CityReport): boolean;
  reportSummary(sessionId: number, summary: string, source: "claude" | "local"): boolean;
  toTitle(): void;
  setLandmarkModel(id: string, s: LandmarkModelState): void;
  resetLandmarkModels(): void;
}

export function createCityStore() {
  let nextToken = 1;
  return createStore<CityState>()((set, get) => ({
    screen: "title",
    wish: "",
    founding: null,
    play: null,
    report: null,
    landmarkModels: {},

    setWish: (wish) => set({ wish: wish.slice(0, 200) }),

    beginFounding(wish) {
      const requestId = nextToken++;
      set({
        screen: "founding",
        wish: wish !== undefined ? wish.slice(0, 200) : get().wish,
        founding: { requestId, status: "loading", founded: null, error: null },
        play: null,
        landmarkModels: {},
      });
      return requestId;
    },

    foundingResolved(requestId, founded) {
      const { screen, founding } = get();
      if (screen !== "founding" || founding?.requestId !== requestId || founding.status !== "loading") return false;
      set({ founding: { ...founding, status: "ready", founded, error: null } });
      return true;
    },

    foundingFailed(requestId, error) {
      const { screen, founding } = get();
      if (screen !== "founding" || founding?.requestId !== requestId) return false;
      set({ founding: { ...founding, status: "error", error } });
      return true;
    },

    startPlay(p) {
      const sessionId = nextToken++;
      set({ screen: "play", play: { ...p, sessionId }, report: null, founding: null });
      return sessionId;
    },

    endPlay(r) {
      const { screen, play } = get();
      if (screen !== "play" || !play || play.sessionId !== r.sessionId) return false;
      set({ screen: "report", report: r, play: null });
      return true;
    },

    reportSummary(sessionId, summary, summarySource) {
      const { report } = get();
      if (!report || report.sessionId !== sessionId) return false;
      set({ report: { ...report, summary, summarySource } });
      return true;
    },

    toTitle() {
      set({ screen: "title", founding: null, play: null, report: null, landmarkModels: {} });
    },

    setLandmarkModel(id, s) {
      set((st) => ({ landmarkModels: { ...st.landmarkModels, [id]: s } }));
    },

    resetLandmarkModels() {
      set({ landmarkModels: {} });
    },
  }));
}

export const cityStore = createCityStore();
export function useCity<T>(selector: (s: CityState) => T): T {
  return useStore(cityStore, selector);
}

// ---- live play overlays ----------------------------------------------------------

export interface Toast {
  id: number;
  tone: "info" | "good" | "warn" | "danger";
  title: string;
  body?: string;
}

export interface FateLogEntry extends FateResult {
  id: number;
  at: number;
}

export type Overlay = "none" | "power" | "water" | "pollution" | "land_value" | "traffic";

export interface SaveStatus {
  state: "saving" | "saved" | "error";
  at: number;
  detail: string;
}

export interface CityPlayState {
  sessionId: number;
  ready: boolean;
  error: string | null;
  hud: CityHud | null;
  telemetry: CityTelemetry | null;
  tool: CityTool;
  preview: { valid: boolean; cost: number; label: string } | null;
  inspect: TileInspection | null;
  overlay: Overlay;
  menuOpen: boolean;
  debugOpen: boolean;
  panels: { council: boolean; gazette: boolean; goals: boolean };
  toasts: Toast[];
  gazette: GazetteItem[];
  fateLog: FateLogEntry[];
  fateStats: FateStats;
  /** council chat */
  chatMember: string | null;
  chats: Record<string, ChatMessage[]>;
  streaming: { memberId: string; text: string } | null;
  councilMemory: Record<string, CouncilMemory>;
  saveStatus: SaveStatus | null;
  /** disasters that ended during this session */
  disastersSurvived: number;
}

const initialPlay = (sessionId: number): Omit<CityPlayState, "panels" | "debugOpen"> => ({
  sessionId,
  ready: false,
  error: null,
  hud: null,
  telemetry: null,
  tool: { kind: "inspect" },
  preview: null,
  inspect: null,
  overlay: "none",
  menuOpen: false,
  toasts: [],
  gazette: [],
  fateLog: [],
  fateStats: { inFlight: false, requests: 0, fallbacks: 0, dropped: 0 },
  chatMember: null,
  chats: {},
  streaming: null,
  councilMemory: {},
  saveStatus: null,
  disastersSurvived: 0,
});

const wide = () => typeof window === "undefined" || typeof window.matchMedia !== "function" || window.matchMedia("(min-width: 900px)").matches;

export const cityPlayStore = createStore<CityPlayState & { reset(sessionId: number): void; patch(p: Partial<CityPlayState>): void }>()((set) => ({
  ...initialPlay(0),
  debugOpen: false,
  panels: { council: true, gazette: true, goals: true },
  reset: (sessionId) => {
    const w = wide();
    set((s) => ({ ...initialPlay(sessionId), debugOpen: s.debugOpen, panels: { council: w, gazette: w, goals: w } }));
  },
  patch: (p) => set(p),
}));

export function useCityPlay<T>(selector: (s: CityPlayState) => T): T {
  return useStore(cityPlayStore, selector);
}

export type PanelName = keyof CityPlayState["panels"];

/** Toggles a dock panel. On narrow screens opening one collapses the others so the map stays visible. */
export function togglePanel(name: PanelName) {
  cityPlayStore.setState((s) => {
    const opening = !s.panels[name];
    if (opening && !wide()) return { panels: { council: false, gazette: false, goals: false, [name]: true } };
    return { panels: { ...s.panels, [name]: opening } };
  });
}

let toastSeq = 1;
export function pushToast(t: Omit<Toast, "id">, ttlMs = 5000) {
  const id = toastSeq++;
  cityPlayStore.setState((s) => ({ toasts: [...s.toasts, { ...t, id }].slice(-5) }));
  setTimeout(() => cityPlayStore.setState((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) })), ttlMs);
}
