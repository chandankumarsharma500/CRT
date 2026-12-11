import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bot,
  Copy,
  Check,
  ExternalLink,
  Globe,
  Loader2,
  Newspaper,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  TrendingUp,
  Volume2,
  VolumeX,
  AlertCircle,
} from 'lucide-react';
import { marked } from 'marked';
import { speakHindiAlert, stopHindiSpeech, unlockMobileAudio } from '../services/mobileAlertService';

type FocusMarket = 'ALL' | 'INDIA' | 'GLOBAL' | 'COMMODITIES' | 'FOREX' | 'CRYPTO';
type ReplyLanguage = 'HINGLISH' | 'HINDI' | 'ENGLISH';

interface GroundingSource {
  title: string;
  uri: string;
}

interface AgentMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  sources?: GroundingSource[];
  contextSummary?: {
    model?: string;
    indiaLiveCount?: number;
    globalLiveCount?: number;
    openPositionsCount?: number;
    readySignalsCount?: number;
    rssHeadlinesCount?: number;
    marketStatus?: string;
    searchGrounded?: boolean;
    groundingNote?: string;
  };
}

interface MarketNewsItem {
  id: string;
  title: string;
  source: string;
  category: 'INDIA' | 'GLOBAL' | 'COMMODITIES' | 'FOREX' | 'CRYPTO';
  link: string;
  publishedAt: string;
  summary: string;
}

interface MarketPulseItem {
  id: string;
  title: string;
  source: string;
  category: MarketNewsItem['category'];
  changePercent: number;
  priceText: string;
}

const AGENT_HISTORY_KEY = 'apex_market_ai_agent_history_v1';

const MARKET_TABS: Array<{ id: FocusMarket; label: string }> = [
  { id: 'ALL', label: 'All Markets' },
  { id: 'INDIA', label: 'India NSE / F&O' },
  { id: 'GLOBAL', label: 'Global US / Macro' },
  { id: 'COMMODITIES', label: 'Gold / Silver / Oil' },
  { id: 'FOREX', label: 'Forex / DXY' },
  { id: 'CRYPTO', label: 'Crypto' },
];

const QUICK_PROMPTS: Array<{ label: string; focus?: FocusMarket; prompt: string }> = [
  {
    label: 'Aaj Ka Share Market + Nifty / BankNifty',
    focus: 'INDIA',
    prompt:
      'Aaj ka Indian Share Market, Nifty 50, BankNifty aur Sensex ka seedha analysis do — latest market news, FII/DII mood, Option Chain/OI view, exact Support-Resistance aur Call/Put levels bina kisi sankoch ke batao.',
  },
  {
    label: 'Sabhi Market Ki Breaking News',
    focus: 'ALL',
    prompt:
      'Aaj India Share Market, US Markets, Fed/RBI macro, Gold-Silver, Crude Oil, Forex aur Crypto ki sabse important breaking news padhkar batao aur har market par iska sidha Bullish/Bearish trading impact samjhao.',
  },
  {
    label: 'Mere Open Trades & Signals Review',
    focus: 'ALL',
    prompt:
      'Mere current open trades, running PnL, trailing SL aur active algo ready signals ko check karke seedha batao — kya hold karein, kahan SL tight karein, aur abhi sabse strong naya trade kaun sa dikh raha hai?',
  },
  {
    label: 'Gold, Silver & Crypto Levels',
    focus: 'COMMODITIES',
    prompt:
      'Gold (XAU), Silver (XAG), Bitcoin aur Solana ka latest news + chart structure dekhkar exact Entry Zone, Stop Loss aur Target levels batao.',
  },
  {
    label: 'High-Conviction Setup Finder',
    focus: 'ALL',
    prompt:
      'Abhi ke live market price aur news ke hisab se Indian Share Market ya Global Futures me sabse clean high-probability setup kis me ban raha hai? Seedha Bias, Entry, SL aur Target 1:3 RR ke sath batao.',
  },
];

function stripMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*_|~-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 950);
}

function formatTimeIst(): string {
  return new Date().toLocaleTimeString('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

function buildWelcomeMessage(): AgentMessage {
  return {
    id: 'welcome-agent',
    role: 'model',
    timestamp: formatTimeIst(),
    text:
      '### APEX AI Market & Trading Agent Ready\n\nMain **Indian Share Market (Nifty, BankNifty, Sensex, NSE Stocks, F&O Options)**, **Global Indices**, **Gold/Silver/Crude**, **Forex** aur **Crypto** sabhi markets ki **live breaking news** aur chart structure ek sath padhkar **bina kisi sankoch ke seedha trading analysis** deta hoon.\n\n- **Live Web + RSS News Reader:** Har query par fresh market news search karta hai.\n- **Direct Levels & Bias:** Bullish/Bearish bias, Support/Resistance, Entry, Stop Loss aur Risk-Reward.\n- **Portfolio Sync:** Aapke terminal ke live prices, open trades aur ready algo signals ko bhi padhta hai.\n\n*Neeche apna sawaal poochhein ya right side se koi bhi live news click karke turant analysis paayein.*',
  };
}

export const MarketAiAgent: React.FC<{ darkMode?: boolean }> = () => {
  const [messages, setMessages] = useState<AgentMessage[]>(() => {
    try {
      const saved = localStorage.getItem(AGENT_HISTORY_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {}
    return [buildWelcomeMessage()];
  });

  const [input, setInput] = useState('');
  const [focusMarket, setFocusMarket] = useState<FocusMarket>('ALL');
  const [language, setLanguage] = useState<ReplyLanguage>('HINGLISH');
  const [autoSpeak, setAutoSpeak] = useState<boolean>(false);
  const [isSending, setIsSending] = useState<boolean>(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [newsItems, setNewsItems] = useState<MarketNewsItem[]>([]);
  const [marketPulse, setMarketPulse] = useState<MarketPulseItem[]>([]);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsCategory, setNewsCategory] = useState<FocusMarket>('ALL');
  const [mobileNewsOpen, setMobileNewsOpen] = useState<boolean>(false);

  const chatEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    try {
      localStorage.setItem(AGENT_HISTORY_KEY, JSON.stringify(messages.slice(-30)));
    } catch {}
  }, [messages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  const fetchNews = useCallback(async (force = false, category: FocusMarket = newsCategory) => {
    setNewsLoading(true);
    try {
      const qs = new URLSearchParams();
      if (force) qs.set('force', '1');
      if (category && category !== 'ALL') qs.set('category', category);
      const resp = await fetch(`/api/agent/news?${qs.toString()}`);
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok) {
        if (Array.isArray(json.items)) setNewsItems(json.items);
        if (Array.isArray(json.marketPulse)) setMarketPulse(json.marketPulse);
      }
    } catch {
      // Silently tolerate transient RSS failure; live market pulse & AI analysis remain available
    } finally {
      setNewsLoading(false);
    }
  }, [newsCategory]);

  useEffect(() => {
    void fetchNews(false, newsCategory);
  }, [fetchNews, newsCategory]);

  const sendMessage = useCallback(
    async (rawText: string, overrideFocus?: FocusMarket) => {
      const text = rawText.trim();
      if (!text || isSending) return;

      const activeFocus = overrideFocus ?? focusMarket;
      if (overrideFocus) setFocusMarket(overrideFocus);

      setErrorMsg(null);
      const userMsg: AgentMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text,
        timestamp: formatTimeIst(),
      };

      const historyPayload = messages
        .filter((m) => m.id !== 'welcome-agent')
        .slice(-10)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setIsSending(true);

      try {
        const resp = await fetch('/api/agent/chat', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: text,
            history: historyPayload,
            focusMarket: activeFocus,
            includeNews: true,
            language,
          }),
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.ok) {
          throw new Error(json?.error || `AI Agent request failed (${resp.status})`);
        }

        const replyText = String(json.reply || '').trim() || 'No response received from agent.';
        const aiMsg: AgentMessage = {
          id: `m-${Date.now()}`,
          role: 'model',
          text: replyText,
          timestamp: formatTimeIst(),
          sources: Array.isArray(json.sources) ? json.sources : [],
          contextSummary: json.contextSummary,
        };
        setMessages((prev) => [...prev, aiMsg]);

        if (autoSpeak) {
          unlockMobileAudio();
          speakHindiAlert(stripMarkdownForSpeech(replyText), { interrupt: true });
        }
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : 'Unable to reach AI Market Agent.';
        setErrorMsg(msg);
      } finally {
        setIsSending(false);
      }
    },
    [autoSpeak, focusMarket, isSending, language, messages]
  );

  const handleCopy = (id: string, text: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 1800);
  };

  const handleClearChat = () => {
    stopHindiSpeech();
    setErrorMsg(null);
    setMessages([buildWelcomeMessage()]);
  };

  const renderedNews = useMemo(() => newsItems.slice(0, 24), [newsItems]);

  return (
    <div className="max-w-[1680px] mx-auto space-y-4">
      {/* Top Command Header */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 p-4 shadow-sm flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
            <Bot size={20} />
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tracking-tight">
                AI Market &amp; Trading Analyst Agent
              </h1>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                LIVE NEWS + WEB SEARCH
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Indian Share Market (NSE/BSE &amp; F&amp;O), Global Futures, Commodities, Forex &amp; Crypto — seedha, bebaak aur real-time news-based trading analysis.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Language Selector */}
          <div className="flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs">
            {(
              [
                { id: 'HINGLISH', label: 'Hinglish' },
                { id: 'HINDI', label: 'हिंदी' },
                { id: 'ENGLISH', label: 'English' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => setLanguage(opt.id)}
                className={`px-2.5 py-1 rounded-md font-medium transition-colors ${
                  language === opt.id
                    ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm font-semibold'
                    : 'text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => {
              unlockMobileAudio();
              const next = !autoSpeak;
              setAutoSpeak(next);
              if (!next) {
                stopHindiSpeech();
              } else {
                speakHindiAlert('एआई मार्केट एजेंट की आवाज़ चालू हो गई है।', { interrupt: true });
              }
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border flex items-center gap-1.5 transition-colors ${
              autoSpeak
                ? 'border-indigo-500/40 bg-indigo-500/15 text-indigo-700 dark:text-indigo-300'
                : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            {autoSpeak ? <Volume2 size={14} /> : <VolumeX size={14} />}
            <span>{autoSpeak ? 'बोलकर सुनाएं ON' : 'Auto Voice OFF'}</span>
          </button>

          <button
            type="button"
            onClick={() => setMobileNewsOpen((v) => !v)}
            className="xl:hidden px-3 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 flex items-center gap-1.5"
          >
            <Newspaper size={14} />
            <span>Live News ({renderedNews.length})</span>
          </button>

          <button
            type="button"
            onClick={handleClearChat}
            className="px-3 py-1.5 rounded-lg text-xs font-medium border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5"
            title="Clear conversation"
          >
            <Trash2 size={13} />
            <span>New Chat</span>
          </button>
        </div>
      </div>

      {/* Market Focus Strip */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400 mr-1">
          Market Focus:
        </span>
        {MARKET_TABS.map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => {
              setFocusMarket(tab.id);
              setNewsCategory(tab.id);
            }}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
              focusMarket === tab.id
                ? 'bg-slate-900 dark:bg-emerald-600 text-white border-slate-900 dark:border-emerald-500'
                : 'bg-white dark:bg-slate-950 text-slate-600 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-900'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Main Two-Column Arena: AI Chat Left + Live Multi-Market News Wire Right */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Chat Column */}
        <section className="xl:col-span-8 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col h-[calc(100vh-290px)] min-h-[540px] shadow-sm overflow-hidden">
          {/* Quick One-Tap Prompts */}
          <div className="px-4 py-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/40 flex items-center gap-2 overflow-x-auto no-scrollbar">
            {QUICK_PROMPTS.map((qp) => (
              <button
                key={qp.label}
                type="button"
                disabled={isSending}
                onClick={() => sendMessage(qp.prompt, qp.focus)}
                className="px-2.5 py-1 rounded-md text-[11px] font-semibold bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500/60 hover:text-indigo-600 dark:hover:text-indigo-300 whitespace-nowrap shrink-0 transition-colors flex items-center gap-1 disabled:opacity-50"
              >
                <Sparkles size={11} className="text-indigo-500" />
                <span>{qp.label}</span>
              </button>
            ))}
          </div>

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4 custom-scrollbar">
            {messages.map((msg) => {
              const isUser = msg.role === 'user';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[92%] sm:max-w-[85%] rounded-2xl px-4 py-3 text-sm ${
                      isUser
                        ? 'bg-indigo-600 text-white rounded-br-sm shadow-sm'
                        : 'bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-slate-800 dark:text-slate-100 rounded-tl-sm'
                    }`}
                  >
                    {!isUser && (
                      <div className="flex items-center justify-between gap-3 pb-2 mb-2 border-b border-slate-200/70 dark:border-slate-800">
                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-indigo-600 dark:text-indigo-400">
                          <TrendingUp size={13} />
                          <span>APEX AI TRADER</span>
                          <span className="font-mono text-[10px] text-slate-400 font-normal">
                            {msg.timestamp} IST
                          </span>
                        </div>
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              unlockMobileAudio();
                              speakHindiAlert(stripMarkdownForSpeech(msg.text), { interrupt: true });
                            }}
                            className="px-2 py-0.5 rounded text-[11px] font-medium bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-600 dark:text-indigo-300 flex items-center gap-1"
                            title="हिंदी में बोलकर सुनें"
                          >
                            <Volume2 size={12} />
                            <span>सुनें</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleCopy(msg.id, msg.text)}
                            className="p-1 rounded text-slate-400 hover:text-slate-700 dark:hover:text-white"
                            title="Copy answer"
                          >
                            {copiedId === msg.id ? (
                              <Check size={13} className="text-emerald-500" />
                            ) : (
                              <Copy size={13} />
                            )}
                          </button>
                        </div>
                      </div>
                    )}

                    {isUser ? (
                      <div className="whitespace-pre-wrap font-medium">{msg.text}</div>
                    ) : (
                      <div
                        className="prose prose-sm dark:prose-invert max-w-none leading-relaxed prose-headings:mt-2 prose-headings:mb-1 prose-p:my-1.5 prose-ul:my-1.5 prose-li:my-0.5 prose-table:text-xs"
                        dangerouslySetInnerHTML={{ __html: marked.parse(msg.text) as string }}
                      />
                    )}

                    {/* Grounded Web Sources */}
                    {!isUser && msg.sources && msg.sources.length > 0 && (
                      <div className="mt-3 pt-2 border-t border-slate-200/70 dark:border-slate-800 space-y-1.5">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 flex items-center gap-1">
                          <Globe size={11} />
                          <span>Verified Web &amp; News Sources</span>
                        </div>
                        <div className="flex flex-wrap gap-1.5">
                          {msg.sources.map((src, sIdx) => (
                            <a
                              key={`${src.uri}-${sIdx}`}
                              href={src.uri}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-700 text-[11px] text-sky-600 dark:text-sky-400 hover:underline max-w-[260px] truncate"
                            >
                              <ExternalLink size={10} className="shrink-0" />
                              <span className="truncate">{src.title}</span>
                            </a>
                          ))}
                        </div>
                      </div>
                    )}

                    {!isUser && msg.contextSummary && (
                      <div className="mt-2 space-y-0.5 text-[10px] font-mono text-slate-400">
                        <div>
                          Live Synced: {msg.contextSummary.indiaLiveCount ?? 0} India ·{' '}
                          {msg.contextSummary.globalLiveCount ?? 0} Global ·{' '}
                          {msg.contextSummary.openPositionsCount ?? 0} Open Trades ·{' '}
                          {msg.contextSummary.rssHeadlinesCount ?? 0} RSS Headlines
                          {msg.contextSummary.searchGrounded ? ' · Web Search Grounded' : ''}
                        </div>
                        {msg.contextSummary.groundingNote && (
                          <div className="text-amber-500/80">{msg.contextSummary.groundingNote}</div>
                        )}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}

            {isSending && (
              <div className="flex items-center gap-2.5 px-3 py-2 text-xs text-indigo-600 dark:text-indigo-400 font-medium">
                <Loader2 size={16} className="animate-spin" />
                <span>Live Market Data, Open Positions aur Breaking News scan ho rahi hai...</span>
              </div>
            )}

            {errorMsg && (
              <div className="rounded-lg border border-rose-500/40 bg-rose-500/10 p-3 text-xs text-rose-700 dark:text-rose-300 flex items-start gap-2">
                <AlertCircle size={15} className="shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <div ref={chatEndRef} />
          </div>

          {/* Input Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
          >
            <div className="flex items-center gap-2">
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Share market, Nifty/BankNifty, koi stock, Gold/Crypto ya latest news ke baare me kuch bhi puchiye..."
                className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={!input.trim() || isSending}
                className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-semibold flex items-center gap-1.5 disabled:opacity-40 transition-colors shrink-0"
              >
                <Send size={15} />
                <span className="hidden sm:inline">Ask Agent</span>
              </button>
            </div>
          </form>
        </section>

        {/* Live Multi-Market News Feed Sidebar */}
        <aside
          className={`xl:col-span-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex flex-col h-[calc(100vh-290px)] min-h-[540px] shadow-sm overflow-hidden ${
            mobileNewsOpen ? 'flex' : 'hidden xl:flex'
          }`}
        >
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Newspaper size={16} className="text-emerald-500" />
              <div>
                <div className="text-xs font-bold text-slate-900 dark:text-white">
                  Live Multi-Market News Wire
                </div>
                <div className="text-[11px] text-slate-500 dark:text-slate-400">
                  Kisi bhi khabar par click karke AI impact jaanein
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void fetchNews(true, newsCategory)}
              disabled={newsLoading}
              className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800"
              title="Refresh News"
            >
              <RefreshCw size={13} className={newsLoading ? 'animate-spin' : ''} />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800/70 custom-scrollbar">
            {/* Live Market Movers Pulse (Real-Time India + Global Ticks) */}
            {marketPulse.length > 0 && (
              <div className="p-3.5 bg-slate-50/60 dark:bg-slate-900/30 space-y-2">
                <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  Live Multi-Market Pulse (Tap to Analyze)
                </div>
                <div className="space-y-1.5">
                  {marketPulse.slice(0, 8).map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      disabled={isSending}
                      onClick={() =>
                        sendMessage(
                          `${p.title} ke current price move aur momentum ka seedha analysis do — key support, resistance aur next trade setup batao.`,
                          p.category
                        )
                      }
                      className="w-full text-left px-2.5 py-2 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 hover:border-indigo-500/50 transition-colors flex items-center justify-between gap-2 disabled:opacity-40"
                    >
                      <div className="min-w-0">
                        <div className="text-[11px] font-semibold text-slate-900 dark:text-slate-100 truncate">
                          {p.title}
                        </div>
                        <div className="text-[10px] font-mono text-slate-400">
                          {p.category} · {p.source}
                        </div>
                      </div>
                      <span
                        className={`text-[11px] font-mono font-bold shrink-0 ${
                          p.changePercent >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {p.changePercent >= 0 ? '+' : ''}
                        {p.changePercent.toFixed(2)}%
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {renderedNews.length === 0 ? (
              <div className="p-5 text-center text-xs text-slate-500 dark:text-slate-400">
                {newsLoading
                  ? 'Live news feed load ho rahi hai...'
                  : 'External RSS headlines abhi sandbox me limited hain — AI Agent live terminal quotes + Web Search grounding (billing key par) ke sath har market par seedha jawab de sakta hai.'}
              </div>
            ) : (
              renderedNews.map((item) => (
                <div
                  key={item.id}
                  className="p-3.5 hover:bg-slate-50 dark:hover:bg-slate-900/50 transition-colors space-y-1.5"
                >
                  <div className="flex items-center justify-between gap-2 text-[10px] font-mono">
                    <span
                      className={`px-1.5 py-0.5 rounded font-bold ${
                        item.category === 'INDIA'
                          ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                          : item.category === 'CRYPTO'
                          ? 'bg-purple-500/15 text-purple-600 dark:text-purple-400'
                          : item.category === 'COMMODITIES'
                          ? 'bg-yellow-500/15 text-yellow-600 dark:text-yellow-400'
                          : item.category === 'FOREX'
                          ? 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400'
                          : 'bg-sky-500/15 text-sky-600 dark:text-sky-400'
                      }`}
                    >
                      {item.category}
                    </span>
                    <span className="text-slate-400 truncate">{item.source}</span>
                  </div>

                  <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    {item.title}
                  </div>

                  {item.summary && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 line-clamp-2">
                      {item.summary}
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-1">
                    <button
                      type="button"
                      disabled={isSending}
                      onClick={() =>
                        sendMessage(
                          `Is live news ko analyze karo: "${item.title}" (${item.source}). Iska Indian/Global market par kya seedha asar padega aur kya trade setup banta hai?`,
                          item.category
                        )
                      }
                      className="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline flex items-center gap-1 disabled:opacity-40"
                    >
                      <Sparkles size={11} />
                      <span>AI Impact &amp; Trade View</span>
                    </button>
                    {item.link && (
                      <a
                        href={item.link}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[11px] text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 flex items-center gap-1"
                      >
                        <span>Read</span>
                        <ExternalLink size={10} />
                      </a>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>
        </aside>
      </div>
    </div>
  );
};
