import { useId } from "react";

/**
 * VELTRIX mark: a metallic golden "V" with a sweeping growth arrow that curves
 * under it and rises past its right side. Pure SVG (no external assets).
 * Gradient ids are unique per instance because the logo is rendered more than
 * once (splash screen, top bar, empty state).
 */
export default function VeltrixLogo({ size = 36, title = "VELTRIX logo", className = "" }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gold = `vx-gold-${uid}`;
  const arrow = `vx-arrow-${uid}`;
  const shine = `vx-shine-${uid}`;
  return (
    <svg className={`veltrixLogo ${className}`.trim()} width={size} height={size} viewBox="0 0 64 64" role="img" aria-label={title}>
      <defs>
        <linearGradient id={gold} x1="2" y1="12" x2="48" y2="48" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#fff4c6" />
          <stop offset="0.3" stopColor="#e8c552" />
          <stop offset="0.55" stopColor="#a67c16" />
          <stop offset="0.78" stopColor="#f0d075" />
          <stop offset="1" stopColor="#8a6a14" />
        </linearGradient>
        <linearGradient id={arrow} x1="3" y1="57" x2="58" y2="3" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#8a6a14" />
          <stop offset="0.5" stopColor="#e8c552" />
          <stop offset="1" stopColor="#fff4c6" />
        </linearGradient>
        <linearGradient id={shine} x1="0" y1="12" x2="0" y2="30" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#ffffff" stopOpacity="0.45" />
          <stop offset="1" stopColor="#ffffff" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d="M2 12H15L25 35L35 12H48L32 48H18Z" fill={`url(#${gold})`} />
      <path d="M2 12H15L25 35L35 12H48L46 17H36L25 40L14 17H4Z" fill={`url(#${shine})`} />
      <path d="M3 57C28 63 57 48 58 17" fill="none" stroke={`url(#${arrow})`} strokeWidth="3.6" strokeLinecap="round" />
      <path d="M58.4 3L63.3 15.2L52.7 14.8Z" fill={`url(#${arrow})`} stroke={`url(#${arrow})`} strokeWidth="1.2" strokeLinejoin="round" />
    </svg>
  );
}
