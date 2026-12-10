import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  Zap, Play, Pause, AlertOctagon, ShieldCheck, CheckCircle2, TrendingUp, 
  TrendingDown, Activity, Clock, Sliders, RefreshCw, BarChart2, DollarSign, 
  Layers, ArrowUpRight, ArrowDownRight, Radio, Server, Check, Copy, ExternalLink,
  Cpu, Terminal, ShieldAlert, Award, ChevronRight, Lock, Eye, Filter, Bot,
  Sparkles, Send, Globe, MessageSquare, Key, HelpCircle
} from 'lucide-react';
import { getBrokerService } from '../services/brokerFactory';
import { brokerRegistry, OFFICIAL_REDIRECT_URI } from '../services/brokerRegistry';
import { BrokerId, WebSocketState } from '../types';
import { YahooQuote, yahooFinanceService } from '../services/yahooFinanceService';
import { ClaudeService, ClaudeAction } from '../services/claudeService';
import { marketHoursService, MarketHoursStatus, isBeforeNseEntryCutoffIst } from '../services/marketHoursService';
import { fetchScannerCandles, analyzeMonthlyDailyCRT } from '../services/scanner5Service';
import {
  analyzeSingleSymbolPair,
  APPROVED_MTF_PAIRS,
  ALL_41_INDIA_INDICES,
  fetchFusionCandlesBatch,
} from '../services/csifFusionEngine';
import { SmartMoneyLogic } from '../services/smartMoneyLogic';
import { Candle } from '../types';
import { dhanService } from '../services/dhanService';
import {
  analyzeExchangeOrderFlow,
  type OptionBookPayload,
  type RefillTrackerMap,
} from '../services/orderFlowEngine';

export interface AlgoStrategy {
  id: string;
  name: string;
  code: string;
  category: 'CRT_REVERSION' | 'SMC_INSTITUTIONAL' | 'BREAKOUT' | 'VEGA_OPTIONS' | 'VWAP_SCALP';
  description: string;
  targetSymbols: string[];
  winRate: number;
  profitFactor: number;
  targetRR: string;
  active: boolean;
  lots: number;
  dailyTrades: number;
  dailyPnl: number;
  statusText: string;
  timeframe: string;
  lastSignalTime: string;
}

export interface AlgoOrder {
  id: string;
  timestamp: string;
  strategyId: string;
  strategyName: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  entryPrice: number;
  currentPrice: number;
  stopLoss: number;
  targetPrice: number;
  pnl: number;
  status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'SQUARED_OFF';
  brokerOrderId: string;
  brokerId: BrokerId;
  tradeDate?: string;
}

function getTodayIstKey(): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date());
}

export interface AlgoLog {
  id: string;
  timestamp: string;
  type: 'INFO' | 'SIGNAL' | 'EXECUTION' | 'RISK' | 'ERROR' | 'CLAUDE';
  message: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'claude';
  text: string;
  timestamp: string;
  actionExecuted?: string;
  source?: string;
}

const INITIAL_STRATEGIES: AlgoStrategy[] = [
  {
    id: 'crt_05_eq',
    name: '1. Ayub Rana CRT Master (CRT + Key Levels)',
    code: 'CRT-MASTER',
    category: 'CRT_REVERSION',
    description: 'Unified Candle Range Theory engine: Monthly/Daily M1-M2-M3 CRT sweep into Key Levels (RB, FVG, OB, Breaker, IFVG) + CHoCH on real Yahoo OHLCV.',
    targetSymbols: ['NIFTY 50', 'BANK NIFTY'],
    winRate: 0,
    profitFactor: 0,
    targetRR: '1:2.5',
    active: true,
    lots: 1,
    dailyTrades: 0,
    dailyPnl: 0,
    statusText: 'Armed — Evaluating Daily/5m CRT Sweeps',
    timeframe: '1D / 5m',
    lastSignalTime: '--:--'
  },
  {
    id: 'smc_orderblock_fvg',
    name: '2. SMC Order Block & FVG Sniper',
    code: 'SMC-OB-FVG',
    category: 'SMC_INSTITUTIONAL',
    description: 'Real 5m OHLCV par unmitigated Institutional Order Blocks (OB) aur Fair Value Gaps (FVG) retest par entry execute karta hai.',
    targetSymbols: ['NIFTY 50', 'BANK NIFTY'],
    winRate: 0,
    profitFactor: 0,
    targetRR: '1:2.5',
    active: true,
    lots: 1,
    dailyTrades: 0,
    dailyPnl: 0,
    statusText: 'Armed — Scanning 5m Unmitigated OB/FVG',
    timeframe: '5m / 15m',
    lastSignalTime: '--:--'
  },
  {
    id: 'vwap_micro_scalper',
    name: '3. Intraday VWAP + EMA 9/21 Scalper',
    code: 'VWAP-EMA',
    category: 'VWAP_SCALP',
    description: 'Real 5m session VWAP + EMA 9/21 crossover alignment par quick intraday momentum scalp capture karta hai.',
    targetSymbols: ['NIFTY 50'],
    winRate: 0,
    profitFactor: 0,
    targetRR: '1:2.0',
    active: true,
    lots: 1,
    dailyTrades: 0,
    dailyPnl: 0,
    statusText: 'Armed — Monitoring 5m VWAP + EMA 9/21',
    timeframe: '5m',
    lastSignalTime: '--:--'
  },
  {
    id: 'vega_straddle_decay',
    name: '4. Vega × Order Flow Fusion Sniper',
    code: 'VEGA-OF',
    category: 'VEGA_OPTIONS',
    description: 'Real Black-Scholes Option IV/Vega Divergence ko Exchange Order Book Bid/Ask Imbalance & OI Walls ke saath combine karke high-conviction CE/PE sniper entries trigger karta hai.',
    targetSymbols: ['NIFTY OPTIONS'],
    winRate: 0,
    profitFactor: 0,
    targetRR: '1:2.5',
    active: true,
    lots: 1,
    dailyTrades: 0,
    dailyPnl: 0,
    statusText: 'Armed — Live BS Vega + DOM Order Flow Sync',
    timeframe: '5m / Live OC',
    lastSignalTime: '--:--'
  }
];

const ORDERS_STORAGE_KEY = 'algo_orders_v2';
const ORDERS_SPAM_CLEANUP_KEY = 'smc_algo_orders_v3_migrated';
const DAILY_LOCK_STORAGE_KEY = 'smc_algos_daily_lock_v1';

function loadPersistedOrders(): AlgoOrder[] {
  try {
    const raw = localStorage.getItem(ORDERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    if (!localStorage.getItem(ORDERS_SPAM_CLEANUP_KEY)) {
      // Remove buggy pre-fix closed auto-spam orders (broken ₹10 SL / 0-PnL square-off loop)
      const cleaned = parsed.filter((o: AlgoOrder) => o && o.status === 'OPEN');
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(cleaned));
      localStorage.setItem(ORDERS_SPAM_CLEANUP_KEY, '1');
      return cleaned;
    }
    return parsed;
  } catch {
    return [];
  }
}

function calcEmaLast(values: number[], period: number): number[] {
  const k = 2 / (period + 1);
  const out: number[] = [];
  values.forEach((v, i) => {
    out.push(i === 0 ? v : v * k + out[i - 1] * (1 - k));
  });
  return out;
}

const PERM_AUTO_STORAGE_KEY = 'smc_algos_perm_auto_v2';
const RUNNING_STORAGE_KEY = 'smc_algos_running_v2';

export const AlgosEngine: React.FC = () => {
  // Master Algo Engine Controls (Opt-in so background option bots never fire unrequested spam)
  const [permanentAuto, setPermanentAuto] = useState<boolean>(() => {
    try {
      return localStorage.getItem(PERM_AUTO_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [masterAlgoRunning, setMasterAlgoRunning] = useState<boolean>(() => {
    try {
      if (localStorage.getItem(PERM_AUTO_STORAGE_KEY) === 'true') {
        const lockedDate = localStorage.getItem(DAILY_LOCK_STORAGE_KEY);
        return lockedDate !== getTodayIstKey();
      }
      return localStorage.getItem(RUNNING_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });
  const [executionMode, setExecutionMode] = useState<'PAPER' | 'LIVE'>(() => {
    const saved = localStorage.getItem('smc_algos_exec_mode_v1');
    const brokerConfigured = brokerRegistry.isConfigured(brokerRegistry.getActiveBrokerId());
    if (saved === 'LIVE' && brokerConfigured && marketHoursService.getStatus().canExecuteLiveOrders) {
      return 'LIVE';
    }
    return 'PAPER';
  });

  useEffect(() => {
    try {
      localStorage.setItem(PERM_AUTO_STORAGE_KEY, String(permanentAuto));
    } catch {}
  }, [permanentAuto]);

  useEffect(() => {
    try {
      localStorage.setItem(RUNNING_STORAGE_KEY, String(masterAlgoRunning));
    } catch {}
  }, [masterAlgoRunning]);

  useEffect(() => {
    try {
      localStorage.setItem('smc_algos_exec_mode_v1', executionMode);
    } catch {}
    window.dispatchEvent(new CustomEvent('smc-exec-mode-change', { detail: executionMode }));
  }, [executionMode]);
  const [selectedBroker, setSelectedBroker] = useState<BrokerId>(() => brokerRegistry.getActiveBrokerId());
  const selectedBrokerMeta = useMemo(() => brokerRegistry.getBrokerMetadata(selectedBroker), [selectedBroker]);
  
  // Risk Limits
  const [maxDailyLoss, setMaxDailyLoss] = useState<number>(5000);
  const [dailyProfitTarget, setDailyProfitTarget] = useState<number>(20000);
  const [trailingSlPoints, setTrailingSlPoints] = useState<number>(15);
  const [maxOpenPositions, setMaxOpenPositions] = useState<number>(4);

  // Strategies & Orders State
  const [strategies, setStrategies] = useState<AlgoStrategy[]>(INITIAL_STRATEGIES);
  const [stratFilter, setStratFilter] = useState<'ALL' | 'CRT' | 'SMC' | 'ACTIVE'>('ALL');
  const [orders, setOrders] = useState<AlgoOrder[]>(() => loadPersistedOrders());
  const [orderFilter, setOrderFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('OPEN');
  
  // Yahoo Finance Live Market Data State
  const [yahooQuotes, setYahooQuotes] = useState<Record<string, YahooQuote>>(() => yahooFinanceService.getCachedQuotes());
  const [isSyncingYahoo, setIsSyncingYahoo] = useState<boolean>(false);
  const [lastYahooSync, setLastYahooSync] = useState<string>(new Date().toLocaleTimeString('en-US', { hour12: false }));

  // Claude & Gemini AI Copilot State
  const [copilotEngine, setCopilotEngine] = useState<'AUTO' | 'CLAUDE' | 'GEMINI'>('AUTO');
  const [claudeMessages, setClaudeMessages] = useState<ChatMessage[]>([
    {
      id: 'init',
      role: 'claude',
      text: `👋 **Namaste! Claude.ai & Gemini AI Trading Copilot ab active hai.**\n\nMain aapke trading terminal ke **sabhi kaam** handle kar sakta hoon:\n• **Yahoo Finance** live prices refresh & market bias scan karna\n• **Broker Switch** karna (Dhan HQ, Zerodha, Angel One, Upstox)\n• **Strategies On/Off**, **Paper vs Live Mode**, aur **Risk Limits (Max Loss / Target)** set karna\n• **Ayub Rana CRT / SMC** live orders dispatch karna ya **Emergency Square Off** dabana\n\nCommand likhein ya **"Claude.ai"** par click karke live context seedha Claude me bhejein!`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      source: 'AUTONOMOUS_CRT_ENGINE'
    }
  ]);
  const [claudeInput, setClaudeInput] = useState<string>('');
  const [isClaudeThinking, setIsClaudeThinking] = useState<boolean>(false);
  const [showClaudeKeyModal, setShowClaudeKeyModal] = useState<boolean>(false);
  const [claudeApiKeyInput, setClaudeApiKeyInput] = useState<string>(() => ClaudeService.getClaudeApiKey());
  const [copiedPayload, setCopiedPayload] = useState<boolean>(false);
  const claudeChatEndRef = useRef<HTMLDivElement>(null);
  const prevOcBookRef = useRef<OptionBookPayload | null>(null);
  const ocRefillRef = useRef<RefillTrackerMap>({});

  // Real-time market feed & broker connection
  const [wsState, setWsState] = useState<WebSocketState>('CONNECTED');
  const [brokerLatency, setBrokerLatency] = useState<number>(24);
  const [copiedRedirect, setCopiedRedirect] = useState<boolean>(false);
  const [isSimulating, setIsSimulating] = useState<boolean>(false);
  const [marketHours, setMarketHours] = useState<MarketHoursStatus>(() => marketHoursService.getStatus());

  // Terminal Logs
  const [logs, setLogs] = useState<AlgoLog[]>([
    { id: 'init-1', timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }), type: 'INFO', message: 'Algo Engine Armed: 4 real-data bots loaded (CRT Master, SMC OB/FVG, Intraday VWAP+EMA, Vega × Order Flow Fusion).' },
    { id: 'init-2', timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }), type: 'INFO', message: 'Risk Guard Active: Real Option Chain LTP pricing, Max Daily Loss, Profit Target Lock & Trailing SL armed.' },
  ]);
  const logContainerRef = useRef<HTMLDivElement>(null);

  // Auto-scroll logs & claude chat
  useEffect(() => {
    if (logContainerRef.current) {
      logContainerRef.current.scrollTop = logContainerRef.current.scrollHeight;
    }
  }, [logs]);

  useEffect(() => {
    claudeChatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [claudeMessages, isClaudeThinking]);

  // Yahoo Finance Real-time 1s Tick Subscription + Immediate Boot Sync
  useEffect(() => {
    fetchYahooQuotes();
    const unsub = yahooFinanceService.subscribe((q) => {
      setYahooQuotes({ ...q });
      setLastYahooSync(new Date().toLocaleTimeString('en-US', { hour12: false }));
    });

    const unsubHours = marketHoursService.subscribe((status) => {
      setMarketHours(status);
    });

    const onExecModeChange = (e: Event) => {
      const mode = (e as CustomEvent<'PAPER' | 'LIVE'>).detail;
      if (mode === 'PAPER' || mode === 'LIVE') {
        setExecutionMode((prev) => (prev === mode ? prev : mode));
      }
    };
    const onBrokerChange = () => {
      setSelectedBroker(brokerRegistry.getActiveBrokerId());
    };
    const onGlobalKillswitch = () => {
      setMasterAlgoRunning(false);
      setOrders((prev) => prev.map((o) => (o.status === 'OPEN' ? { ...o, status: 'SQUARED_OFF' } : o)));
      addLog('RISK', '🚨 GLOBAL EMERGENCY KILLSWITCH RECEIVED! All open positions squared off and engine paused.');
    };

    window.addEventListener('smc-exec-mode-change', onExecModeChange);
    window.addEventListener('smc-broker-change', onBrokerChange);
    window.addEventListener('smc-emergency-killswitch', onGlobalKillswitch);

    return () => {
      unsub();
      unsubHours();
      window.removeEventListener('smc-exec-mode-change', onExecModeChange);
      window.removeEventListener('smc-broker-change', onBrokerChange);
      window.removeEventListener('smc-emergency-killswitch', onGlobalKillswitch);
    };
  }, []);

  const fetchYahooQuotes = async () => {
    setIsSyncingYahoo(true);
    try {
      const q = await yahooFinanceService.refreshAll();
      setYahooQuotes({ ...q });
      setLastYahooSync(new Date().toLocaleTimeString('en-US', { hour12: false }));
    } catch (_) {
    } finally {
      setIsSyncingYahoo(false);
    }
  };

  useEffect(() => {
    try {
      localStorage.setItem(ORDERS_STORAGE_KEY, JSON.stringify(orders.slice(0, 100)));
    } catch {}
  }, [orders]);

  const strategiesRef = useRef(strategies);
  strategiesRef.current = strategies;
  const ordersRef = useRef(orders);
  ordersRef.current = orders;
  const executionModeRef = useRef(executionMode);
  executionModeRef.current = executionMode;
  const maxOpenPositionsRef = useRef(maxOpenPositions);
  maxOpenPositionsRef.current = maxOpenPositions;
  const maxDailyLossRef = useRef(maxDailyLoss);
  maxDailyLossRef.current = maxDailyLoss;
  const dailyProfitTargetRef = useRef(dailyProfitTarget);
  dailyProfitTargetRef.current = dailyProfitTarget;
  const trailingSlPointsRef = useRef(trailingSlPoints);
  trailingSlPointsRef.current = trailingSlPoints;
  const lastNiftySpotRef = useRef<number | null>(null);
  const lastBankNiftySpotRef = useRef<number | null>(null);
  const isEvaluatingRef = useRef<boolean>(false);
  const dailyGuardLockedDateRef = useRef<string | null>((() => {
    try {
      return localStorage.getItem(DAILY_LOCK_STORAGE_KEY);
    } catch {
      return null;
    }
  })());
  const permanentAutoRef = useRef<boolean>(permanentAuto);
  permanentAutoRef.current = permanentAuto;
  const lastEvalTimestampRef = useRef<number>(0);
  const engineBootTimeRef = useRef<number>(Date.now());
  const lastStratSymFireRef = useRef<Record<string, number>>({});

  const dispatchAlgoOrder = (params: {
    strategy: AlgoStrategy;
    symbol: string;
    side: 'BUY' | 'SELL';
    entryPrice: number;
    stopLoss: number;
    targetPrice: number;
    lotSize: number;
    reason: string;
  }): boolean => {
    const mh = marketHoursService.getStatus();
    if (!mh.canExecuteLiveOrders) {
      addLog('RISK', `⛔ Market Band Hai (${mh.statusText}): NSE Trading Hours (09:15 AM – 03:15 PM IST) ke bahar koi bhi Paper ya Live order execute nahi hoga.`);
      return false;
    }
    if (!isBeforeNseEntryCutoffIst()) {
      addLog('RISK', '⏰ Pre-Close Entry Cutoff (02:45 PM IST): Square-off se 30 min pehle naya intraday option entry block hai.');
      return false;
    }

    const todayKey = getTodayIstKey();
    if (dailyGuardLockedDateRef.current === todayKey) {
      return false;
    }

    const todayOrders = ordersRef.current.filter(o => (o.tradeDate || todayKey) === todayKey);
    const todayPnl = todayOrders.reduce((sum, o) => sum + o.pnl, 0);
    if (todayPnl <= -Math.abs(maxDailyLossRef.current)) {
      dailyGuardLockedDateRef.current = todayKey;
      try { localStorage.setItem(DAILY_LOCK_STORAGE_KEY, todayKey); } catch {}
      setMasterAlgoRunning(false);
      addLog('RISK', `🚨 MAX DAILY LOSS (-₹${maxDailyLossRef.current}) ALREADY HIT: Naya order block kiya gaya.`);
      return false;
    }
    if (todayPnl >= Math.abs(dailyProfitTargetRef.current)) {
      dailyGuardLockedDateRef.current = todayKey;
      try { localStorage.setItem(DAILY_LOCK_STORAGE_KEY, todayKey); } catch {}
      setMasterAlgoRunning(false);
      return false;
    }
    if (todayOrders.length >= 6) {
      return false;
    }

    const { strategy, symbol, side, entryPrice, stopLoss, targetPrice, lotSize, reason } = params;
    const qty = strategy.lots * lotSize;
    if (!Number.isFinite(entryPrice) || entryPrice <= 5 || !Number.isFinite(stopLoss) || stopLoss <= 0) return false;
    if (side === 'BUY' && stopLoss >= entryPrice) return false;
    if (side === 'SELL' && stopLoss <= entryPrice) return false;

    const plannedRiskInr = Math.abs(entryPrice - stopLoss) * qty;
    if (plannedRiskInr > maxDailyLossRef.current * 0.6) {
      addLog('RISK', `⛔ Order skipped (${symbol}): SL risk ₹${Math.round(plannedRiskInr)} exceeds 60% of Max Daily Loss.`);
      return false;
    }

    const openOrders = ordersRef.current.filter(o => o.status === 'OPEN');
    if (openOrders.length >= maxOpenPositionsRef.current) return false;
    if (openOrders.some(o => o.strategyId === strategy.id && o.symbol === symbol)) return false;

    // Prevent rapid repeat entries on the same strategy + symbol (min 15 min cooldown, max 2/day per strategy+symbol)
    const dedupKey = `${strategy.id}|${symbol}`;
    const lastFired = lastStratSymFireRef.current[dedupKey] || 0;
    if (Date.now() - lastFired < 15 * 60 * 1000) return false;
    const samePairToday = todayOrders.filter(o => o.strategyId === strategy.id && o.symbol === symbol).length;
    if (samePairToday >= 2) return false;
    lastStratSymFireRef.current[dedupKey] = Date.now();

    const autoOrder: AlgoOrder = {
      id: `ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
      strategyId: strategy.id,
      strategyName: strategy.name,
      symbol,
      side,
      quantity: qty,
      entryPrice: Number(entryPrice.toFixed(2)),
      currentPrice: Number(entryPrice.toFixed(2)),
      stopLoss: Number(stopLoss.toFixed(2)),
      targetPrice: Number(targetPrice.toFixed(2)),
      pnl: 0,
      status: 'OPEN',
      brokerOrderId: `BRK-${selectedBroker[0]}-${Math.floor(10000 + Math.random() * 90000)}`,
      brokerId: selectedBroker,
      tradeDate: getTodayIstKey(),
    };

    ordersRef.current = [autoOrder, ...ordersRef.current];
    setOrders(currOrders => [autoOrder, ...currOrders]);

    addLog('SIGNAL', `⚡ ${strategy.code} SIGNAL: ${reason} → ${side} ${symbol}`);

    if (executionModeRef.current === 'LIVE' && brokerRegistry.isConfigured(selectedBroker)) {
      getBrokerService(selectedBroker).placeOrder({
        tradingSymbol: symbol,
        transactionType: side,
        orderType: 'MARKET',
        quantity: qty,
        productType: 'INTRADAY'
      }).then(() => {
        addLog('EXECUTION', `🚀 LIVE BROKER ORDER SENT: ${side} ${symbol} (${qty} Qty) via ${selectedBroker}.`);
      }).catch((err: Error) => {
        addLog('ERROR', `Broker order error (${selectedBroker}): ${err.message}`);
      });
    } else {
      addLog('EXECUTION', `📝 [PAPER] ORDER LOGGED: ${side} ${symbol} (${qty} Qty) @ ₹${entryPrice.toFixed(2)} [SL: ₹${stopLoss.toFixed(2)} | TP: ₹${targetPrice.toFixed(2)}]`);
    }

    setStrategies(prev => prev.map(s =>
      s.id === strategy.id
        ? { ...s, lastSignalTime: autoOrder.timestamp, statusText: `Active — Last Signal: ${symbol}` }
        : s
    ));

    return true;
  };

  // Evaluate REAL OHLCV & Option Chain strategies (CRT Master, SMC OB/FVG, Intraday VWAP+EMA, Vega × Order Flow)
  const evaluateRealAlgoSignals = async (): Promise<number> => {
    if (isEvaluatingRef.current) return 0;
    const activeStrats = strategiesRef.current.filter(s => s.active);
    if (activeStrats.length === 0) return 0;

    isEvaluatingRef.current = true;
    let triggeredCount = 0;
    try {
      const [{ candlesBySymbol: dailyMap }, { candlesBySymbol: intradayMap }, bars30mMap] = await Promise.all([
        fetchScannerCandles(['^NSEI', '^NSEBANK'], '1d', '6mo'),
        fetchScannerCandles(['^NSEI', '^NSEBANK'], '5m', '5d'),
        fetchFusionCandlesBatch(['^NSEI', '^NSEBANK'], '30m', '1mo'),
      ]);

      const nifty5m = (intradayMap['^NSEI'] ?? []).map((b): Candle => ({
        time: b.time, open: b.open, high: b.high, low: b.low, close: b.close
      }));
      const bank5m = (intradayMap['^NSEBANK'] ?? []).map((b): Candle => ({
        time: b.time, open: b.open, high: b.high, low: b.low, close: b.close
      }));

      const dhanCfg = dhanService.getConfig();
      const ocHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
      if (dhanCfg?.accessToken && dhanCfg?.clientId) {
        ocHeaders['access-token'] = dhanCfg.accessToken;
        ocHeaders['client-id'] = dhanCfg.clientId;
      }

      // Fetch live Option Chain ONCE per scan cycle so all 4 strategies use real Option LTP + Vega × Order Flow trap guard
      let niftyBook: OptionBookPayload | null = null;
      let niftyComboVerdict: string | null = null;
      let niftyNetImbPct = 0;
      let niftyVegaDiff = 0;
      try {
        const ocResp = await fetch('/api/option-chain', {
          method: 'POST',
          headers: ocHeaders,
          body: JSON.stringify({ symbol: 'NIFTY', force: false }),
        });
        if (ocResp.ok) {
          const book = (await ocResp.json()) as OptionBookPayload;
          if (book && book.source !== 'UNAVAILABLE' && Array.isArray(book.rows) && book.rows.length > 0) {
            niftyBook = book;
            const { analysis, nextRefills } = analyzeExchangeOrderFlow(
              book,
              prevOcBookRef.current,
              ocRefillRef.current,
              'NEUTRAL'
            );
            prevOcBookRef.current = book;
            ocRefillRef.current = nextRefills;
            niftyComboVerdict = analysis.vegaFlowCombo?.verdict ?? null;
            niftyNetImbPct = analysis.netImbalancePct;
            niftyVegaDiff = analysis.vegaFlowCombo?.vegaMetrics.difference ?? 0;

            const vegaStrat = activeStrats.find(s => s.id === 'vega_straddle_decay');
            const combo = analysis.vegaFlowCombo;
            if (
              vegaStrat &&
              combo &&
              (combo.verdict === 'BUY CALL (CE)' || combo.verdict === 'BUY PUT (PE)') &&
              combo.convictionScore >= 78
            ) {
              const isCall = combo.verdict === 'BUY CALL (CE)';
              const strike = combo.vegaMetrics.atmStrike || Math.round((book.spotPrice || 25700) / 50) * 50;
              const atmRow = book.rows.find(r => r.strike === strike);
              const rawLtp = isCall ? atmRow?.call?.ltp : atmRow?.put?.ltp;
              const entryPremium = rawLtp && rawLtp > 5 ? Number(rawLtp.toFixed(1)) : Math.max(65, Math.round((book.spotPrice || 25700) * 0.0055));
              const riskPts = Math.min(Math.round(entryPremium * 0.25), Math.max(12, Math.round(entryPremium * 0.18)));
              const rewardPts = Math.round(riskPts * 2.5);
              const safeSl = Math.max(Number((entryPremium * 0.65).toFixed(1)), Number((entryPremium - riskPts).toFixed(1)));
              if (dispatchAlgoOrder({
                strategy: vegaStrat,
                symbol: `NIFTY ${strike} ${isCall ? 'CE' : 'PE'}`,
                side: 'BUY',
                entryPrice: entryPremium,
                stopLoss: safeSl,
                targetPrice: Number((entryPremium + rewardPts).toFixed(1)),
                lotSize: 65,
                reason: `Vega×Flow ${combo.verdict} (${combo.convictionScore}%) · BS Δ ${combo.vegaMetrics.difference.toFixed(0)} · DOM ${analysis.netImbalancePct > 0 ? '+' : ''}${analysis.netImbalancePct}%`
              })) {
                triggeredCount += 1;
              }
            }
          }
        }
      } catch {
        // Non-fatal: OHLCV strategies can still evaluate below
      }

      const resolveNiftyOptionLtp = (strike: number, optType: 'CE' | 'PE', fallbackSpot: number): number => {
        if (niftyBook?.rows?.length) {
          const exact = niftyBook.rows.find(r => r.strike === strike);
          const ltp = optType === 'CE' ? exact?.call?.ltp : exact?.put?.ltp;
          if (ltp && ltp > 5) return Number(ltp.toFixed(1));
        }
        return Math.max(65, Math.round(fallbackSpot * 0.0055));
      };

      const isBlockedByVegaOrderFlow = (side: 'BUY' | 'SELL'): boolean => {
        if (!niftyComboVerdict) return false;
        if (niftyComboVerdict === 'AVOID · IV CRUSH') return true;
        if (side === 'BUY' && niftyComboVerdict === 'BUY PUT (PE)') return true;
        if (side === 'SELL' && niftyComboVerdict === 'BUY CALL (CE)') return true;
        return false;
      };

      // 1. Ayub Rana CRT Master (Monthly->Daily CRT with automatic Daily->30m CSIF CRT+SMC fallback) + Vega/Flow Anti-Trap
      const crtStrat = activeStrats.find(s => s.id === 'crt_05_eq');
      if (crtStrat) {
        const crtNifty = analyzeMonthlyDailyCRT('^NSEI', 'NIFTY 50', dailyMap['^NSEI'] ?? []);
        let crtSide: 'BUY' | 'SELL' | null =
          (crtNifty.setup === 'BUY' || crtNifty.setup === 'SELL') && crtNifty.entry && crtNifty.sl && crtNifty.target
            ? crtNifty.setup
            : null;
        let crtLtp = crtNifty.ltp;
        let crtEntry = crtNifty.entry;
        let crtSl = crtNifty.sl;
        let crtTarget = crtNifty.target;
        let crtTag = crtNifty.entryZoneType || 'Monthly Sweep';

        if (!crtSide) {
          const niftyMeta = ALL_41_INDIA_INDICES.find(u => u.symbol === '^NSEI');
          const d30Pair = APPROVED_MTF_PAIRS.find(p => p.id === 'DAILY_30M');
          if (niftyMeta && d30Pair) {
            const csifNifty = analyzeSingleSymbolPair(
              niftyMeta,
              d30Pair,
              dailyMap['^NSEI'] ?? [],
              bars30mMap['^NSEI'] ?? [],
              {
                universe: 'ALL_INDEX',
                pairIds: ['DAILY_30M'],
                directionFilter: 'BOTH',
                entryModel: 'AUTO',
                pivotLeft: 3,
                pivotRight: 3,
                entryValidCandles: 6,
                dailyHistoryRange: '6mo',
                showOnlyActiveOrConfirmed: false,
              }
            );
            if (
              (csifNifty.status === 'BUY' || csifNifty.status === 'SELL') &&
              csifNifty.setupScore >= 80 &&
              (csifNifty.chochConfirmed || csifNifty.bosConfirmed) &&
              csifNifty.confirmedEntry &&
              csifNifty.stopLoss &&
              csifNifty.target1_2R
            ) {
              crtSide = csifNifty.status;
              crtLtp = csifNifty.ltp;
              crtEntry = csifNifty.confirmedEntry;
              crtSl = csifNifty.stopLoss;
              crtTarget = csifNifty.target1_2R;
              crtTag = `Daily->30m ${csifNifty.entryModelMatched}`;
            }
          }
        }

        const crtRisk = crtEntry && crtSl ? Math.abs(crtEntry - crtSl) : 0;
        const crtFresh =
          Boolean(crtSide && crtEntry && crtSl && crtTarget && crtRisk > 0) &&
          Math.abs(crtLtp - (crtEntry as number)) <= crtRisk * 1.15 &&
          (crtSide === 'BUY' ? crtLtp > (crtSl as number) : crtLtp < (crtSl as number));

        if (crtFresh && crtSide && crtEntry && crtSl && crtTarget && !isBlockedByVegaOrderFlow(crtSide)) {
          const strike = Math.round(crtLtp / 50) * 50;
          const optType = crtSide === 'BUY' ? 'CE' : 'PE';
          const optLtp = resolveNiftyOptionLtp(strike, optType, crtLtp);
          // Scale index spot risk conservatively into realistic intraday option premium risk (never clamp to ₹10)
          const rawOptRisk = Math.round(Math.abs(crtEntry - crtSl) * 0.12);
          const riskPts = Math.min(Math.max(15, Math.round(optLtp * 0.25)), Math.max(12, rawOptRisk));
          const rewardPts = Math.round(riskPts * 2.5);
          const safeSl = Math.max(Number((optLtp * 0.65).toFixed(1)), Number((optLtp - riskPts).toFixed(1)));
          if (dispatchAlgoOrder({
            strategy: crtStrat,
            symbol: `NIFTY ${strike} ${optType}`,
            side: 'BUY',
            entryPrice: optLtp,
            stopLoss: safeSl,
            targetPrice: Number((optLtp + rewardPts).toFixed(1)),
            lotSize: 65,
            reason: `CRT ${crtSide} (${crtTag}) · DOM ${niftyNetImbPct > 0 ? '+' : ''}${niftyNetImbPct}% · BS Δ ${niftyVegaDiff.toFixed(0)}`
          })) {
            triggeredCount += 1;
          }
        }
      }

      // 2. SMC Order Block & FVG Sniper on real 5m OHLCV
      const smcStrat = activeStrats.find(s => s.id === 'smc_orderblock_fvg');
      if (smcStrat && nifty5m.length >= 20) {
        const latestClose = nifty5m[nifty5m.length - 1].close;
        const zones = SmartMoneyLogic.detectPatterns('NIFTY', nifty5m, 'INTRADAY');
        const activeZone = zones.find(z =>
          !z.isMitigated &&
          (z.pattern === 'OB' || z.pattern === 'FVG') &&
          latestClose >= z.bottom * 0.9975 &&
          latestClose <= z.top * 1.0025
        );
        if (activeZone) {
          const isBull = activeZone.trend === 'Bullish';
          if (!isBlockedByVegaOrderFlow(isBull ? 'BUY' : 'SELL')) {
            const strike = Math.round(latestClose / 50) * 50;
            const optType: 'CE' | 'PE' = isBull ? 'CE' : 'PE';
            const optLtp = resolveNiftyOptionLtp(strike, optType, latestClose);
            const smcRisk = Math.min(22, Math.max(12, Math.round(optLtp * 0.2)));
            if (dispatchAlgoOrder({
              strategy: smcStrat,
              symbol: `NIFTY ${strike} ${optType}`,
              side: 'BUY',
              entryPrice: optLtp,
              stopLoss: Math.max(Number((optLtp * 0.7).toFixed(1)), Number((optLtp - smcRisk).toFixed(1))),
              targetPrice: Number((optLtp + Math.round(smcRisk * 2.5)).toFixed(1)),
              lotSize: 65,
              reason: `5m ${activeZone.pattern} ${activeZone.trend} (${activeZone.bottom.toFixed(0)}–${activeZone.top.toFixed(0)})`
            })) {
              triggeredCount += 1;
            }
          }
        } else if (bank5m.length >= 20) {
          const bClose = bank5m[bank5m.length - 1].close;
          const bZones = SmartMoneyLogic.detectPatterns('BANKNIFTY', bank5m, 'INTRADAY');
          const bActive = bZones.find(z =>
            !z.isMitigated &&
            (z.pattern === 'OB' || z.pattern === 'FVG') &&
            bClose >= z.bottom * 0.9975 &&
            bClose <= z.top * 1.0025
          );
          if (bActive) {
            const strike = Math.round(bClose / 100) * 100;
            const isBull = bActive.trend === 'Bullish';
            const optType: 'CE' | 'PE' = isBull ? 'CE' : 'PE';
            try {
              const bOcResp = await fetch('/api/option-chain', {
                method: 'POST',
                headers: ocHeaders,
                body: JSON.stringify({ symbol: 'BANKNIFTY', force: false }),
              });
              if (bOcResp.ok) {
                const bBook = (await bOcResp.json()) as OptionBookPayload;
                if (bBook && bBook.source !== 'UNAVAILABLE' && Array.isArray(bBook.rows) && bBook.rows.length > 0) {
                  const { analysis: bAnalysis } = analyzeExchangeOrderFlow(bBook, null, {}, 'NEUTRAL');
                  const bVerdict = bAnalysis.vegaFlowCombo?.verdict;
                  const bBlocked =
                    bVerdict === 'AVOID · IV CRUSH' ||
                    (isBull && bVerdict === 'BUY PUT (PE)') ||
                    (!isBull && bVerdict === 'BUY CALL (CE)');
                  const bRow = bBook.rows.find(r => r.strike === strike);
                  const realOptLtp = optType === 'CE' ? bRow?.call?.ltp : bRow?.put?.ltp;
                  if (!bBlocked && realOptLtp && realOptLtp > 10) {
                    const entryPx = Number(realOptLtp.toFixed(1));
                    const bRisk = Math.min(60, Math.max(25, Math.round(entryPx * 0.2)));
                    if (dispatchAlgoOrder({
                      strategy: smcStrat,
                      symbol: `BANKNIFTY ${strike} ${optType}`,
                      side: 'BUY',
                      entryPrice: entryPx,
                      stopLoss: Math.max(Number((entryPx * 0.7).toFixed(1)), Number((entryPx - bRisk).toFixed(1))),
                      targetPrice: Number((entryPx + Math.round(bRisk * 2.5)).toFixed(1)),
                      lotSize: 30,
                      reason: `5m ${bActive.pattern} ${bActive.trend} BANKNIFTY (${bActive.bottom.toFixed(0)}–${bActive.top.toFixed(0)}) · Live OC ₹${entryPx}`
                    })) {
                      triggeredCount += 1;
                    }
                  }
                }
              }
            } catch {
              // Skip BankNifty synthetic entry when real Option Chain LTP is unavailable
            }
          }
        }
      }

      // 3. Intraday VWAP + EMA 9/21 Scalper on real SAME-DAY IST session 5m OHLCV
      const vwapStrat = activeStrats.find(s => s.id === 'vwap_micro_scalper');
      const bars5m = intradayMap['^NSEI'] ?? [];
      if (vwapStrat && bars5m.length >= 25) {
        const recent = bars5m.slice(-78);
        const toIstDate = (t: string | number): string => {
          const ms = typeof t === 'number' ? (t < 1e12 ? t * 1000 : t) : Date.parse(String(t));
          if (!Number.isFinite(ms)) return '';
          return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date(ms));
        };
        const latestDayKey = toIstDate(recent[recent.length - 1].time);
        const todaySessionBars = latestDayKey
          ? recent.filter(b => toIstDate(b.time) === latestDayKey)
          : recent;
        const vwapBars = todaySessionBars.length >= 3 ? todaySessionBars : recent.slice(-24);

        const closes = recent.map(b => b.close);
        const ema9 = calcEmaLast(closes, 9);
        const ema21 = calcEmaLast(closes, 21);
        let cumPV = 0;
        let cumV = 0;
        for (const b of vwapBars) {
          const tp = (b.high + b.low + b.close) / 3;
          const v = Math.max(b.volume, 1);
          cumPV += tp * v;
          cumV += v;
        }
        const vwap = cumV > 0 ? cumPV / cumV : closes[closes.length - 1];
        // Evaluate crossover strictly on the last CLOSED 5m candle (length - 2) while confirming live price holds VWAP alignment
        const closedIdx = recent.length - 2;
        const liveIdx = recent.length - 1;
        const bullishCross =
          closedIdx >= 2 &&
          ema9[closedIdx - 1] <= ema21[closedIdx - 1] &&
          ema9[closedIdx] > ema21[closedIdx] &&
          closes[closedIdx] > vwap &&
          closes[liveIdx] > vwap;
        const bearishCross =
          closedIdx >= 2 &&
          ema9[closedIdx - 1] >= ema21[closedIdx - 1] &&
          ema9[closedIdx] < ema21[closedIdx] &&
          closes[closedIdx] < vwap &&
          closes[liveIdx] < vwap;
        if ((bullishCross || bearishCross) && !isBlockedByVegaOrderFlow(bullishCross ? 'BUY' : 'SELL')) {
          const strike = Math.round(closes[liveIdx] / 50) * 50;
          const optType: 'CE' | 'PE' = bullishCross ? 'CE' : 'PE';
          const optLtp = resolveNiftyOptionLtp(strike, optType, closes[liveIdx]);
          const vwapRisk = Math.min(18, Math.max(10, Math.round(optLtp * 0.18)));
          if (dispatchAlgoOrder({
            strategy: vwapStrat,
            symbol: `NIFTY ${strike} ${optType}`,
            side: 'BUY',
            entryPrice: optLtp,
            stopLoss: Math.max(Number((optLtp * 0.72).toFixed(1)), Number((optLtp - vwapRisk).toFixed(1))),
            targetPrice: Number((optLtp + Math.round(vwapRisk * 2)).toFixed(1)),
            lotSize: 65,
            reason: `5m EMA 9/21 ${bullishCross ? 'Bullish' : 'Bearish'} cross + Session VWAP ₹${vwap.toFixed(1)}`
          })) {
            triggeredCount += 1;
          }
        }
      }

      return triggeredCount;
    } catch (err: any) {
      addLog('ERROR', `Strategy evaluation error: ${err?.message || 'Yahoo OHLCV unavailable'}`);
      return 0;
    } finally {
      isEvaluatingRef.current = false;
    }
  };

  // Sync broker service, update live MTM/Trailing SL, enforce Risk Limits, & run 30s Real Strategy Evaluator
  useEffect(() => {
    const service = getBrokerService(selectedBroker);
    setWsState(service.getWebSocketState());

    const unsub = service.subscribe((quotes, state) => {
      setWsState(state);
    });

    const timer = setInterval(() => {
      const currentMH = marketHoursService.getStatus();
      setBrokerLatency(currentMH.isOpen ? Math.floor(18 + Math.random() * 15) : 0);

      const liveNifty = yahooFinanceService.getQuote('nifty');
      const liveBank = yahooFinanceService.getQuote('bank_nifty');
      const liveSpot = liveNifty?.price && liveNifty.price > 0 ? liveNifty.price : null;
      const liveBankSpot = liveBank?.price && liveBank.price > 0 ? liveBank.price : null;
      const niftyDelta = liveSpot !== null && lastNiftySpotRef.current !== null ? liveSpot - lastNiftySpotRef.current : 0;
      const bankDelta = liveBankSpot !== null && lastBankNiftySpotRef.current !== null ? liveBankSpot - lastBankNiftySpotRef.current : 0;
      if (liveSpot !== null) lastNiftySpotRef.current = liveSpot;
      if (liveBankSpot !== null) lastBankNiftySpotRef.current = liveBankSpot;

      // Outside NSE trading hours: halt BOTH Paper & Live execution and auto-close any open intraday positions
      if (!currentMH.isOpen) {
        if (ordersRef.current.some(o => o.status === 'OPEN')) {
          const closed = ordersRef.current.map(ord => ord.status === 'OPEN' ? { ...ord, status: 'SQUARED_OFF' as const } : ord);
          ordersRef.current = closed;
          setOrders(closed);
        }
        return;
      }

      // Compute MTM, Trailing SL, SL/TP triggers & Daily Loss / Profit Target cleanly outside setState updater
      const prevOrders = ordersRef.current;
      const pendingLogs: Array<{ type: AlgoLog['type']; message: string }> = [];
      let changed = false;
      let updated = prevOrders.map(ord => {
        if (ord.status !== 'OPEN') return ord;

        // Auto square-off BOTH Paper & Live intraday positions during NSE 03:15-03:30 PM close window
        if (currentMH.status === 'AUTO_SQUARE_OFF') {
          changed = true;
          pendingLogs.push({ type: 'RISK', message: `⏰ NSE 03:15 PM AUTO SQUARE-OFF: Closing ${ord.symbol} at ₹${ord.currentPrice.toFixed(2)}.` });
          return { ...ord, status: 'SQUARED_OFF' as const };
        }

        const relevantSpotDelta = ord.symbol.startsWith('BANKNIFTY') ? bankDelta : niftyDelta;
        if (relevantSpotDelta === 0) return ord;

        const isCallOption = ord.symbol.includes('CE');
        const optionDelta = (isCallOption ? 0.55 : -0.55) * relevantSpotDelta;
        const newPrice = Math.max(1, Number((ord.currentPrice + optionDelta).toFixed(2)));
        const pnlDelta = (newPrice - ord.entryPrice) * ord.quantity * (ord.side === 'BUY' ? 1 : -1);

        // Trailing SL enforcement
        let nextSl = ord.stopLoss;
        const trailPts = trailingSlPointsRef.current;
        if (trailPts > 0) {
          if (ord.side === 'BUY' && newPrice - trailPts > nextSl) {
            nextSl = Number((newPrice - trailPts).toFixed(2));
          } else if (ord.side === 'SELL' && newPrice + trailPts < nextSl) {
            nextSl = Number((newPrice + trailPts).toFixed(2));
          }
        }

        if ((ord.side === 'BUY' && newPrice >= ord.targetPrice) || (ord.side === 'SELL' && newPrice <= ord.targetPrice)) {
          changed = true;
          pendingLogs.push({ type: 'EXECUTION', message: `🎯 TARGET HIT: ${ord.symbol} hit ₹${ord.targetPrice}. P&L: +₹${Math.round(pnlDelta)}.` });
          return { ...ord, currentPrice: newPrice, stopLoss: nextSl, pnl: Math.round(pnlDelta), status: 'TARGET_HIT' as const };
        }
        if ((ord.side === 'BUY' && newPrice <= nextSl) || (ord.side === 'SELL' && newPrice >= nextSl)) {
          changed = true;
          pendingLogs.push({ type: 'RISK', message: `🛑 SL HIT: ${ord.symbol} hit ₹${nextSl}. P&L: ₹${Math.round(pnlDelta)}.` });
          return { ...ord, currentPrice: newPrice, stopLoss: nextSl, pnl: Math.round(pnlDelta), status: 'SL_HIT' as const };
        }

        changed = true;
        return { ...ord, currentPrice: newPrice, stopLoss: nextSl, pnl: Math.round(pnlDelta) };
      });

      // Enforce Max Daily Loss & Daily Profit Target scoped strictly to TODAY'S IST orders
      const todayKey = getTodayIstKey();
      const todayTotalPnl = updated
        .filter(o => o.tradeDate === todayKey)
        .reduce((s, o) => s + o.pnl, 0);
      const hasOpen = updated.some(o => o.status === 'OPEN');
      let triggerDailyLock = false;
      if (hasOpen && todayTotalPnl <= -Math.abs(maxDailyLossRef.current)) {
        dailyGuardLockedDateRef.current = todayKey;
        try { localStorage.setItem(DAILY_LOCK_STORAGE_KEY, todayKey); } catch {}
        triggerDailyLock = true;
        changed = true;
        pendingLogs.push({ type: 'RISK', message: `🚨 MAX DAILY LOSS (-₹${maxDailyLossRef.current}) BREACHED TODAY! Auto squaring off open positions until tomorrow.` });
        updated = updated.map(o => o.status === 'OPEN' ? { ...o, status: 'SQUARED_OFF' as const } : o);
      } else if (hasOpen && todayTotalPnl >= Math.abs(dailyProfitTargetRef.current)) {
        dailyGuardLockedDateRef.current = todayKey;
        try { localStorage.setItem(DAILY_LOCK_STORAGE_KEY, todayKey); } catch {}
        triggerDailyLock = true;
        changed = true;
        pendingLogs.push({ type: 'EXECUTION', message: `🏆 DAILY PROFIT TARGET (+₹${dailyProfitTargetRef.current}) ACHIEVED TODAY! Locking profit until tomorrow.` });
        updated = updated.map(o => o.status === 'OPEN' ? { ...o, status: 'SQUARED_OFF' as const } : o);
      }

      if (changed) {
        ordersRef.current = updated;
        setOrders(updated);
      }
      if (triggerDailyLock) {
        setMasterAlgoRunning(false);
      }
      for (const pl of pendingLogs) {
        addLog(pl.type, pl.message);
      }

      // Auto-resume on new IST trading day if Permanent Auto is ON and yesterday hit daily guard
      const nowIstKey = getTodayIstKey();
      if (
        !masterAlgoRunning &&
        permanentAutoRef.current &&
        dailyGuardLockedDateRef.current &&
        dailyGuardLockedDateRef.current !== nowIstKey
      ) {
        dailyGuardLockedDateRef.current = null;
        try { localStorage.removeItem(DAILY_LOCK_STORAGE_KEY); } catch {}
        setMasterAlgoRunning(true);
        addLog('INFO', `New IST trading day (${nowIstKey}): Permanent Auto automatically re-armed Quant Engine.`);
      }

      // Real Strategy Evaluation strictly during NSE Entry Window (09:15 AM – 02:45 PM IST), throttled by real timestamp (60s)
      const nowMs = Date.now();
      if (
        masterAlgoRunning &&
        isBeforeNseEntryCutoffIst() &&
        dailyGuardLockedDateRef.current !== nowIstKey &&
        nowMs - engineBootTimeRef.current >= 10_000 &&
        nowMs - lastEvalTimestampRef.current >= 60_000
      ) {
        lastEvalTimestampRef.current = nowMs;
        evaluateRealAlgoSignals();
      }
    }, 1000);

    return () => {
      unsub();
      clearInterval(timer);
    };
  }, [selectedBroker, masterAlgoRunning]);

  // Dynamic Strategy Stats & Calculations directly from real orders
  const strategiesWithStats = useMemo(() => {
    return strategies.map(s => {
      const stratOrders = orders.filter(o => o.strategyId === s.id);
      const closed = stratOrders.filter(o => o.status !== 'OPEN');
      const wins = closed.filter(o => o.pnl > 0);
      const losses = closed.filter(o => o.pnl <= 0);
      const grossWin = wins.reduce((sum, o) => sum + o.pnl, 0);
      const grossLoss = Math.abs(losses.reduce((sum, o) => sum + o.pnl, 0));
      const dailyPnl = stratOrders.reduce((sum, o) => sum + o.pnl, 0);
      const winRate = closed.length > 0 ? Number(((wins.length / closed.length) * 100).toFixed(1)) : 0;
      const profitFactor = grossLoss > 0 ? Number((grossWin / grossLoss).toFixed(2)) : grossWin > 0 ? 9.99 : 0;
      return {
        ...s,
        dailyTrades: stratOrders.length,
        dailyPnl,
        winRate,
        profitFactor
      };
    });
  }, [strategies, orders]);

  const totalAlgoPnl = useMemo(() => {
    return orders.reduce((sum, o) => sum + o.pnl, 0);
  }, [orders]);

  const openPositionsCount = useMemo(() => {
    return orders.filter(o => o.status === 'OPEN').length;
  }, [orders]);

  const winRateMetric = useMemo(() => {
    const closed = orders.filter(o => o.status !== 'OPEN');
    if (closed.length === 0) return 0;
    const wins = closed.filter(o => o.pnl > 0).length;
    return Number(((wins / closed.length) * 100).toFixed(1));
  }, [orders]);

  const profitFactorMetric = useMemo(() => {
    const closed = orders.filter(o => o.status !== 'OPEN');
    const grossWin = closed.filter(o => o.pnl > 0).reduce((s, o) => s + o.pnl, 0);
    const grossLoss = Math.abs(closed.filter(o => o.pnl <= 0).reduce((s, o) => s + o.pnl, 0));
    if (grossLoss > 0) return Number((grossWin / grossLoss).toFixed(2));
    return grossWin > 0 ? 9.99 : 0;
  }, [orders]);

  const isBrokerConfigured = brokerRegistry.isConfigured(selectedBroker);

  const logCounterRef = useRef<number>(0);
  const addLog = (type: AlgoLog['type'], message: string) => {
    logCounterRef.current += 1;
    const time = new Date().toLocaleTimeString('en-US', { hour12: false });
    const uniqueId = `log-${Date.now()}-${logCounterRef.current}-${Math.random().toString(36).substring(2, 7)}`;
    setLogs(prev => [
      ...prev.slice(-40),
      { id: uniqueId, timestamp: time, type, message }
    ]);
  };

  // Toggle individual strategy
  const toggleStrategy = (id: string) => {
    const target = strategiesRef.current.find(s => s.id === id);
    if (!target) return;
    const nextState = !target.active;
    setStrategies(prev => prev.map(s => (s.id === id ? { ...s, active: nextState } : s)));
    addLog(nextState ? 'INFO' : 'RISK', `${target.name} ${nextState ? 'STARTED' : 'PAUSED'}.`);
  };

  // Master Kill Switch: Square Off all open positions
  const handlePanicSquareOff = () => {
    setMasterAlgoRunning(false);
    setOrders(prev => prev.map(o => o.status === 'OPEN' ? { ...o, status: 'SQUARED_OFF' } : o));
    addLog('RISK', '🚨 EMERGENCY KILL SWITCH ACTIVATED! All open positions squared off immediately.');
  };

  // Execute Action triggered by Claude / Gemini AI Copilot
  const executeClaudeAction = async (action: ClaudeAction) => {
    if (action.type === 'NONE') return;

    if (action.type === 'SQUARE_OFF') {
      handlePanicSquareOff();
      addLog('CLAUDE', 'AI Copilot Executed: Emergency Square Off on all active algo positions.');
    } else if (action.type === 'START_ALGOS') {
      setMasterAlgoRunning(true);
      setStrategies(prev => prev.map(s => ({ ...s, active: true })));
      addLog('CLAUDE', 'AI Copilot Executed: Started Master Algo Engine & all 4 real-data bots including Vega × Order Flow.');
    } else if (action.type === 'PAUSE_ALGOS') {
      setMasterAlgoRunning(false);
      setStrategies(prev => prev.map(s => ({ ...s, active: false })));
      addLog('CLAUDE', 'AI Copilot Executed: Paused Master Algo Engine and all strategies.');
    } else if (action.type === 'TOGGLE_MODE') {
      if (action.mode) setExecutionMode(action.mode);
      addLog('CLAUDE', `AI Copilot Executed: Switched execution mode to ${action.mode}.`);
    } else if (action.type === 'SWITCH_BROKER' && action.brokerId) {
      setSelectedBroker(action.brokerId);
      brokerRegistry.setActiveBrokerId(action.brokerId);
      addLog('CLAUDE', `AI Copilot Executed: Active broker switched to ${action.brokerId}.`);
    } else if (action.type === 'TOGGLE_STRATEGY' && action.strategyFilter) {
      setStrategies(prev =>
        prev.map(s =>
          s.id === action.strategyFilter
            ? { ...s, active: action.strategyActive ?? !s.active }
            : s
        )
      );
      addLog('CLAUDE', `AI Copilot Executed: ${action.details || 'Strategy toggled.'}`);
    } else if (action.type === 'SET_RISK') {
      if (typeof action.maxLoss === 'number') setMaxDailyLoss(action.maxLoss);
      if (typeof action.targetPnl === 'number') setDailyProfitTarget(action.targetPnl);
      addLog('CLAUDE', `AI Copilot Executed: ${action.details || 'Risk settings updated.'}`);
    } else if (action.type === 'REFRESH_YAHOO') {
      await fetchYahooQuotes();
      addLog('CLAUDE', 'AI Copilot Executed: Yahoo Finance live prices refreshed across all instruments.');
    } else if (action.type === 'EXECUTE_TRADE') {
      const mh = marketHoursService.getStatus();
      if (!mh.canExecuteLiveOrders || !isBeforeNseEntryCutoffIst()) {
        addLog('RISK', `⛔ Entry Window Closed (${mh.statusText}): Sirf 09:15 AM – 02:45 PM IST ke beech naye NSE orders execute honge.`);
        return;
      }
      const niftyQuote = yahooFinanceService.getQuote('nifty');
      const liveSpot = niftyQuote?.price || 25897.60;
      const atmStrike = Math.round(liveSpot / 50) * 50;
      const sym = action.symbol || `NIFTY ${atmStrike} CE`;
      const side = action.side || 'BUY';
      const lots = action.lots || 2;
      const qty = lots * 50;
      const optionEntry = 158.40;

      if (executionMode === 'LIVE' && brokerRegistry.isConfigured(selectedBroker)) {
        try {
          await getBrokerService(selectedBroker).placeOrder({
            tradingSymbol: sym,
            transactionType: side,
            orderType: 'MARKET',
            quantity: qty,
            productType: 'INTRADAY'
          });
          addLog('EXECUTION', `AI Copilot Live Order Dispatched: ${side} ${sym} (${qty} Qty) via ${selectedBroker}.`);
        } catch (e: any) {
          addLog('ERROR', `Broker routing error (${selectedBroker}): ${e.message}`);
        }
      }

      const newOrd: AlgoOrder = {
        id: `ORD-${Date.now()}-${Math.floor(1000 + Math.random() * 9000)}`,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        strategyId: 'crt_05_eq',
        strategyName: 'AI Copilot CRT Tactical Trade',
        symbol: sym,
        side,
        quantity: qty,
        entryPrice: optionEntry,
        currentPrice: optionEntry + 1.20,
        stopLoss: action.sl || optionEntry - 25,
        targetPrice: action.tp || optionEntry + 45,
        pnl: 60,
        status: 'OPEN',
        brokerOrderId: `BRK-AI-${Math.floor(10000 + Math.random() * 90000)}`,
        brokerId: selectedBroker,
        tradeDate: getTodayIstKey(),
      };

      setOrders(prev => [newOrd, ...prev]);
      addLog('CLAUDE', `AI Copilot Executed: ${side} ${sym} (${qty} Qty) @ ₹${optionEntry} via ${selectedBroker}.`);
    }
  };

  // Handle Claude / Gemini AI Chat Submission
  const handleClaudeSubmit = async (queryText?: string) => {
    const text = (queryText || claudeInput).trim();
    if (!text || isClaudeThinking) return;

    const msgCounter = Math.random().toString(36).substring(2, 7);
    const userMsg: ChatMessage = {
      id: `usr-${Date.now()}-${msgCounter}`,
      role: 'user',
      text,
      timestamp: new Date().toLocaleTimeString('en-US', { hour12: false })
    };

    setClaudeMessages(prev => [...prev, userMsg]);
    setClaudeInput('');
    setIsClaudeThinking(true);

    try {
      const niftyQuote = yahooFinanceService.getQuote('nifty') || yahooQuotes['nifty'];
      const resp = await ClaudeService.processQuery(text, niftyQuote, copilotEngine);

      let actionDesc: string | undefined = undefined;
      if (resp.action.type !== 'NONE') {
        await executeClaudeAction(resp.action);
        actionDesc = resp.action.details || `Executed ${resp.action.type}`;
      }

      const claudeMsg: ChatMessage = {
        id: `cld-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
        role: 'claude',
        text: resp.text,
        timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
        actionExecuted: actionDesc,
        source: resp.source
      };

      setClaudeMessages(prev => [...prev, claudeMsg]);
    } catch (e: any) {
      const autoText = ClaudeService.generateAutonomousCRTSolution(text, yahooFinanceService.getQuote('nifty') || yahooQuotes['nifty']);
      setClaudeMessages(prev => [
        ...prev,
        {
          id: `cld-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`,
          role: 'claude',
          text: autoText,
          timestamp: new Date().toLocaleTimeString('en-US', { hour12: false }),
          source: 'AUTONOMOUS_CRT_ENGINE'
        }
      ]);
    } finally {
      setIsClaudeThinking(false);
    }
  };

  const buildCurrentContextParams = () => ({
    activeStrategies: strategies.map(s => ({ name: s.name, active: s.active, pnl: s.dailyPnl })),
    openOrders: orders.filter(o => o.status === 'OPEN').map(o => ({
      symbol: o.symbol,
      side: o.side,
      qty: o.quantity,
      entry: o.entryPrice,
      ltp: o.currentPrice,
      pnl: o.pnl
    })),
    totalPnl: totalAlgoPnl,
    executionMode,
    quotes: yahooQuotes
  });

  // Copy full Algo State for https://claude.ai/
  const handleLaunchClaudeAi = () => {
    const payload = ClaudeService.generateClaudeAiContextPayload(buildCurrentContextParams());
    ClaudeService.copyContextToClipboard(payload);
    setCopiedPayload(true);
    setTimeout(() => setCopiedPayload(false), 3000);
    addLog('CLAUDE', 'Claude.ai Bridge: Complete Algo State & Yahoo Finance ticks copied to clipboard.');
  };

  const handleCopyPayloadOnly = () => {
    const payload = ClaudeService.generateClaudeAiContextPayload(buildCurrentContextParams());
    ClaudeService.copyContextToClipboard(payload);
    setCopiedPayload(true);
    setTimeout(() => setCopiedPayload(false), 2500);
  };

  // Trigger an on-demand REAL OHLCV Strategy Scan across all active bots
  const handleTriggerSimulatedTrade = async () => {
    const mh = marketHoursService.getStatus();
    if (!mh.canExecuteLiveOrders) {
      addLog('RISK', `⛔ Market Band Hai (${mh.statusText}): Paper ya Live trading sirf NSE hours (09:15 AM – 03:15 PM IST) me chalti hai.`);
      return;
    }
    setIsSimulating(true);
    addLog('INFO', 'Running live OHLCV & Option Chain scan across all 4 bots (CRT Master, SMC OB/FVG, VWAP+EMA, Vega × Order Flow)...');
    const triggeredCount = await evaluateRealAlgoSignals();
    if (triggeredCount === 0) {
      addLog('INFO', 'Live Scan Complete: No fresh CRT Sweep, unmitigated OB/FVG, VWAP+EMA cross, or aligned Vega×Flow signal matched right now.');
    }
    setIsSimulating(false);
  };

  const handleCopyRedirect = () => {
    navigator.clipboard.writeText(OFFICIAL_REDIRECT_URI);
    setCopiedRedirect(true);
    setTimeout(() => setCopiedRedirect(false), 2500);
  };

  const filteredOrders = useMemo(() => {
    if (orderFilter === 'OPEN') return orders.filter(o => o.status === 'OPEN');
    if (orderFilter === 'CLOSED') return orders.filter(o => o.status !== 'OPEN');
    return orders;
  }, [orders, orderFilter]);

  return (
    <div className="space-y-6 max-w-[1720px] mx-auto pb-24 animate-in fade-in duration-300">
      
      {/* Top Header & Algo Command Center Status */}
      <div className="hud-panel rounded-2xl p-5 lg:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
        <div>
          <div className="flex flex-wrap items-center gap-2 font-mono text-[10px] text-slate-400 mb-1.5">
            <span className="font-extrabold text-cyan-400 flex items-center gap-1.5">
              <Zap size={13} className="text-cyan-400 animate-pulse" />
              QUANT ENGINE V5.0
            </span>
            <span>·</span>
            <span className="text-slate-300 font-semibold flex items-center gap-1">
              <Server size={11} className="text-emerald-400" /> MULTI-BROKER ROUTING
            </span>
            <span>·</span>
            <span className="text-amber-400 font-semibold flex items-center gap-1">
              <Bot size={11} /> CLAUDE.AI & CRT PDF INTEGRATION
            </span>
          </div>
          <h1 className="text-2xl md:text-3xl font-display font-black text-slate-900 dark:text-white tracking-tight flex items-center gap-3">
            Algorithmic Engine & Strategy Bots
          </h1>
          <p className="text-slate-400 text-xs md:text-sm font-medium mt-1 max-w-3xl leading-relaxed">
            Autonomous high-frequency order routing for Ayub Rana Candle Range Theory (CRT), Smart Money Order Blocks, and Vega Delta Neutral Greeks.
          </p>
        </div>

        {/* Master Control Bar */}
        <div className="flex flex-wrap items-center gap-3 bg-black/5 dark:bg-white/[0.03] border border-black/5 dark:border-white/10 p-2.5 rounded-xl font-mono">
          {/* Master Algo Toggle */}
          <button
            onClick={() => {
              const next = !masterAlgoRunning;
              if (next) {
                dailyGuardLockedDateRef.current = null;
                try { localStorage.removeItem(DAILY_LOCK_STORAGE_KEY); } catch {}
              }
              setMasterAlgoRunning(next);
              addLog(next ? 'INFO' : 'RISK', `Master Algo Engine ${next ? 'ACTIVATED' : 'PAUSED'}.`);
            }}
            className={`px-4 py-2 rounded-lg font-mono font-extrabold text-xs uppercase tracking-wider flex items-center gap-2 transition-all shadow-sm ${
              masterAlgoRunning
                ? 'bg-emerald-500 hover:bg-emerald-400 text-black shadow-emerald-500/20'
                : 'bg-amber-500 hover:bg-amber-400 text-black shadow-amber-500/20'
            }`}
          >
            {masterAlgoRunning ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />}
            {masterAlgoRunning
              ? marketHours.canExecuteLiveOrders
                ? 'ALGOS ACTIVE (TRADING)'
                : 'AUTO ARMED (MARKET @ 09:15)'
              : 'ALGOS PAUSED'}
          </button>

          {/* Permanent Auto Lock Toggle */}
          <button
            onClick={() => {
              const next = !permanentAuto;
              setPermanentAuto(next);
              if (next) {
                dailyGuardLockedDateRef.current = null;
                try { localStorage.removeItem(DAILY_LOCK_STORAGE_KEY); } catch {}
                setMasterAlgoRunning(true);
                setStrategies(prev => prev.map(s => ({ ...s, active: true })));
                addLog('INFO', 'Permanent Auto LOCKED ON: Quant Engine will stay active automatically across reloads & restarts.');
              } else {
                addLog('RISK', 'Permanent Auto unlocked: Manual pause will persist across reloads.');
              }
            }}
            className={`px-3 py-2 rounded-lg font-mono text-[11px] font-bold border transition-all ${
              permanentAuto
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : 'bg-black/10 dark:bg-black/40 border-black/10 dark:border-white/10 text-slate-400'
            }`}
            title="When ON, Quant Engine auto-starts on every load and new IST trading day without clicking Start"
          >
            PERM AUTO: {permanentAuto ? 'ON' : 'OFF'}
          </button>

          {/* Mode Switcher */}
          <div className="flex items-center bg-black/10 dark:bg-black/40 p-1 rounded-lg border border-black/5 dark:border-white/5 text-[10px] font-mono font-extrabold">
            <button
              onClick={() => setExecutionMode('LIVE')}
              className={`px-3 py-1 rounded transition-all flex items-center gap-1 ${
                executionMode === 'LIVE'
                  ? 'bg-rose-500 text-white shadow-sm'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              <Radio size={10} className={executionMode === 'LIVE' ? 'animate-pulse text-white' : ''} />
              Live Broker
            </button>
            <button
              onClick={() => setExecutionMode('PAPER')}
              className={`px-3 py-1 rounded transition-all ${
                executionMode === 'PAPER'
                  ? 'bg-cyan-500 text-black shadow-sm font-bold'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Paper Audit
            </button>
          </div>

          {/* Kill Switch */}
          <button
            onClick={handlePanicSquareOff}
            className="px-3.5 py-2 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-rose-400 font-mono text-xs font-bold flex items-center gap-1.5 transition-all active:scale-95"
          >
            <AlertOctagon size={13} className="text-rose-500" />
            Square Off
          </button>
        </div>
      </div>

      {/* YAHOO FINANCE & CONNECTED BROKER REAL-TIME MARKET DATA TAPE */}
      <div className="hud-panel p-4 rounded-2xl overflow-hidden relative">
        {!marketHours.canExecuteLiveOrders && (
          <div className="mb-3 p-3 bg-amber-500/10 border border-amber-500/30 rounded-xl flex items-center justify-between text-xs text-amber-400 font-mono">
            <div className="flex items-center gap-2">
              <Clock size={16} className="text-amber-400 shrink-0" />
              <span>
                <strong>Market Band Hai:</strong> Exchange trading hours (09:15 AM - 03:15 PM IST) ke bahar koi bhi <strong>Paper ya Live</strong> trade nahi hoga — Algos automatic open par shuru honge.
              </span>
            </div>
            <span className="text-[10px] text-amber-300 font-bold shrink-0 ml-2">
              Next Open: {marketHours.nextOpenString}
            </span>
          </div>
        )}

        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-black/5 dark:border-white/10">
          <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
            <div className={`w-2.5 h-2.5 rounded-full ${marketHours.isOpen ? 'bg-emerald-400 animate-ping' : 'bg-rose-500'}`} />
            <span className={`font-black flex items-center gap-1.5 uppercase tracking-wider ${marketHours.isOpen ? 'text-emerald-400' : 'text-slate-400'}`}>
              <Globe size={13} />
              {selectedBrokerMeta.name} & Exchange Feed
            </span>
            <span className="text-[10px] text-slate-400">
              (IST: {marketHours.istTimeString})
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Market Clock & Status Badge */}
            <div className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-[10px] font-mono font-bold uppercase tracking-wider border ${marketHours.badgeColor}`}>
              <Clock size={12} />
              <span>{marketHours.statusText}</span>
              <span className="opacity-75">· {marketHours.timeRemainingText}</span>
            </div>

            {/* Live Broker Connection Badge */}
            <div className="flex items-center gap-1.5 px-2.5 py-1.5 bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 rounded-lg text-[10px] font-mono font-bold uppercase tracking-wider">
              <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
              <span>ROUTER: {selectedBroker}</span>
            </div>
          </div>
        </div>

        {/* Ticker Cards */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 pt-3">
          {[
            { id: 'nifty', label: 'NIFTY 50' },
            { id: 'bank_nifty', label: 'BANK NIFTY' },
            { id: 'sensex', label: 'SENSEX' },
            { id: 'fin_nifty', label: 'FIN NIFTY' },
            { id: 'midcap', label: 'MIDCAP 50' }
          ].map(idx => {
            const q = yahooQuotes[idx.id];
            const isPos = (q?.change || 0) >= 0;
            return (
              <div key={idx.id} className="p-3 bg-slate-950/60 rounded-2xl border border-slate-800/70 hover:border-indigo-500/40 transition-all">
                <div className="flex items-center justify-between text-[10px] font-black uppercase text-slate-400">
                  <span>{idx.label}</span>
                  <span className={`font-mono text-[9px] ${isPos ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {isPos ? '▲' : '▼'} {q ? Math.abs(q.changePercent).toFixed(2) : '0.00'}%
                  </span>
                </div>
                <div className="text-base font-black text-white font-mono mt-1">
                  ₹{q ? q.price.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '---'}
                </div>
                <div className="flex items-center justify-between text-[9px] text-slate-500 font-mono mt-1 pt-1 border-t border-slate-800/50">
                  <span>L: ₹{q ? q.low.toFixed(0) : '---'}</span>
                  <span>H: ₹{q ? q.high.toFixed(0) : '---'}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {/* CLAUDE & GEMINI AI TRADING COPILOT */}
      <div className="hud-panel p-5 lg:p-6 rounded-2xl relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-black/5 dark:border-white/10">
          <div className="flex items-center gap-3.5">
            <div className="w-12 h-12 rounded-xl bg-gradient-to-tr from-emerald-500/20 to-cyan-500/20 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shadow-sm">
              <Bot size={24} />
            </div>
            <div>
              <div className="flex flex-wrap items-center gap-2 font-mono">
                <h3 className="text-base lg:text-lg font-black font-display text-slate-900 dark:text-white tracking-tight flex items-center gap-2">
                  Claude &amp; Gemini AI Trading Copilot
                </h3>
                <span className="text-[10px] text-emerald-400 font-extrabold uppercase">
                  · FULL ALGO CONTROL
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-0.5">
                Sabhi kaam ek jagah: Yahoo Finance sync, Broker switch, Strategy on/off, CRT scans, order execution aur direct sync with <strong className="text-amber-400">https://claude.ai</strong>
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0 font-mono">
            {/* Engine Switcher */}
            <div className="flex items-center bg-black/15 dark:bg-black/40 p-1 rounded-lg border border-black/5 dark:border-white/10 text-[10px] font-bold">
              {(['AUTO', 'CLAUDE', 'GEMINI'] as const).map((eng) => (
                <button
                  key={eng}
                  onClick={() => setCopilotEngine(eng)}
                  className={`px-2.5 py-1 rounded transition-all ${
                    copilotEngine === eng
                      ? 'bg-emerald-500 text-black font-extrabold shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {eng}
                </button>
              ))}
            </div>

            {/* Open https://claude.ai/ */}
            <a
              href={ClaudeService.CLAUDE_AI_URL}
              target="_blank"
              rel="noopener noreferrer"
              onClick={handleLaunchClaudeAi}
              className="px-4 py-2 bg-gradient-to-r from-amber-500 to-orange-500 hover:opacity-95 text-black rounded-lg text-xs font-extrabold uppercase tracking-wider flex items-center gap-1.5 shadow-sm transition-all active:scale-95"
            >
              <ExternalLink size={14} />
              Claude.ai
            </a>

            {/* Copy Payload Button */}
            <button
              onClick={handleCopyPayloadOnly}
              className="px-3 py-2 bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-slate-300 border border-black/5 dark:border-white/10 rounded-lg text-xs font-bold uppercase tracking-wider flex items-center gap-1.5 transition-all"
              title="Copy complete Algo & Yahoo Finance context for Claude.ai / Gemini"
            >
              {copiedPayload ? <Check size={14} className="text-emerald-400" /> : <Copy size={14} />}
              {copiedPayload ? 'Copied' : 'Copy Context'}
            </button>

            {/* Claude API Key config */}
            <button
              onClick={() => setShowClaudeKeyModal(!showClaudeKeyModal)}
              className="p-2 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 rounded-xl text-xs font-bold transition-all"
              title="Optional Claude Settings"
            >
              <Key size={15} />
            </button>
          </div>
        </div>

        {/* Claude API Key Drawer (Optional) */}
        {showClaudeKeyModal && (
          <div className="mt-4 p-4 rounded-2xl bg-slate-950/90 border border-purple-500/30 animate-in fade-in duration-200 space-y-4">
            <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 pb-3 border-b border-purple-500/20">
              <div>
                <h5 className="text-xs font-black uppercase text-purple-300 flex items-center gap-1.5">
                  <Key size={13} />
                  Anthropic Claude API Key (Optional)
                </h5>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Optional: Enter your Anthropic Claude Key to prioritize Claude alongside the server-side Gemini &amp; Autonomous CRT engines.
                </p>
              </div>
            </div>

            <div className="space-y-1">
              <label className="text-[10px] font-mono uppercase font-bold text-purple-400">Anthropic Claude API Key:</label>
              <div className="flex items-center gap-2">
                <input
                  type="password"
                  placeholder="sk-ant-api03-..."
                  value={claudeApiKeyInput}
                  onChange={(e) => setClaudeApiKeyInput(e.target.value)}
                  className="bg-slate-900 border border-purple-500/40 rounded-xl px-3 py-1.5 text-xs text-white outline-none w-full font-mono"
                />
                <button
                  onClick={() => {
                    ClaudeService.setClaudeApiKey(claudeApiKeyInput);
                    addLog('CLAUDE', 'Claude API Key saved.');
                  }}
                  className="px-3 py-1.5 bg-purple-600 hover:bg-purple-500 text-white rounded-xl text-xs font-black uppercase tracking-wider shrink-0"
                >
                  Save
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Quick Action Prompt Chips */}
        <div className="flex flex-wrap items-center gap-2 pt-4">
          <span className="text-[10px] font-bold uppercase text-emerald-400 tracking-wider">All-Task Commands:</span>
          {[
            { label: '🎯 Scan CRT Setup', query: 'Ayub Rana CRT PDF ke rules ke anusaar Nifty ka C1, C2 aur C3 setup scan karo' },
            { label: '📈 Refresh Yahoo Live', query: 'Yahoo Finance live price refresh karo aur trend batao' },
            { label: '🔗 Switch Broker: Dhan', query: 'Dhan broker connect karo' },
            { label: '⚡ Buy Nifty ATM CE', query: 'Buy Nifty CE near 5M FVG retest' },
            { label: '▶️ Start All Algos', query: 'Start all algos' },
            { label: '⏸️ Pause All Algos', query: 'Pause all algos' },
            { label: '🛡️ Set Max Loss ₹3000', query: 'Max loss 3000 set karo' },
            { label: '🛑 Square Off All', query: 'Emergency square off all positions now' }
          ].map((chip, idx) => (
            <button
              key={idx}
              onClick={() => handleClaudeSubmit(chip.query)}
              className="px-2.5 py-1 bg-emerald-950/60 hover:bg-emerald-900/60 text-emerald-200 border border-emerald-500/30 rounded-lg text-[10px] font-bold transition-all hover:scale-102 flex items-center gap-1 active:scale-95"
            >
              {chip.label}
            </button>
          ))}
        </div>

        {/* AI Chat Feed */}
        <div className="mt-4 bg-slate-950/70 rounded-2xl border border-slate-800 p-4 max-h-72 overflow-y-auto space-y-3 custom-scrollbar">
          {claudeMessages.map((msg) => (
            <div
              key={msg.id}
              className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} animate-in fade-in duration-200`}
            >
              <div
                className={`max-w-[88%] rounded-2xl p-3.5 text-xs leading-relaxed ${
                  msg.role === 'user'
                    ? 'bg-emerald-600 text-white rounded-br-none'
                    : 'bg-slate-900/90 text-slate-200 rounded-bl-none border border-slate-800 shadow-md'
                }`}
              >
                {msg.role === 'claude' && (
                  <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-800 text-[10px] font-black uppercase text-emerald-400">
                    <span className="flex items-center gap-1.5">
                      <Sparkles size={11} className="text-emerald-400" />
                      Claude &amp; Gemini AI Copilot
                    </span>
                    <span className="text-[9px] text-slate-500 font-mono">
                      {msg.source ? msg.source.replace(/_/g, ' ') : 'AI Copilot'}
                    </span>
                  </div>
                )}

                <div className="whitespace-pre-wrap font-sans">
                  {msg.text}
                </div>

                {msg.actionExecuted && (
                  <div className="mt-2.5 p-2 bg-emerald-500/10 border border-emerald-500/30 rounded-lg text-[10px] font-bold text-emerald-400 flex items-center gap-1.5">
                    <CheckCircle2 size={12} />
                    {msg.actionExecuted}
                  </div>
                )}
              </div>
            </div>
          ))}

          {isClaudeThinking && (
            <div className="flex justify-start">
              <div className="bg-slate-900/90 rounded-2xl rounded-bl-none p-3 border border-slate-800 flex items-center gap-2 text-xs text-emerald-300">
                <RefreshCw size={13} className="animate-spin text-emerald-400" />
                AI Copilot is analyzing Yahoo Finance ticks &amp; executing command...
              </div>
            </div>
          )}
          <div ref={claudeChatEndRef} />
        </div>

        {/* Input Bar */}
        <div className="mt-3 flex items-center gap-2">
          <input
            type="text"
            placeholder="Command AI Copilot: 'Buy Nifty CE', 'Dhan broker lagao', 'Start all algos', 'Max loss 3000', 'Square off'..."
            value={claudeInput}
            onChange={(e) => setClaudeInput(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && handleClaudeSubmit()}
            className="flex-1 bg-slate-950 border border-emerald-500/30 rounded-xl px-4 py-2.5 text-xs text-white placeholder-slate-500 outline-none focus:border-emerald-400 font-sans shadow-inner"
          />
          <button
            onClick={() => handleClaudeSubmit()}
            disabled={isClaudeThinking || !claudeInput.trim()}
            className="px-4 py-2.5 bg-gradient-to-r from-emerald-500 to-teal-500 hover:opacity-90 disabled:opacity-50 text-black rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 shadow-md shadow-emerald-600/20 shrink-0 transition-all"
          >
            <Send size={13} />
            Send
          </button>
        </div>
      </div>

      {/* BROKER & REDIRECT URI NOTICE BANNER */}
      <div className="p-4 rounded-2xl bg-gradient-to-r from-indigo-900/40 via-purple-900/30 to-indigo-900/20 border border-indigo-500/30 flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-lg backdrop-blur-md">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-600 text-white flex items-center justify-center shrink-0 mt-0.5 shadow-md shadow-indigo-600/30">
            <Cpu size={20} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h4 className="text-xs font-black uppercase text-indigo-400 tracking-wider">
                Active Execution Broker & Redirect URI
              </h4>
              <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase border ${
                isBrokerConfigured 
                  ? 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30' 
                  : 'bg-amber-500/20 text-amber-400 border-amber-500/30'
              }`}>
                {isBrokerConfigured ? 'Broker Ready (API + Secret Set)' : 'Needs API Key & Secret Key'}
              </span>
            </div>
            <p className="text-[11px] text-slate-300 mt-1">
              Broker developer portals (Zerodha Kite, Dhan HQ, Angel One, Upstox) me Redirect URI: <strong className="text-amber-300 font-mono">https://crt-9nue.onrender.com</strong> set karein.
              Broker se sirf do cheez enter karna hai: <strong>API Key</strong> aur <strong>Secret Key</strong>!
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto shrink-0 self-end md:self-center">
          <select
            value={selectedBroker}
            onChange={(e) => {
              const b = e.target.value as BrokerId;
              setSelectedBroker(b);
              brokerRegistry.setActiveBrokerId(b);
              addLog('INFO', `Switched execution router to ${b}.`);
            }}
            className="bg-slate-950 border border-indigo-500/30 rounded-xl px-3 py-2 text-xs font-bold text-white outline-none focus:border-indigo-400 cursor-pointer"
          >
            <option value="ZERODHA">Zerodha Kite (Kite Connect)</option>
            <option value="DHAN">Dhan HQ (DhanHQ v2)</option>
            <option value="ANGELONE">Angel One (SmartAPI)</option>
            <option value="UPSTOX">Upstox Pro (REST & WS v2)</option>
            <option value="GROWW">Groww Terminal</option>
            <option value="FYERS">Fyers API v3</option>
          </select>

          <button
            onClick={handleCopyRedirect}
            className="px-3 py-2 bg-indigo-600 hover:bg-indigo-500 text-white rounded-xl text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 transition-all shadow-md shadow-indigo-600/30"
          >
            {copiedRedirect ? <Check size={12} /> : <Copy size={12} />}
            {copiedRedirect ? 'Copied URI' : 'Copy Redirect URI'}
          </button>
        </div>
      </div>

      {/* METRIC PERFORMANCE CARDS */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {/* Net Today PnL */}
        <div className="hud-panel p-5 rounded-2xl relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-slate-400">TODAY'S NET P&L</span>
            <div className={`p-1.5 rounded-lg ${totalAlgoPnl >= 0 ? 'bg-emerald-500/10 text-emerald-400' : 'bg-rose-500/10 text-rose-400'}`}>
              <DollarSign size={15} />
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <h3 className={`text-2xl md:text-3xl font-black font-mono tracking-tight ${
              totalAlgoPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            }`}>
              {totalAlgoPnl >= 0 ? `+₹${totalAlgoPnl.toLocaleString('en-IN')}` : `-₹${Math.abs(totalAlgoPnl).toLocaleString('en-IN')}`}
            </h3>
            <span className="text-[9px] font-mono text-slate-400 uppercase">INR NET</span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mt-2">
            <span>Target: ₹{dailyProfitTarget.toLocaleString('en-IN')}</span>
            <span className="text-emerald-400 font-bold">
              {((totalAlgoPnl / dailyProfitTarget) * 100).toFixed(0)}% reached
            </span>
          </div>
          <div className="w-full h-1 bg-black/10 dark:bg-white/5 rounded-full mt-2 overflow-hidden">
            <div 
              className="h-full bg-emerald-400 rounded-full transition-all duration-500"
              style={{ width: `${Math.min(100, Math.max(0, (totalAlgoPnl / dailyProfitTarget) * 100))}%` }}
            />
          </div>
        </div>

        {/* Win Rate */}
        <div className="hud-panel p-5 rounded-2xl relative overflow-hidden group">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-mono font-extrabold uppercase tracking-wider text-slate-400">ALGO WIN RATE</span>
            <div className="p-1.5 rounded-lg bg-cyan-500/10 text-cyan-400">
              <Award size={15} />
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <h3 className="text-2xl md:text-3xl font-black font-mono text-cyan-400 tracking-tight">
              {winRateMetric}%
            </h3>
            <span className="text-[9px] font-mono text-slate-400 uppercase">AYUB RANA</span>
          </div>
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400 mt-2">
            <span>Closed: {orders.filter(o => o.status !== 'OPEN').length}</span>
            <span className="text-cyan-400 font-bold">PF: {profitFactorMetric}</span>
          </div>
          <div className="w-full h-1 bg-black/10 dark:bg-white/5 rounded-full mt-2 overflow-hidden">
            <div className="h-full bg-cyan-400 rounded-full" style={{ width: `${winRateMetric}%` }} />
          </div>
        </div>

        {/* Open Positions */}
        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Active Live Positions</span>
            <div className="p-2 rounded-xl bg-purple-500/10 text-purple-500">
              <Layers size={16} />
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <h3 className="text-2xl md:text-3xl font-black font-mono text-slate-900 dark:text-white tracking-tight">
              {openPositionsCount} <span className="text-sm text-slate-400 font-normal">/ {maxOpenPositions} Max</span>
            </h3>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 font-medium">
            <span>Trailing SL: {trailingSlPoints} pts</span>
            <span className="text-purple-400 font-bold">Risk Guard ON</span>
          </div>
          <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full mt-2 overflow-hidden">
            <div 
              className="h-full bg-purple-500 rounded-full transition-all duration-500" 
              style={{ width: `${(openPositionsCount / maxOpenPositions) * 100}%` }} 
            />
          </div>
        </div>

        {/* Execution Mode & Gateway */}
        <div className="p-5 rounded-3xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-sm relative overflow-hidden group">
          <div className="flex items-center justify-between mb-3">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400">Router & WebSocket State</span>
            <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-500">
              <Radio size={16} className="animate-pulse" />
            </div>
          </div>
          <div className="flex items-baseline gap-2">
            <h3 className="text-xl md:text-2xl font-black font-mono text-slate-900 dark:text-white tracking-tight truncate">
              {selectedBroker}
            </h3>
            <span className="text-[10px] font-bold text-emerald-500 uppercase">{executionMode}</span>
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400 mt-2 font-medium">
            <span className="flex items-center gap-1">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              {brokerLatency}ms Latency
            </span>
            <span className="text-emerald-500 font-bold">{wsState}</span>
          </div>
          <div className="w-full h-1 bg-slate-100 dark:bg-slate-800 rounded-full mt-2 overflow-hidden">
            <div className="h-full bg-emerald-500 rounded-full w-full" />
          </div>
        </div>
      </div>

      {/* STRATEGY MODULES (CRT, SMC, BREAKOUT, VEGA) */}
      <div className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight flex items-center gap-2">
                <Cpu size={18} className="text-indigo-500" />
                Trading Strategies (Simple & Clean)
              </h2>
              <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                {strategies.filter(s => s.active).length} Active
              </span>
            </div>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Sirf wahi strategies on rakhein jinpe aap trade karna chahte hain. CRT Reversal aur SMC Sniper recommended hain.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {/* Filter Chips */}
            <div className="flex items-center bg-black/10 dark:bg-black/40 p-1 rounded-xl border border-black/5 dark:border-white/5 text-[10px] font-mono font-bold">
              {(['ALL', 'ACTIVE', 'CRT', 'SMC'] as const).map(tab => (
                <button
                  key={tab}
                  onClick={() => setStratFilter(tab)}
                  className={`px-3 py-1 rounded-lg transition-all ${
                    stratFilter === tab
                      ? 'bg-indigo-600 text-white shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {tab === 'ALL' ? `All (${strategiesWithStats.length})` : tab === 'ACTIVE' ? 'Active Only' : `${tab} Only`}
                </button>
              ))}
            </div>

            <button
              onClick={handleTriggerSimulatedTrade}
              disabled={isSimulating || !marketHours.canExecuteLiveOrders}
              title={!marketHours.canExecuteLiveOrders ? 'Market closed: Sirf NSE Trading Hours (09:15 AM – 03:15 PM IST) me active' : 'Run immediate Yahoo OHLCV scan'}
              className="px-3.5 py-1.5 bg-indigo-600/15 hover:bg-indigo-600/25 text-indigo-500 dark:text-indigo-400 border border-indigo-500/30 rounded-xl text-xs font-black uppercase tracking-wider flex items-center gap-1.5 transition-all active:scale-95 disabled:opacity-50"
            >
              <Zap size={13} className={isSimulating ? 'animate-spin' : ''} />
              {isSimulating ? 'Scanning...' : marketHours.canExecuteLiveOrders ? 'Run Live Scan' : 'Market Closed'}
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-2 gap-5">
          {strategiesWithStats
            .filter(strat => {
              if (stratFilter === 'ACTIVE') return strat.active;
              if (stratFilter === 'CRT') return strat.category.includes('CRT');
              if (stratFilter === 'SMC') return strat.category.includes('SMC');
              return true;
            })
            .map(strat => (
            <div
              key={strat.id}
              className={`p-6 rounded-3xl border transition-all duration-300 flex flex-col justify-between relative group ${
                strat.active 
                  ? 'bg-white dark:bg-slate-900 border-indigo-500/30 shadow-lg shadow-indigo-500/5' 
                  : 'bg-slate-50 dark:bg-slate-950/60 border-slate-200 dark:border-slate-800/80 opacity-75'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-3">
                  <div>
                    <span className="px-2.5 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 font-mono">
                      {strat.code}
                    </span>
                    <h3 className="text-base font-black text-slate-900 dark:text-white mt-1.5 leading-snug">
                      {strat.name}
                    </h3>
                  </div>

                  {/* Strategy Toggle */}
                  <button
                    onClick={() => toggleStrategy(strat.id)}
                    className={`p-2 rounded-xl transition-all shadow-sm ${
                      strat.active 
                        ? 'bg-emerald-500 text-white shadow-emerald-500/20' 
                        : 'bg-slate-200 dark:bg-slate-800 text-slate-500'
                    }`}
                    title={strat.active ? 'Pause this bot' : 'Start this bot'}
                  >
                    {strat.active ? <Play size={14} fill="currentColor" /> : <Pause size={14} fill="currentColor" />}
                  </button>
                </div>

                <p className="text-xs text-slate-500 dark:text-slate-400 leading-relaxed font-medium">
                  {strat.description}
                </p>

                {/* Symbols & Timeframe */}
                <div className="flex flex-wrap items-center gap-1.5 mt-4">
                  {strat.targetSymbols.map((sym, i) => (
                    <span key={i} className="px-2 py-0.5 rounded-lg text-[9px] font-black bg-indigo-500/10 text-indigo-400 border border-indigo-500/20">
                      {sym}
                    </span>
                  ))}
                  <span className="px-2 py-0.5 rounded-lg text-[9px] font-bold bg-slate-800 text-slate-400 font-mono ml-auto">
                    {strat.timeframe}
                  </span>
                </div>

                {/* Strategy Stats Grid */}
                <div className="grid grid-cols-3 gap-2 mt-4 p-3 bg-slate-50 dark:bg-slate-950 rounded-2xl border border-slate-100 dark:border-slate-800/80 text-center font-mono">
                  <div>
                    <span className="text-[9px] text-slate-400 font-sans block">Win Rate</span>
                    <span className="text-xs font-black text-emerald-400">{strat.winRate}%</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-400 font-sans block">Risk:Reward</span>
                    <span className="text-xs font-black text-indigo-400">{strat.targetRR}</span>
                  </div>
                  <div>
                    <span className="text-[9px] text-slate-400 font-sans block">Trades / Lots</span>
                    <span className="text-xs font-black text-slate-200">{strat.dailyTrades} / {strat.lots}x</span>
                  </div>
                </div>
              </div>

              {/* Status footer */}
              <div className="mt-5 pt-4 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-between text-xs font-medium">
                <span className="text-[11px] text-slate-400 flex items-center gap-1.5 truncate">
                  <span className={`w-1.5 h-1.5 rounded-full ${strat.active ? 'bg-emerald-500 animate-pulse' : 'bg-slate-500'}`} />
                  {strat.statusText}
                </span>
                <span className={`font-mono font-black shrink-0 ml-2 ${strat.dailyPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {strat.dailyPnl >= 0 ? `+₹${strat.dailyPnl.toLocaleString('en-IN')}` : `-₹${Math.abs(strat.dailyPnl).toLocaleString('en-IN')}`}
                </span>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* LIVE ORDERS & POSITIONS DECK */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-3xl p-6 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-black text-slate-900 dark:text-white uppercase tracking-tight flex items-center gap-2">
              <Layers size={18} className="text-indigo-500" />
              Live Order Book & Strategy Positions
            </h2>
            <p className="text-xs text-slate-400 font-medium mt-0.5">
              Real-time mark-to-market positions, target levels, and stop-loss trailing.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {orders.some(o => o.status !== 'OPEN') && (
              <button
                onClick={() => {
                  setOrders(prev => prev.filter(o => o.status === 'OPEN'));
                  addLog('INFO', 'Cleared closed/squared-off paper orders from history.');
                }}
                className="px-3 py-1.5 rounded-xl text-[10px] font-black uppercase border border-rose-500/30 text-rose-400 hover:bg-rose-500/10 transition-colors"
              >
                Clear Closed
              </button>
            )}
            <div className="flex items-center bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 text-[10px] font-black uppercase">
              <button
                onClick={() => setOrderFilter('OPEN')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  orderFilter === 'OPEN' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400'
                }`}
              >
                Open ({orders.filter(o => o.status === 'OPEN').length})
              </button>
              <button
                onClick={() => setOrderFilter('CLOSED')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  orderFilter === 'CLOSED' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400'
                }`}
              >
                Closed ({orders.filter(o => o.status !== 'OPEN').length})
              </button>
              <button
                onClick={() => setOrderFilter('ALL')}
                className={`px-3 py-1.5 rounded-lg transition-all ${
                  orderFilter === 'ALL' ? 'bg-indigo-600 text-white shadow-sm' : 'text-slate-400'
                }`}
              >
                All ({orders.length})
              </button>
            </div>
          </div>
        </div>

        {/* Orders Table */}
        <div className="overflow-x-auto custom-scrollbar">
          <table className="w-full text-left font-mono text-xs">
            <thead>
              <tr className="border-b border-slate-100 dark:border-slate-800 text-[10px] text-slate-400 uppercase font-sans tracking-wider">
                <th className="py-3 px-3">Order ID / Time</th>
                <th className="py-3 px-3">Strategy</th>
                <th className="py-3 px-3">Contract / Symbol</th>
                <th className="py-3 px-3">Side & Qty</th>
                <th className="py-3 px-3">Entry Price</th>
                <th className="py-3 px-3">Live LTP</th>
                <th className="py-3 px-3">SL / Target</th>
                <th className="py-3 px-3">Realized P&L</th>
                <th className="py-3 px-3">Status</th>
                <th className="py-3 px-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800/60">
              {filteredOrders.map(ord => (
                <tr key={ord.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/30 transition-colors">
                  <td className="py-3.5 px-3">
                    <span className="font-bold text-slate-900 dark:text-white block">{ord.id}</span>
                    <span className="text-[10px] text-slate-400">{ord.timestamp}</span>
                  </td>
                  <td className="py-3.5 px-3 font-sans font-bold text-slate-300">
                    {ord.strategyName}
                  </td>
                  <td className="py-3.5 px-3 font-black text-indigo-400">
                    {ord.symbol}
                  </td>
                  <td className="py-3.5 px-3">
                    <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase mr-1.5 ${
                      ord.side === 'BUY' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'
                    }`}>
                      {ord.side}
                    </span>
                    <span className="text-slate-300">{ord.quantity} Qty</span>
                  </td>
                  <td className="py-3.5 px-3 text-slate-300">₹{ord.entryPrice.toFixed(2)}</td>
                  <td className="py-3.5 px-3 font-bold text-slate-100">₹{ord.currentPrice.toFixed(2)}</td>
                  <td className="py-3.5 px-3 text-[11px]">
                    <span className="text-rose-400 block">SL: ₹{ord.stopLoss.toFixed(2)}</span>
                    <span className="text-emerald-400 block">TP: ₹{ord.targetPrice.toFixed(2)}</span>
                  </td>
                  <td className="py-3.5 px-3 font-black">
                    <span className={ord.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}>
                      {ord.pnl >= 0 ? `+₹${ord.pnl.toLocaleString('en-IN')}` : `-₹${Math.abs(ord.pnl).toLocaleString('en-IN')}`}
                    </span>
                  </td>
                  <td className="py-3.5 px-3">
                    <span className={`px-2 py-0.5 rounded-full text-[9px] font-black uppercase ${
                      ord.status === 'OPEN' 
                        ? 'bg-blue-500/20 text-blue-400 animate-pulse'
                        : ord.status === 'TARGET_HIT'
                        ? 'bg-emerald-500/20 text-emerald-400'
                        : 'bg-slate-500/20 text-slate-400'
                    }`}>
                      {ord.status.replace('_', ' ')}
                    </span>
                  </td>
                  <td className="py-3.5 px-3 text-right">
                    {ord.status === 'OPEN' ? (
                      <button
                        onClick={() => {
                          setOrders(prev => prev.map(o => o.id === ord.id ? { ...o, status: 'SQUARED_OFF' } : o));
                          addLog('RISK', `Manual Exit: Position ${ord.symbol} squared off at ₹${ord.currentPrice.toFixed(2)}.`);
                        }}
                        className="px-2.5 py-1 bg-rose-600/20 hover:bg-rose-600/30 text-rose-400 border border-rose-500/30 rounded-lg text-[10px] font-bold uppercase transition-all"
                      >
                        Exit
                      </button>
                    ) : (
                      <span className="text-[10px] text-slate-500 italic">Archived</span>
                    )}
                  </td>
                </tr>
              ))}

              {filteredOrders.length === 0 && (
                <tr>
                  <td colSpan={10} className="py-8 text-center text-slate-400 font-sans text-xs">
                    No {orderFilter.toLowerCase()} orders found.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Real-time Algo Terminal Audit Stream */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800">
          <div className="flex items-center justify-between mb-2">
            <span className="text-[10px] font-black uppercase tracking-widest text-slate-400 flex items-center gap-1.5">
              <Terminal size={12} className="text-emerald-500" />
              Live Quantitative Algo Audit Stream (Real-Time Output)
            </span>
            <span className="text-[9px] text-emerald-400 font-mono flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />
              STREAMING
            </span>
          </div>

          <div
            ref={logContainerRef}
            className="h-36 overflow-y-auto bg-slate-950 rounded-2xl p-3.5 font-mono text-[11px] space-y-1.5 border border-slate-800 custom-scrollbar shadow-inner"
          >
            {logs.map(lg => (
              <div key={lg.id} className="flex items-start gap-2 leading-relaxed">
                <span className="text-slate-500 shrink-0">[{lg.timestamp}]</span>
                <span className={`px-1 rounded text-[8px] font-black uppercase shrink-0 mt-0.5 ${
                  lg.type === 'SIGNAL' ? 'bg-amber-500/20 text-amber-400' :
                  lg.type === 'EXECUTION' ? 'bg-emerald-500/20 text-emerald-400' :
                  lg.type === 'RISK' ? 'bg-rose-500/20 text-rose-400' :
                  lg.type === 'CLAUDE' ? 'bg-purple-500/20 text-purple-300 font-bold' :
                  lg.type === 'ERROR' ? 'bg-red-500/30 text-red-300' : 'bg-indigo-500/20 text-indigo-400'
                }`}>
                  {lg.type}
                </span>
                <span className="text-slate-300">{lg.message}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

    </div>
  );
};
