import { motion } from "motion/react";
import { ArrowLeft, Play, ScrollText } from "lucide-react";
import { useState } from "react";
import { fmtInt } from "../../lib/format";
import { navigate } from "../../router";
import { cityToTitle, continueCity } from "../flow";
import { useCity } from "../store";

const INK_BAD = "#a3122a";
const INK_GOOD = "#16794a";

/** "Mayor's report": the session in numbers plus Claude's summary. */
export function CityReportScreen() {
  const r = useCity((s) => s.report);
  const [error, setError] = useState<string | null>(null);
  if (!r) return null;
  const stats: [string, string, string?][] = [
    ["Day", String(r.day)],
    ["Population", fmtInt(r.population)],
    ["Funds", `${r.funds < 0 ? "-" : ""}$${fmtInt(Math.abs(r.funds))}`, r.funds < 0 ? INK_BAD : undefined],
    ["Disasters survived", String(r.disastersSurvived)],
    [
      "Council approval",
      r.approval === null ? "–" : `${r.approval > 0 ? "+" : ""}${Math.round(r.approval * 100)}`,
      r.approval === null ? undefined : r.approval >= 0 ? INK_GOOD : INK_BAD,
    ],
  ];
  return (
    <main className="relative min-h-dvh overflow-x-hidden px-4 py-10" style={{ background: `linear-gradient(180deg, ${r.spec.palette.skyNight}, #070b18)` }}>
      <motion.article
        className="gazette-paper mx-auto flex max-w-2xl flex-col gap-4 rounded-2xl p-5 shadow-2xl sm:p-8"
        initial={{ opacity: 0, y: 20, rotate: -1 }}
        animate={{ opacity: 1, y: 0, rotate: 0 }}
        transition={{ duration: 0.5, ease: [0.2, 0.8, 0.2, 1] }}
        aria-labelledby="report-h"
      >
        <header className="border-b-4 border-double border-[#1d160c]/60 pb-3 text-center">
          <p className="font-mono text-[10px] uppercase tracking-[0.3em] text-[#1d160c]/60">{r.spec.gazette.name} · special edition</p>
          <h1 id="report-h" className="gazette-serif text-4xl font-black sm:text-5xl">
            Mayor's report
          </h1>
          <p className="gazette-serif text-lg italic">{r.spec.name}</p>
        </header>
        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {stats.map(([k, v, c]) => (
            <div key={k} className="flex flex-col items-center rounded-lg border border-[#1d160c]/15 bg-white/40 p-2 text-center">
              <dt className="font-mono text-[9px] uppercase tracking-wider text-[#1d160c]/60">{k}</dt>
              <dd className="gazette-serif text-2xl font-black lining-nums tabular-nums" style={c ? { color: c } : undefined}>
                {v}
              </dd>
            </div>
          ))}
        </dl>
        <section aria-labelledby="summary-h">
          <h2 id="summary-h" className="flex items-center gap-1.5 font-mono text-[10px] uppercase tracking-wider text-[#1d160c]/60">
            <ScrollText className="size-3.5" aria-hidden="true" /> {r.summarySource === "claude" ? "Claude's summary" : r.summarySource === "local" ? "Summary" : "Summarising…"}
          </h2>
          {r.summary ? (
            <p className="gazette-serif mt-1 text-lg leading-snug">{r.summary}</p>
          ) : (
            <div className="mt-2 flex flex-col gap-2" aria-busy="true">
              <div className="h-4 w-full animate-pulse rounded bg-[#1d160c]/10 motion-reduce:animate-none" />
              <div className="h-4 w-4/5 animate-pulse rounded bg-[#1d160c]/10 motion-reduce:animate-none" />
            </div>
          )}
        </section>
        {r.highlights.length > 0 && (
          <section aria-labelledby="hl-h">
            <h2 id="hl-h" className="font-mono text-[10px] uppercase tracking-wider text-[#1d160c]/60">
              Highlights
            </h2>
            <ul className="mt-1 list-disc pl-5 text-sm">
              {r.highlights.slice(-8).map((h, i) => (
                <li key={i}>{h}</li>
              ))}
            </ul>
          </section>
        )}
        {!r.saved && <p className="text-xs text-[#a3122a]">This session could not be saved.</p>}
        {error && (
          <p className="text-xs text-[#a3122a]" role="alert">
            {error}
          </p>
        )}
        <div className="flex flex-wrap justify-center gap-2 pt-2">
          <button
            type="button"
            className="btn btn-primary"
            disabled={!r.saved}
            onClick={() => {
              const res = continueCity();
              if (!res.ok) setError(res.error);
            }}
          >
            <Play className="size-4" aria-hidden="true" /> Continue
          </button>
          <button type="button" className="btn border border-[#1d160c]/30 text-[#1d160c] hover:bg-black/5" onClick={() => cityToTitle()}>
            <ArrowLeft className="size-4" aria-hidden="true" /> Title
          </button>
          <button
            type="button"
            className="btn border border-[#1d160c]/30 text-[#1d160c] hover:bg-black/5"
            onClick={() => {
              cityToTitle();
              navigate("hub");
            }}
          >
            Games
          </button>
        </div>
      </motion.article>
    </main>
  );
}
