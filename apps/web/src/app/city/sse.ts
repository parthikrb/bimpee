import { z } from "zod";
import { CouncilMemorySchema, type CouncilChunk } from "@bimpee/shared/city";
import { SseParser } from "../api/sse";

/**
 * City SSE streams (/api/city/council and /api/city/gazette): `{text}` chunks,
 * then for the council a `{memory: CouncilMemory}` event, then `{done:true}`
 * (or `{error}` then `{done}`). Anything else is ignored, never rendered.
 */
export const CouncilChunkSchema: z.ZodType<CouncilChunk> = z.union([
  z.object({ text: z.string() }),
  z.object({ memory: CouncilMemorySchema }),
  z.object({ done: z.literal(true) }),
  z.object({ error: z.string() }),
]);

function parseOne(raw: string): CouncilChunk | null {
  try {
    const p = CouncilChunkSchema.safeParse(JSON.parse(raw));
    return p.success ? p.data : null;
  } catch {
    return null;
  }
}

/** One SSE event payload -> chunks (tolerates several JSON objects on separate lines). */
export function councilPayloadToChunks(payload: string): CouncilChunk[] {
  const whole = parseOne(payload);
  if (whole) return [whole];
  return payload
    .split("\n")
    .map((l) => parseOne(l.trim()))
    .filter((c): c is CouncilChunk => c !== null);
}

/** Reads a fetch body as city chunks; stops after {done:true}. */
export async function* readCityStream(body: ReadableStream<Uint8Array>, signal?: AbortSignal): AsyncGenerator<CouncilChunk> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const parser = new SseParser();
  try {
    while (true) {
      if (signal?.aborted) return;
      const { value, done } = await reader.read();
      const payloads = done ? [...parser.push(decoder.decode()), ...parser.end()] : parser.push(decoder.decode(value, { stream: true }));
      for (const p of payloads) {
        for (const c of councilPayloadToChunks(p)) {
          yield c;
          if ("done" in c) return;
        }
      }
      if (done) return;
    }
  } finally {
    try {
      await reader.cancel();
      reader.releaseLock();
    } catch {
      /* already closed */
    }
  }
}

/** Collected result of a whole council/gazette stream. */
export interface StreamOutcome {
  text: string;
  memory: z.infer<typeof CouncilMemorySchema> | null;
  error: string | null;
}

/** Drains chunks, calling `onText` with the growing text. Never throws for `{error}` chunks: it reports them. */
export async function drainCityStream(chunks: AsyncIterable<CouncilChunk>, onText?: (full: string, delta: string) => void): Promise<StreamOutcome> {
  const out: StreamOutcome = { text: "", memory: null, error: null };
  for await (const c of chunks) {
    if ("text" in c) {
      out.text += c.text;
      onText?.(out.text, c.text);
    } else if ("memory" in c) out.memory = c.memory;
    else if ("error" in c) out.error = c.error;
    else if ("done" in c) break;
  }
  return out;
}
