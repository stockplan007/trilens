// Watchlist indicator 20: AUCTION FLOW PRO [Kelly carter] (locked v3).
//
// Long-only auction-range breakout + retest on daily bars. This file is the single source of
// truth for the chart indicator: the same features and trade simulation drive the plots,
// entry/exit markers, target levels, alerts and the scanner-parity tests. Everything is causal:
// a decision on bar i only reads bars 0..i (a signal fills at the close of its own bar, exits
// start on the next bar). The EOD scanner uses the identical v3 rules from the bundle.

import {
  output, rollingMax, rollingMin, isNum, px,
  SUPPORTS, signalColorInputs,
} from './engine.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

/** EMA with alpha = 2/(len+1), min_periods=len (pandas ewm adjust=False, first value seeds). */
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

/** Wilder ATR: RMA of true range with alpha = 1/len, min_periods=len (pandas ewm adjust=False). */
function atrRMA(high, low, close, len) {
  const n = close.length, out = new Float64Array(n).fill(NaN);
  const L = Math.max(1, Math.round(len)), a = 1 / L;
  let prev = NaN, seen = 0;
  for (let i = 0; i < n; i++) {
    const h = high[i], l = low[i];
    let tr;
    if (i === 0) tr = h - l;
    else {
      const pc = close[i - 1];
      tr = Math.max(h - l, Math.abs(h - pc), Math.abs(l - pc));
    }
    if (!isNum(tr)) continue;
    prev = Number.isNaN(prev) ? tr : a * tr + (1 - a) * prev;
    seen++;
    if (seen >= L) out[i] = prev;
  }
  return out;
}

/** Rolling mean matching pandas rolling(len, min_periods=len).mean() (needs a full window). */
function rollingMean(src, len) {
  const n = src.length, out = new Float64Array(n).fill(NaN);
  const L = Math.max(1, Math.round(len));
  let sum = 0, bad = 0;
  for (let i = 0; i < n; i++) {
    const v = src[i];
    if (isNum(v)) sum += v; else bad++;
    if (i >= L) {
      const old = src[i - L];
      if (isNum(old)) sum -= old; else bad--;
    }
    if (i >= L - 1 && bad === 0) out[i] = sum / L;
  }
  return out;
}

/**
 * v3 features for one symbol's daily bars. Inputs are the resolved rule inputs; defaults equal the
 * Step 5 locked v3 parameters.
 */
export function auctionFlowFeatures(bars, inp) {
  const { open, high, low, close, volume } = bars;
  const n = bars.length;
  const o = new Float64Array(n), h = new Float64Array(n), l = new Float64Array(n), c = new Float64Array(n), v = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    o[i] = open[i]; h[i] = high[i]; l[i] = low[i]; c[i] = close[i]; v[i] = volume[i];
  }
  const ema21 = emaRecursive(c, inp.emaFast);
  const ema50 = emaRecursive(c, inp.emaMid);
  const ema200 = emaRecursive(c, inp.emaSlow);
  const atr = atrRMA(h, l, c, inp.atrLen);
  const atrAvg = rollingMean(atr, inp.atrAvgLen);
  const volMa = rollingMean(v, inp.volLen);
  const rawHigh = rollingMax(h, inp.rangeLookback);
  const rawLow = rollingMin(l, inp.rangeLookback);
  const priorHigh = new Float64Array(n).fill(NaN), priorLow = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) { priorHigh[i] = rawHigh[i - 1]; priorLow[i] = rawLow[i - 1]; }
  const rangeHeight = new Float64Array(n).fill(NaN);
  const body = new Float64Array(n), clv = new Float64Array(n);
  const trendBull = new Uint8Array(n), compressed = new Uint8Array(n), rangeOk = new Uint8Array(n), volOk = new Uint8Array(n);
  const longBreakout = new Uint8Array(n);
  const warm = Math.max(inp.emaSlow - 1, inp.rangeLookback, inp.atrLen + inp.atrAvgLen - 2);
  for (let i = 0; i < n; i++) {
    const hl = h[i] - l[i];
    body[i] = hl > 0 ? Math.abs(c[i] - o[i]) / hl : 0;
    clv[i] = hl > 0 ? (c[i] - l[i]) / hl : 0.5;
    if (fin(priorHigh[i]) && fin(priorLow[i])) rangeHeight[i] = priorHigh[i] - priorLow[i];
    trendBull[i] = ema21[i] > ema50[i] && ema50[i] > ema200[i] && c[i] > ema200[i] ? 1 : 0;
    compressed[i] = fin(atr[i]) && fin(atrAvg[i]) && atr[i] < inp.compressionFactor * atrAvg[i] ? 1 : 0;
    rangeOk[i] = fin(rangeHeight[i]) && fin(atr[i]) && rangeHeight[i] >= inp.minRangeAtrMult * atr[i] ? 1 : 0;
    volOk[i] = fin(volMa[i]) && v[i] > inp.volMult * volMa[i] ? 1 : 0;
    const finite = fin(ema21[i]) && fin(ema50[i]) && fin(ema200[i]) && fin(atr[i]) && fin(atrAvg[i]) && fin(volMa[i]) && fin(priorHigh[i]) && fin(priorLow[i]);
    const levelsOk = finite && i >= warm && rangeHeight[i] > 0;
    longBreakout[i] = levelsOk && trendBull[i] && compressed[i] && rangeOk[i] && volOk[i]
      && body[i] >= inp.minBodyPct && clv[i] >= inp.bullClosePos && c[i] > priorHigh[i] ? 1 : 0;
  }
  return {
    o, h, l, c, v, ema21, ema50, ema200, atr, atrAvg, volMa, priorHigh, priorLow,
    rangeHeight, body, clv, trendBull, longBreakout, warm, n,
  };
}

function checkExit(bars, i, tr, inp) {
  const o = bars.open[i], h = bars.high[i], c = bars.close[i];
  const held = i - tr.entryIdx;
  const ti = Math.min(Math.max(1, Math.round(inp.closingTp)), 3);
  const lvl = ti === 1 ? tr.tp1 : ti === 2 ? tr.tp2 : tr.tp3;
  if (o >= lvl || h >= lvl) return { idx: i, price: lvl, reason: `TP${ti}` };
  if (held >= inp.maxTradeBars) return { idx: i, price: c, reason: 'EXPIRED' };
  return null;
}

/**
 * Simulate one entry mode ('breakout' or 'retest') on one symbol's features, exactly as the EOD
 * scanner does (one active trade per mode; exits start on the bar after entry; TP checked before
 * the 20-bar expiry; retest pending cancels on a close below the range low or after the window).
 */
export function auctionFlowTrades(bars, feat, mode, inp) {
  const { open, high, low, close } = bars;
  const trades = [];
  let active = null, pending = null;
  const openTrade = (i, tradeMode) => {
    const entry = close[i], rh = feat.rangeHeight[i];
    return {
      mode: tradeMode, entryIdx: i, entryPrice: entry,
      rangeHigh: feat.priorHigh[i], rangeLow: feat.priorLow[i], rangeHeight: rh,
      tp1: entry + inp.tp1Mult * rh, tp2: entry + inp.tp2Mult * rh, tp3: entry + inp.tp3Mult * rh,
      atrEntry: feat.atr[i], breakoutIdx: i,
    };
  };
  for (let i = feat.warm; i < feat.n; i++) {
    if (active) {
      const ex = checkExit(bars, i, active, inp);
      if (ex) {
        trades.push({ ...active, exitIdx: ex.idx, exitPrice: ex.price, exitReason: ex.reason, barsHeld: ex.idx - active.entryIdx });
        active = null;
      }
    }
    if (active) continue;
    if (mode === 'retest' && pending) {
      if (i - pending.bar > inp.retestWindow) pending = null;
      else {
        const invalid = close[i] < pending.rangeLow;
        const confirm = !invalid && low[i] <= pending.boundary && close[i] > pending.boundary
          && feat.trendBull[i] && close[i] > open[i] && feat.body[i] >= inp.retestMinBodyPct && feat.clv[i] >= inp.retestBullMinClv;
        if (invalid) pending = null;
        else if (confirm) {
          active = {
            mode: 'RETEST', entryIdx: i, entryPrice: close[i],
            rangeHigh: pending.rangeHigh, rangeLow: pending.rangeLow, rangeHeight: pending.rangeHeight,
            tp1: close[i] + inp.tp1Mult * pending.rangeHeight,
            tp2: close[i] + inp.tp2Mult * pending.rangeHeight,
            tp3: close[i] + inp.tp3Mult * pending.rangeHeight,
            atrEntry: feat.atr[i], breakoutIdx: pending.breakoutIdx,
          };
          pending = null;
          continue;
        }
      }
    }
    if (feat.longBreakout[i]) {
      if (mode === 'breakout') active = openTrade(i, 'BREAKOUT');
      else if (!pending) {
        pending = {
          bar: i, breakoutIdx: i, boundary: feat.priorHigh[i],
          rangeHigh: feat.priorHigh[i], rangeLow: feat.priorLow[i], rangeHeight: feat.rangeHeight[i],
        };
      }
    }
  }
  return { trades, active, pending };
}

export const auction_flow = {
  id: 'auction_flow',
  short: 'Auction Flow',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'mode', title: 'Entry mode', type: 'string', defval: 'Both', options: ['Both', 'Breakout', 'Retest'] },
    { key: 'emaFast', title: 'Fast EMA length', type: 'int', defval: 21, minval: 2, maxval: 100 },
    { key: 'emaMid', title: 'Mid EMA length', type: 'int', defval: 50, minval: 3, maxval: 200 },
    { key: 'emaSlow', title: 'Slow EMA length', type: 'int', defval: 200, minval: 10, maxval: 400 },
    { key: 'rangeLookback', title: 'Auction range lookback (prior bars)', type: 'int', defval: 20, minval: 5, maxval: 120 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'atrAvgLen', title: 'ATR average length', type: 'int', defval: 20, minval: 2, maxval: 100 },
    { key: 'compressionFactor', title: 'Compression (ATR below avg x)', type: 'float', defval: 1.0, minval: 0.1, maxval: 3, step: 0.05 },
    { key: 'minRangeAtrMult', title: 'Min range height (ATR x)', type: 'float', defval: 0.5, minval: 0, maxval: 5, step: 0.1 },
    { key: 'minBodyPct', title: 'Breakout min body %', type: 'float', defval: 0.6, minval: 0, maxval: 1, step: 0.01 },
    { key: 'bullClosePos', title: 'Breakout min close location', type: 'float', defval: 0.75, minval: 0, maxval: 1, step: 0.01 },
    { key: 'volLen', title: 'Volume average length', type: 'int', defval: 20, minval: 2, maxval: 100 },
    { key: 'volMult', title: 'Volume confirmation (x avg)', type: 'float', defval: 1.2, minval: 0, maxval: 5, step: 0.1 },
    { key: 'retestWindow', title: 'Retest window (bars)', type: 'int', defval: 10, minval: 1, maxval: 60 },
    { key: 'retestMinBodyPct', title: 'Retest min body %', type: 'float', defval: 0.5, minval: 0, maxval: 1, step: 0.01 },
    { key: 'retestBullMinClv', title: 'Retest min close location', type: 'float', defval: 0.5, minval: 0, maxval: 1, step: 0.01 },
    { key: 'tp1Mult', title: 'TP1 (range heights)', type: 'float', defval: 0.5, minval: 0.1, maxval: 5, step: 0.05 },
    { key: 'tp2Mult', title: 'TP2 (range heights)', type: 'float', defval: 1.0, minval: 0.1, maxval: 5, step: 0.05 },
    { key: 'tp3Mult', title: 'TP3 (range heights)', type: 'float', defval: 1.5, minval: 0.1, maxval: 5, step: 0.05 },
    { key: 'closingTp', title: 'Closing target (1, 2 or 3)', type: 'int', defval: 2, minval: 1, maxval: 3 },
    { key: 'maxTradeBars', title: 'Max bars in trade (expiry)', type: 'int', defval: 20, minval: 1, maxval: 100 },
  ],
  compute({ bars, n, inputs: inp }) {
    const feat = auctionFlowFeatures(bars, inp);
    const o = output(n, inp);
    o.support(`EMA ${inp.emaFast}`, feat.ema21, SUPPORTS.blue, 1);
    o.support(`EMA ${inp.emaMid}`, feat.ema50, SUPPORTS.purple, 2);
    o.support(`EMA ${inp.emaSlow}`, feat.ema200, SUPPORTS.muted, 2);
    o.support(`${inp.rangeLookback}-bar auction high`, feat.priorHigh, SUPPORTS.amber, 1);
    o.support(`${inp.rangeLookback}-bar auction low`, feat.priorLow, SUPPORTS.amber, 1);
    o.sub(`ATR ${inp.atrLen}`, feat.atr, SUPPORTS.amber, 'line', 1);
    o.sub(`ATR average ${inp.atrAvgLen}`, feat.atrAvg, SUPPORTS.blue, 'line', 1);
    o.sub('Volume', bars.volume, SUPPORTS.muted, 'histogram');
    o.sub(`Volume average ${inp.volLen}`, feat.volMa, SUPPORTS.amber, 'line', 1);

    const modes = inp.mode === 'Both' ? ['breakout', 'retest'] : [inp.mode === 'Breakout' ? 'breakout' : 'retest'];
    const tag = { breakout: 'Breakout', retest: 'Retest' };
    for (const mode of modes) {
      const T = tag[mode];
      const res = auctionFlowTrades(bars, feat, mode, inp);
      for (const tr of res.trades) {
        o.entry(tr.entryIdx, tr.entryPrice, `${T} Entry`);
        const why = tr.exitReason === 'EXPIRED' ? 'Expiry' : `Exit ${tr.exitReason}`;
        o.exit(tr.exitIdx, tr.exitPrice, `${T} ${why}`);
      }
      if (res.active) {
        const a = res.active;
        o.entry(a.entryIdx, a.entryPrice, `${T} Entry`);
        o.hline(a.tp1, `${T} TP1 ${px(a.tp1)}`, o.targetC, 'dotted', 1);
        o.hline(a.tp2, `${T} TP2 exit ${px(a.tp2)}`, o.targetC, 'dashed', 2);
        o.hline(a.tp3, `${T} TP3 ${px(a.tp3)}`, o.targetC, 'dotted', 1);
      }
      // Release / range levels of a retest that is still waiting are supporting dotted lines.
      if (mode === 'retest' && res.pending) {
        o.hline(res.pending.boundary, `${T} pending boundary ${px(res.pending.boundary)}`, SUPPORTS.amber, 'dotted', 1);
        o.hline(res.pending.rangeLow, `${T} pending range low ${px(res.pending.rangeLow)}`, SUPPORTS.blue, 'dotted', 1);
      }
    }
    return o.finish();
  },
};
