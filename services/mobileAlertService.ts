const ALERT_SEEN_IDS_KEY = 'smc_mobile_alerted_trade_ids_v1';
const ALERT_PREFS_KEY = 'smc_mobile_alert_prefs_v1';

export interface MobileAlertPrefs {
  browserEnabled: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  voiceEnabled: boolean;
  notifyOnOpen: boolean;
  notifyOnExit: boolean;
  notifyOnTrailing: boolean;
  notifyOnSignals: boolean;
}

const DEFAULT_PREFS: MobileAlertPrefs = {
  browserEnabled: true,
  soundEnabled: true,
  vibrationEnabled: true,
  voiceEnabled: true,
  notifyOnOpen: true,
  notifyOnExit: true,
  notifyOnTrailing: true,
  notifyOnSignals: true,
};

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let sharedAudioCtx: AudioContext | null = null;

// Queued Hindi Speech Synthesis state
interface SpeechQueueItem {
  text: string;
  rate: number;
  pitch: number;
}

const speechQueue: SpeechQueueItem[] = [];
let isSpeakingNow = false;
let speechSafetyTimer: ReturnType<typeof setTimeout> | null = null;
let delayedSpeechTimers: Array<ReturnType<typeof setTimeout>> = [];
let cachedVoices: SpeechSynthesisVoice[] = [];
let voicesHooked = false;

function refreshVoicesList(): SpeechSynthesisVoice[] {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    if (list && list.length > 0) {
      cachedVoices = list;
    }
    if (!voicesHooked && typeof window.speechSynthesis.addEventListener === 'function') {
      voicesHooked = true;
      window.speechSynthesis.addEventListener('voiceschanged', () => {
        try {
          const next = window.speechSynthesis.getVoices();
          if (next && next.length > 0) cachedVoices = next;
        } catch {}
      });
    }
  } catch {}
  return cachedVoices;
}

function pickBestHindiVoice(): SpeechSynthesisVoice | null {
  const voices = refreshVoicesList();
  if (voices.length === 0) return null;

  const hiInPreferred = voices.find((v) => {
    const lang = (v.lang || '').toLowerCase();
    const name = (v.name || '').toLowerCase();
    return (
      (lang === 'hi-in' || lang === 'hi_in') &&
      (name.includes('google') || name.includes('swara') || name.includes('madhur') || name.includes('natural'))
    );
  });
  if (hiInPreferred) return hiInPreferred;

  const hiInAny = voices.find((v) => {
    const lang = (v.lang || '').toLowerCase();
    return lang === 'hi-in' || lang === 'hi_in';
  });
  if (hiInAny) return hiInAny;

  const hiPrefix = voices.find((v) => (v.lang || '').toLowerCase().startsWith('hi'));
  if (hiPrefix) return hiPrefix;

  const nameHindi = voices.find((v) => (v.name || '').toLowerCase().includes('hindi') || (v.name || '').includes('हिन्दी'));
  if (nameHindi) return nameHindi;

  return null;
}

function clearSpeechSafetyTimer(): void {
  if (speechSafetyTimer) {
    clearTimeout(speechSafetyTimer);
    speechSafetyTimer = null;
  }
}

function pumpSpeechQueue(): void {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    speechQueue.length = 0;
    isSpeakingNow = false;
    return;
  }
  if (isSpeakingNow) return;
  const next = speechQueue.shift();
  if (!next) return;

  isSpeakingNow = true;
  clearSpeechSafetyTimer();

  try {
    const synth = window.speechSynthesis;
    if (synth.paused) synth.resume();

    const utt = new SpeechSynthesisUtterance(next.text);
    const voice = pickBestHindiVoice();
    if (voice) {
      utt.voice = voice;
      utt.lang = voice.lang || 'hi-IN';
    } else {
      utt.lang = 'hi-IN';
    }
    utt.rate = next.rate;
    utt.pitch = next.pitch;
    utt.volume = 1;

    const finish = () => {
      clearSpeechSafetyTimer();
      isSpeakingNow = false;
      setTimeout(pumpSpeechQueue, 120);
    };

    utt.onend = finish;
    utt.onerror = finish;

    // Safety fallback if browser drops onend callback
    speechSafetyTimer = setTimeout(() => {
      isSpeakingNow = false;
      pumpSpeechQueue();
    }, Math.min(20000, Math.max(7000, next.text.length * 130)));

    synth.speak(utt);
  } catch {
    clearSpeechSafetyTimer();
    isSpeakingNow = false;
    setTimeout(pumpSpeechQueue, 150);
  }
}

export function isHindiSpeechSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
}

export function stopHindiSpeech(): void {
  speechQueue.length = 0;
  clearSpeechSafetyTimer();
  for (const t of delayedSpeechTimers) clearTimeout(t);
  delayedSpeechTimers = [];
  isSpeakingNow = false;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {}
  }
}

export function speakHindiAlert(
  hindiText: string,
  options?: { delayMs?: number; interrupt?: boolean; rate?: number; pitch?: number }
): boolean {
  if (!isHindiSpeechSupported()) return false;
  const cleaned = (hindiText || '').replace(/\s+/g, ' ').trim();
  if (!cleaned) return false;

  const rate = options?.rate ?? 1.02;
  const pitch = options?.pitch ?? 1.0;
  const delayMs = options?.delayMs ?? 0;

  if (options?.interrupt) {
    stopHindiSpeech();
  }

  const enqueue = () => {
    if (speechQueue.length >= 6) {
      speechQueue.shift();
    }
    speechQueue.push({ text: cleaned, rate, pitch });
    pumpSpeechQueue();
  };

  if (delayMs > 0) {
    const t = setTimeout(enqueue, delayMs);
    delayedSpeechTimers.push(t);
    if (delayedSpeechTimers.length > 12) {
      delayedSpeechTimers = delayedSpeechTimers.slice(-12);
    }
  } else {
    enqueue();
  }
  return true;
}

const SYMBOL_HINDI_MAP: Array<[RegExp, string]> = [
  [/\bBANK\s*NIFTY\b|\bBANKNIFTY\b|\^NSEBANK/i, 'बैंक निफ्टी'],
  [/\bFIN\s*NIFTY\b|\bFINNIFTY\b/i, 'फिन निफ्टी'],
  [/\bMIDCPNIFTY\b|\bMIDCAP\s*NIFTY\b/i, 'मिडकैप निफ्टी'],
  [/\bNIFTY\s*50\b|\bNIFTY50\b|\bNIFTY\b|\^NSEI/i, 'निफ्टी फिफ्टी'],
  [/\bSENSEX\b|\^BSESN/i, 'सेंसेक्स'],
  [/\bXAUUSDT\.?P?\b|\bXAUTUSD\.?P?\b|\bXAUUSD\b|\bGOLD\b|GC=F/i, 'गोल्ड'],
  [/\bXAGUSDT\.?P?\b|\bXAGUSD\b|\bSILVER\b|SI=F/i, 'सिल्वर'],
  [/\bBTCUSDT\.?P?\b|\bBTCUSD\b|\bBITCOIN\b/i, 'बिटकॉइन'],
  [/\bETHUSDT\.?P?\b|\bETHUSD\b|\bETHEREUM\b/i, 'इथेरियम'],
  [/\bSOLUSDT\.?P?\b|\bSOLUSD\b|\bSOLANA\b/i, 'सोलाना'],
  [/\bUS30\b|\bDOW\b/i, 'डाउ जोन्स यूएस 30'],
  [/\bNAS100\b|\bUS100\b|\bNASDAQ\b/i, 'नैस्डैक 100'],
  [/\bEURAUD\b/i, 'यूरो ऑडी'],
  [/\bEURNZD\b/i, 'यूरो एनज़ेडडी'],
  [/\bEURUSD\b/i, 'यूरो यूएसडी'],
  [/\bGBPUSD\b/i, 'जीबीपी यूएसडी'],
  [/\bUSDJPY\b/i, 'यूएसडी येन'],
  [/\bNZDUSD\b/i, 'एनज़ेडडी यूएसडी'],
  [/\bAUDUSD\b/i, 'ऑडी यूएसडी'],
  [/\bDXY\b|DX-Y/i, 'डॉलर इंडेक्स'],
  [/\bCRUDEOIL\b|\bUSOIL\b|\bWTI\b|CL=F/i, 'क्रूड ऑयल'],
  [/\bRELIANCE\b/i, 'रिलायंस'],
  [/\bHDFCBANK\b/i, 'एचडीएफसी बैंक'],
  [/\bICICIBANK\b/i, 'आईसीआईसीआई बैंक'],
  [/\bINFY\b/i, 'इंफोसिस'],
  [/\bTCS\b/i, 'टीसीएस'],
  [/\bSBIN\b/i, 'एसबीआई'],
  [/\bTATAMOTORS\b/i, 'टाटा मोटर्स'],
];

export function formatInstrumentHindi(raw?: string): string {
  const txt = (raw || '').replace(/\.NS$/i, '').trim();
  if (!txt) return 'इंस्ट्रूमेंट';

  // Detect Indian option pattern like "NIFTY 25900 CE", "BANKNIFTY 27MAR 54500 PE", "SENSEX 81200CE"
  const optMatch = txt.match(/^([A-Z0-9^_-]+(?:\s+50)?)\s+(?:\d{1,2}[A-Z]{3}\s+)?(\d{4,6})\s*(CE|PE)\b/i);
  if (optMatch) {
    const baseRaw = optMatch[1];
    const strike = optMatch[2];
    const optType = optMatch[3].toUpperCase() === 'CE' ? 'कॉल ऑप्शन' : 'पुट ऑप्शन';
    const baseHindi = mapBaseSymbolHindi(baseRaw);
    return `${baseHindi} ${strike} ${optType}`;
  }

  let out = mapBaseSymbolHindi(txt);
  if (/\bCE\b/i.test(out)) out = out.replace(/\bCE\b/gi, 'कॉल ऑप्शन');
  if (/\bPE\b/i.test(out)) out = out.replace(/\bPE\b/gi, 'पुट ऑप्शन');
  return out.replace(/USDT\.?P/gi, '').replace(/\s+/g, ' ').trim();
}

function mapBaseSymbolHindi(raw: string): string {
  for (const [rx, hindi] of SYMBOL_HINDI_MAP) {
    if (rx.test(raw)) return hindi;
  }
  return raw.replace(/USDT\.?P$/i, '').replace(/USD$/i, '');
}

export function formatStrategyHindi(strategyLabel?: string): string {
  const s = (strategyLabel || '').trim();
  if (!s) return '';
  if (/9[-_/\s]?21/i.test(s)) return '9-21 ईएमए रणनीति';
  if (/9[-_/\s]?50/i.test(s)) return '9-50 ईएमए रणनीति';
  if (/KATHY/i.test(s)) return 'कैथी लियन रणनीति';
  if (/NR4/i.test(s)) return 'एनआर-4 ब्रेकआउट रणनीति';
  if (/CSIF|CRT|SMC/i.test(s)) return 'सीआरटी एसएमसी रणनीति';
  return '';
}

export function formatPriceHindi(val?: number, currency?: 'INR' | 'USD'): string {
  if (val === undefined || val === null || !Number.isFinite(val) || val <= 0) return '';
  let numStr: string;
  if (val >= 1000) {
    numStr = String(Math.round(val * 10) / 10).replace(/\.0$/, '');
  } else if (val >= 10) {
    numStr = val.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1');
  } else {
    numStr = val.toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
  }
  return currency === 'INR' ? `${numStr} रुपये` : currency === 'USD' ? `${numStr} डॉलर` : numStr;
}

export function formatPnlHindi(pnlText?: string, defaultCurrency?: 'INR' | 'USD'): string {
  const raw = (pnlText || '').trim();
  if (!raw) return '';
  const isInr = raw.includes('₹') || defaultCurrency === 'INR';
  const isUsd = raw.includes('$') || defaultCurrency === 'USD';
  const cleanNum = raw.replace(/[₹$,+\s]/g, '').replace(/\([^)]*\)/g, '').trim();
  const num = Number(cleanNum);
  if (!Number.isFinite(num)) return '';
  const absStr = Math.abs(num) >= 100 ? String(Math.round(Math.abs(num))) : Math.abs(num).toFixed(2).replace(/\.00$/, '');
  const unit = isInr ? 'रुपये' : isUsd ? 'डॉलर' : '';
  return raw.startsWith('-') ? `${absStr} ${unit} का नुकसान` : `${absStr} ${unit} का मुनाफा`;
}

export interface HindiAlertSpeechInput {
  eventType: 'OPEN' | 'EXIT' | 'TRAIL' | 'SIGNAL_READY' | 'SYSTEM' | 'CUSTOM';
  symbol?: string;
  shortCode?: string;
  side?: 'BUY' | 'SELL';
  strategyLabel?: string;
  price?: number;
  stopLoss?: number;
  target?: number;
  pnlText?: string;
  status?: string;
  trailingStage?: string;
  currency?: 'INR' | 'USD';
  title?: string;
  body?: string;
  customHindiText?: string;
}

export function buildHindiAlertSpeech(input: HindiAlertSpeechInput): string {
  if (input.customHindiText?.trim()) return input.customHindiText.trim();

  const rawSym = input.shortCode || input.symbol || '';
  const instrHindi = formatInstrumentHindi(rawSym);
  const stratHindi = formatStrategyHindi(input.strategyLabel);
  const inferredCurrency: 'INR' | 'USD' | undefined =
    input.currency ??
    (/₹|NIFTY|SENSEX|CE\b|PE\b|NSE/i.test(`${rawSym} ${input.body || ''} ${input.pnlText || ''}`)
      ? 'INR'
      : /\$|USD|EUR|GBP|JPY|XAU|XAG|BTC|ETH|SOL|US30|FUT/i.test(`${rawSym} ${input.body || ''} ${input.pnlText || ''}`)
      ? 'USD'
      : undefined);

  const sideHindi = input.side === 'SELL' ? 'बिक्री' : 'खरीद';
  const stratPhrase = stratHindi ? ` ${stratHindi} पर` : '';

  if (input.eventType === 'OPEN') {
    const headline = `ध्यान दें! ${instrHindi} में${stratPhrase} नया ${sideHindi} ट्रेड खुला है।`;
    const details: string[] = [];
    const entryTxt = formatPriceHindi(input.price, inferredCurrency);
    const slTxt = formatPriceHindi(input.stopLoss, inferredCurrency);
    const tgtTxt = formatPriceHindi(input.target, inferredCurrency);
    if (entryTxt) details.push(`एंट्री प्राइस ${entryTxt}`);
    if (slTxt) details.push(`स्टॉप लॉस ${slTxt}`);
    if (tgtTxt) details.push(`और टारगेट ${tgtTxt}`);
    if (details.length === 0) return headline;
    return `${headline} ${details.join(', ').replace(/, और/, ' और')}।`;
  }

  if (input.eventType === 'TRAIL') {
    const stg = (input.trailingStage || '').toUpperCase();
    const slTxt = formatPriceHindi(input.stopLoss, inferredCurrency);
    if (stg === 'BREAKEVEN') {
      return `ट्रेलिंग अपडेट! ${instrHindi} मुनाफे में है, स्टॉप लॉस अब कॉस्ट पर ब्रेकइवन लॉक हो गया है${slTxt ? `, नया स्टॉप लॉस ${slTxt}` : ''}।`;
    }
    if (stg === 'RUNNER') {
      return `शानदार मूव! ${instrHindi} अब रनर स्टेज में है, स्टॉप लॉस सुरक्षित प्रॉफिट पर ट्रेल हो चुका है${slTxt ? `, नया स्टॉप लॉस ${slTxt}` : ''}।`;
    }
    return `ट्रेलिंग अपडेट! ${instrHindi} का स्टॉप लॉस आगे ट्रेल होकर मुनाफे में लॉक हो गया है${slTxt ? `, नया स्टॉप लॉस ${slTxt}` : ''}।`;
  }

  if (input.eventType === 'EXIT') {
    const combinedStatus = `${input.status || ''} ${input.title || ''}`.toUpperCase();
    const exitPriceTxt = formatPriceHindi(input.price, inferredCurrency);
    const pnlHindi = formatPnlHindi(input.pnlText, inferredCurrency);

    if (/TARGET|T1_2R|T2_3R/.test(combinedStatus)) {
      return `बधाई हो! ${instrHindi} में टारगेट हिट हो गया है${exitPriceTxt ? `, ${exitPriceTxt} पर ट्रेड बंद हुआ` : ''}${pnlHindi ? `, कुल ${pnlHindi}` : ''}।`;
    }
    if (/TRAIL/.test(combinedStatus)) {
      return `प्रॉफिट लॉक! ${instrHindi} में ट्रेलिंग स्टॉप लॉस हिट हुआ है${exitPriceTxt ? `, ${exitPriceTxt} पर ट्रेड बंद हुआ` : ''}${pnlHindi ? `, कुल ${pnlHindi}` : ''}।`;
    }
    if (/SQUARED/.test(combinedStatus)) {
      return `अपडेट! ${instrHindi} का ट्रेड स्क्वेयर ऑफ होकर बंद हो गया है${pnlHindi ? `, ${pnlHindi}` : ''}।`;
    }
    if (/SL_HIT|SL HIT|STOP/.test(combinedStatus)) {
      return `सावधान! ${instrHindi} में स्टॉप लॉस हिट हुआ है${exitPriceTxt ? `, ${exitPriceTxt} पर ट्रेड बंद हो गया` : ''}${pnlHindi ? `, ${pnlHindi}` : ''}।`;
    }
    return `अलर्ट! ${instrHindi} का ट्रेड बंद हो गया है${pnlHindi ? `, ${pnlHindi}` : ''}।`;
  }

  if (input.eventType === 'SIGNAL_READY') {
    return `नया सिग्नल तैयार है! ${instrHindi} में${stratPhrase} ${sideHindi} का सेटअप बन गया है।`;
  }

  if (input.title || input.body) {
    return inferHindiSpeechFromText(input.title || '', input.body || '');
  }
  return 'नया ट्रेडिंग अलर्ट प्राप्त हुआ है।';
}

export function inferHindiSpeechFromText(
  title: string,
  body: string,
  kind?: 'BUY' | 'SELL' | 'EXIT'
): string {
  const combined = `${title} ${body}`;
  const up = combined.toUpperCase();

  // Extract symbol after colon if standard format "NEW TRADE: BUY NIFTY 25900 CE"
  const afterColon = title.includes(':') ? title.split(':').slice(1).join(':').trim() : title;
  const side: 'BUY' | 'SELL' = /\bSELL\b|\bPE\b|\bBEARISH\b|\bSHORT\b/i.test(up)
    ? 'SELL'
    : 'BUY';
  const cleanSym = afterColon.replace(/^(BUY|SELL)\s+/i, '').trim();

  if (/TARGET HIT|T1|T2/i.test(up)) {
    return buildHindiAlertSpeech({ eventType: 'EXIT', shortCode: cleanSym, status: 'TARGET_HIT', title, body, side });
  }
  if (/TRAIL\s*SL/i.test(up)) {
    return buildHindiAlertSpeech({ eventType: 'EXIT', shortCode: cleanSym, status: 'TRAIL_SL_HIT', title, body, side });
  }
  if (/SL HIT|SL_HIT/i.test(up) || kind === 'EXIT') {
    return buildHindiAlertSpeech({ eventType: 'EXIT', shortCode: cleanSym, status: /SQUARED/i.test(up) ? 'SQUARED_OFF' : 'SL_HIT', title, body, side });
  }
  if (/NEW TRADE|NEW GLOBAL TRADE|AUTO PAPER/i.test(up)) {
    return buildHindiAlertSpeech({ eventType: 'OPEN', shortCode: cleanSym, side, title, body });
  }
  if (/ACTIVE|TEST/i.test(up)) {
    return 'अलर्ट सिस्टम चालू है! अब हर ट्रेड, ट्रेलिंग स्टॉप लॉस, टारगेट और नया सिग्नल हिंदी में बोलकर बताया जाएगा।';
  }
  return `${formatInstrumentHindi(cleanSym || title)} में नया अपडेट आया है।`;
}

export function getMobileAlertPrefs(): MobileAlertPrefs {
  try {
    const raw = localStorage.getItem(ALERT_PREFS_KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...JSON.parse(raw) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveMobileAlertPrefs(prefs: MobileAlertPrefs): void {
  try {
    localStorage.setItem(ALERT_PREFS_KEY, JSON.stringify(prefs));
  } catch {}
}

export function ensureAlertServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register('/sw.js', { scope: '/' })
      .then((reg) => {
        if (reg.waiting) reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        return reg;
      })
      .catch(() => null);
  }
  return swRegistrationPromise;
}

export function getBrowserNotificationPermission(): NotificationPermission | 'unsupported' {
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  return Notification.permission;
}

export async function requestMobileNotificationPermission(): Promise<NotificationPermission | 'unsupported'> {
  await ensureAlertServiceWorker();
  if (typeof window === 'undefined' || !('Notification' in window)) return 'unsupported';
  if (Notification.permission === 'granted') return 'granted';
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export function unlockMobileAudio(): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (Ctx) {
      if (!sharedAudioCtx) {
        sharedAudioCtx = new Ctx();
      }
      if (sharedAudioCtx.state === 'suspended') {
        sharedAudioCtx.resume().catch(() => {});
      }
    }
  } catch {}
  try {
    if ('speechSynthesis' in window) {
      refreshVoicesList();
      if (window.speechSynthesis.paused) {
        window.speechSynthesis.resume();
      }
    }
  } catch {}
}

export function playTradeAlertChime(kind: 'BUY' | 'SELL' | 'EXIT' = 'BUY'): void {
  if (typeof window === 'undefined') return;
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    if (!sharedAudioCtx) sharedAudioCtx = new Ctx();
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
    }
    const ctx = sharedAudioCtx;
    const now = ctx.currentTime;
    const tones =
      kind === 'BUY'
        ? [784, 1046.5, 1318.5]
        : kind === 'SELL'
        ? [659.25, 523.25, 784]
        : [880, 1174.66];

    tones.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, now + idx * 0.11);
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.22, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.11 + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.2);
    });
  } catch {}
}

export function readSeenAlertTradeKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(ALERT_SEEN_IDS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

export function saveSeenAlertTradeKeys(keys: Set<string>): void {
  try {
    localStorage.setItem(ALERT_SEEN_IDS_KEY, JSON.stringify(Array.from(keys).slice(-400)));
  } catch {}
}

export interface MobileTradeNotificationPayload {
  title: string;
  body: string;
  tag: string;
  kind?: 'BUY' | 'SELL' | 'EXIT';
  vibrate?: boolean;
  playSound?: boolean;
  speakVoice?: boolean;
  hindiText?: string;
  interruptVoice?: boolean;
}

export async function fireMobileTradeNotification(
  payload: MobileTradeNotificationPayload
): Promise<{ osShown: boolean; soundPlayed: boolean; vibrated: boolean; spoken: boolean }> {
  const prefs = getMobileAlertPrefs();
  let soundPlayed = false;
  let vibrated = false;
  let osShown = false;
  let spoken = false;

  if (payload.playSound ?? prefs.soundEnabled) {
    playTradeAlertChime(payload.kind ?? 'BUY');
    soundPlayed = true;
  }

  if (payload.speakVoice ?? prefs.voiceEnabled) {
    const textToSpeak =
      payload.hindiText?.trim() || inferHindiSpeechFromText(payload.title, payload.body, payload.kind);
    spoken = speakHindiAlert(textToSpeak, {
      delayMs: soundPlayed ? 480 : 0,
      interrupt: payload.interruptVoice,
    });
  }

  if ((payload.vibrate ?? prefs.vibrationEnabled) && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      vibrateSafe([240, 90, 240, 90, 240]);
      vibrated = true;
    } catch {}
  }

  if (prefs.browserEnabled && typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
    const options: NotificationOptions & { vibrate?: number[]; renotify?: boolean } = {
      body: payload.body,
      tag: payload.tag,
      icon: '/favicon.ico',
      badge: '/favicon.ico',
      requireInteraction: true,
      renotify: true,
      vibrate: [240, 90, 240, 90, 240],
    };

    try {
      const reg = await ensureAlertServiceWorker();
      if (reg && typeof reg.showNotification === 'function') {
        await reg.showNotification(payload.title, options);
        osShown = true;
      } else {
        new Notification(payload.title, options);
        osShown = true;
      }
    } catch {
      try {
        new Notification(payload.title, options);
        osShown = true;
      } catch {
        osShown = false;
      }
    }
  }

  return { osShown, soundPlayed, vibrated, spoken };
}

function vibrateSafe(pattern: number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}
