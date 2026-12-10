/** Typed view of public/assets/city/manifest.json (written by scripts/assets/build-city-assets.mjs). */
export interface ManifestModel {
  url: string;
  pack: string;
  category: string;
  footprint: number;
  scale: number;
  offset: [number, number, number];
  bounds: { min: [number, number, number]; max: [number, number, number] };
  tris: number;
  bytes: number;
  parts?: Record<string, { pivot: [number, number, number] }>;
  partOf?: string;
}

export interface ManifestPack {
  title: string;
  atlas: string;
  grid: [number, number];
  emissiveCells: [number, number][];
  license: string;
}

export interface CityManifest {
  version: number;
  tile: number;
  packs: Record<string, ManifestPack>;
  models: Record<string, ManifestModel>;
  totalBytes: number;
}

const base = (): string => {
  try {
    return (import.meta.env?.BASE_URL as string | undefined) ?? "/";
  } catch {
    return "/";
  }
};

/** resolve a manifest URL ("/assets/...") against the app base */
export function assetUrl(u: string): string {
  const b = base().replace(/\/$/, "");
  return u.startsWith("/") ? `${b}${u}` : u;
}

export async function loadManifest(signal?: AbortSignal): Promise<CityManifest> {
  const res = await fetch(assetUrl("/assets/city/manifest.json"), { signal });
  if (!res.ok) throw new Error(`city manifest: HTTP ${res.status}`);
  return (await res.json()) as CityManifest;
}
