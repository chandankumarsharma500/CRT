import React, { useState, useEffect, useMemo, useCallback } from 'react';
import {
  Search,
  RefreshCw,
  Download,
  Bookmark,
  BookmarkCheck,
  TrendingUp,
  TrendingDown,
  ShieldCheck,
  Send,
  BarChart3,
  Layers,
  BookOpen,
  Briefcase,
  SlidersHorizontal,
  X,
  CheckCircle2,
  AlertCircle,
  Clock,
  ChevronRight,
} from 'lucide-react';
import {
  APPROVED_MTF_PAIRS,
  MtfPairId,
  FusionUniverseKey,
  FusionDirectionFilter,
  FusionEntryModel,
  CoreEntryZoneModel,
  SetupTier,
  FusionSetupStatus,
  FusionScanConfig,
  FusionScannerResult,
  MtfPairPerformance,
  EntryModelPerformance,
  FusionBacktestTrade,
  FusionPaperTrade,
  getUniverseItems,
  fetchFusionCandlesBatch,
  analyzeSingleSymbolPair,
  runFusionBacktest,
  roundToTick,
} from '../services/csifFusionEngine';
import { marketHoursService, MarketHoursStatus } from '../services/marketHoursService';
import { ScannerBar } from '../services/scanner5Service';

type FusionTab = 'scanner' | 'watchlist' | 'backtest' | 'paper' | 'alerts';

const WATCHLIST_STORAGE_KEY = 'csif_fusion_watchlist_v1';
const PAPER_TRADES_STORAGE_KEY = 'csif_fusion_paper_v1';
const TELEGRAM_CFG_STORAGE_KEY = 'csif_fusion_telegram_v1';
const SCAN_CFG_STORAGE_KEY = 'csif_fusion_config_v4';

const DEFAULT_CONFIG: FusionScanConfig = {
  universe: 'ALL_INDEX',
  pairIds: ['MONTHLY_DAILY', 'WEEKLY_4H', 'DAILY_30M', '4H_5M', '1H_5M'],
  directionFilter: 'BOTH',
  entryModel: 'AUTO',
  pivotLeft: 3,
  pivotRight: 3,
  entryValidCandles: 3,
  dailyHistoryRange: '1y',
  showOnlyActiveOrConfirmed: false,
  highAccuracyFilter: false,
};

function statusTone(status: FusionSetupStatus): string {
  switch (status) {
    case 'BUY':
      return 'bg-emerald-600 text-white';
    case 'SELL':
      return 'bg-rose-600 text-white';
    case 'FVG FORMED – RETEST PENDING':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
    case 'WAIT – FVG NOT FORMED':
    case 'WAIT – CISD PENDING':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30';
    case 'REJECTED':
      return 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/25';
    default:
      return 'bg-slate-200/70 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border border-slate-300 dark:border-slate-700';
  }
}

function tierTone(tier: SetupTier): string {
  switch (tier) {
    case 'A+ Setup':
      return 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30';
    case 'A Setup':
      return 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/30';
    case 'Watchlist':
      return 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/30';
    default:
      return 'bg-slate-200/60 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border border-slate-300 dark:border-slate-700';
  }
}

export const Scanner5Mode: React.FC<{ darkMode: boolean }> = () => {
  const [activeTab, setActiveTab] = useState<FusionTab>('scanner');
  const [config, setConfig] = useState<FusionScanConfig>(() => {
    try {
      const saved = localStorage.getItem(SCAN_CFG_STORAGE_KEY);
      if (saved) return { ...DEFAULT_CONFIG, ...JSON.parse(saved) };
    } catch {}
    return DEFAULT_CONFIG;
  });

  const [marketHours, setMarketHours] = useState<MarketHoursStatus>(() =>
    marketHoursService.getStatus()
  );

  // Scanner state & cached candles for instant parameter re-evaluation
  const [results, setResults] = useState<FusionScannerResult[]>([]);
  const [isScanning, setIsScanning] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastScannedAt, setLastScannedAt] = useState<string>('--');
  const [scannedSymbolCount, setScannedSymbolCount] = useState<number>(0);
  const cachedBarsRef = React.useRef<{
    cacheKey: string;
    intervalBars: Record<string, Record<string, ScannerBar[]>>;
  } | null>(null);

  // Filters
  const [pairFilter, setPairFilter] = useState<'ALL' | MtfPairId>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | FusionSetupStatus>('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | SetupTier>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSetup, setSelectedSetup] = useState<FusionScannerResult | null>(null);

  // Qualified Watchlist
  const [watchlist, setWatchlist] = useState<FusionScannerResult[]>(() => {
    try {
      const saved = localStorage.getItem(WATCHLIST_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  // 5-Pair + Entry-Model Backtest state
  const [isBacktesting, setIsBacktesting] = useState<boolean>(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [pairPerformance, setPairPerformance] = useState<MtfPairPerformance[]>([]);
  const [modelPerformance, setModelPerformance] = useState<EntryModelPerformance[]>([]);
  const [backtestTrades, setBacktestTrades] = useState<FusionBacktestTrade[]>([]);

  // Paper Trading state (Research Only — NO broker auto execution)
  const [paperTrades, setPaperTrades] = useState<FusionPaperTrade[]>(() => {
    try {
      const saved = localStorage.getItem(PAPER_TRADES_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });
  const [paperCapital, setPaperCapital] = useState<number>(200000);
  const [paperNotice, setPaperNotice] = useState<string | null>(null);

  // Telegram Alert settings
  const [tgBotToken, setTgBotToken] = useState<string>(() => {
    try {
      const s = localStorage.getItem(TELEGRAM_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).botToken || '' : '';
    } catch {
      return '';
    }
  });
  const [tgChatId, setTgChatId] = useState<string>(() => {
    try {
      const s = localStorage.getItem(TELEGRAM_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).chatId || '' : '';
    } catch {
      return '';
    }
  });
  const [tgAutoNotify, setTgAutoNotify] = useState<boolean>(() => {
    try {
      const s = localStorage.getItem(TELEGRAM_CFG_STORAGE_KEY);
      return s ? Boolean(JSON.parse(s).autoNotify) : false;
    } catch {
      return false;
    }
  });
  const [tgStatus, setTgStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [tgSending, setTgSending] = useState<boolean>(false);

  // Persistence effects
  useEffect(() => {
    try {
      localStorage.setItem(SCAN_CFG_STORAGE_KEY, JSON.stringify(config));
    } catch {}
  }, [config]);

  useEffect(() => {
    try {
      localStorage.setItem(WATCHLIST_STORAGE_KEY, JSON.stringify(watchlist));
    } catch {}
  }, [watchlist]);

  useEffect(() => {
    try {
      localStorage.setItem(PAPER_TRADES_STORAGE_KEY, JSON.stringify(paperTrades));
    } catch {}
  }, [paperTrades]);

  useEffect(() => {
    try {
      localStorage.setItem(
        TELEGRAM_CFG_STORAGE_KEY,
        JSON.stringify({ botToken: tgBotToken, chatId: tgChatId, autoNotify: tgAutoNotify })
      );
    } catch {}
  }, [tgBotToken, tgChatId, tgAutoNotify]);

  // Subscribe to NSE Market Hours & Global Killswitch
  useEffect(() => {
    const unsub = marketHoursService.subscribe((st) => setMarketHours(st));
    const onKillswitch = () => {
      setPaperTrades((prev) =>
        prev.map((t) => (t.status === 'OPEN' ? { ...t, status: 'SQUARED_OFF', closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) } : t))
      );
      setPaperNotice('Global Killswitch triggered: All open Paper Trades squared off.');
    };
    window.addEventListener('smc-emergency-killswitch', onKillswitch);
    return () => {
      unsub();
      window.removeEventListener('smc-emergency-killswitch', onKillswitch);
    };
  }, []);

  const sendTelegramAlert = useCallback(
    async (messageHtml: string, silentIfUnconfigured = false) => {
      if (!tgBotToken.trim() || !tgChatId.trim()) {
        if (!silentIfUnconfigured) {
          setTgStatus({ ok: false, msg: 'Bot Token aur Chat ID pehle enter karein.' });
        }
        return;
      }
      setTgSending(true);
      try {
        const resp = await fetch('/api/alerts/telegram', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            botToken: tgBotToken.trim(),
            chatId: tgChatId.trim(),
            text: messageHtml,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          setTgStatus({ ok: false, msg: data?.error || 'Telegram send failed.' });
        } else {
          setTgStatus({ ok: true, msg: 'Telegram alert bheja gaya.' });
        }
      } catch (e: any) {
        setTgStatus({ ok: false, msg: e?.message || 'Network error while sending alert.' });
      } finally {
        setTgSending(false);
      }
    },
    [tgBotToken, tgChatId]
  );

  // Core Multi-Timeframe CSIF CRT-SMC-ICT Fusion Scan
  const runFusionScan = useCallback(async () => {
    if (isScanning) return;
    setIsScanning(true);
    setScanError(null);

    try {
      const universeItems = getUniverseItems(config.universe);
      const symbols = universeItems.map((u) => u.symbol);
      const selectedPairs = APPROVED_MTF_PAIRS.filter((p) => config.pairIds.includes(p.id));

      if (selectedPairs.length === 0) {
        setScanError('Kam se kam 1 Approved MTF Pair select karein.');
        setIsScanning(false);
        return;
      }

      // Deduplicate needed intervals across selected pairs
      const neededIntervals = new Map<string, { interval: '1mo' | '1wk' | '1d' | '4h' | '1h' | '30m' | '5m'; range: string }>();
      for (const pair of selectedPairs) {
        const crtKey = `${pair.crtInterval}|${pair.crtInterval === '1d' ? config.dailyHistoryRange : pair.crtRange}`;
        if (!neededIntervals.has(crtKey)) {
          neededIntervals.set(crtKey, {
            interval: pair.crtInterval,
            range: pair.crtInterval === '1d' ? config.dailyHistoryRange : pair.crtRange,
          });
        }
        const entryKey = `${pair.entryInterval}|${pair.entryInterval === '1d' ? config.dailyHistoryRange : pair.entryRange}`;
        if (!neededIntervals.has(entryKey)) {
          neededIntervals.set(entryKey, {
            interval: pair.entryInterval,
            range: pair.entryInterval === '1d' ? config.dailyHistoryRange : pair.entryRange,
          });
        }
      }

      const intervalBars: Record<string, Record<string, ScannerBar[]>> = {};
      const entries = Array.from(neededIntervals.entries());
      for (let idx = 0; idx < entries.length; idx += 2) {
        const pairBatch = entries.slice(idx, idx + 2);
        await Promise.all(
          pairBatch.map(async ([key, req]) => {
            const batchMap = await fetchFusionCandlesBatch(
              symbols,
              req.interval,
              req.range
            );
            intervalBars[key] = batchMap;
          })
        );
      }

      cachedBarsRef.current = {
        cacheKey: `${config.universe}|${config.dailyHistoryRange}|${config.pairIds.join(',')}`,
        intervalBars,
      };

      const allSetups: FusionScannerResult[] = [];
      let validSymbolsScanned = 0;

      for (const item of universeItems) {
        let itemHadData = false;
        for (const pair of selectedPairs) {
          const crtKey = `${pair.crtInterval}|${pair.crtInterval === '1d' ? config.dailyHistoryRange : pair.crtRange}`;
          const entryKey = `${pair.entryInterval}|${pair.entryInterval === '1d' ? config.dailyHistoryRange : pair.entryRange}`;
          const crtBars = intervalBars[crtKey]?.[item.symbol] ?? [];
          const entryBars = intervalBars[entryKey]?.[item.symbol] ?? [];
          if (crtBars.length > 0 || entryBars.length > 0) itemHadData = true;

          const res = analyzeSingleSymbolPair(item, pair, crtBars, entryBars, config);
          if (config.directionFilter === 'BULLISH' && res.direction === 'BEARISH') continue;
          if (config.directionFilter === 'BEARISH' && res.direction === 'BULLISH') continue;
          allSetups.push(res);
        }
        if (itemHadData) validSymbolsScanned += 1;
      }

      // Prioritize actionable signals: BUY/SELL -> FVG FORMED -> CISD/FVG Pending -> Reclaim/Sweep -> Rejected
      const priority: Record<FusionSetupStatus, number> = {
        BUY: 1,
        SELL: 1,
        'FVG FORMED – RETEST PENDING': 2,
        'WAIT – FVG NOT FORMED': 3,
        'WAIT – CISD PENDING': 4,
        'WAIT – RECLAIM': 5,
        'WAIT – SWEEP': 6,
        'WAIT – CRT HISTORY': 7,
        REJECTED: 8,
      };
      allSetups.sort((a, b) => priority[a.status] - priority[b.status]);

      setResults(allSetups);
      setScannedSymbolCount(validSymbolsScanned);
      setLastScannedAt(new Date().toLocaleTimeString('en-IN', { hour12: false }));

      // Update any saved Watchlist entries with fresh LTP/status if present
      setWatchlist((prev) => {
        if (prev.length === 0) return prev;
        const freshMap = new Map(allSetups.map((s) => [s.id, s]));
        return prev.map((w) => freshMap.get(w.id) ?? w);
      });

      // Update open Paper Trades mark-to-market & T1(2R)/T2(3R)/SL simulation (only within market hours)
      if (marketHours.isOpen) {
        const ltpMap = new Map<string, number>();
        allSetups.forEach((s) => {
          if (s.ltp > 0) ltpMap.set(s.symbol, s.ltp);
        });
        setPaperTrades((prev) =>
          prev.map((pt) => {
            if (pt.status !== 'OPEN') return pt;
            const live = ltpMap.get(pt.symbol);
            if (!live) return pt;
            const risk = Math.max(0.05, Math.abs(pt.entry - pt.stopLoss));
            const dir = pt.side === 'BUY' ? 1 : -1;
            const pnl = Number(((live - pt.entry) * pt.quantity * dir).toFixed(2));
            const rMult = Number((((live - pt.entry) * dir) / risk).toFixed(2));
            if (pt.side === 'BUY') {
              if (live <= pt.stopLoss) return { ...pt, ltp: live, status: 'SL_HIT', realizedPnl: -Number((risk * pt.quantity).toFixed(2)), rMultiple: -1, closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) };
              if (live >= pt.target2_3R) return { ...pt, ltp: live, status: 'T2_3R_HIT', realizedPnl: Number((risk * 3 * pt.quantity).toFixed(2)), rMultiple: 3, closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) };
            } else {
              if (live >= pt.stopLoss) return { ...pt, ltp: live, status: 'SL_HIT', realizedPnl: -Number((risk * pt.quantity).toFixed(2)), rMultiple: -1, closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) };
              if (live <= pt.target2_3R) return { ...pt, ltp: live, status: 'T2_3R_HIT', realizedPnl: Number((risk * 3 * pt.quantity).toFixed(2)), rMultiple: 3, closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) };
            }
            return { ...pt, ltp: live, realizedPnl: pnl, rMultiple: rMult };
          })
        );
      }

      // Auto Telegram alert for newly confirmed BUY / SELL setups
      if (tgAutoNotify && tgBotToken.trim() && tgChatId.trim()) {
        const confirmed = allSetups.filter((s) => s.status === 'BUY' || s.status === 'SELL').slice(0, 5);
        if (confirmed.length > 0) {
          const lines = confirmed.map(
            (s) =>
              `<b>${s.status}</b> ${s.shortCode} (${s.pairLabel}) · ${s.entryModelMatched} · Score: ${s.setupScore}/100 (${s.setupTier})\nEntry: ₹${s.confirmedEntry ?? s.plannedEntry} | SL: ₹${s.stopLoss} | T1(2R): ₹${s.target1_2R} | T2(3R): ₹${s.target2_3R}`
          );
          sendTelegramAlert(
            `<b>CSIF CRT–SMC–ICT Fusion Confirmed Setups</b>\n\n${lines.join('\n\n')}`,
            true
          );
        }
      }
    } catch (err: any) {
      setScanError(err?.message || 'Scan failed while fetching market candles.');
    } finally {
      setIsScanning(false);
    }
  }, [config, isScanning, marketHours.isOpen, tgAutoNotify, tgBotToken, tgChatId, sendTelegramAlert]);

  // Run initial scan automatically on mount and whenever universe/history/pairs change
  useEffect(() => {
    runFusionScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.universe, config.dailyHistoryRange]);

  // Instantly re-evaluate Entry Model, Direction, Pivot L/R, Entry Valid Candles, or Pairs using cached bars
  useEffect(() => {
    const cached = cachedBarsRef.current;
    if (!cached) return;
    const expectedKey = `${config.universe}|${config.dailyHistoryRange}|${config.pairIds.join(',')}`;
    if (cached.cacheKey !== expectedKey) {
      runFusionScan();
      return;
    }
    const universeItems = getUniverseItems(config.universe);
    const selectedPairs = APPROVED_MTF_PAIRS.filter((p) => config.pairIds.includes(p.id));
    if (selectedPairs.length === 0) return;

    const priority: Record<FusionSetupStatus, number> = {
      BUY: 1,
      SELL: 1,
      'FVG FORMED – RETEST PENDING': 2,
      'WAIT – FVG NOT FORMED': 3,
      'WAIT – CISD PENDING': 4,
      'WAIT – RECLAIM': 5,
      'WAIT – SWEEP': 6,
      'WAIT – CRT HISTORY': 7,
      REJECTED: 8,
    };

    const allSetups: FusionScannerResult[] = [];
    for (const item of universeItems) {
      for (const pair of selectedPairs) {
        const crtKey = `${pair.crtInterval}|${pair.crtInterval === '1d' ? config.dailyHistoryRange : pair.crtRange}`;
        const entryKey = `${pair.entryInterval}|${pair.entryInterval === '1d' ? config.dailyHistoryRange : pair.entryRange}`;
        const crtBars = cached.intervalBars[crtKey]?.[item.symbol] ?? [];
        const entryBars = cached.intervalBars[entryKey]?.[item.symbol] ?? [];
        const res = analyzeSingleSymbolPair(item, pair, crtBars, entryBars, config);
        if (config.directionFilter === 'BULLISH' && res.direction === 'BEARISH') continue;
        if (config.directionFilter === 'BEARISH' && res.direction === 'BULLISH') continue;
        allSetups.push(res);
      }
    }
    allSetups.sort((a, b) => priority[a.status] - priority[b.status] || b.setupScore - a.setupScore);
    setResults(allSetups);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.entryModel, config.directionFilter, config.pivotLeft, config.pivotRight, config.entryValidCandles, config.pairIds, config.highAccuracyFilter]);

  const handleRunBacktest = async () => {
    if (isBacktesting) return;
    setIsBacktesting(true);
    setBacktestError(null);
    try {
      const items = getUniverseItems(config.universe);
      const res = await runFusionBacktest(items, config);
      setPairPerformance(res.pairPerformance);
      setModelPerformance(res.modelPerformance);
      setBacktestTrades(res.trades);
    } catch (err: any) {
      setBacktestError(err?.message || 'Backtest execution failed.');
    } finally {
      setIsBacktesting(false);
    }
  };

  // Watchlist helpers
  const watchlistIds = useMemo(() => new Set(watchlist.map((w) => w.id)), [watchlist]);
  const toggleWatchlist = (setup: FusionScannerResult) => {
    setWatchlist((prev) =>
      prev.some((w) => w.id === setup.id)
        ? prev.filter((w) => w.id !== setup.id)
        : [setup, ...prev]
    );
  };

  // Paper trade helper (Strictly gated to NSE trading hours + NO auto broker orders)
  const openPaperTrade = (setup: FusionScannerResult) => {
    if (!marketHours.isOpen) {
      setPaperNotice(
        `Market Band Hai (${marketHours.statusText}): Paper Trading sirf trading hours (09:15 AM – 03:15 PM IST) me open hoti hai.`
      );
      return;
    }
    const entry = setup.confirmedEntry ?? setup.plannedEntry;
    if (!entry || !setup.stopLoss || !setup.target1_2R || !setup.target2_3R) {
      setPaperNotice('FVG/IFVG Entry, SL aur Targets banne ke baad hi Paper Trade open kar sakte hain.');
      return;
    }
    const riskPerUnit = Math.max(setup.tickSize, Math.abs(entry - setup.stopLoss));
    const maxRiskRs = paperCapital * 0.01; // 1% risk per paper trade
    const qty = Math.max(1, Math.floor(maxRiskRs / riskPerUnit));
    const side: 'BUY' | 'SELL' = setup.direction === 'BEARISH' ? 'SELL' : 'BUY';

    const matchedModel: CoreEntryZoneModel =
      setup.entryModelMatched === 'NONE' ? 'FVG' : setup.entryModelMatched;

    const newTrade: FusionPaperTrade = {
      id: `PT-${Date.now()}-${setup.shortCode}`,
      symbol: setup.symbol,
      shortCode: setup.shortCode,
      pairId: setup.pairId,
      pairLabel: setup.pairLabel,
      side,
      entryModel: matchedModel,
      entry: roundToTick(entry, setup.tickSize),
      stopLoss: setup.stopLoss,
      target1_2R: setup.target1_2R,
      target2_3R: setup.target2_3R,
      quantity: qty,
      ltp: setup.ltp || entry,
      status: 'OPEN',
      realizedPnl: 0,
      rMultiple: 0,
      openedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
    };
    setPaperTrades((prev) => [newTrade, ...prev]);
    setPaperNotice(`Paper Trade recorded (Research Only · No Broker Order): ${side} ${qty} ${setup.shortCode} @ ₹${newTrade.entry}`);
    setActiveTab('paper');
  };

  const closePaperTrade = (id: string) => {
    setPaperTrades((prev) =>
      prev.map((t) =>
        t.id === id && t.status === 'OPEN'
          ? { ...t, status: 'SQUARED_OFF', closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) }
          : t
      )
    );
  };

  const filteredResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return results.filter((r) => {
      if (config.showOnlyActiveOrConfirmed) {
        if (
          r.status !== 'BUY' &&
          r.status !== 'SELL' &&
          r.status !== 'FVG FORMED – RETEST PENDING'
        ) {
          return false;
        }
      }
      if (pairFilter !== 'ALL' && r.pairId !== pairFilter) return false;
      if (statusFilter !== 'ALL' && r.status !== statusFilter) return false;
      if (tierFilter !== 'ALL' && r.setupTier !== tierFilter) return false;
      if (q && !r.shortCode.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) {
        return false;
      }
      return true;
    });
  }, [results, config.showOnlyActiveOrConfirmed, pairFilter, statusFilter, tierFilter, searchQuery]);

  const kpis = useMemo(() => {
    const confirmed = results.filter((r) => r.status === 'BUY' || r.status === 'SELL').length;
    const fvgPending = results.filter((r) => r.status === 'FVG FORMED – RETEST PENDING').length;
    const aPlusSetups = results.filter((r) => r.setupScore >= 80).length;
    const cisdOrFvgWait = results.filter(
      (r) => r.status === 'WAIT – CISD PENDING' || r.status === 'WAIT – FVG NOT FORMED'
    ).length;
    const rejected = results.filter((r) => r.status === 'REJECTED').length;
    return { total: results.length, confirmed, fvgPending, aPlusSetups, cisdOrFvgWait, rejected };
  }, [results]);

  const exportCsv = (rows: FusionScannerResult[], filenamePrefix: string) => {
    const headers = [
      'Symbol',
      'Name',
      'Pair',
      'Status',
      'SetupScore',
      'SetupTier',
      'Direction',
      'Model',
      'LTP',
      'TickSize',
      'CISD',
      'CHoCH',
      'BOS',
      'Displacement',
      'LocationZone',
      'M1_High',
      'M1_Low',
      'M2_High',
      'M2_Low',
      'CISD_Level',
      'FVG_Low',
      'FVG_High',
      'Planned_Entry',
      'Confirmed_Entry',
      'Stop_Loss',
      'Target_1_2R',
      'Target_2_3R',
    ];
    const csvLines = [
      headers.join(','),
      ...rows.map((r) =>
        [
          r.shortCode,
          `"${r.name}"`,
          `"${r.pairLabel}"`,
          `"${r.status}"`,
          r.setupScore,
          `"${r.setupTier}"`,
          r.direction,
          r.entryModelMatched,
          r.ltp,
          r.tickSize,
          r.cisdConfirmed ? 'YES' : 'NO',
          r.chochConfirmed ? 'YES' : 'NO',
          r.bosConfirmed ? 'YES' : 'NO',
          r.displacementConfirmed ? `YES (${r.displacementRatio}x)` : 'NO',
          r.locationZone,
          r.m1High ?? '',
          r.m1Low ?? '',
          r.m2High ?? '',
          r.m2Low ?? '',
          r.cisdLevel ?? '',
          r.fvgLow ?? '',
          r.fvgHigh ?? '',
          r.plannedEntry ?? '',
          r.confirmedEntry ?? '',
          r.stopLoss ?? '',
          r.target1_2R ?? '',
          r.target2_3R ?? '',
        ].join(',')
      ),
    ];
    const blob = new Blob([csvLines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${filenamePrefix}_${new Date().toISOString().slice(0, 10)}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const togglePairInConfig = (pairId: MtfPairId) => {
    setConfig((prev) => {
      const exists = prev.pairIds.includes(pairId);
      const next = exists
        ? prev.pairIds.filter((id) => id !== pairId)
        : [...prev.pairIds, pairId];
      return { ...prev, pairIds: next.length > 0 ? next : [pairId] };
    });
  };

  return (
    <div className="max-w-[1600px] mx-auto space-y-6 pb-16">
      {/* Model Identity & Control Strip */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="space-y-1.5">
            <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100">
              CSIF CRT–SMC–ICT Fusion Model
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Execution: Scanner / Research / Watchlist · Broker Auto-Order Disabled · Yahoo Finance Live OHLCV · {marketHours.statusText}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={() => exportCsv(filteredResults, 'csif_fusion_scan')}
              disabled={filteredResults.length === 0}
              className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-40"
            >
              <Download size={14} />
              <span>Export CSV</span>
            </button>
            <button
              onClick={runFusionScan}
              disabled={isScanning}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw size={14} className={isScanning ? 'animate-spin' : ''} />
              <span>{isScanning ? 'Scanning Market...' : 'Scan Fusion Setups'}</span>
            </button>
          </div>
        </div>

        {/* Workspace Navigation Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <nav className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'scanner', label: 'Fusion Scanner', icon: Layers },
                { id: 'watchlist', label: `Qualified Watchlist (${watchlist.length})`, icon: Bookmark },
                { id: 'backtest', label: '5-Pair MTF Backtest', icon: BarChart3 },
                { id: 'paper', label: `Paper Trading (${paperTrades.filter((p) => p.status === 'OPEN').length} Open)`, icon: Briefcase },
                { id: 'alerts', label: 'Telegram & Model Rules', icon: BookOpen },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`px-3.5 py-2 rounded-md text-xs font-medium transition-colors flex items-center gap-2 whitespace-nowrap shrink-0 ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  <Icon size={14} />
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            Universe scanned: {scannedSymbolCount}/{getUniverseItems(config.universe).length} · Updated: {lastScannedAt}
          </div>
        </div>
      </section>

      {/* Scanner Parameters Bar */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300">
            <SlidersHorizontal size={14} />
            <span>Model Parameters</span>
          </div>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>Universe:</span>
            <select
              value={config.universe}
              onChange={(e) => setConfig((c) => ({ ...c, universe: e.target.value as FusionUniverseKey }))}
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium"
            >
              <option value="ALL_INDEX">All Index (41 Symbols)</option>
              <option value="STOCKS_NSE">NSE Stocks (45 Symbols)</option>
              <option value="STOCKS_BSE">BSE Stocks (20 Symbols)</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>CRT & Setup Direction:</span>
            <select
              value={config.directionFilter}
              onChange={(e) =>
                setConfig((c) => ({ ...c, directionFilter: e.target.value as FusionDirectionFilter }))
              }
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium"
            >
              <option value="BOTH">Both (Bullish + Bearish)</option>
              <option value="BULLISH">Bullish Only</option>
              <option value="BEARISH">Bearish Only</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>Entry Model:</span>
            <select
              value={config.entryModel}
              onChange={(e) =>
                setConfig((c) => ({ ...c, entryModel: e.target.value as FusionEntryModel }))
              }
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium"
            >
              <option value="AUTO">Automatic (Smart Fusion)</option>
              <option value="FVG">FVG (Primary)</option>
              <option value="IFVG">IFVG (Alternative)</option>
              <option value="OB">Order Block (OB)</option>
              <option value="BOB">Breaker Block (BOB)</option>
              <option value="BOTH_FVG_IFVG">FVG + IFVG (Fusion)</option>
            </select>
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400">
            <span>Daily History:</span>
            <select
              value={config.dailyHistoryRange}
              onChange={(e) =>
                setConfig((c) => ({ ...c, dailyHistoryRange: e.target.value as '1y' | '6mo' | '3mo' }))
              }
              className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-medium"
            >
              <option value="1y">1 Year</option>
              <option value="6mo">6 Months</option>
              <option value="3mo">3 Months</option>
            </select>
          </label>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span>Pivot L/R:</span>
            <input
              type="number"
              min={1}
              max={10}
              value={config.pivotLeft}
              onChange={(e) => setConfig((c) => ({ ...c, pivotLeft: Math.max(1, Number(e.target.value) || 3) }))}
              className="w-12 px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-mono tabular-nums"
            />
            <span>/</span>
            <input
              type="number"
              min={1}
              max={10}
              value={config.pivotRight}
              onChange={(e) => setConfig((c) => ({ ...c, pivotRight: Math.max(1, Number(e.target.value) || 3) }))}
              className="w-12 px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-mono tabular-nums"
            />
          </label>

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-400">
            <span>Entry Valid Bars:</span>
            <input
              type="number"
              min={1}
              max={25}
              value={config.entryValidCandles}
              onChange={(e) =>
                setConfig((c) => ({
                  ...c,
                  entryValidCandles: Math.max(1, Math.min(25, Number(e.target.value) || 3)),
                }))
              }
              className="w-14 px-2 py-1 rounded bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 text-xs font-mono tabular-nums"
            />
          </label>

          <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.showOnlyActiveOrConfirmed}
              onChange={(e) =>
                setConfig((c) => ({ ...c, showOnlyActiveOrConfirmed: e.target.checked }))
              }
              className="rounded border-slate-400"
            />
            <span>Show Only Active / Confirmed Entries</span>
          </label>

          <label className="flex items-center gap-2 text-xs text-emerald-700 dark:text-emerald-300 cursor-pointer select-none font-medium">
            <input
              type="checkbox"
              checked={Boolean(config.highAccuracyFilter)}
              onChange={(e) =>
                setConfig((c) => ({ ...c, highAccuracyFilter: e.target.checked }))
              }
              className="rounded border-slate-400"
            />
            <span>High-Accuracy Gate (Score 80+ &amp; Structure/Disp)</span>
          </label>
        </div>

        {/* Approved 5 Multi-Timeframe Setup Pairs Selector */}
        <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-slate-200 dark:border-slate-800">
          <span className="text-xs font-medium text-slate-600 dark:text-slate-400 mr-1">
            Approved MTF Pairs:
          </span>
          {APPROVED_MTF_PAIRS.map((pair) => {
            const checked = config.pairIds.includes(pair.id);
            return (
              <button
                key={pair.id}
                onClick={() => togglePairInConfig(pair.id)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 border ${
                  checked
                    ? 'bg-slate-900 dark:bg-emerald-600/20 text-white dark:text-emerald-300 border-slate-900 dark:border-emerald-500/40'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {pair.order}. {pair.crtTimeframeLabel} → {pair.entryTimeframeLabel}
              </button>
            );
          })}
        </div>
      </section>

      {scanError && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle size={15} />
          <span>{scanError}</span>
        </div>
      )}

      {/* TAB 1: FUSION SCANNER */}
      {activeTab === 'scanner' && (
        <div className="space-y-5">
          {/* 5 KPI Cards */}
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-slate-500 dark:text-slate-400">Pair Evaluations</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-slate-900 dark:text-white mt-1">
                {kpis.total}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-emerald-700 dark:text-emerald-400">Retest Confirmed (BUY/SELL)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400 mt-1">
                {kpis.confirmed}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-amber-700 dark:text-amber-400">FVG Formed · Retest Pending</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400 mt-1">
                {kpis.fvgPending}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-sky-700 dark:text-sky-400">CISD / FVG Wait</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-sky-700 dark:text-sky-400 mt-1">
                {kpis.cisdOrFvgWait}
              </div>
            </div>
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4">
              <div className="text-xs text-rose-700 dark:text-rose-400">Rejected (Double Sweep / Inv.)</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400 mt-1">
                {kpis.rejected}
              </div>
            </div>
          </div>

          {/* Search & Status Filters */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="relative">
                <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search symbol..."
                  className="pl-8 pr-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white focus:outline-none focus:border-emerald-500"
                />
              </div>

              <select
                value={pairFilter}
                onChange={(e) => setPairFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value="ALL">All 5 MTF Pairs</option>
                {APPROVED_MTF_PAIRS.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.label}
                  </option>
                ))}
              </select>

              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value="ALL">All 9 Stages</option>
                <option value="BUY">BUY (Retest Confirmed)</option>
                <option value="SELL">SELL (Retest Confirmed)</option>
                <option value="FVG FORMED – RETEST PENDING">FVG FORMED – RETEST PENDING</option>
                <option value="WAIT – FVG NOT FORMED">WAIT – FVG NOT FORMED</option>
                <option value="WAIT – CISD PENDING">WAIT – CISD PENDING</option>
                <option value="WAIT – RECLAIM">WAIT – RECLAIM</option>
                <option value="WAIT – SWEEP">WAIT – SWEEP</option>
                <option value="WAIT – CRT HISTORY">WAIT – CRT HISTORY</option>
                <option value="REJECTED">REJECTED</option>
              </select>

              <select
                value={tierFilter}
                onChange={(e) => setTierFilter(e.target.value as any)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value="ALL">All Score Tiers</option>
                <option value="A+ Setup">A+ Setup (80–100)</option>
                <option value="A Setup">A Setup (70–79)</option>
                <option value="Watchlist">Watchlist (60–69)</option>
                <option value="Reject / Wait">Reject / Wait (&lt;60)</option>
              </select>
            </div>

            <div className="text-xs text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              Showing {filteredResults.length} setups · A+ (80+): {kpis.aPlusSetups}
            </div>
          </div>

          {/* Scanner Data Grid + Setup Inspector */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            <div className={`${selectedSetup ? 'xl:col-span-8' : 'xl:col-span-12'} bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden`}>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-[11px] font-semibold text-slate-600 dark:text-slate-400">
                      <th className="py-3 px-4">Instrument</th>
                      <th className="py-3 px-3">CRT → Entry</th>
                      <th className="py-3 px-3">Stage / SMC Confluence</th>
                      <th className="py-3 px-3 text-center">Score</th>
                      <th className="py-3 px-3 text-right">LTP / Tick</th>
                      <th className="py-3 px-3 text-right">Entry (Plan / Conf)</th>
                      <th className="py-3 px-3 text-right">SL (ATR Buf)</th>
                      <th className="py-3 px-3 text-right">T1 (2R) / T2 (3R)</th>
                      <th className="py-3 px-4 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
                    {isScanning && results.length === 0 ? (
                      Array.from({ length: 6 }).map((_, i) => (
                        <tr key={i} className="animate-pulse">
                          <td colSpan={9} className="py-4 px-4">
                            <div className="h-4 bg-slate-200 dark:bg-slate-800 rounded w-full" />
                          </td>
                        </tr>
                      ))
                    ) : filteredResults.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-12 px-4 text-center text-slate-500 dark:text-slate-400">
                          <p className="font-medium text-sm">Koi matching setup nahi mila.</p>
                          <p className="text-xs mt-1">
                            Active/Confirmed ya Score Tier filter hatayein ya doosra Universe / MTF pair select karke scan karein.
                          </p>
                        </td>
                      </tr>
                    ) : (
                      filteredResults.slice(0, 120).map((row) => {
                        const isSaved = watchlistIds.has(row.id);
                        const isSelected = selectedSetup?.id === row.id;
                        return (
                          <tr
                            key={row.id}
                            onClick={() => setSelectedSetup(row)}
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-slate-100 dark:bg-slate-800/80'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/40'
                            }`}
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                                <span>{row.shortCode}</span>
                                {row.direction === 'BULLISH' && (
                                  <TrendingUp size={13} className="text-emerald-600 dark:text-emerald-400" />
                                )}
                                {row.direction === 'BEARISH' && (
                                  <TrendingDown size={13} className="text-rose-600 dark:text-rose-400" />
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate max-w-[150px]">
                                {row.name}
                              </div>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap text-slate-700 dark:text-slate-300">
                              <div>{row.crtTimeframe} → {row.entryTimeframe}</div>
                              <div className="text-[10px] text-slate-500">
                                {row.entryModelMatched !== 'NONE' ? row.entryModelMatched : row.sweepType} · {row.locationZone}
                              </div>
                            </td>
                            <td className="py-3 px-3 whitespace-nowrap">
                              <span className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${statusTone(row.status)}`}>
                                {row.status}
                              </span>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400 mt-1 font-mono">
                                {row.cisdConfirmed ? 'CISD✓' : 'CISD·'} {row.chochConfirmed ? 'CHoCH✓' : ''} {row.bosConfirmed ? 'BOS✓' : ''} {row.displacementConfirmed ? 'Disp✓' : ''}
                              </div>
                              {row.rejectionReason && (
                                <div className="text-[10px] text-rose-600 dark:text-rose-400 mt-0.5">
                                  {row.rejectionReason}
                                </div>
                              )}
                            </td>
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              <div className="font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                                {row.setupScore}/100
                              </div>
                              <span className={`inline-block mt-0.5 px-1.5 py-0.5 rounded text-[10px] font-medium ${tierTone(row.setupTier)}`}>
                                {row.setupTier}
                              </span>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              <div className="font-semibold text-slate-900 dark:text-white">
                                ₹{row.ltp.toLocaleString('en-IN')}
                              </div>
                              <div className="text-[10px] text-slate-500">Tick ₹{row.tickSize}</div>
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {row.confirmedEntry !== null ? (
                                <div className="font-semibold text-emerald-700 dark:text-emerald-400">
                                  Conf: ₹{row.confirmedEntry}
                                </div>
                              ) : row.plannedEntry !== null ? (
                                <div className="font-semibold text-amber-700 dark:text-amber-300">
                                  Plan: ₹{row.plannedEntry}
                                </div>
                              ) : (
                                <span className="text-slate-400">--</span>
                              )}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-700 dark:text-rose-400">
                              {row.stopLoss !== null ? `₹${row.stopLoss}` : '--'}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {row.target1_2R !== null && row.target2_3R !== null ? (
                                <>
                                  <div className="text-emerald-700 dark:text-emerald-400">
                                    2R: ₹{row.target1_2R}
                                  </div>
                                  <div className="text-[11px] text-slate-500">
                                    3R: ₹{row.target2_3R}
                                  </div>
                                </>
                              ) : (
                                <span className="text-slate-400">--</span>
                              )}
                            </td>
                            <td
                              className="py-3 px-4 text-right whitespace-nowrap"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <div className="inline-flex items-center gap-1.5">
                                <button
                                  onClick={() => toggleWatchlist(row)}
                                  title={isSaved ? 'Remove from Watchlist' : 'Add to Qualified Watchlist'}
                                  className={`p-1.5 rounded border transition-colors ${
                                    isSaved
                                      ? 'bg-emerald-600/15 border-emerald-500/40 text-emerald-600 dark:text-emerald-400'
                                      : 'border-slate-300 dark:border-slate-700 text-slate-500 hover:text-slate-900 dark:hover:text-white'
                                  }`}
                                >
                                  {isSaved ? <BookmarkCheck size={14} /> : <Bookmark size={14} />}
                                </button>
                                {(row.plannedEntry !== null || row.confirmedEntry !== null) && (
                                  <button
                                    onClick={() => openPaperTrade(row)}
                                    className="px-2.5 py-1 rounded bg-slate-900 dark:bg-slate-800 hover:bg-slate-700 text-white text-[11px] font-medium"
                                  >
                                    Paper
                                  </button>
                                )}
                                <ChevronRight size={14} className="text-slate-400" />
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

            {/* Setup Detail Inspector */}
            {selectedSetup && (
              <aside className="xl:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                  <div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white">
                      {selectedSetup.shortCode} · {selectedSetup.pairLabel}
                    </h3>
                    <p className="text-xs text-slate-500 dark:text-slate-400">
                      {selectedSetup.name} · Tick ₹{selectedSetup.tickSize} · ATR ₹{selectedSetup.atr}
                    </p>
                  </div>
                  <button
                    onClick={() => setSelectedSetup(null)}
                    className="p-1.5 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-500"
                  >
                    <X size={16} />
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2">
                  <span className={`inline-block px-2.5 py-1 rounded text-xs font-semibold ${statusTone(selectedSetup.status)}`}>
                    {selectedSetup.status}
                  </span>
                  <span className={`inline-block px-2.5 py-1 rounded text-xs font-mono font-bold ${tierTone(selectedSetup.setupTier)}`}>
                    {selectedSetup.setupScore}/100 · {selectedSetup.setupTier}
                  </span>
                </div>

                {/* Layer 1: CRT Engine */}
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-200">
                    Layer 1 · CRT Engine (M1 → M2 → M3)
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono tabular-nums text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div>M1 High: ₹{selectedSetup.m1High ?? '--'}</div>
                    <div>M1 Low: ₹{selectedSetup.m1Low ?? '--'}</div>
                    <div>M2 High: ₹{selectedSetup.m2High ?? '--'}</div>
                    <div>M2 Low: ₹{selectedSetup.m2Low ?? '--'}</div>
                    <div>Sweep: {selectedSetup.sweepType}</div>
                    <div>Reclaim: {selectedSetup.reclaimed ? 'YES' : 'NO'}</div>
                  </div>
                </div>

                {/* Layer 2: All 11 SMC + ICT Modules */}
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-200">
                    Layer 2 · SMC & ICT 11-Module Check ({selectedSetup.entryTimeframe})
                  </div>
                  <div className="space-y-1.5 font-mono tabular-nums text-slate-700 dark:text-slate-300 bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div>CISD: {selectedSetup.cisdConfirmed ? `Confirmed @ ₹${selectedSetup.cisdLevel}` : 'Pending'}</div>
                    <div>CHoCH / BOS: {selectedSetup.chochConfirmed ? 'CHoCH✓' : 'CHoCH–'} / {selectedSetup.bosConfirmed ? 'BOS✓' : 'BOS–'}</div>
                    <div>
                      Displacement:{' '}
                      {selectedSetup.displacementConfirmed ? `YES (${selectedSetup.displacementRatio}x ATR)` : 'NO'}
                    </div>
                    <div>
                      Location Filter: {selectedSetup.locationZone} ({selectedSetup.premiumDiscountAligned ? 'Aligned✓' : 'Unaligned'})
                    </div>
                    <div>
                      FVG Zone:{' '}
                      {selectedSetup.fvgLow !== null && selectedSetup.fvgHigh !== null
                        ? `₹${selectedSetup.fvgLow} – ₹${selectedSetup.fvgHigh}`
                        : 'Not Formed'}
                    </div>
                    <div>
                      IFVG Zone:{' '}
                      {selectedSetup.ifvgLow !== null && selectedSetup.ifvgHigh !== null
                        ? `₹${selectedSetup.ifvgLow} – ₹${selectedSetup.ifvgHigh}`
                        : 'None'}
                    </div>
                    <div>
                      Order Block (OB):{' '}
                      {selectedSetup.obZone
                        ? `₹${roundToTick(selectedSetup.obZone.low, selectedSetup.tickSize)} – ₹${roundToTick(selectedSetup.obZone.high, selectedSetup.tickSize)}`
                        : 'None'}
                    </div>
                    <div>
                      Breaker Block (BOB):{' '}
                      {selectedSetup.bobZone
                        ? `₹${roundToTick(selectedSetup.bobZone.low, selectedSetup.tickSize)} – ₹${roundToTick(selectedSetup.bobZone.high, selectedSetup.tickSize)}`
                        : 'None'}
                    </div>
                    <div>
                      HTF Demand / Supply:{' '}
                      {selectedSetup.demandZone
                        ? `D ₹${roundToTick(selectedSetup.demandZone.low, selectedSetup.tickSize)}`
                        : 'D --'}{' '}
                      /{' '}
                      {selectedSetup.supplyZone
                        ? `S ₹${roundToTick(selectedSetup.supplyZone.high, selectedSetup.tickSize)}`
                        : 'S --'}{' '}
                      ({selectedSetup.sdAligned ? 'Aligned✓' : 'Neutral'})
                    </div>
                  </div>
                </div>

                {/* Layer 3: Trade Planning & 100-Point Breakdown */}
                <div className="space-y-2 text-xs">
                  <div className="font-semibold text-slate-900 dark:text-slate-200">
                    Layer 3 · Risk Plan & 100-Point Score Breakdown
                  </div>
                  <div className="grid grid-cols-2 gap-2 font-mono tabular-nums bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800">
                    <div>
                      <span className="text-slate-500 block text-[10px]">Planned Entry (Midpoint)</span>
                      <strong className="text-amber-700 dark:text-amber-300">
                        {selectedSetup.plannedEntry !== null ? `₹${selectedSetup.plannedEntry}` : '--'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Confirmed Entry</span>
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        {selectedSetup.confirmedEntry !== null ? `₹${selectedSetup.confirmedEntry}` : 'Retest Pending'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">SL (M2 + ATR Buffer)</span>
                      <strong className="text-rose-700 dark:text-rose-400">
                        {selectedSetup.stopLoss !== null ? `₹${selectedSetup.stopLoss}` : '--'}
                      </strong>
                    </div>
                    <div>
                      <span className="text-slate-500 block text-[10px]">Target 1 (2R) / T2 (3R)</span>
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        {selectedSetup.target1_2R !== null ? `₹${selectedSetup.target1_2R} / ₹${selectedSetup.target2_3R}` : '--'}
                      </strong>
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums bg-slate-50 dark:bg-slate-950 p-3 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400">
                    <div>CRT Reclaim: {selectedSetup.scoreBreakdown.crtReclaim}/20</div>
                    <div>CISD: {selectedSetup.scoreBreakdown.cisd}/15</div>
                    <div>CHoCH / BOS: {selectedSetup.scoreBreakdown.structureShift}/15</div>
                    <div>Displacement: {selectedSetup.scoreBreakdown.displacement}/10</div>
                    <div>Active Zone: {selectedSetup.scoreBreakdown.zoneFormed}/15</div>
                    <div>Retest Conf: {selectedSetup.scoreBreakdown.retestConfirmed}/15</div>
                    <div>Prem/Disc: {selectedSetup.scoreBreakdown.premiumDiscount}/5</div>
                    <div>S&amp;D Context: {selectedSetup.scoreBreakdown.supplyDemand}/5</div>
                  </div>
                </div>

                <ul className="space-y-1 text-xs text-slate-600 dark:text-slate-400 list-disc pl-4">
                  {selectedSetup.notes.map((n, idx) => (
                    <li key={idx}>{n}</li>
                  ))}
                </ul>

                <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <button
                    onClick={() => toggleWatchlist(selectedSetup)}
                    className="flex-1 px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800"
                  >
                    {watchlistIds.has(selectedSetup.id) ? 'Remove Watchlist' : 'Save to Watchlist'}
                  </button>
                  {(selectedSetup.plannedEntry !== null || selectedSetup.confirmedEntry !== null) && (
                    <button
                      onClick={() => openPaperTrade(selectedSetup)}
                      className="flex-1 px-3 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold hover:bg-slate-800 dark:hover:bg-emerald-500"
                    >
                      Log Paper Trade
                    </button>
                  )}
                  <button
                    onClick={() =>
                      sendTelegramAlert(
                        `<b>${selectedSetup.status}</b> ${selectedSetup.shortCode} (${selectedSetup.pairLabel}) · Score: ${selectedSetup.setupScore}/100 (${selectedSetup.setupTier})\nPlanned Entry: ₹${selectedSetup.plannedEntry ?? '--'} | SL: ₹${selectedSetup.stopLoss ?? '--'}\nT1 (2R): ₹${selectedSetup.target1_2R ?? '--'} | T2 (3R): ₹${selectedSetup.target2_3R ?? '--'}`
                      )
                    }
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1"
                  >
                    <Send size={13} />
                    <span>Telegram</span>
                  </button>
                </div>
              </aside>
            )}
          </div>
        </div>
      )}

      {/* TAB 2: QUALIFIED WATCHLIST */}
      {activeTab === 'watchlist' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Qualified CRT Watchlist
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                High-conviction CRT + SMC/ICT setups saved from your scans. Re-scan updates their live status automatically.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => exportCsv(watchlist, 'csif_qualified_watchlist')}
                disabled={watchlist.length === 0}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-200 disabled:opacity-40"
              >
                Export Watchlist CSV
              </button>
              <button
                onClick={() => setWatchlist([])}
                disabled={watchlist.length === 0}
                className="px-3.5 py-2 rounded-lg border border-rose-500/30 text-xs font-medium text-rose-600 dark:text-rose-400 disabled:opacity-40"
              >
                Clear All
              </button>
            </div>
          </div>

          {watchlist.length === 0 ? (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
              <p className="text-sm font-medium">Watchlist abhi khali hai.</p>
              <p className="text-xs mt-1">
                Fusion Scanner tab me kisi bhi setup par Bookmark icon dabakar yahan add karein.
              </p>
              <button
                onClick={() => setActiveTab('scanner')}
                className="mt-4 px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold"
              >
                Open Fusion Scanner
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400">
                    <th className="py-2.5 px-3">Symbol</th>
                    <th className="py-2.5 px-3">MTF Pair</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">LTP</th>
                    <th className="py-2.5 px-3 text-right">Planned Entry</th>
                    <th className="py-2.5 px-3 text-right">Stop Loss</th>
                    <th className="py-2.5 px-3 text-right">T1 (2R) / T2 (3R)</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {watchlist.map((w) => (
                    <tr key={w.id}>
                      <td className="py-3 px-3 font-semibold text-slate-900 dark:text-white">
                        {w.shortCode} · {w.direction}
                      </td>
                      <td className="py-3 px-3 text-slate-600 dark:text-slate-300">{w.pairLabel}</td>
                      <td className="py-3 px-3">
                        <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${statusTone(w.status)}`}>
                          {w.status}
                        </span>
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">₹{w.ltp}</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums">
                        {w.confirmedEntry ?? w.plannedEntry ? `₹${w.confirmedEntry ?? w.plannedEntry}` : '--'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-rose-600 dark:text-rose-400">
                        {w.stopLoss ? `₹${w.stopLoss}` : '--'}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                        {w.target1_2R && w.target2_3R ? `₹${w.target1_2R} / ₹${w.target2_3R}` : '--'}
                      </td>
                      <td className="py-3 px-3 text-right space-x-2">
                        <button
                          onClick={() => openPaperTrade(w)}
                          className="px-2.5 py-1 rounded bg-slate-900 dark:bg-emerald-600 text-white text-[11px]"
                        >
                          Paper
                        </button>
                        <button
                          onClick={() => toggleWatchlist(w)}
                          className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-[11px]"
                        >
                          Remove
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 3: 5-PAIR MTF BACKTEST & PERFORMANCE */}
      {activeTab === 'backtest' && (
        <section className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                5-Pair Multi-Timeframe Backtest & Performance Analysis
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Teeno universes par sabhi 5 Approved CRT → Entry Pairs ki alag-alag historical win rate, 2R/3R expectancy aur profit factor audit karta hai.
              </p>
            </div>
            <button
              onClick={handleRunBacktest}
              disabled={isBacktesting}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw size={14} className={isBacktesting ? 'animate-spin' : ''} />
              <span>{isBacktesting ? 'Running 5-Pair Audit...' : 'Run 5-Pair Backtest'}</span>
            </button>
          </div>

          {backtestError && (
            <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-600 dark:text-rose-400">
              {backtestError}
            </div>
          )}

          {/* Comparative SMC Entry Models Performance Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-white">
              Entry Model Comparison (FVG vs IFVG vs Order Block vs Breaker Block)
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4">SMC Entry Model</th>
                    <th className="py-3 px-3 text-right">CRT Reclaims</th>
                    <th className="py-3 px-3 text-right">Confirmed Trades</th>
                    <th className="py-3 px-3 text-right">2R Wins</th>
                    <th className="py-3 px-3 text-right">3R Wins</th>
                    <th className="py-3 px-3 text-right">Losses (-1R)</th>
                    <th className="py-3 px-3 text-right">Win Rate</th>
                    <th className="py-3 px-3 text-right">Net R</th>
                    <th className="py-3 px-4 text-right">Profit Factor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {modelPerformance.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 px-4 text-center font-sans text-slate-500 dark:text-slate-400">
                        "Run 5-Pair Backtest" par click karke FVG, IFVG, OB aur BOB ka alag-alag historical comparison dekhein.
                      </td>
                    </tr>
                  ) : (
                    modelPerformance.map((m) => (
                      <tr key={m.entryModel}>
                        <td className="py-3 px-4 font-sans font-semibold text-slate-900 dark:text-white">
                          {m.label}
                        </td>
                        <td className="py-3 px-3 text-right">{m.totalSetups}</td>
                        <td className="py-3 px-3 text-right">{m.confirmedTrades}</td>
                        <td className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400">{m.wins2R}</td>
                        <td className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400">{m.wins3R}</td>
                        <td className="py-3 px-3 text-right text-rose-600 dark:text-rose-400">{m.losses}</td>
                        <td className="py-3 px-3 text-right font-bold">{m.winRatePct}%</td>
                        <td className={`py-3 px-3 text-right font-bold ${m.netR >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {m.netR >= 0 ? '+' : ''}{m.netR}R
                        </td>
                        <td className="py-3 px-4 text-right">{m.profitFactor}x</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {/* Separate 5-Pair Breakdown Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="p-4 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-white">
              Individual Performance by Approved MTF Pair ({config.entryModel})
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                    <th className="py-3 px-4">MTF Pair</th>
                    <th className="py-3 px-3 text-right">CRT Reclaims</th>
                    <th className="py-3 px-3 text-right">Confirmed Trades</th>
                    <th className="py-3 px-3 text-right">2R Wins</th>
                    <th className="py-3 px-3 text-right">3R Wins</th>
                    <th className="py-3 px-3 text-right">Losses (-1R)</th>
                    <th className="py-3 px-3 text-right">Win Rate</th>
                    <th className="py-3 px-3 text-right">Net R</th>
                    <th className="py-3 px-4 text-right">Profit Factor</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {pairPerformance.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-10 px-4 text-center font-sans text-slate-500 dark:text-slate-400">
                        "Run 5-Pair Backtest" par click karke real historical candles par sabhi 5 pairs ka performance report dekhein.
                      </td>
                    </tr>
                  ) : (
                    pairPerformance.map((p) => (
                      <tr key={p.pairId}>
                        <td className="py-3 px-4 font-sans font-semibold text-slate-900 dark:text-white">
                          {p.pairLabel}
                        </td>
                        <td className="py-3 px-3 text-right">{p.totalSetups}</td>
                        <td className="py-3 px-3 text-right">{p.confirmedTrades}</td>
                        <td className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400">{p.wins2R}</td>
                        <td className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400">{p.wins3R}</td>
                        <td className="py-3 px-3 text-right text-rose-600 dark:text-rose-400">{p.losses}</td>
                        <td className="py-3 px-3 text-right font-bold">{p.winRatePct}%</td>
                        <td className={`py-3 px-3 text-right font-bold ${p.netR >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {p.netR >= 0 ? '+' : ''}{p.netR}R
                        </td>
                        <td className="py-3 px-4 text-right">{p.profitFactor}x</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {backtestTrades.length > 0 && (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="p-4 border-b border-slate-200 dark:border-slate-800 text-sm font-semibold text-slate-900 dark:text-white">
                Historical Verified Trades ({backtestTrades.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                      <th className="py-2.5 px-4">Symbol</th>
                      <th className="py-2.5 px-3">MTF Pair</th>
                      <th className="py-2.5 px-3">Model / Dir</th>
                      <th className="py-2.5 px-3 text-right">Entry</th>
                      <th className="py-2.5 px-3 text-right">Stop Loss</th>
                      <th className="py-2.5 px-3 text-right">Exit</th>
                      <th className="py-2.5 px-4 text-right">Outcome (R)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                    {backtestTrades.slice(0, 60).map((t) => (
                      <tr key={t.id}>
                        <td className="py-2.5 px-4 font-sans font-semibold text-slate-900 dark:text-white">
                          {t.shortCode} <span className="text-slate-500 text-[11px]">({t.signalDate})</span>
                        </td>
                        <td className="py-2.5 px-3 font-sans">{t.pairLabel}</td>
                        <td className="py-2.5 px-3">{t.entryModel} · {t.direction}</td>
                        <td className="py-2.5 px-3 text-right">₹{t.entry}</td>
                        <td className="py-2.5 px-3 text-right text-rose-600 dark:text-rose-400">₹{t.stopLoss}</td>
                        <td className="py-2.5 px-3 text-right">₹{t.exitPrice}</td>
                        <td className={`py-2.5 px-4 text-right font-semibold ${t.rMultiple > 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {t.outcome} ({t.rMultiple > 0 ? `+${t.rMultiple}R` : `${t.rMultiple}R`})
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </section>
      )}

      {/* TAB 4: PAPER TRADING (RESEARCH ONLY) */}
      {activeTab === 'paper' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                Paper Trading Ledger (Research Only · No Auto Broker Order)
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                Trading Hours Lock: {marketHours.isOpen ? 'Market Open — Paper Trades Active' : `${marketHours.statusText} — Naye Paper Trades Band Hain`}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
                <span>Paper Capital (₹):</span>
                <input
                  type="number"
                  min={10000}
                  step={10000}
                  value={paperCapital}
                  onChange={(e) => setPaperCapital(Math.max(10000, Number(e.target.value) || 200000))}
                  className="w-28 px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono tabular-nums"
                />
              </label>
              <button
                onClick={() => setPaperTrades([])}
                disabled={paperTrades.length === 0}
                className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-xs font-medium text-rose-600 dark:text-rose-400 disabled:opacity-40"
              >
                Clear History
              </button>
            </div>
          </div>

          {paperNotice && (
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/30 text-xs text-amber-700 dark:text-amber-300 flex items-center justify-between">
              <span>{paperNotice}</span>
              <button onClick={() => setPaperNotice(null)}>
                <X size={14} />
              </button>
            </div>
          )}

          {paperTrades.length === 0 ? (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
              <Clock size={24} className="mx-auto mb-2 opacity-60" />
              <p className="text-sm font-medium">Abhi koi Paper Trade record nahi hai.</p>
              <p className="text-xs mt-1">
                Market hours (09:15–15:15 IST) me Fusion Scanner se kisi bhi Planned/Confirmed setup par "Paper" click karein.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3">Symbol / Pair</th>
                    <th className="py-2.5 px-3">Side / Model</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Entry</th>
                    <th className="py-2.5 px-3 text-right">LTP</th>
                    <th className="py-2.5 px-3 text-right">SL</th>
                    <th className="py-2.5 px-3 text-right">T1 (2R) / T2 (3R)</th>
                    <th className="py-2.5 px-3 text-right">P&L / R</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {paperTrades.map((pt) => (
                    <tr key={pt.id}>
                      <td className="py-3 px-3 font-sans">
                        <div className="font-semibold text-slate-900 dark:text-white">{pt.shortCode}</div>
                        <div className="text-[11px] text-slate-500">{pt.pairLabel}</div>
                      </td>
                      <td className="py-3 px-3">
                        {pt.side} · {pt.entryModel}
                      </td>
                      <td className="py-3 px-3 text-right">{pt.quantity}</td>
                      <td className="py-3 px-3 text-right">₹{pt.entry}</td>
                      <td className="py-3 px-3 text-right">₹{pt.ltp}</td>
                      <td className="py-3 px-3 text-right text-rose-600 dark:text-rose-400">₹{pt.stopLoss}</td>
                      <td className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400">
                        ₹{pt.target1_2R} / ₹{pt.target2_3R}
                      </td>
                      <td className={`py-3 px-3 text-right font-semibold ${pt.realizedPnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                        {pt.realizedPnl >= 0 ? '+' : ''}₹{pt.realizedPnl} ({pt.rMultiple}R)
                      </td>
                      <td className="py-3 px-3 text-right">
                        {pt.status === 'OPEN' ? (
                          <button
                            onClick={() => closePaperTrade(pt.id)}
                            className="px-2.5 py-1 rounded bg-rose-600 text-white text-[11px] font-sans font-medium"
                          >
                            Square Off
                          </button>
                        ) : (
                          <span className="text-slate-500">{pt.status}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 5: TELEGRAM ALERTS & MODEL SPECIFICATION */}
      {activeTab === 'alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* Telegram Bot Config */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              Telegram Alert Configuration
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Confirmed BUY/SELL setups par seedhe aapke Telegram par Entry, SL aur 2R/3R alert bhejne ke liye apna Bot Token aur Chat ID daalein.
            </p>

            <div className="space-y-3">
              <label className="block text-xs text-slate-700 dark:text-slate-300">
                <span className="font-medium block mb-1">Telegram Bot Token</span>
                <input
                  type="password"
                  value={tgBotToken}
                  onChange={(e) => setTgBotToken(e.target.value)}
                  placeholder="123456789:ABCdefGHIjklMNOpqrs..."
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
              </label>

              <label className="block text-xs text-slate-700 dark:text-slate-300">
                <span className="font-medium block mb-1">Telegram Chat ID</span>
                <input
                  type="text"
                  value={tgChatId}
                  onChange={(e) => setTgChatId(e.target.value)}
                  placeholder="e.g. 987654321 or -100123456789"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
              </label>

              <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tgAutoNotify}
                  onChange={(e) => setTgAutoNotify(e.target.checked)}
                />
                <span>Har Scan par Confirmed BUY/SELL Setups Automatically Telegram par Bhejein</span>
              </label>
            </div>

            {tgStatus && (
              <div
                className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
                  tgStatus.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/30'
                }`}
              >
                {tgStatus.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                <span>{tgStatus.msg}</span>
              </div>
            )}

            <button
              onClick={() =>
                sendTelegramAlert(
                  '<b>CSIF CRT–SMC–ICT Fusion Model</b>\nTest Alert Successful: Scanner, Watchlist aur Risk Engine online hai.'
                )
              }
              disabled={tgSending}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
            >
              <Send size={14} />
              <span>{tgSending ? 'Sending...' : 'Send Test Telegram Alert'}</span>
            </button>
          </section>

          {/* Fusion Rules Spec Sheet */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck size={18} className="text-emerald-600 dark:text-emerald-400" />
              <span>CSIF – CRT + SMC Fusion Strategy (3-Layer Architecture)</span>
            </h2>
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <div>
                <strong className="text-slate-900 dark:text-white">Layer 1 · CRT Engine:</strong>{' '}
                M1 Reference Range (High/Low) → M2 Liquidity Sweep (SSL/BSL) → Reclaim Close inside M1 (Double Sweep rejected immediately) → M3 Entry Window.
              </div>
              <div>
                <strong className="text-slate-900 dark:text-white">Layer 2 · 11 SMC + ICT Modules:</strong>{' '}
                CISD + CHoCH + BOS (Market Structure Shift) → Displacement Momentum → FVG / IFVG / Order Block (OB) / Breaker Block (BOB) → Supply/Demand Context &amp; Discount/Premium Location Filter → Zone Retest Confirmation.
              </div>
              <div>
                <strong className="text-slate-900 dark:text-white">Layer 3 · Risk &amp; 100-Point Scoring Gate:</strong>{' '}
                CRT+Reclaim (20) + CISD (15) + CHoCH/BOS (15) + Displacement (10) + Active Zone (15) + Retest (15) + Prem/Disc (5) + S&amp;D (5) = 100 Pts (A+: 80–100, A: 70–79, Watchlist: 60–69). Mandatory Rule: Score alone never fires BUY/SELL without Valid CRT + Reclaim + CISD + Active Zone + Retest.
              </div>
              <div>
                <strong className="text-slate-900 dark:text-white">Approved 5 MTF Pairs &amp; Targets:</strong>{' '}
                Monthly→Daily · Weekly→4H · Daily→30m · 4H→5m · 1H→5m. SL = M2 Sweep Extreme ± ATR(14) Buffer · Target 1 = 2R · Target 2 = 3R.
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
