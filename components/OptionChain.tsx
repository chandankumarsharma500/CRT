import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { RefreshCw, ArrowUpRight, ArrowDownRight, Crosshair, Info } from 'lucide-react';
import { yahooFinanceService, YahooQuote } from '../services/yahooFinanceService';
import { dhanService } from '../services/dhanService';
import { marketHoursService } from '../services/marketHoursService';

interface OptionChainProps {
  symbol?: string;
  spotPrice?: number;
  darkMode?: boolean;
}

interface OptionSideData {
  ltp: number;
  change: number;
  oi: number | null;
  chgOi: number | null;
  iv: number;
  delta: number;
  theta: number;
  gamma: number;
  volume: number;
}

interface OptionRow {
  strike: number;
  call: OptionSideData;
  put: OptionSideData;
}

interface ApiOptionChainResponse {
  source: 'DHAN_LIVE' | 'EXCHANGE_LIVE' | 'NSE_LIVE' | 'UNAVAILABLE';
  symbol: string;
  spotPrice: number;
  spotChange?: number;
  spotChangePercent?: number;
  expiryDates: string[];
  activeExpiry: string;
  pcr: number | null;
  totalCallOi: number;
  totalPutOi: number;
  maxPain: number | null;
  maxCallOiStrike: number | null;
  maxPutOiStrike: number | null;
  timestamp: number;
  message?: string;
  rows: Array<{
    strike: number;
    call: {
      ltp: number;
      change: number;
      oi: number;
      chgOi: number;
      iv: number;
      delta: number;
      theta: number;
      gamma: number;
      volume: number;
    };
    put: {
      ltp: number;
      change: number;
      oi: number;
      chgOi: number;
      iv: number;
      delta: number;
      theta: number;
      gamma: number;
      volume: number;
    };
  }>;
}

interface IndexMeta {
  canonical: string;
  label: string;
  yahooId: string;
  step: number;
  baseIv: number;
}

const INDEX_LIST: IndexMeta[] = [
  { canonical: 'NIFTY', label: 'NIFTY 50', yahooId: 'nifty', step: 50, baseIv: 13.4 },
  { canonical: 'BANKNIFTY', label: 'BANK NIFTY', yahooId: 'bank_nifty', step: 100, baseIv: 15.6 },
  { canonical: 'FINNIFTY', label: 'FIN NIFTY', yahooId: 'fin_nifty', step: 50, baseIv: 14.2 },
  { canonical: 'MIDCPNIFTY', label: 'MIDCAP NIFTY', yahooId: 'midcap', step: 25, baseIv: 16.0 },
  { canonical: 'SENSEX', label: 'SENSEX', yahooId: 'sensex', step: 100, baseIv: 13.8 },
];

const EXTRA_INDEX_META: Record<string, IndexMeta> = {
  BANKEX: { canonical: 'BANKEX', label: 'BANKEX', yahooId: 'bankex', step: 100, baseIv: 15.8 },
  NIFTYIT: { canonical: 'NIFTYIT', label: 'NIFTY IT', yahooId: 'nifty_it', step: 100, baseIv: 16.5 },
  NIFTYAUTO: { canonical: 'NIFTYAUTO', label: 'NIFTY AUTO', yahooId: 'nifty_auto', step: 100, baseIv: 16.0 },
};

function normalizeSymbol(raw?: string): string {
  const s = (raw || 'NIFTY').trim().toUpperCase();
  if (s === 'NIFTY 50' || s === 'NIFTY50' || s === 'NIFTY') return 'NIFTY';
  if (s === 'BANK NIFTY' || s === 'NIFTY BANK' || s === 'BANKNIFTY') return 'BANKNIFTY';
  if (s === 'FIN NIFTY' || s === 'NIFTY FINANCIAL' || s === 'FINNIFTY') return 'FINNIFTY';
  if (s === 'MIDCAP' || s === 'MIDCAP 50' || s === 'NIFTY MIDCAP' || s === 'MIDCPNIFTY') return 'MIDCPNIFTY';
  if (s === 'BSE SENSEX' || s === 'SENSEX') return 'SENSEX';
  if (EXTRA_INDEX_META[s]) return s;
  return 'NIFTY';
}

function getIndexMeta(canonical: string): IndexMeta {
  return (
    INDEX_LIST.find((item) => item.canonical === canonical) ||
    EXTRA_INDEX_META[canonical] ||
    INDEX_LIST[0]
  );
}

function normPdf(x: number): number {
  return Math.exp(-0.5 * x * x) / Math.sqrt(2 * Math.PI);
}

function normCdf(x: number): number {
  const sign = x < 0 ? -1 : 1;
  const absX = Math.abs(x) / Math.sqrt(2);
  const t = 1 / (1 + 0.3275911 * absX);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - (((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t) * Math.exp(-absX * absX);
  return 0.5 * (1 + sign * erf);
}

const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseExpiryTimestampIst(expiryStr: string): number | null {
  if (!expiryStr) return null;
  const isoMatch = expiryStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const ms = Date.parse(`${y}-${m}-${d}T15:30:00+05:30`);
    return Number.isNaN(ms) ? null : ms;
  }
  const parsed = new Date(expiryStr);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.getTime();
}

function parseExpiryToDays(expiryStr: string): number {
  const expiryMs = parseExpiryTimestampIst(expiryStr);
  if (expiryMs === null) return 5;
  const diffDays = (expiryMs - Date.now()) / 86400000;
  return Math.max(0.25, diffDays);
}

function formatExpiryChip(expiryStr: string): string {
  if (!expiryStr) return '—';
  const isoMatch = expiryStr.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (isoMatch) {
    const [, y, m, d] = isoMatch;
    const monthIdx = Number(m) - 1;
    const monthName = MONTH_NAMES[monthIdx] || m;
    const currentYear = String(new Date().getFullYear());
    return y !== currentYear ? `${d} ${monthName} '${y.slice(2)}` : `${d} ${monthName}`;
  }
  return expiryStr;
}

function computeBlackScholesGreeks(
  spot: number,
  strike: number,
  daysToExpiry: number,
  ivPercent: number,
  r = 0.068
) {
  const S = Math.max(1, spot);
  const K = Math.max(1, strike);
  const T = Math.max(1 / 365, daysToExpiry / 365);
  const sigma = Math.max(0.03, ivPercent / 100);
  const sqrtT = Math.sqrt(T);

  const d1 = (Math.log(S / K) + (r + 0.5 * sigma * sigma) * T) / (sigma * sqrtT);
  const d2 = d1 - sigma * sqrtT;

  const nd1 = normCdf(d1);
  const nd2 = normCdf(d2);
  const discount = Math.exp(-r * T);

  const callPrice = Math.max(0.05, S * nd1 - K * discount * nd2);
  const putPrice = Math.max(0.05, K * discount * normCdf(-d2) - S * normCdf(-d1));

  const callDelta = nd1;
  const putDelta = nd1 - 1;
  const gamma = normPdf(d1) / (S * sigma * sqrtT);
  const callThetaAnnual = -(S * normPdf(d1) * sigma) / (2 * sqrtT) - r * K * discount * nd2;
  const putThetaAnnual = -(S * normPdf(d1) * sigma) / (2 * sqrtT) + r * K * discount * normCdf(-d2);

  return {
    callPrice: Number(callPrice.toFixed(2)),
    putPrice: Number(putPrice.toFixed(2)),
    callDelta: Number(callDelta.toFixed(2)),
    putDelta: Number(putDelta.toFixed(2)),
    gamma: Number(gamma.toFixed(5)),
    callTheta: Number((callThetaAnnual / 365).toFixed(2)),
    putTheta: Number((putThetaAnnual / 365).toFixed(2)),
  };
}

// Invert Black-Scholes from real market LTP using bounded bisection
function solveImpliedVolFromLtp(
  marketPrice: number,
  spot: number,
  strike: number,
  daysToExpiry: number,
  isCall: boolean,
  fallbackIv: number,
  r = 0.068
): number {
  if (!Number.isFinite(marketPrice) || marketPrice <= 0.1 || spot <= 0 || strike <= 0) {
    return fallbackIv;
  }
  const T = Math.max(1 / 365, daysToExpiry / 365);
  const discount = Math.exp(-r * T);
  const intrinsic = isCall ? Math.max(0, spot - strike * discount) : Math.max(0, strike * discount - spot);
  if (marketPrice <= intrinsic + 0.15) {
    return fallbackIv;
  }

  let low = 3;
  let high = 120;
  for (let iter = 0; iter < 18; iter++) {
    const mid = (low + high) * 0.5;
    const bs = computeBlackScholesGreeks(spot, strike, daysToExpiry, mid, r);
    const modelPrice = isCall ? bs.callPrice : bs.putPrice;
    if (modelPrice > marketPrice) {
      high = mid;
    } else {
      low = mid;
    }
  }
  const solved = Number(((low + high) * 0.5).toFixed(1));
  if (solved <= 3.1 || solved >= 119.5) return fallbackIv;
  return solved;
}

function buildTheoreticalChain(
  spot: number,
  step: number,
  baseIv: number,
  daysToExpiry: number,
  halfWindow = 15
): OptionRow[] {
  const atmStrike = Math.round(spot / step) * step;
  const rows: OptionRow[] = [];

  for (let i = -halfWindow; i <= halfWindow; i++) {
    const strike = atmStrike + i * step;
    if (strike <= 0) continue;

    const moneyness = (strike - spot) / Math.max(1, spot);
    const skew = moneyness < 0 ? Math.abs(moneyness) * 55 : Math.abs(moneyness) * 28;
    const callIv = Number((baseIv + skew * 0.92).toFixed(1));
    const putIv = Number((baseIv + skew * 1.08 + (moneyness < 0 ? 0.6 : 0)).toFixed(1));

    const callBs = computeBlackScholesGreeks(spot, strike, daysToExpiry, callIv);
    const putBs = computeBlackScholesGreeks(spot, strike, daysToExpiry, putIv);

    rows.push({
      strike,
      call: {
        ltp: callBs.callPrice,
        change: 0,
        oi: null,
        chgOi: null,
        iv: callIv,
        delta: callBs.callDelta,
        theta: callBs.callTheta,
        gamma: callBs.gamma,
        volume: 0,
      },
      put: {
        ltp: putBs.putPrice,
        change: 0,
        oi: null,
        chgOi: null,
        iv: putIv,
        delta: putBs.putDelta,
        theta: putBs.putTheta,
        gamma: putBs.gamma,
        volume: 0,
      },
    });
  }

  return rows;
}

export const OptionChain: React.FC<OptionChainProps> = ({
  symbol: propSymbol,
  spotPrice: propSpotPrice,
}) => {
  const [selectedSymbol, setSelectedSymbol] = useState<string>(() => normalizeSymbol(propSymbol));
  const [quotes, setQuotes] = useState<Record<string, YahooQuote>>(() => yahooFinanceService.getAllQuotes());
  const [selectedExpiry, setSelectedExpiry] = useState<string>('');
  const [strikeWindow, setStrikeWindow] = useState<10 | 15 | 0>(10);
  const [apiData, setApiData] = useState<ApiOptionChainResponse | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [lastUpdatedStr, setLastUpdatedStr] = useState<string>('');
  const atmRowRef = useRef<HTMLDivElement | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (propSymbol) {
      setSelectedSymbol(normalizeSymbol(propSymbol));
      setSelectedExpiry('');
      setApiData(null);
    }
  }, [propSymbol]);

  useEffect(() => {
    const unsubscribe = yahooFinanceService.subscribe((updatedQuotes) => {
      setQuotes({ ...updatedQuotes });
    });
    return () => unsubscribe();
  }, []);

  const meta = useMemo(() => getIndexMeta(selectedSymbol), [selectedSymbol]);
  const liveYahooQuote = quotes[meta.yahooId];

  // Prioritize exact exchange spot matching the option chain when live exchange data is present
  const activeSpot = useMemo(() => {
    if (apiData && apiData.symbol === meta.canonical && apiData.source !== 'UNAVAILABLE' && apiData.spotPrice > 0) {
      return apiData.spotPrice;
    }
    if (liveYahooQuote && liveYahooQuote.price > 0) {
      return liveYahooQuote.price;
    }
    if (propSpotPrice && propSpotPrice > 0) {
      return propSpotPrice;
    }
    return 25000;
  }, [apiData, meta.canonical, liveYahooQuote, propSpotPrice]);

  const fetchOptionChain = useCallback(
    async (force = false) => {
      setIsLoading(true);
      try {
        const dhanCfg = dhanService.getConfig();
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        if (dhanCfg?.accessToken && dhanCfg?.clientId) {
          headers['access-token'] = dhanCfg.accessToken;
          headers['client-id'] = dhanCfg.clientId;
        }

        const resp = await fetch('/api/option-chain', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            symbol: meta.canonical,
            expiry: selectedExpiry,
            force,
          }),
        });

        if (resp.ok) {
          const json = (await resp.json()) as ApiOptionChainResponse;
          setApiData(json);
          setLastUpdatedStr(
            new Date(json.timestamp || Date.now()).toLocaleTimeString('en-IN', {
              hour: '2-digit',
              minute: '2-digit',
              second: '2-digit',
              hour12: false,
            })
          );
        }
      } catch {
        // Fallback handled seamlessly below
      } finally {
        setIsLoading(false);
      }
    },
    [meta.canonical, selectedExpiry]
  );

  useEffect(() => {
    fetchOptionChain(false);
    const interval = setInterval(() => {
      const status = marketHoursService.getStatus();
      if (status.isOpen) {
        fetchOptionChain(false);
      }
    }, 15000);
    return () => clearInterval(interval);
  }, [fetchOptionChain]);

  const expiryList = useMemo(() => {
    if (apiData && apiData.symbol === meta.canonical && apiData.expiryDates.length > 0) {
      return apiData.expiryDates;
    }
    return [];
  }, [apiData, meta.canonical]);

  const activeExpiry =
    (selectedExpiry && expiryList.includes(selectedExpiry) ? selectedExpiry : '') ||
    (apiData?.symbol === meta.canonical ? apiData.activeExpiry : '') ||
    expiryList[0] ||
    '';
  const daysToExpiry = useMemo(() => parseExpiryToDays(activeExpiry), [activeExpiry]);

  const { displayRows, atmStrike, maxOiValue } = useMemo(() => {
    const step = meta.step;
    const atm = Math.round(activeSpot / step) * step;

    let allRows: OptionRow[] = [];
    const hasMatchingRows =
      apiData &&
      apiData.symbol === meta.canonical &&
      apiData.source !== 'UNAVAILABLE' &&
      apiData.rows.length > 0;

    if (hasMatchingRows && apiData) {
      allRows = apiData.rows.map((r) => {
        const effectiveCallIv =
          r.call.iv > 0
            ? r.call.iv
            : solveImpliedVolFromLtp(r.call.ltp, activeSpot, r.strike, daysToExpiry, true, meta.baseIv);
        const effectivePutIv =
          r.put.iv > 0
            ? r.put.iv
            : solveImpliedVolFromLtp(r.put.ltp, activeSpot, r.strike, daysToExpiry, false, meta.baseIv);

        const callBs = computeBlackScholesGreeks(activeSpot, r.strike, daysToExpiry, effectiveCallIv);
        const putBs = computeBlackScholesGreeks(activeSpot, r.strike, daysToExpiry, effectivePutIv);

        return {
          strike: r.strike,
          call: {
            ltp: r.call.ltp,
            change: r.call.change,
            oi: r.call.oi,
            chgOi: r.call.chgOi,
            iv: effectiveCallIv,
            delta: r.call.delta !== 0 ? r.call.delta : callBs.callDelta,
            theta: r.call.theta !== 0 ? r.call.theta : callBs.callTheta,
            gamma: r.call.gamma !== 0 ? r.call.gamma : callBs.gamma,
            volume: r.call.volume,
          },
          put: {
            ltp: r.put.ltp,
            change: r.put.change,
            oi: r.put.oi,
            chgOi: r.put.chgOi,
            iv: effectivePutIv,
            delta: r.put.delta !== 0 ? r.put.delta : putBs.putDelta,
            theta: r.put.theta !== 0 ? r.put.theta : putBs.putTheta,
            gamma: r.put.gamma !== 0 ? r.put.gamma : putBs.gamma,
            volume: r.put.volume,
          },
        };
      });
    } else {
      allRows = buildTheoreticalChain(activeSpot, step, meta.baseIv, daysToExpiry, 20);
    }

    let filtered = allRows;
    if (strikeWindow > 0 && allRows.length > 0) {
      const maxDist = strikeWindow * step;
      const sliced = allRows.filter((r) => Math.abs(r.strike - atm) <= maxDist);
      if (sliced.length > 0) {
        filtered = sliced;
      }
    }

    let maxOi = 1;
    for (const r of filtered) {
      if ((r.call.oi ?? 0) > maxOi) maxOi = r.call.oi ?? 1;
      if ((r.put.oi ?? 0) > maxOi) maxOi = r.put.oi ?? 1;
    }

    return { displayRows: filtered, atmStrike: atm, maxOiValue: maxOi };
  }, [apiData, meta.canonical, activeSpot, meta.step, meta.baseIv, daysToExpiry, strikeWindow]);

  const scrollToAtm = useCallback(() => {
    if (atmRowRef.current) {
      atmRowRef.current.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (atmRowRef.current && scrollContainerRef.current) {
        atmRowRef.current.scrollIntoView({ block: 'center' });
      }
    }, 150);
    return () => clearTimeout(timer);
  }, [meta.canonical, activeExpiry, displayRows.length]);

  const fmtOi = (n: number | null) => {
    if (n === null || n === undefined) return '—';
    const abs = Math.abs(n);
    const sign = n < 0 ? '-' : '';
    if (abs >= 10000000) return `${sign}${(abs / 10000000).toFixed(2)}Cr`;
    if (abs >= 100000) return `${sign}${(abs / 100000).toFixed(2)}L`;
    if (abs >= 1000) return `${sign}${(abs / 1000).toFixed(1)}k`;
    return n.toString();
  };

  const isLiveOi =
    apiData?.source === 'DHAN_LIVE' ||
    apiData?.source === 'EXCHANGE_LIVE' ||
    apiData?.source === 'NSE_LIVE';

  const sourceLabel =
    apiData?.source === 'DHAN_LIVE'
      ? 'DHANHQ LIVE OI'
      : apiData?.source === 'EXCHANGE_LIVE'
      ? 'EXCHANGE LIVE OI & LTP'
      : apiData?.source === 'NSE_LIVE'
      ? 'NSE INDIA LIVE OI'
      : 'BLACK-SCHOLES · LIVE SPOT';

  const hasExchangeSpot =
    apiData && apiData.symbol === meta.canonical && apiData.source !== 'UNAVAILABLE' && apiData.spotPrice > 0;
  const spotChange = hasExchangeSpot && typeof apiData?.spotChange === 'number'
    ? apiData.spotChange
    : (liveYahooQuote?.change ?? 0);
  const spotChangePct = hasExchangeSpot && typeof apiData?.spotChangePercent === 'number'
    ? apiData.spotChangePercent
    : (liveYahooQuote?.changePercent ?? 0);
  const isSpotUp = spotChange >= 0;

  return (
    <div className="flex flex-col h-full min-h-[560px] bg-slate-950 text-slate-100 rounded-xl border border-slate-800 overflow-hidden font-mono select-none">
      {/* Top Toolbar */}
      <div className="bg-slate-900/95 px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {!propSymbol ? (
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-950 rounded-lg border border-slate-800">
              {INDEX_LIST.map((idx) => (
                <button
                  key={idx.canonical}
                  onClick={() => {
                    setSelectedSymbol(idx.canonical);
                    setSelectedExpiry('');
                    setApiData(null);
                  }}
                  className={`px-2.5 py-1.5 rounded-md text-[11px] font-bold transition-colors ${
                    selectedSymbol === idx.canonical
                      ? 'bg-cyan-500 text-slate-950'
                      : 'text-slate-400 hover:text-white hover:bg-slate-900'
                  }`}
                >
                  {idx.canonical}
                </button>
              ))}
            </div>
          ) : (
            <div className="text-sm font-black text-white tracking-tight">{meta.label}</div>
          )}

          <div className="flex items-center gap-2 text-xs">
            <span className="text-slate-400">SPOT</span>
            <span className="text-sm font-black text-white">
              ₹{activeSpot.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
            </span>
            {(hasExchangeSpot || liveYahooQuote) && (
              <span className={`flex items-center gap-0.5 text-[11px] font-bold ${isSpotUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                {isSpotUp ? <ArrowUpRight size={12} /> : <ArrowDownRight size={12} />}
                {isSpotUp ? '+' : ''}
                {spotChange.toFixed(2)} ({isSpotUp ? '+' : ''}
                {spotChangePct.toFixed(2)}%)
              </span>
            )}
          </div>
        </div>

        {/* Strike Window & Sync Controls */}
        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          <div className="flex items-center gap-1 p-0.5 bg-slate-950 rounded-md border border-slate-800">
            {([10, 15, 0] as const).map((win) => (
              <button
                key={win}
                onClick={() => setStrikeWindow(win)}
                className={`px-2 py-1 rounded text-[10px] font-bold transition-colors ${
                  strikeWindow === win ? 'bg-slate-800 text-cyan-400' : 'text-slate-400 hover:text-white'
                }`}
              >
                {win === 0 ? 'ALL' : `±${win}`}
              </button>
            ))}
          </div>

          <button
            onClick={scrollToAtm}
            className="px-2.5 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold flex items-center gap-1 transition-colors"
            title="Center view on ATM strike"
          >
            <Crosshair size={12} className="text-cyan-400" />
            <span>ATM</span>
          </button>

          <button
            onClick={() => fetchOptionChain(true)}
            disabled={isLoading}
            className="px-2.5 py-1.5 rounded-md bg-cyan-500/15 hover:bg-cyan-500/25 border border-cyan-500/30 text-cyan-300 font-bold flex items-center gap-1.5 transition-colors disabled:opacity-60"
          >
            <RefreshCw size={12} className={isLoading ? 'animate-spin' : ''} />
            <span>{isLoading ? 'SYNCING' : 'REFRESH'}</span>
          </button>
        </div>
      </div>

      {/* Expiry Dates Selector Strip */}
      <div className="bg-slate-900/75 px-4 py-2 border-b border-slate-800 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          <span className="text-[10px] font-black text-slate-400 shrink-0 tracking-wider">EXPIRY</span>
          <div className="flex items-center gap-1.5">
            {(expiryList.length > 0 ? expiryList : activeExpiry ? [activeExpiry] : []).map((exp) => {
              const isSelected = exp === activeExpiry;
              const dte = Math.ceil(parseExpiryToDays(exp));
              return (
                <button
                  key={exp}
                  onClick={() => setSelectedExpiry(exp)}
                  className={`px-2.5 py-1 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors border ${
                    isSelected
                      ? 'bg-amber-500/15 border-amber-400 text-amber-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                  }`}
                >
                  {formatExpiryChip(exp)}
                  {isSelected && <span className="ml-1 text-[9px] opacity-80">({dte}D)</span>}
                </button>
              );
            })}
            {expiryList.length === 0 && !activeExpiry && (
              <span className="text-[11px] text-slate-500">Loading expiries...</span>
            )}
          </div>
        </div>
      </div>

      {/* Analytics Strip */}
      <div className="bg-slate-900/50 px-4 py-2 border-b border-slate-800/80 flex flex-wrap items-center justify-between gap-4 text-[11px]">
        <div className="flex flex-wrap items-center gap-5">
          <div>
            <span className="text-slate-500 mr-1.5">ATM</span>
            <span className="font-black text-cyan-400">{atmStrike}</span>
          </div>
          <div>
            <span className="text-slate-500 mr-1.5">PCR (OI)</span>
            <span
              className={`font-black ${
                apiData?.pcr == null
                  ? 'text-slate-400'
                  : apiData.pcr >= 1.15
                  ? 'text-emerald-400'
                  : apiData.pcr <= 0.75
                  ? 'text-rose-400'
                  : 'text-amber-300'
              }`}
            >
              {apiData?.pcr != null ? apiData.pcr.toFixed(2) : '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 mr-1.5">MAX PAIN</span>
            <span className="font-black text-white">
              {apiData?.maxPain != null ? apiData.maxPain : '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 mr-1.5">RESISTANCE (CE)</span>
            <span className="font-black text-rose-400">
              {apiData?.maxCallOiStrike != null ? apiData.maxCallOiStrike : '—'}
            </span>
          </div>
          <div>
            <span className="text-slate-500 mr-1.5">SUPPORT (PE)</span>
            <span className="font-black text-emerald-400">
              {apiData?.maxPutOiStrike != null ? apiData.maxPutOiStrike : '—'}
            </span>
          </div>
          {isLiveOi && (
            <div>
              <span className="text-slate-500 mr-1.5">TOTAL OI</span>
              <span className="text-rose-400 font-bold">CE {fmtOi(apiData?.totalCallOi ?? null)}</span>
              <span className="text-slate-600 mx-1">/</span>
              <span className="text-emerald-400 font-bold">PE {fmtOi(apiData?.totalPutOi ?? null)}</span>
            </div>
          )}
        </div>

        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <span className={`font-bold ${isLiveOi ? 'text-emerald-400' : 'text-amber-400'}`}>
            {sourceLabel}
          </span>
          {lastUpdatedStr && (
            <>
              <span aria-hidden="true">·</span>
              <span>{lastUpdatedStr}</span>
            </>
          )}
        </div>
      </div>

      {/* Upstream Fallback Notice only if live OI unavailable */}
      {!isLiveOi && apiData?.message && (
        <div className="bg-amber-500/10 border-b border-amber-500/20 px-4 py-1.5 flex items-center gap-2 text-[11px] text-amber-300 font-sans">
          <Info size={13} className="shrink-0 text-amber-400" />
          <span className="truncate">{apiData.message}</span>
        </div>
      )}

      {/* Column Headers */}
      <div className="grid grid-cols-11 bg-slate-900 border-b border-slate-800 py-2 px-2 text-[10px] font-black text-slate-400 text-center uppercase tracking-wider shrink-0">
        <div className="col-span-5 grid grid-cols-5 items-center">
          <span>CALL OI</span>
          <span>CHG OI</span>
          <span>IV %</span>
          <span>DELTA</span>
          <span className="text-emerald-400">CALL LTP</span>
        </div>
        <div className="col-span-1 text-slate-200 border-x border-slate-800">STRIKE</div>
        <div className="col-span-5 grid grid-cols-5 items-center">
          <span className="text-rose-400">PUT LTP</span>
          <span>DELTA</span>
          <span>IV %</span>
          <span>CHG OI</span>
          <span>PUT OI</span>
        </div>
      </div>

      {/* Option Chain Rows */}
      <div ref={scrollContainerRef} className="flex-1 overflow-y-auto custom-scrollbar divide-y divide-slate-900">
        {displayRows.map((row) => {
          const isAtm = row.strike === atmStrike;
          const isCallITM = row.strike < activeSpot;
          const isPutITM = row.strike > activeSpot;
          const isMaxCall = apiData?.maxCallOiStrike === row.strike;
          const isMaxPut = apiData?.maxPutOiStrike === row.strike;
          const isMaxPain = apiData?.maxPain === row.strike;

          const callOiWidth = row.call.oi ? Math.min(100, (row.call.oi / maxOiValue) * 100) : 0;
          const putOiWidth = row.put.oi ? Math.min(100, (row.put.oi / maxOiValue) * 100) : 0;

          return (
            <div
              key={row.strike}
              ref={isAtm ? atmRowRef : undefined}
              className={`grid grid-cols-11 items-center text-center text-[11px] transition-colors hover:bg-slate-900/90 ${
                isAtm ? 'bg-cyan-500/10 ring-1 ring-inset ring-cyan-500/40' : ''
              }`}
            >
              {/* CALL SIDE */}
              <div
                className={`col-span-5 grid grid-cols-5 items-center py-2 px-1 ${
                  isCallITM ? 'bg-amber-500/[0.06]' : ''
                }`}
              >
                <div className="relative flex items-center justify-end pr-2 h-6">
                  {callOiWidth > 0 && (
                    <div
                      className="absolute right-0 top-0.5 bottom-0.5 bg-rose-500/20 rounded-l"
                      style={{ width: `${callOiWidth}%` }}
                    />
                  )}
                  <span className={`relative z-10 ${isMaxCall ? 'text-rose-300 font-black' : 'text-slate-300'}`}>
                    {fmtOi(row.call.oi)}
                  </span>
                </div>

                <div
                  className={
                    row.call.chgOi == null
                      ? 'text-slate-600'
                      : row.call.chgOi >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }
                >
                  {row.call.chgOi != null && row.call.chgOi > 0 ? `+${fmtOi(row.call.chgOi)}` : fmtOi(row.call.chgOi)}
                </div>

                <div className="text-slate-400">{row.call.iv > 0 ? row.call.iv.toFixed(1) : '—'}</div>

                <div className="text-slate-400">{row.call.delta.toFixed(2)}</div>

                <div className="flex flex-col items-center leading-tight">
                  <span className="font-bold text-emerald-400">{row.call.ltp.toFixed(2)}</span>
                  {row.call.change !== 0 && (
                    <span className={`text-[9px] ${row.call.change >= 0 ? 'text-emerald-500' : 'text-rose-400'}`}>
                      {row.call.change > 0 ? `+${row.call.change.toFixed(2)}` : row.call.change.toFixed(2)}
                    </span>
                  )}
                </div>
              </div>

              {/* STRIKE */}
              <div
                className={`col-span-1 py-2.5 font-black border-x border-slate-800 flex flex-col items-center justify-center leading-tight ${
                  isAtm
                    ? 'bg-cyan-500 text-slate-950'
                    : isMaxPain
                    ? 'bg-amber-500/20 text-amber-300'
                    : 'bg-slate-900/70 text-slate-200'
                }`}
              >
                <span>{row.strike}</span>
                {isAtm && <span className="text-[8px] font-black tracking-widest">ATM</span>}
                {!isAtm && isMaxPain && <span className="text-[8px] font-bold">PAIN</span>}
              </div>

              {/* PUT SIDE */}
              <div
                className={`col-span-5 grid grid-cols-5 items-center py-2 px-1 ${
                  isPutITM ? 'bg-amber-500/[0.06]' : ''
                }`}
              >
                <div className="flex flex-col items-center leading-tight">
                  <span className="font-bold text-rose-400">{row.put.ltp.toFixed(2)}</span>
                  {row.put.change !== 0 && (
                    <span className={`text-[9px] ${row.put.change >= 0 ? 'text-emerald-400' : 'text-rose-500'}`}>
                      {row.put.change > 0 ? `+${row.put.change.toFixed(2)}` : row.put.change.toFixed(2)}
                    </span>
                  )}
                </div>

                <div className="text-slate-400">{row.put.delta.toFixed(2)}</div>

                <div className="text-slate-400">{row.put.iv > 0 ? row.put.iv.toFixed(1) : '—'}</div>

                <div
                  className={
                    row.put.chgOi == null
                      ? 'text-slate-600'
                      : row.put.chgOi >= 0
                      ? 'text-emerald-400'
                      : 'text-rose-400'
                  }
                >
                  {row.put.chgOi != null && row.put.chgOi > 0 ? `+${fmtOi(row.put.chgOi)}` : fmtOi(row.put.chgOi)}
                </div>

                <div className="relative flex items-center justify-start pl-2 h-6">
                  {putOiWidth > 0 && (
                    <div
                      className="absolute left-0 top-0.5 bottom-0.5 bg-emerald-500/20 rounded-r"
                      style={{ width: `${putOiWidth}%` }}
                    />
                  )}
                  <span className={`relative z-10 ${isMaxPut ? 'text-emerald-300 font-black' : 'text-slate-300'}`}>
                    {fmtOi(row.put.oi)}
                  </span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
