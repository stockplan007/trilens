// Live Signal Scanner logic: which watchlists fired Entry / Exit / Target on the newest EOD candle.
//
// A signal counts as "live" only when the watchlist's own rule (the same rule and default inputs
// as its chart built-in indicator) marks an Entry, Exit or Target on the LAST daily bar of a stock
// -- the most recent completed end-of-day candle for its market. Older markers, open positions
// with no new marker and Watch / Setup markers are never listed. Everything here is pure and
// synchronous or injectable so the Node tests can exercise every branch without a browser.

import { TECH_TITLES, TECH_SIGNALS } from './signal-catalog.js';
import { buildSignalLists } from '../chart/store/library.js';

/** The three signal kinds a watchlist rule can trigger. */
export const SIGNAL_KINDS = ['Entry', 'Exit', 'Target'];

/**
 * Version of the scan engine + signal rules. Bump this whenever scanLive, the catalog or any
 * rule in signal-rules changes: a publish-time report (data/technical/live-scan.json) is only
 * used when its engine matches, otherwise the page falls back to scanning on the device.
 */
export const LIVE_SCAN_ENGINE = 1;

// The two automatic stock-universe lists carry no Entry/Exit/Target rule of their own. They are
// counted as skipped and shown as such, never as "no signals".
export const UNIVERSE_LISTS = [['US', 'US top 500'], ['IN', 'India top 500']];

// Chart marker shape title -> signal kind. Long and short markers of the Master S/R rule are the
// same kind of trigger (an Entry, an Exit or a Target). Watch / Setup is deliberately absent.
const SHAPE_KIND = {
  'Entry': 'Entry',
  'Short entry': 'Entry',
  'Exit / Stop-loss': 'Exit',
  'Short exit / stop': 'Exit',
  'Target hit': 'Target',
  'Short target hit': 'Target',
};

/** Entry / Exit / Target for a rule's chart shape title, or null for everything else. */
export function signalKind(title) {
  return title && Object.prototype.hasOwnProperty.call(SHAPE_KIND, title) ? SHAPE_KIND[title] : null;
}

/**
 * Trade price of one chart marker point. The rule engine puts the price in the point's own
 * `price` when it has one; Entry/Exit/Target points built by output() carry it as the trailing
 * number of their label text ("Breakout Entry 1468.60", "Stop 123.45").
 */
export function markerPrice(point) {
  if (!point) return null;
  if (typeof point.price === 'number' && Number.isFinite(point.price)) return point.price;
  const m = /(-?\d+(?:\.\d+)?)\s*$/.exec(String(point.text || ''));
  if (!m) return null;
  const v = Number(m[1]);
  return Number.isFinite(v) ? v : null;
}

/** Marker label without its trailing price, e.g. "Breakout Entry". */
export function markerLabel(point) {
  return String((point && point.text) || '').trim().replace(/\s*-?\d+(?:\.\d+)?\s*$/, '').trim();
}

/** EOD day ("YYYY-MM-DD", UTC) of a bar timestamp in seconds. */
export function dayOf(sec) {
  return new Date(sec * 1000).toISOString().slice(0, 10);
}

/** Latest daily bar day of columnar bars, or null when there are no bars. */
export function lastBarDay(bars) {
  return bars && bars.length ? dayOf(bars.time[bars.length - 1]) : null;
}

/**
 * Every Entry / Exit / Target marker of `result` that sits on the LAST bar of `bars`.
 * One entry per marker point: two triggers on the same stock and candle give two rows.
 */
export function lastBarTriggers(result, bars) {
  if (!result || result.ok !== true || !bars || !bars.length) return [];
  const last = bars.length - 1;
  const out = [];
  for (const shape of result.shapes || []) {
    const kind = signalKind(shape && shape.title);
    if (!kind) continue;
    for (const pt of shape.points || []) {
      if (!pt || pt.i !== last) continue;
      out.push({ kind, shape: shape.title, label: markerLabel(pt), price: markerPrice(pt), text: String(pt.text || '') });
    }
  }
  return out;
}

/**
 * Symbol -> market and per-market latest EOD date from the unlocked price index (prices.json).
 * Works for v1 ("series") and v2 ("symbols") price files. `recent` is not needed: every symbol
 * of a market is listed in that market's index.
 */
export function priceIndex(data) {
  const symbols = new Map();
  const markets = {};
  for (const [mk, v] of Object.entries((data && data.markets) || {})) {
    if (!v || typeof v !== 'object') continue;
    const names = Array.isArray(v.symbols)
      ? v.symbols.map((row) => (Array.isArray(row) ? row[0] : row && row.s)).filter(Boolean)
      : (v.series || []).map((e) => e && e.s).filter(Boolean);
    const asof = v.asof ? String(v.asof).slice(0, 10) : null;
    markets[mk] = { asof, symbols: names.length };
    for (const s of names) symbols.set(s, mk);
  }
  return { symbols, markets };
}

const MARKET_NAMES = { US: 'US', IN: 'India' };
export function marketName(mk) { return MARKET_NAMES[mk] || mk || ''; }

/** "2026-12-19" when every market shares one date, else "US 2026-12-19 · India 2026-12-25". */
export function eodSummary(marketLatest) {
  const entries = Object.entries(marketLatest || {}).filter(([, d]) => d);
  if (!entries.length) return '';
  const dates = [...new Set(entries.map(([, d]) => d))];
  if (dates.length === 1) return dates[0];
  return entries.map(([mk, d]) => `${marketName(mk)} ${d}`).join(' · ');
}

/** Markets whose latest EOD candle is more than `days` calendar days before `now` (UTC). */
export function staleMarkets(marketLatest, now = Date.now(), days = 4) {
  const today = new Date(now).toISOString().slice(0, 10);
  const todayMs = Date.parse(today + 'T00:00:00Z');
  const out = [];
  for (const [mk, d] of Object.entries(marketLatest || {})) {
    if (!d) continue;
    const t = Date.parse(String(d) + 'T00:00:00Z');
    if (!Number.isFinite(t)) continue;
    const age = Math.round((todayMs - t) / 86400000);
    if (age > days) out.push({ market: mk, date: String(d), days: age });
  }
  return out;
}

/**
 * The 20 signal watchlists in catalog order, numbered and named exactly like the Technical page
 * and the Watch Lists page (e.g. "18. AUCTION FLOW PRO [Kelly carter]"). `present` is false when
 * the published bundle has no section for that signal at all (missing membership data).
 */
export function signalWatchlists(bundle) {
  const built = buildSignalLists(bundle);
  const sg = (bundle && bundle.signals) || {};
  return TECH_SIGNALS.map((s, i) => ({
    key: s.key,
    index: i + 1,
    title: TECH_TITLES.get(s.key) || built[i].name,
    name: built[i].name,
    symbols: built[i].symbols,
    present: sg[s.key] != null,
  }));
}

/** Stock-universe lists present in the price data (always skipped: they have no signal rule). */
export function skippedLists(data) {
  const mk = (data && data.markets) || {};
  return UNIVERSE_LISTS.filter(([key]) => mk[key]).map(([market, name]) => ({
    market, name, reason: 'No Entry/Exit/Target rule (stock universe list)',
  }));
}

const diagText = (res) => {
  const d = res && Array.isArray(res.diagnostics) ? res.diagnostics.find((x) => x && x.message) : null;
  return d ? String(d.message) : '';
};

/**
 * Scan every signal watchlist on the latest completed EOD candle.
 *
 * @param {object} o
 * @param {object} o.bundle   decrypted Technical bundle (only `.signals` membership is read)
 * @param {object} o.data     unlocked price index (only `.markets` is read)
 * @param {(symbol: string) => Promise<object>} o.getBars  full daily bars of one symbol
 * @param {(ruleId: string, bars: object) => object} o.runRule  runs a watchlist rule on bars
 * @param {(ruleId: string) => boolean} [o.hasRule]  whether a rule exists for the watchlist
 * @param {(symbols: string[], progress: Function) => any} [o.prepare]  optional pre-load hook
 * @param {(p: object) => void} [o.onProgress]  progress callback (history / prices / rules phases)
 * @param {() => Promise<any>} [o.pause]  called between chunks to keep the page responsive
 * @param {() => boolean} [o.isCancelled]  returns true to stop early (resolves null)
 * @returns {Promise<object|null>} report, or null when cancelled
 */
export async function scanLive({ bundle, data, getBars, runRule, hasRule, prepare, onProgress, pause, isCancelled }) {
  const progress = typeof onProgress === 'function' ? onProgress : () => {};
  const stopped = typeof isCancelled === 'function' ? isCancelled : () => false;
  const tick = async () => { if (typeof pause === 'function' && ++step % 20 === 0) await pause(); };
  let step = 0;

  const lists = signalWatchlists(bundle);
  const idx = priceIndex(data);
  const skipped = skippedLists(data);
  const marketLatest = {};
  for (const [mk, m] of Object.entries(idx.markets)) marketLatest[mk] = m.asof || null;

  const needed = [...new Set(lists.flatMap((l) => l.symbols))];
  if (typeof prepare === 'function' && needed.length) {
    try { await prepare(needed, progress); } catch { /* pre-loading is only an optimisation */ }
  }
  if (stopped()) return null;

  // ---- load all daily bars first (async), so market latest dates are final before rules run
  const barsBy = new Map();
  const loadErr = new Map();
  let doneLoads = 0;
  for (const sym of needed) {
    if (stopped()) return null;
    const mk = idx.symbols.get(sym);
    try {
      if (!mk) throw new Error(`${sym} is not in the published stock prices`);
      const bars = await getBars(sym);
      if (!bars || !bars.length) throw new Error('No end-of-day price bars');
      const d = lastBarDay(bars);
      if (d && idx.markets[mk] && (!marketLatest[mk] || d > marketLatest[mk])) marketLatest[mk] = d;
      barsBy.set(sym, bars);
    } catch (err) {
      loadErr.set(sym, String((err && err.message) || err || 'Price data missing'));
    }
    const done = ++doneLoads;
    progress({ phase: 'prices', done, total: needed.length, symbol: sym });
    await tick();
  }

  // ---- run each watchlist's rule on each member; keep only last-bar Entry / Exit / Target
  const rows = [];
  const failures = [];
  const stale = [];
  const listReports = [];
  const pairsTotal = lists.reduce((n, l) => n + l.symbols.length, 0);
  let pairsDone = 0;

  const failList = (rep, list, error) => {
    rep.status = 'failed';
    rep.error = error;
    failures.push({ list: true, listKey: list.key, watchlist: list.title, symbol: null, error });
    listReports.push(rep);
  };

  for (const list of lists) {
    if (stopped()) return null;
    const rep = { key: list.key, index: list.index, title: list.title, symbols: list.symbols.length, scanned: 0, failed: [], stale: [], rows: 0, status: 'ok', error: null };
    if (!list.present) { failList(rep, list, 'Membership data for this watchlist is missing from the published bundle'); continue; }
    if (typeof hasRule === 'function' && !hasRule(list.key)) { failList(rep, list, 'No Entry/Exit/Target rule found for this watchlist'); continue; }
    let ruleChecked = typeof hasRule === 'function';

    for (const sym of list.symbols) {
      if (stopped()) return null;
      const mk = idx.symbols.get(sym) || null;
      const bars = barsBy.get(sym);
      if (!bars) {
        const error = loadErr.get(sym) || 'Price data missing';
        rep.failed.push({ symbol: sym, error });
        failures.push({ list: false, listKey: list.key, watchlist: list.title, symbol: sym, error });
      } else {
        const date = lastBarDay(bars);
        const mDate = (mk && marketLatest[mk]) || date;
        if (mDate && date < mDate) {
          const item = { listKey: list.key, watchlist: list.title, symbol: sym, date, market: mk || '', marketDate: mDate };
          rep.stale.push(item);
          stale.push(item);
        } else {
          let res;
          try { res = runRule(list.key, bars); }
          catch (err) { res = { ok: false, diagnostics: [{ message: String((err && err.message) || err) }] }; }
          if (!ruleChecked && res && res.ok !== true && /unknown built-in indicator/i.test(diagText(res))) {
            failList(rep, list, 'No Entry/Exit/Target rule found for this watchlist');
            break;
          }
          ruleChecked = true;
          if (!res || res.ok !== true) {
            const error = diagText(res) || 'Rule failed to run';
            rep.failed.push({ symbol: sym, error });
            failures.push({ list: false, listKey: list.key, watchlist: list.title, symbol: sym, error });
          } else {
            rep.scanned++;
            for (const t of lastBarTriggers(res, bars)) {
              if (t.price == null) {
                const error = 'Trigger marker has no readable price';
                rep.failed.push({ symbol: sym, error });
                failures.push({ list: false, listKey: list.key, watchlist: list.title, symbol: sym, error });
                continue;
              }
              rows.push({
                date, market: mk || '', listKey: list.key, listIndex: list.index, watchlist: list.title,
                symbol: sym, kind: t.kind, label: t.label, shape: t.shape, text: t.text, price: t.price,
              });
              rep.rows++;
            }
          }
        }
      }
      const done = ++pairsDone;
      progress({ phase: 'rules', done, total: pairsTotal, list: list.title, symbol: sym, listsDone: listReports.length, listsTotal: lists.length });
      await tick();
    }
    if (rep.status !== 'failed') {
      rep.status = rep.symbols === 0 ? 'empty' : rep.failed.length || rep.stale.length ? 'partial' : 'ok';
      listReports.push(rep);
    }
  }

  rows.sort((a, b) => a.listIndex - b.listIndex || a.symbol.localeCompare(b.symbol) || SIGNAL_KINDS.indexOf(a.kind) - SIGNAL_KINDS.indexOf(b.kind));
  const counts = { Entry: 0, Exit: 0, Target: 0 };
  for (const r of rows) counts[r.kind]++;
  const listsFailed = listReports.filter((r) => r.status === 'failed').length;
  const listsScanned = listReports.length - listsFailed;
  const listsIncomplete = listReports.filter((r) => r.failed.length || r.stale.length).length;

  return {
    at: Date.now(),
    engine: LIVE_SCAN_ENGINE,
    dataKey: `${(bundle && bundle.built_at) || ''}|${(data && data.built_at) || ''}`,
    lists, listReports, skipped,
    rows, counts, failures, stale, marketLatest,
    markets: idx.markets,
    listsTotal: lists.length,
    listsScanned,
    listsFailed,
    listsIncomplete,
    skippedCount: skipped.length,
    pairsTotal,
    pairsDone,
    symbolsTotal: needed.length,
    symbolsScanned: barsBy.size,
  };
}
