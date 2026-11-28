import { useEffect, useId, useState } from "react";
import MarketPills from "../markets/MarketPills.jsx";

const EXCHANGE_FOR_MARKET = { ".NS": "NSE", ".BO": "BSE" };

/**
 * Searchable ticker box backed by the catalogue's /search endpoint.
 * Free typing still works: any valid Yahoo symbol can be submitted even if it
 * is not in the catalogue.
 */
export default function StockSelector({ api, value, onChange, onPick, market, placeholder, categories = false }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState([]);
  const [status, setStatus] = useState("idle");
  const [active, setActive] = useState(-1);
  const [category, setCategory] = useState("all"); // only used when `categories` pills are enabled
  const listId = useId();
  const exchange = EXCHANGE_FOR_MARKET[market] || "";

  useEffect(() => {
    if (!open) return undefined;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setStatus("loading");
      try {
        const params = new URLSearchParams({ q: value.trim(), limit: "8" });
        if (exchange && (!categories || category === "all")) params.set("exchange", exchange);
        if (categories) params.set("category", category);
        const response = await fetch(`${api}/search?${params}`, { signal: controller.signal });
        if (!response.ok) throw new Error("Search unavailable");
        const data = await response.json();
        if (controller.signal.aborted) return;
        setItems(Array.isArray(data.results) ? data.results : []);
        setStatus("ready");
        setActive(-1);
      } catch {
        if (controller.signal.aborted) return;
        setItems([]);
        setStatus("error");
      }
    }, 200);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [open, value, exchange, api, categories, category]);

  function pick(item) {
    setOpen(false);
    onPick(item);
  }

  function onKeyDown(event) {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setOpen(true);
      setActive((index) => Math.min(index + 1, items.length - 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActive((index) => Math.max(index - 1, -1));
    } else if (event.key === "Enter" && open && active >= 0 && items[active]) {
      event.preventDefault();
      pick(items[active]);
    } else if (event.key === "Escape") {
      setOpen(false);
    }
  }

  const showList = open && items.length > 0;
  const message = !open ? "" : status === "loading" && !items.length ? "Searching instruments..."
    : status === "error" ? "Suggestions are unavailable right now. You can still type a full ticker such as AAPL or TCS.NS."
    : status === "ready" && !items.length ? "No catalogue match. Press Search to try this symbol with the data provider." : "";

  return (
    <div className={categories ? "selector selector--markets" : "selector"} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}>
      <input
        aria-label="Stock ticker" role="combobox" aria-expanded={showList} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
        autoComplete="off" required value={value} placeholder={placeholder}
        onFocus={() => setOpen(true)}
        onChange={(event) => { onChange(event.target.value); setOpen(true); }}
        onKeyDown={onKeyDown}
      />
      {categories && open && <MarketPills value={category} onChange={setCategory} />}
      <ul id={listId} role="listbox" aria-label="Matching instruments" className="suggestions" hidden={!showList}>
        {items.map((item, index) => (
          <li key={item.symbol} id={`${listId}-${index}`} role="option" aria-selected={index === active}
            className={index === active ? "suggestion suggestion--active" : "suggestion"}
            onMouseDown={(event) => event.preventDefault()} onClick={() => pick(item)}>
            <span className="suggestSymbol">{item.symbol}</span>
            <span className="suggestName">{item.name}</span>
            <span className="suggestTag">{item.exchange}</span>
          </li>
        ))}
      </ul>
      {message && <div className="suggestStatus" role="status">{message}</div>}
    </div>
  );
}
