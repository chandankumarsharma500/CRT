import React, { useEffect, useState, useMemo, useCallback, useRef } from 'react';
import { RefreshCw, ArrowUpRight, ArrowDownRight, Layers, Activity, Flame } from 'lucide-react';
import { IndexMarketData, MarketDataPoint } from '../types';
import { YahooQuote } from '../services/yahooFinanceService';
import { dhanService } from '../services/dhanService';
import { marketHoursService } from '../services/marketHoursService';
import { VegaStrategy } from '../services/vegaLogic';

interface DepthOfMarketProps {
  selectedIndexId: string;
  activeYahooQuote?: YahooQuote;
  selectedIndex?: IndexMarketData;
  marketDataHistory: MarketDataPoint[];
  darkMode: boolean;
}

type BookViewMode = 'COMBINED' | 'CALL_BOOK' | 'PUT_BOOK';

interface OptionBookLeg {
  ltp: number;
  change: number;
  oi: number;
  chgOi: number;
  volume: number;
  buyQty: number;
  sellQty: number;
  lastTradeQty: number;
}

interface OptionBookRow {
  strike: number;
  call: OptionBookLeg;
  put: OptionBookLeg;
}

interface OptionBookResponse {
  source: 'DHAN_LIVE' | 'EXCHANGE_LIVE' | 'NSE_LIVE' | 'UNAVAILABLE';
  symbol: string;
  spotPrice: number;
  spotChange?: number;
  spotChangePercent?: number;
  expiryDates?: string[];
  activeExpiry: string;
  pcr: number | null;
  totalCallOi: number;
  totalPutOi: number;
  totalCallOiChange?: number;
  totalPutOiChange?: number;
  maxPain?: number | null;
  maxCallOiStrike?: number | null;
  maxPutOiStrike?: number | null;
  rows: OptionBookRow[];
  timestamp: number;
}

interface TickTapeEntry {
  id: string;
  time: string;
  price: number;
  delta: number;
  vegaDiff: number;
  side: 'BID_LIFT' | 'ASK_HIT' | 'NEUTRAL';
  note: string;
}

const INDEX_DOM_META: Record<string, { canonical: string; label: string; step: number }> = {
  nifty: { canonical: 'NIFTY', label: 'NIFTY 50', step: 50 },
  bank_nifty: { canonical: 'BANKNIFTY', label: 'BANK NIFTY', step: 100 },
  sensex: { canonical: 'SENSEX', label: 'SENSEX', step: 100 },
  fin_nifty: { canonical: 'FINNIFTY', label: 'FIN NIFTY', step: 50 },
  midcap: { canonical: 'MIDCPNIFTY', label: 'MIDCAP NIFTY', step: 25 },
};

function fmtQty(n: number): string {
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 10000000) return `${sign}${(abs / 10000000).toFixed(2)}Cr`;
  if (abs >= 100000) return `${sign}${(abs / 100000).toFixed(2)}L`;
  if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
  return n.toString();
}

export const DepthOfMarket: React.FC<DepthOfMarketProps> = ({
  selectedIndexId,
  activeYahooQuote,
  selectedIndex,
  marketDataHistory,
  darkMode,
}) => {
  const meta = INDEX_DOM_META[selectedIndexId] || INDEX_DOM_META.nifty;
  const [bookMode, setBookMode] = useState<BookViewMode>('COMBINED');
  const [selectedExpiry, setSelectedExpiry] = useState<string>('');
  const selectedExpiryRef = useRef<string>('');
  const [bookData, setBookData] = useState<OptionBookResponse | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string>('--');
  const [tickTape, setTickTape] = useState<TickTapeEntry[]>([]);
  const prevTickRef = useRef<{ id: string; price: number; vegaDiff: number } | null>(null);

  const fetchOrderBook = useCallback(
    async (force = false, expiryOverride?: string) => {
      setIsLoading(true);
      try {
        const dhanCfg = dhanService.getConfig();
        const headers: Record<string, string> = { 'Content-Type': 'application/json' };
        if (dhanCfg?.accessToken && dhanCfg?.clientId) {
          headers['access-token'] = dhanCfg.accessToken;
          headers['client-id'] = dhanCfg.clientId;
        }
        const expiryToUse = expiryOverride !== undefined ? expiryOverride : selectedExpiryRef.current;
        const resp = await fetch('/api/option-chain', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            symbol: meta.canonical,
            ...(expiryToUse ? { expiry: expiryToUse } : {}),
            force,
          }),
        });
        if (resp.ok) {
          const json = (await resp.json()) as OptionBookResponse;
          setBookData(json);
          if (json.activeExpiry && !expiryToUse) {
            selectedExpiryRef.current = json.activeExpiry;
            setSelectedExpiry(json.activeExpiry);
          }
          setLastSyncedAt(
            new Date().toLocaleTimeString('en-IN', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            })
          );
        }
      } catch {
        // Keep last valid snapshot if transient network glitch occurs
      } finally {
        setIsLoading(false);
      }
    },
    [meta.canonical]
  );

  useEffect(() => {
    selectedExpiryRef.current = '';
    setSelectedExpiry('');
    setBookData(null);
    setTickTape([]);
    prevTickRef.current = null;
  }, [meta.canonical]);

  useEffect(() => {
    fetchOrderBook(true);

    const ms = marketHoursService.getStatus().isOpen ? 5000 : 20000;
    const timer = setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        fetchOrderBook(false);
      }
    }, ms);
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        fetchOrderBook(false);
      }
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [fetchOrderBook]);

  const liveSpot =
    (bookData && bookData.symbol === meta.canonical && bookData.spotPrice > 0
      ? bookData.spotPrice
      : undefined) ||
    activeYahooQuote?.price ||
    selectedIndex?.price ||
    0;

  // Process ATM +/- 6 ladder levels from real exchange bid/ask/volume/OI data
  const domAnalytics = useMemo(() => {
    const step = meta.step;
    const atm = liveSpot > 0 ? Math.round(liveSpot / step) * step : 0;
    const rows = bookData && bookData.symbol === meta.canonical ? bookData.rows : [];
    const ladderRows = rows
      .filter((r) => atm === 0 || Math.abs(r.strike - atm) <= step * 6)
      .sort((a, b) => b.strike - a.strike); // Highest strike at top (standard DOM ladder orientation)

    let totalBidQty = 0;
    let totalAskQty = 0;
    let totalVolume = 0;
    let totalCallVol = 0;
    let totalPutVol = 0;
    let maxLevelQty = 1;
    let maxLevelVol = 1;

    const computedLevels = ladderRows.map((r) => {
      let bidQty = 0;
      let askQty = 0;
      let vol = 0;
      let oiDelta = 0;
      let refLtp = 0;
      let refChange = 0;

      if (bookMode === 'CALL_BOOK') {
        bidQty = r.call.buyQty;
        askQty = r.call.sellQty;
        vol = r.call.volume;
        oiDelta = r.call.chgOi;
        refLtp = r.call.ltp;
        refChange = r.call.change;
      } else if (bookMode === 'PUT_BOOK') {
        bidQty = r.put.buyQty;
        askQty = r.put.sellQty;
        vol = r.put.volume;
        oiDelta = r.put.chgOi;
        refLtp = r.put.ltp;
        refChange = r.put.change;
      } else {
        // Combined directional flow: Bullish resting demand (CE Bids + PE Asks) vs Bearish supply (CE Asks + PE Bids)
        bidQty = r.call.buyQty + r.put.sellQty;
        askQty = r.call.sellQty + r.put.buyQty;
        vol = r.call.volume + r.put.volume;
        oiDelta = r.put.chgOi - r.call.chgOi; // Positive = stronger Put writing support
        refLtp = r.call.ltp;
        refChange = r.call.change;
      }

      totalBidQty += bidQty;
      totalAskQty += askQty;
      totalVolume += vol;
      totalCallVol += r.call.volume;
      totalPutVol += r.put.volume;

      if (bidQty > maxLevelQty) maxLevelQty = bidQty;
      if (askQty > maxLevelQty) maxLevelQty = askQty;
      if (vol > maxLevelVol) maxLevelVol = vol;

      const ratio =
        bidQty > 0 && askQty > 0
          ? bidQty >= askQty
            ? Number((bidQty / askQty).toFixed(1))
            : Number((askQty / bidQty).toFixed(1))
          : 0;
      const imbSide: 'BUY' | 'SELL' | 'BALANCED' =
        ratio >= 1.75 ? (bidQty >= askQty ? 'BUY' : 'SELL') : 'BALANCED';

      return {
        strike: r.strike,
        isAtm: r.strike === atm,
        bidQty,
        askQty,
        vol,
        oiDelta,
        callLtp: r.call.ltp,
        putLtp: r.put.ltp,
        refLtp,
        refChange,
        callOi: r.call.oi,
        putOi: r.put.oi,
        ratio,
        imbSide,
      };
    });

    const avgVol = computedLevels.length > 0 ? totalVolume / computedLevels.length : 0;
    const enriched = computedLevels.map((lvl) => ({
      ...lvl,
      isInstitutionalBlock: avgVol > 0 && lvl.vol >= avgVol * 1.45,
    }));

    const totalDepth = totalBidQty + totalAskQty;
    const bidPct = totalDepth > 0 ? Number(((totalBidQty / totalDepth) * 100).toFixed(1)) : 50;
    const askPct = Number((100 - bidPct).toFixed(1));
    const netImbalancePct = totalDepth > 0 ? Number((((totalBidQty - totalAskQty) / totalDepth) * 100).toFixed(1)) : 0;

    const topInstitutionalWalls = [...enriched]
      .sort((a, b) => Math.max(b.bidQty, b.askQty) - Math.max(a.bidQty, a.askQty))
      .slice(0, 3);

    // Near-spot Option Chain Call Resistance & Put Support (ATM +/- 6 strikes)
    const callResRow = [...enriched]
      .filter((l) => l.strike >= atm)
      .sort((a, b) => b.callOi - a.callOi)[0];
    const putSupRow = [...enriched]
      .filter((l) => l.strike <= atm)
      .sort((a, b) => b.putOi - a.putOi)[0];
    const atmRow = enriched.find((l) => l.isAtm) ?? enriched[Math.floor(enriched.length / 2)];

    const totalCallChg = bookData?.totalCallOiChange ?? 0;
    const totalPutChg = bookData?.totalPutOiChange ?? 0;
    const pcrVal = bookData?.pcr ?? 1;

    // Multi-factor Option Chain + Order Flow Direction Scorer (-4 to +4)
    let bullScore = 0;
    let bearScore = 0;
    const reasons: string[] = [];

    if (totalPutChg > Math.max(1, totalCallChg) * 1.25) {
      bullScore += 2;
      reasons.push(`Fresh Put Writing (+${fmtQty(totalPutChg)} PE vs +${fmtQty(totalCallChg)} CE) → Floor Strong`);
    } else if (totalCallChg > Math.max(1, totalPutChg) * 1.25) {
      bearScore += 2;
      reasons.push(`Fresh Call Writing (+${fmtQty(totalCallChg)} CE vs +${fmtQty(totalPutChg)} PE) → Ceiling Heavy`);
    } else {
      reasons.push(`OI Change Mixed (PE ${fmtQty(totalPutChg)} / CE ${fmtQty(totalCallChg)})`);
    }

    if (pcrVal >= 1.15) {
      bullScore += 1;
      reasons.push(`PCR ${pcrVal} Bullish`);
    } else if (pcrVal <= 0.8) {
      bearScore += 1;
      reasons.push(`PCR ${pcrVal} Bearish`);
    } else {
      reasons.push(`PCR ${pcrVal} Neutral Zone`);
    }

    if (netImbalancePct >= 10) {
      bullScore += 2;
      reasons.push(`Order Book Demand Strong (+${netImbalancePct}%)`);
    } else if (netImbalancePct <= -10) {
      bearScore += 2;
      reasons.push(`Order Book Supply Heavy (${netImbalancePct}%)`);
    } else {
      reasons.push(`DOM Balanced (${netImbalancePct > 0 ? '+' : ''}${netImbalancePct}%)`);
    }

    const resStrike = callResRow?.strike ?? (atm > 0 ? atm + step * 2 : 0);
    const supStrike = putSupRow?.strike ?? (atm > 0 ? atm - step * 2 : 0);
    const nearResistance = resStrike > 0 && liveSpot > 0 && resStrike - liveSpot <= step * 0.8;
    const nearSupport = supStrike > 0 && liveSpot > 0 && liveSpot - supStrike <= step * 0.8;

    const vegaCombo =
      bookData && bookData.symbol === meta.canonical && rows.length > 0
        ? VegaStrategy.combineVegaAndOrderFlow({
            book: {
              symbol: bookData.symbol,
              spotPrice: liveSpot,
              activeExpiry: bookData.activeExpiry,
              pcr: bookData.pcr,
              totalCallOi: bookData.totalCallOi,
              totalPutOi: bookData.totalPutOi,
              totalCallOiChange: totalCallChg,
              totalPutOiChange: totalPutChg,
              rows: bookData.rows,
              timestamp: bookData.timestamp,
            },
            liveSpot,
            netImbalancePct,
            totalCallOiChange: totalCallChg,
            totalPutOiChange: totalPutChg,
            pcr: pcrVal,
            resStrike,
            supStrike,
          })
        : null;

    if (vegaCombo) {
      if (vegaCombo.vegaMetrics.difference <= -70) {
        bullScore += 1;
        reasons.push(`Real BS Vega Bullish (Δ ${vegaCombo.vegaMetrics.difference.toFixed(0)} · CE IV ${vegaCombo.vegaMetrics.atmCallIv}%)`);
      } else if (vegaCombo.vegaMetrics.difference >= 70) {
        bearScore += 1;
        reasons.push(`Real BS Vega Bearish (Δ +${vegaCombo.vegaMetrics.difference.toFixed(0)} · PE IV ${vegaCombo.vegaMetrics.atmPutIv}%)`);
      } else {
        reasons.push(`Vega Neutral (Δ ${vegaCombo.vegaMetrics.difference.toFixed(0)} · IV ${vegaCombo.vegaMetrics.avgIv}%)`);
      }
    }

    let actionVerdict: 'BUY CALL (CE)' | 'BUY PUT (PE)' | 'WAIT · NO BLIND ENTRY' = 'WAIT · NO BLIND ENTRY';
    let tone: 'CALL' | 'PUT' | 'WAIT' = 'WAIT';
    let suggestedContract = atm > 0 ? `${atm} CE / PE (Watch Level)` : '--';
    let antiTrapRule = '';

    const vegaBlocksCall = vegaCombo?.tone === 'PUT' || vegaCombo?.verdict === 'AVOID · IV CRUSH';
    const vegaBlocksPut = vegaCombo?.tone === 'CALL' || vegaCombo?.verdict === 'AVOID · IV CRUSH';

    if (bullScore >= 3 && bearScore <= 1 && !nearResistance && !vegaBlocksCall) {
      actionVerdict = 'BUY CALL (CE)';
      tone = 'CALL';
      suggestedContract = atmRow ? `${atmRow.strike} CE @ ₹${atmRow.callLtp.toFixed(1)}` : `${atm} CE`;
      antiTrapRule = `Vega + Order Flow + OI teeno CALL side aligned hain. Support ${supStrike} hold kar raha hai — Target: ${resStrike}.`;
    } else if (bearScore >= 3 && bullScore <= 1 && !nearSupport && !vegaBlocksPut) {
      actionVerdict = 'BUY PUT (PE)';
      tone = 'PUT';
      suggestedContract = atmRow ? `${atmRow.strike} PE @ ₹${atmRow.putLtp.toFixed(1)}` : `${atm} PE`;
      antiTrapRule = `Vega + Order Flow + OI teeno PUT side aligned hain. Resistance ${resStrike} par selling hai — Target: ${supStrike}.`;
    } else {
      actionVerdict = 'WAIT · NO BLIND ENTRY';
      tone = 'WAIT';
      if (vegaCombo?.verdict === 'AVOID · IV CRUSH') {
        suggestedContract = `IV Crush (${vegaCombo.vegaMetrics.avgIv}%) · Wait >${resStrike} or <${supStrike}`;
        antiTrapRule = vegaCombo.guidance;
      } else if (nearResistance) {
        suggestedContract = `Watch ${resStrike} Rejection → ${atm} PE | Breakout > ${resStrike} → ${atm} CE`;
        antiTrapRule = `Price Call Resistance (${resStrike}, OI ${fmtQty(callResRow?.callOi ?? 0)}) ke paas hai — yahan CALL trap ho sakta hai! Rejection par PUT ya ${resStrike} cross hone par CALL lein.`;
      } else if (nearSupport) {
        suggestedContract = `Watch ${supStrike} Bounce → ${atm} CE | Breakdown < ${supStrike} → ${atm} PE`;
        antiTrapRule = `Price Put Support (${supStrike}, OI ${fmtQty(putSupRow?.putOi ?? 0)}) par khadi hai — yahan PUT trap ho sakta hai! Bounce par CALL ya ${supStrike} tutne par PUT lein.`;
      } else {
        suggestedContract = `CE > ${resStrike} | PE < ${supStrike} (ATM ${atm})`;
        antiTrapRule = `Vega, OI aur Order Book teeno ek disha me confirm nahi hain (${supStrike} Put Floor vs ${resStrike} Call Wall). Breakout ya Wall Rejection ka wait karein.`;
      }
    }

    const optionAdvisor = {
      actionVerdict,
      tone,
      suggestedContract,
      antiTrapRule,
      reasons,
      resStrike,
      supStrike,
      maxPain: bookData?.maxPain ?? null,
      totalCallChg,
      totalPutChg,
      vegaCombo,
    };

    return {
      atm,
      levels: enriched,
      totalBidQty,
      totalAskQty,
      totalVolume,
      totalCallVol,
      totalPutVol,
      maxLevelQty,
      maxLevelVol,
      bidPct,
      askPct,
      netImbalancePct,
      topInstitutionalWalls,
      optionAdvisor,
      vegaCombo,
    };
  }, [bookData, meta.canonical, meta.step, liveSpot, bookMode]);

  const currentVegaDiff =
    domAnalytics.vegaCombo?.vegaMetrics.difference ??
    selectedIndex?.difference ??
    marketDataHistory[marketDataHistory.length - 1]?.difference ??
    0;

  useEffect(() => {
    if (!liveSpot) return;
    const prev = prevTickRef.current;
    const priceDelta = prev && prev.id === selectedIndexId ? Number((liveSpot - prev.price).toFixed(2)) : 0;
    const vegaShift = prev && prev.id === selectedIndexId ? Number((currentVegaDiff - prev.vegaDiff).toFixed(2)) : 0;

    if (!prev || prev.id !== selectedIndexId || priceDelta !== 0 || Math.abs(vegaShift) >= 0.5) {
      const side: TickTapeEntry['side'] =
        priceDelta > 0 || vegaShift < 0 ? 'BID_LIFT' : priceDelta < 0 || vegaShift > 0 ? 'ASK_HIT' : 'NEUTRAL';

      const entry: TickTapeEntry = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: new Date().toLocaleTimeString('en-IN', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        }),
        price: liveSpot,
        delta: priceDelta,
        vegaDiff: currentVegaDiff,
        side,
        note:
          priceDelta !== 0
            ? `${priceDelta > 0 ? 'Lifted' : 'Hit'} ${Math.abs(priceDelta).toFixed(2)} pts`
            : vegaShift !== 0
            ? `Vega Δ ${vegaShift > 0 ? '+' : ''}${vegaShift.toFixed(1)}`
            : 'Snapshot Synced',
      };

      setTickTape((curr) => [entry, ...curr].slice(0, 14));
      prevTickRef.current = { id: selectedIndexId, price: liveSpot, vegaDiff: currentVegaDiff };
    }
  }, [liveSpot, currentVegaDiff, selectedIndexId]);

  const hasLiveBook =
    bookData &&
    bookData.symbol === meta.canonical &&
    bookData.source !== 'UNAVAILABLE' &&
    domAnalytics.levels.length > 0;

  return (
    <div className="hud-panel rounded-2xl p-5 lg:p-6 space-y-5">
      {/* Header Row */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-[10px] font-mono font-bold text-cyan-400 tracking-wider">
            <Layers size={13} />
            <span>REAL-TIME DEPTH OF MARKET (DOM) & ORDER FLOW IMBALANCE</span>
            <span aria-hidden="true">·</span>
            <span className={hasLiveBook ? 'text-emerald-400' : 'text-amber-400'}>
              {hasLiveBook ? `${bookData?.source} (${bookData?.activeExpiry})` : 'SYNCING EXCHANGE BOOK'}
            </span>
          </div>
          <h3 className="text-lg lg:text-xl font-display font-black text-slate-900 dark:text-white mt-1 flex items-center gap-3">
            <span>{meta.label} Order Flow Ladder</span>
            <span className="font-mono text-sm text-cyan-400 font-extrabold">
              ₹{liveSpot.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
          </h3>
        </div>

        {/* Mode Tabs & Refresh */}
        <div className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
          <div className="flex items-center gap-1 p-1 rounded-lg bg-black/5 dark:bg-slate-950 border border-black/5 dark:border-white/10">
            {(
              [
                { id: 'COMBINED', label: 'COMBINED FLOW' },
                { id: 'CALL_BOOK', label: 'CALL BOOK' },
                { id: 'PUT_BOOK', label: 'PUT BOOK' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                onClick={() => setBookMode(tab.id)}
                className={`px-2.5 py-1.5 rounded-md font-bold transition-colors ${
                  bookMode === tab.id
                    ? 'bg-cyan-500 text-slate-950'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {bookData?.expiryDates && bookData.expiryDates.length > 0 && (
            <select
              value={selectedExpiry || bookData.activeExpiry || ''}
              onChange={(e) => {
                const exp = e.target.value;
                selectedExpiryRef.current = exp;
                setSelectedExpiry(exp);
                fetchOrderBook(true, exp);
              }}
              className="px-2.5 py-2 rounded-lg bg-black/10 dark:bg-slate-950 border border-black/10 dark:border-white/10 text-slate-900 dark:text-cyan-300 font-bold"
            >
              {bookData.expiryDates.slice(0, 5).map((exp) => (
                <option key={exp} value={exp}>
                  Exp: {exp}
                </option>
              ))}
            </select>
          )}

          <button
            onClick={() => fetchOrderBook(true)}
            disabled={isLoading}
            title="Automatic har 5s (market open) / 20s par sync ho raha hai — click karke turant refresh bhi kar sakte hain"
            className="px-3 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/35 text-emerald-500 dark:text-emerald-300 font-bold flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
            <span>
              {isLoading
                ? 'AUTO SYNCING...'
                : `AUTO SYNC (${marketHoursService.getStatus().isOpen ? '5s' : '20s'}) · ${lastSyncedAt}`}
            </span>
          </button>
        </div>
      </div>

      {/* CALL vs PUT Current Option Chain Direction Advisor (Anti-Trap Guard) */}
      {hasLiveBook && (
        <div
          className={`rounded-xl p-4 border font-mono space-y-2.5 ${
            domAnalytics.optionAdvisor.tone === 'CALL'
              ? 'bg-emerald-500/10 border-emerald-500/40'
              : domAnalytics.optionAdvisor.tone === 'PUT'
              ? 'bg-rose-500/10 border-rose-500/40'
              : 'bg-amber-500/10 border-amber-500/40'
          }`}
        >
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <span
                className={`px-2.5 py-1 rounded-md text-xs font-black tracking-wide ${
                  domAnalytics.optionAdvisor.tone === 'CALL'
                    ? 'bg-emerald-500 text-slate-950'
                    : domAnalytics.optionAdvisor.tone === 'PUT'
                    ? 'bg-rose-500 text-white'
                    : 'bg-amber-400 text-slate-950'
                }`}
              >
                {domAnalytics.optionAdvisor.actionVerdict}
              </span>
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                {domAnalytics.optionAdvisor.suggestedContract}
              </span>
            </div>
            <div className="text-[11px] text-slate-700 dark:text-slate-300 flex flex-wrap items-center gap-3">
              <span>
                Put Sup: <strong className="text-emerald-500">{domAnalytics.optionAdvisor.supStrike}</strong>
              </span>
              <span>
                Call Res: <strong className="text-rose-400">{domAnalytics.optionAdvisor.resStrike}</strong>
              </span>
              <span>
                MaxPain: <strong className="text-cyan-400">{domAnalytics.optionAdvisor.maxPain ?? '—'}</strong>
              </span>
            </div>
          </div>

          <div className="text-[11px] font-sans font-medium text-slate-800 dark:text-slate-200 leading-relaxed">
            {domAnalytics.optionAdvisor.antiTrapRule}
          </div>

          <div className="flex flex-wrap gap-2 text-[10px] text-slate-600 dark:text-slate-400">
            {domAnalytics.optionAdvisor.reasons.map((r, i) => (
              <span
                key={i}
                className="px-2 py-0.5 rounded bg-black/5 dark:bg-white/5 border border-black/10 dark:border-white/10"
              >
                {r}
              </span>
            ))}
          </div>
        </div>
      )}

      {/* Imbalance Gauge & Institutional Telemetry Bar */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
        {/* Resting Bid vs Ask Pressure Gauge */}
        <div className="lg:col-span-6 p-3.5 rounded-xl bg-black/5 dark:bg-white/[0.02] border border-black/5 dark:border-white/10 font-mono">
          <div className="flex items-center justify-between text-[11px] mb-2">
            <span className="font-bold text-emerald-400">
              {bookMode === 'COMBINED' ? 'BULL DEMAND' : 'BID QTY'}: {fmtQty(domAnalytics.totalBidQty)} ({domAnalytics.bidPct}%)
            </span>
            <span
              className={`font-black ${
                domAnalytics.netImbalancePct >= 10
                  ? 'text-emerald-400'
                  : domAnalytics.netImbalancePct <= -10
                  ? 'text-rose-400'
                  : 'text-amber-400'
              }`}
            >
              NET IMB {domAnalytics.netImbalancePct > 0 ? '+' : ''}
              {domAnalytics.netImbalancePct}%
            </span>
            <span className="font-bold text-rose-400">
              {bookMode === 'COMBINED' ? 'BEAR SUPPLY' : 'ASK QTY'}: {fmtQty(domAnalytics.totalAskQty)} ({domAnalytics.askPct}%)
            </span>
          </div>
          <div className="h-2.5 w-full rounded-full bg-rose-500/30 overflow-hidden flex">
            <div
              className="h-full bg-emerald-400 transition-all duration-300"
              style={{ width: `${domAnalytics.bidPct}%` }}
            />
          </div>
        </div>

        {/* Institutional Volume & Vega Flow Metrics */}
        <div className="lg:col-span-6 grid grid-cols-3 gap-3 font-mono">
          <div className="p-3 rounded-xl bg-black/5 dark:bg-white/[0.02] border border-black/5 dark:border-white/10">
            <div className="text-[10px] text-slate-400">ATM ZONE VOL</div>
            <div className="text-sm font-black text-slate-900 dark:text-white mt-0.5">
              {fmtQty(domAnalytics.totalVolume)}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              CE {fmtQty(domAnalytics.totalCallVol)} / PE {fmtQty(domAnalytics.totalPutVol)}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-black/5 dark:bg-white/[0.02] border border-black/5 dark:border-white/10">
            <div className="text-[10px] text-slate-400">VEGA × IV FUSION</div>
            <div className="text-sm font-black text-cyan-400 mt-0.5">
              {domAnalytics.vegaCombo
                ? `CE ${domAnalytics.vegaCombo.vegaMetrics.atmCallIv}% / PE ${domAnalytics.vegaCombo.vegaMetrics.atmPutIv}%`
                : activeYahooQuote
                ? `${activeYahooQuote.low.toFixed(0)}–${activeYahooQuote.high.toFixed(0)}`
                : '—'}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              BS Vega Δ {currentVegaDiff >= 0 ? '+' : ''}{currentVegaDiff.toFixed(1)}
              {domAnalytics.vegaCombo ? ` · ${domAnalytics.vegaCombo.vegaMetrics.regime.replace('IV_', '')}` : ''}
            </div>
          </div>

          <div className="p-3 rounded-xl bg-black/5 dark:bg-white/[0.02] border border-black/5 dark:border-white/10">
            <div className="text-[10px] text-slate-400">DOM BIAS</div>
            <div
              className={`text-sm font-black mt-0.5 flex items-center gap-1 ${
                domAnalytics.netImbalancePct >= 8
                  ? 'text-emerald-400'
                  : domAnalytics.netImbalancePct <= -8
                  ? 'text-rose-400'
                  : 'text-amber-400'
              }`}
            >
              {domAnalytics.netImbalancePct >= 8 ? (
                <>
                  <ArrowUpRight size={14} /> ACCUMULATION
                </>
              ) : domAnalytics.netImbalancePct <= -8 ? (
                <>
                  <ArrowDownRight size={14} /> DISTRIBUTION
                </>
              ) : (
                'BALANCED'
              )}
            </div>
            <div className="text-[10px] text-slate-400 mt-0.5">
              ATM {domAnalytics.atm || '—'} · PCR {bookData?.pcr ?? '—'}
            </div>
          </div>
        </div>
      </div>

      {/* Main Split: DOM Depth Ladder (8 cols) + Institutional Liquidity Walls & Tick Tape (4 cols) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        {/* DOM Ladder */}
        <div className="lg:col-span-8 rounded-xl border border-black/10 dark:border-white/10 overflow-hidden bg-slate-950 text-slate-100 font-mono">
          <div className="grid grid-cols-12 bg-slate-900 px-3 py-2 text-[10px] font-black text-slate-400 uppercase tracking-wider border-b border-slate-800 text-center">
            <div className="col-span-3 text-right pr-2 text-emerald-400">
              {bookMode === 'COMBINED' ? 'DEMAND / BID' : 'BID QTY'}
            </div>
            <div className="col-span-2 text-slate-200">STRIKE</div>
            <div className="col-span-3 text-left pl-2 text-rose-400">
              {bookMode === 'COMBINED' ? 'SUPPLY / ASK' : 'ASK QTY'}
            </div>
            <div className="col-span-2">VOLUME</div>
            <div className="col-span-2">IMBALANCE</div>
          </div>

          {!hasLiveBook ? (
            <div className="p-8 text-center text-xs text-slate-400">
              {isLoading ? 'Loading live exchange order book depth...' : 'Exchange order book snapshot unavailable.'}
            </div>
          ) : (
            <div className="divide-y divide-slate-900 max-h-[380px] overflow-y-auto custom-scrollbar">
              {domAnalytics.levels.map((lvl) => {
                const bidWidth = Math.min(100, (lvl.bidQty / domAnalytics.maxLevelQty) * 100);
                const askWidth = Math.min(100, (lvl.askQty / domAnalytics.maxLevelQty) * 100);
                const volWidth = Math.min(100, (lvl.vol / domAnalytics.maxLevelVol) * 100);

                return (
                  <div
                    key={lvl.strike}
                    className={`grid grid-cols-12 items-center text-[11px] py-2 px-3 transition-colors hover:bg-slate-900/90 ${
                      lvl.isAtm ? 'bg-cyan-500/10 ring-1 ring-inset ring-cyan-500/40' : ''
                    }`}
                  >
                    {/* BID / DEMAND BAR */}
                    <div className="col-span-3 relative flex items-center justify-end pr-2 h-6">
                      <div
                        className="absolute right-0 top-0.5 bottom-0.5 bg-emerald-500/25 rounded-l transition-all duration-300"
                        style={{ width: `${bidWidth}%` }}
                      />
                      <span className={`relative z-10 font-bold ${lvl.imbSide === 'BUY' ? 'text-emerald-300' : 'text-slate-300'}`}>
                        {fmtQty(lvl.bidQty)}
                      </span>
                    </div>

                    {/* STRIKE + LTP */}
                    <div className="col-span-2 text-center leading-tight">
                      <div className={`font-black ${lvl.isAtm ? 'text-cyan-400' : 'text-white'}`}>
                        {lvl.strike}
                      </div>
                      <div className="text-[9px] text-slate-400">
                        {bookMode === 'PUT_BOOK'
                          ? `PE ₹${lvl.putLtp.toFixed(1)}`
                          : bookMode === 'CALL_BOOK'
                          ? `CE ₹${lvl.callLtp.toFixed(1)}`
                          : `${lvl.callLtp.toFixed(0)} / ${lvl.putLtp.toFixed(0)}`}
                      </div>
                    </div>

                    {/* ASK / SUPPLY BAR */}
                    <div className="col-span-3 relative flex items-center justify-start pl-2 h-6">
                      <div
                        className="absolute left-0 top-0.5 bottom-0.5 bg-rose-500/25 rounded-r transition-all duration-300"
                        style={{ width: `${askWidth}%` }}
                      />
                      <span className={`relative z-10 font-bold ${lvl.imbSide === 'SELL' ? 'text-rose-300' : 'text-slate-300'}`}>
                        {fmtQty(lvl.askQty)}
                      </span>
                    </div>

                    {/* VOLUME FOOTPRINT */}
                    <div className="col-span-2 relative flex items-center justify-center h-6">
                      <div
                        className={`absolute left-1 right-1 bottom-0.5 h-1 rounded ${
                          lvl.isInstitutionalBlock ? 'bg-amber-400' : 'bg-cyan-500/50'
                        }`}
                        style={{ width: `${Math.max(8, volWidth)}%` }}
                      />
                      <span className="relative z-10 flex items-center gap-1 text-[10px] font-bold text-slate-200">
                        {lvl.isInstitutionalBlock && <Flame size={10} className="text-amber-400" />}
                        {fmtQty(lvl.vol)}
                      </span>
                    </div>

                    {/* IMBALANCE RATIO */}
                    <div className="col-span-2 text-center font-bold text-[10px]">
                      {lvl.imbSide === 'BUY' ? (
                        <span className="text-emerald-400">{lvl.ratio}x BUY</span>
                      ) : lvl.imbSide === 'SELL' ? (
                        <span className="text-rose-400">{lvl.ratio}x SELL</span>
                      ) : (
                        <span className="text-slate-500">{lvl.ratio > 0 ? `${lvl.ratio}x` : '—'}</span>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Institutional Walls & Live Ticker Flow Tape */}
        <div className="lg:col-span-4 flex flex-col gap-4 font-mono">
          {/* Top Resting Liquidity Walls */}
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100">
            <div className="text-[10px] font-black text-amber-400 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <Flame size={12} /> TOP INSTITUTIONAL LIQUIDITY WALLS
            </div>
            <div className="space-y-2">
              {domAnalytics.topInstitutionalWalls.length === 0 ? (
                <div className="text-[11px] text-slate-500">Waiting for depth snapshot...</div>
              ) : (
                domAnalytics.topInstitutionalWalls.map((wall) => {
                  const dominantBuy = wall.bidQty >= wall.askQty;
                  return (
                    <div
                      key={wall.strike}
                      className="flex items-center justify-between text-[11px] py-1.5 border-b border-slate-900 last:border-0"
                    >
                      <div>
                        <span className="font-black text-white">{wall.strike}</span>
                        <span className="text-slate-500 ml-1.5 text-[10px]">Vol {fmtQty(wall.vol)}</span>
                      </div>
                      <div className={`font-bold ${dominantBuy ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {dominantBuy ? `BID ${fmtQty(wall.bidQty)}` : `ASK ${fmtQty(wall.askQty)}`}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          {/* Live Ticker Order-Flow Tape */}
          <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 text-slate-100 flex-1">
            <div className="text-[10px] font-black text-cyan-400 uppercase tracking-wider mb-2.5 flex items-center gap-1.5">
              <Activity size={12} /> LIVE TICKER ORDER FLOW TAPE
            </div>
            <div className="space-y-1.5 max-h-[210px] overflow-y-auto custom-scrollbar">
              {tickTape.length === 0 ? (
                <div className="text-[11px] text-slate-500">Listening for live ticker updates...</div>
              ) : (
                tickTape.map((t) => (
                  <div
                    key={t.id}
                    className="flex items-center justify-between text-[10px] py-1 border-b border-slate-900/80 last:border-0"
                  >
                    <span className="text-slate-500">{t.time}</span>
                    <span className="font-bold text-slate-200">
                      ₹{t.price.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                    </span>
                    <span
                      className={`font-bold ${
                        t.side === 'BID_LIFT'
                          ? 'text-emerald-400'
                          : t.side === 'ASK_HIT'
                          ? 'text-rose-400'
                          : 'text-slate-400'
                      }`}
                    >
                      {t.note}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Footer note when dark/light mode */}
      <div className={`text-[10px] font-mono flex items-center justify-between ${darkMode ? 'text-slate-500' : 'text-slate-600'}`}>
        <span>Book depth reflects live exchange buy/sell quantities & traded volume across ATM ±6 strikes.</span>
        <span>Imbalance threshold ≥ 1.75x</span>
      </div>
    </div>
  );
};
