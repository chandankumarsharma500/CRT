import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  RefreshCw,
  Search,
  Download,
  ExternalLink,
  ShieldCheck,
  AlertTriangle,
  Activity,
  BarChart3,
  Bell,
  Briefcase,
  Layers,
  Play,
  Pause,
  Plus,
  Trash2,
  Upload,
  CheckCircle2,
  XCircle,
  Zap,
  Link2,
  Bot,
  AlertOctagon,
  Terminal,
  Cpu,
  Users,
  Clock,
} from 'lucide-react';
import {
  NSE_UNIVERSE,
  BSE_UNIVERSE,
  US_UNIVERSE,
  UniverseItem,
  Scanner5DailyResult,
  Scanner5IntradayORBResult,
  SectorStrengthRow,
  DerivativesRow,
  RiskAuditInput,
  Scanner5BacktestReport,
  fetchScannerCandles,
  analyzeScanner5Daily,
  analyzeScanner5IntradayORB,
  computeSectorStrength,
  parseDerivativesCsv,
  auditTradeRisk,
  sizeScanner5PaperPosition,
  buildScanner5Alerts,
  runScanner5BreakoutBacktest,
  toTradingViewUrl,
} from '../services/scanner5Service';
import { dhanService } from '../services/dhanService';
import {
  CsifMultiAgentReport,
  CsifBacktestReport,
  getCsif20AgentRoster,
  runCsifMultiAgentScan,
  runCsifHistoricalBacktest,
  runNseDayTraderSkill,
  NSE_DAY_TRADER_SKILLS,
} from '../services/csifEngineService';
import { ScannerBar } from '../services/scanner5Service';
import { marketHoursService, MarketHoursStatus } from '../services/marketHoursService';

type Algos5Tab =
  | 'daily'
  | 'intraday'
  | 'csif-pilot'
  | 'agent-center'
  | 'sectors-fno'
  | 'risk'
  | 'paper-backtest'
  | 'dhan-connect';
type MarketBucket = 'NSE' | 'BSE' | 'US';

interface AlgoStrategyToggle {
  id: 'breakout_20d' | 'bull_flag' | 'reclaim_ma20' | 'oversold_bounce' | 'oversold';
  name: string;
  code: string;
  rule: string;
  active: boolean;
}

interface Algo5Position {
  id: string;
  symbol: string;
  shortCode: string;
  exchange: UniverseItem['exchange'];
  strategyCode: string;
  side: 'BUY' | 'SELL';
  entry: number;
  stop: number;
  target: number;
  quantity: number;
  notional: number;
  estimatedMaxLoss: number;
  status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'SQUARED_OFF';
  exitPrice?: number;
  realizedPnl?: number;
  recordedAt: string;
  tradeDate?: string;
  closedAt?: string;
}

function getTodayIstKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

interface Algo5Log {
  id: string;
  time: string;
  level: 'INFO' | 'SIGNAL' | 'EXECUTION' | 'RISK' | 'EXIT';
  message: string;
}

const SETUP_LABELS: Record<string, string> = {
  breakout_20d: '20D Breakout Algo',
  bull_flag: 'Bull Flag Algo',
  reclaim_ma20: 'MA20 Reclaim Algo',
  oversold: 'RSI < 30 Mean-Rev',
  oversold_bounce: 'Oversold Bounce Algo',
};

const INITIAL_ALGO_BOTS: AlgoStrategyToggle[] = [
  {
    id: 'breakout_20d',
    name: '20D Breakout Momentum',
    code: 'ALGO-20D-BO',
    rule: 'Close > prior 20D high + MA20 trend filter',
    active: true,
  },
  {
    id: 'bull_flag',
    name: 'Bull Flag Continuation',
    code: 'ALGO-FLAG',
    rule: 'Tight 5D consolidation above rising MA20',
    active: true,
  },
  {
    id: 'reclaim_ma20',
    name: 'MA20 Reclaim Trend',
    code: 'ALGO-MA20',
    rule: 'Fresh cross above 20-day moving average',
    active: true,
  },
  {
    id: 'oversold_bounce',
    name: 'RSI Oversold Bounce',
    code: 'ALGO-BOUNCE',
    rule: 'RSI14 recovery from <35 oversold zone',
    active: true,
  },
  {
    id: 'oversold',
    name: 'RSI < 30 Mean Reversion',
    code: 'ALGO-RSI30',
    rule: 'Extreme RSI14 < 30 exhaustion watch',
    active: true,
  },
];

const ALGO_POSITIONS_KEY = 'algos5_positions_v1';
const ALGO_LOGS_KEY = 'algos5_logs_v1';
const ALGO_RUNNING_KEY = 'algos5_running_v1';
const ALGO_PERM_AUTO_KEY = 'algos5_perm_auto_v1';
const ALGO_AUTO_EXEC_KEY = 'algos5_auto_exec_v1';
const ALGO_CYCLE_SEC_KEY = 'algos5_cycle_sec_v1';
const ALGO_BOTS_KEY = 'algos5_bots_v2';
const ALGO_CAPITAL_KEY = 'algos5_capital_v1';
const ALGO_MARKET_KEY = 'algos5_market_v1';

interface DaemonStatus {
  enabled: boolean;
  autoExecute: boolean;
  permanentAuto?: boolean;
  lastPausedDate?: string | null;
  marketOpen?: boolean;
  marketStatus?: string;
  cycleSeconds: number;
  cycleCount: number;
  lastRunAt: string | null;
  lastSignalsCount: number;
  capital: number;
  positions?: Array<{
    id: string;
    symbol: string;
    shortCode: string;
    strategyCode: string;
    side: 'BUY';
    entry: number;
    stop: number;
    target: number;
    quantity: number;
    status: string;
    exitPrice?: number;
    realizedPnl?: number;
    recordedAt: string;
  }>;
  logs?: Algo5Log[];
}

export const Scanner5Mode: React.FC<{ darkMode: boolean }> = ({ darkMode }) => {
  const [activeTab, setActiveTab] = useState<Algos5Tab>('daily');

  // --- Master Algo Engine Controls (Always Auto-Started on Every Load) ---
  const [permanentAuto, setPermanentAuto] = useState<boolean>(true);
  const [algoRunning, setAlgoRunning] = useState<boolean>(true);
  const [autoExecutePaper, setAutoExecutePaper] = useState<boolean>(true);
  const sessionPausedRef = useRef<boolean>(false);
  const [cycleSeconds, setCycleSeconds] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(ALGO_CYCLE_SEC_KEY));
      return Number.isFinite(saved) && saved >= 60 ? saved : 180;
    } catch {
      return 180;
    }
  });
  const [algoBots, setAlgoBots] = useState<AlgoStrategyToggle[]>(() => {
    try {
      const saved = localStorage.getItem(ALGO_BOTS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Array<{ id: string; active: boolean }>;
        if (Array.isArray(parsed)) {
          const map = new Map(parsed.map((b) => [b.id, b.active]));
          return INITIAL_ALGO_BOTS.map((bot) => ({
            ...bot,
            active: map.has(bot.id) ? Boolean(map.get(bot.id)) : bot.active,
          }));
        }
      }
    } catch {
      // Ignore corrupt cache
    }
    return INITIAL_ALGO_BOTS;
  });
  const [algoCapital, setAlgoCapital] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem(ALGO_CAPITAL_KEY));
      return Number.isFinite(saved) && saved >= 1000 ? saved : 100000;
    } catch {
      return 100000;
    }
  });
  const [daemonStatus, setDaemonStatus] = useState<DaemonStatus | null>(null);
  const [marketHours, setMarketHours] = useState<MarketHoursStatus>(() => marketHoursService.getStatus());
  const [algoLogs, setAlgoLogs] = useState<Algo5Log[]>(() => {
    try {
      const saved = localStorage.getItem(ALGO_LOGS_KEY);
      return saved ? (JSON.parse(saved) as Algo5Log[]) : [];
    } catch {
      return [];
    }
  });
  const [algoPositions, setAlgoPositions] = useState<Algo5Position[]>(() => {
    try {
      const saved = localStorage.getItem(ALGO_POSITIONS_KEY);
      return saved ? (JSON.parse(saved) as Algo5Position[]) : [];
    } catch {
      return [];
    }
  });

  // --- Tab 1: Daily Algo Signals (NSE .NS / BSE .BO / US) ---
  const [market, setMarket] = useState<MarketBucket>(() => {
    try {
      const saved = localStorage.getItem(ALGO_MARKET_KEY);
      if (saved === 'NSE' || saved === 'BSE' || saved === 'US') return saved;
    } catch {
      // Ignore storage error
    }
    return 'NSE';
  });
  const [customTickers, setCustomTickers] = useState('');
  const [searchText, setSearchText] = useState('');
  const [setupFilter, setSetupFilter] = useState<string>('ALL');
  const [conservativeOnly, setConservativeOnly] = useState(false);
  const [dailyRows, setDailyRows] = useState<Scanner5DailyResult[]>([]);
  const [dailyLoading, setDailyLoading] = useState(false);
  const [dailyError, setDailyError] = useState<string | null>(null);
  const [lastDailyScan, setLastDailyScan] = useState<string>('');

  // --- Tab 2: 15m ORB + Volume Algo ---
  const [orbMarket, setOrbMarket] = useState<MarketBucket>('NSE');
  const [volThreshold, setVolThreshold] = useState<number>(1.5);
  const [orbRows, setOrbRows] = useState<Scanner5IntradayORBResult[]>([]);
  const [orbLoading, setOrbLoading] = useState(false);
  const [orbError, setOrbError] = useState<string | null>(null);

  // --- Tab 3: Sectors & F&O Bhavcopy CSV ---
  const [fnoCsvText, setFnoCsvText] = useState('');
  const [fnoRows, setFnoRows] = useState<DerivativesRow[]>([]);
  const [fnoErrors, setFnoErrors] = useState<string[]>([]);

  // --- Tab 4: Risk Guard & Sizing ---
  const [riskInput, setRiskInput] = useState<RiskAuditInput>({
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
    symbol: 'RELIANCE.NS',
    side: 'BUY',
    entryPrice: 1396,
    stopLoss: 1368,
    targetPrice: 1456,
    quantity: 14,
  });

  // --- Tab 5: Manual Paper Sizing & Backtest ---
  const [paperCapital, setPaperCapital] = useState<number>(100000);
  const [paperEntry, setPaperEntry] = useState<number>(1396);
  const [paperStop, setPaperStop] = useState<number>(1368);
  const [paperSymbol, setPaperSymbol] = useState<string>('RELIANCE.NS');

  const [btSymbol, setBtSymbol] = useState<string>('RELIANCE.NS');
  const [btRange, setBtRange] = useState<'1y' | '2y' | '3y' | '5y'>('2y');
  const [btFeeBps, setBtFeeBps] = useState<number>(10);
  const [btSlipBps, setBtSlipBps] = useState<number>(5);
  const [btReport, setBtReport] = useState<Scanner5BacktestReport | null>(null);
  const [btLoading, setBtLoading] = useState(false);
  const [btError, setBtError] = useState<string | null>(null);

  // --- Tab 6: DhanHQ Connect & Manual Ticket ---
  const [dhanClientId, setDhanClientId] = useState(() => dhanService.getConfig()?.clientId || '');
  const [dhanAccessToken, setDhanAccessToken] = useState(() => dhanService.getConfig()?.accessToken || '');
  const [dhanProfile, setDhanProfile] = useState<Record<string, unknown> | null>(null);
  const [dhanStatusMsg, setDhanStatusMsg] = useState<string>('');
  const [dhanLoading, setDhanLoading] = useState(false);
  const [ticketSymbol, setTicketSymbol] = useState<string>('RELIANCE');
  const [ticketSide, setTicketSide] = useState<'BUY' | 'SELL'>('BUY');
  const [ticketPrice, setTicketPrice] = useState<number>(1396);
  const [ticketStop, setTicketStop] = useState<number>(1368);
  const [ticketQty, setTicketQty] = useState<number>(10);

  // --- Tab 7: CSIF Quant Pilot (7-Agent CRT+SMC+ICT+SD Engine) ---
  const [csifSymbol, setCsifSymbol] = useState<string>('RELIANCE');
  const [csifExchange, setCsifExchange] = useState<'NSE' | 'BSE'>('NSE');
  const [csifModes, setCsifModes] = useState<'both' | 'intraday' | 'swing'>('both');
  const [csifCsvBars, setCsifCsvBars] = useState<ScannerBar[] | null>(null);
  const [csifCsvLabel, setCsifCsvLabel] = useState<string>('');
  const [csifReport, setCsifReport] = useState<CsifMultiAgentReport | null>(null);
  const [csifBtReport, setCsifBtReport] = useState<CsifBacktestReport | null>(null);
  const [csifLoading, setCsifLoading] = useState<boolean>(false);
  const [csifError, setCsifError] = useState<string | null>(null);

  // --- Tab 8: 20-Agent Command Center (7 CSIF + 13 NSE Skills) ---
  const agentRoster = useMemo(() => getCsif20AgentRoster(), []);
  const [selectedSkillId, setSelectedSkillId] = useState<string>('nse-trader-market');
  const [skillTickerArg, setSkillTickerArg] = useState<string>('RELIANCE');
  const [skillRunning, setSkillRunning] = useState<boolean>(false);
  const [skillError, setSkillError] = useState<string | null>(null);
  const [skillResult, setSkillResult] = useState<{
    skillId: string;
    skillName: string;
    exitCode: number;
    summary: string;
    outputJson: Record<string, unknown>;
  } | null>(null);

  const positionsRef = useRef<Algo5Position[]>(algoPositions);
  positionsRef.current = algoPositions;

  useEffect(() => {
    try {
      localStorage.setItem(ALGO_POSITIONS_KEY, JSON.stringify(algoPositions));
    } catch {
      // Ignore quota errors
    }
  }, [algoPositions]);

  useEffect(() => {
    try {
      localStorage.setItem(ALGO_LOGS_KEY, JSON.stringify(algoLogs.slice(0, 80)));
    } catch {
      // Ignore quota errors
    }
  }, [algoLogs]);

  useEffect(() => {
    try {
      localStorage.setItem(ALGO_PERM_AUTO_KEY, String(permanentAuto));
      localStorage.setItem(ALGO_RUNNING_KEY, String(algoRunning));
      localStorage.setItem(ALGO_AUTO_EXEC_KEY, String(autoExecutePaper));
      localStorage.setItem(ALGO_CYCLE_SEC_KEY, String(cycleSeconds));
      localStorage.setItem(ALGO_CAPITAL_KEY, String(algoCapital));
      localStorage.setItem(ALGO_MARKET_KEY, market);
      localStorage.setItem(
        ALGO_BOTS_KEY,
        JSON.stringify(algoBots.map((b) => ({ id: b.id, active: b.active })))
      );
    } catch {
      // Ignore quota errors
    }
  }, [permanentAuto, algoRunning, autoExecutePaper, cycleSeconds, algoCapital, market, algoBots]);

  useEffect(() => {
    return marketHoursService.subscribe((status) => {
      setMarketHours(status);
    });
  }, []);

  useEffect(() => {
    if (!marketHours.isOpen || marketHours.status === 'AUTO_SQUARE_OFF') {
      setAlgoPositions((prev) => {
        if (!prev.some((p) => p.status === 'OPEN')) return prev;
        return prev.map((p) =>
          p.status === 'OPEN'
            ? {
                ...p,
                status: 'SQUARED_OFF',
                exitPrice: p.entry,
                realizedPnl: 0,
                closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
              }
            : p
        );
      });
    }
  }, [marketHours.isOpen, marketHours.status]);

  const syncDaemonConfig = useCallback(
    async (patch: {
      enabled?: boolean;
      autoExecute?: boolean;
      permanentAuto?: boolean;
      cycleSeconds?: number;
      capital?: number;
      squareOffAll?: boolean;
      runNow?: boolean;
    }) => {
      try {
        const resp = await fetch('/api/algos5/daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (resp.ok) {
          const data = (await resp.json()) as DaemonStatus;
          setDaemonStatus(data);
        }
      } catch {
        // Ignore transient network errors when server restarts
      }
    },
    []
  );

  useEffect(() => {
    let active = true;
    const fetchDaemon = async () => {
      try {
        const resp = await fetch('/api/algos5/daemon');
        if (!resp.ok) return;
        const data = (await resp.json()) as DaemonStatus;
        if (!active) return;
        const shouldAutoHeal =
          (algoRunning || (permanentAuto && !sessionPausedRef.current)) && !data.enabled;
        if (shouldAutoHeal) {
          if (!algoRunning && permanentAuto && !sessionPausedRef.current) {
            setAlgoRunning(true);
            setAutoExecutePaper(true);
          }
          syncDaemonConfig({
            enabled: true,
            autoExecute: autoExecutePaper,
            permanentAuto,
            cycleSeconds,
            runNow: true,
          });
        } else {
          setDaemonStatus(data);
        }
      } catch {
        // Ignore transient fetch errors
      }
    };
    fetchDaemon();
    const poll = window.setInterval(fetchDaemon, 30000);
    return () => {
      active = false;
      window.clearInterval(poll);
    };
  }, [algoRunning, permanentAuto, autoExecutePaper, cycleSeconds, syncDaemonConfig]);

  const appendLog = useCallback((level: Algo5Log['level'], message: string) => {
    const entry: Algo5Log = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: new Date().toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      }),
      level,
      message,
    };
    setAlgoLogs((prev) => [entry, ...prev].slice(0, 80));
  }, []);

  const buildUniverse = useCallback(
    (bucket: MarketBucket, extraRaw = ''): UniverseItem[] => {
      const base =
        bucket === 'NSE' ? NSE_UNIVERSE : bucket === 'BSE' ? BSE_UNIVERSE : US_UNIVERSE;
      const INDEX_ALIASES: Record<string, { symbol: string; shortCode: string; name: string; exchange: UniverseItem['exchange'] }> = {
        NIFTY: { symbol: '^NSEI', shortCode: 'NIFTY 50', name: 'NIFTY 50 Index', exchange: 'INDEX' },
        NIFTY50: { symbol: '^NSEI', shortCode: 'NIFTY 50', name: 'NIFTY 50 Index', exchange: 'INDEX' },
        BANKNIFTY: { symbol: '^NSEBANK', shortCode: 'BANK NIFTY', name: 'NIFTY BANK Index', exchange: 'INDEX' },
        NIFTYBANK: { symbol: '^NSEBANK', shortCode: 'BANK NIFTY', name: 'NIFTY BANK Index', exchange: 'INDEX' },
        SENSEX: { symbol: '^BSESN', shortCode: 'SENSEX', name: 'BSE SENSEX Index', exchange: 'INDEX' },
        FINNIFTY: { symbol: 'NIFTY_FIN_SERVICE.NS', shortCode: 'FIN NIFTY', name: 'NIFTY FINANCIAL Index', exchange: 'INDEX' },
        MIDCAP: { symbol: 'NIFTY_MIDCAP_100.NS', shortCode: 'MIDCAP 100', name: 'NIFTY MIDCAP 100', exchange: 'INDEX' },
      };
      const VALID_TICKER = /^[A-Z0-9^._=&-]{1,24}$/;

      const extras = extraRaw
        .split(/[\n,]+/)
        .map((s) => s.trim().toUpperCase())
        .filter(Boolean)
        .slice(0, 15)
        .map<UniverseItem | null>((raw) => {
          const compact = raw.replace(/\s+/g, '');
          const alias = INDEX_ALIASES[compact];
          if (alias) {
            return {
              symbol: alias.symbol,
              shortCode: alias.shortCode,
              name: alias.name,
              sector: 'Index',
              exchange: alias.exchange,
            };
          }
          if (!VALID_TICKER.test(compact)) return null;
          const hasSuffix = compact.includes('.') || compact.startsWith('^') || compact.includes('=');
          const sym =
            hasSuffix
              ? compact
              : bucket === 'NSE'
              ? `${compact}.NS`
              : bucket === 'BSE'
              ? `${compact}.BO`
              : compact;
          if (!VALID_TICKER.test(sym)) return null;
          return {
            symbol: sym,
            shortCode: compact.replace(/\.(NS|BO)$/, ''),
            name: `${compact.replace(/\.(NS|BO)$/, '')} (Custom)`,
            sector: 'Custom',
            exchange: bucket,
          };
        })
        .filter((item): item is UniverseItem => item !== null);
      const seen = new Set(base.map((b) => b.symbol));
      return [...base, ...extras.filter((e) => !seen.has(e.symbol))];
    },
    []
  );

  // Derived open exposure & realized daily PnL for Risk Guard (scoped to today IST)
  const { openExposure, realizedLossToday, tradesTodayCount, liveMtmTotal } = useMemo(() => {
    const todayKey = getTodayIstKey();
    const priceBySymbol = new Map<string, number>();
    for (const r of dailyRows) {
      if (r.close > 0) priceBySymbol.set(r.symbol, r.close);
    }
    for (const r of orbRows) {
      if (r.lastClose && r.lastClose > 0) priceBySymbol.set(r.symbol, r.lastClose);
    }
    let exposure = 0;
    let realizedLoss = 0;
    let tradesToday = 0;
    let mtm = 0;
    for (const p of algoPositions) {
      if (p.tradeDate === todayKey) tradesToday += 1;
      if (p.status === 'OPEN') {
        exposure += Number(p.notional) || 0;
        const ltp = priceBySymbol.get(p.symbol) ?? p.entry;
        const dir = p.side === 'BUY' ? 1 : -1;
        mtm += (ltp - p.entry) * p.quantity * dir;
      } else if (typeof p.realizedPnl === 'number') {
        mtm += p.realizedPnl;
        if (p.tradeDate === todayKey && p.realizedPnl < 0) {
          realizedLoss += Math.abs(p.realizedPnl);
        }
      }
    }
    return {
      openExposure: Number(exposure.toFixed(2)),
      realizedLossToday: Number(realizedLoss.toFixed(2)),
      tradesTodayCount: tradesToday,
      liveMtmTotal: Number(mtm.toFixed(2)),
    };
  }, [algoPositions, dailyRows, orbRows]);

  // Compute suggested Entry / SL / Target / Qty for any Daily signal row
  const computeDailyTradePlan = useCallback(
    (row: Scanner5DailyResult) => {
      const todayKey = getTodayIstKey();
      const liveOpenExposure = positionsRef.current
        .filter((p) => p.status === 'OPEN')
        .reduce((s, p) => s + (Number(p.notional) || 0), 0);
      const liveTradesToday = positionsRef.current.filter((p) => p.tradeDate === todayKey).length;
      const entry = row.close;
      const stop = row.atr14
        ? Number((entry - row.atr14 * 1.5).toFixed(2))
        : Number((entry * 0.97).toFixed(2));
      const riskPerShare = Math.max(0.05, Number((entry - stop).toFixed(2)));
      const target = Number((entry + riskPerShare * 2.0).toFixed(2));
      const sizing = sizeScanner5PaperPosition(algoCapital, entry, stop, 0.5, 20);
      const qty = Math.max(0, sizing.quantity);
      const audit = auditTradeRisk({
        capital: algoCapital,
        cashAvailable: Math.max(0, algoCapital - Math.max(openExposure, liveOpenExposure)),
        cashBufferPct: 20,
        maxPositionPct: 20,
        maxLossPerTrade: Number((algoCapital * 0.005).toFixed(2)),
        maxDailyLoss: Number((algoCapital * 0.02).toFixed(2)),
        dailyLossUsed: realizedLossToday,
        tradesToday: Math.max(tradesTodayCount, liveTradesToday),
        maxTradesPerDay: 20,
        minRewardRisk: 2.0,
        requireStop: true,
        allowShort: true,
        symbol: row.symbol,
        side: 'BUY',
        entryPrice: entry,
        stopLoss: stop,
        targetPrice: target,
        quantity: qty,
      });
      return { entry, stop, target, sizing, qty, audit };
    },
    [algoCapital, openExposure, realizedLossToday, tradesTodayCount]
  );

  // Auto-evaluate open Algo positions against live prices (SL / Target Hit)
  const evaluateOpenTargetsAndStops = useCallback(
    (dailyList: Scanner5DailyResult[], orbList: Scanner5IntradayORBResult[]) => {
      const priceBySymbol = new Map<string, number>();
      for (const r of dailyList) {
        if (r.close > 0) priceBySymbol.set(r.symbol, r.close);
      }
      for (const r of orbList) {
        if (r.lastClose && r.lastClose > 0) priceBySymbol.set(r.symbol, r.lastClose);
      }

      const closedEvents: string[] = [];
      setAlgoPositions((prev) =>
        prev.map((pos) => {
          if (pos.status !== 'OPEN') return pos;
          const ltp = priceBySymbol.get(pos.symbol);
          if (!ltp || ltp <= 0) return pos;
          const isBuy = pos.side === 'BUY';
          const hitTarget = isBuy ? ltp >= pos.target : ltp <= pos.target;
          const hitStop = isBuy ? ltp <= pos.stop : ltp >= pos.stop;
          if (!hitTarget && !hitStop) return pos;
          const status: Algo5Position['status'] = hitTarget ? 'TARGET_HIT' : 'SL_HIT';
          const dir = isBuy ? 1 : -1;
          const pnl = Number(((ltp - pos.entry) * pos.quantity * dir).toFixed(2));
          closedEvents.push(`${pos.shortCode} ${status} @ ${ltp} (PnL ${pnl >= 0 ? '+' : ''}₹${pnl})`);
          return {
            ...pos,
            status,
            exitPrice: ltp,
            realizedPnl: pnl,
            closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
          };
        })
      );
      closedEvents.forEach((msg) => appendLog('EXIT', msg));
    },
    [appendLog]
  );

  const executeDailyAlgoSignal = useCallback(
    (row: Scanner5DailyResult, sourceLabel = 'MANUAL') => {
      const mh = marketHoursService.getStatus();
      if (!mh.canExecuteLiveOrders) {
        appendLog(
          'RISK',
          `⛔ ${row.shortCode} blocked (${sourceLabel}): Market band hai (${mh.statusText}) — sirf NSE hours (09:15–15:15 IST) me paper trading hogi.`
        );
        return false;
      }
      const alreadyOpen = positionsRef.current.some(
        (p) => p.symbol === row.symbol && p.status === 'OPEN'
      );
      if (alreadyOpen) {
        appendLog('INFO', `${row.shortCode} skipped (${sourceLabel}): position already OPEN.`);
        return false;
      }

      const plan = computeDailyTradePlan(row);
      if (!plan.sizing.valid || plan.qty <= 0 || plan.audit.verdict !== 'PASS') {
        const reason =
          plan.sizing.error || plan.audit.reasons[0] || 'Risk Guard rejected position.';
        appendLog('RISK', `${row.shortCode} BLOCKED (${sourceLabel}): ${reason}`);
        return false;
      }

      const activeBot = algoBots.find((b) => b.active && row.setups.includes(b.id));
      const strategyCode = activeBot?.code || (row.setups[0] ? row.setups[0].toUpperCase() : 'ALGO-5.0');

      const pos: Algo5Position = {
        id: `${Date.now()}-${row.shortCode}`,
        symbol: row.symbol,
        shortCode: row.shortCode,
        exchange: row.exchange,
        strategyCode,
        side: 'BUY',
        entry: plan.entry,
        stop: plan.stop,
        target: plan.target,
        quantity: plan.qty,
        notional: Number((plan.qty * plan.entry).toFixed(2)),
        estimatedMaxLoss: plan.sizing.estimatedMaxLoss,
        status: 'OPEN',
        recordedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
        tradeDate: getTodayIstKey(),
      };
      positionsRef.current = [pos, ...positionsRef.current];
      setAlgoPositions((prev) => [pos, ...prev]);
      appendLog(
        'EXECUTION',
        `${sourceLabel} EXECUTED ${pos.side} ${pos.quantity} ${pos.shortCode} @ ${pos.entry} | SL ${pos.stop} | TGT ${pos.target} [${strategyCode}]`
      );
      return true;
    },
    [algoBots, appendLog, computeDailyTradePlan]
  );

  const executeOrbAlgoSignal = useCallback(
    (row: Scanner5IntradayORBResult, sourceLabel = 'MANUAL') => {
      const mh = marketHoursService.getStatus();
      if (!mh.canExecuteLiveOrders) {
        appendLog(
          'RISK',
          `⛔ ${row.shortCode} ORB blocked (${sourceLabel}): Market band hai (${mh.statusText}) — sirf NSE hours (09:15–15:15 IST) me paper trading hogi.`
        );
        return false;
      }
      if (!row.lastClose || row.rangeHigh === null || row.rangeLow === null) {
        appendLog('RISK', `${row.shortCode} ORB skipped: insufficient price/range.`);
        return false;
      }
      if (row.orbDirection !== 'BULLISH_ORB' && row.orbDirection !== 'BEARISH_ORB') {
        appendLog('INFO', `${row.shortCode} awaiting ORB breakout direction.`);
        return false;
      }
      const alreadyOpen = positionsRef.current.some(
        (p) => p.symbol === row.symbol && p.status === 'OPEN'
      );
      if (alreadyOpen) {
        appendLog('INFO', `${row.shortCode} ORB skipped: position already OPEN.`);
        return false;
      }

      const side: 'BUY' | 'SELL' = row.orbDirection === 'BULLISH_ORB' ? 'BUY' : 'SELL';
      const entry = row.lastClose;
      const midRange = Number(((row.rangeHigh + row.rangeLow) / 2).toFixed(2));
      const stop =
        side === 'BUY'
          ? Math.min(midRange, Number((entry * 0.992).toFixed(2)))
          : Math.max(midRange, Number((entry * 1.008).toFixed(2)));
      const riskPerShare = Math.max(0.05, Number(Math.abs(entry - stop).toFixed(2)));
      const target =
        side === 'BUY'
          ? Number((entry + riskPerShare * 2.0).toFixed(2))
          : Number((entry - riskPerShare * 2.0).toFixed(2));

      const riskBudget = algoCapital * 0.005;
      const byRisk = Math.floor(riskBudget / riskPerShare);
      const byCap = Math.floor((algoCapital * 0.2) / entry);
      const qty = Math.max(0, Math.min(byRisk, byCap));

      const todayKey = getTodayIstKey();
      const liveOpenExposure = positionsRef.current
        .filter((p) => p.status === 'OPEN')
        .reduce((s, p) => s + (Number(p.notional) || 0), 0);
      const liveTradesToday = positionsRef.current.filter((p) => p.tradeDate === todayKey).length;

      const audit = auditTradeRisk({
        capital: algoCapital,
        cashAvailable: Math.max(0, algoCapital - Math.max(openExposure, liveOpenExposure)),
        cashBufferPct: 20,
        maxPositionPct: 20,
        maxLossPerTrade: Number((algoCapital * 0.005).toFixed(2)),
        maxDailyLoss: Number((algoCapital * 0.02).toFixed(2)),
        dailyLossUsed: realizedLossToday,
        tradesToday: Math.max(tradesTodayCount, liveTradesToday),
        maxTradesPerDay: 20,
        minRewardRisk: 2.0,
        requireStop: true,
        allowShort: true,
        symbol: row.symbol,
        side,
        entryPrice: entry,
        stopLoss: stop,
        targetPrice: target,
        quantity: qty,
      });

      if (qty <= 0 || audit.verdict !== 'PASS') {
        appendLog(
          'RISK',
          `${row.shortCode} ORB BLOCKED: ${audit.reasons[0] || 'Qty or Risk Guard failed.'}`
        );
        return false;
      }

      const pos: Algo5Position = {
        id: `${Date.now()}-${row.shortCode}-ORB`,
        symbol: row.symbol,
        shortCode: row.shortCode,
        exchange: row.symbol.endsWith('.BO') ? 'BSE' : row.symbol.endsWith('.NS') ? 'NSE' : 'US',
        strategyCode: 'ALGO-15M-ORB',
        side,
        entry,
        stop,
        target,
        quantity: qty,
        notional: Number((qty * entry).toFixed(2)),
        estimatedMaxLoss: Number((qty * riskPerShare).toFixed(2)),
        status: 'OPEN',
        recordedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
        tradeDate: todayKey,
      };
      positionsRef.current = [pos, ...positionsRef.current];
      setAlgoPositions((prev) => [pos, ...prev]);
      appendLog(
        'EXECUTION',
        `${sourceLabel} ORB EXECUTED ${side} ${qty} ${row.shortCode} @ ${entry} | SL ${stop} | TGT ${target}`
      );
      return true;
    },
    [algoCapital, appendLog, openExposure, realizedLossToday, tradesTodayCount]
  );

  // Run Daily Algo Cycle
  const runDailyScan = useCallback(async () => {
    setDailyLoading(true);
    setDailyError(null);
    try {
      const universe = buildUniverse(market, customTickers);
      const syms = universe.map((u) => u.symbol);
      const { candlesBySymbol, errors } = await fetchScannerCandles(syms, '1d', '6mo');
      const rows = universe
        .map((item) => analyzeScanner5Daily(item, candlesBySymbol[item.symbol] ?? []))
        .sort((a, b) => b.setups.length - a.setups.length || b.changePct - a.changePct);
      setDailyRows(rows);
      setLastDailyScan(
        new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        })
      );

      const mh = marketHoursService.getStatus();
      if (mh.canExecuteLiveOrders) {
        evaluateOpenTargetsAndStops(rows, orbRows);
      }

      const activeBotIds = new Set(algoBots.filter((b) => b.active).map((b) => b.id));
      const matched = rows.filter(
        (r) => r.conservativeWatch && r.setups.some((s) => activeBotIds.has(s as AlgoStrategyToggle['id']))
      );
      appendLog(
        'SIGNAL',
        `${market} Algo cycle finished: ${matched.length} active-bot signals found across ${rows.length} symbols.${mh.canExecuteLiveOrders ? '' : ' (Market closed — no paper trades placed)'}`
      );

      if (algoRunning && autoExecutePaper && mh.canExecuteLiveOrders && matched.length > 0) {
        let executedCount = 0;
        for (const candidate of matched.slice(0, 2)) {
          const ok = executeDailyAlgoSignal(candidate, 'AUTO-ALGO');
          if (ok) executedCount++;
        }
        if (executedCount > 0) {
          appendLog('INFO', `Auto-Algo booked ${executedCount} risk-verified position(s).`);
        }
      }

      if (rows.every((r) => r.status === 'insufficient_data') && errors.length > 0) {
        setDailyError(`Data unavailable for ${errors.length} symbols.`);
      }
    } catch (err) {
      setDailyError(err instanceof Error ? err.message : 'Failed to fetch Algos 5.0 daily candles.');
    } finally {
      setDailyLoading(false);
    }
  }, [
    market,
    customTickers,
    buildUniverse,
    evaluateOpenTargetsAndStops,
    orbRows,
    algoBots,
    appendLog,
    algoRunning,
    autoExecutePaper,
    executeDailyAlgoSignal,
  ]);

  // Auto-Start Daily Algo Cycle on mount or market switch
  useEffect(() => {
    runDailyScan();
  }, [market]); // eslint-disable-line react-hooks/exhaustive-deps

  // Run 15m ORB + Volume Algo
  const runIntradayScan = useCallback(async () => {
    setOrbLoading(true);
    setOrbError(null);
    try {
      const universe = buildUniverse(orbMarket).slice(0, 20);
      const syms = universe.map((u) => u.symbol);
      const { candlesBySymbol, errors } = await fetchScannerCandles(syms, '5m', '5d');
      const rows = universe
        .map((item) => analyzeScanner5IntradayORB(item, candlesBySymbol[item.symbol] ?? [], volThreshold))
        .sort((a, b) => {
          const score = (r: Scanner5IntradayORBResult) =>
            (r.paperWatch ? 4 : r.orbDirection === 'BULLISH_ORB' ? 3 : r.orbDirection === 'BEARISH_ORB' ? 2 : 0) +
            (r.volumeConfirmed ? 1 : 0);
          return score(b) - score(a);
        });
      setOrbRows(rows);
      const mh = marketHoursService.getStatus();
      if (mh.canExecuteLiveOrders) {
        evaluateOpenTargetsAndStops(dailyRows, rows);
      }

      const confirmed = rows.filter((r) => r.paperWatch);
      appendLog(
        'SIGNAL',
        `15m ORB Algo evaluated ${orbMarket}: ${confirmed.length} volume-confirmed breakouts.${mh.canExecuteLiveOrders ? '' : ' (Market closed — no paper trades placed)'}`
      );

      if (algoRunning && autoExecutePaper && mh.canExecuteLiveOrders && confirmed.length > 0) {
        for (const row of confirmed.slice(0, 2)) {
          executeOrbAlgoSignal(row, 'AUTO-ORB');
        }
      }

      if (rows.every((r) => r.orbDirection === 'INSUFFICIENT_DATA') && errors.length > 0) {
        setOrbError(`5m intraday feed unavailable for ${errors.length} symbols.`);
      }
    } catch (err) {
      setOrbError(err instanceof Error ? err.message : 'Failed to run 15m ORB Algo.');
    } finally {
      setOrbLoading(false);
    }
  }, [
    orbMarket,
    volThreshold,
    buildUniverse,
    evaluateOpenTargetsAndStops,
    dailyRows,
    appendLog,
    algoRunning,
    autoExecutePaper,
    executeOrbAlgoSignal,
  ]);

  // Auto-Start 15m ORB Algo on mount or orbMarket switch
  useEffect(() => {
    runIntradayScan();
  }, [orbMarket]); // eslint-disable-line react-hooks/exhaustive-deps

  // Run Daily Breakout Backtest
  const runBacktest = useCallback(async () => {
    setBtLoading(true);
    setBtError(null);
    try {
      const cleanSym = btSymbol.trim().toUpperCase();
      const { candlesBySymbol } = await fetchScannerCandles([cleanSym], '1d', btRange);
      const bars = candlesBySymbol[cleanSym] ?? [];
      if (bars.length < 30) {
        setBtError(`Insufficient daily candles (${bars.length}) for ${cleanSym}.`);
        setBtReport(null);
      } else {
        setBtReport(runScanner5BreakoutBacktest(bars, 100000, btFeeBps, btSlipBps));
      }
    } catch (err) {
      setBtError(err instanceof Error ? err.message : 'Backtest failed.');
    } finally {
      setBtLoading(false);
    }
  }, [btSymbol, btRange, btFeeBps, btSlipBps]);

  const activeBotSet = useMemo(
    () => new Set(algoBots.filter((b) => b.active).map((b) => b.id)),
    [algoBots]
  );

  const filteredDailyRows = useMemo(() => {
    return dailyRows.filter((row) => {
      if (conservativeOnly && !row.conservativeWatch) return false;
      if (setupFilter === 'ACTIVE_BOTS') {
        if (!row.setups.some((s) => activeBotSet.has(s as AlgoStrategyToggle['id']))) return false;
      } else if (setupFilter !== 'ALL' && !row.setups.includes(setupFilter)) {
        return false;
      }
      if (searchText.trim()) {
        const q = searchText.trim().toLowerCase();
        const match =
          row.shortCode.toLowerCase().includes(q) ||
          row.name.toLowerCase().includes(q) ||
          row.sector.toLowerCase().includes(q) ||
          row.setups.some((s) => s.toLowerCase().includes(q));
        if (!match) return false;
      }
      return true;
    });
  }, [dailyRows, conservativeOnly, setupFilter, searchText, activeBotSet]);

  const sectorStrength: SectorStrengthRow[] = useMemo(() => computeSectorStrength(dailyRows), [dailyRows]);
  const riskVerdict = useMemo(() => auditTradeRisk(riskInput), [riskInput]);
  const paperSizing = useMemo(
    () => sizeScanner5PaperPosition(paperCapital, paperEntry, paperStop, 0.5, 20),
    [paperCapital, paperEntry, paperStop]
  );
  const activeAlerts = useMemo(
    () => buildScanner5Alerts(dailyRows, orbRows, volThreshold),
    [dailyRows, orbRows, volThreshold]
  );

  const exportDailyCsv = () => {
    const header = ['Symbol', 'Exchange', 'Sector', 'AsOf', 'Close', 'DayPct', 'MA20', 'ExtPct', 'RSI14', 'VolRatio', 'AlgoSetups', 'ConservativeWatch'];
    const lines = [
      header.join(','),
      ...filteredDailyRows.map((r) =>
        [
          r.symbol,
          r.exchange,
          r.sector,
          r.asOf,
          r.close,
          r.changePct,
          r.ma20 ?? '',
          r.extensionFromMa20Pct ?? '',
          r.rsi14 ?? '',
          r.volumeRatio ?? '',
          `"${r.setups.join(' | ')}"`,
          r.conservativeWatch ? 'YES' : 'NO',
        ].join(',')
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `algos5_${market.toLowerCase()}_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleFnoFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = typeof reader.result === 'string' ? reader.result : '';
      setFnoCsvText(txt);
      const parsed = parseDerivativesCsv(txt);
      setFnoRows(parsed.rows);
      setFnoErrors(parsed.errors);
    };
    reader.readAsText(file);
  };

  const handleParseFnoText = () => {
    const parsed = parseDerivativesCsv(fnoCsvText);
    setFnoRows(parsed.rows);
    setFnoErrors(parsed.errors);
  };

  const handleSendRowToTicket = (row: Scanner5DailyResult) => {
    const plan = computeDailyTradePlan(row);
    setRiskInput((prev) => ({
      ...prev,
      symbol: row.symbol,
      side: 'BUY',
      entryPrice: plan.entry,
      stopLoss: plan.stop,
      targetPrice: plan.target,
      quantity: Math.max(1, plan.qty),
    }));
    setPaperSymbol(row.symbol);
    setPaperEntry(plan.entry);
    setPaperStop(plan.stop);
    setTicketSymbol(row.shortCode);
    setTicketSide('BUY');
    setTicketPrice(plan.entry);
    setTicketStop(plan.stop);
    setTicketQty(Math.max(1, plan.qty));
    setBtSymbol(row.symbol);
  };

  const handleAddManualPaperTrade = () => {
    const mh = marketHoursService.getStatus();
    if (!mh.canExecuteLiveOrders) {
      appendLog('RISK', `⛔ Manual Paper Trade blocked: Market band hai (${mh.statusText}). Trading hours (09:15–15:15 IST) me hi trade karein.`);
      return;
    }
    if (!paperSizing.valid || paperSizing.quantity <= 0) return;
    const riskPerShare = Math.max(0.05, Number((paperEntry - paperStop).toFixed(2)));
    const target = Number((paperEntry + riskPerShare * 2.0).toFixed(2));
    const pos: Algo5Position = {
      id: `${Date.now()}`,
      symbol: paperSymbol.trim().toUpperCase(),
      shortCode: paperSymbol.trim().toUpperCase().replace(/\.(NS|BO)$/, ''),
      exchange: paperSymbol.endsWith('.BO') ? 'BSE' : paperSymbol.endsWith('.NS') ? 'NSE' : 'US',
      strategyCode: 'MANUAL-ALGO',
      side: 'BUY',
      entry: paperEntry,
      stop: paperStop,
      target,
      quantity: paperSizing.quantity,
      notional: paperSizing.notional,
      estimatedMaxLoss: paperSizing.estimatedMaxLoss,
      status: 'OPEN',
      recordedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
      tradeDate: getTodayIstKey(),
    };
    positionsRef.current = [pos, ...positionsRef.current];
    setAlgoPositions((prev) => [pos, ...prev]);
    appendLog('EXECUTION', `Manual Algo booked BUY ${pos.quantity} ${pos.shortCode} @ ${pos.entry} (SL ${pos.stop}, TGT ${pos.target})`);
  };

  const handleExecuteFromRiskGuard = () => {
    const mh = marketHoursService.getStatus();
    if (!mh.canExecuteLiveOrders) {
      appendLog('RISK', `⛔ Risk-Verified Paper Trade blocked: Market band hai (${mh.statusText}). Trading hours (09:15–15:15 IST) me hi trade karein.`);
      return;
    }
    if (riskVerdict.verdict !== 'PASS') return;
    const sym = riskInput.symbol.trim().toUpperCase();
    const pos: Algo5Position = {
      id: `${Date.now()}`,
      symbol: sym,
      shortCode: sym.replace(/\.(NS|BO)$/, ''),
      exchange: sym.endsWith('.BO') ? 'BSE' : sym.endsWith('.NS') ? 'NSE' : 'US',
      strategyCode: 'RISK-VERIFIED',
      side: riskInput.side,
      entry: riskInput.entryPrice,
      stop: riskInput.stopLoss,
      target: riskInput.targetPrice,
      quantity: riskInput.quantity,
      notional: Number((riskInput.quantity * riskInput.entryPrice).toFixed(2)),
      estimatedMaxLoss: riskVerdict.maxLoss,
      status: 'OPEN',
      recordedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
      tradeDate: getTodayIstKey(),
    };
    positionsRef.current = [pos, ...positionsRef.current];
    setAlgoPositions((prev) => [pos, ...prev]);
    appendLog('EXECUTION', `Risk-Verified Algo executed ${pos.side} ${pos.quantity} ${pos.shortCode} @ ${pos.entry}`);
    setActiveTab('paper-backtest');
  };

  const squareOffPosition = (id: string) => {
    const ltpMap = new Map<string, number>();
    dailyRows.forEach((r) => r.close > 0 && ltpMap.set(r.symbol, r.close));
    orbRows.forEach((r) => r.lastClose && r.lastClose > 0 && ltpMap.set(r.symbol, r.lastClose));

    setAlgoPositions((prev) =>
      prev.map((p) => {
        if (p.id !== id || p.status !== 'OPEN') return p;
        const ltp = ltpMap.get(p.symbol) ?? p.entry;
        const dir = p.side === 'BUY' ? 1 : -1;
        const pnl = Number(((ltp - p.entry) * p.quantity * dir).toFixed(2));
        appendLog('EXIT', `Squared off ${p.shortCode} @ ${ltp} (PnL ${pnl >= 0 ? '+' : ''}₹${pnl})`);
        return {
          ...p,
          status: 'SQUARED_OFF',
          exitPrice: ltp,
          realizedPnl: pnl,
          closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
        };
      })
    );
  };

  const squareOffAll = useCallback(() => {
    sessionPausedRef.current = true;
    setAlgoRunning(false);
    const ltpMap = new Map<string, number>();
    dailyRows.forEach((r) => r.close > 0 && ltpMap.set(r.symbol, r.close));
    orbRows.forEach((r) => r.lastClose && r.lastClose > 0 && ltpMap.set(r.symbol, r.lastClose));

    setAlgoPositions((prev) =>
      prev.map((p) => {
        if (p.status !== 'OPEN') return p;
        const ltp = ltpMap.get(p.symbol) ?? p.entry;
        const dir = p.side === 'BUY' ? 1 : -1;
        const pnl = Number(((ltp - p.entry) * p.quantity * dir).toFixed(2));
        return {
          ...p,
          status: 'SQUARED_OFF',
          exitPrice: ltp,
          realizedPnl: pnl,
          closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
        };
      })
    );
    syncDaemonConfig({ squareOffAll: true });
    appendLog('RISK', 'KILLSWITCH TRIGGERED: All open Algos 5.0 positions squared off and Auto-Loop paused.');
  }, [dailyRows, orbRows, syncDaemonConfig, appendLog]);

  useEffect(() => {
    const onGlobalKillswitch = () => {
      squareOffAll();
    };
    window.addEventListener('smc-emergency-killswitch', onGlobalKillswitch);
    return () => window.removeEventListener('smc-emergency-killswitch', onGlobalKillswitch);
  }, [squareOffAll]);

  const handleVerifyDhan = async (e: React.FormEvent) => {
    e.preventDefault();
    setDhanLoading(true);
    setDhanStatusMsg('');
    try {
      const resp = await fetch('/api/dhan/profile', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'access-token': dhanAccessToken.trim(),
          'client-id': dhanClientId.trim(),
        },
        body: JSON.stringify({ clientId: dhanClientId.trim(), accessToken: dhanAccessToken.trim() }),
      });
      const json = (await resp.json()) as Record<string, unknown>;
      if (!resp.ok) {
        setDhanProfile(null);
        setDhanStatusMsg(String(json?.error || `Verification failed (${resp.status})`));
      } else {
        dhanService.saveConfig(dhanClientId.trim(), dhanAccessToken.trim());
        setDhanProfile(json);
        setDhanStatusMsg('DhanHQ session verified & saved.');
        appendLog('INFO', 'DhanHQ Algo Bridge session verified.');
      }
    } catch (err) {
      setDhanStatusMsg(err instanceof Error ? err.message : 'Network error verifying DhanHQ.');
    } finally {
      setDhanLoading(false);
    }
  };

  // Run CSIF Quant Pilot (7-Agent Pipeline on Live Yahoo 5m OHLCV or uploaded CSV)
  const runCsifPilot = useCallback(
    async (withBacktest = false) => {
      setCsifLoading(true);
      setCsifError(null);
      try {
        const cleanSym = csifSymbol.trim().toUpperCase().replace(/\.(NS|BO)$/, '') || 'RELIANCE';
        const yahooSym = cleanSym.startsWith('^')
          ? cleanSym
          : `${cleanSym}.${csifExchange === 'BSE' ? 'BO' : 'NS'}`;

        let bars = csifCsvBars;
        if (!bars || bars.length === 0) {
          const { candlesBySymbol } = await fetchScannerCandles([yahooSym], '5m', '1mo');
          bars = candlesBySymbol[yahooSym] ?? [];
        }
        if (bars.length < 100) {
          setCsifError(`Insufficient 5m bars (${bars.length}) for ${yahooSym}. Need at least 100 bars.`);
          setCsifReport(null);
          return;
        }

        const modeList: Array<'intraday' | 'swing'> =
          csifModes === 'both' ? ['intraday', 'swing'] : [csifModes];

        const openPosSummary = positionsRef.current
          .filter((p) => p.status === 'OPEN')
          .map((p) => ({ symbol: p.symbol, estimatedMaxLoss: p.estimatedMaxLoss }));

        const canTradeNow = marketHoursService.getStatus().canExecuteLiveOrders;
        const report = runCsifMultiAgentScan(bars, cleanSym, csifExchange, modeList, {
          capital: algoCapital,
          dailyRealizedPnl: -realizedLossToday,
          executePaper: autoExecutePaper && canTradeNow,
          existingOpenPositions: openPosSummary,
        });
        setCsifReport(report);
        appendLog(
          'SIGNAL',
          `CSIF 7-Agent Pilot (${csifExchange}:${cleanSym}): Bias ${report.htfBias}, ${report.candidateCount} setup(s) across ${report.barCount} bars.${canTradeNow ? '' : ' (Market closed — paper order skipped)'}`
        );

        if (algoRunning && autoExecutePaper && canTradeNow && report.results.length > 0) {
          const approved = report.results.find((r) => r.approved && r.recommendedQty > 0);
          if (approved) {
            const sig = approved.signal;
            const alreadyOpen = positionsRef.current.some(
              (p) => p.shortCode === sig.symbol && p.status === 'OPEN'
            );
            if (!alreadyOpen) {
              const pos: Algo5Position = {
                id: `${Date.now()}-${sig.symbol}-CSIF`,
                symbol: yahooSym,
                shortCode: sig.symbol,
                exchange: csifExchange,
                strategyCode: `CSIF-${sig.mode.toUpperCase()}`,
                side: sig.direction === 'BULLISH' ? 'BUY' : 'SELL',
                entry: sig.entryReference,
                stop: sig.stop,
                target: sig.target,
                quantity: approved.recommendedQty,
                notional: Number((approved.recommendedQty * sig.entryReference).toFixed(2)),
                estimatedMaxLoss: approved.estimatedRisk,
                status: 'OPEN',
                recordedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
                tradeDate: getTodayIstKey(),
              };
              positionsRef.current = [pos, ...positionsRef.current];
              setAlgoPositions((prev) => [pos, ...prev]);
              appendLog(
                'EXECUTION',
                `CSIF Executioner opened ${pos.side} ${pos.quantity} ${pos.shortCode} @ ₹${pos.entry} (Score ${sig.score})`
              );
            }
          }
        }

        if (withBacktest) {
          const bt = runCsifHistoricalBacktest(bars, cleanSym, csifExchange, {
            initialCapital: algoCapital,
            riskPct: 0.5,
            modes: modeList,
          });
          setCsifBtReport(bt);
        }
      } catch (err) {
        setCsifError(err instanceof Error ? err.message : 'CSIF Quant Pilot run failed.');
      } finally {
        setCsifLoading(false);
      }
    },
    [csifSymbol, csifExchange, csifModes, csifCsvBars, algoCapital, realizedLossToday, algoRunning, autoExecutePaper, appendLog]
  );

  // Auto-Start CSIF Quant Pilot on initial mount when ALGOS ACTIVE
  useEffect(() => {
    if (algoRunning) {
      runCsifPilot(false);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Continuous Background Algo Loop using stable refs (never resets timer on scan results)
  const runDailyRef = useRef(runDailyScan);
  runDailyRef.current = runDailyScan;
  const runOrbRef = useRef(runIntradayScan);
  runOrbRef.current = runIntradayScan;
  const runCsifRef = useRef(runCsifPilot);
  runCsifRef.current = runCsifPilot;

  useEffect(() => {
    if (!algoRunning) return;
    const timer = window.setInterval(() => {
      runDailyRef.current();
      runOrbRef.current();
      runCsifRef.current(false);
    }, Math.max(30, cycleSeconds) * 1000);
    return () => window.clearInterval(timer);
  }, [algoRunning, cycleSeconds]);

  const handleCsifCsvUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const txt = typeof reader.result === 'string' ? reader.result : '';
      const lines = txt.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length < 2) return;
      const headers = lines[0].split(',').map((h) => h.trim().toLowerCase());
      const tsIdx = headers.findIndex((h) => h.includes('time') || h.includes('date'));
      const oIdx = headers.indexOf('open');
      const hIdx = headers.indexOf('high');
      const lIdx = headers.indexOf('low');
      const cIdx = headers.indexOf('close');
      const vIdx = headers.indexOf('volume');
      const parsed: ScannerBar[] = [];
      for (let i = 1; i < lines.length; i++) {
        const cols = lines[i].split(',');
        const tsRaw = cols[tsIdx >= 0 ? tsIdx : 0]?.trim();
        const ts = Date.parse(tsRaw);
        const open = Number(cols[oIdx >= 0 ? oIdx : 1]);
        const high = Number(cols[hIdx >= 0 ? hIdx : 2]);
        const low = Number(cols[lIdx >= 0 ? lIdx : 3]);
        const close = Number(cols[cIdx >= 0 ? cIdx : 4]);
        const volume = Number(cols[vIdx >= 0 ? vIdx : 5] ?? 0);
        if (Number.isFinite(ts) && Number.isFinite(open) && Number.isFinite(close)) {
          parsed.push({
            time: new Date(ts).toISOString(),
            timestamp: ts,
            open,
            high,
            low,
            close,
            volume: Number.isFinite(volume) ? volume : 0,
          });
        }
      }
      if (parsed.length > 0) {
        setCsifCsvBars(parsed);
        setCsifCsvLabel(`${file.name} (${parsed.length} bars)`);
      }
    };
    reader.readAsText(file);
  };

  const handleExecuteNseSkill = async () => {
    setSkillRunning(true);
    setSkillError(null);
    try {
      const res = await runNseDayTraderSkill(selectedSkillId, skillTickerArg);
      setSkillResult(res);
      appendLog('INFO', `20-Agent Skill [${res.skillName}]: ${res.summary}`);
    } catch (err) {
      setSkillError(err instanceof Error ? err.message : 'Failed to execute NSE specialist skill.');
    } finally {
      setSkillRunning(false);
    }
  };

  const currencyPrefix = (ex: string) => (ex === 'US' ? '$' : '₹');

  const panelClass = `rounded-2xl border ${
    darkMode ? 'bg-[#070d1e] border-slate-800 text-slate-100' : 'bg-white border-slate-200 text-slate-900'
  } shadow-sm`;

  const subTabs: Array<{ id: Algos5Tab; label: string; icon: React.ComponentType<{ size?: number; className?: string }> }> = [
    { id: 'daily', label: 'Algo Bots & Signals', icon: Bot },
    { id: 'intraday', label: '15m ORB Algo', icon: Zap },
    { id: 'csif-pilot', label: 'CSIF Quant Pilot', icon: Cpu },
    { id: 'agent-center', label: '20-Agent Command Center', icon: Users },
    { id: 'sectors-fno', label: 'Sectors & F&O', icon: Layers },
    { id: 'risk', label: 'Risk Guard', icon: ShieldCheck },
    { id: 'paper-backtest', label: 'Algo Ledger & Backtest', icon: BarChart3 },
    { id: 'dhan-connect', label: 'DhanHQ Algo Bridge', icon: Link2 },
  ];

  const openPositionsCount = algoPositions.filter((p) => p.status === 'OPEN').length;

  return (
    <div className="max-w-[1600px] mx-auto space-y-5 pb-12 animate-in fade-in duration-300">
      {/* Algos 5.0 Header & Master Engine Control */}
      <div className={`${panelClass} p-4 lg:p-5`}>
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2 text-[11px] font-mono text-slate-400">
              <span className="text-emerald-400 font-bold">ALGOS 5.0 ENGINE (NSE · BSE · US)</span>
              <span aria-hidden="true">·</span>
              <span>CSIF 20-Agent Integration</span>
              <span aria-hidden="true">·</span>
              <span>nsdlshahpur-wq/Algos-5.0</span>
            </div>
            <h1 className="text-xl lg:text-2xl font-black tracking-tight mt-1">
              Algos 5.0 — CSIF 20-Agent & Automated Execution Terminal
            </h1>
          </div>

          {/* Master Algo Control Strip */}
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
            <button
              onClick={() => {
                const next = !algoRunning;
                sessionPausedRef.current = !next;
                setAlgoRunning(next);
                syncDaemonConfig({ enabled: next, runNow: next });
                appendLog('INFO', `Algos 5.0 Loop ${next ? 'STARTED' : 'PAUSED'}.`);
              }}
              className={`px-3.5 py-2 rounded-lg font-extrabold flex items-center gap-1.5 transition-colors ${
                algoRunning
                  ? 'bg-emerald-500 text-slate-950 hover:bg-emerald-400'
                  : 'bg-amber-500 text-slate-950 hover:bg-amber-400'
              }`}
            >
              {algoRunning ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />}
              <span>
                {algoRunning
                  ? marketHours.canExecuteLiveOrders
                    ? 'ALGOS ACTIVE (TRADING)'
                    : 'AUTO ARMED (MARKET @ 09:15)'
                  : 'ALGOS PAUSED'}
              </span>
            </button>

            <button
              onClick={() => {
                const next = !permanentAuto;
                setPermanentAuto(next);
                if (next) {
                  sessionPausedRef.current = false;
                  setAlgoRunning(true);
                  setAutoExecutePaper(true);
                  syncDaemonConfig({ permanentAuto: true, enabled: true, autoExecute: true, runNow: true });
                  runDailyScan();
                  runIntradayScan();
                  runCsifPilot(false);
                } else {
                  syncDaemonConfig({ permanentAuto: false });
                }
                appendLog(
                  'INFO',
                  next
                    ? 'Permanent Auto LOCKED ON: Algos 5.0 will stay active automatically across reloads & restarts.'
                    : 'Permanent Auto unlocked: Manual pause will persist across reloads.'
                );
              }}
              className={`px-3 py-2 rounded-lg border font-bold transition-colors ${
                permanentAuto
                  ? 'bg-emerald-500/15 border-emerald-500/45 text-emerald-300'
                  : 'bg-black/5 dark:bg-slate-900 border-black/10 dark:border-slate-700 text-slate-400'
              }`}
              title="When ON, Algos 5.0 auto-starts on every load, server restart, and new trading day without clicking Start"
            >
              PERM AUTO: {permanentAuto ? 'ON' : 'OFF'}
            </button>

            <button
              onClick={() => {
                const next = !autoExecutePaper;
                setAutoExecutePaper(next);
                syncDaemonConfig({ autoExecute: next });
                appendLog(
                  'INFO',
                  `Auto-Paper Execution ${next ? 'ENABLED (Risk-Gated)' : 'DISABLED (Manual Confirm)'}.`
                );
              }}
              className={`px-3 py-2 rounded-lg border font-bold transition-colors ${
                autoExecutePaper
                  ? 'bg-cyan-500/20 border-cyan-500/50 text-cyan-300'
                  : 'bg-black/5 dark:bg-slate-900 border-black/10 dark:border-slate-700 text-slate-400'
              }`}
              title="When ON, top risk-verified signals automatically enter Algo Paper Ledger"
            >
              AUTO-EXEC: {autoExecutePaper ? 'ON' : 'OFF'}
            </button>

            <select
              value={cycleSeconds}
              onChange={(e) => {
                const nextSec = Number(e.target.value);
                setCycleSeconds(nextSec);
                syncDaemonConfig({ cycleSeconds: nextSec });
              }}
              className="px-2.5 py-2 rounded-lg bg-black/5 dark:bg-slate-900 border border-black/10 dark:border-slate-700 text-xs font-bold"
              title="Algo Loop Evaluation Interval"
            >
              <option value={60}>Cycle 60s</option>
              <option value={180}>Cycle 3m</option>
              <option value={300}>Cycle 5m</option>
            </select>

            <button
              onClick={squareOffAll}
              className="px-3 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-400 font-bold flex items-center gap-1.5"
              title="Square off all open Algos 5.0 positions & pause engine"
            >
              <AlertOctagon size={13} />
              <span>KILLSWITCH</span>
            </button>
          </div>
        </div>

        {/* Live Algo Metrics Row */}
        <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono text-slate-400">
          <span>
            Server Algo Daemon (09:15–15:15 IST):{' '}
            <strong className={daemonStatus?.enabled !== false ? 'text-emerald-400' : 'text-amber-400'}>
              {daemonStatus?.enabled !== false ? (daemonStatus?.marketOpen ? 'TRADING' : 'ARMED · MKT CLOSED') : 'PAUSED'}
            </strong>
            {daemonStatus ? ` · Cycle #${daemonStatus.cycleCount}` : ''}
          </span>
          <span>·</span>
          <span>
            Active Bots: <strong className="text-emerald-400">{algoBots.filter((b) => b.active).length}/{algoBots.length}</strong>
          </span>
          <span>·</span>
          <span>
            Open Positions: <strong className="text-cyan-400">{openPositionsCount}</strong>
          </span>
          <span>·</span>
          <span>
            Net MTM:{' '}
            <strong className={liveMtmTotal >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
              {liveMtmTotal >= 0 ? '+' : ''}₹{liveMtmTotal.toLocaleString('en-IN')}
            </strong>
          </span>
          <span>·</span>
          <span>
            Alerts: <strong className="text-amber-400">{activeAlerts.length}</strong>
          </span>
          {lastDailyScan && (
            <>
              <span>·</span>
              <span>Last Cycle {lastDailyScan}</span>
            </>
          )}
        </div>

        {/* Clean Segmented Tabs */}
        <div className="mt-4 flex flex-wrap items-center gap-1.5 p-1 rounded-xl bg-black/5 dark:bg-slate-950 border border-black/5 dark:border-slate-800">
          {subTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`px-3 py-2 rounded-lg text-xs font-mono font-bold flex items-center gap-1.5 transition-colors ${
                  active
                    ? 'bg-emerald-500 text-slate-950 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon size={13} />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Prominent Resume Banner if Engine or Daemon was paused / Killswitch clicked */}
      {!algoRunning && (
        <div className="p-3.5 rounded-xl bg-amber-500/15 border border-amber-500/40 flex flex-wrap items-center justify-between gap-3 font-mono text-xs">
          <div className="flex items-center gap-2 text-amber-300 font-bold">
            <AlertTriangle size={16} className="text-amber-400 shrink-0" />
            <span>Algos 5.0 Engine abhi PAUSED hai (Auto-Execution & Server Daemon ruka hua hai).</span>
          </div>
          <button
            onClick={() => {
              sessionPausedRef.current = false;
              setAlgoRunning(true);
              setAutoExecutePaper(true);
              syncDaemonConfig({ enabled: true, autoExecute: true, permanentAuto, runNow: true });
              runDailyScan();
              runIntradayScan();
              appendLog('INFO', 'Algos 5.0 Engine & Server Daemon RESUMED.');
            }}
            className="px-4 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold flex items-center gap-1.5"
          >
            <Play size={13} fill="currentColor" />
            <span>Start / Resume Algos 5.0</span>
          </button>
        </div>
      )}

      {/* Trading Hours Enforcement Banner */}
      {!marketHours.canExecuteLiveOrders && (
        <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/35 flex flex-wrap items-center justify-between gap-3 font-mono text-xs text-amber-300">
          <div className="flex items-center gap-2 font-bold">
            <Clock size={16} className="text-amber-400 shrink-0" />
            <span>
              Market Band Hai ({marketHours.statusText}): NSE hours (09:15 AM – 03:15 PM IST) ke bahar koi bhi Paper ya Live trade execute nahi hoga — Algos ARMED hain.
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-amber-400">
            Next Open: {marketHours.nextOpenString}
          </span>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 1: ALGO BOTS & SIGNALS (NSE .NS / BSE .BO / US)                   */}
      {/* ===================================================================== */}
      {activeTab === 'daily' && (
        <div className="space-y-5">
          {/* 5 Algo Strategy Bot Switches */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
            {algoBots.map((bot) => {
              const signalCount = dailyRows.filter((r) => r.setups.includes(bot.id)).length;
              return (
                <div
                  key={bot.id}
                  onClick={() =>
                    setAlgoBots((prev) =>
                      prev.map((b) => (b.id === bot.id ? { ...b, active: !b.active } : b))
                    )
                  }
                  className={`p-3.5 rounded-xl border cursor-pointer transition-all font-mono ${
                    bot.active
                      ? darkMode
                        ? 'bg-emerald-500/10 border-emerald-500/40'
                        : 'bg-emerald-50 border-emerald-300'
                      : darkMode
                      ? 'bg-[#070d1e] border-slate-800 opacity-70'
                      : 'bg-white border-slate-200 opacity-75'
                  }`}
                >
                  <div className="flex items-center justify-between text-[10px] font-extrabold">
                    <span className={bot.active ? 'text-emerald-400' : 'text-slate-400'}>
                      {bot.code}
                    </span>
                    <span className={bot.active ? 'text-emerald-400' : 'text-slate-500'}>
                      {bot.active ? 'ARMED' : 'OFF'}
                    </span>
                  </div>
                  <div className="text-xs font-black mt-1">{bot.name}</div>
                  <div className="text-[10px] text-slate-400 mt-1 line-clamp-2">{bot.rule}</div>
                  <div className="mt-2 text-[11px] font-bold text-cyan-400">
                    {signalCount} signal(s)
                  </div>
                </div>
              );
            })}
          </div>

          <div className={`${panelClass} p-4 lg:p-5 space-y-4`}>
            {/* Controls Bar */}
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-1.5 p-1 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/5 dark:border-slate-800 font-mono">
                {(
                  [
                    { id: 'NSE', label: `NSE (.NS ${NSE_UNIVERSE.length})` },
                    { id: 'BSE', label: `BSE (.BO ${BSE_UNIVERSE.length})` },
                    { id: 'US', label: `US (${US_UNIVERSE.length})` },
                  ] as const
                ).map((m) => (
                  <button
                    key={m.id}
                    onClick={() => setMarket(m.id)}
                    className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors ${
                      market === m.id
                        ? 'bg-emerald-500 text-slate-950'
                        : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-2 font-mono">
                <label className="flex items-center gap-1.5 text-xs text-slate-400">
                  <span>Capital ₹</span>
                  <input
                    type="number"
                    value={algoCapital}
                    onChange={(e) => setAlgoCapital(Math.max(1000, Number(e.target.value) || 100000))}
                    onBlur={() => syncDaemonConfig({ capital: algoCapital })}
                    className="w-24 px-2 py-1.5 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 text-xs font-bold"
                  />
                </label>

                <button
                  onClick={runDailyScan}
                  disabled={dailyLoading}
                  className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-mono text-xs font-extrabold flex items-center gap-1.5 disabled:opacity-60 transition-colors"
                >
                  <RefreshCw size={13} className={dailyLoading ? 'animate-spin' : ''} />
                  <span>{dailyLoading ? `Running ${market} Algo...` : `Run ${market} Algo Cycle`}</span>
                </button>
                <button
                  onClick={exportDailyCsv}
                  disabled={filteredDailyRows.length === 0}
                  className="px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-900 border border-black/10 dark:border-slate-700 text-xs font-mono font-bold flex items-center gap-1.5 hover:bg-black/10 dark:hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download size={13} />
                  <span>CSV</span>
                </button>
              </div>
            </div>

            {/* Filters Row */}
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3 text-xs font-mono">
              <div className="md:col-span-4 relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  placeholder="Search table (RELIANCE, Banks, IT...)"
                  className="w-full pl-9 pr-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <div className="md:col-span-3">
                <select
                  value={setupFilter}
                  onChange={(e) => setSetupFilter(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 focus:outline-none focus:border-emerald-500"
                >
                  <option value="ALL">All Signals</option>
                  <option value="ACTIVE_BOTS">Armed Algo Bots Only</option>
                  {Object.entries(SETUP_LABELS).map(([k, v]) => (
                    <option key={k} value={k}>
                      {v}
                    </option>
                  ))}
                </select>
              </div>

              <div className="md:col-span-3">
                <input
                  type="text"
                  value={customTickers}
                  onChange={(e) => setCustomTickers(e.target.value)}
                  placeholder="+ Extra symbols (NIFTY 50, ZOMATO)"
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 focus:outline-none focus:border-emerald-500"
                />
              </div>

              <label className="md:col-span-2 flex items-center gap-2 px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 cursor-pointer">
                <input
                  type="checkbox"
                  checked={conservativeOnly}
                  onChange={(e) => setConservativeOnly(e.target.checked)}
                  className="accent-emerald-500"
                />
                <span className="truncate font-bold">Ext ≤ 5%</span>
              </label>
            </div>

            {dailyError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-mono flex items-center gap-2">
                <AlertTriangle size={14} />
                <span>{dailyError}</span>
              </div>
            )}

            {/* Algo Execution Signal Table */}
            <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-slate-800">
              <table className="w-full text-left border-collapse font-mono text-xs">
                <thead>
                  <tr className="bg-black/5 dark:bg-slate-900/90 text-[10px] uppercase text-slate-500 dark:text-slate-400 border-b border-black/10 dark:border-slate-800">
                    <th className="py-2.5 px-3">Symbol</th>
                    <th className="py-2.5 px-3 text-right">Entry</th>
                    <th className="py-2.5 px-3 text-right">Day %</th>
                    <th className="py-2.5 px-3 text-right">SL / 2R Target</th>
                    <th className="py-2.5 px-3 text-right">Auto Qty</th>
                    <th className="py-2.5 px-3 text-right">Vol x</th>
                    <th className="py-2.5 px-3">Algo Signal</th>
                    <th className="py-2.5 px-3 text-right">Execute</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-black/5 dark:divide-slate-800/70">
                  {filteredDailyRows.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-400">
                        {dailyLoading ? 'Evaluating Algos 5.0 live candles...' : 'No symbols match your filter criteria.'}
                      </td>
                    </tr>
                  ) : (
                    filteredDailyRows.map((row) => {
                      const isUp = row.changePct >= 0;
                      const cp = currencyPrefix(row.exchange);
                      const plan = row.close > 0 ? computeDailyTradePlan(row) : null;
                      const isOpen = algoPositions.some((p) => p.symbol === row.symbol && p.status === 'OPEN');
                      return (
                        <tr
                          key={row.symbol}
                          className="hover:bg-black/[0.02] dark:hover:bg-slate-900/50 transition-colors"
                        >
                          <td className="py-2.5 px-3">
                            <div className="font-black text-slate-900 dark:text-white">{row.shortCode}</div>
                            <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                              {row.sector} · RSI {row.rsi14 !== null ? row.rsi14.toFixed(0) : '—'}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-bold">
                            {row.close > 0 ? `${cp}${row.close.toLocaleString('en-IN')}` : '—'}
                          </td>
                          <td className={`py-2.5 px-3 text-right font-bold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {isUp ? '+' : ''}
                            {row.changePct.toFixed(2)}%
                          </td>
                          <td className="py-2.5 px-3 text-right text-[11px]">
                            {plan ? (
                              <div>
                                <span className="text-rose-400">{plan.stop}</span>
                                <span className="text-slate-500"> / </span>
                                <span className="text-emerald-400">{plan.target}</span>
                              </div>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {plan && plan.qty > 0 ? (
                              <span className={plan.audit.verdict === 'PASS' ? 'text-cyan-400 font-bold' : 'text-amber-400'}>
                                {plan.qty} ({plan.audit.verdict})
                              </span>
                            ) : (
                              <span className="text-slate-500">0</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            {row.volumeRatio !== null ? (
                              <span className={row.volumeRatio >= 1.5 ? 'text-cyan-400 font-bold' : 'text-slate-400'}>
                                {row.volumeRatio.toFixed(2)}x
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="py-2.5 px-3">
                            {row.setups.length === 0 ? (
                              <span className="text-slate-500">Monitoring</span>
                            ) : (
                              <span className="font-bold text-emerald-400">
                                {row.setups.map((s) => SETUP_LABELS[s] || s).join(' · ')}
                                {row.conservativeWatch ? ' · Safe' : ''}
                              </span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                onClick={() => {
                                  if (!isOpen) executeDailyAlgoSignal(row, 'MANUAL');
                                }}
                                disabled={isOpen || row.close <= 0 || !marketHours.canExecuteLiveOrders}
                                className={`px-2.5 py-1 rounded text-[10px] font-extrabold transition-colors ${
                                  isOpen
                                    ? 'bg-emerald-500/20 text-emerald-300 cursor-default'
                                    : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950 disabled:opacity-50'
                                }`}
                                title={
                                  marketHours.canExecuteLiveOrders
                                    ? 'Run Risk Guard + Size 0.5% + Execute Algo Position'
                                    : 'Market Closed: Trading hours (09:15–15:15 IST) me hi paper trade execute hoga'
                                }
                              >
                                {isOpen ? 'OPEN' : marketHours.canExecuteLiveOrders ? 'EXECUTE' : 'MKT CLOSED'}
                              </button>
                              <button
                                onClick={() => {
                                  handleSendRowToTicket(row);
                                  setActiveTab('risk');
                                }}
                                className="px-2 py-1 rounded bg-cyan-500/15 hover:bg-cyan-500/25 text-cyan-400 text-[10px] font-bold"
                                title="Inspect in Risk Guard & DhanHQ Ticket"
                              >
                                Risk
                              </button>
                              <a
                                href={toTradingViewUrl(row.symbol)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="p-1.5 rounded bg-black/5 dark:bg-slate-800 text-slate-400 hover:text-white"
                                title="Open TradingView chart"
                              >
                                <ExternalLink size={12} />
                              </a>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: 15m INTRADAY ORB ALGO                                          */}
      {/* ===================================================================== */}
      {activeTab === 'intraday' && (
        <div className={`${panelClass} p-4 lg:p-5 space-y-4`}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 p-1 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/5 dark:border-slate-800 font-mono">
              {(['NSE', 'BSE', 'US'] as const).map((m) => (
                <button
                  key={m}
                  onClick={() => setOrbMarket(m)}
                  className={`px-3 py-1.5 rounded-md text-xs font-bold ${
                    orbMarket === m ? 'bg-emerald-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {m} 5m
                </button>
              ))}
            </div>

            <div className="flex items-center gap-3 font-mono text-xs">
              <label className="flex items-center gap-2 text-slate-400">
                <span>Min Vol Multiple:</span>
                <input
                  type="number"
                  step={0.1}
                  min={1}
                  max={5}
                  value={volThreshold}
                  onChange={(e) => setVolThreshold(Number(e.target.value) || 1.5)}
                  className="w-16 px-2 py-1 rounded bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 text-white"
                />
              </label>

              <button
                onClick={runIntradayScan}
                disabled={orbLoading}
                className="px-3.5 py-2 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold flex items-center gap-1.5 disabled:opacity-60"
              >
                <Zap size={13} className={orbLoading ? 'animate-pulse' : ''} />
                <span>{orbLoading ? 'Evaluating 5m...' : 'Run 15m ORB Algo'}</span>
              </button>
            </div>
          </div>

          {orbError && (
            <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-xs font-mono">
              {orbError}
            </div>
          )}

          <div className="overflow-x-auto rounded-xl border border-black/10 dark:border-slate-800">
            <table className="w-full text-left border-collapse font-mono text-xs">
              <thead>
                <tr className="bg-black/5 dark:bg-slate-900/90 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                  <th className="py-2.5 px-3">Symbol</th>
                  <th className="py-2.5 px-3">Session</th>
                  <th className="py-2.5 px-3 text-right">15m High</th>
                  <th className="py-2.5 px-3 text-right">15m Low</th>
                  <th className="py-2.5 px-3 text-right">Last Close</th>
                  <th className="py-2.5 px-3">ORB Signal</th>
                  <th className="py-2.5 px-3 text-right">Vol x</th>
                  <th className="py-2.5 px-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-black/5 dark:divide-slate-800/70">
                {orbRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="py-8 text-center text-slate-400">
                      Click "Run 15m ORB Algo" to evaluate live 5m opening-range breakouts.
                    </td>
                  </tr>
                ) : (
                  orbRows.map((row) => {
                    const actionable = row.orbDirection === 'BULLISH_ORB' || row.orbDirection === 'BEARISH_ORB';
                    const isOpen = algoPositions.some((p) => p.symbol === row.symbol && p.status === 'OPEN');
                    return (
                      <tr key={row.symbol} className="hover:bg-slate-900/40">
                        <td className="py-2.5 px-3 font-black">{row.shortCode}</td>
                        <td className="py-2.5 px-3 text-slate-400">{row.sessionDate}</td>
                        <td className="py-2.5 px-3 text-right text-emerald-400">{row.rangeHigh ?? '—'}</td>
                        <td className="py-2.5 px-3 text-right text-rose-400">{row.rangeLow ?? '—'}</td>
                        <td className="py-2.5 px-3 text-right font-bold">{row.lastClose ?? '—'}</td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`font-bold ${
                              row.orbDirection === 'BULLISH_ORB'
                                ? 'text-emerald-400'
                                : row.orbDirection === 'BEARISH_ORB'
                                ? 'text-rose-400'
                                : 'text-slate-400'
                            }`}
                          >
                            {row.orbDirection}
                            {row.paperWatch ? ' · VOL CONFIRMED' : ''}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <span className={row.volumeConfirmed ? 'text-cyan-400 font-bold' : 'text-slate-400'}>
                            {row.volumeMultiple !== null ? `${row.volumeMultiple}x` : '—'}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          {actionable ? (
                            <button
                              onClick={() => !isOpen && executeOrbAlgoSignal(row, 'ORB-MANUAL')}
                              disabled={isOpen || !marketHours.canExecuteLiveOrders}
                              className={`px-2.5 py-1 rounded text-[10px] font-extrabold disabled:opacity-50 ${
                                isOpen
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                              }`}
                              title={marketHours.canExecuteLiveOrders ? 'Execute ORB Paper Position' : 'Market Closed (09:15–15:15 IST only)'}
                            >
                              {isOpen ? 'OPEN' : marketHours.canExecuteLiveOrders ? 'EXEC ORB' : 'MKT CLOSED'}
                            </button>
                          ) : (
                            <span className="text-slate-500 text-[10px]">{row.breakoutTime || 'WAIT'}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: SECTOR RELATIVE STRENGTH & F&O BHAVCOPY CSV                    */}
      {/* ===================================================================== */}
      {activeTab === 'sectors-fno' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Sectors */}
          <div className={`lg:col-span-5 ${panelClass} p-4 lg:p-5 space-y-3`}>
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-black font-mono uppercase tracking-wider">
                Sector Relative Strength ({market})
              </h2>
              <span className="text-[11px] font-mono text-slate-400">{sectorStrength.length} Sectors</span>
            </div>
            <div className="space-y-2.5 max-h-[480px] overflow-y-auto custom-scrollbar pr-1">
              {sectorStrength.map((sec) => {
                const up = sec.averageChangePct >= 0;
                return (
                  <div
                    key={sec.sector}
                    className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-black/5 dark:border-slate-800 font-mono"
                  >
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-bold">{sec.sector} ({sec.members})</span>
                      <span className={`font-black ${up ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {up ? '+' : ''}
                        {sec.averageChangePct.toFixed(2)}%
                      </span>
                    </div>
                    <div className="mt-1.5 text-[10px] text-slate-400 flex flex-wrap gap-x-3 gap-y-1">
                      {sec.constituents.slice(0, 4).map((c) => (
                        <span key={c.symbol}>
                          {c.shortCode}{' '}
                          <span className={c.changePct >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                            {c.changePct >= 0 ? '+' : ''}
                            {c.changePct.toFixed(1)}%
                          </span>
                        </span>
                      ))}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* F&O Bhavcopy Parser */}
          <div className={`lg:col-span-7 ${panelClass} p-4 lg:p-5 space-y-4`}>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-black font-mono uppercase tracking-wider">
                  F&O Bhavcopy OI Buildup Classifier
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Upload or paste normalized NSE derivatives CSV (symbol, instrument, open_interest, change_in_oi, close, underlying_close).
                </p>
              </div>
              <label className="px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-400 font-mono text-xs font-bold flex items-center gap-1.5 cursor-pointer">
                <Upload size={13} />
                <span>Upload CSV</span>
                <input type="file" accept=".csv" onChange={handleFnoFileUpload} className="hidden" />
              </label>
            </div>

            <textarea
              value={fnoCsvText}
              onChange={(e) => setFnoCsvText(e.target.value)}
              rows={4}
              placeholder="symbol,instrument,expiry,open_interest,change_in_oi,volume,close,underlying_close,previous_underlying_close"
              className="w-full p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 font-mono text-[11px] focus:outline-none focus:border-emerald-500"
            />

            <button
              onClick={handleParseFnoText}
              disabled={!fnoCsvText.trim()}
              className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-mono text-xs font-extrabold disabled:opacity-50"
            >
              Classify OI Buildup
            </button>

            {fnoErrors.length > 0 && (
              <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400 text-[11px] font-mono">
                {fnoErrors.slice(0, 3).join(' | ')}
              </div>
            )}

            {fnoRows.length > 0 && (
              <div className="overflow-x-auto rounded-xl border border-slate-800 max-h-[260px]">
                <table className="w-full text-left border-collapse font-mono text-xs">
                  <thead>
                    <tr className="bg-slate-900 text-[10px] text-slate-400 uppercase border-b border-slate-800">
                      <th className="py-2 px-3">Symbol</th>
                      <th className="py-2 px-3">Expiry</th>
                      <th className="py-2 px-3 text-right">OI</th>
                      <th className="py-2 px-3 text-right">Chg OI</th>
                      <th className="py-2 px-3 text-right">Px %</th>
                      <th className="py-2 px-3">Buildup</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70">
                    {fnoRows.map((r, i) => (
                      <tr key={`${r.symbol}-${i}`}>
                        <td className="py-2 px-3 font-bold">{r.symbol}</td>
                        <td className="py-2 px-3 text-slate-400">{r.expiry}</td>
                        <td className="py-2 px-3 text-right">{r.openInterest.toLocaleString('en-IN')}</td>
                        <td className={`py-2 px-3 text-right ${r.changeInOi >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {r.changeInOi >= 0 ? '+' : ''}
                          {r.changeInOi.toLocaleString('en-IN')}
                        </td>
                        <td className="py-2 px-3 text-right">
                          {r.priceChangePct !== null ? `${r.priceChangePct}%` : '—'}
                        </td>
                        <td className="py-2 px-3 font-bold uppercase text-[10px]">
                          <span
                            className={
                              r.buildup === 'long_buildup' || r.buildup === 'short_covering'
                                ? 'text-emerald-400'
                                : r.buildup === 'short_buildup' || r.buildup === 'long_unwinding'
                                ? 'text-rose-400'
                                : 'text-slate-400'
                            }
                          >
                            {r.buildup.replace(/_/g, ' ')}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: ALGO RISK GUARD & POSITION SIZING                              */}
      {/* ===================================================================== */}
      {activeTab === 'risk' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <div className={`lg:col-span-7 ${panelClass} p-4 lg:p-5 space-y-4 font-mono text-xs`}>
            <h2 className="text-sm font-black uppercase tracking-wider">Algo Risk Guard Parameters</h2>
            <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
              {[
                { key: 'symbol', label: 'Symbol', type: 'text' },
                { key: 'entryPrice', label: 'Entry Price', type: 'number' },
                { key: 'stopLoss', label: 'Stop Loss', type: 'number' },
                { key: 'targetPrice', label: 'Target Price', type: 'number' },
                { key: 'quantity', label: 'Quantity', type: 'number' },
                { key: 'capital', label: 'Total Capital', type: 'number' },
                { key: 'cashAvailable', label: 'Cash Available', type: 'number' },
                { key: 'maxLossPerTrade', label: 'Max Loss / Trade', type: 'number' },
                { key: 'minRewardRisk', label: 'Min R:R', type: 'number' },
              ].map((field) => (
                <label key={field.key} className="block space-y-1">
                  <span className="text-[10px] text-slate-400 font-bold uppercase">{field.label}</span>
                  <input
                    type={field.type}
                    value={String(riskInput[field.key as keyof RiskAuditInput])}
                    onChange={(e) => {
                      const val = field.type === 'number' ? Number(e.target.value) : e.target.value;
                      setRiskInput((prev) => ({ ...prev, [field.key]: val }));
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/10 dark:border-slate-800 focus:outline-none focus:border-emerald-500"
                  />
                </label>
              ))}
            </div>
          </div>

          <div className={`lg:col-span-5 ${panelClass} p-4 lg:p-5 space-y-4 font-mono`}>
            <div className="flex items-center justify-between">
              <span className="text-xs font-black uppercase text-slate-400">Risk Verdict</span>
              <span
                className={`flex items-center gap-1.5 text-sm font-black ${
                  riskVerdict.verdict === 'PASS' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {riskVerdict.verdict === 'PASS' ? <CheckCircle2 size={16} /> : <XCircle size={16} />}
                {riskVerdict.verdict}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400">Order Value</div>
                <div className="font-black mt-0.5">₹{riskVerdict.orderValue.toLocaleString('en-IN')}</div>
              </div>
              <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400">Max Risk</div>
                <div className="font-black text-rose-400 mt-0.5">₹{riskVerdict.maxLoss.toLocaleString('en-IN')}</div>
              </div>
              <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400">Reward : Risk</div>
                <div className="font-black text-cyan-400 mt-0.5">
                  {riskVerdict.rewardRisk !== null ? `${riskVerdict.rewardRisk}x` : '—'}
                </div>
              </div>
              <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                <div className="text-[10px] text-slate-400">Safe Qty Cap</div>
                <div className="font-black text-emerald-400 mt-0.5">{riskVerdict.recommendedQty}</div>
              </div>
            </div>

            <button
              onClick={handleExecuteFromRiskGuard}
              disabled={riskVerdict.verdict !== 'PASS' || !marketHours.canExecuteLiveOrders}
              className="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold text-xs disabled:opacity-40 transition-colors"
            >
              {marketHours.canExecuteLiveOrders
                ? 'Execute Verified Order in Algo Ledger'
                : 'Market Closed — Trading Only in 09:15–15:15 IST'}
            </button>

            {riskVerdict.reasons.length > 0 && (
              <div className="space-y-1.5 text-xs text-rose-400">
                {riskVerdict.reasons.map((r, idx) => (
                  <div key={idx} className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/25">
                    {r}
                  </div>
                ))}
              </div>
            )}
            {riskVerdict.warnings.length > 0 && (
              <div className="space-y-1.5 text-xs text-amber-400">
                {riskVerdict.warnings.map((w, idx) => (
                  <div key={idx} className="p-2.5 rounded-lg bg-amber-500/10 border border-amber-500/25">
                    {w}
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: ALGO LEDGER, EXECUTION LOGS & BACKTEST                         */}
      {/* ===================================================================== */}
      {activeTab === 'paper-backtest' && (
        <div className="space-y-5">
          {/* Algo Ledger + Execution Journal */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
            <div className={`lg:col-span-7 ${panelClass} p-4 lg:p-5 space-y-4 font-mono text-xs`}>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black uppercase flex items-center gap-2">
                  <Briefcase size={15} className="text-emerald-400" /> Algos 5.0 Execution Ledger
                </h2>
                <button
                  onClick={() => setAlgoPositions([])}
                  className="text-[11px] text-slate-400 hover:text-rose-400"
                >
                  Clear Ledger
                </button>
              </div>

              <div className="grid grid-cols-2 md:grid-cols-4 gap-2.5">
                <input
                  type="text"
                  value={paperSymbol}
                  onChange={(e) => setPaperSymbol(e.target.value)}
                  placeholder="Symbol"
                  className="px-2.5 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
                <input
                  type="number"
                  value={paperCapital}
                  onChange={(e) => setPaperCapital(Number(e.target.value))}
                  placeholder="Capital"
                  className="px-2.5 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
                <input
                  type="number"
                  value={paperEntry}
                  onChange={(e) => setPaperEntry(Number(e.target.value))}
                  placeholder="Entry"
                  className="px-2.5 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
                <input
                  type="number"
                  value={paperStop}
                  onChange={(e) => setPaperStop(Number(e.target.value))}
                  placeholder="Stop"
                  className="px-2.5 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                <div>
                  {paperSizing.valid ? (
                    <span>
                      Qty: <strong className="text-emerald-400">{paperSizing.quantity}</strong> · Notional: ₹
                      {paperSizing.notional.toLocaleString('en-IN')} · Risk: ₹{paperSizing.estimatedMaxLoss}
                    </span>
                  ) : (
                    <span className="text-rose-400">{paperSizing.error}</span>
                  )}
                </div>
                <button
                  onClick={handleAddManualPaperTrade}
                  disabled={!paperSizing.valid || paperSizing.quantity <= 0 || !marketHours.canExecuteLiveOrders}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-extrabold flex items-center gap-1 disabled:opacity-50"
                >
                  <Plus size={13} /> {marketHours.canExecuteLiveOrders ? 'Execute Paper Trade' : 'Market Closed'}
                </button>
              </div>

              <div className="space-y-2 max-h-[260px] overflow-y-auto custom-scrollbar">
                {algoPositions.length === 0 ? (
                  <div className="text-slate-400 py-6 text-center">
                    No Algo 5.0 positions executed yet. Click EXECUTE on any signal or turn AUTO-EXEC ON.
                  </div>
                ) : (
                  algoPositions.map((pos) => {
                    const liveRow = dailyRows.find((r) => r.symbol === pos.symbol);
                    const orbRow = orbRows.find((r) => r.symbol === pos.symbol);
                    const ltp =
                      pos.status === 'OPEN'
                        ? orbRow?.lastClose || (liveRow?.close && liveRow.close > 0 ? liveRow.close : pos.entry)
                        : pos.exitPrice ?? pos.entry;
                    const dir = pos.side === 'BUY' ? 1 : -1;
                    const mtm =
                      pos.status === 'OPEN'
                        ? Number(((ltp - pos.entry) * pos.quantity * dir).toFixed(2))
                        : pos.realizedPnl ?? 0;
                    return (
                      <div
                        key={pos.id}
                        className="flex flex-wrap items-center justify-between gap-2 p-2.5 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                      >
                        <div>
                          <div className="flex items-center gap-2">
                            <span className={pos.side === 'BUY' ? 'text-emerald-400 font-black' : 'text-rose-400 font-black'}>
                              {pos.side}
                            </span>
                            <span className="font-black">{pos.shortCode}</span>
                            <span className="text-[10px] text-cyan-400">{pos.strategyCode}</span>
                            <span
                              className={`text-[10px] font-bold ${
                                pos.status === 'OPEN'
                                  ? 'text-amber-400'
                                  : pos.status === 'TARGET_HIT'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {pos.status}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 mt-0.5">
                            {pos.quantity} @ {pos.entry} · SL {pos.stop} · TGT {pos.target}
                          </div>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <span className={`font-bold ${mtm >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                            {mtm >= 0 ? '+' : ''}₹{mtm.toLocaleString('en-IN')}
                          </span>
                          {pos.status === 'OPEN' && (
                            <button
                              onClick={() => squareOffPosition(pos.id)}
                              className="px-2 py-1 rounded bg-rose-500/20 text-rose-400 hover:bg-rose-500/30 text-[10px] font-bold"
                            >
                              Square Off
                            </button>
                          )}
                          <button
                            onClick={() => setAlgoPositions((prev) => prev.filter((p) => p.id !== pos.id))}
                            className="text-slate-500 hover:text-rose-400"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            {/* Live Algo Execution Logs & Alerts */}
            <div className={`lg:col-span-5 ${panelClass} p-4 lg:p-5 space-y-3 font-mono text-xs`}>
              <div className="flex items-center justify-between">
                <h2 className="text-sm font-black uppercase flex items-center gap-2">
                  <Terminal size={15} className="text-cyan-400" /> Algo Execution Log ({algoLogs.length})
                </h2>
                <span className="text-[10px] text-amber-400 flex items-center gap-1">
                  <Bell size={12} /> {activeAlerts.length} Alerts
                </span>
              </div>
              <div className="space-y-1.5 max-h-[340px] overflow-y-auto custom-scrollbar">
                {algoLogs.length === 0 ? (
                  <div className="text-slate-400 py-8 text-center">
                    Algo cycle events, risk checks, and executions will appear here.
                  </div>
                ) : (
                  algoLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800/80 text-[11px]"
                    >
                      <div className="flex items-center justify-between text-[10px]">
                        <span
                          className={`font-bold ${
                            log.level === 'EXECUTION'
                              ? 'text-emerald-400'
                              : log.level === 'RISK'
                              ? 'text-rose-400'
                              : log.level === 'EXIT'
                              ? 'text-amber-400'
                              : 'text-cyan-400'
                          }`}
                        >
                          [{log.level}]
                        </span>
                        <span className="text-slate-500">{log.time}</span>
                      </div>
                      <div className="text-slate-300 mt-0.5">{log.message}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* 24x7 Server Daemon Activity */}
          {daemonStatus && (
            <div className={`${panelClass} p-4 lg:p-5 space-y-3 font-mono text-xs`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-sm font-black uppercase flex items-center gap-2">
                  <Bot size={15} className="text-emerald-400" />
                  Background Server Algo Daemon ({daemonStatus.enabled ? (daemonStatus.marketOpen ? 'TRADING' : 'ARMED · MKT CLOSED') : 'PAUSED'} · Cycle #{daemonStatus.cycleCount})
                </h2>
                <button
                  onClick={() => syncDaemonConfig({ enabled: true, autoExecute: autoExecutePaper, runNow: true })}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-400 font-bold text-[11px]"
                >
                  Run Server Cycle Now
                </button>
              </div>
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800 space-y-1.5 max-h-[180px] overflow-y-auto">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Daemon Positions ({daemonStatus.positions?.length ?? 0})
                  </div>
                  {(daemonStatus.positions?.length ?? 0) === 0 ? (
                    <div className="text-slate-500 text-[11px]">No server daemon positions recorded yet.</div>
                  ) : (
                    daemonStatus.positions?.map((dp) => (
                      <div key={dp.id} className="flex items-center justify-between text-[11px] py-1 border-b border-slate-800/60 last:border-0">
                        <span>
                          <strong className="text-emerald-400">{dp.side}</strong> {dp.quantity} {dp.shortCode} ({dp.strategyCode})
                        </span>
                        <span className="text-slate-400">
                          ₹{dp.entry} · {dp.status}
                        </span>
                      </div>
                    ))
                  )}
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800 space-y-1.5 max-h-[180px] overflow-y-auto">
                  <div className="text-[10px] font-bold uppercase text-slate-400">
                    Daemon Logs ({daemonStatus.logs?.length ?? 0})
                  </div>
                  {(daemonStatus.logs ?? []).slice(0, 12).map((dl) => (
                    <div key={dl.id} className="text-[11px] text-slate-300">
                      <span className="text-slate-500">[{dl.time}]</span>{' '}
                      <span className="text-cyan-400 font-bold">[{dl.level}]</span> {dl.message}
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {/* Historical Breakout Backtest */}
          <div className={`${panelClass} p-4 lg:p-5 space-y-4 font-mono text-xs`}>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-sm font-black uppercase flex items-center gap-2">
                <Activity size={15} className="text-emerald-400" /> Algo 5.0 Breakout Backtest (20D High · 10D Low Trailing Exit)
              </h2>
              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={btSymbol}
                  onChange={(e) => setBtSymbol(e.target.value)}
                  className="w-36 px-2.5 py-1.5 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
                <select
                  value={btRange}
                  onChange={(e) => setBtRange(e.target.value as '1y' | '2y' | '3y' | '5y')}
                  className="px-2.5 py-1.5 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                >
                  <option value="1y">1Y</option>
                  <option value="2y">2Y</option>
                  <option value="3y">3Y</option>
                  <option value="5y">5Y</option>
                </select>
                <input
                  type="number"
                  value={btFeeBps}
                  onChange={(e) => setBtFeeBps(Number(e.target.value))}
                  title="Fees (bps)"
                  className="w-16 px-2 py-1.5 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
                <input
                  type="number"
                  value={btSlipBps}
                  onChange={(e) => setBtSlipBps(Number(e.target.value))}
                  title="Slippage (bps)"
                  className="w-16 px-2 py-1.5 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
                <button
                  onClick={runBacktest}
                  disabled={btLoading}
                  className="px-3.5 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-extrabold flex items-center gap-1.5 disabled:opacity-60"
                >
                  <Play size={12} /> {btLoading ? 'Running...' : 'Run Backtest'}
                </button>
              </div>
            </div>

            {btError && <div className="text-rose-400">{btError}</div>}

            {btReport && (
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Trades</div>
                  <div className="font-black text-sm">{btReport.tradeCount}</div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Win Rate</div>
                  <div className="font-black text-sm text-cyan-400">{btReport.winRatePct}%</div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Net PnL</div>
                  <div className={`font-black text-sm ${btReport.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {btReport.netPnl >= 0 ? '+' : ''}₹{btReport.netPnl.toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Profit Factor</div>
                  <div className="font-black text-sm">{btReport.profitFactor ?? '—'}x</div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Max Drawdown</div>
                  <div className="font-black text-sm text-rose-400">{btReport.maxDrawdownPct}%</div>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 6: DHANHQ ALGO BRIDGE & ORDER TICKET                              */}
      {/* ===================================================================== */}
      {activeTab === 'dhan-connect' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 font-mono text-xs">
          <form onSubmit={handleVerifyDhan} className={`lg:col-span-6 ${panelClass} p-4 lg:p-5 space-y-3`}>
            <h2 className="text-sm font-black uppercase">DhanHQ Algo Bridge Session</h2>
            <p className="text-[11px] text-amber-400">
              Algo signals prefill the execution ticket below; live exchange orders require explicit broker confirmation & whitelisted static IP.
            </p>
            <input
              type="text"
              value={dhanClientId}
              onChange={(e) => setDhanClientId(e.target.value)}
              placeholder="Dhan Client ID"
              className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
            />
            <input
              type="password"
              value={dhanAccessToken}
              onChange={(e) => setDhanAccessToken(e.target.value)}
              placeholder="Dhan 24-Hour Access Token"
              className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
            />
            <button
              type="submit"
              disabled={dhanLoading || !dhanClientId.trim() || !dhanAccessToken.trim()}
              className="px-4 py-2 rounded-lg bg-emerald-500 text-slate-950 font-extrabold disabled:opacity-50"
            >
              {dhanLoading ? 'Verifying...' : 'Connect / Verify DhanHQ'}
            </button>
            {dhanStatusMsg && <div className="text-cyan-400">{dhanStatusMsg}</div>}
            {dhanProfile && (
              <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-emerald-300 text-[11px]">
                Connected · Client ID: {String(dhanProfile.dhanClientId || dhanClientId)} · Validity:{' '}
                {String(dhanProfile.tokenValidity || 'Active')}
              </div>
            )}
          </form>

          <div className={`lg:col-span-6 ${panelClass} p-4 lg:p-5 space-y-3`}>
            <h2 className="text-sm font-black uppercase">DhanHQ Algo Order Ticket</h2>
            <div className="grid grid-cols-2 gap-3">
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Symbol</span>
                <input
                  type="text"
                  value={ticketSymbol}
                  onChange={(e) => setTicketSymbol(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Side</span>
                <select
                  value={ticketSide}
                  onChange={(e) => setTicketSide(e.target.value as 'BUY' | 'SELL')}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Reference Price</span>
                <input
                  type="number"
                  value={ticketPrice}
                  onChange={(e) => setTicketPrice(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400">Stop Loss</span>
                <input
                  type="number"
                  value={ticketStop}
                  onChange={(e) => setTicketStop(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
              </label>
              <label className="space-y-1 col-span-2">
                <span className="text-[10px] text-slate-400">Quantity</span>
                <input
                  type="number"
                  value={ticketQty}
                  onChange={(e) => setTicketQty(Number(e.target.value))}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
              </label>
            </div>
            <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800 text-[11px] text-slate-400">
              Prepared Ticket: <strong className="text-white">{ticketSide} {ticketQty} {ticketSymbol}</strong> @ ₹{ticketPrice} (SL ₹{ticketStop})
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 7: CSIF QUANT PILOT (7-AGENT CRT + SMC + ICT + SUPPLY/DEMAND)     */}
      {/* ===================================================================== */}
      {activeTab === 'csif-pilot' && (
        <div className="space-y-5 font-mono text-xs">
          <div className={`${panelClass} p-4 lg:p-5 space-y-4`}>
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-black flex items-center gap-2">
                  <Cpu size={16} className="text-emerald-400" /> CSIF QUANT PILOT (7 Native Deterministic Agents)
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Scout → Cartographer → Hunter → Analyst → Guardian → Executioner → Chronicler · CRT + SMC MSS + ICT Displacement + FVG + S/D Overlap
                </p>
              </div>
              <label className="px-3 py-1.5 rounded-lg bg-black/5 dark:bg-slate-900 border border-slate-700 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer">
                <Upload size={12} />
                <span>{csifCsvLabel || 'Optional 5m CSV'}</span>
                <input type="file" accept=".csv" onChange={handleCsifCsvUpload} className="hidden" />
              </label>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              <label className="space-y-1 col-span-2 md:col-span-2">
                <span className="text-[10px] text-slate-400 uppercase font-bold">Symbol</span>
                <input
                  type="text"
                  value={csifSymbol}
                  onChange={(e) => {
                    setCsifSymbol(e.target.value);
                    setCsifCsvBars(null);
                    setCsifCsvLabel('');
                  }}
                  placeholder="RELIANCE, TCS, ^NSEI..."
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-bold">Exchange</span>
                <select
                  value={csifExchange}
                  onChange={(e) => setCsifExchange(e.target.value as 'NSE' | 'BSE')}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                >
                  <option value="NSE">NSE</option>
                  <option value="BSE">BSE</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[10px] text-slate-400 uppercase font-bold">Timeframe Mode</span>
                <select
                  value={csifModes}
                  onChange={(e) => setCsifModes(e.target.value as 'both' | 'intraday' | 'swing')}
                  className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-950 border border-slate-800"
                >
                  <option value="both">Both (5m + 1H)</option>
                  <option value="intraday">Intraday (5m)</option>
                  <option value="swing">Swing (1H)</option>
                </select>
              </label>
              <div className="col-span-2 flex items-end gap-2">
                <button
                  onClick={() => runCsifPilot(false)}
                  disabled={csifLoading}
                  className="flex-1 py-2 px-3 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-extrabold disabled:opacity-50"
                >
                  {csifLoading ? 'Running 7 Agents...' : 'Run CSIF Scan'}
                </button>
                <button
                  onClick={() => runCsifPilot(true)}
                  disabled={csifLoading}
                  className="py-2 px-3 rounded-lg bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/40 text-cyan-300 font-bold disabled:opacity-50"
                >
                  + Backtest
                </button>
              </div>
            </div>

            {csifError && (
              <div className="p-3 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400">{csifError}</div>
            )}

            {csifReport && (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-slate-400">
                  <span>
                    Bars Analyzed: <strong className="text-white">{csifReport.barCount}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    1H HTF Bias:{' '}
                    <strong
                      className={
                        csifReport.htfBias === 'BULLISH'
                          ? 'text-emerald-400'
                          : csifReport.htfBias === 'BEARISH'
                          ? 'text-rose-400'
                          : 'text-amber-400'
                      }
                    >
                      {csifReport.htfBias}
                    </strong>
                  </span>
                  <span>·</span>
                  <span>
                    Mode: <strong className="text-cyan-400">{csifReport.mode}</strong>
                  </span>
                  <span>·</span>
                  <span>
                    Candidates: <strong className="text-emerald-400">{csifReport.candidateCount}</strong>
                  </span>
                </div>

                {/* 7 Deterministic Agent Cards */}
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-2.5">
                  {csifReport.events.map((ev, i) => (
                    <div
                      key={`${ev.agent}-${i}`}
                      className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800 space-y-1"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-black text-white">{ev.agent}</span>
                        <span
                          className={`text-[10px] font-extrabold ${
                            ev.status === 'PASS' || ev.status === 'APPROVED' || ev.status === 'PAPER_OPENED'
                              ? 'text-emerald-400'
                              : ev.status === 'VETO' || ev.status === 'REJECT'
                              ? 'text-rose-400'
                              : 'text-amber-400'
                          }`}
                        >
                          {ev.status}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-400">{ev.detail}</div>
                    </div>
                  ))}
                </div>

                {/* Qualified CSIF Setups */}
                {csifReport.results.length > 0 && (
                  <div className="space-y-2.5">
                    {csifReport.results.map((res, idx) => (
                      <div
                        key={idx}
                        className="p-3.5 rounded-xl bg-emerald-500/5 border border-emerald-500/30 flex flex-col md:flex-row md:items-center justify-between gap-3"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2 font-black">
                            <span className={res.signal.direction === 'BULLISH' ? 'text-emerald-400' : 'text-rose-400'}>
                              {res.signal.direction} ({res.signal.mode.toUpperCase()})
                            </span>
                            <span>· Score {res.signal.score}/100</span>
                            <span>· R:R 1:{res.signal.riskReward}</span>
                            <span>· CRT {res.signal.crtWindow}</span>
                          </div>
                          <div className="text-[11px] text-slate-300">
                            Entry ₹{res.signal.entryReference} · SL ₹{res.signal.stop} · Target ₹{res.signal.target} · FVG [{res.signal.fvgLow}–{res.signal.fvgHigh}] · {res.signal.zoneType} [{res.signal.zoneLow}–{res.signal.zoneHigh}]
                          </div>
                          <div className="text-[10px] text-slate-400">
                            {res.signal.confirmations.join(' · ')}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className={`font-black ${res.approved ? 'text-emerald-400' : 'text-rose-400'}`}>
                            Guardian: {res.approved ? `APPROVED (${res.recommendedQty} Qty)` : 'VETO'}
                          </div>
                          {!res.approved && (
                            <div className="text-[10px] text-rose-400">{res.vetoReasons.join(', ')}</div>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>

          {csifBtReport && (
            <div className={`${panelClass} p-4 lg:p-5 space-y-3`}>
              <h3 className="text-sm font-black uppercase">
                CSIF 5-Minute Historical Simulation ({csifBtReport.symbol} · {csifBtReport.barCount} bars)
              </h3>
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Trades</div>
                  <div className="font-black text-sm">{csifBtReport.tradeCount}</div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Win Rate</div>
                  <div className="font-black text-sm text-cyan-400">{csifBtReport.winRatePct}%</div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Net PnL</div>
                  <div className={`font-black text-sm ${csifBtReport.netPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {csifBtReport.netPnl >= 0 ? '+' : ''}₹{csifBtReport.netPnl.toLocaleString('en-IN')}
                  </div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Max Drawdown</div>
                  <div className="font-black text-sm text-rose-400">{csifBtReport.maxDrawdownPct}%</div>
                </div>
                <div className="p-3 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                  <div className="text-[10px] text-slate-400">Ending Equity</div>
                  <div className="font-black text-sm">₹{csifBtReport.endingEquity.toLocaleString('en-IN')}</div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 8: 20-AGENT COMMAND CENTER (7 CSIF + 13 NSE DAY TRADER SKILLS)    */}
      {/* ===================================================================== */}
      {activeTab === 'agent-center' && (
        <div className="space-y-5 font-mono text-xs">
          <div className={`${panelClass} p-4 lg:p-5 space-y-4`}>
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
              <div>
                <h2 className="text-base font-black flex items-center gap-2">
                  <Users size={16} className="text-cyan-400" /> 20-Agent Command Center ({agentRoster.total} Components)
                </h2>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  7 Native CSIF Deterministic Agents + 13 NSE Day Trader Specialist Skills (sanT-0/nse-day-trader-skills fusion)
                </p>
              </div>
              <div className="flex items-center gap-3 text-[11px]">
                <span className="text-emerald-400 font-bold">7 CSIF Agents</span>
                <span className="text-slate-500">+</span>
                <span className="text-cyan-400 font-bold">13 NSE Skills</span>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
              {/* Roster Table */}
              <div className="lg:col-span-7 overflow-x-auto rounded-xl border border-slate-800 max-h-[420px]">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-900/90 text-[10px] uppercase text-slate-400 border-b border-slate-800">
                      <th className="py-2 px-3">Component</th>
                      <th className="py-2 px-3">Group</th>
                      <th className="py-2 px-3">Role / Runtime</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800/70 text-[11px]">
                    {agentRoster.csifAgents.map((a) => (
                      <tr key={a.name} className="hover:bg-slate-900/40">
                        <td className="py-2 px-3 font-black text-emerald-400">{a.name}</td>
                        <td className="py-2 px-3 text-slate-300">CSIF Core</td>
                        <td className="py-2 px-3 text-slate-400">{a.runtime}</td>
                      </tr>
                    ))}
                    {agentRoster.nseSkills.map((s) => (
                      <tr
                        key={s.id}
                        onClick={() => setSelectedSkillId(s.id)}
                        className={`cursor-pointer hover:bg-slate-900/60 ${
                          selectedSkillId === s.id ? 'bg-cyan-500/10' : ''
                        }`}
                      >
                        <td className="py-2 px-3 font-bold text-cyan-300">{s.name}</td>
                        <td className="py-2 px-3 text-slate-300">NSE Skill</td>
                        <td className="py-2 px-3 text-slate-400">{s.role}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Interactive NSE Specialist Runner */}
              <div className="lg:col-span-5 space-y-3 p-4 rounded-xl bg-black/5 dark:bg-slate-950 border border-slate-800">
                <h3 className="text-sm font-black uppercase text-cyan-300">Run NSE Specialist Skill</h3>
                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Select Specialist Skill</span>
                  <select
                    value={selectedSkillId}
                    onChange={(e) => setSelectedSkillId(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-900 border border-slate-800"
                  >
                    {NSE_DAY_TRADER_SKILLS.map((sk) => (
                      <option key={sk.id} value={sk.id}>
                        {sk.name} · {sk.id}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-[10px] text-slate-400 uppercase font-bold">Target NSE Ticker</span>
                  <input
                    type="text"
                    value={skillTickerArg}
                    onChange={(e) => setSkillTickerArg(e.target.value)}
                    placeholder="RELIANCE, TCS, INFY, ^NSEI"
                    className="w-full px-3 py-2 rounded-lg bg-black/5 dark:bg-slate-900 border border-slate-800"
                  />
                </label>

                <button
                  onClick={handleExecuteNseSkill}
                  disabled={skillRunning}
                  className="w-full py-2.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-extrabold disabled:opacity-50"
                >
                  {skillRunning ? 'Executing Specialist...' : 'Run Selected Skill'}
                </button>

                {skillError && (
                  <div className="p-2.5 rounded-lg bg-rose-500/10 border border-rose-500/30 text-rose-400">
                    {skillError}
                  </div>
                )}

                {skillResult && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <div className="text-emerald-400 font-bold">
                      [{skillResult.skillName}] Exit {skillResult.exitCode}: {skillResult.summary}
                    </div>
                    <pre className="p-2.5 rounded-lg bg-black/40 border border-slate-800 text-[10px] text-slate-300 overflow-x-auto max-h-[220px]">
                      {JSON.stringify(skillResult.outputJson, null, 2)}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
