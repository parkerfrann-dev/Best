import { useEffect, useRef } from 'react';
import {
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  LineStyle,
  createChart,
  type IChartApi,
  type ISeriesApi,
  type UTCTimestamp,
} from 'lightweight-charts';
import type { Candle, DxyMacroFilter, Timeframe } from '../types/market';

interface DxyChartProps {
  candles: Candle[];
  dxyFilter: DxyMacroFilter;
  timeframe: Timeframe;
  sourceLabel: string;
  isSimulated: boolean;
}

export function DxyChart({
  candles,
  dxyFilter,
  timeframe,
  sourceLabel,
  isSimulated,
}: DxyChartProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const chartRef = useRef<IChartApi | null>(null);
  const seriesRef = useRef<ISeriesApi<'Candlestick'> | null>(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const chart = createChart(el, {
      layout: {
        background: { type: ColorType.Solid, color: '#0E1420' },
        textColor: '#94A3B8',
        fontFamily: 'JetBrains Mono, ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: false,
      },
      grid: {
        vertLines: { color: 'rgba(148, 163, 184, 0.05)' },
        horzLines: { color: 'rgba(148, 163, 184, 0.05)' },
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(245, 158, 11, 0.35)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1E293B',
        },
        horzLine: {
          color: 'rgba(245, 158, 11, 0.35)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#1E293B',
        },
      },
      rightPriceScale: {
        borderColor: 'rgba(148, 163, 184, 0.12)',
        scaleMargins: { top: 0.15, bottom: 0.15 },
      },
      timeScale: {
        borderColor: 'rgba(148, 163, 184, 0.12)',
        timeVisible: timeframe !== '1d',
        secondsVisible: false,
      },
      width: el.clientWidth || 640,
      height: 220,
    });

    const series = chart.addSeries(CandlestickSeries, {
      upColor: '#F59E0B',
      downColor: '#64748B',
      borderUpColor: '#F59E0B',
      borderDownColor: '#64748B',
      wickUpColor: '#F59E0B',
      wickDownColor: '#64748B',
      priceFormat: { type: 'price', precision: 3, minMove: 0.001 },
    });

    chartRef.current = chart;
    seriesRef.current = series;

    const observer = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const width = Math.floor(entry.contentRect.width);
        if (width > 0) {
          chart.applyOptions({ width });
        }
      }
    });
    observer.observe(el);

    return () => {
      observer.disconnect();
      seriesRef.current = null;
      chartRef.current = null;
      chart.remove();
    };
  }, [timeframe]);

  useEffect(() => {
    const series = seriesRef.current;
    const chart = chartRef.current;
    if (!series || !chart || candles.length === 0) return;

    series.setData(
      candles.map((c) => ({
        time: c.time as UTCTimestamp,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
      })),
    );
    chart.timeScale().fitContent();
  }, [candles]);

  const alignmentColor =
    dxyFilter.alignment === 'confluencia_alcista' || dxyFilter.alignment === 'divergencia_alcista'
      ? 'text-emerald-400'
      : dxyFilter.alignment === 'confluencia_bajista' || dxyFilter.alignment === 'divergencia_bajista'
        ? 'text-rose-400'
        : 'text-slate-300';

  return (
    <section className="rounded-xl border border-slate-800/80 bg-[#0E1420] overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-800/70">
        <div className="flex items-center gap-3 min-w-0">
          <h2 className="font-[var(--font-display)] text-sm font-semibold text-slate-100 whitespace-nowrap">
            DXY · DX-Y.NYB
          </h2>
          <span className={`text-xs whitespace-nowrap ${isSimulated ? 'text-amber-400' : 'text-slate-400'}`}>
            {sourceLabel}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs tabular-nums">
          <span className="font-mono text-slate-300">
            r ={' '}
            <span className={dxyFilter.correlation <= -0.3 ? 'text-emerald-400' : dxyFilter.correlation >= 0.3 ? 'text-amber-400' : 'text-slate-300'}>
              {dxyFilter.correlation > 0 ? '+' : ''}
              {dxyFilter.correlation.toFixed(2)}
            </span>
          </span>
          <span className={`font-medium whitespace-nowrap ${alignmentColor}`}>
            {dxyFilter.label}
          </span>
        </div>
      </div>

      <div ref={containerRef} className="w-full h-[220px]" aria-label="Gráfico secundario del índice DXY" />

      <div className="px-4 py-2.5 border-t border-slate-800/70 text-xs text-slate-400">
        {dxyFilter.summary}
      </div>
    </section>
  );
}
