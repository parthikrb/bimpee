/**
 * Dense slot allocation with swap-remove, for instanced meshes: live
 * instances always occupy slots [0, count). Each allocation returns a handle
 * whose `slot` is kept up to date when another removal moves it.
 */
export interface SlotHandle {
  slot: number;
  /** -1 once freed */
  readonly owner: SlotAllocator | null;
}

interface MutableHandle {
  slot: number;
  owner: SlotAllocator | null;
}

export class SlotAllocator {
  private handles: MutableHandle[] = [];

  /**
   * @param move called as move(from, to) when the last slot is moved into a
   * freed one; the instanced buffer must copy instance `from` into `to`.
   */
  constructor(private readonly move: (from: number, to: number) => void) {}

  get count() {
    return this.handles.length;
  }

  alloc(): SlotHandle {
    const h: MutableHandle = { slot: this.handles.length, owner: this };
    this.handles.push(h);
    return h;
  }

  free(handle: SlotHandle) {
    const h = handle as MutableHandle;
    if (h.owner !== this) return;
    const i = h.slot;
    const last = this.handles.length - 1;
    if (this.handles[i] !== h) throw new Error("slot allocator corrupted");
    if (i !== last) {
      const moved = this.handles[last]!;
      this.move(last, i);
      moved.slot = i;
      this.handles[i] = moved;
    }
    this.handles.pop();
    h.owner = null;
    h.slot = -1;
  }

  clear() {
    for (const h of this.handles) {
      h.owner = null;
      h.slot = -1;
    }
    this.handles = [];
  }

  /** consistency check for tests */
  validate(): boolean {
    return this.handles.every((h, i) => h.slot === i && h.owner === this);
  }
}
