/**
 * Animated card art for the hub. Pure SVG + CSS keyframes (see .hub-art in
 * styles.css), so the launcher costs no 3D or canvas. Decorative only.
 */

export function WorldsArt() {
  const lines = Array.from({ length: 9 }, (_, i) => i);
  return (
    <svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" className="hub-art size-full" aria-hidden="true">
      <defs>
        <linearGradient id="wa-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#07021a" />
          <stop offset="0.6" stopColor="#2a0b5e" />
          <stop offset="1" stopColor="#ff2bd6" stopOpacity="0.55" />
        </linearGradient>
        <linearGradient id="wa-sun" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffd23f" />
          <stop offset="1" stopColor="#ff2bd6" />
        </linearGradient>
        <clipPath id="wa-sun-clip">
          <rect x="120" y="30" width="160" height="62" />
          <rect x="120" y="96" width="160" height="10" />
          <rect x="120" y="110" width="160" height="7" />
          <rect x="120" y="121" width="160" height="4" />
        </clipPath>
        <clipPath id="wa-floor">
          <rect x="0" y="128" width="400" height="112" />
        </clipPath>
      </defs>
      <rect width="400" height="240" fill="url(#wa-sky)" />
      <g className="hub-twinkle">
        {[30, 70, 330, 360, 250, 95, 300].map((x, i) => (
          <circle key={i} cx={x} cy={18 + ((i * 37) % 70)} r={i % 3 ? 1 : 1.6} fill="#fff" style={{ animationDelay: `${i * 0.4}s` }} />
        ))}
      </g>
      <circle cx="200" cy="98" r="72" fill="url(#wa-sun)" clipPath="url(#wa-sun-clip)" className="hub-sun" />
      <line x1="0" y1="128" x2="400" y2="128" stroke="#00f0ff" strokeWidth="2" className="hub-horizon" />
      <g clipPath="url(#wa-floor)" stroke="#00f0ff" strokeOpacity="0.55" strokeWidth="1.4">
        {lines.map((i) => (
          <line key={`v${i}`} x1={200 + (i - 4) * 22} y1="128" x2={200 + (i - 4) * 140} y2="240" />
        ))}
        <g className="hub-grid-scroll">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <line key={`h${i}`} x1="0" x2="400" y1={128 + i * i * 4 + i * 6} y2={128 + i * i * 4 + i * 6} />
          ))}
        </g>
      </g>
      <g className="hub-bob">
        <polygon points="200,168 214,196 186,196" fill="#f8f8ff" stroke="#00f0ff" strokeWidth="2" />
        <ellipse cx="200" cy="202" rx="16" ry="3" fill="#00f0ff" opacity="0.4" />
      </g>
      <g className="hub-orbit" style={{ transformOrigin: "200px 186px" }}>
        <polygon points="120,170 132,190 108,190" fill="#ff3b5c33" stroke="#ff3b5c" strokeWidth="2" />
        <rect x="270" y="176" width="18" height="18" rx="3" fill="#ffd23f33" stroke="#ffd23f" strokeWidth="2" />
        <circle cx="200" cy="230" r="7" fill="#c77dff33" stroke="#c77dff" strokeWidth="2" />
      </g>
    </svg>
  );
}

const SKYLINE: [number, number, number][] = [
  // x, width, height
  [8, 34, 70],
  [44, 22, 110],
  [68, 30, 84],
  [100, 18, 132],
  [120, 40, 96],
  [162, 26, 150],
  [190, 36, 118],
  [228, 20, 76],
  [250, 34, 140],
  [286, 24, 92],
  [312, 38, 124],
  [352, 40, 82],
];

export function CityArt() {
  const ground = 196;
  return (
    <svg viewBox="0 0 400 240" preserveAspectRatio="xMidYMid slice" className="hub-art size-full" aria-hidden="true">
      <defs>
        <linearGradient id="ca-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#0b1a3a" />
          <stop offset="0.55" stopColor="#25407a" />
          <stop offset="1" stopColor="#ff9f6b" />
        </linearGradient>
        <linearGradient id="ca-water" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#3a8fd1" stopOpacity="0.85" />
          <stop offset="1" stopColor="#0b1a3a" />
        </linearGradient>
        <linearGradient id="ca-bldg" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#1d2b55" />
          <stop offset="1" stopColor="#0d1530" />
        </linearGradient>
      </defs>
      <rect width="400" height="240" fill="url(#ca-sky)" />
      <g className="hub-twinkle">
        {[20, 60, 140, 210, 280, 340, 380, 110].map((x, i) => (
          <circle key={i} cx={x} cy={12 + ((i * 29) % 60)} r={i % 2 ? 1 : 1.5} fill="#fff" style={{ animationDelay: `${i * 0.35}s` }} />
        ))}
      </g>
      <path d="M332 30 a18 18 0 1 0 14 30 a14 14 0 1 1 -14 -30z" fill="#ffe9b0" opacity="0.9" />
      {/* Fate's storm cloud, with an occasional lightning flash */}
      <g className="hub-drift">
        <ellipse cx="96" cy="44" rx="40" ry="13" fill="#0b1124" opacity="0.85" />
        <ellipse cx="120" cy="36" rx="26" ry="12" fill="#121a36" opacity="0.9" />
        <polyline points="104,54 96,72 106,72 98,92" fill="none" stroke="#ffd23f" strokeWidth="2.5" strokeLinejoin="round" className="hub-flash" />
      </g>
      {SKYLINE.map(([x, w, h], i) => {
        const top = ground - h;
        const cols = Math.max(1, Math.floor((w - 6) / 7));
        const rows = Math.floor((h - 10) / 10);
        return (
          <g key={i}>
            <rect x={x} y={top} width={w} height={h} fill="url(#ca-bldg)" stroke="#ffcc4d" strokeOpacity="0.15" />
            {i % 3 === 1 && <rect x={x + w / 2 - 1} y={top - 12} width="2" height="12" fill="#9fb3d9" />}
            {Array.from({ length: rows * cols }, (_, k) => {
              const cx = k % cols;
              const cy = Math.floor(k / cols);
              const lit = (i * 7 + k * 13) % 5 < 2;
              if (!lit) return null;
              return (
                <rect
                  key={k}
                  x={x + 4 + cx * 7}
                  y={top + 6 + cy * 10}
                  width="3.5"
                  height="4.5"
                  fill="#ffd98a"
                  className={(i + k) % 4 === 0 ? "hub-window" : undefined}
                  style={{ animationDelay: `${((i * 11 + k * 7) % 40) / 10}s` }}
                />
              );
            })}
          </g>
        );
      })}
      {/* wind turbine */}
      <g transform="translate(372 150)">
        <rect x="-1.5" y="0" width="3" height="46" fill="#cfd8ea" />
        <g className="hub-spin">
          <path d="M0 0 L2 -22 L-2 -22Z M0 0 L19 11 L17 14Z M0 0 L-19 11 L-17 14Z" fill="#e8eef8" />
        </g>
        <circle r="2.5" fill="#fff" />
      </g>
      <rect x="0" y={ground} width="400" height="44" fill="url(#ca-water)" />
      <rect x="0" y={ground} width="400" height="4" fill="#2d3550" />
      <g className="hub-car">
        <rect x="-14" y={ground + 0.5} width="10" height="3" rx="1" fill="#fff6c9" />
      </g>
      <g opacity="0.35">
        {SKYLINE.map(([x, w, h], i) => (
          <rect key={i} x={x} y={ground + 4} width={w} height={Math.min(36, h * 0.3)} fill="#ffd98a" opacity={0.12} />
        ))}
      </g>
    </svg>
  );
}
