import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  BookOpen,
  Bot,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns3,
  Copy,
  ExternalLink,
  Globe,
  Layers,
  Maximize2,
  Minimize2,
  RefreshCw,
  Send,
  Smartphone,
  Terminal,
  TrendingDown,
  TrendingUp,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { YahooQuote } from '../services/yahooFinanceService';
import { MarketHoursStatus } from '../services/marketHoursService';
import { globalLiveTickerService, GlobalLiveTick } from '../services/globalLiveTickerService';
import {
  GlobalAlertEvent,
  GlobalFeedResponse,
  GlobalOpportunity,
  GlobalPaperTrade,
  scanAndRankGlobalMarkets,
  updatePaperTradesFromPrices,
} from '../services/globalMarketEngine';
import {
  formatAssetPrice,
  FusionPaperTrade,
  FusionScannerResult,
  getCorrelationGroup,
  GLOBAL_11_SYMBOL_SET,
  isCryptoBetaSymbol,
  roundToTick,
  TrailingStage,
} from '../services/csifFusionEngine';
import {
  analyzeMonthlyDailyCRT,
  fetchScannerCandles,
  INDIA_CRT_CORE_UNIVERSE,
  MonthlyDailyCRTResult,
} from '../services/scanner5Service';
import type { KathyLienSignal } from '../services/kathyLienSmaEngine';
import type { Ema950Signal } from '../services/ema950Engine';
import type { Ema921Signal } from '../services/ema921Engine';
import type { Nr4Signal } from '../services/nr4BreakoutEngine';
import {
  buildHindiAlertSpeech,
  ensureAlertServiceWorker,
  fireMobileTradeNotification,
  getBrowserNotificationPermission,
  getMobileAlertPrefs,
  readSeenAlertTradeKeys,
  requestMobileNotificationPermission,
  saveMobileAlertPrefs,
  saveSeenAlertTradeKeys,
  speakHindiAlert,
  stopHindiSpeech,
  unlockMobileAudio,
  type MobileAlertPrefs,
} from '../services/mobileAlertService';

interface UnifiedCommandCenterProps {
  darkMode: boolean;
  quotes: Record<string, YahooQuote>;
  marketHours: MarketHoursStatus;
  activeBrokerId: string;
  executionMode: 'PAPER' | 'LIVE';
  isSyncingIndia: boolean;
  onRefreshIndiaQuotes: () => void;
  onOpenTerminal: (view?: 'dashboard' | 'india-crt' | 'algos' | 'option-chain') => void;
  onOpenGlobalIntel: () => void;
  onOpenAlgos5: (tab?: 'scanner' | 'global' | 'paper', triggerScan?: 'india' | 'global', setupId?: string) => void;
  onOpenAiAgent?: () => void;
}

type DeskLayoutMode = 'RADAR' | 'SPLIT_3';
type TerminalSourceFilter = 'ALL' | 'INDIA_TERMINAL' | 'GLOBAL_INTEL' | 'ALGOS_5' | 'KATHY_LIEN' | 'EMA_9_50' | 'EMA_9_21' | 'NR4_BREAKOUT';
type DirectionFilter = 'ALL' | 'BULLISH' | 'BEARISH';

interface LocalIndiaAlgoOrder {
  id: string;
  symbol: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  entryPrice: number;
  currentPrice?: number;
  stopLoss?: number;
  target?: number;
  pnl?: number;
  status: string;
  strategyName?: string;
  timestamp?: string;
  tradeDate?: string;
}

function getIstDateKeyFromMs(tsMs: number): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(new Date(tsMs));
}

function getTodayIstDateKey(): string {
  return getIstDateKeyFromMs(Date.now());
}

function getIstWeekStartDateKey(todayIst: string): string {
  const [y, m, d] = todayIst.split('-').map(Number);
  const utcDate = new Date(Date.UTC(y, (m || 1) - 1, d || 1));
  const dow = utcDate.getUTCDay(); // 0=Sun..6=Sat
  const diffToMonday = dow === 0 ? -6 : 1 - dow;
  utcDate.setUTCDate(utcDate.getUTCDate() + diffToMonday);
  return utcDate.toISOString().slice(0, 10);
}

function extractTradeTimestampMs(rawId: string, explicitMs?: number, tradeDate?: string): number {
  if (explicitMs && Number.isFinite(explicitMs) && explicitMs > 1e12) return explicitMs;
  const epochMatch = rawId.match(/(?:^|\D)(1[6-9]\d{11})(?:\D|$)/);
  if (epochMatch) {
    const parsed = Number(epochMatch[1]);
    if (Number.isFinite(parsed) && parsed > 1e12) return parsed;
  }
  if (tradeDate && /^\d{4}-\d{2}-\d{2}$/.test(tradeDate)) {
    const parsedDate = Date.parse(`${tradeDate}T12:00:00+05:30`);
    if (Number.isFinite(parsedDate)) return parsedDate;
  }
  return Date.now();
}

function readCleanIndiaAlgoOrders(): LocalIndiaAlgoOrder[] {
  const all = readJsonStorage<LocalIndiaAlgoOrder[]>('algo_orders_v2', []);
  if (!Array.isArray(all)) return [];
  try {
    if (!localStorage.getItem('smc_algo_orders_v3_migrated')) {
      const cleaned = all.filter((o) => o && o.status === 'OPEN');
      localStorage.setItem('algo_orders_v2', JSON.stringify(cleaned));
      localStorage.setItem('smc_algo_orders_v3_migrated', '1');
      return cleaned;
    }
  } catch {}
  const monthPrefix = getTodayIstDateKey().slice(0, 7);
  return all.filter((o) => {
    if (!o) return false;
    if (o.status === 'OPEN' || !o.tradeDate) return true;
    return o.tradeDate.startsWith(monthPrefix);
  });
}

interface SnapshotPayload {
  updatedAt: number;
  scannedAt: string;
  rows: FusionScannerResult[];
}

interface UnifiedSignalRow {
  id: string;
  source: 'INDIA_TERMINAL' | 'GLOBAL_INTEL' | 'ALGOS_5' | 'KATHY_LIEN' | 'EMA_9_50' | 'EMA_9_21' | 'NR4_BREAKOUT';
  sourceLabel: string;
  symbol: string;
  displayName: string;
  timeframeLabel: string;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  statusLabel: string;
  isReady: boolean;
  isDeveloping: boolean;
  score: number;
  price: number;
  priceFormatted: string;
  changePercent: number | null;
  entryFormatted: string;
  slFormatted: string;
  targetFormatted: string;
  reason: string;
  currency: 'INR' | 'USD_FX';
  onOpen: () => void;
}

type MarketBucketKey = 'INDIA_NSE' | 'CRYPTO' | 'METALS' | 'FOREX' | 'US_GLOBAL';
type PnlPeriodFilter = 'DAILY' | 'WEEKLY' | 'MONTHLY' | 'ALL';

const MARKET_BUCKET_META: Record<
  MarketBucketKey,
  { label: string; sub: string; currency: 'INR' | 'USD' }
> = {
  INDIA_NSE: {
    label: 'India NSE & BSE Indices',
    sub: 'Nifty, BankNifty, Sensex & FinNifty',
    currency: 'INR',
  },
  CRYPTO: {
    label: 'Cryptocurrency (24/7)',
    sub: 'BTCUSD, ETHUSDT.P, SOLUSD',
    currency: 'USD',
  },
  METALS: {
    label: 'Gold & Silver',
    sub: 'XAUUSDT.P, XAUTUSD.P, XAGUSD',
    currency: 'USD',
  },
  FOREX: {
    label: 'Forex Majors & EUR',
    sub: 'EURAUD, EURNZD, EURUSD, NZDUSD, USDJPY',
    currency: 'USD',
  },
  US_GLOBAL: {
    label: 'Global Indices (US)',
    sub: 'US30, DXY',
    currency: 'USD',
  },
};

const MARKET_BUCKET_ORDER: MarketBucketKey[] = [
  'INDIA_NSE',
  'CRYPTO',
  'METALS',
  'FOREX',
  'US_GLOBAL',
];

function resolveMarketBucket(
  symbol: string,
  currency: 'INR' | 'USD',
  category?: string
): MarketBucketKey {
  if (currency === 'INR') return 'INDIA_NSE';
  const cat = (category || '').toLowerCase();
  const sym = symbol.trim().toUpperCase();
  if (cat.includes('crypto') || sym.includes('BTC') || sym.includes('ETH') || sym.includes('SOL')) {
    return 'CRYPTO';
  }
  if (cat.includes('gold') || cat.includes('silver') || sym.includes('XAU') || sym.includes('XAG')) {
    return 'METALS';
  }
  if (
    cat.includes('forex') ||
    sym === 'NZDUSD' ||
    sym === 'USDJPY' ||
    sym === 'EURAUD' ||
    sym === 'EURNZD' ||
    sym === 'EURUSD'
  ) {
    return 'FOREX';
  }
  return 'US_GLOBAL';
}

interface UnifiedTradeRow {
  id: string;
  engine: 'TERMINAL' | 'GLOBAL' | 'ALGOS_5';
  engineLabel: string;
  symbol: string;
  marketBucket: MarketBucketKey;
  side: 'BUY' | 'SELL';
  qty: number;
  entry: number;
  live: number;
  sl: number;
  target: number;
  pnl: number;
  currency: 'INR' | 'USD';
  formattedEntry: string;
  formattedLive: string;
  formattedPnl: string;
  status: string;
  isOpen: boolean;
  openedAt?: string;
  openedAtMs: number;
  istDateKey: string;
  modelTag?: string;
  trailingStage?: TrailingStage;
  trailingSlActive?: boolean;
  onManage: () => void;
  onSquareOff?: () => void;
}

interface UnifiedAlertRow {
  id: string;
  engine: 'TERMINAL' | 'GLOBAL' | 'ALGOS_5';
  symbol: string;
  direction: 'BULLISH' | 'BEARISH';
  title: string;
  detail: string;
  timeLabel: string;
  onOpen: () => void;
}

function formatInr(val: number | null | undefined): string {
  if (val === null || val === undefined || !Number.isFinite(val) || val <= 0) return '--';
  return `₹${val.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export const UnifiedCommandCenter: React.FC<UnifiedCommandCenterProps> = ({
  quotes,
  marketHours,
  activeBrokerId,
  executionMode,
  isSyncingIndia,
  onRefreshIndiaQuotes,
  onOpenTerminal,
  onOpenGlobalIntel,
  onOpenAlgos5,
  onOpenAiAgent,
}) => {
  const [layoutMode, setLayoutMode] = useState<DeskLayoutMode>(() => {
    const saved = localStorage.getItem('apex_unified_layout_v1');
    return saved === 'SPLIT_3' ? 'SPLIT_3' : 'RADAR';
  });
  const [focusedPane, setFocusedPane] = useState<'NONE' | 'INDIA' | 'GLOBAL' | 'ALGOS5'>('NONE');
  const [sourceFilter, setSourceFilter] = useState<TerminalSourceFilter>('ALL');
  const [dirFilter, setDirFilter] = useState<DirectionFilter>('ALL');
  const [readyOnly, setReadyOnly] = useState<boolean>(false);
  const [tradeStatusFilter, setTradeStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [tradeRegionFilter, setTradeRegionFilter] = useState<'ALL' | 'INDIA' | 'GLOBAL' | MarketBucketKey>('ALL');
  const [pnlPeriodFilter, setPnlPeriodFilter] = useState<PnlPeriodFilter>('DAILY');
  const [calendarMonth, setCalendarMonth] = useState<string>(() => getTodayIstDateKey().slice(0, 7));
  const [calendarMarketFilter, setCalendarMarketFilter] = useState<'ALL' | MarketBucketKey>('ALL');
  const [selectedCalendarDate, setSelectedCalendarDate] = useState<string>(() => getTodayIstDateKey());

  // Live Global Feed & Ticks
  const [globalFeed, setGlobalFeed] = useState<GlobalFeedResponse | null>(null);
  const [globalTicks, setGlobalTicks] = useState<Record<string, GlobalLiveTick>>({});
  const [globalLoading, setGlobalLoading] = useState<boolean>(true);
  const lastTickPatchRef = useRef<number>(0);
  const daemonBootTriggerRef = useRef<boolean>(false);
  const [daemonScanning, setDaemonScanning] = useState<boolean>(false);

  // India Core CRT Scan
  const [indiaCrtRows, setIndiaCrtRows] = useState<MonthlyDailyCRTResult[]>([]);
  const [indiaCrtLoading, setIndiaCrtLoading] = useState<boolean>(false);
  const [indiaCrtSyncedAt, setIndiaCrtSyncedAt] = useState<string>('--');

  // Algos 5.0 Live Snapshots (both India & Global 11)
  const [csifIndiaSnap, setCsifIndiaSnap] = useState<SnapshotPayload | null>(() =>
    readJsonStorage<SnapshotPayload | null>('csif_fusion_india_snapshot_v1', null)
  );
  const [csifGlobalSnap, setCsifGlobalSnap] = useState<SnapshotPayload | null>(() =>
    readJsonStorage<SnapshotPayload | null>('csif_fusion_global_snapshot_v1', null)
  );

  // Paper & Live Trade Books from all 3 engines
  const [indiaOrders, setIndiaOrders] = useState<LocalIndiaAlgoOrder[]>(() =>
    readCleanIndiaAlgoOrders()
  );
  const [globalPaperTrades, setGlobalPaperTrades] = useState<GlobalPaperTrade[]>(() =>
    readJsonStorage<GlobalPaperTrade[]>('apex_global_paper_trades_v1', [])
  );
  const [csifPaperTrades, setCsifPaperTrades] = useState<FusionPaperTrade[]>(() =>
    readJsonStorage<FusionPaperTrade[]>('csif_fusion_paper_v1', [])
  );
  const [globalAlerts, setGlobalAlerts] = useState<GlobalAlertEvent[]>(() =>
    readJsonStorage<GlobalAlertEvent[]>('apex_global_alerts_log_v1', [])
  );
  const [daemonBook, setDaemonBook] = useState<{
    enabled?: boolean;
    autoExecute?: boolean;
    lastRunAt?: string | null;
    globalActiveSetups?: number;
    cycleCount?: number;
    globalTrades: FusionPaperTrade[];
    kathyLienSignals?: KathyLienSignal[];
    ema950Signals?: Ema950Signal[];
    ema921Signals?: Ema921Signal[];
    nr4Signals?: Nr4Signal[];
    recentAlertEvents?: Array<{
      id: string;
      kind: 'OPEN' | 'EXIT';
      symbol: string;
      shortCode: string;
      side: 'BUY' | 'SELL';
      strategyLabel: string;
      price: number;
      stopLoss?: number;
      target?: number;
      pnlText?: string;
      title: string;
      body: string;
      timestampMs: number;
      timeLabel: string;
    }>;
    alertStatus?: {
      enabled: boolean;
      notifyOnOpen: boolean;
      notifyOnExit: boolean;
      ntfyEnabled: boolean;
      ntfyTopic: string;
      hasTelegram: boolean;
      telegramChatId: string;
      whatsappEnabled: boolean;
      whatsappPhone: string;
      whatsappProvider: 'callmebot' | 'meta_cloud' | 'twilio';
      hasWhatsappCreds: boolean;
      lastAlertAt: string | null;
      lastAlertSummary: string | null;
      lastAlertError: string | null;
    };
    riskStatus?: {
      todayIst: string;
      indiaDailyPnl: number;
      indiaDailyLossLimit: number;
      indiaLocked: boolean;
      indiaOpenCount: number;
      indiaMaxOpenPositions: number;
      indiaRiskPerTradeRs: number;
      globalDailyPnl: number;
      globalDailyLossLimit: number;
      globalLocked: boolean;
      globalOpenCount: number;
      globalMaxOpenPositions: number;
      globalRiskPerTradeUsd: number;
    };
    positions: Array<{
      id: string;
      symbol: string;
      shortCode: string;
      strategyCode: string;
      side: 'BUY' | 'SELL';
      instrumentType?: 'OPTION' | 'FUTURES';
      underlyingSymbol?: string;
      optionSymbol?: string;
      optionType?: 'CE' | 'PE';
      strike?: number;
      expiry?: string;
      lotSize?: number;
      lots?: number;
      spotAtEntry?: number;
      delta?: number;
      entry: number;
      stop: number;
      initialStop?: number;
      peakPrice?: number;
      trailingStage?: TrailingStage;
      trailingSlActive?: boolean;
      target: number;
      quantity: number;
      ltp?: number;
      status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'TRAIL_SL_HIT' | 'SQUARED_OFF';
      exitPrice?: number;
      realizedPnl?: number;
      recordedAt: string;
    }>;
    globalLastRunAt?: string | null;
  }>({ globalTrades: [], kathyLienSignals: [], ema950Signals: [], ema921Signals: [], nr4Signals: [], recentAlertEvents: [], positions: [] });

  // Mobile Trade Alerts & Strategy Playbook Modal State
  const [alertModalOpen, setAlertModalOpen] = useState<boolean>(false);
  const [playbookModalOpen, setPlaybookModalOpen] = useState<boolean>(false);
  const [alertPrefs, setAlertPrefs] = useState<MobileAlertPrefs>(() => getMobileAlertPrefs());
  const [notifPerm, setNotifPerm] = useState<NotificationPermission | 'unsupported'>(() =>
    getBrowserNotificationPermission()
  );
  const [liveAlertToast, setLiveAlertToast] = useState<{
    id: string;
    title: string;
    body: string;
    hindiMessage?: string;
    side: 'BUY' | 'SELL';
    kind: 'OPEN' | 'EXIT' | 'TRAIL' | 'SIGNAL';
    timeLabel: string;
  } | null>(null);
  const seenAlertKeysRef = useRef<Set<string>>(readSeenAlertTradeKeys());
  const daemonHydratedForAlertRef = useRef<boolean>(false);
  const localHydratedForAlertRef = useRef<boolean>(false);
  const trailHydratedForAlertRef = useRef<boolean>(false);
  const prevTrailStageRef = useRef<Map<string, string>>(new Map());
  const signalsHydratedForAlertRef = useRef<boolean>(false);
  const seenReadySignalKeysRef = useRef<Set<string>>(new Set());

  // Mobile Alert Modal Form State (synced to 24/7 Server Daemon)
  const [srvNtfyEnabled, setSrvNtfyEnabled] = useState<boolean>(true);
  const [srvNtfyTopic, setSrvNtfyTopic] = useState<string>('');
  const [srvTgBotToken, setSrvTgBotToken] = useState<string>('');
  const [srvTgChatId, setSrvTgChatId] = useState<string>('');
  const [srvWaEnabled, setSrvWaEnabled] = useState<boolean>(false);
  const [srvWaPhone, setSrvWaPhone] = useState<string>('917870641435');
  const [srvWaProvider, setSrvWaProvider] = useState<'callmebot' | 'meta_cloud' | 'twilio'>('callmebot');
  const [srvWaApiKey, setSrvWaApiKey] = useState<string>('');
  const [alertSaving, setAlertSaving] = useState<boolean>(false);
  const [alertTesting, setAlertTesting] = useState<boolean>(false);
  const [alertFeedback, setAlertFeedback] = useState<{ ok: boolean; msg: string } | null>(null);
  const [topicCopied, setTopicCopied] = useState<boolean>(false);

  useEffect(() => {
    ensureAlertServiceWorker();
    const unlock = () => unlockMobileAudio();
    window.addEventListener('pointerdown', unlock, { once: true, passive: true });
    window.addEventListener('touchstart', unlock, { once: true, passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchstart', unlock);
    };
  }, []);

  useEffect(() => {
    saveMobileAlertPrefs(alertPrefs);
  }, [alertPrefs]);

  useEffect(() => {
    try {
      localStorage.setItem('apex_unified_layout_v1', layoutMode);
    } catch {}
  }, [layoutMode]);

  const fetchDaemonState = useCallback(async () => {
    try {
      const resp = await fetch('/api/algos5/daemon', { cache: 'no-store' });
      if (!resp.ok) return;
      const d = await resp.json();
      setDaemonBook({
        enabled: d.enabled !== false,
        autoExecute: d.autoExecute !== false,
        lastRunAt: d.lastRunAt ?? null,
        globalActiveSetups: Number(d.globalActiveSetups ?? 0),
        cycleCount: Number(d.cycleCount ?? 0),
        globalTrades: Array.isArray(d.globalTrades) ? d.globalTrades : [],
        kathyLienSignals: Array.isArray(d.kathyLienSignals) ? d.kathyLienSignals : [],
        ema950Signals: Array.isArray(d.ema950Signals) ? d.ema950Signals : [],
        ema921Signals: Array.isArray(d.ema921Signals) ? d.ema921Signals : [],
        nr4Signals: Array.isArray(d.nr4Signals) ? d.nr4Signals : [],
        recentAlertEvents: Array.isArray(d.recentAlertEvents) ? d.recentAlertEvents : [],
        alertStatus: d.alertStatus ?? undefined,
        riskStatus: d.riskStatus ?? undefined,
        positions: Array.isArray(d.positions) ? d.positions : [],
        globalLastRunAt: d.globalLastRunAt ?? null,
      });
      if (d.alertStatus) {
        setSrvNtfyEnabled(Boolean(d.alertStatus.ntfyEnabled));
        if (d.alertStatus.ntfyTopic) setSrvNtfyTopic((prev) => prev || d.alertStatus.ntfyTopic);
        if (d.alertStatus.telegramChatId) setSrvTgChatId((prev) => prev || d.alertStatus.telegramChatId);
        setSrvWaEnabled(Boolean(d.alertStatus.whatsappEnabled));
        if (d.alertStatus.whatsappPhone) setSrvWaPhone((prev) => prev || d.alertStatus.whatsappPhone);
        if (d.alertStatus.whatsappProvider) setSrvWaProvider(d.alertStatus.whatsappProvider);
      }
      if (!daemonBootTriggerRef.current && !d.globalLastRunAt) {
        daemonBootTriggerRef.current = true;
        fetch('/api/algos5/daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ enabled: true, autoExecute: true, runNow: true }),
        })
          .then((r) => (r.ok ? r.json() : null))
          .then((res) => {
            const nextState = res?.state || res;
            if (nextState && Array.isArray(nextState.globalTrades)) {
              setDaemonBook((prev) => ({
                enabled: nextState.enabled !== false,
                autoExecute: nextState.autoExecute !== false,
                lastRunAt: nextState.lastRunAt ?? null,
                globalActiveSetups: Number(nextState.globalActiveSetups ?? 0),
                cycleCount: Number(nextState.cycleCount ?? 0),
                globalTrades: nextState.globalTrades,
                kathyLienSignals: Array.isArray(nextState.kathyLienSignals) ? nextState.kathyLienSignals : [],
                ema950Signals: Array.isArray(nextState.ema950Signals) ? nextState.ema950Signals : [],
                ema921Signals: Array.isArray(nextState.ema921Signals) ? nextState.ema921Signals : [],
                nr4Signals: Array.isArray(nextState.nr4Signals) ? nextState.nr4Signals : [],
                recentAlertEvents: Array.isArray(nextState.recentAlertEvents) ? nextState.recentAlertEvents : prev.recentAlertEvents,
                alertStatus: nextState.alertStatus ?? prev.alertStatus,
                riskStatus: res?.riskStatus ?? nextState.riskStatus ?? prev.riskStatus,
                positions: Array.isArray(nextState.positions) ? nextState.positions : [],
                globalLastRunAt: nextState.globalLastRunAt ?? null,
              }));
            }
          })
          .catch(() => {});
      }
    } catch {}
  }, []);

  const triggerDaemonScanNow = useCallback(async () => {
    if (daemonScanning) return;
    setDaemonScanning(true);
    try {
      const resp = await fetch('/api/algos5/daemon/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ enabled: true, autoExecute: true, runNow: true }),
      });
      if (resp.ok) {
        const res = await resp.json();
        const nextState = res?.state || res;
        if (nextState && Array.isArray(nextState.globalTrades)) {
          setDaemonBook((prev) => ({
            enabled: nextState.enabled !== false,
            autoExecute: nextState.autoExecute !== false,
            lastRunAt: nextState.lastRunAt ?? null,
            globalActiveSetups: Number(nextState.globalActiveSetups ?? 0),
            cycleCount: Number(nextState.cycleCount ?? 0),
            globalTrades: nextState.globalTrades,
            kathyLienSignals: Array.isArray(nextState.kathyLienSignals) ? nextState.kathyLienSignals : [],
            ema950Signals: Array.isArray(nextState.ema950Signals) ? nextState.ema950Signals : [],
            ema921Signals: Array.isArray(nextState.ema921Signals) ? nextState.ema921Signals : [],
            nr4Signals: Array.isArray(nextState.nr4Signals) ? nextState.nr4Signals : [],
            recentAlertEvents: Array.isArray(nextState.recentAlertEvents) ? nextState.recentAlertEvents : prev.recentAlertEvents,
            alertStatus: nextState.alertStatus ?? prev.alertStatus,
            riskStatus: res?.riskStatus ?? nextState.riskStatus ?? prev.riskStatus,
            positions: Array.isArray(nextState.positions) ? nextState.positions : [],
            globalLastRunAt: nextState.globalLastRunAt ?? null,
          }));
        }
      }
    } catch {} finally {
      setDaemonScanning(false);
    }
  }, [daemonScanning]);

  const syncLocalSnapshots = useCallback(() => {
    setCsifIndiaSnap(readJsonStorage<SnapshotPayload | null>('csif_fusion_india_snapshot_v1', null));
    setCsifGlobalSnap(readJsonStorage<SnapshotPayload | null>('csif_fusion_global_snapshot_v1', null));
    setIndiaOrders(readCleanIndiaAlgoOrders());
    setGlobalPaperTrades(readJsonStorage<GlobalPaperTrade[]>('apex_global_paper_trades_v1', []));
    setCsifPaperTrades(readJsonStorage<FusionPaperTrade[]>('csif_fusion_paper_v1', []));
    setGlobalAlerts(readJsonStorage<GlobalAlertEvent[]>('apex_global_alerts_log_v1', []));
  }, []);

  useEffect(() => {
    fetchDaemonState();
    window.addEventListener('csif-fusion-snapshot-updated', syncLocalSnapshots);
    window.addEventListener('storage', syncLocalSnapshots);
    const localTimer = window.setInterval(syncLocalSnapshots, 2000);
    const daemonTimer = window.setInterval(fetchDaemonState, 4000);
    return () => {
      window.removeEventListener('csif-fusion-snapshot-updated', syncLocalSnapshots);
      window.removeEventListener('storage', syncLocalSnapshots);
      window.clearInterval(localTimer);
      window.clearInterval(daemonTimer);
    };
  }, [syncLocalSnapshots, fetchDaemonState]);

  const fetchGlobalFeed = useCallback(async (force = false) => {
    try {
      const resp = await fetch(`/api/global/intelligence-feed${force ? '?force=1' : ''}`);
      if (!resp.ok) return;
      const json = (await resp.json()) as GlobalFeedResponse;
      if (json.ok && Array.isArray(json.instruments)) {
        setGlobalFeed(json);
      }
    } catch {
      // Keep last valid snapshot if offline
    } finally {
      setGlobalLoading(false);
    }
  }, []);

  const fetchIndiaCoreCrt = useCallback(async () => {
    setIndiaCrtLoading(true);
    try {
      const coreSymbols = INDIA_CRT_CORE_UNIVERSE.filter((u) => u.exchange === 'INDEX').slice(0, 10);
      const syms = coreSymbols.map((u) => u.symbol);
      const dRes = await fetchScannerCandles(syms, '1d', '6mo');
      const analyzed: MonthlyDailyCRTResult[] = [];
      for (const item of coreSymbols) {
        const dBars = dRes.candlesBySymbol?.[item.symbol] || [];
        if (dBars.length >= 35) {
          analyzed.push(analyzeMonthlyDailyCRT(item.symbol, item.name, dBars));
        }
      }
      analyzed.sort((a, b) => b.stage - a.stage);
      setIndiaCrtRows(analyzed);
      setIndiaCrtSyncedAt(new Date().toLocaleTimeString('en-IN', { hour12: false }));
    } catch {
      // Non-fatal fallback
    } finally {
      setIndiaCrtLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchGlobalFeed(false);
    fetchIndiaCoreCrt();
    const id = window.setInterval(() => fetchGlobalFeed(false), 15000);
    return () => window.clearInterval(id);
  }, [fetchGlobalFeed, fetchIndiaCoreCrt]);

  // Subscribe to sub-second Global Live Ticker Service (WS + 2s poll)
  useEffect(() => {
    let pending: number | null = null;
    const unsub = globalLiveTickerService.subscribe((ticks) => {
      const patch = () => {
        lastTickPatchRef.current = Date.now();
        setGlobalTicks(ticks);
        setGlobalFeed((prev) => {
          if (!prev) return prev;
          let changed = false;
          const nextInst = prev.instruments.map((inst) => {
            const t = ticks[inst.symbol];
            if (!t || t.price <= 0) return inst;
            if (t.price !== inst.price || t.timestamp > inst.fetchedAt) {
              changed = true;
              const prev15 = inst.candles['15m'];
              const next15 =
                prev15 && prev15.length > 0
                  ? [
                      ...prev15.slice(0, -1),
                      {
                        ...prev15[prev15.length - 1],
                        close: t.price,
                        high: Math.max(prev15[prev15.length - 1].high, t.price),
                        low: Math.min(prev15[prev15.length - 1].low, t.price),
                      },
                    ]
                  : prev15;
              return {
                ...inst,
                price: t.price,
                change: t.change,
                changePercent: t.changePercent,
                feedSource: t.source,
                isFreshLive: t.isLive || inst.isFreshLive,
                fetchedAt: Math.max(inst.fetchedAt, t.timestamp),
                dataAgeMs: Math.max(0, Date.now() - t.timestamp),
                candles: { ...inst.candles, '15m': next15 },
              };
            }
            return inst;
          });
          if (!changed) return prev;
          return {
            ...prev,
            liveStreamingCount: nextInst.filter((i) => i.isFreshLive).length,
            instruments: nextInst,
          };
        });
      };

      const elapsed = Date.now() - lastTickPatchRef.current;
      if (elapsed >= 350) {
        patch();
      } else if (pending === null) {
        pending = window.setTimeout(() => {
          pending = null;
          patch();
        }, 350 - elapsed);
      }
    });
    return () => {
      unsub();
      if (pending !== null) window.clearTimeout(pending);
    };
  }, []);

  const handleRefreshAll = () => {
    onRefreshIndiaQuotes();
    globalLiveTickerService.refreshNow();
    fetchGlobalFeed(true);
    fetchIndiaCoreCrt();
    triggerDaemonScanNow();
    window.dispatchEvent(new CustomEvent('smc-scanner5-navigate', { detail: { triggerScan: 'global' } }));
  };

  const globalScan = useMemo(() => {
    if (!globalFeed) return null;
    return scanAndRankGlobalMarkets(globalFeed);
  }, [globalFeed]);

  // Automatic Paper Trading + Live MTM sync for Global Market Intelligence directly from Unified Command Center
  useEffect(() => {
    if (!globalScan) return;
    let working = readJsonStorage<GlobalPaperTrade[]>('apex_global_paper_trades_v1', []);
    const purgedNvda = working.some((t) => t.symbol === 'NVDA' || String(t.category) === 'US Equities');
    if (purgedNvda) {
      working = working.filter((t) => t.symbol !== 'NVDA' && String(t.category) !== 'US Equities');
    }
    const { nextTrades, updated } = updatePaperTradesFromPrices(working, globalScan.watchlist);
    working = updated ? nextTrades : working;
    let changed = updated || purgedNvda;

    const autoEnabled = (() => {
      try {
        const s = localStorage.getItem('apex_global_auto_paper_enabled_v1');
        return s === null ? true : s !== 'false';
      } catch {
        return true;
      }
    })();

    if (autoEnabled) {
      const seenKeys = new Set<string>(readJsonStorage<string[]>('apex_global_auto_paper_keys_v1', []));
      const todayKey = new Date().toLocaleDateString('en-CA');
      const nowMs = Date.now();
      const seenSyms = new Set<string>();
      const openGroups = new Set<string>(
        working
          .filter((t) => t.status === 'OPEN')
          .map((t) => getCorrelationGroup(t.symbol))
      );
      let openCryptoCount = working.filter((t) => t.status === 'OPEN' && isCryptoBetaSymbol(t.symbol)).length;

      const candidates = [...globalScan.top5Opportunities, ...globalScan.allDirectionSetups]
        .filter(
          (opp) =>
            opp.classification === 'ENTRY_READY' &&
            opp.isConfirmed &&
            opp.isFreshLive &&
            opp.price > 0 &&
            opp.symbol !== 'NVDA' &&
            opp.confluenceScore >= 80 &&
            opp.mtfBias.alignedCount >= 2 &&
            (opp.direction === 'LONG' ? opp.premiumDiscountPct <= 55 : opp.premiumDiscountPct >= 45)
        )
        .sort((a, b) => b.confluenceScore - a.confluenceScore);

      let keysAdded = false;
      for (const opp of candidates) {
        if (seenSyms.has(opp.symbol)) continue;
        seenSyms.add(opp.symbol);
        const sigKey = `${opp.symbol}|${opp.direction}|${opp.entryPrice.toFixed(opp.decimals)}|${todayKey}`;
        if (seenKeys.has(sigKey)) continue;
        if (working.some((t) => t.status === 'OPEN' && t.symbol === opp.symbol)) continue;
        const recentSl = working.some(
          (t) =>
            t.symbol === opp.symbol &&
            (t.status === 'SL_HIT' || t.status === 'TRAIL_SL_HIT') &&
            nowMs - (t.closedAtMs ?? t.openedAtMs) < 45 * 60_000
        );
        if (recentSl) continue;
        const corrGroup = getCorrelationGroup(opp.symbol);
        if (openGroups.has(corrGroup)) continue;
        if (isCryptoBetaSymbol(opp.symbol) && openCryptoCount >= 2) continue;
        if (working.filter((t) => t.status === 'OPEN').length >= 6) break;
        seenKeys.add(sigKey);
        keysAdded = true;
        changed = true;
        openGroups.add(corrGroup);
        if (isCryptoBetaSymbol(opp.symbol)) openCryptoCount += 1;
        const rawRisk = Math.abs(opp.price - opp.stopLoss);
        const minRisk = opp.price * 0.0012;
        const riskPerUnit = Math.max(rawRisk, minRisk);
        const effectiveStop =
          rawRisk >= minRisk
            ? opp.stopLoss
            : Number((opp.direction === 'LONG' ? opp.price - minRisk : opp.price + minRisk).toFixed(opp.decimals));
        const units = Number((250 / riskPerUnit).toFixed(opp.price < 10 ? 0 : 4));
        working = [
          {
            id: `GP-${Date.now()}-${opp.symbol}`,
            symbol: opp.symbol,
            category: opp.category,
            decimals: opp.decimals,
            direction: opp.direction,
            algorithmName: `${opp.algorithmName} · STRICT`,
            classificationAtEntry: opp.classification,
            confluenceScore: opp.confluenceScore,
            entryPrice: opp.price,
            currentPrice: opp.price,
            stopLoss: effectiveStop,
            initialStopLoss: effectiveStop,
            peakPrice: opp.price,
            trailingStage: 'NONE' as const,
            trailingSlActive: false,
            target1: opp.target1,
            target2: opp.target2,
            target3: opp.target3,
            units: Math.max(0.0001, units),
            riskUsd: 250,
            unrealizedPnlUsd: 0,
            realizedPnlUsd: 0,
            status: 'OPEN' as const,
            openedAtMs: Date.now(),
            openedAtLabel: new Date().toLocaleTimeString('en-US', { hour12: false }),
            tradeDateKey: todayKey,
          },
          ...working,
        ].slice(0, 120);
      }
      if (keysAdded) {
        try {
          localStorage.setItem('apex_global_auto_paper_keys_v1', JSON.stringify(Array.from(seenKeys).slice(-300)));
        } catch {}
      }
    }

    if (changed) {
      try {
        localStorage.setItem('apex_global_paper_trades_v1', JSON.stringify(working.slice(0, 120)));
      } catch {}
      setGlobalPaperTrades(working.slice(0, 120));
    }
  }, [globalScan]);

  // Trigger background CSIF scan on Scanner5Mode (which owns csif_fusion_paper_v1 across all timeframes) & keep server daemon synced
  useEffect(() => {
    const t = window.setTimeout(() => {
      const existing = readJsonStorage<SnapshotPayload | null>('csif_fusion_global_snapshot_v1', null);
      if (!existing || Date.now() - existing.updatedAt > 45000) {
        window.dispatchEvent(new CustomEvent('smc-scanner5-navigate', { detail: { triggerScan: 'global' } }));
      }
      fetchDaemonState();
    }, 800);
    return () => window.clearTimeout(t);
  }, [fetchDaemonState]);

  // Helper to resolve live price for Indian symbols from quotes map
  const resolveIndiaLiveQuote = useCallback(
    (sym: string): YahooQuote | undefined => {
      const clean = sym.toUpperCase();
      if (clean === '^NSEI' || clean === 'NIFTY' || clean === 'NIFTY 50') return quotes['nifty'];
      if (clean === '^NSEBANK' || clean === 'BANKNIFTY' || clean === 'BANK NIFTY') return quotes['bank_nifty'];
      if (clean === '^BSESN' || clean === 'SENSEX') return quotes['sensex'];
      if (clean === 'NIFTY_FIN_SERVICE.NS' || clean === 'FINNIFTY') return quotes['fin_nifty'];
      if (clean === '^NSEMDCP50' || clean === 'MIDCPNIFTY' || clean === 'MIDCAP 50') return quotes['midcap'];
      if (clean === '^NSMIDCP' || clean === 'NIFTY NEXT 50') return quotes['next_50'];
      if (clean === '^CNXIT' || clean === 'NIFTY IT') return quotes['nifty_it'];
      if (clean === '^CNXAUTO' || clean === 'NIFTY AUTO') return quotes['nifty_auto'];
      if (clean === '^CNXFMCG' || clean === 'NIFTY FMCG') return quotes['nifty_fmcg'];
      if (clean === '^CNXPHARMA' || clean === 'NIFTY PHARMA') return quotes['nifty_pharma'];
      if (clean === '^CNXMETAL' || clean === 'NIFTY METAL') return quotes['nifty_metal'];
      if (clean === '^CNXPSUBANK' || clean === 'PSU BANK') return quotes['psu_bank'];
      return Object.values(quotes).find((q) => q.symbol?.toUpperCase() === clean);
    },
    [quotes]
  );

  // Merge all signals from Terminal (India CRT), Global Intel (11 Markets), and Algos 5.0 (India + Global 11)
  const unifiedSignals = useMemo<UnifiedSignalRow[]>(() => {
    const out: UnifiedSignalRow[] = [];

    // 1. Terminal India CRT rows
    for (const row of indiaCrtRows) {
      const liveQ = resolveIndiaLiveQuote(row.symbol);
      const livePrice = liveQ?.price && liveQ.price > 0 ? liveQ.price : row.ltp;
      const isBuy = row.setup === 'BUY' || row.setup.includes('LONG READY');
      const isSell = row.setup === 'SELL' || row.setup.includes('SHORT READY');
      const isReady = isBuy || isSell;
      const isDeveloping = !isReady && row.stage >= 3;
      const score = Math.min(100, row.stage * 18 + (isReady ? 10 : 0));
      out.push({
        id: `IND:${row.symbol}`,
        source: 'INDIA_TERMINAL',
        sourceLabel: 'Terminal India',
        symbol: row.symbol.replace('.NS', ''),
        displayName: row.name,
        timeframeLabel: 'Monthly → Daily CRT',
        direction: row.bias === 'Bullish' ? 'BULLISH' : row.bias === 'Bearish' ? 'BEARISH' : 'NEUTRAL',
        statusLabel: row.setup,
        isReady,
        isDeveloping,
        score,
        price: livePrice,
        priceFormatted: formatInr(livePrice),
        changePercent: liveQ ? liveQ.changePercent : null,
        entryFormatted: formatInr(row.entry),
        slFormatted: formatInr(row.sl),
        targetFormatted: formatInr(row.t1 || row.target),
        reason: row.setupReason || `${row.monthlyStatus} · ${row.entryZoneType}`,
        currency: 'INR',
        onOpen: () => onOpenTerminal('india-crt'),
      });
    }

    // 2. Global Intelligence ranked opportunities
    if (globalScan) {
      for (const opp of globalScan.watchlist as GlobalOpportunity[]) {
        const gTick = globalTicks[opp.symbol];
        const livePrice = gTick && gTick.price > 0 ? gTick.price : opp.price;
        const isReady = opp.classification === 'ENTRY_READY';
        const isDeveloping = opp.classification === 'WAITING_FOR_RETEST' || opp.classification === 'DEVELOPING_SETUP';
        out.push({
          id: `GLB:${opp.symbol}`,
          source: 'GLOBAL_INTEL',
          sourceLabel: 'Global Intel',
          symbol: opp.symbol,
          displayName: opp.name,
          timeframeLabel: `${opp.category} · CRT+SMC`,
          direction: opp.direction === 'LONG' ? 'BULLISH' : 'BEARISH',
          statusLabel: opp.classification.replace(/_/g, ' '),
          isReady,
          isDeveloping,
          score: opp.confluenceScore,
          price: livePrice,
          priceFormatted: formatAssetPrice(livePrice, opp.symbol, 'GLOBAL'),
          changePercent: gTick ? gTick.changePercent : opp.changePercent,
          entryFormatted: formatAssetPrice(opp.entryPrice, opp.symbol, 'GLOBAL'),
          slFormatted: formatAssetPrice(opp.stopLoss, opp.symbol, 'GLOBAL'),
          targetFormatted: formatAssetPrice(opp.target1, opp.symbol, 'GLOBAL'),
          reason: `${opp.crtStatus} · ${opp.fvgStatus}${opp.idmSwept ? ' · IDM✓' : opp.idmLevel !== null ? ' · IDM' : ''}`,
          currency: 'USD_FX',
          onOpen: onOpenGlobalIntel,
        });
      }
    }

    // 3. Algos 5.0 CSIF (India + Global 11) — deduplicated by row.id across snapshots
    const csifSeen = new Set<string>();
    const csifCombined = [...(csifGlobalSnap?.rows || []), ...(csifIndiaSnap?.rows || [])];
    for (const row of csifCombined) {
      if (!row?.id || csifSeen.has(row.id)) continue;
      csifSeen.add(row.id);
      const isGlob = GLOBAL_11_SYMBOL_SET.has(row.symbol) || row.exchange === 'GLOBAL';
      const gTick = isGlob ? globalTicks[row.symbol] : undefined;
      const iQuote = !isGlob ? resolveIndiaLiveQuote(row.symbol) : undefined;
      const livePrice =
        gTick && gTick.price > 0
          ? roundToTick(gTick.price, row.tickSize)
          : iQuote && iQuote.price > 0
          ? roundToTick(iQuote.price, row.tickSize)
          : row.ltp;

      const isReady = row.status === 'BUY' || row.status === 'SELL';
      const isDeveloping = row.status === 'FVG FORMED – RETEST PENDING' || row.status === 'WAIT – FVG NOT FORMED';
      out.push({
        id: `CSIF:${row.id}`,
        source: 'ALGOS_5',
        sourceLabel: isGlob ? 'Algos 5.0 · Global' : 'Algos 5.0 · India',
        symbol: row.shortCode,
        displayName: row.name,
        timeframeLabel: `${row.crtTimeframe} → ${row.entryTimeframe} CSIF`,
        direction: row.direction,
        statusLabel: row.status,
        isReady,
        isDeveloping,
        score: row.setupScore,
        price: livePrice,
        priceFormatted: formatAssetPrice(livePrice, row.symbol, row.exchange, row.tickSize),
        changePercent: gTick ? gTick.changePercent : iQuote ? iQuote.changePercent : null,
        entryFormatted: formatAssetPrice(row.confirmedEntry ?? row.plannedEntry, row.symbol, row.exchange, row.tickSize),
        slFormatted: formatAssetPrice(row.stopLoss, row.symbol, row.exchange, row.tickSize),
        targetFormatted: formatAssetPrice(row.target1_2R, row.symbol, row.exchange, row.tickSize),
        reason: `${row.entryModelMatched !== 'NONE' ? row.entryModelMatched : row.sweepType}${row.idmSwept ? ' · IDM✓' : row.idmLevel !== null ? ' · IDM' : ''}${row.advanceObZone ? ' · AdvOB' : ''} · ${row.locationZone} · MF ${row.moneyFlowAligned ? 'Aligned' : 'Watch'}`,
        currency: isGlob ? 'USD_FX' : 'INR',
        onOpen: () => onOpenAlgos5(isGlob ? 'global' : 'scanner', undefined, row.id),
      });
    }

    // 4. Kathy Lien 20/200 SMA Pullback Strategy (Optimal Market x Timeframe daemon scan)
    for (const kl of daemonBook.kathyLienSignals || []) {
      if (kl.status === 'NO_CROSS') continue;
      const isIndia = kl.exchange === 'INDEX';
      const gTick = !isIndia ? globalTicks[kl.symbol] : undefined;
      const indQ = isIndia ? resolveIndiaLiveQuote(kl.symbol) : undefined;
      const rawLive = gTick && gTick.price > 0 ? gTick.price : indQ && indQ.price > 0 ? indQ.price : kl.ltp;
      const livePrice = roundToTick(rawLive, kl.tickSize);
      const isReady = kl.status === 'ENTRY_READY';
      const isDeveloping = kl.status === 'WAITING_PULLBACK_BREAK';
      out.push({
        id: `KL:${kl.id}`,
        source: 'KATHY_LIEN',
        sourceLabel: `Kathy Lien ${kl.timeframe} SMA${kl.autoTradeEligible ? ' · AUTO' : ''}`,
        symbol: kl.shortCode,
        displayName: kl.name,
        timeframeLabel: `${kl.timeframe} · 20/200 SMA Pullback`,
        direction: kl.side === 'BUY' ? 'BULLISH' : 'BEARISH',
        statusLabel: kl.status === 'ENTRY_READY' ? kl.side : kl.status === 'WAITING_PULLBACK_BREAK' ? 'PULLBACK WAIT' : 'TREND ALIGNED',
        isReady,
        isDeveloping,
        score: kl.score,
        price: livePrice,
        priceFormatted: formatAssetPrice(livePrice, kl.symbol, kl.exchange, kl.tickSize),
        changePercent: gTick ? gTick.changePercent : indQ ? indQ.changePercent : null,
        entryFormatted: formatAssetPrice(kl.entryPrice, kl.symbol, kl.exchange, kl.tickSize),
        slFormatted: formatAssetPrice(kl.stopLoss, kl.symbol, kl.exchange, kl.tickSize),
        targetFormatted: formatAssetPrice(kl.target1_2R, kl.symbol, kl.exchange, kl.tickSize),
        reason: kl.reason,
        currency: isIndia ? 'INR' : 'USD_FX',
        onOpen: () => (isIndia ? onOpenAlgos5('scanner', 'india') : onOpenAlgos5('global')),
      });
    }

    // 5. 9 & 50 EMA Advance Scalping Strategy (ALL Markets · Sideways Market Filtered)
    for (const em of daemonBook.ema950Signals || []) {
      if (em.status === 'NO_SETUP') continue;
      const isIndia = em.exchange === 'INDEX';
      const gTick = !isIndia ? globalTicks[em.symbol] : undefined;
      const indQ = isIndia ? resolveIndiaLiveQuote(em.symbol) : undefined;
      const rawLive = gTick && gTick.price > 0 ? gTick.price : indQ && indQ.price > 0 ? indQ.price : em.ltp;
      const livePrice = roundToTick(rawLive, em.tickSize);
      const isReady = em.status === 'ENTRY_READY';
      const isDeveloping = em.status === 'WAITING_NEXT_CANDLE_BREAK';
      out.push({
        id: `EMA950:${em.id}`,
        source: 'EMA_9_50',
        sourceLabel: `9/50 EMA ${em.timeframe}${em.autoTradeEligible ? ' · AUTO' : ''}`,
        symbol: em.shortCode,
        displayName: em.optionStrikeHint ? `${em.name} (${em.optionStrikeHint})` : em.name,
        timeframeLabel: `${em.timeframe} · ${em.setupLabel}`,
        direction: em.status === 'SIDEWAYS_SKIP' ? 'NEUTRAL' : em.side === 'BUY' ? 'BULLISH' : 'BEARISH',
        statusLabel:
          em.status === 'ENTRY_READY'
            ? em.side
            : em.status === 'WAITING_NEXT_CANDLE_BREAK'
            ? 'WAITING BREAK'
            : 'SIDEWAYS SKIP',
        isReady,
        isDeveloping,
        score: em.score,
        price: livePrice,
        priceFormatted: formatAssetPrice(livePrice, em.symbol, em.exchange, em.tickSize),
        changePercent: gTick ? gTick.changePercent : indQ ? indQ.changePercent : null,
        entryFormatted: formatAssetPrice(em.entryPrice, em.symbol, em.exchange, em.tickSize),
        slFormatted: formatAssetPrice(em.stopLoss, em.symbol, em.exchange, em.tickSize),
        targetFormatted: formatAssetPrice(em.target1_2R, em.symbol, em.exchange, em.tickSize),
        reason: em.reason,
        currency: isIndia ? 'INR' : 'USD_FX',
        onOpen: () => (isIndia ? onOpenAlgos5('scanner', 'india') : onOpenAlgos5('global')),
      });
    }

    // 6. NR4 Volatility Coil Breakout (1:3.5R T1 / 1:4R T2 High-RR Strategy)
    for (const nr of daemonBook.nr4Signals || []) {
      if (nr.status === 'NO_SETUP') continue;
      const isIndia = nr.exchange === 'INDEX';
      const gTick = !isIndia ? globalTicks[nr.symbol] : undefined;
      const indQ = isIndia ? resolveIndiaLiveQuote(nr.symbol) : undefined;
      const rawLive = gTick && gTick.price > 0 ? gTick.price : indQ && indQ.price > 0 ? indQ.price : nr.ltp;
      const livePrice = roundToTick(rawLive, nr.tickSize);
      const isReady = nr.status === 'ENTRY_READY';
      const isDeveloping = nr.status === 'COIL_ARMED';
      out.push({
        id: `NR4:${nr.id}`,
        source: 'NR4_BREAKOUT',
        sourceLabel: `NR4 Coil ${nr.timeframe} (1:3.5R)${nr.autoTradeEligible ? ' · AUTO' : ''}`,
        symbol: nr.shortCode,
        displayName: nr.name,
        timeframeLabel: `${nr.timeframe} · NR4 Coil Breakout (${Math.round(nr.nr4RangeRatio * 100)}% ATR)`,
        direction: nr.side === 'BUY' ? 'BULLISH' : 'BEARISH',
        statusLabel: nr.status === 'ENTRY_READY' ? nr.side : nr.status === 'COIL_ARMED' ? 'COIL ARMED' : 'TREND ALIGNED',
        isReady,
        isDeveloping,
        score: nr.score,
        price: livePrice,
        priceFormatted: formatAssetPrice(livePrice, nr.symbol, nr.exchange, nr.tickSize),
        changePercent: gTick ? gTick.changePercent : indQ ? indQ.changePercent : null,
        entryFormatted: formatAssetPrice(nr.entryPrice, nr.symbol, nr.exchange, nr.tickSize),
        slFormatted: formatAssetPrice(nr.stopLoss, nr.symbol, nr.exchange, nr.tickSize),
        targetFormatted: formatAssetPrice(nr.target1_3R, nr.symbol, nr.exchange, nr.tickSize),
        reason: nr.reason,
        currency: isIndia ? 'INR' : 'USD_FX',
        onOpen: () => (isIndia ? onOpenAlgos5('scanner', 'india') : onOpenAlgos5('global')),
      });
    }

    // 7. 9-21 EMA Video Indicator Strategy (Crossover + <=5-bar Pullback Break + P3 Opp-Touch Re-Entry)
    for (const e921 of daemonBook.ema921Signals || []) {
      if (e921.status === 'NO_SETUP') continue;
      const isIndia = e921.exchange === 'INDEX';
      const gTick = !isIndia ? globalTicks[e921.symbol] : undefined;
      const indQ = isIndia ? resolveIndiaLiveQuote(e921.symbol) : undefined;
      const rawLive = gTick && gTick.price > 0 ? gTick.price : indQ && indQ.price > 0 ? indQ.price : e921.ltp;
      const livePrice = roundToTick(rawLive, e921.tickSize);
      const isReady = e921.status === 'ENTRY_READY';
      const isDeveloping = e921.status === 'PULLBACK_WAITING_BREAK' || e921.status === 'P3_TOUCH_WAIT';
      out.push({
        id: `EMA921:${e921.id}`,
        source: 'EMA_9_21',
        sourceLabel: `9-21 EMA ${e921.timeframe}${e921.autoTradeEligible ? ' · AUTO' : ''}`,
        symbol: e921.shortCode,
        displayName: e921.optionStrikeHint ? `${e921.name} (${e921.optionStrikeHint})` : e921.name,
        timeframeLabel: `${e921.timeframe} · ${e921.entryLabel} (HTF ${e921.htfTrend})`,
        direction: e921.status === 'SIDEWAYS_NO_BREAK' ? 'NEUTRAL' : e921.side === 'BUY' ? 'BULLISH' : 'BEARISH',
        statusLabel:
          e921.status === 'ENTRY_READY'
            ? `${e921.side} (${e921.entryKind === 'P3_REENTRY' ? 'P3' : 'PB'})`
            : e921.status === 'PULLBACK_WAITING_BREAK'
            ? 'PULLBACK BREAK WAIT'
            : e921.status === 'P3_TOUCH_WAIT'
            ? 'P3 TOUCH WAIT'
            : 'SIDEWAYS SKIP',
        isReady,
        isDeveloping,
        score: e921.score,
        price: livePrice,
        priceFormatted: formatAssetPrice(livePrice, e921.symbol, e921.exchange, e921.tickSize),
        changePercent: gTick ? gTick.changePercent : indQ ? indQ.changePercent : null,
        entryFormatted: formatAssetPrice(e921.entryPrice, e921.symbol, e921.exchange, e921.tickSize),
        slFormatted: formatAssetPrice(e921.stopLoss, e921.symbol, e921.exchange, e921.tickSize),
        targetFormatted: formatAssetPrice(e921.target1_2R, e921.symbol, e921.exchange, e921.tickSize),
        reason: e921.reason,
        currency: isIndia ? 'INR' : 'USD_FX',
        onOpen: () => (isIndia ? onOpenAlgos5('scanner', 'india') : onOpenAlgos5('global')),
      });
    }

    const dedupedOut: UnifiedSignalRow[] = [];
    const seenSignalIds = new Set<string>();
    for (const item of out) {
      if (seenSignalIds.has(item.id)) continue;
      seenSignalIds.add(item.id);
      dedupedOut.push(item);
    }

    dedupedOut.sort((a, b) => {
      if (a.isReady !== b.isReady) return a.isReady ? -1 : 1;
      if (a.isDeveloping !== b.isDeveloping) return a.isDeveloping ? -1 : 1;
      return b.score - a.score;
    });
    return dedupedOut;
  }, [
    indiaCrtRows,
    resolveIndiaLiveQuote,
    globalScan,
    globalTicks,
    csifGlobalSnap,
    csifIndiaSnap,
    daemonBook.kathyLienSignals,
    daemonBook.ema950Signals,
    daemonBook.ema921Signals,
    daemonBook.nr4Signals,
    onOpenTerminal,
    onOpenGlobalIntel,
    onOpenAlgos5,
  ]);

  const filteredSignals = useMemo(() => {
    return unifiedSignals.filter((row) => {
      if (sourceFilter !== 'ALL' && row.source !== sourceFilter) return false;
      if (dirFilter !== 'ALL' && row.direction !== dirFilter) return false;
      if (
        readyOnly &&
        !row.isReady &&
        row.statusLabel !== 'WAITING FOR RETEST' &&
        row.statusLabel !== 'FVG FORMED – RETEST PENDING' &&
        row.statusLabel !== 'PULLBACK WAIT' &&
        row.statusLabel !== 'WAITING BREAK' &&
        row.statusLabel !== 'PULLBACK BREAK WAIT' &&
        row.statusLabel !== 'P3 TOUCH WAIT' &&
        row.statusLabel !== 'COIL ARMED'
      ) {
        return false;
      }
      return true;
    });
  }, [unifiedSignals, sourceFilter, dirFilter, readyOnly]);

  const squareOffUnifiedTrade = useCallback(
    async (kind: 'IND' | 'GLB' | 'CSIF' | 'DMN_GLB' | 'DMN_IND', rawId: string, exitPrice: number, pnl: number) => {
      const nowLabel = new Date().toLocaleTimeString('en-IN', { hour12: false });
      if (kind === 'DMN_GLB' || kind === 'DMN_IND') {
        try {
          await fetch('/api/algos5/daemon/config', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(kind === 'DMN_GLB' ? { closeGlobalTradeId: rawId } : { closePositionId: rawId }),
          });
          fetchDaemonState();
          window.dispatchEvent(new Event('csif-external-paper-trade-sync'));
        } catch {}
        return;
      }
      if (kind === 'IND') {
        const next = readJsonStorage<LocalIndiaAlgoOrder[]>('algo_orders_v2', []).map((o) =>
          o.id === rawId && o.status === 'OPEN' ? { ...o, status: 'CLOSED', currentPrice: exitPrice, pnl } : o
        );
        try { localStorage.setItem('algo_orders_v2', JSON.stringify(next)); } catch {}
        setIndiaOrders(next);
      } else if (kind === 'GLB') {
        const next = readJsonStorage<GlobalPaperTrade[]>('apex_global_paper_trades_v1', []).map((g) =>
          g.id === rawId && g.status === 'OPEN'
            ? { ...g, status: 'CLOSED_MANUAL' as const, currentPrice: exitPrice, realizedPnlUsd: pnl, closedAtMs: Date.now() }
            : g
        );
        try { localStorage.setItem('apex_global_paper_trades_v1', JSON.stringify(next)); } catch {}
        setGlobalPaperTrades(next);
      } else if (kind === 'CSIF') {
        const next = readJsonStorage<FusionPaperTrade[]>('csif_fusion_paper_v1', []).map((c) =>
          c.id === rawId && c.status === 'OPEN'
            ? { ...c, status: 'SQUARED_OFF' as const, ltp: exitPrice, realizedPnl: pnl, closedAt: nowLabel }
            : c
        );
        try { localStorage.setItem('csif_fusion_paper_v1', JSON.stringify(next)); } catch {}
        setCsifPaperTrades(next);
        window.dispatchEvent(new Event('csif-external-paper-trade-sync'));
      }
    },
    [fetchDaemonState]
  );

  const clearClosedIndiaHistory = useCallback(() => {
    const remainingOrders = readJsonStorage<LocalIndiaAlgoOrder[]>('algo_orders_v2', []).filter(
      (o) => o.status === 'OPEN'
    );
    try {
      localStorage.setItem('algo_orders_v2', JSON.stringify(remainingOrders));
    } catch {}
    setIndiaOrders(remainingOrders);

    const remainingCsif = readJsonStorage<FusionPaperTrade[]>('csif_fusion_paper_v1', []).filter(
      (c) => GLOBAL_11_SYMBOL_SET.has(c.symbol) || c.status === 'OPEN'
    );
    try {
      localStorage.setItem('csif_fusion_paper_v1', JSON.stringify(remainingCsif));
    } catch {}
    setCsifPaperTrades(remainingCsif);
    window.dispatchEvent(new Event('csif-external-paper-trade-sync'));
    window.dispatchEvent(new Event('csif-fusion-snapshot-updated'));
  }, []);

  // Unified Open + Cut/Closed Trades across all 3 engines + 24/7 Server Daemon
  const unifiedAllTrades = useMemo<UnifiedTradeRow[]>(() => {
    const list: UnifiedTradeRow[] = [];
    const seenSignalKeys = new Set<string>();

    for (const o of indiaOrders) {
      const isOpen = o.status === 'OPEN';
      const q = resolveIndiaLiveQuote(o.symbol);
      const live = isOpen && q && q.price > 0 ? q.price : o.currentPrice || o.entryPrice;
      const dir = o.side === 'BUY' ? 1 : -1;
      const pnl = isOpen
        ? Number(((live - o.entryPrice) * o.quantity * dir).toFixed(2))
        : Number((Number(o.pnl) || 0).toFixed(2));
      const tsMs = extractTradeTimestampMs(o.id, undefined, o.tradeDate);
      list.push({
        id: `IND:${o.id}`,
        engine: 'TERMINAL',
        engineLabel: 'India Algo Bots',
        symbol: o.symbol,
        marketBucket: 'INDIA_NSE',
        side: o.side,
        qty: o.quantity,
        entry: o.entryPrice,
        live,
        sl: o.stopLoss || 0,
        target: o.target || 0,
        pnl,
        currency: 'INR',
        formattedEntry: formatInr(o.entryPrice),
        formattedLive: formatInr(live),
        formattedPnl: `${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
        status: o.status,
        isOpen,
        openedAt: o.timestamp || '--',
        openedAtMs: tsMs,
        istDateKey: o.tradeDate || getIstDateKeyFromMs(tsMs),
        modelTag: o.strategyName || 'Algo Bot',
        onManage: () => onOpenTerminal('algos'),
        onSquareOff: isOpen ? () => squareOffUnifiedTrade('IND', o.id, live, pnl) : undefined,
      });
    }

    for (const g of globalPaperTrades) {
      const isOpen = g.status === 'OPEN';
      const live = isOpen ? (globalTicks[g.symbol]?.price || g.currentPrice) : g.currentPrice;
      const dir = g.direction === 'LONG' ? 1 : -1;
      const pnl = isOpen
        ? Number(((live - g.entryPrice) * g.units * dir).toFixed(2))
        : Number((Number(g.realizedPnlUsd) || 0).toFixed(2));
      const tsMs = extractTradeTimestampMs(g.id, g.openedAtMs, g.tradeDateKey);
      list.push({
        id: `GLB:${g.id}`,
        engine: 'GLOBAL',
        engineLabel: 'Global Intel',
        symbol: g.symbol,
        marketBucket: resolveMarketBucket(g.symbol, 'USD', g.category),
        side: g.direction === 'LONG' ? 'BUY' : 'SELL',
        qty: g.units,
        entry: g.entryPrice,
        live,
        sl: g.stopLoss,
        target: g.target1,
        pnl,
        currency: 'USD',
        formattedEntry: formatAssetPrice(g.entryPrice, g.symbol, 'GLOBAL'),
        formattedLive: formatAssetPrice(live, g.symbol, 'GLOBAL'),
        formattedPnl: `${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`,
        status: g.status,
        isOpen,
        openedAt: g.openedAtLabel || '--',
        openedAtMs: tsMs,
        istDateKey: getIstDateKeyFromMs(tsMs),
        modelTag: g.algorithmName,
        trailingStage: g.trailingStage,
        trailingSlActive: g.trailingSlActive,
        onManage: onOpenGlobalIntel,
        onSquareOff: isOpen ? () => squareOffUnifiedTrade('GLB', g.id, live, pnl) : undefined,
      });
    }

    for (const c of csifPaperTrades) {
      const isOpen = c.status === 'OPEN';
      const isGlob = GLOBAL_11_SYMBOL_SET.has(c.symbol);
      const isOption = c.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(c.optionSymbol || c.shortCode || '');
      const live = isOpen
        ? (isOption
            ? c.ltp
            : isGlob
            ? globalTicks[c.symbol]?.price || c.ltp
            : resolveIndiaLiveQuote(c.symbol)?.price || c.ltp)
        : c.ltp;
      const dir = c.side === 'BUY' ? 1 : -1;
      const pnl = isOpen
        ? Number(((live - c.entry) * c.quantity * dir).toFixed(2))
        : Number((Number(c.realizedPnl) || 0).toFixed(2));
      if (c.signalKey) seenSignalKeys.add(c.signalKey);
      const tsMs = extractTradeTimestampMs(c.id);
      const displaySym = isOption ? (c.optionSymbol || c.shortCode) : c.shortCode;
      const lotText = isOption && c.lots ? `${c.lots}L (${c.quantity}q) · ` : '';
      list.push({
        id: `CSIF:${c.id}`,
        engine: 'ALGOS_5',
        engineLabel: isGlob ? 'Algos 5.0 Futures' : isOption ? 'Algos 5.0 Options' : 'Algos 5.0 India',
        symbol: displaySym,
        marketBucket: resolveMarketBucket(c.symbol, isGlob ? 'USD' : 'INR'),
        side: c.side,
        qty: c.quantity,
        entry: c.entry,
        live,
        sl: c.stopLoss,
        target: c.target1_2R,
        pnl,
        currency: isGlob ? 'USD' : 'INR',
        formattedEntry: isOption ? formatInr(c.entry) : formatAssetPrice(c.entry, c.symbol, isGlob ? 'GLOBAL' : 'NSE'),
        formattedLive: isOption ? formatInr(live) : formatAssetPrice(live, c.symbol, isGlob ? 'GLOBAL' : 'NSE'),
        formattedPnl: isGlob
          ? `${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`
          : `${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
        status: c.status,
        isOpen,
        openedAt: c.openedAt || '--',
        openedAtMs: tsMs,
        istDateKey: getIstDateKeyFromMs(tsMs),
        modelTag: `${lotText}${c.pairLabel} · ${c.entryModel}${c.autoExecuted ? ' · AUTO' : ''}`,
        trailingStage: c.trailingStage,
        trailingSlActive: c.trailingSlActive,
        onManage: () => onOpenAlgos5('paper'),
        onSquareOff: isOpen ? () => squareOffUnifiedTrade('CSIF', c.id, live, pnl) : undefined,
      });
    }

    for (const dt of daemonBook.globalTrades) {
      if (dt.signalKey && seenSignalKeys.has(dt.signalKey)) continue;
      const isOpen = dt.status === 'OPEN';
      const live = isOpen ? (globalTicks[dt.symbol]?.price || dt.ltp) : dt.ltp;
      const dir = dt.side === 'BUY' ? 1 : -1;
      const pnl = isOpen
        ? Number(((live - dt.entry) * dt.quantity * dir).toFixed(2))
        : Number((Number(dt.realizedPnl) || 0).toFixed(2));
      const tsMs = extractTradeTimestampMs(dt.id);
      list.push({
        id: `DMN_GLB:${dt.id}`,
        engine: 'ALGOS_5',
        engineLabel: '24/7 Futures Daemon',
        symbol: dt.shortCode,
        marketBucket: resolveMarketBucket(dt.symbol, 'USD'),
        side: dt.side,
        qty: dt.quantity,
        entry: dt.entry,
        live,
        sl: dt.stopLoss,
        target: dt.target1_2R,
        pnl,
        currency: 'USD',
        formattedEntry: formatAssetPrice(dt.entry, dt.symbol, 'GLOBAL'),
        formattedLive: formatAssetPrice(live, dt.symbol, 'GLOBAL'),
        formattedPnl: `${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`,
        status: dt.status,
        isOpen,
        openedAt: dt.openedAt || '--',
        openedAtMs: tsMs,
        istDateKey: getIstDateKeyFromMs(tsMs),
        modelTag: `${dt.pairLabel} · ${dt.entryModel} · FUT`,
        trailingStage: dt.trailingStage,
        trailingSlActive: dt.trailingSlActive,
        onManage: () => onOpenAlgos5('paper'),
        onSquareOff: isOpen ? () => squareOffUnifiedTrade('DMN_GLB', dt.id, live, pnl) : undefined,
      });
    }

    for (const dp of daemonBook.positions) {
      const isOpen = dp.status === 'OPEN';
      const isOption = dp.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(dp.optionSymbol || dp.shortCode || '');
      const q = isOption ? null : resolveIndiaLiveQuote(dp.symbol);
      const live = isOpen
        ? (isOption
            ? ((dp.ltp && dp.ltp > 0 ? dp.ltp : 0) || dp.peakPrice || dp.entry)
            : ((q && q.price > 0 ? q.price : 0) || (dp.ltp && dp.ltp > 0 ? dp.ltp : 0) || dp.peakPrice || dp.entry))
        : (dp.exitPrice || dp.ltp || dp.entry);
      const dir = dp.side === 'BUY' ? 1 : -1;
      const pnl = isOpen
        ? Number(((live - dp.entry) * dp.quantity * dir).toFixed(2))
        : Number((Number(dp.realizedPnl) || 0).toFixed(2));
      const tsMs = extractTradeTimestampMs(dp.id);
      const displaySym = isOption ? (dp.optionSymbol || dp.shortCode) : dp.shortCode;
      const lotTag = isOption && dp.lots ? `${dp.lots}L (${dp.lotSize || dp.quantity}q)${dp.expiry ? ` · ${dp.expiry}` : ''} · ` : '';
      list.push({
        id: `DMN_IND:${dp.id}`,
        engine: 'ALGOS_5',
        engineLabel: isOption ? 'India Option Daemon' : 'Server India Daemon',
        symbol: displaySym,
        marketBucket: 'INDIA_NSE',
        side: dp.side,
        qty: dp.quantity,
        entry: dp.entry,
        live,
        sl: dp.stop,
        target: dp.target,
        pnl,
        currency: 'INR',
        formattedEntry: formatInr(dp.entry),
        formattedLive: formatInr(live),
        formattedPnl: `${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
        status: dp.status,
        isOpen,
        openedAt: dp.recordedAt || '--',
        openedAtMs: tsMs,
        istDateKey: getIstDateKeyFromMs(tsMs),
        modelTag: `${lotTag}${dp.strategyCode} · ${isOption ? 'OPT' : '24/7'}`,
        trailingStage: dp.trailingStage,
        trailingSlActive: dp.trailingSlActive,
        onManage: () => onOpenAlgos5('paper'),
        onSquareOff: isOpen ? () => squareOffUnifiedTrade('DMN_IND', dp.id, live, pnl) : undefined,
      });
    }

    const seenTradeIds = new Set<string>();
    return list
      .filter((t) => {
        if (seenTradeIds.has(t.id)) return false;
        seenTradeIds.add(t.id);
        return true;
      })
      .sort((a, b) => {
        if (a.isOpen !== b.isOpen) return a.isOpen ? -1 : 1;
        return b.openedAtMs - a.openedAtMs;
      });
  }, [
    indiaOrders,
    globalPaperTrades,
    csifPaperTrades,
    daemonBook,
    resolveIndiaLiveQuote,
    globalTicks,
    onOpenTerminal,
    onOpenGlobalIntel,
    onOpenAlgos5,
    squareOffUnifiedTrade,
  ]);

  const unifiedTrades = useMemo(
    () => unifiedAllTrades.filter((t) => t.isOpen),
    [unifiedAllTrades]
  );

  // Real-time Mobile Alert + Hindi Voice Watcher: fires OS notification, chime, vibration, Hindi speech & toast on trade open/exit/trailing SL
  useEffect(() => {
    const seen = seenAlertKeysRef.current;
    const nowMs = Date.now();
    let seenDirty = false;
    const hasDaemonData =
      daemonBook.globalTrades.length > 0 ||
      daemonBook.positions.length > 0 ||
      (daemonBook.recentAlertEvents?.length ?? 0) > 0 ||
      Boolean(daemonBook.globalLastRunAt || daemonBook.lastRunAt);

    // 1. Watch 24/7 Server Daemon recentAlertEvents (instant mirror for mobile browser + Hindi Voice)
    const srvEvents = daemonBook.recentAlertEvents ?? [];
    if (hasDaemonData) {
      if (!daemonHydratedForAlertRef.current) {
        daemonHydratedForAlertRef.current = true;
        for (const ev of srvEvents) {
          const evKey = `SRV:${ev.id}`;
          if (!seen.has(evKey) && nowMs - ev.timestampMs > 2 * 60_000) {
            seen.add(evKey);
            seenDirty = true;
          }
        }
      }
      for (const ev of srvEvents) {
        const evKey = `SRV:${ev.id}`;
        if (seen.has(evKey)) continue;
        seen.add(evKey);
        seenDirty = true;
        if (nowMs - ev.timestampMs <= 5 * 60_000) {
          const allowType =
            (ev.kind === 'OPEN' && alertPrefs.notifyOnOpen) ||
            (ev.kind === 'EXIT' && alertPrefs.notifyOnExit);
          if (allowType) {
            const hindiText = buildHindiAlertSpeech({
              eventType: ev.kind,
              symbol: ev.symbol,
              shortCode: ev.shortCode,
              side: ev.side,
              strategyLabel: ev.strategyLabel,
              price: ev.price,
              stopLoss: ev.stopLoss,
              target: ev.target,
              pnlText: ev.pnlText,
              title: ev.title,
              body: ev.body,
            });
            setLiveAlertToast({
              id: ev.id,
              title: ev.title,
              body: ev.body,
              hindiMessage: hindiText,
              side: ev.side,
              kind: ev.kind,
              timeLabel: ev.timeLabel,
            });
            void fireMobileTradeNotification({
              title: ev.title,
              body: ev.body,
              tag: evKey,
              kind: ev.kind === 'EXIT' ? 'EXIT' : ev.side,
              hindiText,
            });
          }
        }
      }
    }

    // 2. Watch unifiedAllTrades (covers Global Intel, India Algo Bots, Algos 5.0 & Kathy Lien trades)
    const isInitialLocal = !localHydratedForAlertRef.current;
    if (isInitialLocal) {
      localHydratedForAlertRef.current = true;
    }

    for (const t of unifiedAllTrades) {
      const stateKey = `TRD:${t.id}:${t.isOpen ? 'OPEN' : t.status}`;
      if (seen.has(stateKey)) continue;

      const isDaemonTrade = t.id.startsWith('DMN');
      const isFreshTrade = nowMs - t.openedAtMs < 5 * 60_000;

      // On first mount, seed historical trades silently unless newly opened within last 2 mins
      if (isInitialLocal && !isFreshTrade) {
        seen.add(stateKey);
        seenDirty = true;
        continue;
      }
      if (isDaemonTrade && !hasDaemonData) {
        seen.add(stateKey);
        seenDirty = true;
        continue;
      }

      seen.add(stateKey);
      seenDirty = true;

      // Daemon trades already emit recentAlertEvents; avoid double-toasting when SRV event handles them,
      // while ensuring client-only trades (GLB:, IND:, CSIF:) always fire mobile alert, Hindi voice & server relay.
      if (!isDaemonTrade) {
        const kind: 'OPEN' | 'EXIT' = t.isOpen ? 'OPEN' : 'EXIT';
        const allowType =
          (kind === 'OPEN' && alertPrefs.notifyOnOpen) ||
          (kind === 'EXIT' && alertPrefs.notifyOnExit);
        if (allowType) {
          const title =
            kind === 'OPEN'
              ? `NEW TRADE: ${t.side} ${t.symbol}`
              : `${t.status.replace(/_/g, ' ')}: ${t.symbol}`;
          const body =
            kind === 'OPEN'
              ? `${t.engineLabel} (${t.modelTag})\nEntry: ${t.formattedEntry} | Live: ${t.formattedLive}`
              : `${t.side} ${t.symbol} (${t.modelTag}) closed · PnL: ${t.formattedPnl}`;
          const timeLabel = new Date().toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour12: false,
          });
          const hindiText = buildHindiAlertSpeech({
            eventType: kind,
            symbol: t.symbol,
            shortCode: t.symbol,
            side: t.side,
            strategyLabel: `${t.engineLabel} · ${t.modelTag}`,
            price: t.isOpen ? t.entry : t.live,
            stopLoss: t.sl || undefined,
            target: t.target || undefined,
            pnlText: kind === 'EXIT' ? t.formattedPnl : undefined,
            status: t.status,
            currency: t.currency,
            title,
            body,
          });
          setLiveAlertToast({
            id: stateKey,
            title,
            body,
            hindiMessage: hindiText,
            side: t.side,
            kind,
            timeLabel,
          });
          void fireMobileTradeNotification({
            title,
            body,
            tag: stateKey,
            kind: kind === 'EXIT' ? 'EXIT' : t.side,
            hindiText,
          });
          // Relay client-generated trade to server alert dispatcher (ntfy / Telegram / WhatsApp)
          fetch('/api/algos5/alerts/client-trade', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              dedupeKey: stateKey,
              kind,
              symbol: t.symbol,
              shortCode: t.symbol,
              side: t.side,
              strategyLabel: `${t.engineLabel} · ${t.modelTag}`,
              price: t.isOpen ? t.entry : t.live,
              stopLoss: t.sl || undefined,
              target: t.target || undefined,
              pnlText: kind === 'EXIT' ? t.formattedPnl : undefined,
              title,
              body,
            }),
          }).catch(() => {});
        }
      }
    }

    // 3. Watch Trailing SL Stage Locks (BREAKEVEN / TRAILING / RUNNER) across all open trades
    const trailMap = prevTrailStageRef.current;
    if (!trailHydratedForAlertRef.current) {
      if (hasDaemonData || unifiedAllTrades.length > 0) {
        trailHydratedForAlertRef.current = true;
        for (const t of unifiedAllTrades) {
          if (t.isOpen) {
            trailMap.set(t.id, t.trailingStage || 'NONE');
          }
        }
      }
    } else {
      for (const t of unifiedAllTrades) {
        if (!t.isOpen) continue;
        const curStage = t.trailingStage || 'NONE';
        const prevStage = trailMap.get(t.id);
        trailMap.set(t.id, curStage);

        if (
          curStage !== 'NONE' &&
          prevStage !== undefined &&
          prevStage !== curStage &&
          alertPrefs.notifyOnTrailing
        ) {
          const trailKey = `TRAIL:${t.id}:${curStage}`;
          if (seen.has(trailKey)) continue;
          seen.add(trailKey);
          seenDirty = true;

          const hindiText = buildHindiAlertSpeech({
            eventType: 'TRAIL',
            symbol: t.symbol,
            shortCode: t.symbol,
            side: t.side,
            trailingStage: curStage,
            stopLoss: t.sl,
            price: t.live,
            currency: t.currency,
          });
          const title = `TRAILING SL (${curStage}): ${t.symbol}`;
          const body = `${t.side} ${t.symbol} SL trailed & locked @ ${t.currency === 'INR' ? '₹' : '$'}${t.sl}`;
          const timeLabel = new Date().toLocaleTimeString('en-IN', {
            timeZone: 'Asia/Kolkata',
            hour12: false,
          });
          setLiveAlertToast({
            id: trailKey,
            title,
            body,
            hindiMessage: hindiText,
            side: t.side,
            kind: 'TRAIL',
            timeLabel,
          });
          void fireMobileTradeNotification({
            title,
            body,
            tag: trailKey,
            kind: 'EXIT',
            hindiText,
          });
        }
      }
    }

    if (seenDirty) {
      saveSeenAlertTradeKeys(seen);
    }
  }, [
    unifiedAllTrades,
    daemonBook.recentAlertEvents,
    daemonBook.globalTrades.length,
    daemonBook.positions.length,
    daemonBook.globalLastRunAt,
    daemonBook.lastRunAt,
    alertPrefs.notifyOnOpen,
    alertPrefs.notifyOnExit,
    alertPrefs.notifyOnTrailing,
  ]);

  // 4. Watch Newly Ready High-Conviction Signals across all scanners & speak in Hindi
  useEffect(() => {
    if (unifiedSignals.length === 0) return;
    const seenSig = seenReadySignalKeysRef.current;

    if (!signalsHydratedForAlertRef.current) {
      signalsHydratedForAlertRef.current = true;
      for (const s of unifiedSignals) {
        if (s.isReady) {
          seenSig.add(`${s.id}:${s.direction}:${s.statusLabel}`);
        }
      }
      return;
    }

    const newlyReady: UnifiedSignalRow[] = [];
    for (const s of unifiedSignals) {
      if (!s.isReady) continue;
      const key = `${s.id}:${s.direction}:${s.statusLabel}`;
      if (seenSig.has(key)) continue;
      seenSig.add(key);
      newlyReady.push(s);
    }

    if (newlyReady.length === 0 || !alertPrefs.notifyOnSignals) return;

    const first = newlyReady[0];
    const side: 'BUY' | 'SELL' = first.direction === 'BEARISH' ? 'SELL' : 'BUY';
    const hindiText =
      newlyReady.length === 1
        ? buildHindiAlertSpeech({
            eventType: 'SIGNAL_READY',
            symbol: first.symbol,
            shortCode: first.displayName || first.symbol,
            side,
            strategyLabel: first.sourceLabel,
          })
        : `${newlyReady.length} नए ट्रेडिंग सिग्नल तैयार हुए हैं, जैसे ${newlyReady
            .slice(0, 2)
            .map((s) => `${s.displayName || s.symbol}`)
            .join(' और ')}।`;

    const title =
      newlyReady.length === 1
        ? `SIGNAL READY: ${side} ${first.symbol}`
        : `${newlyReady.length} NEW READY SIGNALS`;
    const body = newlyReady
      .slice(0, 3)
      .map((s) => `${s.symbol} (${s.sourceLabel}) · ${s.statusLabel} · Entry ${s.entryFormatted}`)
      .join('\n');
    const timeLabel = new Date().toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour12: false,
    });

    setLiveAlertToast({
      id: `SIG:${Date.now()}`,
      title,
      body,
      hindiMessage: hindiText,
      side,
      kind: 'SIGNAL',
      timeLabel,
    });
    void fireMobileTradeNotification({
      title,
      body,
      tag: `SIG:${first.id}`,
      kind: side,
      hindiText,
    });
  }, [unifiedSignals, alertPrefs.notifyOnSignals]);

  const handleEnableMobileBrowserAlert = useCallback(async () => {
    unlockMobileAudio();
    const perm = await requestMobileNotificationPermission();
    setNotifPerm(perm);
    const hindiMsg =
      'मोबाइल ट्रेड अलर्ट और हिंदी वॉइस सिस्टम चालू हो गया है। अब हर नया ट्रेड, ट्रेलिंग स्टॉप लॉस, टारगेट और सिग्नल हिंदी में बोलकर बताया जाएगा।';
    if (perm === 'granted') {
      setAlertPrefs((prev) => ({
        ...prev,
        browserEnabled: true,
        soundEnabled: true,
        vibrationEnabled: true,
        voiceEnabled: true,
      }));
      const res = await fireMobileTradeNotification({
        title: 'Mobile Trade Alerts + Hindi Voice Active',
        body: 'Naya trade, trailing SL aur target hit hote hi mobile par notification aur Hindi aawaz turant aayegi.',
        tag: 'smc-alert-enabled',
        kind: 'BUY',
        hindiText: hindiMsg,
        interruptVoice: true,
      });
      setAlertFeedback({
        ok: true,
        msg: res.osShown
          ? 'Mobile Push + Hindi Voice + Sound + Vibration activate ho gaya!'
          : 'Hindi Voice, vibration & sound active hai!',
      });
    } else if (perm === 'denied') {
      if (alertPrefs.voiceEnabled) {
        speakHindiAlert(hindiMsg, { interrupt: true });
      }
      setAlertFeedback({
        ok: false,
        msg: 'Chrome/Browser me Notification blocked hai (Hindi Voice yahan active hai). Site Settings -> Notifications Allow karein ya ntfy use karein.',
      });
    } else {
      if (alertPrefs.voiceEnabled) {
        speakHindiAlert(hindiMsg, { interrupt: true });
      }
      setAlertFeedback({
        ok: false,
        msg: 'Browser permission prompt dismissed — Hindi Voice active hai; Push ke liye dubara Allow tap karein.',
      });
    }
  }, [alertPrefs.voiceEnabled]);

  const handleSaveServerAlerts = useCallback(async () => {
    setAlertSaving(true);
    setAlertFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        enabled: true,
        notifyOnOpen: alertPrefs.notifyOnOpen,
        notifyOnExit: alertPrefs.notifyOnExit,
        ntfyEnabled: srvNtfyEnabled,
        ntfyTopic: srvNtfyTopic.trim(),
        whatsappEnabled: srvWaEnabled,
        whatsappPhone: srvWaPhone.trim(),
        whatsappProvider: srvWaProvider,
      };
      if (srvTgBotToken.trim()) payload.telegramBotToken = srvTgBotToken.trim();
      if (srvTgChatId.trim()) payload.telegramChatId = srvTgChatId.trim();
      if (srvWaApiKey.trim()) payload.whatsappApiKey = srvWaApiKey.trim();

      const resp = await fetch('/api/algos5/alerts/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.ok) {
        setAlertFeedback({ ok: false, msg: json?.error || 'Server alert settings save nahi ho paayi.' });
      } else {
        setDaemonBook((prev) => ({ ...prev, alertStatus: json.alertStatus }));
        setAlertFeedback({ ok: true, msg: '24/7 Server Trade Alert settings save ho gayi!' });
      }
    } catch (e) {
      setAlertFeedback({ ok: false, msg: e instanceof Error ? e.message : 'Network error' });
    } finally {
      setAlertSaving(false);
    }
  }, [alertPrefs.notifyOnOpen, alertPrefs.notifyOnExit, srvNtfyEnabled, srvNtfyTopic, srvTgBotToken, srvTgChatId, srvWaEnabled, srvWaPhone, srvWaProvider, srvWaApiKey]);

  const handleSendTestMobileAlert = useCallback(async () => {
    unlockMobileAudio();
    setAlertTesting(true);
    setAlertFeedback(null);
    try {
      await handleEnableMobileBrowserAlert();
      const resp = await fetch('/api/algos5/alerts/test', { method: 'POST' });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok) {
        const ch = (json.channels || {}) as Record<string, { ok: boolean; detail: string }>;
        const summary = Object.entries(ch)
          .map(([k, v]) => `${k.toUpperCase()}: ${v.ok ? 'OK' : v.detail}`)
          .join(' · ');
        setDaemonBook((prev) => ({ ...prev, alertStatus: json.alertStatus ?? prev.alertStatus }));
        setAlertFeedback({
          ok: true,
          msg: summary ? `Test Alert sent! (${summary})` : 'Mobile browser & toast test alert bheja gaya!',
        });
      }
    } catch (e) {
      setAlertFeedback({ ok: false, msg: e instanceof Error ? e.message : 'Test alert failed' });
    } finally {
      setAlertTesting(false);
    }
  }, [handleEnableMobileBrowserAlert]);

  const filteredBookTrades = useMemo(() => {
    return unifiedAllTrades.filter((t) => {
      if (tradeStatusFilter === 'OPEN' && !t.isOpen) return false;
      if (tradeStatusFilter === 'CLOSED' && t.isOpen) return false;
      if (tradeRegionFilter === 'INDIA' && t.currency !== 'INR') return false;
      if (tradeRegionFilter === 'GLOBAL' && t.currency !== 'USD') return false;
      if (
        tradeRegionFilter !== 'ALL' &&
        tradeRegionFilter !== 'INDIA' &&
        tradeRegionFilter !== 'GLOBAL' &&
        t.marketBucket !== tradeRegionFilter
      ) {
        return false;
      }
      return true;
    });
  }, [unifiedAllTrades, tradeStatusFilter, tradeRegionFilter]);

  // Unified P&L split transparently by currency, Daily/Weekly/Monthly IST periods, and each market bucket
  const pnlSummary = useMemo(() => {
    const todayIst = getTodayIstDateKey();
    const weekStartIst = getIstWeekStartDateKey(todayIst);
    const monthPrefix = todayIst.slice(0, 7);

    const indiaAll = unifiedAllTrades.filter((t) => t.currency === 'INR');
    const indiaToday = indiaAll.filter((t) => t.isOpen || t.istDateKey === todayIst);
    const indiaOpenTrades = indiaAll.filter((t) => t.isOpen);
    const indiaClosedTrades = indiaAll.filter((t) => !t.isOpen);
    const globalAll = unifiedAllTrades.filter((t) => t.currency === 'USD');
    const globalToday = globalAll.filter((t) => t.isOpen || t.istDateKey === todayIst);
    const globalOpenTrades = globalAll.filter((t) => t.isOpen);
    const globalClosedTrades = globalAll.filter((t) => !t.isOpen);

    const indiaOpen = Number(indiaOpenTrades.reduce((s, t) => s + t.pnl, 0).toFixed(2));
    const indiaClosed = Number(indiaClosedTrades.reduce((s, t) => s + t.pnl, 0).toFixed(2));
    const indiaDailyNet = Number(indiaToday.reduce((s, t) => s + t.pnl, 0).toFixed(2));
    const globalOpen = Number(globalOpenTrades.reduce((s, t) => s + t.pnl, 0).toFixed(2));
    const globalClosed = Number(globalClosedTrades.reduce((s, t) => s + t.pnl, 0).toFixed(2));
    const globalDailyNet = Number(globalToday.reduce((s, t) => s + t.pnl, 0).toFixed(2));

    const indiaTopLosers = [...indiaToday]
      .filter((t) => t.pnl < 0)
      .sort((a, b) => a.pnl - b.pnl)
      .slice(0, 3)
      .map((t) => `${t.symbol} ${t.pnl >= 0 ? '+' : ''}₹${Math.round(t.pnl).toLocaleString('en-IN')}`);

    const buildWindowStats = (rows: UnifiedTradeRow[]) => {
      let net = 0;
      let grossProfit = 0;
      let grossLoss = 0;
      let wins = 0;
      let losses = 0;
      let openCount = 0;
      for (const r of rows) {
        net += r.pnl;
        if (r.isOpen) openCount += 1;
        if (r.pnl > 0) {
          grossProfit += r.pnl;
          wins += 1;
        } else if (r.pnl < 0) {
          grossLoss += Math.abs(r.pnl);
          losses += 1;
        }
      }
      const decided = wins + losses;
      return {
        tradesCount: rows.length,
        openCount,
        wins,
        losses,
        winRatePct: decided > 0 ? Math.round((wins / decided) * 100) : 0,
        grossProfit: Number(grossProfit.toFixed(2)),
        grossLoss: Number(grossLoss.toFixed(2)),
        netPnl: Number(net.toFixed(2)),
      };
    };

    const matchesPeriod = (t: UnifiedTradeRow, period: PnlPeriodFilter) => {
      if (period === 'ALL') return true;
      if (period === 'DAILY') return t.isOpen || t.istDateKey === todayIst;
      if (period === 'WEEKLY') return t.isOpen || (t.istDateKey >= weekStartIst && t.istDateKey <= todayIst);
      return t.isOpen || t.istDateKey.startsWith(monthPrefix);
    };

    const marketRows = MARKET_BUCKET_ORDER.map((bucket) => {
      const meta = MARKET_BUCKET_META[bucket];
      const bucketTrades = unifiedAllTrades.filter((t) => t.marketBucket === bucket);
      const daily = buildWindowStats(bucketTrades.filter((t) => matchesPeriod(t, 'DAILY')));
      const weekly = buildWindowStats(bucketTrades.filter((t) => matchesPeriod(t, 'WEEKLY')));
      const monthly = buildWindowStats(bucketTrades.filter((t) => matchesPeriod(t, 'MONTHLY')));
      const allTime = buildWindowStats(bucketTrades);
      return {
        bucket,
        ...meta,
        daily,
        weekly,
        monthly,
        allTime,
      };
    });

    const sumGlobalPeriod = (key: 'daily' | 'weekly' | 'monthly' | 'allTime') => {
      const glbRows = marketRows.filter((m) => m.currency === 'USD');
      return {
        tradesCount: glbRows.reduce((s, m) => s + m[key].tradesCount, 0),
        openCount: glbRows.reduce((s, m) => s + m[key].openCount, 0),
        wins: glbRows.reduce((s, m) => s + m[key].wins, 0),
        losses: glbRows.reduce((s, m) => s + m[key].losses, 0),
        grossProfit: Number(glbRows.reduce((s, m) => s + m[key].grossProfit, 0).toFixed(2)),
        grossLoss: Number(glbRows.reduce((s, m) => s + m[key].grossLoss, 0).toFixed(2)),
        netPnl: Number(glbRows.reduce((s, m) => s + m[key].netPnl, 0).toFixed(2)),
      };
    };

    const indiaRow = marketRows[0];
    return {
      todayIst,
      weekStartIst,
      monthPrefix,
      indiaOpen,
      indiaClosed,
      indiaOpenCount: indiaOpenTrades.length,
      indiaClosedCount: indiaClosedTrades.length,
      indiaTotalCount: indiaAll.length,
      indiaNet: indiaDailyNet,
      indiaTopLosersText: indiaTopLosers.join(', '),
      globalOpen,
      globalClosed,
      globalOpenCount: globalOpenTrades.length,
      globalClosedCount: globalClosedTrades.length,
      globalTotalCount: globalAll.length,
      globalNet: globalDailyNet,
      marketRows,
      indiaPeriods: {
        daily: indiaRow.daily,
        weekly: indiaRow.weekly,
        monthly: indiaRow.monthly,
        allTime: indiaRow.allTime,
      },
      globalPeriods: {
        daily: sumGlobalPeriod('daily'),
        weekly: sumGlobalPeriod('weekly'),
        monthly: sumGlobalPeriod('monthly'),
        allTime: sumGlobalPeriod('allTime'),
      },
    };
  }, [unifiedAllTrades]);

  const pnlCalendarData = useMemo(() => {
    const todayIst = pnlSummary.todayIst;
    const [yrStr, moStr] = calendarMonth.split('-');
    const year = Number(yrStr) || Number(todayIst.slice(0, 4));
    const monthIdx = (Number(moStr) || 1) - 1;
    const daysInMonth = new Date(Date.UTC(year, monthIdx + 1, 0)).getUTCDate();
    const firstDow = new Date(Date.UTC(year, monthIdx, 1)).getUTCDay(); // 0=Sun..6=Sat
    const leadingEmpty = firstDow === 0 ? 6 : firstDow - 1; // Mon-first grid

    const dayBuckets = new Map<
      string,
      {
        dateKey: string;
        dayNum: number;
        inrNet: number;
        usdNet: number;
        tradesCount: number;
        wins: number;
        losses: number;
        openCount: number;
        trades: UnifiedTradeRow[];
      }
    >();

    for (const t of unifiedAllTrades) {
      if (calendarMarketFilter !== 'ALL' && t.marketBucket !== calendarMarketFilter) continue;
      const dateKey = t.isOpen ? todayIst : t.istDateKey;
      if (!dateKey.startsWith(calendarMonth)) continue;
      const dayNum = Number(dateKey.slice(8, 10));
      let cell = dayBuckets.get(dateKey);
      if (!cell) {
        cell = {
          dateKey,
          dayNum,
          inrNet: 0,
          usdNet: 0,
          tradesCount: 0,
          wins: 0,
          losses: 0,
          openCount: 0,
          trades: [],
        };
        dayBuckets.set(dateKey, cell);
      }
      cell.tradesCount += 1;
      if (t.isOpen) cell.openCount += 1;
      if (t.pnl > 0) cell.wins += 1;
      else if (t.pnl < 0) cell.losses += 1;
      if (t.currency === 'INR') cell.inrNet = Number((cell.inrNet + t.pnl).toFixed(2));
      else cell.usdNet = Number((cell.usdNet + t.pnl).toFixed(2));
      cell.trades.push(t);
    }

    const cells: Array<{
      dateKey: string;
      dayNum: number;
      inrNet: number;
      usdNet: number;
      tradesCount: number;
      wins: number;
      losses: number;
      openCount: number;
      trades: UnifiedTradeRow[];
    }> = [];

    let monthInrNet = 0;
    let monthUsdNet = 0;
    let totalTrades = 0;
    let greenDays = 0;
    let redDays = 0;
    let bestDayUsd = 0;
    let bestDayDate = '';
    let worstDayUsd = 0;
    let worstDayDate = '';

    for (let d = 1; d <= daysInMonth; d++) {
      const dateKey = `${calendarMonth}-${String(d).padStart(2, '0')}`;
      const existing = dayBuckets.get(dateKey);
      const cell = existing ?? {
        dateKey,
        dayNum: d,
        inrNet: 0,
        usdNet: 0,
        tradesCount: 0,
        wins: 0,
        losses: 0,
        openCount: 0,
        trades: [],
      };
      cells.push(cell);
      if (cell.tradesCount > 0) {
        monthInrNet = Number((monthInrNet + cell.inrNet).toFixed(2));
        monthUsdNet = Number((monthUsdNet + cell.usdNet).toFixed(2));
        totalTrades += cell.tradesCount;
        const compositeScore = cell.usdNet + cell.inrNet / 85;
        if (compositeScore > 0) greenDays += 1;
        else if (compositeScore < 0) redDays += 1;
        if (!bestDayDate || compositeScore > bestDayUsd) {
          bestDayUsd = compositeScore;
          bestDayDate = dateKey;
        }
        if (!worstDayDate || compositeScore < worstDayUsd) {
          worstDayUsd = compositeScore;
          worstDayDate = dateKey;
        }
      }
    }

    const monthTitle = new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, monthIdx, 1)));

    const selectedCell =
      cells.find((c) => c.dateKey === selectedCalendarDate) ||
      cells.find((c) => c.dateKey === todayIst) ||
      cells[cells.length - 1];

    return {
      monthTitle,
      leadingEmpty,
      cells,
      monthInrNet,
      monthUsdNet,
      totalTrades,
      greenDays,
      redDays,
      bestDay: bestDayDate ? cells.find((c) => c.dateKey === bestDayDate) || null : null,
      worstDay: worstDayDate ? cells.find((c) => c.dateKey === worstDayDate) || null : null,
      selectedCell,
    };
  }, [unifiedAllTrades, calendarMonth, calendarMarketFilter, selectedCalendarDate, pnlSummary.todayIst]);

  const shiftCalendarMonth = useCallback((delta: number) => {
    const [y, m] = calendarMonth.split('-').map(Number);
    const dt = new Date(Date.UTC(y || 2026, (m || 1) - 1 + delta, 1));
    const nextYm = dt.toISOString().slice(0, 7);
    setCalendarMonth(nextYm);
    const todayYm = getTodayIstDateKey().slice(0, 7);
    setSelectedCalendarDate(nextYm === todayYm ? getTodayIstDateKey() : `${nextYm}-01`);
  }, [calendarMonth]);

  // Unified Alerts Feed across all 3 engines
  const unifiedAlerts = useMemo<UnifiedAlertRow[]>(() => {
    const alerts: UnifiedAlertRow[] = [];

    for (const ga of globalAlerts.slice(0, 15)) {
      alerts.push({
        id: `GA:${ga.id}`,
        engine: 'GLOBAL',
        symbol: ga.symbol,
        direction: ga.direction === 'LONG' ? 'BULLISH' : 'BEARISH',
        title: ga.title,
        detail: ga.message,
        timeLabel: ga.timestampLabel,
        onOpen: onOpenGlobalIntel,
      });
    }

    for (const s of unifiedSignals.filter((u) => u.isReady).slice(0, 12)) {
      alerts.push({
        id: `SIG:${s.id}`,
        engine: s.source === 'INDIA_TERMINAL' ? 'TERMINAL' : s.source === 'GLOBAL_INTEL' ? 'GLOBAL' : 'ALGOS_5',
        symbol: s.symbol,
        direction: s.direction === 'BEARISH' ? 'BEARISH' : 'BULLISH',
        title: `${s.sourceLabel} · ${s.statusLabel}`,
        detail: `${s.priceFormatted} · Entry ${s.entryFormatted} · SL ${s.slFormatted} · T1 ${s.targetFormatted}`,
        timeLabel: s.source === 'INDIA_TERMINAL' ? indiaCrtSyncedAt : s.source === 'ALGOS_5' ? (csifGlobalSnap?.scannedAt || csifIndiaSnap?.scannedAt || '--') : new Date().toLocaleTimeString('en-US', { hour12: false }),
        onOpen: s.onOpen,
      });
    }

    const seenAlertIds = new Set<string>();
    const seenAlertFingerprints = new Set<string>();
    return alerts
      .filter((a) => {
        if (seenAlertIds.has(a.id)) return false;
        const fp = `${a.engine}:${a.symbol}:${a.direction}:${a.title}`;
        if (seenAlertFingerprints.has(fp)) return false;
        seenAlertIds.add(a.id);
        seenAlertFingerprints.add(fp);
        return true;
      })
      .slice(0, 20);
  }, [globalAlerts, unifiedSignals, indiaCrtSyncedAt, csifGlobalSnap, csifIndiaSnap, onOpenGlobalIntel]);

  const readyCounts = useMemo(() => {
    const ind = unifiedSignals.filter((s) => s.source === 'INDIA_TERMINAL' && s.isReady).length;
    const glb = unifiedSignals.filter((s) => s.source === 'GLOBAL_INTEL' && s.isReady).length;
    const a5 = unifiedSignals.filter((s) => s.source === 'ALGOS_5' && s.isReady).length;
    const kl = unifiedSignals.filter((s) => s.source === 'KATHY_LIEN' && s.isReady).length;
    const ema = unifiedSignals.filter((s) => s.source === 'EMA_9_50' && s.isReady).length;
    const ema921 = unifiedSignals.filter((s) => s.source === 'EMA_9_21' && s.isReady).length;
    const nr4 = unifiedSignals.filter((s) => s.source === 'NR4_BREAKOUT' && s.isReady).length;
    return { total: ind + glb + a5 + kl + ema + ema921 + nr4, ind, glb, a5, kl, ema, ema921, nr4 };
  }, [unifiedSignals]);

  const indiaIndexTape = useMemo(
    () =>
      ['nifty', 'bank_nifty', 'sensex', 'fin_nifty', 'midcap']
        .map((k) => quotes[k])
        .filter((q): q is YahooQuote => Boolean(q && q.price > 0)),
    [quotes]
  );

  const liveGlobalCount = useMemo(() => {
    const tickActive = Object.values(globalTicks).filter((t) => t.isLive && t.price > 0).length;
    return Math.max(tickActive, globalFeed?.liveStreamingCount ?? 0);
  }, [globalTicks, globalFeed]);

  const globalInstrumentsList = useMemo(() => {
    if (globalFeed?.instruments && globalFeed.instruments.length > 0) {
      return globalFeed.instruments;
    }
    const order = [
      'BTCUSD',
      'SOLUSD',
      'ETHUSDT.P',
      'XAGUSD',
      'XAUTUSD.P',
      'XAUUSDT.P',
      'EURAUD',
      'EURNZD',
      'EURUSD',
      'NZDUSD',
      'USDJPY',
      'US30',
      'DXY',
    ];
    return order
      .map((sym) => globalTicks[sym])
      .filter((t): t is GlobalLiveTick => Boolean(t && t.price > 0))
      .map((t) => ({
        symbol: t.symbol,
        name: t.symbol,
        category: 'Global',
        is24x7: true,
        decimals: t.decimals,
        price: t.price,
        change: t.change,
        changePercent: t.changePercent,
        feedSource: t.source,
        sessionOpen: t.isLive,
        sessionLabel: 'LIVE',
        isFreshLive: t.isLive,
        candleTimestamp: t.timestamp,
        fetchedAt: t.timestamp,
        dataAgeMs: 0,
        dataQualityScore: 100,
        fetchError: null,
        candles: { '1d': [], '1h': [], '15m': [] },
      }));
  }, [globalFeed, globalTicks]);

  const latestGlobalTickLabel = useMemo(() => {
    const maxTs = Object.values(globalTicks).reduce((m, t) => Math.max(m, t.timestamp || 0), 0);
    if (!maxTs) return '';
    return new Date(maxTs).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour12: false,
    });
  }, [globalTicks]);

  return (
    <div className="max-w-[1720px] w-full min-w-0 mx-auto space-y-6">
      {/* Header Control Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Unified 3-Terminal Command Desk
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400">
            <span>Terminal India ({marketHours.status})</span>
            <span aria-hidden="true">·</span>
            <span>Global 13 ({globalFeed?.activeGlobalSession || 'Syncing'})</span>
            <span aria-hidden="true">·</span>
            <span>Algos 5.0 CSIF + Kathy Lien SMA + 9/50 EMA Scalp</span>
            <span aria-hidden="true">·</span>
            <span>Broker: {activeBrokerId} ({executionMode})</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <div className="flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 max-w-full overflow-x-auto no-scrollbar">
            <button
              onClick={() => {
                setLayoutMode('RADAR');
                setFocusedPane('NONE');
              }}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                layoutMode === 'RADAR'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Layers size={13} />
              <span>Unified Radar</span>
            </button>
            <button
              onClick={() => setLayoutMode('SPLIT_3')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
                layoutMode === 'SPLIT_3'
                  ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <Columns3 size={13} />
              <span>3-Screen Split</span>
            </button>
          </div>

          <button
            onClick={handleRefreshAll}
            disabled={isSyncingIndia || indiaCrtLoading}
            className="px-3.5 py-2 rounded-lg text-xs font-semibold bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <RefreshCw size={13} className={isSyncingIndia || indiaCrtLoading ? 'animate-spin' : ''} />
            <span>Sync All 3</span>
          </button>

          <button
            type="button"
            onClick={() => {
              unlockMobileAudio();
              const nextEnabled = !alertPrefs.voiceEnabled;
              setAlertPrefs((p) => ({ ...p, voiceEnabled: nextEnabled }));
              if (nextEnabled) {
                speakHindiAlert('हिंदी वॉइस अलर्ट अब चालू है। अब हर ट्रेड, ट्रेलिंग स्टॉप लॉस और सिग्नल बोलकर बताया जाएगा।', {
                  interrupt: true,
                });
              } else {
                stopHindiSpeech();
              }
            }}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              alertPrefs.voiceEnabled
                ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20'
                : 'border-slate-300 dark:border-slate-700 bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:bg-slate-200 dark:hover:bg-slate-800'
            }`}
            title="Toggle Hindi Voice Alerts"
          >
            {alertPrefs.voiceEnabled ? <Volume2 size={13} /> : <VolumeX size={13} />}
            <span>{alertPrefs.voiceEnabled ? 'हिंदी आवाज़ ON' : 'Voice Muted'}</span>
          </button>

          <button
            onClick={() => {
              unlockMobileAudio();
              setNotifPerm(getBrowserNotificationPermission());
              setAlertModalOpen(true);
            }}
            className={`px-3 py-2 rounded-lg text-xs font-semibold border transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 ${
              notifPerm === 'granted' || daemonBook.alertStatus?.ntfyEnabled || daemonBook.alertStatus?.hasTelegram || daemonBook.alertStatus?.hasWhatsappCreds
                ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/20'
                : 'border-amber-500/50 bg-amber-500/10 text-amber-700 dark:text-amber-300 hover:bg-amber-500/20'
            }`}
          >
            <Bell size={13} />
            <span>
              {notifPerm === 'granted' || daemonBook.alertStatus?.ntfyEnabled
                ? 'Mobile Alerts ON'
                : 'Enable Mobile Alerts'}
            </span>
          </button>

          {onOpenAiAgent && (
            <button
              type="button"
              onClick={onOpenAiAgent}
              className="px-3 py-2 rounded-lg text-xs font-semibold bg-indigo-600 hover:bg-indigo-500 text-white transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5 shadow-sm"
            >
              <Bot size={13} />
              <span>AI Agent + News</span>
            </button>
          )}

          <button
            onClick={() => setPlaybookModalOpen(true)}
            className="px-3 py-2 rounded-lg text-xs font-semibold border border-sky-500/40 bg-sky-500/10 text-sky-700 dark:text-sky-300 hover:bg-sky-500/20 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <BookOpen size={13} />
            <span>Strategy Playbook</span>
          </button>

          <button
            onClick={() => onOpenAlgos5('global', 'global')}
            className="px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Zap size={13} />
            <span>Scan 5.0 Global 10</span>
          </button>
        </div>
      </div>

      {/* Live Trade Alert Toast Banner (Instant Pop + Hindi Voice Replay on Open / Exit / Trail SL / Signal) */}
      {liveAlertToast && (
        <div
          className={`rounded-xl border px-4 py-3 flex items-start justify-between gap-3 shadow-sm ${
            liveAlertToast.kind === 'OPEN'
              ? liveAlertToast.side === 'BUY'
                ? 'bg-emerald-500/10 border-emerald-500/40 text-emerald-900 dark:text-emerald-200'
                : 'bg-rose-500/10 border-rose-500/40 text-rose-900 dark:text-rose-200'
              : liveAlertToast.kind === 'TRAIL'
              ? 'bg-amber-500/10 border-amber-500/40 text-amber-900 dark:text-amber-200'
              : liveAlertToast.kind === 'SIGNAL'
              ? 'bg-indigo-500/10 border-indigo-500/40 text-indigo-900 dark:text-indigo-200'
              : 'bg-sky-500/10 border-sky-500/40 text-sky-900 dark:text-sky-200'
          }`}
        >
          <div className="flex items-start gap-2.5 min-w-0">
            <Bell size={16} className="mt-0.5 shrink-0" />
            <div className="min-w-0">
              <div className="text-xs sm:text-sm font-bold flex flex-wrap items-center gap-2">
                <span>{liveAlertToast.title}</span>
                <span className="text-[11px] font-mono opacity-75">{liveAlertToast.timeLabel} IST</span>
              </div>
              <div className="text-xs mt-0.5 whitespace-pre-line opacity-90">{liveAlertToast.body}</div>
              {liveAlertToast.hindiMessage && (
                <div className="text-xs mt-1.5 font-medium opacity-95 flex items-center gap-1.5">
                  <Volume2 size={12} className="shrink-0" />
                  <span>{liveAlertToast.hindiMessage}</span>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            {liveAlertToast.hindiMessage && (
              <button
                type="button"
                onClick={() => {
                  unlockMobileAudio();
                  speakHindiAlert(liveAlertToast.hindiMessage || '', { interrupt: true });
                }}
                className="px-2 py-1 rounded text-[11px] font-semibold bg-black/10 dark:bg-white/10 hover:bg-black/20 dark:hover:bg-white/20 flex items-center gap-1"
                title="हिंदी में दोबारा सुनें"
              >
                <Volume2 size={12} />
                <span>बोलें</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setLiveAlertToast(null)}
              className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
              aria-label="Close alert toast"
            >
              <X size={14} />
            </button>
          </div>
        </div>
      )}

      {/* 4-Cell Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="bg-white dark:bg-slate-950 p-3 sm:p-4 min-w-0">
          <div className="text-xs text-slate-500 dark:text-slate-400">Ready Signals (All Strategies)</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {readyCounts.total}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Ind {readyCounts.ind} · Glb {readyCounts.glb} · 5.0 {readyCounts.a5} · KL {readyCounts.kl} · EMA {readyCounts.ema}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-950 p-3 sm:p-4 min-w-0">
          <div className="text-xs text-slate-500 dark:text-slate-400">Market Data Feeds</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {indiaIndexTape.length + liveGlobalCount} Feeds Live
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            India {indiaIndexTape.length} · Global {liveGlobalCount}/{globalInstrumentsList.length || 13} (Prices Only)
          </div>
        </div>

        <div
          onClick={() => {
            setLayoutMode('RADAR');
            window.setTimeout(() => {
              document.getElementById('unified-positions-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            }, 40);
          }}
          className="bg-white dark:bg-slate-950 p-3 sm:p-4 min-w-0 cursor-pointer hover:bg-slate-50 dark:hover:bg-slate-900/60 transition-colors"
          title="Click karke seedha Positions (Taken Trades) par jaayein"
        >
          <div className="text-xs text-slate-500 dark:text-slate-400">Auto &amp; Paper Trades (Tap to view)</div>
          <div className="mt-1 text-xl sm:text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {unifiedTrades.length} Open
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            India {pnlSummary.indiaOpenCount} · Global {pnlSummary.globalOpenCount} · 24/7 Algo {daemonBook.enabled === false ? 'PAUSED' : 'ON'}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-950 p-3 sm:p-4 min-w-0">
          <div className="text-xs text-slate-500 dark:text-slate-400">Combined Session P&amp;L (Tap to inspect)</div>
          <div className="mt-1 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
            <button
              type="button"
              onClick={() => {
                setLayoutMode('RADAR');
                setTradeRegionFilter('INDIA');
                setTradeStatusFilter('ALL');
                window.setTimeout(() => {
                  document.getElementById('unified-positions-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 40);
              }}
              title="Tap karke sirf India trades (Bots + 5.0 India) dekhein"
              className={`text-sm sm:text-lg font-bold underline decoration-dotted underline-offset-4 hover:opacity-80 ${pnlSummary.indiaNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}
            >
              {pnlSummary.indiaNet >= 0 ? '+' : ''}₹{pnlSummary.indiaNet.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </button>
            <span className="text-slate-400 text-xs sm:text-base">/</span>
            <button
              type="button"
              onClick={() => {
                setLayoutMode('RADAR');
                setTradeRegionFilter('GLOBAL');
                setTradeStatusFilter('ALL');
                window.setTimeout(() => {
                  document.getElementById('unified-positions-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                }, 40);
              }}
              title="Tap karke Global 10 trades dekhein"
              className={`text-sm sm:text-lg font-bold underline decoration-dotted underline-offset-4 hover:opacity-80 ${pnlSummary.globalNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}
            >
              {pnlSummary.globalNet >= 0 ? '+' : ''}${pnlSummary.globalNet.toFixed(2)}
            </button>
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
            {pnlSummary.indiaTopLosersText
              ? `India: ${pnlSummary.indiaTopLosersText}`
              : `Week ${pnlSummary.globalPeriods.weekly.netPnl >= 0 ? '+' : ''}$${pnlSummary.globalPeriods.weekly.netPnl.toFixed(0)} · Month ${pnlSummary.globalPeriods.monthly.netPnl >= 0 ? '+' : ''}$${pnlSummary.globalPeriods.monthly.netPnl.toFixed(0)}`}
          </div>
        </div>
      </div>

      {/* Multi-Market P&L Performance Ledger (Daily / Weekly / Monthly for Every Market) */}
      {layoutMode === 'RADAR' && (
        <section
          id="market-pnl-ledger"
          className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden"
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Multi-Market P&amp;L Statement (Daily · Weekly · Monthly)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Har market ka gross profit, gross loss aur net P&amp;L (Today {pnlSummary.todayIst} · Week from {pnlSummary.weekStartIst} · Month {pnlSummary.monthPrefix})
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => document.getElementById('pnl-calendar-grid')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
                className="px-2.5 py-1 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 whitespace-nowrap shrink-0"
              >
                <Calendar size={12} className="text-emerald-500" />
                <span>P&amp;L Calendar</span>
              </button>
              <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                {(
                  [
                    ['DAILY', 'Daily'],
                    ['WEEKLY', 'Weekly'],
                    ['MONTHLY', 'Monthly'],
                    ['ALL', 'All Time'],
                  ] as Array<[PnlPeriodFilter, string]>
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setPnlPeriodFilter(key)}
                    className={`px-3 py-1 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                      pnlPeriodFilter === key
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* 3-Period Portfolio Totals Strip (Daily vs Weekly vs Monthly) */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-px bg-slate-200 dark:bg-slate-800 border-b border-slate-200 dark:border-slate-800">
            {(
              [
                ['daily', 'Daily P&L (Today)', pnlSummary.todayIst],
                ['weekly', 'Weekly P&L (Mon–Sun)', `${pnlSummary.weekStartIst} → Today`],
                ['monthly', 'Monthly P&L (Month)', pnlSummary.monthPrefix],
              ] as const
            ).map(([pKey, title, subLabel]) => {
              const ind = pnlSummary.indiaPeriods[pKey];
              const glb = pnlSummary.globalPeriods[pKey];
              const totalTrades = ind.tradesCount + glb.tradesCount;
              return (
                <div key={pKey} className="bg-white dark:bg-slate-950 px-4 py-3 min-w-0">
                  <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                    <span className="font-semibold text-slate-700 dark:text-slate-200">{title}</span>
                    <span className="font-mono tabular-nums text-[11px]">{subLabel}</span>
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-mono tabular-nums">
                    <span className={`text-base font-bold ${ind.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {ind.netPnl >= 0 ? '+' : '-'}₹{Math.abs(ind.netPnl).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </span>
                    <span className="text-slate-400 text-xs">/</span>
                    <span className={`text-base font-bold ${glb.netPnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {glb.netPnl >= 0 ? '+' : '-'}${Math.abs(glb.netPnl).toFixed(2)}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                    {totalTrades} trades · {glb.wins + ind.wins}W / {glb.losses + ind.losses}L
                    {(ind.grossProfit > 0 || ind.grossLoss > 0) && ` · India +₹${Math.round(ind.grossProfit).toLocaleString('en-IN')} / -₹${Math.round(ind.grossLoss).toLocaleString('en-IN')}`}
                    {` · Global +$${glb.grossProfit.toFixed(0)} / -$${glb.grossLoss.toFixed(0)}`}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Per-Market Matrix Table */}
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                  <th className="py-2.5 px-4">Market</th>
                  <th className="py-2.5 px-3 text-right">
                    {pnlPeriodFilter === 'DAILY'
                      ? 'Today Trades'
                      : pnlPeriodFilter === 'WEEKLY'
                      ? 'Week Trades'
                      : pnlPeriodFilter === 'MONTHLY'
                      ? 'Month Trades'
                      : 'All Trades'}
                  </th>
                  <th className="py-2.5 px-3 text-right">Win %</th>
                  <th className="py-2.5 px-3 text-right">Gross Profit</th>
                  <th className="py-2.5 px-3 text-right">Gross Loss</th>
                  <th className="py-2.5 px-3 text-right">Daily P&amp;L</th>
                  <th className="py-2.5 px-3 text-right">Weekly P&amp;L</th>
                  <th className="py-2.5 px-3 text-right">Monthly P&amp;L</th>
                  <th className="py-2.5 px-4 text-right">Trades</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                {pnlSummary.marketRows.map((row) => {
                  const activeStats =
                    pnlPeriodFilter === 'DAILY'
                      ? row.daily
                      : pnlPeriodFilter === 'WEEKLY'
                      ? row.weekly
                      : pnlPeriodFilter === 'MONTHLY'
                      ? row.monthly
                      : row.allTime;
                  const fmtVal = (val: number, showPlus = true) => {
                    const sign = val > 0 ? (showPlus ? '+' : '') : val < 0 ? '-' : '';
                    if (row.currency === 'INR') {
                      return `${sign}₹${Math.abs(val).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
                    }
                    return `${sign}$${Math.abs(val).toFixed(2)}`;
                  };
                  const pColor = (val: number) =>
                    val > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : val < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-500 dark:text-slate-400';

                  return (
                    <tr key={row.bucket} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                      <td className="py-2.5 px-4 whitespace-nowrap">
                        <div className="font-bold text-slate-900 dark:text-white">{row.label}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {row.sub} · {row.currency}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {activeStats.tradesCount} ({activeStats.wins}W / {activeStats.losses}L)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                        {activeStats.wins + activeStats.losses > 0 ? `${activeStats.winRatePct}%` : '--'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        {activeStats.grossProfit > 0 ? fmtVal(activeStats.grossProfit) : '--'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                        {activeStats.grossLoss > 0 ? fmtVal(-activeStats.grossLoss) : '--'}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${pColor(row.daily.netPnl)}`}>
                        {fmtVal(row.daily.netPnl)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${pColor(row.weekly.netPnl)}`}>
                        {fmtVal(row.weekly.netPnl)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${pColor(row.monthly.netPnl)}`}>
                        {fmtVal(row.monthly.netPnl)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setTradeRegionFilter(row.bucket);
                            setTradeStatusFilter('ALL');
                            window.setTimeout(() => {
                              document.getElementById('unified-positions-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }, 40);
                          }}
                          className="px-2.5 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot>
                {(() => {
                  const glbKey =
                    pnlPeriodFilter === 'DAILY'
                      ? 'daily'
                      : pnlPeriodFilter === 'WEEKLY'
                      ? 'weekly'
                      : pnlPeriodFilter === 'MONTHLY'
                      ? 'monthly'
                      : 'allTime';
                  const gActive = pnlSummary.globalPeriods[glbKey];
                  const gDecided = gActive.wins + gActive.losses;
                  const gWinPct = gDecided > 0 ? Math.round((gActive.wins / gDecided) * 100) : 0;
                  const fmtUsd = (val: number) =>
                    `${val > 0 ? '+' : val < 0 ? '-' : ''}$${Math.abs(val).toFixed(2)}`;
                  const usdColor = (val: number) =>
                    val > 0
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : val < 0
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-600 dark:text-slate-300';
                  return (
                    <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-900/50 text-xs font-semibold">
                      <td className="py-2.5 px-4 text-slate-900 dark:text-white whitespace-nowrap">
                        All Global Markets Total (USD)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {gActive.tradesCount} ({gActive.wins}W / {gActive.losses}L)
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-white whitespace-nowrap">
                        {gDecided > 0 ? `${gWinPct}%` : '--'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                        {gActive.grossProfit > 0 ? fmtUsd(gActive.grossProfit) : '--'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400 whitespace-nowrap">
                        {gActive.grossLoss > 0 ? fmtUsd(-gActive.grossLoss) : '--'}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${usdColor(pnlSummary.globalPeriods.daily.netPnl)}`}>
                        {fmtUsd(pnlSummary.globalPeriods.daily.netPnl)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${usdColor(pnlSummary.globalPeriods.weekly.netPnl)}`}>
                        {fmtUsd(pnlSummary.globalPeriods.weekly.netPnl)}
                      </td>
                      <td className={`py-2.5 px-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${usdColor(pnlSummary.globalPeriods.monthly.netPnl)}`}>
                        {fmtUsd(pnlSummary.globalPeriods.monthly.netPnl)}
                      </td>
                      <td className="py-2.5 px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => {
                            setTradeRegionFilter('GLOBAL');
                            setTradeStatusFilter('ALL');
                            window.setTimeout(() => {
                              document.getElementById('unified-positions-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }, 40);
                          }}
                          className="px-2.5 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap shrink-0"
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  );
                })()}
              </tfoot>
            </table>
          </div>

          {/* Interactive Monthly IST P&L Calendar */}
          <div id="pnl-calendar-grid" className="border-t border-slate-200 dark:border-slate-800 p-4 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div className="flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-2">
                  <Calendar size={15} className="text-emerald-500 shrink-0" />
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    IST P&amp;L Calendar — {pnlCalendarData.monthTitle}
                  </h3>
                </div>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => shiftCalendarMonth(-1)}
                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-600 dark:text-slate-300"
                    title="Previous month"
                  >
                    <ChevronLeft size={14} />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const today = getTodayIstDateKey();
                      setCalendarMonth(today.slice(0, 7));
                      setSelectedCalendarDate(today);
                    }}
                    className="px-2.5 py-1 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-[11px] font-semibold text-slate-700 dark:text-slate-200"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => shiftCalendarMonth(1)}
                    className="p-1.5 rounded-md border border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900 text-slate-600 dark:text-slate-300"
                    title="Next month"
                  >
                    <ChevronRight size={14} />
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar max-w-full">
                {(
                  [
                    ['ALL', 'All Markets'],
                    ['INDIA_NSE', 'India NSE'],
                    ['CRYPTO', 'Crypto'],
                    ['METALS', 'Gold/Silver'],
                    ['FOREX', 'Forex'],
                    ['US_GLOBAL', 'US/Idx'],
                  ] as Array<['ALL' | MarketBucketKey, string]>
                ).map(([mKey, mLabel]) => (
                  <button
                    key={mKey}
                    type="button"
                    onClick={() => setCalendarMarketFilter(mKey)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                      calendarMarketFilter === mKey
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {mLabel}
                  </button>
                ))}
              </div>
            </div>

            {/* Monthly Calendar Stats Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Month Net P&amp;L</div>
                <div className="mt-0.5 font-mono tabular-nums font-bold flex flex-wrap gap-x-1.5">
                  {(calendarMarketFilter === 'ALL' || calendarMarketFilter === 'INDIA_NSE') && (
                    <span className={pnlCalendarData.monthInrNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                      {pnlCalendarData.monthInrNet >= 0 ? '+' : '-'}₹{Math.abs(pnlCalendarData.monthInrNet).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </span>
                  )}
                  {calendarMarketFilter === 'ALL' && <span className="text-slate-400">/</span>}
                  {calendarMarketFilter !== 'INDIA_NSE' && (
                    <span className={pnlCalendarData.monthUsdNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                      {pnlCalendarData.monthUsdNet >= 0 ? '+' : '-'}${Math.abs(pnlCalendarData.monthUsdNet).toFixed(2)}
                    </span>
                  )}
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Green vs Red Days</div>
                <div className="mt-0.5 font-mono tabular-nums font-bold">
                  <span className="text-emerald-600 dark:text-emerald-400">{pnlCalendarData.greenDays}G</span>
                  <span className="text-slate-400 mx-1">/</span>
                  <span className="text-rose-600 dark:text-rose-400">{pnlCalendarData.redDays}R</span>
                  <span className="text-[11px] font-normal text-slate-500 ml-1.5">({pnlCalendarData.totalTrades}T)</span>
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Best Day</div>
                <div className="mt-0.5 font-mono tabular-nums font-bold text-emerald-600 dark:text-emerald-400 truncate">
                  {pnlCalendarData.bestDay
                    ? `${pnlCalendarData.bestDay.dateKey.slice(5)} · ${
                        pnlCalendarData.bestDay.usdNet !== 0
                          ? `${pnlCalendarData.bestDay.usdNet >= 0 ? '+' : '-'}$${Math.abs(pnlCalendarData.bestDay.usdNet).toFixed(2)}`
                          : ''
                      }${
                        pnlCalendarData.bestDay.inrNet !== 0
                          ? ` ${pnlCalendarData.bestDay.inrNet >= 0 ? '+' : '-'}₹${Math.abs(pnlCalendarData.bestDay.inrNet).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                          : ''
                      }`
                    : '--'}
                </div>
              </div>
              <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-900/60 border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-500 dark:text-slate-400">Worst Day</div>
                <div className="mt-0.5 font-mono tabular-nums font-bold text-rose-600 dark:text-rose-400 truncate">
                  {pnlCalendarData.worstDay
                    ? `${pnlCalendarData.worstDay.dateKey.slice(5)} · ${
                        pnlCalendarData.worstDay.usdNet !== 0
                          ? `${pnlCalendarData.worstDay.usdNet >= 0 ? '+' : '-'}$${Math.abs(pnlCalendarData.worstDay.usdNet).toFixed(2)}`
                          : ''
                      }${
                        pnlCalendarData.worstDay.inrNet !== 0
                          ? ` ${pnlCalendarData.worstDay.inrNet >= 0 ? '+' : '-'}₹${Math.abs(pnlCalendarData.worstDay.inrNet).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`
                          : ''
                      }`
                    : '--'}
                </div>
              </div>
            </div>

            {/* 7-Column Calendar Grid */}
            <div className="overflow-x-auto">
              <div className="min-w-[540px]">
                <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-semibold text-slate-500 dark:text-slate-400 mb-1.5">
                  {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((wd) => (
                    <div key={wd} className="py-1">{wd}</div>
                  ))}
                </div>
                <div className="grid grid-cols-7 gap-1.5">
                  {Array.from({ length: pnlCalendarData.leadingEmpty }).map((_, i) => (
                    <div key={`empty-${i}`} className="min-h-[68px] rounded-lg bg-slate-50/40 dark:bg-slate-900/20" />
                  ))}
                  {pnlCalendarData.cells.map((cell) => {
                    const isToday = cell.dateKey === pnlSummary.todayIst;
                    const isSelected = cell.dateKey === selectedCalendarDate;
                    const composite = cell.usdNet + cell.inrNet / 85;
                    const hasActivity = cell.tradesCount > 0;
                    const isGreen = hasActivity && composite >= 0;
                    const isRed = hasActivity && composite < 0;

                    return (
                      <button
                        key={cell.dateKey}
                        type="button"
                        onClick={() => setSelectedCalendarDate(cell.dateKey)}
                        className={`min-h-[68px] p-1.5 rounded-lg border text-left transition-all flex flex-col justify-between ${
                          isSelected
                            ? 'ring-2 ring-cyan-500 border-cyan-500'
                            : isToday
                            ? 'border-amber-500/60'
                            : 'border-slate-200 dark:border-slate-800'
                        } ${
                          isGreen
                            ? 'bg-emerald-500/10 hover:bg-emerald-500/15 dark:bg-emerald-500/15'
                            : isRed
                            ? 'bg-rose-500/10 hover:bg-rose-500/15 dark:bg-rose-500/15'
                            : 'bg-slate-50/70 dark:bg-slate-900/40 hover:bg-slate-100 dark:hover:bg-slate-900/80'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className={`text-[11px] font-bold font-mono ${isToday ? 'text-amber-600 dark:text-amber-400' : 'text-slate-700 dark:text-slate-300'}`}>
                            {cell.dayNum}
                          </span>
                          {hasActivity && (
                            <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                              {cell.tradesCount}T
                            </span>
                          )}
                        </div>
                        {hasActivity ? (
                          <div className="space-y-0.5 font-mono tabular-nums leading-tight">
                            {cell.inrNet !== 0 && (
                              <div className={`text-[10px] font-bold truncate ${cell.inrNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {cell.inrNet >= 0 ? '+' : '-'}₹{Math.abs(cell.inrNet).toLocaleString('en-IN', { maximumFractionDigits: 0 })}
                              </div>
                            )}
                            {cell.usdNet !== 0 && (
                              <div className={`text-[10px] font-bold truncate ${cell.usdNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                                {cell.usdNet >= 0 ? '+' : '-'}${Math.abs(cell.usdNet).toFixed(1)}
                              </div>
                            )}
                            {cell.inrNet === 0 && cell.usdNet === 0 && (
                              <div className="text-[10px] text-slate-400">₹0 / $0</div>
                            )}
                          </div>
                        ) : (
                          <div className="text-[10px] text-slate-400/60 font-mono">—</div>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Selected Calendar Date Drill-down */}
            {pnlCalendarData.selectedCell && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-bold text-slate-900 dark:text-white">
                    {pnlCalendarData.selectedCell.dateKey} ({pnlCalendarData.selectedCell.tradesCount} Trades · {pnlCalendarData.selectedCell.wins}W / {pnlCalendarData.selectedCell.losses}L)
                  </div>
                  <div className="font-mono tabular-nums font-bold flex items-center gap-2">
                    {pnlCalendarData.selectedCell.inrNet !== 0 && (
                      <span className={pnlCalendarData.selectedCell.inrNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                        India: {pnlCalendarData.selectedCell.inrNet >= 0 ? '+' : '-'}₹{Math.abs(pnlCalendarData.selectedCell.inrNet).toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                      </span>
                    )}
                    {pnlCalendarData.selectedCell.usdNet !== 0 && (
                      <span className={pnlCalendarData.selectedCell.usdNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                        Global: {pnlCalendarData.selectedCell.usdNet >= 0 ? '+' : '-'}${Math.abs(pnlCalendarData.selectedCell.usdNet).toFixed(2)}
                      </span>
                    )}
                  </div>
                </div>
                {pnlCalendarData.selectedCell.trades.length === 0 ? (
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Is date ko is filter me koi trade nahi liya gaya hai.
                  </div>
                ) : (
                  <div className="overflow-x-auto max-h-[210px] overflow-y-auto">
                    <table className="w-full text-left border-collapse text-[11px]">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                          <th className="py-1.5 pr-3">Symbol / Market</th>
                          <th className="py-1.5 px-2">Side</th>
                          <th className="py-1.5 px-2 text-right">Entry → Exit/LTP</th>
                          <th className="py-1.5 px-2 text-right">SL / Trail</th>
                          <th className="py-1.5 px-2 text-right">P&amp;L</th>
                          <th className="py-1.5 pl-2 text-right">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800/70 font-mono tabular-nums">
                        {pnlCalendarData.selectedCell.trades.map((tr) => (
                          <tr key={`cal-${tr.id}`}>
                            <td className="py-1.5 pr-3 font-sans">
                              <span className="font-bold text-slate-900 dark:text-white">{tr.symbol}</span>
                              <span className="ml-1.5 text-slate-500">{MARKET_BUCKET_META[tr.marketBucket].label}</span>
                            </td>
                            <td className={`py-1.5 px-2 font-semibold ${tr.side === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {tr.side}
                            </td>
                            <td className="py-1.5 px-2 text-right text-slate-700 dark:text-slate-300">
                              {tr.formattedEntry} → {tr.formattedLive}
                            </td>
                            <td className="py-1.5 px-2 text-right">
                              {tr.sl > 0 ? (
                                <span className={tr.trailingSlActive ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-500'}>
                                  {tr.currency === 'INR' ? formatInr(tr.sl) : formatAssetPrice(tr.sl, tr.symbol, 'GLOBAL')}
                                  {tr.trailingSlActive ? ` (${tr.trailingStage})` : ''}
                                </span>
                              ) : '--'}
                            </td>
                            <td className={`py-1.5 px-2 text-right font-bold ${tr.pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {tr.formattedPnl}
                            </td>
                            <td className="py-1.5 pl-2 text-right font-sans">
                              <span className={tr.isOpen ? 'text-cyan-600 dark:text-cyan-400 font-semibold' : tr.status === 'TRAIL_SL_HIT' || tr.status.includes('TARGET') || tr.status === 'T2_3R_HIT' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-500'}>
                                {tr.status.replace(/_/g, ' ')}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}
          </div>
        </section>
      )}

      {/* Mode B: 3-Screen Side-by-Side Split Desk */}
      {layoutMode === 'SPLIT_3' ? (
        <div className={`grid gap-4 ${focusedPane === 'NONE' ? 'grid-cols-1 xl:grid-cols-3' : 'grid-cols-1'}`}>
          {/* Pane 1: Terminal India */}
          {(focusedPane === 'NONE' || focusedPane === 'INDIA') && (
            <section className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                    <Terminal size={14} className="text-cyan-500 shrink-0" />
                    <span className="truncate">1. India Terminal (NSE/BSE)</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {marketHours.status} · CRT Sync {indiaCrtSyncedAt}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => setFocusedPane(focusedPane === 'INDIA' ? 'NONE' : 'INDIA')}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    title={focusedPane === 'INDIA' ? 'Restore 3 columns' : 'Focus pane'}
                  >
                    {focusedPane === 'INDIA' ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                  </button>
                  <button
                    onClick={() => onOpenTerminal('dashboard')}
                    className="px-2.5 py-1 rounded text-xs font-medium bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 flex items-center gap-1"
                  >
                    <span>Open Full</span>
                    <ExternalLink size={11} />
                  </button>
                </div>
              </div>

              {/* Live India Indices Strip */}
              <div className="p-3 border-b border-slate-200 dark:border-slate-800 grid grid-cols-2 sm:grid-cols-3 gap-2">
                {indiaIndexTape.map((q) => {
                  const up = q.change >= 0;
                  return (
                    <div key={q.symbol} className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900/70">
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">{q.name}</div>
                      <div className="text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {formatInr(q.price)}
                      </div>
                      <div className={`text-[10px] font-mono tabular-nums ${up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {up ? '+' : ''}{q.changePercent.toFixed(2)}%
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* India CRT Signals List */}
              <div className="flex-1 divide-y divide-slate-200 dark:divide-slate-800 overflow-y-auto max-h-[460px]">
                {indiaCrtRows.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    {indiaCrtLoading ? 'Scanning India Monthly→Daily CRT...' : 'No India CRT data yet. Click Sync All 3.'}
                  </div>
                ) : (
                  indiaCrtRows.map((row) => (
                    <div
                      key={row.symbol}
                      onClick={() => onOpenTerminal('india-crt')}
                      className="px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-900/60 cursor-pointer flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-bold text-slate-900 dark:text-white">{row.symbol.replace('.NS', '')}</span>
                          <span className={`text-[11px] font-semibold ${row.setup === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : row.setup === 'SELL' ? 'text-rose-600 dark:text-rose-400' : 'text-slate-500 dark:text-slate-400'}`}>
                            {row.setup}
                          </span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                          Stage {row.stage}/5 · {row.entryZoneType} · {row.monthlyStatus}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums shrink-0">
                        <div className="text-xs font-semibold text-slate-900 dark:text-white">{formatInr(row.ltp)}</div>
                        <div className="text-[10px] text-slate-500">SL {formatInr(row.sl)}</div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                <button onClick={() => onOpenTerminal('india-crt')} className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium">
                  India CRT Scanner
                </button>
                <button onClick={() => onOpenTerminal('option-chain')} className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium">
                  Option Chain
                </button>
                <button onClick={() => onOpenTerminal('algos')} className="text-cyan-600 dark:text-cyan-400 hover:underline font-medium">
                  Algo Bots
                </button>
              </div>
            </section>
          )}

          {/* Pane 2: Global Market Intelligence */}
          {(focusedPane === 'NONE' || focusedPane === 'GLOBAL') && (
            <section className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                    <Globe size={14} className="text-indigo-500 shrink-0" />
                    <span className="truncate">2. Global 10 Intelligence</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {liveGlobalCount}/{globalInstrumentsList.length || 10} Live · {globalFeed?.activeGlobalSession || 'Connecting'}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => setFocusedPane(focusedPane === 'GLOBAL' ? 'NONE' : 'GLOBAL')}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    title={focusedPane === 'GLOBAL' ? 'Restore 3 columns' : 'Focus pane'}
                  >
                    {focusedPane === 'GLOBAL' ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                  </button>
                  <button
                    onClick={onOpenGlobalIntel}
                    className="px-2.5 py-1 rounded text-xs font-medium bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 flex items-center gap-1"
                  >
                    <span>Open Full</span>
                    <ExternalLink size={11} />
                  </button>
                </div>
              </div>

              <div className="flex-1 divide-y divide-slate-200 dark:divide-slate-800 overflow-y-auto max-h-[580px]">
                {globalLoading && !globalScan ? (
                  <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400">
                    Loading 11 Global Instruments...
                  </div>
                ) : (
                  (globalScan?.watchlist || []).map((opp) => {
                    const gt = globalTicks[opp.symbol];
                    const live = gt?.price || opp.price;
                    const chgPct = gt ? gt.changePercent : opp.changePercent;
                    const isUp = chgPct >= 0;
                    return (
                      <div
                        key={opp.symbol}
                        onClick={onOpenGlobalIntel}
                        className="px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-900/60 cursor-pointer flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{opp.symbol}</span>
                            <span className={`text-[11px] font-semibold ${opp.direction === 'LONG' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {opp.direction}
                            </span>
                            <span className="text-[11px] text-slate-500 dark:text-slate-400">
                              {opp.classification.replace(/_/g, ' ')}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            Score {opp.confluenceScore}/100 · {opp.crtStatus} · {(gt?.isLive || opp.isFreshLive) ? 'LIVE' : 'Closed'}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {formatAssetPrice(live, opp.symbol, 'GLOBAL')}
                          </div>
                          <div className={`text-[10px] ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {isUp ? '+' : ''}{chgPct.toFixed(2)}%
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>
          )}

          {/* Pane 3: Algos 5.0 CSIF (India + Global 11) */}
          {(focusedPane === 'NONE' || focusedPane === 'ALGOS5') && (
            <section className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-sm font-bold text-slate-900 dark:text-white">
                    <Zap size={14} className="text-emerald-500 shrink-0" />
                    <span className="truncate">3. Algos 5.0 CSIF Fusion</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    India {(csifIndiaSnap?.rows || []).length} setups · Global {(csifGlobalSnap?.rows || []).length} setups
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    onClick={() => setFocusedPane(focusedPane === 'ALGOS5' ? 'NONE' : 'ALGOS5')}
                    className="p-1.5 rounded border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                    title={focusedPane === 'ALGOS5' ? 'Restore 3 columns' : 'Focus pane'}
                  >
                    {focusedPane === 'ALGOS5' ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                  </button>
                  <button
                    onClick={() => onOpenAlgos5('scanner')}
                    className="px-2.5 py-1 rounded text-xs font-medium bg-slate-100 dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-800 whitespace-nowrap shrink-0 flex items-center gap-1"
                  >
                    <span>Open Full</span>
                    <ExternalLink size={11} />
                  </button>
                </div>
              </div>

              <div className="flex-1 divide-y divide-slate-200 dark:divide-slate-800 overflow-y-auto max-h-[520px]">
                {unifiedSignals.filter((s) => s.source === 'ALGOS_5').length === 0 ? (
                  <div className="p-6 text-center space-y-3">
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      Algos 5.0 scan warming up or waiting for trigger.
                    </p>
                    <button
                      onClick={() => onOpenAlgos5('global', 'global')}
                      className="px-3 py-1.5 rounded-lg text-xs font-semibold bg-emerald-600 text-white hover:bg-emerald-500"
                    >
                      Run 5.0 Global 10 Scan
                    </button>
                  </div>
                ) : (
                  unifiedSignals
                    .filter((s) => s.source === 'ALGOS_5')
                    .slice(0, 24)
                    .map((row) => (
                      <div
                        key={row.id}
                        onClick={row.onOpen}
                        className="px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-900/60 cursor-pointer flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-slate-900 dark:text-white">{row.symbol}</span>
                            <span className={`text-[11px] font-semibold ${row.statusLabel === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : row.statusLabel === 'SELL' ? 'text-rose-600 dark:text-rose-400' : 'text-amber-600 dark:text-amber-400'}`}>
                              {row.statusLabel}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                            {row.timeframeLabel} · Score {row.score} · {row.sourceLabel}
                          </div>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">{row.priceFormatted}</div>
                          <div className="text-[10px] text-slate-500">SL {row.slFormatted}</div>
                        </div>
                      </div>
                    ))
                )}
              </div>

              <div className="px-4 py-2.5 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
                <button onClick={() => onOpenAlgos5('scanner', 'india')} className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium">
                  5.0 India Scanner
                </button>
                <button onClick={() => onOpenAlgos5('global', 'global')} className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium">
                  5.0 Global 10
                </button>
                <button onClick={() => onOpenAlgos5('paper')} className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium">
                  5.0 Paper Book
                </button>
              </div>
            </section>
          )}
        </div>
      ) : (
        /* Mode A: Unified Radar (All 3 Terminals Combined into 1 Master Screen) */
        <>
          {/* Top Grid: Unified Taken Positions (24/7 Server + Global + India) + Merged Cross-Terminal Alerts */}
          <div id="unified-positions-panel" className="grid grid-cols-1 lg:grid-cols-12 gap-4 min-w-0">
            <section className="lg:col-span-7 min-w-0 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                      Positions — Taken Trades (Open + Cut)
                    </h2>
                    <span className="text-[10px] font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                      {daemonBook.enabled === false ? '24/7 AUTO PAUSED' : '24/7 AUTO STRICT ON'}
                      {daemonBook.globalLastRunAt ? ` · ${daemonBook.globalLastRunAt}` : ''}
                      {typeof daemonBook.globalActiveSetups === 'number' && daemonBook.globalActiveSetups > 0
                        ? ` · ${daemonBook.globalActiveSetups} Setups`
                        : ''}
                    </span>
                    <button
                      type="button"
                      onClick={triggerDaemonScanNow}
                      disabled={daemonScanning}
                      className="px-2 py-0.5 rounded border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 text-[10px] font-semibold hover:bg-emerald-500/20 disabled:opacity-60 transition-colors"
                    >
                      {daemonScanning ? 'Scanning...' : 'Run Auto Scan'}
                    </button>
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    India F&amp;O Options (CE/PE Premiums · Lots) aur Global Markets (Crypto/Gold/Forex/US30 Futures) ke auto (OPEN) aur cut trades
                  </p>
                  {daemonBook.riskStatus && (
                    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                      <span className={daemonBook.riskStatus.indiaLocked ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                        India Opt: {daemonBook.riskStatus.indiaDailyPnl >= 0 ? '+' : ''}₹{daemonBook.riskStatus.indiaDailyPnl.toLocaleString('en-IN')} / Limit ₹{daemonBook.riskStatus.indiaDailyLossLimit.toLocaleString('en-IN')} ({daemonBook.riskStatus.indiaOpenCount}/{daemonBook.riskStatus.indiaMaxOpenPositions})
                        {daemonBook.riskStatus.indiaLocked ? ' · DAILY LOCK' : ''}
                      </span>
                      <span className="text-slate-400">|</span>
                      <span className={daemonBook.riskStatus.globalLocked ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                        Global Fut: {daemonBook.riskStatus.globalDailyPnl >= 0 ? '+' : ''}${daemonBook.riskStatus.globalDailyPnl.toFixed(2)} / Limit -${Math.abs(daemonBook.riskStatus.globalDailyLossLimit)} ({daemonBook.riskStatus.globalOpenCount}/{daemonBook.riskStatus.globalMaxOpenPositions})
                        {daemonBook.riskStatus.globalLocked ? ' · DAILY LOCK' : ''}
                      </span>
                    </div>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-xs shrink-0">
                  <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar max-w-full">
                    {(
                      [
                        ['ALL', `All (${unifiedAllTrades.length})`],
                        ['INDIA', `India (${pnlSummary.indiaTotalCount})`],
                        ['GLOBAL', `Global (${pnlSummary.globalTotalCount})`],
                        ['CRYPTO', 'Crypto'],
                        ['METALS', 'Gold/Silver'],
                        ['FOREX', 'Forex'],
                        ['US_GLOBAL', 'US/Idx'],
                      ] as Array<['ALL' | 'INDIA' | 'GLOBAL' | MarketBucketKey, string]>
                    ).map(([reg, label]) => (
                      <button
                        key={reg}
                        onClick={() => setTradeRegionFilter(reg)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors whitespace-nowrap shrink-0 ${
                          tradeRegionFilter === reg
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                    {(['ALL', 'OPEN', 'CLOSED'] as const).map((st) => (
                      <button
                        key={st}
                        onClick={() => setTradeStatusFilter(st)}
                        className={`px-2 py-0.5 rounded text-[11px] font-medium transition-colors ${
                          tradeStatusFilter === st
                            ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                            : 'text-slate-500 dark:text-slate-400'
                        }`}
                      >
                        {st === 'ALL' ? 'All' : st === 'OPEN' ? `Open (${unifiedTrades.length})` : `Cut (${unifiedAllTrades.length - unifiedTrades.length})`}
                      </button>
                    ))}
                  </div>
                  {pnlSummary.indiaClosedCount > 0 && (
                    <button
                      type="button"
                      onClick={clearClosedIndiaHistory}
                      className="px-2 py-0.5 rounded border border-rose-500/30 text-[11px] font-medium text-rose-600 dark:text-rose-400 hover:bg-rose-500/10 whitespace-nowrap"
                      title="Purane cut ho chuke local India paper trades clear karein (Open / 24x7 Global safe rahenge)"
                    >
                      Clear India Cut
                    </button>
                  )}
                  <button onClick={() => onOpenAlgos5('paper')} className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium whitespace-nowrap ml-1">
                    5.0 Positions →
                  </button>
                </div>
              </div>

              {filteredBookTrades.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Is filter me abhi koi position nahi hai. Global 10 (24/7) ya India Index setup confirm hote hi trade automatically yahan aa jayega.
                </div>
              ) : (
                <div className="overflow-x-auto max-h-[360px] overflow-y-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-4">Engine / Time</th>
                        <th className="py-2 px-3">Symbol / Qty</th>
                        <th className="py-2 px-3">Side</th>
                        <th className="py-2 px-3">Status</th>
                        <th className="py-2 px-3 text-right">Entry</th>
                        <th className="py-2 px-3 text-right">Live / Exit</th>
                        <th className="py-2 px-3 text-right">P&amp;L</th>
                        <th className="py-2 px-4 text-right">Manage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {filteredBookTrades.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                          <td className="py-2 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            <div className="font-medium">{t.engineLabel}</div>
                            <div className="text-[10px] text-slate-400 truncate max-w-[160px]">{t.openedAt || '--'}{t.modelTag ? ` · ${t.modelTag}` : ''}</div>
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <div className="font-bold text-slate-900 dark:text-white">{t.symbol}</div>
                            <div className="text-[10px] font-mono text-slate-400">
                              Qty {t.qty}
                              {t.sl > 0 ? (
                                <>
                                  {' · '}
                                  <span className={t.trailingSlActive ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                                    {t.trailingSlActive ? `TSL(${t.trailingStage}) ` : 'SL '}
                                    {t.currency === 'INR' ? formatInr(t.sl) : formatAssetPrice(t.sl, t.symbol, 'GLOBAL')}
                                  </span>
                                </>
                              ) : ''}
                            </div>
                          </td>
                          <td className={`py-2 px-3 font-semibold whitespace-nowrap ${t.side === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {t.side}
                          </td>
                          <td className="py-2 px-3 whitespace-nowrap">
                            <span className={`font-semibold text-[11px] ${
                              t.isOpen
                                ? 'text-cyan-600 dark:text-cyan-400'
                                : t.status === 'TRAIL_SL_HIT' || t.status === 'T2_3R_HIT' || t.status.startsWith('TARGET')
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}>
                              {t.isOpen ? 'OPEN' : `CUT (${t.status.replace(/_/g, ' ')})`}
                            </span>
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{t.formattedEntry}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-white">{t.formattedLive}</td>
                          <td className={`py-2 px-3 text-right font-mono tabular-nums font-bold ${t.pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {t.formattedPnl}
                          </td>
                          <td className="py-2 px-4 text-right whitespace-nowrap space-x-1">
                            {t.isOpen && t.onSquareOff && (
                              <button
                                onClick={t.onSquareOff}
                                className="px-2 py-1 rounded text-[11px] font-medium bg-rose-600 hover:bg-rose-500 text-white"
                              >
                                Cut
                              </button>
                            )}
                            <button
                              onClick={t.onManage}
                              className="px-2 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                            >
                              View
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            <section className="lg:col-span-5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden flex flex-col">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Bell size={14} className="text-amber-500" />
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Merged Alerts Feed</h2>
                </div>
                <span className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {unifiedAlerts.length} items
                </span>
              </div>

              <div className="divide-y divide-slate-200 dark:divide-slate-800 overflow-y-auto max-h-[340px]">
                {unifiedAlerts.length === 0 ? (
                  <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                    Naye ENTRY READY, Sweep, ya MSS alerts aate hi yahan dikhai denge.
                  </div>
                ) : (
                  unifiedAlerts.map((a) => (
                    <div
                      key={a.id}
                      onClick={a.onOpen}
                      className="px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-900/50 cursor-pointer flex items-start justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-bold text-slate-900 dark:text-white">{a.symbol}</span>
                          <span className={a.direction === 'BULLISH' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                            {a.direction}
                          </span>
                          <span className="text-slate-500 dark:text-slate-400 truncate">{a.title}</span>
                        </div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">{a.detail}</div>
                      </div>
                      <span className="text-[10px] font-mono tabular-nums text-slate-400 shrink-0">{a.timeLabel}</span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>

          {/* Live Ticker Strip: India Indices + Global 11 */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 min-w-0">
            <div className="xl:col-span-5 min-w-0 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Terminal India Indices</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {marketHours.status} · {marketHours.istTimeString}
                    {marketHours.status !== 'OPEN' ? ' · NSE 09:15–15:30 IST' : ''}
                  </p>
                </div>
                <button
                  onClick={() => onOpenTerminal('dashboard')}
                  className="text-xs font-medium text-cyan-600 dark:text-cyan-400 hover:underline whitespace-nowrap shrink-0"
                >
                  Open Terminal →
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {indiaIndexTape.map((q) => {
                  const up = q.change >= 0;
                  return (
                    <div
                      key={q.symbol}
                      onClick={() => onOpenTerminal('india-crt')}
                      className="min-w-0 p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer transition-colors"
                    >
                      <div className="text-[11px] font-semibold text-slate-600 dark:text-slate-300 truncate">{q.name}</div>
                      <div className="mt-0.5 text-sm font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                        {formatInr(q.price)}
                      </div>
                      <div className={`text-[11px] font-mono tabular-nums ${up ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {up ? '+' : ''}{q.changePercent.toFixed(2)}%
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="xl:col-span-7 min-w-0 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-3 sm:p-4">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div className="min-w-0">
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Global 13 Live Matrix (incl. EUR Pairs)</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {liveGlobalCount}/{globalInstrumentsList.length || 13} Live WS &amp; 1.5s Ticks · {globalFeed?.activeGlobalSession || 'Streaming'}{latestGlobalTickLabel ? ` · ${latestGlobalTickLabel} IST` : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <button
                    onClick={onOpenGlobalIntel}
                    className="text-xs font-medium text-indigo-600 dark:text-indigo-400 hover:underline whitespace-nowrap"
                  >
                    Open Global Intel →
                  </button>
                  <button
                    onClick={() => onOpenAlgos5('global')}
                    className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline whitespace-nowrap"
                  >
                    Open 5.0 Global →
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 gap-2">
                {globalInstrumentsList.map((inst) => {
                  const gt = globalTicks[inst.symbol];
                  const price = gt?.price || inst.price;
                  const pct = gt ? gt.changePercent : inst.changePercent;
                  const isUp = pct >= 0;
                  const isLive = gt?.isLive || inst.isFreshLive;
                  const priceTone =
                    gt?.direction === 'UP'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : gt?.direction === 'DOWN'
                      ? 'text-rose-600 dark:text-rose-400'
                      : 'text-slate-900 dark:text-white';
                  return (
                    <div
                      key={inst.symbol}
                      onClick={() => onOpenAlgos5('global')}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 truncate">{inst.symbol}</span>
                        <span className={`text-[9px] font-mono flex items-center gap-1 ${isLive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                          {isLive && <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 animate-pulse" />}
                          {isLive ? 'LIVE' : 'CLS'}
                        </span>
                      </div>
                      <div className={`mt-0.5 text-xs font-bold font-mono tabular-nums transition-colors ${priceTone}`}>
                        {formatAssetPrice(price, inst.symbol, 'GLOBAL')}
                      </div>
                      <div className={`text-[10px] font-mono tabular-nums flex items-center gap-0.5 ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {isUp ? <ArrowUpRight size={10} /> : <ArrowDownRight size={10} />}
                        <span>{isUp ? '+' : ''}{pct.toFixed(2)}%</span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Unified Cross-Terminal Ranked Opportunities Table */}
          <section className="bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                  All-in-One Ranked Signals (Terminal + Global + Algos 5.0)
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  Ek hi table me teeno terminals ke setups rank hote hain — kisi bhi row par click karke seedha uske full view me jaayein.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 overflow-x-auto no-scrollbar max-w-full">
                  {(
                    [
                      ['ALL', 'All Strategies'],
                      ['EMA_9_21', '9 & 21 EMA (Video)'],
                      ['NR4_BREAKOUT', 'NR4 Coil (1:3.5R)'],
                      ['EMA_9_50', '9 & 50 EMA Scalp'],
                      ['KATHY_LIEN', 'Kathy Lien SMA (4H/1H/1D)'],
                      ['INDIA_TERMINAL', 'India Terminal'],
                      ['GLOBAL_INTEL', 'Global Intel'],
                      ['ALGOS_5', 'Algos 5.0'],
                    ] as Array<[TerminalSourceFilter, string]>
                  ).map(([val, label]) => (
                    <button
                      key={val}
                      onClick={() => setSourceFilter(val)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        sourceFilter === val
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>

                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(['ALL', 'BULLISH', 'BEARISH'] as DirectionFilter[]).map((d) => (
                    <button
                      key={d}
                      onClick={() => setDirFilter(d)}
                      className={`px-2.5 py-1 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                        dirFilter === d
                          ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                      }`}
                    >
                      {d === 'ALL' ? 'Both' : d}
                    </button>
                  ))}
                </div>

                <button
                  onClick={() => setReadyOnly((v) => !v)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-medium border whitespace-nowrap shrink-0 transition-colors ${
                    readyOnly
                      ? 'bg-emerald-600 text-white border-emerald-600'
                      : 'bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800'
                  }`}
                >
                  {readyOnly ? 'Actionable Only ✓' : 'Actionable Only'}
                </button>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-4">Terminal Source</th>
                    <th className="py-2.5 px-3">Instrument</th>
                    <th className="py-2.5 px-3">Strategy / TF</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-center">Score</th>
                    <th className="py-2.5 px-3 text-right">Live Price</th>
                    <th className="py-2.5 px-3 text-right">Entry</th>
                    <th className="py-2.5 px-3 text-right">Stop Loss</th>
                    <th className="py-2.5 px-3 text-right">Target 1</th>
                    <th className="py-2.5 px-4 text-right">Open</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                  {filteredSignals.length === 0 ? (
                    <tr>
                      <td colSpan={10} className="py-10 px-4 text-center text-slate-500 dark:text-slate-400">
                        Is filter me abhi koi setup nahi mila — filter reset karein ya "Sync All 3" click karein.
                      </td>
                    </tr>
                  ) : (
                    filteredSignals.slice(0, 35).map((row) => (
                      <tr
                        key={row.id}
                        onClick={row.onOpen}
                        className="hover:bg-slate-50 dark:hover:bg-slate-900/50 cursor-pointer transition-colors"
                      >
                        <td className="py-2.5 px-4 whitespace-nowrap text-slate-600 dark:text-slate-300 font-medium">
                          {row.sourceLabel}
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <div className="flex items-center gap-1.5 font-bold text-slate-900 dark:text-white">
                            <span>{row.symbol}</span>
                            {row.direction === 'BULLISH' && <TrendingUp size={12} className="text-emerald-600 dark:text-emerald-400" />}
                            {row.direction === 'BEARISH' && <TrendingDown size={12} className="text-rose-600 dark:text-rose-400" />}
                          </div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[160px]">{row.displayName}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap text-slate-600 dark:text-slate-300">
                          <div>{row.timeframeLabel}</div>
                          <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[200px]">{row.reason}</div>
                        </td>
                        <td className="py-2.5 px-3 whitespace-nowrap">
                          <span
                            className={`font-semibold ${
                              row.isReady
                                ? row.direction === 'BEARISH'
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                                : row.isDeveloping
                                ? 'text-amber-600 dark:text-amber-400'
                                : 'text-slate-500 dark:text-slate-400'
                            }`}
                          >
                            {row.statusLabel}
                          </span>
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {row.score}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-semibold text-slate-900 dark:text-white">
                          <div>{row.priceFormatted}</div>
                          {row.changePercent !== null && (
                            <div className={`text-[10px] ${row.changePercent >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                              {row.changePercent >= 0 ? '+' : ''}{row.changePercent.toFixed(2)}%
                            </div>
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                          {row.entryFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                          {row.slFormatted}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                          {row.targetFormatted}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <button
                            onClick={(e) => {
                              e.stopPropagation();
                              row.onOpen();
                            }}
                            className="px-2.5 py-1 rounded text-[11px] font-medium border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-700 dark:text-slate-200 whitespace-nowrap"
                          >
                            Open
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </>
      )}

      {/* Mobile Trade Alerts Modal */}
      {alertModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-3 sm:p-4"
          onClick={() => setAlertModalOpen(false)}
        >
          <div
            className="w-full max-w-xl max-h-[90vh] overflow-y-auto rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-2xl p-5 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-2.5">
                <div className="p-2 rounded-lg bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                  <Smartphone size={18} />
                </div>
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Mobile Trade Alert Center
                  </h3>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Trade open / Target / SL hit hote hi mobile par instant notification + sound aayega.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setAlertModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X size={16} />
              </button>
            </div>

            {/* 1. Browser Push + Sound + Vibration (Immediate in Chrome Android / iOS / Desktop) */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    1. Mobile Browser Notification + Sound + Vibration
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    Status:{' '}
                    <span className={notifPerm === 'granted' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                      {notifPerm === 'granted' ? 'GRANTED (Active)' : notifPerm === 'denied' ? 'BLOCKED in Browser' : 'Permission Pending'}
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleEnableMobileBrowserAlert}
                  className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5"
                >
                  <Bell size={13} />
                  <span>{notifPerm === 'granted' ? 'Re-Test Push' : 'Allow Push Now'}</span>
                </button>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 font-semibold">
                  <input
                    type="checkbox"
                    checked={alertPrefs.voiceEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setAlertPrefs((p) => ({ ...p, voiceEnabled: next }));
                      if (next) {
                        unlockMobileAudio();
                        speakHindiAlert('हिंदी वॉइस अलर्ट चालू हो गया है।', { interrupt: true });
                      } else {
                        stopHindiSpeech();
                      }
                    }}
                  />
                  {alertPrefs.voiceEnabled ? <Volume2 size={13} className="text-indigo-500" /> : <VolumeX size={13} />}
                  <span>हिंदी में बोलकर अलर्ट (Hindi Voice)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={alertPrefs.soundEnabled}
                    onChange={(e) => setAlertPrefs((p) => ({ ...p, soundEnabled: e.target.checked }))}
                  />
                  <span>Alert Sound (Chime)</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={alertPrefs.vibrationEnabled}
                    onChange={(e) => setAlertPrefs((p) => ({ ...p, vibrationEnabled: e.target.checked }))}
                  />
                  <span>Phone Vibration</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={alertPrefs.notifyOnOpen}
                    onChange={(e) => setAlertPrefs((p) => ({ ...p, notifyOnOpen: e.target.checked }))}
                  />
                  <span>New Trade Open</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={alertPrefs.notifyOnTrailing}
                    onChange={(e) => setAlertPrefs((p) => ({ ...p, notifyOnTrailing: e.target.checked }))}
                  />
                  <span>Trailing SL Locks</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={alertPrefs.notifyOnExit}
                    onChange={(e) => setAlertPrefs((p) => ({ ...p, notifyOnExit: e.target.checked }))}
                  />
                  <span>Target / SL Exit</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer text-slate-700 dark:text-slate-300 sm:col-span-2">
                  <input
                    type="checkbox"
                    checked={alertPrefs.notifyOnSignals}
                    onChange={(e) => setAlertPrefs((p) => ({ ...p, notifyOnSignals: e.target.checked }))}
                  />
                  <span>New Ready Entry Signals (जब नया सिग्नल तैयार हो)</span>
                </label>
              </div>
            </div>

            {/* 2. 24/7 Background Phone Push via ntfy (Works even when browser is CLOSED!) */}
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    2. 24/7 Lock-Screen Mobile App Push (ntfy · Browser Band Ho Tab Bhi!)
                  </div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-400">
                    Phone me free <strong>ntfy</strong> app (Play Store / App Store) install karke ye topic subscribe karein — bina kisi API key ke 24/7 alert aayega.
                  </div>
                </div>
                <label className="flex items-center gap-1.5 text-xs font-semibold text-slate-700 dark:text-slate-200 cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={srvNtfyEnabled}
                    onChange={(e) => setSrvNtfyEnabled(e.target.checked)}
                  />
                  <span>ON</span>
                </label>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={srvNtfyTopic}
                  onChange={(e) => setSrvNtfyTopic(e.target.value)}
                  placeholder="smc-algo-topic"
                  className="flex-1 min-w-[160px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() => {
                    if (srvNtfyTopic) {
                      navigator.clipboard?.writeText(srvNtfyTopic).catch(() => {});
                      setTopicCopied(true);
                      setTimeout(() => setTopicCopied(false), 2000);
                    }
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium flex items-center gap-1 text-slate-700 dark:text-slate-200"
                >
                  {topicCopied ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                  <span>{topicCopied ? 'Copied' : 'Copy'}</span>
                </button>
                {srvNtfyTopic && (
                  <a
                    href={`https://ntfy.sh/${encodeURIComponent(srvNtfyTopic.trim())}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-medium flex items-center gap-1"
                  >
                    <ExternalLink size={12} />
                    <span>Open Topic</span>
                  </a>
                )}
              </div>
            </div>

            {/* 3. Telegram & WhatsApp 24/7 Server Sync */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-3">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                3. Telegram &amp; WhatsApp 24/7 Server Alerts (Optional)
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <input
                  type="password"
                  value={srvTgBotToken}
                  onChange={(e) => setSrvTgBotToken(e.target.value)}
                  placeholder={daemonBook.alertStatus?.hasTelegram ? 'Telegram Bot Token (Saved)' : 'Telegram Bot Token'}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
                <input
                  type="text"
                  value={srvTgChatId}
                  onChange={(e) => setSrvTgChatId(e.target.value)}
                  placeholder="Telegram Chat ID"
                  className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
              </div>

              <div className="pt-1 border-t border-slate-200 dark:border-slate-800 space-y-2">
                <label className="flex items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={srvWaEnabled}
                    onChange={(e) => setSrvWaEnabled(e.target.checked)}
                  />
                  <span>WhatsApp 24/7 Auto Trade Alerts (+{srvWaPhone || '917870641435'})</span>
                </label>
                {srvWaEnabled && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={srvWaPhone}
                      onChange={(e) => setSrvWaPhone(e.target.value)}
                      placeholder="917870641435"
                      className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                    />
                    <input
                      type="password"
                      value={srvWaApiKey}
                      onChange={(e) => setSrvWaApiKey(e.target.value)}
                      placeholder={daemonBook.alertStatus?.hasWhatsappCreds ? 'CallMeBot API Key (Saved)' : 'CallMeBot API Key'}
                      className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                    />
                  </div>
                )}
              </div>
            </div>

            {daemonBook.alertStatus?.lastAlertAt && (
              <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Last Server Alert: {daemonBook.alertStatus.lastAlertAt} · {daemonBook.alertStatus.lastAlertSummary}
                {daemonBook.alertStatus.lastAlertError ? ` (Err: ${daemonBook.alertStatus.lastAlertError})` : ''}
              </div>
            )}

            {alertFeedback && (
              <div
                className={`p-3 rounded-lg text-xs border ${
                  alertFeedback.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border-rose-500/30'
                }`}
              >
                {alertFeedback.msg}
              </div>
            )}

            <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => {
                  unlockMobileAudio();
                  const sampleHindi = buildHindiAlertSpeech({
                    eventType: 'OPEN',
                    shortCode: 'NIFTY 25900 CE',
                    side: 'BUY',
                    strategyLabel: '9-21 EMA',
                    price: 185,
                    stopLoss: 135,
                    target: 285,
                    currency: 'INR',
                  });
                  speakHindiAlert(sampleHindi, { interrupt: true });
                  setAlertFeedback({ ok: true, msg: `Hindi Voice Test: "${sampleHindi}"` });
                }}
                className="px-3.5 py-2 rounded-lg border border-indigo-500/40 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 hover:bg-indigo-500/20 text-xs font-semibold flex items-center gap-1.5"
              >
                <Volume2 size={13} />
                <span>Test Hindi Voice</span>
              </button>
              <button
                type="button"
                onClick={handleSaveServerAlerts}
                disabled={alertSaving}
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-50"
              >
                {alertSaving ? 'Saving...' : 'Save Settings'}
              </button>
              <button
                type="button"
                onClick={handleSendTestMobileAlert}
                disabled={alertTesting}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
              >
                <Send size={13} />
                <span>{alertTesting ? 'Sending Test...' : 'Send Test Alert to Phone'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Complete Multi-Strategy Playbook Modal (Kab & Kaise Use Karein) */}
      {playbookModalOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={() => setPlaybookModalOpen(false)}
        >
          <div
            className="w-full max-w-4xl rounded-2xl bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <BookOpen size={18} className="text-sky-500 shrink-0" />
                  <span>Complete Algo Strategy Playbook (Kab aur Kaise Use Karein)</span>
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                  Har market condition aur timeframe ke liye empirical backtest-verified rules — taaki strategies ek-doosre se clash na karein.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPlaybookModalOpen(false)}
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 shrink-0"
              >
                <X size={16} />
              </button>
            </div>

            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* Strategy 1: 9 & 50 EMA Advance Scalping */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2.5 md:col-span-2 bg-slate-50/70 dark:bg-slate-900/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      1. 9 &amp; 50 EMA Advance Scalping (ALL Markets)
                    </span>
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold">
                      India 15m (58% WR · +60R) / Crypto 5m (60% WR · +20R) / Metals 4H (55% WR)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">3 Exact Entry Setups</div>
                      <p><strong>Setup A (50 EMA Main):</strong> Pin Bar ya Marubozu candle 50 EMA ke paas/across close ho, next candle High/Low break kare.</p>
                      <p><strong>Setup B (9 → 50 Magnet):</strong> 9 EMA aur 50 EMA ke beech gap ho, 9 EMA par Pin Bar/Marubozu break de aur 50 EMA tak min 1:2 RR mile.</p>
                      <p><strong>Setup C (9×50 Crossover):</strong> Sirf <strong>1m</strong> par leading crossover auto-trade hota hai (62.5% WR). 5m/15m/1H cross lagging hone se watchlist me rehta hai.</p>
                    </div>
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">Best Market × Timeframe</div>
                      <p><strong>India Indices:</strong> 15m primary + 5m secondary. Option buying me sirf <strong>ITM / ATM strike</strong> lein, OTM avoid karein.</p>
                      <p><strong>Crypto (24/7):</strong> 5m &amp; 15m (BTC, ETH, SOL) + 1m ETH/SOL cross.</p>
                      <p><strong>Gold / Silver:</strong> Gold 1H &amp; 4H, Silver 15m &amp; 4H.</p>
                      <p><strong>Forex &amp; US30/DXY:</strong> EURUSD/NZDUSD 1H, EURAUD 4H, US30 15m/1H/4H, DXY 1H/4H.</p>
                    </div>
                    <div className="space-y-1">
                      <div className="font-semibold text-slate-900 dark:text-white">SL, Target &amp; Kab Avoid Karein</div>
                      <p><strong>SL &amp; Target:</strong> SL = Signal candle High/Low. T1 = <strong>1:2 RR</strong>, T2 = Nearest Supply/Demand Zone (1R par auto Breakeven trail).</p>
                      <p className="text-rose-600 dark:text-rose-400"><strong>Avoid (Strict):</strong> Sideways / Range-bound market me 50 EMA flat ho aur candles upar-neeche chop karein to trade NA lein (Engine auto SIDEWAYS SKIP karta hai). Forex 5m/15m aur EURNZD EMA par avoid karein.</p>
                    </div>
                  </div>
                </div>

                {/* Strategy 2: Kathy Lien 20/200 SMA */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      2. Kathy Lien 20/200 SMA Pullback
                    </span>
                    <span className="font-mono text-[11px] text-sky-600 dark:text-sky-400">4H / 1H / 1D</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>Kab Use Karein:</strong> Strong trending swing moves ke liye — jab 20 SMA, 200 SMA se Golden/Death cross karke door slope kare aur price 20 SMA par healthy pullback dekar High/Low break kare.
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>Best Pairs:</strong> EURNZD 4H (100% WR), EURAUD 4H, NZDUSD 4H/1H, DXY 4H, Gold 4H/1D, BTC/ETH 1H/1D, SOL 4H/1D, India Indices 1H/4H.
                  </p>
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    <strong>Avoid:</strong> USDJPY, US30 aur 15m/30m intraday noise par auto-blocked hai.
                  </p>
                </div>

                {/* Strategy 3: Algos 5.0 CSIF */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      3. Algos 5.0 CSIF (Institutional CRT + SMC)
                    </span>
                    <span className="font-mono text-[11px] text-emerald-600 dark:text-emerald-400">Score ≥ 85</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>Kab Use Karein:</strong> Jab higher timeframe liquidity sweep (M1/M2 Reclaim) ke baad entry TF par CISD + CHoCH/BOS + Displacement + FVG/IFVG/OB/BOB retest + Discount/Premium aur CMF Money Flow match kare.
                  </p>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    <strong>Pairs:</strong> Daily → 30m, 4H → 5m, 1H → 5m (Intraday/Swing) aur Monthly → Daily / Weekly → 4H (Macro Bias).
                  </p>
                  <p className="text-[11px] text-rose-600 dark:text-rose-400">
                    <strong>Avoid:</strong> Score &lt; 85, bina displacement ke setups, ya against Money Flow entries.
                  </p>
                </div>

                {/* Strategy 4: NR4 Volatility Coil Breakout (1:3.5R / 1:4R) */}
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/70 bg-amber-50/40 dark:bg-amber-950/15 p-4 space-y-2 md:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      4. NR4 Volatility Coil Breakout (High RR · 1:3.5R T1 / 1:4R T2)
                    </span>
                    <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400 font-semibold">
                      India 1H (+48R · 40% WR) / Global 4H (+60R) &amp; 1H (+64R)
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                    <p>
                      <strong>Entry Logic:</strong> Jab EMA20 &amp; EMA50 (&amp; EMA200) trend aligned ho aur ek tight <strong>NR4 Narrow-Range Candle (&lt;85% ATR)</strong> bane, agla candle NR4 High/Low break kare to entry + tight SL (NR4 opposite extreme).
                    </p>
                    <p>
                      <strong>Target &amp; Trailing:</strong> Direct <strong>1:3.5R T1 / 1:4R T2</strong> target chase karta hai. +2R par +1R lock aur +2.8R par +1.8R lock hota hai taaki early trail me 1:3+ breakout miss na ho.
                    </p>
                  </div>
                </div>

                {/* Strategy 5: 9-21 EMA Video Indicator Strategy */}
                <div className="rounded-xl border border-indigo-200 dark:border-indigo-800/70 bg-indigo-50/40 dark:bg-indigo-950/15 p-4 space-y-2 md:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      5. 9 &amp; 21 EMA Video Indicator (Pullback Break + P3 Opp-Candle Re-Entry · 1:2 RR)
                    </span>
                    <span className="font-mono text-[11px] text-indigo-600 dark:text-indigo-400 font-semibold">
                      Zero Blind Crossover · 10-Bar Spacing
                    </span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                    <p>
                      <strong>Primary &amp; P3 Logic:</strong> 9×21 Crossover par kabhi blind entry nahi — max 5 bars me EMA pullback aakar Pullback High/Low break+close par <strong>Primary Entry</strong>. Trend me opposite-color candle 9/21 EMA touch kare to agle 1–2 candles me uske break par <strong>P3 Re-Entry</strong>.
                    </p>
                    <p>
                      <strong>Profitable Auto Pairs (Top-Down HTF Filter):</strong> India F&amp;O Options (NIFTY 5m/15m/1H, BANKNIFTY 5m, FINNIFTY 5m/15m, SENSEX 5m, MIDCAP 5m/1H) &amp; Global Futures (Gold 5m/15m/1H, Silver 5m/15m, EURAUD 5m/1H/4H, US30 1H, EURUSD 1H, BTC 1H, SOL 5m/1H, ETH 15m/1H). Loss-making DXY/EURNZD/NZDUSD/USDJPY blocked.
                    </p>
                  </div>
                </div>

                {/* Strategy 6: Monthly->Daily CRT & Anti-Conflict Guard */}
                <div className="rounded-xl border border-slate-200 dark:border-slate-800 p-4 space-y-2 md:col-span-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-slate-900 dark:text-white">
                      6. Macro CRT Bias + Multi-Strategy Conflict Guard (24/7 Active)
                    </span>
                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">Zero Opposite Trades</span>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-[11px] text-slate-600 dark:text-slate-300">
                    <p>
                      <strong>Monthly → Daily CRT:</strong> Poore mahine ka smart-money trend filter deta hai. Jab Monthly high/low sweep + reclaim ho, sirf us direction ke high-RR swing trades prefer karein.
                    </p>
                    <p>
                      <strong>Correlation &amp; Risk Shield:</strong> Ek symbol ya correlated group (BTC/ETH/SOL max 2 open, XAU/XAUT same group, EURUSD/DXY inverse) me kabhi duplicate ya opposite trade nahi khulta. Har SL ke baad 45m cooldown + 1R par auto Breakeven trailing chalega.
                    </p>
                  </div>
                </div>
              </div>
            </div>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs">
              <span className="text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                Live Radar: {(daemonBook.ema921Signals || []).filter((e) => e.status === 'ENTRY_READY').length} 9-21 Ready ·{' '}
                {(daemonBook.ema950Signals || []).filter((e) => e.status === 'ENTRY_READY').length} 9-50 Ready ·{' '}
                {(daemonBook.ema950Signals || []).filter((e) => e.status === 'SIDEWAYS_SKIP').length +
                  (daemonBook.ema921Signals || []).filter((e) => e.status === 'SIDEWAYS_NO_BREAK').length}{' '}
                Sideways Blocked
              </span>
              <button
                type="button"
                onClick={() => setPlaybookModalOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white font-semibold"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default UnifiedCommandCenter;
