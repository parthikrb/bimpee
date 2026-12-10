import { z } from "zod";
import {
  CityFateResponseSchema,
  CityMemorySchema,
  CitySaveBodySchema,
  CitySaveMetaSchema,
  CitySpecResponseSchema,
  LandmarkModelResponseSchema,
  type CityFateRequest,
  type CityFateResponse,
  type CityMemory,
  type CitySaveBody,
  type CitySaveMeta,
  type CitySessionReport,
  type CitySpecRequest,
  type CitySpecResponse,
  type CouncilChatRequest,
  type CouncilChunk,
  type GazetteRequest,
  type LandmarkModelResponse,
} from "@bimpee/shared/city";
import { authHeaders } from "../api/identity";
import { ApiError, rawRequest, requestJson, type HttpDeps } from "../api/http";
import { readCityStream } from "./sse";

export const CITY_TIMEOUTS = {
  spec: 30_000,
  fate: 9_000,
  streamConnect: 8_000,
  streamTotal: 30_000,
  session: 20_000,
  memory: 8_000,
  savesList: 8_000,
  saveGet: 15_000,
  savePut: 20_000,
  landmark: 10_000,
} as const;

const SessionResponseSchema = z.object({ summary: z.string() });
const SavesListSchema = z.object({ saves: z.array(CitySaveMetaSchema) });

export interface CityApi {
  spec(req: CitySpecRequest, signal?: AbortSignal): Promise<CitySpecResponse>;
  fate(req: CityFateRequest, signal?: AbortSignal): Promise<CityFateResponse>;
  council(req: CouncilChatRequest, signal?: AbortSignal): AsyncGenerator<CouncilChunk>;
  gazette(req: GazetteRequest, signal?: AbortSignal): AsyncGenerator<CouncilChunk>;
  memory(signal?: AbortSignal): Promise<CityMemory>;
  session(report: CitySessionReport, signal?: AbortSignal): Promise<{ summary: string }>;
  listSaves(signal?: AbortSignal): Promise<CitySaveMeta[]>;
  getSave(id: string, signal?: AbortSignal): Promise<CitySaveBody>;
  putSave(id: string, body: CitySaveBody, signal?: AbortSignal): Promise<CitySaveMeta>;
  /** POST /api/city/landmark. A 429 (quota) surfaces as ApiError{kind:"http", status:429}. */
  landmark(prompt: string, signal?: AbortSignal): Promise<LandmarkModelResponse>;
}

export function createCityApi(deps: HttpDeps): CityApi {
  return {
    spec: (req, signal) => requestJson(deps, "POST", "/api/city/spec", req, CitySpecResponseSchema, { timeoutMs: CITY_TIMEOUTS.spec, signal }),
    fate: (req, signal) => requestJson(deps, "POST", "/api/city/fate", req, CityFateResponseSchema, { timeoutMs: CITY_TIMEOUTS.fate, signal }),
    council: (req, signal) => stream(deps, "/api/city/council", req, signal),
    gazette: (req, signal) => stream(deps, "/api/city/gazette", req, signal),
    memory: (signal) => requestJson(deps, "GET", "/api/city/memory", undefined, CityMemorySchema, { timeoutMs: CITY_TIMEOUTS.memory, signal }),
    session: (report, signal) => requestJson(deps, "POST", "/api/city/session", report, SessionResponseSchema, { timeoutMs: CITY_TIMEOUTS.session, signal }),
    listSaves: async (signal) =>
      (await requestJson(deps, "GET", "/api/city/saves", undefined, SavesListSchema, { timeoutMs: CITY_TIMEOUTS.savesList, signal })).saves,
    getSave: (id, signal) =>
      requestJson(deps, "GET", `/api/city/saves/${encodeURIComponent(id)}`, undefined, CitySaveBodySchema, { timeoutMs: CITY_TIMEOUTS.saveGet, signal }),
    putSave: (id, body, signal) =>
      requestJson(deps, "PUT", `/api/city/saves/${encodeURIComponent(id)}`, body, CitySaveMetaSchema, { timeoutMs: CITY_TIMEOUTS.savePut, signal }),
    landmark: (prompt, signal) =>
      requestJson(deps, "POST", "/api/city/landmark", { prompt }, LandmarkModelResponseSchema, { timeoutMs: CITY_TIMEOUTS.landmark, signal }),
  };
}

async function* stream(deps: HttpDeps, path: string, body: unknown, signal?: AbortSignal): AsyncGenerator<CouncilChunk> {
  const total = new AbortController();
  const totalTimer = setTimeout(() => total.abort(), CITY_TIMEOUTS.streamTotal);
  const onOuter = () => total.abort();
  signal?.addEventListener("abort", onOuter, { once: true });
  if (signal?.aborted) total.abort();
  try {
    const { res, done } = await rawRequest(deps, "POST", path, body, { timeoutMs: CITY_TIMEOUTS.streamConnect, signal: total.signal }, "text/event-stream");
    done();
    if (!res.body) throw new ApiError("parse", `${path}: empty body`);
    if ((res.headers.get("content-type") ?? "").includes("application/json")) {
      const j = (await res.json()) as unknown;
      if (j && typeof j === "object" && typeof (j as { text?: unknown }).text === "string") yield { text: (j as { text: string }).text };
      yield { done: true };
      return;
    }
    yield* readCityStream(res.body, total.signal);
  } finally {
    clearTimeout(totalTimer);
    signal?.removeEventListener("abort", onOuter);
  }
}

const base = (import.meta.env.VITE_API_BASE ?? "").replace(/\/+$/, "");

/** App-wide city API client: same auth headers, timeouts and error kinds as the roguelite client. */
export const cityApi = createCityApi({
  baseUrl: base,
  fetch: (...args) => globalThis.fetch(...args),
  headers: authHeaders,
});
