import type {
  Candle,
  KairosDailyLevels,
  QuantitativeOverlay,
  SmcAnalysis,
} from '../types/market';

export interface ChartSnapshotResult {
  png: string | null;
  error?: string;
}

const MAX_PNG_DATA_URL_LEN = 3_900_000; // ~2.9 MB binary after base64 decoding

/**
 * Composites one or more Lightweight Charts canvases (price, volume, RSI)
 * into a single dark institutional PNG data URL with a crisp header bar.
 */
export function captureCompositeChartPng(params: {
  title: string;
  subtitle: string;
  canvases: Array<{ canvas: HTMLCanvasElement; label?: string }>;
}): ChartSnapshotResult {
  const { title, subtitle, canvases } = params;
  try {
    const valid = canvases.filter((item) => item.canvas && item.canvas.width > 0 && item.canvas.height > 0);
    if (valid.length === 0) {
      return { png: null, error: 'El gráfico aún no tiene lienzos disponibles para capturar.' };
    }

    const headerH = 44;
    const gapH = 18;
    const padX = 16;
    const padBottom = 16;
    const targetW = Math.min(1200, Math.max(...valid.map((v) => v.canvas.width)));
    const scale = targetW / Math.max(...valid.map((v) => v.canvas.width));

    const scaledItems = valid.map((item) => {
      const w = Math.round(item.canvas.width * scale);
      const h = Math.round(item.canvas.height * scale);
      return { ...item, w, h };
    });

    const totalH =
      headerH +
      scaledItems.reduce((sum, item, idx) => sum + item.h + (idx > 0 && item.label ? gapH : 4), 0) +
      padBottom;

    const out = document.createElement('canvas');
    out.width = targetW + padX * 2;
    out.height = totalH;
    const ctx = out.getContext('2d');
    if (!ctx) {
      return { png: null, error: 'No se pudo inicializar el contexto 2D para exportar PNG.' };
    }

    // Background & outer hairline frame
    ctx.fillStyle = '#0B0F17';
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, out.width - 1, out.height - 1);

    // Header
    ctx.fillStyle = '#0E1420';
    ctx.fillRect(1, 1, out.width - 2, headerH - 1);
    ctx.fillStyle = '#F1F5F9';
    ctx.font = 'bold 14px system-ui, -apple-system, sans-serif';
    ctx.fillText(title, padX, 20);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(subtitle, padX, 36);

    let y = headerH + 6;
    scaledItems.forEach((item, idx) => {
      if (idx > 0 && item.label) {
        ctx.fillStyle = '#64748B';
        ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
        ctx.fillText(item.label, padX, y + 11);
        y += gapH;
      } else if (idx > 0) {
        y += 4;
      }
      ctx.drawImage(item.canvas, padX, y, item.w, item.h);
      ctx.strokeStyle = 'rgba(30, 41, 59, 0.8)';
      ctx.strokeRect(padX + 0.5, y + 0.5, item.w - 1, item.h - 1);
      y += item.h;
    });

    const dataUrl = out.toDataURL('image/png');
    if (!dataUrl.startsWith('data:image/png;base64,')) {
      return { png: null, error: 'El navegador no generó un PNG válido.' };
    }
    if (dataUrl.length > MAX_PNG_DATA_URL_LEN) {
      return { png: null, error: 'La captura PNG excede el tamaño máximo permitido.' };
    }
    return { png: dataUrl };
  } catch (err) {
    return {
      png: null,
      error: err instanceof Error ? err.message : 'Fallo al capturar imagen del gráfico.',
    };
  }
}

/**
 * Offscreen fallback chart renderer used when MtfChartCard is not mounted
 * (for example, auto-alerts firing while viewing Terminal/AI/Backtest tabs).
 */
export function renderChartSnapshotPng(params: {
  title: string;
  subtitle: string;
  candles: Candle[];
  smc: SmcAnalysis;
  quant: QuantitativeOverlay;
  kairosLevels: KairosDailyLevels | null;
}): ChartSnapshotResult {
  const { title, subtitle, candles, smc, quant, kairosLevels } = params;
  try {
    const visible = candles.slice(-90);
    if (visible.length < 5) {
      return { png: null, error: 'No hay suficientes velas para generar captura del gráfico.' };
    }

    const W = 960;
    const H = 560;
    const padL = 18;
    const padR = 82;
    const headerH = 52;
    const priceTop = headerH + 10;
    const priceH = 290;
    const volTop = priceTop + priceH + 22;
    const volH = 74;
    const rsiTop = volTop + volH + 22;
    const rsiH = 76;
    const plotW = W - padL - padR;

    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      return { png: null, error: 'No se pudo inicializar el canvas de respaldo.' };
    }

    // Background
    ctx.fillStyle = '#0B0F17';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = '#0E1420';
    ctx.fillRect(padL, priceTop, plotW, priceH);
    ctx.fillRect(padL, volTop, plotW, volH);
    ctx.fillRect(padL, rsiTop, plotW, rsiH);

    // Header
    ctx.fillStyle = '#F1F5F9';
    ctx.font = 'bold 15px system-ui, -apple-system, sans-serif';
    ctx.fillText(title, padL, 24);
    ctx.fillStyle = '#94A3B8';
    ctx.font = '11px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(subtitle, padL, 41);

    // Price range including nearby Kairos levels
    let minP = Math.min(...visible.map((c) => c.low));
    let maxP = Math.max(...visible.map((c) => c.high));
    const span = Math.max(maxP - minP, maxP * 0.002, 0.0001);
    minP -= span * 0.1;
    maxP += span * 0.1;
    const pSpan = maxP - minP;
    const yForPrice = (p: number) => priceTop + ((maxP - p) / pSpan) * priceH;
    const stepX = plotW / visible.length;
    const bodyW = Math.max(2, Math.floor(stepX * 0.62));
    const fmtP = (p: number) =>
      p >= 100
        ? p.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
        : p.toFixed(3);

    // Grid lines
    ctx.strokeStyle = 'rgba(148,163,184,0.08)';
    ctx.lineWidth = 1;
    for (let i = 0; i <= 4; i += 1) {
      const yy = priceTop + (priceH / 4) * i;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + plotW, yy);
      ctx.stroke();
      const val = maxP - (pSpan / 4) * i;
      ctx.fillStyle = '#64748B';
      ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(fmtP(val), padL + plotW + 6, yy + 3);
    }

    // Horizontal levels: EQH/EQL + Kairos
    const drawLevel = (price: number | null, color: string, label: string, dash: number[]) => {
      if (price === null || !Number.isFinite(price)) return;
      if (price < minP || price > maxP) return;
      const yy = yForPrice(price);
      ctx.save();
      ctx.strokeStyle = color;
      ctx.setLineDash(dash);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + plotW, yy);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = color;
      ctx.font = 'bold 10px ui-monospace, SFMono-Regular, monospace';
      ctx.fillText(`${label} ${fmtP(price)}`, padL + 6, Math.max(priceTop + 11, yy - 3));
    };

    for (const lvl of smc.liquidity.slice(0, 3)) {
      drawLevel(lvl.price, lvl.swept ? 'rgba(245,158,11,0.45)' : '#F59E0B', lvl.type, [4, 4]);
    }
    if (kairosLevels) {
      drawLevel(kairosLevels.dailyOpen, '#60A5FA', 'D.O', []);
      drawLevel(kairosLevels.asiaHigh, '#2DD4BF', 'AH', [5, 3]);
      drawLevel(kairosLevels.asiaLow, '#2DD4BF', 'AL', [5, 3]);
      drawLevel(kairosLevels.asiaMidline, 'rgba(148,163,184,0.85)', 'AML', [2, 3]);
    }

    // Candles
    visible.forEach((c, i) => {
      const cx = padL + i * stepX + stepX / 2;
      const up = c.close >= c.open;
      const color = up ? '#10B981' : '#F43F5E';
      ctx.strokeStyle = color;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(cx, yForPrice(c.high));
      ctx.lineTo(cx, yForPrice(c.low));
      ctx.stroke();

      const topY = yForPrice(Math.max(c.open, c.close));
      const botY = yForPrice(Math.min(c.open, c.close));
      ctx.fillStyle = color;
      ctx.fillRect(cx - bodyW / 2, topY, bodyW, Math.max(1.5, botY - topY));
    });

    // Volume section
    ctx.fillStyle = '#94A3B8';
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(
      `Volumen / RVOL ${quant.currentRvol.toFixed(2)}x · Compra ${quant.avgBuyRatioPct}% / Venta ${quant.avgSellRatioPct}%`,
      padL,
      volTop - 6,
    );
    const volVisible = quant.volumeSeries.slice(-visible.length);
    const maxV = Math.max(...volVisible.map((v) => v.volume), 1);
    volVisible.forEach((v, i) => {
      const cx = padL + i * stepX + stepX / 2;
      const h = (v.volume / maxV) * (volH - 6);
      ctx.fillStyle = v.isSpike
        ? v.deltaSign === 'buy'
          ? 'rgba(16,185,129,0.92)'
          : 'rgba(244,63,94,0.92)'
        : v.deltaSign === 'buy'
          ? 'rgba(16,185,129,0.35)'
          : 'rgba(244,63,94,0.35)';
      ctx.fillRect(cx - bodyW / 2, volTop + volH - h, bodyW, Math.max(1, h));
    });

    // RSI(14) section
    ctx.fillStyle = '#94A3B8';
    ctx.font = '10px ui-monospace, SFMono-Regular, monospace';
    ctx.fillText(`RSI(14) Wilder: ${quant.currentRsi.toFixed(1)}`, padL, rsiTop - 6);
    const yForRsi = (r: number) => rsiTop + ((100 - Math.max(0, Math.min(100, r))) / 100) * rsiH;
    [70, 30].forEach((lvl) => {
      const yy = yForRsi(lvl);
      ctx.save();
      ctx.setLineDash([3, 3]);
      ctx.strokeStyle = lvl === 70 ? 'rgba(244,63,94,0.45)' : 'rgba(16,185,129,0.45)';
      ctx.beginPath();
      ctx.moveTo(padL, yy);
      ctx.lineTo(padL + plotW, yy);
      ctx.stroke();
      ctx.restore();
      ctx.fillStyle = '#64748B';
      ctx.fillText(String(lvl), padL + plotW + 6, yy + 3);
    });

    const rsiMap = new Map(quant.rsiSeries.map((r) => [r.time, r.value]));
    ctx.strokeStyle = '#60A5FA';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    let started = false;
    visible.forEach((c, i) => {
      const val = rsiMap.get(c.time);
      if (val === undefined) return;
      const cx = padL + i * stepX + stepX / 2;
      const yy = yForRsi(val);
      if (!started) {
        ctx.moveTo(cx, yy);
        started = true;
      } else {
        ctx.lineTo(cx, yy);
      }
    });
    ctx.stroke();

    // Borders
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 1;
    ctx.strokeRect(padL + 0.5, priceTop + 0.5, plotW - 1, priceH - 1);
    ctx.strokeRect(padL + 0.5, volTop + 0.5, plotW - 1, volH - 1);
    ctx.strokeRect(padL + 0.5, rsiTop + 0.5, plotW - 1, rsiH - 1);

    const dataUrl = canvas.toDataURL('image/png');
    if (!dataUrl.startsWith('data:image/png;base64,')) {
      return { png: null, error: 'El navegador no generó un PNG de respaldo válido.' };
    }
    if (dataUrl.length > MAX_PNG_DATA_URL_LEN) {
      return { png: null, error: 'La captura PNG de respaldo excede el tamaño máximo.' };
    }
    return { png: dataUrl };
  } catch (err) {
    return {
      png: null,
      error: err instanceof Error ? err.message : 'Fallo al renderizar la captura PNG.',
    };
  }
}
