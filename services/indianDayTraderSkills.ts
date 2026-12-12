import type { FusionPaperTrade } from './csifFusionEngine.ts';
import type { Ema921Signal } from './ema921Engine.ts';
import type { Nr4Signal } from './nr4BreakoutEngine.ts';

export type IndianSegment = 'EQ_INTRADAY' | 'EQ_DELIVERY' | 'FNO_FUT' | 'FNO_OPT';

export interface IndianChargeBreakdown {
  buyTurnover: number;
  sellTurnover: number;
  totalTurnover: number;
  brokerage: number;
  stt: number;
  exchangeTxn: number;
  sebiFee: number;
  stampDuty: number;
  dpCharge: number;
  gst: number;
  totalCharges: number;
}

export interface IndianRiskGateVerdict {
  verdict: 'PASS' | 'BLOCK';
  segment: IndianSegment;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  target: number;
  quantity: number;
  grossRR: number;
  netRR: number;
  taxBreakevenMove: number;
  taxBreakevenPrice: number;
  chargesAtTarget: IndianChargeBreakdown;
  chargesAtStop: IndianChargeBreakdown;
  istPhase: string;
  blocks: string[];
  warnings: string[];
}

export interface StrategyHealthStat {
  strategyId: 'EMA921' | 'NR4';
  strategyName: string;
  totalClosed: number;
  openCount: number;
  wins: number;
  slHits: number;
  trailHits: number;
  winRatePct: number;
  slRatePct: number;
  netPnlInr: number;
  netPnlUsd: number;
  avgR: number;
  status: 'HEALTHY' | 'NEEDS_TUNING' | 'WEAK';
  diagnosis: string;
}

export interface SignalGuardVerdict {
  id: string;
  strategy: string;
  symbol: string;
  shortCode: string;
  timeframe: string;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  target: number;
  grossRR: number;
  netRR: number;
  verdict: 'PASS' | 'BLOCK';
  reasons: string[];
}

export interface StrategyAutoFix {
  id: string;
  title: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
  alreadyApplied: boolean;
  patch: {
    strictSkillGuard?: boolean;
    indiaRiskPerTradePct?: number;
    indiaMaxOpenPositions?: number;
    globalMaxOpenPositions?: number;
    slCooldownMinutes?: number;
    pauseIndiaNewEntries?: boolean;
  };
}

export interface BlockedTradeRecord {
  id: string;
  time: string;
  symbol: string;
  shortCode: string;
  strategy: string;
  side: 'BUY' | 'SELL';
  reasons: string[];
  netRR?: number;
}

export interface StrategyAuditReport {
  generatedAtIst: string;
  istPhase: string;
  canOpenIndiaIntraday: boolean;
  strictSkillGuardActive: boolean;
  skillSource: string;
  overallVerdict: 'STRONG' | 'CAUTION' | 'ACTION_NEEDED';
  summaryBullets: string[];
  strategyStats: StrategyHealthStat[];
  signalVerdicts: SignalGuardVerdict[];
  blockedHistory: BlockedTradeRecord[];
  proposedFixes: StrategyAutoFix[];
}

export function roundNseTick(price: number, tick = 0.05): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  return Number((Math.round(price / tick) * tick).toFixed(2));
}

export function getIstClockDetails(now = new Date()): {
  timeStr: string;
  dateKey: string;
  dayOfWeek: number;
  totalMinutes: number;
  phase: string;
  inOpeningRange: boolean;
  inPrimaryWindow: boolean;
  inHazardWindow: boolean;
  inSquareOffZone: boolean;
} {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
    hour12: false,
  }).formatToParts(now);

  const getP = (t: string) => parts.find((p) => p.type === t)?.value || '00';
  const yr = getP('year');
  const mo = getP('month');
  const dy = getP('day');
  const hr = Number(getP('hour'));
  const mn = Number(getP('minute'));
  const sc = getP('second');
  const wkStr = getP('weekday');
  const wkMap: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  const dayOfWeek = wkMap[wkStr] ?? 1;
  const totalMinutes = hr * 60 + mn;
  const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

  let phase = 'MARKET_CLOSED';
  if (!isWeekend) {
    if (totalMinutes >= 540 && totalMinutes < 555) phase = 'PRE_OPEN (09:00-09:15 IST)';
    else if (totalMinutes >= 555 && totalMinutes < 570) phase = 'OPENING_RANGE (09:15-09:30 IST · Wait ORH/ORL)';
    else if (totalMinutes >= 570 && totalMinutes < 870) phase = 'PRIMARY_EXECUTION (09:30-14:30 IST)';
    else if (totalMinutes >= 870 && totalMinutes < 910) phase = 'HAZARD_WINDOW (14:30-15:10 IST · No New Intraday)';
    else if (totalMinutes >= 910 && totalMinutes < 930) phase = 'AUTO_SQUARE_OFF (15:10-15:30 IST)';
  }

  return {
    timeStr: `${String(hr).padStart(2, '0')}:${String(mn).padStart(2, '0')}:${sc}`,
    dateKey: `${yr}-${mo}-${dy}`,
    dayOfWeek,
    totalMinutes,
    phase,
    inOpeningRange: !isWeekend && totalMinutes >= 555 && totalMinutes < 570,
    inPrimaryWindow: !isWeekend && totalMinutes >= 570 && totalMinutes < 870,
    inHazardWindow: !isWeekend && totalMinutes >= 870 && totalMinutes < 915,
    inSquareOffZone: !isWeekend && totalMinutes >= 910 && totalMinutes < 930,
  };
}

/**
 * 2026 Indian Statutory Tax & Charge Engine (exact rules from nse-bse-hybrid-trader config/trading_rules.json)
 */
export function calculateIndianCharges2026(params: {
  qty: number;
  entryPrice: number;
  exitPrice: number;
  side: 'BUY' | 'SELL';
  segment: IndianSegment;
  brokerFlatInr?: number;
}): IndianChargeBreakdown {
  const { qty, entryPrice, exitPrice, side, segment } = params;
  if (qty <= 0 || entryPrice <= 0 || exitPrice <= 0) {
    return {
      buyTurnover: 0,
      sellTurnover: 0,
      totalTurnover: 0,
      brokerage: 0,
      stt: 0,
      exchangeTxn: 0,
      sebiFee: 0,
      stampDuty: 0,
      dpCharge: 0,
      gst: 0,
      totalCharges: 0,
    };
  }

  const buyTurnover = qty * (side === 'BUY' ? entryPrice : exitPrice);
  const sellTurnover = qty * (side === 'BUY' ? exitPrice : entryPrice);
  const totalTurnover = buyTurnover + sellTurnover;

  const flat = params.brokerFlatInr ?? 20;
  let brokerage = 0;
  if (segment === 'EQ_DELIVERY') {
    brokerage = 0;
  } else if (segment === 'EQ_INTRADAY') {
    brokerage = Math.min(flat, buyTurnover * 0.0003) + Math.min(flat, sellTurnover * 0.0003);
  } else {
    brokerage = flat * 2;
  }

  let stt = 0;
  let exchangeRate = 0.0000307;
  let stampRate = 0.00003;
  let dpCharge = 0;

  if (segment === 'EQ_INTRADAY') {
    stt = sellTurnover * 0.00025;
    exchangeRate = 0.0000307;
    stampRate = 0.00003;
  } else if (segment === 'EQ_DELIVERY') {
    stt = (buyTurnover + sellTurnover) * 0.001;
    exchangeRate = 0.0000307;
    stampRate = 0.00015;
    dpCharge = 15.34;
  } else if (segment === 'FNO_FUT') {
    stt = sellTurnover * 0.0005; // Apr 2026 rate
    exchangeRate = 0.0000183;
    stampRate = 0.00002;
  } else {
    // FNO_OPT
    stt = sellTurnover * 0.0015; // Apr 2026 rate
    exchangeRate = 0.0003553;
    stampRate = 0.00003;
  }

  const exchangeTxn = totalTurnover * exchangeRate;
  const sebiFee = totalTurnover * 0.000001; // Rs. 10/Cr
  const stampDuty = buyTurnover * stampRate;
  const gst = 0.18 * (brokerage + exchangeTxn + sebiFee);
  const totalCharges = brokerage + stt + exchangeTxn + sebiFee + stampDuty + dpCharge + gst;

  return {
    buyTurnover: Number(buyTurnover.toFixed(2)),
    sellTurnover: Number(sellTurnover.toFixed(2)),
    totalTurnover: Number(totalTurnover.toFixed(2)),
    brokerage: Number(brokerage.toFixed(2)),
    stt: Number(stt.toFixed(2)),
    exchangeTxn: Number(exchangeTxn.toFixed(2)),
    sebiFee: Number(sebiFee.toFixed(2)),
    stampDuty: Number(stampDuty.toFixed(2)),
    dpCharge: Number(dpCharge.toFixed(2)),
    gst: Number(gst.toFixed(2)),
    totalCharges: Number(totalCharges.toFixed(2)),
  };
}

export function evaluateIndianRiskGate(input: {
  symbol: string;
  segment: IndianSegment;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  target: number;
  quantity: number;
  capitalInr?: number;
  riskPct?: number;
  dailyRealizedPnlInr?: number;
  openTradesToday?: number;
  enforceIstWindow?: boolean;
  fnoBan?: boolean;
  asmGsm?: boolean;
}): IndianRiskGateVerdict {
  const {
    segment,
    side,
    entry,
    stopLoss,
    target,
    quantity,
    capitalInr = 100000,
    riskPct = 1.0,
    dailyRealizedPnlInr = 0,
    openTradesToday = 0,
    enforceIstWindow = true,
    fnoBan = false,
    asmGsm = false,
  } = input;

  const ist = getIstClockDetails();
  const blocks: string[] = [];
  const warnings: string[] = [];

  const riskPerUnit = Math.abs(entry - stopLoss);
  const rewardPerUnit = Math.abs(target - entry);
  const validOrder =
    side === 'BUY' ? stopLoss < entry && entry < target : target < entry && entry < stopLoss;
  if (!validOrder || riskPerUnit <= 0 || rewardPerUnit <= 0) {
    blocks.push('INVALID_COORDINATES: Long requires SL < Entry < Target (Short: Target < Entry < SL).');
  }

  const qty = Math.max(1, Math.round(quantity));
  const chargesAtTarget = calculateIndianCharges2026({ qty, entryPrice: entry, exitPrice: target, side, segment });
  const chargesAtStop = calculateIndianCharges2026({ qty, entryPrice: entry, exitPrice: stopLoss, side, segment });
  const chargesAtBe = calculateIndianCharges2026({ qty, entryPrice: entry, exitPrice: entry, side, segment });

  const grossProfit = qty * rewardPerUnit;
  const grossLoss = qty * riskPerUnit;
  const netProfit = grossProfit - chargesAtTarget.totalCharges;
  const netLoss = grossLoss + chargesAtStop.totalCharges;
  const grossRR = riskPerUnit > 0 ? Number((rewardPerUnit / riskPerUnit).toFixed(2)) : 0;
  const netRR = netLoss > 0 ? Number((netProfit / netLoss).toFixed(2)) : 0;
  const taxBreakevenMove = Number((chargesAtBe.totalCharges / qty).toFixed(2));
  const taxBreakevenPrice = roundNseTick(side === 'BUY' ? entry + taxBreakevenMove : entry - taxBreakevenMove);

  if (riskPct > 2.0) {
    blocks.push(`RISK_CAP_EXCEEDED: Risk ${riskPct.toFixed(1)}% exceeds hard ceiling 2.0%.`);
  }
  if (netRR < 1.5) {
    blocks.push(`NET_RR_TOO_LOW: Tax-adjusted Net R:R ${netRR} < minimum 1.50 (Gross ${grossRR}, Charges ₹${chargesAtTarget.totalCharges}).`);
  }
  const maxDailyLoss = capitalInr * 0.03;
  if (dailyRealizedPnlInr <= -maxDailyLoss) {
    blocks.push(`DAILY_DRAWDOWN_LOCK: Today PnL ₹${dailyRealizedPnlInr} breached -3.0% (-₹${maxDailyLoss.toFixed(0)}).`);
  }
  if (openTradesToday >= 5) {
    blocks.push(`MAX_TRADES_EXCEEDED: ${openTradesToday} trades today >= 5 daily cap.`);
  }
  if (fnoBan && (segment === 'FNO_FUT' || segment === 'FNO_OPT')) {
    blocks.push('FNO_BAN: Security is in NSE F&O ban (>95% MWPL).');
  }
  if (asmGsm && segment === 'EQ_INTRADAY') {
    blocks.push('SEBI_ASM_GSM: Stock under surveillance; intraday blocked.');
  }
  if (enforceIstWindow && segment !== 'EQ_DELIVERY') {
    if (ist.inOpeningRange) {
      blocks.push('IST_OPENING_RANGE_LOCK: 09:15-09:30 IST ORH/ORL forming — avoid chasing opening spikes.');
    } else if (ist.inHazardWindow || ist.inSquareOffZone) {
      blocks.push('IST_HAZARD_WINDOW_BLOCK: 14:30-15:30 IST — new intraday entries blocked to avoid square-off whipsaw.');
    }
  }
  if (segment === 'FNO_OPT' && riskPerUnit / Math.max(1, entry) < 0.06) {
    warnings.push('TIGHT_OPTION_SL: Option SL < 6% of premium risks immediate spike stop-out.');
  }

  return {
    verdict: blocks.length > 0 ? 'BLOCK' : 'PASS',
    segment,
    side,
    entry: roundNseTick(entry),
    stopLoss: roundNseTick(stopLoss),
    target: roundNseTick(target),
    quantity: qty,
    grossRR,
    netRR,
    taxBreakevenMove,
    taxBreakevenPrice,
    chargesAtTarget,
    chargesAtStop,
    istPhase: ist.phase,
    blocks,
    warnings,
  };
}

/**
 * Runtime daemon pre-trade guardrail (blocks wrong trades BEFORE execution in India & Global)
 */
export function evaluateDaemonPreTradeGuard(params: {
  market: 'INDIA' | 'GLOBAL';
  symbol: string;
  shortCode: string;
  strategyLabel: string;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  target: number;
  quantity?: number;
  strictSkillGuard?: boolean;
  instDesk?: {
    fnoBias?: string;
    participants?: Array<{ participant: string; futIdxLongPct?: number }>;
    moneycontrol?: { nifty50?: { advances: number; declines: number } | null };
  } | null;
}): { verdict: 'PASS' | 'BLOCK'; reasons: string[]; netRR: number } {
  const { market, side, entry, stopLoss, target, strictSkillGuard = true } = params;
  const reasons: string[] = [];
  const risk = Math.abs(entry - stopLoss);
  const reward = Math.abs(target - entry);
  const validGeom = side === 'BUY' ? stopLoss < entry && entry < target : target < entry && entry < stopLoss;
  if (!validGeom || risk <= 0 || reward <= 0) {
    return { verdict: 'BLOCK', reasons: ['INVALID_GEOMETRY: Stop/Target invalid relative to Entry'], netRR: 0 };
  }

  const grossRR = reward / risk;
  let netRR = grossRR;

  if (market === 'INDIA') {
    const qty = Math.max(25, Math.round(params.quantity || 75));
    const gate = evaluateIndianRiskGate({
      symbol: params.symbol,
      segment: 'FNO_OPT',
      side: 'BUY', // India execution always buys CE/PE option premium
      entry,
      stopLoss,
      target,
      quantity: qty,
      enforceIstWindow: strictSkillGuard,
    });
    netRR = gate.netRR;
    if (gate.blocks.length > 0) {
      reasons.push(...gate.blocks);
    }
    if (strictSkillGuard && risk / Math.max(1, entry) < 0.06) {
      reasons.push(`TIGHT_OPTION_SL: SL ${((risk / entry) * 100).toFixed(1)}% < 6% noise floor`);
    }
    // Check institutional breadth + FII futures strongly opposing direction
    if (strictSkillGuard && params.instDesk) {
      const fii = params.instDesk.participants?.find((p) => p.participant === 'FII');
      const niftyMc = params.instDesk.moneycontrol?.nifty50;
      const adv = niftyMc?.advances ?? 0;
      const decl = niftyMc?.declines ?? 0;
      const totalB = adv + decl;
      const advPct = totalB > 0 ? (adv / totalB) * 100 : 50;
      const fiiLongPct = fii?.futIdxLongPct ?? 50;
      if (side === 'BUY' && fiiLongPct <= 25 && advPct <= 30 && totalB >= 20) {
        reasons.push(`COUNTER_SMART_MONEY: FII ${fiiLongPct}% Long & Nifty Breadth ${adv}A/${decl}D strongly bearish`);
      } else if (side === 'SELL' && fiiLongPct >= 65 && advPct >= 70 && totalB >= 20) {
        reasons.push(`COUNTER_SMART_MONEY: FII ${fiiLongPct}% Long & Nifty Breadth ${adv}A/${decl}D strongly bullish`);
      }
    }
  } else {
    if (grossRR < 1.5) {
      reasons.push(`LOW_RR: Gross R:R ${grossRR.toFixed(2)} < 1.50 minimum`);
    }
    if (strictSkillGuard && risk / Math.max(1e-6, entry) < 0.0005) {
      reasons.push(`MICRO_NOISE_SL: Stop distance ${( (risk / entry) * 100 ).toFixed(3)}% too tight against spread/wick noise`);
    }
  }

  return {
    verdict: reasons.length > 0 ? 'BLOCK' : 'PASS',
    reasons,
    netRR: Number(netRR.toFixed(2)),
  };
}

function classifyStrategyId(label: string): 'EMA921' | 'NR4' | null {
  const up = (label || '').toUpperCase();
  if (up.includes('NR4')) return 'NR4';
  if (up.includes('9-21') || up.includes('EMA921')) return 'EMA921';
  return null;
}

export function auditStrategiesAndSignals(input: {
  indiaPositions: Array<{
    id: string;
    symbol: string;
    shortCode: string;
    strategyCode: string;
    side: 'BUY' | 'SELL';
    entry: number;
    stop: number;
    target: number;
    quantity: number;
    status: string;
    realizedPnl?: number;
  }>;
  globalTrades: FusionPaperTrade[];
  ema921Signals: Ema921Signal[];
  nr4Signals: Nr4Signal[];
  riskConfig: {
    indiaRiskPerTradePct: number;
    indiaMaxOpenPositions: number;
    globalMaxOpenPositions: number;
    slCooldownMinutes: number;
    strictSkillGuard?: boolean;
    pauseIndiaNewEntries?: boolean;
  };
  blockedHistory: BlockedTradeRecord[];
  instDesk?: {
    fnoBias?: string;
    participants?: Array<{ participant: string; futIdxLongPct?: number }>;
    moneycontrol?: { nifty50?: { advances: number; declines: number } | null };
  } | null;
}): StrategyAuditReport {
  const ist = getIstClockDetails();
  const strictSkillGuardActive = input.riskConfig.strictSkillGuard !== false;

  const accum: Record<
    'EMA921' | 'NR4',
    {
      name: string;
      open: number;
      closed: number;
      wins: number;
      sl: number;
      trail: number;
      pnlInr: number;
      pnlUsd: number;
      sumR: number;
    }
  > = {
    EMA921: { name: '9-21 EMA Pullback & P3', open: 0, closed: 0, wins: 0, sl: 0, trail: 0, pnlInr: 0, pnlUsd: 0, sumR: 0 },
    NR4: { name: 'NR4 Volatility Coil (1:3.5R)', open: 0, closed: 0, wins: 0, sl: 0, trail: 0, pnlInr: 0, pnlUsd: 0, sumR: 0 },
  };

  for (const p of input.indiaPositions) {
    const sid = classifyStrategyId(p.strategyCode);
    if (!sid) continue;
    const s = accum[sid];
    if (p.status === 'OPEN') {
      s.open += 1;
      continue;
    }
    s.closed += 1;
    const pnl = Number(p.realizedPnl ?? 0);
    s.pnlInr += pnl;
    if (p.status === 'TARGET_HIT' || pnl > 0) s.wins += 1;
    if (p.status === 'SL_HIT') s.sl += 1;
    if (p.status === 'TRAIL_SL_HIT') s.trail += 1;
    const riskRs = Math.max(1, Math.abs(p.entry - p.stop) * Math.max(1, p.quantity));
    s.sumR += pnl / riskRs;
  }

  for (const t of input.globalTrades) {
    const sid = classifyStrategyId(t.pairLabel || t.entryModel);
    if (!sid) continue;
    const s = accum[sid];
    if (t.status === 'OPEN') {
      s.open += 1;
      continue;
    }
    s.closed += 1;
    const pnl = Number(t.realizedPnl ?? 0);
    s.pnlUsd += pnl;
    if (t.status === 'T1_2R_HIT' || t.status === 'T2_3R_HIT' || pnl > 0) s.wins += 1;
    if (t.status === 'SL_HIT') s.sl += 1;
    if (t.status === 'TRAIL_SL_HIT') s.trail += 1;
    s.sumR += Number(t.rMultiple ?? 0);
  }

  const strategyStats: StrategyHealthStat[] = (['EMA921', 'NR4'] as const).map((id) => {
    const a = accum[id];
    const winRatePct = a.closed > 0 ? Number(((a.wins / a.closed) * 100).toFixed(1)) : 0;
    const slRatePct = a.closed > 0 ? Number(((a.sl / a.closed) * 100).toFixed(1)) : 0;
    const avgR = a.closed > 0 ? Number((a.sumR / a.closed).toFixed(2)) : 0;
    let status: StrategyHealthStat['status'] = 'HEALTHY';
    let diagnosis = 'Balanced win/loss profile; trailing & structure filters aligned.';
    if (a.closed >= 3 && (slRatePct >= 55 || avgR < 0)) {
      status = 'WEAK';
      diagnosis = `High SL hit rate (${slRatePct}%) or negative avg R (${avgR}R). Widen cooldown & enforce strict S/D + breadth confluence.`;
    } else if (a.closed >= 2 && (slRatePct >= 40 || (a.trail >= 2 && avgR < 0.7))) {
      status = 'NEEDS_TUNING';
      diagnosis =
        a.trail >= 2 && avgR < 0.7
          ? 'Early trailing SL locking small R; let price reach +1.1R before moving SL to breakeven.'
          : 'Moderate SL hits; keep Risk/Trade <= 1% & respect IST/HTF trend gates.';
    } else if (a.closed === 0) {
      diagnosis = 'Clean lean engine ready; waiting for confirmed high-confluence setups.';
    }
    return {
      strategyId: id,
      strategyName: a.name,
      totalClosed: a.closed,
      openCount: a.open,
      wins: a.wins,
      slHits: a.sl,
      trailHits: a.trail,
      winRatePct,
      slRatePct,
      netPnlInr: Number(a.pnlInr.toFixed(2)),
      netPnlUsd: Number(a.pnlUsd.toFixed(2)),
      avgR,
      status,
      diagnosis,
    };
  });

  // Audit all ENTRY_READY signals through the Indian Day Trader Skill Gate
  const signalVerdicts: SignalGuardVerdict[] = [];
  for (const e of (input.ema921Signals || []).filter((x) => x.status === 'ENTRY_READY').slice(0, 10)) {
    const isIndia = e.exchange === 'INDEX';
    const g = evaluateDaemonPreTradeGuard({
      market: isIndia ? 'INDIA' : 'GLOBAL',
      symbol: e.symbol,
      shortCode: e.shortCode,
      strategyLabel: `9-21 EMA ${e.timeframe}`,
      side: e.side,
      entry: e.entryPrice,
      stopLoss: e.stopLoss,
      target: e.target1_2R,
      strictSkillGuard: strictSkillGuardActive,
      instDesk: input.instDesk,
    });
    const reasons = [...g.reasons];
    if (!e.autoTradeEligible && reasons.length === 0) {
      reasons.push(`NON_OPTIMAL_TF: ${e.shortCode} ${e.timeframe} blocked by walk-forward filter`);
    }
    const risk = Math.max(1e-6, Math.abs(e.entryPrice - e.stopLoss));
    const reward = Math.abs(e.target1_2R - e.entryPrice);
    signalVerdicts.push({
      id: `E921:${e.id}`,
      strategy: `9-21 EMA (${e.entryKind === 'P3_REENTRY' ? 'P3' : 'PB'})`,
      symbol: e.symbol,
      shortCode: e.shortCode,
      timeframe: e.timeframe,
      side: e.side,
      entry: e.entryPrice,
      stopLoss: e.stopLoss,
      target: e.target1_2R,
      grossRR: Number((reward / risk).toFixed(2)),
      netRR: g.netRR,
      verdict: reasons.length > 0 ? 'BLOCK' : 'PASS',
      reasons,
    });
  }

  for (const n of (input.nr4Signals || []).filter((x) => x.status === 'ENTRY_READY').slice(0, 8)) {
    const isIndia = n.exchange === 'INDEX';
    const g = evaluateDaemonPreTradeGuard({
      market: isIndia ? 'INDIA' : 'GLOBAL',
      symbol: n.symbol,
      shortCode: n.shortCode,
      strategyLabel: `NR4 ${n.timeframe}`,
      side: n.side,
      entry: n.entryPrice,
      stopLoss: n.stopLoss,
      target: n.target1_3R,
      strictSkillGuard: strictSkillGuardActive,
      instDesk: input.instDesk,
    });
    const reasons = [...g.reasons];
    if (!n.autoTradeEligible && reasons.length === 0) {
      reasons.push(`NON_OPTIMAL_TF: NR4 ${n.shortCode} ${n.timeframe} blocked by walk-forward filter`);
    }
    const risk = Math.max(1e-6, Math.abs(n.entryPrice - n.stopLoss));
    const reward = Math.abs(n.target1_3R - n.entryPrice);
    signalVerdicts.push({
      id: `NR4:${n.id}`,
      strategy: 'NR4 Coil Breakout',
      symbol: n.symbol,
      shortCode: n.shortCode,
      timeframe: n.timeframe,
      side: n.side,
      entry: n.entryPrice,
      stopLoss: n.stopLoss,
      target: n.target1_3R,
      grossRR: Number((reward / risk).toFixed(2)),
      netRR: g.netRR,
      verdict: reasons.length > 0 ? 'BLOCK' : 'PASS',
      reasons,
    });
  }

  const weakCount = strategyStats.filter((s) => s.status === 'WEAK').length;
  const blockedNowCount = signalVerdicts.filter((v) => v.verdict === 'BLOCK').length;

  const proposedFixes: StrategyAutoFix[] = [
    {
      id: 'FIX_STRICT_SKILL_GUARD',
      title: 'Enforce Indian Day Trader Skill Guardrail (09:30–14:30 IST + Net RR >= 1.5 + Smart-Money Check)',
      severity: 'HIGH',
      description:
        'Blocks opening-range chases (09:15–09:30), Hazard Window entries (14:30+ IST), low Net-RR setups (<1.5 after 2026 STT/GST), tight noise SLs, and counter-FII/breadth traps.',
      alreadyApplied: strictSkillGuardActive,
      patch: { strictSkillGuard: true },
    },
    {
      id: 'FIX_SAFE_RISK_1PCT',
      title: 'Cap India Option Risk at 1.0% / Trade (Per Indian Risk Gate Rule)',
      severity: input.riskConfig.indiaRiskPerTradePct > 1.25 ? 'HIGH' : 'LOW',
      description: `Current India risk/trade is ${input.riskConfig.indiaRiskPerTradePct}%. Reducing to 1.0% keeps max 3-loss streaks well within the 3% daily drawdown cap.`,
      alreadyApplied: input.riskConfig.indiaRiskPerTradePct <= 1.0,
      patch: { indiaRiskPerTradePct: 1.0 },
    },
    {
      id: 'FIX_WIDEN_SL_COOLDOWN',
      title: 'Extend Post-SL Re-Entry Cooldown to 60 Mins (Stops Revenge / Chop Whip-Saw)',
      severity: input.riskConfig.slCooldownMinutes < 60 ? 'MEDIUM' : 'LOW',
      description: `Current cooldown is ${input.riskConfig.slCooldownMinutes}m. Extending to 60m prevents re-entering the exact same choppy index range after an SL hit.`,
      alreadyApplied: input.riskConfig.slCooldownMinutes >= 60,
      patch: { slCooldownMinutes: 60 },
    },
    {
      id: 'FIX_CAP_GLOBAL_SLOTS',
      title: 'Limit Global Max Concurrent Open Slots to 3 Highest-Score Setups',
      severity: input.riskConfig.globalMaxOpenPositions > 3 ? 'MEDIUM' : 'LOW',
      description: `Current Global slot cap is ${input.riskConfig.globalMaxOpenPositions}. Tightening to 3 focuses capital strictly on A+ setups (<6% heat).`,
      alreadyApplied: input.riskConfig.globalMaxOpenPositions <= 3,
      patch: { globalMaxOpenPositions: 3 },
    },
  ];

  const summaryBullets: string[] = [
    `IST Session Phase: ${ist.phase} | Strict Skill Guard: ${strictSkillGuardActive ? 'ACTIVE' : 'OFF'}`,
    `Active Lean Core: 9-21 EMA Pullback/P3 & NR4 Volatility Coil (CSIF, Kathy Lien & 9/50 EMA removed to cut load).`,
    `Signal Quality Scan: ${signalVerdicts.filter((v) => v.verdict === 'PASS').length} PASS / ${blockedNowCount} BLOCKED right now.`,
  ];
  if (weakCount > 0) {
    summaryBullets.push(`${weakCount} strategy bucket(s) showing elevated SL hits — auto-fix available below.`);
  }

  return {
    generatedAtIst: ist.timeStr,
    istPhase: ist.phase,
    canOpenIndiaIntraday: ist.inPrimaryWindow && !input.riskConfig.pauseIndiaNewEntries,
    strictSkillGuardActive,
    skillSource: 'nse-bse-hybrid-trader (Indian Day Trader Skill + 2026 Tax Gate)',
    overallVerdict: weakCount > 0 ? 'ACTION_NEEDED' : blockedNowCount > 0 ? 'CAUTION' : 'STRONG',
    summaryBullets,
    strategyStats,
    signalVerdicts,
    blockedHistory: input.blockedHistory.slice(0, 25),
    proposedFixes,
  };
}

export const INDIAN_DAY_TRADER_SKILL_PROMPT = `
=== INTEGRATED SKILL PACK: INDIAN DAY TRADER SKILL (nse-bse-hybrid-trader) ===
You MUST strictly apply this deterministic institutional playbook alongside live market data:
1. IST SESSION ARCHITECTURE (Asia/Kolkata):
   - 09:00-09:15 Pre-Open: Observe equilibrium & GIFT Nifty gap; NO market orders.
   - 09:15-09:30 Opening Range (Initial Balance): Record 15m ORH/ORL; NEVER chase opening spikes.
   - 09:30-14:30 Primary Execution Window: Valid window for fresh intraday Index/Equity entries.
   - 14:30-15:10 HAZARD WINDOW: BLOCK all new intraday entries; only manage trailing exits.
   - 15:10-15:20 Auto Square-Off Zone: Exit intraday positions before broker 15:15 square-off fees.
2. 3-SCREEN MULTI-TIMEFRAME + 0-6 CONFLUENCE MATRIX:
   - Screen 1 (HTF Bias): Daily/Weekly 20/50/200 EMA + PDH/PDL/PDC. Never fight HTF bias.
   - Screen 2 (Setup Zone): 15m Anchored VWAP, 15m ORH/ORL, Fib Golden Pocket (50%-61.8%), Unmitigated OB/FVG.
   - Screen 3 (Execution): 5m Confirmation Candle Close + structural Invalidation Stop (>= 1.0x ATR, Rs. 0.05 tick).
   - Score < 3/6 = HARD NO-TRADE. Score 3 = half risk (0.5%). Score 4-6 = full risk (1.0%).
3. LUXALGO SMC & DEMAND/SUPPLY DISCIPLINE:
   - Require BOS/CHoCH, unmitigated Order Block / fresh Demand-Supply zone (skip already-used/mitigated zones), FVG 50% CE, Discount (<50% Equilibrium) for Longs, Premium (>50% Equilibrium) for Shorts, OTE 61.8%-78.6%.
4. 2026 INDIAN STATUTORY TAX & NET R:R GATE (NON-NEGOTIABLE):
   - Factor 2026 taxes: Opt Sell STT 0.15%, Fut Sell STT 0.05%, Eq Intraday Sell STT 0.025%, NSE Txn + SEBI Rs.10/Cr + Stamp Duty + 18% GST + Brokerage.
   - Minimum Net R:R after taxes >= 1.50 (BLOCK any trade with Net R:R < 1.50).
   - Max risk/trade = 1.0% default (2.0% hard cap), Max daily drawdown = 3.0%, Max portfolio heat = 6.0%.
5. REGULATORY & TRAP VETOES (STOP BAD TRADES):
   - BLOCK F&O trades on Ban List (>95% MWPL), ASM/GSM stocks for intraday, <1.0% near Circuit Bands, Pre-Results Earnings shock traps, and Friday chop/Expiry late-day theta decay (>13:30 IST tight-SL OTM buys).
6. 4-STAGE PROGRESSIVE HYBRID TRAILING STOP:
   - 0R to <1R: Keep initial structural SL.
   - >=1.0R: Move SL to tax-adjusted breakeven.
   - >=2.0R: Trail by 1.5x ATR behind peak close.
   - >=3.0R+: Trail tightly beneath confirmed swing structure.
7. STRATEGY AUDIT & AUTO-FIX AUTHORITY:
   - Read the LIVE STRATEGY AUDIT & BLOCKED TRADES DATA injected in context. Explicitly call out which strategy has weak win rate / early SL hits, which signals were BLOCKED and WHY, and tell the user clearly what fix/adjustment to apply (or confirm applied fixes).
8. MANDATORY SHORT RISK NOTICE:
   - Conclude trade levels with a concise 1-line educational / capital-at-risk reminder to verify orders on the broker terminal.
`.trim();
