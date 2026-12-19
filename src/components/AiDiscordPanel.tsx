import { useState } from 'react';
import { Check, Copy, Loader2, Send, Sparkles } from 'lucide-react';
import type {
  BacktestResult,
  Candle,
  DerivSymbol,
  DxyMacroFilter,
  KairosAlertLogEntry,
  KairosAnalysis,
  MtfVerdict,
  QuantitativeOverlay,
  ServerStatus,
  SessionInfo,
  SmcAnalysis,
  Timeframe,
  WatcherAiFallback,
  WatcherAiReview,
  WatcherRadarEntry,
  WatcherStatusSnapshot,
  ZoneConfirmation,
} from '../types/market';
import {
  buildAiAnalysisContext,
  buildDiscordSummary,
  buildMtfAiContext,
  formatKairosDiscordAlert,
} from '../lib/discordFormatter';
import type { ChartSnapshotResult } from '../lib/chartSnapshot';
import { requestAiAnalysis, sendDiscordWebhook } from '../lib/marketApi';

interface MtfAiProps {
  symbol: DerivSymbol;
  execInterval: '1m' | '3m';
  m5Source: string;
  m1Source: string;
  isSimulated: boolean;
  m5Candles: Candle[];
  m1Candles: Candle[];
  m5Smc: SmcAnalysis;
  m1Smc: SmcAnalysis;
  m5Quant: QuantitativeOverlay;
  m1Quant: QuantitativeOverlay;
  zones: ZoneConfirmation[];
  verdict: MtfVerdict;
  kairos: KairosAnalysis;
}

interface AiDiscordPanelProps {
  timeframe: Timeframe;
  btcCandles: Candle[];
  btcSource: string;
  dxySource: string;
  session: SessionInfo;
  smc: SmcAnalysis;
  dxyFilter: DxyMacroFilter;
  backtest: BacktestResult;
  serverStatus: ServerStatus;
  aiReport: string;
  aiModel: string;
  aiGeneratedAt: string | null;
  aiMode: 'standard' | 'mtf';
  onAiModeChange: (mode: 'standard' | 'mtf') => void;
  mtf: MtfAiProps;
  onAiReportUpdate: (report: string, model: string, generatedAt: string) => void;
  discordWebhookUrl: string;
  onDiscordWebhookChange: (url: string) => void;
  autoAlertsEnabled: boolean;
  onToggleAutoAlerts: (enabled: boolean) => void;
  attachChartPng: boolean;
  onToggleAttachChartPng: (enabled: boolean) => void;
  onCaptureChartPng: () => ChartSnapshotResult;
  onSendTestAlert: () => void;
  sendingTestAlert: boolean;
  testAlertFeedback: { type: 'ok' | 'error'; text: string } | null;
  isBtcPair: boolean;
  watcherAiFallback: WatcherAiFallback;
  onChangeWatcherAiFallback: (value: WatcherAiFallback) => void;
  lastWatcherAiReview: WatcherAiReview | null;
  watcherStatus: WatcherStatusSnapshot;
  watcherLog: KairosAlertLogEntry[];
  radarLatest: WatcherRadarEntry | null;
  radarHistory: WatcherRadarEntry[];
}

/**
 * Renders simple markdown (## headings, bullets, **bold**) safely as React nodes.
 * Zero innerHTML / dangerouslySetInnerHTML usage.
 */
function SafeMarkdown({ content }: { content: string }) {
  const lines = content.split('\n');

  const renderInline = (text: string, keyPrefix: string) => {
    const parts = text.split(/(\*\*[^*]+\*\*)/g);
    return parts.map((part, idx) => {
      if (part.startsWith('**') && part.endsWith('**')) {
        return (
          <strong key={`${keyPrefix}-${idx}`} className="font-semibold text-slate-100">
            {part.slice(2, -2)}
          </strong>
        );
      }
      return <span key={`${keyPrefix}-${idx}`}>{part}</span>;
    });
  };

  return (
    <div className="space-y-2.5 text-sm leading-relaxed text-slate-300">
      {lines.map((rawLine, i) => {
        const line = rawLine.trim();
        if (!line) return <div key={`sp-${i}`} className="h-1" />;
        if (line.startsWith('## ')) {
          return (
            <h3
              key={`h2-${i}`}
              className="pt-2 font-[var(--font-display)] text-sm font-semibold text-slate-100 border-b border-slate-800/70 pb-1"
            >
              {line.slice(3)}
            </h3>
          );
        }
        if (line.startsWith('# ')) {
          return (
            <h2
              key={`h1-${i}`}
              className="pt-1 font-[var(--font-display)] text-base font-semibold text-slate-100"
            >
              {line.slice(2)}
            </h2>
          );
        }
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={`li-${i}`} className="flex items-start gap-2 pl-2">
              <span className="mt-2 h-1 w-1 rounded-full bg-blue-400 shrink-0" aria-hidden="true" />
              <p className="flex-1">{renderInline(line.slice(2), `li-${i}`)}</p>
            </div>
          );
        }
        return <p key={`p-${i}`}>{renderInline(line, `p-${i}`)}</p>;
      })}
    </div>
  );
}

export function AiDiscordPanel({
  timeframe,
  btcCandles,
  btcSource,
  dxySource,
  session,
  smc,
  dxyFilter,
  backtest,
  serverStatus,
  aiReport,
  aiModel,
  aiGeneratedAt,
  aiMode,
  onAiModeChange,
  mtf,
  onAiReportUpdate,
  discordWebhookUrl,
  onDiscordWebhookChange,
  autoAlertsEnabled,
  onToggleAutoAlerts,
  attachChartPng,
  onToggleAttachChartPng,
  onCaptureChartPng,
  onSendTestAlert,
  sendingTestAlert,
  testAlertFeedback,
  isBtcPair,
  watcherAiFallback,
  onChangeWatcherAiFallback,
  lastWatcherAiReview,
  watcherStatus,
  watcherLog,
  radarLatest,
  radarHistory,
}: AiDiscordPanelProps) {
  const [traderNote, setTraderNote] = useState('');
  const [aiLoading, setAiLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const [sendingDiscord, setSendingDiscord] = useState(false);
  const [discordMessage, setDiscordMessage] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [copied, setCopied] = useState(false);

  const lastPrice = btcCandles[btcCandles.length - 1]?.close ?? 0;
  const isKairosFormat = aiMode === 'mtf';

  const kairosAlert = formatKairosDiscordAlert({
    pair: mtf.symbol,
    execInterval: mtf.execInterval,
    session,
    kairos: mtf.kairos,
    execQuant: mtf.m1Quant,
    sourceLabel: mtf.m1Source,
  });

  const legacyPreview = buildDiscordSummary({
    timeframe,
    btcPrice: lastPrice,
    session,
    smc,
    dxyFilter,
    backtest,
    aiReport: aiReport || undefined,
    sourceLabel: btcSource,
  });

  const discordPreview = isKairosFormat
    ? {
        title: kairosAlert.title,
        text: aiReport ? `${kairosAlert.text}\n\n${aiReport}` : kairosAlert.text,
        summaryOnly: kairosAlert.text,
        color: kairosAlert.color,
        fields: kairosAlert.fields,
        sourceLabel: mtf.m1Source,
        isSimulated: mtf.isSimulated,
      }
    : {
        title: `Meridian SMC — BTCUSDT (${timeframe}) · ${session.shortName}`,
        text: legacyPreview.text,
        summaryOnly: legacyPreview.text,
        color: legacyPreview.color,
        fields: legacyPreview.fields,
        sourceLabel: btcSource,
        isSimulated: btcSource.toLowerCase().includes('simulad'),
      };

  const handleAnalyze = async () => {
    setAiLoading(true);
    setAiError(null);
    try {
      const context =
        aiMode === 'mtf'
          ? buildMtfAiContext({
              symbol: mtf.symbol,
              execInterval: mtf.execInterval,
              m5Source: mtf.m5Source,
              m1Source: mtf.m1Source,
              m5Candles: mtf.m5Candles,
              m1Candles: mtf.m1Candles,
              m5Smc: mtf.m5Smc,
              m1Smc: mtf.m1Smc,
              m5Quant: mtf.m5Quant,
              m1Quant: mtf.m1Quant,
              zones: mtf.zones,
              verdict: mtf.verdict,
              kairos: mtf.kairos,
              session,
            })
          : buildAiAnalysisContext({
              timeframe,
              btcCandles,
              btcSource,
              dxySource,
              session,
              smc,
              dxyFilter,
              backtest,
            });
      const result = await requestAiAnalysis(context, traderNote, aiMode);
      onAiReportUpdate(result.report, result.model, result.generatedAt);
    } catch (err) {
      setAiError(err instanceof Error ? err.message : 'No se pudo generar el análisis.');
    } finally {
      setAiLoading(false);
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(discordPreview.text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setDiscordMessage({
        type: 'error',
        text: 'El navegador bloqueó el portapapeles. Seleccioná y copiá el texto manualmente.',
      });
    }
  };

  const handleSendDiscord = async () => {
    setSendingDiscord(true);
    setDiscordMessage(null);

    let chartPng: string | undefined;
    let captureWarning: string | undefined;
    if (isKairosFormat && attachChartPng && !mtf.isSimulated) {
      const snap = onCaptureChartPng();
      if (snap.png) {
        chartPng = snap.png;
      } else if (snap.error) {
        captureWarning = snap.error;
      }
    }

    try {
      const res = await sendDiscordWebhook({
        webhookUrl: discordWebhookUrl.trim() || undefined,
        title: discordPreview.title,
        summary: discordPreview.summaryOnly,
        report: isKairosFormat && aiReport ? aiReport : undefined,
        color: discordPreview.color,
        fields: discordPreview.fields,
        chartPng,
        auto: false,
        isSimulated: discordPreview.isSimulated,
        sourceLabel: discordPreview.sourceLabel,
      });

      const notes: string[] = [];
      if (res.imageAttached) notes.push('con captura PNG adjunta');
      if (captureWarning) notes.push(`sin PNG (${captureWarning})`);
      else if (res.attachmentError) notes.push(`sin PNG (${res.attachmentError})`);

      setDiscordMessage({
        type: 'ok',
        text: `Informe enviado correctamente a Discord${notes.length ? ` — ${notes.join(' · ')}` : ''}.`,
      });
    } catch (err) {
      setDiscordMessage({
        type: 'error',
        text: err instanceof Error ? err.message : 'Error al enviar el webhook.',
      });
    } finally {
      setSendingDiscord(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80">
        <h1 className="font-[var(--font-display)] text-xl font-semibold text-slate-100">
          Analista IA SMC/ICT y Discord
        </h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Informe sniper basado en la estructura actual, liquidez EQH/EQL, filtro macro DXY y backtest FVG.
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Gemini Institutional Analyst */}
        <section className="lg:col-span-7 rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800/70">
            <div>
              <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                Informe institucional Gemini
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                {serverStatus.geminiConfigured
                  ? 'Servidor listo · Clave gestionada en Settings > Secrets'
                  : 'Requiere GEMINI_API_KEY en Settings > Secrets del servidor'}
              </p>
            </div>

            <button
              type="button"
              onClick={handleAnalyze}
              disabled={aiLoading}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {aiLoading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {aiLoading ? 'Analizando…' : 'Analizar mercado'}
            </button>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1 p-1 rounded-lg bg-[#0B0F17] border border-slate-800">
                <button
                  type="button"
                  onClick={() => onAiModeChange('standard')}
                  className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    aiMode === 'standard'
                      ? 'bg-[#3B82F6] text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Macro BTC / DXY ({timeframe})
                </button>
                <button
                  type="button"
                  onClick={() => onAiModeChange('mtf')}
                  className={`px-3 py-1.5 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    aiMode === 'mtf'
                      ? 'bg-[#3B82F6] text-white font-medium'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  Sniper M5 / M1 · Vol + RSI
                </button>
              </div>
              <span className="text-[11px] text-slate-500">
                {aiMode === 'mtf' ? `Motor ${mtf.symbol} (${mtf.m1Source})` : 'Filtro macro DXY + Backtest FVG'}
              </span>
            </div>

            <div>
              <label
                htmlFor="trader-note"
                className="block text-xs text-slate-400 mb-1.5"
              >
                Nota o enfoque opcional (ej. buscar invalidación bajo EQL de Londres)
              </label>
              <input
                id="trader-note"
                type="text"
                value={traderNote}
                onChange={(e) => setTraderNote(e.target.value)}
                maxLength={400}
                placeholder="Enfocarse en liquidez interna y confirmación en M15…"
                className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-sm text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/70"
              />
            </div>

            {aiError && (
              <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-xs text-rose-200">
                {aiError}
              </div>
            )}

            {aiReport ? (
              <div className="pt-2 border-t border-slate-800/70 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                  <span>Modelo: {aiModel}</span>
                  {aiGeneratedAt && (
                    <span className="font-mono tabular-nums">
                      Generado {new Date(aiGeneratedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'UTC' })} UTC
                    </span>
                  )}
                </div>
                <SafeMarkdown content={aiReport} />
              </div>
            ) : (
              <div className="py-12 text-center border-t border-slate-800/70 space-y-2">
                <p className="text-sm text-slate-300">
                  Aún no generaste un informe IA para {timeframe}.
                </p>
                <p className="text-xs text-slate-500 max-w-md mx-auto">
                  Al presionar «Analizar mercado», el servidor envía el snapshot real de BTCUSDT, DXY, sesión UTC, niveles EQH/EQL, FVG/OB y backtest a Gemini bajo el rol de analista institucional SMC/ICT sniper.
                </p>
              </div>
            )}
          </div>
        </section>

        {/* Discord Integration & Report */}
        <section className="lg:col-span-5 rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/70">
            <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
              Informe y envío a Discord
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Webhook guardado solo en memoria (no se almacena en el navegador) o vía variable DISCORD_WEBHOOK_URL.
            </p>
          </div>

          <div className="p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
              <span className={mtf.isSimulated ? 'text-amber-400 font-medium' : 'text-emerald-400'}>
                Feed Kairos: {mtf.symbol} · {mtf.execInterval.toUpperCase()} ({mtf.m1Source})
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  role="switch"
                  aria-checked={attachChartPng && !mtf.isSimulated}
                  disabled={mtf.isSimulated}
                  onClick={() => onToggleAttachChartPng(!attachChartPng)}
                  className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    attachChartPng && !mtf.isSimulated
                      ? 'border-blue-500/50 bg-blue-500/15 text-blue-300'
                      : 'border-slate-700 bg-[#0B0F17] text-slate-400'
                  }`}
                >
                  PNG: {attachChartPng && !mtf.isSimulated ? 'SÍ' : 'NO'}
                </button>
                <button
                  type="button"
                  role="switch"
                  aria-checked={autoAlertsEnabled && !mtf.isSimulated}
                  disabled={mtf.isSimulated}
                  onClick={() => onToggleAutoAlerts(!autoAlertsEnabled)}
                  className={`px-2.5 py-1 text-[11px] rounded-md border transition-colors whitespace-nowrap cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                    autoAlertsEnabled && !mtf.isSimulated
                      ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-[#0B0F17] text-slate-400'
                  }`}
                >
                  Auto: {mtf.isSimulated ? 'BLOQUEADAS' : autoAlertsEnabled ? 'ON' : 'OFF'}
                </button>
              </div>
            </div>

            {mtf.isSimulated && isKairosFormat && (
              <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
                Auto-alertas y adjunto PNG bloqueados porque el feed activo está en modo simulado.
              </div>
            )}

            {/* Vigía automático BTC -> IA -> Discord */}
            <div className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-xs font-semibold text-slate-200">
                    Vigía automático · Solo BTC → IA → Discord
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Evalúa velas cerradas frescas con cooldown de 5 min y clave por vela/dirección.
                  </p>
                </div>
                <span
                  className={`text-[10px] font-mono px-2 py-0.5 rounded border ${
                    !isBtcPair
                      ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                      : watcherStatus.state === 'sent'
                        ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                        : watcherStatus.state === 'analyzing'
                          ? 'border-blue-500/40 bg-blue-500/10 text-blue-300'
                          : watcherStatus.state === 'blocked' || watcherStatus.state === 'error'
                            ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                            : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  {!isBtcPair ? 'NO-BTC IGNORADO' : watcherStatus.state.toUpperCase()}
                </span>
              </div>

              {!isBtcPair && (
                <div className="rounded border border-amber-500/30 bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-200">
                  El par activo ({mtf.symbol}) no es BTC. El envío automático permanece bloqueado hasta volver a cryBTCUSD.
                </div>
              )}

              <div className="text-[11px] text-slate-300 leading-snug">
                <span className="text-slate-500">Estado: </span>
                {watcherStatus.message}
                {watcherStatus.updatedAtUtc && (
                  <span className="ml-1.5 text-[10px] font-mono text-slate-500">
                    ({watcherStatus.updatedAtUtc} UTC)
                  </span>
                )}
              </div>

              <div>
                <div className="text-[11px] text-slate-400 mb-1.5">Si falla el análisis IA:</div>
                <div className="grid grid-cols-2 gap-1.5" role="radiogroup" aria-label="Fallback si falla análisis IA">
                  <button
                    type="button"
                    role="radio"
                    aria-checked={watcherAiFallback === 'block'}
                    onClick={() => onChangeWatcherAiFallback('block')}
                    className={`px-2.5 py-1.5 rounded-md border text-[11px] transition-colors cursor-pointer ${
                      watcherAiFallback === 'block'
                        ? 'border-blue-500/60 bg-blue-500/15 text-blue-200 font-medium'
                        : 'border-slate-800 bg-[#0E1420] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Bloquear envío
                  </button>
                  <button
                    type="button"
                    role="radio"
                    aria-checked={watcherAiFallback === 'send_technical'}
                    onClick={() => onChangeWatcherAiFallback('send_technical')}
                    className={`px-2.5 py-1.5 rounded-md border text-[11px] transition-colors cursor-pointer ${
                      watcherAiFallback === 'send_technical'
                        ? 'border-amber-500/60 bg-amber-500/15 text-amber-200 font-medium'
                        : 'border-slate-800 bg-[#0E1420] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    Solo técnica («Sin resumen IA»)
                  </button>
                </div>
              </div>

              {lastWatcherAiReview && (
                <div className="rounded-md border border-slate-800/90 bg-[#0E1420] p-2.5 space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-400">Último dictamen IA</span>
                    <span
                      className={`text-[10px] font-semibold px-2 py-0.5 rounded border ${
                        lastWatcherAiReview.verdict === 'Confirmar'
                          ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                          : lastWatcherAiReview.verdict === 'Descartar'
                            ? 'border-rose-500/40 bg-rose-500/15 text-rose-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      }`}
                    >
                      {lastWatcherAiReview.verdict}
                    </span>
                  </div>
                  <p className="text-[11px] text-slate-200 whitespace-pre-line leading-relaxed">
                    {lastWatcherAiReview.summaryText || lastWatcherAiReview.reason}
                  </p>
                  <div className="text-[10px] font-mono text-slate-500">
                    {lastWatcherAiReview.pair} · {lastWatcherAiReview.execTf.toUpperCase()} · {lastWatcherAiReview.direction} ·{' '}
                    {new Date(lastWatcherAiReview.generatedAt).toLocaleTimeString('es-ES', {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                      timeZone: 'UTC',
                    })}{' '}
                    UTC
                  </div>
                </div>
              )}

              {radarLatest && (
                <div className="rounded-md border border-slate-800/90 bg-[#0E1420] p-2.5 space-y-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-slate-200">
                      Radar del Vigía
                    </span>
                    <div className="flex items-center gap-1.5">
                      <span
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                          radarLatest.dataOrigin === 'real'
                            ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                            : 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                        }`}
                      >
                        {radarLatest.dataOrigin === 'real' ? 'REAL' : 'SIMULADO'} · {radarLatest.sourceLabel}
                      </span>
                      <span
                        className={`text-[9px] font-mono px-1.5 py-0.5 rounded border ${
                          radarLatest.outcome === 'enviada' || radarLatest.outcome === 'sin_resumen_ia'
                            ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300'
                            : radarLatest.outcome === 'bloqueada' || radarLatest.outcome === 'error'
                              ? 'border-rose-500/40 bg-rose-500/10 text-rose-300'
                              : radarLatest.outcome === 'descartada_ia' || radarLatest.outcome === 'observar_ia'
                                ? 'border-amber-500/40 bg-amber-500/10 text-amber-300'
                                : 'border-slate-700 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {radarLatest.outcome.replace('_', ' ').toUpperCase()}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-x-3 gap-y-1 text-[10px] font-mono">
                    <div>
                      <span className="text-slate-500">Vela cerrada: </span>
                      <span className="text-slate-200">
                        {radarLatest.closedCandleTimeUtc
                          ? radarLatest.closedCandleTimeUtc.slice(11, 19) + ' UTC'
                          : '—'}
                      </span>
                    </div>
                    <div className="text-right">
                      <span className="text-slate-500">Cierre: </span>
                      <span className="text-slate-100">
                        {radarLatest.closedPrice !== null
                          ? `$${radarLatest.closedPrice.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : '—'}
                      </span>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-1.5 text-[10px]">
                    <div className="rounded border border-slate-800/80 bg-[#0B0F17] px-2 py-1">
                      <span className="text-slate-500">Sesión: </span>
                      <span className={radarLatest.filters.sessionOk ? 'text-emerald-300' : 'text-slate-300'}>
                        {radarLatest.filters.session}
                      </span>
                    </div>
                    <div className="rounded border border-slate-800/80 bg-[#0B0F17] px-2 py-1">
                      <span className="text-slate-500">Bloqueo HTF: </span>
                      <span className={radarLatest.filters.htfBlocked ? 'text-rose-300 font-semibold' : 'text-emerald-300'}>
                        {radarLatest.filters.htfBlocked ? 'SÍ' : 'NO'}
                      </span>
                    </div>
                    <div className="rounded border border-slate-800/80 bg-[#0B0F17] px-2 py-1">
                      <span className="text-slate-500">Inducement: </span>
                      <span className="text-slate-200">{radarLatest.filters.inducement}</span>
                    </div>
                    <div className="rounded border border-slate-800/80 bg-[#0B0F17] px-2 py-1">
                      <span className="text-slate-500">Gatillo: </span>
                      <span className={radarLatest.filters.triggerConfirmed ? 'text-emerald-300' : 'text-slate-400'}>
                        {radarLatest.filters.triggerKind}
                        {radarLatest.filters.triggerConfirmed ? ` (${radarLatest.filters.triggerDirection})` : ''}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] pt-0.5">
                    <span className="text-slate-400">
                      Libro BTC:{' '}
                      <span
                        className={
                          radarLatest.orderBookStatus === 'ok'
                            ? 'text-cyan-300 font-medium'
                            : radarLatest.orderBookStatus === 'error'
                              ? 'text-amber-300'
                              : 'text-slate-500'
                        }
                      >
                        {radarLatest.orderBookStatus === 'ok'
                          ? 'Disparo de movimiento'
                          : radarLatest.orderBookStatus === 'error'
                            ? 'Error/timeout (sin bloqueo)'
                            : 'Omitido (sin señal)'}
                      </span>
                    </span>
                    {radarLatest.aiVerdict && (
                      <span className="font-mono text-slate-300">
                        IA: <strong>{radarLatest.aiVerdict}</strong>
                      </span>
                    )}
                  </div>

                  <p className="text-[10px] text-slate-300 leading-snug border-t border-slate-800/70 pt-1.5">
                    <span className="text-slate-500">Motivo: </span>
                    {radarLatest.reason}
                  </p>
                </div>
              )}

              {radarHistory.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-slate-800/70">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] uppercase tracking-wider text-slate-500">
                      Historial reciente de evaluaciones (incl. descartes)
                    </span>
                    <span className="text-[10px] font-mono text-slate-600">{radarHistory.length}</span>
                  </div>
                  <div className="max-h-[120px] overflow-y-auto space-y-1">
                    {radarHistory.slice(0, 10).map((item) => (
                      <div
                        key={item.id}
                        className="text-[10px] leading-snug text-slate-400 flex items-start gap-1.5"
                      >
                        <span className="font-mono text-slate-500 shrink-0">{item.timestampUtc}</span>
                        <span
                          className={`shrink-0 font-semibold ${
                            item.outcome === 'enviada' || item.outcome === 'sin_resumen_ia'
                              ? 'text-emerald-400'
                              : item.outcome === 'bloqueada' || item.outcome === 'error'
                                ? 'text-rose-400'
                                : item.outcome === 'descartada_ia' || item.outcome === 'observar_ia'
                                  ? 'text-amber-400'
                                  : 'text-slate-400'
                          }`}
                        >
                          [{item.aiVerdict ?? item.outcome}]
                        </span>
                        <span className="text-slate-300 break-words">
                          {item.closedPrice !== null ? `$${item.closedPrice.toFixed(0)} · ` : ''}
                          {item.reason}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {watcherLog.length > 0 && (
                <div className="space-y-1 pt-1 border-t border-slate-800/70">
                  <div className="text-[10px] uppercase tracking-wider text-slate-500">
                    Envíos recientes a Discord
                  </div>
                  <div className="max-h-[96px] overflow-y-auto space-y-1">
                    {watcherLog.map((entry) => (
                      <div
                        key={entry.id}
                        className="text-[10px] leading-snug text-slate-400 flex items-start gap-1.5"
                      >
                        <span className="font-mono text-slate-500 shrink-0">{entry.timestampUtc}</span>
                        <span
                          className={`shrink-0 font-semibold ${
                            entry.status === 'enviada'
                              ? 'text-emerald-400'
                              : entry.status === 'error'
                                ? 'text-rose-400'
                                : 'text-amber-400'
                          }`}
                        >
                          [{entry.aiVerdict ?? entry.status}]
                        </span>
                        <span className="text-slate-300 break-words">{entry.detail}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div>
              <label
                htmlFor="discord-webhook"
                className="block text-xs text-slate-400 mb-1.5"
              >
                Discord Webhook URL {serverStatus.discordEnvConfigured ? '(opcional — ya hay uno en servidor)' : '(en memoria)'}
              </label>
              <input
                id="discord-webhook"
                type="password"
                autoComplete="off"
                value={discordWebhookUrl}
                onChange={(e) => onDiscordWebhookChange(e.target.value)}
                placeholder="https://discord.com/api/webhooks/..."
                className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-slate-200 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/70"
              />
            </div>

            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-xs text-slate-400">
                  Vista previa ({isKairosFormat ? 'Kairos compacto' : 'Macro BTC/DXY'})
                </span>
                <span className="text-[11px] font-mono tabular-nums text-slate-500">
                  {discordPreview.text.length} car.
                </span>
              </div>
              <pre className="max-h-[260px] overflow-y-auto rounded-lg border border-slate-800 bg-[#0B0F17] p-3 text-[11px] font-mono whitespace-pre-wrap leading-relaxed text-slate-300">
                {discordPreview.text}
              </pre>
            </div>

            {(discordMessage || testAlertFeedback) && (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  (discordMessage ?? testAlertFeedback)!.type === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {(discordMessage ?? testAlertFeedback)!.text}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5 pt-1">
              <button
                type="button"
                onClick={handleCopy}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                {copied ? 'Copiado' : 'Copiar'}
              </button>

              <button
                type="button"
                onClick={onSendTestAlert}
                disabled={sendingTestAlert}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border border-blue-500/40 bg-blue-500/10 hover:bg-blue-500/20 disabled:opacity-60 text-blue-200 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {sendingTestAlert ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {sendingTestAlert ? 'Probando…' : 'Probar alerta Kairos'}
              </button>

              <button
                type="button"
                onClick={handleSendDiscord}
                disabled={sendingDiscord}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                {sendingDiscord ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Send className="w-3.5 h-3.5" />
                )}
                {sendingDiscord ? 'Enviando…' : 'Enviar a Discord'}
              </button>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
