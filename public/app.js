// ============ Frontend SP500 Analyzer ============
const $ = id => document.getElementById(id);
const fmtPct = (v, dec = 1) => v == null ?"—" :`${v > 0 ?"+" :""}${v.toFixed(dec)}%`;
const fmtNum = (v, dec = 2) => v == null ?"—" : v.toLocaleString("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec });
const cls = v => v > 0 ?"pos" : v < 0 ?"neg" :"";

// ---- Tabs ----
document.querySelectorAll(".tab").forEach(btn => btn.addEventListener("click", () => {
  document.querySelectorAll(".tab, .tabpane").forEach(el => el.classList.remove("active"));
  btn.classList.add("active");
  $(`tab-${btn.dataset.tab}`).classList.add("active");
}));

Chart.defaults.color ="#8a93a8";
Chart.defaults.borderColor ="rgba(36,44,68,.8)";
Chart.defaults.font.family ="Segoe UI, system-ui";
Chart.defaults.animation = false; // renderizado instantaneo (evita lineas a medio dibujar)
Chart.defaults.locale ="es";     // meses en español en los ejes temporales

// Eje X temporal con formato español: unidad automatica o forzada
const esMonth = d => d.toLocaleDateString("es-ES", { month:"short" });
const esDateFull = label => new Date(label).toLocaleDateString("es-ES", { day:"numeric", month:"short", year:"numeric" });
// Formato compacto español: 12 M, 1,5 M, 850 mil
const compact = v => new Intl.NumberFormat("es-ES", { notation:"compact", maximumFractionDigits: 1 }).format(v);
function timeScale(unit) {
  const time = { tooltipFormat:"d MMM yyyy" };
  if (unit) { time.unit = unit; }
  return {
    type:"time", time,
    ticks: {
      maxTicksLimit: 9, autoSkip: true,
      callback: v => {
        const d = new Date(v);
        if (unit ==="week" || unit ==="day") return`${d.getDate()} ${esMonth(d)}`;
        return`${esMonth(d)} ${d.getFullYear()}`;
      }
    }
  };
}

function badge(advice) {
  const map = {
"COMPRAR FUERTE":"b-buy2","COMPRAR":"b-buy",
"MANTENER":"b-hold","VENDER":"b-sell","VENDER FUERTE":"b-sell2"
  };
  return`<span class="badge ${map[advice] ||"b-hold"}">${advice}</span>`;
}
function scoreColor(sc) {
  return sc >= 58 ?"#2ecc71" : sc >= 42 ?"#f1c40f" :"#e74c3c";
}

// ============ RANKING ============
async function loadRanking(force = false) {
  const st = $("rank-status");
  st.innerHTML =`<span class="loading"><span class="spin">⏳</span> Analizando universo (puede tardar ~1-2 min la primera vez)…</span>`;
  try {
    const res = await fetch(force ?`/api/ranking?_=${Date.now()}` :"/api/ranking");
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    st.textContent =`${data.count} acciones · generado: ${new Date(data.generated).toLocaleTimeString("es-ES")}`;
    renderRanking(data.ranking);
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

function renderRanking(ranking) {
  window._rankData = ranking;
  const buys = ranking.filter(r => r.advice.includes("COMPRAR")).length;
  const sells = ranking.filter(r => r.advice.includes("VENDER")).length;
  const avg = ranking.reduce((s, r) => s + r.score, 0) / (ranking.length || 1);
  $("rank-summary").innerHTML =`
    <div class="card"><div class="kpi-label">Acciones analizadas</div><div class="kpi-value">${ranking.length}</div></div>
    <div class="card"><div class="kpi-label">Señales de compra</div><div class="kpi-value pos">${buys}</div></div>
    <div class="card"><div class="kpi-label">Señales de venta</div><div class="kpi-value neg">${sells}</div></div>
    <div class="card"><div class="kpi-label">Puntuación media del mercado</div><div class="kpi-value">${avg.toFixed(1)}</div></div>`;
  // poblar selector de sectores (una vez)
  const sel = $("rk-sector");
  if (sel.options.length <= 1) {
    const sectors = [...new Set(ranking.map(r => r.sector).filter(Boolean))].sort();
    for (const s of sectors) sel.innerHTML +=`<option value="${s}">${s}</option>`;
  }
  renderRankingRows();
}

function renderRankingRows() {
  const ranking = window._rankData || [];
  const sector = $("rk-sector").value;
  const profile = $("rk-profile").value;
  const q = $("rk-search").value.trim().toLowerCase();
  const filtered = ranking.filter(r => {
    if (sector && r.sector !== sector) return false;
    if (profile) {
      const b = r.beta;
      if (b == null) return false;
      if (profile ==="def" && b >= 0.85) return false;
      if (profile ==="semi" && (b < 0.85 || b >= 1)) return false;
      if (profile ==="neu" && (b < 1 || b >= 1.15)) return false;
      if (profile ==="cyc" && (b < 1.15 || b >= 1.4)) return false;
      if (profile ==="agr" && b <= 1.4) return false;
    }
    if (q && !r.ticker.toLowerCase().includes(q) && !r.name.toLowerCase().includes(q)) return false;
    return true;
  });

  const st = $("rank-status");
  if (!st.dataset.base) st.dataset.base = st.textContent;
  st.textContent =`${st.dataset.base} · mostrando ${filtered.length} de ${ranking.length}`;

  $("rank-tbody").innerHTML = filtered.map(r => {
    const i = ranking.indexOf(r);
    return`
    <tr class="row-click" onclick="goAnalyze('${r.ticker}')" title="Ver análisis de ${r.ticker}">
      <td>${i + 1}</td>
      <td>${r.domain ?`<img class="td-logo" src="https://www.google.com/s2/favicons?domain=${r.domain}&sz=32" onerror="if(!this.dataset.f){this.dataset.f=1;this.src='https://icons.duckduckgo.com/ip3/${r.domain}.ico'}else{this.style.display='none'}">` :""}<b>${r.ticker}</b> <span class="muted">${r.name}</span></td>
      <td><span class="muted">${r.sector ??"—"}</span></td>
      <td class="num" style="color:${r.beta == null ?"inherit" : r.beta > 1.15 ?"var(--red)" : r.beta < 0.85 ?"var(--green)" :"var(--yellow)"}" title="${r.profileLabel ||""}">${r.beta ??"—"}</td>
      <td class="num">$${fmtNum(r.price)}</td>
      <td>
        <div style="display:flex;gap:8px;align-items:center">
          <b>${r.score.toFixed(1)}</b>
          <div class="score-bar"><div style="width:${r.score}%;background:${scoreColor(r.score)}"></div></div>
        </div>
      </td>
      <td>${badge(r.advice)}</td>
      <td class="num">${r.rsi ??"—"}</td>
      <td class="num ${cls(r.ret3m)}">${fmtPct(r.ret3m)}</td>
      <td class="num ${cls(r.ret12m)}">${fmtPct(r.ret12m)}</td>
      <td class="num">${r.vol ??"—"}%</td>
      <td><button class="btn row-go" title="Analizar ${r.ticker}" aria-label="Analizar ${r.ticker}" onclick="event.stopPropagation();goAnalyze('${r.ticker}')">&#8594;</button></td>
    </tr>`;
  }).join("") ||`<tr><td colspan="12" class="muted" style="text-align:center;padding:20px">Sin resultados con estos filtros</td></tr>`;
}

["rk-sector","rk-profile"].forEach(idc => $(idc).addEventListener("change", renderRankingRows));
$("rk-search").addEventListener("input", renderRankingRows);

$("btn-rank-refresh").addEventListener("click", () => loadRanking(true));

function goAnalyze(ticker) {
  $("ticker-select").value = ticker;
  document.querySelector('.tab[data-tab="analisis"]').click();
  analyze(ticker);
}

// ============ CORTO PLAZO (SWING) ============
async function loadSwing() {
  const st = $("swing-status");
  st.innerHTML =`<span class="loading"><span class="spin">⏳</span> Escaneando 497 acciones buscando setups… (~1 min la primera vez)</span>`;
  try {
    const res = await fetch(`/api/swing?_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    st.textContent =`${d.count} evaluadas · ${d.buys} con setup de compra · ${new Date(d.generated).toLocaleTimeString("es-ES")}`;
    const strong = d.top.filter(r => r.setup ==="COMPRA CORTO PLAZO").length;
    const watch = d.top.filter(r => r.setup ==="COMPRA VIGILAR").length;
    const avgRR = d.top.slice(0, 10).reduce((s, r) => s + r.rr, 0) / Math.min(10, d.top.length);
    $("swing-summary").innerHTML =`
      <div class="card"><div class="kpi-label">Acciones evaluadas</div><div class="kpi-value">${d.count}</div></div>
      <div class="card"><div class="kpi-label">Setups de compra</div><div class="kpi-value pos">${d.buys}</div></div>
      <div class="card"><div class="kpi-label">Compra fuerte / vigilar</div><div class="kpi-value">${strong} / ${watch}</div></div>
      <div class="card"><div class="kpi-label">R/B medio del top-10</div><div class="kpi-value">${avgRR.toFixed(2)}</div></div>`;

    $("swing-tbody").innerHTML = d.top.map((r, i) =>`
      <tr>
        <td>${i + 1}</td>
        <td>${r.domain ?`<img class="td-logo" src="https://www.google.com/s2/favicons?domain=${r.domain}&sz=32" onerror="if(!this.dataset.f){this.dataset.f=1;this.src='https://icons.duckduckgo.com/ip3/${r.domain}.ico'}else{this.style.display='none'}">` :""}<b>${r.ticker}</b> <span class="muted">${r.name}</span></td>
        <td>${swingBadge(r.setup)}</td>
        <td class="num">$${fmtNum(r.entry)}</td>
        <td class="num neg">$${fmtNum(r.stop)}</td>
        <td class="num pos">$${fmtNum(r.target)}</td>
        <td class="num">${r.rr.toFixed(2)}</td>
        <td><span class="muted">${r.tags.join(" ·")}</span></td>
        <td><button class="btn" onclick="showSwingDetail('${r.ticker}')"></button></td>
      </tr>`).join("");
    window._swingData = d.top;
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

function swingBadge(setup) {
  const map = {
"COMPRA CORTO PLAZO":"b-buy2","COMPRA VIGILAR":"b-buy",
"NEUTRO":"b-hold","EVITAR":"b-sell","FUERA":"b-sell2"
  };
  return`<span class="badge ${map[setup] ||"b-hold"}">${setup}</span>`;
}

function showSwingDetail(ticker) {
  const r = (window._swingData || []).find(x => x.ticker === ticker);
  if (!r) return;
  $("swing-detail-panel").style.display ="";
  $("swing-detail-title").textContent =` ${r.ticker} — ${r.name} · ${r.setup} · ${r.horizon}`;
  $("swing-detail").innerHTML = r.checklist.map(c =>`<div class="method-note">${c}</div>`).join("") +
`<p class="muted" style="margin-top:8px">Plan tipo: entrar cerca de $${fmtNum(r.entry)}, stop en $${fmtNum(r.stop)} (${((1 - r.stop / r.entry) * 100).toFixed(1)}%), tomar beneficios en $${fmtNum(r.target)} (+${((r.target / r.entry - 1) * 100).toFixed(1)}%). Si el stop salta, la pérdida esperada es la mitad de la ganancia objetivo (R/B ${r.rr.toFixed(2)}).</p>`;
  $("swing-detail-panel").scrollIntoView({ behavior:"smooth" });
}

$("btn-swing").addEventListener("click", loadSwing);

// ---- Backtest de swing ----
async function runSwingBacktest() {
  $("sbt-content").style.display ="none";
  const st = $("sbt-status");
  st.innerHTML =`<span class="loading"><span class="spin">⏳</span> Simulando miles de operaciones históricas… (~2 min la primera vez)</span>`;
  try {
    const res = await fetch(`/api/swing-backtest?threshold=${$("sbt-threshold").value}&years=${$("sbt-years").value}&regime=${$("sbt-regime").checked ? 1 : 0}&cost=${($("sbt-cost").value || 0) / 100}&_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    if (!d.stats) { st.innerHTML =`<span style="color:var(--red)">No hubo señales con ese umbral.</span>`; return; }
    st.textContent =`${d.stats.totalTrades} operaciones simuladas · ${d.universeUsed} acciones · ${d.stats.years} años`;
    const s = d.stats;
    $("sbt-cards").innerHTML =`
      <div class="card"><div class="kpi-label">Operaciones</div><div class="kpi-value">${s.totalTrades}</div><div class="kpi-sub">duración media ${s.avgDays.toFixed(1)} días (mediana ${s.medDays})</div></div>
      <div class="card"><div class="kpi-label">% de acierto</div><div class="kpi-value">${(s.winRate * 100).toFixed(1)}%</div><div class="kpi-sub">objetivo alcanzado vs stop</div></div>
      <div class="card"><div class="kpi-label">Ganancia media / pérdida media</div><div class="kpi-value" style="font-size:20px"><span class="pos">+${(s.avgWin * 100).toFixed(2)}%</span> / <span class="neg">${(s.avgLoss * 100).toFixed(2)}%</span></div></div>
      <div class="card"><div class="kpi-label">Esperanza por operación</div><div class="kpi-value ${s.expectancy > 0 ?"pos" :"neg"}">${(s.expectancy * 100).toFixed(2)}%</div><div class="kpi-sub">${s.expectancy > 0 ?"positiva: el setup tiene ventaja estadística" :"negativa: el setup NO tiene ventaja"}</div></div>`;

    if (window.chart_swing_eq_obj) window.chart_swing_eq_obj.destroy();
    window.chart_swing_eq_obj = new Chart($("chart-swing-equity"), {
      type:"line",
      data: {
        labels: d.equity.map(p => p.date),
        datasets: [{ label:"Capital compuesto", data: d.equity.map(p => p.value), borderColor:"#7c5cff", borderWidth: 2, pointRadius: 0, tension: .1 }]
      },
      options: {
        elements: { point: { radius: 0 } },
        scales: { x: timeScale("quarter"), y: { ticks: { callback: v => (v * 100).toFixed(0) +"%" } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: items => esDateFull(items[0].label), label: c =>`${(c.parsed.y * 100 - 100).toFixed(0)}%` } } },
        maintainAspectRatio: false
      }
    });

    const reasons = Object.entries(s.reasons).sort((a, b) => b[1] - a[1]);
    const labels = {"objetivo":" Objetivo alcanzado","stop":" Stop ejecutado","tiempo":"⏱ Cierre por tiempo","stop (ambos el mismo dia)":" Stop y objetivo el mismo día (se asume stop)" };
    $("sbt-reasons").innerHTML = reasons.map(([k, v]) =>
`<div class="statline"><span>${labels[k] || k}</span><b>${v} (${(v / s.totalTrades * 100).toFixed(0)}%)</b></div>`).join("");

    $("sbt-years-tbody").innerHTML = Object.entries(s.byYear).map(([y, v]) =>`
      <tr><td>${y}</td><td class="num">${v.n}</td><td class="num">${(v.wins / v.n * 100).toFixed(0)}%</td><td class="num ${cls(v.ret)}">${fmtPct(v.ret * 100)}</td></tr>`).join("");

    $("sbt-buckets-tbody").innerHTML = s.buckets.map(b =>`
      <tr>
        <td>${b.lo}–${b.hi}</td>
        <td class="num">${b.n}</td>
        <td class="num">${(b.winRate * 100).toFixed(0)}%</td>
        <td class="num ${cls(b.expectancy)}">${fmtPct(b.expectancy * 100, 2)}</td>
      </tr>`).join("");

    $("sbt-verdict").innerHTML = s.expectancy > 0.002
      ?` <b>El setup tuvo ventaja estadística histórica:</b> ${(s.expectancy * 100).toFixed(2)}% de esperanza media por operación en ${s.totalTrades} señales${s.costPct ?` (ya descontando ${(s.costPct * 200).toFixed(2)}% de costes por entrada+salida)` :""}. Con una cartera de ${s.eqStats.slots} posiciones se ejecutaron ${s.eqStats.taken} (${s.eqStats.skipped} descartadas por falta de ranura), compuesto final ${(s.equityFinal * 100).toFixed(0)}% y máximo drawdown ${(s.maxDD * 100).toFixed(1)}%.`
      :` <b>Sin ventaja estadística clara:</b> la esperanza media por operación fue de ${(s.expectancy * 100).toFixed(2)}% tras costes. Con este umbral y periodo, el setup por sí solo no habría sido rentable.`;

    // comparativa del filtro de régimen
    if (s.noRegimeStats && s.regimeStats && !s.regimeFilter) {
      const nr = s.noRegimeStats, rg = s.regimeStats;
      $("sbt-verdict").innerHTML +=`<br> <b>Efecto del filtro de régimen</b> (SPY sobre SMA200): esperanza ${(nr.expectancy * 100).toFixed(2)}% sin filtro vs <b>${(rg.expectancy * 100).toFixed(2)}%</b> con filtro (${rg.n} operaciones, acierto ${(rg.winRate * 100).toFixed(1)}% vs ${(nr.winRate * 100).toFixed(1)}%).`;
    }
    $("sbt-content").style.display ="";
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}
$("btn-swing-bt").addEventListener("click", runSwingBacktest);

// ============ ANALISIS ============
let priceChart, rsiChart, macdChart, volChart, methodsChart;

async function initTickerSelect() {
  const res = await fetch("/api/universe");
  const data = await res.json();
  $("ticker-select").innerHTML = data.universe
    .map(([t, n]) =>`<option value="${t}">${t} — ${n}</option>`).join("");
  $("ticker-select").value ="AAPL";
}

async function analyze(ticker) {
  $("analysis-content").style.display ="none";
  const st = $("analysis-status");
  st.innerHTML =`<span class="loading"><span class="spin">⏳</span> Descargando 10 años de historial y calculando todas las metodologías…</span>`;
  try {
    const res = await fetch(`/api/analysis/${ticker}?_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    st.textContent =`Datos hasta ${d.date}`;
    renderAnalysis(d);
    $("analysis-content").style.display ="";
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

// Repinta TODAS las graficas del analisis con la ventana de tiempo seleccionada
const currentRange = () => parseInt($("chart-range").value) || 126;

function renderCharts(a, n) {
  const nSafe = Math.min(n, a.chart.dates.length);
  const dates = a.chart.dates.slice(-nSafe);
  const S = arr => arr.slice(-nSafe).map(p => p.value);
  const unit = nSafe <= 70 ?"week" : nSafe <= 252 ?"month" : undefined;
  const mk = (id, datasets, opts = {}) => {
    if (window[`${id}_obj`]) window[`${id}_obj`].destroy();
    window[`${id}_obj`] = new Chart($(id), {
      type:"line",
      data: { labels: dates, datasets },
      options: {
        interaction: { mode:"index", intersect: false },
        elements: { point: { radius: 0 } },
        scales: { x: timeScale(opts.unit ?? unit), y: { ...opts.y, ticks: { ...opts.yTicks, callback: opts.yCompact ? compact : opts.yTicks?.callback } } },
        plugins: { legend: { display: datasets.length > 1 && !opts.noLegend, labels: { boxWidth: 12 } }, tooltip: { callbacks: { title: items => esDateFull(items[0].label), label: c => opts.labelFmt ? opts.labelFmt(c) : c.dataset.label } } },
        maintainAspectRatio: false
      }
    });
  };

  mk("chart-price", [
    { label:"Precio", data: S(a.chart.price), borderColor:"#4aa3ff", borderWidth: 1.8, pointRadius: 0, tension: .1, fill: false },
    { label:"SMA50", data: S(a.chart.sma50), borderColor:"#f1c40f", pointRadius: 0, borderWidth: 1.2 },
    { label:"SMA200", data: S(a.chart.sma200), borderColor:"#e67e22", pointRadius: 0, borderWidth: 1.2 },
    { label:"Boll +", data: S(a.chart.bollUpper), borderColor:"rgba(124,92,255,.5)", pointRadius: 0, borderDash: [4, 4], borderWidth: 1 },
    { label:"Boll -", data: S(a.chart.bollLower), borderColor:"rgba(124,92,255,.5)", pointRadius: 0, borderDash: [4, 4], borderWidth: 1 }
  ]);

  // Niveles operativos: solo precio, soporte, resistencia y objetivo
  mk("chart-levels", [
    { label:"Precio", data: S(a.chart.price), borderColor:"#4aa3ff", borderWidth: 2, pointRadius: 0, tension: .1, fill: false },
    { label:`Resistencia ($${fmtNum(a.indicators.resistance)})`, data: dates.map(() => a.indicators.resistance), borderColor:"rgba(231,76,60,.95)", borderDash: [8, 5], borderWidth: 1.8, pointRadius: 0 },
    { label:`Soporte ($${fmtNum(a.indicators.support)})`, data: dates.map(() => a.indicators.support), borderColor:"rgba(46,204,113,.95)", borderDash: [8, 5], borderWidth: 1.8, pointRadius: 0 },
    { label:`Objetivo ($${fmtNum(a.indicators.target)})`, data: dates.map(() => a.indicators.target), borderColor:"rgba(241,196,15,.95)", borderDash: [3, 4], borderWidth: 1.6, pointRadius: 0 }
  ]);

  mk("chart-rsi", [
    { label:"RSI", data: S(a.chart.rsi), borderColor:"#7c5cff", pointRadius: 0, borderWidth: 1.6 }
  ], { y: { min: 0, max: 100, grid: { color: c => c.tick.value === 70 || c.tick.value === 30 ?"rgba(231,76,60,.35)" :"rgba(36,44,68,.8)" } } });

  mk("chart-macd", [
    { label:"MACD", data: S(a.chart.macdLine), borderColor:"#4aa3ff", pointRadius: 0, borderWidth: 1.4 },
    { label:"Señal", data: S(a.chart.macdSignal), borderColor:"#f1c40f", pointRadius: 0, borderWidth: 1.4 },
    { label:"Histograma", data: S(a.chart.macdHist), borderColor:"rgba(124,92,255,.6)", backgroundColor:"rgba(124,92,255,.15)", pointRadius: 0, borderWidth: 0 }
  ]);

  mk("chart-volume", [
    { label:"Volumen", data: S(a.chart.volumes), backgroundColor:"rgba(74,163,255,.35)", borderColor:"rgba(74,163,255,.6)", pointRadius: 0, borderWidth: 1 }
  ], { yCompact: true, labelFmt: c =>`Volumen: ${compact(c.parsed.y)}` });
}

$("chart-range").addEventListener("change", () => {
  if (window._lastAnalysis) renderCharts(window._lastAnalysis, currentRange());
});

function renderAnalysis(d) {
  const a = d;
  // logo de la empresa
  const lg = $("a-logo");
  if (a.logo) {
    lg.dataset.f ="";
    lg.onerror = () => { if (!lg.dataset.f) { lg.dataset.f = 1; lg.src =`https://icons.duckduckgo.com/ip3/${a.fundamentals?.domain ||"unknown.com"}.ico`; } else lg.style.display ="none"; };
    lg.src = a.logo;
    lg.style.display ="";
  } else lg.style.display ="none";
  $("a-name-label").textContent =`${d.ticker} — ${d.name}`;

  $("a-advice").textContent = a.advice;
  $("a-advice").style.background = a.score >= 58 ?"rgba(46,204,113,.12)" : a.score >= 42 ?"rgba(241,196,15,.1)" :"rgba(231,76,60,.12)";
  $("a-advice").style.color = scoreColor(a.score);
  $("a-confidence").textContent =`${a.confidence}%`;
  $("a-score").textContent = a.score.toFixed(1);
  const c = $("ring-fg");
  c.style.strokeDashoffset = 327 * (1 - a.score / 100);
  c.style.stroke = scoreColor(a.score);
  $("a-price").textContent =`$${fmtNum(a.price)}`;
  $("a-returns").innerHTML =`3m: <span class="${cls(a.indicators.ret3m)}">${fmtPct(a.indicators.ret3m * 100)}</span> · 12m: <span class="${cls(a.indicators.ret12m)}">${fmtPct(a.indicators.ret12m * 100)}</span>`;
  $("a-stop").textContent =`$${fmtNum(a.indicators.stop)}`;
  $("a-target").textContent =`$${fmtNum(a.indicators.target)}`;
  $("a-support").textContent =`$${fmtNum(a.indicators.support)}`;
  $("a-resistance").textContent =`$${fmtNum(a.indicators.resistance)}`;

  // precio objetivo de los analistas
  if (a.targets?.mean) {
    $("a-target-mean").textContent =`$${fmtNum(a.targets.mean)}`;
    const up = a.targets.upside * 100;
    $("a-target-upside").innerHTML =
`<span class="${cls(up)}">${fmtPct(up)}</span> desde aquí` +
`${a.targets.consensus ?` · Consenso: <b>${a.targets.consensus}</b> (${a.targets.analysts} analistas)` :""}` +
`<br>rango: $${fmtNum(a.targets.low)} – $${fmtNum(a.targets.high)}`;
  } else {
    $("a-target-mean").textContent ="—";
    $("a-target-upside").textContent ="Objetivo de analistas no disponible";
  }

  // gráficas (todas comparten el rango seleccionado arriba)
  window._lastAnalysis = a;
  renderCharts(a, currentRange());

  // desglose por metodología
  const names = { tendencia: "Tendencia", momentum: "Momentum", reversion: "Reversión a la media", riesgo: "Riesgo/Calidad", volumen: "Flujo de volumen" };
  const entries = Object.entries(a.methods);
  if (methodsChart) methodsChart.destroy();
  methodsChart = new Chart($("chart-methods"), {
    type:"bar",
    data: {
      labels: entries.map(([k]) => names[k]),
      datasets: [{
        data: entries.map(([, m]) => m.score),
        backgroundColor: entries.map(([, m]) => m.score > 0 ?"rgba(46,204,113,.6)" :"rgba(231,76,60,.6)"),
        borderRadius: 6
      }]
    },
    options: {
      indexAxis:"y",
      plugins: { legend: { display: false } },
      scales: { x: { min: -100, max: 100 } },
      maintainAspectRatio: false
    }
  });

  $("method-notes").innerHTML = entries.map(([k, m]) =>
    m.notes.map(n =>`<div class="method-note"><b>${names[k]}:</b> ${n}</div>`).join("")
  ).join("");

  // Perfil defensivo y escenarios
  if (a.profile?.scenarios) {
    $("profile-section").style.display ="";
    const p = a.profile;
    $("profile-cards").innerHTML =`
      <div class="card"><div class="kpi-label">Perfil</div><div class="kpi-value" style="font-size:20px">${p.label}</div></div>
      <div class="card"><div class="kpi-label">Beta vs SPY (1 año)</div><div class="kpi-value" style="color:${p.beta > 1.15 ?"var(--red)" : p.beta < 0.85 ?"var(--green)" :"var(--yellow)"}">${p.beta.toFixed(2)}</div><div class="kpi-sub">${p.beta < 0.85 ?"menos volátil que el mercado" : p.beta > 1.15 ?"más volátil que el mercado" :"volatilidad similar al mercado"}</div></div>
      <div class="card"><div class="kpi-label">Beta a la baja</div><div class="kpi-value">${p.downsideBeta != null ? p.downsideBeta.toFixed(2) :"—"}</div><div class="kpi-sub">sensibilidad solo en caídas del SPY</div></div>
      <div class="card"><div class="kpi-label">Correlación con SPY</div><div class="kpi-value">${p.corr.toFixed(2)}</div><div class="kpi-sub">1 = se mueve en paralelo al índice</div></div>`;
    $("profile-desc").innerHTML = `<b>${p.label}:</b> ${p.desc}`;
    $("scenarios").innerHTML = a.profile.scenarios.notes.map(n =>
`<div class="scenario"><div class="scenario-title">${n.title}</div><p>${n.text}</p></div>`
    ).join("");
  } else {
    $("profile-section").style.display ="none";
  }

  // fundamentales
  $("fundamentals").innerHTML = a.fundamentals ?`
    <div class="statline"><span class="muted">P/E (trailing)</span><b>${fmtNum(a.fundamentals.trailingPE)}</b></div>
    <div class="statline"><span class="muted">P/E (forward)</span><b>${fmtNum(a.fundamentals.forwardPE)}</b></div>
    <div class="statline"><span class="muted">Capitalización</span><b>$${(a.fundamentals.marketCap / 1e9).toFixed(0)}B</b></div>
    <div class="statline"><span class="muted">Rendimiento dividendo</span><b>${a.fundamentals.dividendYield != null ? fmtPct(a.fundamentals.dividendYield * 100) :"—"}</b></div>
    <div class="statline"><span class="muted">Sector</span><b>${a.fundamentals.sector ??"—"}</b></div>
    ${a.fundamentals.ebitda ?`
    <div class="statline"><span class="muted">EBITDA (TTM)</span><b>$${(a.fundamentals.ebitda / 1e9).toFixed(2)}B</b></div>
    <div class="statline"><span class="muted">Deuda total</span><b>$${(a.fundamentals.totalDebt / 1e9).toFixed(2)}B</b></div>
    <div class="statline"><span class="muted">EBITDA / Deuda</span><b style="color:${a.fundamentals.ebitdaDebt >= 1 ?"var(--green)" : a.fundamentals.ebitdaDebt >= 0.4 ?"var(--yellow)" :"var(--red)"}">${a.fundamentals.ebitdaDebt.toFixed(2)}x ${a.fundamentals.ebitdaDebt >= 1 ?" paga su deuda con <1 año de EBITDA" : a.fundamentals.ebitdaDebt >= 0.4 ?" apalancamiento moderado" :" deuda muy alta vs EBITDA"}</b></div>` :""}
    <div class="method-note" style="margin-top:10px"> Valoración: <b>${a.fundamentals.note}</b> (P/E ${fmtNum(a.fundamentals.trailingPE)} vs S&P500 ≈ 22)</div>`
    :`<p class="muted">Datos fundamentales no disponibles para este valor en este momento.</p>`;

  const ind = a.indicators;
  const rows = [
    ["SMA50",`$${fmtNum(ind.sma50)}`], ["SMA200",`$${fmtNum(ind.sma200)}`],
    ["RSI(14)", fmtNum(ind.rsi, 1)], ["ATR % del precio", ind.atrPct != null ?`${(ind.atrPct * 100).toFixed(2)}%` :"—"],
    ["Volatilidad anualizada", ind.annVol != null ?`${(ind.annVol * 100).toFixed(1)}%` :"—"],
    ["Drawdown actual", fmtPct(ind.currentDD * 100)], ["Máx. drawdown histórico", fmtPct(ind.maxDD * 100)],
    ["Golden cross", ind.sma50 > ind.sma200 ?" Sí" :" No"]
  ];
  $("key-indicators").innerHTML = rows.map(([k, v]) =>`<div class="statline"><span class="muted">${k}</span><b>${v}</b></div>`).join("");
}

$("btn-analyze").addEventListener("click", () => analyze($("ticker-select").value));
$("ticker-select").addEventListener("change", () => analyze($("ticker-select").value));

// ============ BACKTEST ============
const btParams = () =>`years=${$("bt-years").value}&topn=${$("bt-topn").value}&universe=${$("bt-universe").value}&cost=${($("bt-cost").value || 0) / 100}&buffer=${$("bt-buffer").value}&mom121=${$("bt-mom121").checked ? 1 : 0}&portvolt=${$("bt-portvolt") ? ($("bt-portvolt").value !== "" ? $("bt-portvolt").value / 100 : "") : ""}&regime=${$("bt-regime") && $("bt-regime").checked ? 1 : 0}`;

async function runBacktest() {
  $("backtest-content").style.display ="none";
  const st = $("bt-status");
  st.innerHTML =`<span class="loading"><span class="spin">⏳</span> Ejecutando backtesting walk-forward… esto puede tardar varios minutos la primera vez.</span>`;
  try {
    const res = await fetch(`/api/backtest?${btParams()}&_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    const lag = d.stats.executionLagDays === 1 ?" · T+1" :"";
    const warns = (d.warnings || []).length ?` · ⚠ ${d.warnings.length} aviso(s)` :"";
    const rank = d.stats.rankingMode ?` · ${d.stats.rankingMode}` : (d.stats.useMom121 ?" · mom121" :"");
    const ov = d.stats.activeOverlay && d.stats.activeOverlay !== "none" ?` · overlay ${d.stats.activeOverlay}` :"";
    const reg = d.stats.regimeFilter ?` · régimen±${((d.stats.regimeHysteresis || 0) * 100).toFixed(0)}%` :"";
    st.textContent =`${d.universeUsed} acciones (universo fijo) · ${d.stats.rebalances} reequilibrios · comisión ${(d.stats.costPct * 100).toFixed(2)}% · buffer ${d.stats.buffer}${rank}${d.stats.portVolTarget ?` · vol. cartera ${(d.stats.portVolTarget * 100).toFixed(0)}%` :""}${ov}${reg}${lag}${warns}`;
    renderBacktest(d);
    $("backtest-content").style.display ="";
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

async function runOptimize() {
  $("optimize-panel").style.display ="";
  const st = $("bt-status");
  st.innerHTML =`<span class="loading"><span class="spin">⏳</span> Probando N = 2…10 con comisiones del 0,1%…</span>`;
  try {
    const res = await fetch(`/api/backtest-optimize?${btParams()}&_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    st.textContent =`Exploración in-sample lista (${d.universeSize} acciones, ${d.years} años${d.useMom121 ?", momentum 12-1" :""}${d.note ?` · ${d.note}` :""})`;
    const best = [...d.sweep].sort((a, b) => b.sharpe - a.sharpe)[0];
    $("opt-tbody").innerHTML = d.sweep.map(r =>`
      <tr class="${r.topN === best.topN ?"opt-best" :""}">
        <td><b>${r.topN}</b>${r.topN === best.topN ?"" :""}</td>
        <td class="num ${cls(r.ret)}">${fmtPct(r.ret * 100, 0)}</td>
        <td class="num ${cls(r.cagr)}">${fmtPct(r.cagr * 100, 2)}</td>
        <td class="num">${r.sharpe.toFixed(2)}</td>
        <td class="num">${(r.vol * 100).toFixed(1)}%</td>
        <td class="num neg">${fmtPct(r.maxDD * 100)}</td>
        <td class="num">${fmtPct(r.benchCagr * 100, 2)}</td>
        <td class="num ${cls(r.cagr - r.benchCagr)}">${fmtPct((r.cagr - r.benchCagr) * 100, 2)}</td>
      </tr>`).join("");
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

function renderBacktest(d) {
  const s = d.stats.strategy, b = d.stats.benchmark;
  $("bt-ret").innerHTML =`<span class="${cls(s.totalReturn)}">${fmtPct(s.totalReturn * 100, 0)}</span>`;
  $("bt-cagr").textContent =`CAGR: ${fmtPct(s.cagr * 100)}`;
  $("bt-ret-bench").innerHTML =`<span class="${cls(b.totalReturn)}">${fmtPct(b.totalReturn * 100, 0)}</span>`;
  $("bt-cagr-bench").textContent =`CAGR: ${fmtPct(b.cagr * 100)}`;
  $("bt-sharpe").textContent = s.sharpe.toFixed(2);
  $("bt-vol").textContent =`Vol anual: ${(s.vol * 100).toFixed(1)}% (SPY ${(b.vol * 100).toFixed(1)}%)`;
  $("bt-dd").innerHTML =`<span class="neg">${fmtPct(s.maxDD * 100)}</span>`;
  $("bt-win").textContent =`Años positivos: ${s.winRateYears != null ? Math.round(s.winRateYears * 100) :"—"}%`;

  if (window.chart_equity_obj) window.chart_equity_obj.destroy();
  window.chart_equity_obj = new Chart($("chart-equity"), {
    type:"line",
    data: {
      labels: d.equityCurve.map(p => p.date),
      datasets: [
        { label:"Estrategia multi-metodología", data: d.equityCurve.map(p => p.strategy), borderColor:"#7c5cff", borderWidth: 2, pointRadius: 0, tension: .1 },
        { label:"SPY (compra y mantiene)", data: d.equityCurve.map(p => p.benchmark), borderColor:"#4aa3ff", borderWidth: 1.8, pointRadius: 0, borderDash: [6, 4], tension: .1 }
      ]
    },
    options: {
      interaction: { mode:"index", intersect: false },
      elements: { point: { radius: 0 } },
      scales: { x: timeScale(), y: { grid: { color:"rgba(36,44,68,.8)" } } },
      plugins: { legend: { display: true }, tooltip: { callbacks: { title: items => esDateFull(items[0].label), label: c =>`${c.dataset.label}: ${(c.parsed.y * 100).toFixed(0)}%` } } },
      maintainAspectRatio: false
    }
  });

  const alpha = s.cagr - b.cagr;
  const ddBetter = s.maxDD > b.maxDD;
  $("bt-verdict").innerHTML =`
    <div class="statline"><span>Alpha anual (CAGR vs SPY)</span><b class="${cls(alpha)}">${fmtPct(alpha * 100, 2)}</b></div>
    <div class="statline"><span>Sharpe estrategia vs SPY</span><b>${s.sharpe.toFixed(2)} vs ${b.sharpe.toFixed(2)}</b></div>
    <div class="statline"><span>Max. drawdown vs SPY</span><b class="${cls(s.maxDD - b.maxDD)}">${fmtPct(s.maxDD * 100)} vs ${fmtPct(b.maxDD * 100)}</b></div>
    <div class="statline"><span>Años positivos</span><b>${s.winRateYears != null ? Math.round(s.winRateYears * 100) +"% de" + s.yearsCount +" años" :"—"}</b></div>
    <div class="statline"><span>Reequilibrios ejecutados</span><b>${d.stats.rebalances}</b></div>
    ${d.significance ?`<div class="statline"><span class="muted"> Significancia del alpha (bootstrap 2000 muestras, ${d.significance.months} meses)</span><b></b></div>
    <div class="statline"><span>Exceso medio mensual</span><b class="${cls(d.significance.alphaMonthly)}">${fmtPct(d.significance.alphaMonthly * 100, 2)}</b></div>
    <div class="statline"><span>IC 95% del exceso mensual</span><b>[${(d.significance.ci95[0] * 100).toFixed(2)}%, ${(d.significance.ci95[1] * 100).toFixed(2)}%]</b></div>
    <div class="statline"><span>Probabilidad de que el alpha sea real (> 0)</span><b>${(d.significance.probAlphaPositive * 100).toFixed(0)}% ${d.significance.probAlphaPositive > 0.9 ?" robusto" : d.significance.probAlphaPositive > 0.7 ?" indicativo" :" no significativo"}</b></div>` :""}
    <p style="margin-top:14px">
      ${alpha > 0.02 ?`<b class="green"> La metodología superó al SPY</b> con un exceso de rentabilidad de ${fmtPct(alpha * 100, 2)} anual.${ddBetter ?" Además, su caída máxima fue menor que la del índice." :""}`
      : alpha < -0.02 ?`<b class="red"> La metodología no superó al SPY</b> (${fmtPct(alpha * 100, 2)} anual de diferencia). El mercado es difícil de batir: en promedio, la mayoría de estrategias activas pierden contra el índice tras comisiones.`
      :`<b class="pos">≈ Resultado similar al SPY</b>; sin alpha significativo después de este periodo.`}
      <span class="muted">Recuerda: rentabilidad pasada no garantiza rentabilidad futura.</span>
    </p>`;

  $("bt-holdings-tbody").innerHTML = d.holdingsLog.slice(-8).reverse().map(h =>`
    <tr>
      <td>${h.date}</td>
      <td>${h.picks.map(p =>`<span class="badge b-buy" style="margin:2px">${p.ticker} (${p.score.toFixed(0)})</span>`).join("")}</td>
    </tr>`).join("");
}

$("btn-backtest").addEventListener("click", runBacktest);
$("btn-optimize").addEventListener("click", runOptimize);

// ============ INIT ============
(async () => {
  await initTickerSelect();
  loadRanking();
})();
