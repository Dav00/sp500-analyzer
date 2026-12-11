// ============ Indicadores tecnicos base ============
export const SMA = (arr, n) => {
  const out = new Array(arr.length).fill(null);
  let sum = 0;
  for (let i = 0; i < arr.length; i++) {
    sum += arr[i];
    if (i >= n) sum -= arr[i - n];
    if (i >= n - 1) out[i] = sum / n;
  }
  return out;
};

export const EMA = (arr, n) => {
  const out = new Array(arr.length).fill(null);
  const k = 2 / (n + 1);
  let prev = null, seed = 0;
  for (let i = 0; i < arr.length; i++) {
    if (i < n - 1) { seed += arr[i]; continue; }
    if (i === n - 1) { seed += arr[i]; prev = seed / n; out[i] = prev; continue; }
    prev = arr[i] * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
};

export const RSI = (closes, n = 14) => {
  const out = new Array(closes.length).fill(null);
  let avgG = 0, avgL = 0;
  for (let i = 1; i < closes.length; i++) {
    const ch = closes[i] - closes[i - 1];
    const g = Math.max(ch, 0), l = Math.max(-ch, 0);
    if (i <= n) {
      avgG += g / n; avgL += l / n;
      if (i === n) out[i] = 100 - 100 / (1 + avgG / (avgL || 1e-9));
    } else {
      avgG = (avgG * (n - 1) + g) / n;
      avgL = (avgL * (n - 1) + l) / n;
      out[i] = 100 - 100 / (1 + avgG / (avgL || 1e-9));
    }
  }
  return out;
};

export const MACD = (closes, fast = 12, slow = 26, signal = 9) => {
  const ef = EMA(closes, fast), es = EMA(closes, slow);
  const line = closes.map((_, i) => (ef[i] != null && es[i] != null) ? ef[i] - es[i] : null);
  const valid = line.map(v => v ?? 0);
  const sig = EMA(valid.slice(26), signal);
  const sigFull = new Array(26).fill(null).concat(sig);
  const hist = line.map((v, i) => (v != null && sigFull[i] != null) ? v - sigFull[i] : null);
  return { line, signal: sigFull, hist };
};

export const Bollinger = (closes, n = 20, mult = 2) => {
  const mid = SMA(closes, n);
  const upper = [], lower = [];
  for (let i = 0; i < closes.length; i++) {
    if (mid[i] == null) { upper.push(null); lower.push(null); continue; }
    const win = closes.slice(i - n + 1, i + 1);
    const mean = mid[i];
    const sd = Math.sqrt(win.reduce((s, v) => s + (v - mean) ** 2, 0) / n);
    upper.push(mean + mult * sd); lower.push(mean - mult * sd);
  }
  return { mid, upper, lower };
};

export const ATR = (highs, lows, closes, n = 14) => {
  const out = new Array(closes.length).fill(null);
  const trs = [null];
  for (let i = 1; i < closes.length; i++) {
    trs.push(Math.max(highs[i] - lows[i], Math.abs(highs[i] - closes[i - 1]), Math.abs(lows[i] - closes[i - 1])));
  }
  let prev = null;
  for (let i = n; i < closes.length; i++) {
    const win = trs.slice(i - n + 1, i + 1).filter(v => v != null);
    prev = i === n ? win.reduce((s, v) => s + v, 0) / n : (prev * (n - 1) + trs[i]) / n;
    out[i] = prev;
  }
  return out;
};

export const OBV = (closes, volumes) => {
  const out = [0];
  for (let i = 1; i < closes.length; i++) {
    const dir = Math.sign(closes[i] - closes[i - 1]);
    out.push(out[i - 1] + dir * (volumes[i] || 0));
  }
  return out;
};

export const annVol = (closes, n = 60) => {
  if (closes.length < n + 1) return null;
  const rets = [];
  for (let i = closes.length - n; i < closes.length; i++) rets.push(closes[i] / closes[i - 1] - 1);
  const m = rets.reduce((s, v) => s + v, 0) / rets.length;
  return Math.sqrt(rets.reduce((s, v) => s + (v - m) ** 2, 0) / rets.length) * Math.sqrt(252);
};

// Maximo drawdown historico y drawdown actual
export const drawdowns = (closes) => {
  let peak = closes[0], maxDD = 0, curPeak = closes[0];
  for (const c of closes) {
    peak = Math.max(peak, c);
    maxDD = Math.min(maxDD, c / peak - 1);
  }
  curPeak = Math.max(...closes.slice(-250));
  const currentDD = closes[closes.length - 1] / curPeak - 1;
  return { maxDD, currentDD };
};

export const pctReturn = (closes, days) => {
  if (closes.length <= days) return null;
  return closes[closes.length - 1] / closes[closes.length - 1 - days] - 1;
};
