import StockSelector from "./StockSelector.jsx";
import VeltrixLogo from "./VeltrixLogo.jsx";
import { INDICATORS } from "../chart/chartData.js";
import { TIMEFRAMES } from "../chart/timeframes.js";
import { ADVANCED_CHART_TYPES, isAdvancedChartType } from "../chart/advancedCharts.js";

const MAIN_RANGES = ["1D", "1W", "1M", "3M", "1Y", "MAX"];
const MORE_RANGES = [["6M", "6M"], ["5Y", "5Y"], ["CUSTOM", "Custom dates"]];
const CHART_TYPES = [["candles", "Candles"], ["line", "Line"], ["area", "Area"]];

/** Brand, symbol search, timeframe, chart type and indicator switches. */
export default function TopBar({
  api, market, onMarket, tickerInput, onTickerInput, onSubmit, onPick,
  period, onPeriod, timeframe, onTimeframe, chartType, onChartType, enabled, onToggleIndicator, chartTheme, onToggleTheme,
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
          <StockSelector api={api} market={market} value={tickerInput} onChange={onTickerInput} onPick={onPick}
            placeholder={market ? "Search RELIANCE, TCS, Infosys..." : "Search AAPL, Reliance, RELIANCE.NS..."} />
          <button type="submit" className="btn btn--gold">Search</button>
        </form>
        <button type="button" className="btn btn--ghost themeToggle" aria-pressed={chartTheme === "light"} onClick={onToggleTheme}>
          {chartTheme === "dark" ? "Light chart" : "Dark chart"}
        </button>
      </div>
      <div className="topbarRow topbarRow--tools">
        <div className="segmented periods" role="group" aria-label="Chart range">
          {MAIN_RANGES.map((key) => (
            <button type="button" key={key} aria-pressed={period === key} onClick={() => onPeriod(key)}>{key}</button>
          ))}
          <select aria-label="More chart ranges" value={MORE_RANGES.some(([key]) => key === period) ? period : ""}
            onChange={(event) => { if (event.target.value) onPeriod(event.target.value); }}>
            <option value="">More</option>
            {MORE_RANGES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <div className="segmented periods" role="group" aria-label="Bar interval">
          <select aria-label="Chart timeframe" title="Bar size: 5m, 15m and 1h bars use the 1D or 1W range" value={timeframe}
            onChange={(event) => onTimeframe(event.target.value)}>
            {TIMEFRAMES.map(({ key, label }) => <option key={key} value={key}>{label}</option>)}
          </select>
        </div>
        <div className="segmented periods" role="group" aria-label="Chart type">
          {CHART_TYPES.map(([key, label]) => (
            <button type="button" key={key} aria-pressed={chartType === key} onClick={() => onChartType(key)}>{label}</button>
          ))}
          <select aria-label="More chart types" value={isAdvancedChartType(chartType) ? chartType : ""}
            onChange={(event) => { if (event.target.value) onChartType(event.target.value); }}>
            <option value="">More</option>
            {ADVANCED_CHART_TYPES.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </select>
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
