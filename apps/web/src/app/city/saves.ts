import type { CitySaveBody, CitySpec } from "@bimpee/shared/city";
import type { CityApi } from "./api";
import { deleteLocalCity, hiddenServerSaves, hideServerSave, readIndex, readSlots, unhideServerSave, writeLocalSave, type LocalWriteResult } from "./savesLocal";

/**
 * City saves: every save goes to localStorage (last 3 per city) and, when the
 * backend is up and the body is small enough, to PUT /api/city/saves/:id.
 * Listing merges both; loading prefers whichever copy is further along.
 * There is no server delete route, so "Delete" hides a server copy locally.
 */
export const SERVER_SAVE_MAX_BYTES = 1_400_000;

export interface SaveDeps {
  api: Pick<CityApi, "putSave" | "listSaves" | "getSave">;
  online: () => boolean;
  now?: () => Date;
}

export interface SaveRequest {
  cityId: string;
  spec: CitySpec;
  state: string;
  day: number;
  population: number;
  landmarks?: Record<string, string>;
}

export type ServerSaveStatus = "saved" | "skipped_offline" | "skipped_size" | "failed";

export interface SaveOutcome {
  local: LocalWriteResult;
  server: ServerSaveStatus;
  serverError?: string;
  bytes: number;
  at: string;
}

export function bodyBytes(body: CitySaveBody): number {
  return new TextEncoder().encode(JSON.stringify(body)).length;
}

export async function saveCity(req: SaveRequest, deps: SaveDeps, signal?: AbortSignal): Promise<SaveOutcome> {
  const at = (deps.now?.() ?? new Date()).toISOString();
  const day = Math.max(0, Math.floor(req.day));
  const population = Math.max(0, Math.floor(req.population));
  const local = writeLocalSave(req.cityId, { day, population, updatedAt: at, spec: req.spec, state: req.state, landmarks: req.landmarks });
  const body: CitySaveBody = { spec: req.spec, state: req.state, day, population };
  const bytes = bodyBytes(body);
  if (!deps.online()) return { local, server: "skipped_offline", bytes, at };
  if (bytes > SERVER_SAVE_MAX_BYTES || req.state.length > SERVER_SAVE_MAX_BYTES) return { local, server: "skipped_size", bytes, at };
  try {
    await deps.api.putSave(req.cityId, body, signal);
    unhideServerSave(req.cityId);
    return { local, server: "saved", bytes, at };
  } catch (e) {
    return { local, server: "failed", serverError: e instanceof Error ? e.message.slice(0, 160) : "save failed", bytes, at };
  }
}

export interface SaveEntry {
  id: string;
  cityName: string;
  day: number;
  population: number;
  updatedAt: string;
  local: boolean;
  server: boolean;
  accent?: string;
}

export async function listSaves(deps: SaveDeps, signal?: AbortSignal): Promise<{ entries: SaveEntry[]; serverError: string | null }> {
  const byId = new Map<string, SaveEntry>();
  for (const m of readIndex()) {
    byId.set(m.cityId, { id: m.cityId, cityName: m.cityName, day: m.day, population: m.population, updatedAt: m.updatedAt, local: true, server: false, accent: m.accent });
  }
  let serverError: string | null = null;
  if (deps.online()) {
    try {
      const hidden = hiddenServerSaves();
      for (const s of await deps.api.listSaves(signal)) {
        if (hidden.has(s.id)) continue;
        const prev = byId.get(s.id);
        if (!prev) byId.set(s.id, { id: s.id, cityName: s.cityName, day: s.day, population: s.population, updatedAt: s.updatedAt, local: false, server: true });
        else {
          const serverNewer = s.day > prev.day;
          byId.set(s.id, { ...prev, server: true, ...(serverNewer ? { day: s.day, population: s.population, updatedAt: s.updatedAt } : {}) });
        }
      }
    } catch (e) {
      serverError = e instanceof Error ? e.message.slice(0, 120) : "could not list server saves";
    }
  }
  return { entries: [...byId.values()].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)), serverError };
}

export interface LoadedSave {
  cityId: string;
  spec: CitySpec;
  state: string;
  day: number;
  population: number;
  landmarks: Record<string, string>;
  from: "local" | "server";
}

/** Loads the furthest-along copy: local unless the server one is on a later day (or there is no local copy). */
export async function loadSave(entry: Pick<SaveEntry, "id" | "day" | "local" | "server">, deps: SaveDeps, signal?: AbortSignal): Promise<LoadedSave | null> {
  const local = entry.local ? (readSlots(entry.id)[0] ?? null) : null;
  const wantServer = entry.server && deps.online() && (!local || entry.day > local.day);
  if (wantServer) {
    try {
      const s = await deps.api.getSave(entry.id, signal);
      return { cityId: entry.id, spec: s.spec, state: s.state, day: s.day, population: s.population, landmarks: local?.landmarks ?? {}, from: "server" };
    } catch {
      /* fall through to the local copy */
    }
  }
  if (local) return { cityId: entry.id, spec: local.spec, state: local.state, day: local.day, population: local.population, landmarks: local.landmarks ?? {}, from: "local" };
  return null;
}

export function deleteSave(entry: Pick<SaveEntry, "id" | "local" | "server">) {
  if (entry.local) deleteLocalCity(entry.id);
  if (entry.server) hideServerSave(entry.id);
}
