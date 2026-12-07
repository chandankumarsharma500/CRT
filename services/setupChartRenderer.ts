import {
  APPROVED_MTF_PAIRS,
  FusionScannerResult,
  getAssetCurrencyPrefix,
  roundToTick,
} from './csifFusionEngine';
import { ScannerBar } from './scanner5Service';

export function getPairConfigForSetup(setup: FusionScannerResult) {
  return APPROVED_MTF_PAIRS.find((p) => p.id === setup.pairId) ?? APPROVED_MTF_PAIRS[0];
}

function fmtPrice(v: number | null, tickSize: number, symbol?: string, exchange?: string): string {
  if (v === null || !Number.isFinite(v)) return '--';
  const rounded = roundToTick(v, tickSize);
  const pfx = getAssetCurrencyPrefix(symbol || '', exchange);
  const decimals =
    tickSize >= 1 ? 0 : tickSize >= 0.1 ? 1 : tickSize >= 0.01 ? 2 : tickSize >= 0.001 ? 3 : tickSize >= 0.0001 ? 4 : 5;
  const formatted =
    pfx === '₹'
      ? rounded.toLocaleString('en-IN', { maximumFractionDigits: decimals })
      : rounded.toLocaleString('en-US', {
          minimumFractionDigits: Math.min(decimals, 5),
          maximumFractionDigits: Math.min(decimals, 5),
        });
  return `${pfx}${formatted}`;
}

export function drawSetupChartToCanvas(
  canvas: HTMLCanvasElement,
  setup: FusionScannerResult,
  bars: ScannerBar[]
): void {
  const W = 1120;
  const H = 640;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  // Dark institutional background
  ctx.fillStyle = '#0b1120';
  ctx.fillRect(0, 0, W, H);

  // Header bar
  ctx.fillStyle = '#111a2e';
  ctx.fillRect(0, 0, W, 68);
  ctx.strokeStyle = '#1e293b';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, 68);
  ctx.lineTo(W, 68);
  ctx.stroke();

  // Title & status badge
  ctx.fillStyle = '#f8fafc';
  ctx.font = 'bold 20px Inter, system-ui, sans-serif';
  ctx.fillText(`${setup.shortCode} · ${setup.pairLabel}`, 24, 30);

  const subParts = [
    `Status: ${setup.status}`,
    `Score: ${setup.setupScore}/100 (${setup.setupTier})`,
    setup.entryModelMatched !== 'NONE' ? `Model: ${setup.entryModelMatched}` : '',
    setup.idmSwept ? 'IDM✓' : setup.idmLevel !== null ? 'IDM·' : '',
    setup.chochConfirmed ? 'CHoCH✓' : '',
    setup.bosConfirmed ? 'BOS✓' : '',
    setup.advanceObZone ? 'AdvOB✓' : '',
    setup.optionChainConfluence
      ? `NSE PCR: ${setup.optionChainConfluence.pcr} (${setup.optionChainConfluence.oiBias})`
      : '',
  ].filter(Boolean);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '12px monospace';
  ctx.fillText(subParts.join('  |  '), 24, 52);

  // Direction pill on top-right
  const badgeColor =
    setup.status === 'BUY' || setup.direction === 'BULLISH'
      ? '#10b981'
      : setup.status === 'SELL' || setup.direction === 'BEARISH'
      ? '#f43f5e'
      : '#f59e0b';
  ctx.fillStyle = badgeColor;
  ctx.fillRect(W - 190, 18, 166, 32);
  ctx.fillStyle = '#090d16';
  ctx.font = 'bold 13px monospace';
  ctx.textAlign = 'center';
  ctx.fillText(
    setup.status === 'BUY' || setup.status === 'SELL'
      ? `${setup.status} CONFIRMED`
      : setup.direction === 'NEUTRAL'
      ? 'WATCHING CRT'
      : `${setup.direction} SETUP`,
    W - 107,
    39
  );
  ctx.textAlign = 'left';

  // Footer summary strip
  ctx.fillStyle = '#111a2e';
  ctx.fillRect(0, H - 54, W, 54);
  ctx.strokeStyle = '#1e293b';
  ctx.beginPath();
  ctx.moveTo(0, H - 54);
  ctx.lineTo(W, H - 54);
  ctx.stroke();

  const entryVal = setup.confirmedEntry ?? setup.plannedEntry;
  ctx.font = 'bold 13px monospace';
  ctx.fillStyle = '#e2e8f0';
  ctx.fillText(`LTP: ${fmtPrice(setup.ltp, setup.tickSize, setup.symbol, setup.exchange)}`, 24, H - 22);
  ctx.fillStyle = '#38bdf8';
  ctx.fillText(`Entry: ${fmtPrice(entryVal, setup.tickSize, setup.symbol, setup.exchange)}`, 190, H - 22);
  ctx.fillStyle = '#fb7185';
  ctx.fillText(`SL: ${fmtPrice(setup.stopLoss, setup.tickSize, setup.symbol, setup.exchange)}`, 390, H - 22);
  ctx.fillStyle = '#34d399';
  ctx.fillText(`T1(2R): ${fmtPrice(setup.target1_2R, setup.tickSize, setup.symbol, setup.exchange)}`, 575, H - 22);
  ctx.fillText(`T2(3R): ${fmtPrice(setup.target2_3R, setup.tickSize, setup.symbol, setup.exchange)}`, 775, H - 22);
  ctx.fillStyle = '#94a3b8';
  ctx.fillText(
    `MF: ${setup.moneyFlowAligned ? 'Aligned✓' : setup.moneyFlowBias.slice(0, 6)}`,
    965,
    H - 22
  );

  // Plot area
  const padL = 24;
  const padR = 148;
  const padT = 86;
  const padB = 74;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const eventTimes = [
    setup.sweepTime,
    setup.obZone?.formedAt,
    setup.idmTime,
    setup.chochTime,
    setup.confirmCandleTime,
  ].filter((t): t is string => Boolean(t));
  let startIdx = Math.max(0, bars.length - 60);
  for (const t of eventTimes) {
    const idx = bars.findIndex((b) => b.time === t);
    if (idx >= 0) {
      startIdx = Math.min(startIdx, Math.max(0, idx - 4));
    }
  }
  startIdx = Math.max(startIdx, Math.max(0, bars.length - 115));
  const visibleBars = bars.slice(startIdx);
  if (visibleBars.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '15px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No OHLCV bars cached for this timeframe — click Scan Fusion Setups.', W / 2, H / 2);
    ctx.textAlign = 'left';
    return;
  }

  // Price bounds including Entry/SL/T1/M1/IDM/CHoCH/BOS/Zones close to price
  let minP = Math.min(...visibleBars.map((b) => b.low));
  let maxP = Math.max(...visibleBars.map((b) => b.high));
  const candidates = [
    entryVal,
    setup.stopLoss,
    setup.target1_2R,
    setup.target2_3R,
    setup.m1High,
    setup.m1Low,
    setup.idmLevel,
    setup.chochLevel,
    setup.bosLevel,
    setup.fvgLow,
    setup.fvgHigh,
    setup.ifvgLow,
    setup.ifvgHigh,
    setup.obZone?.low ?? null,
    setup.obZone?.high ?? null,
    setup.advanceObZone?.low ?? null,
    setup.advanceObZone?.high ?? null,
    setup.bobZone?.low ?? null,
    setup.bobZone?.high ?? null,
  ];
  for (const val of candidates) {
    if (val !== null && Number.isFinite(val)) {
      if (val >= minP * 0.85 && val <= maxP * 1.15) {
        minP = Math.min(minP, val);
        maxP = Math.max(maxP, val);
      }
    }
  }
  const span = Math.max(setup.tickSize * 4, maxP - minP);
  minP -= span * 0.06;
  maxP += span * 0.06;
  const toY = (price: number) => padT + ((maxP - price) / (maxP - minP)) * plotH;

  // Horizontal grid lines
  ctx.strokeStyle = '#162238';
  ctx.lineWidth = 1;
  ctx.font = '11px monospace';
  ctx.fillStyle = '#64748b';
  for (let i = 0; i <= 5; i++) {
    const p = minP + ((maxP - minP) * i) / 5;
    const y = toY(p);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.fillText(fmtPrice(p, setup.tickSize, setup.symbol, setup.exchange), padL + plotW + 8, y + 4);
  }

  // Helper to draw non-null institutional zones simultaneously (OB, Advance OB, FVG, IFVG, BOB)
  const drawZoneBox = (
    low: number | null | undefined,
    high: number | null | undefined,
    label: string,
    fillColor: string,
    strokeColor: string,
    textColor: string,
    dashed = false,
    xOffset = 0,
    labelAlignRight = false
  ) => {
    if (low == null || high == null || !Number.isFinite(low) || !Number.isFinite(high) || high <= low) return;
    if (high < minP || low > maxP) return;
    const yTop = Math.max(padT, toY(high));
    const yBot = Math.min(padT + plotH, toY(low));
    const boxX = padL + xOffset;
    const boxW = Math.max(40, plotW - xOffset);
    const boxH = Math.max(4, yBot - yTop);
    ctx.save();
    ctx.fillStyle = fillColor;
    ctx.fillRect(boxX, yTop, boxW, boxH);
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.2;
    if (dashed) ctx.setLineDash([5, 3]);
    ctx.strokeRect(boxX, yTop, boxW, boxH);
    ctx.restore();

    ctx.fillStyle = textColor;
    ctx.font = 'bold 10px monospace';
    const tx = labelAlignRight ? boxX + boxW - 8 : boxX + 6;
    ctx.textAlign = labelAlignRight ? 'right' : 'left';
    ctx.fillText(label, tx, Math.max(padT + 12, yTop + 11));
    ctx.textAlign = 'left';
  };

  const isBear = setup.direction === 'BEARISH';
  // Order Block (OB)
  drawZoneBox(
    setup.obZone?.low,
    setup.obZone?.high,
    `OB (${fmtPrice(setup.obZone?.low ?? null, setup.tickSize, setup.symbol, setup.exchange)}–${fmtPrice(setup.obZone?.high ?? null, setup.tickSize, setup.symbol, setup.exchange)})`,
    isBear ? 'rgba(244, 63, 94, 0.11)' : 'rgba(16, 185, 129, 0.11)',
    isBear ? 'rgba(244, 63, 94, 0.45)' : 'rgba(16, 185, 129, 0.45)',
    isBear ? '#fda4af' : '#6ee7b7',
    false,
    0,
    false
  );

  // Advance OB (Body-Refined Core inside OB)
  drawZoneBox(
    setup.advanceObZone?.low,
    setup.advanceObZone?.high,
    'ADV OB',
    'rgba(34, 211, 238, 0.14)',
    'rgba(34, 211, 238, 0.72)',
    '#67e8f9',
    true,
    Math.floor(plotW * 0.25),
    true
  );

  // Fair Value Gap (FVG)
  drawZoneBox(
    setup.fvgLow,
    setup.fvgHigh,
    'FVG',
    'rgba(245, 158, 11, 0.12)',
    'rgba(245, 158, 11, 0.55)',
    '#fcd34d',
    false,
    Math.floor(plotW * 0.12),
    true
  );

  // Inverted FVG (IFVG)
  drawZoneBox(
    setup.ifvgLow,
    setup.ifvgHigh,
    'IFVG',
    'rgba(168, 85, 247, 0.12)',
    'rgba(168, 85, 247, 0.55)',
    '#d8b4fe',
    true,
    Math.floor(plotW * 0.18),
    false
  );

  // Breaker Block (BOB)
  drawZoneBox(
    setup.bobZone?.low,
    setup.bobZone?.high,
    'BOB',
    'rgba(56, 189, 248, 0.10)',
    'rgba(56, 189, 248, 0.50)',
    '#7dd3fc',
    true,
    Math.floor(plotW * 0.08),
    false
  );

  // Candlesticks
  const stepX = plotW / visibleBars.length;
  const candleW = Math.max(3, Math.min(13, stepX * 0.64));
  visibleBars.forEach((b, idx) => {
    const x = padL + idx * stepX + stepX / 2;
    const isUp = b.close >= b.open;
    const color = isUp ? '#10b981' : '#f43f5e';
    const yHigh = toY(b.high);
    const yLow = toY(b.low);
    const yOpen = toY(b.open);
    const yClose = toY(b.close);

    ctx.strokeStyle = color;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, yHigh);
    ctx.lineTo(x, yLow);
    ctx.stroke();

    const bodyTop = Math.min(yOpen, yClose);
    const bodyH = Math.max(2, Math.abs(yClose - yOpen));
    ctx.fillStyle = color;
    ctx.fillRect(x - candleW / 2, bodyTop, candleW, bodyH);
  });

  // Helper to draw labelled horizontal trade & structure lines
  const usedLabelYs: number[] = [];
  const drawLevelLine = (
    price: number | null,
    label: string,
    color: string,
    dashed = false,
    lineWidth = 1.4
  ) => {
    if (price === null || !Number.isFinite(price)) return;
    if (price < minP || price > maxP) return;
    const y = toY(price);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = lineWidth;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.restore();

    // Prevent right-side price pill overlaps
    let tagY = y;
    for (const prevY of usedLabelYs) {
      if (Math.abs(tagY - prevY) < 20) {
        tagY = prevY + 20;
      }
    }
    tagY = Math.min(padT + plotH - 10, Math.max(padT + 10, tagY));
    usedLabelYs.push(tagY);

    ctx.fillStyle = color;
    ctx.fillRect(padL + plotW + 4, tagY - 9, padR - 8, 18);
    ctx.fillStyle = '#090d16';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(`${label} ${roundToTick(price, setup.tickSize)}`, padL + plotW + 8, tagY + 4);
  };

  drawLevelLine(setup.m1High, 'M1H', '#64748b', true, 1.1);
  drawLevelLine(setup.m1Low, 'M1L', '#64748b', true, 1.1);
  drawLevelLine(setup.idmLevel, setup.idmSwept ? 'IDM✓' : 'IDM', '#f59e0b', true, 1.4);
  drawLevelLine(setup.chochLevel, 'CHoCH', '#2dd4bf', true, 1.3);
  drawLevelLine(setup.bosLevel, 'BOS', '#38bdf8', true, 1.3);
  drawLevelLine(entryVal, 'ENT', '#0ea5e9', false, 1.8);
  drawLevelLine(setup.stopLoss, 'SL', '#fb7185', false, 1.8);
  drawLevelLine(setup.target1_2R, '2R', '#34d399', true, 1.4);
  drawLevelLine(setup.target2_3R, '3R', '#10b981', false, 1.8);

  // Structural Event Bar Markers (Sweep, IDM, IDM✓, CHoCH, BOS, Retest✓)
  const drawBarEventMarker = (
    barTime: string | null | undefined,
    label: string,
    color: string,
    placeBelow: boolean
  ) => {
    if (!barTime) return;
    const idx = visibleBars.findIndex((b) => b.time === barTime);
    if (idx < 0) return;
    const b = visibleBars[idx];
    const x = padL + idx * stepX + stepX / 2;
    const yBase = placeBelow ? Math.min(padT + plotH - 14, toY(b.low) + 14) : Math.max(padT + 14, toY(b.high) - 14);

    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(x, yBase, 4, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = 'bold 9px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, placeBelow ? yBase + 12 : yBase - 8);
    ctx.restore();
  };

  drawBarEventMarker(setup.sweepTime, 'SWEEP', '#f43f5e', setup.direction !== 'BEARISH');
  drawBarEventMarker(setup.idmTime, 'IDM', '#fbbf24', setup.direction !== 'BEARISH');
  if (setup.idmSwept) {
    drawBarEventMarker(setup.idmSweepTime, 'IDM✓', '#f59e0b', setup.direction !== 'BEARISH');
  }
  drawBarEventMarker(setup.chochTime, 'CHoCH', '#2dd4bf', setup.direction === 'BEARISH');
  drawBarEventMarker(setup.bosTime, 'BOS', '#38bdf8', setup.direction === 'BEARISH');
  if (setup.retestConfirmed) {
    drawBarEventMarker(setup.confirmCandleTime, 'RETEST✓', '#34d399', setup.direction !== 'BEARISH');
  }

  // Time axis labels (start, middle, end)
  ctx.fillStyle = '#64748b';
  ctx.font = '11px monospace';
  const idxs = [0, Math.floor(visibleBars.length / 2), visibleBars.length - 1];
  idxs.forEach((i) => {
    const b = visibleBars[i];
    if (!b) return;
    const x = padL + i * stepX;
    const label = b.time.slice(0, 16).replace('T', ' ');
    ctx.fillText(label, Math.min(padL + plotW - 110, x), padT + plotH + 18);
  });
}

export function renderSetupChartDataUrl(
  setup: FusionScannerResult,
  bars: ScannerBar[]
): string {
  const canvas = document.createElement('canvas');
  drawSetupChartToCanvas(canvas, setup, bars);
  return canvas.toDataURL('image/png');
}

export async function renderSetupChartBlob(
  setup: FusionScannerResult,
  bars: ScannerBar[]
): Promise<Blob | null> {
  const canvas = document.createElement('canvas');
  drawSetupChartToCanvas(canvas, setup, bars);
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}
