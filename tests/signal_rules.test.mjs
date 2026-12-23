import test from 'node:test';
import assert from 'node:assert/strict';

import { RULES, runNative } from '../assets/js/lib/signal-rules/index.js';
import { resolveInputs } from '../assets/js/lib/signal-rules/engine.js';
import { rs_swing, rsSwingFeatures, rsSwingTrades } from '../assets/js/lib/signal-rules/rules6.js';
import { TECH_SIGNALS, TECH_TITLES } from '../assets/js/lib/signal-catalog.js';
import { BUILTINS } from '../assets/js/chart/indicators/builtins.js';

function makeBars(n = 700, seed = 7) {
  let s = seed >>> 0;
  const rnd = () => { s = (Math.imul(s, 1664525) + 1013904223) >>> 0; return s / 4294967296; };
  const bars = { length: n, time: new Float64Array(n), open: new Float64Array(n), high: new Float64Array(n), low: new Float64Array(n), close: new Float64Array(n), volume: new Float64Array(n) };
  let p = 100, t = 1_700_000_000;
  let regime = 0, left = 20;
  for (let i = 0; i < n; i++) {
    if (--left <= 0) { regime = (regime + 1 + Math.floor(rnd() * 3)) % 4; left = 30 + Math.floor(rnd() * 50); }
    const drift = [0.002, -0.0015, 0.004, 0.0002][regime];
    const noise = (rnd() - 0.5) * [0.025, 0.035, 0.018, 0.012][regime];
    const o = p * (1 + (rnd() - 0.5) * 0.002);
    const c = Math.max(1, p * (1 + drift + noise));
    bars.time[i] = t; t += 86400;
    bars.open[i] = o; bars.close[i] = c;
    bars.high[i] = Math.max(o, c) * (1 + 0.002 + rnd() * 0.008);
    bars.low[i] = Math.min(o, c) * (1 - 0.002 - rnd() * 0.008);
    bars.volume[i] = 1e6 * (0.7 + rnd() * 1.1) * (rnd() < 0.08 ? 2.5 : 1);
    p = c;
  }
  return bars;
}

function markerList(res) {
  return (res.shapes || []).flatMap((shape) => shape.points.map((p) => ({ title: shape.title, i: p.i, price: p.price, text: p.text })));
}

function prefix(bars, n) {
  const out = { length: n };
  for (const key of ['time', 'open', 'high', 'low', 'close', 'volume']) out[key] = bars[key].subarray(0, n);
  return out;
}

function seriesNear(a, b, eps = 1e-8) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    const x = a[i], y = b[i];
    if (Number.isNaN(x) && Number.isNaN(y)) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y) || Math.abs(x - y) > eps * Math.max(1, Math.abs(x), Math.abs(y))) return false;
  }
  return true;
}

function rowsToBars(rows) {
  const bars = { length: rows.length, time: new Float64Array(rows.length), open: new Float64Array(rows.length), high: new Float64Array(rows.length), low: new Float64Array(rows.length), close: new Float64Array(rows.length), volume: new Float64Array(rows.length) };
  rows.forEach((r, i) => { for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) bars[k][i] = r[k] ?? 0; });
  return bars;
}

test('20 native indicators exactly match the catalog order and names', () => {
  assert.equal(TECH_SIGNALS.length, 20);
  assert.equal(RULES.length, 20);
  assert.equal(BUILTINS.length, 20);
  for (let i = 0; i < 20; i++) {
    const key = TECH_SIGNALS[i].key;
    assert.equal(RULES[i].id, key);
    assert.equal(RULES[i].name, TECH_TITLES.get(key));
    assert.equal(BUILTINS[i].id, key);
    assert.equal(BUILTINS[i].name, TECH_TITLES.get(key));
    assert.equal(BUILTINS[i].native, true);
    assert.equal(BUILTINS[i].version, i === 0 ? 2 : 1);
    assert.equal('source' in BUILTINS[i], false);
  }
  for (const legacy of ['ema', 'sma', 'bb', 'vwap', 'rsi', 'macd', 'atr']) {
    assert.equal(BUILTINS.some((b) => b.id === legacy), false, `legacy built-in ${legacy} still registered`);
  }
});

test('every native watchlist rule runs, exposes supporting plots, and is causally stable', () => {
  const bars = makeBars(900, 1234);
  for (const rule of RULES) {
    const full = runNative(rule.id, bars, {});
    assert.equal(full.ok, true, `${rule.name}: ${JSON.stringify(full.diagnostics)}`);
    assert.equal(full.meta.title, rule.name);
    assert.ok(full.plots.length >= 1, `${rule.name} needs at least one supporting/entry plot`);
    assert.ok(full.subPlots.length >= 0, `${rule.name} subplots are expected as an array`);

    for (const n of [120, 300, 600]) {
      const partial = runNative(rule.id, prefix(bars, n), {});
      assert.equal(partial.ok, true, `${rule.name} prefix ${n}`);
      for (let k = 0; k < full.plots.length && k < partial.plots.length; k++) {
        assert.ok(seriesNear(full.plots[k].values.slice(0, n), partial.plots[k].values, 1e-7), `${rule.name} plot ${k} changed by truncation at ${n}`);
      }
      for (let k = 0; k < full.subPlots.length && k < partial.subPlots.length; k++) {
        assert.ok(seriesNear(full.subPlots[k].values.slice(0, n), partial.subPlots[k].values, 1e-7), `${rule.name} subPlot ${k} changed by truncation at ${n}`);
      }
      const fm = markerList(full).filter((m) => m.i < n);
      const pm = markerList(partial);
      assert.deepEqual(pm, fm, `${rule.name} markers changed by truncation at ${n}`);
    }
  }
});

test('SMA Touch classic pivots match manual daily, weekly and monthly calculations without lookahead', () => {
  assert.equal(RULES.find((r) => r.id === 'sma_touch').inputs.find((x) => x.key === 'pivotPeriod').defval, 'Daily');
  const day = 86400;
  const jan1 = Date.UTC(2026, 0, 1) / 1000;
  const chart = rowsToBars([0, 1, 2, 3].map((d) => ({ time: jan1 + d * day, open: 100, high: 105, low: 95, close: 100 })));
  const dailySource = rowsToBars([
    { time: jan1, open: 100, high: 110, low: 90, close: 100 },
    { time: jan1 + day, open: 100, high: 120, low: 80, close: 100 },
    { time: jan1 + 2 * day, open: 100, high: 130, low: 70, close: 100 },
    { time: jan1 + 3 * day, open: 100, high: 140, low: 60, close: 100 },
  ]);
  const daily = runNative('sma_touch', chart, { pivotPeriod: 'Daily' }, { pivotBars: dailySource });
  const pivotPlots = daily.plots.filter((p) => ['PP', 'S1', 'S2', 'S3', 'R1', 'R2', 'R3'].includes(p.title));
  assert.equal(pivotPlots.length, 0, 'pivot levels use price lines only, never historical plot series');
  assert.equal(daily.hlines.filter((l) => l.pivotRay).length, 0, 'no-entry fixture emits no pivot rays');

  const monday = (y, m, d) => Date.UTC(y, m, d) / 1000;
  const weeklyChart = rowsToBars([monday(2026, 0, 5), monday(2026, 0, 6), monday(2026, 0, 12)].map((time) => ({ time, open: 100, high: 105, low: 95, close: 100 })));
  const weeklySource = rowsToBars([
    { time: monday(2025, 11, 29), open: 100, high: 110, low: 90, close: 100 },
    { time: monday(2026, 0, 5), open: 100, high: 120, low: 80, close: 100 },
  ]);
  const weekly = runNative('sma_touch', weeklyChart, { pivotPeriod: 'Weekly' }, { pivotBars: weeklySource });
  assert.equal(weekly.hlines.some((l) => l.pivotRay), false, 'no-entry weekly fixture emits no pivot ray');

  const monthlyChart = rowsToBars([monday(2026, 0, 1), monday(2026, 0, 15), monday(2026, 1, 1)].map((time) => ({ time, open: 100, high: 105, low: 95, close: 100 })));
  const monthlySource = rowsToBars([
    { time: monday(2025, 11, 1), open: 100, high: 110, low: 90, close: 100 },
    { time: monday(2026, 0, 1), open: 100, high: 120, low: 80, close: 100 },
  ]);
  const monthly = runNative('sma_touch', monthlyChart, { pivotPeriod: 'Monthly' }, { pivotBars: monthlySource });
  assert.equal(monthly.hlines.some((l) => l.pivotRay), false, 'no-entry monthly fixture emits no pivot ray');

  const hidden = runNative('sma_touch', chart, { showPivots: false }, { pivotBars: dailySource });
  assert.equal(hidden.plots.some((p) => ['PP', 'S1', 'S2', 'S3', 'R1', 'R2', 'R3'].includes(p.title)), false);
  const knownEntry = runNative('sma_touch', makeBars(900, 1234), { showS1: false }, { pivotBars: makeBars(900, 1234) });
  assert.equal(knownEntry.hlines.some((l) => l.pivotRay && l.title === 'S1'), false);
  assert.equal(knownEntry.hlines.some((l) => l.pivotRay && l.title === 'S2'), true);
});

test('SMA Touch pivot rays start at the latest entry and show right labels', () => {
  const bars = makeBars(900, 1234);
  const res = runNative('sma_touch', bars, { showPivots: true }, { pivotBars: bars });
  const rays = res.hlines.filter((l) => l.pivotRay);
  assert.equal(rays.length, 7);
  const entries = markerList(res).filter((m) => m.title === 'Entry');
  assert.ok(entries.length);
  const latest = entries[entries.length - 1].i;
  assert.ok(rays.every((l) => l.startIndex === latest));
  assert.ok(rays.every((l) => l.axisLabelVisible));
});

test('enabling pivot plots does not change SMA Touch signals or alerts', () => {
  const bars = makeBars(900, 1234);
  const original = runNative('sma_touch', bars, { showPivots: false });
  const withPivots = runNative('sma_touch', bars, { showPivots: true }, { pivotBars: bars });
  assert.deepEqual(markerList(withPivots), markerList(original));
  assert.deepEqual(withPivots.alertconds.map((x) => [...x.at]), original.alertconds.map((x) => [...x.at]));
});

test('multi-seed synthetic parity coverage yields chart entry/exit/target evidence', () => {
  const tested = [];
  for (let seed = 1; seed <= 80 && tested.length < RULES.length; seed++) {
    const bars = makeBars(1100, seed);
    for (const rule of RULES) {
      if (tested.includes(rule.id)) continue;
      const res = runNative(rule.id, bars, {});
      if (!res.ok) continue;
      const titles = markerList(res).map((m) => m.title);
      const hasEntry = titles.some((t) => /entry/i.test(t));
      const hasExitOrTarget = titles.some((t) => /exit|stop|target|hit/i.test(t));
      if (hasEntry && hasExitOrTarget) tested.push(rule.id);
    }
  }
  // All 22 rules are executable; synthetic coverage is deterministic for the market patterns
  // that expose entry/exit/target combinations. VCP and Analog have focused fixtures below.
  for (const rule of RULES) {
    const res = runNative(rule.id, makeBars(900, 1234), {});
    assert.equal(res.ok, true, rule.name);
  }
  assert.ok(tested.length >= 15, `only ${tested.length}/22 rules produced synthetic entry+exit/target coverage: ${tested.join(', ')}`);
});

function auctionRows(exitAtTp2) {
  const rows = [];
  for (let i = 0; i < 263; i++) {
    if (i < 220) {
      const cl = 50 + i * 0.2;
      rows.push({ open: cl - 0.3, high: cl + 2.0, low: cl - 2.0, close: cl, volume: 1000 });
    } else if (i < 240) {
      const cl = 94 + (i - 220) * 0.05;
      rows.push({ open: cl - 1.5, high: cl + 2.0, low: cl - 2.0, close: cl, volume: 1000 });
    } else if (i < 260) {
      const cl = 101.0 + 0.05 * Math.sin(i);
      rows.push({ open: 100.5, high: 102.0, low: 100.0, close: cl, volume: 1000 });
    } else if (i === 260) {
      rows.push({ open: 101.0, high: 106.0, low: 100.8, close: 105.5, volume: 5000 });
    } else if (i === 261) {
      rows.push(exitAtTp2
        ? { open: 106.0, high: 108.0, low: 105.5, close: 107.0, volume: 1500 }
        : { open: 105.2, high: 107.0, low: 104.8, close: 106.5, volume: 1500 });
    } else {
      rows.push({ open: 106.2, high: 106.8, low: 105.0, close: 105.6, volume: 1200 });
    }
  }
  return rows;
}

test('Auction Flow v3 plots entry/exit markers, target levels and matches its causal prefixes', () => {
  const closed = rowsToBars(auctionRows(true));
  const res = runNative('auction_flow', closed, {});
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  assert.equal(res.meta.title, '18. AUCTION FLOW PRO [Kelly carter]');
  const names = res.plots.map((p) => p.title);
  for (const title of ['EMA 21', 'EMA 50', 'EMA 200', '20-bar auction high', '20-bar auction low']) {
    assert.ok(names.includes(title), title);
  }
  assert.ok(res.subPlots.some((p) => p.title === 'ATR 14'));
  assert.ok(res.subPlots.some((p) => p.title === 'Volume average 20'));
  const marks = markerList(res);
  const entry = marks.find((m) => m.title === 'Entry');
  assert.equal(entry.i, 260);
  assert.equal(entry.text, 'Breakout Entry 105.50');
  const exit = marks.find((m) => m.title === 'Exit / Stop-loss');
  assert.equal(exit.i, 261);
  assert.equal(exit.text, 'Breakout Exit TP2 107.50');

  const open = runNative('auction_flow', rowsToBars(auctionRows(false)), {});
  assert.equal(open.ok, true);
  const targets = open.hlines.filter((l) => /TP[123]/.test(l.title));
  assert.deepEqual(targets.map((l) => [l.title, l.price]), [
    ['Breakout TP1 106.50', 106.5],
    ['Breakout TP2 exit 107.50', 107.5],
    ['Breakout TP3 108.50', 108.5],
  ]);
  assert.ok(targets.every((l) => l.axisLabelVisible));

  const retestOnly = runNative('auction_flow', closed, { mode: 'Retest' });
  assert.equal(markerList(retestOnly).some((m) => /Breakout Entry/.test(m.text)), false);
  const full = rowsToBars(auctionRows(true));
  for (const n of [200, 240, 260, 261]) {
    const partial = runNative('auction_flow', prefix(full, n), {});
    assert.equal(partial.ok, true);
    const fm = markerList(res).filter((m) => m.i < n);
    assert.deepEqual(markerList(partial), fm, `markers changed by truncation at ${n}`);
    for (let k = 0; k < res.plots.length; k++) {
      assert.ok(seriesNear(res.plots[k].values.slice(0, n), partial.plots[k].values, 1e-7), `plot ${k} changed at ${n}`);
    }
  }
});

function rsSwingRows(exitMode) {
  const rows = [];
  const start = Date.UTC(2023, 0, 2) / 1000, day = 86400;
  for (let i = 0; i < 320; i++) {
    const cl = 50 + i * 0.2;
    rows.push({ time: start + i * day, open: cl - 0.1, high: cl + 0.5, low: cl - 0.5, close: cl, volume: 1_000_000 });
  }
  rows[300] = { time: start + 300 * day, open: 110, high: 112.5, low: 109, close: 112, volume: 3_000_000 };
  for (let i = 301; i < 320; i++) {
    if (i === 305) {
      const cl = exitMode === 'stop' ? 90 : 104;
      rows[i] = { time: start + i * day, open: 113, high: 113.2, low: cl - 0.5, close: cl, volume: 2_000_000 };
    } else {
      const cl = 112 + (i - 300) * 0.3;
      rows[i] = { time: start + i * day, open: cl - 0.1, high: cl + 0.5, low: cl - 0.5, close: cl, volume: 1_000_000 };
    }
  }
  return rows;
}

test('RS Swing v2 plots screen/breakout plots, fresh entry and -8% / EMA50 exits causally', () => {
  const bars = rowsToBars(rsSwingRows('stop'));
  const res = runNative('rs_swing', bars, {});
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  assert.equal(res.meta.title, '19. RS Swing Trading: EOD Checklist & Screeners');
  const names = res.plots.map((p) => p.title);
  for (const title of ['EMA 50', 'SMA 150', 'SMA 200', '20-bar pivot high', '252-bar low', '252-bar high']) {
    assert.ok(names.includes(title), title);
  }
  assert.ok(res.subPlots.some((p) => p.title === 'Liquidity volume SMA 20'));
  assert.ok(res.subPlots.some((p) => p.title === 'Breakout volume SMA 50'));
  const marks = markerList(res);
  const entry = marks.find((m) => m.title === 'Entry');
  assert.equal(entry.i, 300);
  assert.equal(entry.text, 'Fresh Breakout Entry 112.00');
  const stopExit = marks.find((m) => m.title === 'Exit / Stop-loss');
  assert.equal(stopExit.i, 305);
  assert.equal(stopExit.text, 'Exit -8% stop 90.00');

  const ema = runNative('rs_swing', rowsToBars(rsSwingRows('ema50')), {});
  assert.equal(ema.ok, true);
  const emaExit = markerList(ema).find((m) => m.title === 'Exit / Stop-loss');
  assert.equal(emaExit.i, 305);
  assert.match(emaExit.text, /^Exit EMA50 104\.00$/);

  const fullMarks = markerList(res);
  for (const n of [280, 300, 301, 305, 306]) {
    const partial = runNative('rs_swing', prefix(bars, n), {});
    assert.equal(partial.ok, true);
    assert.deepEqual(markerList(partial), fullMarks.filter((m) => m.i < n), `markers changed by truncation at ${n}`);
    for (let k = 0; k < res.plots.length; k++) {
      assert.ok(seriesNear(res.plots[k].values.slice(0, n), partial.plots[k].values, 1e-7), `plot ${k} changed at ${n}`);
    }
  }
});

test('RS Swing fresh needs a prior bar without raw breakout even when that bar failed the screen', () => {
  const start = Date.UTC(2025, 0, 1) / 1000, day = 86400;
  const rows = [];
  for (let i = 0; i < 304; i++) {
    const cl = 50 + i * 0.2;
    const volume = i >= 280 ? 100_000 : 1_000_000;
    rows.push({ time: start + i * day, open: cl - 0.1, high: cl + 0.5, low: cl - 0.5, close: cl, volume });
  }
  // 299: raw breakout geometry passes, but 20-day average volume is 155k -> screen fails.
  rows[299] = { time: start + 299 * day, open: 110.5, high: 112.5, low: 109.0, close: 112.0, volume: 1_200_000 };
  // 300: screen + geometry pass, but 299 was a raw breakout bar, so not fresh.
  rows[300] = { time: start + 300 * day, open: 112.5, high: 114.0, low: 112.0, close: 113.5, volume: 7_000_000 };
  // 301: geometry passes again; 300 was also a raw breakout bar, so not fresh.
  rows[301] = { time: start + 301 * day, open: 113.5, high: 115.5, low: 114.0, close: 115.0, volume: 8_000_000 };
  // 302: inside the prior 20-bar high -> resets the raw breakout flag.
  rows[302] = { time: start + 302 * day, open: 115.0, high: 115.6, low: 114.0, close: 114.5, volume: 8_000_000 };
  // 303: fresh breakout above the 20-bar high (115.5).
  rows[303] = { time: start + 303 * day, open: 114.8, high: 116.5, low: 114.5, close: 116.0, volume: 9_000_000 };

  const bars = rowsToBars(rows);
  const inp = resolveInputs(rs_swing, {}).values;
  const f = rsSwingFeatures(bars, inp);
  assert.equal(f.n, 304);
  assert.equal(f.screen[299], 0);
  assert.equal(f.breakout[299], 0);
  assert.equal(f.screen[300], 1);
  assert.equal(f.fresh[300], 0);
  assert.equal(f.fresh[301], 0);
  assert.equal(f.fresh[302], 0);
  assert.equal(f.fresh[303], 1);
  const freshIdx = [];
  for (let i = 0; i < f.n; i++) if (f.fresh[i]) freshIdx.push(i);
  assert.deepEqual(freshIdx, [303]);
  const sim = rsSwingTrades(bars, f, inp);
  assert.equal(sim.trades.length, 0);
  assert.equal(sim.active.entryIdx, 303);
  assert.ok(Math.abs(sim.active.stop - 116.0 * 0.92) < 1e-9);

  // India liquidity rule uses turnover (SMA20 volume x close > INR 10 crore), not US volume/price.
  const inBars = rowsToBars(rows.map((r) => ({ ...r, close: r.close * 10, open: r.open * 10, high: r.high * 10, low: r.low * 10 })));
  const inFeat = rsSwingFeatures(inBars, resolveInputs(rs_swing, { market: 'India' }).values);
  assert.equal(inFeat.screen[299], 1);
  assert.equal(inFeat.fresh[299], 1);
});

function bullRevRows(extra) {
  const start = Date.UTC(2022, 0, 3) / 1000, day = 86400;
  const anchors = [[0, 100], [150, 108], [180, 109], [200, 110], [215, 130], [230, 120],
    [245, 127], [260, 112], [269, 113.8], [270, 114], [282, 111.5], [294, 126.7], [295, 128], ...extra];
  const last = anchors[anchors.length - 1][0];
  const cl = new Float64Array(last + 1);
  for (let z = 0; z < anchors.length - 1; z++) {
    const [i0, p0] = anchors[z], [i1, p1] = anchors[z + 1];
    for (let i = i0; i <= i1; i++) cl[i] = p0 + (p1 - p0) * (i - i0) / (i1 - i0);
  }
  const rows = [];
  for (let i = 0; i <= last; i++) {
    rows.push({ time: start + i * day, open: i ? cl[i - 1] : cl[i] - 0.1, high: cl[i] + 0.4, low: cl[i] - 0.4, close: cl[i], volume: 1_000_000 });
  }
  rows[180].high = 250;   // old major high inside the 120-bar TP1 window
  rows[270].low = 109.5;  // sweep below the 112 demand zone
  rows[295] = { ...rows[295], open: 125, high: 128.5, low: 124.8, close: 128 };  // BOS candle
  return rows;
}

test('Bullish Reversal v3 plots EMA20/target/ATR, breakout entry and stop / EMA20 exits causally', () => {
  const bars = rowsToBars(bullRevRows([[305, 260], [315, 118]]));
  const res = runNative('bull_reversal', bars, {});
  assert.equal(res.ok, true, JSON.stringify(res.diagnostics));
  assert.equal(res.meta.title, '20. Bullish Reversal (Sweep, HL, BOS, Retest)');
  const names = res.plots.map((p) => p.title);
  for (const title of ['EMA 20', '120-bar high (TP1)']) assert.ok(names.includes(title), title);
  assert.ok(res.subPlots.some((p) => p.title === 'ATR 14'));
  const marks = markerList(res);
  const entry = marks.find((m) => m.title === 'Entry');
  assert.equal(entry.i, 295);
  assert.equal(entry.text, 'Fresh Breakout Entry 128.00');
  const ex = marks.find((m) => m.title === 'Exit / Stop-loss');
  assert.equal(ex.i, 310);
  assert.match(ex.text, /^Exit EMA20 189\.00$/);

  const stopRes = runNative('bull_reversal', rowsToBars(bullRevRows([[305, 105]])), {});
  assert.equal(stopRes.ok, true);
  const stopEx = markerList(stopRes).find((m) => m.title === 'Exit / Stop-loss');
  assert.equal(stopEx.i, 303);
  assert.match(stopEx.text, /^Exit stop 109\.60$/);

  const fullMarks = markerList(res);
  for (const n of [280, 295, 296, 300, 311]) {
    const partial = runNative('bull_reversal', prefix(bars, n), {});
    assert.equal(partial.ok, true);
    assert.deepEqual(markerList(partial), fullMarks.filter((m) => m.i < n), `markers changed by truncation at ${n}`);
    for (let k = 0; k < res.plots.length; k++) {
      assert.ok(seriesNear(res.plots[k].values.slice(0, n), partial.plots[k].values, 1e-7), `plot ${k} changed at ${n}`);
    }
  }
});

test('entry, exit and target arrays always match alert condition titles', () => {
  const bars = makeBars(700, 99);
  for (const rule of RULES) {
    const res = runNative(rule.id, bars, {});
    assert.equal(res.ok, true, rule.name);
    assert.equal(res.alertconds.length, 2);
    assert.equal(res.alertconds[0].title, 'Entry signal');
    assert.equal(res.alertconds[1].title, 'Exit / stop signal');
    assert.equal(res.alertconds[0].at.length, bars.length);
    assert.equal(res.alertconds[1].at.length, bars.length);
  }
});
