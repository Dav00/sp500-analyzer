import { analyzeSeries } from "./analysis.js";

const clampSel = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Motor de backtesting walk-forward.
 *
 * Modelo de ejecución (sin look-ahead de precio de trade):
 *  - Señal al cierre del día T (scores / régimen con datos hasta T).
 *  - Ejecución al cierre del día T+1.
 *  - Régimen SPY vs SMA200 usa cierre T-1 vs media hasta T-1; si está bajista,
 *    la liquidación se encola para T+1.
 *  - Buffer de permanencia usa las tenencias previas a la señal.
 *  - Filtros P/E y EBITDA/Deuda con fundamentales actuales están desactivados
 *    (serían look-ahead); se ignoran aunque vengan en opts.
 */
export async function backtest(histories, benchmarkHistory, {
  topN = 5,
  years = 8,
  rebalanceFreq = 21,
  costPct = 0.001,
  buffer = 3,
  useMom121 = false,
  maxPE = null,
  volTarget = null,
  useEbitda = false,
  fundamentals = {},
  regimeFilter = false,
  momVolAdj = false,
  skipMonths = 1,
  portVolTarget = null,
  ddBrake = false
} = {}) {
  const dates = benchmarkHistory.dates;
  const closes = benchmarkHistory.closes;
  const startDate = new Date();
  startDate.setFullYear(startDate.getFullYear() - years);
  const startIdx = dates.findIndex(d => new Date(d) >= startDate);
  if (startIdx < 0) throw new Error("No hay datos para el periodo solicitado");

  // Fundamentales contemporáneos no son point-in-time: no filtrar con ellos.
  const peFilterRequested = maxPE != null;
  const ebitdaRequested = !!useEbitda;
  void fundamentals;

  const tickerDates = new Map();
  for (const [t, h] of Object.entries(histories)) {
    tickerDates.set(t, new Map(h.dates.map((d, i) => [d, i])));
  }

  const equityCurve = [], benchCurve = [], curveDates = [], holdingsLog = [];
  const portfolio = new Map(); // ticker -> shares
  let cash = 1;
  let bench = 1;
  let rebalances = 0;
  let lastPortfolioValue = 1;

  /** Órdenes pendientes de ejecutar al cierre de T+1. */
  let pending = null; // { kind: "cash"|"rebalance", picks?: [...], signalDate }

  function portfolioValue(date) {
    let pv = cash;
    for (const [t, sh] of portfolio) {
      const idx = tickerDates.get(t)?.get(date);
      if (idx != null) pv += sh * histories[t].closes[idx];
    }
    return pv;
  }

  function priceOn(t, date) {
    const idx = tickerDates.get(t)?.get(date);
    if (idx == null) return null;
    return histories[t].closes[idx];
  }

  function executeCash(date) {
    if (portfolio.size === 0) return;
    let pv = cash;
    for (const [t, sh] of portfolio) {
      const px = priceOn(t, date);
      if (px != null) pv += sh * px;
    }
    cash = pv * (1 - costPct);
    portfolio.clear();
    rebalances++;
    holdingsLog.push({ date, picks: [], signalDate: pending?.signalDate ?? date });
  }

  function executeRebalance(date, picks) {
    const picksSet = new Set(picks.map(p => p.t));
    const pv = portfolioValue(date);
    if (!picks.length || pv <= 0) {
      cash = pv;
      portfolio.clear();
      return;
    }

    const targetW = 1 / picks.length;
    let traded = 0;
    const finalPort = new Map();

    for (const [t, sh] of portfolio) {
      const px = priceOn(t, date);
      if (px == null) continue;
      const curVal = sh * px;
      if (picksSet.has(t)) {
        const targetVal = targetW * pv;
        traded += Math.abs(curVal - targetVal);
        finalPort.set(t, targetVal / px);
      } else {
        traded += curVal;
      }
    }
    for (const p of picks) {
      if (finalPort.has(p.t)) continue;
      const px = priceOn(p.t, date) ?? p.price;
      if (px == null || px <= 0) continue;
      traded += targetW * pv;
      finalPort.set(p.t, (targetW * pv) / px);
    }

    const cost = costPct * traded;
    const cashAfter = pv - cost;
    let totalSharesValue = 0;
    for (const [t, sh] of finalPort) {
      const px = priceOn(t, date) ?? picks.find(x => x.t === t)?.price;
      if (px != null) totalSharesValue += sh * px;
    }
    const scale = totalSharesValue > 0 ? Math.min(1, cashAfter / totalSharesValue) : 0;

    portfolio.clear();
    for (const [t, sh] of finalPort) portfolio.set(t, sh * scale);
    cash = Math.max(0, cashAfter - totalSharesValue * scale);
    rebalances++;
    holdingsLog.push({
      date,
      signalDate: pending?.signalDate ?? date,
      picks: picks.map(p => ({ ticker: p.t, score: p.score }))
    });
  }

  function scoreUniverse(signalDate) {
    const previousHoldings = [...portfolio.keys()];
    const scores = [];
    for (const [t, h] of Object.entries(histories)) {
      const dIdx = tickerDates.get(t).get(signalDate);
      if (dIdx == null || dIdx < 260) continue;
      const a = analyzeSeries(
        h.closes.slice(0, dIdx + 1),
        h.highs.slice(0, dIdx + 1),
        h.lows.slice(0, dIdx + 1),
        h.volumes.slice(0, dIdx + 1)
      );
      let sel = a.score;
      let mom121 = null;
      if (useMom121 && dIdx >= 252 + 21 * skipMonths) {
        mom121 = h.closes[dIdx - 21 * skipMonths] / h.closes[dIdx - 252] - 1;
        if (isFinite(mom121)) {
          let momScore = clampSel(mom121 * 100, -50, 150);
          if (momVolAdj) {
            const end = dIdx - 21 * skipMonths;
            const start = end - 251;
            if (start > 0) {
              const rets = [];
              for (let k = start; k <= end; k++) rets.push(h.closes[k] / h.closes[k - 1] - 1);
              const rm = rets.reduce((x, y) => x + y, 0) / rets.length;
              const rv = Math.sqrt(rets.reduce((x, y) => x + (y - rm) ** 2, 0) / rets.length) * Math.sqrt(252);
              if (rv > 0.05) momScore = clampSel(mom121 / rv * 100, -50, 150);
            }
          }
          sel = sel * 0.65 + momScore * 0.35;
        }
      }
      scores.push({ t, score: sel, raw: a.score, mom121, pe: null, price: h.closes[dIdx] });
    }
    scores.sort((a, b) => b.score - a.score);
    const rank = new Map(scores.map((p, i) => [p.t, i]));

    const kept = [];
    for (const t of previousHoldings) {
      const r = rank.get(t);
      if (r != null && r < topN * buffer && kept.length < topN) kept.push(t);
    }
    const picksSet = new Set(kept);
    for (const p of scores) {
      if (picksSet.size >= topN) break;
      picksSet.add(p.t);
    }
    return scores.filter(p => picksSet.has(p.t));
  }

  /** Régimen con datos hasta T-1 (sin usar el cierre de hoy). */
  function regimeUpToPrev(i) {
    if (!regimeFilter || i <= 0) return true;
    const end = i - 1;
    const w = Math.min(200, end + 1);
    if (w < 50) return true;
    let sum = 0;
    for (let k = end - w + 1; k <= end; k++) sum += closes[k];
    return closes[end] >= sum / w;
  }

  for (let i = startIdx; i < dates.length; i++) {
    const date = dates[i];

    // --- 1) Ejecutar órdenes señaladas en T-1 ---
    if (pending) {
      if (pending.kind === "cash") executeCash(date);
      else if (pending.kind === "rebalance") executeRebalance(date, pending.picks);
      pending = null;
    }

    // --- 2) Mark-to-market y overlays de riesgo (exposición se ajusta al cierre;
    //     la vol/DD usan solo equityCurve hasta ayer) ---
    let pv = portfolioValue(date);
    let exposure = 1;
    if (portVolTarget && equityCurve.length > 21) {
      const vrets = [];
      for (let k = equityCurve.length - 21; k < equityCurve.length; k++) {
        vrets.push(equityCurve[k] / equityCurve[k - 1] - 1);
      }
      const vm = vrets.reduce((a, b) => a + b, 0) / vrets.length;
      const pvVol = Math.sqrt(vrets.reduce((a, b) => a + (b - vm) ** 2, 0) / vrets.length) * Math.sqrt(252);
      if (pvVol > 0.05) exposure = Math.min(exposure, portVolTarget / pvVol);
    }
    if (ddBrake && equityCurve.length > 21) {
      const peak = Math.max(...equityCurve);
      const dd = equityCurve[equityCurve.length - 1] / peak - 1;
      if (dd < -0.25) exposure *= 0.25;
      else if (dd < -0.15) exposure *= 0.5;
    }

    const regimeNow = regimeUpToPrev(i);
    if ((portVolTarget || ddBrake) && pv > 0 && !(regimeFilter && !regimeNow)) {
      const mv = pv - cash;
      const total = pv;
      const target = exposure * total;
      if (mv > target * 1.01) {
        const sell = mv - target;
        cash += sell * (1 - costPct);
        const factor = target / mv;
        for (const [t, sh] of portfolio) portfolio.set(t, sh * factor);
      } else if (cash > 0 && mv > 0 && mv < total && target > mv * 1.01) {
        const buy = Math.min(cash / (1 + costPct), target - mv);
        const added = buy / mv;
        for (const [t, sh] of portfolio) portfolio.set(t, sh * (1 + added));
        cash -= buy * (1 + costPct);
      }
    }

    if (volTarget && i > startIdx) {
      const lookback = Math.min(21, i - startIdx);
      const vrets = [];
      for (let k = i - lookback; k < i; k++) vrets.push(closes[k] / closes[k - 1] - 1);
      const vm = vrets.reduce((a, b) => a + b, 0) / vrets.length;
      const realVol = Math.sqrt(vrets.reduce((a, b) => a + (b - vm) ** 2, 0) / vrets.length) * Math.sqrt(252);
      const mktExposure = Math.max(0, Math.min(1, realVol > 0 ? volTarget / realVol : 1));
      let mv = 0;
      for (const [t, sh] of portfolio) {
        const px = priceOn(t, date);
        if (px != null) mv += sh * px;
      }
      const total = cash + mv;
      if (mv > 0 && total > 0) {
        const factor = (mktExposure * total) / mv;
        for (const [t, sh] of portfolio) portfolio.set(t, sh * factor);
        cash = total - mktExposure * total;
      }
    }

    pv = portfolioValue(date);
    const val = pv > 0 ? pv : lastPortfolioValue;
    lastPortfolioValue = val;
    equityCurve.push(val);
    bench *= closes[i] / closes[i === startIdx ? startIdx : i - 1];
    benchCurve.push(bench);
    curveDates.push(date);

    // --- 3) Señal al cierre de T → pendiente para T+1 ---
    // No encolar en el último día (no habría ejecución).
    if (i >= dates.length - 1) continue;

    // Señal al cierre de T (datos hasta i inclusive) → ejecución en T+1.
    const isRebalDay = (i - startIdx) % rebalanceFreq === 0 && i < dates.length - rebalanceFreq;
    let regimeSignal = true;
    if (regimeFilter) {
      const w = Math.min(200, i + 1);
      let sum = 0;
      for (let k = i - w + 1; k <= i; k++) sum += closes[k];
      regimeSignal = closes[i] >= sum / w;
    }
    const watchRegime = regimeFilter && !regimeSignal && (i - startIdx) % 5 === 0;
    if (isRebalDay || watchRegime) {
      if (!regimeSignal && (portfolio.size > 0 || pending?.kind === "rebalance")) {
        pending = { kind: "cash", signalDate: date };
      } else if (regimeSignal && isRebalDay) {
        pending = { kind: "rebalance", picks: scoreUniverse(date), signalDate: date };
      }
    }
  }

  const stats = (curve, datesArr) => {
    const n = curve.length;
    const totalRet = curve[n - 1] / curve[0] - 1;
    const days = (new Date(datesArr[n - 1]) - new Date(datesArr[0])) / (1000 * 60 * 60 * 24);
    const cagr = Math.pow(curve[n - 1] / curve[0], 365 / days) - 1;
    const rets = [];
    for (let i = 1; i < n; i++) rets.push(curve[i] / curve[i - 1] - 1);
    const m = rets.reduce((a, b) => a + b, 0) / rets.length;
    const vol = Math.sqrt(rets.reduce((a, b) => a + (b - m) ** 2, 0) / rets.length) * Math.sqrt(252);
    const sharpe = vol > 0 ? (cagr - 0.02) / vol : 0;
    let peak = curve[0], maxDD = 0;
    for (const v of curve) {
      peak = Math.max(peak, v);
      maxDD = Math.min(maxDD, v / peak - 1);
    }

    // Retorno por año calendario completo (no un solo día de frontera).
    let winYears = 0, yearsCount = 0;
    let yearStart = 0;
    for (let y = 1; y < n; y++) {
      if (datesArr[y].slice(0, 4) !== datesArr[y - 1].slice(0, 4)) {
        const endIdx = y - 1;
        if (endIdx > yearStart) {
          yearsCount++;
          if (curve[endIdx] / curve[yearStart] - 1 > 0) winYears++;
        }
        yearStart = y;
      }
    }
    if (n - 1 > yearStart) {
      yearsCount++;
      if (curve[n - 1] / curve[yearStart] - 1 > 0) winYears++;
    }

    return {
      totalReturn: totalRet,
      cagr,
      vol,
      sharpe,
      maxDD,
      winRateYears: yearsCount ? winYears / yearsCount : null,
      yearsCount
    };
  };

  function bootstrapAlpha() {
    const monthEnd = new Map();
    curveDates.forEach((d, i) => monthEnd.set(d.slice(0, 7), i));
    const endIdx = [...monthEnd.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(e => e[1]);
    const diffs = [];
    for (let k = 1; k < endIdx.length; k++) {
      const s = equityCurve[endIdx[k]] / equityCurve[endIdx[k - 1]] - 1;
      const b = benchCurve[endIdx[k]] / benchCurve[endIdx[k - 1]] - 1;
      diffs.push(s - b);
    }
    const n = diffs.length;
    if (n < 12) return null;
    const mean = diffs.reduce((a, b) => a + b, 0) / n;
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
      maxPE: null,
      volTarget,
      useEbitda: false,
      regimeFilter,
      momVolAdj,
      portVolTarget,
      ddBrake,
      executionLagDays: 1,
      fundamentalsFiltersDisabled: peFilterRequested || ebitdaRequested,
      fundamentalsNote: peFilterRequested || ebitdaRequested
        ? "Filtros P/E y EBITDA/Deuda ignorados: los fundamentales actuales no son point-in-time."
        : null
    },
    holdingsLog,
    significance: bootstrapAlpha(),
    warnings: [
      "Universo actual del S&P 500: sesgo de supervivencia.",
      "Señal en T, ejecución en T+1 (cierre).",
      ...(peFilterRequested || ebitdaRequested
        ? ["Filtros P/E / EBITDA desactivados por look-ahead (fundamentales actuales)."]
        : [])
    ]
  };
}
