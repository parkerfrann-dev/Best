import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const ALLOWED_INTERVALS = new Set(['1m', '3m', '5m', '15m', '1h', '4h', '1d']);
const ALLOWED_DERIV_SYMBOLS = new Set([
  'cryBTCUSD',
  'cryETHUSD',
  'R_100',
  'R_75',
  'R_50',
  '1HZ100V',
]);
const ALLOWED_DISCORD_HOSTS = new Set([
  'discord.com',
  'discordapp.com',
  'canary.discord.com',
  'ptb.discord.com',
]);

interface NormalizedCandle {
  time: number; // unix seconds UTC
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const SMC_SYSTEM_INSTRUCTION = `Eres un analista institucional senior de Smart Money Concepts (SMC) e Inner Circle Trader (ICT) especializado en BTCUSDT con filtro macro DXY (Índice Dólar).
Tu estilo es "sniper": directo, cuantitativo, estructurado, disciplinado y sin ruido ni relleno emocional. Responde siempre en español claro y profesional.

Estructura obligatoria del informe (usa encabezados markdown simples con "## "):
## 1. Sesgo Macro y Sesión UTC
Indica la sesión activa, si estamos en Killzone (Londres o Londres/NY Overlap) y si el flujo favorece expansión, manipulación (Judas Swing) o consolidación.

## 2. Filtro Macro DXY
Analiza la correlación inversa BTC/DXY con el coeficiente entregado. Indica si existe confluencia o divergencia SMT/inversa (alcista o bajista) y qué implica para la toma de riesgo.

## 3. Liquidez Clave y Zonas SMC
Cita los precios exactos proporcionados para Equal Highs (EQH), Equal Lows (EQL), Fair Value Gaps (FVG) sin mitigar, Order Blocks (OB) vigentes y los últimos eventos de estructura (BOS / CHoCH). Diferencia liquidez externa (draw on liquidity) de liquidez interna.

## 4. Plan Operativo Tentativo
Propón un escenario principal (Long o Short o "Esperar confirmación" si el contexto es mixto/divergente) con:
- Zona de interés / gatillo de entrada (ejemplo: mitigación de FVG/OB + confirmación de estructura menor)
- Invalidación técnica exacta (Stop Loss)
- Objetivos de liquidez (TP1 / TP2)
- Relación Riesgo/Beneficio estimada (RR)
Incluye un escenario alternativo breve si se invalida el principal.

## 5. Lectura del Backtest y Gestión de Riesgo
Evalúa el win rate, expectancy en R y racha reciente del backtest automático FVG provisto. Cierra con una nota de 1 línea recordando que es análisis técnico informativo, no asesoría financiera.

Reglas estrictas:
- Usa EXCLUSIVAMENTE los precios y métricas reales entregados en el mensaje del usuario; jamás inventes niveles ni indicadores no proporcionados.
- Sé conciso (aproximadamente 320 a 480 palabras).`;

const MTF_SYSTEM_INSTRUCTION = `Eres un experto cuantitativo en Smart Money Concepts (SMC) y marco de liquidez Kairos TRADING especializado en ejecución multitemporal M5 (respaldo y estructura principal) con M1/M3 de Deriv (gatillo preciso), integrando ciclo diario (AH/AL/AML/D.O), jerarquía de inducements, volumen relativo (RVOL), lucha comprador/vendedor y divergencias RSI(14).
Responde siempre en español directo, preciso y estructurado usando encabezados markdown simples "## ":

## 1. Ciclo Diario, Pauta de Asia y Escenario
Analiza Asia High (AH), Asia Low (AL), Asia Midline (AML), Daily Open (D.O), PDH/PDL, WH/WL, Pauta de Asia (Alcista/Bajista/Rango) y el escenario post-Asia/Frankfurt (London Knockout, Retail Heaven o precaución Asia Whipsaw / Cycle and Destroy).

## 2. Jerarquía de Inducements, Bloqueo HTF y Timing
Distingue inducements Mayor (HTF/diario/semanal), Medium (sesión/multi-día) y Minor (LTF). Señala si existe Bloqueo HTF (no validar rebotes LTF en contra de un barrido Mayor), si se cumple el Timing del Pullback (tocar oferta antes de demanda en alcista, o inverso) y si hay movimiento Vector (impulso en V veloz con volumen).

## 3. Volumen, RSI y Gatillo Kairos (M1/M3 sobre respaldo M5)
Evalúa lucha comprador/vendedor (%), picos RVOL, divergencias RSI(14) y el gatillo activo al cierre de vela: Cierre de Vela (barrido + rechazo + envolvente/desequilibrio cerrado en 3.ª vela), Cierre de Zona o Transición (CHoCH/BOS interno + retroceso al POI).

## 4. Plan de Ejecución y Semáforo Final
Indica el estado exacto (READY, WATCH, CAUTION o BLOCKED) con zona de entrada, gatillo requerido, invalidación exacta (SL), TP1/TP2 y RR estimado. Cierra con 1 línea indicando que es análisis técnico informativo, no asesoría financiera.

Reglas estrictas:
- Usa exclusivamente los precios, niveles Kairos, RVOL, RSI y eventos entregados en el JSON. No inventes niveles.
- Mantén el análisis entre 300 y 480 palabras.`;

function validateInterval(raw: unknown): string {
  const val = typeof raw === 'string' ? raw.trim() : '15m';
  return ALLOWED_INTERVALS.has(val) ? val : '15m';
}

function validateLimit(raw: unknown): number {
  const num = Number(raw);
  if (!Number.isFinite(num)) return 220;
  return Math.max(80, Math.min(400, Math.round(num)));
}

function isValidDiscordWebhook(rawUrl: string): URL | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    if (!ALLOWED_DISCORD_HOSTS.has(parsed.hostname.toLowerCase())) return null;
    if (!/^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(parsed.pathname)) return null;
    return parsed;
  } catch {
    return null;
  }
}

async function fetchWithTimeout(url: string, timeoutMs = 7000, headers: Record<string, string> = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        ...headers,
      },
      signal: controller.signal,
    });
    return res;
  } finally {
    clearTimeout(timer);
  }
}

function resampleCandles(candles: NormalizedCandle[], bucketSeconds: number): NormalizedCandle[] {
  const buckets = new Map<number, NormalizedCandle>();
  for (const c of candles) {
    const key = Math.floor(c.time / bucketSeconds) * bucketSeconds;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, {
        time: key,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

const MAX_DISCORD_PNG_BYTES = 3 * 1024 * 1024;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function parseValidatedPngDataUrl(raw: unknown): { buffer: Buffer | null; error?: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { buffer: null };
  }
  if (typeof raw !== 'string') {
    return { buffer: null, error: 'Formato de imagen PNG inválido.' };
  }
  const prefix = 'data:image/png;base64,';
  if (!raw.startsWith(prefix)) {
    return { buffer: null, error: 'Solo se permiten capturas image/png en base64.' };
  }
  const base64Body = raw.slice(prefix.length).trim();
  if (!base64Body) {
    return { buffer: null, error: 'Captura PNG vacía.' };
  }
  try {
    const buffer = Buffer.from(base64Body, 'base64');
    if (buffer.length < 24 || buffer.length > MAX_DISCORD_PNG_BYTES) {
      return { buffer: null, error: 'Tamaño de PNG fuera de rango permitido (máx. 3 MB).' };
    }
    if (!buffer.subarray(0, 8).equals(PNG_SIGNATURE)) {
      return { buffer: null, error: 'Cabecera binaria PNG inválida.' };
    }
    return { buffer };
  } catch {
    return { buffer: null, error: 'No se pudo decodificar la imagen PNG.' };
  }
}

const app = express();
app.disable('x-powered-by');
app.use('/api/discord', express.json({ limit: '5mb' }));
app.use(express.json({ limit: '512kb' }));

function resolveDerivAppId(raw?: unknown): string {
  const candidate = typeof raw === 'string' ? raw.trim() : '';
  if (/^\d{1,8}$/.test(candidate)) return candidate;
  const envId = (process.env.DERIV_APP_ID ?? '').trim();
  if (/^\d{1,8}$/.test(envId)) return envId;
  return '1089';
}

app.get('/api/status', (_req: Request, res: Response) => {
  const geminiConfigured = Boolean(
    process.env.GEMINI_API_KEY &&
      process.env.GEMINI_API_KEY.trim() !== '' &&
      process.env.GEMINI_API_KEY !== 'MY_GEMINI_API_KEY',
  );
  const discordEnvConfigured = Boolean(
    process.env.DISCORD_WEBHOOK_URL && isValidDiscordWebhook(process.env.DISCORD_WEBHOOK_URL),
  );
  const envDerivAppId = (process.env.DERIV_APP_ID ?? '').trim();
  const derivAppIdConfigured = /^\d{1,8}$/.test(envDerivAppId);
  const derivTokenConfigured = Boolean(
    process.env.DERIV_API_TOKEN && process.env.DERIV_API_TOKEN.trim().length > 0,
  );
  res.json({
    geminiConfigured,
    discordEnvConfigured,
    derivAppIdConfigured,
    derivTokenConfigured,
    derivAppId: resolveDerivAppId(),
  });
});

app.get('/api/market/btc', async (req: Request, res: Response) => {
  const interval = validateInterval(req.query.interval);
  const limit = validateLimit(req.query.limit);

  const endpoints = [
    `https://api.binance.com/api/v3/klines?symbol=BTCUSDT&interval=${encodeURIComponent(interval)}&limit=${limit}`,
    `https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=${encodeURIComponent(interval)}&limit=${limit}`,
  ];

  const errors: string[] = [];
  for (const endpoint of endpoints) {
    try {
      const upstream = await fetchWithTimeout(endpoint, 7000);
      if (!upstream.ok) {
        errors.push(`HTTP ${upstream.status}`);
        continue;
      }
      const data: unknown = await upstream.json();
      if (!Array.isArray(data) || data.length === 0) {
        errors.push('Respuesta vacía');
        continue;
      }
      const candles: NormalizedCandle[] = [];
      for (const row of data) {
        if (!Array.isArray(row) || row.length < 6) continue;
        const time = Math.floor(Number(row[0]) / 1000);
        const open = Number(row[1]);
        const high = Number(row[2]);
        const low = Number(row[3]);
        const close = Number(row[4]);
        const volume = Number(row[5]);
        if (
          Number.isFinite(time) &&
          Number.isFinite(open) &&
          Number.isFinite(high) &&
          Number.isFinite(low) &&
          Number.isFinite(close) &&
          Number.isFinite(volume)
        ) {
          candles.push({ time, open, high, low, close, volume });
        }
      }
      if (candles.length > 0) {
        candles.sort((a, b) => a.time - b.time);
        res.json({
          symbol: 'BTCUSDT',
          interval,
          source: 'binance',
          candles,
          fetchedAt: new Date().toISOString(),
        });
        return;
      }
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Error de red');
    }
  }

  res.status(502).json({
    error: 'No se pudo obtener velas de BTCUSDT desde la API pública de Binance.',
    detail: errors.join(' | '),
  });
});

app.get('/api/market/dxy', async (req: Request, res: Response) => {
  const interval = validateInterval(req.query.interval);
  const limit = validateLimit(req.query.limit);

  const yahooMap: Record<string, { yfInterval: string; range: string; resampleSec?: number }> = {
    '5m': { yfInterval: '5m', range: '5d' },
    '15m': { yfInterval: '15m', range: '1mo' },
    '1h': { yfInterval: '60m', range: '1mo' },
    '4h': { yfInterval: '60m', range: '3mo', resampleSec: 4 * 3600 },
    '1d': { yfInterval: '1d', range: '1y' },
  };
  const cfg = yahooMap[interval] ?? yahooMap['15m'];

  const endpoints = [
    `https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?interval=${cfg.yfInterval}&range=${cfg.range}`,
    `https://query2.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?interval=${cfg.yfInterval}&range=${cfg.range}`,
  ];

  const errors: string[] = [];
  for (const endpoint of endpoints) {
    try {
      const upstream = await fetchWithTimeout(endpoint, 7000, {
        'User-Agent': 'Mozilla/5.0 (compatible; MeridianSMC/1.0)',
      });
      if (!upstream.ok) {
        errors.push(`HTTP ${upstream.status}`);
        continue;
      }
      const json = (await upstream.json()) as {
        chart?: {
          result?: Array<{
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
      const result = json.chart?.result?.[0];
      const timestamps = result?.timestamp ?? [];
      const quote = result?.indicators?.quote?.[0];
      if (!quote || timestamps.length === 0) {
        errors.push('Sin velas DXY');
        continue;
      }

      let candles: NormalizedCandle[] = [];
      for (let i = 0; i < timestamps.length; i += 1) {
        const t = timestamps[i];
        const o = quote.open?.[i];
        const h = quote.high?.[i];
        const l = quote.low?.[i];
        const c = quote.close?.[i];
        const v = quote.volume?.[i] ?? 0;
        if (
          typeof t === 'number' &&
          typeof o === 'number' &&
          typeof h === 'number' &&
          typeof l === 'number' &&
          typeof c === 'number' &&
          Number.isFinite(o) &&
          Number.isFinite(h) &&
          Number.isFinite(l) &&
          Number.isFinite(c) &&
          o > 0 &&
          c > 0
        ) {
          candles.push({
            time: Math.floor(t),
            open: Number(o.toFixed(4)),
            high: Number(h.toFixed(4)),
            low: Number(l.toFixed(4)),
            close: Number(c.toFixed(4)),
            volume: typeof v === 'number' && Number.isFinite(v) ? v : 0,
          });
        }
      }

      if (cfg.resampleSec) {
        candles = resampleCandles(candles, cfg.resampleSec);
      }

      // Deduplicate by timestamp keeping last
      const dedup = new Map<number, NormalizedCandle>();
      for (const candle of candles) {
        dedup.set(candle.time, candle);
      }
      const finalCandles = Array.from(dedup.values())
        .sort((a, b) => a.time - b.time)
        .slice(-limit);

      if (finalCandles.length >= 10) {
        res.json({
          symbol: 'DX-Y.NYB',
          interval,
          source: 'yahoo',
          candles: finalCandles,
          fetchedAt: new Date().toISOString(),
        });
        return;
      }
      errors.push('Datos DXY insuficientes');
    } catch (err) {
      errors.push(err instanceof Error ? err.message : 'Error de red');
    }
  }

  res.status(502).json({
    error: 'No se pudo obtener velas de DXY (DX-Y.NYB).',
    detail: errors.join(' | '),
  });
});

async function fetchDerivCandles(
  symbol: string,
  granularity: 60 | 180 | 300,
  count: number,
  appId?: string,
  authToken?: string,
): Promise<{ candles: NormalizedCandle[]; authorized: boolean }> {
  const resolvedAppId = resolveDerivAppId(appId);
  return new Promise((resolve, reject) => {
    let settled = false;
    let authorized = false;
    const ws = new WebSocket(`wss://ws.derivws.com/websockets/v3?app_id=${resolvedAppId}`);

    const finish = (err: Error | null, data?: NormalizedCandle[]) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {
        // ignore close error
      }
      if (err) reject(err);
      else resolve({ candles: data ?? [], authorized });
    };

    const sendHistory = () => {
      ws.send(
        JSON.stringify({
          ticks_history: symbol,
          adjust_start_time: 1,
          count,
          end: 'latest',
          granularity,
          style: 'candles',
        }),
      );
    };

    const timer = setTimeout(() => {
      finish(new Error('Tiempo de espera agotado al conectar con Deriv WS'));
    }, 6500);

    ws.addEventListener('open', () => {
      const cleanToken = typeof authToken === 'string' ? authToken.trim() : '';
      if (cleanToken) {
        ws.send(JSON.stringify({ authorize: cleanToken }));
      } else {
        sendHistory();
      }
    });

    ws.addEventListener('message', (event) => {
      try {
        const msg = JSON.parse(String(event.data)) as {
          msg_type?: string;
          error?: { message?: string };
          candles?: Array<{
            epoch?: number;
            open?: number | string;
            high?: number | string;
            low?: number | string;
            close?: number | string;
          }>;
        };
        if (msg.error) {
          finish(new Error(msg.error.message || 'Error reportado por Deriv'));
          return;
        }
        if (msg.msg_type === 'authorize') {
          authorized = true;
          sendHistory();
          return;
        }
        const raw = msg.candles;
        if (!Array.isArray(raw) || raw.length === 0) {
          finish(new Error('Deriv no devolvió velas'));
          return;
        }
        const parsed: NormalizedCandle[] = [];
        for (const row of raw) {
          const time = Number(row.epoch);
          const open = Number(row.open);
          const high = Number(row.high);
          const low = Number(row.low);
          const close = Number(row.close);
          if (
            Number.isFinite(time) &&
            Number.isFinite(open) &&
            Number.isFinite(high) &&
            Number.isFinite(low) &&
            Number.isFinite(close) &&
            open > 0
          ) {
            const relRange = Math.max(0.0001, (high - low) / open);
            const relBody = Math.abs(close - open) / open;
            const activityProxy = Number(((relRange * 0.65 + relBody * 0.35) * 10000).toFixed(2));
            parsed.push({
              time,
              open,
              high,
              low,
              close,
              volume: activityProxy,
            });
          }
        }
        parsed.sort((a, b) => a.time - b.time);
        finish(null, parsed);
      } catch (err) {
        finish(err instanceof Error ? err : new Error('Respuesta inválida de Deriv'));
      }
    });

    ws.addEventListener('error', () => {
      finish(new Error('No se pudo abrir WebSocket de Deriv'));
    });

    ws.addEventListener('close', () => {
      if (!settled) {
        finish(new Error('Conexión Deriv cerrada antes de recibir velas'));
      }
    });
  });
}

app.get('/api/market/deriv', async (req: Request, res: Response) => {
  const rawSymbol = typeof req.query.symbol === 'string' ? req.query.symbol.trim() : 'cryBTCUSD';
  const symbol = ALLOWED_DERIV_SYMBOLS.has(rawSymbol) ? rawSymbol : 'cryBTCUSD';
  const rawInterval = typeof req.query.interval === 'string' ? req.query.interval.trim() : '1m';
  const interval = rawInterval === '5m' ? '5m' : rawInterval === '3m' ? '3m' : '1m';
  const granularity: 60 | 180 | 300 =
    interval === '5m' ? 300 : interval === '3m' ? 180 : 60;
  const limit = validateLimit(req.query.limit);
  const appId = resolveDerivAppId(req.query.appId);
  const serverToken = (process.env.DERIV_API_TOKEN ?? '').trim() || undefined;

  try {
    const result = await fetchDerivCandles(symbol, granularity, limit, appId, serverToken);
    if (result.candles.length < 20) {
      res.status(502).json({ error: 'Deriv devolvió muy pocas velas para analizar.' });
      return;
    }
    res.json({
      symbol,
      interval,
      source: 'deriv',
      volumeIsProxy: true,
      candles: result.candles,
      fetchedAt: new Date().toISOString(),
    });
  } catch (err) {
    res.status(502).json({
      error: 'No se pudo obtener velas desde Deriv WebSocket.',
      detail: err instanceof Error ? err.message : 'Error de red',
    });
  }
});

app.post('/api/connections/test', async (req: Request, res: Response) => {
  const service = req.body?.service;
  const started = Date.now();
  const checkedAt = new Date().toISOString();

  if (service === 'deriv') {
    const rawSym = typeof req.body?.symbol === 'string' ? req.body.symbol.trim() : 'cryBTCUSD';
    const symbol = ALLOWED_DERIV_SYMBOLS.has(rawSym) ? rawSym : 'cryBTCUSD';
    const rawTf = typeof req.body?.interval === 'string' ? req.body.interval.trim() : '1m';
    const granularity: 60 | 180 | 300 = rawTf === '5m' ? 300 : rawTf === '3m' ? 180 : 60;
    const appId = resolveDerivAppId(req.body?.appId);
    const bodyToken = typeof req.body?.token === 'string' ? req.body.token.trim() : '';
    const tokenToUse = bodyToken || (process.env.DERIV_API_TOKEN ?? '').trim() || undefined;

    try {
      const result = await fetchDerivCandles(symbol, granularity, 10, appId, tokenToUse);
      const last = result.candles[result.candles.length - 1];
      res.json({
        service: 'deriv',
        status: 'ok',
        latencyMs: Date.now() - started,
        price: last?.close,
        detail: `Conectado a Deriv WS (app_id=${appId}${result.authorized ? ', token verificado' : ', feed público'}) · ${result.candles.length} velas ${rawTf.toUpperCase()} de ${symbol}.`,
        checkedAt,
      });
    } catch (err) {
      res.json({
        service: 'deriv',
        status: 'error',
        latencyMs: Date.now() - started,
        detail: err instanceof Error ? err.message : 'Error al probar conexión Deriv WS.',
        checkedAt,
      });
    }
    return;
  }

  if (service === 'market_backup') {
    let btcOk = false;
    let btcPrice: number | undefined;
    let dxyOk = false;
    let dxyPrice: number | undefined;
    try {
      const btcRes = await fetchWithTimeout(
        'https://data-api.binance.vision/api/v3/ticker/price?symbol=BTCUSDT',
        5500,
      );
      if (btcRes.ok) {
        const j = (await btcRes.json()) as { price?: string };
        const p = Number(j.price);
        if (Number.isFinite(p) && p > 0) {
          btcOk = true;
          btcPrice = p;
        }
      }
    } catch {
      // handled below
    }
    try {
      const dxyRes = await fetchWithTimeout(
        'https://query1.finance.yahoo.com/v8/finance/chart/DX-Y.NYB?interval=15m&range=1d',
        5500,
        { 'User-Agent': 'Mozilla/5.0 (compatible; MeridianSMC/1.0)' },
      );
      if (dxyRes.ok) {
        const j = (await dxyRes.json()) as {
          chart?: { result?: Array<{ meta?: { regularMarketPrice?: number } }> };
        };
        const p = Number(j.chart?.result?.[0]?.meta?.regularMarketPrice);
        if (Number.isFinite(p) && p > 0) {
          dxyOk = true;
          dxyPrice = p;
        }
      }
    } catch {
      // handled below
    }

    const status = btcOk ? 'ok' : 'simulated';
    const detail = [
      btcOk ? `Binance BTCUSDT OK ($${btcPrice?.toFixed(2)})` : 'Binance no accesible (usará simulado)',
      dxyOk ? `Yahoo DXY OK (${dxyPrice?.toFixed(3)})` : 'Yahoo DXY no accesible (serie simulada)',
    ].join(' · ');

    res.json({
      service: 'market_backup',
      status,
      latencyMs: Date.now() - started,
      price: btcPrice,
      detail,
      checkedAt,
    });
    return;
  }

  if (service === 'ai') {
    const key = (process.env.GEMINI_API_KEY ?? '').trim();
    if (!key || key === 'MY_GEMINI_API_KEY') {
      res.json({
        service: 'ai',
        status: 'error',
        latencyMs: Date.now() - started,
        detail: 'GEMINI_API_KEY no configurada en Settings > Secrets del servidor.',
        checkedAt,
      });
      return;
    }
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        input: 'Responde únicamente: OK',
        store: false,
      });
      const text = (interaction.output_text ?? '').trim();
      res.json({
        service: 'ai',
        status: text ? 'ok' : 'error',
        latencyMs: Date.now() - started,
        detail: text
          ? 'Gemini API operativa (modelo gemini-helium, clave en servidor).'
          : 'El modelo respondió vacío.',
        checkedAt,
      });
    } catch (err) {
      res.json({
        service: 'ai',
        status: 'error',
        latencyMs: Date.now() - started,
        detail: err instanceof Error ? err.message.slice(0, 180) : 'Error al validar Gemini API.',
        checkedAt,
      });
    }
    return;
  }

  res.status(400).json({
    service: 'deriv',
    status: 'error',
    detail: 'Servicio de prueba no reconocido.',
    checkedAt,
  });
});

app.post('/api/analysis', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error:
        'GEMINI_API_KEY no está configurada en el servidor. Configurala en el panel Settings > Secrets para activar el analista IA.',
    });
    return;
  }

  const context = req.body?.context;
  if (!context || typeof context !== 'object') {
    res.status(400).json({ error: 'Falta el contexto de mercado para analizar.' });
    return;
  }

  const serializedContext = JSON.stringify(context, null, 2).slice(0, 14000);
  const customNote =
    typeof req.body?.note === 'string' && req.body.note.trim().length > 0
      ? `\nNota adicional del trader: ${req.body.note.trim().slice(0, 400)}`
      : '';

  const mode = req.body?.mode === 'mtf' ? 'mtf' : 'standard';
  const systemInstruction = mode === 'mtf' ? MTF_SYSTEM_INSTRUCTION : SMC_SYSTEM_INSTRUCTION;
  const userPrompt =
    mode === 'mtf'
      ? `Evalúa este snapshot cuantitativo multitemporal M5 (tendencia principal) y M1 (ejecución Deriv/Binance) con volumen relativo (RVOL), lucha comprador/vendedor y divergencias RSI:${customNote}\n\n\`\`\`json\n${serializedContext}\n\`\`\``
      : `Analiza el siguiente snapshot institucional de BTCUSDT y DXY (generado en UTC) bajo metodología SMC/ICT sniper:${customNote}\n\n\`\`\`json\n${serializedContext}\n\`\`\``;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: userPrompt,
        store: false,
      });

      const report = interaction.output_text?.trim();
      if (!report) {
        res.status(502).json({
          error: 'El modelo no devolvió texto de análisis. Intentá nuevamente.',
        });
        return;
      }

      res.json({
        report,
        model: 'gemini-helium',
        generatedAt: new Date().toISOString(),
      });
      return;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'Error al consultar Gemini';
  const lower = message.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    res.status(429).json({
      error:
        'Se alcanzó el límite de cuota de Gemini API. Verificá tu plan o clave en Settings > Secrets.',
    });
    return;
  }
  if (lower.includes('403') || lower.includes('api_key_invalid') || lower.includes('permission')) {
    res.status(403).json({
      error:
        'La clave GEMINI_API_KEY no es válida o no tiene permisos. Revisala en Settings > Secrets.',
    });
    return;
  }

  res.status(502).json({
    error: `Error al generar análisis con Gemini: ${message.slice(0, 220)}`,
  });
});

const BACKTEST_AI_SYSTEM_INSTRUCTION = `Eres un auditor cuantitativo institucional especializado en backtests SMC/ICT y Kairos TRADING.
Recibes únicamente resúmenes estadísticos, trazabilidad de parámetros, comparativa simultánea por gatillo y etiquetas secundarias de contexto ICT (nunca ticks crudos ni secretos).
Tu objetivo es:
1. Diagnosticar brevemente (máx. 3–4 oraciones) por qué la corrida actual gana o pierde (Win Rate, Expectancy R, Profit Factor, Max DD, bloqueos y motivo principal de pérdidas: SL temprano, falta de timing, bloqueo HTF, whipsaw o SL estructural).
2. Señalar explícitamente si la muestra es chica (<30 o <50 trades cerrados), si depende de un solo régimen de sesión o si proviene de datos simulados.
3. Proponer hasta 3 presets candidatos combinando parámetros permitidos (CANDLE_CLOSE | ZONE_CLOSE | TRANSITION | FVG_LEGACY, RR 2 | 5 | 10, entryMode midpoint | edge, sessionFilter all | killzone | post_asia, booleans Kairos e ictFilters opcionales: pd, cisd, ifvg, avoidMacro para pruebas A/B). Ignorar SMT si no hay par correlacionado activo.
4. Recordar que NO ejecutas órdenes ni modificas alertas de Discord; tus sugerencias solo actualizan controles del backtest y requieren validación en velas cerradas.
Responde únicamente en español claro, directo y sin relleno.`;

app.post('/api/backtest/ai', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error:
        'GEMINI_API_KEY no está configurada en el servidor. Configurala en Settings > Secrets para activar el Asistente IA del backtest.',
    });
    return;
  }

  const summary = req.body?.summary;
  if (!summary || typeof summary !== 'object') {
    res.status(400).json({ error: 'Falta el resumen estadístico del backtest.' });
    return;
  }

  const serialized = JSON.stringify(summary, null, 2).slice(0, 14000);
  const goal =
    typeof req.body?.goal === 'string' && req.body.goal.trim().length > 0
      ? `\nObjetivo del trader: ${req.body.goal.trim().slice(0, 280)}`
      : '';

  const userPrompt = `Audita este resumen estadístico de backtest Kairos y devuelve el diagnóstico más hasta 3 presets candidatos diferenciados para probar:${goal}\n\n\`\`\`json\n${serialized}\n\`\`\``;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: BACKTEST_AI_SYSTEM_INSTRUCTION,
        input: userPrompt,
        store: false,
        generation_config: {
          max_output_tokens: 4096,
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              diagnosis: { type: 'string' },
              keyFindings: { type: 'array', items: { type: 'string' } },
              mainRisk: { type: 'string' },
              presets: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    id: { type: 'string' },
                    title: { type: 'string' },
                    rationale: { type: 'string' },
                    expectedEffect: { type: 'string' },
                    riskNote: { type: 'string' },
                    params: {
                      type: 'object',
                      properties: {
                        mode: {
                          type: 'string',
                          enum: ['CANDLE_CLOSE', 'ZONE_CLOSE', 'TRANSITION', 'FVG_LEGACY'],
                        },
                        rr: { type: 'number', enum: [2, 5, 10] },
                        entryMode: { type: 'string', enum: ['midpoint', 'edge'] },
                        trendOnly: { type: 'boolean' },
                        sessionFilter: { type: 'string', enum: ['all', 'killzone', 'post_asia'] },
                        blockOnMayorInducement: { type: 'boolean' },
                        requirePullbackTiming: { type: 'boolean' },
                        requireVolOrRsi: { type: 'boolean' },
                        ictFilters: {
                          type: 'object',
                          properties: {
                            pd: { type: 'boolean' },
                            cisd: { type: 'boolean' },
                            ifvg: { type: 'boolean' },
                            avoidMacro: { type: 'boolean' },
                          },
                          required: ['pd', 'cisd', 'ifvg', 'avoidMacro'],
                        },
                      },
                      required: [
                        'mode',
                        'rr',
                        'entryMode',
                        'trendOnly',
                        'sessionFilter',
                        'blockOnMayorInducement',
                        'requirePullbackTiming',
                        'requireVolOrRsi',
                        'ictFilters',
                      ],
                    },
                  },
                  required: ['id', 'title', 'rationale', 'expectedEffect', 'riskNote', 'params'],
                },
              },
            },
            required: ['diagnosis', 'keyFindings', 'mainRisk', 'presets'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'El modelo no devolvió diagnóstico estructurado.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        diagnosis?: string;
        keyFindings?: string[];
        mainRisk?: string;
        presets?: Array<{
          id?: string;
          title?: string;
          rationale?: string;
          expectedEffect?: string;
          riskNote?: string;
          params?: Record<string, unknown>;
        }>;
      };

      const validModes = new Set(['CANDLE_CLOSE', 'ZONE_CLOSE', 'TRANSITION', 'FVG_LEGACY']);
      const validRrs = new Set([2, 5, 10]);
      const validEntries = new Set(['midpoint', 'edge']);
      const validSessions = new Set(['all', 'killzone', 'post_asia']);

      const sanitizedPresets = (Array.isArray(parsed.presets) ? parsed.presets : [])
        .slice(0, 3)
        .map((p, idx) => {
          const rp = p.params ?? {};
          const modeVal = typeof rp.mode === 'string' && validModes.has(rp.mode) ? rp.mode : 'CANDLE_CLOSE';
          const rrVal = typeof rp.rr === 'number' && validRrs.has(rp.rr) ? rp.rr : 5;
          const entryVal = typeof rp.entryMode === 'string' && validEntries.has(rp.entryMode) ? rp.entryMode : 'midpoint';
          const sessionVal =
            typeof rp.sessionFilter === 'string' && validSessions.has(rp.sessionFilter)
              ? rp.sessionFilter
              : 'all';
          const rawIct =
            rp.ictFilters && typeof rp.ictFilters === 'object'
              ? (rp.ictFilters as Record<string, unknown>)
              : {};
          return {
            id: typeof p.id === 'string' && p.id.trim() ? p.id.trim() : `preset-${idx + 1}`,
            title: typeof p.title === 'string' && p.title.trim() ? p.title.trim() : `Preset ${idx + 1}`,
            rationale: typeof p.rationale === 'string' ? p.rationale : '',
            expectedEffect: typeof p.expectedEffect === 'string' ? p.expectedEffect : '',
            riskNote: typeof p.riskNote === 'string' ? p.riskNote : '',
            params: {
              mode: modeVal,
              rr: rrVal,
              entryMode: entryVal,
              trendOnly: Boolean(rp.trendOnly),
              sessionFilter: sessionVal,
              blockOnMayorInducement: Boolean(rp.blockOnMayorInducement),
              requirePullbackTiming: Boolean(rp.requirePullbackTiming),
              requireVolOrRsi: Boolean(rp.requireVolOrRsi),
              ictFilters: {
                pd: Boolean(rawIct.pd),
                cisd: Boolean(rawIct.cisd),
                ifvg: Boolean(rawIct.ifvg),
                avoidMacro: Boolean(rawIct.avoidMacro),
              },
            },
          };
        });

      res.json({
        diagnosis: typeof parsed.diagnosis === 'string' ? parsed.diagnosis : '',
        keyFindings: Array.isArray(parsed.keyFindings) ? parsed.keyFindings.slice(0, 6) : [],
        mainRisk: typeof parsed.mainRisk === 'string' ? parsed.mainRisk : '',
        presets: sanitizedPresets,
        model: 'gemini-helium',
        generatedAt: new Date().toISOString(),
      });
      return;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'Error al consultar Gemini';
  const lower = message.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    res.status(429).json({
      error:
        'Se alcanzó el límite de cuota de Gemini API. Verificá tu plan o clave en Settings > Secrets.',
    });
    return;
  }
  if (lower.includes('403') || lower.includes('api_key_invalid') || lower.includes('permission')) {
    res.status(403).json({
      error:
        'La clave GEMINI_API_KEY no es válida o no tiene permisos. Revisala en Settings > Secrets.',
    });
    return;
  }

  res.status(502).json({
    error: `Error al auditar el backtest con Gemini: ${message.slice(0, 220)}`,
  });
});

// ---- BTC Order Book (Futures USDⓈ-M default / Spot optional) with TTL cache & wall persistence ----
type OrderBookMarketKey = 'futures' | 'spot';

interface RawDepthEntry {
  price: number;
  qty: number;
}

interface TrackedTrade {
  id: number;
  timeMs: number;
  price: number;
  qty: number;
  isSellAggressor: boolean; // Binance aggTrades `m === true` -> buyer is maker -> seller aggressed
}

interface WallTrackRecord {
  id: string;
  side: 'bid' | 'ask';
  bucketPrice: number;
  notional: number;
  peakNotional: number;
  ratioToMedian: number;
  seenCount: number;
  firstSeenMs: number;
  lastSeenMs: number;
  lastMidPrice: number;
  status: 'nueva' | 'persistente' | 'retirada' | 'tocada';
  vanishedAtMs: number | null;
}

interface OrderBookCacheState {
  bids: RawDepthEntry[];
  asks: RawDepthEntry[];
  bestBid: number;
  bestAsk: number;
  midPrice: number;
  fetchedAtMs: number;
  tradesOk: boolean;
  lastError: string | null;
  lastTriggerSource: 'manual' | 'movement';
  lastTriggerReason: string | null;
  trades: TrackedTrade[];
  tradeIds: Set<number>;
  walls: Map<string, WallTrackRecord>;
}

const OB_WALL_BUCKET = 50; // fixed $50 bucket for stable wall tracking across UI grouping toggles
const OB_MAX_TRADE_AGE_MS = 5 * 60 * 1000 + 5_000;
const OB_MAX_TRADES = 15_000;
const OB_STALE_MAX_MS = 60_000;

const orderBookStateByMarket: Record<OrderBookMarketKey, OrderBookCacheState> = {
  futures: {
    bids: [],
    asks: [],
    bestBid: 0,
    bestAsk: 0,
    midPrice: 0,
    fetchedAtMs: 0,
    tradesOk: false,
    lastError: null,
    lastTriggerSource: 'manual',
    lastTriggerReason: null,
    trades: [],
    tradeIds: new Set(),
    walls: new Map(),
  },
  spot: {
    bids: [],
    asks: [],
    bestBid: 0,
    bestAsk: 0,
    midPrice: 0,
    fetchedAtMs: 0,
    tradesOk: false,
    lastError: null,
    lastTriggerSource: 'manual',
    lastTriggerReason: null,
    trades: [],
    tradeIds: new Set(),
    walls: new Map(),
  },
};

function parseDepthSide(rows: unknown): RawDepthEntry[] {
  if (!Array.isArray(rows)) return [];
  const out: RawDepthEntry[] = [];
  for (const row of rows) {
    if (!Array.isArray(row) || row.length < 2) continue;
    const price = Number(row[0]);
    const qty = Number(row[1]);
    if (Number.isFinite(price) && Number.isFinite(qty) && price > 0 && qty > 0) {
      out.push({ price, qty });
    }
  }
  return out;
}

function groupOrderBookSide(
  entries: RawDepthEntry[],
  groupSize: number,
  side: 'bid' | 'ask',
  wallBucketSet: Set<string>,
  maxLevels = 18,
) {
  const buckets = new Map<number, { qty: number; notional: number; isWall: boolean }>();
  for (const item of entries) {
    const bucketPrice =
      side === 'bid'
        ? Math.floor(item.price / groupSize) * groupSize
        : Math.ceil(item.price / groupSize) * groupSize;
    const notional = item.price * item.qty;
    const wallKey = `${side}|${
      side === 'bid'
        ? Math.floor(item.price / OB_WALL_BUCKET) * OB_WALL_BUCKET
        : Math.ceil(item.price / OB_WALL_BUCKET) * OB_WALL_BUCKET
    }`;
    const prev = buckets.get(bucketPrice);
    if (!prev) {
      buckets.set(bucketPrice, {
        qty: item.qty,
        notional,
        isWall: wallBucketSet.has(wallKey),
      });
    } else {
      prev.qty += item.qty;
      prev.notional += notional;
      if (wallBucketSet.has(wallKey)) prev.isWall = true;
    }
  }

  const sorted = Array.from(buckets.entries())
    .sort((a, b) => (side === 'bid' ? b[0] - a[0] : a[0] - b[0]))
    .slice(0, maxLevels);

  let cumQty = 0;
  let cumNotional = 0;
  const rows = sorted.map(([price, data]) => {
    cumQty += data.qty;
    cumNotional += data.notional;
    return {
      price,
      qty: Number(data.qty.toFixed(4)),
      notional: Math.round(data.notional),
      cumulativeQty: Number(cumQty.toFixed(4)),
      cumulativeNotional: Math.round(cumNotional),
      depthPct: 0,
      isWall: data.isWall,
    };
  });

  const maxCum = cumNotional > 0 ? cumNotional : 1;
  for (const row of rows) {
    row.depthPct = Number(((row.cumulativeNotional / maxCum) * 100).toFixed(1));
  }
  return rows;
}

function computeImbalanceForRange(
  bids: RawDepthEntry[],
  asks: RawDepthEntry[],
  midPrice: number,
  rangePct: number,
) {
  const lowBound = midPrice * (1 - rangePct / 100);
  const highBound = midPrice * (1 + rangePct / 100);
  let bidQty = 0;
  let bidNotional = 0;
  for (const b of bids) {
    if (b.price >= lowBound) {
      bidQty += b.qty;
      bidNotional += b.price * b.qty;
    }
  }
  let askQty = 0;
  let askNotional = 0;
  for (const a of asks) {
    if (a.price <= highBound) {
      askQty += a.qty;
      askNotional += a.price * a.qty;
    }
  }
  const total = bidNotional + askNotional;
  const imbalancePct = total > 0 ? ((bidNotional - askNotional) / total) * 100 : 0;
  return {
    rangePct,
    bidQty: Number(bidQty.toFixed(3)),
    askQty: Number(askQty.toFixed(3)),
    bidNotional: Math.round(bidNotional),
    askNotional: Math.round(askNotional),
    imbalancePct: Number(imbalancePct.toFixed(1)),
  };
}

function computeMedian(values: number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
}

function updateOrderBookWalls(
  state: OrderBookCacheState,
  market: OrderBookMarketKey,
  nowMs: number,
): void {
  const mid = state.midPrice;
  if (mid <= 0) return;
  const maxDistPct = 2.5;
  const minFloorNotional = market === 'futures' ? 1_500_000 : 600_000;

  const bucketSide = (entries: RawDepthEntry[], side: 'bid' | 'ask') => {
    const map = new Map<number, number>();
    for (const item of entries) {
      const distPct = Math.abs(item.price - mid) / mid * 100;
      if (distPct > maxDistPct) continue;
      const bp =
        side === 'bid'
          ? Math.floor(item.price / OB_WALL_BUCKET) * OB_WALL_BUCKET
          : Math.ceil(item.price / OB_WALL_BUCKET) * OB_WALL_BUCKET;
      map.set(bp, (map.get(bp) ?? 0) + item.price * item.qty);
    }
    return map;
  };

  const bidBuckets = bucketSide(state.bids, 'bid');
  const askBuckets = bucketSide(state.asks, 'ask');
  const allNotionals = [...bidBuckets.values(), ...askBuckets.values()];
  const median = computeMedian(allNotionals);
  const threshold = Math.max(minFloorNotional, median * 3.2);

  const seenNow = new Set<string>();

  const ingestSide = (map: Map<number, number>, side: 'bid' | 'ask') => {
    const candidates = Array.from(map.entries())
      .filter(([, notional]) => notional >= threshold)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6);

    for (const [bucketPrice, notional] of candidates) {
      const key = `${side}|${bucketPrice}`;
      seenNow.add(key);
      const ratio = median > 0 ? notional / median : 1;
      const existing = state.walls.get(key);
      if (!existing || existing.vanishedAtMs !== null) {
        state.walls.set(key, {
          id: `${key}-${nowMs}`,
          side,
          bucketPrice,
          notional,
          peakNotional: notional,
          ratioToMedian: ratio,
          seenCount: 1,
          firstSeenMs: nowMs,
          lastSeenMs: nowMs,
          lastMidPrice: mid,
          status: 'nueva',
          vanishedAtMs: null,
        });
      } else {
        existing.notional = notional;
        existing.peakNotional = Math.max(existing.peakNotional, notional);
        existing.ratioToMedian = ratio;
        existing.seenCount += 1;
        existing.lastSeenMs = nowMs;
        existing.lastMidPrice = mid;
        const ageSec = (nowMs - existing.firstSeenMs) / 1000;
        existing.status = existing.seenCount >= 2 || ageSec >= 4 ? 'persistente' : 'nueva';
      }
    }
  };

  ingestSide(bidBuckets, 'bid');
  ingestSide(askBuckets, 'ask');

  // Mark disappeared walls (distinguish touched vs vanished/pulled before touch)
  for (const [key, rec] of state.walls.entries()) {
    if (seenNow.has(key)) continue;
    if (rec.vanishedAtMs === null) {
      const touched =
        rec.side === 'bid'
          ? state.bestBid <= rec.bucketPrice + OB_WALL_BUCKET * 0.5
          : state.bestAsk >= rec.bucketPrice - OB_WALL_BUCKET * 0.5;
      rec.status = touched ? 'tocada' : 'retirada';
      rec.vanishedAtMs = nowMs;
    }
    const maxKeepMs = rec.status === 'retirada' ? 90_000 : 60_000;
    if (nowMs - rec.vanishedAtMs > maxKeepMs) {
      state.walls.delete(key);
    }
  }
}

function appendAggTrades(state: OrderBookCacheState, rows: unknown, nowMs: number): boolean {
  if (!Array.isArray(rows)) return false;
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as Record<string, unknown>;
    const id = Number(item.a);
    const timeMs = Number(item.T);
    const price = Number(item.p);
    const qty = Number(item.q);
    const isSellAggressor = Boolean(item.m);
    if (
      !Number.isFinite(id) ||
      !Number.isFinite(timeMs) ||
      !Number.isFinite(price) ||
      !Number.isFinite(qty) ||
      qty <= 0
    ) {
      continue;
    }
    if (nowMs - timeMs > OB_MAX_TRADE_AGE_MS) continue;
    if (state.tradeIds.has(id)) continue;
    state.tradeIds.add(id);
    state.trades.push({ id, timeMs, price, qty, isSellAggressor });
  }

  // Prune older than 5m + cap size
  const cutoff = nowMs - OB_MAX_TRADE_AGE_MS;
  state.trades = state.trades
    .filter((t) => t.timeMs >= cutoff)
    .sort((a, b) => a.timeMs - b.timeMs);
  if (state.trades.length > OB_MAX_TRADES) {
    const drop = state.trades.length - OB_MAX_TRADES;
    state.trades.splice(0, drop);
  }
  state.tradeIds = new Set(state.trades.map((t) => t.id));
  return true;
}

function computeDeltaWindow(
  trades: TrackedTrade[],
  windowSec: number,
  nowMs: number,
  tradesOk: boolean,
) {
  const cutoff = nowMs - windowSec * 1000;
  let buyQty = 0;
  let sellQty = 0;
  let buyNotional = 0;
  let sellNotional = 0;
  let count = 0;
  let earliestMs = nowMs;

  for (const t of trades) {
    if (t.timeMs < cutoff) continue;
    count += 1;
    if (t.timeMs < earliestMs) earliestMs = t.timeMs;
    const notional = t.price * t.qty;
    if (t.isSellAggressor) {
      sellQty += t.qty;
      sellNotional += notional;
    } else {
      buyQty += t.qty;
      buyNotional += notional;
    }
  }

  const totalNotional = buyNotional + sellNotional;
  const buyPct = totalNotional > 0 ? (buyNotional / totalNotional) * 100 : 50;
  const sellPct = totalNotional > 0 ? 100 - buyPct : 50;
  const coverageSec = count > 0 ? Math.min(windowSec, Math.round((nowMs - earliestMs) / 1000)) : 0;

  return {
    windowSec,
    buyQty: Number(buyQty.toFixed(3)),
    sellQty: Number(sellQty.toFixed(3)),
    netQty: Number((buyQty - sellQty).toFixed(3)),
    buyNotional: Math.round(buyNotional),
    sellNotional: Math.round(sellNotional),
    netNotional: Math.round(buyNotional - sellNotional),
    buyPct: Number(buyPct.toFixed(1)),
    sellPct: Number(sellPct.toFixed(1)),
    tradeCount: count,
    coverageSec,
    available: tradesOk && count > 0,
  };
}

async function fetchBinanceOrderBookUpstream(market: OrderBookMarketKey) {
  const endpoints =
    market === 'futures'
      ? [
          {
            depth: 'https://fapi.binance.com/fapi/v1/depth?symbol=BTCUSDT&limit=500',
            trades: 'https://fapi.binance.com/fapi/v1/aggTrades?symbol=BTCUSDT&limit=500',
          },
        ]
      : [
          {
            depth: 'https://data-api.binance.vision/api/v3/depth?symbol=BTCUSDT&limit=500',
            trades: 'https://data-api.binance.vision/api/v3/aggTrades?symbol=BTCUSDT&limit=500',
          },
          {
            depth: 'https://api.binance.com/api/v3/depth?symbol=BTCUSDT&limit=500',
            trades: 'https://api.binance.com/api/v3/aggTrades?symbol=BTCUSDT&limit=500',
          },
        ];

  let lastErr = 'No se pudo conectar al feed del libro BTC.';
  for (const ep of endpoints) {
    try {
      const [depthRes, tradesRes] = await Promise.allSettled([
        fetchWithTimeout(ep.depth, 4500),
        fetchWithTimeout(ep.trades, 4500),
      ]);

      if (depthRes.status !== 'fulfilled' || !depthRes.value.ok) {
        const status = depthRes.status === 'fulfilled' ? `HTTP ${depthRes.value.status}` : 'timeout';
        lastErr = `Error de profundidad en ${market === 'futures' ? 'Futuros USDⓈ-M' : 'Spot'} (${status}).`;
        continue;
      }

      const depthJson = (await depthRes.value.json()) as { bids?: unknown; asks?: unknown };
      const bids = parseDepthSide(depthJson.bids).sort((a, b) => b.price - a.price);
      const asks = parseDepthSide(depthJson.asks).sort((a, b) => a.price - b.price);
      if (bids.length < 5 || asks.length < 5) {
        lastErr = 'Libro de órdenes incompleto recibido desde Binance.';
        continue;
      }

      let tradesJson: unknown = null;
      if (tradesRes.status === 'fulfilled' && tradesRes.value.ok) {
        tradesJson = await tradesRes.value.json().catch(() => null);
      }

      return { ok: true as const, bids, asks, tradesJson };
    } catch (err) {
      lastErr = err instanceof Error ? err.message : 'Fallo de red al consultar Binance.';
    }
  }
  return { ok: false as const, error: lastErr };
}

app.get('/api/orderbook/btc', async (req: Request, res: Response) => {
  const market: OrderBookMarketKey = req.query.market === 'spot' ? 'spot' : 'futures';
  const rawGroup = Number(req.query.group);
  const group: 10 | 50 | 100 | 250 =
    rawGroup === 10 || rawGroup === 50 || rawGroup === 100 || rawGroup === 250 ? rawGroup : 50;
  const rawCache = Number(req.query.cacheMs);
  const cacheMs = Number.isFinite(rawCache)
    ? Math.max(2000, Math.min(5000, Math.round(rawCache)))
    : 3000;

  const state = orderBookStateByMarket[market];
  const nowMs = Date.now();
  const marketLabel = market === 'futures' ? 'Futuros USDⓈ-M (BTCUSDT perp)' : 'Spot (BTCUSDT)';
  const reqSource: 'manual' | 'movement' = req.query.source === 'movement' ? 'movement' : 'manual';
  const reqReason =
    typeof req.query.reason === 'string' && req.query.reason.trim()
      ? req.query.reason.trim().slice(0, 120)
      : null;

  let cached = false;
  let status: 'live' | 'degraded' | 'offline' = 'live';
  let notice: string | undefined;

  const hasSnapshot = state.bids.length >= 5 && state.asks.length >= 5 && state.midPrice > 0;
  if (hasSnapshot && nowMs - state.fetchedAtMs < cacheMs) {
    cached = true;
    status = state.tradesOk ? 'live' : 'degraded';
    if (reqSource === 'movement') {
      state.lastTriggerSource = 'movement';
      state.lastTriggerReason = reqReason ?? state.lastTriggerReason;
    }
    if (!state.tradesOk) {
      notice = 'Profundidad en caché; feed de trades recientes no disponible.';
    }
  } else {
    const upstream = await fetchBinanceOrderBookUpstream(market);
    if (upstream.ok) {
      state.bids = upstream.bids;
      state.asks = upstream.asks;
      state.bestBid = upstream.bids[0].price;
      state.bestAsk = upstream.asks[0].price;
      state.midPrice = (state.bestBid + state.bestAsk) / 2;
      state.fetchedAtMs = nowMs;
      state.lastError = null;
      state.lastTriggerSource = reqSource;
      state.lastTriggerReason = reqReason;
      state.tradesOk = appendAggTrades(state, upstream.tradesJson, nowMs);
      updateOrderBookWalls(state, market, nowMs);
      if (!state.tradesOk) {
        status = 'degraded';
        notice = 'Profundidad en vivo; aggTrades no respondió para calcular delta.';
      }
    } else if (hasSnapshot && nowMs - state.fetchedAtMs <= OB_STALE_MAX_MS) {
      cached = true;
      status = 'degraded';
      state.lastError = upstream.error;
      notice = `Degradado: mostrando última lectura real (${Math.round((nowMs - state.fetchedAtMs) / 1000)}s). ${upstream.error}`;
    } else {
      state.lastError = upstream.error;
      res.status(503).json({
        symbol: 'BTCUSDT',
        market,
        marketLabel,
        status: 'offline',
        error: `${upstream.error} (Sin datos simulados.)`,
        fetchedAt: new Date(nowMs).toISOString(),
      });
      return;
    }
  }

  const wallBucketSet = new Set<string>();
  const activeWalls: Array<Record<string, unknown> & { side: 'bid' | 'ask'; price: number; notional: number; status: 'nueva' | 'persistente' | 'retirada' | 'tocada'; distancePct: number }> = [];
  const vanishedWalls: Array<Record<string, unknown>> = [];

  for (const rec of state.walls.values()) {
    const distancePct = Number((((rec.bucketPrice - state.midPrice) / state.midPrice) * 100).toFixed(2));
    const formatted = {
      id: rec.id,
      side: rec.side,
      price: rec.bucketPrice,
      distancePct,
      notional: Math.round(rec.notional),
      peakNotional: Math.round(rec.peakNotional),
      ratioToMedian: Number(rec.ratioToMedian.toFixed(1)),
      seenCount: rec.seenCount,
      ageSec: Math.max(0, Math.round((rec.lastSeenMs - rec.firstSeenMs) / 1000)),
      status: rec.status,
      firstSeenAt: new Date(rec.firstSeenMs).toISOString(),
      lastSeenAt: new Date(rec.lastSeenMs).toISOString(),
    };
    if (rec.vanishedAtMs === null) {
      wallBucketSet.add(`${rec.side}|${rec.bucketPrice}`);
      activeWalls.push(formatted);
    } else {
      vanishedWalls.push(formatted);
    }
  }

  activeWalls.sort((a, b) => Math.abs(a.distancePct) - Math.abs(b.distancePct));
  vanishedWalls.sort((a, b) => String(b.lastSeenAt).localeCompare(String(a.lastSeenAt)));

  const nearestAbove = activeWalls.find((w) => w.side === 'ask') ?? null;
  const nearestBelow = activeWalls.find((w) => w.side === 'bid') ?? null;

  const bids = groupOrderBookSide(state.bids, group, 'bid', wallBucketSet, 18);
  const asks = groupOrderBookSide(state.asks, group, 'ask', wallBucketSet, 18);
  const spreadUsd = Number((state.bestAsk - state.bestBid).toFixed(2));
  const spreadBps = state.midPrice > 0 ? Number(((spreadUsd / state.midPrice) * 10_000).toFixed(2)) : 0;

  const pct05 = computeImbalanceForRange(state.bids, state.asks, state.midPrice, 0.5);
  const pct10 = computeImbalanceForRange(state.bids, state.asks, state.midPrice, 1.0);
  const delta1m = computeDeltaWindow(state.trades, 60, nowMs, state.tradesOk);
  const delta5m = computeDeltaWindow(state.trades, 300, nowMs, state.tradesOk);

  const updatedAt = new Date(state.fetchedAtMs).toISOString();
  const summary = {
    market,
    marketLabel,
    status,
    midPrice: Number(state.midPrice.toFixed(2)),
    spreadUsd,
    spreadBps,
    imbalance05Pct: pct05.imbalancePct,
    imbalance10Pct: pct10.imbalancePct,
    nearestWallAbove: nearestAbove
      ? {
          price: nearestAbove.price,
          notionalM: Number((nearestAbove.notional / 1_000_000).toFixed(2)),
          status: nearestAbove.status,
        }
      : null,
    nearestWallBelow: nearestBelow
      ? {
          price: nearestBelow.price,
          notionalM: Number((nearestBelow.notional / 1_000_000).toFixed(2)),
          status: nearestBelow.status,
        }
      : null,
    delta1mNetNotionalK: delta1m.available ? Number((delta1m.netNotional / 1000).toFixed(1)) : null,
    delta5mNetNotionalK: delta5m.available ? Number((delta5m.netNotional / 1000).toFixed(1)) : null,
    delta1mBuyPct: delta1m.available ? delta1m.buyPct : null,
    delta5mBuyPct: delta5m.available ? delta5m.buyPct : null,
    updatedAt,
  };

  res.json({
    symbol: 'BTCUSDT',
    market,
    marketLabel,
    status,
    notice,
    group,
    cacheMs,
    cached,
    triggerSource: state.lastTriggerSource,
    triggerReason: state.lastTriggerReason,
    fetchedAt: updatedAt,
    ageMs: Math.max(0, nowMs - state.fetchedAtMs),
    bestBid: state.bestBid,
    bestAsk: state.bestAsk,
    midPrice: Number(state.midPrice.toFixed(2)),
    spreadUsd,
    spreadBps,
    bids,
    asks,
    imbalance: { pct05, pct10 },
    walls: {
      active: activeWalls.slice(0, 10),
      vanished: vanishedWalls.slice(0, 8),
      nearestAbove,
      nearestBelow,
    },
    delta: {
      m1: delta1m,
      m5: delta5m,
    },
    summary,
  });
});

// ---- Watcher Radar Telemetry (in-memory audit log, no secrets/raw ticks) ----
const MAX_WATCHER_TELEMETRY = 25;
let watcherTelemetryHistory: Array<Record<string, unknown>> = [];

app.get('/api/watcher/telemetry', (_req: Request, res: Response) => {
  res.json({
    latest: watcherTelemetryHistory[0] ?? null,
    history: watcherTelemetryHistory,
  });
});

app.post('/api/watcher/telemetry', (req: Request, res: Response) => {
  const entry = req.body?.entry;
  if (!entry || typeof entry !== 'object') {
    res.status(400).json({ error: 'Entrada de telemetría inválida.' });
    return;
  }
  const e = entry as Record<string, unknown>;
  const filtersRaw =
    e.filters && typeof e.filters === 'object' ? (e.filters as Record<string, unknown>) : {};
  const sanitized = {
    id: typeof e.id === 'string' && e.id.trim() ? e.id.trim().slice(0, 64) : String(Date.now()),
    timestampUtc: typeof e.timestampUtc === 'string' ? e.timestampUtc.slice(0, 20) : '',
    pair: typeof e.pair === 'string' ? e.pair.slice(0, 24) : 'cryBTCUSD',
    execTf: e.execTf === '3m' ? '3m' : '1m',
    dataOrigin: e.dataOrigin === 'simulado' ? 'simulado' : 'real',
    sourceLabel: typeof e.sourceLabel === 'string' ? e.sourceLabel.slice(0, 40) : '',
    closedCandleTimeUtc:
      typeof e.closedCandleTimeUtc === 'string' ? e.closedCandleTimeUtc.slice(0, 32) : null,
    closedPrice:
      typeof e.closedPrice === 'number' && Number.isFinite(e.closedPrice)
        ? Number(e.closedPrice.toFixed(2))
        : null,
    alertState: typeof e.alertState === 'string' ? e.alertState.slice(0, 16) : 'WATCH',
    filters: {
      session: typeof filtersRaw.session === 'string' ? filtersRaw.session.slice(0, 40) : '',
      sessionOk: Boolean(filtersRaw.sessionOk),
      htfBlocked: Boolean(filtersRaw.htfBlocked),
      htfReason:
        typeof filtersRaw.htfReason === 'string' ? filtersRaw.htfReason.slice(0, 140) : null,
      inducement:
        typeof filtersRaw.inducement === 'string' ? filtersRaw.inducement.slice(0, 60) : 'Ninguno',
      triggerKind:
        typeof filtersRaw.triggerKind === 'string' ? filtersRaw.triggerKind.slice(0, 40) : 'Ninguno',
      triggerDirection:
        typeof filtersRaw.triggerDirection === 'string'
          ? filtersRaw.triggerDirection.slice(0, 16)
          : 'none',
      triggerConfirmed: Boolean(filtersRaw.triggerConfirmed),
    },
    outcome: typeof e.outcome === 'string' ? e.outcome.slice(0, 24) : 'espera',
    reason: typeof e.reason === 'string' ? e.reason.slice(0, 260) : '',
    aiVerdict: typeof e.aiVerdict === 'string' ? e.aiVerdict.slice(0, 24) : null,
    aiSummaryShort:
      typeof e.aiSummaryShort === 'string' ? e.aiSummaryShort.slice(0, 320) : null,
    orderBookTriggered: Boolean(e.orderBookTriggered),
    orderBookStatus:
      e.orderBookStatus === 'ok' || e.orderBookStatus === 'error' ? e.orderBookStatus : 'omitido',
  };

  watcherTelemetryHistory = [sanitized, ...watcherTelemetryHistory].slice(0, MAX_WATCHER_TELEMETRY);
  res.json({ ok: true, latest: sanitized, count: watcherTelemetryHistory.length });
});

const WATCHER_AI_SYSTEM_INSTRUCTION = `Eres el filtro ejecutivo de IA del vigía automático de Meridian SMC (operativa exclusiva en BTC).
Recibes únicamente un JSON compacto con el estado Kairos, niveles AH/AL/AML/D.O, inducement, gatillo confirmado (Cierre de Vela / Cierre de Zona / Transición), RSI, volumen relativo, etiquetas secundarias de ictContext.ts y, cuando está disponible, el resumen opcional libroOrdenesBtc (fuente Futuros/Spot, spread, imbalance ±0.5%/±1%, muralla más cercana arriba/abajo y delta 1m/5m), sin ticks crudos ni secretos.
Tu tarea es auditar la coherencia de la señal antes de publicarla en Discord y responder estrictamente en JSON válido en español:
- "verdict": exactamente uno de "Confirmar", "Observar" o "Descartar".
  - "Confirmar": confluencia limpia entre respaldo M5, ausencia de bloqueo HTF, gatillo confirmado, volumen/RSI coherentes y sin señales fuertes de trampa.
  - "Observar": señal técnicamente válida pero con reservas (ej. ventana macro de precaución, volumen justo, contra-rango Premium/Discount o falta de confirmación extra).
  - "Descartar": contradicción clara (ej. whipsaw severo, bloqueo HTF implícito, sobreextensión extrema con divergencia en contra o contexto de baja calidad).
- "summaryLines": entre 3 y 5 líneas cortas, accionables y directas (máx. 120 caracteres por línea) listas para enviar a Discord.
- "reason": 1 oración concisa justificando el dictamen.`;

app.post('/api/watcher/ai', async (req: Request, res: Response) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey.trim() === '' || apiKey === 'MY_GEMINI_API_KEY') {
    res.status(503).json({
      error:
        'GEMINI_API_KEY no está configurada en el servidor. Configurala en Settings > Secrets para activar el análisis IA del vigía.',
    });
    return;
  }

  const payload = req.body?.payload;
  if (!payload || typeof payload !== 'object') {
    res.status(400).json({ error: 'Falta el payload compacto de la señal BTC.' });
    return;
  }

  const serialized = JSON.stringify(payload, null, 2).slice(0, 6000);
  const userPrompt = `Evalúa esta señal confirmada de BTC para el vigía automático y devuelve dictamen (Confirmar / Observar / Descartar), resumen ejecutivo en 3-5 líneas y motivo breve:\n\n\`\`\`json\n${serialized}\n\`\`\``;

  let lastError: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: WATCHER_AI_SYSTEM_INSTRUCTION,
        input: userPrompt,
        store: false,
        generation_config: {
          max_output_tokens: 2048,
          thinking_level: 'low',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              verdict: {
                type: 'string',
                enum: ['Confirmar', 'Observar', 'Descartar'],
              },
              summaryLines: {
                type: 'array',
                items: { type: 'string' },
              },
              reason: { type: 'string' },
            },
            required: ['verdict', 'summaryLines', 'reason'],
          },
        },
      });

      const raw = interaction.output_text?.trim();
      if (!raw) {
        res.status(502).json({ error: 'El modelo no devolvió dictamen estructurado para el vigía.' });
        return;
      }

      const parsed = JSON.parse(raw) as {
        verdict?: string;
        summaryLines?: unknown[];
        reason?: string;
      };

      const validVerdicts = new Set(['Confirmar', 'Observar', 'Descartar']);
      const verdict =
        typeof parsed.verdict === 'string' && validVerdicts.has(parsed.verdict)
          ? parsed.verdict
          : 'Observar';

      const summaryLines = (Array.isArray(parsed.summaryLines) ? parsed.summaryLines : [])
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((line) => line.trim().slice(0, 160))
        .slice(0, 5);

      const reason =
        typeof parsed.reason === 'string' && parsed.reason.trim()
          ? parsed.reason.trim().slice(0, 260)
          : `Dictamen ${verdict} generado por IA.`;

      res.json({
        verdict,
        summaryLines,
        summaryText: summaryLines.join('\n'),
        reason,
        model: 'gemini-helium',
        generatedAt: new Date().toISOString(),
      });
      return;
    } catch (err) {
      lastError = err;
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 600));
      }
    }
  }

  const message = lastError instanceof Error ? lastError.message : 'Error al consultar Gemini';
  const lower = message.toLowerCase();
  if (lower.includes('429') || lower.includes('resource_exhausted') || lower.includes('quota')) {
    res.status(429).json({
      error:
        'Se alcanzó el límite de cuota de Gemini API. Verificá tu plan o clave en Settings > Secrets.',
    });
    return;
  }
  if (lower.includes('403') || lower.includes('api_key_invalid') || lower.includes('permission')) {
    res.status(403).json({
      error:
        'La clave GEMINI_API_KEY no es válida o no tiene permisos. Revisala en Settings > Secrets.',
    });
    return;
  }

  res.status(502).json({
    error: `Error al analizar la señal BTC con Gemini: ${message.slice(0, 220)}`,
  });
});

app.post('/api/discord', async (req: Request, res: Response) => {
  const clientWebhook = typeof req.body?.webhookUrl === 'string' ? req.body.webhookUrl.trim() : '';
  const envWebhook = (process.env.DISCORD_WEBHOOK_URL ?? '').trim();
  const targetRaw = clientWebhook || envWebhook;

  if (!targetRaw) {
    res.status(400).json({
      error:
        'Ingresá una Discord Webhook URL en memoria o configurá DISCORD_WEBHOOK_URL en las variables de entorno del servidor.',
    });
    return;
  }

  const validUrl = isValidDiscordWebhook(targetRaw);
  if (!validUrl) {
    res.status(400).json({
      error:
        'Webhook inválido. Solo se permiten URLs HTTPS oficiales de Discord (https://discord.com/api/webhooks/...).',
    });
    return;
  }

  const isAuto = req.body?.auto === true;
  const isSimulated = req.body?.isSimulated === true;
  if (isAuto && isSimulated) {
    res.status(400).json({
      error: 'Envío automático deshabilitado en modo datos simulados. Verificá la conexión en vivo.',
    });
    return;
  }

  const title =
    typeof req.body?.title === 'string' && req.body.title.trim()
      ? req.body.title.trim().slice(0, 200)
      : 'Meridian SMC — Alerta Kairos';
  const report = typeof req.body?.report === 'string' ? req.body.report.trim() : '';
  const summary = typeof req.body?.summary === 'string' ? req.body.summary.trim() : '';
  const sourceLabel =
    typeof req.body?.sourceLabel === 'string' && req.body.sourceLabel.trim()
      ? req.body.sourceLabel.trim().slice(0, 60)
      : '';

  if (!report && !summary) {
    res.status(400).json({ error: 'No hay contenido de informe para enviar.' });
    return;
  }

  const description = (report && summary ? `${summary}\n\n${report}` : report || summary).slice(0, 3900);
  const fields = Array.isArray(req.body?.fields)
    ? req.body.fields
        .slice(0, 8)
        .filter(
          (f: unknown): f is { name: string; value: string; inline?: boolean } =>
            Boolean(f) &&
            typeof f === 'object' &&
            typeof (f as { name?: unknown }).name === 'string' &&
            typeof (f as { value?: unknown }).value === 'string',
        )
        .map((f: { name: string; value: string; inline?: boolean }) => ({
          name: f.name.slice(0, 120),
          value: f.value.slice(0, 500),
          inline: Boolean(f.inline),
        }))
    : [];

  const footerText = sourceLabel
    ? `Meridian SMC · Feed: ${sourceLabel} · Análisis técnico informativo, no asesoría financiera.`
    : 'Meridian SMC · Análisis técnico informativo, no asesoría financiera.';

  const baseEmbed: Record<string, unknown> = {
    title,
    description,
    color: typeof req.body?.color === 'number' ? req.body.color : 0x3b82f6,
    fields,
    footer: { text: footerText },
    timestamp: new Date().toISOString(),
  };

  // Validate optional PNG attachment (only attached for non-simulated feeds)
  let pngBuffer: Buffer | null = null;
  let attachmentError: string | undefined;
  if (req.body?.chartPng) {
    if (isSimulated) {
      attachmentError = 'Adjunto PNG omitido en modo datos simulados.';
    } else {
      const parsedPng = parseValidatedPngDataUrl(req.body.chartPng);
      if (parsedPng.buffer) {
        pngBuffer = parsedPng.buffer;
      } else if (parsedPng.error) {
        attachmentError = parsedPng.error;
        console.warn('[discord] PNG attachment rejected:', parsedPng.error);
      }
    }
  }

  const sendJsonEmbed = async (signal: AbortSignal) => {
    const jsonPayload = {
      username: 'Meridian SMC',
      embeds: [baseEmbed],
    };
    return fetch(validUrl.toString(), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(jsonPayload),
      signal,
    });
  };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12000);
  try {
    let imageAttached = false;
    let discordRes: globalThis.Response;

    if (pngBuffer) {
      const form = new FormData();
      const embedWithImage = {
        ...baseEmbed,
        image: { url: 'attachment://chart.png' },
      };
      form.append(
        'payload_json',
        JSON.stringify({
          username: 'Meridian SMC',
          embeds: [embedWithImage],
        }),
      );
      const blob = new Blob([new Uint8Array(pngBuffer)], { type: 'image/png' });
      form.append('files[0]', blob, 'chart.png');

      discordRes = await fetch(validUrl.toString(), {
        method: 'POST',
        body: form,
        signal: controller.signal,
      });

      if (discordRes.ok) {
        imageAttached = true;
      } else {
        attachmentError = `Discord rechazó el adjunto PNG (HTTP ${discordRes.status}); se envió solo texto.`;
        console.warn('[discord] Multipart attachment failed with HTTP', discordRes.status);
        discordRes = await sendJsonEmbed(controller.signal);
      }
    } else {
      discordRes = await sendJsonEmbed(controller.signal);
    }

    if (!discordRes.ok) {
      res.status(502).json({
        error: `Discord rechazó el envío (HTTP ${discordRes.status}). Verificá que el webhook esté activo.`,
      });
      return;
    }

    res.json({
      ok: true,
      sentAt: new Date().toISOString(),
      imageAttached,
      ...(attachmentError ? { attachmentError } : {}),
    });
  } catch (err) {
    res.status(502).json({
      error: `No se pudo conectar con Discord: ${err instanceof Error ? err.message : 'Error de red'}`,
    });
  } finally {
    clearTimeout(timer);
  }
});

async function startServer() {
  if (!IS_PROD) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian SMC running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
