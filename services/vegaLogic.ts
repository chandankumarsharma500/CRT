import { MarketDataPoint, TradingSignal, Trend, SMCZone } from '../types';

export const VEGA_THRESHOLDS = {
  callVegaHigh: 200,
  putVegaLow: -140,
  bearishCallMax: -10,
  bearishPutMin: 5
};

export const VEGA_SETTINGS = {
  high_vega_divergence: 85,
  very_high_vega_divergence: 160,
  put_vega_threshold: -140,
  call_vega_threshold: 200,
  min_risk_reward: 3.0,
  scalp_divergence: 110
};

export interface OptionChainVegaLegInput {
  ltp: number;
  oi: number;
  chgOi: number;
  volume: number;
  buyQty: number;
  sellQty: number;
  iv?: number;
  delta?: number;
}

export interface OptionChainVegaRowInput {
  strike: number;
  call: OptionChainVegaLegInput;
  put: OptionChainVegaLegInput;
}

export interface OptionChainVegaPayloadInput {
  symbol: string;
  spotPrice: number;
  activeExpiry?: string;
  pcr?: number | null;
  totalCallOi?: number;
  totalPutOi?: number;
  totalCallOiChange?: number;
  totalPutOiChange?: number;
  rows: OptionChainVegaRowInput[];
  timestamp?: number;
}

export type VegaRegime = 'IV_EXPANSION' | 'IV_SKEW_BULL' | 'IV_SKEW_BEAR' | 'IV_CRUSH_RANGE';

export interface LiveVegaOptionMetrics {
  symbol: string;
  spotPrice: number;
  atmStrike: number;
  daysToExpiry: number;
  atmCallIv: number;
  atmPutIv: number;
  avgIv: number;
  ivSkew: number; // putIv - callIv (positive = put fear/hedging)
  bsCallVega: number; // INR premium change per +1% IV
  bsPutVega: number;
  callVega: number; // Real IV + OI + Flow weighted Call Vega activity score
  putVega: number; // Real IV + OI + Flow weighted Put Vega activity score
  difference: number; // putVega - callVega (<0 Bullish, >0 Bearish)
  trend: Trend;
  regime: VegaRegime;
  source: 'OPTION_CHAIN_BS' | 'SPOT_BS_MODEL';
  timestamp: number;
}

export interface VegaOrderFlowComboSignal {
  verdict: 'BUY CALL (CE)' | 'BUY PUT (PE)' | 'WAIT · VEGA/FLOW CONFLICT' | 'AVOID · IV CRUSH';
  tone: 'CALL' | 'PUT' | 'WAIT';
  convictionScore: number; // 0 to 100
  headline: string;
  guidance: string;
  suggestedAction: string;
  vegaMetrics: LiveVegaOptionMetrics;
  reasons: string[];
}

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

export function parseExpiryDaysToExpiry(expiryStr?: string): number {
  if (!expiryStr) return 4;
  const isoMatch = expiryStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  let ms = Number.NaN;
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    ms = Date.parse(`${y}-${m}-${d}T15:30:00+05:30`);
  } else {
    ms = Date.parse(expiryStr);
  }
  if (!Number.isFinite(ms)) return 4;
  const days = (ms - Date.now()) / 86400000;
  return Math.max(0.25, Math.min(60, days));
}

export function computeBlackScholesVegaPerPct(
  spot: number,
  strike: number,
  daysToExpiry: number,
  ivPercent: number,
  r = 0.068
): number {
  const S = Math.max(1, spot);
  const K = Math.max(1, strike);
  const T = Math.max(0.25 / 365, daysToExpiry / 365);
  const sigma = Math.max(0.05, Math.min(1.5, ivPercent / 100));
  const sqrtT = Math.sqrt(T);
  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  // Divide by 100 so vega is rupees per +1% change in IV (standard Indian options convention)
  return Number(((S * normPdf(d1) * sqrtT) / 100).toFixed(2));
}

export function solveImpliedVolFromOptionPrice(
  marketPrice: number,
  spot: number,
  strike: number,
  daysToExpiry: number,
  isCall: boolean,
  fallbackIv = 14.5,
  r = 0.068
): number {
  if (!Number.isFinite(marketPrice) || marketPrice <= 0.25 || spot <= 0 || strike <= 0) {
    return fallbackIv;
  }
  const T = Math.max(0.25 / 365, daysToExpiry / 365);
  const sqrtT = Math.sqrt(T);
  const discount = Math.exp(-r * T);

  const intrinsic = isCall
    ? Math.max(0, spot - strike * discount)
    : Math.max(0, strike * discount - spot);
  if (marketPrice <= intrinsic + 0.05) {
    return Math.max(6, Math.min(fallbackIv, 12));
  }

  let low = 0.03;
  let high = 1.25;
  for (let i = 0; i < 24; i++) {
    const mid = 0.5 * (low + high);
    const d1 = (Math.log(spot / strike) + (r + 0.5 * mid * mid) * T) / (mid * sqrtT);
    const d2 = d1 - mid * sqrtT;
    const theo = isCall
      ? spot * normCdf(d1) - strike * discount * normCdf(d2)
      : strike * discount * normCdf(-d2) - spot * normCdf(-d1);
    if (theo > marketPrice) {
      high = mid;
    } else {
      low = mid;
    }
  }
  const pct = ((low + high) * 0.5) * 100;
  return Number(Math.max(5, Math.min(85, pct)).toFixed(2));
}

// Live Option-Chain-derived Vega snapshot cache shared across Dashboard, DOM, IndicesTracker & Brokers
const liveVegaCache: Record<string, LiveVegaOptionMetrics> = {};

const INDEX_ID_TO_CANONICAL: Record<string, string> = {
  nifty: 'NIFTY',
  bank_nifty: 'BANKNIFTY',
  fin_nifty: 'FINNIFTY',
  sensex: 'SENSEX',
  midcap: 'MIDCPNIFTY',
};

const CANONICAL_TO_INDEX_ID: Record<string, string> = {
  NIFTY: 'nifty',
  BANKNIFTY: 'bank_nifty',
  FINNIFTY: 'fin_nifty',
  SENSEX: 'sensex',
  MIDCPNIFTY: 'midcap',
};

function inferStrikeStep(rows: OptionChainVegaRowInput[], spot: number): number {
  if (rows.length >= 2) {
    const sorted = [...rows].map((r) => r.strike).sort((a, b) => a - b);
    let minDiff = Infinity;
    for (let i = 1; i < sorted.length; i++) {
      const d = sorted[i] - sorted[i - 1];
      if (d > 0 && d < minDiff) minDiff = d;
    }
    if (Number.isFinite(minDiff) && minDiff > 0) return minDiff;
  }
  if (spot >= 40000) return 100;
  if (spot >= 15000) return 50;
  return 25;
}

export class VegaStrategy {
  static getCachedMetrics(indexIdOrSymbol: string): LiveVegaOptionMetrics | null {
    const upper = indexIdOrSymbol.toUpperCase();
    const canonical = INDEX_ID_TO_CANONICAL[indexIdOrSymbol] || upper;
    const hit = liveVegaCache[canonical];
    if (!hit) return null;
    // Keep cached option-chain metrics fresh for up to 3 minutes
    if (Date.now() - hit.timestamp > 180_000) return null;
    return hit;
  }

  /**
   * Computes REAL Call & Put Vega from live Option Chain IV + Black-Scholes Vega + OI/DOM pressure
   * and updates the shared live Vega cache for all widgets & broker services.
   */
  static computeFromOptionBook(
    book: OptionChainVegaPayloadInput,
    spotOverride?: number,
    domImbalancePct = 0
  ): LiveVegaOptionMetrics {
    const spot = spotOverride && spotOverride > 0 ? spotOverride : book.spotPrice || 0;
    const step = inferStrikeStep(book.rows || [], spot);
    const atmStrike = spot > 0 ? Math.round(spot / step) * step : 0;
    const daysToExpiry = parseExpiryDaysToExpiry(book.activeExpiry);

    const nearRows = (book.rows || []).filter(
      (r) => atmStrike === 0 || Math.abs(r.strike - atmStrike) <= step * 3
    );

    const atmRow =
      nearRows.find((r) => r.strike === atmStrike) ||
      nearRows[Math.floor(nearRows.length / 2)];

    let atmCallIv = atmRow?.call?.iv && atmRow.call.iv > 1 ? atmRow.call.iv : 0;
    let atmPutIv = atmRow?.put?.iv && atmRow.put.iv > 1 ? atmRow.put.iv : 0;

    if (atmRow && spot > 0) {
      if (atmCallIv <= 1 && atmRow.call.ltp > 0) {
        atmCallIv = solveImpliedVolFromOptionPrice(atmRow.call.ltp, spot, atmRow.strike, daysToExpiry, true, 14.5);
      }
      if (atmPutIv <= 1 && atmRow.put.ltp > 0) {
        atmPutIv = solveImpliedVolFromOptionPrice(atmRow.put.ltp, spot, atmRow.strike, daysToExpiry, false, 15.0);
      }
    }
    if (atmCallIv <= 1) atmCallIv = 14.2;
    if (atmPutIv <= 1) atmPutIv = 14.8;

    const avgIv = Number(((atmCallIv + atmPutIv) * 0.5).toFixed(2));
    const ivSkew = Number((atmPutIv - atmCallIv).toFixed(2));

    const bsCallVega = spot > 0 && atmStrike > 0
      ? computeBlackScholesVegaPerPct(spot, atmStrike, daysToExpiry, atmCallIv)
      : 10;
    const bsPutVega = spot > 0 && atmStrike > 0
      ? computeBlackScholesVegaPerPct(spot, atmStrike, daysToExpiry, atmPutIv)
      : 10;

    // Aggregate near-ATM (ATM ± 3) Vega exposure weighted by Volume, Bid/Ask Pressure, and OI Writing
    let weightedCallScore = 0;
    let weightedPutScore = 0;
    let totalZoneWeight = 0;

    for (const r of nearRows) {
      const distRatio = step > 0 ? Math.abs(r.strike - atmStrike) / step : 0;
      const proximityWeight = Math.max(0.35, 1 - distRatio * 0.18);

      const ceIv =
        r.call.iv && r.call.iv > 1
          ? r.call.iv
          : solveImpliedVolFromOptionPrice(r.call.ltp, spot, r.strike, daysToExpiry, true, atmCallIv);
      const peIv =
        r.put.iv && r.put.iv > 1
          ? r.put.iv
          : solveImpliedVolFromOptionPrice(r.put.ltp, spot, r.strike, daysToExpiry, false, atmPutIv);

      const ceVega = spot > 0 ? computeBlackScholesVegaPerPct(spot, r.strike, daysToExpiry, ceIv) : bsCallVega;
      const peVega = spot > 0 ? computeBlackScholesVegaPerPct(spot, r.strike, daysToExpiry, peIv) : bsPutVega;

      // Bullish directional Vega force: Call buying/bids + Put writers adding downside support + higher Call IV demand
      const ceDemandFactor =
        1 +
        Math.min(1.2, (r.call.buyQty || 0) / Math.max(1, (r.call.buyQty || 0) + (r.call.sellQty || 0))) +
        (r.put.chgOi > 0 ? Math.min(0.65, r.put.chgOi / Math.max(1, r.put.oi || 1)) : 0);

      // Bearish directional Vega force: Put buying/bids + Call writers capping upside + elevated Put IV fear
      const peDemandFactor =
        1 +
        Math.min(1.2, (r.put.buyQty || 0) / Math.max(1, (r.put.buyQty || 0) + (r.put.sellQty || 0))) +
        (r.call.chgOi > 0 ? Math.min(0.65, r.call.chgOi / Math.max(1, r.call.oi || 1)) : 0);

      weightedCallScore += ceVega * proximityWeight * ceDemandFactor;
      weightedPutScore += peVega * proximityWeight * peDemandFactor;
      totalZoneWeight += proximityWeight;
    }

    // Normalize onto readable dashboard scale (~180..650+) with zero negative clamping
    const normFactor = totalZoneWeight > 0 ? 18 / totalZoneWeight : 18;
    const pcrVal = book.pcr ?? 1;
    const pcrBoostBull = pcrVal > 1 ? Math.min(85, (pcrVal - 1) * 140) : 0;
    const pcrBoostBear = pcrVal < 1 ? Math.min(85, (1 - pcrVal) * 160) : 0;

    // Combine gentle Order Flow DOM tilt (+/-) so Vega reflects active market aggression too
    const flowTilt = Math.max(-90, Math.min(90, domImbalancePct * 2.2));

    const callVega = Number(
      Math.max(40, weightedCallScore * normFactor + pcrBoostBull + Math.max(0, flowTilt)).toFixed(1)
    );
    const putVega = Number(
      Math.max(40, weightedPutScore * normFactor + pcrBoostBear + Math.max(0, -flowTilt)).toFixed(1)
    );
    const difference = Number((putVega - callVega).toFixed(1));
    const trend: Trend = difference < 0 ? 'Bullish' : 'Bearish';

    let regime: VegaRegime = 'IV_CRUSH_RANGE';
    if (avgIv >= 17 && Math.abs(difference) >= 75) {
      regime = 'IV_EXPANSION';
    } else if (difference <= -65 && ivSkew <= 2.5) {
      regime = 'IV_SKEW_BULL';
    } else if (difference >= 65 || ivSkew >= 2.8) {
      regime = 'IV_SKEW_BEAR';
    }

    const canonical = (book.symbol || 'NIFTY').toUpperCase();
    const metrics: LiveVegaOptionMetrics = {
      symbol: canonical,
      spotPrice: spot,
      atmStrike,
      daysToExpiry: Number(daysToExpiry.toFixed(2)),
      atmCallIv,
      atmPutIv,
      avgIv,
      ivSkew,
      bsCallVega,
      bsPutVega,
      callVega,
      putVega,
      difference,
      trend,
      regime,
      source: nearRows.length > 0 ? 'OPTION_CHAIN_BS' : 'SPOT_BS_MODEL',
      timestamp: Date.now(),
    };

    liveVegaCache[canonical] = metrics;
    const idxId = CANONICAL_TO_INDEX_ID[canonical];
    if (idxId) liveVegaCache[idxId] = metrics;

    return metrics;
  }

  /**
   * Used by Broker Services (Dhan, Zerodha, Angel One, Upstox) on 1s ticks:
   * Returns fresh Option-Chain BS Vega if available, otherwise deterministic BS-scaled spot volatility Vega
   * (NEVER clamped to -200 like the broken legacy linear stub).
   */
  static computeIndexVegaMetrics(
    indexId: string,
    price: number,
    prevClose: number,
    high?: number,
    low?: number
  ): { callVega: number; putVega: number; difference: number; trend: Trend } {
    const cached = this.getCachedMetrics(indexId);
    if (cached && price > 0) {
      // Micro-adjust cached Option-Chain Vega smoothly with real-time spot ticks
      const tickDeltaPct = cached.spotPrice > 0 ? ((price - cached.spotPrice) / cached.spotPrice) * 100 : 0;
      const microShift = Math.max(-45, Math.min(45, tickDeltaPct * 120));
      const callVega = Number(Math.max(40, cached.callVega + microShift).toFixed(1));
      const putVega = Number(Math.max(40, cached.putVega - microShift).toFixed(1));
      const difference = Number((putVega - callVega).toFixed(1));
      return {
        callVega,
        putVega,
        difference,
        trend: difference < 0 ? 'Bullish' : 'Bearish',
      };
    }

    // Fallback when no Option Chain snapshot has been fetched yet for this index (e.g., Sectoral indices)
    const safePrice = Math.max(1, price);
    const safePrev = Math.max(1, prevClose || safePrice);
    const pctMove = ((safePrice - safePrev) / safePrev) * 100;
    const rangePct = high && low && high > low ? ((high - low) / safePrice) * 100 : Math.abs(pctMove);

    const estIv = Math.max(11, Math.min(35, 13.5 + rangePct * 3.8));
    const atm = Math.round(safePrice / 50) * 50;
    const bsVega = computeBlackScholesVegaPerPct(safePrice, atm, 4, estIv);
    const scaledBase = Math.max(160, Math.min(420, (bsVega / Math.max(1, safePrice * 0.00045)) * 220));
    const skewShift = Math.max(-180, Math.min(180, pctMove * 95));

    const callVega = Number(Math.max(50, scaledBase + skewShift).toFixed(1));
    const putVega = Number(Math.max(50, scaledBase - skewShift).toFixed(1));
    const difference = Number((putVega - callVega).toFixed(1));
    return {
      callVega,
      putVega,
      difference,
      trend: difference < 0 ? 'Bullish' : 'Bearish',
    };
  }

  /**
   * Combined Strategy: Real Black-Scholes Option Vega + Exchange Order Flow DOM + OI Writing
   * Filters false breakouts, IV Crush traps, and opposite institutional limit walls.
   */
  static combineVegaAndOrderFlow(params: {
    book: OptionChainVegaPayloadInput;
    liveSpot?: number;
    netImbalancePct: number;
    totalCallOiChange?: number;
    totalPutOiChange?: number;
    pcr?: number | null;
    resStrike?: number;
    supStrike?: number;
    orderFlowState?: string;
  }): VegaOrderFlowComboSignal {
    const {
      book,
      liveSpot,
      netImbalancePct,
      totalCallOiChange = book.totalCallOiChange ?? 0,
      totalPutOiChange = book.totalPutOiChange ?? 0,
      pcr = book.pcr ?? 1,
      resStrike = 0,
      supStrike = 0,
      orderFlowState = 'BALANCED',
    } = params;

    const spot = liveSpot && liveSpot > 0 ? liveSpot : book.spotPrice || 0;
    const vegaMetrics = this.computeFromOptionBook(book, spot, netImbalancePct);
    const step = inferStrikeStep(book.rows || [], spot);

    let bullPts = 0;
    let bearPts = 0;
    const reasons: string[] = [];

    // Factor 1: Real Option Vega Differential (< 0 = Call Vega Flow, > 0 = Put Vega Fear)
    if (vegaMetrics.difference <= -70) {
      bullPts += 2;
      reasons.push(`Call Vega Dominant (Δ ${vegaMetrics.difference.toFixed(0)} · CE IV ${vegaMetrics.atmCallIv}%)`);
    } else if (vegaMetrics.difference >= 70) {
      bearPts += 2;
      reasons.push(`Put Vega Heavy (Δ +${vegaMetrics.difference.toFixed(0)} · PE IV ${vegaMetrics.atmPutIv}%)`);
    } else {
      reasons.push(`Vega Neutral (Δ ${vegaMetrics.difference > 0 ? '+' : ''}${vegaMetrics.difference.toFixed(0)} · Avg IV ${vegaMetrics.avgIv}%)`);
    }

    // Factor 2: Order Flow DOM Imbalance + Absorption State
    if (
      netImbalancePct >= 10 ||
      orderFlowState === 'BIG_BUYER_ABSORPTION' ||
      orderFlowState === 'AGGRESSIVE_BUY_BREAKOUT'
    ) {
      bullPts += 2;
      reasons.push(`Order Flow Demand +${netImbalancePct}% (${orderFlowState === 'BALANCED' ? 'BID LIFT' : orderFlowState.replace(/_/g, ' ')})`);
    } else if (
      netImbalancePct <= -10 ||
      orderFlowState === 'BIG_SELLER_ABSORPTION' ||
      orderFlowState === 'AGGRESSIVE_SELL_BREAKDOWN'
    ) {
      bearPts += 2;
      reasons.push(`Order Flow Supply ${netImbalancePct}% (${orderFlowState === 'BALANCED' ? 'ASK HIT' : orderFlowState.replace(/_/g, ' ')})`);
    } else {
      reasons.push(`Order Flow Balanced (${netImbalancePct > 0 ? '+' : ''}${netImbalancePct}%)`);
    }

    // Factor 3: Option Chain OI Writing + PCR
    if (totalPutOiChange > Math.max(1, totalCallOiChange) * 1.2 || (pcr ?? 1) >= 1.15) {
      bullPts += 1;
      reasons.push(`Put Writing Support + PCR ${pcr ?? 1}`);
    } else if (totalCallOiChange > Math.max(1, totalPutOiChange) * 1.2 || (pcr ?? 1) <= 0.8) {
      bearPts += 1;
      reasons.push(`Call Writing Ceiling + PCR ${pcr ?? 1}`);
    }

    const nearRes = resStrike > 0 && spot > 0 && resStrike - spot <= step * 0.75;
    const nearSup = supStrike > 0 && spot > 0 && spot - supStrike <= step * 0.75;
    const isLowIvCrush =
      vegaMetrics.avgIv < 11.5 &&
      Math.abs(vegaMetrics.difference) < 60 &&
      Math.abs(netImbalancePct) < 10;

    let verdict: VegaOrderFlowComboSignal['verdict'] = 'WAIT · VEGA/FLOW CONFLICT';
    let tone: VegaOrderFlowComboSignal['tone'] = 'WAIT';
    let convictionScore = 48;
    let headline = 'Vega & Order Flow Not Yet Aligned';
    let guidance = 'Jab tak Call/Put Vega divergence aur Order Book imbalance ek disha me confirm na hon, blind entry skip karein.';
    let suggestedAction = `${vegaMetrics.atmStrike} Watch Level`;

    if (isLowIvCrush) {
      verdict = 'AVOID · IV CRUSH';
      tone = 'WAIT';
      convictionScore = 32;
      headline = `Low IV (${vegaMetrics.avgIv}%) + Balanced Flow — Premium Decay Risk`;
      guidance = `ATM IV (${vegaMetrics.avgIv}%) low hai aur Vega Δ (${vegaMetrics.difference.toFixed(0)}) flat hai. Option buying me Theta decay premium kha sakta hai; clear breakout ka wait karein.`;
      suggestedAction = `Wait IV Expansion / >${resStrike || vegaMetrics.atmStrike + step} or <${supStrike || vegaMetrics.atmStrike - step}`;
    } else if (bullPts >= 4 && bearPts <= 1 && !nearRes) {
      verdict = 'BUY CALL (CE)';
      tone = 'CALL';
      convictionScore = Math.min(96, 72 + bullPts * 4 + (vegaMetrics.regime === 'IV_EXPANSION' ? 6 : 0));
      headline = `Vega + Order Flow Bullish Confluence (${convictionScore}%)`;
      guidance = `Real Call Vega (Δ ${vegaMetrics.difference.toFixed(0)}, BS Vega ₹${vegaMetrics.bsCallVega}/IV%) aur Order Flow Bid Demand (+${netImbalancePct}%) dono BUY CALL confirm kar rahe hain. SL Support ${supStrike || vegaMetrics.atmStrike - step} ke neeche rakhein.`;
      suggestedAction = `${vegaMetrics.atmStrike} CE LONG`;
    } else if (bearPts >= 4 && bullPts <= 1 && !nearSup) {
      verdict = 'BUY PUT (PE)';
      tone = 'PUT';
      convictionScore = Math.min(96, 72 + bearPts * 4 + (vegaMetrics.regime === 'IV_EXPANSION' ? 6 : 0));
      headline = `Vega + Order Flow Bearish Confluence (${convictionScore}%)`;
      guidance = `Put Vega Expansion (Δ +${vegaMetrics.difference.toFixed(0)}, BS Vega ₹${vegaMetrics.bsPutVega}/IV%) aur Order Flow Ask Supply (${netImbalancePct}%) dono BUY PUT confirm kar rahe hain. SL Resistance ${resStrike || vegaMetrics.atmStrike + step} ke upar rakhein.`;
      suggestedAction = `${vegaMetrics.atmStrike} PE LONG`;
    } else {
      convictionScore = Math.max(38, 50 + Math.abs(bullPts - bearPts) * 6);
      if (nearRes && bullPts > bearPts) {
        headline = `Bullish Vega Par Resistance Wall (${resStrike}) Paas Hai`;
        guidance = `Call Resistance (${resStrike}) bilkul paas hai — yahan CALL trap ban sakta hai. ${resStrike} ke upar candle close ya rejection par trade lein.`;
      } else if (nearSup && bearPts > bullPts) {
        headline = `Bearish Vega Par Put Support (${supStrike}) Paas Hai`;
        guidance = `Put Support (${supStrike}) ke paas PUT lena risky trap ho sakta hai. ${supStrike} break hone ya bounce confirmation ka wait karein.`;
      }
    }

    return {
      verdict,
      tone,
      convictionScore,
      headline,
      guidance,
      suggestedAction,
      vegaMetrics,
      reasons,
    };
  }

  static calculateDifference(callVega: number, putVega: number): { difference: number; trend: Trend } {
    const difference = Number((putVega - callVega).toFixed(1));
    const trend: Trend = difference < 0 ? 'Bullish' : 'Bearish';
    return { difference, trend };
  }

  static getDetailedTrend(difference: number): { label: string; colorClass: string } {
    const absDiff = Math.abs(difference);
    if (difference >= 180) return { label: 'Institutional Bearish', colorClass: 'bg-rose-600 text-white shadow-lg shadow-rose-500/20' };
    if (difference >= 70) return { label: 'Bearish Bias', colorClass: 'bg-rose-500/80 text-white' };
    if (absDiff < 45) return { label: 'Neutral Zone', colorClass: 'bg-slate-400 text-white' };
    if (difference <= -180) return { label: 'Institutional Bullish', colorClass: 'bg-emerald-600 text-white shadow-lg shadow-emerald-500/20' };
    return { label: 'Bullish Bias', colorClass: 'bg-emerald-500/80 text-white' };
  }

  static detectSignal(data: MarketDataPoint, currentPrice: number, smcZones: SMCZone[]): TradingSignal | null {
    const { difference, trend } = data;
    const absDiff = Math.abs(difference);

    const activeZones = smcZones.filter(z =>
      currentPrice >= (z.bottom - 100) && currentPrice <= (z.top + 100)
    );

    const hasSMCConfluence = activeZones.some(z => z.trend === trend);
    const isInstitutional = absDiff >= VEGA_SETTINGS.very_high_vega_divergence;

    if (isInstitutional || (absDiff >= VEGA_SETTINGS.high_vega_divergence && hasSMCConfluence)) {
      const isBullish = trend === 'Bullish';
      const bestZone = activeZones.find(z => z.trend === trend);

      return {
        type: isBullish ? 'BUY' : 'SELL',
        strength: isInstitutional ? 'STRONG' : 'MODERATE',
        tag: isInstitutional ? 'INSTITUTIONAL' : 'SNIPER',
        confidence: isInstitutional ? 95.4 : 91.2,
        reason: bestZone
          ? `${bestZone.pattern} + Real BS Vega Confluence (Δ ${difference.toFixed(0)})`
          : `Institutional BS Vega Divergence (Δ ${difference.toFixed(0)})`,
        action: isBullish ? 'CE LONG - Vega + Flow Reclaim' : 'PE LONG - Vega Supply Rejection',
        stopLoss: isBullish ? (currentPrice - 30).toFixed(1) : (currentPrice + 30).toFixed(1),
        target: isBullish ? (currentPrice + 90).toFixed(1) : (currentPrice - 90).toFixed(1),
        timestamp: Date.now(),
        confluence: activeZones.map(z => z.pattern)
      };
    }
    return null;
  }

  // Specialized 5m Scalper Logic driven by real Vega divergence
  static detect5mScalp(data: MarketDataPoint, currentPrice: number, _smcZones: SMCZone[]): TradingSignal | null {
    const { difference, trend } = data;
    const absDiff = Math.abs(difference);

    if (absDiff < VEGA_SETTINGS.scalp_divergence) return null;

    const isBullish = trend === 'Bullish';
    return {
      type: isBullish ? 'BUY' : 'SELL',
      strength: 'MODERATE',
      tag: 'SCALP',
      confidence: 92.5,
      reason: `5m Real Vega Spike (Δ ${difference > 0 ? '+' : ''}${difference.toFixed(0)})`,
      action: isBullish ? 'CE SCALP' : 'PE SCALP',
      stopLoss: isBullish ? (currentPrice - 20).toFixed(1) : (currentPrice + 20).toFixed(1),
      target: isBullish ? (currentPrice + 50).toFixed(1) : (currentPrice - 50).toFixed(1),
      timestamp: Date.now(),
      confluence: ['Option Chain BS Vega', 'Order Flow Skew']
    };
  }
}
