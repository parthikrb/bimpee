import { localFate, type CityCommand, type CityTelemetry, type CouncilChunk } from "@bimpee/shared/city";
import type { CityHandle, CityTool } from "../../city/contract";
import type { CityEvent, CityHud } from "../../city/sim/protocol";
import { ApiError } from "../api/http";
import { reportNetworkFailure } from "../services/connectivity";
import { backendUp } from "../store/profile";
import { cityApi, type CityApi } from "./api";
import { cityAudio } from "./audio";
import {
  buildCouncilRequest,
  cannedReply,
  cannedStream,
  emptyTelemetry,
  firstName,
  loadCouncilMemory,
  loadHistory,
  memoryDiff,
  saveCouncilMemory,
  saveHistory,
  type ChatMessage,
} from "./council";
import { FateLoop, type FateResult } from "./fateLoop";
import { CollapseCluster, GazetteDesk, localGazetteLine, type GazetteItem } from "./gazette";
import { saveCity, type SaveOutcome } from "./saves";
import { cityPlayStore, cityStore, pushToast, type CityPlayState, type CityReport, type Overlay, type PlayInfo } from "./store";

/**
 * One live city: wires the CityHandle buses to Fate, the gazette, the
 * council, saves, audio and the overlay store. Created after createCity
 * returns, disposed before the handle is destroyed; everything it registers
 * is torn down in dispose(). Results for another session are dropped.
 */
export interface CitySessionDeps {
  api: CityApi;
  online: () => boolean;
  /** ms between gazette articles (tests shorten it) */
  gazetteGapMs?: number;
  /** autosave cadence in in-game days */
  autosaveDays?: number;
  serializeTimeoutMs?: number;
}

const defaultDeps = (): CitySessionDeps => ({ api: cityApi, online: backendUp });

const DISASTER_NAMES: Record<string, string> = { earthquake: "Earthquake", tornado: "Tornado", flood: "Flood", meteor: "Meteor", fire: "Fire", blackout: "Blackout" };

export class CitySession {
  readonly fate: FateLoop;
  readonly gazette: GazetteDesk;
  private readonly cluster = new CollapseCluster();
  private unsubs: (() => void)[] = [];
  private disposed = false;
  private quitting = false;
  private lastSaveDay: number | null = null;
  private saving: Promise<SaveOutcome | null> | null = null;
  private activeDisasters = 0;
  private sentModels = new Map<string, string>();
  private highlights: string[] = [];
  private lastRunningSpeed: 1 | 2 | 4 = 1;
  private chatCtrl: AbortController | null = null;
  private readonly deps: CitySessionDeps;

  constructor(
    readonly handle: CityHandle,
    readonly play: PlayInfo,
    deps?: Partial<CitySessionDeps>,
  ) {
    this.deps = { ...defaultDeps(), ...deps };
    const ps = cityPlayStore.getState();
    ps.reset(play.sessionId);
    const chats: Record<string, ChatMessage[]> = {};
    for (const m of play.spec.council) chats[m.id] = loadHistory(play.cityId, m.id);
    ps.patch({ chats, councilMemory: loadCouncilMemory(play.cityId) });

    this.fate = new FateLoop({
      spec: play.spec,
      cityId: play.cityId,
      fetchFate: (req, signal) => this.deps.api.fate(req, signal),
      localFate,
      online: this.deps.online,
      onResult: (r) => this.applyFate(r),
      onStats: (s) => this.patch({ fateStats: s }),
    });

    this.gazette = new GazetteDesk({
      stream: (event, signal) => this.deps.api.gazette({ spec: play.spec, telemetry: this.telemetry(), event }, signal),
      online: this.deps.online,
      local: (ev) => localGazetteLine(play.spec, ev),
      onItem: (item) => this.upsertGazette(item),
      minGapMs: this.deps.gazetteGapMs,
    });

    const out = handle.out;
    this.unsubs.push(
      out.on("hud", (h) => this.onHud(h)),
      out.on("telemetry", (t) => {
        if (t.cityId !== play.cityId) return;
        this.patch({ telemetry: t });
        this.fate.onTelemetry(t);
      }),
      out.on("event", (e) => this.onEvent(e)),
      out.on("command_result", (r) => {
        if (r.ok) {
          if (r.command.type !== "speed" && r.command.type !== "tax") cityAudio.ui("place");
          return;
        }
        cityAudio.ui("error");
        pushToast({ tone: "warn", title: "Can't do that", body: r.reason ?? "The city said no." }, 3500);
      }),
      out.on("inspect", (i) => this.patch({ inspect: i })),
      out.on("preview", (p) => this.patch({ preview: p })),
      out.on("ready", () => {
        this.patch({ ready: true });
        this.sendLandmarkModels();
      }),
      out.on("error", (msg) => this.patch({ error: String(msg).slice(0, 300) })),
      // Generated landmark models arriving later (founding started the requests).
      cityStore.subscribe((s) => {
        if (s.play?.sessionId === play.sessionId) this.sendLandmarkModels();
      }),
    );
    void this.syncServerCouncilMemory();
  }

  // ---- player intents ------------------------------------------------------------

  setTool(tool: CityTool) {
    this.patch({ tool, preview: null });
    this.handle.in.emit("tool", tool);
  }

  command(c: CityCommand) {
    if (this.disposed) return;
    if (c.type === "speed" && c.speed !== 0) this.lastRunningSpeed = c.speed;
    this.handle.in.emit("command", c);
  }

  /** true once "Save & quit" ran (no second save on unmount) */
  get ended() {
    return this.quitting;
  }

  get resumeSpeed() {
    return this.lastRunningSpeed;
  }

  vote(motionId: string, option: number) {
    const m = cityPlayStore.getState().hud?.motions.find((x) => x.id === motionId);
    this.command({ type: "motion_vote", motionId, option });
    cityAudio.ui("vote");
    if (m) this.highlight(`Ruled on "${m.title}": ${m.options[option]?.label ?? "?"}`);
  }

  setOverlay(o: Overlay) {
    this.patch({ overlay: o });
    this.handle.in.emit("overlay", o);
  }

  focus(x: number, y: number) {
    this.handle.in.emit("focus", { x, y });
  }

  openMenu() {
    if (this.disposed || cityPlayStore.getState().menuOpen) return;
    this.handle.in.emit("pause");
    this.patch({ menuOpen: true });
  }

  closeMenu() {
    if (this.disposed || !cityPlayStore.getState().menuOpen) return;
    this.handle.in.emit("resume");
    this.patch({ menuOpen: false });
  }

  /** Snapshot -> localStorage (+ server when online and small enough). Serialized: one save at a time. */
  save(reason: "manual" | "autosave" | "quit"): Promise<SaveOutcome | null> {
    if (this.saving) return this.saving;
    this.patch({ saveStatus: { state: "saving", at: Date.now(), detail: reason === "autosave" ? "Autosaving…" : "Saving…" } });
    // Snapshot the numbers now: by the time serialize() resolves another city may own the overlay store.
    const hud = this.ownState()?.hud ?? null;
    const run = async (): Promise<SaveOutcome | null> => {
      let state: string;
      try {
        state = await withTimeout(this.handle.serialize(), this.deps.serializeTimeoutMs ?? 6000, "the city took too long to pack up");
      } catch (e) {
        this.patch({ saveStatus: { state: "error", at: Date.now(), detail: e instanceof Error ? e.message : "save failed" } });
        return null;
      }
      const day = hud?.day ?? 1;
      const outcome = await saveCity(
        {
          cityId: this.play.cityId,
          spec: this.play.spec,
          state,
          day,
          population: hud?.population ?? 0,
          landmarks: Object.fromEntries(this.sentModels),
        },
        { api: this.deps.api, online: this.deps.online },
      );
      this.lastSaveDay = day;
      const where = outcome.server === "saved" ? "this device and the cloud" : "this device";
      const detail = !outcome.local.ok
        ? outcome.server === "saved"
          ? `Saved to the cloud (${outcome.local.error})`
          : `Save failed: ${outcome.local.error}`
        : outcome.server === "skipped_size"
          ? "Saved on this device (too big for the cloud)"
          : outcome.server === "failed"
            ? "Saved on this device (cloud save failed)"
            : `Saved to ${where}`;
      const ok = outcome.local.ok || outcome.server === "saved";
      if (!this.disposed) this.patch({ saveStatus: { state: ok ? "saved" : "error", at: Date.now(), detail } });
      return outcome;
    };
    this.saving = run().finally(() => {
      this.saving = null;
    });
    return this.saving;
  }

  /** Save, then end the session: report screen + Claude's summary. */
  async quit(): Promise<void> {
    if (this.quitting || this.disposed) return;
    this.quitting = true;
    this.handle.in.emit("pause");
    const ps = this.ownState() ?? cityPlayStore.getState();
    const outcome = await this.save("quit");
    const t = ps.telemetry ?? emptyTelemetry(this.play.cityId, this.play.spec);
    const hud = ps.hud;
    const approvals = Object.values(t.councilApproval);
    const report: CityReport = {
      sessionId: this.play.sessionId,
      cityId: this.play.cityId,
      spec: this.play.spec,
      day: hud?.day ?? t.day,
      population: hud?.population ?? t.population,
      funds: hud?.funds ?? t.funds,
      disastersSurvived: ps.disastersSurvived,
      approval: approvals.length ? approvals.reduce((a, b) => a + b, 0) / approvals.length : null,
      highlights: this.highlights.slice(-20),
      summary: null,
      summarySource: null,
      saved: !!outcome && (outcome.local.ok || outcome.server === "saved"),
    };
    const telemetry: CityTelemetry = { ...t, day: report.day, population: report.population, funds: Math.round(report.funds) };
    if (!cityStore.getState().endPlay(report)) return;
    void submitCitySession(report, telemetry, this.deps);
  }

  /** Council chat: streams the member's reply (Claude online, canned persona lines offline). */
  async chat(memberId: string, raw: string): Promise<void> {
    const text = raw.trim().slice(0, 600);
    const member = this.play.spec.council.find((m) => m.id === memberId);
    if (!member || !text || this.disposed || cityPlayStore.getState().streaming) return;
    const history = cityPlayStore.getState().chats[memberId] ?? [];
    const withMayor = [...history, { from: "mayor" as const, text, at: Date.now() }];
    this.setChat(memberId, withMayor);
    this.patch({ streaming: { memberId, text: "" } });
    const prevMem = cityPlayStore.getState().councilMemory[memberId];
    const ctrl = new AbortController();
    this.chatCtrl = ctrl;
    let chunks: AsyncIterable<CouncilChunk>;
    let source: "claude" | "local" = "claude";
    if (this.deps.online()) {
      chunks = this.deps.api.council(buildCouncilRequest(this.play.spec, this.telemetry(), memberId, history, text), ctrl.signal);
    } else {
      source = "local";
      chunks = cannedStream(cannedReply(member, text, prevMem));
    }
    let reply = "";
    let memory: ChatMessage["memory"];
    let failed = false;
    try {
      for await (const c of chunks) {
        if (this.disposed || ctrl.signal.aborted) return;
        if ("text" in c) {
          reply += c.text;
          this.patch({ streaming: { memberId, text: reply } });
        } else if ("memory" in c) {
          memory = memoryDiff(prevMem, c.memory);
          const all = { ...cityPlayStore.getState().councilMemory, [memberId]: c.memory };
          this.patch({ councilMemory: all });
          saveCouncilMemory(this.play.cityId, all);
        } else if ("error" in c) failed = true;
        else if ("done" in c) break;
      }
    } catch (e) {
      if (this.disposed || ctrl.signal.aborted) return;
      if (e instanceof ApiError && e.kind === "network") reportNetworkFailure();
      failed = true;
    } finally {
      if (this.chatCtrl === ctrl) this.chatCtrl = null;
    }
    if (this.disposed) return;
    if (failed && !reply.trim()) {
      // Claude unavailable: answer in persona locally so the conversation never dead-ends.
      const canned = cannedReply(member, text, prevMem);
      reply = canned.text;
      source = "local";
    }
    const msg: ChatMessage = { from: "member", text: reply.trim() || "…", at: Date.now(), memory, source };
    this.setChat(memberId, [...withMayor, msg]);
    this.patch({ streaming: null });
    if (memory && (memory.newNotes.length || Math.abs(memory.approvalDelta) >= 0.01)) {
      const who = firstName(member);
      pushToast({ tone: memory.approvalDelta < 0 ? "warn" : "good", title: `${who} will remember that`, body: memory.newNotes[0] }, 4500);
    }
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.chatCtrl?.abort();
    this.fate.dispose();
    this.gazette.dispose();
    for (const u of this.unsubs) u();
    this.unsubs = [];
    cityAudio.setTension(false);
  }

  // ---- internals -----------------------------------------------------------------

  private patch(p: Partial<CityPlayState>) {
    if (this.disposed) return;
    if (cityPlayStore.getState().sessionId !== this.play.sessionId) return;
    cityPlayStore.getState().patch(p);
  }

  /** The overlay store, if it still belongs to this session. */
  private ownState() {
    const st = cityPlayStore.getState();
    return st.sessionId === this.play.sessionId ? st : null;
  }

  private telemetry(): CityTelemetry {
    return cityPlayStore.getState().telemetry ?? emptyTelemetry(this.play.cityId, this.play.spec);
  }

  private setChat(memberId: string, msgs: ChatMessage[]) {
    const trimmed = msgs.slice(-20);
    saveHistory(this.play.cityId, memberId, trimmed);
    this.patch({ chats: { ...cityPlayStore.getState().chats, [memberId]: trimmed } });
  }

  private onHud(h: CityHud) {
    this.patch({ hud: h });
    if (h.speed !== 0) this.lastRunningSpeed = h.speed;
    cityAudio.setHour(h.hour);
    const every = this.deps.autosaveDays ?? 3;
    if (this.lastSaveDay === null) this.lastSaveDay = h.day;
    else if (h.day - this.lastSaveDay >= every && !this.quitting) void this.save("autosave");
  }

  private onEvent(e: CityEvent) {
    const day = cityPlayStore.getState().hud?.day ?? 1;
    switch (e.kind) {
      case "disaster_start": {
        this.activeDisasters++;
        cityAudio.setTension(true);
        const name = DISASTER_NAMES[e.disaster] ?? e.disaster;
        pushToast({ tone: "danger", title: e.headline || `${name}!`, body: `${name} at (${e.x}, ${e.y})` }, 6000);
        this.gazette.push({ kind: "disaster", headline: e.headline || `${name} strikes`, text: `${name} strikes the city: ${e.headline}`, day });
        this.highlight(e.headline || `${name} struck`);
        break;
      }
      case "disaster_end": {
        this.activeDisasters = Math.max(0, this.activeDisasters - 1);
        if (!this.activeDisasters) cityAudio.setTension(false);
        this.patch({ disastersSurvived: cityPlayStore.getState().disastersSurvived + 1 });
        pushToast({ tone: "info", title: `${DISASTER_NAMES[e.disaster] ?? e.disaster} is over`, body: "The city takes stock." }, 3500);
        break;
      }
      case "collapse": {
        if (e.cause === "bulldoze") break;
        const n = this.cluster.add(Date.now());
        if (n) {
          const cause = e.cause === "abandon" ? "abandonment" : e.cause;
          this.gazette.push({ kind: "collapse", headline: `${n} buildings collapse`, text: `${n} buildings collapsed within seconds (${cause})`, day });
          this.highlight(`${n} buildings collapsed (${cause})`);
        }
        break;
      }
      case "milestone":
        pushToast({ tone: "good", title: "Milestone", body: e.text });
        this.gazette.push({ kind: "milestone", headline: e.text, text: e.text, day });
        this.highlight(e.text);
        break;
      case "goal":
        pushToast({ tone: e.achieved ? "good" : "warn", title: e.achieved ? "Goal achieved" : "Goal missed", body: e.text }, 6000);
        this.gazette.push({ kind: "goal", headline: e.achieved ? `Goal met: ${e.text}` : `Goal missed: ${e.text}`, text: `${e.achieved ? "The city achieved" : "The city missed"} its goal: ${e.text}`, day });
        this.highlight(`${e.achieved ? "Achieved" : "Missed"}: ${e.text}`);
        break;
      case "economy":
        pushToast({ tone: "info", title: "Economy", body: e.text });
        this.gazette.push({ kind: "economy", headline: e.text, text: `Economic news: ${e.text}`, day });
        break;
      case "visitor":
        pushToast({ tone: "info", title: "Visitors", body: e.text });
        this.gazette.push({ kind: "visitor", headline: e.text, text: `Visitors arrive: ${e.text}`, day });
        break;
      case "news":
        // Fate's `news` directives and council outcomes: printed verbatim.
        this.gazette.publishDirect(e.headline, e.body, day);
        this.highlight(e.headline);
        break;
      case "fire_started":
        if (!this.activeDisasters) pushToast({ tone: "warn", title: "Fire!", body: `A fire broke out at (${e.x}, ${e.y})` }, 3500);
        break;
      default:
        break;
    }
  }

  private applyFate(r: FateResult) {
    if (this.disposed || r.cityId !== this.play.cityId) return;
    if (r.directives.length) this.handle.in.emit("directives", r.directives);
    const entry = { ...r, id: Date.now() + Math.random(), at: Date.now() };
    this.patch({ fateLog: [entry, ...cityPlayStore.getState().fateLog].slice(0, 30) });
  }

  private upsertGazette(item: GazetteItem) {
    const list = cityPlayStore.getState().gazette;
    const i = list.findIndex((x) => x.id === item.id);
    const next = i === -1 ? [item, ...list].slice(0, 30) : list.map((x) => (x.id === item.id ? item : x));
    this.patch({ gazette: next });
  }

  private highlight(s: string) {
    const t = s.trim().slice(0, 160);
    if (!t || this.highlights.at(-1) === t) return;
    this.highlights.push(t);
    if (this.highlights.length > 40) this.highlights.shift();
  }

  /** Ready landmark models (remembered in a save, or generated meanwhile) -> the game, once it is ready. */
  private sendLandmarkModels() {
    if (this.disposed || !cityPlayStore.getState().ready || cityPlayStore.getState().sessionId !== this.play.sessionId) return;
    const fromStore = cityStore.getState().landmarkModels;
    const urls: Record<string, string> = { ...this.play.landmarks };
    for (const [id, s] of Object.entries(fromStore)) if (s.status === "ready" && s.url) urls[id] = s.url;
    for (const [id, url] of Object.entries(urls)) {
      if (this.sentModels.get(id) === url) continue;
      if (!this.play.spec.landmarks.some((l) => l.id === id)) continue;
      this.sentModels.set(id, url);
      this.handle.in.emit("landmark_model", { id, url });
    }
  }

  private async syncServerCouncilMemory() {
    if (!this.deps.online()) return;
    try {
      const m = await this.deps.api.memory();
      if (this.disposed) return;
      const mine = Object.fromEntries(this.play.spec.council.filter((c) => m.council[c.id]).map((c) => [c.id, m.council[c.id]!]));
      if (Object.keys(mine).length) this.patch({ councilMemory: { ...cityPlayStore.getState().councilMemory, ...mine } });
    } catch {
      /* local memory is fine */
    }
  }
}

function withTimeout<T>(p: Promise<T>, ms: number, msg: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(msg)), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e: unknown) => {
        clearTimeout(t);
        reject(e instanceof Error ? e : new Error(String(e)));
      },
    );
  });
}

/** POST /api/city/session (Claude's summary, merged into the mayor's memory) with a local fallback. */
export async function submitCitySession(report: CityReport, telemetry: CityTelemetry, deps: Pick<CitySessionDeps, "api" | "online">): Promise<void> {
  const local = localSummary(report);
  if (deps.online()) {
    try {
      const r = await deps.api.session({ cityId: report.cityId, cityName: report.spec.name.slice(0, 60), telemetry, highlights: report.highlights.slice(-20) });
      cityStore.getState().reportSummary(report.sessionId, r.summary || local, r.summary ? "claude" : "local");
      return;
    } catch (e) {
      if (e instanceof ApiError && e.kind === "network") reportNetworkFailure();
    }
  }
  cityStore.getState().reportSummary(report.sessionId, local, "local");
}

export function localSummary(r: Pick<CityReport, "spec" | "day" | "population" | "funds" | "disastersSurvived" | "approval">): string {
  const mood = r.approval === null ? "The council reserves judgement." : r.approval > 0.3 ? "The council is warming to you." : r.approval < -0.3 ? "The council is sharpening its knives." : "The council is watching closely.";
  const money = r.funds < 0 ? "The treasury is in the red." : r.funds > 50_000 ? "The treasury is flush." : "The books balance, just.";
  const fate = r.disastersSurvived ? ` ${r.disastersSurvived} disaster${r.disastersSurvived > 1 ? "s" : ""} weathered.` : "";
  return `Day ${r.day} in ${r.spec.name}: ${new Intl.NumberFormat("en-US").format(r.population)} citizens.${fate} ${money} ${mood}`;
}
