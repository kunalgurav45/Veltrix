import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { formatPrice } from "../chart/chartData.js";
import { PRODUCTS, initialState, placeBuy, squareOff, summarize } from "../paper/paperLogic.js";
import {
  DEFAULT_LOT_SIZE, OPTION_STORAGE_KEY, buildSimulatedChain, chainFromApi, compactCount, contractLabel, contractSymbol, loadOptionLedger,
  nextExpiries, priceContract, summarizeChain, windowRows,
} from "./optionsLogic.js";
import useOptionChain from "./useOptionChain.js";
import "./optionchain.css";

const WIDTHS = [5, 8, 12];
// Phones drop the Volume and ΔOI columns (not hidden by CSS: the group header's colspan must follow the real column count).
const NARROW_QUERY = "(max-width: 680px)";
const hasMatchMedia = () => typeof window !== "undefined" && typeof window.matchMedia === "function";
const subscribeNarrow = (notify) => {
  if (!hasMatchMedia()) return () => {};
  const list = window.matchMedia(NARROW_QUERY);
  list.addEventListener("change", notify);
  return () => list.removeEventListener("change", notify);
};
const readNarrow = () => (hasMatchMedia() ? window.matchMedia(NARROW_QUERY).matches : false);
const inr = (value) => formatPrice(value, "INR");
const signedInr = (value) => (value == null ? "--" : `${value >= 0 ? "+" : "-"}${inr(Math.abs(value))}`);
const tone = (value) => (value == null || value === 0 ? "" : value > 0 ? "oc-up" : "oc-down");
const premium = (value) => (value == null ? "--" : value.toFixed(2));
const count = compactCount;
const signedCount = (value) => (value == null ? "--" : `${value > 0 ? "+" : ""}${compactCount(value)}`);
const strikeText = (value) => (Number.isInteger(value) ? String(value) : value.toFixed(2));
const clock = (date) => date.toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

function PcrGauge({ pcr }) {
  const position = pcr == null ? 50 : Math.min(Math.max(pcr, 0), 2) / 2 * 100;
  return (
    <div className="oc-gauge" role="img" aria-label={pcr == null ? "Put-call ratio unavailable" : `Put-call ratio ${pcr.toFixed(2)} on a scale of 0 to 2`}>
      <div className="oc-gaugeTrack">{pcr != null && <span className="oc-gaugeMark" style={{ left: `${position}%` }} />}</div>
      <div className="oc-gaugeScale"><span>0 Bearish</span><span>1.0</span><span>Bullish 2+</span></div>
    </div>
  );
}

function LegCells({ side, data, maxOi, strike, type, selected, canTrade, narrow, onPick }) {
  const barWidth = data?.oi && maxOi ? Math.round((data.oi / maxOi) * 100) : 0;
  const changeTone = tone(data?.oi_change);
  const ltp = (
    <td className={`oc-ltp oc-${side}`}>
      {data?.last != null
        ? <button type="button" className="oc-ltpBtn" aria-pressed={selected} disabled={!canTrade} onClick={() => onPick(strike, type)}
          aria-label={`${canTrade ? "Select to buy" : "Premium of"} ${strikeText(strike)} ${type} at ${premium(data.last)}`}
          title={canTrade ? `Select ${strikeText(strike)} ${type} for a paper buy` : "Paper trading is available for INR option chains"}>{premium(data.last)}</button>
        : "--"}
    </td>
  );
  const cells = [
    <td key="oi" className={`oc-oi oc-${side}`} style={{ "--w": `${barWidth}%` }}><span>{count(data?.oi)}</span></td>,
    !narrow && <td key="chg" className={`oc-chg oc-${side} ${changeTone}`}>{signedCount(data?.oi_change)}</td>,
    !narrow && <td key="vol" className={`oc-vol oc-${side}`}>{count(data?.volume)}</td>,
    <td key="iv" className={`oc-iv oc-${side}`}>{data?.iv == null ? "--" : data.iv.toFixed(1)}</td>,
  ].filter(Boolean);
  // Calls read OI | ΔOI | Vol | IV | LTP | strike; puts mirror it: strike | LTP | IV | Vol | ΔOI | OI.
  return side === "ce" ? <>{cells}{ltp}</> : <>{ltp}{[...cells].reverse()}</>;
}

/**
 * Live Option Chain & Derivatives module: a floating launcher plus a full-screen modal. Self-contained:
 * it reads the active symbol/price from App and keeps its own paper ledger (its own localStorage key), so
 * the main Paper Trading wallet and Portfolio Analytics are never touched.
 */
export default function OptionChain({ api, ticker, price, currency }) {
  const [open, setOpen] = useState(false);
  const [openedAt, setOpenedAt] = useState(() => new Date()); // set each time the module opens; drives model expiries and time-to-expiry
  const [expiryPick, setExpiryPick] = useState({ ticker: "", value: "" });
  const [width, setWidth] = useState(8);
  const [pick, setPick] = useState(null); // { ticker, expiry, strike, type }
  const [lots, setLots] = useState("1");
  const [lotSize, setLotSize] = useState(String(DEFAULT_LOT_SIZE));
  const [product, setProduct] = useState("MIS");
  const [ledger, setLedger] = useState(() => {
    try { return loadOptionLedger(localStorage); } catch { return initialState(); }
  });
  const [message, setMessage] = useState(null);
  const [confirmReset, setConfirmReset] = useState(false);
  const narrow = useSyncExternalStore(subscribeNarrow, readNarrow, () => false);
  const closeRef = useRef(null);
  const wrapRef = useRef(null);

  useEffect(() => {
    try { localStorage.setItem(OPTION_STORAGE_KEY, JSON.stringify(ledger)); } catch { /* storage unavailable */ }
  }, [ledger]);

  useEffect(() => {
    if (!open) return undefined;
    closeRef.current?.focus();
    // Capture phase + stopPropagation: Escape closes only this module, not the paper drawer behind it.
    const onKey = (event) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setOpen(false);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open]);

  const spot = Number(price);
  const hasSpot = Number.isFinite(spot) && spot > 0;
  const modelExpiries = useMemo(() => nextExpiries(openedAt, 4), [openedAt]);
  const requestedExpiry = expiryPick.ticker === ticker ? expiryPick.value : "";
  const feed = useOptionChain({ api, ticker, expiry: requestedExpiry, active: open });

  const chain = useMemo(() => {
    if (!open || !ticker) return null;
    if (feed.status === "live") {
      const live = chainFromApi(feed.payload, ticker, hasSpot ? spot : null);
      if (live) return live;
    }
    if (feed.status === "loading" || feed.status === "idle" || !hasSpot) return null;
    const expiry = modelExpiries.includes(requestedExpiry) ? requestedExpiry : modelExpiries[0];
    return buildSimulatedChain({ symbol: ticker, spot, expiry, expiries: modelExpiries, now: openedAt });
  }, [open, ticker, feed, hasSpot, spot, modelExpiries, requestedExpiry, openedAt]);

  const stats = useMemo(() => summarizeChain(chain), [chain]);
  const shown = useMemo(() => (chain ? windowRows(chain.rows, chain.spot, width) : []), [chain, width]);
  const maxOi = useMemo(() => shown.reduce((top, row) => Math.max(top, row.ce?.oi || 0, row.pe?.oi || 0), 0), [shown]);
  const atmRowStrike = stats.atmStrike;
  const centreKey = chain ? `${ticker}|${chain.expiry}|${width}` : "";

  // Scroll the at-the-money row into the middle when the chain (symbol, expiry or width) changes; not on every price tick.
  useEffect(() => {
    const wrap = wrapRef.current;
    const row = wrap?.querySelector(".oc-atm");
    if (!wrap || !row || wrap.scrollHeight <= wrap.clientHeight) return;
    wrap.scrollTop = Math.max(0, row.offsetTop - (wrap.clientHeight - row.offsetHeight) / 2);
  }, [centreKey]);

  const simulated = chain?.source === "simulated";
  const canTrade = currency === "INR" && Boolean(chain);
  const priceFor = (symbol) => priceContract(chain, symbol);
  const walletSummary = useMemo(() => summarize(ledger, (symbol) => priceContract(chain, symbol)), [ledger, chain]);

  const selected = pick && pick.ticker === ticker && chain && pick.expiry === chain.expiry ? pick : null;
  const selectedRow = selected ? chain.rows.find((row) => row.strike === selected.strike) : null;
  const selectedLtp = selectedRow?.[selected?.type === "CE" ? "ce" : "pe"]?.last ?? null;
  const lotCount = Number(lots);
  const unitsPerLot = Number(lotSize);
  const validOrder = Number.isInteger(lotCount) && lotCount >= 1 && Number.isInteger(unitsPerLot) && unitsPerLot >= 1;
  const quantity = validOrder ? lotCount * unitsPerLot : null;
  const estCost = quantity != null && selectedLtp != null ? quantity * selectedLtp : null;

  function choose(strike, type) {
    if (!chain) return;
    setPick({ ticker, expiry: chain.expiry, strike, type });
    setMessage(null);
  }

  function buyContract() {
    if (!selected || selectedLtp == null || quantity == null) return;
    const symbol = contractSymbol(ticker, chain.expiry, selected.strike, selected.type);
    const result = placeBuy(ledger, { symbol, product, qty: quantity, price: selectedLtp });
    if (result.error) { setMessage({ bad: true, text: result.error }); return; }
    setLedger(result.state);
    setMessage({ text: `Bought ${quantity} × ${contractLabel(symbol)} (${product}) at ${inr(selectedLtp)}${simulated ? " (simulated premium)" : ""}.` });
  }

  function closePosition(position) {
    const live = priceFor(position.symbol);
    const result = squareOff(ledger, { symbol: position.symbol, product: position.product, price: live });
    if (result.error) { setMessage({ bad: true, text: result.error }); return; }
    setLedger(result.state);
    setMessage({ text: `Squared off ${contractLabel(position.symbol)}: realised ${signedInr(result.pnl)}.` });
  }

  function chooseExpiry(value) {
    setExpiryPick({ ticker, value });
    setMessage(null);
  }

  const expiries = chain?.expiries?.length ? chain.expiries : modelExpiries;
  let blocked = "";
  if (!ticker) blocked = "Select a stock or index first.";
  else if (currency !== "INR") blocked = currency ? `Paper option trading uses the ₹ wallet; ${ticker} trades in ${currency}, so this chain is view-only.` : "Waiting for the instrument's currency...";

  return (
    <>
      <button type="button" className="oc oc-fab" onClick={() => { setOpenedAt(new Date()); setOpen(true); }} aria-label="Open option chain and derivatives">
        Option Chain{ledger.positions.length > 0 && <span className="oc-fabCount">{ledger.positions.length}</span>}
      </button>
      {open && (
        <div className="oc-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setOpen(false); }}>
          <section className="oc oc-modal" role="dialog" aria-modal="true" aria-label="Live option chain and derivatives">
            <header className="oc-head">
              <h2>Option Chain</h2>
              {chain && <span className={simulated ? "oc-tag oc-tag--sim" : "oc-tag"}>{simulated ? "Simulated model" : "Yahoo · delayed"}</span>}
              {ticker && <span className="oc-under">{ticker}{hasSpot && <b>{formatPrice(spot, currency)}</b>}</span>}
              <button type="button" ref={closeRef} className="oc-close" onClick={() => setOpen(false)} aria-label="Close option chain">✕</button>
            </header>

            <div className="oc-body">
              {!ticker ? <p className="oc-empty">Pick a symbol from the watchlist or search above, then open the option chain for it.</p>
                : feed.status === "loading" ? <p className="oc-empty" role="status">Loading option chain...</p>
                : !chain ? <p className="oc-empty" role="status">Waiting for a price for {ticker}...</p> : (
                  <>
                    <div className="oc-controls">
                      <label>Expiry
                        <select value={chain.expiry} onChange={(event) => chooseExpiry(event.target.value)} aria-label="Option expiry">
                          {expiries.map((date) => <option key={date} value={date}>{date}</option>)}
                        </select>
                      </label>
                      <label>Strikes
                        <select value={width} onChange={(event) => setWidth(Number(event.target.value))} aria-label="Strikes shown either side of the money">
                          {WIDTHS.map((value) => <option key={value} value={value}>±{value}</option>)}
                        </select>
                      </label>
                      <span className="oc-refresh">Prices follow the main chart quote (30 s) · chain priced {clock(chain.asOf || openedAt)}</span>
                    </div>

                    <div className="oc-metrics">
                      <div className="oc-card oc-card--pcr">
                        <span className="oc-label">Put-Call Ratio (OI)</span>
                        <strong>{stats.pcr == null ? "--" : stats.pcr.toFixed(2)}</strong>
                        <PcrGauge pcr={stats.pcr} />
                        <small>Volume PCR {stats.pcrVolume == null ? "--" : stats.pcrVolume.toFixed(2)}</small>
                      </div>
                      <div className="oc-card">
                        <span className="oc-label">Market sentiment</span>
                        <strong className={`oc-${stats.sentiment.tone}`}>{stats.sentiment.label}</strong>
                        <small>{stats.sentiment.note}</small>
                      </div>
                      <div className="oc-card">
                        <span className="oc-label">Open interest</span>
                        <strong><span className="oc-down">{count(stats.callOi)}</span> <i>CE</i> · <span className="oc-up">{count(stats.putOi)}</span> <i>PE</i></strong>
                        <small>Δ {signedCount(stats.callOiChange)} CE · {signedCount(stats.putOiChange)} PE</small>
                      </div>
                      <div className="oc-card">
                        <span className="oc-label">Max pain · ATM IV</span>
                        <strong>{stats.maxPain == null ? "--" : strikeText(stats.maxPain)} <i>·</i> {stats.atmIv == null ? "--" : `${stats.atmIv.toFixed(1)}%`}</strong>
                        <small>Resistance {stats.resistance ? strikeText(stats.resistance.strike) : "--"} · Support {stats.support ? strikeText(stats.support.strike) : "--"}</small>
                      </div>
                    </div>

                    <p className={simulated ? "oc-banner oc-banner--sim" : "oc-banner"} role="note">
                      {simulated
                        ? `SIMULATED MODEL CHAIN, not market data. ${feed.reason ? `${feed.reason} ` : ""}Premiums are Black-Scholes values at the current price with an assumed IV smile; open interest, volume and change in OI are generated placeholders. PCR and sentiment below describe this model only.`
                        : (feed.payload?.notice || "Option chain from Yahoo Finance; unofficial and may be delayed.")}
                    </p>

                    <div className="oc-tableWrap" ref={wrapRef}>
                      <table className="oc-table">
                        <caption className="oc-sr">Option chain for {ticker}, expiry {chain.expiry}: calls on the left, puts on the right.</caption>
                        <thead>
                          <tr className="oc-group"><th colSpan={narrow ? 3 : 5} className="oc-ce">CALLS</th><th rowSpan="2" className="oc-strikeHead">Strike</th><th colSpan={narrow ? 3 : 5} className="oc-pe">PUTS</th></tr>
                          <tr>
                            <th>OI</th>{!narrow && <th>ΔOI</th>}{!narrow && <th>Vol</th>}<th>IV</th><th>LTP</th>
                            <th>LTP</th><th>IV</th>{!narrow && <th>Vol</th>}{!narrow && <th>ΔOI</th>}<th>OI</th>
                          </tr>
                        </thead>
                        <tbody>
                          {shown.map((row) => {
                            const isAtm = row.strike === atmRowStrike;
                            const itmCall = hasSpot && row.strike < spot;
                            const itmPut = hasSpot && row.strike > spot;
                            return (
                              <tr key={row.strike} className={`${isAtm ? "oc-atm " : ""}${itmCall ? "oc-itmCe " : ""}${itmPut ? "oc-itmPe" : ""}`}>
                                <LegCells side="ce" data={row.ce} maxOi={maxOi} strike={row.strike} type="CE"
                                  selected={selected?.strike === row.strike && selected?.type === "CE"} canTrade={canTrade} narrow={narrow} onPick={choose} />
                                <th scope="row" className="oc-strike">{strikeText(row.strike)}</th>
                                <LegCells side="pe" data={row.pe} maxOi={maxOi} strike={row.strike} type="PE"
                                  selected={selected?.strike === row.strike && selected?.type === "PE"} canTrade={canTrade} narrow={narrow} onPick={choose} />
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    <div className="oc-trade">
                      <form className="oc-ticket" aria-label="Simulated option order" onSubmit={(event) => { event.preventDefault(); buyContract(); }}>
                        <div className="oc-ticketTop">
                          <div><span className="oc-label">Contract</span>
                            <strong>{selected ? contractLabel(contractSymbol(ticker, chain.expiry, selected.strike, selected.type)) : "Tap an LTP in the chain"}</strong></div>
                          <div className="oc-right"><span className="oc-label">Premium{simulated ? " (model)" : ""}</span><strong>{selectedLtp == null ? "--" : inr(selectedLtp)}</strong></div>
                        </div>
                        <div className="oc-ticketRow">
                          <label>Lots<input type="number" min="1" step="1" inputMode="numeric" value={lots} onChange={(event) => setLots(event.target.value)} /></label>
                          <label>Lot size<input type="number" min="1" step="1" inputMode="numeric" value={lotSize} onChange={(event) => setLotSize(event.target.value)} /></label>
                          <div className="oc-toggle" role="group" aria-label="Product type">
                            {PRODUCTS.map((key) => <button key={key} type="button" aria-pressed={product === key} onClick={() => setProduct(key)}>{key}</button>)}
                          </div>
                        </div>
                        <div className="oc-est"><span>Premium to pay ({quantity ?? "--"} units)</span><strong>{estCost == null ? "--" : inr(estCost)}</strong></div>
                        <button type="submit" className="oc-buy" disabled={!canTrade || !selected || selectedLtp == null || !validOrder}>
                          {selected ? `BUY ${selected.type}` : "BUY"}
                        </button>
                        {blocked && <p className="oc-note">{blocked}</p>}
                        {message && <p className={message.bad ? "oc-msg oc-msg--bad" : "oc-msg"} role="status">{message.text}</p>}
                        <p className="oc-note">Buy-only paper trades with their own virtual ₹ wallet, separate from the Paper Trading drawer. No margin, brokerage or expiry settlement is modelled; positions are not auto-closed at expiry.</p>
                      </form>

                      <div className="oc-positions">
                        <div className="oc-wallet">
                          <div><span className="oc-label">Cash</span><strong>{inr(ledger.cash)}</strong></div>
                          <div><span className="oc-label">Open P&amp;L</span><strong className={tone(walletSummary.unrealized)}>{signedInr(walletSummary.unrealized)}</strong></div>
                          <div><span className="oc-label">Realised</span><strong className={tone(ledger.realized)}>{signedInr(ledger.realized)}</strong></div>
                        </div>
                        {ledger.positions.length === 0 ? <p className="oc-empty oc-empty--small">No open option positions.</p> : (
                          <div className="oc-posWrap">
                            <table className="oc-posTable">
                              <thead><tr><th>Contract</th><th>Avg / LTP</th><th>P&amp;L</th><th><span className="oc-sr">Action</span></th></tr></thead>
                              <tbody>{ledger.positions.map((position) => {
                                const live = priceFor(position.symbol);
                                const pnl = live == null ? null : (live - position.avg) * position.qty;
                                return (
                                  <tr key={`${position.symbol}|${position.product}`}>
                                    <td><b>{contractLabel(position.symbol)}</b><small>{position.qty} × {position.product}</small></td>
                                    <td>{inr(position.avg)}<small>{live == null ? "--" : inr(live)}</small></td>
                                    <td className={tone(pnl)}>{signedInr(pnl == null ? null : Math.round(pnl * 100) / 100)}</td>
                                    <td><button type="button" className="oc-square" disabled={live == null} onClick={() => closePosition(position)}
                                      title={live == null ? "Open this underlying's chain on the same expiry to price it" : undefined}>Square Off</button></td>
                                  </tr>);
                              })}</tbody>
                            </table>
                          </div>
                        )}
                        <button type="button" className="oc-reset" onBlur={() => setConfirmReset(false)} onClick={() => {
                          if (!confirmReset) { setConfirmReset(true); return; }
                          setLedger(initialState()); setConfirmReset(false); setMessage({ text: "Option wallet reset to ₹1,00,000." });
                        }}>{confirmReset ? "Click again to confirm reset" : "Reset option wallet"}</button>
                      </div>
                    </div>
                  </>
                )}
            </div>
          </section>
        </div>
      )}
    </>
  );
}
