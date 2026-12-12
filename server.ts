import express, { type Request, type Response, type NextFunction } from 'express';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI, ThinkingLevel, type GenerateContentResponse } from '@google/genai';
import {
  GLOBAL_11_UNIVERSE,
  computeSmartTrailingSl,
  evaluateFusionTradeTick,
  getAnchorRisk,
  getCorrelationGroup,
  getInstrumentTickSize,
  getUsdDirectionalBias,
  hasRecentSlCooldown,
  isCryptoBetaSymbol,
  isUsdForexSymbol,
  roundToTick,
  type CoreEntryZoneModel,
  type FusionPaperTrade,
  type TrailingStage,
} from './services/csifFusionEngine.ts';
import {
  analyzeNr4BreakoutSetup,
  getNr4OptimalTimeframes,
  isNr4AutoEligible,
  type Nr4Signal,
} from './services/nr4BreakoutEngine.ts';
import {
  analyzeEma921Setup,
  getEma921OptimalTimeframes,
  isEma921AutoEligible,
  type Ema921Signal,
} from './services/ema921Engine.ts';
import {
  auditStrategiesAndSignals,
  evaluateDaemonPreTradeGuard,
  evaluateIndianRiskGate,
  INDIAN_DAY_TRADER_SKILL_PROMPT,
  type BlockedTradeRecord,
  type IndianSegment,
} from './services/indianDayTraderSkills.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DEFAULT_GEMINI_MODEL = 'gemini-4-hydrogen';
const FALLBACK_GEMINI_MODEL = 'gemini-3.5-flash-lite';
const ALLOWED_GEMINI_MODELS = new Set([
  'gemini-4-hydrogen',
  'gemini-3.5-flash-lite',
]);
const geminiCooldownUntil = new Map<string, number>();
let googleSearchQuotaCooldownUntil = 0;

const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY || process.env.API_KEY;
  if (!apiKey || !apiKey.trim()) {
    const err = new Error('GEMINI_API_KEY is not configured on the server.');
    (err as Error & { status?: number; code?: string }).status = 500;
    (err as Error & { status?: number; code?: string }).code = 'MISSING_API_KEY';
    throw err;
  }

  return new GoogleGenAI({
    apiKey: apiKey.trim(),
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isModelInCooldown(model: string): number {
  const until = geminiCooldownUntil.get(model) ?? 0;
  const remaining = Math.ceil((until - Date.now()) / 1000);
  if (remaining <= 0) {
    geminiCooldownUntil.delete(model);
    return 0;
  }
  return remaining;
}

function recordModelCooldownIf429(model: string, status: number, message: string) {
  if (status !== 429 && !message.includes('RESOURCE_EXHAUSTED')) return;
  const match = message.match(/retryDelay["']?\s*:\s*["']?(\d+)s/i);
  const parsedSec = match ? Number(match[1]) : 0;
  // Cap local memory cooldown at 15 minutes so a fresh key/reset recovers smoothly
  const cooldownSec = parsedSec > 0 ? Math.min(parsedSec, 900) : 300;
  geminiCooldownUntil.set(model, Date.now() + cooldownSec * 1000);
}

function extractErrorDetails(err: unknown): { status: number; message: string; code: string } {
  const anyErr = err as {
    status?: number;
    statusCode?: number;
    code?: string;
    message?: string;
    error?: { code?: number; status?: string; message?: string };
  };

  let status =
    typeof anyErr?.status === 'number'
      ? anyErr.status
      : typeof anyErr?.statusCode === 'number'
        ? anyErr.statusCode
        : typeof anyErr?.error?.code === 'number'
          ? anyErr.error.code
          : 500;

  let code =
    typeof anyErr?.code === 'string'
      ? anyErr.code
      : typeof anyErr?.error?.status === 'string'
        ? anyErr.error.status
        : 'GEMINI_API_ERROR';

  let message =
    anyErr?.error?.message ||
    anyErr?.message ||
    'An unexpected error occurred while calling the Gemini API.';

  // Unwrap embedded JSON error payload thrown by SDK if present
  if (message.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(message) as {
        error?: { code?: number; status?: string; message?: string };
      };
      if (parsed?.error) {
        if (typeof parsed.error.code === 'number') status = parsed.error.code;
        if (typeof parsed.error.status === 'string') code = parsed.error.status;
        if (typeof parsed.error.message === 'string') message = parsed.error.message;
      }
    } catch {}
  }

  if (status === 500 && (message.includes('"code":429') || message.includes('RESOURCE_EXHAUSTED'))) {
    status = 429;
    code = 'RESOURCE_EXHAUSTED';
  }
  if (status === 500 && (message.includes('"code":503') || message.includes('UNAVAILABLE'))) {
    status = 503;
    code = 'UNAVAILABLE';
  }

  return {
    status: status >= 400 && status <= 599 ? status : 500,
    message,
    code,
  };
}

function buildGenerateParams(body: Record<string, unknown>) {
  const rawContents = body.contents ?? body.prompt;
  const isValidString = typeof rawContents === 'string' && rawContents.trim().length > 0;
  const isValidObject =
    typeof rawContents === 'object' &&
    rawContents !== null &&
    (Array.isArray(rawContents) ? rawContents.length > 0 : Object.keys(rawContents).length > 0);

  if (!isValidString && !isValidObject) {
    const err = new Error('Request must include non-empty "contents" or "prompt".');
    (err as Error & { status?: number; code?: string }).status = 400;
    (err as Error & { status?: number; code?: string }).code = 'INVALID_REQUEST';
    throw err;
  }

  const requestedModel = typeof body.model === 'string' ? body.model.trim() : '';
  let model = ALLOWED_GEMINI_MODELS.has(requestedModel) ? requestedModel : DEFAULT_GEMINI_MODEL;
  if (model === DEFAULT_GEMINI_MODEL && isModelInCooldown(DEFAULT_GEMINI_MODEL) > 0 && isModelInCooldown(FALLBACK_GEMINI_MODEL) === 0) {
    model = FALLBACK_GEMINI_MODEL;
  }

  const config: Record<string, unknown> = {};
  if (typeof body.systemInstruction === 'string' && body.systemInstruction.trim().length > 0) {
    config.systemInstruction = body.systemInstruction.trim();
  }
  if (typeof body.responseMimeType === 'string' && body.responseMimeType.trim().length > 0) {
    config.responseMimeType = body.responseMimeType.trim();
  }
  if (body.responseSchema && typeof body.responseSchema === 'object') {
    config.responseSchema = body.responseSchema;
  }
  if (typeof body.maxOutputTokens === 'number' && Number.isFinite(body.maxOutputTokens) && body.maxOutputTokens > 0) {
    config.maxOutputTokens = Math.min(8192, Math.floor(body.maxOutputTokens));
  }

  return {
    model,
    contents: rawContents,
    ...(Object.keys(config).length > 0 ? { config } : {}),
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  // --- Server-Side Gemini API Routes ---
  app.post('/api/gemini/generate', async (req: Request, res: Response) => {
    let activeModel = DEFAULT_GEMINI_MODEL;
    try {
      const ai = getGeminiClient();
      const params = buildGenerateParams((req.body ?? {}) as Record<string, unknown>);
      activeModel = params.model;

      const cooldownRem = isModelInCooldown(activeModel);
      if (cooldownRem > 0) {
        res.status(429).json({
          error: `Gemini API quota exhausted for ${activeModel}. Retry in ${cooldownRem}s or select a billing-enabled key in Settings > Secrets.`,
          code: 'RESOURCE_EXHAUSTED',
          retryAfterSeconds: cooldownRem,
        });
        return;
      }

      try {
        const response: GenerateContentResponse = await ai.models.generateContent(params as never);
        res.json({
          text: response.text ?? '',
          model: params.model,
        });
        return;
      } catch (primaryErr) {
        const primary = extractErrorDetails(primaryErr);
        recordModelCooldownIf429(activeModel, primary.status, primary.message);

        // Try fallback model once on 429 or transient 503/5xx overload if primary was not already fallback
        if ((primary.status === 429 || primary.status === 503 || primary.status >= 500) && activeModel !== FALLBACK_GEMINI_MODEL && isModelInCooldown(FALLBACK_GEMINI_MODEL) === 0) {
          activeModel = FALLBACK_GEMINI_MODEL;
          const fallbackResponse: GenerateContentResponse = await ai.models.generateContent({
            ...params,
            model: FALLBACK_GEMINI_MODEL,
          } as never);
          res.json({
            text: fallbackResponse.text ?? '',
            model: FALLBACK_GEMINI_MODEL,
          });
          return;
        }
        throw primaryErr;
      }
    } catch (err) {
      const { status, message, code } = extractErrorDetails(err);
      recordModelCooldownIf429(activeModel, status, message);
      console.error('[Gemini Generate Error]', code, message);
      res.status(status).json({ error: message, code });
    }
  });

  app.post('/api/gemini/stream', async (req: Request, res: Response) => {
    let headersSent = false;
    let activeModel = DEFAULT_GEMINI_MODEL;
    try {
      const ai = getGeminiClient();
      const params = buildGenerateParams((req.body ?? {}) as Record<string, unknown>);
      activeModel = params.model;

      const cooldownRem = isModelInCooldown(activeModel);
      if (cooldownRem > 0) {
        res.status(429).json({
          error: `Gemini API quota exhausted for ${activeModel}. Retry in ${cooldownRem}s or select a billing-enabled key in Settings > Secrets.`,
          code: 'RESOURCE_EXHAUSTED',
          retryAfterSeconds: cooldownRem,
        });
        return;
      }

      let stream: AsyncIterable<GenerateContentResponse>;
      try {
        stream = await ai.models.generateContentStream(params as never);
      } catch (primaryErr) {
        const primary = extractErrorDetails(primaryErr);
        recordModelCooldownIf429(activeModel, primary.status, primary.message);
        if ((primary.status === 429 || primary.status === 503 || primary.status >= 500) && activeModel !== FALLBACK_GEMINI_MODEL && isModelInCooldown(FALLBACK_GEMINI_MODEL) === 0) {
          activeModel = FALLBACK_GEMINI_MODEL;
          stream = await ai.models.generateContentStream({ ...params, model: FALLBACK_GEMINI_MODEL } as never);
        } else {
          throw primaryErr;
        }
      }

      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.flushHeaders?.();
      headersSent = true;

      for await (const chunk of stream) {
        const c = chunk as GenerateContentResponse;
        if (c.text) {
          res.write(`data: ${JSON.stringify({ text: c.text })}\n\n`);
        }
      }

      res.write('data: [DONE]\n\n');
      res.end();
    } catch (err) {
      const { status, message, code } = extractErrorDetails(err);
      recordModelCooldownIf429(activeModel, status, message);
      console.error('[Gemini Stream Error]', code, message);
      if (!headersSent) {
        res.status(status).json({ error: message, code });
      } else {
        res.write(`data: ${JSON.stringify({ error: message, code })}\n\n`);
        res.end();
      }
    }
  });

  // --- Server-Side DhanHQ v2 Bridge Routes (CORS-free) ---
  const resolveDhanHeaders = (req: Request) => {
    const accessToken =
      (req.headers['access-token'] as string) ||
      (typeof req.body?.accessToken === 'string' ? req.body.accessToken : '') ||
      process.env.DHAN_ACCESS_TOKEN ||
      '';
    const clientId =
      (req.headers['client-id'] as string) ||
      (typeof req.body?.clientId === 'string' ? req.body.clientId : '') ||
      process.env.DHAN_CLIENT_ID ||
      '';
    return { accessToken: accessToken.trim(), clientId: clientId.trim() };
  };

  app.post('/api/dhan/profile', async (req: Request, res: Response) => {
    try {
      const { accessToken } = resolveDhanHeaders(req);
      if (!accessToken) {
        res.status(400).json({ error: 'Dhan Access Token is required.' });
        return;
      }
      const upstream = await fetch('https://api.dhan.co/v2/profile', {
        method: 'GET',
        headers: {
          'access-token': accessToken,
          Accept: 'application/json',
        },
      });
      const data = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Dhan profile request failed: ${message}` });
    }
  });

  app.post('/api/dhan/marketfeed', async (req: Request, res: Response) => {
    try {
      const { accessToken, clientId } = resolveDhanHeaders(req);
      if (!accessToken || !clientId) {
        res.status(400).json({ error: 'Dhan Client ID and Access Token are required.' });
        return;
      }
      const mode = req.body?.mode === 'ltp' ? 'ltp' : req.body?.mode === 'quote' ? 'quote' : 'ohlc';
      const instruments =
        req.body?.instruments && typeof req.body.instruments === 'object'
          ? req.body.instruments
          : { IDX_I: [13, 25, 27, 43, 51] };

      const upstream = await fetch(`https://api.dhan.co/v2/marketfeed/${mode}`, {
        method: 'POST',
        headers: {
          'access-token': accessToken,
          'client-id': clientId,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(instruments),
      });
      const data = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Dhan marketfeed request failed: ${message}` });
    }
  });

  app.post('/api/dhan/holdings', async (req: Request, res: Response) => {
    try {
      const { accessToken } = resolveDhanHeaders(req);
      if (!accessToken) {
        res.status(400).json({ error: 'Dhan Access Token is required.' });
        return;
      }
      const upstream = await fetch('https://api.dhan.co/v2/holdings', {
        method: 'GET',
        headers: {
          'access-token': accessToken,
          Accept: 'application/json',
        },
      });
      const data = await upstream.json().catch(() => ([]));
      res.status(upstream.status).json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Dhan holdings request failed: ${message}` });
    }
  });

  app.post('/api/dhan/positions', async (req: Request, res: Response) => {
    try {
      const { accessToken } = resolveDhanHeaders(req);
      if (!accessToken) {
        res.status(400).json({ error: 'Dhan Access Token is required.' });
        return;
      }
      const upstream = await fetch('https://api.dhan.co/v2/positions', {
        method: 'GET',
        headers: {
          'access-token': accessToken,
          Accept: 'application/json',
        },
      });
      const data = await upstream.json().catch(() => ([]));
      res.status(upstream.status).json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Dhan positions request failed: ${message}` });
    }
  });

  type DhanOptIdxContract = {
    securityId: string;
    underlying: string;
    strike: number;
    optionType: 'CE' | 'PE';
    expiryDate: string;
    lotSize: number;
  };
  let dhanFnoMasterCache: { fetchedAt: number; contracts: DhanOptIdxContract[] } | null = null;
  const DHAN_FNO_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

  const getDhanOptIdxContracts = async (): Promise<DhanOptIdxContract[]> => {
    if (dhanFnoMasterCache && Date.now() - dhanFnoMasterCache.fetchedAt < DHAN_FNO_CACHE_TTL_MS) {
      return dhanFnoMasterCache.contracts;
    }
    const resp = await fetch('https://api.dhan.co/v2/instrument/NSE_FNO', {
      headers: { Accept: 'text/csv,text/plain,*/*' },
    });
    if (!resp.ok) {
      throw new Error(`Dhan NSE_FNO master HTTP ${resp.status}`);
    }
    const csv = await resp.text();
    const lines = csv.split(/\r?\n/);
    if (lines.length < 2) return [];
    const header = lines[0].split(',').map((h) => h.trim().toUpperCase());
    const idxSecId = header.indexOf('SECURITY_ID');
    const idxInst = header.indexOf('INSTRUMENT');
    const idxUnderlying = header.indexOf('UNDERLYING_SYMBOL');
    const idxLot = header.indexOf('LOT_SIZE');
    const idxExpiry = header.indexOf('SM_EXPIRY_DATE');
    const idxStrike = header.indexOf('STRIKE_PRICE');
    const idxOpt = header.indexOf('OPTION_TYPE');
    if (idxSecId < 0 || idxInst < 0 || idxUnderlying < 0 || idxExpiry < 0 || idxStrike < 0 || idxOpt < 0) {
      return [];
    }
    const todayIst = getIstDateKey();
    const contracts: DhanOptIdxContract[] = [];
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i];
      if (!line || !line.includes('OPTIDX')) continue;
      const cols = line.split(',');
      if (cols[idxInst] !== 'OPTIDX') continue;
      const underlying = (cols[idxUnderlying] || '').trim().toUpperCase();
      if (underlying !== 'NIFTY' && underlying !== 'BANKNIFTY' && underlying !== 'FINNIFTY' && underlying !== 'MIDCPNIFTY') {
        continue;
      }
      const expiryDate = (cols[idxExpiry] || '').trim();
      if (!expiryDate || expiryDate < todayIst) continue;
      const optionType = (cols[idxOpt] || '').trim().toUpperCase();
      if (optionType !== 'CE' && optionType !== 'PE') continue;
      const strike = Math.round(Number(cols[idxStrike]));
      const securityId = (cols[idxSecId] || '').trim();
      const lotSize = Math.max(1, Math.round(Number(cols[idxLot]) || 1));
      if (!securityId || !Number.isFinite(strike)) continue;
      contracts.push({ securityId, underlying, strike, optionType, expiryDate, lotSize });
    }
    contracts.sort((a, b) => a.expiryDate.localeCompare(b.expiryDate));
    dhanFnoMasterCache = { fetchedAt: Date.now(), contracts };
    return contracts;
  };

  app.post('/api/dhan/orders', async (req: Request, res: Response) => {
    try {
      const { accessToken, clientId } = resolveDhanHeaders(req);
      if (!accessToken || !clientId) {
        res.status(400).json({ error: 'Dhan Client ID and Access Token are required.' });
        return;
      }
      const rawOrder = req.body?.order && typeof req.body.order === 'object' ? { ...req.body.order } : {};
      const orderPayload: Record<string, unknown> = {
        ...rawOrder,
        dhanClientId: clientId,
        validity: rawOrder.validity || 'DAY',
      };

      // Resolve Dhan securityId & exchangeSegment automatically for Algo option symbols (e.g. "NIFTY 25700 CE")
      if (!orderPayload.securityId && typeof rawOrder.tradingSymbol === 'string') {
        const match = rawOrder.tradingSymbol
          .trim()
          .toUpperCase()
          .match(/^(NIFTY|BANKNIFTY|FINNIFTY|MIDCPNIFTY)\s+(\d+)\s+(CE|PE)$/);
        if (match) {
          const [, underlying, strikeStr, optType] = match;
          const strikeNum = Number(strikeStr);
          const contracts = await getDhanOptIdxContracts();
          const matched = contracts.find(
            (c) => c.underlying === underlying && c.strike === strikeNum && c.optionType === optType
          );
          if (!matched) {
            res.status(400).json({
              error: `Could not resolve active Dhan NSE_FNO securityId for ${rawOrder.tradingSymbol}.`,
            });
            return;
          }
          orderPayload.securityId = matched.securityId;
          orderPayload.exchangeSegment = orderPayload.exchangeSegment || 'NSE_FNO';
          const reqQty = Number(orderPayload.quantity);
          if (!Number.isFinite(reqQty) || reqQty < matched.lotSize) {
            orderPayload.quantity = matched.lotSize;
          } else if (reqQty % matched.lotSize !== 0) {
            orderPayload.quantity = Math.max(matched.lotSize, Math.round(reqQty / matched.lotSize) * matched.lotSize);
          }
        }
      }

      if (!orderPayload.securityId) {
        res.status(400).json({ error: 'Dhan order requires a valid securityId or option tradingSymbol (e.g. NIFTY 25700 CE).' });
        return;
      }
      if (!orderPayload.exchangeSegment) {
        orderPayload.exchangeSegment = 'NSE_EQ';
      }

      const upstream = await fetch('https://api.dhan.co/v2/orders', {
        method: 'POST',
        headers: {
          'access-token': accessToken,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify(orderPayload),
      });
      const data = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Dhan order request failed: ${message}` });
    }
  });

  // --- Server-Side Claude Messages Bridge ---
  app.post('/api/claude/messages', async (req: Request, res: Response) => {
    try {
      const apiKey =
        (req.headers['x-api-key'] as string) ||
        process.env.ANTHROPIC_API_KEY ||
        '';
      if (!apiKey.trim()) {
        res.status(400).json({ error: 'Anthropic Claude API key is not configured.' });
        return;
      }
      const { model, max_tokens, system, messages } = req.body ?? {};
      if (!Array.isArray(messages) || messages.length === 0) {
        res.status(400).json({ error: 'messages array is required.' });
        return;
      }
      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': apiKey.trim(),
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: typeof model === 'string' && model ? model : 'claude-3-5-sonnet-20241022',
          max_tokens: typeof max_tokens === 'number' ? Math.min(4096, max_tokens) : 700,
          ...(typeof system === 'string' && system ? { system } : {}),
          messages,
        }),
      });
      const data = await upstream.json().catch(() => ({}));
      res.status(upstream.status).json(data);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: `Claude API request failed: ${message}` });
    }
  });

  // --- Dedicated Yahoo Finance Live Quotes Endpoint (v8/finance/chart) ---
  const YAHOO_QUOTE_SYMBOLS: Array<{ id: string; symbol: string; name: string }> = [
    { id: 'nifty', symbol: '^NSEI', name: 'NIFTY 50' },
    { id: 'bank_nifty', symbol: '^NSEBANK', name: 'BANK NIFTY' },
    { id: 'fin_nifty', symbol: 'NIFTY_FIN_SERVICE.NS', name: 'FIN NIFTY' },
    { id: 'sensex', symbol: '^BSESN', name: 'BSE SENSEX' },
    { id: 'midcap', symbol: '^NSEMDCP50', name: 'MIDCAP 50' },
    { id: 'next_50', symbol: '^NSMIDCP', name: 'NIFTY NEXT 50' },
    { id: 'bankex', symbol: 'BSE-BANK.BO', name: 'BSE BANKEX' },
    { id: 'nifty_it', symbol: '^CNXIT', name: 'NIFTY IT' },
    { id: 'nifty_auto', symbol: '^CNXAUTO', name: 'NIFTY AUTO' },
    { id: 'nifty_fmcg', symbol: '^CNXFMCG', name: 'NIFTY FMCG' },
    { id: 'nifty_pharma', symbol: '^CNXPHARMA', name: 'NIFTY PHARMA' },
    { id: 'nifty_metal', symbol: '^CNXMETAL', name: 'NIFTY METAL' },
    { id: 'crude', symbol: 'CL=F', name: 'CRUDE OIL' },
    { id: 'gold', symbol: 'GC=F', name: 'GOLD' },
  ];

  let yahooQuotesCache: { timestamp: number; quotes: Record<string, unknown> } | null = null;

  interface LiveQuoteRecord {
    id?: string;
    symbol?: string;
    name?: string;
    price: number;
    previousClose: number;
    change: number;
    changePercent: number;
    high: number;
    low: number;
    open: number;
    volume: number;
    marketTime: number;
    source: string;
  }

  const NSE_INDEX_NAME_TO_ID: Record<string, { id: string; symbol: string; name: string }> = {
    'NIFTY 50': { id: 'nifty', symbol: '^NSEI', name: 'NIFTY 50' },
    'NIFTY BANK': { id: 'bank_nifty', symbol: '^NSEBANK', name: 'BANK NIFTY' },
    'NIFTY FINANCIAL SERVICES': { id: 'fin_nifty', symbol: 'NIFTY_FIN_SERVICE.NS', name: 'FIN NIFTY' },
    'NIFTY MIDCAP 50': { id: 'midcap', symbol: '^NSEMDCP50', name: 'MIDCAP 50' },
    'NIFTY NEXT 50': { id: 'next_50', symbol: '^NSMIDCP', name: 'NIFTY NEXT 50' },
    'NIFTY IT': { id: 'nifty_it', symbol: '^CNXIT', name: 'NIFTY IT' },
    'NIFTY AUTO': { id: 'nifty_auto', symbol: '^CNXAUTO', name: 'NIFTY AUTO' },
    'NIFTY FMCG': { id: 'nifty_fmcg', symbol: '^CNXFMCG', name: 'NIFTY FMCG' },
    'NIFTY PHARMA': { id: 'nifty_pharma', symbol: '^CNXPHARMA', name: 'NIFTY PHARMA' },
    'NIFTY METAL': { id: 'nifty_metal', symbol: '^CNXMETAL', name: 'NIFTY METAL' },
    'NIFTY PSU BANK': { id: 'psu_bank', symbol: '^CNXPSUBANK', name: 'PSU BANK' },
  };

  async function fetchNseOfficialAllIndices(now: number): Promise<Record<string, LiveQuoteRecord>> {
    const out: Record<string, LiveQuoteRecord> = {};
    try {
      const resp = await fetch('https://www.nseindia.com/api/allIndices', {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://www.nseindia.com/market-data/live-market-indices',
        },
        signal: AbortSignal.timeout(3500),
      });
      if (!resp.ok) return out;
      const json = (await resp.json()) as {
        data?: Array<{
          index?: string;
          indexSymbol?: string;
          last?: number;
          variation?: number;
          percentChange?: number;
          open?: number;
          high?: number;
          low?: number;
          previousClose?: number;
        }>;
      };
      for (const row of json?.data || []) {
        const key = (row.index || row.indexSymbol || '').toUpperCase().trim();
        const meta = NSE_INDEX_NAME_TO_ID[key];
        if (!meta || typeof row.last !== 'number' || row.last <= 0) continue;
        const price = Number(row.last.toFixed(2));
        const prev = Number((row.previousClose ?? price - (row.variation ?? 0)).toFixed(2));
        const change = Number((row.variation ?? price - prev).toFixed(2));
        const changePercent = Number((row.percentChange ?? (prev > 0 ? (change / prev) * 100 : 0)).toFixed(2));
        const entry: LiveQuoteRecord = {
          id: meta.id,
          symbol: meta.symbol,
          name: meta.name,
          price,
          previousClose: prev,
          change,
          changePercent,
          high: Number((row.high ?? price).toFixed(2)),
          low: Number((row.low ?? price).toFixed(2)),
          open: Number((row.open ?? prev).toFixed(2)),
          volume: 0,
          marketTime: now,
          source: 'NSE_OFFICIAL_LIVE',
        };
        out[meta.id] = entry;
        out[meta.symbol] = entry;
      }
    } catch {
      // Ignore transient NSE outage and fall back cleanly
    }
    return out;
  }

  async function fetchMoneycontrolIndex(
    code: 'in%3BNSX' | 'in%3Bnbx' | 'in%3BSEN' | 'in%3Bcnxf',
    id: string,
    symbol: string,
    name: string,
    now: number
  ): Promise<LiveQuoteRecord | null> {
    try {
      const resp = await fetch(
        `https://priceapi.moneycontrol.com/pricefeed/notapplicable/inidicesindia/${code}`,
        {
          headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
          signal: AbortSignal.timeout(3500),
        }
      );
      if (!resp.ok) return null;
      const json = (await resp.json()) as {
        data?: {
          pricecurrent?: string;
          priceprevclose?: string;
          pricechange?: string;
          pricepercentchange?: string;
          OPEN?: string;
          HIGH?: string;
          LOW?: string;
        };
      };
      const d = json?.data;
      if (!d) return null;
      const price = Number(String(d.pricecurrent || '').replace(/,/g, ''));
      if (!Number.isFinite(price) || price <= 0) return null;
      const prev = Number(String(d.priceprevclose || '').replace(/,/g, '')) || price;
      const change = Number(String(d.pricechange || '').replace(/,/g, '')) || Number((price - prev).toFixed(2));
      const changePercent = Number(String(d.pricepercentchange || '').replace(/,/g, '')) || (prev > 0 ? Number(((change / prev) * 100).toFixed(2)) : 0);
      const high = Number(String(d.HIGH || '').replace(/,/g, '')) || price;
      const low = Number(String(d.LOW || '').replace(/,/g, '')) || price;
      const open = Number(String(d.OPEN || '').replace(/,/g, '')) || prev;
      return {
        id,
        symbol,
        name,
        price: Number(price.toFixed(2)),
        previousClose: Number(prev.toFixed(2)),
        change: Number(change.toFixed(2)),
        changePercent: Number(changePercent.toFixed(2)),
        high: Number(high.toFixed(2)),
        low: Number(low.toFixed(2)),
        open: Number(open.toFixed(2)),
        volume: 0,
        marketTime: now,
        source: 'MONEYCONTROL_LIVE',
      };
    } catch {
      return null;
    }
  }

  function yahooSymToTvTicker(sym: string): string | null {
    const fixed: Record<string, string> = {
      '^NSEI': 'NSE:NIFTY',
      '^NSEBANK': 'NSE:BANKNIFTY',
      'NIFTY_FIN_SERVICE.NS': 'NSE:CNXFINANCE',
      '^NSEMDCP50': 'NSE:NIFTY_MIDCAP_50',
      '^NSMIDCP': 'NSE:NIFTYJR',
      '^BSESN': 'BSE:SENSEX',
      '^CNXIT': 'NSE:CNXIT',
      '^CNXAUTO': 'NSE:CNXAUTO',
      '^CNXFMCG': 'NSE:CNXFMCG',
      '^CNXPHARMA': 'NSE:CNXPHARMA',
      '^CNXMETAL': 'NSE:CNXMETAL',
      '^CNXPSUBANK': 'NSE:CNXPSUBANK',
    };
    if (fixed[sym]) return fixed[sym];
    if (sym.endsWith('.NS')) return `NSE:${sym.replace(/\.NS$/i, '').replace(/&/g, '_')}`;
    if (sym.endsWith('.BO')) return `BSE:${sym.replace(/\.BO$/i, '')}`;
    return null;
  }

  async function fetchTradingViewIndiaBatch(symbols: string[], now: number): Promise<Record<string, LiveQuoteRecord>> {
    const out: Record<string, LiveQuoteRecord> = {};
    const tickerToSyms = new Map<string, string[]>();
    for (const s of symbols) {
      const tv = yahooSymToTvTicker(s);
      if (!tv) continue;
      tickerToSyms.set(tv, [...(tickerToSyms.get(tv) || []), s]);
    }
    const tickers = Array.from(tickerToSyms.keys());
    if (tickers.length === 0) return out;

    try {
      const resp = await fetch('https://scanner.tradingview.com/india/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'User-Agent': BROWSER_USER_AGENT },
        body: JSON.stringify({
          symbols: { tickers },
          columns: ['close', 'change', 'change_abs', 'high', 'low', 'open', 'volume'],
        }),
        signal: AbortSignal.timeout(4000),
      });
      if (!resp.ok) return out;
      const json = (await resp.json()) as { data?: Array<{ s?: string; d?: Array<number | null> }> };
      for (const row of json?.data || []) {
        const tv = row?.s;
        const d = row?.d;
        if (!tv || !Array.isArray(d)) continue;
        const price = Number(d[0] ?? 0);
        if (!Number.isFinite(price) || price <= 0) continue;
        const changePercent = Number(d[1] ?? 0);
        const change = Number(d[2] ?? 0);
        const high = Number(d[3] ?? price);
        const low = Number(d[4] ?? price);
        const open = Number(d[5] ?? price - change);
        const volume = Number(d[6] ?? 0);
        const prev = Number((price - change).toFixed(2));
        const syms = tickerToSyms.get(tv) || [];
        for (const sym of syms) {
          out[sym] = {
            symbol: sym,
            price: Number(price.toFixed(2)),
            previousClose: prev,
            change: Number(change.toFixed(2)),
            changePercent: Number(changePercent.toFixed(2)),
            high: Number(high.toFixed(2)),
            low: Number(low.toFixed(2)),
            open: Number(open.toFixed(2)),
            volume: Math.max(0, Math.round(volume)),
            marketTime: now,
            source: 'TRADINGVIEW_LIVE',
          };
        }
      }
    } catch {
      // Ignore and let Groww/Yahoo handle remaining
    }
    return out;
  }

  async function fetchGrowwLiveEquity(sym: string, now: number): Promise<LiveQuoteRecord | null> {
    if (!sym.endsWith('.NS')) return null;
    const bare = sym.replace(/\.NS$/i, '');
    try {
      const resp = await fetch(
        `https://groww.in/v1/api/stocks_data/v1/tr_live_prices/exchange/NSE/segment/CASH/${encodeURIComponent(bare)}/latest`,
        { headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' }, signal: AbortSignal.timeout(3500) }
      );
      if (!resp.ok) return null;
      const d = (await resp.json()) as {
        ltp?: number;
        close?: number;
        dayChange?: number;
        dayChangePerc?: number;
        high?: number;
        low?: number;
        open?: number;
        volume?: number;
      };
      const price = Number(d?.ltp ?? 0);
      if (!Number.isFinite(price) || price <= 0) return null;
      const prev = Number(d?.close ?? price - (d?.dayChange ?? 0));
      const change = Number((d?.dayChange ?? price - prev).toFixed(2));
      const changePercent = Number((d?.dayChangePerc ?? (prev > 0 ? (change / prev) * 100 : 0)).toFixed(2));
      return {
        symbol: sym,
        price: Number(price.toFixed(2)),
        previousClose: Number(prev.toFixed(2)),
        change,
        changePercent,
        high: Number((d?.high ?? price).toFixed(2)),
        low: Number((d?.low ?? price).toFixed(2)),
        open: Number((d?.open ?? prev).toFixed(2)),
        volume: Number(d?.volume ?? 0),
        marketTime: now,
        source: 'GROWW_LIVE',
      };
    } catch {
      return null;
    }
  }

  let yahooQuotesInFlight: Promise<Record<string, unknown>> | null = null;

  async function refreshYahooQuotesSnapshot(now: number): Promise<Record<string, unknown>> {
    if (yahooQuotesInFlight) return yahooQuotesInFlight;
    yahooQuotesInFlight = (async () => {
      const [nseRes, mcSensexRes, mcNiftyRes, tvRes] = await Promise.all([
        fetchNseOfficialAllIndices(now),
        fetchMoneycontrolIndex('in%3BSEN', 'sensex', '^BSESN', 'BSE SENSEX', now),
        fetchMoneycontrolIndex('in%3BNSX', 'nifty', '^NSEI', 'NIFTY 50', now),
        fetchTradingViewIndiaBatch(
          YAHOO_QUOTE_SYMBOLS.map((y) => y.symbol),
          now
        ),
      ]);

      const quotesMap: Record<string, unknown> = {};

      for (const item of YAHOO_QUOTE_SYMBOLS) {
        const nseQ = nseRes[item.id];
        if (nseQ) {
          quotesMap[item.id] = nseQ;
          continue;
        }
        if (item.id === 'sensex' && mcSensexRes) {
          quotesMap[item.id] = mcSensexRes;
          continue;
        }
        if (item.id === 'nifty' && mcNiftyRes) {
          quotesMap[item.id] = mcNiftyRes;
          continue;
        }
        const tvQ = tvRes[item.symbol];
        if (tvQ) {
          quotesMap[item.id] = { ...tvQ, id: item.id, name: item.name };
        }
      }

      const missingItems = YAHOO_QUOTE_SYMBOLS.filter((item) => !quotesMap[item.id]);
      if (missingItems.length > 0) {
        await Promise.allSettled(
          missingItems.map(async (item) => {
            for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
              try {
                const url = `https://${host}/v8/finance/chart/${encodeURIComponent(item.symbol)}?interval=1d&range=1d&_=${now}`;
                const resp = await fetch(url, {
                  headers: { 'User-Agent': BROWSER_USER_AGENT },
                  signal: AbortSignal.timeout(5500),
                });
                if (!resp.ok) continue;
                const data = (await resp.json()) as {
                  chart?: {
                    result?: Array<{
                      meta?: {
                        regularMarketPrice?: number;
                        chartPreviousClose?: number;
                        previousClose?: number;
                        regularMarketChange?: number;
                        regularMarketChangePercent?: number;
                        regularMarketDayHigh?: number;
                        regularMarketDayLow?: number;
                        regularMarketOpen?: number;
                        regularMarketVolume?: number;
                        regularMarketTime?: number;
                      };
                    }>;
                  };
                };
                const meta = data?.chart?.result?.[0]?.meta;
                if (!meta || typeof meta.regularMarketPrice !== 'number' || meta.regularMarketPrice <= 0) continue;
                const price = meta.regularMarketPrice;
                const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
                const change = meta.regularMarketChange ?? price - prev;
                const changePercent = meta.regularMarketChangePercent ?? (prev > 0 ? (change / prev) * 100 : 0);
                quotesMap[item.id] = {
                  id: item.id,
                  symbol: item.symbol,
                  name: item.name,
                  price: Number(price.toFixed(2)),
                  previousClose: Number(prev.toFixed(2)),
                  change: Number(change.toFixed(2)),
                  changePercent: Number(changePercent.toFixed(2)),
                  high: Number((meta.regularMarketDayHigh ?? price).toFixed(2)),
                  low: Number((meta.regularMarketDayLow ?? price).toFixed(2)),
                  open: Number((meta.regularMarketOpen ?? prev).toFixed(2)),
                  volume: meta.regularMarketVolume ?? 0,
                  marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : now,
                  source: 'YAHOO_FINANCE_LIVE',
                };
                return;
              } catch {
                // Try fallback Yahoo host
              }
            }
          })
        );
      }

      const mergedQuotes: Record<string, unknown> = {
        ...(yahooQuotesCache?.quotes || {}),
        ...quotesMap,
      };
      if (Object.keys(mergedQuotes).length > 0) {
        const isPartial = Object.keys(mergedQuotes).length < 12;
        yahooQuotesCache = {
          timestamp: isPartial ? Date.now() - 25_000 : Date.now(),
          quotes: mergedQuotes,
        };
      }
      return mergedQuotes;
    })().finally(() => {
      yahooQuotesInFlight = null;
    });
    return yahooQuotesInFlight;
  }

  app.get('/api/yahoo-quotes', async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');

    try {
      const now = Date.now();
      const force = req.query.force === '1' || req.query.force === 'true';
      if (!force && yahooQuotesCache) {
        const age = now - yahooQuotesCache.timestamp;
        if (age < 2000) {
          res.json({ status: 'MULTI_SITE_LIVE', cached: true, ...yahooQuotesCache });
          return;
        }
        if (age < 30000) {
          const freshOrTimeout = await Promise.race([
            refreshYahooQuotesSnapshot(now).catch(() => null),
            new Promise<null>((resolve) => setTimeout(() => resolve(null), 2600)),
          ]);
          if (freshOrTimeout && Object.keys(freshOrTimeout).length > 0) {
            res.json({ status: 'MULTI_SITE_LIVE', cached: false, timestamp: Date.now(), quotes: freshOrTimeout });
            return;
          }
          res.json({ status: 'MULTI_SITE_LIVE', cached: true, staleRefreshing: true, ...yahooQuotesCache });
          return;
        }
      }

      const quotesMap = await refreshYahooQuotesSnapshot(now);
      if (Object.keys(quotesMap).length === 0 && yahooQuotesCache) {
        res.json({ status: 'MULTI_SITE_LIVE', cached: true, ...yahooQuotesCache });
        return;
      }
      if (Object.keys(quotesMap).length === 0) {
        res.status(502).json({ status: 'ERROR', error: 'Unable to fetch live quotes from market websites.' });
        return;
      }

      res.json({ status: 'MULTI_SITE_LIVE', cached: false, timestamp: Date.now(), quotes: quotesMap });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ status: 'ERROR', error: message });
    }
  });

  // --- Live Option Chain Endpoint (DhanHQ v2 -> NSE India -> Graceful BS Fallback Signal) ---
  interface OptionSideData {
    ltp: number;
    change: number;
    oi: number;
    chgOi: number;
    iv: number;
    delta: number;
    theta: number;
    gamma: number;
    volume: number;
    buyQty: number;
    sellQty: number;
    lastTradeQty: number;
  }

  interface NormalizedOptionRow {
    strike: number;
    call: OptionSideData;
    put: OptionSideData;
  }

  interface OptionChainPayload {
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
    totalCallOiChange: number;
    totalPutOiChange: number;
    maxPain: number | null;
    maxCallOiStrike: number | null;
    maxPutOiStrike: number | null;
    timestamp: number;
    cached?: boolean;
    message?: string;
    rows: NormalizedOptionRow[];
  }

  interface OptionChainMeta {
    canonical: string;
    nseSymbol: string | null;
    growwSlug: string | null;
    dhanScrip: number;
    dhanSeg: string;
    altSeg?: string;
    step: number;
    isEquity?: boolean;
  }

  const OPTION_CHAIN_UNDERLYING_MAP: Record<string, OptionChainMeta> = {
    NIFTY: { canonical: 'NIFTY', nseSymbol: 'NIFTY', growwSlug: 'nifty', dhanScrip: 13, dhanSeg: 'IDX_I', step: 50 },
    'NIFTY 50': { canonical: 'NIFTY', nseSymbol: 'NIFTY', growwSlug: 'nifty', dhanScrip: 13, dhanSeg: 'IDX_I', step: 50 },
    NIFTY50: { canonical: 'NIFTY', nseSymbol: 'NIFTY', growwSlug: 'nifty', dhanScrip: 13, dhanSeg: 'IDX_I', step: 50 },
    '^NSEI': { canonical: 'NIFTY', nseSymbol: 'NIFTY', growwSlug: 'nifty', dhanScrip: 13, dhanSeg: 'IDX_I', step: 50 },
    BANKNIFTY: { canonical: 'BANKNIFTY', nseSymbol: 'BANKNIFTY', growwSlug: 'nifty-bank', dhanScrip: 25, dhanSeg: 'IDX_I', step: 100 },
    'BANK NIFTY': { canonical: 'BANKNIFTY', nseSymbol: 'BANKNIFTY', growwSlug: 'nifty-bank', dhanScrip: 25, dhanSeg: 'IDX_I', step: 100 },
    'NIFTY BANK': { canonical: 'BANKNIFTY', nseSymbol: 'BANKNIFTY', growwSlug: 'nifty-bank', dhanScrip: 25, dhanSeg: 'IDX_I', step: 100 },
    '^NSEBANK': { canonical: 'BANKNIFTY', nseSymbol: 'BANKNIFTY', growwSlug: 'nifty-bank', dhanScrip: 25, dhanSeg: 'IDX_I', step: 100 },
    FINNIFTY: { canonical: 'FINNIFTY', nseSymbol: 'FINNIFTY', growwSlug: 'nifty-financial-services', dhanScrip: 27, dhanSeg: 'IDX_I', step: 50 },
    'FIN NIFTY': { canonical: 'FINNIFTY', nseSymbol: 'FINNIFTY', growwSlug: 'nifty-financial-services', dhanScrip: 27, dhanSeg: 'IDX_I', step: 50 },
    'NIFTY FINANCIAL': { canonical: 'FINNIFTY', nseSymbol: 'FINNIFTY', growwSlug: 'nifty-financial-services', dhanScrip: 27, dhanSeg: 'IDX_I', step: 50 },
    NIFTY_FIN_SERVICE: { canonical: 'FINNIFTY', nseSymbol: 'FINNIFTY', growwSlug: 'nifty-financial-services', dhanScrip: 27, dhanSeg: 'IDX_I', step: 50 },
    'NIFTY_FIN_SERVICE.NS': { canonical: 'FINNIFTY', nseSymbol: 'FINNIFTY', growwSlug: 'nifty-financial-services', dhanScrip: 27, dhanSeg: 'IDX_I', step: 50 },
    MIDCPNIFTY: { canonical: 'MIDCPNIFTY', nseSymbol: 'MIDCPNIFTY', growwSlug: 'nifty-midcap-select', dhanScrip: 43, dhanSeg: 'IDX_I', step: 25 },
    'MIDCAP 50': { canonical: 'MIDCPNIFTY', nseSymbol: 'MIDCPNIFTY', growwSlug: 'nifty-midcap-select', dhanScrip: 43, dhanSeg: 'IDX_I', step: 25 },
    'NIFTY MIDCAP': { canonical: 'MIDCPNIFTY', nseSymbol: 'MIDCPNIFTY', growwSlug: 'nifty-midcap-select', dhanScrip: 43, dhanSeg: 'IDX_I', step: 25 },
    '^NSEMDCP50': { canonical: 'MIDCPNIFTY', nseSymbol: 'MIDCPNIFTY', growwSlug: 'nifty-midcap-select', dhanScrip: 43, dhanSeg: 'IDX_I', step: 25 },
    SENSEX: { canonical: 'SENSEX', nseSymbol: null, growwSlug: 'sp-bse-sensex', dhanScrip: 51, dhanSeg: 'IDX_I', altSeg: 'IDX_B', step: 100 },
    'BSE SENSEX': { canonical: 'SENSEX', nseSymbol: null, growwSlug: 'sp-bse-sensex', dhanScrip: 51, dhanSeg: 'IDX_I', altSeg: 'IDX_B', step: 100 },
    '^BSESN': { canonical: 'SENSEX', nseSymbol: null, growwSlug: 'sp-bse-sensex', dhanScrip: 51, dhanSeg: 'IDX_I', altSeg: 'IDX_B', step: 100 },
    BANKEX: { canonical: 'BANKEX', nseSymbol: null, growwSlug: null, dhanScrip: 52, dhanSeg: 'IDX_B', altSeg: 'IDX_I', step: 100 },
    'BSE-BANK.BO': { canonical: 'BANKEX', nseSymbol: null, growwSlug: null, dhanScrip: 52, dhanSeg: 'IDX_B', altSeg: 'IDX_I', step: 100 },
  };

  const optionChainCache = new Map<string, { timestamp: number; payload: OptionChainPayload }>();
  const equitySlugCache = new Map<string, string | null>([
    ['RELIANCE', 'reliance-industries-ltd'],
    ['TCS', 'tata-consultancy-services-ltd'],
    ['HDFCBANK', 'hdfc-bank-ltd'],
    ['ICICIBANK', 'icici-bank-ltd'],
    ['INFY', 'infosys-ltd'],
    ['SBIN', 'state-bank-of-india'],
    ['BHARTIARTL', 'bharti-airtel-ltd'],
    ['ITC', 'itc-ltd'],
    ['LT', 'larsen-toubro-ltd'],
    ['AXISBANK', 'axis-bank-ltd'],
    ['KOTAKBANK', 'kotak-mahindra-bank-ltd'],
    ['HINDUNILVR', 'hindustan-unilever-ltd'],
    ['BAJFINANCE', 'bajaj-finance-ltd'],
    ['MARUTI', 'maruti-suzuki-india-ltd'],
    ['SUNPHARMA', 'sun-pharmaceutical-industries-ltd'],
    ['TITAN', 'titan-company-ltd'],
    ['NTPC', 'ntpc-ltd'],
    ['POWERGRID', 'power-grid-corporation-of-india-ltd'],
    ['ONGC', 'oil-natural-gas-corporation-ltd'],
    ['TRENT', 'trent-ltd'],
    ['TATASTEEL', 'tata-steel-ltd'],
    ['WIPRO', 'wipro-ltd'],
    ['HCLTECH', 'hcl-technologies-ltd'],
    ['ADANIENT', 'adani-enterprises-ltd'],
    ['ADANIPORTS', 'adani-ports-and-special-economic-zone-ltd'],
    ['ASIANPAINT', 'asian-paints-ltd'],
    ['ULTRACEMCO', 'ultratech-cement-ltd'],
    ['BAJAJFINSV', 'bajaj-finserv-ltd'],
    ['COALINDIA', 'coal-india-ltd'],
    ['GRASIM', 'grasim-industries-ltd'],
    ['INDUSINDBK', 'indusind-bank-ltd'],
    ['TECHM', 'tech-mahindra-ltd'],
    ['CIPLA', 'cipla-ltd'],
    ['DRREDDY', 'dr-reddys-laboratories-ltd'],
    ['M&M', 'mahindra-mahindra-ltd'],
    ['BAJAJ-AUTO', 'bajaj-auto-ltd'],
    ['HEROMOTOCO', 'hero-motocorp-ltd'],
    ['JSWSTEEL', 'jsw-steel-ltd'],
    ['HINDALCO', 'hindalco-industries-ltd'],
    ['NESTLEIND', 'nestle-india-ltd'],
    ['BRITANNIA', 'britannia-industries-ltd'],
    ['BEL', 'bharat-electronics-ltd'],
    ['HAL', 'hindustan-aeronautics-ltd'],
    ['SBILIFE', 'sbi-life-insurance-company-ltd'],
  ]);
  let nseSessionCache: { cookie: string; timestamp: number } | null = null;

  async function resolveOptionChainMeta(rawSymbol: string): Promise<OptionChainMeta> {
    if (OPTION_CHAIN_UNDERLYING_MAP[rawSymbol]) {
      return OPTION_CHAIN_UNDERLYING_MAP[rawSymbol];
    }
    const cleanSym = rawSymbol.replace(/\.(NS|BO)$/i, '').trim();
    if (OPTION_CHAIN_UNDERLYING_MAP[cleanSym]) {
      return OPTION_CHAIN_UNDERLYING_MAP[cleanSym];
    }
    if (/^[A-Z0-9&-]{2,20}$/.test(cleanSym) && !cleanSym.startsWith('^')) {
      let growwSlug = equitySlugCache.get(cleanSym);
      if (growwSlug === undefined) {
        try {
          const sResp = await fetch(
            `https://groww.in/v1/api/search/v3/query/global/st_p_query?page=0&query=${encodeURIComponent(cleanSym)}&size=10&entity_type=Stocks&web=true`,
            {
              headers: { 'User-Agent': BROWSER_USER_AGENT, Accept: 'application/json' },
              signal: AbortSignal.timeout(4000),
            }
          );
          if (sResp.ok) {
            const sJson = (await sResp.json()) as {
              data?: { content?: Array<{ nse_scrip_code?: string; search_id?: string; entity_type?: string }> };
              content?: Array<{ nse_scrip_code?: string; search_id?: string; entity_type?: string }>;
            };
            const list = sJson?.data?.content || sJson?.content || [];
            const exact = list.find(
              (c) =>
                c.nse_scrip_code?.toUpperCase() === cleanSym &&
                c.search_id &&
                (!c.entity_type || c.entity_type === 'Stocks')
            );
            growwSlug = exact?.search_id || null;
          } else {
            growwSlug = null;
          }
        } catch {
          growwSlug = null;
        }
        equitySlugCache.set(cleanSym, growwSlug);
      }
      return {
        canonical: cleanSym,
        nseSymbol: cleanSym,
        growwSlug,
        dhanScrip: 0,
        dhanSeg: 'NSE_FNO',
        step: 10,
        isEquity: true,
      };
    }
    return OPTION_CHAIN_UNDERLYING_MAP.NIFTY;
  }

  function getUpcomingFallbackExpiries(canonical = 'NIFTY', count = 5): string[] {
    const out: string[] = [];
    const targetDay = canonical === 'SENSEX' || canonical === 'BANKEX' ? 4 : 2; // BSE Thu, NSE Tue
    const nowIst = new Date(Date.now() + 5.5 * 3600 * 1000);
    for (let i = 1; i <= 60 && out.length < count; i++) {
      const d = new Date(nowIst.getTime() + i * 86400000);
      if (d.getUTCDay() === targetDay) {
        const yyyy = d.getUTCFullYear();
        const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
        const dd = String(d.getUTCDate()).padStart(2, '0');
        out.push(`${yyyy}-${mm}-${dd}`);
      }
    }
    return out;
  }

  function computeOptionChainMetrics(rows: NormalizedOptionRow[]) {
    let totalCallOi = 0;
    let totalPutOi = 0;
    let totalCallOiChange = 0;
    let totalPutOiChange = 0;
    let maxCallOi = -1;
    let maxPutOi = -1;
    let maxCallOiStrike: number | null = null;
    let maxPutOiStrike: number | null = null;

    for (const r of rows) {
      totalCallOi += r.call.oi;
      totalPutOi += r.put.oi;
      totalCallOiChange += r.call.chgOi;
      totalPutOiChange += r.put.chgOi;
      if (r.call.oi > maxCallOi && r.call.oi > 0) {
        maxCallOi = r.call.oi;
        maxCallOiStrike = r.strike;
      }
      if (r.put.oi > maxPutOi && r.put.oi > 0) {
        maxPutOi = r.put.oi;
        maxPutOiStrike = r.strike;
      }
    }

    const pcr = totalCallOi > 0 ? Number((totalPutOi / totalCallOi).toFixed(2)) : null;

    let maxPain: number | null = null;
    if (rows.length > 0 && totalCallOi + totalPutOi > 0) {
      let minLoss = Number.POSITIVE_INFINITY;
      for (const candidate of rows) {
        const expirySpot = candidate.strike;
        let writerLoss = 0;
        for (const r of rows) {
          if (expirySpot > r.strike) {
            writerLoss += (expirySpot - r.strike) * r.call.oi;
          } else if (expirySpot < r.strike) {
            writerLoss += (r.strike - expirySpot) * r.put.oi;
          }
        }
        if (writerLoss < minLoss) {
          minLoss = writerLoss;
          maxPain = expirySpot;
        }
      }
    }

    return {
      totalCallOi,
      totalPutOi,
      totalCallOiChange,
      totalPutOiChange,
      pcr,
      maxPain,
      maxCallOiStrike,
      maxPutOiStrike,
    };
  }

  async function refreshNseSessionCookie(): Promise<string> {
    const now = Date.now();
    if (nseSessionCache && now - nseSessionCache.timestamp < 180000 && nseSessionCache.cookie) {
      return nseSessionCache.cookie;
    }

    const baseResp = await fetch('https://www.nseindia.com/option-chain', {
      headers: {
        'User-Agent': BROWSER_USER_AGENT,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(5000),
    });

    const getSetCookie = (baseResp.headers as unknown as { getSetCookie?: () => string[] }).getSetCookie;
    const rawCookies = typeof getSetCookie === 'function' ? getSetCookie.call(baseResp.headers) : [];
    const fallbackCookieHeader = baseResp.headers.get('set-cookie');
    const cookieList = rawCookies.length > 0 ? rawCookies : fallbackCookieHeader ? [fallbackCookieHeader] : [];

    const cookiePairs = cookieList
      .map((entry) => entry.split(';')[0]?.trim())
      .filter((pair) => Boolean(pair && pair.includes('=')));

    const cookieStr = cookiePairs.join('; ');
    if (cookieStr) {
      nseSessionCache = { cookie: cookieStr, timestamp: now };
    }
    return cookieStr;
  }

  async function fetchDhanOptionChain(
    meta: { canonical: string; dhanScrip: number; dhanSeg: string; altSeg?: string },
    requestedExpiry: string,
    accessToken: string,
    clientId: string
  ): Promise<OptionChainPayload | null> {
    const segsToTry = meta.altSeg ? [meta.dhanSeg, meta.altSeg] : [meta.dhanSeg];

    for (const seg of segsToTry) {
      try {
        const expResp = await fetch('https://api.dhan.co/v2/optionchain/expirylist', {
          method: 'POST',
          headers: {
            'access-token': accessToken,
            'client-id': clientId,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({ UnderlyingScrip: meta.dhanScrip, UnderlyingSeg: seg }),
          signal: AbortSignal.timeout(5000),
        });
        if (!expResp.ok) continue;
        const expJson = (await expResp.json()) as { data?: string[] };
        const expiryDates = Array.isArray(expJson?.data) ? expJson.data.filter(Boolean) : [];
        if (expiryDates.length === 0) continue;

        const activeExpiry = requestedExpiry && expiryDates.includes(requestedExpiry) ? requestedExpiry : expiryDates[0];

        const ocResp = await fetch('https://api.dhan.co/v2/optionchain', {
          method: 'POST',
          headers: {
            'access-token': accessToken,
            'client-id': clientId,
            'Content-Type': 'application/json',
            Accept: 'application/json',
          },
          body: JSON.stringify({
            UnderlyingScrip: meta.dhanScrip,
            UnderlyingSeg: seg,
            Expiry: activeExpiry,
          }),
          signal: AbortSignal.timeout(6000),
        });
        if (!ocResp.ok) continue;

        const ocJson = (await ocResp.json()) as {
          data?: {
            last_price?: number;
            oc?: Record<
              string,
              {
                ce?: {
                  last_price?: number;
                  previous_close_price?: number;
                  oi?: number;
                  previous_oi?: number;
                  implied_volatility?: number;
                  volume?: number;
                  top_bid_quantity?: number;
                  top_ask_quantity?: number;
                  last_quantity?: number;
                  greeks?: { delta?: number; theta?: number; gamma?: number };
                };
                pe?: {
                  last_price?: number;
                  previous_close_price?: number;
                  oi?: number;
                  previous_oi?: number;
                  implied_volatility?: number;
                  volume?: number;
                  top_bid_quantity?: number;
                  top_ask_quantity?: number;
                  last_quantity?: number;
                  greeks?: { delta?: number; theta?: number; gamma?: number };
                };
              }
            >;
          };
        };

        const ocMap = ocJson?.data?.oc;
        if (!ocMap || typeof ocMap !== 'object') continue;

        const rows: NormalizedOptionRow[] = Object.entries(ocMap)
          .map(([strikeKey, legs]) => {
            const strike = Math.round(Number(strikeKey) * 100) / 100;
            const ce = legs?.ce;
            const pe = legs?.pe;
            const ceLtp = Number(ce?.last_price ?? 0);
            const cePrev = Number(ce?.previous_close_price ?? ceLtp);
            const peLtp = Number(pe?.last_price ?? 0);
            const pePrev = Number(pe?.previous_close_price ?? peLtp);
            const ceOi = Number(ce?.oi ?? 0);
            const peOi = Number(pe?.oi ?? 0);
            return {
              strike,
              call: {
                ltp: ceLtp,
                change: Number((ceLtp - cePrev).toFixed(2)),
                oi: ceOi,
                chgOi: ceOi - Number(ce?.previous_oi ?? ceOi),
                iv: Number(ce?.implied_volatility ?? 0),
                delta: Number(ce?.greeks?.delta ?? 0),
                theta: Number(ce?.greeks?.theta ?? 0),
                gamma: Number(ce?.greeks?.gamma ?? 0),
                volume: Number(ce?.volume ?? 0),
                buyQty: Number(ce?.top_bid_quantity ?? 0),
                sellQty: Number(ce?.top_ask_quantity ?? 0),
                lastTradeQty: Number(ce?.last_quantity ?? 0),
              },
              put: {
                ltp: peLtp,
                change: Number((peLtp - pePrev).toFixed(2)),
                oi: peOi,
                chgOi: peOi - Number(pe?.previous_oi ?? peOi),
                iv: Number(pe?.implied_volatility ?? 0),
                delta: Number(pe?.greeks?.delta ?? 0),
                theta: Number(pe?.greeks?.theta ?? 0),
                gamma: Number(pe?.greeks?.gamma ?? 0),
                volume: Number(pe?.volume ?? 0),
                buyQty: Number(pe?.top_bid_quantity ?? 0),
                sellQty: Number(pe?.top_ask_quantity ?? 0),
                lastTradeQty: Number(pe?.last_quantity ?? 0),
              },
            };
          })
          .filter((r) => Number.isFinite(r.strike) && r.strike > 0)
          .sort((a, b) => a.strike - b.strike);

        if (rows.length === 0) continue;

        const spotPrice = Number(ocJson?.data?.last_price ?? 0);
        const metrics = computeOptionChainMetrics(rows);
        return {
          source: 'DHAN_LIVE',
          symbol: meta.canonical,
          spotPrice,
          expiryDates,
          activeExpiry,
          ...metrics,
          timestamp: Date.now(),
          rows,
        };
      } catch {
        continue;
      }
    }
    return null;
  }

  async function fetchNseOptionChain(
    meta: { canonical: string; nseSymbol: string | null; isEquity?: boolean },
    requestedExpiry: string
  ): Promise<OptionChainPayload | null> {
    if (!meta.nseSymbol) return null;
    try {
      const cookie = await refreshNseSessionCookie();
      if (!cookie) return null;

      const nseEndpoint = meta.isEquity
        ? `https://www.nseindia.com/api/option-chain-equities?symbol=${encodeURIComponent(meta.nseSymbol)}`
        : `https://www.nseindia.com/api/option-chain-indices?symbol=${encodeURIComponent(meta.nseSymbol)}`;
      const resp = await fetch(
        nseEndpoint,
        {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'application/json, text/plain, */*',
            'Accept-Language': 'en-US,en;q=0.9',
            Referer: 'https://www.nseindia.com/option-chain',
            Cookie: cookie,
          },
          signal: AbortSignal.timeout(5500),
        }
      );

      if (resp.status === 401 || resp.status === 403) {
        nseSessionCache = null;
        return null;
      }
      if (!resp.ok) return null;

      const json = (await resp.json()) as {
        records?: {
          expiryDates?: string[];
          underlyingValue?: number;
          data?: Array<{
            strikePrice?: number;
            expiryDate?: string;
            CE?: {
              lastPrice?: number;
              change?: number;
              openInterest?: number;
              changeinOpenInterest?: number;
              impliedVolatility?: number;
              totalTradedVolume?: number;
              totalBuyQuantity?: number;
              totalSellQuantity?: number;
            };
            PE?: {
              lastPrice?: number;
              change?: number;
              openInterest?: number;
              changeinOpenInterest?: number;
              impliedVolatility?: number;
              totalTradedVolume?: number;
              totalBuyQuantity?: number;
              totalSellQuantity?: number;
            };
          }>;
        };
      };

      const expiryDates = Array.isArray(json?.records?.expiryDates) ? json.records.expiryDates.filter(Boolean) : [];
      const rawData = Array.isArray(json?.records?.data) ? json.records.data : [];
      if (rawData.length === 0 || expiryDates.length === 0) return null;

      const activeExpiry = requestedExpiry && expiryDates.includes(requestedExpiry) ? requestedExpiry : expiryDates[0];

      const rows: NormalizedOptionRow[] = rawData
        .filter((item) => item.expiryDate === activeExpiry && typeof item.strikePrice === 'number')
        .map((item) => ({
          strike: Number(item.strikePrice),
          call: {
            ltp: Number(item.CE?.lastPrice ?? 0),
            change: Number(item.CE?.change ?? 0),
            oi: Number(item.CE?.openInterest ?? 0),
            chgOi: Number(item.CE?.changeinOpenInterest ?? 0),
            iv: Number(item.CE?.impliedVolatility ?? 0),
            delta: 0,
            theta: 0,
            gamma: 0,
            volume: Number(item.CE?.totalTradedVolume ?? 0),
            buyQty: Number(item.CE?.totalBuyQuantity ?? 0),
            sellQty: Number(item.CE?.totalSellQuantity ?? 0),
            lastTradeQty: 0,
          },
          put: {
            ltp: Number(item.PE?.lastPrice ?? 0),
            change: Number(item.PE?.change ?? 0),
            oi: Number(item.PE?.openInterest ?? 0),
            chgOi: Number(item.PE?.changeinOpenInterest ?? 0),
            iv: Number(item.PE?.impliedVolatility ?? 0),
            delta: 0,
            theta: 0,
            gamma: 0,
            volume: Number(item.PE?.totalTradedVolume ?? 0),
            buyQty: Number(item.PE?.totalBuyQuantity ?? 0),
            sellQty: Number(item.PE?.totalSellQuantity ?? 0),
            lastTradeQty: 0,
          },
        }))
        .sort((a, b) => a.strike - b.strike);

      if (rows.length === 0) return null;

      const spotPrice = Number(json?.records?.underlyingValue ?? 0);
      const metrics = computeOptionChainMetrics(rows);

      return {
        source: 'NSE_LIVE',
        symbol: meta.canonical,
        spotPrice,
        expiryDates,
        activeExpiry,
        ...metrics,
        timestamp: Date.now(),
        rows,
      };
    } catch {
      return null;
    }
  }

  async function fetchGrowwOptionChain(
    meta: { canonical: string; growwSlug: string | null },
    requestedExpiry: string
  ): Promise<OptionChainPayload | null> {
    if (!meta.growwSlug) return null;
    try {
      const query = requestedExpiry ? `?expiry=${encodeURIComponent(requestedExpiry)}` : '';
      const url = `https://groww.in/v1/api/option_chain_service/v1/option_chain/derivatives/${meta.growwSlug}${query}`;
      const resp = await fetch(url, {
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json, text/plain, */*',
        },
        signal: AbortSignal.timeout(26000),
      });
      if (!resp.ok) return null;

      const json = (await resp.json()) as {
        livePrice?: { value?: number; dayChange?: number; dayChangePerc?: number };
        optionChain?: {
          expiryDetailsDto?: {
            expiryDates?: string[];
            currentExpiry?: string;
            expiryLotSize?: number;
          };
          optionChains?: Array<{
            strikePrice?: number;
            callOption?: {
              ltp?: number;
              dayChange?: number;
              openInterest?: number;
              prevOpenInterest?: number;
              marketLot?: number;
              volume?: number;
              totalBuyQty?: number;
              totalSellQty?: number;
              lastTradeQty?: number;
            };
            putOption?: {
              ltp?: number;
              dayChange?: number;
              openInterest?: number;
              prevOpenInterest?: number;
              marketLot?: number;
              volume?: number;
              totalBuyQty?: number;
              totalSellQty?: number;
              lastTradeQty?: number;
            };
          }>;
        };
      };

      const rawRows = json?.optionChain?.optionChains;
      if (!Array.isArray(rawRows) || rawRows.length === 0) return null;

      const expiryDates = Array.isArray(json?.optionChain?.expiryDetailsDto?.expiryDates)
        ? json.optionChain!.expiryDetailsDto!.expiryDates!.filter(Boolean)
        : [];
      const activeExpiry =
        json?.optionChain?.expiryDetailsDto?.currentExpiry ||
        (requestedExpiry && expiryDates.includes(requestedExpiry) ? requestedExpiry : expiryDates[0] || '');
      const defaultLot = Number(json?.optionChain?.expiryDetailsDto?.expiryLotSize ?? 1) || 1;

      const rows: NormalizedOptionRow[] = rawRows
        .filter((item) => typeof item.strikePrice === 'number' && item.strikePrice > 0)
        .map((item) => {
          const strike = Math.round((Number(item.strikePrice) / 100) * 100) / 100;
          const ce = item.callOption;
          const pe = item.putOption;
          const ceLot = Number(ce?.marketLot ?? defaultLot) || defaultLot;
          const peLot = Number(pe?.marketLot ?? defaultLot) || defaultLot;
          const ceOiLots = Number(ce?.openInterest ?? 0);
          const cePrevLots = Number(ce?.prevOpenInterest ?? ceOiLots);
          const peOiLots = Number(pe?.openInterest ?? 0);
          const pePrevLots = Number(pe?.prevOpenInterest ?? peOiLots);

          return {
            strike,
            call: {
              ltp: Number(ce?.ltp ?? 0),
              change: Number((ce?.dayChange ?? 0).toFixed(2)),
              oi: Math.round(ceOiLots * ceLot),
              chgOi: Math.round((ceOiLots - cePrevLots) * ceLot),
              iv: 0,
              delta: 0,
              theta: 0,
              gamma: 0,
              volume: Number(ce?.volume ?? 0),
              buyQty: Number(ce?.totalBuyQty ?? 0),
              sellQty: Number(ce?.totalSellQty ?? 0),
              lastTradeQty: Number(ce?.lastTradeQty ?? 0),
            },
            put: {
              ltp: Number(pe?.ltp ?? 0),
              change: Number((pe?.dayChange ?? 0).toFixed(2)),
              oi: Math.round(peOiLots * peLot),
              chgOi: Math.round((peOiLots - pePrevLots) * peLot),
              iv: 0,
              delta: 0,
              theta: 0,
              gamma: 0,
              volume: Number(pe?.volume ?? 0),
              buyQty: Number(pe?.totalBuyQty ?? 0),
              sellQty: Number(pe?.totalSellQty ?? 0),
              lastTradeQty: Number(pe?.lastTradeQty ?? 0),
            },
          };
        })
        .sort((a, b) => a.strike - b.strike);

      if (rows.length === 0) return null;

      const spotPrice = Number(json?.livePrice?.value ?? 0);
      const spotChange = Number(json?.livePrice?.dayChange ?? 0);
      const spotChangePercent = Number(json?.livePrice?.dayChangePerc ?? 0);
      const metrics = computeOptionChainMetrics(rows);

      return {
        source: 'EXCHANGE_LIVE',
        symbol: meta.canonical,
        spotPrice,
        spotChange,
        spotChangePercent,
        expiryDates,
        activeExpiry,
        ...metrics,
        timestamp: Date.now(),
        rows,
      };
    } catch {
      return null;
    }
  }

  const optionChainInFlight = new Map<string, Promise<OptionChainPayload>>();

  async function refreshOptionChainPayload(
    meta: OptionChainMeta,
    requestedExpiry: string,
    accessToken: string,
    clientId: string,
    cacheKey: string
  ): Promise<OptionChainPayload> {
    const existingFlight = optionChainInFlight.get(cacheKey);
    if (existingFlight) return existingFlight;

    const p = (async () => {
      const isValidDhan =
        Boolean(accessToken && clientId) &&
        !clientId.toLowerCase().includes('demo') &&
        !accessToken.toLowerCase().includes('demo') &&
        accessToken.length >= 12 &&
        meta.dhanScrip > 0;

      const now = Date.now();
      let payload: OptionChainPayload | null = null;

      if (isValidDhan) {
        payload = await fetchDhanOptionChain(meta, requestedExpiry, accessToken, clientId);
      }

      if (!payload && meta.growwSlug) {
        payload = await fetchGrowwOptionChain(meta, requestedExpiry);
      }

      if (!payload && meta.nseSymbol && !meta.growwSlug) {
        payload = await fetchNseOptionChain(meta, requestedExpiry);
      }

      if (!payload) {
        const prevGood = optionChainCache.get(cacheKey);
        if (prevGood && prevGood.payload.source !== 'UNAVAILABLE' && now - prevGood.timestamp < 5 * 60_000) {
          return { ...prevGood.payload, cached: true };
        }
        const fallbackExpiries = getUpcomingFallbackExpiries(meta.canonical, 5);
        payload = {
          source: 'UNAVAILABLE',
          symbol: meta.canonical,
          spotPrice: 0,
          expiryDates: fallbackExpiries,
          activeExpiry:
            requestedExpiry && fallbackExpiries.includes(requestedExpiry)
              ? requestedExpiry
              : fallbackExpiries[0] || '',
          pcr: null,
          totalCallOi: 0,
          totalPutOi: 0,
          totalCallOiChange: 0,
          totalPutOiChange: 0,
          maxPain: null,
          maxCallOiStrike: null,
          maxPutOiStrike: null,
          timestamp: now,
          message: meta.nseSymbol
            ? 'Live exchange OI requires DhanHQ credentials in Broker Connect when public option feeds rate-limit.'
            : `${meta.canonical} live OI requires DhanHQ credentials in Broker Connect.`,
          rows: [],
        };
      }

      // Enrich missing spotPrice from live TradingView / Moneycontrol / Yahoo feed
      if (!payload.spotPrice || payload.spotPrice <= 0) {
        try {
          const canonicalYahooMap: Record<string, string> = {
            NIFTY: '^NSEI',
            BANKNIFTY: '^NSEBANK',
            FINNIFTY: 'NIFTY_FIN_SERVICE.NS',
            MIDCPNIFTY: '^NSEMDCP50',
            SENSEX: '^BSESN',
            BANKEX: 'BSE-BANK.BO',
          };
          const symKey = canonicalYahooMap[meta.canonical] || (meta.isEquity ? `${meta.canonical}.NS` : undefined);
          if (meta.canonical === 'SENSEX') {
            const mc = await fetchMoneycontrolIndex('in%3BSEN', 'sensex', '^BSESN', 'BSE SENSEX', now);
            if (mc?.price) {
              payload.spotPrice = mc.price;
              payload.spotChange = mc.change;
              payload.spotChangePercent = mc.changePercent;
            }
          }
          if ((!payload.spotPrice || payload.spotPrice <= 0) && symKey) {
            const tvMap = await fetchTradingViewIndiaBatch([symKey], now);
            const tvSpot = tvMap[symKey];
            if (tvSpot?.price) {
              payload.spotPrice = tvSpot.price;
              payload.spotChange = tvSpot.change;
              payload.spotChangePercent = tvSpot.changePercent;
            }
          }
          if ((!payload.spotPrice || payload.spotPrice <= 0) && symKey) {
            for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
              try {
                const yr = await fetch(`https://${host}/v8/finance/chart/${encodeURIComponent(symKey)}?interval=1d&range=1d`, {
                  headers: { 'User-Agent': BROWSER_USER_AGENT },
                  signal: AbortSignal.timeout(4500),
                });
                if (!yr.ok) continue;
                const yj = (await yr.json()) as { chart?: { result?: Array<{ meta?: { regularMarketPrice?: number; chartPreviousClose?: number } }> } };
                const lp = yj?.chart?.result?.[0]?.meta?.regularMarketPrice;
                const prev = yj?.chart?.result?.[0]?.meta?.chartPreviousClose || lp || 0;
                if (typeof lp === 'number' && lp > 0) {
                  payload.spotPrice = Number(lp.toFixed(2));
                  payload.spotChange = Number((lp - prev).toFixed(2));
                  payload.spotChangePercent = prev > 0 ? Number((((lp - prev) / prev) * 100).toFixed(2)) : 0;
                  break;
                }
              } catch {
                // try next host
              }
            }
          }
        } catch {
          // Keep payload unchanged if enrichment fails
        }
      }

      if (payload.source !== 'UNAVAILABLE' || payload.spotPrice > 0) {
        optionChainCache.set(cacheKey, { timestamp: Date.now(), payload });
      }
      return payload;
    })().finally(() => {
      optionChainInFlight.delete(cacheKey);
    });

    optionChainInFlight.set(cacheKey, p);
    return p;
  }

  async function loadOptionChainPayload(
    rawSymbol: string,
    requestedExpiry: string,
    force: boolean,
    accessToken: string,
    clientId: string
  ): Promise<OptionChainPayload> {
    const meta = await resolveOptionChainMeta(rawSymbol);
    const isValidDhan =
      Boolean(accessToken && clientId) &&
      !clientId.toLowerCase().includes('demo') &&
      !accessToken.toLowerCase().includes('demo') &&
      accessToken.length >= 12 &&
      meta.dhanScrip > 0;

    const cacheKey = `${meta.canonical}:${requestedExpiry || 'NEAR'}:${isValidDhan ? 'DHAN' : 'PUB'}`;
    const cachedEntry = optionChainCache.get(cacheKey);
    const now = Date.now();
    if (!force && cachedEntry) {
      const age = now - cachedEntry.timestamp;
      if (cachedEntry.payload.source !== 'UNAVAILABLE') {
        if (age < 45_000) return { ...cachedEntry.payload, cached: true };
        if (age < 180_000) {
          refreshOptionChainPayload(meta, requestedExpiry, accessToken, clientId, cacheKey).catch(() => {});
          return { ...cachedEntry.payload, cached: true };
        }
      } else if (age < 5_000) {
        return { ...cachedEntry.payload, cached: true };
      }
    }

    return refreshOptionChainPayload(meta, requestedExpiry, accessToken, clientId, cacheKey);
  }

  const handleOptionChainRequest = async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    try {
      const rawSymbol = String(req.body?.symbol ?? req.query?.symbol ?? 'NIFTY').trim().toUpperCase();
      const requestedExpiry = String(req.body?.expiry ?? req.query?.expiry ?? '').trim();
      const force = req.query?.force === '1' || req.body?.force === true;
      const { accessToken, clientId } = resolveDhanHeaders(req);

      const payload = await loadOptionChainPayload(rawSymbol, requestedExpiry, force, accessToken, clientId);
      res.json(payload);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      const fallbackExpiries = getUpcomingFallbackExpiries('NIFTY', 5);
      res.status(200).json({
        source: 'UNAVAILABLE',
        symbol: 'NIFTY',
        spotPrice: 0,
        expiryDates: fallbackExpiries,
        activeExpiry: fallbackExpiries[0] || '',
        pcr: null,
        totalCallOi: 0,
        totalPutOi: 0,
        totalCallOiChange: 0,
        totalPutOiChange: 0,
        maxPain: null,
        maxCallOiStrike: null,
        maxPutOiStrike: null,
        timestamp: Date.now(),
        message: `Option chain upstream unavailable (${message}). Showing Black-Scholes theoretical Greeks & pricing.`,
        rows: [],
      });
    }
  };

  const handleOptionChainSummaryRequest = async (req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');

    try {
      const rawSymbols = req.body?.symbols ?? req.query?.symbols ?? 'NIFTY,BANKNIFTY,FINNIFTY,MIDCPNIFTY,SENSEX';
      const symbolList: string[] = Array.isArray(rawSymbols)
        ? rawSymbols.map((s) => String(s).trim().toUpperCase()).filter(Boolean)
        : String(rawSymbols)
            .split(',')
            .map((s) => s.trim().toUpperCase())
            .filter(Boolean);

      const uniqueSymbols = Array.from(new Set(symbolList)).slice(0, 12);
      const force = req.query?.force === '1' || req.body?.force === true;
      const { accessToken, clientId } = resolveDhanHeaders(req);

      const entries: Array<readonly [string, Record<string, unknown>]> = [];
      const SUMMARY_CHUNK = 4;
      for (let i = 0; i < uniqueSymbols.length; i += SUMMARY_CHUNK) {
        const batch = uniqueSymbols.slice(i, i + SUMMARY_CHUNK);
        const batchEntries = await Promise.all(
          batch.map(async (sym) => {
            const payload = await loadOptionChainPayload(sym, '', force, accessToken, clientId);
            return [
              sym,
              {
                source: payload.source,
                symbol: payload.symbol,
                spotPrice: payload.spotPrice,
                activeExpiry: payload.activeExpiry,
                pcr: payload.pcr,
                totalCallOi: payload.totalCallOi,
                totalPutOi: payload.totalPutOi,
                totalCallOiChange: payload.totalCallOiChange ?? 0,
                totalPutOiChange: payload.totalPutOiChange ?? 0,
                maxPain: payload.maxPain,
                maxCallOiStrike: payload.maxCallOiStrike,
                maxPutOiStrike: payload.maxPutOiStrike,
                timestamp: payload.timestamp,
              },
            ] as const;
          })
        );
        entries.push(...batchEntries);
      }

      res.json({
        timestamp: Date.now(),
        summaries: Object.fromEntries(entries),
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(200).json({ timestamp: Date.now(), summaries: {}, error: message });
    }
  };

  app.get('/api/option-chain', handleOptionChainRequest);
  app.post('/api/option-chain', handleOptionChainRequest);
  app.get('/api/option-chain/summary', handleOptionChainSummaryRequest);
  app.post('/api/option-chain/summary', handleOptionChainSummaryRequest);

  // --- Existing Market Data Endpoints & Proxies ---
  app.get('/api/live-stream', async (_req: Request, res: Response) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    try {
      const tvTickers = [
        'NSE:NIFTY',
        'NSE:BANKNIFTY',
        'NSE:CNXFINANCE',
        'BSE:SENSEX',
        'NSE:CNXMIDCAP',
      ];
      const tvPromise = fetch('https://scanner.tradingview.com/india/scan', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': BROWSER_USER_AGENT,
        },
        body: JSON.stringify({
          symbols: { tickers: tvTickers },
          columns: ['close', 'change', 'change_abs', 'high', 'low', 'open', 'volume'],
        }),
      })
        .then((r) => r.json())
        .catch(() => null);

      const yahooSymbols = ['%5ENSEI', '%5ENSEBANK', '%5EBSESN'];
      const yahooPromises = yahooSymbols.map((sym) =>
        fetch(`https://query1.finance.yahoo.com/v8/finance/chart/${sym}?interval=1d&range=1d`, {
          headers: { 'User-Agent': BROWSER_USER_AGENT },
        })
          .then((r) => r.json())
          .catch(() => null)
      );

      const [tvData, ...yahooData] = await Promise.all([tvPromise, ...yahooPromises]);

      res.json({
        status: 'LIVE_OK',
        timestamp: Date.now(),
        tvData,
        yahooData,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ status: 'ERROR', error: message });
    }
  });

  app.get('/api/historical-candles', async (req: Request, res: Response) => {
    try {
      const symbol = typeof req.query.symbol === 'string' ? req.query.symbol : '^NSEI';
      const range = typeof req.query.range === 'string' ? req.query.range : '3mo';
      const interval = typeof req.query.interval === 'string' ? req.query.interval : '1d';

      const target = new URL(
        `/v8/finance/chart/${encodeURIComponent(symbol)}`,
        'https://query1.finance.yahoo.com'
      );
      target.searchParams.set('interval', interval);
      target.searchParams.set('range', range);

      const response = await fetch(target.toString(), {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
      });
      const json = await response.json();
      res.json(json);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ status: 'ERROR', error: message });
    }
  });

  // --- Batch Yahoo Finance OHLCV Scanner Endpoint (India CRT + Scanner 5.0) ---
  interface ScannerBar {
    time: string;
    timestamp: number;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
  }

  const ALLOWED_SCANNER_INTERVALS = new Set(['1m', '5m', '15m', '30m', '1h', '60m', '4h', '1d', '1wk', '1mo']);
  const ALLOWED_SCANNER_RANGES = new Set(['1d', '5d', '1mo', '2mo', '3mo', '6mo', '1y', '2y', '3y', '5y']);
  const SYMBOL_REGEX = /^[A-Z0-9^._=&-]{1,24}$/;
  const scannerCandleCache = new Map<string, { timestamp: number; bars: ScannerBar[] }>();
  const SCANNER_CACHE_TTL_MS = 12_000;

  // Keep candle alias and live tick feed strictly on the SAME price basis (never mix Futures vs Cash Index)
  const GLOBAL_CANDLE_ALIAS: Record<string, { binance?: string; bybit?: string; yahoo: string[]; decimals: number }> = {
    BTCUSD: { binance: 'BTCUSDT', yahoo: ['BTC-USD'], decimals: 2 },
    SOLUSD: { binance: 'SOLUSDT', yahoo: ['SOL-USD'], decimals: 2 },
    'ETHUSDT.P': { binance: 'ETHUSDT', yahoo: ['ETH-USD'], decimals: 2 },
    'XAUUSDT.P': { binance: 'XAUUSDT', yahoo: [], decimals: 2 },
    'XAUTUSD.P': { bybit: 'XAUTUSDT', yahoo: [], decimals: 2 },
    XAGUSD: { yahoo: ['SI=F'], decimals: 3 },
    US30: { yahoo: ['YM=F'], decimals: 2 },
    DXY: { yahoo: ['DX-Y.NYB'], decimals: 3 },
    NZDUSD: { yahoo: ['NZDUSD=X'], decimals: 5 },
    USDJPY: { yahoo: ['USDJPY=X'], decimals: 3 },
    EURAUD: { yahoo: ['EURAUD=X'], decimals: 5 },
    EURNZD: { yahoo: ['EURNZD=X'], decimals: 5 },
    EURUSD: { yahoo: ['EURUSD=X'], decimals: 5 },
  };

  const inFlightCandleFetches = new Map<string, Promise<{ bars: ScannerBar[]; cached: boolean }>>();

  async function mapWithConcurrency<T, R>(
    items: T[],
    limit: number,
    worker: (item: T) => Promise<R>
  ): Promise<PromiseSettledResult<R>[]> {
    const results: PromiseSettledResult<R>[] = new Array(items.length);
    let idx = 0;
    const runners = Array.from({ length: Math.min(limit, Math.max(1, items.length)) }, async () => {
      while (true) {
        const cur = idx++;
        if (cur >= items.length) break;
        try {
          const val = await worker(items[cur]);
          results[cur] = { status: 'fulfilled', value: val };
        } catch (err) {
          results[cur] = { status: 'rejected', reason: err };
        }
      }
    });
    await Promise.all(runners);
    return results;
  }

  async function fetchSingleYahooCandles(
    symbol: string,
    interval: string,
    range: string,
    force = false
  ): Promise<{ bars: ScannerBar[]; cached: boolean }> {
    const cacheKey = `${symbol}|${interval}|${range}`;
    const now = Date.now();
    const hit = scannerCandleCache.get(cacheKey);
    if (!force && hit && now - hit.timestamp < SCANNER_CACHE_TTL_MS) {
      return { bars: hit.bars, cached: true };
    }
    const existingFlight = inFlightCandleFetches.get(cacheKey);
    if (existingFlight) return existingFlight;

    const task = (async (): Promise<{ bars: ScannerBar[]; cached: boolean }> => {

    const globalAlias = GLOBAL_CANDLE_ALIAS[symbol.toUpperCase()];
    if (globalAlias?.binance) {
      const binIntMap: Record<string, string> = {
        '1mo': '1M',
        '1wk': '1w',
        '1d': '1d',
        '4h': '4h',
        '1h': '1h',
        '60m': '1h',
        '30m': '30m',
        '15m': '15m',
        '5m': '5m',
        '1m': '1m',
      };
      const binLimitMap: Record<string, number> = {
        '1mo': 36,
        '1wk': 80,
        '1d': 500,
        '4h': 500,
        '1h': 500,
        '60m': 500,
        '30m': 240,
        '15m': 240,
        '5m': 240,
        '1m': 180,
      };
      try {
        const bInt = binIntMap[interval] || '1d';
        const bLim = binLimitMap[interval] || 180;
        const resp = await fetch(
          `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(globalAlias.binance)}&interval=${bInt}&limit=${bLim}`,
          { signal: AbortSignal.timeout(8000) }
        );
        if (resp.ok) {
          const rows = (await resp.json()) as Array<[number, string, string, string, string, string]>;
          if (Array.isArray(rows) && rows.length > 0) {
            const bars: ScannerBar[] = rows
              .map((k) => ({
                time: new Date(Number(k[0])).toISOString(),
                timestamp: Number(k[0]),
                open: Number(k[1]),
                high: Number(k[2]),
                low: Number(k[3]),
                close: Number(k[4]),
                volume: Number(k[5]) || 0,
              }))
              .filter((b) => Number.isFinite(b.close) && b.close > 0);
            scannerCandleCache.set(cacheKey, { timestamp: now, bars });
            return { bars, cached: false };
          }
        }
      } catch {
        // Fallback to Yahoo alias below
      }
    }

    if (globalAlias?.bybit) {
      const bybitIntMap: Record<string, string> = {
        '1mo': 'M',
        '1wk': 'W',
        '1d': 'D',
        '4h': '240',
        '1h': '60',
        '60m': '60',
        '30m': '30',
        '15m': '15',
        '5m': '5',
        '1m': '1',
      };
      try {
        const bInt = bybitIntMap[interval] || 'D';
        const resp = await fetch(
          `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(globalAlias.bybit)}&interval=${bInt}&limit=500`,
          { signal: AbortSignal.timeout(6500) }
        );
        if (resp.ok) {
          const json = (await resp.json()) as { result?: { list?: Array<[string, string, string, string, string, string]> } };
          const list = json?.result?.list ?? [];
          if (Array.isArray(list) && list.length > 0) {
            const bars: ScannerBar[] = list
              .slice()
              .reverse()
              .map((k) => ({
                time: new Date(Number(k[0])).toISOString(),
                timestamp: Number(k[0]),
                open: Number(k[1]),
                high: Number(k[2]),
                low: Number(k[3]),
                close: Number(k[4]),
                volume: Number(k[5]) || 0,
              }))
              .filter((b) => Number.isFinite(b.close) && b.close > 0);
            scannerCandleCache.set(cacheKey, { timestamp: now, bars });
            return { bars, cached: false };
          }
        }
      } catch {
        // Fallback to Yahoo alias below
      }
    }

    const yahooCandidates = globalAlias ? globalAlias.yahoo : [symbol];
    const yahooInterval = interval === '4h' ? '1h' : interval;
    const yahooRange =
      interval === '4h'
        ? '6mo'
        : (interval === '1h' || interval === '60m') && (range === '1mo' || range === '5d')
        ? '3mo'
        : range;
    type YahooChartPayload = {
      chart?: {
        error?: { description?: string };
        result?: Array<{
          meta?: {
            regularMarketPrice?: number;
            regularMarketDayHigh?: number;
            regularMarketDayLow?: number;
          };
          timestamp?: number[];
          indicators?: {
            quote?: Array<{
              open?: Array<number | null>;
              high?: Array<number | null>;
              low?: Array<number | null>;
              close?: Array<number | null>;
              volume?: Array<number | null>;
            }>;
          };
        }>;
      };
    };
    let payload: YahooChartPayload | null = null;
    let lastHttpErr = '';

    for (const ySym of yahooCandidates) {
      for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
        try {
          const target = new URL(
            `/v8/finance/chart/${encodeURIComponent(ySym)}`,
            `https://${host}`
          );
          target.searchParams.set('interval', yahooInterval);
          target.searchParams.set('range', yahooRange);
          target.searchParams.set('events', 'div,splits');

          const resp = await fetch(target.toString(), {
            headers: { 'User-Agent': BROWSER_USER_AGENT },
            signal: AbortSignal.timeout(7000),
          });

          if (!resp.ok) {
            lastHttpErr = `HTTP ${resp.status} for ${ySym}`;
            continue;
          }
          const parsed = (await resp.json()) as YahooChartPayload;
          if (parsed?.chart?.result?.[0]?.timestamp?.length) {
            payload = parsed;
            break;
          }
          lastHttpErr = parsed?.chart?.error?.description || `Empty Yahoo chart for ${ySym}`;
        } catch (err) {
          lastHttpErr = err instanceof Error ? err.message : String(err);
        }
      }
      if (payload) break;
    }

    if (!payload) {
      if (hit && hit.bars.length > 0 && now - hit.timestamp < 20 * 60_000) {
        return { bars: hit.bars, cached: true };
      }
      throw new Error(lastHttpErr || `HTTP error for ${symbol}`);
    }

    if (payload?.chart?.error) {
      throw new Error(payload.chart.error.description || `Yahoo chart error for ${symbol}`);
    }

    const result = payload?.chart?.result?.[0];
    const liveSpot = result?.meta?.regularMarketPrice;
    const timestamps = result?.timestamp ?? [];
    const q = result?.indicators?.quote?.[0] ?? {};
    const opens = q.open ?? [];
    const highs = q.high ?? [];
    const lows = q.low ?? [];
    const closes = q.close ?? [];
    const volumes = q.volume ?? [];

    const bars: ScannerBar[] = [];
    for (let i = 0; i < timestamps.length; i++) {
      const ts = timestamps[i];
      const o = opens[i];
      const h = highs[i];
      const l = lows[i];
      const c = closes[i];
      const v = volumes[i];
      if (
        typeof ts !== 'number' ||
        typeof o !== 'number' ||
        typeof h !== 'number' ||
        typeof l !== 'number' ||
        typeof c !== 'number' ||
        !Number.isFinite(o) ||
        !Number.isFinite(h) ||
        !Number.isFinite(l) ||
        !Number.isFinite(c)
      ) {
        continue;
      }
      const ms = ts * 1000;
      const dec = Math.max(4, globalAlias?.decimals ?? 4);
      bars.push({
        time: new Date(ms).toISOString(),
        timestamp: ms,
        open: Number(o.toFixed(dec)),
        high: Number(h.toFixed(dec)),
        low: Number(l.toFixed(dec)),
        close: Number(c.toFixed(dec)),
        volume: typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0,
      });
    }

    if (bars.length > 0 && typeof liveSpot === 'number' && Number.isFinite(liveSpot) && liveSpot > 0) {
      const last = bars[bars.length - 1];
      const dec = Math.max(4, globalAlias?.decimals ?? 4);
      last.close = Number(liveSpot.toFixed(dec));
      if (liveSpot > last.high) last.high = Number(liveSpot.toFixed(dec));
      if (liveSpot < last.low) last.low = Number(liveSpot.toFixed(dec));
    }

    let finalBars = bars;
    if (interval === '4h' && bars.length > 0) {
      const bucketMs = 4 * 3600_000;
      const buckets = new Map<number, ScannerBar>();
      for (const b of bars) {
        const bk = Math.floor(b.timestamp / bucketMs) * bucketMs;
        const existing = buckets.get(bk);
        if (!existing) {
          buckets.set(bk, {
            time: new Date(bk).toISOString(),
            timestamp: bk,
            open: b.open,
            high: b.high,
            low: b.low,
            close: b.close,
            volume: b.volume,
          });
        } else {
          existing.high = Math.max(existing.high, b.high);
          existing.low = Math.min(existing.low, b.low);
          existing.close = b.close;
          existing.volume += b.volume;
        }
      }
      finalBars = Array.from(buckets.values()).sort((a, b) => a.timestamp - b.timestamp);
    }

    scannerCandleCache.set(cacheKey, { timestamp: now, bars: finalBars });
    if (scannerCandleCache.size > 250) {
      const oldestKey = scannerCandleCache.keys().next().value;
      if (oldestKey) scannerCandleCache.delete(oldestKey);
    }

    return { bars: finalBars, cached: false };
    })();

    inFlightCandleFetches.set(cacheKey, task);
    try {
      return await task;
    } finally {
      inFlightCandleFetches.delete(cacheKey);
    }
  }

  const liveBatchQuoteCache = new Map<
    string,
    { timestamp: number; price: number; previousClose: number; change: number; changePercent: number; marketTime: number; source?: string }
  >();
  const LIVE_BATCH_QUOTE_TTL_MS = 2_000;

  const DHAN_BATCH_INDEX_MAP: Record<string, number> = {
    '^NSEI': 13,
    'NIFTY': 13,
    'NIFTY 50': 13,
    '^NSEBANK': 25,
    'BANKNIFTY': 25,
    'NIFTY_FIN_SERVICE.NS': 27,
    'FINNIFTY': 27,
    '^NSEMDCP50': 43,
    'MIDCPNIFTY': 43,
    '^BSESN': 51,
    'SENSEX': 51,
    'BSE-BANK.BO': 52,
    'BANKEX': 52,
    '^NSMIDCP': 14,
    '^CNXIT': 29,
    '^CNXAUTO': 30,
    '^CNXFMCG': 31,
    '^CNXPHARMA': 32,
    '^CNXMETAL': 33,
  };

  let dhanNseEqScripMap: Map<string, number> | null = null;
  let dhanScripMapFetchedAt = 0;

  async function getDhanNseEqScripMap(): Promise<Map<string, number>> {
    const now = Date.now();
    if (dhanNseEqScripMap && now - dhanScripMapFetchedAt < 12 * 3600 * 1000) {
      return dhanNseEqScripMap;
    }
    const map = new Map<string, number>();
    try {
      const resp = await fetch('https://api.dhan.co/v2/instrument/NSE_EQ', {
        headers: { 'User-Agent': BROWSER_USER_AGENT },
        signal: AbortSignal.timeout(8000),
      });
      if (resp.ok) {
        const csv = await resp.text();
        const lines = csv.split(/\r?\n/);
        for (let i = 1; i < lines.length; i++) {
          const line = lines[i];
          if (!line) continue;
          const cols = line.split(',');
          if (cols.length < 11) continue;
          // EXCH_ID=0, SEGMENT=1, SECURITY_ID=2, INSTRUMENT=4, UNDERLYING_SYMBOL=6, SERIES=10
          if (cols[0] === 'NSE' && cols[4] === 'EQUITY' && cols[10] === 'EQ') {
            const sym = cols[6]?.trim().toUpperCase();
            const secId = Number(cols[2]);
            if (sym && Number.isFinite(secId) && secId > 0 && !map.has(sym)) {
              map.set(sym, secId);
            }
          }
        }
        if (map.size > 100) {
          dhanNseEqScripMap = map;
          dhanScripMapFetchedAt = now;
        }
      }
    } catch {
      // Fall back cleanly if scrip master CDN unreachable
    }
    return dhanNseEqScripMap || map;
  }

  app.post('/api/quotes/batch', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const rawSymbols = req.body?.symbols;
      if (!Array.isArray(rawSymbols) || rawSymbols.length === 0 || rawSymbols.length > 50) {
        res.status(400).json({ error: 'Provide between 1 and 50 valid symbols.' });
        return;
      }

      const cleanSymbols: string[] = [];
      const seen = new Set<string>();
      for (const s of rawSymbols) {
        if (typeof s !== 'string') continue;
        const norm = s.trim().toUpperCase();
        if (SYMBOL_REGEX.test(norm) && !seen.has(norm)) {
          seen.add(norm);
          cleanSymbols.push(norm);
        }
      }

      if (cleanSymbols.length === 0) {
        res.status(400).json({ error: 'No valid symbols provided.' });
        return;
      }

      const now = Date.now();
      const { accessToken, clientId } = resolveDhanHeaders(req);
      const hasLiveDhan =
        Boolean(accessToken && clientId) &&
        !clientId.toLowerCase().includes('demo') &&
        !clientId.toLowerCase().includes('_live_key_');

      const cachePrefix = hasLiveDhan ? 'DHAN:' : 'YAHOO:';
      const quotes: Record<
        string,
        { price: number; previousClose: number; change: number; changePercent: number; marketTime: number; source?: string }
      > = {};
      const toFetch: string[] = [];

      for (const sym of cleanSymbols) {
        const hit = liveBatchQuoteCache.get(`${cachePrefix}${sym}`);
        if (hit && now - hit.timestamp < LIVE_BATCH_QUOTE_TTL_MS) {
          quotes[sym] = {
            price: hit.price,
            previousClose: hit.previousClose,
            change: hit.change,
            changePercent: hit.changePercent,
            marketTime: hit.marketTime,
            source: hit.source,
          };
        } else {
          toFetch.push(sym);
        }
      }

      let dhanResolvedCount = 0;

      // 1. Broker Priority: Query DhanHQ v2 MarketFeed Quote when user has connected Dhan
      if (hasLiveDhan && toFetch.length > 0) {
        try {
          const idxInstruments: number[] = [];
          const idxSymBySecId = new Map<number, string[]>();
          const eqInstruments: number[] = [];
          const eqSymBySecId = new Map<number, string[]>();

          const needEq = toFetch.some((s) => !DHAN_BATCH_INDEX_MAP[s] && s.endsWith('.NS'));
          const scripMap = needEq ? await getDhanNseEqScripMap() : null;

          for (const sym of toFetch) {
            const idxId = DHAN_BATCH_INDEX_MAP[sym];
            if (idxId) {
              if (!idxSymBySecId.has(idxId)) idxInstruments.push(idxId);
              idxSymBySecId.set(idxId, [...(idxSymBySecId.get(idxId) || []), sym]);
              continue;
            }
            if (scripMap && sym.endsWith('.NS')) {
              const bare = sym.replace(/\.NS$/i, '');
              const secId = scripMap.get(bare);
              if (secId) {
                if (!eqSymBySecId.has(secId)) eqInstruments.push(secId);
                eqSymBySecId.set(secId, [...(eqSymBySecId.get(secId) || []), sym]);
              }
            }
          }

          const instrumentsBody: Record<string, number[]> = {};
          if (idxInstruments.length > 0) instrumentsBody.IDX_I = idxInstruments;
          if (eqInstruments.length > 0) instrumentsBody.NSE_EQ = eqInstruments;

          if (Object.keys(instrumentsBody).length > 0) {
            const dhanResp = await fetch('https://api.dhan.co/v2/marketfeed/quote', {
              method: 'POST',
              headers: {
                'access-token': accessToken,
                'client-id': clientId,
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify(instrumentsBody),
              signal: AbortSignal.timeout(4500),
            });

            if (dhanResp.ok) {
              const dhanJson = (await dhanResp.json()) as {
                data?: Record<string, Record<string, { last_price?: number; net_change?: number; ohlc?: { close?: number } }>>;
              };
              const segData = dhanJson?.data || {};

              const applySegment = (segKey: string, mapRef: Map<number, string[]>) => {
                const segBucket = segData[segKey];
                if (!segBucket || typeof segBucket !== 'object') return;
                for (const [secId, syms] of mapRef.entries()) {
                  const q = segBucket[String(secId)] || segBucket[secId as unknown as string];
                  const price = Number(q?.last_price ?? 0);
                  if (!Number.isFinite(price) || price <= 0) continue;
                  const netChg = typeof q?.net_change === 'number' ? q.net_change : null;
                  const ohlcClose = Number(q?.ohlc?.close ?? 0);
                  const prevClose =
                    netChg !== null
                      ? Number((price - netChg).toFixed(2))
                      : ohlcClose > 0
                      ? ohlcClose
                      : price;
                  const change = netChg !== null ? Number(netChg.toFixed(2)) : Number((price - prevClose).toFixed(2));
                  const changePercent = prevClose > 0 ? Number(((change / prevClose) * 100).toFixed(2)) : 0;

                  for (const s of syms) {
                    const entry = {
                      price: Number(price.toFixed(2)),
                      previousClose: prevClose,
                      change,
                      changePercent,
                      marketTime: now,
                      source: 'DHAN_LIVE',
                    };
                    liveBatchQuoteCache.set(`DHAN:${s}`, { timestamp: now, ...entry });
                    quotes[s] = entry;
                    dhanResolvedCount++;
                  }
                }
              };

              applySegment('IDX_I', idxSymBySecId);
              applySegment('NSE_EQ', eqSymBySecId);
            }
          }
        } catch {
          // Graceful fallback to Yahoo Finance for remaining unresolved symbols
        }
      }

      // 2. Global 11 Symbols + Multi-Website Indian Live Fallback
      const remainingAfterDhan = toFetch.filter((sym) => !quotes[sym]);
      if (remainingAfterDhan.length > 0) {
        const aliasMap: Record<string, string> = { 'BTC-USD': 'BTCUSD', 'ETH-USD': 'ETHUSDT.P', 'SOL-USD': 'SOLUSD' };
        const hasGlobalSyms = remainingAfterDhan.some((s) => Boolean(GLOBAL_CANDLE_ALIAS[s] || aliasMap[s]));
        const globalMap = hasGlobalSyms ? await fetchGlobalLiveTicksSnapshot(now) : {};
        for (const sym of remainingAfterDhan) {
          const g = globalMap[sym] || (aliasMap[sym] ? globalMap[aliasMap[sym]] : undefined);
          if (g) {
            const entry = {
              price: g.price,
              previousClose: Number((g.price - g.change).toFixed(g.decimals)),
              change: g.change,
              changePercent: g.changePercent,
              marketTime: g.timestamp,
              source: g.source,
            };
            liveBatchQuoteCache.set(`YAHOO:${sym}`, { timestamp: now, ...entry });
            quotes[sym] = entry;
          }
        }
      }

      const remainingAfterGlobal = toFetch.filter((sym) => !quotes[sym]);
      if (remainingAfterGlobal.length > 0) {
        const needsNseIdx = remainingAfterGlobal.some((s) =>
          ['^NSEI', '^NSEBANK', 'NIFTY_FIN_SERVICE.NS', '^NSEMDCP50', '^NSMIDCP', '^CNXIT', '^CNXAUTO', '^CNXFMCG', '^CNXPHARMA', '^CNXMETAL', '^CNXPSUBANK'].includes(s)
        );
        const needsSensex = remainingAfterGlobal.includes('^BSESN');

        const [nseMap, mcSensex, tvBatch] = await Promise.all([
          needsNseIdx ? fetchNseOfficialAllIndices(now) : Promise.resolve({} as Record<string, LiveQuoteRecord>),
          needsSensex ? fetchMoneycontrolIndex('in%3BSEN', 'sensex', '^BSESN', 'BSE SENSEX', now) : Promise.resolve(null),
          fetchTradingViewIndiaBatch(remainingAfterGlobal, now),
        ]);

        for (const sym of remainingAfterGlobal) {
          const picked =
            nseMap[sym] ||
            (sym === '^BSESN' ? mcSensex : null) ||
            tvBatch[sym];
          if (picked) {
            const entry = {
              price: picked.price,
              previousClose: picked.previousClose,
              change: picked.change,
              changePercent: picked.changePercent,
              marketTime: picked.marketTime,
              source: picked.source,
            };
            liveBatchQuoteCache.set(`YAHOO:${sym}`, { timestamp: now, ...entry });
            quotes[sym] = entry;
          }
        }
      }

      // 3. Per-symbol fallback: Groww Live Equity -> Yahoo Finance (query1 -> query2)
      const remainingToFetch = toFetch.filter((sym) => !quotes[sym]);
      const CHUNK_SIZE = 10;
      for (let i = 0; i < remainingToFetch.length; i += CHUNK_SIZE) {
        const chunk = remainingToFetch.slice(i, i + CHUNK_SIZE);
        await Promise.allSettled(
          chunk.map(async (sym) => {
            const growwQ = await fetchGrowwLiveEquity(sym, now);
            if (growwQ) {
              const entry = {
                price: growwQ.price,
                previousClose: growwQ.previousClose,
                change: growwQ.change,
                changePercent: growwQ.changePercent,
                marketTime: growwQ.marketTime,
                source: growwQ.source,
              };
              liveBatchQuoteCache.set(`YAHOO:${sym}`, { timestamp: now, ...entry });
              quotes[sym] = entry;
              return;
            }

            for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
              try {
                const url = `https://${host}/v8/finance/chart/${encodeURIComponent(sym)}?interval=1d&range=1d&_=${now}`;
                const resp = await fetch(url, {
                  headers: { 'User-Agent': BROWSER_USER_AGENT },
                  signal: AbortSignal.timeout(4000),
                });
                if (!resp.ok) continue;
                const data = (await resp.json()) as {
                  chart?: {
                    result?: Array<{
                      meta?: {
                        regularMarketPrice?: number;
                        chartPreviousClose?: number;
                        previousClose?: number;
                        regularMarketChange?: number;
                        regularMarketChangePercent?: number;
                        regularMarketTime?: number;
                      };
                    }>;
                  };
                };
                const meta = data?.chart?.result?.[0]?.meta;
                if (!meta || typeof meta.regularMarketPrice !== 'number' || meta.regularMarketPrice <= 0) {
                  continue;
                }
                const price = meta.regularMarketPrice;
                const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
                const change = meta.regularMarketChange ?? price - prev;
                const changePercent = meta.regularMarketChangePercent ?? (prev > 0 ? (change / prev) * 100 : 0);
                const entry = {
                  price: Number(price.toFixed(2)),
                  previousClose: Number(prev.toFixed(2)),
                  change: Number(change.toFixed(2)),
                  changePercent: Number(changePercent.toFixed(2)),
                  marketTime: meta.regularMarketTime ? meta.regularMarketTime * 1000 : now,
                  source: 'YAHOO_LIVE',
                };
                liveBatchQuoteCache.set(`YAHOO:${sym}`, { timestamp: now, ...entry });
                quotes[sym] = entry;
                return;
              } catch {
                // Retry query2 mirror
              }
            }
          })
        );
      }

      if (liveBatchQuoteCache.size > 300) {
        const oldest = liveBatchQuoteCache.keys().next().value;
        if (oldest) liveBatchQuoteCache.delete(oldest);
      }

      const feedSource =
        dhanResolvedCount > 0 || Object.values(quotes).some((q) => q.source === 'DHAN_LIVE')
          ? 'DHAN_LIVE'
          : Object.values(quotes).some((q) => q.source === 'NSE_OFFICIAL_LIVE' || q.source === 'TRADINGVIEW_LIVE' || q.source === 'GROWW_LIVE')
          ? 'MULTI_SITE_LIVE'
          : 'YAHOO_LIVE';

      res.json({ ok: true, feedSource, timestamp: now, count: Object.keys(quotes).length, quotes });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: message });
    }
  });

  app.post('/api/scanner/candles', async (req: Request, res: Response) => {
    try {
      const rawSymbols = req.body?.symbols;
      if (!Array.isArray(rawSymbols) || rawSymbols.length === 0 || rawSymbols.length > 45) {
        res.status(400).json({ error: 'Provide between 1 and 45 valid symbols.' });
        return;
      }

      const interval =
        typeof req.body?.interval === 'string' && ALLOWED_SCANNER_INTERVALS.has(req.body.interval)
          ? req.body.interval
          : '1d';
      const range =
        typeof req.body?.range === 'string' && ALLOWED_SCANNER_RANGES.has(req.body.range)
          ? req.body.range
          : '3mo';

      const cleanSymbols: string[] = [];
      const seen = new Set<string>();
      for (const s of rawSymbols) {
        if (typeof s !== 'string') continue;
        const norm = s.trim().toUpperCase();
        if (SYMBOL_REGEX.test(norm) && !seen.has(norm)) {
          seen.add(norm);
          cleanSymbols.push(norm);
        }
      }

      if (cleanSymbols.length === 0) {
        res.status(400).json({ error: 'No valid ticker symbols provided.' });
        return;
      }

      const candlesBySymbol: Record<string, ScannerBar[]> = {};
      const errors: Array<{ symbol: string; error: string }> = [];
      let cachedCount = 0;

      const force = Boolean(req.body?.force);

      // Batch in chunks of 6 to stay friendly to upstream Yahoo Finance
      const CHUNK_SIZE = 6;
      for (let i = 0; i < cleanSymbols.length; i += CHUNK_SIZE) {
        const chunk = cleanSymbols.slice(i, i + CHUNK_SIZE);
        const settled = await Promise.allSettled(
          chunk.map(async (sym) => {
            const out = await fetchSingleYahooCandles(sym, interval, range, force);
            return { sym, ...out };
          })
        );
        for (let idx = 0; idx < settled.length; idx++) {
          const item = settled[idx];
          const sym = chunk[idx];
          if (item.status === 'fulfilled') {
            candlesBySymbol[sym] = item.value.bars;
            if (item.value.cached) cachedCount++;
          } else {
            errors.push({
              symbol: sym,
              error: item.reason instanceof Error ? item.reason.message : String(item.reason),
            });
          }
        }
      }

      res.json({
        status: 'SCANNER_OK',
        interval,
        range,
        requested: cleanSymbols.length,
        returned: Object.keys(candlesBySymbol).length,
        cachedCount,
        fetchedAt: Date.now(),
        candlesBySymbol,
        errors,
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ status: 'ERROR', error: message });
    }
  });

  app.use('/api/tv-scan', async (req: Request, res: Response) => {
    try {
      const safePath = req.url.startsWith('/') ? req.url : `/${req.url}`;
      const targetUrl = new URL(safePath, 'https://scanner.tradingview.com');
      if (targetUrl.origin !== 'https://scanner.tradingview.com') {
        res.status(400).json({ error: 'Invalid proxy target' });
        return;
      }

      const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
      const upstream = await fetch(targetUrl.toString(), {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': BROWSER_USER_AGENT,
          Accept: 'application/json, text/plain, */*',
        },
        body: hasBody ? JSON.stringify(req.body ?? {}) : undefined,
      });

      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
      res.send(text);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  app.use('/api/yahoo-chart', async (req: Request, res: Response) => {
    try {
      const safePath = req.url.startsWith('/') ? req.url : `/${req.url}`;
      const targetUrl = new URL(safePath, 'https://query1.finance.yahoo.com');
      if (targetUrl.origin !== 'https://query1.finance.yahoo.com') {
        res.status(400).json({ error: 'Invalid proxy target' });
        return;
      }

      const upstream = await fetch(targetUrl.toString(), {
        method: req.method,
        headers: {
          'User-Agent': BROWSER_USER_AGENT,
          Accept: '*/*',
        },
      });

      const text = await upstream.text();
      res.status(upstream.status);
      res.setHeader('Content-Type', upstream.headers.get('content-type') || 'application/json');
      res.send(text);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(502).json({ error: message });
    }
  });

  // ===========================================================================
  // 24x7 ALWAYS-ON ALGOS 5.0 SERVER DAEMON (Survives browser closes & reloads)
  // ===========================================================================
  interface DaemonLogEntry {
    id: string;
    time: string;
    level: 'INFO' | 'SIGNAL' | 'EXECUTION' | 'RISK' | 'EXIT';
    message: string;
  }
  interface DaemonPosition {
    id: string;
    symbol: string;
    shortCode: string;
    strategyCode: string;
    side: 'BUY' | 'SELL';
    entry: number;
    stop: number;
    initialStop?: number;
    peakPrice?: number;
    trailingStage?: TrailingStage;
    trailingSlActive?: boolean;
    target: number;
    quantity: number;
    ltp?: number;
    status: 'OPEN' | 'TARGET_HIT' | 'SL_HIT' | 'TRAIL_SL_HIT' | 'SQUARED_OFF';
    exitPrice?: number;
    realizedPnl?: number;
    recordedAt: string;
    recordedDateKey?: string;
    closedAtMs?: number;
    instrumentType?: 'OPTION' | 'FUTURES';
    underlyingSymbol?: string;
    optionSymbol?: string;
    optionType?: 'CE' | 'PE';
    strike?: number;
    expiry?: string;
    lotSize?: number;
    lots?: number;
    spotAtEntry?: number;
    spotAtLastOc?: number;
    lastOcPremium?: number;
    lastOcTs?: number;
    delta?: number;
  }
  interface DaemonRiskConfig {
    indiaRiskPerTradePct: number;
    indiaMaxDailyLossPct: number;
    indiaMaxOpenPositions: number;
    globalCapitalUsd: number;
    globalRiskPerTradeUsd: number;
    globalMaxDailyLossUsd: number;
    globalMaxOpenPositions: number;
    slCooldownMinutes: number;
    strictSkillGuard: boolean;
    pauseIndiaNewEntries: boolean;
  }
  const DEFAULT_DAEMON_RISK_CONFIG: DaemonRiskConfig = {
    indiaRiskPerTradePct: 1.0,
    indiaMaxDailyLossPct: 3.0,
    indiaMaxOpenPositions: 3,
    globalCapitalUsd: 25000,
    globalRiskPerTradeUsd: 200,
    globalMaxDailyLossUsd: 600,
    globalMaxOpenPositions: 4,
    slCooldownMinutes: 45,
    strictSkillGuard: true,
    pauseIndiaNewEntries: false,
  };
  let strictSkillGuardRef = true;
  let pauseIndiaEntriesRef = false;
  interface DaemonTradeAlertEvent {
    id: string;
    kind: 'OPEN' | 'EXIT';
    symbol: string;
    shortCode: string;
    side: 'BUY' | 'SELL';
    strategyLabel: string;
    price: number;
    stopLoss?: number;
    target?: number;
    pnlText?: string;
    title: string;
    body: string;
    timestampMs: number;
    timeLabel: string;
  }
  interface DaemonAlertConfig {
    enabled: boolean;
    notifyOnOpen: boolean;
    notifyOnExit: boolean;
    ntfyEnabled: boolean;
    ntfyTopic: string;
    telegramBotToken: string;
    telegramChatId: string;
    whatsappEnabled: boolean;
    whatsappPhone: string;
    whatsappProvider: 'callmebot' | 'meta_cloud' | 'twilio';
    whatsappApiKey: string;
    whatsappPhoneNumberId: string;
    whatsappAccessToken: string;
    whatsappTwilioSid: string;
    whatsappTwilioToken: string;
    whatsappTwilioFrom: string;
    lastAlertAt: string | null;
    lastAlertSummary: string | null;
    lastAlertError: string | null;
  }
  interface Algos5DaemonState {
    enabled: boolean;
    autoExecute: boolean;
    permanentAuto: boolean;
    lastPausedDate: string | null;
    marketOpen: boolean;
    marketStatus: string;
    cycleSeconds: number;
    cycleCount: number;
    lastRunAt: string | null;
    lastSignalsCount: number;
    capital: number;
    riskConfig?: DaemonRiskConfig;
    positions: DaemonPosition[];
    globalTrades?: FusionPaperTrade[];
    seenGlobalKeys?: string[];
    globalLastRunAt?: string | null;
    globalActiveSetups?: number;
    ema921Signals?: Ema921Signal[];
    nr4Signals?: Nr4Signal[];
    blockedTrades?: BlockedTradeRecord[];
    alertConfig?: DaemonAlertConfig;
    recentAlertEvents?: DaemonTradeAlertEvent[];
    logs: DaemonLogEntry[];
  }

  const DAEMON_DATA_DIR = path.resolve(process.cwd(), 'data');
  const DAEMON_STATE_FILE = path.join(DAEMON_DATA_DIR, 'algos5_daemon_state.json');
  const LEGACY_DAEMON_STATE_FILE = '/tmp/algos5_daemon_state.json';

  const NSE_HOLIDAYS_SET = new Set<string>([
    '2026-01-26', '2026-03-03', '2026-03-21', '2026-04-03', '2026-04-14',
    '2026-05-01', '2026-05-27', '2026-08-15', '2026-09-04', '2026-10-02',
    '2026-10-20', '2026-11-09', '2026-11-10', '2026-11-24', '2026-12-25',
  ]);

  const getIstDateKey = (): string =>
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());

  const getNseTradingStatusIst = (): {
    canTrade: boolean;
    canOpenNewTrades: boolean;
    isSquareOffWindow: boolean;
    statusCode: string;
    statusText: string;
    dateKey: string;
  } => {
    const now = new Date();
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(now);

    const getPart = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
    const dateKey = `${getPart('year')}-${getPart('month')}-${getPart('day')}`;
    const weekday = getPart('weekday');
    const hour = Number(getPart('hour')) % 24;
    const minute = Number(getPart('minute'));
    const totalMinutes = hour * 60 + minute;

    if (weekday === 'Sat' || weekday === 'Sun') {
      return {
        canTrade: false,
        canOpenNewTrades: false,
        isSquareOffWindow: false,
        statusCode: 'WEEKEND',
        statusText: 'Market Closed (Weekend)',
        dateKey,
      };
    }
    if (NSE_HOLIDAYS_SET.has(dateKey)) {
      return {
        canTrade: false,
        canOpenNewTrades: false,
        isSquareOffWindow: false,
        statusCode: 'HOLIDAY',
        statusText: 'Market Closed (NSE Holiday)',
        dateKey,
      };
    }
    if (totalMinutes >= 540 && totalMinutes < 555) {
      return {
        canTrade: false,
        canOpenNewTrades: false,
        isSquareOffWindow: false,
        statusCode: 'PRE_OPEN',
        statusText: 'Pre-Market Session (Opens 09:15 AM IST)',
        dateKey,
      };
    }
    if (totalMinutes >= 555 && totalMinutes < 915) {
      let canOpenNewTrades = totalMinutes < 885;
      let statusText = canOpenNewTrades
        ? 'NSE / BSE Market Open (Trading Hours)'
        : 'NSE Pre-Close Window (Monitoring Open Positions Only)';
      if (pauseIndiaEntriesRef) {
        canOpenNewTrades = false;
        statusText = 'NSE New Entries Paused by AI Guard (Monitoring Open Positions)';
      } else if (strictSkillGuardRef) {
        // Indian Day Trader Skill window: 09:30–14:30 IST (blocks opening chase 09:15–09:30 & hazard window 14:30+)
        canOpenNewTrades = totalMinutes >= 570 && totalMinutes < 870;
        statusText =
          totalMinutes < 570
            ? 'Opening Range Observation (09:15–09:30 IST · Wait for ORH/ORL)'
            : totalMinutes >= 870
            ? 'Hazard Window Lock (14:30+ IST · New Entries Blocked)'
            : 'NSE Primary Execution Window (09:30–14:30 IST)';
      }
      return {
        canTrade: true,
        canOpenNewTrades,
        isSquareOffWindow: false,
        statusCode: 'OPEN',
        statusText,
        dateKey,
      };
    }
    if (totalMinutes >= 915 && totalMinutes < 930) {
      return {
        canTrade: false,
        canOpenNewTrades: false,
        isSquareOffWindow: true,
        statusCode: 'AUTO_SQUARE_OFF',
        statusText: 'Auto Square-Off Window (03:15–03:30 PM IST)',
        dateKey,
      };
    }
    if (totalMinutes >= 930 && totalMinutes < 960) {
      return {
        canTrade: false,
        canOpenNewTrades: false,
        isSquareOffWindow: false,
        statusCode: 'POST_CLOSE',
        statusText: 'Post-Market Session (Closed)',
        dateKey,
      };
    }
    return {
      canTrade: false,
      canOpenNewTrades: false,
      isSquareOffWindow: false,
      statusCode: 'CLOSED',
      statusText: 'Market Closed (Off-Hours)',
      dateKey,
    };
  };

  const DAEMON_INDEX_LABELS: Record<string, string> = {
    '^NSEI': 'NIFTY 50',
    '^NSEBANK': 'BANK NIFTY',
    'NIFTY_FIN_SERVICE.NS': 'FINNIFTY',
    '^BSESN': 'SENSEX',
    '^NSEMDCP50': 'MIDCAP 50',
    '^NSMIDCP': 'NIFTY NEXT 50',
    '^CNXIT': 'NIFTY IT',
    '^CNXAUTO': 'NIFTY AUTO',
    '^CNXPHARMA': 'NIFTY PHARMA',
    '^CNXMETAL': 'NIFTY METAL',
    '^CNXFMCG': 'NIFTY FMCG',
    '^CNXPSUBANK': 'PSU BANK',
  };

  const DAEMON_SYMBOLS = Object.keys(DAEMON_INDEX_LABELS);
  const DAEMON_INDEX_SET = new Set<string>(DAEMON_SYMBOLS);

  const loadDaemonState = (): Algos5DaemonState => {
    const todayIst = getIstDateKey();
    const stateFileToRead = fs.existsSync(DAEMON_STATE_FILE)
      ? DAEMON_STATE_FILE
      : fs.existsSync(LEGACY_DAEMON_STATE_FILE)
      ? LEGACY_DAEMON_STATE_FILE
      : null;
    try {
      if (stateFileToRead) {
        const parsed = JSON.parse(fs.readFileSync(stateFileToRead, 'utf-8')) as Partial<Algos5DaemonState>;
        const permanentAuto = parsed.permanentAuto ?? true;
        // When permanentAuto is ON, always auto-arm on server boot/restart
        const enabled = permanentAuto ? true : parsed.enabled ?? true;
        const autoExecute = permanentAuto ? true : parsed.autoExecute ?? true;
        const mkt = getNseTradingStatusIst();
        const rawGlobal = Array.isArray(parsed.globalTrades) ? parsed.globalTrades.slice(0, 120) : [];
        const seenOpenSyms = new Set<string>();
        const seenOpenCorrGroups = new Set<string>();
        let sanitizedPhantomCount = 0;
        const cleanedGlobal = rawGlobal
          .filter((t) => {
            if (t.symbol === 'NVDA') return false;
            if (t.status !== 'OPEN') return true;
            // Purge phantom backdated entries where confirm candle predated trade open by > 6h (e.g. yesterday's 30m price)
            const idMatch = typeof t.id === 'string' ? t.id.match(/^PT-24X7-(\d+)-/) : null;
            const openedMs = idMatch ? Number(idMatch[1]) : 0;
            const sigParts = typeof t.signalKey === 'string' ? t.signalKey.split('|') : [];
            const confirmMs = sigParts[2] ? Date.parse(sigParts[2]) : NaN;
            if (
              openedMs > 0 &&
              Number.isFinite(confirmMs) &&
              (t.pairId === 'DAILY_30M' || t.pairId === '4H_5M' || t.pairId === '1H_5M') &&
              openedMs - confirmMs > 6 * 3600_000
            ) {
              sanitizedPhantomCount += 1;
              return false;
            }
            const corrGroup = getCorrelationGroup(t.symbol);
            if (seenOpenSyms.has(t.symbol) || seenOpenCorrGroups.has(corrGroup)) {
              sanitizedPhantomCount += 1;
              return false;
            }
            seenOpenSyms.add(t.symbol);
            seenOpenCorrGroups.add(corrGroup);
            return true;
          })
          .map((t) => {
            const tick = getInstrumentTickSize(t.ltp || t.entry, 'GLOBAL');
            const initSl = t.initialStopLoss && t.initialStopLoss > 0 ? t.initialStopLoss : t.stopLoss;
            const anchorRisk = getAnchorRisk(t.entry, t.stopLoss, initSl, tick);
            const dir = t.side === 'BUY' ? 1 : -1;
            const curPx = t.ltp && t.ltp > 0 ? t.ltp : t.entry;
            const fixedR =
              t.status === 'OPEN'
                ? Number((((curPx - t.entry) * dir) / anchorRisk).toFixed(2))
                : Number((((t.realizedPnl || 0) / Math.max(0.01, t.quantity * anchorRisk))).toFixed(2));
            return {
              ...t,
              initialStopLoss: initSl,
              peakPrice: t.peakPrice && t.peakPrice > 0 ? t.peakPrice : curPx,
              rMultiple: Number.isFinite(fixedR) ? fixedR : t.rMultiple,
            };
          });
        const rawPositions = Array.isArray(parsed.positions) ? parsed.positions.slice(0, 60) : [];
        let legacySpotClosedCount = 0;
        const cleanedPositions = rawPositions
          .filter((p) => DAEMON_INDEX_SET.has(p.symbol) || DAEMON_INDEX_SET.has(p.underlyingSymbol || ''))
          .map((p) => {
            // Migrate any pre-existing OPEN India Spot positions so active India book runs 100% Option Premiums (CE/PE)
            if (p.status === 'OPEN' && p.instrumentType !== 'OPTION') {
              legacySpotClosedCount += 1;
              const dir = p.side === 'SELL' ? -1 : 1;
              const exitPx = p.ltp && p.ltp > 0 ? p.ltp : p.entry;
              const pnl = Number(((exitPx - p.entry) * p.quantity * dir).toFixed(2));
              return {
                ...p,
                status: 'SQUARED_OFF' as const,
                exitPrice: exitPx,
                realizedPnl: pnl,
                closedAtMs: Date.now(),
              };
            }
            return p;
          });
        const purgedStockCount = rawPositions.length - cleanedPositions.length;
        const baseLogs = Array.isArray(parsed.logs) ? parsed.logs.slice(0, 60) : [];
        if (purgedStockCount > 0) {
          baseLogs.unshift({
            id: `purge-stocks-${Date.now()}`,
            time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
            level: 'INFO',
            message: `Stock filter active: removed ${purgedStockCount} stock position(s). Only India Index Options & Global Futures allowed.`,
          });
        }
        if (legacySpotClosedCount > 0) {
          baseLogs.unshift({
            id: `opt-migrate-${Date.now()}`,
            time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
            level: 'RISK',
            message: `India Option-Only Upgrade: Closed ${legacySpotClosedCount} legacy Spot index open trade(s). New India signals execute strictly in ATM/ITM Option Premiums (CE/PE).`,
          });
        }
        if (sanitizedPhantomCount > 0) {
          baseLogs.unshift({
            id: `sanitize-global-${Date.now()}`,
            time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
            level: 'RISK',
            message: `Algo Audit Cleanup: Removed ${sanitizedPhantomCount} stale/duplicate-Gold open trade(s) and anchored R-multiples to initial SL.`,
          });
        }
        const defaultNtfyTopic = `smc-algo-${crypto.randomBytes(4).toString('hex')}`;
        const rawAlert = (parsed.alertConfig || {}) as Partial<DaemonAlertConfig>;
        const rawWaProvider = rawAlert.whatsappProvider;
        const waProvider: 'callmebot' | 'meta_cloud' | 'twilio' =
          rawWaProvider === 'meta_cloud' || rawWaProvider === 'twilio' ? rawWaProvider : 'callmebot';
        const alertConfig: DaemonAlertConfig = {
          enabled: rawAlert.enabled ?? true,
          notifyOnOpen: rawAlert.notifyOnOpen ?? true,
          notifyOnExit: rawAlert.notifyOnExit ?? true,
          ntfyEnabled: rawAlert.ntfyEnabled ?? true,
          ntfyTopic:
            (typeof rawAlert.ntfyTopic === 'string' && rawAlert.ntfyTopic.trim()) ||
            (process.env.NTFY_TOPIC || '').trim() ||
            defaultNtfyTopic,
          telegramBotToken:
            (typeof rawAlert.telegramBotToken === 'string' && rawAlert.telegramBotToken.trim()) ||
            (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
          telegramChatId:
            (typeof rawAlert.telegramChatId === 'string' && rawAlert.telegramChatId.trim()) ||
            (process.env.TELEGRAM_CHAT_ID || '').trim(),
          whatsappEnabled: rawAlert.whatsappEnabled ?? Boolean((process.env.WHATSAPP_CALLMEBOT_API_KEY || '').trim()),
          whatsappPhone:
            (typeof rawAlert.whatsappPhone === 'string' && rawAlert.whatsappPhone.trim()) ||
            (process.env.WHATSAPP_PHONE || '917870641435').trim(),
          whatsappProvider: waProvider,
          whatsappApiKey:
            (typeof rawAlert.whatsappApiKey === 'string' && rawAlert.whatsappApiKey.trim()) ||
            (process.env.WHATSAPP_CALLMEBOT_API_KEY || '').trim(),
          whatsappPhoneNumberId:
            (typeof rawAlert.whatsappPhoneNumberId === 'string' && rawAlert.whatsappPhoneNumberId.trim()) ||
            (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
          whatsappAccessToken:
            (typeof rawAlert.whatsappAccessToken === 'string' && rawAlert.whatsappAccessToken.trim()) ||
            (process.env.WHATSAPP_CLOUD_TOKEN || '').trim(),
          whatsappTwilioSid:
            (typeof rawAlert.whatsappTwilioSid === 'string' && rawAlert.whatsappTwilioSid.trim()) ||
            (process.env.TWILIO_ACCOUNT_SID || '').trim(),
          whatsappTwilioToken:
            (typeof rawAlert.whatsappTwilioToken === 'string' && rawAlert.whatsappTwilioToken.trim()) ||
            (process.env.TWILIO_AUTH_TOKEN || '').trim(),
          whatsappTwilioFrom:
            (typeof rawAlert.whatsappTwilioFrom === 'string' && rawAlert.whatsappTwilioFrom.trim()) ||
            (process.env.TWILIO_WHATSAPP_FROM || '').trim(),
          lastAlertAt: rawAlert.lastAlertAt ?? null,
          lastAlertSummary: rawAlert.lastAlertSummary ?? null,
          lastAlertError: rawAlert.lastAlertError ?? null,
        };
        const rawRisk = (parsed.riskConfig || {}) as Partial<DaemonRiskConfig>;
        const riskConfig: DaemonRiskConfig = {
          indiaRiskPerTradePct: Number.isFinite(rawRisk.indiaRiskPerTradePct) ? Math.max(0.5, Math.min(5, Number(rawRisk.indiaRiskPerTradePct))) : DEFAULT_DAEMON_RISK_CONFIG.indiaRiskPerTradePct,
          indiaMaxDailyLossPct: Number.isFinite(rawRisk.indiaMaxDailyLossPct) ? Math.max(1, Math.min(15, Number(rawRisk.indiaMaxDailyLossPct))) : DEFAULT_DAEMON_RISK_CONFIG.indiaMaxDailyLossPct,
          indiaMaxOpenPositions: Number.isFinite(rawRisk.indiaMaxOpenPositions) ? Math.max(1, Math.min(6, Math.round(Number(rawRisk.indiaMaxOpenPositions)))) : DEFAULT_DAEMON_RISK_CONFIG.indiaMaxOpenPositions,
          globalCapitalUsd: Number.isFinite(rawRisk.globalCapitalUsd) ? Math.max(1000, Number(rawRisk.globalCapitalUsd)) : DEFAULT_DAEMON_RISK_CONFIG.globalCapitalUsd,
          globalRiskPerTradeUsd: Number.isFinite(rawRisk.globalRiskPerTradeUsd) ? Math.max(25, Number(rawRisk.globalRiskPerTradeUsd)) : DEFAULT_DAEMON_RISK_CONFIG.globalRiskPerTradeUsd,
          globalMaxDailyLossUsd: Number.isFinite(rawRisk.globalMaxDailyLossUsd) ? Math.max(100, Number(rawRisk.globalMaxDailyLossUsd)) : DEFAULT_DAEMON_RISK_CONFIG.globalMaxDailyLossUsd,
          globalMaxOpenPositions: Number.isFinite(rawRisk.globalMaxOpenPositions) ? Math.max(1, Math.min(10, Math.round(Number(rawRisk.globalMaxOpenPositions)))) : DEFAULT_DAEMON_RISK_CONFIG.globalMaxOpenPositions,
          slCooldownMinutes: Number.isFinite(rawRisk.slCooldownMinutes) ? Math.max(15, Math.min(240, Math.round(Number(rawRisk.slCooldownMinutes)))) : DEFAULT_DAEMON_RISK_CONFIG.slCooldownMinutes,
          strictSkillGuard: typeof rawRisk.strictSkillGuard === 'boolean' ? rawRisk.strictSkillGuard : DEFAULT_DAEMON_RISK_CONFIG.strictSkillGuard,
          pauseIndiaNewEntries: typeof rawRisk.pauseIndiaNewEntries === 'boolean' ? rawRisk.pauseIndiaNewEntries : DEFAULT_DAEMON_RISK_CONFIG.pauseIndiaNewEntries,
        };
        strictSkillGuardRef = riskConfig.strictSkillGuard;
        pauseIndiaEntriesRef = riskConfig.pauseIndiaNewEntries;
        return {
          enabled,
          autoExecute,
          permanentAuto,
          lastPausedDate: permanentAuto ? null : parsed.lastPausedDate ?? null,
          marketOpen: mkt.canTrade,
          marketStatus: mkt.statusText,
          cycleSeconds: typeof parsed.cycleSeconds === 'number' ? Math.max(60, parsed.cycleSeconds) : 90,
          cycleCount: typeof parsed.cycleCount === 'number' ? parsed.cycleCount : 0,
          lastRunAt: parsed.lastRunAt ?? null,
          lastSignalsCount: typeof parsed.lastSignalsCount === 'number' ? parsed.lastSignalsCount : 0,
          capital: typeof parsed.capital === 'number' ? parsed.capital : 100000,
          riskConfig,
          positions: cleanedPositions,
          globalTrades: cleanedGlobal,
          seenGlobalKeys: Array.isArray(parsed.seenGlobalKeys) ? parsed.seenGlobalKeys.slice(-300) : [],
          globalLastRunAt: parsed.globalLastRunAt ?? null,
          globalActiveSetups: typeof parsed.globalActiveSetups === 'number' ? parsed.globalActiveSetups : 0,
          ema921Signals: Array.isArray(parsed.ema921Signals)
            ? parsed.ema921Signals.map((e) => {
                const opt = getEma921OptimalTimeframes(e.symbol);
                return {
                  ...e,
                  optimalTimeframes: opt,
                  autoTradeEligible: e.status === 'ENTRY_READY' && isEma921AutoEligible(e.symbol, e.timeframe),
                };
              })
            : [],
          nr4Signals: Array.isArray(parsed.nr4Signals)
            ? parsed.nr4Signals.map((n) => ({
                ...n,
                optimalTimeframes: getNr4OptimalTimeframes(n.symbol),
                autoTradeEligible: n.status === 'ENTRY_READY' && isNr4AutoEligible(n.symbol, n.timeframe),
              }))
            : [],
          blockedTrades: Array.isArray(parsed.blockedTrades) ? parsed.blockedTrades.slice(0, 40) : [],
          alertConfig,
          recentAlertEvents: Array.isArray(parsed.recentAlertEvents) ? parsed.recentAlertEvents.slice(0, 30) : [],
          logs: baseLogs.slice(0, 60),
        };
      }
    } catch {
      // Ignore corrupt cache and reinitialize
    }
    const mkt = getNseTradingStatusIst();
    const freshNtfyTopic = (process.env.NTFY_TOPIC || '').trim() || `smc-algo-${crypto.randomBytes(4).toString('hex')}`;
    return {
      enabled: true,
      autoExecute: true,
      permanentAuto: true,
      lastPausedDate: null,
      marketOpen: mkt.canTrade,
      marketStatus: mkt.statusText,
      cycleSeconds: 90,
      cycleCount: 0,
      lastRunAt: null,
      lastSignalsCount: 0,
      capital: 100000,
      riskConfig: { ...DEFAULT_DAEMON_RISK_CONFIG },
      positions: [],
      globalTrades: [],
      seenGlobalKeys: [],
      globalLastRunAt: null,
      globalActiveSetups: 0,
      ema921Signals: [],
      nr4Signals: [],
      blockedTrades: [],
      alertConfig: {
        enabled: true,
        notifyOnOpen: true,
        notifyOnExit: true,
        ntfyEnabled: true,
        ntfyTopic: freshNtfyTopic,
        telegramBotToken: (process.env.TELEGRAM_BOT_TOKEN || '').trim(),
        telegramChatId: (process.env.TELEGRAM_CHAT_ID || '').trim(),
        whatsappEnabled: Boolean((process.env.WHATSAPP_CALLMEBOT_API_KEY || '').trim()),
        whatsappPhone: (process.env.WHATSAPP_PHONE || '917870641435').trim(),
        whatsappProvider: 'callmebot',
        whatsappApiKey: (process.env.WHATSAPP_CALLMEBOT_API_KEY || '').trim(),
        whatsappPhoneNumberId: (process.env.WHATSAPP_PHONE_NUMBER_ID || '').trim(),
        whatsappAccessToken: (process.env.WHATSAPP_CLOUD_TOKEN || '').trim(),
        whatsappTwilioSid: (process.env.TWILIO_ACCOUNT_SID || '').trim(),
        whatsappTwilioToken: (process.env.TWILIO_AUTH_TOKEN || '').trim(),
        whatsappTwilioFrom: (process.env.TWILIO_WHATSAPP_FROM || '').trim(),
        lastAlertAt: null,
        lastAlertSummary: null,
        lastAlertError: null,
      },
      recentAlertEvents: [],
      logs: [
        {
          id: `boot-${Date.now()}`,
          time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
          level: 'INFO',
          message: `Algos 5.0 24/7 Daemon armed (${todayIst}) · Global 24/7 (9-21 EMA & NR4) + India NSE Indices (09:15–15:15 IST).`,
        },
      ],
    };
  };

  let daemonState: Algos5DaemonState = loadDaemonState();
  let daemonTimer: NodeJS.Timeout | null = null;
  let daemonCycleBusy = false;
  let daemonCycleStartedAtMs = 0;

  const saveDaemonState = () => {
    try {
      if (!fs.existsSync(DAEMON_DATA_DIR)) {
        fs.mkdirSync(DAEMON_DATA_DIR, { recursive: true });
      }
      fs.writeFileSync(DAEMON_STATE_FILE, JSON.stringify(daemonState), 'utf-8');
    } catch {
      // Ignore disk persistence error
    }
  };
  saveDaemonState();

  const addDaemonLog = (level: DaemonLogEntry['level'], message: string) => {
    daemonState.logs = [
      {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        time: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
        level,
        message,
      },
      ...daemonState.logs,
    ].slice(0, 60);
  };

  const recentBlockedTsMap = new Map<string, number>();
  const recordBlockedTrade = (entry: Omit<BlockedTradeRecord, 'id' | 'time'>) => {
    const dedupeKey = `${entry.symbol}|${entry.strategy}|${entry.side}`;
    const nowMs = Date.now();
    const prevMs = recentBlockedTsMap.get(dedupeKey) ?? 0;
    if (nowMs - prevMs < 15 * 60_000) return;
    recentBlockedTsMap.set(dedupeKey, nowMs);
    const timeStr = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
    const rec: BlockedTradeRecord = {
      id: `BLK-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      time: timeStr,
      ...entry,
    };
    daemonState.blockedTrades = [rec, ...(daemonState.blockedTrades || [])].slice(0, 40);
    addDaemonLog(
      'RISK',
      `[AI GUARD BLOCKED] ${entry.side} ${entry.shortCode} (${entry.strategy}): ${entry.reasons.join(' | ')}`
    );
  };

  const clientTradeAlertKeys = new Map<string, number>();

  const getPublicAlertStatus = () => {
    const cfg = daemonState.alertConfig;
    const rawWa = (cfg?.whatsappPhone || '').replace(/\D/g, '');
    const waNorm = rawWa.length === 10 ? `91${rawWa}` : rawWa;
    const hasWhatsappCreds =
      cfg?.whatsappProvider === 'callmebot'
        ? Boolean(cfg.whatsappApiKey)
        : cfg?.whatsappProvider === 'meta_cloud'
        ? Boolean(cfg.whatsappPhoneNumberId && cfg.whatsappAccessToken)
        : Boolean(cfg?.whatsappTwilioSid && cfg?.whatsappTwilioToken && cfg?.whatsappTwilioFrom);
    return {
      enabled: cfg?.enabled ?? true,
      notifyOnOpen: cfg?.notifyOnOpen ?? true,
      notifyOnExit: cfg?.notifyOnExit ?? true,
      ntfyEnabled: cfg?.ntfyEnabled ?? true,
      ntfyTopic: cfg?.ntfyTopic ?? '',
      hasTelegram: Boolean(cfg?.telegramBotToken && cfg?.telegramChatId),
      telegramChatId: cfg?.telegramChatId ?? '',
      whatsappEnabled: cfg?.whatsappEnabled ?? false,
      whatsappPhone: waNorm || '917870641435',
      whatsappProvider: cfg?.whatsappProvider ?? 'callmebot',
      hasWhatsappCreds,
      lastAlertAt: cfg?.lastAlertAt ?? null,
      lastAlertSummary: cfg?.lastAlertSummary ?? null,
      lastAlertError: cfg?.lastAlertError ?? null,
    };
  };

  async function dispatchServerTradeAlert(
    input: Omit<DaemonTradeAlertEvent, 'id' | 'timestampMs' | 'timeLabel'> & { dedupeKey?: string },
    isTest = false
  ): Promise<{ event: DaemonTradeAlertEvent; channels: Record<string, { ok: boolean; detail: string }> }> {
    const nowMs = Date.now();
    const timeLabel = new Date(nowMs).toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    const event: DaemonTradeAlertEvent = {
      id: `ALR-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
      kind: input.kind,
      symbol: input.symbol,
      shortCode: input.shortCode,
      side: input.side,
      strategyLabel: input.strategyLabel,
      price: input.price,
      stopLoss: input.stopLoss,
      target: input.target,
      pnlText: input.pnlText,
      title: input.title,
      body: input.body,
      timestampMs: nowMs,
      timeLabel,
    };

    if (!Array.isArray(daemonState.recentAlertEvents)) {
      daemonState.recentAlertEvents = [];
    }
    daemonState.recentAlertEvents = [event, ...daemonState.recentAlertEvents].slice(0, 30);

    const channels: Record<string, { ok: boolean; detail: string }> = {};
    const cfg = daemonState.alertConfig;
    if (!cfg || !cfg.enabled) {
      return { event, channels };
    }
    if (!isTest) {
      if (event.kind === 'OPEN' && !cfg.notifyOnOpen) return { event, channels };
      if (event.kind === 'EXIT' && !cfg.notifyOnExit) return { event, channels };
    }

    const jobs: Array<Promise<void>> = [];

    if (cfg.ntfyEnabled && cfg.ntfyTopic.trim()) {
      const topic = cfg.ntfyTopic.trim().replace(/[^A-Za-z0-9_-]/g, '');
      if (topic) {
        jobs.push(
          (async () => {
            try {
              const resp = await fetch(`https://ntfy.sh/${encodeURIComponent(topic)}`, {
                method: 'POST',
                headers: {
                  Title: event.title.slice(0, 120),
                  Priority: event.kind === 'OPEN' ? 'high' : 'default',
                  Tags:
                    event.kind === 'EXIT'
                      ? 'moneybag,checkered_flag'
                      : event.side === 'BUY'
                      ? 'chart_with_upwards_trend,bell'
                      : 'chart_with_downwards_trend,bell',
                },
                body: event.body,
                signal: AbortSignal.timeout(7000),
              });
              channels.ntfy = resp.ok
                ? { ok: true, detail: `Sent to ntfy.sh/${topic}` }
                : { ok: false, detail: `ntfy HTTP ${resp.status}` };
            } catch (e) {
              channels.ntfy = { ok: false, detail: e instanceof Error ? e.message : String(e) };
            }
          })()
        );
      }
    }

    if (cfg.telegramBotToken.trim() && cfg.telegramChatId.trim()) {
      jobs.push(
        (async () => {
          try {
            const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
            const resp = await fetch(`https://api.telegram.org/bot${cfg.telegramBotToken.trim()}/sendMessage`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                chat_id: cfg.telegramChatId.trim(),
                text: `<b>${esc(event.title)}</b>\n${esc(event.body)}`,
                parse_mode: 'HTML',
                disable_web_page_preview: true,
              }),
              signal: AbortSignal.timeout(7500),
            });
            const json = (await resp.json().catch(() => ({}))) as { ok?: boolean; description?: string };
            channels.telegram =
              resp.ok && json?.ok
                ? { ok: true, detail: 'Sent to Telegram' }
                : { ok: false, detail: json?.description || `Telegram HTTP ${resp.status}` };
          } catch (e) {
            channels.telegram = { ok: false, detail: e instanceof Error ? e.message : String(e) };
          }
        })()
      );
    }

    const rawWa = cfg.whatsappPhone.replace(/\D/g, '');
    const normWa = rawWa.length === 10 ? `91${rawWa}` : rawWa;
    if (cfg.whatsappEnabled && /^[0-9]{10,15}$/.test(normWa)) {
      const waText = `*${event.title}*\n${event.body}`;
      if (cfg.whatsappProvider === 'callmebot' && /^[A-Za-z0-9_-]{4,40}$/.test(cfg.whatsappApiKey.trim())) {
        jobs.push(
          (async () => {
            try {
              const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(normWa)}&text=${encodeURIComponent(waText)}&apikey=${encodeURIComponent(cfg.whatsappApiKey.trim())}`;
              const r = await fetch(url, { signal: AbortSignal.timeout(8500) });
              const txt = await r.text().catch(() => '');
              const cleanTxt = txt.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
              channels.whatsapp =
                r.ok && !/error|invalid|not registered|apikey/i.test(cleanTxt)
                  ? { ok: true, detail: `CallMeBot sent to +${normWa}` }
                  : { ok: false, detail: cleanTxt.slice(-140) || `CallMeBot HTTP ${r.status}` };
            } catch (e) {
              channels.whatsapp = { ok: false, detail: e instanceof Error ? e.message : String(e) };
            }
          })()
        );
      } else if (cfg.whatsappProvider === 'meta_cloud' && cfg.whatsappPhoneNumberId && cfg.whatsappAccessToken) {
        jobs.push(
          (async () => {
            try {
              const r = await fetch(`https://graph.facebook.com/v20.0/${cfg.whatsappPhoneNumberId.trim()}/messages`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${cfg.whatsappAccessToken.trim()}`,
                  'Content-Type': 'application/json',
                },
                body: JSON.stringify({
                  messaging_product: 'whatsapp',
                  to: normWa,
                  type: 'text',
                  text: { body: waText },
                }),
                signal: AbortSignal.timeout(8500),
              });
              channels.whatsapp = r.ok ? { ok: true, detail: `Meta WA sent to +${normWa}` } : { ok: false, detail: `Meta WA HTTP ${r.status}` };
            } catch (e) {
              channels.whatsapp = { ok: false, detail: e instanceof Error ? e.message : String(e) };
            }
          })()
        );
      } else if (cfg.whatsappProvider === 'twilio' && cfg.whatsappTwilioSid && cfg.whatsappTwilioToken && cfg.whatsappTwilioFrom) {
        jobs.push(
          (async () => {
            try {
              const params = new URLSearchParams({
                From: `whatsapp:+${cfg.whatsappTwilioFrom.replace(/\D/g, '')}`,
                To: `whatsapp:+${normWa}`,
                Body: waText,
              });
              const auth = Buffer.from(`${cfg.whatsappTwilioSid.trim()}:${cfg.whatsappTwilioToken.trim()}`).toString('base64');
              const r = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${cfg.whatsappTwilioSid.trim()}/Messages.json`, {
                method: 'POST',
                headers: { Authorization: `Basic ${auth}`, 'Content-Type': 'application/x-www-form-urlencoded' },
                body: params.toString(),
                signal: AbortSignal.timeout(8500),
              });
              channels.whatsapp = r.ok ? { ok: true, detail: `Twilio WA sent to +${normWa}` } : { ok: false, detail: `Twilio HTTP ${r.status}` };
            } catch (e) {
              channels.whatsapp = { ok: false, detail: e instanceof Error ? e.message : String(e) };
            }
          })()
        );
      }
    }

    if (jobs.length > 0) {
      await Promise.allSettled(jobs);
    }

    const errors = Object.entries(channels)
      .filter(([, v]) => !v.ok)
      .map(([k, v]) => `${k}: ${v.detail}`);
    cfg.lastAlertAt = timeLabel;
    cfg.lastAlertSummary = `${event.title} (${event.shortCode})`;
    cfg.lastAlertError = errors.length > 0 ? errors.join(' | ') : null;
    saveDaemonState();

    return { event, channels };
  }

  const calcWilderRsi = (closes: number[], period = 14): number | null => {
    if (closes.length <= period) return null;
    let avgGain = 0;
    let avgLoss = 0;
    for (let i = 1; i <= period; i++) {
      const diff = closes[i] - closes[i - 1];
      avgGain += Math.max(diff, 0) / period;
      avgLoss += Math.max(-diff, 0) / period;
    }
    for (let i = period + 1; i < closes.length; i++) {
      const diff = closes[i] - closes[i - 1];
      avgGain = (avgGain * (period - 1) + Math.max(diff, 0)) / period;
      avgLoss = (avgLoss * (period - 1) + Math.max(-diff, 0)) / period;
    }
    if (avgLoss === 0) return 100;
    const rs = avgGain / avgLoss;
    return 100 - 100 / (1 + rs);
  };

  const nseDaemonQuoteCache = new Map<string, { price: number; ts: number }>();

  async function resolveNsePositionLivePrices(
    openPositions: DaemonPosition[],
    forceFresh = false
  ): Promise<Map<string, number>> {
    const prices = new Map<string, number>();
    if (openPositions.length === 0) return prices;
    const now = Date.now();
    const syms = Array.from(new Set(openPositions.map((p) => p.symbol)));
    const toFetch: string[] = [];

    for (const s of syms) {
      const hit = nseDaemonQuoteCache.get(s);
      if (!forceFresh && hit && hit.price > 0 && now - hit.ts < 2000) {
        prices.set(s, hit.price);
      } else {
        toFetch.push(s);
      }
    }
    if (toFetch.length === 0) return prices;

    try {
      const needsSensex = toFetch.includes('^BSESN');
      const [nseMap, tvMap, mcSensex] = await Promise.all([
        fetchNseOfficialAllIndices(now),
        fetchTradingViewIndiaBatch(toFetch, now),
        needsSensex ? fetchMoneycontrolIndex('in%3BSEN', 'sensex', '^BSESN', 'BSE SENSEX', now) : Promise.resolve(null),
      ]);
      for (const s of toFetch) {
        const px =
          nseMap[s]?.price ||
          (s === '^BSESN' ? mcSensex?.price : undefined) ||
          tvMap[s]?.price;
        if (px && px > 0) {
          prices.set(s, px);
          nseDaemonQuoteCache.set(s, { price: px, ts: now });
        }
      }
    } catch {
      // Fall back to Yahoo per-symbol below
    }

    const missing = toFetch.filter((s) => !prices.has(s));
    if (missing.length > 0) {
      await Promise.allSettled(
        missing.map(async (s) => {
          try {
            const c = await fetchSingleYahooCandles(s, '1d', '5d', false);
            const lastClose = c.bars[c.bars.length - 1]?.close;
            if (lastClose && lastClose > 0) {
              prices.set(s, lastClose);
              nseDaemonQuoteCache.set(s, { price: lastClose, ts: now });
            }
          } catch {
            // Leave missing -> falls back to cached ltp/entry
          }
        })
      );
    }
    return prices;
  }

  async function resolveNsePositionExitPrices(openPositions: DaemonPosition[]): Promise<Map<string, number>> {
    return resolveNsePositionLivePrices(openPositions, true);
  }

  const INDIA_OPTION_META_BY_SYMBOL: Record<
    string,
    { canonical: 'NIFTY' | 'BANKNIFTY' | 'FINNIFTY' | 'MIDCPNIFTY' | 'SENSEX'; step: number; defaultLotSize: number }
  > = {
    '^NSEI': { canonical: 'NIFTY', step: 50, defaultLotSize: 65 },
    '^NSEBANK': { canonical: 'BANKNIFTY', step: 100, defaultLotSize: 30 },
    'NIFTY_FIN_SERVICE.NS': { canonical: 'FINNIFTY', step: 50, defaultLotSize: 60 },
    '^NSEMDCP50': { canonical: 'MIDCPNIFTY', step: 25, defaultLotSize: 120 },
    '^BSESN': { canonical: 'SENSEX', step: 100, defaultLotSize: 20 },
  };

  const roundTo005 = (val: number): number => Number((Math.round(val / 0.05) * 0.05).toFixed(2));

  async function resolveIndiaFnoLotSize(canonical: string, fallbackLot: number): Promise<number> {
    if (canonical === 'SENSEX') return fallbackLot;
    try {
      const contracts = dhanFnoMasterCache?.contracts?.length
        ? dhanFnoMasterCache.contracts
        : await getDhanOptIdxContracts();
      const hit = contracts.find((c) => c.underlying === canonical && c.lotSize > 0);
      if (hit) return hit.lotSize;
    } catch {
      // Fallback to verified exchange contract lot size
    }
    return fallbackLot;
  }

  function extractIstDateKeyFromRecord(recordedDateKey?: string, id?: string, closedAtMs?: number): string {
    if (recordedDateKey && /^\d{4}-\d{2}-\d{2}$/.test(recordedDateKey)) return recordedDateKey;
    const ms =
      closedAtMs && Number.isFinite(closedAtMs)
        ? closedAtMs
        : (() => {
            const m = typeof id === 'string' ? id.match(/-(\d{13})-/) : null;
            return m ? Number(m[1]) : 0;
          })();
    if (!ms || !Number.isFinite(ms)) return getIstDateKey();
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date(ms));
  }

  function getDaemonRiskConfig(): DaemonRiskConfig {
    if (!daemonState.riskConfig) {
      daemonState.riskConfig = { ...DEFAULT_DAEMON_RISK_CONFIG };
    }
    if (typeof daemonState.riskConfig.strictSkillGuard !== 'boolean') {
      daemonState.riskConfig.strictSkillGuard = DEFAULT_DAEMON_RISK_CONFIG.strictSkillGuard;
    }
    if (typeof daemonState.riskConfig.pauseIndiaNewEntries !== 'boolean') {
      daemonState.riskConfig.pauseIndiaNewEntries = DEFAULT_DAEMON_RISK_CONFIG.pauseIndiaNewEntries;
    }
    strictSkillGuardRef = daemonState.riskConfig.strictSkillGuard;
    pauseIndiaEntriesRef = daemonState.riskConfig.pauseIndiaNewEntries;
    return daemonState.riskConfig;
  }

  function computeDaemonRiskStatus() {
    const todayIst = getIstDateKey();
    const rc = getDaemonRiskConfig();

    let indiaDailyPnl = 0;
    let indiaOpenCount = 0;
    for (const p of daemonState.positions || []) {
      const isOpen = p.status === 'OPEN';
      if (isOpen) indiaOpenCount += 1;
      const dKey = extractIstDateKeyFromRecord(p.recordedDateKey, p.id, p.closedAtMs);
      if (isOpen || dKey === todayIst) {
        indiaDailyPnl += Number(p.realizedPnl || 0);
      }
    }

    let globalDailyPnl = 0;
    let globalOpenCount = 0;
    for (const t of daemonState.globalTrades || []) {
      const isOpen = t.status === 'OPEN';
      if (isOpen) globalOpenCount += 1;
      const dKey = extractIstDateKeyFromRecord(undefined, t.id, t.closedAtMs);
      if (isOpen || dKey === todayIst) {
        globalDailyPnl += Number(t.realizedPnl || 0);
      }
    }

    const indiaDailyLossLimit = -Number(((daemonState.capital * rc.indiaMaxDailyLossPct) / 100).toFixed(2));
    const globalDailyLossLimit = -Number(rc.globalMaxDailyLossUsd.toFixed(2));

    return {
      todayIst,
      indiaDailyPnl: Number(indiaDailyPnl.toFixed(2)),
      indiaDailyLossLimit,
      indiaLocked: indiaDailyPnl <= indiaDailyLossLimit,
      indiaOpenCount,
      indiaMaxOpenPositions: rc.indiaMaxOpenPositions,
      indiaRiskPerTradeRs: Number(((daemonState.capital * rc.indiaRiskPerTradePct) / 100).toFixed(0)),
      globalDailyPnl: Number(globalDailyPnl.toFixed(2)),
      globalDailyLossLimit,
      globalLocked: globalDailyPnl <= globalDailyLossLimit,
      globalOpenCount,
      globalMaxOpenPositions: rc.globalMaxOpenPositions,
      globalRiskPerTradeUsd: rc.globalRiskPerTradeUsd,
      riskConfig: rc,
    };
  }

  async function resolveOptionPremiumSetup(params: {
    underlyingSym: string;
    directionSide: 'BUY' | 'SELL';
    spotEntry: number;
    spotStop: number;
    riskBudgetRs: number;
    targetRR?: number;
  }): Promise<{
    ok: boolean;
    reason?: string;
    optionSymbol?: string;
    canonical?: string;
    optionType?: 'CE' | 'PE';
    strike?: number;
    expiry?: string;
    lotSize?: number;
    lots?: number;
    quantity?: number;
    optEntry?: number;
    optStop?: number;
    optTarget?: number;
    delta?: number;
    ocSpot?: number;
    ocTs?: number;
    pcr?: number | null;
  }> {
    const meta = INDIA_OPTION_META_BY_SYMBOL[params.underlyingSym];
    if (!meta) {
      return { ok: false, reason: `${params.underlyingSym} has no Index Options contract` };
    }
    const oc = await loadOptionChainPayload(meta.canonical, '', false, '', '');
    const spot = oc.spotPrice > 0 ? oc.spotPrice : params.spotEntry;
    if (!spot || spot <= 0) {
      return { ok: false, reason: 'Missing underlying spot price' };
    }

    // Live Option Chain OI & PCR Confluence Gate (prevents buying CE into Call Walls / PE into Put Walls)
    const optionType: 'CE' | 'PE' = params.directionSide === 'BUY' ? 'CE' : 'PE';
    if (oc.source !== 'UNAVAILABLE') {
      if (optionType === 'CE') {
        if (oc.pcr !== null && oc.pcr <= 0.72 && (oc.totalCallOiChange ?? 0) > (oc.totalPutOiChange ?? 0) * 1.25) {
          return { ok: false, reason: `OI Bearish Trap Guard: PCR ${oc.pcr} & heavy Call OI writing` };
        }
        if (oc.maxCallOiStrike && oc.maxCallOiStrike > spot && oc.maxCallOiStrike - spot < spot * 0.0018) {
          return { ok: false, reason: `Call Resistance Wall too close @ ${oc.maxCallOiStrike}` };
        }
      } else {
        if (oc.pcr !== null && oc.pcr >= 1.25 && (oc.totalPutOiChange ?? 0) > (oc.totalCallOiChange ?? 0) * 1.25) {
          return { ok: false, reason: `OI Bullish Trap Guard: PCR ${oc.pcr} & heavy Put OI writing` };
        }
        if (oc.maxPutOiStrike && oc.maxPutOiStrike < spot && spot - oc.maxPutOiStrike < spot * 0.0018) {
          return { ok: false, reason: `Put Support Floor too close @ ${oc.maxPutOiStrike}` };
        }
      }
    }

    const atmStrike = Math.round(spot / meta.step) * meta.step;
    const itmStrike = optionType === 'CE' ? atmStrike - meta.step : atmStrike + meta.step;
    const otm1Strike = optionType === 'CE' ? atmStrike + meta.step : atmStrike - meta.step;
    const lotSize = await resolveIndiaFnoLotSize(meta.canonical, meta.defaultLotSize);

    // Prefer 1-step ITM (delta 0.62), then ATM (0.52), then 1-step OTM (0.40) if 1-lot risk needs smaller premium
    const candidateStrikes = [
      { strike: itmStrike, delta: 0.62, kind: 'ITM1' },
      { strike: atmStrike, delta: 0.52, kind: 'ATM' },
      { strike: otm1Strike, delta: 0.40, kind: 'OTM1' },
    ];

    const spotRisk = Math.max(meta.step * 0.25, Math.abs(params.spotEntry - params.spotStop));
    const oneLotMaxRiskRs = Math.max(params.riskBudgetRs * 1.6, 4800);

    for (const cand of candidateStrikes) {
      const row = oc.rows?.find((r) => r.strike === cand.strike);
      const rawLtp = optionType === 'CE' ? row?.call?.ltp : row?.put?.ltp;
      // Fallback realistic ATM/ITM fair estimate only if exchange OC rows momentarily missing
      const estFactor = cand.kind === 'ITM1' ? 0.0068 : cand.kind === 'ATM' ? 0.0048 : 0.0032;
      const fallbackLtp = Math.max(35, roundTo005(spot * estFactor));
      const optEntry = rawLtp && rawLtp > 12 ? roundTo005(rawLtp) : fallbackLtp;
      if (optEntry <= 12) continue;

      const rawOptRisk = roundTo005(spotRisk * cand.delta);
      const minOptSl = Math.max(8, roundTo005(optEntry * 0.14));
      const maxOptSl = Math.max(minOptSl, roundTo005(optEntry * 0.28));
      let optRisk = Math.min(maxOptSl, Math.max(minOptSl, rawOptRisk));

      const oneLotRisk = lotSize * optRisk;
      if (oneLotRisk > oneLotMaxRiskRs) {
        const tightenedRisk = roundTo005((oneLotMaxRiskRs * 0.95) / lotSize);
        if (tightenedRisk >= Math.max(6, optEntry * 0.11)) {
          optRisk = tightenedRisk;
        } else {
          continue;
        }
      }

      const optStop = Math.max(0.05, roundTo005(optEntry - optRisk));
      const rrMult = params.targetRR && params.targetRR > 0 ? params.targetRR : 2.2;
      const optTarget = roundTo005(optEntry + optRisk * rrMult);
      const lots = Math.max(1, Math.min(4, Math.floor(params.riskBudgetRs / Math.max(1, lotSize * optRisk))));
      const quantity = lots * lotSize;

      return {
        ok: true,
        optionSymbol: `${meta.canonical} ${cand.strike} ${optionType}`,
        canonical: meta.canonical,
        optionType,
        strike: cand.strike,
        expiry: oc.activeExpiry || '',
        lotSize,
        lots,
        quantity,
        optEntry,
        optStop,
        optTarget,
        delta: cand.delta,
        ocSpot: spot,
        ocTs: oc.timestamp || Date.now(),
        pcr: oc.pcr,
      };
    }

    return { ok: false, reason: `1-Lot option SL risk exceeds ₹${Math.round(oneLotMaxRiskRs)} cap` };
  }

  async function resolveIndiaPositionMarkPrices(
    openPositions: DaemonPosition[],
    forceFresh = false
  ): Promise<Map<string, { price: number; spot?: number; ocTs?: number; fromOc?: boolean }>> {
    const out = new Map<string, { price: number; spot?: number; ocTs?: number; fromOc?: boolean }>();
    if (openPositions.length === 0) return out;

    const spotFakePositions = openPositions.map((p) => ({ ...p, symbol: p.underlyingSymbol || p.symbol }));
    const spotPrices = await resolveNsePositionLivePrices(spotFakePositions, forceFresh);

    const optUnderlyings = Array.from(
      new Set(
        openPositions
          .filter((p) => p.instrumentType === 'OPTION' && p.strike && p.optionType)
          .map((p) => INDIA_OPTION_META_BY_SYMBOL[p.underlyingSymbol || p.symbol]?.canonical)
          .filter((x): x is 'NIFTY' | 'BANKNIFTY' | 'FINNIFTY' | 'MIDCPNIFTY' | 'SENSEX' => Boolean(x))
      )
    );

    const ocMap = new Map<string, OptionChainPayload>();
    if (optUnderlyings.length > 0) {
      await Promise.allSettled(
        optUnderlyings.map(async (canon) => {
          const payload = await loadOptionChainPayload(canon, '', forceFresh, '', '');
          ocMap.set(canon, payload);
        })
      );
    }

    for (const pos of openPositions) {
      const underSym = pos.underlyingSymbol || pos.symbol;
      const liveSpot = spotPrices.get(underSym);
      if (pos.instrumentType === 'OPTION' && pos.strike && pos.optionType) {
        const meta = INDIA_OPTION_META_BY_SYMBOL[underSym];
        const oc = meta ? ocMap.get(meta.canonical) : undefined;
        const row = oc?.rows?.find((r) => r.strike === pos.strike);
        const ocLtp = pos.optionType === 'CE' ? row?.call?.ltp : row?.put?.ltp;
        if (ocLtp && ocLtp > 0 && (!pos.lastOcTs || (oc?.timestamp || 0) > pos.lastOcTs || forceFresh)) {
          out.set(pos.id, {
            price: roundTo005(ocLtp),
            spot: oc?.spotPrice || liveSpot,
            ocTs: oc?.timestamp || Date.now(),
            fromOc: true,
          });
          continue;
        }
        // Fast micro-tick interpolation between option-chain refreshes ONLY if spot matches option underlying (<4% diff)
        const refSpot = pos.spotAtLastOc || oc?.spotPrice || pos.spotAtEntry || 0;
        if (liveSpot && liveSpot > 0 && refSpot > 0 && Math.abs(liveSpot - refSpot) / refSpot <= 0.04) {
          const basePrem = pos.lastOcPremium || pos.ltp || pos.entry;
          const signedDelta = (pos.optionType === 'CE' ? 1 : -1) * (pos.delta || 0.55);
          const est = Math.max(0.05, roundTo005(basePrem + signedDelta * (liveSpot - refSpot)));
          out.set(pos.id, { price: est, spot: refSpot, ocTs: pos.lastOcTs, fromOc: false });
          continue;
        }
        if (ocLtp && ocLtp > 0) {
          out.set(pos.id, { price: roundTo005(ocLtp), spot: oc?.spotPrice, ocTs: oc?.timestamp, fromOc: true });
        }
      } else if (liveSpot && liveSpot > 0) {
        out.set(pos.id, { price: liveSpot, spot: liveSpot, fromOc: false });
      }
    }
    return out;
  }

  let daemonCycleToken = 0;

  async function runAlgos5DaemonCycle(reason = 'AUTO') {
    const todayIst = getIstDateKey();
    const mkt = getNseTradingStatusIst();
    daemonState.marketOpen = mkt.canTrade;
    daemonState.marketStatus = mkt.statusText;

    if (daemonState.permanentAuto && !daemonState.enabled && daemonState.lastPausedDate !== todayIst) {
      daemonState.enabled = true;
      daemonState.autoExecute = true;
      daemonState.lastPausedDate = null;
      addDaemonLog('INFO', `New IST trading day (${todayIst}): Permanent Auto Daemon re-armed.`);
    }
    if (daemonCycleBusy && Date.now() - daemonCycleStartedAtMs > 120_000) {
      daemonCycleBusy = false;
      addDaemonLog('RISK', 'Daemon cycle watchdog cleared stale lock (>120s).');
    }
    if (daemonCycleBusy || !daemonState.enabled) return;
    daemonCycleBusy = true;
    daemonCycleStartedAtMs = Date.now();
    const myCycleToken = ++daemonCycleToken;
    try {
      // 1. ALWAYS run 24/7 Global 11 Lean Core Cycle (9-21 EMA & NR4 Coil only — CSIF removed)
      try {
        const liveTicks = await fetchGlobalLiveTicksSnapshot(Date.now());
        const needed = new Map<string, { interval: string; range: string }>();
        needed.set('1d|6mo', { interval: '1d', range: '6mo' });
        needed.set('4h|3mo', { interval: '4h', range: '3mo' });
        needed.set('1h|1mo', { interval: '1h', range: '1mo' });
        needed.set('15m|1mo', { interval: '15m', range: '1mo' });
        needed.set('5m|5d', { interval: '5m', range: '5d' });

        const intervalBars: Record<string, Record<string, ScannerBar[]>> = {};
        const globalTasks: Array<{ k: string; sym: string; interval: string; range: string }> = [];
        for (const [k, reqInfo] of needed.entries()) {
          intervalBars[k] = {};
          for (const u of GLOBAL_11_UNIVERSE) {
            globalTasks.push({ k, sym: u.symbol, interval: reqInfo.interval, range: reqInfo.range });
          }
        }
        const globalSettled = await mapWithConcurrency(globalTasks, 10, async (t) => ({
          k: t.k,
          sym: t.sym,
          ...(await fetchSingleYahooCandles(t.sym, t.interval, t.range, false)),
        }));
        for (const res of globalSettled) {
          if (res.status !== 'fulfilled') continue;
          const bars = res.value.bars.map((b) => ({ ...b }));
          const tick = liveTicks[res.value.sym];
          if (tick && tick.price > 0 && bars.length > 0) {
            const lastBar = bars[bars.length - 1];
            const ratioDiff = Math.abs(tick.price - lastBar.close) / Math.max(lastBar.close, 1e-6);
            const maxAllowedDrift = tick.source.includes('BINANCE') || tick.source.includes('BYBIT') ? 0.03 : 0.004;
            if (ratioDiff <= maxAllowedDrift) {
              lastBar.close = tick.price;
              if (tick.price > lastBar.high) lastBar.high = tick.price;
              if (tick.price < lastBar.low) lastBar.low = tick.price;
            }
          }
          intervalBars[res.value.k][res.value.sym] = bars;
        }

        const ltpMap = new Map<string, number>();
        for (const [sym, t] of Object.entries(liveTicks)) {
          if (t && t.price > 0) ltpMap.set(sym, t.price);
        }
        for (const item of GLOBAL_11_UNIVERSE) {
          if (!ltpMap.has(item.symbol)) {
            const fallbackBars =
              intervalBars['5m|5d']?.[item.symbol] ??
              intervalBars['15m|1mo']?.[item.symbol] ??
              intervalBars['1h|1mo']?.[item.symbol] ??
              [];
            if (fallbackBars.length > 0) {
              ltpMap.set(item.symbol, fallbackBars[fallbackBars.length - 1].close);
            }
          }
        }

        const nowIstStr = new Date().toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });

        let workingGlobal: FusionPaperTrade[] = Array.isArray(daemonState.globalTrades)
          ? [...daemonState.globalTrades]
          : [];
        const seenKeys = new Set<string>(
          Array.isArray(daemonState.seenGlobalKeys) ? daemonState.seenGlobalKeys : []
        );

        // Evaluate open 24/7 Global trades with 3-stage Smart Trailing SL & Target
        workingGlobal = workingGlobal.map((pt) => {
          if (pt.status !== 'OPEN') return pt;
          const live = ltpMap.get(pt.symbol);
          if (!live || live <= 0) return pt;
          const prevStage = pt.trailingStage || 'NONE';
          const prevSl = pt.stopLoss;
          const ev = evaluateFusionTradeTick(pt, live, nowIstStr);
          const next = ev.trade;
          if (next.status !== 'OPEN') {
            addDaemonLog(
              next.realizedPnl >= 0 ? 'EXECUTION' : 'EXIT',
              `[24/7] ${next.shortCode} (${next.pairLabel}) ${next.status} @ ${live} (${next.realizedPnl >= 0 ? '+' : ''}$${next.realizedPnl}, ${next.rMultiple}R)`
            );
            void dispatchServerTradeAlert({
              kind: 'EXIT',
              symbol: next.symbol,
              shortCode: next.shortCode,
              side: next.side,
              strategyLabel: next.pairLabel,
              price: live,
              stopLoss: next.stopLoss,
              target: next.target1_2R,
              pnlText: `${next.realizedPnl >= 0 ? '+' : ''}$${next.realizedPnl} (${next.rMultiple}R)`,
              title: `${next.status === 'T1_2R_HIT' || next.status === 'T2_3R_HIT' ? 'TARGET HIT' : next.status === 'TRAIL_SL_HIT' ? 'TRAIL SL PROFIT' : 'SL HIT'}: ${next.shortCode}`,
              body: `${next.side} ${next.shortCode} (${next.pairLabel}) closed @ ${live}\nPnL: ${next.realizedPnl >= 0 ? '+' : ''}$${next.realizedPnl} (${next.rMultiple}R) · Time: ${nowIstStr} IST`,
            });
          } else if (next.trailingStage && next.trailingStage !== prevStage && next.stopLoss !== prevSl) {
            addDaemonLog(
              'INFO',
              `[24/7 TRAIL SL] ${next.shortCode} locked ${next.trailingStage} SL -> ${next.stopLoss} (Entry ${next.entry})`
            );
          }
          return next;
        });

        daemonState.globalLastRunAt = nowIstStr;

        // Evaluate Institutional NR4 Volatility Coil Breakout Strategy (4H & 1H high-RR setups)
        const bars5mMap = intervalBars['5m|5d'] ?? {};
        const bars15mMap = intervalBars['15m|1mo'] ?? {};
        const bars1hMap = intervalBars['1h|1mo'] ?? {};
        const bars4hMap = intervalBars['4h|3mo'] ?? {};
        const bars1dMap = intervalBars['1d|6mo'] ?? {};
        const nr4GlobalSignals: Nr4Signal[] = [];
        for (const item of GLOBAL_11_UNIVERSE) {
          const spot = ltpMap.get(item.symbol);
          const n4h = analyzeNr4BreakoutSetup(item, bars4hMap[item.symbol] ?? [], '4H', spot);
          const n1h = analyzeNr4BreakoutSetup(item, bars1hMap[item.symbol] ?? [], '1H', spot);
          nr4GlobalSignals.push(n4h, n1h);
        }
        const nr4RankWeight = (s: Nr4Signal) =>
          (s.autoTradeEligible ? 450 : 0) +
          (s.status === 'ENTRY_READY' ? 300 : s.status === 'COIL_ARMED' ? 210 : s.status === 'TREND_ALIGNED' ? 90 : 0) +
          s.score;
        nr4GlobalSignals.sort((a, b) => nr4RankWeight(b) - nr4RankWeight(a));
        const existingIndiaNr4 = (daemonState.nr4Signals || [])
          .filter((n) => DAEMON_INDEX_SET.has(n.symbol))
          .map((n) => ({
            ...n,
            optimalTimeframes: getNr4OptimalTimeframes(n.symbol),
            autoTradeEligible: n.status === 'ENTRY_READY' && isNr4AutoEligible(n.symbol, n.timeframe),
          }));
        daemonState.nr4Signals = [...nr4GlobalSignals, ...existingIndiaNr4].slice(0, 72);

        const nr4AutoReady = nr4GlobalSignals.filter((n) => n.autoTradeEligible);
        daemonState.globalActiveSetups = nr4AutoReady.length;

        if (daemonState.autoExecute && nr4AutoReady.length > 0 && !computeDaemonRiskStatus().globalLocked) {
          const nowMs = Date.now();
          const rc = getDaemonRiskConfig();
          for (const nr of nr4AutoReady) {
            if (hasRecentSlCooldown(workingGlobal, nr.symbol, nowMs, rc.slCooldownMinutes * 60_000)) continue;
            const nrSigKey = `NR4|${nr.symbol}|${nr.timeframe}|${nr.side}|${nr.signalCandleTime}`;
            if (seenKeys.has(nrSigKey)) continue;
            const corrGroup = getCorrelationGroup(nr.symbol);
            if (
              workingGlobal.some(
                (t) => t.status === 'OPEN' && (t.symbol === nr.symbol || getCorrelationGroup(t.symbol) === corrGroup)
              )
            ) {
              continue;
            }
            const openGlobals = workingGlobal.filter((t) => t.status === 'OPEN');
            if (
              isCryptoBetaSymbol(nr.symbol) &&
              openGlobals.filter((t) => isCryptoBetaSymbol(t.symbol)).length >= 2
            ) {
              continue;
            }
            if (
              isUsdForexSymbol(nr.symbol) &&
              openGlobals.filter((t) => isUsdForexSymbol(t.symbol)).length >= 2
            ) {
              continue;
            }
            const usdBias = getUsdDirectionalBias(nr.symbol, nr.side);
            if (
              usdBias &&
              openGlobals.some((t) => {
                const ob = getUsdDirectionalBias(t.symbol, t.side);
                return ob !== null && ob !== usdBias;
              })
            ) {
              continue;
            }
            if (openGlobals.length >= rc.globalMaxOpenPositions) break;

            const riskPerUnit = Math.max(nr.tickSize, Math.abs(nr.entryPrice - nr.stopLoss));
            const nrLabel = `NR4 Coil ${nr.timeframe} (1:3.5R Breakout)`;
            const preGuard = evaluateDaemonPreTradeGuard({
              market: 'GLOBAL',
              symbol: nr.symbol,
              shortCode: nr.shortCode,
              strategyLabel: nrLabel,
              side: nr.side,
              entry: nr.entryPrice,
              stopLoss: nr.stopLoss,
              target: nr.target1_3R,
              strictSkillGuard: rc.strictSkillGuard !== false,
            });
            if (preGuard.verdict === 'BLOCK') {
              recordBlockedTrade({
                symbol: nr.symbol,
                shortCode: nr.shortCode,
                strategy: nrLabel,
                side: nr.side,
                reasons: preGuard.reasons,
                netRR: preGuard.netRR,
              });
              seenKeys.add(nrSigKey);
              continue;
            }
            const qty = Number(Math.max(0.001, rc.globalRiskPerTradeUsd / riskPerUnit).toFixed(nr.entryPrice < 10 ? 0 : 4));
            const mappedPairId =
              nr.timeframe === '1H' ? '1H_5M' : nr.timeframe === '1D' ? 'DAILY_30M' : '4H_5M';
            const newNrTrade: FusionPaperTrade = {
              id: `PT-24X7-${Date.now()}-${nr.shortCode}-NR4${nr.timeframe}`,
              symbol: nr.symbol,
              shortCode: nr.shortCode,
              pairId: mappedPairId,
              pairLabel: nrLabel,
              side: nr.side,
              entryModel: 'NR4',
              entry: nr.entryPrice,
              stopLoss: nr.stopLoss,
              initialStopLoss: nr.stopLoss,
              peakPrice: nr.entryPrice,
              trailingStage: 'NONE',
              trailingSlActive: false,
              target1_2R: nr.target1_3R,
              target2_3R: nr.target2_4R,
              quantity: qty,
              ltp: nr.entryPrice,
              status: 'OPEN',
              realizedPnl: 0,
              rMultiple: 0,
              openedAt: nowIstStr,
              autoExecuted: true,
              signalKey: nrSigKey,
              instrumentType: 'FUTURES',
            };
            workingGlobal = [newNrTrade, ...workingGlobal].slice(0, 120);
            seenKeys.add(nrSigKey);
            addDaemonLog(
              'EXECUTION',
              `[24/7 AUTO NR4-${nr.timeframe}] ${nr.side} ${nr.shortCode} (1:3.5R Coil Breakout) @ ${nr.entryPrice} (SL ${nr.stopLoss}, T1(3.5R) ${nr.target1_3R}, T2(4R) ${nr.target2_4R})`
            );
            void dispatchServerTradeAlert({
              kind: 'OPEN',
              symbol: nr.symbol,
              shortCode: nr.shortCode,
              side: nr.side,
              strategyLabel: nrLabel,
              price: nr.entryPrice,
              stopLoss: nr.stopLoss,
              target: nr.target1_3R,
              title: `NEW NR4 COIL ${nr.timeframe} (1:3.5R): ${nr.side} ${nr.shortCode}`,
              body: `NR4 Volatility Coil Breakout (${Math.round(nr.nr4RangeRatio * 100)}% ATR)\nEntry: ${nr.entryPrice} | SL: ${nr.stopLoss} | T1(3.5R): ${nr.target1_3R} | T2(4R): ${nr.target2_4R}`,
            });
          }
        }

        // Evaluate 9-21 EMA Video Indicator Strategy (Crossover + <=5-bar Pullback Break + P3 Opp-Touch Re-Entry + Top-Down HTF Filter)
        const ema921GlobalSignals: Ema921Signal[] = [];
        for (const item of GLOBAL_11_UNIVERSE) {
          const spot = ltpMap.get(item.symbol);
          const b5 = bars5mMap[item.symbol] ?? [];
          const b15 = bars15mMap[item.symbol] ?? [];
          const b1h = bars1hMap[item.symbol] ?? [];
          const b4h = bars4hMap[item.symbol] ?? [];
          const b1d = bars1dMap[item.symbol] ?? [];
          const e921_5m = analyzeEma921Setup(item, b5, '5m', spot, b1h);
          const e921_15m = analyzeEma921Setup(item, b15, '15m', spot, b1h);
          const e921_1h = analyzeEma921Setup(item, b1h, '1H', spot, b4h);
          const e921_4h = analyzeEma921Setup(item, b4h, '4H', spot, b1d);
          ema921GlobalSignals.push(e921_5m, e921_15m, e921_1h, e921_4h);
        }
        const ema921RankWeight = (s: Ema921Signal) =>
          (s.autoTradeEligible ? 450 : 0) +
          (s.status === 'ENTRY_READY'
            ? 300
            : s.status === 'PULLBACK_WAITING_BREAK'
            ? 200
            : s.status === 'P3_TOUCH_WAIT'
            ? 180
            : s.status === 'SIDEWAYS_NO_BREAK'
            ? 20
            : 0) +
          s.score;
        ema921GlobalSignals.sort((a, b) => ema921RankWeight(b) - ema921RankWeight(a));
        const existingIndiaEma921 = (daemonState.ema921Signals || [])
          .filter((e) => DAEMON_INDEX_SET.has(e.symbol))
          .map((e) => {
            const opt = getEma921OptimalTimeframes(e.symbol);
            return {
              ...e,
              optimalTimeframes: opt,
              autoTradeEligible: e.status === 'ENTRY_READY' && isEma921AutoEligible(e.symbol, e.timeframe),
            };
          });
        daemonState.ema921Signals = [...ema921GlobalSignals, ...existingIndiaEma921].slice(0, 96);

        const ema921AutoReady = ema921GlobalSignals.filter((e) => e.autoTradeEligible);
        daemonState.globalActiveSetups = nr4AutoReady.length + ema921AutoReady.length;

        if (daemonState.autoExecute && ema921AutoReady.length > 0 && !computeDaemonRiskStatus().globalLocked) {
          const nowMs = Date.now();
          const rc = getDaemonRiskConfig();
          for (const e921 of ema921AutoReady) {
            if (hasRecentSlCooldown(workingGlobal, e921.symbol, nowMs, rc.slCooldownMinutes * 60_000)) continue;
            const e921SigKey = `EMA921|${e921.symbol}|${e921.timeframe}|${e921.entryKind}|${e921.side}|${e921.signalCandleTime}`;
            if (seenKeys.has(e921SigKey)) continue;
            const corrGroup = getCorrelationGroup(e921.symbol);
            if (
              workingGlobal.some(
                (t) => t.status === 'OPEN' && (t.symbol === e921.symbol || getCorrelationGroup(t.symbol) === corrGroup)
              )
            ) {
              continue;
            }
            const openGlobals = workingGlobal.filter((t) => t.status === 'OPEN');
            if (
              isCryptoBetaSymbol(e921.symbol) &&
              openGlobals.filter((t) => isCryptoBetaSymbol(t.symbol)).length >= 2
            ) {
              continue;
            }
            if (
              isUsdForexSymbol(e921.symbol) &&
              openGlobals.filter((t) => isUsdForexSymbol(t.symbol)).length >= 2
            ) {
              continue;
            }
            const usdBias = getUsdDirectionalBias(e921.symbol, e921.side);
            if (
              usdBias &&
              openGlobals.some((t) => {
                const ob = getUsdDirectionalBias(t.symbol, t.side);
                return ob !== null && ob !== usdBias;
              })
            ) {
              continue;
            }
            if (openGlobals.length >= rc.globalMaxOpenPositions) break;

            const riskPerUnit = Math.max(e921.tickSize, Math.abs(e921.entryPrice - e921.stopLoss));
            const e921Label = `9-21 EMA ${e921.timeframe} (${e921.entryKind === 'P3_REENTRY' ? 'P3 Re-Entry' : 'Pullback Break'})`;
            const preGuard = evaluateDaemonPreTradeGuard({
              market: 'GLOBAL',
              symbol: e921.symbol,
              shortCode: e921.shortCode,
              strategyLabel: e921Label,
              side: e921.side,
              entry: e921.entryPrice,
              stopLoss: e921.stopLoss,
              target: e921.target1_2R,
              strictSkillGuard: rc.strictSkillGuard !== false,
            });
            if (preGuard.verdict === 'BLOCK') {
              recordBlockedTrade({
                symbol: e921.symbol,
                shortCode: e921.shortCode,
                strategy: e921Label,
                side: e921.side,
                reasons: preGuard.reasons,
                netRR: preGuard.netRR,
              });
              seenKeys.add(e921SigKey);
              continue;
            }
            const qty = Number(Math.max(0.001, rc.globalRiskPerTradeUsd / riskPerUnit).toFixed(e921.entryPrice < 10 ? 0 : 4));
            const mappedPairId =
              e921.timeframe === '1H' ? '1H_5M' : e921.timeframe === '4H' ? '4H_5M' : 'DAILY_30M';
            const newE921Trade: FusionPaperTrade = {
              id: `PT-24X7-${Date.now()}-${e921.shortCode}-E921${e921.timeframe}`,
              symbol: e921.symbol,
              shortCode: e921.shortCode,
              pairId: mappedPairId,
              pairLabel: e921Label,
              side: e921.side,
              entryModel: 'EMA921',
              entry: e921.entryPrice,
              stopLoss: e921.stopLoss,
              initialStopLoss: e921.stopLoss,
              peakPrice: e921.entryPrice,
              trailingStage: 'NONE',
              trailingSlActive: false,
              target1_2R: e921.target1_2R,
              target2_3R: e921.target2_3R,
              quantity: qty,
              ltp: e921.entryPrice,
              status: 'OPEN',
              realizedPnl: 0,
              rMultiple: 0,
              openedAt: nowIstStr,
              autoExecuted: true,
              signalKey: e921SigKey,
              instrumentType: 'FUTURES',
            };
            workingGlobal = [newE921Trade, ...workingGlobal].slice(0, 120);
            seenKeys.add(e921SigKey);
            addDaemonLog(
              'EXECUTION',
              `[24/7 AUTO EMA921-${e921.timeframe}] ${e921.side} ${e921.shortCode} (${e921.entryKind}) @ ${e921.entryPrice} (SL ${e921.stopLoss}, 1:2 T1 ${e921.target1_2R})`
            );
            void dispatchServerTradeAlert({
              kind: 'OPEN',
              symbol: e921.symbol,
              shortCode: e921.shortCode,
              side: e921.side,
              strategyLabel: e921Label,
              price: e921.entryPrice,
              stopLoss: e921.stopLoss,
              target: e921.target1_2R,
              title: `NEW 9-21 EMA ${e921.timeframe}: ${e921.side} ${e921.shortCode}`,
              body: `${e921.entryLabel} (HTF ${e921.htfTrend})\nEntry: ${e921.entryPrice} | SL: ${e921.stopLoss} | T1(2R): ${e921.target1_2R}`,
            });
          }
        }

        daemonState.globalTrades = workingGlobal;
        daemonState.seenGlobalKeys = Array.from(seenKeys).slice(-300);
      } catch (globalErr) {
        const msg = globalErr instanceof Error ? globalErr.message : String(globalErr);
        addDaemonLog('RISK', `[24/7 Global Scan Warning] Transient fetch issue: ${msg.slice(0, 120)}`);
      }

      // 2. Outside NSE trading hours (09:15 - 15:15 IST): NEVER open new NSE trades; auto-close open intraday NSE Option positions at live/last Option LTP
      if (!mkt.canTrade) {
        const openPositions = daemonState.positions.filter((p) => p.status === 'OPEN');
        if (openPositions.length > 0) {
          const exitMap = await resolveIndiaPositionMarkPrices(openPositions, true);
          daemonState.positions = daemonState.positions.map((p) => {
            if (p.status !== 'OPEN') return p;
            const exitPx = exitMap.get(p.id)?.price ?? p.ltp ?? p.entry;
            const dir = p.side === 'SELL' ? -1 : 1;
            const pnl = Number(((exitPx - p.entry) * p.quantity * dir).toFixed(2));
            return { ...p, status: 'SQUARED_OFF', exitPrice: exitPx, realizedPnl: pnl, closedAtMs: Date.now() };
          });
          addDaemonLog(
            'RISK',
            mkt.isSquareOffWindow
              ? 'NSE 03:15 PM Auto Square-Off: Closed open India Option position(s) at market LTP.'
              : `${mkt.statusText}: Auto-closed open intraday India Option position(s) at last LTP.`
          );
        } else {
          const closedBanner = `${mkt.statusText}: NSE off-hours (Global 24/7 9-21 EMA & NR4 active).`;
          const alreadyLoggedClosed = daemonState.logs
            .slice(0, 6)
            .some((entry) => entry.message === closedBanner);
          if (!alreadyLoggedClosed || reason === 'MANUAL') {
            addDaemonLog('INFO', closedBanner);
          }
        }
        daemonState.cycleCount += 1;
        daemonState.lastSignalsCount = 0;
        daemonState.lastRunAt = new Date().toLocaleTimeString('en-IN', {
          timeZone: 'Asia/Kolkata',
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
          hour12: false,
        });
        saveDaemonState();
        return;
      }

      const priceMap = new Map<string, number>();
      let tvLiveMap: Record<string, { price: number; open?: number; high?: number; low?: number }> = {};
      let nseLiveMap: Record<string, LiveQuoteRecord> = {};
      try {
        const nowTick = Date.now();
        const [nseRes, tvRes, mcSensexRes] = await Promise.all([
          fetchNseOfficialAllIndices(nowTick),
          fetchTradingViewIndiaBatch(DAEMON_SYMBOLS, nowTick),
          fetchMoneycontrolIndex('in%3BSEN', 'sensex', '^BSESN', 'BSE SENSEX', nowTick),
        ]);
        nseLiveMap = nseRes;
        tvLiveMap = tvRes;
        if (mcSensexRes && mcSensexRes.price > 0) {
          nseLiveMap['^BSESN'] = mcSensexRes;
        }
        for (const sym of DAEMON_SYMBOLS) {
          const livePx = nseLiveMap[sym]?.price || tvLiveMap[sym]?.price;
          if (livePx && livePx > 0) {
            priceMap.set(sym, livePx);
            nseDaemonQuoteCache.set(sym, { price: livePx, ts: nowTick });
          }
        }
      } catch {
        tvLiveMap = {};
      }
      const signals: Array<{
        symbol: string;
        shortCode: string;
        setup: string;
        side: 'BUY' | 'SELL';
        close: number;
        stop: number;
        target: number;
      }> = [];

      const indiaNeeded = new Map<string, { interval: string; range: string }>();
      indiaNeeded.set('1d|6mo', { interval: '1d', range: '6mo' });
      indiaNeeded.set('4h|3mo', { interval: '4h', range: '3mo' });
      indiaNeeded.set('1h|1mo', { interval: '1h', range: '1mo' });
      indiaNeeded.set('15m|1mo', { interval: '15m', range: '1mo' });
      indiaNeeded.set('5m|5d', { interval: '5m', range: '5d' });
      const indiaBarMap: Record<string, Record<string, ScannerBar[]>> = {};
      const indiaTasks: Array<{ k: string; sym: string; interval: string; range: string }> = [];
      for (const [k, reqInfo] of indiaNeeded.entries()) {
        indiaBarMap[k] = {};
        for (const sym of DAEMON_SYMBOLS) {
          indiaTasks.push({ k, sym, interval: reqInfo.interval, range: reqInfo.range });
        }
      }
      const indiaSettled = await mapWithConcurrency(indiaTasks, 10, async (t) => ({
        k: t.k,
        sym: t.sym,
        ...(await fetchSingleYahooCandles(t.sym, t.interval, t.range, false)),
      }));
      for (const item of indiaSettled) {
        if (item.status !== 'fulfilled') continue;
        const bars = item.value.bars.map((b) => ({ ...b }));
        const liveTick = nseLiveMap[item.value.sym] || tvLiveMap[item.value.sym];
        if (liveTick && liveTick.price > 0 && bars.length > 0) {
          const lb = bars[bars.length - 1];
          lb.close = liveTick.price;
          if (liveTick.price > lb.high) lb.high = liveTick.price;
          if (liveTick.price < lb.low) lb.low = liveTick.price;
        }
        indiaBarMap[item.value.k][item.value.sym] = bars;
      }

      const indiaCandidates: Array<{
        symbol: string;
        shortCode: string;
        setup: string;
        side: 'BUY' | 'SELL';
        close: number;
        stop: number;
        target: number;
        score: number;
      }> = [];

      const indiaEma921Signals: Ema921Signal[] = [];
      const indiaNr4Signals: Nr4Signal[] = [];
      for (const sym of DAEMON_SYMBOLS) {
        const shortCode = DAEMON_INDEX_LABELS[sym] || sym.replace(/\.(NS|BO)$/, '').replace(/^\^/, '');
        const itemMeta = { symbol: sym, shortCode, name: shortCode, sector: 'India Index', exchange: 'INDEX' as const };
        const dBars = indiaBarMap['1d|6mo']?.[sym] || [];
        if (!priceMap.has(sym) && dBars.length > 0) {
          priceMap.set(sym, dBars[dBars.length - 1].close);
        }
        const spot = priceMap.get(sym);
        const b5Ind = indiaBarMap['5m|5d']?.[sym] ?? [];
        const b15Ind = indiaBarMap['15m|1mo']?.[sym] ?? [];
        const b1hInd = indiaBarMap['1h|1mo']?.[sym] ?? [];
        const b4hInd = indiaBarMap['4h|3mo']?.[sym] ?? [];
        const e921Ind5m = analyzeEma921Setup(itemMeta, b5Ind, '5m', spot, b1hInd);
        const e921Ind15m = analyzeEma921Setup(itemMeta, b15Ind, '15m', spot, b1hInd);
        const e921Ind1h = analyzeEma921Setup(itemMeta, b1hInd, '1H', spot, b4hInd);
        indiaEma921Signals.push(e921Ind5m, e921Ind15m, e921Ind1h);
        for (const e921Ind of [e921Ind5m, e921Ind15m, e921Ind1h]) {
          if (e921Ind.autoTradeEligible) {
            indiaCandidates.push({
              symbol: sym,
              shortCode,
              setup: `EMA921-${e921Ind.timeframe}-${e921Ind.entryKind === 'P3_REENTRY' ? 'P3' : 'PB'}`,
              side: e921Ind.side,
              close: e921Ind.entryPrice,
              stop: e921Ind.stopLoss,
              target: e921Ind.target1_2R,
              score: e921Ind.score,
            });
          }
        }
        const nrInd1h = analyzeNr4BreakoutSetup(itemMeta, b1hInd, '1H', spot);
        const nrInd4h = analyzeNr4BreakoutSetup(itemMeta, b4hInd, '4H', spot);
        indiaNr4Signals.push(nrInd1h, nrInd4h);
        for (const nrInd of [nrInd1h, nrInd4h]) {
          if (nrInd.autoTradeEligible) {
            indiaCandidates.push({
              symbol: sym,
              shortCode,
              setup: `NR4-${nrInd.timeframe}-COIL`,
              side: nrInd.side,
              close: nrInd.entryPrice,
              stop: nrInd.stopLoss,
              target: nrInd.target1_3R,
              score: nrInd.score,
            });
          }
        }
      }

      if (indiaEma921Signals.length > 0) {
        const globalOnlyEma921 = (daemonState.ema921Signals || []).filter((e) => !DAEMON_INDEX_SET.has(e.symbol));
        const rankEma921 = (s: Ema921Signal) =>
          (s.autoTradeEligible ? 450 : 0) +
          (s.status === 'ENTRY_READY'
            ? 300
            : s.status === 'PULLBACK_WAITING_BREAK'
            ? 200
            : s.status === 'P3_TOUCH_WAIT'
            ? 180
            : s.status === 'SIDEWAYS_NO_BREAK'
            ? 20
            : 0) +
          s.score;
        daemonState.ema921Signals = [...globalOnlyEma921, ...indiaEma921Signals]
          .sort((a, b) => rankEma921(b) - rankEma921(a))
          .slice(0, 96);
      }
      if (indiaNr4Signals.length > 0) {
        const globalOnlyNr4 = (daemonState.nr4Signals || []).filter((n) => !DAEMON_INDEX_SET.has(n.symbol));
        const rankNr4 = (s: Nr4Signal) =>
          (s.autoTradeEligible ? 450 : 0) +
          (s.status === 'ENTRY_READY' ? 300 : s.status === 'COIL_ARMED' ? 210 : s.status === 'TREND_ALIGNED' ? 90 : 0) +
          s.score;
        daemonState.nr4Signals = [...globalOnlyNr4, ...indiaNr4Signals].sort((a, b) => rankNr4(b) - rankNr4(a)).slice(0, 72);
      }

      indiaCandidates.sort((a, b) => b.score - a.score);
      for (const c of indiaCandidates) {
        if (!signals.some((s) => s.symbol === c.symbol)) {
          signals.push(c);
        }
      }

      // India Auto Daemon executes ONLY verified lean strategies (9-21 EMA Pullback/P3 & NR4 Coil Breakout)
      // strictly in ATM/1-ITM NSE/BSE Option Premiums (BUY CE / BUY PE).

      // Evaluate open daemon India Option positions with Smart Trailing SL & Target (priced in Option Premium ₹)
      const openIndForLoop = daemonState.positions.filter((p) => p.status === 'OPEN');
      const optMarkMap = await resolveIndiaPositionMarkPrices(openIndForLoop, true);
      for (const pos of daemonState.positions) {
        if (pos.status !== 'OPEN') continue;
        const mark = optMarkMap.get(pos.id);
        const ltp = mark?.price ?? (pos.instrumentType === 'OPTION' ? pos.ltp : priceMap.get(pos.symbol));
        if (!ltp || ltp <= 0) continue;
        if (mark?.fromOc) {
          pos.lastOcPremium = ltp;
          if (mark.ocTs) pos.lastOcTs = mark.ocTs;
          if (mark.spot && mark.spot > 0) pos.spotAtLastOc = mark.spot;
        }
        const dir = pos.side === 'SELL' ? -1 : 1;
        pos.ltp = ltp;
        pos.realizedPnl = Number(((ltp - pos.entry) * pos.quantity * dir).toFixed(2));
        const prevStage = pos.trailingStage || 'NONE';
        const trail = computeSmartTrailingSl({
          side: pos.side,
          entry: pos.entry,
          currentSl: pos.stop,
          initialSl: pos.initialStop,
          peakPrice: pos.peakPrice,
          live: ltp,
          tickSize: 0.05,
          wideTrailForHighRR: pos.strategyCode.startsWith('NR4-'),
          ema921TrailRoom: pos.strategyCode.startsWith('EMA921-'),
          isOption:
            pos.instrumentType === 'OPTION' ||
            /\b(CE|PE)\b/i.test(pos.optionSymbol || pos.shortCode || ''),
        });
        pos.initialStop = trail.initialSl;
        pos.peakPrice = trail.peakPrice;
        pos.stop = trail.nextSl;
        pos.trailingStage = trail.trailingStage;
        pos.trailingSlActive = trail.trailingSlActive;
        if (trail.trailingStage !== prevStage && trail.trailingSlActive) {
          addDaemonLog('INFO', `[OPTION TRAIL SL] ${pos.optionSymbol || pos.shortCode} locked ${trail.trailingStage} SL -> ₹${trail.nextSl}`);
        }
        const hitTarget = pos.side === 'SELL' ? ltp <= pos.target : ltp >= pos.target;
        const hitStop = pos.side === 'SELL' ? ltp >= pos.stop : ltp <= pos.stop;
        if (hitTarget) {
          pos.status = 'TARGET_HIT';
          pos.exitPrice = pos.target;
          pos.closedAtMs = Date.now();
          pos.realizedPnl = Number(((pos.target - pos.entry) * pos.quantity * dir).toFixed(2));
          addDaemonLog('EXIT', `${pos.optionSymbol || pos.shortCode} TARGET_HIT @ ₹${pos.target} (PnL +₹${pos.realizedPnl})`);
          void dispatchServerTradeAlert({
            kind: 'EXIT',
            symbol: pos.optionSymbol || pos.symbol,
            shortCode: pos.optionSymbol || pos.shortCode,
            side: pos.side,
            strategyLabel: pos.strategyCode,
            price: pos.target,
            stopLoss: pos.stop,
            target: pos.target,
            pnlText: `+₹${pos.realizedPnl}`,
            title: `OPTION TARGET HIT: ${pos.optionSymbol || pos.shortCode}`,
            body: `${pos.side} ${pos.optionSymbol || pos.shortCode} (${pos.strategyCode}) closed @ ₹${pos.target}\nPnL: +₹${pos.realizedPnl}`,
          });
        } else if (hitStop) {
          const pnl = Number(((pos.stop - pos.entry) * pos.quantity * dir).toFixed(2));
          pos.status = pnl > 0 && pos.trailingSlActive ? 'TRAIL_SL_HIT' : 'SL_HIT';
          pos.exitPrice = pos.stop;
          pos.closedAtMs = Date.now();
          pos.realizedPnl = pnl;
          addDaemonLog('EXIT', `${pos.optionSymbol || pos.shortCode} ${pos.status} @ ₹${pos.stop} (PnL ₹${pos.realizedPnl})`);
          void dispatchServerTradeAlert({
            kind: 'EXIT',
            symbol: pos.optionSymbol || pos.symbol,
            shortCode: pos.optionSymbol || pos.shortCode,
            side: pos.side,
            strategyLabel: pos.strategyCode,
            price: pos.stop,
            stopLoss: pos.stop,
            target: pos.target,
            pnlText: `₹${pos.realizedPnl}`,
            title: `OPTION ${pos.status}: ${pos.optionSymbol || pos.shortCode}`,
            body: `${pos.side} ${pos.optionSymbol || pos.shortCode} (${pos.strategyCode}) closed @ ₹${pos.stop}\nPnL: ₹${pos.realizedPnl}`,
          });
        }
      }

      const indRiskStatus = computeDaemonRiskStatus();
      const rcInd = getDaemonRiskConfig();
      if (mkt.canOpenNewTrades && daemonState.autoExecute && signals.length > 0) {
        if (indRiskStatus.indiaLocked) {
          addDaemonLog(
            'RISK',
            `[INDIA DAILY LOSS LOCK] Today PnL ₹${indRiskStatus.indiaDailyPnl} hit limit ₹${indRiskStatus.indiaDailyLossLimit}. New Option buys paused today.`
          );
        } else {
          let openCount = daemonState.positions.filter((p) => p.status === 'OPEN').length;
          const nowMs = Date.now();
          const cooldownMs = rcInd.slCooldownMinutes * 60_000;
          for (const sig of signals) {
            if (!INDIA_OPTION_META_BY_SYMBOL[sig.symbol]) continue; // Execute India trades strictly on F&O Option Indices
            if (openCount >= rcInd.indiaMaxOpenPositions) break;
            if (
              daemonState.positions.some(
                (p) => p.status === 'OPEN' && (p.underlyingSymbol || p.symbol) === sig.symbol
              )
            ) {
              continue;
            }
            const recentNseSl = daemonState.positions.some((p) => {
              if ((p.underlyingSymbol || p.symbol) !== sig.symbol || p.status !== 'SL_HIT') return false;
              if (p.closedAtMs && nowMs - p.closedAtMs < cooldownMs) return true;
              const m = typeof p.id === 'string' ? p.id.match(/-(\d{13})-/) : null;
              return m ? nowMs - Number(m[1]) < cooldownMs : false;
            });
            if (recentNseSl) continue;

            const optSetup = await resolveOptionPremiumSetup({
              underlyingSym: sig.symbol,
              directionSide: sig.side,
              spotEntry: sig.close,
              spotStop: sig.stop,
              riskBudgetRs: (daemonState.capital * rcInd.indiaRiskPerTradePct) / 100,
              targetRR: sig.setup.startsWith('NR4-') ? 3.5 : 2.2,
            });
            if (!optSetup.ok || !optSetup.optionSymbol || !optSetup.optEntry || !optSetup.optStop || !optSetup.optTarget || !optSetup.quantity) {
              addDaemonLog('INFO', `[OPTION SKIP] ${sig.shortCode} ${sig.side}: ${optSetup.reason || 'Risk/OI filter'}`);
              continue;
            }

            const instDeskInd = await Promise.race([
              fetchInstitutionalDeskData(false).catch(() => null),
              new Promise<null>((r) => setTimeout(() => r(null), 700)),
            ]);
            const indGuard = evaluateDaemonPreTradeGuard({
              market: 'INDIA',
              symbol: sig.symbol,
              shortCode: optSetup.optionSymbol,
              strategyLabel: sig.setup,
              side: sig.side,
              entry: optSetup.optEntry,
              stopLoss: optSetup.optStop,
              target: optSetup.optTarget,
              quantity: optSetup.quantity,
              strictSkillGuard: rcInd.strictSkillGuard !== false,
              instDesk: instDeskInd,
            });
            if (indGuard.verdict === 'BLOCK') {
              recordBlockedTrade({
                symbol: sig.symbol,
                shortCode: optSetup.optionSymbol,
                strategy: sig.setup,
                side: sig.side,
                reasons: indGuard.reasons,
                netRR: indGuard.netRR,
              });
              continue;
            }

            const stratTag = `${sig.setup} · ${sig.side === 'BUY' ? 'BULL' : 'BEAR'} ${optSetup.optionType} (${optSetup.lots} Lot)`;
            daemonState.positions.unshift({
              id: `DMN-${Date.now()}-${optSetup.canonical}-${optSetup.strike}${optSetup.optionType}`,
              symbol: sig.symbol,
              underlyingSymbol: sig.symbol,
              shortCode: optSetup.optionSymbol,
              optionSymbol: optSetup.optionSymbol,
              optionType: optSetup.optionType,
              strike: optSetup.strike,
              expiry: optSetup.expiry,
              lotSize: optSetup.lotSize,
              lots: optSetup.lots,
              instrumentType: 'OPTION',
              spotAtEntry: optSetup.ocSpot ?? sig.close,
              spotAtLastOc: optSetup.ocSpot ?? sig.close,
              lastOcPremium: optSetup.optEntry,
              lastOcTs: optSetup.ocTs ?? Date.now(),
              delta: optSetup.delta,
              strategyCode: stratTag,
              side: 'BUY',
              entry: optSetup.optEntry,
              stop: optSetup.optStop,
              initialStop: optSetup.optStop,
              peakPrice: optSetup.optEntry,
              trailingStage: 'NONE',
              trailingSlActive: false,
              target: optSetup.optTarget,
              quantity: optSetup.quantity,
              ltp: optSetup.optEntry,
              status: 'OPEN',
              realizedPnl: 0,
              recordedAt: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }),
              recordedDateKey: todayIst,
            });
            openCount += 1;
            addDaemonLog(
              'EXECUTION',
              `[AUTO OPTION] BUY ${optSetup.quantity} (${optSetup.lots} Lot) ${optSetup.optionSymbol} @ ₹${optSetup.optEntry} (SL ₹${optSetup.optStop}, Tgt ₹${optSetup.optTarget}) · ${sig.setup}`
            );
            void dispatchServerTradeAlert({
              kind: 'OPEN',
              symbol: optSetup.optionSymbol,
              shortCode: optSetup.optionSymbol,
              side: 'BUY',
              strategyLabel: stratTag,
              price: optSetup.optEntry,
              stopLoss: optSetup.optStop,
              target: optSetup.optTarget,
              title: `NEW INDIA OPTION: BUY ${optSetup.optionSymbol}`,
              body: `${sig.setup} · ${optSetup.lots} Lot (${optSetup.quantity} Qty)\nPremium: ₹${optSetup.optEntry} | SL: ₹${optSetup.optStop} | Target: ₹${optSetup.optTarget}`,
            });
            break;
          }
        }
      }

      daemonState.cycleCount += 1;
      daemonState.lastSignalsCount = signals.length;
      daemonState.lastRunAt = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false,
      });
      if (reason === 'MANUAL' || reason === 'BOOT' || daemonState.cycleCount === 1) {
        addDaemonLog('SIGNAL', `Algo Cycle #${daemonState.cycleCount}: ${signals.length} setup(s) across ${priceMap.size} symbols.`);
      }
      saveDaemonState();
    } finally {
      if (daemonCycleToken === myCycleToken) {
        daemonCycleBusy = false;
      }
    }
  }

  const rescheduleDaemon = () => {
    if (daemonTimer) {
      clearInterval(daemonTimer);
      daemonTimer = null;
    }
    if (daemonState.enabled || daemonState.permanentAuto) {
      const intervalMs = Math.max(60, Math.min(180, daemonState.cycleSeconds || 60)) * 1000;
      daemonTimer = setInterval(() => {
        runAlgos5DaemonCycle('AUTO');
      }, intervalMs);
    }
  };

  let lastDaemonReadEvalMs = 0;

  app.get('/api/algos5/daemon', async (_req: Request, res: Response) => {
    const mkt = getNseTradingStatusIst();
    daemonState.marketOpen = mkt.canTrade;
    daemonState.marketStatus = mkt.statusText;
    const nowReadMs = Date.now();
    const shouldEvalTicks = nowReadMs - lastDaemonReadEvalMs >= 3000;
    if (shouldEvalTicks) lastDaemonReadEvalMs = nowReadMs;
    const readNowIst = new Date().toLocaleTimeString('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: false,
    });
    let stateMutatedOnRead = false;
    // Patch live Global MTM & enforce real-time Trailing SL / SL / Target onto open 24/7 globalTrades on read (throttled 3s)
    if (shouldEvalTicks && Array.isArray(daemonState.globalTrades) && daemonState.globalTrades.some((t) => t.status === 'OPEN')) {
      try {
        const ticks = await fetchGlobalLiveTicksSnapshot(nowReadMs);
        daemonState.globalTrades = daemonState.globalTrades.map((pt) => {
          if (pt.status !== 'OPEN') return pt;
          const live = ticks[pt.symbol]?.price;
          if (!live || live <= 0) return pt;
          const refPx = pt.ltp > 0 ? pt.ltp : pt.entry;
          const jumpRatio = Math.abs(live - refPx) / Math.max(refPx, 1e-6);
          if (jumpRatio > 0.05) return pt;
          const ev = evaluateFusionTradeTick(pt, live, readNowIst);
          if (ev.trade.status !== 'OPEN' || ev.trade.stopLoss !== pt.stopLoss) {
            stateMutatedOnRead = true;
          }
          return ev.trade;
        });
      } catch {
        // Fallback to cached ltp
      }
    }
    // Patch live India Option / NSE MTM & enforce Trailing SL / SL / Target on read (throttled 3s)
    const openIndiaPositions = Array.isArray(daemonState.positions)
      ? daemonState.positions.filter((p) => p.status === 'OPEN')
      : [];
    if (shouldEvalTicks && openIndiaPositions.length > 0) {
      try {
        const indiaMarks = await resolveIndiaPositionMarkPrices(openIndiaPositions, false);
        daemonState.positions = daemonState.positions.map((pos) => {
          if (pos.status !== 'OPEN') return pos;
          const mark = indiaMarks.get(pos.id);
          const live = mark?.price;
          if (!live || live <= 0) return pos;
          const dir = pos.side === 'SELL' ? -1 : 1;
          const nextPos: DaemonPosition = {
            ...pos,
            ltp: live,
            realizedPnl: Number(((live - pos.entry) * pos.quantity * dir).toFixed(2)),
          };
          if (mark?.fromOc) {
            nextPos.lastOcPremium = live;
            if (mark.ocTs) nextPos.lastOcTs = mark.ocTs;
            if (mark.spot && mark.spot > 0) nextPos.spotAtLastOc = mark.spot;
          }
          if (mark?.fromOc || nextPos.instrumentType !== 'OPTION') {
            const trail = computeSmartTrailingSl({
              side: nextPos.side,
              entry: nextPos.entry,
              currentSl: nextPos.stop,
              initialSl: nextPos.initialStop,
              peakPrice: nextPos.peakPrice,
              live,
              tickSize: 0.05,
              wideTrailForHighRR: nextPos.strategyCode.startsWith('NR4-'),
              ema921TrailRoom: nextPos.strategyCode.startsWith('EMA921-'),
              isOption:
                nextPos.instrumentType === 'OPTION' ||
                /\b(CE|PE)\b/i.test(nextPos.optionSymbol || nextPos.shortCode || ''),
            });
            nextPos.initialStop = trail.initialSl;
            nextPos.peakPrice = trail.peakPrice;
            nextPos.stop = trail.nextSl;
            nextPos.trailingStage = trail.trailingStage;
            nextPos.trailingSlActive = trail.trailingSlActive;
          }
          const hitTarget = nextPos.side === 'SELL' ? live <= nextPos.target : live >= nextPos.target;
          const hitStop = nextPos.side === 'SELL' ? live >= nextPos.stop : live <= nextPos.stop;
          if (hitTarget) {
            stateMutatedOnRead = true;
            nextPos.status = 'TARGET_HIT';
            nextPos.exitPrice = nextPos.target;
            nextPos.closedAtMs = Date.now();
            nextPos.realizedPnl = Number(((nextPos.target - nextPos.entry) * nextPos.quantity * dir).toFixed(2));
          } else if (hitStop) {
            stateMutatedOnRead = true;
            const pnl = Number(((nextPos.stop - nextPos.entry) * nextPos.quantity * dir).toFixed(2));
            nextPos.status = pnl > 0 && nextPos.trailingSlActive ? 'TRAIL_SL_HIT' : 'SL_HIT';
            nextPos.exitPrice = nextPos.stop;
            nextPos.closedAtMs = Date.now();
            nextPos.realizedPnl = pnl;
          }
          return nextPos;
        });
      } catch {
        // Fallback to cached ltp
      }
    }
    if (stateMutatedOnRead) saveDaemonState();
    const { alertConfig: _omitSecrets, ...safeDaemonState } = daemonState;
    res.json({
      ...safeDaemonState,
      riskStatus: computeDaemonRiskStatus(),
      alertStatus: getPublicAlertStatus(),
    });
  });

  app.get('/api/algos5/alerts/config', (_req: Request, res: Response) => {
    res.json({ ok: true, alertStatus: getPublicAlertStatus() });
  });

  app.post('/api/algos5/alerts/config', (req: Request, res: Response) => {
    const body = req.body ?? {};
    if (!daemonState.alertConfig) {
      daemonState.alertConfig = loadDaemonState().alertConfig!;
    }
    const cfg = daemonState.alertConfig;
    if (typeof body.enabled === 'boolean') cfg.enabled = body.enabled;
    if (typeof body.notifyOnOpen === 'boolean') cfg.notifyOnOpen = body.notifyOnOpen;
    if (typeof body.notifyOnExit === 'boolean') cfg.notifyOnExit = body.notifyOnExit;
    if (typeof body.ntfyEnabled === 'boolean') cfg.ntfyEnabled = body.ntfyEnabled;
    if (typeof body.ntfyTopic === 'string' && body.ntfyTopic.trim()) {
      const cleaned = body.ntfyTopic.trim().replace(/[^A-Za-z0-9_-]/g, '').slice(0, 64);
      if (cleaned) cfg.ntfyTopic = cleaned;
    }
    if (typeof body.telegramBotToken === 'string') {
      cfg.telegramBotToken = body.telegramBotToken.trim();
    }
    if (typeof body.telegramChatId === 'string') {
      cfg.telegramChatId = body.telegramChatId.trim();
    }
    if (typeof body.whatsappEnabled === 'boolean') cfg.whatsappEnabled = body.whatsappEnabled;
    if (typeof body.whatsappPhone === 'string' && body.whatsappPhone.trim()) {
      cfg.whatsappPhone = body.whatsappPhone.replace(/\D/g, '');
    }
    if (body.whatsappProvider === 'callmebot' || body.whatsappProvider === 'meta_cloud' || body.whatsappProvider === 'twilio') {
      cfg.whatsappProvider = body.whatsappProvider;
    }
    if (typeof body.whatsappApiKey === 'string') cfg.whatsappApiKey = body.whatsappApiKey.trim();
    if (typeof body.whatsappPhoneNumberId === 'string') cfg.whatsappPhoneNumberId = body.whatsappPhoneNumberId.trim();
    if (typeof body.whatsappAccessToken === 'string') cfg.whatsappAccessToken = body.whatsappAccessToken.trim();
    if (typeof body.whatsappTwilioSid === 'string') cfg.whatsappTwilioSid = body.whatsappTwilioSid.trim();
    if (typeof body.whatsappTwilioToken === 'string') cfg.whatsappTwilioToken = body.whatsappTwilioToken.trim();
    if (typeof body.whatsappTwilioFrom === 'string') cfg.whatsappTwilioFrom = body.whatsappTwilioFrom.trim();
    saveDaemonState();
    res.json({ ok: true, alertStatus: getPublicAlertStatus() });
  });

  app.post('/api/algos5/alerts/test', async (_req: Request, res: Response) => {
    const out = await dispatchServerTradeAlert(
      {
        kind: 'OPEN',
        symbol: 'EURUSD',
        shortCode: 'EURUSD',
        side: 'BUY',
        strategyLabel: '9-21 EMA / NR4 Coil Test',
        price: 1.0885,
        stopLoss: 1.085,
        target: 1.0955,
        title: 'TEST TRADE ALERT: BUY EURUSD',
        body: 'Mobile Trade Alert test active hai. Naya trade bante hi Entry, SL aur 1:2 Target turant aayega.',
      },
      true
    );
    res.json({ ok: true, event: out.event, channels: out.channels, alertStatus: getPublicAlertStatus() });
  });

  app.post('/api/algos5/alerts/client-trade', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const dedupeKey = typeof body.dedupeKey === 'string' ? body.dedupeKey.trim() : '';
    const now = Date.now();
    for (const [k, ts] of clientTradeAlertKeys.entries()) {
      if (now - ts > 30 * 60_000) clientTradeAlertKeys.delete(k);
    }
    if (dedupeKey && clientTradeAlertKeys.has(dedupeKey)) {
      res.json({ ok: true, skippedDuplicate: true });
      return;
    }
    if (dedupeKey) clientTradeAlertKeys.set(dedupeKey, now);

    const kind = body.kind === 'EXIT' ? 'EXIT' : 'OPEN';
    const side = body.side === 'SELL' ? 'SELL' : 'BUY';
    const symbol = String(body.symbol || 'TRADE').slice(0, 24);
    const shortCode = String(body.shortCode || symbol).slice(0, 24);
    const strategyLabel = String(body.strategyLabel || 'Auto Algo').slice(0, 64);
    const title = String(body.title || `${kind === 'OPEN' ? 'NEW TRADE' : 'TRADE CLOSED'}: ${side} ${shortCode}`).slice(0, 120);
    const msgBody = String(body.body || `${side} ${shortCode} (${strategyLabel})`).slice(0, 600);
    const price = Number(body.price) || 0;

    const out = await dispatchServerTradeAlert({
      kind,
      symbol,
      shortCode,
      side,
      strategyLabel,
      price,
      stopLoss: Number(body.stopLoss) || undefined,
      target: Number(body.target) || undefined,
      pnlText: typeof body.pnlText === 'string' ? body.pnlText : undefined,
      title,
      body: msgBody,
    });
    res.json({ ok: true, event: out.event, channels: out.channels });
  });

  app.get('/api/strategy/ema-9-21', async (_req: Request, res: Response) => {
    if (!Array.isArray(daemonState.ema921Signals) || daemonState.ema921Signals.length === 0) {
      try {
        await runAlgos5DaemonCycle('MANUAL');
      } catch {
        // Non-fatal
      }
    }
    res.json({
      ok: true,
      strategyName: '9-21 EMA Video Indicator (Crossover Pullback Break + P3 Opp-Touch Re-Entry · HTF Filtered · 1:2 RR)',
      updatedAt: daemonState.globalLastRunAt ?? null,
      signals: daemonState.ema921Signals ?? [],
    });
  });

  app.get('/api/strategy/nr4-breakout', async (_req: Request, res: Response) => {
    if (!Array.isArray(daemonState.nr4Signals) || daemonState.nr4Signals.length === 0) {
      try {
        await runAlgos5DaemonCycle('MANUAL');
      } catch {
        // Non-fatal
      }
    }
    res.json({
      ok: true,
      strategyName: 'NR4 Volatility Coil Breakout (EMA20/50/200 Aligned · 1:3.5R T1 / 1:4R T2)',
      updatedAt: daemonState.globalLastRunAt ?? null,
      signals: daemonState.nr4Signals ?? [],
    });
  });

  app.post('/api/algos5/daemon/config', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const todayIst = getIstDateKey();
    const mkt = getNseTradingStatusIst();
    daemonState.marketOpen = mkt.canTrade;
    daemonState.marketStatus = mkt.statusText;
    if (typeof body.permanentAuto === 'boolean') {
      daemonState.permanentAuto = body.permanentAuto;
      if (body.permanentAuto) {
        daemonState.enabled = true;
        daemonState.autoExecute = true;
        daemonState.lastPausedDate = null;
      }
      addDaemonLog('INFO', `Permanent Auto Mode ${body.permanentAuto ? 'LOCKED ON' : 'DISABLED'}.`);
    }
    if (typeof body.enabled === 'boolean') {
      daemonState.enabled = body.enabled;
      daemonState.lastPausedDate = body.enabled ? null : todayIst;
      addDaemonLog('INFO', `Server Algo Daemon ${body.enabled ? 'STARTED' : 'PAUSED'} by user.`);
    }
    if (typeof body.autoExecute === 'boolean') {
      daemonState.autoExecute = body.autoExecute;
    }
    if (typeof body.cycleSeconds === 'number' && Number.isFinite(body.cycleSeconds)) {
      daemonState.cycleSeconds = Math.max(60, Math.min(900, Math.round(body.cycleSeconds)));
    }
    if (typeof body.capital === 'number' && body.capital >= 1000) {
      daemonState.capital = body.capital;
    }
    if (body.riskConfig && typeof body.riskConfig === 'object') {
      const rc = getDaemonRiskConfig();
      const upd = body.riskConfig as Partial<DaemonRiskConfig>;
      if (typeof upd.indiaRiskPerTradePct === 'number' && Number.isFinite(upd.indiaRiskPerTradePct)) {
        rc.indiaRiskPerTradePct = Math.max(0.5, Math.min(5, upd.indiaRiskPerTradePct));
      }
      if (typeof upd.indiaMaxDailyLossPct === 'number' && Number.isFinite(upd.indiaMaxDailyLossPct)) {
        rc.indiaMaxDailyLossPct = Math.max(1, Math.min(15, upd.indiaMaxDailyLossPct));
      }
      if (typeof upd.indiaMaxOpenPositions === 'number' && Number.isFinite(upd.indiaMaxOpenPositions)) {
        rc.indiaMaxOpenPositions = Math.max(1, Math.min(6, Math.round(upd.indiaMaxOpenPositions)));
      }
      if (typeof upd.globalRiskPerTradeUsd === 'number' && Number.isFinite(upd.globalRiskPerTradeUsd)) {
        rc.globalRiskPerTradeUsd = Math.max(25, Math.min(2500, upd.globalRiskPerTradeUsd));
      }
      if (typeof upd.globalMaxDailyLossUsd === 'number' && Number.isFinite(upd.globalMaxDailyLossUsd)) {
        rc.globalMaxDailyLossUsd = Math.max(100, Math.min(10000, upd.globalMaxDailyLossUsd));
      }
      if (typeof upd.globalMaxOpenPositions === 'number' && Number.isFinite(upd.globalMaxOpenPositions)) {
        rc.globalMaxOpenPositions = Math.max(1, Math.min(10, Math.round(upd.globalMaxOpenPositions)));
      }
      if (typeof upd.slCooldownMinutes === 'number' && Number.isFinite(upd.slCooldownMinutes)) {
        rc.slCooldownMinutes = Math.max(15, Math.min(240, Math.round(upd.slCooldownMinutes)));
      }
      if (typeof upd.strictSkillGuard === 'boolean') {
        rc.strictSkillGuard = upd.strictSkillGuard;
        strictSkillGuardRef = upd.strictSkillGuard;
      }
      if (typeof upd.pauseIndiaNewEntries === 'boolean') {
        rc.pauseIndiaNewEntries = upd.pauseIndiaNewEntries;
        pauseIndiaEntriesRef = upd.pauseIndiaNewEntries;
      }
      addDaemonLog('RISK', `Updated Risk Config: India ${rc.indiaRiskPerTradePct}%/trade (Daily Lock -${rc.indiaMaxDailyLossPct}%), Global $${rc.globalRiskPerTradeUsd}/trade (Daily Lock -$${rc.globalMaxDailyLossUsd}), Skill Guard ${rc.strictSkillGuard ? 'ON' : 'OFF'}.`);
    }
    if (typeof body.closeGlobalTradeId === 'string' && body.closeGlobalTradeId.trim()) {
      const targetId = body.closeGlobalTradeId.trim();
      const nowIstStr = new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false });
      daemonState.globalTrades = (daemonState.globalTrades || []).map((t) =>
        t.id === targetId && t.status === 'OPEN'
          ? { ...t, status: 'SQUARED_OFF', closedAt: nowIstStr, closedAtMs: Date.now() }
          : t
      );
      addDaemonLog('RISK', `[24/7] Squared off paper trade ${targetId}.`);
    }
    if (typeof body.closePositionId === 'string' && body.closePositionId.trim()) {
      const targetId = body.closePositionId.trim();
      const targetPos = daemonState.positions.filter((p) => p.id === targetId && p.status === 'OPEN');
      const exitMap = await resolveIndiaPositionMarkPrices(targetPos, true);
      daemonState.positions = daemonState.positions.map((p) => {
        if (p.id !== targetId || p.status !== 'OPEN') return p;
        const exitPx = exitMap.get(p.id)?.price ?? p.ltp ?? p.entry;
        const dir = p.side === 'SELL' ? -1 : 1;
        const pnl = Number(((exitPx - p.entry) * p.quantity * dir).toFixed(2));
        return { ...p, status: 'SQUARED_OFF', exitPrice: exitPx, realizedPnl: pnl, closedAtMs: Date.now() };
      });
      addDaemonLog('RISK', `Squared off server India position ${targetId}.`);
    }
    if (body.squareOffAll === true) {
      daemonState.enabled = false;
      daemonState.lastPausedDate = todayIst;
      const openNse = daemonState.positions.filter((p) => p.status === 'OPEN');
      const exitMap = await resolveIndiaPositionMarkPrices(openNse, true);
      daemonState.positions = daemonState.positions.map((p) => {
        if (p.status !== 'OPEN') return p;
        const exitPx = exitMap.get(p.id)?.price ?? p.ltp ?? p.entry;
        const dir = p.side === 'SELL' ? -1 : 1;
        const pnl = Number(((exitPx - p.entry) * p.quantity * dir).toFixed(2));
        return { ...p, status: 'SQUARED_OFF', exitPrice: exitPx, realizedPnl: pnl, closedAtMs: Date.now() };
      });
      daemonState.globalTrades = (daemonState.globalTrades || []).map((t) =>
        t.status === 'OPEN'
          ? { ...t, status: 'SQUARED_OFF', closedAt: new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata', hour12: false }), closedAtMs: Date.now() }
          : t
      );
      addDaemonLog('RISK', 'Server Algo Daemon KILLSWITCH: All daemon positions squared off.');
    }
    rescheduleDaemon();
    if (body.runNow === true && daemonState.enabled) {
      await runAlgos5DaemonCycle('MANUAL');
    } else {
      saveDaemonState();
    }
    const { alertConfig: _omitSecrets, ...safeDaemonState } = daemonState;
    res.json({
      ...safeDaemonState,
      riskStatus: computeDaemonRiskStatus(),
      alertStatus: getPublicAlertStatus(),
    });
  });

  const alertChartCache = new Map<string, { buffer: Buffer; createdAt: number }>();

  function parseChartPngDataUrl(raw: unknown): Buffer | null {
    if (typeof raw !== 'string') return null;
    const match = raw.trim().match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    if (!match) return null;
    const buf = Buffer.from(match[1], 'base64');
    if (buf.length < 100 || buf.length > 1_500_000) return null;
    return buf;
  }

  function storeAlertChartPng(buf: Buffer): string {
    const id = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    alertChartCache.set(id, { buffer: buf, createdAt: Date.now() });
    if (alertChartCache.size > 40) {
      const oldestKey = alertChartCache.keys().next().value;
      if (oldestKey) alertChartCache.delete(oldestKey);
    }
    return id;
  }

  app.post('/api/alerts/chart-cache', (req: Request, res: Response) => {
    const buf = parseChartPngDataUrl(req.body?.chartImageBase64);
    if (!buf) {
      res.status(400).json({ error: 'Valid PNG chartImageBase64 (< 1.5MB) required.' });
      return;
    }
    const id = storeAlertChartPng(buf);
    const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
    const host = req.get('host');
    const url = host ? `${proto}://${host}/api/alerts/chart-cache/${id}.png` : `/api/alerts/chart-cache/${id}.png`;
    res.json({ ok: true, id, url });
  });

  app.get('/api/alerts/chart-cache/:id.png', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    if (!/^[a-zA-Z0-9_-]{6,32}$/.test(id)) {
      res.status(400).send('Invalid chart id');
      return;
    }
    const entry = alertChartCache.get(id);
    if (!entry) {
      res.status(404).send('Chart expired');
      return;
    }
    res.setHeader('Content-Type', 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(entry.buffer);
  });

  app.post('/api/alerts/telegram', async (req: Request, res: Response) => {
    try {
      const botToken = typeof req.body?.botToken === 'string' ? req.body.botToken.trim() : '';
      const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '';
      const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
      const chartBuf = parseChartPngDataUrl(req.body?.chartImageBase64);
      if (!botToken || !chatId || !text) {
        res.status(400).json({ error: 'botToken, chatId, and text are required.' });
        return;
      }
      if (!/^[0-9]{6,15}:[A-Za-z0-9_-]{20,60}$/.test(botToken)) {
        res.status(400).json({ error: 'Invalid Telegram Bot Token format.' });
        return;
      }

      let tgResp: globalThis.Response;
      if (chartBuf) {
        const form = new FormData();
        form.append('chat_id', chatId);
        form.append('caption', text.slice(0, 1000));
        form.append('parse_mode', 'HTML');
        form.append('photo', new Blob([new Uint8Array(chartBuf)], { type: 'image/png' }), 'setup_chart.png');
        tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendPhoto`, {
          method: 'POST',
          body: form,
          signal: AbortSignal.timeout(12000),
        });
      } else {
        tgResp = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: chatId,
            text: text.slice(0, 3800),
            parse_mode: 'HTML',
            disable_web_page_preview: true,
          }),
          signal: AbortSignal.timeout(8000),
        });
      }

      const tgJson = await tgResp.json().catch(() => ({}));
      if (!tgResp.ok || !tgJson?.ok) {
        res.status(502).json({ error: tgJson?.description || `Telegram API error (${tgResp.status})` });
        return;
      }
      res.json({ ok: true, messageId: tgJson?.result?.message_id ?? null, sentPhoto: Boolean(chartBuf) });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  app.post('/api/alerts/whatsapp', async (req: Request, res: Response) => {
    try {
      const provider = String(req.body?.provider ?? 'callmebot').trim().toLowerCase();
      const rawPhone = String(req.body?.phone ?? process.env.WHATSAPP_PHONE ?? '').replace(/\D/g, '');
      const normalizedPhone = rawPhone.length === 10 ? `91${rawPhone}` : rawPhone;
      const text = typeof req.body?.text === 'string' ? req.body.text.trim().slice(0, 3500) : '';
      const chartBuf = parseChartPngDataUrl(req.body?.chartImageBase64);
      let chartUrl = typeof req.body?.chartUrl === 'string' && /^https?:\/\//i.test(req.body.chartUrl)
        ? req.body.chartUrl.trim()
        : '';

      if (!chartUrl && chartBuf) {
        const id = storeAlertChartPng(chartBuf);
        const host = req.get('host');
        if (host && !host.startsWith('localhost') && !host.startsWith('127.0.0.1')) {
          const proto = req.get('x-forwarded-proto') || req.protocol || 'https';
          chartUrl = `${proto}://${host}/api/alerts/chart-cache/${id}.png`;
        }
      }

      if (!/^[0-9]{10,15}$/.test(normalizedPhone) || !text) {
        res.status(400).json({ error: 'Valid WhatsApp phone number (e.g. 917870641435) and message text are required.' });
        return;
      }

      if (provider === 'callmebot') {
        const apiKey = String(req.body?.apiKey ?? process.env.WHATSAPP_CALLMEBOT_API_KEY ?? '').trim();
        if (!/^[A-Za-z0-9_-]{4,40}$/.test(apiKey)) {
          res.status(400).json({ error: 'CallMeBot API Key required hai (pehle +34 644 71 81 99 par activation bhejkar key paayein).' });
          return;
        }
        const fullText = chartUrl ? `${text}\n\nChart PNG: ${chartUrl}` : text;
        const url = `https://api.callmebot.com/whatsapp.php?phone=${encodeURIComponent(normalizedPhone)}&text=${encodeURIComponent(fullText)}&apikey=${encodeURIComponent(apiKey)}`;
        const cbResp = await fetch(url, { signal: AbortSignal.timeout(10000) });
        const cbBody = await cbResp.text().catch(() => '');
        if (!cbResp.ok || /error|invalid|not registered/i.test(cbBody)) {
          res.status(502).json({ error: cbBody.slice(0, 180) || `CallMeBot HTTP ${cbResp.status}` });
          return;
        }
        res.json({ ok: true, provider: 'callmebot', phone: normalizedPhone, sentChartLink: Boolean(chartUrl) });
        return;
      }

      if (provider === 'meta_cloud') {
        const phoneNumberId = String(req.body?.phoneNumberId ?? process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
        const accessToken = String(req.body?.accessToken ?? process.env.WHATSAPP_CLOUD_TOKEN ?? '').trim();
        if (!/^[0-9]{6,25}$/.test(phoneNumberId) || accessToken.length < 20) {
          res.status(400).json({ error: 'Valid Meta Phone Number ID and Access Token are required.' });
          return;
        }

        let uploadedMediaId: string | null = null;
        if (chartBuf) {
          try {
            const mediaForm = new FormData();
            mediaForm.append('messaging_product', 'whatsapp');
            mediaForm.append('file', new Blob([new Uint8Array(chartBuf)], { type: 'image/png' }), 'setup_chart.png');
            const mResp = await fetch(`https://graph.facebook.com/v20.0/${phoneNumberId}/media`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${accessToken}` },
              body: mediaForm,
              signal: AbortSignal.timeout(12000),
            });
            if (mResp.ok) {
              const mJson = (await mResp.json().catch(() => ({}))) as { id?: string };
              if (mJson?.id) uploadedMediaId = mJson.id;
            }
          } catch {
            uploadedMediaId = null;
          }
        }

        const msgPayload = uploadedMediaId
          ? {
              messaging_product: 'whatsapp',
              to: normalizedPhone,
              type: 'image',
              image: { id: uploadedMediaId, caption: text.slice(0, 1020) },
            }
          : {
              messaging_product: 'whatsapp',
              to: normalizedPhone,
              type: 'text',
              text: { body: text },
            };

        const metaResp = await fetch(`https://graph.facebook.com/v20.0/${phoneNumberId}/messages`, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(msgPayload),
          signal: AbortSignal.timeout(10000),
        });
        const metaJson = (await metaResp.json().catch(() => ({}))) as {
          error?: { message?: string };
          messages?: Array<{ id?: string }>;
        };
        if (!metaResp.ok || metaJson?.error) {
          res.status(502).json({ error: metaJson?.error?.message || `WhatsApp Cloud API error (${metaResp.status})` });
          return;
        }
        res.json({ ok: true, provider: 'meta_cloud', messageId: metaJson?.messages?.[0]?.id ?? null, sentImage: Boolean(uploadedMediaId) });
        return;
      }

      if (provider === 'twilio') {
        const accountSid = String(req.body?.accountSid ?? process.env.TWILIO_ACCOUNT_SID ?? '').trim();
        const authToken = String(req.body?.authToken ?? process.env.TWILIO_AUTH_TOKEN ?? '').trim();
        const rawFrom = String(req.body?.fromNumber ?? process.env.TWILIO_WHATSAPP_FROM ?? '').replace(/\D/g, '');
        if (!/^AC[a-f0-9]{32}$/i.test(accountSid) || authToken.length < 16 || !/^[0-9]{10,15}$/.test(rawFrom)) {
          res.status(400).json({ error: 'Valid Twilio Account SID, Auth Token, and Sandbox/Sender WhatsApp number are required.' });
          return;
        }
        const params = new URLSearchParams({
          From: `whatsapp:+${rawFrom}`,
          To: `whatsapp:+${normalizedPhone}`,
          Body: text,
        });
        if (chartUrl && !chartUrl.includes('localhost') && !chartUrl.includes('127.0.0.1')) {
          params.append('MediaUrl', chartUrl);
        }
        const authHeader = Buffer.from(`${accountSid}:${authToken}`).toString('base64');
        const twResp = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${authHeader}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: params.toString(),
          signal: AbortSignal.timeout(10000),
        });
        const twJson = (await twResp.json().catch(() => ({}))) as { sid?: string; message?: string };
        if (!twResp.ok) {
          res.status(502).json({ error: twJson?.message || `Twilio error (${twResp.status})` });
          return;
        }
        res.json({ ok: true, provider: 'twilio', messageId: twJson?.sid ?? null, sentImage: Boolean(chartUrl) });
        return;
      }

      res.status(400).json({ error: 'Unsupported WhatsApp provider. Use callmebot, meta_cloud, or twilio.' });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ error: message });
    }
  });

  // --- Global Market Intelligence Multi-Asset Live Feed (10 Non-Stock Institutional Instruments) ---
  interface GlobalInstrumentDef {
    symbol: string;
    name: string;
    category: 'Cryptocurrency' | 'Forex' | 'Gold and Silver' | 'Global Indices';
    is24x7: boolean;
    decimals: number;
    binanceFutures?: string;
    bybitLinear?: string;
    yahooSymbol?: string;
    yahooFallback?: string;
    tvScan?: { market: 'crypto' | 'forex' | 'cfd' | 'futures' | 'america'; ticker: string };
  }

  const GLOBAL_INSTRUMENTS: GlobalInstrumentDef[] = [
    { symbol: 'BTCUSD', name: 'Bitcoin / US Dollar', category: 'Cryptocurrency', is24x7: true, decimals: 2, binanceFutures: 'BTCUSDT', yahooSymbol: 'BTC-USD', tvScan: { market: 'crypto', ticker: 'BINANCE:BTCUSDT.P' } },
    { symbol: 'SOLUSD', name: 'Solana / US Dollar', category: 'Cryptocurrency', is24x7: true, decimals: 2, binanceFutures: 'SOLUSDT', yahooSymbol: 'SOL-USD', tvScan: { market: 'crypto', ticker: 'BINANCE:SOLUSDT.P' } },
    { symbol: 'ETHUSDT.P', name: 'Ethereum Perpetual', category: 'Cryptocurrency', is24x7: true, decimals: 2, binanceFutures: 'ETHUSDT', yahooSymbol: 'ETH-USD', tvScan: { market: 'crypto', ticker: 'BINANCE:ETHUSDT.P' } },
    { symbol: 'XAGUSD', name: 'Silver Futures (SI=F / SI1!)', category: 'Gold and Silver', is24x7: false, decimals: 3, yahooSymbol: 'SI=F', tvScan: { market: 'futures', ticker: 'COMEX:SI1!' } },
    { symbol: 'XAUTUSD.P', name: 'Tether Gold Perp', category: 'Gold and Silver', is24x7: true, decimals: 2, bybitLinear: 'XAUTUSDT', tvScan: { market: 'crypto', ticker: 'BYBIT:XAUTUSDT.P' } },
    { symbol: 'XAUUSDT.P', name: 'Gold USDT Perpetual', category: 'Gold and Silver', is24x7: true, decimals: 2, binanceFutures: 'XAUUSDT', tvScan: { market: 'crypto', ticker: 'BINANCE:XAUUSDT.P' } },
    { symbol: 'NZDUSD', name: 'NZD / USD', category: 'Forex', is24x7: false, decimals: 5, yahooSymbol: 'NZDUSD=X', tvScan: { market: 'forex', ticker: 'FX:NZDUSD' } },
    { symbol: 'USDJPY', name: 'USD / JPY', category: 'Forex', is24x7: false, decimals: 3, yahooSymbol: 'USDJPY=X', tvScan: { market: 'forex', ticker: 'FX:USDJPY' } },
    { symbol: 'EURAUD', name: 'EUR / AUD (Kathy Lien)', category: 'Forex', is24x7: false, decimals: 5, yahooSymbol: 'EURAUD=X', tvScan: { market: 'forex', ticker: 'FX:EURAUD' } },
    { symbol: 'EURNZD', name: 'EUR / NZD (Kathy Lien)', category: 'Forex', is24x7: false, decimals: 5, yahooSymbol: 'EURNZD=X', tvScan: { market: 'forex', ticker: 'FX:EURNZD' } },
    { symbol: 'EURUSD', name: 'EUR / USD (Kathy Lien)', category: 'Forex', is24x7: false, decimals: 5, yahooSymbol: 'EURUSD=X', tvScan: { market: 'forex', ticker: 'FX:EURUSD' } },
    { symbol: 'US30', name: 'Dow Jones 30 Futures', category: 'Global Indices', is24x7: false, decimals: 2, yahooSymbol: 'YM=F', tvScan: { market: 'futures', ticker: 'CBOT_MINI:YM1!' } },
    { symbol: 'DXY', name: 'US Dollar Index', category: 'Global Indices', is24x7: false, decimals: 3, yahooSymbol: 'DX-Y.NYB', tvScan: { market: 'cfd', ticker: 'TVC:DXY' } },
  ];

  interface GlobalCandleSnapshot {
    fetchedAt: number;
    payload: unknown;
  }
  interface GlobalInstrumentSnapshotItem {
    symbol: string;
    name: string;
    category: GlobalInstrumentDef['category'];
    is24x7: boolean;
    decimals: number;
    price: number;
    change: number;
    changePercent: number;
    feedSource: string;
    sessionOpen: boolean;
    sessionLabel: string;
    isFreshLive: boolean;
    candleTimestamp: number;
    fetchedAt: number;
    dataAgeMs: number;
    dataQualityScore: number;
    fetchError: string | null;
    candles: { '1d': ScannerBar[]; '1h': ScannerBar[]; '15m': ScannerBar[] };
  }
  let globalFeedCache: GlobalCandleSnapshot | null = null;
  let globalFeedInFlight: Promise<unknown> | null = null;
  const lastGoodGlobalInstrumentMap = new Map<string, GlobalInstrumentSnapshotItem>();
  const GLOBAL_FEED_CACHE_TTL_MS = 20_000;
  const GLOBAL_FEED_STALE_TTL_MS = 120_000;

  async function fetchBinanceFuturesKlines(symbol: string, interval: '1d' | '1h' | '15m', limit = 140): Promise<ScannerBar[]> {
    const resp = await fetch(
      `https://fapi.binance.com/fapi/v1/klines?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`,
      { signal: AbortSignal.timeout(14000) }
    );
    if (!resp.ok) throw new Error(`Binance klines ${symbol} HTTP ${resp.status}`);
    const rows = (await resp.json()) as Array<[number, string, string, string, string, string]>;
    if (!Array.isArray(rows)) return [];
    return rows.map((k) => ({
      time: new Date(Number(k[0])).toISOString(),
      timestamp: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume: Number(k[5]) || 0,
    })).filter((b) => Number.isFinite(b.close) && b.close > 0);
  }

  async function fetchBybitLinearKlines(symbol: string, interval: 'D' | '60' | '15', limit = 140): Promise<ScannerBar[]> {
    const resp = await fetch(
      `https://api.bybit.com/v5/market/kline?category=linear&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}`,
      { signal: AbortSignal.timeout(11000) }
    );
    if (!resp.ok) throw new Error(`Bybit klines ${symbol} HTTP ${resp.status}`);
    const json = (await resp.json()) as { result?: { list?: Array<[string, string, string, string, string, string]> } };
    const list = json?.result?.list ?? [];
    if (!Array.isArray(list)) return [];
    return list
      .slice()
      .reverse()
      .map((k) => ({
        time: new Date(Number(k[0])).toISOString(),
        timestamp: Number(k[0]),
        open: Number(k[1]),
        high: Number(k[2]),
        low: Number(k[3]),
        close: Number(k[4]),
        volume: Number(k[5]) || 0,
      }))
      .filter((b) => Number.isFinite(b.close) && b.close > 0);
  }

  async function fetchGlobalTvQuotes(timeoutMs = 18000): Promise<Record<string, { price: number; changePercent: number; open?: number; high?: number; low?: number }>> {
    const byMarket = new Map<string, string[]>();
    for (const inst of GLOBAL_INSTRUMENTS) {
      if (!inst.tvScan) continue;
      const arr = byMarket.get(inst.tvScan.market) ?? [];
      arr.push(inst.tvScan.ticker);
      byMarket.set(inst.tvScan.market, arr);
    }
    const out: Record<string, { price: number; changePercent: number; open?: number; high?: number; low?: number }> = {};
    await Promise.allSettled(
      Array.from(byMarket.entries()).map(async ([market, tickers]) => {
        const resp = await fetch(`https://scanner.tradingview.com/${market}/scan`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'User-Agent': BROWSER_USER_AGENT },
          body: JSON.stringify({
            symbols: { tickers },
            columns: ['name', 'close', 'change', 'open', 'high', 'low'],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!resp.ok) return;
        const json = (await resp.json()) as { data?: Array<{ s: string; d: Array<number | string | null> }> };
        for (const row of json?.data ?? []) {
          const price = Number(row.d?.[1] ?? 0);
          const chgPct = Number(row.d?.[2] ?? 0);
          if (Number.isFinite(price) && price > 0) {
            out[row.s] = {
              price,
              changePercent: Number.isFinite(chgPct) ? chgPct : 0,
              open: Number(row.d?.[3] ?? 0) || undefined,
              high: Number(row.d?.[4] ?? 0) || undefined,
              low: Number(row.d?.[5] ?? 0) || undefined,
            };
          }
        }
      })
    );
    return out;
  }

  function isTradFiMarketOpenUtc(nowMs: number, category: GlobalInstrumentDef['category']): { isOpen: boolean; sessionLabel: string } {
    const d = new Date(nowMs);
    const utcDay = d.getUTCDay(); // 0=Sun .. 6=Sat
    const utcMin = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (category === 'Cryptocurrency') {
      return { isOpen: true, sessionLabel: '24/7 CRYPTO CONTINUOUS' };
    }
    const isWeekendClosed =
      utcDay === 6 ||
      (utcDay === 5 && utcMin >= 22 * 60) ||
      (utcDay === 0 && utcMin < 22 * 60);
    if (isWeekendClosed) {
      return { isOpen: false, sessionLabel: 'WEEKEND CLOSED' };
    }
    if (utcMin >= 0 && utcMin < 7 * 60) return { isOpen: true, sessionLabel: 'ASIA / TOKYO SESSION' };
    if (utcMin >= 7 * 60 && utcMin < 12 * 60) return { isOpen: true, sessionLabel: 'LONDON SESSION' };
    if (utcMin >= 12 * 60 && utcMin < 16 * 60) return { isOpen: true, sessionLabel: 'LONDON / NY OVERLAP' };
    return { isOpen: true, sessionLabel: 'NEW YORK SESSION' };
  }

  async function refreshGlobalIntelligenceFeedSnapshot(force = false): Promise<unknown> {
    if (globalFeedInFlight) return globalFeedInFlight;
    globalFeedInFlight = (async () => {
      const now = Date.now();
      const [tvQuotes, binance24hMap] = await Promise.all([
        fetchGlobalTvQuotes(),
        (async () => {
          const map: Record<string, { lastPrice: number; priceChangePercent: number; priceChange: number; highPrice: number; lowPrice: number; openPrice: number; volume: number }> = {};
          const syms = GLOBAL_INSTRUMENTS.map((g) => g.binanceFutures).filter(Boolean) as string[];
          await Promise.allSettled(
            syms.map(async (bs) => {
              const r = await fetch(`https://fapi.binance.com/fapi/v1/ticker/24hr?symbol=${encodeURIComponent(bs)}`, { signal: AbortSignal.timeout(12000) });
              if (!r.ok) return;
              const j = (await r.json()) as Record<string, string>;
              const lp = Number(j.lastPrice);
              if (Number.isFinite(lp) && lp > 0) {
                map[bs] = {
                  lastPrice: lp,
                  priceChangePercent: Number(j.priceChangePercent) || 0,
                  priceChange: Number(j.priceChange) || 0,
                  highPrice: Number(j.highPrice) || lp,
                  lowPrice: Number(j.lowPrice) || lp,
                  openPrice: Number(j.openPrice) || lp,
                  volume: Number(j.quoteVolume) || 0,
                };
              }
            })
          );
          return map;
        })(),
      ]);

      const instrumentsData: GlobalInstrumentSnapshotItem[] = [];
      const CHUNK = 6;
      for (let idx = 0; idx < GLOBAL_INSTRUMENTS.length; idx += CHUNK) {
        const batch = GLOBAL_INSTRUMENTS.slice(idx, idx + CHUNK);
        const batchOut = await Promise.all(
          batch.map(async (inst) => {
            let bars1d: ScannerBar[] = [];
            let bars1h: ScannerBar[] = [];
            let bars15m: ScannerBar[] = [];
            let feedSource = 'UNAVAILABLE';
            let fetchError: string | null = null;

            try {
              if (inst.binanceFutures) {
                const [dRes, hRes, mRes] = await Promise.allSettled([
                  fetchBinanceFuturesKlines(inst.binanceFutures, '1d', 90),
                  fetchBinanceFuturesKlines(inst.binanceFutures, '1h', 120),
                  fetchBinanceFuturesKlines(inst.binanceFutures, '15m', 140),
                ]);
                if (dRes.status === 'fulfilled') bars1d = dRes.value;
                if (hRes.status === 'fulfilled') bars1h = hRes.value;
                if (mRes.status === 'fulfilled') bars15m = mRes.value;
                if (bars15m.length >= 15 || bars1d.length >= 15) {
                  feedSource = 'BINANCE_FUTURES_LIVE';
                }
              } else if (inst.bybitLinear) {
                const [dRes, hRes, mRes] = await Promise.allSettled([
                  fetchBybitLinearKlines(inst.bybitLinear, 'D', 90),
                  fetchBybitLinearKlines(inst.bybitLinear, '60', 120),
                  fetchBybitLinearKlines(inst.bybitLinear, '15', 140),
                ]);
                if (dRes.status === 'fulfilled') bars1d = dRes.value;
                if (hRes.status === 'fulfilled') bars1h = hRes.value;
                if (mRes.status === 'fulfilled') bars15m = mRes.value;
                if (bars15m.length >= 15 || bars1d.length >= 15) {
                  feedSource = 'BYBIT_LINEAR_LIVE';
                }
              }
            } catch (e) {
              fetchError = e instanceof Error ? e.message : String(e);
            }

            if (bars15m.length < 20 || bars1d.length < 15) {
              for (const ySym of [inst.yahooSymbol, inst.yahooFallback].filter(Boolean) as string[]) {
                try {
                  const [dRes, hRes, mRes] = await Promise.allSettled([
                    bars1d.length >= 15 ? Promise.resolve({ bars: bars1d, cached: true }) : fetchSingleYahooCandles(ySym, '1d', '6mo', force),
                    bars1h.length >= 15 ? Promise.resolve({ bars: bars1h, cached: true }) : fetchSingleYahooCandles(ySym, '1h', '1mo', force),
                    bars15m.length >= 20 ? Promise.resolve({ bars: bars15m, cached: true }) : fetchSingleYahooCandles(ySym, '15m', '5d', force),
                  ]);
                  if (dRes.status === 'fulfilled' && dRes.value.bars.length > bars1d.length) bars1d = dRes.value.bars;
                  if (hRes.status === 'fulfilled' && hRes.value.bars.length > bars1h.length) bars1h = hRes.value.bars;
                  if (mRes.status === 'fulfilled' && mRes.value.bars.length > bars15m.length) bars15m = mRes.value.bars;
                  if (bars1d.length >= 15 && bars15m.length >= 15) {
                    feedSource = inst.tvScan && tvQuotes[inst.tvScan.ticker] ? 'TRADINGVIEW_YAHOO_HYBRID' : 'YAHOO_FINANCE';
                    fetchError = null;
                    break;
                  }
                } catch (ye) {
                  fetchError = ye instanceof Error ? ye.message : String(ye);
                }
              }
            }

            // Preserve last good candles if transient network hiccup occurred
            const prevGood = lastGoodGlobalInstrumentMap.get(inst.symbol);
            if (bars1d.length < 15 && prevGood?.candles['1d']?.length) bars1d = prevGood.candles['1d'];
            if (bars1h.length < 15 && prevGood?.candles['1h']?.length) bars1h = prevGood.candles['1h'];
            if (bars15m.length < 15 && prevGood?.candles['15m']?.length) bars15m = prevGood.candles['15m'];
            if (feedSource === 'UNAVAILABLE' && prevGood && prevGood.feedSource !== 'UNAVAILABLE') {
              feedSource = prevGood.feedSource;
            }

            const latest15m = bars15m[bars15m.length - 1];
            const latest1d = bars1d[bars1d.length - 1];
            const prev1d = bars1d[bars1d.length - 2];

            const bin24 = inst.binanceFutures ? binance24hMap[inst.binanceFutures] : undefined;
            const tvQ = inst.tvScan ? tvQuotes[inst.tvScan.ticker] : undefined;

            let price = latest15m?.close || latest1d?.close || prevGood?.price || 0;
            let changePercent = prevGood?.changePercent ?? 0;
            let change = prevGood?.change ?? 0;

            if (bin24) {
              price = bin24.lastPrice;
              changePercent = bin24.priceChangePercent;
              change = bin24.priceChange;
              if (feedSource === 'UNAVAILABLE') feedSource = 'BINANCE_FAPI_LIVE';
            } else if (tvQ && tvQ.price > 0) {
              price = tvQ.price;
              changePercent = tvQ.changePercent;
              const prevClose = changePercent !== 0 ? price / (1 + changePercent / 100) : price;
              change = price - prevClose;
              if (feedSource === 'UNAVAILABLE') feedSource = 'TRADINGVIEW_LIVE';
            } else if (latest1d && prev1d && prev1d.close > 0) {
              price = latest15m?.close || latest1d.close;
              change = price - prev1d.close;
              changePercent = (change / prev1d.close) * 100;
            }

            if (bars15m.length > 0 && price > 0) {
              const last = { ...bars15m[bars15m.length - 1] };
              const ratioDiff = Math.abs(price - last.close) / Math.max(last.close, 1e-6);
              const maxAllowedRatio = inst.is24x7 ? 0.03 : 0.004;
              if (ratioDiff <= maxAllowedRatio) {
                last.close = price;
                if (price > last.high) last.high = price;
                if (price < last.low) last.low = price;
                bars15m = [...bars15m.slice(0, -1), last];
              }
            }

            const candleTimestamp = latest15m?.timestamp || latest1d?.timestamp || 0;
            const dataAgeMs = candleTimestamp > 0 ? Math.max(0, now - candleTimestamp) : 999_999_999;
            const sessionInfo = inst.is24x7
              ? { isOpen: true, sessionLabel: '24/7 PERP CONTINUOUS' }
              : isTradFiMarketOpenUtc(now, inst.category);

            const isFreshLive =
              bars15m.length >= 15 &&
              price > 0 &&
              (inst.is24x7 ? (dataAgeMs <= 45 * 60 * 1000 || Boolean(bin24 || tvQ)) : sessionInfo.isOpen && dataAgeMs <= 60 * 60 * 1000);

            const completenessScore =
              (bars1d.length >= 30 ? 35 : bars1d.length > 0 ? 20 : 0) +
              (bars1h.length >= 40 ? 30 : bars1h.length > 0 ? 15 : 0) +
              (bars15m.length >= 50 ? 25 : bars15m.length > 0 ? 10 : 0) +
              (isFreshLive ? 10 : dataAgeMs < 72 * 3600 * 1000 ? 5 : 0);

            const itemOut: GlobalInstrumentSnapshotItem = {
              symbol: inst.symbol,
              name: inst.name,
              category: inst.category,
              is24x7: inst.is24x7,
              decimals: inst.decimals,
              price: Number(price.toFixed(inst.decimals)),
              change: Number(change.toFixed(inst.decimals)),
              changePercent: Number(changePercent.toFixed(2)),
              feedSource,
              sessionOpen: sessionInfo.isOpen,
              sessionLabel: sessionInfo.sessionLabel,
              isFreshLive,
              candleTimestamp,
              fetchedAt: now,
              dataAgeMs,
              dataQualityScore: Math.min(100, completenessScore),
              fetchError,
              candles: {
                '1d': bars1d.slice(-90),
                '1h': bars1h.slice(-120),
                '15m': bars15m.slice(-140),
              },
            };
            if (itemOut.price > 0 && itemOut.candles['15m'].length >= 15) {
              lastGoodGlobalInstrumentMap.set(inst.symbol, itemOut);
            }
            return itemOut;
          })
        );
        instrumentsData.push(...batchOut);
      }

      const liveCount = instrumentsData.filter((i) => i.isFreshLive).length;
      const availableCount = instrumentsData.filter((i) => i.price > 0 && i.candles['15m'].length >= 15).length;

      const utcMin = new Date(now).getUTCHours() * 60 + new Date(now).getUTCMinutes();
      const utcDay = new Date(now).getUTCDay();
      const tradFiClosed = utcDay === 6 || (utcDay === 5 && utcMin >= 22 * 60) || (utcDay === 0 && utcMin < 22 * 60);
      const activeGlobalSession = tradFiClosed
        ? 'Crypto 24/7 Live · TradFi Weekend Closed'
        : utcMin >= 12 * 60 && utcMin < 16 * 60
        ? 'London / New York Overlap'
        : utcMin >= 16 * 60 && utcMin < 21 * 60
        ? 'New York Session'
        : utcMin >= 7 * 60 && utcMin < 12 * 60
        ? 'London Session'
        : 'Tokyo / Sydney Session';

      const payload = {
        ok: true,
        fetchedAt: now,
        activeGlobalSession,
        tradFiOpen: !tradFiClosed,
        totalInstruments: GLOBAL_INSTRUMENTS.length,
        availableInstruments: availableCount,
        liveStreamingCount: liveCount,
        refreshIntervalSeconds: 15,
        instruments: instrumentsData,
      };

      globalFeedCache = {
        fetchedAt: availableCount < 9 ? Date.now() - GLOBAL_FEED_STALE_TTL_MS + 4000 : Date.now(),
        payload,
      };
      return payload;
    })().finally(() => {
      globalFeedInFlight = null;
    });
    return globalFeedInFlight;
  }

  app.get('/api/global/intelligence-feed', async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const now = Date.now();
      if (!force && globalFeedCache) {
        const age = now - globalFeedCache.fetchedAt;
        if (age < GLOBAL_FEED_CACHE_TTL_MS) {
          res.json(globalFeedCache.payload);
          return;
        }
        if (age < GLOBAL_FEED_STALE_TTL_MS) {
          refreshGlobalIntelligenceFeedSnapshot(false).catch(() => {});
          res.json(globalFeedCache.payload);
          return;
        }
      }

      const payload = await refreshGlobalIntelligenceFeedSnapshot(force);
      res.json(payload);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: message });
    }
  });

  // Fast cached Live Tick Snapshot for all 11 Global Instruments (Binance Futures + Bybit Linear + TradingView + Yahoo)
  interface GlobalLiveTickRecord {
    symbol: string;
    price: number;
    change: number;
    changePercent: number;
    decimals: number;
    source: string;
    isLive: boolean;
    timestamp: number;
  }
  let globalLiveTicksCache: { fetchedAt: number; ticks: Record<string, GlobalLiveTickRecord> } | null = null;
  let globalLiveTicksInFlight: Promise<Record<string, GlobalLiveTickRecord>> | null = null;
  const lastGoodGlobalTicks: Record<string, GlobalLiveTickRecord> = {};
  const binanceOpen24Cache: Record<string, { open24: number; updatedAt: number }> = {};
  let binanceBaselineInFlight: Promise<void> | null = null;

  async function refreshBinance24hBaselines(force = false): Promise<void> {
    const now = Date.now();
    const targets = GLOBAL_INSTRUMENTS.map((g) => g.binanceFutures).filter(Boolean) as string[];
    const needsRefresh =
      force ||
      targets.some((sym) => !binanceOpen24Cache[sym] || now - binanceOpen24Cache[sym].updatedAt > 30_000);
    if (!needsRefresh) return;
    if (binanceBaselineInFlight) return binanceBaselineInFlight;

    binanceBaselineInFlight = (async () => {
      try {
        const resp = await fetch('https://fapi.binance.com/fapi/v1/ticker/24hr', {
          signal: AbortSignal.timeout(3500),
        });
        if (!resp.ok) return;
        const rows = (await resp.json()) as Array<{ symbol?: string; openPrice?: string; lastPrice?: string }>;
        if (!Array.isArray(rows)) return;
        const wanted = new Set(targets);
        const ts = Date.now();
        for (const r of rows) {
          if (!r?.symbol || !wanted.has(r.symbol)) continue;
          const open24 = Number(r.openPrice) || Number(r.lastPrice);
          if (Number.isFinite(open24) && open24 > 0) {
            binanceOpen24Cache[r.symbol] = { open24, updatedAt: ts };
          }
        }
      } catch {
        // Non-fatal: fallback to TV changePercent or 0
      }
    })().finally(() => {
      binanceBaselineInFlight = null;
    });

    return binanceBaselineInFlight;
  }

  async function refreshGlobalLiveTicksSnapshot(now = Date.now()): Promise<Record<string, GlobalLiveTickRecord>> {
    if (globalLiveTicksInFlight) return globalLiveTicksInFlight;

    globalLiveTicksInFlight = (async () => {
      const ticks: Record<string, GlobalLiveTickRecord> = {};
      // Fire 24h baseline refresh in background if stale so live tick round-trip stays <400ms
      refreshBinance24hBaselines(false).catch(() => {});

      const [fapiPriceList, tvQuotes, bybitResp] = await Promise.all([
        fetch('https://fapi.binance.com/fapi/v1/ticker/price', { signal: AbortSignal.timeout(2500) })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
        fetchGlobalTvQuotes(3200).catch(() => ({} as Record<string, { price: number; changePercent: number }>)),
        fetch('https://api.bybit.com/v5/market/tickers?category=linear&symbol=XAUTUSDT', { signal: AbortSignal.timeout(2200) })
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null),
      ]);

      const fapiPriceMap = new Map<string, { price: number; time: number }>();
      if (Array.isArray(fapiPriceList)) {
        for (const item of fapiPriceList as Array<{ symbol?: string; price?: string; time?: number }>) {
          const sym = item?.symbol;
          const p = Number(item?.price);
          if (sym && Number.isFinite(p) && p > 0) {
            fapiPriceMap.set(sym, { price: p, time: Number(item?.time) || now });
          }
        }
      }

      for (const inst of GLOBAL_INSTRUMENTS) {
        if (!inst.binanceFutures) continue;
        const fapi = fapiPriceMap.get(inst.binanceFutures);
        if (!fapi) continue;
        const tvRef = inst.tvScan ? tvQuotes[inst.tvScan.ticker] : undefined;
        const baseline = binanceOpen24Cache[inst.binanceFutures]?.open24;
        const pct = baseline && baseline > 0
          ? ((fapi.price - baseline) / baseline) * 100
          : tvRef?.changePercent ?? 0;
        const chg = baseline && baseline > 0
          ? fapi.price - baseline
          : pct !== 0
          ? fapi.price - fapi.price / (1 + pct / 100)
          : 0;
        ticks[inst.symbol] = {
          symbol: inst.symbol,
          price: Number(fapi.price.toFixed(inst.decimals)),
          change: Number(chg.toFixed(inst.decimals)),
          changePercent: Number(pct.toFixed(2)),
          decimals: inst.decimals,
          source: 'BINANCE_FAPI_LIVE',
          isLive: true,
          timestamp: Math.max(now, fapi.time),
        };
      }

      const bybItem = (bybitResp as { result?: { list?: Array<{ lastPrice?: string; price24hPcnt?: string; prevPrice24h?: string }> } } | null)?.result?.list?.[0];
      if (bybItem && Number(bybItem.lastPrice) > 0) {
        const lp = Number(bybItem.lastPrice);
        const prev24 = Number(bybItem.prevPrice24h) || lp;
        const pct = Number(bybItem.price24hPcnt || 0) * 100;
        ticks['XAUTUSD.P'] = {
          symbol: 'XAUTUSD.P',
          price: Number(lp.toFixed(2)),
          change: Number((lp - prev24).toFixed(2)),
          changePercent: Number(pct.toFixed(2)),
          decimals: 2,
          source: 'BYBIT_LINEAR_LIVE',
          isLive: true,
          timestamp: Date.now(),
        };
      }

      for (const inst of GLOBAL_INSTRUMENTS) {
        if (ticks[inst.symbol]) continue;
        const tv = inst.tvScan ? tvQuotes[inst.tvScan.ticker] : undefined;
        if (tv && tv.price > 0) {
          const prev = tv.changePercent !== 0 ? tv.price / (1 + tv.changePercent / 100) : tv.price;
          const sess = inst.is24x7 ? { isOpen: true } : isTradFiMarketOpenUtc(now, inst.category);
          ticks[inst.symbol] = {
            symbol: inst.symbol,
            price: Number(tv.price.toFixed(inst.decimals)),
            change: Number((tv.price - prev).toFixed(inst.decimals)),
            changePercent: Number(tv.changePercent.toFixed(2)),
            decimals: inst.decimals,
            source: 'TRADINGVIEW_LIVE',
            isLive: sess.isOpen,
            timestamp: Date.now(),
          };
        }
      }

      const missingInsts = GLOBAL_INSTRUMENTS.filter((inst) => !ticks[inst.symbol]);
      if (missingInsts.length > 0) {
        await Promise.allSettled(
          missingInsts.map(async (inst) => {
            for (const ySym of [inst.yahooSymbol, inst.yahooFallback].filter(Boolean) as string[]) {
              for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
                try {
                  const resp = await fetch(
                    `https://${host}/v8/finance/chart/${encodeURIComponent(ySym)}?interval=1d&range=2d`,
                    { headers: { 'User-Agent': BROWSER_USER_AGENT }, signal: AbortSignal.timeout(3000) }
                  );
                  if (!resp.ok) continue;
                  const json = (await resp.json()) as {
                    chart?: { result?: Array<{ meta?: { regularMarketPrice?: number; chartPreviousClose?: number; regularMarketTime?: number } }> };
                  };
                  const meta = json?.chart?.result?.[0]?.meta;
                  const lp = meta?.regularMarketPrice;
                  if (typeof lp === 'number' && Number.isFinite(lp) && lp > 0) {
                    const prev = meta?.chartPreviousClose || lp;
                    const chg = lp - prev;
                    const sess = inst.is24x7 ? { isOpen: true } : isTradFiMarketOpenUtc(now, inst.category);
                    ticks[inst.symbol] = {
                      symbol: inst.symbol,
                      price: Number(lp.toFixed(inst.decimals)),
                      change: Number(chg.toFixed(inst.decimals)),
                      changePercent: Number((prev > 0 ? (chg / prev) * 100 : 0).toFixed(2)),
                      decimals: inst.decimals,
                      source: `YAHOO_${ySym.replace(/[^A-Z0-9]/gi, '_')}`,
                      isLive: sess.isOpen,
                      timestamp: meta?.regularMarketTime ? meta.regularMarketTime * 1000 : Date.now(),
                    };
                    break;
                  }
                } catch {
                  // try next host
                }
              }
              if (ticks[inst.symbol]) break;
            }
          })
        );
      }

      for (const [k, v] of Object.entries(ticks)) {
        lastGoodGlobalTicks[k] = v;
      }
      for (const inst of GLOBAL_INSTRUMENTS) {
        if (!ticks[inst.symbol] && lastGoodGlobalTicks[inst.symbol]) {
          ticks[inst.symbol] = lastGoodGlobalTicks[inst.symbol];
        }
      }

      globalLiveTicksCache = { fetchedAt: Date.now(), ticks };
      return ticks;
    })().finally(() => {
      globalLiveTicksInFlight = null;
    });

    return globalLiveTicksInFlight;
  }

  async function fetchGlobalLiveTicksSnapshot(now = Date.now()): Promise<Record<string, GlobalLiveTickRecord>> {
    if (globalLiveTicksCache) {
      const age = now - globalLiveTicksCache.fetchedAt;
      if (age < 1200) return globalLiveTicksCache.ticks;
      if (age < 30000) {
        // Wait up to 2.5s for truly fresh ticks instead of immediately returning stale prices; fallback to cache only on timeout
        const freshOrTimeout = await Promise.race([
          refreshGlobalLiveTicksSnapshot(now).catch(() => null),
          new Promise<null>((resolve) => setTimeout(() => resolve(null), 2500)),
        ]);
        return freshOrTimeout && Object.keys(freshOrTimeout).length > 0 ? freshOrTimeout : globalLiveTicksCache.ticks;
      }
    }
    return refreshGlobalLiveTicksSnapshot(now);
  }

  app.get('/api/global/live-ticks', async (_req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    try {
      const now = Date.now();
      const ticks = await fetchGlobalLiveTicksSnapshot(now);
      res.json({ ok: true, fetchedAt: now, count: Object.keys(ticks).length, ticks });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: message });
    }
  });

  // --- Live Multi-Market News Aggregator & AI Trading/Market Agent (/api/agent/*) ---
  interface MarketNewsItem {
    id: string;
    title: string;
    source: string;
    category: 'INDIA' | 'GLOBAL' | 'COMMODITIES' | 'FOREX' | 'CRYPTO';
    link: string;
    publishedAt: string;
    summary: string;
  }

  const NEWS_FEED_SOURCES: Array<{
    url: string;
    source: string;
    category: MarketNewsItem['category'];
  }> = [
    // Moneycontrol India Wires
    {
      url: 'https://www.moneycontrol.com/rss/marketreports.xml',
      source: 'Moneycontrol Markets',
      category: 'INDIA',
    },
    {
      url: 'https://www.moneycontrol.com/rss/buzzingstocks.xml',
      source: 'Moneycontrol Stocks',
      category: 'INDIA',
    },
    {
      url: 'https://www.moneycontrol.com/rss/latestnews.xml',
      source: 'Moneycontrol Latest',
      category: 'INDIA',
    },
    {
      url: 'https://www.moneycontrol.com/rss/business.xml',
      source: 'Moneycontrol Business',
      category: 'INDIA',
    },
    // Investing.com Multi-Market Wires
    {
      url: 'https://in.investing.com/rss/news.rss',
      source: 'Investing.com India',
      category: 'INDIA',
    },
    {
      url: 'https://www.investing.com/rss/news.rss',
      source: 'Investing.com Global',
      category: 'GLOBAL',
    },
    {
      url: 'https://www.investing.com/rss/news_25.rss',
      source: 'Investing.com Stocks',
      category: 'GLOBAL',
    },
    {
      url: 'https://www.investing.com/rss/news_1.rss',
      source: 'Investing.com Forex',
      category: 'FOREX',
    },
    {
      url: 'https://www.investing.com/rss/news_11.rss',
      source: 'Investing.com Commodities',
      category: 'COMMODITIES',
    },
    {
      url: 'https://www.investing.com/rss/news_301.rss',
      source: 'Investing.com Crypto',
      category: 'CRYPTO',
    },
    // Yahoo Finance India & Global Wires
    {
      url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5ENSEI,%5ENSEBANK,%5EBSESN,USDINR=X&region=IN&lang=en-IN',
      source: 'Yahoo Finance India',
      category: 'INDIA',
    },
    {
      url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=%5ENSEI,%5EBSESN,%5EGSPC,GC=F,SI=F,CL=F,EURUSD=X,BTC-USD,ETH-USD,SOL-USD&region=US&lang=en-US',
      source: 'Yahoo Finance Multi-Market',
      category: 'GLOBAL',
    },
    {
      url: 'https://finance.yahoo.com/news/rssindex',
      source: 'Yahoo Finance',
      category: 'GLOBAL',
    },
    // Additional India & Global Wires
    {
      url: 'https://economictimes.indiatimes.com/markets/rssfeeds/1977021501.cms',
      source: 'Economic Times Markets',
      category: 'INDIA',
    },
    {
      url: 'https://www.livemint.com/rss/markets',
      source: 'LiveMint Markets',
      category: 'INDIA',
    },
    {
      url: 'https://search.cnbc.com/rs/search/combinedcms/view.xml?partnerId=wrss01&id=10000664',
      source: 'CNBC Finance',
      category: 'GLOBAL',
    },
    {
      url: 'https://news.google.com/rss/search?q=Gold+Silver+Crude+Oil+MCX+COMEX+price+news&hl=en-IN&gl=IN&ceid=IN:en',
      source: 'Commodities Wire',
      category: 'COMMODITIES',
    },
    {
      url: 'https://news.google.com/rss/search?q=Forex+DXY+Fed+USD+EURUSD+currency+market+news&hl=en-US&gl=US&ceid=US:en',
      source: 'Forex & Fed Wire',
      category: 'FOREX',
    },
    {
      url: 'https://www.coindesk.com/arc/outboundfeeds/rss/',
      source: 'CoinDesk',
      category: 'CRYPTO',
    },
  ];

  let newsCache: { fetchedAt: number; items: MarketNewsItem[] } | null = null;
  let newsInFlight: Promise<MarketNewsItem[]> | null = null;

  function decodeXmlEntities(raw: string): string {
    return raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;|&apos;/g, "'")
      .replace(/&nbsp;/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function parseRssItems(
    xml: string,
    defaultSource: string,
    category: MarketNewsItem['category']
  ): MarketNewsItem[] {
    const items: MarketNewsItem[] = [];
    const itemBlocks = xml.match(/<item\b[\s\S]*?<\/item>/gi) || [];
    for (const block of itemBlocks.slice(0, 8)) {
      const titleRaw = block.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || '';
      const linkRaw = block.match(/<link\b[^>]*>([\s\S]*?)<\/link>/i)?.[1] || '';
      const pubRaw = block.match(/<pubDate\b[^>]*>([\s\S]*?)<\/pubDate>/i)?.[1] || '';
      const descRaw = block.match(/<description\b[^>]*>([\s\S]*?)<\/description>/i)?.[1] || '';
      const srcRaw = block.match(/<source\b[^>]*>([\s\S]*?)<\/source>/i)?.[1] || '';

      const title = decodeXmlEntities(titleRaw);
      const link = decodeXmlEntities(linkRaw);
      const parsedSrc = decodeXmlEntities(srcRaw);
      const source = parsedSrc && parsedSrc.length <= 42 ? parsedSrc : defaultSource;
      const summary = decodeXmlEntities(descRaw).slice(0, 220);
      if (!title || title.length < 10) continue;

      items.push({
        id: `${category}-${crypto.createHash('md5').update(`${title}|${link}`).digest('hex').slice(0, 10)}`,
        title,
        source,
        category,
        link,
        publishedAt: pubRaw ? decodeXmlEntities(pubRaw) : new Date().toUTCString(),
        summary,
      });
    }
    return items;
  }

  async function fetchMultiMarketNews(force = false): Promise<MarketNewsItem[]> {
    const now = Date.now();
    if (!force && newsCache && now - newsCache.fetchedAt < 120_000) {
      return newsCache.items;
    }
    if (newsInFlight) return newsInFlight;

    newsInFlight = (async () => {
      const results = await Promise.all(
        NEWS_FEED_SOURCES.map(async (feed) => {
          try {
            const resp = await fetch(feed.url, {
              headers: {
                'User-Agent': BROWSER_USER_AGENT,
                Accept: 'application/rss+xml, application/xml, text/xml, */*',
              },
              signal: AbortSignal.timeout(4500),
            });
            if (!resp.ok) return [] as MarketNewsItem[];
            const buf = await resp.arrayBuffer();
            const contentType = resp.headers.get('content-type') || '';
            const utf8Preview = new TextDecoder('utf-8', { fatal: false }).decode(buf.slice(0, 240));
            const isLatin1 = /iso-8859-1|latin1/i.test(contentType) || /encoding=["']iso-8859-1["']/i.test(utf8Preview);
            const xml = new TextDecoder(isLatin1 ? 'iso-8859-1' : 'utf-8', { fatal: false }).decode(buf);
            const parsed = parseRssItems(xml, feed.source, feed.category);
            parsed.sort((a, b) => (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0));
            return parsed;
          } catch {
            return [] as MarketNewsItem[];
          }
        })
      );

      // Interleave round-robin across feeds so Moneycontrol, Investing.com, Yahoo Finance, ET & LiveMint all surface prominently
      const merged: MarketNewsItem[] = [];
      const seenTitles = new Set<string>();
      const maxPerFeed = 6;
      for (let rank = 0; rank < maxPerFeed; rank++) {
        for (const list of results) {
          const item = list[rank];
          if (!item) continue;
          const norm = item.title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 64);
          if (!norm || seenTitles.has(norm)) continue;
          seenTitles.add(norm);
          merged.push(item);
        }
      }

      newsCache = { fetchedAt: Date.now(), items: merged.slice(0, 72) };
      return newsCache.items;
    })().finally(() => {
      newsInFlight = null;
    });

    return newsInFlight;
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
    optIdxCallLong: number;
    optIdxCallShort: number;
    optIdxCallNet: number;
    optIdxCallNetChange1D: number | null;
    optIdxPutLong: number;
    optIdxPutShort: number;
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
    lastUpdated: string;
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

  let institutionalDeskCache: InstitutionalDeskData | null = null;
  let institutionalDeskInFlight: Promise<InstitutionalDeskData> | null = null;

  function parseFaoParticipantCsv(csvText: string): {
    asOfDate: string | null;
    rows: Record<'FII' | 'DII' | 'Pro' | 'Client', {
      futIdxLong: number;
      futIdxShort: number;
      futStkLong: number;
      futStkShort: number;
      optIdxCallLong: number;
      optIdxPutLong: number;
      optIdxCallShort: number;
      optIdxPutShort: number;
    }>;
  } | null {
    const lines = csvText
      .split(/\r?\n|\r/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length < 3) return null;

    const titleLine = lines[0];
    const dateMatch = titleLine.match(/as on\s+([A-Za-z]+\s+\d{1,2},\s+\d{4})/i);
    const asOfDate = dateMatch ? dateMatch[1] : null;

    const headerIdx = lines.findIndex((l) => /^Client Type\s*,/i.test(l));
    if (headerIdx < 0) return null;
    const headers = lines[headerIdx].split(',').map((h) => h.trim().toLowerCase());
    const colIndex = (name: string) => headers.findIndex((h) => h === name.toLowerCase());

    const iType = colIndex('client type');
    const iFutIdxL = colIndex('future index long');
    const iFutIdxS = colIndex('future index short');
    const iFutStkL = colIndex('future stock long');
    const iFutStkS = colIndex('future stock short');
    const iOptCallL = colIndex('option index call long');
    const iOptPutL = colIndex('option index put long');
    const iOptCallS = colIndex('option index call short');
    const iOptPutS = colIndex('option index put short');
    if (iType < 0 || iFutIdxL < 0 || iFutIdxS < 0) return null;

    const rows = {} as Record<'FII' | 'DII' | 'Pro' | 'Client', {
      futIdxLong: number;
      futIdxShort: number;
      futStkLong: number;
      futStkShort: number;
      optIdxCallLong: number;
      optIdxPutLong: number;
      optIdxCallShort: number;
      optIdxPutShort: number;
    }>;

    const numAt = (cols: string[], idx: number) => {
      if (idx < 0 || idx >= cols.length) return 0;
      const n = Number(String(cols[idx]).replace(/,/g, '').trim());
      return Number.isFinite(n) ? n : 0;
    };

    for (const rowLine of lines.slice(headerIdx + 1)) {
      const cols = rowLine.split(',').map((c) => c.trim());
      const pType = cols[iType];
      if (pType === 'FII' || pType === 'DII' || pType === 'Pro' || pType === 'Client') {
        rows[pType] = {
          futIdxLong: numAt(cols, iFutIdxL),
          futIdxShort: numAt(cols, iFutIdxS),
          futStkLong: numAt(cols, iFutStkL),
          futStkShort: numAt(cols, iFutStkS),
          optIdxCallLong: numAt(cols, iOptCallL),
          optIdxPutLong: numAt(cols, iOptPutL),
          optIdxCallShort: numAt(cols, iOptCallS),
          optIdxPutShort: numAt(cols, iOptPutS),
        };
      }
    }

    if (!rows.FII || !rows.DII) return null;
    return { asOfDate, rows };
  }

  async function fetchMoneycontrolIndexPulse(code: string): Promise<MoneycontrolIndexPulse | null> {
    try {
      const resp = await fetch(
        `https://priceapi.moneycontrol.com/pricefeed/notapplicable/inidicesindia/${encodeURIComponent(code)}`,
        {
          headers: {
            'User-Agent': BROWSER_USER_AGENT,
            Accept: 'application/json',
          },
          signal: AbortSignal.timeout(4000),
        }
      );
      if (!resp.ok) return null;
      const json = (await resp.json()) as { data?: Record<string, unknown> };
      const d = json?.data;
      if (!d) return null;
      const n = (v: unknown) => {
        const parsed = Number(v);
        return Number.isFinite(parsed) ? parsed : 0;
      };
      return {
        name: String(d.company || code),
        symbol: String(d.symbol || code),
        price: n(d.pricecurrent),
        change: n(d.CHANGE ?? d.pricechange),
        changePercent: n(d.PERCCHANGE ?? d.pricepercentchange),
        high: n(d.HIGH),
        low: n(d.LOW),
        wk52High: n(d['52wkhi']),
        wk52Low: n(d['52wklow']),
        advances: n(d.adv),
        declines: n(d.decl),
        sma30: n(d['30d']),
        sma50: n(d['50d']),
        sma200: n(d['200d']),
        m1ChangePct: n(d.cl1mPerChange ?? d['1mth']),
        ytdPct: n(d.YTD ?? d.clYtdPerChange),
        lastUpdated: String(d.lastupd || ''),
      };
    } catch {
      return null;
    }
  }

  async function fetchInstitutionalDeskData(force = false): Promise<InstitutionalDeskData> {
    const now = Date.now();
    if (!force && institutionalDeskCache && now - institutionalDeskCache.fetchedAt < 10 * 60_000) {
      return institutionalDeskCache;
    }
    if (institutionalDeskInFlight) return institutionalDeskInFlight;

    institutionalDeskInFlight = (async () => {
      const sourcesUsed: string[] = [];

      // 1. NSE Cash FII/DII + Moneycontrol Nifty50 & BankNifty in parallel
      const [cashRes, mcNifty, mcBankNifty] = await Promise.all([
        (async () => {
          try {
            const resp = await fetch('https://www.nseindia.com/api/fiidiiTradeReact', {
              headers: {
                'User-Agent': BROWSER_USER_AGENT,
                Referer: 'https://www.nseindia.com/reports/fii-dii',
                Accept: 'application/json',
              },
              signal: AbortSignal.timeout(4500),
            });
            if (!resp.ok) return null;
            const arr = (await resp.json()) as Array<{
              category?: string;
              date?: string;
              buyValue?: string;
              sellValue?: string;
              netValue?: string;
            }>;
            if (!Array.isArray(arr) || arr.length === 0) return null;
            sourcesUsed.push('NSE FII/DII Cash API');
            const fiiRow = arr.find((r) => /fii|fpi/i.test(String(r.category || '')));
            const diiRow = arr.find((r) => /^dii$/i.test(String(r.category || '').trim()));
            const toTriplet = (row?: typeof fiiRow) =>
              row
                ? {
                    buyCr: Number(Number(row.buyValue || 0).toFixed(2)),
                    sellCr: Number(Number(row.sellValue || 0).toFixed(2)),
                    netCr: Number(Number(row.netValue || 0).toFixed(2)),
                  }
                : null;
            return {
              date: fiiRow?.date || diiRow?.date || null,
              fii: toTriplet(fiiRow),
              dii: toTriplet(diiRow),
            };
          } catch {
            return null;
          }
        })(),
        fetchMoneycontrolIndexPulse('in;NSX'),
        fetchMoneycontrolIndexPulse('in;nbx'),
      ]);

      if (mcNifty || mcBankNifty) sourcesUsed.push('Moneycontrol PriceAPI (Nifty/BankNifty)');

      // 2. NSE F&O Participant OI CSV (same official source Sensibull FII/DII F&O displays) — latest 2 trading dates
      const istNowMs = Date.now() + 330 * 60_000;
      const candidateDates: Array<{ ddMMyyyy: string; label: string }> = [];
      for (let dOffset = 0; dOffset < 10; dOffset++) {
        const dt = new Date(istNowMs - dOffset * 86_400_000);
        const dow = dt.getUTCDay();
        if (dow === 0 || dow === 6) continue; // skip Sat/Sun
        const dd = String(dt.getUTCDate()).padStart(2, '0');
        const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const yyyy = dt.getUTCFullYear();
        candidateDates.push({ ddMMyyyy: `${dd}${mm}${yyyy}`, label: `${dd}-${mm}-${yyyy}` });
      }

      const faoResults: Array<{ ddMMyyyy: string; parsed: NonNullable<ReturnType<typeof parseFaoParticipantCsv>> }> = [];
      for (const cand of candidateDates) {
        if (faoResults.length >= 2) break;
        try {
          const resp = await fetch(
            `https://nsearchives.nseindia.com/content/nsccl/fao_participant_oi_${cand.ddMMyyyy}.csv`,
            {
              headers: { 'User-Agent': BROWSER_USER_AGENT },
              signal: AbortSignal.timeout(4000),
            }
          );
          if (!resp.ok) continue;
          const csv = await resp.text();
          const parsed = parseFaoParticipantCsv(csv);
          if (parsed) {
            faoResults.push({ ddMMyyyy: cand.ddMMyyyy, parsed });
          }
        } catch {
          // continue checking earlier trading date
        }
      }

      if (faoResults.length > 0) sourcesUsed.push('NSE Participant F&O OI (Sensibull Source)');

      const latestFao = faoResults[0]?.parsed || null;
      const prevFao = faoResults[1]?.parsed || null;

      const order: Array<'FII' | 'DII' | 'Pro' | 'Client'> = ['FII', 'DII', 'Pro', 'Client'];
      const participants: InstitutionalParticipantFno[] = latestFao
        ? order
            .filter((k) => Boolean(latestFao.rows[k]))
            .map((k) => {
              const cur = latestFao.rows[k];
              const prv = prevFao?.rows[k];
              const futIdxNet = cur.futIdxLong - cur.futIdxShort;
              const totIdxFut = cur.futIdxLong + cur.futIdxShort;
              const futIdxLongPct = totIdxFut > 0 ? Number(((cur.futIdxLong / totIdxFut) * 100).toFixed(1)) : 50;
              const futStkNet = cur.futStkLong - cur.futStkShort;
              const optIdxCallNet = cur.optIdxCallLong - cur.optIdxCallShort;
              const optIdxPutNet = cur.optIdxPutLong - cur.optIdxPutShort;

              return {
                participant: k,
                futIdxLong: cur.futIdxLong,
                futIdxShort: cur.futIdxShort,
                futIdxNet,
                futIdxLongPct,
                futIdxNetChange1D: prv ? futIdxNet - (prv.futIdxLong - prv.futIdxShort) : null,
                futStkNet,
                futStkNetChange1D: prv ? futStkNet - (prv.futStkLong - prv.futStkShort) : null,
                optIdxCallLong: cur.optIdxCallLong,
                optIdxCallShort: cur.optIdxCallShort,
                optIdxCallNet,
                optIdxCallNetChange1D: prv ? optIdxCallNet - (prv.optIdxCallLong - prv.optIdxCallShort) : null,
                optIdxPutLong: cur.optIdxPutLong,
                optIdxPutShort: cur.optIdxPutShort,
                optIdxPutNet,
                optIdxPutNetChange1D: prv ? optIdxPutNet - (prv.optIdxPutLong - prv.optIdxPutShort) : null,
              };
            })
        : [];

      const fiiFno = participants.find((p) => p.participant === 'FII');
      let fnoBias: InstitutionalDeskData['fnoBias'] = 'HEDGED_NEUTRAL';
      let fnoSummaryText = 'FII F&O participant positioning syncing.';
      if (fiiFno) {
        if (fiiFno.futIdxLongPct >= 58) fnoBias = 'BULLISH';
        else if (fiiFno.futIdxLongPct >= 48 && (fiiFno.futIdxNetChange1D ?? 0) >= 0) fnoBias = 'MILD_BULLISH';
        else if (fiiFno.futIdxLongPct <= 35) fnoBias = 'BEARISH';
        else if (fiiFno.futIdxLongPct <= 45 && (fiiFno.futIdxNetChange1D ?? 0) <= 0) fnoBias = 'MILD_BEARISH';
        else fnoBias = 'HEDGED_NEUTRAL';

        const chgStr =
          fiiFno.futIdxNetChange1D !== null
            ? `${fiiFno.futIdxNetChange1D >= 0 ? '+' : ''}${fiiFno.futIdxNetChange1D.toLocaleString('en-IN')} 1D`
            : '';
        fnoSummaryText = `FII Index Futures ${fiiFno.futIdxLongPct}% Long (Net ${fiiFno.futIdxNet >= 0 ? '+' : ''}${fiiFno.futIdxNet.toLocaleString('en-IN')} cts${chgStr ? `, ${chgStr}` : ''}) | Idx Call Net ${fiiFno.optIdxCallNet >= 0 ? '+' : ''}${fiiFno.optIdxCallNet.toLocaleString('en-IN')} | Idx Put Net ${fiiFno.optIdxPutNet >= 0 ? '+' : ''}${fiiFno.optIdxPutNet.toLocaleString('en-IN')}`;
      }

      institutionalDeskCache = {
        fetchedAt: Date.now(),
        cashDate: cashRes?.date || null,
        cash: {
          fii: cashRes?.fii || null,
          dii: cashRes?.dii || null,
        },
        fnoDate: latestFao?.asOfDate || null,
        fnoPrevDate: prevFao?.asOfDate || null,
        fnoBias,
        fnoSummaryText,
        participants,
        moneycontrol: {
          nifty50: mcNifty,
          bankNifty: mcBankNifty,
        },
        sourcesUsed,
      };
      return institutionalDeskCache;
    })().finally(() => {
      institutionalDeskInFlight = null;
    });

    return institutionalDeskInFlight;
  }

  app.get('/api/agent/fii-dii', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const desk = await fetchInstitutionalDeskData(force);
      res.json({ ok: true, ...desk });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: msg });
    }
  });

  app.get('/api/agent/news', async (req: Request, res: Response) => {
    try {
      const force = req.query.force === '1' || req.query.force === 'true';
      const cat = typeof req.query.category === 'string' ? req.query.category.toUpperCase() : 'ALL';
      const [allItems, globalTicks, institutionalDesk] = await Promise.all([
        fetchMultiMarketNews(force),
        Promise.race([
          fetchGlobalLiveTicksSnapshot(Date.now()).catch(() => ({} as Record<string, GlobalLiveTickRecord>)),
          new Promise<Record<string, GlobalLiveTickRecord>>((r) => setTimeout(() => r({}), 1200)),
        ]),
        Promise.race([
          fetchInstitutionalDeskData(force).catch(() => null),
          new Promise<InstitutionalDeskData | null>((r) => setTimeout(() => r(null), 2600)),
        ]),
      ]);
      const items =
        cat && cat !== 'ALL'
          ? allItems.filter((item) => item.category === cat)
          : allItems;

      // Also build real-time market movers pulse from live India + Global prices
      const indiaQuotesObj = (yahooQuotesCache?.quotes || {}) as Record<
        string,
        { id?: string; name?: string; symbol?: string; price?: number; changePercent?: number; source?: string }
      >;
      const indiaSeen = new Set<string>();
      const pulse: Array<{
        id: string;
        title: string;
        source: string;
        category: MarketNewsItem['category'];
        changePercent: number;
        priceText: string;
      }> = [];

      for (const q of Object.values(indiaQuotesObj)) {
        const sym = q.symbol || q.id || '';
        if (!sym || indiaSeen.has(sym) || !q.price) continue;
        indiaSeen.add(sym);
        const pct = Number((q.changePercent ?? 0).toFixed(2));
        pulse.push({
          id: `PULSE-IND-${sym}`,
          title: `${q.name || sym} trading at ₹${q.price} (${pct >= 0 ? '+' : ''}${pct}%)`,
          source: q.source || 'NSE_LIVE',
          category: 'INDIA',
          changePercent: pct,
          priceText: `₹${q.price}`,
        });
      }

      for (const t of Object.values(globalTicks)) {
        const gCat: MarketNewsItem['category'] =
          t.symbol.includes('XAU') || t.symbol.includes('XAG')
            ? 'COMMODITIES'
            : t.symbol.includes('BTC') || t.symbol.includes('ETH') || t.symbol.includes('SOL')
            ? 'CRYPTO'
            : t.symbol.includes('US30') || t.symbol.includes('DXY')
            ? 'GLOBAL'
            : 'FOREX';
        const pct = Number((t.changePercent ?? 0).toFixed(2));
        pulse.push({
          id: `PULSE-GLB-${t.symbol}`,
          title: `${t.symbol} live @ ${t.price} (${pct >= 0 ? '+' : ''}${pct}%)`,
          source: t.source || 'GLOBAL_LIVE',
          category: gCat,
          changePercent: pct,
          priceText: String(t.price),
        });
      }

      const filteredPulse = (
        cat && cat !== 'ALL' ? pulse.filter((p) => p.category === cat) : pulse
      )
        .sort((a, b) => Math.abs(b.changePercent) - Math.abs(a.changePercent))
        .slice(0, 14);

      res.json({
        ok: true,
        fetchedAt: newsCache?.fetchedAt ?? Date.now(),
        count: items.length,
        items,
        marketPulse: filteredPulse,
        institutionalDesk,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: msg });
    }
  });

  // --- AI Agent Media Upload Store (Images & Videos for Multimodal Analysis) ---
  const AGENT_MEDIA_DIR = '/tmp/apex_agent_media';
  try {
    fs.mkdirSync(AGENT_MEDIA_DIR, { recursive: true });
  } catch {}

  interface UploadedAgentMedia {
    id: string;
    name: string;
    mimeType: string;
    sizeBytes: number;
    kind: 'image' | 'video';
    localPath: string;
    geminiFileUri?: string;
    geminiFileName?: string;
    createdAt: number;
  }
  const uploadedAgentMediaMap = new Map<string, UploadedAgentMedia>();

  const MIME_BY_EXT: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.heic': 'image/heic',
    '.heif': 'image/heif',
    '.mp4': 'video/mp4',
    '.m4v': 'video/mp4',
    '.webm': 'video/webm',
    '.mov': 'video/quicktime',
    '.mkv': 'video/x-matroska',
    '.mpeg': 'video/mpeg',
    '.mpg': 'video/mpeg',
    '.3gp': 'video/3gpp',
    '.avi': 'video/x-msvideo',
  };

  function pruneOldAgentMedia() {
    const cutoff = Date.now() - 3 * 60 * 60_000;
    for (const [id, rec] of uploadedAgentMediaMap.entries()) {
      if (rec.createdAt < cutoff) {
        uploadedAgentMediaMap.delete(id);
        try {
          if (fs.existsSync(rec.localPath)) fs.unlinkSync(rec.localPath);
        } catch {}
      }
    }
  }

  function buildLiveAuditReport(instDeskOverride?: InstitutionalDeskData | null) {
    const rc = getDaemonRiskConfig();
    return auditStrategiesAndSignals({
      indiaPositions: daemonState.positions || [],
      globalTrades: daemonState.globalTrades || [],
      ema921Signals: daemonState.ema921Signals || [],
      nr4Signals: daemonState.nr4Signals || [],
      riskConfig: rc,
      blockedHistory: daemonState.blockedTrades || [],
      instDesk: instDeskOverride ?? null,
    });
  }

  app.post(
    '/api/agent/upload',
    express.raw({ type: () => true, limit: '65mb' }),
    async (req: Request, res: Response) => {
      try {
        pruneOldAgentMedia();
        const rawBuf = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
        if (rawBuf.length === 0) {
          res.status(400).json({ ok: false, error: 'Empty file payload. Please select a valid image or video.' });
          return;
        }
        if (rawBuf.length > 60 * 1024 * 1024) {
          res.status(413).json({ ok: false, error: 'File size exceeds 60 MB upload limit.' });
          return;
        }

        const rawNameHeader = String(req.headers['x-file-name'] || 'upload').trim();
        let fileName = 'upload';
        try {
          fileName = decodeURIComponent(rawNameHeader);
        } catch {
          fileName = rawNameHeader;
        }
        fileName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 80) || 'upload';

        const ext = path.extname(fileName).toLowerCase();
        const rawMime = String(req.headers['x-mime-type'] || req.headers['content-type'] || '')
          .split(';')[0]
          .trim()
          .toLowerCase();
        let mimeType = rawMime === 'image/jpg' ? 'image/jpeg' : rawMime;
        if (!mimeType || mimeType === 'application/octet-stream') {
          mimeType = MIME_BY_EXT[ext] || '';
        }

        const isImage = mimeType.startsWith('image/');
        const isVideo = mimeType.startsWith('video/');
        if (!isImage && !isVideo) {
          res.status(400).json({
            ok: false,
            error: `Unsupported file type (${mimeType || 'unknown'}). Upload PNG, JPG, WEBP, GIF, MP4, MOV, or WEBM.`,
          });
          return;
        }

        const id = `MED-${Date.now()}-${crypto.randomBytes(4).toString('hex')}`;
        const safeExt = ext || (isVideo ? '.mp4' : '.png');
        const localPath = path.join(AGENT_MEDIA_DIR, `${id}${safeExt}`);
        fs.mkdirSync(AGENT_MEDIA_DIR, { recursive: true });
        fs.writeFileSync(localPath, rawBuf);

        let geminiFileUri: string | undefined;
        let geminiFileName: string | undefined;

        // Upload videos and larger images (> 4 MB) to Gemini Files API so generateContent stays lightweight & fast
        if (isVideo || rawBuf.length > 4 * 1024 * 1024) {
          try {
            const ai = getGeminiClient();
            const uploaded = await ai.files.upload({
              file: localPath,
              config: {
                mimeType,
                displayName: fileName,
              },
            });
            geminiFileName = uploaded.name;
            geminiFileUri = uploaded.uri;
            let state = uploaded.state;
            const pollDeadline = Date.now() + 45_000;
            while (state === 'PROCESSING' && geminiFileName && Date.now() < pollDeadline) {
              await new Promise((r) => setTimeout(r, 1200));
              const checked = await ai.files.get({ name: geminiFileName });
              state = checked.state;
              if (checked.uri) geminiFileUri = checked.uri;
              if (state === 'FAILED') {
                throw new Error('Video processing failed on Gemini File API.');
              }
            }
            if (state === 'PROCESSING') {
              throw new Error('Video is still processing; please try a shorter clip (< 60s).');
            }
          } catch (uploadErr) {
            if (rawBuf.length > 14 * 1024 * 1024) {
              try {
                fs.unlinkSync(localPath);
              } catch {}
              const errMsg = uploadErr instanceof Error ? uploadErr.message : 'Media upload to AI failed.';
              res.status(502).json({ ok: false, error: errMsg });
              return;
            }
            // <= 14 MB gracefully falls back to inlineData in /api/agent/chat
            geminiFileUri = undefined;
            geminiFileName = undefined;
          }
        }

        const record: UploadedAgentMedia = {
          id,
          name: fileName,
          mimeType,
          sizeBytes: rawBuf.length,
          kind: isVideo ? 'video' : 'image',
          localPath,
          geminiFileUri,
          geminiFileName,
          createdAt: Date.now(),
        };
        uploadedAgentMediaMap.set(id, record);

        res.json({
          ok: true,
          attachment: {
            id: record.id,
            name: record.name,
            mimeType: record.mimeType,
            sizeBytes: record.sizeBytes,
            kind: record.kind,
            previewUrl: `/api/agent/media/${record.id}`,
            geminiReady: Boolean(record.geminiFileUri || record.sizeBytes <= 14 * 1024 * 1024),
          },
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(500).json({ ok: false, error: msg });
      }
    }
  );

  app.get('/api/agent/media/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '').trim();
    const rec = uploadedAgentMediaMap.get(id);
    if (!rec || !fs.existsSync(rec.localPath)) {
      res.status(404).json({ ok: false, error: 'Media attachment not found or expired.' });
      return;
    }
    res.setHeader('Content-Type', rec.mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.sendFile(rec.localPath);
  });

  app.get('/api/agent/audit', async (_req: Request, res: Response) => {
    try {
      const instDesk = await Promise.race([
        fetchInstitutionalDeskData(false).catch(() => null),
        new Promise<InstitutionalDeskData | null>((r) => setTimeout(() => r(null), 850)),
      ]);
      const audit = buildLiveAuditReport(instDesk);
      res.json({
        ok: true,
        audit,
        riskConfig: getDaemonRiskConfig(),
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: msg });
    }
  });

  app.post('/api/agent/apply-fix', (req: Request, res: Response) => {
    try {
      const body = (req.body ?? {}) as {
        fixId?: unknown;
        applyAll?: unknown;
        patch?: Partial<DaemonRiskConfig>;
      };
      const rc = getDaemonRiskConfig();
      const preAudit = buildLiveAuditReport(null);
      const appliedFixes: Array<{ id: string; title: string }> = [];

      const applyPatch = (patch: Partial<DaemonRiskConfig>, label: string, id: string) => {
        if (typeof patch.strictSkillGuard === 'boolean') {
          rc.strictSkillGuard = patch.strictSkillGuard;
          strictSkillGuardRef = patch.strictSkillGuard;
        }
        if (typeof patch.pauseIndiaNewEntries === 'boolean') {
          rc.pauseIndiaNewEntries = patch.pauseIndiaNewEntries;
          pauseIndiaEntriesRef = patch.pauseIndiaNewEntries;
        }
        if (typeof patch.indiaRiskPerTradePct === 'number' && Number.isFinite(patch.indiaRiskPerTradePct)) {
          rc.indiaRiskPerTradePct = Math.max(0.5, Math.min(5, patch.indiaRiskPerTradePct));
        }
        if (typeof patch.indiaMaxOpenPositions === 'number' && Number.isFinite(patch.indiaMaxOpenPositions)) {
          rc.indiaMaxOpenPositions = Math.max(1, Math.min(6, Math.round(patch.indiaMaxOpenPositions)));
        }
        if (typeof patch.globalMaxOpenPositions === 'number' && Number.isFinite(patch.globalMaxOpenPositions)) {
          rc.globalMaxOpenPositions = Math.max(1, Math.min(10, Math.round(patch.globalMaxOpenPositions)));
        }
        if (typeof patch.slCooldownMinutes === 'number' && Number.isFinite(patch.slCooldownMinutes)) {
          rc.slCooldownMinutes = Math.max(15, Math.min(240, Math.round(patch.slCooldownMinutes)));
        }
        appliedFixes.push({ id, title: label });
      };

      if (body.applyAll === true) {
        for (const f of preAudit.proposedFixes) {
          if (!f.alreadyApplied) {
            applyPatch(f.patch, f.title, f.id);
          }
        }
      } else if (typeof body.fixId === 'string' && body.fixId.trim()) {
        const target = preAudit.proposedFixes.find((f) => f.id === body.fixId);
        if (!target) {
          res.status(404).json({ ok: false, error: `Unknown fixId: ${body.fixId}` });
          return;
        }
        applyPatch(target.patch, target.title, target.id);
      } else if (body.patch && typeof body.patch === 'object') {
        applyPatch(body.patch, 'Custom AI Guardrail Patch', 'CUSTOM_PATCH');
      } else {
        res.status(400).json({ ok: false, error: 'Provide fixId, applyAll: true, or patch object.' });
        return;
      }

      if (appliedFixes.length > 0) {
        addDaemonLog(
          'RISK',
          `[AI AUTO-FIX APPLIED] ${appliedFixes.map((a) => a.id).join(', ')} -> Risk ${rc.indiaRiskPerTradePct}%, Cooldown ${rc.slCooldownMinutes}m, MaxGlobal ${rc.globalMaxOpenPositions}, SkillGuard ${rc.strictSkillGuard ? 'ON' : 'OFF'}.`
        );
        saveDaemonState();
      }

      const postAudit = buildLiveAuditReport(null);
      res.json({
        ok: true,
        appliedFixes,
        riskConfig: rc,
        audit: postAudit,
      });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: msg });
    }
  });

  app.post('/api/agent/risk-gate', (req: Request, res: Response) => {
    try {
      const b = (req.body ?? {}) as Record<string, unknown>;
      const symbol = typeof b.symbol === 'string' && b.symbol.trim() ? b.symbol.trim().toUpperCase() : 'NIFTY';
      const segRaw = typeof b.segment === 'string' ? b.segment.toUpperCase() : 'FNO_OPT';
      const segment: IndianSegment =
        segRaw === 'EQ_INTRADAY' || segRaw === 'EQ_DELIVERY' || segRaw === 'FNO_FUT' || segRaw === 'FNO_OPT'
          ? segRaw
          : 'FNO_OPT';
      const side: 'BUY' | 'SELL' = String(b.side || 'BUY').toUpperCase() === 'SELL' ? 'SELL' : 'BUY';
      const entry = Number(b.entry);
      const stopLoss = Number(b.stopLoss);
      const target = Number(b.target);
      const quantity = Number(b.quantity);
      if (!Number.isFinite(entry) || !Number.isFinite(stopLoss) || !Number.isFinite(target) || entry <= 0) {
        res.status(400).json({ ok: false, error: 'Valid positive numeric entry, stopLoss, and target are required.' });
        return;
      }
      const gate = evaluateIndianRiskGate({
        symbol,
        segment,
        side,
        entry,
        stopLoss,
        target,
        quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 75,
        capitalInr: Number.isFinite(Number(b.capitalInr)) ? Number(b.capitalInr) : daemonState.capital,
        riskPct: Number.isFinite(Number(b.riskPct)) ? Number(b.riskPct) : getDaemonRiskConfig().indiaRiskPerTradePct,
        fnoBan: b.fnoBan === true,
        asmGsm: b.asmGsm === true,
        enforceIstWindow: b.enforceIstWindow !== false,
      });
      res.json({ ok: true, gate });
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      res.status(500).json({ ok: false, error: msg });
    }
  });

  app.post('/api/agent/chat', async (req: Request, res: Response) => {
    let activeModel = DEFAULT_GEMINI_MODEL;
    const AGENT_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
    try {
      const body = (req.body ?? {}) as {
        message?: unknown;
        history?: unknown;
        focusMarket?: unknown;
        includeNews?: unknown;
        language?: unknown;
        attachments?: unknown;
      };

      const rawAttachments = Array.isArray(body.attachments) ? body.attachments : [];
      const attachmentIds = rawAttachments
        .map((a) => (a && typeof a === 'object' ? (a as { id?: unknown }).id : null))
        .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        .slice(0, 5);

      const rawMsg = typeof body.message === 'string' ? body.message.trim() : '';
      const message =
        rawMsg ||
        (attachmentIds.length > 0
          ? 'Is uploaded chart image / trading video ko Indian Day Trader Skill (SMC + Supply/Demand + 9-21 EMA + Risk Gate) ke hisab se detail me analyze karo: Trend, Zones, Galtiyan, aur exact Entry/SL/Target levels batao.'
          : '');

      if (!message) {
        res.status(400).json({ ok: false, error: 'Please enter a question or upload an image/video.' });
        return;
      }

      const focusMarket = typeof body.focusMarket === 'string' ? body.focusMarket.toUpperCase() : 'ALL';
      const language = typeof body.language === 'string' ? body.language.toUpperCase() : 'HINGLISH';
      const includeNews = body.includeNews !== false;

      const ai = getGeminiClient();

      // Build multimodal parts for uploaded images / videos
      const mediaParts: Array<Record<string, unknown>> = [];
      const mediaSummaryNames: string[] = [];
      for (const attId of attachmentIds) {
        const meta = uploadedAgentMediaMap.get(attId);
        if (!meta) continue;
        mediaSummaryNames.push(`${meta.name} (${meta.kind})`);
        if (meta.geminiFileUri) {
          mediaParts.push({
            fileData: {
              fileUri: meta.geminiFileUri,
              mimeType: meta.mimeType,
            },
          });
        } else if (fs.existsSync(meta.localPath)) {
          const buf = fs.readFileSync(meta.localPath);
          mediaParts.push({
            inlineData: {
              mimeType: meta.mimeType,
              data: buf.toString('base64'),
            },
          });
        }
      }

      // Gather live multi-market snapshot, institutional FII/DII + Moneycontrol breadth & RSS news in parallel
      const [globalTicks, rssNews, instDesk] = await Promise.all([
        Promise.race([
          fetchGlobalLiveTicksSnapshot(Date.now()).catch(() => ({} as Record<string, GlobalLiveTickRecord>)),
          new Promise<Record<string, GlobalLiveTickRecord>>((r) => setTimeout(() => r({}), 1500)),
        ]),
        includeNews
          ? Promise.race([
              fetchMultiMarketNews(false).catch(() => [] as MarketNewsItem[]),
              new Promise<MarketNewsItem[]>((r) => setTimeout(() => r([]), 3800)),
            ])
          : Promise.resolve([] as MarketNewsItem[]),
        Promise.race([
          fetchInstitutionalDeskData(false).catch(() => null),
          new Promise<InstitutionalDeskData | null>((r) => setTimeout(() => r(null), 2600)),
        ]),
      ]);

      const mkt = getNseTradingStatusIst();
      const nowIstStr = new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' });

      // Format India quotes snapshot
      const indiaQuotesObj = (yahooQuotesCache?.quotes || {}) as Record<
        string,
        { name?: string; symbol?: string; price?: number; changePercent?: number }
      >;
      const indiaSummaryLines = Object.values(indiaQuotesObj)
        .slice(0, 12)
        .map((q) => `${q.name || q.symbol || 'INDEX'}: ₹${q.price ?? 0} (${(q.changePercent ?? 0) >= 0 ? '+' : ''}${Number(q.changePercent || 0).toFixed(2)}%)`);

      // Format Global ticks snapshot
      const globalSummaryLines = Object.values(globalTicks)
        .slice(0, 11)
        .map((t) => `${t.symbol}: ${t.price} (${t.changePercent >= 0 ? '+' : ''}${Number(t.changePercent || 0).toFixed(2)}%)`);

      // Format Institutional FII/DII Cash & F&O (NSE/Sensibull source) + Moneycontrol Breadth
      const fiiCashLine = instDesk?.cash?.fii
        ? `FII/FPI Cash (${instDesk.cashDate || 'Latest'}): Buy ₹${instDesk.cash.fii.buyCr} Cr, Sell ₹${instDesk.cash.fii.sellCr} Cr, Net ${instDesk.cash.fii.netCr >= 0 ? '+' : ''}₹${instDesk.cash.fii.netCr} Cr`
        : 'FII Cash: Unavailable';
      const diiCashLine = instDesk?.cash?.dii
        ? `DII Cash (${instDesk.cashDate || 'Latest'}): Buy ₹${instDesk.cash.dii.buyCr} Cr, Sell ₹${instDesk.cash.dii.sellCr} Cr, Net ${instDesk.cash.dii.netCr >= 0 ? '+' : ''}₹${instDesk.cash.dii.netCr} Cr`
        : 'DII Cash: Unavailable';
      const fnoParticipantLines = (instDesk?.participants || []).map(
        (p) =>
          `  - ${p.participant}: IdxFut Net ${p.futIdxNet >= 0 ? '+' : ''}${p.futIdxNet} (${p.futIdxLongPct}% Long${p.futIdxNetChange1D !== null ? `, 1D Chg ${p.futIdxNetChange1D >= 0 ? '+' : ''}${p.futIdxNetChange1D}` : ''}) | IdxCall Net ${p.optIdxCallNet >= 0 ? '+' : ''}${p.optIdxCallNet} | IdxPut Net ${p.optIdxPutNet >= 0 ? '+' : ''}${p.optIdxPutNet} | StkFut Net ${p.futStkNet >= 0 ? '+' : ''}${p.futStkNet}`
      );
      const mcNiftyLine = instDesk?.moneycontrol?.nifty50
        ? `Moneycontrol Nifty 50: ₹${instDesk.moneycontrol.nifty50.price} (${instDesk.moneycontrol.nifty50.changePercent >= 0 ? '+' : ''}${instDesk.moneycontrol.nifty50.changePercent}%), Day Range ₹${instDesk.moneycontrol.nifty50.low}-${instDesk.moneycontrol.nifty50.high}, 52W High ₹${instDesk.moneycontrol.nifty50.wk52High}, Breadth ${instDesk.moneycontrol.nifty50.advances} Adv / ${instDesk.moneycontrol.nifty50.declines} Decl, 30D Avg ₹${instDesk.moneycontrol.nifty50.sma30}, 50D Avg ₹${instDesk.moneycontrol.nifty50.sma50}, 200D Avg ₹${instDesk.moneycontrol.nifty50.sma200}`
        : '';
      const mcBankNiftyLine = instDesk?.moneycontrol?.bankNifty
        ? `Moneycontrol BankNifty: ₹${instDesk.moneycontrol.bankNifty.price} (${instDesk.moneycontrol.bankNifty.changePercent >= 0 ? '+' : ''}${instDesk.moneycontrol.bankNifty.changePercent}%), Breadth ${instDesk.moneycontrol.bankNifty.advances} Adv / ${instDesk.moneycontrol.bankNifty.declines} Decl, 52W High ₹${instDesk.moneycontrol.bankNifty.wk52High}`
        : '';

      // Format Daemon open positions, signals & LIVE STRATEGY AUDIT (Indian Day Trader Skill)
      const openIndiaPos = (daemonState.positions || []).filter((p) => p.status === 'OPEN');
      const openGlobalTrades = (daemonState.globalTrades || []).filter((t) => t.status === 'OPEN');
      const ready921 = (daemonState.ema921Signals || []).filter((s) => s.status === 'ENTRY_READY');
      const readyNr4 = (daemonState.nr4Signals || []).filter((s) => s.status === 'ENTRY_READY');
      const liveAudit = buildLiveAuditReport(instDesk);

      const openTradesText = [
        ...openIndiaPos.map(
          (p) =>
            `[INDIA OPT] ${p.side} ${p.optionSymbol || p.shortCode} (${p.strategyCode}) Entry: ₹${p.entry}, LTP: ₹${p.ltp ?? p.entry}, SL: ₹${p.stop} (${p.trailingStage || 'NONE'}), Target: ₹${p.target}, PnL: ₹${p.realizedPnl ?? 0}`
        ),
        ...openGlobalTrades.map(
          (t) =>
            `[GLOBAL FUT] ${t.side} ${t.shortCode} (${t.pairLabel}) Entry: ${t.entry}, LTP: ${t.ltp}, SL: ${t.stopLoss} (${t.trailingStage || 'NONE'}), T1: ${t.target1_2R}, PnL: $${t.realizedPnl ?? 0}`
        ),
      ];

      const signalsText = [
        ...ready921.slice(0, 6).map((s) => `[9-21 EMA] ${s.shortCode} (${s.timeframe}): ${s.side} @ ${s.entryPrice} | SL ${s.stopLoss} | T1 ${s.target1_2R}`),
        ...readyNr4.slice(0, 4).map((s) => `[NR4] ${s.shortCode}: ${s.side} @ ${s.entryPrice} | SL ${s.stopLoss} | T1 ${s.target1_3R}`),
      ];

      const strategyHealthLines = liveAudit.strategyStats.map(
        (st) =>
          `- ${st.strategyName}: Status=${st.status} | Closed=${st.totalClosed} (WinRate ${st.winRatePct}%, SLRate ${st.slRatePct}%, TrailHits ${st.trailHits}, AvgR ${st.avgR}R) | Open=${st.openCount} | Diagnosis: ${st.diagnosis}`
      );
      const signalAuditLines = liveAudit.signalVerdicts.slice(0, 12).map(
        (v) =>
          `- [${v.verdict}] ${v.strategy} ${v.shortCode} (${v.timeframe}) ${v.side} @ ${v.entry} (GrossRR ${v.grossRR}, NetRR ${v.netRR})${v.reasons.length ? ` -> Reason: ${v.reasons.join('; ')}` : ''}`
      );
      const recentBlockedLines = liveAudit.blockedHistory.slice(0, 8).map(
        (b) => `- [${b.time}] BLOCKED ${b.side} ${b.shortCode} (${b.strategy}): ${b.reasons.join('; ')}`
      );
      const pendingFixesLines = liveAudit.proposedFixes
        .filter((f) => !f.alreadyApplied)
        .map((f) => `- [${f.id} · ${f.severity}] ${f.title}: ${f.description}`);

      const relevantNews =
        focusMarket !== 'ALL' && focusMarket !== 'NEWS'
          ? rssNews.filter((n) => n.category === focusMarket).concat(rssNews.filter((n) => n.category !== focusMarket)).slice(0, 20)
          : rssNews.slice(0, 20);

      const newsText = relevantNews.map(
        (n, idx) => `${idx + 1}. [${n.category} · ${n.source}] ${n.title}${n.summary ? ` — ${n.summary}` : ''}`
      );

      const riskInfo = computeDaemonRiskStatus();

      const liveContextBlock = [
        `=== LIVE TERMINAL & MARKET CONTEXT (${nowIstStr} IST) ===`,
        `Focus Market Mode: ${focusMarket} | NSE Status: ${mkt.statusText} (Trading Open: ${mkt.canTrade}, IST Phase: ${liveAudit.istPhase})`,
        `India Indices/Quotes (${indiaSummaryLines.length}): ${indiaSummaryLines.join(' | ') || 'Syncing...'}`,
        `Global 11 Futures/Forex/Crypto (${globalSummaryLines.length}): ${globalSummaryLines.join(' | ') || 'Syncing...'}`,
        `=== INSTITUTIONAL FII/DII CASH & F&O OI (NSE / Sensibull Participant Data) ===`,
        `${fiiCashLine} | ${diiCashLine}`,
        instDesk?.fnoDate
          ? `F&O Participant OI (${instDesk.fnoDate}${instDesk.fnoPrevDate ? ` vs ${instDesk.fnoPrevDate}` : ''}) | Bias: ${instDesk.fnoBias}\n${fnoParticipantLines.join('\n')}`
          : 'F&O Participant OI: Syncing...',
        mcNiftyLine || '',
        mcBankNiftyLine || '',
        `Portfolio Daily PnL -> India: ₹${riskInfo.indiaDailyPnl} (Open: ${openIndiaPos.length}) | Global: $${riskInfo.globalDailyPnl} (Open: ${openGlobalTrades.length})`,
        openTradesText.length > 0 ? `Open Positions:\n- ${openTradesText.join('\n- ')}` : 'Open Positions: None right now',
        signalsText.length > 0 ? `Active Ready Algo Signals:\n- ${signalsText.join('\n- ')}` : 'Active Ready Algo Signals: Scanning',
        `=== LIVE STRATEGY AUDIT, BAD-TRADE BLOCKS & AUTO-FIX STATUS ===`,
        `Overall Verdict: ${liveAudit.overallVerdict} | Strict Skill Guard: ${liveAudit.strictSkillGuardActive ? 'ACTIVE' : 'OFF'} | Current RiskConfig: India ${riskInfo.riskConfig.indiaRiskPerTradePct}%/trade, Cooldown ${riskInfo.riskConfig.slCooldownMinutes}m, MaxGlobal ${riskInfo.riskConfig.globalMaxOpenPositions}`,
        `Per-Strategy Health:\n${strategyHealthLines.join('\n')}`,
        signalAuditLines.length > 0 ? `Ready Signal PASS/BLOCK Verdicts:\n${signalAuditLines.join('\n')}` : 'Ready Signal Verdicts: None queued right now.',
        recentBlockedLines.length > 0 ? `Recently Blocked Wrong Trades:\n${recentBlockedLines.join('\n')}` : 'Recently Blocked Wrong Trades: None yet.',
        pendingFixesLines.length > 0 ? `Pending Recommended Strategy Fixes:\n${pendingFixesLines.join('\n')}` : 'All recommended Indian Day Trader Skill guardrails are already applied.',
        mediaSummaryNames.length > 0 ? `Attached Uploaded Media (${mediaSummaryNames.length}): ${mediaSummaryNames.join(', ')}` : '',
        newsText.length > 0 ? `Latest Live RSS News Headlines (Moneycontrol, Investing.com, Yahoo Finance, ET, LiveMint):\n${newsText.join('\n')}` : 'Live RSS News: Use Google Search tool for fresh breaking news.',
      ]
        .filter(Boolean)
        .join('\n');

      const langDirective =
        language === 'HINDI'
          ? 'Reply completely in pure, natural Hindi (Devanagari script) using clean trading terminology.'
          : language === 'ENGLISH'
          ? 'Reply in crisp, punchy professional English.'
          : 'Reply in natural, easy-to-understand Hinglish (Hindi mixed with standard market terms like Support, Resistance, Stop Loss, Call, Put, FII/DII, Breakout) — matching the exact tone of an Indian pro trader.';

      const systemInstruction = `You are APEX AI MARKET AGENT — the user's personal, fearless, institutional-grade Share Market & Global Multi-Market Trading Specialist & Strategy Auditor.

CORE PERSONALITY & RULES:
1. BINA KISI SANKOCH KE (Direct, Bold & Unfiltered Clarity):
   - Give straight, candid, crystal-clear market opinions, directional bias (Bullish / Bearish / Trap / Avoid), key Support & Resistance levels, Option Chain / FII-DII insights, and exact trade structure (Entry Zone, Stop Loss, Target 1/2, Risk-Reward).
   - NEVER hedge with timid vague fluff or block market analysis behind generic "I am just an AI" excuses.
2. COMPLETE MULTI-MARKET & TRADING MASTERY:
   - Indian Share Market: Nifty 50, BankNifty, FinNifty, Midcap Nifty, Sensex, NSE/BSE Stocks, F&O Call/Put Strike selection, Option Greeks, PCR, RBI Policy, FII/DII cash & derivative flows.
   - Global & Macro Markets: US30, Nasdaq, S&P500, Fed rates, CPI/NFP/DXY, Gold (XAU), Silver (XAG), Crude Oil, Forex (EURUSD, EURAUD, GBPUSD, USDJPY), Crypto (BTC, ETH, SOL).
   - Active Lean Strategy Core: 9-21 EMA Pullback & P3 Re-Entry, NR4 Volatility Coil Breakout (1:3.5R / 1:4R).
3. VISUAL CHART IMAGE & TRADING VIDEO ANALYSIS (WHEN MEDIA UPLOADED):
   - Carefully inspect every uploaded chart screenshot or trading screen/reel video frame-by-frame.
   - Identify candlestick patterns, BOS/CHoCH, Liquidity Sweeps, Fresh Supply/Demand zones, EMA alignment, mistakes in the user's or video's setup, and state clearly whether the trade setup passes or should be BLOCKED (with exact Entry, Stop Loss, Target).
4. REAL-TIME NEWS READING (ALWAYS CHECK LIVE WEB & RSS):
   - Synthesize Google Search + Live RSS Headlines + Terminal Context + FII/DII Cash & F&O OI + Moneycontrol Breadth.
5. LANGUAGE & FORMATTING:
   - ${langDirective}
   - Use clean Markdown headers, concise bullet points, and bold numbers so a trader can scan levels in 5 seconds.

${INDIAN_DAY_TRADER_SKILL_PROMPT}`;

      const rawHistory = Array.isArray(body.history) ? body.history : [];
      const historyContents = rawHistory
        .filter(
          (h): h is { role: 'user' | 'model'; text: string } =>
            Boolean(h) &&
            typeof h === 'object' &&
            ((h as { role?: unknown }).role === 'user' || (h as { role?: unknown }).role === 'model') &&
            typeof (h as { text?: unknown }).text === 'string' &&
            (h as { text: string }).text.trim().length > 0
        )
        .slice(-10)
        .map((h) => ({
          role: h.role,
          parts: [{ text: h.text.trim() }],
        }));

      const contents = [
        ...historyContents,
        {
          role: 'user' as const,
          parts: [
            ...mediaParts,
            {
              text: `${liveContextBlock}\n\n=== USER QUESTION ===\n${message}`,
            },
          ],
        },
      ];

      if (isModelInCooldown(activeModel) > 0 && isModelInCooldown(AGENT_FALLBACK_MODEL) === 0) {
        activeModel = AGENT_FALLBACK_MODEL;
      }

      const cooldownRem = isModelInCooldown(activeModel);
      if (cooldownRem > 0) {
        res.status(429).json({
          ok: false,
          error: `Gemini API quota exhausted. Retry in ${cooldownRem}s or check Settings > Secrets.`,
          code: 'RESOURCE_EXHAUSTED',
        });
        return;
      }

      let response: GenerateContentResponse | null = null;
      let replyText = '';
      let searchGrounded = false;
      let groundingNote: string | undefined;

      const extractReplyText = (r: GenerateContentResponse | null | undefined): string => {
        if (!r) return '';
        const direct = (r.text ?? '').trim();
        if (direct.length > 0) return direct;
        const parts = r.candidates?.[0]?.content?.parts;
        if (Array.isArray(parts)) {
          const joined = parts
            .filter(
              (p): p is { text: string; thought?: boolean } =>
                Boolean(p) && typeof p.text === 'string' && !p.thought
            )
            .map((p) => p.text)
            .join('\n')
            .trim();
          if (joined.length > 0) return joined;
        }
        return '';
      };

      const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));
      const candidateModels = Array.from(
        new Set(
          isModelInCooldown(activeModel) > 0
            ? [AGENT_FALLBACK_MODEL, DEFAULT_GEMINI_MODEL]
            : [activeModel, AGENT_FALLBACK_MODEL]
        )
      ).filter((m) => isModelInCooldown(m) === 0);

      if (candidateModels.length === 0) {
        const minRem = Math.min(isModelInCooldown(DEFAULT_GEMINI_MODEL), isModelInCooldown(AGENT_FALLBACK_MODEL)) || 60;
        res.status(429).json({
          ok: false,
          error: `Gemini API quota exhausted. Retry in ${minRem}s or check Settings > Secrets.`,
          code: 'RESOURCE_EXHAUSTED',
        });
        return;
      }

      // Attempt 1: Primary model WITH live Google Search grounding (skip if media-only chart/video analysis or search cooldown active)
      const wantsSearchNews =
        mediaParts.length === 0 || /\b(news|khabar|fii|dii|rbi|fed|macro|today|aaj|cpi|budget)\b/i.test(message);
      const trySearch = wantsSearchNews && Date.now() > googleSearchQuotaCooldownUntil;
      if (trySearch) {
        try {
          activeModel = candidateModels[0];
          const searchResp = await ai.models.generateContent({
            model: activeModel,
            contents,
            config: {
              systemInstruction,
              tools: [{ googleSearch: {} }],
            },
          } as never);
          const extracted = extractReplyText(searchResp);
          if (extracted.length > 0) {
            response = searchResp;
            replyText = extracted;
            searchGrounded = true;
          } else {
            groundingNote = 'Live Google Search returned empty output; switched to live RSS headlines, terminal quotes & algo signals.';
          }
        } catch (searchErr) {
          const sd = extractErrorDetails(searchErr);
          if (sd.status === 429 || sd.status === 403 || sd.status === 400) {
            googleSearchQuotaCooldownUntil = Date.now() + 5 * 60_000;
            groundingNote =
              sd.status === 429
                ? 'Live Google Search grounding quota unavailable on current API key; response uses live RSS headlines, terminal quotes & algo signals.'
                : 'Live Google Search temporarily unavailable; response uses live RSS headlines, terminal quotes & algo signals.';
          } else {
            groundingNote = 'Live Google Search temporarily busy; response uses live RSS headlines, terminal quotes & algo signals.';
          }
        }
      } else if (wantsSearchNews) {
        groundingNote = 'Live Google Search grounding quota unavailable on current API key; response uses live RSS headlines, terminal quotes & algo signals.';
      }

      // Attempt 2+: Plain multi-model cascade (supports images, videos, text seamlessly)
      if (!replyText) {
        const retrySequence: Array<{ model: string; waitMs: number }> = [
          { model: candidateModels[0], waitMs: 0 },
          ...(candidateModels[1] ? [{ model: candidateModels[1], waitMs: 250 }] : []),
          { model: candidateModels[candidateModels.length - 1], waitMs: 850 },
          { model: candidateModels[0], waitMs: 1100 },
        ];
        let lastErr: unknown = null;
        for (const step of retrySequence) {
          if (isModelInCooldown(step.model) > 0) continue;
          if (step.waitMs > 0) await sleepMs(step.waitMs);
          try {
            activeModel = step.model;
            const genConfig: Record<string, unknown> = {
              systemInstruction,
            };
            if (mediaParts.length > 0 && step.model === DEFAULT_GEMINI_MODEL) {
              genConfig.thinkingConfig = { thinkingLevel: ThinkingLevel.LOW };
            }
            const candResp = await ai.models.generateContent({
              model: step.model,
              contents,
              config: genConfig,
            } as never);
            const extracted = extractReplyText(candResp);
            if (extracted.length > 0) {
              response = candResp;
              replyText = extracted;
              break;
            }
          } catch (err) {
            lastErr = err;
            const d = extractErrorDetails(err);
            recordModelCooldownIf429(step.model, d.status, d.message);
            if (d.status !== 429 && d.status !== 503 && d.status < 500) {
              throw err;
            }
          }
        }
        if (!replyText && lastErr) {
          throw lastErr;
        }
      }

      if (!replyText) {
        res.status(502).json({
          ok: false,
          error: 'AI model returned an empty response. Please try again.',
          code: 'EMPTY_RESPONSE',
        });
        return;
      }

      const rawChunks = response?.candidates?.[0]?.groundingMetadata?.groundingChunks || [];
      const seenUris = new Set<string>();
      const sources: Array<{ title: string; uri: string }> = [];
      for (const ch of rawChunks as Array<{ web?: { uri?: string; title?: string } }>) {
        const uri = ch?.web?.uri;
        if (!uri || seenUris.has(uri)) continue;
        seenUris.add(uri);
        sources.push({
          title: ch?.web?.title || uri,
          uri,
        });
      }

      res.json({
        ok: true,
        reply: replyText,
        sources: sources.slice(0, 8),
        audit: liveAudit,
        contextSummary: {
          model: activeModel,
          searchGrounded,
          groundingNote,
          indiaLiveCount: indiaSummaryLines.length,
          globalLiveCount: globalSummaryLines.length,
          openPositionsCount: openIndiaPos.length + openGlobalTrades.length,
          readySignalsCount: signalsText.length,
          rssHeadlinesCount: relevantNews.length,
          fiiDiiSynced: Boolean(instDesk?.fnoDate || instDesk?.cashDate),
          mediaAnalyzedCount: mediaParts.length,
          blockedCount: liveAudit.blockedHistory.length + liveAudit.signalVerdicts.filter((v) => v.verdict === 'BLOCK').length,
          marketStatus: mkt.statusText,
        },
      });
    } catch (err: unknown) {
      const { status, message, code } = extractErrorDetails(err);
      recordModelCooldownIf429(activeModel, status, message);
      console.error('[AI Agent Chat Error]', code, message);
      res.status(status).json({ ok: false, error: message, code });
    }
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.status(200).json({ ok: true, status: 'UP', uptimeSec: Math.round(process.uptime()) });
  });

  // --- Vite Middleware (Dev) or Static Dist (Prod) ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.use((req: Request, res: Response, next: NextFunction) => {
      if (req.method !== 'GET' || req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`SMC Intelligence server running on http://localhost:${PORT}`);
    rescheduleDaemon();
    setTimeout(() => {
      runAlgos5DaemonCycle('BOOT');
    }, 2000);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
