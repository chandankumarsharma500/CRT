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
  ImagePlus,
  Film,
  X,
  ShieldCheck,
  ShieldAlert,
  Wrench,
  Ban,
  ChevronDown,
  ChevronUp,
  Calculator,
} from 'lucide-react';
import { marked } from 'marked';
import { speakHindiAlert, stopHindiSpeech, unlockMobileAudio } from '../services/mobileAlertService';

type FocusMarket = 'ALL' | 'INDIA' | 'GLOBAL' | 'COMMODITIES' | 'FOREX' | 'CRYPTO';
type ReplyLanguage = 'HINGLISH' | 'HINDI' | 'ENGLISH';

interface GroundingSource {
  title: string;
  uri: string;
}

interface AgentMediaAttachment {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  kind: 'image' | 'video';
  previewUrl: string;
  localObjectUrl?: string;
}

interface StrategyHealthStat {
  strategyId: 'EMA921' | 'NR4';
  strategyName: string;
  totalClosed: number;
  openCount: number;
  wins: number;
  slHits: number;
  trailHits: number;
  winRatePct: number;
  slRatePct: number;
  netPnlInr: number;
  netPnlUsd: number;
  avgR: number;
  status: 'HEALTHY' | 'NEEDS_TUNING' | 'WEAK';
  diagnosis: string;
}

interface SignalGuardVerdict {
  id: string;
  strategy: string;
  symbol: string;
  shortCode: string;
  timeframe: string;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  target: number;
  grossRR: number;
  netRR: number;
  verdict: 'PASS' | 'BLOCK';
  reasons: string[];
}

interface StrategyAutoFix {
  id: string;
  title: string;
  severity: 'HIGH' | 'MEDIUM' | 'LOW';
  description: string;
  alreadyApplied: boolean;
}

interface BlockedTradeRecord {
  id: string;
  time: string;
  symbol: string;
  shortCode: string;
  strategy: string;
  side: 'BUY' | 'SELL';
  reasons: string[];
  netRR?: number;
}

interface StrategyAuditReport {
  generatedAtIst: string;
  istPhase: string;
  canOpenIndiaIntraday: boolean;
  strictSkillGuardActive: boolean;
  skillSource: string;
  overallVerdict: 'STRONG' | 'CAUTION' | 'ACTION_NEEDED';
  summaryBullets: string[];
  strategyStats: StrategyHealthStat[];
  signalVerdicts: SignalGuardVerdict[];
  blockedHistory: BlockedTradeRecord[];
  proposedFixes: StrategyAutoFix[];
}

interface IndianRiskGateResult {
  verdict: 'PASS' | 'BLOCK';
  segment: string;
  side: 'BUY' | 'SELL';
  entry: number;
  stopLoss: number;
  target: number;
  quantity: number;
  grossRR: number;
  netRR: number;
  taxBreakevenPrice: number;
  chargesAtTarget: { totalCharges: number; stt: number; brokerage: number; gst: number };
  istPhase: string;
  blocks: string[];
  warnings: string[];
}

interface AgentMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  timestamp: string;
  attachments?: AgentMediaAttachment[];
  sources?: GroundingSource[];
  contextSummary?: {
    model?: string;
    indiaLiveCount?: number;
    globalLiveCount?: number;
    openPositionsCount?: number;
    readySignalsCount?: number;
    rssHeadlinesCount?: number;
    fiiDiiSynced?: boolean;
    mediaAnalyzedCount?: number;
    blockedCount?: number;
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

interface InstitutionalParticipantFno {
  participant: 'FII' | 'DII' | 'Pro' | 'Client';
  futIdxLong: number;
  futIdxShort: number;
  futIdxNet: number;
  futIdxLongPct: number;
  futIdxNetChange1D: number | null;
  futStkNet: number;
  futStkNetChange1D: number | null;
  optIdxCallNet: number;
  optIdxCallNetChange1D: number | null;
  optIdxPutNet: number;
  optIdxPutNetChange1D: number | null;
}

interface MoneycontrolIndexPulse {
  name: string;
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  high: number;
  low: number;
  wk52High: number;
  wk52Low: number;
  advances: number;
  declines: number;
  sma30: number;
  sma50: number;
  sma200: number;
  m1ChangePct: number;
  ytdPct: number;
}

interface InstitutionalDeskData {
  fetchedAt: number;
  cashDate: string | null;
  cash: {
    fii: { buyCr: number; sellCr: number; netCr: number } | null;
    dii: { buyCr: number; sellCr: number; netCr: number } | null;
  };
  fnoDate: string | null;
  fnoPrevDate: string | null;
  fnoBias: 'BULLISH' | 'MILD_BULLISH' | 'HEDGED_NEUTRAL' | 'MILD_BEARISH' | 'BEARISH';
  fnoSummaryText: string;
  participants: InstitutionalParticipantFno[];
  moneycontrol: {
    nifty50: MoneycontrolIndexPulse | null;
    bankNifty: MoneycontrolIndexPulse | null;
  };
  sourcesUsed: string[];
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
    label: 'Strategy Audit & Fix Kamiyaan',
    focus: 'ALL',
    prompt:
      'Meri sabhi running strategies (9-21 EMA Pullback/P3 aur NR4 Coil Breakout) ka win rate, SL hit rate aur kamiyaan read karke batao, kaunse galat signals/trades block hue hain, aur risk/cooldown ko thik karne ka exact action plan do.',
  },
  {
    label: 'Galat Trades Block Check',
    focus: 'INDIA',
    prompt:
      'Indian Day Trader Skill (2026 STT/GST Net R:R >= 1.5, 09:30-14:30 IST window, FII/DII Smart Money, Option Trap Check) ke hisab se abhi kaunse signals PASS aur kaunse BLOCK ho rahe hain? Seedha list batao.',
  },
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
];

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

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
  const [institutionalDesk, setInstitutionalDesk] = useState<InstitutionalDeskData | null>(null);
  const [newsLoading, setNewsLoading] = useState<boolean>(false);
  const [newsCategory, setNewsCategory] = useState<FocusMarket>('ALL');
  const [mobileNewsOpen, setMobileNewsOpen] = useState<boolean>(false);

  const [auditReport, setAuditReport] = useState<StrategyAuditReport | null>(null);
  const [auditExpanded, setAuditExpanded] = useState<boolean>(true);
  const [applyingFixId, setApplyingFixId] = useState<string | null>(null);
  const [riskGateOpen, setRiskGateOpen] = useState<boolean>(false);
  const [rgSymbol, setRgSymbol] = useState('NIFTY');
  const [rgSegment, setRgSegment] = useState<'FNO_OPT' | 'FNO_FUT' | 'EQ_INTRADAY' | 'EQ_DELIVERY'>('FNO_OPT');
  const [rgSide, setRgSide] = useState<'BUY' | 'SELL'>('BUY');
  const [rgEntry, setRgEntry] = useState('150');
  const [rgSl, setRgSl] = useState('130');
  const [rgTarget, setRgTarget] = useState('195');
  const [rgQty, setRgQty] = useState('75');
  const [rgFnoBan, setRgFnoBan] = useState(false);
  const [rgLoading, setRgLoading] = useState(false);
  const [rgResult, setRgResult] = useState<IndianRiskGateResult | null>(null);

  const [pendingMedia, setPendingMedia] = useState<AgentMediaAttachment[]>([]);
  const [uploadingMedia, setUploadingMedia] = useState<boolean>(false);
  const [isDraggingMedia, setIsDraggingMedia] = useState<boolean>(false);

  const chatEndRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const compact = messages.slice(-30).map((m) => ({
        ...m,
        attachments: m.attachments?.map((a) => ({
          ...a,
          localObjectUrl: undefined,
        })),
      }));
      localStorage.setItem(AGENT_HISTORY_KEY, JSON.stringify(compact));
    } catch {}
  }, [messages]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isSending]);

  const fetchAudit = useCallback(async () => {
    try {
      const resp = await fetch('/api/agent/audit');
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok && json.audit) {
        setAuditReport(json.audit as StrategyAuditReport);
      }
    } catch {}
  }, []);

  const applyStrategyFix = useCallback(async (fixId: string | 'ALL') => {
    setApplyingFixId(fixId);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/agent/apply-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(fixId === 'ALL' ? { applyAll: true } : { fixId }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.ok) {
        throw new Error(json?.error || 'Could not apply strategy fix.');
      }
      if (json.audit) {
        setAuditReport(json.audit as StrategyAuditReport);
      } else {
        await fetchAudit();
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Strategy fix failed.');
    } finally {
      setApplyingFixId(null);
    }
  }, [fetchAudit]);

  const toggleStrictGuard = useCallback(async () => {
    if (!auditReport) return;
    setApplyingFixId('TOGGLE_GUARD');
    try {
      const resp = await fetch('/api/agent/apply-fix', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          patch: { strictSkillGuard: !auditReport.strictSkillGuardActive },
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (resp.ok && json?.ok && json.audit) {
        setAuditReport(json.audit as StrategyAuditReport);
      }
    } catch {} finally {
      setApplyingFixId(null);
    }
  }, [auditReport]);

  const runRiskGateCheck = useCallback(async () => {
    setRgLoading(true);
    setErrorMsg(null);
    try {
      const resp = await fetch('/api/agent/risk-gate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: rgSymbol.trim().toUpperCase() || 'NIFTY',
          segment: rgSegment,
          side: rgSide,
          entry: Number(rgEntry),
          stopLoss: Number(rgSl),
          target: Number(rgTarget),
          quantity: Number(rgQty) || 75,
          fnoBan: rgFnoBan,
          enforceIstWindow: false,
        }),
      });
      const json = await resp.json().catch(() => ({}));
      if (!resp.ok || !json?.ok || !json.gate) {
        throw new Error(json?.error || 'Risk Gate check failed.');
      }
      setRgResult(json.gate as IndianRiskGateResult);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Risk Gate validation failed.');
    } finally {
      setRgLoading(false);
    }
  }, [rgEntry, rgFnoBan, rgQty, rgSegment, rgSide, rgSl, rgSymbol, rgTarget]);

  const speakAuditInHindi = useCallback(() => {
    if (!auditReport) return;
    unlockMobileAudio();
    const passCount = auditReport.signalVerdicts.filter((v) => v.verdict === 'PASS').length;
    const blkCount = auditReport.signalVerdicts.filter((v) => v.verdict === 'BLOCK').length;
    const weakNames = auditReport.strategyStats
      .filter((s) => s.status !== 'HEALTHY')
      .map((s) => s.strategyName);
    const msg =
      `एआई स्ट्रेटजी ऑडिट रिपोर्ट। अभी स्ट्रेटजी स्टेटस ${auditReport.overallVerdict} है, ` +
      `और स्किल गार्ड ${auditReport.strictSkillGuardActive ? 'चालू' : 'बंद'} है। ` +
      `मौजूदा सिग्नल में ${passCount} पास और ${blkCount} गलत सिग्नल ब्लॉक किए गए हैं। ` +
      (weakNames.length > 0
        ? `सुधार के लिए ${weakNames.join(' और ')} पर ध्यान देने की जरूरत है।`
        : 'सभी तीन मुख्य स्ट्रेटजी स्वस्थ और संतुलित हैं।');
    speakHindiAlert(msg, { interrupt: true });
  }, [auditReport]);

  const uploadFilesToAgent = useCallback(async (files: FileList | File[]) => {
    const arr = Array.from(files || []).slice(0, 4);
    if (arr.length === 0) return;
    setErrorMsg(null);
    setUploadingMedia(true);
    try {
      for (const file of arr) {
        if (file.size > 60 * 1024 * 1024) {
          throw new Error(`"${file.name}" is larger than 60 MB upload limit.`);
        }
        const isImg = file.type.startsWith('image/') || /\.(png|jpe?g|webp|gif|heic|heif)$/i.test(file.name);
        const isVid = file.type.startsWith('video/') || /\.(mp4|mov|webm|mkv|avi|m4v|3gp)$/i.test(file.name);
        if (!isImg && !isVid) {
          throw new Error(`"${file.name}" is not a supported image or video format.`);
        }
        const localObjectUrl = URL.createObjectURL(file);
        const resp = await fetch('/api/agent/upload', {
          method: 'POST',
          headers: {
            'Content-Type': file.type || (isVid ? 'video/mp4' : 'image/png'),
            'X-Mime-Type': file.type || '',
            'X-File-Name': encodeURIComponent(file.name),
          },
          body: file,
        });
        const json = await resp.json().catch(() => ({}));
        if (!resp.ok || !json?.ok || !json.attachment) {
          URL.revokeObjectURL(localObjectUrl);
          throw new Error(json?.error || `Upload failed for ${file.name} (${resp.status})`);
        }
        const att = json.attachment as AgentMediaAttachment;
        setPendingMedia((prev) => [...prev.slice(-3), { ...att, localObjectUrl }]);
      }
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Image/Video upload failed.');
    } finally {
      setUploadingMedia(false);
    }
  }, []);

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
        if (json.institutionalDesk) {
          setInstitutionalDesk(json.institutionalDesk as InstitutionalDeskData);
        } else {
          fetch(`/api/agent/fii-dii${force ? '?force=1' : ''}`)
            .then((r) => r.json())
            .then((d) => {
              if (d?.ok) setInstitutionalDesk(d as InstitutionalDeskData);
            })
            .catch(() => {});
        }
      }
    } catch {
      // Silently tolerate transient RSS failure; live market pulse & AI analysis remain available
    } finally {
      setNewsLoading(false);
    }
  }, [newsCategory]);

  useEffect(() => {
    void fetchNews(false, newsCategory);
    void fetchAudit();
  }, [fetchNews, fetchAudit, newsCategory]);

  const sendMessage = useCallback(
    async (rawText: string, overrideFocus?: FocusMarket) => {
      const attachmentsToSend = [...pendingMedia];
      const text =
        rawText.trim() ||
        (attachmentsToSend.length > 0
          ? 'Is uploaded chart screenshot / trading video ko Indian Day Trader Skill ke hisab se check karo — Bias, Galtiyan, Entry, Stop Loss aur Target batao.'
          : '');
      if (!text || isSending || uploadingMedia) return;

      const activeFocus = overrideFocus ?? focusMarket;
      if (overrideFocus) setFocusMarket(overrideFocus);

      setErrorMsg(null);
      const userMsg: AgentMessage = {
        id: `u-${Date.now()}`,
        role: 'user',
        text,
        timestamp: formatTimeIst(),
        attachments: attachmentsToSend.length > 0 ? attachmentsToSend : undefined,
      };

      const historyPayload = messages
        .filter((m) => m.id !== 'welcome-agent')
        .slice(-10)
        .map((m) => ({ role: m.role, text: m.text }));

      setMessages((prev) => [...prev, userMsg]);
      setInput('');
      setPendingMedia([]);
      setIsSending(true);

      try {
        const callAgent = async () => {
          const resp = await fetch('/api/agent/chat', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              message: text,
              history: historyPayload,
              focusMarket: activeFocus,
              includeNews: true,
              language,
              attachments: attachmentsToSend.map((a) => ({
                id: a.id,
                name: a.name,
                mimeType: a.mimeType,
              })),
            }),
          });
          const rawBody = await resp.text();
          let parsed: Record<string, unknown> = {};
          let isJson = false;
          if (rawBody.trim()) {
            try {
              parsed = JSON.parse(rawBody) as Record<string, unknown>;
              isJson = true;
            } catch {
              isJson = false;
            }
          }
          return { resp, rawBody, parsed, isJson };
        };

        let result = await callAgent();
        if (
          result.resp.status === 503 ||
          (!result.isJson && result.resp.status === 200)
        ) {
          await new Promise((r) => setTimeout(r, 1100));
          result = await callAgent();
        }

        if (!result.isJson) {
          const looksHtml = /<!doctype|<html/i.test(result.rawBody);
          throw new Error(
            looksHtml
              ? `Server returned an HTML page instead of JSON (HTTP ${result.resp.status}). Please refresh or re-open the live dev URL.`
              : `Unexpected non-JSON response from AI Agent (HTTP ${result.resp.status}).`
          );
        }

        const json = result.parsed as {
          ok?: boolean;
          error?: string;
          reply?: string;
          sources?: GroundingSource[];
          audit?: StrategyAuditReport;
          contextSummary?: AgentMessage['contextSummary'];
        };

        if (!result.resp.ok || !json?.ok) {
          throw new Error(json?.error || `AI Agent request failed (${result.resp.status})`);
        }

        if (json.audit) {
          setAuditReport(json.audit);
        } else {
          void fetchAudit();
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
    [autoSpeak, fetchAudit, focusMarket, isSending, language, messages, pendingMedia, uploadingMedia]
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

  const renderedNews = useMemo(() => newsItems.slice(0, 32), [newsItems]);
  const fiiFno = useMemo(
    () => institutionalDesk?.participants?.find((p) => p.participant === 'FII') ?? null,
    [institutionalDesk]
  );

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
                AI Market, Strategy Auditor &amp; Media Analyst
              </h1>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30">
                INDIAN DAY TRADER SKILL + VISION/VIDEO
              </span>
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Strategy Audit + Bad-Trade Blocker, 2026 Tax Net-RR Gate, FII/DII + Moneycontrol/Yahoo Data &amp; Chart Image/Video Analyzer.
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

      {/* Strategy Guardian & Indian Day Trader Skill Deck */}
      {auditReport && (
        <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 shadow-sm overflow-hidden">
          <div className="px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 bg-slate-50/80 dark:bg-slate-900/50 border-b border-slate-200 dark:border-slate-800">
            <div className="flex flex-wrap items-center gap-2">
              {auditReport.strictSkillGuardActive ? (
                <ShieldCheck size={16} className="text-emerald-500" />
              ) : (
                <ShieldAlert size={16} className="text-amber-500" />
              )}
              <span className="text-xs font-bold text-slate-900 dark:text-white">
                AI Strategy Guardian &amp; Trade Blocker
              </span>
              <span className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-indigo-500/15 text-indigo-600 dark:text-indigo-300 border border-indigo-500/30">
                {auditReport.istPhase}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold ${
                  auditReport.overallVerdict === 'STRONG'
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : auditReport.overallVerdict === 'CAUTION'
                    ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                    : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                }`}
              >
                {auditReport.overallVerdict} · {auditReport.signalVerdicts.filter((v) => v.verdict === 'PASS').length} PASS / {auditReport.signalVerdicts.filter((v) => v.verdict === 'BLOCK').length} BLOCKED
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {auditReport.proposedFixes.some((f) => !f.alreadyApplied) && (
                <button
                  type="button"
                  disabled={applyingFixId !== null}
                  onClick={() => void applyStrategyFix('ALL')}
                  className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold flex items-center gap-1 disabled:opacity-50"
                >
                  <Wrench size={12} />
                  <span>{applyingFixId === 'ALL' ? 'Applying...' : 'Auto-Fix All Weaknesses'}</span>
                </button>
              )}
              <button
                type="button"
                disabled={applyingFixId !== null}
                onClick={() => void toggleStrictGuard()}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition-colors ${
                  auditReport.strictSkillGuardActive
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
                title="Toggle Indian Day Trader Bad-Trade Blocker"
              >
                {auditReport.strictSkillGuardActive ? 'Skill Guard ON' : 'Skill Guard OFF'}
              </button>
              <button
                type="button"
                onClick={() => setRiskGateOpen((v) => !v)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border flex items-center gap-1 transition-colors ${
                  riskGateOpen
                    ? 'border-indigo-500/50 bg-indigo-500/15 text-indigo-600 dark:text-indigo-300'
                    : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300'
                }`}
              >
                <Calculator size={12} />
                <span>2026 Tax Gate</span>
              </button>
              <button
                type="button"
                onClick={speakAuditInHindi}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 flex items-center gap-1"
                title="हिंदी में स्ट्रेटजी ऑडिट सुनें"
              >
                <Volume2 size={12} />
                <span>सुनें</span>
              </button>
              <button
                type="button"
                onClick={() => void fetchAudit()}
                className="p-1.5 rounded-lg border border-slate-200 dark:border-slate-800 text-slate-500 hover:text-slate-900 dark:hover:text-white"
                title="Refresh Strategy Audit"
              >
                <RefreshCw size={12} />
              </button>
              <button
                type="button"
                onClick={() => setAuditExpanded((v) => !v)}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-800 text-[11px] font-medium text-slate-600 dark:text-slate-300 flex items-center gap-1"
              >
                <span>{auditExpanded ? 'Hide' : 'Details'}</span>
                {auditExpanded ? <ChevronUp size={12} /> : <ChevronDown size={12} />}
              </button>
            </div>
          </div>

          {riskGateOpen && (
            <div className="p-3.5 border-b border-slate-200 dark:border-slate-800 bg-indigo-50/40 dark:bg-indigo-950/15 space-y-2.5">
              <div className="text-[11px] font-bold text-indigo-700 dark:text-indigo-300 flex items-center justify-between gap-2">
                <span>2026 Indian Risk Gate &amp; Tax-Adjusted Net R:R Checker (NSE / BSE)</span>
                <span className="font-mono text-[10px] text-slate-500">Min Net R:R &ge; 1.50</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2 text-xs">
                <input
                  value={rgSymbol}
                  onChange={(e) => setRgSymbol(e.target.value)}
                  placeholder="Symbol"
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                />
                <select
                  value={rgSegment}
                  onChange={(e) => setRgSegment(e.target.value as typeof rgSegment)}
                  className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                >
                  <option value="FNO_OPT">F&amp;O Option</option>
                  <option value="FNO_FUT">F&amp;O Futures</option>
                  <option value="EQ_INTRADAY">Eq Intraday</option>
                  <option value="EQ_DELIVERY">Eq Delivery</option>
                </select>
                <select
                  value={rgSide}
                  onChange={(e) => setRgSide(e.target.value as 'BUY' | 'SELL')}
                  className="px-2 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                >
                  <option value="BUY">BUY</option>
                  <option value="SELL">SELL</option>
                </select>
                <input
                  type="number"
                  step="0.05"
                  value={rgEntry}
                  onChange={(e) => setRgEntry(e.target.value)}
                  placeholder="Entry"
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                />
                <input
                  type="number"
                  step="0.05"
                  value={rgSl}
                  onChange={(e) => setRgSl(e.target.value)}
                  placeholder="Stop Loss"
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                />
                <input
                  type="number"
                  step="0.05"
                  value={rgTarget}
                  onChange={(e) => setRgTarget(e.target.value)}
                  placeholder="Target"
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                />
                <input
                  type="number"
                  value={rgQty}
                  onChange={(e) => setRgQty(e.target.value)}
                  placeholder="Qty"
                  className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 font-mono"
                />
                <button
                  type="button"
                  disabled={rgLoading}
                  onClick={() => void runRiskGateCheck()}
                  className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold disabled:opacity-50"
                >
                  {rgLoading ? '...' : 'Check Gate'}
                </button>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <label className="inline-flex items-center gap-1.5 text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={rgFnoBan}
                    onChange={(e) => setRgFnoBan(e.target.checked)}
                    className="rounded"
                  />
                  <span>In F&amp;O Ban List (&gt;95% MWPL)</span>
                </label>
                {rgResult && (
                  <div className="flex flex-wrap items-center gap-3 font-mono">
                    <span
                      className={`px-2 py-0.5 rounded font-bold ${
                        rgResult.verdict === 'PASS'
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                          : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {rgResult.verdict}
                    </span>
                    <span>Gross RR: {rgResult.grossRR}</span>
                    <span>Net RR: {rgResult.netRR}</span>
                    <span>Breakeven: ₹{rgResult.taxBreakevenPrice}</span>
                    <span>Charges: ₹{rgResult.chargesAtTarget.totalCharges} (STT ₹{rgResult.chargesAtTarget.stt})</span>
                    {rgResult.blocks.length > 0 && (
                      <span className="text-rose-600 dark:text-rose-400 font-sans font-semibold">
                        Block: {rgResult.blocks.join(' · ')}
                      </span>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {auditExpanded && (
            <div className="p-3.5 space-y-3">
              {/* 2 Lean Strategy Health Cards */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {auditReport.strategyStats.map((st) => (
                  <div
                    key={st.strategyId}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-900/40 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-slate-900 dark:text-white truncate">
                        {st.strategyName}
                      </span>
                      <span
                        className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold shrink-0 ${
                          st.status === 'HEALTHY'
                            ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                            : st.status === 'NEEDS_TUNING'
                            ? 'bg-amber-500/15 text-amber-600 dark:text-amber-400'
                            : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {st.status}
                      </span>
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 flex flex-wrap gap-x-3 gap-y-0.5">
                      <span>Win: {st.winRatePct}%</span>
                      <span>SL: {st.slRatePct}%</span>
                      <span>AvgR: {st.avgR}R</span>
                      <span>Open: {st.openCount}</span>
                    </div>
                    <div className="text-[11px] text-slate-600 dark:text-slate-300 leading-snug">
                      {st.diagnosis}
                    </div>
                  </div>
                ))}
              </div>

              {/* Pending Fixes + Recently Blocked Bad Trades */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
                {auditReport.proposedFixes.some((f) => !f.alreadyApplied) && (
                  <div className="p-2.5 rounded-lg border border-amber-500/30 bg-amber-500/5 space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-amber-600 dark:text-amber-400 flex items-center gap-1">
                      <Wrench size={11} />
                      <span>Recommended Strategy Fixes (1-Click Apply)</span>
                    </div>
                    <div className="space-y-1.5">
                      {auditReport.proposedFixes
                        .filter((f) => !f.alreadyApplied)
                        .map((f) => (
                          <div key={f.id} className="flex items-start justify-between gap-2 text-[11px]">
                            <div className="min-w-0">
                              <div className="font-semibold text-slate-800 dark:text-slate-100">{f.title}</div>
                              <div className="text-[10px] text-slate-500 dark:text-slate-400">{f.description}</div>
                            </div>
                            <button
                              type="button"
                              disabled={applyingFixId !== null}
                              onClick={() => void applyStrategyFix(f.id)}
                              className="px-2 py-1 rounded bg-amber-600 hover:bg-amber-500 text-white text-[10px] font-semibold shrink-0 disabled:opacity-50"
                            >
                              {applyingFixId === f.id ? '...' : 'Apply'}
                            </button>
                          </div>
                        ))}
                    </div>
                  </div>
                )}

                {auditReport.blockedHistory.length > 0 && (
                  <div className="p-2.5 rounded-lg border border-rose-500/30 bg-rose-500/5 space-y-1.5">
                    <div className="text-[10px] font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400 flex items-center gap-1">
                      <Ban size={11} />
                      <span>Wrong Trades Automatically Blocked ({auditReport.blockedHistory.length})</span>
                    </div>
                    <div className="space-y-1 max-h-24 overflow-y-auto custom-scrollbar">
                      {auditReport.blockedHistory.slice(0, 6).map((b) => (
                        <div key={b.id} className="text-[10px] font-mono text-slate-700 dark:text-slate-300">
                          <span className="text-rose-500 font-bold">[{b.time}] {b.side} {b.shortCode}</span>{' '}
                          <span className="text-slate-500">({b.strategy})</span>: {b.reasons.join(' · ')}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Active Signal PASS / BLOCK Verdicts */}
              {auditReport.signalVerdicts.length > 0 && (
                <div className="p-2.5 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-900/30 space-y-1.5">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    Active Signal Guard Verdicts (PASS vs BLOCKED by Skill Rules)
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto custom-scrollbar">
                    {auditReport.signalVerdicts.slice(0, 10).map((sv) => (
                      <div
                        key={sv.id}
                        className="px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-950 flex items-start justify-between gap-2 text-[10px] font-mono"
                      >
                        <div className="min-w-0">
                          <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                            {sv.side} {sv.shortCode} ({sv.timeframe}) · {sv.strategy}
                          </div>
                          <div className="text-slate-500 truncate">
                            Entry {sv.entry} | SL {sv.stopLoss} | NetRR {sv.netRR}
                            {sv.reasons.length > 0 ? ` · ${sv.reasons[0]}` : ''}
                          </div>
                        </div>
                        <span
                          className={`px-1.5 py-0.5 rounded font-bold shrink-0 ${
                            sv.verdict === 'PASS'
                              ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                              : 'bg-rose-500/15 text-rose-600 dark:text-rose-400'
                          }`}
                        >
                          {sv.verdict}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Main Two-Column Arena: AI Chat Left + Live Multi-Market News Wire Right */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-stretch">
        {/* Chat Column */}
        <section
          onDragOver={(e) => {
            e.preventDefault();
            setIsDraggingMedia(true);
          }}
          onDragLeave={() => setIsDraggingMedia(false)}
          onDrop={(e) => {
            e.preventDefault();
            setIsDraggingMedia(false);
            if (e.dataTransfer?.files?.length) {
              void uploadFilesToAgent(e.dataTransfer.files);
            }
          }}
          className={`xl:col-span-8 rounded-xl border bg-white dark:bg-slate-950 flex flex-col h-[calc(100vh-290px)] min-h-[540px] shadow-sm overflow-hidden transition-colors ${
            isDraggingMedia
              ? 'border-indigo-500 ring-2 ring-indigo-500/30'
              : 'border-slate-200 dark:border-slate-800'
          }`}
        >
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
                      <div className="space-y-2">
                        {msg.attachments && msg.attachments.length > 0 && (
                          <div className="flex flex-wrap gap-2">
                            {msg.attachments.map((att) =>
                              att.kind === 'video' ? (
                                <video
                                  key={att.id}
                                  src={att.localObjectUrl || att.previewUrl}
                                  controls
                                  className="max-w-[260px] max-h-[160px] rounded-lg border border-white/25 bg-black"
                                />
                              ) : (
                                <img
                                  key={att.id}
                                  src={att.localObjectUrl || att.previewUrl}
                                  alt={att.name}
                                  className="max-w-[240px] max-h-[170px] rounded-lg border border-white/25 object-cover bg-slate-900"
                                />
                              )
                            )}
                          </div>
                        )}
                        <div className="whitespace-pre-wrap font-medium">{msg.text}</div>
                      </div>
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
                          {msg.contextSummary.rssHeadlinesCount ?? 0} Headlines
                          {msg.contextSummary.fiiDiiSynced ? ' · FII/DII F&O' : ''}
                          {msg.contextSummary.mediaAnalyzedCount ? ` · ${msg.contextSummary.mediaAnalyzedCount} Media` : ''}
                          {msg.contextSummary.searchGrounded ? ' · Web Search' : ''}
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
                <span>Live Market Data, Strategy Audit, Uploaded Media aur Breaking News scan ho rahi hai...</span>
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

          {/* Pending Image / Video Preview Bar */}
          {(pendingMedia.length > 0 || uploadingMedia) && (
            <div className="px-3 sm:px-4 pt-2.5 pb-1 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 flex flex-wrap items-center gap-2.5">
              {pendingMedia.map((att) => (
                <div
                  key={att.id}
                  className="relative group rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 p-1 flex items-center gap-2 pr-7"
                >
                  {att.kind === 'video' ? (
                    <video
                      src={att.localObjectUrl || att.previewUrl}
                      muted
                      className="w-12 h-10 rounded object-cover bg-black shrink-0"
                    />
                  ) : (
                    <img
                      src={att.localObjectUrl || att.previewUrl}
                      alt={att.name}
                      className="w-12 h-10 rounded object-cover bg-slate-900 shrink-0"
                    />
                  )}
                  <div className="min-w-0 max-w-[140px]">
                    <div className="text-[11px] font-semibold text-slate-800 dark:text-slate-100 truncate flex items-center gap-1">
                      {att.kind === 'video' && <Film size={11} className="text-indigo-500 shrink-0" />}
                      <span className="truncate">{att.name}</span>
                    </div>
                    <div className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                      {formatBytes(att.sizeBytes)} · Uploaded
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (att.localObjectUrl) URL.revokeObjectURL(att.localObjectUrl);
                      setPendingMedia((prev) => prev.filter((x) => x.id !== att.id));
                    }}
                    className="absolute top-1 right-1 p-0.5 rounded-full bg-slate-200 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-rose-500 hover:text-white transition-colors"
                    title="Remove file"
                  >
                    <X size={11} />
                  </button>
                </div>
              ))}
              {uploadingMedia && (
                <div className="flex items-center gap-1.5 text-xs text-indigo-600 dark:text-indigo-400 font-medium px-2 py-1">
                  <Loader2 size={14} className="animate-spin" />
                  <span>Uploading image/video to AI...</span>
                </div>
              )}
            </div>
          )}

          {/* Input Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage(input);
            }}
            className="p-3 sm:p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*,video/*"
              multiple
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) {
                  void uploadFilesToAgent(e.target.files);
                  e.target.value = '';
                }
              }}
            />
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={isSending || uploadingMedia}
                onClick={() => fileInputRef.current?.click()}
                className="px-3 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:border-indigo-500 hover:text-indigo-600 dark:hover:text-indigo-400 text-xs font-semibold flex items-center gap-1.5 disabled:opacity-40 transition-colors shrink-0"
                title="Upload Chart Images or Trading Videos (Max 60 MB)"
              >
                <ImagePlus size={16} />
                <span className="hidden md:inline">Image / Video</span>
              </button>
              <input
                type="text"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onPaste={(e) => {
                  const files = e.clipboardData?.files;
                  if (files && files.length > 0) {
                    e.preventDefault();
                    void uploadFilesToAgent(files);
                  }
                }}
                placeholder="Strategy check, trade block reason, news puchiye ya chart image/video upload karein..."
                className="flex-1 px-4 py-2.5 rounded-xl bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 text-sm text-slate-900 dark:text-white focus:outline-none focus:border-indigo-500"
              />
              <button
                type="submit"
                disabled={(!input.trim() && pendingMedia.length === 0) || isSending || uploadingMedia}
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
            {/* Institutional FII/DII Cash & F&O (NSE/Sensibull) + Moneycontrol Nifty Breadth */}
            {institutionalDesk && (institutionalDesk.cash?.fii || fiiFno || institutionalDesk.moneycontrol?.nifty50) && (
              <div className="p-3.5 bg-indigo-50/40 dark:bg-indigo-950/20 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-[10px] font-bold uppercase tracking-wider text-indigo-700 dark:text-indigo-300">
                    FII/DII Cash &amp; F&amp;O OI (NSE / Sensibull)
                  </div>
                  <span
                    className={`px-1.5 py-0.5 rounded text-[10px] font-mono font-bold ${
                      institutionalDesk.fnoBias.includes('BULLISH')
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                        : institutionalDesk.fnoBias.includes('BEARISH')
                        ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                        : 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                    }`}
                  >
                    {institutionalDesk.fnoBias.replace('_', ' ')}
                  </span>
                </div>

                {(institutionalDesk.cash?.fii || institutionalDesk.cash?.dii) && (
                  <div className="grid grid-cols-2 gap-1.5 text-[11px]">
                    <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-[10px] text-slate-400 font-mono">
                        FII Cash ({institutionalDesk.cashDate || 'Latest'})
                      </div>
                      <div
                        className={`font-mono font-bold ${
                          (institutionalDesk.cash.fii?.netCr ?? 0) >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {(institutionalDesk.cash.fii?.netCr ?? 0) >= 0 ? '+' : ''}
                        ₹{institutionalDesk.cash.fii?.netCr ?? 0} Cr
                      </div>
                    </div>
                    <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <div className="text-[10px] text-slate-400 font-mono">
                        DII Cash ({institutionalDesk.cashDate || 'Latest'})
                      </div>
                      <div
                        className={`font-mono font-bold ${
                          (institutionalDesk.cash.dii?.netCr ?? 0) >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        }`}
                      >
                        {(institutionalDesk.cash.dii?.netCr ?? 0) >= 0 ? '+' : ''}
                        ₹{institutionalDesk.cash.dii?.netCr ?? 0} Cr
                      </div>
                    </div>
                  </div>
                )}

                {fiiFno && (
                  <div className="px-2.5 py-2 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
                      <span>FII F&amp;O ({institutionalDesk.fnoDate || 'Latest'})</span>
                      <span className="font-bold text-slate-700 dark:text-slate-200">
                        {fiiFno.futIdxLongPct}% Long
                      </span>
                    </div>
                    <div className="grid grid-cols-3 gap-1 font-mono text-[10px]">
                      <div>
                        <div className="text-slate-400">Idx Fut</div>
                        <div className={fiiFno.futIdxNet >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold'}>
                          {fiiFno.futIdxNet >= 0 ? '+' : ''}{fiiFno.futIdxNet.toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Call Net</div>
                        <div className={fiiFno.optIdxCallNet >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold'}>
                          {fiiFno.optIdxCallNet >= 0 ? '+' : ''}{fiiFno.optIdxCallNet.toLocaleString('en-IN')}
                        </div>
                      </div>
                      <div>
                        <div className="text-slate-400">Put Net</div>
                        <div className={fiiFno.optIdxPutNet >= 0 ? 'text-emerald-600 dark:text-emerald-400 font-bold' : 'text-rose-600 dark:text-rose-400 font-bold'}>
                          {fiiFno.optIdxPutNet >= 0 ? '+' : ''}{fiiFno.optIdxPutNet.toLocaleString('en-IN')}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {institutionalDesk.moneycontrol?.nifty50 && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-950 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2 text-[10px] font-mono">
                    <div>
                      <span className="font-bold text-slate-800 dark:text-slate-100">
                        Nifty {institutionalDesk.moneycontrol.nifty50.price}
                      </span>{' '}
                      <span className={institutionalDesk.moneycontrol.nifty50.changePercent >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400'}>
                        ({institutionalDesk.moneycontrol.nifty50.changePercent >= 0 ? '+' : ''}{institutionalDesk.moneycontrol.nifty50.changePercent}%)
                      </span>
                    </div>
                    <div className="text-slate-500 dark:text-slate-400">
                      MC Breadth: <span className="text-emerald-600 dark:text-emerald-400 font-bold">{institutionalDesk.moneycontrol.nifty50.advances}A</span> / <span className="text-rose-600 dark:text-rose-400 font-bold">{institutionalDesk.moneycontrol.nifty50.declines}D</span>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  disabled={isSending}
                  onClick={() =>
                    sendMessage(
                      'FII/DII Cash + F&O Participant OI (Sensibull/NSE data), Nifty/BankNifty Moneycontrol breadth, aur Moneycontrol/Investing.com/Yahoo Finance ki latest news padhkar kal/aaj ke liye exact Nifty & BankNifty Call/Put plan batao.',
                      'INDIA'
                    )
                  }
                  className="w-full py-1.5 px-2.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white text-[11px] font-semibold flex items-center justify-center gap-1.5 disabled:opacity-40 transition-colors"
                >
                  <Sparkles size={12} />
                  <span>Decode Smart Money &amp; Nifty Plan</span>
                </button>
              </div>
            )}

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
