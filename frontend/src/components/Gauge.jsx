import { useEffect, useState } from "react";

const R = 100;
const LEN = Math.PI * R;
const COLOR = { high: "var(--red)", medium: "var(--amber)", low: "var(--green)" };

/** Half-circle reliability gauge; fills from 0 on mount (disabled under reduced motion via CSS). */
export default function Gauge({ score, risk, width = 240, label = "Reliability" }) {
  const value = Math.max(0, Math.min(100, Math.round(score)));
  const [shown, setShown] = useState(0);
  useEffect(() => {
    const id = requestAnimationFrame(() => setShown(value));
    return () => cancelAnimationFrame(id);
  }, [value]);

  return (
    <svg className="gauge" width={width} height={(width * 132) / 240} viewBox="0 0 240 132" role="img" aria-label={`${label} ${value} out of 100`}>
      <path d="M20 116 A100 100 0 0 1 220 116" fill="none" stroke="var(--track)" strokeWidth="18" strokeLinecap="round" />
      <path
        className="fill"
        d="M20 116 A100 100 0 0 1 220 116"
        fill="none"
        stroke={COLOR[risk] || "var(--accent)"}
        strokeWidth="18"
        strokeLinecap="round"
        strokeDasharray={LEN}
        strokeDashoffset={LEN * (1 - shown / 100) + (shown === 0 ? 0.01 : 0)}
      />
      <text x="120" y="104" textAnchor="middle" fontFamily="Onest, sans-serif" fontWeight="700" fontSize="56" fill="var(--ink)">
        {value}
      </text>
    </svg>
  );
}
