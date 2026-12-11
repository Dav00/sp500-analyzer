// ============ Proveedor de datos ============
// Primario: Yahoo Finance (API chart + quoteSummary con sesion cookie/crumb).
// Fallback de precios: Stooq (CSV diario).
const UA = { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36" };

// ---- Sesion de Yahoo (cookie + crumb para quoteSummary) ----
let session = null;
async function yahooSession() {
  if (session && Date.now() - session.t < 30 * 60 * 1000) return session;
  let cookie = "";
  try {
    const r1 = await fetch("https://fc.yahoo.com", { headers: UA, redirect: "follow" });
    const setC = r1.headers.get("set-cookie") || "";
    cookie = setC.split(";")[0];
  } catch { /* fc.yahoo responde 404 pero setea la cookie necesaria */ }
  const r2 = await fetch("https://query1.finance.yahoo.com/v1/test/getcrumb", {
    headers: { ...UA, Cookie: cookie }
  });
  const crumb = (await r2.text()).trim();
  if (!crumb || crumb.length > 30) throw new Error("No se pudo obtener el crumb de Yahoo");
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
  return null;
}
