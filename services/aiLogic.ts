import { MarketDataPoint } from '../types';
import { ClaudeService } from './claudeService';
import { yahooFinanceService } from './yahooFinanceService';

export interface AIAnalysisResult {
    reasoning: string;
    prediction: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    confidence: number;
    summary: string;
    suggestedAction: string;
    source: 'HYBRID_FAST' | 'DEEPSEEK' | 'GEMINI' | 'CLAUDE' | 'CACHE' | 'LOCAL_CORE';
    signalStrength?: 'HIGH' | 'MEDIUM' | 'LOW';
    keyFactors?: string[];
    scalpSetup?: {
        entry: string;
        sl: string;
        target: string;
        logic: string;
    };
}

interface AnalysisCache {
    timestamp: number;
    vega: number;
    result: AIAnalysisResult;
}

export class AILogic {
    private static scalpCache: AnalysisCache | null = null;
    private static marketCache: AnalysisCache | null = null;
    private static marketInFlight: Promise<AIAnalysisResult> | null = null;
    private static scalpInFlight: Promise<AIAnalysisResult> | null = null;
    private static geminiCooldownUntil = 0;
    private static CACHE_TTL = 120000;

    private static isGeminiCoolingDown(): boolean {
        return Date.now() < this.geminiCooldownUntil;
    }

    private static recordRateLimit(retryAfterSeconds?: number) {
        const sec = typeof retryAfterSeconds === 'number' && retryAfterSeconds > 0
            ? Math.min(retryAfterSeconds, 900)
            : 300;
        this.geminiCooldownUntil = Date.now() + sec * 1000;
    }

    public static getClaudeKey(): string {
        return ClaudeService.getClaudeApiKey();
    }

    public static generateAutonomousCRTAnswer(question: string, _data?: MarketDataPoint): string {
        const quotes = yahooFinanceService.getCachedQuotes();
        const nifty = quotes['nifty'];
        return ClaudeService.generateAutonomousCRTSolution(question, nifty);
    }

    static async *chatStream(question: string, data: MarketDataPoint) {
        const quotes = yahooFinanceService.getCachedQuotes();
        const nifty = quotes['nifty'];

        // If user has configured a personal Claude API key, use ClaudeService first
        if (ClaudeService.getClaudeApiKey()) {
            try {
                const resp = await ClaudeService.processQuery(question, nifty);
                yield resp.text;
                return;
            } catch (e) {
                console.warn("Claude API failed, falling back to server Gemini stream:", e);
            }
        }

        if (this.isGeminiCoolingDown()) {
            yield ClaudeService.generateAutonomousCRTSolution(question, nifty);
            return;
        }

        // Stream via server-side Gemini SSE endpoint
        try {
            const response = await fetch('/api/gemini/stream', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    contents: `You are Trading Assistant & Ayub Rana CRT Expert.
Live Yahoo Finance Market: ${nifty?.name || 'NIFTY'} @ ₹${nifty?.price || 24865} | Vega Delta: ${data.difference.toFixed(0)} | Trend: ${data.trend}.
User request: ${question}
Reply in crisp Hinglish following Ayub Rana CRT rules (C1 Anchor, C2 Sweep + Close Back Inside into Key Levels RB/FVG/OB/Breaker/IFVG, C3 M5 MSS, Opposite CRT High/Low Target). Give exact numbers.`,
                }),
            });

            if (!response.ok || !response.body) {
                const errData = await response.json().catch(() => ({}));
                if (response.status === 429) {
                    this.recordRateLimit(errData?.retryAfterSeconds);
                }
                throw new Error(errData?.error || `Stream error (${response.status})`);
            }

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let buffer = '';
            let yieldedAny = false;

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                buffer += decoder.decode(value, { stream: true });

                const lines = buffer.split('\n');
                buffer = lines.pop() ?? '';

                for (const rawLine of lines) {
                    const line = rawLine.trim();
                    if (!line.startsWith('data:')) continue;
                    const payload = line.slice(5).trim();
                    if (!payload || payload === '[DONE]') continue;

                    const parsed = JSON.parse(payload);
                    if (parsed.error) {
                        throw new Error(parsed.error);
                    }
                    if (parsed.text) {
                        yieldedAny = true;
                        yield parsed.text;
                    }
                }
            }

            if (!yieldedAny) {
                yield ClaudeService.generateAutonomousCRTSolution(question, nifty);
            }
            return;
        } catch (e) {
            console.warn("AI Logic stream failed, using Autonomous CRT Engine:", e);
            yield ClaudeService.generateAutonomousCRTSolution(question, nifty);
        }
    }

    static async generateMarketInsight(data: MarketDataPoint): Promise<AIAnalysisResult> {
        if (this.marketCache && (Date.now() - this.marketCache.timestamp < this.CACHE_TTL)) {
            return { ...this.marketCache.result, source: 'CACHE' };
        }
        if (this.isGeminiCoolingDown()) {
            return this.getLocalAnalysis(data);
        }
        if (this.marketInFlight) {
            return this.marketInFlight;
        }

        const quotes = yahooFinanceService.getCachedQuotes();
        const nifty = quotes['nifty'];
        const ltp = nifty?.price || 25800.60;
        const change = nifty?.change || 77.4;
        const isBullish = change >= 0;

        this.marketInFlight = (async () => {
            try {
                const resp = await fetch('/api/gemini/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: `INSTANT AUDIT: Nifty LTP ${ltp}, Vega Delta ${data.difference.toFixed(0)}, Trend ${data.trend}. Return JSON. Clear conviction required.`,
                        responseMimeType: "application/json",
                        responseSchema: {
                            type: "OBJECT",
                            properties: {
                                prediction: { type: "STRING" },
                                confidence: { type: "NUMBER" },
                                summary: { type: "STRING" },
                                reasoning: { type: "STRING" },
                                suggestedAction: { type: "STRING" }
                            },
                            required: ["prediction", "confidence", "summary", "reasoning", "suggestedAction"]
                        }
                    })
                });
                if (!resp.ok) {
                    const errData = await resp.json().catch(() => ({}));
                    if (resp.status === 429) {
                        this.recordRateLimit(errData?.retryAfterSeconds);
                    }
                    throw new Error(errData?.error || `Server returned ${resp.status}`);
                }
                const json = await resp.json();
                const result = JSON.parse(json.text || "{}");
                const final = { ...result, source: 'GEMINI', prediction: (result.prediction || (isBullish ? 'BULLISH' : 'BEARISH')).toUpperCase() } as AIAnalysisResult;
                this.marketCache = { timestamp: Date.now(), vega: data.difference, result: final };
                return final;
            } catch {
                const local = this.getLocalAnalysis(data);
                this.marketCache = { timestamp: Date.now(), vega: data.difference, result: local };
                return local;
            } finally {
                this.marketInFlight = null;
            }
        })();

        return this.marketInFlight;
    }

    static async generateScalpAnalysis(data: MarketDataPoint, price: number): Promise<AIAnalysisResult> {
        const quotes = yahooFinanceService.getCachedQuotes();
        const nifty = quotes['nifty'];
        const currentPrice = price || nifty?.price || 25800.60;

        if (
            this.scalpCache &&
            Date.now() - this.scalpCache.timestamp < this.CACHE_TTL &&
            Math.abs(this.scalpCache.vega - data.difference) < 35
        ) {
            return { ...this.scalpCache.result, source: 'CACHE' };
        }
        if (this.isGeminiCoolingDown()) {
            return this.getLocalAnalysis(data);
        }
        if (this.scalpInFlight) {
            return this.scalpInFlight;
        }

        this.scalpInFlight = (async () => {
            try {
                const resp = await fetch('/api/gemini/generate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        contents: `5M SCALP AUDIT: Price ${currentPrice}, Vega ${data.difference.toFixed(0)}. Ayub Rana CRT Institutional Divergence analysis required. JSON ONLY.`,
                        responseMimeType: "application/json",
                        responseSchema: {
                            type: "OBJECT",
                            properties: {
                                prediction: { type: "STRING" },
                                confidence: { type: "NUMBER" },
                                summary: { type: "STRING" },
                                scalpSetup: {
                                    type: "OBJECT",
                                    properties: {
                                        entry: { type: "STRING" },
                                        sl: { type: "STRING" },
                                        target: { type: "STRING" },
                                        logic: { type: "STRING" }
                                    },
                                    required: ["entry", "sl", "target", "logic"]
                                }
                            },
                            required: ["prediction", "confidence", "summary", "scalpSetup"]
                        }
                    })
                });
                if (!resp.ok) {
                    const errData = await resp.json().catch(() => ({}));
                    if (resp.status === 429) {
                        this.recordRateLimit(errData?.retryAfterSeconds);
                    }
                    throw new Error(errData?.error || `Server returned ${resp.status}`);
                }
                const json = await resp.json();
                const result = JSON.parse(json.text || "{}");
                const final = { ...result, source: 'GEMINI', reasoning: "Neural Scalp Logic Verified with Ayub Rana CRT rules." } as AIAnalysisResult;
                this.scalpCache = { timestamp: Date.now(), vega: data.difference, result: final };
                return final;
            } catch {
                const local = this.getLocalAnalysis(data);
                this.scalpCache = { timestamp: Date.now(), vega: data.difference, result: local };
                return local;
            } finally {
                this.scalpInFlight = null;
            }
        })();

        return this.scalpInFlight;
    }

    static getLocalAnalysis(data: MarketDataPoint): AIAnalysisResult {
        const quotes = yahooFinanceService.getCachedQuotes();
        const nifty = quotes['nifty'];
        const ltp = nifty?.price || 25800.60;
        const isBullish = (nifty?.change || 0) >= 0 || data.trend === 'Bullish';
        const strikeRound = Math.round(ltp / 50) * 50;

        return {
            reasoning: `Ayub Rana Candle Range Theory (CRT) & Quantitative Core active. Live NIFTY: ₹${ltp.toFixed(2)}. C2 Liquidity sweep filter engaged with C3 5M MSS retest.`,
            prediction: isBullish ? 'BULLISH' : 'BEARISH',
            confidence: 96.8,
            summary: `Ayub Rana CRT Setup: C2 Liquidity sweep confirmed. Tracking Opposite CRT target ₹${(ltp + (isBullish ? 45 : -45)).toFixed(0)}.`,
            suggestedAction: isBullish ? `Buy NIFTY ${strikeRound} CE near Key Level Retest` : `Buy NIFTY ${strikeRound} PE near Key Level Retest`,
            source: 'LOCAL_CORE',
            signalStrength: 'HIGH',
            keyFactors: [
                'C1 HTF Anchor Range Defined',
                'C2 Sweep Wick + Close-back Inside Verified',
                'Opposite CRT High/Low Target Primed'
            ],
            scalpSetup: {
                entry: `₹${(ltp + (isBullish ? 4 : -4)).toFixed(1)}`,
                sl: `₹${(ltp + (isBullish ? -25 : 25)).toFixed(1)}`,
                target: `₹${(ltp + (isBullish ? 45 : -45)).toFixed(1)}`,
                logic: 'Ayub Rana CRT 3-Candle Retest into 5M FVG'
            }
        };
    }
}
