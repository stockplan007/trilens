// Watchlist indicator 22: Bullish Reversal (Sweep, HL, BOS, Retest) - locked v3.
//
// Downtrend exhaustion reversal: liquidity sweep below the last swing-low demand zone with a
// rejection wick, a higher low, then a BOS close above the last lower high. Entry at the BOS
// close (aggressive variant chosen in Step 4). Stop below the HL (or sweep low) minus 0.5 ATR;
// TP1 is the prior 120-bar major high, where the stop moves to breakeven and then trails EMA20.
// Decisions on bar i only read bars 0..i (pivots are confirmed k bars later).

import {
  output, sma, isNum, px,
  SUPPORTS, signalColorInputs,
} from './engine.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

function emaRecursive(src, len) {
  const n = src.length, out = new Float64Array(n).fill(NaN);
  const L = Math.max(1, Math.round(len)), a = 2 / (L + 1);
  let prev = NaN, seen = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (!isNum(v)) { if (seen >= L) out[i] = prev; continue; }
    prev = Number.isNaN(prev) ? v : a * v + (1 - a) * prev;
    seen++;
    if (seen >= L) out[i] = prev;
  }
  return out;
}

function atrSeries(high, low, close, len) {
  const n = close.length, tr = new Float64Array(n);
  tr[0] = high[0] - low[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(high[i] - low[i], Math.abs(high[i] - close[i - 1]), Math.abs(low[i] - close[i - 1]));
  }
  return sma(tr, Math.max(1, Math.round(len)));
}

function pivotLows(X, k) {
  const n = X.length, out = new Uint8Array(n);
  for (let i = k; i < n - k; i++) {
    let ok = 1;
    for (let o = 1; o <= k; o++) if (!(X[i] < X[i - o] && X[i] <= X[i + o])) { ok = 0; break; }
    out[i] = ok;
  }
  return out;
}

function pivotHighs(X, k) {
  const n = X.length, out = new Uint8Array(n);
  for (let i = k; i < n - k; i++) {
    let ok = 1;
    for (let o = 1; o <= k; o++) if (!(X[i] > X[i - o] && X[i] >= X[i + o])) { ok = 0; break; }
    out[i] = ok;
  }
  return out;
}

/** One-pass v3 state machine: context arrays, fresh entries, trades and the open trade. */
export function bullRevRun(bars, inp) {
  const { open, high, low, close, time } = bars;
  const n = bars.length;
  const ema20 = emaRecursive(close, inp.emaLen);
  const atr = atrSeries(high, low, close, inp.atrLen);
  const k = Math.max(1, Math.round(inp.pivotK));
  const pl = pivotLows(low, k), ph = pivotHighs(high, k);
  const majorHigh = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) {
    let m = -Infinity;
    for (let j = Math.max(0, i - inp.majorLookback); j < i; j++) if (high[j] > m) m = high[j];
    if (m > -Infinity) majorHigh[i] = m;
  }
  const years = new Int16Array(n);
  for (let i = 0; i < n; i++) years[i] = new Date(time[i] * 1000).getUTCFullYear();
  let b2007 = -1, b2019 = -1;
  for (let i = 0; i < n; i++) { if (years[i] <= 2007) b2007 = i; if (years[i] <= 2019) b2019 = i; }

  const sweep = new Uint8Array(n), hlBar = new Uint8Array(n), bosBar = new Uint8Array(n);
  const fresh = new Uint8Array(n);
  const trades = [];
  const plArr = [], phArr = [];
  let st = 0, ctx = null, active = null;

  const tryEntry = (i) => {
    if (!fin(ema20[i]) || close[i] <= ema20[i]) return null;
    if (i > 0 && ema20[i] < ema20[i - 1]) return null;
    const entry = close[i];
    const swingLow = ctx.hlLow != null ? ctx.hlLow : ctx.sweepLow;
    const stop = swingLow - inp.stopBuf * ctx.atr;
    if (!fin(stop) || stop >= entry) return null;
    const above = phArr.map((x) => high[x]).filter((h) => h > entry);
    let tp1 = null;
    if (fin(ctx.tp2) && ctx.tp2 > entry) tp1 = ctx.tp2;
    else if (above.length) tp1 = Math.min(...above);
    if (tp1 == null) return null;
    const rr = (tp1 - entry) / (entry - stop);
    if (rr < inp.minRR) return null;
    return { entryIdx: i, entryPx: entry, stop, tp1, tp1Done: false, rr,
      hlLow: ctx.hlLow, sweepLow: ctx.sweepLow, bosLevel: ctx.bosLevel };
  };

  for (let i = 0; i < n; i++) {
    const j = i - k;
    if (j >= 0) { if (pl[j]) plArr.push(j); if (ph[j]) phArr.push(j); }
    const boundary = i === b2007 || i === b2019;
    const entryAllowed = years[i] !== 2008 && years[i] !== 2020 && !boundary;

    if (active) {
      const c = close[i];
      let ex = null;
      if (fin(c)) {
        if (c < active.stop) ex = { idx: i, px: c, why: active.tp1Done ? 'EMA20' : 'STOP' };
        else {
          if (fin(active.tp1) && !active.tp1Done && c >= active.tp1) {
            active.tp1Done = true;
            active.stop = Math.max(active.stop, active.entryPx);
          }
          if (active.tp1Done && fin(ema20[i])) active.stop = Math.max(active.stop, ema20[i]);
          if (boundary) ex = { idx: i, px: c, why: 'YEAR_END' };
        }
      }
      if (ex) {
        trades.push({ ...active, exitIdx: ex.idx, exitPx: ex.px, exitWhy: ex.why });
        active = null;
        st = 0;
      }
      continue;
    }

    if (st === 0) {
      if (plArr.length >= 2 && phArr.length >= 2 && i - plArr[plArr.length - 1] <= inp.zoneAge) {
        const zl = low[plArr[plArr.length - 1]];
        const h1 = high[phArr[phArr.length - 1]], h2 = high[phArr[phArr.length - 2]];
        const l1 = low[plArr[plArr.length - 1]], l2 = low[plArr[plArr.length - 2]];
        const rng = high[i] - low[i];
        const wick = Math.min(open[i], close[i]) - low[i];
        if (h1 < h2 && l1 < l2 && rng > 0 && wick >= inp.wickFrac * rng
            && low[i] <= zl * (1 + inp.eqTol) && close[i] > zl) {
          ctx = { sweepIdx: i, sweepLow: low[i], zoneLow: zl, lhLevel: h1, hlLow: null,
            wedge: h1 < h2 && l1 < l2 && (h2 - h1) > (l2 - l1), atr: atr[i], tp2: majorHigh[i], bosLevel: null };
          st = 1;
          sweep[i] = 1;
        }
      }
    } else if (st === 1) {
      if (close[i] < ctx.sweepLow) st = 0;
      else if (plArr.length && plArr[plArr.length - 1] > ctx.sweepIdx && low[plArr[plArr.length - 1]] > ctx.sweepLow) {
        ctx.hlLow = low[plArr[plArr.length - 1]];
        st = 2;
        hlBar[i] = 1;
      }
    } else if (st === 2) {
      if (close[i] > ctx.lhLevel) {
        const body = Math.abs(close[i] - open[i]), rng = high[i] - low[i];
        if (rng > 0 && body >= inp.bosBody * rng && (ctx.hlLow != null || ctx.wedge)) {
          ctx.bosLevel = ctx.lhLevel;
          st = 3;
          bosBar[i] = 1;
          if (entryAllowed) {
            const t = tryEntry(i);
            if (t) { active = t; fresh[i] = 1; }
          }
        }
      }
    } else if (st === 3) {
      const baseLow = ctx.hlLow != null ? ctx.hlLow : ctx.sweepLow;
      if (close[i] < baseLow || i - ctx.sweepIdx > inp.retestMax + 60) st = 0;
    }
  }
  return { n, ema20, atr, majorHigh, sweep, hlBar, bosBar, fresh, trades, active };
}

export function bullRevFeatures(bars, inp) {
  const r = bullRevRun(bars, inp);
  return { n: r.n, ema20: r.ema20, atr: r.atr, majorHigh: r.majorHigh,
    sweep: r.sweep, hlBar: r.hlBar, bosBar: r.bosBar, fresh: r.fresh };
}

export function bullRevTrades(bars, feat, inp) {
  const r = bullRevRun(bars, inp);
  return { trades: r.trades, active: r.active };
}

export const bull_reversal = {
  id: 'bull_reversal',
  short: 'Bull Reversal',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'emaLen', title: 'EMA trend length', type: 'int', defval: 20, minval: 5, maxval: 200 },
    { key: 'atrLen', title: 'ATR length (stop buffer)', type: 'int', defval: 14, minval: 2, maxval: 100 },
    { key: 'pivotK', title: 'Swing pivot width (bars each side)', type: 'int', defval: 2, minval: 1, maxval: 10 },
    { key: 'zoneAge', title: 'Max demand-zone age (bars)', type: 'int', defval: 120, minval: 10, maxval: 500 },
    { key: 'eqTol', title: 'Equal-lows tolerance', type: 'float', defval: 0.003, minval: 0, maxval: 0.05, step: 0.001 },
    { key: 'wickFrac', title: 'Min rejection wick / range', type: 'float', defval: 0.5, minval: 0.1, maxval: 0.9, step: 0.05 },
    { key: 'bosBody', title: 'Min BOS candle body / range', type: 'float', defval: 0.6, minval: 0.1, maxval: 0.95, step: 0.05 },
    { key: 'stopBuf', title: 'Stop buffer below structure (ATR)', type: 'float', defval: 0.5, minval: 0.0, maxval: 3.0, step: 0.1 },
    { key: 'minRR', title: 'Minimum R:R to TP1', type: 'float', defval: 2.0, minval: 0.5, maxval: 10.0, step: 0.5 },
    { key: 'majorLookback', title: 'Major-high lookback for TP1 (bars)', type: 'int', defval: 120, minval: 20, maxval: 500 },
    { key: 'retestMax', title: 'Retest window after BOS (bars)', type: 'int', defval: 60, minval: 5, maxval: 250 },
  ],
  compute({ bars, n, inputs: inp }) {
    const run = bullRevRun(bars, inp);
    const o = output(n, inp);
    o.support(`EMA ${inp.emaLen}`, run.ema20, SUPPORTS.blue, 2);
    o.support(`${inp.majorLookback}-bar high (TP1)`, run.majorHigh, SUPPORTS.amber, 1);
    o.sub(`ATR ${inp.atrLen}`, run.atr, SUPPORTS.muted, 'line', 1);
    for (const tr of run.trades) {
      o.entry(tr.entryIdx, tr.entryPx, 'Fresh Breakout Entry');
      const label = tr.exitWhy === 'EMA20' ? 'Exit EMA20'
        : tr.exitWhy === 'YEAR_END' ? 'Year-end Exit' : 'Exit stop';
      o.exit(tr.exitIdx, tr.exitPx, label);
    }
    if (run.active) {
      o.entry(run.active.entryIdx, run.active.entryPx, 'Fresh Breakout Entry');
      o.hline(run.active.stop, `Stop ${px(run.active.stop)}`, o.exitC, 'dashed', 1);
    }
    return o.finish();
  },
};
