// Watchlist indicators 14-17: Base + Breakout, MTF Trend, Logic 3 DBE, Double-Bottom Pyramid.

import {
  output, sma, ema, atr, rsi, rollingMax, rollingMin, aggregate, mapCompleted, pivotList,
  SUPPORTS, signalColorInputs,
} from './engine.js';
import { contextSeries } from './rules3.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : NaN);
function weeklyBaseEvents(bars, { baseWeeks, maxWidthPct }) {
  const w = aggregate(bars, 'W');
  const baseHi = rollingMax(w.high, baseWeeks), baseLo = rollingMin(w.low, baseWeeks);
  const events = [];
  // Completed weeks only: a weekly breakout becomes known on the next chart bar after that week.
  for (let j = baseWeeks; j + 1 < w.length; j++) {
    const hi = baseHi[j - 1], lo = baseLo[j - 1];
    if (!fin(hi) || !fin(lo) || !(lo > 0)) continue;
    const width = (hi - lo) / lo * 100;
    if (width > maxWidthPct) continue;
    if (w.close[j] > hi && w.close[j] > w.open[j]) events.push({ j, breakBar: w.lastIdx[j], i: w.lastIdx[j] + 1, breakClose: w.close[j], level: hi, low: lo, width });
  }
  return { w, wHi: baseHi, wLo: baseLo, events };
}

// ================================================================== 14 Base + breakout scanner
export const basebreakout = {
  id: 'basebreakout',
  short: 'Base Breakout',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'baseWeeks', title: 'Base window (weeks)', type: 'int', defval: 26, minval: 4, maxval: 60 },
    { key: 'maxBaseWidthPct', title: 'Max base width %', type: 'float', defval: 30, minval: 5, maxval: 80, step: 1 },
    { key: 'freshBars', title: 'Fresh context window (bars)', type: 'int', defval: 10, minval: 1, maxval: 30 },
    { key: 'rangeLookback', title: 'Context range lookback (bars)', type: 'int', defval: 300, minval: 30, maxval: 600 },
    { key: 'rr', title: 'Target (R)', type: 'float', defval: 2.0, minval: 0.2, maxval: 20, step: 0.1 },
    
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const { w, wHi, wLo, events } = weeklyBaseEvents(bars, { baseWeeks: inp.baseWeeks, maxWidthPct: inp.maxBaseWidthPct });
    const cs = contextSeries(bars, { rangeLookback: inp.rangeLookback, swingLen: 3 });
    const o = output(n, inp);
    o.support(`${inp.baseWeeks}-week base high`, mapCompleted(w, wHi, n), SUPPORTS.amber, 1);
    o.support(`${inp.baseWeeks}-week base low`, mapCompleted(w, wLo, n), SUPPORTS.blue, 1);
    o.sub('Weekly volume', mapCompleted(w, w.volume, n), SUPPORTS.muted, 'histogram');

    let lastExit = -1, active = null, inPos = false, stop = 0, target = 0;
    for (const e of events) {
      if (e.i <= lastExit) continue;
      // context gate must be fresh at (or right after) the weekly breakout
      let k0 = -1;
      for (let k = e.i; k <= Math.min(n - 1, e.i + inp.freshBars); k++) {
        const tag = cs.tags[k] || '';
        if ((tag === 'NEW_ATH_BREAKOUT' || tag === 'DOWNTREND_BREAK') && close[k] > e.level) { k0 = k; break; }
      }
      if (k0 < 0) continue;
      const entry = close[k0], risk = entry - e.low;
      if (!(risk > 0) || risk / entry * 100 > 25) continue;
      stop = e.low; target = entry + inp.rr * risk;
      o.entry(k0, entry, 'Base Breakout');
      let exitIdx = -1;
      for (let m = k0 + 1; m < n; m++) {
        if (low[m] <= stop) { o.exit(m, stop, 'Stop'); exitIdx = m; break; }
        if (high[m] >= target) { o.target(m, target, 'Target'); exitIdx = m; break; }
      }
      if (exitIdx >= 0) { lastExit = exitIdx; active = null; }
      else { lastExit = n; active = { e, entry, stop, target }; inPos = true; }
    }
    if (inPos && active) {
      o.hline(active.stop, 'Stop (zone low)', o.exitC, 'dashed', 1);
      o.hline(active.target, 'Target', o.targetC, 'dashed', 1);
      o.hline(active.e.level, 'Zone high', o.targetC, 'dotted', 1);
    } else if (events.length) {
      const e = events[events.length - 1];
      o.hline(e.level, 'Zone high', SUPPORTS.amber, 'dotted', 1);
      o.hline(e.low, 'Zone low', SUPPORTS.blue, 'dotted', 1);
    }
    return o.finish();
  },
};

// ================================================================== 15 MTF Trend Strategy
export const mtf = {
  id: 'mtf',
  short: 'MTF Trend',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'monthlyMonths', title: 'Monthly breakout lookback (months)', type: 'int', defval: 12, minval: 3, maxval: 36 },
    { key: 'monthlyFreshMonths', title: 'Monthly breakout fresh (months)', type: 'int', defval: 3, minval: 1, maxval: 12 },
    { key: 'weeklySma', title: 'Weekly SMA length', type: 'int', defval: 20, minval: 5, maxval: 60 },
    { key: 'rsiLen', title: 'Weekly RSI length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'rsiMin', title: 'Weekly RSI minimum', type: 'float', defval: 50, minval: 0, maxval: 100, step: 1 },
    { key: 'swingWeeks', title: 'Fib swing lookback (weeks)', type: 'int', defval: 26, minval: 5, maxval: 60 },
    { key: 'fibLow', title: 'Fib pullback low', type: 'float', defval: 0.5, minval: 0.1, maxval: 0.9, step: 0.01 },
    { key: 'fibHigh', title: 'Fib pullback high', type: 'float', defval: 0.618, minval: 0.1, maxval: 1.0, step: 0.01 },
    { key: 'plan', title: 'Trade plan', type: 'string', defval: 'A', options: ['A', 'B'] },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'stopBMult', title: 'Plan B stop (ATR)', type: 'float', defval: 2.0, minval: 0.5, maxval: 6, step: 0.1 },
    { key: 'rrA', title: 'Plan A target (R)', type: 'float', defval: 3.0, minval: 0.5, maxval: 20, step: 0.1 },
    { key: 'rrB', title: 'Plan B target (R)', type: 'float', defval: 2.0, minval: 0.5, maxval: 20, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const m = aggregate(bars, 'M'), w = aggregate(bars, 'W');
    // monthly 12-month high breakout, fresh within monthlyFreshMonths
    const mHi = rollingMax(m.high, inp.monthlyMonths);
    const mBreak = new Float64Array(m.length);
    for (let j = 1; j < m.length; j++) {
      if (fin(mHi[j - 1]) && m.close[j] > mHi[j - 1] && m.close[j] > m.open[j]) mBreak[j] = 1;
    }
    // carry "last breakout within N months" flag onto later months
    const mFresh = new Float64Array(m.length);
    let lastBreakJ = -1;
    for (let j = 0; j < m.length; j++) { if (mBreak[j]) lastBreakJ = j; if (lastBreakJ >= 0 && j - lastBreakJ <= inp.monthlyFreshMonths) mFresh[j] = 1; }
    const mFreshD = mapCompleted(m, mFresh, n);
    const mHiD = mapCompleted(m, mHi, n);
    // weekly
    const wSma = sma(w.close, inp.weeklySma), wRsi = rsi(w.close, inp.rsiLen);
    const wSwingHi = rollingMax(w.high, inp.swingWeeks), wSwingLo = rollingMin(w.low, inp.swingWeeks);
    const wValid = new Float64Array(w.length);
    for (let j = 1; j < w.length; j++) {
      if (!fin(wSma[j]) || !fin(wSma[j - 1]) || !fin(wRsi[j]) || !fin(wSwingHi[j]) || !fin(wSwingLo[j])) continue;
      const range = wSwingHi[j] - wSwingLo[j];
      if (!(range > 0)) continue;
      const retr = (wSwingHi[j] - w.low[j]) / range;
      if (wSma[j] > wSma[j - 1] && w.close[j] > wSma[j] && wRsi[j] > inp.rsiMin && w.close[j] > w.open[j]
        && retr >= inp.fibLow && retr <= inp.fibHigh) wValid[j] = 1;
    }
    const wValidD = mapCompleted(w, wValid, n);
    const wSmaD = mapCompleted(w, wSma, n);
    const wHiD = mapCompleted(w, wSwingHi, n), wLoD = mapCompleted(w, wSwingLo, n);
    const wRsiD = mapCompleted(w, wRsi, n);
    const a = atr(bars, inp.atrLen);
    const piv = pivotList(bars, 3, 3);
    const o = output(n, inp);
    o.support(`${inp.weeklySma}-week SMA`, wSmaD, SUPPORTS.blue, 2);
    o.support(`${inp.swingWeeks}-week swing high`, wHiD, SUPPORTS.muted, 1);
    o.support(`${inp.swingWeeks}-week swing low`, wLoD, SUPPORTS.muted, 1);
    o.support(`${inp.monthlyMonths}-month high`, mHiD, SUPPORTS.amber, 1);
    o.sub(`Weekly RSI ${inp.rsiLen}`, wRsiD, SUPPORTS.purple);

    const confirmed = [];
    let ptr = 0, inPos = false, entry = 0, stop = 0, target = 0;
    for (let i = 4; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        continue;
      }
      const ls = confirmed.filter((p) => p.type === 'L' && p.i >= i - 120).slice(-2);
      const hs = confirmed.filter((p) => p.type === 'H' && p.i >= i - 120);
      const lastH = hs.length ? hs[hs.length - 1] : null;
      const higherLow = ls.length >= 2 && ls[1].price > ls[0].price;
      const dailyTrigger = higherLow && lastH && close[i] > lastH.price && close[i] > open[i];
      if (mFreshD[i] !== 1 || wValidD[i] !== 1 || !dailyTrigger || !fin(a[i])) continue;
      entry = close[i];
      if (inp.plan === 'A') {
        stop = Math.min(low[i], low[i - 1] || low[i], low[i - 2] || low[i]);
        const risk = entry - stop;
        if (!(risk > 0)) continue;
        target = entry + inp.rrA * risk;
        o.entry(i, entry, 'MTF Plan A');
      } else {
        stop = entry - inp.stopBMult * a[i];
        const risk = entry - stop;
        if (!(risk > 0)) continue;
        target = entry + inp.rrB * risk;
        o.entry(i, entry, 'MTF Plan B');
      }
      inPos = true;
    }
    if (inPos) {
      o.hline(stop, 'Stop (Plan ' + inp.plan + ')', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 16 Logic 3 DBE
export const dbe = {
  id: 'dbe',
  short: 'Logic 3 DBE',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'emaFast', title: 'Fast EMA length', type: 'int', defval: 5, minval: 2, maxval: 30 },
    { key: 'emaSlow', title: 'Slow EMA length', type: 'int', defval: 20, minval: 3, maxval: 100 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'downtrendPct', title: 'Prior downtrend %', type: 'float', defval: 10, minval: 1, maxval: 50, step: 0.5 },
    { key: 'downtrendLook', title: 'Downtrend lookback (bars)', type: 'int', defval: 30, minval: 5, maxval: 120 },
    { key: 'minBottomGap', title: 'Double bottom min gap (bars)', type: 'int', defval: 1, minval: 1, maxval: 10 },
    { key: 'maxBottomGap', title: 'Double bottom max gap (bars)', type: 'int', defval: 9, minval: 1, maxval: 20 },
    { key: 'bottomTolAtr', title: 'Double bottom tolerance (ATR)', type: 'float', defval: 0.5, minval: 0.05, maxval: 3, step: 0.05 },
    { key: 'volLen', title: 'Volume average length', type: 'int', defval: 20, minval: 3, maxval: 100 },
    { key: 'requireVolume', title: 'Require volume on engulfing bar', type: 'bool', defval: true },
    { key: 'armedBars', title: 'Armed buy-stop lifetime (bars)', type: 'int', defval: 8, minval: 1, maxval: 30 },
    { key: 'rr', title: 'Target (R)', type: 'float', defval: 1.5, minval: 0.2, maxval: 20, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close, volume } = bars;
    const eF = ema(close, inp.emaFast), eS = ema(close, inp.emaSlow);
    const a = atr(bars, inp.atrLen), vAvg = sma(volume, inp.volLen);
    const prevHighClose = rollingMax(close, inp.downtrendLook);
    const piv = pivotList(bars, 2, 2);
    const o = output(n, inp);
    o.support(`EMA ${inp.emaFast}`, eF, SUPPORTS.blue, 1);
    o.support(`EMA ${inp.emaSlow}`, eS, SUPPORTS.purple, 2);
    o.sub('Volume', volume, SUPPORTS.muted, 'histogram');
    o.sub('Volume average', vAvg, SUPPORTS.amber, 'line', 1);

    const confirmed = [];
    let ptr = 0, armed = null, inPos = false, entry = 0, stop = 0, target = 0;
    for (let i = 3; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        continue;
      }
      if (armed) {
        if (i - armed.i > inp.armedBars || close[i] < armed.bottom || low[i] < armed.bottom * 0.995) { armed = null; }
        else if (high[i] > armed.engulfHigh) {
          entry = Math.max(armed.engulfHigh, open[i] > armed.engulfHigh && open[i] < armed.engulfHigh * 1.03 ? open[i] : armed.engulfHigh);
          stop = armed.bottom;
          const risk = entry - stop;
          if (risk > 0) {
            inPos = true; target = entry + inp.rr * risk;
            o.entry(i, entry, 'DBE Entry'); armed = null;
          } else armed = null;
        }
      }
      if (inPos || armed) continue;
      if (!fin(a[i]) || !fin(vAvg[i]) || !fin(eF[i]) || !fin(eS[i]) || i < 2) continue;
      // 1) prior big downtrend
      const down = fin(prevHighClose[i - 1]) && prevHighClose[i - 1] >= close[i] * (1 + inp.downtrendPct / 100);
      if (!down) continue;
      // 2) double bottom: last two confirmed swing lows, 1-9 bars apart and within 0.5 ATR
      const lows = confirmed.filter((p) => p.type === 'L' && p.i >= i - 40 && p.confirm <= i);
      if (lows.length < 2) continue;
      const p2 = lows[lows.length - 1], p1 = lows[lows.length - 2];
      const gap = p2.i - p1.i;
      if (gap < inp.minBottomGap || gap > inp.maxBottomGap) continue;
      if (Math.abs(p1.price - p2.price) > inp.bottomTolAtr * a[i]) continue;
      // 3) bullish engulfing bar
      const engulf = close[i] > open[i] && close[i - 1] < open[i - 1] && open[i] <= close[i - 1] && close[i] >= open[i - 1];
      if (!engulf) continue;
      if (inp.requireVolume && volume[i] < vAvg[i]) continue;
      // 4) EMA fast above slow, and crossing/recently crossed on this bar
      const emaOK = eF[i] > eS[i] && (eF[i - 1] <= eS[i - 1] || eF[i - 2] <= eS[i - 2]);
      if (!emaOK) continue;
      armed = { i, engulfHigh: high[i], bottom: Math.min(p1.price, p2.price), low: low[i] };
      o.watch(i, close[i], 'Armed');
    }
    if (inPos) {
      o.hline(stop, 'Stop (double bottom)', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    } else if (armed) {
      o.hline(armed.engulfHigh, 'Buy-stop (engulf high)', o.targetC, 'dotted', 1);
      o.hline(armed.bottom, 'Stop (double bottom)', o.exitC, 'dotted', 1);
    }
    return o.finish();
  },
};

// ================================================================== 17 Double-bottom pyramid scanner
export const dbpyramid = {
  id: 'dbpyramid',
  short: 'DB Pyramid',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'rsiLen', title: 'RSI length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'rsiDivMin', title: 'Minimum RSI divergence', type: 'float', defval: 2, minval: 0.1, maxval: 30, step: 0.5 },
    { key: 'emaLen', title: 'Reclaim EMA length', type: 'int', defval: 20, minval: 3, maxval: 100 },
    { key: 'pairLookback', title: 'Bottom pair lookback (bars)', type: 'int', defval: 90, minval: 10, maxval: 300 },
    { key: 'stopBufferPct', title: 'Stop below bottom %', type: 'float', defval: 1.0, minval: 0, maxval: 10, step: 0.1 },
    { key: 'retestTolPct', title: 'Retest tolerance %', type: 'float', defval: 1.0, minval: 0.1, maxval: 5, step: 0.1 },
    { key: 'fallbackRR', title: 'Fallback target (R)', type: 'float', defval: 2.0, minval: 0.2, maxval: 20, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const r = rsi(close, inp.rsiLen), e20 = ema(close, inp.emaLen);
    const piv = pivotList(bars, 2, 2);
    const o = output(n, inp);
    o.support(`EMA ${inp.emaLen}`, e20, SUPPORTS.blue, 2);
    const tl = new Float64Array(n).fill(NaN);
    o.support('Trendline (bottoms)', tl, SUPPORTS.amber, 1);
    o.sub(`RSI ${inp.rsiLen}`, r, SUPPORTS.purple);

    const confirmed = [];
    let ptr = 0, setup = null, skipPair = -1, watchPair = -1;
    let inPos = false, avgEntry = 0, stop = 0, target = 0, qty = 0;
    const addEntry = (i, price, label, weight) => {
      if (!inPos) { inPos = true; qty = 0; avgEntry = 0; }
      avgEntry = (avgEntry * qty + price * weight) / (qty + weight); qty += weight;
      o.entry(i, price, label);
    };
    for (let i = 3; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      if (setup) {
        tl[i] = setup.trendAt(i);
        const bad = low[i] < setup.bottomLow * 0.985 || i - setup.start > 80;
        if (bad && !inPos) { setup = null; continue; }
        if (inPos) {
          if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; setup = null; continue; }
          if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; setup = null; continue; }
        }
        // entry 1: EMA reclaim (25%)
        if (setup.e1 < 0) {
          if (fin(e20[i]) && fin(e20[i - 1]) && close[i] > e20[i] && close[i - 1] <= e20[i - 1]) {
            setup.e1 = i; addEntry(i, close[i], 'E1 25%', 25);
          }
        } else if (setup.e2 < 0) {
          if (close[i] > setup.baseHigh) { setup.e2 = i; addEntry(i, close[i], 'E2 25%', 25); }
        } else if (setup.e3 < 0 && i > setup.e2) {
          if (low[i] <= setup.baseHigh * (1 + inp.retestTolPct / 100) && low[i] >= setup.baseHigh * (1 - 0.04) && close[i] >= setup.baseHigh && close[i] > open[i]) {
            setup.e3 = i; addEntry(i, close[i], 'E3 50%', 50);
            if (!(target > avgEntry * 1.005)) target = avgEntry + inp.fallbackRR * (avgEntry - stop);
          }
        }
        if (setup.e1 >= 0 && i - setup.e1 > 60) { setup = null; }
        continue;
      }
      // look for a divergent double bottom in the last two confirmed pivot lows
      const lows = confirmed.filter((p) => p.type === 'L' && p.i >= i - inp.pairLookback);
      if (lows.length < 2) continue;
      const l2 = lows[lows.length - 1], l1 = lows[lows.length - 2];
      if (l2.i <= l1.i || l2.i >= i - 1 || l2.i <= skipPair || l2.i <= watchPair) continue;
      if (!(l2.price <= l1.price * 1.005)) continue;
      if (!fin(r[l1.i]) || !fin(r[l2.i]) || !(r[l2.i] > r[l1.i] + inp.rsiDivMin)) continue;
      let baseHigh = -Infinity;
      for (let k = l1.i; k <= l2.i; k++) baseHigh = Math.max(baseHigh, high[k]);
      const bottomLow = Math.min(l1.price, l2.price);
      const slope = (l2.price - l1.price) / (l2.i - l1.i);
      const trendAt = (x) => l1.price + slope * (x - l1.i);
      // watch: EMA reclaim before the trendline breaks (recorded once per pair)
      const reclaim = fin(e20[i]) && fin(e20[i - 1]) && close[i] > e20[i] && close[i - 1] <= e20[i - 1];
      if (reclaim && close[i] <= trendAt(i)) { watchPair = l2.i; o.watch(i, close[i], 'Watch (EMA reclaim)'); continue; }
      if (close[i] > trendAt(i) && close[i - 1] <= trendAt(i - 1)) {
        if (i - l2.i > 60) continue;
        setup = {
          pairKey: l2.i, start: i, bottomLow, baseHigh, stop: bottomLow * (1 - inp.stopBufferPct / 100),
          trendAt, e1: -1, e2: -1, e3: -1, trendBar: i,
        };
        stop = setup.stop;
        target = baseHigh + (baseHigh - bottomLow);
        // a trendline break bar can also be the EMA reclaim bar
        if (fin(e20[i]) && close[i] > e20[i] && close[i - 1] <= e20[i - 1]) { setup.e1 = i; addEntry(i, close[i], 'E1 25%', 25); }
      }
    }
    if (setup) {
      o.hline(stop, 'Stop (bottom - buffer)', o.exitC, 'dashed', 1);
      if (fin(target)) o.hline(target, 'Target (measured move)', o.targetC, 'dashed', 1);
      o.hline(setup.baseHigh, 'Base high (breakout)', SUPPORTS.amber, 'dotted', 1);
    }
    return o.finish();
  },
};
