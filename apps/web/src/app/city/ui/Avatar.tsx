import type { CouncilMember } from "@bimpee/shared/city";
import { avatarGlyph, type GlyphShape } from "../council";

const SHAPES: Record<GlyphShape, string> = {
  circle: "M32 4a28 28 0 1 1 0 56a28 28 0 1 1 0-56z",
  hex: "M32 3 57 17.5v29L32 61 7 46.5v-29z",
  diamond: "M32 2 62 32 32 62 2 32z",
  shield: "M32 3 58 11v20c0 15-11 25-26 30C17 56 6 46 6 31V11z",
  square: "M8 4h48a4 4 0 0 1 4 4v48a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4V8a4 4 0 0 1 4-4z",
  star: "M32 2l8 20 21 1-16 13 6 21-19-12-19 12 6-21L3 23l21-1z",
};

/** Council portrait generated from name + role: role-shaped badge, name-derived hue and pattern, initials. */
export function Avatar({ member, size = 48, className }: { member: Pick<CouncilMember, "name" | "role">; size?: number; className?: string }) {
  const g = avatarGlyph(member.name, member.role);
  const c1 = `hsl(${g.hue} 80% 62%)`;
  const c2 = `hsl(${(g.hue + 40) % 360} 70% 30%)`;
  const id = `av-${g.hue}-${g.pattern}-${g.shape}`;
  return (
    <svg viewBox="0 0 64 64" width={size} height={size} className={className} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-g`} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={c1} />
          <stop offset="1" stopColor={c2} />
        </linearGradient>
        <clipPath id={`${id}-c`}>
          <path d={SHAPES[g.shape]} />
        </clipPath>
      </defs>
      <path d={SHAPES[g.shape]} fill={`url(#${id}-g)`} />
      <g clipPath={`url(#${id}-c)`} opacity="0.22" stroke="#fff" strokeWidth="2" transform={`rotate(${g.rotation} 32 32)`}>
        {g.pattern === 0 && [8, 20, 32, 44, 56].map((x) => <line key={x} x1={x} y1="-10" x2={x} y2="74" />)}
        {g.pattern === 1 && [12, 24, 36].map((r) => <circle key={r} cx="32" cy="64" r={r} fill="none" />)}
        {g.pattern === 2 && [10, 26, 42, 58].map((y) => <path key={y} d={`M-4 ${y} q9 -8 18 0 t18 0 t18 0 t18 0`} fill="none" />)}
        {g.pattern === 3 && [12, 32, 52].flatMap((x) => [12, 32, 52].map((y) => <circle key={`${x}-${y}`} cx={x} cy={y} r="3" fill="#fff" stroke="none" />))}
      </g>
      <path d={SHAPES[g.shape]} fill="none" stroke="rgb(255 255 255 / 0.55)" strokeWidth="2" />
      <text x="32" y="39" textAnchor="middle" fontFamily="Orbitron, system-ui, sans-serif" fontWeight="900" fontSize="20" fill="#fff" style={{ paintOrder: "stroke" }} stroke="rgb(0 0 0 / 0.35)" strokeWidth="3">
        {g.initials}
      </text>
    </svg>
  );
}
