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
    setup.optionChainConfluence
      ? `NSE PCR: ${setup.optionChainConfluence.pcr} (${setup.optionChainConfluence.oiBias})`
      : '',
  ].filter(Boolean);
  ctx.fillStyle = '#94a3b8';
  ctx.font = '13px monospace';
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
  const padR = 132;
  const padT = 86;
  const padB = 74;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const visibleBars = bars.slice(-55);
  if (visibleBars.length === 0) {
    ctx.fillStyle = '#64748b';
    ctx.font = '15px Inter, system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('No OHLCV bars cached for this timeframe — click Scan Fusion Setups.', W / 2, H / 2);
    ctx.textAlign = 'left';
    return;
  }

  // Price bounds including Entry/SL/T1/M1/M2 levels close to price
  let minP = Math.min(...visibleBars.map((b) => b.low));
  let maxP = Math.max(...visibleBars.map((b) => b.high));
  const candidates = [
    entryVal,
    setup.stopLoss,
    setup.target1_2R,
    setup.target2_3R,
    setup.m1High,
    setup.m1Low,
    setup.fvgLow,
    setup.fvgHigh,
    setup.obZone?.low ?? null,
    setup.obZone?.high ?? null,
  ];
  for (const val of candidates) {
    if (val !== null && Number.isFinite(val)) {
      // Include level if reasonably within 35% of candle range so candles stay readable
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

  // Shaded Active Zone Box (OB / FVG / BOB / IFVG)
  const zoneLow =
    setup.entryModelMatched === 'OB'
      ? setup.obZone?.low ?? null
      : setup.entryModelMatched === 'BOB'
      ? setup.bobZone?.low ?? null
      : setup.entryModelMatched === 'IFVG'
      ? setup.ifvgLow
      : setup.fvgLow ?? setup.obZone?.low ?? null;
  const zoneHigh =
    setup.entryModelMatched === 'OB'
      ? setup.obZone?.high ?? null
      : setup.entryModelMatched === 'BOB'
      ? setup.bobZone?.high ?? null
      : setup.entryModelMatched === 'IFVG'
      ? setup.ifvgHigh
      : setup.fvgHigh ?? setup.obZone?.high ?? null;

  if (zoneLow !== null && zoneHigh !== null && zoneHigh > zoneLow) {
    const yTop = Math.max(padT, toY(zoneHigh));
    const yBot = Math.min(padT + plotH, toY(zoneLow));
    ctx.fillStyle = setup.direction === 'BEARISH' ? 'rgba(244, 63, 94, 0.14)' : 'rgba(16, 185, 129, 0.14)';
    ctx.fillRect(padL, yTop, plotW, Math.max(4, yBot - yTop));
    ctx.strokeStyle = setup.direction === 'BEARISH' ? 'rgba(244, 63, 94, 0.5)' : 'rgba(16, 185, 129, 0.5)';
    ctx.strokeRect(padL, yTop, plotW, Math.max(4, yBot - yTop));
    ctx.fillStyle = setup.direction === 'BEARISH' ? '#fda4af' : '#6ee7b7';
    ctx.font = 'bold 11px monospace';
    ctx.fillText(
      `${setup.entryModelMatched !== 'NONE' ? setup.entryModelMatched : 'ZONE'} AREA`,
      padL + 8,
      Math.max(padT + 14, yTop - 5)
    );
  }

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

  // Helper to draw labelled horizontal trade level lines
  const drawLevelLine = (
    price: number | null,
    label: string,
    color: string,
    dashed = false
  ) => {
    if (price === null || !Number.isFinite(price)) return;
    if (price < minP || price > maxP) return;
    const y = toY(price);
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = dashed ? 1.2 : 1.8;
    if (dashed) ctx.setLineDash([6, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, y);
    ctx.lineTo(padL + plotW, y);
    ctx.stroke();
    ctx.restore();

    // Right price pill tag
    ctx.fillStyle = color;
    ctx.fillRect(padL + plotW + 4, y - 10, padR - 10, 20);
    ctx.fillStyle = '#090d16';
    ctx.font = 'bold 10px monospace';
    ctx.fillText(`${label} ${roundToTick(price, setup.tickSize)}`, padL + plotW + 8, y + 4);
  };

  drawLevelLine(setup.m1High, 'M1H', '#64748b', true);
  drawLevelLine(setup.m1Low, 'M1L', '#64748b', true);
  drawLevelLine(entryVal, 'ENT', '#38bdf8', false);
  drawLevelLine(setup.stopLoss, 'SL', '#fb7185', false);
  drawLevelLine(setup.target1_2R, '2R', '#34d399', true);
  drawLevelLine(setup.target2_3R, '3R', '#10b981', false);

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
