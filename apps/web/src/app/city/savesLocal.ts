import { CitySpecSchema, type CitySpec } from "@bimpee/shared/city";
import { readJson, readString, tryWriteString, writeJson, writeString } from "../lib/storage";

/**
 * Local (localStorage) city saves. Light on purpose: the hub imports this to
 * show "continue" info without pulling the city UI.
 *
 *   city.index          LocalSaveMeta[]   newest first, one entry per city
 *   city.save.<cityId>  LocalSaveSlot[]   newest first, at most KEEP_PER_CITY
 *   city.hidden         string[]          server save ids the player deleted here
 */
export const KEEP_PER_CITY = 3;
/** Fired on window after local saves change (the hub's "continue" line listens). */
export const SAVES_CHANGED_EVENT = "bimpee:city-saves";

function announce() {
  try {
    if (typeof window !== "undefined") window.dispatchEvent(new Event(SAVES_CHANGED_EVENT));
  } catch {
    /* non-DOM env */
  }
}
const INDEX_KEY = "city.index";
const HIDDEN_KEY = "city.hidden";
const slotKey = (cityId: string) => `city.save.${cityId}`;

export interface LocalSaveMeta {
  cityId: string;
  cityName: string;
  day: number;
  population: number;
  updatedAt: string;
  accent?: string;
}

export interface LocalSaveSlot {
  day: number;
  population: number;
  updatedAt: string;
  spec: CitySpec;
  /** CityHandle.serialize() output */
  state: string;
  /** landmark id -> generated model URL, re-sent to the game after a load */
  landmarks?: Record<string, string>;
}

const isMeta = (v: unknown): v is LocalSaveMeta =>
  !!v && typeof v === "object" && typeof (v as LocalSaveMeta).cityId === "string" && typeof (v as LocalSaveMeta).cityName === "string" && typeof (v as LocalSaveMeta).day === "number";

export function readIndex(): LocalSaveMeta[] {
  const raw = readJson<unknown>(INDEX_KEY, []);
  return Array.isArray(raw) ? raw.filter(isMeta).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)) : [];
}

function writeIndex(list: LocalSaveMeta[]): boolean {
  return tryWriteString(INDEX_KEY, JSON.stringify(list));
}

export function readSlots(cityId: string): LocalSaveSlot[] {
  const raw = readJson<unknown>(slotKey(cityId), []);
  if (!Array.isArray(raw)) return [];
  const out: LocalSaveSlot[] = [];
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    if (typeof o.state !== "string" || typeof o.day !== "number") continue;
    const spec = CitySpecSchema.safeParse(o.spec);
    if (!spec.success) continue;
    out.push({
      day: o.day,
      population: typeof o.population === "number" ? o.population : 0,
      updatedAt: typeof o.updatedAt === "string" ? o.updatedAt : new Date(0).toISOString(),
      spec: spec.data,
      state: o.state,
      landmarks: o.landmarks && typeof o.landmarks === "object" ? (o.landmarks as Record<string, string>) : undefined,
    });
  }
  return out;
}

export function latestLocal(cityId: string): LocalSaveSlot | null {
  return readSlots(cityId)[0] ?? null;
}

/** Most recently played city (hub "continue" line). */
export function lastCity(): LocalSaveMeta | null {
  return readIndex()[0] ?? null;
}

export type LocalWriteResult = { ok: true; kept: number; pruned: number } | { ok: false; error: string };

/**
 * Prepends a snapshot, keeps the newest KEEP_PER_CITY, and survives quota
 * errors by dropping this city's oldest snapshots, then other cities' oldest,
 * before giving up.
 */
export function writeLocalSave(cityId: string, slot: LocalSaveSlot, keep = KEEP_PER_CITY): LocalWriteResult {
  let slots = [slot, ...readSlots(cityId)].slice(0, Math.max(1, keep));
  let pruned = 0;
  const others = () =>
    readIndex()
      .filter((m) => m.cityId !== cityId)
      .sort((a, b) => a.updatedAt.localeCompare(b.updatedAt));
  // eslint-disable-next-line no-constant-condition
  while (true) {
    if (tryWriteString(slotKey(cityId), JSON.stringify(slots))) break;
    if (slots.length > 1) {
      slots = slots.slice(0, -1);
      pruned++;
      continue;
    }
    // Only the new snapshot left: make room by trimming the oldest other city.
    const victim = others().find((m) => readSlots(m.cityId).length > 0);
    if (!victim) return { ok: false, error: "browser storage is full" };
    const vs = readSlots(victim.cityId);
    if (vs.length > 1) tryWriteString(slotKey(victim.cityId), JSON.stringify(vs.slice(0, -1)));
    else deleteLocalCity(victim.cityId);
    pruned++;
  }
  const meta: LocalSaveMeta = {
    cityId,
    cityName: slot.spec.name,
    day: slot.day,
    population: slot.population,
    updatedAt: slot.updatedAt,
    accent: slot.spec.palette.accent,
  };
  writeIndex([meta, ...readIndex().filter((m) => m.cityId !== cityId)]);
  announce();
  return { ok: true, kept: slots.length, pruned };
}

export function deleteLocalCity(cityId: string) {
  writeString(slotKey(cityId), null);
  writeIndex(readIndex().filter((m) => m.cityId !== cityId));
  announce();
}

export function hiddenServerSaves(): Set<string> {
  const raw = readJson<unknown>(HIDDEN_KEY, []);
  return new Set(Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : []);
}

export function hideServerSave(id: string) {
  const s = hiddenServerSaves();
  s.add(id);
  writeJson(HIDDEN_KEY, [...s].slice(-100));
}

export function unhideServerSave(id: string) {
  const s = hiddenServerSaves();
  if (!s.delete(id)) return;
  writeJson(HIDDEN_KEY, [...s]);
}

export const hasLocalStorage = () => readString(INDEX_KEY) !== null;
