import { analyzeSeries } from "./analysis.js";

const clampSel = (v, a, b) => Math.max(a, Math.min(b, v));

// ============ Motor de backtesting ============
// Estrategia: el primer dia habil de cada mes, calcula la puntuacion multi-metodo
// de cada accion del universo usando SOLO datos anteriores a esa fecha, elige las N
// mejores y las mantiene con peso igual hasta la siguiente reevaluacion.
// Opciones anti-sobreajuste:
//  - momentum 12-1: refuerza el retorno a 12 meses excluyendo el mes mas reciente
//    (evita comprar las que acaban de explotar al alza; anomalia documentada academicamente)
//  - filtro de valoracion: descarta acciones con P/E (trailing) superior al maximo
// Se compara con comprar y mantener el benchmark (SPY).
export async function backtest(histories, benchmarkHistory, { topN = 5, years = 8, rebalanceFreq = 21, costPct = 0.001, buffer = 3, useMom121 = false, maxPE = null, volTarget = null, useEbitda = false, fundamentals = {} } = {}) {
  // histories: { ticker: {dates, closes, highs, lows, volumes} }
  const dates = benchmarkHistory.dates;
  const closes = benchmarkHistory.closes;
  // indice del primer dia en el que todas las series tienen suficientes datos
  const startDate = new Date(); startDate.setFullYear(startDate.getFullYear() - years);
  const startIdx = dates.findIndex(d => new Date(d) >= startDate);
  if (startIdx < 0) throw new Error("No hay datos para el periodo solicitado");

  const tickerDates = new Map();
  for (const [t, h] of Object.entries(histories)) {
    tickerDates.set(t, new Map(h.dates.map((d, i) => [d, i])));
  }

  let equity = 1, bench = 1;
  const equityCurve = [], benchCurve = [], curveDates = [], holdingsLog = [];
  const portfolio = new Map(); // ticker -> shares
  let cash = 1;
  let rebalances = 0;

  // snapshots de valor de cartera por dia del benchmark
  let lastPortfolioValue = 1;
  for (let i = startIdx; i < dates.length; i++) {
    const date = dates[i];

    // Rebalanceo (primer dia habil de cada `rebalanceFreq` dias habiles de benchmark)
    if ((i - startIdx) % rebalanceFreq === 0 && i < dates.length - rebalanceFreq) {
      // valor actual de cartera
      let pv = cash;
      for (const [t, sh] of portfolio) {
        const idx = tickerDates.get(t).get(date);
        if (idx != null) pv += sh * histories[t].closes[idx];
      }
      cash = pv; portfolio.clear();
      // puntuaciones usando solo datos hasta 'date'
      const scores = [];
      for (const [t, h] of Object.entries(histories)) {
        const dIdx = tickerDates.get(t).get(date);
        if (dIdx == null || dIdx < 260) continue;
        // Filtro de valoracion: fuera las de P/E excesivo (o si el filtro pide
        // P/E y no se conocen los fundamentales, se dejan pasar con penalizacion)
        const f = fundamentals[t];
        const pe = f?.trailingPE ?? null;
        if (maxPE != null && pe != null && pe > maxPE) continue;
        const a = analyzeSeries(
          h.closes.slice(0, dIdx + 1),
          h.highs.slice(0, dIdx + 1),
          h.lows.slice(0, dIdx + 1),
          h.volumes.slice(0, dIdx + 1)
        );
        let sel = a.score;
        // Momentum 12-1: retorno entre hace 12 meses y hace 1 mes (excluye el mes reciente)
        let mom121 = null;
        if (useMom121 && dIdx >= 273) {
          mom121 = h.closes[dIdx - 21] / h.closes[dIdx - 252] - 1;
          if (isFinite(mom121)) sel = sel * 0.65 + clampSel(mom121 * 100, -50, 150) * 0.35;
        }
        // Calidad de balance: EBITDA (TTM) / Deuda total. Ratio >= 1 significa que la
        // empresa paga su deuda entera con menos de un ano de EBITDA.
        if (useEbitda && f?.ebitda && f?.totalDebt) {
          const ratio = f.ebitda / f.totalDebt;
          sel = sel * 0.8 + clampSel((ratio - 1) * 60, -40, 40) * 0.2;
        }
        scores.push({ t, score: sel, raw: a.score, mom121, pe, price: h.closes[dIdx] });
      }
      scores.sort((a, b) => b.score - a.score);
      const rank = new Map(scores.map((p, i) => [p.t, i]));

      // Buffer de permanencia: mantener las posiciones actuales que sigan en el
      // top (topN * buffer) para reducir rotacion innecesaria y comisiones.
      const kept = [];
      for (const t of portfolio.keys()) {
        const r = rank.get(t);
        if (r != null && r < topN * buffer && kept.length < topN) kept.push(t);
      }
      const picksSet = new Set(kept);
      for (const p of scores) {
        if (picksSet.size >= topN) break;
        picksSet.add(p.t);
      }
      const picks = scores.filter(p => picksSet.has(p.t));

      if (picks.length) {
        // Costes de transaccion sobre el importe realmente negociado
        const targetW = 1 / picks.length;
        let traded = 0;
        const finalPort = new Map();
        let cashAfter = cash;
        for (const [t, sh] of portfolio) {
          const price = histories[t].closes[tickerDates.get(t).get(date) ?? tickerDates.get(t).size - 1];
          const curVal = sh * price;
          if (picksSet.has(t)) {
            const targetVal = targetW * pv;
            if (curVal > targetVal) { traded += curVal - targetVal; finalPort.set(t, targetVal / price); }
            else { traded += targetVal - curVal; finalPort.set(t, sh); }
          } else {
            traded += curVal;
          }
        }
        for (const p of picks) {
          if (!finalPort.has(p.t)) { traded += targetW * pv; finalPort.set(p.t, targetW * pv / p.price); }
        }
        const cost = costPct * traded;
        cashAfter -= cost;
        // reescalar al efectivo real (las compras se pagan con el efectivo disponible)
        let totalTarget = 0;
        for (const [, v] of finalPort) totalTarget += v;
        const scale = totalTarget > 0 ? Math.min(1, cashAfter / totalTarget) : 0;

        portfolio.clear();
        for (const [t, sh] of finalPort) portfolio.set(t, sh * scale);
        cash = 0; // la exposición se ajusta a diario en el bloque de volatilidad
        rebalances++;
        holdingsLog.push({
          date,
          picks: picks.map(p => ({ ticker: p.t, score: p.score }))
        });
      }
    }

    // valor de cartera hoy
    // Objetivo de volatilidad con recálculo DIARIO: la exposición se ajusta cada
    // dia usando la volatilidad de 20 dias del SPY conocida HASTA EL DIA ANTERIOR
    // (sin look-ahead), reequilibrando el peso entre acciones y efectivo.
    if (volTarget && i > startIdx) {
      const lookback = Math.min(21, i - startIdx);
      const vrets = [];
      for (let k = i - lookback; k < i; k++) vrets.push(closes[k] / closes[k - 1] - 1);
      const vm = vrets.reduce((a, b) => a + b, 0) / vrets.length;
      const realVol = Math.sqrt(vrets.reduce((a, b) => a + (b - vm) ** 2, 0) / vrets.length) * Math.sqrt(252);
      const exposure = Math.max(0, Math.min(1, realVol > 0 ? volTarget / realVol : 1));
      let mv = 0, cashVal = cash;
      for (const [t, sh] of portfolio) {
        const idx = tickerDates.get(t).get(date);
        if (idx != null) mv += sh * histories[t].closes[idx];
      }
      const total = cashVal + mv;
      if (mv > 0 && total > 0) {
        const factor = (exposure * total) / mv;
        for (const [t, sh] of portfolio) portfolio.set(t, sh * factor);
        cash = total - exposure * total;
      }
    }
    let pv = cash;
    for (const [t, sh] of portfolio) {
      const idx = tickerDates.get(t).get(date);
      if (idx != null) pv += sh * histories[t].closes[idx];
    }
    const val = pv > 0 ? pv : lastPortfolioValue;
    lastPortfolioValue = val;
    equityCurve.push(val);
    bench *= closes[i] / closes[i === startIdx ? startIdx : i - 1];
    benchCurve.push(bench);
    curveDates.push(date);
  }

  // ============ Metricas ============
  const stats = (curve, datesArr) => {
    const n = curve.length;
    const totalRet = curve[n - 1] / curve[0] - 1;
    const days = (new Date(datesArr[n - 1]) - new Date(datesArr[0])) / (1000 * 60 * 60 * 24);
    const cagr = Math.pow(curve[n - 1] / curve[0], 365 / days) - 1;
    // volatilidad diaria
    const rets = [];
    for (let i = 1; i < n; i++) rets.push(curve[i] / curve[i - 1] - 1);
    const m = rets.reduce((a, b) => a + b, 0) / rets.length;
    const vol = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / rets.length) * Math.sqrt(252);
    const sharpe = vol > 0 ? (cagr - 0.02) / vol : 0;
    // max drawdown
    let peak = curve[0], maxDD = 0;
    for (const v of curve) { peak = Math.max(peak, v); maxDD = Math.min(maxDD, v / peak - 1); }
    // win rate por ano
    let winYears = 0, yearsCount = 0;
    for (let y = 1; y < n; y++) {
      const d1 = datesArr[y], d0 = datesArr[y - 1];
      if (d1.slice(0, 4) !== d0.slice(0, 4)) {
        yearsCount++;
        if (curve[y] > curve[y - 1]) winYears++;
      }
    }
    return {
      totalReturn: totalRet, cagr, vol, sharpe, maxDD,
      winRateYears: yearsCount ? winYears / yearsCount : null,
      yearsCount
    };
  };

  // ============ Significancia estadistica del alpha (bootstrap) ============
  // Convierte la curva en retornos MENSUALES de estrategia y benchmark, calcula
  // la diferencia (exceso) de cada mes y hace un bootstrap no parametrico
  // (reamuestreo con reemplazo de 2000 muestras) para estimar el intervalo de
  // confianza del exceso medio y la probabilidad de que sea > 0.
  function bootstrapAlpha() {
    const monthEnd = new Map();
    curveDates.forEach((d, i) => monthEnd.set(d.slice(0, 7), i));
    const endIdx = [...monthEnd.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(e => e[1]);
    const diffs = [];
    for (let k = 1; k < endIdx.length; k++) {
      const s = equityCurve[endIdx[k]] / equityCurve[endIdx[k - 1]] - 1;
      const b = benchCurve[endIdx[k]] / benchCurve[endIdx[k - 1]] - 1;
      diffs.push(s - b);
    }
    const n = diffs.length;
    if (n < 12) return null;
    const mean = diffs.reduce((a, b) => a + b, 0) / n;
    // bootstrap
    const B = 2000;
    const boot = [];
    for (let it = 0; it < B; it++) {
      let s = 0;
      for (let k = 0; k < n; k++) s += diffs[Math.floor(Math.random() * n)];
      boot.push(s / n);
    }
    boot.sort((a, b) => a - b);
    const q = p => boot[Math.min(B - 1, Math.max(0, Math.floor(p * B)))];
    const pUp = boot.filter(v => v > 0).length / B;
    return {
      alphaMonthly: mean,
      alphaYearly: Math.pow(1 + mean, 12) - 1,
      ci95: [q(0.025), q(0.975)],
      probAlphaPositive: pUp,
      months: n
    };
  }
  const significance = bootstrapAlpha();

  return {
    equityCurve: curveDates.map((d, i) => ({ date: d, strategy: equityCurve[i], benchmark: benchCurve[i] })),
    stats: {
      strategy: stats(equityCurve, curveDates),
      benchmark: stats(benchCurve, curveDates),
      rebalances,
      topN,
      costPct,
      buffer,
      useMom121,
      maxPE,
      volTarget,
      useEbitda
    },
    holdingsLog,
    significance
  };
}
