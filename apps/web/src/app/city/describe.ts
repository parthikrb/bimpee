import type { CityDirective, CityDirectiveTool } from "@bimpee/shared/city";

/** One-line, human-readable summary of a Fate directive (debug panel). Plain text only. */
export function describeCityDirective(d: CityDirective): string {
  switch (d.tool) {
    case "trigger_disaster":
      return `${d.kind} at (${d.x}, ${d.y}), strength ${Math.round(d.strength * 100)}% · "${d.headline}"`;
    case "economic_event":
      return `${d.kind.replace(/_/g, " ")} for ${d.days}d, strength ${Math.round(d.strength * 100)}% · "${d.headline}"`;
    case "set_weather":
      return `${d.kind} for ${d.days}d`;
    case "council_motion":
      return `${d.memberId}: "${d.title}" (${d.options.map((o) => o.label).join(" / ")})`;
    case "adjust_demand":
      return `R×${d.residential.toFixed(2)} C×${d.commercial.toFixed(2)} I×${d.industrial.toFixed(2)} for ${d.days}d`;
    case "visitor":
      return `${d.kind} · "${d.headline}"`;
    case "news":
      return `"${d.headline}"`;
  }
}

export const CITY_TOOL_COLORS: Record<CityDirectiveTool, string> = {
  trigger_disaster: "#ff3b5c",
  economic_event: "#ffd23f",
  set_weather: "#4cc9f0",
  council_motion: "#c77dff",
  adjust_demand: "#3bffb0",
  visitor: "#ff8a3d",
  news: "#f4f1ff",
};
