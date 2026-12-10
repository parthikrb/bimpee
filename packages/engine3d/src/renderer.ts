import * as THREE from "three";

export interface RendererOptions {
  /** element the canvas fills (position: relative/absolute recommended) */
  parent: HTMLElement;
  /** cap on devicePixelRatio */
  dprCap?: number;
  shadows?: boolean;
  /** MSAA on the default framebuffer (leave off when a post-processing composer does AA) */
  antialias?: boolean;
  /** ACES filmic on the renderer itself (turn off when post-processing tone-maps) */
  toneMapping?: boolean;
  exposure?: number;
  onContextLost?: () => void;
  onContextRestored?: () => void;
}

export interface RendererHandle {
  readonly renderer: THREE.WebGLRenderer;
  readonly canvas: HTMLCanvasElement;
  /** css pixels */
  readonly width: number;
  readonly height: number;
  readonly dpr: number;
  /** true between webglcontextlost and webglcontextrestored */
  readonly lost: boolean;
  setDprCap(cap: number): void;
  /** called with css size after every resize (and once immediately) */
  onResize(cb: (w: number, h: number) => void): () => void;
  dispose(): void;
}

/** True when a WebGL2 context can be created (cheap probe, frees the context). */
export function hasWebGL2(): boolean {
  if (typeof document === "undefined") return false;
  try {
    const c = document.createElement("canvas");
    const gl = c.getContext("webgl2");
    if (!gl) return false;
    gl.getExtension("WEBGL_lose_context")?.loseContext();
    return true;
  } catch {
    return false;
  }
}

/**
 * WebGL2 renderer with sRGB output, ACES, soft shadows, a DPR cap, a
 * ResizeObserver and context loss/restore handling. Throws when WebGL2 is
 * unavailable so callers can fall back (e.g. keep a headless simulation).
 */
export function createRenderer(opts: RendererOptions): RendererHandle {
  if (!hasWebGL2()) throw new Error("WebGL2 is not available in this browser");
  const parent = opts.parent;
  const renderer = new THREE.WebGLRenderer({
    antialias: !!opts.antialias,
    powerPreference: "high-performance",
    alpha: false,
    stencil: false,
    depth: true,
    preserveDrawingBuffer: false,
  });
  const canvas = renderer.domElement;
  let dprCap = opts.dprCap ?? 2;
  let width = 1;
  let height = 1;
  let dpr = 1;
  let lost = false;
  let disposed = false;
  const resizeCbs = new Set<(w: number, h: number) => void>();

  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = opts.toneMapping === false ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = opts.exposure ?? 1;
  renderer.shadowMap.enabled = opts.shadows ?? true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  Object.assign(canvas.style, { position: "absolute", inset: "0", width: "100%", height: "100%", display: "block", touchAction: "none", outline: "none" });
  canvas.tabIndex = 0;
  parent.appendChild(canvas);

  const applySize = () => {
    if (disposed) return;
    const r = parent.getBoundingClientRect();
    width = Math.max(1, Math.round(r.width || parent.clientWidth || 1));
    height = Math.max(1, Math.round(r.height || parent.clientHeight || 1));
    dpr = Math.min(typeof window !== "undefined" ? window.devicePixelRatio || 1 : 1, dprCap);
    renderer.setPixelRatio(dpr);
    renderer.setSize(width, height, false);
    resizeCbs.forEach((cb) => cb(width, height));
  };

  const onLost = (e: Event) => {
    e.preventDefault(); // allow restore
    lost = true;
    opts.onContextLost?.();
  };
  const onRestored = () => {
    lost = false;
    applySize();
    opts.onContextRestored?.();
  };
  canvas.addEventListener("webglcontextlost", onLost);
  canvas.addEventListener("webglcontextrestored", onRestored);
  const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(() => applySize()) : null;
  ro?.observe(parent);
  const onWinResize = () => applySize();
  if (!ro && typeof window !== "undefined") window.addEventListener("resize", onWinResize);
  applySize();

  return {
    renderer,
    canvas,
    get width() {
      return width;
    },
    get height() {
      return height;
    },
    get dpr() {
      return dpr;
    },
    get lost() {
      return lost;
    },
    setDprCap(cap: number) {
      if (cap === dprCap) return;
      dprCap = cap;
      applySize();
    },
    onResize(cb) {
      resizeCbs.add(cb);
      cb(width, height);
      return () => resizeCbs.delete(cb);
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      ro?.disconnect();
      if (typeof window !== "undefined") window.removeEventListener("resize", onWinResize);
      canvas.removeEventListener("webglcontextlost", onLost);
      canvas.removeEventListener("webglcontextrestored", onRestored);
      resizeCbs.clear();
      renderer.renderLists.dispose();
      renderer.dispose();
      // release the context right away instead of waiting for GC (browsers cap live contexts)
      try {
        renderer.forceContextLoss();
      } catch {
        /* ignore */
      }
      canvas.remove();
    },
  };
}
