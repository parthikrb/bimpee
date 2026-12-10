import { Check, Pencil } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { saveDisplayName } from "../auth";
import { useProfile } from "../store/profile";

/** The player's one name, shared by every Bimpee game (roguelite handle, city mayor). Click to edit. */
export function NameChip({ label = "Display name" }: { label?: string }) {
  const name = useProfile((s) => s.displayName);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(name);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const save = async () => {
    setEditing(false);
    if (draft.trim() && draft !== name) await saveDisplayName(draft);
  };

  if (editing) {
    return (
      <span className="chip !py-0.5 !pr-1">
        <input
          ref={inputRef}
          aria-label={label}
          className="w-36 bg-transparent font-mono text-xs text-text outline-none"
          value={draft}
          maxLength={24}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void save();
            }
            if (e.key === "Escape") {
              e.stopPropagation();
              setDraft(name);
              setEditing(false);
            }
          }}
          onBlur={() => void save()}
        />
        <button type="button" className="rounded p-1 hover:bg-white/10" aria-label="Save name" onMouseDown={(e) => e.preventDefault()} onClick={() => void save()}>
          <Check className="size-3.5" />
        </button>
      </span>
    );
  }
  return (
    <button
      type="button"
      className="chip hover:border-white/30"
      onClick={() => {
        setDraft(name);
        setEditing(true);
      }}
      aria-label={`${label}: ${name}. Edit`}
    >
      <span className="text-text">{name || "…"}</span>
      <Pencil className="size-3 text-muted" aria-hidden="true" />
    </button>
  );
}

