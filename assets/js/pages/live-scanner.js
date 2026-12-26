// Live Signal Scanner (#/live-scanner), the Live Scanner tab in the bottom navigation.
//
// Scans every automatic signal watchlist on the latest completed EOD candle: each watchlist's
// own rule (the same rule and default inputs as its chart built-in indicator) runs on the
// published daily prices, and only Entry / Exit / Target markers on a stock's newest candle are
// listed. Older signals, open positions with no new trigger and Watch / Setup markers never
// appear. The scan itself is computed once at publish time (pipeline/build_technical.py runs the
// same engine over the fresh prices and writes the sealed data/technical/live-scan.json), so
// opening this page loads that report instantly instead of scanning every watchlist again.
// The page watches for newly published EOD data and reloads the new scan by itself; "Scan now"
// checks again on demand. An older publish without live-scan.json falls back to a local scan.
// US top 500 and India top 500 are stock-universe lists with no rule of their own, so they are
// counted and shown as skipped, never as "no signals".
import { h, icon, badge, fmt, sheet } from '../lib/dom.js';
import { pageHead, chipGroup, dataTable } from '../lib/ui.js';
import { store } from '../lib/store.js';
import { loadBundle, resetBundle, notPublished, lockScreen } from '../lib/bundle.js';
import { getJSON } from '../lib/data.js';
import { decryptEnvelope } from '../lib/crypto.js';
import { stockData } from '../chart/data/stocks.js';
import { setCell, workspace } from '../chart/store/workspace.js';
import { TF } from '../chart/data/timeframes.js';
import { RULE_BY_ID, runNative } from '../lib/signal-rules/index.js';
import { scanLive, SIGNAL_KINDS, LIVE_SCAN_ENGINE, eodSummary, staleMarkets, marketName } from '../lib/live-scan.js';

const PRICE_PATHS = ['data/technical/prices.json', 'data/technical/prices.local.json'];
const TICK_MS = 60 * 1000; // look for newly published data once a minute while the page is visible
const STALE_DAYS = 4;      // a weekend or short holiday gap is normal; older is flagged stale
const KIND_BADGE = { Entry: 'gain', Exit: 'loss', Target: 'accent' };

// Last completed scan, keyed by the published data version (bundle built_at + prices built_at).
// Reused when the page is opened again with unchanged data, so it does not rescan every time.
let lastScan = null;

// Live page instances. The router calls cleanup() before it swaps the view, at which point the
// previous page's root is still in the document and a same-page re-render's root is not.
const instances = new Set();
export function cleanup() {
  for (const inst of [...instances]) if (inst.root.isConnected) inst.dispose();
}

const priceText = (r) => (r.market === 'IN' ? fmt.money(r.price, 'INR') : r.market === 'US' ? fmt.money(r.price, 'USD') : fmt.num(r.price, 2));

// Open a signal's stock directly in the chart, the same way the Watch Lists page does.
// Stock prices are end-of-day only, so an intraday chart timeframe is switched to 1D;
// otherwise the chart would stay empty on that stock.
function openInChart(r) {
  store.set('wlLastOpen', r.symbol);
  if (r.watchlist) store.set('wlCurrentList', r.watchlist);
  const ws = workspace.get();
  const cur = ws.cells[ws.active] || ws.cells[0] || {};
  const patch = { symbol: r.symbol };
  if (!TF[cur.tf] || !TF[cur.tf].calendar) patch.tf = '1D';
  setCell(ws.active, patch);
  location.hash = '#/';
}

export async function render(ctx) {
  ctx.setTitle('Live Signal Scanner');
  const inst = {
    root: h('div'), alive: true, timer: 0, token: 0, onVis: null,
    dispose() {
      if (!inst.alive) return;
      inst.alive = false;
      inst.token++;
      clearInterval(inst.timer);
      inst.timer = 0;
      if (inst.onVis) document.removeEventListener('visibilitychange', inst.onVis);
      instances.delete(inst);
    },
  };
  instances.add(inst);
  const root = inst.root;
  root.append(pageHead('Live Signal Scanner',
    'Stocks whose watchlist rule marks Entry, Exit or Target on the latest completed end-of-day candle. Only the newest EOD candle counts: older signals, open positions without a new trigger and Watch / Setup markers are left out.'));

  const loaded = await loadBundle();
  if (!inst.alive) return root;
  if (loaded.lock === 'not-published') { root.append(notPublished()); return root; }
  if (loaded.lock === 'locked') {
    root.append(lockScreen(loaded.env, () => location.reload(), { title: 'Unlock the Live Signal Scanner', text: 'Same Technical password as the other Results and Technical pages. It is checked on this device only.' }));
    return root;
  }
  let bundle = loaded.bundle;
  const body = h('div');
  root.append(body);

  let S = null;
  let ui = null;

  // ---------------------------------------------------------------- scan UI
  function buildScanner() {
    S = { watchlist: 'all', kind: 'all', search: '', report: null, scanning: false, queued: false, priceDrift: null };
    const scanIcon = icon('refresh');
    const scanLabel = h('span', null, 'Scan now');
    const scanBtn = h('button', { type: 'button', class: 'btn primary', title: 'Check for newly published EOD data and reload the published scan', onClick: () => { start(true).catch(() => {}); } }, scanIcon, scanLabel);
    const statusText = h('span', { class: 'small muted', role: 'status', 'aria-live': 'polite' }, 'Starting…');
    const metaBox = h('div', { class: 'row wrap', style: { gap: '8px', alignItems: 'center' } });
    const coverageText = h('p', { class: 'small muted', style: { margin: '10px 0 0' } });
    const skippedText = h('p', { class: 'tiny muted', style: { margin: '4px 0 0' } });
    const warnBox = h('div', { style: { marginTop: '14px' } });
    const watchSel = h('select', { class: 'field', 'aria-label': 'Filter by watchlist', style: { width: 'auto', maxWidth: '100%', minWidth: 0 }, onChange: () => { S.watchlist = watchSel.value; paintResults(); } });
    const searchInp = h('input', { class: 'ipt', type: 'search', placeholder: 'Search stock symbol', 'aria-label': 'Search by stock symbol', autocomplete: 'off', style: { flex: '1 1 200px', maxWidth: '280px', minWidth: 0 } });
    searchInp.addEventListener('input', () => { S.search = searchInp.value.trim().toLowerCase(); paintResults(); });
    const chipSlot = h('div');
    const infoLine = h('p', { class: 'tiny muted', style: { margin: '4px 0 8px' } });
    const resultBox = h('div');
    const scannerBox = h('div', null,
      h('div', { class: 'row wrap', style: { gap: '10px', alignItems: 'center' } }, scanBtn, statusText),
      h('div', { style: { marginTop: '12px' } }, metaBox, coverageText, skippedText),
      warnBox,
      h('div', { class: 'row wrap', style: { gap: '10px', alignItems: 'center', marginTop: '16px' } }, watchSel, searchInp),
      chipSlot, infoLine, resultBox);
    ui = { scanBtn, scanLabel, statusText, metaBox, coverageText, skippedText, warnBox, watchSel, chipSlot, infoLine, resultBox };
    body.replaceChildren(scannerBox);
    resultBox.replaceChildren(h('div', { class: 'empty' }, h('b', null, 'Scanning watchlists…'), 'Running each watchlist rule on the latest completed EOD candle.'));
  }

  function setScanning(on, label) {
    if (!ui) return;
    S.scanning = on;
    ui.scanBtn.disabled = on;
    ui.scanLabel.textContent = on ? 'Scanning…' : 'Scan now';
    if (label != null) ui.statusText.textContent = label;
  }

  function showProgress(p) {
    if (!ui) return;
    let t = '';
    if (p.phase === 'history') t = `Loading price history… ${p.done} of ${p.total} price files`;
    else if (p.phase === 'prices') t = `Reading stock prices… ${p.done} of ${p.total} stocks`;
    else if (p.phase === 'rules') t = `Checking ${p.list} — ${p.done} of ${p.total} stock checks`;
    if (t) ui.statusText.textContent = t;
  }

  function showMessage(title, text) {
    if (!ui) { body.replaceChildren(h('div', { class: 'empty' }, h('b', null, title), text)); return; }
    ui.warnBox.replaceChildren(h('div', { class: 'banner warn', role: 'alert' }, icon('alert'), h('div', null, h('b', null, title + ' '), text)));
  }

  // ---------------------------------------------------------------- painting
  function detailButton(title, lines) {
    return h('button', {
      type: 'button', class: 'cell-btn',
      style: { display: 'inline', width: 'auto', textDecoration: 'underline', whiteSpace: 'normal' },
      onClick: () => {
        const shown = lines.slice(0, 300);
        sheet(title, h('div', { class: 'stack', style: { maxHeight: '60vh', overflow: 'auto' } },
          shown.map((t) => h('p', { class: 'small', style: { margin: 0 } }, t)),
          lines.length > shown.length ? h('p', { class: 'tiny muted', style: { margin: 0 } }, `…and ${lines.length - shown.length} more.`) : null));
      },
    }, 'Details');
  }

  const warnBanner = (title, text, more) => h('div', { class: 'banner warn', role: 'alert' }, icon('alert'),
    h('div', null, h('b', null, title), ' ', text, more ? [' ', more] : null));

  function paintMeta() {
    const rep = S.report;
    if (!ui || !rep) return;
    const eod = Object.entries(rep.marketLatest).filter(([, d]) => d);
    ui.metaBox.replaceChildren(
      ...eod.map(([mk, d]) => badge(`${marketName(mk)} latest EOD candle ${d}`, 'outline')),
      badge(`${rep.listsScanned} of ${rep.listsTotal} signal watchlists scanned`, rep.listsFailed ? 'loss' : 'gain'));
    ui.coverageText.textContent = `${rep.symbolsScanned} of ${rep.symbolsTotal} listed stocks checked · ${rep.rows.length} live signal${rep.rows.length === 1 ? '' : 's'} on the latest completed EOD candle.`;
    ui.skippedText.textContent = rep.skipped.length
      ? `${rep.skipped.length} stock-universe list${rep.skipped.length === 1 ? '' : 's'} skipped (${rep.skipped.map((x) => x.name).join(', ')}): no Entry/Exit/Target rule. That accounts for all ${rep.listsTotal + rep.skippedCount} automatic watchlists.`
      : '';
  }

  function paintWarnings() {
    if (!ui) return;
    const rep = S.report;
    const out = [];
    if (S.priceDrift) {
      out.push(warnBanner('The published page is newer than the stock prices.', S.priceDrift.message));
    }
    if (!rep) { ui.warnBox.replaceChildren(...out); return; }
    for (const m of staleMarkets(rep.marketLatest, Date.now(), STALE_DAYS)) {
      out.push(warnBanner(`${marketName(m.market)} prices look stale.`,
        `The newest completed EOD candle is ${m.date}, ${m.days} days ago. Signals are checked against that candle only; run PUBLISH.bat on your PC after the next scan to bring in newer prices.`));
    }
    const failedLists = rep.listReports.filter((r) => r.status === 'failed');
    if (failedLists.length) {
      out.push(warnBanner(`${failedLists.length} of ${rep.listsTotal} signal watchlists could not be scanned.`,
        `${failedLists.map((r) => r.title).join('; ')}. ${failedLists.length === 1 ? 'That watchlist is' : 'Those watchlists are'} not counted as "no signals".`,
        detailButton('Watchlists that could not be scanned', failedLists.map((r) => `${r.title} — ${r.error}`))));
    }
    const missing = rep.failures.filter((f) => !f.list);
    if (missing.length) {
      const n = new Set(missing.map((f) => f.listKey)).size;
      out.push(warnBanner(`${missing.length} stock check${missing.length === 1 ? '' : 's'} in ${n} watchlist${n === 1 ? '' : 's'} could not run because price data is missing or unreadable.`,
        'Those stocks are excluded and are not counted as "no signal".',
        detailButton('Stocks that could not be scanned', missing.map((f) => `${f.watchlist} — ${f.symbol}: ${f.error}`))));
    }
    if (rep.stale.length) {
      const n = new Set(rep.stale.map((f) => f.listKey)).size;
      out.push(warnBanner(`${rep.stale.length} stock check${rep.stale.length === 1 ? '' : 's'} in ${n} watchlist${n === 1 ? '' : 's'} were skipped because the stock's latest bar is older than its market's latest EOD candle.`,
        'An older candle is never shown as a live signal for the newest EOD date.',
        detailButton('Stocks with a stale latest bar', rep.stale.map((f) => `${f.watchlist} — ${f.symbol}: latest bar ${f.date || 'none'}, market latest EOD ${f.marketDate}`))));
    }
    ui.warnBox.replaceChildren(...out);
  }

  function paintFilters() {
    const rep = S.report;
    if (!ui || !rep) return;
    if (S.watchlist !== 'all' && !rep.lists.some((l) => l.key === S.watchlist)) S.watchlist = 'all';
    const byList = new Map();
    for (const r of rep.rows) byList.set(r.listKey, (byList.get(r.listKey) || 0) + 1);
    ui.watchSel.replaceChildren(
      h('option', { value: 'all' }, `All watchlists (${rep.rows.length})`),
      ...rep.lists.map((l) => h('option', { value: l.key }, `${l.title} (${byList.get(l.key) || 0})`)));
    ui.watchSel.value = S.watchlist;
  }

  function paintResults() {
    const rep = S.report;
    if (!ui || !rep) return;
    const q = S.search;
    const base = rep.rows.filter((r) => (S.watchlist === 'all' || r.listKey === S.watchlist) && (!q || r.symbol.toLowerCase().includes(q)));
    const counts = { Entry: 0, Exit: 0, Target: 0 };
    for (const r of base) counts[r.kind] = (counts[r.kind] || 0) + 1;
    ui.chipSlot.replaceChildren(chipGroup([
      { id: 'all', label: 'All signals', count: base.length },
      ...SIGNAL_KINDS.map((k) => ({ id: k, label: k, count: counts[k] })),
    ], S.kind, (v) => { S.kind = v; paintResults(); }));
    const rows = S.kind === 'all' ? base : base.filter((r) => r.kind === S.kind);
    const eod = eodSummary(rep.marketLatest);
    const total = rep.rows.length;
    ui.infoLine.textContent = total
      ? (rows.length === total
        ? `${total} live signal${total === 1 ? '' : 's'} on the latest completed EOD candle${eod ? ` (${eod})` : ''}.`
        : `Showing ${rows.length} of ${total} live signal${total === 1 ? '' : 's'}${eod ? ` for ${eod}` : ''}.`)
      : '';

    if (!rows.length) {
      const hard = rep.listsFailed > 0 || rep.failures.some((f) => !f.list) || rep.stale.length > 0;
      const stale = staleMarkets(rep.marketLatest, Date.now(), STALE_DAYS);
      let empty;
      if (total > 0) {
        empty = h('div', { class: 'empty' }, h('b', null, 'No signals match these filters'),
          `${total} live signal${total === 1 ? '' : 's'} triggered${eod ? ` for ${eod}` : ''}.`);
      } else if (rep.listsScanned === 0) {
        empty = h('div', { class: 'empty' }, h('b', null, 'Scan could not complete'), 'No signal watchlist was scanned successfully. See the warnings above.');
      } else if (hard) {
        empty = h('div', { class: 'empty' }, h('b', null, 'Scan incomplete'),
          `Some stock prices or watchlists were missing, stale or failed${eod ? ` for the ${eod} candle` : ''}, so this is not a clean "no signals" result. See the warnings above.`);
      } else if (stale.length) {
        empty = h('div', { class: 'empty' }, h('b', null, `No signals for ${eod}`), 'These prices are stale; see the warning above.');
      } else {
        empty = h('div', { class: 'empty' }, h('b', null, `No signals for ${eod || 'the latest completed EOD candle'}`), 'No watchlist rule marked Entry, Exit or Target on that candle.');
      }
      ui.resultBox.replaceChildren(empty);
      return;
    }

    const cols = [
      { label: 'Signal Date', nw: true, render: (r) => r.date },
      { label: 'Watchlist', render: (r) => r.watchlist },
      { label: 'Stock', nw: true, render: (r) => h('button', {
        type: 'button', class: 'cell-btn', title: `Open ${r.symbol} in the chart`,
        'aria-label': `Open ${r.symbol} in the chart`, onClick: () => openInChart(r),
      }, r.symbol) },
      { label: 'Signal (Entry/Exit/Target)', nw: true, render: (r) => h('span', { title: r.text || r.kind }, badge(r.kind, KIND_BADGE[r.kind] || '')) },
      { label: 'Price', align: 'r', nw: true, render: (r) => priceText(r) },
    ];
    ui.resultBox.replaceChildren(dataTable(cols, rows));
  }

  function paintAll() {
    paintMeta();
    paintWarnings();
    paintFilters();
    paintResults();
  }

  // ---------------------------------------------------------------- data sync + scan
  async function freshPriceEnvelope() {
    for (const p of PRICE_PATHS) { const o = await getJSON(p, { fresh: true }); if (o) return o; }
    return null;
  }

  // The published page (meta.json) can be newer than the published stock prices; that means
  // this scanner still runs against the older price data. Reported as an explicit warning.
  async function priceDrift() {
    try {
      const meta = await getJSON('data/technical/meta.json', { fresh: true }).catch(() => null);
      if (!meta || !meta.built_at) return null;
      const b = (stockData.data && stockData.data.built_at) || '';
      if (b) {
        const mt = Date.parse(meta.built_at || '');
        const bt = Date.parse(b);
        if (Number.isFinite(mt) && Number.isFinite(bt) && mt - bt > 60 * 60 * 1000) return { message: `meta.json was published at ${meta.built_at} but the stock prices were last published at ${b}; the scan runs against the older price data. Run the publish that brings prices.json (PUBLISH.bat on your PC or the cloud publish workflow) to see the newest EOD candles.` };
      }
    } catch { }
    return null;
  }

  // The scan is computed once during the EOD publish (pipeline/build_technical.py runs the
  // same engine over the fresh prices and writes data/technical/live-scan.json, encrypted).
  // Use it when it matches the data on this page and the current engine version.
  async function publishedReport(dataKey) {
    const env = await getJSON('data/technical/live-scan.json', { fresh: true }).catch(() => null);
    if (!env || !env.enc || !stockData.pass) return null;
    try {
      const rep = await decryptEnvelope(env, stockData.pass);
      if (!rep || !Array.isArray(rep.rows) || !Array.isArray(rep.lists) || !rep.marketLatest) return null;
      if (rep.dataKey !== dataKey || rep.engine !== LIVE_SCAN_ENGINE) return null;
      return rep;
    } catch { return null; }
  }

  // Re-read prices only when the published build changed, and the bundle when meta.json moved on.
  async function syncSources() {
    const env = await freshPriceEnvelope();
    if (!env) return { state: 'none' };
    const envBuilt = env.built_at || '';
    const haveBuilt = (stockData.data && stockData.data.built_at) || '';
    if (stockData.status !== 'ready' || (envBuilt && envBuilt !== haveBuilt)) await stockData.refresh();
    if (stockData.status === 'locked') return { state: 'locked', env: stockData.env };
    if (stockData.status !== 'ready') return { state: 'error', message: stockData.error || 'Could not open the stock prices.' };
    const meta = await getJSON('data/technical/meta.json', { fresh: true }).catch(() => null);
    if (meta && meta.built_at && bundle && meta.built_at !== (bundle.built_at || '')) {
      resetBundle();
      const again = await loadBundle();
      if (again.bundle) bundle = again.bundle;
      else if (again.lock === 'locked') return { state: 'lockedBundle', env: again.env };
      else return { state: 'none' };
    }
    return { state: 'ready' };
  }

  // Pre-load every needed history bucket in parallel; bucketPieces() caches its promise, so the
  // per-stock daily() calls that follow never wait on the network again.
  async function prewarmBuckets(symbols, progress) {
    if (!stockData.bucket || !stockData.bucket.size) return;
    const buckets = [...new Set(symbols.map((s) => stockData.bucket.get(s)).filter((b) => b != null))];
    if (!buckets.length) return;
    let i = 0, done = 0;
    const worker = async () => {
      while (i < buckets.length && inst.alive) {
        const b = buckets[i++];
        await stockData.bucketPieces(b);
        progress({ phase: 'history', done: ++done, total: buckets.length });
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, buckets.length) }, worker));
  }

  async function start(manual) {
    if (!inst.alive) return;
    if (S.scanning) { S.queued = true; return; }
    const my = ++inst.token;
    const still = () => inst.alive && inst.token === my;
    setScanning(true, manual ? 'Checking for new data…' : 'Checking published data…');
    try {
      const sync = await syncSources();
      if (!still()) return;
      if (sync.state === 'none') { setScanning(false, 'Stock prices are not published'); showMessage('Stock prices are not published yet', 'Run PUBLISH.bat on your PC, then press Scan now.'); return; }
      if (sync.state === 'locked') {
        setScanning(false);
        body.replaceChildren(lockScreen(sync.env, () => { if (inst.alive) openStocks(); }, { open: (env, pass) => stockData.unlock(env, pass), title: 'Unlock your stock prices', text: 'Same password as the Technical page. It is checked on your device only.' }));
        return;
      }
      if (sync.state === 'lockedBundle') {
        setScanning(false);
        body.replaceChildren(lockScreen(sync.env, () => {
          if (!inst.alive) return;
          loadBundle().then((again) => {
            if (!inst.alive) return;
            if (again.bundle) bundle = again.bundle;
            return openStocks();
          }).catch(() => {});
        }, { title: 'Unlock your strategies', text: 'Newly published watchlists are encrypted. Enter the same Technical password; it also opens your stock prices. It is checked on this device only.' }));
        return;
      }
      if (sync.state === 'error') { setScanning(false, 'Stock prices could not be opened'); showMessage('Could not open the stock prices', sync.message); return; }
      try { const d = await priceDrift(); if (d) S.priceDrift = d; } catch { }
      // Reuse the last scan when the published data (bundle + prices built_at) is unchanged;
      // only a new publish or an explicit "Scan now" rescans.
      const dataKey = `${(bundle && bundle.built_at) || ''}|${(stockData.data && stockData.data.built_at) || ''}`;
      if (!manual && lastScan && lastScan.key === dataKey) {
        S.report = lastScan.report;
        const when = new Date(lastScan.report.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setScanning(false, `Last scanned ${when} · data unchanged, rescans automatically when new EOD data is published`);
        paintAll();
        return;
      }
      // The daily EOD publish already ran this exact scan on the fresh prices and shipped the
      // sealed report as data/technical/live-scan.json. Show that instantly instead of
      // re-downloading the price history and re-running every watchlist on this device.
      const pre = await publishedReport(dataKey);
      if (!still()) return;
      if (pre) {
        S.report = pre;
        lastScan = { key: dataKey, report: pre };
        const when = new Date(pre.at || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
        setScanning(false, `Published scan ${when} · rescans automatically when new EOD data is published`);
        paintAll();
        return;
      }
      // Fallback for an older publish without live-scan.json: scan here on the device.
      const report = await scanLive({
        bundle,
        data: stockData.data,
        getBars: (sym) => stockData.daily(sym),
        runRule: (key, bars) => runNative(key, bars, {}),
        hasRule: (key) => Object.prototype.hasOwnProperty.call(RULE_BY_ID, key),
        prepare: prewarmBuckets,
        onProgress: (p) => { if (still()) showProgress(p); },
        pause: () => new Promise((r) => setTimeout(r, 0)),
        isCancelled: () => !still(),
      });
      if (!report || !still()) return;
      S.report = report;
      lastScan = { key: dataKey, report };
      const when = new Date(report.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      setScanning(false, `Last scanned ${when} · rescans automatically when new EOD data is published`);
      paintAll();
    } catch (err) {
      if (!still()) return;
      setScanning(false, 'Scan failed');
      showMessage('The scan could not finish', String((err && err.message) || err));
    } finally {
      if (inst.alive && inst.token === my) S.scanning = false;
      if (inst.alive && S.queued) { S.queued = false; start(false).catch(() => {}); }
    }
  }

  // Auto-rescan: the tiny meta.json is the publish stamp (its built_at equals the bundle's and
  // changes whenever the PC publishes new data). Only a changed stamp starts a sync + rescan.
  async function poll() {
    if (!inst.alive || S.scanning || S.queued || document.visibilityState === 'hidden') return;
    try {
      const meta = await getJSON('data/technical/meta.json', { fresh: true }).catch(() => null);
      if (!inst.alive || S.scanning || S.queued) return;
      const metaAt = meta && meta.built_at ? meta.built_at : '';
      if (metaAt && metaAt !== ((bundle && bundle.built_at) || '')) start(false).catch(() => {});
    } catch { /* next tick */ }
  }

  // ---------------------------------------------------------------- open prices, then scan
  async function openStocks() {
    body.replaceChildren(h('div', { class: 'empty' }, h('b', null, 'Opening stock prices…'), 'Reading your encrypted end-of-day prices on this device.'));
    await stockData.load(true);
    if (!inst.alive) return;
    if (stockData.status === 'locked') {
      body.replaceChildren(
        h('p', { class: 'soft small', style: { margin: '0 0 8px' } }, 'The Live Signal Scanner runs each watchlist rule on your end-of-day stock prices. Enter the same Technical password once; with "Remember on this device" ticked it opens by itself next time.'),
        lockScreen(stockData.env, () => { if (inst.alive) openStocks(); }, { open: (env, pass) => stockData.unlock(env, pass), title: 'Unlock your stock prices', text: 'Same password as the Technical page. It is checked on your device only.' }));
      return;
    }
    if (stockData.status === 'none') {
      body.replaceChildren(h('div', { class: 'lock' }, icon('lock', 'big'), h('h2', null, 'Stock prices are not published yet'),
        h('p', { class: 'soft', style: { margin: '10px 0 0' } }, 'The Live Signal Scanner checks the end-of-day stock prices your PC publishes. Run PUBLISH.bat in your project folder once, and the scanner starts working.')));
      return;
    }
    if (stockData.status !== 'ready') {
      body.replaceChildren(h('div', { class: 'empty' }, h('b', null, 'Could not open the stock prices'), String(stockData.error || 'Reload the page to try again.')));
      return;
    }
    buildScanner();
    start(false).catch(() => {});
    if (!inst.onVis) {
      inst.onVis = () => { if (document.visibilityState === 'visible') poll(); };
      document.addEventListener('visibilitychange', inst.onVis);
    }
    if (!inst.timer) {
      inst.timer = setInterval(() => {
        if (!inst.alive) return;
        if (!root.isConnected) { inst.dispose(); return; }
        poll();
      }, TICK_MS);
    }
  }

  openStocks().catch((err) => {
    if (inst.alive) body.replaceChildren(h('div', { class: 'empty' }, h('b', null, 'Could not start the scanner'), String((err && err.message) || err)));
  });
  return root;
}
