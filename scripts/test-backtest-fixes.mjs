/**
 * Tests sintéticos del motor de backtest (sin red).
 *   node scripts/test-backtest-fixes.mjs
 */
import { backtest } from "../lib/backtest.js";

function assert(cond, msg) {
  if (!cond) throw new Error(msg);
}

/** Serie diaria sintética: tendencia + ruido determinista. */
function makeHist(ticker, n, start = "2015-01-01", drift = 0.0004, seed = 1) {
  const dates = [], closes = [], highs = [], lows = [], volumes = [];
  const t0 = new Date(start);
  let px = 100;
  for (let i = 0; i < n; i++) {
    const d = new Date(t0);
    d.setDate(t0.getDate() + i);
    // saltar fines de semana de forma aproximada
    if (d.getDay() === 0 || d.getDay() === 6) continue;
    const noise = Math.sin((i + seed) * 1.7) * 0.01 + Math.cos((i + seed) * 0.3) * 0.005;
    px = Math.max(5, px * (1 + drift + noise));
    dates.push(d.toISOString().slice(0, 10));
    closes.push(px);
    highs.push(px * 1.01);
    lows.push(px * 0.99);
    volumes.push(1e6 + (i % 50) * 1000);
  }
  return { ticker, dates, closes, highs, lows, volumes };
}

function alignBench(n) {
  return makeHist("SPY", n, "2015-01-01", 0.0003, 0);
}

const nDays = 2800; // ~11 años de días naturales → ~2000 trading days
const bench = alignBench(nDays);
const histories = {
  AAA: makeHist("AAA", nDays, "2015-01-01", 0.0008, 1),
  BBB: makeHist("BBB", nDays, "2015-01-01", 0.0005, 2),
  CCC: makeHist("CCC", nDays, "2015-01-01", 0.0002, 3),
  DDD: makeHist("DDD", nDays, "2015-01-01", 0.0001, 4),
  EEE: makeHist("EEE", nDays, "2015-01-01", -0.0001, 5),
  FFF: makeHist("FFF", nDays, "2015-01-01", 0.0006, 6)
};

// Alinear fechas al benchmark (misma longitud / fechas)
for (const h of Object.values(histories)) {
  assert(h.dates.length === bench.dates.length, "longitudes alineadas");
}

console.log("Running synthetic backtest…");
const r = await backtest(histories, bench, {
  topN: 2,
  years: 8,
  rebalanceFreq: 21,
  costPct: 0.001,
  buffer: 3,
  useMom121: true,
  maxPE: 15,
  useEbitda: true,
  fundamentals: { AAA: { trailingPE: 50, ebitda: 1, totalDebt: 10 } },
  portVolTarget: null
});

assert(r.stats.executionLagDays === 1, "executionLagDays === 1");
assert(r.stats.maxPE === null, "maxPE ignorado en stats");
assert(r.stats.useEbitda === false, "useEbitda ignorado en stats");
assert(r.stats.fundamentalsFiltersDisabled === true, "flag fundamentalsFiltersDisabled");
assert(r.stats.rankingMode === "mom121", "ranking mom121 puro");
assert(r.stats.activeOverlay === "none", "sin overlay en este test");
assert(Array.isArray(r.warnings) && r.warnings.length >= 2, "warnings presentes");
assert(r.stats.rebalances > 0, "hubo rebalances");
assert(r.holdingsLog.length > 0, "holdingsLog no vacío");

// Overlay único: si piden portVol + market vol, solo portVol
const rOv = await backtest(histories, bench, {
  topN: 2, years: 8, useMom121: true, portVolTarget: 0.35, volTarget: 0.30, ddBrake: true
});
assert(rOv.stats.activeOverlay === "portVol", "prioridad overlay = portVol");
assert(rOv.stats.volTarget === null, "market vol ignorado si hay portVol");
assert(rOv.stats.ddBrake === false, "ddBrake ignorado si hay portVol");

// Holdout por startDate/endDate
const rWin = await backtest(histories, bench, {
  topN: 2, useMom121: true, startDate: "2018-01-02", endDate: "2020-12-31", portVolTarget: null
});
assert(rWin.stats.startDate >= "2018-01-01", "startDate respetado");
assert(rWin.stats.endDate <= "2020-12-31", "endDate respetado");
assert(rWin.equityCurve[0].date >= "2018-01-01", "curva empieza en ventana");
assert(rWin.equityCurve.at(-1).date <= "2020-12-31", "curva termina en ventana");

// T+1: cada ejecución debe ser el día siguiente a signalDate (días hábiles del bench)
const dateIndex = new Map(bench.dates.map((d, i) => [d, i]));
for (const h of r.holdingsLog) {
  assert(h.signalDate, "signalDate en holdingsLog");
  const si = dateIndex.get(h.signalDate);
  const ei = dateIndex.get(h.date);
  assert(si != null && ei != null, "fechas en bench");
  assert(ei === si + 1, `T+1: exec ${h.date} debe ser signal ${h.signalDate}+1 día hábil (idx ${ei} vs ${si + 1})`);
}

// Buffer: con buffer>=1 y topN=2, en rebalances sucesivos debe haber overlap frecuente
// cuando el ranking es estable (AAA/BBB fuertes). Contamos overlap medio.
let overlaps = 0, pairs = 0;
for (let i = 1; i < r.holdingsLog.length; i++) {
  const prev = new Set((r.holdingsLog[i - 1].picks || []).map(p => p.ticker));
  const cur = new Set((r.holdingsLog[i].picks || []).map(p => p.ticker));
  if (prev.size === 0 || cur.size === 0) continue;
  pairs++;
  for (const t of cur) if (prev.has(t)) overlaps++;
}
const avgOverlap = pairs ? overlaps / pairs : 0;
assert(avgOverlap > 0.3, `buffer debería retener tenencias (avg overlap ${avgOverlap.toFixed(2)})`);

// winRateYears: debe estar en [0,1] y yearsCount > 0
const wr = r.stats.strategy.winRateYears;
assert(wr != null && wr >= 0 && wr <= 1, `winRateYears válido: ${wr}`);
assert(r.stats.strategy.yearsCount >= 5, "varios años en la curva");

// Curva finita y positiva
assert(r.equityCurve.every(p => isFinite(p.strategy) && p.strategy > 0), "equity finita > 0");

console.log("OK");
console.log(`  rebalances=${r.stats.rebalances} avgOverlap=${avgOverlap.toFixed(2)} winRateYears=${(wr * 100).toFixed(0)}%`);
console.log(`  CAGR strat=${(r.stats.strategy.cagr * 100).toFixed(1)}% bench=${(r.stats.benchmark.cagr * 100).toFixed(1)}%`);
