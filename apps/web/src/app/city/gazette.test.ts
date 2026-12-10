import { describe, expect, it } from "vitest";
import type { CouncilChunk } from "@bimpee/shared/city";
import { CollapseCluster, GazetteDesk, localGazetteLine, type GazetteEvent, type GazetteItem } from "./gazette";
import { FakeClock, flush, spec } from "./test/helpers";

async function* chunks(...cs: CouncilChunk[]) {
  for (const c of cs) yield c;
}

function setup(opts: { online?: boolean; stream?: (event: string) => AsyncIterable<CouncilChunk> } = {}) {
  const clock = new FakeClock();
  const items = new Map<number, GazetteItem>();
  const streamed: string[] = [];
  const desk = new GazetteDesk({
    stream: (event) => {
      streamed.push(event);
      return opts.stream ? opts.stream(event) : chunks({ text: "An article " }, { text: "about it." }, { done: true });
    },
    online: () => opts.online ?? true,
    local: (ev) => localGazetteLine(spec, ev),
    onItem: (it) => items.set(it.id, it),
    clock,
    minGapMs: 40_000,
    disasterGapMs: 8_000,
  });
  return { desk, clock, items, streamed };
}

const ev = (kind: GazetteEvent["kind"], text: string, day = 3): GazetteEvent => ({ kind, headline: text, text, day });

describe("GazetteDesk", () => {
  it("streams an article for a big event and finalizes it", async () => {
    const { desk, items, streamed } = setup();
    desk.push(ev("milestone", "Population reaches 1,000"));
    await flush();
    expect(streamed).toEqual(["Population reaches 1,000"]);
    const it = [...items.values()][0]!;
    expect(it).toMatchObject({ kind: "milestone", body: "An article about it.", status: "done", source: "claude" });
  });

  it("throttles: one article per gap; later events wait their turn", async () => {
    const { desk, clock, streamed } = setup();
    desk.push(ev("economy", "Boom"));
    await flush();
    desk.push(ev("milestone", "Milestone"));
    await flush();
    expect(streamed).toEqual(["Boom"]);
    clock.advance(39_000);
    await flush();
    expect(streamed).toHaveLength(1);
    clock.advance(1_000);
    await flush();
    expect(streamed).toEqual(["Boom", "Milestone"]);
  });

  it("gives disasters priority: they jump the queue and only wait the short gap", async () => {
    const { desk, clock, streamed } = setup();
    desk.push(ev("economy", "Boom"));
    await flush();
    desk.push(ev("visitor", "Tourists"));
    desk.push(ev("milestone", "Milestone"));
    desk.push(ev("disaster", "Tornado!"));
    expect(desk.pending).toBe(3);
    clock.advance(8_000);
    await flush();
    expect(streamed).toEqual(["Boom", "Tornado!"]);
    clock.advance(40_000);
    await flush();
    expect(streamed[2]).toBe("Milestone");
  });

  it("caps the queue (dropping the least important) and expires stale non-disaster news", async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const { desk, clock, streamed } = setup({
      stream: () =>
        (async function* () {
          await gate;
          yield { text: "slow article" };
          yield { done: true as const };
        })(),
    });
    desk.push(ev("economy", "first"));
    await flush();
    for (let i = 0; i < 6; i++) desk.push(ev(i % 2 ? "visitor" : "milestone", `e${i}`));
    expect(desk.pending).toBe(4);
    expect(desk.stats.dropped).toBe(2);
    clock.advance(200_000);
    release();
    await flush();
    await flush();
    expect(streamed).toEqual(["first"]);
    expect(desk.pending).toBe(0);
  });

  it("dedupes identical queued events", async () => {
    const { desk } = setup();
    desk.push(ev("economy", "a"));
    await flush();
    desk.push(ev("milestone", "same"));
    desk.push(ev("milestone", "same"));
    expect(desk.pending).toBe(1);
  });

  it("uses local lines offline and when the stream errors", async () => {
    const off = setup({ online: false });
    off.desk.push(ev("disaster", "Flood in the lower town"));
    await flush();
    const item = [...off.items.values()][0]!;
    expect(item.source).toBe("local");
    expect(item.body).toContain(spec.name);
    expect(off.streamed).toHaveLength(0);

    const bad = setup({ stream: () => chunks({ error: "the gazette is unavailable" }, { done: true }) });
    bad.desk.push(ev("goal", "Goal met"));
    await flush();
    expect([...bad.items.values()][0]).toMatchObject({ source: "local", status: "done" });
  });

  it("prints Fate news directly, unthrottled, and stops after dispose", async () => {
    const { desk, items, clock, streamed } = setup();
    desk.push(ev("economy", "busy"));
    await flush();
    desk.publishDirect("Fate speaks", "Something stirs.", 4);
    expect([...items.values()].find((i) => i.source === "fate")).toMatchObject({ headline: "Fate speaks", body: "Something stirs.", kind: "fate" });
    desk.push(ev("milestone", "later"));
    desk.dispose();
    clock.advance(100_000);
    await flush();
    expect(streamed).toEqual(["busy"]);
  });
});

describe("CollapseCluster", () => {
  it("reports clusters of collapses inside the window", () => {
    const c = new CollapseCluster(3, 6000);
    expect(c.add(0)).toBeNull();
    expect(c.add(1000)).toBeNull();
    expect(c.add(2000)).toBe(3);
    expect(c.add(3000)).toBeNull();
    expect(c.add(20_000)).toBeNull();
    expect(c.add(30_000)).toBeNull();
  });
});
