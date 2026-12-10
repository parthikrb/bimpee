import * as THREE from "three";
import {
  BlendFunction,
  BloomEffect,
  Effect,
  EffectComposer,
  EffectPass,
  FXAAEffect,
  NormalPass,
  RenderPass,
  SMAAEffect,
  SMAAPreset,
  SSAOEffect,
  ToneMappingEffect,
  ToneMappingMode,
  VignetteEffect,
} from "postprocessing";
import type { QualityLevel } from "./quality";

const GRADE_FRAG = /* glsl */ `
uniform float uSat; uniform float uContrast; uniform vec3 uTint; uniform float uTintAmt;
uniform vec3 uFlash; uniform float uFlashAmt; uniform float uLift; uniform float uHaze; uniform float uTime;
void mainUv(inout vec2 uv) {
  if (uHaze > 0.0) {
    // heat shimmer: strongest low on screen, rising ripples
    float w = smoothstep(0.75, 0.0, uv.y) * uHaze;
    uv.x += sin(uv.y * 90.0 + uTime * 6.0) * 0.0016 * w + sin(uv.y * 37.0 - uTime * 3.1) * 0.0011 * w;
    uv.y += cos(uv.x * 70.0 + uTime * 4.0) * 0.0008 * w;
  }
}
void mainImage(const in vec4 inputColor, const in vec2 uv, out vec4 outputColor) {
  vec3 c = inputColor.rgb;
  float l = dot(c, vec3(0.2126, 0.7152, 0.0722));
  c = mix(vec3(l), c, uSat);
  c = (c - 0.5) * uContrast + 0.5 + uLift;
  c = mix(c, c * uTint, uTintAmt);
  c += uFlash * uFlashAmt;
  outputColor = vec4(max(c, 0.0), inputColor.a);
}`;

/** Saturation / contrast / tint grade, additive flash, optional heat-shimmer UV warp. Runs after tone mapping. */
export class GradeEffect extends Effect {
  constructor() {
    super("GradeEffect", GRADE_FRAG, {
      blendFunction: BlendFunction.SRC,
      uniforms: new Map<string, THREE.Uniform>([
        ["uSat", new THREE.Uniform(1)],
        ["uContrast", new THREE.Uniform(1)],
        ["uLift", new THREE.Uniform(0)],
        ["uTint", new THREE.Uniform(new THREE.Color(1, 1, 1))],
        ["uTintAmt", new THREE.Uniform(0)],
        ["uFlash", new THREE.Uniform(new THREE.Color(1, 1, 1))],
        ["uFlashAmt", new THREE.Uniform(0)],
        ["uHaze", new THREE.Uniform(0)],
        ["uTime", new THREE.Uniform(0)],
      ]),
    });
  }
  u(name: string): THREE.Uniform {
    return this.uniforms.get(name)!;
  }
  set(name: "uSat" | "uContrast" | "uLift" | "uTintAmt" | "uFlashAmt" | "uHaze" | "uTime", v: number) {
    this.uniforms.get(name)!.value = v;
  }
}

export interface PostFxOptions {
  quality: QualityLevel;
  bloom?: { intensity: number; threshold: number; smoothing: number; radius: number };
  vignette?: { offset: number; darkness: number };
  ao?: { intensity: number; radius: number };
  /** tone mapping inside the composer (renderer.toneMapping is forced off) */
  toneMapping?: "aces" | "agx" | "neutral";
}

/**
 * Post-processing stack on `postprocessing`: render -> [SSAO] -> bloom ->
 * tone map -> grade -> vignette -> SMAA/FXAA. Rebuilds its passes when the
 * quality level changes (setQuality).
 */
export class PostFx {
  readonly composer: EffectComposer;
  /** recreated on quality rebuilds: read it each frame, don't cache it */
  grade = new GradeEffect();
  bloom: BloomEffect | null = null;
  ao: SSAOEffect | null = null;
  vignette: VignetteEffect;
  private normalPass: NormalPass | null = null;
  private passes: (EffectPass | NormalPass)[] = [];
  private tone: ToneMappingEffect;
  private readonly toneMode: ToneMappingMode;
  private quality: QualityLevel;
  private disposed = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly camera: THREE.PerspectiveCamera,
    private readonly opts: PostFxOptions,
  ) {
    renderer.toneMapping = THREE.NoToneMapping;
    this.quality = opts.quality;
    this.composer = new EffectComposer(renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 0 });
    this.composer.addPass(new RenderPass(scene, camera));
    const mode = opts.toneMapping === "agx" ? ToneMappingMode.AGX : opts.toneMapping === "neutral" ? ToneMappingMode.NEUTRAL : ToneMappingMode.ACES_FILMIC;
    this.toneMode = mode;
    this.tone = new ToneMappingEffect({ mode });
    const v = opts.vignette ?? { offset: 0.3, darkness: 0.45 };
    this.vignette = new VignetteEffect({ offset: v.offset, darkness: v.darkness });
    this.build();
  }

  private build() {
    if (this.passes.length) {
      // EffectPass.dispose() disposes its effects: recreate the shared ones, carrying their state over
      for (const p of this.passes) {
        this.composer.removePass(p);
        p.dispose();
      }
      const g = new GradeEffect();
      for (const [k, u] of this.grade.uniforms) {
        const v = u.value as unknown;
        const dst = g.uniforms.get(k)!;
        dst.value = v && typeof (v as THREE.Color).clone === "function" ? (v as THREE.Color).clone() : v;
      }
      this.grade = g;
      this.tone = new ToneMappingEffect({ mode: this.toneMode });
      const off = this.vignette.offset;
      const dark = this.vignette.darkness;
      this.vignette = new VignetteEffect({ offset: off, darkness: dark });
    }
    this.passes = [];
    this.bloom?.dispose();
    this.ao?.dispose();
    this.bloom = null;
    this.ao = null;
    this.normalPass = null;
    const q = this.quality;
    const cam = this.camera;
    if (q.ao) {
      const np = new NormalPass(this.scene, cam);
      this.normalPass = np;
      this.ao = new SSAOEffect(cam, np.texture, {
        blendFunction: BlendFunction.MULTIPLY,
        samples: 12,
        rings: 4,
        distanceScaling: true,
        depthAwareUpsampling: true,
        worldDistanceThreshold: 40,
        worldDistanceFalloff: 10,
        worldProximityThreshold: 0.6,
        worldProximityFalloff: 0.3,
        luminanceInfluence: 0.6,
        radius: this.opts.ao?.radius ?? 0.06,
        intensity: this.opts.ao?.intensity ?? 1.6,
        resolutionScale: 0.5,
      });
      this.passes.push(np);
      this.composer.addPass(np);
      const aoPass = new EffectPass(cam, this.ao);
      this.passes.push(aoPass);
      this.composer.addPass(aoPass);
    }
    const effects: Effect[] = [];
    if (q.bloom) {
      const b = this.opts.bloom ?? { intensity: 0.8, threshold: 0.85, smoothing: 0.2, radius: 0.7 };
      this.bloom = new BloomEffect({ mipmapBlur: true, intensity: b.intensity, luminanceThreshold: b.threshold, luminanceSmoothing: b.smoothing, radius: b.radius });
      this.bloom.resolution.scale = q.bloomScale;
      effects.push(this.bloom);
    }
    effects.push(this.tone, this.grade, this.vignette);
    const main = new EffectPass(cam, ...effects);
    this.passes.push(main);
    this.composer.addPass(main);
    if (q.aa !== "none") {
      // AA after tone mapping (SMAA/FXAA expect display-referred input)
      const aa = q.aa === "smaa" ? new SMAAEffect({ preset: SMAAPreset.HIGH }) : new FXAAEffect();
      const aaPass = new EffectPass(cam, aa);
      this.passes.push(aaPass);
      this.composer.addPass(aaPass);
    }
  }

  setQuality(q: QualityLevel) {
    if (this.disposed) return;
    const same = q.ao === this.quality.ao && q.bloom === this.quality.bloom && q.aa === this.quality.aa;
    this.quality = q;
    if (!same) this.build();
    else if (this.bloom) this.bloom.resolution.scale = q.bloomScale;
  }

  setBloom(intensity: number, threshold?: number) {
    if (!this.bloom) return;
    this.bloom.intensity = intensity;
    if (threshold !== undefined) this.bloom.luminanceMaterial.threshold = threshold;
  }

  setSize(w: number, h: number) {
    this.composer.setSize(w, h, false);
  }

  render(dt: number) {
    if (!this.disposed) this.composer.render(dt);
  }

  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    this.composer.dispose();
    this.tone.dispose();
    this.grade.dispose();
    this.vignette.dispose();
    this.bloom?.dispose();
    this.ao?.dispose();
  }
}
