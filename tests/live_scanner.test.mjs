// Live Signal Scanner: pure scan logic, real rule parity on the last EOD candle, failure surfacing
// and the price refresh path. Synthetic bars only (no published data).
import test from 'node:test';
import assert from 'node:assert/strict';
import { output } from '../assets/js/lib/signal-rules/engine.js';
import { runNative } from '../assets/js/lib/signal-rules/index.js';
import { signalWatchlists, SIGNAL_KINDS } from '../assets/js/lib/live-scan.js';
import {
  signalKind, markerPrice, markerLabel, dayOf, lastBarDay, lastBarTriggers, priceIndex,
  eodSummary, staleMarkets, skippedLists, scanLive,
} from '../assets/js/lib/live-scan.js';
import { TECH_SIGNALS } from '../assets/js/lib/signal-catalog.js';
import { stockData } from '../assets/js/chart/data/stocks.js';

const START = Date.UTC(2024, 0, 1) / 1000;
const DAY = 86400;

// A bundle with a section for every one of the 20 signals (empty = list with no members today);
// a null override removes that section to simulate missing membership data.
function fullBundle(overrides = {}) {
  const signals = {};
  for (const s of TECH_SIGNALS) signals[s.key] = {};
  for (const [k, v] of Object.entries(overrides)) { if (v == null) delete signals[k]; else signals[k] = v; }
  return { signals };
}

function rowsToBars(rows, start = START) {
  const b = { length: rows.length, time: new Float64Array(rows.length), open: new Float64Array(rows.length), high: new Float64Array(rows.length), low: new Float64Array(rows.length), close: new Float64Array(rows.length), volume: new Float64Array(rows.length) };
  rows.forEach((r, i) => {
    b.time[i] = start + i * DAY;
    b.open[i] = r.open; b.high[i] = r.high; b.low[i] = r.low; b.close[i] = r.close; b.volume[i] = r.volume;
  });
  return b;
}

// Same fixture shape as signal_rules.test.mjs: the Auction Flow rule marks Breakout Entry 105.50
// on bar 260 and Breakout Exit TP2 107.50 on bar 261.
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

test('only Entry, Exit and Target chart markers map to signal kinds', () => {
  assert.deepEqual(SIGNAL_KINDS, ['Entry', 'Exit', 'Target']);
  assert.equal(signalKind('Entry'), 'Entry');
  assert.equal(signalKind('Exit / Stop-loss'), 'Exit');
  assert.equal(signalKind('Target hit'), 'Target');
  assert.equal(signalKind('Short entry'), 'Entry');
  assert.equal(signalKind('Short exit / stop'), 'Exit');
  assert.equal(signalKind('Short target hit'), 'Target');
  assert.equal(signalKind('Watch / Setup'), null);
  assert.equal(signalKind('Something else'), null);
  assert.equal(signalKind(undefined), null);
});

test('marker price is the marker own trigger price, parsed from label text when needed', () => {
  assert.equal(markerPrice({ price: 12.5, text: 'x' }), 12.5);
  assert.equal(markerPrice({ text: 'Breakout Entry 1468.60' }), 1468.6);
  assert.equal(markerPrice({ text: 'Breakout Entry 105.50' }), 105.5);
  assert.equal(markerPrice({ text: 'Exit -8% stop 123.45' }), 123.45);
  assert.equal(markerPrice({ text: 'Stop 0.4567' }), 0.4567);
  assert.equal(markerPrice({ text: 'no number here' }), null);
  assert.equal(markerPrice(null), null);
  assert.equal(markerLabel({ text: 'Breakout Entry 1468.60' }), 'Breakout Entry');
  assert.equal(markerLabel({ text: 'Exit -8% stop 123.45' }), 'Exit -8% stop');
  assert.equal(markerLabel({ text: 'Fresh Breakout Entry 88.20' }), 'Fresh Breakout Entry');
});

test('engine markers on the last bar only: Entry/Exit/Target kept, older bars and Watch dropped', () => {
  const n = 5;
  const bars = rowsToBars(Array.from({ length: n }, () => ({ open: 10, high: 11, low: 9, close: 10, volume: 100 })));
  const o = output(n, {});
  o.entry(n - 1, 1468.6, 'Breakout Entry');   // last bar: kept
  o.target(n - 1, 1616.3, 'Breakout TP1');    // last bar: kept (same stock, second trigger)
  o.watch(n - 1, 1435.4, 'Retest pending');   // Watch / Setup: never a signal
  o.entry(n - 2, 1400, 'Breakout Entry');     // earlier bar: excluded
  o.exit(n - 3, 1390, 'Stop');                // earlier bar: excluded
  o.exit(n - 1, 1450, 'Exit EMA50');          // last bar: kept
  const res = { ok: true, shapes: o.finish().shapes };
  const got = lastBarTriggers(res, bars);
  assert.deepEqual(got.map((t) => [t.kind, t.label, t.price]), [
    ['Entry', 'Breakout Entry', 1468.6],
    ['Exit', 'Exit EMA50', 1450],
    ['Target', 'Breakout TP1', 1616.3],
  ]);
  // Same result on an earlier prefix's last bar must not see the old markers either.
  assert.deepEqual(lastBarTriggers({ ok: true, shapes: o.finish().shapes }, bars).filter((t) => t.kind === 'Watch'), []);
  assert.deepEqual(lastBarTriggers({ ok: false, shapes: o.finish().shapes }, bars), []);
  assert.deepEqual(lastBarTriggers(res, { length: 0 }), []);
  assert.equal(dayOf(START), '2024-01-01');
  assert.equal(lastBarDay(bars), '2024-01-05');
  assert.equal(lastBarDay({ length: 0 }), null);
});

test('watchlists are the 20 catalog lists in order and missing bundle sections are flagged', () => {
  const bundle = { signals: { auction_flow: { IN: { records: [{ symbol: 'AEGISLOG' }, { ticker: 'old' }] } } } };
  const lists = signalWatchlists(bundle);
  assert.equal(lists.length, 20);
  assert.equal(lists[17].key, 'auction_flow');
  assert.equal(lists[17].index, 18);
  assert.equal(lists[17].title, '18. AUCTION FLOW PRO [Kelly carter]');
  assert.deepEqual(lists[17].symbols, ['AEGISLOG.NS', 'OLD.NS']);
  assert.equal(lists[17].present, true);
  assert.equal(lists[0].present, false);
  const idx = priceIndex({ markets: {
    US: { asof: '2026-12-24', symbols: [['AAA', 2, 1], ['BBB', 2, 2]] },
    IN: { asof: '2026-12-25T00:00:00Z', symbols: [['AEGISLOG.NS', 2, 3]] },
  } });
  assert.equal(idx.symbols.get('AEGISLOG.NS'), 'IN');
  assert.equal(idx.symbols.get('AAA'), 'US');
  assert.equal(idx.markets.IN.asof, '2026-12-25');
  assert.equal(idx.markets.US.symbols, 2);
  assert.deepEqual(skippedLists({ markets: { US: {}, IN: {} } }).map((x) => x.name), ['US top 500', 'India top 500']);
});

test('EOD date summary and stale-market detection', () => {
  assert.equal(eodSummary({ US: '2026-12-24', IN: '2026-12-24' }), '2026-12-24');
  assert.equal(eodSummary({ US: '2026-12-24', IN: '2026-12-25' }), 'US 2026-12-24 · India 2026-12-25');
  assert.equal(eodSummary({}), '');
  const now = Date.UTC(2026, 11, 26, 10, 0, 0);
  assert.deepEqual(staleMarkets({ US: '2026-12-22', IN: '2026-12-26' }, now, 4), []);
  assert.deepEqual(staleMarkets({ US: '2026-12-19', IN: '2026-12-24' }, now, 4), [{ market: 'US', date: '2026-12-19', days: 7 }]);
});

test('scanLive lists only the trigger on each market latest EOD candle, with marker price', async () => {
  const rows = auctionRows(true);
  const aegis = rowsToBars(rows.slice(0, 261));          // last bar 260: Breakout Entry 105.50
  // Same last-bar day, two extra older bars at the front: entry at original bar 260 is now history (index 258).
  const older = rowsToBars(rows.slice(2, 263));
  const latest = dayOf(aegis.time[260]);
  const bundle = fullBundle({ auction_flow: { IN: { records: [{ symbol: 'AEGISLOG' }, { symbol: 'OLD' }] } } });
  const data = { markets: {
    IN: { asof: latest, symbols: [['AEGISLOG.NS', 2, 1], ['OLD.NS', 2, 2]] },
    US: { asof: '2026-12-24', symbols: [['AAA', 2, 3]] },
  } };
  const bars = { 'AEGISLOG.NS': aegis, 'OLD.NS': older };
  const calls = [];
  const rep = await scanLive({
    bundle, data,
    getBars: async (s) => bars[s],
    runRule: (key, b) => { calls.push(key); return runNative(key, b, {}); },
    hasRule: () => true,
  });
  assert.deepEqual(calls, ['auction_flow', 'auction_flow']);
  assert.equal(rep.listsTotal, 20);
  assert.equal(rep.listsFailed, 0);
  assert.equal(rep.listsScanned, 20);
  assert.equal(rep.skippedCount, 2);
  assert.deepEqual(rep.skipped.map((x) => x.name), ['US top 500', 'India top 500']);
  assert.equal(rep.rows.length, 1);
  const r = rep.rows[0];
  assert.deepEqual({ date: r.date, watchlist: r.watchlist, stock: r.symbol, kind: r.kind, price: r.price, market: r.market },
    { date: latest, watchlist: '18. AUCTION FLOW PRO [Kelly carter]', stock: 'AEGISLOG.NS', kind: 'Entry', price: 105.5, market: 'IN' });
  assert.equal(r.text, 'Breakout Entry 105.50');
  assert.deepEqual(rep.counts, { Entry: 1, Exit: 0, Target: 0 });
  assert.equal(rep.symbolsTotal, 2);
  assert.equal(rep.symbolsScanned, 2);
  assert.equal(rep.failures.length, 0);
  assert.equal(rep.stale.length, 0);
});

test('scanLive surfaces stale bars, missing prices, failed and missing watchlists instead of no-signal', async () => {
  const rows = auctionRows(true);
  const fresh = rowsToBars(rows.slice(0, 261));
  const latest = dayOf(fresh.time[260]);
  // Same trigger (bar 260 = its own last bar) but dated one day earlier than the market's latest EOD.
  const staleBars = rowsToBars(rows.slice(0, 261), START - DAY);
  const bars = { 'AEGISLOG.NS': fresh, 'STALE.NS': staleBars, 'AAA': fresh };
  const bundle = fullBundle({
    auction_flow: { IN: { records: [{ symbol: 'AEGISLOG' }, { symbol: 'STALE' }, { symbol: 'NOPRICE' }, { symbol: 'BROKEN' }] } },
    vcp: { US: { records: [{ symbol: 'AAA' }] } },
    rs_swing: { US: { records: [{ symbol: 'AAA' }] } },
    mtf: null,
  });
  const data = { markets: {
    IN: { asof: latest, symbols: [['AEGISLOG.NS', 2, 1], ['STALE.NS', 2, 2], ['BROKEN.NS', 2, 3]] },
    US: { asof: latest, symbols: [['AAA', 2, 4]] },
  } };
  const rep = await scanLive({
    bundle, data,
    getBars: async (s) => {
      if (s === 'BROKEN.NS') throw new Error('network down');
      return bars[s];
    },
    runRule: (key, b) => {
      if (key === 'rs_swing') throw new Error('boom');
      return runNative(key, b, {});
    },
    hasRule: (key) => key !== 'vcp',
  });
  assert.equal(rep.listsTotal, 20);
  assert.equal(rep.listsFailed, 2);       // vcp: no rule, mtf: no bundle section
  assert.equal(rep.listsScanned, 18);
  const failedLists = rep.listReports.filter((x) => x.status === 'failed').map((x) => x.key).sort();
  assert.deepEqual(failedLists, ['mtf', 'vcp']);
  assert.ok(rep.failures.filter((f) => f.list).every((f) => f.error));
  assert.equal(rep.rows.length, 1);
  assert.equal(rep.rows[0].symbol, 'AEGISLOG.NS'); // the stale, missing, broken and failed ones never become rows
  assert.equal(rep.stale.length, 1);
  assert.deepEqual({ symbol: rep.stale[0].symbol, date: rep.stale[0].date, marketDate: rep.stale[0].marketDate },
    { symbol: 'STALE.NS', date: dayOf(staleBars.time[260]), marketDate: latest });
  const missing = rep.failures.filter((f) => !f.list);
  assert.deepEqual(missing.map((f) => [f.symbol, f.watchlist]).sort(), [
    ['AAA', '19. RS Swing Trading: EOD Checklist & Screeners'],
    ['BROKEN.NS', '18. AUCTION FLOW PRO [Kelly carter]'],
    ['NOPRICE.NS', '18. AUCTION FLOW PRO [Kelly carter]'],
  ]);
  assert.match(missing.find((f) => f.symbol === 'NOPRICE.NS').error, /not in the published stock prices/);
  assert.match(missing.find((f) => f.symbol === 'AAA').error, /boom/);
  // auction_flow and rs_swing ran with some stocks excluded; the other 18 lists were complete
  assert.equal(rep.listReports.find((x) => x.key === 'auction_flow').status, 'partial');
  assert.equal(rep.listReports.find((x) => x.key === 'rs_swing').status, 'partial');
  assert.equal(rep.listsIncomplete, 2);
});

test('scanLive on a clean empty day reports zero rows and can be cancelled', async () => {
  const bars = rowsToBars(auctionRows(true)); // entry at bar 260, exit at bar 261, last bar 262
  const latest = dayOf(bars.time[262]);
  const bundle = fullBundle({ auction_flow: { IN: { records: [{ symbol: 'AEGISLOG' }] } } });
  const data = { markets: { IN: { asof: latest, symbols: [['AEGISLOG.NS', 2, 1]] } } };
  const args = { bundle, data, getBars: async () => bars, runRule: runNative, hasRule: () => true };
  const rep = await scanLive(args);
  assert.equal(rep.rows.length, 0);
  assert.equal(rep.listsScanned, 20);
  assert.equal(rep.failures.length, 0);
  assert.equal(rep.stale.length, 0);
  assert.deepEqual(rep.marketLatest, { IN: latest });
  assert.equal(await scanLive({ ...args, isCancelled: () => true }), null);
});

test('stockData.refresh re-reads a new price build and drops old bars', async () => {
  const enc = (s, closes) => ({ s, dp: 2, d0: 20000, dd: closes.slice(1).map(() => 1), c: closes.map((c, i) => (i ? c - closes[i - 1] : c)), o: closes.map(() => 0), h: closes.map(() => 0), l: closes.map(() => 0), v: closes.map(() => 1) });
  const oldData = { built_at: 'old', markets: { US: { top: ['XXX'], asof: '2026-12-19', series: [enc('XXX', [100, 101])] } } };
  const newData = { built_at: 'new', markets: { US: { top: ['XXX'], asof: '2026-12-24', series: [enc('XXX', [100, 101, 102])] } } };
  stockData.set(oldData);
  stockData._p = Promise.resolve(stockData);
  stockData.bars.set('XXX', 'stale-entry');
  const asked = [];
  globalThis.fetch = async (url) => {
    asked.push(String(url));
    if (String(url).includes('prices.json')) return { ok: true, json: async () => newData };
    return { ok: false, json: async () => null };
  };
  await stockData.refresh();
  assert.equal(stockData.status, 'ready');
  assert.equal(stockData.data.built_at, 'new');
  assert.equal(stockData.bars.size, 0, 'old decoded bars are dropped on a new build');
  assert.equal((await stockData.daily('XXX')).length, 3);
  assert.ok(asked.some((u) => u.includes('prices.json')));
});
