import { Bus, type CityHandle, type CityOptions, type CityToShell, type CreateCity, type ShellToCity } from "./contract";
import { CityView } from "./render/CityView";
import { createSimClient } from "./sim/client";
import type { FromSim } from "./sim/protocol";

const SERIALIZE_TIMEOUT_MS = 5500;

/**
 * Mounts Bimpee City in `parent`: starts the simulation worker, the 3D view
 * (if WebGL2 is available) and wires both buses. destroy() is idempotent and
 * safe to call at any time, including during async asset / physics loading.
 */
export const createCity: CreateCity = (parent: HTMLElement, opts: CityOptions): CityHandle => {
  const out = new Bus<CityToShell>();
  const inp = new Bus<ShellToCity>();
  const sim = createSimClient();
  const pending = new Map<number, { resolve: (s: string) => void; reject: (e: Error) => void; timer: ReturnType<typeof setTimeout> }>();
  let reqId = 1;
  let destroyed = false;
  let view: CityView | null = null;
  let readyEmitted = false;
  let simReady = false;
  const emitReady = () => {
    if (readyEmitted || destroyed) return;
    readyEmitted = true;
    out.emit("ready");
  };

  try {
    view = new CityView(parent, opts.spec, {
      command: (command) => sim.send({ type: "command", command }),
      preview: (p) => out.emit("preview", p),
      inspect: (i) => out.emit("inspect", i),
      ready: emitReady,
      error: (m) => out.emit("error", m),
    });
    if (import.meta.env?.DEV) (parent as unknown as { __cityView?: CityView }).__cityView = view;
  } catch (err) {
    view = null;
    // keep the simulation running headless; the shell shows the error
    queueMicrotask(() => {
      if (!destroyed) out.emit("error", `3D view unavailable: ${(err as Error)?.message ?? err}. The city keeps running without graphics.`);
    });
  }

  const offSim = sim.on((msg: FromSim) => {
    if (destroyed) return;
    switch (msg.type) {
      case "terrain":
        view?.onTerrain(msg);
        break;
      case "tiles":
        view?.onTiles(msg);
        if (!view && simReady) emitReady();
        break;
      case "frame":
        view?.onFrame(msg);
        for (const e of msg.events) out.emit("event", e);
        break;
      case "hud":
        view?.setFunds(msg.hud.funds);
        out.emit("hud", msg.hud);
        break;
      case "telemetry":
        out.emit("telemetry", msg.telemetry);
        break;
      case "command_result":
        out.emit("command_result", { ok: msg.ok, reason: msg.reason, cost: msg.cost, command: msg.command });
        break;
      case "serialized": {
        const p = pending.get(msg.reqId);
        if (p) {
          clearTimeout(p.timer);
          pending.delete(msg.reqId);
          p.resolve(msg.data);
        }
        break;
      }
      case "ready":
        simReady = true;
        if (!view) emitReady();
        break;
      case "error":
        out.emit("error", msg.message);
        break;
    }
  });

  const offs = [
    inp.on("tool", (t) => view?.setTool(t)),
    inp.on("command", (c) => sim.send({ type: "command", command: c })),
    inp.on("directives", (d) => sim.send({ type: "directives", directives: d })),
    inp.on("pause", () => sim.send({ type: "pause" })),
    inp.on("resume", () => sim.send({ type: "resume" })),
    inp.on("landmark_model", (m) => view?.landmarkModel(m.id, m.url)),
    inp.on("focus", (f) => view?.focus(f.x, f.y)),
    inp.on("overlay", (o) => view?.setOverlay(o)),
  ];

  sim.send({ type: "init", spec: opts.spec, cityId: opts.cityId, save: opts.save });

  return {
    out,
    in: inp,
    serialize() {
      if (destroyed) return Promise.reject(new Error("city destroyed"));
      const id = reqId++;
      return new Promise<string>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error("serialize timed out"));
        }, SERIALIZE_TIMEOUT_MS);
        pending.set(id, { resolve, reject, timer });
        sim.send({ type: "serialize", reqId: id });
      });
    },
    destroy() {
      if (destroyed) return;
      destroyed = true;
      offSim();
      offs.forEach((o) => o());
      for (const p of pending.values()) {
        clearTimeout(p.timer);
        p.reject(new Error("city destroyed"));
      }
      pending.clear();
      sim.destroy();
      try {
        view?.dispose();
      } catch {
        /* keep tearing down */
      }
      view = null;
      out.clear();
      inp.clear();
    },
  };
};

export default createCity;
