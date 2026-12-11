import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Check,
  Clock,
  Layers,
  RefreshCw,
  Shield,
  SlidersHorizontal,
  TrendingDown,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  CategoryStrengthItem,
  computeHistoricalPerformance,
  DEFAULT_ALERT_CONFIG,
  extractNewDeduplicatedAlerts,
  GlobalAlertConfig,
  GlobalAlertEvent,
  GlobalAlertType,
  GlobalAssetCategory,
  GlobalFeedResponse,
  GlobalOpportunity,
  GlobalPaperTrade,
  OpportunityClassification,
  scanAndRankGlobalMarkets,
  TradeDirection,
  updatePaperTradesFromPrices,
} from '../services/globalMarketEngine';
import { globalLiveTickerService, GlobalLiveTick } from '../services/globalLiveTickerService';
import { computeSmartTrailingSl, getCorrelationGroup, isCryptoBetaSymbol } from '../services/csifFusionEngine';

interface GlobalMarketIntelligenceProps {
  darkMode?: boolean;
}

const PAPER_TRADES_STORAGE_KEY = 'apex_global_paper_trades_v1';
const AUTO_PAPER_KEYS_STORAGE_KEY = 'apex_global_auto_paper_keys_v1';
const ALERT_CONFIG_STORAGE_KEY = 'apex_global_alert_cfg_v1';
const ALERTS_LOG_STORAGE_KEY = 'apex_global_alerts_log_v1';
const SEEN_ALERT_KEYS_STORAGE_KEY = 'apex_global_seen_alert_keys_v1';

const CATEGORY_TABS: Array<'ALL' | GlobalAssetCategory> = [
  'ALL',
  'Cryptocurrency',
  'Forex',
  'Gold and Silver',
  'Global Indices',
];

const CLASSIFICATION_TABS: Array<'ALL' | OpportunityClassification> = [
  'ALL',
  'ENTRY_READY',
  'WAITING_FOR_RETEST',
  'DEVELOPING_SETUP',
  'INVALIDATED',
];

const ALERT_TYPE_LABELS: Array<{ key: GlobalAlertType; label: string }> = [
  { key: 'NEW_CRT_SETUP', label: 'New CRT Setup' },
  { key: 'LIQUIDITY_SWEEP', label: 'Liquidity Sweep' },
  { key: 'MSS_CONFIRMATION', label: 'MSS Confirmation' },
  { key: 'NEW_FVG', label: 'New FVG' },
  { key: 'FVG_RETEST', label: 'FVG Retest' },
  { key: 'LONG_ENTRY_READY', label: 'LONG Entry Ready' },
  { key: 'SHORT_ENTRY_READY', label: 'SHORT Entry Ready' },
  { key: 'SETUP_INVALIDATION', label: 'Setup Invalidation' },
];

function formatPrice(val: number, decimals: number): string {
  if (!Number.isFinite(val) || val <= 0) return '--';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 5),
    maximumFractionDigits: Math.min(decimals, 5),
  });
}

function formatDataAge(ageMs: number, sessionOpen: boolean, is24x7: boolean): string {
  if (!is24x7 && !sessionOpen) {
    const hrs = Math.floor(ageMs / 3600_000);
    return hrs >= 1 ? `Closed · ${hrs}h old` : 'Market Closed';
  }
  const sec = Math.floor(ageMs / 1000);
  if (sec < 60) return `${Math.max(1, sec)}s ago`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  return `${Math.floor(min / 60)}h old`;
}

function formatClassification(cls: OpportunityClassification): string {
  switch (cls) {
    case 'ENTRY_READY':
      return 'ENTRY READY';
    case 'WAITING_FOR_RETEST':
      return 'WAITING FOR RETEST';
    case 'DEVELOPING_SETUP':
      return 'DEVELOPING SETUP';
    case 'INVALIDATED':
      return 'INVALIDATED';
  }
}

export const GlobalMarketIntelligence: React.FC<GlobalMarketIntelligenceProps> = () => {
  const [feed, setFeed] = useState<GlobalFeedResponse | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [refreshing, setRefreshing] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [refreshSeconds, setRefreshSeconds] = useState<number>(15);
  const [lastUpdateLabel, setLastUpdateLabel] = useState<string>('--:--:--');

  const [selectedCategory, setSelectedCategory] = useState<'ALL' | GlobalAssetCategory>('ALL');
  const [scannerFilterClass, setScannerFilterClass] = useState<'ALL' | OpportunityClassification>('ALL');
  const [scannerFilterDir, setScannerFilterDir] = useState<'ALL' | TradeDirection>('ALL');
  const [expandedSymbol, setExpandedSymbol] = useState<string | null>(null);
  const [autoPaperEnabled, setAutoPaperEnabled] = useState<boolean>(() => {
    try {
      const s = localStorage.getItem('apex_global_auto_paper_enabled_v1');
      return s === null ? true : s !== 'false';
    } catch {
      return true;
    }
  });
  const [paperRiskUsd, setPaperRiskUsd] = useState<number>(250);
  const [showAlertSettings, setShowAlertSettings] = useState<boolean>(false);
  const [paperTab, setPaperTab] = useState<'ACTIVE' | 'HISTORY'>('ACTIVE');
  const [liveTicks, setLiveTicks] = useState<Record<string, GlobalLiveTick>>({});
  const lastTickPatchRef = useRef<number>(0);

  const [alertConfig, setAlertConfig] = useState<GlobalAlertConfig>(() => {
    try {
      const saved = localStorage.getItem(ALERT_CONFIG_STORAGE_KEY);
      if (saved) return { ...DEFAULT_ALERT_CONFIG, ...JSON.parse(saved) };
    } catch {}
    return DEFAULT_ALERT_CONFIG;
  });

  const [alerts, setAlerts] = useState<GlobalAlertEvent[]>(() => {
    try {
      const saved = localStorage.getItem(ALERTS_LOG_STORAGE_KEY);
      if (saved) return JSON.parse(saved);
    } catch {}
    return [];
  });

  const [paperTrades, setPaperTrades] = useState<GlobalPaperTrade[]>(() => {
    try {
      const saved = localStorage.getItem(PAPER_TRADES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((t) => t?.symbol !== 'NVDA');
        }
      }
    } catch {}
    return [];
  });

  const seenAlertKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = localStorage.getItem(SEEN_ALERT_KEYS_STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) seenAlertKeysRef.current = new Set(arr.slice(-400));
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(ALERT_CONFIG_STORAGE_KEY, JSON.stringify(alertConfig));
    } catch {}
  }, [alertConfig]);

  useEffect(() => {
    try {
      localStorage.setItem(ALERTS_LOG_STORAGE_KEY, JSON.stringify(alerts.slice(0, 80)));
    } catch {}
  }, [alerts]);

  const autoPaperKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    try {
      const raw = localStorage.getItem(AUTO_PAPER_KEYS_STORAGE_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) autoPaperKeysRef.current = new Set(arr.slice(-300));
      }
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(PAPER_TRADES_STORAGE_KEY, JSON.stringify(paperTrades.slice(0, 120)));
      window.dispatchEvent(new Event('csif-fusion-snapshot-updated'));
    } catch {}
  }, [paperTrades]);

  useEffect(() => {
    try {
      localStorage.setItem('apex_global_auto_paper_enabled_v1', String(autoPaperEnabled));
    } catch {}
  }, [autoPaperEnabled]);

  const alertConfigRef = useRef(alertConfig);
  alertConfigRef.current = alertConfig;
  const autoPaperRef = useRef(autoPaperEnabled);
  autoPaperRef.current = autoPaperEnabled;
  const paperRiskRef = useRef(paperRiskUsd);
  paperRiskRef.current = paperRiskUsd;

  const openPaperTradeFromOpportunity = useCallback((opp: GlobalOpportunity) => {
    if (opp.classification === 'INVALIDATED' || opp.price <= 0) return;
    if (opp.symbol === 'NVDA') return;
    if (opp.direction === 'LONG' && (opp.price <= opp.stopLoss || opp.price >= opp.target1)) return;
    if (opp.direction === 'SHORT' && (opp.price >= opp.stopLoss || opp.price <= opp.target1)) return;
    const todayKey = new Date().toLocaleDateString('en-CA');
    const corrGroup = getCorrelationGroup(opp.symbol);
    setPaperTrades((prev) => {
      const alreadyOpen = prev.some(
        (t) => t.status === 'OPEN' && (t.symbol === opp.symbol || getCorrelationGroup(t.symbol) === corrGroup)
      );
      if (alreadyOpen) return prev;
      const riskPerUnit = Math.max(Math.abs(opp.price - opp.stopLoss), opp.price * 0.001);
      const dir = opp.direction === 'LONG' ? 1 : -1;
      const units = Number((paperRiskRef.current / riskPerUnit).toFixed(opp.price < 10 ? 0 : 4));
      const newTrade: GlobalPaperTrade = {
        id: `GP-${Date.now()}-${opp.symbol}`,
        symbol: opp.symbol,
        category: opp.category,
        decimals: opp.decimals,
        direction: opp.direction,
        algorithmName: opp.algorithmName,
        classificationAtEntry: opp.classification,
        confluenceScore: opp.confluenceScore,
        entryPrice: opp.price,
        currentPrice: opp.price,
        stopLoss: opp.stopLoss,
        initialStopLoss: opp.stopLoss,
        peakPrice: opp.price,
        trailingStage: 'NONE',
        trailingSlActive: false,
        target1: Number((opp.price + dir * riskPerUnit * 1.5).toFixed(opp.decimals || 2)),
        target2: Number((opp.price + dir * riskPerUnit * 2.5).toFixed(opp.decimals || 2)),
        target3: Number((opp.price + dir * riskPerUnit * 4.0).toFixed(opp.decimals || 2)),
        units: Math.max(0.0001, units),
        riskUsd: paperRiskRef.current,
        unrealizedPnlUsd: 0,
        realizedPnlUsd: 0,
        status: 'OPEN',
        openedAtMs: Date.now(),
        openedAtLabel: new Date().toLocaleTimeString('en-US', { hour12: false }),
        tradeDateKey: todayKey,
      };
      return [newTrade, ...prev].slice(0, 120);
    });
  }, []);

  const closeManualPaperTrade = (tradeId: string) => {
    setPaperTrades((prev) =>
      prev.map((t) => {
        if (t.id !== tradeId || t.status !== 'OPEN') return t;
        const diff = t.direction === 'LONG' ? t.currentPrice - t.entryPrice : t.entryPrice - t.currentPrice;
        return {
          ...t,
          status: 'CLOSED_MANUAL',
          realizedPnlUsd: Number((diff * t.units).toFixed(2)),
          unrealizedPnlUsd: 0,
          closedAtMs: Date.now(),
        };
      })
    );
  };

  const scanResult = useMemo(() => {
    if (!feed) return null;
    return scanAndRankGlobalMarkets(feed);
  }, [feed]);

  const fetchIntelligenceFeed = useCallback(async (force = false) => {
    if (force) setRefreshing(true);
    try {
      const resp = await fetch(`/api/global/intelligence-feed${force ? '?force=1' : ''}`);
      if (!resp.ok) throw new Error(`Feed HTTP ${resp.status}`);
      const json = (await resp.json()) as GlobalFeedResponse;
      if (!json.ok || !Array.isArray(json.instruments)) {
        throw new Error('Incomplete intelligence payload');
      }
      setFeed(json);
      setErrorMsg(null);
      setLastUpdateLabel(
        new Date(json.fetchedAt).toLocaleTimeString('en-US', {
          hour12: false,
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        })
      );

      // Run synchronous CRT + SMC scan side-effects (Alerts + Paper Trade MTM + Auto-Paper ENTRY READY)
      const analyzed = scanAndRankGlobalMarkets(json);
      const newAlerts = extractNewDeduplicatedAlerts(
        analyzed.watchlist,
        alertConfigRef.current,
        seenAlertKeysRef.current
      );
      if (newAlerts.length > 0) {
        setAlerts((prev) => [...newAlerts, ...prev].slice(0, 80));
        try {
          localStorage.setItem(
            SEEN_ALERT_KEYS_STORAGE_KEY,
            JSON.stringify(Array.from(seenAlertKeysRef.current).slice(-400))
          );
        } catch {}
      }

      setPaperTrades((prev) => {
        const { nextTrades, updated } = updatePaperTradesFromPrices(prev, analyzed.watchlist);
        let working = updated ? nextTrades : prev;

        if (autoPaperRef.current) {
          const todayKey = new Date().toLocaleDateString('en-CA');
          const seenSyms = new Set<string>();
          const nowMs = Date.now();
          const readyCandidates = [...analyzed.top5Opportunities, ...analyzed.allDirectionSetups]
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

          let addedAny = false;
          for (const opp of readyCandidates) {
            if (seenSyms.has(opp.symbol)) continue;
            if (opp.direction === 'LONG' && (opp.price <= opp.stopLoss || opp.price >= opp.target1)) continue;
            if (opp.direction === 'SHORT' && (opp.price >= opp.stopLoss || opp.price <= opp.target1)) continue;
            if (
              working.some(
                (t) =>
                  t.symbol === opp.symbol &&
                  t.status === 'SL_HIT' &&
                  t.closedAtMs &&
                  nowMs - t.closedAtMs < 45 * 60_000
              )
            ) {
              continue;
            }
            seenSyms.add(opp.symbol);
            const sigKey = `${opp.symbol}|${opp.direction}|${opp.entryPrice.toFixed(opp.decimals)}|${todayKey}`;
            if (autoPaperKeysRef.current.has(sigKey)) continue;
            const corrGroup = getCorrelationGroup(opp.symbol);
            if (
              working.some(
                (t) => t.status === 'OPEN' && (t.symbol === opp.symbol || getCorrelationGroup(t.symbol) === corrGroup)
              )
            ) {
              continue;
            }
            if (
              isCryptoBetaSymbol(opp.symbol) &&
              working.filter((t) => t.status === 'OPEN' && isCryptoBetaSymbol(t.symbol)).length >= 2
            ) {
              continue;
            }
            if (working.filter((t) => t.status === 'OPEN').length >= 10) break;
            autoPaperKeysRef.current.add(sigKey);
            addedAny = true;
            const riskPerUnit = Math.max(Math.abs(opp.price - opp.stopLoss), opp.price * 0.001);
            const dir = opp.direction === 'LONG' ? 1 : -1;
            const units = Number((paperRiskRef.current / riskPerUnit).toFixed(opp.price < 10 ? 0 : 4));
            working = [
              {
                id: `GP-${Date.now()}-${opp.symbol}`,
                symbol: opp.symbol,
                category: opp.category,
                decimals: opp.decimals,
                direction: opp.direction,
                algorithmName: `${opp.algorithmName} · AUTO`,
                classificationAtEntry: opp.classification,
                confluenceScore: opp.confluenceScore,
                entryPrice: opp.price,
                currentPrice: opp.price,
                stopLoss: opp.stopLoss,
                initialStopLoss: opp.stopLoss,
                peakPrice: opp.price,
                trailingStage: 'NONE' as const,
                trailingSlActive: false,
                target1: Number((opp.price + dir * riskPerUnit * 1.5).toFixed(opp.decimals || 2)),
                target2: Number((opp.price + dir * riskPerUnit * 2.5).toFixed(opp.decimals || 2)),
                target3: Number((opp.price + dir * riskPerUnit * 4.0).toFixed(opp.decimals || 2)),
                units: Math.max(0.0001, units),
                riskUsd: paperRiskRef.current,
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
          if (addedAny) {
            try {
              localStorage.setItem(
                AUTO_PAPER_KEYS_STORAGE_KEY,
                JSON.stringify(Array.from(autoPaperKeysRef.current).slice(-300))
              );
            } catch {}
          }
        }
        return working;
      });
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to reach global intelligence feed');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchIntelligenceFeed(false);
    const id = setInterval(() => {
      fetchIntelligenceFeed(false);
    }, refreshSeconds * 1000);
    return () => clearInterval(id);
  }, [fetchIntelligenceFeed, refreshSeconds]);

  useEffect(() => {
    let pendingTimer: number | null = null;
    const unsub = globalLiveTickerService.subscribe((ticks) => {
      setLiveTicks(ticks);
      const latestTs = Math.max(0, ...Object.values(ticks).map((t) => t.timestamp));
      if (latestTs > 0) {
        setLastUpdateLabel(
          new Date(latestTs).toLocaleTimeString('en-US', {
            hour12: false,
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
      }

      const patchFeedAndPaper = () => {
        lastTickPatchRef.current = Date.now();
        setFeed((prev) => {
          if (!prev) return prev;
          let changed = false;
          const nextInstruments = prev.instruments.map((inst) => {
            const t = ticks[inst.symbol];
            if (!t || t.price <= 0) return inst;
            if (t.price !== inst.price || t.source !== inst.feedSource || t.timestamp > inst.fetchedAt) {
              changed = true;
              const prev15m = inst.candles['15m'];
              const next15m =
                prev15m && prev15m.length > 0
                  ? [
                      ...prev15m.slice(0, -1),
                      {
                        ...prev15m[prev15m.length - 1],
                        close: t.price,
                        high: Math.max(prev15m[prev15m.length - 1].high, t.price),
                        low: Math.min(prev15m[prev15m.length - 1].low, t.price),
                      },
                    ]
                  : prev15m;
              return {
                ...inst,
                price: t.price,
                change: t.change,
                changePercent: t.changePercent,
                feedSource: t.source,
                isFreshLive: t.isLive || inst.isFreshLive,
                fetchedAt: Math.max(inst.fetchedAt, t.timestamp),
                dataAgeMs: Math.max(0, Date.now() - t.timestamp),
                candles: {
                  ...inst.candles,
                  '15m': next15m,
                },
              };
            }
            return inst;
          });
          if (!changed) return prev;
          return {
            ...prev,
            liveStreamingCount: nextInstruments.filter((i) => i.isFreshLive).length,
            instruments: nextInstruments,
          };
        });

        setPaperTrades((prev) => {
          if (!prev.some((p) => p.status === 'OPEN')) return prev;
          let updated = false;
          const next = prev.map((trade) => {
            if (trade.status !== 'OPEN') return trade;
            const t = ticks[trade.symbol];
            if (!t || t.price <= 0) return trade;
            const livePrice = t.price;
            const side: 'BUY' | 'SELL' = trade.direction === 'LONG' ? 'BUY' : 'SELL';
            const dir = side === 'BUY' ? 1 : -1;
            const step = Math.pow(10, -(trade.decimals || 2));
            const trail = computeSmartTrailingSl({
              side,
              entry: trade.entryPrice,
              currentSl: trade.stopLoss,
              initialSl: trade.initialStopLoss,
              peakPrice: trade.peakPrice,
              live: livePrice,
              tickSize: step,
              wideTrailForHighRR: /NR4/i.test(trade.algorithmName || ''),
              ema921TrailRoom: /9[-/]?21|EMA921/i.test(trade.algorithmName || ''),
            });
            const unreal = Number((((livePrice - trade.entryPrice) * dir) * trade.units).toFixed(2));
            const changed =
              livePrice !== trade.currentPrice ||
              unreal !== trade.unrealizedPnlUsd ||
              trail.nextSl !== trade.stopLoss ||
              trail.peakPrice !== trade.peakPrice;
            if (!changed) return trade;
            updated = true;

            const hitSl = side === 'BUY' ? livePrice <= trail.nextSl : livePrice >= trail.nextSl;
            if (hitSl) {
              const realized = Number((((trail.nextSl - trade.entryPrice) * dir) * trade.units).toFixed(2));
              const status = realized > 0 && trail.trailingSlActive ? ('TRAIL_SL_HIT' as const) : ('SL_HIT' as const);
              return {
                ...trade,
                currentPrice: livePrice,
                initialStopLoss: trail.initialSl,
                peakPrice: trail.peakPrice,
                stopLoss: trail.nextSl,
                trailingStage: trail.trailingStage,
                trailingSlActive: trail.trailingSlActive,
                unrealizedPnlUsd: 0,
                realizedPnlUsd: realized,
                status,
                closedAtMs: Date.now(),
              };
            }
            const hitT3 = side === 'BUY' ? livePrice >= trade.target3 : livePrice <= trade.target3;
            if (hitT3) {
              const realized = Number((((trade.target3 - trade.entryPrice) * dir) * trade.units).toFixed(2));
              return {
                ...trade,
                currentPrice: livePrice,
                initialStopLoss: trail.initialSl,
                peakPrice: trail.peakPrice,
                stopLoss: trail.nextSl,
                trailingStage: trail.trailingStage,
                trailingSlActive: trail.trailingSlActive,
                unrealizedPnlUsd: 0,
                realizedPnlUsd: realized,
                status: 'TARGET_3_HIT' as const,
                closedAtMs: Date.now(),
              };
            }
            const hitT2 = side === 'BUY' ? livePrice >= trade.target2 : livePrice <= trade.target2;
            if (hitT2) {
              const realized = Number((((trade.target2 - trade.entryPrice) * dir) * trade.units).toFixed(2));
              return {
                ...trade,
                currentPrice: livePrice,
                initialStopLoss: trail.initialSl,
                peakPrice: trail.peakPrice,
                stopLoss: trail.nextSl,
                trailingStage: trail.trailingStage,
                trailingSlActive: trail.trailingSlActive,
                unrealizedPnlUsd: 0,
                realizedPnlUsd: realized,
                status: 'TARGET_2_HIT' as const,
                closedAtMs: Date.now(),
              };
            }
            return {
              ...trade,
              currentPrice: livePrice,
              initialStopLoss: trail.initialSl,
              peakPrice: trail.peakPrice,
              stopLoss: trail.nextSl,
              trailingStage: trail.trailingStage,
              trailingSlActive: trail.trailingSlActive,
              unrealizedPnlUsd: unreal,
            };
          });
          return updated ? next : prev;
        });
      };

      const elapsed = Date.now() - lastTickPatchRef.current;
      if (elapsed >= 350) {
        patchFeedAndPaper();
      } else if (pendingTimer === null) {
        pendingTimer = window.setTimeout(() => {
          pendingTimer = null;
          patchFeedAndPaper();
        }, 350 - elapsed);
      }
    });

    return () => {
      unsub();
      if (pendingTimer !== null) window.clearTimeout(pendingTimer);
    };
  }, []);

  const filteredWatchlist = useMemo(() => {
    if (!scanResult) return [];
    if (selectedCategory === 'ALL') return scanResult.watchlist;
    return scanResult.watchlist.filter((w) => w.category === selectedCategory);
  }, [scanResult, selectedCategory]);

  const filteredScannerRows = useMemo(() => {
    if (!scanResult) return [];
    return scanResult.allDirectionSetups.filter((row) => {
      if (scannerFilterClass !== 'ALL' && row.classification !== scannerFilterClass) return false;
      if (scannerFilterDir !== 'ALL' && row.direction !== scannerFilterDir) return false;
      return true;
    });
  }, [scanResult, scannerFilterClass, scannerFilterDir]);

  const historicalPerf = useMemo(() => computeHistoricalPerformance(paperTrades), [paperTrades]);
  const activePaperTrades = useMemo(() => paperTrades.filter((t) => t.status === 'OPEN'), [paperTrades]);
  const closedPaperTrades = useMemo(() => paperTrades.filter((t) => t.status !== 'OPEN'), [paperTrades]);

  const classificationCounts = useMemo(() => {
    const counts: Record<OpportunityClassification, number> = {
      ENTRY_READY: 0,
      WAITING_FOR_RETEST: 0,
      DEVELOPING_SETUP: 0,
      INVALIDATED: 0,
    };
    if (!scanResult) return counts;
    for (const item of scanResult.watchlist) {
      counts[item.classification]++;
    }
    return counts;
  }, [scanResult]);

  if (loading && !feed) {
    return (
      <div className="max-w-[1680px] mx-auto space-y-6 py-4">
        <div className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] p-6">
          <div className="h-6 w-72 bg-slate-200 dark:bg-white/10 rounded animate-pulse mb-3" />
          <div className="h-4 w-96 bg-slate-200 dark:bg-white/5 rounded animate-pulse" />
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((k) => (
            <div key={k} className="h-40 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-[1720px] mx-auto space-y-8 pb-20 text-slate-900 dark:text-slate-100">
      {/* ===================================================================== */}
      {/* TOP BAR: Global Market Status, Session, Connection, Active Instruments */}
      {/* ===================================================================== */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] p-5 md:p-6">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-2 text-xs font-mono text-slate-500 dark:text-slate-400">
              <span>APEX GLOBAL MARKET INTELLIGENCE</span>
              <span aria-hidden="true">·</span>
              <span>CRT + SMC INSTITUTIONAL TERMINAL</span>
              <span aria-hidden="true">·</span>
              <span className="text-cyan-600 dark:text-cyan-400 font-semibold">PAPER TRADING MODE ONLY</span>
            </div>
            <h1 className="text-2xl md:text-3xl font-bold tracking-tight text-slate-900 dark:text-white" style={{ textWrap: 'balance' }}>
              Multi-Asset Global Scanner & Opportunity Ranking
            </h1>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-white/[0.08]">
              {[15, 30, 60].map((sec) => (
                <button
                  key={sec}
                  onClick={() => setRefreshSeconds(sec)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    refreshSeconds === sec
                      ? 'bg-slate-900 text-white dark:bg-cyan-500 dark:text-slate-950'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {sec}s Auto
                </button>
              ))}
            </div>

            <button
              onClick={() => fetchIntelligenceFeed(true)}
              disabled={refreshing}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-cyan-500 text-white dark:text-slate-950 hover:opacity-90 text-xs font-semibold flex items-center gap-2 whitespace-nowrap shrink-0 transition-opacity"
            >
              <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} />
              <span>{refreshing ? 'Syncing Feed' : 'Refresh Markets'}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="mt-4 p-3 rounded-lg border border-rose-500/40 bg-rose-500/10 text-rose-400 text-xs flex items-center gap-2">
            <AlertTriangle size={14} />
            <span>Feed notice: {errorMsg}. Displaying last verified snapshot with stale markers where applicable.</span>
          </div>
        )}

        {/* Top 4 Institutional Telemetry Cells separated by hairline grid */}
        <div className="mt-5 pt-5 border-t border-slate-200 dark:border-white/[0.08] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Global Market Status</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {feed?.tradFiOpen ? 'Global Markets Active' : 'Crypto 24/7 Live · TradFi Closed'}
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              Ready {classificationCounts.ENTRY_READY} · Retest {classificationCounts.WAITING_FOR_RETEST} · Dev {classificationCounts.DEVELOPING_SETUP}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Market Session</div>
            <div className="text-sm font-semibold text-slate-900 dark:text-white">
              {feed?.activeGlobalSession || 'Resolving Session'}
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              Last Update: {lastUpdateLabel}
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Data Connection Status</div>
            <div className="flex items-center gap-2 text-sm font-semibold">
              {feed && feed.liveStreamingCount > 0 ? (
                <>
                  <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" aria-hidden="true" />
                  <span className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                    {feed.liveStreamingCount} Live Streaming
                  </span>
                </>
              ) : (
                <span className="text-amber-600 dark:text-amber-400">Cached / Off-Session</span>
              )}
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1">
              WS + 2s Live Ticks · Binance · Bybit · TV · Yahoo
            </div>
          </div>

          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400 mb-1">Active Instruments</div>
            <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-white">
              {feed?.availableInstruments ?? 0} / {feed?.totalInstruments ?? 11} Monitored
            </div>
            <div className="text-xs font-mono text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              Daily Paper P&L: <span className={historicalPerf.dailyNetPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}>
                {historicalPerf.dailyNetPnlUsd >= 0 ? '+' : ''}${historicalPerf.dailyNetPnlUsd.toFixed(2)}
              </span>
            </div>
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* LIVE MARKET WATCHLIST (All 11 Configured Instruments)                 */}
      {/* ===================================================================== */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Live Market Watchlist
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Simultaneous multi-provider monitoring across Crypto, Forex, Gold &amp; Silver, and Global Indices.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-white/[0.08]">
            {CATEGORY_TABS.map((cat) => (
              <button
                key={cat}
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  selectedCategory === cat
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {cat === 'ALL' ? 'All Markets (10)' : cat}
              </button>
            ))}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-500 dark:text-slate-400">
                <th className="py-3 px-4">Instrument</th>
                <th className="py-3 px-4 text-right">Price</th>
                <th className="py-3 px-4 text-right">Daily Change</th>
                <th className="py-3 px-4">Market Bias</th>
                <th className="py-3 px-4">CRT Status</th>
                <th className="py-3 px-4">SMC Status</th>
                <th className="py-3 px-4">FVG Status</th>
                <th className="py-3 px-4 text-right">Confluence</th>
                <th className="py-3 px-4 text-right">Data Freshness</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-xs">
              {filteredWatchlist.map((item) => {
                const tick = liveTicks[item.symbol];
                const displayPrice = tick?.price && tick.price > 0 ? tick.price : item.price;
                const displayChgPct = tick ? tick.changePercent : item.changePercent;
                const isUp = displayChgPct >= 0;
                const tickDir = tick?.direction ?? 'FLAT';
                return (
                  <tr
                    key={item.symbol}
                    onClick={() => setExpandedSymbol(expandedSymbol === item.symbol ? null : item.symbol)}
                    className="hover:bg-slate-50 dark:hover:bg-white/[0.025] cursor-pointer transition-colors"
                  >
                    <td className="py-3 px-4">
                      <div className="font-mono font-bold text-sm text-slate-900 dark:text-white">{item.symbol}</div>
                      <div className="text-[11px] text-slate-500 dark:text-slate-400">{item.category}</div>
                    </td>
                    <td
                      className={`py-3 px-4 text-right font-mono font-semibold tabular-nums text-sm transition-colors ${
                        tickDir === 'UP'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : tickDir === 'DOWN'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-900 dark:text-white'
                      }`}
                    >
                      {tickDir === 'UP' ? '▲ ' : tickDir === 'DOWN' ? '▼ ' : ''}
                      {formatPrice(displayPrice, item.decimals)}
                    </td>
                    <td className={`py-3 px-4 text-right font-mono font-semibold tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {isUp ? '+' : ''}{displayChgPct.toFixed(2)}%
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold">
                      <span className={
                        item.marketBias === 'BULLISH'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : item.marketBias === 'BEARISH'
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }>
                        {item.marketBias} ({item.direction})
                      </span>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                      <span className={item.crtConfirmed ? 'text-cyan-600 dark:text-cyan-400 font-semibold' : ''}>
                        {item.crtStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">
                      <div>{item.smcStatus}</div>
                      <div className="text-[11px] text-amber-600 dark:text-amber-400">{item.idmStatus}</div>
                    </td>
                    <td className="py-3 px-4 text-slate-700 dark:text-slate-300">{item.fvgStatus}</td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums">
                      <span className={
                        item.confluenceScore >= 75
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : item.confluenceScore >= 55
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-slate-500 dark:text-slate-400'
                      }>
                        {item.confluenceScore}/100
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums">
                      <div className={item.isFreshLive ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-amber-600 dark:text-amber-400'}>
                        {item.isFreshLive ? 'LIVE · ' : 'STALE/CLOSED · '}
                        {formatDataAge(item.dataAgeMs, item.sessionOpen, item.category === 'Cryptocurrency' || item.symbol.endsWith('.P'))}
                      </div>
                      <div className="text-[10px] text-slate-500">{item.feedSource}</div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* MIDDLE ROW 1: TOP 5 TRADING OPPORTUNITIES (Confirmation-First Ranked) */}
      {/* ===================================================================== */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white">
              Top 5 Trading Opportunities
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ranked by 8 institutional factors: CRT, Liquidity Sweep, MSS, FVG Quality, Order Block, MTF Alignment, R:R & Data Quality. Confirmed setups always outrank unconfirmed setups.
            </p>
          </div>
          <div className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums shrink-0">
            Confirmed Priority Active
          </div>
        </div>

        <div className="divide-y divide-slate-200 dark:divide-white/[0.06]">
          {(scanResult?.top5Opportunities ?? []).map((opp) => {
            const isLong = opp.direction === 'LONG';
            const isExpanded = expandedSymbol === `TOP5-${opp.symbol}`;
            const alreadyOpen = activePaperTrades.some((t) => t.symbol === opp.symbol);

            return (
              <div key={opp.id} className="p-5 hover:bg-slate-50 dark:hover:bg-white/[0.02] transition-colors">
                <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-5">
                  <div className="flex items-start gap-4 min-w-0">
                    <div className="w-9 h-9 rounded-lg border border-slate-200 dark:border-white/10 flex items-center justify-center font-mono font-bold text-sm tabular-nums text-slate-900 dark:text-white shrink-0">
                      #{opp.rank}
                    </div>
                    <div className="space-y-1 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-bold text-base text-slate-900 dark:text-white">{opp.symbol}</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="text-xs text-slate-500 dark:text-slate-400">{opp.category}</span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className={`font-mono font-bold text-xs flex items-center gap-1 ${isLong ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {isLong ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}
                          {opp.direction}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className={`font-mono text-xs font-semibold ${
                          opp.classification === 'ENTRY_READY'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : opp.classification === 'WAITING_FOR_RETEST'
                            ? 'text-cyan-600 dark:text-cyan-400'
                            : opp.classification === 'INVALIDATED'
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-amber-600 dark:text-amber-400'
                        }`}>
                          {formatClassification(opp.classification)}
                        </span>
                        <span aria-hidden="true" className="text-slate-400">·</span>
                        <span className="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {opp.isConfirmed ? 'Confirmed Setup' : 'Unconfirmed'}
                        </span>
                      </div>
                      <div className="text-xs text-slate-600 dark:text-slate-300">
                        {opp.algorithmName} <span className="text-slate-400">·</span> Signal @ <span className="font-mono tabular-nums">{opp.signalTimestamp}</span>
                      </div>
                    </div>
                  </div>

                  {/* Trade Pricing Levels & R:R */}
                  <div className="grid grid-cols-3 sm:grid-cols-6 gap-4 font-mono text-xs tabular-nums">
                    <div>
                      <div className="text-[11px] text-slate-500">Entry</div>
                      <div className="font-bold text-slate-900 dark:text-white">{formatPrice(opp.entryPrice, opp.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Stop Loss</div>
                      <div className="font-bold text-rose-500">{formatPrice(opp.stopLoss, opp.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Target 1</div>
                      <div className="font-semibold text-emerald-500">{formatPrice(opp.target1, opp.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Target 2</div>
                      <div className="font-semibold text-emerald-500">{formatPrice(opp.target2, opp.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">Target 3</div>
                      <div className="font-semibold text-emerald-500">{formatPrice(opp.target3, opp.decimals)}</div>
                    </div>
                    <div>
                      <div className="text-[11px] text-slate-500">R:R / Score</div>
                      <div className="font-bold text-cyan-600 dark:text-cyan-400">1:{opp.riskRewardRatio} · {opp.confluenceScore}</div>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => setExpandedSymbol(isExpanded ? null : `TOP5-${opp.symbol}`)}
                      className="px-3 py-2 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
                    >
                      {isExpanded ? 'Hide Factors' : 'Score Audit'}
                    </button>
                    <button
                      onClick={() => openPaperTradeFromOpportunity(opp)}
                      disabled={alreadyOpen || opp.classification === 'INVALIDATED'}
                      className={`px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-opacity ${
                        alreadyOpen
                          ? 'border border-emerald-500/40 text-emerald-500 cursor-default'
                          : opp.classification === 'INVALIDATED'
                          ? 'border border-slate-300 dark:border-white/10 text-slate-400 cursor-not-allowed'
                          : 'bg-slate-900 dark:bg-cyan-500 text-white dark:text-slate-950 hover:opacity-90'
                      }`}
                    >
                      {alreadyOpen ? 'In Paper Position' : 'Paper Execute'}
                    </button>
                  </div>
                </div>

                {isExpanded && (
                  <div className="mt-4 pt-4 border-t border-slate-200 dark:border-white/[0.06] grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-3 text-xs font-mono tabular-nums">
                    <div><span className="text-slate-500 block">CRT Conf.</span><span className="font-bold">{opp.rankingBreakdown.crtConfirmation}/100</span></div>
                    <div><span className="text-slate-500 block">Liq. Sweep</span><span className="font-bold">{opp.rankingBreakdown.liquiditySweep}/100</span></div>
                    <div><span className="text-slate-500 block">MSS Conf.</span><span className="font-bold">{opp.rankingBreakdown.mssConfirmation}/100</span></div>
                    <div><span className="text-slate-500 block">FVG Quality</span><span className="font-bold">{opp.rankingBreakdown.fvgQuality}/100</span></div>
                    <div><span className="text-slate-500 block">OB Confl.</span><span className="font-bold">{opp.rankingBreakdown.orderBlockConfluence}/100</span></div>
                    <div><span className="text-slate-500 block">MTF Align</span><span className="font-bold">{opp.rankingBreakdown.mtfAlignment}/100</span></div>
                    <div><span className="text-slate-500 block">R:R Score</span><span className="font-bold">{opp.rankingBreakdown.riskRewardScore}/100</span></div>
                    <div><span className="text-slate-500 block">Data Qual.</span><span className="font-bold">{opp.rankingBreakdown.dataQuality}/100</span></div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </section>

      {/* ===================================================================== */}
      {/* MIDDLE ROW 2: BULLISH SETUPS / BEARISH SETUPS / MARKET STRENGTH        */}
      {/* ===================================================================== */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
        {/* Bullish Setups */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] flex flex-col">
          <div className="p-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-2 text-emerald-600 dark:text-emerald-400">
              <TrendingUp size={16} />
              <span>Bullish Setups (LONG)</span>
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {scanResult?.bullishSetups.length ?? 0} Active
            </span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-white/[0.06] flex-1">
            {(scanResult?.bullishSetups ?? []).slice(0, 6).map((s) => (
              <div key={s.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>{s.symbol}</span>
                    <span className="text-[11px] font-normal text-slate-500">{formatClassification(s.classification)}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{s.algorithmName} · {s.premiumDiscountStatus.replace('_', ' ')}</div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="font-bold text-emerald-500">Score {s.confluenceScore}</div>
                  <div className="text-[11px] text-slate-500">E {formatPrice(s.entryPrice, s.decimals)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Bearish Setups */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] flex flex-col">
          <div className="p-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-2 text-rose-600 dark:text-rose-400">
              <TrendingDown size={16} />
              <span>Bearish Setups (SHORT)</span>
            </h3>
            <span className="text-xs font-mono tabular-nums text-slate-500">
              {scanResult?.bearishSetups.length ?? 0} Active
            </span>
          </div>
          <div className="divide-y divide-slate-200 dark:divide-white/[0.06] flex-1">
            {(scanResult?.bearishSetups ?? []).slice(0, 6).map((s) => (
              <div key={s.id} className="px-4 py-3 flex items-center justify-between gap-3 text-xs">
                <div className="min-w-0">
                  <div className="font-mono font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <span>{s.symbol}</span>
                    <span className="text-[11px] font-normal text-slate-500">{formatClassification(s.classification)}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 truncate">{s.algorithmName} · {s.premiumDiscountStatus.replace('_', ' ')}</div>
                </div>
                <div className="text-right font-mono tabular-nums shrink-0">
                  <div className="font-bold text-rose-500">Score {s.confluenceScore}</div>
                  <div className="text-[11px] text-slate-500">E {formatPrice(s.entryPrice, s.decimals)}</div>
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Market Strength Analysis (5 Required Sector Indicators) */}
        <div className="lg:col-span-4 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] flex flex-col">
          <div className="p-4 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between">
            <h3 className="text-sm font-bold flex items-center gap-2 text-slate-900 dark:text-white">
              <Activity size={16} className="text-cyan-500" />
              <span>Market Strength Analysis</span>
            </h3>
            <span className="text-xs font-mono text-slate-500">Structure Bias</span>
          </div>
          <div className="p-4 space-y-4 flex-1">
            {(scanResult?.marketStrength ?? []).map((ms: CategoryStrengthItem) => {
              const barPct = Math.round(((ms.score + 100) / 200) * 100);
              const biasColor =
                ms.bias === 'BULLISH'
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : ms.bias === 'BEARISH'
                  ? 'text-rose-600 dark:text-rose-400'
                  : 'text-amber-600 dark:text-amber-400';
              const barColor =
                ms.bias === 'BULLISH' ? 'bg-emerald-500' : ms.bias === 'BEARISH' ? 'bg-rose-500' : 'bg-amber-500';

              return (
                <div key={ms.category} className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-semibold text-slate-900 dark:text-white">{ms.displayLabel}</span>
                    <span className={`font-mono font-bold tabular-nums ${biasColor}`}>
                      {ms.bias} ({ms.score > 0 ? '+' : ''}{ms.score})
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-slate-200 dark:bg-white/10 overflow-hidden">
                    <div className={`h-full ${barColor}`} style={{ width: `${barPct}%` }} />
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 tabular-nums">{ms.summary}</div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* ===================================================================== */}
      {/* BOTTOM ROW 1: UNIVERSAL CRT + SMC SCANNER MATRIX                      */}
      {/* ===================================================================== */}
      <section className="rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] overflow-hidden">
        <div className="p-5 border-b border-slate-200 dark:border-white/[0.08] flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-lg font-bold tracking-tight text-slate-900 dark:text-white flex items-center gap-2">
              <Layers size={18} className="text-cyan-500" />
              <span>Universal CRT + SMC Scanner</span>
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Continuous structural audit across Liquidity Sweep, BOS, CHoCH, MSS, FVG, Order Blocks, Supply & Demand, Premium/Discount, and Multi-Timeframe Alignment.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-white/[0.08]">
              {CLASSIFICATION_TABS.map((cls) => (
                <button
                  key={cls}
                  onClick={() => setScannerFilterClass(cls)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    scannerFilterClass === cls
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {cls === 'ALL' ? 'All Status' : formatClassification(cls)}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900/90 border border-slate-200 dark:border-white/[0.08]">
              {(['ALL', 'LONG', 'SHORT'] as const).map((dir) => (
                <button
                  key={dir}
                  onClick={() => setScannerFilterDir(dir)}
                  className={`px-2.5 py-1.5 rounded-md text-xs font-mono font-semibold whitespace-nowrap shrink-0 transition-colors ${
                    scannerFilterDir === dir
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {dir}
                </button>
              ))}
            </div>
          </div>
        </div>

        {filteredScannerRows.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
            No scanner setups currently match this classification filter. Switch to All Status or refresh markets.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-4">Symbol / Side</th>
                  <th className="py-3 px-4">Classification</th>
                  <th className="py-3 px-4">CRT & Sweep</th>
                  <th className="py-3 px-4">BOS / CHoCH / MSS</th>
                  <th className="py-3 px-4">FVG & Order Block</th>
                  <th className="py-3 px-4">Supply/Demand & P/D</th>
                  <th className="py-3 px-4">MTF (1D/1H/15M)</th>
                  <th className="py-3 px-4 text-right">Score</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-xs">
                {filteredScannerRows.slice(0, 14).map((row) => (
                  <tr key={row.id} className="hover:bg-slate-50 dark:hover:bg-white/[0.02] transition-colors">
                    <td className="py-3 px-4 font-mono">
                      <span className="font-bold text-slate-900 dark:text-white">{row.symbol}</span>
                      <span className={`ml-2 font-bold ${row.direction === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}`}>
                        {row.direction}
                      </span>
                    </td>
                    <td className="py-3 px-4 font-mono font-semibold">
                      <span className={
                        row.classification === 'ENTRY_READY'
                          ? 'text-emerald-500'
                          : row.classification === 'WAITING_FOR_RETEST'
                          ? 'text-cyan-400'
                          : row.classification === 'INVALIDATED'
                          ? 'text-rose-500'
                          : 'text-amber-500'
                      }>
                        {formatClassification(row.classification)}
                      </span>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-900 dark:text-slate-200">{row.crtStatus}</div>
                      <div className="text-[11px] text-slate-500">{row.liquiditySweepStatus}</div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-700 dark:text-slate-300">
                      <div>{row.smcStatus}</div>
                      <div className="text-[11px] text-amber-600 dark:text-amber-400">{row.idmStatus}</div>
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-900 dark:text-slate-200">{row.fvgStatus}</div>
                      <div className="text-[11px] text-slate-500">{row.orderBlockStatus}</div>
                      {row.advanceObZone && (
                        <div className="text-[10px] font-mono tabular-nums text-cyan-600 dark:text-cyan-400">
                          AdvOB {formatPrice(row.advanceObZone.bottom, row.decimals)}–{formatPrice(row.advanceObZone.top, row.decimals)}
                        </div>
                      )}
                    </td>
                    <td className="py-3 px-4">
                      <div className="text-slate-900 dark:text-slate-200">{row.supplyDemandZone}</div>
                      <div className="text-[11px] font-mono tabular-nums text-slate-500">
                        {row.premiumDiscountStatus.replace('_', ' ')} · {row.premiumDiscountPct}%
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono tabular-nums text-[11px] text-slate-700 dark:text-slate-300">
                      {row.mtfBias.d1[0]} / {row.mtfBias.h1[0]} / {row.mtfBias.m15[0]} ({row.mtfBias.alignedCount}/3)
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold tabular-nums text-slate-900 dark:text-white">
                      {row.confluenceScore}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* ===================================================================== */}
      {/* BOTTOM ROW 2: PAPER TRADES, DAILY P&L, PERFORMANCE & ALERT SYSTEM     */}
      {/* ===================================================================== */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-stretch">
        {/* Active Paper Trades, Daily P&L & Historical Performance */}
        <div className="xl:col-span-7 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] flex flex-col">
          <div className="p-5 border-b border-slate-200 dark:border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Shield size={16} className="text-cyan-500" />
                <span>Paper Trading Desk & Historical Performance</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                Paper execution only · Live MTM tracked on verified live ticks.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                onClick={() => setAutoPaperEnabled((v) => !v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
                  autoPaperEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-500'
                    : 'border-slate-300 dark:border-white/10 text-slate-500'
                }`}
              >
                {autoPaperEnabled && <Check size={13} />}
                <span>Auto Paper Entry Ready: {autoPaperEnabled ? 'ON' : 'OFF'}</span>
              </button>
              <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-white/[0.08]">
                <button
                  onClick={() => setPaperTab('ACTIVE')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold whitespace-nowrap shrink-0 ${
                    paperTab === 'ACTIVE' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white' : 'text-slate-500'
                  }`}
                >
                  Active ({activePaperTrades.length})
                </button>
                <button
                  onClick={() => setPaperTab('HISTORY')}
                  className={`px-2.5 py-1 rounded text-xs font-semibold whitespace-nowrap shrink-0 ${
                    paperTab === 'HISTORY' ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white' : 'text-slate-500'
                  }`}
                >
                  History ({closedPaperTrades.length})
                </button>
              </div>
            </div>
          </div>

          {/* Daily P&L & Historical Performance Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 p-4 border-b border-slate-200 dark:border-white/[0.08] font-mono tabular-nums text-xs">
            <div>
              <div className="text-[11px] text-slate-500">Daily Net P&L</div>
              <div className={`text-base font-bold ${historicalPerf.dailyNetPnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {historicalPerf.dailyNetPnlUsd >= 0 ? '+' : ''}${historicalPerf.dailyNetPnlUsd.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Cumulative P&L</div>
              <div className={`text-base font-bold ${historicalPerf.cumulativePnlUsd >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                {historicalPerf.cumulativePnlUsd >= 0 ? '+' : ''}${historicalPerf.cumulativePnlUsd.toFixed(2)}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Historical Win Rate</div>
              <div className="text-base font-bold text-slate-900 dark:text-white">
                {historicalPerf.winRatePct}% ({historicalPerf.wins}W / {historicalPerf.losses}L)
              </div>
            </div>
            <div>
              <div className="text-[11px] text-slate-500">Profit Factor / Risk</div>
              <div className="text-base font-bold text-cyan-500 flex items-center gap-2">
                <span>{historicalPerf.profitFactor}</span>
                <select
                  aria-label="Paper trade risk per setup"
                  value={paperRiskUsd}
                  onChange={(e) => setPaperRiskUsd(Number(e.target.value))}
                  className="bg-slate-100 dark:bg-slate-900 border border-slate-300 dark:border-white/10 rounded px-1.5 py-0.5 text-[11px] text-slate-700 dark:text-slate-300"
                >
                  <option value={100}>$100 Risk</option>
                  <option value={250}>$250 Risk</option>
                  <option value={500}>$500 Risk</option>
                </select>
              </div>
            </div>
          </div>

          <div className="flex-1 overflow-x-auto">
            {(paperTab === 'ACTIVE' ? activePaperTrades : closedPaperTrades).length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                {paperTab === 'ACTIVE'
                  ? 'No open paper positions right now. Click Paper Execute on any Top 5 setup or enable Auto Paper Entry Ready.'
                  : 'No closed historical paper trades logged yet.'}
              </div>
            ) : (
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-white/[0.08] text-xs font-medium text-slate-500">
                    <th className="py-2.5 px-4">Instrument</th>
                    <th className="py-2.5 px-4 text-right">Entry / LTP</th>
                    <th className="py-2.5 px-4 text-right">SL / T1 / T2</th>
                    <th className="py-2.5 px-4 text-right">P&L ($)</th>
                    <th className="py-2.5 px-4 text-right">Action / Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-white/[0.06] text-xs font-mono tabular-nums">
                  {(paperTab === 'ACTIVE' ? activePaperTrades : closedPaperTrades).map((t) => {
                    const pnl = t.status === 'OPEN' ? t.unrealizedPnlUsd : t.realizedPnlUsd;
                    return (
                      <tr key={t.id}>
                        <td className="py-2.5 px-4">
                          <div className="font-bold text-slate-900 dark:text-white">
                            {t.symbol} <span className={t.direction === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}>{t.direction}</span>
                          </div>
                          <div className="text-[11px] font-sans text-slate-500">{t.algorithmName} · {t.openedAtLabel}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          <div>{formatPrice(t.entryPrice, t.decimals)}</div>
                          <div className="text-[11px] text-slate-500">{formatPrice(t.currentPrice, t.decimals)}</div>
                        </td>
                        <td className="py-2.5 px-4 text-right text-[11px]">
                          <div>
                            <span className={t.trailingSlActive ? 'text-emerald-500 font-semibold' : 'text-rose-500'}>
                              {formatPrice(t.stopLoss, t.decimals)}
                            </span>
                            {' / '}
                            <span className="text-emerald-500">{formatPrice(t.target1, t.decimals)}</span>
                            {' / '}
                            <span className="text-emerald-500">{formatPrice(t.target2, t.decimals)}</span>
                          </div>
                          {t.trailingSlActive && (
                            <div className="text-[10px] font-sans font-semibold text-emerald-500">
                              TRAIL · {t.trailingStage}
                            </div>
                          )}
                        </td>
                        <td className={`py-2.5 px-4 text-right font-bold ${pnl >= 0 ? 'text-emerald-500' : 'text-rose-500'}`}>
                          {pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}
                        </td>
                        <td className="py-2.5 px-4 text-right">
                          {t.status === 'OPEN' ? (
                            <button
                              onClick={() => closeManualPaperTrade(t.id)}
                              className="px-2.5 py-1 rounded border border-rose-500/40 text-rose-500 hover:bg-rose-500/10 text-[11px] font-sans font-semibold whitespace-nowrap shrink-0"
                            >
                              Close Paper
                            </button>
                          ) : (
                            <span className={`text-[11px] font-semibold ${t.status === 'TRAIL_SL_HIT' || t.status.startsWith('TARGET') ? 'text-emerald-500' : 'text-slate-500'}`}>
                              {t.status.replace(/_/g, ' ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>

        {/* Configurable Alert System (8 Alert Events + Duplicate Prevention) */}
        <div className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-white/[0.08] bg-white dark:bg-[#080d1a] flex flex-col">
          <div className="p-5 border-b border-slate-200 dark:border-white/[0.08] flex items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Bell size={16} className="text-amber-500" />
                <span>Deduplicated Alert System</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                {alerts.length} alerts logged · Duplicate keys suppressed per bar anchor.
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                onClick={() => setShowAlertSettings((v) => !v)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-xs font-medium flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-white/5 whitespace-nowrap shrink-0"
              >
                <SlidersHorizontal size={13} />
                <span>Rules</span>
              </button>
              {alerts.length > 0 && (
                <button
                  onClick={() => setAlerts([])}
                  className="p-1.5 rounded-lg border border-slate-200 dark:border-white/10 text-slate-500 hover:text-rose-500"
                  title="Clear alert history"
                >
                  <X size={14} />
                </button>
              )}
            </div>
          </div>

          {showAlertSettings && (
            <div className="p-4 border-b border-slate-200 dark:border-white/[0.08] grid grid-cols-2 gap-2.5 text-xs">
              {ALERT_TYPE_LABELS.map(({ key, label }) => (
                <label key={key} className="flex items-center gap-2 cursor-pointer select-none text-slate-700 dark:text-slate-300">
                  <input
                    type="checkbox"
                    checked={alertConfig[key]}
                    onChange={(e) => setAlertConfig((prev) => ({ ...prev, [key]: e.target.checked }))}
                    className="rounded border-slate-400 accent-cyan-500"
                  />
                  <span>{label}</span>
                </label>
              ))}
            </div>
          )}

          <div className="divide-y divide-slate-200 dark:divide-white/[0.06] max-h-[360px] overflow-y-auto flex-1">
            {alerts.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate-500 dark:text-slate-400">
                Monitoring all 11 instruments. New CRT, Sweep, MSS, FVG, and Entry Ready alerts appear here without duplicates.
              </div>
            ) : (
              alerts.map((al) => (
                <div key={al.id} className="px-4 py-3 flex items-start justify-between gap-3 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-2">
                      <span className={al.type === 'SETUP_INVALIDATION' ? 'text-rose-500' : al.direction === 'LONG' ? 'text-emerald-500' : 'text-rose-500'}>
                        {al.title}
                      </span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{al.message}</div>
                  </div>
                  <div className="text-right font-mono tabular-nums text-[11px] text-slate-500 shrink-0 flex items-center gap-1">
                    <Clock size={11} />
                    <span>{al.timestampLabel}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </section>
    </div>
  );
};
