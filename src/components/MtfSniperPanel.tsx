import type { RefObject } from 'react';
import { RefreshCw, Send, Sparkles } from 'lucide-react';
import type {
  DerivSymbol,
  KairosAlertLogEntry,
  KairosAnalysis,
  MarketFeedResult,
  MtfVerdict,
  QuantitativeOverlay,
  SessionInfo,
  SmcAnalysis,
  ZoneConfirmation,
} from '../types/market';
import { formatPrice } from '../lib/discordFormatter';
import { formatKairosDiscordAlert } from '../lib/kairosAlerts';
import { MtfChartCard, type MtfChartCardHandle } from './MtfChartCard';

export const DERIV_SYMBOLS: Array<{ id: DerivSymbol; label: string; group: string }> = [
  { id: 'cryBTCUSD', label: 'BTC / USD', group: 'Cripto' },
  { id: 'cryETHUSD', label: 'ETH / USD', group: 'Cripto' },
  { id: 'R_100', label: 'Volatility 100', group: 'Sintético' },
  { id: 'R_75', label: 'Volatility 75', group: 'Sintético' },
  { id: '1HZ100V', label: 'Vol 100 (1s)', group: 'Sintético' },
];

interface MtfSniperPanelProps {
  symbol: DerivSymbol;
  execInterval: '1m' | '3m';
  onChangeSymbol: (symbol: DerivSymbol) => void;
  onChangeExecInterval: (tf: '1m' | '3m') => void;
  m5Feed: MarketFeedResult | null;
  execFeed: MarketFeedResult | null;
  m5Smc: SmcAnalysis;
  execSmc: SmcAnalysis;
  m5Quant: QuantitativeOverlay;
  execQuant: QuantitativeOverlay;
  zones: ZoneConfirmation[];
  verdict: MtfVerdict;
  kairos: KairosAnalysis;
  session: SessionInfo;
  loading: boolean;
  isSimulated: boolean;
  m5ChartRef: RefObject<MtfChartCardHandle | null>;
  execChartRef: RefObject<MtfChartCardHandle | null>;
  autoAlertsEnabled: boolean;
  onToggleAutoAlerts: (enabled: boolean) => void;
  attachChartPng: boolean;
  onToggleAttachChartPng: (enabled: boolean) => void;
  alertLog: KairosAlertLogEntry[];
  sendingTestAlert: boolean;
  testAlertFeedback: { type: 'ok' | 'error'; text: string } | null;
  onSendTestAlert: () => void;
  onRefresh: () => void;
  onAnalyzeWithAi: () => void;
}

function sourceDisplay(feed: MarketFeedResult | null): { label: string; isFallback: boolean } {
  if (!feed) return { label: 'Cargando…', isFallback: false };
  if (feed.source === 'deriv') return { label: 'Deriv en vivo', isFallback: false };
  if (feed.source === 'binance') return { label: 'Binance respaldo', isFallback: true };
  return { label: 'Simulado', isFallback: true };
}

function fmtLevel(v: number | null): string {
  if (v === null || !Number.isFinite(v)) return '—';
  return v >= 100 ? formatPrice(v, 2) : formatPrice(v, 3);
}

export function MtfSniperPanel({
  symbol,
  execInterval,
  onChangeSymbol,
  onChangeExecInterval,
  m5Feed,
  execFeed,
  m5Smc,
  execSmc,
  m5Quant,
  execQuant,
  zones,
  verdict,
  kairos,
  session,
  loading,
  isSimulated,
  m5ChartRef,
  execChartRef,
  autoAlertsEnabled,
  onToggleAutoAlerts,
  attachChartPng,
  onToggleAttachChartPng,
  alertLog,
  sendingTestAlert,
  testAlertFeedback,
  onSendTestAlert,
  onRefresh,
  onAnalyzeWithAi,
}: MtfSniperPanelProps) {
  const m5Src = sourceDisplay(m5Feed);
  const execSrc = sourceDisplay(execFeed);
  const notice = execFeed?.notice || m5Feed?.notice;
  const execLabel = execInterval.toUpperCase();

  const alertColorClass =
    kairos.alertState === 'READY'
      ? 'text-emerald-400'
      : kairos.alertState === 'BLOCKED'
        ? 'text-rose-400'
        : kairos.alertState === 'CAUTION'
          ? 'text-amber-400'
          : 'text-blue-400';

  const compactPreview = formatKairosDiscordAlert({
    pair: symbol,
    execInterval,
    session,
    kairos,
    execQuant,
    sourceLabel: execSrc.label,
  });

  const scenarioTone =
    kairos.scenario === 'Asia Whipsaw / Cycle and Destroy'
      ? 'text-amber-400'
      : kairos.scenario === 'London Knockout'
        ? 'text-blue-400'
        : kairos.scenario === 'Retail Heaven'
          ? 'text-emerald-400'
          : 'text-slate-200';

  return (
    <div className="space-y-5">
      {/* Toolbar */}
      <section className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-800/80">
        <div>
          <h1 className="font-[var(--font-display)] text-xl font-semibold text-slate-100">
            Ejecución Kairos · {execLabel} / M5
          </h1>
          <p className="text-xs text-slate-400 mt-0.5">
            Ciclo diario, inducements y filtros anti-trampa · Deriv {execLabel} como motor principal y M5 como respaldo.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#111827] border border-slate-800">
            {DERIV_SYMBOLS.map((sym) => (
              <button
                key={sym.id}
                type="button"
                onClick={() => onChangeSymbol(sym.id)}
                className={`px-2.5 py-1 text-xs rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  symbol === sym.id
                    ? 'bg-[#3B82F6] text-white font-medium'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {sym.label}
              </button>
            ))}
          </div>

          <div
            className="flex items-center gap-1 p-1 rounded-lg bg-[#111827] border border-slate-800"
            role="group"
            aria-label="Motor de ejecución Deriv"
          >
            {(['1m', '3m'] as const).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onChangeExecInterval(tf)}
                className={`px-2.5 py-1 text-xs font-mono rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  execInterval === tf
                    ? 'bg-slate-700 text-slate-100 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {tf.toUpperCase()}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-200 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Sincronizar
          </button>

          <button
            type="button"
            onClick={onAnalyzeWithAi}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            Analizar con IA
          </button>
        </div>
      </section>

      {notice && !loading && (
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-200">
          {notice}
        </div>
      )}

      {/* Kairos Daily Cycle & Anti-Trap KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 rounded-xl border border-slate-800/80 bg-[#0E1420] divide-y sm:divide-y-0 sm:divide-x divide-slate-800/70">
        <div className="p-4">
          <p className="text-xs text-slate-400">Semáforo Kairos (cierre de vela)</p>
          <p className={`mt-1 font-mono text-xl font-semibold ${alertColorClass}`}>
            {kairos.alertState}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 leading-snug">
            {kairos.actionShort}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-400">Pauta de Asia &amp; Escenario</p>
          <p className={`mt-1 font-[var(--font-display)] text-base font-semibold ${scenarioTone}`}>
            {kairos.scenario}
          </p>
          <p className="mt-1 text-[11px] text-slate-400 tabular-nums">
            Pauta: <span className="text-slate-200 font-medium">{kairos.asiaPattern}</span>
            {kairos.levels.asiaIsPreviousSession ? ' · sesión previa' : ' · hoy UTC'}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-400">Inducements &amp; Anti-Trampa</p>
          <p className="mt-1 font-[var(--font-display)] text-base font-semibold text-slate-100">
            {kairos.dominantInducementTier}
            {kairos.inducements[0]?.formation ? (
              <span className="ml-1.5 text-[11px] font-mono font-normal text-slate-400">
                ({kairos.inducements[0].formation})
              </span>
            ) : null}
            <span className={`ml-2 text-xs font-mono ${kairos.htfBlocked ? 'text-rose-400' : 'text-emerald-400'}`}>
              · HTF: {kairos.htfBlocked ? 'BLOQ' : 'OK'}
            </span>
          </p>
          <p className="mt-1 text-[11px] text-slate-400">
            Timing Pullback:{' '}
            <span className={kairos.pullbackTimingOk ? 'text-emerald-400 font-medium' : 'text-amber-400'}>
              {kairos.pullbackTimingOk ? 'OK' : 'NO'}
            </span>
            {kairos.vector.detected ? ` · Vector ${kairos.vector.consecutiveBars}v (S2D)` : ''}
          </p>
        </div>

        <div className="p-4">
          <p className="text-xs text-slate-400">Gatillo activo ({execLabel} / M5)</p>
          <p className="mt-1 font-[var(--font-display)] text-base font-semibold text-slate-100">
            {kairos.trigger.confirmed ? kairos.trigger.kind : 'Esperando gatillo'}
          </p>
          <p className="mt-1 text-[11px] font-mono tabular-nums text-slate-400">
            RSI {execQuant.currentRsi.toFixed(1)} · RVOL {execQuant.currentRvol.toFixed(2)}x · C/V {execQuant.avgBuyRatioPct}/{execQuant.avgSellRatioPct}%
          </p>
        </div>
      </section>

      {/* Kairos Reference Levels Row */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] px-4 py-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-2 text-xs font-mono tabular-nums">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
          <span className="text-slate-400">
            D.O <span className="text-blue-400 font-semibold">{fmtLevel(kairos.levels.dailyOpen)}</span>
          </span>
          <span className="text-slate-400">
            AH <span className="text-teal-400 font-semibold">{fmtLevel(kairos.levels.asiaHigh)}</span>
            {kairos.levels.asiaHighSwept ? <span className="text-amber-400 ml-1 text-[10px]">barr.</span> : null}
          </span>
          <span className="text-slate-400">
            AML <span className="text-slate-200">{fmtLevel(kairos.levels.asiaMidline)}</span>
          </span>
          <span className="text-slate-400">
            AL <span className="text-teal-400 font-semibold">{fmtLevel(kairos.levels.asiaLow)}</span>
            {kairos.levels.asiaLowSwept ? <span className="text-amber-400 ml-1 text-[10px]">barr.</span> : null}
          </span>
          <span className="text-slate-400">
            PDH/PDL{' '}
            <span className="text-violet-300">
              {fmtLevel(kairos.levels.pdh)} / {fmtLevel(kairos.levels.pdl)}
            </span>
          </span>
          <span className="text-slate-400">
            WH/WL{' '}
            <span className="text-slate-300">
              {fmtLevel(kairos.levels.wh)} / {fmtLevel(kairos.levels.wl)}
            </span>
          </span>
        </div>
        <span className="font-sans text-[11px] text-slate-500">
          {kairos.vector.detected ? kairos.vector.note : kairos.scenarioNote}
        </span>
      </section>

      {/* Dual M5 (Respaldo) & M1/M3 (Motor Deriv) Charts */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5 items-start">
        {loading && !m5Feed ? (
          <div className="h-[540px] rounded-xl border border-slate-800/80 bg-[#0E1420] animate-pulse" />
        ) : (
          <MtfChartCard
            ref={m5ChartRef}
            title={`${symbol} · M5`}
            roleLabel="Mapa y respaldo"
            sourceLabel={m5Src.label}
            isFallback={m5Src.isFallback}
            volumeIsProxy={m5Feed?.volumeIsProxy}
            candles={m5Feed?.candles ?? []}
            smc={m5Smc}
            quant={m5Quant}
            kairosLevels={kairos.levels}
          />
        )}

        {loading && !execFeed ? (
          <div className="h-[540px] rounded-xl border border-slate-800/80 bg-[#0E1420] animate-pulse" />
        ) : (
          <MtfChartCard
            ref={execChartRef}
            title={`${symbol} · ${execLabel}`}
            roleLabel="Motor ejecución Deriv"
            sourceLabel={execSrc.label}
            isFallback={execSrc.isFallback}
            volumeIsProxy={execFeed?.volumeIsProxy}
            candles={execFeed?.candles ?? []}
            smc={execSmc}
            quant={execQuant}
            kairosLevels={kairos.levels}
          />
        )}
      </div>

      {/* Automatic Closed-Candle Discord Alert Console */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 border-b border-slate-800/70">
          <div>
            <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
              Alertas automáticas Kairos en Discord
            </h2>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Solo al cierre de vela · cooldown de 5 min y anti-duplicado por POI/sesión (reutiliza /api/discord).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              role="switch"
              aria-checked={attachChartPng && !isSimulated}
              disabled={isSimulated}
              onClick={() => onToggleAttachChartPng(!attachChartPng)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                attachChartPng && !isSimulated
                  ? 'border-blue-500/50 bg-blue-500/15 text-blue-300'
                  : 'border-slate-700 bg-[#111827] text-slate-400 hover:text-slate-200'
              }`}
            >
              Adjuntar PNG: {attachChartPng && !isSimulated ? 'SÍ' : 'NO'}
            </button>

            <button
              type="button"
              role="switch"
              aria-checked={autoAlertsEnabled && !isSimulated}
              disabled={isSimulated}
              onClick={() => onToggleAutoAlerts(!autoAlertsEnabled)}
              className={`px-3.5 py-1.5 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                autoAlertsEnabled && !isSimulated
                  ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                  : 'border-slate-700 bg-[#111827] text-slate-400 hover:text-slate-200'
              }`}
            >
              Auto-alertas: {isSimulated ? 'BLOQUEADAS' : autoAlertsEnabled ? 'ACTIVAS' : 'PAUSADAS'}
            </button>

            <button
              type="button"
              onClick={onSendTestAlert}
              disabled={sendingTestAlert}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingTestAlert ? 'Enviando…' : 'Probar alerta'}
            </button>
          </div>
        </div>

        {isSimulated && (
          <div className="px-5 py-2.5 border-b border-amber-500/20 bg-amber-500/10 text-xs text-amber-200">
            Envío automático y adjunto PNG deshabilitados porque el feed activo está en modo datos simulados. Sincronizá con Deriv o Binance en vivo para activar alertas automáticas.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-800/70">
          <div className="lg:col-span-7 p-4 space-y-2">
            <p className="text-[11px] text-slate-400">Formato compacto que se enviará al webhook</p>
            <pre className="rounded-lg border border-slate-800 bg-[#0B0F17] p-3 text-[11px] font-mono leading-relaxed text-slate-200 whitespace-pre-wrap">
              {compactPreview.text}
            </pre>
            {testAlertFeedback && (
              <p
                className={`text-xs ${
                  testAlertFeedback.type === 'ok' ? 'text-emerald-400' : 'text-rose-400'
                }`}
              >
                {testAlertFeedback.text}
              </p>
            )}
          </div>

          <div className="lg:col-span-5 p-4 space-y-2">
            <div className="flex items-center justify-between">
              <p className="text-[11px] text-slate-400">Registro en memoria</p>
              <span className="text-[10px] font-mono text-slate-500">
                {alertLog.length} eventos
              </span>
            </div>
            {alertLog.length === 0 ? (
              <p className="text-xs text-slate-500 py-4">
                Sin alertas registradas todavía. Activá auto-alertas o presioná «Probar alerta».
              </p>
            ) : (
              <div className="divide-y divide-slate-800/50 max-h-[150px] overflow-y-auto">
                {alertLog.slice(0, 6).map((entry) => (
                  <div key={entry.id} className="py-1.5 text-[11px] flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-mono font-semibold text-slate-200">
                        [{entry.state}] {entry.status}
                        {entry.imageAttached ? (
                          <span className="ml-1.5 text-[10px] font-normal text-blue-400">+PNG</span>
                        ) : null}
                      </span>
                      <p className="text-slate-400 truncate">{entry.detail}</p>
                    </div>
                    <span className="font-mono text-[10px] text-slate-500 whitespace-nowrap shrink-0">
                      {entry.timestampUtc}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Filters & Zone Confirmation Table */}
      <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-slate-800/70">
          <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
            Validación de zonas SMC (Order Blocks y Liquidez)
          </h2>
          <span className="text-[11px] text-slate-400">
            {verdict.headline} · {kairos.pullbackTimingNote}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="border-b border-slate-800/70 text-[11px] font-medium text-slate-400">
                <th className="py-2.5 px-4 whitespace-nowrap">TF</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Zona</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Nivel / Rango</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Lucha C / V</th>
                <th className="py-2.5 px-4 text-right whitespace-nowrap">RVOL</th>
                <th className="py-2.5 px-4 whitespace-nowrap">RSI Div.</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Estado</th>
                <th className="py-2.5 px-4 whitespace-nowrap">Diagnóstico</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/50 text-xs">
              {zones.length === 0 ? (
                <tr>
                  <td colSpan={8} className="py-8 text-center text-slate-400">
                    No hay Order Blocks ni pools EQH/EQL activos para evaluar.
                  </td>
                </tr>
              ) : (
                zones.map((z) => (
                  <tr key={z.id} className="hover:bg-slate-800/35 transition-colors">
                    <td className="py-2.5 px-4 font-mono font-semibold text-slate-200 whitespace-nowrap">
                      {z.timeframe}
                    </td>
                    <td className="py-2.5 px-4 font-medium whitespace-nowrap">
                      <span
                        className={
                          z.direction === 'bullish' ? 'text-emerald-400' : 'text-rose-400'
                        }
                      >
                        {z.zoneType}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 font-mono tabular-nums text-slate-200 whitespace-nowrap">
                      {z.priceRangeLabel}
                    </td>
                    <td className="py-2.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2 min-w-[130px]">
                        <div className="flex-1 h-1.5 rounded-sm overflow-hidden flex bg-slate-800">
                          <div style={{ width: `${z.buyPct}%` }} className="bg-emerald-500 h-full" />
                          <div style={{ width: `${z.sellPct}%` }} className="bg-rose-500 h-full" />
                        </div>
                        <span className="font-mono text-[10px] tabular-nums text-slate-400">
                          {z.buyPct}/{z.sellPct}
                        </span>
                      </div>
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono tabular-nums whitespace-nowrap ${
                        z.hasVolumeSpike ? 'text-amber-400 font-semibold' : 'text-slate-400'
                      }`}
                    >
                      {z.rvol.toFixed(2)}x
                    </td>
                    <td
                      className={`py-2.5 px-4 whitespace-nowrap ${
                        z.hasAlignedDivergence ? 'text-blue-400 font-medium' : 'text-slate-500'
                      }`}
                    >
                      {z.divergenceLabel}
                    </td>
                    <td className="py-2.5 px-4 font-medium whitespace-nowrap">
                      <span
                        className={
                          z.verdict === 'Confirmada'
                            ? 'text-emerald-400'
                            : z.verdict === 'En observación'
                              ? 'text-amber-400'
                              : 'text-slate-500'
                        }
                      >
                        {z.verdict}
                      </span>
                    </td>
                    <td className="py-2.5 px-4 text-slate-400 min-w-[220px]">
                      {z.reason}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
