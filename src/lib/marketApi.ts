import type {
  Candle,
  ConnectionCheckResult,
  DerivSymbol,
  MarketFeedResult,
  OrderBookGrouping,
  OrderBookMarket,
  OrderBookSnapshot,
  OrderBookTriggerSource,
  ServerStatus,
  Timeframe,
  WatcherAiReview,
  WatcherRadarEntry,
  WatcherTelemetrySnapshot,
} from '../types/market';
import { generateSimulatedPair } from './simulatedData';

export interface DualMarketResponse {
  btc: MarketFeedResult;
  dxy: MarketFeedResult;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 8000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(text || `HTTP ${res.status}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

function parseBinanceRows(rows: unknown): Candle[] {
  if (!Array.isArray(rows)) return [];
  const candles: Candle[] = [];
  for (const row of rows) {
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
  return candles.sort((a, b) => a.time - b.time);
}

export async function fetchMarketData(interval: Timeframe, limit = 220): Promise<DualMarketResponse> {
  const fallback = generateSimulatedPair(interval, limit);

  const [btcResult, dxyResult] = await Promise.allSettled([
    fetchJsonWithTimeout<MarketFeedResult>(`/api/market/btc?interval=${encodeURIComponent(interval)}&limit=${limit}`, 9000),
    fetchJsonWithTimeout<MarketFeedResult>(`/api/market/dxy?interval=${encodeURIComponent(interval)}&limit=${limit}`, 9000),
  ]);

  let btc: MarketFeedResult;
  if (btcResult.status === 'fulfilled' && Array.isArray(btcResult.value.candles) && btcResult.value.candles.length >= 20) {
    btc = btcResult.value;
  } else {
    // Try direct browser request to Binance public CORS endpoint before falling back
    try {
      const rows = await fetchJsonWithTimeout<unknown>(
        `https://data-api.binance.vision/api/v3/klines?symbol=BTCUSDT&interval=${encodeURIComponent(interval)}&limit=${limit}`,
        6000,
      );
      const parsed = parseBinanceRows(rows);
      if (parsed.length >= 20) {
        btc = {
          symbol: 'BTCUSDT',
          interval,
          source: 'binance',
          candles: parsed,
          fetchedAt: new Date().toISOString(),
        };
      } else {
        throw new Error('Sin velas suficientes');
      }
    } catch {
      btc = {
        symbol: 'BTCUSDT',
        interval,
        source: 'simulated',
        candles: fallback.btc,
        fetchedAt: new Date().toISOString(),
        notice: 'Red/Binance no disponible — mostrando velas simuladas realistas.',
      };
    }
  }

  let dxy: MarketFeedResult;
  if (dxyResult.status === 'fulfilled' && Array.isArray(dxyResult.value.candles) && dxyResult.value.candles.length >= 10) {
    dxy = dxyResult.value;
  } else {
    // Scale simulated DXY to match live or fallback BTC timestamps for correlation display
    const btcBase = btc.candles;
    const simDxy = fallback.dxy.slice(-btcBase.length).map((c, idx) => ({
      ...c,
      time: btcBase[idx]?.time ?? c.time,
    }));
    dxy = {
      symbol: 'DX-Y.NYB',
      interval,
      source: 'simulated',
      candles: simDxy,
      fetchedAt: new Date().toISOString(),
      notice: 'Feed DXY no disponible — usando serie DX-Y.NYB simulada correlacionada.',
    };
  }

  return { btc, dxy };
}

export async function fetchServerStatus(): Promise<ServerStatus> {
  try {
    return await fetchJsonWithTimeout<ServerStatus>('/api/status', 4000);
  } catch {
    return { geminiConfigured: false, discordEnvConfigured: false };
  }
}

export interface MtfMarketResponse {
  symbol: DerivSymbol;
  execInterval: '1m' | '3m';
  m5: MarketFeedResult;
  exec: MarketFeedResult;
}

const DEFAULT_BASE_PRICES: Record<DerivSymbol, number> = {
  cryBTCUSD: 94200,
  cryETHUSD: 3350,
  R_100: 2150,
  R_75: 184500,
  R_50: 412.5,
  '1HZ100V': 1420,
};

async function fetchSingleDerivOrFallback(
  symbol: DerivSymbol,
  interval: '1m' | '3m' | '5m',
  limit: number,
  appId?: string,
): Promise<MarketFeedResult> {
  try {
    const cleanAppId = appId && /^\d{1,8}$/.test(appId.trim()) ? `&appId=${encodeURIComponent(appId.trim())}` : '';
    const derivData = await fetchJsonWithTimeout<MarketFeedResult>(
      `/api/market/deriv?symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}${cleanAppId}`,
      8000,
    );
    if (Array.isArray(derivData.candles) && derivData.candles.length >= 20) {
      return derivData;
    }
  } catch {
    // Fall through to Binance (for crypto BTC/ETH) or realistic simulation
  }

  if (symbol === 'cryBTCUSD' || symbol === 'cryETHUSD') {
    const binanceSym = symbol === 'cryBTCUSD' ? 'BTCUSDT' : 'ETHUSDT';
    try {
      const rows = await fetchJsonWithTimeout<unknown>(
        `https://data-api.binance.vision/api/v3/klines?symbol=${binanceSym}&interval=${interval}&limit=${limit}`,
        6000,
      );
      const parsed = parseBinanceRows(rows);
      if (parsed.length >= 20) {
        return {
          symbol: binanceSym,
          interval,
          source: 'binance',
          volumeIsProxy: false,
          candles: parsed,
          fetchedAt: new Date().toISOString(),
          notice: 'Deriv WS no disponible — usando volumen real de Binance como respaldo.',
        };
      }
    } catch {
      // Fall through to simulated
    }
  }

  const basePrice = DEFAULT_BASE_PRICES[symbol] ?? 1000;
  const sim = generateSimulatedPair(interval, limit, basePrice);
  return {
    symbol,
    interval,
    source: 'simulated',
    volumeIsProxy: true,
    candles: sim.btc,
    fetchedAt: new Date().toISOString(),
    notice: `Feed ${symbol} (${interval.toUpperCase()}) no disponible — usando serie simulada realista.`,
  };
}

export async function fetchMtfData(
  symbol: DerivSymbol = 'cryBTCUSD',
  execInterval: '1m' | '3m' = '1m',
  limit = 260,
  appId?: string,
): Promise<MtfMarketResponse> {
  const [m5, exec] = await Promise.all([
    fetchSingleDerivOrFallback(symbol, '5m', limit, appId),
    fetchSingleDerivOrFallback(symbol, execInterval, limit, appId),
  ]);
  return { symbol, execInterval, m5, exec };
}

export async function requestAiAnalysis(
  context: Record<string, unknown>,
  note?: string,
  mode: 'standard' | 'mtf' = 'standard',
): Promise<{ report: string; model: string; generatedAt: string }> {
  const res = await fetch('/api/analysis', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ context, note, mode }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    report?: string;
    model?: string;
    generatedAt?: string;
    error?: string;
  };

  if (!res.ok || !data.report) {
    throw new Error(data.error || `Error del servidor (HTTP ${res.status})`);
  }

  return {
    report: data.report,
    model: data.model || 'gemini-helium',
    generatedAt: data.generatedAt || new Date().toISOString(),
  };
}

export async function requestWatcherAiReview(
  payload: Record<string, unknown>,
  meta: {
    pair: string;
    execTf: '1m' | '3m';
    direction: 'long' | 'short' | 'none';
    closedCandleTime: number;
  },
): Promise<WatcherAiReview> {
  const res = await fetch('/api/watcher/ai', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ payload }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    verdict?: 'Confirmar' | 'Observar' | 'Descartar';
    summaryLines?: string[];
    summaryText?: string;
    reason?: string;
    model?: string;
    generatedAt?: string;
    error?: string;
  };

  if (!res.ok || !data.verdict) {
    throw new Error(data.error || `Error del analizador IA del vigía (HTTP ${res.status})`);
  }

  const lines = Array.isArray(data.summaryLines)
    ? data.summaryLines.filter((l) => typeof l === 'string' && l.trim()).slice(0, 5)
    : [];
  const summaryText =
    typeof data.summaryText === 'string' && data.summaryText.trim()
      ? data.summaryText.trim()
      : lines.join('\n');

  return {
    verdict: data.verdict,
    summaryLines: lines,
    summaryText,
    reason: typeof data.reason === 'string' ? data.reason : '',
    model: data.model || 'gemini-helium',
    generatedAt: data.generatedAt || new Date().toISOString(),
    pair: meta.pair,
    execTf: meta.execTf,
    direction: meta.direction,
    closedCandleTime: meta.closedCandleTime,
  };
}

export async function sendDiscordWebhook(payload: {
  webhookUrl?: string;
  title: string;
  report?: string;
  summary?: string;
  color?: number;
  fields?: Array<{ name: string; value: string; inline?: boolean }>;
  chartPng?: string;
  auto?: boolean;
  isSimulated?: boolean;
  sourceLabel?: string;
}): Promise<{ ok: boolean; sentAt: string; imageAttached: boolean; attachmentError?: string }> {
  const res = await fetch('/api/discord', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });

  const data = (await res.json().catch(() => ({}))) as {
    ok?: boolean;
    sentAt?: string;
    imageAttached?: boolean;
    attachmentError?: string;
    error?: string;
  };

  if (!res.ok || !data.ok) {
    throw new Error(data.error || `No se pudo enviar a Discord (HTTP ${res.status})`);
  }

  return {
    ok: true,
    sentAt: data.sentAt || new Date().toISOString(),
    imageAttached: Boolean(data.imageAttached),
    attachmentError: data.attachmentError,
  };
}

export async function testApiConnection(payload: {
  service: 'deriv' | 'market_backup' | 'ai';
  symbol?: DerivSymbol;
  interval?: '1m' | '3m' | '5m';
  appId?: string;
  token?: string;
}): Promise<ConnectionCheckResult> {
  const res = await fetch('/api/connections/test', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => null)) as ConnectionCheckResult | null;
  if (!data || !data.status) {
    return {
      service: payload.service,
      status: 'error',
      detail: `Respuesta inválida del servidor (HTTP ${res.status}).`,
      checkedAt: new Date().toISOString(),
    };
  }
  return data;
}

export async function fetchBtcOrderBook(params: {
  market: OrderBookMarket;
  group: OrderBookGrouping;
  cacheMs: number;
  triggerSource?: OrderBookTriggerSource;
  triggerReason?: string;
}): Promise<OrderBookSnapshot> {
  const qs = new URLSearchParams({
    market: params.market,
    group: String(params.group),
    cacheMs: String(params.cacheMs),
    source: params.triggerSource ?? 'manual',
  });
  if (params.triggerReason?.trim()) {
    qs.set('reason', params.triggerReason.trim().slice(0, 120));
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(`/api/orderbook/btc?${qs.toString()}`, { signal: controller.signal });
    const data = (await res.json().catch(() => null)) as
      | (OrderBookSnapshot & { error?: string })
      | { error?: string }
      | null;
    if (!res.ok || !data || !('bids' in data)) {
      const msg =
        data && 'error' in data && typeof data.error === 'string'
          ? data.error
          : `Libro BTC sin conexión (HTTP ${res.status}).`;
      throw new Error(msg);
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

export async function postWatcherTelemetry(entry: WatcherRadarEntry): Promise<void> {
  try {
    await fetch('/api/watcher/telemetry', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entry }),
    });
  } catch {
    // Non-blocking telemetry: never interfere with watcher alerts
  }
}

export async function fetchWatcherTelemetry(): Promise<WatcherTelemetrySnapshot> {
  try {
    const res = await fetch('/api/watcher/telemetry');
    if (!res.ok) return { latest: null, history: [] };
    const data = (await res.json()) as Partial<WatcherTelemetrySnapshot>;
    return {
      latest: data.latest ?? null,
      history: Array.isArray(data.history) ? data.history : [],
    };
  } catch {
    return { latest: null, history: [] };
  }
}
