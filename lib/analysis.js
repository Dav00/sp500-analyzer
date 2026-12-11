import { SMA, EMA, RSI, MACD, Bollinger, ATR, OBV, annVol, drawdowns, pctReturn } from "./indicators.js";

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const s = v => (v == null || !isFinite(v)) ? null : v;

// ============ Motor de analisis multi-metodo ============
// Cada metodo produce una puntuacion -100..100 (pesimismo..optimismo) y una justificacion.
export function analyzeSeries(closes, highs, lows, volumes) {
  const i = closes.length - 1;
  const price = closes[i];

  // --- 1) Analisis de tendencia (SMA 50/200, golden cross) ---
  const sma50 = SMA(closes, 50), sma200 = SMA(closes, 200);
  const t50 = s(sma50[i]), t200 = s(sma200[i]);
  const trendMethods = [];
  let trendScore = 0;
  if (t50 != null && t200 != null) {
    const cross = t50 > t200 ? 40 : -40;
    const above200 = price > t200 ? 30 : -30;
    const slope = s(sma50[i] / sma50[i - 21] - 1) ?? 0;
    const slopeScore = clamp(slope * 400, -30, 30);
    trendScore = clamp(cross + above200 + slopeScore, -100, 100);
    trendMethods.push(`Golden cross: ${t50 > t200 ? "SÍ (SMA50 > SMA200)" : "NO (SMA50 < SMA200)"}`);
    trendMethods.push(`Precio vs SMA200: ${((price / t200 - 1) * 100).toFixed(1)}%`);
    trendMethods.push(`Pendiente SMA50 (1m): ${(slope * 100).toFixed(1)}%`);
  }

  // --- 2) Momentum (rendimientos 3/6/12m + MACD) ---
  const r63 = s(pctReturn(closes, 63)), r126 = s(pctReturn(closes, 126)), r252 = s(pctReturn(closes, 252));
  const macd = MACD(closes);
  const h = s(macd.hist[i]);
  let momentumScore = 0;
  if (r63 != null) momentumScore += clamp(r63 * 180, -30, 30);
  if (r126 != null) momentumScore += clamp(r126 * 120, -25, 25);
  if (r252 != null) momentumScore += clamp(r252 * 70, -25, 25);
  if (h != null) momentumScore += clamp(h / price * 1500, -20, 20);
  momentumScore = clamp(momentumScore, -100, 100);
  const momentumMethods = [];
  if (r63 != null) momentumMethods.push(`Retorno 3m: ${(r63 * 100).toFixed(1)}% | 6m: ${(r126 * 100)?.toFixed(1)}% | 12m: ${(r252 * 100)?.toFixed(1)}%`);
  if (h != null) momentumMethods.push(`Histograma MACD: ${h.toFixed(2)} (${h > 0 ? "impulso alcista" : "impulso bajista"})`);

  // --- 3) Reversión a la media (RSI + Bandas de Bollinger) ---
  const rsi = RSI(closes);
  const rsiV = s(rsi[i]);
  const bb = Bollinger(closes);
  const bbPos = (bb.upper[i] != null) ? (price - bb.lower[i]) / (bb.upper[i] - bb.lower[i]) : null;
  let reversionScore = 0;
  if (rsiV != null) {
    // Comprar barato: RSI bajo puntua bien, RSI alto penaliza
    reversionScore += clamp((50 - rsiV) * 2.2, -50, 50);
  }
  if (bbPos != null) {
    reversionScore += clamp((0.5 - bbPos) * 100, -40, 40);
  }
  reversionScore = clamp(reversionScore, -100, 100);
  const reversionMethods = [];
  if (rsiV != null) reversionMethods.push(`RSI(14): ${rsiV.toFixed(1)} → ${rsiV < 30 ? "sobreventa" : rsiV > 70 ? "sobrecompra" : "zona neutral"}`);
  if (bbPos != null) reversionMethods.push(`Posición en Bollinger: ${(bbPos * 100).toFixed(0)}% del canal`);

  // --- 4) Riesgo / volatilidad (ATR, vol anualizada, drawdown) ---
  const atr = ATR(highs, lows, closes);
  const atrPct = s(atr[i]) != null ? atr[i] / price : null;
  const vol = s(annVol(closes));
  const dd = drawdowns(closes);
  let riskScore = 0;
  // Menor volatilidad = mejor calidad (recompensa la estabilidad)
  if (vol != null) riskScore += clamp((0.45 - vol) * 300, -50, 50);
  if (atrPct != null) riskScore += clamp((0.04 - atrPct) * 800, -30, 30);
  if (dd.currentDD != null) riskScore += clamp(dd.currentDD * 300, -20, 20); // cerca de maximos = fortaleza
  riskScore = clamp(riskScore, -100, 100);
  const riskMethods = [];
  if (vol != null) riskMethods.push(`Volatilidad anualizada: ${(vol * 100).toFixed(1)}%`);
  if (atrPct != null) riskMethods.push(`ATR(14): ${(atrPct * 100).toFixed(2)}% del precio`);
  riskMethods.push(`Drawdown actual: ${(dd.currentDD * 100).toFixed(1)}% | Máximo histórico: ${(dd.maxDD * 100).toFixed(1)}%`);

  // --- 5) Flujo de volumen (OBV + sobretension de volumen) ---
  const obv = OBV(closes, volumes);
  const obvTrend = s(obv[i] - obv[i - 21]) != null ? Math.sign(obv[i] - obv[i - 21]) : 0;
  const avgVol = volumes.slice(-20).reduce((a, b) => a + b, 0) / 20;
  const volSurge = volumes[i] / (avgVol || 1);
  let volumeScore = 0;
  volumeScore += obvTrend * 45;
  // Subida con volumen alto refuerza; bajada con volumen alto castiga
  const dir1m = Math.sign(price - closes[i - 21] || 1);
  volumeScore += clamp((volSurge - 1) * 40, -25, 25) * dir1m;
  volumeScore = clamp(volumeScore, -100, 100);
  const volumeMethods = [];
  volumeMethods.push(`Tendencia OBV 1m: ${obvTrend > 0 ? "acumulación" : obvTrend < 0 ? "distribución" : "plana"}`);
  volumeMethods.push(`Volumen hoy vs media 20d: x${volSurge.toFixed(2)}`);

  const methods = {
    tendencia: { score: trendScore, notes: trendMethods, weight: 0.25 },
    momentum: { score: momentumScore, notes: momentumMethods, weight: 0.25 },
    reversion: { score: reversionScore, notes: reversionMethods, weight: 0.15 },
    riesgo: { score: riskScore, notes: riskMethods, weight: 0.15 },
    volumen: { score: volumeScore, notes: volumeMethods, weight: 0.20 }
  };

  // --- Puntuacion compuesta -100..100 -> 0..100 ---
  const composite = Object.values(methods).reduce((acc, m) => acc + m.score * m.weight, 0);
  const score0to100 = Math.round(((composite + 100) / 2) * 10) / 10;

  // --- Recomendacion ---
  let advice, confidence;
  if (score0to100 >= 72) { advice = "COMPRAR FUERTE"; confidence = Math.min(95, 60 + (score0to100 - 72) * 1.5); }
  else if (score0to100 >= 58) { advice = "COMPRAR"; confidence = 55 + (score0to100 - 58) * 1.2; }
  else if (score0to100 >= 42) { advice = "MANTENER"; confidence = 50; }
  else if (score0to100 >= 28) { advice = "VENDER"; confidence = 55 + (58 - score0to100); }
  else { advice = "VENDER FUERTE"; confidence = Math.min(95, 60 + (28 - score0to100) * 1.5); }
  confidence = Math.round(confidence);

  // Niveles de operacion (soporte/resistencia aproximados y stop por ATR)
  const stop = price - (atr[i] ?? price * 0.03) * 2;
  const target = price + (atr[i] ?? price * 0.03) * 4;
  const support = Math.min(...closes.slice(-63));
  const resistance = Math.max(...closes.slice(-63));

  return {
    price,
    score: score0to100,
    advice,
    confidence,
    methods,
    indicators: {
      sma50: t50, sma200: t200, rsi: rsiV, macdHist: h,
      atrPct, annVol: vol, currentDD: dd.currentDD, maxDD: dd.maxDD,
      support, resistance, stop, target,
      ret3m: r63, ret6m: r126, ret12m: r252
    },
    series: {
      closes: closes.slice(-750),
      sma50: sma50.slice(-750),
      sma200: sma200.slice(-750),
      bollUpper: bb.upper.slice(-750),
      bollLower: bb.lower.slice(-750),
      rsi: rsi.slice(-750),
      macdHist: macd.hist.slice(-750),
      macdLine: macd.line.slice(-750),
      macdSignal: macd.signal.slice(-750),
      volumes: volumes.slice(-750)
    }
  };
}
