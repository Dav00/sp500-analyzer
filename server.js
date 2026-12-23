import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { getHistory, getFundamentals, getMarketCaps } from "./lib/data.js";
import { analyzeSeries } from "./lib/analysis.js";
import { profileAnalysis, scenarioText } from "./lib/profile.js";
import { backtest } from "./lib/backtest.js";
import { TICKERS, NAMES, SECTORS, BENCHMARK, UNIVERSE } from "./lib/universe.js";
import { DOMAINS } from "./lib/domains.js";

const logoUrl = t => DOMAINS[t] ? `https://www.google.com/s2/favicons?domain=${DOMAINS[t]}&sz=64` : null;
const consensusLabel = mean => {
  if (mean == null) return null;
  if (mean <= 1.8) return "Compra fuerte";
  if (mean <= 2.5) return "Compra";
  if (mean <= 3.2) return "Neutral";
  if (mean <= 4) return "Venta";
  return "Venta fuerte";
};

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
app.use(express.static(path.join(__dirname, "public")));

// ============ Cache en memoria (1 hora) ============
const cache = new Map();
const TTL = 60 * 60 * 1000;
const getCache = (k, ttl = TTL) => {
  const e = cache.get(k);
  if (e && Date.now() - e.t < (e.ttl ?? ttl)) return e.v;
  return null;
};
const setCache = (k, v, ttl = TTL) => cache.set(k, { t: Date.now(), v, ttl });

const mapWithPct = (arr, dates, decimals = 2) => arr.map((v, i) => ({
  date: dates[i],
  value: v == null ? null : Math.round(v * 10 ** decimals) / 10 ** decimals
}));

// ============ API ============

// Universo disponible
app.get("/api/universe", (req, res) => {
  res.json({ universe: UNIVERSE, benchmark: BENCHMARK });
});

// Analisis completo de una accion
app.get("/api/analysis/:ticker", async (req, res) => {
  try {
    const ticker = req.params.ticker.toUpperCase();
    const key = `analysis:${ticker}`;
    const cached = getCache(key);
    if (cached) return res.json(cached);

    const hist = await getHistory(ticker, "10y");
    if (!hist || hist.closes.length < 260) return res.status(404).json({ error: `Datos insuficientes para ${ticker}` });

    const analysis = analyzeSeries(hist.closes, hist.highs, hist.lows, hist.volumes);
    const fund = await getFundamentals(ticker);

    // Perfil defensivo: beta real vs SPY + texto de escenarios futuros
    let profileData = null;
    try {
      const spyHist = await getHistory(BENCHMARK.ticker, "2y");
      if (spyHist && spyHist.closes.length > 100) {
        profileData = profileAnalysis(hist, spyHist);
        if (profileData) {
          profileData.scenarios = scenarioText(profileData, analysis.indicators, fund, analysis.name || NAMES[ticker] || ticker);
        }
      }
    } catch { /* el perfil es opcional */ }

    // Puntuacion de valoracion fundamental (P/E relativo al SP500 ~22).
    // No exigir trailingPE: en Render a veces solo llegan objetivos (Nasdaq/Finnhub).
    let fundamental = null;
    if (fund) {
      const pe = fund.trailingPE;
      const peScore = pe != null
        ? Math.round(Math.max(-100, Math.min(100, (22 - pe) / 22 * 100)))
        : null;
      const note = pe == null
        ? "Sin P/E disponible"
        : pe < 15 ? "Barato vs mercado" : pe > 35 ? "Cara vs mercado" : "En linea con el mercado";
      fundamental = { ...fund, score: peScore, note };
    }

    const dates = hist.dates.slice(-750);
    const result = {
      ticker,
      name: NAMES[ticker] || ticker,
      date: dates[dates.length - 1],
      ...analysis,
      fundamentals: fundamental,
      profile: profileData,
      logo: logoUrl(ticker) || `https://placehold.co/64x64/1a2135/8a93a8?text=${encodeURIComponent(ticker.slice(0, 2))}`,
      targets: fund?.targetMean != null ? {
        mean: fund.targetMean,
        high: fund.targetHigh,
        low: fund.targetLow,
        analysts: fund.analysts,
        upside: analysis.price ? fund.targetMean / analysis.price - 1 : null,
        consensus: consensusLabel(fund.recommendationMean),
        consensusMean: fund.recommendationMean
      } : null,
      chart: {
        dates,
        price: mapWithPct(hist.closes.slice(-750), dates),
        sma50: mapWithPct(analysis.series.sma50, dates),
        sma200: mapWithPct(analysis.series.sma200, dates),
        bollUpper: mapWithPct(analysis.series.bollUpper, dates),
        bollLower: mapWithPct(analysis.series.bollLower, dates),
        rsi: mapWithPct(analysis.series.rsi, dates),
        macdHist: mapWithPct(analysis.series.macdHist, dates),
        macdLine: mapWithPct(analysis.series.macdLine, dates),
        macdSignal: mapWithPct(analysis.series.macdSignal, dates),
        volumes: mapWithPct(analysis.series.volumes, dates, 0)
      }
    };
    delete result.series;
    setCache(key, result);
    res.json(result);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Ranking del universo (limita la concurrencia para no saturar)
app.get("/api/ranking", async (req, res) => {
  try {
    const key = "ranking";
    const cached = getCache(key);
    if (cached) return res.json(cached);

    const tickers = TICKERS;
    const spy = await getHistory(BENCHMARK.ticker, "2y");
    const results = [];
    const CONC = 6;
    let idx = 0;
    async function worker() {
      while (idx < tickers.length) {
        const t = tickers[idx++];
        try {
          const h = await getHistory(t, "2y");
          if (!h || h.closes.length < 260) continue;
          const a = analyzeSeries(h.closes, h.highs, h.lows, h.volumes);
          // perfil defensivo (beta real vs SPY) para filtrar por sector/perfil
          let beta = null, profileLabel = null;
          if (spy && spy.closes.length > 100) {
            try {
              const p = profileAnalysis(h, spy);
              if (p) { beta = p.beta; profileLabel = p.label; }
            } catch { }
          }
          results.push({
            ticker: t,
            name: NAMES[t] || t,
            domain: DOMAINS[t] || null,
            sector: SECTORS[t] || null,
            beta: beta != null ? Math.round(beta * 100) / 100 : null,
            profileLabel,
            price: Math.round(a.price * 100) / 100,
            score: a.score,
            advice: a.advice,
            confidence: a.confidence,
            rsi: a.indicators.rsi != null ? Math.round(a.indicators.rsi * 10) / 10 : null,
            ret3m: a.indicators.ret3m != null ? Math.round(a.indicators.ret3m * 1000) / 10 : null,
            ret12m: a.indicators.ret12m != null ? Math.round(a.indicators.ret12m * 1000) / 10 : null,
            vol: a.indicators.annVol != null ? Math.round(a.indicators.annVol * 1000) / 10 : null
          });
        } catch { /* salta la que falle */ }
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));
    results.sort((a, b) => b.score - a.score);
    const out = { generated: new Date().toISOString(), count: results.length, ranking: results };
    setCache(key, out);
    res.json(out);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

const SECTOR_TTL = 6 * 60 * 60 * 1000;
let sectorWeightsInflight = null;

async function computeSectorWeights() {
  const tickers = TICKERS;
  const caps = await getMarketCaps(tickers);
  const rows = [];
  const missing = [];
  for (const t of tickers) {
    const marketCap = caps.get(t);
    if (marketCap == null) {
      missing.push(t);
      continue;
    }
    rows.push({
      ticker: t,
      name: NAMES[t] || t,
      sector: SECTORS[t] || "Sin sector",
      marketCap,
      domain: DOMAINS[t] || null
    });
  }

  const totalCap = rows.reduce((s, r) => s + r.marketCap, 0);
  const bySector = new Map();
  for (const r of rows) {
    if (!bySector.has(r.sector)) bySector.set(r.sector, []);
    bySector.get(r.sector).push(r);
  }

  const sectors = [...bySector.entries()].map(([sector, list]) => {
    list.sort((a, b) => b.marketCap - a.marketCap);
    const marketCap = list.reduce((s, r) => s + r.marketCap, 0);
    return {
      sector,
      marketCap,
      weight: totalCap > 0 ? marketCap / totalCap : 0,
      count: list.length,
      top: list.slice(0, 8).map(r => ({
        ticker: r.ticker,
        name: r.name,
        domain: r.domain,
        marketCap: r.marketCap,
        weightInSector: marketCap > 0 ? r.marketCap / marketCap : 0,
        weightInIndex: totalCap > 0 ? r.marketCap / totalCap : 0
      })),
      holdings: list.map(r => ({
        ticker: r.ticker,
        name: r.name,
        domain: r.domain,
        marketCap: r.marketCap,
        weightInSector: marketCap > 0 ? r.marketCap / marketCap : 0,
        weightInIndex: totalCap > 0 ? r.marketCap / totalCap : 0
      }))
    };
  }).sort((a, b) => b.marketCap - a.marketCap);

  return {
    generated: new Date().toISOString(),
    universe: tickers.length,
    covered: rows.length,
    missing: missing.length,
    missingTickers: missing.slice(0, 40),
    totalCap,
    sectors
  };
}

function loadSectorWeightsCached(force = false) {
  const key = "sector-weights";
  if (!force) {
    const cached = getCache(key, SECTOR_TTL);
    if (cached) return Promise.resolve(cached);
    if (sectorWeightsInflight) return sectorWeightsInflight;
  }
  const pending = computeSectorWeights()
    .then(out => {
      setCache(key, out, SECTOR_TTL);
      return out;
    })
    .finally(() => {
      if (sectorWeightsInflight === pending) sectorWeightsInflight = null;
    });
  sectorWeightsInflight = pending;
  return pending;
}

// Peso por sector GICS según capitalización de mercado del universo S&P 500
app.get("/api/sector-weights", async (req, res) => {
  try {
    const force = req.query._ != null;
    res.json(await loadSectorWeightsCached(force));
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Backtesting de la estrategia multi-metodo vs SPY
app.get("/api/backtest", async (req, res) => {
  try {
    const years = Math.min(10, Math.max(2, parseInt(req.query.years) || 8));
    const topN = Math.min(10, Math.max(1, parseInt(req.query.topn) || 5));
    const universeSize = Math.min(80, Math.max(10, parseInt(req.query.universe) || 40));
    const costPct = Math.min(0.01, Math.max(0, parseFloat(req.query.cost) || 0.001));
    const buffer = Math.min(5, Math.max(1, parseInt(req.query.buffer) || 3));
    // Spec de producto: ranking mom 12-1 puro (mom121=0 → multi-método research).
    const useMom121 = req.query.mom121 !== "0";
    const maxPE = req.query.maxpe ? Math.min(200, Math.max(3, parseFloat(req.query.maxpe))) : null;
    const useEbitda = req.query.ebitda === "1";
    // Un solo overlay: portVol por defecto; vol de mercado solo si portvolt=0 y voltarget>0.
    const portVolTarget = req.query.portvolt != null && req.query.portvolt !== ""
      ? (parseFloat(req.query.portvolt) === 0 ? null : Math.min(0.6, Math.max(0.1, parseFloat(req.query.portvolt))))
      : 0.35;
    const volTarget = portVolTarget == null && req.query.voltarget
      ? Math.min(0.4, Math.max(0.05, parseFloat(req.query.voltarget)))
      : null;
    const regimeFilter = req.query.regime === "1";
    const regimeHysteresis = req.query.regimeHyst != null
      ? Math.min(0.1, Math.max(0, parseFloat(req.query.regimeHyst)))
      : 0.02;
    const key = `backtest:v3:${years}:${topN}:${universeSize}:${costPct}:${buffer}:${useMom121 ? 1 : 0}:${volTarget ?? "x"}:${portVolTarget ?? "x"}:${regimeFilter ? 1 : 0}:${regimeHysteresis}`;
    const cached = getCache(key);
    if (cached) return res.json(cached);

    const { histories } = await loadUniverseHistories(universeSize);

    const bench = await getHistory(BENCHMARK.ticker, "12y");
    if (!bench || bench.closes.length < 300) throw new Error("No se pudieron obtener datos del benchmark SPY");

    const result = await backtest(histories, bench, {
      topN, years, costPct, buffer, useMom121, maxPE, volTarget, useEbitda,
      portVolTarget, regimeFilter, regimeHysteresis
    });
    result.universeUsed = Object.keys(histories).length;
    result.universeMode = "fixed-tickers";
    setCache(key, result);
    res.json(result);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Setups de corto plazo (swing): pantalla de probabilidades para 2-6 semanas
app.get("/api/swing", async (req, res) => {
  try {
    const key = "swing";
    const cached = getCache(key);
    if (cached) return res.json(cached);

    const { swingSetup } = await import("./lib/swing.js");
    const spy = await getHistory(BENCHMARK.ticker, "2y");
    const results = [];
    let idx = 0;
    const CONC = 8;
    async function worker() {
      while (idx < TICKERS.length) {
        const t = TICKERS[idx++];
        try {
          const h = await getHistory(t, "2y");
          if (!h || h.closes.length < 270) continue;
          const s = swingSetup(h.closes, h.highs, h.lows, h.volumes);
          if (!s) continue;
          // perfil defensivo (beta real vs SPY) para el filtro por sectores/perfiles
          let beta = null, profileLabel = null;
          if (spy && spy.closes.length > 100) {
            try {
              const p = profileAnalysis(h, spy);
              if (p) { beta = p.beta; profileLabel = p.label; }
            } catch { }
          }
          results.push({
            ticker: t,
            name: NAMES[t] || t,
            domain: DOMAINS[t] || null,
            sector: SECTORS[t] || null,
            beta: beta != null ? Math.round(beta * 100) / 100 : null,
            profileLabel,
            ...s,
            price: Math.round(s.price * 100) / 100,
            stop: Math.round(s.stop * 100) / 100,
            target: Math.round(s.target * 100) / 100,
            rr: Math.round(s.rr * 100) / 100
          });
        } catch { }
      }
    }
    await Promise.all(Array.from({ length: CONC }, worker));
    results.sort((a, b) => b.score - a.score);
    const buys = results.filter(r => r.setup.includes("COMPRA")).length;
    const out = {
      generated: new Date().toISOString(),
      count: results.length,
      buys,
      top: results.slice(0, 40)
    };
    setCache(key, out);
    res.json(out);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Backtest especifico de la estrategia de swing (2-6 semanas)
app.get("/api/swing-backtest", async (req, res) => {
  try {
    const threshold = Math.min(95, Math.max(40, parseInt(req.query.threshold) || 70));
    const years = Math.min(15, Math.max(2, parseInt(req.query.years) || 10));
    const universeSize = Math.min(503, Math.max(10, parseInt(req.query.universe) || 503));
    const costPct = Math.min(0.01, Math.max(0, parseFloat(req.query.cost) || 0.001));
    const regimeFilter = req.query.regime === "1";
    const key = `swingbt:${threshold}:${years}:${universeSize}:${costPct}:${regimeFilter ? 1 : 0}`;
    const cached = getCache(key);
    if (cached) return res.json(cached);

    const { histories } = await loadUniverseHistories(universeSize);
    const bench = await getHistory(BENCHMARK.ticker, "15y");
    const { swingBacktest } = await import("./lib/swingBacktest.js");
    const result = swingBacktest(histories, bench, { threshold, years, costPct, regimeFilter });
    result.universeUsed = Object.keys(histories).length;
    result.universeMode = "fixed-tickers";
    setCache(key, result);
    res.json(result);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

// Optimizador: barre el numero de acciones (topN) y compara metricas.
// Reutiliza el historial descargado para no volver a pedirlo.
const histCache = new Map(); // clave universo -> { h: historiales, t: timestamp }
const HIST_TTL = 30 * 60 * 1000;

/** Universo fijo (primeros N tickers del S&P actual). Nunca usa el ranking
 *  contemporáneo: eso sesgaría el backtest hacia ganadores de hoy. */
async function loadUniverseHistories(universeSize) {
  const universe = TICKERS.slice(0, universeSize);
  const ck = `hist:fixed:${universeSize}`;
  const c = histCache.get(ck);
  if (c && Date.now() - c.t < HIST_TTL) return { histories: c.h, universe: c.u, fundamentals: c.f };
  const histories = {}, fundamentals = {};
  let idx = 0;
  const CONC = 6;
  async function worker() {
    while (idx < universe.length) {
      const t = universe[idx++];
      try {
        const h = await getHistory(t, "12y");
        if (h && h.closes.length > 300) histories[t] = h;
        // No cargamos fundamentales para backtest: P/E/EBITDA actuales serían look-ahead.
      } catch { }
    }
  }
  await Promise.all(Array.from({ length: CONC }, worker));
  histCache.set(ck, { h: histories, u: universe, f: fundamentals, t: Date.now() });
  return { histories, universe, fundamentals };
}

app.get("/api/backtest-optimize", async (req, res) => {
  try {
    const years = Math.min(10, Math.max(2, parseInt(req.query.years) || 8));
    const universeSize = Math.min(80, Math.max(10, parseInt(req.query.universe) || 40));
    const useMom121 = req.query.mom121 !== "0";
    const portVolTarget = 0.35;
    const key = `optimize:v3:${years}:${universeSize}:${useMom121 ? 1 : 0}`;
    const cached = getCache(key);
    if (cached) return res.json(cached);

    const { histories } = await loadUniverseHistories(universeSize);
    const bench = await getHistory(BENCHMARK.ticker, "12y");
    if (!bench || bench.closes.length < 300) throw new Error("No se pudieron obtener datos del benchmark SPY");

    // Exploración in-sample: no es validación out-of-sample.
    const sweep = [];
    for (let topN = 2; topN <= 10; topN++) {
      const r = await backtest(histories, bench, {
        topN, years, costPct: 0.001, buffer: 3, useMom121, portVolTarget
      });
      sweep.push({
        topN,
        cagr: r.stats.strategy.cagr,
        sharpe: r.stats.strategy.sharpe,
        maxDD: r.stats.strategy.maxDD,
        vol: r.stats.strategy.vol,
        ret: r.stats.strategy.totalReturn,
        rebalances: r.stats.rebalances,
        benchCagr: r.stats.benchmark.cagr
      });
    }
    const out = {
      generated: new Date().toISOString(),
      universeSize,
      years,
      useMom121,
      rankingMode: useMom121 ? "mom121" : "multiMethod",
      portVolTarget,
      maxPE: null,
      note: "Barrido in-sample sobre el mismo periodo; no es validación holdout.",
      universeMode: "fixed-tickers",
      sweep
    };
    setCache(key, out);
    res.json(out);
  } catch (e) {
    res.status(502).json({ error: e.message });
  }
});

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`SP500 Analyzer en http://localhost:${PORT}`);
  loadSectorWeightsCached().catch(err => console.error("[sector-weights]", err.message));
});
