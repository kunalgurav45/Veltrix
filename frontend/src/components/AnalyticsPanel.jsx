import { formatPrice, formatVolume } from "../chart/chartData.js";
import { priceDigits } from "../markets/format.js";
import { FORECAST_THRESHOLD, forecastSignal, formatPercent, signalAgreement } from "../chart/signals.js";

const toneClass = (tone) => (tone === "bullish" ? "up" : tone === "bearish" ? "down" : "flat");
const toneText = { bullish: "Bullish", bearish: "Bearish", neutral: "Neutral", na: "n/a" };

/**
 * Right-hand drawer: the existing /predict forecast plus market analytics derived
 * from real daily prices. The backend returns no confidence or probability, so none
 * is shown; "signal agreement" simply counts how many indicator readings point the
 * same way as the forecast.
 */
export default function AnalyticsPanel({
  ticker, currency, forecastData, forecastError, days,
  forecastInput, onForecastInput, onForecastSubmit, signals, stats, historyReady,
}) {
  if (!ticker) {
    return (
      <aside className="analytics panel" aria-label="AI prediction and market analytics">
        <div className="panelHead"><h2>AI Prediction</h2><span className="chip">Experimental</span></div>
        <p className="panelNote">Select a symbol to see its machine-learning forecast and market analytics.</p>
      </aside>
    );
  }

  const money = (value) => formatPrice(value == null ? null : Number(value), currency, priceDigits(forecastData?.current_price));
  const change = forecastData?.predicted_change_percent;
  const verdict = forecastSignal(change);
  const target = forecastData?.predictions?.at(-1);
  const agreement = verdict ? signalAgreement(verdict.key, signals) : null;
  const agreementPercent = agreement ? Math.round((agreement.agree / agreement.total) * 100) : 0;

  return (
    <aside className="analytics panel" aria-label="AI prediction and market analytics">
      <div className="panelHead"><h2>AI Prediction</h2><span className="chip">Experimental</span></div>

      <section className="forecastCard" aria-label="Forecast summary">
        <p className="eyebrow">{days}-weekday forecast (estimate)</p>
        {forecastData ? (
          <>
            <div className="forecastHero">
              <strong className={`forecastChange forecastChange--${toneClass(verdict?.key)}`}>
                {change >= 0 ? "+" : ""}{change}%
              </strong>
              {verdict && <span className={`badge badge--${toneClass(verdict.key)}`} title={`Neutral band: within ±${FORECAST_THRESHOLD}% of the latest daily close`}>{verdict.label}</span>}
            </div>
            <dl className="kv">
              <div><dt>Latest daily close</dt><dd>{money(forecastData.current_price)}</dd></div>
              <div><dt>Forecast target{target ? ` · ${target.date}` : ""}</dt><dd>{money(target?.predicted)}</dd></div>
            </dl>
            <p className="panelNote">An estimated change from the latest daily close, not a guaranteed price.</p>
          </>
        ) : forecastError ? (
          <p role="alert" className="error">Forecast: {forecastError}</p>
        ) : (
          <p role="status" className="muted">Generating {days}-weekday forecast...</p>
        )}
      </section>

      <form className="forecastForm" onSubmit={onForecastSubmit} aria-label="Forecast settings">
        <label htmlFor="forecast-days">Forecast length (weekdays)</label>
        <div className="forecastFormRow">
          <input id="forecast-days" type="number" min="1" max="30" step="1" required value={forecastInput}
            onChange={(event) => onForecastInput(event.target.value)} />
          <button type="submit" className="btn btn--gold">Update forecast</button>
        </div>
        <p className="muted">1–30 weekdays. Weekends are skipped; exchange holidays are not excluded.</p>
      </form>

      <section className="block" aria-label="Signal agreement">
        <h3>Signal agreement</h3>
        {agreement ? (
          <>
            <div className="meter" role="img" aria-label={`${agreement.agree} of ${agreement.total} technical signals agree with the ${verdict.label.toLowerCase()} forecast`}>
              <span className={`meterFill meterFill--${toneClass(verdict.key)}`} style={{ width: `${agreementPercent}%` }} />
            </div>
            <p><b>{agreement.agree} of {agreement.total}</b> directional technical signals agree with the {verdict.label.toLowerCase()} forecast.</p>
          </>
        ) : (
          <p className="muted">{!forecastData ? "Available once the forecast loads." : verdict?.key === "neutral" ? "The forecast is neutral, so there is no direction to compare." : "Not enough indicator history to compare."}</p>
        )}
        <p className="muted">This is a count of indicator readings, not a probability. The model does not provide a confidence score.</p>
      </section>

      <section className="block" aria-label="Technical signals">
        <h3>Trend signals <small>latest daily bar</small></h3>
        {historyReady && signals.length ? (
          <ul className="signalList">
            {signals.map((item) => (
              <li key={item.key}>
                <span className="signalName">{item.label}<small>{item.reading}</small></span>
                <span className={`badge badge--${toneClass(item.tone)}`}>{toneText[item.tone]}</span>
              </li>
            ))}
          </ul>
        ) : <p className="muted">{historyReady ? "No price history to analyse." : "Loading market history..."}</p>}
        <p className="muted">Rule-based readings of past prices (RSI above 70 / below 30, price vs averages, MACD vs signal line). They describe the past; they do not predict it.</p>
      </section>

      <section className="block" aria-label="Market analytics">
        <h3>Market analytics</h3>
        {stats ? (
          <dl className="statGrid">
            <div><dt>Last daily close</dt><dd>{money(stats.last)}</dd></div>
            <div><dt>Change vs prior bar</dt>
              <dd className={stats.change == null ? "" : stats.change >= 0 ? "positive" : "negative"}>{formatPercent(stats.changePercent)}</dd></div>
            <div><dt>{stats.windowLabel} high</dt><dd>{money(stats.high)}</dd></div>
            <div><dt>{stats.windowLabel} low</dt><dd>{money(stats.low)}</dd></div>
            <div><dt>Avg volume (20D)</dt><dd>{stats.averageVolume == null ? "--" : formatVolume(stats.averageVolume, currency)}</dd></div>
            <div><dt>As of</dt><dd>{stats.date}</dd></div>
          </dl>
        ) : <p className="muted">{historyReady ? "No price history available." : "Loading market history..."}</p>}
      </section>

      {forecastData?.predictions?.length > 0 && (
        <details className="forecastPath">
          <summary>Forecast path ({forecastData.predictions.length} weekdays)</summary>
          <div className="tableScroll">
            <table>
              <caption>Estimated closes {currency && `(${currency})`}</caption>
              <thead><tr><th scope="col">Date</th><th scope="col">Estimate</th></tr></thead>
              <tbody>{forecastData.predictions.map((point) => <tr key={point.date}><td>{point.date}</td><td>{money(point.predicted)}</td></tr>)}</tbody>
            </table>
          </div>
        </details>
      )}
      <p className="panelFoot">Forecasts are estimates, not guaranteed future prices. The model is experimental and educational, and stock prices cannot be predicted reliably from past prices alone. This is not financial advice.</p>
    </aside>
  );
}
