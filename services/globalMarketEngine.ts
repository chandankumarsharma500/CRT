export type GlobalAssetCategory =
  | 'Cryptocurrency'
  | 'Forex'
  | 'Gold and Silver'
  | 'Global Indices';

export type TradeDirection = 'LONG' | 'SHORT';

export type OpportunityClassification =
  | 'ENTRY_READY'
  | 'WAITING_FOR_RETEST'
  | 'DEVELOPING_SETUP'
  | 'INVALIDATED';

export type MarketBias = 'BULLISH' | 'BEARISH' | 'NEUTRAL';

export type GlobalAlertType =
  | 'NEW_CRT_SETUP'
  | 'LIQUIDITY_SWEEP'
  | 'MSS_CONFIRMATION'
  | 'NEW_FVG'
  | 'FVG_RETEST'
  | 'LONG_ENTRY_READY'
  | 'SHORT_ENTRY_READY'
  | 'SETUP_INVALIDATION';

export interface OhlcvBar {
  time: string;
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface GlobalInstrumentFeedItem {
  symbol: string;
  name: string;
  category: GlobalAssetCategory;
  is24x7: boolean;
  decimals: number;
  price: number;
  change: number;
  changePercent: number;
  feedSource: string;
  sessionOpen: boolean;
  sessionLabel: string;
  isFreshLive: boolean;
  candleTimestamp: number;
  fetchedAt: number;
  dataAgeMs: number;
  dataQualityScore: number;
  fetchError: string | null;
  candles: {
    '1d': OhlcvBar[];
    '1h': OhlcvBar[];
    '15m': OhlcvBar[];
  };
}

export interface GlobalFeedResponse {
  ok: boolean;
  fetchedAt: number;
  activeGlobalSession: string;
  tradFiOpen: boolean;
  totalInstruments: number;
  availableInstruments: number;
  liveStreamingCount: number;
  refreshIntervalSeconds: number;
  instruments: GlobalInstrumentFeedItem[];
}

export interface RankingBreakdown {
  crtConfirmation: number;
  liquiditySweep: number;
  mssConfirmation: number;
  fvgQuality: number;
  orderBlockConfluence: number;
  mtfAlignment: number;
  riskRewardScore: number;
  dataQuality: number;
}

export interface GlobalOpportunity {
  id: string;
  rank: number;
  symbol: string;
  name: string;
  category: GlobalAssetCategory;
  decimals: number;
  price: number;
  changePercent: number;
  direction: TradeDirection;
  marketBias: MarketBias;
  algorithmName: string;
  classification: OpportunityClassification;
  isConfirmed: boolean;
  confluenceScore: number;
  entryPrice: number;
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  riskRewardRatio: number;
  signalTimestamp: string;
  signalTimestampMs: number;

  // Algorithmic Structural Telemetry
  crtStatus: string;
  crtConfirmed: boolean;
  liquiditySweepStatus: string;
  liquiditySweepConfirmed: boolean;
  smcStatus: string;
  bosConfirmed: boolean;
  chochConfirmed: boolean;
  mssConfirmed: boolean;
  idmStatus: string;
  idmSwept: boolean;
  idmLevel: number | null;
  fvgStatus: string;
  fvgZone: { top: number; bottom: number; quality: number; retested: boolean } | null;
  orderBlockStatus: string;
  orderBlockZone: { top: number; bottom: number } | null;
  advanceObZone: { top: number; bottom: number } | null;
  supplyDemandZone: string;
  premiumDiscountStatus: 'DEEP_DISCOUNT' | 'DISCOUNT' | 'EQUILIBRIUM' | 'PREMIUM' | 'DEEP_PREMIUM';
  premiumDiscountPct: number;
  mtfBias: { d1: MarketBias; h1: MarketBias; m15: MarketBias; alignedCount: number };
  rankingBreakdown: RankingBreakdown;

  // Freshness & Session
  isFreshLive: boolean;
  sessionOpen: boolean;
  sessionLabel: string;
  feedSource: string;
  dataAgeMs: number;
  candleTimestamp: number;
  dataQualityScore: number;
  invalidationReason: string | null;
}

export interface CategoryStrengthItem {
  category: GlobalAssetCategory;
  displayLabel: string;
  bias: MarketBias;
  score: number; // -100 .. +100
  bullishCount: number;
  bearishCount: number;
  neutralCount: number;
  avgChangePercent: number;
  summary: string;
}

export interface GlobalAlertConfig {
  NEW_CRT_SETUP: boolean;
  LIQUIDITY_SWEEP: boolean;
  MSS_CONFIRMATION: boolean;
  NEW_FVG: boolean;
  FVG_RETEST: boolean;
  LONG_ENTRY_READY: boolean;
  SHORT_ENTRY_READY: boolean;
  SETUP_INVALIDATION: boolean;
}

export interface GlobalAlertEvent {
  id: string;
  dedupKey: string;
  type: GlobalAlertType;
  symbol: string;
  category: GlobalAssetCategory;
  direction: TradeDirection;
  title: string;
  message: string;
  price: number;
  confluenceScore: number;
  timestampMs: number;
  timestampLabel: string;
}

export interface GlobalPaperTrade {
  id: string;
  symbol: string;
  category: GlobalAssetCategory;
  decimals: number;
  direction: TradeDirection;
  algorithmName: string;
  classificationAtEntry: OpportunityClassification;
  confluenceScore: number;
  entryPrice: number;
  currentPrice: number;
  stopLoss: number;
  target1: number;
  target2: number;
  target3: number;
  units: number;
  riskUsd: number;
  unrealizedPnlUsd: number;
  realizedPnlUsd: number;
  initialStopLoss?: number;
  peakPrice?: number;
  trailingStage?: 'NONE' | 'BREAKEVEN' | 'TRAILING' | 'RUNNER';
  trailingSlActive?: boolean;
  status: 'OPEN' | 'TARGET_1_HIT' | 'TARGET_2_HIT' | 'TARGET_3_HIT' | 'SL_HIT' | 'TRAIL_SL_HIT' | 'CLOSED_MANUAL';
  openedAtMs: number;
  openedAtLabel: string;
  closedAtMs?: number;
  tradeDateKey: string;
}

export interface GlobalHistoricalPerformance {
  totalClosed: number;
  wins: number;
  losses: number;
  winRatePct: number;
  profitFactor: number;
  dailyRealizedPnlUsd: number;
  dailyUnrealizedPnlUsd: number;
  dailyNetPnlUsd: number;
  cumulativePnlUsd: number;
}

export const DEFAULT_ALERT_CONFIG: GlobalAlertConfig = {
  NEW_CRT_SETUP: true,
  LIQUIDITY_SWEEP: true,
  MSS_CONFIRMATION: true,
  NEW_FVG: true,
  FVG_RETEST: true,
  LONG_ENTRY_READY: true,
  SHORT_ENTRY_READY: true,
  SETUP_INVALIDATION: true,
};

function calcAtr(bars: OhlcvBar[], period = 14): number {
  if (bars.length < 2) return 0;
  const slice = bars.slice(-Math.min(bars.length, period + 1));
  let sum = 0;
  let count = 0;
  for (let i = 1; i < slice.length; i++) {
    const cur = slice[i];
    const prev = slice[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    if (Number.isFinite(tr) && tr > 0) {
      sum += tr;
      count++;
    }
  }
  return count > 0 ? sum / count : Math.max(1e-6, slice[slice.length - 1].high - slice[slice.length - 1].low);
}

interface SwingPivot {
  index: number;
  price: number;
  type: 'HIGH' | 'LOW';
  time: string;
  timestamp: number;
}

function findSwingPivots(bars: OhlcvBar[], leftRight = 3): SwingPivot[] {
  const pivots: SwingPivot[] = [];
  if (bars.length < leftRight * 2 + 1) return pivots;
  for (let i = leftRight; i < bars.length - leftRight; i++) {
    const center = bars[i];
    let isHigh = true;
    let isLow = true;
    for (let k = 1; k <= leftRight; k++) {
      if (bars[i - k].high >= center.high || bars[i + k].high > center.high) isHigh = false;
      if (bars[i - k].low <= center.low || bars[i + k].low < center.low) isLow = false;
    }
    if (isHigh) pivots.push({ index: i, price: center.high, type: 'HIGH', time: center.time, timestamp: center.timestamp });
    if (isLow) pivots.push({ index: i, price: center.low, type: 'LOW', time: center.time, timestamp: center.timestamp });
  }
  return pivots;
}

function evaluateTimeframeTrend(bars: OhlcvBar[]): { bias: MarketBias; bos: boolean; choch: boolean } {
  if (bars.length < 18) return { bias: 'NEUTRAL', bos: false, choch: false };
  const pivots = findSwingPivots(bars, 2);
  const highs = pivots.filter((p) => p.type === 'HIGH');
  const lows = pivots.filter((p) => p.type === 'LOW');
  const lastClose = bars[bars.length - 1].close;

  // EMA-20 / EMA-50 structural slope supplement
  const ema = (len: number) => {
    const k = 2 / (len + 1);
    let val = bars[0].close;
    for (let i = 1; i < bars.length; i++) val = bars[i].close * k + val * (1 - k);
    return val;
  };
  const ema20 = ema(20);
  const ema50 = ema(Math.min(50, bars.length));

  const lastHigh = highs[highs.length - 1];
  const prevHigh = highs[highs.length - 2];
  const lastLow = lows[lows.length - 1];
  const prevLow = lows[lows.length - 2];

  const hh = lastHigh && prevHigh ? lastHigh.price > prevHigh.price : false;
  const hl = lastLow && prevLow ? lastLow.price > prevLow.price : false;
  const lh = lastHigh && prevHigh ? lastHigh.price < prevHigh.price : false;
  const ll = lastLow && prevLow ? lastLow.price < prevLow.price : false;

  const brokeAboveLastHigh = lastHigh ? lastClose > lastHigh.price : false;
  const brokeBelowLastLow = lastLow ? lastClose < lastLow.price : false;

  if ((hh && hl) || (brokeAboveLastHigh && ema20 >= ema50)) {
    return { bias: 'BULLISH', bos: brokeAboveLastHigh || hh, choch: lh && brokeAboveLastHigh };
  }
  if ((lh && ll) || (brokeBelowLastLow && ema20 <= ema50)) {
    return { bias: 'BEARISH', bos: brokeBelowLastLow || ll, choch: hh && brokeBelowLastLow };
  }
  if (lastClose > ema20 && ema20 > ema50) return { bias: 'BULLISH', bos: false, choch: false };
  if (lastClose < ema20 && ema20 < ema50) return { bias: 'BEARISH', bos: false, choch: false };
  return { bias: 'NEUTRAL', bos: false, choch: false };
}

interface DetectedFvg {
  direction: TradeDirection;
  top: number;
  bottom: number;
  barIndex: number;
  time: string;
  timestamp: number;
  mitigated: boolean;
  retested: boolean;
  quality: number;
}

function detectRecentFvgs(bars: OhlcvBar[], atr: number): DetectedFvg[] {
  const out: DetectedFvg[] = [];
  if (bars.length < 10) return out;
  const latest = bars[bars.length - 1];
  const start = Math.max(1, bars.length - 96);
  for (let i = bars.length - 2; i >= start; i--) {
    const prev = bars[i - 1];
    const mid = bars[i];
    const next = bars[i + 1];

    // Bullish FVG: prev.high < next.low
    if (prev.high < next.low) {
      const top = next.low;
      const bottom = prev.high;
      const gapSize = top - bottom;
      if (gapSize > atr * 0.12) {
        let mitigated = false;
        let retested = false;
        for (let k = i + 2; k < bars.length; k++) {
          if (bars[k].low <= top && bars[k].low >= bottom) retested = true;
          if (bars[k].close < bottom) {
            mitigated = true;
            break;
          }
        }
        const atrRatio = atr > 0 ? Math.min(2.2, gapSize / atr) : 0.5;
        const recencyBonus = Math.max(0, 30 - (bars.length - 1 - i));
        const bodyImpulse = Math.abs(mid.close - mid.open) / Math.max(atr, 1e-6);
        const quality = Math.min(
          100,
          Math.round(38 + atrRatio * 22 + Math.min(20, bodyImpulse * 12) + recencyBonus * 0.6 + (retested && !mitigated ? 8 : 0))
        );
        if (!mitigated || latest.close >= bottom * 0.996) {
          out.push({
            direction: 'LONG',
            top,
            bottom,
            barIndex: i,
            time: mid.time,
            timestamp: mid.timestamp,
            mitigated,
            retested,
            quality,
          });
        }
      }
    }

    // Bearish FVG: prev.low > next.high
    if (prev.low > next.high) {
      const top = prev.low;
      const bottom = next.high;
      const gapSize = top - bottom;
      if (gapSize > atr * 0.12) {
        let mitigated = false;
        let retested = false;
        for (let k = i + 2; k < bars.length; k++) {
          if (bars[k].high >= bottom && bars[k].high <= top) retested = true;
          if (bars[k].close > top) {
            mitigated = true;
            break;
          }
        }
        const atrRatio = atr > 0 ? Math.min(2.2, gapSize / atr) : 0.5;
        const recencyBonus = Math.max(0, 30 - (bars.length - 1 - i));
        const bodyImpulse = Math.abs(mid.close - mid.open) / Math.max(atr, 1e-6);
        const quality = Math.min(
          100,
          Math.round(38 + atrRatio * 22 + Math.min(20, bodyImpulse * 12) + recencyBonus * 0.6 + (retested && !mitigated ? 8 : 0))
        );
        if (!mitigated || latest.close <= top * 1.004) {
          out.push({
            direction: 'SHORT',
            top,
            bottom,
            barIndex: i,
            time: mid.time,
            timestamp: mid.timestamp,
            mitigated,
            retested,
            quality,
          });
        }
      }
    }
  }
  return out;
}

interface DetectedOrderBlock {
  direction: TradeDirection;
  top: number;
  bottom: number;
  barIndex: number;
  mitigated: boolean;
}

function detectOrderBlocks(bars: OhlcvBar[], atr: number): DetectedOrderBlock[] {
  const obs: DetectedOrderBlock[] = [];
  if (bars.length < 12) return obs;
  const start = Math.max(1, bars.length - 96);
  for (let i = bars.length - 3; i >= start; i--) {
    const ob = bars[i];
    const imp1 = bars[i + 1];
    const imp2 = bars[i + 2];

    // Bullish OB: Bearish candle followed by bullish expansion clearing ob.high within 1-2 bars
    if (ob.close < ob.open && Math.max(imp1.close, imp2.close) > ob.high + atr * 0.2) {
      let mitigated = false;
      for (let k = i + 2; k < bars.length; k++) {
        if (bars[k].close < ob.low) {
          mitigated = true;
          break;
        }
      }
      if (!mitigated) {
        obs.push({ direction: 'LONG', top: ob.high, bottom: ob.low, barIndex: i, mitigated: false });
      }
    }

    // Bearish OB: Bullish candle followed by bearish expansion clearing ob.low within 1-2 bars
    if (ob.close > ob.open && Math.min(imp1.close, imp2.close) < ob.low - atr * 0.2) {
      let mitigated = false;
      for (let k = i + 2; k < bars.length; k++) {
        if (bars[k].close > ob.high) {
          mitigated = true;
          break;
        }
      }
      if (!mitigated) {
        obs.push({ direction: 'SHORT', top: ob.high, bottom: ob.low, barIndex: i, mitigated: false });
      }
    }
  }
  return obs;
}

function evaluateInstrumentDirection(
  inst: GlobalInstrumentFeedItem,
  direction: TradeDirection
): Omit<GlobalOpportunity, 'rank'> {
  const d1 = inst.candles['1d'] ?? [];
  const h1 = inst.candles['1h'] ?? [];
  const m15 = inst.candles['15m'] ?? [];
  const primary = m15.length >= 25 ? m15 : h1.length >= 25 ? h1 : d1;
  const price = inst.price || primary[primary.length - 1]?.close || 0;
  const atr = calcAtr(primary, 14) || Math.max(price * 0.005, 1e-5);
  const latestBar = primary[primary.length - 1];
  const signalTimestampMs = latestBar?.timestamp || inst.candleTimestamp || inst.fetchedAt;
  const signalTimestamp = new Date(signalTimestampMs).toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  // 1. MTF Bias Analysis (1D, 1H, 15M)
  const d1Struct = evaluateTimeframeTrend(d1);
  const h1Struct = evaluateTimeframeTrend(h1);
  const m15Struct = evaluateTimeframeTrend(primary);
  const expectedBias: MarketBias = direction === 'LONG' ? 'BULLISH' : 'BEARISH';
  const alignedCount =
    (d1Struct.bias === expectedBias ? 1 : 0) +
    (h1Struct.bias === expectedBias ? 1 : 0) +
    (m15Struct.bias === expectedBias ? 1 : 0);

  // 2. CRT (Candle Range Theory) Liquidity Purge & Reclaim check across Daily & 1H reference candles
  let crtConfirmed = false;
  let crtDeveloping = false;
  let crtFailed = false;
  let crtStatus = 'Inside Prior Range';

  const checkCrtSweepOnSeries = (series: OhlcvBar[], label: string) => {
    if (series.length < 4) return;
    // Strictly forward-in-time M1 -> M2 pairs:
    // Completed pair: M1 = len-3, M2 = len-2; Live pair: M1 = len-2, M2 = len-1
    const pairs: Array<{ m1: OhlcvBar; m2: OhlcvBar; isLive: boolean }> = [
      { m1: series[series.length - 3], m2: series[series.length - 2], isLive: false },
      { m1: series[series.length - 2], m2: series[series.length - 1], isLive: true },
    ];
    for (const { m1, m2, isLive } of pairs) {
      const sweptLow = m2.low < m1.low;
      const sweptHigh = m2.high > m1.high;
      if (sweptLow && sweptHigh) continue; // Double sweep invalidates CRT direction

      if (direction === 'LONG' && sweptLow) {
        const reclaimed = m2.close >= m1.low && m2.close <= m1.high;
        const stillHolding = !latestBar || latestBar.close >= m2.low - atr * 0.1;
        if (!isLive && reclaimed && stillHolding) {
          crtConfirmed = true;
          crtStatus = `${label} SSL Purge & Reclaim`;
          return;
        }
        if (isLive && reclaimed && stillHolding) {
          crtDeveloping = true;
          crtStatus = `${label} Developing SSL Reclaim`;
        } else if (!isLive && latestBar && latestBar.close < m2.low) {
          crtFailed = true;
          crtStatus = `${label} Low Broken`;
        } else if (isLive) {
          crtDeveloping = true;
          crtStatus = `${label} Sweeping Range Low`;
        }
      } else if (direction === 'SHORT' && sweptHigh) {
        const reclaimed = m2.close >= m1.low && m2.close <= m1.high;
        const stillHolding = !latestBar || latestBar.close <= m2.high + atr * 0.1;
        if (!isLive && reclaimed && stillHolding) {
          crtConfirmed = true;
          crtStatus = `${label} BSL Purge & Reclaim`;
          return;
        }
        if (isLive && reclaimed && stillHolding) {
          crtDeveloping = true;
          crtStatus = `${label} Developing BSL Reclaim`;
        } else if (!isLive && latestBar && latestBar.close > m2.high) {
          crtFailed = true;
          crtStatus = `${label} High Broken`;
        } else if (isLive) {
          crtDeveloping = true;
          crtStatus = `${label} Sweeping Range High`;
        }
      }
    }
  };

  checkCrtSweepOnSeries(d1, '1D CRT');
  if (!crtConfirmed) checkCrtSweepOnSeries(h1, '1H CRT');

  // 3. LTF Liquidity Sweep & Swing Structure (BOS, CHoCH, MSS)
  const pivots = findSwingPivots(primary.slice(0, -1), 2);
  const swingHighs = pivots.filter((p) => p.type === 'HIGH');
  const swingLows = pivots.filter((p) => p.type === 'LOW');
  const recentBars = primary.slice(-6);

  let liquiditySweepConfirmed = crtConfirmed;
  let liquiditySweepStatus = crtConfirmed ? crtStatus : 'No Sweep';

  if (direction === 'LONG' && swingLows.length > 0) {
    const keyLow = swingLows[swingLows.length - 1];
    if (recentBars.some((b) => b.low < keyLow.price && b.close > keyLow.price)) {
      liquiditySweepConfirmed = true;
      liquiditySweepStatus = '15M SSL Sweep';
    }
  } else if (direction === 'SHORT' && swingHighs.length > 0) {
    const keyHigh = swingHighs[swingHighs.length - 1];
    if (recentBars.some((b) => b.high > keyHigh.price && b.close < keyHigh.price)) {
      liquiditySweepConfirmed = true;
      liquiditySweepStatus = '15M BSL Sweep';
    }
  }

  // MSS / BOS / CHoCH detection
  const fvgs = detectRecentFvgs(primary, atr).filter((f) => f.direction === direction);
  const activeFvg = fvgs.find((f) => !f.mitigated) ?? fvgs[0] ?? null;
  const orderBlocks = detectOrderBlocks(primary, atr).filter((o) => o.direction === direction);
  const activeOb = orderBlocks[0] ?? null;

  let bosConfirmed = m15Struct.bias === expectedBias && m15Struct.bos;
  let chochConfirmed = m15Struct.bias === expectedBias && m15Struct.choch;
  let mssConfirmed = false;
  let oppositeInvalidated = false;
  const structureWindow = crtConfirmed ? primary.slice(-48) : primary.slice(-14);

  if (direction === 'LONG' && swingHighs.length > 0) {
    const lastSwingH = swingHighs[swingHighs.length - 1];
    const brokeUp = structureWindow.some((b) => b.close > lastSwingH.price);
    if (brokeUp || bosConfirmed) {
      bosConfirmed = true;
      if ((activeFvg && !activeFvg.mitigated) || (crtConfirmed && activeOb)) {
        mssConfirmed = true;
      }
      if (h1Struct.bias === 'BEARISH') chochConfirmed = true;
    }
    if (swingLows.length > 0 && latestBar && latestBar.close < swingLows[swingLows.length - 1].price - atr * 0.25 && crtFailed) {
      oppositeInvalidated = true;
    }
  } else if (direction === 'SHORT' && swingLows.length > 0) {
    const lastSwingL = swingLows[swingLows.length - 1];
    const brokeDown = structureWindow.some((b) => b.close < lastSwingL.price);
    if (brokeDown || bosConfirmed) {
      bosConfirmed = true;
      if ((activeFvg && !activeFvg.mitigated) || (crtConfirmed && activeOb)) {
        mssConfirmed = true;
      }
      if (h1Struct.bias === 'BULLISH') chochConfirmed = true;
    }
    if (swingHighs.length > 0 && latestBar && latestBar.close > swingHighs[swingHighs.length - 1].price + atr * 0.25 && crtFailed) {
      oppositeInvalidated = true;
    }
  }

  const smcStatusParts: string[] = [];
  if (mssConfirmed) smcStatusParts.push('MSS');
  if (bosConfirmed) smcStatusParts.push('BOS');
  if (chochConfirmed) smcStatusParts.push('CHoCH');
  const smcStatus = smcStatusParts.length > 0 ? smcStatusParts.join(' + ') : m15Struct.bias === expectedBias ? 'Trend Aligned' : 'Consolidation';

  // 4. Dealing Range Premium & Discount
  const dealingWindow = primary.slice(-60);
  const rangeHigh = Math.max(...dealingWindow.map((b) => b.high));
  const rangeLow = Math.min(...dealingWindow.map((b) => b.low));
  const span = Math.max(1e-6, rangeHigh - rangeLow);
  const pct = Math.min(100, Math.max(0, ((price - rangeLow) / span) * 100));
  const premiumDiscountStatus: GlobalOpportunity['premiumDiscountStatus'] =
    pct <= 25 ? 'DEEP_DISCOUNT' : pct < 48 ? 'DISCOUNT' : pct <= 52 ? 'EQUILIBRIUM' : pct < 75 ? 'PREMIUM' : 'DEEP_PREMIUM';

  // 5. Order Blocks, Advance OB & IDM (Inducement)
  const orderBlockStatus = activeOb
    ? `${direction === 'LONG' ? 'Demand OB' : 'Supply OB'} (${activeOb.bottom.toFixed(inst.decimals)}–${activeOb.top.toFixed(inst.decimals)})`
    : 'No Active OB';

  let advanceObZone: { top: number; bottom: number } | null = null;
  if (activeOb && primary[activeOb.barIndex]) {
    const b = primary[activeOb.barIndex];
    const bLow = Math.min(b.open, b.close);
    const bHigh = Math.max(b.open, b.close);
    const bSpan = Math.max(1e-6, b.high - b.low);
    const useBody = bHigh - bLow >= bSpan * 0.3;
    advanceObZone = {
      top: Number((useBody ? bHigh : activeOb.top).toFixed(inst.decimals)),
      bottom: Number((useBody ? bLow : activeOb.bottom).toFixed(inst.decimals)),
    };
  }

  let idmLevel: number | null = null;
  let idmSwept = false;
  let idmStatus = 'No IDM';
  const idmLookbackStart = Math.max(2, primary.length - 48);
  const zoneFloor = activeOb?.bottom ?? activeFvg?.bottom ?? rangeLow;
  const zoneCeil = activeOb?.top ?? activeFvg?.top ?? rangeHigh;
  for (let i = idmLookbackStart; i < primary.length - 2; i++) {
    const prev = primary[i - 1];
    const cur = primary[i];
    const next = primary[i + 1];
    if (direction === 'LONG' && cur.low < prev.low && cur.low <= next.low && cur.low > zoneFloor) {
      idmLevel = Number(cur.low.toFixed(inst.decimals));
      const swept = primary.slice(i + 1).some((x) => x.low < cur.low && x.close >= zoneFloor);
      if (swept) {
        idmSwept = true;
        idmStatus = `IDM Swept @ ${idmLevel.toFixed(inst.decimals)}`;
        break;
      } else {
        idmStatus = `IDM Resting @ ${idmLevel.toFixed(inst.decimals)}`;
      }
    } else if (direction === 'SHORT' && cur.high > prev.high && cur.high >= next.high && cur.high < zoneCeil) {
      idmLevel = Number(cur.high.toFixed(inst.decimals));
      const swept = primary.slice(i + 1).some((x) => x.high > cur.high && x.close <= zoneCeil);
      if (swept) {
        idmSwept = true;
        idmStatus = `IDM Swept @ ${idmLevel.toFixed(inst.decimals)}`;
        break;
      } else {
        idmStatus = `IDM Resting @ ${idmLevel.toFixed(inst.decimals)}`;
      }
    }
  }

  const supplyDemandZone =
    direction === 'LONG'
      ? activeOb
        ? `Demand Zone @ ${activeOb.top.toFixed(inst.decimals)}`
        : pct < 50
        ? `Discount Demand (${pct.toFixed(0)}%)`
        : `Mid-Range (${pct.toFixed(0)}%)`
      : activeOb
      ? `Supply Zone @ ${activeOb.bottom.toFixed(inst.decimals)}`
      : pct > 50
      ? `Premium Supply (${pct.toFixed(0)}%)`
      : `Mid-Range (${pct.toFixed(0)}%)`;

  // 6. Entry Zone & Retest Proximity + Stop Loss & Targets 1, 2, 3
  const fvgMid = activeFvg ? (activeFvg.top + activeFvg.bottom) / 2 : null;
  const obMid = activeOb ? (activeOb.top + activeOb.bottom) / 2 : null;
  const discountPremiumOk =
    direction === 'LONG' ? pct <= 65 : pct >= 35;

  // When price is extended away from discount/premium, prefer deeper institutional Demand/Supply OB for pullback retest
  const preferDeeperOb =
    !discountPremiumOk &&
    obMid !== null &&
    (fvgMid === null || (direction === 'LONG' ? obMid < fvgMid : obMid > fvgMid));

  const entryPriceRaw = preferDeeperOb ? (obMid as number) : (fvgMid ?? obMid ?? price);
  const entryZoneTop = preferDeeperOb && activeOb ? activeOb.top : activeFvg ? activeFvg.top : activeOb ? activeOb.top : price + atr * 0.25;
  const entryZoneBottom = preferDeeperOb && activeOb ? activeOb.bottom : activeFvg ? activeFvg.bottom : activeOb ? activeOb.bottom : price - atr * 0.25;

  const insideOrTouchingEntryZone =
    (price >= entryZoneBottom - atr * 0.35 && price <= entryZoneTop + atr * 0.35) ||
    Math.abs(price - entryPriceRaw) <= atr * 0.45;

  const entryPrice = Number((insideOrTouchingEntryZone && discountPremiumOk ? price : entryPriceRaw).toFixed(inst.decimals));
  const recentSwingLow = swingLows.length > 0 ? swingLows[swingLows.length - 1].price : rangeLow;
  const recentSwingHigh = swingHighs.length > 0 ? swingHighs[swingHighs.length - 1].price : rangeHigh;

  let stopLossRaw =
    direction === 'LONG'
      ? Math.min(entryPrice - atr * 1.15, (activeOb?.bottom ?? entryPrice) - atr * 0.4, recentSwingLow - atr * 0.25)
      : Math.max(entryPrice + atr * 1.15, (activeOb?.top ?? entryPrice) + atr * 0.4, recentSwingHigh + atr * 0.25);

  // Guard tight / over-wide SL between 0.8*ATR and 2.8*ATR
  const rawRisk = Math.abs(entryPrice - stopLossRaw);
  const clampedRisk = Math.min(atr * 2.8, Math.max(atr * 0.85, rawRisk));
  stopLossRaw = direction === 'LONG' ? entryPrice - clampedRisk : entryPrice + clampedRisk;

  const riskDist = Math.abs(entryPrice - stopLossRaw);
  const target1 = Number((direction === 'LONG' ? entryPrice + riskDist * 1.5 : entryPrice - riskDist * 1.5).toFixed(inst.decimals));
  const target2 = Number((direction === 'LONG' ? entryPrice + riskDist * 2.5 : entryPrice - riskDist * 2.5).toFixed(inst.decimals));
  const target3 = Number((direction === 'LONG' ? entryPrice + riskDist * 4.0 : entryPrice - riskDist * 4.0).toFixed(inst.decimals));
  const stopLoss = Number(stopLossRaw.toFixed(inst.decimals));
  const riskRewardRatio = Number((Math.abs(target2 - entryPrice) / Math.max(riskDist, 1e-9)).toFixed(2));

  // 7. Strict Classification (A: ENTRY_READY, B: WAITING_FOR_RETEST, C: DEVELOPING_SETUP, D: INVALIDATED)
  const hasCoreTrigger = (crtConfirmed || liquiditySweepConfirmed) && (mssConfirmed || bosConfirmed || chochConfirmed);
  const hasZone = Boolean((activeFvg && !activeFvg.mitigated) || activeOb);
  const thesisBroken =
    oppositeInvalidated ||
    (direction === 'LONG' && price < stopLoss) ||
    (direction === 'SHORT' && price > stopLoss);

  let classification: OpportunityClassification = 'DEVELOPING_SETUP';
  let invalidationReason: string | null = null;

  if (thesisBroken) {
    classification = 'INVALIDATED';
    invalidationReason = oppositeInvalidated
      ? 'Opposite structure break invalidated original CRT sweep thesis'
      : `Price breached stop invalidation level (${stopLoss})`;
  } else if (
    hasCoreTrigger &&
    hasZone &&
    alignedCount >= 2 &&
    h1Struct.bias === expectedBias &&
    discountPremiumOk &&
    insideOrTouchingEntryZone
  ) {
    classification = 'ENTRY_READY';
  } else if (hasCoreTrigger && hasZone && alignedCount >= 1 && (discountPremiumOk || (crtConfirmed && mssConfirmed))) {
    classification = 'WAITING_FOR_RETEST';
  } else {
    classification = 'DEVELOPING_SETUP';
  }

  // Confirmed Setup Gate: NEVER rank unconfirmed or 0-MTF-alignment counter-trend setup above confirmed
  const isConfirmed =
    (classification === 'ENTRY_READY' || classification === 'WAITING_FOR_RETEST') &&
    alignedCount >= 1 &&
    (crtConfirmed || liquiditySweepConfirmed) &&
    (mssConfirmed || bosConfirmed) &&
    hasZone;

  // 8. Exact 8-Pillar Ranking Breakdown
  const crtScore = crtConfirmed ? 100 : crtDeveloping ? 58 : crtFailed ? 10 : 25;
  const sweepScore = liquiditySweepConfirmed ? 100 : crtDeveloping ? 50 : 20;
  const mssScore = mssConfirmed ? 100 : bosConfirmed ? 72 : chochConfirmed ? 65 : 22;
  const fvgScore = activeFvg ? (activeFvg.mitigated ? 25 : activeFvg.quality) : 15;
  const obScore = activeOb ? (activeFvg ? 95 : 78) : 20;
  const mtfScore = alignedCount === 3 ? 100 : alignedCount === 2 ? 72 : alignedCount === 1 ? 42 : 15;
  const rrScore = Math.min(100, Math.round((riskRewardRatio / 3.0) * 100));
  const dataQual = inst.dataQualityScore;

  const rankingBreakdown: RankingBreakdown = {
    crtConfirmation: crtScore,
    liquiditySweep: sweepScore,
    mssConfirmation: mssScore,
    fvgQuality: fvgScore,
    orderBlockConfluence: obScore,
    mtfAlignment: mtfScore,
    riskRewardScore: rrScore,
    dataQuality: dataQual,
  };

  const confluenceScore = Math.round(
    crtScore * 0.18 +
      sweepScore * 0.15 +
      mssScore * 0.15 +
      fvgScore * 0.13 +
      obScore * 0.12 +
      mtfScore * 0.11 +
      rrScore * 0.08 +
      dataQual * 0.08
  );

  const algoTags: string[] = [];
  if (crtConfirmed) algoTags.push('CRT Sweep');
  if (mssConfirmed) algoTags.push('MSS');
  else if (bosConfirmed) algoTags.push('BOS');
  if (idmSwept) algoTags.push('IDM✓');
  if (activeFvg && !activeFvg.mitigated) algoTags.push('FVG');
  if (activeOb) algoTags.push('OB');
  const algorithmName = algoTags.length > 0 ? algoTags.join(' + ') : 'SMC Structure Scan';

  const marketBias: MarketBias =
    alignedCount >= 2 ? expectedBias : d1Struct.bias !== 'NEUTRAL' ? d1Struct.bias : h1Struct.bias;

  const fvgStatus = activeFvg
    ? activeFvg.mitigated
      ? 'Mitigated FVG'
      : activeFvg.retested || insideOrTouchingEntryZone
      ? `Retesting FVG (Q${activeFvg.quality})`
      : `Unmitigated FVG (Q${activeFvg.quality})`
    : 'No Active FVG';

  return {
    id: `${inst.symbol}-${direction}`,
    symbol: inst.symbol,
    name: inst.name,
    category: inst.category,
    decimals: inst.decimals,
    price,
    changePercent: inst.changePercent,
    direction,
    marketBias,
    algorithmName,
    classification,
    isConfirmed,
    confluenceScore,
    entryPrice,
    stopLoss,
    target1,
    target2,
    target3,
    riskRewardRatio,
    signalTimestamp,
    signalTimestampMs,
    crtStatus,
    crtConfirmed,
    liquiditySweepStatus,
    liquiditySweepConfirmed,
    smcStatus,
    bosConfirmed,
    chochConfirmed,
    mssConfirmed,
    idmStatus,
    idmSwept,
    idmLevel,
    fvgStatus,
    fvgZone: activeFvg
      ? {
          top: Number(activeFvg.top.toFixed(inst.decimals)),
          bottom: Number(activeFvg.bottom.toFixed(inst.decimals)),
          quality: activeFvg.quality,
          retested: activeFvg.retested || insideOrTouchingEntryZone,
        }
      : null,
    orderBlockStatus,
    orderBlockZone: activeOb
      ? { top: Number(activeOb.top.toFixed(inst.decimals)), bottom: Number(activeOb.bottom.toFixed(inst.decimals)) }
      : null,
    advanceObZone,
    supplyDemandZone,
    premiumDiscountStatus,
    premiumDiscountPct: Number(pct.toFixed(1)),
    mtfBias: {
      d1: d1Struct.bias,
      h1: h1Struct.bias,
      m15: m15Struct.bias,
      alignedCount,
    },
    rankingBreakdown,
    isFreshLive: inst.isFreshLive,
    sessionOpen: inst.sessionOpen,
    sessionLabel: inst.sessionLabel,
    feedSource: inst.feedSource,
    dataAgeMs: inst.dataAgeMs,
    candleTimestamp: inst.candleTimestamp,
    dataQualityScore: inst.dataQualityScore,
    invalidationReason,
  };
}

const CLASSIFICATION_PRIORITY: Record<OpportunityClassification, number> = {
  ENTRY_READY: 3,
  WAITING_FOR_RETEST: 2,
  DEVELOPING_SETUP: 1,
  INVALIDATED: 0,
};

export function scanAndRankGlobalMarkets(feed: GlobalFeedResponse): {
  watchlist: GlobalOpportunity[];
  allDirectionSetups: GlobalOpportunity[];
  top5Opportunities: GlobalOpportunity[];
  bullishSetups: GlobalOpportunity[];
  bearishSetups: GlobalOpportunity[];
  marketStrength: CategoryStrengthItem[];
} {
  const allCandidates: GlobalOpportunity[] = [];
  const watchlistBest: GlobalOpportunity[] = [];

  for (const inst of feed.instruments) {
    const longSetup = evaluateInstrumentDirection(inst, 'LONG');
    const shortSetup = evaluateInstrumentDirection(inst, 'SHORT');

    const pickScore = (s: Omit<GlobalOpportunity, 'rank'>) =>
      (s.isConfirmed ? 1000 : 0) + CLASSIFICATION_PRIORITY[s.classification] * 200 + s.confluenceScore;

    const best = pickScore(longSetup) >= pickScore(shortSetup) ? longSetup : shortSetup;
    watchlistBest.push({ ...best, rank: 0 });
    allCandidates.push({ ...longSetup, rank: 0 }, { ...shortSetup, rank: 0 });
  }

  // Strict Comparator: NEVER rank an unconfirmed setup above a confirmed setup solely by numerical score
  const rankComparator = (a: GlobalOpportunity, b: GlobalOpportunity) => {
    if (a.isConfirmed !== b.isConfirmed) return a.isConfirmed ? -1 : 1;
    if (a.classification === 'INVALIDATED' && b.classification !== 'INVALIDATED') return 1;
    if (b.classification === 'INVALIDATED' && a.classification !== 'INVALIDATED') return -1;
    if (a.isConfirmed && b.isConfirmed && a.classification !== b.classification) {
      return CLASSIFICATION_PRIORITY[b.classification] - CLASSIFICATION_PRIORITY[a.classification];
    }
    if (b.confluenceScore !== a.confluenceScore) return b.confluenceScore - a.confluenceScore;
    return b.rankingBreakdown.dataQuality - a.rankingBreakdown.dataQuality;
  };

  // Deduplicate top ranking so each instrument takes its single strongest setup in Top 5
  const rankedWatchlist = [...watchlistBest].sort(rankComparator).map((item, idx) => ({
    ...item,
    rank: idx + 1,
  }));

  const top5Opportunities = rankedWatchlist.slice(0, 5);
  const bullishSetups = allCandidates
    .filter((s) => s.direction === 'LONG' && s.classification !== 'INVALIDATED')
    .sort(rankComparator);
  const bearishSetups = allCandidates
    .filter((s) => s.direction === 'SHORT' && s.classification !== 'INVALIDATED')
    .sort(rankComparator);

  const CATEGORIES: Array<{ cat: GlobalAssetCategory; label: string }> = [
    { cat: 'Cryptocurrency', label: 'Crypto Market Strength' },
    { cat: 'Forex', label: 'Forex Market Strength' },
    { cat: 'Gold and Silver', label: 'Gold / Silver Strength' },
    { cat: 'Global Indices', label: 'Global Index Strength' },
  ];

  const marketStrength: CategoryStrengthItem[] = CATEGORIES.map(({ cat, label }) => {
    const members = watchlistBest.filter((w) => w.category === cat);
    if (members.length === 0) {
      return {
        category: cat,
        displayLabel: label,
        bias: 'NEUTRAL',
        score: 0,
        bullishCount: 0,
        bearishCount: 0,
        neutralCount: 0,
        avgChangePercent: 0,
        summary: 'No instruments configured',
      };
    }

    let scoreSum = 0;
    let bull = 0;
    let bear = 0;
    let neut = 0;
    let chgSum = 0;

    for (const m of members) {
      chgSum += m.changePercent;
      const mtfScore =
        (m.mtfBias.d1 === 'BULLISH' ? 35 : m.mtfBias.d1 === 'BEARISH' ? -35 : 0) +
        (m.mtfBias.h1 === 'BULLISH' ? 30 : m.mtfBias.h1 === 'BEARISH' ? -30 : 0) +
        (m.mtfBias.m15 === 'BULLISH' ? 20 : m.mtfBias.m15 === 'BEARISH' ? -20 : 0) +
        Math.max(-15, Math.min(15, m.changePercent * 3));
      scoreSum += mtfScore;

      if (mtfScore >= 20) bull++;
      else if (mtfScore <= -20) bear++;
      else neut++;
    }

    const avgScore = Math.round(scoreSum / members.length);
    const avgChg = Number((chgSum / members.length).toFixed(2));
    const bias: MarketBias = avgScore >= 18 ? 'BULLISH' : avgScore <= -18 ? 'BEARISH' : 'NEUTRAL';

    return {
      category: cat,
      displayLabel: label,
      bias,
      score: Math.max(-100, Math.min(100, avgScore)),
      bullishCount: bull,
      bearishCount: bear,
      neutralCount: neut,
      avgChangePercent: avgChg,
      summary: `${bull} Bull · ${bear} Bear · Avg ${avgChg >= 0 ? '+' : ''}${avgChg}%`,
    };
  });

  return {
    watchlist: rankedWatchlist,
    allDirectionSetups: [...allCandidates].sort(rankComparator),
    top5Opportunities,
    bullishSetups,
    bearishSetups,
    marketStrength,
  };
}

export function extractNewDeduplicatedAlerts(
  setups: GlobalOpportunity[],
  config: GlobalAlertConfig,
  seenKeys: Set<string>
): GlobalAlertEvent[] {
  const events: GlobalAlertEvent[] = [];
  const now = Date.now();
  const timeLabel = new Date(now).toLocaleTimeString('en-US', { hour12: false });

  for (const s of setups) {
    const anchor = s.candleTimestamp || Math.floor(s.signalTimestampMs / 60000);
    const emit = (type: GlobalAlertType, title: string, message: string) => {
      if (!config[type]) return;
      const dedupKey = `${s.symbol}|${type}|${s.direction}|${anchor}`;
      if (seenKeys.has(dedupKey)) return;
      seenKeys.add(dedupKey);
      events.push({
        id: `ALT-${now}-${s.symbol}-${type}-${Math.random().toString(36).slice(2, 6)}`,
        dedupKey,
        type,
        symbol: s.symbol,
        category: s.category,
        direction: s.direction,
        title,
        message,
        price: s.price,
        confluenceScore: s.confluenceScore,
        timestampMs: now,
        timestampLabel: timeLabel,
      });
    };

    if (s.crtConfirmed) {
      emit('NEW_CRT_SETUP', `New CRT Setup · ${s.symbol}`, `${s.crtStatus} (${s.direction}) @ ${s.price}`);
    }
    if (s.liquiditySweepConfirmed) {
      emit('LIQUIDITY_SWEEP', `Liquidity Sweep · ${s.symbol}`, `${s.liquiditySweepStatus} detected (${s.direction})`);
    }
    if (s.mssConfirmed) {
      emit('MSS_CONFIRMATION', `MSS Confirmed · ${s.symbol}`, `${s.smcStatus} displacement aligned ${s.direction}`);
    }
    if (s.fvgZone && !s.fvgStatus.startsWith('Mitigated')) {
      emit(
        'NEW_FVG',
        `New FVG · ${s.symbol}`,
        `${s.direction} FVG ${s.fvgZone.bottom}–${s.fvgZone.top} (Quality ${s.fvgZone.quality})`
      );
      if (s.fvgZone.retested) {
        emit(
          'FVG_RETEST',
          `FVG Retest · ${s.symbol}`,
          `Price retesting ${s.direction} FVG zone (${s.fvgZone.bottom}–${s.fvgZone.top})`
        );
      }
    }
    if (s.classification === 'ENTRY_READY') {
      if (s.direction === 'LONG') {
        emit('LONG_ENTRY_READY', `LONG Entry Ready · ${s.symbol}`, `Score ${s.confluenceScore}/100 · Entry ${s.entryPrice} · SL ${s.stopLoss}`);
      } else {
        emit('SHORT_ENTRY_READY', `SHORT Entry Ready · ${s.symbol}`, `Score ${s.confluenceScore}/100 · Entry ${s.entryPrice} · SL ${s.stopLoss}`);
      }
    }
    if (s.classification === 'INVALIDATED' && s.invalidationReason) {
      emit('SETUP_INVALIDATION', `Setup Invalidated · ${s.symbol}`, s.invalidationReason);
    }
  }

  return events;
}

export function updatePaperTradesFromPrices(
  trades: GlobalPaperTrade[],
  watchlist: GlobalOpportunity[]
): { nextTrades: GlobalPaperTrade[]; updated: boolean } {
  const priceMap = new Map(watchlist.map((w) => [w.symbol, w]));
  let updated = false;
  const now = Date.now();

  const nextTrades = trades.map((t) => {
    if (t.status !== 'OPEN') return t;
    const w = priceMap.get(t.symbol);
    if (!w || !w.isFreshLive || w.price <= 0) return t;

    const livePrice = w.price;
    const isLong = t.direction === 'LONG';
    const dir = isLong ? 1 : -1;
    const initialSl = t.initialStopLoss && t.initialStopLoss > 0 ? t.initialStopLoss : t.stopLoss;
    const step = Math.pow(10, -(t.decimals || 2));
    const baseRisk = Math.max(step, Math.abs(t.entryPrice - initialSl));
    const prevPeak = t.peakPrice && t.peakPrice > 0 ? t.peakPrice : t.entryPrice;
    const nextPeak = isLong ? Math.max(prevPeak, livePrice) : Math.min(prevPeak, livePrice);
    const peakProfit = (nextPeak - t.entryPrice) * dir;
    const peakR = peakProfit / baseRisk;

    let rawCandidate = t.stopLoss;
    if (peakR >= 2.2) {
      rawCandidate = t.entryPrice + dir * peakProfit * 0.72;
    } else if (peakR >= 1.35) {
      rawCandidate = t.entryPrice + dir * peakProfit * 0.5;
    } else if (peakR >= 0.75) {
      rawCandidate = t.entryPrice + dir * baseRisk * 0.12;
    }
    const roundedCand = Number(rawCandidate.toFixed(t.decimals || 2));
    const nextSl = isLong ? Math.max(t.stopLoss, roundedCand) : Math.min(t.stopLoss, roundedCand);
    const lockedR = ((nextSl - t.entryPrice) * dir) / baseRisk;
    const trailingStage: 'NONE' | 'BREAKEVEN' | 'TRAILING' | 'RUNNER' =
      lockedR >= 1.2 ? 'RUNNER' : lockedR >= 0.35 ? 'TRAILING' : lockedR >= 0.05 ? 'BREAKEVEN' : 'NONE';
    const trailingSlActive = trailingStage !== 'NONE';

    const pnlPerUnit = (livePrice - t.entryPrice) * dir;
    const mtmUsd = Number((pnlPerUnit * t.units).toFixed(2));

    const hitSl = isLong ? livePrice <= nextSl : livePrice >= nextSl;
    const hitT3 = isLong ? livePrice >= t.target3 : livePrice <= t.target3;
    const hitT2 = isLong ? livePrice >= t.target2 : livePrice <= t.target2;

    if (hitSl) {
      updated = true;
      const realized = Number((((nextSl - t.entryPrice) * dir) * t.units).toFixed(2));
      const exitStatus = realized > 0 && trailingSlActive ? ('TRAIL_SL_HIT' as const) : ('SL_HIT' as const);
      return {
        ...t,
        currentPrice: livePrice,
        initialStopLoss: initialSl,
        peakPrice: nextPeak,
        stopLoss: nextSl,
        trailingStage,
        trailingSlActive,
        unrealizedPnlUsd: 0,
        realizedPnlUsd: realized,
        status: exitStatus,
        closedAtMs: now,
      };
    }
    if (hitT3) {
      updated = true;
      const realized = Number((((t.target3 - t.entryPrice) * dir) * t.units).toFixed(2));
      return {
        ...t,
        currentPrice: livePrice,
        initialStopLoss: initialSl,
        peakPrice: nextPeak,
        stopLoss: nextSl,
        trailingStage,
        trailingSlActive,
        unrealizedPnlUsd: 0,
        realizedPnlUsd: realized,
        status: 'TARGET_3_HIT' as const,
        closedAtMs: now,
      };
    }
    if (hitT2) {
      updated = true;
      const realized = Number((((t.target2 - t.entryPrice) * dir) * t.units).toFixed(2));
      return {
        ...t,
        currentPrice: livePrice,
        initialStopLoss: initialSl,
        peakPrice: nextPeak,
        stopLoss: nextSl,
        trailingStage,
        trailingSlActive,
        unrealizedPnlUsd: 0,
        realizedPnlUsd: realized,
        status: 'TARGET_2_HIT' as const,
        closedAtMs: now,
      };
    }
    if (
      livePrice !== t.currentPrice ||
      mtmUsd !== t.unrealizedPnlUsd ||
      nextSl !== t.stopLoss ||
      nextPeak !== t.peakPrice
    ) {
      updated = true;
      return {
        ...t,
        currentPrice: livePrice,
        initialStopLoss: initialSl,
        peakPrice: nextPeak,
        stopLoss: nextSl,
        trailingStage,
        trailingSlActive,
        unrealizedPnlUsd: mtmUsd,
      };
    }
    return t;
  });

  return { nextTrades, updated };
}

export function computeHistoricalPerformance(trades: GlobalPaperTrade[]): GlobalHistoricalPerformance {
  const todayKey = new Date().toLocaleDateString('en-CA');
  const closed = trades.filter((t) => t.status !== 'OPEN');
  const open = trades.filter((t) => t.status === 'OPEN');

  const wins = closed.filter((t) => t.realizedPnlUsd > 0);
  const losses = closed.filter((t) => t.realizedPnlUsd <= 0);
  const grossWin = wins.reduce((s, t) => s + t.realizedPnlUsd, 0);
  const grossLoss = Math.abs(losses.reduce((s, t) => s + t.realizedPnlUsd, 0));

  const dailyRealizedPnlUsd = Number(
    closed
      .filter((t) => t.tradeDateKey === todayKey)
      .reduce((s, t) => s + t.realizedPnlUsd, 0)
      .toFixed(2)
  );
  const dailyUnrealizedPnlUsd = Number(open.reduce((s, t) => s + t.unrealizedPnlUsd, 0).toFixed(2));
  const dailyNetPnlUsd = Number((dailyRealizedPnlUsd + dailyUnrealizedPnlUsd).toFixed(2));
  const cumulativePnlUsd = Number(
    (closed.reduce((s, t) => s + t.realizedPnlUsd, 0) + dailyUnrealizedPnlUsd).toFixed(2)
  );

  return {
    totalClosed: closed.length,
    wins: wins.length,
    losses: losses.length,
    winRatePct: closed.length > 0 ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0,
    profitFactor: grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0,
    dailyRealizedPnlUsd,
    dailyUnrealizedPnlUsd,
    dailyNetPnlUsd,
    cumulativePnlUsd,
  };
}
