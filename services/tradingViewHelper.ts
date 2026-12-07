import { FusionScannerResult, MtfPairId } from './csifFusionEngine';

const YAHOO_TO_TV_SYMBOL_MAP: Record<string, string> = {
  '^NSEI': 'NSE:NIFTY',
  '^NSMIDCP': 'NSE:NIFTYJR',
  '^CNX100': 'NSE:CNX100',
  '^CNX200': 'NSE:CNX200',
  '^CRSLDX': 'NSE:CNX500',
  '^NSEMDCP50': 'NSE:NIFTYMIDCAP50',
  'NIFTY_MIDCAP_100.NS': 'NSE:CNXMIDCAP',
  '^CNXMIDCAP': 'NSE:NIFTY_MID_SELECT',
  '^CNXSC': 'NSE:CNXSMALLCAP',
  'NIFTYSMLCAP250.NS': 'NSE:NIFTYSMLCAP250',
  'NIFTY_LARGEMID250.NS': 'NSE:NIFTYLARGEMID250',
  'NIFTY_TOTAL_MKT.NS': 'NSE:NIFTYTOTALMKT',
  '^NSEBANK': 'NSE:BANKNIFTY',
  'NIFTY_FIN_SERVICE.NS': 'NSE:CNXFINANCE',
  '^CNXFIN': 'NSE:CNXFINANCE',
  '^CNXPSUBANK': 'NSE:CNXPSUBANK',
  'NIFTY_PVT_BANK.NS': 'NSE:NIFTYPVTBANK',
  '^CNXIT': 'NSE:CNXIT',
  '^CNXAUTO': 'NSE:CNXAUTO',
  '^CNXFMCG': 'NSE:CNXFMCG',
  '^CNXPHARMA': 'NSE:CNXPHARMA',
  'NIFTY_HEALTHCARE.NS': 'NSE:CNXHEALTHCARE',
  '^CNXMETAL': 'NSE:CNXMETAL',
  '^CNXREALTY': 'NSE:CNXREALTY',
  '^CNXENERGY': 'NSE:CNXENERGY',
  'NIFTY_OIL_AND_GAS.NS': 'NSE:NIFTYOILGAS',
  '^CNXMEDIA': 'NSE:CNXMEDIA',
  '^CNXINFRA': 'NSE:CNXINFRA',
  '^CNXPSE': 'NSE:CNXPSE',
  '^CNXMNC': 'NSE:CNXMNC',
  '^CNXCONSUM': 'NSE:CNXCONSUMPTION',
  'NIFTY_COMMODITIES.NS': 'NSE:CNXCOMMODITIES',
  'NIFTY_SERV_SECTOR.NS': 'NSE:CNXSERVICE',
  'NIFTY_CPSE.NS': 'NSE:CPSE',
  'NIFTY_GROWSECT_15.NS': 'NSE:NIFTYGROWSECT15',
  'NIFTY_ALPHA_50.NS': 'NSE:NIFTYALPHA50',
  'NIFTY_IND_DIGITAL.NS': 'NSE:NIFTYINDDIGITAL',
  'NIFTY_CONSR_DURBL.NS': 'NSE:NIFTYCONSRDURBL',
  '^INDIAVIX': 'NSE:INDIAVIX',
  '^BSESN': 'BSE:SENSEX',
  'BSE-BANK.BO': 'BSE:BANKEX',
  BTCUSD: 'BINANCE:BTCUSDT',
  SOLUSD: 'BINANCE:SOLUSDT',
  'ETHUSDT.P': 'BINANCE:ETHUSDT.P',
  'XAUUSDT.P': 'BINANCE:XAUUSDT.P',
  'XAUTUSD.P': 'BYBIT:XAUTUSDT.P',
  XAGUSD: 'OANDA:XAGUSD',
  US30: 'TVC:DJI',
  DXY: 'TVC:DXY',
  NZDUSD: 'FX:NZDUSD',
  USDJPY: 'FX:USDJPY',
  NVDA: 'NASDAQ:NVDA',
};

export function toTradingViewSymbol(yahooSymbol: string, exchangeHint?: string): string {
  const clean = yahooSymbol.trim().toUpperCase();
  if (YAHOO_TO_TV_SYMBOL_MAP[clean]) {
    return YAHOO_TO_TV_SYMBOL_MAP[clean];
  }

  if (clean.endsWith('.BO')) {
    const base = clean.slice(0, -3).replace(/&/g, '_').replace(/-/g, '_');
    return `BSE:${base}`;
  }

  if (clean.endsWith('.NS')) {
    const base = clean.slice(0, -3).replace(/&/g, '_').replace(/-/g, '_');
    return `NSE:${base}`;
  }

  const normalized = clean.replace(/^\^/, '').replace(/&/g, '_').replace(/-/g, '_');
  if (exchangeHint === 'BSE') return `BSE:${normalized}`;
  return `NSE:${normalized}`;
}

export function toTradingViewInterval(pairId: MtfPairId, tf: 'ENTRY' | 'CRT' = 'ENTRY'): string {
  if (tf === 'CRT') {
    switch (pairId) {
      case 'MONTHLY_DAILY':
        return '1M';
      case 'WEEKLY_4H':
        return '1W';
      case 'DAILY_30M':
        return '1D';
      case '4H_5M':
        return '240';
      case '1H_5M':
        return '60';
    }
  }
  switch (pairId) {
    case 'MONTHLY_DAILY':
      return '1D';
    case 'WEEKLY_4H':
      return '240';
    case 'DAILY_30M':
      return '30';
    case '4H_5M':
    case '1H_5M':
      return '5';
  }
}

export function getTradingViewChartUrl(
  setup: Pick<FusionScannerResult, 'symbol' | 'exchange' | 'pairId'>,
  tf: 'ENTRY' | 'CRT' = 'ENTRY'
): string {
  const tvSym = toTradingViewSymbol(setup.symbol, setup.exchange);
  const tvInterval = toTradingViewInterval(setup.pairId, tf);
  return `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSym)}&interval=${encodeURIComponent(tvInterval)}`;
}

export function buildTradingViewWatchlistText(setups: FusionScannerResult[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const s of setups) {
    const tvSym = toTradingViewSymbol(s.symbol, s.exchange);
    if (!seen.has(tvSym)) {
      seen.add(tvSym);
      lines.push(tvSym);
    }
  }
  return lines.join('\n');
}

export function buildPineSetupOverlay(setup: FusionScannerResult): string {
  const entry = setup.confirmedEntry ?? setup.plannedEntry;
  const tvSym = toTradingViewSymbol(setup.symbol, setup.exchange);
  const lines: string[] = [
    `//@version=5`,
    `indicator("Algos 5.0 CSIF Setup - ${setup.shortCode}", overlay=true)`,
    `// Symbol: ${tvSym} | Pair: ${setup.pairLabel} | Status: ${setup.status} | Score: ${setup.setupScore}/100`,
  ];

  if (entry !== null) {
    lines.push(
      `hline(${entry}, title="Entry (${setup.confirmedEntry !== null ? 'Confirmed' : 'Planned'})", color=color.new(color.aqua, 0), linewidth=2, linestyle=hline.style_solid)`
    );
  }
  if (setup.stopLoss !== null) {
    lines.push(
      `hline(${setup.stopLoss}, title="Stop Loss", color=color.new(color.red, 0), linewidth=2, linestyle=hline.style_dashed)`
    );
  }
  if (setup.target1_2R !== null) {
    lines.push(
      `hline(${setup.target1_2R}, title="Target 1 (2R)", color=color.new(color.green, 0), linewidth=1, linestyle=hline.style_dashed)`
    );
  }
  if (setup.target2_3R !== null) {
    lines.push(
      `hline(${setup.target2_3R}, title="Target 2 (3R)", color=color.new(color.lime, 0), linewidth=2, linestyle=hline.style_dotted)`
    );
  }
  if (setup.m1High !== null) {
    lines.push(
      `hline(${setup.m1High}, title="CRT M1 High", color=color.new(color.gray, 40), linewidth=1, linestyle=hline.style_dotted)`
    );
  }
  if (setup.m1Low !== null) {
    lines.push(
      `hline(${setup.m1Low}, title="CRT M1 Low", color=color.new(color.gray, 40), linewidth=1, linestyle=hline.style_dotted)`
    );
  }
  if (setup.idmLevel !== null) {
    lines.push(
      `hline(${setup.idmLevel}, title="IDM Inducement${setup.idmSwept ? ' (Swept)' : ''}", color=color.new(color.yellow, 10), linewidth=1, linestyle=hline.style_dashed)`
    );
  }
  if (setup.chochLevel !== null) {
    lines.push(
      `hline(${setup.chochLevel}, title="CHoCH Level", color=color.new(color.teal, 15), linewidth=1, linestyle=hline.style_dotted)`
    );
  }
  if (setup.bosLevel !== null) {
    lines.push(
      `hline(${setup.bosLevel}, title="BOS Level", color=color.new(color.blue, 15), linewidth=1, linestyle=hline.style_dotted)`
    );
  }
  if (setup.obZone) {
    lines.push(
      `hline(${setup.obZone.low}, title="OB Low", color=color.new(color.emerald, 30), linewidth=1, linestyle=hline.style_solid)`
    );
    lines.push(
      `hline(${setup.obZone.high}, title="OB High", color=color.new(color.emerald, 30), linewidth=1, linestyle=hline.style_solid)`
    );
  }
  if (setup.advanceObZone) {
    lines.push(
      `hline(${setup.advanceObZone.low}, title="Advance OB Low", color=color.new(color.aqua, 20), linewidth=1, linestyle=hline.style_dashed)`
    );
    lines.push(
      `hline(${setup.advanceObZone.high}, title="Advance OB High", color=color.new(color.aqua, 20), linewidth=1, linestyle=hline.style_dashed)`
    );
  }
  if (setup.fvgLow !== null && setup.fvgHigh !== null) {
    lines.push(
      `hline(${setup.fvgLow}, title="FVG Low", color=color.new(color.orange, 35), linewidth=1, linestyle=hline.style_dashed)`
    );
    lines.push(
      `hline(${setup.fvgHigh}, title="FVG High", color=color.new(color.orange, 35), linewidth=1, linestyle=hline.style_dashed)`
    );
  }
  if (setup.ifvgLow !== null && setup.ifvgHigh !== null) {
    lines.push(
      `hline(${setup.ifvgLow}, title="IFVG Low", color=color.new(color.purple, 30), linewidth=1, linestyle=hline.style_dashed)`
    );
    lines.push(
      `hline(${setup.ifvgHigh}, title="IFVG High", color=color.new(color.purple, 30), linewidth=1, linestyle=hline.style_dashed)`
    );
  }
  if (setup.bobZone) {
    lines.push(
      `hline(${setup.bobZone.low}, title="BOB Low", color=color.new(color.blue, 35), linewidth=1, linestyle=hline.style_dotted)`
    );
    lines.push(
      `hline(${setup.bobZone.high}, title="BOB High", color=color.new(color.blue, 35), linewidth=1, linestyle=hline.style_dotted)`
    );
  }
  return lines.join('\n');
}
