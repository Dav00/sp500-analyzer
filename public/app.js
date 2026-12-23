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
  if (btn.dataset.tab === "sectores") loadSectorWeights();
  if (btn.dataset.tab === "watchlist") renderWatchlist();
}));

// ============ WATCHLIST (localStorage) ============
const WL_KEY = "sp500-watchlist-v1";
const WL_OPTS_KEY = "sp500-watchlist-opts-v1";

function wlDefaultOpts() {
  return { signal: true, rsi: true, levels: true };
}
function wlLoadOpts() {
  try {
    return { ...wlDefaultOpts(), ...(JSON.parse(localStorage.getItem(WL_OPTS_KEY) || "{}")) };
  } catch { return wlDefaultOpts(); }
}
function wlSaveOpts(opts) {
  localStorage.setItem(WL_OPTS_KEY, JSON.stringify(opts));
}
function wlLoad() {
  try {
    const raw = JSON.parse(localStorage.getItem(WL_KEY) || "null");
    if (raw && Array.isArray(raw.items)) {
      if (!Array.isArray(raw.realized)) raw.realized = [];
      return raw;
    }
  } catch { /* ignore */ }
  return { version: 1, items: [], realized: [] };
}
function wlSave(data) {
  if (!Array.isArray(data.realized)) data.realized = [];
  localStorage.setItem(WL_KEY, JSON.stringify(data));
  wlUpdateBadge();
}
function wlFind(data, ticker) {
  return data.items.find(i => i.ticker === ticker);
}
function wlIsWatched(ticker) {
  return !!wlFind(wlLoad(), ticker);
}
function wlUnseenCount(data = wlLoad()) {
  return data.items.reduce((n, it) => n + (it.alerts || []).filter(a => !a.seen).length, 0);
}
function wlUpdateBadge() {
  const n = wlUnseenCount();
  const b = $("wl-badge");
  if (!b) return;
  if (n > 0) { b.hidden = false; b.textContent = String(n); }
  else b.hidden = true;
}
function wlSyncToggleBtn(ticker) {
  const btn = $("btn-wl-toggle");
  if (!btn) return;
  const on = wlIsWatched(ticker);
  btn.classList.toggle("on", on);
  btn.textContent = on ? "Quitar de mi lista" : "Añadir a mi lista";
}
function wlParsePos(shares, cost) {
  const s = parseFloat(shares);
  const c = parseFloat(cost);
  if (!Number.isFinite(s) || s <= 0 || !Number.isFinite(c) || c <= 0) return null;
  return { shares: s, avgCost: c };
}
function wlHasPos(it) {
  return it?.pos && it.pos.shares > 0 && it.pos.avgCost > 0;
}
function wlUnrealized(it) {
  if (!wlHasPos(it) || it.snap?.price == null) return null;
  const { shares, avgCost } = it.pos;
  const px = it.snap.price;
  const cost = shares * avgCost;
  const value = shares * px;
  const pnl = value - cost;
  const pnlPct = avgCost ? (px / avgCost - 1) * 100 : null;
  return { shares, avgCost, price: px, cost, value, pnl, pnlPct };
}
function fmtPnl(v, dec = 2) {
  if (v == null || !Number.isFinite(v)) return "—";
  const n = Math.abs(v).toLocaleString("es-ES", { minimumFractionDigits: dec, maximumFractionDigits: dec });
  if (v > 0) return `+$${n}`;
  if (v < 0) return `-$${n}`;
  return `$${n}`;
}
function wlAdd(ticker, name, pos = null) {
  const data = wlLoad();
  const t = String(ticker).toUpperCase();
  if (wlFind(data, t)) return false;
  const opts = wlLoadOpts();
  data.items.unshift({
    ticker: t,
    name: name || t,
    addedAt: new Date().toISOString(),
    alertOn: { ...opts },
    snap: null,
    alerts: [],
    pos: pos || null
  });
  wlSave(data);
  return true;
}
function wlRemove(ticker) {
  const data = wlLoad();
  const t = String(ticker).toUpperCase();
  data.items = data.items.filter(i => i.ticker !== t);
  wlSave(data);
}
function wlToggle(ticker, name) {
  if (wlIsWatched(ticker)) { wlRemove(ticker); return false; }
  wlAdd(ticker, name); return true;
}
function wlSetPosition(ticker, shares, cost) {
  const data = wlLoad();
  const item = wlFind(data, ticker);
  if (!item) return false;
  item.pos = wlParsePos(shares, cost);
  wlSave(data);
  return true;
}
function wlClearPosition(ticker) {
  const data = wlLoad();
  const item = wlFind(data, ticker);
  if (!item) return false;
  item.pos = null;
  wlSave(data);
  return true;
}
function wlRealize(ticker, exitPrice) {
  const data = wlLoad();
  const item = wlFind(data, ticker);
  if (!item || !wlHasPos(item)) return null;
  const exit = parseFloat(exitPrice);
  if (!Number.isFinite(exit) || exit <= 0) return null;
  const { shares, avgCost } = item.pos;
  const pnl = (exit - avgCost) * shares;
  data.realized.unshift({
    id: `r-${Date.now()}`,
    ticker: item.ticker,
    name: item.name,
    shares,
    avgCost,
    exitPrice: exit,
    pnl,
    closedAt: new Date().toISOString()
  });
  data.realized = data.realized.slice(0, 100);
  item.pos = null;
  wlSave(data);
  return pnl;
}
function wlDeleteRealized(id) {
  const data = wlLoad();
  const before = data.realized.length;
  data.realized = (data.realized || []).filter(r => r.id !== id);
  if (data.realized.length === before) return false;
  wlSave(data);
  return true;
}
function wlClearRealized() {
  const data = wlLoad();
  data.realized = [];
  wlSave(data);
}
function wlPushAlert(item, type, text) {
  const id = `${type}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  item.alerts = item.alerts || [];
  item.alerts.unshift({ id, type, text, at: new Date().toISOString(), seen: false });
  item.alerts = item.alerts.slice(0, 20);
}
function wlRsiZone(rsi) {
  if (rsi == null) return "mid";
  if (rsi >= 70) return "high";
  if (rsi <= 30) return "low";
  return "mid";
}
function wlEvalAlerts(item, next, opts) {
  const prev = item.snap;
  if (!prev) return;
  if (opts.signal && prev.advice && next.advice && prev.advice !== next.advice) {
    wlPushAlert(item, "signal", `${item.ticker}: señal ${prev.advice} → ${next.advice}`);
  }
  if (opts.rsi && next.rsi != null) {
    const z0 = wlRsiZone(prev.rsi), z1 = wlRsiZone(next.rsi);
    if (z0 !== z1) {
      if (z1 === "high") wlPushAlert(item, "rsi", `${item.ticker}: RSI entró en sobrecompra (${next.rsi.toFixed(1)})`);
      else if (z1 === "low") wlPushAlert(item, "rsi", `${item.ticker}: RSI entró en sobreventa (${next.rsi.toFixed(1)})`);
      else if (z0 === "high") wlPushAlert(item, "rsi", `${item.ticker}: RSI salió de sobrecompra (${next.rsi.toFixed(1)})`);
      else if (z0 === "low") wlPushAlert(item, "rsi", `${item.ticker}: RSI salió de sobreventa (${next.rsi.toFixed(1)})`);
    }
  }
  if (opts.levels && next.price != null) {
    if (next.stop != null && next.price < next.stop && !(prev.price < prev.stop)) {
      wlPushAlert(item, "stop", `${item.ticker}: precio $${fmtNum(next.price)} por debajo del stop $${fmtNum(next.stop)}`);
    }
    if (next.target != null && next.price > next.target && !(prev.price > prev.target)) {
      wlPushAlert(item, "target", `${item.ticker}: precio $${fmtNum(next.price)} alcanzó el objetivo $${fmtNum(next.target)}`);
    }
  }
}
function wlSnapFromAnalysis(a) {
  return {
    advice: a.advice,
    score: a.score,
    price: a.price,
    rsi: a.indicators?.rsi ?? null,
    stop: a.indicators?.stop ?? null,
    target: a.indicators?.target ?? null,
    checkedAt: new Date().toISOString()
  };
}
async function wlFetchAnalysis(ticker) {
  const res = await fetch(`/api/analysis/${encodeURIComponent(ticker)}`);
  const d = await res.json();
  if (d.error) throw new Error(d.error);
  return d;
}
async function wlRefreshAlerts() {
  const data = wlLoad();
  const opts = wlLoadOpts();
  const st = $("wl-status");
  if (!data.items.length) {
    st.textContent = "Lista vacía";
    return;
  }
  st.innerHTML = `<span class="loading"><span class="spin" aria-hidden="true"></span> Actualizando ${data.items.length} valores…</span>`;
  let done = 0, fail = 0;
  const CONC = 3;
  let idx = 0;
  async function worker() {
    while (idx < data.items.length) {
      const i = idx++;
      const item = data.items[i];
      try {
        const a = await wlFetchAnalysis(item.ticker);
        item.name = a.name || item.name;
        const next = wlSnapFromAnalysis(a);
        wlEvalAlerts(item, next, opts);
        item.snap = next;
        done++;
      } catch {
        fail++;
      }
      st.innerHTML = `<span class="loading"><span class="spin" aria-hidden="true"></span> ${done + fail}/${data.items.length}…</span>`;
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONC, data.items.length) }, worker));
  wlSave(data);
  st.textContent = `Actualizado · ${done} ok${fail ? ` · ${fail} errores` : ""} · ${new Date().toLocaleTimeString("es-ES")}`;
  renderWatchlist();
}
function wlMarkSeen() {
  const data = wlLoad();
  for (const it of data.items) for (const a of (it.alerts || [])) a.seen = true;
  wlSave(data);
  renderWatchlist();
}
function wlAllAlerts(data) {
  const list = [];
  for (const it of data.items) {
    for (const a of (it.alerts || [])) list.push({ ...a, ticker: it.ticker, name: it.name });
  }
  return list.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
}
function wlOpenPosPanel(ticker) {
  const data = wlLoad();
  const item = wlFind(data, ticker);
  if (!item) return;
  window._wlPosTicker = ticker;
  $("wl-pos-panel").style.display = "";
  $("wl-pos-title").textContent = `Posición · ${item.ticker}`;
  $("wl-pos-sub").textContent = item.name || "";
  $("wl-pos-shares").value = item.pos?.shares ?? "";
  $("wl-pos-cost").value = item.pos?.avgCost ?? "";
  $("wl-pos-exit").value = item.snap?.price != null ? Number(item.snap.price.toFixed(2)) : "";
  $("wl-pos-hint").textContent = wlHasPos(item) && item.snap?.price != null
    ? `P&L no realizado ahora: ${fmtPnl(wlUnrealized(item).pnl)} (${fmtPct(wlUnrealized(item).pnlPct)})`
    : "Sin posición abierta o sin precio actual";
  $("wl-pos-panel").scrollIntoView({ behavior: "smooth", block: "nearest" });
}

function renderWatchlist() {
  const data = wlLoad();
  const opts = wlLoadOpts();
  const signalEl = $("wl-opt-signal"), rsiEl = $("wl-opt-rsi"), levelsEl = $("wl-opt-levels");
  if (signalEl) signalEl.checked = !!opts.signal;
  if (rsiEl) rsiEl.checked = !!opts.rsi;
  if (levelsEl) levelsEl.checked = !!opts.levels;

  const unseen = wlUnseenCount(data);
  let mkt = 0, cost = 0, uPnl = 0, openN = 0;
  for (const it of data.items) {
    const u = wlUnrealized(it);
    if (!u) continue;
    openN++;
    mkt += u.value;
    cost += u.cost;
    uPnl += u.pnl;
  }
  const realizedSum = (data.realized || []).reduce((s, r) => s + (r.pnl || 0), 0);

  $("wl-summary").innerHTML = `
    <div class="card"><div class="kpi-label">En seguimiento</div><div class="kpi-value">${data.items.length}</div>
      <div class="kpi-sub">${openN} con posición</div></div>
    <div class="card"><div class="kpi-label">Valor de mercado</div><div class="kpi-value" style="font-size:22px">${openN ? `$${fmtNum(mkt, 0)}` : "—"}</div>
      <div class="kpi-sub">coste $${fmtNum(cost, 0)}</div></div>
    <div class="card"><div class="kpi-label">P&L no realizado</div><div class="kpi-value ${openN ? cls(uPnl) : ""}" style="font-size:22px">${openN ? fmtPnl(uPnl, 0) : "—"}</div>
      <div class="kpi-sub">${openN && cost ? fmtPct((uPnl / cost) * 100) : ""}</div></div>
    <div class="card"><div class="kpi-label">P&L realizado</div><div class="kpi-value ${cls(realizedSum)}" style="font-size:22px">${(data.realized || []).length ? fmtPnl(realizedSum, 0) : "—"}</div>
      <div class="kpi-sub">${unseen ? `${unseen} alertas sin ver` : "sin alertas pendientes"}</div></div>`;

  const alerts = wlAllAlerts(data).slice(0, 30);
  const panel = $("wl-alerts-panel");
  if (alerts.length) {
    panel.style.display = "";
    $("wl-alerts").innerHTML = alerts.map(a => `
      <div class="wl-alert ${a.type} ${a.seen ? "" : "unseen"}">
        <div class="wl-alert-text">
          <span class="wl-chip">${a.type}</span>${a.text}
          <div class="wl-alert-meta">${a.name || a.ticker} · ${a.at ? new Date(a.at).toLocaleString("es-ES") : ""}</div>
        </div>
        <button class="btn" type="button" data-wl-goto="${a.ticker}">Ver</button>
      </div>`).join("");
  } else {
    panel.style.display = "none";
    $("wl-alerts").innerHTML = "";
  }

  const empty = $("wl-empty");
  if (!data.items.length) {
    empty.style.display = "";
    $("wl-tbody").innerHTML = "";
  } else {
    empty.style.display = "none";
    $("wl-tbody").innerHTML = data.items.map(it => {
      const s = it.snap;
      const u = wlUnrealized(it);
      const nUnseen = (it.alerts || []).filter(a => !a.seen).length;
      const logo = it.ticker && window._rankData
        ? (() => {
            const r = window._rankData.find(x => x.ticker === it.ticker);
            return r?.domain
              ? `<img class="td-logo" src="https://www.google.com/s2/favicons?domain=${r.domain}&sz=32" alt="" onerror="this.style.display='none'">`
              : "";
          })()
        : "";
      return `<tr data-ticker="${it.ticker}">
        <td>${logo}<b>${it.ticker}</b> <span class="muted">${it.name || ""}</span></td>
        <td>${s ? badge(s.advice) : `<span class="muted">sin datos</span>`}</td>
        <td class="num">${s?.price != null ? `$${fmtNum(s.price)}` : "—"}</td>
        <td class="num">${wlHasPos(it) ? `$${fmtNum(it.pos.avgCost)}` : "—"}</td>
        <td class="num">${wlHasPos(it) ? fmtNum(it.pos.shares, it.pos.shares % 1 ? 2 : 0) : "—"}</td>
        <td class="num ${u ? cls(u.pnl) : ""}">${u ? fmtPnl(u.pnl) : "—"}</td>
        <td class="num ${u?.pnlPct != null ? cls(u.pnlPct) : ""}">${u?.pnlPct != null ? fmtPct(u.pnlPct) : "—"}</td>
        <td>${nUnseen ? `<span class="badge b-hold">${nUnseen} nueva${nUnseen > 1 ? "s" : ""}</span>` : `<span class="muted">—</span>`}</td>
        <td style="white-space:nowrap">
          <button class="btn" type="button" data-wl-pos="${it.ticker}" title="Editar posición">Pos.</button>
          <button class="btn row-go" type="button" data-wl-goto="${it.ticker}" title="Analizar">→</button>
          <button class="btn" type="button" data-wl-remove="${it.ticker}" title="Quitar de la lista">✕</button>
        </td>
      </tr>`;
    }).join("");
  }

  const rp = $("wl-realized-panel");
  if ((data.realized || []).length) {
    rp.style.display = "";
    $("wl-realized-tbody").innerHTML = data.realized.slice(0, 40).map(r => `
      <tr>
        <td>${r.closedAt ? new Date(r.closedAt).toLocaleString("es-ES") : "—"}</td>
        <td><b>${r.ticker}</b> <span class="muted">${r.name || ""}</span></td>
        <td class="num">${fmtNum(r.shares, r.shares % 1 ? 2 : 0)}</td>
        <td class="num">$${fmtNum(r.avgCost)}</td>
        <td class="num">$${fmtNum(r.exitPrice)}</td>
        <td class="num ${cls(r.pnl)}">${fmtPnl(r.pnl)}</td>
        <td><button class="btn" type="button" data-wl-del-realized="${r.id}" title="Borrar esta operación">✕</button></td>
      </tr>`).join("");
  } else {
    rp.style.display = "none";
    $("wl-realized-tbody").innerHTML = "";
  }
  wlUpdateBadge();
}

function wlWireUi() {
  $("btn-wl-add")?.addEventListener("click", () => {
    const sel = $("wl-add-select");
    const ticker = sel?.value;
    if (!ticker) return;
    const name = sel.options[sel.selectedIndex]?.textContent?.split("—")[1]?.trim() || ticker;
    const pos = wlParsePos($("wl-add-shares")?.value, $("wl-add-cost")?.value);
    if (($("wl-add-shares")?.value || $("wl-add-cost")?.value) && !pos) {
      $("wl-status").textContent = "Indica acciones y precio de compra válidos (o déjalos vacíos)";
      return;
    }
    if (wlAdd(ticker, name, pos)) {
      $("wl-status").textContent = pos
        ? `${ticker} añadido · ${fmtNum(pos.shares, pos.shares % 1 ? 2 : 0)} @ $${fmtNum(pos.avgCost)}`
        : `${ticker} añadido`;
      if ($("wl-add-shares")) $("wl-add-shares").value = "";
      if ($("wl-add-cost")) $("wl-add-cost").value = "";
      renderWatchlist();
      wlSyncToggleBtn($("ticker-select")?.value);
    } else {
      $("wl-status").textContent = `${ticker} ya está en la lista (usa Pos. para editar)`;
      wlOpenPosPanel(ticker);
    }
  });
  $("btn-wl-refresh")?.addEventListener("click", () => wlRefreshAlerts());
  $("btn-wl-clear-seen")?.addEventListener("click", () => wlMarkSeen());
  $("btn-wl-clear-realized")?.addEventListener("click", () => {
    const n = (wlLoad().realized || []).length;
    if (!n) return;
    if (!confirm(`¿Vaciar las ${n} operaciones del P&L realizado?`)) return;
    wlClearRealized();
    $("wl-status").textContent = "Historial de P&L realizado vaciado";
    renderWatchlist();
  });
  $("wl-realized-tbody")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-wl-del-realized]");
    if (!btn) return;
    e.stopPropagation();
    if (!confirm("¿Borrar esta operación del P&L realizado?")) return;
    wlDeleteRealized(btn.dataset.wlDelRealized);
    $("wl-status").textContent = "Operación realizada eliminada";
    renderWatchlist();
  });
  ["wl-opt-signal", "wl-opt-rsi", "wl-opt-levels"].forEach(id => {
    $(id)?.addEventListener("change", () => {
      wlSaveOpts({
        signal: !!$("wl-opt-signal")?.checked,
        rsi: !!$("wl-opt-rsi")?.checked,
        levels: !!$("wl-opt-levels")?.checked
      });
    });
  });
  $("wl-alerts")?.addEventListener("click", e => {
    const btn = e.target.closest("[data-wl-goto]");
    if (btn) goAnalyze(btn.dataset.wlGoto);
  });
  $("wl-tbody")?.addEventListener("click", e => {
    const pos = e.target.closest("[data-wl-pos]");
    if (pos) { e.stopPropagation(); wlOpenPosPanel(pos.dataset.wlPos); return; }
    const rm = e.target.closest("[data-wl-remove]");
    if (rm) {
      e.stopPropagation();
      const t = rm.dataset.wlRemove;
      const item = wlFind(wlLoad(), t);
      if (wlHasPos(item) && !confirm(`${t} tiene posición abierta. ¿Quitar de la lista sin realizar P&L?`)) return;
      wlRemove(t);
      if (window._wlPosTicker === t) {
        $("wl-pos-panel").style.display = "none";
        window._wlPosTicker = null;
      }
      renderWatchlist();
      wlSyncToggleBtn($("ticker-select")?.value);
      return;
    }
    const go = e.target.closest("[data-wl-goto]");
    if (go) { e.stopPropagation(); goAnalyze(go.dataset.wlGoto); }
  });
  $("wl-pos-close-panel")?.addEventListener("click", () => {
    $("wl-pos-panel").style.display = "none";
    window._wlPosTicker = null;
  });
  $("btn-wl-pos-save")?.addEventListener("click", () => {
    const t = window._wlPosTicker;
    if (!t) return;
    if (!wlSetPosition(t, $("wl-pos-shares").value, $("wl-pos-cost").value)) {
      $("wl-pos-hint").textContent = "Acciones y precio de compra deben ser > 0";
      return;
    }
    $("wl-status").textContent = `Posición de ${t} guardada`;
    renderWatchlist();
    wlOpenPosPanel(t);
  });
  $("btn-wl-pos-clear")?.addEventListener("click", () => {
    const t = window._wlPosTicker;
    if (!t) return;
    wlClearPosition(t);
    $("wl-status").textContent = `Posición de ${t} eliminada (sin realizar)`;
    renderWatchlist();
    wlOpenPosPanel(t);
  });
  $("btn-wl-pos-realize")?.addEventListener("click", () => {
    const t = window._wlPosTicker;
    if (!t) return;
    const item = wlFind(wlLoad(), t);
    if (!wlHasPos(item)) {
      $("wl-pos-hint").textContent = "No hay posición abierta";
      return;
    }
    let exit = $("wl-pos-exit").value;
    if (!exit && item.snap?.price != null) exit = String(item.snap.price);
    const pnl = wlRealize(t, exit);
    if (pnl == null) {
      $("wl-pos-hint").textContent = "Indica un precio de venta válido";
      return;
    }
    $("wl-status").textContent = `${t} cerrado · P&L realizado ${fmtPnl(pnl)}`;
    renderWatchlist();
    wlOpenPosPanel(t);
  });
  $("btn-wl-toggle")?.addEventListener("click", () => {
    const t = $("ticker-select")?.value;
    if (!t) return;
    const name = window._lastAnalysis?.ticker === t ? window._lastAnalysis.name : t;
    wlToggle(t, name);
    wlSyncToggleBtn(t);
    renderWatchlist();
  });
}

Chart.defaults.color ="#6b675f";
Chart.defaults.borderColor ="rgba(28,26,22,.12)";
Chart.defaults.font.family ="IBM Plex Sans, Segoe UI, sans-serif";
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
  return sc >= 58 ?"#1f7a45" : sc >= 42 ?"#9a6700" :"#b42318";
}

// ============ PESO POR SECTOR ============
const SECTOR_COLORS = [
  "#1c1a16", "#3f4a3a", "#1d4f8c", "#6b4c3a", "#4a5560",
  "#7a5c3a", "#2f5d50", "#5c5346", "#3d4f6f", "#6a5344",
  "#445044", "#4d463c", "#5a564e"
];
const fmtCap = v => {
  if (v == null) return "—";
  if (v >= 1e12) return `$${(v / 1e12).toFixed(2)}T`;
  if (v >= 1e9) return `$${(v / 1e9).toFixed(0)}B`;
  if (v >= 1e6) return `$${(v / 1e6).toFixed(0)}M`;
  return `$${fmtNum(v, 0)}`;
};

let sectorsLoad = null;

async function loadSectorWeights(force = false) {
  if (!force && window._sectorsData) {
    renderSectorWeights(window._sectorsData);
    return window._sectorsData;
  }
  if (!force && sectorsLoad) return sectorsLoad;

  const st = $("sectors-status");
  st.innerHTML = `<span class="loading"><span class="spin" aria-hidden="true"></span> Sumando capitalizaciones del universo…</span>`;
  sectorsLoad = (async () => {
    try {
      const res = await fetch(force ? `/api/sector-weights?_=${Date.now()}` : "/api/sector-weights");
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      window._sectorsData = data;
      const miss = data.missing ? ` · ${data.missing} sin dato` : "";
      st.textContent = `${data.covered}/${data.universe} con market cap · ${new Date(data.generated).toLocaleTimeString("es-ES")}${miss}`;
      renderSectorWeights(data);
      return data;
    } catch (e) {
      st.innerHTML = `<span style="color:var(--red)">Error: ${e.message}</span>`;
      throw e;
    } finally {
      sectorsLoad = null;
    }
  })();
  return sectorsLoad;
}

function renderSectorWeights(data) {
  const sectors = data.sectors || [];
  const top = sectors[0];
  $("sectors-summary").innerHTML = `
    <div class="card"><div class="kpi-label">Cap. cubierta</div><div class="kpi-value" style="font-size:22px">${fmtCap(data.totalCap)}</div></div>
    <div class="card"><div class="kpi-label">Sectores</div><div class="kpi-value">${sectors.length}</div></div>
    <div class="card"><div class="kpi-label">Cobertura</div><div class="kpi-value">${data.covered}<span class="kpi-sub"> / ${data.universe}</span></div></div>
    <div class="card"><div class="kpi-label">Sector dominante</div><div class="kpi-value" style="font-size:18px">${top ? top.sector : "—"}</div>
      <div class="kpi-sub">${top ? `${(top.weight * 100).toFixed(1)}% · ${fmtCap(top.marketCap)}` : ""}</div></div>`;

  if (window._sectorsChart) window._sectorsChart.destroy();
  window._sectorsChart = new Chart($("chart-sectors"), {
    type: "bar",
    data: {
      labels: sectors.map(s => s.sector),
      datasets: [{
        data: sectors.map(s => +(s.weight * 100).toFixed(2)),
        backgroundColor: sectors.map((_, i) => SECTOR_COLORS[i % SECTOR_COLORS.length]),
        borderRadius: 4,
        barPercentage: 0.75
      }]
    },
    options: {
      indexAxis: "y",
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: c => `${c.parsed.x.toFixed(1)}% · ${fmtCap(sectors[c.dataIndex].marketCap)}` } }
      },
      scales: {
        x: { ticks: { callback: v => `${v}%` }, grid: { color: "rgba(28,26,22,.08)" } },
        y: { ticks: { font: { size: 11 } }, grid: { display: false } }
      },
      maintainAspectRatio: false,
      onClick: (_e, els) => { if (els[0]) showSectorDetail(sectors[els[0].index]); }
    }
  });

  $("sectors-tbody").innerHTML = sectors.map((s, i) => `
    <tr class="sector-row row-click" data-sector-idx="${i}">
      <td>${i + 1}</td>
      <td><b>${s.sector}</b></td>
      <td class="num">${fmtCap(s.marketCap)}</td>
      <td class="num">
        <div class="sector-bar">
          <div class="sector-bar-track"><i style="width:${Math.max(2, s.weight * 100)}%;background:${SECTOR_COLORS[i % SECTOR_COLORS.length]}"></i></div>
          <span class="sector-bar-pct">${(s.weight * 100).toFixed(1)}%</span>
        </div>
      </td>
      <td class="num">${s.count}</td>
      <td class="row-go">→</td>
    </tr>`).join("");
}

function showSectorDetail(sector) {
  if (!sector) return;
  const panel = $("sector-detail-panel");
  panel.style.display = "";
  $("sector-detail-title").textContent = sector.sector;
  $("sector-detail-sub").textContent = `${sector.count} acciones · ${fmtCap(sector.marketCap)} · ${(sector.weight * 100).toFixed(1)}% del universo cubierto`;
  document.querySelectorAll("#sectors-tbody tr").forEach(tr => {
    tr.classList.toggle("active", tr.querySelector("b")?.textContent === sector.sector);
  });
  const list = sector.holdings || sector.top || [];
  $("sector-detail-tbody").innerHTML = list.map((r, i) => {
    const logo = r.domain
      ? `<img class="td-logo" src="https://www.google.com/s2/favicons?domain=${r.domain}&sz=32" alt="" onerror="this.style.display='none'">`
      : "";
    return `<tr class="row-click" data-ticker="${r.ticker}">
      <td>${i + 1}</td>
      <td>${logo}<b>${r.ticker}</b> <span class="muted">${r.name}</span></td>
      <td class="num">${fmtCap(r.marketCap)}</td>
      <td class="num">${(r.weightInSector * 100).toFixed(1)}%</td>
      <td class="num">${(r.weightInIndex * 100).toFixed(2)}%</td>
      <td class="row-go">→</td>
    </tr>`;
  }).join("");
  panel.scrollIntoView({ behavior: "smooth", block: "start" });
}

$("btn-sectors-refresh")?.addEventListener("click", () => loadSectorWeights(true));
$("sector-detail-close")?.addEventListener("click", () => {
  $("sector-detail-panel").style.display = "none";
  document.querySelectorAll("#sectors-tbody tr").forEach(tr => tr.classList.remove("active"));
});
$("sectors-tbody")?.addEventListener("click", e => {
  const tr = e.target.closest("tr[data-sector-idx]");
  if (!tr || !window._sectorsData) return;
  showSectorDetail(window._sectorsData.sectors[+tr.dataset.sectorIdx]);
});
$("sector-detail-tbody")?.addEventListener("click", e => {
  const tr = e.target.closest("tr[data-ticker]");
  if (tr) goAnalyze(tr.dataset.ticker);
});

// ============ RANKING ============
async function loadRanking(force = false) {
  const st = $("rank-status");
  st.innerHTML =`<span class="loading"><span class="spin" aria-hidden="true"></span> Analizando universo (puede tardar ~1-2 min la primera vez)…</span>`;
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
    const watched = wlIsWatched(r.ticker);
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
      <td style="white-space:nowrap">
        <button class="wl-star ${watched ?"on" :""}" type="button" title="${watched ?"Quitar de mi lista" :"Añadir a mi lista"}" aria-label="Watchlist ${r.ticker}" onclick="event.stopPropagation();window.wlStarClick('${r.ticker}')">${watched ?"★" :"☆"}</button>
        <button class="btn row-go" title="Analizar ${r.ticker}" aria-label="Analizar ${r.ticker}" onclick="event.stopPropagation();goAnalyze('${r.ticker}')">&#8594;</button>
      </td>
    </tr>`;
  }).join("") ||`<tr><td colspan="12" class="muted" style="text-align:center;padding:20px">Sin resultados con estos filtros</td></tr>`;
}
window.wlStarClick = (ticker) => {
  const r = (window._rankData || []).find(x => x.ticker === ticker);
  wlToggle(ticker, r?.name || ticker);
  renderRankingRows();
  wlSyncToggleBtn($("ticker-select")?.value);
};

["rk-sector","rk-profile"].forEach(idc => $(idc).addEventListener("change", renderRankingRows));
$("rk-search").addEventListener("input", renderRankingRows);

$("btn-rank-refresh").addEventListener("click", () => loadRanking(true));

function goAnalyze(ticker) {
  $("ticker-select").value = ticker;
  document.querySelector('.tab[data-tab="analisis"]').click();
  analyze(ticker);
}

// ============ CORTO PLAZO (SWING) ============
function swingLabel(r) {
  return r.setupLabel || ({
    "COMPRA CORTO PLAZO":"Fuerte","COMPRA VIGILAR":"Vigilar",
    "NEUTRO":"Neutro","EVITAR":"Evitar","FUERA":"Fuera"
  })[r.setup] || r.setup;
}
function swingKey(r) {
  return r.setupKey || ({
    "COMPRA CORTO PLAZO":"strong","COMPRA VIGILAR":"watch",
    "NEUTRO":"neutral","EVITAR":"avoid","FUERA":"out"
  })[r.setup] || "neutral";
}
function swingBadge(r) {
  const key = swingKey(r);
  const map = { strong:"b-buy2", watch:"b-watch", neutral:"b-hold", avoid:"b-sell", out:"b-sell2" };
  return`<span class="badge ${map[key] ||"b-hold"}">${swingLabel(r)}</span>`;
}
function swingLogo(r) {
  if (!r.domain) return"";
  return`<img class="td-logo" src="https://www.google.com/s2/favicons?domain=${r.domain}&sz=32" alt="" onerror="if(!this.dataset.f){this.dataset.f=1;this.src='https://icons.duckduckgo.com/ip3/${r.domain}.ico'}else{this.style.display='none'}">`;
}
function ladderHTML(r) {
  const stop = r.stop, entry = r.entry, target = r.target;
  const span = Math.max(target - stop, 1e-9);
  const pct = v => Math.max(4, Math.min(96, ((v - stop) / span) * 100));
  const risk = ((entry - stop) / entry) * 100;
  const reward = ((target - entry) / entry) * 100;
  return`<div class="swing-ladder" aria-hidden="true">
    <div class="swing-ladder-track"></div>
    <div class="swing-ladder-mark stop" style="left:${pct(stop)}%"><div class="lbl">Stop</div><div class="val neg">−${risk.toFixed(1)}%</div></div>
    <div class="swing-ladder-mark entry" style="left:${pct(entry)}%"><div class="lbl">Entrada</div><div class="val">$${fmtNum(entry, 0)}</div></div>
    <div class="swing-ladder-mark target" style="left:${pct(target)}%"><div class="lbl">Objetivo</div><div class="val pos">+${reward.toFixed(1)}%</div></div>
  </div>`;
}
function factorBar(label, value) {
  const v = Math.max(0, Math.min(100, value ?? 0));
  const color = v >= 60 ?"var(--green)" : v >= 45 ?"var(--yellow)" :"var(--red)";
  return`<div class="swing-factor"><span>${label}</span><div class="swing-factor-bar"><i style="width:${v}%;background:${color}"></i></div><b>${Math.round(v)}</b></div>`;
}

async function loadSwing() {
  const st = $("swing-status");
  $("swing-empty").style.display ="none";
  st.innerHTML =`<span class="loading"><span class="spin" aria-hidden="true"></span> Escaneando setups…</span>`;
  try {
    const res = await fetch(`/api/swing?_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    const strong = d.top.filter(r => swingKey(r) ==="strong").length;
    const watch = d.top.filter(r => swingKey(r) ==="watch").length;
    const avgRR = d.top.slice(0, 10).reduce((s, r) => s + r.rr, 0) / Math.min(10, d.top.length || 1);
    st.textContent =`${d.count} evaluadas · ${strong + watch} priorizadas · ${new Date(d.generated).toLocaleTimeString("es-ES")}`;
    $("swing-summary").innerHTML =`
      <div class="card"><div class="kpi-label">Evaluadas</div><div class="kpi-value">${d.count}</div></div>
      <div class="card"><div class="kpi-label">Fuerte</div><div class="kpi-value pos">${strong}</div></div>
      <div class="card"><div class="kpi-label">Vigilar</div><div class="kpi-value watch">${watch}</div></div>
      <div class="card"><div class="kpi-label">R/B top-10</div><div class="kpi-value">${avgRR.toFixed(2)}</div></div>`;

    const cards = d.top.filter(r => ["strong","watch","neutral"].includes(swingKey(r))).slice(0, 24);
    $("swing-grid").innerHTML = cards.map(r => {
      const key = swingKey(r);
      return`<button type="button" class="swing-card sk-${key}" data-ticker="${r.ticker}" aria-label="Ver plan de ${r.ticker}">
        <div class="swing-card-top">
          <div class="swing-card-id">${swingLogo(r)}<div><b>${r.ticker}</b><span class="muted">${r.name}</span></div></div>
          <div class="swing-score sk-${key}">${Math.round(r.score)}<small>${swingLabel(r)}</small></div>
        </div>
        ${ladderHTML(r)}
        <div class="swing-tags">${(r.tags || []).slice(0, 3).map(t =>`<span class="swing-tag">${t}</span>`).join("")}</div>
        <div class="swing-card-foot"><span>${r.horizon ||"2–6 semanas"}</span><span>R/B <b>${r.rr.toFixed(2)}</b> · ${swingBadge(r)}</span></div>
      </button>`;
    }).join("");
    window._swingData = d.top;
    $("swing-detail-panel").style.display ="none";
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

function showSwingDetail(ticker) {
  const r = (window._swingData || []).find(x => x.ticker === ticker);
  if (!r) return;
  document.querySelectorAll(".swing-card").forEach(c => c.classList.toggle("active", c.dataset.ticker === ticker));
  const f = r.factors || {};
  $("swing-detail-panel").style.display ="";
  $("swing-detail-title").textContent =`${r.ticker} · ${swingLabel(r)}`;
  $("swing-detail-sub").textContent =`${r.name} · ${r.horizon ||"2–6 semanas"}${r.horizonNote ?` (${r.horizonNote})` :""}`;
  $("swing-detail").innerHTML =`
    <div class="swing-plan-grid">
      <div class="swing-rr-box">
        <div class="muted">Plan de riesgo</div>
        <div class="big-rr">R/B ${r.rr.toFixed(2)}</div>
        ${ladderHTML(r)}
        <div class="swing-rr-row"><span>Stop</span><b class="neg">$${fmtNum(r.stop)} (${fmtPct(-((r.entry - r.stop) / r.entry) * 100)})</b></div>
        <div class="swing-rr-row"><span>Entrada</span><b>$${fmtNum(r.entry)}</b></div>
        <div class="swing-rr-row"><span>Objetivo</span><b class="pos">$${fmtNum(r.target)} (${fmtPct(((r.target / r.entry) - 1) * 100)})</b></div>
        <ol class="swing-steps">
          <li><span class="n">1</span><span>Entrar cerca de $${fmtNum(r.entry)}</span></li>
          <li><span class="n">2</span><span>Colocar stop en $${fmtNum(r.stop)}</span></li>
          <li><span class="n">3</span><span>Tomar beneficios en $${fmtNum(r.target)}</span></li>
        </ol>
      </div>
      <div>
        <div class="swing-factors">
          ${factorBar("Tendencia", f.trend)}
          ${factorBar("Ciclo RSI", f.cycle)}
          ${factorBar("Gatillo", f.trigger)}
          ${factorBar("R/B", f.rr)}
        </div>
        <div class="swing-tags" style="margin-top:12px">${(r.tags || []).map(t =>`<span class="swing-tag">${t}</span>`).join("")}</div>
        <p class="muted" style="margin:12px 0 0;font-size:12.5px">Filtro educativo: acierto histórico típico ~45–55%. La ventaja viene del R/B, no de predecir cada movimiento.</p>
        <button class="btn" style="margin-top:10px" onclick="goAnalyze('${r.ticker}')">Ver análisis completo</button>
      </div>
    </div>`;
  $("swing-detail-panel").scrollIntoView({ behavior:"smooth", block:"nearest" });
}

$("btn-swing").addEventListener("click", loadSwing);
$("swing-grid").addEventListener("click", e => {
  const card = e.target.closest(".swing-card");
  if (card) showSwingDetail(card.dataset.ticker);
});
$("swing-detail-close").addEventListener("click", () => {
  $("swing-detail-panel").style.display ="none";
  document.querySelectorAll(".swing-card.active").forEach(c => c.classList.remove("active"));
});
$("swing-empty").style.display ="";

// ---- Backtest de swing (secundario) ----
async function runSwingBacktest() {
  $("sbt-content").style.display ="none";
  const st = $("sbt-status");
  st.innerHTML =`<span class="loading"><span class="spin" aria-hidden="true"></span> Simulando historial…</span>`;
  try {
    const res = await fetch(`/api/swing-backtest?threshold=${$("sbt-threshold").value}&years=${$("sbt-years").value}&regime=${$("sbt-regime").checked ? 1 : 0}&cost=${($("sbt-cost").value || 0) / 100}&_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    if (!d.stats) { st.innerHTML =`<span style="color:var(--red)">Sin señales con ese umbral.</span>`; return; }
    const s = d.stats;
    st.textContent =`${s.totalTrades} ops · ${d.universeUsed} acciones · ${s.years} años`;
    $("sbt-cards").innerHTML =`
      <div class="card"><div class="kpi-label">Operaciones</div><div class="kpi-value">${s.totalTrades}</div><div class="kpi-sub">media ${s.avgDays.toFixed(0)} días</div></div>
      <div class="card"><div class="kpi-label">Acierto</div><div class="kpi-value">${(s.winRate * 100).toFixed(0)}%</div></div>
      <div class="card"><div class="kpi-label">Win / Loss medio</div><div class="kpi-value" style="font-size:18px"><span class="pos">+${(s.avgWin * 100).toFixed(1)}%</span> / <span class="neg">${(s.avgLoss * 100).toFixed(1)}%</span></div></div>
      <div class="card"><div class="kpi-label">Esperanza / op.</div><div class="kpi-value ${s.expectancy > 0 ?"pos" :"neg"}">${(s.expectancy * 100).toFixed(2)}%</div></div>`;

    if (window.chart_swing_eq_obj) window.chart_swing_eq_obj.destroy();
    window.chart_swing_eq_obj = new Chart($("chart-swing-equity"), {
      type:"line",
      data: {
        labels: d.equity.map(p => p.date),
        datasets: [{ label:"Capital", data: d.equity.map(p => p.value), borderColor:"#1c1a16", borderWidth: 1.6, pointRadius: 0, tension: .1 }]
      },
      options: {
        elements: { point: { radius: 0 } },
        scales: { x: timeScale("quarter"), y: { ticks: { callback: v => (v * 100).toFixed(0) +"%" } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { title: items => esDateFull(items[0].label), label: c =>`${(c.parsed.y * 100 - 100).toFixed(0)}%` } } },
        maintainAspectRatio: false
      }
    });

    const reasons = Object.entries(s.reasons).sort((a, b) => b[1] - a[1]);
    const labels = { objetivo:"Objetivo", stop:"Stop", tiempo:"Por tiempo", "stop (ambos el mismo dia)":"Stop (empate)" };
    $("sbt-reasons").innerHTML = reasons.map(([k, v]) =>
      `<div class="statline"><span>${labels[k] || k}</span><b>${v} (${(v / s.totalTrades * 100).toFixed(0)}%)</b></div>`).join("");
    $("sbt-years-tbody").innerHTML = Object.entries(s.byYear).map(([y, v]) =>`
      <tr><td>${y}</td><td class="num">${v.n}</td><td class="num">${(v.wins / v.n * 100).toFixed(0)}%</td><td class="num ${cls(v.ret)}">${fmtPct(v.ret * 100)}</td></tr>`).join("");
    $("sbt-buckets-tbody").innerHTML = s.buckets.map(b =>`
      <tr><td>${b.lo}–${b.hi}</td><td class="num">${b.n}</td><td class="num">${(b.winRate * 100).toFixed(0)}%</td><td class="num ${cls(b.expectancy)}">${fmtPct(b.expectancy * 100, 2)}</td></tr>`).join("");

    $("sbt-verdict").innerHTML = s.expectancy > 0.002
      ?`<b>Ventaja histórica:</b> ${(s.expectancy * 100).toFixed(2)}% por operación (${s.totalTrades} señales). DD máximo ${(s.maxDD * 100).toFixed(1)}%.`
      :`<b>Sin ventaja clara:</b> esperanza ${(s.expectancy * 100).toFixed(2)}% tras costes con este umbral.`;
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
  const opts = data.universe
    .map(([t, n]) =>`<option value="${t}">${t} — ${n}</option>`).join("");
  $("ticker-select").innerHTML = opts;
  $("ticker-select").value ="AAPL";
  if ($("wl-add-select")) {
    $("wl-add-select").innerHTML = opts;
    $("wl-add-select").value = "AAPL";
  }
  wlSyncToggleBtn("AAPL");
}

async function analyze(ticker) {
  $("analysis-content").style.display ="none";
  const st = $("analysis-status");
  st.innerHTML =`<span class="loading"><span class="spin" aria-hidden="true"></span> Descargando 10 años de historial y calculando los cinco métodos…</span>`;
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
    { label:"Precio", data: S(a.chart.price), borderColor:"#1c1a16", borderWidth: 1.6, pointRadius: 0, tension: .1, fill: false },
    { label:"SMA50", data: S(a.chart.sma50), borderColor:"#9a6700", pointRadius: 0, borderWidth: 1.2 },
    { label:"SMA200", data: S(a.chart.sma200), borderColor:"#6b4c3a", pointRadius: 0, borderWidth: 1.2 },
    { label:"Boll +", data: S(a.chart.bollUpper), borderColor:"rgba(28,26,22,.28)", pointRadius: 0, borderDash: [4, 4], borderWidth: 1 },
    { label:"Boll -", data: S(a.chart.bollLower), borderColor:"rgba(28,26,22,.28)", pointRadius: 0, borderDash: [4, 4], borderWidth: 1 }
  ]);

  // Niveles operativos: solo precio, soporte, resistencia y objetivo
  mk("chart-levels", [
    { label:"Precio", data: S(a.chart.price), borderColor:"#1c1a16", borderWidth: 1.6, pointRadius: 0, tension: .1, fill: false },
    { label:`Resistencia ($${fmtNum(a.indicators.resistance)})`, data: dates.map(() => a.indicators.resistance), borderColor:"#b42318", borderDash: [8, 5], borderWidth: 1.4, pointRadius: 0 },
    { label:`Soporte ($${fmtNum(a.indicators.support)})`, data: dates.map(() => a.indicators.support), borderColor:"#1f7a45", borderDash: [8, 5], borderWidth: 1.4, pointRadius: 0 },
    { label:`Objetivo ($${fmtNum(a.indicators.target)})`, data: dates.map(() => a.indicators.target), borderColor:"#9a6700", borderDash: [3, 4], borderWidth: 1.4, pointRadius: 0 }
  ]);

  mk("chart-rsi", [
    { label:"RSI", data: S(a.chart.rsi), borderColor:"#1d4f8c", pointRadius: 0, borderWidth: 1.5 }
  ], { y: { min: 0, max: 100, grid: { color: c => c.tick.value === 70 || c.tick.value === 30 ?"rgba(180,35,24,.28)" :"rgba(28,26,22,.08)" } } });

  mk("chart-macd", [
    { label:"MACD", data: S(a.chart.macdLine), borderColor:"#1c1a16", pointRadius: 0, borderWidth: 1.4 },
    { label:"Señal", data: S(a.chart.macdSignal), borderColor:"#9a6700", pointRadius: 0, borderWidth: 1.4 },
    { label:"Histograma", data: S(a.chart.macdHist), borderColor:"rgba(29,79,140,.55)", backgroundColor:"rgba(29,79,140,.12)", pointRadius: 0, borderWidth: 0 }
  ]);

  mk("chart-volume", [
    { label:"Volumen", data: S(a.chart.volumes), backgroundColor:"rgba(28,26,22,.18)", borderColor:"rgba(28,26,22,.28)", pointRadius: 0, borderWidth: 1 }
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
  wlSyncToggleBtn(d.ticker);
  // Si está en watchlist, refresca snapshot sin generar alertas (solo al usar «Actualizar alertas»)
  if (wlIsWatched(d.ticker) && !window._wlSkipAutoSnap) {
    const data = wlLoad();
    const item = wlFind(data, d.ticker);
    if (item && !item.snap) {
      item.snap = wlSnapFromAnalysis(a);
      item.name = a.name || item.name;
      wlSave(data);
    }
  }

  $("a-advice").textContent = a.advice;
  $("a-advice").style.background = a.score >= 58 ?"rgba(31,122,69,.1)" : a.score >= 42 ?"rgba(154,103,0,.12)" :"rgba(180,35,24,.1)";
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
        backgroundColor: entries.map(([, m]) => m.score > 0 ?"rgba(31,122,69,.7)" :"rgba(180,35,24,.7)"),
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
    <div class="statline"><span class="muted">Capitalización</span><b>${a.fundamentals.marketCap != null ?`$${(a.fundamentals.marketCap / 1e9).toFixed(0)}B` :"—"}</b></div>
    <div class="statline"><span class="muted">Rendimiento dividendo</span><b>${a.fundamentals.dividendYield != null ? fmtPct(a.fundamentals.dividendYield * 100) :"—"}</b></div>
    <div class="statline"><span class="muted">Sector</span><b>${a.fundamentals.sector ??"—"}</b></div>
    ${a.fundamentals.ebitda ?`
    <div class="statline"><span class="muted">EBITDA (TTM)</span><b>$${(a.fundamentals.ebitda / 1e9).toFixed(2)}B</b></div>
    <div class="statline"><span class="muted">Deuda total</span><b>$${(a.fundamentals.totalDebt / 1e9).toFixed(2)}B</b></div>
    <div class="statline"><span class="muted">EBITDA / Deuda</span><b style="color:${a.fundamentals.ebitdaDebt >= 1 ?"var(--green)" : a.fundamentals.ebitdaDebt >= 0.4 ?"var(--yellow)" :"var(--red)"}">${a.fundamentals.ebitdaDebt.toFixed(2)}x ${a.fundamentals.ebitdaDebt >= 1 ?" paga su deuda con <1 año de EBITDA" : a.fundamentals.ebitdaDebt >= 0.4 ?" apalancamiento moderado" :" deuda muy alta vs EBITDA"}</b></div>` :""}
    <div class="method-note" style="margin-top:10px"> Valoración: <b>${a.fundamentals.note}</b>${a.fundamentals.trailingPE != null ?` (P/E ${fmtNum(a.fundamentals.trailingPE)} vs S&P500 ≈ 22)` :""}</div>`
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
  st.innerHTML =`<span class="loading"><span class="spin" aria-hidden="true"></span> Ejecutando el backtest walk-forward. La primera vez puede tardar varios minutos.</span>`;
  try {
    const res = await fetch(`/api/backtest?${btParams()}&_=${Date.now()}`);
    const d = await res.json();
    if (d.error) throw new Error(d.error);
    const lag = d.stats.executionLagDays === 1 ?" · T+1" :"";
    const warns = (d.warnings || []).length ?` · ${d.warnings.length} avisos` :"";
    const rankMap = { mom121:" · ranking mom 12-1", "mom121-volAdj":" · ranking mom/vol", multiMethod:" · ranking multi-método" };
    const rank = rankMap[d.stats.rankingMode] || (d.stats.useMom121 ?" · ranking mom 12-1" :"");
    const ovMap = { portVol:" · overlay vol. cartera", marketVol:" · overlay vol. mercado", ddBrake:" · overlay freno DD" };
    const ov = ovMap[d.stats.activeOverlay] ||"";
    const reg = d.stats.regimeFilter ?` · régimen ±${((d.stats.regimeHysteresis || 0) * 100).toFixed(0)}%` :"";
    st.textContent =`${d.universeUsed} acciones (universo fijo) · ${d.stats.rebalances} reequilibrios · comisión ${(d.stats.costPct * 100).toFixed(2)}% · buffer ${d.stats.buffer}${rank}${d.stats.portVolTarget && d.stats.activeOverlay !== "portVol" ?` · vol. cartera ${(d.stats.portVolTarget * 100).toFixed(0)}%` :""}${ov}${reg}${lag}${warns}`;
    renderBacktest(d);
    $("backtest-content").style.display ="";
  } catch (e) {
    st.innerHTML =`<span style="color:var(--red)">Error: ${e.message}</span>`;
  }
}

async function runOptimize() {
  $("optimize-panel").style.display ="";
  const st = $("bt-status");
  st.innerHTML =`<span class="loading"><span class="spin" aria-hidden="true"></span> Probando N = 2…10 con comisiones del 0,1%…</span>`;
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
        { label:"Estrategia", data: d.equityCurve.map(p => p.strategy), borderColor:"#1c1a16", borderWidth: 1.7, pointRadius: 0, tension: .1 },
        { label:"SPY (compra y mantiene)", data: d.equityCurve.map(p => p.benchmark), borderColor:"#1d4f8c", borderWidth: 1.5, pointRadius: 0, borderDash: [6, 4], tension: .1 }
      ]
    },
    options: {
      interaction: { mode:"index", intersect: false },
      elements: { point: { radius: 0 } },
      scales: { x: timeScale(), y: { grid: { color:"rgba(28,26,22,.08)" } } },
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
  wlWireUi();
  wlUpdateBadge();
  await initTickerSelect();
  $("ticker-select")?.addEventListener("change", () => wlSyncToggleBtn($("ticker-select").value));
  loadRanking();
  loadSectorWeights().catch(() => {});
})();
