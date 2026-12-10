const ALERT_SEEN_IDS_KEY = 'smc_mobile_alerted_trade_ids_v1';
const ALERT_PREFS_KEY = 'smc_mobile_alert_prefs_v1';

export interface MobileAlertPrefs {
  browserEnabled: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
  notifyOnOpen: boolean;
  notifyOnExit: boolean;
}

const DEFAULT_PREFS: MobileAlertPrefs = {
  browserEnabled: true,
  soundEnabled: true,
  vibrationEnabled: true,
  notifyOnOpen: true,
  notifyOnExit: true,
};

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null = null;
let sharedAudioCtx: AudioContext | null = null;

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
    if (!Ctx) return;
    if (!sharedAudioCtx) {
      sharedAudioCtx = new Ctx();
    }
    if (sharedAudioCtx.state === 'suspended') {
      sharedAudioCtx.resume().catch(() => {});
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
}

export async function fireMobileTradeNotification(
  payload: MobileTradeNotificationPayload
): Promise<{ osShown: boolean; soundPlayed: boolean; vibrated: boolean }> {
  const prefs = getMobileAlertPrefs();
  let soundPlayed = false;
  let vibrated = false;
  let osShown = false;

  if ((payload.playSound ?? prefs.soundEnabled)) {
    playTradeAlertChime(payload.kind ?? 'BUY');
    soundPlayed = true;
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

  return { osShown, soundPlayed, vibrated };
}

function vibrateSafe(pattern: number[]): void {
  if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    navigator.vibrate(pattern);
  }
}
