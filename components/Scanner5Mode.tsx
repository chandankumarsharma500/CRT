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
  Share2,
  Activity,
  Flame,
  ExternalLink,
  Copy,
  Globe,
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
  OptionChainSummaryRaw,
  CORE_OPTION_CHAIN_INDICES,
  ALL_41_INDIA_INDICES,
  GLOBAL_11_UNIVERSE,
  GLOBAL_11_SYMBOL_SET,
  isGlobalSymbol,
  formatAssetPrice,
  getUniverseItems,
  fetchFusionCandlesBatch,
  fetchOptionChainSummaries,
  evaluateOptionChainConfluence,
  resolveOptionChainCanonical,
  analyzeSingleSymbolPair,
  evaluateFusionTradeTick,
  getAnchorRisk,
  getCorrelationGroup,
  getUsdDirectionalBias,
  hasRecentSlCooldown,
  isAutoTradeQualitySetup,
  isCryptoBetaSymbol,
  isSetupFreshForExecution,
  runFusionBacktest,
  roundToTick,
} from '../services/csifFusionEngine';
import { marketHoursService, MarketHoursStatus, isBeforeNseEntryCutoffIst } from '../services/marketHoursService';
import { ScannerBar } from '../services/scanner5Service';
import { globalLiveTickerService, GlobalLiveTick } from '../services/globalLiveTickerService';
import {
  drawSetupChartToCanvas,
  renderSetupChartDataUrl,
  renderSetupChartBlob,
  getPairConfigForSetup,
} from '../services/setupChartRenderer';
import {
  analyzeExchangeOrderFlow,
  analyzeCandleOrderFlow,
  OrderFlowAnalysis,
  OptionBookPayload,
  RefillTrackerMap,
} from '../services/orderFlowEngine';
import { drawLimitVsMarketCanvas } from '../services/orderFlowRenderer';
import {
  getTradingViewChartUrl,
  toTradingViewSymbol,
  buildTradingViewWatchlistText,
  buildPineSetupOverlay,
} from '../services/tradingViewHelper';
import { dhanService } from '../services/dhanService';
import { buildHindiAlertSpeech, fireMobileTradeNotification } from '../services/mobileAlertService';

type FusionTab = 'paper' | 'orderflow' | 'alerts';

const WATCHLIST_STORAGE_KEY = 'csif_fusion_watchlist_v1';
const PAPER_TRADES_STORAGE_KEY = 'csif_fusion_paper_v1';
const AUTO_PAPER_CFG_STORAGE_KEY = 'csif_fusion_auto_paper_cfg_v1';
const AUTO_PAPER_KEYS_STORAGE_KEY = 'csif_fusion_auto_paper_keys_v1';
const TELEGRAM_CFG_STORAGE_KEY = 'csif_fusion_telegram_v1';
const WHATSAPP_CFG_STORAGE_KEY = 'csif_fusion_whatsapp_v1';
const SCAN_CFG_STORAGE_KEY = 'csif_fusion_config_v4';

const DEFAULT_CONFIG: FusionScanConfig = {
  universe: 'ALL_INDEX',
  pairIds: ['MONTHLY_DAILY', 'WEEKLY_4H', 'DAILY_30M', '4H_5M'],
  directionFilter: 'BOTH',
  entryModel: 'AUTO',
  pivotLeft: 3,
  pivotRight: 3,
  entryValidCandles: 3,
  dailyHistoryRange: '1y',
  showOnlyActiveOrConfirmed: false,
  highAccuracyFilter: false,
  moneyFlowFilter: false,
  nseOptionChainFilter: true,
  autoScanIntervalSec: 60,
};

const INDIA_FNO_OPTION_META: Record<
  string,
  { canonical: string; step: number; defaultLotSize: number }
> = {
  '^NSEI': { canonical: 'NIFTY', step: 50, defaultLotSize: 65 },
  '^NSEBANK': { canonical: 'BANKNIFTY', step: 100, defaultLotSize: 30 },
  'NIFTY_FIN_SERVICE.NS': { canonical: 'FINNIFTY', step: 50, defaultLotSize: 60 },
  '^NSEMDCP50': { canonical: 'MIDCPNIFTY', step: 25, defaultLotSize: 120 },
  '^BSESN': { canonical: 'SENSEX', step: 100, defaultLotSize: 20 },
};

interface ResolvedBrowserOptionContract {
  ok: boolean;
  reason?: string;
  optionSymbol?: string;
  optionType?: 'CE' | 'PE';
  strike?: number;
  expiry?: string;
  lotSize?: number;
  lots?: number;
  quantity?: number;
  optEntry?: number;
  optStop?: number;
  optTarget1?: number;
  optTarget2?: number;
  delta?: number;
  spotAtEntry?: number;
}

async function resolveBrowserOptionContract(
  setup: FusionScannerResult,
  liveSpot: number,
  spotStop: number,
  riskBudgetRs: number
): Promise<ResolvedBrowserOptionContract> {
  const meta = INDIA_FNO_OPTION_META[setup.symbol];
  if (!meta) {
    return {
      ok: false,
      reason: `${setup.shortCode} ka F&O Option contract nahi hai. Indian market me sirf NIFTY, BANKNIFTY, FINNIFTY, MIDCPNIFTY aur SENSEX Options me trade hoga.`,
    };
  }
  const directionSide: 'BUY' | 'SELL' = setup.direction === 'BEARISH' ? 'SELL' : 'BUY';
  const optionType: 'CE' | 'PE' = directionSide === 'BUY' ? 'CE' : 'PE';
  let oc: any = null;
  try {
    const resp = await fetch(`/api/option-chain?symbol=${encodeURIComponent(meta.canonical)}`);
    if (resp.ok) oc = await resp.json();
  } catch {}

  const spot = oc?.spotPrice && oc.spotPrice > 0 ? Number(oc.spotPrice) : liveSpot;
  if (!spot || spot <= 0) {
    return { ok: false, reason: 'Underlying spot price unavailable for option strike selection.' };
  }

  if (oc && oc.source !== 'UNAVAILABLE') {
    if (optionType === 'CE') {
      if (oc.pcr !== null && oc.pcr <= 0.72 && (oc.totalCallOiChange ?? 0) > (oc.totalPutOiChange ?? 0) * 1.25) {
        return { ok: false, reason: `OI Bearish Trap Guard: PCR ${oc.pcr} & heavy Call OI writing` };
      }
      if (oc.maxCallOiStrike && oc.maxCallOiStrike > spot && oc.maxCallOiStrike - spot < spot * 0.0018) {
        return { ok: false, reason: `Call Resistance Wall too close @ ${oc.maxCallOiStrike}` };
      }
    } else {
      if (oc.pcr !== null && oc.pcr >= 1.25 && (oc.totalPutOiChange ?? 0) > (oc.totalCallOiChange ?? 0) * 1.25) {
        return { ok: false, reason: `OI Bullish Trap Guard: PCR ${oc.pcr} & heavy Put OI writing` };
      }
      if (oc.maxPutOiStrike && oc.maxPutOiStrike < spot && spot - oc.maxPutOiStrike < spot * 0.0018) {
        return { ok: false, reason: `Put Support Floor too close @ ${oc.maxPutOiStrike}` };
      }
    }
  }

  const atmStrike = Math.round(spot / meta.step) * meta.step;
  const itmStrike = optionType === 'CE' ? atmStrike - meta.step : atmStrike + meta.step;
  const otm1Strike = optionType === 'CE' ? atmStrike + meta.step : atmStrike - meta.step;
  const lotSize = meta.defaultLotSize;
  const spotRisk = Math.max(meta.step * 0.25, Math.abs(spot - spotStop));
  const oneLotMaxRiskRs = Math.max(riskBudgetRs * 1.6, 4800);

  const candidates = [
    { strike: itmStrike, delta: 0.62, kind: 'ITM1' },
    { strike: atmStrike, delta: 0.52, kind: 'ATM' },
    { strike: otm1Strike, delta: 0.40, kind: 'OTM1' },
  ];

  for (const cand of candidates) {
    const row = Array.isArray(oc?.rows) ? oc.rows.find((r: any) => Number(r.strike) === cand.strike) : null;
    const rawLtp = optionType === 'CE' ? Number(row?.call?.ltp) : Number(row?.put?.ltp);
    const estFactor = cand.kind === 'ITM1' ? 0.0068 : cand.kind === 'ATM' ? 0.0048 : 0.0032;
    const fallbackLtp = Math.max(35, roundToTick(spot * estFactor, 0.05));
    const optEntry = rawLtp > 12 ? roundToTick(rawLtp, 0.05) : fallbackLtp;
    if (optEntry <= 12) continue;

    const rawRisk = roundToTick(spotRisk * cand.delta, 0.05);
    const minSl = Math.max(8, roundToTick(optEntry * 0.14, 0.05));
    const maxSl = Math.max(minSl, roundToTick(optEntry * 0.28, 0.05));
    let optRisk = Math.min(maxSl, Math.max(minSl, rawRisk));

    if (lotSize * optRisk > oneLotMaxRiskRs) {
      const tightened = roundToTick((oneLotMaxRiskRs * 0.95) / lotSize, 0.05);
      if (tightened >= Math.max(6, optEntry * 0.11)) {
        optRisk = tightened;
      } else {
        continue;
      }
    }

    const lots = Math.max(1, Math.min(4, Math.floor(riskBudgetRs / Math.max(1, lotSize * optRisk))));
    return {
      ok: true,
      optionSymbol: `${meta.canonical} ${cand.strike} ${optionType}`,
      optionType,
      strike: cand.strike,
      expiry: String(oc?.activeExpiry || ''),
      lotSize,
      lots,
      quantity: lots * lotSize,
      optEntry,
      optStop: Math.max(0.05, roundToTick(optEntry - optRisk, 0.05)),
      optTarget1: roundToTick(optEntry + optRisk * 2, 0.05),
      optTarget2: roundToTick(optEntry + optRisk * 3, 0.05),
      delta: cand.delta,
      spotAtEntry: spot,
    };
  }

  return { ok: false, reason: `1-Lot option SL risk exceeds ₹${Math.round(oneLotMaxRiskRs)} cap.` };
}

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

function isMcxMarketOpenIst(): boolean {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);
  const wd = parts.find((p) => p.type === 'weekday')?.value ?? '';
  if (wd === 'Sat' || wd === 'Sun') return false;
  const hh = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const mm = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  const mins = hh * 60 + mm;
  return mins >= 9 * 60 && mins < 23 * 60 + 30;
}

const ALLOWED_INDEX_SYMBOL_SET = new Set<string>(ALL_41_INDIA_INDICES.map((u) => u.symbol));

function isDisallowedStockSymbol(symbol: string, exchange?: string): boolean {
  const sym = symbol.trim().toUpperCase();
  if (!sym) return false;
  if (sym === 'NVDA') return true;
  if (exchange === 'NSE' || exchange === 'BSE' || exchange === 'US') return true;
  if (GLOBAL_11_SYMBOL_SET.has(sym)) return false;
  if (exchange === 'INDEX' || exchange === 'COMMODITY') return false;
  if (ALLOWED_INDEX_SYMBOL_SET.has(sym) || sym.startsWith('^') || sym.endsWith('=F')) return false;
  if (sym.startsWith('NIFTY') || sym.startsWith('BSE-') || sym.includes('SENSEX')) return false;
  return true;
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

function getSetupActionPlan(row: FusionScannerResult): {
  headline: string;
  conditions: string;
  guidance: string;
  tone: string;
} {
  const dirLabel = row.direction === 'BEARISH' ? 'SELL' : 'BUY';
  const smcFlags = [
    row.reclaimed ? 'CRT✓' : 'CRT·',
    row.cisdConfirmed ? 'CISD✓' : 'CISD·',
    row.idmSwept ? 'IDM✓' : row.idmLevel !== null ? 'IDM·' : '',
    row.chochConfirmed ? 'CHoCH✓' : '',
    row.bosConfirmed ? 'BOS✓' : '',
    row.displacementConfirmed ? 'Disp✓' : '',
    row.advanceObZone ? 'AdvOB' : '',
    row.premiumDiscountAligned ? `${row.locationZone}✓` : row.locationZone,
  ]
    .filter(Boolean)
    .join(' ');

  const p = (v: number | null | undefined) =>
    formatAssetPrice(v, row.symbol, row.exchange, row.tickSize);

  if (row.status === 'BUY' || row.status === 'SELL') {
    const mfRule = row.moneyFlowAligned
      ? 'MF Aligned ✓ → Target 2 (3R) tak hold + SL trail karein'
      : 'MF Divergent → Target 1 (2R) par book / SL trail karein';
    const oc = row.optionChainConfluence;
    const ocRule = oc
      ? ` · NSE PCR ${oc.pcr} (${oc.alignedWithSetup ? 'OI Aligned✓' : oc.oiBias}, MP ₹${oc.maxPain ?? '--'})`
      : '';
    return {
      headline: `ENTER ${row.status} @ ${p(row.confirmedEntry ?? row.plannedEntry)}`,
      conditions: `${smcFlags} · ${row.entryModelMatched} Retest✓${oc ? ` · PCR ${oc.pcr}` : ''}`,
      guidance: `${mfRule}${ocRule}`,
      tone:
        row.status === 'BUY'
          ? 'text-emerald-700 dark:text-emerald-400'
          : 'text-rose-600 dark:text-rose-400',
    };
  }

  if (row.status === 'FVG FORMED – RETEST PENDING') {
    const oc = row.optionChainConfluence;
    const oiRange = oc
      ? ` · PutSup ₹${oc.putSupport ?? '--'} / CallRes ₹${oc.callResistance ?? '--'}`
      : '';
    return {
      headline: `WAIT RETEST (Plan ${p(row.plannedEntry)})`,
      conditions: `${smcFlags} · ${row.entryModelMatched} Ready${oc ? ` · PCR ${oc.pcr}` : ''}`,
      guidance: `Price ${row.entryModelMatched} zone touch karke ${dirLabel} candle close kare tab entry lein${oiRange}`,
      tone: 'text-amber-700 dark:text-amber-300',
    };
  }

  if (row.status === 'WAIT – FVG NOT FORMED') {
    return {
      headline: 'WAIT ENTRY ZONE',
      conditions: `${smcFlags} · Zone Pending`,
      guidance: `${row.entryTimeframe} par FVG / OB / BOB zone banne ka wait karein`,
      tone: 'text-sky-700 dark:text-sky-300',
    };
  }

  if (row.status === 'WAIT – CISD PENDING') {
    return {
      headline: `WAIT ${row.direction} CISD`,
      conditions: `CRT Sweep & Reclaim ✓ · ${row.entryTimeframe} CISD·`,
      guidance: `${row.entryTimeframe} par opposing candle ke open ke beyond close aane dein`,
      tone: 'text-sky-700 dark:text-sky-300',
    };
  }

  if (row.status === 'WAIT – RECLAIM') {
    return {
      headline: 'WAIT M2 RECLAIM',
      conditions: `${row.sweepType} hua · M1 Close Pending`,
      guidance: `${row.crtTimeframe} candle M1 range (${p(row.m1Low)}–${p(row.m1High)}) ke andar close ho`,
      tone: 'text-slate-600 dark:text-slate-300',
    };
  }

  if (row.status === 'WAIT – SWEEP') {
    return {
      headline: 'WATCH M1 SWEEP',
      conditions: `M1 Range: ${p(row.m1Low)}–${p(row.m1High)}`,
      guidance: 'M1 High ya Low ke bahar liquidity sweep ka intezaar karein',
      tone: 'text-slate-500 dark:text-slate-400',
    };
  }

  if (row.status === 'REJECTED') {
    return {
      headline: 'SKIP / AVOID',
      conditions: row.rejectionReason || 'Rule Invalidated',
      guidance: 'Setup invalid ho chuka hai · Is par trade na lein',
      tone: 'text-rose-600 dark:text-rose-400',
    };
  }

  return {
    headline: 'NO SETUP',
    conditions: 'Insufficient candles',
    guidance: 'Data load hone ya naya swing banne ka wait karein',
    tone: 'text-slate-500 dark:text-slate-400',
  };
}

function getMoneyFlowInsight(
  setup: FusionScannerResult,
  dom: OrderFlowAnalysis | null
): {
  inflowPct: number;
  outflowPct: number;
  flowDirectionLabel: string;
  originZone: string;
  safeEntryLabel: string;
  safeEntryTone: 'SAFE_BUY' | 'SAFE_SELL' | 'TRAP' | 'WAIT';
  explanation: string;
} {
  const cmfNorm = Math.max(0, Math.min(100, (setup.cmfValue + 0.5) * 100));
  const mfiNorm = Math.max(0, Math.min(100, setup.mfiValue));
  const inflowPct = Math.round(cmfNorm * 0.55 + mfiNorm * 0.45);
  const outflowPct = 100 - inflowPct;

  const isInflow = setup.moneyFlowBias === 'ACCUMULATION';
  const isOutflow = setup.moneyFlowBias === 'DISTRIBUTION';

  const flowDirectionLabel = isInflow
    ? `BUY Side Inflow ↑ (${inflowPct}%)`
    : isOutflow
    ? `SELL Side Outflow ↓ (${outflowPct}%)`
    : `Balanced / Mixed (${inflowPct}% / ${outflowPct}%)`;

  const putSup = setup.optionChainConfluence?.putSupport;
  const callRes = setup.optionChainConfluence?.callResistance;
  const originZone = isInflow
    ? `Paisa ${setup.locationZone === 'DISCOUNT' ? 'Discount Demand Zone' : 'Support Side'}${putSup ? ` (Put Floor ₹${putSup})` : ''} se ANDAR aa raha hai → Upar${callRes ? ` ₹${callRes}` : ''} ki taraf.`
    : isOutflow
    ? `Paisa ${setup.locationZone === 'PREMIUM' ? 'Premium Supply Zone' : 'Resistance Side'}${callRes ? ` (Call Ceiling ₹${callRes})` : ''} se BAHAR ja raha hai → Neeche${putSup ? ` ₹${putSup}` : ''} ki taraf.`
    : 'Abhi smart money dono taraf barabar hai — clear inflow/outflow breakout ka intezaar karein.';

  const domCaution = dom && dom.setupVerdict === 'CAUTION';
  const isActionableStatus =
    setup.status === 'BUY' ||
    setup.status === 'SELL' ||
    setup.status === 'FVG FORMED – RETEST PENDING';

  if (setup.direction === 'BULLISH' && isInflow && !domCaution) {
    return {
      inflowPct,
      outflowPct,
      flowDirectionLabel,
      originZone,
      safeEntryLabel: isActionableStatus ? 'SAFE BUY ENTRY ✓' : 'BUY WATCH (Wait FVG/CISD)',
      safeEntryTone: isActionableStatus ? 'SAFE_BUY' : 'WAIT',
      explanation:
        'Paisa BUY side andar aa raha hai (CMF/MFI Accumulation) aur setup bhi Bullish hai — FVG/OB retest par BUY safe hai.',
    };
  }

  if (setup.direction === 'BEARISH' && isOutflow && !domCaution) {
    return {
      inflowPct,
      outflowPct,
      flowDirectionLabel,
      originZone,
      safeEntryLabel: isActionableStatus ? 'SAFE SELL ENTRY ✓' : 'SELL WATCH (Wait FVG/CISD)',
      safeEntryTone: isActionableStatus ? 'SAFE_SELL' : 'WAIT',
      explanation:
        'Paisa SELL side bahar ja raha hai (CMF/MFI Distribution) aur setup bhi Bearish hai — FVG/OB retest par SELL safe hai.',
    };
  }

  if (
    (setup.direction === 'BULLISH' && (isOutflow || domCaution)) ||
    (setup.direction === 'BEARISH' && (isInflow || domCaution))
  ) {
    return {
      inflowPct,
      outflowPct,
      flowDirectionLabel,
      originZone,
      safeEntryLabel: 'TRAP / DIVERGENCE WARNING ⚠',
      safeEntryTone: 'TRAP',
      explanation:
        setup.direction === 'BULLISH'
          ? 'Price setup Bullish hai par Money Flow / Order Book me selling pressure (Outflow/Seller Wall) hai — abhi BUY risky hai.'
          : 'Price setup Bearish hai par Money Flow / Order Book me buyer absorption (Inflow/Buyer Wall) hai — abhi SELL risky hai.',
    };
  }

  return {
    inflowPct,
    outflowPct,
    flowDirectionLabel,
    originZone,
    safeEntryLabel: 'WAIT · CONFIRMATION PENDING',
    safeEntryTone: 'WAIT',
    explanation:
      'Jab Money Flow bar 58%+ BUY (ya 58%+ SELL) dikhaye aur FVG/OB retest confirm ho, tab safe entry banti hai.',
  };
}

const SetupChartPreview: React.FC<{ setup: FusionScannerResult; bars: ScannerBar[] }> = ({
  setup,
  bars,
}) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (canvasRef.current) {
      drawSetupChartToCanvas(canvasRef.current, setup, bars);
    }
  }, [setup, bars]);
  return (
    <canvas
      ref={canvasRef}
      className="w-full rounded-lg border border-slate-200 dark:border-slate-800 bg-[#0b1120] aspect-[1120/640]"
    />
  );
};

function getDomYahooSymbol(sym: string): string {
  const clean = sym.trim().toUpperCase();
  if (clean === 'NIFTY' || clean === '^NSEI') return '^NSEI';
  if (clean === 'BANKNIFTY' || clean === '^NSEBANK') return '^NSEBANK';
  if (clean === 'FINNIFTY') return 'NIFTY_FIN_SERVICE.NS';
  if (clean === 'MIDCPNIFTY' || clean === '^NSEMDCP50') return '^NSEMDCP50';
  if (clean === 'SENSEX' || clean === '^BSESN') return '^BSESN';
  if (clean.includes('.') || clean.startsWith('^')) return clean;
  return `${clean}.NS`;
}

const LimitVsMarketChartView: React.FC<{
  analysis: OrderFlowAnalysis | null;
  bars: ScannerBar[];
  activeSetup: FusionScannerResult | null;
}> = ({ analysis, bars, activeSetup }) => {
  const canvasRef = React.useRef<HTMLCanvasElement | null>(null);
  useEffect(() => {
    if (canvasRef.current) {
      drawLimitVsMarketCanvas(canvasRef.current, analysis, bars, activeSetup);
    }
  }, [analysis, bars, activeSetup]);
  return (
    <canvas
      ref={canvasRef}
      className="w-full rounded-xl border border-slate-800 bg-[#070c16] aspect-[1140/600]"
    />
  );
};

export const Scanner5Mode: React.FC<{ darkMode: boolean }> = () => {
  const [activeTab, setActiveTab] = useState<FusionTab>('paper');
  const [config, setConfig] = useState<FusionScanConfig>(() => {
    try {
      const saved = localStorage.getItem(SCAN_CFG_STORAGE_KEY);
      if (saved) {
        const merged = { ...DEFAULT_CONFIG, ...JSON.parse(saved) };
        if (merged.universe === 'STOCKS_NSE' || merged.universe === 'STOCKS_BSE') {
          merged.universe = 'ALL_INDEX';
        }
        return merged;
      }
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
  const [liveTickAt, setLiveTickAt] = useState<string>('--');
  const [liveFeedSource, setLiveFeedSource] = useState<'DHAN_LIVE' | 'MULTI_SITE_LIVE' | 'YAHOO_LIVE'>('MULTI_SITE_LIVE');
  const [ltpTicks, setLtpTicks] = useState<
    Record<string, { dir: 'UP' | 'DOWN' | 'FLAT'; changePct?: number }>
  >({});
  const [livePricesMap, setLivePricesMap] = useState<Record<string, number>>({});
  const [scannedSymbolCount, setScannedSymbolCount] = useState<number>(0);
  const [nextAutoScanIn, setNextAutoScanIn] = useState<number>(60);
  const [optionChainMap, setOptionChainMap] = useState<Record<string, OptionChainSummaryRaw>>({});
  const optionChainMapRef = React.useRef<Record<string, OptionChainSummaryRaw>>({});
  const cachedBarsRef = React.useRef<{
    cacheKey: string;
    intervalBars: Record<string, Record<string, ScannerBar[]>>;
  } | null>(null);
  const resultsRef = React.useRef<FusionScannerResult[]>([]);
  const watchlistRef = React.useRef<FusionScannerResult[]>([]);
  const paperTradesRef = React.useRef<FusionPaperTrade[]>([]);
  const lastPricesRef = React.useRef<Record<string, number>>({});

  // Dedicated Global 11 CSIF Panel state (runs exact same 5.0 CSIF strategy + sub-second live WS/poll ticks)
  const [globalResults, setGlobalResults] = useState<FusionScannerResult[]>([]);
  const [isScanningGlobal, setIsScanningGlobal] = useState<boolean>(false);
  const [globalScanError, setGlobalScanError] = useState<string | null>(null);
  const [globalScannedAt, setGlobalScannedAt] = useState<string>('--');
  const [globalLiveTicks, setGlobalLiveTicks] = useState<Record<string, GlobalLiveTick>>({});
  const globalCachedBarsRef = React.useRef<{
    cacheKey: string;
    intervalBars: Record<string, Record<string, ScannerBar[]>>;
  } | null>(null);
  const globalResultsRef = React.useRef<FusionScannerResult[]>([]);

  // Filters
  const [pairFilter, setPairFilter] = useState<'ALL' | MtfPairId>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | FusionSetupStatus>('ALL');
  const [tierFilter, setTierFilter] = useState<'ALL' | SetupTier>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedSetup, setSelectedSetup] = useState<FusionScannerResult | null>(null);

  // Live Order Flow DOM (Limit vs Market Orders + Absorption Wall Detector)
  const [domSymbol, setDomSymbol] = useState<string>('NIFTY');
  const [domDirection, setDomDirection] = useState<'BULLISH' | 'BEARISH' | 'NEUTRAL'>('NEUTRAL');
  const [orderFlowData, setOrderFlowData] = useState<OrderFlowAnalysis | null>(null);
  const [domBars, setDomBars] = useState<ScannerBar[]>([]);
  const [isLoadingDom, setIsLoadingDom] = useState<boolean>(false);
  const domBarsRef = React.useRef<ScannerBar[]>([]);
  const prevBookRef = React.useRef<OptionBookPayload | null>(null);
  const refillMapRef = React.useRef<RefillTrackerMap>({});

  // Qualified Watchlist (Stocks excluded)
  const [watchlist, setWatchlist] = useState<FusionScannerResult[]>(() => {
    try {
      const saved = localStorage.getItem(WATCHLIST_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((w) => !isDisallowedStockSymbol(w?.symbol || '', w?.exchange));
        }
      }
    } catch {}
    return [];
  });

  // 5-Pair + Entry-Model Backtest state
  const [isBacktesting, setIsBacktesting] = useState<boolean>(false);
  const [backtestError, setBacktestError] = useState<string | null>(null);
  const [pairPerformance, setPairPerformance] = useState<MtfPairPerformance[]>([]);
  const [modelPerformance, setModelPerformance] = useState<EntryModelPerformance[]>([]);
  const [backtestTrades, setBacktestTrades] = useState<FusionBacktestTrade[]>([]);

  // Paper Trading state (Automatic on Confirmed Setup · Indices & Global Non-Stock Instruments Only)
  const [paperTrades, setPaperTrades] = useState<FusionPaperTrade[]>(() => {
    try {
      const saved = localStorage.getItem(PAPER_TRADES_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed.filter((pt) => !isDisallowedStockSymbol(pt?.symbol || ''));
        }
      }
    } catch {}
    return [];
  });
  const [daemonStateSync, setDaemonStateSync] = useState<{
    globalTrades: FusionPaperTrade[];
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
      trailingStage?: 'NONE' | 'BREAKEVEN' | 'TRAILING' | 'RUNNER';
      trailingSlActive?: boolean;
      target: number;
      quantity: number;
      ltp?: number;
      status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'TRAIL_SL_HIT' | 'SQUARED_OFF';
      exitPrice?: number;
      realizedPnl?: number;
      recordedAt: string;
    }>;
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
    globalLastRunAt?: string | null;
    cycleCount?: number;
  }>({ globalTrades: [], positions: [] });
  const daemonStateSyncRef = React.useRef(daemonStateSync);
  daemonStateSyncRef.current = daemonStateSync;
  const [paperRegionFilter, setPaperRegionFilter] = useState<'ALL' | 'INDIA' | 'GLOBAL'>('ALL');
  const [paperStatusFilter, setPaperStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [paperCapital, setPaperCapital] = useState<number>(200000);
  const [paperNotice, setPaperNotice] = useState<string | null>(null);
  const [autoPaperEnabled, setAutoPaperEnabled] = useState<boolean>(() => {
    try {
      const s = localStorage.getItem(AUTO_PAPER_CFG_STORAGE_KEY);
      if (s) return JSON.parse(s).enabled !== false;
    } catch {}
    return true;
  });
  const [autoPaperScope, setAutoPaperScope] = useState<'CONFIRMED_ONLY' | 'CONFIRMED_AND_READY'>(() => {
    try {
      const s = localStorage.getItem(AUTO_PAPER_CFG_STORAGE_KEY);
      if (s) {
        const sc = JSON.parse(s).scope;
        if (sc === 'CONFIRMED_AND_READY') return 'CONFIRMED_AND_READY';
      }
    } catch {}
    return 'CONFIRMED_ONLY';
  });
  const autoPaperKeysRef = React.useRef<Set<string>>(
    (() => {
      try {
        const raw = localStorage.getItem(AUTO_PAPER_KEYS_STORAGE_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) return new Set(arr.slice(-300));
        }
      } catch {}
      return new Set<string>();
    })()
  );
  const autoPaperEnabledRef = React.useRef(autoPaperEnabled);
  autoPaperEnabledRef.current = autoPaperEnabled;
  const autoPaperScopeRef = React.useRef(autoPaperScope);
  autoPaperScopeRef.current = autoPaperScope;
  const paperCapitalRef = React.useRef(paperCapital);
  paperCapitalRef.current = paperCapital;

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

  // WhatsApp Alert settings (pre-filled with user's WhatsApp number 7870641435)
  const [waPhone, setWaPhone] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).phone || '7870641435' : '7870641435';
    } catch {
      return '7870641435';
    }
  });
  const [waProvider, setWaProvider] = useState<'callmebot' | 'meta_cloud' | 'twilio'>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).provider || 'callmebot' : 'callmebot';
    } catch {
      return 'callmebot';
    }
  });
  const [waApiKey, setWaApiKey] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).apiKey || '' : '';
    } catch {
      return '';
    }
  });
  const [waPhoneNumberId, setWaPhoneNumberId] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).phoneNumberId || '' : '';
    } catch {
      return '';
    }
  });
  const [waAccessToken, setWaAccessToken] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).accessToken || '' : '';
    } catch {
      return '';
    }
  });
  const [waTwilioSid, setWaTwilioSid] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).twilioSid || '' : '';
    } catch {
      return '';
    }
  });
  const [waTwilioToken, setWaTwilioToken] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).twilioToken || '' : '';
    } catch {
      return '';
    }
  });
  const [waTwilioFrom, setWaTwilioFrom] = useState<string>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).twilioFrom || '' : '';
    } catch {
      return '';
    }
  });
  const [waAutoNotify, setWaAutoNotify] = useState<boolean>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).autoNotify !== false : true;
    } catch {
      return true;
    }
  });
  const [waAlertScope, setWaAlertScope] = useState<'CONFIRMED_AND_READY' | 'CONFIRMED_ONLY'>(() => {
    try {
      const s = localStorage.getItem(WHATSAPP_CFG_STORAGE_KEY);
      return s ? JSON.parse(s).alertScope || 'CONFIRMED_AND_READY' : 'CONFIRMED_AND_READY';
    } catch {
      return 'CONFIRMED_AND_READY';
    }
  });
  const [waStatus, setWaStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const [waSending, setWaSending] = useState<boolean>(false);
  const sentWaKeysRef = React.useRef<Set<string>>(new Set());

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
      window.dispatchEvent(new Event('csif-fusion-snapshot-updated'));
    } catch {}
  }, [paperTrades]);

  useEffect(() => {
    try {
      localStorage.setItem(
        AUTO_PAPER_CFG_STORAGE_KEY,
        JSON.stringify({ enabled: autoPaperEnabled, scope: autoPaperScope })
      );
    } catch {}
  }, [autoPaperEnabled, autoPaperScope]);

  useEffect(() => {
    try {
      localStorage.setItem(
        TELEGRAM_CFG_STORAGE_KEY,
        JSON.stringify({ botToken: tgBotToken, chatId: tgChatId, autoNotify: tgAutoNotify })
      );
    } catch {}
    if (tgBotToken.trim() && tgChatId.trim()) {
      fetch('/api/algos5/alerts/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          telegramBotToken: tgBotToken.trim(),
          telegramChatId: tgChatId.trim(),
        }),
      }).catch(() => {});
    }
  }, [tgBotToken, tgChatId, tgAutoNotify]);

  useEffect(() => {
    try {
      localStorage.setItem(
        WHATSAPP_CFG_STORAGE_KEY,
        JSON.stringify({
          phone: waPhone,
          provider: waProvider,
          apiKey: waApiKey,
          phoneNumberId: waPhoneNumberId,
          accessToken: waAccessToken,
          twilioSid: waTwilioSid,
          twilioToken: waTwilioToken,
          twilioFrom: waTwilioFrom,
          autoNotify: waAutoNotify,
          alertScope: waAlertScope,
        })
      );
    } catch {}
    if (waPhone.trim() && (waApiKey.trim() || waAccessToken.trim() || waTwilioSid.trim())) {
      fetch('/api/algos5/alerts/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          whatsappEnabled: waAutoNotify,
          whatsappPhone: waPhone.trim(),
          whatsappProvider: waProvider,
          whatsappApiKey: waApiKey.trim(),
          whatsappPhoneNumberId: waPhoneNumberId.trim(),
          whatsappAccessToken: waAccessToken.trim(),
          whatsappTwilioSid: waTwilioSid.trim(),
          whatsappTwilioToken: waTwilioToken.trim(),
          whatsappTwilioFrom: waTwilioFrom.trim(),
        }),
      }).catch(() => {});
    }
  }, [waPhone, waProvider, waApiKey, waPhoneNumberId, waAccessToken, waTwilioSid, waTwilioToken, waTwilioFrom, waAutoNotify, waAlertScope]);

  // Subscribe to NSE Market Hours, External Paper Sync & Server 24/7 Daemon Book
  const fetchDaemonBook = useCallback(async () => {
    try {
      const r = await fetch('/api/algos5/daemon');
      if (!r.ok) return;
      const d = await r.json();
      setDaemonStateSync({
        globalTrades: Array.isArray(d.globalTrades) ? d.globalTrades : [],
        positions: Array.isArray(d.positions) ? d.positions : [],
        riskStatus: d.riskStatus ?? undefined,
        globalLastRunAt: d.globalLastRunAt ?? null,
        cycleCount: typeof d.cycleCount === 'number' ? d.cycleCount : 0,
      });
    } catch {}
  }, []);

  useEffect(() => {
    fetchDaemonBook();
    const t = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchDaemonBook();
      }
    }, 8000);
    return () => window.clearInterval(t);
  }, [fetchDaemonBook]);

  useEffect(() => {
    const unsub = marketHoursService.subscribe((st) => setMarketHours(st));
    const onKillswitch = () => {
      setPaperTrades((prev) =>
        prev.map((t) => (t.status === 'OPEN' ? { ...t, status: 'SQUARED_OFF', closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) } : t))
      );
      setPaperNotice('Global Killswitch triggered: All open Paper Trades squared off.');
    };
    const onExternalPaperSync = () => {
      try {
        const saved = localStorage.getItem(PAPER_TRADES_STORAGE_KEY);
        if (saved) {
          const parsed = JSON.parse(saved);
          if (Array.isArray(parsed)) setPaperTrades(parsed);
        }
      } catch {}
      fetchDaemonBook();
    };
    window.addEventListener('smc-emergency-killswitch', onKillswitch);
    window.addEventListener('csif-external-paper-trade-sync', onExternalPaperSync);
    return () => {
      unsub();
      window.removeEventListener('smc-emergency-killswitch', onKillswitch);
      window.removeEventListener('csif-external-paper-trade-sync', onExternalPaperSync);
    };
  }, [fetchDaemonBook]);

  const hasWaProviderCreds = useMemo(() => {
    if (waProvider === 'callmebot') return waApiKey.trim().length >= 4;
    if (waProvider === 'meta_cloud') return waPhoneNumberId.trim().length >= 6 && waAccessToken.trim().length >= 20;
    return waTwilioSid.trim().length >= 10 && waTwilioToken.trim().length >= 16 && waTwilioFrom.trim().length >= 10;
  }, [waProvider, waApiKey, waPhoneNumberId, waAccessToken, waTwilioSid, waTwilioToken, waTwilioFrom]);

  const normalizedWaPhone = useMemo(() => {
    const digits = waPhone.replace(/\D/g, '');
    return digits.length === 10 ? `91${digits}` : digits;
  }, [waPhone]);

  const formatWhatsAppSetupText = useCallback((s: FusionScannerResult) => {
    const oc = s.optionChainConfluence
      ? ` | NSE PCR ${s.optionChainConfluence.pcr} (${s.optionChainConfluence.oiBias}, MP ₹${s.optionChainConfluence.maxPain ?? '--'})`
      : '';
    const pf = (v: number | null | undefined) => formatAssetPrice(v, s.symbol, s.exchange, s.tickSize);
    return `*${s.status}* ${s.shortCode} (${s.pairLabel}) · ${s.entryModelMatched} · Score ${s.setupScore}/100${oc}\nEntry: ${pf(s.confirmedEntry ?? s.plannedEntry)} | SL: ${pf(s.stopLoss)} | T1(2R): ${pf(s.target1_2R)} | T2(3R): ${pf(s.target2_3R)}`;
  }, []);

  const getEntryBarsForSetup = useCallback(
    (setup: FusionScannerResult, overrideBars?: Record<string, Record<string, ScannerBar[]>>): ScannerBar[] => {
      const pair = getPairConfigForSetup(setup);
      const entryKey = `${pair.entryInterval}|${pair.entryInterval === '1d' ? config.dailyHistoryRange : pair.entryRange}`;
      const source =
        overrideBars ??
        (isGlobalSymbol(setup.symbol, setup.exchange) && globalCachedBarsRef.current?.intervalBars?.[entryKey]?.[setup.symbol]
          ? globalCachedBarsRef.current.intervalBars
          : cachedBarsRef.current?.intervalBars);
      return source?.[entryKey]?.[setup.symbol] ?? [];
    },
    [config.dailyHistoryRange]
  );

  const downloadChartPng = useCallback(
    (setup: FusionScannerResult) => {
      const bars = getEntryBarsForSetup(setup);
      const dataUrl = renderSetupChartDataUrl(setup, bars);
      const a = document.createElement('a');
      a.href = dataUrl;
      a.download = `${setup.shortCode}_${setup.pairId}_chart.png`;
      a.click();
    },
    [getEntryBarsForSetup]
  );

  const [chartShareNotice, setChartShareNotice] = useState<string | null>(null);
  const [tvCopyNotice, setTvCopyNotice] = useState<string | null>(null);

  const downloadTradingViewWatchlist = useCallback((setups: FusionScannerResult[], filename: string) => {
    const active = setups.filter(
      (s) => s.status === 'BUY' || s.status === 'SELL' || s.status === 'FVG FORMED – RETEST PENDING'
    );
    const source = active.length > 0 ? active : setups;
    const content = buildTradingViewWatchlistText(source);
    if (!content) return;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${filename}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  }, []);

  const copyPineSetupLevels = useCallback(async (setup: FusionScannerResult) => {
    const pine = buildPineSetupOverlay(setup);
    try {
      await navigator.clipboard.writeText(pine);
      setTvCopyNotice(`${setup.shortCode} Pine Script v5 levels copied! TradingView Pine Editor me paste karein.`);
    } catch {
      setTvCopyNotice('Clipboard copy unavailable — manual copy karein.');
    }
  }, []);

  const shareChartWhatsApp = useCallback(
    async (setup: FusionScannerResult) => {
      setChartShareNotice(null);
      const bars = getEntryBarsForSetup(setup);
      const blob = await renderSetupChartBlob(setup, bars);
      if (!blob) {
        downloadChartPng(setup);
        setChartShareNotice('Chart PNG download ho gaya hai — ise WhatsApp me attach karein.');
        return;
      }
      const file = new File([blob], `${setup.shortCode}_${setup.pairId}_chart.png`, {
        type: 'image/png',
      });
      const text = formatWhatsAppSetupText(setup);
      const nav = navigator as Navigator & {
        canShare?: (data: { files?: File[] }) => boolean;
      };
      if (typeof nav.share === 'function' && (!nav.canShare || nav.canShare({ files: [file] }))) {
        try {
          await nav.share({
            files: [file],
            title: `${setup.shortCode} · ${setup.pairLabel} Chart Alert`,
            text,
          });
          setChartShareNotice('Chart PNG share dialog khul gaya.');
          return;
        } catch (err: any) {
          if (err?.name === 'AbortError') return;
        }
      }
      downloadChartPng(setup);
      setChartShareNotice('Chart PNG download ho gaya hai (desktop browser par direct WhatsApp API ya manual attach use karein).');
    },
    [getEntryBarsForSetup, downloadChartPng, formatWhatsAppSetupText]
  );

  const sendWhatsAppAlert = useCallback(
    async (
      text: string,
      silentIfUnconfigured = false,
      opts?: { chartImageBase64?: string; chartUrl?: string }
    ) => {
      if (!normalizedWaPhone || normalizedWaPhone.length < 10) {
        if (!silentIfUnconfigured) {
          setWaStatus({ ok: false, msg: 'Valid WhatsApp number (e.g. 7870641435) enter karein.' });
        }
        return;
      }
      if (!hasWaProviderCreds) {
        if (!silentIfUnconfigured) {
          setWaStatus({
            ok: false,
            msg: 'Automatic WhatsApp sending ke liye Alerts tab me CallMeBot API Key (ya Meta/Twilio key) daalein, ya Inspector me Share Chart / Download PNG use karein.',
          });
        }
        return;
      }
      setWaSending(true);
      try {
        const resp = await fetch('/api/alerts/whatsapp', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: waProvider,
            phone: normalizedWaPhone,
            apiKey: waApiKey.trim(),
            phoneNumberId: waPhoneNumberId.trim(),
            accessToken: waAccessToken.trim(),
            accountSid: waTwilioSid.trim(),
            authToken: waTwilioToken.trim(),
            fromNumber: waTwilioFrom.trim(),
            text,
            chartImageBase64: opts?.chartImageBase64,
            chartUrl: opts?.chartUrl,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          setWaStatus({ ok: false, msg: data?.error || 'WhatsApp send failed.' });
        } else {
          const chartNote = data?.sentImage
            ? ' (Chart PNG image ke saath)'
            : data?.sentChartLink
            ? ' (Chart PNG link ke saath)'
            : '';
          setWaStatus({ ok: true, msg: `WhatsApp alert +${normalizedWaPhone} par bheja gaya${chartNote}.` });
        }
      } catch (e: any) {
        setWaStatus({ ok: false, msg: e?.message || 'Network error while sending WhatsApp alert.' });
      } finally {
        setWaSending(false);
      }
    },
    [normalizedWaPhone, hasWaProviderCreds, waProvider, waApiKey, waPhoneNumberId, waAccessToken, waTwilioSid, waTwilioToken, waTwilioFrom]
  );

  const sendTelegramAlert = useCallback(
    async (
      messageHtml: string,
      silentIfUnconfigured = false,
      opts?: { chartImageBase64?: string }
    ) => {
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
            chartImageBase64: opts?.chartImageBase64,
          }),
        });
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          setTgStatus({ ok: false, msg: data?.error || 'Telegram send failed.' });
        } else {
          setTgStatus({
            ok: true,
            msg: data?.sentPhoto ? 'Telegram Chart Photo alert bheja gaya.' : 'Telegram alert bheja gaya.',
          });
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
  const runFusionScan = useCallback(async (forceRefresh = false) => {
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
      const oiSeedSymbols =
        config.universe === 'ALL_INDEX' ? [...CORE_OPTION_CHAIN_INDICES] : [];
      const ocPromise = fetchOptionChainSummaries(oiSeedSymbols);

      const entries = Array.from(neededIntervals.entries());
      for (let idx = 0; idx < entries.length; idx += 2) {
        const pairBatch = entries.slice(idx, idx + 2);
        await Promise.all(
          pairBatch.map(async ([key, req]) => {
            const batchMap = await fetchFusionCandlesBatch(
              symbols,
              req.interval,
              req.range,
              forceRefresh
            );
            intervalBars[key] = batchMap;
          })
        );
      }

      const freshOcMap = { ...optionChainMapRef.current, ...(await ocPromise) };
      optionChainMapRef.current = freshOcMap;
      setOptionChainMap(freshOcMap);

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

          const res = analyzeSingleSymbolPair(item, pair, crtBars, entryBars, config, freshOcMap);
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
      const nowTime = new Date().toLocaleTimeString('en-IN', { hour12: false });
      setLastScannedAt(nowTime);
      setLiveTickAt(nowTime);
      allSetups.forEach((s) => {
        if (s.ltp > 0) lastPricesRef.current[s.symbol] = s.ltp;
      });

      // Update any saved Watchlist entries with fresh LTP/status if present
      setWatchlist((prev) => {
        if (prev.length === 0) return prev;
        const freshMap = new Map(allSetups.map((s) => [s.id, s]));
        return prev.map((w) => freshMap.get(w.id) ?? w);
      });

      // Update open Paper Trades mark-to-market & T1(2R)/T2(3R)/SL simulation
      const ltpMap = new Map<string, number>();
      allSetups.forEach((s) => {
        if (s.ltp > 0) ltpMap.set(s.symbol, s.ltp);
      });
      setPaperTrades((prev) => {
        let changed = false;
        const nextTrades = prev.map((pt) => {
          if (pt.status !== 'OPEN') return pt;
          const ptGlobal = GLOBAL_11_SYMBOL_SET.has(pt.symbol);
          const isOption = pt.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(pt.optionSymbol || pt.shortCode || '');
          const isMcx = !isOption && (pt.symbol.endsWith('=F') || pt.symbol.includes('GOLD') || pt.symbol.includes('SILVER') || pt.symbol.includes('CRUDE'));
          if (!ptGlobal && !(isMcx ? isMcxMarketOpenIst() : marketHours.isOpen)) return pt;
          const rawSpot = ltpMap.get(pt.symbol);
          let live = pt.ltp;
          if (isOption) {
            if (rawSpot && rawSpot > 0 && pt.spotAtEntry && pt.spotAtEntry > 0 && Math.abs(rawSpot - pt.spotAtEntry) / pt.spotAtEntry <= 0.04) {
              const deltaMove = (rawSpot - pt.spotAtEntry) * (pt.optionType === 'PE' ? -1 : 1) * (pt.delta ?? 0.58);
              live = Math.max(0.05, roundToTick(pt.entry + deltaMove, 0.05));
            }
          } else if (rawSpot && rawSpot > 0) {
            live = rawSpot;
          }
          if (!live || live <= 0) return pt;
          const risk = getAnchorRisk(pt.entry, pt.stopLoss, pt.initialStopLoss, ptGlobal ? 0.00001 : 0.05);
          const dir = pt.side === 'BUY' ? 1 : -1;
          const pnl = Number(((live - pt.entry) * pt.quantity * dir).toFixed(2));
          const rMult = Number((((live - pt.entry) * dir) / risk).toFixed(2));
          if (!ptGlobal && !isMcx && marketHours.status === 'AUTO_SQUARE_OFF') {
            changed = true;
            return {
              ...pt,
              ltp: live,
              status: 'SQUARED_OFF' as const,
              realizedPnl: pnl,
              rMultiple: rMult,
              closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
            };
          }
          const ev = evaluateFusionTradeTick(pt, live);
          if (ev.changed) changed = true;
          return ev.trade;
        });
        return changed ? nextTrades : prev;
      });

      // Automatic Paper Trading: Global Futures (24/7) + India F&O Index Options ONLY (09:15-14:45 IST)
      if (autoPaperEnabledRef.current) {
        const nseEntriesOpen = isBeforeNseEntryCutoffIst();
        const pairWeight = (pid: string) => (pid === 'DAILY_30M' ? 1 : pid === '4H_5M' ? 2 : pid === 'WEEKLY_4H' ? 0 : 3);
        const eligible = allSetups
          .filter((s) => {
            if (isDisallowedStockSymbol(s.symbol, s.exchange)) return false;
            const isConfirmedReady = s.status === 'BUY' || s.status === 'SELL';
            const isMatch =
              autoPaperScopeRef.current === 'CONFIRMED_AND_READY'
                ? isConfirmedReady || s.status === 'FVG FORMED – RETEST PENDING'
                : isConfirmedReady;
            if (!isMatch) return false;
            if (isConfirmedReady) {
              if (!isAutoTradeQualitySetup(s)) return false;
            } else {
              if (s.setupScore < 85 || !s.moneyFlowAligned || !s.premiumDiscountAligned) return false;
            }
            const isGl = isGlobalSymbol(s.symbol, s.exchange);
            if (!isGl && !INDIA_FNO_OPTION_META[s.symbol]) return false;
            if (!isGl && !nseEntriesOpen) return false;
            const entry = s.confirmedEntry ?? s.plannedEntry;
            return Boolean(entry && s.stopLoss && s.target1_2R && s.target2_3R);
          })
          .sort((a, b) => pairWeight(a.pairId) - pairWeight(b.pairId) || b.setupScore - a.setupScore);

        if (eligible.length > 0) {
          // Pre-resolve India Option contracts cleanly before functional state update
          const resolvedIndiaOptions = new Map<string, ResolvedBrowserOptionContract>();
          const indiaRiskBudget = Math.max(1500, paperCapitalRef.current * 0.015);
          for (const setup of eligible) {
            if (isGlobalSymbol(setup.symbol, setup.exchange)) continue;
            const liveSpot = setup.ltp > 0 ? setup.ltp : Number(setup.confirmedEntry ?? setup.plannedEntry ?? 0);
            const stopSpot = Number(setup.stopLoss ?? 0);
            if (liveSpot > 0 && stopSpot > 0 && !resolvedIndiaOptions.has(setup.id)) {
              const opt = await resolveBrowserOptionContract(setup, liveSpot, stopSpot, indiaRiskBudget);
              resolvedIndiaOptions.set(setup.id, opt);
            }
          }

          const newlyOpened: FusionPaperTrade[] = [];
          setPaperTrades((prev) => {
            let next = [...prev];
            const nowMs = Date.now();
            for (const setup of eligible) {
              if (hasRecentSlCooldown(next, setup.symbol, nowMs)) continue;
              const plannedRaw = (setup.confirmedEntry ?? setup.plannedEntry) as number;
              const sl = setup.stopLoss as number;
              const isGl = isGlobalSymbol(setup.symbol, setup.exchange);
              const rawSide: 'BUY' | 'SELL' = setup.direction === 'BEARISH' ? 'SELL' : 'BUY';

              let liveFill: number;
              if (setup.status === 'BUY' || setup.status === 'SELL') {
                const execCheck = isSetupFreshForExecution(setup, setup.ltp);
                if (!execCheck.valid) continue;
                liveFill = execCheck.liveEntry;
              } else {
                liveFill = setup.ltp > 0 ? roundToTick(setup.ltp, setup.tickSize) : roundToTick(plannedRaw, setup.tickSize);
                if (rawSide === 'BUY' && (liveFill <= sl || liveFill >= (setup.target1_2R as number))) continue;
                if (rawSide === 'SELL' && (liveFill >= sl || liveFill <= (setup.target1_2R as number))) continue;
                const plannedRisk = Math.max(setup.tickSize, Math.abs(plannedRaw - sl));
                if (Math.abs(liveFill - plannedRaw) > plannedRisk * 1.15) continue;
              }

              const sigKey = `${setup.id}|${setup.direction}|${setup.confirmCandleTime ?? setup.m2Date}|${roundToTick(plannedRaw, setup.tickSize)}`;
              if (autoPaperKeysRef.current.has(sigKey)) continue;
              const corrGroup = getCorrelationGroup(setup.symbol);
              if (next.some((t) => t.status === 'OPEN' && (t.symbol === setup.symbol || getCorrelationGroup(t.symbol) === corrGroup))) continue;

              const openList = next.filter((t) => t.status === 'OPEN');
              if (isGl) {
                if (isCryptoBetaSymbol(setup.symbol) && openList.filter((t) => isCryptoBetaSymbol(t.symbol)).length >= 2) {
                  continue;
                }
                const newUsdBias = getUsdDirectionalBias(setup.symbol, rawSide);
                if (newUsdBias !== null) {
                  const openUsd = openList.filter((t) => getUsdDirectionalBias(t.symbol, t.side) !== null);
                  if (openUsd.length >= 2) continue;
                  if (openUsd.some((t) => getUsdDirectionalBias(t.symbol, t.side) !== newUsdBias)) continue;
                }
                if (openList.filter((t) => GLOBAL_11_SYMBOL_SET.has(t.symbol)).length >= 6) continue;
              } else {
                if (openList.filter((t) => !GLOBAL_11_SYMBOL_SET.has(t.symbol)).length >= 3) continue;
              }
              if (openList.length >= 9) break;

              const matchedModel: CoreEntryZoneModel =
                setup.entryModelMatched === 'NONE' ? 'FVG' : setup.entryModelMatched;

              let trade: FusionPaperTrade;
              if (isGl) {
                const dir = rawSide === 'BUY' ? 1 : -1;
                const riskPerUnit = Math.max(setup.tickSize, Math.abs(liveFill - sl));
                const t1 = roundToTick(liveFill + dir * riskPerUnit * 2, setup.tickSize);
                const t2 = roundToTick(liveFill + dir * riskPerUnit * 3, setup.tickSize);
                const rawQty = 200 / riskPerUnit;
                const qty = Number(Math.max(0.001, rawQty).toFixed(setup.ltp < 10 ? 0 : 4));
                trade = {
                  id: `PT-AUTO-${Date.now()}-${setup.shortCode}-${setup.pairId}`,
                  symbol: setup.symbol,
                  shortCode: setup.shortCode,
                  pairId: setup.pairId,
                  pairLabel: setup.pairLabel,
                  side: rawSide,
                  instrumentType: 'FUTURES',
                  entryModel: matchedModel,
                  entry: liveFill,
                  stopLoss: sl,
                  initialStopLoss: sl,
                  peakPrice: liveFill,
                  trailingStage: 'NONE',
                  trailingSlActive: false,
                  target1_2R: t1,
                  target2_3R: t2,
                  quantity: qty,
                  ltp: liveFill,
                  status: 'OPEN',
                  realizedPnl: 0,
                  rMultiple: 0,
                  openedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
                  autoExecuted: true,
                  signalKey: sigKey,
                };
              } else {
                const opt = resolvedIndiaOptions.get(setup.id);
                if (!opt || !opt.ok || !opt.optEntry || !opt.optStop || !opt.optTarget1 || !opt.optTarget2 || !opt.quantity) {
                  continue;
                }
                trade = {
                  id: `PT-AUTO-${Date.now()}-${setup.shortCode}-${setup.pairId}`,
                  symbol: setup.symbol,
                  shortCode: opt.optionSymbol || setup.shortCode,
                  pairId: setup.pairId,
                  pairLabel: setup.pairLabel,
                  side: 'BUY',
                  instrumentType: 'OPTION',
                  underlyingSymbol: setup.symbol,
                  optionSymbol: opt.optionSymbol,
                  optionType: opt.optionType,
                  strike: opt.strike,
                  expiry: opt.expiry,
                  lotSize: opt.lotSize,
                  lots: opt.lots,
                  spotAtEntry: opt.spotAtEntry,
                  delta: opt.delta,
                  entryModel: matchedModel,
                  entry: opt.optEntry,
                  stopLoss: opt.optStop,
                  initialStopLoss: opt.optStop,
                  peakPrice: opt.optEntry,
                  trailingStage: 'NONE',
                  trailingSlActive: false,
                  target1_2R: opt.optTarget1,
                  target2_3R: opt.optTarget2,
                  quantity: opt.quantity,
                  ltp: opt.optEntry,
                  status: 'OPEN',
                  realizedPnl: 0,
                  rMultiple: 0,
                  openedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
                  autoExecuted: true,
                  signalKey: sigKey,
                };
              }

              autoPaperKeysRef.current.add(sigKey);
              newlyOpened.push(trade);
              next = [trade, ...next];
            }
            if (newlyOpened.length > 0) {
              try {
                localStorage.setItem(
                  AUTO_PAPER_KEYS_STORAGE_KEY,
                  JSON.stringify(Array.from(autoPaperKeysRef.current).slice(-300))
                );
              } catch {}
            }
            return newlyOpened.length > 0 ? next.slice(0, 120) : prev;
          });
          if (newlyOpened.length > 0) {
            setPaperNotice(
              `Auto Paper Executed (${newlyOpened.length}): ${newlyOpened.map((t) => `${t.side} ${t.optionSymbol || t.shortCode} @ ${t.entry}`).join(', ')}`
            );
            for (const nt of newlyOpened) {
              const label = nt.optionSymbol || nt.shortCode;
              const title = `NEW TRADE: ${nt.side} ${label}`;
              const body = `${nt.pairLabel} (${nt.entryModel}${nt.instrumentType === 'OPTION' ? ` · ${nt.lots}L` : ' · FUT'})\nEntry: ${nt.entry} | SL: ${nt.stopLoss} | T1(2R): ${nt.target1_2R}`;
              const hindiText = buildHindiAlertSpeech({
                eventType: 'OPEN',
                symbol: nt.symbol,
                shortCode: label,
                side: nt.side,
                strategyLabel: `${nt.pairLabel} · ${nt.entryModel}`,
                price: nt.entry,
                stopLoss: nt.stopLoss,
                target: nt.target1_2R,
                currency: nt.instrumentType === 'OPTION' ? 'INR' : undefined,
                title,
                body,
              });
              void fireMobileTradeNotification({ title, body, tag: `CSIF:${nt.id}`, kind: nt.side, hindiText });
              fetch('/api/algos5/alerts/client-trade', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  dedupeKey: `CSIF:${nt.signalKey || nt.id}`,
                  kind: 'OPEN',
                  symbol: nt.symbol,
                  shortCode: label,
                  side: nt.side,
                  strategyLabel: `${nt.pairLabel} · ${nt.entryModel}`,
                  price: nt.entry,
                  stopLoss: nt.stopLoss,
                  target: nt.target1_2R,
                  title,
                  body,
                }),
              }).catch(() => {});
            }
          }
        }
      }

      // Auto Telegram & WhatsApp alerts for newly forming / confirmed setups (deduplicated per scan) with automatic chart PNG
      if (tgAutoNotify && tgBotToken.trim() && tgChatId.trim()) {
        const confirmed = allSetups.filter((s) => s.status === 'BUY' || s.status === 'SELL').slice(0, 5);
        if (confirmed.length > 0) {
          const lines = confirmed.map((s) => {
            const ocTxt = s.optionChainConfluence
              ? ` · NSE PCR ${s.optionChainConfluence.pcr} (${s.optionChainConfluence.oiBias}, MP ₹${s.optionChainConfluence.maxPain ?? '--'})`
              : '';
            const pf = (v: number | null | undefined) => formatAssetPrice(v, s.symbol, s.exchange, s.tickSize);
            return `<b>${s.status}</b> ${s.shortCode} (${s.pairLabel}) · ${s.entryModelMatched} · Score: ${s.setupScore}/100 (${s.setupTier})${ocTxt}\nEntry: ${pf(s.confirmedEntry ?? s.plannedEntry)} | SL: ${pf(s.stopLoss)} | T1(2R): ${pf(s.target1_2R)} | T2(3R): ${pf(s.target2_3R)}`;
          });
          const primaryBars = getEntryBarsForSetup(confirmed[0], intervalBars);
          const chartImageBase64 =
            primaryBars.length > 0 ? renderSetupChartDataUrl(confirmed[0], primaryBars) : undefined;
          sendTelegramAlert(
            `<b>CSIF CRT–SMC–ICT Fusion Confirmed Setups</b>\n\n${lines.join('\n\n')}`,
            true,
            { chartImageBase64 }
          );
        }
      }

      if (waAutoNotify && hasWaProviderCreds && normalizedWaPhone.length >= 10) {
        const candidates = allSetups.filter((s) =>
          waAlertScope === 'CONFIRMED_ONLY'
            ? s.status === 'BUY' || s.status === 'SELL'
            : s.status === 'BUY' || s.status === 'SELL' || s.status === 'FVG FORMED – RETEST PENDING'
        );
        const newlyFormed = candidates.filter((s) => {
          const key = `${s.id}|${s.status}|${s.confirmedEntry ?? s.plannedEntry ?? ''}`;
          return !sentWaKeysRef.current.has(key);
        }).slice(0, 5);

        if (newlyFormed.length > 0) {
          newlyFormed.forEach((s) => {
            const key = `${s.id}|${s.status}|${s.confirmedEntry ?? s.plannedEntry ?? ''}`;
            sentWaKeysRef.current.add(key);
          });
          const primaryBars = getEntryBarsForSetup(newlyFormed[0], intervalBars);
          const chartImageBase64 =
            primaryBars.length > 0 ? renderSetupChartDataUrl(newlyFormed[0], primaryBars) : undefined;
          const body = newlyFormed.map((s) => formatWhatsAppSetupText(s)).join('\n\n');
          sendWhatsAppAlert(`*Algos 5.0 CSIF Chart Alert*\n\n${body}`, true, { chartImageBase64 });
        }
      }
    } catch (err: any) {
      setScanError(err?.message || 'Scan failed while fetching market candles.');
    } finally {
      setIsScanning(false);
      setNextAutoScanIn(config.autoScanIntervalSec ?? 60);
    }
  }, [config, isScanning, marketHours.isOpen, marketHours.canExecuteLiveOrders, marketHours.status, tgAutoNotify, tgBotToken, tgChatId, sendTelegramAlert, waAutoNotify, hasWaProviderCreds, normalizedWaPhone, waAlertScope, formatWhatsAppSetupText, sendWhatsAppAlert, getEntryBarsForSetup]);

  // Dedicated Global 11 CSIF Fusion Scan (exact same Layer 1-3 CSIF engine across all 11 Global symbols)
  const runGlobalFusionScan = useCallback(async (forceRefresh = false) => {
    if (isScanningGlobal) return;
    setIsScanningGlobal(true);
    setGlobalScanError(null);
    try {
      const symbols = GLOBAL_11_UNIVERSE.map((u) => u.symbol);
      const selectedPairs = APPROVED_MTF_PAIRS.filter((p) => config.pairIds.includes(p.id));
      if (selectedPairs.length === 0) {
        setGlobalScanError('Kam se kam 1 Approved MTF Pair select karein.');
        setIsScanningGlobal(false);
        return;
      }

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
            const batchMap = await fetchFusionCandlesBatch(symbols, req.interval, req.range, forceRefresh);
            intervalBars[key] = batchMap;
          })
        );
      }

      const liveSnap = globalLiveTickerService.getSnapshot();
      for (const barsMap of Object.values(intervalBars)) {
        for (const [sym, bars] of Object.entries(barsMap)) {
          const tick = liveSnap[sym];
          if (tick?.price > 0 && bars.length > 0) {
            const last = bars[bars.length - 1];
            last.close = tick.price;
            if (tick.price > last.high) last.high = tick.price;
            if (tick.price < last.low) last.low = tick.price;
          }
        }
      }

      globalCachedBarsRef.current = {
        cacheKey: `GLOBAL_11|${config.dailyHistoryRange}|${config.pairIds.join(',')}`,
        intervalBars,
      };

      const allSetups: FusionScannerResult[] = [];
      for (const item of GLOBAL_11_UNIVERSE) {
        for (const pair of selectedPairs) {
          const crtKey = `${pair.crtInterval}|${pair.crtInterval === '1d' ? config.dailyHistoryRange : pair.crtRange}`;
          const entryKey = `${pair.entryInterval}|${pair.entryInterval === '1d' ? config.dailyHistoryRange : pair.entryRange}`;
          const crtBars = intervalBars[crtKey]?.[item.symbol] ?? [];
          const entryBars = intervalBars[entryKey]?.[item.symbol] ?? [];
          const res = analyzeSingleSymbolPair(item, pair, crtBars, entryBars, config);
          if (liveSnap[item.symbol]?.price > 0) {
            res.ltp = roundToTick(liveSnap[item.symbol].price, res.tickSize);
          }
          if (config.directionFilter === 'BULLISH' && res.direction === 'BEARISH') continue;
          if (config.directionFilter === 'BEARISH' && res.direction === 'BULLISH') continue;
          allSetups.push(res);
        }
      }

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
      allSetups.sort((a, b) => priority[a.status] - priority[b.status] || b.setupScore - a.setupScore);

      setGlobalResults(allSetups);
      const nowTime = new Date().toLocaleTimeString('en-IN', { hour12: false });
      setGlobalScannedAt(nowTime);
      setLiveTickAt(nowTime);

      allSetups.forEach((s) => {
        if (s.ltp > 0) lastPricesRef.current[s.symbol] = s.ltp;
      });

      setWatchlist((prev) => {
        if (prev.length === 0) return prev;
        const freshMap = new Map(allSetups.map((s) => [s.id, s]));
        return prev.map((w) => freshMap.get(w.id) ?? w);
      });

      // Update Global 24/7 open Paper Trades MTM & Target/SL simulation
      const globalLtpMap = new Map<string, number>();
      allSetups.forEach((s) => {
        if (s.ltp > 0) globalLtpMap.set(s.symbol, s.ltp);
      });
      setPaperTrades((prev) => {
        let changed = false;
        const nextTrades = prev.map((pt) => {
          if (pt.status !== 'OPEN' || !GLOBAL_11_SYMBOL_SET.has(pt.symbol)) return pt;
          const live = globalLtpMap.get(pt.symbol);
          if (!live) return pt;
          const ev = evaluateFusionTradeTick(pt, live);
          if (ev.changed) changed = true;
          return ev.trade;
        });
        return changed ? nextTrades : prev;
      });

      // Automatic 24/7 Paper Trading on High-Accuracy Global CSIF Setups (NO Stocks like NVDA)
      if (autoPaperEnabledRef.current) {
        const pairWeight = (pid: string) => (pid === 'DAILY_30M' ? 1 : pid === '4H_5M' ? 2 : 3);
        const eligible = allSetups
          .filter((s) => {
            if (isDisallowedStockSymbol(s.symbol, s.exchange)) return false;
            const isConfirmedReady = s.status === 'BUY' || s.status === 'SELL';
            const isMatch =
              autoPaperScopeRef.current === 'CONFIRMED_AND_READY'
                ? isConfirmedReady || s.status === 'FVG FORMED – RETEST PENDING'
                : isConfirmedReady;
            if (!isMatch) return false;
            if (isConfirmedReady) {
              if (!isAutoTradeQualitySetup(s)) return false;
            } else {
              if (s.setupScore < 85 || !s.moneyFlowAligned || !s.premiumDiscountAligned) return false;
            }
            const entry = s.confirmedEntry ?? s.plannedEntry;
            return Boolean(entry && s.stopLoss && s.target1_2R && s.target2_3R);
          })
          .sort((a, b) => pairWeight(a.pairId) - pairWeight(b.pairId) || b.setupScore - a.setupScore);
        if (eligible.length > 0) {
          const newlyOpened: FusionPaperTrade[] = [];
          setPaperTrades((prev) => {
            let next = [...prev];
            const nowMs = Date.now();
            for (const setup of eligible) {
              if (hasRecentSlCooldown(next, setup.symbol, nowMs)) continue;
              const plannedRaw = (setup.confirmedEntry ?? setup.plannedEntry) as number;
              const sl = setup.stopLoss as number;
              const side: 'BUY' | 'SELL' = setup.direction === 'BEARISH' ? 'SELL' : 'BUY';
              const dir = side === 'BUY' ? 1 : -1;
              let liveFill: number;
              if (setup.status === 'BUY' || setup.status === 'SELL') {
                const execCheck = isSetupFreshForExecution(setup, setup.ltp);
                if (!execCheck.valid) continue;
                liveFill = execCheck.liveEntry;
              } else {
                liveFill = setup.ltp > 0 ? roundToTick(setup.ltp, setup.tickSize) : roundToTick(plannedRaw, setup.tickSize);
                if (side === 'BUY' && (liveFill <= sl || liveFill >= (setup.target1_2R as number))) continue;
                if (side === 'SELL' && (liveFill >= sl || liveFill <= (setup.target1_2R as number))) continue;
                const plannedRisk = Math.max(setup.tickSize, Math.abs(plannedRaw - sl));
                if (Math.abs(liveFill - plannedRaw) > plannedRisk * 1.15) continue;
              }

              const entry = liveFill;
              const sigKey = `${setup.id}|${setup.direction}|${setup.confirmCandleTime ?? setup.m2Date}|${roundToTick(plannedRaw, setup.tickSize)}`;
              if (autoPaperKeysRef.current.has(sigKey)) continue;
              const corrGroup = getCorrelationGroup(setup.symbol);
              if (next.some((t) => t.status === 'OPEN' && (t.symbol === setup.symbol || getCorrelationGroup(t.symbol) === corrGroup))) continue;
              const openGlobals = next.filter((t) => t.status === 'OPEN' && GLOBAL_11_SYMBOL_SET.has(t.symbol));
              if (
                isCryptoBetaSymbol(setup.symbol) &&
                openGlobals.filter((t) => isCryptoBetaSymbol(t.symbol)).length >= 2
              ) {
                continue;
              }
              const newUsdBias = getUsdDirectionalBias(setup.symbol, side);
              if (newUsdBias !== null) {
                const openUsd = openGlobals.filter((t) => getUsdDirectionalBias(t.symbol, t.side) !== null);
                if (openUsd.length >= 2) continue;
                if (openUsd.some((t) => getUsdDirectionalBias(t.symbol, t.side) !== newUsdBias)) continue;
              }
              if (openGlobals.length >= 6) break;
              const riskPerUnit = Math.max(setup.tickSize, Math.abs(entry - sl));
              const t1 = roundToTick(entry + dir * riskPerUnit * 2, setup.tickSize);
              const t2 = roundToTick(entry + dir * riskPerUnit * 3, setup.tickSize);
              const rawQty = 200 / riskPerUnit;
              const qty = Number(Math.max(0.001, rawQty).toFixed(setup.ltp < 10 ? 0 : 4));
              const matchedModel: CoreEntryZoneModel =
                setup.entryModelMatched === 'NONE' ? 'FVG' : setup.entryModelMatched;
              const trade: FusionPaperTrade = {
                id: `PT-AUTO-${Date.now()}-${setup.shortCode}-${setup.pairId}`,
                symbol: setup.symbol,
                shortCode: setup.shortCode,
                pairId: setup.pairId,
                pairLabel: setup.pairLabel,
                side,
                instrumentType: 'FUTURES',
                entryModel: matchedModel,
                entry,
                stopLoss: sl,
                initialStopLoss: sl,
                peakPrice: entry,
                trailingStage: 'NONE',
                trailingSlActive: false,
                target1_2R: t1,
                target2_3R: t2,
                quantity: qty,
                ltp: entry,
                status: 'OPEN',
                realizedPnl: 0,
                rMultiple: 0,
                openedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
                autoExecuted: true,
                signalKey: sigKey,
              };
              autoPaperKeysRef.current.add(sigKey);
              newlyOpened.push(trade);
              next = [trade, ...next];
            }
            if (newlyOpened.length > 0) {
              try {
                localStorage.setItem(
                  AUTO_PAPER_KEYS_STORAGE_KEY,
                  JSON.stringify(Array.from(autoPaperKeysRef.current).slice(-300))
                );
              } catch {}
            }
            return newlyOpened.length > 0 ? next.slice(0, 120) : prev;
          });
          if (newlyOpened.length > 0) {
            setPaperNotice(
              `Global Auto Paper Executed (${newlyOpened.length}): ${newlyOpened.map((t) => `${t.side} ${t.shortCode} @ ${t.entry}`).join(', ')}`
            );
            for (const nt of newlyOpened) {
              const title = `NEW GLOBAL TRADE: ${nt.side} ${nt.shortCode}`;
              const body = `${nt.pairLabel} (${nt.entryModel})\nEntry: ${nt.entry} | SL: ${nt.stopLoss} | T1(2R): ${nt.target1_2R}`;
              const hindiText = buildHindiAlertSpeech({
                eventType: 'OPEN',
                symbol: nt.symbol,
                shortCode: nt.shortCode,
                side: nt.side,
                strategyLabel: `${nt.pairLabel} · ${nt.entryModel}`,
                price: nt.entry,
                stopLoss: nt.stopLoss,
                target: nt.target1_2R,
                currency: 'USD',
                title,
                body,
              });
              void fireMobileTradeNotification({ title, body, tag: `CSIFG:${nt.id}`, kind: nt.side, hindiText });
              fetch('/api/algos5/alerts/client-trade', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  dedupeKey: `CSIFG:${nt.signalKey || nt.id}`,
                  kind: 'OPEN',
                  symbol: nt.symbol,
                  shortCode: nt.shortCode,
                  side: nt.side,
                  strategyLabel: `${nt.pairLabel} · ${nt.entryModel}`,
                  price: nt.entry,
                  stopLoss: nt.stopLoss,
                  target: nt.target1_2R,
                  title,
                  body,
                }),
              }).catch(() => {});
            }
          }
        }
      }
    } catch (err: any) {
      setGlobalScanError(err?.message || 'Global 11 scan failed.');
    } finally {
      setIsScanningGlobal(false);
    }
  }, [config, isScanningGlobal]);

  useEffect(() => {
    resultsRef.current = results;
  }, [results]);

  useEffect(() => {
    globalResultsRef.current = globalResults;
  }, [globalResults]);

  useEffect(() => {
    watchlistRef.current = watchlist;
  }, [watchlist]);

  useEffect(() => {
    paperTradesRef.current = paperTrades;
    window.dispatchEvent(new CustomEvent('csif-fusion-snapshot-updated'));
  }, [paperTrades]);

  // Cross-terminal deep-link listener from Unified Command Desk (CSIF removed; routes to paper/orderflow/alerts)
  useEffect(() => {
    const onNavigate = (e: Event) => {
      const detail = (e as CustomEvent<{ tab?: string; setupId?: string }>).detail;
      if (!detail) return;
      if (detail.tab === 'orderflow' || detail.tab === 'alerts' || detail.tab === 'paper') {
        setActiveTab(detail.tab);
      } else if (detail.tab) {
        setActiveTab('paper');
      }
    };
    window.addEventListener('smc-scanner5-navigate', onNavigate);
    return () => window.removeEventListener('smc-scanner5-navigate', onNavigate);
  }, []);

  // Real-time sub-second WebSocket (Binance Futures / Bybit) + 2s Polling Stream for Global 11 Symbols
  useEffect(() => {
    let throttleTimer: number | null = null;
    let lastAppliedMs = 0;

    const applyGlobalTicks = (ticks: Record<string, GlobalLiveTick>) => {
      setGlobalLiveTicks(ticks);
      const tickUpdates: Record<string, { dir: 'UP' | 'DOWN' | 'FLAT'; changePct?: number }> = {};
      let anyPrice = false;
      for (const [sym, t] of Object.entries(ticks)) {
        if (!t || t.price <= 0) continue;
        anyPrice = true;
        lastPricesRef.current[sym] = t.price;
        tickUpdates[sym] = { dir: t.direction, changePct: t.changePercent };
      }
      if (!anyPrice) return;

      const patchRowsAndBars = () => {
        lastAppliedMs = Date.now();
        setLtpTicks((prev) => ({ ...prev, ...tickUpdates }));
        setLiveTickAt(new Date().toLocaleTimeString('en-IN', { hour12: false }));

        for (const cacheHolder of [cachedBarsRef.current, globalCachedBarsRef.current]) {
          if (!cacheHolder) continue;
          for (const barsMap of Object.values(cacheHolder.intervalBars)) {
            for (const [sym, bars] of Object.entries(barsMap)) {
              const live = ticks[sym]?.price;
              if (live && live > 0 && bars.length > 0) {
                const last = bars[bars.length - 1];
                last.close = live;
                if (live > last.high) last.high = live;
                if (live < last.low) last.low = live;
              }
            }
          }
        }

        setGlobalResults((prev) => {
          if (prev.length === 0) return prev;
          let changed = false;
          const next = prev.map((row) => {
            const live = ticks[row.symbol]?.price;
            if (!live || live <= 0) return row;
            const nextLtp = roundToTick(live, row.tickSize);
            if (nextLtp === row.ltp) return row;
            changed = true;
            return { ...row, ltp: nextLtp };
          });
          return changed ? next : prev;
        });

        setResults((prev) => {
          if (prev.length === 0) return prev;
          let changed = false;
          const next = prev.map((row) => {
            const live = ticks[row.symbol]?.price;
            if (!live || live <= 0) return row;
            const nextLtp = roundToTick(live, row.tickSize);
            if (nextLtp === row.ltp) return row;
            changed = true;
            return { ...row, ltp: nextLtp };
          });
          return changed ? next : prev;
        });

        setSelectedSetup((prev) => {
          if (!prev) return prev;
          const live = ticks[prev.symbol]?.price;
          if (!live || live <= 0) return prev;
          const nextLtp = roundToTick(live, prev.tickSize);
          return nextLtp === prev.ltp ? prev : { ...prev, ltp: nextLtp };
        });

        setWatchlist((prev) => {
          if (prev.length === 0) return prev;
          let changed = false;
          const next = prev.map((w) => {
            const live = ticks[w.symbol]?.price;
            if (!live || live <= 0) return w;
            const nextLtp = roundToTick(live, w.tickSize);
            if (nextLtp === w.ltp) return w;
            changed = true;
            return { ...w, ltp: nextLtp };
          });
          return changed ? next : prev;
        });

        setPaperTrades((prev) => {
          if (!prev.some((pt) => pt.status === 'OPEN' && GLOBAL_11_SYMBOL_SET.has(pt.symbol))) return prev;
          let changed = false;
          const next = prev.map((pt) => {
            if (pt.status !== 'OPEN' || !GLOBAL_11_SYMBOL_SET.has(pt.symbol)) return pt;
            const live = ticks[pt.symbol]?.price;
            if (!live || live <= 0) return pt;
            const ev = evaluateFusionTradeTick(pt, live);
            if (ev.changed) changed = true;
            return ev.trade;
          });
          return changed ? next : prev;
        });
      };

      const elapsed = Date.now() - lastAppliedMs;
      if (elapsed >= 300) {
        patchRowsAndBars();
      } else if (throttleTimer === null) {
        throttleTimer = window.setTimeout(() => {
          throttleTimer = null;
          patchRowsAndBars();
        }, 300 - elapsed);
      }
    };

    const unsub = globalLiveTickerService.subscribe(applyGlobalTicks);
    return () => {
      unsub();
      if (throttleTimer !== null) window.clearTimeout(throttleTimer);
    };
  }, []);

  // Continuous 4s live LTP streaming (/api/quotes/batch) for Scanner table, Inspector, Chart, Watchlist & Paper Trades
  const refreshLiveQuotes = useCallback(async () => {
    const symSet = new Set<string>();
    resultsRef.current.forEach((r) => symSet.add(r.symbol));
    watchlistRef.current.forEach((w) => symSet.add(w.symbol));
    paperTradesRef.current.forEach((pt) => {
      if (pt.status === 'OPEN') symSet.add(pt.symbol);
    });
    daemonStateSyncRef.current.positions.forEach((dp) => {
      if (dp.status === 'OPEN') symSet.add(dp.symbol);
    });
    daemonStateSyncRef.current.globalTrades.forEach((dt) => {
      if (dt.status === 'OPEN') symSet.add(dt.symbol);
    });
    const symbols = Array.from(symSet);
    if (symbols.length === 0) return;

    const mergedQuotes: Record<
      string,
      { price: number; change: number; changePercent: number }
    > = {};

    const dhanCfg = dhanService.getConfig();
    const quoteHeaders: Record<string, string> = { 'Content-Type': 'application/json' };
    if (dhanCfg?.accessToken && dhanCfg?.clientId) {
      quoteHeaders['access-token'] = dhanCfg.accessToken;
      quoteHeaders['client-id'] = dhanCfg.clientId;
    }

    let detectedSource: 'DHAN_LIVE' | 'MULTI_SITE_LIVE' | 'YAHOO_LIVE' = 'MULTI_SITE_LIVE';

    for (let i = 0; i < symbols.length; i += 45) {
      const chunk = symbols.slice(i, i + 45);
      try {
        const resp = await fetch('/api/quotes/batch', {
          method: 'POST',
          headers: quoteHeaders,
          body: JSON.stringify({ symbols: chunk }),
        });
        if (!resp.ok) continue;
        const json = await resp.json();
        if (json?.feedSource === 'DHAN_LIVE') detectedSource = 'DHAN_LIVE';
        else if (json?.feedSource === 'MULTI_SITE_LIVE' && detectedSource !== 'DHAN_LIVE') detectedSource = 'MULTI_SITE_LIVE';
        else if (json?.feedSource === 'YAHOO_LIVE' && detectedSource !== 'DHAN_LIVE') detectedSource = 'YAHOO_LIVE';
        if (json?.quotes && typeof json.quotes === 'object') {
          Object.assign(mergedQuotes, json.quotes);
        }
      } catch {
        // Skip failed tick quietly and retry next interval
      }
    }

    if (Object.keys(mergedQuotes).length === 0) return;

    const nextTicks: Record<string, { dir: 'UP' | 'DOWN' | 'FLAT'; changePct?: number }> = {};
    const nextLivePrices: Record<string, number> = {};
    for (const [sym, q] of Object.entries(mergedQuotes)) {
      if (!q || typeof q.price !== 'number' || q.price <= 0) continue;
      const prev = lastPricesRef.current[sym];
      const dir: 'UP' | 'DOWN' | 'FLAT' =
        prev !== undefined
          ? q.price > prev
            ? 'UP'
            : q.price < prev
            ? 'DOWN'
            : 'FLAT'
          : 'FLAT';
      lastPricesRef.current[sym] = q.price;
      nextLivePrices[sym] = q.price;
      nextTicks[sym] = { dir, changePct: q.changePercent };
    }

    // Update last bar close in cachedBarsRef so Inspector Candlestick Chart moves live
    const cached = cachedBarsRef.current;
    if (cached) {
      for (const barsMap of Object.values(cached.intervalBars)) {
        for (const [sym, bars] of Object.entries(barsMap)) {
          const live = mergedQuotes[sym]?.price;
          if (live && live > 0 && bars.length > 0) {
            const last = bars[bars.length - 1];
            last.close = live;
            if (live > last.high) last.high = live;
            if (live < last.low) last.low = live;
          }
        }
      }
    }

    setLivePricesMap((prev) => ({ ...prev, ...nextLivePrices }));
    setLtpTicks((prev) => ({ ...prev, ...nextTicks }));
    setLiveFeedSource(detectedSource);
    setLiveTickAt(new Date().toLocaleTimeString('en-IN', { hour12: false }));

    setResults((prev) =>
      prev.map((row) => {
        const live = mergedQuotes[row.symbol]?.price;
        if (!live || live <= 0) return row;
        const nextLtp = roundToTick(live, row.tickSize);
        if (nextLtp === row.ltp) return row;
        return { ...row, ltp: nextLtp };
      })
    );

    setSelectedSetup((prev) => {
      if (!prev) return prev;
      const live = mergedQuotes[prev.symbol]?.price;
      if (!live || live <= 0) return prev;
      const nextLtp = roundToTick(live, prev.tickSize);
      return {
        ...prev,
        ltp: nextLtp,
        optionChainConfluence: prev.optionChainConfluence
          ? { ...prev.optionChainConfluence, spotPrice: nextLtp }
          : prev.optionChainConfluence,
      };
    });

    setWatchlist((prev) =>
      prev.map((w) => {
        const live = mergedQuotes[w.symbol]?.price;
        if (!live || live <= 0) return w;
        const nextLtp = roundToTick(live, w.tickSize);
        return nextLtp === w.ltp ? w : { ...w, ltp: nextLtp };
      })
    );

    setPaperTrades((prev) => {
      if (!prev.some((pt) => pt.status === 'OPEN')) return prev;
      let changed = false;
      const next = prev.map((pt) => {
        if (pt.status !== 'OPEN') return pt;
        const ptGlobal = GLOBAL_11_SYMBOL_SET.has(pt.symbol);
        const isOption = pt.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(pt.optionSymbol || pt.shortCode || '');
        const isMcx = !isOption && (pt.symbol.endsWith('=F') || pt.symbol.includes('GOLD') || pt.symbol.includes('SILVER') || pt.symbol.includes('CRUDE'));
        if (!ptGlobal && !(isMcx ? isMcxMarketOpenIst() : marketHours.isOpen)) return pt;
        const spotLive = mergedQuotes[pt.symbol]?.price;
        let live = pt.ltp;
        if (isOption) {
          if (spotLive && spotLive > 0 && pt.spotAtEntry && pt.spotAtEntry > 0 && Math.abs(spotLive - pt.spotAtEntry) / pt.spotAtEntry <= 0.04) {
            const deltaMove = (spotLive - pt.spotAtEntry) * (pt.optionType === 'PE' ? -1 : 1) * (pt.delta ?? 0.58);
            live = Math.max(0.05, roundToTick(pt.entry + deltaMove, 0.05));
          }
        } else if (spotLive && spotLive > 0) {
          live = spotLive;
        }
        if (!live || live <= 0) return pt;
        const risk = getAnchorRisk(pt.entry, pt.stopLoss, pt.initialStopLoss, ptGlobal ? 0.00001 : 0.05);
        const dir = pt.side === 'BUY' ? 1 : -1;
        const pnl = Number(((live - pt.entry) * pt.quantity * dir).toFixed(2));
        const rMult = Number((((live - pt.entry) * dir) / risk).toFixed(2));
        if (!ptGlobal && !isMcx && marketHours.status === 'AUTO_SQUARE_OFF') {
          changed = true;
          return {
            ...pt,
            ltp: live,
            status: 'SQUARED_OFF' as const,
            realizedPnl: pnl,
            rMultiple: rMult,
            closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
          };
        }
        const ev = evaluateFusionTradeTick(pt, live);
        if (ev.changed) changed = true;
        return ev.trade;
      });
      return changed ? next : prev;
    });
  }, [marketHours.isOpen, marketHours.status]);

  useEffect(() => {
    const ms = marketHours.isOpen ? 8000 : 15000;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        refreshLiveQuotes();
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [marketHours.isOpen, refreshLiveQuotes]);

  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        refreshLiveQuotes();
      }
    };
    const onBrokerChange = () => {
      refreshLiveQuotes();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('smc-broker-change', onBrokerChange);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('smc-broker-change', onBrokerChange);
    };
  }, [refreshLiveQuotes]);

  // Sync DOM target symbol & direction when user inspects a setup
  useEffect(() => {
    if (!selectedSetup) return;
    const canonical = resolveOptionChainCanonical(selectedSetup.symbol);
    if (canonical) {
      setDomSymbol(canonical);
      setDomDirection(selectedSetup.direction);
    } else {
      const bars = getEntryBarsForSetup(selectedSetup);
      setOrderFlowData(
        analyzeCandleOrderFlow(
          selectedSetup.symbol,
          selectedSetup.shortCode,
          bars,
          selectedSetup.direction
        )
      );
    }
  }, [selectedSetup?.id, selectedSetup?.direction, getEntryBarsForSetup]);

  const fetchLiveOrderFlow = useCallback(
    async (targetSym: string, direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL', force = false) => {
      const clean = targetSym.trim().toUpperCase();
      if (!clean) return;
      setIsLoadingDom(true);
      try {
        const dhanCfg = dhanService.getConfig();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (dhanCfg?.accessToken && dhanCfg?.clientId) {
          headers['access-token'] = dhanCfg.accessToken;
          headers['client-id'] = dhanCfg.clientId;
        }
        const resp = await fetch('/api/option-chain', {
          method: 'POST',
          headers,
          body: JSON.stringify({ symbol: clean, force }),
        });
        if (!resp.ok) return;
        const json = (await resp.json()) as OptionBookPayload;
        if (json && json.source !== 'UNAVAILABLE' && Array.isArray(json.rows) && json.rows.length > 0) {
          if (prevBookRef.current && prevBookRef.current.symbol !== json.symbol) {
            refillMapRef.current = {};
          }
          const { analysis, nextRefills } = analyzeExchangeOrderFlow(
            json,
            prevBookRef.current,
            refillMapRef.current,
            direction
          );
          prevBookRef.current = json;
          refillMapRef.current = nextRefills;
          setOrderFlowData(analysis);
        } else if (domBarsRef.current.length > 0) {
          setOrderFlowData(
            analyzeCandleOrderFlow(
              getDomYahooSymbol(clean),
              clean,
              domBarsRef.current,
              direction
            )
          );
        }
      } catch {
        // Keep last valid order flow snapshot on transient network hiccup
      } finally {
        setIsLoadingDom(false);
      }
    },
    []
  );

  // Poll Exchange Order Book Depth every 6s when viewing DOM tab or inspecting an F&O setup
  useEffect(() => {
    const shouldPoll = activeTab === 'orderflow' || Boolean(selectedSetup);
    if (!shouldPoll) return;
    if (selectedSetup && !resolveOptionChainCanonical(selectedSetup.symbol) && activeTab !== 'orderflow') {
      return;
    }
    fetchLiveOrderFlow(domSymbol, domDirection, false);
    const ms = marketHours.isOpen ? 6000 : 20000;
    const timer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchLiveOrderFlow(domSymbol, domDirection, false);
      }
    }, ms);
    return () => window.clearInterval(timer);
  }, [activeTab, selectedSetup?.id, domSymbol, domDirection, marketHours.isOpen, fetchLiveOrderFlow]);

  // Keep synchronized 5m candlesticks ready for the Split Limit-Ladder + Candlestick Chart
  useEffect(() => {
    if (activeTab !== 'orderflow') return;
    const yahooSym = getDomYahooSymbol(domSymbol);
    const cached = cachedBarsRef.current?.intervalBars;
    const cached5m = cached?.['5m|5d']?.[yahooSym] ?? cached?.['5m|10d']?.[yahooSym];
    if (cached5m && cached5m.length > 0) {
      const slice = cached5m.slice(-40);
      domBarsRef.current = slice;
      setDomBars(slice);
      return;
    }

    let cancelled = false;
    fetchFusionCandlesBatch([yahooSym], '5m', '5d', false)
      .then((batch) => {
        if (cancelled) return;
        const bars = (batch?.[yahooSym] ?? []).slice(-40);
        if (bars.length > 0) {
          domBarsRef.current = bars;
          setDomBars(bars);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeTab, domSymbol]);

  // Keep the latest candlestick close synced to live DOM Spot price
  useEffect(() => {
    if (activeTab !== 'orderflow' || !orderFlowData?.spotPrice || orderFlowData.spotPrice <= 0) return;
    setDomBars((prev) => {
      if (prev.length === 0) return prev;
      const copy = [...prev];
      const last = { ...copy[copy.length - 1] };
      const spot = orderFlowData.spotPrice;
      last.close = spot;
      if (spot > last.high) last.high = spot;
      if (spot < last.low) last.low = spot;
      copy[copy.length - 1] = last;
      domBarsRef.current = copy;
      return copy;
    });
  }, [activeTab, orderFlowData?.spotPrice, orderFlowData?.updatedAt]);



  // On-demand NSE Option Chain fetch when inspecting an NSE/BSE F&O stock not yet cached
  useEffect(() => {
    if (!selectedSetup) return;
    const canonical = resolveOptionChainCanonical(selectedSetup.symbol);
    if (!canonical || canonical === 'BANKEX') return;
    if (optionChainMapRef.current[canonical]) return;

    let cancelled = false;
    fetchOptionChainSummaries([selectedSetup.symbol]).then((fetched) => {
      if (cancelled) return;
      const raw = fetched[canonical];
      if (!raw) return;
      const merged = { ...optionChainMapRef.current, ...fetched };
      optionChainMapRef.current = merged;
      setOptionChainMap(merged);
      setResults((prev) =>
        prev.map((row) =>
          resolveOptionChainCanonical(row.symbol) === canonical
            ? {
                ...row,
                optionChainConfluence: evaluateOptionChainConfluence(raw, row.direction),
              }
            : row
        )
      );
      setSelectedSetup((cur) =>
        cur && resolveOptionChainCanonical(cur.symbol) === canonical
          ? {
              ...cur,
              optionChainConfluence: evaluateOptionChainConfluence(raw, cur.direction),
            }
          : cur
      );
    });
    return () => {
      cancelled = true;
    };
  }, [selectedSetup]);

  const handleRunBacktest = async () => {
    if (isBacktesting) return;
    setIsBacktesting(true);
    setBacktestError(null);
    try {
      const items =
        config.universe === 'GLOBAL_11'
          ? GLOBAL_11_UNIVERSE
          : getUniverseItems(config.universe);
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

  // Paper trade helper (India = F&O Index Options CE/PE ONLY; Global = Futures/Perps ONLY)
  const openPaperTrade = async (setup: FusionScannerResult) => {
    if (isDisallowedStockSymbol(setup.symbol, setup.exchange)) {
      setPaperNotice('Stocks Disabled: Kisi bhi individual stock me trade add nahi hoga. Sirf F&O Index Options aur Global Futures allowed hain.');
      return;
    }
    const isGlobal = isGlobalSymbol(setup.symbol, setup.exchange);
    if (!isGlobal && !marketHours.isOpen) {
      setPaperNotice(
        `Market Band Hai (${marketHours.statusText}): Indian Option Paper Trading sirf trading hours (09:15 AM – 03:15 PM IST) me open hoti hai. Global Futures 24/7 active hain.`
      );
      return;
    }
    const plannedEntry = setup.confirmedEntry ?? setup.plannedEntry;
    if (!plannedEntry || !setup.stopLoss || !setup.target1_2R || !setup.target2_3R) {
      setPaperNotice('FVG/IFVG Entry, SL aur Targets banne ke baad hi Paper Trade open kar sakte hain.');
      return;
    }
    const rawSide: 'BUY' | 'SELL' = setup.direction === 'BEARISH' ? 'SELL' : 'BUY';
    const liveSpot = setup.ltp > 0 ? roundToTick(setup.ltp, setup.tickSize) : roundToTick(plannedEntry, setup.tickSize);
    if ((rawSide === 'BUY' && liveSpot <= setup.stopLoss) || (rawSide === 'SELL' && liveSpot >= setup.stopLoss)) {
      setPaperNotice('Live price already Stop Loss level ke paar hai — trade invalid hai.');
      return;
    }
    const matchedModel: CoreEntryZoneModel =
      setup.entryModelMatched === 'NONE' ? 'FVG' : setup.entryModelMatched;

    if (!isGlobal) {
      const riskBudget = Math.max(1500, paperCapital * 0.015);
      const opt = await resolveBrowserOptionContract(setup, liveSpot, setup.stopLoss, riskBudget);
      if (!opt.ok || !opt.optEntry || !opt.optStop || !opt.optTarget1 || !opt.optTarget2 || !opt.quantity) {
        setPaperNotice(opt.reason || 'Option contract resolve nahi ho paya.');
        return;
      }
      const newTrade: FusionPaperTrade = {
        id: `PT-${Date.now()}-${setup.shortCode}`,
        symbol: setup.symbol,
        shortCode: opt.optionSymbol || setup.shortCode,
        pairId: setup.pairId,
        pairLabel: setup.pairLabel,
        side: 'BUY',
        instrumentType: 'OPTION',
        underlyingSymbol: setup.symbol,
        optionSymbol: opt.optionSymbol,
        optionType: opt.optionType,
        strike: opt.strike,
        expiry: opt.expiry,
        lotSize: opt.lotSize,
        lots: opt.lots,
        spotAtEntry: opt.spotAtEntry,
        delta: opt.delta,
        entryModel: matchedModel,
        entry: opt.optEntry,
        stopLoss: opt.optStop,
        initialStopLoss: opt.optStop,
        peakPrice: opt.optEntry,
        trailingStage: 'NONE',
        trailingSlActive: false,
        target1_2R: opt.optTarget1,
        target2_3R: opt.optTarget2,
        quantity: opt.quantity,
        ltp: opt.optEntry,
        status: 'OPEN',
        realizedPnl: 0,
        rMultiple: 0,
        openedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
      };
      setPaperTrades((prev) => [newTrade, ...prev]);
      setPaperNotice(
        `Option Paper Trade recorded (${opt.lots} Lot · ${opt.quantity} Qty): BUY ${opt.optionSymbol} @ ₹${opt.optEntry} (SL ₹${opt.optStop} | T1 ₹${opt.optTarget1})`
      );
      setActiveTab('paper');
      return;
    }

    const dir = rawSide === 'BUY' ? 1 : -1;
    const riskPerUnit = Math.max(setup.tickSize, Math.abs(liveSpot - setup.stopLoss));
    const qty = Number(Math.max(0.001, 200 / riskPerUnit).toFixed(setup.ltp < 10 ? 0 : 4));

    const newTrade: FusionPaperTrade = {
      id: `PT-${Date.now()}-${setup.shortCode}`,
      symbol: setup.symbol,
      shortCode: setup.shortCode,
      pairId: setup.pairId,
      pairLabel: setup.pairLabel,
      side: rawSide,
      instrumentType: 'FUTURES',
      entryModel: matchedModel,
      entry: liveSpot,
      stopLoss: setup.stopLoss,
      initialStopLoss: setup.stopLoss,
      peakPrice: liveSpot,
      trailingStage: 'NONE',
      trailingSlActive: false,
      target1_2R: roundToTick(liveSpot + dir * riskPerUnit * 2, setup.tickSize),
      target2_3R: roundToTick(liveSpot + dir * riskPerUnit * 3, setup.tickSize),
      quantity: qty,
      ltp: liveSpot,
      status: 'OPEN',
      realizedPnl: 0,
      rMultiple: 0,
      openedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }),
    };
    setPaperTrades((prev) => [newTrade, ...prev]);
    setPaperNotice(
      `Futures Paper Trade recorded (Research Only): ${rawSide} ${qty} ${setup.shortCode} @ ${formatAssetPrice(newTrade.entry, setup.symbol, setup.exchange, setup.tickSize)}`
    );
    setActiveTab('paper');
  };

  const closePaperTrade = async (id: string) => {
    if (id.startsWith('PT-24X7-')) {
      try {
        await fetch('/api/algos5/daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ closeGlobalTradeId: id }),
        });
        fetchDaemonBook();
        window.dispatchEvent(new Event('csif-fusion-snapshot-updated'));
      } catch {}
      return;
    }
    if (id.startsWith('DMN-')) {
      try {
        await fetch('/api/algos5/daemon/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ closePositionId: id }),
        });
        fetchDaemonBook();
        window.dispatchEvent(new Event('csif-fusion-snapshot-updated'));
      } catch {}
      return;
    }
    setPaperTrades((prev) =>
      prev.map((t) =>
        t.id === id && t.status === 'OPEN'
          ? { ...t, status: 'SQUARED_OFF', closedAt: new Date().toLocaleTimeString('en-IN', { hour12: false }) }
          : t
      )
    );
  };

  // Merge local browser CSIF paper trades + 24/7 Server Daemon Global Futures & India Option trades
  const combinedPositions = useMemo(() => {
    const seen = new Set<string>();
    const merged: Array<FusionPaperTrade & { sourceTag: '24/7 SERVER' | 'AUTO/LOCAL'; isIndiaAsset: boolean }> = [];

    for (const pt of paperTrades) {
      const key = pt.signalKey || pt.id;
      seen.add(key);
      const isGlobal = GLOBAL_11_SYMBOL_SET.has(pt.symbol);
      const isOption = pt.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(pt.optionSymbol || pt.shortCode || '');
      let patched = pt;
      if (pt.status === 'OPEN') {
        const spotLive = isGlobal
          ? (globalLiveTicks[pt.symbol]?.price || livePricesMap[pt.symbol] || pt.ltp)
          : livePricesMap[pt.symbol];
        let live = pt.ltp;
        if (isOption) {
          if (spotLive && spotLive > 0 && pt.spotAtEntry && pt.spotAtEntry > 0 && Math.abs(spotLive - pt.spotAtEntry) / pt.spotAtEntry <= 0.04) {
            const deltaMove = (spotLive - pt.spotAtEntry) * (pt.optionType === 'PE' ? -1 : 1) * (pt.delta ?? 0.58);
            live = Math.max(0.05, roundToTick(pt.entry + deltaMove, 0.05));
          }
        } else if (spotLive && spotLive > 0) {
          live = spotLive;
        }
        if (live && live > 0 && live !== pt.ltp) {
          const risk = getAnchorRisk(pt.entry, pt.stopLoss, pt.initialStopLoss, isGlobal ? 0.00001 : 0.05);
          const dir = pt.side === 'BUY' ? 1 : -1;
          patched = {
            ...pt,
            ltp: live,
            realizedPnl: Number(((live - pt.entry) * pt.quantity * dir).toFixed(2)),
            rMultiple: Number((((live - pt.entry) * dir) / risk).toFixed(2)),
          };
        }
      }
      merged.push({
        ...patched,
        shortCode: isOption ? (pt.optionSymbol || pt.shortCode) : pt.shortCode,
        sourceTag: 'AUTO/LOCAL',
        isIndiaAsset: !isGlobal,
      });
    }

    for (const dt of daemonStateSync.globalTrades) {
      const key = dt.signalKey || dt.id;
      if (seen.has(key) || merged.some((m) => m.id === dt.id)) continue;
      seen.add(key);
      let patchedDt = dt;
      if (dt.status === 'OPEN') {
        const live = globalLiveTicks[dt.symbol]?.price || livePricesMap[dt.symbol] || dt.ltp;
        if (live && live > 0) {
          const risk = getAnchorRisk(dt.entry, dt.stopLoss, dt.initialStopLoss, 0.00001);
          const dir = dt.side === 'BUY' ? 1 : -1;
          patchedDt = {
            ...dt,
            ltp: live,
            realizedPnl: Number(((live - dt.entry) * dt.quantity * dir).toFixed(2)),
            rMultiple: Number((((live - dt.entry) * dir) / risk).toFixed(2)),
          };
        }
      }
      merged.push({
        ...patchedDt,
        instrumentType: dt.instrumentType || 'FUTURES',
        sourceTag: '24/7 SERVER',
        isIndiaAsset: false,
      });
    }

    for (const dp of daemonStateSync.positions) {
      if (merged.some((m) => m.id === dp.id)) continue;
      const isOption = dp.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(dp.optionSymbol || dp.shortCode || '');
      const dir = dp.side === 'BUY' ? 1 : -1;
      const liveLtp =
        dp.status === 'OPEN'
          ? (isOption
              ? (dp.ltp && dp.ltp > 0 ? dp.ltp : dp.peakPrice && dp.peakPrice > 0 ? dp.peakPrice : dp.entry)
              : (livePricesMap[dp.symbol] && livePricesMap[dp.symbol] > 0
                  ? livePricesMap[dp.symbol]
                  : dp.ltp && dp.ltp > 0
                  ? dp.ltp
                  : dp.peakPrice && dp.peakPrice > 0
                  ? dp.peakPrice
                  : dp.entry))
          : (dp.exitPrice ?? dp.ltp ?? dp.entry);
      const pnl =
        dp.status === 'OPEN'
          ? Number(((liveLtp - dp.entry) * dp.quantity * dir).toFixed(2))
          : Number((dp.realizedPnl ?? ((liveLtp - dp.entry) * dp.quantity * dir)).toFixed(2));
      const anchorRisk = getAnchorRisk(dp.entry, dp.stop, dp.initialStop, 0.05);
      const dpR =
        dp.status === 'OPEN'
          ? Number((((liveLtp - dp.entry) * dir) / anchorRisk).toFixed(2))
          : Number((pnl / Math.max(1, dp.quantity * anchorRisk)).toFixed(2));
      merged.push({
        id: dp.id,
        symbol: dp.symbol,
        shortCode: isOption ? (dp.optionSymbol || dp.shortCode) : dp.shortCode,
        pairId: 'DAILY_30M',
        pairLabel: dp.strategyCode || (isOption ? 'India Option Daemon' : 'NSE Daemon'),
        side: dp.side,
        instrumentType: dp.instrumentType,
        underlyingSymbol: dp.underlyingSymbol,
        optionSymbol: dp.optionSymbol,
        optionType: dp.optionType,
        strike: dp.strike,
        expiry: dp.expiry,
        lotSize: dp.lotSize,
        lots: dp.lots,
        spotAtEntry: dp.spotAtEntry,
        delta: dp.delta,
        entryModel: 'FVG',
        entry: dp.entry,
        stopLoss: dp.stop,
        initialStopLoss: dp.initialStop,
        peakPrice: dp.peakPrice,
        trailingStage: dp.trailingStage,
        trailingSlActive: dp.trailingSlActive,
        target1_2R: dp.target,
        target2_3R: dp.target,
        quantity: dp.quantity,
        ltp: liveLtp,
        status: dp.status === 'TARGET_HIT' ? 'T2_3R_HIT' : dp.status,
        realizedPnl: pnl,
        rMultiple: Number.isFinite(dpR) ? dpR : 0,
        openedAt: dp.recordedAt,
        autoExecuted: true,
        sourceTag: '24/7 SERVER',
        isIndiaAsset: true,
      });
    }

    return merged.sort((a, b) => {
      const ao = a.status === 'OPEN' ? 0 : 1;
      const bo = b.status === 'OPEN' ? 0 : 1;
      return ao - bo;
    });
  }, [paperTrades, daemonStateSync, livePricesMap, globalLiveTicks]);

  const filteredPositions = useMemo(() => {
    return combinedPositions.filter((pt) => {
      if (paperRegionFilter === 'INDIA' && !pt.isIndiaAsset) return false;
      if (paperRegionFilter === 'GLOBAL' && pt.isIndiaAsset) return false;
      if (paperStatusFilter === 'OPEN' && pt.status !== 'OPEN') return false;
      if (paperStatusFilter === 'CLOSED' && pt.status === 'OPEN') return false;
      return true;
    });
  }, [combinedPositions, paperRegionFilter, paperStatusFilter]);

  const filterRows = useCallback(
    (source: FusionScannerResult[]) => {
      const q = searchQuery.trim().toLowerCase();
      return source.filter((r) => {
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
        if (
          q &&
          !r.shortCode.toLowerCase().includes(q) &&
          !r.symbol.toLowerCase().includes(q) &&
          !r.name.toLowerCase().includes(q)
        ) {
          return false;
        }
        return true;
      });
    },
    [config.showOnlyActiveOrConfirmed, pairFilter, statusFilter, tierFilter, searchQuery]
  );

  const filteredResults = useMemo(() => filterRows(results), [filterRows, results]);
  const filteredGlobalResults = useMemo(() => filterRows(globalResults), [filterRows, globalResults]);

  const computeKpis = useCallback((rows: FusionScannerResult[]) => {
    const confirmed = rows.filter((r) => r.status === 'BUY' || r.status === 'SELL').length;
    const fvgPending = rows.filter((r) => r.status === 'FVG FORMED – RETEST PENDING').length;
    const aPlusSetups = rows.filter((r) => r.setupScore >= 80 && r.status !== 'REJECTED').length;
    const cisdOrFvgWait = rows.filter(
      (r) => r.status === 'WAIT – CISD PENDING' || r.status === 'WAIT – FVG NOT FORMED'
    ).length;
    const rejected = rows.filter((r) => r.status === 'REJECTED').length;
    return { total: rows.length, confirmed, fvgPending, aPlusSetups, cisdOrFvgWait, rejected };
  }, []);

  const kpis = useMemo(() => computeKpis(results), [computeKpis, results]);
  const globalKpis = useMemo(() => computeKpis(globalResults), [computeKpis, globalResults]);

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
      'MoneyFlowBias',
      'MoneyFlowAligned',
      'CMF',
      'MFI',
      'M1_High',
      'M1_Low',
      'M2_High',
      'M2_Low',
      'CISD_Level',
      'CHoCH_Level',
      'BOS_Level',
      'IDM_Level',
      'IDM_Swept',
      'FVG_Low',
      'FVG_High',
      'OB_Low',
      'OB_High',
      'Advance_OB_Low',
      'Advance_OB_High',
      'Planned_Entry',
      'Confirmed_Entry',
      'Stop_Loss',
      'Target_1_2R',
      'Target_2_3R',
      'NSE_PCR',
      'NSE_MaxPain',
      'NSE_PutSupport',
      'NSE_CallResistance',
      'NSE_OI_Bias',
      'NSE_OI_Aligned',
      'Action_Plan_Conditions',
    ];
    const csvLines = [
      headers.join(','),
      ...rows.map((r) => {
        const plan = getSetupActionPlan(r);
        const oc = r.optionChainConfluence;
        return [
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
          r.moneyFlowBias,
          r.moneyFlowAligned ? 'YES' : 'NO',
          r.cmfValue,
          r.mfiValue,
          r.m1High ?? '',
          r.m1Low ?? '',
          r.m2High ?? '',
          r.m2Low ?? '',
          r.cisdLevel ?? '',
          r.chochLevel ?? '',
          r.bosLevel ?? '',
          r.idmLevel ?? '',
          r.idmSwept ? 'YES' : 'NO',
          r.fvgLow ?? '',
          r.fvgHigh ?? '',
          r.obZone?.low ?? '',
          r.obZone?.high ?? '',
          r.advanceObZone?.low ?? '',
          r.advanceObZone?.high ?? '',
          r.plannedEntry ?? '',
          r.confirmedEntry ?? '',
          r.stopLoss ?? '',
          r.target1_2R ?? '',
          r.target2_3R ?? '',
          oc?.pcr ?? '',
          oc?.maxPain ?? '',
          oc?.putSupport ?? '',
          oc?.callResistance ?? '',
          oc?.oiBias ?? '',
          oc ? (oc.alignedWithSetup ? 'YES' : 'NO') : '',
          `"${plan.headline} | ${plan.conditions} | ${plan.guidance}"`,
        ].join(',');
      }),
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
              Algos 5.0 · 9-21 EMA &amp; NR4 Execution Desk
            </h1>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Active Strategies: 9-21 EMA Pullback &amp; P3 Re-Entry + NR4 Volatility Coil Breakout · Live NSE Option Chain OI &amp; Global 24/7 Feed · {marketHours.statusText}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              onClick={() => {
                fetch('/api/algos5/daemon/config', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ runNow: true }),
                })
                  .then(() => fetchDaemonBook())
                  .catch(() => {});
              }}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 hover:bg-slate-800 dark:hover:bg-emerald-500 text-white text-xs font-semibold transition-colors flex items-center gap-2 whitespace-nowrap shrink-0"
            >
              <RefreshCw size={14} />
              <span>Run Daemon Cycle Now</span>
            </button>
          </div>
        </div>

        {/* Workspace Navigation Tabs */}
        <div className="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-4">
          <nav className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-950 rounded-lg border border-slate-200 dark:border-slate-800">
            {(
              [
                { id: 'paper', label: `Positions (${combinedPositions.filter((p) => p.status === 'OPEN').length} Open)`, icon: Briefcase },
                { id: 'orderflow', label: 'Limit vs Market DOM', icon: Activity },
                { id: 'alerts', label: 'WhatsApp / Telegram & Rules', icon: BookOpen },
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

          <div className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="inline-flex items-center gap-1.5 text-emerald-600 dark:text-emerald-400 font-semibold">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              {`${liveFeedSource === 'DHAN_LIVE' ? 'Dhan' : liveFeedSource === 'MULTI_SITE_LIVE' ? 'Multi-Site Live' : 'Live'} LTP: ${liveTickAt}`}
            </span>
            <span>·</span>
            <button
              type="button"
              onClick={() => setAutoPaperEnabled((v) => !v)}
              className={`px-2 py-0.5 rounded border text-[11px] font-semibold transition-colors ${
                autoPaperEnabled
                  ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                  : 'border-slate-300 dark:border-slate-700 text-slate-500 dark:text-slate-400'
              }`}
              title="Setup confirm hone par automatically Paper Trade open ho jayega"
            >
              Auto Paper: {autoPaperEnabled ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
      </section>

      {scanError && (
        <div className="p-4 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-700 dark:text-rose-300 flex items-center gap-2">
          <AlertCircle size={15} />
          <span>{scanError}</span>
        </div>
      )}

      {/* TAB 4: POSITIONS / PAPER TRADING (24/7 SERVER + AUTO LOCAL) */}
      {activeTab === 'paper' && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <span>Taken Positions &amp; Auto Paper Book (24/7 Active)</span>
              </h2>
              <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                India F&amp;O Options (CE/PE Premiums · Lots): {marketHours.isOpen ? 'Open' : `${marketHours.statusText}`} · Global Futures (24/7): <span className="text-emerald-600 dark:text-emerald-400 font-semibold">LIVE ({daemonStateSync.globalLastRunAt || 'Synced'})</span> ·{' '}
                <span className={autoPaperEnabled ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : ''}>
                  Auto Execute: {autoPaperEnabled ? 'ON' : 'OFF'}
                </span>
              </p>
              {daemonStateSync.riskStatus && (
                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300">
                  <span className={daemonStateSync.riskStatus.indiaLocked ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                    India Opt Today: {daemonStateSync.riskStatus.indiaDailyPnl >= 0 ? '+' : ''}₹{daemonStateSync.riskStatus.indiaDailyPnl.toLocaleString('en-IN')} / Limit ₹{daemonStateSync.riskStatus.indiaDailyLossLimit.toLocaleString('en-IN')} ({daemonStateSync.riskStatus.indiaOpenCount}/{daemonStateSync.riskStatus.indiaMaxOpenPositions})
                    {daemonStateSync.riskStatus.indiaLocked ? ' · DAILY LOCK' : ''}
                  </span>
                  <span className="text-slate-400">|</span>
                  <span className={daemonStateSync.riskStatus.globalLocked ? 'text-rose-600 dark:text-rose-400 font-bold' : ''}>
                    Global Fut Today: {daemonStateSync.riskStatus.globalDailyPnl >= 0 ? '+' : ''}${daemonStateSync.riskStatus.globalDailyPnl.toFixed(2)} / Limit -${Math.abs(daemonStateSync.riskStatus.globalDailyLossLimit)} ({daemonStateSync.riskStatus.globalOpenCount}/{daemonStateSync.riskStatus.globalMaxOpenPositions})
                    {daemonStateSync.riskStatus.globalLocked ? ' · DAILY LOCK' : ''}
                  </span>
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {(['ALL', 'INDIA', 'GLOBAL'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setPaperRegionFilter(r)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${paperRegionFilter === r ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
                  >
                    {r === 'ALL' ? 'All' : r === 'INDIA' ? 'India' : 'Global'}
                  </button>
                ))}
              </div>
              <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                {(['ALL', 'OPEN', 'CLOSED'] as const).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setPaperStatusFilter(st)}
                    className={`px-2.5 py-1 rounded text-[11px] font-medium ${paperStatusFilter === st ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm' : 'text-slate-500'}`}
                  >
                    {st === 'ALL' ? 'All' : st === 'OPEN' ? 'Open' : 'Cut'}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => setAutoPaperEnabled((v) => !v)}
                className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  autoPaperEnabled
                    ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                    : 'border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
                }`}
              >
                Auto Paper: {autoPaperEnabled ? 'ON' : 'OFF'}
              </button>
              <select
                aria-label="Auto paper execution scope"
                value={autoPaperScope}
                onChange={(e) => setAutoPaperScope(e.target.value as 'CONFIRMED_ONLY' | 'CONFIRMED_AND_READY')}
                className="px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs text-slate-900 dark:text-white"
              >
                <option value="CONFIRMED_ONLY">Confirmed BUY/SELL Only</option>
                <option value="CONFIRMED_AND_READY">Confirmed + Retest Pending</option>
              </select>
              <label className="text-xs text-slate-600 dark:text-slate-400 flex items-center gap-2">
                <span>Capital (₹):</span>
                <input
                  type="number"
                  min={10000}
                  step={10000}
                  value={paperCapital}
                  onChange={(e) => setPaperCapital(Math.max(10000, Number(e.target.value) || 200000))}
                  className="w-24 px-2 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono tabular-nums"
                />
              </label>
              <button
                onClick={() => setPaperTrades([])}
                disabled={paperTrades.length === 0}
                className="px-3 py-1.5 rounded-lg border border-rose-500/30 text-xs font-medium text-rose-600 dark:text-rose-400 disabled:opacity-40"
              >
                Clear Local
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

          {filteredPositions.length === 0 ? (
            <div className="py-12 text-center text-slate-500 dark:text-slate-400 border border-dashed border-slate-300 dark:border-slate-700 rounded-xl">
              <Clock size={24} className="mx-auto mb-2 opacity-60" />
              <p className="text-sm font-medium">Is filter me koi position nahi hai.</p>
              <p className="text-xs mt-1">
                {autoPaperEnabled
                  ? '24/7 Auto Paper ON hai — Global 11 (24/7) aur India (NSE/MCX) me setup confirm hote hi trade automatically Positions me dikh jayega.'
                  : 'Auto Paper ON karein ya kisi bhi setup par manual Paper trade open karein.'}
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-slate-600 dark:text-slate-400">
                    <th className="py-2.5 px-3">Symbol / Pair / Time</th>
                    <th className="py-2.5 px-3">Side / Model</th>
                    <th className="py-2.5 px-3 text-right">Qty</th>
                    <th className="py-2.5 px-3 text-right">Entry</th>
                    <th className="py-2.5 px-3 text-right">LTP / Exit</th>
                    <th className="py-2.5 px-3 text-right">SL</th>
                    <th className="py-2.5 px-3 text-right">T1 (2R) / T2 (3R)</th>
                    <th className="py-2.5 px-3 text-right">P&L / R</th>
                    <th className="py-2.5 px-3 text-right">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800 font-mono tabular-nums">
                  {filteredPositions.map((pt) => {
                    const pnlSym = pt.isIndiaAsset ? '₹' : '$';
                    const isOpt = pt.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(pt.optionSymbol || pt.shortCode || '');
                    const fmtPrice = (val: number) =>
                      isOpt ? `₹${val.toFixed(2)}` : formatAssetPrice(val, pt.symbol);
                    return (
                      <tr key={pt.id}>
                        <td className="py-3 px-3 font-sans">
                          <div className="font-semibold text-slate-900 dark:text-white flex items-center gap-1.5">
                            <span>{pt.optionSymbol || pt.shortCode}</span>
                            <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                              {isOpt ? 'OPT' : 'FUT'} · {pt.sourceTag}
                            </span>
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {isOpt && pt.lots ? `${pt.lots}L (${pt.lotSize || pt.quantity}q)${pt.expiry ? ` · ${pt.expiry}` : ''} · ` : ''}
                            {pt.pairLabel} · {pt.openedAt}{pt.closedAt ? ` → ${pt.closedAt}` : ''}
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <span className={pt.side === 'BUY' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400 font-semibold'}>
                            {pt.side}
                          </span>{' '}
                          · {pt.entryModel}{pt.autoExecuted ? ' · AUTO' : ''}
                        </td>
                        <td className="py-3 px-3 text-right">{pt.quantity}</td>
                        <td className="py-3 px-3 text-right">{fmtPrice(pt.entry)}</td>
                        <td className={`py-3 px-3 text-right font-semibold ${
                          pt.status === 'OPEN'
                            ? ((pt.side === 'BUY' ? pt.ltp >= pt.entry : pt.ltp <= pt.entry)
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400')
                            : ''
                        }`}>
                          {fmtPrice(pt.ltp)}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className={pt.trailingSlActive ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-rose-600 dark:text-rose-400'}>
                            {fmtPrice(pt.stopLoss)}
                          </div>
                          {pt.trailingSlActive && (
                            <div className="text-[10px] font-sans font-semibold text-emerald-600 dark:text-emerald-400">
                              TRAIL · {pt.trailingStage}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right text-emerald-700 dark:text-emerald-400">
                          {fmtPrice(pt.target1_2R)} / {fmtPrice(pt.target2_3R)}
                        </td>
                        <td className={`py-3 px-3 text-right font-semibold ${pt.realizedPnl >= 0 ? 'text-emerald-700 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                          {pt.realizedPnl >= 0 ? '+' : ''}{pnlSym}{pt.realizedPnl} ({pt.rMultiple}R)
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
                            <span className={pt.status === 'TRAIL_SL_HIT' || pt.status === 'T2_3R_HIT' ? 'text-emerald-600 dark:text-emerald-400 font-semibold' : 'text-slate-500'}>
                              {pt.status.replace(/_/g, ' ')}
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* TAB 5: LIMIT VS MARKET ORDER FLOW (4-STAGE VISUALIZER, SPLIT LADDER & CANDLESTICKS) */}
      {activeTab === 'orderflow' && (
        <div className="space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
              <div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Activity size={18} className="text-cyan-500" />
                  <span>Limit vs Market Order Flow (Split DOM Ladder + Live Chart)</span>
                </h2>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  Passive Limit Bids/Asks vs Aggressive Market Trades · Har 6s auto-sync · +1 Tick Breakout &amp; Big Seller / Big Buyer Refill Trap Detector
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <select
                  value={domSymbol}
                  onChange={(e) => {
                    prevBookRef.current = null;
                    refillMapRef.current = {};
                    setDomSymbol(e.target.value);
                  }}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono font-semibold"
                >
                  {['NIFTY', 'BANKNIFTY', 'FINNIFTY', 'MIDCPNIFTY', 'SENSEX'].map((sym) => (
                    <option key={sym} value={sym}>{sym}</option>
                  ))}
                </select>

                <select
                  value={domDirection}
                  onChange={(e) => setDomDirection(e.target.value as 'BULLISH' | 'BEARISH' | 'NEUTRAL')}
                  className="px-3 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-medium"
                >
                  <option value="NEUTRAL">View: Neutral DOM</option>
                  <option value="BULLISH">Check BUY Setup Alignment</option>
                  <option value="BEARISH">Check SELL Setup Alignment</option>
                </select>

                <button
                  onClick={() => fetchLiveOrderFlow(domSymbol, domDirection, true)}
                  disabled={isLoadingDom}
                  className="px-3.5 py-1.5 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-1.5 disabled:opacity-50"
                >
                  <RefreshCw size={13} className={isLoadingDom ? 'animate-spin' : ''} />
                  <span>{isLoadingDom ? 'Syncing...' : 'Sync Order Book'}</span>
                </button>
              </div>
            </div>

            {/* 4-Stage Limit vs Market State Bar (Live-Synced) */}
            {(() => {
              const st = orderFlowData?.orderFlowState ?? 'BALANCED';
              const aggActive =
                (orderFlowData?.aggressiveVolDelta ?? 0) > 0 ||
                Math.abs(orderFlowData?.netImbalancePct ?? 0) >= 6;
              const tickActive =
                st === 'AGGRESSIVE_BUY_BREAKOUT' || st === 'AGGRESSIVE_SELL_BREAKDOWN';
              const stuckActive =
                st === 'BIG_SELLER_ABSORPTION' || st === 'BIG_BUYER_ABSORPTION';
              return (
                <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs font-mono">
                  <div
                    className={`p-2.5 rounded-lg border ${
                      st === 'BALANCED'
                        ? 'bg-cyan-500/10 border-cyan-500/50 text-cyan-700 dark:text-cyan-300'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <div className="font-bold">1 PASSIVE</div>
                    <div className="text-[11px] opacity-85">Limit Orders Rest @ Levels</div>
                  </div>
                  <div
                    className={`p-2.5 rounded-lg border ${
                      aggActive
                        ? 'bg-emerald-500/10 border-emerald-500/50 text-emerald-700 dark:text-emerald-300'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <div className="font-bold">2 AGGRESSIVE</div>
                    <div className="text-[11px] opacity-85">Market Orders Take Best Price</div>
                  </div>
                  <div
                    className={`p-2.5 rounded-lg border ${
                      tickActive
                        ? st === 'AGGRESSIVE_BUY_BREAKOUT'
                          ? 'bg-emerald-500/15 border-emerald-500 text-emerald-700 dark:text-emerald-300'
                          : 'bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <div className="font-bold">
                      3 {st === 'AGGRESSIVE_SELL_BREAKDOWN' ? 'ONE TICK DOWN' : 'ONE TICK UP'}
                    </div>
                    <div className="text-[11px] opacity-85">Best Limit Sold Out → Next Tick</div>
                  </div>
                  <div
                    className={`p-2.5 rounded-lg border ${
                      stuckActive
                        ? 'bg-rose-500/15 border-rose-500 text-rose-700 dark:text-rose-300'
                        : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    <div className="font-bold">4 STUCK · ABSORPTION</div>
                    <div className="text-[11px] opacity-85">Big Limit Refills · Price Traps</div>
                  </div>
                </div>
              );
            })()}

            {orderFlowData && (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 pt-2 border-t border-slate-200 dark:border-slate-800 text-xs font-mono tabular-nums">
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">SPOT / ATM ({orderFlowData.activeExpiry})</div>
                  <div className="text-base font-bold text-slate-900 dark:text-white mt-0.5">
                    ₹{orderFlowData.spotPrice.toLocaleString('en-IN')}
                  </div>
                  <div className="text-[10px] text-slate-500 mt-0.5">
                    ATM {orderFlowData.atmStrike} · Tick Δ {orderFlowData.priceDeltaFromPrev > 0 ? '+' : ''}{orderFlowData.priceDeltaFromPrev}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">PASSIVE LIMIT DEMAND vs SUPPLY</div>
                  <div className="text-sm font-bold mt-1 flex items-center justify-between">
                    <span className="text-emerald-600 dark:text-emerald-400">Bid {orderFlowData.bidPct}%</span>
                    <span className="text-rose-600 dark:text-rose-400">Ask {orderFlowData.askPct}%</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-rose-500/30 overflow-hidden flex mt-1.5">
                    <div className="h-full bg-emerald-500" style={{ width: `${orderFlowData.bidPct}%` }} />
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">TOP LIMIT WALLS (NEAR SPOT)</div>
                  <div className="text-xs font-bold text-rose-600 dark:text-rose-400 mt-0.5">
                    Ask Wall: {orderFlowData.topResistanceWall ? `${orderFlowData.topResistanceWall.strike} (${orderFlowData.topResistanceWall.qty.toLocaleString('en-IN')})` : '--'}
                  </div>
                  <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mt-0.5">
                    Bid Wall: {orderFlowData.topSupportWall ? `${orderFlowData.topSupportWall.strike} (${orderFlowData.topSupportWall.qty.toLocaleString('en-IN')})` : '--'}
                  </div>
                </div>

                <div className="p-3 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                  <div className="text-[10px] text-slate-500">VEGA × ORDER FLOW VERDICT</div>
                  <div
                    className={`text-xs font-bold mt-1 ${
                      orderFlowData.vegaFlowCombo?.tone === 'CALL' || orderFlowData.setupVerdict === 'CONFIRMED'
                        ? 'text-emerald-600 dark:text-emerald-400'
                        : orderFlowData.vegaFlowCombo?.tone === 'PUT' || orderFlowData.setupVerdict === 'CAUTION'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-300'
                    }`}
                  >
                    {orderFlowData.vegaFlowCombo
                      ? `${orderFlowData.vegaFlowCombo.verdict} (${orderFlowData.vegaFlowCombo.convictionScore}%)`
                      : orderFlowData.stateHeadline}
                  </div>
                  {orderFlowData.vegaMetrics && (
                    <div className="text-[10px] text-slate-500 mt-0.5">
                      IV {orderFlowData.vegaMetrics.atmCallIv}%/{orderFlowData.vegaMetrics.atmPutIv}% · BS Vega ₹{orderFlowData.vegaMetrics.bsCallVega} · Δ {orderFlowData.vegaMetrics.difference.toFixed(0)}
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>

          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Synchronized Split Limit Order Book Ladder + Live 5m Candlestick Chart Canvas */}
            <section className="xl:col-span-8 space-y-4">
              <div className="bg-[#070c16] border border-slate-800 rounded-xl p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-xs font-mono">
                  <span className="font-bold text-cyan-400">
                    {orderFlowData?.canonicalSymbol || domSymbol} · LIMIT LADDER + 5M CANDLES ({orderFlowData?.sourceLabel || 'Syncing...'})
                  </span>
                  <span className="text-slate-400">
                    Live Spot Sync · {orderFlowData?.updatedAt || '--'}
                  </span>
                </div>
                <LimitVsMarketChartView
                  analysis={orderFlowData}
                  bars={domBars}
                  activeSetup={
                    selectedSetup &&
                    getDomYahooSymbol(domSymbol) === getDomYahooSymbol(selectedSetup.symbol)
                      ? selectedSetup
                      : null
                  }
                />
              </div>

              {/* Compact Strike-by-Strike Numeric Breakdown Table Below Canvas */}
              {orderFlowData && orderFlowData.levels.length > 0 && (
                <div className="bg-[#090f1d] border border-slate-800 rounded-xl overflow-hidden text-slate-100">
                  <div className="grid grid-cols-12 px-3 py-2 bg-slate-900/90 border-b border-slate-800 text-[10px] font-mono font-bold text-slate-400 uppercase text-center">
                    <div className="col-span-3 text-right pr-2 text-emerald-400">Passive Limit Bids</div>
                    <div className="col-span-2 text-slate-200">Strike / LTP</div>
                    <div className="col-span-3 text-left pl-2 text-rose-400">Passive Limit Asks</div>
                    <div className="col-span-2">Market Vol Δ</div>
                    <div className="col-span-2">Wall / Refill</div>
                  </div>
                  {(() => {
                    const maxQty = Math.max(
                      1,
                      ...orderFlowData.levels.map((l) => Math.max(l.passiveBidQty, l.passiveAskQty))
                    );
                    return (
                      <div className="divide-y divide-slate-800/70 font-mono text-xs max-h-[340px] overflow-y-auto">
                        {orderFlowData.levels.map((lvl) => {
                          const bidPct = Math.min(100, (lvl.passiveBidQty / maxQty) * 100);
                          const askPct = Math.min(100, (lvl.passiveAskQty / maxQty) * 100);
                          return (
                            <div
                              key={lvl.strike}
                              className={`grid grid-cols-12 items-center px-3 py-1.5 ${
                                lvl.isAtm ? 'bg-cyan-500/10 ring-1 ring-inset ring-cyan-500/40' : 'hover:bg-slate-900/60'
                              }`}
                            >
                              <div className="col-span-3 relative flex items-center justify-end pr-2 h-6">
                                <div
                                  className="absolute right-0 top-0.5 bottom-0.5 bg-emerald-500/30 rounded-l"
                                  style={{ width: `${bidPct}%` }}
                                />
                                <span className="relative z-10 font-bold text-emerald-300 tabular-nums">
                                  {lvl.passiveBidQty.toLocaleString('en-IN')}
                                </span>
                              </div>
                              <div className="col-span-2 text-center leading-tight">
                                <div className={`font-black ${lvl.isAtm ? 'text-cyan-300' : 'text-white'}`}>
                                  {lvl.strike}
                                </div>
                                <div className="text-[9px] text-slate-400">
                                  CE ₹{lvl.callLtp.toFixed(0)} · PE ₹{lvl.putLtp.toFixed(0)}
                                </div>
                              </div>
                              <div className="col-span-3 relative flex items-center justify-start pl-2 h-6">
                                <div
                                  className="absolute left-0 top-0.5 bottom-0.5 bg-rose-500/30 rounded-r"
                                  style={{ width: `${askPct}%` }}
                                />
                                <span className="relative z-10 font-bold text-rose-300 tabular-nums">
                                  {lvl.passiveAskQty.toLocaleString('en-IN')}
                                </span>
                              </div>
                              <div className="col-span-2 text-center text-[11px] tabular-nums">
                                <div className="text-slate-200 font-semibold">
                                  {(lvl.volume / 1000).toFixed(0)}k
                                </div>
                                {lvl.volumeDelta > 0 && (
                                  <div className="text-[9px] text-amber-400">
                                    +{lvl.volumeDelta.toLocaleString('en-IN')} fills
                                  </div>
                                )}
                              </div>
                              <div className="col-span-2 text-center text-[10px] font-bold">
                                {lvl.wallTag === 'BIG_SELLER_WALL' ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 border border-rose-500/40">
                                    <Flame size={10} />
                                    {lvl.askRefills > 0 ? `REFILLED ${lvl.askRefills}x` : `${lvl.imbRatio}x SELL WALL`}
                                  </span>
                                ) : lvl.wallTag === 'BIG_BUYER_WALL' ? (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">
                                    <Flame size={10} />
                                    {lvl.bidRefills > 0 ? `ABSORB ${lvl.bidRefills}x` : `${lvl.imbRatio}x BUY WALL`}
                                  </span>
                                ) : (
                                  <span className="text-slate-500">
                                    {lvl.imbSide !== 'BALANCED' ? `${lvl.imbRatio}x ${lvl.imbSide}` : 'Balanced'}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    );
                  })()}
                </div>
              )}
            </section>

            {/* Right Column: Live Guidance + Algos 5.0 Playbook (No Video Embed) */}
            <aside className="xl:col-span-4 space-y-4">
              {orderFlowData && (
                <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-2.5 text-xs">
                  <div className="font-bold text-slate-900 dark:text-white">
                    Live Trade Guidance ({orderFlowData.canonicalSymbol})
                  </div>
                  <p className="text-slate-600 dark:text-slate-300 leading-relaxed">
                    {orderFlowData.actionGuidance}
                  </p>
                </div>
              )}

              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 space-y-3 text-xs">
                <h3 className="font-bold text-slate-900 dark:text-white text-sm">
                  Algos 5.0 me Limit vs Market Orders Kaise Use Karein
                </h3>
                <ol className="space-y-2.5 text-slate-600 dark:text-slate-300 list-decimal pl-4 leading-relaxed">
                  <li>
                    <strong className="text-slate-900 dark:text-white">1 Market + 1 Limit = 1 Trade:</strong>{' '}
                    Left ladder par <strong>Red Ask Bars</strong> (resistance) aur <strong>Green Bid Bars</strong> (support) passive limit orders hain. Jab aggressive buyers Best Ask ko clear kar dete hain tabhi price <strong>+1 Tick Up</strong> move karta hai.
                  </li>
                  <li>
                    <strong className="text-slate-900 dark:text-white">Fake Breakout Trap Se Bachein (4 STUCK):</strong>{' '}
                    Agar live candle green ho par Best Ask ke paas <strong>REFILLED 2x+ / BIG SELLER WALL</strong> dikhe (market buys absorb ho rahe hain aur price stuck hai), to BUY entry skip karein.
                  </li>
                  <li>
                    <strong className="text-slate-900 dark:text-white">FVG / OB Entry Confirmation:</strong>{' '}
                    Scanner me <strong>BUY</strong> ya <strong>FVG FORMED</strong> setup aane par check karein ki support par <strong>BIG BUYER / ABSORB</strong> wall hold kar rahi hai ya nahi.
                  </li>
                  <li>
                    <strong className="text-slate-900 dark:text-white">2R vs 3R Exit Timing:</strong>{' '}
                    Target ke paas thick Opposite Limit Wall dikhe to <strong>2R par partial profit book</strong> karein; agar ask/bid side thin hai (+1 Tick flow), to <strong>3R tak hold</strong> karein.
                  </li>
                </ol>
              </div>
            </aside>
          </div>
        </div>
      )}

      {/* TAB 6: WHATSAPP, TELEGRAM ALERTS & MODEL SPECIFICATION */}
      {activeTab === 'alerts' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
          {/* WhatsApp Notification Config (Pre-filled 7870641435) */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                WhatsApp Trade Alert (+{normalizedWaPhone || '917870641435'})
              </h2>
              <span className={`px-2 py-0.5 rounded text-[11px] font-semibold ${hasWaProviderCreds ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300' : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'}`}>
                {hasWaProviderCreds ? 'Auto API Active' : 'Activation Required'}
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Daemon naya 9-21 EMA ya NR4 Coil trade execute karte hi WhatsApp, Telegram aur Mobile par Entry, SL aur Target alert turant bhejta hai.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="block text-xs text-slate-700 dark:text-slate-300">
                <span className="font-medium block mb-1">WhatsApp Number (India +91)</span>
                <input
                  type="text"
                  value={waPhone}
                  onChange={(e) => setWaPhone(e.target.value)}
                  placeholder="7870641435"
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                />
              </label>

              <label className="block text-xs text-slate-700 dark:text-slate-300">
                <span className="font-medium block mb-1">Alert Kab Bhejein</span>
                <select
                  value={waAlertScope}
                  onChange={(e) => setWaAlertScope(e.target.value as 'CONFIRMED_AND_READY' | 'CONFIRMED_ONLY')}
                  className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
                >
                  <option value="CONFIRMED_AND_READY">BUY/SELL + FVG/OB Ready (Sabhi Active)</option>
                  <option value="CONFIRMED_ONLY">Sirf Confirmed BUY / SELL</option>
                </select>
              </label>
            </div>

            <label className="block text-xs text-slate-700 dark:text-slate-300">
              <span className="font-medium block mb-1">WhatsApp Delivery Provider</span>
              <select
                value={waProvider}
                onChange={(e) => setWaProvider(e.target.value as 'callmebot' | 'meta_cloud' | 'twilio')}
                className="w-full px-3 py-2 rounded-lg bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-xs"
              >
                <option value="callmebot">CallMeBot (Free Personal WhatsApp · Text + Chart Link)</option>
                <option value="meta_cloud">Meta WhatsApp Cloud API (Auto Direct Chart Photo)</option>
                <option value="twilio">Twilio WhatsApp (Auto Direct Chart Photo on HTTPS)</option>
              </select>
            </label>

            {waProvider === 'callmebot' && (
              <div className="space-y-3 bg-slate-50 dark:bg-slate-950 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <div className="text-[11px] text-slate-600 dark:text-slate-300 space-y-1 leading-relaxed">
                  <div><strong>Step 1:</strong> Apne WhatsApp (7870641435) se <strong>+34 644 71 81 99</strong> par message bhejein: <code className="px-1 py-0.5 rounded bg-slate-200 dark:bg-slate-800">I allow callmebot to send me messages</code></div>
                  <div><strong>Step 2:</strong> Bot aapko turant ek API Key reply karega — use neeche paste karein.</div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <a
                    href="https://wa.me/34644718199?text=I%20allow%20callmebot%20to%20send%20me%20messages"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold"
                  >
                    <span>Step 1: Activate CallMeBot on WhatsApp</span>
                  </a>
                </div>
                <label className="block text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-medium block mb-1">CallMeBot API Key</span>
                  <input
                    type="password"
                    value={waApiKey}
                    onChange={(e) => setWaApiKey(e.target.value)}
                    placeholder="e.g. 1234567"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </label>
              </div>
            )}

            {waProvider === 'meta_cloud' && (
              <div className="space-y-2.5 bg-slate-50 dark:bg-slate-950 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <label className="block text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-medium block mb-1">Meta Phone Number ID</span>
                  <input
                    type="text"
                    value={waPhoneNumberId}
                    onChange={(e) => setWaPhoneNumberId(e.target.value)}
                    placeholder="e.g. 102938475610293"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </label>
                <label className="block text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-medium block mb-1">Meta Permanent Access Token</span>
                  <input
                    type="password"
                    value={waAccessToken}
                    onChange={(e) => setWaAccessToken(e.target.value)}
                    placeholder="EAAG..."
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </label>
              </div>
            )}

            {waProvider === 'twilio' && (
              <div className="space-y-2.5 bg-slate-50 dark:bg-slate-950 p-3.5 rounded-lg border border-slate-200 dark:border-slate-800">
                <label className="block text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-medium block mb-1">Twilio Account SID</span>
                  <input
                    type="text"
                    value={waTwilioSid}
                    onChange={(e) => setWaTwilioSid(e.target.value)}
                    placeholder="AC..."
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </label>
                <label className="block text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-medium block mb-1">Twilio Auth Token</span>
                  <input
                    type="password"
                    value={waTwilioToken}
                    onChange={(e) => setWaTwilioToken(e.target.value)}
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </label>
                <label className="block text-xs text-slate-700 dark:text-slate-300">
                  <span className="font-medium block mb-1">Twilio From Number (with country code)</span>
                  <input
                    type="text"
                    value={waTwilioFrom}
                    onChange={(e) => setWaTwilioFrom(e.target.value)}
                    placeholder="14155238886"
                    className="w-full px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-xs font-mono"
                  />
                </label>
              </div>
            )}

            <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={waAutoNotify}
                onChange={(e) => setWaAutoNotify(e.target.checked)}
              />
              <span>Har Auto-Scan par Naye Setups + Chart PNG Automatically WhatsApp par Bhejein</span>
            </label>

            {waStatus && (
              <div
                className={`p-3 rounded-lg text-xs flex items-center gap-2 ${
                  waStatus.ok
                    ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30'
                    : 'bg-rose-500/10 text-rose-700 dark:text-rose-400 border border-rose-500/30'
                }`}
              >
                {waStatus.ok ? <CheckCircle2 size={14} /> : <AlertCircle size={14} />}
                <span>{waStatus.msg}</span>
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              <button
                onClick={() => {
                  const sampleSetup = results[0];
                  const sampleBars = sampleSetup ? getEntryBarsForSetup(sampleSetup) : [];
                  const chartImageBase64 =
                    sampleSetup && sampleBars.length > 0
                      ? renderSetupChartDataUrl(sampleSetup, sampleBars)
                      : undefined;
                  sendWhatsAppAlert(
                    sampleSetup
                      ? `*Algos 5.0 Test Chart Alert*\n${formatWhatsAppSetupText(sampleSetup)}`
                      : `Algos 5.0 Test Alert (+${normalizedWaPhone}): Scanner, Auto-Scan (60s) aur NSE Option Chain alerts connected hain.`,
                    false,
                    { chartImageBase64 }
                  );
                }}
                disabled={waSending}
                className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
              >
                <Send size={14} />
                <span>{waSending ? 'Sending...' : 'Send Test WhatsApp Chart Alert'}</span>
              </button>
              <a
                href={`https://wa.me/${normalizedWaPhone || '917870641435'}?text=${encodeURIComponent(
                  results
                    .filter((s) => s.status === 'BUY' || s.status === 'SELL' || s.status === 'FVG FORMED – RETEST PENDING')
                    .slice(0, 5)
                    .map((s) => formatWhatsAppSetupText(s))
                    .join('\n\n') || 'Algos 5.0: Abhi scan chal raha hai — koi active setup aate hi bhejenge.'
                )}`}
                target="_blank"
                rel="noopener noreferrer"
                className="px-4 py-2 rounded-lg border border-emerald-500/40 text-xs font-semibold text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/10 flex items-center gap-1.5"
              >
                <span>Send Active Setups Now (wa.me)</span>
              </a>
            </div>
          </section>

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
              onClick={() => {
                sendTelegramAlert(
                  '<b>Algos 5.0 · 9-21 EMA &amp; NR4 Coil</b>\nTest Alert Successful: 24/7 Server Daemon, Risk Shield aur Option Premium Execution online hai.',
                  false
                );
              }}
              disabled={tgSending}
              className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-emerald-600 text-white text-xs font-semibold flex items-center gap-2 disabled:opacity-50"
            >
              <Send size={14} />
              <span>{tgSending ? 'Sending...' : 'Send Test Telegram Alert'}</span>
            </button>
          </section>

          {/* Lean Rules Spec Sheet */}
          <section className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-4">
            <h2 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <ShieldCheck size={18} className="text-emerald-600 dark:text-emerald-400" />
              <span>Lean Institutional Playbook (9-21 EMA Pullback/P3 &amp; NR4 Coil)</span>
            </h2>
            <div className="space-y-3 text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
              <div>
                <strong className="text-slate-900 dark:text-white">1. 9 &amp; 21 EMA Pullback + P3 Re-Entry:</strong>{' '}
                Crossover par blind entry nahi — max 5 bars me EMA pullback break par Primary Entry aur opposite-color EMA touch break par P3 Re-Entry (Top-Down HTF aligned, 10-bar spacing).
              </div>
              <div>
                <strong className="text-slate-900 dark:text-white">2. NR4 Volatility Coil Breakout (1:3.5R / 1:4R):</strong>{' '}
                EMA 20/50/200 aligned trend me jab tight narrow-range NR4 candle (&lt;85% ATR) ka High/Low break hota hai to tight SL par high-RR breakout trade open hota hai.
              </div>
              <div>
                <strong className="text-slate-900 dark:text-white">3. Indian Day Trader Risk Gate (2026 STT/GST):</strong>{' '}
                09:30–14:30 IST primary window, Hazard Window (14:30+ IST) lock, Net R:R &ge; 1.50 after taxes, aur smart 3-stage trailing SL (+1.1R BE) har trade ko protect karta hai.
              </div>
            </div>
          </section>
        </div>
      )}
    </div>
  );
};
