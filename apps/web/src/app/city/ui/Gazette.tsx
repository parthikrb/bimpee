import { ChevronDown, ChevronUp, Newspaper } from "lucide-react";
import type { CitySpec } from "@bimpee/shared/city";
import type { GazetteItem } from "../gazette";
import { cityPlayStore, useCityPlay } from "../store";
import { useTypewriter } from "./useTypewriter";

const SOURCE_LABEL: Record<GazetteItem["source"], string> = { claude: "Claude", local: "wire", fate: "Fate" };

/** Newspaper-styled feed of city news. Model text is rendered as plain text only. */
export function GazettePanel({ spec }: { spec: CitySpec }) {
  const open = useCityPlay((s) => s.panels.gazette);
  const items = useCityPlay((s) => s.gazette);
  const toggle = () => cityPlayStore.setState((s) => ({ panels: { ...s.panels, gazette: !s.panels.gazette } }));
  return (
    <section className={`pointer-events-auto flex min-h-0 flex-col overflow-hidden rounded-[14px] border border-black/20 shadow-2xl gazette-paper ${open ? "w-[min(92vw,300px)]" : "w-auto max-w-[60vw]"}`} aria-label={spec.gazette.name}>
      <header className="flex items-center gap-2 border-b-2 border-double border-[#1d160c]/50 px-3 py-1.5">
        <Newspaper className="size-4" aria-hidden="true" />
        <h2 className="gazette-serif min-w-0 flex-1 truncate text-base font-black italic">{spec.gazette.name}</h2>
        <button type="button" className="rounded p-1 hover:bg-black/10" onClick={toggle} aria-expanded={open} aria-label={open ? "Collapse gazette" : "Expand gazette"}>
          {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
      </header>
      {open && (
        <ol className="thin-scroll flex min-h-0 flex-col divide-y divide-[#1d160c]/15 overflow-y-auto px-3" aria-live="polite">
          {items.length === 0 && <li className="py-4 text-center text-xs italic text-[#1d160c]/60">Nothing to report. Yet.</li>}
          {items.map((it) => (
            <Article key={it.id} it={it} />
          ))}
        </ol>
      )}
    </section>
  );
}

function Article({ it }: { it: GazetteItem }) {
  const body = useTypewriter(it.body, 90);
  return (
    <li className="py-2.5">
      <p className="flex items-center justify-between font-mono text-[9px] uppercase tracking-wider text-[#1d160c]/55">
        <span>Day {it.day}</span>
        <span>{SOURCE_LABEL[it.source]}</span>
      </p>
      <h3 className={`gazette-serif text-[15px] font-black leading-snug ${it.kind === "disaster" ? "text-[#a3122a]" : ""}`}>{it.headline}</h3>
      {(body || it.status === "streaming") && (
        <p className="mt-0.5 text-[12.5px] leading-snug text-[#1d160c]/85">
          {body}
          {it.status === "streaming" && <span className="caret" aria-hidden="true">&nbsp;</span>}
        </p>
      )}
    </li>
  );
}

/** One-line scrolling ticker of the latest headlines. */
export function Ticker() {
  const items = useCityPlay((s) => s.gazette);
  const heads = items.slice(0, 6).map((i) => i.headline);
  if (!heads.length) return null;
  const line = heads.join("   ◆   ");
  return (
    <div className="ticker-wrap pointer-events-auto mx-auto mt-1 flex w-[min(96vw,720px)] items-center overflow-hidden rounded-full border border-white/10 bg-black/55 py-0.5 text-xs backdrop-blur" role="marquee" aria-label="Latest headlines">
      <span className="shrink-0 bg-[var(--bad)] px-2 font-mono text-[10px] font-bold uppercase text-white">News</span>
      <div className="min-w-0 flex-1 overflow-hidden">
        <div className="ticker-track gazette-serif pl-4 italic">
          <span>{line}</span>
          <span aria-hidden="true">{line}</span>
        </div>
      </div>
    </div>
  );
}
