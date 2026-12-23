// Watchlist indicator 19: RS Swing Trading: EOD Checklist & Screeners (locked v2).
//
// Daily EOD trend/strength/liquidity screen plus a fresh 20-bar breakout trigger. The chart
// indicator, the automatic watchlist and the scanner-parity tests share these exact rules.
// Decisions on bar i only read bars 0..i (entries fill at the signal-bar close for marking;
// the backtest applies 0.05% slippage per side). Exits are evaluated on daily closes:
// close < entry close x 0.92 (-8% hard stop) or close < EMA50. No profit target, no intrabar stop.

import {
  output, sma, rollingMax, rollingMin, isNum, px,
  SUPPORTS, signalColorInputs,
} from './engine.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** EMA with equity alpha = 2/(len+1), min_periods=len (pandas ewm adjust=False). */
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

function cleanRolling(src, len, fn, minBars) {
  const n = src.length, raw = fn(src, len), out = new Float64Array(n).fill(NaN);
  for (let i = Math.max(0, minBars - 1); i < n; i++) out[i] = raw[i];
  return out;
}

/**
 * v2 features for one symbol's daily bars. Every array is causal and matches the locked
 * Step 4/5 definitions (and pipeline/build_technical.py `_rs_swing_latest`).
 */
export function rsSwingFeatures(bars, inp) {
  const { high, low, close, volume } = bars;
  const n = bars.length;
  const ema50 = emaRecursive(close, inp.emaLen);
  const s150 = sma(close, inp.smaShort);
  const s200 = sma(close, inp.smaLong);
  const s200Prev = new Float64Array(n).fill(NaN);
  const lb = Math.max(1, Math.round(inp.smaRiseLookback));
  for (let i = lb; i < n; i++) s200Prev[i] = s200[i - lb];
  const hi = cleanRolling(high, inp.rangeLookback, rollingMax, inp.rangeLookback);
  const lo = cleanRolling(low, inp.rangeLookback, rollingMin, inp.rangeLookback);
  const vol20 = sma(volume, inp.liqLen);
  const v50 = sma(volume, inp.volLen);
  const rawPivot = cleanRolling(high, inp.pivotLookback, rollingMax, inp.pivotLookback);
  const pivot = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) pivot[i] = rawPivot[i - 1];

  const screen = new Uint8Array(n), breakout = new Uint8Array(n), fresh = new Uint8Array(n);
  const upperHalf = new Uint8Array(n);
  let prevBrk = 0;
  for (let i = 0; i < n; i++) {
    const c = close[i], h = high[i], l = low[i], v = volume[i];
    const liq = inp.market === 'India'
      ? fin(vol20[i]) && fin(c) && vol20[i] * c > inp.inMinTurnover
      : fin(vol20[i]) && fin(c) && vol20[i] >= inp.usMinVol && c > inp.usMinClose;
    const ok = fin(c) && fin(ema50[i]) && fin(s150[i]) && fin(s200[i]) && fin(s200Prev[i])
      && fin(hi[i]) && fin(lo[i]) && liq
      && c > ema50[i] && c > s150[i] && c > s200[i] && s200[i] > s200Prev[i]
      && c >= inp.lowMult * lo[i] && c >= inp.highMult * hi[i];
    screen[i] = ok ? 1 : 0;
    upperHalf[i] = fin(c) && fin(h) && fin(l) && c >= l + inp.closeRangePos * (h - l) ? 1 : 0;
    // Locked Step 4 fresh rule: screen passes on the signal bar, breakout geometry is true
    // here and was false on the prior bar (prior-bar geometry is tested before the screen).
    const rawBrk = fin(c) && fin(h) && fin(l) && fin(pivot[i]) && fin(v) && fin(v50[i])
      && c > pivot[i] && v > inp.volMult * v50[i] && upperHalf[i] && c <= inp.maxPivotStretch * pivot[i];
    const brk = ok && rawBrk;
    breakout[i] = brk ? 1 : 0;
    fresh[i] = ok && rawBrk && !prevBrk ? 1 : 0;
    prevBrk = rawBrk ? 1 : 0;
  }
  return { n, ema50, s150, s200, s200Prev, hi, lo, vol20, v50, pivot, upperHalf, screen, breakout, fresh };
}

const yearOf = (t) => new Date(t * 1000).getUTCFullYear();

/**
 * Simulate the locked single-symbol state machine on daily bars: one position per symbol,
 * fresh breakout entries only, exits on the first close below the -8% entry stop or EMA50
 * (stop checked first, like the Step 4 engine). 2008 and 2020 entries are skipped and open
 * trades are force-closed at the last bar of 2007 / 2019.
 */
export function rsSwingTrades(bars, feat, inp) {
  const n = bars.length, close = bars.close, time = bars.time;
  let b2007 = -1, b2019 = -1;
  for (let i = 0; i < n; i++) {
    const y = yearOf(time[i]);
    if (y <= 2007) b2007 = i;
    if (y <= 2019) b2019 = i;
  }
  const boundaryAt = (i) => i === b2007 || i === b2019;
  const trades = [];
  let active = null, lastExit = -1;
  for (let i = 0; i < n; i++) {
    if (active) {
      const c = close[i];
      let ex = null;
      if (fin(c)) {
        if (c < active.stop) ex = { idx: i, price: c, reason: 'STOP' };
        else if (fin(feat.ema50[i]) && c < feat.ema50[i]) ex = { idx: i, price: c, reason: 'EMA50' };
        else if (boundaryAt(i)) ex = { idx: i, price: c, reason: 'YEAR_END' };
      }
      if (ex) {
        trades.push({ ...active, exitIdx: ex.idx, exitPrice: ex.price, exitReason: ex.reason });
        active = null;
        lastExit = i;
      } else continue;
    }
    if (i <= lastExit || !feat.fresh[i]) continue;
    const y = yearOf(time[i]);
    if (y === 2008 || y === 2020) continue;
    if (boundaryAt(i)) continue;
    if (!fin(close[i])) continue;
    active = { entryIdx: i, entryPrice: close[i], stop: close[i] * (1 - inp.stopPct) };
  }
  return { trades, active };
}

export const rs_swing = {
  id: 'rs_swing',
  short: 'RS Swing',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'market', title: 'Market liquidity rule', type: 'string', defval: 'US', options: ['US', 'India'] },
    { key: 'emaLen', title: 'EMA trend length', type: 'int', defval: 50, minval: 5, maxval: 200 },
    { key: 'smaShort', title: 'Short SMA length', type: 'int', defval: 150, minval: 20, maxval: 300 },
    { key: 'smaLong', title: 'Long SMA length', type: 'int', defval: 200, minval: 20, maxval: 400 },
    { key: 'smaRiseLookback', title: 'SMA200 rising lookback (bars)', type: 'int', defval: 22, minval: 1, maxval: 100 },
    { key: 'rangeLookback', title: '52-week range lookback (bars)', type: 'int', defval: 252, minval: 20, maxval: 300 },
    { key: 'lowMult', title: 'Min close vs 52-week low (x)', type: 'float', defval: 1.30, minval: 1.0, maxval: 3.0, step: 0.01 },
    { key: 'highMult', title: 'Min close vs 52-week high (x)', type: 'float', defval: 0.75, minval: 0.1, maxval: 1.0, step: 0.01 },
    { key: 'pivotLookback', title: 'Breakout pivot lookback (bars)', type: 'int', defval: 20, minval: 2, maxval: 100 },
    { key: 'volMult', title: 'Breakout volume multiple (x SMA50)', type: 'float', defval: 1.5, minval: 0.5, maxval: 5.0, step: 0.1 },
    { key: 'volLen', title: 'Breakout volume SMA length', type: 'int', defval: 50, minval: 2, maxval: 200 },
    { key: 'closeRangePos', title: 'Min close location in daily range', type: 'float', defval: 0.5, minval: 0, maxval: 1, step: 0.05 },
    { key: 'maxPivotStretch', title: 'Max close above pivot (x)', type: 'float', defval: 1.05, minval: 1.0, maxval: 1.5, step: 0.01 },
    { key: 'liqLen', title: 'Liquidity volume SMA length', type: 'int', defval: 20, minval: 2, maxval: 100 },
    { key: 'usMinVol', title: 'US min 20-day average volume', type: 'float', defval: 500000, minval: 0, maxval: 100000000, step: 10000 },
    { key: 'usMinClose', title: 'US min close', type: 'float', defval: 10, minval: 0, maxval: 1000, step: 0.5 },
    { key: 'inMinTurnover', title: 'India min 20-day average turnover', type: 'float', defval: 100000000, minval: 0, maxval: 10000000000, step: 10000000 },
    { key: 'stopPct', title: 'Hard stop below entry close', type: 'float', defval: 0.08, minval: 0.01, maxval: 0.5, step: 0.01 },
  ],
  compute({ bars, n, inputs: inp }) {
    const feat = rsSwingFeatures(bars, inp);
    const o = output(n, inp);
    o.support(`EMA ${inp.emaLen}`, feat.ema50, SUPPORTS.blue, 2);
    o.support(`SMA ${inp.smaShort}`, feat.s150, SUPPORTS.purple, 1);
    o.support(`SMA ${inp.smaLong}`, feat.s200, SUPPORTS.muted, 2);
    o.support(`${inp.pivotLookback}-bar pivot high`, feat.pivot, SUPPORTS.amber, 1);
    o.support(`${inp.rangeLookback}-bar low`, feat.lo, SUPPORTS.blue, 1);
    o.support(`${inp.rangeLookback}-bar high`, feat.hi, SUPPORTS.amber, 1);
    o.sub('Volume', bars.volume, SUPPORTS.muted, 'histogram');
    o.sub(`Liquidity volume SMA ${inp.liqLen}`, feat.vol20, SUPPORTS.blue, 'line', 1);
    o.sub(`Breakout volume SMA ${inp.volLen}`, feat.v50, SUPPORTS.amber, 'line', 1);

    const { trades, active } = rsSwingTrades(bars, feat, inp);
    for (const tr of trades) {
      o.entry(tr.entryIdx, tr.entryPrice, 'Fresh Breakout Entry');
      const label = tr.exitReason === 'STOP' ? 'Exit -8% stop'
        : tr.exitReason === 'EMA50' ? 'Exit EMA50' : 'Year-end Exit';
      o.exit(tr.exitIdx, tr.exitPrice, label);
    }
    if (active) {
      o.entry(active.entryIdx, active.entryPrice, 'Fresh Breakout Entry');
      o.hline(active.stop, `Hard stop -${Math.round(inp.stopPct * 100)}% ${px(active.stop)}`, o.exitC, 'dashed', 1);
    }
    return o.finish();
  },
};
