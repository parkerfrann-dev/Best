/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, RefreshCw, Sparkles } from 'lucide-react';
import type {
  AppView,
  BacktestMode,
  BacktestSessionFilter,
  Candle,
  ChartOverlays,
  DerivSymbol,
  IctFilterFlags,
  KairosAlertLogEntry,
  MarketFeedResult,
  OrderBookGrouping,
  OrderBookMarket,
  OrderBookSnapshot,
  PngAlertPolicy,
  ServerStatus,
  Timeframe,
  WatcherAiFallback,
  WatcherAiReview,
  WatcherRadarEntry,
  WatcherStatusSnapshot,
} from './types/market';
import {
  fetchBtcOrderBook,
  fetchMarketData,
  fetchMtfData,
  fetchServerStatus,
  fetchWatcherTelemetry,
  postWatcherTelemetry,
  requestWatcherAiReview,
  sendDiscordWebhook,
} from './lib/marketApi';
import { computeDxyMacroFilter, runSmcAnalysis } from './lib/smc';
import {
  computeMtfVerdict,
  computeQuantitativeOverlay,
  evaluateZonesConfirmation,
} from './lib/indicators';
import { computeKairosLevels, runKairosAnalysis } from './lib/kairos';
import { computeIctContext } from './lib/ictContext';
import {
  formatKairosDiscordAlert,
  isBtcWatcherPair,
  isValidWatcherConfirmation,
  isWatcherFeedFresh,
  markKairosAlertSent,
  shouldEmitKairosAlert,
  type AlertDedupState,
} from './lib/kairosAlerts';
import { DEFAULT_ICT_FILTERS, runKairosBacktest } from './lib/backtest';
import { formatRemaining, getActiveUtcSession } from './lib/sessions';
import { buildDiscordSummary, buildWatcherAiPayload, formatPrice } from './lib/discordFormatter';
import { renderChartSnapshotPng, type ChartSnapshotResult } from './lib/chartSnapshot';
import { BtcChart } from './components/BtcChart';
import { DxyChart } from './components/DxyChart';
import { SessionBar } from './components/SessionBar';
import { MtfSniperPanel } from './components/MtfSniperPanel';
import { OrderBookPanel } from './components/OrderBookPanel';
import type { MtfChartCardHandle } from './components/MtfChartCard';
import { BacktestPanel } from './components/BacktestPanel';
import { AiDiscordPanel } from './components/AiDiscordPanel';
import { ApiConfigPanel } from './components/ApiConfigPanel';
import { PythonExportPanel } from './components/PythonExportPanel';

const TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];
const NAV_ITEMS: Array<{ id: AppView; label: string }> = [
  { id: 'terminal', label: 'Terminal' },
  { id: 'mtf', label: 'M5 / M1' },
  { id: 'orderbook', label: 'Libro BTC' },
  { id: 'backtest', label: 'Backtest' },
  { id: 'ai', label: 'Analista IA' },
  { id: 'apis', label: 'APIs' },
  { id: 'export', label: 'Exportar' },
];

const EMPTY_CANDLES: Candle[] = [];

export default function App() {
  const [view, setView] = useState<AppView>('terminal');
  const [timeframe, setTimeframe] = useState<Timeframe>('15m');
  const [btcFeed, setBtcFeed] = useState<MarketFeedResult | null>(null);
  const [dxyFeed, setDxyFeed] = useState<MarketFeedResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [serverStatus, setServerStatus] = useState<ServerStatus>({
    geminiConfigured: false,
    discordEnvConfigured: false,
  });

  const [overlays, setOverlays] = useState<ChartOverlays>({
    eqhl: true,
    fvg: true,
    ob: true,
    structure: true,
    kairos: true,
  });

  // Backtest Kairos configuration
  const [backtestMode, setBacktestMode] = useState<BacktestMode>('CANDLE_CLOSE');
  const [backtestDataset, setBacktestDataset] = useState<'terminal' | 'deriv_exec' | 'deriv_m5'>('deriv_exec');
  const [rr, setRr] = useState(5);
  const [entryMode, setEntryMode] = useState<'midpoint' | 'edge'>('midpoint');
  const [trendOnly, setTrendOnly] = useState(false);
  const [sessionFilter, setSessionFilter] = useState<BacktestSessionFilter>('all');
  const [blockOnMayorInducement, setBlockOnMayorInducement] = useState(true);
  const [requirePullbackTiming, setRequirePullbackTiming] = useState(false);
  const [requireVolOrRsi, setRequireVolOrRsi] = useState(false);
  const [ictFilters, setIctFilters] = useState<IctFilterFlags>(DEFAULT_ICT_FILTERS);

  // Live UTC session clock
  const [session, setSession] = useState(() => getActiveUtcSession());

  // AI, Deriv & Discord in-memory state (never persisted in localStorage)
  const [aiReport, setAiReport] = useState('');
  const [aiModel, setAiModel] = useState('gemini-helium');
  const [aiGeneratedAt, setAiGeneratedAt] = useState<string | null>(null);
  const [aiMode, setAiMode] = useState<'standard' | 'mtf'>('mtf');
  const [discordWebhookUrl, setDiscordWebhookUrl] = useState('');
  const [derivAppId, setDerivAppId] = useState('');
  const [derivToken, setDerivToken] = useState('');
  const [quickCopied, setQuickCopied] = useState(false);

  // M5 (respaldo) / M1-M3 (Deriv motor principal) Sniper state
  const [mtfSymbol, setMtfSymbol] = useState<DerivSymbol>('cryBTCUSD');
  const [execInterval, setExecInterval] = useState<'1m' | '3m'>('1m');
  const [m5Feed, setM5Feed] = useState<MarketFeedResult | null>(null);
  const [execFeed, setExecFeed] = useState<MarketFeedResult | null>(null);
  const [mtfLoading, setMtfLoading] = useState(false);

  // Automatic closed-candle Discord alerts (paused by default; in-memory dedup)
  const [autoAlertsEnabled, setAutoAlertsEnabled] = useState(false);
  const [attachChartPng, setAttachChartPng] = useState(true);
  const [pngPolicy, setPngPolicy] = useState<PngAlertPolicy>('ready_caution');
  const [watcherAiFallback, setWatcherAiFallback] = useState<WatcherAiFallback>('block');
  const [lastWatcherAiReview, setLastWatcherAiReview] = useState<WatcherAiReview | null>(null);
  const [watcherStatus, setWatcherStatus] = useState<WatcherStatusSnapshot>({
    state: 'idle',
    message: 'Vigía automático en pausa (solo BTC).',
    updatedAtUtc: null,
  });
  const [alertLog, setAlertLog] = useState<KairosAlertLogEntry[]>([]);
  const [radarHistory, setRadarHistory] = useState<WatcherRadarEntry[]>([]);
  const [sendingTestAlert, setSendingTestAlert] = useState(false);
  const [testAlertFeedback, setTestAlertFeedback] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const dedupRef = useRef<AlertDedupState>({ lastSentByKey: {} });
  const m5ChartRef = useRef<MtfChartCardHandle | null>(null);
  const execChartRef = useRef<MtfChartCardHandle | null>(null);
  const lastSimBlockKeyRef = useRef<string>('');
  const lastRadarKeyRef = useRef<string>('');
  const lastMovementBookKeyRef = useRef<string>('');
  const watcherInFlightRef = useRef<boolean>(false);

  // BTC Order Book state (Futures USDⓈ-M default, real data only — no simulated fallback)
  const [orderBookMarket, setOrderBookMarket] = useState<OrderBookMarket>('futures');
  const [orderBookGroup, setOrderBookGroup] = useState<OrderBookGrouping>(50);
  const [orderBookPollMs, setOrderBookPollMs] = useState<number>(3000);
  const [orderBookIncludeInAi, setOrderBookIncludeInAi] = useState<boolean>(true);
  const [orderBookSnapshot, setOrderBookSnapshot] = useState<OrderBookSnapshot | null>(null);
  const [orderBookError, setOrderBookError] = useState<string | null>(null);
  const [orderBookLoading, setOrderBookLoading] = useState<boolean>(false);

  const loadOrderBook = useCallback(
    async (
      market: OrderBookMarket = orderBookMarket,
      group: OrderBookGrouping = orderBookGroup,
      cacheMs: number = orderBookPollMs > 0 ? orderBookPollMs : 3000,
      triggerSource: 'manual' | 'movement' = 'manual',
      triggerReason?: string,
    ): Promise<OrderBookSnapshot | null> => {
      setOrderBookLoading(true);
      try {
        const snap = await fetchBtcOrderBook({
          market,
          group,
          cacheMs,
          triggerSource,
          triggerReason,
        });
        setOrderBookSnapshot(snap);
        setOrderBookError(null);
        return snap;
      } catch (err) {
        setOrderBookError(
          err instanceof Error ? err.message : 'No se pudo obtener el libro BTC.',
        );
        return null;
      } finally {
        setOrderBookLoading(false);
      }
    },
    [orderBookMarket, orderBookGroup, orderBookPollMs],
  );

  // Hydrate recent watcher radar telemetry from server memory on mount
  useEffect(() => {
    void fetchWatcherTelemetry().then((data) => {
      if (data.history.length > 0) {
        setRadarHistory(data.history);
      }
    });
  }, []);

  // Poll Order Book continuously ONLY while viewing the dedicated "Libro BTC" tab.
  // Outside that tab, the watcher queries it strictly on-demand on movement/candidate events.
  useEffect(() => {
    if (view !== 'orderbook') return;

    const effectiveCache = orderBookPollMs > 0 ? orderBookPollMs : 3000;
    void loadOrderBook(orderBookMarket, orderBookGroup, effectiveCache, 'manual');

    if (orderBookPollMs <= 0) return;
    const id = window.setInterval(() => {
      void loadOrderBook(orderBookMarket, orderBookGroup, orderBookPollMs, 'manual');
    }, orderBookPollMs);
    return () => window.clearInterval(id);
  }, [view, orderBookMarket, orderBookGroup, orderBookPollMs, loadOrderBook]);

  const loadData = useCallback(async (tf: Timeframe) => {
    setLoading(true);
    setLoadError(null);
    try {
      const result = await fetchMarketData(tf, 220);
      setBtcFeed(result.btc);
      setDxyFeed(result.dxy);
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'Error inesperado al actualizar datos de mercado.',
      );
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMtf = useCallback(
    async (symbol: DerivSymbol, execTf: '1m' | '3m', customAppId?: string) => {
      setMtfLoading(true);
      try {
        const res = await fetchMtfData(symbol, execTf, 260, customAppId ?? (derivAppId || undefined));
        setM5Feed(res.m5);
        setExecFeed(res.exec);
      } finally {
        setMtfLoading(false);
      }
    },
    [derivAppId],
  );

  useEffect(() => {
    void loadData(timeframe);
  }, [timeframe, loadData]);

  useEffect(() => {
    void loadMtf(mtfSymbol, execInterval);
  }, [mtfSymbol, execInterval, loadMtf]);

  // Poll Deriv/fallback feeds every 60s when auto-alerts are enabled
  useEffect(() => {
    if (!autoAlertsEnabled) return;
    const intervalId = window.setInterval(() => {
      void loadMtf(mtfSymbol, execInterval);
    }, 60_000);
    return () => window.clearInterval(intervalId);
  }, [autoAlertsEnabled, mtfSymbol, execInterval, loadMtf]);

  useEffect(() => {
    void fetchServerStatus().then(setServerStatus);
  }, []);

  useEffect(() => {
    const id = window.setInterval(() => {
      setSession(getActiveUtcSession());
    }, 1000);
    return () => window.clearInterval(id);
  }, []);

  const btcCandles = btcFeed?.candles ?? EMPTY_CANDLES;
  const dxyCandles = dxyFeed?.candles ?? EMPTY_CANDLES;

  const smc = useMemo(() => runSmcAnalysis(btcCandles), [btcCandles]);
  const terminalKairosLevels = useMemo(
    () => computeKairosLevels(btcCandles, smc),
    [btcCandles, smc],
  );
  const dxyFilter = useMemo(
    () => computeDxyMacroFilter(btcCandles, dxyCandles),
    [btcCandles, dxyCandles],
  );

  // M5 (backup) / M1-M3 (execution) SMC + Volume + RSI + Kairos engines
  const m5Candles = m5Feed?.candles ?? EMPTY_CANDLES;
  const execCandles = execFeed?.candles ?? EMPTY_CANDLES;
  const m5Smc = useMemo(() => runSmcAnalysis(m5Candles), [m5Candles]);
  const execSmc = useMemo(() => runSmcAnalysis(execCandles), [execCandles]);
  const m5Quant = useMemo(() => computeQuantitativeOverlay(m5Candles, m5Smc), [m5Candles, m5Smc]);
  const execQuant = useMemo(() => computeQuantitativeOverlay(execCandles, execSmc), [execCandles, execSmc]);
  const execIctContext = useMemo(
    () =>
      computeIctContext(
        execCandles.length > 25 ? execCandles.slice(0, -1) : execCandles,
        execSmc.fvgs,
      ),
    [execCandles, execSmc.fvgs],
  );

  const activeBtData =
    backtestDataset === 'deriv_exec' && execCandles.length >= 30
      ? {
          candles: execCandles,
          smc: execSmc,
          quant: execQuant,
          label: `${mtfSymbol} · ${execInterval.toUpperCase()}`,
          sourceName:
            execFeed?.source === 'deriv'
              ? 'Deriv en vivo'
              : execFeed?.source === 'binance'
                ? 'Binance respaldo'
                : 'Simulado',
          isSimulated: execFeed?.source === 'simulated',
        }
      : backtestDataset === 'deriv_m5' && m5Candles.length >= 30
        ? {
            candles: m5Candles,
            smc: m5Smc,
            quant: m5Quant,
            label: `${mtfSymbol} · M5`,
            sourceName:
              m5Feed?.source === 'deriv'
                ? 'Deriv en vivo'
                : m5Feed?.source === 'binance'
                  ? 'Binance respaldo'
                  : 'Simulado',
            isSimulated: m5Feed?.source === 'simulated',
          }
        : {
            candles: btcCandles,
            smc,
            quant: computeQuantitativeOverlay(btcCandles, smc),
            label: `BTCUSDT · ${timeframe}`,
            sourceName: btcFeed?.source === 'binance' ? 'Binance en vivo' : 'Simulado',
            isSimulated: btcFeed?.source === 'simulated',
          };

  const mtfZones = useMemo(
    () => [
      ...evaluateZonesConfirmation('M5', m5Candles, m5Smc, m5Quant),
      ...evaluateZonesConfirmation(execInterval === '3m' ? 'M3' : 'M1', execCandles, execSmc, execQuant),
    ],
    [m5Candles, m5Smc, m5Quant, execInterval, execCandles, execSmc, execQuant],
  );
  const mtfVerdict = useMemo(
    () => computeMtfVerdict(m5Smc, execSmc, execQuant, mtfZones),
    [m5Smc, execSmc, execQuant, mtfZones],
  );
  const sessionKey = `${session.id}|${session.isKillzone}`;
  const kairos = useMemo(
    () =>
      runKairosAnalysis({
        mapCandles: m5Candles,
        execCandles,
        mapSmc: m5Smc,
        execSmc,
        execQuant,
        session,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [m5Candles, execCandles, m5Smc, execSmc, execQuant, sessionKey],
  );

  const backtestPair = backtestDataset === 'terminal' ? 'BTCUSDT' : mtfSymbol;
  const backtestTfLabel =
    backtestDataset === 'deriv_exec'
      ? `Deriv ${execInterval.toUpperCase()} (respaldo M5)`
      : backtestDataset === 'deriv_m5'
        ? 'Respaldo M5'
        : `Terminal ${timeframe}`;

  const backtest = useMemo(
    () =>
      runKairosBacktest(
        activeBtData.candles,
        activeBtData.smc.fvgs,
        activeBtData.smc.structure,
        activeBtData.smc.atr,
        {
          mode: backtestMode,
          rr,
          entryMode,
          trendOnly,
          sessionFilter,
          blockOnMayorInducement,
          requirePullbackTiming,
          requireVolOrRsi,
          ictFilters,
        },
        activeBtData.quant,
        {
          pair: backtestPair,
          timeframeLabel: backtestTfLabel,
          feedSource: activeBtData.sourceName,
          isSimulated: activeBtData.isSimulated,
          kairos: backtestDataset === 'terminal' ? undefined : kairos,
          quant: activeBtData.quant,
        },
      ),
    [
      activeBtData.candles,
      activeBtData.smc.fvgs,
      activeBtData.smc.structure,
      activeBtData.smc.atr,
      activeBtData.quant,
      activeBtData.sourceName,
      activeBtData.isSimulated,
      backtestDataset,
      backtestPair,
      backtestTfLabel,
      kairos,
      backtestMode,
      rr,
      entryMode,
      trendOnly,
      sessionFilter,
      blockOnMayorInducement,
      requirePullbackTiming,
      requireVolOrRsi,
      ictFilters,
    ],
  );

  const mtfM5SourceLabel =
    m5Feed?.source === 'deriv'
      ? 'Deriv en vivo'
      : m5Feed?.source === 'binance'
        ? 'Binance respaldo'
        : 'SIMULADO';
  const mtfExecSourceLabel =
    execFeed?.source === 'deriv'
      ? 'Deriv en vivo'
      : execFeed?.source === 'binance'
        ? 'Binance respaldo'
        : 'SIMULADO';
  const isMtfSimulated =
    !execFeed || !m5Feed || execFeed.source === 'simulated' || m5Feed.source === 'simulated';

  const captureActiveChartPng = useCallback((): ChartSnapshotResult => {
    if (isMtfSimulated) {
      return { png: null };
    }
    try {
      if (execChartRef.current) {
        const res = execChartRef.current.capturePng();
        if (res.png) return res;
      }
      if (m5ChartRef.current) {
        const res = m5ChartRef.current.capturePng();
        if (res.png) return res;
      }
      const useExec = execCandles.length >= 5;
      const targetCandles = useExec ? execCandles : m5Candles;
      const targetSmc = useExec ? execSmc : m5Smc;
      const targetQuant = useExec ? execQuant : m5Quant;
      const targetTf = useExec ? execInterval.toUpperCase() : 'M5';
      const targetSource = useExec ? mtfExecSourceLabel : mtfM5SourceLabel;
      return renderChartSnapshotPng({
        title: `${mtfSymbol} · ${targetTf} (respaldo M5) — [${kairos.alertState}]`,
        subtitle: `${targetSource} · Sesión ${session.shortName} · RSI ${targetQuant.currentRsi.toFixed(1)} · RVOL ${targetQuant.currentRvol.toFixed(2)}x · Gatillo: ${kairos.trigger.confirmed ? kairos.trigger.kind : 'Ninguno'}`,
        candles: targetCandles,
        smc: targetSmc,
        quant: targetQuant,
        kairosLevels: kairos.levels,
      });
    } catch (err) {
      return {
        png: null,
        error: err instanceof Error ? err.message : 'Fallo al generar captura PNG.',
      };
    }
  }, [
    isMtfSimulated,
    execCandles,
    m5Candles,
    execSmc,
    m5Smc,
    execQuant,
    m5Quant,
    execInterval,
    mtfSymbol,
    mtfExecSourceLabel,
    mtfM5SourceLabel,
    kairos.alertState,
    kairos.trigger.confirmed,
    kairos.trigger.kind,
    kairos.levels,
    session.shortName,
  ]);

  const captureActiveChartPngRef = useRef(captureActiveChartPng);
  useEffect(() => {
    captureActiveChartPngRef.current = captureActiveChartPng;
  }, [captureActiveChartPng]);

  const updateWatcherStatus = useCallback(
    (state: WatcherStatusSnapshot['state'], message: string, updatedAtUtc: string) => {
      setWatcherStatus((prev) =>
        prev.state === state && prev.message === message
          ? prev
          : { state, message, updatedAtUtc },
      );
    },
    [],
  );

  // Automatic Discord dispatcher strictly on closed candles with cooldown + anti-dup + live-feed guard
  const pushLog = useCallback((entry: KairosAlertLogEntry) => {
    setAlertLog((prev) => [entry, ...prev].slice(0, 20));
  }, []);

  const recordRadarEntry = useCallback(
    (entry: WatcherRadarEntry, force = false) => {
      const dedupKey = `${entry.pair}|${entry.execTf}|${entry.closedCandleTimeUtc ?? 'none'}|${entry.outcome}|${entry.reason}`;
      if (!force && lastRadarKeyRef.current === dedupKey) return;
      lastRadarKeyRef.current = dedupKey;
      setRadarHistory((prev) => [entry, ...prev].slice(0, 25));
      void postWatcherTelemetry(entry);
    },
    [],
  );

  useEffect(() => {
    const stamp = new Date().toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'UTC',
    });

    const lastClosedPrice =
      execCandles.length >= 2
        ? execCandles[execCandles.length - 2].close
        : execCandles.length === 1
          ? execCandles[0].close
          : null;
    const closedCandleTimeUtc = kairos.lastClosedCandleTime
      ? new Date(kairos.lastClosedCandleTime * 1000).toISOString()
      : null;
    const radarFilters = {
      session: `${session.shortName}${session.isKillzone ? ' (KZ)' : ''}`,
      sessionOk: session.isKillzone,
      htfBlocked: kairos.htfBlocked,
      htfReason: kairos.htfBlockReason,
      inducement: kairos.dominantInducementTier,
      triggerKind: kairos.trigger.kind,
      triggerDirection: kairos.trigger.direction,
      triggerConfirmed: kairos.trigger.confirmed,
    };

    const makeRadar = (
      outcome: WatcherRadarEntry['outcome'],
      reason: string,
      opts?: {
        aiVerdict?: WatcherRadarEntry['aiVerdict'];
        aiSummaryShort?: string | null;
        orderBookTriggered?: boolean;
        orderBookStatus?: WatcherRadarEntry['orderBookStatus'];
      },
    ): WatcherRadarEntry => ({
      id: `${Date.now()}-${outcome}`,
      timestampUtc: stamp,
      pair: mtfSymbol,
      execTf: execInterval,
      dataOrigin: isMtfSimulated ? 'simulado' : 'real',
      sourceLabel: mtfExecSourceLabel,
      closedCandleTimeUtc,
      closedPrice: lastClosedPrice,
      alertState: kairos.alertState,
      filters: radarFilters,
      outcome,
      reason,
      aiVerdict: opts?.aiVerdict ?? null,
      aiSummaryShort: opts?.aiSummaryShort ?? null,
      orderBookTriggered: Boolean(opts?.orderBookTriggered),
      orderBookStatus: opts?.orderBookStatus ?? 'omitido',
    });

    if (!autoAlertsEnabled) {
      updateWatcherStatus(
        'idle',
        'Vigía automático en pausa (operativa exclusiva en BTC).',
        stamp,
      );
      if (execCandles.length >= 25 && kairos.lastClosedCandleTime) {
        recordRadarEntry(
          makeRadar('espera', 'Vigía automático en pausa (sin envíos activos).'),
        );
      }
      return;
    }

    if (execCandles.length < 25 || !kairos.lastClosedCandleTime) {
      return;
    }

    // 1. BTC-only scope guard
    if (!isBtcWatcherPair(mtfSymbol)) {
      const reason = `Vigía automático limitado solo a BTC por ahora (${mtfSymbol} ignorado).`;
      updateWatcherStatus('blocked', reason, stamp);
      recordRadarEntry(makeRadar('bloqueada', reason));
      const blockKey = `nonbtc|${mtfSymbol}|${execInterval}|${kairos.lastClosedCandleTime}`;
      if (lastSimBlockKeyRef.current !== blockKey) {
        lastSimBlockKeyRef.current = blockKey;
        pushLog({
          id: `${Date.now()}-nonbtc`,
          timestampUtc: stamp,
          state: kairos.alertState,
          pair: mtfSymbol,
          execTf: execInterval,
          poiKey: `${mtfSymbol}|${execInterval}|nonbtc`,
          status: 'suprimida',
          detail: reason,
          imageAttached: false,
        });
      }
      return;
    }

    // 2. Live non-simulated + freshness guard
    if (isMtfSimulated) {
      const reason = 'Auto-envío bloqueado: el feed activo está en modo datos simulados.';
      updateWatcherStatus('blocked', reason, stamp);
      recordRadarEntry(makeRadar('bloqueada', reason));
      const blockKey = `sim|${mtfSymbol}|${execInterval}|${kairos.lastClosedCandleTime}`;
      if (lastSimBlockKeyRef.current !== blockKey) {
        lastSimBlockKeyRef.current = blockKey;
        pushLog({
          id: `${Date.now()}-sim`,
          timestampUtc: stamp,
          state: kairos.alertState,
          pair: mtfSymbol,
          execTf: execInterval,
          poiKey: `${mtfSymbol}|${execInterval}|sim`,
          status: 'suprimida',
          detail: reason,
          imageAttached: false,
        });
      }
      return;
    }

    const freshness = isWatcherFeedFresh(
      execFeed?.fetchedAt,
      kairos.lastClosedCandleTime,
      execInterval,
    );
    if (!freshness.ok) {
      const reason = `Auto-envío bloqueado: ${freshness.reason}`;
      updateWatcherStatus('blocked', reason, stamp);
      recordRadarEntry(makeRadar('bloqueada', reason));
      const blockKey = `stale|${mtfSymbol}|${execInterval}|${kairos.lastClosedCandleTime}`;
      if (lastSimBlockKeyRef.current !== blockKey) {
        lastSimBlockKeyRef.current = blockKey;
        pushLog({
          id: `${Date.now()}-stale`,
          timestampUtc: stamp,
          state: kairos.alertState,
          pair: mtfSymbol,
          execTf: execInterval,
          poiKey: `${mtfSymbol}|${execInterval}|stale`,
          status: 'suprimida',
          detail: reason,
          imageAttached: false,
        });
      }
      return;
    }

    // On-demand Order Book movement event detector (READY/CAUTION, active sweep/break near zone, or trigger transition)
    const activeSweep = kairos.inducements.find((i) => i.active);
    const hasTriggerTransition = kairos.trigger.kind !== 'Ninguno';
    const isCandidateMovement =
      kairos.alertState === 'READY' ||
      kairos.alertState === 'CAUTION' ||
      Boolean(activeSweep) ||
      hasTriggerTransition;
    const movementReason =
      kairos.alertState === 'READY'
        ? `Señal READY · ${kairos.trigger.kind}`
        : kairos.alertState === 'CAUTION'
          ? `Señal CAUTION · ${kairos.scenario}`
          : activeSweep
            ? `Sweep ${activeSweep.tier}: ${activeSweep.label}`
            : `Transición de gatillo: ${kairos.trigger.kind}`;

    // 3. Valid closed-candle confirmation guard (READY, no HTF block, valid trigger)
    const confirmation = isValidWatcherConfirmation(kairos);
    if (!confirmation.ok) {
      // If a non-READY movement candidate happened (CAUTION / active sweep / trigger transition),
      // trigger one cached on-demand Order Book read for microstructure context without sending Discord.
      const moveKey = `${mtfSymbol}|${execInterval}|${kairos.lastClosedCandleTime}|${movementReason}`;
      if (
        isCandidateMovement &&
        orderBookIncludeInAi &&
        lastMovementBookKeyRef.current !== moveKey
      ) {
        lastMovementBookKeyRef.current = moveKey;
        void loadOrderBook(orderBookMarket, orderBookGroup, 4000, 'movement', movementReason).then(
          (snap) => {
            recordRadarEntry(
              makeRadar(
                'espera',
                `Movimiento detectado (${movementReason}) — ${confirmation.reason}`,
                {
                  orderBookTriggered: true,
                  orderBookStatus: snap ? 'ok' : 'error',
                },
              ),
              true,
            );
          },
        );
      } else {
        updateWatcherStatus(
          'idle',
          `Vigía activo en ${mtfSymbol} · Esperando confirmación (${confirmation.reason})`,
          stamp,
        );
        recordRadarEntry(makeRadar('espera', confirmation.reason));
      }
      return;
    }

    const baseFormatted = formatKairosDiscordAlert({
      pair: mtfSymbol,
      execInterval,
      session,
      kairos,
      execQuant,
      sourceLabel: mtfExecSourceLabel,
    });

    const decision = shouldEmitKairosAlert(
      dedupRef.current,
      baseFormatted.poiKey,
      kairos.alertState,
      kairos.lastClosedCandleTime,
    );
    if (!decision.emit || watcherInFlightRef.current) {
      recordRadarEntry(makeRadar('espera', decision.reason));
      return;
    }

    markKairosAlertSent(
      dedupRef.current,
      baseFormatted.poiKey,
      kairos.alertState,
      kairos.lastClosedCandleTime,
      kairos.trigger.poiId,
    );
    watcherInFlightRef.current = true;

    updateWatcherStatus(
      'analyzing',
      `Confirmación ${kairos.trigger.kind} (${kairos.trigger.direction}) · Evaluando libro BTC e IA…`,
      stamp,
    );

    const dispatchToDiscord = async (
      aiReviewSnippet:
        | { verdict: 'Confirmar' | 'Observar' | 'Descartar'; summaryText: string }
        | { noAiNotice: string },
      aiVerdictLabel: 'Confirmar' | 'Observar' | 'Descartar' | 'Sin resumen IA',
      logDetailPrefix: string,
    ) => {
      const formattedWithAi = formatKairosDiscordAlert({
        pair: mtfSymbol,
        execInterval,
        session,
        kairos,
        execQuant,
        sourceLabel: mtfExecSourceLabel,
        aiReview: aiReviewSnippet,
      });

      let chartPng: string | undefined;
      let captureWarning: string | undefined;
      const shouldAttachForState =
        attachChartPng &&
        (pngPolicy === 'all' || kairos.alertState === 'READY' || kairos.alertState === 'CAUTION');
      if (shouldAttachForState) {
        const snap = captureActiveChartPngRef.current();
        if (snap.png) {
          chartPng = snap.png;
        } else if (snap.error) {
          captureWarning = snap.error;
        }
      }

      const res = await sendDiscordWebhook({
        webhookUrl: discordWebhookUrl.trim() || undefined,
        title: formattedWithAi.title,
        summary: formattedWithAi.text,
        color: formattedWithAi.color,
        fields: formattedWithAi.fields,
        chartPng,
        auto: true,
        isSimulated: false,
        sourceLabel: mtfExecSourceLabel,
      });

      const extra = captureWarning
        ? ` (sin PNG: ${captureWarning})`
        : res.attachmentError
          ? ` (sin PNG: ${res.attachmentError})`
          : '';
      setWatcherStatus({
        state: 'sent',
        message: `Enviada a Discord (${aiVerdictLabel})${res.imageAttached ? ' + PNG' : ' (solo texto/embed)'}.`,
        updatedAtUtc: stamp,
      });
      pushLog({
        id: `${Date.now()}-ok`,
        timestampUtc: stamp,
        state: kairos.alertState,
        pair: mtfSymbol,
        execTf: execInterval,
        poiKey: formattedWithAi.poiKey,
        status: 'enviada',
        detail: `${logDetailPrefix}${extra}`,
        imageAttached: res.imageAttached,
        aiVerdict: aiVerdictLabel,
      });
    };

    void (async () => {
      // On-demand Order Book read (short 4s cache TTL) ONLY for this confirmed movement event.
      // Never blocks AI review or Discord dispatch if it fails or times out.
      let orderBookForAi: OrderBookSnapshot['summary'] | null = null;
      let orderBookStatus: WatcherRadarEntry['orderBookStatus'] = 'omitido';
      const orderBookTriggered = orderBookIncludeInAi;
      if (orderBookIncludeInAi) {
        const obSnap = await loadOrderBook(
          orderBookMarket,
          orderBookGroup,
          4000,
          'movement',
          movementReason,
        );
        if (obSnap) {
          orderBookForAi = obSnap.summary;
          orderBookStatus = 'ok';
        } else {
          orderBookStatus = 'error';
        }
      }

      const aiPayload = buildWatcherAiPayload({
        pair: mtfSymbol,
        execInterval,
        sourceLabel: mtfExecSourceLabel,
        session,
        kairos,
        execQuant,
        m5Bias: m5Smc.bias,
        ictContext: execIctContext,
        lastPrice: lastClosedPrice ?? 0,
        orderBook: orderBookForAi,
      });

      try {
        const review = await requestWatcherAiReview(aiPayload, {
          pair: mtfSymbol,
          execTf: execInterval,
          direction: kairos.trigger.direction,
          closedCandleTime: kairos.lastClosedCandleTime!,
        });
        setLastWatcherAiReview(review);

        if (review.verdict === 'Descartar') {
          const reason = `Descartada por IA: ${review.reason || 'sin detalle.'}`;
          setWatcherStatus({ state: 'discarded', message: reason, updatedAtUtc: stamp });
          recordRadarEntry(
            makeRadar('descartada_ia', reason, {
              aiVerdict: 'Descartar',
              aiSummaryShort: review.summaryText || review.reason,
              orderBookTriggered,
              orderBookStatus,
            }),
            true,
          );
          pushLog({
            id: `${Date.now()}-disc`,
            timestampUtc: stamp,
            state: kairos.alertState,
            pair: mtfSymbol,
            execTf: execInterval,
            poiKey: baseFormatted.poiKey,
            status: 'suprimida',
            detail: reason,
            imageAttached: false,
            aiVerdict: 'Descartar',
          });
          return;
        }

        if (review.verdict === 'Observar') {
          const reason = `Dictamen IA Observar: ${review.reason || 'esperando confirmación extra.'}`;
          setWatcherStatus({ state: 'discarded', message: reason, updatedAtUtc: stamp });
          recordRadarEntry(
            makeRadar('observar_ia', reason, {
              aiVerdict: 'Observar',
              aiSummaryShort: review.summaryText || review.reason,
              orderBookTriggered,
              orderBookStatus,
            }),
            true,
          );
          pushLog({
            id: `${Date.now()}-obs`,
            timestampUtc: stamp,
            state: kairos.alertState,
            pair: mtfSymbol,
            execTf: execInterval,
            poiKey: baseFormatted.poiKey,
            status: 'suprimida',
            detail: reason,
            imageAttached: false,
            aiVerdict: 'Observar',
          });
          return;
        }

        await dispatchToDiscord(
          { verdict: review.verdict, summaryText: review.summaryText },
          'Confirmar',
          `IA Confirmar: ${review.reason || decision.reason}`,
        );
        recordRadarEntry(
          makeRadar('enviada', `IA Confirmar: ${review.reason || decision.reason}`, {
            aiVerdict: 'Confirmar',
            aiSummaryShort: review.summaryText || review.reason,
            orderBookTriggered,
            orderBookStatus,
          }),
          true,
        );
      } catch (aiErr) {
        const errMsg =
          aiErr instanceof Error ? aiErr.message : 'No se pudo completar el análisis IA.';
        if (watcherAiFallback === 'send_technical') {
          try {
            const detail = `Fallback técnico (falló IA: ${errMsg.slice(0, 100)})`;
            await dispatchToDiscord(
              { noAiNotice: 'Sin resumen IA (análisis automático no disponible).' },
              'Sin resumen IA',
              detail,
            );
            recordRadarEntry(
              makeRadar('sin_resumen_ia', detail, {
                aiVerdict: 'Sin resumen IA',
                aiSummaryShort: null,
                orderBookTriggered,
                orderBookStatus,
              }),
              true,
            );
          } catch (sendErr) {
            const sendMsg =
              sendErr instanceof Error ? sendErr.message : 'Error al enviar alerta técnica.';
            setWatcherStatus({ state: 'error', message: sendMsg, updatedAtUtc: stamp });
            recordRadarEntry(
              makeRadar('error', sendMsg, {
                aiVerdict: 'Sin resumen IA',
                orderBookTriggered,
                orderBookStatus,
              }),
              true,
            );
            pushLog({
              id: `${Date.now()}-err`,
              timestampUtc: stamp,
              state: kairos.alertState,
              pair: mtfSymbol,
              execTf: execInterval,
              poiKey: baseFormatted.poiKey,
              status: 'error',
              detail: sendMsg,
              imageAttached: false,
              aiVerdict: 'Sin resumen IA',
            });
          }
        } else {
          const detail = `Envío bloqueado (falló IA): ${errMsg}`;
          setWatcherStatus({
            state: 'error',
            message: detail,
            updatedAtUtc: stamp,
          });
          recordRadarEntry(
            makeRadar('error', detail, {
              orderBookTriggered,
              orderBookStatus,
            }),
            true,
          );
          pushLog({
            id: `${Date.now()}-aierr`,
            timestampUtc: stamp,
            state: kairos.alertState,
            pair: mtfSymbol,
            execTf: execInterval,
            poiKey: baseFormatted.poiKey,
            status: 'error',
            detail,
            imageAttached: false,
          });
        }
      } finally {
        watcherInFlightRef.current = false;
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    autoAlertsEnabled,
    watcherAiFallback,
    orderBookIncludeInAi,
    orderBookMarket,
    orderBookGroup,
    isMtfSimulated,
    execFeed?.fetchedAt,
    attachChartPng,
    pngPolicy,
    kairos.lastClosedCandleTime,
    kairos.alertState,
    kairos.htfBlocked,
    kairos.dominantInducementTier,
    kairos.trigger.confirmed,
    kairos.trigger.kind,
    kairos.trigger.direction,
    kairos.trigger.poiId,
    execCandles.length,
    mtfSymbol,
    execInterval,
    mtfExecSourceLabel,
    sessionKey,
    discordWebhookUrl,
    updateWatcherStatus,
    recordRadarEntry,
    loadOrderBook,
    pushLog,
  ]);

  const handleSendTestAlert = useCallback(async () => {
    setSendingTestAlert(true);
    setTestAlertFeedback(null);
    const formatted = formatKairosDiscordAlert({
      pair: mtfSymbol,
      execInterval,
      session,
      kairos,
      execQuant,
      sourceLabel: mtfExecSourceLabel,
      isTest: true,
    });
    const stamp = new Date().toLocaleTimeString('es-ES', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      timeZone: 'UTC',
    });

    let chartPng: string | undefined;
    let captureWarning: string | undefined;
    if (attachChartPng && !isMtfSimulated) {
      const snap = captureActiveChartPng();
      if (snap.png) {
        chartPng = snap.png;
      } else if (snap.error) {
        captureWarning = snap.error;
      }
    }

    try {
      const res = await sendDiscordWebhook({
        webhookUrl: discordWebhookUrl.trim() || undefined,
        title: formatted.title,
        summary: formatted.text,
        color: formatted.color,
        fields: formatted.fields,
        chartPng,
        auto: false,
        isSimulated: isMtfSimulated,
        sourceLabel: mtfExecSourceLabel,
      });
      const notes: string[] = [];
      if (res.imageAttached) notes.push('con captura PNG adjunta');
      if (isMtfSimulated) notes.push('feed simulado (auto-alertas deshabilitadas)');
      else if (captureWarning) notes.push(`sin PNG (${captureWarning})`);
      else if (res.attachmentError) notes.push(`sin PNG (${res.attachmentError})`);

      const detail = `Prueba Kairos enviada${notes.length ? ` — ${notes.join(' · ')}` : ''}.`;
      setTestAlertFeedback({ type: 'ok', text: detail });
      pushLog({
        id: `${Date.now()}-test`,
        timestampUtc: stamp,
        state: kairos.alertState,
        pair: mtfSymbol,
        execTf: execInterval,
        poiKey: formatted.poiKey,
        status: 'prueba',
        detail,
        imageAttached: res.imageAttached,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'No se pudo enviar la prueba a Discord.';
      setTestAlertFeedback({ type: 'error', text: msg });
      pushLog({
        id: `${Date.now()}-test-err`,
        timestampUtc: stamp,
        state: kairos.alertState,
        pair: mtfSymbol,
        execTf: execInterval,
        poiKey: formatted.poiKey,
        status: 'error',
        detail: msg,
        imageAttached: false,
      });
    } finally {
      setSendingTestAlert(false);
    }
  }, [
    mtfSymbol,
    execInterval,
    mtfExecSourceLabel,
    isMtfSimulated,
    attachChartPng,
    captureActiveChartPng,
    session,
    kairos,
    execQuant,
    discordWebhookUrl,
    pushLog,
  ]);

  const lastPrice = btcCandles[btcCandles.length - 1]?.close ?? 0;
  const prevRefPrice =
    btcCandles.length > 20 ? btcCandles[btcCandles.length - 21].close : btcCandles[0]?.open ?? 0;
  const priceChangePct =
    prevRefPrice > 0 ? ((lastPrice - prevRefPrice) / prevRefPrice) * 100 : 0;

  const btcSourceLabel =
    btcFeed?.source === 'binance'
      ? 'Binance en vivo'
      : 'Datos simulados (fallback)';
  const dxySourceLabel =
    dxyFeed?.source === 'yahoo'
      ? 'Yahoo Finance en vivo'
      : 'Serie simulada correlacionada';

  const hasFallbackNotice =
    btcFeed?.source === 'simulated' || dxyFeed?.source === 'simulated';

  const handleToggleOverlay = (key: keyof ChartOverlays) => {
    setOverlays((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleQuickCopyDiscord = async () => {
    const text =
      aiMode === 'mtf'
        ? formatKairosDiscordAlert({
            pair: mtfSymbol,
            execInterval,
            session,
            kairos,
            execQuant,
            sourceLabel: mtfExecSourceLabel,
          }).text
        : buildDiscordSummary({
            timeframe,
            btcPrice: lastPrice,
            session,
            smc,
            dxyFilter,
            backtest,
            aiReport: aiReport || undefined,
            sourceLabel: btcSourceLabel,
          }).text;
    try {
      await navigator.clipboard.writeText(text);
      setQuickCopied(true);
      setTimeout(() => setQuickCopied(false), 1800);
    } catch {
      setView('ai');
    }
  };

  const activeLiquidity = smc.liquidity.slice(0, 4);
  const activeFvgs = smc.fvgs.filter((f) => f.mitigation !== 'mitigated').slice(-4).reverse();
  const activeObs = smc.orderBlocks.filter((o) => !o.mitigated).slice(-3).reverse();

  const biasTextClass =
    smc.bias === 'alcista'
      ? 'text-emerald-400'
      : smc.bias === 'bajista'
        ? 'text-rose-400'
        : 'text-amber-400';

  const dxyAlignClass =
    dxyFilter.alignment === 'confluencia_alcista' || dxyFilter.alignment === 'divergencia_alcista'
      ? 'text-emerald-400'
      : dxyFilter.alignment === 'confluencia_bajista' || dxyFilter.alignment === 'divergencia_bajista'
        ? 'text-rose-400'
        : 'text-slate-300';

  return (
    <div className="min-h-screen flex flex-col bg-[#0B0F17] text-[#E5E9F0]">
      {/* Strict 3-zone Top Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0B0F17]/95 backdrop-blur-md">
        <div className="max-w-[1440px] mx-auto px-4 md:px-6 h-14 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => setView('terminal')}
            className="font-[var(--font-display)] text-lg font-bold tracking-tight text-slate-100 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Meridian SMC
          </button>

          <nav className="hidden sm:flex items-center gap-6" aria-label="Navegación principal">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`text-sm font-medium whitespace-nowrap shrink-0 py-1 border-b-2 transition-colors cursor-pointer ${
                  view === item.id
                    ? 'border-[#3B82F6] text-slate-100'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>

          <button
            type="button"
            onClick={() => {
              void loadData(timeframe);
              void loadMtf(mtfSymbol, execInterval);
            }}
            disabled={loading || mtfLoading}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-65 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || mtfLoading ? 'animate-spin' : ''}`} />
            Actualizar
          </button>
        </div>

        {/* Mobile navigation row */}
        <nav
          className="sm:hidden flex items-center gap-1 px-4 pb-2 overflow-x-auto"
          aria-label="Navegación móvil"
        >
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                view === item.id
                  ? 'bg-slate-800 text-slate-100'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>
      </header>

      <main className="flex-1 w-full max-w-[1440px] mx-auto px-4 md:px-6 py-5 space-y-5">
        {loadError && (
          <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200 flex items-center justify-between gap-4">
            <span>{loadError}</span>
            <button
              type="button"
              onClick={() => void loadData(timeframe)}
              className="underline hover:text-white whitespace-nowrap cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        )}

        {hasFallbackNotice && !loading && view !== 'mtf' && view !== 'export' && (
          <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200 flex flex-wrap items-center justify-between gap-2">
            <span>
              {[btcFeed?.notice, dxyFeed?.notice].filter(Boolean).join(' ')}
            </span>
            <button
              type="button"
              onClick={() => void loadData(timeframe)}
              className="font-medium underline hover:text-white whitespace-nowrap cursor-pointer"
            >
              Reintentar conexión en vivo
            </button>
          </div>
        )}

        {view === 'terminal' && (
          <>
            {/* Workspace Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex flex-wrap items-center gap-3">
                <div
                  className="flex items-center gap-1 p-1 rounded-lg bg-[#111827] border border-slate-800/90"
                  role="group"
                  aria-label="Temporalidad"
                >
                  {TIMEFRAMES.map((tf) => (
                    <button
                      key={tf}
                      type="button"
                      onClick={() => setTimeframe(tf)}
                      className={`px-3 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        timeframe === tf
                          ? 'bg-[#3B82F6] text-white font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      {tf}
                    </button>
                  ))}
                </div>

                <div
                  className="flex flex-wrap items-center gap-1.5"
                  role="group"
                  aria-label="Capas SMC"
                >
                  {(
                    [
                      ['eqhl', 'EQH / EQL'],
                      ['fvg', 'FVG'],
                      ['ob', 'OB'],
                      ['structure', 'BOS / CHoCH'],
                      ['kairos', 'Kairos (AH/DO)'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => handleToggleOverlay(key)}
                      className={`px-2.5 py-1.5 text-xs rounded-md border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        overlays[key]
                          ? 'border-slate-600 bg-slate-800/90 text-slate-100'
                          : 'border-slate-800/80 bg-transparent text-slate-500 hover:text-slate-300'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center gap-2 text-xs text-slate-400 font-mono tabular-nums whitespace-nowrap">
                <span>{session.utcTimeString}</span>
                {btcFeed?.fetchedAt && (
                  <>
                    <span aria-hidden="true">·</span>
                    <span className="font-sans text-slate-500">
                      Actualizado{' '}
                      {new Date(btcFeed.fetchedAt).toLocaleTimeString('es-ES', {
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: 'UTC',
                      })}{' '}
                      UTC
                    </span>
                  </>
                )}
              </div>
            </div>

            {/* 4-column Institutional KPI Strip */}
            <section
              aria-label="Métricas principales"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border border-slate-800/80 bg-[#0E1420] divide-y sm:divide-y-0 sm:divide-x divide-slate-800/70"
            >
              <div className="p-4">
                <p className="text-xs text-slate-400">BTCUSDT · Precio actual</p>
                <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
                  <span className="font-mono text-2xl font-semibold text-slate-100">
                    {lastPrice > 0 ? `$${formatPrice(lastPrice)}` : '—'}
                  </span>
                  <span
                    className={`font-mono text-xs font-medium ${
                      priceChangePct >= 0 ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {priceChangePct >= 0 ? '+' : ''}
                    {priceChangePct.toFixed(2)}%
                  </span>
                </div>
                <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                  ATR(14): ${formatPrice(smc.atr)} · {btcCandles.length} velas
                </p>
              </div>

              <div className="p-4">
                <p className="text-xs text-slate-400">Sesión UTC</p>
                <div className="mt-1 flex items-baseline justify-between gap-2">
                  <span className="font-[var(--font-display)] text-lg font-semibold text-slate-100 truncate">
                    {session.shortName}
                  </span>
                  <span className="font-mono text-xs tabular-nums text-slate-400 whitespace-nowrap">
                    -{formatRemaining(session.minutesRemaining)}
                  </span>
                </div>
                <p
                  className={`mt-1 text-[11px] font-medium ${
                    session.isKillzone ? 'text-amber-400' : 'text-slate-500'
                  }`}
                >
                  {session.isKillzone ? session.killzoneLabel : session.windowUtc}
                </p>
              </div>

              <div className="p-4">
                <p className="text-xs text-slate-400">Estructura SMC</p>
                <div className="mt-1 flex items-baseline gap-2.5">
                  <span className={`font-[var(--font-display)] text-lg font-semibold capitalize ${biasTextClass}`}>
                    {smc.bias}
                  </span>
                  {smc.lastStructure && (
                    <span className="font-mono text-xs text-slate-400 tabular-nums">
                      {smc.lastStructure.kind} {smc.lastStructure.direction === 'bullish' ? '↑' : '↓'}
                    </span>
                  )}
                </div>
                <p className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                  {activeLiquidity.length} liquidez · {activeFvgs.length} FVG activos
                </p>
              </div>

              <div className="p-4">
                <p className="text-xs text-slate-400">Filtro macro DXY</p>
                <div className="mt-1 flex items-baseline gap-2.5 tabular-nums">
                  <span className="font-mono text-lg font-semibold text-slate-100">
                    {dxyFilter.dxyPrice > 0 ? dxyFilter.dxyPrice.toFixed(3) : '—'}
                  </span>
                  <span className="font-mono text-xs text-slate-400">
                    r = {dxyFilter.correlation > 0 ? '+' : ''}
                    {dxyFilter.correlation.toFixed(2)}
                  </span>
                </div>
                <p className={`mt-1 text-[11px] font-medium ${dxyAlignClass}`}>
                  {dxyFilter.label}
                </p>
              </div>
            </section>

            {/* Primary Chart + Side Panel */}
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
              <div className="xl:col-span-8 space-y-5">
                {loading && btcCandles.length === 0 ? (
                  <div className="h-[460px] rounded-xl border border-slate-800/80 bg-[#0E1420] animate-pulse" />
                ) : (
                  <BtcChart
                    candles={btcCandles}
                    smc={smc}
                    overlays={overlays}
                    kairosLevels={terminalKairosLevels}
                    timeframe={timeframe}
                    sourceLabel={btcSourceLabel}
                    isSimulated={btcFeed?.source === 'simulated'}
                  />
                )}

                {loading && dxyCandles.length === 0 ? (
                  <div className="h-[260px] rounded-xl border border-slate-800/80 bg-[#0E1420] animate-pulse" />
                ) : (
                  <DxyChart
                    candles={dxyCandles}
                    dxyFilter={dxyFilter}
                    timeframe={timeframe}
                    sourceLabel={dxySourceLabel}
                    isSimulated={dxyFeed?.source === 'simulated'}
                  />
                )}
              </div>

              {/* Unified Institutional Side Panel */}
              <aside className="xl:col-span-4 rounded-xl border border-slate-800/80 bg-[#0E1420] divide-y divide-slate-800/70">
                {/* Session timeline */}
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                      Reloj de sesiones UTC
                    </h3>
                    <span className="text-[11px] text-slate-400">
                      {session.isKillzone ? 'Killzone activa' : 'Fuera de KZ'}
                    </span>
                  </div>
                  <SessionBar session={session} />
                  <p className="text-xs text-slate-400 leading-relaxed">
                    {session.description}
                  </p>
                </div>

                {/* Liquidity EQH / EQL */}
                <div className="p-4 space-y-2.5">
                  <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                    Liquidez clave (EQH / EQL)
                  </h3>
                  {activeLiquidity.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Sin pools de liquidez iguales detectados en este rango.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/50">
                      {activeLiquidity.map((lvl) => (
                        <div
                          key={lvl.id}
                          className="flex items-center justify-between py-1.5 text-xs tabular-nums"
                        >
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-semibold text-amber-400">
                              {lvl.type}
                            </span>
                            <span className="text-slate-500">
                              {lvl.touches} toques
                            </span>
                          </div>
                          <div className="flex items-center gap-2.5">
                            <span className="text-[11px] text-slate-500">
                              {lvl.swept ? 'Barrida' : 'Vigente'}
                            </span>
                            <span className="font-mono text-slate-200">
                              ${formatPrice(lvl.price)}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Active FVGs */}
                <div className="p-4 space-y-2.5">
                  <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                    Fair Value Gaps activos
                  </h3>
                  {activeFvgs.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Todos los FVG recientes han sido mitigados.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/50">
                      {activeFvgs.map((fvg) => (
                        <div
                          key={fvg.id}
                          className="flex items-center justify-between py-1.5 text-xs tabular-nums"
                        >
                          <div>
                            <span
                              className={`font-medium ${
                                fvg.direction === 'bullish'
                                  ? 'text-emerald-400'
                                  : 'text-rose-400'
                              }`}
                            >
                              {fvg.direction === 'bullish' ? 'FVG Alcista' : 'FVG Bajista'}
                            </span>
                            <span className="text-slate-500 ml-2 font-mono text-[11px]">
                              {fvg.sizePct.toFixed(2)}%
                            </span>
                          </div>
                          <div className="text-right font-mono text-slate-300">
                            ${formatPrice(fvg.bottom)} – ${formatPrice(fvg.top)}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Active Order Blocks */}
                <div className="p-4 space-y-2.5">
                  <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                    Order Blocks vigentes
                  </h3>
                  {activeObs.length === 0 ? (
                    <p className="text-xs text-slate-500">
                      Sin Order Blocks sin mitigar cerca del precio.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-800/50">
                      {activeObs.map((ob) => (
                        <div
                          key={ob.id}
                          className="flex items-center justify-between py-1.5 text-xs tabular-nums"
                        >
                          <span
                            className={`font-medium ${
                              ob.direction === 'bullish' ? 'text-blue-400' : 'text-rose-400'
                            }`}
                          >
                            {ob.direction === 'bullish' ? 'OB Demanda' : 'OB Oferta'}
                          </span>
                          <span className="font-mono text-slate-300">
                            ${formatPrice(ob.bottom)} – ${formatPrice(ob.top)}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Compact Backtest Summary */}
                <div className="p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                      Backtest {backtestMode === 'CANDLE_CLOSE' ? 'Cierre Vela' : backtestMode === 'ZONE_CLOSE' ? 'Cierre Zona' : backtestMode === 'TRANSITION' ? 'Transición' : 'FVG'} (1:{backtest.rr})
                    </h3>
                    <button
                      type="button"
                      onClick={() => setView('backtest')}
                      className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
                    >
                      Ver detalle
                    </button>
                  </div>

                  <div className="grid grid-cols-4 gap-2 text-center font-mono tabular-nums">
                    <div>
                      <p className="text-[10px] font-sans text-slate-500">Wins</p>
                      <p className="text-sm font-semibold text-emerald-400">{backtest.wins}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-sans text-slate-500">Losses</p>
                      <p className="text-sm font-semibold text-rose-400">{backtest.losses}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-sans text-slate-500">Open</p>
                      <p className="text-sm font-semibold text-amber-400">{backtest.open}</p>
                    </div>
                    <div>
                      <p className="text-[10px] font-sans text-slate-500">WR %</p>
                      <p className="text-sm font-semibold text-slate-100">
                        {backtest.winRate.toFixed(0)}%
                      </p>
                    </div>
                  </div>
                </div>

                {/* Quick Actions */}
                <div className="p-4 flex flex-col gap-2.5">
                  <button
                    type="button"
                    onClick={() => setView('ai')}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white transition-colors cursor-pointer"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Abrir analista IA SMC/ICT
                  </button>
                  <button
                    type="button"
                    onClick={handleQuickCopyDiscord}
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-200 transition-colors cursor-pointer"
                  >
                    {quickCopied ? (
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                    ) : (
                      <Copy className="w-3.5 h-3.5" />
                    )}
                    {quickCopied ? 'Informe copiado' : 'Copiar informe Discord'}
                  </button>
                </div>
              </aside>
            </div>
          </>
        )}

        {view === 'mtf' && (
          <MtfSniperPanel
            symbol={mtfSymbol}
            execInterval={execInterval}
            onChangeSymbol={setMtfSymbol}
            onChangeExecInterval={setExecInterval}
            m5Feed={m5Feed}
            execFeed={execFeed}
            m5Smc={m5Smc}
            execSmc={execSmc}
            m5Quant={m5Quant}
            execQuant={execQuant}
            zones={mtfZones}
            verdict={mtfVerdict}
            kairos={kairos}
            session={session}
            loading={mtfLoading}
            isSimulated={isMtfSimulated}
            m5ChartRef={m5ChartRef}
            execChartRef={execChartRef}
            autoAlertsEnabled={autoAlertsEnabled}
            onToggleAutoAlerts={setAutoAlertsEnabled}
            attachChartPng={attachChartPng}
            onToggleAttachChartPng={setAttachChartPng}
            alertLog={alertLog}
            sendingTestAlert={sendingTestAlert}
            testAlertFeedback={testAlertFeedback}
            onSendTestAlert={() => void handleSendTestAlert()}
            onRefresh={() => void loadMtf(mtfSymbol, execInterval)}
            onAnalyzeWithAi={() => {
              setAiMode('mtf');
              setView('ai');
            }}
          />
        )}

        {view === 'orderbook' && (
          <OrderBookPanel
            market={orderBookMarket}
            onChangeMarket={setOrderBookMarket}
            group={orderBookGroup}
            onChangeGroup={setOrderBookGroup}
            pollMs={orderBookPollMs}
            onChangePollMs={setOrderBookPollMs}
            includeInAi={orderBookIncludeInAi}
            onToggleIncludeInAi={setOrderBookIncludeInAi}
            snapshot={orderBookSnapshot?.market === orderBookMarket ? orderBookSnapshot : null}
            error={orderBookError}
            loading={orderBookLoading}
            onRefresh={() => void loadOrderBook(orderBookMarket, orderBookGroup, 2000)}
          />
        )}

        {view === 'backtest' && (
          <BacktestPanel
            datasetLabel={activeBtData.label}
            datasetSource={backtestDataset}
            onChangeDataset={setBacktestDataset}
            sourceName={activeBtData.sourceName}
            isSimulated={activeBtData.isSimulated}
            backtest={backtest}
            mode={backtestMode}
            rr={rr}
            entryMode={entryMode}
            trendOnly={trendOnly}
            sessionFilter={sessionFilter}
            blockOnMayorInducement={blockOnMayorInducement}
            requirePullbackTiming={requirePullbackTiming}
            requireVolOrRsi={requireVolOrRsi}
            ictFilters={ictFilters}
            onChangeMode={setBacktestMode}
            onChangeRr={setRr}
            onChangeEntryMode={setEntryMode}
            onChangeTrendOnly={setTrendOnly}
            onChangeSessionFilter={setSessionFilter}
            onChangeBlockMayor={setBlockOnMayorInducement}
            onChangeRequireTiming={setRequirePullbackTiming}
            onChangeRequireVolRsi={setRequireVolOrRsi}
            onChangeIctFilters={setIctFilters}
            geminiConfigured={serverStatus.geminiConfigured}
            onApplyPreset={(preset) => {
              setBacktestMode(preset.mode);
              setRr(preset.rr);
              setEntryMode(preset.entryMode);
              setTrendOnly(preset.trendOnly);
              setSessionFilter(preset.sessionFilter);
              setBlockOnMayorInducement(preset.blockOnMayorInducement);
              setRequirePullbackTiming(preset.requirePullbackTiming);
              setRequireVolOrRsi(preset.requireVolOrRsi);
              if (preset.ictFilters) {
                setIctFilters(preset.ictFilters);
              }
            }}
          />
        )}

        {view === 'ai' && (
          <AiDiscordPanel
            timeframe={timeframe}
            btcCandles={btcCandles}
            btcSource={btcSourceLabel}
            dxySource={dxySourceLabel}
            session={session}
            smc={smc}
            dxyFilter={dxyFilter}
            backtest={backtest}
            serverStatus={serverStatus}
            aiReport={aiReport}
            aiModel={aiModel}
            aiGeneratedAt={aiGeneratedAt}
            aiMode={aiMode}
            onAiModeChange={setAiMode}
            mtf={{
              symbol: mtfSymbol,
              execInterval,
              m5Source: mtfM5SourceLabel,
              m1Source: mtfExecSourceLabel,
              isSimulated: isMtfSimulated,
              m5Candles,
              m1Candles: execCandles,
              m5Smc,
              m1Smc: execSmc,
              m5Quant,
              m1Quant: execQuant,
              zones: mtfZones,
              verdict: mtfVerdict,
              kairos,
            }}
            onAiReportUpdate={(report, model, generatedAt) => {
              setAiReport(report);
              setAiModel(model);
              setAiGeneratedAt(generatedAt);
            }}
            discordWebhookUrl={discordWebhookUrl}
            onDiscordWebhookChange={setDiscordWebhookUrl}
            autoAlertsEnabled={autoAlertsEnabled}
            onToggleAutoAlerts={setAutoAlertsEnabled}
            attachChartPng={attachChartPng}
            onToggleAttachChartPng={setAttachChartPng}
            onCaptureChartPng={captureActiveChartPng}
            onSendTestAlert={() => void handleSendTestAlert()}
            sendingTestAlert={sendingTestAlert}
            testAlertFeedback={testAlertFeedback}
            isBtcPair={isBtcWatcherPair(mtfSymbol)}
            watcherAiFallback={watcherAiFallback}
            onChangeWatcherAiFallback={setWatcherAiFallback}
            lastWatcherAiReview={lastWatcherAiReview}
            watcherStatus={watcherStatus}
            watcherLog={alertLog.slice(0, 6)}
            radarLatest={radarHistory[0] ?? null}
            radarHistory={radarHistory}
          />
        )}

        {view === 'apis' && (
          <ApiConfigPanel
            serverStatus={serverStatus}
            symbol={mtfSymbol}
            execInterval={execInterval}
            isMtfSimulated={isMtfSimulated}
            btcSourceLabel={btcSourceLabel}
            dxySourceLabel={dxySourceLabel}
            derivAppId={derivAppId}
            onChangeDerivAppId={setDerivAppId}
            derivToken={derivToken}
            onChangeDerivToken={setDerivToken}
            discordWebhookUrl={discordWebhookUrl}
            onChangeDiscordWebhook={setDiscordWebhookUrl}
            autoAlertsEnabled={autoAlertsEnabled}
            onToggleAutoAlerts={setAutoAlertsEnabled}
            attachChartPng={attachChartPng}
            onToggleAttachChartPng={setAttachChartPng}
            pngPolicy={pngPolicy}
            onChangePngPolicy={setPngPolicy}
            sendingTestAlert={sendingTestAlert}
            testAlertFeedback={testAlertFeedback}
            onSendTestAlert={() => void handleSendTestAlert()}
            onApplyAndRefreshDeriv={() => void loadMtf(mtfSymbol, execInterval, derivAppId || undefined)}
          />
        )}

        {view === 'export' && <PythonExportPanel />}
      </main>

      <footer className="border-t border-slate-800/70 py-4 px-4 md:px-6 mt-auto">
        <div className="max-w-[1440px] mx-auto flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
          <span>Meridian SMC · Análisis técnico institucional informativo, no asesoría financiera.</span>
          <span>BTCUSDT · DX-Y.NYB · UTC</span>
        </div>
      </footer>
    </div>
  );
}
