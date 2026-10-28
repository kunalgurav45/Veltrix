// Ichimoku cloud fill for lightweight-charts. The library has no "area between two lines" series, so
// this is a series primitive: it paints the polygon between Senkou Span A and Span B on the pane's
// canvas, underneath the series. Green where Span A is above Span B, red where it is below, with the
// polygon split exactly where the two spans cross. Plain JS (no DOM, no React) so the geometry can be
// unit-tested with `node --test`.

const isNum = (value) => typeof value === "number" && Number.isFinite(value);

/**
 * Turn consecutive screen points {x, ya, yb, bull} (bull = Span A at or above Span B) into filled
 * pieces {bull, points: [[x, y], ...]}. A run of points with the same side becomes one quad per
 * pair; where the side flips, the pair is cut at the crossing so each colour stops at the line.
 */
export function cloudPolygons(points) {
  const pieces = [];
  for (let i = 1; i < points.length; i += 1) {
    const p0 = points[i - 1];
    const p1 = points[i];
    if (p0.bull === p1.bull) {
      pieces.push({ bull: p0.bull, points: [[p0.x, p0.ya], [p1.x, p1.ya], [p1.x, p1.yb], [p0.x, p0.yb]] });
      continue;
    }
    const d0 = p0.ya - p0.yb;
    const d1 = p1.ya - p1.yb;
    const t = d0 === d1 ? 0.5 : Math.min(1, Math.max(0, d0 / (d0 - d1)));
    const cx = p0.x + t * (p1.x - p0.x);
    const cy = p0.ya + t * (p1.ya - p0.ya);
    pieces.push({ bull: p0.bull, points: [[p0.x, p0.ya], [cx, cy], [p0.x, p0.yb]] });
    pieces.push({ bull: p1.bull, points: [[cx, cy], [p1.x, p1.ya], [p1.x, p1.yb]] });
  }
  return pieces;
}

/** Price/time pairs that have both spans, ready for the primitive: [{ time, a, b }]. */
export function cloudPoints(spanA, spanB) {
  const bByTime = new Map(spanB.filter((point) => isNum(point.value)).map((point) => [point.time, point.value]));
  const points = [];
  for (const point of spanA) {
    if (!isNum(point.value) || !bByTime.has(point.time)) continue;
    points.push({ time: point.time, a: point.value, b: bByTime.get(point.time) });
  }
  return points;
}

class CloudRenderer {
  constructor(owner) { this.owner = owner; }

  draw(target) {
    const { chart, series, points, upFill, downFill } = this.owner;
    if (!chart || !series || points.length < 2) return;
    target.useBitmapCoordinateSpace(({ context, horizontalPixelRatio, verticalPixelRatio }) => {
      const screen = [];
      for (const point of points) {
        const x = chart.timeScale().timeToCoordinate(point.time);
        const ya = series.priceToCoordinate(point.a);
        const yb = series.priceToCoordinate(point.b);
        if (x === null || ya === null || yb === null) { screen.push(null); continue; } // not on screen / not on the scale
        screen.push({ x: x * horizontalPixelRatio, ya: ya * verticalPixelRatio, yb: yb * verticalPixelRatio, bull: point.a >= point.b });
      }
      // Draw each unbroken run of points separately so a missing point never joins two distant pieces.
      let run = [];
      const flush = () => {
        for (const piece of cloudPolygons(run)) {
          context.beginPath();
          piece.points.forEach(([x, y], index) => (index === 0 ? context.moveTo(x, y) : context.lineTo(x, y)));
          context.closePath();
          context.fillStyle = piece.bull ? upFill : downFill;
          context.fill();
        }
        run = [];
      };
      for (const item of screen) { if (item === null) flush(); else run.push(item); }
      flush();
    });
  }
}

class CloudPaneView {
  constructor(owner) { this.rendererInstance = new CloudRenderer(owner); }
  zOrder() { return "bottom"; } // under the candles and lines, above the grid
  renderer() { return this.rendererInstance; }
}

/** Attach with `series.attachPrimitive(new IchimokuCloud({ points, upFill, downFill }))`. */
export class IchimokuCloud {
  constructor({ points, upFill, downFill }) {
    this.points = points;
    this.upFill = upFill;
    this.downFill = downFill;
    this.chart = null;
    this.series = null;
    this.view = new CloudPaneView(this);
  }

  attached({ chart, series }) { this.chart = chart; this.series = series; }

  detached() { this.chart = null; this.series = null; }

  paneViews() { return [this.view]; }
}
