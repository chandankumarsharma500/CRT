import { ScannerBar } from './scanner5Service';
import {
  VegaStrategy,
  type LiveVegaOptionMetrics,
  type VegaOrderFlowComboSignal,
} from './vegaLogic';

export interface OptionBookLeg {
  ltp: number;
  change: number;
  oi: number;
  chgOi: number;
  volume: number;
  buyQty: number;
  sellQty: number;
  lastTradeQty: number;
}

export interface OptionBookRow {
  strike: number;
  call: OptionBookLeg;
  put: OptionBookLeg;
}

export interface OptionBookPayload {
  source: 'DHAN_LIVE' | 'EXCHANGE_LIVE' | 'NSE_LIVE' | 'UNAVAILABLE';
  symbol: string;
  spotPrice: number;
  spotChange?: number;
  spotChangePercent?: number;
  activeExpiry: string;
  pcr: number | null;
  totalCallOi: number;
  totalPutOi: number;
  totalCallOiChange?: number;
  totalPutOiChange?: number;
  rows: OptionBookRow[];
  timestamp: number;
}

export type OrderFlowState =
  | 'BIG_BUYER_ABSORPTION'
  | 'BIG_SELLER_ABSORPTION'
  | 'AGGRESSIVE_BUY_BREAKOUT'
  | 'AGGRESSIVE_SELL_BREAKDOWN'
  | 'BALANCED';

export interface DomLadderLevel {
  strike: number;
  isAtm: boolean;
  isNearSpot: boolean;
  passiveBidQty: number;
  passiveAskQty: number;
  bidDelta: number;
  askDelta: number;
  volume: number;
  volumeDelta: number;
  lastTradeQty: number;
  oiBias: number;
  callLtp: number;
  putLtp: number;
  imbRatio: number;
  imbSide: 'BUY' | 'SELL' | 'BALANCED';
  askRefills: number;
  bidRefills: number;
  wallTag: 'NONE' | 'BIG_SELLER_WALL' | 'BIG_BUYER_WALL' | 'THIN_LIQUIDITY';
}

export interface OrderFlowAnalysis {
  mode: 'EXCHANGE_DOM' | 'CANDLE_PRESSURE';
  sourceLabel: string;
  canonicalSymbol: string;
  activeExpiry: string;
  spotPrice: number;
  priceDeltaFromPrev: number;
  atmStrike: number;
  totalPassiveBid: number;
  totalPassiveAsk: number;
  bidPct: number;
  askPct: number;
  netImbalancePct: number;
  aggressiveVolDelta: number;
  orderFlowState: OrderFlowState;
  stateHeadline: string;
  setupVerdict: 'CONFIRMED' | 'CAUTION' | 'NEUTRAL';
  actionGuidance: string;
  topResistanceWall: { strike: number; qty: number; refills: number } | null;
  topSupportWall: { strike: number; qty: number; refills: number } | null;
  levels: DomLadderLevel[];
  vegaMetrics?: LiveVegaOptionMetrics | null;
  vegaFlowCombo?: VegaOrderFlowComboSignal | null;
  updatedAt: string;
}

export interface RefillTrackerMap {
  [strike: number]: { askRefills: number; bidRefills: number };
}

function inferStepFromRows(rows: OptionBookRow[], fallbackSpot: number): number {
  if (rows.length >= 2) {
    let minDiff = Infinity;
    for (let i = 1; i < rows.length; i++) {
      const d = Math.abs(rows[i].strike - rows[i - 1].strike);
      if (d > 0 && d < minDiff) minDiff = d;
    }
    if (Number.isFinite(minDiff) && minDiff > 0) return minDiff;
  }
  if (fallbackSpot >= 40000) return 100;
  if (fallbackSpot >= 15000) return 50;
  if (fallbackSpot >= 2000) return 20;
  if (fallbackSpot >= 500) return 10;
  return 5;
}

export function analyzeExchangeOrderFlow(
  current: OptionBookPayload,
  prev: OptionBookPayload | null,
  refillTracker: RefillTrackerMap,
  setupDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL'
): { analysis: OrderFlowAnalysis; nextRefills: RefillTrackerMap } {
  const step = inferStepFromRows(current.rows, current.spotPrice);
  const spot = current.spotPrice || 0;
  const atm = spot > 0 ? Math.round(spot / step) * step : 0;

  const sameBookPrev =
    prev &&
    prev.symbol === current.symbol &&
    prev.activeExpiry === current.activeExpiry &&
    prev.timestamp !== current.timestamp
      ? prev
      : null;

  const prevSpot = sameBookPrev?.spotPrice ?? spot;
  const priceDelta = Number((spot - prevSpot).toFixed(2));

  const prevRowMap = new Map<number, OptionBookRow>();
  if (sameBookPrev) {
    for (const r of sameBookPrev.rows) prevRowMap.set(r.strike, r);
  }

  // Filter ATM ± 6 strikes sorted highest at top (standard institutional DOM ladder)
  const nearRows = current.rows
    .filter((r) => atm === 0 || Math.abs(r.strike - atm) <= step * 6)
    .sort((a, b) => b.strike - a.strike);

  let totalBid = 0;
  let totalAsk = 0;
  let totalVolDelta = 0;
  const nextRefills: RefillTrackerMap = { ...refillTracker };

  const computed: DomLadderLevel[] = nearRows.map((r) => {
    // Combined Market Pressure at strike:
    // Bullish Limit Demand = CE buyers + PE writers/sellers bidding support
    // Bearish Limit Supply = CE sellers asking resistance + PE buyers hedging downside
    const passiveBidQty = Math.max(0, (r.call.buyQty || 0) + (r.put.sellQty || 0));
    const passiveAskQty = Math.max(0, (r.call.sellQty || 0) + (r.put.buyQty || 0));
    const volume = Math.max(0, (r.call.volume || 0) + (r.put.volume || 0));
    const lastTradeQty = Math.max(0, (r.call.lastTradeQty || 0) + (r.put.lastTradeQty || 0));
    const oiBias = (r.put.chgOi || 0) - (r.call.chgOi || 0);

    const prevRow = prevRowMap.get(r.strike);
    const prevBid = prevRow ? (prevRow.call.buyQty || 0) + (prevRow.put.sellQty || 0) : passiveBidQty;
    const prevAsk = prevRow ? (prevRow.call.sellQty || 0) + (prevRow.put.buyQty || 0) : passiveAskQty;
    const prevVol = prevRow ? (prevRow.call.volume || 0) + (prevRow.put.volume || 0) : volume;

    const bidDelta = sameBookPrev ? passiveBidQty - prevBid : 0;
    const askDelta = sameBookPrev ? passiveAskQty - prevAsk : 0;
    const volumeDelta = sameBookPrev ? Math.max(0, volume - prevVol) : 0;

    totalBid += passiveBidQty;
    totalAsk += passiveAskQty;
    totalVolDelta += volumeDelta;

    const isNearSpot = atm > 0 && Math.abs(r.strike - atm) <= step * 2;

    // Detect Refill / Iceberg Wall matching Limit-vs-Market principle:
    // Aggressive trades happening (volumeDelta > 0) while resting limit wall grows/refills and price is stuck!
    const existingRef = nextRefills[r.strike] || { askRefills: 0, bidRefills: 0 };
    let askRefills = existingRef.askRefills;
    let bidRefills = existingRef.bidRefills;

    if (sameBookPrev && volumeDelta > 0 && isNearSpot) {
      if (askDelta >= 0 && passiveAskQty >= passiveBidQty * 1.35 && priceDelta <= step * 0.1) {
        askRefills += 1;
      } else if (askDelta < -passiveAskQty * 0.25 && priceDelta > 0) {
        askRefills = Math.max(0, askRefills - 1);
      }

      if (bidDelta >= 0 && passiveBidQty >= passiveAskQty * 1.35 && priceDelta >= -step * 0.1) {
        bidRefills += 1;
      } else if (bidDelta < -passiveBidQty * 0.25 && priceDelta < 0) {
        bidRefills = Math.max(0, bidRefills - 1);
      }
    }
    nextRefills[r.strike] = { askRefills, bidRefills };

    const imbRatio =
      passiveBidQty > 0 && passiveAskQty > 0
        ? passiveBidQty >= passiveAskQty
          ? Number((passiveBidQty / passiveAskQty).toFixed(1))
          : Number((passiveAskQty / passiveBidQty).toFixed(1))
        : 0;
    const imbSide: 'BUY' | 'SELL' | 'BALANCED' =
      imbRatio >= 1.5 ? (passiveBidQty >= passiveAskQty ? 'BUY' : 'SELL') : 'BALANCED';

    let wallTag: DomLadderLevel['wallTag'] = 'NONE';
    if (imbSide === 'SELL' && (askRefills >= 1 || imbRatio >= 2.0)) {
      wallTag = 'BIG_SELLER_WALL';
    } else if (imbSide === 'BUY' && (bidRefills >= 1 || imbRatio >= 2.0)) {
      wallTag = 'BIG_BUYER_WALL';
    } else if (imbRatio > 0 && imbRatio < 1.15 && passiveBidQty + passiveAskQty < 50000) {
      wallTag = 'THIN_LIQUIDITY';
    }

    return {
      strike: r.strike,
      isAtm: r.strike === atm,
      isNearSpot,
      passiveBidQty,
      passiveAskQty,
      bidDelta,
      askDelta,
      volume,
      volumeDelta,
      lastTradeQty,
      oiBias,
      callLtp: r.call.ltp,
      putLtp: r.put.ltp,
      imbRatio,
      imbSide,
      askRefills,
      bidRefills,
      wallTag,
    };
  });

  const totalDepth = totalBid + totalAsk;
  const bidPct = totalDepth > 0 ? Number(((totalBid / totalDepth) * 100).toFixed(1)) : 50;
  const askPct = Number((100 - bidPct).toFixed(1));
  const netImbalancePct =
    totalDepth > 0 ? Number((((totalBid - totalAsk) / totalDepth) * 100).toFixed(1)) : 0;

  // Locate strongest Resting Resistance (Ask) above live spot and Support (Bid) below live spot
  const resWallCandidate =
    computed
      .filter((l) => (spot > 0 ? l.strike >= spot : atm === 0 || l.strike >= atm))
      .sort((a, b) => b.passiveAskQty - a.passiveAskQty)[0] ??
    computed
      .filter((l) => atm === 0 || l.strike >= atm)
      .sort((a, b) => b.passiveAskQty - a.passiveAskQty)[0];
  const supWallCandidate =
    computed
      .filter((l) => (spot > 0 ? l.strike <= spot : atm === 0 || l.strike <= atm))
      .sort((a, b) => b.passiveBidQty - a.passiveBidQty)[0] ??
    computed
      .filter((l) => atm === 0 || l.strike <= atm)
      .sort((a, b) => b.passiveBidQty - a.passiveBidQty)[0];

  const topResistanceWall = resWallCandidate
    ? {
        strike: resWallCandidate.strike,
        qty: resWallCandidate.passiveAskQty,
        refills: resWallCandidate.askRefills,
      }
    : null;
  const topSupportWall = supWallCandidate
    ? {
        strike: supWallCandidate.strike,
        qty: supWallCandidate.passiveBidQty,
        refills: supWallCandidate.bidRefills,
      }
    : null;

  const nearSellerWalls = computed.filter((l) => l.isNearSpot && l.wallTag === 'BIG_SELLER_WALL');
  const nearBuyerWalls = computed.filter((l) => l.isNearSpot && l.wallTag === 'BIG_BUYER_WALL');

  let orderFlowState: OrderFlowState = 'BALANCED';
  let stateHeadline = 'Balanced Order Book · Normal Two-Way Liquidity';

  if (nearSellerWalls.length > 0 && (netImbalancePct <= -12 || (priceDelta <= 0 && totalVolDelta > 0))) {
    orderFlowState = 'BIG_SELLER_ABSORPTION';
    stateHeadline = `Big Seller Limit Wall @ ${nearSellerWalls[0].strike} (Buys Absorbed · Price Stuck)`;
  } else if (nearBuyerWalls.length > 0 && (netImbalancePct >= 12 || (priceDelta >= 0 && totalVolDelta > 0))) {
    orderFlowState = 'BIG_BUYER_ABSORPTION';
    stateHeadline = `Big Buyer Limit Wall @ ${nearBuyerWalls[0].strike} (Sells Absorbed · Support Holding)`;
  } else if (netImbalancePct >= 14 || (priceDelta > 0 && netImbalancePct >= 6)) {
    orderFlowState = 'AGGRESSIVE_BUY_BREAKOUT';
    stateHeadline = 'Aggressive Demand > Resting Supply (+1 Tick Up Lift Active)';
  } else if (netImbalancePct <= -14 || (priceDelta < 0 && netImbalancePct <= -6)) {
    orderFlowState = 'AGGRESSIVE_SELL_BREAKDOWN';
    stateHeadline = 'Aggressive Supply > Resting Demand (Bid Exhaustion Active)';
  }

  let setupVerdict: OrderFlowAnalysis['setupVerdict'] = 'NEUTRAL';
  let actionGuidance =
    'FVG/OB retest candle par Bid/Ask imbalance check karein — jis taraf limit wall thin ho us taraf fast ticks milte hain.';

  if (setupDirection === 'BULLISH') {
    if (orderFlowState === 'BIG_BUYER_ABSORPTION' || orderFlowState === 'AGGRESSIVE_BUY_BREAKOUT') {
      setupVerdict = 'CONFIRMED';
      actionGuidance = `BUY CONFIRMED: Support (${topSupportWall?.strike ?? atm}) par passive buyers strong hain aur Ask thin hai — M3 FVG/OB retest par Long entry high-probability hai.`;
    } else if (orderFlowState === 'BIG_SELLER_ABSORPTION' || orderFlowState === 'AGGRESSIVE_SELL_BREAKDOWN') {
      setupVerdict = 'CAUTION';
      actionGuidance = `ABSORPTION WARNING: ₹${topResistanceWall?.strike ?? atm} par Big Seller Limit Wall buys absorb kar rahi hai (Price Stuck risk). Aggressive market BUY na maarein — wall break hone dein ya 2R par profit book karein.`;
    }
  } else if (setupDirection === 'BEARISH') {
    if (orderFlowState === 'BIG_SELLER_ABSORPTION' || orderFlowState === 'AGGRESSIVE_SELL_BREAKDOWN') {
      setupVerdict = 'CONFIRMED';
      actionGuidance = `SELL CONFIRMED: Resistance (${topResistanceWall?.strike ?? atm}) par Big Seller Limit Wall buys absorb kar rahi hai — FVG/OB retest par Short entry solid hai.`;
    } else if (orderFlowState === 'BIG_BUYER_ABSORPTION' || orderFlowState === 'AGGRESSIVE_BUY_BREAKOUT') {
      setupVerdict = 'CAUTION';
      actionGuidance = `SUPPORT WALL WARNING: ₹${topSupportWall?.strike ?? atm} par Big Buyer Bids sells absorb kar rahe hain. Support break hone ka wait karein warna SL hit hone ka risk hai.`;
    }
  }

  const vegaFlowCombo = VegaStrategy.combineVegaAndOrderFlow({
    book: {
      symbol: current.symbol,
      spotPrice: spot,
      activeExpiry: current.activeExpiry,
      pcr: current.pcr,
      totalCallOi: current.totalCallOi,
      totalPutOi: current.totalPutOi,
      totalCallOiChange: current.totalCallOiChange,
      totalPutOiChange: current.totalPutOiChange,
      rows: current.rows,
      timestamp: current.timestamp,
    },
    liveSpot: spot,
    netImbalancePct,
    totalCallOiChange: current.totalCallOiChange,
    totalPutOiChange: current.totalPutOiChange,
    pcr: current.pcr,
    resStrike: topResistanceWall?.strike ?? 0,
    supStrike: topSupportWall?.strike ?? 0,
    orderFlowState,
  });

  if (setupDirection === 'BULLISH' && vegaFlowCombo.tone === 'PUT') {
    setupVerdict = 'CAUTION';
    actionGuidance = `VEGA × ORDER FLOW CONFLICT: Buy setup ke against Put Vega (${vegaFlowCombo.vegaMetrics.difference.toFixed(0)}) aur Bearish Flow (${netImbalancePct}%) active hai — blind Long skip karein.`;
  } else if (setupDirection === 'BEARISH' && vegaFlowCombo.tone === 'CALL') {
    setupVerdict = 'CAUTION';
    actionGuidance = `VEGA × ORDER FLOW CONFLICT: Sell setup ke against Call Vega (${vegaFlowCombo.vegaMetrics.difference.toFixed(0)}) aur Bullish Flow (+${netImbalancePct}%) active hai — blind Short skip karein.`;
  } else if (vegaFlowCombo.verdict === 'AVOID · IV CRUSH' && setupVerdict !== 'CAUTION') {
    actionGuidance = `${actionGuidance} | ${vegaFlowCombo.headline}`;
  }

  return {
    analysis: {
      mode: 'EXCHANGE_DOM',
      sourceLabel: `${current.source} (${current.activeExpiry})`,
      canonicalSymbol: current.symbol,
      activeExpiry: current.activeExpiry,
      spotPrice: spot,
      priceDeltaFromPrev: priceDelta,
      atmStrike: atm,
      totalPassiveBid: totalBid,
      totalPassiveAsk: totalAsk,
      bidPct,
      askPct,
      netImbalancePct,
      aggressiveVolDelta: totalVolDelta,
      orderFlowState,
      stateHeadline,
      setupVerdict,
      actionGuidance,
      topResistanceWall,
      topSupportWall,
      levels: computed,
      vegaMetrics: vegaFlowCombo.vegaMetrics,
      vegaFlowCombo,
      updatedAt: new Date(current.timestamp || Date.now()).toLocaleTimeString('en-IN', {
        hour12: false,
      }),
    },
    nextRefills,
  };
}

/**
 * Honest Price/Volume Wick-Absorption fallback for non-F&O stocks (where no exchange option book exists).
 */
export function analyzeCandleOrderFlow(
  symbol: string,
  shortCode: string,
  bars: ScannerBar[],
  setupDirection: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL'
): OrderFlowAnalysis {
  const recent = bars.slice(-15);
  let bullPressure = 0;
  let bearPressure = 0;
  let spot = 0;

  for (const b of recent) {
    spot = b.close;
    const range = Math.max(0.01, b.high - b.low);
    const body = b.close - b.open;
    const lowerWick = Math.min(b.open, b.close) - b.low;
    const upperWick = b.high - Math.max(b.open, b.close);
    const volWeight = Math.max(1, b.volume || 1);

    // Lower wick = passive buyer limit absorption; bullish body = aggressive buyer lift
    const bullPart = ((lowerWick + Math.max(0, body)) / range) * volWeight;
    // Upper wick = passive seller limit absorption; bearish body = aggressive seller hit
    const bearPart = ((upperWick + Math.max(0, -body)) / range) * volWeight;
    bullPressure += bullPart;
    bearPressure += bearPart;
  }

  const total = bullPressure + bearPressure;
  const bidPct = total > 0 ? Number(((bullPressure / total) * 100).toFixed(1)) : 50;
  const askPct = Number((100 - bidPct).toFixed(1));
  const netImbalancePct = Number((bidPct - askPct).toFixed(1));

  const last = recent[recent.length - 1];
  const prev = recent[recent.length - 2];
  const priceDelta = last && prev ? Number((last.close - prev.close).toFixed(2)) : 0;

  let orderFlowState: OrderFlowState = 'BALANCED';
  let stateHeadline = 'Candle Wick & Volume Flow Balanced';
  if (netImbalancePct >= 14) {
    orderFlowState = 'AGGRESSIVE_BUY_BREAKOUT';
    stateHeadline = `${shortCode} Lower-Wick Absorption + Buyer Dominance (${bidPct}%)`;
  } else if (netImbalancePct <= -14) {
    orderFlowState = 'BIG_SELLER_ABSORPTION';
    stateHeadline = `${shortCode} Upper-Wick Supply Wall + Seller Dominance (${askPct}%)`;
  }

  let setupVerdict: OrderFlowAnalysis['setupVerdict'] = 'NEUTRAL';
  let actionGuidance =
    'Is stock ka exchange F&O book available nahi hai — Candle Wick Absorption + CMF/MFI volume confluence use karein.';
  if (setupDirection === 'BULLISH') {
    setupVerdict = netImbalancePct >= 8 ? 'CONFIRMED' : netImbalancePct <= -14 ? 'CAUTION' : 'NEUTRAL';
    if (setupVerdict === 'CONFIRMED') {
      actionGuidance = `${shortCode} candles me lower-wick buyer absorption strong hai — Long setup aligned hai.`;
    } else if (setupVerdict === 'CAUTION') {
      actionGuidance = `${shortCode} upar upper-wick selling absorption dikh rahi hai — break ke baad hi Long lein.`;
    }
  } else if (setupDirection === 'BEARISH') {
    setupVerdict = netImbalancePct <= -8 ? 'CONFIRMED' : netImbalancePct >= 14 ? 'CAUTION' : 'NEUTRAL';
    if (setupVerdict === 'CONFIRMED') {
      actionGuidance = `${shortCode} candles me upper-wick seller wall strong hai — Short setup aligned hai.`;
    } else if (setupVerdict === 'CAUTION') {
      actionGuidance = `${shortCode} neeche buyer absorption dikh rahi hai — Support break ka wait karein.`;
    }
  }

  return {
    mode: 'CANDLE_PRESSURE',
    sourceLabel: `OHLCV Wick & Volume Delta (${recent.length} bars)`,
    canonicalSymbol: symbol,
    activeExpiry: 'CASH / EQUITY',
    spotPrice: spot,
    priceDeltaFromPrev: priceDelta,
    atmStrike: spot,
    totalPassiveBid: Math.round(bullPressure),
    totalPassiveAsk: Math.round(bearPressure),
    bidPct,
    askPct,
    netImbalancePct,
    aggressiveVolDelta: last?.volume ?? 0,
    orderFlowState,
    stateHeadline,
    setupVerdict,
    actionGuidance,
    topResistanceWall: null,
    topSupportWall: null,
    levels: [],
    updatedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
  };
}
