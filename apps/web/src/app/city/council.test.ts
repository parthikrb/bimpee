import { describe, expect, it } from "vitest";
import type { CouncilChunk } from "@bimpee/shared/city";
import { avatarGlyph, buildCouncilRequest, cannedReply, cannedStream, memoryDiff, type ChatMessage } from "./council";
import { councilPayloadToChunks, drainCityStream, readCityStream } from "./sse";
import { sseBody, spec, tel } from "./test/helpers";

describe("council SSE parsing", () => {
  it("parses text chunks, the memory event and done, across arbitrary chunk boundaries", async () => {
    const memory = { approval: 0.42, notes: ["promised me a park in Riverside"] };
    const wire = [`data: {"text":"Hello, "}`, `data: {"text":"Mayor."}`, ": keep-alive", `data: ${JSON.stringify({ memory })}`, `data: {"done":true}`, `data: {"text":"ignored after done"}`]
      .map((l) => `${l}\r\n\r\n`)
      .join("");
    const got: CouncilChunk[] = [];
    for await (const c of readCityStream(sseBody(wire, 5))) got.push(c);
    expect(got).toEqual([{ text: "Hello, " }, { text: "Mayor." }, { memory }, { done: true }]);
  });

  it("drains to text + memory + error, and rejects malformed memory", async () => {
    const out = await drainCityStream(
      (async function* () {
        yield { text: "a" };
        yield { error: "the council member is unavailable" };
        yield { done: true as const };
      })(),
    );
    expect(out).toEqual({ text: "a", memory: null, error: "the council member is unavailable" });
    expect(councilPayloadToChunks(JSON.stringify({ memory: { approval: 5, notes: [] } }))).toEqual([]);
    expect(councilPayloadToChunks('{"text":"x"}\n{"done":true}')).toEqual([{ text: "x" }, { done: true }]);
    expect(councilPayloadToChunks("<img src=x onerror=alert(1)>")).toEqual([]);
  });
});

describe("council memory and requests", () => {
  it("computes approval delta and the notes the member will remember", () => {
    const d = memoryDiff({ approval: 0.1, notes: ["old"] }, { approval: 0.25, notes: ["old", "promised a park"] });
    expect(d).toEqual({ approvalDelta: 0.15, approval: 0.25, newNotes: ["promised a park"] });
    expect(memoryDiff(undefined, { approval: -0.2, notes: [] }).approvalDelta).toBe(-0.2);
  });

  it("builds a valid request: history capped at 20 turns, the mayor's message last, text clipped", () => {
    const history: ChatMessage[] = Array.from({ length: 30 }, (_, i) => ({ from: i % 2 ? "member" : "mayor", text: `m${i}`, at: i }));
    history.push({ from: "member", text: "failed", at: 99, error: true });
    const req = buildCouncilRequest(spec, tel(), spec.council[0]!.id, history, "x".repeat(900));
    expect(req.history).toHaveLength(20);
    expect(req.history.at(-1)).toEqual({ from: "mayor", text: "x".repeat(600) });
    expect(req.history.some((h) => h.text === "failed")).toBe(false);
  });

  it("answers offline in persona and remembers promises", async () => {
    const vera = spec.council.find((m) => m.role === "environmentalist")!;
    const r = cannedReply(vera, "I promise to build a park by the river", { approval: 0, notes: [] });
    expect(r.text.length).toBeGreaterThan(10);
    expect(r.memory.approval).toBeGreaterThan(0);
    expect(r.memory.notes[0]).toMatch(/promised/);
    const got: CouncilChunk[] = [];
    for await (const c of cannedStream(r)) got.push(c);
    expect(got.filter((c) => "text" in c).map((c) => (c as { text: string }).text).join("")).toBe(r.text);
    expect(got.at(-2)).toEqual({ memory: r.memory });
    expect(got.at(-1)).toEqual({ done: true });
  });

  it("generates stable avatar glyphs from name and role", () => {
    const a = avatarGlyph("Dr. Mei Lin", "scientist");
    expect(a).toEqual(avatarGlyph("Dr. Mei Lin", "scientist"));
    expect(a.initials).toBe("ML");
    expect(a.shape).toBe("hex");
    expect(avatarGlyph("Otto Brannock", "industrialist").shape).toBe("square");
    expect(avatarGlyph("Vera", "environmentalist").initials).toBe("VE");
  });
});
