// Banco de pruebas: carga el universo una vez (cache en disco) y compara
// variantes de la estrategia contra el SPY. Uso:
//   node scripts/experiment.mjs            # usa cache si existe
//   node scripts/experiment.mjs --refresh  # re-descarga
import fs from "fs";
import path from "path";
import os from "os";
import { UNIVERSE } from "../lib/universe.js";
import { getHistory } from "../lib/data.js";
import { backtest } from "../lib/backtest.js";

const CACHE = path.join(os.tmpdir(), "opencode", "sp500-sweep-data.json");
const refresh = process.argv.includes("--refresh");
const YEARS = 10;

async function loadData() {
  if (!refresh && fs.existsSync(CACHE)) {
    console.log("Usando cache:", CACHE);
    return JSON.parse(fs.readFileSync(CACHE, "utf8"));
  }
  const histories = {};
  const tickers = UNIVERSE.map(u => u[0]).filter(t => t !== "SPY");
  let idx = 0, done = 0;
  const CONC = 10;
  async function worker() {
    while (idx < tickers.length) {
      const t = tickers[idx++];
      try {
        const h = await getHistory(t, "12y");
        if (h && h.closes.length > 300) { histories[t] = h; }
      } catch { }
      if (++done % 100 === 0) console.log(`descargadas ${done}/${tickers.length}`);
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

const { histories, bench } = await loadData();
console.log(`Universo: ${Object.keys(histories).length} tickers, bench: ${bench.closes.length} dias`);

const fmt = s => `CAGR ${(s.cagr * 100).toFixed(1)}% | vol ${(s.vol * 100).toFixed(1)}% | Sharpe ${s.sharpe.toFixed(2)} | maxDD ${(s.maxDD * 100).toFixed(1)}%`;

async function run(name, opts) {
  const r = await backtest(histories, bench, { years: YEARS, costPct: 0.001, ...opts });
  console.log(`\n== ${name}`);
  console.log("  ESTRATEGIA:", fmt(r.stats.strategy));
  console.log("  SPY      :", fmt(r.stats.benchmark));
  console.log("  alpha ann:", ((r.stats.strategy.cagr - r.stats.benchmark.cagr) * 100).toFixed(1) + "pp",
    "| rebalances:", r.stats.rebalances);
  return r;
}

// ---------- Variantes ----------
run("A. Baseline actual (topN5, mensual, sin mom121)", { topN: 5, rebalanceFreq: 21, useMom121: false });
run("B. mom121 topN5 mensual", { topN: 5, rebalanceFreq: 21, useMom121: true });
run("C. mom121 topN10 mensual", { topN: 10, rebalanceFreq: 21, useMom121: true });
run("D. mom121 topN10 trimestral", { topN: 10, rebalanceFreq: 63, useMom121: true, buffer: 2 });
run("E. D + filtro regimen SPY>SMA200", { topN: 10, rebalanceFreq: 63, useMom121: true, buffer: 2, regimeFilter: true });
run("F. mom-voladj topN15 trimestral + regimen", { topN: 15, rebalanceFreq: 63, useMom121: true, momVolAdj: true, buffer: 2, regimeFilter: true });
run("H. B + filtro regimen (vigilancia cada 5d)", { topN: 5, rebalanceFreq: 21, useMom121: true, regimeFilter: true });
run("I. H + topN8", { topN: 8, rebalanceFreq: 21, useMom121: true, regimeFilter: true });
run("J. B + volTarget 30%", { topN: 5, rebalanceFreq: 21, useMom121: true, volTarget: 0.30 });
run("K. H + volTarget 30%", { topN: 5, rebalanceFreq: 21, useMom121: true, regimeFilter: true, volTarget: 0.30 });
run("L. mom121 (12-3) topN5 mensual", { topN: 5, rebalanceFreq: 21, useMom121: true, skipMonths: 3 });
run("M. L + regimen", { topN: 5, rebalanceFreq: 21, useMom121: true, skipMonths: 3, regimeFilter: true });
run("N. B + portVolTarget 35%", { topN: 5, rebalanceFreq: 21, useMom121: true, portVolTarget: 0.35 });
run("O. B + freno DD", { topN: 5, rebalanceFreq: 21, useMom121: true, ddBrake: true });
run("P. B + portVolTarget 40% + freno DD", { topN: 5, rebalanceFreq: 21, useMom121: true, portVolTarget: 0.40, ddBrake: true });
run("Q. I(8) + portVolTarget 40% + freno DD", { topN: 8, rebalanceFreq: 21, useMom121: true, regimeFilter: true, portVolTarget: 0.40, ddBrake: true });
