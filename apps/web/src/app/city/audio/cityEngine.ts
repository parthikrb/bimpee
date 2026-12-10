import * as Tone from "tone";
import type { CitySpec } from "@bimpee/shared/city";
import { buses } from "../../audio/engine";

/**
 * Calm generative city ambience, built on the shared Tone core (master
 * volume, mute and limiter come from the roguelite engine's settings):
 *  - a slow pad + occasional bell notes, scale and timbre keyed by climate
 *  - a soft noise bed (wind / surf)
 *  - a low-pass "time of day" filter: muffled at night, open at noon
 *  - a tension drone that swells during disasters
 *  - small UI sounds (place, error, vote)
 * Scheduling uses timers, not the Transport, so it never fights the roguelite graph.
 */

type Climate = CitySpec["climate"]["kind"];

const SCALES: Record<Climate, { root: number; steps: number[]; pad: "sine" | "triangle" | "sawtooth"; bell: number }> = {
  temperate: { root: 60, steps: [0, 2, 4, 7, 9], pad: "sine", bell: 3 },
  tropical: { root: 65, steps: [0, 2, 4, 6, 7, 11], pad: "triangle", bell: 5 },
  arid: { root: 64, steps: [0, 1, 4, 5, 7, 8], pad: "triangle", bell: 2 },
  arctic: { root: 57, steps: [0, 3, 7, 10, 14], pad: "sine", bell: 9 },
  volcanic: { root: 50, steps: [0, 3, 5, 6, 10], pad: "sawtooth", bell: 1 },
};

const midi = (n: number) => Tone.Frequency(n, "midi").toFrequency();

export type CityUiSound = "place" | "error" | "vote" | "open";

export class CityAmbience {
  private nodes: { dispose(): unknown }[] = [];
  private timers = new Set<ReturnType<typeof setTimeout>>();
  private disposed = false;
  private readonly filter: Tone.Filter;
  private readonly pad: Tone.PolySynth;
  private readonly bell: Tone.FMSynth;
  private readonly tension: Tone.Volume;
  private readonly ui: Tone.Synth;
  private readonly scale: (typeof SCALES)[Climate];
  private chord = 0;

  constructor(spec: CitySpec) {
    const b = buses();
    if (!b) throw new Error("audio locked");
    const own = <T extends { dispose(): unknown }>(n: T): T => {
      this.nodes.push(n);
      return n;
    };
    this.scale = SCALES[spec.climate.kind];
    const bus = own(new Tone.Volume(-6).connect(b.music));
    this.filter = own(new Tone.Filter({ frequency: 1800, type: "lowpass", rolloff: -24 }).connect(bus));
    const reverb = own(new Tone.Reverb({ decay: 6, wet: 0.45 }).connect(this.filter));
    this.pad = own(
      new Tone.PolySynth(Tone.Synth, { oscillator: { type: this.scale.pad }, envelope: { attack: 3, decay: 1, sustain: 0.7, release: 5 } }).connect(reverb),
    );
    this.pad.volume.value = spec.climate.kind === "volcanic" ? -30 : -22;
    this.bell = own(new Tone.FMSynth({ harmonicity: this.scale.bell, modulationIndex: 4, envelope: { attack: 0.005, decay: 1.4, sustain: 0, release: 1.2 } }).connect(reverb));
    this.bell.volume.value = -26;
    const noise = own(new Tone.Noise(spec.climate.kind === "arctic" ? "white" : "pink"));
    const wind = own(new Tone.AutoFilter({ frequency: 0.07, baseFrequency: 300, octaves: 3 }).connect(this.filter));
    noise.connect(wind);
    noise.volume.value = -40;
    wind.start();
    noise.start();
    // Tension: a detuned low drone with a slow tremolo, silent until a disaster.
    this.tension = own(new Tone.Volume(-80).connect(bus));
    const trem = own(new Tone.Tremolo(3, 0.7).connect(this.tension).start());
    const drone = own(new Tone.FatOscillator(midi(this.scale.root - 24), "sawtooth", 18).connect(trem));
    drone.volume.value = -18;
    drone.start();
    this.ui = own(new Tone.Synth({ oscillator: { type: "triangle" }, envelope: { attack: 0.002, decay: 0.12, sustain: 0, release: 0.08 } }).connect(b.sfx));
    this.ui.volume.value = -12;
    this.setHour(spec.climate.startHour);
    this.padLoop();
    this.bellLoop();
  }

  setHour(hour: number) {
    if (this.disposed) return;
    // 0 at midnight .. 1 at noon
    const day = (1 - Math.cos(((hour % 24) / 24) * Math.PI * 2)) / 2;
    this.filter.frequency.rampTo(500 + day * 3500, 2);
  }

  setTension(on: boolean) {
    if (this.disposed) return;
    this.tension.volume.rampTo(on ? -14 : -80, on ? 2.5 : 6);
  }

  uiSound(kind: CityUiSound) {
    if (this.disposed) return;
    const now = Tone.now();
    const root = this.scale.root + 12;
    try {
      if (kind === "place") this.ui.triggerAttackRelease(midi(root + 7), 0.06, now);
      else if (kind === "error") this.ui.triggerAttackRelease(midi(root - 11), 0.14, now);
      else if (kind === "vote") {
        this.ui.triggerAttackRelease(midi(root + 4), 0.06, now);
        this.ui.triggerAttackRelease(midi(root + 12), 0.08, now + 0.08);
      } else this.ui.triggerAttackRelease(midi(root + 12), 0.04, now);
    } catch {
      /* overlapping schedule */
    }
  }

  dispose() {
    this.disposed = true;
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
    try {
      this.pad.releaseAll();
    } catch {
      /* disposed */
    }
    for (const n of this.nodes.reverse()) {
      try {
        n.dispose();
      } catch {
        /* already disposed */
      }
    }
    this.nodes = [];
  }

  private later(fn: () => void, ms: number) {
    const t = setTimeout(() => {
      this.timers.delete(t);
      if (!this.disposed) fn();
    }, ms);
    this.timers.add(t);
  }

  private padLoop() {
    const { root, steps } = this.scale;
    const deg = [0, 3, 1, 4][this.chord++ % 4]!;
    const notes = [0, 2, 4].map((k) => {
      const i = deg + k;
      return midi(root - 12 + steps[i % steps.length]! + 12 * Math.floor(i / steps.length));
    });
    try {
      this.pad.triggerAttackRelease(notes, 9);
    } catch {
      /* ignore */
    }
    this.later(() => this.padLoop(), 10_000);
  }

  private bellLoop() {
    const { root, steps } = this.scale;
    try {
      this.bell.triggerAttackRelease(midi(root + 12 + steps[Math.floor(Math.random() * steps.length)]!), 0.4);
    } catch {
      /* ignore */
    }
    this.later(() => this.bellLoop(), 3_000 + Math.random() * 7_000);
  }
}
