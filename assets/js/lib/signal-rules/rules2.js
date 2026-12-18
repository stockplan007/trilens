// Watchlist indicators 05-08: BB Ladder, EMA Playbook, EMA-VCP, Master S/R Framework.

import {
  output, sma, ema, atr, rsi, adx, rollingMax, rollingMin, bollinger, aggregate, mapCompleted,
  pivotList, SUPPORTS, signalColorInputs,
} from './engine.js';

const fin = (v) => typeof v === 'number' && Number.isFinite(v);
const gradeOf = (total, a = 85, b = 70, c = 55) => (total >= a ? 'A' : total >= b ? 'B' : total >= c ? 'C' : 'D');

// ================================================================== 05 BB Ladder
export const bbladder = {
  id: 'bbladder',
  short: 'BB Ladder',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'bbLen', title: 'Bollinger length', type: 'int', defval: 20, minval: 5, maxval: 100 },
    { key: 'bbMult', title: 'Bollinger StdDev', type: 'float', defval: 2.0, minval: 0.5, maxval: 5, step: 0.1 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'touchAtr', title: 'Trough touch slack (ATR)', type: 'float', defval: 0.25, minval: 0, maxval: 3, step: 0.05 },
    { key: 'trendLook', title: 'Falling basis lookback (bars)', type: 'int', defval: 20, minval: 3, maxval: 80 },
    { key: 'slackAtr', title: 'Rejected pivot slack above basis (ATR)', type: 'float', defval: 0.25, minval: 0, maxval: 2, step: 0.05 },
    { key: 'minPivots', title: 'Minimum rising pivot highs', type: 'int', defval: 2, minval: 1, maxval: 6 },
    { key: 'rr', title: 'Target (R)', type: 'float', defval: 2.0, minval: 0.1, maxval: 20, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { high, low, close } = bars;
    const bb = bollinger(close, inp.bbLen, inp.bbMult);
    const a = atr(bars, inp.atrLen);
    const piv = pivotList(bars, 1, 1);
    const o = output(n, inp);
    o.support('BB basis', bb.basis, SUPPORTS.blue, 2);
    o.support('BB upper', bb.upper, SUPPORTS.muted, 1);
    o.support('BB lower', bb.lower, SUPPORTS.muted, 1);
    o.sub(`ATR ${inp.atrLen}`, a, SUPPORTS.muted, 'line', 1);

    let stage = 'idle'; // idle -> ladder -> pos
    let troughLow = 0, troughIdx = -1, highs = [], watchMarked = 0;
    let inPos = false, entry = 0, stop = 0, target = 0, breakoutLevel = 0;
    let ptr = 0;
    const troughAt = (i) => fin(bb.lower[i]) && fin(bb.basis[i]) && fin(bb.basis[i - inp.trendLook]) && fin(a[i])
      && low[i] <= bb.lower[i] + inp.touchAtr * a[i] && bb.basis[i] < bb.basis[i - inp.trendLook];
    for (let i = inp.trendLook; i < n; i++) {
      if (stage === 'idle') {
        if (troughAt(i)) { stage = 'ladder'; troughLow = low[i]; troughIdx = i; highs = []; watchMarked = 0; }
        continue;
      }
      if (stage === 'ladder') {
        // base low must hold: a lower low either restarts the trough (another lower-band touch) or invalidates the ladder
        if (low[i] < troughLow) {
          if (troughAt(i)) { troughLow = low[i]; troughIdx = i; highs = []; watchMarked = 0; }
          else { stage = 'idle'; }
          continue;
        }
        while (ptr < piv.length && piv[ptr].confirm <= i) {
          const p = piv[ptr++];
          if (p.type !== 'H' || p.i <= troughIdx) continue;
          if (!fin(bb.basis[p.i]) || !fin(a[p.i])) continue;
          if (high[p.i] > bb.basis[p.i] + inp.slackAtr * a[p.i]) continue; // must be a rejected rally below the basis
          if (highs.length && high[p.i] <= highs[highs.length - 1]) continue; // strictly higher pivot highs
          highs.push(high[p.i]);
        }
        if (highs.length >= inp.minPivots) {
          breakoutLevel = highs[highs.length - 1];
          if (watchMarked !== highs.length) { watchMarked = highs.length; o.watch(i, close[i], `Armed ${highs.length}`); }
          if (close[i] > breakoutLevel && high[i] > breakoutLevel && close[i] > bb.basis[i] && fin(a[i])) {
            entry = close[i]; stop = troughLow - 0.1 * a[i]; const risk = entry - stop;
            if (risk > 0) {
              inPos = true; target = entry + inp.rr * risk; stage = 'pos';
              o.entry(i, entry, `Ladder Entry`);
            }
          }
        }
      } else if (stage === 'pos') {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; stage = 'idle'; }
        else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; stage = 'idle'; }
      }
    }
    if (inPos) {
      o.hline(stop, 'Stop (trough - 0.1 ATR)', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    } else if (stage === 'ladder' && highs.length >= inp.minPivots) {
      o.hline(highs[highs.length - 1], 'Breakout level', o.targetC, 'dotted', 1);
      o.hline(troughLow - 0.1 * (a[n - 1] || 0), 'Trough stop', o.exitC, 'dotted', 1);
    }
    return o.finish();
  },
};

// ================================================================== 06 Multi-Timeframe EMA Trade Execution Checklist
export const ema_playbook = {
  id: 'ema_playbook',
  short: 'EMA Playbook',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'minScore', title: 'Minimum scorecard (A-F)', type: 'int', defval: 55, minval: 0, maxval: 100 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'atrMult', title: 'Stop ATR multiple', type: 'float', defval: 2.0, minval: 0.5, maxval: 6, step: 0.1 },
    { key: 't1R', title: 'Target 1 (R)', type: 'float', defval: 1.5, minval: 0.1, maxval: 20, step: 0.1 },
    { key: 't2R', title: 'Target 2 / runner (R)', type: 'float', defval: 3.0, minval: 0.2, maxval: 30, step: 0.1 },
    { key: 'rsiLen', title: 'RSI length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'volLen', title: 'Volume average length', type: 'int', defval: 20, minval: 5, maxval: 100 },
    { key: 'showSupports', title: 'Show supporting EMAs', type: 'bool', defval: true },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close, volume } = bars;
    const m = aggregate(bars, 'M'), w = aggregate(bars, 'W');
    const mM50 = mapCompleted(m, ema(m.close, 50), n);
    const wE20raw = ema(w.close, 20), wE50raw = ema(w.close, 50), wE200raw = ema(w.close, 200);
    const wE20 = mapCompleted(w, wE20raw, n), wE50 = mapCompleted(w, wE50raw, n), wE200 = mapCompleted(w, wE200raw, n);
    const wC = mapCompleted(w, w.close, n), wL = mapCompleted(w, w.low, n);
    const wRiseArr = new Float64Array(w.length);
    for (let j = 1; j < w.length; j++) wRiseArr[j] = fin(wE20raw[j]) && fin(wE20raw[j - 1]) && wE20raw[j] > wE20raw[j - 1] ? 1 : 0;
    const wRise = mapCompleted(w, wRiseArr, n);
    const dE20 = ema(close, 20), dE50 = ema(close, 50), dE200 = ema(close, 200);
    const a = atr(bars, inp.atrLen), r = rsi(close, inp.rsiLen), vAvg = sma(volume, inp.volLen);
    const o = output(n, inp);
    if (inp.showSupports) {
      o.support('Daily EMA 20', dE20, SUPPORTS.blue, 1);
      o.support('Daily EMA 50', dE50, SUPPORTS.blue, 1);
      o.support('Weekly EMA 50', wE50, SUPPORTS.purple, 1);
      o.support('Weekly EMA 200', wE200, SUPPORTS.purple, 1);
      o.support('Monthly EMA 50', mM50, SUPPORTS.amber, 1);
    }
    o.sub(`RSI ${inp.rsiLen}`, r, SUPPORTS.purple);

    let inPos = false, entry = 0, stop = 0, t1 = 0, t2 = 0, t1Hit = false, stratAt = '', gradeAt = '';
    for (let i = 1; i < n; i++) {
      const mOK = fin(mM50[i]) && close[i] > mM50[i];
      const w200OK = fin(wE200[i]) && fin(wC[i]) && wC[i] > wE200[i];
      const w50OK = fin(wE50[i]) && fin(wC[i]) && wC[i] > wE50[i];
      let total = 0;
      if (mOK) total += 20;
      if (w200OK) total += 15;
      if (w50OK) total += 10;
      if (fin(dE50[i]) && close[i] > dE50[i]) total += 15;
      if (fin(dE50[i]) && fin(dE200[i]) && dE50[i] > dE200[i]) total += 10;
      if (fin(r[i]) && r[i] > 50) total += 15;
      if (fin(vAvg[i]) && volume[i] > vAvg[i]) total += 15;
      const grade = gradeOf(total);
      const s1 = mOK && w200OK && fin(dE20[i]) && fin(a[i]) && low[i] <= dE20[i] + a[i] && close[i] > dE20[i] && dE20[i] > dE20[i - 1] && close[i] > open[i];
      const s2 = w50OK && fin(wE50[i - 1]) && wC[i - 1] <= wE50[i - 1] && fin(wC[i - 1]);
      const s3 = wRise[i] === 1 && fin(wE20[i]) && wC[i] > wE20[i] && fin(dE20[i]) && fin(dE50[i]) && dE20[i] > dE50[i] && dE20[i - 1] <= dE50[i - 1];
      const zone = fin(wE50[i]) && fin(wE200[i]) ? (wE50[i] + wE200[i]) / 2 : NaN;
      const s5 = fin(zone) && Math.abs(wE50[i] - wE200[i]) / wE50[i] <= 0.03 && fin(wL[i]) && wL[i] >= zone * 0.97 && wL[i] <= zone * 1.03 && fin(wC[i]) && wC[i] > wE50[i];
      const s6 = mOK && fin(wL[i]) && fin(wE50[i]) && wL[i] <= wE50[i] * 1.02 && wL[i] >= wE50[i] * 0.98 && wC[i] > wE50[i];
      const strat = s1 ? 'S1' : s2 ? 'S2' : s3 ? 'S3' : s5 ? 'S5' : s6 ? 'S6' : '';
      if (!inPos) {
        if (strat && total >= inp.minScore && fin(a[i]) && a[i] > 0) {
          entry = close[i]; stop = Math.min(low[i], entry - inp.atrMult * a[i]); const risk = entry - stop;
          if (risk > 0) {
            inPos = true; t1 = entry + inp.t1R * risk; t2 = entry + inp.t2R * risk; t1Hit = false;
            stratAt = strat; gradeAt = grade;
            o.entry(i, entry, `${strat} Entry [${grade} ${total}]`);
          }
        }
      } else if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
      else if (high[i] >= t2) { o.target(i, t2, 'Target 2'); inPos = false; }
      else if (!t1Hit && high[i] >= t1) { o.target(i, t1, 'Target 1'); t1Hit = true; }
      else if (t1Hit && fin(dE20[i]) && close[i] < dE20[i]) { o.exit(i, close[i], 'Runner trail'); inPos = false; }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(t1, t1Hit ? 'Target 1 (hit)' : 'Target 1', o.targetC, t1Hit ? 'dotted' : 'dashed', 1);
      o.hline(t2, 'Target 2 / runner', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 07 EMA-VCP Positional Strategy
export const ema_vcp = {
  id: 'ema_vcp',
  short: 'EMA-VCP',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'weeklyMa', title: 'Weekly MA length', type: 'int', defval: 30, minval: 5, maxval: 60 },
    { key: 'minWeeklyScore', title: 'Minimum weekly score (/40)', type: 'int', defval: 20, minval: 0, maxval: 40 },
    { key: 'emaFast', title: 'Daily fast EMA', type: 'int', defval: 21, minval: 2, maxval: 100 },
    { key: 'emaSlow', title: 'Daily slow EMA', type: 'int', defval: 50, minval: 5, maxval: 200 },
    { key: 'volLen', title: 'Volume average length', type: 'int', defval: 20, minval: 5, maxval: 100 },
    { key: 'volMult', title: 'Breakout volume (x avg)', type: 'float', defval: 1.5, minval: 0.5, maxval: 6, step: 0.1 },
    { key: 'pivotLookback', title: 'Pivot lookback (bars)', type: 'int', defval: 60, minval: 10, maxval: 200 },
    { key: 'maxRiskPct', title: 'Maximum risk %', type: 'float', defval: 8, minval: 1, maxval: 30, step: 0.5 },
    { key: 'minGradeScore', title: 'Minimum combined score (/100)', type: 'int', defval: 60, minval: 0, maxval: 100 },
    { key: 't1R', title: 'Target 1 (R)', type: 'float', defval: 1.5, minval: 0.1, maxval: 20, step: 0.1 },
    { key: 'rr', title: 'Target 2 (R)', type: 'float', defval: 3.0, minval: 0.2, maxval: 30, step: 0.1 },
  ],
  compute({ bars, n, inputs: inp }) {
    const { high, low, close, volume } = bars;
    const w = aggregate(bars, 'W');
    const wma = sma(w.close, inp.weeklyMa);
    const whi52 = rollingMax(w.high, 52);
    const wScore = new Float64Array(w.length);
    for (let j = 0; j < w.length; j++) {
      let sc = 0;
      if (fin(wma[j]) && w.close[j] > wma[j]) sc += 10;
      const back = Math.max(0, j - 13);
      if (j >= 1 && fin(wma[j]) && fin(wma[j - 1]) && wma[j] > wma[j - 1] && w.close[j] > w.close[back] && w.low[j] > w.low[back]) sc += 10;
      if (fin(whi52[j]) && w.close[j] >= 0.85 * whi52[j]) sc += 10;
      if (j >= 26 && w.close[j] > w.close[j - 26]) sc += 5;
      let up = 0, dn = 0;
      for (let k = Math.max(1, j - 12); k <= j; k++) { if (w.close[k] >= w.close[k - 1]) up += w.volume[k]; else dn += w.volume[k]; }
      if (up > dn) sc += 5;
      wScore[j] = sc;
    }
    const wmaD = mapCompleted(w, wma, n);
    const wScoreD = mapCompleted(w, wScore, n);
    const eF = ema(close, inp.emaFast), eS = ema(close, inp.emaSlow);
    const a = atr(bars, 14), volAvg = sma(volume, inp.volLen), vol5 = sma(volume, 5);
    const hi52 = rollingMax(high, 252);
    const piv = pivotList(bars, 2, 2);
    const o = output(n, inp);
    o.support(`${inp.weeklyMa}-week MA`, wmaD, SUPPORTS.purple, 2);
    o.support(`EMA ${inp.emaFast}`, eF, SUPPORTS.blue, 1);
    o.support(`EMA ${inp.emaSlow}`, eS, SUPPORTS.blue, 1);
    o.sub('Volume', volume, SUPPORTS.muted, 'histogram');
    o.sub('Volume average', volAvg, SUPPORTS.amber, 'line', 1);

    const confirmed = [];
    let ptr = 0, inPos = false, entry = 0, stop = 0, t1 = 0, target = 0, t1Hit = false;
    for (let i = 0; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      const recent = confirmed.filter((p) => p.i >= i - inp.pivotLookback);
      const legs = [];
      for (let k = 0; k + 1 < recent.length; k++) {
        const A = recent[k], B = recent[k + 1];
        if (A.type === 'H' && B.type === 'L' && A.i < B.i) legs.push({ hi: A.price, lo: B.price, depth: (A.price - B.price) / A.price });
      }
      let pivot = NaN, finalLow = NaN;
      for (let k = recent.length - 1; k >= 0; k--) if (recent[k].type === 'H' && recent[k].i <= i - 2) { pivot = recent[k].price; break; }
      for (let k = recent.length - 1; k >= 0; k--) if (recent[k].type === 'L' && recent[k].i <= i - 2) { finalLow = recent[k].price; break; }
      const tightening = legs.length >= 2 && legs[legs.length - 1].depth < legs[legs.length - 2].depth;
      let daily = 0;
      if (fin(eF[i]) && close[i] > eF[i] && eF[i] > eF[i - 1]) daily += 15;
      if (tightening) daily += 15;
      if (fin(vol5[i]) && fin(volAvg[i]) && vol5[i] < 0.8 * volAvg[i]) daily += 10;
      const volOK = fin(volAvg[i]) && volume[i] >= inp.volMult * volAvg[i];
      const breakout = fin(pivot) && close[i] > pivot && volOK && fin(eF[i]) && close[i] > eF[i] && fin(eS[i]) && close[i] > eS[i];
      if (breakout) daily += 20;
      const weekScore = fin(wScoreD[i]) ? wScoreD[i] : 0;
      const total = weekScore + daily;
      const grade = total >= 90 ? 'A' : total >= 75 ? 'B' : total >= 60 ? 'C' : 'X';
      const trendGate = fin(close[i]) && fin(eF[i]) && close[i] > eF[i] && fin(hi52[i]) && close[i] >= 0.70 * hi52[i];
      if (inPos) {
        if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
        else if (high[i] >= target) { o.target(i, target, 'Target 2'); inPos = false; }
        else if (!t1Hit && high[i] >= t1) { o.target(i, t1, 'Target 1'); t1Hit = true; }
        continue;
      }
      if (breakout && trendGate && weekScore >= inp.minWeeklyScore && total >= inp.minGradeScore) {
        entry = close[i];
        stop = Math.min(fin(finalLow) ? finalLow : low[i], low[i]);
        const risk = entry - stop;
        if (risk > 0 && risk / entry * 100 <= inp.maxRiskPct) {
          inPos = true; t1 = entry + inp.t1R * risk; target = entry + inp.rr * risk; t1Hit = false;
          o.entry(i, entry, `${grade} Entry [${total}]`);
        }
      }
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(t1, t1Hit ? 'Target 1 (hit)' : 'Target 1', o.targetC, t1Hit ? 'dotted' : 'dashed', 1);
      o.hline(target, 'Target 2', o.targetC, 'dashed', 1);
    }
    return o.finish();
  },
};

// ================================================================== 08 Master Support & Resistance Framework
export const msr = {
  id: 'msr',
  short: 'Master S/R',
  category: 'technical',
  inputs: [
    ...signalColorInputs,
    { key: 'swingLen', title: 'Swing stop lookback (bars)', type: 'int', defval: 10, minval: 3, maxval: 60 },
    { key: 'atrLen', title: 'ATR length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'adxLen', title: 'ADX length', type: 'int', defval: 14, minval: 2, maxval: 60 },
    { key: 'zoneTolPct', title: 'Zone tolerance %', type: 'float', defval: 1.5, minval: 0.2, maxval: 10, step: 0.1 },
    { key: 'minRR', title: 'Minimum R:R', type: 'float', defval: 2.0, minval: 0.5, maxval: 10, step: 0.1 },
    { key: 'rrFallback', title: 'Fallback target (R)', type: 'float', defval: 2.5, minval: 0.5, maxval: 20, step: 0.1 },
    { key: 'minScore', title: 'Minimum checklist score (/100)', type: 'int', defval: 70, minval: 0, maxval: 100 },
    { key: 'allowShort', title: 'Allow short setups', type: 'bool', defval: true },
  ],
  compute({ bars, n, inputs: inp }) {
    const { open, high, low, close } = bars;
    const a = atr(bars, inp.atrLen), ad = adx(bars, inp.adxLen);
    const w = aggregate(bars, 'W');
    const wE20raw = ema(w.close, 20);
    const wE20 = mapCompleted(w, wE20raw, n), wC = mapCompleted(w, w.close, n);
    const wRiseArr = new Float64Array(w.length);
    for (let j = 1; j < w.length; j++) wRiseArr[j] = fin(wE20raw[j]) && fin(wE20raw[j - 1]) && wE20raw[j] > wE20raw[j - 1] ? 1 : 0;
    const wRise = mapCompleted(w, wRiseArr, n);
    const swingLo = rollingMin(low, inp.swingLen), swingHi = rollingMax(high, inp.swingLen);
    const piv = pivotList(bars, 2, 2);
    const o = output(n, inp);
    o.support('Weekly EMA 20', wE20, SUPPORTS.purple, 2);
    o.sub(`ADX ${inp.adxLen}`, ad, SUPPORTS.muted, 'line', 1);
    const shortEntryShape = { title: 'Short entry', style: 'triangledown', location: 'abovebar', color: o.entryC, size: 'small', points: [] };
    const shortExitShape = { title: 'Short exit / stop', style: 'triangleup', location: 'belowbar', color: o.exitC, size: 'small', points: [] };
    const shortTargetShape = { title: 'Short target hit', style: 'circle', location: 'belowbar', color: o.targetC, size: 'small', points: [] };
    o.extraShapes.push(shortEntryShape, shortExitShape, shortTargetShape);

    const confirmed = [];
    let ptr = 0, inPos = false, dir = 0, stop = 0, target = 0, lastSupport = NaN, lastResist = NaN;
    for (let i = 5; i < n; i++) {
      while (ptr < piv.length && piv[ptr].confirm <= i) confirmed.push(piv[ptr++]);
      const recent = confirmed.filter((p) => p.i >= i - 120);
      const hs = recent.filter((p) => p.type === 'H'), ls = recent.filter((p) => p.type === 'L');
      const tol = inp.zoneTolPct / 100;
      // nearest support (below price) and resistance (above price), with their touch counts
      let sup = NaN, supT = 0, res = NaN, resT = 0;
      for (const p of ls) {
        if (p.price > close[i] * 1.005) continue;
        if (!fin(sup) || p.price > sup) sup = p.price;
      }
      if (fin(sup)) for (const p of ls) if (Math.abs(p.price - sup) / sup <= tol) supT++;
      for (const p of hs) {
        if (p.price < close[i] * 0.995) continue;
        if (!fin(res) || p.price < res) res = p.price;
      }
      if (fin(res)) for (const p of hs) if (Math.abs(p.price - res) / res <= tol) resT++;
      lastSupport = sup; lastResist = res;
      const upStruct = hs.length >= 2 && ls.length >= 2 && hs[hs.length - 1].price > hs[hs.length - 2].price && ls[ls.length - 1].price > ls[ls.length - 2].price;
      const dnStruct = hs.length >= 2 && ls.length >= 2 && hs[hs.length - 1].price < hs[hs.length - 2].price && ls[ls.length - 1].price < ls[ls.length - 2].price;
      const mtfUp = fin(wE20[i]) && fin(wC[i]) && wC[i] > wE20[i] && wRise[i] === 1;
      const mtfDn = fin(wE20[i]) && fin(wC[i]) && wC[i] < wE20[i];
      const dirLong = mtfUp || !mtfDn;
      if (inPos) {
        if (dir > 0) {
          if (low[i] <= stop) { o.exit(i, stop, 'Stop'); inPos = false; }
          else if (high[i] >= target) { o.target(i, target, 'Target'); inPos = false; }
        } else {
          if (high[i] >= stop) { shortExitShape.points.push({ i, text: `Stop ${stop.toFixed(2)}`, color: o.exitC }); o.exitAt[i] = 1; inPos = false; }
          else if (low[i] <= target) { shortTargetShape.points.push({ i, text: `Target ${target.toFixed(2)}`, color: o.targetC }); o.exitAt[i] = 1; inPos = false; }
        }
        if (inPos) continue;
      }
      if (!fin(a[i]) || !fin(ad[i])) continue;
      const long = dirLong;
      if (!long && !inp.allowShort) continue;
      const zone = long ? sup : res, zoneT = long ? supT : resT;
      if (!fin(zone)) continue;
      const dist = long ? (close[i] - zone) / zone * 100 : (zone - close[i]) / zone * 100;
      const areaScore = dist >= -0.5 && dist <= inp.zoneTolPct * 2 ? 15 : dist <= inp.zoneTolPct * 4 ? 8 : 0;
      const zoneScore = zoneT >= 2 ? 20 : zoneT === 1 ? 10 : 0;
      const aligned = long ? upStruct : dnStruct;
      const biasScore = aligned ? (ad[i] > 20 ? 15 : 10) : 0;
      const body = Math.abs(close[i] - open[i]), range = Math.max(1e-9, high[i] - low[i]);
      const engulfBull = close[i] > open[i] && i > 0 && open[i] <= close[i - 1] && close[i] >= open[i - 1] && close[i - 1] < open[i - 1];
      const engulfBear = close[i] < open[i] && i > 0 && open[i] >= close[i - 1] && close[i] <= open[i - 1] && close[i - 1] > open[i - 1];
      const confirm = long
        ? (engulfBull || (close[i] > open[i] && close[i] >= high[i - 1]) || (close[i] > open[i] && (close[i] - low[i]) >= 0.6 * range))
        : (engulfBear || (close[i] < open[i] && close[i] <= low[i - 1]) || (close[i] < open[i] && (high[i] - close[i]) >= 0.6 * range));
      const confirmScore = confirm ? 15 : 0;
      let s, t, rr;
      if (long) {
        s = swingLo[i] - 1.0 * a[i]; const risk = close[i] - s; if (!(risk > 0)) continue;
        const cands = hs.filter((p) => p.price > close[i] + risk).map((p) => p.price);
        t = cands.length ? Math.min(...cands) : close[i] + inp.rrFallback * risk;
        rr = (t - close[i]) / risk;
      } else {
        s = swingHi[i] + 1.0 * a[i]; const risk = s - close[i]; if (!(risk > 0)) continue;
        const cands = ls.filter((p) => p.price < close[i] - risk).map((p) => p.price);
        t = cands.length ? Math.max(...cands) : close[i] - inp.rrFallback * risk;
        rr = (close[i] - t) / risk;
      }
      const rrScore = rr >= inp.minRR ? 20 : Math.max(0, Math.round(20 * rr / inp.minRR));
      const mtfScore = long ? (mtfUp ? 15 : 0) : (mtfDn ? 15 : 0);
      const total = zoneScore + biasScore + areaScore + confirmScore + rrScore + mtfScore;
      if (total < inp.minScore || rr < inp.minRR || !confirm || zoneT < 1 || areaScore === 0) continue;
      const grade = total >= 90 ? 'A+' : total >= 80 ? 'A' : total >= 70 ? 'B' : total >= 60 ? 'C' : 'D';
      if (long) o.entry(i, close[i], `Long [${grade} ${total}]`);
      else { shortEntryShape.points.push({ i, text: `Short [${grade} ${total}] ${close[i].toFixed(2)}`, color: o.entryC }); o.entryAt[i] = 1; }
      inPos = true; dir = long ? 1 : -1; stop = s; target = t;
    }
    if (inPos) {
      o.hline(stop, 'Stop', o.exitC, 'dashed', 1);
      o.hline(target, 'Target', o.targetC, 'dashed', 1);
    }
    if (fin(lastSupport)) o.hline(lastSupport, 'Support zone', SUPPORTS.blue, 'dotted', 1);
    if (fin(lastResist)) o.hline(lastResist, 'Resistance zone', SUPPORTS.blue, 'dotted', 1);
    return o.finish();
  },
};
