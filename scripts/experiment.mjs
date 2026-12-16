// Banco de pruebas honesto: spec a priori + holdout + sensibilidad acotada.
// Uso:
//   node scripts/experiment.mjs            # usa cache si existe
//   node scripts/experiment.mjs --refresh  # re-descarga
//   node scripts/experiment.mjs --universe 80
import fs from "fs";
import path from "path";
import os from "os";
import { UNIVERSE } from "../lib/universe.js";
import { getHistory } from "../lib/data.js";
import { backtest } from "../lib/backtest.js";

const CACHE = path.join(os.tmpdir(), "opencode", "sp500-sweep-data.json");
const refresh = process.argv.includes("--refresh");
const uniArg = process.argv.find(a => a.startsWith("--universe="));
const UNI_LIMIT = uniArg ? parseInt(uniArg.split("=")[1], 10) : null;

/** Spec congelada a priori (no elegida tras ver el holdout). */
const SPEC = {
  name: "SPEC mom121 puro + portVol 35%",
  topN: 5,
  rebalanceFreq: 21,
  buffer: 3,
  useMom121: true,
  momVolAdj: false,
  portVolTarget: 0.35,
  regimeFilter: false,
  costPct: 0.001
};

const IN_SAMPLE_START = "2016-01-04";
const IN_SAMPLE_END = "2022-12-30";
const HOLD_OUT_START = "2023-01-03";
const HOLD_OUT_END = null; // hasta el último dato disponible

async function loadData() {
  if (!refresh && fs.existsSync(CACHE)) {
    console.log("Usando cache:", CACHE);
    return JSON.parse(fs.readFileSync(CACHE, "utf8"));
  }
  const histories = {};
  let tickers = UNIVERSE.map(u => u[0]).filter(t => t !== "SPY");
  if (UNI_LIMIT) tickers = tickers.slice(0, UNI_LIMIT);
  let idx = 0, done = 0;
  const CONC = 10;
  async function worker() {
    while (idx < tickers.length) {
      const t = tickers[idx++];
      try {
        const h = await getHistory(t, "12y");
        if (h && h.closes.length > 300) histories[t] = h;
      } catch { /* skip */ }
      if (++done % 50 === 0) console.log(`descargadas ${done}/${tickers.length}`);
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  const bench = await getHistory("SPY", "15y");
  const data = { histories, bench, n: Object.keys(histories).length };
  fs.mkdirSync(path.dirname(CACHE), { recursive: true });
  fs.writeFileSync(CACHE, JSON.stringify(data));
  console.log("Cache guardada:", CACHE);
  return data;
}

function sliceUniverse(histories, n) {
  if (!n) return histories;
  const out = {};
  let i = 0;
  for (const [t, h] of Object.entries(histories)) {
    if (i++ >= n) break;
    out[t] = h;
  }
  return out;
}

const raw = await loadData();
const histories = UNI_LIMIT ? sliceUniverse(raw.histories, UNI_LIMIT) : raw.histories;
const { bench } = raw;
console.log(`Universo: ${Object.keys(histories).length} tickers, bench: ${bench.closes.length} dias`);
console.log("Spec a priori:", SPEC.name);

const fmt = s => `CAGR ${(s.cagr * 100).toFixed(1)}% | vol ${(s.vol * 100).toFixed(1)}% | Sharpe ${s.sharpe.toFixed(2)} | maxDD ${(s.maxDD * 100).toFixed(1)}%`;

async function run(name, opts) {
  const r = await backtest(histories, bench, { costPct: 0.001, ...opts });
  const alpha = (r.stats.strategy.cagr - r.stats.benchmark.cagr) * 100;
  console.log(`\n== ${name}`);
  console.log("  ESTRATEGIA:", fmt(r.stats.strategy));
  console.log("  SPY      :", fmt(r.stats.benchmark));
  console.log("  alpha ann:", alpha.toFixed(1) + "pp",
    "| rebalances:", r.stats.rebalances,
    "| ranking:", r.stats.rankingMode,
    "| overlay:", r.stats.activeOverlay);
  return { name, r, alpha };
}

// ---------- 1) Spec a priori: in-sample vs holdout ----------
const is = await run(`IN-SAMPLE  (${IN_SAMPLE_START} → ${IN_SAMPLE_END})`, {
  ...SPEC,
  startDate: IN_SAMPLE_START,
  endDate: IN_SAMPLE_END
});

const oos = await run(`HOLD-OUT   (${HOLD_OUT_START} → hoy)`, {
  ...SPEC,
  startDate: HOLD_OUT_START,
  endDate: HOLD_OUT_END
});

await run(`FULL WINDOW (2016 → hoy, misma spec)`, {
  ...SPEC,
  startDate: IN_SAMPLE_START,
  endDate: null
});

// ---------- 2) Sensibilidad acotada en HOLD-OUT (no para crowning winners) ----------
console.log("\n---- Sensibilidad (solo hold-out) ----");
const sens = [
  ["S1. sin portVol", { ...SPEC, portVolTarget: null, startDate: HOLD_OUT_START, endDate: null }],
  ["S2. topN=8", { ...SPEC, topN: 8, startDate: HOLD_OUT_START, endDate: null }],
  ["S3. régimen+histéresis 2%", { ...SPEC, regimeFilter: true, regimeHysteresis: 0.02, startDate: HOLD_OUT_START, endDate: null }],
  ["S4. multi-método (control)", { ...SPEC, useMom121: false, startDate: HOLD_OUT_START, endDate: null }]
];
for (const [name, opts] of sens) {
  await run(name, opts);
}

console.log("\n==== RESUMEN ====");
console.log(`Spec: ${SPEC.name}`);
console.log(`In-sample alpha:  ${is.alpha.toFixed(1)} pp`);
console.log(`Hold-out alpha:   ${oos.alpha.toFixed(1)} pp`);
console.log("(Si el hold-out colapsa vs in-sample, la spec no generaliza.)");
