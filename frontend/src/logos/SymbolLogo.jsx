import { useState } from "react";
import { isUsableLogo, logoUrl, monogram } from "./logoLogic.js";
import "./logos.css";

/**
 * Company logo with a crisp monogram fallback. A broken-image icon can never show:
 * unknown symbols, load errors and placeholder-sized icons all render the badge.
 */
export default function SymbolLogo({ symbol, size = "md" }) {
  const url = logoUrl(symbol);
  const [failedUrl, setFailedUrl] = useState(null);
  const showImage = Boolean(url) && failedUrl !== url;
  const mark = monogram(symbol);

  return (
    <span className={`vxLogo vxLogo--${size}`} aria-hidden="true" data-logo={showImage ? "image" : "badge"}>
      <span className={`vxLogoMark${mark.length > 3 ? " vxLogoMark--wide vxLogoMark--xwide" : mark.length > 1 ? " vxLogoMark--wide" : ""}`}>{mark}</span>
      {showImage && (
        <img className="vxLogoImg" src={url} alt="" loading="lazy" decoding="async" referrerPolicy="no-referrer"
          draggable="false"
          onLoad={(event) => { if (!isUsableLogo(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)) setFailedUrl(url); }}
          onError={() => setFailedUrl(url)} />
      )}
    </span>
  );
}
