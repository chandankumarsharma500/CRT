import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  ShieldCheck,
  Target,
  TrendingUp,
  TrendingDown,
  Clock,
  Layers,
  BookOpen,
  RefreshCw,
  Filter,
  AlertCircle,
} from 'lucide-react';
import { CRTMultiTFAnalysis } from '../types';
import {
  fetchScannerCandles,
  analyzeVideoCRTSetup,
  VideoCRTAnalysisResult,
  PDArrayType,
} from '../services/scanner5Service';

interface CRTPdfModelViewProps {
  analysis: CRTMultiTFAnalysis;
  selectedSymbol: string;
}

type VideoModelKey = 'RB' | 'FVG' | 'KEY_LEVELS' | 'OB' | 'IFVG';
type ScanTimeframe = '15m' | '1h' | '4h' | '1d';

const SYMBOL_TO_YAHOO: Record<string, string> = {
  NIFTY: '^NSEI',
  BANKNIFTY: '^NSEBANK',
  FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
  MIDCPNIFTY: '^NSEMDCP50',
  SENSEX: '^BSESN',
};

const LIVE_SCAN_UNIVERSE: Array<{ symbol: string; name: string }> = [
  { symbol: '^NSEI', name: 'NIFTY 50 Index' },
  { symbol: '^NSEBANK', name: 'BANK NIFTY Index' },
  { symbol: '^BSESN', name: 'BSE SENSEX' },
  { symbol: 'RELIANCE.NS', name: 'Reliance Industries' },
  { symbol: 'SBIN.NS', name: 'State Bank of India' },
  { symbol: 'HDFCBANK.NS', name: 'HDFC Bank' },
  { symbol: 'ICICIBANK.NS', name: 'ICICI Bank' },
  { symbol: 'GC=F', name: 'Gold COMEX Futures' },
];

interface ModelBlueprint {
  key: VideoModelKey;
  indexLabel: string;
  title: string;
  shortTitle: string;
  defaultBias: 'BEARISH' | 'BULLISH';
  arrayName: string;
  definition: string;
  bearishRule: string;
  bullishRule: string;
}

const VIDEO_MODELS: ModelBlueprint[] = [
  {
    key: 'RB',
    indexLabel: '01',
    title: 'CRT + Rejection Block',
    shortTitle: 'Rejection Block',
    defaultBias: 'BEARISH',
    arrayName: 'Rejection Block (RB)',
    definition:
      'A Rejection Block highlights a price area where a significant wick rejection occurs. When price sweeps the CRT High into this zone, traders look for bearish confirmation and a potential reversal.',
    bearishRule: 'Sweep CRT High into Bearish Rejection Block (upper wick body-to-high) + close back inside CRT range → Distribute to CRT Low.',
    bullishRule: 'Sweep CRT Low into Bullish Rejection Block (lower wick low-to-body) + close back inside CRT range → Distribute to CRT High.',
  },
  {
    key: 'FVG',
    indexLabel: '02',
    title: 'CRT + Fair Value Gap',
    shortTitle: 'Fair Value Gap',
    defaultBias: 'BULLISH',
    arrayName: 'Fair Value Gap (FVG)',
    definition:
      'A Fair Value Gap represents an imbalance created during strong price movement. When price sweeps the CRT Low into a Bullish FVG, traders look for a potential reaction and bullish reversal.',
    bearishRule: 'Sweep CRT High into unmitigated Bearish 3-candle FVG + close inside CRT range → Distribute toward CRT Low.',
    bullishRule: 'Sweep CRT Low into unmitigated Bullish 3-candle FVG + close inside CRT range → Distribute toward CRT High.',
  },
  {
    key: 'KEY_LEVELS',
    indexLabel: '03',
    title: 'Find Key Levels Before Setup',
    shortTitle: 'Key Levels (5 Arrays)',
    defaultBias: 'BEARISH',
    arrayName: 'Premium & Discount PD Arrays',
    definition:
      'Within the CRT framework, identify important Premium and Discount Arrays where price may react BEFORE the CRT range candle forms. These zones provide critical context when price sweeps the CRT High or Low.',
    bearishRule: 'Map Premium Arrays (Bearish FVG, Order Block, Rejection Block, Breaker Block, IFVG) above CRT High → Sell sweep into Distribution Phase.',
    bullishRule: 'Map Discount Arrays (Bullish FVG, Order Block, Rejection Block, Breaker Block, IFVG) below CRT Low → Buy sweep into Distribution Phase.',
  },
  {
    key: 'OB',
    indexLabel: '04',
    title: 'CRT + Order Block',
    shortTitle: 'Order Block',
    defaultBias: 'BEARISH',
    arrayName: 'Order Block (OB)',
    definition:
      'An Order Block marks a potential buying or selling reaction zone formed by the final opposing candle before impulsive displacement. Sweeping the CRT boundary into an Order Block triggers institutional rejection.',
    bearishRule: 'Sweep CRT High into Bearish Order Block (last up-candle before bearish impulse) + close back inside → Downward move to CRT Low.',
    bullishRule: 'Sweep CRT Low into Bullish Order Block (last down-candle before bullish impulse) + close back inside → Upward move to CRT High.',
  },
  {
    key: 'IFVG',
    indexLabel: '05',
    title: 'CRT + Inversion Fair Value Gap',
    shortTitle: 'Inversion FVG',
    defaultBias: 'BULLISH',
    arrayName: 'Inversion FVG (IFVG)',
    definition:
      'An IFVG forms when an existing Fair Value Gap fails and flips its role. When price sweeps the CRT Low into a Bullish IFVG, traders watch for support and bullish displacement.',
    bearishRule: 'Prior Bullish FVG closed below → flips to Bearish IFVG. Sweep CRT High into Bearish IFVG → Downward displacement.',
    bullishRule: 'Prior Bearish FVG closed above → flips to Bullish IFVG. Sweep CRT Low into Bullish IFVG → Bullish displacement.',
  },
];

const PD_ARRAY_MATRIX = {
  discount: [
    'Bullish FVG',
    'Order Block',
    'Rejection Block',
    'Breaker Block',
    'IFVG',
  ],
  premium: [
    'Bearish FVG',
    'Order Block',
    'Rejection Block',
    'Breaker Block',
    'IFVG',
  ],
};

interface CandleShape {
  x: number;
  o: number;
  h: number;
  l: number;
  c: number;
  label?: string;
}

const ModelSchematicSVG: React.FC<{
  modelKey: VideoModelKey;
  bias: 'BULLISH' | 'BEARISH';
  crtHigh: number;
  crtLow: number;
}> = ({ modelKey, bias, crtHigh, crtLow }) => {
  // Coordinate space: x in 0..560, y in 0..240 (smaller y = higher price)
  const isBear = bias === 'BEARISH';

  const { candles, zoneBox, zoneLabel, crtHighY, crtLowY, sweepX, sweepY, sweepText, distStart, distEnd } =
    useMemo(() => {
      if (isBear) {
        // Prior PD Array sits high (y: 26..56), CRT C1 spans y: 60..176, C2 wicks into zone (y: 36) & closes inside (y: 108), C3 distributes down to 188
        const baseCandles: CandleShape[] =
          modelKey === 'RB'
            ? [
                { x: 75, o: 120, h: 98, l: 126, c: 104 },
                { x: 112, o: 104, h: 24, l: 112, c: 58, label: 'RB' },
                { x: 149, o: 60, h: 66, l: 118, c: 112 },
                { x: 186, o: 112, h: 104, l: 158, c: 150 },
              ]
            : modelKey === 'FVG'
              ? [
                  { x: 75, o: 42, h: 32, l: 56, c: 52 },
                  { x: 112, o: 52, h: 48, l: 116, c: 110, label: 'FVG' },
                  { x: 149, o: 110, h: 78, l: 136, c: 130 },
                  { x: 186, o: 130, h: 114, l: 162, c: 152 },
                ]
              : modelKey === 'IFVG'
                ? [
                    { x: 75, o: 116, h: 74, l: 122, c: 82 },
                    { x: 112, o: 82, h: 28, l: 86, c: 34, label: 'FVG' },
                    { x: 149, o: 34, h: 30, l: 102, c: 96, label: 'Flip' },
                    { x: 186, o: 96, h: 90, l: 156, c: 148 },
                  ]
                : [
                    { x: 75, o: 94, h: 68, l: 100, c: 74 },
                    { x: 112, o: 74, h: 30, l: 78, c: 38, label: 'OB' },
                    { x: 149, o: 38, h: 36, l: 122, c: 116 },
                    { x: 186, o: 116, h: 110, l: 162, c: 154 },
                  ];

        const crtCandles: CandleShape[] = [
          { x: 268, o: 142, h: 62, l: 178, c: 76, label: 'C1' },
          { x: 342, o: 78, h: 36, l: 116, c: 108, label: 'C2 Sweep' },
          { x: 416, o: 108, h: 100, l: 196, c: 184, label: 'C3 Dist.' },
        ];

        const labelMap: Record<VideoModelKey, string> = {
          RB: 'REJECTION BLOCK',
          FVG: 'BEARISH FVG',
          KEY_LEVELS: 'PREMIUM KEY LEVEL',
          OB: 'BEARISH ORDER BLOCK',
          IFVG: 'BEARISH IFVG',
        };

        return {
          candles: [...baseCandles, ...crtCandles],
          zoneBox: { y: 26, h: 32 },
          zoneLabel: labelMap[modelKey],
          crtHighY: 62,
          crtLowY: 178,
          sweepX: 342,
          sweepY: 36,
          sweepText: 'CRT High Taken',
          distStart: { x: 416, y: 110 },
          distEnd: { x: 416, y: 204 },
        };
      } else {
        // Bullish: Prior Discount Array sits low (y: 182..214), CRT C1 spans y: 64..180, C2 wicks down to 202 & closes inside at 134, C3 expands up to 48
        const baseCandles: CandleShape[] =
          modelKey === 'RB'
            ? [
                { x: 75, o: 116, h: 110, l: 138, c: 132 },
                { x: 112, o: 132, h: 124, l: 214, c: 182, label: 'RB' },
                { x: 149, o: 182, h: 122, l: 188, c: 128 },
                { x: 186, o: 128, h: 86, l: 134, c: 92 },
              ]
            : modelKey === 'FVG'
              ? [
                  { x: 75, o: 196, h: 182, l: 204, c: 186 },
                  { x: 112, o: 186, h: 124, l: 192, c: 130, label: 'FVG' },
                  { x: 149, o: 130, h: 102, l: 158, c: 108 },
                  { x: 186, o: 108, h: 78, l: 122, c: 86 },
                ]
              : modelKey === 'IFVG'
                ? [
                    { x: 75, o: 122, h: 114, l: 162, c: 156 },
                    { x: 112, o: 156, h: 150, l: 212, c: 204, label: 'FVG' },
                    { x: 149, o: 204, h: 136, l: 208, c: 142, label: 'Flip' },
                    { x: 186, o: 142, h: 86, l: 148, c: 94 },
                  ]
                : [
                    { x: 75, o: 146, h: 140, l: 174, c: 168 },
                    { x: 112, o: 168, h: 162, l: 212, c: 202, label: 'OB' },
                    { x: 149, o: 202, h: 118, l: 206, c: 124 },
                    { x: 186, o: 124, h: 78, l: 132, c: 88 },
                  ];

        const crtCandles: CandleShape[] = [
          { x: 268, o: 96, h: 64, l: 180, c: 162, label: 'C1' },
          { x: 342, o: 160, h: 124, l: 202, c: 134, label: 'C2 Sweep' },
          { x: 416, o: 132, h: 46, l: 142, c: 54, label: 'C3 Dist.' },
        ];

        const labelMap: Record<VideoModelKey, string> = {
          RB: 'REJECTION BLOCK',
          FVG: 'BULLISH FVG',
          KEY_LEVELS: 'DISCOUNT KEY LEVEL',
          OB: 'BULLISH ORDER BLOCK',
          IFVG: 'BULLISH IFVG',
        };

        return {
          candles: [...baseCandles, ...crtCandles],
          zoneBox: { y: 182, h: 32 },
          zoneLabel: labelMap[modelKey],
          crtHighY: 64,
          crtLowY: 180,
          sweepX: 342,
          sweepY: 202,
          sweepText: 'CRT Low Taken',
          distStart: { x: 416, y: 132 },
          distEnd: { x: 416, y: 40 },
        };
      }
    }, [modelKey, isBear]);

  return (
    <svg
      viewBox="0 0 560 240"
      className="w-full h-auto rounded-xl bg-slate-950 border border-slate-800"
      role="img"
      aria-label={`${modelKey} ${bias} CRT Diagram`}
    >
      <defs>
        <marker
          id="dist-arrow"
          viewBox="0 0 10 10"
          refX="7"
          refY="5"
          markerWidth="6"
          markerHeight="6"
          orient="auto-start-reverse"
        >
          <path d="M 0 1 L 10 5 L 0 9 z" fill={isBear ? '#f43f5e' : '#10b981'} />
        </marker>
      </defs>

      {/* Subtle grid lines */}
      {[50, 100, 150, 200].map((gy) => (
        <line key={gy} x1={20} y1={gy} x2={540} y2={gy} stroke="#1e293b" strokeWidth="1" strokeDasharray="3 5" />
      ))}

      {/* Pre-Setup Key Level Zone Box */}
      <rect
        x={96}
        y={zoneBox.y}
        width={370}
        height={zoneBox.h}
        rx={4}
        fill={isBear ? 'rgba(244, 63, 94, 0.14)' : 'rgba(16, 185, 129, 0.14)'}
        stroke={isBear ? '#fb7185' : '#34d399'}
        strokeWidth="1"
        strokeDasharray="4 3"
      />
      <text
        x={458}
        y={zoneBox.y + 14}
        textAnchor="end"
        className="fill-slate-200 text-[9px] font-mono font-bold"
      >
        {zoneLabel}
      </text>

      {/* CRT High Line */}
      <line x1={240} y1={crtHighY} x2={515} y2={crtHighY} stroke="#f59e0b" strokeWidth="1.5" strokeDasharray="5 4" />
      <text x={520} y={crtHighY + 3} className="fill-amber-400 text-[9px] font-mono font-bold">
        CRT H ({crtHigh.toFixed(0)})
      </text>

      {/* CRT Low Line */}
      <line x1={240} y1={crtLowY} x2={515} y2={crtLowY} stroke="#38bdf8" strokeWidth="1.5" strokeDasharray="5 4" />
      <text x={520} y={crtLowY + 3} className="fill-sky-400 text-[9px] font-mono font-bold">
        CRT L ({crtLow.toFixed(0)})
      </text>

      {/* Candlesticks */}
      {candles.map((c, idx) => {
        const bull = c.c < c.o;
        const bodyTop = Math.min(c.o, c.c);
        const bodyH = Math.max(4, Math.abs(c.c - c.o));
        const fill = bull ? '#10b981' : '#f43f5e';
        const isCRT = idx >= 4;
        return (
          <g key={idx}>
            <line
              x1={c.x}
              y1={c.h}
              x2={c.x}
              y2={c.l}
              stroke={fill}
              strokeWidth={isCRT ? 2.2 : 1.5}
              opacity={isCRT ? 1 : 0.72}
            />
            <rect
              x={c.x - (isCRT ? 10 : 7)}
              y={bodyTop}
              width={isCRT ? 20 : 14}
              height={bodyH}
              rx={2}
              fill={fill}
              opacity={isCRT ? 0.95 : 0.7}
            />
            {c.label && (
              <text
                x={c.x}
                y={228}
                textAnchor="middle"
                className="fill-slate-400 text-[9px] font-mono font-semibold"
              >
                {c.label}
              </text>
            )}
          </g>
        );
      })}

      {/* Sweep Taken Marker */}
      <circle cx={sweepX} cy={sweepY} r={5} fill="none" stroke="#facc15" strokeWidth="1.75" />
      <text
        x={sweepX}
        y={isBear ? sweepY - 10 : sweepY + 15}
        textAnchor="middle"
        className="fill-yellow-300 text-[9px] font-mono font-bold"
      >
        {sweepText}
      </text>

      {/* Distribution Phase Vector */}
      <line
        x1={distStart.x + 28}
        y1={distStart.y}
        x2={distEnd.x + 28}
        y2={distEnd.y}
        stroke={isBear ? '#f43f5e' : '#10b981'}
        strokeWidth="2.5"
        markerEnd="url(#dist-arrow)"
      />
      <text
        x={distStart.x + 36}
        y={(distStart.y + distEnd.y) / 2}
        className={`${isBear ? 'fill-rose-400' : 'fill-emerald-400'} text-[9px] font-mono font-bold`}
      >
        DISTRIBUTION
      </text>
      <text
        x={distStart.x + 36}
        y={(distStart.y + distEnd.y) / 2 + 12}
        className="fill-slate-400 text-[8px] font-mono"
      >
        PHASE
      </text>
    </svg>
  );
};

const LiveCandleChartSVG: React.FC<{ result: VideoCRTAnalysisResult }> = ({ result }) => {
  const { candles, crtHigh, crtLow, keyLevelZone, c1Idx, c2Idx, c3Idx, direction } = result;
  if (!candles || candles.length === 0) return null;

  const minP = Math.min(
    ...candles.map((c) => c.low),
    crtLow,
    keyLevelZone ? keyLevelZone.low : Infinity
  );
  const maxP = Math.max(
    ...candles.map((c) => c.high),
    crtHigh,
    keyLevelZone ? keyLevelZone.high : -Infinity
  );
  const span = Math.max(1e-6, maxP - minP);
  const padMin = minP - span * 0.08;
  const padMax = maxP + span * 0.08;
  const totalSpan = padMax - padMin;

  const W = 640;
  const H = 220;
  const chartLeft = 16;
  const chartRight = 540;
  const yOf = (p: number) => 16 + ((padMax - p) / totalSpan) * (H - 36);
  const stepX = (chartRight - chartLeft) / Math.max(1, candles.length);

  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      className="w-full h-auto rounded-xl bg-slate-950 border border-slate-800"
      role="img"
      aria-label={`Live CRT OHLC chart for ${result.symbol}`}
    >
      {/* Pre-Setup Key Level Box */}
      {keyLevelZone && (
        <g>
          <rect
            x={chartLeft}
            y={Math.min(yOf(keyLevelZone.high), yOf(keyLevelZone.low))}
            width={chartRight - chartLeft}
            height={Math.max(4, Math.abs(yOf(keyLevelZone.low) - yOf(keyLevelZone.high)))}
            fill={
              keyLevelZone.polarity === 'PREMIUM'
                ? 'rgba(244, 63, 94, 0.16)'
                : 'rgba(16, 185, 129, 0.16)'
            }
            stroke={keyLevelZone.polarity === 'PREMIUM' ? '#fb7185' : '#34d399'}
            strokeWidth="1"
            strokeDasharray="3 3"
          />
          <text
            x={chartRight + 6}
            y={yOf((keyLevelZone.high + keyLevelZone.low) / 2) + 3}
            className="fill-slate-200 text-[9px] font-mono font-bold"
          >
            {keyLevelZone.type} ZONE
          </text>
        </g>
      )}

      {/* CRT High & CRT Low */}
      <line x1={chartLeft} y1={yOf(crtHigh)} x2={chartRight} y2={yOf(crtHigh)} stroke="#f59e0b" strokeWidth="1.2" strokeDasharray="4 4" />
      <text x={chartRight + 6} y={yOf(crtHigh) + 3} className="fill-amber-400 text-[9px] font-mono font-bold">
        CRT H {crtHigh}
      </text>

      <line x1={chartLeft} y1={yOf(crtLow)} x2={chartRight} y2={yOf(crtLow)} stroke="#38bdf8" strokeWidth="1.2" strokeDasharray="4 4" />
      <text x={chartRight + 6} y={yOf(crtLow) + 3} className="fill-sky-400 text-[9px] font-mono font-bold">
        CRT L {crtLow}
      </text>

      {/* Real OHLC Candles */}
      {candles.map((c, idx) => {
        const cx = chartLeft + idx * stepX + stepX / 2;
        const bull = c.close >= c.open;
        const yH = yOf(c.high);
        const yL = yOf(c.low);
        const yO = yOf(c.open);
        const yC = yOf(c.close);
        const bTop = Math.min(yO, yC);
        const bH = Math.max(2, Math.abs(yO - yC));
        const fill = bull ? '#10b981' : '#f43f5e';
        const tag =
          idx === c1Idx ? 'C1' : idx === c2Idx ? 'C2' : idx === c3Idx ? 'C3' : null;

        return (
          <g key={c.timestamp}>
            {tag && (
              <rect
                x={cx - stepX * 0.42}
                y={10}
                width={stepX * 0.84}
                height={H - 28}
                rx={3}
                fill="rgba(99, 102, 241, 0.1)"
              />
            )}
            <line x1={cx} y1={yH} x2={cx} y2={yL} stroke={fill} strokeWidth="1.5" />
            <rect
              x={cx - Math.max(3, stepX * 0.28)}
              y={bTop}
              width={Math.max(6, stepX * 0.56)}
              height={bH}
              rx={1.5}
              fill={fill}
            />
            {tag && (
              <text
                x={cx}
                y={H - 5}
                textAnchor="middle"
                className="fill-amber-300 text-[9px] font-mono font-bold"
              >
                {tag}
              </text>
            )}
          </g>
        );
      })}

      {/* Sweep Highlight */}
      {c2Idx !== null && candles[c2Idx] && direction !== 'NEUTRAL' && (
        <circle
          cx={chartLeft + c2Idx * stepX + stepX / 2}
          cy={yOf(direction === 'BULLISH' ? candles[c2Idx].low : candles[c2Idx].high)}
          r={5}
          fill="none"
          stroke="#facc15"
          strokeWidth="1.75"
        />
      )}
    </svg>
  );
};

export const CRTPdfModelView: React.FC<CRTPdfModelViewProps> = ({ analysis, selectedSymbol }) => {
  const [selectedModel, setSelectedModel] = useState<VideoModelKey>('RB');
  const [modelType, setModelType] = useState<'BULLISH' | 'BEARISH'>('BEARISH');
  const [activeStep, setActiveStep] = useState<number>(1);

  // Live Yahoo Finance CRT + Key Levels Scanner State
  const [scanTimeframe, setScanTimeframe] = useState<ScanTimeframe>('1h');
  const [liveResults, setLiveResults] = useState<VideoCRTAnalysisResult[]>([]);
  const [focusedYahooSymbol, setFocusedYahooSymbol] = useState<string>(
    SYMBOL_TO_YAHOO[selectedSymbol] || '^NSEI'
  );
  const [scanLoading, setScanLoading] = useState<boolean>(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<string>('');

  useEffect(() => {
    const mapped = SYMBOL_TO_YAHOO[selectedSymbol];
    if (mapped) setFocusedYahooSymbol(mapped);
  }, [selectedSymbol]);

  const activeBlueprint = useMemo(
    () => VIDEO_MODELS.find((m) => m.key === selectedModel) || VIDEO_MODELS[0],
    [selectedModel]
  );

  const handleSelectModel = (m: ModelBlueprint) => {
    setSelectedModel(m.key);
    setModelType(m.defaultBias);
  };

  const runLiveVideoCrtScan = useCallback(async () => {
    setScanLoading(true);
    setScanError(null);
    try {
      const syms = LIVE_SCAN_UNIVERSE.map((u) => u.symbol);
      const interval: '15m' | '1h' | '1d' =
        scanTimeframe === '15m'
          ? '15m'
          : scanTimeframe === '1d'
            ? '1d'
            : '1h';
      const range: '5d' | '1mo' | '6mo' =
        scanTimeframe === '15m'
          ? '5d'
          : scanTimeframe === '1d'
            ? '6mo'
            : '1mo';

      const { candlesBySymbol } = await fetchScannerCandles(syms, interval, range);
      const computed = LIVE_SCAN_UNIVERSE.map((item) =>
        analyzeVideoCRTSetup(item.symbol, item.name, scanTimeframe, candlesBySymbol[item.symbol] ?? [])
      ).sort((a, b) => {
        const rank = (r: VideoCRTAnalysisResult) =>
          r.phase === 'DISTRIBUTION_PHASE' && r.keyLevelZone
            ? 0
            : r.phase === 'SWEEP_CONFIRMED' && r.keyLevelZone
              ? 1
              : r.direction !== 'NEUTRAL'
                ? 2
                : 3;
        return rank(a) - rank(b);
      });
      setLiveResults(computed);
      setLastUpdated(new Date().toLocaleTimeString('en-IN', { hour12: true }));
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'Failed to fetch live OHLCV candles.');
    } finally {
      setScanLoading(false);
    }
  }, [scanTimeframe]);

  useEffect(() => {
    runLiveVideoCrtScan();
  }, [runLiveVideoCrtScan]);

  const focusedResult = useMemo(() => {
    return (
      liveResults.find((r) => r.symbol === focusedYahooSymbol) ||
      liveResults[0] ||
      null
    );
  }, [liveResults, focusedYahooSymbol]);

  const currentPrice = analysis.currentPrice;
  const currentMarking = analysis.markings['DAILY'] || analysis.markings['4H'];
  const crtHigh = currentMarking.high;
  const crtLow = currentMarking.low;
  const rangeSpan = crtHigh - crtLow;

  const stepsList = [
    {
      num: 1,
      title: 'Find Key Levels Before Setup',
      subtitle: 'Pre-Setup PD Arrays',
      desc: 'Before the CRT candle forms, map Premium Arrays (Bearish FVG, OB, RB, Breaker, IFVG) and Discount Arrays (Bullish FVG, OB, RB, Breaker, IFVG).',
    },
    {
      num: 2,
      title: 'Mark CRT High & CRT Low',
      subtitle: 'C1 Range Boundaries',
      desc: 'Define the anchor candle CRT High and CRT Low around those pre-identified Premium or Discount key levels.',
    },
    {
      num: 3,
      title: 'Wait for CRT Sweep Into Array',
      subtitle: 'C2 Liquidity Sweep',
      desc: 'Wait for Candle 2 to sweep CRT High into a Premium Key Level (for Bearish) or CRT Low into a Discount Key Level (for Bullish).',
    },
    {
      num: 4,
      title: 'Confirm Close-Back Inside Range',
      subtitle: 'Trap Filter',
      desc: 'Candle 2 must close back inside the CRT High–Low range. Body close outside means breakout continuation — stand aside.',
    },
    {
      num: 5,
      title: 'Confirm 5M / 15M CISD or MSS',
      subtitle: 'Lower Timeframe Trigger',
      desc: 'Drop to M5 or M15 during active Killzone hours to confirm reversal structure shift after the Key Level sweep.',
    },
    {
      num: 6,
      title: 'Execute & Place Wick Stop Loss',
      subtitle: 'Protected Risk',
      desc: 'Enter on retest or reclaim inside the CRT boundary, placing Stop Loss just beyond the Candle 2 sweep wick extreme.',
    },
    {
      num: 7,
      title: 'Hold Through Distribution Phase',
      subtitle: 'C3 Momentum Expansion',
      desc: 'During the Distribution Phase, trail Stop Loss cleanly below/above structure toward the opposite CRT boundary.',
    },
    {
      num: 8,
      title: 'Target Opposite CRT Extreme',
      subtitle: 'Full Range Delivery',
      desc: 'Take profit directly at opposite CRT Low (Bearish setup) or CRT High (Bullish setup) for full range completion.',
    },
  ];

  return (
    <div className="space-y-6">
      {/* SECTION 1: CRT 5-MODEL FRAMEWORK (FROM VIDEO) */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="flex items-center gap-2 text-[11px] font-mono font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              <BookOpen size={14} />
              <span>Candle Range Theory · Key Levels &amp; 5 PD Array Models</span>
            </div>
            <h2 className="text-xl md:text-2xl font-bold text-slate-900 dark:text-white tracking-tight mt-1">
              CRT + Key Levels Execution Framework
            </h2>
            <p className="text-xs md:text-sm text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
              Identify Premium &amp; Discount Key Levels before the setup forms, confirm CRT High/Low sweep directly into the array, and capture the Distribution Phase.
            </p>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800 self-start lg:self-center">
            <button
              onClick={() => setModelType('BULLISH')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold uppercase flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                modelType === 'BULLISH'
                  ? 'bg-emerald-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <TrendingUp size={13} /> Discount Sweep (Long)
            </button>
            <button
              onClick={() => setModelType('BEARISH')}
              className={`px-3.5 py-1.5 rounded-lg text-xs font-bold uppercase flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                modelType === 'BEARISH'
                  ? 'bg-rose-600 text-white'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <TrendingDown size={13} /> Premium Sweep (Short)
            </button>
          </div>
        </div>

        {/* 5 Video Models Segmented Selector */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
          {VIDEO_MODELS.map((m) => {
            const active = selectedModel === m.key;
            return (
              <button
                key={m.key}
                onClick={() => handleSelectModel(m)}
                className={`p-3 rounded-xl border text-left transition-colors ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-500'
                    : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300 hover:border-indigo-400/50'
                }`}
              >
                <div className={`text-[10px] font-mono font-bold ${active ? 'text-indigo-200' : 'text-slate-400'}`}>
                  MODEL {m.indexLabel}
                </div>
                <div className="text-xs font-bold mt-0.5 truncate">{m.shortTitle}</div>
              </button>
            );
          })}
        </div>

        {/* Active Video Model Schematic + Rules */}
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-7 space-y-3">
            <ModelSchematicSVG
              modelKey={selectedModel}
              bias={modelType}
              crtHigh={crtHigh}
              crtLow={crtLow}
            />
            <div className="grid grid-cols-2 gap-3 text-center font-mono">
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <span className="text-[10px] uppercase text-slate-500 block">CRT High</span>
                <span className="text-sm font-bold text-amber-500 tabular-nums">
                  ₹{crtHigh.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                </span>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                <span className="text-[10px] uppercase text-slate-500 block">CRT Low</span>
                <span className="text-sm font-bold text-sky-500 dark:text-sky-400 tabular-nums">
                  ₹{crtLow.toLocaleString('en-IN', { maximumFractionDigits: 2 })}
                </span>
              </div>
            </div>
          </div>

          <div className="xl:col-span-5 space-y-4">
            <div className="p-4 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-mono font-bold uppercase text-indigo-600 dark:text-indigo-400">
                  {activeBlueprint.indexLabel} · {activeBlueprint.arrayName}
                </span>
                <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                  {selectedSymbol} Range: {rangeSpan.toFixed(1)} pts
                </span>
              </div>
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                {activeBlueprint.title}
              </h3>
              <p className="text-xs text-slate-600 dark:text-slate-300 leading-relaxed">
                {activeBlueprint.definition}
              </p>

              <div className="pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                <div>
                  <span className="font-bold text-rose-600 dark:text-rose-400 uppercase font-mono text-[10px] block">
                    Bearish (Premium Array Sweep)
                  </span>
                  <p className="text-slate-700 dark:text-slate-300 mt-0.5">{activeBlueprint.bearishRule}</p>
                </div>
                <div>
                  <span className="font-bold text-emerald-600 dark:text-emerald-400 uppercase font-mono text-[10px] block">
                    Bullish (Discount Array Sweep)
                  </span>
                  <p className="text-slate-700 dark:text-slate-300 mt-0.5">{activeBlueprint.bullishRule}</p>
                </div>
              </div>
            </div>

            {/* Key Levels: Discount vs Premium 5-Array Reference Table */}
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
              <div className="px-4 py-2.5 bg-slate-100 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono font-bold uppercase text-slate-700 dark:text-slate-300">
                Pre-Setup Key Levels (5 PD Arrays)
              </div>
              <div className="grid grid-cols-2 divide-x divide-slate-200 dark:divide-slate-800 text-xs">
                <div className="p-3.5 space-y-1.5">
                  <div className="font-mono text-[10px] font-bold uppercase text-emerald-600 dark:text-emerald-400">
                    Discount Arrays (Long)
                  </div>
                  <ol className="space-y-1 text-slate-700 dark:text-slate-300">
                    {PD_ARRAY_MATRIX.discount.map((item, idx) => (
                      <li key={item} className="font-mono text-[11px] tabular-nums">
                        {idx + 1}. {item}
                      </li>
                    ))}
                  </ol>
                </div>
                <div className="p-3.5 space-y-1.5">
                  <div className="font-mono text-[10px] font-bold uppercase text-rose-600 dark:text-rose-400">
                    Premium Arrays (Short)
                  </div>
                  <ol className="space-y-1 text-slate-700 dark:text-slate-300">
                    {PD_ARRAY_MATRIX.premium.map((item, idx) => (
                      <li key={item} className="font-mono text-[11px] tabular-nums">
                        {idx + 1}. {item}
                      </li>
                    ))}
                  </ol>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* SECTION 2: LIVE YAHOO OHLCV CRT + KEY LEVEL RADAR */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-[11px] font-mono font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              Live Yahoo Finance OHLCV · Pre-Setup Key Level Detector
            </div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white mt-0.5">
              Live CRT Sweep &amp; PD Array Confluence Scanner
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center bg-slate-100 dark:bg-slate-950 p-1 rounded-xl border border-slate-200 dark:border-slate-800">
              {(['15m', '1h', '4h', '1d'] as ScanTimeframe[]).map((tf) => (
                <button
                  key={tf}
                  onClick={() => setScanTimeframe(tf)}
                  className={`px-3 py-1 rounded-lg text-xs font-mono font-bold uppercase transition-colors ${
                    scanTimeframe === tf
                      ? 'bg-indigo-600 text-white'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                  }`}
                >
                  {tf}
                </button>
              ))}
            </div>

            <button
              onClick={runLiveVideoCrtScan}
              disabled={scanLoading}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold uppercase flex items-center gap-1.5 transition-colors disabled:opacity-50 whitespace-nowrap"
            >
              <RefreshCw size={13} className={scanLoading ? 'animate-spin' : ''} />
              <span>{scanLoading ? 'Scanning...' : 'Refresh Live Scan'}</span>
            </button>
          </div>
        </div>

        {scanError && (
          <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-500 dark:text-rose-400 text-xs font-mono flex items-center gap-2">
            <AlertCircle size={15} />
            <span>{scanError}</span>
          </div>
        )}

        {/* Focused Symbol Live Chart + Active Premium/Discount Key Levels */}
        {focusedResult && (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
            <div className="xl:col-span-7 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-mono">
                <div>
                  <span className="font-bold text-slate-900 dark:text-white text-sm">
                    {focusedResult.name} ({focusedResult.symbol})
                  </span>
                  <span className="ml-2 text-slate-500 tabular-nums">
                    LTP ₹{focusedResult.ltp.toLocaleString('en-IN')} · {focusedResult.timeframe.toUpperCase()}
                  </span>
                </div>
                <span
                  className={`text-xs font-bold uppercase ${
                    focusedResult.direction === 'BULLISH'
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : focusedResult.direction === 'BEARISH'
                        ? 'text-rose-600 dark:text-rose-400'
                        : 'text-amber-600 dark:text-amber-400'
                  }`}
                >
                  {focusedResult.matchedModel} · {focusedResult.phase.replace(/_/g, ' ')}
                </span>
              </div>

              <LiveCandleChartSVG result={focusedResult} />

              <p className="text-xs text-slate-600 dark:text-slate-300 font-mono">
                {focusedResult.summary}
              </p>
            </div>

            <div className="xl:col-span-5 grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-1 gap-3">
              {/* Pre-Setup Premium Arrays */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3.5 py-2 bg-rose-500/10 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono font-bold uppercase text-rose-600 dark:text-rose-400">
                  Detected Premium Key Levels ({focusedResult.premiumArrays.length})
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-40 overflow-y-auto text-xs font-mono">
                  {focusedResult.premiumArrays.length === 0 ? (
                    <div className="p-3 text-slate-500">No active unmitigated Premium arrays.</div>
                  ) : (
                    focusedResult.premiumArrays.slice(0, 5).map((z) => (
                      <div key={z.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-slate-900 dark:text-white">{z.label}</span>
                          <span className="block text-[10px] text-slate-500">{z.formedAt}</span>
                        </div>
                        <div className="text-right tabular-nums">
                          <span className="font-bold text-rose-600 dark:text-rose-400">
                            {z.low} – {z.high}
                          </span>
                          <span className="block text-[10px] text-slate-500">
                            {z.mitigated ? 'Tapped' : 'Fresh'}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Pre-Setup Discount Arrays */}
              <div className="rounded-xl border border-slate-200 dark:border-slate-800 overflow-hidden">
                <div className="px-3.5 py-2 bg-emerald-500/10 border-b border-slate-200 dark:border-slate-800 text-[11px] font-mono font-bold uppercase text-emerald-600 dark:text-emerald-400">
                  Detected Discount Key Levels ({focusedResult.discountArrays.length})
                </div>
                <div className="divide-y divide-slate-200 dark:divide-slate-800 max-h-40 overflow-y-auto text-xs font-mono">
                  {focusedResult.discountArrays.length === 0 ? (
                    <div className="p-3 text-slate-500">No active unmitigated Discount arrays.</div>
                  ) : (
                    focusedResult.discountArrays.slice(0, 5).map((z) => (
                      <div key={z.id} className="px-3.5 py-2 flex items-center justify-between gap-2">
                        <div>
                          <span className="font-bold text-slate-900 dark:text-white">{z.label}</span>
                          <span className="block text-[10px] text-slate-500">{z.formedAt}</span>
                        </div>
                        <div className="text-right tabular-nums">
                          <span className="font-bold text-emerald-600 dark:text-emerald-400">
                            {z.low} – {z.high}
                          </span>
                          <span className="block text-[10px] text-slate-500">
                            {z.mitigated ? 'Tapped' : 'Fresh'}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Multi-Symbol Live Scan Table */}
        <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
          <table className="w-full text-left border-collapse font-mono text-xs">
            <thead className="bg-slate-50 dark:bg-slate-950 text-[10px] text-slate-500 uppercase border-b border-slate-200 dark:border-slate-800">
              <tr>
                <th className="py-2.5 px-3">Symbol</th>
                <th className="py-2.5 px-3 text-right">LTP</th>
                <th className="py-2.5 px-3">Video Model</th>
                <th className="py-2.5 px-3">Phase</th>
                <th className="py-2.5 px-3">Key Level Tapped / Nearest</th>
                <th className="py-2.5 px-3 text-right">Entry</th>
                <th className="py-2.5 px-3 text-right">SL (Wick)</th>
                <th className="py-2.5 px-3 text-right">CRT Target</th>
                <th className="py-2.5 px-3 text-right">R:R</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {liveResults.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-6 text-center text-slate-500">
                    {scanLoading ? 'Loading real OHLCV candles from Yahoo Finance...' : 'No scan data available.'}
                  </td>
                </tr>
              ) : (
                liveResults.map((row) => {
                  const isFocused = row.symbol === focusedResult?.symbol;
                  return (
                    <tr
                      key={row.symbol}
                      onClick={() => setFocusedYahooSymbol(row.symbol)}
                      className={`cursor-pointer transition-colors ${
                        isFocused
                          ? 'bg-indigo-500/10'
                          : 'hover:bg-slate-50 dark:hover:bg-slate-950/60'
                      }`}
                    >
                      <td className="py-2.5 px-3">
                        <div className="font-bold text-slate-900 dark:text-white">{row.name}</div>
                        <div className="text-[10px] text-slate-500">{row.symbol}</div>
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                        {row.ltp > 0 ? row.ltp.toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="py-2.5 px-3">
                        <span
                          className={`font-bold ${
                            row.direction === 'BULLISH'
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : row.direction === 'BEARISH'
                                ? 'text-rose-600 dark:text-rose-400'
                                : 'text-slate-500'
                          }`}
                        >
                          {row.matchedModel}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300">
                        {row.phase.replace(/_/g, ' ')}
                      </td>
                      <td className="py-2.5 px-3 text-slate-700 dark:text-slate-300 tabular-nums">
                        {row.keyLevelZone
                          ? `${row.keyLevelZone.label} (${row.keyLevelZone.low}–${row.keyLevelZone.high})`
                          : `CRT H ${row.crtHigh} / L ${row.crtLow}`}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">
                        {row.entry !== null ? row.entry.toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right text-rose-600 dark:text-rose-400 tabular-nums">
                        {row.sl !== null ? row.sl.toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
                        {row.tp2Opposite !== null ? row.tp2Opposite.toLocaleString('en-IN') : '—'}
                      </td>
                      <td className="py-2.5 px-3 text-right font-bold text-slate-900 dark:text-white tabular-nums">
                        {row.rrRatio ?? '—'}
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {lastUpdated && (
          <div className="text-[11px] font-mono text-slate-500 flex flex-wrap items-center justify-between gap-2">
            <span>
              Click any symbol row to inspect its live Pre-Setup Premium/Discount Key Levels &amp; CRT Sweep chart.
            </span>
            <span className="tabular-nums">
              {selectedSymbol} Spot: ₹{currentPrice.toLocaleString('en-IN')} · Scanned {lastUpdated}
            </span>
          </div>
        )}
      </div>

      {/* SECTION 3: 8-STEP EXECUTION SEQUENCE */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-200 dark:border-slate-800">
          <div>
            <h3 className="text-lg font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Layers size={18} className="text-indigo-500" />
              Key-Level CRT Execution Sequence
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Checklist from Pre-Setup PD Array identification to Distribution Phase completion.
            </p>
          </div>
          <span className="text-xs font-mono font-bold text-slate-500 tabular-nums">
            Step {activeStep} of {stepsList.length}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2">
          {stepsList.map((st) => (
            <button
              key={st.num}
              onClick={() => setActiveStep(st.num)}
              className={`p-2.5 rounded-xl border text-left transition-colors ${
                activeStep === st.num
                  ? 'bg-indigo-600 text-white border-indigo-500'
                  : 'bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
              }`}
            >
              <div className="text-[10px] font-mono font-bold uppercase tabular-nums">Step {st.num}</div>
              <div className="text-[11px] font-semibold truncate mt-0.5">{st.title}</div>
            </button>
          ))}
        </div>

        <div className="p-5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div className="space-y-1.5 max-w-2xl">
            <div className="flex items-center gap-2.5">
              <span className="w-6 h-6 rounded-full bg-indigo-600 text-white font-mono font-bold text-xs flex items-center justify-center tabular-nums">
                {activeStep}
              </span>
              <h4 className="text-base font-bold text-slate-900 dark:text-white">
                {stepsList[activeStep - 1].title}
              </h4>
              <span className="text-[11px] font-mono font-semibold text-indigo-600 dark:text-indigo-400">
                {stepsList[activeStep - 1].subtitle}
              </span>
            </div>
            <p className="text-xs md:text-sm text-slate-600 dark:text-slate-300 leading-relaxed pl-8">
              {stepsList[activeStep - 1].desc}
            </p>
          </div>

          <div className="flex items-center gap-2 shrink-0 pl-8 md:pl-0">
            {activeStep > 1 && (
              <button
                onClick={() => setActiveStep((prev) => prev - 1)}
                className="px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 text-xs font-bold text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-800 transition-colors"
              >
                Previous
              </button>
            )}
            {activeStep < stepsList.length ? (
              <button
                onClick={() => setActiveStep((prev) => prev + 1)}
                className="px-4 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-bold uppercase flex items-center gap-1.5 transition-colors"
              >
                Next Step <ArrowRight size={13} />
              </button>
            ) : (
              <span className="px-3.5 py-2 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 text-xs font-bold uppercase flex items-center gap-1 border border-emerald-500/30">
                <CheckCircle2 size={13} /> Setup Complete
              </span>
            )}
          </div>
        </div>
      </div>

      {/* SECTION 4: KILLZONE TIMING & CONFLUENCE GUARD */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
          <div className="flex items-center justify-between pb-3 border-b border-slate-200 dark:border-slate-800">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <Clock size={16} className="text-indigo-500" />
              Killzones &amp; Session Windows
            </h3>
            <span className="text-[11px] font-mono font-bold text-emerald-600 dark:text-emerald-400 uppercase">
              IST / NY Alignment
            </span>
          </div>

          <div className="divide-y divide-slate-200 dark:divide-slate-800 text-xs">
            {[
              { ny: '02:00–05:00 EST', ist: '12:30–15:30 IST', name: 'London Killzone', edge: 'HIGH', desc: 'Asian high/low sweeps into HTF PD Arrays.' },
              { ny: '08:30–11:00 EST', ist: '19:00–21:30 IST', name: 'NY Open Killzone', edge: 'PRIME', desc: 'London high/low sweeps into OB / FVG / RB.' },
              { ny: '09:15–10:30 IST', ist: '09:15–10:30 IST', name: 'India Morning Open', edge: 'HIGH', desc: 'Initial Balance sweeps on Nifty / BankNifty.' },
              { ny: '14:00–15:15 IST', ist: '14:00–15:15 IST', name: 'India Afternoon Power Hour', edge: 'HIGH', desc: 'Distribution into opposite CRT extreme.' },
            ].map((kz) => (
              <div key={kz.name} className="py-3 flex items-center justify-between gap-3">
                <div>
                  <div className="flex items-center gap-2">
                    <strong className="text-slate-900 dark:text-white">{kz.name}</strong>
                    <span className="text-[10px] font-mono font-bold text-emerald-600 dark:text-emerald-400">
                      {kz.edge}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">{kz.desc}</p>
                </div>
                <div className="text-right shrink-0 font-mono text-[11px] tabular-nums">
                  <span className="text-slate-900 dark:text-slate-200 block">{kz.ist}</span>
                  <span className="text-slate-500">{kz.ny}</span>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <Filter size={16} className="text-indigo-500" />
              Probability Filter Matrix
            </h3>
            <div className="grid grid-cols-3 gap-3 text-center font-mono">
              <div className="p-3 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                <span className="text-lg font-bold text-amber-500 tabular-nums">~45%</span>
                <p className="text-[10px] font-bold uppercase text-slate-500 mt-0.5">Mid-Range Sweep</p>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                <span className="text-lg font-bold text-indigo-500 tabular-nums">~65%</span>
                <p className="text-[10px] font-bold uppercase text-slate-500 mt-0.5">+ Pre-Setup Array</p>
              </div>
              <div className="p-3 bg-slate-50 dark:bg-slate-950 rounded-xl border border-slate-200 dark:border-slate-800">
                <span className="text-lg font-bold text-emerald-500 tabular-nums">~78%</span>
                <p className="text-[10px] font-bold uppercase text-slate-500 mt-0.5">+ Killzone &amp; Close-In</p>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
            <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2 pb-2 border-b border-slate-200 dark:border-slate-800">
              <ShieldCheck size={16} className="text-rose-500" />
              Critical Invalidations to Avoid
            </h3>
            <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
              <li>
                <strong>1. Trading without a Pre-Setup Key Level:</strong> Always confirm a Discount or Premium array (RB, FVG, OB, Breaker, IFVG) before the CRT sweep happens.
              </li>
              <li>
                <strong>2. Body close outside CRT range:</strong> If Candle 2 closes beyond CRT High/Low instead of wicking back inside, skip the reversal.
              </li>
              <li>
                <strong>3. Exits before opposite CRT extreme:</strong> Target the opposite CRT High or CRT Low directly during the Distribution Phase.
              </li>
            </ul>
          </div>
        </div>
      </div>
    </div>
  );
};
