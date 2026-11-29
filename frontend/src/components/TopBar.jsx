import StockSelector from "./StockSelector.jsx";
import ScalperToggle from "../scalper/ScalperToggle.jsx";
import VeltrixLogo from "./VeltrixLogo.jsx";
import { AccountMenu } from "../auth/index.js";
import { INDICATORS } from "../chart/chartData.js";
import { TIMEFRAMES } from "../chart/timeframes.js";
import { ADVANCED_CHART_TYPES } from "../chart/advancedCharts.js";
import { PRO_CHART_GROUPS } from "../procharts/proChartLogic.js";

const RANGES = [["1D", "1D"], ["1W", "1W"], ["1M", "1M"], ["3M", "3M"], ["6M", "6M"], ["1Y", "1Y"], ["5Y", "5Y"], ["MAX", "MAX"], ["CUSTOM", "Custom"]];
// Every chart type is a plain inline button in one row: the basic types, Heikin-Ashi / Renko / Baseline, then the pro types.
const PRO_TYPES = PRO_CHART_GROUPS.flatMap((group) => group.types.map(([key, label, hint]) => [key, label, hint]));
const CHART_TYPES = [["candles", "Candles"], ["line", "Line"], ["area", "Area"], ...ADVANCED_CHART_TYPES, ...PRO_TYPES];

/** Brand, symbol search, timeframe, chart type and indicator switches. */
export default function TopBar({
  api, market, onMarket, tickerInput, onTickerInput, onSubmit, onPick,
  period, onPeriod, timeframe, onTimeframe, chartType, onChartType, enabled, onToggleIndicator, chartTheme, onToggleTheme, layout = "single", onLayout, scalper = false, onScalper,
}) {
  return (
    <header className="topbar">
      <div className="topbarRow">
        <div className="brand">
          <VeltrixLogo size={34} />
          <h1 className="brandName">VELTRIX</h1>
        </div>
        <form className="search" onSubmit={onSubmit}>
          <select aria-label="Stock market" value={market} onChange={(event) => onMarket(event.target.value)}>
            <option value="">US / Full ticker</option>
            <option value=".NS">India · NSE</option>
            <option value=".BO">India · BSE</option>
          </select>
          <StockSelector api={api} market={market} categories value={tickerInput} onChange={onTickerInput} onPick={onPick}
            placeholder={market ? "Search RELIANCE, TCS, Infosys..." : "Search AAPL, Reliance, RELIANCE.NS..."} />
          <button type="submit" className="btn btn--gold">Search</button>
        </form>
        <button type="button" className="btn btn--ghost themeToggle" aria-pressed={chartTheme === "light"} onClick={onToggleTheme}>
          {chartTheme === "dark" ? "Light chart" : "Dark chart"}
        </button>
        {onLayout && (
          <div className="segmented periods" role="group" aria-label="Chart layout">
            <button type="button" aria-pressed={layout === "single"} title="One chart with all indicators" onClick={() => onLayout("single")}>Single</button>
            <button type="button" aria-pressed={layout === "grid"} title="Four independent charts in a 2x2 split screen" onClick={() => onLayout("grid")}>2×2 Grid</button>
          </div>
        )}
        {onScalper && <ScalperToggle on={scalper} onChange={onScalper} />}
        <AccountMenu />
      </div>
      <div className="topbarRow topbarRow--tools">
        <div className="segmented periods" role="group" aria-label="Chart range">
          {RANGES.map(([key, label]) => (
            <button type="button" key={key} aria-pressed={period === key} onClick={() => onPeriod(key)}>{label}</button>
          ))}
        </div>
        <div className="segmented periods" role="group" aria-label="Bar interval">
          <select aria-label="Chart timeframe" title="Bar size: 5m, 15m and 1h bars use the 1D or 1W range" value={timeframe}
            onChange={(event) => onTimeframe(event.target.value)}>
            {TIMEFRAMES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <div className="segmented periods chartTypes" role="group" aria-label="Chart type">
          {CHART_TYPES.map(([key, label, hint]) => (
            <button type="button" key={key} title={hint ? `${label}: ${hint}` : label} aria-pressed={chartType === key} onClick={() => onChartType(key)}>{label}</button>
          ))}
        </div>
        <div className="indicatorSwitches" role="group" aria-label="Indicators">
          {INDICATORS.map(({ key, label }) => (
            <label key={key} className="switch">
              <input type="checkbox" checked={Boolean(enabled[key])} onChange={() => onToggleIndicator(key)} />
              <span className="switchTrack" aria-hidden="true" />
              <span className="switchLabel">{label}</span>
            </label>
          ))}
        </div>
      </div>
    </header>
  );
}
