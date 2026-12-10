import type { CitySpec, CouncilChunk } from "@bimpee/shared/city";
import { realClock, type Clock } from "../director/directorLoop";

/**
 * The city gazette. Big events become short articles via POST
 * /api/city/gazette (SSE). Throttled: one article in flight, at most one
 * every `minGapMs`, except disasters, which jump the queue and only wait
 * `disasterGapMs`. Fate's own `news` directives are printed directly.
 * Offline (or on a failed stream) the article is a local line in the
 * gazette's voice. Pure: stream, clock and sink are injected.
 */

export type GazetteKind = "disaster" | "collapse" | "milestone" | "goal" | "economy" | "visitor" | "fate";

export const GAZETTE_PRIORITY: Record<GazetteKind, number> = {
  disaster: 3,
  collapse: 2,
  goal: 2,
  milestone: 2,
  fate: 2,
  economy: 1,
  visitor: 1,
};

export interface GazetteEvent {
  kind: GazetteKind;
  headline: string;
  /** what happened, sent to the model (<= 300 chars) */
  text: string;
  day: number;
}

export interface GazetteItem {
  id: number;
  kind: GazetteKind;
  headline: string;
  body: string;
  day: number;
  source: "claude" | "local" | "fate";
  status: "streaming" | "done";
}

export interface GazetteDeps {
  stream: (event: string, signal: AbortSignal) => AsyncIterable<CouncilChunk>;
  online: () => boolean;
  local: (ev: GazetteEvent) => string;
  /** upsert by item id (streaming updates reuse the id) */
  onItem: (item: GazetteItem) => void;
  clock?: Clock;
  minGapMs?: number;
  disasterGapMs?: number;
  maxQueue?: number;
  /** non-disaster events older than this are dropped from the queue */
  maxAgeMs?: number;
}

interface Queued {
  ev: GazetteEvent;
  at: number;
  seq: number;
}

export class GazetteDesk {
  private queue: Queued[] = [];
  private seq = 0;
  private nextId = 1;
  private busy = false;
  private lastStart = -Infinity;
  private timer: unknown = null;
  private ctrl: AbortController | null = null;
  private disposed = false;
  private readonly clock: Clock;
  private readonly minGap: number;
  private readonly disasterGap: number;
  private readonly maxQueue: number;
  private readonly maxAge: number;
  /** counts for the debug panel and tests */
  readonly stats = { published: 0, dropped: 0, local: 0 };

  constructor(private readonly deps: GazetteDeps) {
    this.clock = deps.clock ?? realClock;
    this.minGap = deps.minGapMs ?? 40_000;
    this.disasterGap = deps.disasterGapMs ?? 8_000;
    this.maxQueue = deps.maxQueue ?? 4;
    this.maxAge = deps.maxAgeMs ?? 120_000;
  }

  get pending() {
    return this.queue.length;
  }

  push(ev: GazetteEvent): void {
    if (this.disposed) return;
    const text = ev.text.slice(0, 300);
    if (this.queue.some((q) => q.ev.text === text)) return;
    this.queue.push({ ev: { ...ev, text, headline: ev.headline.slice(0, 120) }, at: this.clock.now(), seq: this.seq++ });
    this.queue.sort((a, b) => GAZETTE_PRIORITY[b.ev.kind] - GAZETTE_PRIORITY[a.ev.kind] || a.seq - b.seq);
    while (this.queue.length > this.maxQueue) {
      this.queue.pop();
      this.stats.dropped++;
    }
    this.pump();
  }

  /** Fate's `news` directive: printed as-is, no model call, not throttled. */
  publishDirect(headline: string, body: string, day: number): void {
    if (this.disposed) return;
    this.stats.published++;
    this.deps.onItem({ id: this.nextId++, kind: "fate", headline: headline.slice(0, 120), body: body.slice(0, 400), day, source: "fate", status: "done" });
  }

  dispose(): void {
    this.disposed = true;
    this.queue = [];
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.ctrl?.abort();
  }

  private pump(): void {
    if (this.disposed || this.busy || !this.queue.length) return;
    const now = this.clock.now();
    const before = this.queue.length;
    this.queue = this.queue.filter((q) => q.ev.kind === "disaster" || now - q.at <= this.maxAge);
    this.stats.dropped += before - this.queue.length;
    const top = this.queue[0];
    if (!top) return;
    const gap = top.ev.kind === "disaster" ? this.disasterGap : this.minGap;
    const wait = this.lastStart + gap - now;
    if (wait > 0) {
      if (this.timer !== null) this.clock.clearTimeout(this.timer);
      this.timer = this.clock.setTimeout(() => {
        this.timer = null;
        this.pump();
      }, wait);
      return;
    }
    this.queue.shift();
    this.lastStart = now;
    void this.publish(top.ev);
  }

  private async publish(ev: GazetteEvent): Promise<void> {
    this.busy = true;
    const id = this.nextId++;
    const item: GazetteItem = { id, kind: ev.kind, headline: ev.headline, body: "", day: ev.day, source: "claude", status: "streaming" };
    const localItem = (): GazetteItem => {
      this.stats.local++;
      return { ...item, body: this.deps.local(ev), source: "local", status: "done" };
    };
    try {
      if (!this.deps.online()) {
        this.deps.onItem(localItem());
        return;
      }
      this.ctrl = new AbortController();
      this.deps.onItem(item);
      let body = "";
      let failed = false;
      for await (const c of this.deps.stream(ev.text, this.ctrl.signal)) {
        if (this.disposed) return;
        if ("text" in c) {
          body += c.text;
          this.deps.onItem({ ...item, body });
        } else if ("error" in c) failed = true;
        else if ("done" in c) break;
      }
      if (this.disposed) return;
      this.deps.onItem(failed || !body.trim() ? localItem() : { ...item, body: body.trim(), status: "done" });
    } catch {
      if (!this.disposed) this.deps.onItem(localItem());
    } finally {
      this.stats.published++;
      this.ctrl = null;
      this.busy = false;
      if (!this.disposed) this.pump();
    }
  }
}

/** Groups building collapses: returns a count when `threshold` land within `windowMs`, then resets. */
export class CollapseCluster {
  private times: number[] = [];
  constructor(
    private readonly threshold = 3,
    private readonly windowMs = 6_000,
  ) {}
  add(now: number): number | null {
    this.times = this.times.filter((t) => now - t <= this.windowMs);
    this.times.push(now);
    if (this.times.length >= this.threshold) {
      const n = this.times.length;
      this.times = [];
      return n;
    }
    return null;
  }
}

// ---- local lines (offline / failed stream) ------------------------------------------

const OPENERS: Record<CitySpec["gazette"]["voice"], string[]> = {
  tabloid: ["SHOCK!", "You won't BELIEVE this:", "EXCLUSIVE:"],
  broadsheet: ["Officials confirmed today that", "In a development of note,", "Our correspondent reports that"],
  deadpan: ["Anyway,", "In other news,", "As expected by no one,"],
  hype: ["Let's GO:", "Huge news, people:", "Absolutely massive:"],
  noir: ["The city never sleeps, and tonight", "Rain on the windows. Word on the street:", "Somebody always pays. This time"],
};
const CLOSERS: Record<GazetteKind, string[]> = {
  disaster: ["Residents are urged to stay calm and stay indoors.", "The mayor's office has yet to comment.", "Emergency crews are on the scene."],
  collapse: ["Rubble crews expect a long week.", "Insurance adjusters are said to be weeping.", "Questions are being asked about building codes."],
  goal: ["The council is expected to take the credit.", "Citizens are cautiously proud.", "Somewhere, a ribbon is being cut."],
  milestone: ["The welcome sign will need repainting.", "Local bakeries report record demand.", "History, they say, is being made."],
  economy: ["Economists disagree, as usual.", "Shopkeepers are watching their ledgers.", "Markets are said to be 'reacting'."],
  visitor: ["Locals are pretending not to stare.", "The visitors' itinerary remains a mystery.", "Hotel rooms are filling fast."],
  fate: ["Fate, as ever, declined to comment.", "Nobody saw it coming.", "Stay tuned."],
};

function pick<T>(xs: T[], n: number): T {
  return xs[Math.abs(n) % xs.length]!;
}

export function localGazetteLine(spec: CitySpec, ev: GazetteEvent): string {
  const h = [...ev.text].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, ev.day);
  const opener = pick(OPENERS[spec.gazette.voice], h);
  const fact = ev.text.replace(/\.$/, "");
  const lower = /^[A-Z][a-z]/.test(fact) && !opener.endsWith(":") && !opener.endsWith("!") ? fact[0]!.toLowerCase() + fact.slice(1) : fact;
  return `${opener} ${lower} in ${spec.name}. ${pick(CLOSERS[ev.kind], h >> 3)}`;
}
