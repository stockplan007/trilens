// Publish-time Live Scanner report: tools/live_scan_build.mjs reads the encrypted bundle +
// price index + history pieces exactly as the page does, runs the real signal engine and
// prints a report the page can show without scanning again. Synthetic fixture only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encryptEnvelope } from '../assets/js/lib/crypto.js';
import { LIVE_SCAN_ENGINE } from '../assets/js/lib/live-scan.js';
import { TECH_SIGNALS } from '../assets/js/lib/signal-catalog.js';

const SCRIPT = fileURLToPath(new URL('../tools/live_scan_build.mjs', import.meta.url));
const START = Date.UTC(2024, 0, 1) / 1000;
const DAY = 86400;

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

function toBars(rows) {
  const b = {
    length: rows.length, time: new Float64Array(rows.length), open: new Float64Array(rows.length),
    high: new Float64Array(rows.length), low: new Float64Array(rows.length),
    close: new Float64Array(rows.length), volume: new Float64Array(rows.length),
  };
  rows.forEach((r, i) => {
    b.time[i] = START + i * DAY;
    b.open[i] = r.open; b.high[i] = r.high; b.low[i] = r.low; b.close[i] = r.close; b.volume[i] = r.volume;
  });
  return b;
}

function sliceBars(b, start, end) {
  const n = end - start;
  const o = { length: n };
  for (const k of ['time', 'open', 'high', 'low', 'close', 'volume']) {
    const a = new Float64Array(n);
    for (let i = 0; i < n; i++) a[i] = b[k][start + i];
    o[k] = a;
  }
  return o;
}

// Same columnar encoding as pipeline/build_technical.py encode_prices (2 decimal places).
function encodeSeries(s, bars) {
  const M = 100;
  const c = [], o = [], h = [], l = [];
  let prev = 0, d0 = 0;
  const dd = [];
  for (let i = 0; i < bars.length; i++) {
    const day = Math.floor(bars.time[i] / DAY);
    if (i === 0) d0 = day; else dd.push(day - Math.floor(bars.time[i - 1] / DAY));
    const cl = Math.round(bars.close[i] * M), op = Math.round(bars.open[i] * M);
    const hi = Math.round(bars.high[i] * M), lo = Math.round(bars.low[i] * M);
    c.push(cl - prev); prev = cl;
    o.push(op - cl);
    h.push(hi - Math.max(op, cl));
    l.push(Math.min(op, cl) - lo);
  }
  return { s, dp: 2, d0, dd, c, o, h, l, v: Array.from(bars.volume) };
}

test('live_scan_build reads the encrypted published page and prints the same last-EOD report', async () => {
  const builtAt = '2026-12-26T03:15:04Z';
  const dir = mkdtempSync(join(tmpdir(), 'trilens-live-'));
  try {
    const bars = toBars(auctionRows(true).slice(0, 261)); // last bar 260: Breakout Entry 105.50
    const latest = new Date(bars.time[260] * 1000).toISOString().slice(0, 10);
    // 200 closed bars as one history piece in bucket 1, the rest in the price index "recent".
    const piece = encodeSeries('AEGISLOG.NS', sliceBars(bars, 0, 200));
    const recent = encodeSeries('AEGISLOG.NS', sliceBars(bars, 200, bars.length));
    const signals = {};
    for (const s of TECH_SIGNALS) signals[s.key] = {};
    signals.auction_flow = { IN: { records: [{ symbol: 'AEGISLOG' }] } };
    const bundle = { v: 1, built_at: builtAt, signals, strategies: [], results: {}, library: [], notes: [], automation: {} };
    const index = {
      v: 2, built_at: builtAt, buckets: 64, pieces: ['y2024'],
      markets: { IN: { top: ['AEGISLOG.NS'], asof: latest, symbols: [['AEGISLOG.NS', 2, 1]] }, US: { top: [], asof: null, symbols: [] } },
      recent: [recent],
    };
    mkdirSync(join(dir, 'prices'), { recursive: true });
    writeFileSync(join(dir, 'bundle.json'), JSON.stringify(await encryptEnvelope(bundle, 'pw', 100000)));
    writeFileSync(join(dir, 'prices.json'), JSON.stringify(await encryptEnvelope(index, 'pw', 100000)));
    writeFileSync(join(dir, 'prices', 'y2024-b01.json'), JSON.stringify(await encryptEnvelope({ series: [piece] }, 'pw', 100000)));

    const r = spawnSync(process.execPath, [SCRIPT], {
      input: JSON.stringify({ root: dir, password: 'pw' }), encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    assert.equal(r.status, 0, r.stderr);
    const rep = JSON.parse(r.stdout);
    assert.equal(rep.engine, LIVE_SCAN_ENGINE);
    assert.equal(rep.dataKey, `${builtAt}|${builtAt}`);
    assert.equal(rep.built_at, builtAt);
    assert.equal(rep.rows.length, 1);
    const row = rep.rows[0];
    assert.deepEqual({ date: row.date, watchlist: row.watchlist, symbol: row.symbol, kind: row.kind, price: row.price },
      { date: latest, watchlist: '18. AUCTION FLOW PRO [Kelly carter]', symbol: 'AEGISLOG.NS', kind: 'Entry', price: 105.5 });
    assert.deepEqual(rep.marketLatest, { IN: latest, US: null });
    assert.equal(rep.listsTotal, 20);
    assert.equal(rep.symbolsScanned, 1);
    assert.deepEqual(rep.skipped.map((x) => x.name), ['US top 500', 'India top 500']);

    // A wrong password must fail loudly (no report is printed).
    const bad = spawnSync(process.execPath, [SCRIPT], {
      input: JSON.stringify({ root: dir, password: 'wrong' }), encoding: 'utf8',
      env: { ...process.env, NODE_NO_WARNINGS: '1' },
    });
    assert.notEqual(bad.status, 0);
    assert.equal(bad.stdout, '');
    assert.match(bad.stderr, /could not decrypt/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
