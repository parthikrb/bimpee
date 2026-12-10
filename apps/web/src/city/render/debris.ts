import { mulberry32 } from "@bimpee/engine3d";

/** One rigid chunk of a collapsing building: a box in world space. */
export interface Chunk {
  /** center */
  x: number;
  y: number;
  z: number;
  /** full extents */
  sx: number;
  sy: number;
  sz: number;
  /** index into the caller's colour list */
  color: number;
}

export interface ChunkBounds {
  minX: number;
  minY: number;
  minZ: number;
  maxX: number;
  maxY: number;
  maxZ: number;
}

/** how many chunks a building of this volume breaks into (6..20) */
export function chunkCount(b: ChunkBounds): number {
  const v = Math.max(0, (b.maxX - b.minX) * (b.maxY - b.minY) * (b.maxZ - b.minZ));
  return Math.max(6, Math.min(20, Math.round(12 + v * 1.5)));
}

/**
 * Split a building's bounding box into `count` boxes that exactly tile it
 * (k-d splits of the largest piece along its longest axis at a random
 * 35..65% ratio), so the chunks visually "are" the building. Upper chunks
 * get the roof colour (1), lower ones walls (0) or concrete (2).
 */
export function chunkBuilding(b: ChunkBounds, seed: number, count = chunkCount(b)): Chunk[] {
  const rnd = mulberry32(seed);
  type Box = [number, number, number, number, number, number];
  const boxes: Box[] = [[b.minX, b.minY, b.minZ, b.maxX, b.maxY, b.maxZ]];
  const vol = (q: Box) => (q[3] - q[0]) * (q[4] - q[1]) * (q[5] - q[2]);
  while (boxes.length < count) {
    let bi = 0;
    for (let i = 1; i < boxes.length; i++) if (vol(boxes[i]!) > vol(boxes[bi]!)) bi = i;
    const q = boxes[bi]!;
    const ext = [q[3] - q[0], q[4] - q[1], q[5] - q[2]];
    const ax = ext[0]! >= ext[1]! && ext[0]! >= ext[2]! ? 0 : ext[1]! >= ext[2]! ? 1 : 2;
    const cut = q[ax]! + ext[ax]! * (0.35 + rnd() * 0.3);
    const a: Box = [...q];
    const c: Box = [...q];
    a[ax + 3] = cut;
    c[ax] = cut;
    boxes.splice(bi, 1, a, c);
  }
  const h = b.maxY - b.minY || 1;
  return boxes.map((q) => {
    const cy = (q[1] + q[4]) / 2;
    const rel = (cy - b.minY) / h;
    return {
      x: (q[0] + q[3]) / 2,
      y: cy,
      z: (q[2] + q[5]) / 2,
      sx: q[3] - q[0],
      sy: q[4] - q[1],
      sz: q[5] - q[2],
      color: rel > 0.7 ? 1 : rnd() < 0.3 ? 2 : 0,
    };
  });
}
