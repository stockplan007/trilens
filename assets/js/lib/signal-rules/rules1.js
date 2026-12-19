// Watchlist indicators 01-04: rules shared by the chart indicator and the parity checks.
// Each rule mirrors the scanner's documented logic on the chart's own bars; inputs expose the
// scanner's thresholds so the chart can match the watchlist on any market.

import {
  output, sma, ema, atr, rsi, rollingMax, rollingMin, aggregate, mapCompleted, pivotList, swings,
  SUPPORTS, signalColorInputs, clamp, isNum,
} from './engine.js';

const isFin = (v) => typeof v === 'number' && Number.isFinite(v);

// ================================================================== 01 SMA Touch Score
const PIVOT_COLORS = {
  PP: '#f0b849ff',
  S1: '#00c853ff', S2: '#4caf50ff', S3: '#a5d6a7ff',
  R1: '#ff5252ff', R2: '#e53935ff', R3: '#ef9a9aff',
};
const pivotPeriodKey = (time, period) => {
  if (period === 'Weekly') return Math.floor((time + 3 * 86400) / (7 * 86400));
  if (period === 'Monthly') { const d = new Date(time * 1000); return d.getUTCFullYear() * 12 + d.getUTCMonth(); }
  return Math.floor(time / 86400);
};
function classicPivotSeries(bars, source, period) {
  const n = bars.length;
  const out = Object.fromEntries(['PP', 'S1', 'S2', 'S3', 'R1', 'R2', 'R3'].map((k) => [k, new Float64Array(n).fill(NaN)]));
  if (!source || !source.length) return out;
  let j = -1;
  for (let i = 0; i < n; i++) {
    const periodKey = pivotPeriodKey(bars.time[i], period);
    while (j + 1 < source.length && pivotPeriodKey(source.time[j + 1], period) < periodKey) j++;
    if (j < 0) continue; // no prior completed period in the available history
    const high = source.high[j], low = source.low[j], close = source.close[j];
    if (![high, low, close].every(isFin)) continue;
    const pp = (high + low + close) / 3;
    const range = high - low;
    out.PP[i] = pp;
    out.R1[i] = 2 * pp - low; out.S1[i] = 2 * pp - high;
    out.R2[i] = pp + range; out.S2[i] = pp - range;
    out.R3[i] = high + 2 * (pp - low); out.S3[i] = low - 2 * (high - pp);
  }
  return out;
}

export const sma_touch = {
  id: 'sma_touch',
  version: 2,
  short: 'SMA Touch',
  category: 'technical',
  inputs: [
    { key: 'pivotPeriod', title: 'Pivot timeframe', type: 'string', defval: 'Daily', options: ['Daily', 'Weekly', 'Monthly'] },
    { key: 'showPivots', title: 'Show pivot levels', type: 'bool', defval: true },
    { key: 'showPP', title: 'Show PP', type: 'bool', defval: true },
    { key: 'showS1', title: 'Show S1', type: 'bool', defval: true },
    { key: 'showS2', title: 'Show S2', type: 'bool', defval: true },
    { key: 'showS3', title: 'Show S3', type: 'bool', defval: true },
    { key: 'showR1', title: 'Show R1', type: 'bool', defval: true },
    { key: 'showR2', title: 'Show R2', type: 'bool', defval: true },
    { key: 'showR3', title: 'Show R3', type: 'bool', defval: true },

    ...signalColorInputs,
    { key: 'lenMid', title: 'SMA mid length', type: 'int', defval: 20, minval: 2, maxval: 200 },
    { key: 'lenShort', title: 'Touch SMA length', type: 'int', defval: 50, minval: 2, maxval: 300 },
    { key: 'lenLong', title: 'Trend SMA length', type: 'int', defval: 200, minval: 10, maxval: 400 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 100 },
    { key: 'bunchPct', title: 'SMAs bunched within %', type: 'float', defval: 2.5, minval: 0.1, maxval: 20, step: 0.1 },
    { key: 'minScore', title: 'Minimum score (US 100 / IN 75)', type: 'int', defval: 75, minval: 50, maxval: 100 },
    { key: 'rr1', title: 'Target 1 (R)', type: 'float', defval: 1.5, minval: 0.1, maxval: 20, step: 0.1 },
    { key: 'rr2', title: 'Target 2 (R)', type: 'float', defval: 3.0, minval: 0.1, maxval: 30, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp, pivotBars }) {
    const { open, high, low, close } = bars;
    const s20 = sma(close, inp.lenMid), s50 = sma(close, inp.lenShort), s200 = sma(close, inp.lenLong);
    const a = atr(bars, inp.atrLen);
    const o = output(n, inp);
    o.support(`SMA ${inp.lenMid}`, s20, SUPPORTS.muted, 1);
    o.support(`SMA ${inp.lenShort}`, s50, SUPPORTS.blue, 2);
    o.support(`SMA ${inp.lenLong}`, s200, SUPPORTS.purple, 2);
    o.sub(`ATR ${inp.atrLen}`, a, SUPPORTS.muted, 'line', 1);
    let entryTriggerIndex = n;
    let inPos = false, entry = 0, stop = 0, t1 = 0, t2 = 0, t1Hit = false, scoreAtEntry = 0;

    if (inp.showPivots) {
      const levels = classicPivotSeries(bars, pivotBars || bars, inp.pivotPeriod);
      for (let i = 1; i < n; i++) {
        const floor = (high[i - 1] + low[i - 1] + close[i - 1]) / 3;
        const pivotNear = Math.abs(low[i] - floor) <= 0.01 * floor || Math.abs(close[i] - floor) <= 0.01 * floor;
        const okSma = isFin(s20[i]) && isFin(s50[i]) && isFin(s200[i]);
        const hi3 = Math.max(s20[i], s50[i], s200[i]), lo3 = Math.min(s20[i], s50[i], s200[i]);
        const bunched = okSma && (hi3 - lo3) / close[i] <= inp.bunchPct / 100;
        const score = 50 + (pivotNear ? 25 : 0) + (bunched ? 25 : 0);
        const touch50 = isFin(s50[i]) && low[i] <= s50[i] && high[i] >= s50[i];
        const touch200 = isFin(s200[i]) && low[i] <= s200[i] && high[i] >= s200[i];
        const signal = (touch50 || touch200) && close[i] > open[i] && isFin(s200[i]) && close[i] > s200[i] && score >= inp.minScore;
        if (signal && entryTriggerIndex === n) entryTriggerIndex = i;
      }
      for (const name of ['PP', 'S1', 'S2', 'S3', 'R1', 'R2', 'R3']) {
        if (!inp[`show${name}`]) continue;
        let last = NaN;
        for (let i = n - 1; i >= 0; i--) if (isFin(levels[name][i])) { last = levels[name][i]; break; }
        if (isFin(last)) o.pivotsRay(last, name, PIVOT_COLORS[name], entryTriggerIndex);
      }
    }

    for (let i = 1; i < n; i++) {
      const floor = (high[i - 1] + low[i - 1] + close[i - 1]) / 3;
      const pivotNear = Math.abs(low[i] - floor) <= 0.01 * floor || Math.abs(close[i] - floor) <= 0.01 * floor;
      const okSma = isFin(s20[i]) && isFin(s50[i]) && isFin(s200[i]);
      const hi3 = Math.max(s20[i], s50[i], s200[i]), lo3 = Math.min(s20[i], s50[i], s200[i]);
      const bunched = okSma && (hi3 - lo3) / close[i] <= inp.bunchPct / 100;
      const score = 50 + (pivotNear ? 25 : 0) + (bunched ? 25 : 0);
      const touch50 = isFin(s50[i]) && low[i] <= s50[i] && high[i] >= s50[i];
      const touch200 = isFin(s200[i]) && low[i] <= s200[i] && high[i] >= s200[i];
      const signal = (touch50 || touch200) && close[i] > open[i] && isFin(s200[i]) && close[i] > s200[i] && score >= inp.minScore;
      if (!inPos) {
        if (signal) {
          entry = close[i]; stop = low[i]; const risk = entry - stop;
          if (risk > 0) {
            inPos = true; t1 = entry + inp.rr1 * risk; t2 = entry + inp.rr2 * risk; t1Hit = false; scoreAtEntry = score;
            o.entry(i, entry, `Entry [${score}]`);
          }
        }
      } else if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
      else if (high[i] >= t2) { o.target(i, t2, 'Target 2'); inPos = false; }
      else if (high[i] >= t1 && !t1Hit) { o.target(i, t1, 'Target 1'); t1Hit = true; }
      else if (isFin(s50[i]) && close[i] < s50[i]) { o.exit(i, close[i], 'Exit'); inPos = false; }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(t1, t1Hit ? 'Target 1 (hit)' : 'Target 1', o.targetC, t1Hit ? 'dotted' : 'dashed', 1);
      o.hline(t2, 'Target 2', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 02 Weinstein Stage-2
export const weinstein = {
  id: 'weinstein',
  short: 'Weinstein',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'maWeeks', title: 'Weekly MA length (weeks)', type: 'int', defval: 30, minval: 5, maxval: 60 },
    { key: 'volWeeks', title: 'Volume average (weeks)', type: 'int', defval: 10, minval: 2, maxval: 40 },
    { key: 'volMult', title: 'Volume confirmation (x avg)', type: 'float', defval: 1.0, minval: 0.1, maxval: 5, step: 0.1 },
    { key: 'flatLook', title: 'MA flattening lookback (weeks)', type: 'int', defval: 10, minval: 2, maxval: 30 },
    { key: 'flatPct', title: 'MA flattening within %', type: 'float', defval: 3.0, minval: 0.1, maxval: 15, step: 0.1 },
    { key: 'baseWeeks', title: 'Base low lookback (weeks)', type: 'int', defval: 26, minval: 4, maxval: 60 },
    { key: 'rr', title: 'Target (R, 0 = none)', type: 'float', defval: 4.0, minval: 0, maxval: 20, step: 0.5 },
    { key: 'showSetups', title: 'Mark Stage-1 setups', type: 'bool', defval: true },
  ],
  compute({ bars, n, inputs: inp }) {
    const w = aggregate(bars, 'W');
    const ma = sma(w.close, inp.maWeeks);
    const volAvg = sma(w.volume, inp.volWeeks);
    const o = output(n, inp);
    o.support(`${inp.maWeeks}-week MA`, mapCompleted(w, ma, n), SUPPORTS.blue, 2);
    o.sub('Weekly volume', mapCompleted(w, w.volume, n), SUPPORTS.muted, 'histogram');
    o.sub('Volume average', mapCompleted(w, volAvg, n), SUPPORTS.amber, 'line', 1);

    let inPos = false, stop = 0, target = 0, entry = 0, lastWatch = -99, enteredWeek = -1;
    // Only weeks that are already followed by a newer week exist as completed bars; their signal
    // is placed on the first chart bar of the following week (never back-dated or repainted).
    for (let j = 1; j + 1 < w.length; j++) {
      const i = w.lastIdx[j] + 1;
      const flat = j >= inp.flatLook && isFin(ma[j]) && isFin(ma[j - inp.flatLook]) && isFin(ma[j - 1])
        && Math.abs(ma[j] - ma[j - inp.flatLook]) / ma[j] <= inp.flatPct / 100;
      const priorDown = j >= inp.flatLook && isFin(ma[j - inp.flatLook]) && isFin(ma[j - 1]) && ma[j - inp.flatLook] > ma[j - 1];
      const curling = isFin(ma[j - 1]) && isFin(ma[j - 2]) && ma[j] > ma[j - 1] && ma[j - 1] >= ma[j - 2];
      const trigger = isFin(ma[j]) && isFin(ma[j - 1]) && w.close[j] > ma[j] && w.close[j - 1] <= ma[j - 1]
        && priorDown && flat && curling && isFin(volAvg[j]) && w.volume[j] >= inp.volMult * volAvg[j];
      if (!inPos) {
        if (trigger) {
          entry = w.close[j];
          let lo = Infinity;
          for (let k = Math.max(0, j - inp.baseWeeks + 1); k <= j; k++) lo = Math.min(lo, w.low[k]);
          stop = lo;
          const risk = entry - stop;
          if (risk > 0) {
            inPos = true; target = inp.rr > 0 ? entry + inp.rr * risk : NaN; enteredWeek = j;
            o.entry(i, entry, 'Stage-2 Entry');
          }
        } else if (inp.showSetups && flat && priorDown && isFin(ma[j]) && w.close[j] < ma[j] && j - lastWatch >= 4) {
          o.watch(i, w.close[j], 'Stage-1 Setup'); lastWatch = j;
        }
      }
      if (inPos && j > enteredWeek) {
        if (w.low[j] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (isNum(target) && w.high[j] >= target) { o.target(i, target, 'Target'); inPos = false; }
        else if (isFin(ma[j]) && w.close[j] < ma[j]) { o.exit(i, w.close[j], 'Exit below MA'); inPos = false; }
      }
    }
    if (inPos) {
      o.hline(stop, 'Stop (base low)', o.exitC, 'dashed', 1);
      if (isNum(target)) o.hline(target, 'Target', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 03 Revenue trend & price dip
export const revenue_dip = {
  id: 'revenue_dip',
  short: 'Revenue Dip',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'lookback52', title: '52-week high lookback (bars)', type: 'int', defval: 252, minval: 30, maxval: 400 },
    { key: 'dipMin', title: 'Dip from high min %', type: 'float', defval: 15, minval: 1, maxval: 60, step: 0.5 },
    { key: 'dipMax', title: 'Dip from high max %', type: 'float', defval: 40, minval: 5, maxval: 90, step: 0.5 },
    { key: 'rsiLen', title: 'RSI length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'rsiMax', title: 'RSI dip threshold', type: 'float', defval: 40, minval: 5, maxval: 80, step: 1 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'stopAtrMult', title: 'Stop ATR multiple', type: 'float', defval: 2.5, minval: 0.5, maxval: 8, step: 0.1 },
    { key: 'stopMinPct', title: 'Stop min % below entry', type: 'float', defval: 5, minval: 1, maxval: 30, step: 0.5 },
    { key: 'stopMaxPct', title: 'Stop max % below entry', type: 'float', defval: 12, minval: 2, maxval: 40, step: 0.5 },
    { key: 'trailAtrMult', title: 'Trailing stop ATR multiple', type: 'float', defval: 3.0, minval: 0.5, maxval: 10, step: 0.1 },
    { key: 'timeExitBars', title: 'Time exit (bars, 0 = off)', type: 'int', defval: 80, minval: 0, maxval: 500 },
    { key: 'rr', title: 'Target (R)', type: 'float', defval: 2.0, minval: 0.1, maxval: 20, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close, volume } = bars;
    const hi52 = rollingMax(high, inp.lookback52);
    const r = rsi(close, inp.rsiLen);
    const a = atr(bars, inp.atrLen);
    const o = output(n, inp);
    o.support('52-week high', hi52, SUPPORTS.muted, 1);
    o.sub(`RSI ${inp.rsiLen}`, r, SUPPORTS.purple);

    let inPos = false, entry = 0, stop = 0, target = 0, highest = 0, held = 0;
    for (let i = 3; i < n; i++) {
      const dip = isFin(hi52[i]) ? (hi52[i] - close[i]) / hi52[i] * 100 : NaN;
      const rsiLow = (isFin(r[i]) && r[i] <= inp.rsiMax) || (isFin(r[i - 1]) && r[i - 1] <= inp.rsiMax) || (isFin(r[i - 2]) && r[i - 2] <= inp.rsiMax);
      const reversal = close[i] > open[i] && isFin(r[i]) && isFin(r[i - 1]) && r[i] > r[i - 1];
      if (!inPos) {
        if (isFin(dip) && dip >= inp.dipMin && dip <= inp.dipMax && rsiLow && reversal && isFin(a[i]) && a[i] > 0) {
          entry = close[i];
          const riskPct = clamp(inp.stopAtrMult * a[i] / entry * 100, inp.stopMinPct, inp.stopMaxPct);
          stop = entry * (1 - riskPct / 100);
          target = entry + inp.rr * (entry - stop);
          highest = entry; held = 0; inPos = true;
          o.entry(i, entry, `Dip Entry`);
        }
      } else {
        held++;
        highest = Math.max(highest, close[i]);
        if (isFin(a[i])) stop = Math.max(stop, highest - inp.trailAtrMult * a[i]);
        if (low[i] <= stop) { o.exit(i, stop, 'Stop / Trail'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        else if (inp.timeExitBars > 0 && held >= inp.timeExitBars) { o.exit(i, close[i], 'Time Exit'); inPos = false; }
      }
    }
    if (inPos) {
      o.hline(stop, 'Trailing stop', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 04 VCP Positional scanner
export const vcp = {
  id: 'vcp',
  short: 'VCP',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'minLegs', title: 'Minimum contractions', type: 'int', defval: 3, minval: 1, maxval: 8 },
    { key: 'baseLookback', title: 'Base lookback (bars)', type: 'int', defval: 180, minval: 20, maxval: 500 },
    { key: 'maxFinalDepth', title: 'Final contraction max %', type: 'float', defval: 12, minval: 2, maxval: 50, step: 0.5 },
    { key: 'shrinkRatio', title: 'Each leg % of previous (max)', type: 'float', defval: 90, minval: 20, maxval: 100, step: 1 },
    { key: 'pivotTol', title: 'Breakout tolerance %', type: 'float', defval: 0.2, minval: 0, maxval: 5, step: 0.1 },
    { key: 'volLen', title: 'Volume average length', type: 'int', defval: 50, minval: 5, maxval: 200 },
    { key: 'volMult', title: 'Breakout volume (x avg)', type: 'float', defval: 1.5, minval: 0.5, maxval: 6, step: 0.1 },
    { key: 'emaLen', title: 'Daily EMA length', type: 'int', defval: 21, minval: 2, maxval: 100 },
    { key: 'weeklyMa', title: 'Weekly MA length', type: 'int', defval: 30, minval: 5, maxval: 60 },
    { key: 'maxRiskPct', title: 'Maximum risk to stop %', type: 'float', defval: 10, minval: 1, maxval: 30, step: 0.5 },
    { key: 't1R', title: 'Target 1 (R)', type: 'float', defval: 2.0, minval: 0.1, maxval: 20, step: 0.1 },
    { key: 'rr', title: 'Final target (R)', type: 'float', defval: 4.0, minval: 0.1, maxval: 30, step: 0.5 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { high, low, close, volume } = bars;
    const e21 = ema(close, inp.emaLen);
    const a = atr(bars, 14);
    const volAvg = sma(volume, inp.volLen);
    const hi52 = rollingMax(high, 252);
    const w = aggregate(bars, 'W');
    const wma = mapCompleted(w, sma(w.close, inp.weeklyMa), n);
    const pivots = pivotList(bars, 2, 2);
    const o = output(n, inp);
    o.support(`EMA ${inp.emaLen}`, e21, SUPPORTS.blue, 1);
    o.support(`${inp.weeklyMa}-week MA`, wma, SUPPORTS.purple, 2);
    o.sub('Volume', volume, SUPPORTS.muted, 'histogram');
    o.sub('Volume average', volAvg, SUPPORTS.amber, 'line', 1);

    let inPos = false, entry = 0, stop = 0, t1 = 0, target = 0, pivot = 0, t1Hit = false, belowEma = 0;
    let ptr = 0;
    const confirmed = [];
    for (let i = 0; i < n; i++) {
      while (ptr < pivots.length && pivots[ptr].confirm <= i) confirmed.push(pivots[ptr++]);
      const recent = confirmed.filter((p) => p.i >= i - inp.baseLookback);
      // Contraction legs: a pivot high followed by the next pivot low.
      const legs = [];
      for (let k = 0; k + 1 < recent.length; k++) {
        const A = recent[k], B = recent[k + 1];
        if (A.type === 'H' && B.type === 'L') legs.push({ hi: A.price, lo: B.price, depth: (A.price - B.price) / A.price, pk: k });
      }
      let valid = false, lastPivot = NaN, lastLegLow = NaN;
      if (legs.length >= inp.minLegs) {
        const tail = legs.slice(-inp.minLegs);
        valid = true;
        for (let k = 0; k < tail.length; k++) {
          // each contraction must be no deeper than the previous one; only the final leg is capped
          if (k > 0 && tail[k].depth > tail[k - 1].depth * (inp.shrinkRatio / 100)) { valid = false; break; }
        }
        if (tail[tail.length - 1].depth * 100 > inp.maxFinalDepth) valid = false;
        lastPivot = tail[tail.length - 1].hi;
        lastLegLow = tail[tail.length - 1].lo;
      }
      const trendGate = isFin(wma[i]) && close[i] > wma[i] && isFin(hi52[i]) && close[i] >= 0.75 * hi52[i];
      const volOK = isFin(volAvg[i]) && volume[i] >= inp.volMult * volAvg[i];
      const breakout = valid && isFin(lastPivot) && close[i] > lastPivot * (1 + inp.pivotTol / 100) && volOK && trendGate;
      if (!inPos) {
        if (breakout) {
          entry = close[i];
          stop = Math.min(lastLegLow, isFin(a[i]) ? entry - 1.0 * a[i] : lastLegLow);
          // base trough: lowest low since the first pivot of the base
          let trough = lastLegLow;
          for (let k = Math.max(0, i - inp.baseLookback); k <= i; k++) trough = Math.min(trough, low[k]);
          stop = isFin(trough) ? trough : stop;
          const risk = entry - stop;
          if (risk > 0 && risk / entry * 100 <= inp.maxRiskPct) {
            inPos = true; pivot = lastPivot; t1 = entry + inp.t1R * risk; target = entry + inp.rr * risk; t1Hit = false; belowEma = 0;
            o.entry(i, entry, 'VCP Breakout');
          }
        }
      } else if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
      else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
      else if (high[i] >= t1 && !t1Hit) { o.target(i, t1, 'Target 1'); t1Hit = true; }
      else if (isFin(e21[i]) && close[i] < e21[i]) {
        belowEma++;
        if (belowEma >= 2) { o.exit(i, close[i], 'Exit below EMA'); inPos = false; }
      } else { belowEma = 0; if (isFin(pivot) && close[i] < pivot) { o.exit(i, close[i], 'Failed breakout'); inPos = false; } }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(t1, t1Hit ? 'Target 1 (hit)' : 'Target 1', o.targetC, t1Hit ? 'dotted' : 'dashed', 1);
      o.hline(target, 'Target 2', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};
