import React, { useState, useEffect, useMemo, useRef } from 'react';
import { 
  LayoutDashboard, BookOpen, BarChart, List, Layers, LogIn, TrendingUp, Menu, X, 
  Activity, Terminal, Shield, Zap, Moon, Sun, FlaskConical, AlertCircle, 
  Maximize2, RefreshCw, Bot, ExternalLink, Copy, Check, AlertOctagon,
  ChevronRight, Radio, ShieldAlert, Cpu, Sparkles, Crosshair, Table2, Globe, Columns3
} from 'lucide-react';
import { Dashboard } from './components/Dashboard';
import { StrategyRules } from './components/StrategyRules';
import { Backtest } from './components/Backtest';
import { IndicesTracker } from './components/IndicesTracker';
import { SmartMoneyTracker } from './components/SmartMoneyTracker';
import { BrokerConnect } from './components/BrokerConnect';
import { StrategyLab } from './components/StrategyLab';
import { CRTStrategy } from './components/CRTStrategy';
import { SMCLogo } from './components/SMCLogo';
import { AlgosEngine } from './components/AlgosEngine';
import { IndiaCrtDashboardPanel } from './components/IndiaCrtDashboardPanel';
import { OptionChain } from './components/OptionChain';
import { Scanner5Mode } from './components/Scanner5Mode';
import { GlobalMarketIntelligence } from './components/GlobalMarketIntelligence';
import { UnifiedCommandCenter } from './components/UnifiedCommandCenter';
import { MarketAiAgent } from './components/MarketAiAgent';
import { upstoxService } from './services/upstoxService';
import { yahooFinanceService, YahooQuote } from './services/yahooFinanceService';
import { ClaudeService } from './services/claudeService';
import { marketHoursService, MarketHoursStatus } from './services/marketHoursService';
import { brokerRegistry } from './services/brokerRegistry';
import { getBrokerService } from './services/brokerFactory';

type WorkspaceMode = 'UNIFIED' | 'SMC_TERMINAL' | 'SCANNER_5' | 'AI_AGENT';
type View = 'dashboard' | 'global-intel' | 'algos' | 'india-crt' | 'crt' | 'indices' | 'option-chain' | 'smart-money' | 'analyst' | 'lab' | 'backtest' | 'rules' | 'login';

export const App: React.FC = () => {
  const [workspaceMode, setWorkspaceMode] = useState<WorkspaceMode>(() => {
    const saved = localStorage.getItem('app_workspace_mode_v2');
    if (saved === 'SMC_TERMINAL' || saved === 'SCANNER_5' || saved === 'UNIFIED' || saved === 'AI_AGENT') return saved;
    return 'UNIFIED';
  });
  const [currentView, setCurrentView] = useState<View>('dashboard');
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [quotes, setQuotes] = useState<Record<string, YahooQuote>>(() => yahooFinanceService.getAllQuotes());
  const [isSyncingYahoo, setIsSyncingYahoo] = useState(false);
  const [executionMode, setExecutionModeState] = useState<'PAPER' | 'LIVE'>(() => {
    const saved = localStorage.getItem('smc_algos_exec_mode_v1');
    const brokerConfigured = brokerRegistry.isConfigured(brokerRegistry.getActiveBrokerId());
    if (saved === 'LIVE' && brokerConfigured && marketHoursService.getStatus().canExecuteLiveOrders) {
      return 'LIVE';
    }
    return 'PAPER';
  });
  const [copiedPayload, setCopiedPayload] = useState(false);
  const [emergencyAlert, setEmergencyAlert] = useState<string | null>(null);

  const [darkMode, setDarkMode] = useState(() => {
    const saved = localStorage.getItem('smc_theme');
    return saved ? saved === 'dark' : true;
  });
  const [marketHours, setMarketHours] = useState<MarketHoursStatus>(() => marketHoursService.getStatus());
  const [activeBrokerId, setActiveBrokerId] = useState(() => brokerRegistry.getActiveBrokerId());

  const handleSetExecutionMode = (mode: 'PAPER' | 'LIVE') => {
    setExecutionModeState(mode);
    try {
      localStorage.setItem('smc_algos_exec_mode_v1', mode);
    } catch {}
    window.dispatchEvent(new CustomEvent('smc-exec-mode-change', { detail: mode }));
  };

  useEffect(() => {
    localStorage.setItem('app_workspace_mode_v2', workspaceMode);
  }, [workspaceMode]);

  // Quick Alt+1..4 keyboard switcher across Unified / Terminal / Global / Algos 5.0
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!e.altKey) return;
      if (e.key === '1') {
        e.preventDefault();
        setWorkspaceMode('UNIFIED');
      } else if (e.key === '2') {
        e.preventDefault();
        setWorkspaceMode('SMC_TERMINAL');
        setCurrentView((prev) => (prev === 'global-intel' ? 'dashboard' : prev));
      } else if (e.key === '3') {
        e.preventDefault();
        setWorkspaceMode('SMC_TERMINAL');
        setCurrentView('global-intel');
      } else if (e.key === '4') {
        e.preventDefault();
        setWorkspaceMode('SCANNER_5');
      } else if (e.key === '5') {
        e.preventDefault();
        setWorkspaceMode('AI_AGENT');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const unsubHours = marketHoursService.subscribe((status) => {
      setMarketHours(status);
    });
    const onBrokerChange = () => {
      setActiveBrokerId(brokerRegistry.getActiveBrokerId());
    };
    const onExecModeChange = (e: Event) => {
      const mode = (e as CustomEvent<'PAPER' | 'LIVE'>).detail;
      if (mode === 'PAPER' || mode === 'LIVE') {
        setExecutionModeState(mode);
      }
    };
    window.addEventListener('smc-broker-change', onBrokerChange);
    window.addEventListener('smc-exec-mode-change', onExecModeChange);
    window.addEventListener('storage', onBrokerChange);
    return () => {
      unsubHours();
      window.removeEventListener('smc-broker-change', onBrokerChange);
      window.removeEventListener('smc-exec-mode-change', onExecModeChange);
      window.removeEventListener('storage', onBrokerChange);
    };
  }, []);

  useEffect(() => {
    const { code } = upstoxService.checkForRedirectCode();
    if (code) {
      setCurrentView('login');
    }
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    localStorage.setItem('smc_theme', darkMode ? 'dark' : 'light');
  }, [darkMode]);

  // Activate global broker live stream whenever configured broker loads or switches
  useEffect(() => {
    const svc = getBrokerService(activeBrokerId);
    if (svc.isConfigured()) {
      svc.fetchLastAvailableClosingPricesViaRest().catch(() => {});
      if (svc.getWebSocketState() === 'DISCONNECTED') {
        svc.connectWebSocket();
      }
    }
  }, [activeBrokerId]);

  // Subscribe to Yahoo Finance + Broker Injected Live Quotes
  useEffect(() => {
    const unsubscribe = yahooFinanceService.subscribe((updatedQuotes) => {
      setQuotes({ ...updatedQuotes });
    });
    return () => unsubscribe();
  }, []);

  const handleManualYahooSync = async () => {
    setIsSyncingYahoo(true);
    const svc = getBrokerService(activeBrokerId);
    if (svc.isConfigured()) {
      await svc.fetchLastAvailableClosingPricesViaRest().catch(() => {});
    }
    await yahooFinanceService.refreshAll();
    setTimeout(() => setIsSyncingYahoo(false), 600);
  };

  const handleLaunchClaudeAi = () => {
    let realOrders: Array<{ symbol: string; side: string; quantity?: number; pnl?: number; entryPrice?: number; currentPrice?: number; status?: string }> = [];
    let algo5Pos: Array<{ symbol: string; side: string; quantity?: number; realizedPnl?: number; entry?: number; status?: string }> = [];
    try {
      const rawOrders = localStorage.getItem('algo_orders_v2');
      if (rawOrders) realOrders = JSON.parse(rawOrders);
    } catch {}
    try {
      const raw5 = localStorage.getItem('csif_fusion_paper_v1');
      if (raw5) algo5Pos = JSON.parse(raw5);
    } catch {}

    const openOrders = [
      ...realOrders
        .filter((o) => o.status === 'OPEN')
        .map((o) => ({
          symbol: o.symbol,
          side: o.side,
          qty: Number(o.quantity) || 0,
          pnl: Number(o.pnl) || 0,
          entry: Number(o.entryPrice) || 0,
          ltp: Number(o.currentPrice ?? o.entryPrice) || 0,
        })),
      ...algo5Pos
        .filter((p) => p.status === 'OPEN')
        .map((p) => ({
          symbol: p.symbol,
          side: p.side,
          qty: Number(p.quantity) || 0,
          pnl: Number(p.realizedPnl) || 0,
          entry: Number(p.entry) || 0,
          ltp: Number(p.entry) || 0,
        })),
    ];

    const totalPnl =
      realOrders.reduce((s, o) => s + (Number(o.pnl) || 0), 0) +
      algo5Pos.reduce((s, p) => s + (Number(p.realizedPnl) || 0), 0);

    const payload = ClaudeService.generateClaudeAiContextPayload({
      activeStrategies: [
        { name: '1. Ayub Rana CRT Master (CRT + Key Levels)', active: true, pnl: realOrders.filter((o: any) => o.strategyId === 'crt_05_eq').reduce((s, o) => s + (Number(o.pnl) || 0), 0) },
        { name: '2. SMC Order Block & FVG Sniper', active: true, pnl: realOrders.filter((o: any) => o.strategyId === 'smc_orderblock_fvg').reduce((s, o) => s + (Number(o.pnl) || 0), 0) },
        { name: '3. Intraday VWAP + EMA 9/21 Scalper', active: true, pnl: realOrders.filter((o: any) => o.strategyId === 'vwap_micro_scalper').reduce((s, o) => s + (Number(o.pnl) || 0), 0) },
      ],
      openOrders,
      totalPnl,
      executionMode,
      quotes
    });

    ClaudeService.copyContextToClipboard(payload);
    setCopiedPayload(true);
    setTimeout(() => setCopiedPayload(false), 3000);
  };

  const handleEmergencySquareOff = async () => {
    try {
      const rawOrders = localStorage.getItem('algo_orders_v2');
      if (rawOrders) {
        const parsed = JSON.parse(rawOrders);
        if (Array.isArray(parsed)) {
          localStorage.setItem(
            'algo_orders_v2',
            JSON.stringify(parsed.map((o: any) => (o.status === 'OPEN' ? { ...o, status: 'SQUARED_OFF' } : o)))
          );
        }
      }
      const raw5 = localStorage.getItem('csif_fusion_paper_v1');
      if (raw5) {
        const parsed5 = JSON.parse(raw5);
        if (Array.isArray(parsed5)) {
          localStorage.setItem(
            'csif_fusion_paper_v1',
            JSON.stringify(
              parsed5.map((p: any) =>
                p.status === 'OPEN'
                  ? { ...p, status: 'SQUARED_OFF', exitPrice: p.entry, realizedPnl: p.realizedPnl ?? 0 }
                  : p
              )
            )
          );
        }
      }
      localStorage.setItem('smc_algos_running_v1', 'false');
      localStorage.setItem('smc_algos_running_v2', 'false');
    } catch {}

    window.dispatchEvent(new CustomEvent('smc-emergency-killswitch'));
    fetch('/api/algos5/daemon/config', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ squareOffAll: true }),
    }).catch(() => {});

    setEmergencyAlert('EMERGENCY KILLSWITCH: All open algo positions (Algos & Algos 5.0 Daemon) squared off and bot execution paused.');
    setTimeout(() => setEmergencyAlert(null), 5000);
  };

  const CurrentComponent = useMemo(() => {
    switch (currentView) {
      case 'algos': return null;
      case 'dashboard': return (
        <Dashboard 
          darkMode={darkMode} 
          onNavigateToLogin={() => setCurrentView('login')} 
          onNavigateToSmartMoney={() => setCurrentView('smart-money')}
          onNavigateToAlgos={() => setCurrentView('algos')}
        />
      );
      case 'crt': return <CRTStrategy />;
      case 'global-intel': return <GlobalMarketIntelligence darkMode={darkMode} />;
      case 'india-crt': return <IndiaCrtDashboardPanel darkMode={darkMode} />;
      case 'indices': return <IndicesTracker darkMode={darkMode} />;
      case 'option-chain': return (
        <div className="h-[calc(100vh-140px)] min-h-[600px]">
          <OptionChain darkMode={darkMode} />
        </div>
      );
      case 'smart-money': return <SmartMoneyTracker />;
      case 'analyst': return <MarketAiAgent darkMode={darkMode} />;
      case 'lab': return <StrategyLab />;
      case 'backtest': return <Backtest />;
      case 'rules': return <StrategyRules />;
      case 'login': return <BrokerConnect />;
      default: return <Dashboard darkMode={darkMode} onNavigateToLogin={() => setCurrentView('login')} onNavigateToSmartMoney={() => setCurrentView('smart-money')} onNavigateToAlgos={() => setCurrentView('algos')} />;
    }
  }, [currentView, darkMode]);

  const navGroups = [
    {
      title: 'QUANT EXECUTION',
      items: [
        { view: 'dashboard' as View, icon: LayoutDashboard, label: 'MISSION CONTROL', badge: 'ACTIVE' },
        { view: 'global-intel' as View, icon: Globe, label: 'GLOBAL INTEL', badge: 'ACTIVE' },
        { view: 'algos' as View, icon: Zap, label: 'ALGO BOTS', badge: 'ACTIVE' },
        { view: 'crt' as View, icon: Maximize2, label: 'CRT RANGE MAP', badge: 'AYUB RANA' },
      ]
    },
    {
      title: 'MARKET RADAR',
      items: [
        { view: 'india-crt' as View, icon: Crosshair, label: 'INDIA CRT SCANNER', badge: 'ACTIVE' },
        { view: 'option-chain' as View, icon: Table2, label: 'OPTION CHAIN', badge: 'ACTIVE' },
        { view: 'indices' as View, icon: List, label: 'TAPE TICKER' },
        { view: 'smart-money' as View, icon: Layers, label: 'SMC STRUCT' },
      ]
    },
    {
      title: 'NEURAL & QUANT AUDIT',
      items: [
        { view: 'analyst' as View, icon: Bot, label: 'AI MARKET AGENT', badge: 'LIVE NEWS' },
        { view: 'lab' as View, icon: FlaskConical, label: 'STRATEGY LAB' },
        { view: 'backtest' as View, icon: BarChart, label: 'QUANT BACKTEST', badge: 'WIN RATE' },
        { view: 'rules' as View, icon: BookOpen, label: 'MANIFESTO' },
      ]
    },
    {
      title: 'CONNECTIVITY',
      items: [
        { view: 'login' as View, icon: LogIn, label: 'BROKER API KEYS' },
      ]
    }
  ];

  const primaryTickers = ['nifty', 'bank_nifty', 'sensex', 'fin_nifty', 'midcap'];

  const openAlgos5Target = (
    tab?: 'scanner' | 'global' | 'paper',
    triggerScan?: 'india' | 'global',
    setupId?: string
  ) => {
    setWorkspaceMode('SCANNER_5');
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('smc-scanner5-navigate', {
          detail: { tab, triggerScan, setupId },
        })
      );
    }, 30);
  };

  const renderModeSwitcher = () => (
    <div className="flex items-center p-0.5 rounded-lg bg-black/10 dark:bg-slate-950 border border-black/10 dark:border-slate-800 font-mono text-[10px] font-extrabold max-w-full overflow-x-auto no-scrollbar">
      <button
        onClick={() => setWorkspaceMode('UNIFIED')}
        title="Unified 3-Terminal Command Desk (Alt+1)"
        className={`px-2.5 py-1.5 rounded-md transition-all flex items-center gap-1 whitespace-nowrap shrink-0 ${
          workspaceMode === 'UNIFIED'
            ? 'bg-amber-400 text-slate-950 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Columns3 size={11} />
        <span>ALL-IN-ONE</span>
      </button>
      <button
        onClick={() => {
          setWorkspaceMode('SMC_TERMINAL');
          if (currentView === 'global-intel') setCurrentView('dashboard');
        }}
        title="India CRT + SMC Terminal (Alt+2)"
        className={`px-2.5 py-1.5 rounded-md transition-all flex items-center gap-1 whitespace-nowrap shrink-0 ${
          workspaceMode === 'SMC_TERMINAL' && currentView !== 'global-intel'
            ? 'bg-cyan-500 text-slate-950 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Terminal size={11} />
        <span>TERMINAL</span>
      </button>
      <button
        onClick={() => {
          setWorkspaceMode('SMC_TERMINAL');
          setCurrentView('global-intel');
        }}
        title="Global Market Intelligence (Alt+3)"
        className={`px-2.5 py-1.5 rounded-md transition-all flex items-center gap-1 whitespace-nowrap shrink-0 ${
          workspaceMode === 'SMC_TERMINAL' && currentView === 'global-intel'
            ? 'bg-indigo-500 text-white shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Globe size={11} />
        <span>GLOBAL</span>
      </button>
      <button
        onClick={() => setWorkspaceMode('SCANNER_5')}
        title="Algos 5.0 CSIF Fusion (Alt+4)"
        className={`px-2.5 py-1.5 rounded-md transition-all flex items-center gap-1 whitespace-nowrap shrink-0 ${
          workspaceMode === 'SCANNER_5'
            ? 'bg-emerald-500 text-slate-950 shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Zap size={11} />
        <span>ALGOS 5.0</span>
      </button>
      <button
        onClick={() => setWorkspaceMode('AI_AGENT')}
        title="AI Market & News Agent (Alt+5)"
        className={`px-2.5 py-1.5 rounded-md transition-all flex items-center gap-1 whitespace-nowrap shrink-0 ${
          workspaceMode === 'AI_AGENT'
            ? 'bg-indigo-600 text-white shadow-sm'
            : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
        }`}
      >
        <Bot size={11} />
        <span>AI AGENT</span>
      </button>
    </div>
  );

  return (
    <>
      {/* Unified All-in-One 3-Terminal Command Desk */}
      {workspaceMode === 'UNIFIED' && (
        <div className="min-h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-[#f8fafc] dark:bg-[#040711] text-slate-900 dark:text-slate-100 transition-colors duration-300">
          <header className="sticky top-0 z-40 border-b border-black/10 dark:border-slate-800 bg-white/95 dark:bg-[#060b18]/95 backdrop-blur px-3 sm:px-4 lg:px-6 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
              <SMCLogo size={32} showText={true} variant="header" />
            </div>

            <div className="hidden xl:flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              {primaryTickers.slice(0, 4).map((key) => {
                const q = quotes[key];
                if (!q) return null;
                const isUp = q.change >= 0;
                return (
                  <div
                    key={key}
                    className="flex items-center gap-2 px-2.5 py-1 rounded bg-slate-100/80 dark:bg-[#070c1d]/90 border border-black/5 dark:border-white/10 text-[11px] font-mono tracking-tight shrink-0"
                  >
                    <span className="font-bold text-slate-700 dark:text-slate-300">{q.name}</span>
                    <span className={`font-black tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      ₹{q.price.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                    </span>
                    <span className={`text-[10px] font-bold tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {isUp ? '+' : ''}{q.changePercent.toFixed(2)}%
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 max-w-full min-w-0">
              {renderModeSwitcher()}
              <button
                onClick={() => setDarkMode(!darkMode)}
                className="p-2 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 border border-black/5 dark:border-white/10 transition-all shrink-0"
                title={darkMode ? 'Light Theme' : 'Dark Theme'}
              >
                {darkMode ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            </div>
          </header>

          <main className="flex-1 min-w-0 overflow-y-auto px-3 py-4 sm:p-4 md:p-6 lg:p-8 custom-scrollbar">
            <UnifiedCommandCenter
              darkMode={darkMode}
              quotes={quotes}
              marketHours={marketHours}
              activeBrokerId={activeBrokerId}
              executionMode={executionMode}
              isSyncingIndia={isSyncingYahoo}
              onRefreshIndiaQuotes={handleManualYahooSync}
              onOpenTerminal={(view) => {
                setWorkspaceMode('SMC_TERMINAL');
                setCurrentView(view || 'dashboard');
              }}
              onOpenGlobalIntel={() => {
                setWorkspaceMode('SMC_TERMINAL');
                setCurrentView('global-intel');
              }}
              onOpenAlgos5={openAlgos5Target}
              onOpenAiAgent={() => setWorkspaceMode('AI_AGENT')}
            />
          </main>
        </div>
      )}

      {/* AI Market & Live News Trading Agent Workspace */}
      {workspaceMode === 'AI_AGENT' && (
        <div className="min-h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-[#f8fafc] dark:bg-[#040711] text-slate-900 dark:text-slate-100 transition-colors duration-300">
          <header className="sticky top-0 z-40 border-b border-black/10 dark:border-slate-800 bg-white/95 dark:bg-[#060b18]/95 backdrop-blur px-3 sm:px-4 lg:px-6 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-2 sm:gap-3 shrink-0 min-w-0">
              <SMCLogo size={32} showText={true} variant="header" />
            </div>

            <div className="hidden xl:flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
              {primaryTickers.slice(0, 4).map((key) => {
                const q = quotes[key];
                if (!q) return null;
                const isUp = q.change >= 0;
                return (
                  <div
                    key={key}
                    className="flex items-center gap-2 px-2.5 py-1 rounded bg-slate-100/80 dark:bg-[#070c1d]/90 border border-black/5 dark:border-white/10 text-[11px] font-mono tracking-tight shrink-0"
                  >
                    <span className="font-bold text-slate-700 dark:text-slate-300">{q.name}</span>
                    <span className={`font-black tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      ₹{q.price.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                    </span>
                    <span className={`text-[10px] font-bold tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                      {isUp ? '+' : ''}{q.changePercent.toFixed(2)}%
                    </span>
                  </div>
                );
              })}
            </div>

            <div className="flex items-center gap-2 max-w-full min-w-0">
              {renderModeSwitcher()}
              <button
                onClick={() => setDarkMode(!darkMode)}
                className="p-2 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 border border-black/5 dark:border-white/10 transition-all shrink-0"
                title={darkMode ? 'Light Theme' : 'Dark Theme'}
              >
                {darkMode ? <Sun size={15} /> : <Moon size={15} />}
              </button>
            </div>
          </header>

          <main className="flex-1 min-w-0 overflow-y-auto px-3 py-4 sm:p-4 md:p-6 custom-scrollbar">
            <MarketAiAgent darkMode={darkMode} />
          </main>
        </div>
      )}

      {/* Isolated Standalone Mode: When SCANNER_5 (Algos 5.0) is active, show ONLY Algos 5.0 */}
      <div className={workspaceMode === 'SCANNER_5' ? 'min-h-screen w-full max-w-full overflow-x-hidden flex flex-col bg-[#f8fafc] dark:bg-[#040711] text-slate-900 dark:text-slate-100 transition-colors duration-300' : 'hidden'}>
        <header className="sticky top-0 z-40 border-b border-black/10 dark:border-slate-800 bg-white/90 dark:bg-[#060b18]/95 backdrop-blur px-3 sm:px-4 lg:px-6 py-2.5 flex flex-wrap sm:flex-nowrap items-center justify-between gap-2 sm:gap-3">
          <div className="flex items-center gap-3 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
              <Zap size={18} />
            </div>
            <div>
              <div className="text-sm font-black tracking-tight flex items-center gap-2">
                <span>ALGOS 5.0</span>
                <span className="hidden sm:inline text-[10px] font-mono text-emerald-400 font-bold">CSIF CRT–SMC–ICT FUSION</span>
              </div>
              <div className="text-[10px] font-mono text-slate-400 flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${marketHours.isOpen ? 'bg-emerald-400 animate-ping' : 'bg-slate-400'}`} />
                <span>{marketHours.status} · {marketHours.istTimeString}</span>
              </div>
            </div>
          </div>

          <div className="hidden lg:flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
            {primaryTickers.slice(0, 4).map((key) => {
              const q = quotes[key];
              if (!q) return null;
              const isUp = q.change >= 0;
              return (
                <div
                  key={key}
                  title={`${q.name} · ${q.source || 'LIVE'} · ${q.lastUpdated}`}
                  className={`flex items-center gap-2 px-2.5 py-1 rounded bg-slate-100/80 dark:bg-[#070c1d]/90 border text-[11px] font-mono tracking-tight shrink-0 transition-colors ${
                    q.tickDirection === 'UP'
                      ? 'border-emerald-500/40'
                      : q.tickDirection === 'DOWN'
                      ? 'border-rose-500/40'
                      : 'border-black/5 dark:border-white/10'
                  }`}
                >
                  <span className="font-bold text-slate-700 dark:text-slate-300">{q.name}</span>
                  <span className={`font-black tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    ₹{q.price.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                  </span>
                  <span className={`text-[10px] font-bold tabular-nums ${isUp ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}`}>
                    {isUp ? '+' : ''}{q.changePercent.toFixed(2)}%
                  </span>
                </div>
              );
            })}
            <button
              onClick={handleManualYahooSync}
              disabled={isSyncingYahoo}
              className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold flex items-center gap-1 shrink-0 border ${
                yahooFinanceService.isBrokerFeedSource(quotes['nifty']?.source)
                  ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-500 dark:text-emerald-300'
                  : 'bg-cyan-500/10 hover:bg-cyan-500/20 border-cyan-500/30 text-cyan-600 dark:text-cyan-400'
              }`}
              title={`Refresh live market prices (${quotes['nifty']?.source || 'LIVE'} · ${quotes['nifty']?.lastUpdated || '--:--:--'})`}
            >
              <RefreshCw size={11} className={isSyncingYahoo ? 'animate-spin' : ''} />
              <span>
                {isSyncingYahoo
                  ? 'SYNC'
                  : yahooFinanceService.isBrokerFeedSource(quotes['nifty']?.source)
                  ? `${activeBrokerId} LIVE`
                  : 'MULTI LIVE'}
              </span>
            </button>
          </div>

          <div className="flex items-center gap-2 max-w-full min-w-0">
            {renderModeSwitcher()}
            <button
              onClick={() => setDarkMode(!darkMode)}
              className="p-2 rounded-lg bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 border border-black/5 dark:border-white/10 transition-all shrink-0"
              title={darkMode ? 'Light Theme' : 'Dark Theme'}
            >
              {darkMode ? <Sun size={15} /> : <Moon size={15} />}
            </button>
          </div>
        </header>

        <main className="flex-1 min-w-0 overflow-y-auto px-3 py-4 sm:p-4 md:p-6 lg:p-8 custom-scrollbar">
          <Scanner5Mode darkMode={darkMode} />
        </main>
      </div>

      <div className={workspaceMode === 'SMC_TERMINAL' ? 'min-h-screen flex flex-col bg-[#f8fafc] dark:bg-[#040711] text-slate-900 dark:text-slate-100 cyber-grid selection:bg-cyan-500/30 selection:text-white transition-colors duration-300' : 'hidden'}>
      
      {/* ========================================================================= */}
      {/* TOP INSTITUTIONAL TELEMETRY COMMAND BAR (ALWAYS VISIBLE)                 */}
      {/* ========================================================================= */}
      <header className="hud-panel sticky top-0 z-40 border-b border-black/5 dark:border-white/10 px-4 lg:px-6 py-2.5 flex items-center justify-between gap-4">
        
        {/* Brand Logo & Model Version */}
        <div className="flex items-center gap-3 shrink-0 cursor-pointer" onClick={() => setCurrentView('algos')}>
          <SMCLogo size={36} showText={true} variant="header" />
        </div>

        {/* Live Market & Broker Strip (Center) */}
        <div className="hidden md:flex items-center gap-2 overflow-x-auto no-scrollbar py-0.5">
          {/* Market Status Clock Badge */}
          <div className={`flex items-center gap-1.5 px-2.5 py-1 rounded border text-[10px] font-mono shrink-0 ${marketHours.badgeColor}`}>
            <span className={`w-2 h-2 rounded-full ${marketHours.isOpen ? 'bg-emerald-400 animate-ping' : 'bg-rose-500'}`} />
            <span className="font-bold">{marketHours.status === 'OPEN' ? 'MARKET OPEN' : marketHours.status}</span>
            <span className="opacity-75">· {marketHours.istTimeString}</span>
          </div>

          {/* Active Broker Indicator */}
          <div 
            onClick={() => setCurrentView('login')}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-indigo-500/10 border border-indigo-500/25 text-[10px] font-mono text-indigo-400 hover:border-indigo-400/50 cursor-pointer shrink-0 transition-all"
            title="Click to view or switch connected broker"
          >
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-pulse" />
            <span className="font-extrabold">{brokerRegistry.getBrokerMetadata(activeBrokerId)?.name || 'BROKER'}</span>
          </div>

          {primaryTickers.map((key) => {
            const q = quotes[key];
            if (!q) return null;
            const isUp = q.change >= 0;
            return (
              <div 
                key={key}
                title={`${q.name} · ${q.source || 'LIVE'} · ${q.lastUpdated}`}
                className={`flex items-center gap-2 px-3 py-1 rounded bg-white/70 dark:bg-[#070c1d]/90 border border-black/5 dark:border-white/5 text-[11px] font-mono tracking-tight shrink-0 shadow-sm transition-all duration-300 ${
                  q.tickDirection === 'UP' ? 'border-emerald-500/30' : q.tickDirection === 'DOWN' ? 'border-rose-500/30' : ''
                }`}
              >
                <span className="font-extrabold text-slate-700 dark:text-slate-300">{q.name}</span>
                <span className={`font-black ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                  ₹{q.price.toLocaleString('en-IN', { minimumFractionDigits: 1, maximumFractionDigits: 2 })}
                </span>
                <span className={`text-[10px] font-bold ${isUp ? 'text-emerald-400' : 'text-rose-400'}`}>
                  {isUp ? '+' : ''}{q.changePercent.toFixed(2)}%
                </span>
              </div>
            );
          })}

          <button
            onClick={handleManualYahooSync}
            disabled={isSyncingYahoo}
            className={`px-2.5 py-1 rounded text-[10px] font-mono font-bold flex items-center gap-1.5 shrink-0 transition-all border ${
              yahooFinanceService.isBrokerFeedSource(quotes['nifty']?.source)
                ? 'bg-emerald-500/15 hover:bg-emerald-500/25 border-emerald-500/40 text-emerald-400'
                : 'bg-cyan-500/10 hover:bg-cyan-500/20 border-cyan-500/30 text-cyan-400'
            }`}
            title={`Force refresh live market quotes (${quotes['nifty']?.source || 'LIVE'} · ${quotes['nifty']?.lastUpdated || '--:--:--'})`}
          >
            <RefreshCw size={11} className={isSyncingYahoo ? 'animate-spin' : ''} />
            <span>
              {isSyncingYahoo
                ? 'SYNCING'
                : yahooFinanceService.isBrokerFeedSource(quotes['nifty']?.source)
                ? `${activeBrokerId} LIVE`
                : 'SYNC LIVE'}
            </span>
          </button>
        </div>

        {/* Action Controls & Fast Triggers (Right) */}
        <div className="flex items-center gap-2.5 shrink-0">
          {renderModeSwitcher()}

          {/* Execution Mode Segmented Toggle */}
          <div className="hidden sm:flex items-center p-0.5 rounded bg-black/5 dark:bg-black/40 border border-black/5 dark:border-white/10 font-mono text-[10px] font-bold">
            <button
              onClick={() => handleSetExecutionMode('LIVE')}
              className={`px-2.5 py-1 rounded transition-all flex items-center gap-1.5 ${
                executionMode === 'LIVE' 
                  ? 'bg-rose-500 text-white shadow-sm font-extrabold' 
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <Radio size={11} className={executionMode === 'LIVE' ? 'animate-pulse text-white' : ''} />
              <span>LIVE BROKER</span>
            </button>
            <button
              onClick={() => handleSetExecutionMode('PAPER')}
              className={`px-2.5 py-1 rounded transition-all flex items-center gap-1 ${
                executionMode === 'PAPER' 
                  ? 'bg-cyan-500 text-black shadow-sm font-extrabold' 
                  : 'text-slate-500 hover:text-slate-300'
              }`}
            >
              <span>PAPER AUDIT</span>
            </button>
          </div>

          {/* Direct Claude AI Bridge Button */}
          <a
            href={ClaudeService.CLAUDE_AI_URL}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleLaunchClaudeAi}
            className="px-3 py-1.5 rounded bg-gradient-to-r from-amber-500/20 to-orange-500/20 hover:from-amber-500/30 hover:to-orange-500/30 border border-amber-500/40 text-amber-500 dark:text-amber-300 text-[11px] font-mono font-bold flex items-center gap-1.5 transition-all shadow-sm active:scale-95"
            title="Copy live algo state, Yahoo ticks, and CRT rules & open Claude.ai"
          >
            <Bot size={14} className="text-amber-400" />
            <span className="hidden md:inline font-extrabold">CLAUDE.AI</span>
            <ExternalLink size={12} className="opacity-70" />
          </a>

          {/* Master Emergency Kill Switch */}
          <button
            onClick={handleEmergencySquareOff}
            className="px-3 py-1.5 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-500 dark:text-rose-400 text-[11px] font-mono font-bold flex items-center gap-1.5 transition-all active:scale-95"
            title="Immediate Square Off All Algo Positions"
          >
            <AlertOctagon size={13} className="text-rose-500" />
            <span className="hidden lg:inline">KILLSWITCH</span>
          </button>

          {/* Theme Toggle */}
          <button
            onClick={() => setDarkMode(!darkMode)}
            className="p-2 rounded bg-black/5 dark:bg-white/5 hover:bg-black/10 dark:hover:bg-white/10 text-slate-500 dark:text-slate-400 border border-black/5 dark:border-white/10 transition-all"
            title={darkMode ? 'Light Theme' : 'Dark Theme'}
          >
            {darkMode ? <Sun size={15} /> : <Moon size={15} />}
          </button>

          {/* Mobile Menu Toggle */}
          <button
            onClick={() => setSidebarOpen(!sidebarOpen)}
            className="lg:hidden p-2 rounded bg-black/5 dark:bg-white/5 border border-black/5 dark:border-white/10 text-slate-500 dark:text-slate-300"
          >
            {sidebarOpen ? <X size={18} /> : <Menu size={18} />}
          </button>
        </div>
      </header>

      {/* Emergency Square Off Banner Toast */}
      {emergencyAlert && (
        <div className="hud-panel border-b border-rose-500 bg-rose-500/10 px-6 py-2.5 flex items-center justify-between text-xs font-mono text-rose-400 animate-in slide-in-from-top duration-300 z-50">
          <div className="flex items-center gap-2">
            <AlertOctagon size={16} className="text-rose-500 animate-pulse" />
            <span className="font-bold">{emergencyAlert}</span>
          </div>
          <button onClick={() => setEmergencyAlert(null)} className="text-rose-400 hover:text-white font-bold">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Copied payload toast */}
      {copiedPayload && (
        <div className="hud-panel border-b border-amber-500/30 bg-amber-500/10 px-6 py-2 flex items-center justify-center gap-2 text-xs font-mono text-amber-400 z-50">
          <Check size={14} className="text-emerald-400" />
          <span>Algo Context, Live Yahoo Quotes & Ayub Rana CRT PDF instructions copied! Opening Claude.ai...</span>
        </div>
      )}

      {/* ========================================================================= */}
      {/* MAIN LAYOUT: QUANT COCKPIT SIDEBAR + CENTRAL OPERATIONS ARENA             */}
      {/* ========================================================================= */}
      <div className="flex-1 flex overflow-hidden">
        
        {/* Futuristic Command Deck Sidebar */}
        <aside
          className={`fixed lg:static inset-y-0 left-0 top-[53px] lg:top-0 z-40 w-64 hud-panel border-r border-black/5 dark:border-white/10 flex flex-col transform transition-transform duration-300 ease-out ${
            sidebarOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
          }`}
        >
          <div className="flex-1 overflow-y-auto p-4 space-y-6">
            
            {/* System Status Telemetry Box */}
            <div className="p-3 rounded-lg bg-black/5 dark:bg-white/[0.03] border border-black/5 dark:border-white/10 font-mono text-[10px]">
              <div className="flex items-center justify-between text-slate-500 dark:text-slate-400">
                <span>SYSTEM ENGINE</span>
                <span className="text-emerald-400 font-bold flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-ping" />
                  ONLINE
                </span>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2 text-slate-700 dark:text-slate-300">
                <div>
                  <span className="text-slate-400 block text-[9px]">MODE</span>
                  <span className="font-extrabold text-cyan-400">{executionMode}</span>
                </div>
                <div>
                  <span className="text-slate-400 block text-[9px]">PRICE FEED</span>
                  <span className="font-extrabold text-emerald-400">
                    {yahooFinanceService.isBrokerFeedSource(quotes['nifty']?.source) ? `${activeBrokerId} LIVE` : 'YAHOO SYNC'}
                  </span>
                </div>
              </div>
            </div>

            {/* Navigation Groups */}
            {navGroups.map((group, gIdx) => (
              <div key={gIdx} className="space-y-1">
                <div className="px-3 mb-1.5 text-[9px] font-mono font-extrabold text-slate-400 dark:text-slate-400 tracking-wider">
                  {group.title}
                </div>
                {group.items.map((item) => {
                  const isActive = currentView === item.view;
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.view}
                      onClick={() => {
                        setCurrentView(item.view);
                        setSidebarOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2.5 rounded font-mono text-xs transition-all ${
                        isActive
                          ? 'bg-cyan-500/15 dark:bg-cyan-400/10 text-cyan-600 dark:text-cyan-300 border-l-2 border-cyan-400 font-bold'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/5'
                      }`}
                    >
                      <div className="flex items-center gap-2.5">
                        <Icon size={15} className={isActive ? 'text-cyan-400' : 'text-slate-400'} />
                        <span className="tracking-tight">{item.label}</span>
                      </div>
                      {item.badge && (
                        <span className={`text-[9px] font-bold font-mono px-1.5 py-0.5 rounded ${
                          item.badge === 'ACTIVE' 
                            ? 'bg-emerald-500/20 text-emerald-400 border border-emerald-500/30' 
                            : 'bg-amber-500/20 text-amber-400 border border-amber-500/30'
                        }`}>
                          {item.badge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          {/* Sidebar Footer: Feed Sync & Version */}
          <div className="p-4 border-t border-black/5 dark:border-white/10">
            <div className="flex items-center justify-between text-[9px] font-mono text-slate-400">
              <span>SYNC: {quotes['nifty']?.lastUpdated || '--:--:--'}</span>
              <span>TERMINAL V5.0</span>
            </div>
          </div>
        </aside>

        {/* Central Operations Arena */}
        <main className="flex-1 overflow-y-auto p-4 md:p-6 lg:p-8 custom-scrollbar">
          <div className="max-w-[1720px] mx-auto">
            <div className={currentView === 'algos' ? 'block' : 'hidden'}>
              <AlgosEngine />
            </div>
            {currentView !== 'algos' && CurrentComponent}
          </div>
        </main>
      </div>

      {/* Mobile Bottom Dock */}
      <div className="lg:hidden hud-panel border-t border-black/5 dark:border-white/10 flex items-center justify-around py-2.5 px-3 z-30">
        {[
          { id: 'dashboard' as View, icon: LayoutDashboard, label: 'Dashboard' },
          { id: 'global-intel' as View, icon: Globe, label: 'Global' },
          { id: 'india-crt' as View, icon: Crosshair, label: 'India CRT' },
          { id: 'algos' as View, icon: Zap, label: 'Algos' },
          { id: 'analyst' as View, icon: TrendingUp, label: 'Copilot' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setCurrentView(tab.id)}
            className={`flex flex-col items-center gap-1 font-mono text-[10px] px-2 py-1 rounded transition-all ${
              currentView === tab.id
                ? 'text-cyan-400 font-extrabold'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <tab.icon size={18} />
            <span>{tab.label}</span>
          </button>
        ))}
      </div>

    </div>
    </>
  );
};

export default App;
