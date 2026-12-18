// Watchlist indicators 09-13: PBMTF, Inverse H&S, Break & Retest, Market Context, Analog Setup.

import {
  output, sma, ema, atr, rsi, rollingMax, rollingMin, aggregate, mapCompleted, pivotList,
  SUPPORTS, signalColorInputs,
} from './engine.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);

// ================================================================== 09 Pullback-Retest MTF Swing Strategy
export const pbmtf = {
  id: 'pbmtf',
  short: 'PBMTF',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'emaTrend', title: 'Trend EMA length', type: 'int', defval: 50, minval: 5, maxval: 200 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'minCounter', title: 'Minimum counter-trend candles', type: 'int', defval: 2, minval: 1, maxval: 8 },
    { key: 'pbTolPct', title: 'Pullback retest tolerance %', type: 'float', defval: 1.0, minval: 0.1, maxval: 6, step: 0.1 },
    { key: 't1R', title: 'Target 1 (R)', type: 'float', defval: 1.5, minval: 0.1, maxval: 10, step: 0.1 },
    { key: 't2R', title: 'Target 2 (R)', type: 'float', defval: 2.0, minval: 0.2, maxval: 10, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const dE = ema(close, inp.emaTrend), a = atr(bars, inp.atrLen);
    const w = aggregate(bars, 'W');
    const wERaw = ema(w.close, inp.emaTrend);
    const wE = mapCompleted(w, wERaw, n), wC = mapCompleted(w, w.close, n);
    const wUpArr = new Float64Array(w.length);
    for (let j = 1; j < w.length; j++) {
      const back = Math.max(0, j - 4);
      wUpArr[j] = fin(wERaw[j]) && fin(wERaw[j - 1]) && w.close[j] > wERaw[j] && wERaw[j] > wERaw[j - 1] && w.close[j] > w.close[back] ? 1 : 0;
    }
    const wUp = mapCompleted(w, wUpArr, n);
    const o = output(n, inp);
    o.support('Daily EMA ' + inp.emaTrend, dE, SUPPORTS.blue, 2);
    o.support('Weekly EMA ' + inp.emaTrend, wE, SUPPORTS.purple, 1);
    o.sub(`ATR ${inp.atrLen}`, a, SUPPORTS.muted, 'line', 1);

    let pull = 0, pullLow = Infinity, inPos = false, entry = 0, stop = 0, t1 = 0, t2 = 0, t1Hit = false;
    for (let i = 1; i < n; i++) {
      const dailyUp = fin(dE[i]) && close[i] > dE[i] && dE[i] > dE[i - 1];
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= t2) { o.target(i, t2, 'Target 2'); inPos = false; }
        else if (!t1Hit && high[i] >= t1) { o.target(i, t1, 'Target 1'); t1Hit = true; stop = Math.max(stop, entry); }
        else if (fin(dE[i]) && close[i] < dE[i]) { o.exit(i, close[i], 'Exit below EMA'); inPos = false; }
        if (inPos) continue;
        pull = 0; pullLow = Infinity;
      }
      const counter = close[i] < open[i] || high[i] < high[i - 1];
      if (counter) { pull++; pullLow = Math.min(pullLow, low[i]); }
      const retest = pull >= inp.minCounter && fin(pullLow) && low[i] <= pullLow * (1 + inp.pbTolPct / 100) && low[i] >= pullLow * 0.985;
      const trigger = close[i] > high[i - 1] && close[i] > open[i];
      if (dailyUp && wUp[i] === 1 && retest && trigger && fin(a[i])) {
        entry = close[i]; stop = Math.min(pullLow, low[i]) - 1.0 * a[i]; const risk = entry - stop;
        if (risk > 0) {
          inPos = true; t1 = entry + inp.t1R * risk; t2 = entry + inp.t2R * risk; t1Hit = false;
          o.entry(i, entry, 'Pullback Entry');
          pull = 0; pullLow = Infinity;
        }
      } else if (!counter) { pull = 0; pullLow = Infinity; }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(t1, t1Hit ? 'Target 1 (hit)' : 'Target 1', o.targetC, t1Hit ? 'dotted' : 'dashed', 1);
      o.hline(t2, 'Target 2', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 10 Inverse head & shoulders
export const inversehs = {
  id: 'inversehs',
  short: 'Inverse H&S',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'swingLen', title: 'Swing length (bars each side)', type: 'int', defval: 3, minval: 2, maxval: 10 },
    { key: 'volLen', title: 'Volume average length', type: 'int', defval: 20, minval: 5, maxval: 100 },
    { key: 'volMult', title: 'Volume confirmation (x avg)', type: 'float', defval: 1.3, minval: 0.2, maxval: 5, step: 0.1 },
    { key: 'maxShoulderDiffPct', title: 'Max shoulder difference %', type: 'float', defval: 5, minval: 0.5, maxval: 20, step: 0.5 },
    { key: 'minHeadDepthPct', title: 'Min head depth below shoulders %', type: 'float', defval: 2, minval: 0, maxval: 30, step: 0.5 },
    { key: 'entryStyle', title: 'Entry style', type: 'string', defval: 'Breakout', options: ['Breakout', 'Retest'] },
    { key: 'retestTolPct', title: 'Retest tolerance %', type: 'float', defval: 1.0, minval: 0.1, maxval: 5, step: 0.1 },
    { key: 'maxPatternBars', title: 'Pattern expiry (bars)', type: 'int', defval: 40, minval: 5, maxval: 120 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close, volume } = bars;
    const s50 = sma(close, 50), vAvg = sma(volume, inp.volLen);
    const piv = pivotList(bars, inp.swingLen, inp.swingLen);
    const o = output(n, inp);
    o.support('SMA 50', s50, SUPPORTS.blue, 1);
    o.sub('Volume', volume, SUPPORTS.muted, 'histogram');
    o.sub('Volume average', vAvg, SUPPORTS.amber, 'line', 1);

    const confirmed = [];
    let ptr = 0, pattern = null, broken = null, inPos = false, entry = 0, stop = 0, target = 0, triedRs = -1;
    const tryPattern = (i) => {
      // last confirmed pivots, scan backwards for: L(RS) <- H <- L(head) <- H <- L(LS)
      const list = confirmed.slice(-14);
      for (let r = list.length - 1; r >= 0; r--) {
        const rs = list[r];
        if (rs.type !== 'L' || rs.i <= triedRs) continue;
        // rs confirmed at i; look for the five-point sequence ending at rs
        let k = r - 1;
        if (k < 0 || list[k].type !== 'H') continue;
        const h2 = list[k--];
        if (k < 0 || list[k].type !== 'L') continue;
        const head = list[k--];
        if (k < 0 || list[k].type !== 'H') continue;
        const h1 = list[k--];
        if (k < 0 || list[k].type !== 'L') continue;
        const ls = list[k];
        if (!(h1.i > ls.i && head.i > h1.i && h2.i > head.i && rs.i > h2.i)) continue;
        if (!(head.price < ls.price && head.price < rs.price)) continue;
        const depth = (Math.min(ls.price, rs.price) - head.price) / head.price * 100;
        if (depth < inp.minHeadDepthPct) continue;
        const diff = Math.abs(ls.price - rs.price) / ((ls.price + rs.price) / 2) * 100;
        if (diff > inp.maxShoulderDiffPct) continue;
        if (!(h2.price > h1.price && h2.i > h1.i)) continue;
        return { ls, head, h1, h2, rs, detectedAt: i, headDepth: depth, shoulderDiff: diff, touched: false };
      }
      return null;
    };
    const neckAt = (p, i) => p.h1.price + (p.h2.price - p.h1.price) * (i - p.h1.i) / (p.h2.i - p.h1.i);
    for (let i = 1; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        continue;
      }
      if (pattern) {
        if (low[i] < pattern.head.price * 0.99 || i - pattern.detectedAt > inp.maxPatternBars) pattern = null;
        else if (!broken) {
          const neck = neckAt(pattern, i);
          const volOK = fin(vAvg[i]) && volume[i] >= inp.volMult * vAvg[i];
          const confirmBar = close[i] > open[i] && close[i] > neck && volOK;
          if (confirmBar) {
            const measured = neck + (neck - pattern.head.price);
            if (inp.entryStyle === 'Breakout') {
              entry = close[i]; stop = pattern.rs.price; target = measured;
              if (entry > stop) { inPos = true; o.entry(i, entry, 'Inverse H&S'); pattern = null; }
            } else {
              broken = { i, neck, target: measured, stop: pattern.rs.price, headPrice: pattern.head.price };
              o.watch(i, close[i], 'Awaiting retest');
              pattern = null;
            }
          }
        }
      } else if (broken) {
        if (low[i] < broken.headPrice * 0.99 || i - broken.i > 20) broken = null;
        else if (low[i] <= broken.neck * (1 + inp.retestTolPct / 100) && close[i] >= broken.neck && close[i] > open[i]) {
          entry = close[i]; stop = Math.min(low[i], broken.stop); target = broken.target;
          if (entry > stop) { inPos = true; o.entry(i, entry, 'H&S Retest'); }
          broken = null;
        }
      } else {
        const p = tryPattern(i);
        if (p) { triedRs = p.rs.i; pattern = p; o.watch(i, close[i], 'Inverse H&S'); }
      }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(target, 'Target (measured move)', o.targetC, 'dashed', 1);
    } else if (broken) {
      o.hline(broken.neck, 'Neckline', o.targetC, 'dotted', 1);
      o.hline(broken.target, 'Measured target', o.targetC, 'dotted', 1);
      o.hline(broken.stop, 'Stop (right shoulder)', o.exitC, 'dotted', 1);
    } else if (pattern) {
      const neck = neckAt(pattern, n - 1);
      o.hline(neck, 'Neckline', o.targetC, 'dotted', 1);
      o.hline(pattern.rs.price, 'Stop (right shoulder)', o.exitC, 'dotted', 1);
    }
    return o.finish();
  },
};

// ================================================================== 11 Break & Retest Master Framework
export const breakretest = {
  id: 'breakretest',
  short: 'Break & Retest',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'emaTrend', title: 'Trend EMA length', type: 'int', defval: 50, minval: 5, maxval: 200 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'retestTolPct', title: 'Retest tolerance %', type: 'float', defval: 1.0, minval: 0.1, maxval: 5, step: 0.1 },
    { key: 'minRR', title: 'Minimum R:R', type: 'float', defval: 1.5, minval: 0.5, maxval: 10, step: 0.1 },
    { key: 'rr', title: 'Fallback target (R)', type: 'float', defval: 2.0, minval: 0.5, maxval: 20, step: 0.1 },
    { key: 'minScore', title: 'Minimum setup score (/100)', type: 'int', defval: 60, minval: 0, maxval: 100 },
    { key: 'volMult', title: 'Breakout volume (x avg)', type: 'float', defval: 1.5, minval: 0.3, maxval: 6, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close, volume } = bars;
    const eT = ema(close, inp.emaTrend), a = atr(bars, inp.atrLen), vAvg = sma(volume, 20);
    const hi20 = rollingMax(high, 20), lo20 = rollingMin(low, 20);
    const piv = pivotList(bars, 2, 2);
    const o = output(n, inp);
    o.support('EMA ' + inp.emaTrend, eT, SUPPORTS.blue, 2);
    o.sub('Volume', volume, SUPPORTS.muted, 'histogram');
    o.sub('Volume average', vAvg, SUPPORTS.amber, 'line', 1);

    const confirmed = [];
    let ptr = 0, pending = null, inPos = false, entry = 0, stop = 0, target = 0;
    for (let i = 3; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        else if (fin(eT[i]) && close[i] < eT[i]) { o.exit(i, close[i], 'Exit below EMA'); inPos = false; }
        continue;
      }
      if (pending) {
        if (i - pending.i > 20 || low[i] < pending.level * 0.96) { pending = null; }
        else {
          const tol = pending.level * (1 + inp.retestTolPct / 100);
          const retest = low[i] <= tol && low[i] >= pending.level * 0.97 && close[i] >= pending.level * 0.995 && close[i] > open[i] && close[i] > low[i] + 0.4 * (high[i] - low[i]);
          if (retest && fin(a[i])) {
            entry = close[i];
            const swLo = fin(pending.swingLow) ? pending.swingLow : rollingMin(low, 10)[i];
            stop = Math.min(low[i], fin(swLo) ? swLo : low[i], pending.level * 0.995) - 0.25 * a[i];
            const risk = entry - stop;
            if (risk > 0) {
              const cands = confirmed.filter((p) => p.type === 'H' && p.price >= entry + inp.minRR * risk).map((p) => p.price);
              const structTarget = cands.length ? Math.min(...cands) : NaN;
              target = fin(structTarget) ? structTarget : entry + inp.rr * risk;
              const rr = (target - entry) / risk;
              const tight = fin(hi20[i - 1]) && fin(lo20[i - 1]) && (hi20[i - 1] - lo20[i - 1]) / lo20[i - 1] * 100 <= 14;
              const trend = fin(eT[i]) && close[i] > eT[i] && eT[i] > eT[i - 1];
              const breakoutQ = fin(pending.breakoutHigh) && close[pending.i] > pending.level && volume[pending.i] >= inp.volMult * (fin(vAvg[pending.i]) ? vAvg[pending.i] : volume[pending.i]);
              let score = 0;
              if (trend) score += 25;
              if (tight) score += 15;
              if (breakoutQ) score += 20;
              score += 20; // retest held the broken level with a rejection candle
              score += rr >= inp.minRR ? 20 : Math.max(0, Math.round(20 * rr / inp.minRR));
              if (rr >= inp.minRR && score >= inp.minScore) {
                inPos = true;
                o.entry(i, entry, `L2 Retest [${score}]`);
              }
            }
          }
        }
      }
      if (!inPos && !pending) {
        // fresh breakout of the latest confirmed swing high (resistance) in an uptrend
        const lastH = [...confirmed].reverse().find((p) => p.type === 'H' && p.i < i - 2);
        if (lastH && close[i] > lastH.price && close[i] > open[i] && fin(vAvg[i]) && volume[i] >= inp.volMult * vAvg[i]
          && fin(eT[i]) && close[i] > eT[i] && eT[i] > eT[i - 1]) {
          const lastL = [...confirmed].reverse().find((p) => p.type === 'L' && p.i < lastH.i);
          pending = { i, level: lastH.price, swingLow: lastL ? lastL.price : rollingMin(low, 10)[i], breakoutHigh: high[i] };
          o.watch(i, close[i], 'Breakout: retest watch');
        }
      }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    } else if (pending) {
      o.hline(pending.level, 'Broken level (retest)', o.targetC, 'dotted', 1);
      o.hline(pending.swingLow, 'Stop (swing low)', o.exitC, 'dotted', 1);
    }
    return o.finish();
  },
};

// ================================================================== shared market-context classifier (12, 13, 14)
/** Causal daily structure tags. Returns { tags, prevHigh, prevLow, meta }. */
export function contextSeries(bars, { rangeLookback = 300, swingLen = 3 } = {}) {
  const n = bars.length, { open, high, low, close } = bars;
  const rHi = rollingMax(high, rangeLookback), rLo = rollingMin(low, rangeLookback);
  const prevHigh = new Float64Array(n).fill(NaN), prevLow = new Float64Array(n).fill(NaN);
  for (let i = 1; i < n; i++) { prevHigh[i] = rHi[i - 1]; prevLow[i] = rLo[i - 1]; }
  const piv = pivotList(bars, swingLen, swingLen);
  const confirmed = [];
  let ptr = 0;
  const tags = new Array(n).fill('UNCLASSIFIED');
  const meta = new Array(n).fill(null);
  for (let i = 0; i < n; i++) {
    while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
    const hs = confirmed.filter((p) => p.type === 'H' && p.confirm <= i).slice(-2);
    const ls = confirmed.filter((p) => p.type === 'L' && p.confirm <= i).slice(-2);
    const uptrend = hs.length >= 2 && ls.length >= 2 && hs[1].price > hs[0].price && ls[1].price > ls[0].price;
    const downtrend = hs.length >= 2 && ls.length >= 2 && hs[1].price < hs[0].price && ls[1].price < ls[0].price;
    let tag = 'UNCLASSIFIED', ret = NaN, lastH = hs.length ? hs[hs.length - 1] : null, lastL = ls.length ? ls[ls.length - 1] : null;
    if (i >= 2 && fin(prevHigh[i]) && close[i] > prevHigh[i] && close[i] > open[i]) tag = 'NEW_ATH_BREAKOUT';
    else if (downtrend && lastH && close[i] > lastH.price && close[i] > open[i]) tag = 'DOWNTREND_BREAK';
    else if (uptrend && lastH && lastL && lastH.price > lastL.price) {
      ret = (lastH.price - low[i]) / (lastH.price - lastL.price) * 100;
      if (close[i] < lastH.price * 0.995 || low[i] < lastH.price * 0.995) {
        if (ret >= 5 && ret <= 50) tag = 'UPTREND_PULLBACK_SMALL';
        else if (ret > 50 && ret <= 100) tag = 'UPTREND_PULLBACK_DEEP';
      }
    }
    tags[i] = tag;
    meta[i] = { retracementPct: ret, rangeHigh: prevHigh[i], rangeLow: prevLow[i], lastHigh: lastH ? lastH.price : NaN, lastLow: lastL ? lastL.price : NaN };
  }
  return { tags, prevHigh, prevLow, meta };
}

// ================================================================== 12 Market context classifier
export const context = {
  id: 'context',
  short: 'Context',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'rangeLookback', title: 'Range lookback (bars)', type: 'int', defval: 300, minval: 30, maxval: 600 },
    { key: 'swingLen', title: 'Swing length (bars each side)', type: 'int', defval: 3, minval: 2, maxval: 10 },
    { key: 'smallRetracePct', title: 'Small pullback max retrace %', type: 'float', defval: 50, minval: 10, maxval: 80, step: 1 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'rr', title: 'Target (R)', type: 'float', defval: 2.0, minval: 0.2, maxval: 20, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const cs = contextSeries(bars, { rangeLookback: inp.rangeLookback, swingLen: inp.swingLen });
    const a = atr(bars, inp.atrLen), s50 = sma(close, 50);
    const lo10 = rollingMin(low, 10);
    const o = output(n, inp);
    o.support(`${inp.rangeLookback}-bar range high`, cs.prevHigh, SUPPORTS.muted, 1);
    o.support(`${inp.rangeLookback}-bar range low`, cs.prevLow, SUPPORTS.muted, 1);
    o.support('SMA 50', s50, SUPPORTS.blue, 1);
    o.sub(`ATR ${inp.atrLen}`, a, SUPPORTS.muted, 'line', 1);

    let inPos = false, entry = 0, stop = 0, target = 0;
    for (let i = 2; i < n; i++) {
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        continue;
      }
      const tag = cs.tags[i];
      const reversal = close[i] > open[i] && close[i] > high[i - 1];
      if (tag === 'UPTREND_PULLBACK_DEEP') { o.watch(i, close[i], 'Deep pullback'); continue; }
      let label = '', ok = false;
      if (tag === 'NEW_ATH_BREAKOUT') { label = 'ATH Breakout'; ok = true; }
      else if (tag === 'DOWNTREND_BREAK') { label = 'Downtrend Break'; ok = true; }
      else if (tag === 'UPTREND_PULLBACK_SMALL') {
        const ret = cs.meta[i] && cs.meta[i].retracementPct;
        if (fin(ret) && ret <= inp.smallRetracePct && reversal) { label = 'Pullback Entry'; ok = true; }
      }
      if (!ok) continue;
      entry = close[i];
      stop = Math.min(lo10[i], low[i]) - (fin(a[i]) ? 0.25 * a[i] : 0);
      if (tag === 'DOWNTREND_BREAK' && cs.meta[i] && fin(cs.meta[i].lastLow)) stop = Math.min(stop, cs.meta[i].lastLow - (fin(a[i]) ? 0.25 * a[i] : 0));
      const risk = entry - stop;
      if (risk > 0) {
        inPos = true; target = entry + inp.rr * risk;
        o.entry(i, entry, label);
      }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 13 Analog setup scanner
export const analog = {
  id: 'analog',
  short: 'Analog Setup',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'baseWeeks', title: 'Base window (weeks)', type: 'int', defval: 26, minval: 4, maxval: 60 },
    { key: 'maxBaseWidthPct', title: 'Max base width %', type: 'float', defval: 30, minval: 5, maxval: 80, step: 1 },
    { key: 'minAnalogs', title: 'Minimum validated analogs', type: 'int', defval: 2, minval: 1, maxval: 10 },
    { key: 'minAnalogRR', title: 'Analog R:R proxy minimum', type: 'float', defval: 1.5, minval: 0.5, maxval: 10, step: 0.1 },
    { key: 'retestWindowBars', title: 'Retest window (bars)', type: 'int', defval: 15, minval: 3, maxval: 60 },
    { key: 'retestTolPct', title: 'Retest tolerance %', type: 'float', defval: 1.0, minval: 0.1, maxval: 5, step: 0.1 },
    { key: 'rangeLookback', title: 'Context range lookback (bars)', type: 'int', defval: 300, minval: 30, maxval: 600 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const w = aggregate(bars, 'W');
    const baseHi = rollingMax(w.high, inp.baseWeeks), baseLo = rollingMin(w.low, inp.baseWeeks);
    const cs = contextSeries(bars, { rangeLookback: inp.rangeLookback, swingLen: 3 });
    const o = output(n, inp);
    o.support(`${inp.baseWeeks}-week base high`, mapCompleted(w, baseHi, n), SUPPORTS.amber, 1);
    o.support(`${inp.baseWeeks}-week base low`, mapCompleted(w, baseLo, n), SUPPORTS.blue, 1);
    o.sub('Weekly volume', mapCompleted(w, w.volume, n), SUPPORTS.muted, 'histogram');

    // 1) weekly base + breakout events, using only completed weeks. The event becomes known on
    // the first chart bar after the breakout week closes (never on a partial week).
    const events = [];
    for (let j = inp.baseWeeks; j + 1 < w.length; j++) {
      const hi = baseHi[j - 1], lo = baseLo[j - 1];
      if (!fin(hi) || !fin(lo) || !(lo > 0)) continue;
      const width = (hi - lo) / lo * 100;
      if (width > inp.maxBaseWidthPct) continue;
      if (w.close[j] > hi && w.close[j] > w.open[j]) events.push({ j, breakBar: w.lastIdx[j], i: w.lastIdx[j] + 1, breakClose: w.close[j], level: hi, low: lo, width });
    }
    // 2) validate an event as an analog via the following daily retest + hold and its R:R proxy
    const validate = (e) => {
      if (e.validated !== undefined) return e.validated;
      let t = null, retestLow = Infinity;
      const end = Math.min(n - 1, e.i + inp.retestWindowBars);
      for (let k = e.i; k <= end; k++) {
        retestLow = Math.min(retestLow, low[k]);
        if (low[k] <= e.level * (1 + inp.retestTolPct / 100) && close[k] >= e.level && close[k] > open[k]) { t = k; break; }
      }
      if (t === null) { e.validated = false; e.rr = 0; return false; }
      const risk = Math.max(0.01 * e.level, e.level - retestLow);
      e.rr = (e.level - e.low) / risk;
      e.validated = e.rr >= inp.minAnalogRR;
      return e.validated;
    };

    let inPos = false, entry = 0, stop = 0, target = 0, active = null, lastExitIdx = -1;
    for (const e of events) {
      if (e.i <= lastExitIdx) continue;
      // prior validated analogs (only events whose retest window closed before this one)
      const priors = events.filter((x) => x.i < e.i - inp.retestWindowBars).filter((x) => validate(x));
      if (priors.length < inp.minAnalogs) continue;
      const tag = cs.tags[e.breakBar] || '';
      if (tag !== 'NEW_ATH_BREAKOUT' && tag !== 'DOWNTREND_BREAK') continue;
      const rs = priors.map((x) => x.rr).sort((a, b) => a - b);
      const medianR = rs[Math.floor(rs.length / 2)];
      o.watch(e.i, e.breakClose, `Analog setup (${priors.length})`);
      // wait for the retest + reclaim inside the window
      const end = Math.min(n - 1, e.i + inp.retestWindowBars);
      let retestLow = Infinity, entryIdx = -1;
      for (let k = e.i; k <= end; k++) {
        retestLow = Math.min(retestLow, low[k]);
        if (low[k] <= e.level * (1 + inp.retestTolPct / 100) && close[k] >= e.level && close[k] > open[k]) { entryIdx = k; break; }
      }
      if (entryIdx < 0) { lastExitIdx = Math.max(lastExitIdx, end); active = { e, medianR }; continue; }
      entry = close[entryIdx]; stop = Math.min(retestLow, e.level * 0.98);
      if (!(entry > stop)) { lastExitIdx = Math.max(lastExitIdx, entryIdx); continue; }
      target = entry + medianR * (entry - stop);
      o.entry(entryIdx, entry, `Analog Entry [${priors.length}]`);
      let exitIdx = -1;
      for (let m = entryIdx + 1; m < n; m++) {
        if (low[m] <= stop) { o.exit(m, stop, 'Stop'); exitIdx = m; break; }
        if (high[m] >= target) { o.target(m, target, 'Target'); exitIdx = m; break; }
      }
      if (exitIdx >= 0) { lastExitIdx = exitIdx; active = null; }
      else { inPos = true; active = { e, medianR, entryIdx, stop, target }; lastExitIdx = n; }
    }
    if (inPos) {
      o.hline(stop, 'Stop (retest low)', o.exitC, 'dashed', 1);
      o.hline(target, 'Target (median analog R)', o.targetC, 'dashed', 1);
    } else if (active) {
      const e = active.e;
      o.hline(e.level, 'Entry level (base high)', o.targetC, 'dotted', 1);
      o.hline(e.low, 'Stop (base low)', o.exitC, 'dotted', 1);
    }
    return o.finish();
  },
};
