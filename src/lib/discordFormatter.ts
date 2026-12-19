import type {
  BacktestResult,
  Candle,
  DerivSymbol,
  DxyMacroFilter,
  IctContextSnapshot,
  KairosAnalysis,
  MtfVerdict,
  OrderBookCompactSummary,
  QuantitativeOverlay,
  SessionInfo,
  SmcAnalysis,
  Timeframe,
  ZoneConfirmation,
} from '../types/market';
export { formatKairosDiscordAlert } from './kairosAlerts';

export function formatPrice(value: number, decimals = 2): string {
  if (!Number.isFinite(value)) return '—';
  return value.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

export function buildAiAnalysisContext(params: {
  timeframe: Timeframe;
  btcCandles: Candle[];
  btcSource: string;
  dxySource: string;
  session: SessionInfo;
  smc: SmcAnalysis;
  dxyFilter: DxyMacroFilter;
  backtest: BacktestResult;
}): Record<string, unknown> {
  const { timeframe, btcCandles, btcSource, dxySource, session, smc, dxyFilter, backtest } = params;
  const lastCandle = btcCandles[btcCandles.length - 1];
  const recentHigh = btcCandles.length > 0 ? Math.max(...btcCandles.slice(-40).map((c) => c.high)) : 0;
  const recentLow = btcCandles.length > 0 ? Math.min(...btcCandles.slice(-40).map((c) => c.low)) : 0;

  return {
    par: 'BTCUSDT',
    timeframe,
    fuenteDatos: { btc: btcSource, dxy: dxySource },
    precioActual: lastCandle?.close ?? 0,
    rangoReciente40Velas: {
      maximo: Number(recentHigh.toFixed(2)),
      minimo: Number(recentLow.toFixed(2)),
    },
    atr14: smc.atr,
    sesionUtc: {
      nombre: session.name,
      ventana: session.windowUtc,
      enKillzone: session.isKillzone,
      etiquetaKillzone: session.killzoneLabel,
      horaUtc: session.utcTimeString,
    },
    estructuraSMC: {
      sesgo: smc.bias,
      ultimoEvento: smc.lastStructure
        ? {
            tipo: smc.lastStructure.kind,
            direccion: smc.lastStructure.direction,
            nivel: smc.lastStructure.price,
          }
        : null,
      ultimosEventos: smc.structure.slice(-4).map((e) => ({
        tipo: e.kind,
        direccion: e.direction,
        nivel: e.price,
      })),
    },
    liquidez: {
      eqh: smc.liquidity
        .filter((l) => l.type === 'EQH')
        .slice(0, 3)
        .map((l) => ({ precio: l.price, toques: l.touches, barrida: l.swept })),
      eql: smc.liquidity
        .filter((l) => l.type === 'EQL')
        .slice(0, 3)
        .map((l) => ({ precio: l.price, toques: l.touches, barrida: l.swept })),
    },
    fvgsActivos: smc.fvgs
      .filter((f) => f.mitigation !== 'mitigated')
      .slice(-5)
      .map((f) => ({
        direccion: f.direction,
        techo: f.top,
        equilibrio50: f.midpoint,
        piso: f.bottom,
        tamañoPct: f.sizePct,
        estado: f.mitigation,
      })),
    orderBlocksVigentes: smc.orderBlocks
      .filter((ob) => !ob.mitigated)
      .slice(-4)
      .map((ob) => ({
        direccion: ob.direction,
        techo: ob.top,
        piso: ob.bottom,
        impulsoPct: ob.impulsePct,
      })),
    filtroMacroDXY: {
      precioDxy: dxyFilter.dxyPrice,
      cambioDxyPct: dxyFilter.dxyChangePct,
      cambioBtcPct: dxyFilter.btcChangePct,
      correlacionPearson: dxyFilter.correlation,
      estado: dxyFilter.label,
      resumen: dxyFilter.summary,
    },
    backtestFvg: {
      modo: backtest.mode,
      rrObjetivo: `1:${backtest.rr}`,
      modoEntrada: backtest.entryMode === 'midpoint' ? '50% CE' : 'Borde proximal',
      soloTendencia: backtest.trendOnly,
      filtroSesion: backtest.sessionFilter,
      wins: backtest.wins,
      losses: backtest.losses,
      open: backtest.open,
      winRatePct: backtest.winRate,
      netoR: backtest.netR,
      expectancyR: backtest.expectancyR,
      maxDrawdownR: backtest.maxDrawdownR,
      profitFactor: backtest.profitFactor,
    },
  };
}

export function buildMtfAiContext(params: {
  symbol: DerivSymbol;
  execInterval?: '1m' | '3m';
  m5Source: string;
  m1Source: string;
  m5Candles: Candle[];
  m1Candles: Candle[];
  m5Smc: SmcAnalysis;
  m1Smc: SmcAnalysis;
  m5Quant: QuantitativeOverlay;
  m1Quant: QuantitativeOverlay;
  zones: ZoneConfirmation[];
  verdict: MtfVerdict;
  kairos?: KairosAnalysis;
  session: SessionInfo;
}): Record<string, unknown> {
  const {
    symbol,
    execInterval = '1m',
    m5Source,
    m1Source,
    m5Candles,
    m1Candles,
    m5Smc,
    m1Smc,
    m5Quant,
    m1Quant,
    zones,
    verdict,
    kairos,
    session,
  } = params;

  const lastM1Price = m1Candles[m1Candles.length - 1]?.close ?? 0;
  const lastM5Price = m5Candles[m5Candles.length - 1]?.close ?? 0;

  return {
    activo: symbol,
    motorEjecucion: `${execInterval.toUpperCase()} (respaldo M5)`,
    fuentes: { m5: m5Source, ejecucion: m1Source },
    sesionUtc: {
      nombre: session.name,
      ventana: session.windowUtc,
      enKillzone: session.isKillzone,
      etiquetaKillzone: session.killzoneLabel,
      horaUtc: session.utcTimeString,
    },
    precioActualEjecucion: lastM1Price,
    precioActualM5: lastM5Price,
    veredictoMultitemporal: verdict,
    kairos: kairos
      ? {
          semaforoEstado: kairos.alertState,
          accionCorta: kairos.actionShort,
          nivelesCicloDiario: kairos.levels,
          pautaAsia: kairos.asiaPattern,
          escenario: kairos.scenario,
          notaEscenario: kairos.scenarioNote,
          inducementDominante: kairos.dominantInducementTier,
          inducementsActivos: kairos.inducements.slice(0, 6),
          bloqueoHtf: kairos.htfBlocked,
          razonBloqueoHtf: kairos.htfBlockReason,
          timingPullbackOk: kairos.pullbackTimingOk,
          notaTiming: kairos.pullbackTimingNote,
          vector: kairos.vector,
          gatilloAlCierre: kairos.trigger,
        }
      : null,
    estructuraM5Principal: {
      sesgo: m5Smc.bias,
      atr14: m5Smc.atr,
      ultimoEvento: m5Smc.lastStructure,
      orderBlocksVigentes: m5Smc.orderBlocks
        .filter((o) => !o.mitigated)
        .slice(-3)
        .map((o) => ({ direccion: o.direction, piso: o.bottom, techo: o.top, impulsoPct: o.impulsePct })),
      liquidez: m5Smc.liquidity.slice(0, 4).map((l) => ({ tipo: l.type, precio: l.price, barrida: l.swept })),
      rsi14: m5Quant.currentRsi,
      rvolActual: m5Quant.currentRvol,
      picosVolumenRecientes: m5Quant.recentSpikes,
      luchaCompradorVendedorPct: { compra: m5Quant.avgBuyRatioPct, venta: m5Quant.avgSellRatioPct },
      ultimaDivergenciaRsi: m5Quant.lastDivergence,
    },
    ejecucionM1Deriv: {
      sesgo: m1Smc.bias,
      atr14: m1Smc.atr,
      ultimoEvento: m1Smc.lastStructure,
      orderBlocksVigentes: m1Smc.orderBlocks
        .filter((o) => !o.mitigated)
        .slice(-3)
        .map((o) => ({ direccion: o.direction, piso: o.bottom, techo: o.top, impulsoPct: o.impulsePct })),
      liquidez: m1Smc.liquidity.slice(0, 4).map((l) => ({ tipo: l.type, precio: l.price, barrida: l.swept })),
      rsi14: m1Quant.currentRsi,
      rvolActual: m1Quant.currentRvol,
      picosVolumenRecientes: m1Quant.recentSpikes,
      luchaCompradorVendedorPct: { compra: m1Quant.avgBuyRatioPct, venta: m1Quant.avgSellRatioPct },
      ultimaDivergenciaRsi: m1Quant.lastDivergence,
    },
    validacionZonas: zones.map((z) => ({
      tf: z.timeframe,
      tipo: z.zoneType,
      rango: z.priceRangeLabel,
      rvol: z.rvol,
      luchaCompraVentaPct: `${z.buyPct}/${z.sellPct}`,
      divergenciaRsi: z.divergenceLabel,
      estado: z.verdict,
      diagnostico: z.reason,
    })),
  };
}

export function buildDiscordSummary(params: {
  timeframe: Timeframe;
  btcPrice: number;
  session: SessionInfo;
  smc: SmcAnalysis;
  dxyFilter: DxyMacroFilter;
  backtest: BacktestResult;
  aiReport?: string;
  sourceLabel?: string;
}): {
  text: string;
  fields: Array<{ name: string; value: string; inline?: boolean }>;
  color: number;
} {
  const { timeframe, btcPrice, session, smc, dxyFilter, backtest, aiReport, sourceLabel } = params;

  const eqh = smc.liquidity.find((l) => l.type === 'EQH' && !l.swept);
  const eql = smc.liquidity.find((l) => l.type === 'EQL' && !l.swept);
  const activeFvgs = smc.fvgs.filter((f) => f.mitigation !== 'mitigated').slice(-2);

  const fields: Array<{ name: string; value: string; inline?: boolean }> = [
    { name: 'BTCUSDT', value: `$${formatPrice(btcPrice)} (${timeframe})`, inline: true },
    {
      name: 'Sesión UTC',
      value: `${session.shortName}${session.isKillzone ? ` · ${session.killzoneLabel ?? 'Killzone'}` : ''}`,
      inline: true,
    },
    {
      name: 'Estructura SMC',
      value: `${smc.bias.toUpperCase()}${smc.lastStructure ? ` (${smc.lastStructure.kind} ${smc.lastStructure.direction === 'bullish' ? '↑' : '↓'})` : ''}`,
      inline: true,
    },
    {
      name: 'DXY (DX-Y.NYB)',
      value: `${dxyFilter.dxyPrice.toFixed(2)} (${dxyFilter.dxyChangePct >= 0 ? '+' : ''}${dxyFilter.dxyChangePct}%) · r=${dxyFilter.correlation}`,
      inline: true,
    },
    {
      name: 'Filtro Macro',
      value: dxyFilter.label,
      inline: true,
    },
    {
      name: `Backtest FVG (1:${backtest.rr})`,
      value: `${backtest.wins}W / ${backtest.losses}L / ${backtest.open}O · ${backtest.winRate}% (${backtest.netR >= 0 ? '+' : ''}${backtest.netR}R)`,
      inline: true,
    },
    {
      name: 'Liquidez Clave',
      value: `EQH: ${eqh ? `$${formatPrice(eqh.price)}` : 'N/A'} | EQL: ${eql ? `$${formatPrice(eql.price)}` : 'N/A'}`,
      inline: false,
    },
  ];

  if (activeFvgs.length > 0) {
    fields.push({
      name: 'FVG Activos',
      value: activeFvgs
        .map(
          (f) =>
            `${f.direction === 'bullish' ? 'Alcista' : 'Bajista'}: $${formatPrice(f.bottom)} – $${formatPrice(f.top)} (CE $${formatPrice(f.midpoint)})`,
        )
        .join('\n'),
      inline: false,
    });
  }

  const headerLines = [
    `**Meridian SMC — BTCUSDT (${timeframe}) · ${session.utcTimeString}**`,
    `Precio: $${formatPrice(btcPrice)} | Sesgo: ${smc.bias.toUpperCase()} | Sesión: ${session.shortName}${session.isKillzone ? ` (${session.killzoneLabel ?? 'Killzone'})` : ''}`,
    `DXY: ${dxyFilter.dxyPrice.toFixed(2)} (${dxyFilter.label}, corr ${dxyFilter.correlation})`,
    `Liquidez -> EQH: ${eqh ? `$${formatPrice(eqh.price)}` : 'N/A'} · EQL: ${eql ? `$${formatPrice(eql.price)}` : 'N/A'}`,
    `Backtest FVG 1:${backtest.rr} -> ${backtest.wins}W / ${backtest.losses}L / ${backtest.open}O | WR ${backtest.winRate}% | Neto ${backtest.netR >= 0 ? '+' : ''}${backtest.netR}R`,
  ];

  if (sourceLabel) {
    headerLines.push(`Fuente: ${sourceLabel}`);
  }

  const text = aiReport
    ? `${headerLines.join('\n')}\n\n${aiReport}`
    : `${headerLines.join('\n')}\n\n${dxyFilter.summary}`;

  const color =
    smc.bias === 'alcista' ? 0x10b981 : smc.bias === 'bajista' ? 0xf43f5e : 0xf59e0b;

  return { text, fields, color };
}

/**
 * Compact JSON payload for the dedicated automatic watcher AI reviewer.
 * Contains strictly summarized Kairos, RSI/volume, and ICT context labels — no raw ticks or secrets.
 */
export function buildWatcherAiPayload(params: {
  pair: string;
  execInterval: '1m' | '3m';
  sourceLabel: string;
  session: SessionInfo;
  kairos: KairosAnalysis;
  execQuant: QuantitativeOverlay;
  m5Bias: 'alcista' | 'bajista' | 'rango';
  ictContext: IctContextSnapshot;
  lastPrice: number;
  orderBook?: OrderBookCompactSummary | null;
}): Record<string, unknown> {
  const {
    pair,
    execInterval,
    sourceLabel,
    session,
    kairos,
    execQuant,
    m5Bias,
    ictContext,
    lastPrice,
    orderBook,
  } = params;
  const topInd = kairos.inducements[0] ?? null;

  return {
    par: pair,
    temporalidad: `${execInterval.toUpperCase()} (respaldo M5)`,
    fuente: sourceLabel,
    precioCierre: Number(lastPrice.toFixed(2)),
    velaCerradaUtc: kairos.lastClosedCandleTime
      ? new Date(kairos.lastClosedCandleTime * 1000).toISOString()
      : null,
    sesion: {
      nombre: session.shortName,
      enKillzone: session.isKillzone,
      ventanaUtc: session.windowUtc,
      etiqueta: session.killzoneLabel,
    },
    estadoKairos: kairos.alertState,
    respaldoM5: m5Bias,
    pautaAsia: kairos.asiaPattern,
    escenario: kairos.scenario,
    niveles: {
      ah: kairos.levels.asiaHigh,
      al: kairos.levels.asiaLow,
      aml: kairos.levels.asiaMidline,
      dailyOpen: kairos.levels.dailyOpen,
      pdh: kairos.levels.pdh,
      pdl: kairos.levels.pdl,
    },
    inducement: {
      jerarquiaDominante: kairos.dominantInducementTier,
      formacion: topInd?.formation ?? null,
      etiqueta: topInd?.label ?? null,
      direccion: topInd?.direction ?? null,
      bloqueoHtf: kairos.htfBlocked,
      motivoBloqueoHtf: kairos.htfBlockReason,
    },
    timingPullback: {
      ok: kairos.pullbackTimingOk,
      nota: kairos.pullbackTimingNote,
    },
    vector: {
      detectado: kairos.vector.detected,
      direccion: kairos.vector.direction,
      priorizarS2d: Boolean(kairos.vector.prioritizeS2d),
      maxRvol: kairos.vector.maxRvol,
    },
    gatillo: {
      tipo: kairos.trigger.kind,
      direccion: kairos.trigger.direction,
      confirmado: kairos.trigger.confirmed,
      poi: kairos.trigger.poiLabel,
      detalle: kairos.trigger.detail,
    },
    rsi: {
      valor: Number(execQuant.currentRsi.toFixed(1)),
      divergencia: execQuant.lastDivergence
        ? {
            tipo: execQuant.lastDivergence.kind,
            rsi: execQuant.lastDivergence.rsi,
          }
        : null,
    },
    volumenRelativo: {
      rvolActual: Number(execQuant.currentRvol.toFixed(2)),
      picosRecientes: execQuant.recentSpikes,
      compraPct: execQuant.avgBuyRatioPct,
      ventaPct: execQuant.avgSellRatioPct,
    },
    ictContext: {
      pdZone: ictContext.pdZone,
      pdPct: ictContext.pdPct,
      cisd: ictContext.cisd,
      ifvg: ictContext.ifvg,
      lrlr: ictContext.lrlr,
      macro: ictContext.macro,
      dataHigh: ictContext.dataHigh,
      dataLow: ictContext.dataLow,
      smtNote: ictContext.smtNote,
    },
    libroOrdenesBtc: orderBook
      ? {
          fuente: orderBook.market === 'futures' ? 'Futuros USDⓈ-M' : 'Spot',
          estado: orderBook.status,
          spreadUsd: orderBook.spreadUsd,
          spreadBps: orderBook.spreadBps,
          imbalance05Pct: orderBook.imbalance05Pct,
          imbalance10Pct: orderBook.imbalance10Pct,
          murallaArriba: orderBook.nearestWallAbove,
          murallaAbajo: orderBook.nearestWallBelow,
          delta1mNetoKUsd: orderBook.delta1mNetNotionalK,
          delta5mNetoKUsd: orderBook.delta5mNetNotionalK,
          delta1mCompraPct: orderBook.delta1mBuyPct,
          delta5mCompraPct: orderBook.delta5mBuyPct,
        }
      : null,
    accionTecnica: kairos.actionShort,
  };
}
