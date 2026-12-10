import { useSyncExternalStore } from "react";

/**
 * Hash router for the games hub. Three top-level routes; each game keeps its
 * own screen state machine inside its route, so deep links land on a game's
 * title and browser back always returns to the hub.
 *
 *   #/        hub (launcher)
 *   #/worlds  the roguelite (Bimpee Worlds)
 *   #/city    the city builder (Bimpee City)
 */
export type Route = "hub" | "worlds" | "city";

export const ROUTES: readonly Route[] = ["hub", "worlds", "city"];

/** Unknown or malformed hashes fall back to the hub. Tolerates "#worlds", "#/worlds/", "#/City?x=1". */
export function parseHash(hash: string | null | undefined): Route {
  const h = (hash ?? "")
    .replace(/^#/, "")
    .replace(/[?].*$/, "")
    .replace(/^\/+|\/+$/g, "")
    .toLowerCase();
  const head = h.split("/")[0] ?? "";
  if (head === "worlds" || head === "city") return head;
  return "hub";
}

export function routeHash(r: Route): string {
  return r === "hub" ? "#/" : `#/${r}`;
}

const listeners = new Set<() => void>();
let current: Route = typeof location === "undefined" ? "hub" : parseHash(location.hash);

function sync() {
  const next = typeof location === "undefined" ? "hub" : parseHash(location.hash);
  if (next === current) return;
  current = next;
  listeners.forEach((l) => l());
}

if (typeof window !== "undefined") {
  window.addEventListener("hashchange", sync);
  window.addEventListener("popstate", sync);
}

export function currentRoute(): Route {
  return current;
}

/** Pushes a history entry (so browser back works) unless `replace`. */
export function navigate(r: Route, opts?: { replace?: boolean }) {
  if (typeof location === "undefined") return;
  const hash = routeHash(r);
  if (opts?.replace) {
    history.replaceState(history.state, "", hash);
  } else if (location.hash !== hash) {
    location.hash = hash;
    // jsdom and some browsers fire hashchange asynchronously; update now so the UI is immediate.
  }
  sync();
}

export function subscribeRoute(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function useRoute(): Route {
  return useSyncExternalStore(subscribeRoute, currentRoute, () => "hub");
}
