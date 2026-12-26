#!/usr/bin/env node
// Precompute the Live Signal Scanner report at publish time, using the SAME site modules the
// page uses (assets/js/lib/live-scan.js + signal-rules + the price decoder), so opening the
// Live Signal Scanner never has to download the price history and run ~2000 stock checks again.
//
// Called by pipeline/build_technical.py right after prices.json + prices/ + bundle.json were
// written. Reads a small JSON request on stdin: { "root": "<data/technical>", "password": "..." }
// and prints the plaintext scan report on stdout (the caller encrypts it into live-scan.json).
// Nothing is written to disk and the password is never printed.
import { webcrypto } from 'node:crypto';
import { readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { decryptEnvelope } from '../assets/js/lib/crypto.js';
import { decodeSeries, mergeBars } from '../assets/js/chart/data/stocks.js';
import { scanLive } from '../assets/js/lib/live-scan.js';
import { RULE_BY_ID, runNative } from '../assets/js/lib/signal-rules/index.js';

if (!globalThis.crypto || !globalThis.crypto.subtle) globalThis.crypto = webcrypto;

function fail(msg, code = 1) {
  process.stderr.write(String(msg) + '\n');
  process.exit(code);
}

async function main() {
  let req;
  try {
    req = JSON.parse(readFileSync(0, 'utf8'));
  } catch (err) {
    fail('live_scan_build: could not read request on stdin: ' + ((err && err.message) || err));
  }
  const root = req && req.root;
  const password = req && req.password;
  if (!root || !password) fail('live_scan_build: request needs root and password');

  const bundlePath = join(root, 'bundle.json');
  const pricesPath = join(root, 'prices.json');
  if (!existsSync(bundlePath)) fail('live_scan_build: bundle.json was not built');
  if (!existsSync(pricesPath)) fail('live_scan_build: prices.json was not built');

  let bundle;
  let data;
  try {
    bundle = await decryptEnvelope(JSON.parse(readFileSync(bundlePath, 'utf8')), password);
    data = await decryptEnvelope(JSON.parse(readFileSync(pricesPath, 'utf8')), password);
  } catch (err) {
    fail('live_scan_build: could not decrypt the built page: ' + ((err && err.message) || err));
  }

  // ---- same price loading as chart/data/stocks.js (v2 index: this month in prices.json,
  //      closed years/months in encrypted pieces by symbol bucket), kept in memory only.
  const buckets = new Map();
  const recent = new Map();
  for (const v of Object.values(data.markets || {})) {
    for (const row of v.symbols || []) buckets.set(row[0], row[2]);
  }
  for (const e of data.recent || []) recent.set(e.s, e);

  const pieceNames = data.pieces || [];
  const pieceCache = new Map();
  function bucketPieces(b) {
    if (!pieceCache.has(b)) {
      pieceCache.set(b, (async () => {
        const map = new Map();
        const one = async (name) => {
          const file = join(root, 'prices', `${name}-b${String(b).padStart(2, '0')}.json`);
          if (!existsSync(file)) return;
          const envelope = JSON.parse(readFileSync(file, 'utf8'));
          const obj = envelope.enc ? await decryptEnvelope(envelope, password) : envelope;
          for (const e of obj.series || []) {
            if (!map.has(e.s)) map.set(e.s, []);
            map.get(e.s).push(e);
          }
        };
        for (let i = 0; i < pieceNames.length; i += 8) {
          await Promise.all(pieceNames.slice(i, i + 8).map((n) => one(n)));
        }
        return map;
      })());
    }
    return pieceCache.get(b);
  }

  const barCache = new Map();
  async function getBars(symbol) {
    if (barCache.has(symbol)) return barCache.get(symbol);
    const parts = [];
    const b = buckets.get(symbol);
    if (b != null) {
      const map = await bucketPieces(b);
      for (const e of map.get(symbol) || []) parts.push(decodeSeries(e));
    }
    const r = recent.get(symbol);
    if (r) parts.push(decodeSeries(r));
    if (!parts.length) throw new Error(`${symbol} is not in the published stock prices`);
    const bars = parts.length === 1 ? parts[0] : mergeBars(parts);
    barCache.set(symbol, bars);
    return bars;
  }

  const report = await scanLive({
    bundle,
    data,
    getBars,
    runRule: (key, bars) => runNative(key, bars, {}),
    hasRule: (key) => Object.prototype.hasOwnProperty.call(RULE_BY_ID, key),
    pause: () => Promise.resolve(),
  });
  if (!report) fail('live_scan_build: scan was cancelled');
  report.built_at = bundle.built_at || '';
  process.stdout.write(JSON.stringify(report));
}

main().catch((err) => fail('live_scan_build failed: ' + ((err && err.stack) || err)));
