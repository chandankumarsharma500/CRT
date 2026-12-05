import { FusionScannerResult } from './csifFusionEngine';
import { OrderFlowAnalysis } from './orderFlowEngine';
import { ScannerBar } from './scanner5Service';

interface VisualLadderRow {
  priceLabel: string;
  priceNum: number;
  qty: number;
  qtyLabel: string;
  side: 'ASK' | 'BID';
  isBest: boolean;
  isWall: boolean;
  refills: number;
  volDelta: number;
  wallText?: string;
}

function formatCompactQty(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(0)}k`;
  return String(Math.round(n));
}

function formatSpotPrice(p: number): string {
  if (!Number.isFinite(p) || p <= 0) return '--';
  return p >= 1000
    ? p.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : p.toFixed(2);
}

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const rad = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.lineTo(x + w - rad, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
  ctx.lineTo(x + w, y + h - rad);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
  ctx.lineTo(x + rad, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
  ctx.lineTo(x, y + rad);
  ctx.quadraticCurveTo(x, y, x + rad, y);
  ctx.closePath();
}

/**
 * Derive above-spot Ask levels & below-spot Bid levels cleanly from live Exchange DOM,
 * or from real OHLCV candle wick/volume depth when viewing cash equities without F&O book.
 */
function buildVisualLadder(
  analysis: OrderFlowAnalysis | null,
  bars: ScannerBar[],
  spot: number
): { asks: VisualLadderRow[]; bids: VisualLadderRow[] } {
  const asks: VisualLadderRow[] = [];
  const bids: VisualLadderRow[] = [];

  if (analysis && analysis.levels.length > 0 && spot > 0) {
    // Levels sorted highest strike -> lowest strike
    const above = analysis.levels
      .filter((l) => l.strike >= spot)
      .slice(-6); // keep up to 6 closest levels above spot (highest at index 0 -> best ask at end)
    const below = analysis.levels
      .filter((l) => l.strike < spot)
      .slice(0, 6); // keep up to 6 closest levels below spot (best bid at index 0)

    above.forEach((lvl, idx) => {
      const isBest = idx === above.length - 1;
      asks.push({
        priceLabel: lvl.strike.toLocaleString('en-IN'),
        priceNum: lvl.strike,
        qty: lvl.passiveAskQty,
        qtyLabel: formatCompactQty(lvl.passiveAskQty),
        side: 'ASK',
        isBest,
        isWall: lvl.wallTag === 'BIG_SELLER_WALL' || lvl.askRefills > 0,
        refills: lvl.askRefills,
        volDelta: lvl.volumeDelta,
        wallText:
          lvl.askRefills > 0
            ? `REFILLED ${lvl.askRefills}x`
            : lvl.wallTag === 'BIG_SELLER_WALL'
            ? 'BIG SELLER'
            : undefined,
      });
    });

    below.forEach((lvl, idx) => {
      const isBest = idx === 0;
      bids.push({
        priceLabel: lvl.strike.toLocaleString('en-IN'),
        priceNum: lvl.strike,
        qty: lvl.passiveBidQty,
        qtyLabel: formatCompactQty(lvl.passiveBidQty),
        side: 'BID',
        isBest,
        isWall: lvl.wallTag === 'BIG_BUYER_WALL' || lvl.bidRefills > 0,
        refills: lvl.bidRefills,
        volDelta: lvl.volumeDelta,
        wallText:
          lvl.bidRefills > 0
            ? `ABSORB ${lvl.bidRefills}x`
            : lvl.wallTag === 'BIG_BUYER_WALL'
            ? 'BIG BUYER'
            : undefined,
      });
    });
  } else if (bars.length > 0 && spot > 0) {
    // Real OHLCV wick/volume depth levels around spot for non-F&O equities
    const recent = bars.slice(-24);
    const minP = Math.min(...recent.map((b) => b.low));
    const maxP = Math.max(...recent.map((b) => b.high));
    const span = Math.max(spot * 0.004, maxP - minP);
    const step = span / 10;

    for (let i = 5; i >= 1; i--) {
      const levelP = spot + i * step;
      const bandVol = recent.reduce((acc, b) => {
        if (b.high >= levelP - step * 0.6 && b.low <= levelP + step * 0.6) {
          const upperWickRatio = (b.high - Math.max(b.open, b.close)) / Math.max(0.01, b.high - b.low);
          return acc + Math.max(100, (b.volume || 1000) * (0.35 + upperWickRatio));
        }
        return acc;
      }, 0);
      asks.push({
        priceLabel: levelP.toFixed(2),
        priceNum: levelP,
        qty: Math.round(bandVol),
        qtyLabel: formatCompactQty(bandVol),
        side: 'ASK',
        isBest: i === 1,
        isWall: false,
        refills: 0,
        volDelta: 0,
      });
    }

    for (let i = 1; i <= 5; i++) {
      const levelP = Math.max(0.05, spot - i * step);
      const bandVol = recent.reduce((acc, b) => {
        if (b.high >= levelP - step * 0.6 && b.low <= levelP + step * 0.6) {
          const lowerWickRatio = (Math.min(b.open, b.close) - b.low) / Math.max(0.01, b.high - b.low);
          return acc + Math.max(100, (b.volume || 1000) * (0.35 + lowerWickRatio));
        }
        return acc;
      }, 0);
      bids.push({
        priceLabel: levelP.toFixed(2),
        priceNum: levelP,
        qty: Math.round(bandVol),
        qtyLabel: formatCompactQty(bandVol),
        side: 'BID',
        isBest: i === 1,
        isWall: false,
        refills: 0,
        volDelta: 0,
      });
    }
  }

  return { asks, bids };
}

export function drawLimitVsMarketCanvas(
  canvas: HTMLCanvasElement,
  analysis: OrderFlowAnalysis | null,
  bars: ScannerBar[],
  activeSetup: FusionScannerResult | null
): void {
  const width = 1140;
  const height = 600;
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;

  if (canvas.width !== width * dpr || canvas.height !== height * dpr) {
    canvas.width = width * dpr;
    canvas.height = height * dpr;
  }

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.scale(dpr, dpr);

  // Background
  const bgGrad = ctx.createLinearGradient(0, 0, width, height);
  bgGrad.addColorStop(0, '#070c16');
  bgGrad.addColorStop(1, '#0b1322');
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // Subtle vertical split line between Limit Ladder (Left) and Live Chart (Right)
  const splitX = 485;
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.55)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(splitX, 54);
  ctx.lineTo(splitX, height - 24);
  ctx.stroke();

  const recentBars = bars.slice(-28);
  const spot =
    analysis?.spotPrice && analysis.spotPrice > 0
      ? analysis.spotPrice
      : recentBars.length > 0
      ? recentBars[recentBars.length - 1].close
      : 0;

  // Top Header Strip inside canvas
  ctx.fillStyle = '#0f172a';
  ctx.fillRect(0, 0, width, 46);
  ctx.strokeStyle = 'rgba(51, 65, 85, 0.65)';
  ctx.beginPath();
  ctx.moveTo(0, 46);
  ctx.lineTo(width, 46);
  ctx.stroke();

  // Formula pill top-left/center matching video: "1 MARKET + 1 LIMIT = 1 TRADE"
  roundRectPath(ctx, 18, 10, 224, 26, 5);
  ctx.fillStyle = '#111c2f';
  ctx.fill();
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.4)';
  ctx.stroke();
  ctx.fillStyle = '#e2e8f0';
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('1 MARKET + 1 LIMIT = 1 TRADE', 130, 23);

  // Top-right Aggressive Callout Badge
  const isSellPressure =
    analysis?.orderFlowState === 'AGGRESSIVE_SELL_BREAKDOWN' ||
    analysis?.orderFlowState === 'BIG_SELLER_ABSORPTION';
  const aggDotColor = isSellPressure ? '#fb7185' : '#34d399';
  roundRectPath(ctx, width - 295, 9, 278, 28, 6);
  ctx.fillStyle = isSellPressure ? 'rgba(244, 63, 94, 0.14)' : 'rgba(16, 185, 129, 0.14)';
  ctx.fill();
  ctx.strokeStyle = isSellPressure ? 'rgba(244, 63, 94, 0.5)' : 'rgba(16, 185, 129, 0.5)';
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(width - 277, 23, 4.5, 0, Math.PI * 2);
  ctx.fillStyle = aggDotColor;
  ctx.fill();

  ctx.fillStyle = isSellPressure ? '#fda4af' : '#6ee7b7';
  ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'left';
  ctx.fillText('AGGRESSIVE · MARKET ORDERS TAKE', width - 265, 23);

  if (spot <= 0) {
    ctx.fillStyle = '#94a3b8';
    ctx.font = '13px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText('Live Order Book & Candlesticks sync ho rahe hain...', width / 2, height / 2);
    ctx.restore();
    return;
  }

  const { asks, bids } = buildVisualLadder(analysis, recentBars, spot);

  // Compute dividerY based on ratio of asks vs bids so rows never crowd
  const plotTop = 66;
  const volZoneHeight = 56;
  const plotBottom = height - 28 - volZoneHeight;
  const plotHeight = plotBottom - plotTop;

  const totalLevels = Math.max(2, asks.length + bids.length);
  const askShare = Math.min(0.62, Math.max(0.38, asks.length / totalLevels));
  const dividerY = Math.round(plotTop + plotHeight * askShare);

  // LEFT LADDER: Draw Ask Limit Bars above dividerY, Spot Pill at dividerY, Bid Limit Bars below dividerY
  const priceColX = 18;
  const barStartX = 112;
  const maxBarW = 245;

  const maxQty = Math.max(
    1,
    ...asks.map((a) => a.qty),
    ...bids.map((b) => b.qty)
  );

  // Vertical ruler rail along prices
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.5)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(barStartX - 8, plotTop);
  ctx.lineTo(barStartX - 8, plotBottom + 24);
  ctx.stroke();

  // Draw RED ASK BARS (stacked above dividerY)
  const askSlotH = asks.length > 0 ? Math.min(34, (dividerY - plotTop - 16) / asks.length) : 30;
  asks.forEach((row, idx) => {
    const reverseFromDivider = asks.length - 1 - idx;
    const centerY = dividerY - 22 - reverseFromDivider * askSlotH - askSlotH / 2;
    const barH = Math.max(18, askSlotH - 7);
    const barY = centerY - barH / 2;
    const w = Math.max(36, (row.qty / maxQty) * maxBarW);

    // Price label on left
    ctx.fillStyle = row.isBest ? '#fda4af' : '#94a3b8';
    ctx.font = row.isBest
      ? 'bold 11.5px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.priceLabel, barStartX - 15, centerY);

    // Red Ask Bar
    const askGrad = ctx.createLinearGradient(barStartX, 0, barStartX + w, 0);
    askGrad.addColorStop(0, row.isWall ? '#e11d48' : '#be123c');
    askGrad.addColorStop(1, row.isWall ? '#fb7185' : '#f43f5e');
    roundRectPath(ctx, barStartX, barY, w, barH, 5);
    ctx.fillStyle = askGrad;
    ctx.fill();

    if (row.isWall || row.isBest) {
      ctx.strokeStyle = row.isWall ? '#fecdd3' : 'rgba(253, 164, 175, 0.5)';
      ctx.lineWidth = row.isWall ? 1.5 : 1;
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    // Quantity pill right inside/end of bar
    ctx.fillStyle = '#fff1f2';
    ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = w > 72 ? 'right' : 'left';
    ctx.fillText(
      row.qtyLabel,
      w > 72 ? barStartX + w - 8 : barStartX + w + 6,
      centerY
    );

    // Wall or BEST ASK tag to the right of bar
    const tagX = (w > 72 ? barStartX + w : barStartX + w + 42) + 8;
    if (row.wallText) {
      roundRectPath(ctx, tagX, centerY - 10, 96, 20, 4);
      ctx.fillStyle = 'rgba(225, 29, 72, 0.25)';
      ctx.fill();
      ctx.strokeStyle = '#fb7185';
      ctx.stroke();
      ctx.fillStyle = '#fecdd3';
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(row.wallText, tagX + 48, centerY);
    } else if (row.isBest) {
      roundRectPath(ctx, tagX, centerY - 10, 72, 20, 4);
      ctx.fillStyle = 'rgba(59, 130, 246, 0.2)';
      ctx.fill();
      ctx.strokeStyle = '#60a5fa';
      ctx.stroke();
      ctx.fillStyle = '#bfdbfe';
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('BEST ASK', tagX + 36, centerY);
    }
  });

  // Draw GREEN BID BARS (stacked below dividerY)
  const bidSlotH =
    bids.length > 0 ? Math.min(34, (plotBottom + 10 - dividerY - 18) / bids.length) : 30;
  bids.forEach((row, idx) => {
    const centerY = dividerY + 22 + idx * bidSlotH + bidSlotH / 2;
    const barH = Math.max(18, bidSlotH - 7);
    const barY = centerY - barH / 2;
    const w = Math.max(36, (row.qty / maxQty) * maxBarW);

    ctx.fillStyle = row.isBest ? '#6ee7b7' : '#94a3b8';
    ctx.font = row.isBest
      ? 'bold 11.5px ui-monospace, SFMono-Regular, Menlo, monospace'
      : '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(row.priceLabel, barStartX - 15, centerY);

    const bidGrad = ctx.createLinearGradient(barStartX, 0, barStartX + w, 0);
    bidGrad.addColorStop(0, row.isWall ? '#059669' : '#047857');
    bidGrad.addColorStop(1, row.isWall ? '#34d399' : '#10b981');
    roundRectPath(ctx, barStartX, barY, w, barH, 5);
    ctx.fillStyle = bidGrad;
    ctx.fill();

    if (row.isWall || row.isBest) {
      ctx.strokeStyle = row.isWall ? '#a7f3d0' : 'rgba(110, 231, 183, 0.5)';
      ctx.lineWidth = row.isWall ? 1.5 : 1;
      ctx.stroke();
      ctx.lineWidth = 1;
    }

    ctx.fillStyle = '#ecfdf5';
    ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = w > 72 ? 'right' : 'left';
    ctx.fillText(
      row.qtyLabel,
      w > 72 ? barStartX + w - 8 : barStartX + w + 6,
      centerY
    );

    const tagX = (w > 72 ? barStartX + w : barStartX + w + 42) + 8;
    if (row.wallText) {
      roundRectPath(ctx, tagX, centerY - 10, 96, 20, 4);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.22)';
      ctx.fill();
      ctx.strokeStyle = '#34d399';
      ctx.stroke();
      ctx.fillStyle = '#a7f3d0';
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText(row.wallText, tagX + 48, centerY);
    } else if (row.isBest) {
      roundRectPath(ctx, tagX, centerY - 10, 72, 20, 4);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.16)';
      ctx.fill();
      ctx.strokeStyle = '#34d399';
      ctx.stroke();
      ctx.fillStyle = '#6ee7b7';
      ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
      ctx.textAlign = 'center';
      ctx.fillText('BEST BID', tagX + 36, centerY);
    }
  });

  // Left-bottom legend matching video ("PASSIVE: LIMIT ORDERS REST")
  roundRectPath(ctx, priceColX, height - 38, 230, 24, 5);
  ctx.fillStyle = 'rgba(15, 23, 42, 0.92)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(71, 85, 105, 0.7)';
  ctx.stroke();
  ctx.fillStyle = '#cbd5e1';
  ctx.font = 'bold 10px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText('PASSIVE · LIMIT ORDERS REST', priceColX + 115, height - 26);

  // RIGHT CHART: Live 5m Candlesticks anchored pixel-for-pixel so Spot === dividerY!
  const chartLeft = splitX + 20;
  const chartRight = width - 86;
  const chartW = chartRight - chartLeft;

  // Compute subtle horizontal grid lines
  ctx.strokeStyle = 'rgba(30, 41, 59, 0.75)';
  ctx.lineWidth = 1;
  for (let g = 0; g <= 4; g++) {
    const gy = plotTop + (plotHeight * g) / 4;
    ctx.beginPath();
    ctx.moveTo(chartLeft, gy);
    ctx.lineTo(chartRight, gy);
    ctx.stroke();
  }

  if (recentBars.length > 0) {
    const highs = recentBars.map((b) => b.high);
    const lows = recentBars.map((b) => b.low);
    if (activeSetup && activeSetup.symbol.includes(analysis?.canonicalSymbol || '')) {
      if (activeSetup.stopLoss) lows.push(activeSetup.stopLoss);
      if (activeSetup.target1_2R) highs.push(activeSetup.target1_2R);
    }

    const maxHigh = Math.max(...highs, spot);
    const minLow = Math.min(...lows, spot);
    const aboveSpan = Math.max(spot * 0.0012, maxHigh - spot);
    const belowSpan = Math.max(spot * 0.0012, spot - minLow);

    // Pin priceToY(spot) === dividerY while guaranteeing zero clipping on highs or lows
    const pxPerPtAbove = Math.max(0.01, (dividerY - plotTop - 16) / aboveSpan);
    const pxPerPtBelow = Math.max(0.01, (plotBottom - dividerY - 16) / belowSpan);
    const pxPerPoint = Math.min(pxPerPtAbove, pxPerPtBelow);
    const priceToY = (p: number) => dividerY - (p - spot) * pxPerPoint;

    // Right-axis price ticks
    ctx.fillStyle = '#64748b';
    ctx.font = '10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'left';
    for (let g = 0; g <= 4; g++) {
      const gy = plotTop + (plotHeight * g) / 4;
      const tickP = spot + (dividerY - gy) / pxPerPoint;
      ctx.fillText(formatSpotPrice(tickP), chartRight + 8, gy);
    }

    // Optional CSIF setup Entry/SL/Target overlay if activeSetup matches selected symbol
    if (
      activeSetup &&
      (activeSetup.status === 'BUY' ||
        activeSetup.status === 'SELL' ||
        activeSetup.status === 'FVG FORMED – RETEST PENDING')
    ) {
      const drawSetupLine = (price: number | null, color: string, label: string) => {
        if (!price || !Number.isFinite(price)) return;
        const y = priceToY(price);
        if (y < plotTop || y > plotBottom) return;
        ctx.save();
        ctx.setLineDash([3, 3]);
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(chartLeft, y);
        ctx.lineTo(chartRight, y);
        ctx.stroke();
        ctx.setLineDash([]);
        ctx.fillStyle = color;
        ctx.font = 'bold 9.5px ui-monospace, SFMono-Regular, Menlo, monospace';
        ctx.textAlign = 'left';
        ctx.fillText(`${label} ₹${price}`, chartLeft + 4, y - 7);
        ctx.restore();
      };
      drawSetupLine(activeSetup.confirmedEntry ?? activeSetup.plannedEntry, '#38bdf8', 'ENTRY');
      drawSetupLine(activeSetup.stopLoss, '#fb7185', 'SL');
      drawSetupLine(activeSetup.target1_2R, '#34d399', 'T1 2R');
    }

    // Render Candlesticks + Volume Histogram
    const stepX = chartW / Math.max(1, recentBars.length);
    const candleW = Math.max(5, Math.min(14, stepX * 0.62));
    const maxVol = Math.max(1, ...recentBars.map((b) => b.volume || 0));
    const volBaseY = height - 24;

    recentBars.forEach((b, idx) => {
      const cx = chartLeft + idx * stepX + stepX / 2;
      const isBull = b.close >= b.open;
      const color = isBull ? '#10b981' : '#f43f5e';
      const bodyTop = priceToY(Math.max(b.open, b.close));
      const bodyBot = priceToY(Math.min(b.open, b.close));
      const highY = priceToY(b.high);
      const lowY = priceToY(b.low);

      // Wick
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cx, highY);
      ctx.lineTo(cx, lowY);
      ctx.stroke();

      // Body
      ctx.fillStyle = color;
      ctx.fillRect(cx - candleW / 2, bodyTop, candleW, Math.max(2, bodyBot - bodyTop));

      // Volume Histogram Bar underneath
      const vh = Math.max(3, ((b.volume || 0) / maxVol) * (volZoneHeight - 10));
      ctx.fillStyle = isBull ? 'rgba(16, 185, 129, 0.45)' : 'rgba(244, 63, 94, 0.45)';
      ctx.fillRect(cx - candleW / 2, volBaseY - vh, candleW, vh);
    });

    // Live Candle Marker Badge (Last Bar): "+1 TICK UP" / "-1 TICK DOWN" / "PRICE STUCK · REFILLED"
    const lastCx = chartLeft + (recentBars.length - 1) * stepX + stepX / 2;
    let liveBadge = 'LIMITS RESTING · BALANCED';
    let badgeBg = 'rgba(56, 189, 248, 0.16)';
    let badgeBorder = '#38bdf8';
    let badgeFg = '#bae6fd';

    if (analysis?.orderFlowState === 'AGGRESSIVE_BUY_BREAKOUT') {
      liveBadge = '+1 TICK UP · ASK CLEARED';
      badgeBg = 'rgba(16, 185, 129, 0.2)';
      badgeBorder = '#34d399';
      badgeFg = '#a7f3d0';
    } else if (analysis?.orderFlowState === 'AGGRESSIVE_SELL_BREAKDOWN') {
      liveBadge = '-1 TICK DOWN · BID CLEARED';
      badgeBg = 'rgba(244, 63, 94, 0.2)';
      badgeBorder = '#fb7185';
      badgeFg = '#fecdd3';
    } else if (analysis?.orderFlowState === 'BIG_SELLER_ABSORPTION') {
      const refCount = analysis.topResistanceWall?.refills ?? 0;
      liveBadge =
        refCount > 0
          ? `PRICE STUCK · REFILLED ${refCount}x · BIG SELLER`
          : 'PRICE STUCK · BIG SELLER WALL';
      badgeBg = 'rgba(225, 29, 72, 0.24)';
      badgeBorder = '#fb7185';
      badgeFg = '#fecdd3';
    } else if (analysis?.orderFlowState === 'BIG_BUYER_ABSORPTION') {
      const refCount = analysis.topSupportWall?.refills ?? 0;
      liveBadge =
        refCount > 0
          ? `SUPPORT HOLD · ABSORB ${refCount}x · BIG BUYER`
          : 'SUPPORT HOLD · BIG BUYER WALL';
      badgeBg = 'rgba(5, 150, 105, 0.24)';
      badgeBorder = '#34d399';
      badgeFg = '#a7f3d0';
    }

    const badgeW = Math.min(280, Math.max(175, liveBadge.length * 7.2 + 24));
    const badgeX = Math.max(chartLeft + 6, Math.min(chartRight - badgeW - 6, lastCx - badgeW / 2));
    const badgeY = Math.max(plotTop + 4, dividerY - 46);
    roundRectPath(ctx, badgeX, badgeY, badgeW, 24, 5);
    ctx.fillStyle = badgeBg;
    ctx.fill();
    ctx.strokeStyle = badgeBorder;
    ctx.stroke();
    ctx.fillStyle = badgeFg;
    ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(liveBadge, badgeX + badgeW / 2, badgeY + 12);
  }

  // SYNCHRONIZED SPOT CROSSHAIR ACROSS BOTH PANELS (exact match to video!)
  ctx.save();
  ctx.setLineDash([5, 4]);
  ctx.strokeStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(barStartX - 6, dividerY);
  ctx.lineTo(chartRight + 4, dividerY);
  ctx.stroke();
  ctx.restore();

  // Glowing White Spot Pill on Left Ladder (matching video)
  const spotText = formatSpotPrice(spot);
  roundRectPath(ctx, 14, dividerY - 12, 92, 24, 12);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 11px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(spotText, 60, dividerY);

  // Spot Tag on Right Y-Axis
  roundRectPath(ctx, chartRight + 4, dividerY - 11, 78, 22, 4);
  ctx.fillStyle = '#f8fafc';
  ctx.fill();
  ctx.fillStyle = '#0f172a';
  ctx.font = 'bold 10.5px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  ctx.fillText(spotText, chartRight + 43, dividerY);

  ctx.restore();
}
