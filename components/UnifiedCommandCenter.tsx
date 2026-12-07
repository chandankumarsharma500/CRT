import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Columns3,
  ExternalLink,
  Globe,
  Layers,
  Maximize2,
  Minimize2,
  RefreshCw,
  Terminal,
  TrendingDown,
  TrendingUp,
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
} from '../services/globalMarketEngine';
import {
  formatAssetPrice,
  FusionPaperTrade,
  FusionScannerResult,
  GLOBAL_11_SYMBOL_SET,
  roundToTick,
} from '../services/csifFusionEngine';
import {
  analyzeMonthlyDailyCRT,
  fetchScannerCandles,
  INDIA_CRT_CORE_UNIVERSE,
  MonthlyDailyCRTResult,
} from '../services/scanner5Service';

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
}

type DeskLayoutMode = 'RADAR' | 'SPLIT_3';
type TerminalSourceFilter = 'ALL' | 'INDIA_TERMINAL' | 'GLOBAL_INTEL' | 'ALGOS_5';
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
}

interface SnapshotPayload {
  updatedAt: number;
  scannedAt: string;
  rows: FusionScannerResult[];
}

interface UnifiedSignalRow {
  id: string;
  source: 'INDIA_TERMINAL' | 'GLOBAL_INTEL' | 'ALGOS_5';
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

interface UnifiedTradeRow {
  id: string;
  engine: 'TERMINAL' | 'GLOBAL' | 'ALGOS_5';
  engineLabel: string;
  symbol: string;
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
  onManage: () => void;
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
}) => {
  const [layoutMode, setLayoutMode] = useState<DeskLayoutMode>(() => {
    const saved = localStorage.getItem('apex_unified_layout_v1');
    return saved === 'SPLIT_3' ? 'SPLIT_3' : 'RADAR';
  });
  const [focusedPane, setFocusedPane] = useState<'NONE' | 'INDIA' | 'GLOBAL' | 'ALGOS5'>('NONE');
  const [sourceFilter, setSourceFilter] = useState<TerminalSourceFilter>('ALL');
  const [dirFilter, setDirFilter] = useState<DirectionFilter>('ALL');
  const [readyOnly, setReadyOnly] = useState<boolean>(false);

  // Live Global Feed & Ticks
  const [globalFeed, setGlobalFeed] = useState<GlobalFeedResponse | null>(null);
  const [globalTicks, setGlobalTicks] = useState<Record<string, GlobalLiveTick>>({});
  const [globalLoading, setGlobalLoading] = useState<boolean>(true);
  const lastTickPatchRef = useRef<number>(0);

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
    readJsonStorage<LocalIndiaAlgoOrder[]>('algo_orders_v2', [])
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

  useEffect(() => {
    try {
      localStorage.setItem('apex_unified_layout_v1', layoutMode);
    } catch {}
  }, [layoutMode]);

  const syncLocalSnapshots = useCallback(() => {
    setCsifIndiaSnap(readJsonStorage<SnapshotPayload | null>('csif_fusion_india_snapshot_v1', null));
    setCsifGlobalSnap(readJsonStorage<SnapshotPayload | null>('csif_fusion_global_snapshot_v1', null));
    setIndiaOrders(readJsonStorage<LocalIndiaAlgoOrder[]>('algo_orders_v2', []));
    setGlobalPaperTrades(readJsonStorage<GlobalPaperTrade[]>('apex_global_paper_trades_v1', []));
    setCsifPaperTrades(readJsonStorage<FusionPaperTrade[]>('csif_fusion_paper_v1', []));
    setGlobalAlerts(readJsonStorage<GlobalAlertEvent[]>('apex_global_alerts_log_v1', []));
  }, []);

  useEffect(() => {
    window.addEventListener('csif-fusion-snapshot-updated', syncLocalSnapshots);
    window.addEventListener('storage', syncLocalSnapshots);
    const timer = window.setInterval(syncLocalSnapshots, 2000);
    return () => {
      window.removeEventListener('csif-fusion-snapshot-updated', syncLocalSnapshots);
      window.removeEventListener('storage', syncLocalSnapshots);
      window.clearInterval(timer);
    };
  }, [syncLocalSnapshots]);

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
      const coreSymbols = INDIA_CRT_CORE_UNIVERSE.filter((u) => u.exchange !== 'COMMODITY').slice(0, 10);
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
    fetchGlobalFeed(true);
    fetchIndiaCoreCrt();
    window.dispatchEvent(new CustomEvent('smc-scanner5-navigate', { detail: { triggerScan: 'global' } }));
  };

  const globalScan = useMemo(() => {
    if (!globalFeed) return null;
    return scanAndRankGlobalMarkets(globalFeed);
  }, [globalFeed]);

  // Helper to resolve live price for Indian symbols from quotes map
  const resolveIndiaLiveQuote = useCallback(
    (sym: string): YahooQuote | undefined => {
      const clean = sym.toUpperCase();
      if (clean === '^NSEI' || clean === 'NIFTY') return quotes['nifty'];
      if (clean === '^NSEBANK' || clean === 'BANKNIFTY') return quotes['bank_nifty'];
      if (clean === '^BSESN' || clean === 'SENSEX') return quotes['sensex'];
      if (clean === 'NIFTY_FIN_SERVICE.NS' || clean === 'FINNIFTY') return quotes['fin_nifty'];
      if (clean === '^NSEMDCP50' || clean === 'MIDCPNIFTY') return quotes['midcap'];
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
    onOpenTerminal,
    onOpenGlobalIntel,
    onOpenAlgos5,
  ]);

  const filteredSignals = useMemo(() => {
    return unifiedSignals.filter((row) => {
      if (sourceFilter !== 'ALL' && row.source !== sourceFilter) return false;
      if (dirFilter !== 'ALL' && row.direction !== dirFilter) return false;
      if (readyOnly && !row.isReady && row.statusLabel !== 'WAITING FOR RETEST' && row.statusLabel !== 'FVG FORMED – RETEST PENDING') {
        return false;
      }
      return true;
    });
  }, [unifiedSignals, sourceFilter, dirFilter, readyOnly]);

  // Unified Open + Active Trades across all 3 engines
  const unifiedTrades = useMemo<UnifiedTradeRow[]>(() => {
    const list: UnifiedTradeRow[] = [];

    for (const o of indiaOrders) {
      if (o.status !== 'OPEN') continue;
      const q = resolveIndiaLiveQuote(o.symbol);
      const live = q && q.price > 0 ? q.price : o.currentPrice || o.entryPrice;
      const dir = o.side === 'BUY' ? 1 : -1;
      const pnl = Number(((live - o.entryPrice) * o.quantity * dir).toFixed(2));
      list.push({
        id: `IND:${o.id}`,
        engine: 'TERMINAL',
        engineLabel: 'India Algo Bots',
        symbol: o.symbol,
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
        onManage: () => onOpenTerminal('algos'),
      });
    }

    for (const g of globalPaperTrades) {
      if (g.status !== 'OPEN') continue;
      const live = globalTicks[g.symbol]?.price || g.currentPrice;
      const dir = g.direction === 'LONG' ? 1 : -1;
      const pnl = Number(((live - g.entryPrice) * g.units * dir).toFixed(2));
      list.push({
        id: `GLB:${g.id}`,
        engine: 'GLOBAL',
        engineLabel: 'Global Intel',
        symbol: g.symbol,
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
        onManage: onOpenGlobalIntel,
      });
    }

    for (const c of csifPaperTrades) {
      if (c.status !== 'OPEN') continue;
      const isGlob = GLOBAL_11_SYMBOL_SET.has(c.symbol);
      const live = isGlob
        ? globalTicks[c.symbol]?.price || c.ltp
        : resolveIndiaLiveQuote(c.symbol)?.price || c.ltp;
      const dir = c.side === 'BUY' ? 1 : -1;
      const pnl = Number(((live - c.entry) * c.quantity * dir).toFixed(2));
      list.push({
        id: `CSIF:${c.id}`,
        engine: 'ALGOS_5',
        engineLabel: isGlob ? 'Algos 5.0 Global' : 'Algos 5.0 India',
        symbol: c.shortCode,
        side: c.side,
        qty: c.quantity,
        entry: c.entry,
        live,
        sl: c.stopLoss,
        target: c.target1_2R,
        pnl,
        currency: isGlob ? 'USD' : 'INR',
        formattedEntry: formatAssetPrice(c.entry, c.symbol, isGlob ? 'GLOBAL' : 'NSE'),
        formattedLive: formatAssetPrice(live, c.symbol, isGlob ? 'GLOBAL' : 'NSE'),
        formattedPnl: isGlob
          ? `${pnl >= 0 ? '+' : ''}$${pnl.toFixed(2)}`
          : `${pnl >= 0 ? '+' : ''}₹${pnl.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`,
        status: c.status,
        onManage: () => onOpenAlgos5('paper'),
      });
    }

    const seenTradeIds = new Set<string>();
    return list.filter((t) => {
      if (seenTradeIds.has(t.id)) return false;
      seenTradeIds.add(t.id);
      return true;
    });
  }, [indiaOrders, globalPaperTrades, csifPaperTrades, resolveIndiaLiveQuote, globalTicks, onOpenTerminal, onOpenGlobalIntel, onOpenAlgos5]);

  // Unified P&L split transparently by currency
  const pnlSummary = useMemo(() => {
    const indiaOpen = unifiedTrades.filter((t) => t.currency === 'INR').reduce((s, t) => s + t.pnl, 0);
    const indiaClosed =
      indiaOrders.filter((o) => o.status !== 'OPEN').reduce((s, o) => s + (Number(o.pnl) || 0), 0) +
      csifPaperTrades
        .filter((c) => c.status !== 'OPEN' && !GLOBAL_11_SYMBOL_SET.has(c.symbol))
        .reduce((s, c) => s + (Number(c.realizedPnl) || 0), 0);

    const globalOpen = unifiedTrades.filter((t) => t.currency === 'USD').reduce((s, t) => s + t.pnl, 0);
    const globalClosed =
      globalPaperTrades.filter((g) => g.status !== 'OPEN').reduce((s, g) => s + (Number(g.realizedPnlUsd) || 0), 0) +
      csifPaperTrades
        .filter((c) => c.status !== 'OPEN' && GLOBAL_11_SYMBOL_SET.has(c.symbol))
        .reduce((s, c) => s + (Number(c.realizedPnl) || 0), 0);

    return {
      indiaNet: Number((indiaOpen + indiaClosed).toFixed(2)),
      globalNet: Number((globalOpen + globalClosed).toFixed(2)),
    };
  }, [unifiedTrades, indiaOrders, csifPaperTrades, globalPaperTrades]);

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
    return alerts
      .filter((a) => {
        if (seenAlertIds.has(a.id)) return false;
        seenAlertIds.add(a.id);
        return true;
      })
      .slice(0, 20);
  }, [globalAlerts, unifiedSignals, indiaCrtSyncedAt, csifGlobalSnap, csifIndiaSnap, onOpenGlobalIntel]);

  const readyCounts = useMemo(() => {
    const ind = unifiedSignals.filter((s) => s.source === 'INDIA_TERMINAL' && s.isReady).length;
    const glb = unifiedSignals.filter((s) => s.source === 'GLOBAL_INTEL' && s.isReady).length;
    const a5 = unifiedSignals.filter((s) => s.source === 'ALGOS_5' && s.isReady).length;
    return { total: ind + glb + a5, ind, glb, a5 };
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
    return globalFeed?.instruments ?? [];
  }, [globalFeed]);

  return (
    <div className="max-w-[1720px] mx-auto space-y-6">
      {/* Header Control Bar */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-slate-900 dark:text-white">
            Unified 3-Terminal Command Desk
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span>Terminal India ({marketHours.status})</span>
            <span aria-hidden="true">·</span>
            <span>Global 11 ({globalFeed?.activeGlobalSession || 'Syncing'})</span>
            <span aria-hidden="true">·</span>
            <span>Algos 5.0 CSIF</span>
            <span aria-hidden="true">·</span>
            <span>Broker: {activeBrokerId} ({executionMode})</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 rounded-lg bg-slate-200/70 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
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
            onClick={() => onOpenAlgos5('global', 'global')}
            className="px-3 py-2 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0 flex items-center gap-1.5"
          >
            <Zap size={13} />
            <span>Scan 5.0 Global 11</span>
          </button>
        </div>
      </div>

      {/* 4-Cell Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-px bg-slate-200 dark:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="bg-white dark:bg-slate-950 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Ready Signals (All 3)</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {readyCounts.total}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Terminal {readyCounts.ind} · Global {readyCounts.glb} · 5.0 {readyCounts.a5}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-950 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Live Market Feeds</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
            {indiaIndexTape.length + liveGlobalCount} Active
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            India {indiaIndexTape.length} indices · Global {liveGlobalCount}/11 live
          </div>
        </div>

        <div className="bg-white dark:bg-slate-950 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Open Positions</div>
          <div className="mt-1 text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white">
            {unifiedTrades.length}
          </div>
          <div className="mt-1 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            India + Global + 5.0 Paper Book
          </div>
        </div>

        <div className="bg-white dark:bg-slate-950 p-4">
          <div className="text-xs text-slate-500 dark:text-slate-400">Combined Session P&amp;L</div>
          <div className="mt-1 flex items-baseline gap-3 font-mono tabular-nums">
            <span className={`text-lg font-bold ${pnlSummary.indiaNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {pnlSummary.indiaNet >= 0 ? '+' : ''}₹{pnlSummary.indiaNet.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
            </span>
            <span className="text-slate-400">/</span>
            <span className={`text-lg font-bold ${pnlSummary.globalNet >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
              {pnlSummary.globalNet >= 0 ? '+' : ''}${pnlSummary.globalNet.toFixed(2)}
            </span>
          </div>
          <div className="mt-1 text-[11px] text-slate-500 dark:text-slate-400">
            Realized + live open MTM
          </div>
        </div>
      </div>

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
                    <span className="truncate">2. Global 11 Intelligence</span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {liveGlobalCount}/11 Live · {globalFeed?.activeGlobalSession || 'Connecting'}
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
                      Run 5.0 Global 11 Scan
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
                  5.0 Global 11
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
          {/* Live Ticker Strip: India Indices + Global 11 */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
            <div className="xl:col-span-5 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Terminal India Indices</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">{marketHours.status} · {marketHours.istTimeString}</p>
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
                      className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer transition-colors"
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

            <div className="xl:col-span-7 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="flex items-center justify-between gap-2 mb-3">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">Global 11 Live Matrix</h2>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400">
                    {liveGlobalCount}/11 Live WebSocket &amp; 2s Ticks · {globalFeed?.activeGlobalSession || 'Connecting'}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0">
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
                  return (
                    <div
                      key={inst.symbol}
                      onClick={() => onOpenAlgos5('global')}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-900 cursor-pointer transition-colors"
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 truncate">{inst.symbol}</span>
                        <span className={`text-[9px] font-mono ${isLive ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-400'}`}>
                          {isLive ? 'LIVE' : 'CLS'}
                        </span>
                      </div>
                      <div className="mt-0.5 text-xs font-bold font-mono tabular-nums text-slate-900 dark:text-white">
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
                <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                  {(
                    [
                      ['ALL', 'All 3'],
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

          {/* Bottom Grid: Unified Open Trades + Merged Cross-Terminal Alerts */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <section className="lg:col-span-7 bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                    Unified Open Trades (Terminal + Global + Algos 5.0)
                  </h2>
                  <p className="text-xs text-slate-500 dark:text-slate-400">
                    Teeno engines ki sabhi open positions live MTM ke saath
                  </p>
                </div>
                <div className="flex items-center gap-2 text-xs">
                  <button onClick={() => onOpenAlgos5('paper')} className="text-emerald-600 dark:text-emerald-400 hover:underline font-medium whitespace-nowrap">
                    5.0 Paper Book →
                  </button>
                </div>
              </div>

              {unifiedTrades.length === 0 ? (
                <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                  Teeno terminals me abhi koi open trade nahi hai. Kisi bhi terminal ya Ready signal par paper trade open karein.
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                        <th className="py-2 px-4">Engine</th>
                        <th className="py-2 px-3">Symbol</th>
                        <th className="py-2 px-3">Side</th>
                        <th className="py-2 px-3 text-right">Entry</th>
                        <th className="py-2 px-3 text-right">Live</th>
                        <th className="py-2 px-3 text-right">MTM P&amp;L</th>
                        <th className="py-2 px-4 text-right">Manage</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                      {unifiedTrades.map((t) => (
                        <tr key={t.id} className="hover:bg-slate-50 dark:hover:bg-slate-900/40">
                          <td className="py-2 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">{t.engineLabel}</td>
                          <td className="py-2 px-3 font-bold text-slate-900 dark:text-white whitespace-nowrap">{t.symbol}</td>
                          <td className={`py-2 px-3 font-semibold whitespace-nowrap ${t.side === 'BUY' ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {t.side}
                          </td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">{t.formattedEntry}</td>
                          <td className="py-2 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-white">{t.formattedLive}</td>
                          <td className={`py-2 px-3 text-right font-mono tabular-nums font-bold ${t.pnl >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                            {t.formattedPnl}
                          </td>
                          <td className="py-2 px-4 text-right">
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
        </>
      )}
    </div>
  );
};

export default UnifiedCommandCenter;
