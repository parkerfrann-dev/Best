import type {
  BacktestComboSummary,
  BacktestLossReason,
  BacktestMode,
  BacktestModeMetrics,
  BacktestOverfittingReport,
  BacktestResult,
  BacktestSessionBreakdown,
  BacktestSessionBucket,
  BacktestSessionFilter,
  BacktestTraceParameters,
  BacktestTrade,
  Candle,
  FairValueGap,
  IctFilterFlags,
  KairosAnalysis,
  QuantitativeOverlay,
  StructureEvent,
} from '../types/market';
import {
  computeIctContext,
  computePremiumDiscountAtBar,
  evaluateMacroWindowAtBar,
  hasRecentCisd,
  hasRecentIfvg,
} from './ictContext';
import { detectPdfCandlePatternAtBar } from './kairos';

export const DEFAULT_ICT_FILTERS: IctFilterFlags = {
  pd: false,
  cisd: false,
  ifvg: false,
  avoidMacro: false,
};

export interface BacktestOptions {
  mode: BacktestMode;
  rr: number;
  entryMode: 'midpoint' | 'edge';
  trendOnly: boolean;
  sessionFilter: BacktestSessionFilter;
  blockOnMayorInducement: boolean;
  requirePullbackTiming: boolean;
  requireVolOrRsi: boolean;
  ictFilters?: IctFilterFlags;
}

function passesIctFiltersAtBar(
  candles: Candle[],
  fvgs: FairValueGap[],
  idx: number,
  direction: 'long' | 'short',
  filters: IctFilterFlags,
): boolean {
  if (filters.avoidMacro && evaluateMacroWindowAtBar(candles[idx].time).inCautionWindow) {
    return false;
  }
  if (filters.pd) {
    const pd = computePremiumDiscountAtBar(candles, idx, 40);
    if (direction === 'long' && pd.zone === 'premium') return false;
    if (direction === 'short' && pd.zone === 'discount') return false;
  }
  if (filters.cisd && !hasRecentCisd(candles, idx, direction, 6)) {
    return false;
  }
  if (filters.ifvg && !hasRecentIfvg(candles, fvgs, idx, direction, 6)) {
    return false;
  }
  return true;
}

export interface BacktestTraceContextInput {
  pair: string;
  timeframeLabel: string;
  feedSource: string;
  isSimulated: boolean;
  kairos?: KairosAnalysis;
  quant?: QuantitativeOverlay;
}

const MODE_LABELS: Record<BacktestMode, string> = {
  CANDLE_CLOSE: 'Cierre de Vela',
  ZONE_CLOSE: 'Cierre de Zona',
  TRANSITION: 'Transición',
  FVG_LEGACY: 'FVG Legacy',
};

const ALL_MODES: BacktestMode[] = ['CANDLE_CLOSE', 'ZONE_CLOSE', 'TRANSITION', 'FVG_LEGACY'];
const GRID_RRS = [2, 5, 10];

const SESSION_BUCKETS: Array<{
  bucket: BacktestSessionBucket;
  label: string;
  windowUtc: string;
}> = [
  { bucket: 'asia', label: 'Asia', windowUtc: '00–07 UTC' },
  { bucket: 'frankfurt', label: 'Frankfurt', windowUtc: '07–08 UTC' },
  { bucket: 'london', label: 'Londres', windowUtc: '08–12 UTC' },
  { bucket: 'overlap', label: 'Overlap LON/NY', windowUtc: '12–16 UTC' },
  { bucket: 'ny', label: 'Nueva York', windowUtc: '16–21 UTC' },
  { bucket: 'close', label: 'Cierre', windowUtc: '21–00 UTC' },
];

const LOSS_REASONS: BacktestLossReason[] = [
  'SL temprano',
  'Falta de timing',
  'Bloqueo HTF',
  'Whipsaw',
  'SL estructural',
];

function classifySessionBucket(unixSec: number): BacktestSessionBucket {
  const hour = new Date(unixSec * 1000).getUTCHours();
  if (hour < 7) return 'asia';
  if (hour === 7) return 'frankfurt';
  if (hour < 12) return 'london';
  if (hour < 16) return 'overlap';
  if (hour < 21) return 'ny';
  return 'close';
}

function emptyLossBreakdown(): Record<BacktestLossReason, number> {
  return {
    'SL temprano': 0,
    'Falta de timing': 0,
    'Bloqueo HTF': 0,
    Whipsaw: 0,
    'SL estructural': 0,
  };
}

function computeDominantLossReason(
  breakdown: Record<BacktestLossReason, number>,
): BacktestLossReason | 'Sin pérdidas' {
  let best: BacktestLossReason | 'Sin pérdidas' = 'Sin pérdidas';
  let maxCount = 0;
  for (const r of LOSS_REASONS) {
    if (breakdown[r] > maxCount) {
      maxCount = breakdown[r];
      best = r;
    }
  }
  return best;
}

function classifyLossReason(
  candles: Candle[],
  signalBar: number,
  entryBar: number,
  exitBar: number | undefined,
  direction: 'long' | 'short',
): BacktestLossReason {
  if (isBlockedByMayorInducementAtBar(candles, signalBar, direction)) {
    return 'Bloqueo HTF';
  }
  if (signalBar >= 20) {
    const ref = candles.slice(Math.max(0, signalBar - 28), Math.max(1, signalBar - 8));
    const recent = candles.slice(Math.max(0, signalBar - 8), Math.min(candles.length, entryBar + 1));
    if (ref.length >= 6 && recent.length >= 2) {
      const refHi = Math.max(...ref.map((c) => c.high));
      const refLo = Math.min(...ref.map((c) => c.low));
      const sweptBoth =
        recent.some((c) => c.high > refHi) && recent.some((c) => c.low < refLo);
      if (sweptBoth) return 'Whipsaw';
    }
  }
  if (!passesPullbackTimingAtBar(candles, signalBar, direction)) {
    return 'Falta de timing';
  }
  const barsHeld = exitBar !== undefined ? Math.max(0, exitBar - entryBar) : 99;
  if (barsHeld <= 3) {
    return 'SL temprano';
  }
  return 'SL estructural';
}

function getBiasAtBar(structure: StructureEvent[], barIndex: number): 'alcista' | 'bajista' | 'rango' {
  let bias: 'alcista' | 'bajista' | 'rango' = 'rango';
  for (const ev of structure) {
    if (ev.barIndex <= barIndex) {
      bias = ev.direction === 'bullish' ? 'alcista' : 'bajista';
    } else {
      break;
    }
  }
  return bias;
}

function passesSessionFilter(unixSec: number, filter: BacktestSessionFilter): boolean {
  if (filter === 'all') return true;
  const hour = new Date(unixSec * 1000).getUTCHours();
  if (filter === 'killzone') {
    // London Killzone (07-10 UTC) + London/NY Overlap (12-16 UTC)
    return (hour >= 7 && hour < 10) || (hour >= 12 && hour < 16);
  }
  // Post-Asia (London + NY: 07-21 UTC)
  return hour >= 7 && hour < 21;
}

/**
 * Checks if a recent Mayor/daily sweep opposes the trade direction.
 * Directly reflects CLASE_1 p.10-11: daily/weekly inducement invalidates counter-trend LTF zones.
 */
function isBlockedByMayorInducementAtBar(
  candles: Candle[],
  idx: number,
  direction: 'long' | 'short',
): boolean {
  if (idx < 30) return false;
  const refWindow = candles.slice(Math.max(0, idx - 60), Math.max(1, idx - 12));
  const recentWindow = candles.slice(Math.max(0, idx - 12), idx + 1);
  if (refWindow.length < 10) return false;

  const refHigh = Math.max(...refWindow.map((c) => c.high));
  const refLow = Math.min(...refWindow.map((c) => c.low));

  if (direction === 'long') {
    const sweptMayorHigh = recentWindow.some((c) => c.high > refHigh);
    const rejectedBackDown = candles[idx].close < refHigh;
    return sweptMayorHigh && rejectedBackDown;
  }
  const sweptMayorLow = recentWindow.some((c) => c.low < refLow);
  const rejectedBackUp = candles[idx].close > refLow;
  return sweptMayorLow && rejectedBackUp;
}

/**
 * Evaluates Timing del Pullback (CLASE_1 p.7) at bar `idx`:
 * - Long: must have pushed up to a prior high/supply before pulling back toward discount/demand
 * - Short: must have pushed down to a prior low/demand before pulling back toward premium/supply
 */
function passesPullbackTimingAtBar(
  candles: Candle[],
  idx: number,
  direction: 'long' | 'short',
): boolean {
  if (idx < 16) return true;
  const lookback = candles.slice(Math.max(0, idx - 20), idx);
  const hi = Math.max(...lookback.map((c) => c.high));
  const lo = Math.min(...lookback.map((c) => c.low));
  const mid = (hi + lo) / 2;

  if (direction === 'long') {
    const tappedUpperHalf = lookback.some((c) => c.high >= mid + (hi - lo) * 0.25);
    const pulledBack = candles[idx].low <= mid + (hi - lo) * 0.1;
    return tappedUpperHalf && pulledBack;
  }
  const tappedLowerHalf = lookback.some((c) => c.low <= mid - (hi - lo) * 0.25);
  const pulledBack = candles[idx].high >= mid - (hi - lo) * 0.1;
  return tappedLowerHalf && pulledBack;
}

function passesVolOrRsiAtBar(
  quant: QuantitativeOverlay | undefined,
  barTime: number,
  direction: 'long' | 'short',
): boolean {
  if (!quant) return true;
  const volPt = quant.volumeSeries.find((v) => v.time === barTime);
  if (volPt && volPt.rvol >= 1.25) return true;
  const divAligned = quant.divergences.some(
    (d) =>
      Math.abs(d.time - barTime) <= 60 * 30 &&
      ((direction === 'long' && d.kind === 'bullish') ||
        (direction === 'short' && d.kind === 'bearish')),
  );
  return divAligned;
}

function evaluateTradeOutcome(
  candles: Candle[],
  entryBar: number,
  direction: 'long' | 'short',
  entryPrice: number,
  stopLoss: number,
  rr: number,
): { outcome: BacktestTrade['outcome']; exitBar?: number; exitTime?: number; takeProfit: number; rMultiple: number } {
  const isLong = direction === 'long';
  const risk = Math.abs(entryPrice - stopLoss);
  const takeProfit = isLong ? entryPrice + risk * rr : entryPrice - risk * rr;

  let outcome: BacktestTrade['outcome'] = 'open';
  let exitBar: number | undefined;
  let exitTime: number | undefined;

  // Conservative rule: always verify Stop Loss before Take Profit on the same bar
  for (let i = entryBar; i < candles.length; i += 1) {
    const c = candles[i];
    if (isLong) {
      if (c.low <= stopLoss) {
        outcome = 'loss';
        exitBar = i;
        exitTime = c.time;
        break;
      }
      if (i > entryBar && c.high >= takeProfit) {
        outcome = 'win';
        exitBar = i;
        exitTime = c.time;
        break;
      }
    } else {
      if (c.high >= stopLoss) {
        outcome = 'loss';
        exitBar = i;
        exitTime = c.time;
        break;
      }
      if (i > entryBar && c.low <= takeProfit) {
        outcome = 'win';
        exitBar = i;
        exitTime = c.time;
        break;
      }
    }
  }

  const rMultiple = outcome === 'win' ? rr : outcome === 'loss' ? -1 : 0;
  return { outcome, exitBar, exitTime, takeProfit, rMultiple };
}

function computeStatsForTrades(
  mode: BacktestMode,
  candles: Candle[],
  trades: BacktestTrade[],
  counters: {
    blockedByHtf: number;
    blockedByTiming: number;
    blockedBySession: number;
    blockedByVolRsi: number;
    blockedByIct: number;
  },
): {
  metrics: BacktestModeMetrics;
  equityCurve: Array<{ time: number; equity: number }>;
  lossBreakdown: Record<BacktestLossReason, number>;
  dominantLossReason: BacktestLossReason | 'Sin pérdidas';
} {
  let wins = 0;
  let losses = 0;
  let open = 0;
  let netR = 0;
  let grossWinR = 0;
  let grossLossR = 0;
  let peakR = 0;
  let maxDrawdownR = 0;

  const equityCurve: Array<{ time: number; equity: number }> = [];
  if (candles.length > 0) {
    equityCurve.push({ time: candles[0].time, equity: 0 });
  }

  const lossBreakdown = emptyLossBreakdown();
  for (const t of trades) {
    if (t.outcome === 'win') {
      wins += 1;
      netR += t.rMultiple;
      grossWinR += t.rMultiple;
      peakR = Math.max(peakR, netR);
      maxDrawdownR = Math.max(maxDrawdownR, peakR - netR);
      equityCurve.push({ time: t.exitTime ?? t.entryTime, equity: Number(netR.toFixed(2)) });
    } else if (t.outcome === 'loss') {
      losses += 1;
      netR += t.rMultiple;
      grossLossR += Math.abs(t.rMultiple);
      peakR = Math.max(peakR, netR);
      maxDrawdownR = Math.max(maxDrawdownR, peakR - netR);
      lossBreakdown[t.lossReason ?? 'SL estructural'] += 1;
      equityCurve.push({ time: t.exitTime ?? t.entryTime, equity: Number(netR.toFixed(2)) });
    } else {
      open += 1;
    }
  }

  const closed = wins + losses;
  const winRate = closed > 0 ? Number(((wins / closed) * 100).toFixed(1)) : 0;
  const expectancyR = closed > 0 ? Number((netR / closed).toFixed(2)) : 0;
  const profitFactor =
    grossLossR > 0 ? Number((grossWinR / grossLossR).toFixed(2)) : grossWinR > 0 ? null : 0;
  const dominantLossReason = computeDominantLossReason(lossBreakdown);

  return {
    metrics: {
      mode,
      label: MODE_LABELS[mode],
      total: trades.length,
      wins,
      losses,
      open,
      winRate,
      netR: Number(netR.toFixed(2)),
      expectancyR,
      maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
      profitFactor,
      dominantLossReason,
      ...counters,
    },
    equityCurve,
    lossBreakdown,
    dominantLossReason,
  };
}

function buildSessionBreakdown(tradesAsc: BacktestTrade[]): BacktestSessionBreakdown[] {
  return SESSION_BUCKETS.map(({ bucket, label, windowUtc }) => {
    const group = tradesAsc.filter((t) => (t.sessionBucket ?? classifySessionBucket(t.entryTime)) === bucket);
    let wins = 0;
    let losses = 0;
    let open = 0;
    let netR = 0;
    let grossWinR = 0;
    let grossLossR = 0;
    let peakR = 0;
    let maxDrawdownR = 0;
    const lossMap = emptyLossBreakdown();

    for (const t of group) {
      if (t.outcome === 'win') {
        wins += 1;
        netR += t.rMultiple;
        grossWinR += t.rMultiple;
        peakR = Math.max(peakR, netR);
        maxDrawdownR = Math.max(maxDrawdownR, peakR - netR);
      } else if (t.outcome === 'loss') {
        losses += 1;
        netR += t.rMultiple;
        grossLossR += Math.abs(t.rMultiple);
        peakR = Math.max(peakR, netR);
        maxDrawdownR = Math.max(maxDrawdownR, peakR - netR);
        lossMap[t.lossReason ?? 'SL estructural'] += 1;
      } else {
        open += 1;
      }
    }

    const closed = wins + losses;
    return {
      bucket,
      label,
      windowUtc,
      total: group.length,
      wins,
      losses,
      open,
      winRate: closed > 0 ? Number(((wins / closed) * 100).toFixed(1)) : 0,
      expectancyR: closed > 0 ? Number((netR / closed).toFixed(2)) : 0,
      netR: Number(netR.toFixed(2)),
      maxDrawdownR: Number(maxDrawdownR.toFixed(2)),
      profitFactor:
        grossLossR > 0 ? Number((grossWinR / grossLossR).toFixed(2)) : grossWinR > 0 ? null : 0,
      dominantLossReason: computeDominantLossReason(lossMap),
    };
  });
}

function buildOverfittingReport(
  closedTrades: number,
  sessionBreakdown: BacktestSessionBreakdown[],
  isSimulatedData: boolean,
): BacktestOverfittingReport {
  const sampleLevel: BacktestOverfittingReport['sampleLevel'] =
    closedTrades < 15
      ? 'insuficiente'
      : closedTrades < 30
        ? 'pequena'
        : closedTrades < 50
          ? 'moderada'
          : 'solida';

  let dominantSessionLabel: string | null = null;
  let dominantClosed = 0;
  for (const s of sessionBreakdown) {
    const c = s.wins + s.losses;
    if (c > dominantClosed) {
      dominantClosed = c;
      dominantSessionLabel = s.label;
    }
  }
  const dominantSessionSharePct =
    closedTrades > 0 ? Math.round((dominantClosed / closedTrades) * 100) : 0;
  const singleSessionDominant = closedTrades >= 3 && dominantSessionSharePct >= 70;

  const warnings: string[] = [];
  if (sampleLevel === 'insuficiente') {
    warnings.push(`Muestra insuficiente (${closedTrades} trades cerrados, mín. recomendado 30–50): alto riesgo de sobreajuste.`);
  } else if (sampleLevel === 'pequena') {
    warnings.push(`Muestra chica (${closedTrades} trades cerrados): validar entre 30 y 50 operaciones cerradas antes de concluir.`);
  } else if (sampleLevel === 'moderada') {
    warnings.push(`Muestra moderada (${closedTrades} trades cerrados): ideal ampliar a 50+ para mayor robustez.`);
  }
  if (singleSessionDominant && dominantSessionLabel) {
    warnings.push(
      `Dependencia de un solo régimen: ${dominantSessionSharePct}% de los trades cerrados ocurrieron en ${dominantSessionLabel}.`,
    );
  }
  if (isSimulatedData) {
    warnings.push('Feed simulado activo: revalidar obligatoriamente en velas cerradas reales.');
  }

  return {
    sampleLevel,
    closedTrades,
    singleSessionDominant,
    dominantSessionLabel,
    dominantSessionSharePct,
    isSimulatedData,
    requiresClosedCandleValidation: isSimulatedData || sampleLevel !== 'solida' || singleSessionDominant,
    warnings,
  };
}

function runSingleMode(
  mode: BacktestMode,
  closedCandles: Candle[],
  fvgs: FairValueGap[],
  structure: StructureEvent[],
  atr: number,
  options: BacktestOptions,
  quant?: QuantitativeOverlay,
): {
  trades: BacktestTrade[];
  tradesAsc: BacktestTrade[];
  metrics: BacktestModeMetrics;
  equityCurve: Array<{ time: number; equity: number }>;
  lossBreakdown: Record<BacktestLossReason, number>;
  dominantLossReason: BacktestLossReason | 'Sin pérdidas';
} {
  const {
    rr,
    entryMode,
    trendOnly,
    sessionFilter,
    blockOnMayorInducement,
    requirePullbackTiming,
    requireVolOrRsi,
  } = options;
  const ictFilters = options.ictFilters ?? DEFAULT_ICT_FILTERS;
  const anyIctFilterOn =
    ictFilters.pd || ictFilters.cisd || ictFilters.ifvg || ictFilters.avoidMacro;
  const trades: BacktestTrade[] = [];
  const counters = {
    blockedByHtf: 0,
    blockedByTiming: 0,
    blockedBySession: 0,
    blockedByVolRsi: 0,
    blockedByIct: 0,
  };
  const buffer = atr > 0 ? atr * 0.12 : 0;
  let lastExitBar = -1;

  if (mode === 'FVG_LEGACY') {
    for (const fvg of fvgs) {
      if (fvg.barIndex >= closedCandles.length - 1 || fvg.barIndex < lastExitBar) continue;
      if (!passesSessionFilter(fvg.time, sessionFilter)) {
        counters.blockedBySession += 1;
        continue;
      }

      const direction: 'long' | 'short' = fvg.direction === 'bullish' ? 'long' : 'short';
      if (trendOnly) {
        const bias = getBiasAtBar(structure, fvg.barIndex);
        if ((bias === 'alcista' && direction !== 'long') || (bias === 'bajista' && direction !== 'short') || bias === 'rango') {
          continue;
        }
      }
      if (blockOnMayorInducement && isBlockedByMayorInducementAtBar(closedCandles, fvg.barIndex, direction)) {
        counters.blockedByHtf += 1;
        continue;
      }
      if (requirePullbackTiming && !passesPullbackTimingAtBar(closedCandles, fvg.barIndex, direction)) {
        counters.blockedByTiming += 1;
        continue;
      }
      if (requireVolOrRsi && !passesVolOrRsiAtBar(quant, fvg.time, direction)) {
        counters.blockedByVolRsi += 1;
        continue;
      }
      if (anyIctFilterOn && !passesIctFiltersAtBar(closedCandles, fvgs, fvg.barIndex, direction, ictFilters)) {
        counters.blockedByIct += 1;
        continue;
      }

      const isLong = direction === 'long';
      const entryPrice = entryMode === 'midpoint' ? fvg.midpoint : isLong ? fvg.top : fvg.bottom;
      const stopLoss = isLong ? fvg.bottom - buffer : fvg.top + buffer;
      const risk = Math.abs(entryPrice - stopLoss);
      if (risk <= 0 || risk / entryPrice > 0.08 || risk / entryPrice < 0.0004) continue;

      let entryBar = -1;
      const maxWait = Math.min(closedCandles.length - 1, fvg.barIndex + 35);
      for (let i = fvg.barIndex + 1; i <= maxWait; i += 1) {
        const c = closedCandles[i];
        if ((isLong && c.low <= entryPrice) || (!isLong && c.high >= entryPrice)) {
          entryBar = i;
          break;
        }
      }
      if (entryBar === -1) continue;

      const evalRes = evaluateTradeOutcome(closedCandles, entryBar, direction, entryPrice, stopLoss, rr);
      const entryTime = closedCandles[entryBar].time;
      const barsHeld = evalRes.exitBar !== undefined ? Math.max(0, evalRes.exitBar - entryBar) : undefined;
      trades.push({
        id: `FVG-${fvg.barIndex}`,
        mode,
        patternLabel: 'FVG Legacy',
        fvgId: fvg.id,
        direction,
        entryTime,
        exitTime: evalRes.exitTime,
        entryPrice: Number(entryPrice.toFixed(entryPrice >= 100 ? 2 : 3)),
        stopLoss: Number(stopLoss.toFixed(stopLoss >= 100 ? 2 : 3)),
        takeProfit: Number(evalRes.takeProfit.toFixed(evalRes.takeProfit >= 100 ? 2 : 3)),
        outcome: evalRes.outcome,
        rMultiple: evalRes.rMultiple,
        fvgSizePct: fvg.sizePct,
        entryMode,
        filterNotes: 'Mitigación FVG heredada',
        sessionBucket: classifySessionBucket(entryTime),
        barsHeld,
        lossReason:
          evalRes.outcome === 'loss'
            ? classifyLossReason(closedCandles, fvg.barIndex, entryBar, evalRes.exitBar, direction)
            : undefined,
      });
      lastExitBar = evalRes.exitBar !== undefined ? Math.max(lastExitBar, evalRes.exitBar) : closedCandles.length;
    }
  } else if (mode === 'CANDLE_CLOSE' || mode === 'ZONE_CLOSE') {
    for (let idx = 8; idx < closedCandles.length - 1; idx += 1) {
      if (idx < lastExitBar) continue;
      const match = detectPdfCandlePatternAtBar(closedCandles, idx, atr);
      if (!match || match.mode !== mode) continue;

      const bar = closedCandles[idx];
      if (!passesSessionFilter(bar.time, sessionFilter)) {
        counters.blockedBySession += 1;
        continue;
      }
      if (trendOnly) {
        const bias = getBiasAtBar(structure, idx);
        if ((bias === 'alcista' && match.direction !== 'long') || (bias === 'bajista' && match.direction !== 'short') || bias === 'rango') {
          continue;
        }
      }
      if (blockOnMayorInducement && isBlockedByMayorInducementAtBar(closedCandles, idx, match.direction)) {
        counters.blockedByHtf += 1;
        continue;
      }
      if (requirePullbackTiming && !passesPullbackTimingAtBar(closedCandles, idx, match.direction)) {
        counters.blockedByTiming += 1;
        continue;
      }
      if (requireVolOrRsi && !passesVolOrRsiAtBar(quant, bar.time, match.direction)) {
        counters.blockedByVolRsi += 1;
        continue;
      }
      if (anyIctFilterOn && !passesIctFiltersAtBar(closedCandles, fvgs, idx, match.direction, ictFilters)) {
        counters.blockedByIct += 1;
        continue;
      }

      const isLong = match.direction === 'long';
      const entryPrice =
        mode === 'CANDLE_CLOSE'
          ? match.entryPrice
          : entryMode === 'midpoint'
            ? (match.imbalanceTop + match.imbalanceBottom) / 2
            : isLong
              ? match.imbalanceTop
              : match.imbalanceBottom;
      const stopLoss = isLong ? match.stopLoss - buffer : match.stopLoss + buffer;
      const risk = Math.abs(entryPrice - stopLoss);
      if (risk <= 0 || risk / entryPrice > 0.08 || risk / entryPrice < 0.0003) continue;

      let entryBar = idx;
      if (mode === 'ZONE_CLOSE') {
        entryBar = -1;
        const maxWait = Math.min(closedCandles.length - 1, idx + 20);
        for (let i = idx + 1; i <= maxWait; i += 1) {
          const c = closedCandles[i];
          if ((isLong && c.low <= entryPrice) || (!isLong && c.high >= entryPrice)) {
            entryBar = i;
            break;
          }
        }
        if (entryBar === -1) continue;
      }

      const evalRes = evaluateTradeOutcome(closedCandles, entryBar, match.direction, entryPrice, stopLoss, rr);
      const entryTime = closedCandles[entryBar].time;
      const barsHeld = evalRes.exitBar !== undefined ? Math.max(0, evalRes.exitBar - entryBar) : undefined;
      trades.push({
        id: `${mode === 'CANDLE_CLOSE' ? 'CV' : 'CZ'}-${idx}`,
        mode,
        patternLabel: `${MODE_LABELS[mode]} · ${match.rejectionLabel}`,
        fvgId: `${mode}-${idx}`,
        direction: match.direction,
        entryTime,
        exitTime: evalRes.exitTime,
        entryPrice: Number(entryPrice.toFixed(entryPrice >= 100 ? 2 : 3)),
        stopLoss: Number(stopLoss.toFixed(stopLoss >= 100 ? 2 : 3)),
        takeProfit: Number(evalRes.takeProfit.toFixed(evalRes.takeProfit >= 100 ? 2 : 3)),
        outcome: evalRes.outcome,
        rMultiple: evalRes.rMultiple,
        fvgSizePct: match.imbalancePct,
        entryMode,
        filterNotes: match.detail,
        sessionBucket: classifySessionBucket(entryTime),
        barsHeld,
        lossReason:
          evalRes.outcome === 'loss'
            ? classifyLossReason(closedCandles, idx, entryBar, evalRes.exitBar, match.direction)
            : undefined,
      });
      lastExitBar = evalRes.exitBar !== undefined ? Math.max(lastExitBar, evalRes.exitBar) : closedCandles.length;
    }
  } else {
    // TRANSITION: internal CHoCH / BOS + pullback into POI following compression
    for (const ev of structure) {
      if (ev.barIndex >= closedCandles.length - 2 || ev.barIndex < lastExitBar) continue;
      if (!passesSessionFilter(ev.time, sessionFilter)) {
        counters.blockedBySession += 1;
        continue;
      }
      const direction: 'long' | 'short' = ev.direction === 'bullish' ? 'long' : 'short';
      const isLong = direction === 'long';
      if (blockOnMayorInducement && isBlockedByMayorInducementAtBar(closedCandles, ev.barIndex, direction)) {
        counters.blockedByHtf += 1;
        continue;
      }
      if (requirePullbackTiming && !passesPullbackTimingAtBar(closedCandles, ev.barIndex, direction)) {
        counters.blockedByTiming += 1;
        continue;
      }
      if (requireVolOrRsi && !passesVolOrRsiAtBar(quant, ev.time, direction)) {
        counters.blockedByVolRsi += 1;
        continue;
      }
      if (anyIctFilterOn && !passesIctFiltersAtBar(closedCandles, fvgs, ev.barIndex, direction, ictFilters)) {
        counters.blockedByIct += 1;
        continue;
      }

      // Find nearest matching FVG created around the transition, or use structural pullback zone
      const nearFvg = fvgs.find(
        (f) =>
          f.direction === ev.direction &&
          f.barIndex >= Math.max(0, ev.barIndex - 6) &&
          f.barIndex <= ev.barIndex + 3,
      );
      const lookback = closedCandles.slice(Math.max(0, ev.barIndex - 8), ev.barIndex + 1);
      const refStop = isLong
        ? nearFvg
          ? nearFvg.bottom
          : Math.min(...lookback.map((c) => c.low))
        : nearFvg
          ? nearFvg.top
          : Math.max(...lookback.map((c) => c.high));
      const entryPrice = nearFvg
        ? entryMode === 'midpoint'
          ? nearFvg.midpoint
          : isLong
            ? nearFvg.top
            : nearFvg.bottom
        : ev.price;
      const stopLoss = isLong ? refStop - buffer : refStop + buffer;
      const risk = Math.abs(entryPrice - stopLoss);
      if (risk <= 0 || risk / entryPrice > 0.08 || risk / entryPrice < 0.0003) continue;

      let entryBar = -1;
      const maxWait = Math.min(closedCandles.length - 1, ev.barIndex + 25);
      for (let i = ev.barIndex + 1; i <= maxWait; i += 1) {
        const c = closedCandles[i];
        if ((isLong && c.low <= entryPrice) || (!isLong && c.high >= entryPrice)) {
          entryBar = i;
          break;
        }
      }
      if (entryBar === -1) continue;

      const evalRes = evaluateTradeOutcome(closedCandles, entryBar, direction, entryPrice, stopLoss, rr);
      const entryTime = closedCandles[entryBar].time;
      const barsHeld = evalRes.exitBar !== undefined ? Math.max(0, evalRes.exitBar - entryBar) : undefined;
      trades.push({
        id: `TR-${ev.barIndex}`,
        mode,
        patternLabel: `Transición · ${ev.kind}`,
        fvgId: nearFvg?.id ?? ev.id,
        direction,
        entryTime,
        exitTime: evalRes.exitTime,
        entryPrice: Number(entryPrice.toFixed(entryPrice >= 100 ? 2 : 3)),
        stopLoss: Number(stopLoss.toFixed(stopLoss >= 100 ? 2 : 3)),
        takeProfit: Number(evalRes.takeProfit.toFixed(evalRes.takeProfit >= 100 ? 2 : 3)),
        outcome: evalRes.outcome,
        rMultiple: evalRes.rMultiple,
        fvgSizePct: nearFvg?.sizePct ?? Number(((risk / entryPrice) * 100).toFixed(2)),
        entryMode,
        filterNotes: `${ev.kind} interno + retroceso al POI`,
        sessionBucket: classifySessionBucket(entryTime),
        barsHeld,
        lossReason:
          evalRes.outcome === 'loss'
            ? classifyLossReason(closedCandles, ev.barIndex, entryBar, evalRes.exitBar, direction)
            : undefined,
      });
      lastExitBar = evalRes.exitBar !== undefined ? Math.max(lastExitBar, evalRes.exitBar) : closedCandles.length;
    }
  }

  const { metrics, equityCurve, lossBreakdown, dominantLossReason } = computeStatsForTrades(
    mode,
    closedCandles,
    trades,
    counters,
  );
  return {
    trades: [...trades].reverse(),
    tradesAsc: trades,
    metrics,
    equityCurve,
    lossBreakdown,
    dominantLossReason,
  };
}

/**
 * Multi-mode Kairos backtest strictly evaluating CLOSED candles (excludes live forming bar)
 * and computing comparative metrics across CANDLE_CLOSE, ZONE_CLOSE, TRANSITION, and FVG_LEGACY.
 */
export function runKairosBacktest(
  candles: Candle[],
  fvgs: FairValueGap[],
  structure: StructureEvent[],
  atr: number,
  options: BacktestOptions,
  quant?: QuantitativeOverlay,
  traceInput?: BacktestTraceContextInput,
): BacktestResult {
  const closedCandles = candles.length > 25 ? candles.slice(0, -1) : candles;
  const resultsByMode = new Map<BacktestMode, ReturnType<typeof runSingleMode>>();

  for (const m of ALL_MODES) {
    resultsByMode.set(
      m,
      runSingleMode(m, closedCandles, fvgs, structure, atr, { ...options, mode: m }, quant),
    );
  }

  const active = resultsByMode.get(options.mode)!;
  const modeComparison = ALL_MODES.map((m) => resultsByMode.get(m)!.metrics);
  const sessionBreakdown = buildSessionBreakdown(active.tradesAsc);

  // Build compact combination grid (4 modes × RR 2/5/10) using active filters
  const combinationGrid: BacktestComboSummary[] = [];
  for (const m of ALL_MODES) {
    for (const gridRr of GRID_RRS) {
      const run =
        gridRr === options.rr
          ? resultsByMode.get(m)!
          : runSingleMode(
              m,
              closedCandles,
              fvgs,
              structure,
              atr,
              { ...options, mode: m, rr: gridRr },
              quant,
            );
      const closed = run.metrics.wins + run.metrics.losses;
      combinationGrid.push({
        key: `${m}-1:${gridRr}-${options.sessionFilter}`,
        mode: m,
        modeLabel: MODE_LABELS[m],
        rr: gridRr,
        sessionFilter: options.sessionFilter,
        total: run.metrics.total,
        closed,
        winRate: run.metrics.winRate,
        expectancyR: run.metrics.expectancyR,
        netR: run.metrics.netR,
        maxDrawdownR: run.metrics.maxDrawdownR,
        profitFactor: run.metrics.profitFactor,
        dominantLossReason: run.dominantLossReason,
        smallSample: closed < 30,
      });
    }
  }

  const closedCount = active.metrics.wins + active.metrics.losses;
  const overfitting = buildOverfittingReport(
    closedCount,
    sessionBreakdown,
    traceInput?.isSimulated ?? false,
  );

  const activeSessionsCovered =
    options.sessionFilter === 'all'
      ? ['Asia', 'Frankfurt', 'Londres', 'Overlap LON/NY', 'Nueva York', 'Cierre']
      : options.sessionFilter === 'killzone'
        ? ['Frankfurt (07–08)', 'Londres KZ (08–10)', 'Overlap LON/NY (12–16)']
        : ['Frankfurt', 'Londres', 'Overlap LON/NY', 'Nueva York'];

  const ictFilters = options.ictFilters ?? DEFAULT_ICT_FILTERS;
  const ictContext = computeIctContext(closedCandles, fvgs);
  const kairos = traceInput?.kairos;
  const traceQuant = traceInput?.quant ?? quant;
  const trace: BacktestTraceParameters | undefined = traceInput
    ? {
        pair: traceInput.pair,
        timeframeLabel: traceInput.timeframeLabel,
        feedSource: traceInput.feedSource,
        isSimulated: traceInput.isSimulated,
        closedCandlesOnly: true,
        evaluatedClosedCandles: closedCandles.length,
        mode: options.mode,
        rr: options.rr,
        entryMode: options.entryMode,
        trendOnly: options.trendOnly,
        sessionFilter: options.sessionFilter,
        activeSessionsCovered,
        asiaPattern: kairos?.asiaPattern ?? 'N/D',
        asiaLevels: {
          ah: kairos?.levels.asiaHigh ?? null,
          al: kairos?.levels.asiaLow ?? null,
          aml: kairos?.levels.asiaMidline ?? null,
          dailyOpen: kairos?.levels.dailyOpen ?? null,
        },
        inducement: {
          dominantTier: kairos?.dominantInducementTier ?? 'Ninguno',
          htfBlocked: kairos?.htfBlocked ?? false,
          blockOnMayorInducement: options.blockOnMayorInducement,
          countsByTier: {
            mayor: kairos ? kairos.inducements.filter((i) => i.tier === 'Mayor').length : 0,
            medium: kairos ? kairos.inducements.filter((i) => i.tier === 'Medium').length : 0,
            minor: kairos ? kairos.inducements.filter((i) => i.tier === 'Minor').length : 0,
          },
        },
        pullbackTiming: {
          filterRequired: options.requirePullbackTiming,
          currentlyOk: kairos ? kairos.pullbackTimingOk : null,
        },
        vector: {
          detected: kairos?.vector.detected ?? false,
          direction: kairos?.vector.direction ?? 'none',
          prioritizeS2d: Boolean(kairos?.vector.prioritizeS2d),
          maxRvol: kairos ? kairos.vector.maxRvol : null,
        },
        volumeRsi: {
          filterRequired: options.requireVolOrRsi,
          currentRvol: traceQuant ? traceQuant.currentRvol : null,
          recentSpikes: traceQuant ? traceQuant.recentSpikes : null,
          currentRsi: traceQuant ? traceQuant.currentRsi : null,
          lastDivergence: traceQuant?.lastDivergence
            ? `${traceQuant.lastDivergence.kind} (RSI ${traceQuant.lastDivergence.rsi.toFixed(1)})`
            : null,
        },
        cooldownRule: 'Sin solapamiento de posiciones (backtest) · 5 min por POI en alertas reales',
        ictContext: {
          pdZone: ictContext.pdZone,
          pdPct: ictContext.pdPct,
          cisd: ictContext.cisd,
          ifvg: ictContext.ifvg,
          lrlrDirection: ictContext.lrlr.direction,
          lrlrCount: ictContext.lrlr.count,
          lrlrTargetPrice: ictContext.lrlr.targetPrice,
          macroCaution: ictContext.macro.inCautionWindow,
          macroWindowLabel: ictContext.macro.windowLabel,
          dataHigh: ictContext.dataHigh,
          dataLow: ictContext.dataLow,
          smtNote: ictContext.smtNote,
          filtersEnabled: ictFilters,
        },
      }
    : undefined;

  return {
    mode: options.mode,
    rr: options.rr,
    entryMode: options.entryMode,
    trendOnly: options.trendOnly,
    sessionFilter: options.sessionFilter,
    blockOnMayorInducement: options.blockOnMayorInducement,
    requirePullbackTiming: options.requirePullbackTiming,
    requireVolOrRsi: options.requireVolOrRsi,
    total: active.metrics.total,
    wins: active.metrics.wins,
    losses: active.metrics.losses,
    open: active.metrics.open,
    winRate: active.metrics.winRate,
    netR: active.metrics.netR,
    expectancyR: active.metrics.expectancyR,
    maxDrawdownR: active.metrics.maxDrawdownR,
    profitFactor: active.metrics.profitFactor,
    blockedByHtf: active.metrics.blockedByHtf,
    blockedByTiming: active.metrics.blockedByTiming,
    blockedBySession: active.metrics.blockedBySession,
    blockedByVolRsi: active.metrics.blockedByVolRsi,
    blockedByIct: active.metrics.blockedByIct ?? 0,
    ictFilters,
    ictContext,
    evaluatedClosedCandles: closedCandles.length,
    trades: active.trades,
    equityCurve: active.equityCurve,
    modeComparison,
    lossBreakdown: active.lossBreakdown,
    dominantLossReason: active.dominantLossReason,
    sessionBreakdown,
    combinationGrid,
    overfitting,
    trace,
  };
}

// Legacy alias kept for compatibility with callers expecting runFvgBacktest
export function runFvgBacktest(
  candles: Candle[],
  fvgs: FairValueGap[],
  structure: StructureEvent[],
  atr: number,
  options: { rr: number; entryMode: 'midpoint' | 'edge'; trendOnly: boolean },
): BacktestResult {
  return runKairosBacktest(candles, fvgs, structure, atr, {
    ...options,
    mode: 'FVG_LEGACY',
    sessionFilter: 'all',
    blockOnMayorInducement: false,
    requirePullbackTiming: false,
    requireVolOrRsi: false,
  });
}
