// Canvas drawing for the professional chart types. Every function takes a 2D context and plain numbers in
// bitmap pixels, so the shapes can be unit-tested with a recording stub context and no browser.

/** One volume candle: a 1px-ish wick from high to low and a body whose width follows volume. */
export function drawVolumeCandle(ctx, { x, yOpen, yClose, yHigh, yLow, halfWidth, color, wick }) {
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = wick;
  ctx.beginPath();
  ctx.moveTo(x, yHigh);
  ctx.lineTo(x, yLow);
  ctx.stroke();
  ctx.fillRect(x - halfWidth, Math.min(yOpen, yClose), halfWidth * 2, Math.max(Math.abs(yClose - yOpen), 1));
}

function strokeLine(ctx, x1, y1, x2, y2, color, width) {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.stroke();
}

/**
 * Kagi lines. Each item: { x, prevX (or null), yStart, yEnd, yFlip (or null), startThick, endThick }.
 * A horizontal connector joins the previous line's end to this line's start; the vertical line is thick (yang,
 * `thickColor`) or thin (yin, `thinColor`), and changes style at yFlip when the thickness flips inside the line.
 */
export function drawKagiLines(ctx, lines, { thickColor, thinColor, thickWidth, thinWidth }) {
  for (const line of lines) {
    const style = (thick) => (thick ? [thickColor, thickWidth] : [thinColor, thinWidth]);
    if (line.prevX !== null) strokeLine(ctx, line.prevX, line.yStart, line.x, line.yStart, ...style(line.startThick));
    if (line.yFlip === null) {
      strokeLine(ctx, line.x, line.yStart, line.x, line.yEnd, ...style(line.startThick));
    } else {
      strokeLine(ctx, line.x, line.yStart, line.x, line.yFlip, ...style(line.startThick));
      strokeLine(ctx, line.x, line.yFlip, line.x, line.yEnd, ...style(line.endThick));
    }
  }
}

/** One Point & Figure column: an X (two diagonals) or an O (ellipse) at every y centre in `centers`. */
export function drawPointFigureColumn(ctx, { x, centers, halfWidth, halfHeight, direction, color, lineWidth }) {
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  for (const y of centers) {
    if (direction === 1) {
      ctx.moveTo(x - halfWidth, y - halfHeight);
      ctx.lineTo(x + halfWidth, y + halfHeight);
      ctx.moveTo(x - halfWidth, y + halfHeight);
      ctx.lineTo(x + halfWidth, y - halfHeight);
    } else {
      ctx.moveTo(x + halfWidth, y);
      ctx.ellipse(x, y, halfWidth, halfHeight, 0, 0, Math.PI * 2);
    }
  }
  ctx.stroke();
}

/**
 * One volume-profile row, drawn from the right edge of the pane towards the left. The bar is split into the volume
 * of up bars and of down bars; rows outside the value area are dimmed and the point of control gets an outline.
 */
export function drawProfileRow(ctx, { right, top, height, width, upShare, upColor, downColor, inValueArea, isPoc, pocColor, lineWidth }) {
  if (!(width > 0) || !(height > 0)) return;
  const upWidth = width * upShare;
  ctx.save();
  ctx.globalAlpha = inValueArea ? 1 : 0.55;
  ctx.fillStyle = upColor;
  ctx.fillRect(right - upWidth, top, upWidth, height);
  ctx.fillStyle = downColor;
  ctx.fillRect(right - width, top, width - upWidth, height);
  ctx.restore();
  if (isPoc) {
    ctx.strokeStyle = pocColor;
    ctx.lineWidth = lineWidth;
    ctx.strokeRect(right - width + lineWidth / 2, top + lineWidth / 2, Math.max(width - lineWidth, 0), Math.max(height - lineWidth, 0));
  }
}

/** Dashed horizontal line across the pane (the point of control). */
export function drawPriceLine(ctx, { y, width, color, lineWidth, dash }) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.setLineDash(dash);
  ctx.beginPath();
  ctx.moveTo(0, y);
  ctx.lineTo(width, y);
  ctx.stroke();
  ctx.restore();
}
