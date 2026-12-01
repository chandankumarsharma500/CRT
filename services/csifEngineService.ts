import {
  ScannerBar,
  NSE_UNIVERSE,
  fetchScannerCandles,
  analyzeScanner5Daily,
  analyzeScanner5IntradayORB,
  computeSectorStrength,
  sizeScanner5PaperPosition,
  auditTradeRisk,
  buildScanner5Alerts,
} from './scanner5Service';

// ============================================================================
// CSIF 20-AGENT ROSTER (7 Native CSIF Agents + 13 NSE Day Trader Skills)
// Ported from nsdlshahpur-wq/Algos-5.0 (feature/csif-20-agent-integration)
// ============================================================================

export const CSIF_AGENTS = [
  'Scout',
  'Cartographer',
  'Hunter',
  'Analyst',
  'Guardian',
  'Executioner',
  'Chronicler',
] as const;

export type CsifAgentName = (typeof CSIF_AGENTS)[number];

export interface NseDayTraderSkill {
  id: string;
  name: string;
  role: string;
  command: string | null;
  runtime: 'router_only' | 'deterministic_cli';
}

export const NSE_DAY_TRADER_SKILLS: NseDayTraderSkill[] = [
  { id: 'nse-trader', name: 'NSE Trader Router', role: 'Workflow routing & orchestration guide', command: null, runtime: 'router_only' },
  { id: 'nse-trader-market', name: 'Market', role: 'NIFTY, VIX, breadth, sectors, FII/DII pulse', command: 'market', runtime: 'deterministic_cli' },
  { id: 'nse-trader-scanner', name: 'Scanner', role: 'NSE equity setup discovery (20D BO, Bull Flag, MA20)', command: 'scanner', runtime: 'deterministic_cli' },
  { id: 'nse-trader-flows', name: 'Flows', role: 'Option Chain OI walls, PCR & institutional flow', command: 'flows', runtime: 'deterministic_cli' },
  { id: 'nse-trader-news', name: 'News', role: 'NSE symbol announcements & volatility shock watch', command: 'news', runtime: 'deterministic_cli' },
  { id: 'nse-trader-analyst', name: 'Analyst', role: 'Technical & multi-timeframe quantitative profile', command: 'analyst', runtime: 'deterministic_cli' },
  { id: 'nse-trader-entry', name: 'Entry', role: 'Completed 5-minute ORB & FVG entry confirmation', command: 'entry', runtime: 'deterministic_cli' },
  { id: 'nse-trader-exit', name: 'Exit', role: 'Stop-loss, 2R target, R-multiple & flat-by check', command: 'exit', runtime: 'deterministic_cli' },
  { id: 'nse-trader-timemachine', name: 'Time Machine', role: 'Historical CSIF 5m replay & simulation', command: 'timemachine', runtime: 'deterministic_cli' },
  { id: 'nse-trader-budget', name: 'Budget', role: 'Whole-share/lot 0.5% risk position sizing', command: 'budget', runtime: 'deterministic_cli' },
  { id: 'nse-trader-risk', name: 'Risk', role: 'Mandatory PASS/BLOCK ticket gate', command: 'risk', runtime: 'deterministic_cli' },
  { id: 'nse-trader-broker', name: 'Broker Ticket', role: 'Portable manual order ticket preparation', command: 'ticket', runtime: 'deterministic_cli' },
  { id: 'nse-trader-alerts', name: 'Alerts', role: 'Live price, ORB & stop/target trigger reminders', command: 'alerts', runtime: 'deterministic_cli' },
];

export function getCsif20AgentRoster() {
  return {
    total: CSIF_AGENTS.length + NSE_DAY_TRADER_SKILLS.length,
    csifAgents: CSIF_AGENTS.map((name) => ({
      name,
      group: 'CSIF' as const,
      runtime: 'native_csif_engine' as const,
    })),
    nseSkills: NSE_DAY_TRADER_SKILLS.map((s) => ({
      ...s,
      group: 'NSE Day Trader' as const,
    })),
  };
}

// ============================================================================
// CSIF ENGINE (engine.py) — CRT + SMC MSS + ICT Displacement + FVG + S/D
// ============================================================================

export interface CsifZone {
  low: number;
  high: number;
  createdAt: string;
  direction: 'BULLISH' | 'BEARISH';
}

export interface CsifSetup {
  symbol: string;
  exchange: 'NSE' | 'BSE';
  mode: 'intraday' | 'swing';
  direction: 'BULLISH' | 'BEARISH';
  timestamp: string;
  entryReference: number;
  stop: number;
  target: number;
  riskReward: number;
  score: number;
  crtWindow: '15M' | '1H';
  crtHigh: number;
  crtLow: number;
  crtSweepExtreme: number;
  fvgLow: number;
  fvgHigh: number;
  zoneType: 'DEMAND' | 'SUPPLY';
  zoneLow: number;
  zoneHigh: number;
  zoneCreatedAt: string;
  confirmations: string[];
  invalidationRule: string;
}

export interface CsifAgentEvent {
  agent: CsifAgentName;
  status: 'PASS' | 'INFO' | 'NO_SETUP' | 'REJECT' | 'APPROVED' | 'VETO' | 'PAPER_OPENED' | 'NOT_SENT';
  detail: string;
  meta?: Record<string, unknown>;
}

export interface CsifAgentPolicy {
  minScore: number;
  minRewardRisk: number;
  riskPerTradePct: number;
  maxNotionalPct: number;
  dailyLossLimitPct: number;
  maxOpenPositions: number;
  maxTotalOpenRiskPct: number;
}

export const DEFAULT_CSIF_POLICY: CsifAgentPolicy = {
  minScore: 80,
  minRewardRisk: 2.0,
  riskPerTradePct: 0.5,
  maxNotionalPct: 20,
  dailyLossLimitPct: 1.0,
  maxOpenPositions: 4,
  maxTotalOpenRiskPct: 1.5,
};

export interface CsifSignalResult {
  signal: CsifSetup;
  approved: boolean;
  vetoReasons: string[];
  recommendedQty: number;
  estimatedRisk: number;
  agents: CsifAgentEvent[];
}

export interface CsifMultiAgentReport {
  system: 'CSIF Multi-Agent';
  mode: 'PAPER_ONLY' | 'RESEARCH_ONLY';
  symbol: string;
  exchange: 'NSE' | 'BSE';
  barCount: number;
  htfBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  candidateCount: number;
  events: CsifAgentEvent[];
  results: CsifSignalResult[];
}

function smaLast(values: number[], period: number): number | null {
  if (values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

function atrLast(bars: ScannerBar[], period = 14): number | null {
  if (bars.length <= period) return null;
  let trSum = 0;
  const start = bars.length - period;
  for (let i = start; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    trSum += tr;
  }
  return trSum / period;
}

export function resampleBars(bars: ScannerBar[], minutes: 15 | 60): ScannerBar[] {
  if (bars.length === 0) return [];
  const bucketMs = minutes * 60 * 1000;
  const buckets = new Map<number, ScannerBar>();
  for (const b of bars) {
    const key = Math.floor(b.timestamp / bucketMs) * bucketMs;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        time: new Date(key).toISOString(),
        timestamp: key,
        open: b.open,
        high: b.high,
        low: b.low,
        close: b.close,
        volume: b.volume,
      });
    } else {
      existing.high = Math.max(existing.high, b.high);
      existing.low = Math.min(existing.low, b.low);
      existing.close = b.close;
      existing.volume += b.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
}

function confirmedSwings(bars: ScannerBar[], left = 2, right = 2) {
  const highs: Array<{ index: number; price: number }> = [];
  const lows: Array<{ index: number; price: number }> = [];
  for (let pivot = left; pivot < bars.length - right; pivot++) {
    let maxH = -Infinity;
    let minL = Infinity;
    for (let k = pivot - left; k <= pivot + right; k++) {
      if (bars[k].high > maxH) maxH = bars[k].high;
      if (bars[k].low < minL) minL = bars[k].low;
    }
    if (bars[pivot].high === maxH) highs.push({ index: pivot + right, price: bars[pivot].high });
    if (bars[pivot].low === minL) lows.push({ index: pivot + right, price: bars[pivot].low });
  }
  return { highs, lows };
}

export function computeCsifHtfBias(hourly: ScannerBar[]): 'BULLISH' | 'BEARISH' | 'NEUTRAL' {
  const closes = hourly.map((b) => b.close);
  const fast = smaLast(closes, 20);
  const slow = smaLast(closes, 50);
  const priorFast = closes.length > 20 ? smaLast(closes.slice(0, -1), 20) : null;
  if (fast === null || slow === null || priorFast === null) return 'NEUTRAL';
  const lastClose = closes[closes.length - 1];
  if (fast > slow && fast > priorFast && lastClose > fast) return 'BULLISH';
  if (fast < slow && fast < priorFast && lastClose < fast) return 'BEARISH';
  return 'NEUTRAL';
}

function latestCompleted(series: ScannerBar[], asofMs: number, widthMin: number): ScannerBar | null {
  const widthMs = widthMin * 60 * 1000;
  for (let i = series.length - 1; i >= 0; i--) {
    if (series[i].timestamp + widthMs <= asofMs) return series[i];
  }
  return null;
}

function detectCrtSweep(
  raw: ScannerBar[],
  direction: 'BULLISH' | 'BEARISH',
  lookback = 18,
  q15Pre?: ScannerBar[],
  q60Pre?: ScannerBar[]
): {
  label: '15M' | '1H';
  high: number;
  low: number;
  extreme: number;
  timestamp: number;
} | null {
  const q15 = q15Pre ?? resampleBars(raw, 15);
  const q60 = q60Pre ?? resampleBars(raw, 60);
  const start = Math.max(0, raw.length - lookback);
  let best: {
    idx: number;
    label: '15M' | '1H';
    high: number;
    low: number;
    extreme: number;
    timestamp: number;
  } | null = null;

  for (let idx = start; idx < raw.length; idx++) {
    const exec = raw[idx];
    const asofMs = exec.timestamp + 5 * 60 * 1000;
    const windows: Array<{ label: '15M' | '1H'; series: ScannerBar[]; width: number }> = [
      { label: '15M', series: q15, width: 15 },
      { label: '1H', series: q60, width: 60 },
    ];
    for (const w of windows) {
      const ref = latestCompleted(w.series, asofMs, w.width);
      if (!ref) continue;
      if (direction === 'BULLISH' && exec.low < ref.low && exec.close > ref.low) {
        best = { idx, label: w.label, high: ref.high, low: ref.low, extreme: exec.low, timestamp: exec.timestamp };
      } else if (direction === 'BEARISH' && exec.high > ref.high && exec.close < ref.high) {
        best = { idx, label: w.label, high: ref.high, low: ref.low, extreme: exec.high, timestamp: exec.timestamp };
      }
    }
  }
  return best
    ? { label: best.label, high: best.high, low: best.low, extreme: best.extreme, timestamp: best.timestamp }
    : null;
}

function detectMss(bars: ScannerBar[], direction: 'BULLISH' | 'BEARISH'): boolean {
  if (bars.length < 8) return false;
  const { highs, lows } = confirmedSwings(bars.slice(0, -1));
  const current = bars[bars.length - 1];
  if (direction === 'BULLISH') {
    const levels = highs.filter((h) => h.index < bars.length - 1).map((h) => h.price);
    return levels.length > 0 && current.close > levels[levels.length - 1];
  }
  const levels = lows.filter((l) => l.index < bars.length - 1).map((l) => l.price);
  return levels.length > 0 && current.close < levels[levels.length - 1];
}

function detectDisplacement(bars: ScannerBar[], direction: 'BULLISH' | 'BEARISH'): boolean {
  const curAtr = atrLast(bars.slice(0, -1), 14);
  if (curAtr === null) return false;
  const bar = bars[bars.length - 1];
  if (Math.abs(bar.close - bar.open) < curAtr * 0.8) return false;
  return direction === 'BULLISH' ? bar.close > bar.open : bar.close < bar.open;
}

function detectRecentFvg(bars: ScannerBar[], direction: 'BULLISH' | 'BEARISH', maxAge = 12): CsifZone | null {
  if (bars.length < 4) return null;
  const curIdx = bars.length - 1;
  const first = Math.max(2, curIdx - maxAge);
  const last = bars[curIdx];
  for (let i = curIdx - 1; i >= first; i--) {
    const a = bars[i - 2];
    const c = bars[i];
    if (direction === 'BULLISH' && c.low > a.high) {
      const zone: CsifZone = { low: a.high, high: c.low, createdAt: c.time, direction };
      if (last.low <= zone.high && last.high >= zone.low && last.close > zone.low) return zone;
    }
    if (direction === 'BEARISH' && c.high < a.low) {
      const zone: CsifZone = { low: c.high, high: a.low, createdAt: c.time, direction };
      if (last.high >= zone.low && last.low <= zone.high && last.close < zone.high) return zone;
    }
  }
  return null;
}

function detectSupplyDemandZone(bars: ScannerBar[], direction: 'BULLISH' | 'BEARISH', maxAge = 36): CsifZone | null {
  if (bars.length < 20) return null;
  const history = bars.slice(0, -1);
  const current = bars[bars.length - 1];
  const curAtr = atrLast(history, 14);
  if (curAtr === null) return null;
  const start = Math.max(2, history.length - maxAge);

  for (let impIdx = history.length - 1; impIdx >= start; impIdx--) {
    const impulse = history[impIdx];
    const body = Math.abs(impulse.close - impulse.open);
    const directional = direction === 'BULLISH' ? impulse.close > impulse.open : impulse.close < impulse.open;
    if (!directional || body < curAtr * 0.8) continue;

    for (let baseIdx = impIdx - 1; baseIdx >= Math.max(0, impIdx - 3); baseIdx--) {
      const base = history[baseIdx];
      const opposing = direction === 'BULLISH' ? base.close < base.open : base.close > base.open;
      if (!opposing) continue;

      const zoneLow = direction === 'BULLISH' ? base.low : Math.min(base.open, base.close);
      const zoneHigh = direction === 'BULLISH' ? Math.max(base.open, base.close) : base.high;
      const mid = (zoneLow + zoneHigh) / 2;
      const held =
        direction === 'BULLISH'
          ? current.low <= zoneHigh && current.high >= zoneLow && current.close > mid
          : current.high >= zoneLow && current.low <= zoneHigh && current.close < mid;
      if (!held) continue;

      const later = history.slice(baseIdx + 1);
      if (direction === 'BULLISH' && later.some((x) => x.close < zoneLow)) continue;
      if (direction === 'BEARISH' && later.some((x) => x.close > zoneHigh)) continue;
      return { low: zoneLow, high: zoneHigh, createdAt: base.time, direction };
    }
  }
  return null;
}

function evaluateEntrySignal(
  bars: ScannerBar[],
  raw: ScannerBar[],
  symbol: string,
  exchange: 'NSE' | 'BSE',
  mode: 'intraday' | 'swing',
  minimumScore = 80,
  minRr = 2.0,
  q15Pre?: ScannerBar[],
  q60Pre?: ScannerBar[]
): CsifSetup | null {
  if (bars.length < 60 || raw.length < 250) return null;
  const q15 = q15Pre ?? resampleBars(raw, 15);
  const q60 = q60Pre ?? resampleBars(raw, 60);
  const bias = computeCsifHtfBias(q60);
  if (bias === 'NEUTRAL') return null;
  const direction = bias;

  const crt = detectCrtSweep(raw, direction, 18, q15, q60);
  if (!crt) return null;

  const confirmationBars = bars.slice(0, -1);
  if (!detectMss(confirmationBars, direction)) return null;
  if (!detectDisplacement(confirmationBars, direction)) return null;
  if (crt.timestamp >= confirmationBars[confirmationBars.length - 1].timestamp) return null;

  const zone = detectRecentFvg(bars, direction);
  const sdZone = detectSupplyDemandZone(bars, direction);
  if (!zone || !sdZone) return null;
  if (Math.max(zone.low, sdZone.low) > Math.min(zone.high, sdZone.high)) return null;

  const retest = bars[bars.length - 1];
  const entry = (zone.low + zone.high) / 2;
  if (entry < sdZone.low || entry > sdZone.high) return null;

  const stop = direction === 'BULLISH' ? Math.min(crt.extreme, sdZone.low) : Math.max(crt.extreme, sdZone.high);
  const risk = direction === 'BULLISH' ? entry - stop : stop - entry;
  if (risk <= 0) return null;

  const minTarget = direction === 'BULLISH' ? entry + minRr * risk : entry - minRr * risk;
  const liquidity = direction === 'BULLISH' ? crt.high : crt.low;
  const target =
    direction === 'BULLISH'
      ? liquidity >= minTarget
        ? liquidity
        : minTarget
      : liquidity <= minTarget
      ? liquidity
      : minTarget;

  const rr = Math.abs(target - entry) / risk;
  if (rr < minRr) return null;

  const confirmations = [
    '1H bias aligned',
    `${crt.label} CRT sweep + close back inside`,
    'SMC MSS',
    'ICT displacement',
    'FVG retest',
    `${direction === 'BULLISH' ? 'Demand' : 'Supply'} zone retest + FVG overlap`,
  ];

  let score = 90;
  const equilibrium = (crt.high + crt.low) / 2;
  if ((direction === 'BULLISH' && entry <= equilibrium) || (direction === 'BEARISH' && entry >= equilibrium)) {
    score += 10;
    confirmations.push('Discount/premium alignment');
  }

  const lastRaw = raw[raw.length - 1];
  const swept = new Set<string>();
  const asofMs = lastRaw.timestamp + 5 * 60 * 1000;
  for (const [label, series, width] of [
    ['15M', q15, 15] as const,
    ['1H', q60, 60] as const,
  ]) {
    const completed = latestCompleted(series, asofMs, width);
    if (completed) {
      if (direction === 'BULLISH' && lastRaw.low < completed.low && lastRaw.close > completed.low) swept.add(label);
      if (direction === 'BEARISH' && lastRaw.high > completed.high && lastRaw.close < completed.high) swept.add(label);
    }
  }
  if (swept.has('15M') && swept.has('1H')) {
    score += 5;
    confirmations.push('15M + 1H CRT confluence');
  }

  score = Math.min(100, score);
  if (score < minimumScore) return null;

  const outTs = new Date(retest.timestamp + (mode === 'intraday' ? 5 : 60) * 60 * 1000).toISOString();
  return {
    symbol,
    exchange,
    mode,
    direction,
    timestamp: outTs,
    entryReference: Number(entry.toFixed(2)),
    stop: Number(stop.toFixed(2)),
    target: Number(target.toFixed(2)),
    riskReward: Number(rr.toFixed(2)),
    score,
    crtWindow: crt.label,
    crtHigh: Number(crt.high.toFixed(2)),
    crtLow: Number(crt.low.toFixed(2)),
    crtSweepExtreme: Number(crt.extreme.toFixed(2)),
    fvgLow: Number(zone.low.toFixed(2)),
    fvgHigh: Number(zone.high.toFixed(2)),
    zoneType: direction === 'BULLISH' ? 'DEMAND' : 'SUPPLY',
    zoneLow: Number(sdZone.low.toFixed(2)),
    zoneHigh: Number(sdZone.high.toFixed(2)),
    zoneCreatedAt: sdZone.createdAt,
    confirmations,
    invalidationRule: 'A completed close beyond the sweep extreme invalidates the setup',
  };
}

export function scanCsifSignals(
  rawBars: ScannerBar[],
  symbol: string,
  exchange: 'NSE' | 'BSE' = 'NSE',
  modes: Array<'intraday' | 'swing'> = ['intraday', 'swing'],
  minimumScore = 80,
  minRr = 2.0
): CsifSetup[] {
  const raw = [...rawBars].sort((a, b) => a.timestamp - b.timestamp);
  const q15 = resampleBars(raw, 15);
  const q60 = resampleBars(raw, 60);
  const out: CsifSetup[] = [];
  for (const mode of modes) {
    const working = mode === 'intraday' ? raw : q60;
    const setup = evaluateEntrySignal(working, raw, symbol, exchange, mode, minimumScore, minRr, q15, q60);
    if (setup) out.push(setup);
  }
  return out;
}

export function runCsifMultiAgentScan(
  bars: ScannerBar[],
  symbol: string,
  exchange: 'NSE' | 'BSE' = 'NSE',
  modes: Array<'intraday' | 'swing'> = ['intraday', 'swing'],
  options?: {
    policy?: Partial<CsifAgentPolicy>;
    capital?: number;
    dailyRealizedPnl?: number;
    executePaper?: boolean;
    existingOpenPositions?: Array<{ symbol: string; estimatedMaxLoss: number }>;
  }
): CsifMultiAgentReport {
  const rules: CsifAgentPolicy = { ...DEFAULT_CSIF_POLICY, ...(options?.policy ?? {}) };
  const capital = Math.max(1000, options?.capital ?? 100000);
  const dailyRealizedPnl = options?.dailyRealizedPnl ?? 0;
  const executePaper = Boolean(options?.executePaper);
  const existing = options?.existingOpenPositions ?? [];

  const ordered = [...bars].sort((a, b) => a.timestamp - b.timestamp);
  const htfBias = computeCsifHtfBias(resampleBars(ordered, 60));

  const baseEvents: CsifAgentEvent[] = [
    {
      agent: 'Scout',
      status: ordered.length >= 250 ? 'PASS' : 'NO_SETUP',
      detail: `Validated ${ordered.length} completed 5m bars for ${exchange}:${symbol} (HTF 1H Bias: ${htfBias})`,
      meta: { barCount: ordered.length, lastBar: ordered[ordered.length - 1]?.time },
    },
  ];

  const candidates = scanCsifSignals(ordered, symbol, exchange, modes, rules.minScore, rules.minRewardRisk);

  baseEvents.push({
    agent: 'Cartographer',
    status: candidates.length > 0 ? 'PASS' : 'INFO',
    detail: `Mapped 15M/1H CRT sweeps, FVG imbalances & Supply/Demand zones (${candidates.length} candidate${candidates.length === 1 ? '' : 's'})`,
  });
  baseEvents.push({
    agent: 'Hunter',
    status: candidates.length > 0 ? 'PASS' : 'NO_SETUP',
    detail:
      candidates.length > 0
        ? `CSIF engine detected ${candidates.length} confluence setup(s)`
        : `No full CRT + MSS + Displacement + FVG/SD overlap on current bar (Bias ${htfBias})`,
  });

  const results: CsifSignalResult[] = candidates.map((candidate) => {
    const agentLog: CsifAgentEvent[] = [...baseEvents];
    const required = ['1H bias aligned', 'SMC MSS', 'ICT displacement', 'FVG retest'];
    const confSet = new Set(candidate.confirmations);
    const hasSd = candidate.confirmations.some((c) => c.includes('zone retest + FVG overlap'));
    const analystOk = required.every((r) => confSet.has(r)) && hasSd && candidate.score >= rules.minScore;

    agentLog.push({
      agent: 'Analyst',
      status: analystOk ? 'PASS' : 'REJECT',
      detail: `Deterministic checklist review (Score ${candidate.score}/100, R:R 1:${candidate.riskReward})`,
    });

    const riskPerShare =
      candidate.direction === 'BULLISH'
        ? candidate.entryReference - candidate.stop
        : candidate.stop - candidate.entryReference;
    const reward =
      candidate.direction === 'BULLISH'
        ? candidate.target - candidate.entryReference
        : candidate.entryReference - candidate.target;
    const rr = riskPerShare > 0 ? reward / riskPerShare : 0;

    const qtyByRisk =
      riskPerShare > 0 ? Math.floor((capital * (rules.riskPerTradePct / 100)) / riskPerShare) : 0;
    const qtyByNotional =
      candidate.entryReference > 0 ? Math.floor((capital * (rules.maxNotionalPct / 100)) / candidate.entryReference) : 0;
    const quantity = Math.max(0, Math.min(qtyByRisk, qtyByNotional));

    const existingRisk = existing.reduce((s, p) => s + p.estimatedMaxLoss, 0);
    const candidateRisk = Number((quantity * Math.max(0, riskPerShare)).toFixed(2));
    const dailyLossHit = dailyRealizedPnl <= -(capital * (rules.dailyLossLimitPct / 100));
    const sameSymbolOpen = existing.some((p) => p.symbol === symbol || p.symbol === `${symbol}.NS` || p.symbol === `${symbol}.BO`);

    const guardReasons: string[] = [];
    if (!analystOk) guardReasons.push('Analyst checklist rejected setup');
    if (riskPerShare <= 0 || reward <= 0 || rr + 1e-9 < rules.minRewardRisk) {
      guardReasons.push(`RR below 1:${rules.minRewardRisk}`);
    }
    if (quantity < 1) guardReasons.push('Position size zero under risk/notional caps');
    if (dailyLossHit) guardReasons.push('Daily realized-loss limit reached');
    if (existing.length >= rules.maxOpenPositions) guardReasons.push('Max open positions reached');
    if (sameSymbolOpen) guardReasons.push('Open position already exists for this symbol');
    if (candidateRisk + existingRisk > capital * (rules.maxTotalOpenRiskPct / 100) + 1e-9) {
      guardReasons.push('Aggregate open portfolio risk cap exceeded');
    }

    const approved = guardReasons.length === 0;
    agentLog.push({
      agent: 'Guardian',
      status: approved ? 'APPROVED' : 'VETO',
      detail: approved
        ? `All risk gates PASSED (Qty ${quantity}, Max Risk ₹${candidateRisk})`
        : `VETO: ${guardReasons.join('; ')}`,
    });

    agentLog.push({
      agent: 'Executioner',
      status: executePaper && approved ? 'PAPER_OPENED' : 'NOT_SENT',
      detail:
        executePaper && approved
          ? `Opened in local PAPER_ONLY ledger (${quantity} @ ₹${candidate.entryReference})`
          : 'Research mode or Guardian VETO — no order dispatched',
    });

    agentLog.push({
      agent: 'Chronicler',
      status: 'PASS',
      detail: `Audit chronicle recorded (${candidate.mode.toUpperCase()} ${candidate.direction} · Score ${candidate.score})`,
    });

    return {
      signal: candidate,
      approved,
      vetoReasons: guardReasons,
      recommendedQty: quantity,
      estimatedRisk: candidateRisk,
      agents: agentLog,
    };
  });

  if (candidates.length === 0) {
    baseEvents.push({
      agent: 'Analyst',
      status: 'NO_SETUP',
      detail: 'Skipped — awaiting Hunter setup candidate',
    });
    baseEvents.push({
      agent: 'Guardian',
      status: 'INFO',
      detail: 'Standby — hard risk gate armed',
    });
    baseEvents.push({
      agent: 'Executioner',
      status: 'NOT_SENT',
      detail: 'Standby — no order queued',
    });
    baseEvents.push({
      agent: 'Chronicler',
      status: 'PASS',
      detail: `Scan cycle chronicled (${exchange}:${symbol} · 0 candidates)`,
    });
  }

  return {
    system: 'CSIF Multi-Agent',
    mode: executePaper ? 'PAPER_ONLY' : 'RESEARCH_ONLY',
    symbol,
    exchange,
    barCount: ordered.length,
    htfBias,
    candidateCount: candidates.length,
    events: results[0]?.agents ?? baseEvents,
    results,
  };
}

// ============================================================================
// CSIF HISTORICAL BACKTEST (csif/backtest.py)
// ============================================================================

export interface CsifBacktestTrade {
  mode: string;
  direction: 'BULLISH' | 'BEARISH';
  entryTime: string;
  exitTime: string;
  entry: number;
  exit: number;
  stop: number;
  target: number;
  qty: number;
  exitReason: 'target' | 'stop' | 'intraday_end_of_day';
  netPnl: number;
}

export interface CsifBacktestReport {
  symbol: string;
  barCount: number;
  tradeCount: number;
  winRatePct: number;
  netPnl: number;
  maxDrawdownPct: number;
  endingEquity: number;
  trades: CsifBacktestTrade[];
}

export function runCsifHistoricalBacktest(
  bars: ScannerBar[],
  symbol: string,
  exchange: 'NSE' | 'BSE' = 'NSE',
  options?: {
    initialCapital?: number;
    riskPct?: number;
    feeBps?: number;
    slippageBps?: number;
    modes?: Array<'intraday' | 'swing'>;
  }
): CsifBacktestReport {
  const ordered = [...bars].sort((a, b) => a.timestamp - b.timestamp);
  const initialCapital = options?.initialCapital ?? 100000;
  const riskPct = options?.riskPct ?? 0.5;
  const feeBps = options?.feeBps ?? 5;
  const slippageBps = options?.slippageBps ?? 5;
  const modes = options?.modes ?? ['intraday', 'swing'];

  let cash = initialCapital;
  const equityCurve: number[] = [cash];
  const trades: CsifBacktestTrade[] = [];
  let position: {
    mode: string;
    direction: 'BULLISH' | 'BEARISH';
    entryTime: string;
    entry: number;
    stop: number;
    target: number;
    qty: number;
  } | null = null;
  const dailyRealized = new Map<string, number>();
  const dailyCount = new Map<string, number>();
  const warmup = Math.min(300, Math.max(80, Math.floor(ordered.length * 0.25)));

  for (let i = warmup; i < ordered.length - 1; i++) {
    const history = ordered.slice(Math.max(0, i - 900), i + 1);
    const signals = scanCsifSignals(history, symbol, exchange, modes, 80, 2.0);
    const bar = ordered[i];
    const day = bar.time.slice(0, 10);

    if (position) {
      let exitPrice: number | null = null;
      let exitReason: CsifBacktestTrade['exitReason'] | null = null;
      let exitTime = bar.time;

      if (position.mode === 'intraday' && day !== position.entryTime.slice(0, 10)) {
        const prior = ordered[i - 1];
        exitPrice = prior.close;
        exitReason = 'intraday_end_of_day';
        exitTime = prior.time;
      } else if (position.direction === 'BULLISH') {
        if (bar.low <= position.stop) {
          exitPrice = position.stop;
          exitReason = 'stop';
        } else if (bar.high >= position.target) {
          exitPrice = position.target;
          exitReason = 'target';
        }
      } else {
        if (bar.high >= position.stop) {
          exitPrice = position.stop;
          exitReason = 'stop';
        } else if (bar.low <= position.target) {
          exitPrice = position.target;
          exitReason = 'target';
        }
      }

      if (exitPrice !== null && exitReason !== null) {
        const gross =
          (exitPrice - position.entry) * position.qty * (position.direction === 'BULLISH' ? 1 : -1);
        const costs = (position.entry + exitPrice) * position.qty * ((feeBps + slippageBps) / 10000);
        const net = Number((gross - costs).toFixed(2));
        cash += net;
        dailyRealized.set(day, (dailyRealized.get(day) ?? 0) + net);
        trades.push({
          ...position,
          exitTime,
          exit: Number(exitPrice.toFixed(2)),
          exitReason,
          netPnl: net,
        });
        position = null;
      }
    }

    if (!position && signals.length > 0) {
      const dPnl = dailyRealized.get(day) ?? 0;
      const dCnt = dailyCount.get(day) ?? 0;
      if (dPnl > -(initialCapital * 0.01) && dCnt < 2) {
        const top = [...signals].sort((a, b) => b.score - a.score || b.riskReward - a.riskReward)[0];
        const nextBar = ordered[i + 1];
        const fill = nextBar.open;
        if (fill >= top.fvgLow && fill <= top.fvgHigh) {
          const rps = top.direction === 'BULLISH' ? fill - top.stop : top.stop - fill;
          if (rps > 0 && Math.abs(top.target - fill) / rps >= 2.0) {
            const qty = Math.min(
              Math.floor((cash * (riskPct / 100)) / rps),
              Math.floor((cash * 0.2) / fill)
            );
            if (qty >= 1) {
              position = {
                mode: top.mode,
                direction: top.direction,
                entryTime: nextBar.time,
                entry: Number(fill.toFixed(2)),
                stop: top.stop,
                target: top.target,
                qty,
              };
              dailyCount.set(day, dCnt + 1);
            }
          }
        }
      }
    }

    equityCurve.push(cash);
  }

  let peak = initialCapital;
  let maxDd = 0;
  for (const eq of equityCurve) {
    if (eq > peak) peak = eq;
    const dd = peak > 0 ? ((peak - eq) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }

  const wins = trades.filter((t) => t.netPnl > 0).length;
  return {
    symbol,
    barCount: ordered.length,
    tradeCount: trades.length,
    winRatePct: trades.length > 0 ? Number(((wins / trades.length) * 100).toFixed(2)) : 0,
    netPnl: Number((cash - initialCapital).toFixed(2)),
    maxDrawdownPct: Number(maxDd.toFixed(2)),
    endingEquity: Number(cash.toFixed(2)),
    trades: trades.slice(-25).reverse(),
  };
}

// ============================================================================
// 13 NSE DAY TRADER SPECIALIST SKILL RUNNER (Live Data Deterministic Runner)
// ============================================================================

export async function runNseDayTraderSkill(
  skillId: string,
  tickerInput = 'RELIANCE'
): Promise<{
  skillId: string;
  skillName: string;
  exitCode: number;
  summary: string;
  outputJson: Record<string, unknown>;
}> {
  const skill = NSE_DAY_TRADER_SKILLS.find((s) => s.id === skillId);
  if (!skill) {
    throw new Error(`Unknown NSE skill: ${skillId}`);
  }

  const cleanCode = tickerInput.trim().toUpperCase().replace(/\.(NS|BO)$/, '') || 'RELIANCE';
  const yahooSym = cleanCode.startsWith('^') ? cleanCode : `${cleanCode}.NS`;

  if (skill.command === null) {
    return {
      skillId,
      skillName: skill.name,
      exitCode: 0,
      summary: 'Workflow order: Market -> Scanner -> Flows -> Analyst -> Entry -> Budget -> Risk (PASS) -> Broker Ticket.',
      outputJson: {
        router: 'nse-trader',
        sequence: ['market', 'scanner', 'flows', 'analyst', 'entry', 'exit', 'budget', 'risk', 'ticket'],
      },
    };
  }

  if (skill.command === 'market') {
    const syms = NSE_UNIVERSE.slice(0, 12).map((u) => u.symbol);
    const { candlesBySymbol } = await fetchScannerCandles(['^NSEI', '^INDIAVIX', ...syms], '1d', '3mo');
    const niftyBars = candlesBySymbol['^NSEI'] ?? [];
    const lastNifty = niftyBars[niftyBars.length - 1];
    const prevNifty = niftyBars[niftyBars.length - 2];
    const niftyChg =
      lastNifty && prevNifty && prevNifty.close > 0
        ? Number((((lastNifty.close - prevNifty.close) / prevNifty.close) * 100).toFixed(2))
        : 0;
    const rows = NSE_UNIVERSE.slice(0, 12).map((u) => analyzeScanner5Daily(u, candlesBySymbol[u.symbol] ?? []));
    const sectors = computeSectorStrength(rows);
    const advancers = rows.filter((r) => r.changePct > 0).length;
    return {
      skillId,
      skillName: skill.name,
      exitCode: 0,
      summary: `NIFTY ${lastNifty?.close?.toFixed(2) ?? 'N/A'} (${niftyChg >= 0 ? '+' : ''}${niftyChg}%) · Breadth ${advancers}/${rows.length} Advancing`,
      outputJson: {
        niftySpot: lastNifty?.close ?? null,
        niftyChangePct: niftyChg,
        vix: candlesBySymbol['^INDIAVIX']?.slice(-1)[0]?.close ?? null,
        advancers,
        decliners: rows.length - advancers,
        topSectors: sectors.slice(0, 4).map((s) => ({ sector: s.sector, avgChgPct: s.averageChangePct })),
      },
    };
  }

  if (skill.command === 'scanner' || skill.command === 'alerts') {
    const universe = NSE_UNIVERSE.slice(0, 15);
    const syms = universe.map((u) => u.symbol);
    const [{ candlesBySymbol: dMap }, { candlesBySymbol: mMap }] = await Promise.all([
      fetchScannerCandles(syms, '1d', '3mo'),
      fetchScannerCandles(syms, '5m', '5d'),
    ]);
    const daily = universe.map((u) => analyzeScanner5Daily(u, dMap[u.symbol] ?? []));
    const orb = universe.map((u) => analyzeScanner5IntradayORB(u, mMap[u.symbol] ?? [], 1.5));
    if (skill.command === 'alerts') {
      const alerts = buildScanner5Alerts(daily, orb, 1.5);
      return {
        skillId,
        skillName: skill.name,
        exitCode: 0,
        summary: `Generated ${alerts.length} live NSE trigger alert(s).`,
        outputJson: { alertCount: alerts.length, alerts: alerts.slice(0, 10) },
      };
    }
    const setups = daily.filter((r) => r.setups.length > 0);
    return {
      skillId,
      skillName: skill.name,
      exitCode: 0,
      summary: `Scanned ${universe.length} NSE leaders: ${setups.length} active technical setup(s).`,
      outputJson: {
        matched: setups.map((s) => ({
          symbol: s.shortCode,
          close: s.close,
          dayPct: s.changePct,
          setups: s.setups,
          rsi14: s.rsi14,
          volRatio: s.volumeRatio,
        })),
      },
    };
  }

  if (skill.command === 'flows') {
    const resp = await fetch('/api/option-chain?symbol=NIFTY');
    const oc = (await resp.json()) as Record<string, unknown>;
    return {
      skillId,
      skillName: skill.name,
      exitCode: resp.ok ? 0 : 1,
      summary: `NIFTY Option Chain PCR ${oc.pcr ?? 'N/A'} · Max Pain ${oc.maxPain ?? 'N/A'} · Source ${oc.source ?? 'LIVE'}`,
      outputJson: {
        spot: oc.spotPrice ?? oc.spot ?? null,
        pcr: oc.pcr ?? null,
        maxPain: oc.maxPain ?? null,
        highestCallOIStrike: oc.maxCallOiStrike ?? oc.highestCallOIStrike ?? null,
        highestPutOIStrike: oc.maxPutOiStrike ?? oc.highestPutOIStrike ?? null,
        expiry: oc.activeExpiry ?? oc.expiry ?? null,
      },
    };
  }

  // Single-symbol live 5m/1d inspection skills (entry, exit, analyst, news, budget, risk, ticket, timemachine)
  const [{ candlesBySymbol: dMap }, { candlesBySymbol: mMap }] = await Promise.all([
    fetchScannerCandles([yahooSym], '1d', '6mo'),
    fetchScannerCandles([yahooSym], '5m', '1mo'),
  ]);
  const dBars = dMap[yahooSym] ?? [];
  const mBars = mMap[yahooSym] ?? [];
  const item = NSE_UNIVERSE.find((u) => u.symbol === yahooSym) ?? {
    symbol: yahooSym,
    shortCode: cleanCode,
    name: cleanCode,
    sector: 'NSE Equity',
    exchange: 'NSE' as const,
  };
  const dailyStats = analyzeScanner5Daily(item, dBars);
  const orbStats = analyzeScanner5IntradayORB(item, mBars, 1.5);
  const entry = dailyStats.close || mBars[mBars.length - 1]?.close || 0;
  const stop = dailyStats.atr14 ? Number((entry - dailyStats.atr14 * 1.5).toFixed(2)) : Number((entry * 0.97).toFixed(2));
  const target = dailyStats.atr14 ? Number((entry + dailyStats.atr14 * 3.0).toFixed(2)) : Number((entry * 1.06).toFixed(2));
  const sizing = sizeScanner5PaperPosition(100000, entry, stop, 0.5, 20);
  const risk = auditTradeRisk({
    capital: 100000,
    cashAvailable: 100000,
    cashBufferPct: 20,
    maxPositionPct: 20,
    maxLossPerTrade: 500,
    maxDailyLoss: 2000,
    dailyLossUsed: 0,
    tradesToday: 0,
    maxTradesPerDay: 5,
    minRewardRisk: 2.0,
    requireStop: true,
    allowShort: true,
    symbol: yahooSym,
    side: 'BUY',
    entryPrice: entry,
    stopLoss: stop,
    targetPrice: target,
    quantity: Math.max(1, sizing.quantity),
  });

  if (skill.command === 'timemachine') {
    const report = runCsifHistoricalBacktest(mBars, cleanCode, 'NSE', { initialCapital: 100000, riskPct: 0.5 });
    return {
      skillId,
      skillName: skill.name,
      exitCode: 0,
      summary: `CSIF Time Machine (${mBars.length} 5m bars): ${report.tradeCount} trades · Win ${report.winRatePct}% · Net ₹${report.netPnl}`,
      outputJson: report as unknown as Record<string, unknown>,
    };
  }

  return {
    skillId,
    skillName: skill.name,
    exitCode: 0,
    summary: `${cleanCode} @ ₹${entry} · SL ₹${stop} · TGT ₹${target} · Qty ${sizing.quantity} · Risk ${risk.verdict}`,
    outputJson: {
      symbol: cleanCode,
      close: entry,
      dayChangePct: dailyStats.changePct,
      rsi14: dailyStats.rsi14,
      atr14: dailyStats.atr14,
      ma20: dailyStats.ma20,
      setups: dailyStats.setups,
      orbDirection: orbStats.orbDirection,
      orbVolumeMultiple: orbStats.volumeMultiple,
      sizing,
      riskVerdict: risk.verdict,
      riskReasons: risk.reasons,
      ticketPreview: {
        symbol: cleanCode,
        exchange: 'NSE',
        side: 'BUY',
        qty: sizing.quantity,
        entry,
        stop,
        target,
      },
    },
  };
}
