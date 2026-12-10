export interface GlobalLiveTick {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  decimals: number;
  source: string;
  isLive: boolean;
  timestamp: number;
  direction: 'UP' | 'DOWN' | 'FLAT';
}

type TickListener = (ticks: Record<string, GlobalLiveTick>) => void;

const DECIMALS_MAP: Record<string, number> = {
  BTCUSD: 2,
  SOLUSD: 2,
  'ETHUSDT.P': 2,
  'XAUUSDT.P': 2,
  'XAUTUSD.P': 2,
  XAGUSD: 3,
  US30: 2,
  DXY: 3,
  NZDUSD: 5,
  USDJPY: 3,
  EURAUD: 5,
  EURNZD: 5,
  EURUSD: 5,
};

const BINANCE_STREAM_TO_SYMBOL: Record<string, string> = {
  BTCUSDT: 'BTCUSD',
  SOLUSDT: 'SOLUSD',
  ETHUSDT: 'ETHUSDT.P',
  XAUUSDT: 'XAUUSDT.P',
};

class GlobalLiveTickerService {
  private ticks: Record<string, GlobalLiveTick> = {};
  private listeners: Set<TickListener> = new Set();
  private pollTimer: number | null = null;
  private binanceWs: WebSocket | null = null;
  private bybitWs: WebSocket | null = null;
  private bybitPingTimer: number | null = null;
  private binanceReconnectTimer: number | null = null;
  private bybitReconnectTimer: number | null = null;
  private binanceRetryCount = 0;
  private bybitRetryCount = 0;
  private serverFetchInFlight = false;
  private started = false;
  private wsConnectedCount = 0;

  start() {
    if (this.started || typeof window === 'undefined') return;
    this.started = true;
    this.fetchServerTicks();
    this.pollTimer = window.setInterval(() => {
      if (typeof document === 'undefined' || document.visibilityState === 'visible') {
        this.fetchServerTicks();
      }
    }, 1500);
    this.connectBinanceWs();
    this.connectBybitWs();
  }

  refreshNow() {
    if (typeof window === 'undefined') return;
    this.fetchServerTicks();
    if (!this.binanceWs && this.listeners.size > 0) this.connectBinanceWs();
    if (!this.bybitWs && this.listeners.size > 0) this.connectBybitWs();
  }

  stopIfIdle() {
    if (this.listeners.size > 0) return;
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    if (this.bybitPingTimer !== null) {
      window.clearInterval(this.bybitPingTimer);
      this.bybitPingTimer = null;
    }
    if (this.binanceReconnectTimer !== null) {
      window.clearTimeout(this.binanceReconnectTimer);
      this.binanceReconnectTimer = null;
    }
    if (this.bybitReconnectTimer !== null) {
      window.clearTimeout(this.bybitReconnectTimer);
      this.bybitReconnectTimer = null;
    }
    try {
      this.binanceWs?.close();
    } catch {}
    try {
      this.bybitWs?.close();
    } catch {}
    this.binanceWs = null;
    this.bybitWs = null;
    this.wsConnectedCount = 0;
    this.started = false;
  }

  subscribe(fn: TickListener): () => void {
    this.listeners.add(fn);
    this.start();
    if (Object.keys(this.ticks).length > 0) {
      fn({ ...this.ticks });
    }
    return () => {
      this.listeners.delete(fn);
      if (this.listeners.size === 0) {
        this.stopIfIdle();
      }
    };
  }

  getSnapshot(): Record<string, GlobalLiveTick> {
    return { ...this.ticks };
  }

  getWsStatus(): { activeSockets: number } {
    return { activeSockets: this.wsConnectedCount };
  }

  private emit() {
    const snap = { ...this.ticks };
    this.listeners.forEach((fn) => {
      try {
        fn(snap);
      } catch {}
    });
  }

  private upsertTick(
    symbol: string,
    price: number,
    change: number,
    changePercent: number,
    source: string,
    isLive: boolean,
    timestamp = Date.now()
  ) {
    if (!Number.isFinite(price) || price <= 0) return;
    const dec = DECIMALS_MAP[symbol] ?? 2;
    const rounded = Number(price.toFixed(dec));
    const prev = this.ticks[symbol]?.price;
    const direction: 'UP' | 'DOWN' | 'FLAT' =
      prev !== undefined
        ? rounded > prev
          ? 'UP'
          : rounded < prev
          ? 'DOWN'
          : this.ticks[symbol]?.direction ?? 'FLAT'
        : 'FLAT';

    this.ticks[symbol] = {
      symbol,
      price: rounded,
      change: Number((Number.isFinite(change) ? change : 0).toFixed(dec)),
      changePercent: Number((Number.isFinite(changePercent) ? changePercent : 0).toFixed(2)),
      decimals: dec,
      source,
      isLive,
      timestamp,
      direction,
    };
  }

  private async fetchServerTicks() {
    if (this.serverFetchInFlight) return;
    this.serverFetchInFlight = true;
    try {
      const resp = await fetch(`/api/global/live-ticks?_t=${Date.now()}`, { cache: 'no-store' });
      if (!resp.ok) return;
      const json = (await resp.json()) as {
        ok?: boolean;
        ticks?: Record<
          string,
          { symbol: string; price: number; change: number; changePercent: number; source: string; isLive: boolean; timestamp: number }
        >;
      };
      if (!json?.ok || !json.ticks) return;
      let changed = false;
      for (const item of Object.values(json.ticks)) {
        const existing = this.ticks[item.symbol];
        // Do not overwrite sub-second WebSocket tick if WS updated within last 1.5s
        if (existing && existing.source.includes('_WS_') && Date.now() - existing.timestamp < 1500) {
          continue;
        }
        this.upsertTick(item.symbol, item.price, item.change, item.changePercent, item.source, item.isLive, item.timestamp);
        changed = true;
      }
      if (changed) this.emit();
    } catch {
      // Non-fatal; next 1.5s interval will retry
    } finally {
      this.serverFetchInFlight = false;
    }
  }

  private scheduleBinanceReconnect() {
    if (!this.started || this.listeners.size === 0 || this.binanceReconnectTimer !== null) return;
    const delay = Math.min(15000, 3000 + this.binanceRetryCount * 2000);
    this.binanceRetryCount += 1;
    this.binanceReconnectTimer = window.setTimeout(() => {
      this.binanceReconnectTimer = null;
      if (this.started && this.listeners.size > 0 && !this.binanceWs) {
        this.connectBinanceWs();
      }
    }, delay);
  }

  private scheduleBybitReconnect() {
    if (!this.started || this.listeners.size === 0 || this.bybitReconnectTimer !== null) return;
    const delay = Math.min(15000, 3000 + this.bybitRetryCount * 2000);
    this.bybitRetryCount += 1;
    this.bybitReconnectTimer = window.setTimeout(() => {
      this.bybitReconnectTimer = null;
      if (this.started && this.listeners.size > 0 && !this.bybitWs) {
        this.connectBybitWs();
      }
    }, delay);
  }

  private connectBinanceWs() {
    if (typeof WebSocket === 'undefined' || this.binanceWs) return;
    try {
      const ws = new WebSocket(
        'wss://fstream.binance.com/stream?streams=btcusdt@miniTicker/solusdt@miniTicker/ethusdt@miniTicker/xauusdt@miniTicker'
      );
      this.binanceWs = ws;
      ws.onopen = () => {
        this.binanceRetryCount = 0;
        this.wsConnectedCount = Math.min(2, this.wsConnectedCount + 1);
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as { data?: { s?: string; c?: string; o?: string; E?: number } };
          const d = msg?.data;
          if (!d?.s || !d.c) return;
          const mappedSym = BINANCE_STREAM_TO_SYMBOL[d.s.toUpperCase()];
          if (!mappedSym) return;
          const price = Number(d.c);
          const open24 = Number(d.o) || price;
          const chg = price - open24;
          const chgPct = open24 > 0 ? (chg / open24) * 100 : 0;
          this.upsertTick(mappedSym, price, chg, chgPct, 'BINANCE_WS_LIVE', true, d.E || Date.now());
          this.emit();
        } catch {}
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
      ws.onclose = () => {
        if (this.binanceWs === ws) {
          this.wsConnectedCount = Math.max(0, this.wsConnectedCount - 1);
          this.binanceWs = null;
          this.scheduleBinanceReconnect();
        }
      };
    } catch {
      this.scheduleBinanceReconnect();
    }
  }

  private connectBybitWs() {
    if (typeof WebSocket === 'undefined' || this.bybitWs) return;
    try {
      const ws = new WebSocket('wss://stream.bybit.com/v5/public/linear');
      this.bybitWs = ws;
      ws.onopen = () => {
        this.bybitRetryCount = 0;
        this.wsConnectedCount = Math.min(2, this.wsConnectedCount + 1);
        ws.send(JSON.stringify({ op: 'subscribe', args: ['tickers.XAUTUSDT'] }));
        if (this.bybitPingTimer !== null) window.clearInterval(this.bybitPingTimer);
        this.bybitPingTimer = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ op: 'ping' }));
          }
        }, 20000);
      };
      ws.onmessage = (evt) => {
        try {
          const msg = JSON.parse(String(evt.data)) as {
            topic?: string;
            ts?: number;
            data?: { lastPrice?: string; price24hPcnt?: string; prevPrice24h?: string };
          };
          if (msg.topic !== 'tickers.XAUTUSDT' || !msg.data?.lastPrice) return;
          const price = Number(msg.data.lastPrice);
          const existing = this.ticks['XAUTUSD.P'];
          const prev24 = Number(msg.data.prevPrice24h) || (existing ? existing.price - existing.change : price);
          const pct =
            msg.data.price24hPcnt !== undefined
              ? Number(msg.data.price24hPcnt) * 100
              : existing?.changePercent ?? 0;
          this.upsertTick('XAUTUSD.P', price, price - prev24, pct, 'BYBIT_WS_LIVE', true, msg.ts || Date.now());
          this.emit();
        } catch {}
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {}
      };
      ws.onclose = () => {
        if (this.bybitWs === ws) {
          this.wsConnectedCount = Math.max(0, this.wsConnectedCount - 1);
          if (this.bybitPingTimer !== null) {
            window.clearInterval(this.bybitPingTimer);
            this.bybitPingTimer = null;
          }
          this.bybitWs = null;
          this.scheduleBybitReconnect();
        }
      };
    } catch {
      this.scheduleBybitReconnect();
    }
  }
}

export const globalLiveTickerService = new GlobalLiveTickerService();
