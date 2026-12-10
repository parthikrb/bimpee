import { ArrowLeft, ChevronDown, ChevronUp, Gavel, MessageSquare, Send } from "lucide-react";
import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import type { CitySpec, CouncilMember } from "@bimpee/shared/city";
import type { Motion } from "../../../city/sim/protocol";
import { firstName, ROLE_LABEL, type ChatMessage } from "../council";
import type { CitySession } from "../session";
import { cityPlayStore, useCityPlay } from "../store";
import { Avatar } from "./Avatar";
import { useTypewriter } from "./useTypewriter";

const NO_MOTIONS: Motion[] = [];
const NO_MESSAGES: ChatMessage[] = [];

/** Right dock: council members, open motions, and per-member chat. */
export function CouncilPanel({ session, spec }: { session: CitySession | null; spec: CitySpec }) {
  const open = useCityPlay((s) => s.panels.council);
  const chatMember = useCityPlay((s) => s.chatMember);
  const motions = useCityPlay((s) => s.hud?.motions ?? NO_MOTIONS);
  const member = spec.council.find((m) => m.id === chatMember) ?? null;
  const toggle = () => cityPlayStore.setState((s) => ({ panels: { ...s.panels, council: !s.panels.council } }));

  return (
    <aside className={`city-glass pointer-events-auto flex max-h-full min-h-0 flex-col overflow-hidden ${open ? "w-[min(92vw,340px)]" : "w-auto"}`} aria-label="City council">
      <header className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <Gavel className="size-4 text-accent-text" aria-hidden="true" />
        <h2 className="font-display text-[11px] font-black uppercase tracking-[0.2em]">Council</h2>
        {motions.length > 0 && <span className="chip !py-0 border-sun/50 text-sun">{motions.length} motion{motions.length > 1 ? "s" : ""}</span>}
        <button type="button" className="city-btn ml-auto !min-h-7" onClick={toggle} aria-expanded={open} aria-label={open ? "Collapse council" : "Expand council"}>
          {open ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
        </button>
      </header>
      {open && (member ? <ChatDrawer session={session} member={member} /> : <Overview session={session} spec={spec} />)}
    </aside>
  );
}

function Overview({ session, spec }: { session: CitySession | null; spec: CitySpec }) {
  const approval = useCityPlay((s) => s.telemetry?.councilApproval);
  const memory = useCityPlay((s) => s.councilMemory);
  const motions = useCityPlay((s) => s.hud?.motions ?? NO_MOTIONS);
  const day = useCityPlay((s) => s.hud?.day ?? 1);
  return (
    <div className="thin-scroll flex min-h-0 flex-col gap-3 overflow-y-auto p-3">
      <ul className="flex flex-col gap-2">
        {spec.council.map((m) => {
          const a = approval?.[m.id] ?? memory[m.id]?.approval ?? 0;
          return (
            <li key={m.id} className="flex items-center gap-2.5">
              <Avatar member={m} size={38} />
              <div className="min-w-0 flex-1">
                <p className="flex items-baseline gap-1.5">
                  <span className="truncate text-sm font-semibold">{m.name}</span>
                  <span className="truncate font-mono text-[10px] uppercase text-muted">{ROLE_LABEL[m.role]}</span>
                </p>
                <Approval v={a} name={firstName(m)} />
              </div>
              <button
                type="button"
                className="city-btn shrink-0"
                aria-label={`Talk to ${m.name}`}
                title={`Talk to ${m.name}`}
                onClick={() => cityPlayStore.getState().patch({ chatMember: m.id })}
              >
                <MessageSquare className="size-4" />
              </button>
            </li>
          );
        })}
      </ul>
      {motions.length > 0 && (
        <section className="flex flex-col gap-2" aria-label="Open motions">
          <h3 className="city-label">Open motions</h3>
          {motions.map((mo) => {
            const by = spec.council.find((m) => m.id === mo.memberId);
            return (
              <article key={mo.id} className="rounded-xl border border-sun/30 bg-sun/5 p-2.5">
                <div className="flex items-center gap-2">
                  {by && <Avatar member={by} size={22} />}
                  <h4 className="min-w-0 flex-1 truncate text-sm font-semibold">{mo.title}</h4>
                  <span className="shrink-0 font-mono text-[10px] text-muted">{Math.max(0, mo.expiresDay - day)}d left</span>
                </div>
                <p className="mt-1 text-xs text-text/80">{mo.pitch}</p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {mo.options.map((o, i) => (
                    <button key={i} type="button" className="btn btn-neon !min-h-8 !px-2.5 !py-1 !text-[0.65rem]" onClick={() => session?.vote(mo.id, i)}>
                      {o.label}
                    </button>
                  ))}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
}

export function Approval({ v, name }: { v: number; name: string }) {
  const val = Math.max(-1, Math.min(1, v));
  const color = val > 0.25 ? "var(--good)" : val < -0.25 ? "var(--bad)" : "var(--neon-sun)";
  return (
    <div className="mt-0.5 flex items-center gap-1.5">
      <span
        className="relative h-1.5 flex-1 overflow-hidden rounded-full bg-white/10"
        role="meter"
        aria-label={`${name}'s approval`}
        aria-valuemin={-100}
        aria-valuemax={100}
        aria-valuenow={Math.round(val * 100)}
      >
        <span className="absolute inset-y-0 left-1/2 w-px bg-white/30" />
        <span
          className="absolute inset-y-0 rounded-full transition-all duration-500"
          style={val >= 0 ? { left: "50%", width: `${val * 50}%`, background: color } : { right: "50%", width: `${-val * 50}%`, background: color }}
        />
      </span>
      <span className="w-9 text-right font-mono text-[10px]" style={{ color }}>
        {val > 0 ? "+" : ""}
        {Math.round(val * 100)}
      </span>
    </div>
  );
}

function ChatDrawer({ session, member }: { session: CitySession | null; member: CouncilMember }) {
  const msgs = useCityPlay((s) => s.chats[member.id] ?? NO_MESSAGES);
  const streaming = useCityPlay((s) => (s.streaming?.memberId === member.id ? s.streaming.text : null));
  const busy = useCityPlay((s) => s.streaming !== null);
  const approval = useCityPlay((s) => s.telemetry?.councilApproval[member.id] ?? s.councilMemory[member.id]?.approval ?? 0);
  const [draft, setDraft] = useState("");
  const listRef = useRef<HTMLOListElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const inputId = useId();

  useEffect(() => {
    inputRef.current?.focus();
  }, [member.id]);
  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [msgs.length, streaming]);

  const close = () => cityPlayStore.getState().patch({ chatMember: null });
  const send = () => {
    const t = draft.trim();
    if (!t || busy) return;
    setDraft("");
    void session?.chat(member.id, t);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      send();
    } else if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopImmediatePropagation();
      close();
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b border-white/10 px-3 py-2">
        <button type="button" className="city-btn !min-h-7 !min-w-7 !p-0" onClick={close} aria-label="Back to the council">
          <ArrowLeft className="size-4" />
        </button>
        <Avatar member={member} size={34} />
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{member.name}</p>
          <Approval v={approval} name={firstName(member)} />
        </div>
      </div>
      <ol ref={listRef} className="thin-scroll flex min-h-24 flex-1 flex-col gap-2 overflow-y-auto p-3" aria-live="polite" aria-label={`Conversation with ${member.name}`}>
        {msgs.length === 0 && !streaming && <li className="py-4 text-center text-xs text-muted">{member.personality}</li>}
        {msgs.map((m, i) => (
          <Bubble key={`${m.at}-${i}`} m={m} member={member} />
        ))}
        {streaming !== null && <StreamingBubble text={streaming} />}
      </ol>
      <form
        className="flex items-end gap-2 border-t border-white/10 p-2"
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <label htmlFor={inputId} className="sr-only">
          Message {member.name}
        </label>
        <textarea
          id={inputId}
          ref={inputRef}
          rows={2}
          maxLength={600}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          placeholder={`Say something to ${firstName(member)}…`}
          className="field !min-h-0 resize-none !py-2 !text-sm"
        />
        <button type="submit" className="btn btn-neon !min-h-10 !px-3" disabled={busy || !draft.trim()} aria-label="Send">
          <Send className="size-4" />
        </button>
      </form>
    </div>
  );
}

function Bubble({ m, member }: { m: ChatMessage; member: CouncilMember }) {
  const mine = m.from === "mayor";
  return (
    <li className={`flex flex-col ${mine ? "items-end" : "items-start"}`}>
      <p className={`max-w-[85%] whitespace-pre-wrap break-words rounded-2xl px-3 py-2 text-sm ${mine ? "rounded-br-sm bg-[color-mix(in_oklab,var(--city-accent)_28%,transparent)]" : "rounded-bl-sm bg-white/8"}`}>{m.text}</p>
      {m.memory && (m.memory.newNotes.length > 0 || Math.abs(m.memory.approvalDelta) >= 0.01) && (
        <p className="mt-1 max-w-[85%] rounded-lg border border-white/10 bg-black/30 px-2 py-1 text-[11px] text-muted">
          <span className={m.memory.approvalDelta >= 0 ? "text-[var(--good)]" : "text-[var(--bad)]"}>
            approval {m.memory.approvalDelta >= 0 ? "+" : ""}
            {Math.round(m.memory.approvalDelta * 100)}
          </span>
          {m.memory.newNotes.length > 0 && (
            <>
              {" · "}
              <span className="text-text/80">{firstName(member)} will remember that</span>
              {m.memory.newNotes.map((n, i) => (
                <span key={i} className="block italic">
                  “{n}”
                </span>
              ))}
            </>
          )}
        </p>
      )}
      {m.source === "local" && !mine && <span className="mt-0.5 font-mono text-[9px] text-muted">offline reply</span>}
    </li>
  );
}

function StreamingBubble({ text }: { text: string }) {
  const shown = useTypewriter(text);
  return (
    <li className="flex flex-col items-start">
      <p className="max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-bl-sm bg-white/8 px-3 py-2 text-sm">
        {shown || <span className="text-muted">…</span>}
        <span className="caret" aria-hidden="true">
          &nbsp;
        </span>
      </p>
    </li>
  );
}
