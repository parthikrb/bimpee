import type { CityTelemetry, CitySpec, CouncilChatRequest, CouncilChunk, CouncilMember, CouncilMemory } from "@bimpee/shared/city";
import { readJson, writeJson } from "../lib/storage";

/**
 * The council: three members who remember the mayor. Chat history is kept per
 * member per city in localStorage (last 20 messages). Replies stream from
 * /api/city/council; offline, members answer with canned lines built from
 * their persona. A `{memory}` event shows what changed ("Vera will remember that").
 */

export const HISTORY_LIMIT = 20;
export const MESSAGE_MAX = 600;

export interface MemoryChange {
  approvalDelta: number;
  approval: number;
  newNotes: string[];
}

export interface ChatMessage {
  from: "mayor" | "member";
  text: string;
  at: number;
  /** member replies only: what the member now remembers */
  memory?: MemoryChange;
  source?: "claude" | "local";
  error?: boolean;
}

const histKey = (cityId: string, memberId: string) => `city.council.${cityId}.${memberId}`;
const memKey = (cityId: string) => `city.councilMemory.${cityId}`;

export function loadHistory(cityId: string, memberId: string): ChatMessage[] {
  const raw = readJson<unknown>(histKey(cityId, memberId), []);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (m): m is ChatMessage =>
        !!m && typeof m === "object" && ((m as ChatMessage).from === "mayor" || (m as ChatMessage).from === "member") && typeof (m as ChatMessage).text === "string",
    )
    .slice(-HISTORY_LIMIT);
}

export function saveHistory(cityId: string, memberId: string, msgs: ChatMessage[]) {
  writeJson(histKey(cityId, memberId), msgs.slice(-HISTORY_LIMIT));
}

export function loadCouncilMemory(cityId: string): Record<string, CouncilMemory> {
  const raw = readJson<unknown>(memKey(cityId), {});
  return raw && typeof raw === "object" ? (raw as Record<string, CouncilMemory>) : {};
}

export function saveCouncilMemory(cityId: string, mem: Record<string, CouncilMemory>) {
  writeJson(memKey(cityId), mem);
}

/** The request body for the council route: previous turns plus the mayor's new message (last). */
export function buildCouncilRequest(spec: CitySpec, telemetry: CityTelemetry, memberId: string, history: ChatMessage[], message: string): CouncilChatRequest {
  const turns = history
    .filter((m) => !m.error && m.text.trim())
    .map((m) => ({ from: m.from, text: m.text.slice(0, MESSAGE_MAX) }))
    .slice(-(HISTORY_LIMIT - 1));
  return { spec, telemetry, memberId, history: [...turns, { from: "mayor", text: message.slice(0, MESSAGE_MAX) }] };
}

export function memoryDiff(prev: CouncilMemory | undefined, next: CouncilMemory): MemoryChange {
  const before = new Set(prev?.notes ?? []);
  return {
    approvalDelta: Math.round((next.approval - (prev?.approval ?? 0)) * 100) / 100,
    approval: next.approval,
    newNotes: next.notes.filter((n) => !before.has(n)),
  };
}

export function firstName(member: CouncilMember): string {
  const parts = member.name.replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, "").split(/\s+/);
  return parts[0] || member.name;
}

/** Telemetry stand-in for before the sim's first report (the council route requires one). */
export function emptyTelemetry(cityId: string, spec: CitySpec): CityTelemetry {
  return {
    cityId,
    day: 1,
    hour: spec.climate.startHour,
    population: 0,
    funds: spec.economy.startingFunds,
    incomePerDay: 0,
    expensesPerDay: 0,
    taxRate: spec.economy.taxRate,
    happiness: 0.5,
    demand: { residential: 0.5, commercial: 0.2, industrial: 0.3 },
    power: { supply: 0, demand: 0, greenShare: 0 },
    water: { supply: 0, demand: 0 },
    trafficCongestion: 0,
    unemployment: 0,
    pollution: 0,
    buildings: {},
    damagedBuildings: 0,
    activeDisasters: [],
    recentPlayerActions: [],
    recentEvents: [],
    recentDirectives: [],
    councilApproval: Object.fromEntries(spec.council.map((m) => [m.id, 0])),
    openMotions: 0,
    goals: spec.goals.map((g) => ({ description: g.description, progress: 0, daysLeft: g.byDay })),
  };
}

// ---- offline replies --------------------------------------------------------------

const TOPICS: { re: RegExp; topic: string }[] = [
  { re: /\b(park|tree|green|nature|forest)/i, topic: "green" },
  { re: /\b(tax|taxes|money|budget|funds|cost)/i, topic: "money" },
  { re: /\b(power|coal|wind|solar|energy|electric)/i, topic: "power" },
  { re: /\b(factory|industr|jobs|work)/i, topic: "industry" },
  { re: /\b(school|science|research|study|clinic|health)/i, topic: "knowledge" },
  { re: /\b(disaster|quake|earthquake|tornado|flood|fire|meteor|safe)/i, topic: "safety" },
  { re: /\b(promise|i will|i'll|swear|commit)/i, topic: "promise" },
  { re: /\b(hello|hi|hey|greetings|good (morning|evening))/i, topic: "hello" },
];

const ROLE_TAKES: Record<CouncilMember["role"], Partial<Record<string, string>> & { default: string }> = {
  environmentalist: {
    green: "Now you're speaking my language. Plant it and I'll be there with a shovel.",
    power: "Wind and sun, Mayor. Every coal plant is a promise broken to the next generation.",
    industry: "Jobs, yes. Smokestacks over the river, no.",
    money: "Clean air doesn't show up on the balance sheet, but people feel it.",
    default: "Whatever we decide, I want to still see stars over this city.",
  },
  industrialist: {
    money: "Keep taxes lean and the factories will do the rest.",
    power: "Cheap, reliable power. Everything else is poetry.",
    industry: "Zone it near the water and the rail. You'll thank me at the next budget.",
    green: "Parks are nice. Paychecks are nicer.",
    default: "Show me the numbers, Mayor, and I'll show you a city that works.",
  },
  scientist: {
    knowledge: "Finally, an evidence-based mayor. Fund it and I'll publish the results.",
    safety: "Preparedness is cheaper than recovery. I have the data.",
    power: "Diversify the grid. Single points of failure are how cities go dark.",
    default: "Interesting hypothesis. Let's test it and see what the city says.",
  },
  populist: {
    money: "The people are tired of paying for things they never see.",
    default: "Ask the folks at the bus stop, Mayor. They'll tell you what matters.",
  },
  rival_mayor: {
    default: "Bold. I'd have done it differently, of course. Better, probably.",
    promise: "Promises are cheap, Mayor. I keep a list.",
  },
  historian: {
    default: "Every great city made this choice once. Not all of them chose well.",
    safety: "This valley has burned before. Read the old ledgers.",
  },
};

/** A short in-character reply for offline mode, plus a small memory update. */
export function cannedReply(member: CouncilMember, message: string, prev: CouncilMemory | undefined): { text: string; memory: CouncilMemory } {
  const topic = TOPICS.find((t) => t.re.test(message))?.topic ?? "default";
  const takes = ROLE_TAKES[member.role];
  let text: string;
  if (topic === "hello") text = `Mayor. ${takes.default}`;
  else if (topic === "promise") text = takes.promise ?? `I'll hold you to that, Mayor. ${takes.default}`;
  else text = takes[topic] ?? takes.default;
  const agendaHit = member.agenda
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((w) => w.length > 4)
    .some((w) => message.toLowerCase().includes(w));
  const approval = Math.max(-1, Math.min(1, (prev?.approval ?? 0) + (agendaHit || topic === "promise" ? 0.05 : 0.01)));
  const notes = [...(prev?.notes ?? [])];
  if (topic === "promise") notes.push(`The mayor promised: "${message.trim().slice(0, 120)}"`);
  return { text, memory: { approval, notes: notes.slice(-8) } };
}

/** Streams a canned reply word by word so offline chat feels the same as Claude's. */
export async function* cannedStream(reply: { text: string; memory: CouncilMemory }, wordDelayMs = 0): AsyncGenerator<CouncilChunk> {
  const words = reply.text.split(/(\s+)/);
  for (const w of words) {
    if (wordDelayMs) await new Promise((r) => setTimeout(r, wordDelayMs));
    if (w) yield { text: w };
  }
  yield { memory: reply.memory };
  yield { done: true };
}

// ---- avatar glyphs ------------------------------------------------------------------

export type GlyphShape = "circle" | "hex" | "diamond" | "shield" | "square" | "star";

const ROLE_SHAPE: Record<CouncilMember["role"], GlyphShape> = {
  environmentalist: "circle",
  industrialist: "square",
  scientist: "hex",
  populist: "star",
  rival_mayor: "shield",
  historian: "diamond",
};

export function hashString(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export interface AvatarGlyph {
  initials: string;
  hue: number;
  shape: GlyphShape;
  /** 0..3 background pattern variant */
  pattern: number;
  rotation: number;
}

/** Deterministic portrait parameters from a member's name and role. */
export function avatarGlyph(name: string, role: CouncilMember["role"]): AvatarGlyph {
  const h = hashString(`${name}|${role}`);
  const words = name
    .replace(/^(dr|mr|mrs|ms|prof)\.?\s+/i, "")
    .split(/\s+/)
    .filter(Boolean);
  const initials = (words.length > 1 ? `${words[0]![0]}${words[words.length - 1]![0]}` : (words[0] ?? "?").slice(0, 2)).toUpperCase();
  return { initials, hue: h % 360, shape: ROLE_SHAPE[role], pattern: (h >>> 9) % 4, rotation: ((h >>> 12) % 7) * 6 - 18 };
}

export const ROLE_LABEL: Record<CouncilMember["role"], string> = {
  rival_mayor: "Rival mayor",
  environmentalist: "Environmentalist",
  industrialist: "Industrialist",
  populist: "Populist",
  scientist: "Scientist",
  historian: "Historian",
};
