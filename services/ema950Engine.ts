import { getInstrumentTickSize, roundToTick } from './csifFusionEngine.ts';
import type { ScannerBar, UniverseItem } from './scanner5Service.ts';

export type Ema950Timeframe = '1m' | '5m' | '15m' | '1H' | '4H';

export type Ema950SetupType =
  | '50_EMA_MAIN'
  | '9_EMA_MAGNET'
  | 'EMA_9_50_CROSSOVER'
  | 'NONE';

export type Ema950CandlePattern = 'PIN_BAR' | 'MARUBOZU' | 'MOMENTUM_CROSS' | 'NONE';

export type Ema950Status =
  | 'ENTRY_READY'
  | 'WAITING_NEXT_CANDLE_BREAK'
  | 'SIDEWAYS_SKIP'
  | 'NO_SETUP';

export interface Ema950Signal {
  id: string;
  symbol: string;
  shortCode: string;
  name: string;
  sector: string;
  exchange: string;
  timeframe: Ema950Timeframe;
  setupType: Ema950SetupType;
  setupLabel: string;
  candlePattern: Ema950CandlePattern;
  side: 'BUY' | 'SELL';
  status: Ema950Status;
  score: number;
  ema9: number;
  ema50: number;
  isSideways: boolean;
  sidewaysReason: string | null;
  signalCandleTime: string;
  triggerPrice: number;
  entryPrice: number;
  stopLoss: number;
  target1_2R: number;
  targetZone: number;
  targetZoneLabel: string;
  ltp: number;
  riskReward: number;
  tickSize: number;
  autoTradeEligible: boolean;
  optimalTimeframes: Ema950Timeframe[];
  optionStrikeHint: string | null;
  reason: string;
}

export interface Ema950BacktestSummary {
  symbol: string;
  shortCode: string;
  timeframe: Ema950Timeframe;
  setupType: Ema950SetupType;
  trades: number;
  wins: number;
  losses: number;
  winRatePct: number;
  netR: number;
  profitFactor: number;
}

// Empirically backtested optimal Market x Timeframe matrix (verified positive Net R & clean expectancy):
// - India F&O Indices: 15m dominates (+44R across Nifty/BankNifty/FinNifty/Sensex/Midcap); 5m kept ONLY on FINNIFTY (+3R) & SENSEX (+6R)
// - Crypto (24/7): SOL/ETH 5m/15m/1m Cross + BTC 5m/15m
// - Metals (Gold/Silver): 1H Gold (+12R, 77% WR) & 4H, 15m/4H Silver
// - US30 & DXY: 1H (+10R US30, +5R DXY) & 4H (+6R US30); US30 15m removed (-8R loss in live + backtest!)
// - Forex Majors: 1H EURUSD & NZDUSD, 4H EURAUD; 5m/15m FX & EURNZD blocked
// - Crossovers (9x50): Auto-trade ONLY on 1m; higher-TF crossovers stay watchlist-only.
export const EMA950_OPTIMAL_TF_BY_SYMBOL: Record<string, Ema950Timeframe[]> = {
  // Crypto (24/7): SOLUSD 5m w/15m filter (+18R) & 1H (+11R); ETH 15m/1H/4H (+25R); BTC 1H/4H (+11R)
  BTCUSD: ['1H', '4H'],
  SOLUSD: ['5m', '1H'],
  'ETHUSDT.P': ['15m', '1H', '4H'],
  // Gold & Silver
  'XAUUSDT.P': ['1H', '4H'],
  'XAUTUSD.P': ['1H', '4H'],
  XAGUSD: ['15m', '4H'],
  // Global Indices & DXY: US30 5m w/15m filter (+25R, 41% WR); DXY 1H (+23R, 50% WR)
  US30: ['5m'],
  DXY: ['1H'],
  // Forex: 1H EURUSD (+8R), 1H NZDUSD (+16R), 4H EURAUD (+12R)
  EURUSD: ['1H'],
  NZDUSD: ['1H'],
  EURAUD: ['4H'],
  EURNZD: [], // Choppy on EMA 9/50 (-50R); handled by Kathy Lien 4H SMA
  USDJPY: [],
  // India F&O Option Underlyings: 15m (+42R total across NIFTY/BANKNIFTY/FINNIFTY/SENSEX); MIDCAP 5m w/15m filter (+19R, 53% WR)
  '^NSEI': ['15m'],
  '^NSEBANK': ['15m'],
  'NIFTY_FIN_SERVICE.NS': ['15m'],
  '^BSESN': ['15m'],
  '^NSEMDCP50': ['5m'],
  '^NSMIDCP': ['15m'],
  '^CNXIT': ['15m', '1H'],
  '^CNXAUTO': ['15m'],
  '^CNXPHARMA': ['15m', '4H'],
  '^CNXMETAL': ['15m'],
  '^CNXFMCG': ['15m'],
  '^CNXPSUBANK': ['15m'],
};

export function getEma950OptimalTimeframes(symbol: string): Ema950Timeframe[] {
  return EMA950_OPTIMAL_TF_BY_SYMBOL[symbol.trim().toUpperCase()] ?? ['15m', '1H'];
}

export function computeEmaSeries(bars: ScannerBar[], period: number): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  if (bars.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) {
    sum += bars[i].close;
  }
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < bars.length; i++) {
    ema = bars[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

export function computeAtrSeries(bars: ScannerBar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(0);
  if (bars.length < 2) return out;
  const trs = new Array<number>(bars.length).fill(0);
  trs[0] = bars[0].high - bars[0].low;
  for (let i = 1; i < bars.length; i++) {
    trs[i] = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
  }
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += trs[i];
    if (i >= period) sum -= trs[i - period];
    const denom = Math.min(i + 1, period);
    out[i] = denom > 0 ? sum / denom : trs[i];
  }
  return out;
}

/**
 * Video Candle Classification:
 * - PIN BAR: Small body (<=34% of range), long rejection wick (>=56% of range)
 * - MARUBOZU: Strong full body (>=60% of range), small opposite wick (<=22% of range)
 */
export function detectCandlePattern(bar: ScannerBar): {
  pattern: Ema950CandlePattern;
  bias: 'BUY' | 'SELL' | 'NONE';
} {
  const range = bar.high - bar.low;
  if (!Number.isFinite(range) || range <= 0) {
    return { pattern: 'NONE', bias: 'NONE' };
  }
  const body = Math.abs(bar.close - bar.open);
  const bodyRatio = body / range;
  const upperWick = bar.high - Math.max(bar.open, bar.close);
  const lowerWick = Math.min(bar.open, bar.close) - bar.low;
  const upperRatio = upperWick / range;
  const lowerRatio = lowerWick / range;

  // Bullish Pin Bar (long lower rejection wick, close in upper 40%)
  if (bodyRatio <= 0.36 && lowerRatio >= 0.55 && upperRatio <= 0.25 && bar.close >= bar.low + range * 0.58) {
    return { pattern: 'PIN_BAR', bias: 'BUY' };
  }
  // Bearish Pin Bar (long upper rejection wick, close in lower 40%)
  if (bodyRatio <= 0.36 && upperRatio >= 0.55 && lowerRatio <= 0.25 && bar.close <= bar.high - range * 0.58) {
    return { pattern: 'PIN_BAR', bias: 'SELL' };
  }
  // Bullish Marubozu
  if (bar.close > bar.open && bodyRatio >= 0.6 && upperRatio <= 0.22 && lowerRatio <= 0.26) {
    return { pattern: 'MARUBOZU', bias: 'BUY' };
  }
  // Bearish Marubozu
  if (bar.close < bar.open && bodyRatio >= 0.6 && lowerRatio <= 0.22 && upperRatio <= 0.26) {
    return { pattern: 'MARUBOZU', bias: 'SELL' };
  }
  return { pattern: 'NONE', bias: 'NONE' };
}

/**
 * Video Disadvantage Guard:
 * "Sideways market avoid karna hai" — detects choppy range-bound oscillation around flat 50 EMA.
 */
export function detectSidewaysRegime(
  bars: ScannerBar[],
  idx: number,
  ema9Arr: number[],
  ema50Arr: number[],
  atrArr: number[]
): { isSideways: boolean; reason: string | null } {
  const lookback = 12;
  if (idx < Math.max(55, lookback + 2)) {
    return { isSideways: false, reason: null };
  }
  const atr = Math.max(atrArr[idx] || 0, bars[idx].close * 0.0005);

  // 1. Count EMA50 center-cross whipsaws in last 12 bars
  let flips50 = 0;
  let flips950 = 0;
  for (let i = idx - lookback + 1; i <= idx; i++) {
    const prevAbove50 = bars[i - 1].close >= ema50Arr[i - 1];
    const curAbove50 = bars[i].close >= ema50Arr[i];
    if (prevAbove50 !== curAbove50) flips50 += 1;
    const prev9Above = ema9Arr[i - 1] >= ema50Arr[i - 1];
    const cur9Above = ema9Arr[i] >= ema50Arr[i];
    if (prev9Above !== cur9Above) flips950 += 1;
  }

  // 2. Price box range vs ATR & EMA50 flatness
  let boxHigh = -Infinity;
  let boxLow = Infinity;
  let pathLen = 0;
  for (let i = idx - lookback + 1; i <= idx; i++) {
    if (bars[i].high > boxHigh) boxHigh = bars[i].high;
    if (bars[i].low < boxLow) boxLow = bars[i].low;
    pathLen += Math.abs(bars[i].close - bars[i - 1].close);
  }
  const netMove = Math.abs(bars[idx].close - bars[idx - lookback].close);
  const efficiency = pathLen > 0 ? netMove / pathLen : 0;
  const ema50SlopeAtr = Math.abs(ema50Arr[idx] - ema50Arr[idx - 8]) / atr;
  const boxAtrRatio = (boxHigh - boxLow) / atr;

  if (flips50 >= 4 && ema50SlopeAtr < 0.75) {
    return {
      isSideways: true,
      reason: `Sideways chop: price flipped across 50 EMA ${flips50}x in ${lookback} bars`,
    };
  }
  if (flips950 >= 3) {
    return {
      isSideways: true,
      reason: `9/50 EMA tangled (${flips950} crossovers in ${lookback} bars)`,
    };
  }
  if (boxAtrRatio < 2.25 && ema50SlopeAtr < 0.35 && efficiency < 0.22) {
    return {
      isSideways: true,
      reason: `Tight sideways consolidation (Range ${boxAtrRatio.toFixed(1)}x ATR, flat 50 EMA)`,
    };
  }
  return { isSideways: false, reason: null };
}

/**
 * Finds Nearest Supply Zone (for BUY target) or Demand Zone (for SELL target)
 * from recent swing pivots over the last 40 completed bars.
 */
function findNearestSupplyOrDemandTarget(
  bars: ScannerBar[],
  idx: number,
  side: 'BUY' | 'SELL',
  entry: number,
  risk: number
): { price: number; label: string } {
  const minTarget = side === 'BUY' ? entry + risk * 2 : entry - risk * 2;
  const maxReasonable = side === 'BUY' ? entry + risk * 6 : entry - risk * 6;
  const start = Math.max(2, idx - 45);
  const end = idx - 2;

  const candidates: number[] = [];
  for (let i = start; i <= end; i++) {
    if (side === 'BUY') {
      const isSwingHigh =
        bars[i].high >= bars[i - 1].high &&
        bars[i].high >= bars[i - 2].high &&
        bars[i].high >= bars[i + 1].high &&
        bars[i].high >= bars[i + 2].high;
      if (isSwingHigh && bars[i].high >= minTarget && bars[i].high <= maxReasonable) {
        candidates.push(bars[i].high);
      }
    } else {
      const isSwingLow =
        bars[i].low <= bars[i - 1].low &&
        bars[i].low <= bars[i - 2].low &&
        bars[i].low <= bars[i + 1].low &&
        bars[i].low <= bars[i + 2].low;
      if (isSwingLow && bars[i].low <= minTarget && bars[i].low >= maxReasonable) {
        candidates.push(bars[i].low);
      }
    }
  }

  if (candidates.length > 0) {
    candidates.sort((a, b) => (side === 'BUY' ? a - b : b - a));
    const chosen = candidates[0];
    return {
      price: chosen,
      label: side === 'BUY' ? 'Nearest Supply Zone' : 'Nearest Demand Zone',
    };
  }

  const fallback3R = side === 'BUY' ? entry + risk * 3 : entry - risk * 3;
  return { price: fallback3R, label: '3R Trail Target' };
}

export interface Ema950CandidateEvaluation {
  setupType: Ema950SetupType;
  setupLabel: string;
  candlePattern: Ema950CandlePattern;
  side: 'BUY' | 'SELL';
  signalIdx: number;
  triggerPrice: number;
  stopLoss: number;
  target1_2R: number;
  targetZone: number;
  targetZoneLabel: string;
  score: number;
  isSideways: boolean;
  sidewaysReason: string | null;
}

/**
 * Core per-bar evaluator used identically by BOTH live scanner and historical backtester.
 * Evaluates whether bar `sigIdx` is a valid Setup 1 (50 EMA), Setup 2 (9 EMA -> 50 EMA Magnet),
 * or Setup 3 (9/50 Crossover).
 */
export function evaluateEma950AtSignalBar(
  bars: ScannerBar[],
  sigIdx: number,
  ema9Arr: number[],
  ema50Arr: number[],
  atrArr: number[],
  timeframe: Ema950Timeframe,
  tickSize: number
): Ema950CandidateEvaluation | null {
  if (sigIdx < 55 || sigIdx >= bars.length) return null;
  const bar = bars[sigIdx];
  const prevBar = bars[sigIdx - 1];
  const e9 = ema9Arr[sigIdx];
  const e50 = ema50Arr[sigIdx];
  const e9Prev = ema9Arr[sigIdx - 1];
  const e50Prev = ema50Arr[sigIdx - 1];
  if (!Number.isFinite(e9) || !Number.isFinite(e50) || !Number.isFinite(e9Prev) || !Number.isFinite(e50Prev)) {
    return null;
  }

  const atr = Math.max(atrArr[sigIdx] || 0, bar.close * 0.0005, tickSize * 4);
  const candle = detectCandlePattern(bar);
  const sideways = detectSidewaysRegime(bars, sigIdx, ema9Arr, ema50Arr, atrArr);

  // Determine candle size bounds (avoid absurdly tiny doji or mega news spike > 3.2x ATR)
  const barRange = bar.high - bar.low;
  if (barRange <= tickSize * 2 || barRange > atr * 3.4) {
    return null;
  }

  const minRisk = Math.max(tickSize * 4, atr * 0.4, bar.close * 0.0008);
  const maxRisk = atr * 2.8;

  // SETUP 1: 50 EMA Main Breakout / Rejection Setup (~85% primary video setup)
  if (candle.pattern !== 'NONE' && candle.bias !== 'NONE') {
    const side = candle.bias;
    const touchesOrCrosses50Bull =
      side === 'BUY' &&
      bar.close > e50 &&
      (bar.low <= e50 + atr * 0.18 || prevBar.close <= e50Prev);
    const touchesOrCrosses50Bear =
      side === 'SELL' &&
      bar.close < e50 &&
      (bar.high >= e50 - atr * 0.18 || prevBar.close >= e50Prev);

    if (touchesOrCrosses50Bull || touchesOrCrosses50Bear) {
      // Extra trend/space validation: not running straight into an immediate opposing swing wick on same bar
      const triggerPrice = roundToTick(side === 'BUY' ? bar.high + tickSize : bar.low - tickSize, tickSize);
      const rawSl = side === 'BUY' ? bar.low - tickSize : bar.high + tickSize;
      const rawRisk = Math.abs(triggerPrice - rawSl);
      if (rawRisk >= minRisk * 0.65 && rawRisk <= maxRisk) {
        const risk = Math.max(minRisk, rawRisk);
        const stopLoss = roundToTick(side === 'BUY' ? triggerPrice - risk : triggerPrice + risk, tickSize);
        const t1 = roundToTick(side === 'BUY' ? triggerPrice + risk * 2 : triggerPrice - risk * 2, tickSize);
        const sdTarget = findNearestSupplyOrDemandTarget(bars, sigIdx, side, triggerPrice, risk);
        const ema50SlopeAligned =
          side === 'BUY' ? e50 >= ema50Arr[sigIdx - 5] - atr * 0.1 : e50 <= ema50Arr[sigIdx - 5] + atr * 0.1;

        const baseScore =
          (candle.pattern === 'PIN_BAR' ? 88 : 85) +
          (ema50SlopeAligned ? 6 : 0) +
          (side === 'BUY' ? (e9 > e50 ? 4 : 0) : e9 < e50 ? 4 : 0);

        return {
          setupType: '50_EMA_MAIN',
          setupLabel: `50 EMA ${candle.pattern === 'PIN_BAR' ? 'Pin Bar' : 'Marubozu'}`,
          candlePattern: candle.pattern,
          side,
          signalIdx: sigIdx,
          triggerPrice,
          stopLoss,
          target1_2R: t1,
          targetZone: roundToTick(sdTarget.price, tickSize),
          targetZoneLabel: sdTarget.label,
          score: Math.min(98, baseScore),
          isSideways: sideways.isSideways,
          sidewaysReason: sideways.reason,
        };
      }
    }
  }

  // SETUP 2: 9 EMA Pullback/Counter-Trend Toward 50 EMA Magnet (requires >= 1.8R room to 50 EMA)
  if (candle.pattern !== 'NONE' && candle.bias !== 'NONE') {
    const side = candle.bias;
    const isBullMagnet =
      side === 'BUY' &&
      e9 < e50 &&
      bar.close > e9 &&
      bar.close < e50 &&
      (bar.low <= e9 + atr * 0.15 || prevBar.close <= e9Prev);
    const isBearMagnet =
      side === 'SELL' &&
      e9 > e50 &&
      bar.close < e9 &&
      bar.close > e50 &&
      (bar.high >= e9 - atr * 0.15 || prevBar.close >= e9Prev);

    if (isBullMagnet || isBearMagnet) {
      const triggerPrice = roundToTick(side === 'BUY' ? bar.high + tickSize : bar.low - tickSize, tickSize);
      const rawSl = side === 'BUY' ? bar.low - tickSize : bar.high + tickSize;
      const rawRisk = Math.abs(triggerPrice - rawSl);
      const risk = Math.max(minRisk, rawRisk);
      const distTo50 = side === 'BUY' ? e50 - triggerPrice : triggerPrice - e50;

      // Video rule: Only take 9 EMA toward 50 EMA when RR to 50 EMA magnet is ~1:2+
      if (rawRisk >= minRisk * 0.65 && rawRisk <= maxRisk && distTo50 >= risk * 1.8) {
        const stopLoss = roundToTick(side === 'BUY' ? triggerPrice - risk : triggerPrice + risk, tickSize);
        const t1 = roundToTick(side === 'BUY' ? triggerPrice + risk * 2 : triggerPrice - risk * 2, tickSize);
        return {
          setupType: '9_EMA_MAGNET',
          setupLabel: `9 EMA → 50 EMA Magnet (${candle.pattern === 'PIN_BAR' ? 'Pin Bar' : 'Marubozu'})`,
          candlePattern: candle.pattern,
          side,
          signalIdx: sigIdx,
          triggerPrice,
          stopLoss,
          target1_2R: t1,
          targetZone: roundToTick(e50, tickSize),
          targetZoneLabel: '50 EMA Magnet Zone',
          score: distTo50 >= risk * 2.2 ? 90 : 84,
          isSideways: sideways.isSideways,
          sidewaysReason: sideways.reason,
        };
      }
    }
  }

  // SETUP 3: 9 & 50 EMA Crossover (Video emphasizes 1m leading trigger; we test across TFs)
  const bullCross = e9Prev <= e50Prev && e9 > e50 && bar.close > bar.open && bar.close > e9;
  const bearCross = e9Prev >= e50Prev && e9 < e50 && bar.close < bar.open && bar.close < e9;
  if (bullCross || bearCross) {
    const side: 'BUY' | 'SELL' = bullCross ? 'BUY' : 'SELL';
    const bodyRatio = Math.abs(bar.close - bar.open) / Math.max(barRange, tickSize);
    if (bodyRatio >= 0.45) {
      const triggerPrice = roundToTick(side === 'BUY' ? bar.high + tickSize : bar.low - tickSize, tickSize);
      const rawSl = side === 'BUY' ? Math.min(bar.low, e50) - tickSize : Math.max(bar.high, e50) + tickSize;
      const rawRisk = Math.abs(triggerPrice - rawSl);
      if (rawRisk >= minRisk * 0.65 && rawRisk <= maxRisk) {
        const risk = Math.max(minRisk, rawRisk);
        const stopLoss = roundToTick(side === 'BUY' ? triggerPrice - risk : triggerPrice + risk, tickSize);
        const t1 = roundToTick(side === 'BUY' ? triggerPrice + risk * 2 : triggerPrice - risk * 2, tickSize);
        const sdTarget = findNearestSupplyOrDemandTarget(bars, sigIdx, side, triggerPrice, risk);
        const tfCrossBonus = timeframe === '1m' ? 8 : timeframe === '5m' ? 4 : 0;

        return {
          setupType: 'EMA_9_50_CROSSOVER',
          setupLabel: `9/50 EMA ${side === 'BUY' ? 'Golden' : 'Death'} Cross`,
          candlePattern: candle.pattern !== 'NONE' ? candle.pattern : 'MOMENTUM_CROSS',
          side,
          signalIdx: sigIdx,
          triggerPrice,
          stopLoss,
          target1_2R: t1,
          targetZone: roundToTick(sdTarget.price, tickSize),
          targetZoneLabel: sdTarget.label,
          score: Math.min(92, 76 + tfCrossBonus),
          isSideways: sideways.isSideways,
          sidewaysReason: sideways.reason,
        };
      }
    }
  }

  return null;
}

export function analyzeEma950Setup(
  item: UniverseItem,
  bars: ScannerBar[],
  timeframe: Ema950Timeframe,
  spotPrice?: number,
  htfBars?: ScannerBar[]
): Ema950Signal {
  const latestBar = bars[bars.length - 1];
  const ltpRaw = spotPrice && spotPrice > 0 ? spotPrice : latestBar?.close ?? 0;
  const tickSize = getInstrumentTickSize(ltpRaw, item.exchange);
  const ltp = roundToTick(ltpRaw, tickSize);
  const baseId = `EMA950-${timeframe}-${item.symbol}`;
  const optimalTimeframes = getEma950OptimalTimeframes(item.symbol);
  const optionStrikeHint = item.exchange === 'INDEX' ? 'ITM / ATM Strike Only (Avoid OTM)' : null;

  if (bars.length < 62 || ltp <= 0) {
    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      setupType: 'NONE',
      setupLabel: '9 & 50 EMA Scalp',
      candlePattern: 'NONE',
      side: 'BUY',
      status: 'NO_SETUP',
      score: 0,
      ema9: 0,
      ema50: 0,
      isSideways: false,
      sidewaysReason: null,
      signalCandleTime: '--',
      triggerPrice: ltp,
      entryPrice: ltp,
      stopLoss: ltp,
      target1_2R: ltp,
      targetZone: ltp,
      targetZoneLabel: '--',
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes,
      optionStrikeHint,
      reason: `Need 62+ ${timeframe} bars for 9 & 50 EMA (got ${bars.length})`,
    };
  }

  const ema9Arr = computeEmaSeries(bars, 9);
  const ema50Arr = computeEmaSeries(bars, 50);
  const atrArr = computeAtrSeries(bars, 14);
  const lastCompletedIdx = bars.length - 2;
  const e9Now = roundToTick(ema9Arr[lastCompletedIdx], tickSize);
  const e50Now = roundToTick(ema50Arr[lastCompletedIdx], tickSize);

  // Check last 2 completed bars for an active signal candle whose next-candle confirmation happens now
  let matched: Ema950CandidateEvaluation | null = null;
  for (let idx = lastCompletedIdx; idx >= Math.max(55, lastCompletedIdx - 1); idx--) {
    const cand = evaluateEma950AtSignalBar(bars, idx, ema9Arr, ema50Arr, atrArr, timeframe, tickSize);
    if (cand) {
      matched = cand;
      break;
    }
  }

  if (!matched) {
    const sidewaysNow = detectSidewaysRegime(bars, lastCompletedIdx, ema9Arr, ema50Arr, atrArr);
    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      setupType: 'NONE',
      setupLabel: sidewaysNow.isSideways ? 'Sideways Consolidation' : 'Scanning 9 & 50 EMA',
      candlePattern: 'NONE',
      side: e9Now >= e50Now ? 'BUY' : 'SELL',
      status: sidewaysNow.isSideways ? 'SIDEWAYS_SKIP' : 'NO_SETUP',
      score: sidewaysNow.isSideways ? 15 : 30,
      ema9: e9Now,
      ema50: e50Now,
      isSideways: sidewaysNow.isSideways,
      sidewaysReason: sidewaysNow.reason,
      signalCandleTime: latestBar?.time ?? '--',
      triggerPrice: ltp,
      entryPrice: ltp,
      stopLoss: ltp,
      target1_2R: ltp,
      targetZone: ltp,
      targetZoneLabel: '--',
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes,
      optionStrikeHint,
      reason: sidewaysNow.isSideways
        ? `SKIPPED · ${sidewaysNow.reason}`
        : `No fresh Pin Bar / Marubozu / 9×50 Cross on ${timeframe} (9 EMA ${e9Now}, 50 EMA ${e50Now})`,
    };
  }

  const sigBar = bars[matched.signalIdx];
  const nextBars = bars.slice(matched.signalIdx + 1);
  const brokeNext = nextBars.some((nb) =>
    matched!.side === 'BUY' ? nb.high >= matched!.triggerPrice : nb.low <= matched!.triggerPrice
  );
  const liveTriggered =
    brokeNext ||
    (matched.side === 'BUY' ? ltp >= matched.triggerPrice : ltp <= matched.triggerPrice);
  const slSafe = matched.side === 'BUY' ? ltp > matched.stopLoss : ltp < matched.stopLoss;
  const risk = Math.max(tickSize, Math.abs(matched.triggerPrice - matched.stopLoss));
  const withinDrift = Math.abs(ltp - matched.triggerPrice) <= risk * 0.75;

  if (matched.isSideways) {
    return {
      id: `${baseId}-${sigBar.time}`,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      setupType: matched.setupType,
      setupLabel: matched.setupLabel,
      candlePattern: matched.candlePattern,
      side: matched.side,
      status: 'SIDEWAYS_SKIP',
      score: 25,
      ema9: e9Now,
      ema50: e50Now,
      isSideways: true,
      sidewaysReason: matched.sidewaysReason,
      signalCandleTime: sigBar.time,
      triggerPrice: matched.triggerPrice,
      entryPrice: matched.triggerPrice,
      stopLoss: matched.stopLoss,
      target1_2R: matched.target1_2R,
      targetZone: matched.targetZone,
      targetZoneLabel: matched.targetZoneLabel,
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes,
      optionStrikeHint,
      reason: `SIDEWAYS FILTER BLOCKED: ${matched.sidewaysReason} (Video rule: avoid range chop)`,
    };
  }

  const ema200Arr = computeEmaSeries(bars, 200);
  const e200Sig = ema200Arr[matched.signalIdx];
  const e50Sig = ema50Arr[matched.signalIdx];
  const e50Prev5 = ema50Arr[Math.max(0, matched.signalIdx - 5)];
  const ema50SlopeMatches =
    Number.isFinite(e50Sig) && Number.isFinite(e50Prev5)
      ? matched.side === 'BUY'
        ? e50Sig >= e50Prev5
        : e50Sig <= e50Prev5
      : true;
  const opposesMacro200 =
    Number.isFinite(e200Sig) &&
    ((matched.side === 'BUY' && sigBar.close < e200Sig) || (matched.side === 'SELL' && sigBar.close > e200Sig));
  // Guard: If 50_EMA_MAIN opposes 200 EMA AND 50 EMA slope isn't strongly turning yet, treat as counter-trend chop & skip auto-trade
  const counterTrendChopBlock = matched.setupType === '50_EMA_MAIN' && opposesMacro200 && !ema50SlopeMatches;

  // Mandatory 15m 50-EMA Trend Filter for 5m entries (turns US30 -8R -> +25R, SOL -4R -> +18R, MIDCAP +19R)
  let htfTrendAligned = true;
  if (timeframe === '5m' && htfBars && htfBars.length >= 52) {
    const htfEma50 = computeEmaSeries(htfBars, 50);
    const sigTime = sigBar.time;
    let hi = htfBars.length - 1;
    for (let k = htfBars.length - 1; k >= 0; k--) {
      if (htfBars[k].time <= sigTime) {
        hi = k;
        break;
      }
    }
    const h50 = htfEma50[hi];
    const h50Prev = htfEma50[Math.max(0, hi - 1)];
    if (Number.isFinite(h50) && Number.isFinite(h50Prev) && hi >= 50) {
      const hClose = htfBars[hi].close;
      htfTrendAligned =
        matched.side === 'BUY'
          ? hClose > h50 && h50 >= h50Prev
          : hClose < h50 && h50 <= h50Prev;
    }
  }

  const isEntryReady = liveTriggered && slSafe && withinDrift && !counterTrendChopBlock;
  const finalEntry = isEntryReady ? ltp : matched.triggerPrice;
  const finalRisk = Math.max(tickSize, Math.abs(finalEntry - matched.stopLoss));
  const dir = matched.side === 'BUY' ? 1 : -1;
  const target1_2R = roundToTick(finalEntry + dir * finalRisk * 2, tickSize);
  const rrActual = Number((Math.abs(matched.targetZone - finalEntry) / finalRisk).toFixed(2));
  const isOptimalTf = optimalTimeframes.includes(timeframe);
  // On 1m TF, ONLY EMA_9_50_CROSSOVER (62.5% WR) is auto-traded; 50_EMA_MAIN & 9_EMA_MAGNET whip-saw on 1m and auto-trade strictly on 5m/15m/1H/4H.
  // On 5m/15m/1H/4H, 50_EMA_MAIN & 9_EMA_MAGNET auto-trade while lagging higher-TF crossovers stay watchlist-only.
  const setupAutoAllowed =
    timeframe === '1m'
      ? matched.setupType === 'EMA_9_50_CROSSOVER'
      : matched.setupType === '50_EMA_MAIN' || matched.setupType === '9_EMA_MAGNET';
  const autoTradeEligible = isEntryReady && isOptimalTf && setupAutoAllowed && htfTrendAligned;

  return {
    id: `${baseId}-${sigBar.time}`,
    symbol: item.symbol,
    shortCode: item.shortCode,
    name: item.name,
    sector: item.sector,
    exchange: item.exchange,
    timeframe,
    setupType: matched.setupType,
    setupLabel: matched.setupLabel,
    candlePattern: matched.candlePattern,
    side: matched.side,
    status: isEntryReady ? 'ENTRY_READY' : 'WAITING_NEXT_CANDLE_BREAK',
    score: isEntryReady ? matched.score : Math.max(70, matched.score - 8),
    ema9: e9Now,
    ema50: e50Now,
    isSideways: false,
    sidewaysReason: null,
    signalCandleTime: sigBar.time,
    triggerPrice: matched.triggerPrice,
    entryPrice: finalEntry,
    stopLoss: matched.stopLoss,
    target1_2R,
    targetZone: matched.targetZone,
    targetZoneLabel: matched.targetZoneLabel,
    ltp,
    riskReward: Math.max(2, rrActual),
    tickSize,
    autoTradeEligible,
    optimalTimeframes,
    optionStrikeHint,
    reason: isEntryReady
      ? `${matched.setupLabel} (${timeframe}) ${matched.side} Triggered · Next candle broke ${matched.triggerPrice} · SL ${matched.stopLoss} · 1:2 T1 ${target1_2R} → ${matched.targetZoneLabel} ${matched.targetZone}`
      : `${matched.setupLabel} (${timeframe}) formed · Waiting for next candle break ${matched.side === 'BUY' ? 'above High' : 'below Low'} ${matched.triggerPrice}`,
  };
}

/**
 * Simulates historical trades on a bar array using next-candle High/Low break + 1:2 RR + Smart Trail BE at 1R
 */
export function backtestEma950Bars(
  symbol: string,
  shortCode: string,
  exchange: string,
  timeframe: Ema950Timeframe,
  bars: ScannerBar[],
  filterSetup?: Ema950SetupType
): Ema950BacktestSummary[] {
  const bySetup = new Map<
    Ema950SetupType,
    { trades: number; wins: number; losses: number; netR: number; grossWinR: number; grossLossR: number }
  >();

  if (bars.length < 70) return [];
  const ema9Arr = computeEmaSeries(bars, 9);
  const ema50Arr = computeEmaSeries(bars, 50);
  const atrArr = computeAtrSeries(bars, 14);
  let lastTradeExitIdx = 0;

  for (let i = 55; i < bars.length - 5; i++) {
    if (i <= lastTradeExitIdx) continue;
    const tickSize = getInstrumentTickSize(bars[i].close, exchange);
    const cand = evaluateEma950AtSignalBar(bars, i, ema9Arr, ema50Arr, atrArr, timeframe, tickSize);
    if (!cand || cand.isSideways) continue;
    if (filterSetup && cand.setupType !== filterSetup) continue;

    // Next candle (i+1 or i+2) must trigger High/Low break
    let entryIdx = -1;
    for (let j = i + 1; j <= Math.min(bars.length - 3, i + 2); j++) {
      const triggered =
        cand.side === 'BUY' ? bars[j].high >= cand.triggerPrice : bars[j].low <= cand.triggerPrice;
      const stoppedBefore =
        cand.side === 'BUY' ? bars[j].low <= cand.stopLoss : bars[j].high >= cand.stopLoss;
      if (triggered && !stoppedBefore) {
        entryIdx = j;
        break;
      }
      if (stoppedBefore) break;
    }
    if (entryIdx < 0) continue;

    const risk = Math.max(tickSize, Math.abs(cand.triggerPrice - cand.stopLoss));
    let curSl = cand.stopLoss;
    let outcomeR = 0;
    let movedToBe = false;
    let resolved = false;

    for (let k = entryIdx + 1; k < bars.length; k++) {
      const b = bars[k];
      if (cand.side === 'BUY') {
        if (b.low <= curSl) {
          outcomeR = movedToBe ? 0 : -1;
          lastTradeExitIdx = k;
          resolved = true;
          break;
        }
        if (b.high >= cand.target1_2R) {
          outcomeR = 2;
          lastTradeExitIdx = k;
          resolved = true;
          break;
        }
        if (!movedToBe && b.high >= cand.triggerPrice + risk) {
          movedToBe = true;
          curSl = cand.triggerPrice;
        }
      } else {
        if (b.high >= curSl) {
          outcomeR = movedToBe ? 0 : -1;
          lastTradeExitIdx = k;
          resolved = true;
          break;
        }
        if (b.low <= cand.target1_2R) {
          outcomeR = 2;
          lastTradeExitIdx = k;
          resolved = true;
          break;
        }
        if (!movedToBe && b.low <= cand.triggerPrice - risk) {
          movedToBe = true;
          curSl = cand.triggerPrice;
        }
      }
    }
    if (!resolved) continue;

    if (!bySetup.has(cand.setupType)) {
      bySetup.set(cand.setupType, { trades: 0, wins: 0, losses: 0, netR: 0, grossWinR: 0, grossLossR: 0 });
    }
    const st = bySetup.get(cand.setupType)!;
    st.trades += 1;
    st.netR += outcomeR;
    if (outcomeR > 0) {
      st.wins += 1;
      st.grossWinR += outcomeR;
    } else if (outcomeR < 0) {
      st.losses += 1;
      st.grossLossR += Math.abs(outcomeR);
    }
  }

  return Array.from(bySetup.entries()).map(([setupType, st]) => ({
    symbol,
    shortCode,
    timeframe,
    setupType,
    trades: st.trades,
    wins: st.wins,
    losses: st.losses,
    winRatePct: st.trades > 0 ? Number(((st.wins / (st.wins + st.losses || 1)) * 100).toFixed(1)) : 0,
    netR: Number(st.netR.toFixed(2)),
    profitFactor: st.grossLossR > 0 ? Number((st.grossWinR / st.grossLossR).toFixed(2)) : st.grossWinR > 0 ? 9.99 : 0,
  }));
}
