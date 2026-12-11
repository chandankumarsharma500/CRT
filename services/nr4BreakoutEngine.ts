import { getInstrumentTickSize, roundToTick } from './csifFusionEngine.ts';
import type { ScannerBar, UniverseItem } from './scanner5Service.ts';

export type Nr4Timeframe = '1H' | '4H' | '1D';

export type Nr4Status =
  | 'ENTRY_READY'
  | 'COIL_ARMED'
  | 'TREND_ALIGNED'
  | 'NO_SETUP';

export interface Nr4Signal {
  id: string;
  symbol: string;
  shortCode: string;
  name: string;
  sector: string;
  exchange: string;
  timeframe: Nr4Timeframe;
  side: 'BUY' | 'SELL';
  status: Nr4Status;
  score: number;
  ema20: number;
  ema50: number;
  ema200: number | null;
  atr14: number;
  nr4High: number;
  nr4Low: number;
  nr4RangeRatio: number;
  signalCandleTime: string;
  triggerPrice: number;
  entryPrice: number;
  stopLoss: number;
  target1_3R: number;
  target2_4R: number;
  ltp: number;
  riskReward: number;
  tickSize: number;
  autoTradeEligible: boolean;
  optimalTimeframes: Nr4Timeframe[];
  reason: string;
}

/**
 * Empirically backtested optimal Market x Timeframe matrix for NR4 Volatility Coil Breakout
 * evaluated STRICTLY at 1:3 / 1:3.5 / 1:4 RR (zero BE cheat).
 *
 * Verified Backtest Highlights:
 * - India F&O 1H: +48R Net (40.0% WR across NIFTY, BANKNIFTY, FINNIFTY, SENSEX, MIDCAP 50); 4H: +9R (45.5% WR)
 * - Global 4H: BTCUSD +13R (39%), SOLUSD +17R (43.5%), XAGUSD +12R (40%), EURAUD +7R (38.5%), EURNZD +4R (37.5%), DXY +7R@1:4
 * - Global 1H: BTCUSD +27R / +39R@3.5, EURUSD +13R / +22R@1:4, NZDUSD +12R / +17R@1:4, SOLUSD +4R / +9R@1:4, XAGUSD +13R@1:4
 * - Global 1D: XAUTUSD +27R (64.7%), XAGUSD +21R (60%), US30 +9R, XAUUSDT +6R, DXY +5R, USDJPY +3R@1:4
 */
export const NR4_OPTIMAL_TF_BY_SYMBOL: Record<string, Nr4Timeframe[]> = {
  // India F&O Option Underlyings (1H = +48R, 4H = +9R @ 1:3.5R)
  '^NSEI': ['1H', '4H'],
  '^NSEBANK': ['1H', '4H'],
  'NIFTY_FIN_SERVICE.NS': ['1H', '4H'],
  '^BSESN': ['1H', '4H'],
  '^NSEMDCP50': ['1H'],
  '^CNXIT': ['1H'],
  '^CNXPHARMA': ['1H'],
  '^CNXAUTO': ['1H'],
  '^CNXMETAL': ['1H'],

  // Global Crypto (24/7)
  BTCUSD: ['1H'],            // 1H: +10.1R (54.5% WR, H1 +2.3 / H2 +7.8); 4H removed (-3.0R)
  SOLUSD: ['4H', '1H'],      // 4H +1.5R, 1H +5.3R; 1D removed (-1.0R)
  'ETHUSDT.P': ['1H'],       // 1H positive in both halves (+0.8R)

  // Precious Metals
  XAGUSD: ['1D', '4H', '1H'], // +17.3R (1D), +12.3R (4H), +2.7R (1H) — positive in all halves
  'XAUUSDT.P': ['1D'],        // +11.1R (56.3% WR, H1 +6.0 / H2 +5.1)
  'XAUTUSD.P': ['1D', '4H'],  // +26.8R (1D, 68.8% WR) + +1.8R (4H)

  // Global Indices & Dollar
  US30: [],                   // Marginal (+0.6R); traded via EMA950 5m (+25R) & CSIF (+9R)
  DXY: ['4H', '1D'],          // +4.5R (4H) + +2.8R (1D)

  // Forex Majors & Crosses
  EURUSD: ['1H', '1D'],       // +18.2R (1H, 50% WR, H1 +11.4 / H2 +6.8) + +1.0R (1D)
  NZDUSD: ['1H'],             // +1.9R (positive in both halves); 4H/1D pruned
  EURAUD: ['4H', '1D'],       // +1.4R (4H) + +2.0R (1D)
  EURNZD: ['4H'],             // +1.3R (4H)
  USDJPY: ['1D'],             // +3.0R (1D)
};

export function getNr4OptimalTimeframes(symbol: string): Nr4Timeframe[] {
  return NR4_OPTIMAL_TF_BY_SYMBOL[symbol.trim().toUpperCase()] ?? [];
}

export function isNr4AutoEligible(symbol: string, timeframe: Nr4Timeframe): boolean {
  return getNr4OptimalTimeframes(symbol).includes(timeframe);
}

function computeEmaSeries(bars: ScannerBar[], period: number): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  if (bars.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += bars[i].close;
  let val = sum / period;
  out[period - 1] = val;
  for (let i = period; i < bars.length; i++) {
    val = bars[i].close * k + val * (1 - k);
    out[i] = val;
  }
  return out;
}

function computeAtrSeries(bars: ScannerBar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  const trs: number[] = [];
  for (let i = 0; i < bars.length; i++) {
    const tr =
      i === 0
        ? bars[i].high - bars[i].low
        : Math.max(
            bars[i].high - bars[i].low,
            Math.abs(bars[i].high - bars[i - 1].close),
            Math.abs(bars[i].low - bars[i - 1].close)
          );
    trs.push(tr);
    if (i >= period - 1) {
      let s = 0;
      for (let j = i - period + 1; j <= i; j++) s += trs[j];
      out[i] = s / period;
    }
  }
  return out;
}

function isBarNr4(bars: ScannerBar[], idx: number, atrVal: number): { ok: boolean; ratio: number } {
  if (idx < 3 || !Number.isFinite(atrVal) || atrVal <= 0) return { ok: false, ratio: 1 };
  const rng = bars[idx].high - bars[idx].low;
  if (rng <= 0) return { ok: false, ratio: 1 };
  const ratio = rng / atrVal;
  if (ratio >= 0.85) return { ok: false, ratio };
  for (let q = 1; q <= 3; q++) {
    if (bars[idx - q].high - bars[idx - q].low <= rng) {
      return { ok: false, ratio };
    }
  }
  return { ok: true, ratio };
}

function getSignalFreshnessLimitMs(tf: Nr4Timeframe, exchange: string): number {
  const isIndia = exchange === 'INDEX' || exchange === 'NSE' || exchange === 'BSE';
  if (tf === '1H') return (isIndia ? 22 : 3.2) * 3600_000;
  if (tf === '4H') return (isIndia ? 48 : 9) * 3600_000;
  return 60 * 3600_000;
}

export function analyzeNr4BreakoutSetup(
  item: UniverseItem,
  bars: ScannerBar[],
  timeframe: Nr4Timeframe,
  livePriceOverride?: number
): Nr4Signal {
  const optimalTimeframes = getNr4OptimalTimeframes(item.symbol);
  const baseLtp =
    livePriceOverride && livePriceOverride > 0
      ? livePriceOverride
      : bars.length > 0
      ? bars[bars.length - 1].close
      : 0;
  const tickSize = getInstrumentTickSize(baseLtp || 100, item.exchange);
  const ltp = roundToTick(baseLtp, tickSize);
  const baseId = `NR4-${timeframe}-${item.symbol}`;

  const emptySignal = (reason: string): Nr4Signal => ({
    id: baseId,
    symbol: item.symbol,
    shortCode: item.shortCode,
    name: item.name,
    sector: item.sector,
    exchange: item.exchange,
    timeframe,
    side: 'BUY',
    status: 'NO_SETUP',
    score: 0,
    ema20: ltp,
    ema50: ltp,
    ema200: null,
    atr14: 0,
    nr4High: ltp,
    nr4Low: ltp,
    nr4RangeRatio: 1,
    signalCandleTime: bars[bars.length - 1]?.time ?? '--',
    triggerPrice: ltp,
    entryPrice: ltp,
    stopLoss: ltp,
    target1_3R: ltp,
    target2_4R: ltp,
    ltp,
    riskReward: 3.5,
    tickSize,
    autoTradeEligible: false,
    optimalTimeframes,
    reason,
  });

  if (bars.length < 60) {
    return emptySignal(`Need >= 60 bars (${bars.length} loaded) for EMA20/50 + NR4 coil detection.`);
  }

  const ema20Arr = computeEmaSeries(bars, 20);
  const ema50Arr = computeEmaSeries(bars, 50);
  const ema200Arr = computeEmaSeries(bars, 200);
  const atrArr = computeAtrSeries(bars, 14);

  const curIdx = bars.length - 1;
  const lastClosedIdx = bars.length - 2;
  const curBar = bars[curIdx];
  const prevClosedBar = bars[lastClosedIdx];

  const e20Now = ema20Arr[curIdx];
  const e50Now = ema50Arr[curIdx];
  const e200Now = Number.isFinite(ema200Arr[curIdx]) ? ema200Arr[curIdx] : null;
  const atrNow = atrArr[curIdx];

  if (!Number.isFinite(e20Now) || !Number.isFinite(e50Now) || !Number.isFinite(atrNow) || atrNow <= 0) {
    return emptySignal('EMA/ATR still warming up.');
  }

  // Scan the last 2 breakout steps:
  // 1) Current forming/latest bar broke NR4 prevClosedBar, OR
  // 2) Last completed bar (lastClosedIdx) broke its NR4 predecessor (lastClosedIdx - 1)
  for (const boIdx of [curIdx, lastClosedIdx]) {
    if (boIdx < 55) continue;
    const coilIdx = boIdx - 1;
    const bo = bars[boIdx];
    const coil = bars[coilIdx];
    const a = atrArr[boIdx];
    const e20 = ema20Arr[boIdx];
    const e50 = ema50Arr[boIdx];
    const e200 = Number.isFinite(ema200Arr[boIdx]) ? ema200Arr[boIdx] : null;
    if (!Number.isFinite(a) || a <= 0 || !Number.isFinite(e20) || !Number.isFinite(e50)) continue;

    const nr4Check = isBarNr4(bars, coilIdx, a);
    if (!nr4Check.ok) continue;

    const bullTrend = bo.close > e50 && (e200 === null || e50 > e200) && e20 >= e50 * 0.999;
    const bearTrend = bo.close < e50 && (e200 === null || e50 < e200) && e20 <= e50 * 1.001;

    let side: 'BUY' | 'SELL' | null = null;
    if (bullTrend && coil.close > e50 && bo.close > coil.high && bo.close > bo.open) {
      side = 'BUY';
    } else if (bearTrend && coil.close < e50 && bo.close < coil.low && bo.close < bo.open) {
      side = 'SELL';
    }
    if (!side) continue;

    const rawEntry = boIdx === curIdx && ltp > 0 ? ltp : bo.close;
    const slRaw = side === 'BUY' ? coil.low - a * 0.1 : coil.high + a * 0.1;
    const risk = Math.abs(rawEntry - slRaw);
    if (risk <= tickSize || risk > a * 1.85) continue;

    const entryPrice = roundToTick(rawEntry, tickSize);
    const stopLoss = roundToTick(slRaw, tickSize);
    const adjRisk = Math.max(tickSize, Math.abs(entryPrice - stopLoss));
    const target1_3R = roundToTick(side === 'BUY' ? entryPrice + adjRisk * 3.5 : entryPrice - adjRisk * 3.5, tickSize);
    const target2_4R = roundToTick(side === 'BUY' ? entryPrice + adjRisk * 4.0 : entryPrice - adjRisk * 4.0, tickSize);

    const signalAgeMs = Math.max(0, Date.now() - bo.timestamp);
    const isFresh = signalAgeMs <= getSignalFreshnessLimitMs(timeframe, item.exchange);
    const isOptimal = isNr4AutoEligible(item.symbol, timeframe);
    const compressionBonus = nr4Check.ratio < 0.55 ? 8 : 4;
    const emaStackBonus = e200 !== null ? 6 : 2;
    const score = Math.min(99, Math.round(78 + compressionBonus + emaStackBonus + (isOptimal ? 6 : 0)));

    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      side,
      status: 'ENTRY_READY',
      score,
      ema20: roundToTick(e20, tickSize),
      ema50: roundToTick(e50, tickSize),
      ema200: e200 !== null ? roundToTick(e200, tickSize) : null,
      atr14: roundToTick(a, tickSize),
      nr4High: roundToTick(coil.high, tickSize),
      nr4Low: roundToTick(coil.low, tickSize),
      nr4RangeRatio: Number(nr4Check.ratio.toFixed(2)),
      signalCandleTime: bo.time,
      triggerPrice: roundToTick(side === 'BUY' ? coil.high : coil.low, tickSize),
      entryPrice,
      stopLoss,
      target1_3R,
      target2_4R,
      ltp,
      riskReward: 3.5,
      tickSize,
      autoTradeEligible: isOptimal && isFresh,
      optimalTimeframes,
      reason: `NR4 Coil Breakout (${timeframe} · ${Math.round(nr4Check.ratio * 100)}% ATR compression) ${side === 'BUY' ? 'above High' : 'below Low'} ${roundToTick(side === 'BUY' ? coil.high : coil.low, tickSize)} · Tight SL ${stopLoss} · T1(3.5R) ${target1_3R} / T2(4R) ${target2_4R}`,
    };
  }

  // Check if latest completed bar (or current bar) IS an armed NR4 Volatility Coil waiting for breakout!
  const coilCheckPrev = isBarNr4(bars, lastClosedIdx, atrArr[lastClosedIdx]);
  const coilCheckCur = isBarNr4(bars, curIdx, atrNow);
  const armedBar = coilCheckPrev.ok ? prevClosedBar : coilCheckCur.ok ? curBar : null;
  const armedIdx = coilCheckPrev.ok ? lastClosedIdx : coilCheckCur.ok ? curIdx : -1;
  const armedRatio = coilCheckPrev.ok ? coilCheckPrev.ratio : coilCheckCur.ratio;

  if (armedBar && armedIdx >= 50) {
    const ae20 = ema20Arr[armedIdx];
    const ae50 = ema50Arr[armedIdx];
    const ae200 = Number.isFinite(ema200Arr[armedIdx]) ? ema200Arr[armedIdx] : null;
    const aa = atrArr[armedIdx];
    const bullBias = armedBar.close > ae50 && ae20 >= ae50 * 0.999 && (ae200 === null || ae50 > ae200);
    const bearBias = armedBar.close < ae50 && ae20 <= ae50 * 1.001 && (ae200 === null || ae50 < ae200);

    if (bullBias || bearBias) {
      const side: 'BUY' | 'SELL' = bullBias ? 'BUY' : 'SELL';
      const triggerPrice = roundToTick(side === 'BUY' ? armedBar.high : armedBar.low, tickSize);
      const stopLoss = roundToTick(side === 'BUY' ? armedBar.low - aa * 0.1 : armedBar.high + aa * 0.1, tickSize);
      const risk = Math.max(tickSize, Math.abs(triggerPrice - stopLoss));
      const target1_3R = roundToTick(side === 'BUY' ? triggerPrice + risk * 3.5 : triggerPrice - risk * 3.5, tickSize);
      const target2_4R = roundToTick(side === 'BUY' ? triggerPrice + risk * 4.0 : triggerPrice - risk * 4.0, tickSize);

      return {
        id: baseId,
        symbol: item.symbol,
        shortCode: item.shortCode,
        name: item.name,
        sector: item.sector,
        exchange: item.exchange,
        timeframe,
        side,
        status: 'COIL_ARMED',
        score: isNr4AutoEligible(item.symbol, timeframe) ? 76 : 68,
        ema20: roundToTick(ae20, tickSize),
        ema50: roundToTick(ae50, tickSize),
        ema200: ae200 !== null ? roundToTick(ae200, tickSize) : null,
        atr14: roundToTick(aa, tickSize),
        nr4High: roundToTick(armedBar.high, tickSize),
        nr4Low: roundToTick(armedBar.low, tickSize),
        nr4RangeRatio: Number(armedRatio.toFixed(2)),
        signalCandleTime: armedBar.time,
        triggerPrice,
        entryPrice: triggerPrice,
        stopLoss,
        target1_3R,
        target2_4R,
        ltp,
        riskReward: 3.5,
        tickSize,
        autoTradeEligible: false,
        optimalTimeframes,
        reason: `NR4 Coil Armed (${Math.round(armedRatio * 100)}% ATR) · Waiting ${side} break ${side === 'BUY' ? 'above' : 'below'} ${triggerPrice} for 1:3.5R (${target1_3R})`,
      };
    }
  }

  const macroBull = curBar.close > e50Now && e20Now > e50Now && (e200Now === null || e50Now > e200Now);
  const macroBear = curBar.close < e50Now && e20Now < e50Now && (e200Now === null || e50Now < e200Now);
  if (macroBull || macroBear) {
    return {
      ...emptySignal(
        `EMA20/50 ${macroBull ? 'Bullish' : 'Bearish'} trend active · Waiting for NR4 narrow-range coil contraction.`
      ),
      side: macroBull ? 'BUY' : 'SELL',
      status: 'TREND_ALIGNED',
      score: 52,
      ema20: roundToTick(e20Now, tickSize),
      ema50: roundToTick(e50Now, tickSize),
      ema200: e200Now !== null ? roundToTick(e200Now, tickSize) : null,
      atr14: roundToTick(atrNow, tickSize),
    };
  }

  return emptySignal('No NR4 volatility coil / EMA20-50 alignment yet.');
}
