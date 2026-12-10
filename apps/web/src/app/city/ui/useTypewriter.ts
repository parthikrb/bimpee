import { useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

/**
 * Reveals `target` progressively (~cps chars/second), catching up smoothly as
 * a stream grows it. Reduced motion shows the text at once.
 */
export function useTypewriter(target: string, cps = 75): string {
  const reduce = useReducedMotion();
  const [shown, setShown] = useState(reduce ? target.length : 0);
  const shownRef = useRef(shown);
  shownRef.current = shown;

  useEffect(() => {
    if (reduce) {
      setShown(target.length);
      return;
    }
    if (shownRef.current > target.length) setShown(target.length);
    let raf = 0;
    let last = performance.now();
    const step = (now: number) => {
      const dt = (now - last) / 1000;
      last = now;
      const behind = target.length - shownRef.current;
      if (behind <= 0) return;
      // Speed up when far behind so long replies never lag the stream by much.
      const n = Math.max(1, Math.round(dt * cps * (1 + behind / 120)));
      setShown((s) => Math.min(target.length, s + n));
      raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [target, cps, reduce]);

  return target.slice(0, Math.min(shown, target.length));
}
