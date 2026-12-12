import { type ScannerBar, type UniverseItem, NSE_UNIVERSE, BSE_UNIVERSE } from './scanner5Service.ts';

export type MtfPairId =
  | 'MONTHLY_DAILY'
  | 'WEEKLY_4H'
  | 'DAILY_30M'
  | '4H_5M'
  | '1H_5M';

export interface MtfPairConfig {
  id: MtfPairId;
  order: number;
  label: string;
  crtTimeframeLabel: string;
  entryTimeframeLabel: string;
  crtInterval: '1mo' | '1wk' | '1d' | '4h' | '1h';
  crtRange: string;
  entryInterval: '1d' | '4h' | '30m' | '5m';
  entryRange: string;
  validBars: number;
}

export const APPROVED_MTF_PAIRS: MtfPairConfig[] = [
  {
    id: 'MONTHLY_DAILY',
    order: 1,
    label: 'Monthly CRT → Daily Entry',
    crtTimeframeLabel: 'Monthly',
    entryTimeframeLabel: 'Daily',
    crtInterval: '1mo',
    crtRange: '2y',
    entryInterval: '1d',
    entryRange: '1y',
    validBars: 3,
  },
  {
    id: 'WEEKLY_4H',
    order: 2,
    label: 'Weekly CRT → 4H Entry',
    crtTimeframeLabel: 'Weekly',
    entryTimeframeLabel: '4H',
    crtInterval: '1wk',
    crtRange: '1y',
    entryInterval: '4h',
    entryRange: '3mo',
    validBars: 4,
  },
  {
    id: 'DAILY_30M',
    order: 3,
    label: 'Daily CRT → 30 Min Entry',
    crtTimeframeLabel: 'Daily',
    entryTimeframeLabel: '30 Min',
    crtInterval: '1d',
    crtRange: '1y',
    entryInterval: '30m',
    entryRange: '1mo',
    validBars: 6,
  },
  {
    id: '4H_5M',
    order: 4,
    label: '4H CRT → 5 Min Entry',
    crtTimeframeLabel: '4H',
    entryTimeframeLabel: '5 Min',
    crtInterval: '4h',
    crtRange: '3mo',
    entryInterval: '5m',
    entryRange: '5d',
    validBars: 8,
  },
  {
    id: '1H_5M',
    order: 5,
    label: '1H CRT → 5 Min Entry',
    crtTimeframeLabel: '1H',
    entryTimeframeLabel: '5 Min',
    crtInterval: '1h',
    crtRange: '1mo',
    entryInterval: '5m',
    entryRange: '5d',
    validBars: 8,
  },
];

// Full 41 Indian Index Universe (Yahoo Finance Live Symbols)
export const ALL_41_INDIA_INDICES: UniverseItem[] = [
  { symbol: '^NSEI', shortCode: 'NIFTY 50', name: 'Nifty 50', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^NSMIDCP', shortCode: 'NIFTY NEXT 50', name: 'Nifty Next 50', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^CNX100', shortCode: 'NIFTY 100', name: 'Nifty 100', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^CNX200', shortCode: 'NIFTY 200', name: 'Nifty 200', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^CRSLDX', shortCode: 'NIFTY 500', name: 'Nifty 500', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^NSEMDCP50', shortCode: 'MIDCAP 50', name: 'Nifty Midcap 50', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: 'NIFTY_MIDCAP_100.NS', shortCode: 'MIDCAP 100', name: 'Nifty Midcap 100', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^CNXMIDCAP', shortCode: 'MIDCAP 150', name: 'Nifty Midcap Select', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^CNXSC', shortCode: 'SMLCAP 100', name: 'Nifty Smallcap 100', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: 'NIFTYSMLCAP250.NS', shortCode: 'SMLCAP 250', name: 'Nifty Smallcap 250', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: 'NIFTY_LARGEMID250.NS', shortCode: 'LARGEMID 250', name: 'Nifty LargeMidcap 250', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: 'NIFTY_TOTAL_MKT.NS', shortCode: 'TOTAL MKT', name: 'Nifty Total Market', sector: 'Broad Market', exchange: 'INDEX' },
  { symbol: '^NSEBANK', shortCode: 'NIFTY BANK', name: 'Nifty Bank', sector: 'Banking', exchange: 'INDEX' },
  { symbol: 'NIFTY_FIN_SERVICE.NS', shortCode: 'FINNIFTY', name: 'Nifty Financial Services', sector: 'Financials', exchange: 'INDEX' },
  { symbol: '^CNXFIN', shortCode: 'FIN 25/50', name: 'Nifty Fin Services 25/50', sector: 'Financials', exchange: 'INDEX' },
  { symbol: '^CNXPSUBANK', shortCode: 'PSU BANK', name: 'Nifty PSU Bank', sector: 'Banking', exchange: 'INDEX' },
  { symbol: 'NIFTY_PVT_BANK.NS', shortCode: 'PVT BANK', name: 'Nifty Private Bank', sector: 'Banking', exchange: 'INDEX' },
  { symbol: '^CNXIT', shortCode: 'NIFTY IT', name: 'Nifty IT', sector: 'Technology', exchange: 'INDEX' },
  { symbol: '^CNXAUTO', shortCode: 'NIFTY AUTO', name: 'Nifty Auto', sector: 'Auto', exchange: 'INDEX' },
  { symbol: '^CNXFMCG', shortCode: 'NIFTY FMCG', name: 'Nifty FMCG', sector: 'FMCG', exchange: 'INDEX' },
  { symbol: '^CNXPHARMA', shortCode: 'NIFTY PHARMA', name: 'Nifty Pharma', sector: 'Healthcare', exchange: 'INDEX' },
  { symbol: 'NIFTY_HEALTHCARE.NS', shortCode: 'HEALTHCARE', name: 'Nifty Healthcare', sector: 'Healthcare', exchange: 'INDEX' },
  { symbol: '^CNXMETAL', shortCode: 'NIFTY METAL', name: 'Nifty Metal', sector: 'Metals', exchange: 'INDEX' },
  { symbol: '^CNXREALTY', shortCode: 'NIFTY REALTY', name: 'Nifty Realty', sector: 'Realty', exchange: 'INDEX' },
  { symbol: '^CNXENERGY', shortCode: 'NIFTY ENERGY', name: 'Nifty Energy', sector: 'Energy', exchange: 'INDEX' },
  { symbol: 'NIFTY_OIL_AND_GAS.NS', shortCode: 'OIL & GAS', name: 'Nifty Oil & Gas', sector: 'Energy', exchange: 'INDEX' },
  { symbol: '^CNXMEDIA', shortCode: 'NIFTY MEDIA', name: 'Nifty Media', sector: 'Media', exchange: 'INDEX' },
  { symbol: '^CNXINFRA', shortCode: 'NIFTY INFRA', name: 'Nifty Infrastructure', sector: 'Infrastructure', exchange: 'INDEX' },
  { symbol: '^CNXPSE', shortCode: 'NIFTY PSE', name: 'Nifty PSE', sector: 'PSU', exchange: 'INDEX' },
  { symbol: '^CNXMNC', shortCode: 'NIFTY MNC', name: 'Nifty MNC', sector: 'Thematic', exchange: 'INDEX' },
  { symbol: '^CNXCONSUM', shortCode: 'CONSUMPTION', name: 'Nifty India Consumption', sector: 'Thematic', exchange: 'INDEX' },
  { symbol: 'NIFTY_COMMODITIES.NS', shortCode: 'COMMODITIES', name: 'Nifty Commodities', sector: 'Thematic', exchange: 'INDEX' },
  { symbol: 'NIFTY_SERV_SECTOR.NS', shortCode: 'SERVICES', name: 'Nifty Services Sector', sector: 'Thematic', exchange: 'INDEX' },
  { symbol: 'NIFTY_CPSE.NS', shortCode: 'NIFTY CPSE', name: 'Nifty CPSE', sector: 'PSU', exchange: 'INDEX' },
  { symbol: 'NIFTY_GROWSECT_15.NS', shortCode: 'GROWTH 15', name: 'Nifty Growth Sectors 15', sector: 'Strategy', exchange: 'INDEX' },
  { symbol: 'NIFTY_ALPHA_50.NS', shortCode: 'ALPHA 50', name: 'Nifty Alpha 50', sector: 'Strategy', exchange: 'INDEX' },
  { symbol: 'NIFTY_IND_DIGITAL.NS', shortCode: 'INDIA DIGITAL', name: 'Nifty India Digital', sector: 'Thematic', exchange: 'INDEX' },
  { symbol: 'NIFTY_CONSR_DURBL.NS', shortCode: 'CONS DURABLES', name: 'Nifty Consumer Durables', sector: 'Consumer', exchange: 'INDEX' },
  { symbol: '^INDIAVIX', shortCode: 'INDIA VIX', name: 'India VIX Volatility', sector: 'Volatility', exchange: 'INDEX' },
  { symbol: '^BSESN', shortCode: 'BSE SENSEX', name: 'S&P BSE Sensex 30', sector: 'BSE Index', exchange: 'INDEX' },
  { symbol: 'BSE-BANK.BO', shortCode: 'BSE BANKEX', name: 'S&P BSE Bankex', sector: 'BSE Index', exchange: 'INDEX' },
];

export const EXTENDED_NSE_STOCKS: UniverseItem[] = [
  ...NSE_UNIVERSE,
  { symbol: 'INDUSINDBK.NS', shortCode: 'INDUSINDBK', name: 'IndusInd Bank', sector: 'Banks', exchange: 'NSE' },
  { symbol: 'TECHM.NS', shortCode: 'TECHM', name: 'Tech Mahindra', sector: 'IT', exchange: 'NSE' },
  { symbol: 'CIPLA.NS', shortCode: 'CIPLA', name: 'Cipla Ltd', sector: 'Pharma', exchange: 'NSE' },
  { symbol: 'DRREDDY.NS', shortCode: 'DRREDDY', name: "Dr. Reddy's Labs", sector: 'Pharma', exchange: 'NSE' },
  { symbol: 'TATAMOTORS.NS', shortCode: 'TATAMOTORS', name: 'Tata Motors', sector: 'Auto', exchange: 'NSE' },
  { symbol: 'M&M.NS', shortCode: 'M&M', name: 'Mahindra & Mahindra', sector: 'Auto', exchange: 'NSE' },
  { symbol: 'BAJAJ-AUTO.NS', shortCode: 'BAJAJ-AUTO', name: 'Bajaj Auto', sector: 'Auto', exchange: 'NSE' },
  { symbol: 'HEROMOTOCO.NS', shortCode: 'HEROMOTOCO', name: 'Hero MotoCorp', sector: 'Auto', exchange: 'NSE' },
  { symbol: 'JSWSTEEL.NS', shortCode: 'JSWSTEEL', name: 'JSW Steel', sector: 'Materials', exchange: 'NSE' },
  { symbol: 'HINDALCO.NS', shortCode: 'HINDALCO', name: 'Hindalco Industries', sector: 'Materials', exchange: 'NSE' },
  { symbol: 'NESTLEIND.NS', shortCode: 'NESTLEIND', name: 'Nestle India', sector: 'FMCG', exchange: 'NSE' },
  { symbol: 'BRITANNIA.NS', shortCode: 'BRITANNIA', name: 'Britannia Industries', sector: 'FMCG', exchange: 'NSE' },
  { symbol: 'BEL.NS', shortCode: 'BEL', name: 'Bharat Electronics', sector: 'Defence', exchange: 'NSE' },
  { symbol: 'HAL.NS', shortCode: 'HAL', name: 'Hindustan Aeronautics', sector: 'Defence', exchange: 'NSE' },
  { symbol: 'SBILIFE.NS', shortCode: 'SBILIFE', name: 'SBI Life Insurance', sector: 'Financials', exchange: 'NSE' },
];

export const GLOBAL_11_UNIVERSE: UniverseItem[] = [
  { symbol: 'BTCUSD', shortCode: 'BTCUSD', name: 'Bitcoin / USD Perp', sector: 'Cryptocurrency', exchange: 'GLOBAL' },
  { symbol: 'SOLUSD', shortCode: 'SOLUSD', name: 'Solana / USD Perp', sector: 'Cryptocurrency', exchange: 'GLOBAL' },
  { symbol: 'ETHUSDT.P', shortCode: 'ETHUSDT.P', name: 'Ethereum Perpetual', sector: 'Cryptocurrency', exchange: 'GLOBAL' },
  { symbol: 'XAUUSDT.P', shortCode: 'XAUUSDT.P', name: 'Gold / USDT Perpetual', sector: 'Gold and Silver', exchange: 'GLOBAL' },
  { symbol: 'XAUTUSD.P', shortCode: 'XAUTUSD.P', name: 'Tether Gold Perpetual', sector: 'Gold and Silver', exchange: 'GLOBAL' },
  { symbol: 'XAGUSD', shortCode: 'XAGUSD', name: 'Silver / USD', sector: 'Gold and Silver', exchange: 'GLOBAL' },
  { symbol: 'US30', shortCode: 'US30', name: 'Dow Jones Industrial 30', sector: 'Global Indices', exchange: 'GLOBAL' },
  { symbol: 'DXY', shortCode: 'DXY', name: 'US Dollar Index', sector: 'Global Indices', exchange: 'GLOBAL' },
  { symbol: 'NZDUSD', shortCode: 'NZDUSD', name: 'New Zealand Dollar / USD', sector: 'Forex', exchange: 'GLOBAL' },
  { symbol: 'USDJPY', shortCode: 'USDJPY', name: 'USD / Japanese Yen', sector: 'Forex', exchange: 'GLOBAL' },
  { symbol: 'EURAUD', shortCode: 'EURAUD', name: 'EUR / AUD (Kathy Lien)', sector: 'Forex', exchange: 'GLOBAL' },
  { symbol: 'EURNZD', shortCode: 'EURNZD', name: 'EUR / NZD (Kathy Lien)', sector: 'Forex', exchange: 'GLOBAL' },
  { symbol: 'EURUSD', shortCode: 'EURUSD', name: 'EUR / USD (Kathy Lien)', sector: 'Forex', exchange: 'GLOBAL' },
];

export const GLOBAL_11_SYMBOL_SET = new Set<string>(GLOBAL_11_UNIVERSE.map((u) => u.symbol));

export function isGlobalSymbol(symbol: string, exchange?: string): boolean {
  return exchange === 'GLOBAL' || exchange === 'US' || GLOBAL_11_SYMBOL_SET.has(symbol.trim().toUpperCase());
}

export function getAssetCurrencyPrefix(symbol: string, exchange?: string): string {
  const clean = symbol.trim().toUpperCase();
  if (
    clean === 'NZDUSD' ||
    clean === 'USDJPY' ||
    clean === 'EURAUD' ||
    clean === 'EURNZD' ||
    clean === 'EURUSD' ||
    clean === 'DXY' ||
    clean === 'US30'
  ) {
    return '';
  }
  if (isGlobalSymbol(clean, exchange)) return '$';
  return '₹';
}

export function formatAssetPrice(
  value: number | null | undefined,
  symbol: string,
  exchange?: string,
  tickSize?: number
): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return '--';
  const pfx = getAssetCurrencyPrefix(symbol, exchange);
  const step = tickSize && tickSize > 0 ? tickSize : isGlobalSymbol(symbol, exchange) ? getInstrumentTickSize(value, 'GLOBAL') : 0.05;
  const decimals =
    step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : step >= 0.001 ? 3 : step >= 0.0001 ? 4 : 5;
  const rounded = roundToTick(value, step);
  if (pfx === '₹') {
    return `₹${rounded.toLocaleString('en-IN', { maximumFractionDigits: decimals })}`;
  }
  return `${pfx}${rounded.toLocaleString('en-US', {
    minimumFractionDigits: Math.min(decimals, 5),
    maximumFractionDigits: Math.min(decimals, 5),
  })}`;
}

export type FusionUniverseKey = 'STOCKS_NSE' | 'STOCKS_BSE' | 'ALL_INDEX' | 'GLOBAL_11';
export type FusionDirectionFilter = 'BOTH' | 'BULLISH' | 'BEARISH';
export type FusionEntryModel = 'AUTO' | 'FVG' | 'IFVG' | 'OB' | 'BOB' | 'BOTH_FVG_IFVG';
export type CoreEntryZoneModel = 'FVG' | 'IFVG' | 'OB' | 'BOB' | 'SMA20' | 'EMA950' | 'EMA921' | 'NR4';
export type SetupTier = 'A+ Setup' | 'A Setup' | 'Watchlist' | 'Reject / Wait';

export type FusionSetupStatus =
  | 'WAIT – CRT HISTORY'
  | 'WAIT – SWEEP'
  | 'WAIT – RECLAIM'
  | 'WAIT – CISD PENDING'
  | 'WAIT – FVG NOT FORMED'
  | 'FVG FORMED – RETEST PENDING'
  | 'BUY'
  | 'SELL'
  | 'REJECTED';

export interface ZoneBox {
  type: 'FVG' | 'IFVG' | 'OB' | 'BOB' | 'DEMAND' | 'SUPPLY';
  direction: 'BULLISH' | 'BEARISH';
  low: number;
  high: number;
  midpoint: number;
  formedAt: string;
}

export interface SetupScoreBreakdown {
  crtReclaim: number; // max 20
  cisd: number; // max 15
  structureShift: number; // max 15 (CHoCH + BOS)
  displacement: number; // max 10
  zoneFormed: number; // max 15
  retestConfirmed: number; // max 15
  premiumDiscount: number; // max 5
  supplyDemand: number; // max 5
}

export interface OptionChainSummaryRaw {
  source: 'DHAN_LIVE' | 'EXCHANGE_LIVE' | 'NSE_LIVE' | 'UNAVAILABLE';
  symbol: string;
  spotPrice: number;
  activeExpiry: string;
  pcr: number | null;
  totalCallOi: number;
  totalPutOi: number;
  totalCallOiChange: number;
  totalPutOiChange: number;
  maxPain: number | null;
  maxCallOiStrike: number | null;
  maxPutOiStrike: number | null;
  timestamp: number;
}

export interface OptionChainConfluence {
  symbol: string;
  canonicalSymbol: string;
  source: 'DHAN_LIVE' | 'EXCHANGE_LIVE' | 'NSE_LIVE' | 'UNAVAILABLE';
  spotPrice: number;
  activeExpiry: string;
  pcr: number | null;
  maxPain: number | null;
  callResistance: number | null;
  putSupport: number | null;
  totalCallOi: number;
  totalPutOi: number;
  callOiChange: number;
  putOiChange: number;
  oiBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  alignedWithSetup: boolean;
}

export interface FusionScannerResult {
  id: string;
  symbol: string;
  shortCode: string;
  name: string;
  sector: string;
  exchange: string;
  pairId: MtfPairId;
  pairLabel: string;
  crtTimeframe: string;
  entryTimeframe: string;
  ltp: number;
  tickSize: number;
  atr: number;
  atrBuffer: number;
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  status: FusionSetupStatus;
  rejectionReason?: string;
  expiredReason?: string;
  entryModelMatched: CoreEntryZoneModel | 'NONE';
  // Layer 1 – CRT M1, M2, M3 Engine
  m1High: number | null;
  m1Low: number | null;
  m1Date: string;
  m2High: number | null;
  m2Low: number | null;
  m2Close: number | null;
  m2Date: string;
  sweepType: 'SSL_SWEEP' | 'BSL_SWEEP' | 'DOUBLE_SWEEP' | 'NONE';
  sweepTime: string | null;
  reclaimed: boolean;
  // Layer 2 – 11+ SMC + ICT Modules (incl. IDM & Advance OB)
  cisdConfirmed: boolean;
  cisdLevel: number | null;
  cisdTime: string | null;
  chochConfirmed: boolean;
  chochLevel: number | null;
  chochTime: string | null;
  bosConfirmed: boolean;
  bosLevel: number | null;
  bosTime: string | null;
  idmLevel: number | null;
  idmTime: string | null;
  idmSwept: boolean;
  idmSweepTime: string | null;
  displacementConfirmed: boolean;
  displacementRatio: number;
  premiumDiscountAligned: boolean;
  locationZone: 'DISCOUNT' | 'PREMIUM' | 'NEUTRAL';
  sdAligned: boolean;
  // Active FVG / IFVG / OB / Advance OB / BOB / S&D zones
  fvgLow: number | null;
  fvgHigh: number | null;
  ifvgLow: number | null;
  ifvgHigh: number | null;
  obZone: ZoneBox | null;
  advanceObZone: ZoneBox | null;
  bobZone: ZoneBox | null;
  demandZone: ZoneBox | null;
  supplyZone: ZoneBox | null;
  // Institutional Money Flow Confluence (CMF-20 + MFI-14 + Volume Surge)
  moneyFlowBias: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
  moneyFlowAligned: boolean;
  cmfValue: number;
  mfiValue: number;
  volumeSurgeRatio: number;
  moneyFlowSource: 'ENTRY_VOL' | 'HTF_VOL' | 'PRICE_FLOW';
  // Live NSE / Exchange Option Chain Derivatives Confluence (PCR, Max Pain, Call Res / Put Sup)
  optionChainConfluence: OptionChainConfluence | null;
  // Layer 3 – Trade Planning & 100-Point Scoring
  setupScore: number;
  setupTier: SetupTier;
  scoreBreakdown: SetupScoreBreakdown;
  plannedEntry: number | null;
  confirmedEntry: number | null;
  stopLoss: number | null;
  riskPerUnit: number | null;
  target1_2R: number | null;
  target2_3R: number | null;
  riskRewardLabel: string;
  retestConfirmed: boolean;
  confirmCandleTime: string | null;
  notes: string[];
  scannedAt: string;
}

export interface FusionScanConfig {
  universe: FusionUniverseKey;
  pairIds: MtfPairId[];
  directionFilter: FusionDirectionFilter;
  entryModel: FusionEntryModel;
  pivotLeft: number;
  pivotRight: number;
  entryValidCandles: number;
  dailyHistoryRange: '1y' | '6mo' | '3mo';
  showOnlyActiveOrConfirmed: boolean;
  highAccuracyFilter?: boolean;
  moneyFlowFilter?: boolean;
  nseOptionChainFilter?: boolean;
  autoScanIntervalSec?: 0 | 30 | 60 | 180;
}

export interface MtfPairPerformance {
  pairId: MtfPairId;
  pairLabel: string;
  totalSetups: number;
  confirmedTrades: number;
  wins2R: number;
  wins3R: number;
  losses: number;
  winRatePct: number;
  netR: number;
  profitFactor: number;
  avgRiskPct: number;
}

export interface EntryModelPerformance {
  entryModel: CoreEntryZoneModel;
  label: string;
  totalSetups: number;
  confirmedTrades: number;
  wins2R: number;
  wins3R: number;
  losses: number;
  winRatePct: number;
  netR: number;
  profitFactor: number;
}

export interface FusionBacktestTrade {
  id: string;
  symbol: string;
  shortCode: string;
  pairId: MtfPairId;
  pairLabel: string;
  direction: 'BULLISH' | 'BEARISH';
  entryModel: CoreEntryZoneModel;
  signalDate: string;
  entry: number;
  stopLoss: number;
  target1_2R: number;
  target2_3R: number;
  exitPrice: number;
  exitDate: string;
  outcome: 'WIN_3R' | 'WIN_2R' | 'LOSS';
  rMultiple: number;
}

export type TrailingStage = 'NONE' | 'BREAKEVEN' | 'TRAILING' | 'RUNNER';

export interface FusionPaperTrade {
  id: string;
  symbol: string;
  shortCode: string;
  pairId: MtfPairId;
  pairLabel: string;
  side: 'BUY' | 'SELL';
  entryModel: CoreEntryZoneModel;
  entry: number;
  stopLoss: number;
  initialStopLoss?: number;
  peakPrice?: number;
  trailingStage?: TrailingStage;
  trailingSlActive?: boolean;
  target1_2R: number;
  target2_3R: number;
  quantity: number;
  ltp: number;
  status: 'OPEN' | 'T1_2R_HIT' | 'T2_3R_HIT' | 'SL_HIT' | 'TRAIL_SL_HIT' | 'SQUARED_OFF';
  realizedPnl: number;
  rMultiple: number;
  openedAt: string;
  closedAt?: string;
  closedAtMs?: number;
  autoExecuted?: boolean;
  signalKey?: string;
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
}

export function computeSmartTrailingSl(params: {
  side: 'BUY' | 'SELL';
  entry: number;
  currentSl: number;
  initialSl?: number;
  peakPrice?: number;
  live: number;
  tickSize: number;
  wideTrailForHighRR?: boolean;
  ema921TrailRoom?: boolean;
  isOption?: boolean;
}): {
  initialSl: number;
  peakPrice: number;
  nextSl: number;
  trailingStage: TrailingStage;
  trailingSlActive: boolean;
  baseRisk: number;
} {
  const { side, entry, currentSl, live, tickSize, wideTrailForHighRR, ema921TrailRoom, isOption } = params;
  const initialSl = params.initialSl && params.initialSl > 0 ? params.initialSl : currentSl;
  const baseRisk = Math.max(tickSize, Math.abs(entry - initialSl));
  const prevPeak = params.peakPrice && params.peakPrice > 0 ? params.peakPrice : entry;
  const nextPeak = side === 'BUY' ? Math.max(prevPeak, live) : Math.min(prevPeak, live);
  const peakProfit = side === 'BUY' ? nextPeak - entry : entry - nextPeak;
  const peakR = peakProfit / baseRisk;
  // Index options (CE/PE) experience higher gamma/IV/spread wicks than spot/futures; grant +0.20R breathing pad
  const optionPad = isOption ? 0.2 : 0;

  let rawCandidate = currentSl;
  if (wideTrailForHighRR) {
    // High-RR Breakout Trailing (1:3.5R - 1:4R): allow deep retest room so breakouts reach 3.5R+
    if (peakR >= 3.25 + optionPad) {
      rawCandidate = side === 'BUY' ? entry + baseRisk * 2.1 : entry - baseRisk * 2.1;
    } else if (peakR >= 2.45 + optionPad) {
      rawCandidate = side === 'BUY' ? entry + baseRisk * 1.05 : entry - baseRisk * 1.05;
    } else if (peakR >= 1.75 + optionPad) {
      rawCandidate = side === 'BUY' ? entry + baseRisk * 0.05 : entry - baseRisk * 0.05;
    }
  } else if (peakR >= 2.55 + optionPad) {
    // Stage 3: Runner Lock — lock 60% of peak move (>= +1.45R) while leaving ~1.0R room to hit 3R
    const lockProfit = Math.max(baseRisk * 1.45, peakProfit * 0.6);
    rawCandidate = side === 'BUY' ? entry + lockProfit : entry - lockProfit;
  } else if (peakR >= 1.85 + optionPad) {
    // Stage 2: Active Trend Trail — lock 42% of peak move (>= +0.75R) with >1.0R pullback room
    const lockProfit = Math.max(baseRisk * 0.75, peakProfit * 0.42);
    rawCandidate = side === 'BUY' ? entry + lockProfit : entry - lockProfit;
  } else if (peakR >= (ema921TrailRoom ? 1.35 : 1.25) + optionPad) {
    // Stage 1: True Breakeven + Brokerage Cushion (only after 1.25R+ Futures / 1.45R+ Options)
    rawCandidate = side === 'BUY' ? entry + baseRisk * 0.05 : entry - baseRisk * 0.05;
  }

  const roundedCandidate = roundToTick(rawCandidate, tickSize);
  const nextSl =
    side === 'BUY'
      ? Math.max(currentSl, roundedCandidate)
      : Math.min(currentSl, roundedCandidate);

  const lockedR = ((nextSl - entry) * (side === 'BUY' ? 1 : -1)) / baseRisk;
  const trailingStage: TrailingStage =
    lockedR >= 1.2
      ? 'RUNNER'
      : lockedR >= 0.4
      ? 'TRAILING'
      : lockedR >= 0.02
      ? 'BREAKEVEN'
      : 'NONE';

  return {
    initialSl,
    peakPrice: nextPeak,
    nextSl,
    trailingStage,
    trailingSlActive: trailingStage !== 'NONE',
    baseRisk,
  };
}

export function evaluateFusionTradeTick(
  pt: FusionPaperTrade,
  live: number,
  nowLabel?: string
): { trade: FusionPaperTrade; changed: boolean; closedReason?: string } {
  if (pt.status !== 'OPEN' || !Number.isFinite(live) || live <= 0) {
    return { trade: pt, changed: false };
  }
  const isGlob = GLOBAL_11_SYMBOL_SET.has(pt.symbol);
  const isOption =
    pt.instrumentType === 'OPTION' || /\b(CE|PE)\b/i.test(pt.optionSymbol || pt.shortCode || '');
  const tickSize = isOption
    ? 0.05
    : getInstrumentTickSize(live, isGlob ? 'GLOBAL' : 'NSE');
  const dir = pt.side === 'BUY' ? 1 : -1;

  const trail = computeSmartTrailingSl({
    side: pt.side,
    entry: pt.entry,
    currentSl: pt.stopLoss,
    initialSl: pt.initialStopLoss,
    peakPrice: pt.peakPrice,
    live,
    tickSize,
    wideTrailForHighRR: pt.entryModel === 'NR4',
    ema921TrailRoom: pt.entryModel === 'EMA921',
    isOption,
  });

  const closeTime = nowLabel || new Date().toLocaleTimeString('en-IN', { hour12: false });
  const closeMs = Date.now();
  const hitSl = pt.side === 'BUY' ? live <= trail.nextSl : live >= trail.nextSl;
  if (hitSl) {
    const exitPx = trail.nextSl;
    const realized = Number(((exitPx - pt.entry) * dir * pt.quantity).toFixed(2));
    const rMult = Number((((exitPx - pt.entry) * dir) / trail.baseRisk).toFixed(2));
    const isProfitTrail = realized > 0 && trail.trailingSlActive;
    const status = isProfitTrail ? ('TRAIL_SL_HIT' as const) : ('SL_HIT' as const);
    return {
      changed: true,
      closedReason: status,
      trade: {
        ...pt,
        ltp: live,
        initialStopLoss: trail.initialSl,
        peakPrice: trail.peakPrice,
        stopLoss: trail.nextSl,
        trailingStage: trail.trailingStage,
        trailingSlActive: trail.trailingSlActive,
        status,
        realizedPnl: realized,
        rMultiple: rMult,
        closedAt: closeTime,
        closedAtMs: closeMs,
      },
    };
  }

  const hitT2 = pt.side === 'BUY' ? live >= pt.target2_3R : live <= pt.target2_3R;
  if (hitT2) {
    const realized = Number(((pt.target2_3R - pt.entry) * dir * pt.quantity).toFixed(2));
    const rMult = Number((((pt.target2_3R - pt.entry) * dir) / trail.baseRisk).toFixed(2));
    return {
      changed: true,
      closedReason: 'T2_3R_HIT',
      trade: {
        ...pt,
        ltp: live,
        initialStopLoss: trail.initialSl,
        peakPrice: trail.peakPrice,
        stopLoss: trail.nextSl,
        trailingStage: trail.trailingStage,
        trailingSlActive: trail.trailingSlActive,
        status: 'T2_3R_HIT' as const,
        realizedPnl: realized,
        rMultiple: rMult,
        closedAt: closeTime,
        closedAtMs: closeMs,
      },
    };
  }

  const pnl = Number(((live - pt.entry) * pt.quantity * dir).toFixed(2));
  const rMult = Number((((live - pt.entry) * dir) / trail.baseRisk).toFixed(2));
  const changed =
    live !== pt.ltp ||
    pnl !== pt.realizedPnl ||
    trail.nextSl !== pt.stopLoss ||
    trail.peakPrice !== pt.peakPrice ||
    trail.trailingStage !== pt.trailingStage;

  return {
    changed,
    trade: {
      ...pt,
      ltp: live,
      initialStopLoss: trail.initialSl,
      peakPrice: trail.peakPrice,
      stopLoss: trail.nextSl,
      trailingStage: trail.trailingStage,
      trailingSlActive: trail.trailingSlActive,
      realizedPnl: pnl,
      rMultiple: rMult,
    },
  };
}

export function getCorrelationGroup(symbol: string): string {
  const clean = symbol.trim().toUpperCase();
  if (clean === 'XAUUSDT.P' || clean === 'XAUTUSD.P' || clean === 'GC=F') return 'GOLD_SPOT';
  if (clean === 'XAGUSD' || clean === 'SI=F') return 'SILVER_SPOT';
  return clean;
}

export function isCryptoBetaSymbol(symbol: string): boolean {
  const clean = symbol.trim().toUpperCase();
  return clean === 'BTCUSD' || clean === 'ETHUSDT.P' || clean === 'SOLUSD';
}

export function isUsdForexSymbol(symbol: string): boolean {
  const clean = symbol.trim().toUpperCase();
  return clean === 'DXY' || clean === 'EURUSD' || clean === 'NZDUSD' || clean === 'USDJPY';
}

export function getUsdDirectionalBias(symbol: string, side: 'BUY' | 'SELL'): 'USD_BULL' | 'USD_BEAR' | null {
  const clean = symbol.trim().toUpperCase();
  if (clean === 'DXY' || clean === 'USDJPY') {
    return side === 'BUY' ? 'USD_BULL' : 'USD_BEAR';
  }
  if (clean === 'EURUSD' || clean === 'NZDUSD') {
    return side === 'BUY' ? 'USD_BEAR' : 'USD_BULL';
  }
  return null;
}

export function isAutoTradeQualitySetup(setup: FusionScannerResult): boolean {
  if (setup.status !== 'BUY' && setup.status !== 'SELL') return false;
  if (setup.setupScore < 85) return false;
  if (!setup.chochConfirmed && !setup.bosConfirmed) return false;
  if (!setup.displacementConfirmed) return false;
  if (!setup.premiumDiscountAligned) return false;
  if (!setup.moneyFlowAligned) return false;
  // Walk-forward fix: 1H->5M is net-negative / choppy across Global (DXY -0.89R drag, Crypto 25% WR, FX chop) and India; restrict auto-trades to DAILY_30M & 4H_5M (plus HTF Weekly/Monthly)
  if (setup.pairId === '1H_5M') {
    return false;
  }
  // Friday Chop Guard (backtest WR ~47.6% vs 72-78% mid-week): demand >=90 confluence + aligned S/D zone
  const confirmDay = setup.confirmCandleTime ? new Date(setup.confirmCandleTime).getUTCDay() : new Date().getUTCDay();
  if (confirmDay === 5 && (setup.setupScore < 90 || !setup.sdAligned)) {
    return false;
  }
  // Option Chain OI Confluence gate: block India trades when live Option Chain OI actively opposes the trade direction
  if (
    setup.optionChainConfluence &&
    setup.optionChainConfluence.source !== 'UNAVAILABLE' &&
    setup.optionChainConfluence.oiBias !== 'NEUTRAL' &&
    !setup.optionChainConfluence.alignedWithSetup
  ) {
    return false;
  }
  return true;
}

export function hasRecentSlCooldown(
  trades: FusionPaperTrade[],
  symbol: string,
  nowMs = Date.now(),
  cooldownMs = 45 * 60_000
): boolean {
  const cleanSym = symbol.trim().toUpperCase();
  const exitCooldownMs = Math.min(cooldownMs, 15 * 60_000);
  for (const t of trades) {
    if (t.symbol.trim().toUpperCase() !== cleanSym) continue;
    if (t.status === 'OPEN') continue;
    const activeCooldown = t.status === 'SL_HIT' ? cooldownMs : exitCooldownMs;
    if (t.closedAtMs && nowMs - t.closedAtMs < activeCooldown) return true;
    const idMatch = typeof t.id === 'string' ? t.id.match(/-(1\d{12})-/) : null;
    if (!t.closedAtMs && idMatch) {
      const openedMs = Number(idMatch[1]);
      if (Number.isFinite(openedMs) && nowMs - openedMs < activeCooldown) return true;
    }
  }
  return false;
}

export function getAnchorRisk(
  entry: number,
  stopLoss: number,
  initialStopLoss?: number,
  tickSize = 0.01
): number {
  const anchorSl = initialStopLoss && initialStopLoss > 0 ? initialStopLoss : stopLoss;
  return Math.max(tickSize, Math.abs(entry - anchorSl));
}

export function isSetupFreshForExecution(
  setup: FusionScannerResult,
  livePrice?: number
): { valid: boolean; reason?: string; liveEntry: number } {
  const plannedRaw = setup.confirmedEntry ?? setup.plannedEntry;
  const sl = setup.stopLoss;
  const t1 = setup.target1_2R;
  const t2 = setup.target2_3R;
  if (
    (setup.status !== 'BUY' && setup.status !== 'SELL') ||
    !plannedRaw ||
    !sl ||
    !t1 ||
    !t2
  ) {
    return { valid: false, reason: 'Setup not confirmed or missing SL/Targets', liveEntry: 0 };
  }

  const rawLive = livePrice && livePrice > 0 ? livePrice : setup.ltp;
  if (!rawLive || !Number.isFinite(rawLive) || rawLive <= 0) {
    return { valid: false, reason: 'Missing live LTP', liveEntry: 0 };
  }
  const liveEntry = roundToTick(rawLive, setup.tickSize);
  const side: 'BUY' | 'SELL' = setup.direction === 'BEARISH' ? 'SELL' : 'BUY';

  if ((side === 'BUY' && liveEntry <= sl) || (side === 'SELL' && liveEntry >= sl)) {
    return { valid: false, reason: 'Live price already breached Stop Loss', liveEntry };
  }
  if ((side === 'BUY' && liveEntry >= t1) || (side === 'SELL' && liveEntry <= t1)) {
    return { valid: false, reason: 'Live price already reached 2R Target 1', liveEntry };
  }

  const plannedRisk = Math.max(setup.tickSize, Math.abs(plannedRaw - sl));
  if (Math.abs(liveEntry - plannedRaw) > plannedRisk * 1.15) {
    return { valid: false, reason: 'Price drifted >1.15R from confirmed entry', liveEntry };
  }

  if (setup.confirmCandleTime) {
    const confirmTs = Date.parse(setup.confirmCandleTime);
    if (Number.isFinite(confirmTs)) {
      const maxAgeMs =
        setup.pairId === '4H_5M' || setup.pairId === '1H_5M'
          ? 90 * 60_000
          : setup.pairId === 'DAILY_30M'
          ? 4 * 3600_000
          : setup.pairId === 'WEEKLY_4H'
          ? 24 * 3600_000
          : 72 * 3600_000;
      if (Date.now() - confirmTs > maxAgeMs) {
        return { valid: false, reason: `Stale confirm candle (${setup.confirmCandleTime})`, liveEntry };
      }
    }
  }

  if (setup.expiredReason && Math.abs(liveEntry - plannedRaw) > plannedRisk * 0.65) {
    return { valid: false, reason: setup.expiredReason, liveEntry };
  }

  return { valid: true, liveEntry };
}

export function getInstrumentTickSize(price: number, exchange: string): number {
  if (!Number.isFinite(price) || price <= 0) return exchange === 'GLOBAL' ? 0.01 : 0.05;
  if (exchange === 'GLOBAL') {
    if (price < 5) return 0.00001;
    if (price < 250) return 0.001;
    return 0.01;
  }
  if (exchange === 'INDEX') return 0.05;
  if (price < 100) return 0.01;
  if (price < 250) return 0.05;
  if (price < 1000) return 0.1;
  if (price < 5000) return 0.5;
  return 1.0;
}

export function roundToTick(value: number, tickSize: number): number {
  if (!Number.isFinite(value)) return 0;
  const step = tickSize > 0 ? tickSize : 0.05;
  const rounded = Math.round(value / step) * step;
  const decimals =
    step >= 1 ? 0 : step >= 0.1 ? 1 : step >= 0.01 ? 2 : step >= 0.001 ? 3 : step >= 0.0001 ? 4 : 5;
  return Number(rounded.toFixed(decimals));
}

export function getUniverseItems(universe: FusionUniverseKey): UniverseItem[] {
  if (universe === 'GLOBAL_11') return GLOBAL_11_UNIVERSE;
  return ALL_41_INDIA_INDICES;
}

export function getSetupTier(score: number): SetupTier {
  if (score >= 80) return 'A+ Setup';
  if (score >= 70) return 'A Setup';
  if (score >= 60) return 'Watchlist';
  return 'Reject / Wait';
}

export function aggregate1hTo4h(bars1h: ScannerBar[], useUtc4h = false): ScannerBar[] {
  if (!bars1h || bars1h.length === 0) return [];
  const buckets = new Map<string, ScannerBar[]>();

  for (const b of bars1h) {
    const dt = new Date(b.timestamp);
    let key: string;
    if (useUtc4h) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      const block = Math.floor(dt.getUTCHours() / 4) * 4;
      key = `${y}-${m}-${d}_UTC${String(block).padStart(2, '0')}`;
    } else {
      const istParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        hour12: false,
      }).formatToParts(dt);
      const getP = (t: string) => istParts.find((p) => p.type === t)?.value ?? '00';
      const dayKey = `${getP('year')}-${getP('month')}-${getP('day')}`;
      const hr = Number(getP('hour')) % 24;
      const block = hr < 13 ? 'AM' : 'PM';
      key = `${dayKey}_${block}`;
    }
    const arr = buckets.get(key) ?? [];
    arr.push(b);
    buckets.set(key, arr);
  }

  const out: ScannerBar[] = [];
  for (const list of buckets.values()) {
    if (list.length === 0) continue;
    list.sort((a, b) => a.timestamp - b.timestamp);
    out.push({
      time: list[list.length - 1].time,
      timestamp: list[0].timestamp,
      open: list[0].open,
      high: Math.max(...list.map((x) => x.high)),
      low: Math.min(...list.map((x) => x.low)),
      close: list[list.length - 1].close,
      volume: list.reduce((s, x) => s + x.volume, 0),
    });
  }
  return out.sort((a, b) => a.timestamp - b.timestamp);
}

export async function fetchFusionCandlesBatch(
  symbols: string[],
  interval: '1mo' | '1wk' | '1d' | '4h' | '1h' | '30m' | '5m',
  range: string,
  force = false
): Promise<Record<string, ScannerBar[]>> {
  const apiInterval = interval === '4h' ? '1h' : interval;
  const apiRange = interval === '4h' ? '3mo' : range;
  const out: Record<string, ScannerBar[]> = {};

  for (let i = 0; i < symbols.length; i += 42) {
    const chunk = symbols.slice(i, i + 42);
    const resp = await fetch('/api/scanner/candles', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbols: chunk, interval: apiInterval, range: apiRange, force }),
    });
    if (!resp.ok) {
      throw new Error(`Scanner candle fetch failed (${resp.status})`);
    }
    const data = await resp.json();
    const map = (data?.candlesBySymbol ?? {}) as Record<string, ScannerBar[]>;
    for (const sym of chunk) {
      const raw = Array.isArray(map[sym]) ? map[sym] : [];
      out[sym] = interval === '4h' ? aggregate1hTo4h(raw, GLOBAL_11_SYMBOL_SET.has(sym)) : raw;
    }
  }
  return out;
}

export const CORE_OPTION_CHAIN_INDICES = [
  'NIFTY',
  'BANKNIFTY',
  'FINNIFTY',
  'MIDCPNIFTY',
  'SENSEX',
] as const;

export function resolveOptionChainCanonical(symbol: string): string | null {
  const clean = symbol.trim().toUpperCase();
  if (clean === '^NSEI' || clean === 'NIFTY' || clean === 'NIFTY 50') return 'NIFTY';
  if (clean === '^NSEBANK' || clean === 'BANKNIFTY' || clean === 'NIFTY BANK') return 'BANKNIFTY';
  if (clean === 'NIFTY_FIN_SERVICE.NS' || clean === 'FINNIFTY') return 'FINNIFTY';
  if (clean === '^NSEMDCP50' || clean === 'MIDCPNIFTY' || clean === 'MIDCAP 50') return 'MIDCPNIFTY';
  if (clean === '^BSESN' || clean === 'SENSEX' || clean === 'BSE SENSEX') return 'SENSEX';
  if (clean === 'BSE-BANK.BO' || clean === 'BANKEX') return 'BANKEX';
  if (clean.endsWith('.NS') || clean.endsWith('.BO')) {
    return clean.replace(/\.(NS|BO)$/, '');
  }
  return null;
}

export function evaluateOptionChainConfluence(
  raw: OptionChainSummaryRaw | undefined | null,
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL'
): OptionChainConfluence | null {
  if (!raw || raw.source === 'UNAVAILABLE' || raw.pcr === null) return null;

  const pcr = raw.pcr;
  const callChg = raw.totalCallOiChange ?? 0;
  const putChg = raw.totalPutOiChange ?? 0;

  let oiBias: 'BULLISH' | 'BEARISH' | 'NEUTRAL' = 'NEUTRAL';
  if (pcr >= 0.95 || (putChg > callChg * 1.15 && putChg > 0 && pcr >= 0.85)) {
    oiBias = 'BULLISH';
  } else if (pcr <= 0.82 || (callChg > putChg * 1.15 && callChg > 0 && pcr <= 0.92)) {
    oiBias = 'BEARISH';
  }

  const alignedWithSetup =
    (direction === 'BULLISH' && oiBias === 'BULLISH') ||
    (direction === 'BEARISH' && oiBias === 'BEARISH');

  return {
    symbol: raw.symbol,
    canonicalSymbol: raw.symbol,
    source: raw.source,
    spotPrice: raw.spotPrice,
    activeExpiry: raw.activeExpiry,
    pcr,
    maxPain: raw.maxPain,
    callResistance: raw.maxCallOiStrike,
    putSupport: raw.maxPutOiStrike,
    totalCallOi: raw.totalCallOi,
    totalPutOi: raw.totalPutOi,
    callOiChange: callChg,
    putOiChange: putChg,
    oiBias,
    alignedWithSetup,
  };
}

export async function fetchOptionChainSummaries(
  symbols: string[],
  dhanHeaders?: Record<string, string>
): Promise<Record<string, OptionChainSummaryRaw>> {
  const canonicalSet = new Set<string>(CORE_OPTION_CHAIN_INDICES);
  for (const s of symbols) {
    const c = resolveOptionChainCanonical(s);
    if (c && c !== 'BANKEX') canonicalSet.add(c);
  }
  const uniqueList = Array.from(canonicalSet);
  const out: Record<string, OptionChainSummaryRaw> = {};

  for (let i = 0; i < uniqueList.length; i += 12) {
    const chunk = uniqueList.slice(i, i + 12);
    try {
      const resp = await fetch('/api/option-chain/summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', ...(dhanHeaders || {}) },
        body: JSON.stringify({ symbols: chunk }),
      });
      if (!resp.ok) continue;
      const data = await resp.json();
      const map = (data?.summaries ?? {}) as Record<string, OptionChainSummaryRaw>;
      for (const [k, v] of Object.entries(map)) {
        if (v) out[k] = v;
      }
    } catch {
      // Non-blocking: OHLCV CRT-SMC scan continues even if OI upstream times out
    }
  }
  return out;
}

function calcAtr(bars: ScannerBar[], period = 14): number {
  if (bars.length < 2) return 0;
  const start = Math.max(1, bars.length - period);
  let sum = 0;
  let count = 0;
  for (let i = start; i < bars.length; i++) {
    const cur = bars[i];
    const prev = bars[i - 1];
    const tr = Math.max(
      cur.high - cur.low,
      Math.abs(cur.high - prev.close),
      Math.abs(cur.low - prev.close)
    );
    sum += tr;
    count++;
  }
  return count > 0 ? sum / count : 0;
}

/**
 * Computes Institutional Money Flow (Chaikin Money Flow 20, Money Flow Index 14, and Volume Surge).
 * Automatically prefers Entry TF volume (full for NSE/BSE stocks), falls back to HTF CRT volume
 * (available on Daily/Weekly indices), and uses CLV price-pressure flow if an index has 0 intraday volume.
 */
function computeMoneyFlowProfile(
  crtBars: ScannerBar[],
  entryBars: ScannerBar[],
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL'
): {
  moneyFlowBias: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL';
  moneyFlowAligned: boolean;
  cmfValue: number;
  mfiValue: number;
  volumeSurgeRatio: number;
  moneyFlowSource: 'ENTRY_VOL' | 'HTF_VOL' | 'PRICE_FLOW';
} {
  const hasVol = (arr: ScannerBar[]) =>
    arr.slice(-20).reduce((s, b) => s + (Number.isFinite(b.volume) ? b.volume : 0), 0) > 0;

  let sourceBars = entryBars;
  let moneyFlowSource: 'ENTRY_VOL' | 'HTF_VOL' | 'PRICE_FLOW' = 'ENTRY_VOL';
  if (!hasVol(entryBars)) {
    if (hasVol(crtBars)) {
      sourceBars = crtBars;
      moneyFlowSource = 'HTF_VOL';
    } else {
      sourceBars = entryBars.length >= 14 ? entryBars : crtBars;
      moneyFlowSource = 'PRICE_FLOW';
    }
  }

  if (sourceBars.length < 6) {
    return {
      moneyFlowBias: 'NEUTRAL',
      moneyFlowAligned: false,
      cmfValue: 0,
      mfiValue: 50,
      volumeSurgeRatio: 1,
      moneyFlowSource,
    };
  }

  // 1. Chaikin Money Flow (20-period)
  const cmfSlice = sourceBars.slice(-20);
  let mfvSum = 0;
  let volSum = 0;
  for (const b of cmfSlice) {
    const hl = b.high - b.low;
    const clv = hl > 0 ? ((b.close - b.low) - (b.high - b.close)) / hl : 0;
    const w = moneyFlowSource === 'PRICE_FLOW' ? 1 : Math.max(0, b.volume);
    mfvSum += clv * w;
    volSum += w;
  }
  const cmfValue = volSum > 0 ? Number((mfvSum / volSum).toFixed(2)) : 0;

  // 2. Money Flow Index (14-period)
  const mfiSlice = sourceBars.slice(-15);
  let posFlow = 0;
  let negFlow = 0;
  for (let i = 1; i < mfiSlice.length; i++) {
    const prev = mfiSlice[i - 1];
    const cur = mfiSlice[i];
    const prevTp = (prev.high + prev.low + prev.close) / 3;
    const curTp = (cur.high + cur.low + cur.close) / 3;
    const w = moneyFlowSource === 'PRICE_FLOW' ? 1 : Math.max(1, cur.volume);
    const rawMf = curTp * w;
    if (curTp > prevTp) posFlow += rawMf;
    else if (curTp < prevTp) negFlow += rawMf;
  }
  const mfiValue =
    posFlow + negFlow === 0
      ? 50
      : negFlow === 0
      ? 100
      : Number((100 - 100 / (1 + posFlow / negFlow)).toFixed(1));

  // 3. Volume Surge Ratio (recent 3 bars max vs 20-bar avg)
  let volumeSurgeRatio = 1;
  if (moneyFlowSource !== 'PRICE_FLOW' && cmfSlice.length >= 5) {
    const avgVol = volSum / cmfSlice.length;
    const recentMaxVol = Math.max(...cmfSlice.slice(-3).map((b) => b.volume));
    if (avgVol > 0) {
      volumeSurgeRatio = Number((recentMaxVol / avgVol).toFixed(2));
    }
  }

  let moneyFlowBias: 'ACCUMULATION' | 'DISTRIBUTION' | 'NEUTRAL' = 'NEUTRAL';
  if (cmfValue >= 0.03 || (cmfValue >= 0 && mfiValue >= 54)) {
    moneyFlowBias = 'ACCUMULATION';
  } else if (cmfValue <= -0.03 || (cmfValue <= 0 && mfiValue <= 46)) {
    moneyFlowBias = 'DISTRIBUTION';
  }

  const moneyFlowAligned =
    (direction === 'BULLISH' && moneyFlowBias === 'ACCUMULATION') ||
    (direction === 'BEARISH' && moneyFlowBias === 'DISTRIBUTION');

  return {
    moneyFlowBias,
    moneyFlowAligned,
    cmfValue,
    mfiValue,
    volumeSurgeRatio,
    moneyFlowSource,
  };
}

/**
 * Pivot-based Supply & Demand zones + Order Blocks / Breaker Blocks for HTF/Entry context.
 */
function detectSupplyDemandAndOB(
  bars: ScannerBar[],
  pivotLeft: number,
  pivotRight: number
): {
  obBull: ZoneBox | null;
  obBear: ZoneBox | null;
  bobBull: ZoneBox | null;
  bobBear: ZoneBox | null;
  demandZone: ZoneBox | null;
  supplyZone: ZoneBox | null;
} {
  let obBull: ZoneBox | null = null;
  let obBear: ZoneBox | null = null;
  let bobBull: ZoneBox | null = null;
  let bobBear: ZoneBox | null = null;
  let demandZone: ZoneBox | null = null;
  let supplyZone: ZoneBox | null = null;

  if (bars.length < pivotLeft + pivotRight + 5) {
    return { obBull, obBear, bobBull, bobBear, demandZone, supplyZone };
  }

  const latestClose = bars[bars.length - 1].close;

  for (let i = bars.length - 2; i >= Math.max(2, bars.length - 40); i--) {
    const cur = bars[i];
    const next = bars[i + 1];
    if (!obBull && cur.close < cur.open && next.close > next.open && next.close > cur.high) {
      if (latestClose < cur.low) {
        if (!bobBear) {
          bobBear = {
            type: 'BOB',
            direction: 'BEARISH',
            low: cur.low,
            high: cur.high,
            midpoint: (cur.low + cur.high) / 2,
            formedAt: cur.time,
          };
        }
      } else {
        obBull = {
          type: 'OB',
          direction: 'BULLISH',
          low: cur.low,
          high: cur.high,
          midpoint: (cur.low + cur.high) / 2,
          formedAt: cur.time,
        };
      }
    }
    if (!obBear && cur.close > cur.open && next.close < next.open && next.close < cur.low) {
      if (latestClose > cur.high) {
        if (!bobBull) {
          bobBull = {
            type: 'BOB',
            direction: 'BULLISH',
            low: cur.low,
            high: cur.high,
            midpoint: (cur.low + cur.high) / 2,
            formedAt: cur.time,
          };
        }
      } else {
        obBear = {
          type: 'OB',
          direction: 'BEARISH',
          low: cur.low,
          high: cur.high,
          midpoint: (cur.low + cur.high) / 2,
          formedAt: cur.time,
        };
      }
    }
  }

  for (let i = bars.length - 1 - pivotRight; i >= Math.max(pivotLeft, bars.length - 80); i--) {
    const c = bars[i];
    let isPivotLow = true;
    let isPivotHigh = true;
    for (let k = i - pivotLeft; k <= i + pivotRight; k++) {
      if (k === i) continue;
      if (bars[k].low < c.low) isPivotLow = false;
      if (bars[k].high > c.high) isPivotHigh = false;
    }
    const baseRange = Math.max(1e-6, c.high - c.low);

    if (isPivotLow && !demandZone) {
      const zLow = c.low;
      const zHigh = Math.min(c.open, c.close);
      const mid = (zLow + zHigh) / 2;
      // Require impulsive bullish departure away from the origin base within the next 3 bars
      const postSlice = bars.slice(i + 1, Math.min(bars.length, i + 4));
      const hasImpulse = postSlice.some(
        (b) => b.close > b.open && (b.close - b.open >= baseRange * 0.85 || b.close > c.high)
      );
      // Freshness check: zone is unmitigated if no prior bar closed below zLow or tapped & left before current bar
      let broken = false;
      let priorMitigated = false;
      for (let m = i + 2; m < bars.length - 1; m++) {
        if (bars[m].close < zLow) {
          broken = true;
          break;
        }
        if (bars[m].low <= zHigh && m < bars.length - 3) {
          priorMitigated = true;
          break;
        }
      }
      if (hasImpulse && !broken && !priorMitigated && latestClose >= zLow) {
        demandZone = {
          type: 'DEMAND',
          direction: 'BULLISH',
          low: zLow,
          high: zHigh,
          midpoint: mid,
          formedAt: c.time,
        };
      }
    }

    if (isPivotHigh && !supplyZone) {
      const zLow = Math.max(c.open, c.close);
      const zHigh = c.high;
      const mid = (zLow + zHigh) / 2;
      // Require impulsive bearish departure away from the origin base within the next 3 bars
      const postSlice = bars.slice(i + 1, Math.min(bars.length, i + 4));
      const hasImpulse = postSlice.some(
        (b) => b.close < b.open && (b.open - b.close >= baseRange * 0.85 || b.close < c.low)
      );
      let broken = false;
      let priorMitigated = false;
      for (let m = i + 2; m < bars.length - 1; m++) {
        if (bars[m].close > zHigh) {
          broken = true;
          break;
        }
        if (bars[m].high >= zLow && m < bars.length - 3) {
          priorMitigated = true;
          break;
        }
      }
      if (hasImpulse && !broken && !priorMitigated && latestClose <= zHigh) {
        supplyZone = {
          type: 'SUPPLY',
          direction: 'BEARISH',
          low: zLow,
          high: zHigh,
          midpoint: mid,
          formedAt: c.time,
        };
      }
    }

    if (demandZone && supplyZone) break;
  }

  return { obBull, obBear, bobBull, bobBear, demandZone, supplyZone };
}

interface CrtLayer1Result {
  hasEnoughHistory: boolean;
  chosenM1: ScannerBar | null;
  chosenM2: ScannerBar | null;
  sweepType: 'SSL_SWEEP' | 'BSL_SWEEP' | 'DOUBLE_SWEEP' | 'NONE';
  direction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
  reclaimed: boolean;
  isLiveFormingM2: boolean;
}

/**
 * LAYER 1 – CRT ENGINE:
 * M1 Reference Range -> M2 Liquidity Sweep & Reclaim -> Double Sweep Reject -> M3 Window.
 */
function runLayer1CrtEngine(crtBars: ScannerBar[]): CrtLayer1Result {
  if (crtBars.length < 3) {
    return {
      hasEnoughHistory: false,
      chosenM1: null,
      chosenM2: null,
      sweepType: 'NONE',
      direction: 'NEUTRAL',
      reclaimed: false,
      isLiveFormingM2: false,
    };
  }

  const checkPair = (m1: ScannerBar, m2: ScannerBar) => {
    const sweptLow = m2.low < m1.low;
    const sweptHigh = m2.high > m1.high;
    if (sweptHigh && sweptLow) return { type: 'DOUBLE_SWEEP' as const, dir: 'NEUTRAL' as const, reclaimed: false };
    if (sweptLow) {
      const reclaimed = m2.close >= m1.low && m2.close <= m1.high;
      return { type: 'SSL_SWEEP' as const, dir: 'BULLISH' as const, reclaimed };
    }
    if (sweptHigh) {
      const reclaimed = m2.close >= m1.low && m2.close <= m1.high;
      return { type: 'BSL_SWEEP' as const, dir: 'BEARISH' as const, reclaimed };
    }
    return { type: 'NONE' as const, dir: 'NEUTRAL' as const, reclaimed: false };
  };

  const completedM1 = crtBars[crtBars.length - 3];
  const completedM2 = crtBars[crtBars.length - 2];
  const completedInfo = checkPair(completedM1, completedM2);

  const liveM1 = crtBars[crtBars.length - 2];
  const liveM2 = crtBars[crtBars.length - 1];
  const liveInfo = checkPair(liveM1, liveM2);

  const priorM1 = crtBars.length >= 4 ? crtBars[crtBars.length - 4] : null;
  const priorM2 = crtBars.length >= 4 ? crtBars[crtBars.length - 3] : null;
  const priorInfo = priorM1 && priorM2 ? checkPair(priorM1, priorM2) : null;
  const priorStillValid =
    Boolean(priorInfo?.reclaimed) &&
    priorM1 !== null &&
    priorM2 !== null &&
    (priorInfo!.dir === 'BULLISH'
      ? completedM2.low >= priorM2.low &&
        liveM2.low >= priorM2.low &&
        completedM2.close <= priorM1.high
      : completedM2.high <= priorM2.high &&
        liveM2.high <= priorM2.high &&
        completedM2.close >= priorM1.low);

  let chosenM1 = liveM1;
  let chosenM2 = liveM2;
  let sweepInfo: {
    type: 'SSL_SWEEP' | 'BSL_SWEEP' | 'DOUBLE_SWEEP' | 'NONE';
    dir: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    reclaimed: boolean;
  } = liveInfo;
  let isLiveFormingM2 = false;

  if (completedInfo.reclaimed) {
    chosenM1 = completedM1;
    chosenM2 = completedM2;
    sweepInfo = completedInfo;
  } else if (priorStillValid && priorM1 && priorM2 && priorInfo) {
    // Active M3 expansion from prior confirmed CRT (neither invalidated at M2 extreme nor M1 full target closed past)
    chosenM1 = priorM1;
    chosenM2 = priorM2;
    sweepInfo = priorInfo;
  } else if (liveInfo.type !== 'NONE') {
    chosenM1 = liveM1;
    chosenM2 = liveM2;
    sweepInfo = liveInfo;
    isLiveFormingM2 = true;
  } else if (completedInfo.type === 'DOUBLE_SWEEP') {
    chosenM1 = completedM1;
    chosenM2 = completedM2;
    sweepInfo = completedInfo;
  } else {
    chosenM1 = liveM1;
    chosenM2 = liveM2;
    sweepInfo = { type: 'NONE', dir: 'NEUTRAL', reclaimed: false };
  }

  return {
    hasEnoughHistory: true,
    chosenM1,
    chosenM2,
    sweepType: sweepInfo.type,
    direction: sweepInfo.dir,
    reclaimed: sweepInfo.reclaimed,
    isLiveFormingM2,
  };
}

interface EntryEvalResult {
  sweepTime: string | null;
  cisdConfirmed: boolean;
  cisdIndex: number;
  cisdLevel: number | null;
  cisdTime: string | null;
  chochConfirmed: boolean;
  chochLevel: number | null;
  chochTime: string | null;
  bosConfirmed: boolean;
  bosLevel: number | null;
  bosTime: string | null;
  idmLevel: number | null;
  idmTime: string | null;
  idmSwept: boolean;
  idmSweepTime: string | null;
  displacementConfirmed: boolean;
  displacementRatio: number;
  fvgLow: number | null;
  fvgHigh: number | null;
  fvgFormedIndex: number;
  ifvgLow: number | null;
  ifvgHigh: number | null;
  ifvgFormedIndex: number;
  obZone: ZoneBox | null;
  advanceObZone: ZoneBox | null;
  bobZone: ZoneBox | null;
  activeZoneLow: number | null;
  activeZoneHigh: number | null;
  fvgInvalidated: boolean;
  expiredReason?: string;
  matchedModel: CoreEntryZoneModel | 'NONE';
  retestConfirmed: boolean;
  confirmPrice: number | null;
  confirmCandleTime: string | null;
}

/**
 * LAYER 2 – SMC/ICT CONFIRMATION ENGINE:
 * Evaluates CISD, CHoCH, BOS, IDM, Displacement, FVG, IFVG, OB, Advance OB, BOB, Invalidation,
 * Entry Valid Window, and Retest Confirmation strictly anchored from M2 sweep extreme.
 */
function evaluateEntryTimeframe(
  entryBars: ScannerBar[],
  direction: 'BULLISH' | 'BEARISH',
  m2Timestamp: number,
  m2Extreme: number,
  entryValidCandles: number,
  entryModel: FusionEntryModel,
  enforceFreshness = true,
  m3WindowEndTimestamp?: number
): EntryEvalResult {
  const empty: EntryEvalResult = {
    sweepTime: null,
    cisdConfirmed: false,
    cisdIndex: -1,
    cisdLevel: null,
    cisdTime: null,
    chochConfirmed: false,
    chochLevel: null,
    chochTime: null,
    bosConfirmed: false,
    bosLevel: null,
    bosTime: null,
    idmLevel: null,
    idmTime: null,
    idmSwept: false,
    idmSweepTime: null,
    displacementConfirmed: false,
    displacementRatio: 0,
    fvgLow: null,
    fvgHigh: null,
    fvgFormedIndex: -1,
    ifvgLow: null,
    ifvgHigh: null,
    ifvgFormedIndex: -1,
    obZone: null,
    advanceObZone: null,
    bobZone: null,
    activeZoneLow: null,
    activeZoneHigh: null,
    fvgInvalidated: false,
    expiredReason: undefined,
    matchedModel: 'NONE',
    retestConfirmed: false,
    confirmPrice: null,
    confirmCandleTime: null,
  };

  if (entryBars.length < 8) return empty;

  const rawStart = entryBars.findIndex((b) => b.timestamp >= m2Timestamp);
  if (rawStart === -1) return empty;
  const windowStart = Math.max(2, rawStart);
  if (entryBars.length - windowStart < 3) return empty;

  const rawEnd =
    m3WindowEndTimestamp !== undefined
      ? entryBars.findIndex((b) => b.timestamp >= m3WindowEndTimestamp)
      : -1;
  const sweepSearchEnd =
    rawEnd > windowStart ? Math.min(entryBars.length, rawEnd) : entryBars.length;

  // Locate M2/M3 Liquidity Sweep Extreme inside the M2->M3 Entry TF window
  let sweepIdx = windowStart;
  if (direction === 'BULLISH') {
    let minLow = entryBars[windowStart].low;
    for (let i = windowStart + 1; i < sweepSearchEnd; i++) {
      if (entryBars[i].low <= minLow) {
        minLow = entryBars[i].low;
        sweepIdx = i;
      }
    }
  } else {
    let maxHigh = entryBars[windowStart].high;
    for (let i = windowStart + 1; i < sweepSearchEnd; i++) {
      if (entryBars[i].high >= maxHigh) {
        maxHigh = entryBars[i].high;
        sweepIdx = i;
      }
    }
  }

  const sweepTime = entryBars[sweepIdx]?.time ?? null;

  // 1. CISD + CHoCH
  let cisdConfirmed = false;
  let cisdIndex = -1;
  let cisdLevel: number | null = null;
  let cisdTime: string | null = null;
  let chochConfirmed = false;
  let chochLevel: number | null = null;
  let chochTime: string | null = null;

  for (let i = Math.max(3, sweepIdx); i < entryBars.length; i++) {
    const cur = entryBars[i];
    if (direction === 'BULLISH') {
      let seqStart = -1;
      for (let k = i - 1; k >= Math.max(0, i - 6); k--) {
        if (entryBars[k].close < entryBars[k].open) {
          seqStart = k;
        } else if (seqStart !== -1) {
          break;
        }
      }
      if (seqStart !== -1 && cur.close > cur.open && cur.close > entryBars[seqStart].open) {
        cisdConfirmed = true;
        cisdIndex = i;
        cisdLevel = entryBars[seqStart].open;
        cisdTime = cur.time;
        break;
      }
    } else {
      let seqStart = -1;
      for (let k = i - 1; k >= Math.max(0, i - 6); k--) {
        if (entryBars[k].close > entryBars[k].open) {
          seqStart = k;
        } else if (seqStart !== -1) {
          break;
        }
      }
      if (seqStart !== -1 && cur.close < cur.open && cur.close < entryBars[seqStart].open) {
        cisdConfirmed = true;
        cisdIndex = i;
        cisdLevel = entryBars[seqStart].open;
        cisdTime = cur.time;
        break;
      }
    }
  }

  if (!cisdConfirmed) return { ...empty, sweepTime };

  // 2. CHoCH (Post-Sweep / Nearest Lower-High or Higher-Low Swing Reversal Break), BOS & Displacement
  const atrEntry = Math.max(0.0001, calcAtr(entryBars, 14));
  let bosConfirmed = false;
  let bosLevel: number | null = null;
  let bosTime: string | null = null;
  let displacementConfirmed = false;
  let maxDispScore = 0;

  let chochTarget: number | null = null;
  // First priority: clean swing pivot between sweepIdx+1 and cisdIndex (post-sweep internal high/low)
  for (let p = cisdIndex - 1; p > sweepIdx; p--) {
    if (p - 1 < 0 || p + 1 >= entryBars.length) continue;
    if (direction === 'BULLISH' && entryBars[p].high > entryBars[p - 1].high && entryBars[p].high >= entryBars[p + 1].high) {
      chochTarget = entryBars[p].high;
      break;
    }
    if (direction === 'BEARISH' && entryBars[p].low < entryBars[p - 1].low && entryBars[p].low <= entryBars[p + 1].low) {
      chochTarget = entryBars[p].low;
      break;
    }
  }
  // Second priority: nearest opposing swing pivot shortly before sweepIdx
  if (chochTarget === null) {
    for (let p = Math.max(1, cisdIndex - 1); p >= Math.max(1, sweepIdx - 6); p--) {
      if (p + 1 >= entryBars.length) continue;
      if (direction === 'BULLISH' && entryBars[p].high > entryBars[p - 1].high && entryBars[p].high >= entryBars[p + 1].high) {
        chochTarget = entryBars[p].high;
        break;
      }
      if (direction === 'BEARISH' && entryBars[p].low < entryBars[p - 1].low && entryBars[p].low <= entryBars[p + 1].low) {
        chochTarget = entryBars[p].low;
        break;
      }
    }
  }
  if (chochTarget === null) {
    const preSweepSlice = entryBars.slice(Math.max(0, sweepIdx - 4), Math.max(sweepIdx + 1, cisdIndex));
    chochTarget =
      direction === 'BULLISH'
        ? preSweepSlice.length > 0
          ? Math.max(...preSweepSlice.map((b) => b.high))
          : entryBars[cisdIndex].high
        : preSweepSlice.length > 0
        ? Math.min(...preSweepSlice.map((b) => b.low))
        : entryBars[cisdIndex].low;
  }

  let chochIdx = -1;
  let postChochSwing = chochTarget;

  for (let i = cisdIndex; i < entryBars.length; i++) {
    const b = entryBars[i];
    const range = Math.max(0.0001, b.high - b.low);
    const body = Math.abs(b.close - b.open);
    const bodyPct = body / range;
    const atrMult = range / atrEntry;
    const isDirCandle = direction === 'BULLISH' ? b.close > b.open : b.close < b.open;

    if (isDirCandle && bodyPct >= 0.55 && atrMult >= 1.15) {
      displacementConfirmed = true;
      maxDispScore = Math.max(maxDispScore, Number(atrMult.toFixed(2)));
    }

    if (direction === 'BULLISH') {
      if (!chochConfirmed && b.close > chochTarget) {
        chochConfirmed = true;
        chochIdx = i;
        chochLevel = chochTarget;
        chochTime = b.time;
        postChochSwing = b.high;
      } else if (chochConfirmed && i > chochIdx) {
        if (b.close > postChochSwing) {
          if (!bosConfirmed) {
            bosLevel = postChochSwing;
            bosTime = b.time;
          }
          bosConfirmed = true;
        }
        postChochSwing = Math.max(postChochSwing, b.high);
      }
    } else {
      if (!chochConfirmed && b.close < chochTarget) {
        chochConfirmed = true;
        chochIdx = i;
        chochLevel = chochTarget;
        chochTime = b.time;
        postChochSwing = b.low;
      } else if (chochConfirmed && i > chochIdx) {
        if (b.close < postChochSwing) {
          if (!bosConfirmed) {
            bosLevel = postChochSwing;
            bosTime = b.time;
          }
          bosConfirmed = true;
        }
        postChochSwing = Math.min(postChochSwing, b.low);
      }
    }
  }

  // Helper to evaluate Retest Confirmation & Post-Confirmation Invalidation on any zone
  const evalZoneCandidate = (zLow: number, zHigh: number, formedIdx: number) => {
    let invalidated = false;
    let retestConfirmed = false;
    let confirmPrice: number | null = null;
    let confirmIdx = -1;
    let confirmCandleTime: string | null = null;
    let touchedZone = false;
    let deepestTouch = direction === 'BULLISH' ? Infinity : -Infinity;
    let pendingDeeperReclaim = false;
    let expandedAway = false;
    const midpoint = (zLow + zHigh) / 2;
    const zoneSpan = Math.max(atrEntry * 0.2, zHigh - zLow);
    const expansionLimit = Math.max(zoneSpan * 3.0, Math.abs(midpoint - m2Extreme) * 1.4);

    for (let i = formedIdx + 1; i < entryBars.length; i++) {
      const b = entryBars[i];
      if (direction === 'BULLISH') {
        if (b.close < zLow || b.low < m2Extreme) {
          invalidated = true;
          retestConfirmed = false;
          break;
        }
        if (retestConfirmed && b.high > zHigh + expansionLimit) {
          expandedAway = true;
        }
        if (!expandedAway && b.low <= zHigh) {
          if (b.low < deepestTouch) {
            deepestTouch = b.low;
            if (retestConfirmed) pendingDeeperReclaim = true;
          }
          touchedZone = true;
        }
        const candleRange = Math.max(1e-6, b.high - b.low);
        const bullBodyRatio = (b.close - b.open) / candleRange;
        if (((!retestConfirmed && touchedZone) || pendingDeeperReclaim) && b.close > b.open && bullBodyRatio >= 0.35 && b.close >= midpoint) {
          retestConfirmed = true;
          confirmPrice = b.close;
          confirmIdx = i;
          confirmCandleTime = b.time;
          pendingDeeperReclaim = false;
          if (!enforceFreshness) break;
        }
      } else {
        if (b.close > zHigh || b.high > m2Extreme) {
          invalidated = true;
          retestConfirmed = false;
          break;
        }
        if (retestConfirmed && b.low < zLow - expansionLimit) {
          expandedAway = true;
        }
        if (!expandedAway && b.high >= zLow) {
          if (b.high > deepestTouch) {
            deepestTouch = b.high;
            if (retestConfirmed) pendingDeeperReclaim = true;
          }
          touchedZone = true;
        }
        const candleRange = Math.max(1e-6, b.high - b.low);
        const bearBodyRatio = (b.open - b.close) / candleRange;
        if (((!retestConfirmed && touchedZone) || pendingDeeperReclaim) && b.close < b.open && bearBodyRatio >= 0.35 && b.close <= midpoint) {
          retestConfirmed = true;
          confirmPrice = b.close;
          confirmIdx = i;
          confirmCandleTime = b.time;
          pendingDeeperReclaim = false;
          if (!enforceFreshness) break;
        }
      }
    }

    return { invalidated, retestConfirmed, confirmPrice, confirmIdx, confirmCandleTime };
  };

  interface ZoneCandidate {
    low: number;
    high: number;
    formedIdx: number;
    formedAt: string;
    evalResult: ReturnType<typeof evalZoneCandidate>;
  }

  // 3A. FVG Candidates (Primary Entry)
  const fvgCandidates: ZoneCandidate[] = [];
  const fvgSearchStart = Math.max(2, sweepIdx + 1, cisdIndex - 1);
  for (let i = fvgSearchStart; i < entryBars.length - 1; i++) {
    const prev = entryBars[i - 1];
    const next = entryBars[i + 1];
    if (direction === 'BULLISH' && prev.high < next.low) {
      fvgCandidates.push({
        low: prev.high,
        high: next.low,
        formedIdx: i + 1,
        formedAt: next.time,
        evalResult: evalZoneCandidate(prev.high, next.low, i + 1),
      });
    } else if (direction === 'BEARISH' && prev.low > next.high) {
      fvgCandidates.push({
        low: next.high,
        high: prev.low,
        formedIdx: i + 1,
        formedAt: next.time,
        evalResult: evalZoneCandidate(next.high, prev.low, i + 1),
      });
    }
  }

  // 3B. IFVG Candidates (Alternative Entry)
  const ifvgCandidates: ZoneCandidate[] = [];
  for (let i = Math.max(2, sweepIdx); i < entryBars.length - 1; i++) {
    const prev = entryBars[i - 1];
    const next = entryBars[i + 1];
    if (direction === 'BULLISH' && prev.low > next.high) {
      const zoneHigh = prev.low;
      const zoneLow = next.high;
      for (let j = Math.max(i + 2, cisdIndex); j < entryBars.length; j++) {
        if (entryBars[j].close > zoneHigh) {
          ifvgCandidates.push({
            low: zoneLow,
            high: zoneHigh,
            formedIdx: j,
            formedAt: entryBars[j].time,
            evalResult: evalZoneCandidate(zoneLow, zoneHigh, j),
          });
          break;
        }
      }
    } else if (direction === 'BEARISH' && prev.high < next.low) {
      const zoneLow = prev.high;
      const zoneHigh = next.low;
      for (let j = Math.max(i + 2, cisdIndex); j < entryBars.length; j++) {
        if (entryBars[j].close < zoneLow) {
          ifvgCandidates.push({
            low: zoneLow,
            high: zoneHigh,
            formedIdx: j,
            formedAt: entryBars[j].time,
            evalResult: evalZoneCandidate(zoneLow, zoneHigh, j),
          });
          break;
        }
      }
    }
  }

  // 3C. Order Block (OB) Candidates anchored around sweep -> CISD -> CHoCH (supports 1-3 bar displacement across inside candles)
  const obCandidates: ZoneCandidate[] = [];
  const obSearchEnd =
    chochIdx > cisdIndex
      ? Math.min(entryBars.length - 2, chochIdx + 1)
      : Math.min(entryBars.length - 2, cisdIndex + 5);
  for (let i = Math.max(1, sweepIdx); i <= obSearchEnd; i++) {
    const obBar = entryBars[i];
    if (direction === 'BULLISH' && obBar.close < obBar.open) {
      let dispIdx = -1;
      for (let k = i + 1; k <= Math.min(entryBars.length - 1, i + 3); k++) {
        if (entryBars[k].close > obBar.high) {
          dispIdx = k;
          break;
        }
      }
      if (dispIdx !== -1) {
        obCandidates.push({
          low: obBar.low,
          high: obBar.high,
          formedIdx: dispIdx,
          formedAt: obBar.time,
          evalResult: evalZoneCandidate(obBar.low, obBar.high, dispIdx),
        });
      }
    } else if (direction === 'BEARISH' && obBar.close > obBar.open) {
      let dispIdx = -1;
      for (let k = i + 1; k <= Math.min(entryBars.length - 1, i + 3); k++) {
        if (entryBars[k].close < obBar.low) {
          dispIdx = k;
          break;
        }
      }
      if (dispIdx !== -1) {
        obCandidates.push({
          low: obBar.low,
          high: obBar.high,
          formedIdx: dispIdx,
          formedAt: obBar.time,
          evalResult: evalZoneCandidate(obBar.low, obBar.high, dispIdx),
        });
      }
    }
  }

  // 3D. Breaker Block (BOB) Candidates: broken opposing OB flipped into setup direction
  const bobCandidates: ZoneCandidate[] = [];
  for (let i = Math.max(1, sweepIdx - 4); i < entryBars.length - 2; i++) {
    const cand = entryBars[i];
    const next = entryBars[i + 1];
    if (direction === 'BULLISH' && cand.close > cand.open && next.close < cand.low) {
      for (let j = Math.max(i + 2, cisdIndex); j < entryBars.length; j++) {
        if (entryBars[j].close > cand.high) {
          bobCandidates.push({
            low: cand.low,
            high: cand.high,
            formedIdx: j,
            formedAt: cand.time,
            evalResult: evalZoneCandidate(cand.low, cand.high, j),
          });
          break;
        }
      }
    } else if (direction === 'BEARISH' && cand.close < cand.open && next.close > cand.high) {
      for (let j = Math.max(i + 2, cisdIndex); j < entryBars.length; j++) {
        if (entryBars[j].close < cand.low) {
          bobCandidates.push({
            low: cand.low,
            high: cand.high,
            formedIdx: j,
            formedAt: cand.time,
            evalResult: evalZoneCandidate(cand.low, cand.high, j),
          });
          break;
        }
      }
    }
  }

  const pickBestZone = (list: ZoneCandidate[]): ZoneCandidate | null => {
    if (list.length === 0) return null;
    // Always pick the earliest un-invalidated confirmed Origin OB/FVG inside this M2->M3 swing
    for (let i = 0; i < list.length; i++) {
      if (!list[i].evalResult.invalidated && list[i].evalResult.retestConfirmed) return list[i];
    }
    // If retest is still pending, prefer latest un-invalidated zone closest to current price (or earliest in backtest)
    if (!enforceFreshness) {
      for (let i = 0; i < list.length; i++) {
        if (!list[i].evalResult.invalidated) return list[i];
      }
      return list[0];
    }
    for (let i = list.length - 1; i >= 0; i--) {
      if (!list[i].evalResult.invalidated) return list[i];
    }
    return list[list.length - 1];
  };

  const bestFvg = pickBestZone(fvgCandidates);
  const bestIfvg = pickBestZone(ifvgCandidates);
  const bestOb = pickBestZone(obCandidates);
  const bestBob = pickBestZone(bobCandidates);

  let chosenModel: CoreEntryZoneModel | 'NONE' = 'NONE';
  let chosenZone: ZoneCandidate | null = null;

  if (entryModel === 'AUTO') {
    // Automatic Smart Fusion: Pick highest-reliability confirmed zone (OB > FVG > BOB > IFVG),
    // else highest-probability active un-invalidated zone waiting for retest.
    const rankedConfirmed: Array<{ model: CoreEntryZoneModel; zone: ZoneCandidate | null }> = [
      { model: 'OB', zone: bestOb },
      { model: 'FVG', zone: bestFvg },
      { model: 'BOB', zone: bestBob },
      { model: 'IFVG', zone: bestIfvg },
    ];
    for (const item of rankedConfirmed) {
      if (item.zone && !item.zone.evalResult.invalidated && item.zone.evalResult.retestConfirmed) {
        chosenModel = item.model;
        chosenZone = item.zone;
        break;
      }
    }
    if (!chosenZone) {
      const rankedActive: Array<{ model: CoreEntryZoneModel; zone: ZoneCandidate | null }> = [
        { model: 'FVG', zone: bestFvg },
        { model: 'OB', zone: bestOb },
        { model: 'BOB', zone: bestBob },
        { model: 'IFVG', zone: bestIfvg },
      ];
      for (const item of rankedActive) {
        if (item.zone && !item.zone.evalResult.invalidated) {
          chosenModel = item.model;
          chosenZone = item.zone;
          break;
        }
      }
    }
    if (!chosenZone) {
      const fallback = bestFvg ?? bestOb ?? bestBob ?? bestIfvg;
      if (fallback) {
        chosenModel = fallback === bestFvg ? 'FVG' : fallback === bestOb ? 'OB' : fallback === bestBob ? 'BOB' : 'IFVG';
        chosenZone = fallback;
      }
    }
  } else if (entryModel === 'FVG') {
    if (bestFvg) {
      chosenModel = 'FVG';
      chosenZone = bestFvg;
    }
  } else if (entryModel === 'IFVG') {
    if (bestIfvg) {
      chosenModel = 'IFVG';
      chosenZone = bestIfvg;
    }
  } else if (entryModel === 'OB') {
    if (bestOb) {
      chosenModel = 'OB';
      chosenZone = bestOb;
    }
  } else if (entryModel === 'BOB') {
    if (bestBob) {
      chosenModel = 'BOB';
      chosenZone = bestBob;
    }
  } else {
    // BOTH_FVG_IFVG: Prefer active FVG first, else active IFVG
    if (bestFvg && !bestFvg.evalResult.invalidated) {
      chosenModel = 'FVG';
      chosenZone = bestFvg;
    } else if (bestIfvg && !bestIfvg.evalResult.invalidated) {
      chosenModel = 'IFVG';
      chosenZone = bestIfvg;
    } else if (bestFvg) {
      chosenModel = 'FVG';
      chosenZone = bestFvg;
    } else if (bestIfvg) {
      chosenModel = 'IFVG';
      chosenZone = bestIfvg;
    }
  }

  const toZoneBox = (type: 'OB' | 'BOB', cand: ZoneCandidate | null): ZoneBox | null =>
    cand
      ? {
          type,
          direction,
          low: cand.low,
          high: cand.high,
          midpoint: (cand.low + cand.high) / 2,
          formedAt: cand.formedAt,
        }
      : null;

  // 3E. Advance OB (Refined Institutional Body Block of Origin OB)
  let advanceObZone: ZoneBox | null = null;
  if (bestOb) {
    const obSourceBar = entryBars.find((b) => b.time === bestOb.formedAt);
    if (obSourceBar) {
      const span = Math.max(0.0001, obSourceBar.high - obSourceBar.low);
      const bodyLow = Math.min(obSourceBar.open, obSourceBar.close);
      const bodyHigh = Math.max(obSourceBar.open, obSourceBar.close);
      const useBody = bodyHigh - bodyLow >= span * 0.3;
      const advLow = useBody ? bodyLow : bestOb.low;
      const advHigh = useBody ? bodyHigh : bestOb.high;
      advanceObZone = {
        type: 'OB',
        direction,
        low: advLow,
        high: advHigh,
        midpoint: (advLow + advHigh) / 2,
        formedAt: bestOb.formedAt,
      };
    }
  }

  // 4. IDM (Inducement) Liquidity Pool & Sweep Detection after CISD/Displacement
  let idmLevel: number | null = null;
  let idmTime: string | null = null;
  let idmSwept = false;
  let idmSweepTime: string | null = null;
  const idmFloor = bestOb?.low ?? chosenZone?.low ?? m2Extreme;
  const idmCeiling = bestOb?.high ?? chosenZone?.high ?? m2Extreme;
  const idmStart = Math.max(cisdIndex + 1, 2);

  for (let i = idmStart; i < entryBars.length - 1; i++) {
    const prev = entryBars[i - 1];
    const cur = entryBars[i];
    const next = entryBars[i + 1];
    if (direction === 'BULLISH') {
      const isInternalPullbackLow = cur.low < prev.low && cur.low <= next.low;
      if (isInternalPullbackLow && cur.low > idmFloor && cur.low > entryBars[sweepIdx].low) {
        idmLevel = cur.low;
        idmTime = cur.time;
        for (let m = i + 1; m < entryBars.length; m++) {
          if (entryBars[m].low < cur.low && entryBars[m].low >= m2Extreme) {
            idmSwept = true;
            idmSweepTime = entryBars[m].time;
            break;
          }
        }
        break;
      }
    } else {
      const isInternalPullbackHigh = cur.high > prev.high && cur.high >= next.high;
      if (isInternalPullbackHigh && cur.high < idmCeiling && cur.high < entryBars[sweepIdx].high) {
        idmLevel = cur.high;
        idmTime = cur.time;
        for (let m = i + 1; m < entryBars.length; m++) {
          if (entryBars[m].high > cur.high && entryBars[m].high <= m2Extreme) {
            idmSwept = true;
            idmSweepTime = entryBars[m].time;
            break;
          }
        }
        break;
      }
    }
  }

  if (!chosenZone || chosenModel === 'NONE') {
    return {
      ...empty,
      sweepTime,
      cisdConfirmed,
      cisdIndex,
      cisdLevel,
      cisdTime,
      chochConfirmed,
      chochLevel,
      chochTime,
      bosConfirmed,
      bosLevel,
      bosTime,
      idmLevel,
      idmTime,
      idmSwept,
      idmSweepTime,
      displacementConfirmed,
      displacementRatio: maxDispScore,
      fvgLow: bestFvg?.low ?? null,
      fvgHigh: bestFvg?.high ?? null,
      fvgFormedIndex: bestFvg?.formedIdx ?? -1,
      ifvgLow: bestIfvg?.low ?? null,
      ifvgHigh: bestIfvg?.high ?? null,
      ifvgFormedIndex: bestIfvg?.formedIdx ?? -1,
      obZone: toZoneBox('OB', bestOb),
      advanceObZone,
      bobZone: toZoneBox('BOB', bestBob),
    };
  }

  const validBarsWindow = Math.max(1, entryValidCandles);
  const lastIdx = entryBars.length - 1;
  const fvgInvalidated = chosenZone.evalResult.invalidated;
  const retestConfirmed = chosenZone.evalResult.retestConfirmed;
  let expiredReason: string | undefined;

  if (enforceFreshness && !fvgInvalidated && retestConfirmed && chosenZone.evalResult.confirmIdx >= 0) {
    const barsSinceConfirm = lastIdx - chosenZone.evalResult.confirmIdx;
    if (barsSinceConfirm > validBarsWindow) {
      expiredReason = `Active Running (${barsSinceConfirm} bars since confirm)`;
    }
  }

  return {
    sweepTime,
    cisdConfirmed,
    cisdIndex,
    cisdLevel,
    cisdTime,
    chochConfirmed,
    chochLevel,
    chochTime,
    bosConfirmed,
    bosLevel,
    bosTime,
    idmLevel,
    idmTime,
    idmSwept,
    idmSweepTime,
    displacementConfirmed,
    displacementRatio: maxDispScore,
    fvgLow: bestFvg?.low ?? null,
    fvgHigh: bestFvg?.high ?? null,
    fvgFormedIndex: bestFvg?.formedIdx ?? -1,
    ifvgLow: bestIfvg?.low ?? null,
    ifvgHigh: bestIfvg?.high ?? null,
    ifvgFormedIndex: bestIfvg?.formedIdx ?? -1,
    obZone: toZoneBox('OB', bestOb),
    advanceObZone,
    bobZone: toZoneBox('BOB', bestBob),
    activeZoneLow: chosenZone.low,
    activeZoneHigh: chosenZone.high,
    fvgInvalidated,
    expiredReason,
    matchedModel: chosenModel,
    retestConfirmed,
    confirmPrice: chosenZone.evalResult.confirmPrice,
    confirmCandleTime: chosenZone.evalResult.confirmCandleTime,
  };
}

function computeScoreBreakdown(params: {
  reclaimed: boolean;
  doubleSweep: boolean;
  cisdConfirmed: boolean;
  chochConfirmed: boolean;
  bosConfirmed: boolean;
  displacementConfirmed: boolean;
  activeZoneFormed: boolean;
  retestConfirmed: boolean;
  premiumDiscountAligned: boolean;
  sdAligned: boolean;
}): { setupScore: number; setupTier: SetupTier; scoreBreakdown: SetupScoreBreakdown } {
  const crtReclaim = params.reclaimed && !params.doubleSweep ? 20 : 0;
  const cisd = params.cisdConfirmed ? 15 : 0;
  const structureShift =
    params.chochConfirmed && params.bosConfirmed
      ? 15
      : params.chochConfirmed || params.bosConfirmed
      ? 10
      : 0;
  const displacement = params.displacementConfirmed ? 10 : 0;
  const zoneFormed = params.activeZoneFormed ? 15 : 0;
  const retestConfirmed = params.retestConfirmed ? 15 : 0;
  const premiumDiscount = params.premiumDiscountAligned ? 5 : 0;
  const supplyDemand = params.sdAligned ? 5 : 0;

  const setupScore =
    crtReclaim +
    cisd +
    structureShift +
    displacement +
    zoneFormed +
    retestConfirmed +
    premiumDiscount +
    supplyDemand;

  return {
    setupScore,
    setupTier: getSetupTier(setupScore),
    scoreBreakdown: {
      crtReclaim,
      cisd,
      structureShift,
      displacement,
      zoneFormed,
      retestConfirmed,
      premiumDiscount,
      supplyDemand,
    },
  };
}

/**
 * Full 3-Layer CSIF CRT–SMC–ICT Fusion Engine for one symbol & one Approved MTF Pair:
 * Layer 1 (CRT) -> Layer 2 (SMC/ICT 11 Modules) -> Layer 3 (Trade Planning + 100-Pt Score).
 */
export function analyzeSingleSymbolPair(
  item: UniverseItem,
  pair: MtfPairConfig,
  crtBars: ScannerBar[],
  entryBars: ScannerBar[],
  config: FusionScanConfig,
  optionChainMap?: Record<string, OptionChainSummaryRaw>
): FusionScannerResult {
  const ltp =
    entryBars.length > 0
      ? entryBars[entryBars.length - 1].close
      : crtBars.length > 0
      ? crtBars[crtBars.length - 1].close
      : 0;
  const tickSize = getInstrumentTickSize(ltp, item.exchange);
  const atrRaw = calcAtr(entryBars.length >= 14 ? entryBars : crtBars, 14);
  const atr = roundToTick(atrRaw, tickSize);
  const atrBuffer = Math.max(tickSize * 2, roundToTick(atrRaw * 0.25, tickSize));
  const scannedAt = new Date().toLocaleTimeString('en-IN', { hour12: false });

  const canonicalOc = resolveOptionChainCanonical(item.symbol);
  const rawOc = canonicalOc && optionChainMap ? optionChainMap[canonicalOc] : undefined;

  const zeroScore = computeScoreBreakdown({
    reclaimed: false,
    doubleSweep: false,
    cisdConfirmed: false,
    chochConfirmed: false,
    bosConfirmed: false,
    displacementConfirmed: false,
    activeZoneFormed: false,
    retestConfirmed: false,
    premiumDiscountAligned: false,
    sdAligned: false,
  });

  const baseResult: FusionScannerResult = {
    id: `${item.symbol}__${pair.id}`,
    symbol: item.symbol,
    shortCode: item.shortCode,
    name: item.name,
    sector: item.sector,
    exchange: item.exchange,
    pairId: pair.id,
    pairLabel: pair.label,
    crtTimeframe: pair.crtTimeframeLabel,
    entryTimeframe: pair.entryTimeframeLabel,
    ltp: roundToTick(ltp, tickSize),
    tickSize,
    atr,
    atrBuffer,
    direction: 'NEUTRAL',
    status: 'WAIT – CRT HISTORY',
    entryModelMatched: 'NONE',
    m1High: null,
    m1Low: null,
    m1Date: '--',
    m2High: null,
    m2Low: null,
    m2Close: null,
    m2Date: '--',
    sweepType: 'NONE',
    sweepTime: null,
    reclaimed: false,
    cisdConfirmed: false,
    cisdLevel: null,
    cisdTime: null,
    chochConfirmed: false,
    chochLevel: null,
    chochTime: null,
    bosConfirmed: false,
    bosLevel: null,
    bosTime: null,
    idmLevel: null,
    idmTime: null,
    idmSwept: false,
    idmSweepTime: null,
    displacementConfirmed: false,
    displacementRatio: 0,
    premiumDiscountAligned: false,
    locationZone: 'NEUTRAL',
    sdAligned: false,
    fvgLow: null,
    fvgHigh: null,
    ifvgLow: null,
    ifvgHigh: null,
    obZone: null,
    advanceObZone: null,
    bobZone: null,
    demandZone: null,
    supplyZone: null,
    moneyFlowBias: 'NEUTRAL',
    moneyFlowAligned: false,
    cmfValue: 0,
    mfiValue: 50,
    volumeSurgeRatio: 1,
    moneyFlowSource: 'ENTRY_VOL',
    optionChainConfluence: evaluateOptionChainConfluence(rawOc, 'NEUTRAL'),
    ...zeroScore,
    plannedEntry: null,
    confirmedEntry: null,
    stopLoss: null,
    riskPerUnit: null,
    target1_2R: null,
    target2_3R: null,
    riskRewardLabel: '1:2 / 1:3',
    retestConfirmed: false,
    confirmCandleTime: null,
    notes: [],
    scannedAt,
  };

  // LAYER 1 – CRT Engine
  const layer1 = runLayer1CrtEngine(crtBars);
  if (!layer1.hasEnoughHistory || entryBars.length < 8 || !layer1.chosenM1 || !layer1.chosenM2) {
    baseResult.notes.push('Insufficient historical bars for M1/M2/M3 CRT structure.');
    return baseResult;
  }

  const sdZones = detectSupplyDemandAndOB(entryBars, config.pivotLeft, config.pivotRight);
  const mf = computeMoneyFlowProfile(crtBars, entryBars, layer1.direction);
  const ocConfluence = evaluateOptionChainConfluence(rawOc, layer1.direction);

  const enriched: FusionScannerResult = {
    ...baseResult,
    m1High: roundToTick(layer1.chosenM1.high, tickSize),
    m1Low: roundToTick(layer1.chosenM1.low, tickSize),
    m1Date: layer1.chosenM1.time.slice(0, 10),
    m2High: roundToTick(layer1.chosenM2.high, tickSize),
    m2Low: roundToTick(layer1.chosenM2.low, tickSize),
    m2Close: roundToTick(layer1.chosenM2.close, tickSize),
    m2Date: layer1.chosenM2.time.slice(0, 10),
    sweepType: layer1.sweepType,
    reclaimed: layer1.reclaimed,
    direction: layer1.direction,
    demandZone: sdZones.demandZone,
    supplyZone: sdZones.supplyZone,
    moneyFlowBias: mf.moneyFlowBias,
    moneyFlowAligned: mf.moneyFlowAligned,
    cmfValue: mf.cmfValue,
    mfiValue: mf.mfiValue,
    volumeSurgeRatio: mf.volumeSurgeRatio,
    moneyFlowSource: mf.moneyFlowSource,
    optionChainConfluence: ocConfluence,
  };

  if (layer1.sweepType === 'DOUBLE_SWEEP') {
    enriched.status = 'REJECTED';
    enriched.rejectionReason = 'Double Sweep';
    enriched.notes.push('Double Sweep Rule: M2 swept both M1 High and M1 Low -> Setup Rejected.');
    return enriched;
  }

  if (layer1.sweepType === 'NONE') {
    enriched.status = 'WAIT – SWEEP';
    enriched.notes.push('M1 Reference Range marked. Waiting for M2 Liquidity Sweep.');
    return enriched;
  }

  if (!layer1.reclaimed) {
    enriched.status = 'WAIT – RECLAIM';
    enriched.notes.push(
      `M2 swept ${layer1.direction === 'BULLISH' ? 'M1 Low (SSL)' : 'M1 High (BSL)'}, waiting for close back inside M1 range.`
    );
    return enriched;
  }

  if (layer1.isLiveFormingM2) {
    enriched.notes.push(`Live ${pair.crtTimeframeLabel} M2 currently inside M1 reclaim range (forming).`);
  }

  // LAYER 2 – SMC/ICT Confirmation Engine
  const dir = layer1.direction as 'BULLISH' | 'BEARISH';
  const m2Extreme = dir === 'BULLISH' ? layer1.chosenM2.low : layer1.chosenM2.high;

  const entryEval = evaluateEntryTimeframe(
    entryBars,
    dir,
    layer1.chosenM2.timestamp,
    m2Extreme,
    config.entryValidCandles,
    config.entryModel
  );

  // Supply/Demand Context & Premium/Discount Entry Location Filter
  const dealingHigh = Math.max(layer1.chosenM1.high, layer1.chosenM2.high);
  const dealingLow = Math.min(layer1.chosenM1.low, layer1.chosenM2.low);
  const rangeSplit = (dealingHigh + dealingLow) / 2;
  const activeReferencePrice =
    entryEval.activeZoneLow !== null && entryEval.activeZoneHigh !== null
      ? (entryEval.activeZoneLow + entryEval.activeZoneHigh) / 2
      : ltp;

  const locationZone: 'DISCOUNT' | 'PREMIUM' =
    activeReferencePrice <= rangeSplit ? 'DISCOUNT' : 'PREMIUM';
  const premiumDiscountAligned =
    (dir === 'BULLISH' && locationZone === 'DISCOUNT') ||
    (dir === 'BEARISH' && locationZone === 'PREMIUM');

  const sdAligned =
    dir === 'BULLISH'
      ? Boolean(
          sdZones.demandZone &&
            activeReferencePrice >= sdZones.demandZone.low - atrRaw &&
            (!sdZones.supplyZone || activeReferencePrice < sdZones.supplyZone.low)
        )
      : Boolean(
          sdZones.supplyZone &&
            activeReferencePrice <= sdZones.supplyZone.high + atrRaw &&
            (!sdZones.demandZone || activeReferencePrice > sdZones.demandZone.high)
        );

  enriched.sweepTime = entryEval.sweepTime;
  enriched.cisdConfirmed = entryEval.cisdConfirmed;
  enriched.cisdLevel = entryEval.cisdLevel ? roundToTick(entryEval.cisdLevel, tickSize) : null;
  enriched.cisdTime = entryEval.cisdTime;
  enriched.chochConfirmed = entryEval.chochConfirmed;
  enriched.chochLevel = entryEval.chochLevel !== null ? roundToTick(entryEval.chochLevel, tickSize) : null;
  enriched.chochTime = entryEval.chochTime;
  enriched.bosConfirmed = entryEval.bosConfirmed;
  enriched.bosLevel = entryEval.bosLevel !== null ? roundToTick(entryEval.bosLevel, tickSize) : null;
  enriched.bosTime = entryEval.bosTime;
  enriched.idmLevel = entryEval.idmLevel !== null ? roundToTick(entryEval.idmLevel, tickSize) : null;
  enriched.idmTime = entryEval.idmTime;
  enriched.idmSwept = entryEval.idmSwept;
  enriched.idmSweepTime = entryEval.idmSweepTime;
  enriched.displacementConfirmed = entryEval.displacementConfirmed;
  enriched.displacementRatio = entryEval.displacementRatio;
  enriched.premiumDiscountAligned = premiumDiscountAligned;
  enriched.locationZone = locationZone;
  enriched.sdAligned = sdAligned;

  enriched.fvgLow = entryEval.fvgLow !== null ? roundToTick(entryEval.fvgLow, tickSize) : null;
  enriched.fvgHigh = entryEval.fvgHigh !== null ? roundToTick(entryEval.fvgHigh, tickSize) : null;
  enriched.ifvgLow = entryEval.ifvgLow !== null ? roundToTick(entryEval.ifvgLow, tickSize) : null;
  enriched.ifvgHigh = entryEval.ifvgHigh !== null ? roundToTick(entryEval.ifvgHigh, tickSize) : null;
  enriched.obZone = entryEval.obZone ?? (dir === 'BULLISH' ? sdZones.obBull : sdZones.obBear);
  enriched.advanceObZone = entryEval.advanceObZone;
  enriched.bobZone = entryEval.bobZone ?? (dir === 'BULLISH' ? sdZones.bobBull : sdZones.bobBear);
  enriched.entryModelMatched = entryEval.matchedModel;
  enriched.retestConfirmed = entryEval.retestConfirmed;
  enriched.confirmCandleTime = entryEval.confirmCandleTime;
  enriched.expiredReason = entryEval.expiredReason;

  const applyScore = (activeZoneFormed: boolean, retestFlag: boolean) => {
    const scored = computeScoreBreakdown({
      reclaimed: true,
      doubleSweep: false,
      cisdConfirmed: entryEval.cisdConfirmed,
      chochConfirmed: entryEval.chochConfirmed,
      bosConfirmed: entryEval.bosConfirmed,
      displacementConfirmed: entryEval.displacementConfirmed,
      activeZoneFormed,
      retestConfirmed: retestFlag,
      premiumDiscountAligned,
      sdAligned,
    });
    enriched.setupScore = scored.setupScore;
    enriched.setupTier = scored.setupTier;
    enriched.scoreBreakdown = scored.scoreBreakdown;
  };

  if (!entryEval.cisdConfirmed) {
    applyScore(false, false);
    enriched.status = 'WAIT – CISD PENDING';
    enriched.notes.push(
      `M2 Reclaim confirmed on ${pair.crtTimeframeLabel}. Waiting for ${dir} CISD on ${pair.entryTimeframeLabel}.`
    );
    return enriched;
  }

  if (entryEval.matchedModel === 'NONE' || entryEval.activeZoneLow === null || entryEval.activeZoneHigh === null) {
    applyScore(false, false);
    enriched.status = 'WAIT – FVG NOT FORMED';
    enriched.notes.push(
      `${dir} CISD confirmed at ${formatAssetPrice(enriched.cisdLevel, item.symbol, item.exchange, tickSize)}. Waiting for ${config.entryModel} zone formation.`
    );
    return enriched;
  }

  // LAYER 3 – Trade Planning & Scoring Engine (Strict Mandatory Gate)
  const activeLow = entryEval.activeZoneLow;
  const activeHigh = entryEval.activeZoneHigh;
  const midpoint = roundToTick((activeLow + activeHigh) / 2, tickSize);
  const confirmedPrice =
    entryEval.retestConfirmed && entryEval.confirmPrice !== null
      ? roundToTick(entryEval.confirmPrice, tickSize)
      : null;
  const activeEntry = confirmedPrice ?? midpoint;
  const minStructuralRisk = Math.max(
    tickSize * 4,
    roundToTick(Math.max(atrRaw * 0.75, ltp * 0.0012), tickSize)
  );
  const rawStructuralSl =
    dir === 'BULLISH'
      ? Math.min(layer1.chosenM2.low - atrBuffer, activeEntry - minStructuralRisk)
      : Math.max(layer1.chosenM2.high + atrBuffer, activeEntry + minStructuralRisk);
  const stopLoss = roundToTick(rawStructuralSl, tickSize);

  const validGeometry = dir === 'BULLISH' ? activeEntry > stopLoss : activeEntry < stopLoss;
  if (!validGeometry) {
    applyScore(false, false);
    enriched.plannedEntry = midpoint;
    enriched.stopLoss = stopLoss;
    enriched.status = 'REJECTED';
    enriched.rejectionReason = 'Invalid SL Geometry';
    enriched.notes.push('Entry level sits beyond M2 Sweep SL extreme -> Setup Rejected.');
    return enriched;
  }

  const risk = Math.max(tickSize, Math.abs(activeEntry - stopLoss));
  const t1 =
    dir === 'BULLISH'
      ? roundToTick(activeEntry + risk * 2, tickSize)
      : roundToTick(activeEntry - risk * 2, tickSize);
  const t2 =
    dir === 'BULLISH'
      ? roundToTick(activeEntry + risk * 3, tickSize)
      : roundToTick(activeEntry - risk * 3, tickSize);

  enriched.plannedEntry = midpoint;
  enriched.stopLoss = stopLoss;
  enriched.riskPerUnit = roundToTick(risk, tickSize);
  enriched.target1_2R = t1;
  enriched.target2_3R = t2;

  if (entryEval.fvgInvalidated) {
    applyScore(false, false);
    enriched.status = 'REJECTED';
    enriched.rejectionReason = entryEval.expiredReason || `${entryEval.matchedModel} Invalidated`;
    enriched.notes.push(
      entryEval.expiredReason
        ? `${entryEval.matchedModel} ${entryEval.expiredReason}.`
        : `${entryEval.matchedModel} Zone invalidated (price closed beyond zone/SL against setup direction).`
    );
    return enriched;
  }

  applyScore(true, entryEval.retestConfirmed);

  // Mandatory Gate: Score alone NEVER triggers BUY/SELL without Retest Confirmation
  if (!entryEval.retestConfirmed) {
    enriched.status = 'FVG FORMED – RETEST PENDING';
    enriched.notes.push(
      `${entryEval.matchedModel} Zone ${formatAssetPrice(activeLow, item.symbol, item.exchange, tickSize)}–${formatAssetPrice(activeHigh, item.symbol, item.exchange, tickSize)} formed (Score ${enriched.setupScore}/100 · ${enriched.setupTier}). Waiting for retest confirmation.`
    );
    return enriched;
  }

  // Optional High-Accuracy Confluence Gate (filters out weak chop setups)
  if (
    config.highAccuracyFilter &&
    (enriched.setupScore < 85 ||
      (!entryEval.chochConfirmed && !entryEval.bosConfirmed) ||
      !entryEval.displacementConfirmed ||
      !premiumDiscountAligned)
  ) {
    enriched.status = 'REJECTED';
    enriched.rejectionReason = `Low Confluence (${enriched.setupScore}/100)`;
    enriched.notes.push(
      `High-Accuracy Filter active: requires Score >= 85 + CHoCH/BOS + Displacement + Premium/Discount alignment.`
    );
    return enriched;
  }

  // Optional Money Flow Confluence Filter
  if (config.moneyFlowFilter && !mf.moneyFlowAligned) {
    enriched.status = 'REJECTED';
    enriched.rejectionReason = `Money Flow ${mf.moneyFlowBias} (CMF ${mf.cmfValue})`;
    enriched.notes.push(
      `Money Flow Filter active: ${dir} setup needs aligned CMF/MFI (${mf.moneyFlowBias}, MFI ${mf.mfiValue}).`
    );
    return enriched;
  }

  // Optional NSE Option Chain OI Filter (applies to symbols with live exchange OI)
  if (config.nseOptionChainFilter && ocConfluence && !ocConfluence.alignedWithSetup) {
    enriched.status = 'REJECTED';
    enriched.rejectionReason = `NSE OI ${ocConfluence.oiBias} (PCR ${ocConfluence.pcr})`;
    enriched.notes.push(
      `NSE Option Chain Filter active: ${dir} setup requires aligned OI Bias (Current: ${ocConfluence.oiBias}, PCR ${ocConfluence.pcr}, MaxPain ₹${ocConfluence.maxPain ?? '--'}).`
    );
    return enriched;
  }

  const ocSummaryNote = ocConfluence
    ? ` · NSE PCR ${ocConfluence.pcr} (${ocConfluence.oiBias}, MaxPain ₹${ocConfluence.maxPain ?? '--'})`
    : '';
  enriched.confirmedEntry = confirmedPrice ?? midpoint;
  enriched.status = dir === 'BULLISH' ? 'BUY' : 'SELL';
  enriched.notes.push(
    `Retest Confirmed (${enriched.setupScore}/100 · ${enriched.setupTier} · MF ${mf.moneyFlowBias} CMF ${mf.cmfValue}${ocSummaryNote}): ${enriched.status} @ ${formatAssetPrice(enriched.confirmedEntry, item.symbol, item.exchange, tickSize)} · SL ${formatAssetPrice(stopLoss, item.symbol, item.exchange, tickSize)} · T1(2R) ${formatAssetPrice(t1, item.symbol, item.exchange, tickSize)} · T2(3R) ${formatAssetPrice(t2, item.symbol, item.exchange, tickSize)}.`
  );
  return enriched;
}

const ENTRY_MODELS_FOR_COMPARISON: { id: Exclude<CoreEntryZoneModel, 'SMA20' | 'EMA950' | 'EMA921' | 'NR4'>; label: string }[] = [
  { id: 'FVG', label: 'FVG (Primary)' },
  { id: 'IFVG', label: 'IFVG (Inversion FVG)' },
  { id: 'OB', label: 'Order Block (OB)' },
  { id: 'BOB', label: 'Breaker Block (BOB)' },
];

/**
 * Runs historical Multi-Timeframe Backtest across ALL 5 Approved Pairs AND
 * independently compares all 4 SMC Entry Models (FVG vs IFVG vs OB vs BOB).
 */
export async function runFusionBacktest(
  items: UniverseItem[],
  config: FusionScanConfig
): Promise<{
  pairPerformance: MtfPairPerformance[];
  modelPerformance: EntryModelPerformance[];
  trades: FusionBacktestTrade[];
}> {
  const sampleItems = items.slice(0, 15);
  const symbols = sampleItems.map((u) => u.symbol);

  const [bars1mo, bars1wk, bars1d, bars4h, bars1h, bars30m, bars5m] = await Promise.all([
    fetchFusionCandlesBatch(symbols, '1mo', '2y'),
    fetchFusionCandlesBatch(symbols, '1wk', '1y'),
    fetchFusionCandlesBatch(symbols, '1d', config.dailyHistoryRange),
    fetchFusionCandlesBatch(symbols, '4h', '3mo'),
    fetchFusionCandlesBatch(symbols, '1h', '1mo'),
    fetchFusionCandlesBatch(symbols, '30m', '1mo'),
    fetchFusionCandlesBatch(symbols, '5m', '5d'),
  ]);

  const intervalDataMap: Record<string, Record<string, ScannerBar[]>> = {
    '1mo': bars1mo,
    '1wk': bars1wk,
    '1d': bars1d,
    '4h': bars4h,
    '1h': bars1h,
    '30m': bars30m,
    '5m': bars5m,
  };

  const trades: FusionBacktestTrade[] = [];
  const pairPerfMap = new Map<MtfPairId, MtfPairPerformance>();
  const modelPerfMap = new Map<CoreEntryZoneModel, EntryModelPerformance>();

  for (const pair of APPROVED_MTF_PAIRS) {
    pairPerfMap.set(pair.id, {
      pairId: pair.id,
      pairLabel: pair.label,
      totalSetups: 0,
      confirmedTrades: 0,
      wins2R: 0,
      wins3R: 0,
      losses: 0,
      winRatePct: 0,
      netR: 0,
      profitFactor: 0,
      avgRiskPct: 0,
    });
  }

  for (const em of ENTRY_MODELS_FOR_COMPARISON) {
    modelPerfMap.set(em.id, {
      entryModel: em.id,
      label: em.label,
      totalSetups: 0,
      confirmedTrades: 0,
      wins2R: 0,
      wins3R: 0,
      losses: 0,
      winRatePct: 0,
      netR: 0,
      profitFactor: 0,
    });
  }

  const simulateOutcome = (
    entryBars: ScannerBar[],
    evalRes: EntryEvalResult,
    m2: ScannerBar,
    dir: 'BULLISH' | 'BEARISH',
    tickSize: number,
    atrBuffer: number
  ) => {
    const fallbackMid =
      evalRes.activeZoneLow !== null && evalRes.activeZoneHigh !== null
        ? (evalRes.activeZoneLow + evalRes.activeZoneHigh) / 2
        : m2.close;
    const entry = roundToTick(evalRes.confirmPrice ?? fallbackMid, tickSize);
    const stopLoss =
      dir === 'BULLISH'
        ? roundToTick(m2.low - atrBuffer, tickSize)
        : roundToTick(m2.high + atrBuffer, tickSize);
    if ((dir === 'BULLISH' && entry <= stopLoss) || (dir === 'BEARISH' && entry >= stopLoss)) {
      return null;
    }
    const risk = Math.max(tickSize, Math.abs(entry - stopLoss));
    const t1 = dir === 'BULLISH' ? roundToTick(entry + risk * 2, tickSize) : roundToTick(entry - risk * 2, tickSize);
    const t2 = dir === 'BULLISH' ? roundToTick(entry + risk * 3, tickSize) : roundToTick(entry - risk * 3, tickSize);

    const confirmIdx = evalRes.confirmCandleTime
      ? entryBars.findIndex((b) => b.time === evalRes.confirmCandleTime)
      : -1;
    if (confirmIdx < 0 || confirmIdx >= entryBars.length - 1) return null;

    let outcome: 'WIN_3R' | 'WIN_2R' | 'LOSS' = 'LOSS';
    let rMultiple = -1;
    let exitPrice = stopLoss;
    let exitDate = entryBars[entryBars.length - 1].time.slice(0, 10);
    let hitT1 = false;
    let resolved = false;

    for (let k = confirmIdx + 1; k < entryBars.length; k++) {
      const bar = entryBars[k];
      if (dir === 'BULLISH') {
        if (bar.low <= stopLoss) {
          if (hitT1) {
            break;
          }
          outcome = 'LOSS';
          rMultiple = -1;
          exitPrice = stopLoss;
          exitDate = bar.time.slice(0, 10);
          resolved = true;
          break;
        }
        if (bar.high >= t2) {
          outcome = 'WIN_3R';
          rMultiple = 3;
          exitPrice = t2;
          exitDate = bar.time.slice(0, 10);
          resolved = true;
          break;
        }
        if (bar.high >= t1 && !hitT1) {
          hitT1 = true;
          outcome = 'WIN_2R';
          rMultiple = 2;
          exitPrice = t1;
          exitDate = bar.time.slice(0, 10);
          resolved = true;
        }
      } else {
        if (bar.high >= stopLoss) {
          if (hitT1) {
            break;
          }
          outcome = 'LOSS';
          rMultiple = -1;
          exitPrice = stopLoss;
          exitDate = bar.time.slice(0, 10);
          resolved = true;
          break;
        }
        if (bar.low <= t2) {
          outcome = 'WIN_3R';
          rMultiple = 3;
          exitPrice = t2;
          exitDate = bar.time.slice(0, 10);
          resolved = true;
          break;
        }
        if (bar.low <= t1 && !hitT1) {
          hitT1 = true;
          outcome = 'WIN_2R';
          rMultiple = 2;
          exitPrice = t1;
          exitDate = bar.time.slice(0, 10);
          resolved = true;
        }
      }
    }

    if (!resolved) return null;
    return { entry, stopLoss, risk, t1, t2, outcome, rMultiple, exitPrice, exitDate };
  };

  for (const item of sampleItems) {
    for (const pair of APPROVED_MTF_PAIRS) {
      const crtBars = intervalDataMap[pair.crtInterval]?.[item.symbol] ?? [];
      const entryBars = intervalDataMap[pair.entryInterval]?.[item.symbol] ?? [];
      if (crtBars.length < 4 || entryBars.length < 15) continue;

      const perf = pairPerfMap.get(pair.id)!;
      const tickSize = getInstrumentTickSize(crtBars[crtBars.length - 1].close, item.exchange);
      const atrRaw = calcAtr(entryBars, 14);
      const atrBuffer = Math.max(tickSize * 2, roundToTick(atrRaw * 0.25, tickSize));

      const startIdx = Math.max(1, crtBars.length - 10);
      for (let idx = startIdx; idx < crtBars.length - 1; idx++) {
        const m1 = crtBars[idx - 1];
        const m2 = crtBars[idx];
        const sweptLow = m2.low < m1.low;
        const sweptHigh = m2.high > m1.high;
        if (sweptLow && sweptHigh) continue;
        if (!sweptLow && !sweptHigh) continue;

        const dir: 'BULLISH' | 'BEARISH' = sweptLow ? 'BULLISH' : 'BEARISH';
        const reclaimed = m2.close >= m1.low && m2.close <= m1.high;
        if (!reclaimed) continue;

        perf.totalSetups += 1;
        const m2Extreme = dir === 'BULLISH' ? m2.low : m2.high;
        const m3EndTs = idx + 2 < crtBars.length ? crtBars[idx + 2].timestamp : undefined;

        // 1. Selected Entry Model performance across 5 MTF Pairs
        const evalRes = evaluateEntryTimeframe(
          entryBars,
          dir,
          m2.timestamp,
          m2Extreme,
          config.entryValidCandles,
          config.entryModel,
          false,
          m3EndTs
        );

        const midZone =
          evalRes.activeZoneLow !== null && evalRes.activeZoneHigh !== null
            ? (evalRes.activeZoneLow + evalRes.activeZoneHigh) / 2
            : m2.close;
        const m1m2Mid = (Math.max(m1.high, m2.high) + Math.min(m1.low, m2.low)) / 2;
        const pdOk = dir === 'BULLISH' ? midZone <= m1m2Mid : midZone >= m1m2Mid;
        const passesHighAccuracy =
          !config.highAccuracyFilter ||
          ((evalRes.chochConfirmed || evalRes.bosConfirmed) &&
            evalRes.displacementConfirmed &&
            pdOk &&
            computeScoreBreakdown({
              reclaimed: true,
              doubleSweep: false,
              cisdConfirmed: evalRes.cisdConfirmed,
              chochConfirmed: evalRes.chochConfirmed,
              bosConfirmed: evalRes.bosConfirmed,
              displacementConfirmed: evalRes.displacementConfirmed,
              activeZoneFormed: evalRes.matchedModel !== 'NONE',
              retestConfirmed: evalRes.retestConfirmed,
              premiumDiscountAligned: pdOk,
              sdAligned: false,
            }).setupScore >= 85);

        const confirmBarIdx = evalRes.confirmCandleTime
          ? entryBars.findIndex((b) => b.time === evalRes.confirmCandleTime)
          : -1;
        const mfAtConfirm =
          confirmBarIdx >= 6
            ? computeMoneyFlowProfile(
                crtBars.slice(0, idx + 1),
                entryBars.slice(0, confirmBarIdx + 1),
                dir
              ).moneyFlowAligned
            : true;

        if (
          evalRes.cisdConfirmed &&
          evalRes.matchedModel !== 'NONE' &&
          !evalRes.fvgInvalidated &&
          evalRes.retestConfirmed &&
          passesHighAccuracy &&
          (!config.moneyFlowFilter || mfAtConfirm)
        ) {
          const sim = simulateOutcome(entryBars, evalRes, m2, dir, tickSize, atrBuffer);
          if (sim) {
            perf.confirmedTrades += 1;
            if (sim.outcome === 'WIN_3R') perf.wins3R += 1;
            else if (sim.outcome === 'WIN_2R') perf.wins2R += 1;
            else perf.losses += 1;
            perf.netR += sim.rMultiple;
            perf.avgRiskPct += sim.entry > 0 ? (sim.risk / sim.entry) * 100 : 0;

            trades.push({
              id: `${item.shortCode}-${pair.id}-${idx}`,
              symbol: item.symbol,
              shortCode: item.shortCode,
              pairId: pair.id,
              pairLabel: pair.label,
              direction: dir,
              entryModel: evalRes.matchedModel,
              signalDate: m2.time.slice(0, 10),
              entry: sim.entry,
              stopLoss: sim.stopLoss,
              target1_2R: sim.t1,
              target2_3R: sim.t2,
              exitPrice: sim.exitPrice,
              exitDate: sim.exitDate,
              outcome: sim.outcome,
              rMultiple: sim.rMultiple,
            });
          }
        }

        // 2. Independent Comparative Evaluation per SMC Entry Model (FVG vs IFVG vs OB vs BOB)
        for (const em of ENTRY_MODELS_FOR_COMPARISON) {
          const mPerf = modelPerfMap.get(em.id)!;
          mPerf.totalSetups += 1;
          const mEval = evaluateEntryTimeframe(
            entryBars,
            dir,
            m2.timestamp,
            m2Extreme,
            config.entryValidCandles,
            em.id,
            false,
            m3EndTs
          );
          if (!mEval.cisdConfirmed || mEval.matchedModel === 'NONE' || mEval.fvgInvalidated || !mEval.retestConfirmed) {
            continue;
          }
          const mSim = simulateOutcome(entryBars, mEval, m2, dir, tickSize, atrBuffer);
          if (!mSim) continue;

          mPerf.confirmedTrades += 1;
          if (mSim.outcome === 'WIN_3R') mPerf.wins3R += 1;
          else if (mSim.outcome === 'WIN_2R') mPerf.wins2R += 1;
          else mPerf.losses += 1;
          mPerf.netR += mSim.rMultiple;
        }
      }
    }
  }

  const finalizeStats = <T extends { wins2R: number; wins3R: number; losses: number; confirmedTrades: number; netR: number }>(
    raw: T
  ) => {
    const wins = raw.wins2R + raw.wins3R;
    const grossWinR = raw.wins2R * 2 + raw.wins3R * 3;
    const grossLossR = raw.losses * 1;
    return {
      ...raw,
      winRatePct: raw.confirmedTrades > 0 ? Number(((wins / raw.confirmedTrades) * 100).toFixed(1)) : 0,
      netR: Number(raw.netR.toFixed(1)),
      profitFactor: grossLossR > 0 ? Number((grossWinR / grossLossR).toFixed(2)) : grossWinR > 0 ? 9.99 : 0,
    };
  };

  const pairPerformance: MtfPairPerformance[] = Array.from(pairPerfMap.values()).map((perf) => ({
    ...finalizeStats(perf),
    avgRiskPct: perf.confirmedTrades > 0 ? Number((perf.avgRiskPct / perf.confirmedTrades).toFixed(2)) : 0,
  }));

  const modelPerformance: EntryModelPerformance[] = Array.from(modelPerfMap.values()).map(finalizeStats);

  return { pairPerformance, modelPerformance, trades: trades.reverse() };
}
