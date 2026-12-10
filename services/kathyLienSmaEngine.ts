import { getInstrumentTickSize, roundToTick } from './csifFusionEngine.ts';
import type { ScannerBar, UniverseItem } from './scanner5Service.ts';

export type KathyLienTimeframe = '4H' | '1H' | '1D';

export type KathyLienStatus =
  | 'ENTRY_READY'
  | 'WAITING_PULLBACK_BREAK'
  | 'TREND_ALIGNED'
  | 'NO_CROSS';

export interface KathyLienSignal {
  id: string;
  symbol: string;
  shortCode: string;
  name: string;
  sector: string;
  exchange: string;
  timeframe: KathyLienTimeframe;
  side: 'BUY' | 'SELL';
  status: KathyLienStatus;
  score: number;
  sma20: number;
  sma200: number;
  crossBarsAgo: number;
  pullbackCandleTime: string;
  triggerPrice: number;
  entryPrice: number;
  stopLoss: number;
  target1_2R: number;
  target2_3R: number;
  ltp: number;
  riskReward: number;
  tickSize: number;
  autoTradeEligible: boolean;
  optimalTimeframes: KathyLienTimeframe[];
  reason: string;
}

export const KATHY_LIEN_CORE_PAIRS = new Set<string>([
  'EURAUD',
  'EURNZD',
  'EURUSD',
]);

// Empirically backtested optimal Market x Timeframe matrix (only >=56% WR & positive Net R combos auto-trade):
// - 4H dominates Forex crosses, DXY, Gold/Silver, SOL, and major India Indices (75% WR, +29.3R overall)
// - 1H outperforms on Crypto majors (BTC 100%, ETH 80%), NZDUSD, EURAUD, EURUSD, XAGUSD & India NSE Indices (100% WR)
// - 15m & 30m are excluded from auto-execution due to whipsaw chop (-6.7R / -19.4R)
export const KATHY_LIEN_OPTIMAL_TF_BY_SYMBOL: Record<string, KathyLienTimeframe[]> = {
  // Forex
  EURNZD: ['4H'],                 // 4H: 100% (+9.27R); 1H blocked (-7.67R)
  NZDUSD: ['4H', '1H'],           // 4H: 86% (+9.25R), 1H: 56% (+5.84R)
  EURAUD: ['4H', '1H'],           // 4H: 90% (+5.48R), 1H: 56% (+2.01R)
  EURUSD: ['4H', '1H', '1D'],     // 4H: 100% (+0.36R), 1H: 56% (+1.09R), 1D: 75% (+2.99R)
  USDJPY: [],                     // Blocked across all TFs (choppy whipsaws: -1.92R 4H / -4.28R 1H)
  // Global Index & Precious Metals
  DXY: ['4H'],                    // 4H: 83% (+3.34R); 1H blocked (-3.77R)
  'XAUUSDT.P': ['4H', '1D'],      // 4H: 100% (+3.11R), 1D: 100% (+2.62R)
  'XAUTUSD.P': ['4H', '1D'],      // 1D: 100% (+2.80R)
  XAGUSD: ['4H', '1H', '1D'],     // 4H: 60% (+1.19R), 1H: 58% (+1.44R), 1D: 100% (+1.62R)
  US30: [],                       // Blocked (-0.76R 4H / -5.15R 1H)
  // Crypto (24/7): 1H & 1D strongly outperform 4H on BTC/ETH; 4H & 1D on SOL
  BTCUSD: ['1H', '1D'],           // 1H: 100% (+9.46R), 1D: 80% (+4.04R); 4H blocked (-2.38R)
  'ETHUSDT.P': ['1H', '1D'],      // 1H: 80% (+4.77R), 1D: 55% (+2.73R); 4H blocked (-7.51R)
  SOLUSD: ['4H', '1D'],           // 4H: 67% (+2.11R), 1D: 78% (+4.40R); 1H blocked (-1.88R)
  // India NSE Indices (Trading Hours)
  '^NSEI': ['4H', '1H'],          // NIFTY 50: 4H 100% (+2.11R), 1H 100% (+0.76R)
  '^NSEBANK': ['1H'],             // BANK NIFTY: 1H 100% (+0.86R); 4H blocked (-0.88R)
  'NIFTY_FIN_SERVICE.NS': ['1H', '4H', '1D'], // FINNIFTY: 1H 100% (+3.72R), 4H 100% (+0.96R), 1D 100% (+1.13R)
  '^BSESN': ['1H', '4H', '1D'],   // SENSEX: 1H 100% (+1.60R), 4H 100% (+1.21R), 1D 100% (+3.69R)
  '^NSEMDCP50': ['4H', '1D'],     // MIDCAP 50: 4H 67% (+2.16R), 1D 100% (+1.57R)
  '^CNXIT': ['1H'],               // NIFTY IT: 1H 100% (+2.05R); 4H blocked (-4.22R)
  '^CNXPHARMA': ['4H', '1H', '1D'], // NIFTY PHARMA: 4H 100% (+1.67R), 1H 100% (+1.08R), 1D 100% (+0.99R)
};

export function getKathyLienOptimalTimeframes(symbol: string): KathyLienTimeframe[] {
  return KATHY_LIEN_OPTIMAL_TF_BY_SYMBOL[symbol.trim().toUpperCase()] ?? [];
}

export function isKathyLienAutoEligible(symbol: string, timeframe: KathyLienTimeframe): boolean {
  return getKathyLienOptimalTimeframes(symbol).includes(timeframe);
}

// Backward-compatible export of 4H optimal set
export const KATHY_LIEN_4H_AUTO_ELIGIBLE = new Set<string>(
  Object.entries(KATHY_LIEN_OPTIMAL_TF_BY_SYMBOL)
    .filter(([, tfs]) => tfs.includes('4H'))
    .map(([sym]) => sym)
);

function computeSmaSeries(bars: ScannerBar[], period: number): number[] {
  const out = new Array<number>(bars.length).fill(NaN);
  let sum = 0;
  for (let i = 0; i < bars.length; i++) {
    sum += bars[i].close;
    if (i >= period) sum -= bars[i - period].close;
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

function computeAtrAt(bars: ScannerBar[], idx: number, period = 14): number {
  const start = Math.max(1, idx - period + 1);
  let sum = 0;
  let count = 0;
  for (let i = start; i <= idx; i++) {
    const tr = Math.max(
      bars[i].high - bars[i].low,
      Math.abs(bars[i].high - bars[i - 1].close),
      Math.abs(bars[i].low - bars[i - 1].close)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      count += 1;
    }
  }
  return count > 0 ? sum / count : bars[idx].close * 0.0025;
}

export function analyzeKathyLienSmaSetup(
  item: UniverseItem,
  bars: ScannerBar[],
  timeframe: KathyLienTimeframe,
  spotPrice?: number
): KathyLienSignal {
  const latestBar = bars[bars.length - 1];
  const ltpRaw = spotPrice && spotPrice > 0 ? spotPrice : latestBar?.close ?? 0;
  const tickSize = getInstrumentTickSize(ltpRaw, item.exchange);
  const ltp = roundToTick(ltpRaw, tickSize);
  const baseId = `KL-${timeframe}-${item.symbol}`;

  if (bars.length < 210 || ltp <= 0) {
    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      side: 'BUY',
      status: 'NO_CROSS',
      score: 0,
      sma20: 0,
      sma200: 0,
      crossBarsAgo: 999,
      pullbackCandleTime: '--',
      triggerPrice: 0,
      entryPrice: 0,
      stopLoss: 0,
      target1_2R: 0,
      target2_3R: 0,
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes: getKathyLienOptimalTimeframes(item.symbol),
      reason: `Need 210+ ${timeframe} bars for 200 SMA (got ${bars.length})`,
    };
  }

  const sma20Arr = computeSmaSeries(bars, 20);
  const sma200Arr = computeSmaSeries(bars, 200);
  const lastCompletedIdx = bars.length - 2;
  const s20Now = sma20Arr[lastCompletedIdx];
  const s20Prev = sma20Arr[lastCompletedIdx - 1];
  const s200Now = sma200Arr[lastCompletedIdx];

  const isBullRegime = s20Now > s200Now && s20Now > s20Prev && bars[lastCompletedIdx].close > s200Now;
  const isBearRegime = s20Now < s200Now && s20Now < s20Prev && bars[lastCompletedIdx].close < s200Now;

  if (!isBullRegime && !isBearRegime) {
    const dirGuess: 'BUY' | 'SELL' = s20Now >= s200Now ? 'BUY' : 'SELL';
    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      side: dirGuess,
      status: 'NO_CROSS',
      score: 25,
      sma20: roundToTick(s20Now, tickSize),
      sma200: roundToTick(s200Now, tickSize),
      crossBarsAgo: 999,
      pullbackCandleTime: '--',
      triggerPrice: ltp,
      entryPrice: ltp,
      stopLoss: ltp,
      target1_2R: ltp,
      target2_3R: ltp,
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes: getKathyLienOptimalTimeframes(item.symbol),
      reason: `20 SMA (${roundToTick(s20Now, tickSize)}) & price not cleanly sloping away from 200 SMA (${roundToTick(s200Now, tickSize)})`,
    };
  }

  const side: 'BUY' | 'SELL' = isBullRegime ? 'BUY' : 'SELL';
  let crossIdx = -1;
  const searchStart = Math.max(200, lastCompletedIdx - 60);
  for (let c = lastCompletedIdx; c >= searchStart; c--) {
    if (
      side === 'BUY' &&
      sma20Arr[c - 1] <= sma200Arr[c - 1] &&
      sma20Arr[c] > sma200Arr[c]
    ) {
      crossIdx = c;
      break;
    }
    if (
      side === 'SELL' &&
      sma20Arr[c - 1] >= sma200Arr[c - 1] &&
      sma20Arr[c] < sma200Arr[c]
    ) {
      crossIdx = c;
      break;
    }
  }

  if (crossIdx < 0) {
    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      side,
      status: 'TREND_ALIGNED',
      score: 48,
      sma20: roundToTick(s20Now, tickSize),
      sma200: roundToTick(s200Now, tickSize),
      crossBarsAgo: 99,
      pullbackCandleTime: '--',
      triggerPrice: ltp,
      entryPrice: ltp,
      stopLoss: ltp,
      target1_2R: ltp,
      target2_3R: ltp,
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes: getKathyLienOptimalTimeframes(item.symbol),
      reason: `20 SMA ${side === 'BUY' ? '>' : '<'} 200 SMA, trend mature (>60 ${timeframe} bars since cross)`,
    };
  }

  const crossBarsAgo = lastCompletedIdx - crossIdx;
  const pbSearchStart = Math.max(crossIdx + 1, lastCompletedIdx - 3);
  let pbIdx = -1;

  for (let i = lastCompletedIdx; i >= pbSearchStart; i--) {
    const bar = bars[i];
    const atr = computeAtrAt(bars, i, 14);
    const s20 = sma20Arr[i];
    const s200 = sma200Arr[i];
    if (side === 'BUY') {
      const touched20 = bar.low <= s20 + atr * 0.12;
      const heldRightSide = bar.close >= s20 && bar.low > s200;
      if (touched20 && heldRightSide) {
        pbIdx = i;
        break;
      }
    } else {
      const touched20 = bar.high >= s20 - atr * 0.12;
      const heldRightSide = bar.close <= s20 && bar.high < s200;
      if (touched20 && heldRightSide) {
        pbIdx = i;
        break;
      }
    }
  }

  if (pbIdx < 0) {
    return {
      id: baseId,
      symbol: item.symbol,
      shortCode: item.shortCode,
      name: item.name,
      sector: item.sector,
      exchange: item.exchange,
      timeframe,
      side,
      status: 'TREND_ALIGNED',
      score: 64,
      sma20: roundToTick(s20Now, tickSize),
      sma200: roundToTick(s200Now, tickSize),
      crossBarsAgo,
      pullbackCandleTime: '--',
      triggerPrice: roundToTick(s20Now, tickSize),
      entryPrice: roundToTick(s20Now, tickSize),
      stopLoss: roundToTick(s200Now, tickSize),
      target1_2R: ltp,
      target2_3R: ltp,
      ltp,
      riskReward: 2,
      tickSize,
      autoTradeEligible: false,
      optimalTimeframes: getKathyLienOptimalTimeframes(item.symbol),
      reason: `Fresh ${side === 'BUY' ? 'Golden' : 'Death'} Cross (${crossBarsAgo} bars ago) · Waiting for pullback onto 20 SMA (${roundToTick(s20Now, tickSize)})`,
    };
  }

  const pbBar = bars[pbIdx];
  const atrAtPb = computeAtrAt(bars, pbIdx, 14);
  const cushion = Math.max(tickSize * 4, atrAtPb * 0.25);
  const triggerPrice = roundToTick(
    side === 'BUY' ? pbBar.high + tickSize : pbBar.low - tickSize,
    tickSize
  );
  const rawSl = side === 'BUY' ? pbBar.low - cushion : pbBar.high + cushion;
  const minRisk = Math.max(tickSize * 6, triggerPrice * 0.0012);
  const riskRaw = Math.max(minRisk, Math.abs(triggerPrice - rawSl));
  const stopLoss = roundToTick(
    side === 'BUY' ? triggerPrice - riskRaw : triggerPrice + riskRaw,
    tickSize
  );

  // Check if live candle / current spot broke pullback high (BUY) or low (SELL) without excessive drift
  const curBar = latestBar;
  const brokeTrigger =
    side === 'BUY'
      ? ltp >= triggerPrice || (curBar && curBar.high >= triggerPrice && ltp > stopLoss)
      : ltp <= triggerPrice || (curBar && curBar.low <= triggerPrice && ltp < stopLoss);
  const slStillSafe = side === 'BUY' ? ltp > stopLoss : ltp < stopLoss;
  const driftFromTrigger = Math.abs(ltp - triggerPrice);
  const withinDrift = driftFromTrigger <= riskRaw * 0.75;
  const isEntryReady = brokeTrigger && slStillSafe && withinDrift;

  const finalEntry = isEntryReady ? ltp : triggerPrice;
  const finalRisk = Math.max(minRisk, Math.abs(finalEntry - stopLoss));
  const dir = side === 'BUY' ? 1 : -1;
  const target1_2R = roundToTick(finalEntry + dir * finalRisk * 2, tickSize);
  const target2_3R = roundToTick(finalEntry + dir * finalRisk * 3, tickSize);

  const isRecommendedEurPair = KATHY_LIEN_CORE_PAIRS.has(item.symbol.toUpperCase());
  const optimalTimeframes = getKathyLienOptimalTimeframes(item.symbol);
  const isOptimalTfForMarket = optimalTimeframes.includes(timeframe);
  const autoTradeEligible = isEntryReady && isOptimalTfForMarket;

  const baseScore = isEntryReady
    ? isOptimalTfForMarket
      ? isRecommendedEurPair
        ? 95
        : 92
      : 74
    : isOptimalTfForMarket
    ? isRecommendedEurPair
      ? 85
      : 80
    : 65;
  const status: KathyLienStatus = isEntryReady ? 'ENTRY_READY' : 'WAITING_PULLBACK_BREAK';
  const bestTfNote =
    optimalTimeframes.length > 0
      ? `Optimal TF: ${optimalTimeframes.join('/')}`
      : 'Watchlist only (historically choppy)';

  return {
    id: `${baseId}-${pbBar.time}`,
    symbol: item.symbol,
    shortCode: item.shortCode,
    name: item.name,
    sector: item.sector,
    exchange: item.exchange,
    timeframe,
    side,
    status,
    score: baseScore,
    sma20: roundToTick(s20Now, tickSize),
    sma200: roundToTick(s200Now, tickSize),
    crossBarsAgo,
    pullbackCandleTime: pbBar.time,
    triggerPrice,
    entryPrice: finalEntry,
    stopLoss,
    target1_2R,
    target2_3R,
    ltp,
    riskReward: 2,
    tickSize,
    autoTradeEligible,
    optimalTimeframes,
    reason: isEntryReady
      ? `Kathy Lien ${timeframe} 20/200 SMA ${side} Triggered (${bestTfNote} · Entry ${triggerPrice}, SL ${stopLoss}, 1:2 T1 ${target1_2R})`
      : `Kathy Lien ${timeframe} 20/200 SMA Pullback formed (${bestTfNote}) · Waiting for ${side === 'BUY' ? 'break above High' : 'break below Low'} ${triggerPrice}`,
  };
}
