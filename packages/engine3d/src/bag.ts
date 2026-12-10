/** Anything with a dispose(). */
export interface Disposable {
  dispose(): void;
}

/**
 * Collects GPU resources and teardown callbacks so a whole renderer can be
 * freed in one call (reverse order). Things tracked after dispose() are freed
 * immediately, which makes async loads that finish after teardown leak-free.
 */
export class DisposalBag {
  private items: Disposable[] = [];
  private disposed = false;

  track<T extends Disposable>(x: T): T {
    if (this.disposed) {
      try {
        x.dispose();
      } catch {
        /* ignore */
      }
      return x;
    }
    this.items.push(x);
    return x;
  }

  /** Register a plain teardown callback (listeners, observers, timers...). */
  add(fn: () => void): void {
    this.track({ dispose: fn });
  }

  /** Stop tracking (caller disposed it itself). */
  untrack(x: Disposable): void {
    const i = this.items.indexOf(x);
    if (i >= 0) this.items.splice(i, 1);
  }

  get size(): number {
    return this.items.length;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const items = this.items;
    this.items = [];
    for (let i = items.length - 1; i >= 0; i--) {
      try {
        items[i]!.dispose();
      } catch {
        /* one bad resource must not leak the rest */
      }
    }
  }
}
