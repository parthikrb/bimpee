// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { currentRoute, navigate, parseHash, routeHash, subscribeRoute } from "./router";

describe("hash router", () => {
  it("parses routes and falls back to the hub", () => {
    expect(parseHash("")).toBe("hub");
    expect(parseHash("#/")).toBe("hub");
    expect(parseHash("#/worlds")).toBe("worlds");
    expect(parseHash("#worlds")).toBe("worlds");
    expect(parseHash("#/worlds/")).toBe("worlds");
    expect(parseHash("#/City?x=1")).toBe("city");
    expect(parseHash("#/city/anything")).toBe("city");
    expect(parseHash("#/nope")).toBe("hub");
    expect(parseHash(null)).toBe("hub");
    expect(parseHash("#/<script>")).toBe("hub");
  });

  it("round-trips route hashes", () => {
    for (const r of ["hub", "worlds", "city"] as const) expect(parseHash(routeHash(r))).toBe(r);
    expect(routeHash("hub")).toBe("#/");
  });

  it("navigates, notifies subscribers and follows browser hash changes (back button, deep links)", () => {
    const seen: string[] = [];
    const off = subscribeRoute(() => seen.push(currentRoute()));
    navigate("city");
    expect(location.hash).toBe("#/city");
    expect(currentRoute()).toBe("city");
    // Simulate the browser changing the hash (back button / pasted deep link).
    history.replaceState(null, "", "#/worlds");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
    expect(currentRoute()).toBe("worlds");
    navigate("hub", { replace: true });
    expect(currentRoute()).toBe("hub");
    expect(location.hash).toBe("#/");
    off();
    navigate("city");
    expect(seen).toEqual(["city", "worlds", "hub"]);
  });
});
