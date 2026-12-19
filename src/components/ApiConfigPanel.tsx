import { useState } from 'react';
import { Eye, EyeOff, Loader2, PlugZap, Send } from 'lucide-react';
import type {
  ConnectionCheckResult,
  DerivSymbol,
  PngAlertPolicy,
  ServerStatus,
} from '../types/market';
import { testApiConnection } from '../lib/marketApi';

interface ApiConfigPanelProps {
  serverStatus: ServerStatus;
  symbol: DerivSymbol;
  execInterval: '1m' | '3m';
  isMtfSimulated: boolean;
  btcSourceLabel: string;
  dxySourceLabel: string;
  derivAppId: string;
  onChangeDerivAppId: (val: string) => void;
  derivToken: string;
  onChangeDerivToken: (val: string) => void;
  discordWebhookUrl: string;
  onChangeDiscordWebhook: (val: string) => void;
  autoAlertsEnabled: boolean;
  onToggleAutoAlerts: (enabled: boolean) => void;
  attachChartPng: boolean;
  onToggleAttachChartPng: (enabled: boolean) => void;
  pngPolicy: PngAlertPolicy;
  onChangePngPolicy: (policy: PngAlertPolicy) => void;
  sendingTestAlert: boolean;
  testAlertFeedback: { type: 'ok' | 'error'; text: string } | null;
  onSendTestAlert: () => void;
  onApplyAndRefreshDeriv: () => void;
}

function StatusBadge({
  loading,
  result,
  fallbackLabel,
}: {
  loading: boolean;
  result?: ConnectionCheckResult | null;
  fallbackLabel: string;
}) {
  if (loading) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-blue-400 font-medium">
        <Loader2 className="w-3.5 h-3.5 animate-spin" />
        Probando…
      </span>
    );
  }
  if (!result) {
    return <span className="text-xs text-slate-400 font-medium">{fallbackLabel}</span>;
  }
  if (result.status === 'ok') {
    return (
      <span className="text-xs font-mono font-semibold text-emerald-400">
        OK{result.latencyMs !== undefined ? ` · ${result.latencyMs}ms` : ''}
      </span>
    );
  }
  if (result.status === 'simulated') {
    return (
      <span className="text-xs font-mono font-semibold text-amber-400">
        Simulado{result.latencyMs !== undefined ? ` · ${result.latencyMs}ms` : ''}
      </span>
    );
  }
  return <span className="text-xs font-mono font-semibold text-rose-400">Error</span>;
}

export function ApiConfigPanel({
  serverStatus,
  symbol,
  execInterval,
  isMtfSimulated,
  btcSourceLabel,
  dxySourceLabel,
  derivAppId,
  onChangeDerivAppId,
  derivToken,
  onChangeDerivToken,
  discordWebhookUrl,
  onChangeDiscordWebhook,
  autoAlertsEnabled,
  onToggleAutoAlerts,
  attachChartPng,
  onToggleAttachChartPng,
  pngPolicy,
  onChangePngPolicy,
  sendingTestAlert,
  testAlertFeedback,
  onSendTestAlert,
  onApplyAndRefreshDeriv,
}: ApiConfigPanelProps) {
  const [showDerivToken, setShowDerivToken] = useState(false);
  const [showWebhook, setShowWebhook] = useState(false);

  const [testingDeriv, setTestingDeriv] = useState(false);
  const [derivResult, setDerivResult] = useState<ConnectionCheckResult | null>(null);

  const [testingBackup, setTestingBackup] = useState(false);
  const [backupResult, setBackupResult] = useState<ConnectionCheckResult | null>(null);

  const [testingAi, setTestingAi] = useState(false);
  const [aiResult, setAiResult] = useState<ConnectionCheckResult | null>(null);

  const handleTestDeriv = async () => {
    setTestingDeriv(true);
    try {
      const res = await testApiConnection({
        service: 'deriv',
        symbol,
        interval: execInterval,
        appId: derivAppId.trim() || undefined,
        token: derivToken.trim() || undefined,
      });
      setDerivResult(res);
    } finally {
      setTestingDeriv(false);
    }
  };

  const handleTestBackup = async () => {
    setTestingBackup(true);
    try {
      const res = await testApiConnection({ service: 'market_backup' });
      setBackupResult(res);
    } finally {
      setTestingBackup(false);
    }
  };

  const handleTestAi = async () => {
    setTestingAi(true);
    try {
      const res = await testApiConnection({ service: 'ai' });
      setAiResult(res);
    } finally {
      setTestingAi(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="pb-4 border-b border-slate-800/80">
        <h1 className="font-[var(--font-display)] text-xl font-semibold text-slate-100">
          Configuración de APIs y conexiones
        </h1>
        <p className="text-xs text-slate-400 mt-0.5">
          Probá cada integración por separado. Los tokens ingresados aquí viven únicamente en memoria (no se guardan en el navegador ni sobrescriben secretos del servidor).
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
        {/* 1. Deriv Feed */}
        <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                Deriv WebSocket (Motor M1 / M3 / M5)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                wss://ws.derivws.com/websockets/v3 · Activo: {symbol} ({execInterval.toUpperCase()})
              </p>
            </div>
            <StatusBadge
              loading={testingDeriv}
              result={derivResult}
              fallbackLabel={isMtfSimulated ? 'Simulado' : 'Listo'}
            />
          </div>

          <div className="p-5 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="deriv-appid" className="block text-xs text-slate-400 mb-1.5">
                  App ID {serverStatus.derivAppIdConfigured ? '(env configurado)' : '(público: 1089)'}
                </label>
                <input
                  id="deriv-appid"
                  type="text"
                  inputMode="numeric"
                  value={derivAppId}
                  onChange={(e) => onChangeDerivAppId(e.target.value.replace(/\D/g, '').slice(0, 8))}
                  placeholder={serverStatus.derivAppId || '1089'}
                  className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] px-3 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/70"
                />
              </div>

              <div>
                <label htmlFor="deriv-token" className="block text-xs text-slate-400 mb-1.5">
                  API Token opcional {serverStatus.derivTokenConfigured ? '(env activo)' : '(en memoria)'}
                </label>
                <div className="relative">
                  <input
                    id="deriv-token"
                    type={showDerivToken ? 'text' : 'password'}
                    autoComplete="off"
                    value={derivToken}
                    onChange={(e) => onChangeDerivToken(e.target.value)}
                    placeholder="Solo lectura (opcional)"
                    className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] pl-3 pr-9 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/70"
                  />
                  <button
                    type="button"
                    aria-label={showDerivToken ? 'Ocultar token Deriv' : 'Mostrar token Deriv'}
                    onClick={() => setShowDerivToken((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                  >
                    {showDerivToken ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            </div>

            {derivResult && (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  derivResult.status === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {derivResult.detail}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={() => void handleTestDeriv()}
                disabled={testingDeriv}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
              >
                <PlugZap className="w-3.5 h-3.5" />
                Probar conexión
              </button>
              <button
                type="button"
                onClick={onApplyAndRefreshDeriv}
                className="px-3.5 py-2 text-xs font-medium rounded-lg border border-slate-700 bg-[#111827] hover:bg-slate-800 text-slate-200 transition-colors cursor-pointer"
              >
                Aplicar y sincronizar M1/M3
              </button>
            </div>
          </div>
        </section>

        {/* 2. Market Backup (Binance + Yahoo DXY) */}
        <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                Respaldo de Mercado (Binance / DXY)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Feeds públicos de respaldo cuando Deriv WS no está disponible.
              </p>
            </div>
            <StatusBadge
              loading={testingBackup}
              result={backupResult}
              fallbackLabel={btcSourceLabel}
            />
          </div>

          <div className="p-5 space-y-4">
            <div className="divide-y divide-slate-800/60 text-xs">
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">BTCUSDT (Binance / TradingView ref.)</span>
                <span className="font-mono text-slate-200">{btcSourceLabel}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">DX-Y.NYB (Yahoo Finance)</span>
                <span className="font-mono text-slate-200">{dxySourceLabel}</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">Fallback local</span>
                <span className="text-slate-500">Solo visual (auto-alertas bloqueadas)</span>
              </div>
            </div>

            {backupResult && (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  backupResult.status === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : backupResult.status === 'simulated'
                      ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {backupResult.detail}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleTestBackup()}
              disabled={testingBackup}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5" />
              Probar conexión
            </button>
          </div>
        </section>

        {/* 3. Discord Webhook */}
        <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                Discord Webhook (Alertas Kairos + PNG)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Reutiliza POST /api/discord · Solo cierre de vela, cooldown 5 min y sin datos simulados.
              </p>
            </div>
            <span
              className={`text-xs font-mono font-semibold ${
                discordWebhookUrl.trim() || serverStatus.discordEnvConfigured
                  ? 'text-emerald-400'
                  : 'text-slate-500'
              }`}
            >
              {serverStatus.discordEnvConfigured
                ? 'Env OK'
                : discordWebhookUrl.trim()
                  ? 'Memoria'
                  : 'Pendiente'}
            </span>
          </div>

          <div className="p-5 space-y-4">
            <div>
              <label htmlFor="cfg-discord-webhook" className="block text-xs text-slate-400 mb-1.5">
                Discord Webhook URL {serverStatus.discordEnvConfigured ? '(opcional — ya activo en servidor)' : '(en memoria)'}
              </label>
              <div className="relative">
                <input
                  id="cfg-discord-webhook"
                  type={showWebhook ? 'text' : 'password'}
                  autoComplete="off"
                  value={discordWebhookUrl}
                  onChange={(e) => onChangeDiscordWebhook(e.target.value)}
                  placeholder="https://discord.com/api/webhooks/..."
                  className="w-full rounded-lg border border-slate-800 bg-[#0B0F17] pl-3 pr-9 py-2 text-xs font-mono text-slate-100 placeholder:text-slate-600 focus:outline-none focus:border-blue-500/70"
                />
                <button
                  type="button"
                  aria-label={showWebhook ? 'Ocultar webhook' : 'Mostrar webhook'}
                  onClick={() => setShowWebhook((v) => !v)}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-200 cursor-pointer"
                >
                  {showWebhook ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                role="switch"
                aria-checked={autoAlertsEnabled && !isMtfSimulated}
                disabled={isMtfSimulated}
                onClick={() => onToggleAutoAlerts(!autoAlertsEnabled)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  autoAlertsEnabled && !isMtfSimulated
                    ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-700 bg-[#111827] text-slate-400'
                }`}
              >
                Auto-alertas: {isMtfSimulated ? 'BLOQUEADAS' : autoAlertsEnabled ? 'ACTIVAS' : 'PAUSADAS'}
              </button>

              <button
                type="button"
                role="switch"
                aria-checked={attachChartPng && !isMtfSimulated}
                disabled={isMtfSimulated}
                onClick={() => onToggleAttachChartPng(!attachChartPng)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed ${
                  attachChartPng && !isMtfSimulated
                    ? 'border-blue-500/50 bg-blue-500/15 text-blue-300'
                    : 'border-slate-700 bg-[#111827] text-slate-400'
                }`}
              >
                PNG: {attachChartPng && !isMtfSimulated ? 'SÍ' : 'NO'}
              </button>

              <div className="flex items-center gap-1 p-0.5 rounded-lg bg-[#0B0F17] border border-slate-800">
                {(
                  [
                    ['ready_caution', 'Solo READY/CAUTION'],
                    ['all', 'Todas'],
                  ] as const
                ).map(([k, lbl]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => onChangePngPolicy(k)}
                    className={`px-2 py-1 text-[11px] rounded-md transition-colors cursor-pointer ${
                      pngPolicy === k ? 'bg-slate-700 text-slate-100 font-medium' : 'text-slate-400'
                    }`}
                  >
                    {lbl}
                  </button>
                ))}
              </div>
            </div>

            {testAlertFeedback && (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  testAlertFeedback.type === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {testAlertFeedback.text}
              </div>
            )}

            <button
              type="button"
              onClick={onSendTestAlert}
              disabled={sendingTestAlert}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              {sendingTestAlert ? 'Enviando prueba…' : 'Probar alerta Kairos'}
            </button>
          </div>
        </section>

        {/* 4. AI Provider (Server-managed secret) */}
        <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
          <div className="px-5 py-3.5 border-b border-slate-800/70 flex items-center justify-between gap-2">
            <div>
              <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100">
                Proveedor de IA (Analista SMC)
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Gestionado en el servidor vía Settings &gt; Secrets (GEMINI_API_KEY).
              </p>
            </div>
            <StatusBadge
              loading={testingAi}
              result={aiResult}
              fallbackLabel={serverStatus.geminiConfigured ? 'Configurada' : 'No configurada'}
            />
          </div>

          <div className="p-5 space-y-4">
            <div className="divide-y divide-slate-800/60 text-xs">
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">Modelo activo</span>
                <span className="font-mono text-slate-200">gemini-helium</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">Variable de entorno</span>
                <span className="font-mono text-slate-200">GEMINI_API_KEY</span>
              </div>
              <div className="flex items-center justify-between py-2">
                <span className="text-slate-400">Exposición en navegador</span>
                <span className="text-emerald-400">Protegida (solo servidor)</span>
              </div>
            </div>

            {aiResult && (
              <div
                className={`rounded-lg border px-3.5 py-2.5 text-xs ${
                  aiResult.status === 'ok'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
                    : 'border-rose-500/30 bg-rose-500/10 text-rose-200'
                }`}
              >
                {aiResult.detail}
              </div>
            )}

            <button
              type="button"
              onClick={() => void handleTestAi()}
              disabled={testingAi}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg bg-[#3B82F6] hover:bg-blue-500 disabled:opacity-60 text-white transition-colors cursor-pointer"
            >
              <PlugZap className="w-3.5 h-3.5" />
              Probar conexión
            </button>
          </div>
        </section>
      </div>
    </div>
  );
}
