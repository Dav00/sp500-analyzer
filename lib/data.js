// ============ Proveedor de datos ============
// Primario: Yahoo Finance (API chart + quoteSummary con sesion cookie/crumb).
// Fallback de precios: Stooq (CSV diario).
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" };
import { DOMAINS } from "./domains.js";

// ---- Sesion de Yahoo (cookie + crumb para quoteSummary) ----
let session = null;
async function yahooSession() {
  if (session && Date.now() - session.t < 30 * 60 * 1000) return session;
  let cookie = "";
  try {
    const r1 = await fetch("https://fc.yahoo.com", { headers: UA, redirect: "follow" });
    // IMPORTANTE: en Node headers.get("set-cookie") une todas las cookies con ", "
    // y eso genera una cabecera Cookie malformada (causa de los HTTP 401).
    // getSetCookie() devuelve el array limpio; nos quedamos con la cookie A3.
    const all = r1.headers.getSetCookie?.() ?? [];
    const a3 = all.find(c => c.startsWith("A3=")) ?? all[0] ?? "";
    cookie = a3.split(";")[0];
  } catch { /* fc.yahoo responde 404 pero setea la cookie necesaria */ }
  const r2 = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
    headers: { ...UA, Cookie: cookie }
  });
  const crumb = (await r2.text()).trim();
  // Un crumb valido es alfanumerico corto. Yahoo responde "Invalid Cookie"
  // (IPs de datacenter, cookie malformada...) y hay que descartarlo.
  if (!crumb || crumb.length > 30 || /invalid/i.test(crumb) || crumb === "401" || crumb === "403") {
    throw new Error("No se pudo obtener el crumb de Yahoo");
  }
  session = { cookie, crumb, t: Date.now() };
  return session;
}

async function yahooChart(ticker, range = "10y") {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?range=${range}&interval=1d`;
  const res = await fetch(url, { headers: UA });
  if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
  const j = await res.json();
  const r = j?.chart?.result?.[0];
  if (!r || !r.timestamp) throw new Error("Yahoo sin datos");
  const ts = r.timestamp, q = r.indicators.quote[0];
  const dates = [], closes = [], highs = [], lows = [], opens = [], volumes = [];
  for (let i = 0; i < ts.length; i++) {
    if (q.close[i] == null || q.volume?.[i] == null) continue;
    dates.push(new Date(ts[i] * 1000).toISOString().slice(0, 10));
    closes.push(q.close[i]); highs.push(q.high[i]); lows.push(q.low[i]);
    opens.push(q.open[i]); volumes.push(q.volume[i]);
  }
  return { ticker, dates, opens, highs, lows, closes, volumes, meta: r.meta };
}

async function stooqDaily(ticker) {
  const t = ticker.includes(".") ? ticker : `${ticker.toLowerCase()}.us`;
  const url = `https://stooq.com/q/d/l/?s=${t}&i=d`;
  const res = await fetch(url, UA);
  if (!res.ok) throw new Error(`Stooq HTTP ${res.status}`);
  const text = await res.text();
  if (!text.startsWith("Date")) throw new Error("Stooq sin datos");
  const lines = text.trim().split("\n").slice(1);
  const dates = [], closes = [], highs = [], lows = [], opens = [], volumes = [];
  for (const line of lines) {
    const p = line.split(",");
    if (!p[0] || p[1] === "N/D" || p[1] === "") continue;
    dates.push(p[0]); opens.push(+p[1]); highs.push(+p[2]); lows.push(+p[3]);
    closes.push(+p[4]); volumes.push(+p[5] || 0);
  }
  return { ticker, dates, opens, highs, lows, closes, volumes, meta: {} };
}

export async function getHistory(ticker, range = "10y") {
  try { return await yahooChart(ticker, range); }
  catch { return await stooqDaily(ticker); }
}

// Fundamentales completos: P/E, capitalizacion, dividendo, web (para el logo),
// precio objetivo de los analistas y consenso.
// Nota despliegue: Yahoo bloquea/limita quoteSummary desde IPs de datacenter
// (Render, Heroku...). Reintentamos con sesion nueva y con el dominio query2.
export async function getFundamentals(ticker) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const s = await yahooSession();
      const host = attempt === 0 ? "query1" : "query2";
      const url = `https://${host}.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=assetProfile,summaryDetail,financialData&crumb=${encodeURIComponent(s.crumb)}`;
      const res = await fetch(url, { headers: { ...UA, Cookie: s.cookie } });
      if (!res.ok) {
        console.error(`[fundamentals] ${ticker} ${host} HTTP ${res.status} (intento ${attempt + 1})`);
        session = null; // fuerza sesion nueva en el reintento
        continue;
      }
      const j = await res.json();
      const q = j?.quoteSummary?.result?.[0];
      if (!q) {
        console.error(`[fundamentals] ${ticker} ${host}: respuesta sin resultado`, JSON.stringify(j).slice(0, 120));
        session = null;
        continue;
      }
      const raw = v => v?.raw ?? null;
      const fd = q.financialData ?? {};
      const website = q.assetProfile?.website ?? null;
      let domain = null;
      if (website) {
        try { domain = new URL(website).hostname.replace(/^www\./, ""); } catch { domain = null; }
      }
      return {
        trailingPE: raw(q.summaryDetail?.trailingPE),
        forwardPE: raw(q.summaryDetail?.forwardPE),
        marketCap: raw(q.summaryDetail?.marketCap),
        dividendYield: raw(q.summaryDetail?.dividendYield),
        ebitda: raw(fd.ebitda),
        totalDebt: raw(fd.totalDebt),
        ebitdaMargin: raw(fd.ebitdaMargins),
        ebitdaDebt: raw(fd.ebitda) != null && raw(fd.totalDebt) ? raw(fd.ebitda) / raw(fd.totalDebt) : null,
        website,
        domain,
        sector: q.assetProfile?.sector ?? null,
        industry: q.assetProfile?.industry ?? null,
        targetMean: raw(fd.targetMeanPrice),
        targetHigh: raw(fd.targetHighPrice),
        targetLow: raw(fd.targetLowPrice),
        recommendation: fd.recommendationKey ?? null,
        recommendationMean: raw(fd.recommendationMean),
        analysts: raw(fd.numberOfAnalystOpinions)
      };
    } catch (e) {
      console.error(`[fundamentals] ${ticker} intento ${attempt + 1}: ${e.message}`);
      session = null;
    }
  }
  // Fallback: Yahoo bloquea quoteSummary desde IPs de datacenter (Render, Heroku...).
  // 1) Nasdaq API pública (sin clave): objetivos de analistas + market cap.
  // 2) Finnhub si hay FINNHUB_API_KEY: P/E, dividendo, deuda y objetivos.
  try {
    const f = await nasdaqFundamentals(ticker);
    if (f?.targetMean != null) {
      console.log(`[fundamentals] ${ticker}: obtenido via Nasdaq (fallback)`);
      return f;
    }
  } catch (e) {
    console.error(`[fundamentals] ${ticker} fallback Nasdaq: ${e.message}`);
  }
  if (process.env.FINNHUB_API_KEY) {
    try {
      const f = await finnhubFundamentals(ticker);
      if (f) {
        console.log(`[fundamentals] ${ticker}: obtenido via Finnhub (fallback)`);
        return f;
      }
    } catch (e) {
      console.error(`[fundamentals] ${ticker} fallback Finnhub: ${e.message}`);
    }
  }
  return null;
}

/** Parsea "$1,234.56" / "215,604,584,992" / "N/A" → number|null */
function parseNasdaqNum(v) {
  if (v == null) return null;
  if (typeof v === "number" && Number.isFinite(v)) return v;
  const s = String(v).trim();
  if (!s || /^n\/?a$/i.test(s) || s === "--" || s === "—") return null;
  const n = Number(s.replace(/[$,%\s]/g, "").replace(/,/g, ""));
  return Number.isFinite(n) ? n : null;
}

/** Yahoo usa BRK-B; Nasdaq espera BRK.B */
function nasdaqSymbol(ticker) {
  return String(ticker).replace(/-/g, ".");
}

/** Solo capitalización. Primero Nasdaq (rápido, sin clave); si falla, Yahoo quoteSummary. */
export async function getMarketCap(ticker) {
  const sym = nasdaqSymbol(ticker);
  const opts = { headers: { ...UA, Accept: "application/json" } };
  try {
    const url = `https://api.nasdaq.com/api/quote/${encodeURIComponent(sym)}/summary?assetclass=stocks`;
    const res = await fetch(url, opts);
    if (res.ok) {
      const j = await res.json();
      const cap = parseNasdaqNum(j?.data?.summaryData?.MarketCap?.value);
      if (cap != null) return cap;
    }
  } catch { /* sigue con Yahoo */ }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const s = await yahooSession();
      const host = attempt === 0 ? "query1" : "query2";
      const url = `https://${host}.finance.yahoo.com/v10/finance/quoteSummary/${encodeURIComponent(ticker)}?modules=summaryDetail&crumb=${encodeURIComponent(s.crumb)}`;
      const res = await fetch(url, { headers: { ...UA, Cookie: s.cookie } });
      if (!res.ok) { session = null; continue; }
      const j = await res.json();
      const cap = j?.quoteSummary?.result?.[0]?.summaryDetail?.marketCap?.raw ?? null;
      if (cap != null) return cap;
      session = null;
    } catch {
      session = null;
    }
  }
  throw new Error("Sin MarketCap");
}

async function nasdaqFundamentals(ticker) {
  const opts = { headers: { ...UA, Accept: "application/json" } };
  const base = "https://api.nasdaq.com/api";
  const sym = nasdaqSymbol(ticker);
  const [tRes, sRes] = await Promise.all([
    fetch(`${base}/analyst/${encodeURIComponent(sym)}/targetprice`, opts),
    fetch(`${base}/quote/${encodeURIComponent(sym)}/summary?assetclass=stocks`, opts)
  ]);
  if (!tRes.ok && !sRes.ok) throw new Error(`Nasdaq HTTP ${tRes.status}/${sRes.status}`);

  const tJson = tRes.ok ? await tRes.json() : null;
  const sJson = sRes.ok ? await sRes.json() : null;
  const co = tJson?.data?.consensusOverview ?? null;
  const sd = sJson?.data?.summaryData ?? {};

  const buy = co?.buy ?? 0;
  const hold = co?.hold ?? 0;
  const sell = co?.sell ?? 0;
  const n = buy + hold + sell;
  // Escala Yahoo-like (1 compra fuerte … 5 venta): buy≈2, hold≈3, sell≈4
  const recommendationMean = n > 0 ? (buy * 2 + hold * 3 + sell * 4) / n : null;

  const targetMean = co?.priceTarget ?? parseNasdaqNum(sd.OneYrTarget?.value);
  const targetHigh = co?.highPriceTarget ?? null;
  const targetLow = co?.lowPriceTarget ?? null;
  const marketCap = parseNasdaqNum(sd.MarketCap?.value);
  const sector = sd.Sector?.value ?? null;
  const industry = sd.Industry?.value ?? null;

  if (targetMean == null && marketCap == null) return null;

  return {
    trailingPE: null,
    forwardPE: null,
    marketCap,
    dividendYield: null,
    ebitda: null,
    totalDebt: null,
    ebitdaMargin: null,
    ebitdaDebt: null,
    website: null,
    domain: DOMAINS[ticker] ?? null,
    sector,
    industry,
    targetMean,
    targetHigh,
    targetLow,
    recommendation: null,
    recommendationMean,
    analysts: n > 0 ? n : null
  };
}

async function finnhubFundamentals(ticker) {
  const key = process.env.FINNHUB_API_KEY;
  const base = `https://finnhub.io/api/v1`;
  const opts = { headers: UA };
  const [mRes, tRes, rRes, pRes] = await Promise.all([
    fetch(`${base}/stock/metric?symbol=${encodeURIComponent(ticker)}&metric=all&token=${key}`, opts),
    fetch(`${base}/stock/price-target?symbol=${encodeURIComponent(ticker)}&token=${key}`, opts),
    fetch(`${base}/stock/recommendation?symbol=${encodeURIComponent(ticker)}&token=${key}`, opts),
    fetch(`${base}/stock/profile2?symbol=${encodeURIComponent(ticker)}&token=${key}`, opts)
  ]);
  if (!mRes.ok && !tRes.ok) throw new Error(`Finnhub HTTP ${mRes.status}/${tRes.status}`);
  const metric = mRes.ok ? (await mRes.json())?.metric ?? {} : {};
  const target = tRes.ok ? await tRes.json() : {};
  const recs = rRes.ok ? await rRes.json() : [];
  const prof = pRes.ok ? await pRes.json() : {};

  // Consenso tipo Yahoo (1 = comprar fuerte ... 5 = vender fuerte)
  let recommendationMean = null;
  const r0 = recs[0];
  if (r0) {
    const n = (r0.strongBuy || 0) + (r0.buy || 0) + (r0.hold || 0) + (r0.sell || 0) + (r0.strongSell || 0);
    if (n > 0) {
      recommendationMean = ((r0.strongBuy || 0) * 1 + (r0.buy || 0) * 2 + (r0.hold || 0) * 3 + (r0.sell || 0) * 4 + (r0.strongSell || 0) * 5) / n;
    }
  }
  const hasData = Object.keys(metric).length > 0 || target.targetMean != null;
  if (!hasData) return null;

  let website = prof.website ?? null;
  let domain = null;
  if (website) {
    try { domain = new URL(website).hostname.replace(/^www\./, ""); } catch { domain = null; }
  }
  if (!domain) domain = DOMAINS[ticker] ?? null;
  return {
    trailingPE: metric.peTTM ?? null,
    forwardPE: metric.peForwardTTM ?? null,
    marketCap: metric.marketCapitalization != null ? metric.marketCapitalization * 1e6 : null,
    dividendYield: metric.dividendYieldTTM != null ? metric.dividendYieldTTM / 100 : null,
    ebitda: metric.ebitdaTTM ?? null,
    totalDebt: metric.totalDebtTTM ?? null,
    ebitdaMargin: null,
    ebitdaDebt: metric.ebitdaTTM != null && metric.totalDebtTTM ? metric.ebitdaTTM / metric.totalDebtTTM : null,
    website,
    domain,
    sector: prof.finnhubIndustry ?? null,
    industry: null,
    targetMean: target.targetMean ?? null,
    targetHigh: target.targetHigh ?? null,
    targetLow: target.targetLow ?? null,
    recommendation: null,
    recommendationMean,
    analysts: target.numberOfAnalysts ?? null
  };
}
