import { SMA, RSI, MACD, ATR } from "./indicators.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// Precalcula los indicadores una vez por serie (para backtesting eficiente)
export function swingPrecompute(closes, highs, lows, volumes) {
  return {
    closes, highs, lows, volumes,
    sma50: SMA(closes, 50),
    sma200: SMA(closes, 200),
    rsi: RSI(closes),
    macdHist: MACD(closes).hist,
    atr: ATR(highs, lows, closes)
  };
}

// Evalua el setup de swing en el dia i usando indicadores precalculados.
// Devuelve {score, ctx, cyc, trig, rrScore, tags, stop, target} o null si no hay datos.
export function swingAt(pre, i) {
  const { closes, highs, lows, volumes, sma50, sma200, rsi, macdHist, atr } = pre;
  if (i < 260) return null;
  const price = closes[i];
  const rsiV = rsi[i], h = macdHist[i], atrV = atr[i];
  if (rsiV == null || h == null || atrV == null || sma50[i] == null || sma200[i] == null) return null;

  // soporte/resistencia de 63 dias (ventana movil)
  let support = Infinity, resistance = -Infinity;
  for (let k = i - 62; k <= i; k++) {
    if (closes[k] < support) support = closes[k];
    if (closes[k] > resistance) resistance = closes[k];
  }
  const avgVol = (volumes[i] + volumes[i - 1] + volumes[i - 2] + volumes[i - 3] + volumes[i - 4] + volumes[i - 5] + volumes[i - 6] + volumes[i - 7] + volumes[i - 8] + volumes[i - 9] + volumes[i - 10] + volumes[i - 11] + volumes[i - 12] + volumes[i - 13] + volumes[i - 14] + volumes[i - 15] + volumes[i - 16] + volumes[i - 17] + volumes[i - 18] + volumes[i - 19]) / 20;

  // --- 1) Contexto de tendencia ---
  let ctx = 0;
  ctx += price > sma200[i] ? 45 : -45;
  ctx += sma50[i] > sma200[i] ? 30 : -30;
  ctx += clamp((sma50[i] / sma50[i - 21] - 1) * 400, -25, 25);
  ctx = clamp(ctx, -100, 100);

  // --- 2) Momento del ciclo ---
  let cyc;
  if (rsiV > 70) cyc = -70;
  else if (rsiV > 65) cyc = -20;
  else if (rsiV < 35) cyc = -35;
  else cyc = 100 - Math.abs(rsiV - 52) * 6;
  cyc = clamp(cyc, -100, 100);

  // --- 3) Gatillo ---
  let trig = 0;
  const tags = [];
  let crossed = false;
  for (let k = Math.max(0, i - 4); k <= i; k++) {
    if (macdHist[k] != null && macdHist[k] <= 0) crossed = true;
  }
  if (h > 0 && crossed) { trig += 50; tags.push("cruce MACD al alza"); }
  const low5 = Math.min(lows[i - 4], lows[i - 3], lows[i - 2], lows[i - 1], lows[i]);
  if (support < price && low5 < support * 1.03 && price > support * 1.01) { trig += 25; tags.push("rebote en soporte"); }
  let volTag = false;
  for (let k = i - 2; k <= i; k++) {
    if (closes[k] > closes[k - 1] && volumes[k] > avgVol * 1.4) { volTag = true; break; }
  }
  if (volTag) { trig += 25; tags.push("volumen alcista"); }
  const ret5 = price / closes[i - 5] - 1;
  if (ret5 < -0.06) trig -= 20;
  trig = clamp(trig, -100, 100);

  // --- 4) Riesgo/beneficio ---
  const stop = Math.min(price - 1.5 * atrV, support * 0.99);
  const target = price + 3 * atrV;
  const rr = (target - price) / ((price - stop) || 1e-9);
  const rrScore = clamp((rr - 1) * 60, -100, 100);

  const composite = ctx * 0.30 + cyc * 0.25 + trig * 0.25 + rrScore * 0.20;
  const score = Math.round(((composite + 100) / 2) * 10) / 10;

  return { score, ctx, cyc, trig, rrScore, tags, stop, target, rr };
}

// Version para el escaner en vivo (ultima vela): envuelve precompute + swingAt
export function swingSetup(closes, highs, lows, volumes) {
  const i = closes.length - 1;
  if (i < 260) return null;
  const pre = swingPrecompute(closes, highs, lows, volumes);
  const s = swingAt(pre, i);
  if (!s) return null;
  const price = closes[i];
  let setup, setupKey, setupLabel;
  if (s.score >= 70) { setup = "COMPRA CORTO PLAZO"; setupKey = "strong"; setupLabel = "Fuerte"; }
  else if (s.score >= 58) { setup = "COMPRA VIGILAR"; setupKey = "watch"; setupLabel = "Vigilar"; }
  else if (s.score >= 42) { setup = "NEUTRO"; setupKey = "neutral"; setupLabel = "Neutro"; }
  else if (s.score >= 28) { setup = "EVITAR"; setupKey = "avoid"; setupLabel = "Evitar"; }
  else { setup = "FUERA"; setupKey = "out"; setupLabel = "Fuera"; }
  const rsiV = pre.rsi[i];
  const above200 = price > pre.sma200[i];
  const aligned = pre.sma50[i] > pre.sma200[i];
  const riskPct = (price - s.stop) / price;
  const rewardPct = (s.target - price) / price;
  const horizon = rsiV < 55 ? "2–6 semanas" : "2–4 semanas";
  const horizonNote = rsiV < 55 ? "retroceso sano" : "continuación";
  return {
    price,
    score: s.score,
    setup,
    setupKey,
    setupLabel,
    factors: {
      trend: Math.round((s.ctx + 100) / 2),
      cycle: Math.round((s.cyc + 100) / 2),
      trigger: Math.round((s.trig + 100) / 2),
      rr: Math.round((s.rrScore + 100) / 2),
      rsi: Math.round(rsiV * 10) / 10,
      above200,
      aligned
    },
    entry: price,
    stop: s.stop,
    target: s.target,
    rr: s.rr,
    riskPct,
    rewardPct,
    support: Math.min(...closes.slice(-63)),
    resistance: Math.max(...closes.slice(-63)),
    horizon,
    horizonNote,
    tags: s.tags.length ? s.tags : ["sin gatillo claro"],
    checklist: [
      `Tendencia: ${above200 ? "sobre SMA200" : "bajo SMA200"} · medias ${aligned ? "alineadas" : "cruzadas"}`,
      `RSI(14): ${rsiV.toFixed(1)} → ${rsiV > 70 ? "sobrecompra" : rsiV < 35 ? "caída fuerte" : "zona operable"}`,
      `Gatillo: ${s.tags.length ? s.tags.join(" · ") : "sin reactivación clara"}`,
      `R/B ${s.rr.toFixed(2)}: riesgo ${(riskPct * 100).toFixed(1)}% vs objetivo ${(rewardPct * 100).toFixed(1)}%`
    ]
  };
}
