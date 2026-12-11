import { swingPrecompute, swingAt } from "./swing.js";
import { SMA as SMA200 } from "./indicators.js";

// ============ Backtesting especifico del setup de swing ============
// Para cada accion y cada dia del historial:
//  - Si el setup supera el umbral de puntuacion y no hay posicion abierta:
//    senal -> se entra al cierre del DIA SIGUIENTE (sin look-ahead).
//  - Stop y objetivo se fijan con el ATR del dia de la senal.
//  - Cada dia posterior: si el minimo toca el stop -> perdida; si el maximo
//    alcanza el objetivo -> ganancia; si tocan el mismo dia -> se asume stop (conservador).
//  - Tiempo maximo: 30 sesiones -> cierre al precio de mercado.
export function swingBacktest(histories, benchmark, { threshold = 70, years = 10, maxHold = 30, allocation = 0.05, costPct = 0.001, regimeFilter = false } = {}) {
  const trades = [];
  const cutoff = new Date(); cutoff.setFullYear(cutoff.getFullYear() - years);
  const cutoffMs = cutoff.getTime();

  // regimen de mercado: SPY sobre su SMA200 (mapa fecha -> booleano)
  // se calcula SIEMPRE; solo se aplica como filtro si regimeFilter=true
  let regimeMap = null;
  if (benchmark) {
    const sma200b = SMA200(benchmark.closes, 200);
    regimeMap = new Map();
    for (let k = 0; k < benchmark.dates.length; k++) {
      regimeMap.set(benchmark.dates[k], sma200b[k] != null && benchmark.closes[k] > sma200b[k]);
    }
  }
  const regimeOk = date => !regimeMap || regimeMap.get(date) !== false;

  for (const [ticker, h] of Object.entries(histories)) {
    if (!h || h.closes.length < 400) continue;
    // recorta al periodo solicitado para no evaluar desde 2000
    let start = h.dates.findIndex(d => new Date(d).getTime() >= cutoffMs);
    if (start < 0) continue;
    if (start < 270) start = 270;

    const pre = swingPrecompute(h.closes, h.highs, h.lows, h.volumes);
    const n = h.closes.length;
    let inPos = false, stop = 0, target = 0, entry = 0, entryIdx = 0, scoreAtEntry = 0, tags = [];

    for (let i = start; i < n - 1; i++) {
      if (!inPos) {
        const s = swingAt(pre, i);
        // genera desde 55 para poder analizar la esperanza por tramo de puntuacion
        if (!s || s.score < 55) continue;
        if (regimeFilter && !regimeOk(h.dates[i])) continue;
        // entra al cierre del dia siguiente
        const entryDay = i + 1;
        entry = h.closes[entryDay];
        if (!isFinite(entry) || entry <= 0) continue;
        const risk = entry - s.stop;
        if (risk <= 0 || risk / entry > 0.12) continue; // stop absurdo (hueco), descarta
        stop = s.stop; target = s.target; scoreAtEntry = s.score; tags = s.tags;
        entryIdx = entryDay;
        inPos = true;
      } else {
        const d = i; // dia de mercado actual (posterior al de entrada)
        if (d <= entryIdx) continue;
        const lo = h.lows[d], hi = h.highs[d];
        let exit = null, reason = null;
        if (lo <= stop && hi >= target) { exit = stop; reason = "stop (ambos el mismo dia)"; }
        else if (lo <= stop) { exit = stop; reason = "stop"; }
        else if (hi >= target) { exit = target; reason = "objetivo"; }
        else if (d - entryIdx >= maxHold) { exit = h.closes[d]; reason = "tiempo"; }
        if (exit != null) {
          // costes: comision+slippage por entrar y por salir
          trades.push({
            ticker,
            date: h.dates[entryIdx],
            exitDate: h.dates[d],
            score: scoreAtEntry,
            tags,
            ret: exit / entry - 1 - 2 * costPct,
            rr: reason === "objetivo" ? 2 : reason.startsWith("stop") ? -1 : (exit / entry - 1) / ((entry - stop) / entry),
            days: d - entryIdx,
            reason
          });
          inPos = false;
          i = d; // continúa al dia siguiente
        }
      }
    }
  }

  trades.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

  // ---- Metricas agregadas (solo operaciones >= umbral) ----
  const sel = trades.filter(t => t.score >= threshold);
  const n = sel.length;
  if (n === 0) return { trades: [], stats: null };
  const wins = sel.filter(t => t.ret > 0);
  const losses = sel.filter(t => t.ret <= 0);
  const winRate = wins.length / n;
  const avgWin = wins.length ? wins.reduce((s, t) => s + t.ret, 0) / wins.length : 0;
  const avgLoss = losses.length ? losses.reduce((s, t) => s + t.ret, 0) / losses.length : 0;
  const expectancy = winRate * avgWin + (1 - winRate) * avgLoss; // retorno medio por operacion
  const avgDays = sel.reduce((s, t) => s + t.days, 0) / n;
  const medDays = [...sel].sort((a, b) => a.days - b.days)[Math.floor(n / 2)].days;
  const reasons = {};
  for (const t of sel) reasons[t.reason] = (reasons[t.reason] || 0) + 1;

  // ---- Esperanza por tramo de puntuacion (diagnostico de robustez) ----
  const buckets = [];
  for (let lo = 55; lo < 100; lo += 5) {
    const g = trades.filter(t => t.score >= lo && t.score < lo + 5);
    if (g.length < 30) continue;
    const w = g.filter(t => t.ret > 0).length / g.length;
    const e = g.reduce((s, t) => s + t.ret, 0) / g.length;
    buckets.push({ lo, hi: lo + 5, n: g.length, winRate: w, expectancy: e });
  }

  // ---- Regimen: comparativa de esperanza con y sin filtro ----
  const noRegimeStats = (() => {
    const g = trades.filter(t => t.score >= threshold);
    if (!g.length) return null;
    const w = g.filter(t => t.ret > 0).length / g.length;
    return { n: g.length, winRate: w, expectancy: g.reduce((s, t) => s + t.ret, 0) / g.length };
  })();
  const regimeStats = (() => {
    const g = trades.filter(t => t.score >= threshold && (regimeMap ? regimeOk(t.date) : true));
    if (!g.length) return null;
    const w = g.filter(t => t.ret > 0).length / g.length;
    return { n: g.length, winRate: w, expectancy: g.reduce((s, t) => s + t.ret, 0) / g.length };
  })();

  // curva de equity realista: cartera con un numero limitado de "ranuras" de
  // posicion (20). Cada operacion usa una ranura desde su entrada hasta su salida;
  // si no hay ranura libre, la senal se descarta (como pasaria con capital real).
  const SLOTS = 20;
  let eq = 1, peak = 1, maxDD = 0, taken = 0, skipped = 0;
  const active = []; // fechas de salida de las posiciones abiertas
  const equity = [{ date: sel[0].date, value: 1 }];
  for (const t of sel) {
    while (active.length && active[0] <= t.date) active.shift();
    if (active.length >= SLOTS) { skipped++; continue; }
    active.push(t.exitDate);
    active.sort();
    eq *= 1 + allocation * t.ret;
    taken++;
    peak = Math.max(peak, eq);
    maxDD = Math.min(maxDD, eq / peak - 1);
    equity.push({ date: t.exitDate, value: eq });
  }

  // estadisticas de las operaciones realmente ejecutables
  const takenTrades = trades.slice(); // para referencia; las metricas por operacion usan todas
  const eqStats = { slots: SLOTS, skipped, taken, final: eq };

  // rendimiento por año natural
  const byYear = {};
  for (const t of sel) {
    const y = t.date.slice(0, 4);
    byYear[y] = byYear[y] || { n: 0, wins: 0, ret: 0 };
    byYear[y].n++; if (t.ret > 0) byYear[y].wins++; byYear[y].ret += t.ret;
  }

  return {
    trades: sel.slice(-500),
    equity,
    stats: {
      totalTrades: n,
      winRate,
      avgWin,
      avgLoss,
      expectancy,
      avgDays,
      medDays,
      maxDD,
      equityFinal: eq,
      eqStats,
      reasons,
      byYear,
      threshold,
      allocation,
      years,
      costPct,
      regimeFilter,
      buckets,
      noRegimeStats,
      regimeStats
    }
  };
}
