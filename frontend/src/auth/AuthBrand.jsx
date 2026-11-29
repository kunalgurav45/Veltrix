import VeltrixLogo from "../components/VeltrixLogo.jsx";

/** Official Veltrix mark (gold V + growth arrow) with the VELTRIX wordmark. Shown on every auth screen. */
export default function AuthBrand({ size = 56, tagline = "" }) {
  return (
    <div className="vxAuth__brand">
      <VeltrixLogo size={size} className="vxAuth__logo" title="Veltrix logo" />
      <span className="vxAuth__wordmark">VELTRIX</span>
      {tagline && <span className="vxAuth__tagline">{tagline}</span>}
    </div>
  );
}
