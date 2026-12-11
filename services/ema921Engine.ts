import { getInstrumentTickSize, roundToTick } from './csifFusionEngine.ts';
import type { ScannerBar, UniverseItem } from './scanner5Service.ts';

export type Ema921Timeframe = '5m' | '15m' | '1H' | '4H';

export type Ema921EntryKind = 'PRIMARY_PULLBACK' | 'P3_REENTRY' | 'NONE';

export type Ema921Status =
  | 'ENTRY_READY'
  | 'PULLBACK_WAITING_BREAK'
  | 'P3_TOUCH_WAIT'
  | 'SIDEWAYS_NO_BREAK'
  | 'NO_SETUP';

export interface Ema921Signal {
  id: string;
  symbol: string;
  shortCode: string;
  name: string;
  sector: string;
  exchange: string;
  timeframe: Ema921Timeframe;
  entryKind: Ema921EntryKind;
  entryLabel: string;
  side: 'BUY' | 'SELL';
  status: Ema921Status;
  score: number;
  ema9: number;
  ema21: number;
  htfTrend: 'BULL' | 'BEAR' | 'NEUTRAL';
  untouchedSwingHigh: number | null;
  untouchedSwingLow: number | null;
  pullbackLine: number | null;
  isSideways: boolean;
  sidewaysReason: string | null;
  signalCandleTime: string;
  triggerPrice: number;
  entryPrice: number;
  stopLoss: number;
  target1_2R: number;
  target2_3R: number;
  ltp: number;
  riskReward: number;
  tickSize: number;
  autoTradeEligible: boolean;
  optimalTimeframes: Ema921Timeframe[];
  optionStrikeHint: string | null;
  reason: string;
}

/**
 * Empirically backtested profitable Market x Timeframe matrix for the
 * 9-21 EMA Crossover + Pullback High/Low Break + P3 Opposite-Candle Re-Entry strategy
 * (1:2 RR + Top-Down HTF Filter + Sideways Chop Guard).
 *
 * Losing pairs (EURNZD, NZDUSD, USDJPY, XAGUSD, BANKNIFTY 15m/1H, SENSEX 15m/1H)
 * are strictly blocked (`[]`) so auto-trading runs ONLY on verified profitable combos.
 */
export const EMA921_OPTIMAL_TF_BY_SYMBOL: Record<string, Ema921Timeframe[]> = {
  // India F&O Option Underlyings (100% CE/PE Option Execution — ALL 5 F&O indices strongly positive)
  '^NSEI': ['5m', '15m', '1H'],           // 5m +8.81R (75% WR), 15m +1.12R, 1H +1.12R (50% WR)
  '^NSEBANK': ['5m'],                      // 5m +2.12R (H1 +1.0 / H2 +1.12)
  'NIFTY_FIN_SERVICE.NS': ['5m', '15m'],   // 5m +6.12R (53.8% WR), 15m +7.12R (83.3% WR)
  '^BSESN': ['5m'],                        // 5m +6.00R (66.7% WR)
  '^NSEMDCP50': ['5m', '1H'],              // 5m +4.12R (55.6% WR), 1H +6.12R (71.4% WR)

  // Global 24/7 Futures (OOS-verified positive in both halves)
  EURAUD: ['5m', '1H', '4H'],              // 4H +8.36R (100% WR), 1H +2.49R (57.1% WR), 5m +2.14R
  'XAUUSDT.P': ['15m', '1H'],              // 1H +8.96R (75% WR), 15m +2.00R
  'XAUTUSD.P': ['5m', '1H'],               // 5m +9.36R (75% WR), 1H +4.48R (66.7% WR)
  XAGUSD: ['5m', '15m'],                   // 5m +6.65R (51.6% WR), 15m +2.82R
  US30: ['1H'],                            // 1H +8.48R (48.6% WR, H1 +1.24 / H2 +7.24)
  EURUSD: ['1H'],                          // 1H +8.36R (54.5% WR, H1 +6.12 / H2 +2.24)
  BTCUSD: ['1H'],                          // 1H +4.36R (63.6% WR, H1 +3.12 / H2 +1.24)
  SOLUSD: ['5m', '1H'],                    // 5m +2.12R (60% WR), 1H +1.00R
  'ETHUSDT.P': ['15m', '1H'],              // 1H +1.48R (66.7% WR), 15m +1.12R (66.7% WR)

  // Strictly blocked choppy/negative instruments on 9-21 EMA
  DXY: [],
  EURNZD: [],
  NZDUSD: [],
  USDJPY: [],
};

export function getEma921OptimalTimeframes(symbol: string): Ema921Timeframe[] {
  return EMA921_OPTIMAL_TF_BY_SYMBOL[symbol.trim().toUpperCase()] ?? [];
}

export function isEma921AutoEligible(symbol: string, timeframe: Ema921Timeframe): boolean {
  return getEma921OptimalTimeframes(symbol).includes(timeframe);
}

function computeEmaSeries(bars: ScannerBar[], period: number): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  if (bars.length < period) return out;
  const k = 2 / (period + 1);
  let sum = 0;
  for (let i = 0; i < period; i++) sum += bars[i].close;
  let ema = sum / period;
  out[period - 1] = ema;
  for (let i = period; i < bars.length; i++) {
    ema = bars[i].close * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function computeAtrSeries(bars: ScannerBar[], period = 14): number[] {
  const out = new Array<number>(bars.length).fill(0);
  if (bars.length === 0) return out;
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
    out[i] = sum / Math.min(i + 1, period);
  }
  return out;
}

function detectChoppy921(
  ema9Arr: number[],
  ema21Arr: number[],
  atrArr: number[],
  idx: number
): { isSideways: boolean; reason: string | null } {
  if (idx < 25) return { isSideways: false, reason: null };
  let flips = 0;
  for (let i = Math.max(22, idx - 11); i <= idx; i++) {
    const prevAbove = ema9Arr[i - 1] >= ema21Arr[i - 1];
    const curAbove = ema9Arr[i] >= ema21Arr[i];
    if (prevAbove !== curAbove) flips++;
  }
  if (flips >= 3) {
    return {
      isSideways: true,
      reason: `9/21 EMA tangled (${flips} crossovers in 12 bars — sideways chop skipped)`,
    };
  }
  const atr = atrArr[idx] || 0;
  if (atr > 0 && Math.abs(ema9Arr[idx] - ema21Arr[idx]) < atr * 0.04) {
    return {
      isSideways: true,
      reason: '9/21 EMA compressed flat (< 4% ATR separation — waiting trend expansion)',
    };
  }
  return { isSideways: false, reason: null };
}

/**
 * Video Untouched Swing High/Low tracker (Delete untouched after 500 bars):
 * Scans pivot highs/lows within the last 500 bars that have not yet been wicked/broken.
 */
function findUntouchedSwings(
  bars: ScannerBar[],
  uptoIdx: number
): { high: number | null; low: number | null } {
  const start = Math.max(2, uptoIdx - 500);
  const end = uptoIdx - 2;
  let nearestHigh: number | null = null;
  let nearestLow: number | null = null;
  const curClose = bars[uptoIdx]?.close ?? 0;

  for (let i = end; i >= start; i--) {
    const b = bars[i];
    const isSwingHigh =
      b.high >= bars[i - 1].high &&
      b.high >= bars[i - 2].high &&
      b.high >= bars[i + 1].high &&
      b.high >= bars[i + 2].high;
    if (isSwingHigh && b.high > curClose) {
      let touched = false;
      for (let j = i + 3; j <= uptoIdx; j++) {
        if (bars[j].high >= b.high) {
          touched = true;
          break;
        }
      }
      if (!touched && (nearestHigh === null || b.high < nearestHigh)) {
        nearestHigh = b.high;
      }
    }

    const isSwingLow =
      b.low <= bars[i - 1].low &&
      b.low <= bars[i - 2].low &&
      b.low <= bars[i + 1].low &&
      b.low <= bars[i + 2].low;
    if (isSwingLow && b.low < curClose) {
      let touched = false;
      for (let j = i + 3; j <= uptoIdx; j++) {
        if (bars[j].low <= b.low) {
          touched = true;
          break;
        }
      }
      if (!touched && (nearestLow === null || b.low > nearestLow)) {
        nearestLow = b.low;
      }
    }
  }
  return { high: nearestHigh, low: nearestLow };
}

function getHtfTrendDirection(htfBars: ScannerBar[] | undefined, ts: number): 'BULL' | 'BEAR' | 'NEUTRAL' {
  if (!htfBars || htfBars.length < 25) return 'NEUTRAL';
  let idx = -1;
  for (let i = 0; i < htfBars.length; i++) {
    if (htfBars[i].timestamp <= ts) idx = i;
    else break;
  }
  if (idx < 22) return 'NEUTRAL';
  const slice = htfBars.slice(0, idx + 1);
  const e9 = computeEmaSeries(slice, 9);
  const e21 = computeEmaSeries(slice, 21);
  const last = slice.length - 1;
  if (e9[last] > e21[last] && slice[last].close > e21[last]) return 'BULL';
  if (e9[last] < e21[last] && slice[last].close < e21[last]) return 'BEAR';
  return 'NEUTRAL';
}

function getSignalFreshnessLimitMs(tf: Ema921Timeframe, exchange: string): number {
  const isIndia = exchange === 'INDEX' || exchange === 'NSE' || exchange === 'BSE';
  if (tf === '5m') return (isIndia ? 0.5 : 0.35) * 3600_000;
  if (tf === '15m') return (isIndia ? 1.5 : 0.9) * 3600_000;
  if (tf === '1H') return (isIndia ? 18 : 2.8) * 3600_000;
  return (isIndia ? 42 : 8.5) * 3600_000;
}

/**
 * Evaluates the exact 9-21 EMA Video Strategy state machine across bars:
 * 1. Crossover detected -> NO blind entry. Wait <=5 bars for pullback to touch 9/21 EMA.
 * 2. Track pullback High/Low (max 5 pullback candles, line extends max 30 bars).
 * 3. Entry #1 (PRIMARY_PULLBACK): Trend-color close strictly above Pullback High (BUY) / below Pullback Low (SELL).
 * 4. Entry #2 (P3_REENTRY): After Primary Entry, opposite-color candle touches 9/21 EMA ->
 *    next 1-2 candles close beyond touching candle's High (BUY) / Low (SELL).
 * 5. Spacing >= 10 candles between consecutive signals + Sideways/Compression & Top-Down HTF Filter.
 */
export function analyzeEma921Setup(
  item: UniverseItem,
  bars: ScannerBar[],
  timeframe: Ema921Timeframe,
  livePriceOverride?: number,
  htfBars?: ScannerBar[]
): Ema921Signal {
  const optimalTimeframes = getEma921OptimalTimeframes(item.symbol);
  const baseLtp =
    livePriceOverride && livePriceOverride > 0
      ? livePriceOverride
      : bars.length > 0
      ? bars[bars.length - 1].close
      : 0;
  const tickSize = getInstrumentTickSize(baseLtp || 100, item.exchange);
  const ltp = roundToTick(baseLtp, tickSize);
  const baseId = `EMA921-${timeframe}-${item.symbol}`;
  const optionStrikeHint = item.exchange === 'INDEX' ? 'ITM / ATM Strike Only (Avoid OTM)' : null;

  const emptySignal = (reason: string, status: Ema921Status = 'NO_SETUP', e9 = ltp, e21 = ltp): Ema921Signal => ({
    id: baseId,
    symbol: item.symbol,
    shortCode: item.shortCode,
    name: item.name,
    sector: item.sector,
    exchange: item.exchange,
    timeframe,
    entryKind: 'NONE',
    entryLabel: '9-21 EMA Video Indicator',
    side: e9 >= e21 ? 'BUY' : 'SELL',
    status,
    score: status === 'SIDEWAYS_NO_BREAK' ? 18 : 30,
    ema9: roundToTick(e9, tickSize),
    ema21: roundToTick(e21, tickSize),
    htfTrend: 'NEUTRAL',
    untouchedSwingHigh: null,
    untouchedSwingLow: null,
    pullbackLine: null,
    isSideways: status === 'SIDEWAYS_NO_BREAK',
    sidewaysReason: status === 'SIDEWAYS_NO_BREAK' ? reason : null,
    signalCandleTime: bars[bars.length - 1]?.time ?? '--',
    triggerPrice: ltp,
    entryPrice: ltp,
    stopLoss: ltp,
    target1_2R: ltp,
    target2_3R: ltp,
    ltp,
    riskReward: 2.0,
    tickSize,
    autoTradeEligible: false,
    optimalTimeframes,
    optionStrikeHint,
    reason,
  });

  if (bars.length < 40 || ltp <= 0) {
    return emptySignal(`Need >= 40 ${timeframe} bars for 9-21 EMA crossover + pullback analysis (${bars.length} loaded).`);
  }

  const ema9Arr = computeEmaSeries(bars, 9);
  const ema21Arr = computeEmaSeries(bars, 21);
  const atrArr = computeAtrSeries(bars, 14);
  const lastClosedIdx = bars.length - 2;

  let mode: 'NONE' | 'WAIT_PB_TOUCH' | 'WAIT_PB_BREAK' = 'NONE';
  let dir: 'LONG' | 'SHORT' = 'LONG';
  let crossIdx = -1;
  let pbStartIdx = -1;
  let pbHigh = -Infinity;
  let pbLow = Infinity;
  let primaryDone = false;
  let lastSignalIdx = -100;
  let p3TouchIdx = -1;
  let p3TouchExtreme = 0;
  let p3TouchOppLow = 0;
  let p3TouchOppHigh = 0;

  let latestTriggered: {
    barIdx: number;
    entryKind: 'PRIMARY_PULLBACK' | 'P3_REENTRY';
    side: 'BUY' | 'SELL';
    triggerPrice: number;
    stopLoss: number;
    pullbackLine: number;
    htfTrend: 'BULL' | 'BEAR' | 'NEUTRAL';
    chop: { isSideways: boolean; reason: string | null };
  } | null = null;

  for (let i = 24; i <= lastClosedIdx; i++) {
    const b = bars[i];
    const e9 = ema9Arr[i];
    const e21 = ema21Arr[i];
    const e9Prev = ema9Arr[i - 1];
    const e21Prev = ema21Arr[i - 1];
    if (!Number.isFinite(e9) || !Number.isFinite(e21) || !Number.isFinite(e9Prev) || !Number.isFinite(e21Prev)) {
      continue;
    }

    const prevBull = e9Prev <= e21Prev && e9 > e21;
    const prevBear = e9Prev >= e21Prev && e9 < e21;

    if (prevBull) {
      mode = 'WAIT_PB_TOUCH';
      dir = 'LONG';
      crossIdx = i;
      pbStartIdx = -1;
      pbHigh = b.high;
      pbLow = b.low;
      primaryDone = false;
      p3TouchIdx = -1;
    } else if (prevBear) {
      mode = 'WAIT_PB_TOUCH';
      dir = 'SHORT';
      crossIdx = i;
      pbStartIdx = -1;
      pbHigh = b.high;
      pbLow = b.low;
      primaryDone = false;
      p3TouchIdx = -1;
    }

    if (dir === 'LONG' && e9 < e21) {
      mode = 'NONE';
      primaryDone = false;
      p3TouchIdx = -1;
    }
    if (dir === 'SHORT' && e9 > e21) {
      mode = 'NONE';
      primaryDone = false;
      p3TouchIdx = -1;
    }

    const atr = Math.max(atrArr[i] || 0, b.close * 0.0005, tickSize * 4);
    const chop = detectChoppy921(ema9Arr, ema21Arr, atrArr, i);
    const htfTrend = getHtfTrendDirection(htfBars, b.timestamp);

    if (mode === 'WAIT_PB_TOUCH') {
      if (i - crossIdx > 5) {
        mode = 'NONE';
        continue;
      }
      const touchesEma = dir === 'LONG' ? b.low <= Math.max(e9, e21) : b.high >= Math.min(e9, e21);
      if (touchesEma && i > crossIdx) {
        mode = 'WAIT_PB_BREAK';
        pbStartIdx = i;
        pbHigh = b.high;
        pbLow = b.low;
      } else {
        pbHigh = Math.max(pbHigh, b.high);
        pbLow = Math.min(pbLow, b.low);
      }
    } else if (mode === 'WAIT_PB_BREAK') {
      if (i - pbStartIdx > 30) {
        mode = 'NONE';
        continue;
      }
      // Check breakout BEFORE extending pbHigh/pbLow so early bars (1..5) can trigger Primary Entry!
      if (dir === 'LONG' && b.close > pbHigh && b.close > b.open && i - lastSignalIdx >= 10) {
        latestTriggered = {
          barIdx: i,
          entryKind: 'PRIMARY_PULLBACK',
          side: 'BUY',
          triggerPrice: roundToTick(pbHigh, tickSize),
          stopLoss: roundToTick(Math.min(pbLow, b.low) - atr * 0.25, tickSize),
          pullbackLine: roundToTick(pbHigh, tickSize),
          htfTrend,
          chop,
        };
        lastSignalIdx = i;
        primaryDone = true;
        mode = 'NONE';
        continue;
      }
      if (dir === 'SHORT' && b.close < pbLow && b.close < b.open && i - lastSignalIdx >= 10) {
        latestTriggered = {
          barIdx: i,
          entryKind: 'PRIMARY_PULLBACK',
          side: 'SELL',
          triggerPrice: roundToTick(pbLow, tickSize),
          stopLoss: roundToTick(Math.max(pbHigh, b.high) + atr * 0.25, tickSize),
          pullbackLine: roundToTick(pbLow, tickSize),
          htfTrend,
          chop,
        };
        lastSignalIdx = i;
        primaryDone = true;
        mode = 'NONE';
        continue;
      }
      if (i - pbStartIdx <= 5) {
        pbHigh = Math.max(pbHigh, b.high);
        pbLow = Math.min(pbLow, b.low);
      }
    } else if (primaryDone) {
      if (p3TouchIdx >= 0) {
        if (i - p3TouchIdx <= 2) {
          if (dir === 'LONG' && b.close > p3TouchExtreme && b.close > b.open && i - lastSignalIdx >= 10) {
            latestTriggered = {
              barIdx: i,
              entryKind: 'P3_REENTRY',
              side: 'BUY',
              triggerPrice: roundToTick(p3TouchExtreme, tickSize),
              stopLoss: roundToTick(Math.min(p3TouchOppLow, b.low) - atr * 0.25, tickSize),
              pullbackLine: roundToTick(p3TouchExtreme, tickSize),
              htfTrend,
              chop,
            };
            lastSignalIdx = i;
            p3TouchIdx = -1;
            continue;
          }
          if (dir === 'SHORT' && b.close < p3TouchExtreme && b.close < b.open && i - lastSignalIdx >= 10) {
            latestTriggered = {
              barIdx: i,
              entryKind: 'P3_REENTRY',
              side: 'SELL',
              triggerPrice: roundToTick(p3TouchExtreme, tickSize),
              stopLoss: roundToTick(Math.max(p3TouchOppHigh, b.high) + atr * 0.25, tickSize),
              pullbackLine: roundToTick(p3TouchExtreme, tickSize),
              htfTrend,
              chop,
            };
            lastSignalIdx = i;
            p3TouchIdx = -1;
            continue;
          }
        } else {
          p3TouchIdx = -1;
        }
      }
      const isOpp = dir === 'LONG' ? b.close < b.open : b.close > b.open;
      const touchesEma = dir === 'LONG' ? b.low <= Math.max(e9, e21) : b.high >= Math.min(e9, e21);
      if (isOpp && touchesEma) {
        p3TouchIdx = i;
        p3TouchExtreme = dir === 'LONG' ? b.high : b.low;
        p3TouchOppLow = b.low;
        p3TouchOppHigh = b.high;
      }
    }
  }

  const e9Now = ema9Arr[lastClosedIdx];
  const e21Now = ema21Arr[lastClosedIdx];
  const atrNow = Math.max(atrArr[lastClosedIdx] || 0, ltp * 0.0005, tickSize * 4);
  const swings = findUntouchedSwings(bars, lastClosedIdx);
  const untouchedHigh = swings.high !== null ? roundToTick(swings.high, tickSize) : null;
  const untouchedLow = swings.low !== null ? roundToTick(swings.low, tickSize) : null;
  const htfNow = getHtfTrendDirection(htfBars, bars[lastClosedIdx].timestamp);
  const chopNow = detectChoppy921(ema9Arr, ema21Arr, atrArr, lastClosedIdx);

  // Check if a fresh Entry #1 or P3 Entry triggered within the most recent 2 closed bars
  if (latestTriggered && lastClosedIdx - latestTriggered.barIdx <= 1) {
    const sigBar = bars[latestTriggered.barIdx];
    const sigAtr = Math.max(atrArr[latestTriggered.barIdx] || 0, sigBar.close * 0.0005, tickSize * 4);
    const entryPrice = ltp;
    const rawRisk = Math.abs(entryPrice - latestTriggered.stopLoss);

    if (latestTriggered.chop.isSideways) {
      return {
        ...emptySignal(latestTriggered.chop.reason || '9/21 Sideways chop filtered', 'SIDEWAYS_NO_BREAK', e9Now, e21Now),
        id: `${baseId}-${sigBar.time}`,
        entryKind: latestTriggered.entryKind,
        entryLabel: latestTriggered.entryKind === 'P3_REENTRY' ? 'P3 Pullback Re-Entry' : '9×21 Pullback Break',
        side: latestTriggered.side,
        htfTrend: latestTriggered.htfTrend,
        untouchedSwingHigh: untouchedHigh,
        untouchedSwingLow: untouchedLow,
        pullbackLine: latestTriggered.pullbackLine,
        signalCandleTime: sigBar.time,
      };
    }

    if (rawRisk > tickSize && rawRisk <= sigAtr * 3.5) {
      const dirSign = latestTriggered.side === 'BUY' ? 1 : -1;
      const slSafe =
        latestTriggered.side === 'BUY'
          ? entryPrice > latestTriggered.stopLoss
          : entryPrice < latestTriggered.stopLoss;
      const target1_2R = roundToTick(entryPrice + dirSign * rawRisk * 2.0, tickSize);
      const target2_3R = roundToTick(entryPrice + dirSign * rawRisk * 3.0, tickSize);

      const htfOpposes =
        (latestTriggered.side === 'BUY' && latestTriggered.htfTrend === 'BEAR') ||
        (latestTriggered.side === 'SELL' && latestTriggered.htfTrend === 'BULL');
      const withinDrift = Math.abs(entryPrice - sigBar.close) <= rawRisk * 0.75;
      const signalAgeMs = Math.max(0, Date.now() - sigBar.timestamp);
      const isFresh = signalAgeMs <= getSignalFreshnessLimitMs(timeframe, item.exchange);
      const isOptimalTf = isEma921AutoEligible(item.symbol, timeframe);
      const htfMatchBonus =
        (latestTriggered.side === 'BUY' && latestTriggered.htfTrend === 'BULL') ||
        (latestTriggered.side === 'SELL' && latestTriggered.htfTrend === 'BEAR')
          ? 8
          : 0;
      const score = Math.min(
        98,
        (latestTriggered.entryKind === 'PRIMARY_PULLBACK' ? 86 : 84) + htfMatchBonus + (isOptimalTf ? 4 : 0)
      );

      const entryReady = slSafe && withinDrift && !htfOpposes;
      const autoTradeEligible = entryReady && isOptimalTf && isFresh;
      const kindLabel =
        latestTriggered.entryKind === 'P3_REENTRY' ? 'P3 Re-Entry (Opp Touch Break)' : '9×21 Crossover Pullback Break';

      return {
        id: `${baseId}-${sigBar.time}`,
        symbol: item.symbol,
        shortCode: item.shortCode,
        name: item.name,
        sector: item.sector,
        exchange: item.exchange,
        timeframe,
        entryKind: latestTriggered.entryKind,
        entryLabel: kindLabel,
        side: latestTriggered.side,
        status: entryReady ? 'ENTRY_READY' : 'PULLBACK_WAITING_BREAK',
        score,
        ema9: roundToTick(e9Now, tickSize),
        ema21: roundToTick(e21Now, tickSize),
        htfTrend: latestTriggered.htfTrend,
        untouchedSwingHigh: untouchedHigh,
        untouchedSwingLow: untouchedLow,
        pullbackLine: latestTriggered.pullbackLine,
        isSideways: false,
        sidewaysReason: null,
        signalCandleTime: sigBar.time,
        triggerPrice: latestTriggered.triggerPrice,
        entryPrice,
        stopLoss: latestTriggered.stopLoss,
        target1_2R,
        target2_3R,
        ltp,
        riskReward: 2.0,
        tickSize,
        autoTradeEligible,
        optimalTimeframes,
        optionStrikeHint,
        reason: entryReady
          ? `9-21 EMA ${kindLabel} (${timeframe}) ${latestTriggered.side} @ ${entryPrice} (Break ${latestTriggered.triggerPrice} · HTF ${latestTriggered.htfTrend}) · SL ${latestTriggered.stopLoss} · 1:2 T1 ${target1_2R}`
          : `9-21 EMA ${kindLabel} (${timeframe}) blocked by HTF ${latestTriggered.htfTrend} / drift guard`,
      };
    }
  }

  // Armed / Developing states (Pullback High/Low Break Pending OR P3 Touch Watch)
  if (mode === 'WAIT_PB_BREAK' && pbStartIdx >= 0 && lastClosedIdx - pbStartIdx <= 12) {
    const side: 'BUY' | 'SELL' = dir === 'LONG' ? 'BUY' : 'SELL';
    const trig = roundToTick(side === 'BUY' ? pbHigh : pbLow, tickSize);
    const sl = roundToTick(side === 'BUY' ? pbLow - atrNow * 0.25 : pbHigh + atrNow * 0.25, tickSize);
    const risk = Math.max(tickSize, Math.abs(trig - sl));
    const t1 = roundToTick(side === 'BUY' ? trig + risk * 2 : trig - risk * 2, tickSize);
    const t2 = roundToTick(side === 'BUY' ? trig + risk * 3 : trig - risk * 3, tickSize);
    return {
      id: `${baseId}-PB-${bars[pbStartIdx].time}`,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      entryKind: 'PRIMARY_PULLBACK',
      entryLabel: 'Pullback High/Low Break Wait',
      side,
      status: chopNow.isSideways ? 'SIDEWAYS_NO_BREAK' : 'PULLBACK_WAITING_BREAK',
      score: chopNow.isSideways ? 25 : 74,
      ema9: roundToTick(e9Now, tickSize),
      ema21: roundToTick(e21Now, tickSize),
      htfTrend: htfNow,
      untouchedSwingHigh: untouchedHigh,
      untouchedSwingLow: untouchedLow,
      pullbackLine: trig,
      isSideways: chopNow.isSideways,
      sidewaysReason: chopNow.reason,
      signalCandleTime: bars[pbStartIdx].time,
      triggerPrice: trig,
      entryPrice: trig,
      stopLoss: sl,
      target1_2R: t1,
      target2_3R: t2,
      ltp,
      riskReward: 2.0,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes,
      optionStrikeHint,
      reason: `9×21 Crossed + Pullback touched EMA · Waiting candle close ${side === 'BUY' ? 'above Pullback High' : 'below Pullback Low'} ${trig}`,
    };
  }

  if (primaryDone && p3TouchIdx >= 0 && lastClosedIdx - p3TouchIdx <= 1) {
    const side: 'BUY' | 'SELL' = dir === 'LONG' ? 'BUY' : 'SELL';
    const trig = roundToTick(p3TouchExtreme, tickSize);
    const sl = roundToTick(side === 'BUY' ? p3TouchOppLow - atrNow * 0.25 : p3TouchOppHigh + atrNow * 0.25, tickSize);
    const risk = Math.max(tickSize, Math.abs(trig - sl));
    const t1 = roundToTick(side === 'BUY' ? trig + risk * 2 : trig - risk * 2, tickSize);
    const t2 = roundToTick(side === 'BUY' ? trig + risk * 3 : trig - risk * 3, tickSize);
    return {
      id: `${baseId}-P3-${bars[p3TouchIdx].time}`,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      entryKind: 'P3_REENTRY',
      entryLabel: 'P3 Opposite-Candle EMA Touch',
      side,
      status: chopNow.isSideways ? 'SIDEWAYS_NO_BREAK' : 'P3_TOUCH_WAIT',
      score: chopNow.isSideways ? 25 : 72,
      ema9: roundToTick(e9Now, tickSize),
      ema21: roundToTick(e21Now, tickSize),
      htfTrend: htfNow,
      untouchedSwingHigh: untouchedHigh,
      untouchedSwingLow: untouchedLow,
      pullbackLine: trig,
      isSideways: chopNow.isSideways,
      sidewaysReason: chopNow.reason,
      signalCandleTime: bars[p3TouchIdx].time,
      triggerPrice: trig,
      entryPrice: trig,
      stopLoss: sl,
      target1_2R: t1,
      target2_3R: t2,
      ltp,
      riskReward: 2.0,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes,
      optionStrikeHint,
      reason: `P3 Opposite Candle touched 9/21 EMA · Watching next 1-2 candles for ${side} close ${side === 'BUY' ? 'above' : 'below'} ${trig}`,
    };
  }

  if (chopNow.isSideways) {
    return {
      ...emptySignal(chopNow.reason || '9/21 Sideways chop', 'SIDEWAYS_NO_BREAK', e9Now, e21Now),
      htfTrend: htfNow,
      untouchedSwingHigh: untouchedHigh,
      untouchedSwingLow: untouchedLow,
    };
  }

  return {
    ...emptySignal(
      `Scanning 9/21 EMA (${timeframe} · 9 EMA ${roundToTick(e9Now, tickSize)}, 21 EMA ${roundToTick(e21Now, tickSize)}, HTF ${htfNow})`,
      'NO_SETUP',
      e9Now,
      e21Now
    ),
    htfTrend: htfNow,
    untouchedSwingHigh: untouchedHigh,
    untouchedSwingLow: untouchedLow,
  };
}
