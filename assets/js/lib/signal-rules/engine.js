// Shared rule engine for the watchlist indicators.
//
// One rule definition (inputs, supporting studies, entry, exit and target logic) runs in three
// places from this single source of truth:
//   - the chart built-in indicator (native study run in the Pine worker),
//   - the scanner-parity checks in `tests/signal_rules.test.mjs`,
//   - any scanner-row comparison helper (`parity.js`).
//
// Everything here is causal: a value or signal at bar i only reads bars 0..i. Higher timeframes
// (weekly / monthly) are aggregated from the chart's own bars and only revealed from the close
// of the completed period onwards, never from a partial period.
//
// Output is shaped exactly like the Pine runtime's result so the chart engine renders it through
// the same code path (plots, sub-pane plots, plotshape markers, hlines, alerts).

export const ENTRY_COLOR = '#26a69aff';
export const EXIT_COLOR = '#ff7a73ff';
export const TARGET_COLOR = '#f0b849ff';
const SUPPORT_1 = '#3987e5a6';
const SUPPORT_2 = '#9085e9a6';
const SUPPORT_3 = '#f0b84999';
const SUPPORT_4 = '#7f95ab99';
export const SUPPORTS = { blue: SUPPORT_1, purple: SUPPORT_2, amber: SUPPORT_3, muted: SUPPORT_4 };

export const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
export function hex8(c, fallback = '#2962ffff') {
  if (typeof c !== 'string') return fallback;
  if (/^#[0-9a-f]{8}$/i.test(c)) return c.toLowerCase();
  if (/^#[0-9a-f]{6}$/i.test(c)) return (c + 'ff').toLowerCase();
  return fallback;
}
export const px = (v) => (isNum(v) ? (Math.abs(v) >= 1000 ? v.toFixed(2) : v >= 1 ? v.toFixed(2) : v.toFixed(4)) : 'n/a');

// ------------------------------------------------------------------ series helpers
export function sma(src, len) {
  const n = src.length, out = new Float64Array(n).fill(NaN), L = Math.max(1, Math.round(len));
  let sum = 0, nan = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (isNum(v)) sum += v; else nan++;
    if (i >= L) { const old = src[i - L]; if (isNum(old)) sum -= old; else nan--; }
    if (i >= L - 1 && nan === 0) out[i] = sum / L;
  }
  return out;
}

export function ema(src, len, alpha) {
  const n = src.length, out = new Float64Array(n).fill(NaN), L = Math.max(1, Math.round(len));
  const a = alpha ?? 2 / (L + 1);
  let seed = 0, cnt = 0, prev = NaN;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!isNum(v)) { out[i] = prev; continue; }
    if (Number.isNaN(prev)) {
      seed += v; cnt++;
      if (cnt >= L) { prev = seed / L; out[i] = prev; }
    } else { prev = a * v + (1 - a) * prev; out[i] = prev; }
  }
  return out;
}
export const rma = (src, len) => ema(src, len, 1 / Math.max(1, Math.round(len)));

/** Wilder RSI, first value at index len. */
export function rsi(close, len = 14) {
  const n = close.length, out = new Float64Array(n).fill(NaN);
  if (n <= len) return out;
  const g = new Float64Array(n), l = new Float64Array(n);
  for (let i = 1; i < n; i++) { const d = close[i] - close[i - 1]; if (d > 0) g[i] = d; else if (d < 0) l[i] = -d; }
  let ag = 0, al = 0;
  for (let i = 1; i <= len; i++) { ag += g[i]; al += l[i]; }
  ag /= len; al /= len;
  const val = () => (al === 0 ? (ag === 0 ? 50 : 100) : ag === 0 ? 0 : 100 - 100 / (1 + ag / al));
  out[len] = val();
  for (let i = len + 1; i < n; i++) {
    ag = (ag * (len - 1) + g[i]) / len; al = (al * (len - 1) + l[i]) / len;
    out[i] = val();
  }
  return out;
}

export function trueRange(bars) {
  const n = bars.length, tr = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const h = bars.high[i], l = bars.low[i];
    if (i === 0) { tr[i] = h - l; continue; }
    const pc = bars.close[i - 1];
    tr[i] = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
  }
  return tr;
}

/** Wilder ATR, seeded with the average of the first len true ranges (value at index len-1). */
export function atr(bars, len = 14) {
  const n = bars.length, out = new Float64Array(n).fill(NaN);
  const L = Math.max(1, Math.round(len));
  if (n < L) return out;
  const tr = trueRange(bars);
  let s = 0; for (let i = 0; i < L; i++) s += tr[i];
  let prev = s / L; out[L - 1] = prev;
  for (let i = L; i < n; i++) { prev = (prev * (L - 1) + tr[i]) / L; out[i] = prev; }
  return out;
}

export function rollingMax(src, len) {
  const n = src.length, out = new Float64Array(n).fill(NaN), L = Math.max(1, Math.round(len));
  for (let i = 0; i < n; i++) {
    let m = -Infinity;
    for (let k = Math.max(0, i - L + 1); k <= i; k++) { const v = src[k]; if (isNum(v) && v > m) m = v; }
    if (m > -Infinity) out[i] = m;
  }
  return out;
}
export function rollingMin(src, len) {
  const n = src.length, out = new Float64Array(n).fill(NaN), L = Math.max(1, Math.round(len));
  for (let i = 0; i < n; i++) {
    let m = Infinity;
    for (let k = Math.max(0, i - L + 1); k <= i; k++) { const v = src[k]; if (isNum(v) && v < m) m = v; }
    if (m < Infinity) out[i] = m;
  }
  return out;
}

export function stdev(src, len) {
  const n = src.length, out = new Float64Array(n).fill(NaN), L = Math.max(1, Math.round(len));
  for (let i = L - 1; i < n; i++) {
    let s = 0, ok = true;
    for (let k = i - L + 1; k <= i; k++) { if (!isNum(src[k])) { ok = false; break; } s += src[k]; }
    if (!ok) continue;
    const m = s / L; let q = 0;
    for (let k = i - L + 1; k <= i; k++) { const d = src[k] - m; q += d * d; }
    out[i] = Math.sqrt(q / L);
  }
  return out;
}

export function bollinger(src, len = 20, mult = 2) {
  const basis = sma(src, len), dev = stdev(src, len), n = src.length;
  const upper = new Float64Array(n).fill(NaN), lower = new Float64Array(n).fill(NaN);
  for (let i = 0; i < n; i++) {
    if (!isNum(basis[i]) || !isNum(dev[i])) continue;
    upper[i] = basis[i] + mult * dev[i]; lower[i] = basis[i] - mult * dev[i];
  }
  return { basis, upper, lower, dev };
}

/** Wilder ADX (value available from index 2*len-1). */
export function adx(bars, len = 14) {
  const n = bars.length, out = new Float64Array(n).fill(NaN), L = Math.max(1, Math.round(len));
  if (n < 2 * L) return out;
  const tr = new Float64Array(n), pdm = new Float64Array(n), ndm = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(bars.high[i] - bars.low[i], Math.abs(bars.high[i] - bars.close[i - 1]), Math.abs(bars.low[i] - bars.close[i - 1]));
    const up = bars.high[i] - bars.high[i - 1], dn = bars.low[i - 1] - bars.low[i];
    pdm[i] = up > dn && up > 0 ? up : 0; ndm[i] = dn > up && dn > 0 ? dn : 0;
  }
  let str = 0, sp = 0, sn = 0;
  for (let i = 1; i <= L; i++) { str += tr[i]; sp += pdm[i]; sn += ndm[i]; }
  const dx = new Float64Array(n).fill(NaN);
  const pushDx = (i) => {
    const pdi = str > 0 ? 100 * sp / str : 0, ndi = str > 0 ? 100 * sn / str : 0;
    dx[i] = pdi + ndi > 0 ? 100 * Math.abs(pdi - ndi) / (pdi + ndi) : 0;
  };
  pushDx(L);
  for (let i = L + 1; i < n; i++) {
    str = str - str / L + tr[i]; sp = sp - sp / L + pdm[i]; sn = sn - sn / L + ndm[i];
    pushDx(i);
  }
  const start = 2 * L - 1;
  let sum = 0, cnt = 0;
  for (let i = L; i <= start && i < n; i++) { sum += dx[i]; cnt++; }
  if (cnt < L) return out;
  let prev = sum / cnt; out[start] = prev;
  for (let i = start + 1; i < n; i++) { prev = (prev * (L - 1) + dx[i]) / L; out[i] = prev; }
  return out;
}

/**
 * Fractal swing points (confirmed right bars later). `ph[p]` is the pivot high price at p or NaN;
 * a pivot at p is only known to a bar-by-bar rule at bar p + right.
 */
export function swings(bars, left = 3, right = 3) {
  const n = bars.length, ph = new Float64Array(n).fill(NaN), pl = new Float64Array(n).fill(NaN);
  for (let p = left; p + right < n; p++) {
    let hi = true, lo = true;
    for (let k = p - left; k <= p + right; k++) {
      if (k === p) continue;
      if (!(bars.high[p] > bars.high[k])) hi = false;
      if (!(bars.low[p] < bars.low[k])) lo = false;
      if (!hi && !lo) break;
    }
    if (hi) ph[p] = bars.high[p];
    if (lo) pl[p] = bars.low[p];
  }
  return { ph, pl, left, right };
}

/** Confirmed fractal pivots in time order: {i, type: 'H'|'L', price, confirm} (known at bar confirm = i+right). */
export function pivotList(bars, left = 2, right = 2) {
  const n = bars.length, out = [];
  for (let p = left; p + right < n; p++) {
    let hi = true, lo = true;
    for (let k = p - left; k <= p + right; k++) {
      if (k === p) continue;
      if (!(bars.high[p] > bars.high[k])) hi = false;
      if (!(bars.low[p] < bars.low[k])) lo = false;
      if (!hi && !lo) break;
    }
    if (hi) out.push({ i: p, type: 'H', price: bars.high[p], confirm: p + right });
    if (lo) out.push({ i: p, type: 'L', price: bars.low[p], confirm: p + right });
  }
  return out;
}

export const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// ------------------------------------------------------------------ higher timeframes
const weekKey = (t) => Math.floor((t + 3 * 86400) / (7 * 86400));
const monthKey = (t) => { const d = new Date(t * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); };

/** Aggregate chart bars into weekly ('W') or monthly ('M') bars. lastIdx[j] = chart index of the period's last bar. */
export function aggregate(bars, period) {
  const n = bars.length, keyAt = period === 'M' ? monthKey : weekKey;
  const rows = [];
  for (let i = 0; i < n; i++) {
    const k = keyAt(bars.time[i]);
    let row = rows[rows.length - 1];
    if (!row || row.key !== k) { row = { key: k, time: bars.time[i], open: bars.open[i], high: bars.high[i], low: bars.low[i], close: bars.close[i], volume: bars.volume[i], lastIdx: i, firstIdx: i }; rows.push(row); }
    else { row.high = Math.max(row.high, bars.high[i]); row.low = Math.min(row.low, bars.low[i]); row.close = bars.close[i]; row.volume += bars.volume[i]; row.time = bars.time[i]; row.lastIdx = i; }
  }
  const m = rows.length;
  const out = { length: m, time: new Float64Array(m), open: new Float64Array(m), high: new Float64Array(m), low: new Float64Array(m), close: new Float64Array(m), volume: new Float64Array(m), lastIdx: new Int32Array(m), period };
  rows.forEach((r, j) => { out.time[j] = r.time; out.open[j] = r.open; out.high[j] = r.high; out.low[j] = r.low; out.close[j] = r.close; out.volume[j] = r.volume; out.lastIdx[j] = r.lastIdx; });
  return out;
}

/**
 * Reveal higher-timeframe values on the chart causally: a completed period's value only becomes
 * known on the first chart bar of the *following* period (i.e. after the period's last bar),
 * and stays until the next period closes. The current (possibly partial) period and the first
 * period are never revealed, so running on a prefix of the bars never changes earlier values.
 */
export function mapCompleted(agg, vals, n) {
  const out = new Float64Array(n).fill(NaN);
  for (let j = 0; j + 1 < agg.length; j++) {
    const v = vals[j];
    if (!isNum(v)) continue;
    const a = agg.lastIdx[j] + 1;
    const b = Math.min(n - 1, agg.lastIdx[j + 1]);
    for (let i = a; i <= b; i++) out[i] = v;
  }
  return out;
}

// ------------------------------------------------------------------ inputs and result
export const signalColorInputs = [
  { key: 'entryColor', title: 'Entry colour', type: 'color', defval: ENTRY_COLOR },
  { key: 'exitColor', title: 'Exit / stop colour', type: 'color', defval: EXIT_COLOR },
  { key: 'targetColor', title: 'Target colour', type: 'color', defval: TARGET_COLOR },
];

export function resolveInputs(rule, overrides = {}) {
  const defs = [], values = {};
  for (const d of rule.inputs || []) {
    const type = d.type || 'float';
    const defval = type === 'color' ? hex8(d.defval) : d.defval;
    let v = overrides && Object.prototype.hasOwnProperty.call(overrides, d.key) ? overrides[d.key] : defval;
    if (type === 'int' || type === 'float') {
      const x = Number(v);
      v = Number.isFinite(x) ? (type === 'int' ? Math.round(x) : x) : defval;
      if (isNum(d.minval)) v = Math.max(d.minval, v);
      if (isNum(d.maxval)) v = Math.min(d.maxval, v);
    } else if (type === 'bool') v = typeof v === 'boolean' ? v : !!v;
    else if (type === 'color') v = hex8(v, defval);
    else if (type === 'string') { const s = String(v); v = Array.isArray(d.options) && !d.options.includes(s) ? defval : s; }
    const def = { key: d.key, title: d.title, type, defval, value: v };
    if (isNum(d.minval)) def.minval = d.minval;
    if (isNum(d.maxval)) def.maxval = d.maxval;
    if (isNum(d.step)) def.step = d.step;
    if (Array.isArray(d.options)) def.options = d.options.slice();
    defs.push(def);
    values[d.key] = v;
  }
  return { values, defs };
}

function normPlot(n, p, fallbackColor) {
  const values = p.values instanceof Float64Array && p.values.length === n ? p.values : new Float64Array(n).fill(NaN);
  const out = {
    title: p.title, type: p.type || 'line', style: p.style || 'line',
    color: hex8(p.color, fallbackColor), linewidth: Math.max(1, Math.min(4, Math.round(p.linewidth || 1))),
    values, colors: null, hidden: !!p.hidden, lastValueVisible: p.lastValueVisible !== false, offset: 0,
  };
  if (Array.isArray(p.colors)) out.colors = p.colors;
  return out;
}

function normShape(sh, n) {
  const points = [];
  for (const p of sh.points || []) {
    if (!Number.isInteger(p.i) || p.i < 0 || p.i >= n) continue;
    const q = { i: p.i, price: isNum(p.price) ? p.price : NaN, color: hex8(p.color || sh.color), text: p.text ?? sh.text ?? '' };
    points.push(q);
  }
  points.sort((a, b) => a.i - b.i);
  if (!points.length) return null;
  return {
    title: sh.title, style: sh.style || 'circle', location: sh.location || 'abovebar',
    color: hex8(sh.color), size: sh.size || 'tiny', text: sh.text || '', points,
  };
}

/**
 * Accumulator for a rule's output: supporting plots, sub-pane plots, signal markers and lines.
 * Markers carry their own price in the label text; entry / exit / target use distinct colours.
 */
export function output(n, inputs) {
  const entryC = hex8(inputs.entryColor, ENTRY_COLOR);
  const exitC = hex8(inputs.exitColor, EXIT_COLOR);
  const targetC = hex8(inputs.targetColor, TARGET_COLOR);
  const o = {
    entryC, exitC, targetC, n,
    plots: [], subPlots: [], hlines: [], extraHlines: [],
    entries: [], exits: [], targets: [], watches: [],
    entryAt: new Uint8Array(n), exitAt: new Uint8Array(n), extraShapes: [],
    support(title, values, color = SUPPORT_1, linewidth = 1, style = 'line', lastValueVisible = true) {
      o.plots.push({ title, values, color: hex8(color), linewidth, style, lastValueVisible });
    },
    sub(title, values, color = SUPPORT_2, style = 'line', linewidth = 1) {
      o.subPlots.push({ title, values, color: hex8(color), style, linewidth });
    },
    entry(i, price, label = 'Entry') {
      if (i < 0 || i >= n || !isNum(price)) return;
      o.entries.push({ i, text: `${label} ${px(price)}`, color: entryC });
      o.entryAt[i] = 1;
    },
    exit(i, price, label = 'Exit') {
      if (i < 0 || i >= n || !isNum(price)) return;
      o.exits.push({ i, text: `${label} ${px(price)}`, color: exitC });
      o.exitAt[i] = 1;
    },
    target(i, price, label = 'Target') {
      if (i < 0 || i >= n || !isNum(price)) return;
      o.targets.push({ i, text: `${label} ${px(price)}`, color: targetC });
      o.exitAt[i] = 1;
    },
    watch(i, price, label = 'Setup') {
      if (i < 0 || i >= n) return;
      o.watches.push({ i, price, text: label, color: '#3987e5cc' });
    },
        hline(price, title, color = targetC, style = 'dashed', width = 1, axisLabelVisible = true, startIndex = null) {
      if (isNum(price)) o.hlines.push({ price, title, color: hex8(color), style, width, axisLabelVisible, startIndex });
    },
    pivotsRay(price, title, color, startIndex) {
      if (!isNum(price) || !Number.isInteger(startIndex) || startIndex >= o.n) return;
      o.extraHlines = o.extraHlines || [];
      o.extraHlines.push({ price, title, color: hex8(color), style: 'solid', width: 1, axisLabelVisible: true, startIndex, pivotRay: true });
    },
    finish() {
      const shapes = [
        { title: 'Entry', style: 'triangleup', location: 'belowbar', color: entryC, size: 'small', points: o.entries },
        { title: 'Exit / Stop-loss', style: 'triangledown', location: 'abovebar', color: exitC, size: 'small', points: o.exits },
        { title: 'Target hit', style: 'circle', location: 'abovebar', color: targetC, size: 'small', points: o.targets },
        { title: 'Watch / Setup', style: 'circle', location: 'belowbar', color: '#3987e5cc', size: 'tiny', points: o.watches },
        ...o.extraShapes,
      ].filter((s) => s.points.length);
      return { plots: o.plots, subPlots: o.subPlots, shapes, hlines: [...o.hlines, ...(o.extraHlines || [])], alerts: { entry: o.entryAt, exit: o.exitAt } };
    },
  };
  return o;
}

/**
 * Run a rule over columnar bars `{length, time, open, high, low, close, volume}` and produce a
 * runtime-compatible study result.
 */
export function runRule(rule, bars, overrides = {}, context = {}) {
  const t0 = (typeof performance !== 'undefined' ? performance : Date).now();
  const n = bars.length;
  const { values, defs } = resolveInputs(rule, overrides);
  let parts;
  try {
    parts = rule.compute({ bars, n, inputs: values, ...context }) || {};
  } catch (err) {
    return { ok: false, meta: null, plots: [], subPlots: [], shapes: [], hlines: [], alertconds: [], inputs: defs, bgcolors: null, barcolors: null, bars: n, ran: n, ms: 0, diagnostics: [{ severity: 'error', line: 1, col: 1, message: String(err && err.message || err) }] };
  }
  const fallback = hex8(values.entryColor, ENTRY_COLOR);
  const plots = (parts.plots || []).filter((p) => p && p.values).map((p) => normPlot(n, p, SUPPORT_1));
  const subPlots = (parts.subPlots || []).filter((p) => p && p.values).map((p) => normPlot(n, p, SUPPORT_2));
  const shapes = (parts.shapes || []).map((s) => normShape(s, n)).filter(Boolean);
  const seenH = new Set();
  const hlines = [];
  for (const h of parts.hlines || []) {
    if (!isNum(h.price)) continue;
    const key = `${h.title}|${h.price.toFixed(4)}`;
    if (seenH.has(key)) continue;
    seenH.add(key);
    hlines.push({ id: hlines.length, price: h.price, title: h.title || 'Level', color: hex8(h.color, fallback), style: h.style || 'dashed', width: Math.max(1, Math.min(4, Math.round(h.width || 1))), axisLabelVisible: h.axisLabelVisible !== false, startIndex: Number.isInteger(h.startIndex) ? h.startIndex : null, pivotRay: h.pivotRay === true });
  }
  const mkAt = (arr) => {
    const at = new Uint8Array(n);
    if (arr && arr.length) for (let i = 0; i < n; i++) at[i] = arr[i] ? 1 : 0;
    return at;
  };
  const alerts = parts.alerts || {};
  const alertconds = [
    { title: 'Entry signal', message: `${rule.name}: entry signal at {{close}} ({{ticker}} {{interval}})`, at: mkAt(alerts.entry) },
    { title: 'Exit / stop signal', message: `${rule.name}: exit or stop signal at {{close}} ({{ticker}} {{interval}})`, at: mkAt(alerts.exit) },
  ];
  const ms = Math.round((((typeof performance !== 'undefined' ? performance : Date).now()) - t0) * 10) / 10;
  return {
    ok: true,
    meta: { title: rule.name, shorttitle: rule.short, overlay: true, format: 'price', precision: null, strategy: false },
    inputs: defs,
    plots, subPlots, shapes, hlines, alertconds,
    bgcolors: parts.bgcolors && parts.bgcolors.length === n ? parts.bgcolors : null,
    barcolors: null,
    diagnostics: [],
    bars: n, ran: n, ms,
    firstTime: n ? bars.time[0] : 0,
  };
}
