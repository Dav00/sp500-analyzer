import { analyzeSeries } from "./analysis.js";

const clampSel = (v, a, b) => Math.max(a, Math.min(b, v));

/**
 * Motor de backtesting walk-forward.
 *
 * Ranking de cartera:
 *  - useMom121=true (defecto de producto): solo momentum 12-skip (puro).
 *  - useMom121=false: score multi-método (solo para comparar en research).
 *  - momVolAdj: rankea por mom/vol en la ventana del momentum (hasta T−skip).
 *
 * Riesgo: un solo overlay activo (prioridad portVol > marketVol > ddBrake).
 * Régimen opcional con histéresis (±regimeHysteresis) para reducir whipsaws.
 *
 * Ejecución: señal al cierre de T, trade al cierre de T+1.
 * P/E y EBITDA contemporáneos se ignoran (look-ahead).
 */
export async function backtest(histories, benchmarkHistory, {
  topN = 5,
  years = 8,
  rebalanceFreq = 21,
  costPct = 0.001,
  buffer = 3,
  useMom121 = true,
  maxPE = null,
  volTarget = null,
  useEbitda = false,
  fundamentals = {},
  regimeFilter = false,
  regimeHysteresis = 0.02,
  momVolAdj = false,
  skipMonths = 1,
  portVolTarget = null,
  ddBrake = false,
  endDate = null,   // ISO: último día incluido
  startDate = null  // ISO: si se pasa, anula el cálculo por `years`
} = {}) {
  const dates = benchmarkHistory.dates;
  const closes = benchmarkHistory.closes;

  const end = endDate ? new Date(endDate) : new Date(dates[dates.length - 1]);
  let lastIdx = dates.length - 1;
  if (endDate) {
    for (let i = dates.length - 1; i >= 0; i--) {
      if (new Date(dates[i]) <= end) { lastIdx = i; break; }
    }
  }
  let startIdx;
  if (startDate) {
    const start = new Date(startDate);
    startIdx = dates.findIndex(d => new Date(d) >= start);
  } else {
    const start = new Date(dates[lastIdx]);
    start.setFullYear(start.getFullYear() - years);
    startIdx = dates.findIndex(d => new Date(d) >= start);
  }
  if (startIdx < 0 || startIdx >= lastIdx) throw new Error("No hay datos para el periodo solicitado");
  if (lastIdx - startIdx < rebalanceFreq * 2) {
    throw new Error("Ventana de backtest demasiado corta");
  }

  const peFilterRequested = maxPE != null;
  const ebitdaRequested = !!useEbitda;
  void fundamentals;

  // Un solo overlay: prioridad portVol > market vol > freno DD.
  let activeOverlay = "none";
  let overlayPortVol = null;
  let overlayMktVol = null;
  let overlayDd = false;
  if (portVolTarget != null) {
    activeOverlay = "portVol";
    overlayPortVol = portVolTarget;
  } else if (volTarget != null) {
    activeOverlay = "marketVol";
    overlayMktVol = volTarget;
  } else if (ddBrake) {
    activeOverlay = "ddBrake";
    overlayDd = true;
  }
  const stackedRequested = [portVolTarget != null, volTarget != null, !!ddBrake].filter(Boolean).length > 1;

  const tickerDates = new Map();
  for (const [t, h] of Object.entries(histories)) {
    tickerDates.set(t, new Map(h.dates.map((d, i) => [d, i])));
  }

  const equityCurve = [], benchCurve = [], curveDates = [], holdingsLog = [];
  const portfolio = new Map();
  let cash = 1;
  let bench = 1;
  let rebalances = 0;
  let lastPortfolioValue = 1;
  let regimeOn = true; // estado con histéresis
  let pending = null;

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

  /** Ranking de cartera: mom 12-1 puro, o multi-método si useMom121=false. */
  function scoreUniverse(signalDate) {
    const previousHoldings = [...portfolio.keys()];
    const scores = [];
    for (const [t, h] of Object.entries(histories)) {
      const dIdx = tickerDates.get(t).get(signalDate);
      if (dIdx == null || dIdx < 260) continue;

      let sel = null;
      let mom121 = null;
      let raw = null;

      if (useMom121) {
        if (dIdx < 252 + 21 * skipMonths) continue;
        mom121 = h.closes[dIdx - 21 * skipMonths] / h.closes[dIdx - 252] - 1;
        if (!isFinite(mom121)) continue;
        // Escala tipo "puntos" para la UI; el orden es el del momentum puro.
        sel = mom121 * 100;
        if (momVolAdj) {
          const endM = dIdx - 21 * skipMonths;
          const startM = endM - 251;
          if (startM > 0) {
            const rets = [];
            for (let k = startM; k <= endM; k++) rets.push(h.closes[k] / h.closes[k - 1] - 1);
            const rm = rets.reduce((x, y) => x + y, 0) / rets.length;
            const rv = Math.sqrt(rets.reduce((x, y) => x + (y - rm) ** 2, 0) / rets.length) * Math.sqrt(252);
            if (rv > 0.05) sel = (mom121 / rv) * 100;
          }
        }
      } else {
        const a = analyzeSeries(
          h.closes.slice(0, dIdx + 1),
          h.highs.slice(0, dIdx + 1),
          h.lows.slice(0, dIdx + 1),
          h.volumes.slice(0, dIdx + 1)
        );
        sel = a.score;
        raw = a.score;
      }

      scores.push({ t, score: sel, raw, mom121, pe: null, price: h.closes[dIdx] });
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

  function spySmaRatio(endIdx) {
    const w = Math.min(200, endIdx + 1);
    if (w < 50) return 1;
    let sum = 0;
    for (let k = endIdx - w + 1; k <= endIdx; k++) sum += closes[k];
    const sma = sum / w;
    return sma > 0 ? closes[endIdx] / sma : 1;
  }

  /** Actualiza régimen con histéresis: salir bajo (1−h), entrar sobre (1+h). */
  function updateRegime(signalIdx) {
    if (!regimeFilter) { regimeOn = true; return regimeOn; }
    const ratio = spySmaRatio(signalIdx);
    const h = Math.max(0, regimeHysteresis);
    if (regimeOn && ratio < 1 - h) regimeOn = false;
    else if (!regimeOn && ratio > 1 + h) regimeOn = true;
    return regimeOn;
  }

  function applyExposure(date, exposure) {
    const pv = portfolioValue(date);
    if (pv <= 0) return;
    const mv = pv - cash;
    const target = exposure * pv;
    if (mv > target * 1.01) {
      const sell = mv - target;
      cash += sell * (1 - costPct);
      const factor = target / mv;
      for (const [t, sh] of portfolio) portfolio.set(t, sh * factor);
    } else if (cash > 0 && mv > 0 && target > mv * 1.01) {
      const buy = Math.min(cash / (1 + costPct), target - mv);
      const added = buy / mv;
      for (const [t, sh] of portfolio) portfolio.set(t, sh * (1 + added));
      cash -= buy * (1 + costPct);
    }
  }

  for (let i = startIdx; i <= lastIdx; i++) {
    const date = dates[i];

    if (pending) {
      if (pending.kind === "cash") executeCash(date);
      else if (pending.kind === "rebalance") executeRebalance(date, pending.picks);
      pending = null;
    }

    // Overlay único (vol/DD con curva hasta ayer).
    if (activeOverlay === "portVol" && equityCurve.length > 21 && regimeOn) {
      const vrets = [];
      for (let k = equityCurve.length - 21; k < equityCurve.length; k++) {
        vrets.push(equityCurve[k] / equityCurve[k - 1] - 1);
      }
      const vm = vrets.reduce((a, b) => a + b, 0) / vrets.length;
      const pvVol = Math.sqrt(vrets.reduce((a, b) => a + (b - vm) ** 2, 0) / vrets.length) * Math.sqrt(252);
      if (pvVol > 0.05) applyExposure(date, Math.min(1, overlayPortVol / pvVol));
    } else if (activeOverlay === "ddBrake" && equityCurve.length > 21 && regimeOn) {
      const peak = Math.max(...equityCurve);
      const dd = equityCurve[equityCurve.length - 1] / peak - 1;
      let exposure = 1;
      if (dd < -0.25) exposure = 0.25;
      else if (dd < -0.15) exposure = 0.5;
      if (exposure < 1) applyExposure(date, exposure);
    } else if (activeOverlay === "marketVol" && i > startIdx && regimeOn) {
      const lookback = Math.min(21, i - startIdx);
      const vrets = [];
      for (let k = i - lookback; k < i; k++) vrets.push(closes[k] / closes[k - 1] - 1);
      const vm = vrets.reduce((a, b) => a + b, 0) / vrets.length;
      const realVol = Math.sqrt(vrets.reduce((a, b) => a + (b - vm) ** 2, 0) / vrets.length) * Math.sqrt(252);
      const mktExposure = Math.max(0, Math.min(1, realVol > 0 ? overlayMktVol / realVol : 1));
      applyExposure(date, mktExposure);
    }

    const pv = portfolioValue(date);
    const val = pv > 0 ? pv : lastPortfolioValue;
    lastPortfolioValue = val;
    equityCurve.push(val);
    bench *= closes[i] / closes[i === startIdx ? startIdx : i - 1];
    benchCurve.push(bench);
    curveDates.push(date);

    if (i >= lastIdx) continue;

    const isRebalDay = (i - startIdx) % rebalanceFreq === 0 && i < lastIdx - 1;
    const regimeSignal = updateRegime(i);
    // Vigilancia de régimen cada 5 días solo para salir a efectivo.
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
    const ends = [...monthEnd.entries()].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(e => e[1]);
    const diffs = [];
    for (let k = 1; k < ends.length; k++) {
      const s = equityCurve[ends[k]] / equityCurve[ends[k - 1]] - 1;
      const b = benchCurve[ends[k]] / benchCurve[ends[k - 1]] - 1;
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
    return {
      alphaMonthly: mean,
      alphaYearly: Math.pow(1 + mean, 12) - 1,
      ci95: [q(0.025), q(0.975)],
      probAlphaPositive: boot.filter(v => v > 0).length / B,
      months: n
    };
  }

  const warnings = [
    "Universo actual del S&P 500: sesgo de supervivencia.",
    "Señal en T, ejecución en T+1 (cierre).",
    useMom121
      ? "Ranking de cartera = momentum 12-1 puro (el score multi-método queda para análisis)."
      : "Ranking multi-método (research); la spec de producto usa momentum 12-1 puro.",
    `Overlay de riesgo activo: ${activeOverlay}.`,
    ...(stackedRequested ? ["Se pidió más de un overlay; solo se aplica uno (prioridad: vol cartera > vol mercado > freno DD)."] : []),
    ...(peFilterRequested || ebitdaRequested
      ? ["Filtros P/E / EBITDA desactivados por look-ahead (fundamentales actuales)."]
      : [])
  ];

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
      rankingMode: useMom121 ? (momVolAdj ? "mom121-volAdj" : "mom121") : "multiMethod",
      maxPE: null,
      volTarget: activeOverlay === "marketVol" ? overlayMktVol : null,
      useEbitda: false,
      regimeFilter,
      regimeHysteresis: regimeFilter ? regimeHysteresis : null,
      momVolAdj,
      portVolTarget: activeOverlay === "portVol" ? overlayPortVol : null,
      ddBrake: activeOverlay === "ddBrake",
      activeOverlay,
      executionLagDays: 1,
      startDate: dates[startIdx],
      endDate: dates[lastIdx],
      fundamentalsFiltersDisabled: peFilterRequested || ebitdaRequested,
      fundamentalsNote: peFilterRequested || ebitdaRequested
        ? "Filtros P/E y EBITDA/Deuda ignorados: los fundamentales actuales no son point-in-time."
        : null
    },
    holdingsLog,
    significance: bootstrapAlpha(),
    warnings
  };
}
